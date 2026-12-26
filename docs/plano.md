# paydrill: plano

**Objetivo:** um provedor de pagamentos de mentira, local, com Pix, cartão de teste, estorno, contestação e assinatura, que entrega o aviso duplicado, atrasado, fora de ordem ou nunca, e um modo ataque que mostra se o app cobrou, creditou ou estornou duas vezes.

**Arquitetura:** núcleo determinístico em TypeScript (comando → estado → fita), com rede, relógio e disco nas bordas; tela estática servida pelo próprio simulador; biblioteca TypeScript no mesmo pacote e biblioteca PHP/Laravel em `php/`. Contratos, estados, tokens e segurança em `docs/arquitetura.md`; critérios em `docs/objetivo.md`. Quem executa lê os dois.

**Revisão de 23/12/2026:** o plano foi reprovado com 14 pontos (4 bloqueavam, todos no modo ataque). Os 14 procedem e estão corrigidos aqui, em `docs/arquitetura.md` e em `docs/objetivo.md`; o que foi ajustado em relação à correção sugerida está em `docs/decisoes.md`.

**Stack:** Node 24, TypeScript 7.1.2, `qrcode-generator` 2.0.4, `@playwright/test` 1.66.1, `@axe-core/playwright` 4.14.1, `jsqr` 1.4.0, PHP 8.4, Laravel 13 via `orchestra/testbench` 11.5.1, PHPUnit 12.5.50, Departure Mono (OFL), Lucide (ISC).

## Regras para todas as tarefas

### Máquina dividida

```sh
VEZ="python3 $HOME/projects/programa/bin/vez"
export PAYDRILL_PORTS=4490-4499
```

- `npm ci`, `composer install`, compilação e suíte rodam como `$VEZ pesado 3 sh -c '<comandos>'`.
- Playwright, mesmo sem janela, roda como `$VEZ tela 1 <comando>`, sempre com `channel: 'chrome'` e nunca com `--headed`.
- `vez` não serve para servidor. Simulador e lojas de exemplo são subidos pelo teste ou pelo script, que encerra pelo PID em `finally` ou `trap`. No fim de cada prova: `lsof -nP -iTCP:4490-4499 -sTCP:LISTEN` não mostra processo seu, e `python3 $HOME/projects/programa/bin/faxina` não lista nada seu.
- Portas: só de 4490 a 4499, em `127.0.0.1`. O teste pede porta a `test/support/Ports.ts`, que lê `PAYDRILL_PORTS`, tenta cada uma e espera quando todas estão ocupadas; o CLI aceita `--port 4490-4499`. Sem a variável (CI, outra pessoa) usa porta 0. `node --test` sempre com `--test-concurrency=4`.
- Teste e script sobem o simulador com `node src/cli.ts` (o Node roda TypeScript direto). `bin/paydrill.js` usa `dist/` e só entra nas provas de pacote.
- `php -S` com `PHP_CLI_SERVER_WORKERS` deixa filhos órfãos se só o pai morre: mate os filhos (`pkill -P <pid>`) antes do pai e confira a porta.
- Temporários só em pasta criada com `mktemp -d /private/tmp/paydrill-XXXXXX`. Apagar só pelo caminho escrito por extenso ou, dentro de script, pela variável que saiu de `mktemp -d` no mesmo script. Sem `sudo`, sem instalar programa no sistema.

### Git e arquivos

- Uma branch, `main`, criada pela T1 junto com o primeiro commit, que inclui `docs/`. Nada de `checkout`, `switch`, `stash`, `rebase`, `reset` ou `push`.
- Commit pequeno só com os arquivos da tarefa: `git add -- <arquivos> && git commit -m "tipo: descrição" -- <arquivos>`. Uma linha, sem coautor.
- Cada arquivo tem uma tarefa dona (lista em cada tarefa). `package.json` e `package-lock.json` são da T1 e depois só da T8; quem precisar de mudança anota em `docs/provas/T<n>.md`.
- Com duas tarefas rodando, `npm run check` pode falhar por arquivo da outra: espere e rode de novo, não conserte arquivo alheio. Os testes não dependem da checagem.
- Cada tarefa registra a prova em `docs/provas/T<n>.md`: comando, resumo da saída, data. Só a T9 escreve `docs/validacao.md`. Decisão fora do plano vai para `docs/decisoes.md`.
- Nenhum arquivo, saída gravada ou mensagem de commit com caminho da máquina do dono, nome do dono, segredo ou nome de provedor real.

### Código

- Código e nomes em inglês; tela, mensagens, comentários e documentos em português do Brasil.
- TypeScript e JavaScript da tela em classes, uma por arquivo, sem função solta. Só sintaxe que o Node apaga (sem `enum`, sem `namespace`, sem propriedade no construtor) e import com `.ts`.
- PHP com `declare(strict_types=1)`, classes `final`, retorno cedo, sem abreviação.
- Teste primeiro. Skills: `ponytail`, `clean-code`, `clean-architecture`, `style-edsu`, `system-design`; PHP usa `laravel-best-practices`; tela usa `front-end-design-system` e `design-motion-principles`.
- Nada em `src/core/` importa `node:http`, `node:fs`, `fetch` ou `Date.now`.

## Onde olhar na revisão

