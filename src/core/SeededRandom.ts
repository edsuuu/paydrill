import { createHash } from 'node:crypto';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

export type RandomStream = 'ids' | 'delivery' | 'attack';

export class SeededRandom {
  private state: number;
  private issued = 0;

  constructor(seed: number, stream: RandomStream) {
    this.state = createHash('sha256').update(`${seed}:${stream}`).digest().readUInt32LE(0);
  }

  /** mulberry32: número de 0 (inclusive) a 1 (exclusive). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(this.state ^ (this.state >>> 15), this.state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  }

  id(prefix: string): string {
    this.issued += 1;
    let suffix = '';
    for (let index = 0; index < 10; index += 1) {
      suffix += ALPHABET.charAt(Math.floor(this.next() * ALPHABET.length));
    }
    return `${prefix}_${this.issued.toString(36)}${suffix}`;
  }
}
