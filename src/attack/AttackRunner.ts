import type { AttackReport, KernelModule } from '../contract.ts';
import type { Kernel } from '../core/Kernel.ts';
import { Refusal } from '../core/Refusal.ts';
import type { LocalTarget } from '../delivery/LocalTarget.ts';
import { AppClient } from './AppClient.ts';
import { Attack } from './Attack.ts';
import type { AttackConfig } from './AttackConfig.ts';
import { AttackPlan } from './AttackPlan.ts';
import { AttackStage } from './AttackStage.ts';

/** Guarda os relatórios da sessão e roda um ataque por vez. */
export class AttackRunner implements KernelModule {
  readonly commands: KernelModule['commands'] = {
    'attack.start': ({ attacks, rounds }) => AttackPlan.draw(this.kernel.attackRandom, attacks, rounds),
    'attack.note': (line) => this.kernel.print({ kind: 'attack', attack: line }),
  };
  private readonly kernel: Kernel;
  private readonly reports = new Map<string, AttackReport>();
  private readonly aborter = new AbortController();
  private running = false;

  constructor(kernel: Kernel) {
    this.kernel = kernel;
  }

  /**
   * Começa e devolve o relatório, que vai sendo preenchido. Quem chama já conferiu que o alvo é local.
   *
   * @throws {Refusal}
   */
  start(config: AttackConfig, target: LocalTarget): AttackReport {
    if (this.running) {
      throw new Refusal(409, 'attack_running', 'Já há um ataque rodando. Espere o veredito dele.');
    }
    const { signal } = this.aborter;
    const app = new AppClient({ config, target, secret: this.kernel.keys.webhook_secret, signal });
    const stage = new AttackStage(this.kernel, app, config.settings, signal);
    const attacks = config.settings.attacks.filter((attack) => config.missing(attack) === null);
    const schedule = stage.apply('attack.start', { attacks, rounds: config.settings.rounds });
    const attack = new Attack(stage, config, schedule, this.kernel.seed);
    this.reports.set(attack.report.id, attack.report);
    this.running = true;
    void this.watch(attack);
    return attack.report;
  }

  /** @throws {Refusal} */
  report(id: string): AttackReport {
    const report = this.reports.get(id);
    if (!report) {
      throw Refusal.notFound('Ataque não encontrado nesta sessão.');
    }
    return report;
  }

  /** Para reset e encerramento: o ataque não toca mais no núcleo nem no app. */
  abort(): void {
    this.aborter.abort();
  }

  private async watch(attack: Attack): Promise<void> {
    try {
      await attack.run();
    } catch (error) {
      if (!this.aborter.signal.aborted) {
        console.error('[ERRO] O ataque parou no meio.', error);
      }
      Object.assign(attack.report, { state: 'finished', exit_code: 2, verdict: 'Inconclusivo: o ataque parou no meio.' });
    } finally {
      this.running = false;
    }
  }
}
