# Validação do zero

Data: 26/12/2026, MacBook com Node 24.15 e PHP 8.4.20. Um clone novo do repositório, commit `ad07c3f`, numa pasta temporária, seguindo só o que o leia-me e o guia mandam. Depois da validação mudaram o `phpunit.xml`, corrigido abaixo, e a tela e a página, conferidas de novo no Actions.

**Resumo:** os 27 critérios passaram. Os de tela (24, 25 e 27) foram conferidos no GitHub Actions, em Chromium, Firefox e WebKit, na execução 51911283649, e as fotos do Chromium foram abertas nas seis larguras. O que ficou de fora está em [O que não foi testado](#o-que-não-foi-testado).

## Só com o README.md

```sh
git clone <repositório> paydrill && cd paydrill && npm ci
node bin/paydrill.js --webhook http://127.0.0.1:4493/webhooks/paydrill
# outro terminal, com url, api_key e webhook_secret da primeira linha
node examples/loja-ts/main.ts
# terceiro terminal
curl -X POST http://127.0.0.1:4493/checkout -d '{"cart":"c1","method":"pix"}'
curl -X POST http://127.0.0.1:4490/_sim/charges/ch_1kuhuxej4x7/pay -H 'Content-Type: application/json' -d '{}'
```

| Passo | Saída |
|---|---|
| Loja no ar | `Loja em http://127.0.0.1:4493` |
| Compra | `"reference":"pedido-c1","charge_id":"ch_1kuhuxej4x7","amount":4990` |
| Pagamento | `"status":"paid","version":2` |
| Aviso | `charge.paid` na fita, entrega `ok`, status 200: a loja só responde 200 com a assinatura conferida |
| Tempo do clone ao aviso | 4 segundos de máquina, com o cache do npm cheio. Não mede uma pessoa lendo |
| `paydrill attack`, loja correta | "Nenhuma duplicidade em 30 rodadas de cada ataque.", código 0 |
| `paydrill attack`, loja com `BUG=credito` | "O app creditou 7 vezes no pedido pedido-run_3hfp2rwyu5db (aviso-duplicado, rodada 1). Achados: 30.", código 1 |

O clone foi da pasta local. Em 26/12/2026 o `git clone` do GitHub funcionou sem credencial, no commit `9ebc238`; os passos acima não foram refeitos a partir dele.

## Só com o docs/integracao.md (loja em PHP)

```sh
npm ci && composer install
node bin/paydrill.js --webhook http://127.0.0.1:4494/webhooks/paydrill
sh examples/loja-php/start.sh
curl -X POST http://127.0.0.1:4494/checkout -d '{"cart":"c1","method":"pix"}'
curl -X POST http://127.0.0.1:4490/_sim/charges/ch_12jbgq29ljk/pay -H 'Content-Type: application/json' -d '{}'
php -r 'print_r((new PDO("sqlite:examples/loja-php/loja.sqlite"))->query("SELECT * FROM orders")->fetchAll(PDO::FETCH_ASSOC));'
```

```
[reference] => pedido-c1
[amount] => 4990
[charge_id] => ch_12jbgq29ljk
[credited] => 4990
[refunded] => 0
```

Na fita, `charge.paid` com status 200 e a resposta `{"received":true}`. O ataque pelo guia terminou com código 0.

## Os 27 critérios

`T` quer dizer `node --test <arquivo>`, rodado hoje um a um. A suíte inteira dá 180 testes, e os 180 passam.

| Critério | Comando | Resultado |
|---|---|---|
| 1 | `node bin/paydrill.js --port 4490 --seed 42`, duas vezes; sem `--seed`, duas vezes; `curl /health`; T `test/fio.test.ts` | Passou. A linha é idêntica nas duas subidas com 42 e as chaves têm `_sim_`; sem `--seed`, saíram as sementes 3070050325 e 4118693153; `/health` traz `"simulation":true`; 10 de 10 |
| 2 | `curl` criando endpoint em `example.com`; `curl /_sim/clock` com `Origin` de outra página; T `test/delivery/target.test.ts` e `test/http/guard.test.ts` | Passou. 422 `target_not_local`; 403 `origin_not_allowed`; 5 de 5 e 7 de 7 |
| 3 | T `test/api/errors.test.ts`, `test/core/brcode.test.ts` e `test/fio.test.ts` | Passou na API, no aviso e na chave Pix: 3 de 3, 5 de 5 e 10 de 10. A faixa da tela é a da execução do critério 24 |
| 4 | `curl /v1/tokens` com número de fora; busca do número na saída, na fita e no diário; T `test/api/cards.test.ts` | Passou. 422 `not_a_test_card`, zero ocorrências nos três; 5 de 5 |
| 5 | `sh scripts/sem-marca.sh` | Passou. `SEM MARCA OK`, código 0. Só acha os nomes da lista |
| 6 | T `test/core/brcode.test.ts`, `test/core/charges.test.ts` e `test/fio.test.ts` | Passou. 5 de 5, 5 de 5 e 10 de 10 |
| 7 | T `test/core/charges.test.ts` e `test/api/cards.test.ts` | Passou. 5 de 5 e 5 de 5 |
| 8 | T `test/core/charges.test.ts` | Passou. 5 de 5 |
| 9 | T `test/core/refunds.test.ts` | Passou. 5 de 5 |
| 10 | T `test/core/disputes.test.ts` | Passou. 5 de 5 |
| 11 | T `test/core/subscriptions.test.ts` | Passou. 7 de 7 |
| 12 | T `test/api/idempotency.test.ts` | Passou. 4 de 4 |
| 13 | T `test/core/properties.test.ts` e `test/api/errors.test.ts` | Passou. 4 de 4 e 3 de 3 |
| 14 | T `test/client/webhook.test.ts` e `test/fio.test.ts`; `composer test` | Passou. 2 de 2, 10 de 10 e 33 de 33 em PHP |
| 15 | T `test/delivery/profiles.test.ts`, `order.test.ts` e `retries.test.ts` | Passou. 8 de 8, 4 de 4 e 5 de 5 |
| 16 | T `test/control/clock.test.ts` e `test/core/kernel.test.ts` | Passou. 3 de 3 e 9 de 9 |
| 17 | T `test/core/journal.test.ts`, `test/core/kernel.test.ts` e `test/fio.test.ts` | Passou. 5 de 5, 9 de 9 e 10 de 10 |
| 18 | `node scripts/prova-ataque.mjs` | Passou. Código 1 nos cinco casos: `loja-ts` creditou 8 vezes, cobrou 8 vezes e estornou 2 vezes; com crédito adiado, creditou 8 vezes; `loja-php` creditou 7 vezes |
| 19 | `node scripts/prova-ataque.mjs`; T `test/attack/runner.test.ts` | Passou. "Nenhuma duplicidade", código 0, em 5 execuções de cada: `loja-ts`, `loja-ts` com `CREDITO=adiado` e `loja-php`; 25 de 25 |
| 20 | `node scripts/prova-ataque.mjs`; T `test/attack/runner.test.ts` | Passou. Código 2 com o motivo contra a `loja-php` de um processo e contra a que guardou dados da sessão anterior; os outros casos estão nos 25 testes |
| 21 | `node scripts/prova-pacote.mjs` | Passou. `PACOTE OK`, por `npm pack` e por `git+file://` |
| 22 | `composer test`; `php scripts/prova-composer.php` | Passou depois da correção abaixo. 33 testes com 161 conferências; `COMPOSER OK` |
| 23 | Os comandos da seção anterior; `sh examples/loja-php/prova.sh` | Passou. Crédito de 4990 no banco; `LOJA-PHP OK`. Quem seguiu o guia foi quem o escreveu |
| 24 | `ci.yml` com `telas.yml`, execução 51911283649 | Passou. 150 testes, 50 em cada navegador. O ataque de verdade contra a `loja-ts` pela tela (`attack-real.spec.ts`) passou pela primeira vez na 51905156300, com e sem o defeito, nos três navegadores, e passa nesta também |
| 25 | A mesma execução, `test-e2e/escape.spec.ts` | Passou nos três navegadores |
| 26 | `sh scripts/ci.sh`; `ls` dos arquivos; `grep -c '^- \[ \]' docs/primeiras-tarefas.md` | Passou. `CI OK`; todos os arquivos existem; 9 tarefas |
| 27 | T `test/site/site.test.ts`; `test-e2e/site.spec.ts` na execução 51911283649 | Passou. 4 de 4: a fita da página é a de `site/midia/fita.json`, as cores são as da tela, os caminhos existem e os quatro prints e o vídeo estão em `site/midia/`. Nos três navegadores, de 320 a 1920 px e nos dois temas, sem rolagem lateral nem linha cortada. Fotos em `docs/evidencias/design/site-*.png` |

## Defeitos achados e corrigidos

`composer test` falhava em 4 de 33 testes no terminal em que as variáveis `PAYDRILL_*` do leia-me estavam exportadas: elas venciam as do `phpunit.xml`. Os valores do teste agora são postos em `$_SERVER`, que o Laravel lê primeiro. Rodado com e sem as variáveis: 33 de 33 nas duas vezes.

Clicar numa linha da fita logo ao abrir a tela dava erro: a linha chegava antes da chave da API, e `GET /v1/charges/:id` respondia 401. A tela agora busca a chave antes da primeira chamada a `/v1`, e de novo depois de um reset. Era também o que derrubava a gravação dos prints. Testes: `first_call_to_the_api_already_carries_the_key` e `line_opens_as_soon_as_it_appears_even_before_the_state`.

## O que não foi testado

- **Página aberta num navegador pelo endereço público.** O `pages.yml` passou na execução [51912048127](https://github.com/edsuuu/paydrill/actions/runs/51912048127), e <https://edsuuu.github.io/paydrill/> responde 200 com o mesmo HTML da `main`; os testes abrem os arquivos do repositório.
- **npm e Packagist:** o pacote não foi publicado. A instalação foi provada pelo arquivo do `npm pack`, por `git+file://`, por repositório `path` e, em 26/12/2026, por `npm install github:edsuuu/paydrill` (commit `9ebc238`: o comando abre a ajuda e o módulo carrega).
- **PHP diferente de 8.4 e Laravel diferente de 13.**
- **`banking`, `shopfold` e `seatpay`:** o guia foi escrito lendo o código deles; nenhum foi ligado ao paydrill.
- **Windows.** Em Linux, o `ci.yml` passou na `main` com Node 24 e 26 e PHP 8.4: execução [51912047987](https://github.com/edsuuu/paydrill/actions/runs/51912047987).
- **Leitor de tela e aparelho de verdade.**
- **A sonda dentro do Express.**
- **Outra pessoa seguindo o guia.**
