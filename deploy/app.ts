import {withLiturgicalContent} from "./worker.mjs";
import {isCacheableReading, isPage} from "./engine/cgi.ts";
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
    const cache = isCacheableReading(page, query) ? {account:await cacheAccount(), version:readerVersion} : undefined;
    const data = JSON.stringify({...job, owner:role === "owner", cache}).replaceAll("<", "\\u003c");
    return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Divinum Officium</title>
<p id="status" role="status">Preparando a página litúrgica…</p><noscript>Ative o JavaScript para gerar a página neste navegador.</noscript>
<script type="application/json" id="request">${data}</script><script type="module" src="/_engine/reader.js"></script></html>`,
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
