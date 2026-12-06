import {build} from "esbuild";
import {resolve, join} from "node:path";
import {fileURLToPath} from "node:url";

const output = resolve(process.argv[2]);
await build({
  absWorkingDir:fileURLToPath(new URL(".", import.meta.url)),
  entryPoints:["reader.ts", "render.ts"], bundle:true, format:"esm", platform:"browser",
  target:"es2022", minify:true, legalComments:"eof",
  // The bridge's optional Node file loader is unused with a supplied wasmModule.
  external:["node:*"],
  alias:{"@officium/perl":join(output, "zeroperl.js")},
  outdir:join(output, "assets/_engine"),
});
