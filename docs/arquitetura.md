# paydrill: arquitetura

Um processo Node que imita um provedor de pagamentos. O centro é um núcleo determinístico: recebe comandos com horário, muda o estado, imprime linhas na fita e planeja entregas. Rede, relógio de parede e disco ficam nas bordas e entram no núcleo como comandos gravados num diário. Por isso a mesma semente com o mesmo diário dá a mesma fita.

## Stack

| Peça | Versão | Para quê |
|---|---|---|
| Node | 24 ou mais novo (testado em 24.15) | servidor, CLI, testes com `node:test`, TypeScript rodando direto |
| TypeScript | 7.1.2 | checagem e geração de `dist/` |
| `@types/node` | 24.19.5 | tipos |
| `qrcode-generator` | 2.0.4 (MIT, sem dependências) | QR do Pix. Única dependência de execução |
| `jsqr` | 1.4.0 (Apache-2.0) | só em teste: ler o QR de volta |
| `@playwright/test` | 1.66.1 | teste da tela, prints e vídeo, com o Chrome instalado (`channel: 'chrome'`) |
| `@axe-core/playwright` | 4.14.1 | acessibilidade no teste da tela |
| PHP | 8.4 (testado em 8.4.20), `ext-curl`, `ext-json` | biblioteca PHP |
| Laravel | 13 (`illuminate/support` e `illuminate/http` ^13.0) | integração Laravel |
| `orchestra/testbench` | 11.5.1 | teste do pacote Laravel |
| `phpunit/phpunit` | 12.5.50 | testes PHP |
| Departure Mono | pacote `@fontsource/departure-mono` 5.2.2, OFL-1.1, WOFF2 copiado para o repositório com a licença | fonte da fita e dos títulos |
| Lucide | 1.96.0, ISC | ícones, só os SVG usados, copiados |

Versões exatas no `package.json` (sem `^`) e no `composer.json` de desenvolvimento, com `package-lock.json` e `composer.lock` no Git. Conferidas nos registros em 23/12/2026.

## Pastas

```
bin/paydrill.js            entrada do CLI (carrega dist/cli.js)
src/
  contract.ts              tipos públicos: recursos, eventos, erros, linhas da fita
  simulator.ts             Simulator.start(opções): sobe tudo no mesmo processo
  cli.ts                   escolhe o comando
  cli/                     ServeCommand.ts, ReplayCommand.ts, AttackCommand.ts, CardsCommand.ts
  SimulatorOptions.ts      opções de subida lidas e validadas (CLI e Simulator.start)
  Session.ts               monta núcleo + entrega + ataque; o simulador e o `replay` usam a mesma
  JournalFile.ts           o diário no disco (o formato é de core/Journal.ts)
  core/                    domínio puro, sem rede, disco ou relógio de parede
    Kernel.ts              relógio virtual, sorteio, timers, diário, fita, hash
    Journal.ts  Tape.ts  SeededRandom.ts  StateTable.ts  Refusal.ts
    Charges.ts  TestCards.ts  BrCode.ts  Refunds.ts  Disputes.ts
    Subscriptions.ts  Idempotency.ts
  delivery/
    DeliveryPlanner.ts     puro: evento + perfil + sorteio → entregas com horário
    DeliverySender.ts      borda: POST assinado, devolve o resultado como comando
    Signature.ts           assinar e conferir (servidor e biblioteca usam a mesma)
    LocalTarget.ts         regra de alvo local
  http/
    Route.ts  Input.ts     tipo da rota; leitura e validação do corpo
    PublicJson.ts          JSON de saída, com o endereço do QR completo
    StaticFiles.ts         arquivos de ui/ por lista fixa
    Server.ts              node:http, tabela de rotas, limites e a guarda de /_sim (Host, Origin, Content-Type, chave)
    ApiRoutes.ts           /v1 de cobrança, token, estorno, assinatura, contestação
    EndpointRoutes.ts      /v1/webhook_endpoints e /v1/events
    SimActionRoutes.ts     /_sim: pagar, decidir análise, contestar, resolver, cartões
    ControlRoutes.ts       /_sim: relógio, perfil, entregas, fita, SSE, diário, reset
    AttackRoutes.ts        /_sim/attack
  attack/
    AttackPlan.ts  AttackRunner.ts  AttackOracle.ts  AttackConfig.ts
  client/                  biblioteca TypeScript
    PaydrillClient.ts  Webhook.ts  SimControl.ts  Probe.ts  index.ts
    resources/             um arquivo por grupo de rota (ChargesResource.ts, RefundsResource.ts...)
    Transport.ts           fetch, chave, idempotência e erro, para o cliente e o SimControl
    SignedRequest.ts       conferência de assinatura, para o aviso e a sonda
    ApiError.ts  SignatureError.ts
ui/                        tela estática servida em / (index.html, css/, js/, fonts/, icons/)
design/design-system.html  tokens e componentes vivos
php/src/                   biblioteca PHP (Paydrill\), com as mesmas peças, e php/src/Laravel/
php/tests/
examples/loja-ts/  examples/loja-php/
fixtures/                  vetores de assinatura e de copia e cola
test/  test-e2e/  scripts/  site/  docs/
```

`package.json` e `composer.json` ficam os dois na raiz: o pacote npm expõe `paydrill` (biblioteca) e `paydrill/server` (simulador no processo), e o Composer carrega `Paydrill\` de `php/src`. Assim um repositório só serve às duas instalações.

Código em inglês; tela, mensagens e documentos em português. TypeScript em classes, uma por arquivo.

## Fluxo de dados

```
app do usuário ── POST /v1/... ──▶ Server ──▶ comando {type, at, body} ──▶ Kernel.apply
                                                                          │ 1. dispara timers vencidos até `at`
                                                                          │ 2. grava no diário
                                                                          │ 3. módulo do domínio muda o estado
                                                                          │ 4. emite eventos (sequence +1)
                                                                          │ 5. DeliveryPlanner agenda entregas
                                                                          ▼
tela ◀── SSE /_sim/stream ◀── linhas da fita ◀──────────────── fita + hash
                                                                          │ timer `delivery.due`
                                                                          ▼
app do usuário ◀── POST assinado ── DeliverySender ◀── caixa de saída
        └── status HTTP ──▶ comando `delivery.result` ──▶ Kernel.apply (pode agendar nova tentativa)
