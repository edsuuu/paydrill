import type { List, SimEvent } from '../../contract.ts';
import type { Transport } from '../Transport.ts';

export class EventsResource {
  private readonly transport: Transport;

  constructor(transport: Transport) {
    this.transport = transport;
  }

  /** @throws {ApiError} */
  get(id: string): Promise<SimEvent> {
    return this.transport.get(`/v1/events/${encodeURIComponent(id)}`);
  }

  /**
   * `after` é a `sequence` do último evento visto.
   *
   * @throws {ApiError}
   */
  list(filter: { after?: number; limit?: number } = {}): Promise<List<SimEvent>> {
    return this.transport.get('/v1/events', filter);
  }
}
