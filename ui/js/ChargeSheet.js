import { Dom } from './Dom.js';
import { Words } from './Words.js';

export class ChargeSheet {
  constructor({ api, dialog, tape }) {
    this.api = api;
    this.dialog = dialog;
    this.tape = tape;
    this.chargeId = null;
    dialog.addEventListener('close', () => {
      this.chargeId = null;
    });
  }

  async open(resource) {
    this.chargeId = await this.api.chargeOf(resource);
    await this.load();
    if (!this.dialog.open) {
      this.dialog.showModal();
    }
    this.title.focus();
  }

  /** A fita andou: a segunda via aberta acompanha, menos enquanto alguém digita nela. */
  async follow({ data: { object } }) {
    const isMine = this.chargeId !== null && [object.id, object.charge_id].includes(this.chargeId);
    if (isMine && document.activeElement?.tagName !== 'INPUT') {
      await this.load().catch(() => {});
    }
  }

  async load() {
    const id = this.chargeId;
    const [charge, { data: disputes }] = await Promise.all([this.api.get(`/v1/charges/${id}`), this.api.get(`/v1/disputes?charge_id=${id}`)]);
    if (id !== this.chargeId) {
      return;
    }
    const hadFocus = this.dialog.contains(document.activeElement);
    this.dialog.replaceChildren(this.sheet(charge, disputes.find(({ status }) => status === 'open')));
    if (hadFocus) {
      this.title.focus();
    }
  }

  sheet(charge, dispute) {
    this.title = Dom.make('h2', { id: 'receipt-title', tabindex: '-1' }, 'Segunda via de ', Dom.make('span', { text: charge.reference }));
    this.said = Dom.make('p', { class: 'said', role: 'status' });
    return Dom.make(
      'div',
      { class: 'sheet' },
      Dom.make(
        'header',
        {},
        this.title,
        Dom.make('button', { class: 'key icon-only', type: 'button', 'aria-label': 'Fechar', on: { click: () => this.dialog.close() } }, Dom.icon('x')),
      ),
      ChargeSheet.facts(charge),
      charge.pix && charge.status === 'pending' && this.pix(charge),
      Dom.make(
        'section',
        {},
        Dom.make('h3', { text: 'Linha do tempo' }),
        Dom.make(
          'ol',
          { class: 'steps' },
          ...this.tape.eventsOf(charge.id).map(({ event }) =>
            Dom.make('li', {}, Dom.make('span', { text: Words.event(event.type) }), Dom.make('time', { datetime: event.created_at, text: Words.moment(event.created_at) })),
          ),
        ),
      ),
      Dom.make('fieldset', { class: 'actions lock', 'aria-label': 'Ações' }, ...this.actions(charge, dispute)),
      this.said,
    );
  }

  static facts(charge) {
    const facts = [
      ['Valor', Words.money(charge.amount)],
      ['Estado', Words.status(charge.status)],
      charge.decline_reason && ['Motivo', Words.decline(charge.decline_reason)],
      charge.amount_refunded > 0 && ['Estornado', Words.money(charge.amount_refunded)],
      ['Forma de pagamento', charge.method === 'pix' ? 'Pix' : 'Cartão de teste'],
      ['Cobrança', charge.id],
    ];
    return Dom.make('dl', {}, ...facts.filter(Boolean).map(([name, value]) => Dom.make('div', {}, Dom.make('dt', { text: name }), Dom.make('dd', { text: value }))));
  }

  pix({ pix }) {
    return Dom.make(
      'section',
      {},
      Dom.make('img', { class: 'qr', src: new URL(pix.qr_svg_url).pathname, width: 192, height: 192, alt: 'QR do Pix de teste; nenhum banco aceita' }),
      Dom.make('p', { class: 'copy', text: pix.copy_paste }),
      Dom.make('button', { class: 'key', type: 'button', on: { click: () => this.copy(pix.copy_paste) } }, Dom.icon('copy'), 'Copiar o código'),
    );
  }

  actions({ id, status, method, amount, amount_refunded: refunded }, dispute) {
    const act = (text, path, body, isMain = false) => Dom.key(text, () => this.act(() => this.api.post(path, body)), isMain ? { class: 'key main' } : {});
    if (status === 'pending') {
      return [act('Pagar', `/_sim/charges/${id}/pay`, {}, true), Dom.key('Cancelar a cobrança', () => this.act(() => this.api.create(`/v1/charges/${id}/cancel`, {})))];
    }
    if (status === 'in_review') {
      return [act('Aprovar', `/_sim/charges/${id}/review`, { outcome: 'paid' }, true), act('Recusar', `/_sim/charges/${id}/review`, { outcome: 'declined' })];
    }
    if (status === 'disputed' && dispute) {
      return [act('Ganhar a contestação', `/_sim/disputes/${dispute.id}/resolve`, { outcome: 'won' }, true), act('Perder a contestação', `/_sim/disputes/${dispute.id}/resolve`, { outcome: 'lost' })];
    }
    if (!['paid', 'partially_refunded'].includes(status)) {
      return [Dom.make('p', { text: 'Esta cobrança já terminou.' })];
    }
    return [this.refundForm(id, amount - refunded), ...(method === 'card' ? [act('Contestar', `/_sim/charges/${id}/dispute`, {})] : [])];
  }

  refundForm(id, balance) {
    const field = Dom.make('input', { inputmode: 'decimal', autocomplete: 'off', value: (balance / 100).toFixed(2).replace('.', ',') });
    const submit = (event) => {
      event.preventDefault();
      const amount = Words.cents(field.value);
      if (!amount) {
        Dom.say(this.said, 'escreva o valor assim: 10,00.', true);
        return;
      }
      void this.act(() => this.api.create('/v1/refunds', { charge_id: id, amount }));
    };
    return Dom.make(
      'form',
      { class: 'actions', on: { submit } },
      Dom.field('Quanto estornar, em reais', field, `Até ${Words.money(balance)}.`),
      Dom.make('button', { class: 'key main', type: 'submit', text: 'Estornar' }),
    );
  }

  async act(send) {
    try {
      await send();
      await this.load();
    } catch (error) {
      Dom.say(this.said, error.message, true);
    }
  }

  async copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      Dom.say(this.said, 'Código copiado.');
    } catch {
      Dom.say(this.said, 'o navegador não deixou copiar. Selecione o código e copie.', true);
    }
  }
}
