import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PaydrillClient, SimControl } from 'paydrill';
import { Simulator } from 'paydrill/server';
import { Words } from '../ui/js/Words.js';
import { PrintedTape } from './PrintedTape.mjs';
import { Sandbox } from './Sandbox.mjs';

process.env.TZ = 'America/Sao_Paulo';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PAGE = join(ROOT, 'site/index.html');
const REORDER = { reorder_window_ms: 5_000 };

/**
 * Grava as sessões que a página mostra: simulador e loja-ts de verdade, uma sessão nova por cena.
 * Entre os dois fica um repassador que lê a sonda da loja antes e depois de cada aviso; é dele o que cada aviso mudou.
 */
class TapeRecorder {
  effects = new Map();
  turn = Promise.resolve();

  constructor(sandbox) {
    this.sandbox = sandbox;
  }

  async scene(work, { env = {}, events, clock = 'manual', throughRelay = true } = {}) {
    this.simulator = await Simulator.start({ port: Sandbox.ports, seed: 42, clock, start: '2026-01-15T14:02:05Z' });
    try {
      const { url, api_key: apiKey, webhook_secret: secret } = this.simulator.startLine();
      this.secret = secret;
      this.client = new PaydrillClient({ baseUrl: url, apiKey });
      this.control = new SimControl(url);
      const port = await Sandbox.freePort();
      this.shop = `http://127.0.0.1:${port}`;
      await this.sandbox.serve(process.execPath, ['examples/loja-ts/main.ts'], {
        cwd: ROOT,
        env: { ...process.env, BUG: '', CREDITO: '', ...env, PORT: String(port), PAYDRILL_URL: url, PAYDRILL_API_KEY: apiKey, PAYDRILL_WEBHOOK_SECRET: secret },
      });
      const target = throughRelay ? await this.relay() : this.shop;
      await this.client.webhookEndpoints.create({ url: `${target}/webhooks/paydrill`, ...(events && { events }) });
      return await work();
    } finally {
      await this.sandbox.stop();
      this.server?.closeAllConnections();
      this.server?.close();
      this.server = null;
      await this.simulator.close();
    }
  }

  /** Um aviso por vez: só assim a diferença entre as duas leituras é daquele aviso. */
  async relay() {
    const port = await Sandbox.freePort();
    this.server = createServer((request, response) => {
      this.turn = this.turn.then(() => this.pass(request, response));
    });
    await new Promise((resolve) => this.server.listen(port, '127.0.0.1', resolve));
    return `http://127.0.0.1:${port}`;
  }

  async pass(request, response) {
    const body = Buffer.concat(await request.toArray());
    const { object } = JSON.parse(body.toString('utf8')).data;
    const before = await this.balance(object.reference);
    const { host, connection, 'content-length': length, ...headers } = request.headers;
    const reply = await fetch(this.shop + request.url, { method: 'POST', headers, body });
    const after = await this.balance(object.reference);
    this.effects.set(request.headers['x-paydrill-delivery-id'], { credited: after.credited - before.credited, refunded: after.refunded - before.refunded });
    response.writeHead(reply.status).end(await reply.text());
  }

  async balance(reference) {
    const target = `/paydrill/probe?reference=${reference}`;
    const timestamp = Math.floor(Date.now() / 1_000);
    const signature = `v1=${createHmac('sha256', this.secret).update(`${timestamp}.${target}`).digest('hex')}`;
    return (await fetch(this.shop + target, { headers: { 'X-Paydrill-Timestamp': String(timestamp), 'X-Paydrill-Signature': signature } })).json();
  }

  async post(path, body) {
    const response = await fetch(this.shop + path, { method: 'POST', body: JSON.stringify(body) });
    assert.equal(response.status, 201, path);
    return response.json();
  }

  /** Anda o relógio e espera a loja responder a tudo que saiu. */
  async advance(time) {
    await this.control.advance(time);
    await Sandbox.until(() => this.deliveries().every(({ state }) => ['ok', 'planned'].includes(state)), 'a loja responder');
  }

  deliveries() {
    const lines = this.simulator.kernel.tape.after(0, Infinity).filter(({ kind }) => kind === 'delivery');
    return [...new Map(lines.map(({ delivery }) => [delivery.id, delivery])).values()];
  }

  async record(profile, reference) {
    const events = new Map((await this.client.events.list()).data.map((event) => [event.id, event]));
    const rows = this.deliveries()
      .sort((first, second) => first.delivery_order - second.delivery_order)
      .map(({ id, event_id: eventId, anomalies, status }) => {
        const { sequence, type, created_at: at, data } = events.get(eventId);
        return { sequence, type, amount: Words.amount(type, data.object), at, anomalies, status, effect: this.effects.get(id) };
      });
    const { credited, refunded } = await this.balance(reference);
    const { data: charges } = await this.client.charges.list({ reference });
    assert.equal(charges.length, 1, `${reference} foi cobrado mais de uma vez`);
    const [charge] = charges;
    return {
      profile,
      seed: 42,
      hash: this.simulator.kernel.tape.hash(),
      balance: { provider: (charge.status === 'expired' ? 0 : charge.amount) - charge.amount_refunded, shop: credited - refunded },
      rows,
    };
  }

  async buyPix() {
    const order = await this.post('/checkout', { cart: '1', method: 'pix' });
    await this.advance('4s');
    await this.control.pay(order.charge_id);
    return order;
  }

