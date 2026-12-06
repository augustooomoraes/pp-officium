import {MemoryFileSystem, ZeroPerl} from "@officium/perl";
import {isPage, runCgi} from "../engine/cgi.ts";
import {gunzipSync} from "fflate";

type FileEntry = [path: string, url: string, offset: number, length: number];

// Perl performs synchronous stat/open calls. Only materialise the packs it touches.
// Synchronous XHR is confined to this dedicated worker, outside the UI thread.
function fileSystem(entries: FileEntry[]) {
  const vfs = new MemoryFileSystem({"/":"", "/zeroperl":""});
  const cache = new Map<string, Uint8Array>();
  function contents(url: string) {
    let bytes = cache.get(url);
    if (!bytes) {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", url, false);
      xhr.responseType = "arraybuffer";
      xhr.send();
      if (xhr.status !== 200 || !xhr.response) throw new Error("Não foi possível carregar os dados da sessão.");
      bytes = new Uint8Array(xhr.response);
      if (url.startsWith("/_packs/")) bytes = gunzipSync(bytes);
      cache.set(url, bytes);
    }
    return bytes;
  }
  for (const [path, url, offset, length] of entries) {
    vfs.setNode(path, {type:"file", get content() { return contents(url).subarray(offset, offset + length); }});
  }
  return vfs;
}

self.onmessage = async ({data}) => {
  try {
    if (!isPage(data.page)) throw new Error("Página desconhecida.");
    async function compressed(path: string, type: string) {
      const response = await fetch("/_engine/" + path);
      if (!response.ok || !response.body) throw new Error("Recurso indisponível: " + path);
      return new Response(response.body.pipeThrough(new DecompressionStream("gzip")), {headers:{"Content-Type": type}});
    }
    const [index, module] = await Promise.all([
      compressed("files.json.gz", "application/json").then(r => r.json()),
      WebAssembly.compileStreaming(compressed("perl.wasm.gz", "application/wasm")),
    ]);
    const result = await runCgi(ZeroPerl, module, fileSystem(index), data.page, data.query, data.cookies);
    self.postMessage({result});
  } catch (error) {
    self.postMessage({error:String(error)});
  }
};
