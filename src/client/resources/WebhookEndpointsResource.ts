import type { EventType, List, WebhookEndpoint } from '../../contract.ts';
import type { Transport, WriteOptions } from '../Transport.ts';

export interface NewWebhookEndpoint {
  url: string;
  /** Sem ele, recebe todos. */
  events?: EventType[];
}

export class WebhookEndpointsResource {
  private readonly transport: Transport;

  constructor(transport: Transport) {
    this.transport = transport;
  }

  /** @throws {ApiError} */
  create(endpoint: NewWebhookEndpoint, options?: WriteOptions): Promise<WebhookEndpoint> {
    return this.transport.write('POST', '/v1/webhook_endpoints', endpoint, options);
  }

  /** @throws {ApiError} */
  list(): Promise<List<WebhookEndpoint>> {
    return this.transport.get('/v1/webhook_endpoints');
  }

  /** @throws {ApiError} */
  delete(id: string): Promise<WebhookEndpoint> {
    return this.transport.write('DELETE', `/v1/webhook_endpoints/${encodeURIComponent(id)}`);
  }
}
