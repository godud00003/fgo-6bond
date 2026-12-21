import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fetchAis, localizeNpc, resolveQuest, toQuestData } from '../src/engine/quest.ts';
import { search, findCores, finishSearch, type PoolEntry, type CEStock } from '../src/engine/search.ts';
import { simulate } from '../src/engine/sim.ts';
import type { ActorCfg, BondCE, MysticCode, Rel, Servant, War } from '../src/engine/types.ts';

const j = (f: string) => JSON.parse(fs.readFileSync(new URL('../public/data/' + f, import.meta.url), 'utf8'));
const servants: Servant[] = j('servants.json'); const ces: BondCE[] = j('ces.json'); const wars: War[] = j('wars.json');
const names = j('names.json'); const rel: Rel = j('rel.json');
const query = process.argv[2] || '2부 6장 4절 2번째 배틀';
const r = resolveQuest(query, wars);
console.log(query, '→', r.candidates.length, r.note);
for (const c of r.candidates.slice(0, 8)) console.log('  ', c.quest.id, c.phase, c.label);
if (r.candidates.length !== 1 && !process.argv[3]) process.exit(0);
const c = r.candidates[Number(process.argv[3] || 0)];
const cache = new URL(`../data/quests/${c.quest.id}_${c.phase}.json`, import.meta.url);
if (!fs.existsSync(cache)) {
  fs.mkdirSync(new URL('../data/quests/', import.meta.url), { recursive: true });
  execFileSync('curl', ['-sS', '-m', '60', '-o', fileURLToPath(cache), `https://api.atlasacademy.io/nice/JP/quest/${c.quest.id}/${c.phase}`]);
}
const raw = JSON.parse(fs.readFileSync(cache, 'utf8'));
const quest = await localizeNpc(toQuestData(raw, names, c.label, servants, await fetchAis(raw)));
if (quest.npc) console.log('npc', quest.npc.svt.name, 'Lv', quest.npc.lv, 'ATK', quest.npc.atk, 'NP', quest.npc.npLv, quest.npc.svt.np?.name, '| skills', quest.npc.svt.skills.map((k, i) => `${k.name} Lv${quest.npc!.skillLvs[i]}`).join(', '), quest.npc.front ? '| 전열 고정' : '');
console.log('bond', quest.bond, quest.warnings);
for (const sv of quest.survive ?? []) console.log(' survive wave', sv.wave, sv.turns, '턴', sv.enemies.map((e) => e.name).join(' '));
quest.waves.forEach((w, i) => console.log(' wave', i + 1, w.map((e) => `${e.name}(${e.cls},${e.bars.join('/')})`).join(' ')));

const npDefault = (s: Servant) => (s.rarity >= 5 ? 1 : s.rarity === 4 ? 2 : 5);
const pool: PoolEntry[] = servants.map((s) => ({ svt: s, npLv: npDefault(s), skillLv: 10, atk: s.atk.max + 1000, weight: 1 }));
const stock: CEStock[] = ces.map((ce) => ({ ce, count: 1, mlb: true }));
const mcs: MysticCode[] = j('mcs.json');
// 환경 변수: MC=마술예장 id, CARDNP=평타 NP 가정(100 = 1%)
// NODUP=1 이면 동일 서번트 편성 제외
// EV=시작NP,특공,장수 이면 딜러용 이벤트 예장 사용(예: EV=5000,2000,1 = 차지 50% · 특공 200% 1장)
// PLAIN=★3,★4,★5 장수 이면 인연 예장 대신 효과 없는 이벤트 예장을 끼운다(예: PLAIN=0,1,2)
// COST=코스트 상한(기본 112)
// EVB=1 이면 지금 진행 중인 이벤트 보너스를 적용한다(EVB=초 단위 시각 이면 그 시각 기준)
// MUST=도감번호,도감번호 이면 그 서번트를 반드시 포함
// EX=도감번호,도감번호 이면 그 서번트를 제외(내 파티), EXF=1 이면 프렌드로도 빌리지 않는다
// MC=auto 마술예장 자동 선택 / MC=예장 id, OC=1 오더 체인지 편성 포함
// FNP=10000 이면 프렌드가 시작 NP 100% 예장을 낀 것으로 계산
// FCE=auto 이면 프렌드 인연 예장 자동 선택
// CS=1 이면 령주 1획(NP +100%) 사용 허용
// NOPLAN=1 이면 보구 조합 탐색(서포터 보구, 한 턴에 보구 여러 개)을 끈다
// NOPRUNE=1 이면 NP 수급 상한으로 미리 걸러 내지 않는다(결과가 같은지 대조용)
// SCORE=1 이면 클래스 스코어 전부 개방(내 서번트·프렌드 모두)
const fullScore: Record<string, number[]> = {};
if (process.env.SCORE) for (const b of j('boards.json') as { cls: string[]; sq: Record<string, [string, number]> }[]) {
  const v = [0, 0, 0, 0];
  for (const [k, n] of Object.values(b.sq)) v['baq'.indexOf(k) >= 0 ? 'baq'.indexOf(k) : 3] += n;
  for (const c of b.cls) fullScore[c] = v;
}
quest.eventId = c.war.ev;
// DEBUFF=1 이면 적에게 거는 약화가 전부 걸리는 것으로 계산한다(기본은 전부 실패)
const st = { debuff: !!process.env.DEBUFF, exclude: (process.env.EX || '').split(',').filter(Boolean).map(Number), excludeFriend: !!process.env.EXF, eventAt: process.env.EVB ? (Number(process.env.EVB) > 1 ? Number(process.env.EVB) : Math.floor(Date.now() / 1000)) : undefined, score: process.env.SCORE ? fullScore : undefined, friendScore: process.env.SCORE ? fullScore : undefined, commandSpell: !!process.env.CS, npPlan: !process.env.NOPLAN, prune: !process.env.NOPRUNE, friendCeAuto: process.env.FCE === 'auto', friendStartNp: Number(process.env.FNP || 0), reload: process.env.NORELOAD ? 0 : 3, eventCe: process.env.EV ? (([np, power, count]) => ({ np, power, count: count || 1, cost: 12 }))(process.env.EV.split(',').map(Number)) : null, must: (process.env.MUST || '').split(',').filter(Boolean).map(Number), focus: (process.env.FOCUS || '').split(',').filter(Boolean).map(Number), allowDup: !process.env.NODUP, mc: mcs.find((m) => m.id === Number(process.env.MC)) ?? null, mcAuto: process.env.MC === 'auto' ? mcs : undefined, orderChange: !!process.env.OC, cardNp: Number(process.env.CARDNP || 0), maxTurns: Number(process.argv[4] || 3), costCap: Number(process.env.COST || 112), plainCe: process.env.PLAIN ? (([r3, r4, r5]) => ({ r3, r4, r5 }))(process.env.PLAIN.split(',').map(Number)) : null, roll: 0.9, startNp: 2000, friendCe: null, topN: 5, teapot: 1 };
const t0 = Date.now();
// SHARDS=n 이면 탐색을 n몫으로 나눠 차례로 계산한 뒤 합친다(앱의 워커 분할과 같은 경로)
const shards = Number(process.env.SHARDS || 0);
const out = shards
  ? finishSearch(Array.from({ length: shards }, (_, index) => findCores(pool, servants, stock, quest, rel, st, undefined, { index, count: shards })), pool, servants, stock, quest, st, rel)
  : search(pool, servants, stock, quest, rel, st);
