export interface Task {
  /** index in Schedule.tasks */
  i: number;
  /** source id (row id / activity id) */
  id: string;
  name: string;
  /** UTC ms at 00:00 of start day */
  start: number;
  /** UTC ms at 24:00 of finish day (exclusive end) */
  finish: number;
  actualStart?: number;
  actualFinish?: number;
  parent: number; // -1 for roots
  children: number[];
  depth: number;
  milestone: boolean;
  /** recreated from a collapsed group in the source file */
  synthetic?: boolean;
}

export interface Schedule {
  name: string;
  tasks: Task[];
  start: number;
  finish: number;
}

/** A flat row as read from a file, before hierarchy is built. */
export interface RawRow {
  id: string;
  name: string;
  start: number;
  finish: number;
  actualStart?: number;
  actualFinish?: number;
  /** indentation / outline level; larger = deeper. Any monotonic unit. */
  indent: number;
  milestone?: boolean;
}

export const DAY = 86_400_000;