```

- `Kernel.apply` é síncrono do começo ao fim. O corpo do pedido é lido antes; depois não há `await` até a resposta estar pronta. Dois pedidos simultâneos são aplicados um depois do outro, e a chave de idempotência é conferida e gravada no mesmo passo.
- Leitura (`GET`) não passa pelo diário.
- Na reprodução a caixa de saída fica desligada e os `delivery.result` vêm do diário.

## Subida

`paydrill serve` e `Simulator.start(opções)` aceitam as mesmas opções. A T1 lê, valida e guarda todas em `SimulatorOptions`; os módulos só consultam.

| Opção | Padrão | Efeito |
|---|---|---|
| `--port N` ou `N-M` | `4490` | porta, ou a primeira livre da faixa |
| `--seed N` | sorteada | semente; a usada sai na primeira linha da saída e na faixa da tela |
| `--journal arquivo` | nenhum | grava o diário; se o arquivo existe, reproduz e continua |
| `--webhook url` | nenhum | registra um endpoint na subida |
| `--profile nome` | `ordenado` | perfil de entrega |
| `--clock auto\|manual` | `auto` | modo do relógio |
| `--start iso` | agora | horário virtual inicial |
| `--host endereço` | `127.0.0.1` | onde escuta; fora de loopback, `/_sim` exige a chave |
| `--allow-host nome` | nenhum | host não local aceito como endpoint ou alvo (pode repetir) |

**Semente.** Sem `--seed`, a semente é sorteada na borda, antes de o núcleo existir, e cada subida tem identificadores e chaves novos. Com `--seed N`, identificadores, chaves e o `{{run}}` do ataque se repetem a cada subida: é o que permite repetir um cenário, e por isso **o banco do app precisa voltar ao início antes de repetir**. Se não voltar, um app correto descarta o `evt_...` que já viu (o pagamento não é creditado) e devolve o pedido antigo no checkout. O simulador não enxerga o banco do app; quem detecta é a conferência do ataque (ver "Modo ataque"). O README e o texto "para repetir" do relatório dizem isso.

## Núcleo

### Módulos e comandos

`Kernel.register(módulo)`: cada módulo declara os tipos de comando que trata e os timers que agenda. `simulator.ts` registra na subida os módulos de fora de `src/core/` (entrega e ataque), então ninguém edita `Kernel.ts` para criar comando. Todos os tipos de comando ficam em `contract.ts` desde a T1, inclusive os que outra tarefa implementa: `delivery.result`, `delivery.hold` (`{on}`), `delivery.release` (`{event_id, copies}`) e `attack.note` (linha de ataque na fita).

### Relógio

Tempo virtual em milissegundos, sempre UTC. Em `auto`, virtual = parede + deslocamento, e `advance` soma ao deslocamento. Em `manual`, só anda com `advance` ou `set`. Nunca volta. Todo comando leva o `at` virtual de quando chegou; avanço que dispara timer também entra no diário. Na borda, um único `setTimeout` acorda no próximo timer.

Mês de assinatura: mesmo dia do mês seguinte em UTC, preso ao último dia quando não existe.

### Sorteio e identificadores

`SeededRandom` (mulberry32) com três fluxos derivados da semente: identificadores, entrega e ataque. Registrar um endpoint não muda o identificador da próxima cobrança. Identificador = prefixo + contador em base 36 + 10 caracteres sorteados em `[0-9a-z]`: `ch_`, `re_`, `dp_`, `sub_`, `tok_`, `evt_`, `dlv_`, `we_`. As chaves (`sk_sim_`, `pk_sim_`, `whsec_sim_`) saem da semente. Há um segredo de aviso por sessão: todo endpoint registrado devolve o mesmo `whsec_sim_...`, e é com ele que o ataque assina a sonda.

### Diário e hash

Arquivo JSONL: cabeçalho `{paydrill_journal: 1, version, seed, start, mode}`, um comando por linha e, a cada 100 comandos, `{checkpoint: n, hash}`. O hash é SHA-256 das linhas da fita em ordem, só com os campos decididos pelo simulador (duração em milissegundos reais fica de fora). `paydrill replay` reaplica e confere cada ponto. Subir com `--journal` apontando para um diário existente reproduz e continua dali; versão diferente no cabeçalho é recusada com mensagem clara.

Cada linha é gravada de uma vez, com a quebra no fim. Ao abrir um diário existente:

- **Última linha cortada** (sem quebra no fim ou com JSON incompleto, o que sobra quando o processo morre no meio da escrita): é descartada com um aviso na saída, o arquivo é truncado ali e a sessão abre. Linha inválida em qualquer outro ponto continua recusando a subida, com o número da linha.
- **Entrega enviada sem resultado** (`sent` sem `delivery.result`, porque o processo morreu entre enviar e gravar): na retomada o simulador grava um `delivery.result` com `interrupted: true`. Conta como tentativa falha e agenda a próxima pela regra de sempre. O app pode ter recebido a primeira; a nova tentativa chega como repetição, que é o que um provedor faz.

O que é determinístico: tudo que o simulador decide. O que o app responde (status do webhook, ordem de chegada de respostas simultâneas) é entrada e está no diário.

### Dinheiro

Centavos inteiros em `amount`, de 1 a 99 999 999 99, moeda fixa `BRL`. Nenhuma conta com ponto flutuante.

### Estados da cobrança

| De | Para | Quando |
|---|---|---|
| (criação Pix) | `pending` | sempre |
| `pending` | `paid` | `/_sim/.../pay` |
| `pending` | `expired` | relógio passa de `expires_at` (padrão 30 min) |
| `pending` | `canceled` | `POST /v1/charges/:id/cancel` |
| (criação cartão) | `paid`, `declined` ou `in_review` | conforme o cartão de teste |
| `in_review` | `paid` ou `declined` | 10 min no relógio ou `/_sim/.../review` |
| `paid`, `partially_refunded` | `partially_refunded`, `refunded` | estorno; soma ≤ pago |
| `paid`, `partially_refunded` (cartão) | `disputed` | contestação aberta |
| `disputed` | estado anterior | `won` |
| `disputed` | `charged_back` | `lost` |

Finais: `declined`, `expired`, `canceled`, `refunded`, `charged_back`. `StateTable` é a única fonte: módulo nenhum muda `status` sem passar por ela. Cada recurso tem `version`, que sobe 1 a cada transição, para o app descartar aviso velho.

Cobrança de cartão nasce já com o resultado: `charge.created` e `charge.paid` (ou `charge.declined`, `charge.in_review`) saem com `version` 1. O app separa os dois pelo tipo e pelo `id` do evento, e descarta só versão **menor** que a que já tem.

Estorno: `succeeded` na hora. Contestação: `open`, `won`, `lost`; o valor é o saldo da cobrança quando ela abre. Só cartão pode ser contestado.

| Assinatura, de | Para | Quando |
|---|---|---|
| (criação) | `active` | sempre; a primeira cobrança sai na hora |
| `active`, `past_due` | `active` | cobrança paga: renovação ou recuperação (`subscription.renewed`; a primeira cobrança não emite) |
| `active`, `past_due` | `past_due` | cobrança recusada; `subscription.past_due` sai só na primeira falha |
| `active`, `past_due` | `canceled` | cancelada à mão, ou recusada pela terceira vez depois da falha inicial |

As novas tentativas saem 1, 3 e 5 dias depois da renovação recusada. O ciclo conta sempre do dia em que a assinatura nasceu: dia 31 vira 28 em fevereiro e volta a 31 em março. Uma cobrança em análise só decide a assinatura quando a análise fecha.

### Cartões de teste

| Token | Resultado |
|---|---|
| `tok_aprovado` | `paid` |
| `tok_recusado_saldo` | `declined`, `insufficient_funds` |
| `tok_recusado_expirado` | `declined`, `expired_card` |
| `tok_recusado_cvv` | `declined`, `invalid_cvv` |
| `tok_recusado_bloqueado` | `declined`, `card_blocked` |
| `tok_recusado_fraude` | `declined`, `suspected_fraud` |
| `tok_analise_aprova` | `in_review`, depois `paid` |
| `tok_analise_recusa` | `in_review`, depois `declined`, `review_rejected` |
| `tok_contestacao` | `paid`, contestação em 7 dias |
| `tok_renovacao_recusada` | aprova a primeira, recusa as renovações |

Cada token tem um número de 16 dígitos: `000000000000` + 3 dígitos do resultado + dígito de Luhn. `POST /v1/tokens` aceita só esses números e devolve um token novo que aponta para a linha da tabela. `GET /_sim/cards` lista a tabela.

### Copia e cola

Formato de TLV de pagamento por QR com CRC16-CCITT-FALSE no fim (valor de conferência: `123456789` → `29B1`). Campos: chave `simulacao@paydrill.invalid` (o domínio `.invalid` é reservado e não pode existir), recebedor `SIMULACAO SEM VALOR`, cidade `SIMULACAO`, valor e, no campo de referência (62-05), o identificador da cobrança **sem o sublinhado** (`ch_1k3f...` vai como `ch1k3f...`): no Pix estático esse campo só aceita letras e números, até 25 caracteres. O identificador cabe (2 letras, contador e 10 sorteados) e o teste confere o campo contra `^[A-Za-z0-9]{1,25}$`. O QR é SVG gerado no servidor em `GET /v1/charges/:id/qr.svg`, com "SIMULAÇÃO" escrito abaixo do código dentro do próprio SVG.

### Idempotência

Cabeçalho `Idempotency-Key` (até 255 caracteres) em todo `POST /v1`. Impressão digital = método + caminho + corpo canônico. Mesma chave e mesma impressão: devolve a resposta guardada com `Idempotent-Replayed: true`. Mesma chave e impressão diferente: `422 idempotency_key_reused`. Sem chave, não há deduplicação.

## API

Própria, sem imitar provedor. JSON, `Authorization: Bearer sk_sim_...`.

| Rota | O que faz |
|---|---|
| `POST /v1/charges` | `{method: "pix"\|"card", amount, reference, card_token?, expires_in?, metadata?}` |
| `GET /v1/charges/:id`, `GET /v1/charges?reference=` | consulta |
| `POST /v1/charges/:id/cancel` | cancela Pix pendente |
| `GET /v1/charges/:id/qr.svg` | QR (sem chave, para uso em `<img>`) |
| `POST /v1/tokens` | `{number}`, número de teste → token. Usa `pk_sim_...` e é a única rota com CORS |
| `POST /v1/refunds`, `GET /v1/refunds/:id`, `GET /v1/refunds?charge_id=` | `{charge_id, amount?}`; sem `amount` estorna o saldo |
| `POST /v1/subscriptions`, `GET /v1/subscriptions/:id`, `POST /v1/subscriptions/:id/cancel` | `{card_token, amount, interval: "day"\|"week"\|"month", reference}` |
| `GET /v1/disputes/:id`, `GET /v1/disputes?charge_id=` | consulta |
| `POST /v1/webhook_endpoints`, `GET`, `DELETE /v1/webhook_endpoints/:id` | `{url, events?}` → `{id, secret}` |
| `GET /v1/events?after=&limit=`, `GET /v1/events/:id` | para o app se reconciliar quando o aviso nunca chega; `after` é a `sequence` do último evento visto, `limit` vai até 1 000 (padrão 100) |

Cobrança:

```json
{"id":"ch_...","object":"charge","simulation":true,"method":"pix","amount":1990,"currency":"BRL",
 "reference":"pedido-123","status":"pending","version":1,"amount_refunded":0,"decline_reason":null,
 "pix":{"copy_paste":"0002...","qr_svg_url":"http://127.0.0.1:4490/v1/charges/ch_.../qr.svg","expires_at":"..."},
 "card":null,"subscription_id":null,"metadata":{},"created_at":"...","updated_at":"..."}
