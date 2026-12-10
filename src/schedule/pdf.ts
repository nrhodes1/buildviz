import { buildSchedule, parseDate } from './build';
import { DAY, type RawRow, type Schedule } from './types';

export interface TextItem {
  str: string;
  x: number;
  y: number;
  w: number;
}

type Col = 'id' | 'name' | 'dur' | 'start' | 'finish' | 'astart' | 'afinish' | 'other';

interface Header {
  cols: { kind: Col; x0: number; x1: number }[];
  y: number;
  nameX: number;
  right: number;
}

function classify(label: string): Col | null {
  const s = label.toLowerCase().replace(/\s+/g, ' ').trim();
  if (s === 'id' || s === 'activity id' || s === 'task id') return 'id';
  if (s === 'task name' || s === 'activity name' || s === 'name' || s === 'description') return 'name';
  if (s.includes('duration')) return 'dur';
  if (s.includes('actual') && s.includes('start')) return 'astart';
  if (s.includes('actual') && (s.includes('finish') || s.includes('end'))) return 'afinish';
  if (s.includes('baseline')) return 'other';
  if (s.includes('start')) return 'start';
  if (s.includes('finish') || s === 'end' || s.includes('end date')) return 'finish';
  return null;
}

function rowsOf(items: TextItem[]) {
  const sorted = items.filter((t) => t.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: TextItem[][] = [];
  for (const it of sorted) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last[0].y - it.y) < 2.2) last.push(it);
    else rows.push([it]);
  }
  for (const r of rows) r.sort((a, b) => a.x - b.x);
  return rows;
}

function findHeader(rows: TextItem[][]): Header | null {
  for (const r of rows) {
    const cols: Header['cols'] = [];
    for (const t of r) {
      const k = classify(t.str);
      if (k) cols.push({ kind: k, x0: t.x, x1: t.x + t.w });
    }
    const kinds = new Set(cols.map((c) => c.kind));
    if (kinds.has('name') && kinds.has('start') && kinds.has('finish')) {
      const name = cols.find((c) => c.kind === 'name')!;
      return { cols, y: r[0].y, nameX: name.x0, right: Math.max(...cols.map((c) => c.x1)) };
    }
  }
  return null;
}

/** Parse schedule rows from positioned text (e.g. an MS Project / P6 PDF print). */
export function parsePdfItems(pages: TextItem[][], name = 'Schedule'): Schedule {
  const out: RawRow[] = [];
  const seen = new Set<string>();
  for (const items of pages) {
    const rows = rowsOf(items);
    const h = findHeader(rows);
    if (!h) continue;
    const dataCols = h.cols.filter((c) => c.kind !== 'name' && c.kind !== 'id');
    const firstData = Math.min(...dataCols.map((c) => c.x0));
    for (const r of rows) {
      if (r[0].y >= h.y - 1) continue;
      const cells: Partial<Record<Col, string>> = {};
      let nameX = Infinity;
      const nameParts: string[] = [];
      for (const t of r) {
        const cx = t.x + t.w / 2;
        if (t.x > h.right + 12) continue; // gantt area
        if (t.x + t.w < h.nameX - 1) {
          cells.id = (cells.id ?? '') + t.str.trim();
        } else if (t.x < firstData - 4 && t.x + t.w <= firstData + 2) {
          nameParts.push(t.str.trim());
          nameX = Math.min(nameX, t.x);
        } else {
          let best: Header['cols'][number] | null = null, bd = Infinity;
          for (const c of dataCols) {
            const d = Math.abs((c.x0 + c.x1) / 2 - cx);
            if (d < bd) (bd = d), (best = c);
          }
          if (best) cells[best.kind] = ((cells[best.kind] ?? '') + ' ' + t.str).trim();
        }
      }
      const start = parseDate(cells.start);
      const finish = parseDate(cells.finish);
      if (!nameParts.length || isNaN(start) || isNaN(finish)) continue;
      const id = (cells.id ?? '').trim() || String(out.length + 1);
      if (seen.has(id)) continue;
      seen.add(id);
      const dur = parseFloat(cells.dur ?? '');
      const as = parseDate(cells.astart), af = parseDate(cells.afinish);
      out.push({
        id,
        name: nameParts.join(' ').replace(/\s+/g, ' '),
        start,
        finish: dur === 0 ? finish : finish + DAY,
        actualStart: isNaN(as) ? undefined : as,
        actualFinish: isNaN(af) ? undefined : af + DAY,
        indent: Math.round(nameX - h.nameX),
        milestone: dur === 0,
      });
    }
  }
  return buildSchedule(name, out);
}

/** Load a PDF with pdf.js and parse it. */
export async function parsePdf(bytes: Uint8Array, name: string, pdfjs: any): Promise<Schedule> {
  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  const pages: TextItem[][] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const items: TextItem[] = [];
    for (const it of tc.items as any[]) {
      if (!it.str) continue;
      items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width });
    }
    // Only keep pages that look like a schedule table (cheap pre-check).
    if (items.some((t) => /task name|activity name/i.test(t.str))) pages.push(items);
    page.cleanup();
  }
  await (doc.destroy?.() ?? doc.loadingTask?.destroy?.());
  return parsePdfItems(pages, name);
}
