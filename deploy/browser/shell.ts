export function readingShell(requestData: object, version: string) {
  const data = JSON.stringify(requestData).replaceAll("<", "\\u003c");
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Divinum Officium</title>
<style>
  body{font:1rem/1.5 system-ui,sans-serif;margin:0;padding:2rem 1rem;color:#24221f;background:#faf8f4}
  main{max-width:32rem;margin:auto;padding:1.5rem;background:#fff;border:1px solid #ded8ce;border-radius:.75rem}
  h1{margin:0 0 .75rem;font:1.5rem Georgia,serif}
  p{margin:0 0 .75rem}
  progress{width:100%;accent-color:#7c3236}
  #reading-error{color:#7c252b}
  button{font:inherit;padding:.4rem .75rem;margin:.25rem .25rem 0 0;cursor:pointer}
</style>
<main>
  <h1>Divinum Officium</h1>
  <div id="loading"><p id="status" role="status">Preparando a página litúrgica…</p>
  <progress id="reading-progress" aria-label="Andamento da abertura da página"></progress>
  </div>
  <div id="reading-error" hidden>
  <p id="reading-error-text" role="alert">Não foi possível iniciar o leitor. Confira a conexão e recarregue a página.</p>
  <button id="reading-retry" type="button" onclick="location.reload()">Recarregar página</button>
  <button id="reading-back" type="button" hidden>Voltar à leitura anterior</button>
  </div>
  <noscript><style>#loading{display:none}</style>Ative o JavaScript para gerar a página neste navegador.</noscript>
</main>
<script type="application/json" id="request">${data}</script>
<script type="module" src="/_engine/reader.js?v=${encodeURIComponent(version)}"
  onerror="document.getElementById('loading').hidden = true; document.getElementById('reading-error').hidden = false"></script></html>`,
    {headers:{"Content-Type":"text/html; charset=utf-8"}});
}
