import { randomBytes, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { DELIVERY_PROFILES } from '../contract.ts';
import type { DeliveryProfile, ProfileName, TapeLine } from '../contract.ts';
import { Refusal } from '../core/Refusal.ts';
import type { Simulator } from '../simulator.ts';
import { Input } from './Input.ts';
import { PublicJson } from './PublicJson.ts';
import type { Route, RouteReply, RouteRequest } from './Route.ts';

const DEFAULT_LINES = 500;
const MAX_LINES = 5_000;
const MAX_COPIES = 10;
const MAX_WAIT_MS = 30 * 86_400_000;
const MAX_STREAM_BACKLOG_BYTES = 64 * 1024 * 1024;
const SEED_LIMIT = 4_294_967_296;
const PROFILE_FIELDS = Object.keys(DELIVERY_PROFILES.ordenado);

export class ControlRoutes {
  private readonly simulator: Simulator;
  private readonly streams = new Map<ServerResponse, () => void>();
  private tapeId = ControlRoutes.newTapeId();

  constructor(simulator: Simulator) {
    this.simulator = simulator;
  }

  routes(): Route[] {
    return [
      { method: 'GET', path: '/_sim/state', access: 'control', handle: () => ({ result: this.simulator.state() }) },
      { method: 'POST', path: '/_sim/clock', access: 'control', handle: (request) => this.moveClock(request) },
      { method: 'PUT', path: '/_sim/profile', access: 'control', handle: (request) => this.changeProfile(request) },
      { method: 'GET', path: '/_sim/tape', access: 'control', handle: (request) => this.readTape(request) },
      { method: 'GET', path: '/_sim/stream', access: 'control', handle: (request) => this.openStream(request) },
      { method: 'POST', path: '/_sim/deliveries/:id/resend', access: 'control', handle: (request) => this.resend(request) },
      { method: 'GET', path: '/_sim/journal', access: 'control', handle: () => this.downloadJournal() },
      { method: 'POST', path: '/_sim/reset', access: 'control', handle: (request) => this.reset(request) },
    ];
  }

  private moveClock({ body }: RouteRequest): RouteReply {
    const { kernel } = this.simulator;
    if (body.has('advance')) {
      kernel.apply('clock.advance', { advance: body.text('advance', 12) });
    } else if (body.has('set')) {
      const to = Date.parse(body.text('set', 40));
      if (Number.isNaN(to)) {
        throw Refusal.invalid('set', '"set" precisa ser um horário ISO, como "2026-01-31T12:00:00Z".');
      }
      kernel.apply('clock.set', { to });
    } else {
      kernel.apply('clock.mode', { mode: body.choice('mode', ['auto', 'manual']) });
    }
    return { result: this.simulator.state() };
  }

  private changeProfile({ body }: RouteRequest): RouteReply {
    const profile = body.has('name')
      ? DELIVERY_PROFILES[body.choice('name', Object.keys(DELIVERY_PROFILES) as ProfileName[])]
      : this.customProfile(body);
    this.simulator.kernel.apply('profile.set', { profile });
    return { result: this.simulator.state() };
  }

  /** Campo que falta vale o do `ordenado`; sem a chance, duplicar e atrasar valem para todo aviso. */
  private customProfile(body: Input): DeliveryProfile {
    const fields = Object.keys(body.all());
    const unknown = fields.find((field) => !PROFILE_FIELDS.includes(field));
    if (unknown !== undefined || fields.length === 0) {
      throw Refusal.invalid('name', `Envie {"name": "..."} ou um perfil com estes campos: ${PROFILE_FIELDS.join(', ')}.`);
    }
    return {
      duplicate: body.has('duplicate') ? body.integer('duplicate', 1, MAX_COPIES) : 1,
      duplicate_chance: body.has('duplicate_chance') ? body.ratio('duplicate_chance') : 1,
      gap_ms: body.has('gap_ms') ? body.integer('gap_ms', 0, MAX_WAIT_MS) : 0,
      delay_ms: body.has('delay_ms') ? body.range('delay_ms', MAX_WAIT_MS) : [0, 0],
      delay_chance: body.has('delay_chance') ? body.ratio('delay_chance') : 1,
      reorder_window_ms: body.has('reorder_window_ms') ? body.integer('reorder_window_ms', 0, MAX_WAIT_MS) : 0,
      drop: body.has('drop') ? body.ratio('drop') : 0,
    };
  }

  private readTape({ query }: RouteRequest): RouteReply {
    const after = Input.fromQuery(query, 'after', 0);
    return PublicJson.list(this.simulator.kernel.tape.after(after, Input.fromQuery(query, 'limit', DEFAULT_LINES, MAX_LINES)));
  }

  /**
   * O id de cada linha leva a identidade da fita: depois de um reset, ou de o simulador subir
   * de novo, o número que o navegador guardou não vale mais e ele recebe `reset` e a fita inteira.
   */
  private openStream({ query, headers }: RouteRequest): RouteReply {
    const lastId = headers['last-event-id'];
    const [tapeId, seq] = typeof lastId === 'string' ? lastId.split('-') : [];
    const resumes = tapeId === this.tapeId && /^\d{1,15}$/.test(seq ?? '');
    const after = query.has('after') ? Input.fromQuery(query, 'after', 0) : null;
    return {
      stream: (response) => {
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        response.write('retry: 1000\n\n');
        response.on('close', () => {
          this.streams.get(response)?.();
          this.streams.delete(response);
        });
        if (lastId !== undefined && !resumes) {
          this.sendReset(response);
        }
        const start = lastId === undefined ? after : resumes ? Number(seq) : 0;
        this.follow(response, start);
      },
    };
  }

  private follow(response: ServerResponse, after: number | null): void {
    const { tape } = this.simulator.kernel;
    if (after !== null) {
      for (const line of tape.after(after, Infinity)) {
        this.sendLine(response, line);
      }
    }
    this.streams.set(response, tape.listen((line) => this.sendLine(response, line)));
  }

  /** Quem não lê é desligado, senão a fila dele cresceria sem fim na memória; ao voltar, retoma do último id. */
  private sendLine(response: ServerResponse, line: TapeLine): void {
    if (response.destroyed) {
      return;
    }
    response.write(`id: ${this.tapeId}-${line.seq}\ndata: ${PublicJson.encode(line, this.simulator.url)}\n\n`);
    if (response.writableLength > MAX_STREAM_BACKLOG_BYTES) {
      response.destroy();
    }
  }

  private sendReset(response: ServerResponse): void {
    response.write(`id: ${this.tapeId}-0\nevent: reset\ndata: {"simulation":true}\n\n`);
  }

  private resend({ params }: RouteRequest): RouteReply {
    return this.simulator.kernel.apply('delivery.resend', { delivery_id: params.id ?? '' });
  }

  private async downloadJournal(): Promise<RouteReply> {
    const { journal } = this.simulator.options;
    if (journal === null) {
      throw Refusal.notFound('Esta sessão não grava diário. Suba o simulador com --journal arquivo.');
    }
    return {
      text: await readFile(journal, 'utf8'),
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': `attachment; filename="paydrill-${this.simulator.kernel.seed}.jsonl"`,
      },
    };
  }

  private reset({ body }: RouteRequest): RouteReply {
    const { seed } = body.all();
    if (seed === 'new') {
      this.simulator.reset(randomInt(SEED_LIMIT));
    } else {
      this.simulator.reset(body.has('seed') ? body.integer('seed', 0, SEED_LIMIT - 1) : undefined);
    }
    this.tapeId = ControlRoutes.newTapeId();
    for (const response of this.streams.keys()) {
      if (!response.destroyed) {
        this.sendReset(response);
        this.follow(response, 0);
      }
    }
    return { result: this.simulator.state() };
  }

  private static newTapeId(): string {
    return randomBytes(4).toString('hex');
  }
}
