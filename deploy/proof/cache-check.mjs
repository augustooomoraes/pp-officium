import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {mkdtempSync, readFileSync, realpathSync, rmSync} from "node:fs";
import {join, sep} from "node:path";
import {fileURLToPath} from "node:url";
import {SignJWT} from "jose";
import {chromium} from "playwright-core";
import {createTestHarness} from "wrangler";

const origin = "https://pp-officium.cdm-augusto.workers.dev";
const owner = "owner@example.test";
const guest = "guest@example.test";
const secret = randomBytes(40).toString("hex");
const generated = realpathSync(fileURLToPath(new URL("generated/", import.meta.url)));
const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url)));
config.main = fileURLToPath(new URL("../app.ts", import.meta.url));
config.assets.directory = join(generated, "assets");
config.dev = {host:new URL(origin).host, upstream_protocol:"https"};
config.vars = {ALLOWED_EMAIL:owner, SESSION_SECRET:secret, GOOGLE_CLIENT_ID:"local-id", GOOGLE_CLIENT_SECRET:"local-client"};
const server = createTestHarness({workers:[{config}]});
const profile = mkdtempSync(join(generated, "reading-cache-profile-"));
const path = "/cgi-bin/horas/officium.pl?";
const params = new URLSearchParams({date1:"12-08-2024", command:"prayLaudes", version:"Rubrics 1960 - 1960", lang2:"English"});
let versionOverride, context, page;
let requests = [];

async function session(email, subject) {
  const token = await new SignJWT({sub:subject, email}).setProtectedHeader({alg:"HS256"}).setIssuedAt()
    .setIssuer(origin).setAudience("session").setExpirationTime("1h").sign(new TextEncoder().encode(secret));
  return {
    name:"__Host-officium-session", value:token, url:origin, secure:true, httpOnly:true, sameSite:"Lax",
    expires:Math.floor(Date.now() / 1000) + 3600,
  };
}

async function startBrowser() {
  context = await chromium.launchPersistentContext(profile, {
    executablePath:process.env.CHROMIUM_PATH, viewport:{width:412,height:915}, isMobile:true, hasTouch:true,
    serviceWorkers:"block",
  });
  await context.route("**/*", async route => {
    const input = route.request();
    const url = new URL(input.url());
    if (url.origin !== origin) return route.abort();
    requests.push(url.pathname);
    const res = await server.fetch(url.href, {
      method:input.method(), headers:await input.allHeaders(), body:input.postDataBuffer() ?? undefined, redirect:"manual",
    });
    const headers = Object.fromEntries(res.headers);
    delete headers["content-encoding"];
    delete headers["transfer-encoding"];
    let body = Buffer.from(await res.arrayBuffer());
    if (versionOverride && url.pathname.startsWith("/cgi-bin/") && res.ok) {
      body = Buffer.from(body.toString().replace(/"version":"[a-f0-9]{64}"/, '"version":"' + versionOverride + '"'));
      delete headers["content-length"];
    }
    await route.fulfill({status:res.status, headers, body});
  });
  page = context.pages()[0];
}

function usedRenderer() {
  return requests.some(request => request === "/_engine/render.js" ||
    request === "/_engine/perl.wasm.gz" || request === "/_engine/files.json.gz" || request.startsWith("/_packs/"));
}

async function read(paramsToOpen = params) {
  requests = [];
  await page.goto(origin + path + paramsToOpen);
  await page.waitForFunction(() => document.title === "Divinum Officium Laudes" && document.forms.length > 0);
  return usedRenderer();
}

