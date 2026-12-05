# pp-officium

## pp-board

Leia `.pp-board.json` e use a skill `pp-board-workflow` e o MCP `pp_board` para consultar e atualizar a tarefa correspondente. Registre implementação, verificações e publicação separadamente. Deixe as avaliações humanas para o proprietário.

## Adaptação para Workers

Preserve o código Perl original, os dados litúrgicos e a licença MIT. Use o upstream como referência para verificar o porte e mantenha as mudanças próprias em commits separados.

A produção deve funcionar dentro da franquia gratuita da conta Cloudflare do proprietário, sem dependência de um servidor particular. O login Google é implementado no próprio aplicativo. Consulte [deploy/README.md](deploy/README.md) para a configuração do Worker.
