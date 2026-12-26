import { request as httpRequest } from 'node:http';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { CommandBodies, OutgoingDelivery } from '../contract.ts';
import { PublicJson } from '../http/PublicJson.ts';
import type { LocalTarget } from './LocalTarget.ts';
import { Signature } from './Signature.ts';

const TIMEOUT_MS = 5_000;
const KEPT_BYTES = 500;

export type DeliveryResult = CommandBodies['delivery.result'];

interface Attempt {
  request: ClientRequest;
  timeout: NodeJS.Timeout;
}

export class DeliverySender {
  private readonly active = new Set<Attempt>();
  private readonly target: LocalTarget;
  private readonly report: (result: DeliveryResult) => void;

  constructor(target: LocalTarget, report: (result: DeliveryResult) => void) {
    this.target = target;
    this.report = report;
  }

  send(delivery: OutgoingDelivery, secret: string, baseUrl: string): void {
    const url = new URL(delivery.url);
    if (!this.target.allows(url)) {
      const refused = { delivery_id: delivery.delivery_id, status: null, response_body: null, error: 'connection_failed', duration_ms: null } as const;
      queueMicrotask(() => this.report(refused));
      return;
    }
    const body = Buffer.from(PublicJson.encode(delivery.event, baseUrl));
    const timestamp = Math.floor(Date.now() / 1_000);
    const startedAt = performance.now();
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;

    const request = send(url, {
      method: 'POST',
      agent: false,
      lookup: this.target.lookup,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': body.length,
        'User-Agent': 'paydrill',
        'X-paydrill-Event-Id': delivery.event.id,
        'X-paydrill-Delivery-Id': delivery.delivery_id,
        'X-paydrill-Attempt': delivery.attempt,
        'X-paydrill-Timestamp': timestamp,
        'X-paydrill-Signature': Signature.sign(secret, timestamp, body),
        'X-paydrill-Simulation': 'true',
      },
    });

    const finish = (outcome: Pick<DeliveryResult, 'status' | 'response_body' | 'error'>): void => {
      if (!this.active.delete(attempt)) {
        return;
      }
      clearTimeout(attempt.timeout);
      request.destroy();
      this.report({
        delivery_id: delivery.delivery_id,
        ...outcome,
        duration_ms: Math.round(performance.now() - startedAt),
      });
    };
    const attempt: Attempt = {
      request,
      timeout: setTimeout(() => finish({ status: null, response_body: null, error: 'timeout' }), TIMEOUT_MS),
    };
    this.active.add(attempt);

    request.on('error', () => finish({ status: null, response_body: null, error: 'connection_failed' }));
    request.on('response', (response) => {
      this.readStart(response, (text) => finish({ status: response.statusCode ?? null, response_body: text, error: null }));
    });
    request.end(body);
  }

  abort(): void {
    for (const { request, timeout } of this.active) {
      clearTimeout(timeout);
      request.destroy();
    }
    this.active.clear();
  }

  private readStart(response: IncomingMessage, done: (text: string) => void): void {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = (): void => {
      const kept = Buffer.concat(chunks).subarray(0, KEPT_BYTES);
      done(new TextDecoder().decode(kept, { stream: true }));
    };
    response.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= KEPT_BYTES) {
        finish();
      }
    });
    response.on('close', finish);
    response.on('error', finish);
  }
}
