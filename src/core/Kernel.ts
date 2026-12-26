import { createHash } from 'node:crypto';
import type {
  ClockLine,
  ClockMode,
  Command,
  CommandBodies,
  CommandResults,
  CommandType,
  EventType,
  IdempotencyMark,
  JournalHeader,
  KernelModule,
  OutgoingDelivery,
  Resource,
  SimEvent,
  SimKeys,
  TapeEntry,
  TimerBodies,
  TimerType,
} from '../contract.ts';
import { Charges } from './Charges.ts';
import { Disputes } from './Disputes.ts';
import { Idempotency } from './Idempotency.ts';
import { Journal } from './Journal.ts';
import type { JournalEntry } from './Journal.ts';
import { Refunds } from './Refunds.ts';
import { Refusal } from './Refusal.ts';
import { SeededRandom } from './SeededRandom.ts';
import { Subscriptions } from './Subscriptions.ts';
import { Tape } from './Tape.ts';

const CHECKPOINT_EVERY = 100;
const MAX_JUMP_MS = 10 * 366 * 86_400_000;
const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export interface KernelPorts {
  wall(): number;
  journal?(line: string): void;
  outbox?(delivery: OutgoingDelivery): void;
  settled?(): void;
}

export interface Applied<Result> {
  result: Result;
  replayed: boolean;
}

export interface ReplayReport {
  commands: number;
  checkpoints: number;
  hash: string;
  diverged: { checkpoint: number; line: number } | null;
}

interface Timer {
  due: number;
  order: number;
  type: TimerType;
  body: TimerBodies[TimerType];
}

type AnyHandler = (body: unknown) => unknown;

export class Kernel {
  readonly ids: SeededRandom;
  readonly deliveryRandom: SeededRandom;
  readonly attackRandom: SeededRandom;
  readonly tape = new Tape();
  readonly keys: SimKeys;
  readonly seed: number;
  readonly charges: Charges;
  readonly refunds: Refunds;
  readonly disputes: Disputes;
  readonly subscriptions: Subscriptions;

  time: number;
  mode: ClockMode;

  private readonly ports: KernelPorts;
  private readonly idempotency = new Idempotency();
  private readonly commandHandlers = new Map<string, AnyHandler>();
  private readonly timerHandlers = new Map<string, AnyHandler>();
  private readonly eventListeners: ((event: SimEvent) => void)[] = [];
  private readonly events = new Map<string, SimEvent>();
  private readonly timers: Timer[] = [];
  private outgoing: OutgoingDelivery[] = [];
  private offset: number;
  private scheduled = 0;
  private applied = 0;
  private replaying = false;

  constructor(header: JournalHeader, ports: KernelPorts) {
    this.ports = ports;
    this.seed = header.seed;
    this.time = header.start;
    this.mode = header.mode;
    this.offset = header.start - ports.wall();
    this.ids = new SeededRandom(header.seed, 'ids');
    this.deliveryRandom = new SeededRandom(header.seed, 'delivery');
    this.attackRandom = new SeededRandom(header.seed, 'attack');
    this.keys = {
      api_key: Kernel.key(header.seed, 'sk_sim'),
      publishable_key: Kernel.key(header.seed, 'pk_sim'),
      webhook_secret: Kernel.key(header.seed, 'whsec_sim'),
    };
    this.charges = new Charges(this);
    this.refunds = new Refunds(this);
    this.disputes = new Disputes(this);
    this.subscriptions = new Subscriptions(this);
    this.register({
      commands: {
        'clock.tick': () => undefined,
        'clock.advance': (body) => this.jump('advance', this.advanced(body.advance)),
        'clock.set': (body) => this.jump('set', body.to),
        'clock.mode': (body) => this.changeMode(body.mode),
      },
    });
    for (const module of [this.charges, this.refunds, this.disputes, this.subscriptions]) {
      this.register(module);
    }
  }

  register(module: KernelModule): void {
    for (const [type, handler] of Object.entries(module.commands ?? {})) {
      this.commandHandlers.set(type, handler as AnyHandler);
    }
    for (const [type, handler] of Object.entries(module.timers ?? {})) {
      this.timerHandlers.set(type, handler as AnyHandler);
    }
    if (module.onEvent) {
      this.eventListeners.push((event) => module.onEvent?.(event));
    }
  }

  /**
   * Única porta de escrita. É síncrona do começo ao fim: nenhum outro pedido entra
   * entre conferir a chave de idempotência e gravar o resultado.
   *
   * @throws {Refusal}
   */
  apply<Type extends CommandType>(
    type: Type,
    body: CommandBodies[Type],
    idempotency?: IdempotencyMark,
  ): Applied<CommandResults[Type]> {
    const stored = idempotency && this.idempotency.find(idempotency);
    if (stored) {
      return { result: stored.result as CommandResults[Type], replayed: true };
    }

    const command = { type, at: this.now(), body, ...(idempotency && { idempotency }) } as Command;
    try {
      return { result: this.execute(command) as CommandResults[Type], replayed: false };
    } finally {
      const outgoing = this.outgoing;
      this.outgoing = [];
      for (const delivery of outgoing) {
        this.ports.outbox?.(delivery);
      }
      this.ports.settled?.();
    }
  }

  /** Reaplica o diário sem rede e para no primeiro ponto de conferência que não bate. */
  restore(entries: JournalEntry[]): ReplayReport {
    let checkpoints = 0;
    let diverged: ReplayReport['diverged'] = null;
    this.replaying = true;
    for (const { line, content } of entries) {
      if ('checkpoint' in content) {
        if (content.checkpoint !== this.applied || content.hash !== this.tape.hash()) {
          diverged = { checkpoint: content.checkpoint, line };
          break;
        }
        checkpoints += 1;
        continue;
      }
      this.replay(content, line);
    }
    this.replaying = false;
    this.outgoing = [];
    this.offset = this.time - this.ports.wall();
    return { commands: this.applied, checkpoints, hash: this.tape.hash(), diverged };
  }

