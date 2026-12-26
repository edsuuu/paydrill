import type { Dispute, KernelModule } from '../contract.ts';
import type { Kernel } from './Kernel.ts';
import { Refusal } from './Refusal.ts';
import { StateTable } from './StateTable.ts';

export class Disputes implements KernelModule {
  readonly commands: KernelModule['commands'] = {
    'charge.dispute': (body) => this.open(body.charge_id),
    'dispute.resolve': (body) => this.resolve(body.dispute_id, body.outcome),
  };
  readonly timers: KernelModule['timers'] = {
    'dispute.open': (body) => this.openWhenDue(body.charge_id),
  };
  private readonly disputes = new Map<string, Dispute>();
  private readonly kernel: Kernel;

  constructor(kernel: Kernel) {
    this.kernel = kernel;
  }

  get(id: string): Dispute {
    const dispute = this.disputes.get(id);
    if (!dispute) {
      throw Refusal.notFound('Contestação não encontrada.');
    }
    return dispute;
  }

  list(chargeId: string | null = null): Dispute[] {
    const all = [...this.disputes.values()];
    return chargeId === null ? all : all.filter((dispute) => dispute.charge_id === chargeId);
  }

  private open(chargeId: string): Dispute {
    const charge = this.kernel.charges.get(chargeId);
    if (charge.method !== 'card') {
      throw Refusal.invalid('charge_id', 'Só cobrança de cartão pode ser contestada.');
    }
    this.kernel.charges.move(charge, 'disputed');
    const dispute: Dispute = {
      id: this.kernel.ids.id('dp'),
      object: 'dispute',
      simulation: true,
      charge_id: charge.id,
      reference: charge.reference,
      amount: charge.amount - charge.amount_refunded,
      status: 'open',
      version: 1,
      created_at: this.kernel.iso(),
      updated_at: this.kernel.iso(),
    };
    this.disputes.set(dispute.id, dispute);
    this.kernel.emit('dispute.opened', dispute);
    return dispute;
  }

  private openWhenDue(chargeId: string): void {
    const { status } = this.kernel.charges.get(chargeId);
    if (['paid', 'partially_refunded'].includes(status) && this.list(chargeId).length === 0) {
      this.open(chargeId);
    }
  }

  private resolve(id: string, outcome: 'won' | 'lost'): Dispute {
    const dispute = StateTable.move(this.get(id), outcome, this.kernel.iso());
    this.disputes.set(id, dispute);
    const charge = this.kernel.charges.get(dispute.charge_id);
    const previous = charge.amount_refunded > 0 ? 'partially_refunded' : 'paid';
    this.kernel.charges.move(charge, outcome === 'won' ? previous : 'charged_back');
    this.kernel.emit(`dispute.${outcome}`, dispute);
    return dispute;
  }
}
