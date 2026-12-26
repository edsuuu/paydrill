const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');

/** A sessão já vem impressa no HTML; aqui ela só é impressa de novo, linha por linha, na ordem em que os avisos chegaram. */
class TapePrinter {
  constructor() {
    this.main = document.querySelector('main');
    this.machine = document.getElementById('machine');
    this.keys = [...this.machine.querySelectorAll('nav a')];
    const again = document.getElementById('again');
    const cover = document.querySelector('.cover');

    this.watchSections();
    this.keys.forEach((key) => key.addEventListener('click', () => this.print(document.querySelector(key.hash))));
    again.addEventListener('click', () => this.print(cover));
    REDUCED.addEventListener('change', () => this.offer(again));
    this.offer(again);
    if (scrollY === 0 && location.hash === '') {
      this.print(cover);
    }
  }

  offer(again) {
    again.hidden = REDUCED.matches;
  }

  watchSections() {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const key = this.keys.find(({ hash }) => hash === `#${target.id}`);
          if (isIntersecting) {
            key?.setAttribute('aria-current', 'true');
          } else {
            key?.removeAttribute('aria-current');
          }
          if (target.id === 'ataque') {
            this.machine.classList.toggle('attacking', isIntersecting);
          }
        }
      },
      { rootMargin: '-45% 0px -55% 0px' },
    );
    document.querySelectorAll('.act').forEach((section) => observer.observe(section));
  }

  print(section) {
    const lines = [...section.querySelectorAll('.entry')];
    if (REDUCED.matches || lines.length === 0) {
      return;
    }
    this.stop?.();
    const styles = getComputedStyle(document.documentElement);
    const pace = Number(styles.getPropertyValue('--print-ms'));
    const advance = parseFloat(styles.getPropertyValue('--feed')) * parseFloat(styles.fontSize);
    const origin = this.main.getBoundingClientRect().top;
    const paper = lines[0].querySelector('.paper').getBoundingClientRect();
    const edges = [paper.top - origin, ...lines.map((line) => line.getBoundingClientRect().bottom - origin)];
    const timing = { duration: pace * lines.length };

    const blank = document.createElement('div');
    blank.className = 'unprinted';
    blank.setAttribute('aria-hidden', 'true');
    Object.assign(blank.style, {
      top: '0',
      left: `${paper.left - this.main.getBoundingClientRect().left}px`,
      width: `${paper.width}px`,
      height: `${this.main.offsetHeight}px`,
    });
    this.main.append(blank);
    const feed = blank.animate(
      edges.map((edge, index) => ({
        transform: `translateY(${edge}px)`,
        easing: `steps(${Math.max(1, Math.round(((edges[index + 1] ?? edge) - edge) / advance))})`,
      })),
      timing,
    );
    const shown = [...section.querySelectorAll('.answer, .rail [data-row]')].map((part) => {
      const row = Number(part.dataset.row ?? lines.indexOf(part.parentElement));
      return part.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1, delay: pace * (row + 1), easing: 'steps(1)', fill: 'backwards' });
    });
    this.stop = () => {
      [feed, ...shown].forEach((animation) => animation.cancel());
      blank.remove();
    };
    feed.addEventListener('finish', () => blank.remove());
  }
}

new TapePrinter();
