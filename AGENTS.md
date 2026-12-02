# pp-officium

## pp-board

Leia `.pp-board.json` e use a skill `pp-board-workflow` e o MCP `pp_board` para consultar e atualizar a tarefa correspondente. Registre implementação, verificações e publicação separadamente. Deixe as avaliações humanas para o proprietário.

## Publicação

A primeira versão usa o servidor Perl e a imagem Docker oficiais do Divinum Officium. Preserve a compatibilidade com o upstream e mantenha as mudanças de implantação separadas do código litúrgico.

O ambiente de produção e os pré-requisitos estão em [deploy/README.md](deploy/README.md). O orçamento é zero. Mantenha tokens do Tunnel e segredos OAuth fora do repositório.