1. `await` entre conferir e gravar dentro de `Kernel.apply` ou de uma rota (quebra idempotência e repetição).
2. Dinheiro com ponto flutuante; estorno parcial repetido até passar do pago; estorno durante contestação.
3. Timer que dispara fora da ordem do horário, ou antes do comando que chegou depois dele.
4. Número de cartão fora da tabela aparecendo em log, fita, diário ou mensagem de erro.
5. Endpoint ou alvo que resolve para fora de loopback, redirecionamento seguido, `Host` trocado, e qualquer escrita em `/_sim` (inclusive `/_sim/attack`) que aceite `Origin` de outra página ou corpo que não seja JSON. A guarda fica só no `Server.ts`.
6. Assinatura comparada sem tempo constante; tolerância conferida contra o relógio virtual.
7. Ataque dizendo "sem duplicidade" para app de um processo, sem sonda, com checkout falhando ou com crédito em fila ainda não processado; ataque acusando app correto (vários estornos parciais, estorno por `refund.succeeded`, banco de sessão anterior); rajada saindo antes de a conferência passar.
8. Processo deixado vivo depois de teste que falha.
9. Texto vindo do app inserido como HTML na tela.
10. Página ou tela que parece documento: sem a fita na primeira dobra, sem o trilho da ordem.
11. Valor de cabeçalho do ataque (token, cookie) em relatório, fita, diário ou saída; sonda respondendo sem assinatura.
12. Duas entregas do mesmo endpoint no ar ao mesmo tempo sem serem cópias do mesmo evento.

## Ordem

```
T1 ─┬─ T2 ─┬─ T4 ─┬─ T6 ─┐
    └─ T3 ─┼─ T5 ─┘      ├─ T8 ─ T9
           └──── T7 ─────┘
```

No máximo duas ao mesmo tempo. Pares possíveis: T2 com T3; T4 com T5; T7 com T4, T5 ou T6. T1, T8 e T9 rodam sozinhas.

## Tarefas

### T1. Fio de ponta a ponta: núcleo determinístico, Pix, aviso assinado e repetição

- **Papel:** staff · **Modelo:** opus · **Effort:** xhigh · **Depende:** nada
- **Arquivos:** `.gitignore` (`node_modules/`, `dist/`, `vendor/`, `test-results/`); `package.json` e `package-lock.json` com todas as dependências da stack em versão exata, `bin`, `exports` (`.` e `./server`), `files` (com `dist/`) e os scripts `check`, `build`, `test`, `e2e` e `prepare` (roda o `build`: é o que faz a instalação pelo Git trazer `dist/`, que está no `.gitignore`); `tsconfig.json`, `tsconfig.build.json`; `bin/paydrill.js`; `src/contract.ts`; `src/simulator.ts`; `src/cli.ts`; `src/cli/{ServeCommand,ReplayCommand}.ts`; `src/core/{Kernel,Journal,SeededRandom,StateTable,Charges,BrCode,Idempotency}.ts`; `src/delivery/{DeliveryPlanner,DeliverySender,Signature,LocalTarget}.ts`; `src/http/{Server,ApiRoutes,EndpointRoutes,SimActionRoutes,ControlRoutes}.ts`; `src/client/{Webhook,index}.ts`; só com a declaração, para as outras tarefas preencherem: `src/core/{TestCards,Refunds,Disputes,Subscriptions}.ts`, `src/cli/{AttackCommand,CardsCommand}.ts`, `src/http/AttackRoutes.ts` (responde 501), `src/client/{PaydrillClient,SimControl,Probe}.ts`, `src/attack/{AttackConfig,AttackPlan,AttackRunner,AttackOracle}.ts`; `test/support/{Ports,Receiver}.ts`; `test/core/{kernel,journal}.test.ts`; `test/http/guard.test.ts`; `test/fio.test.ts`; `fixtures/signature-vectors.json`; `scripts/fio.mjs`; `docs/provas/T1.md`.
- **Produz:**
  - Repositório com `git init -b main` e o primeiro commit com `docs/`.
  - `contract.ts` com todos os tipos de `docs/arquitetura.md` já na forma final (recursos, 15 eventos, erros, `TapeLine`, perfil, relatório de ataque).
  - `Kernel` completo: relógio `auto` e `manual`, três fluxos de sorteio, timers, diário com ponto de conferência a cada 100 comandos, reprodução, retomada a partir de diário existente, hash, caixa de saída.
  - Gancho para as outras tarefas não editarem o núcleo: `Kernel.register(módulo)` aceita módulo de fora de `src/core/`; `simulator.ts` já registra o módulo de entrega e o de ataque; `contract.ts` já traz os comandos `delivery.result`, `delivery.hold`, `delivery.release` e `attack.note`. A T3 e a T6 só preenchem o módulo delas.
  - Diário que sobrevive à queda: última linha cortada é descartada com aviso e o arquivo truncado; linha inválida no meio recusa a subida com o número da linha; entrega `sent` sem resultado vira `delivery.result` com `interrupted: true` na retomada e a próxima tentativa é agendada.
  - Todas as opções de subida de `docs/arquitetura.md` ("Subida") lidas, validadas e guardadas em `SimulatorOptions`, no CLI e em `Simulator.start`: `--port`, `--seed` (sorteada quando ausente), `--journal`, `--webhook`, `--profile`, `--clock`, `--start`, `--host`, `--allow-host`. O comportamento de perfil, relógio manual e alvo permitido é da T3, que só lê `SimulatorOptions`.
  - Fatia Pix: criar com chave de idempotência, copia e cola com CRC, QR em SVG, pagar por `/_sim/charges/:id/pay`, vencer pelo relógio.
  - Entrega `ordenado` com assinatura e fila em série por endpoint (a próxima só sai depois da resposta da anterior), com `delivery_order`; `Webhook.verify`; registro de endpoint por `--webhook` e por `POST /v1/webhook_endpoints`.
  - `Server` com chave, conferência de `Host`, limite de 64 KB, arquivos de `ui/` por lista fixa, `--port` com faixa e primeira linha da saída em JSON. A guarda de `/_sim` fica aqui, antes do roteamento, para o prefixo inteiro: `Origin` de outra página dá `403`, escrita sem `Content-Type: application/json` dá `415`, e com `--host` fora de loopback a chave é exigida. A tabela de rotas é declarada (`Server.routes()`), já com as rotas que as outras tarefas preenchem (respondem `501`).
  - CLI `serve` e `replay`.
