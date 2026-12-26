import { Dom } from './Dom.js';
import { Words } from './Words.js';

export class ChargeForm {
  constructor({ api, drawer }) {
    this.api = api;
    this.amount = Dom.make('input', { name: 'amount', inputmode: 'decimal', autocomplete: 'off', required: true, value: '49,90' });
    this.reference = Dom.make('input', { name: 'reference', autocomplete: 'off', required: true, maxlength: 255 });
    this.card = Dom.make('select', { name: 'card' });
    this.cardField = Dom.field('Cartão de teste', this.card);
    this.cardField.hidden = true;
    this.said = Dom.make('p', { class: 'said', role: 'status' });
    this.form = Dom.make(
      'form',
      { class: 'form', novalidate: true, on: { submit: (event) => this.submit(event), change: () => this.toggleCard() } },
      Dom.make(
        'fieldset',
        { class: 'pick' },
        Dom.make('legend', { text: 'Como o cliente paga' }),
        ChargeForm.method('pix', 'Pix', true),
        ChargeForm.method('card', 'Cartão', false),
      ),
      ChargeForm.sized('third', Dom.field('Valor em reais', this.amount)),
      ChargeForm.sized('third', Dom.field('Referência do pedido', this.reference)),
      ChargeForm.sized('third', this.cardField),
      Dom.make('div', { class: 'row' }, Dom.make('button', { class: 'key main', type: 'submit', text: 'Cobrar' })),
      this.said,
    );
    drawer.append(Dom.make('h2', { text: 'Nova cobrança' }), this.form);
  }

  async open(charges) {
    if (this.reference.value === '') {
      this.reference.value = `pedido-${charges + 1}`;
    }
    this.amount.focus();
    if (this.card.options.length > 0) {
      return;
    }
    try {
      const { data } = await this.api.get('/_sim/cards');
      this.card.replaceChildren(...data.map(({ token, description }) => Dom.make('option', { value: token, text: description })));
    } catch (error) {
      Dom.say(this.said, error.message, true);
    }
  }

  get method() {
    return new FormData(this.form).get('method');
  }

  toggleCard() {
    this.cardField.hidden = this.method !== 'card';
  }

  async submit(event) {
    event.preventDefault();
    const amount = Words.cents(this.amount.value);
    const reference = this.reference.value.trim();
    if (!amount) {
      Dom.say(this.said, 'escreva o valor assim: 49,90.', true);
      this.amount.focus();
      return;
    }
    if (reference === '') {
      Dom.say(this.said, 'a cobrança precisa da referência do pedido.', true);
      this.reference.focus();
      return;
    }
    const { method } = this;
    try {
      const charge = await this.api.create('/v1/charges', { method, amount, reference, ...(method === 'card' && { card_token: this.card.value }) });
      Dom.say(this.said, `Cobrança de ${Words.money(charge.amount)} criada para ${charge.reference}.`);
      this.reference.value = '';
    } catch (error) {
      Dom.say(this.said, error.message, true);
    }
  }

  static method(value, text, checked) {
    return Dom.make('label', {}, Dom.make('input', { type: 'radio', name: 'method', value, checked }), text);
  }

  static sized(size, field) {
    field.classList.add(size);
    return field;
  }
}
