import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildDataset, latestVer } from '../src/update.ts';
import { API, sourcesOf } from '../scripts/transform.mjs';

// Run against local build inputs without contacting Atlas.
const read = (name: string) => JSON.parse(fs.readFileSync(new URL('../data/' + name, import.meta.url), 'utf8'));
const wars = read('upcoming.json').flatMap((e: any) => e.wars);
const originalFetch = globalThis.fetch;
const timer = globalThis.setTimeout;
try {
  globalThis.setTimeout = ((fn: () => void, ms: number) => timer(fn, ms === 15000 ? 100 : ms === 120000 ? ms : 1)) as typeof setTimeout;
  for (const region of ['KR', 'JP'] as const) {
    const paths = new Map(Object.entries(sourcesOf(region)).map(([name,path]) => [path,name]));
    const roster = read(region + '_nice_servant.json');
    const last = roster.filter((s: any) => s.type === 'normal' && s.collectionNo > 0).sort((a: any,b: any) => b.collectionNo - a.collectionNo)[0];
    let recovered = false;
    let active = 0, peak = 0, attempts = 0;
    const messages: string[] = [];
    globalThis.fetch = async (url, init) => {
      const path = String(url).slice(API.length);
      const json = (value: unknown) => ({ ok: true, json: async () => value }) as Response;
      if (path === 'info') return json({ [region]: { timestamp: 123, hash: 'test' } });
      if (path === 'export/' + region + '/nice_servant.json') return json(roster.filter((s: any) => s.id !== last.id));
      if (path === 'nice/' + region + '/servant/' + last.id) { recovered = true; return json(last); }
      if (paths.has(path)) return json(read(paths.get(path)!));
      active++;
      peak = Math.max(peak, active);
      try {
        await new Promise(resolve => timer(resolve, 2));
        if (path.endsWith('/963928')) return new Response(null, {status: 500});
        if (path.endsWith('/970400')) {
          attempts++;
          if (attempts === 1) return new Response(null, { status: 503 });
          if (attempts === 2) return { ok: true, json: () => new Promise((_, reject) =>
            init!.signal!.addEventListener('abort', () => reject(new Error('aborted')))) } as Response;
        }
        const id = Number(path.split('/').at(-1));
        if (path.includes('/war/')) return json(wars.find((w: any) => w.id === id));
        if (!fs.existsSync(new URL('../data/skills/' + id + '.json', import.meta.url))) return new Response(null, { status: 404 });
        return json(read('skills/' + id + '.json'));
      } finally { active--; }
    };
    const ds = await buildDataset(region, undefined, msg => messages.push(msg));
    assert(recovered && ds.servants.some(s => s.id === last.id));
    assert.equal(ds.meta.skipped, 1);
    assert.equal(peak, 4);
    assert.equal(attempts, 3);
    assert(messages.some(m => m.includes('재시도 1/2 (HTTP 503)')));
    assert(messages.some(m => m.includes('재시도 2/2 (15초 시간 초과)')));
    const counts = messages.filter(m => m.startsWith('보조')).map(m => m.match(/\((\d+)\/(\d+)\)/)!);
    const total = Number(counts[0][2]);
    assert.deepEqual([...new Set(counts.map(c => Number(c[1])))], Array.from({length: total+1}, (_,i) => i));
    assert(ds.servants.length > 0);
    console.log(region, total, peak, attempts, ds.servants.length);
  }
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(null, {status: 429}); };
  await assert.rejects(latestVer('KR'), /HTTP 429/);
  assert.equal(calls, 3);
} finally {
  globalThis.fetch = originalFetch;
  globalThis.setTimeout = timer;
}
