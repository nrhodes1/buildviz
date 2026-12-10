export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, any> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c != null && c !== false) el.append(c);
  return el;
}

const svg = (body: string, vb = '0 0 24 24') =>
  `<svg viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICON = {
  play: `<svg viewBox="0 0 16 16"><path d="M4.5 2.8v10.4c0 .5.6.8 1 .5l8-5.2a.6.6 0 0 0 0-1L5.5 2.3c-.4-.3-1 0-1 .5z" fill="currentColor"/></svg>`,
  pause: `<svg viewBox="0 0 16 16"><rect x="3.5" y="2.5" width="3.2" height="11" rx="1" fill="currentColor"/><rect x="9.3" y="2.5" width="3.2" height="11" rx="1" fill="currentColor"/></svg>`,
  chevron: svg('<path d="M6 15l6-6 6 6"/>'),
  ghost: svg('<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  slice: svg('<path d="M3 11l9-4.5 9 4.5-9 4.5z"/><path d="M6 14.5v3l6 3 6-3v-3" opacity=".5"/>'),
  home: svg('<path d="M4 10.5L12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z"/>'),
  more: svg('<circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="19" cy="12" r="1.2" fill="currentColor"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  target: svg('<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/>'),
  cube: svg('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>'),
  calendar: svg('<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M7.5 14h4M7.5 17h7"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>', '0 0 24 24'),
};

export const MARK = `<svg class="mark" viewBox="0 0 32 32"><rect x="4" y="15" width="9" height="13" rx="2" fill="#f2a23a"/><rect x="15" y="6" width="13" height="22" rx="2" fill="#2fb1a6"/><rect x="15" y="17" width="13" height="2" fill="#fff" opacity=".6"/><rect x="15" y="11" width="13" height="2" fill="#fff" opacity=".6"/></svg>`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDay = (ms: number) => {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};
export const fmtDate = (ms: number) => `${fmtDay(ms)}, ${new Date(ms).getUTCFullYear()}`;
export const fmtMonth = (ms: number) => MONTHS[new Date(ms).getUTCMonth()];
export const fmtRange = (a: number, b: number) => {
  const ya = new Date(a).getUTCFullYear(), yb = new Date(b).getUTCFullYear();
  return ya === yb ? `${fmtDay(a)} – ${fmtDay(b)}, ${yb}` : `${fmtDate(a)} – ${fmtDate(b)}`;
};
