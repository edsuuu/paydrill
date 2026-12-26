import { EVENT_TYPES } from '../contract.ts';
import { Refusal } from '../core/Refusal.ts';
import type { Simulator } from '../simulator.ts';
import { Input } from './Input.ts';
import { PublicJson } from './PublicJson.ts';
import type { Route, RouteReply, RouteRequest } from './Route.ts';

const DEFAULT_EVENTS = 100;
const MAX_EVENTS = 1_000;

export class EndpointRoutes {
  private readonly simulator: Simulator;

  constructor(simulator: Simulator) {
    this.simulator = simulator;
  }

  routes(): Route[] {
    return [
      { method: 'POST', path: '/v1/webhook_endpoints', access: 'secret', handle: (request) => this.create(request) },
      { method: 'GET', path: '/v1/webhook_endpoints', access: 'secret', handle: () => PublicJson.list(this.simulator.deliveries.endpoints()) },
      { method: 'DELETE', path: '/v1/webhook_endpoints/:id', access: 'secret', handle: (request) => this.delete(request) },
      { method: 'GET', path: '/v1/events', access: 'secret', handle: (request) => this.listEvents(request) },
      { method: 'GET', path: '/v1/events/:id', access: 'secret', handle: (request) => this.showEvent(request) },
    ];
  }

  private async create({ body, idempotency }: RouteRequest): Promise<RouteReply> {
    const url = body.url('url');
    const events = body.has('events') ? body.choices('events', EVENT_TYPES) : null;
    await this.simulator.target.check(url);
    return { status: 201, ...this.simulator.kernel.apply('endpoint.create', { url: url.href, events }, idempotency) };
  }

  private delete({ params }: RouteRequest): RouteReply {
    return this.simulator.kernel.apply('endpoint.delete', { endpoint_id: params.id ?? '' });
  }

  private listEvents({ query }: RouteRequest): RouteReply {
    const after = Input.fromQuery(query, 'after', 0);
    const limit = Input.fromQuery(query, 'limit', DEFAULT_EVENTS, MAX_EVENTS);
    return PublicJson.list(this.simulator.kernel.allEvents().slice(after, after + limit));
  }

  private showEvent({ params }: RouteRequest): RouteReply {
    const event = this.simulator.kernel.event(params.id ?? '');
    if (!event) {
      throw Refusal.notFound('Evento não encontrado.');
    }
    return { result: event };
  }
}
