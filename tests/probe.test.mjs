import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { defaultState, sleep } from '../dist/index.js';
import { launch, ROOT } from './helpers.mjs';

test('aplikacja pomiarowa przechodzi wszystkie kroki', async (t) => {
  const { session } = await launch(t, path.join(ROOT, 'examples/probe'), { state: { ...defaultState(), network: 'none' } });
  let done = false;
  for (let i = 0; i < 80 && !done; i++) { await sleep(500); done = await session.find('Done').then(() => true, () => false); }
  assert.ok(done);
  await session.tapOn('Metrics');
  await session.find('Hamburg 0123');

  // Wzorzec ze zdjęcia Watch Fit 3: szerokości tekstu, trzy wiersze po 35 px i linie bazowe.
  const { pixels, device } = session, at = (x, y) => pixels.subarray((y * device.width + x) * 4, (y * device.width + x) * 4 + 3);
  await sleep(300);
  const red = (y) => { for (let x = 0; x < device.width; x++) { const [a, b, c] = at(x, y); if (Math.max(a, c) > 240 && b < 20 && Math.min(a, c) < 20) return x - 44; } };
  assert.deepEqual([80, 140, 200].map(red), [208, 264, 185]);
  const ink = (y) => { let n = 0; for (let x = 44; x < 330; x++) n += at(x, y)[1] > 185; return n; };
  const baselines = [];
  for (let y = 256; y < 374; y++) if (ink(y) > 50 && ink(y + 1) < 20) baselines.push(y);
  assert.deepEqual(baselines, [292, 327, 362]);
});
