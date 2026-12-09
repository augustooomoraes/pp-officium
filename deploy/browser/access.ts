const route = "#gerenciar-acessos";
const endpoint = "/api/reader-access";
const hours = new Map([
  ["matutinum", "Matinas"], ["laudes", "Laudes"], ["prima", "Prima"],
  ["tertia", "Terça"], ["sexta", "Sexta"], ["nona", "Noa"],
  ["vespera", "Vésperas"], ["completorium", "Completas"],
]);

function returnLabel(page: string) {
  const title = document.title.replace(/^Divinum Officium\s*/i, "").trim();
  const hour = hours.get(title.toLowerCase());
  const date = document.querySelector<HTMLInputElement>('input[name="date1"], input#date')?.defaultValue;
  const parts = /^(\d\d?)[-/](\d\d?)[-/](\d{4})$/.exec(date ?? "");
  const day = parts ? ` do dia ${parts[2].padStart(2, "0")}/${parts[1].padStart(2, "0")}/${parts[3]}` : "";
  if (hour) return "Voltar para " + hour + day;
  if (page.startsWith("missa/")) return "Voltar para a Missa" + day;
  if (day) return "Voltar para a leitura" + day;
  return "Voltar para a leitura";
}

export function installReaderAccess(page: string) {
  const body = document.body;
  if (!(body instanceof HTMLBodyElement)) return;
  if (!document.querySelector('meta[name="viewport" i]')) {
    const viewport = document.createElement("meta");
    viewport.name = "viewport";
    viewport.content = "width=device-width, initial-scale=1";
    document.head.append(viewport);
  }
  const style = document.createElement("style");
  style.textContent = `
    #officium-access-bar, #officium-access-dialog {
      --access-background: #fffdf8;
      --access-text: #36271f;
      --access-line: #e3dacf;
      --access-border: #a99789;
    }
    @media (prefers-color-scheme: dark) {
      #officium-access-bar, #officium-access-dialog {
        --access-background: #211c19;
        --access-text: #f5ede5;
        --access-line: #504339;
        --access-border: #9a8474;
      }
    }
    #officium-access-bar {
      position: sticky;
      top: 0;
      z-index: 5;
      display: flex;
      justify-content: flex-end;
      padding: 4px 8px;
      background: var(--access-background);
      color: var(--access-text);
      border-bottom: 1px solid var(--access-line);
      transition: transform 140ms ease-out;
    }
    #officium-access-bar.officium-access-hidden:not(:has(:focus-visible)) { transform: translateY(calc(-100% - 8px)); }
    #officium-access-bar a, #officium-access-dialog button {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 28px;
      padding: 2px 8px;
      border: 1px solid var(--access-border);
      border-radius: 5px;
      background: var(--access-background);
      color: var(--access-text);
      font: 14px/1.35 system-ui, sans-serif;
      text-decoration: none;
      cursor: pointer;
    }
    @media (prefers-reduced-motion: reduce) {
      #officium-access-bar { transition: none; }
    }
    @media print {
      #officium-access-bar, #officium-access-dialog { display: none; }
    }
    html:has(#officium-access-dialog[open]) { overflow: hidden; }
    #officium-access-dialog {
      position: fixed;
      inset: 0;
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      max-width: none;
      max-height: none;
      margin: 0;
      padding: 20px;
      border: 0;
      background: var(--access-background);
      color: var(--access-text);
      overflow: auto;
      overscroll-behavior: contain;
      font: 16px/1.5 system-ui, sans-serif;
      text-align: left;
    }
    #officium-access-dialog section { max-width: 36rem; margin: 0 auto; }
    #officium-access-dialog form { margin: 0; }
    #officium-access-dialog h1 { font-size: 1.5rem; text-align: left; margin-block: 20px 12px; }
    #officium-access-dialog p { color: inherit; }
    #officium-access-dialog label { display: block; margin-bottom: 4px; }
    #officium-access-dialog input {
      box-sizing: border-box;
      width: min(100%, 22rem);
      padding: 8px;
      border: 1px solid var(--access-border);
      border-radius: 5px;
      background: var(--access-background);
      color: inherit;
      font: inherit;
    }
    #officium-access-dialog .officium-access-controls { display: flex; flex-wrap: wrap; gap: 8px; }
    #officium-access-dialog ul { margin: 0; padding: 0; }
    #officium-access-dialog li {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 8px 0;
      border-top: 1px solid var(--access-line);
      overflow-wrap: anywhere;
    }
    #officium-access-dialog button:disabled { opacity: .55; cursor: default; }
  `;
  document.head.append(style);

  const navigation = document.createElement("nav");
  navigation.id = "officium-access-bar";
  navigation.setAttribute("aria-label", "Administração do pp-officium");
  navigation.innerHTML = `<a href="${route}"><span aria-hidden="true">⚙</span>Gerenciar acessos</a>`;
  const open = navigation.querySelector("a")!;
  body.prepend(navigation);

  const dialog = document.createElement("dialog");
  dialog.id = "officium-access-dialog";
  dialog.setAttribute("aria-labelledby", "officium-access-title");
  dialog.innerHTML = `<section>
    <button type="button" class="officium-access-back" autofocus></button>
    <h1 id="officium-access-title">Gerenciar acessos</h1>
    <form>
      <label for="officium-access-email">E-mail da conta Google</label>
      <div class="officium-access-controls">
        <input id="officium-access-email" name="email" type="email" required maxlength="254" autocomplete="off">
        <button type="submit">Liberar acesso</button>
      </div>
    </form>
    <p role="status" aria-live="polite"></p>
    <ul aria-label="Contas autorizadas"></ul>
  </section>`;
  const back = dialog.querySelector<HTMLButtonElement>(".officium-access-back")!;
  back.textContent = "← " + returnLabel(page);
  const form = dialog.querySelector("form")!;
  const list = dialog.querySelector("ul")!;
  const status = dialog.querySelector("p")!;
  body.append(dialog);

  let pending = false;
  async function update(method = "GET", email?: string) {
    if (pending) return;
    pending = true;
    status.textContent = method === "GET" ? "Carregando acessos…" : "Salvando…";
    for (const button of dialog.querySelectorAll<HTMLButtonElement>("button:not(.officium-access-back)")) button.disabled = true;
    try {
      const body = email === undefined ? undefined : new URLSearchParams({email});
      const response = await fetch(endpoint, {method, body, redirect:"error"});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Não foi possível atualizar os acessos.");
      list.replaceChildren();
      for (const address of result.readers as string[]) {
        const row = document.createElement("li");
        const label = document.createElement("span");
        label.textContent = address;
        const revoke = document.createElement("button");
        revoke.textContent = "Revogar";
        revoke.setAttribute("aria-label", "Revogar acesso de " + address);
        revoke.onclick = () => void update("DELETE", address);
        row.append(label, revoke);
        list.append(row);
      }
      if (method === "POST") form.reset();
      status.textContent = method === "POST" ? "Acesso liberado." :
        method === "DELETE" ? "Acesso revogado." : result.readers.length ? "" : "Nenhuma conta convidada.";
    } catch (error) {
      status.textContent = error instanceof TypeError ? "Falha de conexão. Tente novamente." : (error as Error).message;
    } finally {
      for (const button of dialog.querySelectorAll<HTMLButtonElement>("button:disabled")) button.disabled = false;
      pending = false;
    }
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    void update("POST", String(new FormData(form).get("email")));
  });

  function showCurrentScreen() {
    if (location.hash === route) {
      if (!dialog.open) {
        dialog.showModal();
        void update();
      }
    } else if (dialog.open) {
      dialog.close();
      open.focus({preventScroll:true});
    }
  }
  function returnToReading() {
    if (history.state?.officiumAccess) history.back();
    else {
      history.replaceState(history.state, "", location.pathname + location.search);
      showCurrentScreen();
    }
  }
  open.addEventListener("click", event => {
    event.preventDefault();
    history.pushState({officiumAccess:true}, "", route);
    showCurrentScreen();
  });
  back.addEventListener("click", returnToReading);
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    returnToReading();
  });
  window.addEventListener("popstate", showCurrentScreen);
  showCurrentScreen();

  let previous = Math.max(0, window.scrollY);
  window.addEventListener("scroll", () => {
    const current = Math.max(0, window.scrollY);
    if (current > 8 && Math.abs(current - previous) < 6) return;
    navigation.classList.toggle("officium-access-hidden", current > 8 && current > previous);
    previous = current;
  }, {passive:true});
}
