# Porte do Divinum Officium para Workers Free

## Revisão e arquitetura

O ponto de partida do fork é `407a6d028758b7926907c723df374a5ed7c6fa30`. A referência para resultados e dados é `466cc680317df5cac828ee9a427801a6598177e0`. O build exporta essa árvore diretamente do Git. Isso preserva nomes que diferem por maiúsculas/minúsculas e evita a conversão de LF no checkout Windows. O porte fica em `deploy/`.

| Etapa do cálculo | Código da revisão de referência |
| --- | --- |
| Determinar a Páscoa, a semana temporal, o dia da semana e a chave do santoral | `web/cgi-bin/DivinumOfficium/Date.pm`. As semanas no fim do ano podem divergir entre o Ofício e a Missa. |
| Selecionar tabelas da edição e tratar transferências | `Directorium.pm` consulta as tabelas de calendário e transferência em `web/www/Tabulae`. |
| Resolver o que se celebra | Em `horas/horascommon.pl`, `occurrence` compara os ofícios do dia, `concurrence` trata as Vésperas em relação ao dia seguinte, e `precedence` prepara o vencedor, comum, escritura, comemorações e regras. |
| Carregar e compor textos | `DivinumOfficium/SetupString.pl` lê seções, inclusões e condições, aplica as camadas de idioma/latim e compartilha textos entre Missa e Ofício. Os dados incluem Temporale, Sancti, Commune, Psalterium e Ordinarium. |
| Gerar a leitura | Os CGI de `horas/` chamam os scripts da hora e os casos especiais. `missa/ordo.pl` e `missa/propers.pl` compõem a Missa. `horas/kalendar.pl` usa as rotinas de ordo, calendário e iCal. Os diálogos e arquivos de configuração do upstream continuam a determinar as escolhas de interface. |

A prova em TypeScript implementa as chaves de `Date.pm` e compara cada dia de 1800 a 2199. Para a geração completa, o proprietário aprovou executar o interpretador Perl compilado para WebAssembly no navegador. Isso mantém em uso as mesmas regras de ocorrência, concorrência, textos e opções que produziram a referência nativa.

O Worker entrega a página inicial, o motor e os dados somente após validar a sessão. Uma thread dedicada do navegador monta um sistema de arquivos virtual e carrega por demanda pacotes comprimidos, selecionados pelas leituras do CGI. Pedidos diretos de textos usam índices de offsets e leituras por intervalo. Os PDFs grandes são transmitidos em partes. Cada cálculo recebe o formulário e os cookies de preferência da sessão de leitura. Workers Static Assets fornece todos os dados litúrgicos. O Durable Object SQLite guarda exclusivamente a lista de convidados.

## Prova de viabilidade local

Oito corpos HTML completos foram iguais no Perl nativo e no workerd local que executava o WASM. A coluna de CPU indica a diferença de tempo de CPU acumulado nos processos workerd do teste em Windows, incluindo suas threads. O primeiro caso inclui a inicialização. O RSS é o pico do processo, que inclui a infraestrutura do runtime.

| Data e celebração | CPU Laudes | CPU Missa |
| --- | ---: | ---: |
| 08/12/2024, Imaculada Conceição e comemoração do II Domingo do Advento, rubricas de 1960 | 6.609 ms | 969 ms |
| 05/04/2026, Páscoa, latim e português | 859 ms | 641 ms |
| 02/12/2026, Divino Afflatu de 1954 | 1.125 ms | 594 ms |

As I Vésperas em 07/12/2024 consumiram 813 ms e o ordo mensal de dezembro de 2024 consumiu 891 ms. Cada instância usou 32 MiB de memória linear no WASM nesses oito casos. O pico de RSS do workerd variou de 322.023.424 a 326.340.608 bytes. O bundle que levava o interpretador ao Worker tinha 14.046,35 KiB (4.655,36 KiB com gzip). Mesmo a menor medição superou amplamente os 10 ms de CPU por invocação do Free.

A repetição com os pacotes comprimidos finais também reproduziu os oito corpos. Nessa execução os sete pedidos seguintes ao primeiro consumiram de 672 a 1.344 ms de CPU e o primeiro consumiu 7.547 ms. O maior RSS do processo foi de 331.210.752 bytes.

