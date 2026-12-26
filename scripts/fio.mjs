import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Webhook } from '../dist/client/index.js';

const BIN = fileURLToPath(new URL('../bin/paydrill.js', import.meta.url));
const RANGE = process.env.PAYDRILL_PORTS ?? '4490-4499';

/** Prova do fio de ponta a ponta com o pacote compilado, por HTTP e em processo separado. */
class ThreadProof {
  directory = mkdtempSync(join(tmpdir(), 'paydrill-'));
  journal = join(this.directory, 'sessao.jsonl');
  received = [];
  receiver = createServer((request, response) => this.receive(request, response));
  simulator = null;

  async run() {
    try {
      const webhook = await this.listen();
      const { url, api_key: key, webhook_secret: secret, seed } = await this.serve(webhook);
      assert.equal(seed, 42);
      console.log(`simulador em ${url}, receptor em ${webhook}`);

      const health = await fetch(`${url}/health`).then((response) => response.json());
      assert.equal(health.simulation, true);

      const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'pedido-1' };
      const order = JSON.stringify({ method: 'pix', amount: 1990, reference: 'pedido-1' });
      const [charge, again] = await Promise.all(
        [1, 2].map(() => fetch(`${url}/v1/charges`, { method: 'POST', headers, body: order }).then((response) => response.json())),
      );
      assert.equal(charge.id, again.id);
      console.log(`cobrança ${charge.id} criada uma vez para dois pedidos com a mesma chave`);

      const paid = await fetch(`${url}/_sim/charges/${charge.id}/pay`, { method: 'POST', headers, body: '{}' });
      assert.equal((await paid.json()).status, 'paid');

      const events = await this.waitFor(2, secret);
      assert.deepEqual(events.map(({ type }) => type), ['charge.created', 'charge.paid']);
      console.log('avisos charge.created e charge.paid chegaram em ordem e a assinatura confere');

      const { hash } = await this.settledState(url, key);
      await this.stop();
      const { stdout } = await promisify(execFile)(process.execPath, [BIN, 'replay', this.journal]);
      const report = JSON.parse(stdout);
      assert.deepEqual([report.ok, report.hash], [true, hash]);
      console.log(`replay de ${report.commands} comandos deu o mesmo hash: ${hash.slice(0, 16)}...`);
    } finally {
      await this.stop();
      this.receiver.closeAllConnections();
      await new Promise((resolve) => this.receiver.close(resolve));
      rmSync(this.directory, { recursive: true });
    }
    console.log('FIO OK');
  }

  async listen() {
    const [from, to = from] = RANGE.split('-').map(Number);
    for (let port = to; port >= from; port -= 1) {
      const free = await new Promise((resolve) => {
        this.receiver.once('error', () => resolve(false));
        this.receiver.listen(port, '127.0.0.1', () => resolve(true));
      });
      this.receiver.removeAllListeners('error');
      if (free) {
        return `http://127.0.0.1:${this.receiver.address().port}/webhook`;
      }
    }
    throw new Error(`Nenhuma porta livre em ${RANGE}.`);
  }

  async serve(webhook) {
    const args = [BIN, '--port', RANGE, '--seed', '42', '--journal', this.journal, '--webhook', webhook];
    this.simulator = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] });
    for await (const line of createInterface({ input: this.simulator.stdout })) {
      return JSON.parse(line);
    }
    throw new Error('O simulador saiu sem imprimir a primeira linha.');
  }

  async receive(request, response) {
    const chunks = [];
    for await (const chunk of request) {
      chunks.push(chunk);
    }
    this.received.push({ headers: request.headers, rawBody: Buffer.concat(chunks) });
    response.end('ok');
  }

  async waitFor(count, secret) {
    await this.poll(() => this.received.length >= count, `${count} avisos`);
    return this.received.map(({ headers, rawBody }) => Webhook.verify({ headers, rawBody, secret }));
  }

  /** O aviso chega antes de a resposta dele entrar na fita: espera o hash parar. */
  async settledState(url, key) {
    let last = null;
    await this.poll(async () => {
      const previous = last?.hash;
      last = await fetch(`${url}/_sim/state`, { headers: { Authorization: `Bearer ${key}` } }).then((response) => response.json());
      return last.hash === previous;
    }, 'a fita assentar');
    return last;
  }

  async poll(ready, what) {
    const deadline = Date.now() + 5_000;
    while (!(await ready())) {
      assert.ok(Date.now() < deadline, `Passou de 5 s esperando ${what}.`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  async stop() {
    if (!this.simulator || this.simulator.exitCode !== null || this.simulator.signalCode !== null) {
      return;
    }
    const exited = new Promise((resolve) => this.simulator.once('exit', resolve));
    this.simulator.kill('SIGTERM');
    await exited;
  }
}

await new ThreadProof().run();
