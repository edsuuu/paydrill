import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import vectors from '../fixtures/signature-vectors.json' with { type: 'json' };
import manifest from '../package.json' with { type: 'json' };
import { SignatureError, Webhook } from '../src/client/index.ts';
import { VERSION } from '../src/contract.ts';
import type { StartLine } from '../src/contract.ts';
import { BrCode } from '../src/core/BrCode.ts';
import { Simulator } from '../src/simulator.ts';
import type { StartOptions } from '../src/simulator.ts';
import { SimulatorOptions } from '../src/SimulatorOptions.ts';
import { Api } from './support/Api.ts';
import { Bench } from './support/Bench.ts';
import { Ports } from './support/Ports.ts';
import { Receiver } from './support/Receiver.ts';
import type { Answer } from './support/Receiver.ts';

class Scene {
  private readonly context: TestContext;

  constructor(context: TestContext) {
    this.context = context;
  }

  async simulator(options: StartOptions = {}): Promise<Simulator> {
    const simulator = await Ports.open((port) => Simulator.start({ port, seed: 42, ...options }));
    this.context.after(() => simulator.close());
    return simulator;
  }

  async receiver(answer?: Answer): Promise<Receiver> {
    const receiver = await Receiver.start(answer);
    this.context.after(() => receiver.close());
    return receiver;
  }

  journalPath(): string {
    const directory = mkdtempSync(join(tmpdir(), 'paydrill-'));
    this.context.after(() => rmSync(directory, { recursive: true }));
    return join(directory, 'sessao.jsonl');
  }

  /** Sobe o CLI como processo, lê a primeira linha e encerra. */
  async firstLine(args: string[]): Promise<StartLine> {
    const cli = new URL('../src/cli.ts', import.meta.url).pathname;
    const child = spawn(process.execPath, [cli, ...args, '--port', Ports.range()], { stdio: ['ignore', 'pipe', 'inherit'] });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        return JSON.parse(line);
      }
      throw new Error('O processo saiu sem imprimir a primeira linha.');
    } finally {
      child.kill('SIGTERM');
      assert.equal(await exited, 0);
    }
  }
}

test('simultaneous_120_requests_40_keys_make_40_charges_and_replay_matches', async (context) => {
  const scene = new Scene(context);
  const journal = scene.journalPath();
  const simulator = await scene.simulator({ journal });
  const api = new Api(simulator);

  const replies = await Promise.all(
    Array.from({ length: 120 }, (_, index) => {
      const order = `pedido-${index % 40}`;
      return api.createPix(order, { 'Idempotency-Key': order });
    }),
  );
  assert.ok(replies.every(({ status }) => status === 201));
  assert.equal(replies.filter(({ headers }) => headers['idempotent-replayed'] === 'true').length, 80);
  assert.equal(new Set(replies.map(({ body }) => body.id)).size, 40);
  assert.equal(new Set(replies.map(({ body }) => `${body.reference} ${body.id}`)).size, 40);

  const reused = await api.createPix('outro pedido', { 'Idempotency-Key': 'pedido-0' });
  assert.deepEqual([reused.status, reused.body.error.code], [422, 'idempotency_key_reused']);

  const { body: state } = await api.call('GET', '/_sim/state');
  assert.equal(state.counts.charges, 40);
  await simulator.close();
  const { report } = Bench.reopen(readFileSync(journal, 'utf8'));
  assert.deepEqual(report, { commands: 40, checkpoints: 1, hash: state.hash, diverged: null });
});

