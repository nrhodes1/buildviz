import { describe, expect, it } from 'vitest';
import { kindOf, parseStorey } from '../src/link/classify';
import { link, taskContext } from '../src/link/engine';
import type { ElementInfo, StoreyInfo } from '../src/model/types';
import { buildSchedule } from '../src/schedule/build';
import { DAY, type RawRow } from '../src/schedule/types';

const D = (s: string) => Date.parse(s + 'T00:00:00Z');

let nextId = 1;
function el(cls: string, type: string, storey: string, box: number[], extra: Partial<ElementInfo> = {}): ElementInfo {
  const id = nextId++;
  return { id, guid: `g${id}`, cls, name: type, type, storey, parent: 0, external: -1, bearing: -1, materials: [], box, ...extra };
}

const storeys: StoreyInfo[] = [
  { id: 1, name: 'BLDG A - LEVEL 1', elev: 0 },
  { id: 2, name: 'BLDG A - LEVEL 2', elev: 3.6 },
  { id: 3, name: 'BLDG A - LEVEL 3', elev: 6.7 },
  { id: 4, name: 'BLDG A - ROOF', elev: 9.8 },
];

function row(id: string, indent: number, name: string, start: string, days: number): RawRow {
  return { id, name, indent, start: D(start), finish: D(start) + days * DAY };
}

describe('classify', () => {
  it('parses storey names', () => {
    expect(parseStorey('BLDG A - LEVEL 3')).toEqual({ building: 'A', level: 3 });
    expect(parseStorey('PARKING STRUCTURE - UPPER')).toEqual({ building: 'G', level: 2 });
    expect(parseStorey('Level 02')).toEqual({ building: '', level: 2 });
    expect(parseStorey('BLDG C - ROOF').level).toBe(90);
  });
  it('recognises components from Revit type names', () => {
    expect(kindOf(el('IFCWALLSTANDARDCASE', 'Basic Wall:X6.30 - WOOD + FCP', 'x', [0, 0, 0, 1, 1, 1]))).toBe('extWall');
    expect(kindOf(el('IFCWALLSTANDARDCASE', 'Basic Wall:NS9.0 - 362', 'x', [0, 0, 0, 1, 1, 1]))).toBe('partition');
    expect(kindOf(el('IFCSLAB', 'Floor:FL6 - 18" WOOD TRUSS', 'x', [0, 0, 0, 1, 1, 1]))).toBe('floor');
    expect(kindOf(el('IFCBUILDINGELEMENTPROXY', 'Refrigerator - Single Door:30" X 30"', 'x', [0, 0, 0, 1, 1, 1]))).toBe('appliance');
    expect(kindOf(el('IFCFURNISHINGELEMENT', '12 35 01 - Base - Double Door - Sink:SB33', 'x', [0, 0, 0, 1, 1, 1]))).toBe('casework');
  });
});

