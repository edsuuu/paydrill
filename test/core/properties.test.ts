import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CommandBodies, CommandType, Resource, SimEvent } from '../../src/contract.ts';
import { DELIVERY_PROFILES } from '../../src/contract.ts';
import { Refusal } from '../../src/core/Refusal.ts';
import { SeededRandom } from '../../src/core/SeededRandom.ts';
import { TestCards } from '../../src/core/TestCards.ts';
import { Bench } from '../support/Bench.ts';

const SEEDS = 200;
const COMMANDS = 300;

/** Copiada de docs/arquitetura.md, e não de StateTable: é ela que está sendo conferida. */
const ALLOWED: Record<string, string[]> = {
  'charge:new': ['pending', 'paid', 'declined', 'in_review'],
  'charge:pending': ['paid', 'expired', 'canceled'],
  'charge:in_review': ['paid', 'declined'],
  'charge:paid': ['partially_refunded', 'refunded', 'disputed'],
  'charge:partially_refunded': ['partially_refunded', 'refunded', 'disputed'],
  'charge:disputed': ['paid', 'partially_refunded', 'charged_back'],
  'refund:new': ['succeeded'],
  'dispute:new': ['open'],
  'dispute:open': ['won', 'lost'],
  'subscription:new': ['active'],
  'subscription:active': ['active', 'past_due', 'canceled'],
  'subscription:past_due': ['active', 'past_due', 'canceled'],
};

interface Findings {
  transitions: string[];
  overRefunded: string[];
  orphans: string[];
  replays: string[];
  events: Set<string>;
  applied: number;
}

class RandomRun {
  private readonly bench: Bench;
  private readonly random: SeededRandom;
  private readonly findings: Findings;
  private readonly last = new Map<string, Resource>();

  constructor(seed: number, findings: Findings) {
    this.bench = new Bench({ seed, mode: seed % 2 === 0 ? 'auto' : 'manual' });
    this.random = new SeededRandom(seed, 'attack');
    this.findings = findings;
    this.bench.kernel.register({ onEvent: (event) => this.inspect(event) });
  }

  play(): void {
    this.bench.endpoint();
    for (let step = 0; step < COMMANDS; step += 1) {
      this.bench.wall += Math.floor(this.random.next() * 60_000);
      this.step();
      this.checkResources();
    }
    const { report } = Bench.reopen(this.bench.journal);
    if (report.diverged !== null || report.hash !== this.bench.kernel.tape.hash()) {
      this.findings.replays.push(`semente ${this.bench.kernel.seed}`);
    }
  }

  private step(): void {
    if (this.bench.waitingAnswer() > 0 && this.random.next() < 0.4) {
      this.bench.answer(this.pick([200, 200, 500]));
      return;
    }
    const { kernel } = this.bench;
    const chargeId = this.pick(kernel.charges.list())?.id ?? 'ch_nada';
    const amount = 1 + Math.floor(this.random.next() * 3_000);
    const cardToken = this.pick(TestCards.all).token;
    this.pick<() => void>([
      () => this.apply('charge.create', { method: 'pix', amount, reference: 'pedido' }),
      () => this.apply('charge.create', { method: 'card', amount, reference: 'pedido', card_token: cardToken }),
      () => this.apply('charge.create', { method: 'card', amount, reference: 'pedido', card_token: cardToken }),
      () => this.apply('charge.pay', { charge_id: chargeId }),
      () => this.apply('charge.cancel', { charge_id: chargeId }),
      () => this.apply('charge.review', { charge_id: chargeId, approve: this.random.next() < 0.5 }),
      () => this.apply('charge.dispute', { charge_id: chargeId }),
      () => this.apply('refund.create', { charge_id: chargeId, amount }),
      () => this.apply('refund.create', { charge_id: chargeId, amount: 1 + (amount % 300) }),
      () => this.apply('refund.create', { charge_id: chargeId }),
      () => this.apply('dispute.resolve', { dispute_id: this.pick(kernel.disputes.list())?.id ?? 'dp_nada', outcome: this.pick(['won', 'lost']) }),
      () => this.apply('subscription.create', { card_token: cardToken, amount, interval: this.pick(['day', 'week', 'month']), reference: 'plano' }),
      () => this.apply('subscription.cancel', { subscription_id: this.subscriptionId() }),
      () => this.apply('clock.advance', { advance: this.pick(['0s', '30s', '10m', '1h', '1d', '3d', '1mo']) }),
      () => this.apply('profile.set', { profile: this.pick(Object.values(DELIVERY_PROFILES)) }),
      () => this.apply('delivery.hold', { on: this.random.next() < 0.3 }),
      () => this.apply('delivery.release', { event_id: this.pick(kernel.allEvents())?.id ?? 'evt_nada', copies: 2 }),
    ])();
  }

