import './style.css';
import { buildingLevels, classifyElements, type ElementCtx, type Kind } from './link/classify';
import { linkWithCtx, taskKey, type Linking, type Overrides } from './link/engine';
import { activeTrades, computeState, type ColorMode } from './link/state';
import { TRADES, type Trade } from './link/trades';
import { loadIfc } from './model/load';
import type { ModelData } from './model/types';
import { isModelFile, isScheduleFile, loadSchedule } from './schedule/load';
import { DAY, type Schedule, type Task } from './schedule/types';
import { get, loadOverrides, put, saveOverrides } from './store';
import { fmtDay, fmtRange, h, ICON, MARK } from './ui/dom';
import { Section } from './ui/section';
import { Timeline } from './ui/timeline';
import { Viewer } from './viewer/viewer';

// ── state ────────────────────────────────────────────────────────────────
const app = {
  model: null as ModelData | null,
  schedule: null as Schedule | null,
  baseline: null as Schedule | null,
  ctx: null as ElementCtx[] | null,
  L: null as Linking | null,
  overrides: { add: {}, remove: {} } as Overrides,
  t: 0,
  domain: [0, 1] as [number, number],
  playing: false,
  speed: 1,
  mode: 'status' as ColorMode,
  ghost: true,
  task: -1,
  element: -1,
  editing: false,
  delta: null as Float32Array | null,
  baselineMap: null as Map<number, Task> | null,
};

const SPEEDS = [
  { label: '½×', dps: 5 },
  { label: '1×', dps: 14 },
  { label: '2×', dps: 32 },
  { label: '4×', dps: 80 },
];

const KIND_LABEL: Partial<Record<Kind, string>> = {
  foundation: 'Foundation', slabOnGrade: 'Slab on grade', deck: 'Concrete deck', steel: 'Structural steel', cmu: 'Masonry',
  extWall: 'Exterior wall', structWall: 'Rated / structural wall', partition: 'Partition', floor: 'Floor framing',
  roofFrame: 'Roof structure', roofing: 'Roofing', roofItem: 'Roof item', terrace: 'Terrace', window: 'Window',
  curtainWall: 'Storefront / curtain wall', extDoor: 'Exterior door', door: 'Door', facade: 'Façade trim', precast: 'Precast',
  stair: 'Stair', railing: 'Railing', elevator: 'Elevator', ceiling: 'Ceiling', hvac: 'HVAC', sprinkler: 'Sprinkler',
  electrical: 'Electrical', tub: 'Tub / shower', plumbingFixture: 'Plumbing fixture', light: 'Light fixture',
  diffuser: 'Diffuser', casework: 'Casework', counter: 'Countertop', appliance: 'Appliance', shade: 'Window shade',
  accessory: 'Accessory', base: 'Wall base', furniture: 'Furniture', signage: 'Signage', equipment: 'Equipment',
  site: 'Site', existing: 'Existing', other: 'Other',
};

const buildingLabel = (b: string) => (b === 'G' ? 'Garage' : b ? `Building ${b}` : 'Site');
const levelLabel = (l: number) => (l === 90 ? 'Roof' : l === 91 ? 'Penthouse' : l ? `Level ${l}` : '');

// ── layout ───────────────────────────────────────────────────────────────
const canvas = document.getElementById('view') as HTMLCanvasElement;
const ui = document.getElementById('ui')!;
const viewer = new Viewer(canvas);

const timeline = new Timeline({
  time: (t) => setTime(t),
  select: (i) => selectTask(i === app.task ? -1 : i),
  focus: (i) => {
    selectTask(i);
    if (app.L && app.schedule) {
      viewer.focus(app.L.taskElements[i]);
      setTime(Math.max(app.domain[0], Math.min(app.domain[1], app.schedule.tasks[i].start + (app.schedule.tasks[i].finish - app.schedule.tasks[i].start) * 0.6)));
    }
  },
  play: () => togglePlay(),
  speed: () => {
    app.speed = (app.speed + 1) % SPEEDS.length;
    timeline.setSpeed(SPEEDS[app.speed].label);
  },
});
timeline.setSpeed(SPEEDS[app.speed].label);

