import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeliveryLine } from '../../src/contract.ts';
import type { Kernel } from '../../src/core/Kernel.ts';
import { Api } from '../support/Api.ts';
import { Bench } from '../support/Bench.ts';
import { Scene } from '../support/Scene.ts';

const lines = (kernel: Kernel): DeliveryLine[] =>
  kernel.tape.after(0, Infinity).flatMap((line) => (line.kind === 'delivery' ? line.delivery : []));

test('non_2xx_retries_at_1_5_30_minutes_then_fails', () => {
  const bench = new Bench({ mode: 'manual' });
  bench.endpoint();
  bench.pix('pedido', 86_400);
  bench.advance('0s');
  for (const [wait, almost] of [['1m', '59s'], ['5m', '299s'], ['30m', '1799s']] as const) {
    bench.answer(500);
    bench.advance(almost);
    assert.equal(bench.waitingAnswer(), 0, `antes de ${wait}`);
    bench.advance('1s');
    assert.equal(bench.waitingAnswer(), 1, wait);
  }
  bench.answer(302);
  bench.advance('10h');

  assert.deepEqual(bench.outbox.map(({ attempt }) => attempt), [1, 2, 3, 4]);
  assert.equal(new Set(bench.outbox.map(({ delivery_id }) => delivery_id)).size, 1);
  const last = lines(bench.kernel).at(-1);
  assert.deepEqual([last?.state, last?.attempt, last?.status, last?.anomalies], ['failed', 4, 302, ['retry']]);
});

test('failed_delivery_does_not_hold_the_next_ones', () => {
  const bench = new Bench({ mode: 'manual' });
  bench.endpoint();
  bench.pix('um');
  bench.pix('dois');
  bench.advance('0s');
  bench.answer(500);
  assert.equal(bench.answer(200).event.sequence, 2);
  bench.advance('1m');
  assert.deepEqual([bench.answer(200).event.sequence, bench.waitingAnswer()], [1, 0]);
});

test('timeout_counts_as_failure', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver(() => new Promise(() => undefined));
  const simulator = await scene.simulator({ webhook: receiver.url });
  await new Api(simulator).createPix('pedido');
  const startedAt = performance.now();
  await context.waitFor(() => assert.ok(lines(simulator.kernel).some(({ state }) => state === 'failed')), { timeout: 8_000 });

  const elapsed = performance.now() - startedAt;
  assert.ok(elapsed > 4_800, `falhou em ${elapsed} ms`);
  const [failed, next] = lines(simulator.kernel).slice(-2);
  assert.deepEqual([failed?.error, failed?.status], ['timeout', null]);
  assert.deepEqual([next?.state, next?.attempt], ['planned', 2]);
});

test('refused_connection_counts_as_failure', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver();
  const simulator = await scene.simulator({ webhook: receiver.url });
  await receiver.close();
  await new Api(simulator).createPix('pedido');
  await context.waitFor(() => assert.ok(lines(simulator.kernel).some(({ error }) => error === 'connection_failed')));
});

test('response_body_kept_to_500_bytes_as_text', async (context) => {
  const scene = new Scene(context);
  const bodies = [`<script>alert(1)</script>${'x'.repeat(10_000)}`, 'ã'.repeat(400), ''];
  const receiver = await scene.receiver((_webhook, index) => ({ status: 200, body: bodies[index] ?? '' }));
  const simulator = await scene.simulator({ webhook: receiver.url });
  const api = new Api(simulator);
  for (const reference of ['um', 'dois', 'três']) {
    await api.createPix(reference);
  }
  const answered = (): DeliveryLine[] => lines(simulator.kernel).filter(({ state }) => state === 'ok');
  await context.waitFor(() => assert.equal(answered().length, 3));

  const [script, accents, empty] = answered().map(({ response_body }) => response_body);
  assert.equal(script, bodies[0]?.slice(0, 500));
  assert.equal(accents, 'ã'.repeat(250));
  assert.equal(empty, '');
});
