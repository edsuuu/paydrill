import { request } from 'node:http';
import type { ClientRequest } from 'node:http';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Simulator } from '../../src/simulator.ts';

export interface StreamMessage {
  id: string;
  event: string;
  data: any;
}

/** Lê /_sim/stream como o EventSource do navegador leria. */
export class Stream {
  readonly messages: StreamMessage[] = [];
  private readonly outgoing: ClientRequest;
  private pending = '';

  private constructor(outgoing: ClientRequest) {
    this.outgoing = outgoing;
  }

  static open(context: TestContext, simulator: Simulator, path = '/_sim/stream', headers: Record<string, string> = {}): Promise<Stream> {
    return new Promise((resolve, reject) => {
      const outgoing = request(simulator.url + path, { agent: false, headers });
      const stream = new Stream(outgoing);
      context.after(() => stream.close());
      outgoing.on('error', reject);
      outgoing.on('response', (response) => {
        response.setEncoding('utf8');
        response.on('data', (text: string) => stream.read(text));
        response.on('error', () => undefined);
        resolve(stream);
      });
      outgoing.end();
    });
  }

  close(): void {
    this.outgoing.destroy();
  }

  async waitFor(count: number, timeoutMs = 2_000): Promise<StreamMessage[]> {
    const deadline = Date.now() + timeoutMs;
    while (this.messages.length < count) {
      if (Date.now() > deadline) {
        throw new Error(`Esperava ${count} mensagens e chegaram ${this.messages.length}.`);
      }
      await sleep(5);
    }
    return this.messages;
  }

  private read(text: string): void {
    const blocks = (this.pending + text).split('\n\n');
    this.pending = blocks.pop() ?? '';
    for (const block of blocks) {
      const fields = Object.fromEntries(block.split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
      if (fields.data) {
        this.messages.push({ id: fields.id ?? '', event: fields.event ?? 'message', data: JSON.parse(fields.data) });
      }
    }
  }
}