console.log('sims', out.simulated, 'feasible cores', out.feasible, 'ms', Date.now() - t0, out.autoFriendCe !== undefined ? '| 프렌드 예장 자동: ' + out.autoFriendCe : '');
for (const p of out.results) {
  console.log(`\n총 ${p.total}${p.focus !== undefined ? ` (우선 ${p.focus})` : ''} /${p.turns}턴 / 코스트 ${p.cost}`);
  console.log('  전열:', p.front.map((m) => `${m.svt.name}${m.guest ? '(고정 NPC)' : m.npc ? '(지정 서포트)' : m.friend ? '(프렌드)' : ''}${m.ev ? `{위력${m.ev.power ?? 0} 인연${m.ev.bond ?? 0} 전원${m.ev.team ?? 0}}` : ''}[${m.role}${m.swapOut ? ',교체로 나감' : ''}] ${m.bond}`).join(' | '));
  console.log('  후열:', p.back.map((m) => (m.svt ? `${m.svt.name}${m.guest ? '(고정 NPC)' : m.npc ? '(지정 서포트)' : m.friend ? '(프렌드)' : ''}${m.sub ? '[교체 투입]' : ''} ${m.bond}` : '(프렌드 자유)')).join(' | '));
  if (p.mc) console.log('  마술예장:', p.mc.name);
  console.log('  예장:', p.ces.map((c) => c.ce.name).join(', '));
  if (p.eventCe) console.log('  이벤트 예장 장착:', p.eventCe.dealers.join(', '));
}
const p = out.results[0];
if (p) for (const t of p.sim.log) {
  console.log(` T${t.turn} W${t.wave}`, t.skills.map((s) => `${s.who}:${s.skill}${s.target ? '→' + s.target : ''}`).join(', '));
  for (const n of t.nps) console.log('    ', n.who, n.np, n.hits.map((h) => `${h.enemy} ${h.dmg}/${h.hp}${h.kill ? '✔' : ''}`).join(' '), 'refund', n.refund / 100);
}
if (out.bestFail) console.log('best fail', out.bestFail.names, out.bestFail.sim.killed, '/', out.bestFail.sim.total, '| 게이지', out.bestFail.sim.broken, '/', out.bestFail.sim.bars);

// 기준 검증: 캐스토리아 2 + 아츠 광역 딜러
if (process.argv[5]) {
  const by = (no: number) => servants.find((s) => s.no === no)!;
  const mk = (no: number, role: any, npLv = 1): ActorCfg => ({ svt: by(no), npLv, skillLv: 10, atk: by(no).atk.max + 1000, startNp: 2000, role });
  for (const d of process.argv[5].split(',').map(Number)) {
    const res = simulate([mk(d, 'dealer', 5), mk(284, 'support'), mk(284, 'support')], quest, rel, { maxTurns: 3, roll: 0.9, mode: 'eager' });
    console.log(by(d).name, res.cleared, res.turns, JSON.stringify(res.log.map((t) => t.nps.map((n) => [n.hits.map((h) => h.dmg), n.refund]))));
  }
}
