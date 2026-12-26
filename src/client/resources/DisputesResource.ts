import type { Dispute, List } from '../../contract.ts';
import type { Transport } from '../Transport.ts';

export class DisputesResource {
  private readonly transport: Transport;

  constructor(transport: Transport) {
    this.transport = transport;
  }

  /** @throws {ApiError} */
  get(id: string): Promise<Dispute> {
    return this.transport.get(`/v1/disputes/${encodeURIComponent(id)}`);
  }

  /** @throws {ApiError} */
  list(filter: { charge_id?: string } = {}): Promise<List<Dispute>> {
    return this.transport.get('/v1/disputes', filter);
  }
}
