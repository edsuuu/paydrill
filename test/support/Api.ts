import { request } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import type { Simulator } from '../../src/simulator.ts';

export interface ApiReply {
  status: number;
  headers: IncomingHttpHeaders;
  body: any;
}

export class Api {
  private readonly simulator: Simulator;

  constructor(simulator: Simulator) {
    this.simulator = simulator;
  }

  /**
   * Uma conexão por pedido (agent: false). O fetch guarda conexões por endereço, e o teste
   * seguinte, na mesma porta, pegaria uma que o simulador anterior já fechou.
   */
  call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<ApiReply> {
    const content = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const outgoing = request(this.simulator.url + path, {
        method,
        agent: false,
        headers: {
          Authorization: `Bearer ${this.simulator.kernel.keys.api_key}`,
          ...(content !== undefined && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(content) }),
          ...headers,
        },
      });
      outgoing.on('error', reject);
      outgoing.on('response', async (response) => {
        const chunks: Buffer[] = await response.toArray();
        const text = Buffer.concat(chunks).toString('utf8');
        const isJson = response.headers['content-type']?.startsWith('application/json');
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: isJson ? JSON.parse(text) : text });
      });
      outgoing.end(content);
    });
  }

  createPix(reference: string, headers: Record<string, string> = {}): Promise<ApiReply> {
    return this.call('POST', '/v1/charges', { method: 'pix', amount: 1990, reference }, headers);
  }

  createCard(token: string, headers: Record<string, string> = {}): Promise<ApiReply> {
    return this.call('POST', '/v1/charges', { method: 'card', amount: 1990, reference: 'cartão', card_token: token }, headers);
  }

  pay(chargeId: string): Promise<ApiReply> {
    return this.call('POST', `/_sim/charges/${chargeId}/pay`, {});
  }
}
