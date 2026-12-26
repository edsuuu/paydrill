import type { Charge, CommandBodies, KernelModule, Subscription, SubscriptionStatus } from '../contract.ts';
import { Kernel } from './Kernel.ts';
import { Refusal } from './Refusal.ts';
import { StateTable } from './StateTable.ts';

const DAY_MS = 86_400_000;
const INTERVAL_MS = { day: DAY_MS, week: 7 * DAY_MS };
const RETRY_GAPS_MS = [DAY_MS, 2 * DAY_MS, 2 * DAY_MS];

export class Subscriptions implements KernelModule {
  readonly commands: KernelModule['commands'] = {
    'subscription.create': (body) => this.create(body),
    'subscription.cancel': (body) => this.cancel(this.get(body.subscription_id)),
  };
  readonly timers: KernelModule['timers'] = {
    'subscription.cycle': (body) => this.charge(body.subscription_id),
    'subscription.retry': (body) => this.charge(body.subscription_id),
  };
  private readonly subscriptions = new Map<string, Subscription>();
  private readonly failures = new Map<string, number>();
  private readonly kernel: Kernel;

  constructor(kernel: Kernel) {
    this.kernel = kernel;
  }

  get(id: string): Subscription {
    const subscription = this.subscriptions.get(id);
    if (!subscription) {
      throw Refusal.notFound('Assinatura não encontrada.');
    }
    return subscription;
  }

  /**
   * Chamado quando uma cobrança da assinatura é paga ou recusada, na hora ou depois da análise.
   * Só daqui sai o próximo timer, então há no máximo um por assinatura.
   */
  settle(id: string, charge: Charge): void {
    const subscription = this.get(id);
    if (subscription.status === 'canceled') {
      return;
    }
    if (charge.status === 'paid') {
      this.renew(subscription, charge.id);
      return;
    }
    this.fail(subscription, charge.id);
  }

  private create(body: CommandBodies['subscription.create']): Subscription {
    this.kernel.charges.card(body.card_token);
    const createdAt = this.kernel.iso();
    const subscription: Subscription = {
      id: this.kernel.ids.id('sub'),
      object: 'subscription',
      simulation: true,
      card_token: body.card_token,
      amount: body.amount,
      currency: 'BRL',
      interval: body.interval,
      reference: body.reference,
      status: 'active',
      version: 1,
      latest_charge_id: null,
      next_charge_at: null,
      created_at: createdAt,
      updated_at: createdAt,
    };
    this.subscriptions.set(subscription.id, subscription);
    this.kernel.emit('subscription.created', subscription);
    this.charge(subscription.id);
    return this.get(subscription.id);
  }

  private charge(id: string): void {
    const { status, card_token, amount, reference, latest_charge_id } = this.get(id);
    if (status === 'canceled') {
      return;
    }
    this.kernel.charges.chargeCard({
      token: card_token,
      amount,
      reference,
      subscriptionId: id,
      renewal: latest_charge_id !== null,
    });
  }

  private renew(subscription: Subscription, chargeId: string): void {
    const due = this.nextCycle(subscription);
    const renewed = this.move(subscription, 'active', chargeId, due);
    this.failures.delete(subscription.id);
    this.kernel.schedule('subscription.cycle', due, { subscription_id: subscription.id });
    if (subscription.latest_charge_id !== null) {
      this.kernel.emit('subscription.renewed', renewed);
    }
  }

  private fail(subscription: Subscription, chargeId: string): void {
    const failures = (this.failures.get(subscription.id) ?? 0) + 1;
    const gap = RETRY_GAPS_MS[failures - 1];
    if (gap === undefined) {
      this.cancel(subscription, chargeId);
      return;
    }
    const due = this.kernel.time + gap;
    const late = this.move(subscription, 'past_due', chargeId, due);
    this.failures.set(subscription.id, failures);
    this.kernel.schedule('subscription.retry', due, { subscription_id: subscription.id, attempt: failures });
    if (failures === 1) {
      this.kernel.emit('subscription.past_due', late);
    }
  }

  private cancel(subscription: Subscription, chargeId: string | null = subscription.latest_charge_id): Subscription {
    const canceled = this.move(subscription, 'canceled', chargeId, null);
    this.kernel.emit('subscription.canceled', canceled);
    return canceled;
  }

  private move(subscription: Subscription, to: SubscriptionStatus, chargeId: string | null, due: number | null): Subscription {
    const moved = StateTable.move(subscription, to, this.kernel.iso(), {
      latest_charge_id: chargeId,
      next_charge_at: due === null ? null : new Date(due).toISOString(),
    });
    this.subscriptions.set(moved.id, moved);
    return moved;
  }

  /** Conta sempre do dia em que a assinatura nasceu: dia 31 vira 28 em fevereiro e volta a 31 em março. */
  private nextCycle({ created_at, interval }: Subscription): number {
    const start = Date.parse(created_at);
    let cycle = 0;
    let due = start;
    while (due <= this.kernel.time) {
      cycle += 1;
      due = interval === 'month' ? Kernel.addMonths(start, cycle) : start + cycle * INTERVAL_MS[interval];
    }
    return due;
  }
}
