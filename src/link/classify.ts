import type { ElementInfo, StoreyInfo } from '../model/types';

/** Component kinds the linker reasons about. */
export type Kind =
  | 'foundation'
  | 'slabOnGrade'
  | 'deck'
  | 'steel'
  | 'cmu'
  | 'extWall'
  | 'structWall'
  | 'partition'
  | 'floor'
  | 'roofFrame'
  | 'roofing'
  | 'roofItem'
  | 'terrace'
  | 'window'
  | 'curtainWall'
  | 'extDoor'
  | 'door'
  | 'facade'
  | 'precast'
  | 'stair'
  | 'railing'
  | 'elevator'
  | 'ceiling'
  | 'hvac'
  | 'sprinkler'
  | 'electrical'
  | 'tub'
  | 'plumbingFixture'
  | 'light'
  | 'diffuser'
  | 'casework'
  | 'counter'
  | 'appliance'
  | 'shade'
  | 'accessory'
  | 'base'
  | 'furniture'
  | 'signage'
  | 'equipment'
  | 'site'
  | 'existing'
  | 'other';

/** 'G' = parking garage, '' = site / unknown */
export type Building = string;

export interface ElementCtx {
  kind: Kind;
  building: Building;
  /** 1..n; roof = 90, penthouse = 91; 0 = ground / unknown */
  level: number;
  corridor: boolean;
}

const has = (s: string, re: RegExp) => re.test(s);

