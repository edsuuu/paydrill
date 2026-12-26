import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { TestContext } from 'node:test';
import type { StartLine } from '../../src/contract.ts';
import { Simulator } from '../../src/simulator.ts';
import type { StartOptions } from '../../src/simulator.ts';
import { Ports } from './Ports.ts';
import { Receiver } from './Receiver.ts';
import type { Answer } from './Receiver.ts';

export class Scene {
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
    const cli = new URL('../../src/cli.ts', import.meta.url).pathname;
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
