import type { ErrorBody } from '../contract.ts';
import { ApiError } from './ApiError.ts';

const TIMEOUT_MS = 10_000;

export interface WriteOptions {
  idempotencyKey?: string;
}

export type Query = Record<string, string | number | undefined>;

export class Transport {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;

  constructor(baseUrl: string, apiKey?: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
  }

  /** @throws {ApiError} */
  async get<Result>(path: string, query: Query = {}): Promise<Result> {
    return this.parse(await this.send('GET', path + Transport.search(query)));
  }

  /** @throws {ApiError} */
  async text(path: string): Promise<string> {
    return (await this.send('GET', path)).text();
  }

  /** @throws {ApiError} */
  async write<Result>(method: 'POST' | 'PUT' | 'DELETE', path: string, body: object = {}, { idempotencyKey }: WriteOptions = {}): Promise<Result> {
    return this.parse(await this.send(method, path, body, idempotencyKey));
  }

  /**
   * `Connection: close` porque um teste sobe e derruba simuladores na mesma porta: a conexão
   * guardada para o anterior quebraria o primeiro pedido ao seguinte.
   */
  private async send(method: string, path: string, body?: object, idempotencyKey?: string): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(this.baseUrl + path, {
        method,
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          Connection: 'close',
          ...(this.apiKey !== undefined && { Authorization: `Bearer ${this.apiKey}` }),
          ...(body && { 'Content-Type': 'application/json' }),
          ...(idempotencyKey !== undefined && { 'Idempotency-Key': idempotencyKey }),
        },
        ...(body && { body: JSON.stringify(body) }),
      });
    } catch (cause) {
      throw new ApiError('connection_failed', 0, `O paydrill não respondeu em ${this.baseUrl}. Ele está no ar?`, { cause });
    }
    if (!response.ok) {
      throw await this.refusal(response);
    }
    return response;
  }

  private async parse<Result>(response: Response): Promise<Result> {
    try {
      return (await response.json()) as Result;
    } catch (cause) {
      throw Transport.unexpected(response.status, cause);
    }
  }

  private async refusal(response: Response): Promise<ApiError> {
    const body = (await response.json().catch(() => null)) as Partial<ErrorBody> | null;
    if (!body?.error) {
      return Transport.unexpected(response.status);
    }
    const { code, message, param, current_status: currentStatus } = body.error;
    return new ApiError(code, response.status, message, {
      ...(param !== undefined && { param }),
      ...(currentStatus !== undefined && { currentStatus }),
    });
  }

  private static unexpected(status: number, cause?: unknown): ApiError {
    return new ApiError('unexpected_response', status, `Resposta ${status} fora do formato do paydrill. Confira o endereço configurado.`, { cause });
  }

  private static search(query: Query): string {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) {
      if (value !== undefined) {
        params.set(name, String(value));
      }
    }
    return params.size === 0 ? '' : `?${params}`;
  }
}
