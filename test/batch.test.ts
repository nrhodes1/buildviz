import { describe, expect, it } from 'vitest';
import { BatchBuilder } from '../src/model/extract';

describe('BatchBuilder', () => {
  it('keeps every vertex tagged with its own element', () => {
    const b = new BatchBuilder(false);
    const n = 1000; // vertices per element
    for (let e = 0; e < 600; e++) {
      const pos = new Float32Array(n * 3).fill(e);
      const idx = new Uint32Array([0, 1, 2]);
      b.add(pos, idx, e, [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
    }
    const [batch] = b.finish();
    for (let v = 0; v < batch.element.length; v += 997) expect(batch.element[v]).toBe(Math.floor(v / n));
  });
});
