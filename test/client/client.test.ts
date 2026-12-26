import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { ApiError, PaydrillClient, SimControl } from '../../src/client/index.ts';
import type { ApiErrorCode } from '../../src/client/index.ts';
import { TestCards } from '../../src/core/TestCards.ts';
import type { Route, RouteReply, RouteRequest } from '../../src/http/Route.ts';
import type { Simulator } from '../../src/simulator.ts';
import { Ports } from '../support/Ports.ts';
import { Scene } from '../support/Scene.ts';

const clientOf = (simulator: Simulator): PaydrillClient =>
  new PaydrillClient({ baseUrl: simulator.url, apiKey: simulator.kernel.keys.api_key });

/** Anota cada rota que atendeu, com a chave de idempotência que chegou. */
const spy = (context: TestContext, simulator: Simulator): { route: string; key: unknown }[] => {
  const served: { route: string; key: unknown }[] = [];
  for (const route of simulator.server.routes() as Route[]) {
    const handle = route.handle.bind(route);
    context.mock.method(route, 'handle', (request: RouteRequest): RouteReply | Promise<RouteReply> => {
      served.push({ route: `${route.method} ${route.path}`, key: request.headers['idempotency-key'] });
      return handle(request);
    });
  }
  return served;
};

const refusedWith = (code: ApiErrorCode, status: number, currentStatus?: string) => (error: unknown): true => {
  assert.ok(error instanceof ApiError, String(error));
  assert.deepEqual([error.code, error.status, error.currentStatus], [code, status, currentStatus]);
  return true;
};

test('client_covers_every_v1_route', async (context) => {
  const simulator = await new Scene(context).simulator();
  const served = spy(context, simulator);
  const client = clientOf(simulator);
  const control = new SimControl(simulator.url);

  const pix = await client.charges.create({ method: 'pix', amount: 1990, reference: 'pedido-1', expires_in: 60, metadata: { loja: 'centro' } });
  assert.deepEqual([pix.status, pix.metadata], ['pending', { loja: 'centro' }]);
  assert.match(await client.charges.qrSvg(pix.id), /^<svg/);
  assert.equal((await client.charges.cancel(pix.id)).status, 'canceled');
  assert.equal((await client.charges.get(pix.id)).status, 'canceled');
  assert.deepEqual((await client.charges.list({ reference: 'pedido-1' })).data.map(({ id }) => id), [pix.id]);

  const { id: cardToken } = await client.tokens.create({ number: TestCards.all[0]?.number ?? '' });
  const card = await client.charges.create({ method: 'card', amount: 5000, reference: 'pedido ação/2', card_token: cardToken });
  assert.equal(card.status, 'paid');
  assert.deepEqual((await client.charges.list({ reference: 'pedido ação/2' })).data.map(({ id }) => id), [card.id]);

  const refund = await client.refunds.create({ charge_id: card.id, amount: 500 });
  assert.deepEqual(await client.refunds.get(refund.id), refund);
  assert.deepEqual((await client.refunds.list({ charge_id: card.id })).data, [refund]);

  const dispute = await control.openDispute(card.id);
  assert.deepEqual(await client.disputes.get(dispute.id), dispute);
  assert.deepEqual((await client.disputes.list({ charge_id: card.id })).data, [dispute]);

  const subscription = await client.subscriptions.create({ card_token: 'tok_aprovado', amount: 990, interval: 'month', reference: 'plano' });
  assert.equal((await client.subscriptions.get(subscription.id)).status, 'active');
  assert.equal((await client.subscriptions.cancel(subscription.id)).status, 'canceled');

  const endpoint = await client.webhookEndpoints.create({ url: 'http://127.0.0.1:9/avisos', events: ['charge.paid'] });
  assert.equal(endpoint.secret, simulator.kernel.keys.webhook_secret);
  assert.equal((await client.webhookEndpoints.list()).data.length, 1);
  await client.webhookEndpoints.delete(endpoint.id);
  assert.equal((await client.webhookEndpoints.list()).data.length, 0);

  const [first, second] = (await client.events.list({ limit: 2 })).data;
  assert.deepEqual((await client.events.list({ after: 1, limit: 1 })).data, [second]);
  assert.deepEqual(await client.events.get(first?.id ?? ''), first);

  const published = simulator.server.routes().filter(({ path, method }) => path.startsWith('/v1/') && method !== 'OPTIONS');
  const reached = new Set(served.map(({ route }) => route));
  assert.deepEqual(published.map(({ method, path }) => `${method} ${path}`).filter((route) => !reached.has(route)), []);
});

