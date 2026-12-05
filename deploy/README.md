# pp-officium no Cloudflare Workers

O Worker tem login Google direto com PKCE S256, state, nonce e sessão em
cookie seguro. O conteúdo litúrgico ainda aguarda a integração com o motor
portado. A configuração desabilita o endereço `workers.dev` e as prévias.

O cliente Google do tipo Aplicativo da Web usa a URI de redirecionamento
`https://pp-officium.cdm-augusto.workers.dev/oauth2/callback`. Os segredos
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAIL` e `SESSION_SECRET`
são cadastrados como segredos do Worker.

Use a conta Cloudflare `cdm.augusto`. Antes de publicar, confira os limites e
a margem do Workers Free, valide o conteúdo contra o original em Perl e
verifique a autenticação no endereço de produção.
