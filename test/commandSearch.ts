import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boardScore } from '../src/engine/importLogin.ts';
import { autoEventCE, findCores, search, type Settings } from '../src/engine/search.ts';
import { simulateBest, simulateCommands } from '../src/engine/sim.ts';
import type { ActorCfg, ClassBoard, EnemyDef, EventCEPreset, Fn, MysticCode, QuestData, Rel, Servant } from '../src/engine/types.ts';

const read = <T>(file: string): T => JSON.parse(fs.readFileSync(new URL('../public/data/jp/' + file, import.meta.url), 'utf8'));
const servants = read<Servant[]>('servants.json');
const rel = read<Rel>('rel.json');
const himiyo = servants.find((s) => s.no === 484)!;
const melusine = servants.find((s) => s.no === 312)!;
const mcs = read<MysticCode[]>('mcs.json');
const eventCes = read<EventCEPreset[]>('eventCes.json');
const gear = mcs.find((m) => m.id === 110)!;

// Atlas Academy JP quest 94165510, phase 1.
const archer = (name: string, hp: number, deckId: number, attr: string, traits: number[]): EnemyDef =>
  ({ name, cls: 'archer', bars: [hp], deckId, attr, traits: [...traits, 102], tdRate: 1000, starRate: 50 });
const banquet: QuestData = {
  id: 94165510, phase: 1, name: '尽きせぬ祝宴', bond: 1318, ap: 40, fieldTraits: [], warnings: [], eventId: 80646,
  waves: [
    [archer('천화', 43199, 1, 'sky', [5000, 5010, 200, 2000, 2040]),
      archer('블레이즈 핸드', 47005, 2, 'earth', [5000, 5010, 201, 2019]),
      archer('천화', 44255, 3, 'sky', [5000, 5010, 200, 2000, 2040])],
    [archer('스프리건', 255616, 2, 'earth', [5000, 5010, 201, 2076, 2666, 1177])],
    [archer('블레이즈 핸드', 50806, 1, 'earth', [5000, 5010, 201, 2019]),
      archer('타와라 토타', 800660, 3, 'human', [5000, 201400, 1, 202, 302, 303, 2008, 1000, 2001, 403, 2012, 2631, 2858])],
  ],
};
const front: ActorCfg[] = [
  { svt: himiyo, npLv: 5, skillLv: 10, atk: himiyo.atk[120] + 3000, startNp: 7000, reload: 3, role: 'support' },
  { svt: melusine, npLv: 5, skillLv: 10, atk: melusine.atk[120] + 3000, startNp: 7000, reload: 3, role: 'dealer', main: true },
  { svt: himiyo, npLv: 5, skillLv: 10, atk: himiyo.atk[120] + 1000, startNp: 7000, reload: 3, role: 'support', friend: true },
];
const score = { pretender: [200, 200, 200, 100], lancer: [200, 200, 200, 100] };
const result = simulateCommands(front, banquet, rel, { maxTurns: 3, roll: 0.9, commandSearch: true, mc: gear.skills, score });
assert.ok(result?.cleared);
assert.equal(result.turns, 3);
assert.equal(result.log[1].nps.length, 0);
assert.ok(result.log[1].commands?.some((c) => c.crit));
assert.ok(result.log[2].nps.length && result.log[2].commands?.some((c) => c.crit));
assert.ok(simulateBest(front, banquet, rel, 3, 0.9, { mc: gear.skills, score }).log.every((t) => !t.commands));
for (const turn of result.log) console.log(turn.turn, 'stars:', turn.stars, turn.attackOrder?.map(({ kind, index }) => kind === 'np'
  ? turn.nps[index].who + ' NP'
  : turn.commands![index].card + (turn.commands![index].crit ? ' crit' : '')).join(' → '));

