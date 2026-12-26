import type { AttackName, AttackRound, AttackSchedule } from '../contract.ts';
import type { SeededRandom } from '../core/SeededRandom.ts';

const MIN_SHARE = 0.1;
const SHARE_RANGE = 0.8;

export class AttackPlan {
  /** Tudo que o ataque sorteia sai daqui, dentro de um comando: a mesma semente dá o mesmo plano. */
  static draw(random: SeededRandom, attacks: readonly AttackName[], rounds: number): AttackSchedule {
    const schedule: AttackSchedule = { attack_id: random.id('atk'), preflight_run: random.id('run'), rounds: [] };
    for (const attack of attacks) {
      for (let round = 1; round <= rounds; round += 1) {
        schedule.rounds.push({ attack, round, run: random.id('run'), share: MIN_SHARE + random.next() * SHARE_RANGE });
      }
    }
    return schedule;
  }

  /** Centavos do estorno parcial: pelo menos 1 e sempre menos que o valor pago. */
  static partial({ share }: AttackRound, amount: number): number {
    return Math.max(1, Math.min(amount - 1, Math.floor(amount * share)));
  }
}
