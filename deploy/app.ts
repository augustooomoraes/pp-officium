import {readingShell} from "./browser/shell.ts";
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
    query.delete("_officium_online");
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
    const result = readingShell({...job, owner:role === "owner", cache}, readerVersion);
    if (cache) result.headers.append("Set-Cookie", `__Host-officium-library=${cache.account}.${role}; Path=/; Secure; SameSite=Lax; Max-Age=31536000`);
    return result;
  }
  if (!["GET","HEAD"].includes(request.method)) return new Response(null, {status:405});
  if (url.pathname.startsWith("/_engine/") || /^\/_packs\/[a-f0-9]{64}\.bin$/.test(url.pathname)) {
    const validators = new Headers();
    const etag = request.headers.get("If-None-Match");
    if (etag) validators.set("If-None-Match", etag);
    const result = await asset(env.ASSETS, url.pathname, validators);
    const headers = new Headers(result.headers);
    if (url.pathname === "/_engine/reader.js") headers.set("X-Officium-Version", readerVersion);
    if (result.ok || result.status === 304) headers.set("Cache-Control", "private, no-cache");
    return new Response(result.body, {status:result.status, headers});
  }
  return staticContent(url.pathname, env.ASSETS);
});
