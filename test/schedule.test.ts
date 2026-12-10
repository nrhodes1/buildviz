import { describe, expect, it } from 'vitest';
import { parseDate } from '../src/schedule/build';
import { expandCollapsed } from '../src/schedule/expand';
import { parsePdfItems, type TextItem } from '../src/schedule/pdf';
import { parseTable } from '../src/schedule/table';
import { DAY } from '../src/schedule/types';

const D = (s: string) => Date.parse(s + 'T00:00:00Z');

describe('parseDate', () => {
  it('reads common schedule formats', () => {
    expect(parseDate('Wed 8/19/26')).toBe(D('2026-08-19'));
    expect(parseDate('2027-03-05')).toBe(D('2027-03-05'));
    expect(parseDate('05-Mar-27')).toBe(D('2027-03-05'));
    expect(parseDate('Mar 5, 2027')).toBe(D('2027-03-05'));
    expect(parseDate('12/1/2028 A')).toBe(D('2028-12-01'));
    expect(parseDate(46000)).toBe(D('2025-12-09')); // Excel serial
    expect(parseDate('')).toBeNaN();
  });
});

/** Builds text items laid out like an MS Project print. */
function page(rows: [string, number, string, string, string, string][]): TextItem[] {
  const items: TextItem[] = [
    { str: 'ID', x: 45, y: 700, w: 7 },
    { str: 'Task Name', x: 63, y: 700, w: 36 },
    { str: 'Duration', x: 518, y: 700, w: 26 },
    { str: 'Start', x: 570, y: 700, w: 20 },
    { str: 'Finish', x: 630, y: 700, w: 25 },
  ];
  rows.forEach(([id, indent, name, dur, start, finish], k) => {
    const y = 680 - k * 10;
    items.push(
      { str: id, x: 41, y, w: 12 },
      { str: name, x: 63 + indent * 10, y, w: name.length * 3.5 },
      { str: dur, x: 532, y, w: 20 },
      { str: start, x: 574, y, w: 37 },
      { str: finish, x: 636, y, w: 37 },
      { str: name, x: 800, y, w: 50 }, // gantt bar label: must be ignored
    );
  });
  return items;
}

describe('parsePdfItems', () => {
  it('reads rows, hierarchy from indentation, and ignores gantt labels', () => {
    const s = parsePdfItems([
      page([
        ['1', 0, 'Building A', '20 days', 'Mon 1/4/27', 'Fri 1/29/27'],
        ['2', 1, 'Frame - Level 2 Walls', '5 days', 'Mon 1/4/27', 'Fri 1/8/27'],
        ['3', 1, 'Frame - Level 3 Walls', '5 days', 'Mon 1/11/27', 'Fri 1/15/27'],
        ['4', 1, 'Framing Complete', '0 days', 'Fri 1/15/27', 'Fri 1/15/27'],
      ]),
    ]);
    expect(s.tasks.map((t) => t.name)).toEqual(['Building A', 'Frame - Level 2 Walls', 'Frame - Level 3 Walls', 'Framing Complete']);
    expect(s.tasks[1].parent).toBe(0);
    expect(s.tasks[0].children).toEqual([1, 2, 3]);
    expect(s.tasks[1].start).toBe(D('2027-01-04'));
    expect(s.tasks[1].finish).toBe(D('2027-01-08') + DAY);
    expect(s.tasks[3].milestone).toBe(true);
  });
});

describe('parseTable', () => {
  it('uses outline level when present', () => {
    const s = parseTable(
      [
        ['Project schedule'],
        ['ID', 'Outline Level', 'Task Name', 'Start', 'Finish', 'Actual Finish'],
        [1, 1, 'Structure', '2027-01-04', '2027-02-01', ''],
        [2, 2, 'Slab on grade', '2027-01-04', '2027-01-08', '2027-01-12'],
      ],
      'x',
    );
    expect(s.tasks).toHaveLength(2);
    expect(s.tasks[1].parent).toBe(0);
    expect(s.tasks[1].actualFinish).toBe(D('2027-01-12') + DAY);
  });
});

describe('expandCollapsed', () => {
  it('recreates hidden children from an expanded twin, scaled to dates', () => {
    const s = parsePdfItems([
      page([
        ['10', 0, 'Level 6 Fitout', '10 days', 'Mon 3/1/27', 'Fri 3/12/27'],
        ['11', 1, 'Units - 12 Total', '10 days', 'Mon 3/1/27', 'Fri 3/12/27'],
        ['12', 2, 'Hang GWB', '5 days', 'Mon 3/1/27', 'Fri 3/5/27'],
        ['13', 2, 'Install MEP Finishes', '5 days', 'Mon 3/8/27', 'Fri 3/12/27'],
        ['20', 0, 'Level 5 Fitout', '20 days', 'Mon 4/5/27', 'Fri 4/30/27'],
        ['21', 1, 'Units - 18 Total', '20 days', 'Mon 4/5/27', 'Fri 4/30/27'],
        ['30', 0, 'Next', '1 day', 'Mon 5/3/27', 'Mon 5/3/27'],
      ]),
    ]);
    const e = expandCollapsed(s);
    const units5 = e.tasks.find((t) => t.name === 'Units - 18 Total')!;
    expect(units5.children).toHaveLength(2);
    const [a, b] = units5.children.map((i) => e.tasks[i]);
    expect(a.name).toBe('Hang GWB');
    expect(a.synthetic).toBe(true);
    expect(a.start).toBe(units5.start);
    expect(b.finish).toBeLessThanOrEqual(units5.finish + DAY);
    expect(b.start).toBeGreaterThan(a.start);
  });
});
