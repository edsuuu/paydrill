import type { List, Refund } from '../../contract.ts';
import type { Transport, WriteOptions } from '../Transport.ts';

export interface NewRefund {
  charge_id: string;
  /** Centavos inteiros. Sem ele, estorna o saldo. */
  amount?: number;
}

export class RefundsResource {
  private readonly transport: Transport;

  constructor(transport: Transport) {
    this.transport = transport;
  }

  /** @throws {ApiError} */
  create(refund: NewRefund, options?: WriteOptions): Promise<Refund> {
    return this.transport.write('POST', '/v1/refunds', refund, options);
  }

  /** @throws {ApiError} */
  get(id: string): Promise<Refund> {
    return this.transport.get(`/v1/refunds/${encodeURIComponent(id)}`);
  }

  /** @throws {ApiError} */
  list(filter: { charge_id?: string } = {}): Promise<List<Refund>> {
    return this.transport.get('/v1/refunds', filter);
  }
}
