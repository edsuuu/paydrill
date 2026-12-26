import type { Subscription, SubscriptionInterval } from '../../contract.ts';
import type { Transport, WriteOptions } from '../Transport.ts';

export interface NewSubscription {
  card_token: string;
  /** Centavos inteiros. */
  amount: number;
  interval: SubscriptionInterval;
  reference: string;
}

export class SubscriptionsResource {
  private readonly transport: Transport;

  constructor(transport: Transport) {
    this.transport = transport;
  }

  /** @throws {ApiError} */
  create(subscription: NewSubscription, options?: WriteOptions): Promise<Subscription> {
    return this.transport.write('POST', '/v1/subscriptions', subscription, options);
  }

  /** @throws {ApiError} */
  get(id: string): Promise<Subscription> {
    return this.transport.get(`/v1/subscriptions/${encodeURIComponent(id)}`);
  }

  /** @throws {ApiError} */
  cancel(id: string, options?: WriteOptions): Promise<Subscription> {
    return this.transport.write('POST', `/v1/subscriptions/${encodeURIComponent(id)}/cancel`, {}, options);
  }
}
