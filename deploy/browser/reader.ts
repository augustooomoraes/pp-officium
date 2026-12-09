import {installReaderAccess} from "./access.ts";

const data = JSON.parse(document.getElementById("request")!.textContent!);
const status = document.getElementById("status")!;
function saveCookies(cookies: string[]) {
  for (const cookie of cookies) {
    if (/^(?:horas(?:p|g[ocp]?)|missa(?:p|pc|g[oc]?)|completed)=/i.test(cookie)) document.cookie = cookie + "; Secure; SameSite=Lax";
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
  return new Promise((resolve, reject) => {
    const worker = new Worker("/_engine/render.js", {type:"module"});
    worker.onerror = event => {worker.terminate(); reject(new Error(event.message));};
    worker.onmessage = ({data}) => {
      worker.terminate();
      if (data.error) return reject(new Error(data.error));
      saveCookies(data.result.cookies);
      resolve(new Response(data.result.html, {headers:{"Content-Type":data.result.type}}));
    };
    worker.postMessage({...job, cookies:document.cookie});
  });
};
const renderer = new Worker("/_engine/render.js", {type:"module"});
function failure(message: string) {
  renderer.terminate();
  status.textContent = "Não foi possível abrir a página. " + message;
}
renderer.onerror = event => failure(event.message || "Recarregue a página para tentar novamente.");
renderer.onmessage = ({data: reply}) => {
  if (reply.error) return failure(reply.error);
  renderer.terminate();
  const result = reply.result;
  saveCookies(result.cookies);
  if (result.type.startsWith("text/calendar")) {
    const link = document.createElement("a");
    const calendar = result.html.replace(/^SOURCE:.*$/m, "SOURCE:" + location.href)
      .replace(/^URL:https:\/\/divinumofficium\.com\//gm, "URL:" + location.origin + "/");
    link.href = URL.createObjectURL(new Blob([calendar], {type:result.type}));
    link.download = /filename="([^"]+)"/i.exec(result.disposition)?.[1] || "calendarium.ics";
    link.textContent = "Baixar calendário";
    status.replaceChildren(link);
    link.click();
    return;
  }
  document.open();
  // The chant script also runs on text-only pages without jQuery. The
  // original BODY already handles resize.
  let html = result.html;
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
  if (data.owner && /^(?:horas\/[CP]?officium|missa\/C?missa)\.pl$/.test(data.page)) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => installReaderAccess(data.page), {once:true});
    } else installReaderAccess(data.page);
  }
};
renderer.postMessage({...data, cookies:document.cookie});
