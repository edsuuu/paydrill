import { mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import { Simulator } from 'paydrill/server';
import { Sandbox } from './Sandbox.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUTPUT = join(ROOT, 'site/midia');
const SIZE = { width: 1280, height: 800 };
const LOOK = { deviceScaleFactor: 2, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', colorScheme: 'dark' };
const LOOK_MS = 1_200;

/**
 * Grava os quatro prints e o vídeo da página: simulador e loja-ts com BUG=credito de verdade.
 * Abre um navegador: neste projeto roda no GitHub Actions (telas.yml), que guarda o resultado como artefato.
 */
class MediaRecorder {
  constructor(sandbox) {
    this.sandbox = sandbox;
  }

  async run() {
    this.simulator = await Simulator.start({ port: Sandbox.ports, seed: 42, start: '2026-01-15T14:02:05Z' });
    const browser = await chromium.launch();
    try {
      await this.openShop();
      await this.order('1', 'pix');
      await this.receipt(browser);
      const context = await browser.newContext({ ...LOOK, viewport: SIZE, recordVideo: { dir: this.sandbox.directory, size: SIZE } });
      this.page = await context.newPage();
      await this.visit(this.page);
      await this.buyAndPay();
      await this.shuffle();
      await this.phone(browser);
      await this.attack();
      await context.close();
      await this.convert(await this.page.video().path());
    } finally {
      await browser.close();
      await this.sandbox.stop();
      await this.simulator.close();
    }
  }

  async openShop() {
    const { url, api_key: apiKey, webhook_secret: secret } = this.simulator.startLine();
    const port = await Sandbox.freePort();
    this.shop = `http://127.0.0.1:${port}`;
    await this.sandbox.serve(process.execPath, ['examples/loja-ts/main.ts'], {
      cwd: ROOT,
      env: { ...process.env, BUG: 'credito', CREDITO: '', PORT: String(port), PAYDRILL_URL: url, PAYDRILL_API_KEY: apiKey, PAYDRILL_WEBHOOK_SECRET: secret },
    });
    this.simulator.kernel.apply('endpoint.create', { url: `${this.shop}/webhooks/paydrill`, events: null });
  }

  async order(cart, method) {
    const response = await fetch(`${this.shop}/checkout`, { method: 'POST', body: JSON.stringify({ cart, method }) });
    return response.json();
  }

  /** As teclas ligam quando o estado chega; antes disso o endereço do aviso ainda empurra a fita. */
  async visit(page) {
    await page.goto(this.simulator.url);
    await expect(page.locator('#keys .key').first()).toBeEnabled();
  }

  key(name) {
    return this.page.locator('#keys .key', { hasText: name });
  }

  photo(name, target = this.page) {
    return target.screenshot({ path: join(OUTPUT, `${name}.png`) });
  }

  /** Um Pix pago pela segunda via, com os avisos em ordem. */
  async buyAndPay() {
    const { page } = this;
    await sleep(2 * LOOK_MS);
    await page.locator('#lines .what').first().click();
    const sheet = page.getByRole('dialog');
    await sleep(LOOK_MS);
    await sheet.getByRole('button', { name: 'Pagar' }).click();
    await expect(sheet.locator('.steps')).toContainText('pago');
    await sheet.evaluate((dialog) => (dialog.scrollTop = 0));
    await sleep(LOOK_MS);
    await sheet.getByRole('button', { name: 'Fechar' }).click();
    await sleep(LOOK_MS);
  }

  /** Um cartão com estorno no perfil fora-de-ordem: tudo espera a janela e sai ao contrário. */
  async shuffle() {
    const { page } = this;
    await this.key('embaralhar').click();
    await expect(this.key('embaralhar')).toHaveAttribute('aria-pressed', 'true');
    const { reference } = await this.order('2', 'card');
    await fetch(`${this.shop}/orders/${reference}/refund`, { method: 'POST', body: JSON.stringify({ amount: 1_500, request_id: 'troca' }) });
    await this.key('relógio').click();
    await sleep(LOOK_MS);
    await page.getByRole('button', { name: '+1 min' }).click();
    await expect(page.locator('.rail .crossed')).toHaveCount(4);
    await expect(page.locator('.answer', { hasText: 'Esperando a resposta' })).toHaveCount(0);
    await this.key('relógio').click();
    await sleep(LOOK_MS);
    await this.photo('tela-fita');
    await sleep(LOOK_MS);

    await page.locator('#lines [data-type="charge.paid"] .what').first().click();
    const sheet = page.getByRole('dialog');
    await expect(sheet).toContainText(reference);
    await sleep(LOOK_MS);
    await sheet.getByRole('button', { name: 'Fechar' }).click();
  }

  /** Janela alta para o recibo caber inteiro, com o Pix ainda por pagar. */
  async receipt(browser) {
    const context = await browser.newContext({ ...LOOK, viewport: { width: 480, height: 1_600 } });
    const page = await context.newPage();
    await this.visit(page);
    await expect(page.locator('#lines .answer q')).toBeVisible();
    await page.locator('#lines .what').first().click();
    const sheet = page.locator('.receipt .sheet');
    await expect.poll(() => sheet.locator('.qr').evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
    await sleep(500);
    await this.photo('tela-segunda-via', sheet);
    await context.close();
  }

  async phone(browser) {
    const context = await browser.newContext({ ...LOOK, viewport: { width: 375, height: 812 } });
    const page = await context.newPage();
    await this.visit(page);
    await expect(page.locator('#lines > li[data-event]').first()).toBeVisible();
    await page.locator('.slot').evaluate((slot) => scrollTo(0, slot.getBoundingClientRect().top + scrollY - document.querySelector('.strip').offsetHeight - 12));
    await sleep(300);
    await this.photo('tela-375', page);
    await context.close();
  }

  /** A tela refaz o veredito e as linhas da fita durante o ataque: a rolagem parte do que ela não troca, `.report` e `#lines`. */
  async attack() {
    const { page } = this;
    await this.key('atacar').click();
    await page.getByLabel('Endereço do seu sistema').fill(this.shop);
    await page.getByLabel('Rodadas de cada ataque').fill('5');
    await sleep(LOOK_MS);
    await page.getByRole('button', { name: 'Atacar', exact: true }).click();
    const report = page.locator('.report');
    const verdict = report.locator('.verdict');
    await expect(verdict).toBeVisible();
    await report.scrollIntoViewIfNeeded();
    await expect(verdict).toContainText(/creditou \d vezes/, { timeout: 60_000 });
    await report.evaluate((element) => scrollTo({ top: element.getBoundingClientRect().top + scrollY - document.querySelector('.strip').offsetHeight - 16, behavior: 'smooth' }));
    await sleep(LOOK_MS);
    await this.photo('tela-ataque');
    await sleep(LOOK_MS);
    await expect(page.locator('#lines .culprit').first()).toBeVisible();
    await page.locator('#lines').evaluate((lines) => lines.querySelector('.culprit').scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await sleep(2 * LOOK_MS);
  }

  /** Sem ffmpeg no computador fica o WebM que o Playwright gravou. */
  async convert(recorded) {
    try {
      await this.sandbox.exec('ffmpeg', ['-y', '-i', recorded, '-an', '-c:v', 'libx264', '-crf', '23', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(OUTPUT, 'demo.mp4')]);
    } catch (error) {
      console.error(`[AVISO] Sem MP4: ${error.message}`);
      renameSync(recorded, join(OUTPUT, 'demo.webm'));
    }
  }
}

mkdirSync(OUTPUT, { recursive: true });
await Sandbox.run((sandbox) => new MediaRecorder(sandbox).run());
console.log('MIDIA GRAVADA');
