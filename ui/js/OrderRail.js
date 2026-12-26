const SVG = 'http://www.w3.org/2000/svg';
const MAX_WIDTH = 24;
const NAMES_FROM = 15;
const CHARACTER = 0.6;
const SPREAD = 1.25;

export class OrderRail {
  constructor(svg) {
    this.svg = svg;
  }

  /** @param {{ row: HTMLElement, order: number, group: string, label: string, name: string, near: string, isCut: boolean }[]} links */
  draw(links) {
    if (getComputedStyle(this.svg).display === 'none') {
      return;
    }
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const slots = this.slots(links, rem);
    const paper = links[0]?.row.querySelector('.paper');
    const width = paper ? paper.offsetLeft - rem * 0.5 : 0;
    this.svg.setAttribute('width', String(Math.max(0, width)));
    this.svg.setAttribute('height', String(this.svg.parentElement?.offsetHeight ?? 0));

    const byOrder = links.map((link, index) => ({ link, index })).sort((first, second) => second.link.order - first.link.order || first.index - second.index);
    const groups = new Map();
    for (const [slot, { link, index }] of byOrder.entries()) {
      const group = groups.get(link.group) ?? { slots: [], members: [] };
      group.slots.push(slot);
      group.members.push(index);
      groups.set(link.group, group);
    }
    const left = Math.max(0, width - MAX_WIDTH * rem);
    const hasNames = width >= NAMES_FROM * rem;
    this.svg.replaceChildren(
      ...[...groups.values()].map((group) => this.group(group, links, slots, { left, width, rem, hasNames })),
    );
  }

  slots(links, rem) {
    const totals = new Map();
    for (const { row } of links) {
      totals.set(row, (totals.get(row) ?? 0) + 1);
    }
    const used = new Map();
    return links.map(({ row }) => {
      const position = used.get(row) ?? 0;
      used.set(row, position + 1);
      const what = row.querySelector('.what');
      const middle = row.offsetTop + (what ? what.offsetTop + what.offsetHeight / 2 : row.offsetHeight / 2);
      return middle + (position - (totals.get(row) - 1) / 2) * SPREAD * rem;
    });
  }

  group({ slots: taken, members }, links, slots, { left, width, rem, hasNames }) {
    const from = taken.reduce((total, slot) => total + slots[slot], 0) / taken.length;
    const { label, name } = links[members[0]];
    const text = hasNames ? `${label} ${name}` : label;
    const start = left + text.length * CHARACTER * rem + rem * 0.5;
    const isCrossed = members.some((member) => !taken.includes(member));
    const isCut = members.every((member) => links[member].isCut);
    const group = OrderRail.make('g', { class: [isCrossed ? 'crossed' : '', isCut ? 'cut' : ''].join(' ').trim() });
    group.append(OrderRail.make('text', { x: left, y: from, 'dominant-baseline': 'central' }, text));
    for (const member of members) {
      const { near, isCut: endsEarly } = links[member];
      const to = slots[member];
      const end = width - (near.length * CHARACTER + 0.5) * rem;
      if (endsEarly) {
        const stop = (start + end) / 2;
        group.append(OrderRail.make('path', { d: `M${start} ${from}H${stop}m0 ${-rem * 0.4}v${rem * 0.8}` }));
        continue;
      }
      group.append(
        OrderRail.make('path', { d: `M${start} ${from}h${rem * 0.5}L${end - rem * 0.5} ${to}H${end}` }),
        OrderRail.make('text', { x: width, y: to, 'text-anchor': 'end', 'dominant-baseline': 'central' }, near),
      );
    }
    return group;
  }

  static make(tag, attributes, text = '') {
    const element = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) {
      element.setAttribute(name, String(value));
    }
    element.textContent = text;
    return element;
  }
}
