import type { Charge, DeliveryProfile, Dispute, ProfileName, SimulatorState } from '../contract.ts';
import { Transport } from './Transport.ts';

/** O lado de fora do app: relógio, pagador, banco e forma de entrega. Só existe no simulador. */
export class SimControl {
  private readonly transport: Transport;

  /** A chave só é exigida quando o simulador escuta fora de loopback (`--host`). */
  constructor(baseUrl: string, apiKey?: string) {
    this.transport = new Transport(baseUrl, apiKey);
  }

  /** @throws {ApiError} */
  state(): Promise<SimulatorState> {
    return this.transport.get('/_sim/state');
  }

  /**
   * `time` como `30s`, `10m`, `1d` ou `1mo`; `0s` solta o que já venceu com o relógio parado.
   *
   * @throws {ApiError}
   */
  advance(time: string): Promise<SimulatorState> {
    return this.transport.write('POST', '/_sim/clock', { advance: time });
  }

  /** @throws {ApiError} */
  setProfile(profile: ProfileName | Partial<DeliveryProfile>): Promise<SimulatorState> {
    return this.transport.write('PUT', '/_sim/profile', typeof profile === 'string' ? { name: profile } : profile);
  }

  /** @throws {ApiError} */
  pay(chargeId: string): Promise<Charge> {
    return this.transport.write('POST', `/_sim/charges/${encodeURIComponent(chargeId)}/pay`);
  }

  /** @throws {ApiError} */
  review(chargeId: string, outcome: 'paid' | 'declined'): Promise<Charge> {
    return this.transport.write('POST', `/_sim/charges/${encodeURIComponent(chargeId)}/review`, { outcome });
  }

  /** @throws {ApiError} */
  openDispute(chargeId: string): Promise<Dispute> {
    return this.transport.write('POST', `/_sim/charges/${encodeURIComponent(chargeId)}/dispute`);
  }

  /** @throws {ApiError} */
  resolveDispute(disputeId: string, outcome: 'won' | 'lost'): Promise<Dispute> {
    return this.transport.write('POST', `/_sim/disputes/${encodeURIComponent(disputeId)}/resolve`, { outcome });
  }

  /**
   * Sem `seed`, recomeça com a mesma; `new` sorteia outra. Com `--journal`, apaga o que o diário tinha.
   *
   * @throws {ApiError}
   */
  reset(seed?: number | 'new'): Promise<SimulatorState> {
    return this.transport.write('POST', '/_sim/reset', { ...(seed !== undefined && { seed }) });
  }
}
