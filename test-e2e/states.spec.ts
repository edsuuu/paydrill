import { setTimeout as sleep } from 'node:timers/promises';
import { expect, test } from './support/Stage.ts';

test('empty_tape_prints_self_test_with_command', async ({ stage }) => {
  await stage.start();
  await stage.visit();
  await expect(stage.page.getByRole('heading', { name: 'Autoteste' })).toBeVisible();
  await expect(stage.page.locator('#selftest pre')).toContainText(`curl ${stage.simulator.url}/v1/charges`);
  await expect(stage.page.locator('.strip')).toContainText(`SIMULAÇÃO Nenhum dinheiro de verdade. Semente 42, ${new URL(stage.simulator.url).host}`);
});

test('loading_shows_blank_tape', async ({ stage }) => {
  await stage.start();
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await stage.page.route('**/_sim/state', async (route) => {
    await held;
    await route.continue();
  });
  await stage.page.goto(stage.simulator.url);
  await expect(stage.page.getByText('Carregando a fita')).toBeVisible();
  await expect(stage.key('cobrar')).toBeDisabled();
  release();
  await expect(stage.page.getByText('Carregando a fita')).toBeHidden();
  await expect(stage.key('cobrar')).toBeEnabled();
});

test('first_line_does_not_wait_for_the_state_to_take_the_self_test_place', async ({ stage }) => {
  await stage.open();
  await expect(stage.page.locator('#selftest')).toBeVisible();
  await stage.page.route('**/_sim/state', () => {});
  stage.pix('pedido-1');
  await expect(stage.lines).toHaveCount(1);
  await expect(stage.page.locator('#selftest')).toBeHidden();
});

test('line_opens_as_soon_as_it_appears_even_before_the_state', async ({ stage }) => {
  await stage.start();
  stage.pix('pedido-1');
  await stage.page.route('**/_sim/state', async (route) => {
    await sleep(1_000);
    await route.continue();
  });
  await stage.page.goto(stage.simulator.url);
  await stage.lines.first().locator('.what').click();
  const sheet = stage.page.getByRole('dialog');
  await expect(sheet).toContainText('Segunda via de pedido-1');
  await sheet.getByRole('button', { name: 'Fechar' }).click();

  await fetch(`${stage.simulator.url}/_sim/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"seed":7}' });
  stage.pix('pedido-novo');
  await stage.lines.filter({ hasText: 'pedido-novo' }).locator('.what').click();
  await expect(sheet).toContainText('Segunda via de pedido-novo');
  await expect(stage.page.locator('#notice')).toBeEmpty();
});

test('simulator_down_locks_controls_and_comes_back', async ({ stage }) => {
  await stage.open();
  stage.pix('pedido-antigo');
  await expect(stage.lines).toHaveCount(1);
  const { port } = new URL(stage.simulator.url);
  await stage.simulator.close();
  await expect(stage.page.getByRole('alert').filter({ hasText: 'Sem conexão com o simulador' })).toBeVisible();
  await expect(stage.key('cobrar')).toBeDisabled();

  await stage.start({ port: Number(port), seed: 7 });
  stage.pix('pedido-novo');
  await expect(stage.key('cobrar')).toBeEnabled({ timeout: 15_000 });
  await expect(stage.page.locator('#offline')).toBeHidden();
  await expect(stage.lines).toHaveCount(1);
  await expect(stage.lines.first()).toContainText('pedido-novo');
});

test('reference_with_200_characters_wraps', async ({ stage }) => {
  await stage.page.setViewportSize({ width: 320, height: 700 });
  await stage.open();
  stage.pix('p'.repeat(200));
  await expect(stage.lines).toHaveCount(1);
  expect(await stage.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await stage.lines.first().locator('.what').click();
  await expect(stage.page.getByRole('dialog')).toBeVisible();
  expect(await stage.page.locator('#receipt').evaluate((sheet) => sheet.scrollWidth - sheet.clientWidth)).toBeLessThanOrEqual(0);
});
