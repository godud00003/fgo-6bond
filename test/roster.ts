import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importLogin, rosterAtk, rosterGrand, rosterReload, rosterStartNp, type RosterEntry } from '../src/engine/importLogin.ts';
import { EVENT_CE_NO, autoEventCE, findCores, finishSearch, search, type Settings } from '../src/engine/search.ts';
import { checkAppends, simulate } from '../src/engine/sim.ts';
import type { ActorCfg, EventCEPreset, Fn, QuestData, Rel, Servant } from '../src/engine/types.ts';

const servants: Servant[] = JSON.parse(fs.readFileSync(new URL('../public/data/servants.json', import.meta.url), 'utf8'));
const artoria = servants.find((s) => s.no === 2)!;
const entry: RosterEntry = { owned: true, npLv: 1, lv: '100', skillLv: 10, bondMax: false };
const lv100 = artoria.atk[100];

assert.equal(rosterAtk(artoria, { ...entry, fou: 1900, grand: true }, 1000), lv100 + 2900);
const old = { ...entry, startNp: 1400, reload: 2 };
assert.equal(rosterStartNp(old), 1400);
assert.equal(rosterReload(old), 2);
assert.equal(rosterStartNp({ ...old, append2Lv: 7 }), 1600);
assert.equal(rosterStartNp({ ...old, append2Lv: 0 }), 0);
assert.equal(rosterReload({ ...old, append5Lv: 10 }), 3);

const login = importLogin(JSON.stringify({
  userSvt: [{ id: 1, svtId: artoria.id, lv: 100, atk: lv100 + 2500, adjustAtk: 150, skillLv1: 2, skillLv2: 6, skillLv3: 10, treasureDeviceLv1: 1 }],
  userSvtAppendPassiveSkillLv: [{ userSvtId: 1, appendPassiveSkillNums: [104, 102, 101, 100, 103], appendPassiveSkillLvs: [8, 10, 7, 5, 3] }],
}), servants, []);
const imported = login.roster[artoria.no];
assert.deepEqual([imported.append1Lv, imported.append4Lv], [5, 3]);
assert.deepEqual([imported.skills, imported.append2Lv, imported.append3Lv, imported.append5Lv], [[2, 6, 10], 7, 10, 8]);
assert.equal(rosterGrand(artoria, imported), true);
assert.equal(rosterAtk(artoria, imported, 1000), lv100 + 2500);
assert.equal(rosterAtk(artoria, { ...imported, grand: false }, 1000), lv100 + 1500);

const chaldea = importLogin(JSON.stringify({
  users: [{ servants: { [artoria.no]: { grandSvt: true, cur: { favorite: true, ascension: 4, grail: 5, appendSkills: [2, 1, 9, 4, 6] } } } }],
}), servants, []);
const fromBackup = chaldea.roster[artoria.no];
assert.deepEqual([fromBackup.append1Lv, fromBackup.append4Lv], [2, 4]);
assert.equal(fromBackup.append3Lv, 9);
assert.equal(rosterAtk(artoria, fromBackup, 1000), lv100 + 1000);

const atkBuff: Fn = { t: 'addStateShort', tg: 'self', sv: { Rate: 1000, Turn: -1, Count: -1, Value: 200 }, b: [{ t: 'upAtk' }] };
const dealer: Servant = {
  ...artoria, skills: [], passive: [atkBuff],
  np: { ...artoria.np!, fn: artoria.np!.fn.filter((f) => f.t === 'damageNp') },
};
const actor: ActorCfg = { svt: dealer, npLv: 1, skillLv: 10, atk: 10000, startNp: 10000, role: 'dealer' };
const rel: Rel = { classRelation: {}, classAttack: {}, attribute: {} };
const rider = { name: 'Target', cls: 'rider', attr: 'human', traits: [103], tdRate: 1000, deckId: 1, bars: [19000] };
const caster = { ...rider, name: 'Other class', cls: 'caster', traits: [104], deckId: 2, bars: [1000] };
const quest: QuestData = { id: 1, phase: 1, name: 'Append test', bond: 100, ap: 1, fieldTraits: [], waves: [[rider, caster]], warnings: [] };

for (const [level, hit] of [[0, 16560], [1, 19320], [5, 19872], [10, 20700]]) {
  const sim = simulate([{ ...actor, append3Lv: level }], quest, rel, { maxTurns: 1, roll: 1, mode: 'lazy' });
  const damage = sim.log[0].nps[0].hits.map((h) => h.dmg);
  assert.equal(damage[0], hit);
  assert.equal(damage[1], 16560);
}

const defensive = servants.find((s) => s.no === 97)!.append3!;
assert.equal(defensive.attack.length, 0);
const settings: Settings = { maxTurns: 1, costCap: 112, roll: 1, startNp: 10000, friendCe: null, topN: 5, teapot: 1, allowDup: false };
for (const [append3Lv, clears] of [[0, false], [10, true]] as const) {
  const pool = [{ svt: dealer, npLv: 1, skillLv: 10, atk: 10000, weight: 1, append3Lv }];
  const parts = [0, 1].map((index) => findCores(pool, [dealer], [], quest, rel, settings, undefined, { index, count: 2 }));
  assert.equal(finishSearch(parts, pool, [dealer], [], quest, settings, rel).results.length > 0, clears);
}
const trained = { ...actor, weight: 1, startNp: 10500, append1Lv: 10, append3Lv: 10, append4Lv: 10, reload: 3,
  appendTrials: [1, 2, 3, 4, 5].map((id) => ({ id, level: 0, value: 0 })) };
