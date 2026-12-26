import { setTimeout as sleep } from 'node:timers/promises';
import type { AttackSettings, Charge, CommandBodies, CommandResults, CommandType, DeliveryLine, Refund, SimEvent, TapeLine } from '../contract.ts';
import type { Kernel } from '../core/Kernel.ts';
import { AppClient } from './AppClient.ts';
import type { AppReply } from './AppClient.ts';
import { AttackOracle } from './AttackOracle.ts';
import type { AppAmounts } from './AttackOracle.ts';
import { Inconclusive } from './Inconclusive.ts';

const POLL_MS = 50;
const DEAD_STATUSES = ['declined', 'canceled', 'expired'];
const UNPAID_STATUSES = [...DEAD_STATUSES, 'pending', 'in_review'];

export interface Settled<Value> {
  value: Value;
  /** O valor chegou ao esperado (ou passou dele) e ficou parado. */
  arrived: boolean;
}

export interface Order {
  reference: string;
  charges: Charge[];
}

export interface Ledger {
  paid: number;
  refunded: number;
  liveCharges: number;
  refunds: number;
}

/** O que a conferência e as rodadas sabem fazer: mexer no simulador, soltar avisos e esperar o app assentar. */
export class AttackStage {
  readonly app: AppClient;
  readonly settings: AttackSettings;
  private readonly kernel: Kernel;
  private readonly signal: AbortSignal;
  private readonly waiting = new Map<string, (line: DeliveryLine) => void>();

  constructor(kernel: Kernel, app: AppClient, settings: AttackSettings, signal: AbortSignal) {
    this.kernel = kernel;
    this.app = app;
    this.settings = settings;
    this.signal = signal;
  }

  /** Passa a ouvir a fita para saber como cada aviso foi respondido. Devolve quem desliga. */
  follow(): () => void {
    return this.kernel.tape.listen((line) => this.hear(line));
  }

  /**
   * Única porta para o núcleo: depois de abortado (reset ou encerramento), o ataque não toca mais nele.
   *
   * @throws {Refusal}
   */
  apply<Type extends CommandType>(type: Type, body: CommandBodies[Type]): CommandResults[Type] {
    this.signal.throwIfAborted();
    return this.kernel.apply(type, body).result;
  }

  /** No fim, o que ficou retido sai em série; abortado, o núcleo já não é deste ataque. */
  letGo(): void {
    if (!this.signal.aborted) {
      this.apply('delivery.hold', { on: false });
    }
  }

  charges(reference: string): Charge[] {
    return this.kernel.charges.list(reference);
  }

  /** Um checkout só, e as cobranças novas que ele deixou no simulador (nenhuma, se o app usa outro provedor). */
  async buy(run: string): Promise<Order> {
    const known = new Set(this.kernel.charges.list().map(({ id }) => id));
    const reference = AttackStage.reference(await this.app.checkout({ run }));
    const created = await this.settle(
      () => this.charges(reference).filter(({ id }) => !known.has(id)),
      (charges) => charges.length > 0,
      0,
    );
    return { reference, charges: created.value };
  }

  refunds(charge: Charge): Refund[] {
    return this.kernel.refunds.list(charge.id);
  }

  ledger(references: readonly string[]): Ledger {
    const charges = references.flatMap((reference) => this.charges(reference));
    const paid = charges.filter(({ status }) => !UNPAID_STATUSES.includes(status));
    return {
      paid: paid.reduce((total, { amount }) => total + amount, 0),
      refunded: paid.reduce((total, { amount_refunded: refunded }) => total + refunded, 0),
      liveCharges: charges.filter(({ status }) => !DEAD_STATUSES.includes(status)).length,
      refunds: charges.flatMap((charge) => this.refunds(charge)).length,
    };
  }

  /** Leva a cobrança a `paid` pelo lado de quem paga. */
  pay({ id, status }: Charge): void {
    if (status === 'paid') {
      return;
    }
    if (status === 'pending') {
      this.apply('charge.pay', { charge_id: id });
      return;
    }
    if (status === 'in_review') {
      this.apply('charge.review', { charge_id: id, approve: true });
      return;
    }
    throw new Inconclusive(`a cobrança do checkout ficou ${status}, e o ataque precisa de uma que possa ser paga`);
  }

