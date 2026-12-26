import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { SitePage } from './support/SitePage.ts';

const WIDTHS = [320, 375, 768, 1024, 1440, 1920];
const heightFor = (width: number): number => (width < 768 ? 812 : 900);

const open = async (browser: Browser, width: number, options: Parameters<Browser['newContext']>[0] = {}): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width, height: heightFor(width) }, reducedMotion: 'reduce', ...options });
  return SitePage.open(context);
};

/** Imagem fora da vista só carrega quando se chega nela; a foto da página inteira precisa de todas. */
const loadImages = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    const images = [...document.images];
    images.forEach((image) => (image.loading = 'eager'));
    await Promise.all(images.map((image) => image.decode().catch(() => undefined)));
  });
};

for (const width of WIDTHS) {
  test(`site_fits_${width}_with_tape_in_first_fold`, async ({ browser }) => {
    const page = await open(browser, width);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const { bottom, hidden } = await page.evaluate(() => ({
      bottom: document.querySelector('.cover .entry')?.getBoundingClientRect().bottom ?? Infinity,
      hidden: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(bottom).toBeLessThanOrEqual(heightFor(width));
    expect(hidden).toBeLessThanOrEqual(0);

    const small = await page
      .locator('a:visible:not(.skip):not(footer a), button:visible')
      .evaluateAll((controls) => controls.filter((control) => control.getBoundingClientRect().height < 43.5).map((control) => control.outerHTML));
    expect(small).toEqual([]);
    const cut = await page
      .locator('.paper, .answer, .tell, .how, .rail span, pre')
      .evaluateAll((boxes) => boxes.filter((box) => box.scrollWidth > box.clientWidth + 1 && box.clientWidth > 0 && getComputedStyle(box).display !== 'inline').map((box) => box.outerHTML.slice(0, 120)));
    expect(cut).toEqual([]);
    const clipped = await page.locator('.entry').evaluateAll((rows) => rows.filter((row) => row.scrollHeight > row.clientHeight + 1).map((row) => row.textContent));
    expect(clipped).toEqual([]);

    await page.screenshot({ path: `test-results/fotos/${test.info().project.name}/site-dobra-${width}.png` });
    await loadImages(page);
    await page.screenshot({ path: `test-results/fotos/${test.info().project.name}/site-${width}.png`, fullPage: true });
    expect(errors).toEqual([]);
    await page.context().close();
  });
}

test('site_reads_without_javascript', async ({ browser }) => {
  for (const width of [375, 1440]) {
    const page = await open(browser, width, { javaScriptEnabled: false, reducedMotion: 'no-preference' });
    await expect(page.locator('.cover .entry')).toHaveCount(4);
    for (const text of ['estornou R$ 20,00', 'creditou R$ 49,90', 'já conhecia este aviso e ignorou', 'cobrou uma vez']) {
      await expect(page.getByText(text).first()).toBeVisible();
    }
    await expect(page.locator('#again')).toBeHidden();
    await page.context().close();
  }
});

test('site_reduced_motion_shows_printed_tape', async ({ browser }) => {
  const page = await open(browser, 1440);
  await page.getByRole('link', { name: '2 duplicar' }).click();
  await expect(page.locator('#duplicado')).toBeInViewport();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await expect(page.locator('.unprinted')).toHaveCount(0);
  await expect(page.locator('#again')).toBeHidden();
  await page.context().close();
});

test('site_prints_line_by_line_and_again', async ({ browser }) => {
  const page = await open(browser, 1440, { reducedMotion: 'no-preference' });
  await expect(page.locator('.unprinted')).toHaveCount(0);
  await page.getByRole('button', { name: 'Imprimir de novo' }).click();
  await expect(page.locator('.unprinted')).toHaveCount(1);
  await expect(page.locator('.unprinted')).toHaveCount(0, { timeout: 3_000 });
  await page.getByRole('link', { name: '4 atacar' }).click();
  await expect(page.locator('#machine')).toHaveClass(/attacking/);
  await expect(page.getByRole('link', { name: '4 atacar' })).toHaveAttribute('aria-current', 'true');
  await page.context().close();
});

test('site_uses_the_fonts_of_the_design', async ({ browser }) => {
  const page = await open(browser, 1440);
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    const family = (selector: string): string => getComputedStyle(document.querySelector(selector) as Element).fontFamily.split(',')[0]?.replaceAll('"', '') ?? '';
    const loaded = [...document.fonts].filter(({ status }) => status === 'loaded').map((font) => font.family.replaceAll('"', ''));
    return { title: family('h1'), tape: family('.what'), loaded: loaded.sort() };
  });
  expect(fonts).toEqual({ title: 'Pixelify Sans', tape: 'Departure Mono', loaded: ['Departure Mono', 'Pixelify Sans'] });
  await page.context().close();
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`site_axe_finds_nothing_serious_${colorScheme}`, async ({ browser }) => {
    for (const width of [375, 1440]) {
      const page = await open(browser, width, { colorScheme });
      const { violations } = await new AxeBuilder({ page }).analyze();
      const serious = violations.filter(({ impact }) => impact === 'serious' || impact === 'critical');
      expect(serious.map(({ id, nodes }) => [id, nodes.map(({ target }) => target.join(' '))])).toEqual([]);
      await loadImages(page);
      await page.screenshot({ path: `test-results/fotos/${test.info().project.name}/site-${colorScheme}-${width}.png`, fullPage: true });
      await page.context().close();
    }
  });
}
