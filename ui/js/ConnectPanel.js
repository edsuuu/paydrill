import { Dom } from './Dom.js';

export class ConnectPanel {
  constructor({ api, host, onChange }) {
    this.api = api;
    this.host = host;
    this.onChange = onChange;
    this.shown = null;
  }

  show({ endpoints }) {
    const seen = JSON.stringify(endpoints);
    if (seen === this.shown) {
      return;
    }
    this.shown = seen;
    this.said = Dom.make('p', { class: 'said', role: 'status', hidden: true });
    this.host.replaceChildren(
      Dom.make('h2', { text: 'o seu sistema' }),
      ...(endpoints.length === 0 ? [this.form()] : endpoints.map((endpoint) => this.endpoint(endpoint))),
      this.said,
    );
  }

  endpoint({ id, url }) {
    return Dom.make(
      'div',
      { class: 'endpoint' },
      Dom.make('code', {}, ...url.split(/(?<=[^:/]\/)/).flatMap((part) => [part, Dom.make('wbr')])),
      Dom.make(
        'button',
        { class: 'key icon-only', type: 'button', 'aria-label': `Parar de avisar ${url}`, on: { click: () => this.send(() => this.api.delete(`/v1/webhook_endpoints/${id}`)) } },
        Dom.icon('x'),
      ),
    );
  }

  form() {
    const url = Dom.make('input', { type: 'url', placeholder: 'http://127.0.0.1:8000/webhooks/paydrill', autocomplete: 'off', required: true });
    const submit = (event) => {
      event.preventDefault();
      void this.send(() => this.api.create('/v1/webhook_endpoints', { url: url.value.trim() }));
    };
    return Dom.make(
      'form',
      { novalidate: true, on: { submit } },
      Dom.field('Para onde mandar os avisos', url),
      Dom.make('button', { class: 'key', type: 'submit' }, Dom.icon('plus'), 'Ligar'),
    );
  }

  async send(request) {
    try {
      await request();
      this.onChange();
    } catch (error) {
      this.said.hidden = false;
      Dom.say(this.said, error.message, true);
    }
  }
}