test('pix_paid_delivers_signed_webhook_that_verifies', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver();
  const simulator = await scene.simulator();
  const api = new Api(simulator);
  const { status, body: endpoint } = await api.call('POST', '/v1/webhook_endpoints', { url: receiver.url });
  assert.equal(status, 201);

  const { body: charge } = await api.createPix('pedido-123');
  assert.equal(charge.status, 'pending');
  assert.equal(charge.simulation, true);
  assert.equal(charge.pix.qr_svg_url, `${simulator.url}/v1/charges/${charge.id}/qr.svg`);
  assert.equal(BrCode.crc16('123456789'), '29B1');
  assert.equal(charge.pix.copy_paste.slice(-4), BrCode.crc16(charge.pix.copy_paste.slice(0, -4)));
  assert.match(charge.pix.copy_paste, /540519\.90/);

  const qr = await api.call('GET', new URL(charge.pix.qr_svg_url).pathname, undefined, { Authorization: '' });
  assert.equal(qr.headers['content-type'], 'image/svg+xml; charset=utf-8');
  assert.match(qr.body, /^<svg .*SIMULAÇÃO/s);

  assert.equal((await api.pay(charge.id)).body.status, 'paid');
  const again = await api.pay(charge.id);
  assert.deepEqual([again.status, again.body.error.current_status], [409, 'paid']);

  const received = await receiver.waitFor(2);
  assert.deepEqual(received.map(({ event }) => [event.sequence, event.type]), [[1, 'charge.created'], [2, 'charge.paid']]);
  for (const { rawBody, headers } of received) {
    const event = Webhook.verify({ rawBody, headers, secret: endpoint.secret });
    assert.equal(event.id, headers['x-paydrill-event-id']);
    assert.equal(headers['x-paydrill-simulation'], 'true');
    assert.equal(headers['x-paydrill-attempt'], '1');
  }
  assert.deepEqual(received[1]?.event.data.object, (await api.call('GET', `/v1/charges/${charge.id}`)).body);
});

test('pix_expires_when_clock_passes', async (context) => {
  const simulator = await new Scene(context).simulator();
  const api = new Api(simulator);
  const { body: charge } = await api.createPix('vence');
  assert.equal((await api.call('POST', '/_sim/clock', { advance: '31m' })).status, 200);

  const late = await api.pay(charge.id);
  assert.deepEqual([late.status, late.body.error.code, late.body.error.current_status], [409, 'invalid_state', 'expired']);

  const { body: quick } = await api.call('POST', '/v1/charges', { method: 'pix', amount: 1, reference: 'sozinho', expires_in: 1 });
  await context.waitFor(() => assert.equal(simulator.kernel.charges.get(quick.id).status, 'expired'), { timeout: 3_000 });
});

test('tampered_body_or_old_timestamp_is_rejected', () => {
  for (const { name, secret, timestamp, body, signature, now, error } of vectors) {
    const verify = () =>
      Webhook.verify({
        rawBody: body,
        headers: { 'X-paydrill-Signature': signature, 'X-paydrill-Timestamp': String(timestamp) },
        secret,
        now,
      });
    if (error === null) {
      assert.equal(verify().type, 'charge.paid', name);
    } else {
      assert.throws(verify, (thrown) => thrown instanceof SignatureError && thrown.reason === error, name);
    }
  }
  assert.throws(
    () => Webhook.verify({ rawBody: '{}', headers: {}, secret: 'whsec_sim_teste' }),
    (thrown) => thrown instanceof SignatureError && thrown.reason === 'missing_header',
  );
});

test('host_header_from_elsewhere_is_refused', async (context) => {
  const simulator = await new Scene(context).simulator();
  const { port } = new URL(simulator.url);
  const statusFor = (host: string): Promise<number | undefined> =>
    new Promise((resolve, reject) => {
      httpRequest({ host: '127.0.0.1', port, path: '/health', headers: { Host: host }, agent: false }, (response) => {
        response.resume();
        resolve(response.statusCode);
      })
        .on('error', reject)
        .end();
    });

  assert.equal(await statusFor(`127.0.0.1:${port}`), 200);
  assert.equal(await statusFor(`localhost:${port}`), 200);
  for (const host of [`pagina.example:${port}`, '127.0.0.1.pagina.example', '10.0.0.1']) {
    assert.equal(await statusFor(host), 403, host);
  }
});

