# Publicação do pp-officium

A produção usa Workers Free e Workers VPC na conta `cdm.augusto`, em
`pp-officium.cdm-augusto.workers.dev`. Em 2 de dezembro de 2026 o painel
mostrava 257 das 100.000 requisições gratuitas para o dia UTC. Workers VPC é
gratuito durante a fase beta. O host Docker precisa ficar disponível e ter
saída UDP na porta 7844.

O Worker autentica diretamente com o Google no mesmo padrão do pp-bush.
O fluxo usa state, nonce, PKCE S256, verificação do token Google com JOSE
e cookies seguros. Somente o e-mail configurado em `ALLOWED_EMAIL`
recebe uma sessão. Divinum Officium é servido pela imagem original em
uma rede Docker interna. O túnel atende apenas ao serviço VPC privado.

1. Cadastre um cliente OAuth Google do tipo **Aplicativo da Web** com a URI
   `https://pp-officium.cdm-augusto.workers.dev/oauth2/callback`. Para uso
   pessoal, use o modo de teste e inclua a conta escolhida.
2. Crie um túnel gerenciado sem rotas públicas. Salve seu token localmente
   em `.private/tunnel-token` dentro desta pasta e execute
   `docker compose up -d` no host.
3. Configure um serviço Workers VPC HTTP ligado ao túnel com destino
   `officium:8080` e resolução DNS pelo túnel. Associe-o ao Worker com
   o binding `OFFICIUM`. Mantenha as URLs de prévia desabilitadas.
4. Cadastre `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAIL`
   e um `SESSION_SECRET` aleatório como segredos do Worker. Valide
   o redirecionamento de visitantes anônimos, a conta autorizada e a
   recusa das demais contas.

A configuração local e os segredos ficam fora do Git.
