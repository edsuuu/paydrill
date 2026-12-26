import { DELIVERY_PROFILES } from '../contract.ts';
import type {
  CommandBodies,
  DeliveryLine,
  DeliveryProfile,
  KernelModule,
  SimEvent,
  WebhookEndpoint,
} from '../contract.ts';
import type { Kernel } from '../core/Kernel.ts';
import { Refusal } from '../core/Refusal.ts';

const RETRY_AFTER_MS = [60_000, 300_000, 1_800_000];

interface EndpointQueue {
  endpoint: WebhookEndpoint;
  waiting: string[];
  sending: string | null;
  sent: number;
}

export class DeliveryPlanner implements KernelModule {
  readonly commands: KernelModule['commands'] = {
    'endpoint.create': (body) => this.createEndpoint(body),
    'profile.set': (body) => {
      this.profile = body.profile;
    },
    'delivery.result': (body) => this.finish(body),
  };
  readonly timers: KernelModule['timers'] = {
    'delivery.due': (body) => this.enqueue(body.delivery_id),
  };
  profile: DeliveryProfile = DELIVERY_PROFILES.ordenado;
  private readonly queues = new Map<string, EndpointQueue>();
  private readonly deliveries = new Map<string, DeliveryLine>();
  private readonly kernel: Kernel;

  constructor(kernel: Kernel) {
    this.kernel = kernel;
  }

  onEvent(event: SimEvent): void {
    for (const { endpoint } of this.queues.values()) {
      if (endpoint.events === null || endpoint.events.includes(event.type)) {
        this.plan(event, endpoint);
      }
    }
  }

  endpoints(): WebhookEndpoint[] {
    return [...this.queues.values()].map(({ endpoint }) => endpoint);
  }

  unanswered(): string[] {
    return [...this.queues.values()].flatMap(({ sending }) => sending ?? []);
  }

  count(): number {
    return this.deliveries.size;
  }

  private createEndpoint(body: CommandBodies['endpoint.create']): WebhookEndpoint {
    const endpoint: WebhookEndpoint = {
      id: this.kernel.deliveryRandom.id('we'),
      object: 'webhook_endpoint',
      simulation: true,
      url: body.url,
      events: body.events,
      secret: this.kernel.keys.webhook_secret,
      created_at: this.kernel.iso(),
    };
    this.queues.set(endpoint.id, { endpoint, waiting: [], sending: null, sent: 0 });
    return endpoint;
  }

  private plan(event: SimEvent, endpoint: WebhookEndpoint): void {
    const id = this.kernel.deliveryRandom.id('dlv');
    this.update({
      id,
      event_id: event.id,
      endpoint_id: endpoint.id,
      attempt: 1,
      due_at: this.kernel.iso(),
      state: 'planned',
      anomalies: [],
      delivery_order: null,
      status: null,
      response_body: null,
      error: null,
      duration_ms: null,
    });
    this.kernel.schedule('delivery.due', this.kernel.time, { delivery_id: id });
  }

  private enqueue(id: string): void {
    const queue = this.queueOf(this.get(id));
    queue.waiting.push(id);
    this.sendNext(queue);
  }

  private sendNext(queue: EndpointQueue): void {
    const id = queue.sending === null ? queue.waiting.shift() : undefined;
    if (!id) {
      return;
    }
    const delivery = this.get(id);
    const event = this.kernel.event(delivery.event_id);
    if (!event) {
      throw new Error(`Entrega ${id} sem evento.`);
    }
    queue.sending = id;
    queue.sent += 1;
    this.update({ ...delivery, state: 'sent', delivery_order: queue.sent });
    this.kernel.send({ delivery_id: id, url: queue.endpoint.url, attempt: delivery.attempt, event });
  }

  private finish(body: CommandBodies['delivery.result']): void {
    const delivery = this.get(body.delivery_id);
    if (delivery.state !== 'sent') {
      throw new Refusal(409, 'invalid_state', 'Esta entrega não está esperando resposta.', { current_status: delivery.state });
    }

    const accepted = body.status !== null && body.status >= 200 && body.status < 300;
    const finished: DeliveryLine = {
      ...delivery,
      state: accepted ? 'ok' : 'failed',
      status: body.status,
      response_body: body.response_body,
      error: body.interrupted ? 'interrupted' : body.error,
      duration_ms: body.duration_ms,
    };
    this.update(finished);
    if (!accepted) {
      this.retry(finished);
    }

    const queue = this.queueOf(delivery);
    queue.sending = null;
    this.sendNext(queue);
  }

  private retry(failed: DeliveryLine): void {
    const wait = RETRY_AFTER_MS[failed.attempt - 1];
    if (wait === undefined) {
      return;
    }
    const due = this.kernel.time + wait;
    this.update({
      ...failed,
      attempt: failed.attempt + 1,
      due_at: new Date(due).toISOString(),
      state: 'planned',
      anomalies: [...new Set([...failed.anomalies, 'retry' as const])],
      delivery_order: null,
      status: null,
      response_body: null,
      error: null,
      duration_ms: null,
    });
    this.kernel.schedule('delivery.due', due, { delivery_id: failed.id });
  }

  private update(delivery: DeliveryLine): void {
    this.deliveries.set(delivery.id, delivery);
    this.kernel.print({ kind: 'delivery', delivery });
  }

  private get(id: string): DeliveryLine {
    const delivery = this.deliveries.get(id);
    if (!delivery) {
      throw Refusal.notFound('Entrega não encontrada.');
    }
    return delivery;
  }

  private queueOf(delivery: DeliveryLine): EndpointQueue {
    const queue = this.queues.get(delivery.endpoint_id);
    if (!queue) {
      throw Refusal.notFound('Endpoint não encontrado.');
    }
    return queue;
  }
}
