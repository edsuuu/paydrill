import { BrCode } from '../core/BrCode.ts';
import { Refusal } from '../core/Refusal.ts';
import { TestCards } from '../core/TestCards.ts';
import type { Simulator } from '../simulator.ts';
import { PublicJson } from './PublicJson.ts';
import type { Route, RouteReply, RouteRequest } from './Route.ts';

const MAX_EXPIRES_IN = 30 * 86_400;

export class ApiRoutes {
  private readonly simulator: Simulator;

  constructor(simulator: Simulator) {
    this.simulator = simulator;
  }

  routes(): Route[] {
    return [
      { method: 'POST', path: '/v1/charges', access: 'secret', handle: (request) => this.createCharge(request) },
      { method: 'GET', path: '/v1/charges', access: 'secret', handle: (request) => this.listCharges(request) },
      { method: 'GET', path: '/v1/charges/:id', access: 'secret', handle: (request) => this.showCharge(request) },
      { method: 'POST', path: '/v1/charges/:id/cancel', access: 'secret', handle: (request) => this.cancelCharge(request) },
      { method: 'GET', path: '/v1/charges/:id/qr.svg', access: 'open', handle: (request) => this.showQr(request) },
      { method: 'POST', path: '/v1/tokens', access: 'publishable', handle: (request) => this.createToken(request) },
      { method: 'OPTIONS', path: '/v1/tokens', access: 'open', handle: () => this.allowTokenFromBrowser() },
      { method: 'POST', path: '/v1/refunds', access: 'secret', handle: (request) => this.createRefund(request) },
      { method: 'GET', path: '/v1/refunds', access: 'secret', handle: (request) => this.listRefunds(request) },
      { method: 'GET', path: '/v1/refunds/:id', access: 'secret', handle: (request) => this.showRefund(request) },
      { method: 'POST', path: '/v1/subscriptions', access: 'secret', handle: (request) => this.createSubscription(request) },
      { method: 'GET', path: '/v1/subscriptions/:id', access: 'secret', handle: (request) => this.showSubscription(request) },
      { method: 'POST', path: '/v1/subscriptions/:id/cancel', access: 'secret', handle: (request) => this.cancelSubscription(request) },
      { method: 'GET', path: '/v1/disputes', access: 'secret', handle: (request) => this.listDisputes(request) },
      { method: 'GET', path: '/v1/disputes/:id', access: 'secret', handle: (request) => this.showDispute(request) },
    ];
  }

  private createCharge({ body, idempotency }: RouteRequest): RouteReply {
    const { kernel } = this.simulator;
    const method = body.choice('method', ['pix', 'card']);
    const cardToken = method === 'card' ? body.text('card_token') : null;
    if (cardToken !== null) {
      kernel.charges.card(cardToken);
    }
    const applied = kernel.apply(
      'charge.create',
      {
        method,
        amount: body.amount(),
        reference: body.text('reference'),
        ...(cardToken !== null && { card_token: cardToken }),
        ...(body.has('expires_in') && { expires_in: body.integer('expires_in', 1, MAX_EXPIRES_IN) }),
        ...(body.has('metadata') && { metadata: body.metadata() }),
      },
      idempotency,
    );
    return { status: 201, ...applied };
  }

  private listCharges({ query }: RouteRequest): RouteReply {
    return PublicJson.list(this.simulator.kernel.charges.list(query.get('reference')));
  }

  private showCharge({ params }: RouteRequest): RouteReply {
    return { result: this.simulator.kernel.charges.get(params.id ?? '') };
  }

  private cancelCharge({ params, idempotency }: RouteRequest): RouteReply {
    return this.simulator.kernel.apply('charge.cancel', { charge_id: params.id ?? '' }, idempotency);
  }

  private showQr({ params }: RouteRequest): RouteReply {
    const { pix } = this.simulator.kernel.charges.get(params.id ?? '');
    if (!pix) {
      throw Refusal.notFound('Esta cobrança não é Pix.');
    }
    return { text: BrCode.qrSvg(pix.copy_paste), headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' } };
  }

  /** O número morre aqui: o comando leva só o nome do cartão de teste. */
  private createToken({ body, idempotency }: RouteRequest): RouteReply {
    const card = TestCards.byNumber(body.text('number'));
    if (!card) {
      throw new Refusal(422, 'not_a_test_card', 'Só número de cartão de teste é aceito. Veja a lista em GET /_sim/cards.', {
        param: 'number',
      });
    }
    return { status: 201, ...this.simulator.kernel.apply('token.create', { test_card: card.token }, idempotency) };
  }

  private allowTokenFromBrowser(): RouteReply {
    return {
      status: 204,
      text: '',
      headers: {
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key',
      },
    };
  }

  private createRefund({ body, idempotency }: RouteRequest): RouteReply {
    const applied = this.simulator.kernel.apply(
      'refund.create',
      { charge_id: body.text('charge_id'), ...(body.has('amount') && { amount: body.amount() }) },
      idempotency,
    );
    return { status: 201, ...applied };
  }

  private listRefunds({ query }: RouteRequest): RouteReply {
    return PublicJson.list(this.simulator.kernel.refunds.list(query.get('charge_id')));
  }

  private showRefund({ params }: RouteRequest): RouteReply {
    return { result: this.simulator.kernel.refunds.get(params.id ?? '') };
  }

  private createSubscription({ body, idempotency }: RouteRequest): RouteReply {
    const { kernel } = this.simulator;
    const cardToken = body.text('card_token');
    kernel.charges.card(cardToken);
    const applied = kernel.apply(
      'subscription.create',
      {
        card_token: cardToken,
        amount: body.amount(),
        interval: body.choice('interval', ['day', 'week', 'month']),
        reference: body.text('reference'),
      },
      idempotency,
    );
    return { status: 201, ...applied };
  }

  private showSubscription({ params }: RouteRequest): RouteReply {
    return { result: this.simulator.kernel.subscriptions.get(params.id ?? '') };
  }

  private cancelSubscription({ params, idempotency }: RouteRequest): RouteReply {
    return this.simulator.kernel.apply('subscription.cancel', { subscription_id: params.id ?? '' }, idempotency);
  }

  private listDisputes({ query }: RouteRequest): RouteReply {
    return PublicJson.list(this.simulator.kernel.disputes.list(query.get('charge_id')));
  }

  private showDispute({ params }: RouteRequest): RouteReply {
    return { result: this.simulator.kernel.disputes.get(params.id ?? '') };
  }
}
