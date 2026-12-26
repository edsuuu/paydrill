import { Dom } from './Dom.js';
import { Words } from './Words.js';

const STEPS = [
  ['1m', '+1 min'],
  ['1h', '+1 h'],
  ['1d', '+1 dia'],
  ['1mo', '+1 mês'],
];

export class ClockPanel {
  constructor({ api, screen, drawer, onState }) {
    this.api = api;
    this.onState = onState;
    this.time = Dom.make('time');
    this.mode = Dom.make('span', { id: 'mode' });
    screen.append(this.time, this.mode);

    this.freezer = Dom.key('Congelar', () => this.send('/_sim/clock', { mode: this.clock.mode === 'auto' ? 'manual' : 'auto' }));
    this.next = Dom.make('p', { class: 'hint' });
    this.said = Dom.make('p', { class: 'said', role: 'status' });
    drawer.append(
      Dom.make('h2', { text: 'Relógio do simulador' }),
      Dom.make(
        'div',
        { class: 'form' },
        Dom.make('div', { class: 'row' }, ...STEPS.map(([advance, text]) => Dom.key(text, () => this.send('/_sim/clock', { advance }))), this.freezer),
        this.next,
        Dom.make(
          'div',
          { class: 'row' },
          Dom.make('button', { class: 'key', type: 'button', on: { click: () => this.download() } }, Dom.icon('download'), 'Baixar diário'),
          Dom.make('button', { class: 'key', type: 'button', on: { click: () => this.restart() } }, Dom.icon('trash-2'), 'Recomeçar a sessão'),
        ),
        this.said,
      ),
    );
    setInterval(() => this.tick(), 1_000);
  }

  show({ clock, seed }) {
    this.clock = clock;
    this.seed = seed;
    this.readAt = performance.now();
    this.mode.textContent = clock.mode === 'auto' ? 'andando' : 'congelado';
    this.freezer.textContent = clock.mode === 'auto' ? 'Congelar' : 'Soltar';
    const next = clock.next_timer_at === null ? 'Nada marcado para acontecer.' : `Próximo acontecimento: ${Words.moment(clock.next_timer_at)}.`;
    this.next.textContent = clock.mode === 'auto' ? next : `${next} Com o relógio congelado, os avisos só saem quando você avança.`;
    this.tick();
  }

  tick() {
    if (!this.clock) {
      return;
    }
    const passed = this.clock.mode === 'auto' ? performance.now() - this.readAt : 0;
    const now = new Date(Date.parse(this.clock.now) + passed);
    this.time.dateTime = now.toISOString();
    this.time.textContent = `${now.toLocaleDateString('pt-BR')} ${now.toLocaleTimeString('pt-BR')}`;
  }

  async send(path, body) {
    try {
      this.onState(await this.api.post(path, body));
      Dom.say(this.said, '');
    } catch (error) {
      Dom.say(this.said, error.message, true);
    }
  }

  restart() {
    if (confirm('Recomeçar apaga a fita e, se o simulador foi aberto com --journal, também o diário gravado. Continuar?')) {
      void this.send('/_sim/reset', {});
    }
  }

  async download() {
    try {
      const url = URL.createObjectURL(await this.api.journal());
      Dom.make('a', { href: url, download: `paydrill-${this.seed}.jsonl` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
      Dom.say(this.said, 'Diário baixado.');
    } catch (error) {
      Dom.say(this.said, error.message, true);
    }
  }
}
