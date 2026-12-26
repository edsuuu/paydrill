import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { TestCard } from '../../src/contract.ts';
import { TestCards } from '../../src/core/TestCards.ts';
import { Api } from '../support/Api.ts';
import { Scene } from '../support/Scene.ts';

const UNKNOWN_NUMBER = '0000009999999995';

const passesLuhn = (number: string): boolean => {
  let sum = 0;
  for (let index = 0; index < number.length; index += 1) {
    const doubled = Number(number.at(-1 - index)) * (index % 2 === 0 ? 1 : 2);
    sum += Math.floor(doubled / 10) + (doubled % 10);
  }
  return sum % 10 === 0;
};

test('every_test_number_starts_with_000000_and_passes_luhn', async (context) => {
  const api = new Api(await new Scene(context).simulator());
  const { body } = await api.call('GET', '/_sim/cards', undefined, { Authorization: '' });
  const cards: TestCard[] = body.data;
  assert.equal(cards.length, 10);
  assert.equal(new Set(cards.map(({ number }) => number)).size, 10);
  for (const { number, token } of cards) {
    assert.match(number, /^000000\d{10}$/, token);
    assert.ok(passesLuhn(number), token);
  }
  assert.ok(!passesLuhn('0000000000000019'));
});

test('number_becomes_token_that_behaves_like_the_card', async (context) => {
  const simulator = await new Scene(context).simulator();
  const api = new Api(simulator);
  for (const { number, token, outcome, decline_reason } of TestCards.all) {
    const created = await api.call('POST', '/v1/tokens', { number }, { Authorization: `Bearer ${simulator.kernel.keys.publishable_key}` });
    assert.deepEqual([created.status, created.body.object, created.body.test_card], [201, 'token', token]);
    const { status, body: charge } = await api.createCard(created.body.id);
    assert.deepEqual([status, charge.status, charge.card], [201, outcome, { token: created.body.id }]);
    assert.equal(charge.decline_reason, outcome === 'declined' ? decline_reason : null);
  }
});

test('rejects_and_forgets_unknown_number', async (context) => {
  const scene = new Scene(context);
  const journal = scene.journalPath();
  const printed: unknown[] = [];
  for (const method of ['log', 'error', 'warn', 'info'] as const) {
    context.mock.method(console, method, (...values: unknown[]) => printed.push(...values));
  }
  const simulator = await scene.simulator({ journal });
  const api = new Api(simulator);
  const key = { 'Idempotency-Key': 'tentativa' };

  const replies = [
    await api.call('POST', '/v1/tokens', { number: UNKNOWN_NUMBER }, key),
    await api.createCard(UNKNOWN_NUMBER, key),
    await api.call('POST', '/v1/subscriptions', { card_token: UNKNOWN_NUMBER, amount: 100, interval: 'month', reference: 'plano' }, key),
  ];
  for (const { status, body } of replies) {
    assert.deepEqual([status, body.error.code], [422, 'not_a_test_card']);
  }
  const wrongType = await api.call('POST', '/v1/tokens', { number: Number(UNKNOWN_NUMBER) });
  assert.equal(wrongType.status, 400);
  await api.createCard('tok_aprovado');

  const { body: tape } = await api.call('GET', '/_sim/tape');
  const { body: downloaded } = await api.call('GET', '/_sim/journal');
  await simulator.close();
  const written = readFileSync(journal, 'utf8');
  assert.equal(written.match(/"type":"charge\.create"/g)?.length, 1);
  const everything = JSON.stringify([replies, wrongType, tape, downloaded, written, printed.map(String)]);
  assert.ok(!everything.includes('9999999995'));
});

test('browser_page_can_create_token_and_read_the_refusal', async (context) => {
  const api = new Api(await new Scene(context).simulator());
  const page = { Origin: 'http://127.0.0.1:3000', Authorization: '' };
  const preflight = await api.call('OPTIONS', '/v1/tokens', undefined, page);
  assert.deepEqual([preflight.status, preflight.headers['access-control-allow-origin']], [204, '*']);
  assert.match(preflight.headers['access-control-allow-headers'] ?? '', /Authorization, Content-Type/);

  const refused = await api.call('POST', '/v1/tokens', { number: '1' }, page);
  assert.deepEqual([refused.status, refused.headers['access-control-allow-origin']], [401, '*']);
  for (const [method, path] of [['GET', '/v1/charges'], ['POST', '/v1/refunds'], ['GET', '/_sim/state'], ['GET', '/_sim/cards']] as const) {
    const reply = await api.call(method, path, method === 'POST' ? {} : undefined, { Origin: page.Origin });
    assert.equal(reply.headers['access-control-allow-origin'], undefined, path);
  }
});

test('cards_command_lists_the_table', () => {
  const cli = new URL('../../src/cli.ts', import.meta.url).pathname;
  const output = execFileSync(process.execPath, [cli, 'cards'], { encoding: 'utf8' });
  for (const { number, token } of TestCards.all) {
    assert.match(output, new RegExp(`${number}  ${token} `));
  }
});