```

Erro: `{"error":{"code","message","param?","current_status?"},"simulation":true}` com `400` (pedido inválido), `401`, `404`, `409 invalid_state`, `422` (regra de negócio).

Controle, em `/_sim`, sem chave quando o servidor está em loopback. A guarda do prefixo (ver "Segurança") fica no `Server.ts` e roda antes de qualquer rota, de qualquer tarefa:

| Rota | O que faz |
|---|---|
| `GET /_sim/state` | semente, relógio, perfil, chaves, endpoints, hash, contagens |
| `POST /_sim/clock` | `{advance: "30s"\|"10m"\|"1d"\|"1mo"}`, `{set: iso}` ou `{mode}` |
| `PUT /_sim/profile` | `{name}` ou o objeto do perfil; campo que falta vale o do `ordenado`, campo desconhecido é recusado |
| `POST /_sim/charges/:id/pay`, `/review`, `/dispute`; `POST /_sim/disputes/:id/resolve` | o lado do pagador, do banco e do provedor. `review` leva `{outcome: "paid"\|"declined"}`; `resolve`, `{outcome: "won"\|"lost"}` |
| `GET /_sim/tape?after=&limit=`, `GET /_sim/stream?after=` | fita (até 5 000 linhas por vez, padrão 500). O SSE manda só linha nova, ou desde `after`; com `Last-Event-ID`, retoma dali. O id é `<fita>-<seq>`: depois de um reset ou de o simulador subir de novo, quem estava ouvindo recebe o evento `reset` e a fita inteira |
| `POST /_sim/deliveries/:id/resend` | reenvia na hora, mesmo com o relógio parado, o que está `ok`, `failed` ou `dropped`; o que ainda vai sair dá `409` |
| `GET /_sim/journal`, `POST /_sim/reset` | baixa o diário (`404` se a sessão não usa `--journal`); zera com a mesma semente (`{}`), com outra (`{seed: 7}`) ou com uma sorteada (`{seed: "new"}`) |
| `GET /_sim/cards` | tabela de cartões de teste |
| `POST /_sim/attack`, `GET /_sim/attack/:id` | começa (`{config, env?}`) e acompanha um ataque |

## Avisos

Eventos: `charge.created`, `charge.paid`, `charge.declined`, `charge.in_review`, `charge.expired`, `charge.canceled`, `charge.refunded`, `refund.succeeded`, `dispute.opened`, `dispute.won`, `dispute.lost`, `subscription.created`, `subscription.renewed`, `subscription.past_due`, `subscription.canceled`.

```
POST <url do endpoint>
Content-Type: application/json
X-paydrill-Event-Id: evt_...
X-paydrill-Delivery-Id: dlv_...
X-paydrill-Attempt: 1
X-paydrill-Timestamp: <segundos, relógio de parede no envio>
X-paydrill-Signature: v1=<hex de HMAC-SHA256(segredo, timestamp + "." + corpo)>
X-paydrill-Simulation: true

