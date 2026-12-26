import { Dom } from './Dom.js';

const ATTACKS = {
  'aviso-duplicado': 'Mesmo aviso várias vezes',
  'aviso-fora-de-ordem': 'Estorno avisado antes do pagamento',
  'cobranca-dupla': 'Vários checkouts iguais ao mesmo tempo',
  'estorno-duplo': 'Vários estornos iguais ao mesmo tempo',
};
const RESULTS = {
  0: 'Nenhuma duplicidade',
  1: 'Achado',
  2: 'Inconclusivo',
};
const VERDICT = 'veredito: ';

export class AttackPanel {
  constructor({ api, drawer, onRunning, onReport }) {
    this.api = api;
    this.onRunning = onRunning;
    this.onReport = onReport;
    this.headers = Dom.make('div', { class: 'form headers' });
    this.said = Dom.make('p', { class: 'said', role: 'status' });
    this.report = Dom.make('div', { class: 'report', 'aria-live': 'polite' });
    this.go = Dom.make('button', { class: 'key main', type: 'submit', text: 'Atacar' });
    this.form = Dom.make('form', { class: 'form', novalidate: true, on: { submit: (event) => this.submit(event) } }, ...this.fields());
    drawer.append(Dom.make('h2', { text: 'Atacar o seu sistema' }), this.form, this.report);
  }

  fields() {
    const text = (name, label, value, size, hint) => {
      const field = Dom.field(label, Dom.make('input', { name, value, autocomplete: 'off', spellcheck: 'false' }), hint);
      field.classList.add(size);
      return field;
    };
    const area = (name, label, value) => {
      const field = Dom.field(label, Dom.make('textarea', { name, spellcheck: 'false' }));
      field.querySelector('textarea').value = value;
      field.classList.add('half');
      return field;
    };
    return [
      Dom.make('p', {
        class: 'hint',
        text: 'O ataque cria pedidos de teste no seu sistema local e lê a sonda dele para saber o que foi creditado. Marcadores aceitos: {{run}}, {{reference}} e {{partial}}.',
      }),
      text('target', 'Endereço do seu sistema', 'http://127.0.0.1:4493', 'half'),
      text('probe', 'Caminho da sonda', '/paydrill/probe', 'half'),
      text('checkout', 'Caminho do checkout', '/checkout', 'half'),
      text('refund', 'Caminho do estorno', '/orders/{{reference}}/refund', 'half', 'Vazio deixa o estorno em dobro de fora.'),
      area('checkoutBody', 'Corpo do checkout, em JSON', '{"cart":"{{run}}","method":"card"}'),
      area('refundBody', 'Corpo do estorno, em JSON', '{"amount":"{{partial}}","request_id":"{{run}}"}'),
      text('rounds', 'Rodadas de cada ataque', '30', 'quarter'),
      text('parallel', 'Pedidos ao mesmo tempo', '8', 'quarter'),
      text('settle_ms', 'Espera parada, em ms', '250', 'quarter'),
      text('wait_ms', 'Espera máxima, em ms', '5000', 'quarter'),
      Dom.make(
        'fieldset',
        { class: 'pick' },
        Dom.make('legend', { text: 'O que tentar' }),
        ...Object.entries(ATTACKS).map(([value, label]) => Dom.make('label', {}, Dom.make('input', { type: 'checkbox', name: 'attacks', value, checked: true }), label)),
      ),
      this.headers,
      Dom.make(
        'div',
        { class: 'row' },
        this.go,
        Dom.make('button', { class: 'key', type: 'button', on: { click: () => this.addHeader() } }, Dom.icon('plus'), 'Cabeçalho'),
      ),
      this.said,
    ];
  }

  addHeader() {
    const row = Dom.make(
      'div',
      { class: 'header-row' },
      Dom.field('Nome do cabeçalho', Dom.make('input', { name: 'headerName', placeholder: 'Authorization', autocomplete: 'off', spellcheck: 'false' })),
      Dom.field('Valor, que não aparece de volta', Dom.make('input', { name: 'headerValue', type: 'password', autocomplete: 'new-password' })),
      Dom.make('button', { class: 'key icon-only', type: 'button', 'aria-label': 'Tirar este cabeçalho', on: { click: () => row.remove() } }, Dom.icon('trash-2')),
    );
    this.headers.append(row);
    row.querySelector('input').focus();
  }

