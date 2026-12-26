export class Dom {
  /**
   * @param {string} tag
   * @param {{ class?: string, text?: string, data?: Record<string, string>, on?: Record<string, EventListener>, [attribute: string]: unknown }} [props]
   * @param {...(Node | string | null | false)} children
   */
  static make(tag, { class: classes, text, data = {}, on = {}, ...attributes } = {}, ...children) {
    const element = document.createElement(tag);
    if (classes) {
      element.className = classes;
    }
    for (const [name, value] of Object.entries(attributes)) {
      if (value === true) {
        element.setAttribute(name, '');
      } else if (value !== false && value !== undefined && value !== null) {
        element.setAttribute(name, String(value));
      }
    }
    Object.assign(element.dataset, data);
    for (const [name, listener] of Object.entries(on)) {
      element.addEventListener(name, listener);
    }
    if (text !== undefined) {
      element.textContent = text;
    }
    element.append(...children.filter((child) => child !== null && child !== false));
    return element;
  }

  static icon(name) {
    return Dom.make('span', { class: `icon icon-${name}`, 'aria-hidden': 'true' });
  }

  static field(label, control, hint) {
    return Dom.make('label', { class: 'field' }, Dom.make('span', { text: label }), control, hint ? Dom.make('small', { text: hint }) : null);
  }

  static key(text, onClick, props = {}) {
    return Dom.make('button', { class: 'key', type: 'button', text, on: { click: onClick }, ...props });
  }

  static say(element, text, isWrong = false) {
    element.textContent = isWrong ? `Não deu: ${text}` : text;
    element.classList.toggle('wrong', isWrong);
  }
}
