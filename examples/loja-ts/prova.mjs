import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PaydrillClient, SimControl } from 'paydrill';
import { Simulator } from 'paydrill/server';
import { Sandbox } from '../../scripts/Sandbox.mjs';

const MAIN = fileURLToPath(new URL('main.ts', import.meta.url));

/** Simulador neste processo e a loja em outro, como no uso de verdade. */
class ShopProof {
  constructor(sandbox) {
    this.sandbox = sandbox;
  }

  async open(env) {
    this.simulator = await Simulator.start({ port: Sandbox.ports, seed: 42 });
    const { url, api_key: apiKey, webhook_secret: secret } = this.simulator.startLine();
    const port = await Sandbox.freePort();
    this.secret = secret;
    this.shop = `http://127.0.0.1:${port}`;
    this.client = new PaydrillClient({ baseUrl: url, apiKey });
    this.control = new SimControl(url);
    await this.sandbox.serve(process.execPath, [MAIN], {
      env: { ...process.env, BUG: '', CREDITO: '', ...env, PORT: String(port), PAYDRILL_URL: url, PAYDRILL_API_KEY: apiKey, PAYDRILL_WEBHOOK_SECRET: secret },
    });
    await this.client.webhookEndpoints.create({ url: `${this.shop}/webhooks/paydrill` });
  }

  async close() {
    await this.sandbox.stop();
    await this.simulator?.close();
  }

  /** @returns {Promise<{status: number, body: any}>} */
  async post(path, body, headers = {}) {
    const response = await fetch(this.shop + path, {
      method: 'POST',
      headers: { Connection: 'close', 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  async probe(reference, secret = this.secret) {
    const target = `/paydrill/probe?reference=${reference}`;
    const timestamp = Math.floor(Date.now() / 1_000);
    const signature = `v1=${createHmac('sha256', secret).update(`${timestamp}.${target}`).digest('hex')}`;
    const response = await fetch(this.shop + target, {
      headers: { Connection: 'close', 'X-Paydrill-Timestamp': String(timestamp), 'X-Paydrill-Signature': signature },
    });
    return response.status === 200 ? response.json() : response.status;
  }

  /** Espera todo aviso ter resposta e, depois, a fila de 150 ms da loja esvaziar. */
  async settle(reference) {
    let last = '';
    let still = 0;
    await Sandbox.until(async () => {
      const now = JSON.stringify([await this.probe(reference), this.simulator.deliveries.count(), this.simulator.kernel.tape.hash()]);
      still = now === last ? still + 1 : 0;
      last = now;
      return still >= 12;
    }, 'a loja assentar');
    return this.probe(reference);
  }

  async buyAndRefund() {
    const { status, body: order } = await this.post('/checkout', { cart: 'c1', method: 'pix' });
    assert.equal(status, 201);
    assert.deepEqual(await this.probe(order.reference), { credited: 0, refunded: 0 });
    await this.control.pay(order.charge_id);
    assert.deepEqual(await this.settle(order.reference), { credited: 4990, refunded: 0 });

    const path = `/orders/${order.reference}/refund`;
    const refunds = [];
    for (const [amount, requestId] of [[1000, 'r1'], [500, 'r2'], [1000, 'r1']]) {
      const refund = await this.post(path, { amount, request_id: requestId });
      assert.equal(refund.status, 201);
      refunds.push(refund.body.refund_id);
    }
    assert.equal(refunds[0], refunds[2]);
    assert.equal((await this.client.refunds.list({ charge_id: order.charge_id })).data.length, 2);
    assert.deepEqual(await this.settle(order.reference), { credited: 4990, refunded: 1500 });
    const exceeding = await this.post(path, { amount: 4000, request_id: 'r3' });
    assert.deepEqual([exceeding.status, exceeding.body.code], [422, 'refund_exceeds_balance']);
  }

  async refuseIntruders() {
    assert.equal(await this.probe('pedido-c1', 'outro'), 401);
    assert.equal((await fetch(`${this.shop}/paydrill/probe?reference=pedido-c1`)).status, 401);
    assert.equal((await this.post('/webhooks/paydrill', { type: 'charge.paid' })).status, 401);
    assert.equal((await this.post('/checkout', { cart: '../x', method: 'pix' })).status, 422);
    assert.equal((await this.post('/orders/nenhum/refund', { amount: 1, request_id: 'r' })).status, 404);
  }

  /** Quantas vezes a loja cobrou, creditou e estornou quando tudo chega em dobro e ao mesmo tempo. */
  async hammer() {
    const cart = { cart: 'c2', method: 'card' };
    await this.control.setProfile({ duplicate: 8 });
    const [order] = (await Promise.all(Array.from({ length: 8 }, () => this.post('/checkout', cart)))).map(({ body }) => body);
    const charges = (await this.client.charges.list({ reference: order.reference })).data;
    await this.settle(order.reference);
    const path = `/orders/${order.reference}/refund`;
    await Promise.all(Array.from({ length: 4 }, () => this.post(path, { amount: 100, request_id: 'r1' })));
    const refunds = await Promise.all(charges.map(({ id }) => this.client.refunds.list({ charge_id: id })));
    const { credited } = await this.settle(order.reference);
    return { charges: charges.length, credits: credited / 4990 / charges.length, refunds: refunds.flatMap(({ data }) => data).length };
  }
}

await Sandbox.run(async (sandbox) => {
  const proof = new ShopProof(sandbox);
  const inShop = async (env, work) => {
    try {
      await proof.open(env);
      await work();
    } finally {
      await proof.close();
    }
  };

  for (const CREDITO of ['', 'adiado']) {
    const name = CREDITO || 'normal';
    await inShop({ CREDITO }, async () => {
      await proof.buyAndRefund();
      await proof.refuseIntruders();
      assert.deepEqual(await proof.hammer(), { charges: 1, credits: 1, refunds: 1 });
    });
    console.log(`crédito ${name}: creditado = pago, dois parciais, pedido repetido não duplica`);

    await inShop({ CREDITO, BUG: 'credito' }, async () => {
      const { credits } = await proof.hammer();
      assert.ok(credits > 1, 'BUG=credito não duplicou o crédito');
      console.log(`crédito ${name}, BUG=credito: creditou ${credits} vezes`);
    });
  }
  await inShop({ BUG: 'cobranca' }, async () => {
    const { charges } = await proof.hammer();
    assert.ok(charges > 1, 'BUG=cobranca não duplicou a cobrança');
    console.log(`BUG=cobranca: cobrou ${charges} vezes`);
  });
  await inShop({ BUG: 'estorno' }, async () => {
    const { refunds } = await proof.hammer();
    assert.ok(refunds > 1, 'BUG=estorno não duplicou o estorno');
    console.log(`BUG=estorno: estornou ${refunds} vezes`);
  });
});
console.log('LOJA-TS OK');