const advice = search([trained], [dealer], [], quest, rel, settings).results[0].sim;
assert.deepEqual(advice.appendAdvice?.map((x) => [x.id, x.to]), [[2, 6], [3, 1]]);
assert.equal(advice.log[0].nps[0].hits[0].dmg, 19320);
assert.match(advice.appendAdvice![0].reason, /1턴.*15%/);
assert.match(advice.appendAdvice![1].reason, /Target.*16,560.*19,320/);
const battery = { name: '충전', cd: [2], fn: [{ t: 'gainNp', tg: 'self', sv: { Value: 10000 } }] };
const looper = { ...actor, startNp: 0, reload: 3, svt: { ...dealer, skills: [battery] } };
const twoWaves = { ...quest, waves: [[caster], [caster]] };
const loop = simulate([looper], twoWaves, rel, { maxTurns: 2, roll: 1, mode: 'lazy' });
assert.ok(loop.cleared);
const reload = checkAppends([looper], twoWaves, rel, { roll: 1 }, loop, [[{ id: 5, level: 0, value: 0 }]]);
assert.equal(reload.appendAdvice?.[0].to, 1);
assert.match(reload.appendAdvice![0].reason, /2턴.*1번 스킬/);
const eventParty = search([{ svt: dealer, npLv: 1, skillLv: 10, atk: 10000, weight: 1 }], [dealer], [], quest, rel, {
  ...settings, plainCe: { r3: 0, r4: 1, r5: 0 },
  eventCe: { name: '이벤트 예장', np: 0, power: 0, atk: 1000, buffs: { buster: 100, arts: 500, npDamage: 200 },
    count: 1, rarity: 4, cost: 9, mlb: false },
}).results[0];
assert.ok(eventParty?.eventCe);
assert.equal(eventParty.cost, dealer.cost + 9);
assert.equal(eventParty.ces.length, 1);
assert.equal(eventParty.ces[0].ce.no, EVENT_CE_NO);
assert.equal(eventParty.ces[0].mlb, false);
assert.equal(eventParty.sim.log[0].nps[0].hits[0].dmg, Math.floor(16560 * 1.1 * 1.1 * 1.2));
const presets: EventCEPreset[] = JSON.parse(fs.readFileSync(new URL('../public/data/jp/eventCes.json', import.meta.url), 'utf8'));
const christmas = { ...quest, eventId: 80646, waves: [[{ ...rider, bars: [10000] }]] };
const christmasCes = presets.filter((ce) => ce.events.includes(christmas.eventId));
assert.ok(christmasCes.some((ce) => ce.rarity === 5 && !ce.reward));
assert.equal(autoEventCE(christmasCes.filter((ce) => !ce.reward), christmas), null);
assert.equal(autoEventCE(christmasCes, quest), null);
const automatic = autoEventCE(christmasCes, christmas);
assert.equal(automatic?.name, '白雪と共に');
assert.equal(automatic?.np, 5000);
assert.equal(automatic?.buffs?.buster, 100);
const gacha = autoEventCE(presets, christmas, undefined, 2725)!;
assert.deepEqual([gacha.no, gacha.mlb, gacha.np, gacha.buffs?.special?.[0].value], [2725, false, 0, 250]);
assert.equal(autoEventCE(presets, christmas, { 2725: { level: 20, mlb: true } }, 2725)?.buffs?.special?.[0].value, 300);
assert.equal(autoEventCE(presets, christmas, undefined, 53)?.no, automatic?.no);
assert.equal(autoEventCE(christmasCes.filter((ce) => !ce.reward), christmas, undefined, 2725)?.no, 2725);
const gachaParty = search([{ svt: dealer, npLv: 1, skillLv: 10, atk: 10000, weight: 1 }], [dealer], [], christmas, rel, {
  ...settings, startNp: 10000, plainCe: { r3: 0, r4: 0, r5: 1 }, eventCe: gacha,
}).results[0];
assert.equal(gachaParty.eventCe?.name, gacha.name);
assert.equal(gachaParty.ces[0].mlb, false);
assert.equal(gachaParty.cost, dealer.cost + gacha.cost);
const autoParty = search([{ svt: dealer, npLv: 1, skillLv: 10, atk: 10000, weight: 1 }], [dealer], [], christmas, rel, {
  ...settings, plainCe: { r3: 0, r4: 0, r5: 1 }, eventCe: automatic,
}).results[0];
assert.equal(autoParty.eventCe?.name, '白雪と共に');
assert.equal(autoParty.cost, dealer.cost + 12);
assert.equal(autoParty.sim.log[0].nps[0].hits[0].dmg, Math.floor(16560 * 1.025 * 1.1));
const unleveled = autoEventCE(christmasCes, christmas, { 2728: { level: 20, mlb: false } });
assert.deepEqual([unleveled?.level, unleveled?.maxLevel, unleveled?.atk, unleveled?.np, unleveled?.buffs?.buster],
  [20, 80, 393, 3000, 80]);
assert.equal(autoEventCE(christmasCes, christmas, { 2728: { level: 100, mlb: false } })?.level, 80);
assert.equal(autoEventCE(christmasCes, christmas, { 2728: { level: 100, mlb: true } })?.atk, 1000);
const unmlbParty = search([{ svt: dealer, npLv: 1, skillLv: 10, atk: 10000, weight: 1 }], [dealer], [], christmas, rel, {
  ...settings, startNp: 7000, plainCe: { r3: 0, r4: 0, r5: 1 }, eventCe: unleveled,
}).results[0];
assert.equal(unmlbParty.ces[0].mlb, false);
assert.equal(unmlbParty.sim.log[0].nps[0].hits[0].dmg, Math.floor(16560 * 1.0393 * 1.08));
console.log('Roster import, ATK and append skill damage checks passed.');
