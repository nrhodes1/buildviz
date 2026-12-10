import type { ElementInfo, StoreyInfo } from '../model/types';
import type { Schedule, Task } from '../schedule/types';
import { buildingLevels, classifyElements, type ElementCtx, type Kind } from './classify';
import { IGNORE, RULES, type Rule } from './rules';
import type { Trade } from './trades';

export interface Stage {
  task: number;
  start: number;
  end: number;
  trade: Trade;
  remove?: boolean;
  /** growth band for elements built over several levels (fractions of height) */
  from?: number;
  to?: number;
}

export interface Overrides {
  /** taskKey -> element guids added / removed by hand */
  add: Record<string, string[]>;
  remove: Record<string, string[]>;
}

export interface Linking {
  ctx: ElementCtx[];
  /** per element, sorted by start */
  stages: Stage[][];
  /** per task, element indices */
  taskElements: number[][];
  /** per task, dominant trade (leaf tasks with a rule), else null */
  taskTrade: (Trade | null)[];
  linkedCount: number;
}

export const taskKey = (t: Task) => `${t.id}|${t.name}`;

interface TaskCtx {
  buildings: Set<string> | null;
  levels: Set<number> | null;
  area: 'units' | 'corridor' | 'common' | null;
}

const BUILDING_RE = /\b(?:building|bldg\.?)\s+([a-z])\b/gi;

export function taskContext(s: Schedule, t: Task): TaskCtx {
  let buildings: Set<string> | null = null;
  let levels: Set<number> | null = null;
  let area: TaskCtx['area'] = null;
  for (let p: Task | undefined = t; p; p = p.parent >= 0 ? s.tasks[p.parent] : undefined) {
    const n = p.name;
    const summaryOfMany = /\+|buildings/i.test(n);
    if (!buildings && !summaryOfMany) {
      const b = new Set<string>();
      for (const m of n.matchAll(BUILDING_RE)) b.add(m[1].toUpperCase());
      if (/parking garage|\bgarage\b|precast/i.test(n)) b.add('G');
      if (b.size) buildings = b;
    }
    if (!levels) {
      let m = n.match(/\blevels?\s*(\d{1,2})(?:\s*(?:-|–|to|thru)\s*(\d{1,2}))?\b/i);
      if (m) {
        const a = +m[1], z = m[2] ? +m[2] : a;
        levels = new Set();
        for (let l = Math.min(a, z); l <= Math.max(a, z); l++) levels.add(l);
      } else if ((m = n.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+(?:floor|level)\b/i))) {
        levels = new Set([+m[1]]);
      }
    }
    if (!area && !(/units/i.test(n) && /common/i.test(n))) {
      if (/^units\b/i.test(n)) area = 'units';
      else if (/corridor/i.test(n)) area = 'corridor';
      else if (/common areas?|boh|trash|laundry|lounge|vestibule|lobby|terrace|storage|mail|fitness|multipurpose/i.test(n)) area = 'common';
    }
  }
  return { buildings, levels, area };
}

function score(tc: TaskCtx, e: ElementCtx, t: Task) {
  let s = 0;
  if (tc.levels) s += 2;
  if (tc.buildings) s += 1;
  if (e.corridor) s += tc.area === 'corridor' ? 3 : tc.area === 'units' ? -1 : 0;
  else s += tc.area === 'units' ? 1 : tc.area === 'corridor' ? -2 : tc.area === 'common' ? -1 : 0;
  if (t.synthetic) s -= 0.1;
  return s;
}

export function link(model: { elements: ElementInfo[]; storeys: StoreyInfo[] }, schedule: Schedule, overrides?: Overrides): Linking {
  return linkWithCtx(model.elements, classifyElements(model.elements, model.storeys), schedule, overrides, buildingLevels(model.storeys));
}

const TALL = new Set<Kind>(['extWall', 'structWall', 'cmu', 'curtainWall', 'partition']);

