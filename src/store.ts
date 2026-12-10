import type { Overrides } from './link/engine';

const DB = 'build-sequence';
const STORE = 'kv';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function put(key: string, value: unknown) {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn('cache write failed', e);
  }
}

export async function get<T>(key: string): Promise<T | undefined> {
  try {
    const db = await open();
    const v = await new Promise<T | undefined>((resolve, reject) => {
      const r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => resolve(r.result as T | undefined);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return v;
  } catch {
    return undefined;
  }
}

const linksKey = (model: string, schedule: string) => `links:${model}|${schedule}`;

export function loadOverrides(model: string, schedule: string): Overrides {
  try {
    const raw = localStorage.getItem(linksKey(model, schedule));
    if (raw) {
      const o = JSON.parse(raw);
      return { add: o.add ?? {}, remove: o.remove ?? {} };
    }
  } catch {
    /* ignore */
  }
  return { add: {}, remove: {} };
}

export function saveOverrides(model: string, schedule: string, o: Overrides) {
  try {
    localStorage.setItem(linksKey(model, schedule), JSON.stringify(o));
  } catch {
    /* quota */
  }
}
