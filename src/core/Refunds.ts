import type { CommandBodies, KernelModule, Refund } from '../contract.ts';
import type { Kernel } from './Kernel.ts';
import { Refusal } from './Refusal.ts';

export class Refunds implements KernelModule {
  readonly commands: KernelModule['commands'] = {
    'refund.create': (body) => this.create(body),
  };
  private readonly refunds = new Map<string, Refund>();
  private readonly kernel: Kernel;

  constructor(kernel: Kernel) {
    this.kernel = kernel;
  }

  get(id: string): Refund {
    const refund = this.refunds.get(id);
    if (!refund) {
      throw Refusal.notFound('Estorno não encontrado.');
    }
    return refund;
  }

  list(chargeId: string | null = null): Refund[] {
    const all = [...this.refunds.values()];
    return chargeId === null ? all : all.filter((refund) => refund.charge_id === chargeId);
  }

  /** `disputed` passa pela tabela de estados (é a volta da contestação ganha), por isso o status é conferido aqui. */
  private create(body: CommandBodies['refund.create']): Refund {
    const charge = this.kernel.charges.get(body.charge_id);
    if (!['paid', 'partially_refunded'].includes(charge.status)) {
      throw new Refusal(409, 'invalid_state', 'Só cobrança paga, com saldo e sem contestação aberta, pode ser estornada.', {
        current_status: charge.status,
      });
    }
    const balance = charge.amount - charge.amount_refunded;
    const amount = body.amount ?? balance;
    if (amount > balance) {
      throw new Refusal(422, 'refund_exceeds_balance', `O estorno passa do saldo da cobrança, que é de ${balance} centavos.`, {
        param: 'amount',
      });
    }

    const refund: Refund = {
      id: this.kernel.ids.id('re'),
      object: 'refund',
      simulation: true,
      charge_id: charge.id,
      reference: charge.reference,
      amount,
      status: 'succeeded',
      version: 1,
      created_at: this.kernel.iso(),
      updated_at: this.kernel.iso(),
    };
    this.refunds.set(refund.id, refund);
    const refunded = this.kernel.charges.move(charge, amount === balance ? 'refunded' : 'partially_refunded', {
      amount_refunded: charge.amount_refunded + amount,
    });
    this.kernel.emit('refund.succeeded', refund);
    this.kernel.emit('charge.refunded', refunded);
    return refund;
  }
}
