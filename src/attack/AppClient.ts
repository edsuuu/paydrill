import { request as httpRequest } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LocalTarget } from '../delivery/LocalTarget.ts';
import { Signature } from '../delivery/Signature.ts';
import type { AttackConfig, FilledRequest, PlaceholderValues } from './AttackConfig.ts';
import type { AppAmounts } from './AttackOracle.ts';
import { Inconclusive } from './Inconclusive.ts';

const TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 64 * 1024;

export interface AppReply {
  /** `null` quando o app não respondeu. */
  status: number | null;
  body: Record<string, unknown>;
}

export interface AppClientOptions {
  config: AttackConfig;
  target: LocalTarget;
  secret: string;
  signal: AbortSignal;
}

/** Fala com o app atacado: uma conexão por pedido, sem seguir redirecionamento, sempre pela regra de alvo local. */
export class AppClient {
  private readonly config: AttackConfig;
  private readonly target: LocalTarget;
  private readonly secret: string;
  private readonly signal: AbortSignal;

  constructor({ config, target, secret, signal }: AppClientOptions) {
    this.config = config;
    this.target = target;
    this.secret = secret;
    this.signal = signal;
  }

  static describe({ status }: AppReply): string {
    return status === null ? 'o app não respondeu' : `status ${status}`;
  }

  static accepted({ status }: AppReply): boolean {
    return status !== null && status >= 200 && status < 300;
  }

  checkout(values: PlaceholderValues): Promise<AppReply> {
    return this.send(this.config.checkoutFor(values));
  }

  refund(values: PlaceholderValues): Promise<AppReply> {
    return this.send(this.config.refundFor(values));
  }

  /** @throws {Inconclusive} quando a resposta não é a de uma sonda. */
  async amounts(run: string, reference: string): Promise<AppAmounts> {
    const reply = await this.probe({ run, reference }, 'reference', reference);
    const { credited, refunded } = reply.body;
    if (!AppClient.accepted(reply) || !AppClient.isCents(credited) || !AppClient.isCents(refunded)) {
      throw new Inconclusive(`sonda ausente ou fora do formato (${AppClient.describe(reply)})`);
    }
    return { credited, refunded };
  }

  /** @throws {Inconclusive} quando a sonda não segura o pedido pelo tempo combinado. */
  async hold(run: string, milliseconds: number): Promise<void> {
    const reply = await this.probe({ run, reference: '' }, 'hold', String(milliseconds));
    if (!AppClient.accepted(reply) || reply.body.held !== milliseconds) {
      throw new Inconclusive(`a sonda não atende ?hold=${milliseconds} (${AppClient.describe(reply)})`);
    }
  }

  private probe(values: PlaceholderValues, query: string, value: string): Promise<AppReply> {
    const filled = this.config.probeFor(values);
    const url = new URL(this.config.target.origin + filled.path);
    url.searchParams.set(query, value);
    const path = url.pathname + url.search;
    const timestamp = String(Math.floor(Date.now() / 1_000));
    return this.send({
      ...filled,
      path,
      headers: {
        ...filled.headers,
        'X-paydrill-Timestamp': timestamp,
        'X-paydrill-Signature': Signature.sign(this.secret, timestamp, path),
      },
    });
  }

  private send({ method, path, headers, body }: FilledRequest): Promise<AppReply> {
    this.signal.throwIfAborted();
    const url = new URL(this.config.target.origin + path);
    if (!this.target.allows(url)) {
      return Promise.resolve({ status: null, body: {} });
    }
    const content = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    return new Promise((resolve) => {
      const request = send(url, {
        method,
        agent: false,
        lookup: this.target.lookup,
        signal: AbortSignal.any([this.signal, AbortSignal.timeout(TIMEOUT_MS)]),
        headers: {
          Accept: 'application/json',
          'User-Agent': 'paydrill',
          ...(content && { 'Content-Type': 'application/json' }),
          ...headers,
          ...(content && { 'Content-Length': content.length }),
        },
      });
      request.on('error', () => resolve({ status: null, body: {} }));
      request.on('response', (response) => {
        AppClient.read(response).then(
          (parsed) => resolve({ status: response.statusCode ?? null, body: parsed }),
          () => resolve({ status: null, body: {} }),
        );
      });
      request.end(content ?? undefined);
    });
  }

  private static async read(response: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        return {};
      }
      chunks.push(chunk);
    }
    try {
      const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  private static isCents(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
  }
}
