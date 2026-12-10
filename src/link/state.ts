import { A_FULL, A_GHOST, A_HIDDEN } from '../viewer/viewer';
import type { Linking } from './engine';
import { TRADES, type Trade } from './trades';

export type ColorMode = 'status' | 'trade' | 'compare';

export interface StateOptions {
  mode: ColorMode;
  ghost: boolean;
  /** elements to emphasise (selected task / element) */
  focus: Set<number> | null;
  /** per task: days late vs baseline (positive = late), NaN = unknown */
  delta: Float32Array | null;
}

const hex = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const TRADE_RGB = Object.fromEntries(Object.entries(TRADES).map(([k, v]) => [k, hex(v.color)])) as Record<Trade, [number, number, number]>;
const NEUTRAL = hex('#f2f0ec');
const EXISTING = hex('#cfcac2');
const FOCUS = hex('#3b5bdb');
const EARLY = hex('#2fb38a');
const LATE = hex('#ee5a52');

const mix = (a: number[], b: number[], t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const ease = (p: number) => 1 - Math.pow(1 - p, 3);

function deltaColor(d: number): [number, number, number] {
  if (!isFinite(d) || Math.abs(d) < 0.5) return NEUTRAL;
  const k = Math.min(1, Math.abs(d) / 30) * 0.85 + 0.15;
  return mix(NEUTRAL, d > 0 ? LATE : EARLY, k);
}

const SHELL = new Set(['extWall', 'structWall', 'floor', 'deck', 'slabOnGrade', 'roofFrame', 'roofing', 'foundation', 'cmu', 'steel', 'precast', 'window', 'curtainWall', 'terrace']);
const shellCache = new WeakMap<Linking, Uint8Array>();
function shellMask(L: Linking) {
  let m = shellCache.get(L);
  if (!m) {
    m = new Uint8Array(L.ctx.length);
    L.ctx.forEach((c, i) => (m![i] = SHELL.has(c.kind) && L.stages[i].length ? 1 : 0));
    shellCache.set(L, m);
  }
  return m;
}

/** Fill the viewer state buffer for time t. */
export function computeState(out: Uint8Array, L: Linking, t: number, o: StateOptions) {
  const n = L.stages.length;
  const shell = shellMask(L);
  const focus = o.focus && o.focus.size ? o.focus : null;
  for (let i = 0; i < n; i++) {
    const st = L.stages[i];
    const k = i * 4;
    let rgb: number[] = NEUTRAL;
    let a = A_HIDDEN;

    if (!st.length) {
      a = A_HIDDEN;
    } else {
      const first = st[0];
      let active = -1;
      let removed = false;
      let banded = false;
      let prog = 0;
      for (let s = 0; s < st.length; s++) {
        const g = st[s];
        if (g.start <= t && t < g.end) active = s;
        if (g.remove && t >= g.end) removed = true;
        if (g.to !== undefined) {
          banded = true;
          if (t >= g.end) prog = Math.max(prog, g.to);
          else if (t >= g.start) prog = Math.max(prog, g.from! + (g.to - g.from!) * ease((t - g.start) / Math.max(1, g.end - g.start)));
        }
      }
      if (removed) {
        a = A_HIDDEN;
      } else if (t < first.start) {
        if (first.remove) {
          a = A_FULL;
          rgb = EXISTING;
        } else a = o.ghost && shell[i] ? A_GHOST : A_HIDDEN;
      } else {
        const g = active >= 0 ? st[active] : null;
        const p = g ? (t - g.start) / Math.max(1, g.end - g.start) : 1;
        if (!banded) prog = active === 0 ? ease(Math.min(1, p * 1.15)) : 1;
        if (g?.remove) {
          prog = 1 - ease(p);
          rgb = TRADE_RGB.demo;
        } else if (g) {
          rgb = o.mode === 'compare' && o.delta ? deltaColor(o.delta[g.task]) : TRADE_RGB[g.trade];
        } else if (o.mode === 'trade') rgb = mix(TRADE_RGB[first.trade], NEUTRAL, 0.45);
        else if (o.mode === 'compare' && o.delta) rgb = deltaColor(o.delta[first.task]);
        else rgb = NEUTRAL;
        a = 2 + Math.round(253 * Math.max(0.004, prog));
      }
    }

    if (focus) {
      if (focus.has(i)) {
        rgb = FOCUS;
        if (a < 2) a = A_FULL;
      } else if (a >= 2) {
        rgb = NEUTRAL;
      }
    }
    out[k] = rgb[0];
    out[k + 1] = rgb[1];
    out[k + 2] = rgb[2];
    out[k + 3] = a;
  }
}

/** Trades with work in progress at time t, by number of active tasks. */
export function activeTrades(L: Linking, tasks: { start: number; finish: number; i: number }[], t: number): Trade[] {
  const count = new Map<Trade, number>();
  for (const task of tasks) {
    const tr = L.taskTrade[task.i];
    if (!tr || !L.taskElements[task.i].length) continue;
    if (task.start <= t && t < task.finish) count.set(tr, (count.get(tr) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}
