import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Subscription, SubscriptionInterval } from '../../src/contract.ts';
import { Bench } from '../support/Bench.ts';

const subscribe = (bench: Bench, token = 'tok_aprovado', interval: SubscriptionInterval = 'month'): Subscription =>
  bench.kernel.apply('subscription.create', { card_token: token, amount: 2990, interval, reference: 'plano' }).result;

const chargeDates = (bench: Bench): string[] => bench.kernel.charges.list().map(({ created_at }) => created_at.slice(0, 10));

const countOf = (bench: Bench, type: string): number => bench.eventTypes().filter((candidate) => candidate === type).length;

test('three_months_make_three_renewals', () => {
  const bench = new Bench();
  const created = subscribe(bench);
  assert.deepEqual(bench.eventTypes(), ['subscription.created', 'charge.created', 'charge.paid']);
  assert.equal(created.latest_charge_id, bench.kernel.charges.list()[0]?.id);

  bench.advance('3mo');
  assert.equal(countOf(bench, 'subscription.renewed'), 3);
  const charges = bench.kernel.charges.list('plano');
  assert.equal(charges.length, 4);
  assert.ok(charges.every(({ status, subscription_id, amount }) => status === 'paid' && subscription_id === created.id && amount === 2990));
  const current = bench.kernel.subscriptions.get(created.id);
  assert.deepEqual([current.status, current.latest_charge_id], ['active', charges[3]?.id]);
  const versions = bench.kernel.allEvents().flatMap(({ type, data }) => (type === 'subscription.renewed' ? data.object.version : []));
  assert.deepEqual(versions, [3, 4, 5]);
});

test('declined_renewal_retries_1_3_5_days_then_cancels', () => {
  const bench = new Bench({ mode: 'manual' });
  const { id } = subscribe(bench, 'tok_renovacao_recusada');
  assert.equal(bench.kernel.subscriptions.get(id).status, 'active');

  bench.advance('1mo');
  const late = bench.kernel.subscriptions.get(id);
  assert.deepEqual([late.status, late.next_charge_at], ['past_due', '2026-03-01T12:00:00.000Z']);
  bench.advance('4d');
  assert.equal(bench.kernel.subscriptions.get(id).status, 'past_due');
  bench.advance('1d');
  const canceled = bench.kernel.subscriptions.get(id);
  assert.deepEqual([canceled.status, canceled.next_charge_at], ['canceled', null]);

  bench.advance('6mo');
  assert.deepEqual(chargeDates(bench), ['2026-01-31', '2026-02-28', '2026-03-01', '2026-03-03', '2026-03-05']);
  assert.deepEqual(bench.kernel.charges.list().slice(1).map(({ decline_reason }) => decline_reason), Array(4).fill('insufficient_funds'));
  assert.deepEqual([countOf(bench, 'subscription.past_due'), countOf(bench, 'subscription.canceled'), countOf(bench, 'subscription.renewed')], [1, 1, 0]);
});

test('month_end_is_clamped', () => {
  const bench = new Bench();
  subscribe(bench);
  bench.advance('3mo');
  assert.deepEqual(chargeDates(bench), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
});

test('day_and_week_cycles', () => {
  const bench = new Bench();
  subscribe(bench, 'tok_aprovado', 'day');
  bench.advance('7d');
  assert.equal(bench.kernel.charges.count(), 8);

  const weekly = new Bench();
  subscribe(weekly, 'tok_aprovado', 'week');
  weekly.advance('14d');
  assert.deepEqual(chargeDates(weekly), ['2026-01-31', '2026-02-07', '2026-02-14']);
});

test('cancel_stops_cycles', () => {
  const bench = new Bench();
  const { id } = subscribe(bench);
  bench.advance('1mo');
  assert.equal(bench.kernel.apply('subscription.cancel', { subscription_id: id }).result.status, 'canceled');
  bench.advance('6mo');
  assert.equal(bench.kernel.charges.count(), 2);
  Bench.refuses(() => bench.kernel.apply('subscription.cancel', { subscription_id: id }), 409, 'invalid_state', 'canceled');
});

test('review_settles_the_subscription_later', () => {
  const bench = new Bench();
  const approved = subscribe(bench, 'tok_analise_aprova');
  assert.equal(approved.latest_charge_id, null);
  const rejected = subscribe(bench, 'tok_analise_recusa');
  bench.advance('10m');
  assert.equal(bench.kernel.subscriptions.get(approved.id).status, 'active');
  assert.equal(bench.kernel.subscriptions.get(rejected.id).status, 'past_due');

  bench.advance('1mo');
  bench.advance('10m');
  assert.equal(countOf(bench, 'subscription.renewed'), 1);
  assert.equal(bench.kernel.subscriptions.get(rejected.id).status, 'canceled');
});

test('recovered_subscription_returns_to_active', () => {
  const bench = new Bench();
  const { id } = subscribe(bench, 'tok_analise_recusa');
  bench.advance('10m');
  bench.advance('1d');
  const retry = bench.kernel.charges.list().at(-1);
  assert.equal(retry?.status, 'in_review');
  bench.kernel.apply('charge.review', { charge_id: retry?.id ?? '', approve: true });

  const current = bench.kernel.subscriptions.get(id);
  assert.deepEqual([current.status, current.next_charge_at], ['active', '2026-02-28T12:00:00.000Z']);
  assert.equal(bench.eventTypes().at(-1), 'subscription.renewed');
});
