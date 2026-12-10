import * as W from 'web-ifc';
import type { ElementInfo, GeometryBatch, ModelData, Progress, StoreyInfo } from './types';

type Api = W.IfcAPI;

const SKIP = new Set([
  'IFCOPENINGELEMENT',
  'IFCSPACE',
  'IFCDISTRIBUTIONPORT',
  'IFCANNOTATION',
  'IFCGRID',
  'IFCSITE',
  'IFCBUILDING',
  'IFCBUILDINGSTOREY',
  'IFCVIRTUALELEMENT',
]);

const v = (x: any) => (x && typeof x === 'object' && 'value' in x ? x.value : x);
const str = (x: any) => {
  const s = v(x);
  return typeof s === 'string' ? s : '';
};
const ref = (x: any): number => (x && typeof x === 'object' && x.type === 5 ? x.value : 0);
const refs = (x: any): number[] => (Array.isArray(x) ? x.map(ref).filter(Boolean) : []);

/** IFC strings use \X2\hhhh\X0\ escapes for unicode. */
function decode(s: string) {
  if (!s || s.indexOf('\\') < 0) return s;
  return s
    .replace(/\\X2\\([0-9A-F]+)\\X0\\/gi, (_, hex: string) => {
      let out = '';
      for (let i = 0; i < hex.length; i += 4) out += String.fromCharCode(parseInt(hex.substr(i, 4), 16));
      return out;
    })
    .replace(/\\S\\(.)/g, (_, c: string) => String.fromCharCode(c.charCodeAt(0) + 128));
}

export async function extract(api: Api, bytes: Uint8Array, name: string, progress: Progress = () => {}): Promise<ModelData> {
  progress('Opening', 0);
  const model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true, CIRCLE_SEGMENTS: 12 });
  try {
    return readModel(api, model, name, progress);
  } finally {
    api.CloseModel(model);
  }
}

