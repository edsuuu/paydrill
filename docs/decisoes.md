# paydrill: decisões

> **Nota de 26/12/2026.** Cada entrada vale para a data dela. O que elas dizem não ter rodado por falta de publicação já rodou: a CI na `main` ([51912047987](https://github.com/edsuuu/paydrill/actions/runs/51912047987)), o Pages ([51912048127](https://github.com/edsuuu/paydrill/actions/runs/51912048127)) e `npm install github:edsuuu/paydrill`. O estado atual está em [validacao.md](validacao.md).

Registro do que foi decidido sem aprovação humana, com o que foi executado para sustentar. As decisões de arquitetura, com alternativa e motivo, estão na tabela "Decisões" de `docs/arquitetura.md`.

## 23/12/2026, planejamento

### Protótipos descartáveis (rodados e apagados)

Feitos em pasta temporária própria, nas portas 4490 e 4491, e removidos no fim.

1. **TypeScript sem build no Node.** `node --test "test/**/*.test.ts"` no Node 24.15 rodou um teste `.ts` importando `../src/kernel.ts` sem transpilar. `tsc` 7.1.2 com `rewriteRelativeImportExtensions`, `erasableSyntaxOnly` e `declaration` gerou `dist/kernel.js` e `dist/kernel.d.ts`; a checagem de `src` e `test` saiu com 0. `node --test test/` (pasta em vez de padrão) não achou os testes: usar sempre o padrão entre aspas.
2. **Núcleo síncrono dá idempotência e repetição.** Servidor `node:http` com um núcleo de uma função síncrona e diário: 120 pedidos simultâneos com 40 chaves de idempotência criaram 40 cobranças, todas as respostas da mesma chave trouxeram o mesmo identificador, e reaplicar o diário com a mesma semente deu o mesmo SHA-256; com outra semente, hash diferente. Resultado: `pass 1, fail 0`.
3. **Teto de conexões simultâneas.** Com 300 pedidos de uma vez, `fetch` falhou com `ECONNRESET` na conexão: `kern.ipc.somaxconn` é 128 nesta máquina. Por isso o ataque limita `parallel` a 64 e os testes ficam abaixo disso.
4. **O ataque encontra a corrida em app PHP com processos de verdade.** Vítima em PHP puro com SQLite (confere se viu o evento, depois credita e marca), servida por `php -S`, atacada com 8 avisos iguais de uma vez, 30 rodadas:

   | Vítima | Rodadas com crédito em dobro |
   |---|---|
   | 4 processos, sem intervalo entre conferir e gravar | 3 de 30 |
   | 4 processos, 2 ms entre conferir e gravar | 11 de 30 |
   | 8 processos, 2 ms | 17 de 30 |
   | 4 processos, corrigida (índice único na transação) | 0 de 30 |
   | 1 processo, com o defeito | 0 de 30 |

   Conclusões que entraram no plano: 30 rodadas por padrão; o resultado nunca diz "seguro"; app de um processo passa em qualquer ataque, então o paralelismo é medido e, sem ele, o resultado é "inconclusivo".
5. **Duas armadilhas vistas no protótipo.** Com o cursor da consulta aberto, o SQLite recusou a segunda escrita e escondeu a corrida (0 de 30 até fechar o cursor): a loja de exemplo precisa fechar o cursor para o defeito ser de verdade. E matar só o pai do `php -S` com `PHP_CLI_SERVER_WORKERS` deixou quatro filhos escutando na porta: os scripts matam os filhos antes.

### Versões conferidas nos registros

npm: `typescript` 7.1.2, `@types/node` 24.19.5, `@playwright/test` 1.66.1, `@axe-core/playwright` 4.14.1, `qrcode-generator` 2.0.4 (MIT, sem dependências), `jsqr` 1.4.0, `@fontsource/departure-mono` 5.2.2 (OFL-1.1, traz o WOFF2 latino e a licença), `lucide-static` 1.96.0 (ISC). Packagist: `laravel/framework` 13.49.0 (PHP ^8.3), `orchestra/testbench` 11.5.1 (Laravel ^13.35), `phpunit/phpunit` 12.5.50 e 13.5.5. Node: 24.24.0 e 26.15.1 são as linhas com suporte longo; a máquina tem 24.15.0. Ações: `checkout` v7.0.1, `setup-node` v7.2.0, `setup-php` 2.41.0, `upload-pages-artifact` v5.0.1, `deploy-pages` v5.0.1. Na máquina: PHP 8.4.20 com `curl`, `pdo_sqlite` e `pcntl`; Composer 2.9.7; Chrome instalado; `ffmpeg` em `/opt/homebrew/bin`.

Os nomes `paydrill` no npm e `paydrill/paydrill` no Packagist respondiam 404 (livres). Não foram reservados.

### Escolhas de produto

- **A v1 não imita provedor real.** O pedido proíbe copiar marca e documentação; a API é própria e as bibliotecas falam com ela.
- **Sem exemplo de app Laravel completo.** A integração Laravel é provada pelo Testbench e a corrida em PHP pela `loja-php` em PHP puro. Um app Laravel inteiro de exemplo dobraria a T5 sem provar nada novo.
- **Só Laravel 13.** É o que dá para testar aqui. Laravel 12 pediria outro Testbench e não seria testado.
- **Git:** o planejamento não criou repositório; a T1 cria `main` e o primeiro commit com `docs/`.
- **Commits:** uma linha, `tipo: descrição`, sem coautor, conforme as regras do programa.

### Não testado no planejamento

- ~~Instalação do pacote por `git+file://`~~ Testada na revisão do plano (ver abaixo); a prova completa, com o pacote de verdade, é da T4.
- `recordVideo` do Playwright com `channel: 'chrome'` neste projeto (outros projetos do programa usam; fica na T9).
- Se a Departure Mono tem todos os acentos do português (teste `font_has_portuguese_glyphs` na T7; se faltar, a T7 troca a fonte e registra aqui).

## 23/12/2026, revisão do plano reprovado

O plano voltou com 14 pontos, 4 deles bloqueando, todos no modo ataque. Cada um foi conferido contra os três documentos. **Os 14 procedem; nenhum foi rejeitado por inteiro.** Em 5 a correção adotada difere da sugerida, e o motivo está na coluna "Ajuste".

| # | Ponto | Veredito | Onde foi corrigido | Ajuste em relação à correção sugerida |
|---|---|---|---|---|
| 1 | Identificadores e `{{run}}` só da semente; o banco do app sobrevive ao simulador | procede | arquitetura "Subida" e "Conferência antes de começar"; objetivo 1, 18, 20; T1, T6, T8 | A conferência sugerida (referência nova e sonda em 0/0) não pega o app que gera referência nova e guarda `evt_...` velho. Entrou um terceiro passo: um aviso entregue sozinho precisa ser creditado antes de qualquer rajada |
| 2 | Sonda lida cedo demais; app que credita em job | procede | arquitetura "Leitura da sonda" e "Veredito"; objetivo 18 a 20; T4 (`CREDITO=adiado`), T6 | nenhum |
| 3a | `estorno-duplo` acusa app que aceita vários parciais | procede | arquitetura "Contrato com o app"; T4, T6 | A mesma regra passou a valer para `cobranca-dupla`: sem `{{run}}` no checkout, fica "não configurado" |
| 3b | `refund.succeeded` nunca era solto | procede | arquitetura "Ataques" (lista e ordem por ataque); T6 | Entrou também o reenvio único do aviso respondido fora de 2xx, para não acusar o app que recusa o estorno até o pagamento chegar |
| 4 | Sem cabeçalhos nem autenticação na configuração | procede | arquitetura "Configuração" e "Segurança"; objetivo 19 e "Fora da v1"; T5, T6, T7 | nenhum |
| 5 | Guarda de `Origin` e `Content-Type` só nas rotas da T3 | procede | arquitetura "Segurança"; objetivo 2; T1 (`guard.test.ts`), T2, T3, T6 | nenhum |
| 6 | T3 precisava de gancho no núcleo e de opções em arquivos que não são dela | procede | arquitetura "Subida" e "Módulos e comandos"; T1, T3 | Das duas saídas sugeridas ficou a primeira (gancho e opções na T1). Dar `simulator.ts` e `Server.ts` à T3 poria duas tarefas paralelas no mesmo arquivo |
| 7 | Envio simultâneo troca a ordem; `arrival_order` sem definição | procede | arquitetura "Perfil de entrega" e "Direção visual"; objetivo 15; T1, T3, T7 | O campo passou a se chamar `delivery_order` e é a ordem de envio. A ordem de resposta não serve: entre cópias paralelas ela é do app e não entraria no hash. Na tela, "chegou" virou "entregue" |
| 8 | Diário cortado impede a subida; entrega `sent` para sempre | procede | arquitetura "Diário e hash" e "Falhas"; objetivo 17; T1 | nenhum |
| 9 | Sonda sem autenticação | procede | arquitetura "Contrato com o app", "Bibliotecas", "Segurança"; objetivo 22; T4, T5, T6 | nenhum |
| 10 | Ataque não para se o app aponta para outro provedor | procede | arquitetura "Conferência antes de começar", passo 2; objetivo 20; T6 | nenhum |
| 11 | Instalação pelo Git sem `dist/` | procede | objetivo 21; T1 (`prepare`), T4, T6 | nenhum |
| 12 | Sublinhado no campo de referência do copia e cola | procede | arquitetura "Copia e cola"; objetivo 6; T2 | Não há corte em 25 caracteres: o identificador sem o sublinhado já cabe, e cortar poderia repetir referência. O teste confere a expressão |
| 13 | `php artisan serve` padrão sempre inconclusivo | procede | arquitetura, passo 4 da conferência; T5 (`prova-serve-laravel.sh`), T6 | O comando sugerido não foi testado no planejamento (não há app Laravel nesta máquina). A T5 testa pelo `testbench serve` e documenta o que passar |

### O que foi executado nesta revisão

- **Instalação pelo Git com `prepare`.** Pacote de brinquedo em pasta temporária, com `dist/` no `.gitignore`, `bin` que importa de `dist/` e `prepare` rodando o build; npm 11.12.1, Node 24.15.0. `npm install git+file://...` num projeto vazio trouxe `dist/` e o `bin` rodou. Tirando o `prepare`, a mesma instalação veio só com `bin/` e `package.json` e o `bin` quebrou com `ERR_MODULE_NOT_FOUND`. O ponto 11 procede e a correção funciona. Pasta apagada.

### Escolhas feitas na revisão

- **Identificadores continuam saindo só da semente.** Alternativa: sal de sessão nos identificadores, que acabaria com a colisão depois de reiniciar. Rejeitada porque o dono pediu repetição exata por semente, e com sal duas subidas com `--seed 42` dariam fitas diferentes. Em troca: a semente é sorteada por padrão, o README manda zerar o banco do app para repetir, e a conferência do ataque acusa quando não foi zerado.
- **`saldo_errado` ficou mais estreito.** Só é achado quando o app creditou o pagamento, respondeu 2xx a tudo e o saldo ficou parado no valor errado. Se nada foi creditado, é inconclusivo. Antes, sonda em zero virava acusação.
- **Com achado e rodada inconclusiva na mesma execução, o código é 1.** O achado é evidência; o relatório lista as rodadas que não assentaram.
- **Um segredo de aviso por sessão**, igual para todos os endpoints. A sonda precisava de um segredo que o app já tem, e um por endpoint não acrescentava nada à v1.
- **Variações de app para testar o ataque ficam em `test/attack/VictimApp.ts`**, não nas lojas de exemplo. A revisão pedia lojas com vários parciais, com `Authorization` e que escutam só `refund.succeeded`. Na `loja-ts` entraram o crédito adiado (pedido explícito, e é o caso real do Laravel) e o estorno com `request_id`; o resto como modo da loja a deixaria ilegível para quem a lê como exemplo.
- **T6 subiu para effort `xhigh`.** Os quatro pontos que bloqueavam estão nela.
- **A prova da T6 ficou longa** (perto de 15 minutos), porque cada rodada espera 250 ms para assentar. Aceito: é o preço de não dizer "nenhuma duplicidade" cedo demais.

### Não testado na revisão

- `PHP_CLI_SERVER_WORKERS=8 php artisan serve --no-reload` (T5).
- Assinatura de pedido `GET` da sonda nas duas bibliotecas (T4 e T5; usa a mesma `Signature` dos avisos, com o caminho e a query no lugar do corpo).

## 25/12/2026, divisão em etapas para a construção

Nada além de `docs/` existe ainda: as nove tarefas do plano estão por fazer. Foram agrupadas em cinco etapas, na ordem do plano: T1; T2 e T3; T4 e T5; T6 e T7; T8 e T9. O conteúdo de cada tarefa não mudou. O que muda em relação ao texto do plano, por regra do programa posterior a ele:

| Assunto | Plano | Passa a valer | Motivo |
|---|---|---|---|
| Branch | `git init -b main`, sem `push` | A branch `work/build`, que já existe com `docs/`. Só ela é enviada, sem force; `main` não é tocada | Regra do programa. O repositório remoto já existe |
| Fila da máquina | `vez pesado 3` | `vez pesado 1` | Máquina sem ventoinha, vários times ao mesmo tempo |
| Teste de tela | Playwright local com `channel: 'chrome'` por `vez tela 1` | Nenhum navegador nesta máquina. Um workflow da branch (`.github/workflows/telas.yml`) roda Playwright em Chromium, Firefox e WebKit, de 320 a 1920 px, e guarda as fotos como artefato; quem implementa baixa e olha | O navegador local já travou a máquina duas vezes. Alternativa rejeitada: adiar a prova de tela para depois da publicação, porque a tela ficaria sem ser vista |
| Larguras | 375, 768, 1440 | 320, 375, 768, 1024, 1440, 1920 | Regra do programa. As três do plano continuam sendo as que vão para `docs/evidencias/design/` |
| Prints e vídeo (T9) | `gravar-midia.mjs` local | O mesmo script, rodado no workflow (Chromium, `recordVideo`, `ffmpeg` do runner); os arquivos voltam pelo artefato e são gravados em `site/midia/` | Mesma razão |
| Desenho | "Direção visual" e tokens de `docs/arquitetura.md` | A ficha do `paydrill` em `DESIGN.md` do programa (24/12, posterior ao plano e declarada acima dele): balcão preto por padrão e tema claro por `prefers-color-scheme`, fita de 320 px no centro, trilho da ordem à esquerda, resposta do app à direita, teclas 1 a 5 no alto, Pixelify Sans no visor e no título, Departure Mono na fita, cores da ficha | A ficha é do dono e é mais nova. Da arquitetura continuam os carimbos, as duas leituras, a segunda via, os estados e o teste de contraste, que passa a ler os valores da ficha |
| Tema | Alternável fora da v1 | Continua sem botão de troca; os dois temas existem e seguem o sistema | A ficha exige os dois; o botão continua fora |
| Nome antigo | `PaytwiceClient`, `PaytwiceServiceProvider` | `PaydrillClient`, `PaydrillServiceProvider` | Sobra da troca de nome do projeto |
| CI | "Só roda depois da publicação" | O workflow de telas já roda na branch. `ci.yml` e `pages.yml` são escritos, mas Pages e publicação continuam com o dono | As mudanças de tela vão juntas, para rodar menos vezes |

Não testado neste planejamento: se o Actions está ligado no repositório remoto e quantos minutos restam. A primeira etapa com tela (T7) descobre no primeiro envio; se não rodar, a prova de tela fica escrita como não executada.

## 25/12/2026, T1 (núcleo, Pix, aviso assinado e repetição)

| Decisão | Alternativa | Motivo |
|---|---|---|
| Relógio `manual` só dispara o que venceu quando alguém avança. Aviso criado com o relógio parado espera, e `{"advance":"0s"}` o solta | Entregar na hora o que vence no instante atual | O critério 16 diz que em `manual` nada é entregue até avançar |
| Só resultado aceito fica guardado na chave de idempotência; pedido recusado pode ser refeito com a mesma chave | Guardar também a recusa | A recusa não criou nada, então refazer não duplica, e o app não fica preso num erro que já passou |
| Pedido repetido pela chave não entra no diário | Gravar tudo | Não muda estado. Os 120 pedidos do teste viram 40 comandos |
| Ao encerrar, o simulador grava um ponto de conferência extra | Só a cada 100 comandos | Sem ele, `replay` de uma sessão curta não teria com o que comparar |
| Ao continuar um diário, o relógio virtual segue de onde parou | Somar o tempo em que o processo ficou fora | O diário não guarda o deslocamento, e um Pix não deve vencer com o simulador desligado. Depois de reiniciar, o horário virtual fica atrás do de parede |
| `--seed` ou `--start` diferentes do que está no diário recusam a subida; `--clock` e `--profile` valem a partir dali | Ignorar em silêncio | Semente e início são o que torna o diário repetível |
| Arquivo que não começa como diário é recusado e não é tocado, mesmo com uma linha só | Tratar como linha cortada e truncar | `--journal` apontado por engano para outro arquivo apagaria o conteúdo |
| Nova tentativa mantém o identificador da entrega e sobe `attempt`; cada envio recebe um `delivery_order` novo | Uma entrega nova por tentativa | É o que o cabeçalho `X-paydrill-Attempt` descreve |
| O núcleo guarda o caminho do QR sem o endereço; o endereço entra na saída | Endereço completo no estado | A porta muda a cada subida e mudaria o hash da mesma sessão |
| Conferência do `Host` pelo nome, sem a porta; fora de loopback aceita também endereço IP | Nome e porta | Quem troca DNS usa nome, não IP; com porta mapeada a conferência recusaria uso legítimo. `Origin` é comparado inteiro |
| Alvo local conferido no registro e de novo ao conectar | Só no registro | O nome pode mudar de endereço entre um e outro |
| Perfil é `{duplicate, duplicate_chance, gap_ms, delay_ms, delay_chance, reorder_window_ms, drop}`, com `duplicate: 1` no `ordenado` | O objeto sem as chances | O `caos` duplica e atrasa em 25% dos casos, o que o objeto sem chance não dizia |
| `Simulator.reset()` já existe; a rota `/_sim/reset` responde 501 até a T3 | Deixar tudo para a T3 | A T3 não edita `simulator.ts` |
| Opção inválida no CLI sai com 64; porta ocupada, com 1 | Tudo com 1 | É o código que o ataque já usa para configuração inválida |

## 25/12/2026, T2 e T3 (domínio completo, entrega por escolha e controle)

| Decisão | Alternativa | Motivo |
|---|---|---|
| `charge.created` de cartão já traz o resultado, com a mesma `version` 1 de `charge.paid` | Nascer `pending` e transitar | A tabela de estados diz que cartão nasce `paid`, `declined` ou `in_review`. Custa que o app só pode descartar versão menor, não igual; está escrito na arquitetura |
| Novas tentativas da assinatura 1, 3 e 5 dias depois da renovação recusada | Intervalos somados (dias 1, 4 e 9) | É a leitura direta de "+1, +3 e +5 dias". As entregas continuam contando de cada falha, como a T1 fez, porque ali a hora da falha depende do app |
| Primeira cobrança recusada: a assinatura existe, fica `past_due` e tenta de novo | Recusar a criação | Um caminho só para toda recusa, e o app vê o mesmo evento |
| `active` para `active` e `past_due` para `past_due` entraram na tabela da assinatura | Renovar sem subir a `version` | Três renovações com a mesma versão, chegando fora de ordem, não dariam ao app como descartar a velha |
| Recusa de `tok_renovacao_recusada` usa `insufficient_funds` | Motivo novo | Nenhum critério pede outro motivo |
| Contestação aberta à mão não abre de novo pelos 7 dias | Abrir as duas | `tok_contestacao` promete uma contestação |
| Pix contestado dá `400 invalid_request` | `409` | O problema é o meio de pagamento, não o estado; não há transição que resolva |
| Token desconhecido em `card_token` dá `422 not_a_test_card` antes de o comando existir | Conferir só no núcleo | O núcleo grava o comando antes de executar. Quem mandasse o número no lugar do token o deixaria no diário |
| `review` e `resolve` recebem `outcome` | `approve: true` | Mesma palavra nas duas rotas e mesmo vocabulário do `status` |
| Em `duplicado`, só a cópia a mais leva a marca `duplicate` | Marcar as duas | A primeira é a entrega certa |
| No `caos`, o atraso é sorteado por cópia | Por evento | A ordem do perfil é duplicar e depois atrasar; cópia que chega um minuto depois é o caso real |
| Nova tentativa não entra na janela do `fora-de-ordem` | Entrar | O horário dela já é o de +1, +5 ou +30 minutos |
| Reenviar o que ainda vai sair é recusado com `409` | Antecipar | Antecipar deixaria um horário marcado para trás; avançar o relógio faz a mesma coisa |
| Reenvio e soltura do ataque saem mesmo com o relógio `manual` parado | Esperar o avanço | São pedidos de alguém, não coisa que vence. O critério 16 fala do que vence |
| `GET /_sim/journal` só existe com `--journal` | Guardar o diário na memória sempre | O diário cresce sem limite; quem quer baixar liga a opção |
| O id do SSE leva a identidade da fita | Só o número da linha | Depois de um reset, o número guardado pelo navegador esconderia o começo da fita nova |
| Leitor de SSE com 64 MB parados na fila é desligado | Fila sem teto | Uma aba travada encheria a memória; ao voltar, ela retoma do último id |

### Mudanças fora da lista de arquivos das tarefas

- `src/http/Server.ts`: `Access-Control-Allow-Origin` em toda resposta de `/v1/tokens`, inclusive na recusa. Sem ela a página do app não consegue ler o erro. A guarda não mudou. Teste: `browser_page_can_create_token_and_read_the_refusal`.
- `src/contract.ts`: o timer `delivery.due` leva a lista de entregas do lote (`delivery_ids`), para as cópias saírem juntas. Timer não vai para o diário.
- `src/http/Input.ts` e `src/http/PublicJson.ts`: leitura de número da query, de chance e de faixa; formato de lista.
- `test/support/`: `Scene` saiu de `test/fio.test.ts` para ser usada por todas as suítes; `Stream` lê o SSE.

## 25/12/2026, T4 e T5 (bibliotecas e lojas de exemplo)

| Decisão | Alternativa | Motivo |
|---|---|---|
| Namespace PHP `Paydrill\`, facade `Paydrill` em `Laravel/Facades/Paydrill.php` | `paydrill\`, como ficou no plano com a troca de nome | O padrão de nomes do PHP. O arquivo com minúscula não seria achado pelo carregador em disco que diferencia maiúscula |
| No PHP os grupos são métodos (`$client->charges()->create()`) | Propriedades, como no TypeScript | A facade só repassa método: com propriedade, `Paydrill::charges` não existiria |
| `ApiException::$errorCode`, com o status em `getCode()` | `$code`, como no TypeScript | `code` já é da `Exception` do PHP e não pode mudar de tipo |
| O simulador fora do ar vira `ApiError`/`ApiException` com `status` 0 e `connection_failed`; resposta que não é do paydrill, `unexpected_response` | Deixar vazar o erro do `fetch` e do curl | Quem usa trata um tipo de erro só, com a dica do que conferir |
| O cliente TypeScript manda `Connection: close` | Reaproveitar conexão | Quem testa sobe e derruba simuladores na mesma porta; a conexão guardada para o anterior dava `ECONNRESET` (visto na T1). Custa abrir uma conexão local por pedido |
| `Webhook` e `Probe` usam a mesma `SignedRequest` | Duas conferências | Segredo vazio, horário e tempo constante ficam certos num lugar só |
| Sonda sem `reference` nem `hold` responde `400`; `lookup` que falha responde `500` sem o texto do erro | Zeros | Zero diria ao ataque que o app não creditou, quando na verdade ele quebrou |
| `SimControl` aceita a chave como segundo argumento, opcional | Só o endereço | Com `--host` fora de loopback a guarda de `/_sim` exige a chave |
| Nas lojas, a referência sai do carrinho (`pedido-<cart>`) | Sorteada | O mesmo carrinho é o mesmo pedido, inclusive depois de reiniciar; é o que faz a `loja-php` com banco velho aparecer na conferência do ataque |
| Nas lojas, o valor creditado vem de uma consulta ao provedor | Do corpo do aviso | É o intervalo real entre conferir e gravar que abre a corrida. Com ele, `BUG=credito` apareceu em 10 de 10 rodadas na `loja-php` |
| Os blocos de código de `docs/integracao/laravel.md` são lidos e executados pelos testes | Copiar o trecho para o teste | Cópia envelhece. Na primeira execução o teste achou um erro do documento: faltava `SubstituteBindings` na rota de estorno |
| O comando de vários processos é `PHP_CLI_SERVER_WORKERS=8 php artisan serve --no-reload` | Procurar outro | Funcionou de primeira: 226 ms contra 962 ms sem a variável |
| `.gitattributes` tira da instalação do Composer só o que não é código | Tirar também `src/` e `package.json` | O npm instala do GitHub pelo mesmo arquivo compactado: sem `src/` o `prepare` não teria o que compilar |

### Arquivos além da lista das tarefas

- `src/client/{Transport,SignedRequest}.ts` e `src/client/resources/`; `php/src/{Transport,SignedRequest}.php` e `php/src/Resources/`: uma classe por arquivo.
- `scripts/Sandbox.mjs`: pasta temporária, processos e porta livre para as provas, com a limpeza num lugar só. A T6 pode usar.
- `testbench.yaml`: o app que `scripts/prova-serve-laravel.sh` sobe.
- `examples/loja-php/.gitignore`: o banco da loja.

### Não testado

- `Probe.handler` dentro do Express de verdade. O teste imita o `originalUrl` que o Router do Express preenche; instalar o Express só para isso seria uma dependência a mais.
- Instalação pelo GitHub com arquivo compactado (`npm install github:...`), que só dá para provar com o repositório publicado. A de `git+file://` passou.
- Windows.

## 25/12/2026, T6 e T7 (modo ataque e tela da fita)

| Decisão | Alternativa | Motivo |
|---|---|---|
| Comando `attack.start` no núcleo, que sorteia identificadores e rodadas | Sortear na borda | O sorteio entra no diário: a sessão se repete, e um ataque novo depois de retomar não reusa `{{run}}` |
| O sorteio das rodadas é um só por ataque; `{{partial}}` guarda uma fração, não centavos | Sortear o valor | O valor pago só se conhece depois do checkout |
| Campo desconhecido na configuração é recusado | Ignorar | `setle_ms` escrito errado faria o ataque rodar com o padrão sem ninguém notar |
| `{{reference}}` no checkout e `{{partial}}` fora do estorno são recusados | Trocar por vazio | Ali eles não têm valor |
| `parallel` mínimo 2 | 1 | Com um pedido por vez não há corrida, e o passo do paralelismo nunca passaria |
| Simulador fora do ar sai com 64; simulador que morre no meio, ou outro ataque rodando, com 2 | 1 para qualquer erro | O código 1 é só achado |
| Sonda que não atende `?hold` é inconclusiva | Pular a medida | Sem medir o paralelismo, "nenhuma duplicidade" não vale nada |
| Paralelismo é o melhor de 3 medidas; abaixo de 1,5 é "um por vez" | Uma medida | Máquina ocupada daria falso inconclusivo |
| As sondas do paralelismo saem com 5 ms entre elas | Todas no mesmo instante; ou mais tentativas | Medido em `php -S` com 8 processos: juntas, 66 de 100 medidas pareciam "um por vez", porque o processo que acorda primeiro aceita quase todas as conexões, e a prova deu um inconclusivo falso. Com respiro de 2, 5 e 10 ms, nenhuma em 300. Um app de um processo só continua somando `parallel × 100` ms. As rajadas do ataque seguem juntas |
| "Checkout falhou" lembra dos dados de uma sessão anterior | Só o status | Visto na prova: com o banco mantido, a `loja-php` pede ao provedor a cobrança antiga, ouve 404 e responde 502; sem a dica, o motivo não aparece |
| Rodada que não assentou continua inconclusiva mesmo se a leitura final bater | Perdoar | O app passou de `wait_ms`: quem lê precisa saber |
| `reset` e o encerramento abortam o ataque; diário retomado com aviso retido solta o que ficou | Deixar retido | A sessão retomada nunca mais entregaria aviso |
| `AttackResult.reason` | Só o estado | "Não configurado" precisa dizer o que falta |
| Classes além da lista: `Attack`, `AttackStage`, `Preflight`, `AppClient`, `Inconclusive` | Tudo no `AttackRunner` | Uma classe por arquivo; o runner passaria de 500 linhas |
| A tela segue a ficha de design do programa, e não a "Direção visual" do plano | O plano | A ficha é posterior e mais específica: cores, medidas, teclas no alto e resposta do app à direita |
| O ponto do meio da faixa (`SIMULAÇÃO · nenhum...`) virou frases separadas | Manter | Lê melhor e quebra direito em 320 px |
| Números do visor e das teclas em Departure Mono, e não em Pixelify Sans | Pixelify em tudo, como na ficha | Visto na foto: o 5 da Pixelify se lê como S e o 2 como 8: o relógio mostrava "1S/01", e a segunda via, "pedido-18" no lugar de "pedido-12" |
| A tela nunca mostra a `api_key` | Pôr no comando do autoteste | Foto de tela não vaza nada; o comando usa `$PAYDRILL_API_KEY` |
| Fita, trilho e painéis em JavaScript puro com `textContent` | Biblioteca | Nada a compilar e nenhum texto vira HTML |
| Classes de tela além da lista: `Dom`, `Words`, `ConnectPanel`, `SelfTest` | Repetir em cada painel | Montagem de elemento e tradução de termo num lugar só; sem ligar o endereço de aviso pela tela, a fita fica sem respostas |
| A tela relê a fita inteira ao abrir e o painel do ataque segue a fita | Consultar o relatório de tempo em tempo | O ataque começado pelo terminal aparece na tela sem código a mais |
| Teste de tela só no GitHub Actions (`telas.yml`) | No computador | Regra do programa |

### Não testado

- Leitor de tela de verdade: há nomes, papéis e o axe, mas ninguém ouviu a página.
- Aparelho de verdade: as larguras são de janela.

## 26/12/2026, T8 e T9 (página, comunidade, CI e validação)

| Decisão | Alternativa | Motivo |
|---|---|---|
| `scripts/gravar-fita.mjs` grava `fita.json` e já imprime as linhas em `site/index.html` | A página buscar o JSON | Sem JavaScript a fita aparece inteira, e aberta do disco também. `test/site/site.test.ts` confere que o HTML é o que está no JSON |
| Cada cena da fita é uma sessão própria, com semente 42 | Uma sessão longa recortada | O leitor confere cada saldo sem saber o que houve antes |
| O que a loja fez vem da sonda, lida antes e depois de cada aviso | Escrever à mão | É medida, não texto de propaganda |
| Na capa, só três tipos de aviso e o pagamento duplicado dentro da janela | Um perfil pronto | Mostra em quatro linhas os três defeitos que o produto provoca |
| Título da página em Pixelify Sans maior que os 24 px da ficha | 24 px | Em 1440 px o título sumia ao lado da fita |
| Cores e medidas repetidas em `site/style.css`, com teste de igualdade | Importar `ui/css/tokens.css` | O Pages publica só `site/`; as fontes são cópia pelo mesmo motivo |
| Endereço da página no teste é interceptado pelo Playwright | Subir um servidor | Nada a manter |
| `telas.yml` também grava prints e vídeo | Workflow separado | Um navegador só instalado |
| `ci.yml` chama `telas.yml`, na `main` e em pull request | Dois workflows com os mesmos gatilhos | Uma execução só diz se tudo passou |
| `pages.yml` publica a cada envio à `main` | Só à mão | A página acompanha o código. O Pages precisa ser ligado uma vez no repositório |
| Bloco de código da página quebra a linha | Rolar de lado | No celular o comando de instalar aparecia cortado |
| A tela busca a chave antes da primeira chamada a `/v1` | Travar a fita até o estado chegar | A fita aparece na hora e o clique funciona |
| `sem-marca.sh` procura palavra inteira e pula os arquivos de trava | Procurar trecho | Nome curto de marca aparece dentro de palavra comum; as travas trazem endereço de doação das dependências |
| `NOTICE` entra no pacote npm | Só no repositório | A Apache-2.0 pede que ele acompanhe a distribuição |
