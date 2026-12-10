import { h } from './dom';

export interface SectionLevel {
  label: string;
  elev: number;
}

/** Slim vertical slider that slices the model horizontally. Top = off. */
export class Section {
  readonly el: HTMLElement;
  private knob: HTMLElement;
  private bubble: HTMLElement;
  private ticks: HTMLElement;
  private min = 0;
  private max = 1;
  private levels: SectionLevel[] = [];
  private value: number | null = null;

  constructor(private onChange: (y: number | null) => void) {
    this.ticks = h('div', { class: 'sec-ticks' });
    this.bubble = h('div', { class: 'sec-bubble' });
    this.knob = h('div', { class: 'sec-knob' }, this.bubble);
    const rail = h('div', { class: 'sec-rail' }, this.ticks, this.knob);
    this.el = h('div', { class: 'section', title: 'Slice' }, rail);

    let drag = false;
    const set = (e: PointerEvent) => {
      const r = rail.getBoundingClientRect();
      const f = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      if (f < 0.03) return this.set(null, true);
      let y = this.max - f * (this.max - this.min);
      // snap to just above a floor for a clean plan cut
      for (const l of this.levels) if (Math.abs(y - (l.elev + 1.3)) < (this.max - this.min) * 0.02) y = l.elev + 1.3;
      this.set(y, true);
    };
    rail.addEventListener('pointerdown', (e) => {
      drag = true;
      rail.setPointerCapture(e.pointerId);
      this.el.classList.add('active');
      set(e);
    });
    rail.addEventListener('pointermove', (e) => drag && set(e));
    rail.addEventListener('pointerup', () => {
      drag = false;
      this.el.classList.remove('active');
    });
    rail.addEventListener('dblclick', () => this.set(null, true));
  }

  setRange(min: number, max: number, levels: SectionLevel[]) {
    this.min = min;
    this.max = max;
    this.levels = levels;
    this.ticks.replaceChildren(
      ...levels
        .filter((l) => l.elev > min && l.elev < max)
        .map((l) => h('div', { class: 'sec-tick', style: { top: `${((max - l.elev) / (max - min)) * 100}%` } })),
    );
    this.set(null, false);
  }

  set(y: number | null, emit: boolean) {
    this.value = y;
    const f = y === null ? 0 : (this.max - y) / (this.max - this.min);
    this.knob.style.top = `${f * 100}%`;
    this.el.classList.toggle('on', y !== null);
    if (y !== null) {
      let lab = '';
      for (const l of this.levels) if (l.elev <= y) lab = l.label;
      this.bubble.textContent = lab;
    }
    if (emit) this.onChange(y);
  }

  /** a cut just above a middle floor: a good first look inside */
  defaultCut() {
    const ls = this.levels.filter((l) => l.elev > this.min + 0.5 && l.elev < this.max - 2);
    if (!ls.length) return (this.min + this.max) / 2;
    return ls[Math.floor((ls.length - 1) / 2)].elev + 1.3;
  }

  get cut() {
    return this.value;
  }
}