- **Resultado:** criar um Pix pela API, pagar, receber o aviso assinado num receptor, conferir a assinatura e reproduzir o diário com o mesmo hash. Critérios 1, 17, base do 2, 6, 12, 14 e 15.
- **Prova:** `$VEZ pesado 3 sh -c 'npm ci && npm run check && npm test && npm run build' && node scripts/fio.mjs && [ "$(git log --oneline | wc -l)" -ge 1 ]`
  - `test/core/kernel.test.ts`: `same_seed_same_journal_same_hash`, `different_seed_different_hash`, `timers_fire_in_due_order_before_later_command`, `manual_clock_never_moves_alone`, `clock_never_goes_back`, `replay_points_first_diverging_checkpoint`, `restart_with_journal_restores_and_continues`, `module_outside_core_registers_command_and_timer`, `core_imports_no_io` (lê os arquivos de `src/core/` e recusa `node:http`, `node:fs`, `fetch`, `Date.now`).
  - `test/core/journal.test.ts`: `truncated_last_line_is_dropped_with_warning`, `corrupt_middle_line_refuses_with_line_number`, `sent_without_result_becomes_failed_attempt_on_resume`.
  - `test/http/guard.test.ts`: `every_sim_write_refuses_foreign_origin_and_non_json` (percorre `Server.routes()` e faz o pedido em cada escrita de `/_sim`, inclusive `/_sim/attack` e `/_sim/charges/:id/pay`; nenhuma pode chegar à rota), `same_origin_json_passes`, `non_loopback_host_requires_key_on_sim`. Como percorre a tabela, cobre sozinho as rotas que as outras tarefas preencherem.
  - `test/fio.test.ts`: `simultaneous_120_requests_40_keys_make_40_charges_and_replay_matches`, `pix_paid_delivers_signed_webhook_that_verifies`, `tampered_body_or_old_timestamp_is_rejected`, `host_header_from_elsewhere_is_refused`, `no_seed_draws_and_prints_one`, `every_start_option_reaches_simulator_options`, `second_delivery_waits_first_response` (receptor segura a primeira resposta por 300 ms; a segunda entrega só chega depois).
  - `scripts/fio.mjs`: sobe `bin/paydrill.js --port 4490-4499 --seed 42 --journal <tmp>` como processo, um receptor, faz o fluxo por HTTP, roda `replay`, encerra tudo em `finally` e imprime `FIO OK`.

### T2. Domínio: cartão de teste, análise, estorno, contestação e assinatura

- **Papel:** dev-back · **Modelo:** opus · **Effort:** high · **Depende:** T1
- **Arquivos:** `src/core/{Charges,TestCards,Refunds,Disputes,Subscriptions,StateTable,Idempotency,BrCode}.ts`; `src/http/{ApiRoutes,SimActionRoutes}.ts`; `src/cli/CardsCommand.ts`; `test/core/{charges,refunds,disputes,subscriptions,brcode,properties}.test.ts`; `test/api/{cards,idempotency,errors}.test.ts`; `fixtures/brcode-vectors.json`; `docs/provas/T2.md`. Não cria conferência de `Origin` nas rotas: a guarda é do `Server.ts`.
- **Consome:** `Kernel`, `contract.ts` e a fatia Pix da T1. Não edita `Kernel.ts`, `src/delivery/` nem `ControlRoutes.ts`.
- **Produz:** todas as rotas `/v1` de cobrança, token, estorno, assinatura e contestação; `/_sim/charges/:id/{pay,review,dispute}`, `/_sim/disputes/:id/resolve`, `/_sim/cards`; a tabela de estados como única porta de mudança de `status`; `version` por recurso; os 15 eventos emitidos.
- **Resultado:** critérios 4, 6 a 13.
- **Prova:** `$VEZ pesado 3 sh -c 'npm run check && node --test --test-concurrency=4 "test/core/**/*.test.ts" "test/api/**/*.test.ts" "test/http/**/*.test.ts"'` (o `guard.test.ts` passa a cobrir as rotas `/_sim` desta tarefa)
  - `properties.test.ts`: `random_commands_never_leave_state_table` (200 sementes × 300 comandos), `refunds_never_exceed_paid`, `no_event_for_missing_resource`, `replay_of_random_run_matches`.
  - `charges.test.ts`: `each_decline_reason_matches_card_table`, `review_approves_after_10_minutes`, `pix_expires_and_refuses_late_payment`, `invalid_transition_returns_409_with_current_status`.
  - `refunds.test.ts`: `partial_then_total`, `exceeding_balance_is_422`, `refund_blocked_while_disputed`, `amount_is_integer_cents`.
  - `disputes.test.ts`: `opens_after_7_days`, `won_restores_previous_status`, `lost_becomes_charged_back`.
  - `subscriptions.test.ts`: `three_months_make_three_renewals`, `declined_renewal_retries_1_3_5_days_then_cancels`, `month_end_is_clamped`, `cancel_stops_cycles`.
  - `brcode.test.ts`: `crc_check_value_29B1`, `fields_carry_amount_and_reference`, `reference_field_is_alphanumeric_up_to_25` (campo 62-05 contra `^[A-Za-z0-9]{1,25}$`, igual ao identificador sem o sublinhado, em 1 000 cobranças), `qr_read_back_by_jsqr_equals_copy_paste`, `key_is_invalid_domain`.
  - `cards.test.ts`: `every_test_number_starts_with_000000_and_passes_luhn`, `rejects_and_forgets_unknown_number` (o número não aparece em saída, fita nem diário).
  - `idempotency.test.ts`: `same_key_same_body_replays`, `fifty_simultaneous_same_key_make_one_charge`, `same_key_other_body_is_422`.