describe('link', () => {
  // a small building A: walls on L2 and L3, a tall exterior wall spanning L2→roof, floors, fixtures
  const elements: ElementInfo[] = [];
  for (let i = 0; i < 20; i++) {
    elements.push(el('IFCWALLSTANDARDCASE', 'Basic Wall:F9.1 - 150', 'BLDG A - LEVEL 1', [i * 2, 0, 0, i * 2 + 1, 3.5, 1]));
  }
  const wallL2 = el('IFCWALLSTANDARDCASE', 'Basic Wall:X6.30 - WOOD + FCP', 'BLDG A - LEVEL 2', [0, 3.6, 0, 10, 6.6, 0.3], { external: 1 });
  const wallL3 = el('IFCWALLSTANDARDCASE', 'Basic Wall:X6.30 - WOOD + FCP', 'BLDG A - LEVEL 3', [0, 6.7, 0, 10, 9.7, 0.3], { external: 1 });
  const tall = el('IFCWALLSTANDARDCASE', 'Basic Wall:X6.30 - WOOD + FCP', 'BLDG A - LEVEL 2', [20, 3.6, 0, 30, 9.7, 0.3], { external: 1 });
  const floor3 = el('IFCSLAB', 'Floor:FL6 - 18" WOOD TRUSS', 'BLDG A - LEVEL 3', [0, 6.2, 0, 30, 6.7, 10]);
  const partition = el('IFCWALLSTANDARDCASE', 'Basic Wall:NS9.0 - 362', 'BLDG A - LEVEL 3', [2, 6.7, 2, 6, 9.5, 2.2]);
  const corridor = el('IFCWALLSTANDARDCASE', 'Basic Wall:S6.40 - 2X6 CORRIDOR - 1 HR', 'BLDG A - LEVEL 3', [2, 6.7, 5, 26, 9.5, 5.2]);
  const sink = el('IFCFLOWTERMINAL', 'Sink-Vanity:LV-1', 'BLDG A - LEVEL 3', [3, 7.5, 3, 3.5, 8.3, 3.5]);
  elements.push(wallL2, wallL3, tall, floor3, partition, corridor, sink);
  const idx = (e: ElementInfo) => elements.indexOf(e);

  const schedule = buildSchedule('s', [
    row('1', 0, 'Building A - Structure (3 Levels, 12 Units & Common Areas)', '2027-01-04', 60),
    row('2', 1, 'Frame - Level 2 Walls', '2027-01-04', 5),
    row('3', 1, 'Frame - Level 3 Floors', '2027-01-11', 3),
    row('4', 1, 'Frame - Level 3 Walls', '2027-01-14', 5),
    row('5', 0, 'Building A - Interior', '2027-03-01', 60),
    row('6', 1, 'Level 3 Fitout', '2027-03-01', 30),
    row('7', 2, 'Units - 6 Total', '2027-03-01', 30),
    row('8', 3, 'Hang GWB', '2027-03-01', 5),
    row('9', 3, 'Install MEP Finishes', '2027-03-15', 5),
    row('10', 2, 'Corridor (Level 3)', '2027-03-01', 30),
    row('11', 3, 'Walls & Partial Ceilings - Drywall and Tape', '2027-03-08', 4),
    row('12', 1, 'Senior Superintendent (façade, finishes)', '2027-01-01', 300),
  ]);
  const L = link({ elements, storeys }, schedule);
  const tasksOf = (e: ElementInfo) => L.stages[idx(e)].map((g) => schedule.tasks[g.task].name);

  it('reads building, level and area from the task tree', () => {
    const c = taskContext(schedule, schedule.tasks[8]);
    expect([...c.buildings!]).toEqual(['A']);
    expect([...c.levels!]).toEqual([3]);
    expect(c.area).toBe('units');
  });

  it('links framing by level', () => {
    expect(tasksOf(wallL2)).toEqual(['Frame - Level 2 Walls']);
    expect(tasksOf(wallL3)).toEqual(['Frame - Level 3 Walls']);
    expect(tasksOf(floor3)).toEqual(['Frame - Level 3 Floors']);
  });

  it('grows multi-storey walls level by level', () => {
    const st = L.stages[idx(tall)];
    expect(st.map((g) => schedule.tasks[g.task].name)).toEqual(['Frame - Level 2 Walls', 'Frame - Level 3 Walls']);
    expect(st[0].from).toBe(0);
    expect(st[0].to).toBeCloseTo((6.7 - 3.6) / (9.7 - 3.6));
    expect(st[1].to).toBe(1);
  });

  it('sends corridor walls to corridor tasks and unit work to unit tasks', () => {
    expect(tasksOf(corridor)).toContain('Walls & Partial Ceilings - Drywall and Tape');
    expect(tasksOf(corridor)).not.toContain('Hang GWB');
    expect(tasksOf(partition)).toContain('Hang GWB');
    expect(tasksOf(sink)).toEqual(['Install MEP Finishes']);
  });

  it('ignores staffing and admin tasks', () => {
    expect(L.taskElements[11]).toHaveLength(0);
  });
});
