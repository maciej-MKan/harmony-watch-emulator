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
});
