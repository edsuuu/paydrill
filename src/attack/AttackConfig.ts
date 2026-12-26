import { validateHeaderName, validateHeaderValue } from 'node:http';
import { ATTACK_NAMES } from '../contract.ts';
import type { AttackName, AttackRequest, AttackSettings } from '../contract.ts';
import { Refusal } from '../core/Refusal.ts';
import { Input } from '../http/Input.ts';

const FIELDS = ['target', 'checkout', 'refund', 'probe', 'rounds', 'parallel', 'settle_ms', 'wait_ms', 'attacks'];
const REQUEST_FIELDS = ['method', 'path', 'headers', 'body'];
const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;
const LONE_PLACEHOLDER = /^\{\{\s*([^{}]*?)\s*\}\}$/;
const ENV_NAME = /^env\.([A-Za-z_]\w*)$/;
const SAMPLE_VALUES = { run: 'run', reference: 'referencia', partial: 1 };

export interface PlaceholderValues {
  run: string;
  reference?: string;
  partial?: number;
}

export interface FilledRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

type PlaceholderName = keyof PlaceholderValues;

/** O que atacar e como. O valor das variáveis de ambiente fica só aqui, na memória, e nunca entra em mensagem. */
export class AttackConfig {
  readonly settings: AttackSettings;
  readonly target: URL;
  private readonly env: NodeJS.Dict<string>;

  /** @throws {Refusal} */
  constructor(raw: unknown, env: NodeJS.Dict<string>) {
    const input = AttackConfig.object('config', raw, FIELDS);
    this.env = env;
    this.target = AttackConfig.origin(input);
    const refund = input.has('refund') ? this.request('refund', input, ['run', 'reference', 'partial']) : null;
    this.settings = {
      target: this.target.origin,
      checkout: this.request('checkout', input, ['run']),
      ...(refund && { refund }),
      probe: this.probe(input),
      rounds: AttackConfig.limited(input, 'rounds', 30, 1, 200),
      parallel: AttackConfig.limited(input, 'parallel', 8, 2, 64),
      settle_ms: AttackConfig.limited(input, 'settle_ms', 250, 0, 5_000),
      wait_ms: AttackConfig.limited(input, 'wait_ms', 5_000, 100, 30_000),
      attacks: input.has('attacks') ? input.choices('attacks', ATTACK_NAMES) : [...ATTACK_NAMES],
    };
  }

  /** Nomes das variáveis de ambiente citadas, para o CLI mandar só elas. */
  static envNames(raw: unknown): string[] {
    const names = [...JSON.stringify(raw ?? null).matchAll(PLACEHOLDER)].flatMap(([, name = '']) => ENV_NAME.exec(name)?.[1] ?? []);
    return [...new Set(names)];
  }

  /** Por que o ataque não pode rodar com esta configuração, ou `null` quando pode. */
  missing(attack: AttackName): string | null {
    const { checkout, refund } = this.settings;
    if (attack === 'cobranca-dupla' && !AttackConfig.carriesRun(checkout)) {
      return 'O checkout não leva {{run}}: sem ele, cópias do pedido são compras diferentes.';
    }
    if (attack === 'estorno-duplo' && !refund) {
      return 'A configuração não tem refund.';
    }
    if (attack === 'estorno-duplo' && !AttackConfig.carriesRun(refund)) {
      return 'O refund não leva {{run}}: sem ele, cópias do pedido são estornos diferentes.';
    }
    return null;
  }

  checkoutFor(values: PlaceholderValues): FilledRequest {
    return this.fillRequest(this.settings.checkout, values);
  }

  refundFor(values: PlaceholderValues): FilledRequest {
    return this.fillRequest(this.settings.refund as AttackRequest, values);
  }

  probeFor(values: PlaceholderValues): FilledRequest {
    return this.fillRequest({ method: 'GET', ...this.settings.probe }, values);
  }

