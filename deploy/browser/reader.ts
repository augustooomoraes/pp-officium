import {installColumnFocus} from "./column-focus.ts";
import {installReaderAccess} from "./access.ts";
import {cachedReading, hasSetup, preferenceCookie, readingDay, readingKey, readingPreferences, storeReading} from "./reading-cache.ts";
import {canonicalHours, isCacheableReading, isReadingPage, maxReadingQueryLength} from "../engine/cgi.ts";
import type {RenderProgress} from "./render.ts";

const data = JSON.parse(document.getElementById("request")!.textContent!);
const navigation = new URL(location.href);
if (navigation.searchParams.has("_officium_online")) {
  navigation.searchParams.delete("_officium_online");
  history.replaceState(history.state, "", navigation);
}
if (data.localVersion) {
  const library = /(?:^|; )__Host-officium-library=([A-Za-z0-9_-]+)\.(owner|reader)(?:;|$)/.exec(document.cookie);
  if (library) {
    data.cache = {account:library[1], version:data.localVersion};
    data.owner = library[2] === "owner";
  }
} else if (data.cache && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/officium-sw.js").catch(() => {});
}
const loading = document.getElementById("loading")!;
const status = document.getElementById("status")!;
const progressBar = document.querySelector<HTMLProgressElement>("#reading-progress")!;
const errorBox = document.getElementById("reading-error")!;
const errorText = document.getElementById("reading-error-text")!;
const retry = document.querySelector<HTMLButtonElement>("#reading-retry")!;
const back = document.querySelector<HTMLButtonElement>("#reading-back")!;
type ReadingResult = {html: string; type: string; cookies: string[]; disposition?: string};
type Job = {page: string; query: string};

class ReadingError extends Error {
  constructor(message: string, readonly reload = false) {
    super(message);
  }
}

function preferenceWrites(cookies: string[]) {
  return cookies.filter(cookie => preferenceCookie.test(cookie.split("=", 1)[0]));
}

function saveCookies(cookies: string[]) {
  for (const cookie of preferenceWrites(cookies)) document.cookie = cookie + "; Secure; SameSite=Lax";
}

function createRenderer() {
  if (typeof Worker === "undefined") {
    throw new ReadingError("Este navegador não consegue executar o motor litúrgico. Atualize-o ou abra a página em outro navegador.");
  }
  return new Worker("/_engine/render.js", {type:"module"});
}

