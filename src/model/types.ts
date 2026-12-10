export interface ElementInfo {
  /** IFC express id */
  id: number;
  guid: string;
  cls: string; // e.g. IFCWALLSTANDARDCASE
  name: string;
  type: string; // Revit "Family:Type" (ObjectType)
  storey: string; // storey name as authored
  parent: number; // aggregate parent express id, or 0
  external: -1 | 0 | 1; // unknown / false / true
  bearing: -1 | 0 | 1;
  materials: string[];
  /** world bbox, Y-up metres: [minX,minY,minZ,maxX,maxY,maxZ] */
  box: number[];
}

export interface StoreyInfo {
  id: number;
  name: string;
  /** world elevation in metres (Y) */
  elev: number;
}

export interface GeometryBatch {
  /** true for glazing / transparent materials */
  glass: boolean;
  position: Float32Array;
  /** element index (into elements array) per vertex */
  element: Float32Array;
  index: Uint32Array;
}

export interface ModelData {
  name: string;
  elements: ElementInfo[];
  storeys: StoreyInfo[];
  batches: GeometryBatch[];
}

export type Progress = (stage: string, fraction: number) => void;
