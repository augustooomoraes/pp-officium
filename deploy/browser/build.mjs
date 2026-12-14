import {build} from "esbuild";
import {createHash} from "node:crypto";
import {readFileSync, writeFileSync} from "node:fs";
import {resolve, join} from "node:path";
import {fileURLToPath} from "node:url";

const output = resolve(process.argv[2]);
const engine = join(output, "assets/_engine");
await build({
  absWorkingDir:fileURLToPath(new URL(".", import.meta.url)),
  entryPoints:["reader.ts", "render.ts"], bundle:true, format:"esm", platform:"browser",
  target:"es2022", minify:true, legalComments:"eof",
  // The bridge's optional Node file loader is unused with a supplied wasmModule.
  external:["node:*"],
  alias:{"@officium/perl":join(output, "zeroperl.js")},
  outdir:engine,
});
const version = createHash("sha256");
for (const file of ["reader.js", "render.js", "perl.wasm.gz", "files.json.gz"]) {
  version.update(createHash("sha256").update(readFileSync(join(engine, file))).digest());
}
const revision = version.digest("hex");
writeFileSync(join(output, "reader-version.json"), JSON.stringify(revision));
await build({
  entryPoints:[fileURLToPath(new URL("service-worker.ts", import.meta.url))],
  bundle:true, format:"iife", target:"es2022", minify:true,
  define:{READER_VERSION:JSON.stringify(revision)}, outfile:join(output, "assets/officium-sw.js"),
});