const brandTitle = h('span', { class: 'title' }, 'Build Sequence');
const brandSub = h('span', { class: 'sub' });
const brand = h('div', { class: 'brand', html: MARK }, brandTitle, brandSub);

const modeBtns: Record<ColorMode, HTMLButtonElement> = {
  status: h('button', { title: 'Work in progress', onclick: () => setMode('status') }, 'Progress'),
  trade: h('button', { title: 'Colour by trade', onclick: () => setMode('trade') }, 'Trades'),
  compare: h('button', { title: 'Ahead / behind — needs a baseline or actual dates', onclick: () => setMode('compare') }, 'Δ'),
};
const ghostBtn = h('button', { class: 'icon-btn on', html: ICON.ghost, title: 'Show upcoming work (G)', onclick: () => toggleGhost() });
const sliceBtn = h('button', { class: 'icon-btn', html: ICON.slice, title: 'Section (C)', onclick: () => toggleSection() });
const homeBtn = h('button', { class: 'icon-btn', html: ICON.home, title: 'Reset view (H)', onclick: () => viewer.home() });
const moreBtn = h('button', { class: 'icon-btn', html: ICON.more, title: 'More', onclick: (e: Event) => (e.stopPropagation(), menu.classList.toggle('open')) });
const tools = h('div', { class: 'tools surface' }, h('div', { class: 'seg' }, modeBtns.status, modeBtns.trade, modeBtns.compare), ghostBtn, sliceBtn, homeBtn, moreBtn);

const pickModel = fileInput('.ifc', (f) => onFiles(f));
const pickSchedule = fileInput('.pdf,.csv,.xlsx,.xls,.tsv', (f) => onFiles(f));
const pickBaseline = fileInput('.pdf,.csv,.xlsx,.xls,.tsv', (f) => f[0] && loadBaseline(f[0]));
const pickLinks = fileInput('.json', (f) => f[0] && importLinks(f[0]));
const menuItem = (label: string, fn: () => void, k = '') =>
  h('button', { onclick: () => (menu.classList.remove('open'), fn()) }, label, k ? h('span', { class: 'k' }, k) : null);
const menu = h(
  'div',
  { class: 'menu surface' },
  menuItem('Open model…', () => pickModel.click(), 'IFC'),
  menuItem('Open schedule…', () => pickSchedule.click(), 'PDF · XLSX · CSV'),
  menuItem('Compare with schedule…', () => pickBaseline.click()),
  h('hr'),
  menuItem('Export links', () => exportLinks()),
  menuItem('Import links…', () => pickLinks.click()),
  menuItem('Reset links', () => resetLinks()),
);
document.addEventListener('click', () => menu.classList.remove('open'));
menu.addEventListener('click', (e) => e.stopPropagation());

const section = new Section((y) => {
  viewer.setCut(y);
  if (y === null) showSection(false);
});
const nowChips = h('div', { class: 'now' });
const inspector = h('div', { class: 'inspector surface' });
const toast = h('div', { class: 'toast surface' });
const tip = h('div', { class: 'tip' });
const editBanner = h(
  'div',
  { class: 'edit-banner' },
  h('span', {}, 'Click to add or remove · ⇧ for similar'),
  h('button', { onclick: () => setEditing(false) }, 'Done'),
);

// empty state
const slotModel = slot('Model', 'IFC', ICON.cube, '#2fb1a6', () => pickModel.click());
const slotSchedule = slot('Schedule', 'PDF · XLSX · CSV', ICON.calendar, '#f2a23a', () => pickSchedule.click());
const reopenWrap = h('div', { class: 'reopen' });
const demoWrap = h('div', { class: 'reopen demo' });
// offer the demo only where its files are deployed (demo/demo.json lists them)
const demoBase = `${import.meta.env.BASE_URL}demo/`;
let demo: { model: string[]; schedule: string } | null = null;
fetch(demoBase + 'demo.json')
  .then((r) => (r.ok ? r.json() : null))
  .then((d) => {
    if (!d?.model?.length) return;
    demo = d;
    demoWrap.append(demoGate());
  })
  .catch(() => {});
