import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Sandbox } from '../scripts/Sandbox.mjs';
import { expect, test } from './support/Stage.ts';
import type { Stage } from './support/Stage.ts';

const MAIN = fileURLToPath(new URL('../examples/loja-ts/main.ts', import.meta.url));

const openShop = async (stage: Stage, bug: string): Promise<{ url: string; shop: ChildProcess }> => {
  const { url: baseUrl, api_key: apiKey, webhook_secret: secret } = stage.simulator.startLine();
  const port = await Sandbox.freePort();
  const env = { ...process.env, BUG: bug, CREDITO: '', PORT: String(port), PAYDRILL_URL: baseUrl, PAYDRILL_API_KEY: apiKey, PAYDRILL_WEBHOOK_SECRET: secret };
  const shop = spawn(process.execPath, [MAIN], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await once(shop.stdout, 'data');
  return { url: `http://127.0.0.1:${port}`, shop };
};

for (const [bug, verdict] of [
  ['credito', /Achado\. O app creditou 2 vezes no pedido /],
  ['', /Nenhuma duplicidade\. Foram 5 rodadas de cada ataque/],
] as const) {
  test(`attack_from_screen_against_shop_${bug || 'fixed'} @real`, async ({ stage }) => {
    const { page } = stage;
    await stage.start();
    const { url, shop } = await openShop(stage, bug);
    try {
      await stage.visit();
      await page.getByLabel('Para onde mandar os avisos').fill(`${url}/webhooks/paydrill`);
      await page.getByRole('button', { name: 'Ligar' }).click();
      await expect(page.locator('#connect')).toContainText(url);

      await stage.key('atacar').click();
      await page.getByLabel('Endereço do seu sistema').fill(url);
      await page.getByLabel('Rodadas de cada ataque').fill('5');
      await page.getByLabel('Pedidos ao mesmo tempo').fill('2');
      await stage.attack();
      await expect(page.locator('.report .verdict')).toContainText(verdict, { timeout: 25_000 });
      await expect(page.locator('.verdict-line')).toHaveCount(1);
      const culprits = await stage.stamps.filter({ hasText: 'AQUI: creditou 2 vezes' }).count();
      expect(culprits > 0).toBe(bug === 'credito');
      await page.screenshot({ path: `test-results/fotos/${test.info().project.name}/ataque-de-verdade-${bug || 'corrigida'}.png`, fullPage: true });
    } finally {
      const exited = once(shop, 'exit');
      shop.kill('SIGTERM');
      await exited;
    }
  });
}
