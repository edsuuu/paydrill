import { createServer } from 'node:http';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SimEvent } from '../../src/contract.ts';
import { Ports } from './Ports.ts';

export interface ReceivedWebhook {
  headers: IncomingHttpHeaders;
  rawBody: string;
  event: SimEvent;
  receivedAt: number;
  answeredAt: number | null;
}

export type Answer = (webhook: ReceivedWebhook, index: number) => Promise<number> | number;

export class Receiver {
  readonly received: ReceivedWebhook[] = [];
  url = '';
  private readonly answer: Answer;
  private readonly server = createServer((request, response) => void this.receive(request, response));

  private constructor(answer: Answer) {
    this.answer = answer;
  }

  static async start(answer: Answer = () => 200): Promise<Receiver> {
    const receiver = new Receiver(answer);
    receiver.url = `http://127.0.0.1:${await Ports.listen(receiver.server)}/webhook`;
    return receiver;
  }

  async waitFor(count: number, timeoutMs = 5_000): Promise<ReceivedWebhook[]> {
    const deadline = Date.now() + timeoutMs;
    while (this.received.length < count) {
      if (Date.now() > deadline) {
        throw new Error(`Esperava ${count} avisos e chegaram ${this.received.length}.`);
      }
      await sleep(10);
    }
    return this.received;
  }

  async close(): Promise<void> {
    const closed = new Promise((resolve) => this.server.close(resolve));
    this.server.closeAllConnections();
    await closed;
  }

  private async receive(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const webhook: ReceivedWebhook = {
      headers: request.headers,
      rawBody,
      event: JSON.parse(rawBody),
      receivedAt: performance.now(),
      answeredAt: null,
    };
    const index = this.received.push(webhook) - 1;
    const status = await this.answer(webhook, index);
    webhook.answeredAt = performance.now();
    response.writeHead(status).end('recebido');
  }
}
