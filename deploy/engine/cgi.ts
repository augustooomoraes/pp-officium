export const entryPoints = [
  "horas/officium.pl", "horas/Cofficium.pl", "horas/Pofficium.pl", "horas/popup.pl",
  "horas/kalendar.pl", "missa/missa.pl", "missa/Cmissa.pl", "missa/mpopup.pl", "missa/Emissa.pl",
] as const;
export type Page = typeof entryPoints[number];

export function isPage(name: string): name is Page {
  return entryPoints.some(page => page === name);
}

export function isReadingPage(page: string) {
  return /^(?:horas\/[CP]?officium|missa\/C?missa)\.pl$/.test(page);
}

export const canonicalHours = ["Matutinum", "Laudes", "Prima", "Tertia", "Sexta", "Nona", "Vesperae", "Completorium"] as const;
export const maxReadingQueryLength = 7000;
const readingCommands = new Set(["", "prayOmnes", "prayPlures", "praySanctaMissa", "prayVespera", ...canonicalHours.map(hour => "pray" + hour)]);

export function isCacheableReading(page: string, query: URLSearchParams) {
  const commands = query.getAll("command");
  return isReadingPage(page) && !query.has("content") && commands.length <= 1 &&
    readingCommands.has(commands[0] ?? "");
}

// POSIX in the WASI build doesn't export floor. The upstream module imports it
// explicitly and the CGI layout expects the default POSIX export.
const bootstrap = `
  require POSIX;
  push @POSIX::EXPORT, 'floor';
  push @POSIX::EXPORT_OK, 'floor';
  *POSIX::floor = sub { my $i = int($_[0]); $i - ($_[0] < $i) };
  require FindBin;
  unshift @INC, '/lib', '/web/cgi-bin';
  $FindBin::Bin = $ENV{OFFICIUM_DIR};
  $0 = $ENV{SCRIPT_NAME};
`;

export async function runCgi(ZeroPerl, wasmModule: WebAssembly.Module, fileSystem, page: Page, query: string, cookies = "") {
  if (!isPage(page)) throw new Error("Página desconhecida.");
  const output: Uint8Array[] = [], errors: Uint8Array[] = [];
  const sink = (chunks: Uint8Array[]) => (s: string | Uint8Array) =>
    chunks.push(typeof s === "string" ? new TextEncoder().encode(s) : s.slice());
  const perl = await ZeroPerl.create({wasmModule, fileSystem, stdout: sink(output), stderr: sink(errors),
    env: {REQUEST_METHOD: "GET", SCRIPT_NAME: "/cgi-bin/" + page, QUERY_STRING: query,
      HTTP_COOKIE: cookies, OFFICIUM_DIR: "/web/cgi-bin/" + page.split("/")[0]}});
  try {
    const init = await perl.eval(bootstrap);
    if (!init.success) throw new Error(init.error);
    const result = await perl.eval(`{ local $@; my $result = do '/web/cgi-bin/${page}'; die $@ if $@; }`);
    perl.flush();
    if (!result.success) throw new Error(result.error);
    const raw = await new Blob(output).text();
    const details = {wasmBytes:perl.exports.memory.buffer.byteLength, diagnostics:await new Blob(errors).text()};
    if (page === "missa/Emissa.pl" && raw.startsWith("<?xml ")) {
      return {html:raw, type:"application/xhtml+xml; charset=utf-8", cookies:[], disposition:undefined, ...details};
    }
    const boundary = /\r?\n\r?\n/.exec(raw);
    if (!boundary) throw new Error("Resposta CGI incompleta.");
    const lines = raw.slice(0, boundary.index).split(/\r?\n/);
    const header = (name: string) => lines.filter(line => line.toLowerCase().startsWith(name + ":"))
      .map(line => line.slice(name.length + 1).trim());
    const type = header("content-type")[0];
    if (!type) throw new Error("Resposta CGI sem tipo de conteúdo.");
    return {html:raw.slice(boundary.index + boundary[0].length), type, cookies:header("set-cookie"),
      disposition:header("content-disposition")[0], ...details};
  } finally {
    perl.dispose();
  }
}
