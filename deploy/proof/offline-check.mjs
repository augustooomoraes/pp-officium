import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {readFileSync, mkdtempSync, rmSync} from "node:fs";
import {createServer} from "node:https";
import {execFileSync} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {SignJWT} from "jose";
import {chromium} from "playwright-core";
import {createTestHarness} from "wrangler";

const upstream = "https://pp-officium.cdm-augusto.workers.dev";
const secret = randomBytes(40).toString("hex");
const owner = "owner@example.test";
const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url)));
config.main = fileURLToPath(new URL("../app.ts", import.meta.url));
config.assets.directory = fileURLToPath(new URL("generated/assets/", import.meta.url));
config.dev = {host:new URL(upstream).host, upstream_protocol:"https"};
config.vars = {ALLOWED_EMAIL:owner, SESSION_SECRET:secret, GOOGLE_CLIENT_ID:"test", GOOGLE_CLIENT_SECRET:"test"};
const worker = createTestHarness({workers:[{config}]});
let requests = [];
// A real loopback origin lets Chromium install, restart and run the service worker.
const profile = mkdtempSync(join(tmpdir(), "officium-offline-"));
const keyPath = join(profile, "local.key");
const certPath = join(profile, "local.crt");
const openssl = process.env.OPENSSL_PATH || "openssl";
execFileSync(openssl, ["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=localhost",
  "-keyout",keyPath,"-out",certPath], {stdio:"ignore"});
