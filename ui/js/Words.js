const EVENTS = {
  'charge.created': ['cobrança criada', 'criado'],
  'charge.paid': ['pago', 'pago'],
  'charge.declined': ['recusado', 'recusado'],
  'charge.in_review': ['em análise', 'análise'],
  'charge.expired': ['venceu', 'venceu'],
  'charge.canceled': ['cobrança cancelada', 'cancelado'],
  'charge.refunded': ['cobrança estornada', 'estornado'],
  'refund.succeeded': ['estorno feito', 'estorno'],
  'dispute.opened': ['contestação aberta', 'contestado'],
  'dispute.won': ['contestação ganha', 'ganha'],
  'dispute.lost': ['contestação perdida', 'perdida'],
  'subscription.created': ['assinatura criada', 'assinatura'],
  'subscription.renewed': ['assinatura renovada', 'renovada'],
  'subscription.past_due': ['assinatura atrasada', 'atrasada'],
  'subscription.canceled': ['assinatura cancelada', 'encerrada'],
};
const STATUSES = {
  pending: 'esperando pagamento',
  paid: 'pago',
  declined: 'recusado',
  in_review: 'em análise',
  expired: 'vencido',
  canceled: 'cancelado',
  partially_refunded: 'estornado em parte',
  refunded: 'estornado',
  disputed: 'contestado',
  charged_back: 'perdido na contestação',
};
const DECLINES = {
  insufficient_funds: 'saldo insuficiente',
  expired_card: 'cartão vencido',
  invalid_cvv: 'código de segurança errado',
  card_blocked: 'cartão bloqueado',
  suspected_fraud: 'suspeita de fraude',
  review_rejected: 'recusado na análise',
};
const UNITS = [
  [86_400_000, 'd'],
  [3_600_000, 'h'],
  [60_000, 'min'],
  [1_000, 's'],
];

export class Words {
  static event(type) {
    return EVENTS[type]?.[0] ?? type;
  }

  static shortEvent(type) {
    return EVENTS[type]?.[1] ?? type;
  }

  /** No estorno, o valor da linha é o que já foi devolvido, não o da cobrança inteira. */
  static amount(type, object) {
    return type === 'charge.refunded' ? object.amount_refunded : object.amount;
  }

  static status(status) {
    return STATUSES[status] ?? status;
  }

  static decline(reason) {
    return DECLINES[reason] ?? reason;
  }

  static money(cents) {
    return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');
  }

  static cents(text) {
    const plain = text.trim().replace(/^R\$\s*/, '');
    const number = plain.includes(',') ? plain.replaceAll('.', '').replace(',', '.') : plain;
    const [, whole, fraction = ''] = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(number) ?? [];
    return whole === undefined ? null : Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  }

  static time(iso) {
    return new Date(iso).toLocaleTimeString('pt-BR');
  }

  static moment(iso) {
    return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).replace(',', '');
  }

  static duration(milliseconds) {
    const [size, unit] = UNITS.find(([limit]) => milliseconds >= limit) ?? [1, 'ms'];
    return `${Math.round(milliseconds / size)} ${unit}`;
  }
}