function renderJob(worker: Worker, job: Job, cookies: string, report?: (progress: RenderProgress) => void): Promise<ReadingResult> {
  return new Promise((resolve, reject) => {
    const fail = (message: string, reload = false) => {
      clearTimeout(timeout);
      reject(new ReadingError(message, reload));
    };
    const timeout = setTimeout(() => fail("A página demorou demais para abrir. Confira a conexão e tente novamente."), 120_000);
    worker.onerror = () => fail("Não foi possível iniciar o motor litúrgico. Confira a conexão e tente novamente.");
    worker.onmessageerror = () => fail("Não foi possível receber a página gerada. Tente novamente.");
    worker.onmessage = ({data}) => {
      if (data.progress !== undefined) return report?.(data.progress);
      if (data.error) return fail(data.error, data.reload);
      clearTimeout(timeout);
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
  const worker = createRenderer();
  try {
    const result = await renderJob(worker, job, document.cookie);
    saveCookies(result.cookies);
    return new Response(result.html, {headers:{"Content-Type":result.type}});
  } finally {
    worker.terminate();
  }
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
  if (isReadingPage(data.page)) {
    useReadingUrls(document.forms[0]);
    installColumnFocus();
  }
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

function completeReading(result: ReadingResult) {
  return result.type.startsWith("text/html") && /<\/html\s*>\s*$/i.test(result.html);
}

function formParameters(form: HTMLFormElement, submitter?: HTMLElement | null) {
  const query = new URLSearchParams();
  for (const [name, value] of new FormData(form, submitter)) if (typeof value === "string") query.append(name, value);
  return query;
}

function useReadingUrls(form?: HTMLFormElement) {
  if (form?.method !== "post") return;
  const useGet = (submitter?: HTMLElement | null) => {
    const action = new URL(form.action);
    if (action.origin !== location.origin || !action.pathname.startsWith("/cgi-bin/")) return;
    const query = formParameters(form, submitter);
    if (isCacheableReading(action.pathname.slice("/cgi-bin/".length), query) && query.toString().length <= maxReadingQueryLength) {
      form.method = "get";
      // Keep later submissions on the original path if navigation is cancelled.
      setTimeout(() => { form.method = "post"; }, 0);
    }
  };
  // The legacy menu calls submit() directly, which does not fire submit events.
  const submit = form.submit.bind(form);
  form.submit = () => { useGet(); submit(); };
  form.addEventListener("submit", event => useGet(event.submitter));
}

function otherHours(job: Job) {
  if (!/^horas\/[CP]?officium\.pl$/.test(job.page)) return [];
  const form = document.forms[0];
  if (!form) return [];

  const current = new URLSearchParams(job.query);
  const formQuery = formParameters(form);
  const pathname = "/cgi-bin/" + job.page;
  const jobs = canonicalHours.flatMap(hour => {
    const command = "pray" + hour;
    if (job.page === "horas/Pofficium.pl") {
      const link = Array.from(form.querySelectorAll<HTMLAnchorElement>('a[href*="&dioecesis="]')).find(anchor =>
        anchor.textContent === hour && anchor.origin === location.origin && anchor.pathname === pathname);
      if (!link) return [];
      const url = new URL(link.href);
      return url.searchParams.get("command") === command ? [{page:job.page, query:url.searchParams.toString()}] : [];
    }
    if (!form.querySelector(`a[onclick="hset('${hour}');"]`)) return [];
    // Match hset() and clearradio() for the same-day menu. The other
    // controls keep their submitted values, including the full setup.
    const query = new URLSearchParams(formQuery);
    if (query.has("popup")) query.set("popup", "0");
    if (current.get("caller") && current.get("caller") !== "0") query.set("caller", "1");
    query.set("command", command);
    return [{page:job.page, query:query.toString()}];
  });
  const currentHour = jobs.findIndex(next => new URLSearchParams(next.query).get("command") === current.get("command"));
  return jobs.slice(currentHour + 1).concat(jobs.slice(0, currentHour + 1));
}

async function prepareHours(worker: Worker, day: string, preferences: string) {
  const unchanged = () => day === readingDay() && preferences === readingPreferences(data.page, data.query, document.cookie);
  const cookies = document.cookie;
  for (const job of otherHours(data)) {
    if (!unchanged()) return;
    const jobPreferences = readingPreferences(job.page, job.query, cookies);
    const key = await readingKey(data.cache, job.page, job.query, day, jobPreferences);
    if (!key || await cachedReading(key) !== undefined) continue;
    const result = await renderJob(worker, job, cookies);
    // Defer all cookie writes until the hour is actually opened. Render
    // commands which update the daily completion marker in the foreground.
    const writes = preferenceWrites(result.cookies);
    if (unchanged() && completeReading(result) && !writes.some(cookie => cookie.startsWith("completed="))) {
      await storeReading(key, {html:result.html, cookies:writes});
    }
  }
}

async function openReading() {
  const currentPreferences = () => readingPreferences(data.page, data.query, document.cookie);
  const preferences = currentPreferences();
  const day = readingDay();
  const unchanged = () => preferences === currentPreferences() && day === readingDay();
  const key = data.cache ? await readingKey(data.cache, data.page, data.query, day, preferences) : undefined;
  const cached = key ? await cachedReading(key) : undefined;
  if (cached !== undefined && unchanged()) {
    saveCookies(cached.cookies ?? []);
    const savedPreferences = currentPreferences();
    if (savedPreferences !== preferences) {
      const savedKey = await readingKey(data.cache, data.page, data.query, day, savedPreferences);
      if (savedKey) await storeReading(savedKey, {html:cached.html});
    }
    showReading(cached.html);
    return;
  }

  if (data.localVersion) {
    if (!navigator.onLine) throw new ReadingError("Esta leitura ainda não está salva neste aparelho. Conecte-se para abri-la.");
    navigation.searchParams.set("_officium_online", "1");
    location.replace(navigation);
    return;
  }
  showProgress(0);
  const worker = createRenderer();
  let preparing = false;
  try {
    const cookies = document.cookie;
    const inputPreferences = readingPreferences(data.page, data.query, cookies);
    const result = await renderJob(worker, data, cookies, showProgress);
    const canStore = key && day === readingDay() && inputPreferences === currentPreferences();
    saveCookies(result.cookies);
    if (result.type.startsWith("text/calendar")) {
      downloadCalendar(result);
      return;
    }
    // The CGI emits the preferences it used for the page. Cache against
    // those saved values so the very first visit survives a restart.
    const savedPreferences = currentPreferences();
    let stored = false;
    if (canStore && completeReading(result)) {
      const savedKey = await readingKey(data.cache, data.page, data.query, day, savedPreferences);
      const writes = hasSetup(data.page, data.query) ? preferenceWrites(result.cookies).filter(cookie => !cookie.startsWith("completed=")) : undefined;
      if (savedKey) stored = await storeReading(savedKey, {html:result.html, cookies:writes});
    }
    showReading(result.html);
    if (stored && data.page.startsWith("horas/")) {
      preparing = true;
      const prepare = () => {
        void prepareHours(worker, day, savedPreferences).catch(() => {}).finally(() => worker.terminate());
      };
      // The upstream startup handler fills in the browser date on load.
      if (document.readyState === "complete") setTimeout(prepare, 0);
      else window.addEventListener("load", () => setTimeout(prepare, 0), {once:true});
    }
  } finally {
    if (!preparing) worker.terminate();
  }
}

async function showFailure(error: unknown) {
  const reload = error instanceof ReadingError && error.reload;
  errorText.textContent = navigator.onLine === false && !data.localVersion ? "Sem conexão. Reconecte-se e tente novamente." :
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
  const query = previous.searchParams.toString();
  const key = await readingKey(data.cache, page, query, readingDay(), readingPreferences(page, query, document.cookie));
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
