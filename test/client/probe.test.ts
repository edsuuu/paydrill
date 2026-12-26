import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { Probe } from '../../src/client/index.ts';
import type { ProbeAmounts, ProbeLookup } from '../../src/client/index.ts';
import { Signature } from '../../src/delivery/Signature.ts';
import { Ports } from '../support/Ports.ts';

const SECRET = 'whsec_sim_teste';
const now = (): number => Math.floor(Date.now() / 1_000);

const signed = (target: string, { secret = SECRET, timestamp = now() } = {}): Record<string, string> => ({
  'X-Paydrill-Timestamp': String(timestamp),
  'X-Paydrill-Signature': Signature.sign(secret, timestamp, target),
});

const amounts = new Map<string, ProbeAmounts>([['pedido ação', { credited: 1990, refunded: 500 }]]);

const ask = async (target: string, headers = signed(target), lookup: ProbeLookup = (reference) => amounts.get(reference)) =>
  Probe.respond({ target, headers, secret: SECRET }, lookup);

/** Sobe a sonda como o app faria e devolve quem pergunta a ela. */
const serve = async (context: TestContext, lookup: ProbeLookup, mountedAt = '') => {
  const handler = Probe.handler({ secret: SECRET, lookup });
  const server = createServer((incoming, response) => {
    if (mountedAt !== '') {
      Object.assign(incoming, { originalUrl: incoming.url, url: incoming.url?.slice(mountedAt.length) });
    }
    void handler(incoming, response);
  });
  const port = await Ports.listen(server);
  context.after(() => server.close());
  return (path: string, headers = signed(path)) =>
    new Promise<{ status: number | undefined; body: unknown }>((resolve, reject) => {
      const outgoing = request({ host: '127.0.0.1', port, path, headers, agent: false }, async (response) => {
        const text = Buffer.concat(await response.toArray()).toString('utf8');
        resolve({ status: response.statusCode, body: JSON.parse(text) });
      });
      outgoing.on('error', reject).end();
    });
};

test('probe_answers_amounts_to_signed_request', async (context) => {
  const probe = await serve(context, async (reference) => amounts.get(reference));
  const path = `/paydrill/probe?reference=${encodeURIComponent('pedido ação')}`;
  assert.deepEqual(await probe(path), { status: 200, body: { credited: 1990, refunded: 500 } });

  const mounted = await serve(context, (reference) => amounts.get(reference), '/paydrill');
  assert.equal((await mounted(path)).status, 200);
});

test('probe_refuses_unsigned_tampered_or_stale_with_401', async () => {
  const target = '/paydrill/probe?reference=pedido';
  let lookups = 0;
  const lookup = (): null => {
    lookups += 1;
    return null;
  };
  const refused = {
    'sem assinatura': {},
    'caminho alterado': signed('/paydrill/probe?reference=outro'),
    'query a mais': signed('/paydrill/probe'),
    'segredo errado': signed(target, { secret: 'outro' }),
    'velha': signed(target, { timestamp: now() - 301 }),
    'do futuro': signed(target, { timestamp: now() + 302 }),
  };
  for (const [name, headers] of Object.entries(refused)) {
    assert.equal((await ask(target, headers, lookup)).status, 401, name);
  }
  assert.equal((await ask('/p?hold=500', signed('/p?hold=1'))).status, 401);
  assert.equal(lookups, 0);
  assert.equal((await ask(target, signed(target, { timestamp: now() - 290 }), lookup)).status, 200);
});

test('probe_unknown_reference_is_zero', async () => {
  assert.deepEqual(await ask('/paydrill/probe?reference=ninguem'), { status: 200, body: { credited: 0, refunded: 0 } });
  assert.equal((await ask('/paydrill/probe')).status, 400);
});

test('probe_hold_waits_and_caps_at_500ms', async () => {
  for (const [asked, held] of [[100, 100], [60_000, 500]] as const) {
    const start = performance.now();
    assert.deepEqual(await ask(`/p?hold=${asked}`), { status: 200, body: { held } });
    const waited = performance.now() - start;
    assert.ok(waited >= held - 5 && waited < held + 400, `${asked} levou ${waited} ms`);
  }
  assert.equal((await ask('/p?hold=-1')).status, 400);
});

test('probe_lookup_failure_is_500_and_app_stays_up', async (context) => {
  const printed = context.mock.method(console, 'error', () => undefined);
  const probe = await serve(context, () => Promise.reject(new Error('banco fora')));
  const { status, body } = await probe('/p?reference=a');
  assert.equal(status, 500);
  assert.ok(!JSON.stringify(body).includes('banco fora'));
  assert.equal(printed.mock.callCount(), 1);
  assert.equal((await probe('/p?hold=1')).status, 200);
});
