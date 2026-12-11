import {withLiturgicalContent} from "./worker.mjs";
import {isCacheableReading, isPage, maxReadingQueryLength} from "./engine/cgi.ts";
import {asset, staticContent, type Assets} from "./proof/packs.ts";
import readerVersion from "./proof/generated/reader-version.json";

export {ReaderAccess} from "./reader-access.ts";

export default withLiturgicalContent(async (
  request: Request, env: {ASSETS: Assets}, role: "owner" | "reader", cacheAccount: () => Promise<string>,
) => {
  const url = new URL(request.url);
  const page = url.pathname.slice("/cgi-bin/".length);
  if (url.pathname.startsWith("/cgi-bin/")) {
    if (!isPage(page)) return new Response("Página desconhecida.", {status:404});
    let query = url.searchParams;
    if (request.method === "POST") {
      const type = request.headers.get("Content-Type") || "";
      if (type.startsWith("application/x-www-form-urlencoded")) query = new URLSearchParams(await request.text());
      else if (type.startsWith("multipart/form-data")) {
        query = new URLSearchParams();
        for (const [k,v] of await request.formData()) if (typeof v === "string") query.append(k,v);
      } else return new Response(null, {status:415});
    } else if (!["GET","HEAD"].includes(request.method)) return new Response(null, {status:405});
    const job = {page, query:query.toString()};
    if (request.headers.get("Accept") === "application/vnd.officium.request+json") return Response.json(job);
    const cacheable = isCacheableReading(page, query);
    // Give form submissions a reopenable URL while keeping partial CGI and
    // preference-changing commands on their original path.
    if (request.method === "POST" && cacheable && job.query.length <= maxReadingQueryLength) {
      url.search = job.query;
      return new Response(null, {status:303, headers:{Location:url.href}});
    }
    const cache = cacheable ? {account:await cacheAccount(), version:readerVersion} : undefined;
    const data = JSON.stringify({...job, owner:role === "owner", cache}).replaceAll("<", "\\u003c");
    return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Divinum Officium</title>
<style>
  body{font:1rem/1.5 system-ui,sans-serif;margin:0;padding:2rem 1rem;color:#24221f;background:#faf8f4}
  main{max-width:32rem;margin:auto;padding:1.5rem;background:#fff;border:1px solid #ded8ce;border-radius:.75rem}
  h1{margin:0 0 .75rem;font:1.5rem Georgia,serif}
  p{margin:0 0 .75rem}
  progress{width:100%;accent-color:#7c3236}
  #reading-error{color:#7c252b}
  button{font:inherit;padding:.4rem .75rem;margin:.25rem .25rem 0 0;cursor:pointer}
</style>
<main>
  <h1>Divinum Officium</h1>
  <div id="loading"><p id="status" role="status">Preparando a página litúrgica…</p>
    <progress id="reading-progress" aria-label="Andamento da abertura da página"></progress>
  </div>
  <div id="reading-error" hidden>
    <p id="reading-error-text" role="alert">Não foi possível iniciar o leitor. Confira a conexão e recarregue a página.</p>
    <button id="reading-retry" type="button" onclick="location.reload()">Recarregar página</button>
    <button id="reading-back" type="button" hidden>Voltar à leitura anterior</button>
  </div>
  <noscript><style>#loading{display:none}</style>Ative o JavaScript para gerar a página neste navegador.</noscript>
</main>
<script type="application/json" id="request">${data}</script>
<script type="module" src="/_engine/reader.js"
  onerror="document.getElementById('loading').hidden = true; document.getElementById('reading-error').hidden = false"></script></html>`,
      {headers:{"Content-Type":"text/html; charset=utf-8"}});
  }
  if (!["GET","HEAD"].includes(request.method)) return new Response(null, {status:405});
  if (url.pathname.startsWith("/_engine/") || /^\/_packs\/[a-f0-9]{64}\.bin$/.test(url.pathname)) {
    const validators = new Headers();
    const etag = request.headers.get("If-None-Match");
    if (etag) validators.set("If-None-Match", etag);
    const result = await asset(env.ASSETS, url.pathname, validators);
    const headers = new Headers(result.headers);
    if (result.ok || result.status === 304) headers.set("Cache-Control", "private, no-cache");
    return new Response(result.body, {status:result.status, headers});
  }
  return staticContent(url.pathname, env.ASSETS);
});
