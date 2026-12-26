import type { Charge, ClockMode, OutgoingDelivery } from '../../src/contract.ts';
import { Journal } from '../../src/core/Journal.ts';
import type { Kernel } from '../../src/core/Kernel.ts';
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

  eventTypes(): string[] {
    return this.kernel.allEvents().map((event) => event.type);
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
