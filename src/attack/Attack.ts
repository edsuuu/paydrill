import type { AttackFinding, AttackLine, AttackName, AttackReport, AttackResult, AttackRound, AttackSchedule, Charge, SimEvent } from '../contract.ts';
import { Refusal } from '../core/Refusal.ts';
import { AppClient } from './AppClient.ts';
import type { AttackConfig } from './AttackConfig.ts';
import { AttackOracle } from './AttackOracle.ts';
import type { AppAmounts, Judgement } from './AttackOracle.ts';
import { AttackPlan } from './AttackPlan.ts';
import { AttackStage } from './AttackStage.ts';
import { Inconclusive } from './Inconclusive.ts';
import { Preflight } from './Preflight.ts';

interface RoundRecord {
  round: AttackRound;
  references: string[];
  accepted: boolean;
  /** Por que a rodada não pode dar "nenhuma duplicidade", mesmo que a leitura final bata. */
  doubt: string | null;
}

/** Uma execução: conferência, rodadas, leitura final e veredito. */
export class Attack {
  readonly report: AttackReport;
  private readonly stage: AttackStage;
  private readonly schedule: AttackSchedule;
  private readonly records: RoundRecord[] = [];
  private readonly moves: Record<AttackName, (record: RoundRecord) => Promise<AppAmounts | null>> = {
    'aviso-duplicado': (record) => this.duplicateNotice(record),
    'aviso-fora-de-ordem': (record) => this.reorderNotices(record),
    'cobranca-dupla': (record) => this.doubleCheckout(record),
    'estorno-duplo': (record) => this.doubleRefund(record),
  };

  constructor(stage: AttackStage, config: AttackConfig, schedule: AttackSchedule, seed: number) {
    this.stage = stage;
    this.schedule = schedule;
    this.report = {
      id: schedule.attack_id,
      simulation: true,
      state: 'running',
      exit_code: null,
      verdict: null,
      seed,
      preflight: [],
      results: config.settings.attacks.map((attack) => {
        const reason = config.missing(attack);
        return { attack, state: reason === null ? 'ran' : 'not_configured', reason, rounds: 0, findings: [], inconclusive: [] };
      }),
      measured_parallelism: null,
      credit_ms: null,
      repeat: `Para repetir: volte o banco do app ao início, suba o simulador com --seed ${seed} e rode o mesmo paydrill attack.`,
    };
  }

  /** Durante o ataque toda entrega fica retida, e no fim o que sobrou sai em série. */
  async run(): Promise<void> {
    const unfollow = this.stage.follow();
    this.stage.apply('delivery.hold', { on: true });
    try {
      if (this.schedule.rounds.length > 0 && (await this.passesPreflight())) {
        await this.playRounds();
        await this.readAgain();
      }
      this.conclude();
    } finally {
      unfollow();
      this.stage.letGo();
    }
  }

  private async passesPreflight(): Promise<boolean> {
    const preflight = new Preflight(this.stage, this.schedule.preflight_run);
    for (const [step, check] of preflight.steps()) {
      const { message, ok } = await check().then(
        (text) => ({ message: text, ok: true }),
        (error: unknown) => ({ message: Attack.reasonFor(error), ok: false }),
      );
      Object.assign(this.report, preflight.measures);
      this.report.preflight.push({ step, ok, message });
      this.note('conferencia', null, `${step}: ${message}`);
      if (!ok) {
        return false;
      }
    }
    return true;
  }

  private async playRounds(): Promise<void> {
    for (const round of this.schedule.rounds) {
      const record: RoundRecord = { round, references: [], accepted: true, doubt: null };
      this.records.push(record);
      const judgement = await this.moves[round.attack](record).then(
        (app) => this.judge(record, app),
        (error: unknown): Judgement => {
          record.doubt = Attack.reasonFor(error);
          return { findings: [], inconclusive: record.doubt };
        },
      );
      const result = this.result(round.attack);
      result.rounds += 1;
      this.write(result, round.round, judgement);
      this.note(round.attack, round.round, judgement.findings[0]?.message ?? judgement.inconclusive ?? 'nada em dobro');
    }
  }