const server = createServer({key:readFileSync(keyPath),cert:readFileSync(certPath)}, async (req, res) => {
  try {
    requests.push(req.url);
    const headersIn = new Headers(req.headers);
    headersIn.delete("host");
    headersIn.delete("accept-encoding");
    const response = await worker.fetch(upstream + req.url, {headers:headersIn, redirect:"manual"});
    const headers = Object.fromEntries(response.headers);
    delete headers["content-encoding"];
    delete headers["content-length"];
    if (response.headers.has("set-cookie")) headers["set-cookie"] = response.headers.getSetCookie();
    res.writeHead(response.status, headers);
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500).end();
  }
});
let context;
const launch = () => chromium.launchPersistentContext(join(profile, "browser"), {
  ignoreHTTPSErrors:true, args:["--ignore-certificate-errors"],
  executablePath:process.env.CHROMIUM_PATH, viewport:{width:412,height:915}, isMobile:true, hasTouch:true,
});
try {
  await worker.listen();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = "https://127.0.0.1:" + server.address().port;
  const token = await new SignJWT({sub:"owner",email:owner}).setProtectedHeader({alg:"HS256"})
    .setIssuedAt().setIssuer(upstream).setAudience("session").setExpirationTime("1h").sign(new TextEncoder().encode(secret));
  context = await launch();
  await context.addCookies([{name:"__Host-officium-session",value:token,url:origin,secure:true,httpOnly:true}]);
  let page = context.pages()[0];
  context.setDefaultTimeout(45000);
  const reading = origin + "/cgi-bin/horas/Pofficium.pl?command=prayLaudes&date1=12-08-2024&lang2=Portugues";
  const initial = await page.goto(reading);
  assert.equal(initial.status(), 200);
  assert.equal(new URL(page.url()).origin, origin);
  await page.waitForFunction(() => document.title.endsWith(" Laudes"));
  const started = performance.now();
  const cookies = () => page.evaluate(() => document.cookie.split("; ").sort().join("; "));
  const before = await cookies();
  const primaSaved = () => page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const request = indexedDB.open("pp-officium-readings");
      request.onsuccess = () => resolve(request.result);
    });
    const entries = db.transaction("readings").objectStore("readings").getAll();
    try {
      return await new Promise(resolve => {
        entries.onsuccess = () => resolve(entries.result.some(entry => /<title>Divinum Officium Prima<\/title>/i.test(entry.html)));
      });
    } finally { db.close(); }
  });
  while (!await primaSaved()) {
    assert(performance.now() - started < 90000, "Prima deve ser preparada após Laudes");
    await delay(100);
  }
  assert.equal(await cookies(), before);
  console.log("Próxima hora preparada em", Math.round(performance.now()-started), "ms após Laudes, cookies idênticos.");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const row = page.locator("table.contrastbg tr").filter({has:page.locator('td[width="50%"]')}).first();
  const zoom = page.locator(".officium-reading-zoom");
  const input = await context.newCDPSession(page);
  async function drag(x, y, dx, dy) {
    await input.send("Input.dispatchTouchEvent", {type:"touchStart", touchPoints:[{x,y}]});
    for (let step = 1; step <= 10; step++) {
      await input.send("Input.dispatchTouchEvent", {
        type:"touchMove", touchPoints:[{x:x + dx * step / 10, y:y + dy * step / 10}],
      });
    }
    await input.send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
  }
  for (const [width, index] of [[412, 1], [360, 0]]) {
    await page.setViewportSize({width, height:915});
    const cell = row.locator("td").nth(index);
    const other = row.locator("td").nth(1-index);
    await cell.scrollIntoViewIfNeeded();
    const before = await cell.boundingBox();
    const y = before.y + Math.min(before.height / 2, 45);
    const x = before.x + before.width / 2;
    await page.touchscreen.tap(x,y);
    await page.touchscreen.tap(x,y);
    await zoom.waitFor();
    const viewport = await zoom.boundingBox();
    const enlarged = await cell.boundingBox();
    const screen = await page.evaluate(() => visualViewport.width);
    assert(Math.abs(enlarged.width - Math.min(viewport.width, screen)) < 4, "A coluna preenche a área visível");
    assert(enlarged.width > before.width);
    assert.equal(await cell.evaluate(el => getComputedStyle(el).touchAction), "manipulation",
      "A coluna ampliada permite a pinça e os arrastes nativos");
    assert(Math.abs(enlarged.x - viewport.x) < 4, "A abertura começa na coluna tocada");
    const samePoint = enlarged.y + (y - before.y) * enlarged.height / before.height;
    assert(Math.abs(samePoint - y) < 5, "O trecho tocado permanece na mesma altura");
    const scrollStart = await zoom.evaluate(el => el.scrollLeft);
    const verticalStart = await page.evaluate(() => scrollY);
    await drag(viewport.x + viewport.width * (index ? .15 : .85), y,
      viewport.width * (index ? .7 : -.7), 0);
    await page.waitForFunction(({scrollStart, index}) => {
      const position = document.querySelector(".officium-reading-zoom").scrollLeft;
      return (position - scrollStart) * (index ? -1 : 1) > 100;
    }, {scrollStart, index});
    assert.equal(await page.evaluate(() => scrollY), verticalStart);
    const alternative = await other.boundingBox();
    assert(alternative.x < viewport.x + viewport.width / 2 && alternative.x + alternative.width > viewport.x + viewport.width / 2,
      "A coluna alternativa pode ser lida com o zoom ativo");
    await drag(viewport.x + viewport.width / 2, y + 120, 0, -100);
    await page.waitForFunction(start => scrollY > start + 30, verticalStart);
    await page.touchscreen.tap(viewport.x + viewport.width / 2, y);
    await page.touchscreen.tap(viewport.x + viewport.width / 2, y);
    await zoom.waitFor({state:"detached"});
    assert(Math.abs((await cell.boundingBox()).width - before.width) < 2, "O segundo duplo toque restaura a escala");
  }
  await input.detach();
  console.log("Duplo toque em duas larguras, arraste em ambas as direções e posição do texto conferidos.");
  await page.goto(origin);
  await page.waitForFunction(() => [...document.images].every(img => img.complete && img.naturalWidth));
  await context.clearCookies({name:"__Host-officium-session"});
  await context.close();
  context = await launch();
  context.setDefaultTimeout(30000);
  page = context.pages()[0];
  requests = [];
  await page.goto(reading);
  await page.waitForFunction(() => document.title.endsWith(" Laudes"));
  assert(!requests.some(url => url.startsWith("/cgi-bin/")), "Com internet e sem sessão, o acerto também é local");
  await context.setOffline(true);
  await page.goto(reading);
  await page.waitForFunction(() => document.title.endsWith(" Laudes"));
  const next = page.locator('p > i > a[href*="command=prayPrima&"][href*="&dioecesis="]');
  const opening = performance.now();
  await next.tap();
  await page.waitForFunction(() => document.title.endsWith(" Prima"));
  console.log("Prima abriu em", Math.round(performance.now()-opening), "ms, sem sessão nem rede.");
  await page.goto(origin);
  assert.equal(await page.title(), "Divinum Officium");
  await page.goto(reading.replace("12-08", "12-09"));
  await page.getByRole("alert").getByText("ainda não está salva", {exact:false}).waitFor();
  assert.deepEqual(requests.filter(url => url !== "/officium-sw.js"), []);
  await context.setOffline(false);
  await context.route("https://accounts.google.com/**", route => route.fulfill({body:"Google"}));
  await page.getByRole("button", {name:"Tentar novamente"}).click();
  await page.waitForURL("https://accounts.google.com/**");
  console.log("Página inicial em cache. Falta de leitura offline sinalizada. Ao reconectar, cache ausente exige Google.");
} catch (error) {
  const current = context?.pages()[0];
  if (current) console.error(await current.evaluate(async () => ({
    path:location.pathname + location.search, title:document.title, error:document.getElementById("reading-error-text")?.textContent,
    controller:!!navigator.serviceWorker.controller, caches:await caches.keys(),
    cookieNames:document.cookie.split("; ").map(cookie => cookie.split("=")[0]),
    zoom:!!document.querySelector(".officium-reading-zoom"),
    entries:await new Promise(resolve => {
      const open = indexedDB.open("pp-officium-readings");
      open.onsuccess = () => {
        const entries = open.result.transaction("readings").objectStore("readings").getAll();
        entries.onsuccess = () => { resolve(entries.result.map(e => [e.key,e.html.match(/<title>(.*?)<\/title>/i)?.[1]])); open.result.close(); };
      };
    }),
  })).catch(() => "Página indisponível"), requests.slice(-12));
  throw error;
} finally {
  await context?.close();
  server.closeAllConnections();
  server.close();
  await worker.close();
  rmSync(profile, {recursive:true, force:true, maxRetries:5});
}
