import { AttackPanel } from './AttackPanel.js';
import { ChargeForm } from './ChargeForm.js';
import { ChargeSheet } from './ChargeSheet.js';
import { ClockPanel } from './ClockPanel.js';
import { ConnectPanel } from './ConnectPanel.js';
import { Dom } from './Dom.js';
import { ProfilePanel } from './ProfilePanel.js';
import { SelfTest } from './SelfTest.js';
import { SimApi } from './SimApi.js';
import { Tape } from './Tape.js';

const REFRESH_MS = 150;

export class App {
  constructor() {
    const find = (id) => document.getElementById(id);
    const screen = find('screen');
    const onState = (state) => this.show(state);
    const onError = (error) => Dom.say(this.notice, error.message, true);
    this.api = new SimApi();
    this.notice = find('notice');
    this.attackSign = Dom.make('strong', { id: 'attack-sign', text: 'ataque', hidden: true });
    screen.append(this.attackSign);
    this.tape = new Tape({
      list: find('lines'),
      rail: find('rail'),
      older: find('older'),
      latest: find('latest'),
      onOpen: (resource) => this.sheet.open(resource).catch(onError),
      onResend: (id) => this.api.post(`/_sim/deliveries/${id}/resend`).then(() => Dom.say(this.notice, ''), onError),
    });
    this.sheet = new ChargeSheet({ api: this.api, dialog: find('receipt'), tape: this.tape });
    this.clock = new ClockPanel({ api: this.api, screen, drawer: find('drawer-clock'), onState });
    this.profile = new ProfilePanel({ api: this.api, screen, keys: [...document.querySelectorAll('[data-profile]')], onState, onError });
    this.charge = new ChargeForm({ api: this.api, drawer: find('drawer-charge') });
    this.attack = new AttackPanel({
      api: this.api,
      drawer: find('drawer-attack'),
      onRunning: (isRunning) => this.signalAttack(isRunning),
      onReport: ({ results }) => this.tape.mark(results.flatMap(({ findings }) => findings)),
    });
    this.connect = new ConnectPanel({ api: this.api, host: find('connect'), onChange: () => this.refresh() });
    this.selfTest = new SelfTest(find('selftest'));
    this.bindKeys(find('keys'));
    this.bindReadings(find('readings'));
    this.lock(true);
  }

  start() {
    this.api.follow({
      onLine: (line) => this.receive(line),
      onOpen: () => this.refresh(),
      onLost: () => this.lose(),
      onReset: () => {
        this.tape.reset();
        this.attack.clear();
        this.refresh();
      },
    });
  }

  receive(line) {
    this.tape.add(line);
    if (line.kind === 'attack') {
      void this.attack.follow(line.attack);
    }
    if (line.kind === 'event') {
      void this.sheet.follow(line.event);
    }
    this.refresh();
  }

  refresh() {
    this.pending ??= setTimeout(async () => {
      this.pending = undefined;
      try {
        this.show(await this.api.state());
        this.lock(false);
      } catch {
        this.lose();
      }
    }, REFRESH_MS);
  }

  show(state) {
    this.state = state;
    document.getElementById('session').textContent = `Semente ${state.seed}, ${new URL(state.url).host}`;
    this.clock.show(state);
    this.profile.show(state);
    this.connect.show(state);
    const isEmpty = this.tape.isEmpty && state.counts.events === 0;
    if (isEmpty) {
      this.selfTest.show(state);
    }
    document.getElementById('selftest').hidden = !isEmpty;
    document.getElementById('blank').hidden = isEmpty || !this.tape.isEmpty;
  }

  lose() {
    this.lock(true);
    document.getElementById('offline').hidden = false;
  }

  lock(isLocked) {
    for (const group of document.querySelectorAll('.lock')) {
      group.disabled = isLocked;
    }
    document.body.classList.toggle('locked', isLocked);
    if (!isLocked) {
      document.getElementById('offline').hidden = true;
    }
  }

  signalAttack(isRunning) {
    document.body.classList.toggle('attacking', isRunning);
    this.attackSign.hidden = !isRunning;
  }

  bindKeys(group) {
    const keys = [...group.children];
    group.addEventListener('keydown', ({ key, ctrlKey, metaKey, altKey }) => {
      if (!ctrlKey && !metaKey && !altKey && /^[1-5]$/.test(key)) {
        keys[Number(key) - 1].focus();
        keys[Number(key) - 1].click();
      }
    });
    const openers = keys.filter((key) => key.hasAttribute('aria-controls'));
    for (const opener of openers) {
      opener.addEventListener('click', () => {
        const willOpen = opener.getAttribute('aria-expanded') === 'false';
        for (const other of openers) {
          const isOpen = other === opener && willOpen;
          other.setAttribute('aria-expanded', String(isOpen));
          document.getElementById(other.getAttribute('aria-controls')).hidden = !isOpen;
        }
        if (willOpen && opener.getAttribute('aria-controls') === 'drawer-charge') {
          void this.charge.open(this.state.counts.charges);
        }
      });
    }
  }

  bindReadings(group) {
    const buttons = [...group.children];
    for (const button of buttons) {
      button.addEventListener('click', () => {
        const isDelivered = button.dataset.reading === 'entregues';
        for (const other of buttons) {
          other.setAttribute('aria-pressed', String(other === button));
        }
        document.getElementById('rail-far').textContent = isDelivered ? 'emitido' : 'entregue';
        document.getElementById('rail-near').textContent = isDelivered ? 'entregue' : 'emitido';
        this.tape.read(button.dataset.reading);
      });
    }
  }
}

new App().start();
