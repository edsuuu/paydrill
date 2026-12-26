import { createHash } from 'node:crypto';
import type { IdempotencyMark } from '../contract.ts';
import { Refusal } from './Refusal.ts';

interface StoredResult {
  fingerprint: string;
  result: unknown;
}

export class Idempotency {
  private readonly stored = new Map<string, StoredResult>();

  static fingerprint(method: string, path: string, body: unknown): string {
    return createHash('sha256').update(`${method} ${path}\n${Idempotency.canonical(body)}`).digest('hex');
  }

  /** Só resultado aceito é guardado: recusa não criou nada, então a mesma chave pode tentar de novo. */
  remember(mark: IdempotencyMark, result: unknown): void {
    this.stored.set(mark.key, { fingerprint: mark.fingerprint, result });
  }

  find(mark: IdempotencyMark): StoredResult | undefined {
    const stored = this.stored.get(mark.key);
    if (stored && stored.fingerprint !== mark.fingerprint) {
      throw new Refusal(422, 'idempotency_key_reused', 'Esta Idempotency-Key já foi usada com outro pedido.');
    }
    return stored;
  }

  private static canonical(value: unknown): string {
    return (
      JSON.stringify(value, (_key, nested: unknown) => {
        if (nested === null || typeof nested !== 'object' || Array.isArray(nested)) {
          return nested;
        }
        return Object.fromEntries(Object.entries(nested).sort(([left], [right]) => (left < right ? -1 : 1)));
      }) ?? ''
    );
  }
}
