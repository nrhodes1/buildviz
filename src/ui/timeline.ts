import type { Linking } from '../link/engine';
import { TRADES, TRADE_ORDER, type Trade } from '../link/trades';
import type { Schedule, Task } from '../schedule/types';
import { DAY } from '../schedule/types';
import { fmtMonth, h, ICON } from './dom';

export interface TimelineEvents {
  time(t: number): void;
  select(task: number): void;
  focus(task: number): void;
  play(): void;
  speed(): void;
}

const ROW = 26;
const ROW_NARROW = 40;

/** Scrubber + collapsible Gantt, both canvas-drawn. */
export class Timeline {
  readonly el: HTMLElement;
  private track: HTMLCanvasElement;
  private gcv: HTMLCanvasElement;
  private gantt: HTMLElement;
  private playBtn: HTMLButtonElement;
  private speedBtn: HTMLButtonElement;
  private dateD: HTMLElement;
  private dateY: HTMLElement;
  private s: Schedule | null = null;
  private L: Linking | null = null;
  private domain: [number, number] = [0, 1];
  private t = 0;
  private hist: { trade: Trade; v: Float32Array }[] = [];
  private expanded = new Set<number>();
  private rows: number[] = [];
  private scroll = 0;
  private selected = -1;
  private hover = -1;
  private open = false;
  private baseline: Map<number, Task> | null = null;
  private ro: ResizeObserver;

