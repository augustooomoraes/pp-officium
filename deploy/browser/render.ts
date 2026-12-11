import {MemoryFileSystem, ZeroPerl} from "@officium/perl";
import {isPage, runCgi} from "../engine/cgi.ts";
import {gunzipSync} from "fflate";

type FileEntry = [path: string, url: string, offset: number, length: number];
export type RenderProgress = number | "generating";

class ResourceError extends Error {
  constructor(message: string, readonly reload = false, options?: ErrorOptions) {
    super(message, options);
  }
}

function unavailable(resource: string, status: number | "redirect") {
  if (status === "redirect" || status === 401 || status === 403) {
    return new ResourceError("O acesso à leitura precisa ser confirmado. Recarregue a página para entrar novamente.", true);
  }
  return new ResourceError(`Não foi possível carregar ${resource} (HTTP ${status}). Tente novamente em instantes.`);
}

function connectionError(resource: string, cause: unknown) {
  return new ResourceError(`Não foi possível carregar ${resource}. Confira a conexão e tente novamente.`, false, {cause});
}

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
      try {
        xhr.send();
      } catch (error) {
        throw connectionError("os textos litúrgicos", error);
      }
      if (xhr.status !== 200 || !xhr.response) throw unavailable("os textos litúrgicos", xhr.status);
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

let engine: {module: WebAssembly.Module; files: ReturnType<typeof fileSystem>} | undefined;

async function prepareEngine(reportProgress: boolean) {
  if (typeof DecompressionStream === "undefined" || typeof WebAssembly === "undefined" ||
      typeof WebAssembly.compileStreaming !== "function") {
    throw new ResourceError("Este navegador não consegue executar o motor litúrgico. Atualize-o ou abra a página em outro navegador.");
  }
  async function compressed(path: string, type: string, resource: string) {
    const response = await fetch("/_engine/" + path, {redirect:"manual"})
      .catch(error => { throw connectionError(resource, error); });
    if (!response.ok || !response.body) {
      throw unavailable(resource, response.type === "opaqueredirect" ? "redirect" : response.status);
    }
    return new Response(response.body.pipeThrough(new DecompressionStream("gzip")), {headers:{"Content-Type": type}});
  }
  let ready = 0;
  function prepared<T>(resource: T) {
    if (reportProgress) self.postMessage({progress:++ready});
    return resource;
  }
  const [index, module] = await Promise.all([
    compressed("files.json.gz", "application/json", "o índice litúrgico").then(r => r.json()).then(prepared),
    WebAssembly.compileStreaming(compressed("perl.wasm.gz", "application/wasm", "o motor litúrgico")).then(prepared),
  ]);
  return {module, files:fileSystem(index)};
}

self.onmessage = async ({data}) => {
  let failure = "Não foi possível preparar o motor litúrgico. Tente novamente.";
  try {
    if (!isPage(data.page)) throw new Error("Página desconhecida.");
    engine ??= await prepareEngine(data.reportProgress);
    if (data.reportProgress) self.postMessage({progress:"generating"});
    failure = "Não foi possível gerar a página litúrgica. Tente novamente.";
    const result = await runCgi(ZeroPerl, engine.module, engine.files, data.page, data.query, data.cookies);
    self.postMessage({result});
  } catch (error) {
    const knownFailure = error instanceof ResourceError;
    if (!knownFailure) console.error(error);
    self.postMessage({error:knownFailure ? error.message : failure, reload:knownFailure && error.reload});
  }
};