  async cover() {
    const events = ['charge.created', 'charge.paid', 'refund.succeeded'];
    return this.scene(async () => {
      await this.control.setProfile(REORDER);
      const { reference, charge_id: id } = await this.post('/checkout', { cart: '1', method: 'pix' });
      await this.control.advance('2s');
      await this.control.setProfile({ ...REORDER, duplicate: 2 });
      await this.control.pay(id);
      await this.control.setProfile(REORDER);
      await this.control.advance('1s');
      await this.post(`/orders/${reference}/refund`, { amount: 2_000, request_id: 'troca' });
      await this.advance('5s');
      return { events, ...(await this.record('fora-de-ordem, com duplicado só no pagamento', reference)) };
    }, { events });
  }

  async charge() {
    return this.scene(async () => {
      const { reference, charge_id: id } = await this.buyPix();
      await this.advance('0s');
      writeFileSync(join(ROOT, 'site/midia/qr.svg'), await this.client.charges.qrSvg(id));
      return this.record('ordenado', reference);
    });
  }

  async duplicate() {
    return this.scene(async () => {
      await this.control.setProfile('duplicado');
      const { reference } = await this.buyPix();
      await this.advance('0s');
      return this.record('duplicado', reference);
    });
  }

  async outOfOrder() {
    return this.scene(async () => {
      await this.control.setProfile('fora-de-ordem');
      const { reference } = await this.post('/checkout', { cart: '1', method: 'card' });
      await this.control.advance('2s');
      await this.post(`/orders/${reference}/refund`, { amount: 1_500, request_id: 'troca' });
      await this.advance('5s');
      return this.record('fora-de-ordem', reference);
    });
  }

  /** O Pix vence em 30 minutos e a contestação abre em 7 dias. O segundo pedido não passa pela loja: ela só cobra tok_aprovado. */
  async clock() {
    return this.scene(async () => {
      const { reference } = await this.post('/checkout', { cart: '1', method: 'pix' });
      await this.advance('0s');
      await this.advance('30m');
      await this.client.charges.create({ method: 'card', amount: 12_900, reference: 'pedido-2', card_token: 'tok_contestacao' });
      await this.advance('0s');
      await this.advance('7d');
      const { balance, rows, ...session } = await this.record('ordenado', reference);
      const jumps = this.simulator.kernel.tape
        .after(0, Infinity)
        .filter(({ kind, at, clock }) => kind === 'clock' && clock.to !== at)
        .map(({ at, clock }) => ({ at, clock: clock.to }));
      const order = [...rows, ...jumps].sort((first, second) => Date.parse(first.at) - Date.parse(second.at) || Number('clock' in first) - Number('clock' in second));
      return { ...session, rows: order };
    });
  }

  async attack(bug) {
    return this.scene(async () => {
      const { attacks, ...config } = JSON.parse(readFileSync(join(ROOT, 'examples/loja-ts/paydrill.attack.json'), 'utf8'));
      const { url } = this.simulator;
      const started = await fetch(`${url}/_sim/attack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: { ...config, target: this.shop, attacks: ['aviso-duplicado'] } }),
      });
      const { id } = await started.json();
      let report;
      await Sandbox.until(async () => {
        report = await (await fetch(`${url}/_sim/attack/${id}`)).json();
        return report.state === 'finished';
      }, 'o ataque terminar', 120_000);
      assert.equal(report.exit_code, bug === '' ? 0 : 1, report.verdict);
      const notes = this.simulator.kernel.tape.after(0, Infinity).filter(({ kind, attack }) => kind === 'attack' && attack.round !== null);
      return {
        env: bug === '' ? 'corrigida' : `com BUG=${bug}`,
        exit_code: report.exit_code,
        verdict: report.verdict,
        rounds: config.rounds,
        parallel: config.parallel,
        notes: notes.map(({ attack }) => `${attack.attack} ${attack.round}: ${attack.message}`),
      };
    }, { env: { BUG: bug }, clock: 'auto', throughRelay: false });
  }
}

const print = (name, html) => {
  const [open, close] = [`<!-- fita:${name} -->`, `<!-- /fita:${name} -->`];
  const page = readFileSync(PAGE, 'utf8');
  const [start, end] = [page.indexOf(open), page.indexOf(close)];
  assert.ok(start >= 0 && end > start, `Faltam as marcas de "${name}" na página.`);
  writeFileSync(PAGE, `${page.slice(0, start + open.length)}\n${html}\n${page.slice(end)}`);
};

await Sandbox.run(async (sandbox) => {
  const recorder = new TapeRecorder(sandbox);
  const scenes = {
    capa: await recorder.cover(),
    cobranca: await recorder.charge(),
    duplicado: await recorder.duplicate(),
    'fora-de-ordem': await recorder.outOfOrder(),
    relogio: await recorder.clock(),
  };
  const attacks = { 'ataque-achado': await recorder.attack('credito'), 'ataque-limpo': await recorder.attack('') };
  writeFileSync(join(ROOT, 'site/midia/fita.json'), `${JSON.stringify({ app: 'examples/loja-ts', scenes, attacks }, null, 2)}\n`);
  if (existsSync(PAGE)) {
    Object.entries(scenes).forEach(([name, scene]) => print(name, PrintedTape.print(scene)));
    Object.entries(attacks).forEach(([name, attack]) => print(name, PrintedTape.attack(attack)));
  }
});
console.log('FITA GRAVADA');
