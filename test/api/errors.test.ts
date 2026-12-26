import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../support/Api.ts';
import { Scene } from '../support/Scene.ts';

test('every_refusal_has_code_message_and_simulation', async (context) => {
  const api = new Api(await new Scene(context).simulator());
  const { body: paid } = await api.createCard('tok_aprovado');
  const { body: pix } = await api.createPix('pedido');
  const subscription = { card_token: 'tok_aprovado', amount: 100, reference: 'plano' };

  const cases: [string, string, unknown, number, string, string?][] = [
    ['POST', '/v1/charges', { method: 'boleto', amount: 1, reference: 'a' }, 400, 'invalid_request', 'method'],
    ['POST', '/v1/charges', { method: 'card', amount: 1, reference: 'a' }, 400, 'invalid_request', 'card_token'],
    ['POST', '/v1/charges', { method: 'pix', amount: 1, reference: 'a', expires_in: 0 }, 400, 'invalid_request', 'expires_in'],
    ['POST', '/v1/refunds', {}, 400, 'invalid_request', 'charge_id'],
    ['POST', '/v1/refunds', { charge_id: paid.id, amount: 1.5 }, 400, 'invalid_request', 'amount'],
    ['POST', '/v1/refunds', { charge_id: paid.id, amount: 1991 }, 422, 'refund_exceeds_balance', 'amount'],
    ['POST', '/v1/refunds', { charge_id: 'ch_nada' }, 404, 'not_found'],
    ['POST', '/v1/subscriptions', { ...subscription, interval: 'year' }, 400, 'invalid_request', 'interval'],
    ['GET', '/v1/charges/ch_nada', undefined, 404, 'not_found'],
    ['GET', '/v1/refunds/re_nada', undefined, 404, 'not_found'],
    ['GET', '/v1/disputes/dp_nada', undefined, 404, 'not_found'],
    ['GET', '/v1/subscriptions/sub_nada', undefined, 404, 'not_found'],
    ['GET', `/v1/charges/${paid.id}/qr.svg`, undefined, 404, 'not_found'],
    ['GET', '/v1/rota-que-nao-existe', undefined, 404, 'not_found'],
    ['POST', `/_sim/charges/${pix.id}/review`, { outcome: 'talvez' }, 400, 'invalid_request', 'outcome'],
    ['POST', `/_sim/charges/${pix.id}/dispute`, {}, 400, 'invalid_request', 'charge_id'],
    ['POST', '/_sim/disputes/dp_nada/resolve', { outcome: 'won' }, 404, 'not_found'],
  ];
  for (const [method, path, body, status, code, param] of cases) {
    const reply = await api.call(method, path, body);
    const label = `${method} ${path}`;
    assert.deepEqual([reply.status, reply.body.error.code, reply.body.error.param], [status, code, param], label);
    assert.ok(reply.body.simulation === true && reply.body.error.message.length > 10, label);
  }
});

test('invalid_state_carries_current_status', async (context) => {
  const api = new Api(await new Scene(context).simulator());
  const { body: paid } = await api.createCard('tok_aprovado');
  const { body: declined } = await api.createCard('tok_recusado_saldo');
  for (const [path, body, current] of [
    [`/v1/charges/${paid.id}/cancel`, {}, 'paid'],
    [`/_sim/charges/${paid.id}/pay`, {}, 'paid'],
    [`/_sim/charges/${paid.id}/review`, { outcome: 'paid' }, 'paid'],
    ['/v1/refunds', { charge_id: declined.id }, 'declined'],
  ] as const) {
    const { status, body: refusal } = await api.call('POST', path, body);
    assert.deepEqual([status, refusal.error.code, refusal.error.current_status], [409, 'invalid_state', current], path);
  }
});

test('whole_life_of_a_card_through_the_api', async (context) => {
  const api = new Api(await new Scene(context).simulator());
  const { body: reviewing } = await api.createCard('tok_analise_recusa');
  const { body: approved } = await api.call('POST', `/_sim/charges/${reviewing.id}/review`, { outcome: 'paid' });
  assert.equal(approved.status, 'paid');

  const refund = await api.call('POST', '/v1/refunds', { charge_id: approved.id, amount: 990 });
  assert.equal(refund.status, 201);
  assert.deepEqual((await api.call('GET', `/v1/refunds/${refund.body.id}`)).body, refund.body);
  const dispute = await api.call('POST', `/_sim/charges/${approved.id}/dispute`, {});
  assert.deepEqual([dispute.status, dispute.body.amount], [201, 1000]);
  assert.equal((await api.call('POST', `/_sim/disputes/${dispute.body.id}/resolve`, { outcome: 'lost' })).body.status, 'lost');

  assert.equal((await api.call('GET', `/v1/charges/${approved.id}`)).body.status, 'charged_back');
  assert.equal((await api.call('GET', `/v1/disputes/${dispute.body.id}`)).body.version, 2);
  assert.equal((await api.call('GET', `/v1/disputes?charge_id=${approved.id}`)).body.data.length, 1);
  assert.equal((await api.call('GET', `/v1/refunds?charge_id=${approved.id}`)).body.data.length, 1);
  assert.equal((await api.call('GET', '/v1/refunds?charge_id=ch_nada')).body.data.length, 0);

  const { status, body: subscription } = await api.call('POST', '/v1/subscriptions', {
    card_token: 'tok_aprovado',
    amount: 2990,
    interval: 'month',
    reference: 'plano',
  });
  assert.deepEqual([status, subscription.status], [201, 'active']);
  assert.equal((await api.call('POST', `/v1/subscriptions/${subscription.id}/cancel`, {})).body.status, 'canceled');
  assert.equal((await api.call('GET', `/v1/subscriptions/${subscription.id}`)).body.next_charge_at, null);
});
