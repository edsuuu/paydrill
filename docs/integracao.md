# Ligar o paydrill a outro projeto

| O seu sistema | Guia |
|---|---|
| Laravel 13 | [integracao/laravel.md](integracao/laravel.md): instalar, cobrar, receber o aviso, sonda e ataque |
| Node ou TypeScript | [integracao/node.md](integracao/node.md): instalar, conferir o aviso, simulador dentro do teste |
| PHP sem Laravel | a seção "Loja em PHP, do zero", logo abaixo |
| Modo ataque, em qualquer um | [ataque.md](ataque.md) |

Todo sistema precisa de quatro coisas, nesta ordem:

1. **Criar a cobrança** com `POST /v1/charges`, com a chave de idempotência saindo do número do pedido.
2. **Receber o aviso** numa rota sem sessão e sem CSRF, conferir a assinatura sobre o corpo como chegou e responder 2xx.
3. **Creditar uma vez só:** marcar o `id` do evento e creditar na mesma transação, com índice único.
4. **Responder à sonda**, se for usar o modo ataque. É rota de teste, assinada, e não vai para produção.

## Loja em PHP, do zero

Serve para ver tudo funcionando antes de mexer no seu projeto. Precisa de Node 24, PHP 8.4 com `curl` e `pdo_sqlite`, e Composer.

Num terminal, na pasta do paydrill:

```sh
npm ci
composer install
node bin/paydrill.js --webhook http://127.0.0.1:4494/webhooks/paydrill
```

Num segundo terminal, com os valores da primeira linha que ele imprimiu:

```sh
export PAYDRILL_URL=http://127.0.0.1:4490
export PAYDRILL_API_KEY=sk_sim_...
export PAYDRILL_WEBHOOK_SECRET=whsec_sim_...
sh examples/loja-php/start.sh
```

Num terceiro, compre e pague. O `charge_id` vem na resposta da compra:

```sh
curl -X POST http://127.0.0.1:4494/checkout -d '{"cart":"c1","method":"pix"}'
curl -X POST http://127.0.0.1:4490/_sim/charges/COLE_O_CHARGE_ID/pay -H 'Content-Type: application/json' -d '{}'
```

O crédito está no banco da loja:

```sh
php -r 'print_r((new PDO("sqlite:examples/loja-php/loja.sqlite"))->query("SELECT * FROM orders")->fetchAll(PDO::FETCH_ASSOC));'
```

`credited` igual a `amount` quer dizer que o aviso chegou, a assinatura conferiu e a loja creditou. Na tela, em `http://127.0.0.1:4490`, a linha "pago" mostra "Aceitou com status 200".

Para atacar a loja:

```sh
node bin/paydrill.js attack --config examples/loja-php/paydrill.attack.json
```

Pare a loja e suba de novo com `BUG=credito sh examples/loja-php/start.sh` para ver um achado. Se reiniciar o simulador com a mesma `--seed`, apague antes `examples/loja-php/loja.sqlite`.

## Projetos Laravel na pasta ao lado

É o caso do `banking`, do `shopfold` e do `seatpay`: os três são Laravel 13 com PHP 8.4 e ficam ao lado do paydrill. O pacote entra pelo caminho local, sem publicar nada.

### 1. Instalar

Na pasta do projeto:

```sh
composer config repositories.paydrill path ../paydrill
composer require --dev paydrill/paydrill:@dev
```

O Composer cria um link para `../paydrill/`, então mudança feita lá vale na hora. Quem clonar o projeto sem o paydrill ao lado não consegue rodar `composer install`: não envie essas duas mudanças do `composer.json` e do `composer.lock` para a branch principal enquanto o pacote não estiver no Packagist.

### 2. Configurar

Suba o simulador com o endereço do aviso do projeto e copie as chaves para o `.env`:

| Projeto | Comando, na pasta do paydrill |
|---|---|
| `shopfold` | `node bin/paydrill.js --webhook http://127.0.0.1:8000/webhooks/pagamentos` |
| `seatpay` | `node bin/paydrill.js --webhook http://127.0.0.1:8000/pagamentos/aviso` |
| `banking` | `node bin/paydrill.js --webhook http://127.0.0.1:8000/webhooks/paydrill` (rota nova) |

```ini
PAYDRILL_URL=http://127.0.0.1:4490
PAYDRILL_API_KEY=sk_sim_...
PAYDRILL_WEBHOOK_SECRET=whsec_sim_...
```

### 3. `shopfold` e `seatpay`: um provedor a mais

Os dois já têm uma interface de provedor e um provedor falso. O paydrill entra como outra classe que cumpre a mesma interface, escolhida pelo `.env`. O que cada método usa:

| O que o projeto pede | No paydrill |
|---|---|
| criar cobrança | `Paydrill::charges()->create([...], idempotencyKey: ...)`, com `method`, `amount` em centavos e `reference` |
| achar por identificador | `Paydrill::charges()->get($id)`; `ApiException` com `status` 404 vira nulo |
| achar por referência | `Paydrill::charges()->list($reference)['data'][0] ?? null` |
| cancelar | `Paydrill::charges()->cancel($id)`; `409` quer dizer que já foi paga, então releia |
| estornar | `Paydrill::refunds()->create(['charge_id' => $id, 'amount' => $cents], idempotencyKey: ...)` |
| ler o aviso | `Webhook::verify($request->getContent(), $request->headers->all(), config('paydrill.webhook_secret'))` |

Do aviso, a chave do evento é `$event->id`. A cobrança é `$event->object['charge_id'] ?? $event->object['id']`: nos avisos `refund.*` e `dispute.*` o objeto é o estorno ou a contestação, e nos `subscription.*` não há cobrança para reler.

O status do paydrill precisa virar o do projeto: `pending`, `in_review`, `paid`, `declined`, `expired`, `canceled`, `partially_refunded`, `refunded`, `disputed` e `charged_back`. Decida o que fazer com cada um; não deixe um deles cair num "outros" que aprova.

No `seatpay`, a rota do aviso entrega à interface só o corpo e um cabeçalho de assinatura. O paydrill assina o horário junto com o corpo, então a interface precisa receber os cabeçalhos.

### 4. `banking`: o banco recebe

O `banking` não cobra ninguém: ele recebe Pix. Lá o paydrill faz o papel do pagador de fora. Crie uma cobrança com a referência da conta que vai receber, uma rota de aviso com `VerifyWebhook`, e lance o crédito quando chegar `charge.paid`, com o `id` do evento como chave única do lançamento. O passo a passo da rota está em [laravel.md, seção 3](integracao/laravel.md#3-receber-o-aviso).

### 5. Atacar

Registre a sonda e as rotas de teste como na [seção 5 do guia do Laravel](integracao/laravel.md#5-preparar-para-o-modo-ataque), suba o projeto com vários processos e rode:

```sh
PHP_CLI_SERVER_WORKERS=8 php artisan serve --no-reload
node ../paydrill/bin/paydrill.js attack --config paydrill.attack.json
```

Conta como creditado o que o projeto lançou para aquela referência; no `banking`, a soma dos lançamentos, não o saldo da conta.

### O que foi conferido

As rotas e as interfaces acima foram lidas no código dos três projetos em 26/12/2026. Nenhum deles foi alterado nem ligado ao paydrill: a parte 3 e a parte 4 são roteiro, não resultado de teste. O caminho local, o provider, o middleware e a sonda são testados aqui, em `scripts/prova-composer.php` e `php/tests/Laravel`.
