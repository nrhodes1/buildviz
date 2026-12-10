// usage: npx tsx scripts/dump-ifc.ts model.ifc elements.json
import * as W from 'web-ifc';
import { readFileSync, writeFileSync } from 'fs';
import { extract } from '../src/model/extract';
const file = process.argv[2];
const api = new W.IfcAPI();
await api.Init(undefined, true);
const t0 = Date.now();
const data = await extract(api, new Uint8Array(readFileSync(file)), 'x', (s, f) => {});
console.log('ms', Date.now() - t0, 'elements', data.elements.length, 'mem MB', Math.round(process.memoryUsage().rss / 1e6));
let tv=0,ti=0; for (const b of data.batches){tv+=b.position.length/3;ti+=b.index.length/3;} console.log("verts",tv,"tris",ti,"batches",data.batches.length);
console.log(data.storeys.map(s => s.name + ' ' + s.elev.toFixed(2)).join('\n'));
writeFileSync(process.argv[3], JSON.stringify({ elements: data.elements, storeys: data.storeys }));
