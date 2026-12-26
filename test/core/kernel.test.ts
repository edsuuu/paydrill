import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import type { KernelModule } from '../../src/contract.ts';
import { Kernel } from '../../src/core/Kernel.ts';
import { Refusal } from '../../src/core/Refusal.ts';
import { Bench, START } from '../support/Bench.ts';

test('same_seed_same_journal_same_hash', () => {
  const [first, second] = [new Bench(), new Bench()];
  for (const bench of [first, second]) {
    const charge = bench.pix();
    bench.wall += 1_500;
    bench.kernel.apply('charge.pay', { charge_id: charge.id });
  }

  assert.equal(first.journal, second.journal);
  assert.equal(first.kernel.tape.hash(), second.kernel.tape.hash());
  assert.equal(Bench.reopen(first.journal).report.hash, first.kernel.tape.hash());
});

test('different_seed_different_hash', () => {
  const [first, second] = [new Bench({ seed: 42 }), new Bench({ seed: 43 })];

  assert.notEqual(first.pix().id, second.pix().id);
  assert.notEqual(first.kernel.tape.hash(), second.kernel.tape.hash());
  assert.notDeepEqual(first.kernel.keys, second.kernel.keys);
});

test('timers_fire_in_due_order_before_later_command', () => {
  const bench = new Bench();
  const slow = bench.pix('vence depois', 5);
  const fast = bench.pix('vence antes', 3);
  bench.wall += 10_000;
  const later = bench.pix('chegou depois');

  const events = bench.kernel.allEvents().slice(2);
  assert.deepEqual(events.map(({ type, data }) => [type, data.object.id]), [
    ['charge.expired', fast.id],
    ['charge.expired', slow.id],
    ['charge.created', later.id],
  ]);
  assert.deepEqual(events.map(({ created_at }) => Date.parse(created_at) - START), [3_000, 5_000, 10_000]);
});

test('manual_clock_never_moves_alone', () => {
  const bench = new Bench({ mode: 'manual' });
  bench.kernel.apply('endpoint.create', { url: 'http://127.0.0.1:4499/', events: null });
  const charge = bench.pix('pedido', 60);
  bench.wall += 86_400_000;

  assert.equal(bench.kernel.now(), START);
  bench.pix('outro');
  assert.equal(bench.kernel.charges.get(charge.id).status, 'pending');
  assert.equal(bench.outbox.length, 0);

  bench.kernel.apply('clock.advance', { advance: '1m' });
  assert.equal(bench.kernel.now(), START + 60_000);
  assert.equal(bench.kernel.charges.get(charge.id).status, 'expired');
  assert.equal(bench.outbox.length, 1);
});

test('clock_never_goes_back', () => {
  const bench = new Bench();
  bench.wall += 5_000;
  bench.pix();
  bench.wall -= 60_000;
  assert.equal(bench.kernel.now(), START + 5_000);

  assert.throws(
    () => bench.kernel.apply('clock.set', { to: START }),
    (error) => error instanceof Refusal && error.status === 422 && error.code === 'clock_cannot_go_back',
  );
  bench.kernel.apply('clock.advance', { advance: '1mo' });
  assert.equal(bench.kernel.iso(), '2026-02-28T12:00:05.000Z');
  assert.equal(new Date(Kernel.addMonths(Date.UTC(2028, 0, 31), 1)).toISOString(), '2028-02-29T00:00:00.000Z');
});

test('replay_points_first_diverging_checkpoint', () => {
  const bench = new Bench();
  for (let index = 0; index < 250; index += 1) {
    bench.pix(`pedido-${index}`);
  }
  assert.deepEqual(Bench.reopen(bench.journal).report, {
    commands: 250,
    checkpoints: 2,
    hash: bench.kernel.tape.hash(),
    diverged: null,
  });

  const tampered = bench.journal.replace('"reference":"pedido-150"', '"reference":"trocado"');
  assert.deepEqual(Bench.reopen(tampered).report.diverged, { checkpoint: 200, line: 203 });
});

test('restart_with_journal_restores_and_continues', () => {
  const bench = new Bench();
  const mark = { key: 'chave', fingerprint: 'impressão' };
  const body = { method: 'pix' as const, amount: 500, reference: 'pedido' };
  const { result: charge } = bench.kernel.apply('charge.create', body, mark);
  bench.wall += 1_000;
  bench.kernel.apply('charge.pay', { charge_id: charge.id });

  const { kernel } = Bench.reopen(bench.journal).session;
  assert.equal(kernel.charges.get(charge.id).status, 'paid');
  assert.equal(kernel.now(), START + 1_000);
  assert.deepEqual(kernel.apply('charge.create', body, mark), { result: charge, replayed: true });

  const next = bench.pix('próximo');
  assert.equal(kernel.apply('charge.create', { method: 'pix', amount: 1990, reference: 'próximo' }).result.id, next.id);
  assert.equal(kernel.tape.hash(), bench.kernel.tape.hash());
});

test('module_outside_core_registers_command_and_timer', () => {
  const bench = new Bench();
  const fired: string[] = [];
  const module: KernelModule = {
    commands: {
      'attack.note': (body) => bench.kernel.schedule('dispute.open', bench.kernel.time + 1_000, { charge_id: body.message }),
    },
    timers: { 'dispute.open': (body) => fired.push(body.charge_id) },
    onEvent: (event) => fired.push(event.type),
  };
  bench.kernel.register(module);
  bench.kernel.apply('attack.note', { attack_id: 'a', attack: 'conferencia', round: null, message: 'ch_1' });
  assert.deepEqual(fired, []);

  bench.wall += 1_000;
  bench.kernel.apply('clock.tick', {});
  bench.pix();
  assert.deepEqual(fired, ['ch_1', 'charge.created']);
});

test('core_imports_no_io', () => {
  const directory = new URL('../../src/core/', import.meta.url);
  const files = readdirSync(directory);
  assert.ok(files.includes('Kernel.ts'));
  for (const file of files) {
    const source = readFileSync(new URL(file, directory), 'utf8');
    assert.doesNotMatch(source, /node:(http|https|fs|net|dns)\b|\bfetch\b|Date\.now|new Date\(\)|Math\.random/, file);
  }
});
