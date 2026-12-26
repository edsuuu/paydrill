import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

/** Pasta temporária e processos de uma prova, com a limpeza garantida mesmo quando ela falha. */
export class Sandbox {
  static ports = process.env.PAYDRILL_PORTS ?? '4490-4499';
  directory = mkdtempSync(join(tmpdir(), 'paydrill-'));
  children = [];

  static async run(work) {
    const sandbox = new Sandbox();
    try {
      await work(sandbox);
    } finally {
      await sandbox.stop();
      rmSync(sandbox.directory, { recursive: true });
    }
  }

  /** Roda até o fim e devolve a saída; se falhar, o erro traz o que o programa escreveu. */
  async exec(command, args, options = {}) {
    try {
      return (await promisify(execFile)(command, args, { maxBuffer: 16 * 1024 * 1024, ...options })).stdout;
    } catch (error) {
      throw new Error(`${command} ${args.join(' ')} falhou:\n${error.stdout}\n${error.stderr}`);
    }
  }

  /** Sobe um servidor e devolve a primeira linha que ele imprime. */
  async serve(command, args, options = {}) {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'], ...options });
    this.children.push(child);
    child.exited = new Promise((resolve) => child.once('close', resolve));
    const lines = createInterface({ input: child.stdout });
    const line = await Promise.race([
      new Promise((resolve) => lines.once('line', resolve)),
      child.exited.then(() => {
        throw new Error(`${command} ${args.join(' ')} saiu sem subir.`);
      }),
    ]);
    return line;
  }

  async stop() {
    for (const child of this.children.splice(0)) {
      child.kill('SIGTERM');
      await child.exited;
    }
  }

  static async freePort() {
    const [from, to = from] = Sandbox.ports.split('-').map(Number);
    for (let port = to; port >= from; port -= 1) {
      const probe = createServer();
      const free = await new Promise((resolve) => probe.once('error', () => resolve(false)).listen(port, '127.0.0.1', () => resolve(true)));
      if (free) {
        await new Promise((resolve) => probe.close(resolve));
        return port;
      }
    }
    throw new Error(`Nenhuma porta livre em ${Sandbox.ports}.`);
  }

  static async until(ready, what, timeoutMs = 5_000) {
    const deadline = Date.now() + timeoutMs;
    while (!(await ready())) {
      if (Date.now() > deadline) {
        throw new Error(`Passou de ${timeoutMs} ms esperando ${what}.`);
      }
      await sleep(25);
    }
  }
}
