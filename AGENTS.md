# pp-officium

## pp-board

Leia `.pp-board.json` e use a skill `pp-board-workflow` e o MCP `pp_board` para consultar e atualizar a tarefa correspondente. Registre implementação, verificações e publicação separadamente. Deixe as avaliações humanas para o proprietário.

## Publicação

A primeira versão usa o servidor Perl e a imagem Docker oficiais do Divinum Officium. Preserve a compatibilidade com o upstream e mantenha as mudanças de implantação separadas do código litúrgico.

O ambiente de produção planejado usa a conta Cloudflare `cdm.augusto`, com Tunnel e Access. A origem é o contêiner Docker num host existente, com a porta publicada somente em loopback quando o conector roda no mesmo host. A aplicação Access deve cobrir o hostname inteiro, exigir Google como provedor de identidade e autorizar somente as contas aprovadas.

Confirme hostname, domínio da equipe Zero Trust, franquia disponível e host da origem antes de provisionar. O orçamento é zero. Mantenha tokens do Tunnel e segredos OAuth fora do repositório.