  constructor(private ev: TimelineEvents) {
    this.playBtn = h('button', { class: 'play', html: ICON.play, title: 'Play (space)', onclick: () => ev.play() });
    this.dateD = h('div', { class: 'd' });
    this.dateY = h('div', { class: 'y' });
    this.track = h('canvas');
    const trackWrap = h('div', { class: 'track' }, this.track);
    this.speedBtn = h('button', { class: 'speed', title: 'Speed', onclick: () => ev.speed() }, '1×');
    const expandBtn = h('button', {
      class: 'icon-btn expand',
      html: ICON.chevron,
      title: 'Schedule',
      onclick: () => this.toggle(),
    });
    this.gcv = h('canvas');
    this.gantt = h('div', { class: 'gantt' }, this.gcv);
    this.el = h(
      'div',
      { class: 'dock surface' },
      h('div', { class: 'bar' }, this.playBtn, h('div', { class: 'date' }, this.dateD, this.dateY), trackWrap, this.speedBtn, expandBtn),
      this.gantt,
    );

    // scrubbing
    let dragging = false;
    const scrub = (e: PointerEvent) => {
      const r = this.track.getBoundingClientRect();
      const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      ev.time(Math.round((this.domain[0] + f * (this.domain[1] - this.domain[0])) / (DAY / 4)) * (DAY / 4));
    };
    trackWrap.addEventListener('pointerdown', (e) => {
      dragging = true;
      trackWrap.setPointerCapture(e.pointerId);
      scrub(e);
    });
    trackWrap.addEventListener('pointermove', (e) => dragging && scrub(e));
    trackWrap.addEventListener('pointerup', () => (dragging = false));

    // gantt interactions
    this.gcv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.scrollTo(this.scroll + e.deltaY);
    }, { passive: false });
    // drag to scroll (touch and mouse), with a little momentum
    let drag: { y: number; s: number; v: number; t: number; moved: boolean } | null = null;
    let glide = 0;
    this.gcv.addEventListener('pointerdown', (e) => {
      cancelAnimationFrame(glide);
      drag = { y: e.clientY, s: this.scroll, v: 0, t: performance.now(), moved: false };
    });
    this.gcv.addEventListener('pointermove', (e) => {
      if (!drag || !(e.buttons & 1) && e.pointerType === 'mouse') return;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dy) > 6) {
        drag.moved = true;
        this.gcv.setPointerCapture(e.pointerId);
      }
      if (!drag.moved) return;
      const now = performance.now(), prev = this.scroll;
      this.scrollTo(drag.s - dy);
      drag.v = 0.8 * drag.v + 0.2 * ((this.scroll - prev) / Math.max(1, now - drag.t)) * 16;
      drag.t = now;
    });
    const release = () => {
      if (!drag) return;
      let v = drag.moved ? drag.v : 0;
      this.suppressClick = drag.moved;
      drag = null;
      const step = () => {
        if (Math.abs(v) < 0.3) return;
        this.scrollTo(this.scroll + v);
        v *= 0.94;
        glide = requestAnimationFrame(step);
      };
      step();
    };
    this.gcv.addEventListener('pointerup', release);
    this.gcv.addEventListener('pointercancel', release);
    this.gcv.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const r = this.rowAt(e);
      if (r !== this.hover) {
        this.hover = r;
        this.drawGantt();
      }
    });
    this.gcv.addEventListener('pointerleave', () => {
      this.hover = -1;
      this.drawGantt();
    });
    this.gcv.addEventListener('click', (e) => {
      if (this.suppressClick) return void (this.suppressClick = false);
      const ti = this.rowAt(e);
      if (ti < 0 || !this.s) return;
      const t = this.s.tasks[ti];
      const x = e.offsetX;
      const indentX = 14 + t.depth * 14;
      if (t.children.length && x < indentX + 14) {
        this.toggleRow(ti);
        return;
      }
      ev.select(ti);
    });
    this.gcv.addEventListener('dblclick', (e) => {
      const ti = this.rowAt(e);
      if (ti >= 0) ev.focus(ti);
    });

    this.ro = new ResizeObserver(() => {
      this.drawTrack();
      this.drawGantt();
    });
    this.ro.observe(this.el);
  }

  private suppressClick = false;
  private row = ROW;

  private scrollTo(y: number) {
    const max = Math.max(0, this.rows.length * this.row - this.gcv.clientHeight + 8);
    const v = Math.max(0, Math.min(y, max));
    if (v === this.scroll) return;
    this.scroll = v;
    this.drawGantt();
  }

  private rowAt(e: MouseEvent) {
    const k = Math.floor((e.offsetY + this.scroll - 4) / this.row);
    return k >= 0 && k < this.rows.length ? this.rows[k] : -1;
  }

  toggle(force?: boolean) {
    this.open = force ?? !this.open;
    this.el.classList.toggle('expanded', this.open);
    document.body.classList.toggle('gantt-open', this.open);
    if (this.open && this.selected < 0) this.revealNow();
    // track width changes with the layout; redraw through the transition
    const t0 = performance.now();
    const step = () => {
      this.drawTrack();
      this.drawGantt();
      if (performance.now() - t0 < 360) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** Scroll the gantt to the first linked task in progress at the playhead. */
  private revealNow() {
    if (!this.s || !this.L) return;
    const hit = this.s.tasks.find((t) => !t.children.length && this.L!.taskElements[t.i].length && t.start <= this.t && this.t < t.finish)
      ?? this.s.tasks.find((t) => !t.children.length && this.L!.taskElements[t.i].length && t.start >= this.t);
    if (!hit) return;
    for (let p = hit.parent; p >= 0; p = this.s.tasks[p].parent) this.expanded.add(p);
    this.rebuildRows();
    const k = this.rows.indexOf(hit.i);
    this.scroll = Math.max(0, k * this.row - 60);
  }

  get isOpen() {
    return this.open;
  }

  setPlaying(p: boolean) {
    this.playBtn.innerHTML = p ? ICON.pause : ICON.play;
  }

  setSpeed(label: string) {
    this.speedBtn.textContent = label;
  }

  setData(s: Schedule, L: Linking, domain: [number, number], baseline: Map<number, Task> | null) {
    this.s = s;
    this.L = L;
    this.domain = domain;
    this.baseline = baseline;
    // histogram of active linked work per trade
    const bins = 400;
    const span = domain[1] - domain[0];
    const per = new Map<Trade, Float32Array>();
    for (const t of s.tasks) {
      const tr = L.taskTrade[t.i];
      const n = L.taskElements[t.i].length;
      if (!tr || !n) continue;
      let v = per.get(tr);
      if (!v) per.set(tr, (v = new Float32Array(bins)));
      const a = Math.max(0, Math.floor(((t.start - domain[0]) / span) * bins));
      const b = Math.min(bins - 1, Math.ceil(((t.finish - domain[0]) / span) * bins));
      const w = Math.sqrt(n) / Math.max(1, b - a + 1) * 6;
      for (let k = a; k <= b; k++) v[k] += Math.min(w, 3) + 0.4;
    }
    this.hist = TRADE_ORDER.filter((tr) => per.has(tr)).map((trade) => ({ trade, v: smooth(per.get(trade)!) }));
    // default expansion: groups that contain linked work, up to depth 3
    this.expanded.clear();
    const linkedBelow = new Uint8Array(s.tasks.length);
    for (let i = s.tasks.length - 1; i >= 0; i--) {
      const t = s.tasks[i];
      if (L.taskElements[i].length) linkedBelow[i] = 1;
      if (linkedBelow[i] && t.parent >= 0) linkedBelow[t.parent] = 1;
    }
    for (const t of s.tasks) if (t.children.length && linkedBelow[t.i] && t.depth < 3) this.expanded.add(t.i);
    this.rebuildRows();
    this.drawTrack();
    this.drawGantt();
  }

  private toggleRow(i: number) {
    if (this.expanded.has(i)) this.expanded.delete(i);
    else this.expanded.add(i);
    this.rebuildRows();
    this.drawGantt();
  }

  private rebuildRows() {
    if (!this.s) return;
    const rows: number[] = [];
    const walk = (i: number) => {
      rows.push(i);
      const t = this.s!.tasks[i];
      if (this.expanded.has(i)) for (const c of t.children) walk(c);
    };
    for (const t of this.s.tasks) if (t.parent < 0) walk(t.i);
    this.rows = rows;
  }

  setTime(t: number) {
    this.t = t;
    const d = new Date(t);
    this.dateD.textContent = `${fmtMonth(t)} ${d.getUTCDate()}`;
    this.dateY.textContent = String(d.getUTCFullYear());
    this.drawTrack();
    if (this.open) this.drawGantt();
  }

  select(task: number, reveal = true) {
    this.selected = task;
    if (task >= 0 && this.s && reveal) {
      // expand ancestors and scroll into view
      for (let p = this.s.tasks[task].parent; p >= 0; p = this.s.tasks[p].parent) this.expanded.add(p);
      this.rebuildRows();
      const k = this.rows.indexOf(task);
      const hgt = this.gcv.clientHeight || 300;
      if (k >= 0 && (k * this.row < this.scroll || k * this.row > this.scroll + hgt - this.row * 2)) this.scroll = Math.max(0, k * this.row - hgt / 3);
    }
    this.drawGantt();
  }

  private x(ms: number, x0: number, w: number) {
    return x0 + ((ms - this.domain[0]) / (this.domain[1] - this.domain[0])) * w;
  }

  private prep(cv: HTMLCanvasElement) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = cv.clientWidth, hgt = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hgt * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(hgt * dpr);
    }
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hgt);
    return { g, w, h: hgt };
  }

  private drawTrack() {
    const { g, w, h: hgt } = this.prep(this.track);
    if (!w) return;
    const base = hgt - 15;
    // months
    g.font = '500 10.5px Inter, system-ui, sans-serif';
    g.textBaseline = 'alphabetic';
    const [d0, d1] = this.domain;
    const first = new Date(d0);
    let m = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1);
    const monthPx = (30 * DAY / (d1 - d0)) * w;
    const labelEvery = monthPx > 34 ? 1 : monthPx > 17 ? 3 : 6;
    while (m <= d1) {
      const x = this.x(m, 0, w);
      const d = new Date(m);
      const mo = d.getUTCMonth();
      if (x >= 0) {
        g.fillStyle = mo === 0 ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.07)';
        g.fillRect(Math.round(x), base - (mo === 0 ? 30 : 22), 1, mo === 0 ? 30 : 22);
        if (mo % labelEvery === 0 && x < w - 24) {
          g.fillStyle = mo === 0 ? '#6e6e73' : '#a1a1a6';
          g.fillText(mo === 0 ? String(d.getUTCFullYear()) : fmtMonth(m), x + 3, hgt - 2);
        }
      }
      m = Date.UTC(d.getUTCFullYear(), mo + 1, 1);
    }
    // activity landscape
    if (this.hist.length) {
      const bins = this.hist[0].v.length;
      const total = new Float32Array(bins);
      for (const s of this.hist) for (let k = 0; k < bins; k++) total[k] += s.v[k];
      let max = 0;
      for (let k = 0; k < bins; k++) max = Math.max(max, total[k]);
      const scale = 26 / Math.max(1, max);
      const acc = new Float32Array(bins);
      const tx = this.x(this.t, 0, w);
      for (const s of this.hist) {
        const path = new Path2D();
        for (let k = 0; k < bins; k++) {
          const x = (k / (bins - 1)) * w;
          const y = base - (acc[k] + s.v[k]) * scale;
          k ? path.lineTo(x, y) : path.moveTo(x, y);
        }
        for (let k = bins - 1; k >= 0; k--) path.lineTo((k / (bins - 1)) * w, base - acc[k] * scale);
        path.closePath();
        for (let k = 0; k < bins; k++) acc[k] += s.v[k];
        g.fillStyle = TRADES[s.trade].color;
        // past in full colour, future soft
        g.save();
        g.beginPath();
        g.rect(0, 0, tx, hgt);
        g.clip();
        g.globalAlpha = 0.92;
        g.fill(path);
        g.restore();
        g.save();
        g.beginPath();
        g.rect(tx, 0, w - tx, hgt);
        g.clip();
        g.globalAlpha = 0.26;
        g.fill(path);
        g.restore();
      }
    }
    g.fillStyle = 'rgba(0,0,0,0.1)';
    g.fillRect(0, base, w, 1);
    // playhead
    const x = Math.round(this.x(this.t, 0, w));
    g.fillStyle = '#1c1c1e';
    g.fillRect(x - 1, 2, 2, base - 2);
    g.beginPath();
    g.arc(x, base, 4.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(x, base, 2, 0, Math.PI * 2);
    g.fill();
  }

  private drawName(g: CanvasRenderingContext2D, ti: number, cy: number, NAME_W: number, full: boolean) {
    const t = this.s!.tasks[ti];
    const linked = this.L!.taskElements[ti].length;
    const ix = 14 + t.depth * 14;
    if (t.children.length) {
      g.save();
      g.translate(ix + 4, cy);
      if (!this.expanded.has(ti)) g.rotate(-Math.PI / 2);
      g.strokeStyle = '#a1a1a6';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(-3.5, -1.5);
      g.lineTo(0, 2);
      g.lineTo(3.5, -1.5);
      g.stroke();
      g.restore();
    }
    const nx = ix + 14;
    g.font = `${t.children.length ? 600 : 400} 12.5px Inter, system-ui, sans-serif`;
    g.fillStyle = t.synthetic ? '#a1a1a6' : linked || t.children.length ? '#1c1c1e' : '#8e8e93';
    const label = ellipsize(g, t.name, NAME_W - nx - (full ? 12 : 34));
    g.fillText(label, nx, cy);
    if (linked && !full) {
      g.font = '500 11px Inter, system-ui, sans-serif';
      g.fillStyle = '#a1a1a6';
      g.textAlign = 'right';
      g.fillText(String(linked), NAME_W - 10, cy);
      g.textAlign = 'left';
    }
  }

  private drawGantt() {
    if (!this.open || !this.s || !this.L) return;
    const { g, w, h: hgt } = this.prep(this.gcv);
    if (!w || !hgt) return;
    const s = this.s, L = this.L;
    // bars share the scrubber's time axis exactly
    const tr = this.track.getBoundingClientRect(), gr = this.gcv.getBoundingClientRect();
    const x0 = tr.left - gr.left, bw = tr.width;
    const NAME_W = x0 - 8;
    // on narrow screens each row stacks its name over its bar
    const narrow = NAME_W < 170;
    const rowH = narrow ? ROW_NARROW : ROW;
    if (rowH !== this.row) {
      this.scroll = (this.scroll * rowH) / this.row;
      this.row = rowH;
    }
    const first = Math.max(0, Math.floor((this.scroll - 4) / this.row));
    const last = Math.min(this.rows.length, Math.ceil((this.scroll + hgt) / this.row) + 1);
    // month grid
    let m = Date.UTC(new Date(this.domain[0]).getUTCFullYear(), new Date(this.domain[0]).getUTCMonth(), 1);
    while (m <= this.domain[1]) {
      const x = this.x(m, x0, bw);
      if (x >= x0) {
        g.fillStyle = new Date(m).getUTCMonth() === 0 ? 'rgba(0,0,0,0.08)' : 'rgba(0,0,0,0.035)';
        g.fillRect(Math.round(x), 0, 1, hgt);
      }
      const d = new Date(m);
      m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    }
    g.textBaseline = 'middle';
    for (let k = first; k < last; k++) {
      const ti = this.rows[k];
      const t = s.tasks[ti];
      const y = 4 + k * this.row - this.scroll;
      const cy = narrow ? y + 29 : y + this.row / 2;
      const linked = L.taskElements[ti].length;
      const trade = L.taskTrade[ti];
      if (ti === this.selected) {
        g.fillStyle = 'rgba(59,91,219,0.09)';
        g.fillRect(0, y, w, this.row);
      } else if (ti === this.hover) {
        g.fillStyle = 'rgba(0,0,0,0.03)';
        g.fillRect(0, y, w, this.row);
      }
      if (!narrow) this.drawName(g, ti, cy, NAME_W, false);
      // bar
      const xa = this.x(t.start, x0, bw), xb = this.x(t.finish, x0, bw);
      if (xb < x0 - 2 && !t.milestone) continue;
      const base = this.baseline?.get(ti);
      if (base) {
        g.fillStyle = 'rgba(0,0,0,0.12)';
        const ba = Math.max(x0, this.x(base.start, x0, bw)), bb = this.x(base.finish, x0, bw);
        roundRect(g, ba, cy + 5, Math.max(2, bb - ba), 3, 1.5);
      }
      if (t.milestone) {
        if (xa < x0) continue;
        g.fillStyle = '#1c1c1e';
        g.beginPath();
        g.moveTo(xa, cy - 5);
        g.lineTo(xa + 5, cy);
        g.lineTo(xa, cy + 5);
        g.lineTo(xa - 5, cy);
        g.fill();
      } else if (t.children.length) {
        g.fillStyle = 'rgba(28,28,30,0.55)';
        const a = Math.max(x0, xa);
        roundRect(g, a, cy - 2, Math.max(2, xb - a), 4, 2);
      } else {
        g.fillStyle = linked && trade ? TRADES[trade].color : '#d6d6d9';
        const a = Math.max(x0, xa);
        roundRect(g, a, cy - 5, Math.max(3, xb - a), 10, 3);
      }
    }
    if (narrow)
      for (let k = first; k < last; k++) this.drawName(g, this.rows[k], 4 + k * this.row - this.scroll + 13, w, true);
    // playhead
    const px = Math.round(this.x(this.t, x0, bw));
    if (px >= x0) {
      g.fillStyle = 'rgba(28,28,30,0.9)';
      g.fillRect(px - 0.5, 0, 1.5, hgt);
    }
    // name column edge
    g.fillStyle = 'rgba(0,0,0,0.06)';
    g.fillRect(NAME_W - 1, 0, 1, hgt);
    // scroll indicator
    const total = this.rows.length * this.row + 8;
    if (total > hgt) {
      const th = Math.max(24, (hgt * hgt) / total);
      const ty = ((hgt - th) * this.scroll) / (total - hgt);
      g.fillStyle = 'rgba(0,0,0,0.16)';
      roundRect(g, w - 5, ty + 2, 3, th - 4, 1.5);
    }
  }
}

function smooth(v: Float32Array) {
  const out = new Float32Array(v.length);
  const r = 3;
  for (let i = 0; i < v.length; i++) {
    let s = 0, n = 0;
    for (let k = -r; k <= r; k++) {
      const j = i + k;
      if (j < 0 || j >= v.length) continue;
      const wgt = r + 1 - Math.abs(k);
      s += v[j] * wgt;
      n += wgt;
    }
    out[i] = s / n;
  }
  return out;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, hgt: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, hgt, Math.min(r, w / 2));
  g.fill();
}

const ellCache = new Map<string, string>();
function ellipsize(g: CanvasRenderingContext2D, s: string, max: number) {
  const key = g.font + max + s;
  const c = ellCache.get(key);
  if (c) return c;
  let out = s;
  if (g.measureText(s).width > max) {
    let lo = 0, hi = s.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (g.measureText(s.slice(0, mid) + '…').width <= max) lo = mid;
      else hi = mid - 1;
    }
    out = s.slice(0, lo).trimEnd() + '…';
  }
  ellCache.set(key, out);
  return out;
}
