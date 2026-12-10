import { readFileSync } from 'fs';
import { link, taskContext } from '../src/link/engine';
import { expandCollapsed } from '../src/schedule/expand';
// usage: npx tsx scripts/dump-links.ts elements.json schedule.json
// (produce them with dump-ifc.ts and dump-schedule.ts)
const m = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const s0 = JSON.parse(readFileSync(process.argv[3], 'utf8'));
const s = expandCollapsed(s0);
console.log('tasks', s0.tasks.length, '->', s.tasks.length, 'synthetic', s.tasks.filter((t: any) => t.synthetic).length);
const t0 = Date.now();
const L = link(m, s);
console.log('link ms', Date.now() - t0, 'linked', L.linkedCount, '/', m.elements.length);
const kc = new Map<string, [number, number]>();
L.ctx.forEach((c, i) => { const k = c.kind; const v = kc.get(k) ?? [0, 0]; v[0]++; if (L.stages[i].length) v[1]++; kc.set(k, v); });
console.log([...kc].sort((a, b) => b[1][0] - a[1][0]).map(([k, v]) => `${k} ${v[1]}/${v[0]}`).join('  '));
const bc = new Map<string, number>(); L.ctx.forEach(c => bc.set(c.building + c.level, (bc.get(c.building + c.level) ?? 0) + 1)); console.log([...bc].sort().join(' '));
const d = (x: number) => new Date(x).toISOString().slice(0, 10);
let shown = 0;
for (const t of s.tasks) if (!t.children.length && L.taskElements[t.i].length && shown++ < 400) {
  const tc = taskContext(s, t);
  if (/Building A|Garage/.test(JSON.stringify(s.tasks[t.parent]?.name ?? '')) || true) console.log(t.id.padEnd(8), d(t.start), String(L.taskElements[t.i].length).padStart(5), L.taskTrade[t.i]?.padEnd(9), t.name.slice(0, 50).padEnd(50), [...(tc.buildings ?? [])].join(''), [...(tc.levels ?? [])].join(','), tc.area ?? '');
}
// unlinked samples by kind
const un = new Map<string, number>(); L.ctx.forEach((c, i) => { if (!L.stages[i].length) { const k = c.kind + ' ' + c.building + c.level + ' ' + m.elements[i].type.slice(0, 40); un.set(k, (un.get(k) ?? 0) + 1); } });
console.log('UNLINKED'); [...un].sort((a, b) => b[1] - a[1]).slice(0, 40).forEach(x => console.log(' ', x[1], x[0]));