### T3. Entrega por escolha, novas tentativas, controle e fita ao vivo

- **Papel:** dev-back · **Modelo:** sonnet · **Effort:** high · **Depende:** T1
- **Arquivos:** `src/delivery/{DeliveryPlanner,DeliverySender,LocalTarget}.ts`; `src/http/{EndpointRoutes,ControlRoutes}.ts`; `test/delivery/{profiles,order,retries,target,hold}.test.ts`; `test/control/{clock,stream,reset}.test.ts`; `docs/provas/T3.md`.
- **Consome:** `Kernel.register`, os comandos `delivery.*` já declarados em `contract.ts`, `SimulatorOptions`, a guarda de `/_sim` do `Server.ts`, `Signature` e o receptor de teste da T1. Não edita `Kernel.ts`, `src/core/`, `simulator.ts`, `Server.ts`, `ServeCommand.ts` nem `ApiRoutes.ts`: o módulo de entrega já está registrado e as opções já chegam lidas. Se faltar gancho, anota em `docs/provas/T3.md` e para; não edita arquivo alheio.
- **Produz:** os seis perfis como dados sobre um planejador só; novas tentativas pelo relógio; `LocalTarget` (loopback ou `--allow-host`, sem redirecionamento); `/v1/webhook_endpoints`, `/v1/events`; `/_sim/state`, `/clock`, `/profile`, `/tape`, `/stream` (SSE com `Last-Event-ID`), `/deliveries/:id/resend`, `/journal`, `/reset`; fila em série por endpoint para todos os perfis, com cópias do mesmo evento saindo em paralelo, e `delivery_order` pela ordem de envio; retenção e soltura de entregas para o ataque (`delivery.hold` e `delivery.release`: uma cópia em série, esperando a resposta, ou N cópias de uma vez); o comportamento das opções `--profile`, `--clock`, `--start` e `--allow-host`.
- **Resultado:** critérios 2, 15, 16 e a parte de rede do 3.
- **Prova:** `$VEZ pesado 3 sh -c 'npm run check && node --test --test-concurrency=4 "test/delivery/**/*.test.ts" "test/control/**/*.test.ts" "test/http/**/*.test.ts"'`
  - `profiles.test.ts`: `ordered_one_delivery_in_sequence`, `duplicate_same_event_id_two_delivery_ids`, `delayed_arrives_only_after_30s_advance`, `reorder_window_delivers_reversed`, `never_marks_dropped_and_resend_delivers`, `chaos_same_seed_same_plan`.
  - `retries.test.ts`: `non_2xx_retries_at_1_5_30_minutes_then_fails`, `timeout_counts_as_failure`, `response_body_kept_to_500_bytes_as_text`.
  - `target.test.ts`: `remote_endpoint_is_422`, `allow_host_lets_it_through`, `redirect_is_not_followed`, `hostname_resolving_to_remote_is_refused`.
  - `order.test.ts` (eventos emitidos no mesmo comando por um módulo de teste registrado no núcleo; receptor que atrasa a primeira resposta): `same_instant_events_arrive_in_sequence_order`, `reorder_window_arrives_reversed_with_slow_receiver`, `duplicate_copies_leave_in_parallel`, `delivery_order_is_send_order_and_dropped_has_none`.
  - `hold.test.ts`: `held_deliveries_wait`, `release_one_copy_waits_response`, `release_sends_n_copies_at_once`.
  - `clock.test.ts`: `advance_one_day_fires_in_due_order`, `set_backwards_is_422`, `mode_switch_keeps_time`.
  - `stream.test.ts`: `line_reaches_sse_under_one_second`, `last_event_id_resumes`. A recusa de `Origin` é do `test/http/guard.test.ts`, que entra na prova para cobrir as rotas desta tarefa.

### T4. Biblioteca TypeScript e loja de exemplo em Node

- **Papel:** dev-back · **Modelo:** sonnet · **Effort:** high · **Depende:** T2, T3
- **Arquivos:** `src/client/**` (`PaydrillClient`, um arquivo por grupo de recurso, `SimControl`, `Probe`, `ApiError`, `index.ts`); `test/client/*.test.ts`; `examples/loja-ts/{main.ts,Store.ts,prova.mjs,paydrill.attack.json,README.md}`; `scripts/prova-pacote.mjs`; `docs/integracao/node.md`; `docs/provas/T4.md`.
- **Produz:** a coluna TypeScript da tabela "Bibliotecas" da arquitetura, com a sonda assinada (`401` sem assinatura válida); loja com `/checkout`, `/orders/:reference/refund`, `/webhooks/paydrill`, `/paydrill/probe` e a variável `BUG` (`credito`, `cobranca`, `estorno`), cada defeito com a correção ao lado; a loja importa de `paydrill`, como um usuário faria. O estorno da loja recebe `{amount, request_id}`: mesmo `request_id`, mesmo estorno; `request_id` diferentes, parciais diferentes até o saldo; `BUG=estorno` ignora o `request_id`. `CREDITO=adiado` responde `200` ao aviso e credita 150 ms depois numa fila em memória, com e sem `BUG=credito`. O `paydrill.attack.json` da loja usa `request_id: "{{run}}"` e `settle_ms`.
- **Resultado:** critério 21, a metade TypeScript do 14 e a loja que a T6 ataca.
- **Prova:** `$VEZ pesado 3 sh -c 'npm run check && npm run build && node --test --test-concurrency=4 "test/client/**/*.test.ts" && node scripts/prova-pacote.mjs && node examples/loja-ts/prova.mjs'`
  - `test/client/`: `client_covers_every_v1_route`, `write_methods_send_idempotency_key`, `api_error_carries_code_and_current_status`, `signature_vectors_pass`, `probe_hold_waits_and_caps_at_500ms`, `probe_refuses_unsigned_tampered_or_stale_with_401`, `probe_unknown_reference_is_zero`, `simulator_start_in_process_with_manual_clock`.
  - `scripts/prova-pacote.mjs`: `npm pack`, instala o pacote num projeto vazio em pasta de `mktemp`, compila um exemplo com `tsc`, e roda; depois instala por `git+file://` de um clone do repositório local em outra pasta de `mktemp` (o caminho de quem instala pelo GitHub: o `prepare` gera `dist/`), compila o mesmo exemplo e roda `npx paydrill --port 4490-4499` até o `GET /health`. As duas instalações são obrigatórias: só então imprime `PACOTE OK`. Protótipo do planejamento: com `prepare` a instalação pelo Git trouxe `dist/`; sem ele, `ERR_MODULE_NOT_FOUND`.
  - `examples/loja-ts/prova.mjs`: simulador no processo, checkout, pagamento, aviso, sonda assinada com crédito igual ao pago, com `CREDITO` normal e `adiado`; dois estornos parciais com `request_id` diferentes dão dois estornos e o mesmo `request_id` repetido dá um; imprime `LOJA-TS OK`.

