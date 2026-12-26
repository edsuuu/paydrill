# Loja de exemplo em PHP

A mesma loja de `examples/loja-ts`, em PHP puro com SQLite, atendida por 8 processos de verdade. `Store.php` tem o defeito clássico de crédito em dobro com a correção logo abaixo.

## Rodar

Na raiz do repositório, com PHP 8.4 e Node 24:

```sh
npm ci && composer install
node bin/paydrill.js --seed 42 --webhook http://127.0.0.1:4494/webhooks/paydrill
```

A primeira linha traz `url`, `api_key` e `webhook_secret`. Em outro terminal:

```sh
export PAYDRILL_URL=http://127.0.0.1:4490
export PAYDRILL_API_KEY=sk_sim_...
export PAYDRILL_WEBHOOK_SECRET=whsec_sim_...
sh examples/loja-php/start.sh
```

Compre e pague:

```sh
curl -X POST http://127.0.0.1:4494/checkout -d '{"cart":"c1","method":"pix"}'
curl -X POST http://127.0.0.1:4490/_sim/charges/<charge_id>/pay -H 'Content-Type: application/json' -d '{}'
```

As rotas são as mesmas da `loja-ts`.

## Variáveis

| Variável | Efeito |
|---|---|
| `PORT` | porta (padrão 4494) |
| `BUG=credito` | credita em dobro quando duas cópias do aviso chegam juntas |
| `LOJA_DB` | arquivo do SQLite (padrão `examples/loja-php/loja.sqlite`) |
| `PHP_CLI_SERVER_WORKERS` | processos (padrão 8). Com 1, os pedidos fazem fila e nenhum defeito aparece |

O banco fica no disco. Se você reiniciar o simulador com a mesma `--seed`, apague o arquivo antes: os identificadores se repetem, e a loja, com razão, ignora os avisos que já viu.

`start.sh` encerra os 8 processos no Ctrl+C. `paydrill.attack.json` é a configuração do modo ataque para esta loja. `sh examples/loja-php/prova.sh` compra, paga, estorna e mostra o defeito acontecendo.
