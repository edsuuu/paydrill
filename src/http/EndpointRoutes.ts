import { EVENT_TYPES } from '../contract.ts';
import { Refusal } from '../core/Refusal.ts';
import type { Simulator } from '../simulator.ts';
import type { Route, RouteReply, RouteRequest } from './Route.ts';

export class EndpointRoutes {
  private readonly simulator: Simulator;

  constructor(simulator: Simulator) {
    this.simulator = simulator;
  }

  routes(): Route[] {
    const pending = (): RouteReply => {
      throw Refusal.notImplemented();
    };
    return [
      { method: 'POST', path: '/v1/webhook_endpoints', access: 'secret', handle: (request) => this.create(request) },
      { method: 'GET', path: '/v1/webhook_endpoints', access: 'secret', handle: pending },
      { method: 'DELETE', path: '/v1/webhook_endpoints/:id', access: 'secret', handle: pending },
      { method: 'GET', path: '/v1/events', access: 'secret', handle: pending },
      { method: 'GET', path: '/v1/events/:id', access: 'secret', handle: pending },
    ];
  }

  private async create({ body, idempotency }: RouteRequest): Promise<RouteReply> {
    const url = body.url('url');
    const events = body.has('events') ? body.choices('events', EVENT_TYPES) : null;
    await this.simulator.target.check(url);
    return { status: 201, ...this.simulator.kernel.apply('endpoint.create', { url: url.href, events }, idempotency) };
  }
}