### T5. Biblioteca PHP/Laravel e loja de exemplo em PHP

- **Papel:** dev-back · **Modelo:** sonnet · **Effort:** high · **Depende:** T2, T3
- **Arquivos:** `composer.json`, `composer.lock`, `phpunit.xml`, `.gitattributes`; `php/src/{Client,Webhook,Event,Probe,SimControl,ApiException,SignatureException}.php`; `php/src/Laravel/{PaydrillServiceProvider,VerifyWebhook}.php`; `php/src/Laravel/Facades/paydrill.php`; `php/config/paydrill.php`; `php/tests/**`; `examples/loja-php/{index.php,Store.php,schema.sql,start.sh,prova.sh,paydrill.attack.json,README.md}`; `scripts/prova-composer.php`; `scripts/prova-serve-laravel.sh`; `docs/integracao/laravel.md`; `docs/provas/T5.md`.
- **Produz:** a coluna PHP da tabela "Bibliotecas"; cliente sobre `ext-curl`, sem dependência de execução; pacote Laravel com descoberta automática e configuração por `.env`; sonda assinada (`401` sem assinatura válida; `paydrill::probe` responde `404` em `production`); loja em PHP puro com PDO SQLite e `BUG=credito`, com as mesmas rotas da `loja-ts` (o estorno recebe `request_id`: o mesmo é o mesmo estorno) e o arquivo do SQLite num caminho dado por variável, para a prova poder manter ou apagar. No defeito, feche o cursor da consulta antes de gravar: com o cursor aberto o SQLite recusa a segunda escrita e esconde a corrida (visto no protótipo).
- **`docs/integracao/laravel.md` precisa trazer**, testado: (1) como expor checkout e estorno para o ataque em ambiente local, já que rota em `routes/web.php` pede sessão e token CSRF: rotas só registradas quando `app()->environment('local', 'testing')`, fora do grupo `web`, protegidas por um token lido do `.env` e mandado pelo ataque em `headers` com `{{env.NOME}}`; (2) a rota da sonda com `paydrill::probe`; (3) como subir com vários processos, porque o `php artisan serve` padrão atende um pedido por vez e o ataque sai sempre inconclusivo; (4) que o banco do app volta ao início (`migrate:fresh`) antes de repetir com a mesma semente.
- **Resultado:** critério 22, a metade PHP do 14, base do 18 e do 23.
- **Prova:** `$VEZ pesado 3 sh -c 'composer install --no-interaction && composer test && php scripts/prova-composer.php && sh examples/loja-php/prova.sh && sh scripts/prova-serve-laravel.sh'`
  - `php/tests/Unit`: `WebhookTest` (vetores de `fixtures/signature-vectors.json`, corpo alterado, segredo errado, horário velho), `ProbeTest` (`signed_request_gets_amounts`, `unsigned_tampered_or_stale_is_401`, `hold_caps_at_500ms`).
  - `php/tests/Integration` (sobe `node src/cli.ts --port 4490-4499 --clock manual` e encerra no fim): `ClientTest` (cada grupo de rota, chave de idempotência, `ApiException` com código), `SimControlTest`.
  - `php/tests/Laravel` (Testbench): `provider_is_discovered`, `config_reads_env`, `middleware_returns_401_on_bad_signature_and_passes_good_one`, `facade_resolves_client`, `probe_is_404_in_production`, `attack_routes_exist_only_in_local` (o trecho de `docs/integracao/laravel.md`, copiado para o teste: com o token certo responde, sem ele `401`, em `production` a rota não existe).
  - `scripts/prova-composer.php`: projeto vazio em pasta de `mktemp`, repositório `path`, `composer require`, roda um exemplo e imprime `COMPOSER OK`.
  - `examples/loja-php/prova.sh`: sobe a loja com `start.sh` (8 processos) e o simulador, faz checkout, pagamento, aviso e sonda assinada; mata filhos e pai; imprime `LOJA-PHP OK`.
  - `scripts/prova-serve-laravel.sh`: sobe o app do Testbench com `PHP_CLI_SERVER_WORKERS=8 vendor/bin/testbench serve --no-reload --port=<449x>` (o mesmo comando de servidor do `php artisan serve`), manda 8 sondas com `hold=100` de uma vez e exige o total abaixo de 400 ms; repete sem a variável e exige perto de 800 ms; mata filhos e pai; imprime `SERVE OK`. O comando que passar é o que vai para o documento e para a mensagem de "um pedido por vez" da T6. Se `--no-reload` com a variável não der paralelismo nesta versão do Laravel, a T5 acha o comando que dá, testa, documenta esse e registra em `docs/decisoes.md`.

