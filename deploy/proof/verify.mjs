import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash, randomBytes} from "node:crypto";
import {readFileSync, writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {SignJWT} from "jose";
import {createTestHarness} from "wrangler";

const cases = JSON.parse(readFileSync(new URL("cases.json", import.meta.url)));
const origin = "https://pp-officium.cdm-augusto.workers.dev";
const secret = randomBytes(40).toString("hex");
const email = "reader@example.test";
const secrets = {GOOGLE_CLIENT_ID:"test-id", GOOGLE_CLIENT_SECRET:"test-client", ALLOWED_EMAIL:email, SESSION_SECRET:secret};
const baseConfig = JSON.parse(readFileSync(new URL("wrangler.jsonc", import.meta.url)));
const config = { ...baseConfig, main: fileURLToPath(new URL("worker.ts", import.meta.url)),
  assets: {...baseConfig.assets, directory:fileURLToPath(new URL("generated/assets", import.meta.url))}, vars:secrets };
const server = createTestHarness({ workers: [{config}] });
async function session(address) {
  const token = await new SignJWT({sub:"test-reader", email:address})
    .setProtectedHeader({alg:"HS256"}).setAudience("session").setIssuer(origin)
    .setIssuedAt().setExpirationTime("5m").sign(new TextEncoder().encode(secret));
  return "__Host-officium-session=" + token;
}
// Windows reports CPU for the local workerd process (all threads) and peak RSS.
// A separate process hosts the harness. Neither number is a Cloudflare isolate metric.
function processes() {
  if (process.platform !== "win32") return [];
  const cmd = "ConvertTo-Json -Compress -InputObject @(Get-Process workerd -ErrorAction SilentlyContinue | Select-Object Id,CPU,PeakWorkingSet64)";
  return JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd], {encoding:"utf8"}));
}
const initial = new Set(processes().map(p => p.Id));
const current = () => {
  const children = processes().filter(p => !initial.has(p.Id));
  return children.length ? {
    ids: children.map(p => p.Id).sort().join(","),
    cpu: children.reduce((total, p) => total + p.CPU * 1000, 0),
    peak: Math.max(...children.map(p => p.PeakWorkingSet64)),
  } : null;
};
try {
  await server.listen();
  const cookie = await session(email);
  const wrong = await session("other@example.test");
  for (const path of ["/", "/cgi-bin/horas/officium.pl", "/cgi-bin/missa/missa.pl", "/cgi-bin/horas/kalendar.pl", "/www/horas/Latin/Sancti/12-08.txt", "/_packs/0.bin", "/www/horas/Help/Rubrics/EnglishDORubrics.pdf"]) {
    for (const value of ["", wrong]) {
      const res = await server.fetch(origin + path, {headers:{Cookie:value}, redirect:"manual"});
      assert.equal(res.status, 303, path);
      assert.equal(new URL(res.headers.get("location")).origin, "https://accounts.google.com");
      assert.equal(await res.text(), "");
    }
  }
  console.log("Login: 14 acessos diretos anônimos ou com e-mail fora da lista encaminhados ao Google.");
  const fallback = await server.fetch(origin + "/_packs/0.bin", {headers:{Cookie:cookie}});
  assert.equal(fallback.status, 404);
  const textPath = "/www/horas/Latin/Sancti/12-08.txt";
  const direct = await server.fetch(origin + textPath, {headers:{Cookie:cookie}});
  assert.equal(direct.status, 200);
  assert.equal(direct.headers.get("cache-control"), "private, no-store");
  const source = execFileSync("git", ["show", "466cc680317df5cac828ee9a427801a6598177e0:web" + textPath]);
  assert(Buffer.from(await direct.arrayBuffer()).equals(source), "O arquivo direto diverge do blob Git");
  let mismatches = 0;
  for (const {id, page, params} of cases) {
    const before = current();
    const start = performance.now();
    const res = await server.fetch(origin + "/cgi-bin/" + page + "?" + new URLSearchParams(params), {headers:{Cookie:cookie}});
    const bytes = Buffer.from(await res.arrayBuffer());
    const wallMs = Math.round(performance.now() - start);
    const after = current();
    if (res.status !== 200) {
      console.error(bytes.toString().slice(0, 400), server.getLogs().slice(-2));
      throw new Error(id + ": HTTP " + res.status);
    }
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    const expected = readFileSync(new URL("reference/" + id + ".html", import.meta.url));
    const match = bytes.equals(expected);
    if (!match) {
      mismatches++;
      writeFileSync(new URL("generated/" + id + ".actual.html", import.meta.url), bytes);
    }
    const cpuMs = after && before?.ids === after.ids ? after.cpu - before.cpu : null;
    console.log(JSON.stringify({id,match,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex"),wallMs,
      workerdCpuMs:cpuMs, processPeakRSS:after?.peak, wasmBytes:res.headers.get("x-officium-wasm-bytes")}));
  }
  assert.equal(mismatches, 0, "Divergências entre corpos HTML completos");
} finally {
  await server.close();
}
