import assert from "node:assert/strict";
import {createHash, randomBytes} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync, writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {SignJWT} from "jose";
import {chromium} from "playwright-core";
import {createTestHarness} from "wrangler";

const origin = "https://pp-officium.cdm-augusto.workers.dev";
const email = "reader@example.test";
const secret = randomBytes(40).toString("hex");
const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url)));
config.main = fileURLToPath(new URL("../app.ts", import.meta.url));
config.assets.directory = fileURLToPath(new URL("generated/assets", import.meta.url));
config.dev = {host:new URL(origin).host, upstream_protocol:"https"};
config.vars = {ALLOWED_EMAIL:email, SESSION_SECRET:secret, GOOGLE_CLIENT_ID:"local-id", GOOGLE_CLIENT_SECRET:"local-client"};
const server = createTestHarness({workers:[{config}]});
function makeSession(email, sub) {
  return new SignJWT({sub, email}).setProtectedHeader({alg:"HS256"})
    .setIssuedAt().setIssuer(origin).setAudience("session").setExpirationTime("1h").sign(new TextEncoder().encode(secret));
}
const session = await makeSession(email, "test-owner");
const requested = process.argv.slice(2);
const cases = JSON.parse(readFileSync(new URL("reference/browser-cases.json", import.meta.url)))
  .filter(test => !requested.length || requested.includes(test.id));