export function linkWithCtx(
  elements: ElementInfo[],
  ctx: ElementCtx[],
  schedule: Schedule,
  overrides?: Overrides,
  levels?: Map<string, { level: number; elev: number }[]>,
): Linking {
  const byKind = new Map<Kind, number[]>();
  ctx.forEach((c, i) => {
    if (!byKind.has(c.kind)) byKind.set(c.kind, []);
    byKind.get(c.kind)!.push(i);
  });

  // best (task, score) per element per rule
  const best = new Map<string, { task: number; score: number; rule: Rule }>();
  const taskTrade: (Trade | null)[] = schedule.tasks.map(() => null);
  const byRuleLevel = new Map<string, number>();

  for (const t of schedule.tasks) {
    if (t.children.length || t.milestone || IGNORE.test(t.name)) continue;
    const rules = RULES.filter((r) => r.re.test(t.name) && !r.not?.test(t.name));
    if (!rules.length) continue;
    taskTrade[t.i] = rules[0].trade;
    const tc = taskContext(schedule, t);
    if (tc.levels?.size === 1) {
      const lv = [...tc.levels][0];
      for (const r of rules) for (const b of tc.buildings ?? ['']) {
        const k = `${r.id}|${b}|${lv}`;
        const cur = byRuleLevel.get(k);
        if (cur === undefined || t.start < schedule.tasks[cur].start) byRuleLevel.set(k, t.i);
      }
    }
    for (const r of rules) {
      for (const k of r.kinds) {
        for (const ei of byKind.get(k) ?? []) {
          const e = ctx[ei];
          if (tc.buildings && !tc.buildings.has(e.building)) continue;
          if (tc.levels && !r.anyLevel && !tc.levels.has(e.level)) continue;
          const sc = score(tc, e, t);
          const key = ei + ':' + (r.slot ?? r.id);
          const cur = best.get(key);
          if (!cur || sc > cur.score || (sc === cur.score && t.start < schedule.tasks[cur.task].start)) {
            best.set(key, { task: t.i, score: sc, rule: r });
          }
        }
      }
    }
  }

  // group: task -> elements (with trade)
  const groups = new Map<number, { trade: Trade; remove: boolean; els: Set<number> }>();
  const ruleOf = new Map<string, string>(); // `${task}:${element}` -> rule id
  for (const [key, b] of best) {
    const ei = +key.slice(0, key.indexOf(':'));
    ruleOf.set(`${b.task}:${ei}`, b.rule.id);
    let g = groups.get(b.task);
    if (!g) groups.set(b.task, (g = { trade: b.rule.trade, remove: !!b.rule.remove, els: new Set() }));
    g.els.add(ei);
  }

  // manual overrides
  if (overrides) {
    const byGuid = new Map(elements.map((e, i) => [e.guid, i]));
    const byKey = new Map(schedule.tasks.map((t) => [taskKey(t), t.i]));
    for (const [tk, guids] of Object.entries(overrides.remove)) {
      const ti = byKey.get(tk);
      const g = ti === undefined ? undefined : groups.get(ti);
      if (g) for (const gu of guids) g.els.delete(byGuid.get(gu) ?? -1);
    }
    for (const [tk, guids] of Object.entries(overrides.add)) {
      const ti = byKey.get(tk);
      if (ti === undefined) continue;
      let g = groups.get(ti);
      if (!g) groups.set(ti, (g = { trade: taskTrade[ti] ?? guessTrade(schedule.tasks[ti].name), remove: false, els: new Set() }));
      taskTrade[ti] ??= g.trade;
      for (const gu of guids) {
        const ei = byGuid.get(gu);
        if (ei !== undefined) g.els.add(ei);
      }
    }
  }

  // stagger within each task so work visibly sweeps across the building
  const stages: Stage[][] = elements.map(() => []);
  const taskElements: number[][] = schedule.tasks.map(() => []);
  for (const [ti, g] of groups) {
    const t = schedule.tasks[ti];
    const els = [...g.els];
    taskElements[ti] = els;
    if (!els.length) continue;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const ei of els) {
      const b = elements[ei].box;
      const cx = (b[0] + b[3]) / 2, cz = (b[2] + b[5]) / 2;
      if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cz < z0) z0 = cz; if (cz > z1) z1 = cz;
    }
    const alongX = x1 - x0 >= z1 - z0;
    const keyOf = (ei: number) => {
      const b = elements[ei].box;
      const along = alongX ? (b[0] + b[3]) / 2 - x0 : (b[2] + b[5]) / 2 - z0;
      return ctx[ei].level * 10000 + along;
    };
    els.sort((a, b) => keyOf(a) - keyOf(b));
    const D = Math.max(t.finish - t.start, 3_600_000);
    const n = els.length;
    const f = Math.min(1, Math.max(0.12, 6 / n));
    els.forEach((ei, r) => {
      const rank = n > 1 ? r / (n - 1) : 0;
      const s = t.start + rank * D * (1 - f);
      stages[ei].push({ task: ti, start: s, end: s + D * f, trade: g.trade, remove: g.remove || undefined });
    });
  }
  // tall elements (multi-storey walls) grow level by level with each level's task
  if (levels) {
    for (let ei = 0; ei < stages.length; ei++) {
      const st = stages[ei];
      if (!st.length || !TALL.has(ctx[ei].kind)) continue;
      st.sort((a, b) => a.start - b.start);
      const first = st[0];
      const e = elements[ei].box;
      const hgt = e[4] - e[1];
      if (hgt < 5) continue;
      const lv = levels.get(ctx[ei].building);
      const rule = ruleOf.get(`${first.task}:${ei}`);
      if (!lv || !rule) continue;
      const breaks = lv.filter((l) => l.elev > e[1] + 1 && l.elev < e[4] - 1);
      if (!breaks.length) continue;
      const t0 = schedule.tasks[first.task];
      const rel = (first.start - t0.start) / Math.max(1, t0.finish - t0.start);
      const relLen = (first.end - first.start) / Math.max(1, t0.finish - t0.start);
      const bands: Stage[] = [];
      let from = 0;
      let task = first.task;
      for (let k = 0; k <= breaks.length; k++) {
        const to = k < breaks.length ? (breaks[k].elev - e[1]) / hgt : 1;
        const tk = schedule.tasks[task];
        const D = tk.finish - tk.start;
        bands.push({ ...first, task, start: tk.start + rel * D, end: tk.start + (rel + relLen) * D, from, to });
        from = to;
        if (k < breaks.length) {
          const next = byRuleLevel.get(`${rule}|${ctx[ei].building}|${breaks[k].level}`);
          if (next === undefined) {
            bands[bands.length - 1].to = 1; // nothing scheduled above: finish with this task
            break;
          }
          task = next;
          if (!taskElements[next].includes(ei)) taskElements[next].push(ei);
        }
      }
      stages[ei] = [...bands, ...st.slice(1)];
    }
  }

  let linkedCount = 0;
  for (const st of stages) {
    if (!st.length) continue;
    linkedCount++;
    st.sort((a, b) => a.start - b.start);
    // Follow-on trades colour the element for their whole duration; only the
    // first appearance sweeps across the building.
    const built = st.findIndex((g) => g.to === undefined || g.to === 1);
    for (let k = 0; k < st.length; k++) {
      const g = st[k];
      if (k <= built || g.from !== undefined || g.remove) continue;
      const t = schedule.tasks[g.task];
      g.start = t.start;
      g.end = Math.max(t.finish, t.start + 3_600_000);
    }
    st.sort((a, b) => a.start - b.start);
  }
  return { ctx, stages, taskElements, taskTrade, linkedCount };
}

export function guessTrade(name: string): Trade {
  const r = RULES.find((x) => x.re.test(name));
  return r?.trade ?? 'interior';
}
