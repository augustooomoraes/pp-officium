import { withLiturgicalContent } from "../worker.mjs";
import { calendarKeys } from "../engine/calendar.ts";
import { generate, type Page } from "./runtime.ts";
import { groups, staticContent, type Assets } from "./packs.ts";

const pages = new Set<Page>(["horas/officium.pl", "missa/missa.pl", "horas/kalendar.pl"]);
const commands = /^(?:pray(?:Matutinum|Laudes|Prima|Tertia|Sexta|Nona|Vespera|Completorium|Omnes|SanctaMissa)|)$/;
const toggles = new Set(["rubrics", "solemn", "priest", "interlinear", "nonumbers", "noinnumbers", "nofancychars", "noflexa", "whitebground", "oldhymns", "Propers"]);

function supported(key: string, value: string) {
  if (key === "command") return commands.test(value);
  if (key === "date1") return /^\d{2}-\d{2}-\d{4}$/.test(value);
  if (["lang1", "lang2", "langfb"].includes(key)) return Object.hasOwn(groups, value) && !["program", "lexicon", "Ordinarium", "tables"].includes(value);
  if (toggles.has(key)) return value === "1" || value === "0";
  if (key === "version" || key === "dioecesis") return /^[A-Za-z0-9 -]{1,70}$/.test(value);
  if (key === "kmonth") return /^(?:[1-9]|1[0-245])$/.test(value);
  if (key === "kyear") return /^[1-9]\d{3}$/.test(value);
  if (key === "expand") return ["tota", "psalteria", "propria", "lineamenta"].includes(value);
  if (key === "votive") return /^(?:Hodie|C[0-9]{1,2}[a-z]?)$/.test(value);
  return false;
}

export default withLiturgicalContent(async (request: Request, env: {ASSETS: Assets}) => {
  const url = new URL(request.url);
  const page = url.pathname.replace(/^\/cgi-bin\//, "") as Page;
  if (!["GET", "HEAD"].includes(request.method)) return new Response("A prova usa parâmetros na URL.", {status: 405, headers: {Allow: "GET, HEAD"}});
  if (!pages.has(page)) return staticContent(url.pathname, env.ASSETS);
  if ([...url.searchParams].some(([k, v]) => !supported(k, v))) return new Response("Opção fora da prova.", {status: 422});
  const date = url.searchParams.get("date1");
  const headers = new Headers({"Content-Type": "text/html; charset=utf-8"});
  if (date) {
    const [m, d, y] = date.split("-").map(Number);
    try {
      headers.set("X-Officium-Week", calendarKeys(y, m, d, page.startsWith("missa/")).week);
    } catch { return new Response("Data inválida.", {status: 400}); }
  }
  const result = await generate(page, url.searchParams, env.ASSETS);
  headers.set("X-Officium-Wasm-Bytes", String(result.wasmBytes));
  if (result.diagnostics) console.warn(result.diagnostics.slice(0, 1000));
  return new Response(result.html, {headers});
});
