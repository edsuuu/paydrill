import type { Locator } from '@playwright/test';
import { expect, test } from './support/Stage.ts';
import type { Stage } from './support/Stage.ts';

class Keyboard {
  private readonly stage: Stage;

  constructor(stage: Stage) {
    this.stage = stage;
  }

  /** Anda de Tab até o alvo: se ele não for alcançável pelo teclado, o teste falha. */
  async reach(target: Locator): Promise<void> {
    await expect(target).toBeVisible();
    for (let step = 0; step < 80; step += 1) {
      if (await target.evaluate((element) => element === document.activeElement)) {
        return;
      }
      await this.stage.page.keyboard.press('Tab');
    }
    throw new Error('O foco não chegou ao controle em 80 Tabs.');
  }

  async press(target: Locator, key = 'Enter'): Promise<void> {
    await this.reach(target);
    await this.stage.page.keyboard.press(key);
  }

  async digit(digit: string): Promise<void> {
    await this.stage.key('cobrar').focus();
    await this.stage.page.keyboard.press(digit);
  }
}

test('advance_clock_with_keyboard', async ({ stage }) => {
  await stage.open();
  const keyboard = new Keyboard(stage);
  await keyboard.digit('5');
  const before = stage.simulator.kernel.now();
  await keyboard.press(stage.page.getByRole('button', { name: '+1 dia' }));
  await expect.poll(() => stage.simulator.kernel.now() - before).toBeGreaterThanOrEqual(86_400_000);
  await expect(stage.page.locator('#screen time')).toContainText('16/01/2026');
  await keyboard.press(stage.page.getByRole('button', { name: 'Congelar' }));
  await expect(stage.page.locator('#mode')).toHaveText('congelado');
  await expect(stage.page.getByRole('button', { name: 'Soltar' })).toBeVisible();
});

test('change_profile_with_keyboard', async ({ stage }) => {
  await stage.open();
  const keyboard = new Keyboard(stage);
  await keyboard.digit('2');
  await expect(stage.key('duplicar')).toHaveAttribute('aria-pressed', 'true');
  expect(stage.simulator.deliveries.profile.duplicate).toBe(2);
  await stage.page.keyboard.press('3');
  await expect(stage.key('embaralhar')).toHaveAttribute('aria-pressed', 'true');
  await expect(stage.key('duplicar')).toHaveAttribute('aria-pressed', 'false');

  const select = stage.page.locator('#screen select');
  await expect(select.locator('option:not([hidden])')).toHaveCount(6);
  await select.selectOption('nunca');
  await expect.poll(() => stage.simulator.deliveries.profile.drop).toBe(1);
});

test('create_pix_pay_and_refund_part_with_keyboard', async ({ stage }) => {
  await stage.open();
  const { page } = stage;
  const keyboard = new Keyboard(stage);
  await keyboard.digit('1');
  await expect(page.getByLabel('Valor em reais')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('1.234,56');
  await page.keyboard.press('Enter');
  await expect(page.locator('#drawer-charge .said')).toHaveText('Cobrança de R$ 1.234,56 criada para pedido-1.');

  await keyboard.press(stage.lines.first().locator('.what'));
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'Segunda via de pedido-1' })).toBeFocused();
  await expect(sheet.locator('.copy')).toContainText('br.gov.bcb.pix', { ignoreCase: true });
  await expect.poll(() => sheet.locator('.qr').evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

  await keyboard.press(sheet.getByRole('button', { name: 'Pagar' }));
  await expect(sheet.locator('dl')).toContainText('pago');
  await keyboard.reach(sheet.getByLabel('Quanto estornar'));
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('34,56');
  await page.keyboard.press('Enter');
  await expect(sheet.locator('dl')).toContainText('estornado em parte');
  await expect(sheet.locator('dl')).toContainText('R$ 34,56');
  await expect(sheet.locator('.steps')).toContainText('estorno feito');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

test('open_and_resolve_dispute_with_keyboard', async ({ stage }) => {
  await stage.open();
  stage.card('pedido-1');
  const keyboard = new Keyboard(stage);
  await keyboard.press(stage.lines.first().locator('.what'));
  const sheet = stage.page.getByRole('dialog');
  await keyboard.press(sheet.getByRole('button', { name: 'Contestar' }));
  await expect(sheet.locator('dl')).toContainText('contestado');
  await keyboard.press(sheet.getByRole('button', { name: 'Perder a contestação' }));
  await expect(sheet.locator('dl')).toContainText('perdido na contestação');
  await expect(sheet.locator('.steps')).toContainText('contestação perdida');
});

test('approve_card_in_review', async ({ stage }) => {
  await stage.open();
  stage.card('pedido-1', 'tok_analise_aprova');
  await stage.lines.first().locator('.what').click();
  const sheet = stage.page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Aprovar' }).click();
  await expect(sheet.locator('dl')).toContainText('pago');
});

test('journal_and_restart', async ({ stage }) => {
  await stage.open();
  stage.pix('pedido-1');
  await stage.key('relógio').click();
  await stage.page.getByRole('button', { name: 'Baixar diário' }).click();
  await expect(stage.page.locator('#drawer-clock .said')).toContainText('Suba o simulador com --journal');

  stage.page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('diário');
    void dialog.accept();
  });
  await stage.page.getByRole('button', { name: 'Recomeçar a sessão' }).click();
  await expect(stage.lines).toHaveCount(0);
  await expect(stage.page.getByRole('heading', { name: 'Autoteste' })).toBeVisible();
});