### T6. Modo ataque

- **Papel:** dev-back · **Modelo:** opus · **Effort:** xhigh · **Depende:** T3, T4, T5
- **Arquivos:** `src/attack/{AttackConfig,AttackPlan,AttackRunner,AttackOracle}.ts`; `src/http/AttackRoutes.ts`; `src/cli/AttackCommand.ts`; `test/attack/{config,oracle,runner}.test.ts`; `test/attack/VictimApp.ts`; `scripts/prova-ataque.mjs`; ajustes em `examples/**`; `docs/ataque.md`; `docs/provas/T6.md`.
- **Consome:** `delivery.hold` e `delivery.release` da T3, `LocalTarget`, `Signature`, as duas lojas, o comando de vários processos testado pela T5. Não edita `ui/`, `ControlRoutes.ts` nem `Server.ts`.
- **Produz**, tudo conforme "Modo ataque" de `docs/arquitetura.md`:
  - Configuração com `headers` em `checkout`, `refund` e `probe`; marcadores `{{run}}`, `{{reference}}`, `{{partial}}`, `{{env.NOME}}`; marcador sozinho mantém o tipo; `settle_ms` e `wait_ms` com padrão e teto; "não configurado" para `estorno-duplo` sem `refund` ou sem `{{run}}` nele, e para `cobranca-dupla` sem `{{run}}` no checkout. Valor de cabeçalho só na memória.
  - Conferência de quatro passos, um pedido por vez, antes de qualquer rajada: sonda, checkout único, aviso único, paralelismo. Cada falha tem a mensagem escrita na arquitetura e código 2.
  - Os quatro ataques com a lista e a ordem de eventos da tabela; todo evento da rodada entregue; reenvio único do que voltou fora de 2xx.
  - Leitura da sonda até assentar, releitura de todas as referências no fim, rodada inconclusiva quando o valor não chega.
  - Sonda assinada; relatório (JSON e texto) com rodadas inconclusivas, tempo de crédito medido e o texto para repetir ("volte o banco do app ao início..."); códigos 0, 1, 2 e 64; linhas `attack` na fita; `paydrill attack --config <arquivo> [--sim <url>] [--rounds] [--parallel] [--settle] [--wait] [--only] [--json]`.
  - `docs/ataque.md`: contrato com o app, conferência e mensagens, o limite da fila mais lenta que `settle_ms`, e por que o banco do app precisa voltar ao início para repetir.
  - `test/attack/VictimApp.ts`: app de teste em `node:http`, correto por padrão, com uma opção por variação (ver os testes). Fica fora de `examples/`.
- **Resultado:** critérios 18, 19 e 20.
- **Prova:** `$VEZ pesado 3 sh -c 'npm run check && npm run build && node --test --test-concurrency=4 "test/attack/**/*.test.ts" "test/http/**/*.test.ts" && node scripts/prova-ataque.mjs'` (o `build` vem antes porque a `loja-ts` importa de `paydrill`, que aponta para `dist/`)
  - `oracle.test.ts`: um caso por achado (`creditou_a_mais`, `cobrou_a_mais`, `estornou_a_mais`, `saldo_errado`), `clean_round_has_no_finding`, `nothing_credited_is_inconclusive_not_finding`.
  - `config.test.ts`: `remote_target_is_refused_with_64`, `parallel_above_64_is_refused`, `missing_refund_marks_attack_not_configured`, `refund_without_run_marks_attack_not_configured`, `checkout_without_run_marks_double_charge_not_configured`, `lone_placeholder_keeps_number_type`, `env_placeholder_resolves_and_missing_variable_is_64`, `settle_and_wait_have_defaults_and_ceilings`.
  - `runner.test.ts`, contra o `VictimApp`:
    - Honesto (código 2): `serial_app_is_inconclusive`, `probe_missing_is_inconclusive`, `failing_checkout_is_inconclusive`, `app_on_other_provider_aborts_after_one_checkout` (o app conta os pedidos: 1 checkout e nenhum outro), `stale_app_state_is_inconclusive` (o mesmo app, com o estado mantido, contra um simulador novo com a mesma semente; e a variante em que as referências são novas e só os eventos são velhos), `credit_never_arrives_is_inconclusive`.
    - Encontra (código 1): `late_duplicate_credit_is_found_by_final_read` (o segundo crédito cai depois da rodada), `refund_notice_lost_before_payment_is_saldo_errado`.
    - Não acusa (código 0): `deferred_correct_credit_is_clean`, `multiple_partial_refunds_app_is_clean`, `refund_succeeded_only_listener_is_clean`, `app_refusing_refund_until_paid_is_clean`, `authorization_required_app_is_clean`.
    - Sigilo e forma: `header_value_never_in_report_tape_journal_or_output`, `probe_requests_are_signed`, `events_released_in_documented_order` (o app grava a ordem em que recebeu, por ataque), `same_seed_same_plan`.
  - `scripts/prova-ataque.mjs` roda a matriz com os padrões e confere código de saída e texto. O SQLite da `loja-php` fica numa pasta de `mktemp` criada pelo próprio script. Encerra tudo em `finally` e imprime `ATAQUE OK`. Cada execução completa leva perto de 40 s (120 rodadas com 250 ms para assentar) e a matriz, perto de 15 minutos: rode em segundo plano.

    | Alvo | Esperado |
    |---|---|
    | `loja-ts` com `BUG=credito`, `BUG=cobranca`, `BUG=estorno` | 1 e o achado certo |
    | `loja-ts` sem `BUG`, 5 vezes | 0 |
    | `loja-ts` com `CREDITO=adiado` e `BUG=credito` | 1, "creditou 2 vezes" |
    | `loja-ts` com `CREDITO=adiado`, sem `BUG`, 5 vezes | 0 |
    | `loja-php` com `BUG=credito` | 1 |
    | `loja-php` sem `BUG`, 5 vezes, com o SQLite apagado antes de cada uma | 0 |
    | `loja-php` sem `BUG`, SQLite mantido, simulador reiniciado com a mesma semente | 2, "dados de uma sessão anterior" |
    | `loja-php` com 1 processo | 2, com o comando de vários processos na mensagem |
    | alvo `http://example.com` | 64, sem nenhum pedido sair |

