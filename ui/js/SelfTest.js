import { Dom } from './Dom.js';

export class SelfTest {
  constructor(host) {
    this.host = host;
  }

  show({ version, seed, url, clock, endpoints }) {
    const facts = [
      ['versão', version],
      ['semente', String(seed)],
      ['relógio', clock.mode === 'auto' ? 'andando' : 'congelado'],
      ['destino dos avisos', endpoints.length === 0 ? 'nenhum' : String(endpoints.length)],
      ['papel', 'ok'],
    ];
    const command = [
      `curl ${url}/v1/charges \\`,
      '  -H "Authorization: Bearer $PAYDRILL_API_KEY" \\',
      '  -H "Content-Type: application/json" \\',
      `  -d '{"method":"pix","amount":4990,"reference":"pedido-1"}'`,
    ].join('\n');
    this.host.replaceChildren(
      Dom.make(
        'div',
        { class: 'slip' },
        Dom.make(
          'div',
          { class: 'paper' },
          Dom.make('h2', { text: 'Autoteste' }),
          Dom.make('dl', {}, ...facts.map(([name, value]) => Dom.make('div', {}, Dom.make('dt', { text: name }), Dom.make('dd', { text: value })))),
          Dom.make('p', { text: 'A fita está em branco. Aperte 1 para criar a primeira cobrança.' }),
        ),
        Dom.make('div', { class: 'tear', 'aria-hidden': 'true' }),
      ),
      Dom.make('div', { class: 'side' }, Dom.make('p', { text: 'Ou crie do terminal, com a api_key que o paydrill mostrou ao subir:' }), Dom.make('pre', { tabindex: '0', text: command })),
    );
  }
}
