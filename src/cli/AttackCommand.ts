import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { AttackConfig } from '../attack/AttackConfig.ts';
import { ApiError } from '../client/ApiError.ts';
import { Transport } from '../client/Transport.ts';
import type { AttackReport, AttackResult } from '../contract.ts';
import { Refusal } from '../core/Refusal.ts';
import { UsageError } from '../UsageError.ts';

const DEFAULT_SIMULATOR = 'http://127.0.0.1:4490';
const POLL_MS = 250;
const INCONCLUSIVE = 2;
const NUMBERS = { rounds: 'rounds', parallel: 'parallel', settle: 'settle_ms', wait: 'wait_ms' } as const;

export class AttackCommand {
  /**
   * O código 1 é só para achado: qualquer outra falha sai com 64 (nada foi atacado) ou 2 (não deu para medir).
   *
   * @throws {UsageError}
   */
  async run(args: string[]): Promise<number> {
    const { values } = parseArgs({
      args,
      options: {
        config: { type: 'string' },
        sim: { type: 'string', default: DEFAULT_SIMULATOR },
        rounds: { type: 'string' },
        parallel: { type: 'string' },
        settle: { type: 'string' },
        wait: { type: 'string' },
        only: { type: 'string', multiple: true },
        json: { type: 'boolean', default: false },
      },
    });
    const config = await this.read(values.config);
    for (const [option, field] of Object.entries(NUMBERS)) {
      const text = values[option as keyof typeof NUMBERS];
      if (text !== undefined) {
        config[field] = AttackCommand.number(option, text);
      }
    }
    if (values.only) {
      config.attacks = values.only;
    }

    const names = AttackConfig.envNames(config);
    const env = Object.fromEntries(names.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])));
    this.check(config, env);
    const simulator = new Transport(values.sim, process.env.PAYDRILL_API_KEY);
    const started = await this.start(simulator, { config, env });
    if (typeof started === 'number') {
      return started;
    }
    return this.follow(simulator, started, values.json);
  }

  private async read(path: string | undefined): Promise<Record<string, unknown>> {
    if (path === undefined) {
      throw new UsageError('Diga o que atacar com --config arquivo. Há um exemplo em examples/loja-ts/paydrill.attack.json.');
    }
    const text = await readFile(path, 'utf8').catch(() => {
      throw new UsageError(`Não consegui ler ${path}.`);
    });
    try {
      const value: unknown = JSON.parse(text);
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }
    throw new UsageError(`${path} não é um objeto JSON válido.`);
  }

  private check(config: unknown, env: Record<string, string>): void {
    try {
      new AttackConfig(config, env);
    } catch (error) {
      throw error instanceof Refusal ? new UsageError(error.message) : error;
    }
  }

  private async start(simulator: Transport, body: object): Promise<AttackReport | number> {
    try {
      return await simulator.write<AttackReport>('POST', '/_sim/attack', body);
    } catch (error) {
      if (!(error instanceof ApiError)) {
        throw error;
      }
      if (error.code === 'attack_running') {
        console.error(error.message);
        return INCONCLUSIVE;
      }
      throw new UsageError(error.message);
    }
  }

  private async follow(simulator: Transport, started: AttackReport, asJson: boolean): Promise<number> {
    let report = started;
    let shown = 0;
    try {
      while (report.state === 'running') {
        await sleep(POLL_MS);
        report = await simulator.get<AttackReport>(`/_sim/attack/${report.id}`);
        if (!asJson) {
          for (const { step, ok, message } of report.preflight.slice(shown)) {
            console.log(`${ok ? 'ok    ' : 'falhou'} ${step}: ${message}`);
          }
          shown = report.preflight.length;
        }
      }
    } catch (error) {
      console.error(error instanceof ApiError ? `Inconclusivo: ${error.message}` : error);
      return INCONCLUSIVE;
    }
    console.log(asJson ? JSON.stringify(report, null, 2) : AttackCommand.text(report));
    return report.exit_code ?? INCONCLUSIVE;
  }

  private static text(report: AttackReport): string {
    const results = report.preflight.every(({ ok }) => ok) ? report.results.flatMap((result) => AttackCommand.resultLines(result)) : [];
    const measured =
      report.credit_ms === null || report.measured_parallelism === null
        ? []
        : [`Medido: crédito em ${report.credit_ms} ms, paralelismo de ${report.measured_parallelism}.`];
    return ['', ...results, '', report.verdict, ...measured, report.repeat].join('\n');
  }

  private static resultLines({ attack, state, reason, rounds, findings, inconclusive }: AttackResult): string[] {
    if (state === 'not_configured') {
      return [`${attack}: não configurado. ${reason}`];
    }
    const [doubt] = inconclusive;
    return [
      `${attack}: ${rounds} rodadas, achados: ${findings.length}, sem conclusão: ${inconclusive.length}`,
      ...findings.map(({ message, reference, round }) => `  rodada ${round}, ${reference}: ${message}`),
      ...(doubt ? [`  rodada ${doubt.round} sem conclusão: ${doubt.reason}`] : []),
    ];
  }

  private static number(option: string, text: string): number {
    if (!/^\d{1,6}$/.test(text)) {
      throw new UsageError(`--${option} "${text}" inválido: use um número inteiro.`);
    }
    return Number(text);
  }
}
