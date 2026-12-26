import { expect, test } from './support/Stage.ts';

const SCRIPT = '<script>window.invaded = true</script>';
const IMAGE = '<img src=x onerror="window.invaded = true">';

test('script_in_reference_and_webhook_body_shows_as_text', async ({ stage }) => {
  await stage.open();
  stage.reply = { status: 200, body: IMAGE };
  stage.pix(SCRIPT + IMAGE);
  await expect(stage.lines.first().locator('.reference')).toHaveText(SCRIPT + IMAGE);
  await expect(stage.lines.first().locator('.answer q')).toHaveText(IMAGE);
  await stage.lines.first().locator('.what').click();
  await expect(stage.page.getByRole('dialog').getByRole('heading', { level: 2 })).toHaveText(`Segunda via de ${SCRIPT + IMAGE}`);
  await expect(stage.page.locator('#lines img, #lines script, #receipt script')).toHaveCount(0);
  expect(await stage.page.evaluate(() => 'invaded' in window)).toBe(false);
});