const settings: Settings = { startNp: 0, maxTurns: 1, costCap: 112, roll: 0.9, friendCe: null, topN: 10, teapot: 1, allowDup: false };
const candidates = [himiyo, melusine];
const owned = candidates.map((svt) => ({ svt, npLv: 5, skillLv: 10, atk: svt.atk[120] + 3000, weight: 1, startNp: 2000, reload: 3 }));
const banquetSettings: Settings = {
  ...settings, maxTurns: 3, allowDup: true, mc: gear, must: [484, 312], commandSearch: true,
  startNp: 2000, friendStartNp: 5000, friendNpLv: 5, friendLv: 120, friendReload: 3,
  eventCe: { count: 2, np: 5000, power: 0, cost: 12 }, score,
};
for (const params of [{}, { commandPreviewMs: 15_000 }, { commandPreviewMs: 15_000, mc: null, mcAuto: mcs }]) {
  const recommended = search(owned, candidates, [], banquet, rel, { ...banquetSettings, ...params });
  assert.ok(recommended.results.some(({ sim }) => sim.cleared && sim.turns === 3
    && sim.log[1].nps.length === 0 && sim.log[1].commands?.some((c) => c.crit)
    && sim.log[2].nps.length > 0 && sim.log[2].commands?.some((c) => c.crit)), recommended.autoMc ?? gear.name);
}
assert.equal(search(owned, candidates, [], banquet, rel, { ...banquetSettings, commandPreviewMs: 0 }).simulated, 0);
const lowerFriend = findCores(owned, candidates, [], banquet, rel, {
  ...banquetSettings, commandPreviewMs: 15_000, mc: null, mcAuto: mcs,
  friendNpLv: 1, friendLv: 90, friendAppendNp: 0, friendReload: 0, debuff: true,
});
assert.ok([...lowerFriend.cores, ...lowerFriend.coresAtk].some((c) =>
  c.lu.some((a) => a.no === himiyo.no && !a.friend && a.role === 'dealer')
  && c.lu.some((a) => a.no === melusine.no && a.role === 'dealer')));
const oberon = servants.find((s) => s.no === 316)!;
const rewardCe = autoEventCE(eventCes, banquet);
assert.ok(rewardCe);
const borrowed = search([owned[1], { svt: oberon, npLv: 1, skillLv: 10, atk: oberon.atk.max + 1000, weight: 1, startNp: 2000, reload: 3 }],
  [melusine, oberon, himiyo], [], banquet, rel, {
    ...banquetSettings, commandPreviewMs: 15_000, mc: null, mcAuto: mcs, must: [312],
    friendNpLv: 1, friendLv: 90, friendAppendNp: 0, friendReload: 0, debuff: true,
    costCap: 114, plainCe: { r3: 0, r4: 0, r5: 5 }, eventCe: { ...rewardCe, count: 5 },
  });
assert.ok(borrowed.results.some((r) => r.front.some((m) => m.friend && m.svt.no === himiyo.no)
  && r.sim.log[1].nps.length === 0 && r.sim.log[1].commands?.some((c) => c.crit)
  && r.sim.log[2].nps.length > 0));

