import assert from 'node:assert/strict';
import { fetchQuest } from '../src/engine/quest.ts';

const original = globalThis.fetch;
const timer = globalThis.setTimeout;
try {
  globalThis.setTimeout = ((fn: () => void) => timer(fn, 1)) as typeof setTimeout;
  const messages: string[] = [];
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.atlasacademy.io/nice/JP/quest/123/2');
    if (++calls === 1) throw new TypeError('Failed to fetch');
    if (calls === 2) return new Promise<Response>((_, reject) =>
      options!.signal!.addEventListener('abort', () => reject(new Error('aborted'))));
    return Response.json({ id: 123, phase: 2, stages: [] });
  };
  const quest = await fetchQuest(123, 2, {}, undefined, undefined, m => messages.push(m));
  assert.equal(quest.id, 123);
  assert.equal(calls, 3);
  assert.match(messages[0], /1\/2.*Atlas/);
  assert.match(messages[1], /2\/2.*15초/);
  calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(null, {status: 404}); };
  await assert.rejects(fetchQuest(123, 2, {}), /quest\/123\/2.*HTTP 404/);
  assert.equal(calls, 1);
  calls = 0;
  globalThis.fetch = async () => { calls++; throw new TypeError('Failed to fetch'); };
  await assert.rejects(fetchQuest(123, 2, {}), /quest\/123\/2.*Atlas/);
  assert.equal(calls, 3);
  console.log('Quest retry tests passed');
} finally {
  globalThis.fetch = original;
  globalThis.setTimeout = timer;
}
