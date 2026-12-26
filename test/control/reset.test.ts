import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Api } from '../support/Api.ts';
import { Bench } from '../support/Bench.ts';
import { Scene } from '../support/Scene.ts';
import { Stream } from '../support/Stream.ts';

test('reset_keeps_seed_or_takes_another', async (context) => {
  const simulator = await new Scene(context).simulator({ profile: 'duplicado' });
  const api = new Api(simulator);
  const { body: first } = await api.createPix('pedido');
  await api.call('PUT', '/_sim/profile', { name: 'nunca' });

  const { status, body: same } = await api.call('POST', '/_sim/reset', {});
  assert.deepEqual([status, same.seed, same.counts], [200, 42, { charges: 0, events: 0, deliveries: 0 }]);
  assert.equal(same.profile.duplicate, 2, 'volta às opções de subida');
  assert.equal((await api.createPix('pedido')).body.id, first.id);

  assert.equal((await api.call('POST', '/_sim/reset', { seed: 7 })).body.seed, 7);
  assert.notEqual((await api.createPix('pedido')).body.id, first.id);
  const { body: drawn } = await api.call('POST', '/_sim/reset', { seed: 'new' });
  assert.ok(![7, 42].includes(drawn.seed));
  for (const seed of [-1, 1.5, 'x', 4_294_967_296]) {
    assert.equal((await api.call('POST', '/_sim/reset', { seed })).status, 400, String(seed));
  }
  assert.equal((await api.call('GET', '/_sim/state')).body.seed, drawn.seed);
});

test('open_stream_follows_the_new_tape', async (context) => {
  const simulator = await new Scene(context).simulator();
  const api = new Api(simulator);
  const stream = await Stream.open(context, simulator);
  await api.createPix('um');
  await api.createPix('dois');
  const [, second] = await stream.waitFor(2);
  await api.call('POST', '/_sim/reset', {});
  await api.createPix('depois');
  const messages = await stream.waitFor(4);
  assert.deepEqual(messages.slice(2).map(({ event, data }) => [event, data.seq]), [['reset', undefined], ['message', 1]]);

  const late = await Stream.open(context, simulator, '/_sim/stream', { 'Last-Event-ID': second?.id ?? '' });
  assert.deepEqual((await late.waitFor(2)).map(({ event }) => event), ['reset', 'message']);
});

test('journal_can_be_downloaded_and_replayed', async (context) => {
  const scene = new Scene(context);
  const journal = scene.journalPath();
  const simulator = await scene.simulator({ journal });
  const api = new Api(simulator);
  await api.createCard('tok_aprovado');
  const { status, headers, body } = await api.call('GET', '/_sim/journal');
  assert.deepEqual([status, headers['content-disposition']], [200, 'attachment; filename="paydrill-42.jsonl"']);
  assert.equal(body, readFileSync(journal, 'utf8'));
  assert.equal(Bench.reopen(body).report.hash, simulator.state().hash);

  const without = new Api(await scene.simulator());
  const missing = await without.call('GET', '/_sim/journal');
  assert.equal(missing.status, 404);
  assert.match(missing.body.error.message, /--journal/);
});
