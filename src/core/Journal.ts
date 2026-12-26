import { VERSION } from '../contract.ts';
import type { Checkpoint, ClockMode, Command, JournalHeader } from '../contract.ts';

export interface JournalEntry {
  line: number;
  content: Command | Checkpoint;
}

const HEADER_START = '{"paydrill_journal":';

export class Journal {
  readonly header: JournalHeader | null;
  readonly entries: JournalEntry[];
  readonly text: string;
  readonly warning: string | null;

  private constructor(header: JournalHeader | null, entries: JournalEntry[], text: string, warning: string | null) {
    this.header = header;
    this.entries = entries;
    this.text = text;
    this.warning = warning;
  }

  static headerFor(seed: number, start: number, mode: ClockMode): JournalHeader {
    return { paydrill_journal: 1, version: VERSION, seed, start, mode };
  }

  static line(content: JournalHeader | Command | Checkpoint): string {
    return `${JSON.stringify(content)}\n`;
  }

  /**
   * Lê o diário inteiro. A última linha cortada é o que sobra quando o processo morre
   * escrevendo: sai de `text` com aviso. Em qualquer outro ponto a linha inválida recusa.
   */
  static parse(raw: string): Journal {
    const lines = raw.split('\n');
    const tail = lines.pop() ?? '';
    if (lines.length === 0) {
      return Journal.withoutHeader(tail);
    }

    const header = Journal.parseHeader(lines[0] ?? '');
    const entries: JournalEntry[] = [];
    let kept = `${lines[0]}\n`;
    for (let index = 1; index < lines.length; index += 1) {
      const line = lines[index] ?? '';
      const content = Journal.parseEntry(line);
      if (content === null && index === lines.length - 1 && tail === '') {
        return new Journal(header, entries, kept, Journal.cutWarning(index + 1));
      }
      if (content === null) {
        throw new Error(`Diário inválido na linha ${index + 1}: não é um comando nem um ponto de conferência.`);
      }
      entries.push({ line: index + 1, content });
      kept += `${line}\n`;
    }
    return new Journal(header, entries, kept, tail === '' ? null : Journal.cutWarning(lines.length + 1));
  }

  private static withoutHeader(tail: string): Journal {
    if (tail === '') {
      return new Journal(null, [], '', null);
    }
    if (!tail.startsWith(HEADER_START) && !HEADER_START.startsWith(tail)) {
      throw new Error('Diário inválido na linha 1: o arquivo não é um diário do paydrill.');
    }
    return new Journal(null, [], '', Journal.cutWarning(1));
  }

  private static parseHeader(line: string): JournalHeader {
    const header = Journal.parseObject(line);
    if (header?.paydrill_journal !== 1) {
      throw new Error('Diário inválido na linha 1: o arquivo não é um diário do paydrill.');
    }
    if (header.version !== VERSION) {
      throw new Error(`Diário gravado pela versão ${String(header.version)}; esta é a ${VERSION}. Use a mesma versão ou comece outro arquivo.`);
    }
    if (!Number.isInteger(header.seed) || !Number.isInteger(header.start) || !['auto', 'manual'].includes(String(header.mode))) {
      throw new Error('Diário inválido na linha 1: falta semente, início ou modo do relógio.');
    }
    return header as unknown as JournalHeader;
  }

  private static parseEntry(line: string): Command | Checkpoint | null {
    const entry = Journal.parseObject(line);
    if (entry === null) {
      return null;
    }
    if (Number.isInteger(entry.checkpoint) && typeof entry.hash === 'string') {
      return entry as unknown as Checkpoint;
    }
    if (typeof entry.type === 'string' && Number.isInteger(entry.at) && entry.body !== null && typeof entry.body === 'object') {
      return entry as unknown as Command;
    }
    return null;
  }

  private static parseObject(line: string): Record<string, unknown> | null {
    try {
      const value: unknown = JSON.parse(line);
      return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  private static cutWarning(line: number): string {
    return `A linha ${line} do diário estava cortada e foi descartada. A sessão continua da linha anterior.`;
  }
}
