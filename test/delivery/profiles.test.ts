import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeliveryLine, ProfileName } from '../../src/contract.ts';
import { DELIVERY_PROFILES } from '../../src/contract.ts';
import { Api } from '../support/Api.ts';
import { Bench } from '../support/Bench.ts';
import { Scene } from '../support/Scene.ts';

const benchWith = (profile: ProfileName, seed = 42): Bench => {
  const bench = new Bench({ seed, mode: 'manual' });
  bench.endpoint();
  bench.kernel.apply('profile.set', { profile: DELIVERY_PROFILES[profile] });
  return bench;
};

const payOne = (bench: Bench): void => {
  bench.kernel.apply('charge.pay', { charge_id: bench.pix().id });
};

const drain = (bench: Bench): number[] => {
  const sequences: number[] = [];
  while (bench.waitingAnswer() > 0) {
    sequences.push(bench.answer(200).event.sequence);
  }
  return sequences;
};

const lines = (bench: Bench): DeliveryLine[] =>
  bench.kernel.tape.after(0, Infinity).flatMap((line) => (line.kind === 'delivery' ? line.delivery : []));

test('ordered_one_delivery_in_sequence', () => {
  const bench = benchWith('ordenado');
  payOne(bench);
  payOne(bench);
  bench.advance('0s');
  assert.equal(bench.waitingAnswer(), 1);
  assert.deepEqual(drain(bench), [1, 2, 3, 4]);
  assert.ok(lines(bench).every(({ anomalies }) => anomalies.length === 0));
});

test('duplicate_same_event_id_two_delivery_ids', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver();
  const simulator = await scene.simulator({ webhook: receiver.url, profile: 'duplicado' });
  await new Api(simulator).createPix('pedido');

  const received = await receiver.waitFor(2);
  assert.equal(new Set(received.map(({ event }) => event.id)).size, 1);
  assert.equal(new Set(received.map(({ headers }) => headers['x-paydrill-delivery-id'])).size, 2);
  const [first, second] = simulator.kernel.tape.after(0, 3).flatMap((line) => (line.kind === 'delivery' ? line.delivery : []));
  assert.deepEqual([first?.anomalies, second?.anomalies], [[], ['duplicate']]);
});

test('delayed_arrives_only_after_30s_advance', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver();
  const api = new Api(await scene.simulator({ webhook: receiver.url, profile: 'atrasado', clock: 'manual' }));
  await api.createPix('pedido');
  await api.call('POST', '/_sim/clock', { advance: '29s' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(receiver.received.length, 0);

  await api.call('POST', '/_sim/clock', { advance: '1s' });
  await receiver.waitFor(1);
  const { body: tape } = await api.call('GET', '/_sim/tape');
  assert.deepEqual(tape.data.at(-1).delivery.anomalies, ['delayed']);
});

test('reorder_window_delivers_reversed', () => {
  const bench = benchWith('fora-de-ordem');
  payOne(bench);
  bench.advance('2s');
  payOne(bench);
  bench.advance('2s');
  assert.equal(bench.waitingAnswer(), 0);
  bench.advance('1s');
  assert.equal(bench.waitingAnswer(), 1, 'a segunda espera a resposta da primeira');
  assert.deepEqual(drain(bench), [4, 3, 2, 1]);
  assert.ok(lines(bench).filter(({ state }) => state === 'sent').every(({ anomalies }) => anomalies.includes('reordered')));

  const { id } = bench.pix();
  bench.advance('5s');
  assert.deepEqual(drain(bench), [5]);
  assert.deepEqual(lines(bench).at(-1)?.anomalies, [], `${id} estava sozinho na janela`);
});

test('retry_does_not_open_another_window', () => {
  const bench = benchWith('fora-de-ordem');
  bench.pix();
  bench.advance('5s');
  bench.answer(500);
  bench.advance('1m');
  assert.equal(bench.waitingAnswer(), 1);
});

test('never_marks_dropped_and_resend_delivers', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver();
  const api = new Api(await scene.simulator({ webhook: receiver.url, profile: 'nunca', clock: 'manual' }));
  await api.createPix('pedido');
  await api.call('POST', '/_sim/clock', { advance: '1d' });
  const { body: tape } = await api.call('GET', '/_sim/tape');
  const [dropped] = tape.data.flatMap((line: { delivery?: DeliveryLine }) => line.delivery ?? []);
  assert.deepEqual([dropped.state, dropped.anomalies, dropped.delivery_order], ['dropped', ['dropped'], null]);
  assert.equal(receiver.received.length, 0);

  const resent = await api.call('POST', `/_sim/deliveries/${dropped.id}/resend`, {});
  assert.deepEqual([resent.status, resent.body.state, resent.body.attempt], [200, 'sent', 1]);
  const [webhook] = await receiver.waitFor(1);
  assert.equal(webhook?.headers['x-paydrill-delivery-id'], dropped.id);
  await context.waitFor(async () => assert.equal((await api.call('GET', '/_sim/tape')).body.data.at(-1).delivery.state, 'ok'));
  assert.equal((await api.call('POST', `/_sim/deliveries/${dropped.id}/resend`, {})).body.attempt, 2);
});

test('chaos_same_seed_same_plan', () => {
  const play = (seed: number) => {
    const bench = benchWith('caos', seed);
    for (let index = 0; index < 100; index += 1) {
      payOne(bench);
      bench.advance('10s');
      drain(bench);
    }
    bench.advance('2m');
    drain(bench);
    return { hash: bench.kernel.tape.hash(), lines: lines(bench), sent: bench.outbox };
  };

  const chaos = play(42);
  assert.equal(chaos.hash, play(42).hash);
  assert.notEqual(chaos.hash, play(43).hash);
  const dropped = chaos.lines.filter(({ state }) => state === 'dropped').length;
  const duplicated = new Set(chaos.lines.filter(({ anomalies }) => anomalies.includes('duplicate')).map(({ id }) => id)).size;
  const delayed = new Set(chaos.lines.filter(({ anomalies }) => anomalies.includes('delayed')).map(({ id }) => id)).size;
  assert.ok(dropped > 10 && dropped < 60, `${dropped} descartadas de 200`);
  assert.ok(duplicated > 20 && duplicated < 80, `${duplicated} duplicadas de 200`);
  assert.ok(delayed > 25 && delayed < 100, `${delayed} atrasadas de 200`);
  assert.equal(chaos.sent.length, 200 - dropped + duplicated);
});

test('custom_profile_is_validated', async (context) => {
  const api = new Api(await new Scene(context).simulator());
  const custom = await api.call('PUT', '/_sim/profile', { duplicate: 3, delay_ms: [10, 20] });
  assert.deepEqual(custom.body.profile, {
    duplicate: 3,
    duplicate_chance: 1,
    gap_ms: 0,
    delay_ms: [10, 20],
    delay_chance: 1,
    reorder_window_ms: 0,
    drop: 0,
  });
  assert.deepEqual((await api.call('PUT', '/_sim/profile', { name: 'caos' })).body.profile, DELIVERY_PROFILES.caos);
  for (const wrong of [{}, { name: 'toString' }, { duplicates: 2 }, { duplicate: 0 }, { duplicate: 99 }, { drop: 1.5 }, { drop: '1' }, { delay_ms: 5 }, { delay_ms: [5, 1] }, { delay_ms: [1, 2, 3] }, { gap_ms: -1 }]) {
    assert.equal((await api.call('PUT', '/_sim/profile', wrong)).status, 400, JSON.stringify(wrong));
  }
  assert.deepEqual((await api.call('GET', '/_sim/state')).body.profile, DELIVERY_PROFILES.caos);
});
