import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { AttackConfig } from '../../src/attack/AttackConfig.ts';
import { Api } from '../support/Api.ts';
import { Bench } from '../support/Bench.ts';
import { Scene } from '../support/Scene.ts';

const CLI = new URL('../../src/cli.ts', import.meta.url).pathname;
const BASE = {
  target: 'http://127.0.0.1:4499',
  checkout: { path: '/checkout', body: { cart: '{{run}}' } },
  refund: { path: '/orders/{{reference}}/refund', body: { amount: '{{partial}}', id: '{{run}}' } },
  probe: { path: '/probe' },
};

interface Outcome {
  code: number;
  output: string;
}

class Cli {
  static attack(context: TestContext, config: object, args: string[] = [], env: Record<string, string> = {}): Promise<Outcome> {
    const directory = mkdtempSync(join(tmpdir(), 'paydrill-'));
    context.after(() => rmSync(directory, { recursive: true }));
    const path = join(directory, 'ataque.json');
    writeFileSync(path, JSON.stringify(config));
    return new Promise((resolve) => {
      execFile(process.execPath, [CLI, 'attack', '--config', path, ...args], { env: { ...process.env, ...env } }, (error, stdout, stderr) => {
        resolve({ code: Number(error?.code ?? 0), output: stdout + stderr });
      });
    });
  }
}

test('remote_target_is_refused_with_64', async (context) => {
  const simulator = await new Scene(context).simulator();
  const remote = { ...BASE, target: 'http://example.com' };
  const { code, output } = await Cli.attack(context, remote, ['--sim', simulator.url]);
  assert.equal(code, 64);
  assert.match(output, /não é desta máquina/);
  assert.equal(simulator.deliveries.holding, false);

  const reply = await new Api(simulator).call('POST', '/_sim/attack', { config: remote });
  assert.deepEqual([reply.status, reply.body.error.code], [422, 'target_not_local']);
  assert.equal(simulator.kernel.tape.after(0, 10).length, 0);
});

test('unreachable_simulator_is_64_never_1', async (context) => {
  assert.equal((await Cli.attack(context, BASE, ['--sim', 'http://127.0.0.1:1'])).code, 64);
});

test('parallel_above_64_is_refused', async (context) => {
  Bench.refuses(() => new AttackConfig({ ...BASE, parallel: 65 }, {}), 400, 'invalid_request');
  Bench.refuses(() => new AttackConfig({ ...BASE, parallel: 1 }, {}), 400, 'invalid_request');
  assert.equal((await Cli.attack(context, BASE, ['--parallel', '65'])).code, 64);
});

test('missing_refund_marks_attack_not_configured', () => {
  const { refund: _, ...withoutRefund } = BASE;
  const config = new AttackConfig(withoutRefund, {});
  assert.match(config.missing('estorno-duplo') ?? '', /não tem refund/);
  assert.equal(config.missing('aviso-duplicado'), null);
});

test('refund_without_run_marks_attack_not_configured', () => {
  const config = new AttackConfig({ ...BASE, refund: { path: '/refund/{{reference}}', body: { amount: '{{partial}}' } } }, {});
  assert.match(config.missing('estorno-duplo') ?? '', /não leva \{\{run\}\}/);
  const byHeader = new AttackConfig({ ...BASE, refund: { path: '/refund', headers: { 'Idempotency-Key': '{{run}}' } } }, {});
  assert.equal(byHeader.missing('estorno-duplo'), null);
});

test('checkout_without_run_marks_double_charge_not_configured', () => {
  const config = new AttackConfig({ ...BASE, checkout: { path: '/checkout' } }, {});
  assert.match(config.missing('cobranca-dupla') ?? '', /não leva \{\{run\}\}/);
  assert.equal(new AttackConfig(BASE, {}).missing('cobranca-dupla'), null);
});

test('lone_placeholder_keeps_number_type', () => {
  const body = { amount: '{{partial}}', note: 'estorno de {{partial}}', list: [{ id: '{{run}}' }], fixed: 1, off: null };
  const config = new AttackConfig({ ...BASE, refund: { path: '/orders/{{reference}}/refund', body } }, {});
  assert.deepEqual(config.refundFor({ run: 'r1', reference: 'a/b c', partial: 500 }), {
    method: 'POST',
    path: '/orders/a%2Fb%20c/refund',
    headers: {},
    body: { amount: 500, note: 'estorno de 500', list: [{ id: 'r1' }], fixed: 1, off: null },
  });
});

test('env_placeholder_resolves_and_missing_variable_is_64', async (context) => {
  const withToken = { ...BASE, checkout: { ...BASE.checkout, headers: { Authorization: 'Bearer {{env.LOJA_TOKEN}}' } } };
  assert.deepEqual(AttackConfig.envNames(withToken), ['LOJA_TOKEN']);
  const config = new AttackConfig(withToken, { LOJA_TOKEN: 'segredo' });
  assert.deepEqual(config.checkoutFor({ run: 'r1' }).headers, { Authorization: 'Bearer segredo' });
  assert.doesNotMatch(JSON.stringify(config.settings), /segredo/);

  const { code, output } = await Cli.attack(context, withToken);
  assert.equal(code, 64);
  assert.match(output, /LOJA_TOKEN/);
  Bench.refuses(() => new AttackConfig({ ...BASE, checkout: { path: '/checkout', body: { token: '{{env.LOJA_TOKEN}}' } } }, { LOJA_TOKEN: 'x' }), 400, 'invalid_request');
  Bench.refuses(() => new AttackConfig(withToken, { LOJA_TOKEN: 'a\r\nX-Outro: b' }), 400, 'invalid_request');
});

test('settle_and_wait_have_defaults_and_ceilings', () => {
  const { settle_ms: settle, wait_ms: wait, rounds, parallel, attacks } = new AttackConfig(BASE, {}).settings;
  assert.deepEqual([settle, wait, rounds, parallel, attacks.length], [250, 5_000, 30, 8, 4]);
  for (const wrong of [{ settle_ms: 5_001 }, { wait_ms: 30_001 }, { rounds: 201 }, { rounds: 0 }, { settle_ms: -1 }, { wait_ms: '5000' }]) {
    Bench.refuses(() => new AttackConfig({ ...BASE, ...wrong }, {}), 400, 'invalid_request');
  }
});

test('mistakes_in_the_file_are_refused', () => {
  const wrong = [
    null,
    [],
    { ...BASE, round: 3 },
    { ...BASE, target: 'http://127.0.0.1:4499/loja' },
    { ...BASE, target: 'file:///etc/hosts' },
    { ...BASE, probe: undefined },
    { ...BASE, checkout: { path: 'checkout' } },
    { ...BASE, checkout: { path: '/checkout', body: '{{reference}}' } },
    { ...BASE, checkout: { path: '/checkout', body: '{{rum}}' } },
    { ...BASE, checkout: { path: '/checkout', headers: { 'Com espaço': 'x' } } },
    { ...BASE, checkout: { path: '/checkout', headers: { Numero: 1 } } },
    { ...BASE, attacks: ['outro'] },
  ];
  for (const config of wrong) {
    Bench.refuses(() => new AttackConfig(config, {}), 400, 'invalid_request');
  }
});
