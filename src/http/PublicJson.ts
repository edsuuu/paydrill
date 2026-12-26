import type { List } from '../contract.ts';

export class PublicJson {
  /**
   * O núcleo guarda o caminho do QR sem o endereço: a porta muda a cada subida
   * e, se entrasse na fita, a mesma sessão daria outro hash.
   */
  static encode(value: unknown, baseUrl: string): string {
    return JSON.stringify(value, (key, nested: unknown) => {
      if (key !== 'pix' || nested === null || typeof nested !== 'object' || !('qr_svg_url' in nested)) {
        return nested;
      }
      return { ...nested, qr_svg_url: `${baseUrl}${String(nested.qr_svg_url)}` };
    });
  }

  static list<Item>(data: readonly Item[]): { result: List<Item> } {
    return { result: { object: 'list', simulation: true, data: [...data] } };
  }
}
