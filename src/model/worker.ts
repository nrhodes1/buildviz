import * as W from 'web-ifc';
import { extract } from './extract';
import type { ModelData } from './types';

let api: W.IfcAPI | null = null;

self.onmessage = async (ev: MessageEvent<{ bytes: ArrayBuffer; name: string; wasm: string }>) => {
  try {
    if (!api) {
      api = new W.IfcAPI();
      api.SetWasmPath(ev.data.wasm, true);
      await api.Init(undefined, true);
      api.SetLogLevel(W.LogLevel.LOG_LEVEL_OFF);
    }
    const data: ModelData = await extract(api, new Uint8Array(ev.data.bytes), ev.data.name, (stage, f) =>
      (self as any).postMessage({ type: 'progress', stage, f }),
    );
    const transfer: Transferable[] = [];
    for (const b of data.batches) transfer.push(b.position.buffer, b.element.buffer, b.index.buffer);
    (self as any).postMessage({ type: 'done', data }, transfer);
  } catch (err: any) {
    (self as any).postMessage({ type: 'error', message: String(err?.message ?? err) });
  }
};
