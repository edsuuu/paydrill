import { ChargesResource } from './resources/ChargesResource.ts';
import { DisputesResource } from './resources/DisputesResource.ts';
import { EventsResource } from './resources/EventsResource.ts';
import { RefundsResource } from './resources/RefundsResource.ts';
import { SubscriptionsResource } from './resources/SubscriptionsResource.ts';
import { TokensResource } from './resources/TokensResource.ts';
import { WebhookEndpointsResource } from './resources/WebhookEndpointsResource.ts';
import { Transport } from './Transport.ts';

export interface ClientOptions {
  baseUrl: string;
  apiKey: string;
}

export class PaydrillClient {
  readonly charges: ChargesResource;
  readonly refunds: RefundsResource;
  readonly subscriptions: SubscriptionsResource;
  readonly disputes: DisputesResource;
  readonly events: EventsResource;
  readonly webhookEndpoints: WebhookEndpointsResource;
  readonly tokens: TokensResource;

  constructor({ baseUrl, apiKey }: ClientOptions) {
    const transport = new Transport(baseUrl, apiKey);
    this.charges = new ChargesResource(transport);
    this.refunds = new RefundsResource(transport);
    this.subscriptions = new SubscriptionsResource(transport);
    this.disputes = new DisputesResource(transport);
    this.events = new EventsResource(transport);
    this.webhookEndpoints = new WebhookEndpointsResource(transport);
    this.tokens = new TokensResource(transport);
  }
}
