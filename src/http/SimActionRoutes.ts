import { Refusal } from '../core/Refusal.ts';
import type { Simulator } from '../simulator.ts';
import type { Route, RouteReply, RouteRequest } from './Route.ts';

export class SimActionRoutes {
  private readonly simulator: Simulator;

  constructor(simulator: Simulator) {
    this.simulator = simulator;
  }

  routes(): Route[] {
    const pending = (): RouteReply => {
      throw Refusal.notImplemented();
    };
    return [
      { method: 'POST', path: '/_sim/charges/:id/pay', access: 'control', handle: (request) => this.pay(request) },
      { method: 'POST', path: '/_sim/charges/:id/review', access: 'control', handle: pending },
      { method: 'POST', path: '/_sim/charges/:id/dispute', access: 'control', handle: pending },
      { method: 'POST', path: '/_sim/disputes/:id/resolve', access: 'control', handle: pending },
      { method: 'GET', path: '/_sim/cards', access: 'control', handle: pending },
    ];
  }

  private pay({ params }: RouteRequest): RouteReply {
    return this.simulator.kernel.apply('charge.pay', { charge_id: params.id ?? '' });
  }
}
