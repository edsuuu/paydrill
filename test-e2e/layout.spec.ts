import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { StaticFiles } from '../src/http/StaticFiles.ts';
import { expect, test } from './support/Stage.ts';

const WIDTHS = [320, 375, 768, 1024, 1440, 1920];
const MIN_TOUCH = 43.5;

/** O design system usa fontes, ícones e módulos, que o navegador bloqueia em file://. */
const serveDesign = async (): Promise<Server> => {
  const folders = Object.fromEntries(['design', 'ui', 'test-e2e'].map((name) => [name, new StaticFiles(fileURLToPath(new URL(`../${name}`, import.meta.url)))]));
  const server = createServer(async ({ url = '' }, response) => {
    const [, folder = '', ...rest] = url.split('/');
    const file = await folders[folder]?.read(`/${rest.join('/')}`);
    response.writeHead(file ? 200 : 404, { 'Content-Type': file?.type ?? 'text/plain' }).end(file?.content);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
};

const photo = async (page: Page, name: string, fullPage = true): Promise<void> => {
  const { name: browser } = test.info().project;
  if (fullPage) {
    await page.evaluate(() => scrollTo(0, 0));
  }
  await page.screenshot({ path: `test-results/fotos/${browser}/${name}.png`, fullPage });
};

const expectNoSideScroll = async (page: Page): Promise<void> => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
};

for (const width of WIDTHS) {
  test(`fits_${width}_without_side_scroll`, async ({ stage }) => {
    const { page } = stage;
    await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await stage.open();
    await expect(page.getByRole('heading', { name: 'Autoteste' })).toBeVisible();
    await expectNoSideScroll(page);
    await photo(page, `vazia-${width}`);

    await stage.tellStory();
    await expect(stage.stamps.filter({ hasText: 'NOVA TENTATIVA' })).toBeVisible();
    await expect(page.locator('.answer', { hasText: 'Esperando a resposta' })).toHaveCount(0);
    await expectNoSideScroll(page);
    await photo(page, `fita-${width}`);

    for (const key of ['cobrar', 'atacar', 'relógio']) {
      await stage.key(key).click();
      await expectNoSideScroll(page);
      const small = await page
        .locator('button:visible:not(.what), input:visible:not([type=radio]):not([type=checkbox]), select:visible, .pick label:visible')
        .evaluateAll((controls, min) => controls.filter((control) => control.getBoundingClientRect().height < min).map((control) => control.outerHTML), MIN_TOUCH);
      expect(small).toEqual([]);
      await photo(page, `${key}-${width}`, false);
    }

    await stage.answerAttackWith('achado');
    await stage.attack();
    await expect(page.locator('.culprit')).toHaveCount(1);
    await expectNoSideScroll(page);
    await photo(page, `achado-${width}`);
    stage.simulator.kernel.apply('attack.note', { attack_id: 'foto', attack: 'aviso-duplicado', round: 1, message: 'nada em dobro' });
    await expect(page.locator('.aside', { hasText: 'nada em dobro' })).toBeVisible();
    await stage.key('atacar').click();

    stage.pix('pedido-12');
    await expect(stage.lines.first()).toContainText('pedido-12');
    await stage.lines.first().locator('.what').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog')).toContainText('Segunda via de pedido-12');
    await photo(page, `segunda-via-${width}`, false);
  });
}

for (const width of [375, 1440]) {
  test(`light_theme_${width}`, async ({ stage }) => {
    await stage.page.setViewportSize({ width, height: 900 });
    await stage.page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await stage.open();
    await stage.tellStory();
    await expect(stage.stamps.filter({ hasText: 'NOVA TENTATIVA' })).toBeVisible();
    await photo(stage.page, `claro-${width}`);
  });

  test(`design_system_${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const server = await serveDesign();
    try {
      await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/design/design-system.html`);
      await expect(page.locator('#lines > li')).not.toHaveCount(0);
      await expect(page.locator('#reports .report')).toHaveCount(3);
      await expectNoSideScroll(page);
      await photo(page, `design-system-${width}`);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
}
