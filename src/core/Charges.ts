import type { CardToken, Charge, ChargeStatus, CommandBodies, KernelModule, Metadata, TestCard } from '../contract.ts';
import { BrCode } from './BrCode.ts';
import type { Kernel } from './Kernel.ts';
import { Refusal } from './Refusal.ts';
import { StateTable } from './StateTable.ts';
import { DISPUTED_CARD, RENEWAL_DECLINED_CARD, TestCards } from './TestCards.ts';

const DEFAULT_EXPIRES_IN = 1_800;
const REVIEW_MS = 10 * 60_000;
const DISPUTE_AFTER_MS = 7 * 86_400_000;

export interface CardOrder {
  token: string;
  amount: number;
  reference: string;
  metadata?: Metadata;
  subscriptionId?: string;
  renewal?: boolean;
}

type OpeningFields = Pick<Charge, 'method' | 'amount' | 'reference' | 'status'> & Partial<Charge>;

export class Charges implements KernelModule {
  readonly commands: KernelModule['commands'] = {
    'token.create': (body) => this.createToken(body.test_card),
    'charge.create': (body) => this.create(body),
    'charge.pay': (body) => this.pay(body.charge_id),
    'charge.cancel': (body) => this.transition(this.get(body.charge_id), 'canceled'),
    'charge.review': (body) => this.review(body.charge_id, body.approve),
  };
  readonly timers: KernelModule['timers'] = {
    'charge.expire': (body) => this.expire(body.charge_id),
    'charge.review': (body) => this.finishReview(body.charge_id),
  };
  private readonly charges = new Map<string, Charge>();
  private readonly tokens = new Map<string, TestCard>();
  private readonly kernel: Kernel;

  constructor(kernel: Kernel) {
    this.kernel = kernel;
  }

  get(id: string): Charge {
    const charge = this.charges.get(id);
    if (!charge) {
      throw Refusal.notFound('Cobrança não encontrada.');
    }
    return charge;
  }

  list(reference: string | null = null): Charge[] {
    const all = [...this.charges.values()];
    return reference === null ? all : all.filter((charge) => charge.reference === reference);
  }

  count(): number {
    return this.charges.size;
  }

  /**
   * As rotas chamam antes de `Kernel.apply`: quem manda um número de cartão no lugar do
   * token é recusado sem que o valor chegue ao diário. A mensagem não repete o que veio.
   *
   * @throws {Refusal}
   */
  card(token: string): TestCard {
    const card = TestCards.byToken(token) ?? this.tokens.get(token);
    if (!card) {
      throw new Refusal(422, 'not_a_test_card', 'Este token não é de um cartão de teste. Veja a lista em GET /_sim/cards.', {
        param: 'card_token',
      });
    }
    return card;
  }

  chargeCard({ token, amount, reference, metadata = {}, subscriptionId, renewal = false }: CardOrder): Charge {
    const card = this.card(token);
    const renewalDeclined = renewal && card.token === RENEWAL_DECLINED_CARD;
    const status = renewalDeclined ? 'declined' : card.outcome;
    const charge = this.open(this.kernel.ids.id('ch'), {
      method: 'card',
      amount,
      reference,
      metadata,
      status,
      decline_reason: renewalDeclined ? 'insufficient_funds' : status === 'declined' ? card.decline_reason : null,
      card: { token },
      subscription_id: subscriptionId ?? null,
    });
    if (status === 'in_review') {
      this.kernel.schedule('charge.review', this.kernel.time + REVIEW_MS, { charge_id: charge.id });
    }
    this.announce(charge, status);
    return charge;
  }

  /** Troca o status sem emitir evento: estorno e contestação emitem os deles. */
  move(charge: Charge, to: ChargeStatus, changes: Partial<Charge> = {}): Charge {
    const moved = StateTable.move(charge, to, this.kernel.iso(), changes);
    this.charges.set(moved.id, moved);
    return moved;
  }

  private createToken(testCard: string): CardToken {
    const card = this.card(testCard);
    const token: CardToken = {
      id: this.kernel.ids.id('tok'),
      object: 'token',
      simulation: true,
      test_card: card.token,
      created_at: this.kernel.iso(),
    };
    this.tokens.set(token.id, card);
    return token;
  }

  private create(body: CommandBodies['charge.create']): Charge {
    const { amount, reference, metadata = {} } = body;
    if (body.method === 'card') {
      return this.chargeCard({ token: body.card_token ?? '', amount, reference, metadata });
    }

    const id = this.kernel.ids.id('ch');
    const expiresAt = this.kernel.time + (body.expires_in ?? DEFAULT_EXPIRES_IN) * 1_000;
    this.kernel.schedule('charge.expire', expiresAt, { charge_id: id });
    return this.open(id, {
      method: 'pix',
      amount,
      reference,
      metadata,
      status: 'pending',
      pix: {
        copy_paste: BrCode.copyPaste(amount, id),
        qr_svg_url: `/v1/charges/${id}/qr.svg`,
        expires_at: new Date(expiresAt).toISOString(),
      },
    });
  }

  private open(id: string, fields: OpeningFields): Charge {
    const { method, amount, reference, status } = fields;
    const charge: Charge = {
      id,
      object: 'charge',
      simulation: true,
      method,
      amount,
      currency: 'BRL',
      reference,
      status,
      version: 1,
      amount_refunded: 0,
      decline_reason: fields.decline_reason ?? null,
      pix: fields.pix ?? null,
      card: fields.card ?? null,
      subscription_id: fields.subscription_id ?? null,
      metadata: fields.metadata ?? {},
      created_at: this.kernel.iso(),
      updated_at: this.kernel.iso(),
    };
    this.charges.set(id, charge);
    this.kernel.emit('charge.created', charge);
    return charge;
  }

  private pay(id: string): Charge {
    const charge = this.get(id);
    this.requireStatus(charge, 'pending', 'Só cobrança pendente pode ser paga.');
    return this.transition(charge, 'paid');
  }

  private review(id: string, approve: boolean): Charge {
    const charge = this.get(id);
    this.requireStatus(charge, 'in_review', 'Só cobrança em análise pode ser decidida.');
    return this.transition(charge, approve ? 'paid' : 'declined', { decline_reason: approve ? null : 'review_rejected' });
  }

  private finishReview(id: string): void {
    const { status, card } = this.get(id);
    if (status === 'in_review' && card) {
      this.review(id, this.card(card.token).decline_reason === null);
    }
  }

  private expire(id: string): void {
    const charge = this.get(id);
    if (charge.status === 'pending') {
      this.transition(charge, 'expired');
    }
  }

  private requireStatus(charge: Charge, status: ChargeStatus, message: string): void {
    if (charge.status !== status) {
      throw new Refusal(409, 'invalid_state', message, { current_status: charge.status });
    }
  }

  private transition(charge: Charge, to: 'paid' | 'declined' | 'expired' | 'canceled', changes: Partial<Charge> = {}): Charge {
    const moved = this.move(charge, to, changes);
    this.announce(moved, to);
    return moved;
  }

  private announce(charge: Charge, outcome: 'paid' | 'declined' | 'in_review' | 'expired' | 'canceled'): void {
    this.kernel.emit(`charge.${outcome}`, charge);
    if (outcome === 'paid' && charge.card && this.card(charge.card.token).token === DISPUTED_CARD) {
      this.kernel.schedule('dispute.open', this.kernel.time + DISPUTE_AFTER_MS, { charge_id: charge.id });
    }
    if (charge.subscription_id && outcome !== 'in_review') {
      this.kernel.subscriptions.settle(charge.subscription_id, charge);
    }
  }
}