  /** O veredito sai daqui: o crédito em dobro que caiu depois da rodada só aparece nesta leitura. */
  private async readAgain(): Promise<void> {
    await this.stage.sleep(this.stage.settings.settle_ms);
    for (const result of this.report.results) {
      result.findings = [];
      result.inconclusive = [];
    }
    for (const record of this.records) {
      const { attack, round, run } = record.round;
      const [reference] = record.references;
      let app: AppAmounts | null = null;
      if (attack !== 'cobranca-dupla' && reference !== undefined) {
        try {
          app = await this.stage.app.amounts(run, reference);
        } catch (error) {
          record.doubt = Attack.reasonFor(error);
        }
      }
      const isReadable = attack === 'cobranca-dupla' ? record.references.length > 0 : app !== null;
      this.write(this.result(attack), round, isReadable ? this.judge(record, app) : { findings: [], inconclusive: record.doubt });
    }
  }

  private judge(record: RoundRecord, app: AppAmounts | null): Judgement {
    const { attack, round } = record.round;
    const { findings, inconclusive } = AttackOracle.judge({
      attack,
      round,
      reference: record.references.join(', '),
      ...this.stage.ledger(record.references),
      app,
      accepted: record.accepted,
    });
    return { findings, inconclusive: findings.length > 0 ? null : (inconclusive ?? record.doubt) };
  }

  private async duplicateNotice(record: RoundRecord): Promise<AppAmounts> {
    const { id } = await this.buyAndPay(record);
    const events = this.stage.events(id);
    await this.deliver(record, Attack.without(events, 'charge.paid'), Attack.only(events, 'charge.paid'), this.stage.settings.parallel);
    return this.readAmounts(record);
  }

  /** O estorno chega antes do pagamento que ele estorna. */
  private async reorderNotices(record: RoundRecord): Promise<AppAmounts> {
    const { id, amount } = await this.buyAndPay(record);
    this.stage.apply('refund.create', { charge_id: id, amount: AttackPlan.partial(record.round, amount) });
    const events = this.stage.events(id);
    await this.deliver(record, Attack.without(events, 'charge.paid'), Attack.only(events, 'charge.paid'));
    return this.readAmounts(record);
  }

  private async doubleCheckout(record: RoundRecord): Promise<null> {
    const { app, settings } = this.stage;
    const { run } = record.round;
    const replies = await Promise.all(Array.from({ length: settings.parallel }, () => app.checkout({ run })));
    const accepted = replies.filter((reply) => AppClient.accepted(reply));
    record.references = [...new Set((accepted.length > 0 ? accepted : replies.slice(0, 1)).map((reply) => AttackStage.reference(reply)))];
    const { arrived } = await this.stage.settle(
      () => this.stage.ledger(record.references).liveCharges,
      (charges) => charges > 0,
    );
    record.doubt = arrived ? null : 'nenhuma cobrança do checkout chegou ao simulador';
    await this.deliver(record, record.references.flatMap((reference) => this.stage.charges(reference)).flatMap(({ id }) => this.stage.events(id)));
    return null;
  }

  private async doubleRefund(record: RoundRecord): Promise<AppAmounts> {
    const { app, settings } = this.stage;
    const { run } = record.round;
    const charge = await this.buyAndPay(record);
    const [reference = ''] = record.references;
    await this.deliver(record, this.stage.events(charge.id));
    const credit = await this.stage.settleAmounts(run, reference, 0);
    if (!credit.arrived) {
      throw new Inconclusive(`o app não processou o aviso de pagamento em ${settings.wait_ms} ms`);
    }

    const known = new Set(this.stage.events(charge.id).map(({ id }) => id));
    const partial = AttackPlan.partial(record.round, charge.amount);
    const replies = await Promise.all(Array.from({ length: settings.parallel }, () => app.refund({ run, reference, partial })));
    const refunds = await this.stage.settle(
      () => this.stage.refunds(charge).length,
      (count) => count > 0,
    );
    if (refunds.value === 0) {
      const statuses = [...new Set(replies.map(({ status }) => status ?? 'sem resposta'))].join(', ');
      throw new Inconclusive(`nenhum estorno chegou ao simulador (respostas do app: ${statuses})`);
    }
    await this.deliver(
      record,
      this.stage.events(charge.id).filter(({ id }) => !known.has(id)),
    );
    return this.readAmounts(record);
  }

