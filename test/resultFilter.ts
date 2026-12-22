import assert from 'node:assert/strict';
import fs from 'node:fs';
import { findCores, prepareSearchResults, type PartyResult, type Settings } from '../src/engine/search.ts';
import type { QuestData, Rel, Servant } from '../src/engine/types.ts';

const data: Servant[] = JSON.parse(fs.readFileSync(new URL('../public/data/servants.json', import.meta.url), 'utf8'));
const base = data.find((s) => s.no === 2)!;
const servants = Array.from({ length: 16 }, (_, i) => ({
  ...base, no: 10001 + i, id: 10001 + i, name: `Test servant ${i + 1}`,
  cost: i < 12 ? 16 : 0, np: i < 12 ? base.np : null, skills: [], passive: [],
}));
const pool = servants.map((svt) => ({ svt, npLv: 1, skillLv: 10, atk: 10000, weight: 1 }));
const quest: QuestData = {
  id: 1, phase: 1, name: 'Filter test', bond: 100, ap: 1, fieldTraits: [], warnings: [],
  waves: [[{ name: 'Target', cls: 'saber', attr: 'human', traits: [100], bars: [1000], tdRate: 1000, deckId: 1 }]],
};
const rel: Rel = { classRelation: {}, classAttack: {}, attribute: {} };
const settings: Settings = { maxTurns: 1, costCap: 16, roll: 0.9, startNp: 10000, friendCe: null, topN: 10, teapot: 1, allowDup: false };
const parts = [0, 1].map((index) => findCores(pool, servants, [], quest, rel, settings, undefined, { index, count: 2 }));
const catalog = prepareSearchResults(parts, pool, servants, [], quest, settings, rel);
const members = (r: PartyResult) => [...r.front, ...r.back].flatMap((m) => m.svt ? [m.svt.no] : []);

assert.equal(catalog.output.results.length, 10);
assert.equal(catalog.servants.length, 16);
const defaultNos = new Set(catalog.output.results.flatMap(members));
const hidden = catalog.servants.filter(({ no }) => !defaultNos.has(no));
assert.equal(hidden.length, 2);
for (const { no, count } of catalog.servants) {
  const results = catalog.forServant(no);
  assert.equal(count, no <= 10012 ? 1 : 12);
  assert.equal(results.length, Math.min(count, 10));
  assert.ok(results.every((r) => members(r).includes(no) && r.sim.cleared && r.cost <= settings.costCap));
}
assert.deepEqual(catalog.forServant(-999), []);
console.log('Servant filters include parties below the default top ten.');