  /** Eventos da cobrança e dos estornos dela, na ordem em que foram emitidos. */
  events(chargeId: string): SimEvent[] {
    return this.kernel.allEvents().filter(({ data: { object } }) => object.id === chargeId || ('charge_id' in object && object.charge_id === chargeId));
  }

  /** Solta um evento por vez e espera as respostas antes do próximo. As cópias de um mesmo evento saem juntas. */
  async release(events: readonly SimEvent[], copies = 1): Promise<DeliveryLine[]> {
    const answers: DeliveryLine[] = [];
    for (const { id } of events) {
      const released = this.apply('delivery.release', { event_id: id, copies });
      const answered = released.map((delivery) => new Promise<DeliveryLine>((resolve) => this.waiting.set(delivery.id, resolve)));
      answers.push(...(await this.orAbort(Promise.all(answered))));
    }
    return answers;
  }

  /** A nova tentativa do provedor, uma vez só e sem esperar o relógio. Devolve o que continuou recusado. */
  async resendRefused(answers: readonly DeliveryLine[], events: readonly SimEvent[]): Promise<DeliveryLine[]> {
    const refused = new Set(answers.flatMap(({ state, event_id: eventId }) => (state === 'failed' ? eventId : [])));
    const again = await this.release(events.filter(({ id }) => refused.has(id)));
    return again.filter(({ state }) => state === 'failed');
  }

  /** Lê até o valor chegar ao esperado e ficar parado por `quiet`; desiste depois de `wait_ms`. */
  async settle<Value>(read: () => Promise<Value> | Value, isThere: (value: Value) => boolean, quiet = this.settings.settle_ms): Promise<Settled<Value>> {
    const deadline = performance.now() + this.settings.wait_ms;
    let last: string | null = null;
    let since = 0;
    for (;;) {
      const value = await read();
      const now = performance.now();
      const seen = JSON.stringify(value);
      if (seen !== last) {
        last = seen;
        since = now;
      }
      const arrived = isThere(value);
      if (arrived && now - since >= quiet) {
        return { value, arrived };
      }
      if (now > (arrived ? deadline + this.settings.wait_ms + quiet : deadline)) {
        return { value, arrived: false };
      }
      await this.sleep(POLL_MS);
    }
  }

  settleAmounts(run: string, reference: string, quiet?: number): Promise<Settled<AppAmounts>> {
    return this.settle(
      () => this.app.amounts(run, reference),
      (amounts) => {
        const truth = this.ledger([reference]);
        return AttackOracle.agrees(truth, amounts) || AttackOracle.exceeds(truth, amounts);
      },
      quiet,
    );
  }

  sleep(milliseconds: number): Promise<void> {
    return sleep(milliseconds, undefined, { signal: this.signal });
  }

  /** @throws {Inconclusive} quando a resposta não é a de um checkout que deu certo. */
  static reference(reply: AppReply): string {
    const { reference } = reply.body;
    if (!AppClient.accepted(reply)) {
      if ([401, 403, 419].includes(reply.status ?? 0)) {
        throw new Inconclusive(`checkout falhou (${AppClient.describe(reply)}; confira "headers" na configuração do ataque)`);
      }
      throw new Inconclusive(
        `checkout falhou (${AppClient.describe(reply)}). Se o simulador foi reiniciado com a mesma semente, o app pode guardar dados de uma sessão anterior: limpe o banco ou use outra`,
      );
    }
    if (typeof reference !== 'string' || reference === '' || reference.length > 255) {
      throw new Inconclusive(`checkout falhou (${AppClient.describe(reply)}, mas sem "reference" no JSON da resposta)`);
    }
    return reference;
  }

  private hear(line: TapeLine): void {
    if (line.kind !== 'delivery' || !['ok', 'failed'].includes(line.delivery.state)) {
      return;
    }
    this.waiting.get(line.delivery.id)?.(line.delivery);
    this.waiting.delete(line.delivery.id);
  }

  private orAbort<Result>(work: Promise<Result>): Promise<Result> {
    const { promise, reject } = Promise.withResolvers<never>();
    const abort = (): void => reject(this.signal.reason);
    this.signal.addEventListener('abort', abort, { once: true });
    return Promise.race([work, promise]).finally(() => this.signal.removeEventListener('abort', abort));
  }
}
