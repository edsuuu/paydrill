import { DELIVERY_PROFILES } from '../contract.ts';
import type {
  CommandBodies,
  DeliveryAnomaly,
  DeliveryLine,
  DeliveryProfile,
  KernelModule,
  SimEvent,
  WebhookEndpoint,
} from '../contract.ts';
import type { Kernel } from '../core/Kernel.ts';
import { Refusal } from '../core/Refusal.ts';

const RETRY_AFTER_MS = [60_000, 300_000, 1_800_000];
const UNSENT = { delivery_order: null, status: null, response_body: null, error: null, duration_ms: null };

/** Um lote é um aviso ou as cópias dele com o mesmo horário: sai junto, e o próximo lote espera todas as respostas. */
type Batch = string[];

interface EndpointQueue {
  endpoint: WebhookEndpoint;
  waiting: Batch[];
  sending: Set<string>;
  window: Batch[] | null;
  held: string[];
  sent: number;
}

export class DeliveryPlanner implements KernelModule {
  readonly commands: KernelModule['commands'] = {
    'endpoint.create': (body) => this.createEndpoint(body),
    'endpoint.delete': (body) => this.deleteEndpoint(body.endpoint_id),
    'profile.set': (body) => {
      this.profile = body.profile;
    },
    'delivery.result': (body) => this.finish(body),
    'delivery.resend': (body) => this.resend(body.delivery_id),
    'delivery.hold': (body) => this.hold(body.on),
    'delivery.release': (body) => this.release(body.event_id, body.copies),
  };
  readonly timers: KernelModule['timers'] = {
    'delivery.due': (body) => this.arrive(body.delivery_ids),
    'delivery.window': (body) => this.closeWindow(body.endpoint_id),
  };
  profile: DeliveryProfile = DELIVERY_PROFILES.ordenado;
  private readonly queues = new Map<string, EndpointQueue>();
  private readonly deliveries = new Map<string, DeliveryLine>();
  private readonly kernel: Kernel;
  private holding = false;

  constructor(kernel: Kernel) {
    this.kernel = kernel;
  }

  onEvent(event: SimEvent): void {
    for (const queue of this.queues.values()) {
      if (queue.endpoint.events === null || queue.endpoint.events.includes(event.type)) {
        this.plan(event, queue);
      }
    }
  }

  endpoints(): WebhookEndpoint[] {
    return [...this.queues.values()].map(({ endpoint }) => endpoint);
  }

  unanswered(): string[] {
    return [...this.deliveries.values()].flatMap(({ id, state }) => (state === 'sent' ? id : []));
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
    this.queues.set(endpoint.id, { endpoint, waiting: [], sending: new Set(), window: null, held: [], sent: 0 });
    return endpoint;
  }

  /** O que ainda não saiu vira `dropped`, para a fita não mostrar para sempre um aviso que nunca vai sair. */
  private deleteEndpoint(id: string): WebhookEndpoint {
    const { endpoint } = this.queue(id);
    this.queues.delete(id);
    for (const delivery of this.deliveries.values()) {
      if (delivery.endpoint_id === id && ['planned', 'held'].includes(delivery.state)) {
        this.update({ ...delivery, state: 'dropped', anomalies: DeliveryPlanner.marked(delivery, 'dropped') });
      }
    }
    return endpoint;
  }

