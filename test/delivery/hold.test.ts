import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { DELIVERY_PROFILES } from '../../src/contract.ts';
import { Bench } from '../support/Bench.ts';
import { Scene } from '../support/Scene.ts';

const heldBench = (): Bench => {
  const bench = new Bench();
  bench.endpoint();
  bench.kernel.apply('delivery.hold', { on: true });
  return bench;
};

const eventIds = (bench: Bench): string[] => bench.kernel.allEvents().map(({ id }) => id);

test('held_deliveries_wait', () => {
  const bench = heldBench();
  bench.kernel.apply('profile.set', { profile: DELIVERY_PROFILES.nunca });
  bench.pix('um');
  bench.pix('dois');
  bench.advance('10m');
  assert.equal(bench.outbox.length, 0);
  const states = bench.kernel.tape.after(0, 100).flatMap((line) => (line.kind === 'delivery' ? line.delivery.state : []));
  assert.deepEqual(states, ['held', 'held'], 'o perfil não vale durante o ataque');

  bench.kernel.apply('delivery.hold', { on: false });
  assert.deepEqual([bench.answer(200).event.sequence, bench.answer(200).event.sequence, bench.waitingAnswer()], [1, 2, 0]);
});

test('deliveries_already_planned_are_held_too', () => {
  const bench = new Bench();
  bench.endpoint();
  bench.pix('no ar');
  bench.pix('na fila');
  bench.kernel.apply('profile.set', { profile: DELIVERY_PROFILES['fora-de-ordem'] });
  bench.pix('na janela');
  bench.kernel.apply('profile.set', { profile: DELIVERY_PROFILES.atrasado });
  bench.pix('atrasado');
  bench.kernel.apply('delivery.hold', { on: true });
  bench.answer(200);
  bench.advance('1m');
  assert.equal(bench.waitingAnswer(), 0);

  bench.kernel.apply('delivery.hold', { on: false });
  const sequences: number[] = [];
  while (bench.waitingAnswer() > 0) {
    sequences.push(bench.answer(200).event.sequence);
  }
  assert.deepEqual(sequences, [2, 3, 4]);
});

test('release_one_copy_waits_response', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver(async () => {
    await sleep(100);
    return 200;
  });
  const { kernel } = await scene.simulator({ webhook: receiver.url });
  kernel.apply('delivery.hold', { on: true });
  kernel.apply('charge.create', { method: 'card', amount: 100, reference: 'pedido', card_token: 'tok_aprovado' });
  const [created, paid] = kernel.allEvents();

  const { result: first } = kernel.apply('delivery.release', { event_id: paid?.id ?? '', copies: 1 });
  const { result: second } = kernel.apply('delivery.release', { event_id: created?.id ?? '', copies: 1 });
  assert.deepEqual([first.map(({ state }) => state), second.map(({ state }) => state)], [['sent'], ['planned']]);
  const received = await receiver.waitFor(2);
  assert.deepEqual(received.map(({ event }) => event.type), ['charge.paid', 'charge.created']);
  assert.ok((received[1]?.receivedAt ?? 0) >= (received[0]?.answeredAt ?? Infinity));
});

test('release_sends_n_copies_at_once', () => {
  const bench = heldBench();
  bench.pix();
  const [eventId = ''] = eventIds(bench);
  const { result: released } = bench.kernel.apply('delivery.release', { event_id: eventId, copies: 8 });
  assert.equal(bench.outbox.length, 8);
  assert.equal(new Set(released.map(({ id }) => id)).size, 8);
  assert.deepEqual(released.map(({ delivery_order }) => delivery_order), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(bench.kernel.apply('delivery.release', { event_id: eventId, copies: 8 }).result, [], 'o que já saiu não sai de novo');
  Bench.refuses(() => bench.kernel.apply('delivery.release', { event_id: 'evt_nada', copies: 1 }), 404, 'not_found');
});

test('refused_delivery_is_held_until_released_again', () => {
  const bench = heldBench();
  bench.pix();
  const [eventId = ''] = eventIds(bench);
  bench.kernel.apply('delivery.release', { event_id: eventId, copies: 3 });
  bench.answer(409);
  bench.answer(200);
  bench.answer(409);
  const retry = bench.kernel.tape.after(0, 100).at(-1);
  assert.deepEqual(retry?.kind === 'delivery' && [retry.delivery.state, retry.delivery.attempt], ['held', 2]);
  bench.advance('1h');
  assert.equal(bench.waitingAnswer(), 0);

  bench.kernel.apply('delivery.release', { event_id: eventId, copies: 1 });
  assert.equal(bench.waitingAnswer(), 1, 'as que falharam voltam em série');
  assert.equal(bench.answer(200).attempt, 2);
  assert.equal(bench.answer(200).attempt, 2);
  assert.equal(bench.waitingAnswer(), 0);
});

test('hold_and_release_replay_to_the_same_hash', () => {
  const bench = heldBench();
  bench.pix();
  bench.kernel.apply('delivery.release', { event_id: eventIds(bench)[0] ?? '', copies: 4 });
  bench.answer(500);
  bench.kernel.apply('delivery.hold', { on: false });
  assert.equal(Bench.reopen(bench.journal).report.hash, bench.kernel.tape.hash());
});
