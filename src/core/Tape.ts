import { createHash } from 'node:crypto';
import type { TapeEntry, TapeLine } from '../contract.ts';

const MAX_LINES = 50_000;

export type TapeListener = (line: TapeLine) => void;

export class Tape {
  private readonly digest = createHash('sha256');
  private readonly listeners = new Set<TapeListener>();
  private lines: TapeLine[] = [];
  private printed = 0;

  print(at: string, entry: TapeEntry): void {
    this.printed += 1;
    const line: TapeLine = { seq: this.printed, at, ...entry };
    this.digest.update(`${JSON.stringify(line, Tape.withoutMeasuredTime)}\n`);
    this.lines.push(line);
    if (this.lines.length >= MAX_LINES * 2) {
      this.lines = this.lines.slice(-MAX_LINES);
    }
    for (const listener of this.listeners) {
      listener(line);
    }
  }

  hash(): string {
    return this.digest.copy().digest('hex');
  }

  after(seq: number, limit: number): TapeLine[] {
    const kept = this.lines.slice(-MAX_LINES);
    const first = kept[0]?.seq ?? 1;
    const start = Math.max(0, seq + 1 - first);
    return kept.slice(start, start + limit);
  }

  listen(listener: TapeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private static withoutMeasuredTime(key: string, value: unknown): unknown {
    return key === 'duration_ms' ? undefined : value;
  }
}