test('connect_and_disconnect_target', async ({ stage }) => {
  await stage.start();
  await stage.visit();
  const url = stage.page.getByLabel('Para onde mandar os avisos');
  await url.fill('http://example.com/aviso');
  await stage.page.getByRole('button', { name: 'Ligar' }).click();
  await expect(stage.page.locator('#connect .said')).toContainText('Não deu');
  await url.fill('http://127.0.0.1:9/aviso');
  await stage.page.getByRole('button', { name: 'Ligar' }).click();
  await stage.page.getByRole('button', { name: 'Parar de avisar http://127.0.0.1:9/aviso' }).click();
  await expect(url).toBeVisible();
});

test('attack_panel_shows_each_result_and_hides_header_values', async ({ stage }) => {
  const { page } = stage;
  await stage.open();
  stage.card('pedido-7');
  await expect(stage.lines).toHaveCount(2);

  await stage.answerAttackWith('achado');
  await stage.key('atacar').click();
  await page.getByRole('button', { name: 'Cabeçalho', exact: true }).click();
  await page.getByLabel('Nome do cabeçalho').fill('Authorization');
  await page.getByLabel('Valor, que não aparece de volta').fill('Bearer valor-de-teste');
  const sent = page.waitForRequest('**/_sim/attack');
  await stage.attack();
  const { config } = (await sent).postDataJSON();
  expect([config.checkout.headers, config.refund.headers]).toEqual([{ Authorization: 'Bearer valor-de-teste' }, { Authorization: 'Bearer valor-de-teste' }]);
  const report = page.locator('.report');
  await expect(report.locator('.verdict')).toContainText('Achado. O app creditou 2 vezes no pedido pedido-7');
  await expect(stage.stamps.filter({ hasText: 'AQUI: creditou 2 vezes' })).toHaveCount(1);
  await expect(page.locator('.culprit')).toHaveCount(1);

  await page.unrouteAll();
  await stage.answerAttackWith('limpo');
  await stage.attack();
  await expect(report.locator('.verdict')).toContainText('Nenhuma duplicidade. Foram 30 rodadas de cada ataque');
  await expect(report).toContainText('Vários estornos iguais ao mesmo tempo: não configurado');
  await expect(page.locator('.culprit')).toHaveCount(0);

  await page.unrouteAll();
  await stage.answerAttackWith('inconclusivo');
  await stage.attack();
  await expect(report.locator('.verdict')).toContainText('Inconclusivo. O app atende um pedido por vez');
  await expect(report).toContainText('O que fazer');
  await expect(report).toContainText('PHP_CLI_SERVER_WORKERS=8');

  await expect(page.locator('input[name=headerValue]')).toHaveAttribute('type', 'password');
  expect(await page.content()).not.toContain('valor-de-teste');
  expect(await page.locator('body').innerText()).not.toMatch(/seguro/i);
});

test('attack_started_elsewhere_shows_on_screen', async ({ stage }) => {
  await stage.open();
  await stage.key('atacar').click();
  await stage.page.getByLabel('Endereço do seu sistema').fill('http://127.0.0.1:9');
  await stage.attack();
  await expect(stage.page.locator('.report .verdict')).toContainText('Inconclusivo. Sonda ausente');
  await expect(stage.page.locator('#attack-sign')).toBeHidden();
  await expect(stage.page.locator('.verdict-line')).toContainText('Inconclusivo');

  stage.simulator.kernel.apply('attack.note', { attack_id: 'nenhum', attack: 'conferencia', round: null, message: 'sonda: em andamento' });
  await expect(stage.page.locator('.aside', { hasText: 'em andamento' })).toBeVisible();
});
