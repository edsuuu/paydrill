import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError, PaydrillClient, Probe, SignatureError, Webhook } from 'paydrill';
import { Store } from './Store.ts';

const CREDIT_DELAY_MS = 150;
const MAX_BODY_BYTES = 64 * 1024;
const { PAYDRILL_URL: baseUrl, PAYDRILL_API_KEY: apiKey, PAYDRILL_WEBHOOK_SECRET: secret, PORT = '4493', BUG = '', CREDITO = '' } = process.env;

interface Reply {
  status: number;
  body: object;
}

class Shop {
  private readonly secret: string;
  private readonly store: Store;
  private readonly answerProbe: ReturnType<typeof Probe.handler>;

  constructor(client: PaydrillClient, secret: string) {
    this.secret = secret;
    this.store = new Store(client, BUG);
    this.answerProbe = Probe.handler({ secret, lookup: (reference) => this.store.balance(reference) });
  }

  listen(port: number): void {
    const server = createServer((request, response) => void this.answer(request, response));
    server.listen(port, '127.0.0.1', () => console.log(`Loja em http://127.0.0.1:${port}${BUG && ` com BUG=${BUG}`}`));
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { pathname } = new URL(request.url ?? '/', 'http://loja');
    if (request.method === 'GET' && pathname === '/paydrill/probe') {
      return this.answerProbe(request, response);
    }
    const { status, body } = await this.route(request, pathname).catch((error: unknown) => this.failure(error));
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
  }

  private async route(request: IncomingMessage, pathname: string): Promise<Reply> {
    const refundPath = /^\/orders\/([\w-]+)\/refund$/.exec(pathname);
    if (request.method !== 'POST') {
      return { status: 404, body: { error: 'Rota não encontrada.' } };
    }
    if (pathname === '/webhooks/paydrill') {
      return this.webhook(request);
    }
    if (pathname === '/checkout') {
      return this.checkout(request);
    }
    if (refundPath?.[1]) {
      return this.refund(request, refundPath[1]);
    }
    return { status: 404, body: { error: 'Rota não encontrada.' } };
  }

  private async checkout(request: IncomingMessage): Promise<Reply> {
    const { cart, method } = JSON.parse(await this.rawBody(request));
    if (typeof cart !== 'string' || !/^[\w-]{1,64}$/.test(cart) || (method !== 'pix' && method !== 'card')) {
      return { status: 422, body: { error: 'Envie {"cart": "abc-1", "method": "pix" ou "card"}.' } };
    }
    const { reference, charge } = await this.store.checkout(cart, method);
    return { status: 201, body: { reference, charge_id: charge.id, amount: charge.amount, copy_paste: charge.pix?.copy_paste ?? null } };
  }

  private async refund(request: IncomingMessage, reference: string): Promise<Reply> {
    const { amount, request_id: requestId } = JSON.parse(await this.rawBody(request));
    if (!Number.isInteger(amount) || amount < 1 || typeof requestId !== 'string' || !/^[\w-]{1,64}$/.test(requestId)) {
      return { status: 422, body: { error: 'Envie {"amount": centavos, "request_id": "abc-1"}.' } };
    }
    const refund = await this.store.refund(reference, amount, requestId);
    if (!refund) {
      return { status: 404, body: { error: 'Pedido sem cobrança.' } };
    }
    return { status: 201, body: { refund_id: refund.id, amount: refund.amount } };
  }

  /** O corpo é conferido como chegou. Com CREDITO=adiado a loja responde antes de creditar, como quem usa fila. */
  private async webhook(request: IncomingMessage): Promise<Reply> {
    const event = Webhook.verify({ rawBody: await this.rawBody(request), headers: request.headers, secret: this.secret });
    if (CREDITO === 'adiado') {
      setTimeout(() => void this.store.receive(event).catch((error: unknown) => this.failure(error)), CREDIT_DELAY_MS);
    } else {
      await this.store.receive(event);
    }
    return { status: 200, body: { received: true } };
  }

  private async rawBody(request: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        throw new SyntaxError('Corpo grande demais.');
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  private failure(error: unknown): Reply {
    if (error instanceof SignatureError) {
      return { status: 401, body: { error: error.message } };
    }
    if (error instanceof SyntaxError) {
      return { status: 400, body: { error: 'Corpo inválido.' } };
    }
    if (error instanceof ApiError && [409, 422].includes(error.status)) {
      return { status: error.status, body: { error: error.message, code: error.code } };
    }
    console.error('[ERRO] A loja falhou.', error);
    return error instanceof ApiError
      ? { status: 502, body: { error: 'O provedor de pagamento não atendeu.' } }
      : { status: 500, body: { error: 'A loja falhou.' } };
  }
}

if (!baseUrl || !apiKey || !secret) {
  console.error('Defina PAYDRILL_URL, PAYDRILL_API_KEY e PAYDRILL_WEBHOOK_SECRET com o que o simulador mostrou ao subir.');
  process.exit(64);
}
new Shop(new PaydrillClient({ baseUrl, apiKey }), secret).listen(Number(PORT));
