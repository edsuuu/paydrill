import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './support/Stage.ts';
import type { Stage } from './support/Stage.ts';

const inspect = async (stage: Stage): Promise<void> => {
  const { violations } = await new AxeBuilder({ page: stage.page }).analyze();
  const serious = violations.filter(({ impact }) => impact === 'serious' || impact === 'critical');
  expect(serious.map(({ id, nodes }) => [id, nodes.map(({ target }) => target.join(' '))])).toEqual([]);
};

for (const colorScheme of ['dark', 'light'] as const) {
  test(`axe_finds_nothing_serious_${colorScheme}`, async ({ stage }) => {
    await stage.page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await stage.open();
    await inspect(stage);
    await stage.tellStory();
    await stage.answerAttackWith('achado');
    await stage.attack();
    await expect(stage.page.locator('.culprit')).toHaveCount(1);
    await inspect(stage);
    for (const key of ['cobrar', 'relógio']) {
      await stage.key(key).click();
      await inspect(stage);
    }
    await stage.lines.first().locator('.what').click();
    await expect(stage.page.getByRole('dialog')).toBeVisible();
    await inspect(stage);
  });
}

test('reduced_motion_has_no_animation', async ({ stage }) => {
  await stage.page.emulateMedia({ reducedMotion: 'reduce' });
  await stage.open();
  stage.pix('pedido-1');
  await expect(stage.lines).toHaveCount(1);
  await stage.page.evaluate(() => {
    const seen = window as unknown as { animated: number };
    seen.animated = 0;
    const watch = (): void => {
      seen.animated = Math.max(seen.animated, document.getAnimations().length);
      requestAnimationFrame(watch);
    };
    watch();
  });
  stage.pix('pedido-2');
  await expect(stage.lines).toHaveCount(2);
  await stage.lines.first().locator('.what').click();
  await expect(stage.page.getByRole('dialog')).toBeVisible();
  expect(await stage.page.evaluate(() => (window as unknown as { animated: number }).animated)).toBe(0);
});

test('font_has_portuguese_glyphs', async ({ stage }) => {
  await stage.open();
  const widths = await stage.page.evaluate(async () => {
    const font = '100px "Departure Mono"';
    await document.fonts.load(font, 'ação0');
    const context = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
    context.font = `${font}, serif`;
    return Object.fromEntries([...new Set('0ação, três, öüÁÉÍÓÚÃÕÇ×')].map((letter) => [letter, Math.round(context.measureText(letter).width)]));
  });
  expect(widths['0']).toBeGreaterThan(0);
  expect(Object.entries(widths).filter(([, width]) => width !== widths['0'])).toEqual([]);
});
