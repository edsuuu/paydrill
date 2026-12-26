import type { Charge, PaydrillClient, ProbeAmounts, Refund, SimEvent } from 'paydrill';

const PRICE = 4990;

export type PaymentMethod = 'pix' | 'card';

interface Order {
  reference: string;
  amount: number;
  charge: Charge | null;
  credited: number;
  refunded: number;
}

/** Pedidos em memória. `bug` liga um dos três defeitos; a correção de cada um está logo abaixo dele. */
export class Store {
  private readonly client: PaydrillClient;
  private readonly bug: string;
  private readonly orders = new Map<string, Order>();
  private readonly seenEvents = new Set<string>();

  constructor(client: PaydrillClient, bug = '') {
    this.client = client;
    this.bug = bug;
  }

  /**
   * O mesmo carrinho é o mesmo pedido.
   *
   * @throws {ApiError}
   */
  async checkout(cart: string, method: PaymentMethod): Promise<{ reference: string; charge: Charge }> {
    const order = this.openOrder(`pedido-${cart}`);
    const { reference, amount } = order;
    if (order.charge) {
      return { reference, charge: order.charge };
    }
    const payment = method === 'pix' ? ({ method, amount, reference } as const) : ({ method, amount, reference, card_token: 'tok_aprovado' } as const);

    if (this.bug === 'cobranca') {
      // DEFEITO: enquanto a primeira cópia do pedido espera o provedor, as outras também
      // passam pela conferência acima, sem achar cobrança, e cada uma cria a sua.
      order.charge = await this.client.charges.create(payment);
    } else {
      // CORREÇÃO: a chave sai do pedido. As cópias chegam ao provedor com a mesma e recebem a mesma cobrança.
      order.charge = await this.client.charges.create(payment, { idempotencyKey: `checkout:${reference}` });
    }
    return { reference, charge: order.charge };
  }

  /**
   * O mesmo `requestId` é o mesmo estorno; outro `requestId` é outro parcial, até o saldo.
   * Devolve `null` quando não há cobrança para estornar.
   *
   * @throws {ApiError}
   */
  async refund(reference: string, amount: number, requestId: string): Promise<Refund | null> {
    const charge = this.orders.get(reference)?.charge;
    if (!charge) {
      return null;
    }
    const refund = { charge_id: charge.id, amount };

    if (this.bug === 'estorno') {
      // DEFEITO: o requestId é ignorado. Clique duplo ou pedido repetido vira outro estorno.
      return this.client.refunds.create(refund);
    }
    // CORREÇÃO: o requestId vai na chave, e o provedor devolve o estorno que já fez.
    return this.client.refunds.create(refund, { idempotencyKey: `refund:${reference}:${requestId}` });
  }

  /** @throws {ApiError} */
  async receive(event: SimEvent): Promise<void> {
    if (!['charge.paid', 'refund.succeeded'].includes(event.type)) {
      return;
    }

    if (this.bug === 'credito') {
      // DEFEITO: conferir, esperar o provedor e só então gravar. Duas cópias do aviso
      // que chegam juntas passam as duas pela conferência antes de a primeira marcar.
      if (this.seenEvents.has(event.id)) {
        return;
      }
      const amount = await this.confirmedAmount(event);
      this.record(event, amount);
      this.seenEvents.add(event.id);
      return;
    }

    // CORREÇÃO: esperar primeiro. Conferir, marcar e gravar ficam sem `await` no meio,
    // então nenhuma outra cópia roda entre um passo e outro.
    const amount = await this.confirmedAmount(event);
    if (this.seenEvents.has(event.id)) {
      return;
    }
    this.seenEvents.add(event.id);
    this.record(event, amount);
  }

  balance(reference: string): ProbeAmounts | undefined {
    return this.orders.get(reference);
  }

  private openOrder(reference: string): Order {
    const order = this.orders.get(reference) ?? { reference, amount: PRICE, charge: null, credited: 0, refunded: 0 };
    this.orders.set(reference, order);
    return order;
  }

  private async confirmedAmount({ type, data }: SimEvent): Promise<number> {
    const { id } = data.object;
    const { amount } = type === 'charge.paid' ? await this.client.charges.get(id) : await this.client.refunds.get(id);
    return amount;
  }

  private record({ type, data }: SimEvent, amount: number): void {
    const order = this.orders.get(data.object.reference);
    if (!order) {
      return;
    }
    if (type === 'charge.paid') {
      order.credited += amount;
    } else {
      order.refunded += amount;
    }
  }
}
