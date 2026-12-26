import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { AttackName, AttackReport } from '../../src/contract.ts';
import { Simulator } from '../../src/simulator.ts';
import type { StartOptions } from '../../src/simulator.ts';
import { Api } from '../support/Api.ts';
import { Bench } from '../support/Bench.ts';
import { Ports } from '../support/Ports.ts';
import { Scene } from '../support/Scene.ts';
import { VictimApp } from './VictimApp.ts';
import type { VictimOptions } from './VictimApp.ts';

interface BattleOptions {
  victim?: VictimOptions;
  attacks?: AttackName[];
  config?: object;
  start?: StartOptions;
  env?: Record<string, string>;
}

/** Simulador, app e um ataque curto pela mesma rota que a tela e o CLI usam. */
class Battle {
  readonly simulator: Simulator;
  readonly app: VictimApp;

  constructor(simulator: Simulator, app: VictimApp) {
    this.simulator = simulator;
    this.app = app;
    app.connect(simulator);
  }

  static async fight(context: TestContext, { victim, attacks, config, start, env }: BattleOptions = {}): Promise<{ battle: Battle; report: AttackReport }> {
    const battle = new Battle(await new Scene(context).simulator(start), await VictimApp.start(context, victim));
    return { battle, report: await battle.attack({ ...(attacks && { attacks }), ...config }, env) };
  }

  async begin(config: object = {}, env: Record<string, string> = {}): Promise<AttackReport> {
    const reply = await new Api(this.simulator).call('POST', '/_sim/attack', { config: { ...this.config(), ...config }, env });
    assert.equal(reply.status, 202, JSON.stringify(reply.body));
    return reply.body;
  }

