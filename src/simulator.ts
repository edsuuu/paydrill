import { randomInt } from 'node:crypto';
import type { AttackRunner } from './attack/AttackRunner.ts';
import { DELIVERY_PROFILES, VERSION } from './contract.ts';
import type { JournalHeader, SimulatorState, StartLine } from './contract.ts';
import { Journal } from './core/Journal.ts';
import type { Kernel, KernelPorts } from './core/Kernel.ts';
import type { DeliveryPlanner } from './delivery/DeliveryPlanner.ts';
import { DeliverySender } from './delivery/DeliverySender.ts';
import type { DeliveryResult } from './delivery/DeliverySender.ts';
import { LocalTarget } from './delivery/LocalTarget.ts';
import { Server, WILDCARD_HOSTS } from './http/Server.ts';
import { JournalFile } from './JournalFile.ts';
import { Session } from './Session.ts';
import { SimulatorOptions } from './SimulatorOptions.ts';
import type { StartOptions } from './SimulatorOptions.ts';
import { UsageError } from './UsageError.ts';

const MAX_TIMEOUT_MS = 2_147_483_647;

export type { StartOptions } from './SimulatorOptions.ts';

export class Simulator {
  readonly options: SimulatorOptions;
  readonly target: LocalTarget;
  readonly server: Server;
  url = '';

  private readonly file: JournalFile | null;
  private readonly sender: DeliverySender;
  private session: Session;
  private wakeUp: NodeJS.Timeout | undefined;
  private closed = false;

  private constructor(options: SimulatorOptions) {
    this.options = options;
    this.target = new LocalTarget(options.allowHosts);
    this.sender = new DeliverySender(this.target, (result) => this.record(result));
    this.file = options.journal === null ? null : new JournalFile(options.journal);
    this.session = this.restoreSession();
    this.server = new Server(this);
  }

  /** @throws {UsageError | Error} */
  static async start(input: StartOptions = {}): Promise<Simulator> {
    const options = new SimulatorOptions(input);
    const simulator = new Simulator(options);
    if (options.webhook) {
      await simulator.target.check(options.webhook);
    }
    const port = await simulator.server.listen(options.ports, options.host);
    try {
      simulator.open(port);
    } catch (error) {
      await simulator.close();
      throw error;
    }
    return simulator;
  }

  get kernel(): Kernel {
    return this.session.kernel;
  }

  get deliveries(): DeliveryPlanner {
    return this.session.deliveries;
  }

  get attack(): AttackRunner {
    return this.session.attack;
  }

  startLine(): StartLine {
    return { url: this.url, ...this.kernel.keys, seed: this.kernel.seed };
  }

  state(): SimulatorState {
    const nextTimerAt = this.kernel.nextTimerAt();
    return {
      simulation: true,
      version: VERSION,
      ...this.startLine(),
      hash: this.kernel.tape.hash(),
      clock: {
        now: new Date(this.kernel.now()).toISOString(),
        mode: this.kernel.mode,
        next_timer_at: nextTimerAt === null ? null : new Date(nextTimerAt).toISOString(),
      },
      profile: this.deliveries.profile,
      endpoints: this.deliveries.endpoints(),
      counts: {
        charges: this.kernel.charges.count(),
        events: this.kernel.eventCount(),
        deliveries: this.deliveries.count(),
      },
    };
  }

  /** Começa uma sessão limpa no mesmo endereço, com a mesma semente ou outra. */
  reset(seed: number = this.kernel.seed): void {
    this.attack.abort();
    this.sender.abort();
    const header = this.newHeader(seed);
    this.session = new Session(header, this.ports());
    this.file?.restart(header);
    this.applyStartOptions();
    this.scheduleWakeUp();
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    clearTimeout(this.wakeUp);
    this.attack.abort();
    this.sender.abort();
    await this.server.close();
    if (this.file?.isOpen()) {
      this.kernel.seal();
      this.file.close();
    }
  }