assert(cases.length && requested.every(id => cases.some(test => test.id === id)));
const sha = b => createHash("sha256").update(b).digest("hex");
let browser;
try {
  await server.listen();
  const manifest = JSON.parse(readFileSync(new URL("generated/manifest.json", import.meta.url)));
  const direct = ["/", "/cgi-bin/horas/officium.pl", "/cgi-bin/missa/missa.pl", "/cgi-bin/horas/kalendar.pl", "/www/horas/Latin/Sancti/12-08.txt",
    "/www/horas/Help/Rubrics/EnglishDORubrics.pdf", "/_engine/render.js", "/_engine/perl.wasm.gz", "/_engine/files.json.gz", "/_packs/" + manifest.groups.program[0].name];
  for (const path of direct) {
    const r = await server.fetch(origin + path, {redirect:"manual"});
    assert.equal(r.status, 303, path);
    assert.equal(new URL(r.headers.get("location")).origin, "https://accounts.google.com");
    assert.equal(await r.text(), "");
  }
  console.log(direct.length, "rotas exigem login no Worker de entrega.");
  const credentials = {Cookie:"__Host-officium-session=" + session};
  for (const path of ["/_engine/perl.wasm.gz", "/_packs/" + manifest.groups.program[0].name]) {
    const asset = await server.fetch(origin + path, {headers:credentials, redirect:"manual"});
    assert.equal(asset.status, 200, path);
    assert.equal(asset.headers.get("cache-control"), "private, no-cache");
    const etag = asset.headers.get("etag");
    assert(etag, path);
    await asset.arrayBuffer();
    const conditional = {"If-None-Match":etag};
    const validated = await server.fetch(origin + path, {headers:{...credentials,...conditional}, redirect:"manual"});
    assert.equal(validated.status, 304, path);
    assert.equal((await validated.arrayBuffer()).byteLength, 0);
    const denied = await server.fetch(origin + path, {headers:conditional, redirect:"manual"});
    assert.equal(denied.status, 303, path);
    console.log(path, "ETag, 304 sem corpo com sessão, 303 sem sessão.");
  }
  const readingPath = "/cgi-bin/horas/officium.pl?command=prayLaudes";
  const reading = await server.fetch(origin + readingPath, {headers:credentials});
  assert.equal(reading.headers.get("cache-control"), "private, no-store");
  await reading.text();
  assert.equal((await server.fetch(origin + "/api/reader-access")).status, 401);
  const ownerMutation = {method:"DELETE", headers:{...credentials,Origin:origin}, body:new URLSearchParams({email})};
  assert.equal((await server.fetch(origin + "/api/reader-access", ownerMutation)).status, 409);
  assert.equal((await server.fetch(origin + "/api/reader-access", {
    ...ownerMutation, headers:{...credentials,Origin:"https://not-the-app.example.test"},
  })).status, 403);
  for (const path of ["/www/horas/Latin/Sancti/12-08.txt", "/www/horas/Vietnamice/Psalterium/Special/Prima%20Special.txt",
    "/www/horas/Help/Rubrics/EnglishDORubrics.pdf", "/"]) {
    const result = await server.fetch(origin + path, {headers:credentials, redirect:"manual"});
    assert.equal(result.status, 200, path);
    const bytes = Buffer.from(await result.arrayBuffer());
    const gitHash = execFileSync("git", ["rev-parse", manifest.revision + ":web" + (path === "/" ? "/index.html" : decodeURI(path))], {encoding:"utf8"}).trim();
    assert.equal(createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex"), gitHash, path);
    console.log(path, bytes.length, "bytes iguais ao Git.");
  }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {});
  const context = await browser.newContext({
    serviceWorkers:"block", viewport:{width:412,height:915}, isMobile:true, hasTouch:true,
  });
  const external = new Set();
  let requests = 0, delivered = 0;
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) { external.add(url.origin); return route.abort(); }
    const headers = await req.allHeaders();
    const res = await server.fetch(url.href, {method:req.method(), headers, body:req.postDataBuffer() ?? undefined, redirect:"manual"});
    const out = Object.fromEntries(res.headers);
    delete out["content-encoding"];
    delete out["transfer-encoding"];
    const body = Buffer.from(await res.arrayBuffer());
    requests++;
    delivered += body.length;
    await route.fulfill({status:res.status, headers:out, body});
  });
  await context.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      postMessage(job) {
        // A prova de paridade observa a navegação. A pré-geração é
        // exercitada com o menu real em cache-check.mjs.
        if (this.sent) return;
        this.sent = true;
        super.postMessage(job);
      }

      constructor(...args) {
        super(...args);
        this.addEventListener("message", ({data}) => {
          if (data.result || data.error) window.reportRender(data);
        });
      }
    };
  });
  const page = await context.newPage();
  let settle;
  await page.exposeFunction("reportRender", result => settle?.(result));
  const pageErrors = [];
  page.on("pageerror", error => { pageErrors.push(error.message); console.error("Erro da página:", error.message.slice(0,200)); });
  let mismatches = 0;
  async function resetCookies() {
    await context.clearCookies();
    await context.addCookies([{name:"__Host-officium-session", value:session, url:origin, secure:true, httpOnly:true, sameSite:"Lax"}]);
  }
  function rendering() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Tempo esgotado ao gerar a página.")), 300000);
      timer.unref();
      settle = result => {clearTimeout(timer); resolve(result);};
    });
  }
  for (const {id,page:script,params} of cases) {
    await resetCookies();
    const capture = rendering();
    const download = id.startsWith("ical") ? page.waitForEvent("download", {timeout:300000}) : null;
    const start = performance.now(), previousBytes = delivered, previousRequests = requests;
    await page.goto(origin + "/cgi-bin/" + script + "?" + new URLSearchParams(params));
    const received = await capture;
    if (received.error) throw new Error(id + ": " + received.error);
    const actual = received.result.html;
    const expected = readFileSync(new URL("reference/" + id + ".html", import.meta.url), "utf8");
    const normalizeIcal = s => s.replace(/^(?:UID|DTSTAMP):.*$/gm, "");
    const calendar = received.result.type.startsWith("text/calendar");
    if (calendar) {
      assert.equal((actual.match(/^BEGIN:VEVENT/gm) || []).length, 366);
      assert.equal(new Set([...actual.matchAll(/^UID:(.+)$/gm)].map(m => m[1])).size, 366);
      const file = await download;
      assert.match(file.suggestedFilename(), /2024\.ics$/);
      const exported = readFileSync(await file.path(), "utf8");
      assert(exported.includes("SOURCE:" + origin + "/cgi-bin/"));
      assert(!/^URL:https:\/\/divinumofficium\.com\//m.test(exported));
    }
    const matches = calendar ? normalizeIcal(actual) === normalizeIcal(expected) : actual === expected;
    if (!matches) {
      mismatches++;
      writeFileSync(new URL("generated/" + id + ".browser.html", import.meta.url), actual);
    }
    console.log(id, matches ? "OK" : "DIVERGE", Buffer.byteLength(actual), sha(actual), JSON.stringify({
      wallMs: Math.round(performance.now() - start), requests:requests - previousRequests, responseBytes:delivered - previousBytes, wasmBytes:received.result.wasmBytes
    }));
    if (id === "advent-lauds") {
      await page.getByText("Dominica II Adventus", {exact:false}).first().waitFor();
      assert((await context.cookies()).some(c => c.name === "horasp"));
      const next = rendering();
      await page.locator("form").first().evaluate(form => {
        form.elements.command.value = "prayTertia";
        form.requestSubmit();
      });
      const reply = await next;
      assert.match(reply.result.html, /Ad Tertiam|Ad Tertia|Divinum Officium Tertia/i);
      assert.equal(new URL(page.url()).searchParams.get("command"), "prayTertia");
      console.log("Formulário: Laudes → Tertia com URL reabrível e cookies litúrgicos.");
      const access = page.getByRole("link", {name:"Gerenciar acessos"});
      await access.waitFor();
      const bar = page.getByRole("navigation", {name:"Administração do pp-officium"});
      await page.evaluate(() => window.scrollTo(0, 500));
      await page.waitForFunction(() => document.querySelector("#officium-access-bar").getBoundingClientRect().bottom <= 0);
      await page.evaluate(() => window.scrollTo(0, 380));
      await page.waitForFunction(() => document.querySelector("#officium-access-bar").getBoundingClientRect().top >= 0);
      const position = await page.evaluate(() => window.scrollY);
      const underlying = await page.locator("form").first().elementHandle();
      const startingRequests = requests;
      await access.click();
      const back = page.getByRole("button", {name:"Voltar para Terça do dia 08/12/2024"});
      await back.waitFor();
      await page.getByText("Nenhuma conta convidada.").waitFor();
      await page.getByLabel("E-mail da conta Google").fill("Invited@Example.Test");
      await page.getByRole("button", {name:"Liberar acesso"}).click();
      await page.getByText("Acesso liberado.").waitFor();
      const invited = "invited@example.test";
      await page.getByText(invited, {exact:true}).waitFor();
      const accessStore = (await server.getWorker().getEnv()).READER_ACCESS.getByName("readers");
      const guest = {Cookie:"__Host-officium-session=" + await makeSession(invited, "test-guest")};
      assert.equal((await server.fetch(origin + readingPath, {headers:guest, redirect:"manual"})).status, 303);
      assert.equal(await accessStore.permits(invited, "test-guest", true), true);
      assert.equal(await accessStore.permits(invited, "other-account", true), false);
      const guestReading = await server.fetch(origin + readingPath, {headers:guest, redirect:"manual"});
      assert.equal(guestReading.status, 200);
      assert.match(await guestReading.text(), /"owner":false/);
      assert.equal((await server.fetch(origin + "/api/reader-access", {headers:guest})).status, 403);
      assert.equal((await server.fetch(origin + "/api/reader-access", {
        method:"POST", headers:{...guest,Origin:origin}, body:new URLSearchParams({email:"other@example.test"}),
      })).status, 403);
      await page.getByRole("button", {name:"Revogar acesso de " + invited}).click();
      await page.getByText("Acesso revogado.").waitFor();
      assert.equal((await server.fetch(origin + readingPath, {headers:guest, redirect:"manual"})).status, 303);
      assert.equal((await server.fetch(origin + "/_engine/render.js", {headers:guest, redirect:"manual"})).status, 303);
      await back.click();
      await back.waitFor({state:"hidden"});
      const returned = await page.locator("form").first().elementHandle();
      assert(await underlying.evaluate((form, after) => form === after, returned));
      assert.equal(await page.evaluate(() => window.scrollY), position);
      assert.equal(requests - startingRequests, 3, "Apenas listagem, concessão e revogação usam a rede");
      await access.click();
      await page.getByText("Nenhuma conta convidada.").waitFor();
      await page.goBack();
      await back.waitFor({state:"hidden"});
      console.log("Painel: barra acompanha a rolagem, somente proprietário gerencia, sessão revogada perde acesso e volta preserva leitura, dia e posição.");
    }
    if (id === "chant") {
      await page.locator('[id^="GCHANT"] svg').first().waitFor({state:"attached"});
      console.log("Partitura SVG renderizada a partir do GABC.");
    }
    if (id === "reading") {
      await page.locator(".lw .gloss").first().waitFor({state:"attached"});
      const before = await page.locator("body").evaluate(body => body.classList.contains("interlinear"));
      const background = rendering();
      // The pinned upstream comments out its shortcut, but ships the function.
      await page.evaluate(() => window.toggleInterlinear());
      const reply = await background;
      assert(!reply.error && reply.result.cookies.length);
      assert.equal(await page.locator("body").evaluate(body => body.classList.contains("interlinear")), !before);
      console.log("Preferência interlinear enviada pelo formulário em segundo plano.");
    }
  }
  assert.deepEqual([...external], [], "Requisições a origens externas");
  assert.deepEqual(pageErrors, [], "Erros de JavaScript na interface");
  assert.equal(mismatches, 0, "Divergências de HTML no navegador");
} finally {
  await browser?.close();
  await server.close();
}
