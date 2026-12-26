import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../support/Api.ts';
import { Scene } from '../support/Scene.ts';

test('same_key_same_body_replays', async (context) => {
  const simulator = await new Scene(context).simulator();
  const api = new Api(simulator);
  const { body: charge } = await api.createCard('tok_aprovado');
  const { body: pix } = await api.createPix('para cancelar');
  const { body: card } = await api.call('GET', '/_sim/cards');
  const subscription = { card_token: 'tok_aprovado', amount: 100, interval: 'month', reference: 'plano' };

  const writes: [string, unknown][] = [
    ['/v1/charges', { method: 'pix', amount: 100, reference: 'pedido' }],
    ['/v1/tokens', { number: card.data[0].number }],
    ['/v1/refunds', { charge_id: charge.id, amount: 100 }],
    ['/v1/subscriptions', subscription],
    [`/v1/charges/${pix.id}/cancel`, {}],
  ];
  for (const [path, body] of writes) {
    const key = { 'Idempotency-Key': `chave de ${path}` };
    const first = await api.call('POST', path, body, key);
    const { hash } = simulator.state();
    const second = await api.call('POST', path, body, key);
    assert.deepEqual([second.status, second.body], [first.status, first.body], path);
    assert.ok(first.status < 300, path);
    assert.deepEqual([first.headers['idempotent-replayed'], second.headers['idempotent-replayed']], [undefined, 'true'], path);
    assert.equal(simulator.state().hash, hash, path);
  }

  const { body: created } = await api.call('POST', '/v1/subscriptions', subscription);
  const cancel = () => api.call('POST', `/v1/subscriptions/${created.id}/cancel`, {}, { 'Idempotency-Key': 'cancela' });
  assert.deepEqual([(await cancel()).body.status, (await cancel()).body.status], ['canceled', 'canceled']);
});

test('fifty_simultaneous_same_key_make_one_charge', async (context) => {
  const simulator = await new Scene(context).simulator();
  const api = new Api(simulator);
  const replies = await Promise.all(Array.from({ length: 50 }, () => api.createPix('pedido', { 'Idempotency-Key': 'uma só' })));
  assert.ok(replies.every(({ status }) => status === 201));
  assert.equal(new Set(replies.map(({ body }) => body.id)).size, 1);
  assert.equal(replies.filter(({ headers }) => headers['idempotent-replayed'] === 'true').length, 49);
  assert.equal((await api.call('GET', '/v1/charges?reference=pedido')).body.data.length, 1);

  const { body: charge } = await api.createCard('tok_aprovado');
  const refunds = await Promise.all(
    Array.from({ length: 50 }, () => api.call('POST', '/v1/refunds', { charge_id: charge.id, amount: 100 }, { 'Idempotency-Key': 'um estorno' })),
  );
  assert.equal(new Set(refunds.map(({ body }) => body.id)).size, 1);
  assert.equal((await api.call('GET', `/v1/charges/${charge.id}`)).body.amount_refunded, 100);
});

test('same_key_other_body_is_422', async (context) => {
  const api = new Api(await new Scene(context).simulator());
  const key = { 'Idempotency-Key': 'chave' };
  const { body: charge } = await api.createCard('tok_aprovado', key);
  for (const [path, body] of [['/v1/charges', { method: 'pix', amount: 1, reference: 'outro' }], ['/v1/refunds', { charge_id: charge.id }]] as const) {
    const reused = await api.call('POST', path, body, key);
    assert.deepEqual([reused.status, reused.body.error.code], [422, 'idempotency_key_reused']);
  }
  assert.equal((await api.call('GET', `/v1/charges/${charge.id}`)).body.status, 'paid');
});

test('refused_request_can_be_tried_again_with_the_same_key', async (context) => {
  const api = new Api(await new Scene(context).simulator());
  const { body: charge } = await api.createPix('pedido');
  const refund = () => api.call('POST', '/v1/refunds', { charge_id: charge.id }, { 'Idempotency-Key': 'estorno' });
  assert.equal((await refund()).status, 409);
  await api.pay(charge.id);
  assert.equal((await refund()).status, 201);
});
