import { Refusal } from '../core/Refusal.ts';
import type { Simulator } from '../simulator.ts';
import type { Route, RouteReply, RouteRequest } from './Route.ts';

export class ControlRoutes {
  private readonly simulator: Simulator;

  constructor(simulator: Simulator) {
    this.simulator = simulator;
  }

  routes(): Route[] {
    const pending = (): RouteReply => {
      throw Refusal.notImplemented();
    };
    return [
      { method: 'GET', path: '/_sim/state', access: 'control', handle: () => ({ result: this.simulator.state() }) },
      { method: 'POST', path: '/_sim/clock', access: 'control', handle: (request) => this.moveClock(request) },
      { method: 'PUT', path: '/_sim/profile', access: 'control', handle: pending },
      { method: 'GET', path: '/_sim/tape', access: 'control', handle: pending },
      { method: 'GET', path: '/_sim/stream', access: 'control', handle: pending },
      { method: 'POST', path: '/_sim/deliveries/:id/resend', access: 'control', handle: pending },
      { method: 'GET', path: '/_sim/journal', access: 'control', handle: pending },
      { method: 'POST', path: '/_sim/reset', access: 'control', handle: pending },
    ];
  }

  private moveClock({ body }: RouteRequest): RouteReply {
    const { kernel } = this.simulator;
    if (body.has('advance')) {
      kernel.apply('clock.advance', { advance: body.text('advance', 12) });
    } else if (body.has('set')) {
      const to = Date.parse(body.text('set', 40));
      if (Number.isNaN(to)) {
        throw Refusal.invalid('set', '"set" precisa ser um horário ISO, como "2026-01-31T12:00:00Z".');
      }
      kernel.apply('clock.set', { to });
    } else {
      kernel.apply('clock.mode', { mode: body.choice('mode', ['auto', 'manual']) });
    }
    return { result: this.simulator.state() };
  }
}
