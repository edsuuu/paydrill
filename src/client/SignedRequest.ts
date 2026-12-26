import { Signature } from '../delivery/Signature.ts';
import { SignatureError } from './SignatureError.ts';

const DEFAULT_TOLERANCE_SECONDS = 300;

export type SignedHeaders = Headers | Record<string, string | string[] | undefined>;

export interface SignedRequestOptions {
  headers: SignedHeaders;
  secret: string;
  toleranceSeconds?: number;
  /** Horário de agora em segundos; só teste costuma passar. */
  now?: number;
}

/** O aviso assina o corpo; a sonda, o caminho com a query. A conferência é uma só. */
export class SignedRequest {
  /** @throws {SignatureError} */
  static check(content: string | Uint8Array, { headers, secret, toleranceSeconds = DEFAULT_TOLERANCE_SECONDS, now }: SignedRequestOptions): void {
    const signature = SignedRequest.header(headers, 'x-paydrill-signature');
    const timestamp = SignedRequest.header(headers, 'x-paydrill-timestamp');
    if (!signature || !timestamp || !/^\d{1,12}$/.test(timestamp)) {
      throw new SignatureError('missing_header', 'O pedido veio sem assinatura ou sem horário.');
    }
    if (!secret || !Signature.matches(signature, secret, timestamp, content)) {
      throw new SignatureError('wrong_signature', 'A assinatura do pedido não confere.');
    }
    if (Math.abs((now ?? Date.now() / 1_000) - Number(timestamp)) > toleranceSeconds) {
      throw new SignatureError('outside_tolerance', 'O horário do pedido está fora da tolerância.');
    }
  }

  private static header(headers: SignedHeaders, name: string): string | undefined {
    if (headers instanceof Headers) {
      return headers.get(name) ?? undefined;
    }
    const value = Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
    return Array.isArray(value) ? value[0] : value;
  }
}