test('write_methods_send_idempotency_key', async (context) => {
  const simulator = await new Scene(context).simulator();
  const served = spy(context, simulator);
  const client = clientOf(simulator);
  const writes: ((idempotencyKey: string) => Promise<{ id: string }>)[] = [
    (idempotencyKey) => client.charges.create({ method: 'pix', amount: 100, reference: 'pix' }, { idempotencyKey }),
    (idempotencyKey) => client.charges.cancel('ch_x', { idempotencyKey }),
    (idempotencyKey) => client.refunds.create({ charge_id: 'ch_x' }, { idempotencyKey }),
    (idempotencyKey) => client.subscriptions.create({ card_token: 'tok_aprovado', amount: 1, interval: 'day', reference: 'a' }, { idempotencyKey }),
    (idempotencyKey) => client.subscriptions.cancel('sub_x', { idempotencyKey }),
    (idempotencyKey) => client.webhookEndpoints.create({ url: 'http://127.0.0.1:9/' }, { idempotencyKey }),
    (idempotencyKey) => client.tokens.create({ number: TestCards.all[0]?.number ?? '' }, { idempotencyKey }),
  ];
  for (const [index, write] of writes.entries()) {
    await write(`chave-${index}`).catch(refusedWith('not_found', 404));
  }
  assert.deepEqual(served.map(({ key }) => key), writes.map((_, index) => `chave-${index}`));
  const posts = simulator.server.routes().filter(({ method, path }) => method === 'POST' && path.startsWith('/v1/'));
  assert.deepEqual(new Set(served.map(({ route }) => route)), new Set(posts.map(({ path }) => `POST ${path}`)));

  const order = { method: 'pix', amount: 1990, reference: 'pedido' } as const;
  const charges = await Promise.all(Array.from({ length: 10 }, () => client.charges.create(order, { idempotencyKey: 'pedido' })));
  assert.equal(new Set(charges.map(({ id }) => id)).size, 1);
  await assert.rejects(client.charges.create({ ...order, amount: 1 }, { idempotencyKey: 'pedido' }), refusedWith('idempotency_key_reused', 422));
});

test('api_error_carries_code_and_current_status', async (context) => {
  const simulator = await new Scene(context).simulator();
  const client = clientOf(simulator);
  const { id } = await client.charges.create({ method: 'pix', amount: 1990, reference: 'pedido' });
  await client.charges.cancel(id);
  await assert.rejects(new SimControl(simulator.url).pay(id), refusedWith('invalid_state', 409, 'canceled'));
  await assert.rejects(client.charges.create({ method: 'pix', amount: 0.5, reference: 'pedido' }), (error) => {
    assert.ok(error instanceof ApiError);
    assert.deepEqual([error.code, error.param], ['invalid_request', 'amount']);
    return true;
  });
  await assert.rejects(new PaydrillClient({ baseUrl: simulator.url, apiKey: 'errada' }).charges.list(), refusedWith('unauthorized', 401));
});

test('id_with_slash_cannot_reach_another_route', async (context) => {
  const client = clientOf(await new Scene(context).simulator());
  await assert.rejects(client.charges.get('../events'), refusedWith('not_found', 404));
});

test('silence_and_foreign_answers_become_api_error', async (context) => {
  const foreign = createServer((request, response) => {
    if (request.url?.startsWith('/v1/charges')) {
      response.writeHead(302, { Location: 'http://127.0.0.1:9/' }).end();
      return;
    }
    response.end('<html>');
  });
  const port = await Ports.listen(foreign);
  context.after(() => foreign.close());
  const client = new PaydrillClient({ baseUrl: `http://127.0.0.1:${port}/`, apiKey: 'sk' });
  await assert.rejects(client.charges.list(), refusedWith('unexpected_response', 302));
  await assert.rejects(client.events.list(), refusedWith('unexpected_response', 200));

  const nobody = new PaydrillClient({ baseUrl: 'http://127.0.0.1:9', apiKey: 'sk' });
  await assert.rejects(nobody.charges.list(), refusedWith('connection_failed', 0));
});
