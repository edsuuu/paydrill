import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../support/Api.ts';
import { Scene } from '../support/Scene.ts';

const START = '2026-01-31T12:00:00.000Z';

test('advance_one_day_fires_in_due_order', async (context) => {
  const api = new Api(await new Scene(context).simulator({ clock: 'manual', start: START }));
  await api.call('POST', '/v1/subscriptions', { card_token: 'tok_aprovado', amount: 100, interval: 'day', reference: 'plano' });
  await api.call('POST', '/v1/charges', { method: 'pix', amount: 100, reference: 'pix', expires_in: 3_600 });
  await api.createCard('tok_analise_recusa');
  const { body: before } = await api.call('GET', '/v1/events');

  const { status, body: state } = await api.call('POST', '/_sim/clock', { advance: '1d' });
  assert.deepEqual([status, state.clock.now], [200, '2026-02-01T12:00:00.000Z']);
  const { body: fired } = await api.call('GET', `/v1/events?after=${before.data.length}`);
  assert.deepEqual(fired.data.map(({ type, created_at }: { type: string; created_at: string }) => [type, created_at]), [
    ['charge.declined', '2026-01-31T12:10:00.000Z'],
    ['charge.expired', '2026-01-31T13:00:00.000Z'],
    ['charge.created', '2026-02-01T12:00:00.000Z'],
    ['charge.paid', '2026-02-01T12:00:00.000Z'],
    ['subscription.renewed', '2026-02-01T12:00:00.000Z'],
  ]);
});

test('set_backwards_is_422', async (context) => {
  const api = new Api(await new Scene(context).simulator({ clock: 'manual', start: START }));
  const back = await api.call('POST', '/_sim/clock', { set: '2026-01-31T11:59:59Z' });
  assert.deepEqual([back.status, back.body.error.code], [422, 'clock_cannot_go_back']);
  for (const wrong of [{ advance: '-1d' }, { advance: '1 dia' }, { set: 'ontem' }, { mode: 'parado' }, {}, { advance: '99999d' }]) {
    assert.equal((await api.call('POST', '/_sim/clock', wrong)).status, 400, JSON.stringify(wrong));
  }
  assert.equal((await api.call('GET', '/_sim/state')).body.clock.now, START);
  assert.equal((await api.call('POST', '/_sim/clock', { set: '2026-03-01T00:00:00Z' })).body.clock.now, '2026-03-01T00:00:00.000Z');
});

test('mode_switch_keeps_time', async (context) => {
  const api = new Api(await new Scene(context).simulator({ clock: 'manual', start: START }));
  await api.call('POST', '/_sim/clock', { advance: '3h' });
  const now = Date.parse('2026-01-31T15:00:00.000Z');

  const { body: running } = await api.call('POST', '/_sim/clock', { mode: 'auto' });
  assert.ok(Date.parse(running.clock.now) - now < 1_000);
  await context.waitFor(async () => assert.ok(Date.parse((await api.call('GET', '/_sim/state')).body.clock.now) > now + 20));

  const { body: stopped } = await api.call('POST', '/_sim/clock', { mode: 'manual' });
  assert.ok(Date.parse(stopped.clock.now) - now < 2_000);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal((await api.call('GET', '/_sim/state')).body.clock.now, stopped.clock.now);
});
