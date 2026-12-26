import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Sandbox } from './Sandbox.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { devDependencies } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

const EXAMPLE = `import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PaydrillClient, SimControl, Webhook } from 'paydrill';
import type { SimEvent } from 'paydrill';
import { Simulator } from 'paydrill/server';

const simulator = await Simulator.start({ port: process.argv[2] ?? '0', clock: 'manual' });
const { url, api_key: apiKey, webhook_secret: secret } = simulator.startLine();
const received: SimEvent[] = [];
const app = createServer(async (request, response) => {
  const rawBody = Buffer.concat(await request.toArray());
  received.push(Webhook.verify({ rawBody, headers: request.headers, secret }));
  response.end();
});
try {
  await once(app.listen(Number(process.argv[3] ?? 0), '127.0.0.1'), 'listening');
  const client = new PaydrillClient({ baseUrl: url, apiKey });
  await client.webhookEndpoints.create({ url: \`http://127.0.0.1:\${(app.address() as AddressInfo).port}/\` });
  const charge = await client.charges.create({ method: 'pix', amount: 1990, reference: 'pedido-1' }, { idempotencyKey: 'pedido-1' });
  const control = new SimControl(url);
  await control.pay(charge.id);
  await control.advance('0s');
  while (received.length < 2) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual(received.map(({ type }) => type), ['charge.created', 'charge.paid']);
  console.log('exemplo ok');
} finally {
  app.close();
  await simulator.close();
}
`;

/** Instala o pacote como outra pessoa instalaria, em projetos vazios, e usa o que veio. */
class PackageProof {
  constructor(sandbox) {
    this.sandbox = sandbox;
  }

  async fromTarball() {
    const output = await this.sandbox.exec('npm', ['pack', '--json', '--pack-destination', this.sandbox.directory], { cwd: ROOT });
    const [{ filename, files }] = JSON.parse(output.slice(output.indexOf('[\n')));
    const paths = files.map(({ path }) => path);
    assert.ok(paths.includes('dist/client/index.js') && paths.includes('dist/client/index.d.ts') && paths.includes('bin/paydrill.js'));
    assert.deepEqual(paths.filter((path) => !/^(bin|dist|ui)\/|^(package\.json|README|LICENSE|NOTICE)/.test(path)), []);
    await this.use('npm-pack', join(this.sandbox.directory, filename));
  }

  /** O clone só tem o que está em commit: é o que o GitHub entregaria. O `prepare` gera o dist/. */
  async fromGit() {
    const clone = join(this.sandbox.directory, 'clone');
    await this.sandbox.exec('git', ['clone', '--quiet', ROOT, clone]);
    await this.use('git', `git+${pathToFileURL(clone)}`);
  }

  async use(name, source) {
    const project = join(this.sandbox.directory, name);
    const inProject = { cwd: project };
    mkdirSync(project);
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'projeto-vazio', private: true, type: 'module' }));
    const tools = ['typescript', '@types/node'].map((tool) => `${tool}@${devDependencies[tool]}`);
    await this.sandbox.exec('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline', source, ...tools], inProject);
    console.log(`${name}: instalado`);

    writeFileSync(join(project, 'exemplo.ts'), EXAMPLE);
    for (const file of ['main.ts', 'Store.ts']) {
      cpSync(join(ROOT, 'examples/loja-ts', file), join(project, 'loja', file));
    }
    const compiler = ['tsc', '--strict', '--target', 'es2024', '--module', 'nodenext', '--types', 'node', '--rewriteRelativeImportExtensions', '--outDir', 'out', '--rootDir', '.'];
    await this.sandbox.exec('npx', ['--no-install', ...compiler, 'exemplo.ts', 'loja/main.ts'], inProject);
    const output = await this.sandbox.exec(process.execPath, ['out/exemplo.js', Sandbox.ports, String(await Sandbox.freePort())], inProject);
    assert.match(output, /exemplo ok/);
    console.log(`${name}: exemplo e loja-ts compilados com tsc, exemplo rodou`);

    const first = await this.sandbox.serve('npx', ['--no-install', 'paydrill', '--port', Sandbox.ports], inProject);
    const health = await fetch(`${JSON.parse(first).url}/health`, { headers: { Connection: 'close' } });
    assert.deepEqual([health.status, (await health.json()).status], [200, 'ok']);
    await this.sandbox.stop();
    console.log(`${name}: npx paydrill respondeu em /health`);
  }
}

await Sandbox.run(async (sandbox) => {
  const proof = new PackageProof(sandbox);
  await proof.fromTarball();
  await proof.fromGit();
});
console.log('PACOTE OK');
