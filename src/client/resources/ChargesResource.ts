import type { Charge, List, Metadata } from '../../contract.ts';
import type { Transport, WriteOptions } from '../Transport.ts';

interface NewChargeBase {
  /** Centavos inteiros. */
  amount: number;
  reference: string;
  metadata?: Metadata;
}

export type NewCharge = NewChargeBase & ({ method: 'pix'; expires_in?: number } | { method: 'card'; card_token: string });

export class ChargesResource {
  private readonly transport: Transport;

  constructor(transport: Transport) {
    this.transport = transport;
  }

  /** @throws {ApiError} */
  create(charge: NewCharge, options?: WriteOptions): Promise<Charge> {
    return this.transport.write('POST', '/v1/charges', charge, options);
  }

  /** @throws {ApiError} */
  get(id: string): Promise<Charge> {
    return this.transport.get(`/v1/charges/${encodeURIComponent(id)}`);
  }

  /** @throws {ApiError} */
  list(filter: { reference?: string } = {}): Promise<List<Charge>> {
    return this.transport.get('/v1/charges', filter);
  }

  /** @throws {ApiError} */
  cancel(id: string, options?: WriteOptions): Promise<Charge> {
    return this.transport.write('POST', `/v1/charges/${encodeURIComponent(id)}/cancel`, {}, options);
  }

  /** @throws {ApiError} */
  qrSvg(id: string): Promise<string> {
    return this.transport.text(`/v1/charges/${encodeURIComponent(id)}/qr.svg`);
  }
}