const empty = h('div', { class: 'empty' }, h('div', {}, h('div', { class: 'slots' }, slotModel.el, h('span', { class: 'plus' }, '+'), slotSchedule.el), reopenWrap, demoWrap));

ui.append(empty, brand, tools, menu, inspector, section.el, nowChips, timeline.el, toast, editBanner, tip);
for (const el of [timeline.el, tools, section.el]) el.style.display = 'none';
const insetObserver = new ResizeObserver(() => viewer.setInset(timeline.el.offsetHeight ? timeline.el.offsetHeight + 40 : 0));
insetObserver.observe(timeline.el);
(window as any).__ro = insetObserver;

function fileInput(accept: string, fn: (f: File[]) => void) {
  const el = h('input', { type: 'file', accept, style: { display: 'none' } }) as HTMLInputElement;
  el.multiple = accept.includes('ifc') || accept.includes('pdf');
  el.addEventListener('change', () => {
    if (el.files?.length) fn([...el.files]);
    el.value = '';
  });
  document.body.append(el);
  return el;
}

function slot(label: string, ext: string, icon: string, color: string, onclick: () => void) {
  const glyph = h('div', { class: 'glyph', html: icon, style: { background: color + '1f', color } });
  const extEl = h('div', { class: 'ext' }, ext);
  const progress = h('div', { class: 'progress', style: { background: color } });
  const el = h('button', { class: 'slot surface', onclick }, glyph, h('div', { class: 'label' }, label), extEl, progress);
  return {
    el,
    progress(f: number) {
      progress.style.width = `${Math.round(f * 100)}%`;
    },
    done(name: string) {
      el.classList.add('done');
      glyph.innerHTML = ICON.check;
      glyph.style.background = color;
      extEl.textContent = name;
      progress.style.width = '0';
    },
    reset(text = ext) {
      el.classList.remove('done');
      glyph.innerHTML = icon;
      glyph.style.background = color + '1f';
      extEl.textContent = text;
    },
  };
}

let toastTimer = 0;
function say(msg: string, err = false) {
  toast.textContent = msg;
  toast.classList.toggle('err', err);
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('show'), err ? 5000 : 2200);
}

// ── loading ──────────────────────────────────────────────────────────────
async function onFiles(files: File[]) {
  const models = files.filter(isModelFile);
  const scheds = files.filter(isScheduleFile);
  const json = files.find((f) => /\.json$/i.test(f.name));
  if (!models.length && !scheds.length && !json) return say('Use an .ifc model or a PDF / Excel / CSV schedule', true);
  await Promise.all([models[0] && loadModelFile(models[0]), scheds[0] && loadScheduleFile(scheds[0])]);
  if (json) importLinks(json);
}

// The demo asks for a password first. This only gates the button: the files
// themselves are served publicly. SHA-256 of the password:
const DEMO_KEY = '5994471abb01112afcc18159f6cc74b4f511b99806da59b3caf5a9c173cacfc5';

function demoGate() {
  const input = h('input', { type: 'password', placeholder: 'Password', class: 'demo-pass', autocomplete: 'off' }) as HTMLInputElement;
  const form = h('form', { class: 'demo-form' }, input);
  const btn = h('button', { type: 'button' }, 'Try the demo');
  const wrap = h('div', {}, btn);
  btn.addEventListener('click', () => {
    wrap.replaceChildren(form);
    input.focus();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      input.value = '';
      wrap.replaceChildren(btn);
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input.value));
    const hex = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (hex === DEMO_KEY) {
      wrap.replaceChildren(btn);
      input.value = '';
      loadDemo();
    } else {
      input.value = '';
      form.classList.remove('wrong');
      void form.offsetWidth;
      form.classList.add('wrong');
    }
  });
  return wrap;
}

