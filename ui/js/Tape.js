import { Dom } from './Dom.js';
import { OrderRail } from './OrderRail.js';
import { Words } from './Words.js';

const PAGE = 500;
const GATHER_MS = 60;
const MAX_ANIMATED = 3;
const ERRORS = {
  timeout: 'Não respondeu em 5 s',
  connection_failed: 'Fora do ar: a conexão falhou',
  interrupted: 'O simulador parou antes da resposta',
};
const CULPRITS = {
  creditou_a_mais: ['charge.paid'],
  cobrou_a_mais: ['charge.created'],
  estornou_a_mais: ['refund.succeeded'],
  saldo_errado: ['refund.succeeded', 'charge.refunded', 'charge.paid'],
};

export class Tape {
  constructor({ list, rail, older = null, latest = null, onOpen = () => {}, onResend = () => {} }) {
    this.list = list;
    this.rail = new OrderRail(rail);
    this.older = older;
    this.latest = latest;
    this.onOpen = onOpen;
    this.onResend = onResend;
    this.reading = 'entregues';
    this.reset();
    older?.addEventListener('click', () => this.showOlder());
    new ResizeObserver(() => this.drawRail()).observe(list);
  }

  reset() {
    this.events = new Map();
    this.deliveries = new Map();
    this.asides = new Map();
    this.culprits = new Map();
    this.dirty = new Set();
    this.rows = new Map();
    this.limit = PAGE;
    this.schedule();
  }

  get isEmpty() {
    return this.events.size + this.asides.size === 0;
  }

  add(line) {
    if (line.kind === 'event') {
      this.events.set(line.event.id, { event: line.event, position: line.seq, at: line.at, deliveries: [] });
      this.touch(line.event.id);
    } else if (line.kind === 'delivery') {
      this.addDelivery(line);
    } else {
      this.asides.set(`a:${line.seq}`, { ...line, position: line.seq });
    }
    this.schedule();
  }

  addDelivery({ delivery, seq, at }) {
    const key = `d:${delivery.id}:${delivery.attempt}`;
    const known = this.deliveries.get(key);
    const isNews = !known || delivery.state === 'sent';
    this.deliveries.set(key, { delivery, position: isNews ? seq : known.position, at: isNews ? at : known.at });
    if (!known) {
      this.events.get(delivery.event_id)?.deliveries.push(key);
    }
    this.touch(delivery.event_id);
  }

  touch(eventId) {
    this.dirty.add(`e:${eventId}`);
    for (const key of this.events.get(eventId)?.deliveries ?? []) {
      this.dirty.add(key);
    }
  }

  eventsOf(chargeId) {
    return [...this.events.values()].filter(({ event: { data: { object } } }) => object.id === chargeId || object.charge_id === chargeId);
  }

  read(reading) {
    this.reading = reading;
    this.schedule();
  }

  showOlder() {
    this.limit += PAGE;
    this.schedule();
  }

  mark(findings) {
    this.culprits = new Map(findings.flatMap(({ reference, kind, message }) => reference.split(', ').map((one) => [one, { kind, message }])));
    for (const eventId of this.events.keys()) {
      this.touch(eventId);
    }
    this.schedule();
  }

