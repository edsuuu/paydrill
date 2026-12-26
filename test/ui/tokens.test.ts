import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DELIVERY_PROFILES } from '../../src/contract.ts';
import { Scene } from '../support/Scene.ts';

type Tokens = Record<string, string>;

const TEXT_PAIRS = [
  ['text', 'bg'],
  ['text-soft', 'bg'],
  ['accent', 'bg'],
  ['on-accent', 'accent'],
  ['text', 'key'],
  ['accent', 'key'],
  ['text', 'field'],
  ['screen-text', 'screen'],
  ['ink', 'paper'],
  ['ink-soft', 'paper'],
  ['stamp', 'paper'],
  ['ink', 'paper-picked'],
  ['ink-soft', 'paper-picked'],
  ['stamp', 'paper-picked'],
];
const SHAPE_PAIRS = [
  ['field-line', 'field'],
  ['field-line', 'bg'],
  ['accent', 'bg'],
  ['stamp', 'paper'],
];

class Contrast {
  static tokens(css: string): Tokens {
    return Object.fromEntries([...css.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, name, value]) => [name, value]));
  }

  static ratio(first: string, second: string): number {
    const [dark = 0, light = 0] = [Contrast.luminance(first), Contrast.luminance(second)].sort((one, other) => one - other);
    return (light + 0.05) / (dark + 0.05);
  }

  private static luminance(color: string): number {
    const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
      const channel = parseInt(color.slice(start, start + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }
}

test('every_pair_in_token_table_has_aa_contrast', () => {
  const css = readFileSync(new URL('../../ui/css/tokens.css', import.meta.url), 'utf8');
  const [darkCss = '', lightCss = ''] = css.split('@media (prefers-color-scheme: light)');
  const dark = Contrast.tokens(darkCss);
  const themes = { escuro: dark, claro: { ...dark, ...Contrast.tokens(lightCss) } };
  assert.equal(themes.escuro.bg, '#111111');
  assert.equal(themes.claro.bg, '#ddddd8');
  for (const [theme, tokens] of Object.entries<Tokens>(themes)) {
    for (const [pairs, floor] of [[TEXT_PAIRS, 4.5], [SHAPE_PAIRS, 3]] as const) {
      for (const [front = '', back = ''] of pairs) {
        const ratio = Contrast.ratio(tokens[front] ?? '', tokens[back] ?? '');
        assert.ok(ratio >= floor, `${theme}: ${front} sobre ${back} dá ${ratio.toFixed(2)}, precisa de ${floor}`);
      }
    }
  }
});

test('screen_knows_every_delivery_profile', async () => {
  const { ProfilePanel } = await import(new URL('../../ui/js/ProfilePanel.js', import.meta.url).href);
  for (const [name, profile] of Object.entries(DELIVERY_PROFILES)) {
    assert.equal(ProfilePanel.nameOf(profile), name);
  }
  assert.equal(ProfilePanel.nameOf({ ...DELIVERY_PROFILES.ordenado, duplicate: 3, duplicate_chance: 1 }), undefined);
});

test('amount_typed_by_person_becomes_cents', async () => {
  const { Words } = await import(new URL('../../ui/js/Words.js', import.meta.url).href);
  const typed = { '49,90': 4990, 'R$ 1.234,56': 123_456, '10': 1000, '10.5': 1050, '0,07': 7, abc: null, '1,234': null, '-5': null, '': null };
  for (const [text, cents] of Object.entries(typed)) {
    assert.equal(Words.cents(text), cents, text);
  }
});

test('refunded_charge_shows_what_was_given_back', async () => {
  const { Words } = await import(new URL('../../ui/js/Words.js', import.meta.url).href);
  const charge = { amount: 12_900, amount_refunded: 2_900 };
  assert.equal(Words.amount('charge.refunded', charge), 2_900);
  assert.equal(Words.amount('charge.paid', charge), 12_900);
  assert.equal(Words.amount('refund.succeeded', { amount: 1_500 }), 1_500);
});

test('first_call_to_the_api_already_carries_the_key', async (context) => {
  const { SimApi } = await import(new URL('../../ui/js/SimApi.js', import.meta.url).href);
  const simulator = await new Scene(context).simulator();
  const charge = simulator.kernel.apply('charge.create', { method: 'pix', amount: 4990, reference: 'pedido-1' }).result;
  assert.equal((await new SimApi(simulator.url).get(`/v1/charges/${charge.id}`)).reference, 'pedido-1');
});
