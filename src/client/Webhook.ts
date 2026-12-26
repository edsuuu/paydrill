import type { SimEvent } from '../contract.ts';
import { Signature } from '../delivery/Signature.ts';
import { SignatureError } from './SignatureError.ts';

const DEFAULT_TOLERANCE_SECONDS = 300;

export type WebhookHeaders = Headers | Record<string, string | string[] | undefined>;

export interface VerifyOptions {
  rawBody: string | Uint8Array;
  headers: WebhookHeaders;
  secret: string;
  toleranceSeconds?: number;
  now?: number;
}

export class Webhook {
  /**
   * Confere a assinatura do corpo cru e devolve o evento. `now` é em segundos.
   *
   * @throws {SignatureError}
   */
  static verify({ rawBody, headers, secret, toleranceSeconds = DEFAULT_TOLERANCE_SECONDS, now }: VerifyOptions): SimEvent {
    const signature = Webhook.header(headers, 'x-paydrill-signature');
    const timestamp = Webhook.header(headers, 'x-paydrill-timestamp');
    if (!signature || !timestamp || !/^\d{1,12}$/.test(timestamp)) {
      throw new SignatureError('missing_header', 'O aviso veio sem assinatura ou sem horário.');
    }
    if (secret === '' || !Signature.matches(signature, secret, timestamp, rawBody)) {
      throw new SignatureError('wrong_signature', 'A assinatura do aviso não confere.');
    }
    if (Math.abs((now ?? Date.now() / 1_000) - Number(timestamp)) > toleranceSeconds) {
      throw new SignatureError('outside_tolerance', 'O horário do aviso está fora da tolerância.');
    }
    return JSON.parse(typeof rawBody === 'string' ? rawBody : new TextDecoder().decode(rawBody)) as SimEvent;
  }

  private static header(headers: WebhookHeaders, name: string): string | undefined {
    if (headers instanceof Headers) {
      return headers.get(name) ?? undefined;
    }
    const value = Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
    return Array.isArray(value) ? value[0] : value;
  }
}
