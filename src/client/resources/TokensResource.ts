import type { CardToken } from '../../contract.ts';
import type { Transport, WriteOptions } from '../Transport.ts';

export class TokensResource {
  private readonly transport: Transport;

  constructor(transport: Transport) {
    this.transport = transport;
  }

  /**
   * Só número de cartão de teste (`paydrill cards`).
   *
   * @throws {ApiError}
   */
  create(card: { number: string }, options?: WriteOptions): Promise<CardToken> {
    return this.transport.write('POST', '/v1/tokens', card, options);
  }
}