function readModel(api: Api, m: number, name: string, progress: Progress): ModelData {
  const ids = (t: number) => {
    const vec = api.GetLineIDsWithType(m, t, true);
    const out: number[] = [];
    for (let i = 0; i < vec.size(); i++) out.push(vec.get(i));
    return out;
  };
  const line = (id: number) => api.GetLine(m, id, false);

  // ── spatial containment ────────────────────────────────────────────────
  progress('Reading structure', 0.02);
  const storeyOf = new Map<number, number>();
  for (const rid of ids(W.IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
    const r = line(rid);
    const s = ref(r.RelatingStructure);
    for (const e of refs(r.RelatedElements)) storeyOf.set(e, s);
  }
  const parentOf = new Map<number, number>();
  for (const rid of ids(W.IFCRELAGGREGATES)) {
    const r = line(rid);
    const p = ref(r.RelatingObject);
    for (const e of refs(r.RelatedObjects)) parentOf.set(e, p);
  }

  const storeyName = new Map<number, string>();
  const storeys: StoreyInfo[] = [];
  const coord = api.GetCoordinationMatrix(m);
  const unit = lengthUnitScale(api, m, ids);
  for (const sid of ids(W.IFCBUILDINGSTOREY)) {
    const s = line(sid);
    const n = decode(str(s.Name)) || decode(str(s.LongName)) || `Storey ${sid}`;
    storeyName.set(sid, n);
    // web-ifc returns Y-up world coords; IFC Z becomes Y.
    const elev = (Number(v(s.Elevation)) || 0) * unit + coord[13];
    storeys.push({ id: sid, name: n, elev });
  }

  // ── properties: IsExternal / LoadBearing ──────────────────────────────
  progress('Reading properties', 0.05);
  const external = new Map<number, boolean>();
  const bearing = new Map<number, boolean>();
  for (const rid of ids(W.IFCRELDEFINESBYPROPERTIES)) {
    const r = line(rid);
    const pid = ref(r.RelatingPropertyDefinition);
    if (!pid) continue;
    const ps = line(pid);
    const psName = str(ps.Name);
    if (!psName.endsWith('Common') || !Array.isArray(ps.HasProperties)) continue;
    let ext: boolean | undefined, lb: boolean | undefined;
    for (const propId of refs(ps.HasProperties)) {
      const p = line(propId);
      const pn = str(p.Name);
      if (pn === 'IsExternal') ext = !!asBool(v(p.NominalValue));
      else if (pn === 'LoadBearing') lb = !!asBool(v(p.NominalValue));
    }
    if (ext === undefined && lb === undefined) continue;
    for (const e of refs(r.RelatedObjects)) {
      if (ext !== undefined) external.set(e, ext);
      if (lb !== undefined) bearing.set(e, lb);
    }
  }

  // ── materials ──────────────────────────────────────────────────────────
  progress('Reading materials', 0.08);
  const matCache = new Map<number, string[]>();
  const materialNames = (id: number): string[] => {
    if (matCache.has(id)) return matCache.get(id)!;
    matCache.set(id, []);
    const l = line(id);
    let out: string[] = [];
    const t = api.GetNameFromTypeCode(l.type).toUpperCase();
    if (t === 'IFCMATERIAL') out = [decode(str(l.Name))];
    else if (t === 'IFCMATERIALLIST') out = refs(l.Materials).flatMap(materialNames);
    else if (t === 'IFCMATERIALLAYERSETUSAGE') out = materialNames(ref(l.ForLayerSet));
    else if (t === 'IFCMATERIALLAYERSET') out = refs(l.MaterialLayers).flatMap(materialNames);
    else if (t === 'IFCMATERIALLAYER') out = ref(l.Material) ? materialNames(ref(l.Material)) : [];
    else if (t === 'IFCMATERIALCONSTITUENTSET') out = refs(l.MaterialConstituents).flatMap(materialNames);
    else if (t === 'IFCMATERIALCONSTITUENT') out = ref(l.Material) ? materialNames(ref(l.Material)) : [];
    out = [...new Set(out.filter(Boolean))];
    matCache.set(id, out);
    return out;
  };
  const materialsOf = new Map<number, string[]>();
  for (const rid of ids(W.IFCRELASSOCIATESMATERIAL)) {
    const r = line(rid);
    const mid = ref(r.RelatingMaterial);
    if (!mid) continue;
    const names = materialNames(mid);
    for (const e of refs(r.RelatedObjects)) materialsOf.set(e, names);
  }

  // ── geometry ───────────────────────────────────────────────────────────
  progress('Building geometry', 0.1);
  const elements: ElementInfo[] = [];
  const indexOf = new Map<number, number>();
  const builders = [new BatchBuilder(false), new BatchBuilder(true)];

  const elementFor = (eid: number): number => {
    let idx = indexOf.get(eid);
    if (idx !== undefined) return idx;
    const l = line(eid);
    const cls = api.GetNameFromTypeCode(l.type).toUpperCase();
    const parent = parentOf.get(eid) ?? 0;
    let sid = storeyOf.get(eid) ?? 0;
    for (let p = parent, guard = 0; !sid && p && guard < 8; p = parentOf.get(p) ?? 0, guard++) sid = storeyOf.get(p) ?? 0;
    const inherit = <T,>(map: Map<number, T>) => (map.has(eid) ? map.get(eid) : parent ? map.get(parent) : undefined);
    const ext = inherit(external);
    const lb = inherit(bearing);
    idx = elements.length;
    elements.push({
      id: eid,
      guid: str(l.GlobalId),
      cls,
      name: decode(str(l.Name)),
      type: decode(str(l.ObjectType)),
      storey: storeyName.get(sid) ?? '',
      parent: storeyName.has(parent) ? 0 : parent,
      external: ext === undefined ? -1 : ext ? 1 : 0,
      bearing: lb === undefined ? -1 : lb ? 1 : 0,
      materials: inherit(materialsOf) ?? [],
      box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity],
    });
    indexOf.set(eid, idx);
    return idx;
  };

  const geomCache = new Map<number, { verts: Float32Array; idx: Uint32Array }>();
  const getGeom = (gid: number) => {
    let g = geomCache.get(gid);
    if (g) return g;
    const geom = api.GetGeometry(m, gid);
    const verts = api.GetVertexArray(geom.GetVertexData(), geom.GetVertexDataSize()).slice();
    const idx = api.GetIndexArray(geom.GetIndexData(), geom.GetIndexDataSize()).slice();
    geom.delete();
    g = { verts, idx };
    // only cache geometry that is likely reused (mapped items are small)
    if (verts.length < 6 * 4000) geomCache.set(gid, g);
    return g;
  };

  const tmp = [new ElementMesh(), new ElementMesh()];
  api.StreamAllMeshes(m, (mesh, i, total) => {
    if (i % 500 === 0) progress('Building geometry', 0.1 + 0.85 * (i / Math.max(1, total)));
    const eid = mesh.expressID;
    const cls = api.GetNameFromTypeCode(api.GetLineType(m, eid)).toUpperCase();
    if (SKIP.has(cls)) return;
    const geoms = mesh.geometries;
    tmp[0].reset();
    tmp[1].reset();
    for (let k = 0; k < geoms.size(); k++) {
      const pg = geoms.get(k);
      if (pg.geomType !== undefined && pg.geomType !== 0) continue;
      const g = getGeom(pg.geometryExpressID);
      if (!g.idx.length) continue;
      tmp[pg.color.w < 0.95 ? 1 : 0].add(g.verts, g.idx, pg.flatTransformation);
    }
    if (!tmp[0].ni && !tmp[1].ni) return;
    const idx = elementFor(eid);
    for (let b = 0; b < 2; b++) {
      if (!tmp[b].ni) continue;
      const s = simplify(tmp[b].pos.subarray(0, tmp[b].nv * 3), tmp[b].ind.subarray(0, tmp[b].ni));
      builders[b].add(s.pos, s.idx, idx, elements[idx].box);
    }
  });

  // Storey elevations: derive the vertical offset from geometry, which is more
  // reliable than chasing placement chains.
  progress('Finishing', 0.97);
  const deltas: number[] = [];
  for (const st of storeys) {
    const ys = elements
      .filter((e) => e.storey === st.name && /WALL|SLAB|COLUMN/.test(e.cls))
      .map((e) => e.box[1]);
    if (ys.length >= 5) deltas.push(median(ys) - (st.elev - coord[13]));
  }
  if (deltas.length) {
    const d = median(deltas);
    for (const st of storeys) st.elev = st.elev - coord[13] + d;
  }

  const batches = builders.flatMap((b) => b.finish());
  return { name, elements, storeys: storeys.sort((a, b) => a.elev - b.elev), batches };
}

