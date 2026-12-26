import { setTimeout as sleep } from 'node:timers/promises';
import type { AttackReport, PreflightStep, SimEvent } from '../contract.ts';
import { AttackOracle } from './AttackOracle.ts';
import type { AttackStage, Order } from './AttackStage.ts';
import { Inconclusive } from './Inconclusive.ts';

const HOLD_MS = 100;
const MEASURES = 3;
const GAP_MS = 5;
const SERIAL_BELOW = 1.5;
const HOW_TO_PARALLEL =
  'Suba com vários processos: PHP_CLI_SERVER_WORKERS=8 php -S 127.0.0.1:8000 ou, em Laravel, PHP_CLI_SERVER_WORKERS=8 php artisan serve --no-reload';

/** Quatro passos, um pedido por vez. Enquanto não passarem, nenhuma rajada sai. */
export class Preflight {
  readonly measures: Pick<AttackReport, 'credit_ms' | 'measured_parallelism'> = { credit_ms: null, measured_parallelism: null };
  private readonly stage: AttackStage;
  private readonly run: string;
  private order: Order | null = null;

  constructor(stage: AttackStage, run: string) {
    this.stage = stage;
    this.run = run;
  }

  /** Cada passo devolve o que dizer no relatório, ou lança `Inconclusive` e o ataque para ali. */
  steps(): [PreflightStep, () => Promise<string>][] {
    return [
      ['sonda', () => this.checkProbe()],
      ['checkout', () => this.checkCheckout()],
      ['aviso', () => this.checkWebhook()],
      ['paralelismo', () => this.checkParallelism()],
    ];
  }

  private async checkProbe(): Promise<string> {
    const { credited, refunded } = await this.stage.app.amounts(this.run, `inexistente-${this.run}`);
    if (credited !== 0 || refunded !== 0) {
      throw new Inconclusive('sonda ausente ou fora do formato (uma referência que não existe precisa dar zero)');
    }
    return 'a sonda responde no formato combinado';
  }

  private async checkCheckout(): Promise<string> {
    const order = await this.stage.buy(this.run);
    const { credited, refunded } = await this.stage.app.amounts(this.run, order.reference);
    if (credited !== 0 || refunded !== 0) {
      throw new Inconclusive('o app guarda dados de uma sessão anterior com esta semente: limpe o banco ou use outra');
    }
    if (order.charges.length === 0) {
      throw new Inconclusive(
        'o app não está usando o paydrill: o checkout respondeu, mas nenhuma cobrança nova chegou aqui. Confira a URL e a chave do provedor no ambiente do app; se o simulador foi reiniciado com a mesma semente, limpe o banco do app',
      );
    }
    this.order = order;
    return `um checkout criou uma cobrança neste simulador (${order.reference})`;
  }

  private async checkWebhook(): Promise<string> {
    const { reference, charges } = this.order as Order;
    const [charge] = charges;
    if (!charge) {
      throw new Inconclusive('o checkout não deixou cobrança para pagar');
    }
    this.stage.pay(charge);
    const isPayment = ({ type }: SimEvent): boolean => type === 'charge.paid';
    const events = this.stage.events(charge.id);
    await this.stage.release(events.filter((event) => !isPayment(event)));
    const startedAt = performance.now();
    const [answer] = await this.stage.release(events.filter(isPayment));
    if (!answer) {
      throw new Inconclusive('nenhum aviso charge.paid saiu: registre o endereço de aviso do app com --webhook ou em POST /v1/webhook_endpoints');
    }

    const { settle_ms: quiet, wait_ms: wait } = this.stage.settings;
    const { value, arrived } = await this.stage.settleAmounts(this.run, reference);
    if (!arrived) {
      const status = answer.status === null ? 'o app não respondeu ao aviso' : `o app respondeu ${answer.status} ao aviso`;
      const hint = answer.state === 'ok' ? '. Se o simulador foi reiniciado com a mesma semente, o app já viu este evento: limpe o banco ou use outra' : '';
      throw new Inconclusive(`o app não processou o aviso em ${wait} ms (${status})${hint}`);
    }
    if (value.credited > charge.amount) {
      throw new Inconclusive(
        `com um aviso só, o app creditou ${AttackOracle.money(value.credited)} por um pagamento de ${AttackOracle.money(charge.amount)}: acerte isso antes de atacar`,
      );
    }
    this.measures.credit_ms = Math.max(0, Math.round(performance.now() - startedAt - quiet));
    return `um aviso só foi creditado em cerca de ${this.measures.credit_ms} ms`;
  }

  /** As sondas saem com um respiro entre elas: juntas, um processo só do `php -S` aceita quase todas e parece que não há outros. */
  private async checkParallelism(): Promise<string> {
    const { parallel } = this.stage.settings;
    let fastest = Infinity;
    for (let measure = 0; measure < MEASURES && parallel * HOLD_MS < fastest * SERIAL_BELOW; measure += 1) {
      const startedAt = performance.now();
      await Promise.all(
        Array.from({ length: parallel }, async (_, position) => {
          await sleep(position * GAP_MS);
          return this.stage.app.hold(this.run, HOLD_MS);
        }),
      );
      fastest = Math.min(fastest, performance.now() - startedAt);
    }
    const parallelism = Math.min(parallel, (parallel * HOLD_MS) / fastest);
    this.measures.measured_parallelism = Math.round(parallelism * 10) / 10;
    const measured = `${parallel} sondas de ${HOLD_MS} ms ao mesmo tempo levaram ${Math.round(fastest)} ms`;
    if (parallelism < SERIAL_BELOW) {
      throw new Inconclusive(`o app atende um pedido por vez (${measured}). ${HOW_TO_PARALLEL}`);
    }
    return measured;
  }
}
