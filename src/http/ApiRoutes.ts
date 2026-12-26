import { BrCode } from '../core/BrCode.ts';
import { Refusal } from '../core/Refusal.ts';
import type { Simulator } from '../simulator.ts';
import type { Route, RouteReply, RouteRequest } from './Route.ts';

const MAX_EXPIRES_IN = 30 * 86_400;

export class ApiRoutes {
  private readonly simulator: Simulator;

  constructor(simulator: Simulator) {
    this.simulator = simulator;
  }

  routes(): Route[] {
    const pending = (): RouteReply => {
      throw Refusal.notImplemented();
    };
    return [
      { method: 'POST', path: '/v1/charges', access: 'secret', handle: (request) => this.createCharge(request) },
      { method: 'GET', path: '/v1/charges', access: 'secret', handle: pending },
      { method: 'GET', path: '/v1/charges/:id', access: 'secret', handle: (request) => this.showCharge(request) },
      { method: 'POST', path: '/v1/charges/:id/cancel', access: 'secret', handle: pending },
      { method: 'GET', path: '/v1/charges/:id/qr.svg', access: 'open', handle: (request) => this.showQr(request) },
      { method: 'POST', path: '/v1/tokens', access: 'publishable', handle: pending },
      { method: 'OPTIONS', path: '/v1/tokens', access: 'open', handle: pending },
      { method: 'POST', path: '/v1/refunds', access: 'secret', handle: pending },
      { method: 'GET', path: '/v1/refunds', access: 'secret', handle: pending },
      { method: 'GET', path: '/v1/refunds/:id', access: 'secret', handle: pending },
      { method: 'POST', path: '/v1/subscriptions', access: 'secret', handle: pending },
      { method: 'GET', path: '/v1/subscriptions/:id', access: 'secret', handle: pending },
      { method: 'POST', path: '/v1/subscriptions/:id/cancel', access: 'secret', handle: pending },
      { method: 'GET', path: '/v1/disputes', access: 'secret', handle: pending },
      { method: 'GET', path: '/v1/disputes/:id', access: 'secret', handle: pending },
    ];
  }

  private createCharge({ body, idempotency }: RouteRequest): RouteReply {
    const method = body.choice('method', ['pix', 'card']);
    const applied = this.simulator.kernel.apply(
      'charge.create',
      {
        method,
        amount: body.amount(),
        reference: body.text('reference'),
        ...(method === 'card' && { card_token: body.text('card_token') }),
        ...(body.has('expires_in') && { expires_in: body.integer('expires_in', 1, MAX_EXPIRES_IN) }),
        ...(body.has('metadata') && { metadata: body.metadata() }),
      },
      idempotency,
    );
    return { status: 201, ...applied };
  }

  private showCharge({ params }: RouteRequest): RouteReply {
    return { result: this.simulator.kernel.charges.get(params.id ?? '') };
  }

  private showQr({ params }: RouteRequest): RouteReply {
    const { pix } = this.simulator.kernel.charges.get(params.id ?? '');
    if (!pix) {
      throw Refusal.notFound('Esta cobrança não é Pix.');
    }
    return { text: BrCode.qrSvg(pix.copy_paste), headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' } };
  }
}