function median(a: number[]) {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

/** Per-element scratch buffer of transformed triangles. */
class ElementMesh {
  pos = new Float32Array(3 << 12);
  ind = new Uint32Array(3 << 12);
  nv = 0;
  ni = 0;
  reset() {
    this.nv = 0;
    this.ni = 0;
  }
  add(verts: Float32Array, idx: Uint32Array, t: number[]) {
    const n = verts.length / 6;
    if ((this.nv + n) * 3 > this.pos.length) this.pos = grow(this.pos, Math.max((this.nv + n) * 3, this.pos.length * 2));
    if (this.ni + idx.length > this.ind.length) this.ind = grow(this.ind, Math.max(this.ni + idx.length, this.ind.length * 2));
    const p = this.pos;
    for (let i = 0; i < n; i++) {
      const x = verts[i * 6], y = verts[i * 6 + 1], z = verts[i * 6 + 2];
      const o = (this.nv + i) * 3;
      p[o] = t[0] * x + t[4] * y + t[8] * z + t[12];
      p[o + 1] = t[1] * x + t[5] * y + t[9] * z + t[13];
      p[o + 2] = t[2] * x + t[6] * y + t[10] * z + t[14];
    }
    for (let i = 0; i < idx.length; i++) this.ind[this.ni + i] = idx[i] + this.nv;
    this.nv += n;
    this.ni += idx.length;
  }
}

const TRI_BUDGET = 900;

/** Weld coincident vertices; cluster-decimate dense meshes (fixtures, furniture). */
export function simplify(pos: Float32Array, idx: Uint32Array) {
  let r = cluster(pos, idx, 0.002, false);
  if (r.idx.length / 3 > TRI_BUDGET) {
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < r.pos.length; i += 3) {
      const x = r.pos[i], y = r.pos[i + 1], z = r.pos[i + 2];
      if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
    }
    const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
    for (let k = 40; k >= 8 && r.idx.length / 3 > TRI_BUDGET; k = Math.floor(k * 0.7)) {
      r = cluster(r.pos, r.idx, Math.max(diag / k, 0.01), true);
    }
  }
  return r;
}