function countEntries() {
  return page.evaluate(async () => {
    const open = indexedDB.open("pp-officium-readings", 1);
    const cache = await new Promise((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const lookup = cache.transaction("readings").objectStore("readings").count();
      return await new Promise((resolve, reject) => {
        lookup.onsuccess = () => resolve(lookup.result);
        lookup.onerror = () => reject(lookup.error);
      });
    } finally {
      cache.close();
    }
  });
}

try {
  await server.listen();
  const ownerSession = await session(owner, "test-owner");
  await startBrowser();
  await context.addCookies([ownerSession]);
  assert.equal(await read(), true, "Uma leitura sem cache inicializa as preferências");
  await read();
  await read();
  assert(await countEntries() > 0, "A leitura foi gravada com preferências estáveis");
  await context.close();

  await startBrowser();
  assert.equal(await read(), false, "A reabertura do Chrome aproveita a leitura no disco");
  assert(requests.includes("/cgi-bin/horas/officium.pl"), "A reabertura valida a sessão no Worker");
  assert(requests.includes("/_engine/reader.js"), "A reabertura carrega apenas a ponte e os recursos de apresentação");
  console.log("Chrome reaberto: leitura pronta, sessão validada e nenhum pedido do gerador, do WASM, do índice ou dos pacotes.");

  const readers = (await server.getWorker().getEnv()).READER_ACCESS.getByName("readers");
  await readers.grant(guest);
  assert.equal(await readers.permits(guest, "test-guest", true), true);
  const guestSession = await session(guest, "test-guest");
  await context.addCookies([guestSession]);
  assert.equal(await read(), true, "Uma conta convidada não reutiliza HTML do proprietário");
  await readers.revoke(guest);
  const revoked = await server.fetch(origin + path + params, {
    headers:{Cookie:guestSession.name + "=" + guestSession.value}, redirect:"manual",
  });
  assert.equal(revoked.status, 303, "Uma sessão revogada não recebe a página que abre o IndexedDB");
  await context.addCookies([ownerSession]);
  assert.equal(await read(), false, "Voltar à conta original permite reutilizar a leitura");

  await page.clock.setFixedTime(new Date(Date.now() + 2 * 86400000));
  assert.equal(await read(), true, "A virada de dia separa o cache da leitura");
  await page.clock.setFixedTime(new Date());
  assert.equal(await read(), false, "A conta e o dia originais conservam a sua entrada");

  await page.addInitScript(() => {
    if (sessionStorage.getItem("test-disable-indexeddb")) {
      Object.defineProperty(window, "indexedDB", {get() { throw new DOMException("Blocked", "SecurityError"); }});
    }
  });
  await page.evaluate(() => sessionStorage.setItem("test-disable-indexeddb", "1"));
  assert.equal(await read(), true, "Um navegador sem IndexedDB consegue gerar a leitura");
  await page.evaluate(() => sessionStorage.removeItem("test-disable-indexeddb"));

  versionOverride = "a".repeat(64);
  assert.equal(await read(), true, "Uma revisão diferente invalida a leitura anterior");
  versionOverride = undefined;
  assert.equal(await read(), false, "A revisão original ainda tem uma entrada");

  await page.evaluate(() => { document.cookie = "completed=3; Path=/; Secure; SameSite=Lax"; });
  assert.equal(await read(), true, "Outro estado de preferências gera outro resultado");
  await context.clearCookies({name:"completed"});
  assert.equal(await read(), false, "O estado original ainda tem uma entrada");

  const changed = new URLSearchParams(params);
  changed.set("date1", "12-09-2024");
  assert.equal(await read(changed), true, "Outro dia de leitura gera outro resultado");
  changed.set("date1", params.get("date1"));
  changed.set("lang2", "Portugues");
  assert.equal(await read(changed), true, "Outro idioma gera outro resultado");
  changed.set("lang2", params.get("lang2"));
  changed.set("version", "Divino Afflatu - 1954");
  assert.equal(await read(changed), true, "Outras rubricas geram outro resultado");
  console.log("Mudanças de conta, revisão, data, idioma, rubricas e preferências geram novamente. Armazenamento bloqueado e revogação conferidos.");
} finally {
  await context?.close();
  await server.close();
  if (realpathSync(profile).startsWith(generated + sep + "reading-cache-profile-")) {
    rmSync(profile, {recursive:true, maxRetries:5});
  }
}
