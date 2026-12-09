# Divinum Officium no Cloudflare Workers Free

Endereço do app: <https://pp-officium.cdm-augusto.workers.dev>. O login Google retorna a <https://pp-officium.cdm-augusto.workers.dev/oauth2/callback>. A conta é `cdm.augusto` e o Worker é `pp-officium`. O binding `ASSETS` serve os arquivos e `READER_ACCESS` aponta para o Durable Object SQLite que guarda a lista de convidados.

O Worker autentica cada pedido, inclusive revalidações de cache de arquivos estáticos. Depois do login, o navegador carrega o interpretador WebAssembly e os pacotes de que a leitura precisa. O motor usa o Perl e os dados do upstream `466cc680317df5cac828ee9a427801a6598177e0` e gera o conteúdo para a data, o idioma, as rubricas e as preferências do leitor. O computador do proprietário só participa da construção, comparação e publicação. A execução requer um navegador com JavaScript, WebAssembly, Web Workers e `DecompressionStream`.

O login usa OAuth 2.0 e OpenID Connect, PKCE S256, state, nonce, validação da assinatura do Google, e-mail autorizado e cookie de sessão Secure, HttpOnly e SameSite=Lax. A configuração mantém os segredos existentes `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAIL` e `SESSION_SECRET`. O código de autorização está em `worker.mjs`. A configuração usa `run_worker_first` para todo o domínio e desativa URLs de prévia. A geração e a leitura dos textos usam a mesma origem.

`ALLOWED_EMAIL` identifica o único superadmin. Na barra **Gerenciar acessos**, ele pode liberar ou revogar uma conta pelo e-mail. No primeiro login, o convite ativo é vinculado ao identificador da conta Google. Os pedidos seguintes de convidados consultam a lista para que a revogação se aplique também a sessões abertas. A publicação do Worker aplica a migração `reader-access-v1` e cria a classe SQLite compatível com Workers Free. Se o consentimento OAuth estiver em modo de teste, o Google também exige que o convidado esteja na lista de usuários de teste.

## Construir e conferir

Execute a partir de `deploy/`. Use Node 22.12+ com suporte a TypeScript por remoção de tipos (Node 24 recomendado), npm, Git e Python 3.11+. A referência exige Perl, CGI.pm (4.63 na validação), Test2::V0, as dependências do upstream, `prove` e `tar` em um sistema de arquivos sensível a maiúsculas. No Windows, execute o oráculo no Linux do WSL com esse checkout montado. O pequeno adaptador do Perl WASI fornece `POSIX::floor`.

```sh
npm ci
python3 proof/build.py
python3 -B proof/oracle.py
node proof/calendar-check.mjs
node proof/login-check.mjs
npx playwright-core install chromium
node proof/browser-check.mjs
node proof/cache-check.mjs
npx wrangler deploy --dry-run --outdir .private/release-bundle
```

O build aceita `--cgi /caminho/CGI.pm` para usar uma instalação específica. O oráculo usa os módulos indicados em `PERL5LIB`, se configurado. Para usar um Chromium instalado, defina `CHROMIUM_PATH`. Para executar apenas uma comparação, use, por exemplo, `node proof/browser-check.mjs advent-lauds`. A prova que executa a geração dentro de um workerd local usa `node proof/verify.mjs`. As saídas geradas ficam em `proof/generated/` e `proof/reference/`.

O build também identifica a revisão do leitor, do motor e dos pacotes. Depois que o Worker valida a sessão e entrega a página, o navegador usa essa revisão para procurar uma leitura pronta em IndexedDB. O teste `cache-check.mjs` reabre o mesmo perfil do Chromium e verifica o reaproveitamento sem chamar o motor.

## Publicar e verificar

Consulte o plano e a franquia da conta antes de cada publicação. Os comandos abaixo consultam o uso, listam **nomes** de segredos, publicam no Worker existente e verificam o acesso anônimo no endereço registrado.

```sh
npx wrangler auth token --json | node check-account.mjs
npx wrangler secret list
npx wrangler deploy --keep-vars
node proof/live-check.mjs
```

Para consultar a CPU e os erros do Worker a partir de um instante específico, passe a data/hora UTC em ISO 8601 a `check-account.mjs` pelo mesmo pipeline. A API de assinaturas pode exigir uma permissão adicional. Nesse caso, confirme o plano no painel. Para verificar o login real, o proprietário deve abrir o app no próprio navegador, entrar com a conta permitida e acessar uma leitura.

O build lê os blobs Git da revisão fixada com os nomes e finais de linha originais. Os pacotes e o runtime incluem os avisos de licença distribuídos com seus componentes. Para atualizar o upstream, revise a referência em `proof/build.py`, compare os módulos e os arquivos de entrada com os mapas do porte e repita as verificações. Os scripts, os dados, a licença MIT e os testes originais permanecem no repositório. [Mapeamento e resultados da validação](../docs/workers-validation.md).
