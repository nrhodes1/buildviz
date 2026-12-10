import { DAY, type RawRow, type Schedule, type Task } from './types';

/** Build a task tree from flat rows using their indentation. */
export function buildSchedule(name: string, rows: RawRow[]): Schedule {
  const tasks: Task[] = [];
  const stack: { indent: number; i: number }[] = [];
  for (const r of rows) {
    while (stack.length && stack[stack.length - 1].indent >= r.indent) stack.pop();
    const parent = stack.length ? stack[stack.length - 1].i : -1;
    const t: Task = {
      i: tasks.length,
      id: r.id,
      name: r.name.trim(),
      start: r.start,
      finish: Math.max(r.finish, r.start),
      actualStart: r.actualStart,
      actualFinish: r.actualFinish,
      parent,
      children: [],
      depth: stack.length,
      milestone: r.milestone ?? r.finish <= r.start,
    };
    tasks.push(t);
    if (parent >= 0) tasks[parent].children.push(t.i);
    stack.push({ indent: r.indent, i: t.i });
  }
  let start = Infinity, finish = -Infinity;
  for (const t of tasks) {
    if (t.start < start) start = t.start;
    if (t.finish > finish) finish = t.finish;
  }
  if (!tasks.length) start = finish = Date.UTC(2026, 0, 1);
  return { name, tasks, start, finish };
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** Parse many common schedule date formats to UTC midnight ms. Returns NaN if unparseable. */
export function parseDate(input: unknown): number {
  if (input == null || input === '') return NaN;
  if (input instanceof Date) return Date.UTC(input.getFullYear(), input.getMonth(), input.getDate());
  if (typeof input === 'number') {
    // Excel serial date
    if (input > 20000 && input < 80000) return Math.round(input - 25569) * DAY;
    return NaN;
  }
  let s = String(input).trim();
  s = s.replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/i, '').replace(/[*A]$/, '').trim();
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/))) {
    let y = +m[3];
    if (y < 100) y += 2000;
    return Date.UTC(y, +m[1] - 1, +m[2]);
  }
  if ((m = s.match(/^(\d{1,2})[-\s]([a-z]{3})[a-z]*[-\s,]+(\d{2,4})/i))) {
    let y = +m[3];
    if (y < 100) y += 2000;
    const mo = MONTHS[m[2].toLowerCase()];
    if (mo !== undefined) return Date.UTC(y, mo, +m[1]);
  }
  if ((m = s.match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{2,4})/i))) {
    let y = +m[3];
    if (y < 100) y += 2000;
    const mo = MONTHS[m[1].toLowerCase()];
    if (mo !== undefined) return Date.UTC(y, mo, +m[2]);
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? NaN : Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}
