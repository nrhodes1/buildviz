import type { ModelData } from './types';

export function loadIfc(file: File, onProgress: (stage: string, f: number) => void): Promise<ModelData> {
  return new Promise(async (resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const bytes = await file.arrayBuffer();
    const wasm = new URL(`${import.meta.env.BASE_URL}wasm/`, location.href).href;
    worker.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'progress') onProgress(m.stage, m.f);
      else if (m.type === 'done') {
        worker.terminate();
        resolve(m.data);
      } else if (m.type === 'error') {
        worker.terminate();
        reject(new Error(m.message));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'Could not read the model'));
    };
    worker.postMessage({ bytes, name: file.name.replace(/\.ifc$/i, ''), wasm }, [bytes]);
  });
}
