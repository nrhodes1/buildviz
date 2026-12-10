import { buildSchedule, parseDate } from './build';
import { DAY, type RawRow, type Schedule } from './types';

type Col = 'id' | 'name' | 'start' | 'finish' | 'astart' | 'afinish' | 'outline' | 'wbs' | 'dur';

function classify(h: string): Col | null {
  const s = h.toLowerCase().replace(/[_\s]+/g, ' ').trim();
  if (!s) return null;
  if (/^(id|task id|activity id|unique id|row|#)$/.test(s)) return 'id';
  if (/^(task name|name|activity name|activity|description|task|item)$/.test(s)) return 'name';
  if (/outline level|^level$|^indent/.test(s)) return 'outline';
  if (/^wbs|outline number/.test(s)) return 'wbs';
  if (/duration/.test(s)) return 'dur';
  if (/actual/.test(s) && /start/.test(s)) return 'astart';
  if (/actual/.test(s) && /(finish|end)/.test(s)) return 'afinish';
  if (/baseline/.test(s)) return null;
  if (/start|begin/.test(s)) return 'start';
  if (/finish|end|complete/.test(s)) return 'finish';
  return null;
}

/** Parse a table (array of rows) into a schedule. */
export function parseTable(rows: unknown[][], name: string): Schedule {
  let header = -1;
  let map: Partial<Record<Col, number>> = {};
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const m: Partial<Record<Col, number>> = {};
    rows[r].forEach((c, i) => {
      const k = classify(String(c ?? ''));
      if (k && m[k] === undefined) m[k] = i;
    });
    if (m.name !== undefined && m.start !== undefined && m.finish !== undefined) {
      header = r;
      map = m;
      break;
    }
  }
  if (header < 0) throw new Error('No task / start / finish columns found');
  const out: RawRow[] = [];
  for (let r = header + 1; r < rows.length; r++) {
    const row = rows[r];
    const rawName = String(row[map.name!] ?? '');
    if (!rawName.trim()) continue;
    const start = parseDate(row[map.start!]);
    const finish = parseDate(row[map.finish!]);
    if (isNaN(start) || isNaN(finish)) continue;
    let indent = 0;
    if (map.outline !== undefined && row[map.outline] !== '' && row[map.outline] != null) indent = Number(row[map.outline]) || 0;
    else if (map.wbs !== undefined && row[map.wbs]) indent = String(row[map.wbs]).split('.').length;
    else indent = (rawName.match(/^\s*/)?.[0].length ?? 0) / 2;
    const dur = map.dur !== undefined ? parseFloat(String(row[map.dur] ?? '')) : NaN;
    const as = map.astart !== undefined ? parseDate(row[map.astart]) : NaN;
    const af = map.afinish !== undefined ? parseDate(row[map.afinish]) : NaN;
    const milestone = dur === 0 || finish < start;
    out.push({
      id: map.id !== undefined ? String(row[map.id] ?? r) : String(r),
      name: rawName,
      start,
      finish: milestone ? start : finish + DAY,
      actualStart: isNaN(as) ? undefined : as,
      actualFinish: isNaN(af) ? undefined : af + DAY,
      indent,
      milestone,
    });
  }
  return buildSchedule(name, out);
}

export async function parseSpreadsheet(bytes: Uint8Array, name: string): Promise<Schedule> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(bytes, { type: 'array', cellDates: true });
  let best: Schedule | null = null;
  let lastErr: unknown = null;
  for (const sn of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sn], { header: 1, raw: true, defval: '' });
    try {
      const s = parseTable(rows, name);
      if (!best || s.tasks.length > best.tasks.length) best = s;
    } catch (e) {
      lastErr = e;
    }
  }
  if (!best) throw lastErr ?? new Error('Empty spreadsheet');
  return best;
}
