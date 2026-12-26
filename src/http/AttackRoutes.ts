import { Refusal } from '../core/Refusal.ts';
import type { Simulator } from '../simulator.ts';
import type { Route, RouteReply } from './Route.ts';

export class AttackRoutes {
  protected readonly simulator: Simulator;

  constructor(simulator: Simulator) {
    this.simulator = simulator;
  }

  routes(): Route[] {
    const pending = (): RouteReply => {
      throw Refusal.notImplemented();
    };
    return [
      { method: 'POST', path: '/_sim/attack', access: 'control', handle: pending },
      { method: 'GET', path: '/_sim/attack/:id', access: 'control', handle: pending },
    ];
  }
}
