import {readingShell} from "./shell.ts";
import {isCacheableReading} from "../engine/cgi.ts";

declare const READER_VERSION: string;
const sw = self as unknown as ServiceWorkerGlobalScope;
const prefix = "officium-presentation-";
const name = prefix + READER_VERSION;
const reader = "/_engine/reader.js";
const readerUrl = reader + "?v=" + READER_VERSION;
const files = [readerUrl, "/", "/www/js/util.js"];
sw.addEventListener("install", event => {
  // Route cold starts to the local reader before Chromium speculates on a network navigation.
  if (event.addRoutes) event.waitUntil(event.addRoutes({
    condition:{requestMode:"navigate", requestMethod:"get"}, source:"fetch-event",
  }));
  event.waitUntil((async () => {
    const cache = await caches.open(name);
    for (const path of files) {
      const response = await fetch(path, {redirect:"error", cache:"reload"});
      if (!response.ok) throw new Error("Recurso indisponível");
      if (path === readerUrl && response.headers.get("X-Officium-Version") !== READER_VERSION) throw new Error("Versão alterada");
      await cache.put(path, response);
    }
    await sw.skipWaiting();
  })());
});
sw.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== name) await caches.delete(key);
    await sw.clients.claim();
  })());
});

sw.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== sw.location.origin) return;
  const page = url.pathname.slice("/cgi-bin/".length);
  if (request.mode === "navigate" && url.pathname.startsWith("/cgi-bin/") &&
      !url.searchParams.has("_officium_online") && isCacheableReading(page, url.searchParams)) {
    event.respondWith(readingShell({page, query:url.searchParams.toString(), localVersion:READER_VERSION}, READER_VERSION));
    return;
  }
  const home = ["/", "/index.html"].includes(url.pathname) && !url.search;
  const presentation = /^\/(?:www\/(?:js\/[^/]+\.js|[^?]+\.(?:css|gif|png|jpe?g))|(?:favicon[^/]*|apple-icon[^/]*|android-icon[^/]*)\.(?:ico|png)|manifest\.json)$/i;
  if (!home && url.pathname + url.search !== readerUrl && !presentation.test(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(name);
    const key = home ? "/" : request.url;
    const saved = await cache.match(key);
    if (saved) return saved;
    const result = await fetch(request);
    if (result.ok && result.type === "basic" && !result.redirected && !request.headers.has("range")) {
      try { await cache.put(key, result.clone()); } catch { /* Storage is optional. */ }
    }
    return result;
  })());
});
