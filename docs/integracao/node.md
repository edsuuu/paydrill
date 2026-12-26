# Usar o paydrill em Node e TypeScript

Do zero até conferir um aviso assinado, e depois como usar o simulador dentro dos testes. Precisa de Node 24.

## 1. Instalar

O pacote ainda não está no npm. Instale do Git:

```sh
npm install --save-dev git+file:///caminho/do/clone/paydrill
```

O npm baixa, compila e deixa o comando `paydrill` no projeto. Quem usa TypeScript precisa também de `@types/node`.

## 2. Subir

```sh
npx paydrill --webhook http://127.0.0.1:3000/webhooks/paydrill
```

A primeira linha da saída é um JSON com o que o app precisa:

```json
{"url":"http://127.0.0.1:4490","api_key":"sk_sim_...","publishable_key":"pk_sim_...","webhook_secret":"whsec_sim_...","seed":1234}
```

As chaves não são segredo: saem da semente e só servem neste simulador. Sem `--seed`, mudam a cada subida.

## 3. Cobrar

```ts
import { ApiError, PaydrillClient } from 'paydrill';

const client = new PaydrillClient({ baseUrl: 'http://127.0.0.1:4490', apiKey: 'sk_sim_...' });

const charge = await client.charges.create(
  { method: 'pix', amount: 1990, reference: 'pedido-123' },
  { idempotencyKey: 'checkout:pedido-123' },
);
charge.pix?.copy_paste;
```

`amount` é sempre em centavos inteiros. A chave de idempotência sai do pedido: clique duplo ou nova tentativa com a mesma chave devolvem a mesma cobrança.

| Grupo | Métodos |
|---|---|
| `client.charges` | `create`, `get`, `list({ reference })`, `cancel`, `qrSvg` |
| `client.refunds` | `create({ charge_id, amount? })`, `get`, `list({ charge_id })` |
| `client.subscriptions` | `create`, `get`, `cancel` |
| `client.disputes` | `get`, `list({ charge_id })` |
| `client.events` | `get`, `list({ after, limit })` |
| `client.webhookEndpoints` | `create({ url, events? })`, `list`, `delete` |
| `client.tokens` | `create({ number })`, só com número de `npx paydrill cards` |

`create` e `cancel` aceitam `{ idempotencyKey }`. Recusa vira `ApiError`, com `code` (`invalid_state`, `refund_exceeds_balance`...), `status`, `param` e `currentStatus`. Com `status` 0 o simulador não respondeu.

## 4. Receber o aviso

Confira a assinatura sobre o corpo **como chegou**. Depois de um `JSON.parse` e um `JSON.stringify` os bytes já podem ser outros. No Express, use `express.raw({ type: 'application/json' })` nesta rota.

```ts
import { createServer } from 'node:http';
import { SignatureError, Webhook } from 'paydrill';

createServer(async (request, response) => {
  const rawBody = Buffer.concat(await request.toArray());
  try {
    const event = Webhook.verify({ rawBody, headers: request.headers, secret: 'whsec_sim_...' });
    if (event.type === 'charge.paid') {
      await creditOnce(event.id, event.data.object);
    }
    response.end();
  } catch (error) {
    response.writeHead(error instanceof SignatureError ? 401 : 500).end();
  }
}).listen(3000, '127.0.0.1');
```

`creditOnce` é a parte difícil: marcar o `event.id` e creditar precisam ser uma coisa só. Em banco, um índice único no evento dentro da mesma transação do crédito. `examples/loja-ts/Store.ts` mostra o jeito errado e o certo, lado a lado, e a [página do Laravel](laravel.md#3-receber-o-aviso) mostra com banco.

## 5. Responder à sonda do modo ataque

O ataque precisa saber quanto o app creditou e estornou por referência. A rota é de teste: registre só fora de produção.

```ts
import { Probe } from 'paydrill';

const probe = Probe.handler({
  secret: 'whsec_sim_...',
  lookup: async (reference) => orders.findBalance(reference),
});
app.get('/paydrill/probe', probe);
```

`lookup` devolve `{ credited, refunded }` em centavos, ou `null` para referência que o app não conhece. Pedido sem assinatura válida recebe `401` antes de `lookup` rodar. O `handler` serve em `node:http` e em Express; em outro servidor, use `Probe.respond({ target, headers, secret }, lookup)`, que devolve `{ status, body }`.

## 6. O simulador dentro do teste

Sem processo separado e com o relógio parado até você mandar:

```ts
import { test } from 'node:test';
import { PaydrillClient, SimControl } from 'paydrill';
import { Simulator } from 'paydrill/server';

test('pedido pago é creditado uma vez', async (context) => {
  const simulator = await Simulator.start({ port: 0, clock: 'manual', webhook: 'http://127.0.0.1:3000/webhooks/paydrill' });
  context.after(() => simulator.close());
  const { url, api_key: apiKey } = simulator.startLine();
  const client = new PaydrillClient({ baseUrl: url, apiKey });
  const control = new SimControl(url);

  await control.setProfile('duplicado');
  const charge = await client.charges.create({ method: 'pix', amount: 1990, reference: 'pedido-1' });
  await control.pay(charge.id);
  await control.advance('0s');
});
```

`SimControl` é o lado de fora do app: `pay`, `review`, `openDispute`, `resolveDispute`, `setProfile`, `advance`, `state` e `reset`. Com o relógio `manual`, `advance('0s')` solta os avisos que já venceram, `advance('30m')` vence um Pix e `advance('1mo')` renova uma assinatura.

## Repetir com a mesma semente

Com `--seed 42` os identificadores são os mesmos a cada subida. Se o banco do app ainda tem os eventos da vez anterior, ele descarta os novos como "já vistos", que é o certo, e nada é creditado. Zere o banco antes de repetir, ou suba sem `--seed`.