export function kindOf(e: ElementInfo): Kind {
  const t = e.type.toUpperCase();
  const fam = t.split(':')[0];
  const mats = e.materials.join(' ').toUpperCase();
  const c = e.cls;
  if (has(t, /EXISTING|\bDEMO/)) return 'existing';

  switch (c) {
    case 'IFCWALL':
    case 'IFCWALLSTANDARDCASE':
    case 'IFCWALLELEMENTEDCASE': {
      const code = t.replace(/^BASIC WALL:/, '');
      if (has(code, /RETAINING|^C\d|FOUNDATION|FDN/)) return 'foundation';
      if (has(code, /CMU|MASONRY UNIT|BLOCK/) && !has(code, /BRICK SCREEN/)) return 'cmu';
      if (has(code, /ROOF CURB|PARAPET/)) return 'roofItem';
      if (has(code, /RAILING/)) return 'railing';
      if (e.external === 1 || has(code, /^X\d/)) return 'extWall';
      if (has(code, /^S\d|^SH\d|CORRIDOR|SHAFT/) || e.bearing === 1) return 'structWall';
      return 'partition';
    }
    case 'IFCCURTAINWALL':
      return has(t, /INT_|GUARD|INTERIOR/) && e.external !== 1 ? 'door' : 'curtainWall';
    case 'IFCPLATE':
    case 'IFCMEMBER':
      if (has(t, /STRINGER|CARRIAGE/)) return 'stair';
      return has(t, /INT/) && e.external !== 1 ? 'door' : 'curtainWall';
    case 'IFCWINDOW':
      return 'window';
    case 'IFCDOOR':
      if (has(t, /ELEVATO/)) return 'elevator';
      if (has(t, /OVERHEAD|EXT|STOREFRONT/) || e.external === 1) return 'extDoor';
      if (has(t, /ACCESS_PANEL|ACCESS PANEL/)) return 'ceiling';
      return 'door';
    case 'IFCSLAB': {
      if (has(t, /LANDING/)) return 'stair';
      if (has(t, /TAPERED INSULATION|_MASS/)) return 'roofing';
      if (has(t, /TERRACE|PAVER|BALCONY/)) return 'terrace';
      if (has(t, /BASIC ROOF|ROOF/)) return 'roofFrame';
      if (has(t, /SOG|SLAB ON GRADE|PAD/)) return 'slabOnGrade';
      if (has(t, /CONC|DECK/)) return 'deck';
      if (has(t, /PRECAST|DOUBLE TEE/)) return 'precast';
      return 'floor';
    }
    case 'IFCROOF':
      if (has(t, /TAPERED INSULATION|_MASS/)) return 'roofing';
      if (has(t, /WALKING|TERRACE|PAVER|BALCONY/)) return 'terrace';
      return 'roofFrame';
    case 'IFCBEAM':
      return has(t, /PRECAST|TEE/) ? 'precast' : 'steel';
    case 'IFCCOLUMN':
      return has(t, /PRECAST/) ? 'precast' : 'steel';
    case 'IFCFOOTING':
    case 'IFCPILE':
      return 'foundation';
    case 'IFCSTAIR':
    case 'IFCSTAIRFLIGHT':
    case 'IFCRAMP':
    case 'IFCRAMPFLIGHT':
      return 'stair';
    case 'IFCRAILING':
      return 'railing';
    case 'IFCCOVERING':
      if (has(t, /SOFFIT/) && has(t, /METAL/)) return 'facade';
      return 'ceiling';
    case 'IFCTRANSPORTELEMENT':
      return 'elevator';
    case 'IFCDISTRIBUTIONCONTROLELEMENT':
    case 'IFCALARM':
    case 'IFCSENSOR':
      return 'electrical';
    case 'IFCFLOWSEGMENT':
    case 'IFCFLOWFITTING':
    case 'IFCDUCTSEGMENT':
    case 'IFCPIPESEGMENT':
      return 'hvac';
    case 'IFCFLOWTERMINAL':
    case 'IFCLIGHTFIXTURE':
    case 'IFCSANITARYTERMINAL':
    case 'IFCAIRTERMINAL':
    case 'IFCFIRESUPPRESSIONTERMINAL':
      if (has(t, /SPRINKLER/)) return 'sprinkler';
      if (has(t, /TUB|SHOWER/)) return 'tub';
      if (has(t, /LIGHT|LAMP|SCONCE|DOWNLIGHT|ULT-|DL\b|LED|LUMIN|FIXTURE|EXIT/)) return 'light';
      if (has(t, /DIFFUSER|GRILLE|EXHAUST|REGISTER/)) return 'diffuser';
      if (has(t, /VANITY CABINET/)) return 'casework';
      if (has(t, /HYDRANT|SPOUT|RAIN_WATER|DRAIN/)) return 'roofItem';
      if (has(t, /NETWORK|ELECTRONICS|OUTLET/)) return 'electrical';
      return 'plumbingFixture';
    case 'IFCFURNISHINGELEMENT':
    case 'IFCFURNITURE':
      if (has(t, /12 35|CABINET|BASE -|WALL -|PANTRY|MILLWORK|CASEWORK|VANITY|LINEN|SHELV/)) return 'casework';
      if (has(t, /COUNTER ?TOP/)) return 'counter';
      if (has(t, /MIRROR/)) return 'accessory';
      return 'furniture';
    case 'IFCBUILDINGELEMENTPROXY':
    case 'IFCFLOWMOVINGDEVICE':
    case 'IFCFLOWSTORAGEDEVICE':
    case 'IFCENERGYCONVERSIONDEVICE':
    case 'IFCFLOWCONTROLLER':
    case 'IFCFLOWTREATMENTDEVICE':
    case 'IFCDISCRETEACCESSORY':
    case 'IFCFASTENER':
    case 'IFCELECTRICAPPLIANCE':
    default:
      return proxyKind(t, fam, mats, e);
  }
}