{"id":"evt_...","type":"charge.paid","sequence":12,"created_at":"...","simulation":true,"data":{"object":{...}}}
```

O horário do cabeçalho é o da parede e o `created_at` do corpo é o do relógio virtual. Motivo: a biblioteca confere a tolerância de 5 minutos como conferiria em produção, sem saber do relógio virtual. A comparação da assinatura usa tempo constante.

### Perfil de entrega

Um objeto só: `{duplicate, duplicate_chance, gap_ms, delay_ms: [mín, máx], delay_chance, reorder_window_ms, drop}`. Os nomes são dados prontos.

| Nome | Objeto | Efeito |
|---|---|---|
| `ordenado` | tudo zerado | uma entrega, na hora |
| `duplicado` | `duplicate: 2` | duas cópias no mesmo instante |
| `atrasado` | `delay_ms: [30000, 30000]` | sai 30 s depois |
| `fora-de-ordem` | `reorder_window_ms: 5000` | a primeira entrega abre uma janela de 5 s por endpoint; quando fecha, saem na ordem inversa |
| `nunca` | `drop: 1` | fica `dropped`, pode ser reenviada |
| `caos` | `duplicate: 2` em 25%, `delay_ms: [1000, 60000]` em 25%, `drop: 0.15`, janela de 5 s | sorteado pela semente |

Ordem de aplicação: descarta, duplica, atrasa, reordena. Tentativas: resposta fora de 2xx, conexão recusada ou 5 s sem resposta → +1 min, +5 min, +30 min do relógio virtual; 4 no total; depois `failed`. Da resposta do app ficam o status e os primeiros 500 bytes do corpo, como texto.

**Envio em série por endpoint.** O `DeliverySender` tem uma fila por endpoint e só manda a próxima entrega depois da resposta da anterior (ou dos 5 s de limite). Vale para todos os perfis. Saem juntas, em paralelo, só as cópias do mesmo evento com o mesmo horário (`duplicado`, `caos`) e o que o ataque solta com mais de uma cópia. Sem isso, `refund.succeeded` e `charge.refunded`, emitidos no mesmo instante, poderiam chegar trocados no `ordenado`, e a janela do `fora-de-ordem` poderia chegar em ordem. Custo aceito: um app lento atrasa as entregas seguintes do mesmo endpoint.

**Retenção para o ataque.** Com `delivery.hold` ligado, toda entrega fica `held`: as novas (sem o perfil), as que já estavam planejadas ou na fila e as novas tentativas. `delivery.release` solta as entregas retidas de um evento: a primeira com quantas cópias se pedir, de uma vez, e as que tinham falhado em série. Ao desligar, o que ficou retido sai em série, na ordem em que foi planejado.

**Endpoint apagado.** O que ainda não tinha saído vira `dropped`.

**Ordem de entrega (`delivery_order`).** Contador por endpoint que sobe quando o simulador começa a enviar uma entrega. O simulador não vê a hora em que o app recebeu, só o envio e a resposta; com o envio em série, a ordem de envio é a de chegada. Cópias paralelas recebem números seguidos, na ordem em que saíram. É decidida pelo simulador, então entra no hash. Entrega `dropped` ou ainda não enviada não tem `delivery_order`. A tela usa o mesmo termo: "entregue".

Linha da fita (`TapeLine`): `{seq, at, kind}` mais `event`, `delivery` (`id`, `event_id`, `attempt`, `due_at`, `state`: `planned`, `held`, `sent`, `ok`, `failed`, `dropped`; `anomalies`: `duplicate`, `delayed`, `reordered`, `dropped`, `retry`; `status`, `delivery_order`), `clock` ou `attack`.

## Modo ataque

O ataque roda dentro do simulador (a tela e o CLI chamam a mesma rota). Durante ele, as entregas ficam retidas (`held`) e é o ataque que solta cada uma: em série, esperando a resposta, ou várias cópias no mesmo instante.

### Configuração

`paydrill.attack.json` ou o formulário da tela:

```json
{"target":"http://127.0.0.1:4493",
 "checkout":{"method":"POST","path":"/checkout",
   "headers":{"Authorization":"Bearer {{env.LOJA_TOKEN}}"},
   "body":{"cart":"{{run}}","method":"card"}},
 "refund":{"method":"POST","path":"/orders/{{reference}}/refund",
   "headers":{"Authorization":"Bearer {{env.LOJA_TOKEN}}"},
   "body":{"amount":"{{partial}}","request_id":"{{run}}"}},
 "probe":{"path":"/paydrill/probe"},
 "rounds":30,"parallel":8,"settle_ms":250,"wait_ms":5000,
 "attacks":["aviso-duplicado","aviso-fora-de-ordem","cobranca-dupla","estorno-duplo"]}
