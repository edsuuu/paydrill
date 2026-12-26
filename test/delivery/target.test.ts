import assert from 'node:assert/strict';
import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { DeliveryLine } from '../../src/contract.ts';
import type { Simulator } from '../../src/simulator.ts';
import { Api } from '../support/Api.ts';
import { Bench } from '../support/Bench.ts';
import { Scene } from '../support/Scene.ts';

const REMOTE = '192.0.2.1';

const lastDelivery = ({ kernel }: Simulator): DeliveryLine | undefined =>
  kernel.tape.after(0, Infinity).flatMap((line) => (line.kind === 'delivery' ? line.delivery : [])).at(-1);

/** Troca a resposta do DNS desta máquina, sem consultar rede nenhuma. */
class FakeDns {
  readonly answers: Record<string, string>;

  constructor(context: TestContext, answers: Record<string, string>) {
    this.answers = answers;
    context.mock.method(dnsPromises, 'lookup', async (hostname: string) => [this.find(hostname)]);
    context.mock.method(dns, 'lookup', (hostname: string, _options: unknown, callback: (error: null, found: dns.LookupAddress[]) => void) =>
      callback(null, [this.find(hostname)]),
    );
    syncBuiltinESMExports();
    context.after(() => {
      context.mock.restoreAll();
      syncBuiltinESMExports();
    });
  }

  private find(hostname: string): dns.LookupAddress {
    return { address: this.answers[hostname] ?? REMOTE, family: 4 };
  }
}

test('remote_endpoint_is_422', async (context) => {
  const api = new Api(await new Scene(context).simulator());
  for (const url of [`http://${REMOTE}/`, 'https://10.0.0.1/', 'http://169.254.169.254/latest', 'http://[fe80::1]/', 'http://0.0.0.0/']) {
    const reply = await api.call('POST', '/v1/webhook_endpoints', { url });
    assert.deepEqual([reply.status, reply.body.error.code, reply.body.error.param], [422, 'target_not_local', 'url'], url);
  }
  assert.equal((await api.call('GET', '/v1/webhook_endpoints')).body.data.length, 0);
});

test('allow_host_lets_it_through', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver();
  const simulator = await scene.simulator({ allowHosts: ['loja.example', REMOTE] });
  const fake = new FakeDns(context, { 'loja.example': REMOTE });
  const api = new Api(simulator);
  assert.equal((await api.call('POST', '/v1/webhook_endpoints', { url: `http://${REMOTE}/`, events: ['dispute.lost'] })).status, 201);
  const url = receiver.url.replace('127.0.0.1', 'loja.example');
  assert.equal((await api.call('POST', '/v1/webhook_endpoints', { url })).status, 201);
  assert.equal((await api.call('POST', '/v1/webhook_endpoints', { url: 'http://outra.example/' })).status, 422);

  fake.answers['loja.example'] = '127.0.0.1';
  await api.createPix('pedido');
  assert.equal((await receiver.waitFor(1))[0]?.headers.host, new URL(url).host);
});

test('redirect_is_not_followed', async (context) => {
  const scene = new Scene(context);
  const destination = await scene.receiver();
  const receiver = await scene.receiver(() => ({ status: 307, headers: { Location: destination.url } }));
  const simulator = await scene.simulator({ webhook: receiver.url, clock: 'manual' });
  await new Api(simulator).createPix('pedido');
  simulator.kernel.apply('clock.advance', { advance: '0s' });
  await context.waitFor(() => assert.equal(lastDelivery(simulator)?.attempt, 2));
  assert.equal(destination.received.length, 0);
});

test('hostname_resolving_to_remote_is_refused', async (context) => {
  const scene = new Scene(context);
  const simulator = await scene.simulator();
  const fake = new FakeDns(context, { 'fora.example': REMOTE, 'muda.example': '127.0.0.1' });
  const api = new Api(simulator);
  const refused = await api.call('POST', '/v1/webhook_endpoints', { url: 'http://fora.example/' });
  assert.deepEqual([refused.status, refused.body.error.code], [422, 'target_not_local']);

  assert.equal((await api.call('POST', '/v1/webhook_endpoints', { url: 'http://muda.example:9/' })).status, 201);
  fake.answers['muda.example'] = REMOTE;
  const startedAt = performance.now();
  await api.createPix('pedido');
  await context.waitFor(() => assert.equal(lastDelivery(simulator)?.attempt, 2));
  assert.ok(performance.now() - startedAt < 2_000, 'recusou antes de conectar, sem esperar o limite de 5 s');
});

test('journal_reopened_without_allow_host_does_not_leave_the_machine', async (context) => {
  const bench = new Bench({ mode: 'manual' });
  bench.kernel.apply('endpoint.create', { url: `http://${REMOTE}/`, events: null });
  bench.pix();
  const scene = new Scene(context);
  const journal = scene.journalPath();
  writeFileSync(journal, bench.journal);

  const simulator = await scene.simulator({ journal });
  simulator.kernel.apply('clock.advance', { advance: '0s' });
  await context.waitFor(() => assert.equal(lastDelivery(simulator)?.attempt, 2), { timeout: 1_000 });
  await simulator.close();
});