  private async buyAndPay(record: RoundRecord): Promise<Charge> {
    const { reference, charges } = await this.stage.buy(record.round.run);
    record.references = [reference];
    const [charge, ...others] = charges;
    if (!charge || others.length > 0) {
      throw new Inconclusive(`um checkout só criou ${charges.length} cobranças neste simulador; esperava 1`);
    }
    if (charge.amount < 2) {
      throw new Inconclusive('o pedido precisa valer mais que 1 centavo');
    }
    this.stage.pay(charge);
    return charge;
  }

  /** Solta `events` em série, depois `burst` em cópias, e só então reenvia uma vez o que o app recusou. */
  private async deliver(record: RoundRecord, events: SimEvent[], burst: SimEvent[] = [], copies = 1): Promise<void> {
    const answers = [...(await this.stage.release(events)), ...(await this.stage.release(burst, copies))];
    const refused = await this.stage.resendRefused(answers, [...events, ...burst]);
    record.accepted &&= refused.length === 0;
  }

  private async readAmounts(record: RoundRecord): Promise<AppAmounts> {
    const { value, arrived } = await this.stage.settleAmounts(record.round.run, record.references[0] ?? '');
    record.doubt = arrived ? null : `o app não chegou ao valor certo em ${this.stage.settings.wait_ms} ms (wait_ms)`;
    return value;
  }

  private conclude(): void {
    const ran = this.report.results.filter(({ state }) => state === 'ran');
    const skipped = this.report.results.filter(({ state }) => state === 'not_configured').map(({ attack }) => attack);
    const failedStep = this.report.preflight.find(({ ok }) => !ok);
    const found = ran.flatMap(({ attack, findings }) => findings.map((finding) => ({ attack, ...finding })));
    const doubts = ran.flatMap(({ inconclusive }) => inconclusive);
    const rounds = ran[0]?.rounds ?? 0;
    const note = skipped.length > 0 ? ` Não configurado: ${skipped.join(', ')}.` : '';

    if (ran.length === 0) {
      return this.finish(2, `Inconclusivo: nenhum ataque configurado.${note}`);
    }
    if (failedStep) {
      return this.finish(2, `Inconclusivo: ${failedStep.message}.`);
    }
    if (found[0]) {
      return this.finish(1, `${Attack.sentence(found[0])} Achados: ${found.length}.${note}`);
    }
    if (doubts[0]) {
      return this.finish(2, `Inconclusivo: ${doubts.length} de ${this.records.length} rodadas não assentaram. A primeira: ${doubts[0].reason}.${note}`);
    }
    return this.finish(0, `Nenhuma duplicidade em ${rounds} ${rounds === 1 ? 'rodada' : 'rodadas'} de cada ataque.${note}`);
  }

  private finish(code: 0 | 1 | 2, verdict: string): void {
    this.note('conferencia', null, `veredito: ${verdict}`);
    Object.assign(this.report, { state: 'finished', exit_code: code, verdict });
  }

  private result(attack: AttackName): AttackResult {
    return this.report.results.find((result) => result.attack === attack) as AttackResult;
  }

  private write(result: AttackResult, round: number, { findings, inconclusive }: Judgement): void {
    result.findings.push(...findings);
    if (inconclusive !== null) {
      result.inconclusive.push({ round, reason: inconclusive });
    }
  }

  private note(attack: AttackLine['attack'], round: number | null, message: string): void {
    this.stage.apply('attack.note', { attack_id: this.report.id, attack, round, message });
  }

  private static sentence({ attack, message, reference, round }: AttackFinding & { attack: AttackName }): string {
    return `O app ${message} no pedido ${reference} (${attack}, rodada ${round}).`;
  }

  private static only(events: SimEvent[], type: SimEvent['type']): SimEvent[] {
    return events.filter((event) => event.type === type);
  }

  private static without(events: SimEvent[], type: SimEvent['type']): SimEvent[] {
    return events.filter((event) => event.type !== type);
  }

  /** @throws {Error} o que não é falta de medida nem recusa do simulador continua subindo. */
  private static reasonFor(error: unknown): string {
    if (error instanceof Inconclusive || error instanceof Refusal) {
      return error.message.replace(/\.$/, '');
    }
    throw error;
  }
}
