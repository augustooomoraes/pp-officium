import {installReaderAccess} from "./access.ts";
import {cachedReading, readingDay, readingKey, readingPreferences, storeReading} from "./reading-cache.ts";
import {isCacheableReading, isReadingPage} from "../engine/cgi.ts";
import type {RenderProgress} from "./render.ts";

const data = JSON.parse(document.getElementById("request")!.textContent!);
const loading = document.getElementById("loading")!;
const status = document.getElementById("status")!;
const progressBar = document.querySelector<HTMLProgressElement>("#reading-progress")!;
const errorBox = document.getElementById("reading-error")!;
const errorText = document.getElementById("reading-error-text")!;
const retry = document.querySelector<HTMLButtonElement>("#reading-retry")!;
const back = document.querySelector<HTMLButtonElement>("#reading-back")!;
type ReadingResult = {html: string; type: string; cookies: string[]; disposition?: string};

class ReadingError extends Error {
  constructor(message: string, readonly reload = false) {
    super(message);
  }
}

function saveCookies(cookies: string[]) {
  for (const cookie of cookies) {
    if (/^(?:horas(?:p|g[ocp]?)|missa(?:p|pc|g[oc]?)|completed)=/i.test(cookie)) document.cookie = cookie + "; Secure; SameSite=Lax";
  }
}

function renderJob(job: {page: string; query: string}, cookies: string, report?: (progress: RenderProgress) => void): Promise<ReadingResult> {
  return new Promise((resolve, reject) => {
    if (typeof Worker === "undefined") {
      throw new ReadingError("Este navegador não consegue executar o motor litúrgico. Atualize-o ou abra a página em outro navegador.");
    }
    const worker = new Worker("/_engine/render.js", {type:"module"});
    const close = () => {
      clearTimeout(timeout);
      worker.terminate();
    };
    const fail = (message: string, reload = false) => {
      close();
      reject(new ReadingError(message, reload));
    };
    const timeout = setTimeout(() => fail("A página demorou demais para abrir. Confira a conexão e tente novamente."), 120_000);
    worker.onerror = () => fail("Não foi possível iniciar o motor litúrgico. Confira a conexão e tente novamente.");
    worker.onmessageerror = () => fail("Não foi possível receber a página gerada. Tente novamente.");
    worker.onmessage = ({data}) => {
      if (data.progress !== undefined) return report?.(data.progress);
      if (data.error) return fail(data.error, data.reload);
      close();
      resolve(data.result);
    };
    try {
      worker.postMessage({page:job.page, query:job.query, cookies, reportProgress:Boolean(report)});
    } catch {
      fail("Não foi possível iniciar a geração da página. Tente novamente.");
    }
  });
}

function showProgress(progress: RenderProgress) {
  if (progress === "generating") {
    progressBar.removeAttribute("value");
    status.textContent = "Gerando a página e carregando os textos necessários…";
  } else {
    progressBar.max = 2;
    progressBar.value = progress;
    status.textContent = `Carregando o motor e o índice litúrgico (${progress} de 2 recursos prontos)…`;
  }
}

// The original interlinear toggle makes a background CGI form submission to
// persist its preferences. Run that submission too, keeping the current page.
const networkFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input.toString(), location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith("/cgi-bin/") || !(init?.body instanceof FormData)) {
    return networkFetch(input, init);
  }
  const response = await networkFetch(input, {...init, headers:{Accept:"application/vnd.officium.request+json"}});
  if (!response.ok) return response;
  const job = await response.json();
  const result = await renderJob(job, document.cookie);
  saveCookies(result.cookies);
  return new Response(result.html, {headers:{"Content-Type":result.type}});
};

function showReading(html: string) {
  document.open();
  // The chant script also runs on text-only pages without jQuery. The
  // original BODY already handles resize.
  if (data.page === "horas/popup.pl") {
    html = html.replace("while (i <= )", "while (i <= 0)")
      .replace('onload="setsize()"', 'onload="if (typeof setsize === \'function\') setsize()"');
  }
  document.write(html
    .replace('onresize="layoutChant()"', 'onresize="if (typeof layoutChant === \'function\') layoutChant()"')
    .replace("$('.GABC').each(function(gabcidx, gabcSource) {",
      "document.querySelectorAll('.GABC').forEach(function(gabcSource, gabcidx) {")
    .replace('$("body").on("resize", layoutChant());', ''));
  document.close();
  if (data.owner && isReadingPage(data.page)) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => installReaderAccess(data.page), {once:true});
    } else installReaderAccess(data.page);
  }
}

function downloadCalendar(result: ReadingResult) {
  const link = document.createElement("a");
  const calendar = result.html.replace(/^SOURCE:.*$/m, "SOURCE:" + location.href)
    .replace(/^URL:https:\/\/divinumofficium\.com\//gm, "URL:" + location.origin + "/");
  link.href = URL.createObjectURL(new Blob([calendar], {type:result.type}));
  link.download = /filename="([^"]+)"/i.exec(result.disposition ?? "")?.[1] || "calendarium.ics";
  link.textContent = "Baixar calendário";
  status.replaceChildren(link);
  progressBar.hidden = true;
  link.click();
}

async function openReading() {
  const preferences = readingPreferences(document.cookie);
  const day = readingDay();
  const unchanged = () => preferences === readingPreferences(document.cookie) && day === readingDay();
  const key = data.cache ? await readingKey(data.cache, data.page, data.query, day, preferences) : undefined;
  const cached = key ? await cachedReading(key) : undefined;
  if (cached !== undefined && unchanged()) {
    showReading(cached);
    return;
  }

  const storeKey = unchanged() ? key : undefined;
  showProgress(0);
  const result = await renderJob(data, document.cookie, showProgress);
  saveCookies(result.cookies);
  if (result.type.startsWith("text/calendar")) {
    downloadCalendar(result);
    return;
  }
  // Keep preference-changing renders on the normal CGI path. Reuse complete
  // HTML only when it can be displayed without replaying any cookie changes.
  if (storeKey && unchanged() && result.type.startsWith("text/html") && /<\/html\s*>/i.test(result.html)) {
    await storeReading(storeKey, result.html);
  }
  showReading(result.html);
}

async function showFailure(error: unknown) {
  const reload = error instanceof ReadingError && error.reload;
  errorText.textContent = navigator.onLine === false ? "Sem conexão. Reconecte-se e tente novamente." :
    error instanceof ReadingError ? error.message : "Não foi possível abrir a página litúrgica. Tente novamente.";
  retry.textContent = reload ? "Recarregar página" : "Tentar novamente";
  retry.onclick = reload ? () => location.reload() : startReading;
  loading.hidden = true;
  errorBox.hidden = false;

  if (!data.cache || !document.referrer || history.length < 2) return;
  const previous = new URL(document.referrer);
  const prefix = "/cgi-bin/";
  if (previous.origin !== location.origin || previous.href === location.href || !previous.pathname.startsWith(prefix)) return;
  const page = previous.pathname.slice(prefix.length);
  if (!isCacheableReading(page, previous.searchParams)) return;
  const key = await readingKey(data.cache, page, previous.searchParams.toString(), readingDay(), readingPreferences(document.cookie));
  if (key && await cachedReading(key) !== undefined && !errorBox.hidden) {
    back.hidden = false;
    back.onclick = () => history.back();
  }
}

function startReading() {
  errorBox.hidden = true;
  back.hidden = true;
  loading.hidden = false;
  status.textContent = "Preparando a página litúrgica…";
  progressBar.removeAttribute("value");
  void openReading().catch(showFailure);
}

startReading();