  schedule() {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.print();
    }, GATHER_MS);
  }

  visible() {
    const entries = [...this.asides].map(([key, { position }]) => [key, position]);
    for (const [id, { position, deliveries }] of this.events) {
      if (this.reading === 'emitidos' || deliveries.length === 0) {
        entries.push([`e:${id}`, position]);
      } else {
        entries.push(...deliveries.map((key) => [key, this.deliveries.get(key).position]));
      }
    }
    entries.sort((first, second) => second[1] - first[1]);
    return entries.map(([key]) => key);
  }

  print() {
    const all = this.visible();
    const keys = all.slice(0, this.limit);
    const isFirst = this.rows.size === 0;
    const rows = new Map();
    let printed = 0;
    let cursor = this.list.firstElementChild;
    for (const key of keys) {
      const known = this.rows.get(key);
      const isStale = !known || this.dirty.has(key) || known.dataset.reading !== this.reading;
      const row = isStale ? this.row(key) : known;
      if (known && isStale) {
        cursor = cursor === known ? row : cursor;
        this.swap(known, row);
      }
      if (row === cursor) {
        cursor = cursor.nextElementSibling;
      } else {
        this.list.insertBefore(row, cursor);
      }
      if (!known && rows.size === printed) {
        printed += 1;
      }
      rows.set(key, row);
    }
    while (cursor) {
      const next = cursor.nextElementSibling;
      cursor.remove();
      cursor = next;
    }
    this.rows = rows;
    this.dirty.clear();
    this.offerOlder(all.length - keys.length);
    if (printed > 0 && printed <= MAX_ANIMATED && !isFirst) {
      this.feed(keys.slice(0, printed).reduce((height, key) => height + rows.get(key).offsetHeight, 0));
      this.announce(keys[0]);
    }
    this.drawRail();
  }

  swap(old, row) {
    const focused = old.contains(document.activeElement) ? document.activeElement.classList[0] : null;
    old.replaceWith(row);
    if (focused) {
      (row.querySelector(`.${focused}`) ?? row.querySelector('.what'))?.focus({ preventScroll: true });
    }
  }

  offerOlder(hidden) {
    if (!this.older) {
      return;
    }
    this.older.hidden = hidden === 0;
    this.older.textContent = `Ver as ${Math.min(hidden, PAGE)} anteriores`;
  }

  feed(height) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const styles = getComputedStyle(document.documentElement);
    const advance = parseFloat(styles.getPropertyValue('--feed')) * parseFloat(styles.fontSize);
    const steps = Math.max(1, Math.round(height / advance));
    const { parentElement: paper } = this.list;
    paper.getAnimations().forEach((animation) => animation.finish());
    paper.animate([{ transform: `translateY(${-height}px)` }, { transform: 'none' }], {
      duration: Number(styles.getPropertyValue('--print-ms')),
      easing: `steps(${steps})`,
    });
  }

  announce(key) {
    if (this.latest && !key.startsWith('a:')) {
      this.latest.textContent = this.rows.get(key).querySelector('.what')?.textContent ?? '';
    }
  }

  row(key) {
    const row = key.startsWith('a:') ? this.aside(this.asides.get(key)) : this.entry(key);
    row.dataset.reading = this.reading;
    row.dataset.key = key;
    return row;
  }

  aside({ kind, at, clock, attack }) {
    if (kind === 'attack') {
      const isVerdict = attack.message.startsWith('veredito: ');
      const round = attack.round === null ? '' : ` ${attack.round}`;
      const text = isVerdict ? attack.message.slice('veredito: '.length) : `${attack.attack}${round}: ${attack.message}`;
      return Dom.make('li', { class: `entry ${isVerdict ? 'verdict-line' : 'aside'}` }, Dom.make('p', { class: 'paper', text }));
    }
    const text = clock.action === 'mode' ? (clock.mode === 'manual' ? 'relógio congelado' : 'relógio andando') : `relógio foi para ${Words.moment(clock.to)}`;
    return Dom.make('li', { class: 'entry aside' }, Dom.make('p', { class: 'paper', text: `${Words.time(at)} ${text}` }));
  }

  entry(key) {
    const record = this.deliveries.get(key);
    const { event, at, deliveries } = this.events.get(record?.delivery.event_id ?? key.slice(2));
    const all = deliveries.map((one) => this.deliveries.get(one).delivery);
    const shown = record ? [record.delivery] : all;
    const { object } = event.data;
    const culprit = this.culprits.get(object.reference);
    const isCulprit = culprit !== undefined && CULPRITS[culprit.kind].includes(event.type);
    const orders = shown.flatMap(({ delivery_order: order }) => (order === null ? [] : order));
    const stamps = [...new Set(shown.flatMap((delivery) => this.stamps(delivery, all, event)))];
    if (all.length === 0) {
      stamps.push('SEM DESTINO');
    }

    return Dom.make(
      'li',
      { class: `entry${isCulprit ? ' culprit' : ''}`, data: { event: event.id, type: event.type } },
      Dom.make(
        'div',
        { class: 'paper' },
        Dom.make('span', { class: 'place', 'aria-hidden': 'true', text: String(event.sequence) }),
        Dom.make(
          'p',
          { class: 'meta' },
          Dom.make('time', { datetime: record?.at ?? at, text: Words.time(record?.at ?? at) }),
          Dom.make('span', { text: `emitido ${event.sequence}${orders.length > 0 ? `, entregue ${orders.join(' e ')}` : ''}` }),
        ),
        Dom.make(
          'button',
          { class: 'what', type: 'button', 'aria-haspopup': 'dialog', on: { click: () => this.onOpen(object) } },
          Dom.make('strong', { text: Words.event(event.type) }),
          Dom.make('span', { text: Words.money(Words.amount(event.type, object)) }),
        ),
        Dom.make('p', { class: 'reference', text: object.reference }),
        (stamps.length > 0 || isCulprit) &&
          Dom.make(
            'ul',
            { class: 'stamps' },
            ...stamps.map((text) => Dom.make('li', { class: 'stamp', text })),
            isCulprit && Dom.make('li', { class: 'stamp solid', text: `AQUI: ${culprit.message}` }),
          ),
      ),
      Dom.make('div', { class: 'answer' }, ...(all.length === 0 ? [Dom.make('p', { text: 'Nenhum endereço de aviso estava ligado.' })] : shown.flatMap((delivery) => this.answer(delivery, all)))),
    );
  }

  stamps({ anomalies, attempt, due_at: due, endpoint_id: endpoint, status }, all, event) {
    const copies = new Set(all.filter((delivery) => delivery.endpoint_id === endpoint).map(({ id }) => id)).size;
    const words = {
      duplicate: `DUPLICADO ×${copies}`,
      delayed: `ATRASADO ${Words.duration(Date.parse(due) - Date.parse(event.created_at))}`,
      reordered: 'FORA DE ORDEM',
      dropped: 'NÃO ENVIADO',
      retry: `NOVA TENTATIVA ${attempt}/4`,
    };
    return [...anomalies.map((anomaly) => words[anomaly]), ...(status === 401 ? ['ASSINATURA RECUSADA'] : [])];
  }

  answer(delivery, all) {
    const { id, attempt, state, status, error, duration_ms: duration, due_at: due, response_body: body } = delivery;
    const words = {
      planned: `Sai às ${Words.time(due)}`,
      held: 'Retido pelo ataque',
      sent: 'Esperando a resposta',
      ok: `Aceitou com status ${status} em ${duration} ms`,
      failed: ERRORS[error] ?? (status === 401 ? 'Recusou a assinatura, status 401' : `Recusou com status ${status}`),
      dropped: 'Nunca saiu',
    };
    const isLast = !all.some((other) => other.id === id && other.attempt > attempt);
    const canResend = isLast && ['ok', 'failed', 'dropped'].includes(state);
    return [
      Dom.make('p', { text: words[state] }),
      body ? Dom.make('q', { text: body }) : null,
      canResend && Dom.make('button', { class: 'resend', type: 'button', on: { click: () => this.onResend(id) } }, Dom.icon('rotate-cw'), 'Reenviar'),
    ];
  }

  drawRail() {
    const isDelivered = this.reading === 'entregues';
    const links = [];
    for (const [key, row] of this.rows) {
      const record = this.deliveries.get(key);
      const event = this.events.get(record?.delivery.event_id ?? key.slice(2));
      if (!event) {
        continue;
      }
      const { sequence, type } = event.event;
      const base = { row, order: sequence, group: String(sequence), label: String(sequence), name: Words.shortEvent(type), near: '', isCut: true };
      if (isDelivered) {
        const order = record?.delivery.delivery_order ?? null;
        links.push({ ...base, near: String(order ?? ''), isCut: order === null });
        continue;
      }
      const sent = event.deliveries.map((one) => this.deliveries.get(one)).filter(({ delivery }) => delivery.delivery_order !== null);
      if (sent.length === 0) {
        links.push({ ...base, order: event.position, group: key, label: '-', name: 'não saiu' });
      }
      for (const { delivery, position } of sent) {
        links.push({ ...base, order: position, group: `${delivery.id}:${delivery.attempt}`, label: String(delivery.delivery_order), near: String(sequence), isCut: false });
      }
    }
    this.rail.draw(links);
  }
}
