import type { Charge, CommandBodies, KernelModule } from '../contract.ts';
import { BrCode } from './BrCode.ts';
import type { Kernel } from './Kernel.ts';
import { Refusal } from './Refusal.ts';
import { StateTable } from './StateTable.ts';

const DEFAULT_EXPIRES_IN = 1_800;

export class Charges implements KernelModule {
  readonly commands: KernelModule['commands'] = {
    'charge.create': (body) => this.create(body),
    'charge.pay': (body) => this.pay(body.charge_id),
  };
  readonly timers: KernelModule['timers'] = {
    'charge.expire': (body) => this.expire(body.charge_id),
  };
  private readonly charges = new Map<string, Charge>();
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

  count(): number {
    return this.charges.size;
  }

  private create(body: CommandBodies['charge.create']): Charge {
    if (body.method === 'card') {
      throw Refusal.notImplemented();
    }

    const id = this.kernel.ids.id('ch');
    const createdAt = this.kernel.iso();
    const expiresAt = this.kernel.time + (body.expires_in ?? DEFAULT_EXPIRES_IN) * 1_000;
    const charge: Charge = {
      id,
      object: 'charge',
      simulation: true,
      method: 'pix',
      amount: body.amount,
      currency: 'BRL',
      reference: body.reference,
      status: 'pending',
      version: 1,
      amount_refunded: 0,
      decline_reason: null,
      pix: {
        copy_paste: BrCode.copyPaste(body.amount, id),
        qr_svg_url: `/v1/charges/${id}/qr.svg`,
        expires_at: new Date(expiresAt).toISOString(),
      },
      card: null,
      subscription_id: null,
      metadata: body.metadata ?? {},
      created_at: createdAt,
      updated_at: createdAt,
    };
    this.charges.set(id, charge);
    this.kernel.schedule('charge.expire', expiresAt, { charge_id: id });
    this.kernel.emit('charge.created', charge);
    return charge;
  }

  private pay(id: string): Charge {
    const charge = this.get(id);
    if (charge.status !== 'pending') {
      throw new Refusal(409, 'invalid_state', 'Só cobrança pendente pode ser paga.', { current_status: charge.status });
    }
    return this.move(charge, 'paid');
  }

  private expire(id: string): void {
    const charge = this.get(id);
    if (charge.status === 'pending') {
      this.move(charge, 'expired');
    }
  }

  private move(charge: Charge, to: 'paid' | 'expired'): Charge {
    const moved = StateTable.move(charge, to, this.kernel.iso());
    this.charges.set(moved.id, moved);
    this.kernel.emit(`charge.${to}`, moved);
    return moved;
  }
}
