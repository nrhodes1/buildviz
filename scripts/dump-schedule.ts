// usage: npx tsx scripts/dump-schedule.ts schedule.pdf schedule.json
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readFileSync, writeFileSync } from 'fs';
import { parsePdf } from '../src/schedule/pdf';
const s = await parsePdf(new Uint8Array(readFileSync(process.argv[2])), 'x', pdfjs);
console.log(s.tasks.length, new Date(s.start).toISOString(), new Date(s.finish).toISOString());
const d = (x: number) => new Date(x).toISOString().slice(0, 10);
for (const t of s.tasks) if (+t.id >= 1026 && +t.id <= 1060 || +t.id < 5 || +t.id>2520) console.log(t.id.padStart(5), '  '.repeat(t.depth) + t.name.slice(0, 60), d(t.start), d(t.finish), t.milestone ? 'M' : '');
writeFileSync(process.argv[3], JSON.stringify(s));