### T7. Design system e tela da fita

- **Papel:** dev-front · **Modelo:** opus · **Effort:** high · **Depende:** T2, T3
- **Arquivos:** `design/design-system.html`; `ui/index.html`; `ui/css/{tokens,base,tape,controls}.css`; `ui/js/{App,SimApi,Tape,OrderRail,ClockPanel,ProfilePanel,ChargeForm,ChargeSheet,AttackPanel}.js`; `ui/fonts/{DepartureMono-Regular.woff2,LICENSE-DepartureMono.txt}`; `ui/icons/*.svg`, `ui/icons/LICENSE-Lucide.txt`; `playwright.config.ts`; `test-e2e/{tape,controls,states,escape,a11y,layout}.spec.ts`; `test-e2e/fixtures/attack-report-{achado,limpo,inconclusivo}.json`; `test/ui/tokens.test.ts`; `docs/evidencias/design/*.png`; `docs/provas/T7.md`. Pode ajustar `src/http/{Server,ControlRoutes}.ts` (cabeçalhos, lista de arquivos estáticos), com teste e sem mexer na guarda de `/_sim`.
- **Produz:** `design-system.html` com os tokens e cada componente e estado funcionando: trecho da fita, picote, trilho da ordem (paralelo, cruzado, bifurcado, cortado), os cinco carimbos, bloco invertido de veredito, relógio, teclas, seletor de perfil, formulário de cobrança, segunda via com QR, painel de ataque, faixa de simulação, autoteste (vazio), carregando, sem conexão. A tela real, feita desses componentes, ligada a `/_sim/state`, `/_sim/stream` e às rotas de ação. A fonte vem de `npm pack @fontsource/departure-mono@5.2.2` em pasta de `mktemp`, copiando o WOFF2 e a licença.
- **Termos e ataque na tela:** as colunas do trilho se chamam "emitido" e "entregue" (`delivery_order`), e as duas leituras "Emitidos" e "Entregues". O painel de ataque mostra os quatro resultados (nenhuma duplicidade, achado, inconclusivo com o motivo e o que fazer, não configurado), aceita cabeçalhos e nunca mostra o valor deles de volta.
- **Resultado:** critérios 24, 25 e a parte de tela do 3. O painel de ataque é testado contra o contrato com resposta gravada; a T8 confere com o ataque de verdade.
- **Prova:** `$VEZ pesado 3 sh -c 'node --test test/ui/tokens.test.ts' && $VEZ tela 1 npx playwright test --grep-invert @real && ls docs/evidencias/design/fita-375.png docs/evidencias/design/fita-768.png docs/evidencias/design/fita-1440.png`
  - `tokens.test.ts::every_pair_in_token_table_has_aa_contrast` (4,5:1 texto; 3:1 borda de campo e foco).
  - `tape.spec.ts`: `new_event_prints_under_one_second`, `each_anomaly_gets_text_stamp`, `rail_crosses_when_out_of_order`, `rail_columns_are_emitido_and_entregue`, `two_readings_show_same_events`, `two_thousand_lines_keep_500_and_load_older`.
  - `controls.spec.ts`: só com teclado: avançar relógio, trocar perfil, criar Pix, pagar, estornar parcial, abrir e resolver contestação; `attack_panel_shows_each_result_and_hides_header_values` (os três relatórios gravados).
  - `states.spec.ts`: vazio, carregando, simulador derrubado e de volta, referência de 200 caracteres sem estourar a fita.
  - `escape.spec.ts`: `script_in_reference_and_webhook_body_shows_as_text`.
  - `a11y.spec.ts`: axe sem violação séria; `reduced_motion_has_no_animation`; `font_has_portuguese_glyphs` (cada letra de "ação, três, öü" tem a largura de "0").
  - `layout.spec.ts`: 375, 768 e 1440 px sem rolagem horizontal; grava as imagens em `docs/evidencias/design/`. Quem implementa abre as imagens, corrige o que estiver torto e registra em `docs/provas/T7.md` o que viu.

### T8. README, integração, página, licença, comunidade e CI

