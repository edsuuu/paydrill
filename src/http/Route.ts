import type { ServerResponse } from 'node:http';
import type { IdempotencyMark } from '../contract.ts';
import type { Input } from './Input.ts';

export type RouteMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'OPTIONS';

/** `control` é o prefixo /_sim: quem decide o acesso é a guarda do Server, antes do roteamento. */
export type RouteAccess = 'open' | 'publishable' | 'secret' | 'control';

export interface RouteRequest {
  params: Record<string, string>;
  query: URLSearchParams;
  headers: NodeJS.Dict<string | string[]>;
  body: Input;
  idempotency?: IdempotencyMark;
}

export interface RouteReply {
  status?: number;
  result?: unknown;
  replayed?: boolean;
  headers?: Record<string, string>;
  text?: string;
  stream?(response: ServerResponse): void;
}

export interface Route {
  method: RouteMethod;
  path: string;
  access: RouteAccess;
  handle(request: RouteRequest): RouteReply | Promise<RouteReply>;
}
