import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bench, START } from '../support/Bench.ts';

test('each_decline_reason_matches_card_table', () => {
  const bench = new Bench();
  const outcomes = {
    tok_aprovado: ['paid', null],
    tok_recusado_saldo: ['declined', 'insufficient_funds'],
    tok_recusado_expirado: ['declined', 'expired_card'],
    tok_recusado_cvv: ['declined', 'invalid_cvv'],
    tok_recusado_bloqueado: ['declined', 'card_blocked'],
    tok_recusado_fraude: ['declined', 'suspected_fraud'],
    tok_analise_aprova: ['in_review', null],
    tok_analise_recusa: ['in_review', null],
    tok_contestacao: ['paid', null],
    tok_renovacao_recusada: ['paid', null],
  };
  for (const [token, expected] of Object.entries(outcomes)) {
    const charge = bench.card(token);
    assert.deepEqual([charge.status, charge.decline_reason], expected, token);
    assert.deepEqual([charge.card, charge.pix, charge.version], [{ token }, null, 1]);
    assert.deepEqual(bench.eventTypes().slice(-2), ['charge.created', `charge.${charge.status}`]);
  }
});

test('review_approves_after_10_minutes', () => {
  const bench = new Bench({ mode: 'manual' });
  const [approved, rejected] = [bench.card('tok_analise_aprova'), bench.card('tok_analise_recusa')];
  bench.advance('599s');
  assert.equal(bench.kernel.charges.get(approved.id).status, 'in_review');

  bench.advance('1s');
  const final = [approved, rejected].map(({ id }) => bench.kernel.charges.get(id));
  assert.deepEqual(final.map(({ status, decline_reason, version }) => [status, decline_reason, version]), [
    ['paid', null, 2],
    ['declined', 'review_rejected', 2],
  ]);
  assert.equal(Date.parse(final[0]?.updated_at ?? ''), START + 600_000);
});

test('review_can_be_decided_at_once_and_timer_does_not_decide_again', () => {
  const bench = new Bench();
  const [approved, rejected] = [bench.card('tok_analise_recusa'), bench.card('tok_analise_aprova')];
  bench.kernel.apply('charge.review', { charge_id: approved.id, approve: true });
  bench.kernel.apply('charge.review', { charge_id: rejected.id, approve: false });
  const events = bench.eventTypes().length;
  bench.advance('1h');

  assert.equal(bench.kernel.charges.get(approved.id).status, 'paid');
  assert.equal(bench.kernel.charges.get(rejected.id).decline_reason, 'review_rejected');
  assert.equal(bench.eventTypes().length, events);
});

test('pix_expires_and_refuses_late_payment', () => {
  const bench = new Bench();
  const charge = bench.pix('pedido', 60);
  bench.advance('1m');
  assert.equal(bench.kernel.charges.get(charge.id).status, 'expired');
  Bench.refuses(() => bench.kernel.apply('charge.pay', { charge_id: charge.id }), 409, 'invalid_state', 'expired');
});

test('invalid_transition_returns_409_with_current_status', () => {
  const bench = new Bench();
  const pending = bench.pix();
  const paid = bench.card('tok_aprovado');
  const reviewing = bench.card('tok_analise_aprova');
  const events = bench.eventTypes().length;

  Bench.refuses(() => bench.kernel.apply('charge.pay', { charge_id: reviewing.id }), 409, 'invalid_state', 'in_review');
  Bench.refuses(() => bench.kernel.apply('charge.review', { charge_id: pending.id, approve: true }), 409, 'invalid_state', 'pending');
  Bench.refuses(() => bench.kernel.apply('charge.cancel', { charge_id: paid.id }), 409, 'invalid_state', 'paid');
  Bench.refuses(() => bench.kernel.apply('charge.dispute', { charge_id: reviewing.id }), 409, 'invalid_state', 'in_review');
  Bench.refuses(() => bench.kernel.apply('charge.pay', { charge_id: 'ch_nada' }), 404, 'not_found');
  assert.equal(bench.eventTypes().length, events);

  assert.equal(bench.kernel.apply('charge.cancel', { charge_id: pending.id }).result.status, 'canceled');
  Bench.refuses(() => bench.kernel.apply('charge.pay', { charge_id: pending.id }), 409, 'invalid_state', 'canceled');
});