## Pacote e franquia

| Medida | Resultado |
| --- | ---: |
| Arquivos de entrada do upstream, incluindo os scripts | 35.346 arquivos, 201.942.454 bytes |
| Pacotes comprimidos de dados e código Perl | 55 |
| WASM | 14.262.343 bytes, 4.639.030 bytes em gzip |
| Índice do sistema de arquivos do navegador | 371.971 bytes em gzip |
| Arquivos estáticos de implantação, incluindo cópias para acesso por URL direta | 350, maior arquivo de 8 MiB |
| Dados estáticos preparados | 231.348.095 bytes |
| Script de entrega, medido no dry-run | 66,53 KiB (19,12 KiB em gzip) |

Em 06/12/2026, a franquia era de 100.000 requisições por dia, 10 ms de CPU por invocação, 128 MB por isolate, 64 MiB de código descomprimido, 50 subrequisições por invocação e até 100 Workers. Por versão, a conta Free admite até 20.000 arquivos estáticos de até 25 MiB cada. Todos os pedidos deste app passam pelo Worker de autenticação e contam para a franquia. [Limites da Cloudflare](https://developers.cloudflare.com/workers/platform/limits/) e [roteamento dos recursos estáticos](https://developers.cloudflare.com/workers/static-assets/binding/).

A consulta de 06/12/2026 às 16:06 UTC encontrou 5 Workers e 29 requisições acumuladas desde 00:00 UTC, com saldo de 99.971 no momento da consulta. O proprietário confirmou Workers Free no painel. A credencial de implantação recebeu HTTP 403 ao consultar as assinaturas. A publicação reaproveita o Worker e os quatro segredos. O consumo futuro depende do tráfego da conta.

## Verificações locais

- Os sete arquivos de testes upstream passaram nas 285 verificações em Perl. A comparação exaustiva das chaves temporais e do santoral no intervalo escolhido passou nos 146.097 dias.
- O oráculo processa os mesmos parâmetros de leitura no CGI Perl em Linux. O teste Playwright executa o Worker de entrega, o WASM e os scripts de interface em Chromium, compara o corpo completo e intercepta pedidos de rede. A matriz percorre as oito horas, as edições e idiomas listados nos dois menus, rubricas, votiva, canto, leitura interlinear, apresentação móvel, comparação de versões e calendários mensal, diocesano e anual. O teste de formulário abre Tércia a partir das Laudes por POST.
- Para iCal, identificadores e carimbos de tempo dependem da execução. A comparação confere os demais campos e exige 366 identificadores distintos em 2024. No arquivo entregue ao leitor, a fonte e os links de retorno apontam para o app privado.
- O HTML bruto do CGI é comparado antes da apresentação. Na tela, a ponte adapta a inicialização do canto em páginas em que o upstream omite jQuery. Na janela de orações do Ofício, corrige o Javascript emitido com um limite de rolagem vazio e protege o redimensionamento quando a função está ausente. A suíte verifica a partitura SVG no DOM e as preferências da leitura interlinear. O atalho interlinear está comentado no HTML do upstream, por isso o teste chama a função original. As opções do menu continuam disponíveis.
- O teste de autenticação usa chaves RSA locais e um provedor Google simulado. Confere PKCE, callback, assinatura do token, sessão da conta autorizada, retorno à leitura e HTTP 403 para outra conta. A verificação ao vivo usa requisições anônimas. O login Google interativo real cabe ao proprietário.
- O leitor autorizado recebeu a página inicial (7.637 bytes), o próprio de 8 de dezembro em latim (17.517 bytes) e o PDF de rubricas em inglês (43.880.365 bytes) idênticos aos blobs Git. Dez rotas distintas de páginas, dados e runtime redirecionaram o visitante anônimo para o Google no workerd local.

Na execução final, os 54 corpos HTML/XHTML coincidiram byte a byte e as duas exportações iCal passaram na comparação dos 366 eventos. O Chromium não registrou erros de JavaScript nem pedidos a outra origem. Também conferimos pelo hash Git um texto vietnamita acessado por uma URL com espaço codificado. O próprio de 8 de dezembro nas Laudes produziu 56.274 bytes (SHA-256 `0012d18fa284ce9481861c3bfe780fc684779cc68aa029a9a65ed1306b307902`).

No navegador local, a memória linear WASM variou de 33.554.432 a 49.610.752 bytes. O tempo decorrido até o resultado variou de 1,66 a 11,82 s. A leitura interlinear com o léxico foi a mais lenta. No ensaio com captura de rede e sem cache HTTP, o teste observou de 9 a 20 pedidos e de 6.652.648 a 12.445.752 bytes de respostas por caso até a geração. A revalidação de cache privado no uso normal e a velocidade do aparelho afetam esses números. O tempo de geração no navegador e o RSS local não medem a CPU ou a memória do isolate na nuvem.

Os comandos para reproduzir as medições estão no [guia de implantação](../deploy/README.md).

## Cache ao reabrir o navegador

O cache HTTP privado pode guardar o WASM, o índice e os pacotes de dados. A diretiva `private, no-cache` faz o navegador consultar o Worker antes de reutilizar os recursos do motor e os pacotes. No workerd local, o WASM e um pacote retornaram `304` sem corpo com `If-None-Match` e sessão válida. A mesma requisição sem sessão retornou `303` para o login. A página inicial do CGI usa `private, no-store`.

Ao fechar o Chrome e reabrir o mesmo perfil em um ensaio local das Laudes de 08/12/2024, houve 15 pedidos da página e do motor nas duas aberturas. Na segunda, 14 retornaram `304`, incluindo o WASM. O total dos corpos das respostas caiu de 10.247.203 bytes para 546 bytes. A política de descarte em Chrome e Brave no aparelho depende do navegador e do armazenamento disponível.

Antes do IndexedDB, o porte criava uma thread de geração por leitura. O mapa de pacotes descomprimidos evitava carregar o mesmo pacote duas vezes durante o cálculo e terminava junto com a thread. O HTML produzido ficava na página aberta. O `localStorage` do upstream guarda preferências, como palavras aprendidas e uma opção de canto. Após encerrar o navegador, recuperar os bytes pelo cache HTTP ainda exigia revalidação, preparação do WASM e geração da leitura.

| Opção | Efeito |
| --- | --- |
| Guardar as últimas leituras abertas em IndexedDB | Reduz o tempo ao reabrir uma leitura já visitada. Consultar o cache após validar a sessão e indexar por conta, revisão do motor, dia, hora, rubricas, idioma e demais preferências que mudem o HTML. Limitar entradas e espaço. |
| Reutilizar o motor e os pacotes em memória durante a navegação | Evita recompilar e descomprimir parte dos dados ao trocar de hora na mesma sessão. Requer manter a thread viva entre leituras e perde o ganho quando o sistema encerra o navegador. |
| Pré-gerar horas em segundo plano | Pode acelerar a primeira abertura de outra hora, com custo antecipado de CPU, bateria e eventualmente rede. Todas as horas exigem cálculos separados, mesmo quando compartilham pacotes. Um ensaio com a próxima hora provável, após a primeira leitura, permite medir o benefício antes de considerar o dia inteiro. |

O proprietário escolheu IndexedDB. O leitor guarda até 24 páginas completas do Ofício e da Missa por perfil do navegador, com até 1 MiB de HTML por entrada. A chave inclui conta, revisão do leitor e dos dados, parâmetros, contexto de dia e os cookies consultados pelo CGI da página. A primeira geração grava o HTML com as preferências que o CGI salvou. Os formulários de leitura usam URLs que podem ser reabertas. O Worker confirma a sessão antes de entregar a página que consulta o cache. O HTML encontrado segue pelo mesmo código de apresentação e dispensa a criação do gerador. Quando o armazenamento está bloqueado ou os dados mudam, a leitura segue pelo motor. O retorno do painel de acessos usa a página que continua aberta.

Após uma geração do Ofício, o navegador prepara as horas disponíveis no menu do dia selecionado, começando pela próxima. O lote compartilha o WASM compilado e os pacotes já carregados. Cada hora tem seu próprio HTML completo em IndexedDB. A preparação usa as configurações da leitura aberta e só aplica os cookies devolvidos pelo CGI quando o usuário abre a hora preparada. Se a preparação for interrompida, as horas já salvas continuam disponíveis e as demais podem ser geradas quando selecionadas.

## Produção em 06/12/2026

O Wrangler publicou o commit `693d27a4fb23eb2e5f3a2107a9e7c983b5140b07` no Worker existente. A versão Cloudflare é `a2b15fe0-c766-4585-8a5a-0ce372c4d65c`. Foram enviados 343 arquivos e sete reutilizados. A plataforma informou **2 ms de inicialização**. [Aplicação](https://pp-officium.cdm-augusto.workers.dev).

O teste remoto fez GET e HEAD em 13 caminhos. As 26 respostas foram HTTP 303 para o Google, com o callback correto, S256, corpo vazio e armazenamento proibido. Os caminhos incluem a página inicial, os CGI, o texto em latim, o PDF de rubricas, o WASM, o índice, o JavaScript e os pacotes. O callback sem transação retornou HTTP 400.

Entre 16:21:40 e 16:23:29 UTC, o Analytics da Cloudflare registrou **36 invocações, zero erros, CPU p50 de 1,190 ms e p99 de 7,877 ms** para `pp-officium`. A consulta soma as invocações desse Worker na janela e inclui os testes anônimos. Ela não distingue leitores autenticados nem fornece memória de pico por isolate. O total da conta ao fim da janela era de 72 requisições no dia. [Métricas de Workers no GraphQL](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/observability/).

## Produção em 11/12/2026

A correção do cache da tarefa `T-c4c714af-c4d` foi publicada na revisão `b6110e135983840fdba51d8ccbcad0c77b1dbc54`. A versão Cloudflare `df970b99-f98d-4471-860f-022328513e37` atende 100% do tráfego. O Worker `pp-officium` usa o plano Workers Free da conta `cdm.augusto`, confirmado pelo proprietário. A API registrou 187 de 100.000 requisições antes da publicação. [Aplicação](https://pp-officium.cdm-augusto.workers.dev).

O Chromium reutilizou a leitura após fechar e reabrir o mesmo perfil com uma única abertura prévia. As oito horas de cada um dos menus Desktop e Mobile abriram pelo cache após a preparação. O ensaio Mobile usou Português e Divino Afflatu de 1954. A prova de paridade do navegador passou nos 56 casos do Perl. Em produção, as 26 requisições anônimas retornaram HTTP 303 para o login e o callback sem transação retornou HTTP 400.

## Produção em 14/12/2026

A revisão `b14dc18e285a6cdb91dfc25010bcfe643080bb21` foi publicada no Worker `pp-officium` da conta `cdm.augusto`. A versão Cloudflare `e5a5017c-a89f-4029-8c63-8e67bdcc644e` recebeu 100% do tráfego. Antes da publicação, a API apontou 126 das 100.000 requisições diárias usadas na conta. Depois da publicação, os 28 pedidos anônimos de GET e HEAD, incluindo o novo service worker, encaminharam ao Google. O callback sem transação retornou HTTP 400.

No Chromium com tela e toque móveis, o teste local abriu Laudes, acompanhou a gravação de Prima em IndexedDB e comparou os cookies da página. Prima ficou pronta em 1.234 ms, com os cookies idênticos. Após encerrar e reabrir o perfil sem sessão, Laudes abriu com internet sem pedido CGI. Sem conexão, Prima abriu em 167 ms. O duplo toque ampliou cada uma das colunas e restaurou a tabela bilíngue. Uma data ausente pediu conexão e encaminhou ao Google após a reconexão. Esses tempos são de uma execução em computador. O teste no aparelho do proprietário está nos critérios humanos das duas tarefas.

Na atualização da tarefa `T-0941f6bf-d60`, a revisão `40eaf53699b0d22c9b2919e454a22b5ad6b33631` foi publicada como versão Cloudflare `619110ab-186d-4429-9058-0a4f69f63e15` e recebeu 100% do tráfego. Em larguras emuladas de 360 e 412 px, o duplo toque ajustou a coluna tocada à largura disponível, preservou a altura do trecho e permitiu arrastar para ler o outro idioma com a ampliação ativa. O segundo duplo toque restaurou a escala. O Chromium conferiu também a navegação offline, e as 28 requisições anônimas em produção continuaram protegidas. A pinça nativa está habilitada pela regra de toque e será conferida no aparelho do proprietário.
