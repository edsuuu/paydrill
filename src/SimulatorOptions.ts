import { DELIVERY_PROFILES } from './contract.ts';
import type { ClockMode, ProfileName } from './contract.ts';
import { UsageError } from './UsageError.ts';

export interface StartOptions {
  port?: number | string;
  seed?: number | string;
  journal?: string;
  webhook?: string;
  profile?: string;
  clock?: string;
  start?: string;
  host?: string;
  allowHosts?: string[];
}

export interface PortRange {
  from: number;
  to: number;
}

const DEFAULT_PORT = 4490;
const MAX_SEED = 4_294_967_295;

export class SimulatorOptions {
  readonly ports: PortRange;
  readonly seed: number | null;
  readonly journal: string | null;
  readonly webhook: URL | null;
  readonly profile: ProfileName | null;
  readonly clock: ClockMode | null;
  readonly start: number | null;
  readonly host: string;
  readonly allowHosts: readonly string[];

  /**
   * `null` quer dizer "não foi pedido": só assim dá para saber, ao continuar um diário,
   * se a opção contradiz o que está gravado.
   *
   * @throws {UsageError}
   */
  constructor(input: StartOptions = {}) {
    this.ports = SimulatorOptions.parsePorts(input.port ?? DEFAULT_PORT);
    this.seed = input.seed === undefined ? null : SimulatorOptions.parseSeed(input.seed);
    this.journal = input.journal === undefined ? null : SimulatorOptions.filled('--journal', input.journal);
    this.webhook = input.webhook === undefined ? null : SimulatorOptions.parseWebhook(input.webhook);
    this.profile = input.profile === undefined ? null : SimulatorOptions.parseProfile(input.profile);
    this.clock = input.clock === undefined ? null : SimulatorOptions.parseClock(input.clock);
    this.start = input.start === undefined ? null : SimulatorOptions.parseStart(input.start);
    this.host = SimulatorOptions.filled('--host', input.host ?? '127.0.0.1').toLowerCase();
    this.allowHosts = (input.allowHosts ?? []).map((host) => SimulatorOptions.filled('--allow-host', host).toLowerCase());
  }

  private static parsePorts(value: number | string): PortRange {
    const [, first, last] = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(String(value)) ?? [];
    const from = Number(first);
    const to = Number(last ?? first);
    if (!first || from > to || to > 65_535) {
      throw new UsageError(`--port "${value}" inválida: use um número de 0 a 65535 ou uma faixa como 4490-4499.`);
    }
    return { from, to };
  }

  private static parseSeed(value: number | string): number {
    const seed = Number(value);
    if (!/^\d+$/.test(String(value)) || seed > MAX_SEED) {
      throw new UsageError(`--seed "${value}" inválida: use um número inteiro de 0 a ${MAX_SEED}.`);
    }
    return seed;
  }

  private static parseWebhook(value: string): URL {
    const url = URL.parse(value);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username !== '' || url.password !== '') {
      throw new UsageError('--webhook inválido: use um endereço http ou https, sem usuário nem senha.');
    }
    return url;
  }

  private static parseProfile(value: string): ProfileName {
    if (!Object.hasOwn(DELIVERY_PROFILES, value)) {
      throw new UsageError(`--profile "${value}" não existe: use ${Object.keys(DELIVERY_PROFILES).join(', ')}.`);
    }
    return value as ProfileName;
  }

  private static parseClock(value: string): ClockMode {
    if (value !== 'auto' && value !== 'manual') {
      throw new UsageError(`--clock "${value}" inválido: use auto ou manual.`);
    }
    return value;
  }

  private static parseStart(value: string): number {
    const start = Date.parse(value);
    if (Number.isNaN(start)) {
      throw new UsageError(`--start "${value}" inválido: use um horário ISO, como 2026-01-31T12:00:00Z.`);
    }
    return start;
  }

  private static filled(name: string, value: string): string {
    if (value.trim() === '') {
      throw new UsageError(`${name} precisa de um valor.`);
    }
    return value;
  }
}
