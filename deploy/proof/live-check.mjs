import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const origin = "https://pp-officium.cdm-augusto.workers.dev";
const {groups} = JSON.parse(readFileSync(new URL("generated/manifest.json", import.meta.url)));
const paths = ["/", "/index.html", "/officium-sw.js", "/cgi-bin/horas/officium.pl?command=prayLaudes",
  "/cgi-bin/missa/missa.pl", "/cgi-bin/horas/kalendar.pl", "/www/horas/Latin/Sancti/12-08.txt",
  "/www/horas/Help/Rubrics/EnglishDORubrics.pdf", "/_engine/render.js", "/_engine/reader.js",
  "/_engine/perl.wasm.gz", "/_engine/files.json.gz", "/_packs/" + groups.program[0].name,
  "/_sources/" + groups.Latin[0].name];
for (const path of paths) {
  for (const method of ["GET", "HEAD"]) {
    const response = await fetch(origin + path, {method, redirect:"manual"});
    assert.equal(response.status, 303, method + " " + path);
    const google = new URL(response.headers.get("location"));
    assert.equal(google.origin, "https://accounts.google.com");
    assert.equal(google.searchParams.get("redirect_uri"), origin + "/oauth2/callback");
    assert.equal(google.searchParams.get("code_challenge_method"), "S256");
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.equal(await response.text(), "");
  }
  console.log("GET e HEAD privados", path);
}
const expired = await fetch(origin + "/oauth2/callback", {redirect:"manual"});
assert.equal(expired.status, 400);
console.log(paths.length * 2, "leituras anônimas protegidas. Callback sem transação recusado.");
