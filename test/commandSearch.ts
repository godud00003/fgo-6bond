import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boardScore } from '../src/engine/importLogin.ts';
import { autoEventCE, findCores, rankDealers, search, type Settings } from '../src/engine/search.ts';
import { checkAppends, simulateBest, simulateCommands } from '../src/engine/sim.ts';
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
const replayed = checkAppends(front.map((a) => ({ ...a, append1Lv: 10, append4Lv: 10 })), banquet, rel,
  { roll: 0.9, mc: gear.skills, score }, result,
  front.map(() => [1, 4].map((id) => ({ id, level: 0, value: 0 }))));
assert.deepEqual(replayed.appendAdvice, []);
assert.deepEqual(replayed.log.map((t) => t.commands), result.log.map((t) => t.commands));
// 같은 카드 순서로 2웨이브의 마지막 Extra까지 필요한 HP를 구성한다.
const boosted = front.map((a) => ({ ...a, append1Lv: 10, append4Lv: 10 }));
const boostedLog = checkAppends(boosted, banquet, rel, { roll: 0.9, mc: gear.skills, score }, result,
  [[{ id: 5, level: 0, value: 0 }]]);
const damage = (t: typeof result.log[number]) => t.commands!.map((x) => x.hits[0].dmg);
const boostedHits = damage(boostedLog.log[1]);
assert.ok(boostedHits[0] > damage(result.log[1])[0]);
assert.ok(boostedHits[3] > damage(result.log[1])[3]);
const tougher = structuredClone(banquet);
tougher.waves[1][0].bars[0] = boostedHits.reduce((a,b) => a+b);
const training = checkAppends(boosted, tougher, rel, { roll: 0.9, mc: gear.skills, score }, result,
  front.map(() => [1, 4].map((id) => ({ id, level: 0, value: 0 }))));
assert.deepEqual(training.appendAdvice?.map((x) => [x.id, x.to]), [[1, 10], [4, 10]]);
assert.ok(training.appendAdvice?.every((x) => x.reason.includes('2턴 스프리건')));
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

// Laplace 112164. 히미요는 프렌드로만, 산타는 보구 1, 어펜드 없이 대여·보유 클래스 스코어를 구분한다.
const santa: Servant = JSON.parse(fs.readFileSync(new URL('./santa-488.json', import.meta.url), 'utf8'));
const mozart = servants.find((s) => s.no === 36)!;
const sharedQuest = { ...banquet, questTraits: [94000196] };
const fullBoard = [200, 200, 200, 100, 200, 400, 600, 100, 500, 500];
const duo = [mozart, santa].map((svt) => ({
  svt, npLv: svt === mozart ? 5 : 1, skillLv: 10, atk: svt.atk.max + 1000, weight: 1,
}));
for (const [mlb, count] of [[false, 1], [true, 5]] as const) {
  const ce = autoEventCE(eventCes, sharedQuest, { 2728: { level: 1, mlb } })!;
  const shared = findCores(duo, [mozart, santa, himiyo], [], sharedQuest, rel, {
    ...settings, maxTurns: 3, costCap: 114, commandSearch: true, commandPreviewMs: mlb ? 15_000 : undefined,
    allowDup: true, mcAuto: mcs, eventAt: 1798022288, debuff: true,
    score: { lancer: fullBoard }, friendScore: { pretender: fullBoard },
    eventCe: { ...ce, count }, plainCe: { r3: 0, r4: 0, r5: count },
  });
  const route = shared.coresAtk.find((c) => c.friend === himiyo.no && c.own.includes(488) && c.own.includes(36));
  assert.ok(route?.sim.cleared, 'Borrowed Himiyo, MLB=' + mlb);
  const [one, two, three] = route.sim.log;
  assert.ok(one.nps.some((n) => n.who === santa.name));
  assert.ok(!one.skills.some((s) => s.who === mozart.name));
  assert.ok(two.skills.some((s) => s.who === mozart.name && s.skill.endsWith('(1스)')));
  assert.ok(!two.nps.length && two.commands?.some((c) => c.crit && c.who.includes(himiyo.name)));
  assert.ok(three.nps.some((n) => n.who === santa.name) && three.commands?.some((c) => c.crit && c.who === santa.name));
}

const saberBoard = read<ClassBoard[]>('boards.json').find((b) => b.cls.includes('saber'))!;
assert.deepEqual(boardScore(saberBoard), [200, 200, 200, 100, 200, 400, 600, 100, 500, 500]);
const target: QuestData = { ...banquet, waves: [[archer('Target', 18000, 1, 'human', [])]] };
// 공격력 등 육성 조건이 같을 때 웨이브별 상성, 강제 편성, 적 패시브가 순서에 반영되어야 한다.
const entry = (svt: Servant) => ({ svt, npLv: 1, skillLv: 10, atk: svt.atk.max + 1000, weight: 1 });
const triangle = [160, 142, 85].map((no) => ({ ...entry(servants.find((s) => s.no === no)!), atk: 12000 }));
const versus = (...classes: string[]): QuestData => ({
  ...target, waves: classes.map((cls, i) => [{ ...target.waves[0][0], cls, bars: [10000 * (i + 1)] }]),
});
for (const [foe, strong, weak] of [['archer', 'lancer', 'saber'], ['saber', 'archer', 'lancer'], ['lancer', 'saber', 'archer']]) {
  const ranked = rankDealers(triangle, versus(foe), rel, settings);
  assert.equal(ranked.quick[0].svt.cls, strong);
  assert.equal(ranked.order.at(-1)?.svt.cls, weak);
  assert.equal(ranked.order.length, triangle.length);
}
assert.equal(rankDealers(triangle, versus('archer'), rel, { ...settings, must: [160] }).quick[0].svt.no, 160);
const changed = versus('archer');
changed.waves[0][0].rel = { lancer: [500, 'f'], saber: [2000, 'f'] };
assert.equal(rankDealers(triangle, changed, rel, settings).quick[0].svt.cls, 'saber');
const mix = rankDealers(triangle, versus('archer', 'lancer', 'saber'), rel, settings);
assert.deepEqual(mix.specialists.map((x) => x.svt.cls), ['lancer', 'saber', 'archer']);

