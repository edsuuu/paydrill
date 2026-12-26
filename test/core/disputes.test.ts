import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Charge, Dispute } from '../../src/contract.ts';
import { Bench } from '../support/Bench.ts';

const open = (bench: Bench, charge: Charge): Dispute => bench.kernel.apply('charge.dispute', { charge_id: charge.id }).result;

test('opens_after_7_days', () => {
  const bench = new Bench({ mode: 'manual' });
  const charge = bench.card('tok_contestacao');
  bench.advance('167h');
  assert.equal(bench.kernel.charges.get(charge.id).status, 'paid');
  bench.advance('1h');
  assert.equal(bench.kernel.charges.get(charge.id).status, 'disputed');

  const [dispute, ...rest] = bench.kernel.disputes.list(charge.id);
  assert.deepEqual([dispute?.status, dispute?.amount, rest.length], ['open', 1990, 0]);
  assert.equal(bench.eventTypes().at(-1), 'dispute.opened');
});

test('does_not_open_when_already_disputed_or_refunded', () => {
  const bench = new Bench();
  const [disputed, refunded] = [bench.card('tok_contestacao'), bench.card('tok_contestacao')];
  bench.kernel.apply('dispute.resolve', { dispute_id: open(bench, disputed).id, outcome: 'won' });
  bench.kernel.apply('refund.create', { charge_id: refunded.id });
  bench.advance('8d');
  assert.equal(bench.kernel.disputes.list().length, 1);
  assert.equal(bench.kernel.charges.get(refunded.id).status, 'refunded');
});

test('won_restores_previous_status', () => {
  const bench = new Bench();
  const [whole, partial] = [bench.card('tok_aprovado'), bench.card('tok_aprovado')];
  bench.kernel.apply('refund.create', { charge_id: partial.id, amount: 990 });

  for (const [charge, previous, amount] of [[whole, 'paid', 1990], [partial, 'partially_refunded', 1000]] as const) {
    const dispute = open(bench, charge);
    assert.equal(dispute.amount, amount);
    const { result: won } = bench.kernel.apply('dispute.resolve', { dispute_id: dispute.id, outcome: 'won' });
    assert.deepEqual([won.status, won.version], ['won', 2]);
    assert.equal(bench.kernel.charges.get(charge.id).status, previous);
    Bench.refuses(() => bench.kernel.apply('dispute.resolve', { dispute_id: dispute.id, outcome: 'lost' }), 409, 'invalid_state', 'won');
  }
});

test('lost_becomes_charged_back', () => {
  const bench = new Bench();
  const charge = bench.card('tok_aprovado');
  bench.kernel.apply('dispute.resolve', { dispute_id: open(bench, charge).id, outcome: 'lost' });
  assert.equal(bench.kernel.charges.get(charge.id).status, 'charged_back');
  assert.deepEqual(bench.eventTypes().slice(-2), ['dispute.opened', 'dispute.lost']);
  Bench.refuses(() => open(bench, charge), 409, 'invalid_state', 'charged_back');
});

test('pix_cannot_be_disputed', () => {
  const bench = new Bench();
  const charge = bench.pix();
  bench.kernel.apply('charge.pay', { charge_id: charge.id });
  Bench.refuses(() => open(bench, charge), 400, 'invalid_request');
});
