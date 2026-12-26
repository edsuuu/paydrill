export class SimApi {
  constructor(base = '') {
    this.base = base;
    this.apiKey = '';
  }

  async state() {
    const state = await this.call('GET', '/_sim/state');
    this.apiKey = state.api_key;
    return state;
  }

  get(path) {
    return this.call('GET', path);
  }

  post(path, body = {}) {
    return this.call('POST', path, body);
  }

  put(path, body) {
    return this.call('PUT', path, body);
  }

  delete(path) {
    return this.call('DELETE', path);
  }

  create(path, body) {
    return this.call('POST', path, body, { 'Idempotency-Key': `tela-${Date.now()}-${Math.random().toString(36).slice(2)}` });
  }

  async chargeOf(resource) {
    if (resource.object === 'charge') {
      return resource.id;
    }
    if (resource.object === 'subscription') {
      return (await this.get(`/v1/subscriptions/${resource.id}`)).latest_charge_id;
    }
    return resource.charge_id;
  }

  async journal() {
    return (await this.send('GET', '/_sim/journal')).blob();
  }

  follow({ onLine, onReset, onOpen, onLost }) {
    const renew = () => {
      this.apiKey = '';
      onReset();
    };
    const source = new EventSource(`${this.base}/_sim/stream?after=0`);
    source.addEventListener('open', onOpen);
    source.addEventListener('message', ({ data }) => onLine(JSON.parse(data)));
    source.addEventListener('reset', renew);
    source.addEventListener('error', () => {
      onLost();
      if (source.readyState === EventSource.CLOSED) {
        setTimeout(() => {
          renew();
          this.follow({ onLine, onReset, onOpen, onLost });
        }, 1_000);
      }
    });
  }

  async call(method, path, body, headers) {
    return (await this.send(method, path, body, headers)).json();
  }

  /** A linha da fita pode chegar antes da chave: quem abre a primeira busca a chave antes. */
  async send(method, path, body, headers = {}) {
    if (!this.apiKey && path.startsWith('/v1/')) {
      await this.state();
    }
    const response = await fetch(this.base + path, {
      method,
      headers: {
        ...(this.apiKey && { Authorization: `Bearer ${this.apiKey}` }),
        ...(method !== 'GET' && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(body && { body: JSON.stringify(body) }),
    }).catch(() => {
      throw new Error('o simulador não respondeu.');
    });
    if (!response.ok) {
      const refusal = await response.json().catch(() => null);
      throw new Error(refusal?.error?.message ?? `o simulador respondeu ${response.status}.`);
    }
    return response;
  }
}
