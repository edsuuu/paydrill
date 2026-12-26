# Loja de exemplo em Node

Uma loja pequena em `node:http` que cobra, recebe aviso e estorna pelo paydrill. Serve para ler (`Store.ts` tem três defeitos comuns com a correção logo abaixo de cada um) e para ser atacada.

## Rodar

Na raiz do repositório, com Node 24:

```sh
npm ci
node bin/paydrill.js --seed 42 --webhook http://127.0.0.1:4493/webhooks/paydrill
```

A primeira linha traz `url`, `api_key` e `webhook_secret`. Em outro terminal:

```sh
export PAYDRILL_URL=http://127.0.0.1:4490
export PAYDRILL_API_KEY=sk_sim_...
export PAYDRILL_WEBHOOK_SECRET=whsec_sim_...
node examples/loja-ts/main.ts
```

Compre e pague:

```sh
curl -X POST http://127.0.0.1:4493/checkout -d '{"cart":"c1","method":"pix"}'
curl -X POST http://127.0.0.1:4490/_sim/charges/<charge_id>/pay -H 'Content-Type: application/json' -d '{}'
```

## Rotas

| Rota | O que faz |
|---|---|
| `POST /checkout` | `{"cart", "method": "pix" ou "card"}`. O mesmo `cart` é o mesmo pedido. Devolve `reference` e `charge_id` |
| `POST /orders/:reference/refund` | `{"amount", "request_id"}`. O mesmo `request_id` é o mesmo estorno; outro é outro parcial, até o saldo |
| `POST /webhooks/paydrill` | recebe o aviso assinado |
| `GET /paydrill/probe` | sonda do modo ataque; só responde a pedido assinado |

## Variáveis

| Variável | Efeito |
|---|---|
| `PORT` | porta (padrão 4493) |
| `BUG=credito` | credita em dobro quando duas cópias do aviso chegam juntas |
| `BUG=cobranca` | cobra em dobro quando o mesmo pedido chega duas vezes ao mesmo tempo |
| `BUG=estorno` | ignora o `request_id` e estorna em dobro |
| `CREDITO=adiado` | responde `200` ao aviso e credita 150 ms depois, como quem usa fila. Combina com `BUG=credito` |

Os pedidos ficam na memória: reiniciar a loja apaga tudo.

`paydrill.attack.json` é a configuração do modo ataque para esta loja. `node examples/loja-ts/prova.mjs` compra, paga, estorna e mostra cada defeito acontecendo.