  config() {
    const data = new FormData(this.form);
    const text = (name) => String(data.get(name)).trim();
    const names = data.getAll('headerName');
    const pairs = data.getAll('headerValue').flatMap((value, index) => (names[index] === '' ? [] : [[names[index], value]]));
    const headers = pairs.length > 0 ? { headers: Object.fromEntries(pairs) } : {};
    return {
      target: text('target'),
      checkout: { path: text('checkout'), body: AttackPanel.json(text('checkoutBody'), 'Corpo do checkout'), ...headers },
      ...(text('refund') !== '' && { refund: { path: text('refund'), body: AttackPanel.json(text('refundBody'), 'Corpo do estorno'), ...headers } }),
      probe: { path: text('probe'), ...headers },
      ...Object.fromEntries(['rounds', 'parallel', 'settle_ms', 'wait_ms'].map((name) => [name, Number(text(name))])),
      attacks: data.getAll('attacks'),
    };
  }

  async submit(event) {
    event.preventDefault();
    try {
      const report = await this.api.post('/_sim/attack', { config: this.config() });
      Dom.say(this.said, '');
      this.show(report);
    } catch (error) {
      Dom.say(this.said, error.message, true);
    }
  }

  /** Vale também para o ataque começado pelo terminal: quem avisa é a fita. */
  async follow({ attack_id: id, message }) {
    this.onRunning(!message.startsWith(VERDICT));
    if (this.asking) {
      this.isStale = true;
      return;
    }
    this.asking = true;
    try {
      this.show(await this.api.get(`/_sim/attack/${id}`));
    } catch {
      this.onRunning(false);
    }
    this.asking = false;
    if (this.isStale) {
      this.isStale = false;
      await this.follow({ attack_id: id, message });
    }
  }

  clear() {
    this.report.replaceChildren();
    this.onRunning(false);
  }

  show(report) {
    const isRunning = report.state === 'running';
    const passed = report.preflight.length > 0 && report.preflight.every(({ ok }) => ok);
    this.onRunning(isRunning);
    this.go.disabled = isRunning;
    this.report.replaceChildren(
      Dom.make('p', {
        class: 'verdict',
        data: { code: String(report.exit_code) },
        text: isRunning ? 'Atacando. Cada rodada sai na fita.' : `${RESULTS[report.exit_code]}. ${AttackPanel.rest(report.verdict)}`,
      }),
      !isRunning && report.exit_code === 2 ? Dom.make('p', { text: AttackPanel.advice(report) }) : '',
      Dom.make(
        'ul',
        { class: 'results', 'aria-label': 'Conferência' },
        ...report.preflight.map(({ step, ok, message }) => Dom.make('li', {}, Dom.make('strong', { text: `${step}: ${ok ? 'passou' : 'parou aqui'}` }), Dom.make('span', { text: message }))),
      ),
      passed ? Dom.make('ul', { class: 'results', 'aria-label': 'Resultados' }, ...report.results.map((result) => AttackPanel.result(result))) : '',
      Dom.make('p', { class: 'hint', text: report.repeat }),
    );
    if (!isRunning) {
      this.onReport(report);
    }
  }

  static result({ attack, state, reason, rounds, findings, inconclusive }) {
    if (state === 'not_configured') {
      return Dom.make('li', {}, Dom.make('strong', { text: `${ATTACKS[attack]}: não configurado` }), Dom.make('span', { text: reason }));
    }
    const [finding] = findings;
    const [doubt] = inconclusive;
    const outcome = finding ? `achado em ${findings.length} de ${rounds} rodadas` : doubt ? `sem conclusão em ${inconclusive.length} de ${rounds} rodadas` : `nada em dobro em ${rounds} rodadas`;
    return Dom.make(
      'li',
      {},
      Dom.make('strong', { text: `${ATTACKS[attack]}: ${outcome}` }),
      finding ? Dom.make('span', { text: `Rodada ${finding.round}, pedido ${finding.reference}: ${finding.message}.` }) : null,
      doubt ? Dom.make('span', { text: `Rodada ${doubt.round}: ${doubt.reason}.` }) : null,
    );
  }

  /** O veredito já começa pelo resultado; aqui fica só o que vem depois dele. */
  static rest(verdict) {
    const text = verdict.replace(/^Inconclusivo: /, '').replace(/^Nenhuma duplicidade em /, 'Foram ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  static advice(report) {
    const failed = report.preflight.find(({ ok }) => !ok);
    return failed
      ? 'O que fazer: acerte o ponto em que a conferência parou e ataque de novo. Nenhuma rajada saiu.'
      : 'O que fazer: aumente a espera máxima, confira se o seu sistema processa os avisos e ataque de novo.';
  }

  static json(text, name) {
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`"${name}" não é um JSON válido.`);
    }
  }
}