  async attack(config: object = {}, env: Record<string, string> = {}): Promise<AttackReport> {
    const { id } = await this.begin(config, env);
    const api = new Api(this.simulator);
    for (;;) {
      const { body: report } = await api.call('GET', `/_sim/attack/${id}`);
      if (report.state === 'finished') {
        assert.equal(this.simulator.deliveries.holding, false);
        return report;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  config(): object {
    return {
      target: this.app.url,
      checkout: { path: '/checkout', body: { cart: '{{run}}' } },
      refund: { path: '/refund', body: { reference: '{{reference}}', amount: '{{partial}}', id: '{{run}}' } },
      probe: { path: '/probe' },
      rounds: 2,
      parallel: 6,
      settle_ms: 60,
      wait_ms: 500,
    };
  }

  static expect(report: AttackReport, code: number, verdict: RegExp): void {
    assert.deepEqual([report.exit_code, verdict.test(report.verdict ?? '')], [code, true], JSON.stringify(report, null, 1));
    assert.doesNotMatch(JSON.stringify(report), /segur[oa]\b/i);
  }
}

test('serial_app_is_inconclusive', async (context) => {
  const { battle, report } = await Battle.fight(context, { victim: { serial: true } });
  Battle.expect(report, 2, /atende um pedido por vez.*PHP_CLI_SERVER_WORKERS=8 php artisan serve --no-reload/);
  assert.equal(battle.app.requestsTo('/checkout').length, 1);
});

test('probe_missing_is_inconclusive', async (context) => {
  const { battle, report } = await Battle.fight(context, { victim: { withoutProbe: true } });
  Battle.expect(report, 2, /sonda ausente ou fora do formato \(status 404\)/);
  assert.equal(battle.app.requestsTo('/checkout').length, 0);
});

test('probe_without_hold_is_inconclusive', async (context) => {
  const { report } = await Battle.fight(context, { victim: { probeIgnoresHold: true } });
  Battle.expect(report, 2, /hold=100/);
});

test('failing_checkout_is_inconclusive', async (context) => {
  Battle.expect((await Battle.fight(context, { victim: { checkoutStatus: 500 } })).report, 2, /checkout falhou \(status 500\).*dados de uma sessão anterior/);
  Battle.expect((await Battle.fight(context, { victim: { checkoutStatus: 419 } })).report, 2, /status 419; confira "headers"/);
});

test('app_on_other_provider_aborts_after_one_checkout', async (context) => {
  const { battle, report } = await Battle.fight(context, { victim: { usesOtherProvider: true } });
  Battle.expect(report, 2, /o app não está usando o paydrill/);
  const paths = battle.app.requests.map(({ path }) => path.split('?')[0]);
  assert.deepEqual(paths, ['/probe', '/checkout', '/probe']);
});

test('stale_app_state_is_inconclusive', async (context) => {
  for (const [victim, verdict] of [
    [{}, /dados de uma sessão anterior com esta semente/],
    [{ newReferenceEverySession: true }, /não processou o aviso.*o app já viu este evento/],
  ] as const) {
    const app = await VictimApp.start(context, victim);
    const first = await Ports.open((port) => Simulator.start({ port, seed: 7 }));
    const clean = await new Battle(first, app).attack({ attacks: ['aviso-duplicado'] });
    await first.close();
    Battle.expect(clean, 0, /Nenhuma duplicidade em 2 rodadas/);
    const second = await new Scene(context).simulator({ seed: 7 });
    Battle.expect(await new Battle(second, app).attack({ attacks: ['aviso-duplicado'] }), 2, verdict);
  }
});

test('credit_never_arrives_is_inconclusive', async (context) => {
  const { report } = await Battle.fight(context, { victim: { neverCredits: true } });
  Battle.expect(report, 2, /não processou o aviso em 500 ms \(o app respondeu 200 ao aviso\)/);
});

test('app_without_registered_endpoint_is_inconclusive', async (context) => {
  const battle = new Battle(await new Scene(context).simulator(), await VictimApp.start(context));
  const [endpoint] = battle.simulator.deliveries.endpoints();
  battle.simulator.kernel.apply('endpoint.delete', { endpoint_id: endpoint?.id ?? '' });
  Battle.expect(await battle.attack(), 2, /nenhum aviso charge\.paid saiu/);
});

test('late_duplicate_credit_is_found_by_final_read', async (context) => {
  const { battle, report } = await Battle.fight(context, {
    victim: { secondCreditAfterMs: 260 },
    attacks: ['aviso-duplicado'],
    config: { rounds: 4, settle_ms: 150 },
  });
  Battle.expect(report, 1, /creditou 2 vezes no pedido/);
  assert.equal(report.results[0]?.findings[0]?.round, 1);
  const lines = battle.simulator.kernel.tape.after(0, Infinity).flatMap((line) => (line.kind === 'attack' ? line.attack : []));
  assert.equal(lines.find(({ attack, round }) => attack === 'aviso-duplicado' && round === 1)?.message, 'nada em dobro');
});

test('refund_notice_lost_before_payment_is_saldo_errado', async (context) => {
  const { report } = await Battle.fight(context, { victim: { ignoresRefundBeforePayment: true } });
  Battle.expect(report, 1, /ficou com saldo de R\$ 49,90/);
  const found = report.results.filter(({ findings }) => findings.length > 0);
  assert.deepEqual(found.map(({ attack, findings }) => [attack, findings[0]?.kind, findings.length]), [['aviso-fora-de-ordem', 'saldo_errado', 2]]);
});

for (const [name, victim, env] of [
  ['correct_app_is_clean', {}, {}],
  ['deferred_correct_credit_is_clean', { creditAfterMs: 120 }, {}],
  ['refund_succeeded_only_listener_is_clean', { listensOnlyTo: 'refund.succeeded' }, {}],
  ['charge_refunded_only_listener_is_clean', { listensOnlyTo: 'charge.refunded' }, {}],
  ['app_refusing_refund_until_paid_is_clean', { refusesRefundBeforePayment: true }, {}],
] as const satisfies [string, VictimOptions, object][]) {
  test(name, async (context) => {
    const { report } = await Battle.fight(context, { victim, env });
    Battle.expect(report, 0, /^Nenhuma duplicidade em 2 rodadas de cada ataque\.$/);
    assert.deepEqual(report.results.map(({ state, rounds }) => [state, rounds]), Array(4).fill(['ran', 2]));
    assert.match(report.repeat, /banco do app ao início.*--seed 42/);
    assert.ok(report.credit_ms !== null && (report.measured_parallelism ?? 0) > 1.5);
  });
}

test('multiple_partial_refunds_app_is_clean', async (context) => {
  const battle = new Battle(await new Scene(context).simulator(), await VictimApp.start(context));
  const charge = battle.simulator.kernel.apply('charge.create', { method: 'pix', amount: 4990, reference: 'antes' }).result;
  battle.simulator.kernel.apply('charge.pay', { charge_id: charge.id });
  for (const amount of [100, 200]) {
    battle.simulator.kernel.apply('refund.create', { charge_id: charge.id, amount });
  }
  Battle.expect(await battle.attack({ attacks: ['estorno-duplo'], rounds: 3 }), 0, /Nenhuma duplicidade em 3 rodadas/);
});

test('header_value_never_in_report_tape_journal_or_output', async (context) => {
  const output: string[] = [];
  for (const method of ['log', 'error', 'warn'] as const) {
    context.mock.method(console, method, (...parts: unknown[]) => output.push(parts.join(' ')));
  }
  const token = 'token-que-ninguem-pode-ver';
  const scene = new Scene(context);
  const journal = scene.journalPath();
  const { battle, report } = await Battle.fight(context, {
    victim: { authorization: `Bearer ${token}` },
    start: { journal },
    env: { LOJA_TOKEN: token },
    config: {
      checkout: { path: '/checkout', headers: { Authorization: 'Bearer {{env.LOJA_TOKEN}}' }, body: { cart: '{{run}}' } },
      refund: { path: '/refund', headers: { authorization: `Bearer ${token}` }, body: { reference: '{{reference}}', amount: '{{partial}}', id: '{{run}}' } },
    },
  });
  Battle.expect(report, 0, /Nenhuma duplicidade/);
  assert.ok(battle.app.requestsTo('/checkout').every(({ headers }) => headers.authorization === `Bearer ${token}`));
  const tape = JSON.stringify(battle.simulator.kernel.tape.after(0, Infinity));
  for (const text of [JSON.stringify(report), tape, readFileSync(journal, 'utf8'), output.join('\n')]) {
    assert.ok(!text.includes(token));
  }
});

test('authorization_required_app_is_clean', async (context) => {
  const withoutToken = await Battle.fight(context, { victim: { authorization: 'Bearer certo' } });
  Battle.expect(withoutToken.report, 2, /status 401; confira "headers"/);
  const headers = { Authorization: 'Bearer certo' };
  const { report } = await Battle.fight(context, {
    victim: { authorization: 'Bearer certo' },
    config: {
      checkout: { path: '/checkout', headers, body: { cart: '{{run}}' } },
      refund: { path: '/refund', headers, body: { reference: '{{reference}}', amount: '{{partial}}', id: '{{run}}' } },
    },
  });
  Battle.expect(report, 0, /Nenhuma duplicidade/);
});

test('probe_requests_are_signed', async (context) => {
  const { battle } = await Battle.fight(context, { attacks: ['cobranca-dupla'] });
  const probes = battle.app.requestsTo('/probe');
  assert.ok(probes.length > 6);
  assert.ok(probes.every(({ headers }) => /^v1=[0-9a-f]{64}$/.test(String(headers['x-paydrill-signature']))));
});

test('events_released_in_documented_order', async (context) => {
  const expected: Record<AttackName, string[]> = {
    'aviso-duplicado': ['charge.created', ...Array(6).fill('charge.paid')],
    'aviso-fora-de-ordem': ['charge.created', 'refund.succeeded', 'charge.refunded', 'charge.paid'],
    'cobranca-dupla': ['charge.created'],
    'estorno-duplo': ['charge.created', 'charge.paid', 'refund.succeeded', 'charge.refunded'],
  };
  for (const [attack, order] of Object.entries(expected)) {
    const { battle } = await Battle.fight(context, { attacks: [attack as AttackName], config: { rounds: 1 } });
    const { reference } = battle.app.notices.at(-1) ?? {};
    assert.deepEqual(battle.app.notices.filter((notice) => notice.reference === reference).map(({ type }) => type), order, attack);
  }
});

test('refused_notice_is_resent_once_after_all_events', async (context) => {
  const { battle } = await Battle.fight(context, { victim: { refusesRefundBeforePayment: true }, attacks: ['aviso-fora-de-ordem'], config: { rounds: 1 } });
  const { reference } = battle.app.notices.at(-1) ?? {};
  const order = battle.app.notices.filter((notice) => notice.reference === reference).map(({ type }) => type);
  assert.deepEqual(order, ['charge.created', 'refund.succeeded', 'charge.refunded', 'charge.paid', 'refund.succeeded']);
});

test('not_configured_attacks_are_reported_and_do_not_run', async (context) => {
  const { battle, report } = await Battle.fight(context, { config: { refund: undefined } });
  Battle.expect(report, 0, /Não configurado: estorno-duplo\.$/);
  assert.deepEqual(report.results.map(({ state }) => state), ['ran', 'ran', 'ran', 'not_configured']);
  assert.equal(battle.app.requestsTo('/refund').length, 0);
  Battle.expect(await battle.attack({ refund: undefined, attacks: ['estorno-duplo'] }), 2, /nenhum ataque configurado/);
});

test('same_seed_same_plan', () => {
  const draw = (seed: number): object => new Bench({ seed }).kernel.apply('attack.start', { attacks: ['aviso-duplicado', 'estorno-duplo'], rounds: 5 }).result;
  assert.deepEqual(draw(42), draw(42));
  assert.notDeepEqual(draw(42), draw(43));
});

test('one_attack_at_a_time_and_reset_stops_it', async (context) => {
  const battle = new Battle(await new Scene(context).simulator(), await VictimApp.start(context));
  const api = new Api(battle.simulator);
  const { id } = await battle.begin({ rounds: 200 });
  const second = await api.call('POST', '/_sim/attack', { config: battle.config(), env: {} });
  assert.deepEqual([second.status, second.body.error.code], [409, 'attack_running']);

  assert.equal((await api.call('POST', '/_sim/reset', {})).status, 200);
  assert.equal((await api.call('GET', `/_sim/attack/${id}`)).status, 404);
  await new Promise((resolve) => setTimeout(resolve, 100));
  // Um checkout em voo do app ainda pode criar cobrança na sessão nova; quem não pode mais escrever é o ataque.
  assert.deepEqual(battle.simulator.kernel.tape.after(0, 10).filter(({ kind }) => kind === 'attack'), []);
  assert.equal(battle.simulator.deliveries.holding, false);
});

test('attack_replays_and_interrupted_attack_does_not_hold_forever', async (context) => {
  const scene = new Scene(context);
  const journal = scene.journalPath();
  const app = await VictimApp.start(context);
  const first = await Ports.open((port) => Simulator.start({ port, seed: 42, journal }));
  const battle = new Battle(first, app);
  Battle.expect(await battle.attack({ attacks: ['aviso-duplicado'] }), 0, /Nenhuma duplicidade/);
  first.kernel.apply('delivery.hold', { on: true });
  const { hash } = first.state();
  await first.close();

  const { session, report } = Bench.reopen(readFileSync(journal, 'utf8'));
  assert.deepEqual([report.diverged, report.hash, session.deliveries.holding], [null, hash, true]);
  const again = await scene.simulator({ journal });
  assert.equal(again.deliveries.holding, false);
});