function proxyKind(t: string, fam: string, mats: string, e: ElementInfo): Kind {
  if (has(t, /WALL SWEEP:.*BASE|RUBBER WALL BASE|WALL BASE/)) return 'base';
  if (has(t, /PARAPET CAP|ROOF DRAIN|ROOF CURB|ROOF HATCH/)) return 'roofItem';
  if (has(t, /WALL SWEEP|BATTEN|AWNING|CANOPY(?!.*PV)|TRIM|CORNICE/)) return 'facade';
  if (has(t, /ROLLER|SHADE|BLIND/)) return 'shade';
  if (has(t, /DIFFUSER|EXHAUST|GRILLE|REGISTER/)) return 'diffuser';
  if (has(t, /FCU|DUCT|UNIT HEATER|HEATER|DOAS|AHU|RTU|ERV|HRV|FAN/)) return has(t, /DOAS|RTU|AHU|ERV|HRV/) ? 'equipment' : 'hvac';
  if (has(t, /REFRIGERATOR|FRIDGE|DISHWASHER|MICROWAVE|RANGE|OVEN|WASHER|DRYER|LAUNDRY|COMPACTOR/)) return 'appliance';
  if (has(t, /KITCHEN TYPE|CABINET(?!.*(FIRE|AED|ACCESS))|CASEWORK|MILLWORK/)) return 'casework';
  if (has(t, /ROBE|TOWEL|GRAB BAR|TOILET PAPER|PAPER DISP|SEAT COVER|NAPKIN|SHOWER CURTAIN|ROD,|MIRROR|ACCESSORY/)) return 'accessory';
  if (has(t, /SHOWER|TUB/)) return 'tub';
  if (has(t, /OUTLET|CAMERA|SECURITY|EXIT SIGN|INTERCOM|DISCONNECT|PANEL|SWITCH|DATA|ALARM|SMOKE|STROBE|EV|CHARGER|ELECTRICAL/)) return 'electrical';
  if (has(t, /FIRE_SAFETY|EXTINGUISHER|AED|EMERGENCY/)) return 'accessory';
  if (has(t, /ACCESS DOOR|ACCESS PANEL|ACCESS_PANEL/)) return 'ceiling';
  if (has(t, /SIGN/)) return 'signage';
  if (has(t, /PARKING SPACE|PARKING SYMBOL|DIRECTION ARROW|DUMPSTER|BIKE|SPACE SAVER|BENCH|PLANTER|BOLLARD|FIXIT|AIR KIT/)) return 'site';
  if (has(t, /SOLAR|PV /)) return 'equipment';
  if (has(t, /ELEVATOR|LIFT/)) return 'elevator';
  if (has(t, /CHUTE|PLUMBING|GENERATOR|TRANSFORMER|SWITCHGEAR|VAULT|TANK|PUMP|BOILER|HEATER/)) return 'equipment';
  if (has(t, /OVERHEAD.?DOOR/)) return 'extDoor';
  if (has(t, /STUD|COORDINATION/)) return 'other';
  if (has(t, /ENSCAPE|PILLOW|ARMCHAIR|TABLE|BOOK|NOTEBOOK|SITTING|STANDING/)) return 'furniture';
  if (has(mats, /CONCRETE/)) return 'precast';
  return 'other';
}

interface BuildingStoreys {
  key: Building;
  levels: { level: number; elev: number }[];
}

/** Parse a storey name like "BLDG A - LEVEL 3", "Level 2", "PARKING STRUCTURE - UPPER". */
export function parseStorey(name: string): { building: Building; level: number } {
  const n = name.toUpperCase();
  let building: Building = '';
  let m = n.match(/\b(?:BLDG|BUILDING|BLD)\.?\s*([A-Z0-9]{1,2})\b/);
  if (m) building = m[1];
  else if (/PARK|GARAGE|PG\b/.test(n)) building = 'G';
  let level = 0;
  if ((m = n.match(/\b(?:LEVEL|LVL|FLOOR|L)\s*-?\s*(\d{1,2})\b/))) level = +m[1];
  else if ((m = n.match(/\b(\d{1,2})(?:ST|ND|RD|TH)\s+FLOOR/))) level = +m[1];
  else if (/PENTHOUSE|MECH/.test(n)) level = 91;
  else if (/ROOF/.test(n)) level = 90;
  else if (/LOWER|BASEMENT|CELLAR|P1/.test(n)) level = 1;
  else if (/UPPER|DECK|P2/.test(n)) level = 2;
  else if (/GROUND|GRADE/.test(n)) level = 1;
  return { building, level };
}

