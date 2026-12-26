import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AttackOracle } from '../../src/attack/AttackOracle.ts';
import type { RoundFacts } from '../../src/attack/AttackOracle.ts';

class Round {
  static with(changes: Partial<RoundFacts>): RoundFacts {
    return {
      attack: 'aviso-duplicado',
      round: 3,
      reference: 'pedido-1',
      paid: 4990,
      refunded: 0,
      liveCharges: 1,
      refunds: 0,
      app: { credited: 4990, refunded: 0 },
      accepted: true,
      ...changes,
    };
  }

  /** @returns o tipo e a mensagem de cada achado, conferindo que a rodada não ficou inconclusiva. */
  static findings(changes: Partial<RoundFacts>): string[][] {
    const { findings, inconclusive } = AttackOracle.judge(Round.with(changes));
    assert.equal(inconclusive, null);
    return findings.map(({ kind, message }) => [kind, message]);
  }
}

test('creditou_a_mais', () => {
  assert.deepEqual(Round.findings({ app: { credited: 9980, refunded: 0 } }), [['creditou_a_mais', 'creditou 2 vezes']]);
  assert.deepEqual(Round.findings({ app: { credited: 5000, refunded: 0 } }), [
    ['creditou_a_mais', 'creditou R$ 50,00 por um pagamento de R$ 49,90'],
  ]);
  const [finding] = AttackOracle.judge(Round.with({ app: { credited: 9980, refunded: 0 } })).findings;
  assert.deepEqual([finding?.reference, finding?.round, finding?.expected, finding?.actual], ['pedido-1', 3, 4990, 9980]);
});

test('cobrou_a_mais', () => {
  assert.deepEqual(Round.findings({ attack: 'cobranca-dupla', app: null, liveCharges: 3 }), [['cobrou_a_mais', 'cobrou 3 vezes']]);
});

test('estornou_a_mais', () => {
  const twice = { attack: 'estorno-duplo', refunds: 2, refunded: 1000, app: { credited: 4990, refunded: 1000 } } as const;
  assert.deepEqual(Round.findings(twice), [['estornou_a_mais', 'estornou 2 vezes']]);
  assert.deepEqual(Round.findings({ ...twice, refunds: 1, refunded: 500 }), [
    ['estornou_a_mais', 'registrou R$ 10,00 de estorno; o certo é R$ 5,00'],
  ]);
});

test('saldo_errado', () => {
  const lostRefund = { attack: 'aviso-fora-de-ordem', refunded: 500, refunds: 1 } as const;
  assert.deepEqual(Round.findings(lostRefund), [['saldo_errado', 'ficou com saldo de R$ 49,90; o certo é R$ 44,90']]);
  const refused = AttackOracle.judge(Round.with({ ...lostRefund, accepted: false }));
  assert.equal(refused.findings.length, 0);
  assert.match(refused.inconclusive ?? '', /recusou um aviso/);
});

test('clean_round_has_no_finding', () => {
  assert.deepEqual(Round.findings({}), []);
  assert.deepEqual(Round.findings({ attack: 'cobranca-dupla', app: null }), []);
  assert.deepEqual(Round.findings({ refunded: 500, refunds: 1, app: { credited: 4990, refunded: 500 } }), []);
  assert.deepEqual(Round.findings({ refunded: 500, refunds: 1, app: { credited: 4490, refunded: 0 } }), []);
});

test('nothing_credited_is_inconclusive_not_finding', () => {
  for (const changes of [{ app: { credited: 0, refunded: 0 } }, { refunded: 500, app: { credited: 0, refunded: 500 } }, { app: null, attack: 'cobranca-dupla', liveCharges: 0 }] as const) {
    const { findings, inconclusive } = AttackOracle.judge(Round.with(changes));
    assert.deepEqual(findings, []);
    assert.ok(inconclusive);
  }
});

test('money_uses_integer_cents', () => {
  assert.deepEqual([5, 1990, 123456789, -500].map((cents) => AttackOracle.money(cents)), ['R$ 0,05', 'R$ 19,90', 'R$ 1.234.567,89', '-R$ 5,00']);
});
