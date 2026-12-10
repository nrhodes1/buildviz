import { expandCollapsed } from './expand';
import { parsePdf } from './pdf';
import { parseSpreadsheet } from './table';
import type { Schedule } from './types';

export async function loadSchedule(file: File): Promise<Schedule> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = file.name.replace(/\.[^.]+$/, '');
  let s: Schedule;
  if (/\.pdf$/i.test(file.name)) {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    s = await parsePdf(bytes, name, pdfjs);
  } else {
    s = await parseSpreadsheet(bytes, name);
  }
  if (!s.tasks.length) throw new Error('No tasks found in this file');
  return expandCollapsed(s);
}

export const isModelFile = (f: File) => /\.ifc$/i.test(f.name);
export const isScheduleFile = (f: File) => /\.(pdf|csv|xlsx|xls|tsv)$/i.test(f.name);
