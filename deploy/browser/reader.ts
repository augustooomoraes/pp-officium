import {installReaderAccess} from "./access.ts";
import {cachedReading, readingDay, readingKey, readingPreferences, storeReading} from "./reading-cache.ts";
import {isReadingPage} from "../engine/cgi.ts";

const data = JSON.parse(document.getElementById("request")!.textContent!);
const status = document.getElementById("status")!;
type ReadingResult = {html: string; type: string; cookies: string[]; disposition?: string};

function saveCookies(cookies: string[]) {
  for (const cookie of cookies) {
    if (/^(?:horas(?:p|g[ocp]?)|missa(?:p|pc|g[oc]?)|completed)=/i.test(cookie)) document.cookie = cookie + "; Secure; SameSite=Lax";
  }
}

function renderJob(job: {page: string; query: string}, cookies: string): Promise<ReadingResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker("/_engine/render.js", {type:"module"});
    const fail = (message: string) => {
      worker.terminate();
      reject(new Error(message));
    };
    worker.onerror = event => fail(event.message || "Recarregue a página para tentar novamente.");
    worker.onmessageerror = () => fail("Não foi possível receber a leitura.");
    worker.onmessage = ({data}) => {
      if (data.error) return fail(data.error);
      worker.terminate();
      resolve(data.result);
    };
    worker.postMessage({page:job.page, query:job.query, cookies});
  });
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
  const result = await renderJob(data, document.cookie);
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

void openReading().catch(error => {
  status.textContent = "Não foi possível abrir a página. " + (error instanceof Error ? error.message : String(error));
});
