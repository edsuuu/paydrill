import { Dom } from './Dom.js';

const PROFILES = {
  ordenado: ['em ordem', { duplicate: 1, duplicate_chance: 0, delay_chance: 0, reorder_window_ms: 0, drop: 0 }],
  duplicado: ['em dobro', { duplicate: 2, duplicate_chance: 1, delay_chance: 0, reorder_window_ms: 0, drop: 0 }],
  atrasado: ['com atraso de 30 s', { duplicate: 1, duplicate_chance: 0, delay_chance: 1, reorder_window_ms: 0, drop: 0 }],
  'fora-de-ordem': ['fora de ordem', { duplicate: 1, duplicate_chance: 0, delay_chance: 0, reorder_window_ms: 5_000, drop: 0 }],
  nunca: ['nunca saem', { duplicate: 1, duplicate_chance: 0, delay_chance: 0, reorder_window_ms: 0, drop: 1 }],
  caos: ['caos', { duplicate: 2, duplicate_chance: 0.25, delay_chance: 0.25, reorder_window_ms: 5_000, drop: 0.15 }],
};

export class ProfilePanel {
  constructor({ api, screen, keys, onState, onError }) {
    this.api = api;
    this.keys = keys;
    this.onState = onState;
    this.onError = onError;
    this.select = Dom.make(
      'select',
      { on: { change: () => this.choose(this.select.value) } },
      ...Object.entries(PROFILES).map(([value, [text]]) => Dom.make('option', { value, text })),
      Dom.make('option', { value: '', text: 'perfil próprio', disabled: true, hidden: true }),
    );
    screen.append(Dom.make('label', {}, 'avisos', this.select));
    for (const key of keys) {
      key.addEventListener('click', () => this.choose(key.getAttribute('aria-pressed') === 'true' ? 'ordenado' : key.dataset.profile));
    }
  }

  show({ profile }) {
    const name = ProfilePanel.nameOf(profile);
    this.select.value = name ?? '';
    for (const key of this.keys) {
      key.setAttribute('aria-pressed', String(key.dataset.profile === name));
    }
  }

  async choose(name) {
    try {
      this.onState(await this.api.put('/_sim/profile', { name }));
    } catch (error) {
      this.onError(error);
    }
  }

  static nameOf(profile) {
    return Object.keys(PROFILES).find((name) => Object.entries(PROFILES[name][1]).every(([field, value]) => profile[field] === value));
  }
}