function cluster(pos: Float32Array, idx: Uint32Array, cell: number, average: boolean) {
  const map = new Map<string, number>();
  const remap = new Uint32Array(pos.length / 3);
  const out: number[] = [];
  const counts: number[] = [];
  const inv = 1 / cell;
  for (let i = 0, n = pos.length / 3; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const key = Math.round(x * inv) + ',' + Math.round(y * inv) + ',' + Math.round(z * inv);
    let j = map.get(key);
    if (j === undefined) {
      j = counts.length;
      map.set(key, j);
      out.push(x, y, z);
      counts.push(1);
    } else if (average) {
      out[j * 3] += x;
      out[j * 3 + 1] += y;
      out[j * 3 + 2] += z;
      counts[j]++;
    }
    remap[i] = j;
  }
  if (average) for (let j = 0; j < counts.length; j++) {
    out[j * 3] /= counts[j];
    out[j * 3 + 1] /= counts[j];
    out[j * 3 + 2] /= counts[j];
  }
  const tris: number[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < idx.length; i += 3) {
    const a = remap[idx[i]], b = remap[idx[i + 1]], c = remap[idx[i + 2]];
    if (a === b || b === c || a === c) continue;
    if (average) {
      const k = a < b ? (a < c ? `${a},${b},${c}` : `${c},${a},${b}`) : b < c ? `${b},${c},${a}` : `${c},${a},${b}`;
      if (seen.has(k)) continue;
      seen.add(k);
    }
    tris.push(a, b, c);
  }
  return { pos: new Float32Array(out), idx: new Uint32Array(tris) };
}

function asBool(x: any) {
  if (typeof x === 'boolean') return x;
  if (typeof x === 'string') return x === 'T' || x.toUpperCase() === 'TRUE' || x === '.T.';
  return !!x;
}

function lengthUnitScale(api: Api, m: number, ids: (t: number) => number[]): number {
  try {
    for (const uid of ids(W.IFCUNITASSIGNMENT)) {
      const ua = api.GetLine(m, uid, false);
      for (const u of refs(ua.Units)) {
        const l = api.GetLine(m, u, false);
        if (str(l.UnitType) !== 'LENGTHUNIT') continue;
        const t = api.GetNameFromTypeCode(l.type).toUpperCase();
        if (t === 'IFCSIUNIT') {
          const pre = str(l.Prefix);
          return pre === 'MILLI' ? 0.001 : pre === 'CENTI' ? 0.01 : 1;
        }
        if (t === 'IFCCONVERSIONBASEDUNIT') {
          const mw = api.GetLine(m, ref(l.ConversionFactor), false);
          const f = Number(v(mw.ValueComponent));
          return isFinite(f) && f > 0 ? f : 1;
        }
      }
    }
  } catch {
    /* fall through */
  }
  return 1;
}

/** Accumulates world-space triangles into large typed arrays, split at ~4M vertices. */
export class BatchBuilder {
  private pos: Float32Array = new Float32Array(1 << 20);
  private el: Float32Array = new Float32Array((1 << 20) / 3);
  private ind: Uint32Array = new Uint32Array(1 << 20);
  private nv = 0;
  private ni = 0;
  private done: GeometryBatch[] = [];
  constructor(private glass: boolean) {}

  add(pos: Float32Array, idx: Uint32Array, element: number, box: number[]) {
    const n = pos.length / 3;
    if (this.nv + n > 4_000_000) this.flush();
    if ((this.nv + n) * 3 > this.pos.length) this.pos = grow(this.pos, Math.max((this.nv + n) * 3, this.pos.length * 2));
    if (this.nv + n > this.el.length) this.el = grow(this.el, Math.max(this.nv + n, this.el.length * 2));
    if (this.ni + idx.length > this.ind.length) this.ind = grow(this.ind, Math.max(this.ni + idx.length, this.ind.length * 2));
    this.pos.set(pos, this.nv * 3);
    this.el.fill(element, this.nv, this.nv + n);
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (z < box[2]) box[2] = z;
      if (x > box[3]) box[3] = x; if (y > box[4]) box[4] = y; if (z > box[5]) box[5] = z;
    }
    for (let i = 0; i < idx.length; i++) this.ind[this.ni + i] = idx[i] + this.nv;
    this.nv += n;
    this.ni += idx.length;
  }

  private flush() {
    if (!this.nv) return;
    this.done.push({
      glass: this.glass,
      position: this.pos.slice(0, this.nv * 3),
      element: this.el.slice(0, this.nv),
      index: this.ind.slice(0, this.ni),
    });
    this.nv = 0;
    this.ni = 0;
  }

  finish() {
    this.flush();
    return this.done;
  }
}

function grow<T extends Float32Array | Uint32Array>(a: T, n: number): T {
  const b = new (a.constructor as any)(Math.ceil(n)) as T;
  b.set(a);
  return b;
}