// bundled demo: Willow Park building A + the contractor's schedule.
// The IFC ships as zip parts (deflated halves of the file), joined here.
async function loadDemo() {
  if (!demo) return;
  const url = (u: string) => new URL(u, new URL(demoBase, location.href)).href;
  slotModel.reset('Downloading…');
  slotSchedule.reset('Downloading…');
  try {
    const pdf = fetch(url(demo.schedule)).then((r) => r.blob());
    const got = demo.model.map(() => 0);
    const sizes = demo.model.map(() => 18e6);
    const parts = await Promise.all(
      demo.model.map(async (u, i) => {
        const r = await fetch(url(u));
        if (!r.ok || !r.body) throw new Error(`missing ${u}`);
        sizes[i] = Number(r.headers.get('content-length')) || sizes[i];
        const chunks: Uint8Array[] = [];
        const rd = r.body.getReader();
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          chunks.push(value);
          got[i] += value.length;
          slotModel.progress((0.4 * got.reduce((a, b) => a + b, 0)) / sizes.reduce((a, b) => a + b, 0));
        }
        return unzipFirst(new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer()));
      }),
    );
    const ifc = new Blob(await Promise.all(parts));
    await Promise.all([
      loadModelFile(new File([ifc], 'Willow Park · Building A.ifc')),
      loadScheduleFile(new File([await pdf], 'Willow Park schedule.pdf', { type: 'application/pdf' })),
    ]);
  } catch (e: any) {
    slotModel.reset();
    slotSchedule.reset();
    say(`Couldn’t load demo — ${e.message ?? e}`, true);
  }
}

/** First entry of a zip (stored or deflated), using the central directory for sizes. */
async function unzipFirst(z: Uint8Array): Promise<Blob> {
  const v = new DataView(z.buffer, z.byteOffset, z.byteLength);
  let e = z.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip');
  const cd = v.getUint32(e + 16, true);
  const method = v.getUint16(cd + 10, true);
  const size = v.getUint32(cd + 20, true);
  const local = v.getUint32(cd + 42, true);
  const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
  const data = new Blob([z.subarray(start, start + size) as BlobPart]);
  if (method === 0) return data;
  return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
}

async function loadModelFile(f: File) {
  slotModel.reset('Reading…');
  try {
    const m = await loadIfc(f, (stage, p) => {
      slotModel.progress(p);
      slotModel.el.querySelector('.ext')!.textContent = stage;
    });
    app.model = m;
    app.ctx = classifyElements(m.elements, m.storeys);
    slotModel.done(f.name);
    viewer.load(m);
    setupSection(m);
    ready();
  } catch (e: any) {
    slotModel.reset();
    say(`Couldn’t read model — ${e.message ?? e}`, true);
  }
}

async function loadScheduleFile(f: File) {
  slotSchedule.reset('Reading…');
  slotSchedule.progress(0.4);
  try {
    const s = await loadSchedule(f);
    app.schedule = s;
    app.task = -1;
    slotSchedule.done(f.name);
    ready();
  } catch (e: any) {
    slotSchedule.reset();
    say(`Couldn’t read schedule — ${e.message ?? e}`, true);
  }
}

async function loadBaseline(f: File) {
  try {
    app.baseline = await loadSchedule(f);
    say('Comparing with ' + app.baseline.name);
    if (app.schedule) relink();
    setMode('compare');
  } catch (e: any) {
    say(`Couldn’t read schedule — ${e.message ?? e}`, true);
  }
}

function ready() {
  if (!app.model) {
    viewer.invalidate();
    return;
  }
  brandSub.textContent = app.model.name;
  if (!app.schedule) {
    // model only: show it plainly
    viewer.state.fill(0);
    for (let i = 0; i < app.model.elements.length; i++) viewer.state.set([242, 240, 236, 255], i * 4);
    viewer.commitState();
    empty.classList.add('gone');
    return;
  }
  app.overrides = loadOverrides(app.model.name, app.schedule.name);
  relink(true);
  empty.classList.add('gone');
  for (const el of [timeline.el, tools]) el.style.display = '';
  document.body.classList.add('loaded');
  saveProject();
}

