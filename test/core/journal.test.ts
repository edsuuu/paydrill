import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { DeliveryLine, TapeLine } from '../../src/contract.ts';
import { Simulator } from '../../src/simulator.ts';
import type { StartOptions } from '../../src/simulator.ts';
import { Bench } from '../support/Bench.ts';
import { Ports } from '../support/Ports.ts';

class JournalScene {
  readonly path: string;
  readonly warnings: string[] = [];
  private readonly context: TestContext;

  constructor(context: TestContext, content: string) {
    const directory = mkdtempSync(join(tmpdir(), 'paydrill-'));
    this.context = context;
    this.path = join(directory, 'sessao.jsonl');
    writeFileSync(this.path, content);
    context.after(() => rmSync(directory, { recursive: true }));
    context.mock.method(console, 'error', (message: string) => this.warnings.push(message));
  }

  async start(options: StartOptions = {}): Promise<Simulator> {
    const simulator = await Ports.open((port) => Simulator.start({ port, journal: this.path, ...options }));
    this.context.after(() => simulator.close());
    return simulator;
  }

  read(): string {
    return readFileSync(this.path, 'utf8');
  }
}

const deliveryLines = (lines: TapeLine[]): DeliveryLine[] => lines.flatMap((line) => (line.kind === 'delivery' ? line.delivery : []));

test('truncated_last_line_is_dropped_with_warning', async (context) => {
  const bench = new Bench();
  const kept = bench.pix('fica');
  const whole = bench.journal;
  bench.pix('some');

  for (const cut of [bench.journal.slice(0, -20), bench.journal.slice(0, -1), `${bench.journal.slice(0, -20)}\n`]) {
    const scene = new JournalScene(context, cut);
    const simulator = await scene.start();
    assert.equal(simulator.kernel.charges.count(), 1);
    assert.equal(simulator.kernel.charges.get(kept.id).reference, 'fica');
    assert.match(scene.warnings.join(), /linha 3 do diário estava cortada/);
    assert.equal(scene.read(), whole);

    simulator.kernel.apply('charge.create', { method: 'pix', amount: 100, reference: 'depois da queda' });
    await simulator.close();
    assert.equal(Bench.reopen(scene.read()).report.diverged, null);
    context.mock.restoreAll();
  }
});

test('corrupt_middle_line_refuses_with_line_number', async (context) => {
  const bench = new Bench();
  bench.pix('um');
  bench.pix('dois');
  bench.pix('três');
  const lines = bench.journal.split('\n');
  lines[2] = lines[2]?.slice(0, 30) ?? '';

  const scene = new JournalScene(context, lines.join('\n'));
  await assert.rejects(scene.start(), /inválido na linha 3/);
  assert.equal(scene.read(), lines.join('\n'));
});

test('file_that_is_not_a_journal_is_never_touched', async (context) => {
  const scene = new JournalScene(context, 'minhas anotações sem quebra no fim');
  await assert.rejects(scene.start(), /linha 1: o arquivo não é um diário/);
  assert.equal(scene.read(), 'minhas anotações sem quebra no fim');
});

test('journal_from_other_version_or_seed_is_refused', async (context) => {
  const bench = new Bench();
  bench.pix();
  const other = new JournalScene(context, bench.journal.replace(/"version":"[^"]+"/, '"version":"9.9.9"'));
  await assert.rejects(other.start(), /versão 9\.9\.9/);

  const same = new JournalScene(context, bench.journal);
  await assert.rejects(same.start({ seed: 7 }), /--seed não bate/);
});

test('sent_without_result_becomes_failed_attempt_on_resume', async (context) => {
  const bench = new Bench({ mode: 'manual' });
  bench.kernel.apply('endpoint.create', { url: 'http://127.0.0.1:9/', events: null });
  bench.pix();
  bench.kernel.apply('clock.advance', { advance: '0s' });
  assert.equal(bench.outbox.length, 1);

  const scene = new JournalScene(context, bench.journal);
  const { kernel, deliveries } = await scene.start();
  const lines = deliveryLines(kernel.tape.after(0, 100));
  assert.deepEqual(lines.map(({ state, attempt, error }) => [state, attempt, error]), [
    ['planned', 1, null],
    ['sent', 1, null],
    ['failed', 1, 'interrupted'],
    ['planned', 2, null],
  ]);
  assert.equal(Date.parse(lines[3]?.due_at ?? '') - kernel.time, 60_000);
  assert.deepEqual(deliveries.unanswered(), []);
  assert.match(scene.read(), /"interrupted":true/);
});
