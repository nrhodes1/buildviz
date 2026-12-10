import type { Schedule, Task } from './types';

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const BUILDING = /\b(?:building|bldg\.?)\s+([a-z])\b|\b(parking garage|garage)\b/i;

function buildingOf(s: Schedule, t: Task): string {
  for (let p: Task | undefined = t; p; p = p.parent >= 0 ? s.tasks[p.parent] : undefined) {
    const m = p.name.match(BUILDING);
    if (m && !/\+|buildings/i.test(p.name)) return (m[1] ?? 'G').toUpperCase();
  }
  return '';
}

/**
 * PDF prints often collapse repeated groups ("Units - 18 Total" on levels 2–5)
 * while one instance is expanded. Re-create the hidden children of a collapsed
 * task from an expanded sibling with the same name pattern, scaled to its dates.
 */
export function expandCollapsed(s: Schedule): Schedule {
  const templates = new Map<string, Task[]>();
  for (const t of s.tasks) {
    if (!t.children.length) continue;
    const k = norm(t.name);
    if (!templates.has(k)) templates.set(k, []);
    templates.get(k)!.push(t);
  }
  const numeric = s.tasks.every((t) => /^\d+$/.test(t.id));
  const out: Task[] = [];
  const remap = new Map<number, number>();

  const push = (t: Task) => {
    const nt: Task = { ...t, i: out.length, children: [] };
    out.push(nt);
    return nt;
  };

  for (let k = 0; k < s.tasks.length; k++) {
    const t = s.tasks[k];
    const nt = push(t);
    remap.set(t.i, nt.i);
    nt.parent = t.parent >= 0 ? remap.get(t.parent)! : -1;
    if (nt.parent >= 0) out[nt.parent].children.push(nt.i);
    if (t.children.length || t.milestone || t.finish - t.start < 3 * 86_400_000) continue;
    const next = s.tasks[k + 1];
    const hidden = numeric ? !!next && +next.id > +t.id + 1 : true;
    if (!hidden) continue;
    const cands = templates.get(norm(t.name));
    if (!cands) continue;
    const b = buildingOf(s, t);
    const tpl = cands.find((c) => buildingOf(s, c) === b) ?? cands[0];
    const span = Math.max(1, tpl.finish - tpl.start);
    const scale = (t.finish - t.start) / span;
    const snap = (ms: number) => Math.round(ms / 86_400_000) * 86_400_000;
    let n = 0;
    const copy = (src: Task, parent: Task) => {
      for (const ci of src.children) {
        const c = s.tasks[ci];
        const start = snap(t.start + (c.start - tpl.start) * scale);
        const finish = Math.max(start + (c.milestone ? 0 : 86_400_000), snap(t.start + (c.finish - tpl.start) * scale));
        const nc = push({
          ...c,
          id: `${t.id}.${++n}`,
          start,
          finish,
          parent: parent.i,
          depth: parent.depth + 1,
          children: [],
          synthetic: true,
        });
        parent.children.push(nc.i);
        copy(c, nc);
      }
    };
    copy(tpl, nt);
  }
  return { ...s, tasks: out };
}