function relink(resetTime = false) {
  if (!app.model || !app.schedule || !app.ctx) return;
  const s = app.schedule;
  app.L = linkWithCtx(app.model.elements, app.ctx, s, app.overrides, buildingLevels(app.model.storeys));
  // domain: the period in which the model actually changes
  let a = Infinity, b = -Infinity;
  for (const st of app.L.stages) for (const g of st) {
    if (g.start < a) a = g.start;
    if (g.end > b) b = g.end;
  }
  if (!isFinite(a)) (a = s.start), (b = s.finish);
  const pad = Math.max(14 * DAY, (b - a) * 0.03);
  app.domain = [a - pad, b + pad * 0.5];
  computeDelta();
  timeline.setData(s, app.L, app.domain, app.baselineMap);
  if (resetTime || app.t < app.domain[0] || app.t > app.domain[1]) app.t = app.domain[0] + pad * 0.5;
  modeBtns.compare.disabled = !app.delta;
  if (app.mode === 'compare' && !app.delta) app.mode = 'status';
  syncModeButtons();
  setTime(app.t);
  renderInspector();
}

function computeDelta() {
  const s = app.schedule!;
  app.delta = null;
  app.baselineMap = null;
  if (app.baseline) {
    const byKey = new Map(app.baseline.tasks.map((t) => [taskKey(t), t]));
    const byName = new Map<string, Task>();
    for (const t of app.baseline.tasks) if (!byName.has(t.name)) byName.set(t.name, t);
    app.delta = new Float32Array(s.tasks.length).fill(NaN);
    app.baselineMap = new Map();
    for (const t of s.tasks) {
      const b = byKey.get(taskKey(t)) ?? byName.get(t.name);
      if (!b) continue;
      app.delta[t.i] = (t.finish - b.finish) / DAY;
      app.baselineMap.set(t.i, b);
    }
  } else if (s.tasks.some((t) => t.actualStart !== undefined || t.actualFinish !== undefined)) {
    app.delta = new Float32Array(s.tasks.length).fill(NaN);
    for (const t of s.tasks) {
      if (t.actualFinish !== undefined) app.delta[t.i] = (t.actualFinish - t.finish) / DAY;
      else if (t.actualStart !== undefined) app.delta[t.i] = (t.actualStart - t.start) / DAY;
    }
  }
}

function setupSection(m: ModelData) {
  const lv = buildingLevels(m.storeys);
  // the building with the most elements defines the level ticks
  const counts = new Map<string, number>();
  app.ctx?.forEach((c) => counts.set(c.building, (counts.get(c.building) ?? 0) + 1));
  const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  const levels = (lv.get(main) ?? []).map((l) => ({ label: levelLabel(l.level) || '', elev: l.elev }));
  section.setRange(viewer.bounds.min.y, viewer.bounds.max.y, levels);
  viewer.setCut(null);
  showSection(false);
}

async function saveProject() {
  if (!app.model || !app.schedule) return;
  await put('project', null); // drop the pre-v2 cache
  await put('project-v2', { model: app.model, schedule: app.schedule, baseline: app.baseline });
  await put('project-meta-v2', { model: app.model.name, schedule: app.schedule.name, at: Date.now() });
}

async function offerReopen() {
  const meta = await get<{ model: string; schedule: string }>('project-meta-v2');
  if (!meta) return;
  reopenWrap.append(
    h('button', {
      onclick: async () => {
        reopenWrap.innerHTML = '';
        const p = await get<{ model: ModelData; schedule: Schedule; baseline: Schedule | null }>('project-v2');
        if (!p) return;
        app.model = p.model;
        app.schedule = p.schedule;
        app.baseline = p.baseline ?? null;
        app.ctx = classifyElements(p.model.elements, p.model.storeys);
        viewer.load(p.model);
        setupSection(p.model);
        slotModel.done(p.model.name);
        slotSchedule.done(p.schedule.name);
        ready();
      },
    }, `Reopen ${meta.model}`),
  );
}

