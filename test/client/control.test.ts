import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PaydrillClient, SimControl, Webhook } from '../../src/client/index.ts';
import { Scene } from '../support/Scene.ts';

test('simulator_start_in_process_with_manual_clock', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver();
  const simulator = await scene.simulator({ clock: 'manual', webhook: receiver.url, start: '2026-01-31T12:00:00Z' });
  const { api_key: apiKey, webhook_secret: secret } = simulator.startLine();
  const client = new PaydrillClient({ baseUrl: simulator.url, apiKey });
  const control = new SimControl(simulator.url);

  const { id } = await client.charges.create({ method: 'pix', amount: 1990, reference: 'pedido' });
  assert.equal((await control.pay(id)).status, 'paid');
  assert.equal(receiver.received.length, 0);

  await control.advance('0s');
  const webhooks = await receiver.waitFor(2);
  assert.deepEqual(webhooks.map((webhook) => Webhook.verify({ ...webhook, secret }).type), ['charge.created', 'charge.paid']);
  assert.equal((await control.advance('1mo')).clock.now, '2026-02-28T12:00:00.000Z');
});

test('control_covers_payer_bank_profile_and_reset', async (context) => {
  const simulator = await new Scene(context).simulator({ clock: 'manual' });
  const client = new PaydrillClient({ baseUrl: simulator.url, apiKey: simulator.kernel.keys.api_key });
  const control = new SimControl(simulator.url);

  const review = await client.charges.create({ method: 'card', amount: 100, reference: 'a', card_token: 'tok_analise_aprova' });
  assert.equal((await control.review(review.id, 'declined')).status, 'declined');
  const paid = await client.charges.create({ method: 'card', amount: 100, reference: 'b', card_token: 'tok_aprovado' });
  const dispute = await control.openDispute(paid.id);
  assert.equal((await control.resolveDispute(dispute.id, 'lost')).status, 'lost');
  assert.equal((await client.charges.get(paid.id)).status, 'charged_back');

  assert.equal((await control.setProfile('duplicado')).profile.duplicate, 2);
  assert.deepEqual((await control.setProfile({ delay_ms: [10, 20] })).profile.delay_ms, [10, 20]);

  const { seed, counts } = await control.reset();
  assert.deepEqual([seed, counts.charges], [42, 0]);
  assert.equal((await control.reset(7)).seed, 7);
  assert.equal((await control.reset('new')).seed, (await control.state()).seed);
});

test('client_survives_another_simulator_on_the_same_port', async (context) => {
  const scene = new Scene(context);
  const first = await scene.simulator();
  const control = new SimControl(first.url);
  await control.state();
  await first.close();
  const second = await scene.simulator({ port: Number(new URL(first.url).port) });
  assert.equal(second.url, first.url);
  for (let round = 0; round < 20; round += 1) {
    await control.state();
  }
});
