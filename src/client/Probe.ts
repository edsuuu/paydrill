import type { IncomingMessage, ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { SignatureError } from './SignatureError.ts';
import { SignedRequest } from './SignedRequest.ts';
import type { SignedRequestOptions } from './SignedRequest.ts';

const MAX_HOLD_MS = 500;

/** Centavos que o app creditou e estornou para uma referência. */
export interface ProbeAmounts {
  credited: number;
  refunded: number;
}

/** Devolve `null` quando o app não conhece a referência. */
export type ProbeLookup = (reference: string) => ProbeAmounts | null | undefined | Promise<ProbeAmounts | null | undefined>;

export interface ProbeRequest extends SignedRequestOptions {
  /** Caminho com a query, como chegou: `/paydrill/probe?reference=pedido-1`. */
  target: string;
}

export interface ProbeReply {
  status: number;
  body: ProbeAmounts | { held: number } | { error: { code: string; message: string } };
}

/** Rota de teste que o modo ataque lê para saber o que o app gravou. Não vai para produção. */
export class Probe {
  static async respond({ target, ...signed }: ProbeRequest, lookup: ProbeLookup): Promise<ProbeReply> {
    try {
      SignedRequest.check(target, signed);
    } catch (error) {
      if (!(error instanceof SignatureError)) {
        throw error;
      }
      return Probe.refusal(401, error.reason, error.message);
    }

    const query = new URLSearchParams(target.split('?')[1]);
    const hold = query.get('hold');
    if (hold !== null) {
      return Probe.hold(hold);
    }
    const reference = query.get('reference');
    if (!reference) {
      return Probe.refusal(400, 'invalid_request', 'Envie ?reference= ou ?hold=.');
    }
    const { credited, refunded } = (await lookup(reference)) ?? { credited: 0, refunded: 0 };
    return { status: 200, body: { credited, refunded } };
  }

  /** Serve em `node:http` e em Express, inclusive dentro de um Router montado em outro caminho. */
  static handler({ secret, lookup }: { secret: string; lookup: ProbeLookup }): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
    return async (request, response) => {
      const { originalUrl = request.url ?? '' } = request as IncomingMessage & { originalUrl?: string };
      const { status, body } = await Probe.respond({ target: originalUrl, headers: request.headers, secret }, lookup).catch((error: unknown) => {
        console.error('[ERRO] A consulta da sonda do paydrill falhou.', error);
        return Probe.refusal(500, 'lookup_failed', 'O app falhou ao consultar a referência.');
      });
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
    };
  }

  private static async hold(asked: string): Promise<ProbeReply> {
    if (!/^\d{1,6}$/.test(asked)) {
      return Probe.refusal(400, 'invalid_request', '"hold" precisa ser um número inteiro de milissegundos.');
    }
    const held = Math.min(Number(asked), MAX_HOLD_MS);
    await sleep(held);
    return { status: 200, body: { held } };
  }

  private static refusal(status: number, code: string, message: string): ProbeReply {
    return { status, body: { error: { code, message } } };
  }
}
