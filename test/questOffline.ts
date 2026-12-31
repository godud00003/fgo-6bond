import assert from 'node:assert/strict';
import { fetchQuest } from '../src/engine/quest.ts';
import mirror from '../src/engine/questMirror.ts';
const original = globalThis.fetch;
const timer = globalThis.setTimeout;
try {
  globalThis.setTimeout = ((fn: () => void) => timer(fn, 1)) as typeof setTimeout;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new TypeError('Failed to fetch'); };
  const q = await fetchQuest(3000806, 2, {}, '글로스터(Ⅰ)');
  assert.equal(q.name, '글로스터(Ⅰ)');
  assert.equal(q.bond, 1630);
  assert.deepEqual(q.waves.flat().map(e => e.bars[0]), [14642,15824,13887,20617,21162,21930]);
  if (process.env.GITHUB_ACTIONS || '3000806_2' in mirror) assert.equal(calls, 0);
  console.log('Verified 3000806/2 with Atlas disabled, requests:', calls);
  for (const phase of [1,3]) assert((await fetchQuest(3000806, phase, {})).waves.length);
  assert((await fetchQuest(1000001, 1, {})).waves.length);
} finally {
  globalThis.fetch = original;
  globalThis.setTimeout = timer;
}