  /** Ordem do perfil: descarta, duplica, atrasa. Reordenar fica para a chegada do horário, em `arrive`. */
  private plan(event: SimEvent, queue: EndpointQueue): void {
    if (this.holding) {
      queue.held.push(this.add(event.id, queue, { state: 'held' }));
      return;
    }
    if (this.happens(this.profile.drop)) {
      this.add(event.id, queue, { state: 'dropped', anomalies: ['dropped'] });
      return;
    }

    const copies = this.happens(this.profile.duplicate_chance) ? this.profile.duplicate : 1;
    const batches = new Map<number, Batch>();
    for (let copy = 0; copy < copies; copy += 1) {
      const delay = this.happens(this.profile.delay_chance) ? this.drawDelay() : 0;
      const due = this.kernel.time + copy * this.profile.gap_ms + delay;
      const anomalies: DeliveryAnomaly[] = [...(copy > 0 ? ['duplicate' as const] : []), ...(delay > 0 ? ['delayed' as const] : [])];
      const id = this.add(event.id, queue, { due_at: new Date(due).toISOString(), anomalies });
      batches.set(due, [...(batches.get(due) ?? []), id]);
    }
    for (const [due, batch] of batches) {
      this.kernel.schedule('delivery.due', due, { delivery_ids: batch });
    }
  }

  private happens(chance: number): boolean {
    return chance > 0 && this.kernel.deliveryRandom.next() < chance;
  }

  private drawDelay(): number {
    const [from, to] = this.profile.delay_ms;
    return from + Math.floor(this.kernel.deliveryRandom.next() * (to - from + 1));
  }

  private add(eventId: string, queue: EndpointQueue, fields: Partial<DeliveryLine> = {}): string {
    const id = this.kernel.deliveryRandom.id('dlv');
    this.update({
      id,
      event_id: eventId,
      endpoint_id: queue.endpoint.id,
      attempt: 1,
      due_at: this.kernel.iso(),
      state: 'planned',
      anomalies: [],
      ...UNSENT,
      ...fields,
    });
    return id;
  }

  private arrive(batch: Batch): void {
    const { endpoint_id, attempt } = this.get(batch[0] ?? '');
    const queue = this.queues.get(endpoint_id);
    if (!queue) {
      return;
    }
    if (this.holding) {
      this.keep(queue, batch);
      return;
    }
    if (this.profile.reorder_window_ms > 0 && attempt === 1) {
      this.joinWindow(queue, batch);
      return;
    }
    this.enqueue(queue, batch);
  }

  private joinWindow(queue: EndpointQueue, batch: Batch): void {
    if (queue.window === null) {
      queue.window = [];
      this.kernel.schedule('delivery.window', this.kernel.time + this.profile.reorder_window_ms, { endpoint_id: queue.endpoint.id });
    }
    queue.window.push(batch);
  }

  private closeWindow(endpointId: string): void {
    const queue = this.queues.get(endpointId);
    if (!queue?.window) {
      return;
    }
    const batches = queue.window;
    queue.window = null;
    if (this.holding) {
      this.keep(queue, batches.flat());
      return;
    }
    const deliveries = batches.flat().map((id) => this.get(id));
    if (new Set(deliveries.map((delivery) => delivery.event_id)).size > 1) {
      for (const delivery of deliveries) {
        this.deliveries.set(delivery.id, { ...delivery, anomalies: DeliveryPlanner.marked(delivery, 'reordered') });
      }
    }
    queue.waiting.push(...batches.reverse());
    this.sendNext(queue);
  }

  private enqueue(queue: EndpointQueue, batch: Batch): void {
    queue.waiting.push(batch);
    this.sendNext(queue);
  }

  private sendNext(queue: EndpointQueue): void {
    if (queue.sending.size > 0) {
      return;
    }
    for (const id of queue.waiting.shift() ?? []) {
      const delivery = this.get(id);
      const event = this.kernel.event(delivery.event_id);
      if (!event) {
        throw new Error(`Entrega ${id} sem evento.`);
      }
      queue.sending.add(id);
      queue.sent += 1;
      this.update({ ...delivery, state: 'sent', delivery_order: queue.sent });
      this.kernel.send({ delivery_id: id, url: queue.endpoint.url, attempt: delivery.attempt, event });
    }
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

    const queue = this.queues.get(delivery.endpoint_id);
    if (!queue) {
      return;
    }
    if (!accepted) {
      this.retry(finished, queue);
    }
    queue.sending.delete(delivery.id);
    this.sendNext(queue);
  }