// ── time & rendering ─────────────────────────────────────────────────────
let lastChips = '';
function setTime(t: number) {
  app.t = Math.max(app.domain[0], Math.min(app.domain[1], t));
  timeline.setTime(app.t);
  paint();
}

function paint() {
  if (!app.L || !app.schedule) return;
  let focus: Set<number> | null = null;
  if (app.task >= 0) focus = new Set(app.L.taskElements[app.task]);
  else if (app.element >= 0) focus = new Set([app.element]);
  computeState(viewer.state, app.L, app.t, { mode: app.mode, ghost: app.ghost, focus, delta: app.delta });
  viewer.commitState();
  const trades = activeTrades(app.L, app.schedule.tasks, app.t).slice(0, 5);
  const key = trades.join();
  if (key !== lastChips) {
    lastChips = key;
    nowChips.replaceChildren(...trades.map((tr: Trade) => h('span', { class: 'chip' }, h('span', { class: 'dot', style: { background: TRADES[tr].color } }), TRADES[tr].label)));
  }
}

let lastFrame = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!app.playing) return;
  const next = app.t + dt * SPEEDS[app.speed].dps * DAY;
  if (next >= app.domain[1]) {
    setTime(app.domain[1]);
    togglePlay(false);
  } else setTime(next);
}
requestAnimationFrame(frame);

function togglePlay(force?: boolean) {
  if (!app.L) return;
  app.playing = force ?? !app.playing;
  if (app.playing && app.t >= app.domain[1] - DAY) setTime(app.domain[0]);
  timeline.setPlaying(app.playing);
}

function setMode(m: ColorMode) {
  if (m === 'compare' && !app.delta) {
    pickBaseline.click();
    return;
  }
  app.mode = m;
  syncModeButtons();
  paint();
}

function syncModeButtons() {
  for (const [k, b] of Object.entries(modeBtns)) b.classList.toggle('on', k === app.mode);
}

function showSection(on: boolean) {
  sliceBtn.classList.toggle('on', on);
  section.el.style.display = on ? '' : 'none';
}

function toggleSection() {
  const on = section.cut === null;
  showSection(on);
  section.set(on ? section.defaultCut() : null, true);
}

function toggleGhost() {
  app.ghost = !app.ghost;
  ghostBtn.classList.toggle('on', app.ghost);
  viewer.setGhost(app.ghost);
  paint();
}

// ── selection & editing ─────────────────────────────────────────────────
function selectTask(i: number) {
  app.task = i;
  app.element = -1;
  if (i < 0) setEditing(false);
  timeline.select(i);
  renderInspector();
  paint();
}

function selectElement(i: number) {
  app.element = i;
  app.task = -1;
  timeline.select(-1, false);
  renderInspector();
  paint();
}

function setEditing(on: boolean) {
  app.editing = on && app.task >= 0;
  editBanner.classList.toggle('show', app.editing);
  canvas.classList.toggle('editing', app.editing);
  renderInspector();
}

function toggleLink(ei: number, similar: boolean) {
  if (!app.schedule || !app.L || !app.model || !app.ctx || app.task < 0) return;
  const t = app.schedule.tasks[app.task];
  const key = taskKey(t);
  const current = new Set(app.L.taskElements[app.task]);
  let targets = [ei];
  if (similar) {
    const e = app.model.elements[ei], c = app.ctx[ei];
    targets = app.model.elements
      .map((x, k) => k)
      .filter((k) => app.model!.elements[k].type === e.type && app.ctx![k].level === c.level && app.ctx![k].building === c.building);
  }
  const adding = !current.has(ei);
  const add = new Set(app.overrides.add[key] ?? []);
  const rem = new Set(app.overrides.remove[key] ?? []);
  for (const k of targets) {
    const g = app.model.elements[k].guid;
    if (adding) {
      rem.delete(g);
      add.add(g);
    } else {
      add.delete(g);
      rem.add(g);
    }
  }
  app.overrides.add[key] = [...add];
  app.overrides.remove[key] = [...rem];
  if (!add.size) delete app.overrides.add[key];
  if (!rem.size) delete app.overrides.remove[key];
  saveOverrides(app.model.name, app.schedule.name, app.overrides);
  relink();
}

