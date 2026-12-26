import { TestCards } from '../core/TestCards.ts';
import type { Simulator } from '../simulator.ts';
import { PublicJson } from './PublicJson.ts';
import type { Route, RouteReply, RouteRequest } from './Route.ts';

export class SimActionRoutes {
  private readonly simulator: Simulator;

  constructor(simulator: Simulator) {
    this.simulator = simulator;
  }

  routes(): Route[] {
    return [
      { method: 'POST', path: '/_sim/charges/:id/pay', access: 'control', handle: (request) => this.pay(request) },
      { method: 'POST', path: '/_sim/charges/:id/review', access: 'control', handle: (request) => this.review(request) },
      { method: 'POST', path: '/_sim/charges/:id/dispute', access: 'control', handle: (request) => this.dispute(request) },
      { method: 'POST', path: '/_sim/disputes/:id/resolve', access: 'control', handle: (request) => this.resolve(request) },
      { method: 'GET', path: '/_sim/cards', access: 'control', handle: () => PublicJson.list(TestCards.all) },
    ];
  }

  private pay({ params }: RouteRequest): RouteReply {
    return this.simulator.kernel.apply('charge.pay', { charge_id: params.id ?? '' });
  }

  private review({ params, body }: RouteRequest): RouteReply {
    const approve = body.choice('outcome', ['paid', 'declined']) === 'paid';
    return this.simulator.kernel.apply('charge.review', { charge_id: params.id ?? '', approve });
  }

  private dispute({ params }: RouteRequest): RouteReply {
    return { status: 201, ...this.simulator.kernel.apply('charge.dispute', { charge_id: params.id ?? '' }) };
  }

  private resolve({ params, body }: RouteRequest): RouteReply {
    const outcome = body.choice('outcome', ['won', 'lost']);
    return this.simulator.kernel.apply('dispute.resolve', { dispute_id: params.id ?? '', outcome });
  }
}