  private fillRequest(
    { method, path, headers = {}, body }: Omit<AttackRequest, 'method'> & { method: string },
    values: PlaceholderValues,
  ): FilledRequest {
    const encoded = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, encodeURIComponent(value)]));
    return {
      method,
      path: String(this.fill(path, encoded)),
      headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, String(this.fill(value, { ...values }))])),
      body: this.fill(body, { ...values }),
    };
  }

  /** Texto que é só um marcador vira o valor com o tipo dele: "{{partial}}" é o número 500, não "500". */
  private fill(template: unknown, values: Record<string, string | number>): unknown {
    if (Array.isArray(template)) {
      return template.map((item) => this.fill(item, values));
    }
    if (template !== null && typeof template === 'object') {
      return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, this.fill(value, values)]));
    }
    if (typeof template !== 'string') {
      return template;
    }
    const value = (name: string): string | number => values[name] ?? this.env[ENV_NAME.exec(name)?.[1] ?? ''] ?? '';
    const lone = LONE_PLACEHOLDER.exec(template)?.[1];
    return lone === undefined ? template.replace(PLACEHOLDER, (_, name: string) => String(value(name))) : value(lone);
  }

  private request(name: 'checkout' | 'refund', input: Input, known: PlaceholderName[]): AttackRequest {
    const fields = AttackConfig.object(name, input.all()[name], REQUEST_FIELDS);
    const headers = this.headers(name, fields, known);
    const { body } = fields.all();
    this.checkPlaceholders(`${name}.body`, body, known);
    return {
      method: fields.has('method') ? fields.choice('method', ['POST', 'PUT', 'PATCH']) : 'POST',
      path: this.path(name, fields, known),
      ...(headers && { headers }),
      ...(body !== undefined && { body }),
    };
  }

  private probe(input: Input): AttackSettings['probe'] {
    const fields = AttackConfig.object('probe', input.all().probe, ['path', 'headers']);
    const known: PlaceholderName[] = ['run', 'reference'];
    const headers = this.headers('probe', fields, known);
    return { path: this.path('probe', fields, known), ...(headers && { headers }) };
  }

  private path(owner: string, fields: Input, known: PlaceholderName[]): string {
    const path = fields.text('path', 2_000);
    if (!path.startsWith('/') || path.includes('#')) {
      throw Refusal.invalid(`${owner}.path`, `"${owner}.path" precisa começar com "/" e não pode ter "#".`);
    }
    this.checkPlaceholders(`${owner}.path`, path, known);
    return path;
  }

  private headers(owner: string, fields: Input, known: PlaceholderName[]): Record<string, string> | null {
    if (!fields.has('headers')) {
      return null;
    }
    const headers = AttackConfig.object(`${owner}.headers`, fields.all().headers).all();
    for (const [name, value] of Object.entries(headers)) {
      const place = `${owner}.headers.${name}`;
      if (typeof value !== 'string') {
        throw Refusal.invalid(place, `"${place}" precisa ser um texto.`);
      }
      this.checkPlaceholders(place, value, known, true);
      try {
        validateHeaderName(name);
        validateHeaderValue(name, String(this.fill(value, SAMPLE_VALUES)));
      } catch {
        throw Refusal.invalid(place, `"${place}" tem caractere que não cabe num cabeçalho HTTP.`);
      }
    }
    return headers as Record<string, string>;
  }

  private checkPlaceholders(place: string, template: unknown, known: PlaceholderName[], acceptsEnv = false): void {
    for (const [, name = ''] of JSON.stringify(template ?? null).matchAll(PLACEHOLDER)) {
      const variable = ENV_NAME.exec(name)?.[1];
      if (variable !== undefined && !acceptsEnv) {
        throw Refusal.invalid(place, `{{${name}}} só vale em headers, para a credencial não ir parar na fita.`);
      }
      if (variable !== undefined && this.env[variable] === undefined) {
        throw Refusal.invalid(place, `A variável de ambiente ${variable}, usada em "${place}", não está definida.`);
      }
      if (variable === undefined && !known.includes(name as PlaceholderName)) {
        throw Refusal.invalid(place, `{{${name}}} não vale em "${place}". Aqui valem: ${known.map((item) => `{{${item}}}`).join(', ')}.`);
      }
    }
  }

  private static carriesRun(request: AttackRequest | undefined): boolean {
    return [...JSON.stringify(request ?? null).matchAll(PLACEHOLDER)].some(([, name]) => name === 'run');
  }

  private static object(name: string, value: unknown, known: string[] | null = null): Input {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw Refusal.invalid(name, `"${name}" precisa ser um objeto.`);
    }
    const unknown = known && Object.keys(value).find((field) => !known.includes(field));
    if (known && unknown) {
      throw Refusal.invalid(name, `"${name}" não tem o campo "${unknown}". Campos: ${known.join(', ')}.`);
    }
    return new Input(value as Record<string, unknown>);
  }

  private static origin(input: Input): URL {
    const url = input.url('target');
    if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
      throw Refusal.invalid('target', '"target" é só o endereço do app, como http://127.0.0.1:8000. O caminho vai em path.');
    }
    return url;
  }

  private static limited(input: Input, name: string, fallback: number, min: number, max: number): number {
    return input.has(name) ? input.integer(name, min, max) : fallback;
  }
}
