import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Charge, Refund } from '../../src/contract.ts';
import { Input } from '../../src/http/Input.ts';
import { Bench } from '../support/Bench.ts';

const refund = (bench: Bench, charge: Charge, amount?: number): Refund =>
  bench.kernel.apply('refund.create', { charge_id: charge.id, ...(amount !== undefined && { amount }) }).result;

test('partial_then_total', () => {
  const bench = new Bench();
  const charge = bench.card('tok_aprovado', 1990);
  const states = () => {
    const { status, amount_refunded, version } = bench.kernel.charges.get(charge.id);
    return [status, amount_refunded, version];
  };

  assert.equal(refund(bench, charge, 500).amount, 500);
  assert.deepEqual(states(), ['partially_refunded', 500, 2]);
  refund(bench, charge, 90);
  assert.deepEqual(states(), ['partially_refunded', 590, 3]);
  assert.equal(refund(bench, charge).amount, 1400);
  assert.deepEqual(states(), ['refunded', 1990, 4]);

  assert.deepEqual(bench.eventTypes().slice(2), Array(3).fill(['refund.succeeded', 'charge.refunded']).flat());
  assert.deepEqual(bench.kernel.refunds.list(charge.id).map(({ amount }) => amount), [500, 90, 1400]);
  Bench.refuses(() => refund(bench, charge, 1), 409, 'invalid_state', 'refunded');
});

test('exceeding_balance_is_422', () => {
  const bench = new Bench();
  const charge = bench.card('tok_aprovado', 1000);
  Bench.refuses(() => refund(bench, charge, 1001), 422, 'refund_exceeds_balance');
  refund(bench, charge, 600);
  Bench.refuses(() => refund(bench, charge, 401), 422, 'refund_exceeds_balance');
  assert.equal(bench.kernel.charges.get(charge.id).amount_refunded, 600);
  assert.equal(bench.kernel.refunds.list(charge.id).length, 1);
});

test('unpaid_charge_cannot_be_refunded', () => {
  const bench = new Bench();
  Bench.refuses(() => refund(bench, bench.pix()), 409, 'invalid_state', 'pending');
  Bench.refuses(() => refund(bench, bench.card('tok_recusado_saldo')), 409, 'invalid_state', 'declined');
  Bench.refuses(() => refund(bench, bench.card('tok_analise_aprova')), 409, 'invalid_state', 'in_review');
});

test('refund_blocked_while_disputed', () => {
  const bench = new Bench();
  const charge = bench.card('tok_aprovado');
  const { result: dispute } = bench.kernel.apply('charge.dispute', { charge_id: charge.id });
  Bench.refuses(() => refund(bench, charge, 100), 409, 'invalid_state', 'disputed');

  bench.kernel.apply('dispute.resolve', { dispute_id: dispute.id, outcome: 'won' });
  assert.equal(refund(bench, charge, 100).amount, 100);
});

test('amount_is_integer_cents', () => {
  for (const amount of [0, -1, 10.5, '10', NaN, 10_000_000_000]) {
    Bench.refuses(() => new Input({ amount }).amount(), 400, 'invalid_request');
  }
  assert.equal(new Input({ amount: 9_999_999_999 }).amount(), 9_999_999_999);

  const bench = new Bench();
  const charge = bench.card('tok_aprovado', 30);
  refund(bench, charge, 10);
  refund(bench, charge, 20);
  assert.equal(bench.kernel.charges.get(charge.id).amount_refunded, 30);
});
