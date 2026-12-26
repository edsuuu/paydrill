import { createServer } from 'node:http';
import type { IncomingMessage, Server as HttpServer, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../contract.ts';
import type { IdempotencyMark } from '../contract.ts';
import { Idempotency } from '../core/Idempotency.ts';
import { Refusal } from '../core/Refusal.ts';
import { LocalTarget } from '../delivery/LocalTarget.ts';
import type { Simulator } from '../simulator.ts';
import type { PortRange } from '../SimulatorOptions.ts';
import { ApiRoutes } from './ApiRoutes.ts';
import { AttackRoutes } from './AttackRoutes.ts';
import { ControlRoutes } from './ControlRoutes.ts';
import { EndpointRoutes } from './EndpointRoutes.ts';
import { Input } from './Input.ts';
import { PublicJson } from './PublicJson.ts';
import type { Route, RouteAccess, RouteReply } from './Route.ts';
import { SimActionRoutes } from './SimActionRoutes.ts';
import { StaticFiles } from './StaticFiles.ts';

export const WILDCARD_HOSTS = ['0.0.0.0', '::'];

const MAX_BODY_BYTES = 64 * 1024;
const TOKENS_PATH = '/v1/tokens';
const UI_DIRECTORY = fileURLToPath(new URL('../../ui', import.meta.url));

interface RouteMatch {
  route: Route;
  params: Record<string, string>;
}

export class Server {
  private readonly simulator: Simulator;
  private readonly http: HttpServer;
  private readonly table: Route[];
  private readonly files = new StaticFiles(UI_DIRECTORY);
  private readonly loopbackOnly: boolean;
  private readonly hostnames: ReadonlySet<string>;

  constructor(simulator: Simulator) {
    const { host, allowHosts } = simulator.options;
    this.simulator = simulator;
    this.loopbackOnly = host === 'localhost' || LocalTarget.isLoopback(host);
    this.hostnames = new Set(['127.0.0.1', 'localhost', '::1', host, ...allowHosts]);
    this.table = [
      { method: 'GET', path: '/health', access: 'open', handle: () => ({ result: { status: 'ok', simulation: true, version: VERSION } }) },
      ...new ApiRoutes(simulator).routes(),
      ...new EndpointRoutes(simulator).routes(),
      ...new SimActionRoutes(simulator).routes(),
      ...new ControlRoutes(simulator).routes(),
      ...new AttackRoutes(simulator).routes(),
    ];
    this.http = createServer((request, response) => void this.answer(request, response));
  }

  routes(): readonly Route[] {
    return this.table;
  }

  /** Fica com a primeira porta livre da faixa e devolve qual foi. */
  async listen(ports: PortRange, host: string): Promise<number> {
    for (let port = ports.from; port <= ports.to; port += 1) {
      if ((await this.isFreeOnLoopback(port, host)) && (await this.tryPort(port, host))) {
        return (this.http.address() as AddressInfo).port;
      }
    }
    const tried = ports.from === ports.to ? `A porta ${ports.from} está ocupada` : `As portas ${ports.from}-${ports.to} estão ocupadas`;
    throw new Error(`${tried}. Escolha outra com --port N ou uma faixa com --port N-M.`);
  }

  async close(): Promise<void> {
    if (!this.http.listening) {
      return;
    }
    const closed = new Promise((resolve) => this.http.close(resolve));
    this.http.closeAllConnections();
    await closed;
  }

  /** O macOS deixa abrir 0.0.0.0 numa porta já usada em 127.0.0.1, e quem chama cairia no outro processo. */
  private async isFreeOnLoopback(port: number, host: string): Promise<boolean> {
    if (port === 0 || !WILDCARD_HOSTS.includes(host)) {
      return true;
    }
    const free = await this.tryPort(port, '127.0.0.1');
    await this.close();
    return free;
  }

  private tryPort(port: number, host: string): Promise<boolean> {
    return new Promise((resolve, reject) => {
      const refused = (error: NodeJS.ErrnoException): void => {
        this.http.off('listening', accepted);
        if (error.code === 'EADDRINUSE') {
          resolve(false);
          return;
        }
        reject(error);
      };
      const accepted = (): void => {
        this.http.off('error', refused);
        resolve(true);
      };
      this.http.once('error', refused);
      this.http.once('listening', accepted);
      this.http.listen(port, host);
    });
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.url === TOKENS_PATH) {
      response.setHeader('Access-Control-Allow-Origin', '*');
    }
    try {
      this.reply(response, await this.route(request));
    } catch (error) {
      if (!(error instanceof Refusal)) {
        console.error('[ERRO] Falha ao atender o pedido.', error);
      }
      const refusal = error instanceof Refusal ? error : new Refusal(500, 'internal_error', 'O simulador falhou ao atender o pedido.');
      this.reply(response, {
        status: refusal.status,
        result: refusal.toBody(),
        ...(refusal.code === 'body_too_large' && { headers: { Connection: 'close' } }),
      });
    }
  }

  private async route(request: IncomingMessage): Promise<RouteReply> {
    const url = URL.parse(request.url ?? '', 'http://paydrill.invalid');
    if (!url) {
      throw Refusal.invalid('path', 'Endereço inválido.');
    }
    this.guardHost(request);
    if (url.pathname === '/_sim' || url.pathname.startsWith('/_sim/')) {
      this.guardControl(request);
    }

    const match = this.match(request.method ?? '', url.pathname);
    if (!match) {
      return this.staticFile(request.method ?? '', url.pathname);
    }
    this.authorize(match.route.access, request);
    const body = Input.parse(await this.readBody(request));
    const idempotency = this.idempotencyMark(request, url.pathname, body);
    return match.route.handle({
      params: match.params,
      query: url.searchParams,
      headers: request.headers,
      body,
      ...(idempotency && { idempotency }),
    });
  }

  /** Contra troca de DNS: uma página de fora chega aqui com o nome dela no Host. */
  private guardHost(request: IncomingMessage): void {
    const hostname = LocalTarget.hostname(URL.parse(`http://${request.headers.host ?? ''}`) ?? new URL('http://paydrill.invalid'));
    if (this.hostnames.has(hostname) || (!this.loopbackOnly && isIP(hostname) !== 0)) {
      return;
    }
    throw new Refusal(403, 'host_not_allowed', 'O cabeçalho Host não é o deste simulador.');
  }

  /** Roda antes do roteamento e vale para o prefixo /_sim inteiro. */
  private guardControl(request: IncomingMessage): void {
    if (!this.loopbackOnly) {
      this.authorize('secret', request);
    }
    if (['GET', 'HEAD'].includes(request.method ?? '')) {
      return;
    }
    const { origin, host } = request.headers;
    if (origin !== undefined && origin !== `http://${host}`) {
      throw new Refusal(403, 'origin_not_allowed', 'Outra página não pode comandar o simulador.');
    }
    const [type = ''] = (request.headers['content-type'] ?? '').split(';');
    if (type.trim().toLowerCase() !== 'application/json') {
      throw new Refusal(415, 'unsupported_media_type', 'Envie com Content-Type: application/json.');
    }
  }

  private authorize(access: RouteAccess, request: IncomingMessage): void {
    if (access === 'open' || access === 'control') {
      return;
    }
    const { api_key, publishable_key } = this.simulator.kernel.keys;
    const accepted = access === 'publishable' ? [api_key, publishable_key] : [api_key];
    if (!accepted.some((key) => request.headers.authorization === `Bearer ${key}`)) {
      throw new Refusal(401, 'unauthorized', 'Envie Authorization: Bearer com a chave que o simulador mostrou ao subir.');
    }
  }

  private match(method: string, pathname: string): RouteMatch | null {
    const parts = pathname.split('/');
    for (const route of this.table) {
      const pattern = route.path.split('/');
      if (route.method !== method || pattern.length !== parts.length) {
        continue;
      }
      if (pattern.every((piece, index) => piece.startsWith(':') || piece === parts[index])) {
        const params = pattern.flatMap((piece, index) => (piece.startsWith(':') ? [[piece.slice(1), parts[index] ?? '']] : []));
        return { route, params: Object.fromEntries(params) };
      }
    }
    return null;
  }

  private async staticFile(method: string, pathname: string): Promise<RouteReply> {
    const file = method === 'GET' ? await this.files.read(pathname) : null;
    if (!file) {
      throw Refusal.notFound('Este endereço não existe no simulador.');
    }
    return {
      stream: (response) => {
        response.writeHead(200, { 'Content-Type': file.type }).end(file.content);
      },
    };
  }

  private async readBody(request: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        throw new Refusal(413, 'body_too_large', 'O corpo passa de 64 KB.');
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  private idempotencyMark(request: IncomingMessage, pathname: string, body: Input): IdempotencyMark | undefined {
    const key = request.headers['idempotency-key'];
    if (key === undefined || request.method !== 'POST' || !pathname.startsWith('/v1/')) {
      return undefined;
    }
    if (typeof key !== 'string' || key === '' || key.length > 255) {
      throw Refusal.invalid('Idempotency-Key', 'Idempotency-Key precisa ter de 1 a 255 caracteres.');
    }
    return { key, fingerprint: Idempotency.fingerprint('POST', pathname, body.all()) };
  }

  private reply(response: ServerResponse, reply: RouteReply): void {
    response.setHeader('X-paydrill-Simulation', 'true');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:");
    response.setHeader('Cache-Control', 'no-store');
    if (reply.replayed) {
      response.setHeader('Idempotent-Replayed', 'true');
    }
    for (const [name, value] of Object.entries(reply.headers ?? {})) {
      response.setHeader(name, value);
    }
    if (reply.stream) {
      reply.stream(response);
      return;
    }
    if (reply.text === undefined) {
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    response.writeHead(reply.status ?? 200);
    response.end(reply.text ?? PublicJson.encode(reply.result ?? { simulation: true }, this.simulator.url));
  }
}
