import type { Metadata } from '../contract.ts';
import { Refusal } from '../core/Refusal.ts';

const MAX_AMOUNT = 9_999_999_999;

export class Input {
  private readonly fields: Record<string, unknown>;

  constructor(fields: Record<string, unknown>) {
    this.fields = fields;
  }

  /** @throws {Refusal} */
  static parse(raw: string): Input {
    if (raw.trim() === '') {
      return new Input({});
    }
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Refusal(400, 'invalid_json', 'O corpo não é um JSON válido.');
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Refusal(400, 'invalid_json', 'O corpo precisa ser um objeto JSON.');
    }
    return new Input(value as Record<string, unknown>);
  }

  /** @throws {Refusal} */
  static fromQuery(query: URLSearchParams, name: string, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
    const text = query.get(name) ?? String(fallback);
    if (!/^\d{1,16}$/.test(text) || Number(text) > max) {
      throw Refusal.invalid(name, `"${name}" precisa ser um número inteiro de 0 a ${max}.`);
    }
    return Number(text);
  }

  all(): Record<string, unknown> {
    return this.fields;
  }

  has(name: string): boolean {
    return this.fields[name] !== undefined && this.fields[name] !== null;
  }

  text(name: string, max = 255): string {
    const value = this.fields[name];
    if (typeof value !== 'string' || value.trim() === '' || value.length > max) {
      throw Refusal.invalid(name, `"${name}" precisa ser um texto de 1 a ${max} caracteres.`);
    }
    return value;
  }

  integer(name: string, min: number, max: number): number {
    const value = this.fields[name];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
      throw Refusal.invalid(name, `"${name}" precisa ser um número inteiro de ${min} a ${max}.`);
    }
    return value;
  }

  ratio(name: string): number {
    const value = this.fields[name];
    if (typeof value !== 'number' || !(value >= 0 && value <= 1)) {
      throw Refusal.invalid(name, `"${name}" precisa ser um número de 0 a 1.`);
    }
    return value;
  }

  range(name: string, max: number): [number, number] {
    const value = this.fields[name];
    const [from, to, ...rest]: unknown[] = Array.isArray(value) ? value : [];
    if (!Number.isInteger(from) || !Number.isInteger(to) || rest.length > 0 || Number(from) < 0 || Number(from) > Number(to) || Number(to) > max) {
      throw Refusal.invalid(name, `"${name}" precisa ser [mínimo, máximo], dois inteiros de 0 a ${max}.`);
    }
    return [Number(from), Number(to)];
  }

  amount(name = 'amount'): number {
    return this.integer(name, 1, MAX_AMOUNT);
  }

  choice<Option extends string>(name: string, options: readonly Option[]): Option {
    const option = options.find((candidate) => candidate === this.fields[name]);
    if (!option) {
      throw Refusal.invalid(name, `"${name}" precisa ser um destes: ${options.join(', ')}.`);
    }
    return option;
  }

  choices<Option extends string>(name: string, options: readonly Option[]): Option[] {
    const value = this.fields[name];
    if (!Array.isArray(value) || value.length === 0 || value.some((item) => !options.includes(item))) {
      throw Refusal.invalid(name, `"${name}" precisa ser uma lista com um ou mais destes: ${options.join(', ')}.`);
    }
    return [...new Set(value as Option[])];
  }

  metadata(name = 'metadata'): Metadata {
    const value = this.fields[name];
    const entries = value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : null;
    if (!entries || entries.length > 20 || entries.some(([key, text]) => key.length > 40 || typeof text !== 'string' || text.length > 500)) {
      throw Refusal.invalid(name, `"${name}" precisa ser um objeto com até 20 textos de até 500 caracteres.`);
    }
    return Object.fromEntries(entries);
  }

  /** @throws {Refusal} */
  url(name: string): URL {
    const url = URL.parse(this.text(name, 2_000));
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username !== '' || url.password !== '') {
      throw Refusal.invalid(name, `"${name}" precisa ser um endereço http ou https, sem usuário nem senha.`);
    }
    return url;
  }
}
