import type { SimEvent } from '../contract.ts';
import { SignedRequest } from './SignedRequest.ts';
import type { SignedRequestOptions } from './SignedRequest.ts';

export interface VerifyOptions extends SignedRequestOptions {
  /** O corpo como chegou, antes de virar objeto: qualquer espaço a mais muda a assinatura. */
  rawBody: string | Uint8Array;
}

export class Webhook {
  /**
   * Confere a assinatura do corpo cru e devolve o evento.
   *
   * @throws {SignatureError}
   */
  static verify({ rawBody, ...signed }: VerifyOptions): SimEvent {
    SignedRequest.check(rawBody, signed);
    return JSON.parse(typeof rawBody === 'string' ? rawBody : new TextDecoder().decode(rawBody)) as SimEvent;
  }
}