test('no_seed_draws_and_prints_one', async (context) => {
  const scene = new Scene(context);
  const drawn = [await scene.firstLine([]), await scene.firstLine([])];
  assert.notEqual(drawn[0]?.seed, drawn[1]?.seed);

  const [fixed, repeated] = [await scene.firstLine(['--seed', '42']), await scene.firstLine(['serve', '--seed', '42'])];
  assert.deepEqual(Object.keys(fixed), ['url', 'api_key', 'publishable_key', 'webhook_secret', 'seed']);
  assert.deepEqual({ ...fixed, url: '' }, { ...repeated, url: '' });
  for (const key of [fixed.api_key, fixed.publishable_key, fixed.webhook_secret]) {
    assert.match(key, /_sim_/);
  }
});

test('every_start_option_reaches_simulator_options', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver();
  const journal = scene.journalPath();
  const simulator = await scene.simulator({
    seed: '7',
    journal,
    webhook: receiver.url,
    profile: 'duplicado',
    clock: 'manual',
    start: '2026-01-31T12:00:00Z',
    host: '127.0.0.1',
    allowHosts: ['Loja.Test'],
  });

  const { ports, webhook, ...options } = simulator.options;
  assert.ok(ports.from <= ports.to);
  assert.equal(webhook?.href, receiver.url);
  assert.deepEqual(options, {
    seed: 7,
    journal,
    profile: 'duplicado',
    clock: 'manual',
    start: Date.UTC(2026, 0, 31, 12),
    host: '127.0.0.1',
    allowHosts: ['loja.test'],
  });
  const state = simulator.state();
  assert.deepEqual([state.clock.mode, state.clock.now, state.endpoints.length], ['manual', '2026-01-31T12:00:00.000Z', 1]);
  assert.equal(state.profile.duplicate, 2);

  for (const wrong of [{ port: '4499-4490' }, { port: 'x' }, { port: 70_000 }, { seed: -1 }, { seed: '1.5' }, { profile: 'toString' }, { clock: 'x' }, { start: 'ontem' }, { webhook: 'ftp://127.0.0.1' }, { journal: '' }]) {
    assert.throws(() => new SimulatorOptions(wrong), { name: 'UsageError' }, JSON.stringify(wrong));
  }
  assert.equal(VERSION, manifest.version);
});

test('second_delivery_waits_first_response', async (context) => {
  const scene = new Scene(context);
  const receiver = await scene.receiver(async (_webhook, index) => {
    if (index === 0) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return 200;
  });
  const simulator = await scene.simulator({ webhook: receiver.url });
  const api = new Api(simulator);
  await Promise.all([api.createPix('um'), api.createPix('dois')]);

  const [first, second] = await receiver.waitFor(2);
  assert.ok(first?.answeredAt && second);
  assert.ok(second.receivedAt >= first.answeredAt, 'a segunda saiu antes da resposta da primeira');
  const orders = simulator.kernel.tape
    .after(0, 100)
    .flatMap((line) => (line.kind === 'delivery' && line.delivery.state === 'sent' ? line.delivery.delivery_order : []));
  assert.deepEqual(orders, [1, 2]);
});

test('remote_endpoint_is_refused', async (context) => {
  const api = new Api(await new Scene(context).simulator());
  for (const url of ['http://192.0.2.1/', 'http://0.0.0.0:4490/', 'http://[::ffff:192.0.2.1]/', 'http://nao-existe.invalid/']) {
    const reply = await api.call('POST', '/v1/webhook_endpoints', { url });
    assert.deepEqual([reply.status, reply.body.error.code], [422, 'target_not_local'], url);
  }
});

test('reset_starts_clean_session_in_same_journal', async (context) => {
  const scene = new Scene(context);
  const journal = scene.journalPath();
  const simulator = await scene.simulator({ journal, clock: 'manual', start: '2026-01-31T12:00:00Z' });
  const create = () => simulator.kernel.apply('charge.create', { method: 'pix', amount: 100, reference: 'pedido' }).result.id;
  const first = create();
  const { hash } = simulator.state();

  simulator.reset();
  assert.equal(simulator.state().counts.charges, 0);
  assert.equal(create(), first);
  assert.equal(simulator.state().hash, hash);
  await simulator.close();
  assert.equal(Bench.reopen(readFileSync(journal, 'utf8')).report.hash, hash);
});
