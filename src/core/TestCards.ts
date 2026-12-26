import type { DeclineReason, TestCard } from '../contract.ts';

export const DISPUTED_CARD = 'tok_contestacao';
export const RENEWAL_DECLINED_CARD = 'tok_renovacao_recusada';

export class TestCards {
  static readonly all: readonly TestCard[] = [
    TestCards.card(1, 'tok_aprovado', 'paid', null, 'Aprovado na hora'),
    TestCards.card(2, 'tok_recusado_saldo', 'declined', 'insufficient_funds', 'Recusado por falta de saldo'),
    TestCards.card(3, 'tok_recusado_expirado', 'declined', 'expired_card', 'Recusado por cartão vencido'),
    TestCards.card(4, 'tok_recusado_cvv', 'declined', 'invalid_cvv', 'Recusado por código de segurança errado'),
    TestCards.card(5, 'tok_recusado_bloqueado', 'declined', 'card_blocked', 'Recusado por cartão bloqueado'),
    TestCards.card(6, 'tok_recusado_fraude', 'declined', 'suspected_fraud', 'Recusado por suspeita de fraude'),
    TestCards.card(7, 'tok_analise_aprova', 'in_review', null, 'Fica em análise e é aprovado em 10 minutos'),
    TestCards.card(8, 'tok_analise_recusa', 'in_review', 'review_rejected', 'Fica em análise e é recusado em 10 minutos'),
    TestCards.card(9, DISPUTED_CARD, 'paid', null, 'Aprovado e contestado 7 dias depois'),
    TestCards.card(10, RENEWAL_DECLINED_CARD, 'paid', null, 'Aprova a primeira cobrança da assinatura e recusa as renovações'),
  ];

  static byToken(token: string): TestCard | undefined {
    return TestCards.all.find((card) => card.token === token);
  }

  static byNumber(number: string): TestCard | undefined {
    return TestCards.all.find((card) => card.number === number);
  }

  private static card(
    code: number,
    token: string,
    outcome: TestCard['outcome'],
    declineReason: DeclineReason | null,
    description: string,
  ): TestCard {
    const payload = String(code).padStart(15, '0');
    return { token, number: payload + TestCards.luhnDigit(payload), outcome, decline_reason: declineReason, description };
  }

  private static luhnDigit(payload: string): number {
    let sum = 0;
    for (const [index, character] of [...payload].reverse().entries()) {
      const digit = Number(character) * (index % 2 === 0 ? 2 : 1);
      sum += digit > 9 ? digit - 9 : digit;
    }
    return (10 - (sum % 10)) % 10;
  }
}