  private apply<Type extends CommandType>(type: Type, body: CommandBodies[Type]): void {
    try {
      this.bench.kernel.apply(type, body);
      this.findings.applied += 1;
    } catch (error) {
      if (!(error instanceof Refusal) || error.status >= 500) {
        throw error;
      }
    }
  }

  private subscriptionId(): string {
    return this.pick([...this.last.values()].filter(({ object }) => object === 'subscription'))?.id ?? 'sub_nada';
  }

  private inspect({ type, data: { object } }: SimEvent): void {
    this.findings.events.add(type);
    if (this.stored(object) !== object) {
      this.findings.orphans.push(`${type} ${object.id}`);
    }
    this.track(object);
  }

  private stored(resource: Resource): Resource | undefined {
    const { charges, refunds, disputes, subscriptions } = this.bench.kernel;
    const store = { charge: charges, refund: refunds, dispute: disputes, subscription: subscriptions }[resource.object];
    return store.get(resource.id);
  }

  private track(resource: Resource): void {
    const previous = this.last.get(resource.id);
    if (previous === resource) {
      return;
    }
    const from = `${resource.object}:${previous?.status ?? 'new'}`;
    const step = resource.version - (previous?.version ?? 0);
    if (step === 1 && !ALLOWED[from]?.includes(resource.status)) {
      this.findings.transitions.push(`${from} para ${resource.status}`);
    }
    if (step < 1) {
      this.findings.transitions.push(`${from} para ${resource.status} sem subir a versão`);
    }
    this.last.set(resource.id, resource);
  }

  private checkResources(): void {
    for (const charge of this.bench.kernel.charges.list()) {
      this.track(charge);
      const refunded = this.refundedOf(charge.id);
      const everPaid = !['pending', 'in_review', 'declined', 'expired', 'canceled'].includes(charge.status);
      if (refunded !== charge.amount_refunded || refunded > (everPaid ? charge.amount : 0)) {
        this.findings.overRefunded.push(`${charge.id}: ${refunded} de ${charge.amount}`);
      }
    }
  }

  private refundedOf(chargeId: string): number {
    let total = 0;
    for (const refund of this.bench.kernel.refunds.list(chargeId)) {
      total += refund.amount;
    }
    return total;
  }

  private pick<Item>(items: readonly [Item, ...Item[]]): Item;
  private pick<Item>(items: readonly Item[]): Item;
  private pick<Item>(items: readonly Item[]): Item | undefined {
    return items[Math.floor(this.random.next() * items.length)];
  }
}

const findings: Findings = { transitions: [], overRefunded: [], orphans: [], replays: [], events: new Set(), applied: 0 };
for (let seed = 1; seed <= SEEDS; seed += 1) {
  new RandomRun(seed, findings).play();
}

test('random_commands_never_leave_state_table', () => {
  assert.deepEqual(findings.transitions, []);
  assert.equal(findings.events.size, 15, 'o sorteio precisa passar por todos os eventos');
  assert.ok(findings.applied > (SEEDS * COMMANDS) / 3, `só ${findings.applied} comandos aceitos`);
});

test('refunds_never_exceed_paid', () => {
  assert.deepEqual(findings.overRefunded, []);
});

test('no_event_for_missing_resource', () => {
  assert.deepEqual(findings.orphans, []);
});

test('replay_of_random_run_matches', () => {
  assert.deepEqual(findings.replays, []);
});
