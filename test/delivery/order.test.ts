import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { DeliveryLine } from '../../src/contract.ts';
import type { Simulator } from '../../src/simulator.ts';
import { Scene } from '../support/Scene.ts';

const NOTE = { attack_id: 'teste', attack: 'conferencia', round: null, message: '' } as const;

/** Emite três eventos no mesmo comando, para saírem todos com o mesmo horário. */
const emitThree = ({ kernel }: Simulator): void => {
  const { result: charge } = kernel.apply('charge.create', { method: 'card', amount: 100, reference: 'pedido', card_token: 'tok_aprovado' });
  kernel.register({
    commands: {
      'attack.note': () => {
        for (const type of ['charge.paid', 'refund.succeeded', 'charge.refunded'] as const) {
          kernel.emit(type, charge);
        }
      },
    },
  });
  kernel.apply('attack.note', NOTE);
};

const slowFirst = async (_webhook: unknown, index: number): Promise<number> => {
  await sleep(index === 0 ? 200 : 0);
  return 200;
};

const sentLines = ({ kernel }: Simulator): DeliveryLine[] =>
  kernel.tape.after(0, Infinity).flatMap((line) => (line.kind === 'delivery' && line.delivery.state === 'sent' ? line.delivery : []));

test('same_instant_events_arrive_in_sequence_order', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver(slowFirst);
  emitThree(await scene.simulator({ webhook: receiver.url }));
  const received = await receiver.waitFor(5);
  assert.deepEqual(received.map(({ event }) => event.sequence), [1, 2, 3, 4, 5]);
});

test('reorder_window_arrives_reversed_with_slow_receiver', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver(slowFirst);
  const simulator = await scene.simulator({ webhook: receiver.url, profile: 'fora-de-ordem', clock: 'manual' });
  emitThree(simulator);
  simulator.kernel.apply('clock.advance', { advance: '5s' });

  const received = await receiver.waitFor(5);
  assert.deepEqual(received.map(({ event }) => event.sequence), [5, 4, 3, 2, 1]);
  for (const [index, { receivedAt }] of received.entries()) {
    assert.ok(index === 0 || receivedAt >= (received[index - 1]?.answeredAt ?? Infinity), `o aviso ${index} saiu antes da resposta do anterior`);
  }
});

test('duplicate_copies_leave_in_parallel', async (context) => {
  const scene = new Scene(context);
  const arrived: (() => void)[] = [];
  const receiver = await scene.receiver(async () => {
    await new Promise<void>((resolve) => {
      arrived.push(resolve);
      if (arrived.length % 2 === 0) {
        arrived.forEach((release) => release());
      }
    });
    return 200;
  });
  const simulator = await scene.simulator({ webhook: receiver.url, profile: 'duplicado' });
  emitThree(simulator);

  const received = await receiver.waitFor(10, 4_000);
  assert.deepEqual(received.map(({ event }) => event.sequence), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
});

test('delivery_order_is_send_order_and_dropped_has_none', async (context) => {
  const scene = new Scene(context);
  const [receiver, other] = [await scene.receiver(), await scene.receiver()];
  const simulator = await scene.simulator({ webhook: receiver.url, profile: 'duplicado' });
  emitThree(simulator);
  await receiver.waitFor(10);
  assert.deepEqual(sentLines(simulator).map(({ delivery_order }) => delivery_order), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

  simulator.kernel.apply('endpoint.create', { url: other.url, events: ['charge.created'] });
  simulator.kernel.apply('charge.create', { method: 'pix', amount: 100, reference: 'pedido' });
  await other.waitFor(2);
  const second = simulator.deliveries.endpoints()[1]?.id;
  assert.deepEqual(sentLines(simulator).filter(({ endpoint_id }) => endpoint_id === second).map(({ delivery_order }) => delivery_order), [1, 2]);

  simulator.kernel.apply('profile.set', { profile: { ...simulator.deliveries.profile, drop: 1 } });
  simulator.kernel.apply('charge.create', { method: 'pix', amount: 100, reference: 'pedido' });
  const dropped = simulator.kernel.tape.after(0, Infinity).flatMap((line) => (line.kind === 'delivery' && line.delivery.state === 'dropped' ? line.delivery : []));
  assert.deepEqual(dropped.map(({ delivery_order }) => delivery_order), [null, null]);
});
