import assert from 'node:assert/strict';
import type { Charge, ClockMode, ErrorCode, OutgoingDelivery } from '../../src/contract.ts';
import { Journal } from '../../src/core/Journal.ts';
import type { Kernel } from '../../src/core/Kernel.ts';
import { Refusal } from '../../src/core/Refusal.ts';
import type { DeliveryPlanner } from '../../src/delivery/DeliveryPlanner.ts';
import { Session } from '../../src/Session.ts';

export const START = Date.UTC(2026, 0, 31, 12);

interface BenchOptions {
  seed?: number;
  mode?: ClockMode;
}

/** Núcleo com relógio de parede e diário na memória, sem rede nem disco. */
export class Bench {
  wall = START;
  journal: string;
  readonly outbox: OutgoingDelivery[] = [];
  readonly kernel: Kernel;
  readonly deliveries: DeliveryPlanner;
  private answered = 0;

  constructor({ seed = 42, mode = 'auto' }: BenchOptions = {}) {
    const header = Journal.headerFor(seed, START, mode);
    this.journal = Journal.line(header);
    const session = new Session(header, {
      wall: () => this.wall,
      journal: (line) => {
        this.journal += line;
      },
      outbox: (delivery) => this.outbox.push(delivery),
    });
    this.kernel = session.kernel;
    this.deliveries = session.deliveries;
  }

  pix(reference = 'pedido', expiresIn?: number): Charge {
    const body = { method: 'pix' as const, amount: 1990, reference, ...(expiresIn && { expires_in: expiresIn }) };
    return this.kernel.apply('charge.create', body).result;
  }

  card(token: string, amount = 1990): Charge {
    return this.kernel.apply('charge.create', { method: 'card', amount, reference: 'pedido', card_token: token }).result;
  }

  advance(time: string): void {
    this.kernel.apply('clock.advance', { advance: time });
  }

  endpoint(): void {
    this.kernel.apply('endpoint.create', { url: 'http://127.0.0.1:4499/', events: null });
  }

  /** Responde ao aviso mais antigo que saiu e ainda não teve resposta. */
  answer(status: number): OutgoingDelivery {
    const delivery = this.outbox[this.answered];
    if (!delivery) {
      throw new Error('Nenhum aviso esperando resposta.');
    }
    this.answered += 1;
    this.kernel.apply('delivery.result', {
      delivery_id: delivery.delivery_id,
      status,
      response_body: '',
      error: null,
      duration_ms: 1,
    });
    return delivery;
  }

  waitingAnswer(): number {
    return this.outbox.length - this.answered;
  }

  eventTypes(): string[] {
    return this.kernel.allEvents().map((event) => event.type);
  }

  /** @throws {assert.AssertionError} quando o pedido é aceito ou recusado por outro motivo. */
  static refuses(action: () => unknown, status: number, code: ErrorCode, currentStatus?: string): void {
    assert.throws(action, (error) => {
      assert.ok(error instanceof Refusal, String(error));
      assert.deepEqual([error.status, error.code, error.details.current_status], [status, code, currentStatus]);
      return true;
    });
  }

  static reopen(raw: string): { session: Session; journal: Journal; report: ReturnType<Kernel['restore']> } {
    const journal = Journal.parse(raw);
    if (!journal.header) {
      throw new Error('Diário sem cabeçalho.');
    }
    const session = new Session(journal.header, { wall: () => START });
    return { session, journal, report: session.kernel.restore(journal.entries) };
  }
}
