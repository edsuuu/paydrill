import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Sandbox } from './Sandbox.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLI = join(ROOT, 'bin/paydrill.js');
const CLEAN = /^Nenhuma duplicidade em 30 rodadas de cada ataque\.$/m;
const SHOPS = {
  'loja-ts': [process.execPath, ['examples/loja-ts/main.ts']],
  // O php -S escreve na saída de erro; juntar as duas é o que avisa que ele subiu.
  'loja-php': ['sh', ['-c', 'exec sh examples/loja-php/start.sh 2>&1']],
};

/** O ataque de verdade, pelo comando, contra as lojas de exemplo: tudo em processos separados. */
class AttackProof {
  constructor(sandbox) {
    this.sandbox = sandbox;
    this.database = join(sandbox.directory, 'loja.sqlite');
  }

  /** Sobe simulador e loja do zero, ataca e confere o código e o texto do veredito. */
  async expect(shop, { env = {}, seed = 42, code, text, keepsDatabase = false }) {
    if (!keepsDatabase) {
      rmSync(this.database, { force: true });
    }
    const startedAt = performance.now();
    try {
      const port = await Sandbox.freePort();
      const { url, api_key: apiKey, webhook_secret: secret } = await this.simulator(seed, ['--webhook', `http://127.0.0.1:${port}/webhooks/paydrill`]);
      const [command, args] = SHOPS[shop];
      await this.sandbox.serve(command, args, {
        cwd: ROOT,
        env: {
          ...process.env,
          BUG: '',
          CREDITO: '',
          LOJA_DB: this.database,
          ...env,
          PORT: String(port),
          PAYDRILL_URL: url,
          PAYDRILL_API_KEY: apiKey,
          PAYDRILL_WEBHOOK_SECRET: secret,
        },
      });
      const config = JSON.parse(readFileSync(join(ROOT, 'examples', shop, 'paydrill.attack.json'), 'utf8'));
      const result = await this.attack(url, { ...config, target: `http://127.0.0.1:${port}` });
      const name = [shop, ...Object.entries(env).map(([key, value]) => `${key}=${value}`), `semente ${seed}`].join(' ');
      assert.equal(result.code, code, `${name}: saiu ${result.code}, esperava ${code}\n${result.output}`);
      assert.match(result.output, text, name);
      const verdict = result.output.split('\n').find((line) => /^(Nenhuma|O app|Inconclusivo)/.test(line));
      console.log(`${code}  ${name} (${Math.round((performance.now() - startedAt) / 1_000)} s): ${verdict}`);
    } finally {
      await this.sandbox.stop();
    }
  }

  async refuseRemote() {
    try {
      const { url } = await this.simulator(42);
      const config = JSON.parse(readFileSync(join(ROOT, 'examples/loja-ts/paydrill.attack.json'), 'utf8'));
      const { code, output } = await this.attack(url, { ...config, target: 'http://example.com' });
      assert.equal(code, 64, output);
      const tape = await (await fetch(`${url}/_sim/tape`, { headers: { Connection: 'close' } })).json();
      assert.deepEqual(tape.data, [], 'o ataque começou mesmo com o alvo recusado');
      console.log(`64  example.com: ${output.trim()}`);
    } finally {
      await this.sandbox.stop();
    }
  }

  async simulator(seed, options = []) {
    return JSON.parse(await this.sandbox.serve(process.execPath, [CLI, '--port', Sandbox.ports, '--seed', String(seed), ...options]));
  }

  async attack(url, config) {
    const file = join(this.sandbox.directory, 'ataque.json');
    writeFileSync(file, JSON.stringify(config));
    try {
      const { stdout } = await promisify(execFile)(process.execPath, [CLI, 'attack', '--config', file, '--sim', url]);
      return { code: 0, output: stdout };
    } catch (error) {
      return { code: error.code, output: error.stdout + error.stderr };
    }
  }
}

await Sandbox.run(async (sandbox) => {
  const proof = new AttackProof(sandbox);
  const sessions = [1, 2, 3, 4, 5];

  await proof.refuseRemote();
  await proof.expect('loja-ts', { env: { BUG: 'credito' }, code: 1, text: /creditou \d+ vezes/ });
  await proof.expect('loja-ts', { env: { BUG: 'cobranca' }, code: 1, text: /cobrou \d+ vezes/ });
  await proof.expect('loja-ts', { env: { BUG: 'estorno' }, code: 1, text: /estornou \d+ vezes/ });
  await proof.expect('loja-ts', { env: { CREDITO: 'adiado', BUG: 'credito' }, code: 1, text: /creditou \d+ vezes/ });
  await proof.expect('loja-php', { env: { BUG: 'credito' }, code: 1, text: /creditou \d+ vezes/ });
  await proof.expect('loja-php', { env: { PHP_CLI_SERVER_WORKERS: '1' }, code: 2, text: /um pedido por vez .*PHP_CLI_SERVER_WORKERS=8/ });
  for (const seed of sessions) {
    await proof.expect('loja-ts', { seed, code: 0, text: CLEAN });
    await proof.expect('loja-ts', { env: { CREDITO: 'adiado' }, seed, code: 0, text: CLEAN });
    await proof.expect('loja-php', { code: 0, text: CLEAN });
  }
  await proof.expect('loja-php', { keepsDatabase: true, code: 2, text: /dados de uma sessão anterior/ });
});
console.log('ATAQUE OK');