function exportLinks() {
  if (!app.schedule || !app.model) return;
  const blob = new Blob([JSON.stringify({ model: app.model.name, schedule: app.schedule.name, ...app.overrides }, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${app.model.name} links.json` });
  a.click();
  URL.revokeObjectURL(a.href);
}

async function importLinks(f: File) {
  if (!app.schedule || !app.model) return say('Open a model and schedule first', true);
  try {
    const o = JSON.parse(await f.text());
    app.overrides = { add: o.add ?? {}, remove: o.remove ?? {} };
    saveOverrides(app.model.name, app.schedule.name, app.overrides);
    relink();
    say('Links imported');
  } catch {
    say('That file isn’t a links export', true);
  }
}

function resetLinks() {
  if (!app.schedule || !app.model) return;
  app.overrides = { add: {}, remove: {} };
  saveOverrides(app.model.name, app.schedule.name, app.overrides);
  relink();
  say('Links reset');
}

function renderInspector() {
  inspector.innerHTML = '';
  const s = app.schedule, L = app.L, m = app.model;
  if (!s || !L || !m || (app.task < 0 && app.element < 0)) {
    inspector.classList.remove('open');
    return;
  }
  inspector.classList.add('open');
  const add = (...n: (Node | string | null | false | undefined)[]) => inspector.append(...(n.filter(Boolean) as (Node | string)[]));
  const close = h('button', { class: 'icon-btn close', html: ICON.close, onclick: () => (app.task >= 0 ? selectTask(-1) : selectElement(-1)) });

  if (app.task >= 0) {
    const t = s.tasks[app.task];
    const crumbs: string[] = [];
    for (let p = t.parent; p >= 0 && crumbs.length < 3; p = s.tasks[p].parent) crumbs.unshift(s.tasks[p].name.replace(/\s*\(.*?\)\s*/g, ' ').trim());
    const trade = L.taskTrade[t.i];
    const n = L.taskElements[t.i].length;
    const days = Math.max(0, Math.round((t.finish - t.start) / DAY));
    const delta = app.delta?.[t.i];
    add(
      close,
      h('div', { class: 'crumb' }, crumbs.slice(-2).join('  ›  ')),
      h('h2', {}, t.name),
      h(
        'div',
        { class: 'meta' },
        trade && n ? h('span', { class: 'dot', style: { background: TRADES[trade].color } }) : null,
        t.milestone ? fmtDay(t.start) : `${fmtRange(t.start, t.finish - DAY)} · ${days}d`,
        delta !== undefined && isFinite(delta) && Math.abs(delta) >= 0.5
          ? h('span', { style: { color: delta > 0 ? '#d9483f' : '#1f9d76', fontWeight: 600 } }, `${delta > 0 ? '+' : ''}${Math.round(delta)}d`)
          : null,
      ),
      h(
        'div',
        { class: 'row' },
        h('div', { class: 'count' }, String(n), h('small', {}, n === 1 ? 'element' : 'elements')),
        h(
          'div',
          { style: { display: 'flex', gap: '6px' } },
          n ? h('button', { class: 'pill', html: ICON.target, title: 'Zoom to', onclick: () => viewer.focus(L.taskElements[t.i]) }) : null,
          h('button', { class: app.editing ? 'pill primary' : 'pill', onclick: () => setEditing(!app.editing) }, h('span', { html: ICON.edit }), app.editing ? 'Done' : n ? 'Edit' : 'Link'),
        ),
      ),
      t.children.length && !n ? h('div', { class: 'hint' }, `${t.children.length} tasks`) : null,
    );
    return;
  }

  const e = m.elements[app.element];
  const c = app.ctx![app.element];
  const [fam, typ] = e.type.includes(':') ? e.type.split(':') : [KIND_LABEL[c.kind] ?? '', e.type || e.name];
  const stages = L.stages[app.element];
  add(
    close,
    h('div', { class: 'crumb' }, [buildingLabel(c.building), levelLabel(c.level)].filter(Boolean).join('  ·  ')),
    h('h2', {}, typ || fam || e.cls),
    h('div', { class: 'meta' }, fam ? `${fam}` : KIND_LABEL[c.kind] ?? ''),
    stages.length
      ? h(
          'div',
          { class: 'stages' },
          ...stages.map((g) =>
            h(
              'button',
              { onclick: () => selectTask(g.task) },
              h('span', { class: 'dot', style: { background: TRADES[g.trade].color } }),
              h('span', { class: 'nm' }, s.tasks[g.task].name),
              h('span', { class: 'when' }, fmtDay(g.start)),
            ),
          ),
        )
      : h('div', { class: 'hint' }, 'Not in the schedule yet — select a task and Link'),
  );
}

// ── pointer ─────────────────────────────────────────────────────────────
let down: { x: number; y: number } | null = null;
canvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
canvas.addEventListener('pointerup', (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  down = null;
  if (moved > 4 || !app.model) return;
  const ei = viewer.pick(e.clientX, e.clientY);
  if (app.editing) {
    if (ei >= 0) toggleLink(ei, e.shiftKey);
    return;
  }
  if (ei < 0) {
    if (app.task >= 0) selectTask(-1);
    else selectElement(-1);
  } else selectElement(ei === app.element ? -1 : ei);
});
canvas.addEventListener('dblclick', (e) => {
  const ei = viewer.pick(e.clientX, e.clientY);
  if (ei >= 0) viewer.focus([ei]);
});

let hoverTimer = 0;
canvas.addEventListener('pointermove', (e) => {
  if (down || !app.model) return;
  clearTimeout(hoverTimer);
  tip.style.display = 'none';
  hoverTimer = window.setTimeout(() => {
    const ei = viewer.pick(e.clientX, e.clientY);
    if (ei < 0) return;
    const el = app.model!.elements[ei];
    const name = (el.type.split(':')[1] || el.type || el.name).trim();
    tip.textContent = name;
    tip.style.left = `${e.clientX}px`;
    tip.style.top = `${e.clientY}px`;
    tip.style.display = 'block';
  }, 450);
});
canvas.addEventListener('pointerleave', () => {
  clearTimeout(hoverTimer);
  tip.style.display = 'none';
});

// ── drag & drop ─────────────────────────────────────────────────────────
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  empty.classList.add('drag-over');
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) empty.classList.remove('drag-over');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  empty.classList.remove('drag-over');
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) onFiles(files);
});

// ── keyboard ────────────────────────────────────────────────────────────
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePlay();
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const step = (e.shiftKey ? 7 : 1) * DAY * (e.key === 'ArrowRight' ? 1 : -1);
    setTime(app.t + step);
  } else if (e.key === 'Escape') {
    if (app.editing) setEditing(false);
    else if (app.task >= 0) selectTask(-1);
    else selectElement(-1);
  } else if (e.key === 'g' || e.key === 'G') toggleGhost();
  else if (e.key === 'h' || e.key === 'H') viewer.home();
  else if (e.key === 'c' || e.key === 'C') toggleSection();
  else if (e.key === 's' || e.key === 'S') timeline.toggle();
});

offerReopen();
// expose for debugging / automation
(window as any).__app = app;
(window as any).__load = onFiles;
(window as any).__selectTask = selectTask;
(window as any).__viewer = viewer;
(window as any).__cut = (y: number | null) => (section.set(y, true));
