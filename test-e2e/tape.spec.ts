import { expect, test } from './support/Stage.ts';

test('new_event_prints_under_one_second', async ({ stage }) => {
  await stage.open();
  await expect(stage.page.getByRole('heading', { name: 'Autoteste' })).toBeVisible();
  const startedAt = Date.now();
  stage.pix('pedido-1');
  await expect(stage.lines).toHaveCount(1, { timeout: 1_000 });
  expect(Date.now() - startedAt).toBeLessThan(1_000);
  await expect(stage.lines.first()).toContainText('pedido-1');
  await expect(stage.lines.first()).toContainText('R$ 49,90');
  await expect(stage.page.locator('#selftest')).toBeHidden();
});

test('each_anomaly_gets_text_stamp', async ({ stage }) => {
  await stage.open();
  await stage.tellStory();
  for (const text of ['DUPLICADO ×2', 'ATRASADO 30 s', 'FORA DE ORDEM', 'NÃO ENVIADO', 'NOVA TENTATIVA 2/4']) {
    await expect(stage.stamps.filter({ hasText: text }).first()).toBeVisible();
  }
  await expect(stage.page.locator('.answer', { hasText: 'Recusou com status 500' })).toContainText('erro ao gravar o pedido');

  stage.reply = { status: 401 };
  stage.pix('pedido-12');
  await expect(stage.stamps.filter({ hasText: 'ASSINATURA RECUSADA' })).toBeVisible();
});

test('rail_crosses_when_out_of_order', async ({ stage }) => {
  await stage.open();
  stage.card('pedido-1');
  await expect(stage.lines).toHaveCount(2);
  await stage.answered();
  await expect(stage.page.locator('.rail g')).toHaveCount(2);
  await expect(stage.page.locator('.rail .crossed')).toHaveCount(0);

  stage.profile('fora-de-ordem');
  stage.card('pedido-2');
  stage.advance('5s');
  await expect(stage.page.locator('.rail .crossed')).toHaveCount(2);
});

test('rail_columns_are_emitido_and_entregue', async ({ stage }) => {
  await stage.open();
  stage.profile('fora-de-ordem');
  stage.card('pedido-1');
  stage.advance('5s');
  await expect(stage.page.locator('.rail-head')).toHaveText(/emitido\s+entregue/);
  const newest = stage.lines.first();
  await expect(newest).toContainText('emitido 1, entregue 2');
  await expect(stage.page.locator('.rail g').first().locator('text')).toHaveText(['2 pago', '1']);

  await stage.page.getByRole('button', { name: 'Emitidos' }).click();
  await expect(stage.page.locator('.rail-head')).toHaveText(/entregue\s+emitido/);
});

test('two_readings_show_same_events', async ({ stage }) => {
  await stage.open();
  await stage.tellStory();
  const events = async (): Promise<(string | null)[]> => [...new Set(await stage.lines.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-event'))))].sort();
  await expect(stage.stamps.filter({ hasText: 'NOVA TENTATIVA' })).toHaveCount(1);
  const delivered = await events();
  await stage.page.getByRole('button', { name: 'Emitidos' }).click();
  await expect(stage.lines).toHaveCount(delivered.length);
  expect(await events()).toEqual(delivered);
});

test('two_thousand_lines_keep_500_and_load_older', async ({ stage }) => {
  await stage.start();
  for (let order = 1; order <= 2_000; order += 1) {
    stage.pix(`pedido-${order}`);
  }
  await stage.visit();
  await expect(stage.lines).toHaveCount(500);
  await expect(stage.lines.first()).toContainText('pedido-2000');
  await stage.page.getByRole('button', { name: 'Ver as 500 anteriores' }).click();
  await expect(stage.lines).toHaveCount(1_000);
  await expect(stage.lines.last()).toContainText('pedido-1001');
});

test('resend_prints_another_line', async ({ stage }) => {
  await stage.open();
  stage.profile('nunca');
  stage.pix('pedido-1');
  await stage.page.getByRole('button', { name: 'Reenviar' }).click();
  await expect(stage.page.locator('.answer', { hasText: 'Aceitou com status 200' })).toBeVisible();
});