```

| Marcador | Tipo | Valor |
|---|---|---|
| `{{run}}` | texto | identificador do pedido: o mesmo em todas as cópias de uma rodada, outro na rodada seguinte. Sai do fluxo de ataque da semente |
| `{{reference}}` | texto | a referência que o checkout da rodada devolveu |
| `{{partial}}` | inteiro | centavos, menor que o valor pago |
| `{{env.NOME}}` | texto | variável de ambiente; só em `headers` |

- Marcadores valem em `path`, `headers` e `body` de `checkout`, `refund` e `probe`.
- **Valor que é só um marcador mantém o tipo dele:** `"{{partial}}"` vira `500`, número, porque o contrato é centavo inteiro. Marcador no meio de um texto vira texto.
- **`headers`** aceita qualquer cabeçalho: `Authorization`, `Cookie`, `X-CSRF-TOKEN`, `Idempotency-Key: {{run}}`. É assim que o ataque passa pelo login do app e entrega a chave a quem deduplica por cabeçalho.
- **Credencial não vai no arquivo:** entra por `{{env.NOME}}`. O CLI resolve do próprio ambiente e manda os valores no campo `env` de `POST /_sim/attack`, separado da configuração; pela tela, vale o ambiente do processo do simulador. Variável que falta dá código 64. Os valores ficam só na memória durante o ataque: relatório, fita, diário e saída trazem só o nome do cabeçalho.
- O ataque manda os cabeçalhos configurados e mais nada: não faz login nem busca token sozinho (fora da v1).

### Contrato com o app

- **`checkout`** cria um pedido e uma cobrança no simulador e responde 2xx com JSON contendo `reference`, a mesma enviada na cobrança. Cópias com o mesmo `{{run}}` são o mesmo pedido. Se `{{run}}` não aparece no `checkout`, `cobranca-dupla` fica "não configurado": sem identificador, N pedidos são N compras legítimas.
- **`refund`** é opcional e estorna parte do pedido. Precisa levar `{{run}}`, no corpo ou num cabeçalho de idempotência: **cópias com o mesmo identificador são o mesmo estorno** e devem gerar um só; pedidos com identificadores diferentes são estornos diferentes, e o app pode aceitar vários parciais. Sem `refund`, ou sem `{{run}}` nele, `estorno-duplo` fica "não configurado".
- **`probe`**: `GET ?reference=R` → `{"credited": centavos, "refunded": centavos}`; referência desconhecida devolve zeros. Com `?hold=ms` (até 500) espera e responde `{"held": ms}`. O pedido vai assinado como um aviso: `X-paydrill-Timestamp` e `X-paydrill-Signature: v1=HMAC-SHA256(segredo do aviso, timestamp + "." + caminho com a query)`. As bibliotecas entregam a rota pronta e respondem `401` sem assinatura válida.

### Conferência antes de começar

Um pedido por vez. Nenhuma rajada sai antes de os quatro passos passarem; se um falha, o ataque para ali com código 2 e a mensagem do passo.

| Passo | O que faz | Se falhar (código 2) |
|---|---|---|
| 1. Sonda | um `GET` assinado com referência inexistente; espera `{"credited":0,"refunded":0}` | "sonda ausente ou fora do formato", com o status recebido |
| 2. Checkout único | **um** checkout; espera 2xx com `reference`, uma cobrança nova com essa referência neste simulador (até `wait_ms`) e sonda da referência em 0/0 | resposta fora de 2xx ou sem `reference`: "checkout falhou", com o status (401, 403 e 419 lembram de conferir `headers`). Sem cobrança nova e sonda em 0/0: **"o app não está usando o paydrill"**, com a dica de conferir a URL e a chave do provedor no ambiente do app e, se o simulador foi reiniciado com a mesma semente, de limpar o banco do app (pode ser um pedido antigo devolvido). Sonda fora de 0/0, com ou sem cobrança nova: **"o app guarda dados de uma sessão anterior com esta semente: limpe o banco ou use outra"** |
| 3. Aviso único | paga a cobrança do passo 2, solta os eventos dela em série, uma cópia de cada, e lê a sonda até creditado = pago | "o app não processou o aviso em `wait_ms`", com o status que o app deu ao aviso. Se foi 2xx, acrescenta: "se o simulador foi reiniciado com a mesma semente, o app já viu este evento: limpe o banco ou use outra" |
| 4. Paralelismo | `parallel` sondas com `hold=100` de uma vez; se levam perto de `parallel × 100` ms, o app atende um por vez | "o app atende um pedido por vez", com o comando para subir com vários processos (`PHP_CLI_SERVER_WORKERS=8 php -S ...`; em Laravel, o comando testado pela T5) |

O passo 2 garante que, apontado para outro provedor, o app recebe um pedido só. O passo 3 pega o caso que a sonda em 0/0 não pega: app com referências novas e eventos velhos. O tempo que o crédito levou no passo 3 vai para o relatório.

### Ataques

| Ataque | Passos, na ordem | O que espera |
|---|---|---|
| `aviso-duplicado` | checkout; paga; solta em série os eventos anteriores ao pagamento (`charge.created` e, se houver, `charge.in_review`); solta `charge.paid` em `parallel` cópias de uma vez | sonda: creditado = pago |
| `aviso-fora-de-ordem` | checkout; paga; estorna `{{partial}}` pelo lado do provedor; solta em série, uma cópia de cada: `charge.created`, `refund.succeeded`, `charge.refunded` e só então `charge.paid` | sonda: creditado − estornado = pago − estornado do simulador |
| `cobranca-dupla` | `parallel` checkouts com o mesmo `{{run}}` de uma vez; depois solta em série os eventos das cobranças criadas | 1 cobrança viva com a referência da rodada |
| `estorno-duplo` | checkout; paga; solta em série `charge.created` e `charge.paid` e espera o crédito; `parallel` pedidos de estorno com o mesmo `{{run}}` de uma vez; solta em série `refund.succeeded` e `charge.refunded` de cada estorno criado | 1 estorno criado na rodada; estornado da sonda = estornado do simulador |

Regras de todas as rodadas:

- **Todo evento da rodada é entregue antes da leitura final da sonda.** Nada fica retido. Um app que registra o estorno só por `refund.succeeded`, ou só por `charge.refunded`, recebe o evento dele.
- "Paga" leva a cobrança a `paid` pelo lado do pagador: `pay` se está `pending`, aprova a análise se está `in_review`, nada se já está `paid`. Em outro estado a rodada é inconclusiva.
- Entrega respondida fora de 2xx é reenviada uma vez, em série, depois que todos os eventos da rodada saíram. É a nova tentativa do provedor, sem esperar o relógio. Assim passa o app correto que recusa o aviso de estorno enquanto o pagamento não chegou.
- Cada rodada usa cobrança e referência novas.

### Leitura da sonda

O app pode responder `200` ao aviso e creditar depois, num job. Por isso a sonda nunca é lida uma vez só:

1. Depois de soltar os avisos, o ataque lê a sonda a cada 50 ms até o valor **chegar ao esperado e ficar parado por `settle_ms`** (padrão 250, teto 5 000).
2. Valor acima do esperado e parado por `settle_ms` é achado.
3. Se o valor não chega ao esperado em `wait_ms` (padrão 5 000, teto 30 000), a rodada é **inconclusiva** ("o app não processou o aviso"). Não vira duplicidade nem "nenhuma duplicidade".
4. No fim, `settle_ms` depois da última rodada, o ataque lê de novo **todas** as referências da execução, e o veredito sai dessa leitura. O crédito em dobro que caiu depois da rodada aparece aqui.

Em `cobranca-dupla` e `estorno-duplo` a contagem de cobranças e estornos no simulador assenta do mesmo jeito.

Limite, escrito em `docs/ataque.md`: crédito em dobro processado depois da leitura final não é visto. Quem usa fila com atraso maior que `settle_ms` aumenta o valor ou roda a fila em modo síncrono no teste.

### Veredito

A verdade vem do simulador (o que foi pago e estornado por referência); a versão do app vem da sonda. `AttackOracle` compara e devolve achados:

| Achado | Quando |
|---|---|
| `creditou_a_mais` | creditado da sonda acima do pago |
| `cobrou_a_mais` | mais de uma cobrança viva na rodada de `cobranca-dupla` |
| `estornou_a_mais` | mais de um estorno na rodada de `estorno-duplo`, ou estornado da sonda acima do simulador |
| `saldo_errado` | o app creditou o pagamento, respondeu 2xx a todos os avisos da rodada e o saldo (creditado − estornado) ficou parado num valor diferente do simulador até `wait_ms`. É o aviso de estorno perdido ou apagado pelo `charge.paid` atrasado |

Se nada foi creditado, não há achado: a rodada é inconclusiva.

| Código | Quando |
|---|---|
| 0 | conferência passou, todas as rodadas assentaram e não há achado |
| 1 | pelo menos um achado |
| 2 | inconclusivo: conferência falhou (sonda, checkout, app fora do simulador, dados de sessão anterior, aviso não processado, um pedido por vez) ou alguma rodada não assentou e não há achado |
| 64 | configuração inválida, variável de ambiente ausente ou alvo recusado |

O relatório traz, por ataque, rodadas, achados com referência e rodada, rodadas inconclusivas com o motivo, paralelismo e tempo de crédito medidos, a semente e o texto para repetir: "volte o banco do app ao início, suba o simulador com `--seed N` e rode `paydrill attack ...`". O texto nunca diz "seguro"; diz "nenhuma duplicidade em N rodadas".

Limites: `parallel` até 64 (o macOS recusa conexões acima de 128 na fila de escuta; medido), `rounds` até 200, `settle_ms` até 5 000, `wait_ms` até 30 000, um ataque por vez.

## Bibliotecas

Mesmos nomes nas duas, para a documentação servir às duas.

| TypeScript (`paydrill`) | PHP (`Paydrill\`) |
|---|---|
| `new PaydrillClient({baseUrl, apiKey})` com `charges`, `refunds`, `subscriptions`, `disputes`, `events`, `webhookEndpoints`, `tokens` | `new Client($baseUrl, $apiKey)` com os mesmos grupos, como métodos: `$client->charges()->create(...)` |
| `Webhook.verify({rawBody, headers, secret, toleranceSeconds?, now?})` → evento ou `SignatureError` | `Webhook::verify($rawBody, $headers, $secret, $tolerance, $now)` → `Event` ou `SignatureException` |
| `Probe.handler({secret, lookup})` e `Probe.respond({target, headers, secret}, lookup)`: respondem `401` sem assinatura válida | `Probe::respond($target, $headers, $secret, $lookup)` igual |
| `new SimControl(baseUrl)`: `advance`, `setProfile`, `pay`, `review`, `openDispute`, `resolveDispute`, `state`, `reset` | `SimControl` igual |
| `Simulator.start(opções)` em `paydrill/server` | não há: o teste PHP sobe o processo |
| | Laravel: `PaydrillServiceProvider` (descoberto), `config/paydrill.php` lendo `.env`, middleware `VerifyWebhook`, facade `Paydrill`; `Paydrill::probe($request, $lookup)` usa o segredo da configuração e responde `404` quando o ambiente é `production` |

O cliente PHP usa `ext-curl` direto, sem dependência, para servir fora do Laravel. Todo método de escrita aceita a chave de idempotência. Erro da API vira `ApiError` / `ApiException` com `code` (`errorCode` no PHP, onde `code` já é da exceção), `status`, `param` e `currentStatus`; sem resposta do simulador, `status` 0 e `connection_failed`.

Exemplos, com o mesmo contrato de ataque:

- `examples/loja-ts`: servidor `node:http`, estado em memória, variável `BUG` com `credito`, `cobranca`, `estorno`. O defeito de crédito é o clássico: confere se já viu o evento, busca a cobrança no simulador, e só então credita e marca. Com `CREDITO=adiado` a loja responde `200` ao aviso e credita 150 ms depois, numa fila em memória, como um job; combina com `BUG=credito`. O estorno recebe `{amount, request_id}`: o mesmo `request_id` é o mesmo estorno, e pedidos com `request_id` diferentes são parciais diferentes, aceitos até o saldo.
- `examples/loja-php`: PHP puro com PDO SQLite, servido por `php -S` com `PHP_CLI_SERVER_WORKERS=8`, variável `BUG=credito`. A correção é índice único no evento dentro da transação.
- As variações que só servem para testar o ataque (exige `Authorization`, escuta só `refund.succeeded`, recusa o aviso de estorno até o pagamento chegar, nunca credita, aponta para outro provedor, guarda estado entre sessões) ficam num app de teste configurável, `test/attack/VictimApp.ts`, e não nas lojas, que precisam continuar legíveis.

## Decisões

| Decisão | Alternativa | Motivo |
|---|---|---|
| Node e TypeScript | Go com binário único | Quem integra em Laravel já tem Node por causa do Vite; quem integra em Node ganha o simulador dentro do teste (`Simulator.start`); servidor, biblioteca e tela na mesma linguagem. Custa exigir Node de quem só usa PHP |
| Núcleo síncrono de uma thread com diário | Banco com transação e trava | A repetição exata e a idempotência saem da ordem única de aplicação, sem trava. Provado em protótipo. Teto: um núcleo de CPU, de sobra para um simulador |
| Estado em memória, diário em arquivo | SQLite | O diário já reconstrói a sessão e é a prova da repetição. Menos uma dependência |
| API própria | Imitar a de um provedor | Pedido do dono: não copiar marca nem documentação |
| Horário da assinatura pelo relógio de parede | Pelo relógio virtual | A conferência de tolerância do app fica igual à de produção; avançar o relógio não invalida aviso |
| Cartão de teste na faixa `000000` | Números de teste conhecidos do mercado | Nenhum emissor usa a faixa: não há como coincidir com cartão real. Custa não ter bandeira reconhecida por formulário de terceiros |
| Sonda no app para ver crédito | Só olhar o que o app pediu ao simulador | Crédito em dobro acontece no banco do app; de fora não se vê. A sonda é uma rota de leitura |
| Identificadores só da semente, semente sorteada por padrão | Sal de sessão nos identificadores | O dono pediu repetição exata por semente; com sal, duas subidas com `--seed 42` dariam fitas diferentes. Custa exigir o banco do app zerado para repetir; a conferência do ataque detecta quando não está |
| Conferência com um pedido por vez antes do ataque | Começar pelas rodadas | Pega app que não usa o simulador antes de qualquer rajada, estado velho do app e app que não credita. Sem ela esses casos viram acusação falsa ou "sem duplicidade" falso |
| Ler a sonda até assentar, e de novo no fim | Ler logo depois das respostas | Em Laravel o comum é responder `200` e creditar num job; a leitura imediata vê só o primeiro job |
| Sonda assinada com o segredo do aviso | Rota aberta | Esquecida em produção, a rota aberta mostraria valores por referência e seguraria processos com `hold` |
| `delivery_order` é a ordem de envio | Ordem de resposta | O simulador decide a ordem de envio (entra no hash); a de resposta entre cópias paralelas é do app |
| Medir paralelismo com `hold` | Confiar no resultado | Um servidor de um processo passa em qualquer ataque de corrida. Medido: `php -S` com 1 processo deu 0 achado em 30 rodadas no mesmo código que falha com 4 |
| Tela em JavaScript puro, sem build | Framework | Menos de dez componentes; servida pelo próprio simulador; nada para instalar |
| Um tema só | Claro e escuro | A máquina é preta e a fita é branca: os dois já estão na tela |
| `composer.json` e `package.json` na raiz | Dois repositórios | Composer e npm instalam pelo Git sem publicar; um histórico só |
| Vídeo em WebM e MP4 | Só MP4 | O Playwright grava WebM; o `ffmpeg` da máquina converte. Se faltar, fica o WebM |

## Segurança

- O servidor escuta em `127.0.0.1`. Com `--host` fora de loopback, imprime aviso e `/_sim` passa a exigir a chave.
- Alvo local: endpoint de webhook e alvo de ataque precisam resolver para `127.0.0.0/8` ou `::1` (conferido no endereço resolvido, com `net.BlockList`), ou estar em `--allow-host`. Sem seguir redirecionamento. Isso impede usar o simulador para alcançar ou atacar terceiros.
- Página de fora não comanda o simulador: `Host` precisa ser o do servidor (contra troca de DNS); toda escrita em `/_sim` recusa `Origin` diferente (`403`) e exige `Content-Type: application/json` (`415`); CORS só em `POST /v1/tokens`. A guarda fica num lugar só, no `Server.ts`, antes do roteamento, e vale para o prefixo inteiro: `/_sim/charges/:id/pay`, `/_sim/attack` e qualquer rota que outra tarefa acrescente. Um teste percorre a tabela de rotas do servidor e exige a recusa em cada escrita. Sem isso, uma página aberta no navegador mandaria `POST` `text/plain` para `/_sim/attack` e dispararia rajadas contra um serviço local.
- Credenciais do app no ataque: valores de `headers` entram por `{{env.NOME}}` e vivem só na memória durante o ataque. Relatório, fita, diário e saída do processo trazem só os nomes dos cabeçalhos.
- Sonda: o pedido do ataque vai assinado com o segredo do aviso; as bibliotecas respondem `401` sem assinatura válida ou com horário de mais de 5 minutos, e a integração Laravel responde `404` em `production`. `hold` continua limitado a 500 ms.
- Cartão: número fora da tabela é recusado antes de qualquer registro; diário e fita guardam só o token.
- Tela: conteúdo vindo do app entra por `textContent`; cabeçalho `Content-Security-Policy: default-src 'self'; img-src 'self' data:`; arquivos estáticos servidos de uma lista fixa montada na subida.
- Limites: corpo de até 64 KB, 5 s por entrega, 64 pedidos simultâneos por ataque, fita em memória até 50 000 linhas (as mais velhas saem; o diário guarda tudo).
- Chaves e segredos são derivados da semente e trazem `_sim_`: não são segredo e não servem em lugar nenhum. O README diz isso.
- Dinheiro de verdade: não existe caminho no código para banco, adquirente ou rede de pagamento.

## Falhas

| Falha | Comportamento |
|---|---|
| App fora do ar ou lento | tentativa falha, novas tentativas pelo relógio, `failed` no fim; a fita mostra o motivo |
| Porta ocupada | erro claro e saída 1; `--port 4490-4499` pega a primeira livre e a informa na primeira linha |
| Simulador reiniciado | sem `--journal`, o estado some (dito no README); com ele, reproduz e continua |
| Diário de outra versão, ou com linha inválida no meio | recusa subir e aponta a linha |
| Diário com a última linha cortada | descarta a linha com aviso, trunca e abre |
| Processo morto com entrega enviada e sem resultado | na retomada vira tentativa falha (`interrupted`) e a próxima é agendada |
| Simulador reiniciado com a mesma `--seed` e app com o banco antigo | identificadores se repetem; o app correto ignora avisos "já vistos". O ataque acusa na conferência (código 2); fora do ataque, o README manda zerar o banco do app ou subir sem `--seed` |
| Tela perde o SSE | faixa "sem conexão", controles travados, reconecta com `Last-Event-ID` |
| Ataque com app que cai no meio | rodada marcada como falha, relatório parcial, resultado inconclusivo |
| Ataque com app que credita em fila | a sonda é lida até assentar; crédito que não chega em `wait_ms` dá inconclusivo, não duplicidade |
| `php -S` com vários processos morto pelo pai | os filhos ficam órfãos (visto no protótipo). Os scripts dos exemplos e dos testes matam os filhos antes do pai e conferem a porta |

## Direção visual

Pedido do dono: fita de máquina de cartão com os avisos caindo em ordem errada; branco térmico, preto e azul-ciano.

- **A máquina e a fita.** O fundo é o corpo preto da máquina. A fita branca sai de uma fenda no topo; cada evento é um trecho impresso, com picote entre trechos, e o mais novo empurra os outros para baixo.
- **A ideia que só serve aqui: o trilho da ordem.** Na margem esquerda da fita correm duas colunas de números, "emitido" (`sequence`) e "entregue" (`delivery_order`). Uma linha azul-ciano liga cada evento à posição em que foi entregue ao app. Em ordem, as linhas são paralelas; fora de ordem, elas se cruzam; duplicado, a linha se bifurca; nunca enviado, a linha termina num corte. A pessoa vê o problema antes de ler.
- **Carimbo.** O que deu errado na entrega é carimbado em azul-ciano por cima da impressão preta: `DUPLICADO ×2`, `ATRASADO 30 s`, `FORA DE ORDEM`, `NÃO ENVIADO`, `NOVA TENTATIVA 2/4`. Veredito do ataque em bloco invertido (branco sobre preto), como destaque de impressora térmica. Não há vermelho: a informação está no texto e na forma.
- **Duas leituras da mesma fita:** "Emitidos" (ordem de `sequence`) e "Entregues" (ordem de `delivery_order`, com as cópias).
- **Controles** no corpo da máquina, à direita: relógio em dígitos grandes com teclas `+1 min`, `+1 h`, `+1 dia`, `+1 mês` e congelar; perfil de entrega; nova cobrança; ataque. Em 375 px a fita ocupa a largura e os controles viram a aba "Controles".
- **Segunda via:** abrir uma cobrança desenrola o recibo dela, com QR, copia e cola, linha do tempo e ações (pagar, estornar, contestar, resolver).
- **Faixa fixa** no topo: `SIMULAÇÃO · nenhum dinheiro de verdade · semente 42 · 127.0.0.1:4490`.
- **Estados:** vazio é a página de autoteste da impressora, com o comando para criar a primeira cobrança; carregando é a fita avançando em branco; erro é a tarja "sem conexão com o simulador"; muitos dados mantém as 500 linhas mais novas e um botão para as anteriores; texto longo quebra dentro da largura da fita.
- **Movimento com função:** a fita avança em passos (`steps`), como papel saindo; o carimbo bate uma vez; a linha do trilho é desenhada do emitido ao recebido. Com `prefers-reduced-motion` nada anima e tudo aparece no lugar.
- **Tipografia:** Departure Mono (OFL-1.1) na fita, nos números e nos títulos, em múltiplos do desenho de 11 px para o pixel ficar inteiro. Fonte do sistema nos rótulos dos controles.
- **Ícones:** Lucide, um conjunto só.

### Tokens

| Token | Valor | Uso | Contraste |
|---|---|---|---|
| `--paper` | `#F3F4F1` | fita | |
| `--paper-shade` | `#E6E8E3` | trecho selecionado, picote | |
| `--ink` | `#141414` | impressão | 16,7:1 sobre `--paper` |
| `--ink-faded` | `#5C605E` | impressão secundária | 5,8:1 sobre `--paper`; 5,2:1 sobre `--paper-shade` |
| `--stamp` | `#00708F` | carimbo e trilho sobre a fita | 5,1:1 sobre `--paper` |
| `--stamp-deep` | `#00647F` | carimbo sobre trecho selecionado | 5,4:1 sobre `--paper-shade` |
| `--perf` | `#C9CCC8` | picote, só decorativo | |
| `--machine` | `#0C0E0F` | fundo | |
| `--panel` | `#171A1C` | painel de controles | |
| `--panel-line` | `#6A7478` | borda de campo e de tecla | acima de 3:1 sobre `--panel` |
| `--on-machine` | `#E8EBEA` | texto no painel | 14,6:1 sobre `--panel` |
| `--on-machine-muted` | `#98A2A5` | rótulo | 6,7:1 sobre `--panel` |
| `--signal` | `#3CCBEB` | ação principal, foco e relógio no painel | 9,1:1 sobre `--panel` |

```
--font-print: "Departure Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
--font-ui: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
--print-1: 16.5px;  --print-2: 22px;  --print-3: 33px;  --title-1: 44px;  --title-2: 66px;  --title-3: 88px;
--space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px; --space-5: 24px; --space-6: 32px; --space-7: 48px;
--tape-width: 46ch;  --radius-key: 6px;  --radius-paper: 0;
--feed: 160ms steps(4, end);  --stamp-hit: 120ms ease-out;  --rail-draw: 240ms linear;
--focus-machine: 2px solid var(--signal);  --focus-paper: 2px solid var(--stamp);
```

Um teste calcula o contraste de cada par da tabela a partir do `tokens.css`.