  private open(port: number): void {
    const host = WILDCARD_HOSTS.includes(this.options.host) ? '127.0.0.1' : this.options.host;
    this.url = `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
    this.file?.open(this.header());
    this.releaseInterruptedAttack();
    for (const deliveryId of this.deliveries.unanswered()) {
      this.kernel.apply('delivery.result', {
        delivery_id: deliveryId,
        status: null,
        response_body: null,
        error: null,
        duration_ms: null,
        interrupted: true,
      });
    }
    this.applyStartOptions();
    this.scheduleWakeUp();
  }

  /** O processo morreu no meio de um ataque: sem soltar, a sessão retomada reteria todo aviso para sempre. */
  private releaseInterruptedAttack(): void {
    if (this.deliveries.holding) {
      this.kernel.apply('delivery.hold', { on: false });
    }
  }

  private header(): JournalHeader {
    return Journal.headerFor(this.kernel.seed, this.kernel.time, this.kernel.mode);
  }

  private newHeader(seed: number): JournalHeader {
    return Journal.headerFor(seed, this.options.start ?? Date.now(), this.options.clock ?? 'auto');
  }

  private restoreSession(): Session {
    const saved = this.file?.saved;
    if (saved?.warning) {
      console.error(`[AVISO] ${saved.warning}`);
    }
    if (!saved?.header) {
      return new Session(this.newHeader(this.options.seed ?? randomInt(4_294_967_296)), this.ports());
    }

    this.refuseContradiction('--seed', this.options.seed, saved.header.seed);
    this.refuseContradiction('--start', this.options.start, saved.header.start);
    const session = new Session(saved.header, this.ports());
    const { diverged } = session.kernel.restore(saved.entries);
    if (diverged) {
      throw new Error(`O diário não se repete: o ponto de conferência ${diverged.checkpoint}, na linha ${diverged.line}, não bate.`);
    }
    return session;
  }

  private refuseContradiction(name: string, asked: number | null, saved: number): void {
    if (asked !== null && asked !== saved) {
      throw new UsageError(`${name} não bate com o diário, que foi gravado com outro valor. Tire a opção ou use outro arquivo.`);
    }
  }

  private applyStartOptions(): void {
    const { clock, profile, webhook } = this.options;
    if (clock && clock !== this.kernel.mode) {
      this.kernel.apply('clock.mode', { mode: clock });
    }
    const wanted = profile && DELIVERY_PROFILES[profile];
    if (wanted && JSON.stringify(wanted) !== JSON.stringify(this.deliveries.profile)) {
      this.kernel.apply('profile.set', { profile: wanted });
    }
    if (webhook && !this.deliveries.endpoints().some(({ url }) => url === webhook.href)) {
      this.kernel.apply('endpoint.create', { url: webhook.href, events: null });
    }
  }

  private ports(): KernelPorts {
    return {
      wall: () => Date.now(),
      journal: (line) => this.file?.append(line),
      outbox: (delivery) => this.sender.send(delivery, this.kernel.keys.webhook_secret, this.url),
      settled: () => this.scheduleWakeUp(),
    };
  }

  private record(result: DeliveryResult): void {
    try {
      this.kernel.apply('delivery.result', result);
    } catch (error) {
      console.error('[ERRO] Falha ao registrar a resposta de um aviso.', error);
    }
  }

  private scheduleWakeUp(): void {
    clearTimeout(this.wakeUp);
    const due = this.kernel.nextTimerAt();
    if (this.closed || due === null || this.kernel.mode === 'manual') {
      return;
    }
    const wait = Math.min(Math.max(0, due - this.kernel.now()), MAX_TIMEOUT_MS);
    this.wakeUp = setTimeout(() => this.fireDueTimers(), wait);
  }

  /** O setTimeout pode acordar um pouco antes; sem conferir, cada acordada entraria à toa no diário. */
  private fireDueTimers(): void {
    if ((this.kernel.nextTimerAt() ?? Infinity) > this.kernel.now()) {
      this.scheduleWakeUp();
      return;
    }
    try {
      this.kernel.apply('clock.tick', {});
    } catch (error) {
      console.error('[ERRO] Falha ao disparar o que vencia no relógio.', error);
    }
  }
}