// 공유 편성 세 기가 없는 모의 세이버전. 패 고정과 스타 공급을 서로 다른 아군에게 맡긴다.
// 마지막 경우에는 전원의 번호와 이름까지 바꿔 고정 목록 없이도 찾는지 확인한다.
const practice: QuestData = {
  ...target, id: 1, name: 'Saber practice', eventId: undefined,
  waves: [[20000, 20000, 20000], [85000], [20000, 145000]].map((wave) => wave.map((hp, i) => ({
    ...archer('Target', hp, i + 1, 'human', []), cls: 'saber', traits: [101],
  }))),
};
for (const dealer of [142, 418, 479]) {
  const roster = [dealer, 220, 461, 85, 160].map((no, i) => {
    const svt = servants.find((s) => s.no === no)!;
    return dealer === 479 ? { ...svt, no: 8000 + i, id: 9000 + i, name: 'Unit ' + i } : svt;
  });
  const [attacker, lock, stars] = roster;
  const pool = roster.filter((s) => s !== stars).map(entry);
  const found = findCores(pool, roster, [], practice, rel, {
    ...settings, maxTurns: 3, costCap: 114, startNp: 5000, friendStartNp: 5000, friendAppendNp: 0,
    mcAuto: mcs, commandSearch: true, commandPreviewMs: 15000, debuff: true,
  });
  assert.ok(found.cores.some(({ own, friend, sim }) =>
    own.includes(attacker.no) && own.includes(lock.no) && friend === stars.no &&
    !sim.log[1].nps.length && sim.log[1].commands?.some((c) => c.crit && c.who === attacker.name) &&
    sim.log[2].nps.length && sim.log[2].commands?.some((c) => c.crit && c.who === attacker.name)
  ), 'Independent command route ' + dealer);
}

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
// 패 고정 지속시간만 검증하도록 보구를 빼고 매 턴 스타를 보장한다.
const bb = servants.find((s) => s.no === 220)!;
const ciel = servants.find((s) => s.no === 418)!;
const starSupply: Fn[] = [gain(50), { t: 'addStateShort', tg: 'self',
  sv: { Rate: 1000, Value: 50, Turn: -1, Count: -1 }, b: [{ t: 'regainStar' }] }];
const fixedHand = (control: Servant, turns: number) => simulateCommands([
  { ...critCfg, atk: control === himiyo ? 100 : critCfg.atk, svt: { ...control, np: null, passive: starSupply } },
  { ...critCfg, svt: { ...bb, np: null }, role: 'support' },
  { ...critCfg, svt: ally, role: 'support' },
], { ...target, waves: Array.from({ length: turns }, (_, i) => [archer('Target', i ? 5000 : 10, 1, 'human', [])]) },
neutral, { maxTurns: turns, roll: 0.9 });
const locked = fixedHand(ciel, 3);
assert.ok(locked && locked.log.every((t) => t.commands?.some((c) => c.who === ciel.name && c.crit)));
assert.ok(locked.log[0].skills.some((s) => s.who === bb.name && s.skill.endsWith('(3스)')));
assert.equal(fixedHand(ciel, 4), null);
assert.equal(fixedHand({ ...ciel, skills: [] }, 3), null);
// 본인 독점 1턴 + 아군 독점 직후 BB로 고정한 3턴.
const switched = fixedHand(himiyo, 4);
assert.ok(switched && switched.log[0].commands?.some((c) => c.who === himiyo.name));
assert.ok(switched.log[1].skills.some((s) => s.who === himiyo.name && s.skill.endsWith('(2스)')));
assert.ok(switched.log[1].skills.some((s) => s.who === bb.name && s.skill.endsWith('(3스)')));
assert.ok(switched.log.slice(1).every((t) => t.commands?.some((c) => c.crit && c.who !== himiyo.name)));
assert.equal(fixedHand(himiyo, 5), null);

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
  for (const { sim } of output.results) {
    const turn = sim.log[0];
    assert.equal(turn.startStars, 0);
    assert.equal(turn.skills.find((s) => s.starDelta)?.starDelta, stars);
    assert.equal(turn.stars, stars);
  }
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
assert.equal(delayCheck.log[0].nps[0].nextStars, 20);
assert.equal(delayCheck.log[1].startStars, 70);
assert.equal(delayCheck.log[1].stars, 50);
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
