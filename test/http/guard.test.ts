import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { StaticFiles } from '../../src/http/StaticFiles.ts';
import { Simulator } from '../../src/simulator.ts';
import { Api } from '../support/Api.ts';
import { Ports } from '../support/Ports.ts';

let simulator: Simulator;

before(async () => {
  simulator = await Ports.open((port) => Simulator.start({ port, seed: 42 }));
});

after(() => simulator.close());

test('every_sim_write_refuses_foreign_origin_and_non_json', async () => {
  const writes = simulator.server.routes().filter(({ method, path }) => method !== 'GET' && path.startsWith('/_sim'));
  const paths = writes.map(({ path }) => path);
  assert.ok(paths.includes('/_sim/attack') && paths.includes('/_sim/charges/:id/pay'));

  const reached: string[] = [];
  for (const route of writes) {
    const original = route.handle;
    route.handle = (request) => {
      reached.push(route.path);
      return original(request);
    };
  }

  const api = new Api(simulator);
  for (const { method, path } of [...writes, { method: 'POST', path: '/_sim/rota-que-ainda-nao-existe' }]) {
    const url = path.replace(':id', 'ch_1');
    for (const origin of ['http://pagina.example', 'null', 'http://127.0.0.1:1', simulator.url.replace('http:', 'https:')]) {
      const foreign = await api.call(method, url, {}, { Origin: origin });
      assert.deepEqual([foreign.status, foreign.body.error.code], [403, 'origin_not_allowed'], `${method} ${path} ${origin}`);
    }
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonp']) {
      const plain = await api.call(method, url, {}, { 'Content-Type': type });
      assert.deepEqual([plain.status, plain.body.error.code], [415, 'unsupported_media_type'], `${method} ${path} ${type}`);
    }
    assert.equal((await api.call(method, url)).status, 415, `${method} ${path} sem corpo`);
  }
  assert.deepEqual(reached, []);
});

test('no_route_answers_501_except_attack', async (context) => {
  const own = await Ports.open((port) => Simulator.start({ port }));
  context.after(() => own.close());
  const api = new Api(own);
  const unfinished: string[] = [];
  for (const { method, path } of own.server.routes().filter((route) => route.path !== '/_sim/stream')) {
    const { status } = await api.call(method, path.replace(':id', 'ch_1'), method === 'GET' ? undefined : {});
    if (status >= 500) {
      unfinished.push(`${method} ${path} ${status}`);
    }
  }
  assert.deepEqual(unfinished, ['POST /_sim/attack 501', 'GET /_sim/attack/:id 501']);
});

test('same_origin_json_passes', async () => {
  const api = new Api(simulator);
  const { body: charge } = await api.createPix('mesma origem');
  const paid = await api.call('POST', `/_sim/charges/${charge.id}/pay`, {}, { Origin: simulator.url, Authorization: '' });
  assert.deepEqual([paid.status, paid.body.status], [200, 'paid']);
});

test('non_loopback_host_requires_key_on_sim', async (context) => {
  context.mock.method(console, 'error', () => undefined);
  const open = await Ports.open((port) => Simulator.start({ port, host: '::' }));
  context.after(() => open.close());
  open.url = `http://[::1]:${new URL(open.url).port}`;
  const api = new Api(open);

  assert.equal((await api.call('GET', '/_sim/state', undefined, { Authorization: '' })).status, 401);
  assert.equal((await api.call('POST', '/_sim/clock', { advance: '1s' }, { Authorization: '' })).status, 401);
  assert.equal((await api.call('GET', '/_sim/state')).status, 200);
});

test('every_v1_route_requires_key_except_qr_and_preflight', async () => {
  const api = new Api(simulator);
  const open: string[] = [];
  for (const { method, path } of simulator.server.routes().filter((route) => route.path.startsWith('/v1'))) {
    const reply = await api.call(method, path.replace(':id', 'ch_1'), undefined, { Authorization: 'Bearer outra' });
    if (reply.status !== 401) {
      open.push(`${method} ${path}`);
    }
  }
  assert.deepEqual(open, ['GET /v1/charges/:id/qr.svg', 'OPTIONS /v1/tokens']);
});

test('body_over_64_kb_or_invalid_is_refused', async () => {
  const api = new Api(simulator);
  assert.equal((await api.createPix('x'.repeat(70_000))).status, 413);
  for (const body of [[], 'texto', { method: 'pix', reference: 'a', amount: 10.5 }, { method: 'pix', reference: 'a', amount: '10' }, { method: 'pix', amount: 10 }]) {
    assert.equal((await api.call('POST', '/v1/charges', body)).status, 400, JSON.stringify(body));
  }
});

test('static_files_come_only_from_fixed_list', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'paydrill-'));
  context.after(() => rmSync(directory, { recursive: true }));
  mkdirSync(join(directory, 'ui/js'), { recursive: true });
  writeFileSync(join(directory, 'segredo.json'), '{}');
  writeFileSync(join(directory, 'ui/index.html'), '<p>fita</p>');
  writeFileSync(join(directory, 'ui/js/App.js'), '');
  const files = new StaticFiles(join(directory, 'ui'));

  assert.equal((await files.read('/'))?.content.toString(), '<p>fita</p>');
  assert.equal((await files.read('/js/App.js'))?.type, 'text/javascript; charset=utf-8');
  for (const path of ['/../segredo.json', '/js/../../segredo.json', '/js', '/nada.html']) {
    assert.equal(await files.read(path), null, path);
  }
});
