import { appendFileSync, closeSync, existsSync, ftruncateSync, openSync, readFileSync } from 'node:fs';
import type { JournalHeader } from './contract.ts';
import { Journal } from './core/Journal.ts';

export class JournalFile {
  readonly saved: Journal;
  private readonly path: string;
  private descriptor: number | null = null;
  private size = 0;

  constructor(path: string) {
    this.path = path;
    this.saved = Journal.parse(existsSync(path) ? readFileSync(path, 'utf8') : '');
  }

  isOpen(): boolean {
    return this.descriptor !== null;
  }

  /** Só aqui o arquivo é tocado: tira a linha cortada e, se for diário novo, grava o cabeçalho. */
  open(header: JournalHeader): void {
    this.descriptor = openSync(this.path, 'a');
    this.truncate(Buffer.byteLength(this.saved.text));
    if (this.saved.header === null) {
      this.append(Journal.line(header));
    }
  }

  restart(header: JournalHeader): void {
    this.truncate(0);
    this.append(Journal.line(header));
  }

  /** Escrita que falha no meio é desfeita, senão a próxima linha emendaria na metade gravada. */
  append(line: string): void {
    if (this.descriptor === null) {
      throw new Error('O diário não está aberto.');
    }
    try {
      appendFileSync(this.descriptor, line);
      this.size += Buffer.byteLength(line);
    } catch (error) {
      this.truncate(this.size);
      throw error;
    }
  }

  close(): void {
    if (this.descriptor !== null) {
      closeSync(this.descriptor);
      this.descriptor = null;
    }
  }

  private truncate(size: number): void {
    if (this.descriptor !== null) {
      ftruncateSync(this.descriptor, size);
      this.size = size;
    }
  }
}
