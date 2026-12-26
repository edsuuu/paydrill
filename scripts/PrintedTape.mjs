import { Words } from '../ui/js/Words.js';

const ROW = 10;
const NOTES_SHOWN = 3;

/** Imprime uma sessão gravada como HTML parado, para a página ser lida sem JavaScript. */
export class PrintedTape {
  static print({ rows, balance }) {
    const hasEffects = balance !== undefined;
    const lines = rows.map((row, index) => (row.clock ? PrintedTape.aside(row) : PrintedTape.entry(row, index, hasEffects)));
    const rail = rows.some(({ clock }) => clock) ? '' : PrintedTape.rail(rows);
    const total = hasEffects
      ? `\n<dl class="paper total"><div><dt>pago menos estornado</dt><dd>${Words.money(balance.provider)}</dd></div><div><dt>saldo na loja</dt><dd>${Words.money(balance.shop)}</dd></div></dl>`
      : '';
    return `<div class="print">\n${rail}<ol class="lines">\n${lines.join('\n')}\n</ol>\n</div>${total}`;
  }

  static attack({ env, verdict, notes }) {
    const shown = notes.slice(0, NOTES_SHOWN).map((note) => `<li>${note}</li>`);
    const rest = notes.length - NOTES_SHOWN;
    return `<div class="paper round">\n<p>loja-ts ${env}</p>\n<ul>\n${shown.join('\n')}\n<li>e mais ${rest} rodadas</li>\n</ul>\n<p class="verdict">${verdict}</p>\n</div>`;
  }

  static aside({ at, clock }) {
    return `<li class="entry aside"><p class="paper">${Words.time(at)} relógio foi para ${Words.moment(clock)}</p></li>`;
  }

  static entry({ sequence, type, amount, at, anomalies, status, effect }, index, hasEffects) {
    const stamps = { duplicate: 'DUPLICADO ×2', reordered: 'FORA DE ORDEM' };
    const stamped = anomalies.map((name) => `<span class="stamp">${stamps[name]}</span>`).join('');
    const answer = hasEffects ? PrintedTape.effect(type, effect) : 'recebeu o aviso';
    return [
      `<li class="entry" data-row="${index}">`,
      `<div class="paper"><p class="meta"><span>emitido ${sequence}</span> <time datetime="${at}">${Words.time(at)}</time></p>`,
      `<p class="what"><strong>${Words.event(type)}</strong> <span>${Words.money(amount)}</span></p>${stamped && `<p class="stamps">${stamped}</p>`}</div>`,
      `<p class="answer">${answer} <small>status ${status}</small></p>`,
      '</li>',
    ].join('\n');
  }

  static effect(type, { credited, refunded }) {
    if (credited > 0) {
      return `creditou ${Words.money(credited)}`;
    }
    if (refunded > 0) {
      return `estornou ${Words.money(refunded)}`;
    }
    return ['charge.paid', 'refund.succeeded'].includes(type) ? 'já conhecia este aviso e ignorou' : 'não mexeu no saldo';
  }

  /** À esquerda a ordem em que os avisos nasceram, à direita a ordem em que chegaram. As duas na mesma altura de linha. */
  static rail(rows) {
    const byOrder = rows.map((row, index) => ({ ...row, index })).sort((first, second) => first.sequence - second.sequence || first.index - second.index);
    const groups = Map.groupBy(byOrder.map((row, slot) => ({ ...row, slot })), ({ sequence }) => sequence);
    const middle = (slot) => (slot + 0.5) * ROW;
    const paths = [];
    const labels = [];
    for (const [sequence, members] of groups) {
      const slots = members.map(({ slot }) => slot);
      const from = middle(slots.reduce((total, slot) => total + slot, 0) / slots.length);
      const crossed = members.some(({ index }) => !slots.includes(index)) ? ' class="crossed"' : '';
      labels.push(`<span class="far${crossed && ' crossed'}" style="--at:${from / ROW}">${sequence} ${Words.shortEvent(members[0].type)}</span>`);
      paths.push(...members.map(({ index }) => `<path${crossed} data-row="${index}" d="M0 ${from}H5L95 ${middle(index)}H100"/>`));
    }
    labels.push(...rows.map((_, index) => `<span class="near" data-row="${index}" style="--at:${index + 0.5}">${index + 1}</span>`));
    return [
      `<div class="rail" style="--rows:${rows.length}" aria-hidden="true">`,
      `<svg viewBox="0 0 100 ${rows.length * ROW}" preserveAspectRatio="none">${paths.join('')}</svg>`,
      ...labels,
      '</div>\n',
    ].join('\n');
  }
}
