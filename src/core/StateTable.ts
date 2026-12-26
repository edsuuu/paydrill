import type { Charge, ChargeStatus, Dispute, DisputeStatus, Subscription, SubscriptionStatus } from '../contract.ts';
import { Refusal } from './Refusal.ts';

type Tracked = Charge | Dispute | Subscription;

export class StateTable {
  static readonly charge: Record<ChargeStatus, readonly ChargeStatus[]> = {
    pending: ['paid', 'expired', 'canceled'],
    in_review: ['paid', 'declined'],
    paid: ['partially_refunded', 'refunded', 'disputed'],
    partially_refunded: ['partially_refunded', 'refunded', 'disputed'],
    disputed: ['paid', 'partially_refunded', 'charged_back'],
    declined: [],
    expired: [],
    canceled: [],
    refunded: [],
    charged_back: [],
  };

  static readonly dispute: Record<DisputeStatus, readonly DisputeStatus[]> = {
    open: ['won', 'lost'],
    won: [],
    lost: [],
  };

  static readonly subscription: Record<SubscriptionStatus, readonly SubscriptionStatus[]> = {
    active: ['active', 'past_due', 'canceled'],
    past_due: ['active', 'past_due', 'canceled'],
    canceled: [],
  };

  /** Devolve um recurso novo: resposta já entregue e evento já emitido continuam com o estado de quando saíram. */
  static move<Item extends Tracked>(resource: Item, to: Item['status'], at: string, changes: Partial<Item> = {}): Item {
    const allowed: Record<string, readonly string[]> = StateTable[resource.object];
    if (!allowed[resource.status]?.includes(to)) {
      throw new Refusal(409, 'invalid_state', `Não é possível passar de "${resource.status}" para "${to}".`, {
        current_status: resource.status,
      });
    }
    return { ...resource, ...changes, status: to, version: resource.version + 1, updated_at: at };
  }
}
