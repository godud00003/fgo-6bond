import assert from 'node:assert/strict';
import fs from 'node:fs';
import { simulate } from '../src/engine/sim.ts';
import type { ActorCfg, QuestData, Servant } from '../src/engine/types.ts';

const read = (path: string) => JSON.parse(fs.readFileSync(new URL(path, import.meta.url), 'utf8'));
const santa: Servant = read('./santa-488.json');
const rel = read('../public/data/jp/rel.json');
// アンチクリスマスにも祝福を 1W. 캐밥 50%, 서머 스트리트 30%를 고정하고 산타 3스로 OC2.
const dealer: ActorCfg = {
  svt: { ...santa, skills: [santa.skills[2]] }, npLv: 1, skillLv: 10, startNp: 5000,
  atk: 12246, power: 1000, ceBuffs: { arts: 800 }, role: 'dealer', main: true,
};
const quest: QuestData = {
  id: 0, phase: 1, name: 'アンチクリスマスにも祝福を', bond: 615, ap: 5, fieldTraits: [], warnings: [],
  waves: [[14720, 15239, 20879].map((hp, i) => ({
    name: String(i), cls: 'berserker', attr: 'earth', bars: [hp], traits: [], deckId: i + 1, tdRate: 800,
  }))],
};
const wave = (roll: number, arts: number) => simulate([dealer], quest, rel, {
  maxTurns: 1, mode: 'eager', roll, score: { lancer: [0, arts, 0, 100] },
}).log[0].nps[0];
const low = wave(0.9, 200);
const base = wave(0.9, 0);
assert.ok(low.hits[0].dmg > base.hits[0].dmg);
assert.equal(low.refund, base.refund); // 같은 오버킬 히트 수
assert.equal(low.refund, 4578);
assert.equal(wave(1.099, 200).refund, 4768); // 앞 두 적의 오버킬이 한 타씩 빨라짐