  now(): number {
    if (this.mode === 'manual') {
      return this.time;
    }
    return Math.max(this.time, this.ports.wall() + this.offset);
  }

  iso(): string {
    return new Date(this.time).toISOString();
  }

  nextTimerAt(): number | null {
    return this.timers[0]?.due ?? null;
  }

  event(id: string): SimEvent | undefined {
    return this.events.get(id);
  }

  allEvents(): SimEvent[] {
    return [...this.events.values()];
  }

  eventCount(): number {
    return this.events.size;
  }

  schedule<Type extends TimerType>(type: Type, due: number, body: TimerBodies[Type]): void {
    this.scheduled += 1;
    let position = this.timers.length;
    while (position > 0 && (this.timers[position - 1]?.due ?? 0) > due) {
      position -= 1;
    }
    this.timers.splice(position, 0, { due, order: this.scheduled, type, body });
  }

  emit(type: EventType, object: Resource): SimEvent {
    const event: SimEvent = {
      id: this.ids.id('evt'),
      type,
      sequence: this.events.size + 1,
      created_at: this.iso(),
      simulation: true,
      data: { object },
    };
    this.events.set(event.id, event);
    this.print({ kind: 'event', event });
    for (const listener of this.eventListeners) {
      listener(event);
    }
    return event;
  }

  print(entry: TapeEntry): void {
    this.tape.print(this.iso(), entry);
  }

  send(delivery: OutgoingDelivery): void {
    this.outgoing.push(delivery);
  }

  /** Fecha o diário com um ponto de conferência, para a sessão curta também poder ser conferida. */
  seal(): void {
    if (this.applied % CHECKPOINT_EVERY !== 0) {
      this.writeCheckpoint();
    }
  }

  private execute(command: Command): unknown {
    if (this.mode === 'auto') {
      this.fireUntil(command.at);
    }
    this.time = Math.max(this.time, command.at);
    if (!this.replaying) {
      this.ports.journal?.(Journal.line(command));
    }

    try {
      const handler = this.commandHandlers.get(command.type);
      if (!handler) {
        throw Refusal.notImplemented();
      }
      const result = handler(command.body);
      if (command.idempotency) {
        this.idempotency.remember(command.idempotency, result);
      }
      return result;
    } finally {
      if (this.mode === 'auto') {
        this.fireUntil(this.time);
      }
      this.applied += 1;
      if (!this.replaying && this.applied % CHECKPOINT_EVERY === 0) {
        this.writeCheckpoint();
      }
    }
  }

  private replay(command: Command, line: number): void {
    try {
      this.execute(command);
    } catch (error) {
      if (!(error instanceof Refusal)) {
        throw new Error(`O comando da linha ${line} do diário não pôde ser repetido.`, { cause: error });
      }
      if (!this.commandHandlers.has(command.type)) {
        throw new Error(`Diário inválido na linha ${line}: comando "${command.type}" desconhecido.`);
      }
    }
  }

  private writeCheckpoint(): void {
    this.ports.journal?.(Journal.line({ checkpoint: this.applied, hash: this.tape.hash() }));
  }

  private fireUntil(limit: number): void {
    while (this.timers[0] && this.timers[0].due <= limit) {
      const timer = this.timers.shift() as Timer;
      this.time = Math.max(this.time, timer.due);
      this.timerHandlers.get(timer.type)?.(timer.body);
    }
  }

  private jump(action: ClockLine['action'], target: number): void {
    if (target < this.time) {
      throw new Refusal(422, 'clock_cannot_go_back', 'O relógio não volta: escolha um horário depois do atual.');
    }
    if (target - this.time > MAX_JUMP_MS) {
      throw Refusal.invalid('advance', 'O relógio anda no máximo 10 anos de uma vez.');
    }
    this.printClock(action, target);
    this.fireUntil(target);
    this.time = target;
    this.offset = target - this.ports.wall();
  }

  private changeMode(mode: ClockMode): void {
    this.mode = mode;
    this.offset = this.time - this.ports.wall();
    this.printClock('mode', this.time);
  }

  private printClock(action: ClockLine['action'], target: number): void {
    this.print({ kind: 'clock', clock: { action, from: this.iso(), to: new Date(target).toISOString(), mode: this.mode } });
  }

  private advanced(advance: string): number {
    const [, amount, unit] = /^(\d{1,9})(s|m|h|d|mo)$/.exec(advance) ?? [];
    if (!amount || !unit) {
      throw Refusal.invalid('advance', 'Use um número com s, m, h, d ou mo, como "30s", "10m", "1d" ou "1mo".');
    }
    if (unit === 'mo') {
      return Kernel.addMonths(this.time, Math.min(Number(amount), 1_000));
    }
    return this.time + Number(amount) * UNIT_MS[unit as keyof typeof UNIT_MS];
  }

  /** Mesmo dia do mês em UTC, preso ao último dia quando ele não existe. */
  static addMonths(time: number, months: number): number {
    const moved = new Date(time);
    const day = moved.getUTCDate();
    moved.setUTCDate(1);
    moved.setUTCMonth(moved.getUTCMonth() + months + 1, 0);
    moved.setUTCDate(Math.min(day, moved.getUTCDate()));
    return moved.getTime();
  }

  private static key(seed: number, prefix: string): string {
    return `${prefix}_${createHash('sha256').update(`${seed}:${prefix}`).digest('hex').slice(0, 32)}`;
  }
}
