import { createServer } from 'node:http';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SimEvent } from '../../src/contract.ts';
import { ApiError, PaydrillClient, Probe, Webhook } from '../../src/client/index.ts';
import type { Simulator } from '../../src/simulator.ts';
import { Ports } from '../support/Ports.ts';

const PRICE = 4990;

/** Cada opção é um jeito de o app ser diferente. Sem nenhuma, ele é correto. */
export interface VictimOptions {
  serial?: boolean;
  withoutProbe?: boolean;
  probeIgnoresHold?: boolean;
  checkoutStatus?: number;
  usesOtherProvider?: boolean;
  newReferenceEverySession?: boolean;
  neverCredits?: boolean;
  creditAfterMs?: number;
  secondCreditAfterMs?: number;
  ignoresRefundBeforePayment?: boolean;
  refusesRefundBeforePayment?: boolean;
  listensOnlyTo?: 'refund.succeeded' | 'charge.refunded';
  authorization?: string;
}

interface Order {
  chargeId: string | null;
  credited: number;
  refunded: number;
}

interface SeenRequest {
  path: string;
  headers: IncomingHttpHeaders;
}

export class VictimApp {
  url = '';
  readonly requests: SeenRequest[] = [];
  readonly notices: { type: string; reference: string }[] = [];
  private readonly options: VictimOptions;
  private readonly orders = new Map<string, Order>();
  private readonly seenEvents = new Set<string>();
  private readonly server = createServer((request, response) => void this.answer(request, response));
  private client = new PaydrillClient({ baseUrl: 'http://127.0.0.1:1', apiKey: 'nenhuma' });
  private secret = '';
  private session = 0;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(options: VictimOptions) {
    this.options = options;
  }

  static async start(context: TestContext, options: VictimOptions = {}): Promise<VictimApp> {
    const app = new VictimApp(options);
    app.url = `http://127.0.0.1:${await Ports.listen(app.server)}`;
    context.after(async () => {
      const closed = new Promise((resolve) => app.server.close(resolve));
      app.server.closeAllConnections();
      await closed;
    });
    return app;
  }

  /** Aponta para um simulador, com o estado que já tinha: é o app cujo banco não voltou ao início. */
  connect(simulator: Simulator): void {
    const { url, api_key: apiKey, webhook_secret: secret } = simulator.startLine();
    this.client = new PaydrillClient({ baseUrl: url, apiKey });
    this.secret = secret;
    this.session += 1;
    simulator.kernel.apply('endpoint.create', { url: `${this.url}/webhook`, events: null });
  }

  requestsTo(path: string): SeenRequest[] {
    return this.requests.filter((request) => request.path.startsWith(path));
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = await request.toArray();
    const path = request.url ?? '';
    this.requests.push({ path, headers: request.headers });
    const work = (): Promise<[number, object]> =>
      this.route(path, request.headers, Buffer.concat(chunks).toString('utf8')).catch((error: unknown) => [error instanceof ApiError ? error.status : 500, {}]);
    const reply = this.options.serial ? this.queue.then(work) : work();
    this.queue = reply;
    const [status, body] = await reply;
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  }

  private async route(path: string, headers: IncomingHttpHeaders, rawBody: string): Promise<[number, object]> {
    if (path.startsWith('/webhook')) {
      return [await this.receive(Webhook.verify({ rawBody, headers, secret: this.secret })), {}];
    }
    if (path.startsWith('/probe') && !this.options.withoutProbe) {
      if (this.options.probeIgnoresHold && path.includes('hold')) {
        return [200, { credited: 0, refunded: 0 }];
      }
      const { status, body } = await Probe.respond({ target: path, headers, secret: this.secret }, (reference) => this.orders.get(reference));
      return [status, body];
    }
    if (this.options.authorization !== undefined && headers.authorization !== this.options.authorization) {
      return [401, {}];
    }
    if (path === '/checkout') {
      return this.checkout(JSON.parse(rawBody).cart);
    }
    if (path === '/refund') {
      return this.refund(JSON.parse(rawBody));
    }
    return [404, {}];
  }

  private async checkout(cart: string): Promise<[number, object]> {
    if (this.options.checkoutStatus !== undefined) {
      return [this.options.checkoutStatus, {}];
    }
    const reference = this.options.newReferenceEverySession ? `${cart}-${this.session}` : cart;
    const order = this.order(reference);
    if (order.chargeId === null && !this.options.usesOtherProvider) {
      const charge = await this.client.charges.create({ method: 'pix', amount: PRICE, reference }, { idempotencyKey: reference });
      order.chargeId = charge.id;
    }
    return [201, { reference }];
  }

  private async refund({ reference, amount, id }: { reference: string; amount: number; id: string }): Promise<[number, object]> {
    const { chargeId } = this.order(reference);
    await this.client.refunds.create({ charge_id: chargeId ?? '', amount }, { idempotencyKey: `${reference}:${id}` });
    return [201, {}];
  }

  private async receive(event: SimEvent): Promise<number> {
    const { object } = event.data;
    const { listensOnlyTo = 'refund.succeeded', creditAfterMs, secondCreditAfterMs, neverCredits } = this.options;
    this.notices.push({ type: event.type, reference: object.reference });
    const order = this.order(object.reference);
    if (event.type === 'charge.paid') {
      if (this.seenEvents.has(event.id) || neverCredits) {
        return 200;
      }
      this.seenEvents.add(event.id);
      if (creditAfterMs === undefined) {
        order.credited += object.amount;
      } else {
        void sleep(creditAfterMs).then(() => (order.credited += object.amount));
      }
      if (secondCreditAfterMs !== undefined) {
        void sleep(secondCreditAfterMs).then(() => (order.credited += object.amount));
      }
      return 200;
    }
    if (event.type !== listensOnlyTo || this.seenEvents.has(event.id)) {
      return 200;
    }
    if (order.credited === 0 && this.options.refusesRefundBeforePayment) {
      return 409;
    }
    this.seenEvents.add(event.id);
    if (order.credited === 0 && this.options.ignoresRefundBeforePayment) {
      return 200;
    }
    order.refunded = 'amount_refunded' in object ? object.amount_refunded : order.refunded + object.amount;
    return 200;
  }

  private order(reference: string): Order {
    const order = this.orders.get(reference) ?? { chargeId: null, credited: 0, refunded: 0 };
    this.orders.set(reference, order);
    return order;
  }
}