/** Level elevations per building, sorted bottom-up. */
export function buildingLevels(storeys: StoreyInfo[]) {
  const out = new Map<Building, { level: number; elev: number }[]>();
  for (const s of storeys) {
    const p = parseStorey(s.name);
    if (!p.building && !p.level) continue;
    if (!out.has(p.building)) out.set(p.building, []);
    out.get(p.building)!.push({ level: p.level, elev: s.elev });
  }
  for (const v of out.values()) v.sort((a, b) => a.elev - b.elev);
  return out;
}

/**
 * Work out building, level and kind for every element. Building comes from the
 * storey name but is corrected by footprint: Revit levels are frequently shared
 * between buildings, so an element hosted on "BLDG C - PENTHOUSE" that sits inside
 * building A's footprint is treated as building A.
 */
export function classifyElements(elements: ElementInfo[], storeys: StoreyInfo[]): ElementCtx[] {
  const parsed = new Map(storeys.map((s) => [s.name, parseStorey(s.name)]));
  const byBuilding = new Map<Building, BuildingStoreys>();
  for (const s of storeys) {
    const p = parsed.get(s.name)!;
    if (!p.building && !p.level) continue;
    let b = byBuilding.get(p.building);
    if (!b) byBuilding.set(p.building, (b = { key: p.building, levels: [] }));
    b.levels.push({ level: p.level, elev: s.elev });
  }
  for (const b of byBuilding.values()) b.levels.sort((x, y) => x.elev - y.elev);

  const kinds = elements.map(kindOf);

  // Footprints from structural elements, robust to outliers.
  const prints = new Map<Building, number[]>();
  const sample = new Map<Building, { x: number[]; z: number[] }>();
  elements.forEach((e, i) => {
    const k = kinds[i];
    if (!/extWall|structWall|partition|floor|deck|slabOnGrade|foundation|cmu|precast|roofFrame/.test(k)) return;
    const b = parsed.get(e.storey)?.building ?? '';
    let s = sample.get(b);
    if (!s) sample.set(b, (s = { x: [], z: [] }));
    s.x.push(e.box[0], e.box[3]);
    s.z.push(e.box[2], e.box[5]);
  });
  for (const [b, s] of sample) {
    if (s.x.length < 40) continue; // too little to call it a modelled building
    s.x.sort((a, b) => a - b);
    s.z.sort((a, b) => a - b);
    const q = (a: number[], f: number) => a[Math.floor((a.length - 1) * f)];
    prints.set(b, [q(s.x, 0.01) - 1, q(s.z, 0.01) - 1, q(s.x, 0.99) + 1, q(s.z, 0.99) + 1]);
  }
  const inside = (p: number[], x: number, z: number) => x >= p[0] && x <= p[2] && z >= p[1] && z <= p[3];
  // a model of a single building: strays on other buildings' levels belong to it
  const housing = [...prints.keys()].filter((b) => b && b !== 'G');
  const only = housing.length === 1 ? housing[0] : null;

  return elements.map((e, i) => {
    const kind = kinds[i];
    const sp = parsed.get(e.storey) ?? { building: '', level: 0 };
    let building = sp.building;
    const cx = (e.box[0] + e.box[3]) / 2, cz = (e.box[2] + e.box[5]) / 2;
    const own = prints.get(building);
    if (!own || !inside(own, cx, cz)) {
      for (const [b, p] of prints) {
        if (b !== building && inside(p, cx, cz)) {
          building = b;
          break;
        }
      }
      if (only && building && building !== 'G' && !prints.has(building)) building = only;
    }
    let level = sp.level;
    const bs = byBuilding.get(building);
    if (bs && bs.levels.length && (building !== sp.building || level === 0 || kind === 'facade')) {
      // horizontal elements belong to the level at their top; others at their base
      const horizontal = /floor|deck|slabOnGrade|roofFrame|roofing|terrace|ceiling/.test(kind);
      const y = horizontal ? e.box[4] + 0.15 : e.box[1] + 0.3;
      let best = bs.levels[0];
      for (const l of bs.levels) if (l.elev <= y) best = l;
      level = best.level;
    }
    const corridor = /CORRIDOR/i.test(e.type);
    return { kind, building, level, corridor };
  });
}
