import manifest from "./generated/manifest.json";

export interface Assets { fetch(request: Request): Promise<Response> }
type Part = {name: string; first: string; last: string};
export const groups: Record<string, Part[]> = manifest.groups;
export const largeFiles: Record<string, {chunks: string[]; size: number}> = manifest.large;

export async function asset(assets: Assets, path: string, headers?: HeadersInit) {
  return assets.fetch(new Request("https://assets.invalid" + path, {headers}));
}

export async function readPack(assets: Assets, part: Part) {
  const result = await asset(assets, "/_packs/" + part.name);
  if (!result.ok) throw new Error("Pacote indisponível: " + part.name);
  const bytes = new Uint8Array(await new Response(result.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const header = new DataView(bytes.buffer).getUint32(0, true);
  const index: [string, number][] = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + header)));
  let offset = header + 4;
  return index.map(([name, length]) => {
    const view = bytes.subarray(offset, offset + length);
    offset += length;
    return {name, view};
  });
}

export async function staticContent(path: string, assets: Assets) {
  if (path.startsWith("/_packs/") || path.startsWith("/_sources/")) return new Response(null, { status: 404 });
  const large = Object.hasOwn(largeFiles, path) && largeFiles[path];
  if (large) {
    const chunks = large.chunks[Symbol.iterator]();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const body = new ReadableStream({
      async pull(controller) {
        for (;;) {
          if (!reader) {
            const next = chunks.next();
            if (next.done) return controller.close();
            const part = await asset(assets, "/_packs/" + next.value);
            if (!part.ok || !part.body) throw new Error("Fragmento indisponível");
            reader = part.body.getReader();
          }
          const chunk = await reader.read();
          if (!chunk.done) return controller.enqueue(chunk.value);
          reader.releaseLock();
          reader = undefined;
        }
      },
      cancel(reason) { return reader?.cancel(reason); },
    });
    return new Response(body, {headers: {"Content-Type": "application/pdf", "Content-Length": String(large.size)}});
  }
  if (path.startsWith("/www/")) {
    let name: string;
    try { name = "/web" + decodeURI(path); }
    catch { return new Response(null, {status:400}); }
    const sections = name.slice(4).split("/");
    const group = (sections[2] === "horas" || sections[2] === "missa") && sections.length > 4 ? sections[3] : "tables";
    const part = Object.hasOwn(groups, group) && groups[group].find(p => p.first <= name && name <= p.last);
    if (part) {
      const source = "/_sources/" + part.name;
      const index = await asset(assets, source + ".json");
      if (!index.ok) throw new Error("Índice de textos indisponível.");
      const offsets: Record<string, [number, number]> = await index.json();
      if (Object.hasOwn(offsets, name)) {
        const [start, length] = offsets[name];
        const headers = {"Content-Type":"text/plain; charset=utf-8", "Content-Length":String(length)};
        if (!length) return new Response(null, {headers});
        const response = await asset(assets, source, {Range:`bytes=${start}-${start + length - 1}`});
        if (response.status === 206) return new Response(response.body, {headers});
        if (!response.ok) throw new Error("Texto indisponível.");
        return new Response((await response.arrayBuffer()).slice(start, start + length), {headers});
      }
    }
  }
  return asset(assets, path === "/" ? "/index.html" : path);
}