  /** Com o ataque segurando as entregas, a nova tentativa também espera ser solta. */
  private retry(failed: DeliveryLine, queue: EndpointQueue): void {
    const wait = RETRY_AFTER_MS[failed.attempt - 1];
    if (wait === undefined) {
      return;
    }
    const due = this.kernel.time + wait;
    this.update({
      ...failed,
      ...UNSENT,
      attempt: failed.attempt + 1,
      due_at: new Date(due).toISOString(),
      state: this.holding ? 'held' : 'planned',
      anomalies: DeliveryPlanner.marked(failed, 'retry'),
    });
    if (this.holding) {
      queue.held.push(failed.id);
      return;
    }
    this.kernel.schedule('delivery.due', due, { delivery_ids: [failed.id] });
  }

  /** Pedido de uma pessoa: sai na hora, mesmo com o relógio parado. O que ainda vai sair sozinho é recusado. */
  private resend(id: string): DeliveryLine {
    const delivery = this.get(id);
    if (!['ok', 'failed', 'dropped'].includes(delivery.state)) {
      throw new Refusal(409, 'invalid_state', 'Esta entrega ainda vai sair ou espera resposta. Avance o relógio em vez de reenviar.', {
        current_status: delivery.state,
      });
    }
    const queue = this.queue(delivery.endpoint_id);
    const neverSent = delivery.state === 'dropped';
    this.update({
      ...delivery,
      ...UNSENT,
      attempt: neverSent ? delivery.attempt : delivery.attempt + 1,
      due_at: this.kernel.iso(),
      state: 'planned',
      anomalies: neverSent ? delivery.anomalies : DeliveryPlanner.marked(delivery, 'retry'),
    });
    this.enqueue(queue, [id]);
    return this.get(id);
  }

  /** Ao soltar tudo no fim, nada se perde: o que ficou retido sai em série, na ordem em que foi planejado. */
  private hold(on: boolean): void {
    if (on === this.holding) {
      return;
    }
    this.holding = on;
    for (const queue of this.queues.values()) {
      if (on) {
        const waiting = queue.waiting.flat();
        queue.waiting = [];
        this.keep(queue, waiting);
        continue;
      }
      const held = queue.held;
      queue.held = [];
      for (const id of held) {
        this.enqueue(queue, this.ready(id));
      }
    }
  }

  private keep(queue: EndpointQueue, ids: string[]): void {
    for (const id of ids) {
      this.update({ ...this.get(id), state: 'held' });
      queue.held.push(id);
    }
  }

  private release(eventId: string, copies: number): DeliveryLine[] {
    if (!this.kernel.event(eventId)) {
      throw Refusal.notFound('Evento não encontrado.');
    }
    const released: string[] = [];
    for (const queue of this.queues.values()) {
      const ids = queue.held.filter((id) => this.get(id).event_id === eventId);
      queue.held = queue.held.filter((id) => !ids.includes(id));
      for (const [index, id] of ids.entries()) {
        const batch = this.ready(id);
        for (let copy = 1; index === 0 && copy < copies; copy += 1) {
          batch.push(this.add(eventId, queue, { anomalies: ['duplicate'] }));
        }
        released.push(...batch);
        this.enqueue(queue, batch);
      }
    }
    return released.map((id) => this.get(id));
  }

  private ready(id: string): Batch {
    this.update({ ...this.get(id), state: 'planned', due_at: this.kernel.iso() });
    return [id];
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

  private queue(endpointId: string): EndpointQueue {
    const queue = this.queues.get(endpointId);
    if (!queue) {
      throw Refusal.notFound('Endpoint não encontrado.');
    }
    return queue;
  }

  private static marked(delivery: DeliveryLine, anomaly: DeliveryAnomaly): DeliveryAnomaly[] {
    return [...new Set([...delivery.anomalies, anomaly])];
  }
}
