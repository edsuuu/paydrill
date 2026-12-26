import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../support/Api.ts';
import { Scene } from '../support/Scene.ts';
import { Stream } from '../support/Stream.ts';

test('line_reaches_sse_under_one_second', async (context) => {
  const simulator = await new Scene(context).simulator();
  const api = new Api(simulator);
  await api.createPix('antes de abrir');
  const stream = await Stream.open(context, simulator);
  const startedAt = performance.now();
  const { body: charge } = await api.createPix('<script>alert(1)</script>');
  const [message] = await stream.waitFor(1, 1_000);
  assert.ok(performance.now() - startedAt < 1_000);
  assert.deepEqual([message?.event, message?.data.seq, message?.data.kind], ['message', 2, 'event']);
  assert.deepEqual(message?.data.event.data.object, charge);
});

test('last_event_id_resumes', async (context) => {
  const simulator = await new Scene(context).simulator();
  const api = new Api(simulator);
  const first = await Stream.open(context, simulator, '/_sim/stream?after=0');
  await api.createPix('um');
  await api.createPix('dois');
  const [, second] = await first.waitFor(2);
  first.close();
  await api.createPix('três');
  await api.createPix('quatro');

  const resumed = await Stream.open(context, simulator, '/_sim/stream?after=0', { 'Last-Event-ID': second?.id ?? '' });
  await api.createPix('cinco');
  const messages = await resumed.waitFor(3);
  assert.deepEqual(messages.map(({ event, data }) => [event, data.seq]), [['message', 3], ['message', 4], ['message', 5]]);
});

test('id_from_another_session_gets_reset_and_whole_tape', async (context) => {
  const simulator = await new Scene(context).simulator();
  await new Api(simulator).createPix('um');
  for (const id of ['outra-900', 'lixo', '1']) {
    const stream = await Stream.open(context, simulator, '/_sim/stream', { 'Last-Event-ID': id });
    const messages = await stream.waitFor(2);
    assert.deepEqual(messages.map(({ event, data }) => [event, data.seq]), [['reset', undefined], ['message', 1]], id);
  }
});

test('tape_pages_by_after_and_limit', async (context) => {
  const api = new Api(await new Scene(context).simulator());
  for (const reference of ['um', 'dois', 'três']) {
    await api.createPix(reference);
  }
  const { body: page } = await api.call('GET', '/_sim/tape?after=1&limit=1');
  assert.deepEqual([page.object, page.simulation, page.data.map(({ seq }: { seq: number }) => seq)], ['list', true, [2]]);
  assert.equal((await api.call('GET', '/_sim/tape')).body.data.length, 3);
  for (const wrong of ['after=-1', 'after=x', 'limit=99999', 'limit=1.5']) {
    assert.equal((await api.call('GET', `/_sim/tape?${wrong}`)).status, 400, wrong);
  }
});

test('events_and_endpoints_can_be_listed_and_deleted', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver();
  const simulator = await scene.simulator({ clock: 'manual' });
  const api = new Api(simulator);
  const { body: endpoint } = await api.call('POST', '/v1/webhook_endpoints', { url: receiver.url });
  assert.deepEqual((await api.call('GET', '/v1/webhook_endpoints')).body.data, [endpoint]);
  await api.createPix('um');
  await api.createPix('dois');
  const { body: events } = await api.call('GET', '/v1/events?limit=1');
  assert.deepEqual(events.data.map(({ sequence }: { sequence: number }) => sequence), [1]);
  assert.deepEqual((await api.call('GET', `/v1/events/${events.data[0].id}`)).body, events.data[0]);
  assert.equal((await api.call('GET', '/v1/events/evt_nada')).status, 404);

  assert.equal((await api.call('DELETE', `/v1/webhook_endpoints/${endpoint.id}`)).body.id, endpoint.id);
  assert.equal((await api.call('DELETE', `/v1/webhook_endpoints/${endpoint.id}`)).status, 404);
  await api.call('POST', '/_sim/clock', { advance: '1d' });
  await api.createPix('três');
  const { body: tape } = await api.call('GET', '/_sim/tape');
  const states = tape.data.flatMap(({ delivery }: { delivery?: { state: string } }) => delivery?.state ?? []);
  assert.deepEqual(states, ['planned', 'planned', 'dropped', 'dropped']);
  assert.equal(receiver.received.length, 0);
});

test('endpoint_deleted_with_delivery_in_the_air', async (context) => {
  const errors = context.mock.method(console, 'error', () => undefined);
  const scene = new Scene(context);
  let answer = (_status: number): void => undefined;
  const receiver = await scene.receiver(() => new Promise<number>((resolve) => { answer = resolve; }));
  const simulator = await scene.simulator({ webhook: receiver.url });
  const api = new Api(simulator);
  await api.createPix('pedido');
  await receiver.waitFor(1);
  await api.call('DELETE', `/v1/webhook_endpoints/${simulator.deliveries.endpoints()[0]?.id}`);
  answer(500);
  await context.waitFor(async () => assert.equal((await api.call('GET', '/_sim/tape')).body.data.at(-1).delivery.state, 'failed'));
  assert.equal(errors.mock.callCount(), 0);
});