- **Papel:** dev-front · **Modelo:** opus · **Effort:** medium · **Depende:** T6, T7
- **Arquivos:** `README.md`, `README.en.md`; `docs/integracao.md` (índice de `docs/integracao/` e o passo a passo para `banking`, `shopfold` e `seatpay` usarem pelo caminho local); `LICENSE` (Apache-2.0), `NOTICE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`; `.github/ISSUE_TEMPLATE/{bug.yml,ideia.yml}`, `.github/PULL_REQUEST_TEMPLATE.md`; `.github/workflows/{ci.yml,pages.yml}`; `scripts/{ci.sh,sem-marca.sh,marcas.txt,gravar-fita.mjs}`; `docs/primeiras-tarefas.md`; `docs/licencas-terceiros.md`; `site/{index.html,style.css,fita.js}`, `site/fonts/*`, `site/midia/fita.json`; `test-e2e/{attack-real,site}.spec.ts`; `docs/evidencias/design/site-*.png`; `docs/provas/T8.md`; `package.json` se faltar script.
- **Produz:**
  - README do zero ao primeiro aviso recebido em menos de 5 minutos, com a tabela de cartões, perfis, ataque e a seção "Limites conhecidos" (estado em memória, um processo, Laravel 13, Node 24, fila mais lenta que `settle_ms`, o ataque não faz login sozinho, o que não foi testado). Diz, junto do `--seed` e do ataque: sem `--seed` a semente é sorteada; para repetir com a mesma semente o banco do app volta ao início, senão o app ignora avisos "já vistos". Diz que a sonda é rota de teste, assinada, e não vai para produção.
  - Página sem build: na primeira dobra, a fita com o trilho da ordem reproduzindo `site/midia/fita.json`, gravado por `scripts/gravar-fita.mjs` numa sessão de verdade contra `examples/loja-ts` com os perfis `duplicado` e `fora-de-ordem`; título grande em Departure Mono; espaço para `site/midia/tela-*.png` e `site/midia/demo.mp4` (chegam na T9); link curto para os limites. Sem JavaScript e com `prefers-reduced-motion` a fita aparece impressa, parada.
  - CI: Node 24 e 26 (`npm ci`, `check`, `test`, `build`), PHP 8.4 (`composer test`), tela com Chrome; ações `actions/checkout@v7`, `actions/setup-node@v7`, `shivammathur/setup-php@2.41.0`. `pages.yml` com `actions/upload-pages-artifact@v5` e `actions/deploy-pages@v5` em jobs separados ligados por `needs`.
  - `scripts/ci.sh`: os mesmos passos da CI, para rodar aqui. `scripts/sem-marca.sh`: procura os nomes de `scripts/marcas.txt` em todo o repositório, menos nesse arquivo.
  - `test-e2e/attack-real.spec.ts` (marcado `@real`): pela tela, ataque contra `loja-ts` com `BUG=credito` mostra o veredito "creditou 2 vezes"; sem `BUG`, "nenhuma duplicidade".
- **Resultado:** critérios 5, 23 (documento), 26, a parte estática do 27 e o fim do 24.
- **Prova:** `$VEZ pesado 3 sh scripts/ci.sh && sh scripts/sem-marca.sh && $VEZ tela 1 npx playwright test test-e2e/attack-real.spec.ts test-e2e/site.spec.ts && test -s LICENSE && test -s SECURITY.md && [ "$(grep -c '^- \[ \]' docs/primeiras-tarefas.md)" -ge 8 ]`
  - `site.spec.ts`: `tape_is_in_first_fold_at_375_768_1440`, `no_horizontal_scroll`, `readable_without_javascript`, `reduced_motion_shows_static_tape`, `title_uses_departure_mono`, axe sem violação séria; grava `docs/evidencias/design/site-{375,768,1440}.png`. Quem implementa abre as imagens e confere os sete itens do padrão de design do programa.

### T9. QA do zero, com prints e vídeo reais

- **Papel:** qa · **Modelo:** sonnet · **Effort:** high · **Depende:** T8
- **Arquivos:** `docs/validacao.md`; `scripts/gravar-midia.mjs`; `site/midia/{tela-fita.png,tela-segunda-via.png,tela-ataque.png,tela-375.png,demo.webm,demo.mp4}`; `docs/evidencias/**`. Não conserta código: defeito vai para `docs/validacao.md`.
- **Roteiro:**
  1. Clonar o repositório local para uma pasta de `mktemp` e seguir só o README: instalar, subir, criar Pix, pagar, receber o aviso.
  2. Seguir `docs/integracao.md` com `examples/loja-php` (critério 23).
  3. Conferir os 27 critérios, um por um, com o comando e o resultado de agora.
  4. `scripts/gravar-midia.mjs` (Playwright, Chrome sem janela, `recordVideo`; o `ffmpeg` do Playwright entra por `PLAYWRIGHT_BROWSERS_PATH=0 npx playwright install ffmpeg`, dentro de `node_modules`): sobe simulador e `loja-ts` com `BUG=credito`, cria Pix, paga, troca para `fora-de-ordem`, avança o relógio, abre a segunda via, roda o ataque até o veredito; grava os quatro prints e o vídeo. Converte para MP4 com o `ffmpeg` da máquina; se não der, fica o WebM e isso é registrado.
  5. Conferir que os prints e o vídeo aparecem em `site/`, que nada mostra caminho da máquina ou nome do dono, e que nenhum processo ficou vivo.
- **Resultado:** `docs/validacao.md` honesto, mídia real na página. Critério 27 completo.
- **Prova:** `$VEZ tela 1 node scripts/gravar-midia.mjs && $VEZ tela 1 npx playwright test test-e2e/site.spec.ts && [ "$(grep -cE '^\| *[0-9]+ *\|' docs/validacao.md)" -ge 27 ] && test -s site/midia/tela-fita.png && { test -s site/midia/demo.mp4 || test -s site/midia/demo.webm; } && ! lsof -nP -iTCP:4490-4499 -sTCP:LISTEN`

## Fora da v1

Ver `docs/objetivo.md`. Resumo: boleto, parcelamento, 3DS, pré-autorização, Pix dinâmico, imitar API de provedor real, banco de dados, outras linguagens, app Laravel completo de exemplo, Laravel 12, Docker, ataque em escala contra host remoto, login automático no ataque, crédito em dobro que cai depois da leitura final da sonda, tema alternável.

## Depende do dono

- Se quiser instalação por nome, publicar no npm e no Packagist. O repositório e a página já estão no ar. O nome `paydrill` estava livre nos dois em 23/12/2026; não foi reservado.
- PHP diferente de 8.4 não é testado. A CI passa com Node 24 e 26 e PHP 8.4 ([51912047987](https://github.com/edsuuu/paydrill/actions/runs/51912047987)).
