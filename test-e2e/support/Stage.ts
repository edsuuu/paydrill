import { readFileSync } from 'node:fs';
import { test as base, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { AttackReport, Charge, ProfileName } from '../../src/contract.ts';
import { DELIVERY_PROFILES } from '../../src/contract.ts';
import { Simulator } from '../../src/simulator.ts';
import type { StartOptions } from '../../src/simulator.ts';
import { Receiver } from '../../test/support/Receiver.ts';
import type { FullAnswer } from '../../test/support/Receiver.ts';

const PORTS = process.env.PAYDRILL_PORTS ?? '4490-4499';

/** Um simulador de verdade, um app que recebe os avisos e a tela aberta no navegador. */
export class Stage {
  readonly page: Page;
  readonly errors: string[] = [];
  /** O que o app responde ao próximo aviso. */
  reply: FullAnswer = { status: 200, body: 'recebido' };
  simulator!: Simulator;
  private receiver: Receiver | null = null;

  constructor(page: Page) {
    this.page = page;
    page.on('pageerror', (error) => this.errors.push(error.message));
  }

  async start(options: StartOptions = {}): Promise<void> {
    this.simulator = await Simulator.start({ port: PORTS, seed: 42, start: '2026-01-15T14:02:05Z', ...options });
  }

  /** Sobe tudo, com um app ouvindo os avisos, e espera a tela conectar. */
  async open(options: StartOptions = {}): Promise<void> {
    this.receiver = await Receiver.start(() => this.reply);
    await this.start({ webhook: this.receiver.url, ...options });
    await this.visit();
  }

  async visit(): Promise<void> {
    await this.page.goto(this.simulator.url);
    await expect(this.key('cobrar')).toBeEnabled();
  }

  async close(): Promise<void> {
    await this.page.close();
    await this.simulator?.close();
    await this.receiver?.close();
  }

  key(name: string): Locator {
    return this.page.locator('#keys .key', { hasText: name });
  }

  get lines(): Locator {
    return this.page.locator('#lines > li[data-event]');
  }

  get stamps(): Locator {
    return this.page.locator('.stamp');
  }

  profile(name: ProfileName): void {
    this.simulator.kernel.apply('profile.set', { profile: DELIVERY_PROFILES[name] });
  }

  advance(advance: string): void {
    this.simulator.kernel.apply('clock.advance', { advance });
  }

  pix(reference: string, amount = 4990): Charge {
    return this.simulator.kernel.apply('charge.create', { method: 'pix', amount, reference }).result;
  }

  card(reference: string, token = 'tok_aprovado', amount = 4990): Charge {
    return this.simulator.kernel.apply('charge.create', { method: 'card', amount, reference, card_token: token }).result;
  }

  /** Espera o app responder a tudo que já saiu, para a próxima ação encontrar a fita parada. */
  async answered(): Promise<void> {
    await expect.poll(() => this.waiting()).toBe(0);
  }

  private waiting(): number {
    const { tape } = this.simulator.kernel;
    const last = new Map(tape.after(0, Infinity).flatMap((line) => (line.kind === 'delivery' ? [[`${line.delivery.id}:${line.delivery.attempt}`, line.delivery]] : [])));
    const now = this.simulator.kernel.now();
    return [...last.values()].filter(({ state, due_at: due }) => state === 'sent' || (state === 'planned' && Date.parse(due) <= now)).length;
  }

  static report(name: 'achado' | 'limpo' | 'inconclusivo'): AttackReport {
    return JSON.parse(readFileSync(new URL(`../fixtures/attack-report-${name}.json`, import.meta.url), 'utf8'));
  }

  async answerAttackWith(name: 'achado' | 'limpo' | 'inconclusivo'): Promise<void> {
    await this.page.route('**/_sim/attack', (route) => route.fulfill({ status: 202, json: Stage.report(name) }));
  }

  async attack(): Promise<void> {
    if ((await this.key('atacar').getAttribute('aria-expanded')) === 'false') {
      await this.key('atacar').click();
    }
    await this.page.getByRole('button', { name: 'Atacar', exact: true }).click();
  }

  /** Uma compra com tudo que a fita sabe mostrar, para as fotos. */
  async tellStory(): Promise<void> {
    this.pix('pedido-1');
    await this.answered();
    this.profile('fora-de-ordem');
    const paid = this.card('pedido-7', 'tok_aprovado', 12_900);
    this.simulator.kernel.apply('refund.create', { charge_id: paid.id, amount: 2_900 });
    this.advance('5s');
    await this.answered();
    this.profile('duplicado');
    this.card('pedido-8');
    await this.answered();
    this.profile('nunca');
    this.pix('pedido-9', 1_990);
    this.profile('atrasado');
    this.pix('pedido-10', 25_000);
    this.advance('30s');
    await this.answered();
    this.profile('ordenado');
    this.reply = { status: 500, body: 'erro ao gravar o pedido' };
    this.pix('pedido-11');
    await this.answered();
    this.reply = { status: 200, body: 'recebido' };
    this.advance('1m');
    await this.answered();
  }
}

export const test = base.extend<{ stage: Stage }>({
  stage: async ({ page }, use) => {
    const stage = new Stage(page);
    await use(stage);
    await stage.close();
    expect(stage.errors).toEqual([]);
  },
});

export { expect };