const saberBoard = read<ClassBoard[]>('boards.json').find((b) => b.cls.includes('saber'))!;
assert.deepEqual(boardScore(saberBoard), [200, 200, 200, 100, 200, 400, 600, 100, 500, 500]);
const target: QuestData = { ...banquet, waves: [[archer('Target', 18000, 1, 'human', [])]] };
const neutral: Rel = { classRelation: {}, classAttack: {}, attribute: {} };
const rig = himiyo.skills[0].fn.filter((f) => f.t === 'cardReset' || f.b?.some((b) => b.t === 'donotSelectCommandcard'));
const ally: Servant = { ...himiyo, no: 314, id: 50001, name: 'Ally', np: null, skills: [], passive: [] };
const gain = (Value: number): Fn => ({ t: 'gainStar', tg: 'self', sv: { Rate: 1000, Value } });
const snow = eventCes.find((ce) => ce.no === 2728)!;
assert.deepEqual([snow.atk.at(-1), snow.effects[0].np, snow.effects[1].np, snow.effects[1].buffs.buster], [1000, 3000, 5000, 100]);
assert.deepEqual(snow.effects[1].buffs.special, [{ traits: [3011], value: 200, active: true }]);
const critDealer: Servant = {
  ...himiyo, np: null, passive: [], commands: { ...himiyo.commands!, deck: ['buster', 'buster', 'buster', 'buster', 'buster'] },
  skills: [{ name: 'Draw', cd: [5], fn: [...rig, gain(50)] }],
};
const critCfg: ActorCfg = { svt: critDealer, npLv: 1, skillLv: 10, atk: 20000, startNp: 0, role: 'dealer' };
const firstCrit = (ceBuffs?: ActorCfg['ceBuffs']) => {
  const clear = simulateCommands([{ ...critCfg, ceBuffs }, { ...critCfg, svt: ally, role: 'support' }], target, neutral,
    { maxTurns: 1, roll: 1 });
  assert.ok(clear);
  return clear.log[0].commands![0].hits[0].dmg;
};
assert.ok(firstCrit(snow.effects[1].buffs) > firstCrit());
assert.equal(firstCrit({ npDamage: 200 }), firstCrit());
const weight = (Value: number): Fn => ({
  t: 'addStateShort', tg: 'self', sv: { Rate: 1000, Value, Turn: 1, Count: -1 }, b: [{ t: 'upStarweight', cs: [4002] }],
});
for (const [stars, concentration, clears] of [[0, 50000, false], [29, 50000, false], [30, 9999, false], [30, 10000, true], [49, 0, false], [50, 0, true]] as const) {
  const attacker: Servant = { ...himiyo, np: null, passive: [], skills: [{ name: 'Draw', cd: [5], fn: [...rig, gain(stars), weight(concentration)] }] };
  const roster = [attacker, ally];
  const pool = roster.map((svt) => ({ svt, npLv: 1, skillLv: 10, atk: 20000, weight: 1 }));
  const output = search(pool, roster, [], target, neutral, { ...settings, commandSearch: true });
  assert.equal(output.results.length > 0, clears, `stars=${stars}, focus=${concentration}`);
  assert.ok(output.results.every((r) => r.sim.log[0].commands?.some((c) => c.crit)));
  if (stars === 30 && clears) assert.ok(output.results.every((r) => r.sim.log[0].commands?.every((c) => !c.crit || c.card === 'buster')));
  assert.equal(search(pool, roster, [], target, neutral, settings).results.length, 0);
}

const baseIshtar = servants.find((s) => s.no === 142)!;
const ishtar: Servant = { ...baseIshtar, passive: [...baseIshtar.passive, {
  t: 'addStateShort', tg: 'self', sv: { Value: 50, Rate: 1000, Turn: -1, Count: -1 }, b: [{ t: 'regainStar' }],
}] };
const delayCheck = simulateCommands([
  { svt: ishtar, npLv: 1, skillLv: 10, atk: 16000, startNp: 10000, role: 'dealer' },
  { svt: ally, npLv: 1, skillLv: 10, atk: 1000, startNp: 0, role: 'support' },
  { svt: { ...ally, no: 50002 }, npLv: 1, skillLv: 10, atk: 1000, startNp: 0, role: 'support' },
], { ...target, waves: [[archer('First', 1000, 1, 'human', [])], target.waves[0]] }, neutral, {
  maxTurns: 2, roll: 0.9, commandSearch: true,
});
assert.ok(delayCheck);
assert.ok(delayCheck.log[0].skills.some((s) => s.skill.endsWith('(3스)')));
assert.ok(delayCheck.log[1].commands?.some((c) => c.crit));

// 스타만 공급하는 추가 서포터는 카드 확정이 불가능한 보구 편성의 후보 수를 늘리지 않는다.
const plainAttacker: Servant = { ...baseIshtar, skills: [], passive: [] };
const starSupport: Servant = { ...ally, no: 50003, skills: [{ name: 'Stars', cd: [5], fn: [gain(50)] }] };
const plainAll = [plainAttacker, starSupport];
const plainPool = plainAll.map((svt) => ({ svt, npLv: 1, skillLv: 10, atk: 500, weight: 1 }));
const off = search(plainPool, plainAll, [], target, neutral, settings);
const on = search(plainPool, plainAll, [], target, neutral, { ...settings, commandSearch: true });
assert.equal(on.simulated, off.simulated);
assert.deepEqual(on.results, off.results);
console.log('Command timing, crit thresholds, disabled option and Banquet route passed.');
