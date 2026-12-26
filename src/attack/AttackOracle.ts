import type { AttackFinding, AttackFindingKind, AttackName } from '../contract.ts';

export interface AppAmounts {
  credited: number;
  refunded: number;
}

/** O que o simulador sabe da rodada (a verdade) e o que a sonda respondeu (a versão do app). */
export interface RoundFacts {
  attack: AttackName;
  round: number;
  reference: string;
  paid: number;
  refunded: number;
  liveCharges: number;
  refunds: number;
  /** `null` em `cobranca-dupla`, que só conta cobranças. */
  app: AppAmounts | null;
  /** O app respondeu 2xx a todos os avisos, contando o reenvio. */
  accepted: boolean;
}

export interface Judgement {
  findings: AttackFinding[];
  inconclusive: string | null;
}

type Truth = Pick<RoundFacts, 'paid' | 'refunded'>;

export class AttackOracle {
  static judge(facts: RoundFacts): Judgement {
    const { app, liveCharges, refunds, paid, refunded } = facts;
    if (app === null) {
      return AttackOracle.judgeCharges(facts, liveCharges);
    }

    const findings: AttackFinding[] = [];
    if (app.credited > paid) {
      findings.push(AttackOracle.finding(facts, 'creditou_a_mais', paid, app.credited, AttackOracle.creditMessage(app.credited, paid)));
    }
    if (facts.attack === 'estorno-duplo' && refunds > 1) {
      findings.push(AttackOracle.finding(facts, 'estornou_a_mais', 1, refunds, `estornou ${refunds} vezes`));
    } else if (app.refunded > refunded) {
      const message = `registrou ${AttackOracle.money(app.refunded)} de estorno; o certo é ${AttackOracle.money(refunded)}`;
      findings.push(AttackOracle.finding(facts, 'estornou_a_mais', refunded, app.refunded, message));
    }
    if (findings.length > 0 || AttackOracle.agrees(facts, app)) {
      return { findings, inconclusive: null };
    }

    if (app.credited === 0) {
      return AttackOracle.inconclusive('o app não processou o aviso de pagamento');
    }
    if (!facts.accepted) {
      return AttackOracle.inconclusive('o app recusou um aviso duas vezes, então o saldo dele ainda não vale');
    }
    const expected = paid - refunded;
    const actual = app.credited - app.refunded;
    const message = `ficou com saldo de ${AttackOracle.money(actual)}; o certo é ${AttackOracle.money(expected)}`;
    return { findings: [AttackOracle.finding(facts, 'saldo_errado', expected, actual, message)], inconclusive: null };
  }

  static agrees({ paid, refunded }: Truth, app: AppAmounts): boolean {
    return app.credited > 0 && app.credited - app.refunded === paid - refunded;
  }

  static exceeds({ paid, refunded }: Truth, app: AppAmounts): boolean {
    return app.credited > paid || app.refunded > refunded;
  }

  static money(cents: number): string {
    const digits = String(Math.abs(cents)).padStart(3, '0');
    const whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, '.');
    return `${cents < 0 ? '-' : ''}R$ ${whole},${digits.slice(-2)}`;
  }

  private static judgeCharges(facts: RoundFacts, liveCharges: number): Judgement {
    if (liveCharges === 0) {
      return AttackOracle.inconclusive('nenhuma cobrança viva apareceu no simulador');
    }
    const findings = liveCharges > 1 ? [AttackOracle.finding(facts, 'cobrou_a_mais', 1, liveCharges, `cobrou ${liveCharges} vezes`)] : [];
    return { findings, inconclusive: null };
  }

  private static creditMessage(credited: number, paid: number): string {
    return credited % paid === 0
      ? `creditou ${credited / paid} vezes`
      : `creditou ${AttackOracle.money(credited)} por um pagamento de ${AttackOracle.money(paid)}`;
  }

  private static finding({ reference, round }: RoundFacts, kind: AttackFindingKind, expected: number, actual: number, message: string): AttackFinding {
    return { kind, reference, round, expected, actual, message };
  }

  private static inconclusive(reason: string): Judgement {
    return { findings: [], inconclusive: reason };
  }
}
