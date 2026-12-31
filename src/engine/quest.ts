import { download } from '../atlas.ts';
import { makeCompact } from '../../scripts/transform.mjs';
import type { EnemyDef, NP, NpcSupport, QuestData, QuestRef, Servant, Skill, War } from './types.ts';

export interface Candidate { war: War; quest: QuestRef; phase: number; label: string; battleNo: number }

// "n부 m장" 표기 → war id
const PART_CHAPTER: Record<string, number> = {
  '1-0': 100, '1-1': 101, '1-2': 102, '1-3': 103, '1-4': 104, '1-5': 105, '1-6': 106, '1-7': 107, '1-8': 108,
  '1.5-1': 201, '1.5-2': 202, '1.5-3': 203, '1.5-4': 204,
  '2-0': 300, '2-1': 301, '2-2': 302, '2-3': 303, '2-4': 304, '2-5': 305, '2-5.5': 307, '2-6': 308,
  '2-6.5': 310, '2-7': 311,
  '3-1': 402, '3-2': 403, '3-3': 404,
};
const ALIASES: [RegExp, number][] = [
  [/올림포스|5장\s*후편/, 306], [/아틀란티스|5장\s*전편/, 305], [/헤이안쿄/, 307], [/퉁구스카/, 309],
  [/트라움/, 310], [/오딜\s*콜/, 401], [/페이퍼\s*문/, 402], [/이드/, 403], [/아키타입/, 404],
  [/강화\s*퀘|강퀘/, 1001], [/막간|인연\s*퀘|(?<!메인\s*)인터루드|영기\s*해방/, 1003],
  // 메인 인터루드(상설이 된 이벤트 스토리)
  [/명계/, 8354], [/세라프|seraph|ccc/i, 9088], [/퉁구스카/, 9135], [/오오쿠/, 9136],
  [/허수|이매지너리/, 9145], [/두바이/, 9189],
];

const MAIN_INTERLUDE = /메인\s*인터루드/;
const isMainInterlude = (w: War) => w.longName.startsWith('메인 인터루드 ');

const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();
const PUNCT = /[-–—~·・,<>《》〈〉()[\]]/g;

function battles(war: War, quests: QuestRef[]): Candidate[] {
  const out: Candidate[] = [];
  const perSection = new Map<string, number>();
  const now = Date.now() / 1000;
  for (const q of quests) {
    // 기간 한정 퀘스트는 끝난 것을 빼고, 요일 퀘스트는 지금 열려 있는 것만 보여 준다.
    // 이벤트 퀘스트는 데이터에 먼저 들어와 있으면 열리기 전이라도 보여 준다.
    if (q.open && (now >= q.open[1] || (now < q.open[0] && war.id < 8000))) continue;
    const early = !!q.open && now < q.open[0];
    // 절 번호가 없는 메인 퀘스트(메인 인터루드의 번외 퀘스트 등)는 퀘스트마다 따로 센다
    const key = q.type === 'main' && q.sub ? `${q.chapter}-${q.sub}` : `q${q.id}`;
    for (const phase of q.phases) {
      if (q.noBattle.includes(phase)) continue;
      const n = (perSection.get(key) ?? 0) + 1;
      perSection.set(key, n);
      const sec = q.type === 'main' ? (q.subStr || (q.sub ? `제${q.sub}절` : '')) : q.type === 'free' ? '프리' : '';
      const title = q.name || q.spot;
      out.push({
        war, quest: q, phase, battleNo: n,
        label: `${early ? '오픈 전 ' : ''}${war.longName} · ${sec ? sec + ' ' : ''}${title}${q.phases.length > 1 ? ` · ${n}번째 배틀` : ''}`,
      });
    }
  }
  return out;
}

export interface Resolved { candidates: Candidate[]; note: string }

/** "2부 6장 4절 2번째 배틀" 같은 문장을 퀘스트 후보 목록으로 바꾼다. */
export function resolveQuest(query: string, wars: War[]): Resolved {
  const q = query.trim();
  if (!q) return { candidates: [], note: '' };
  let warIds: number[] = [];
  const part = q.match(/(1\.5|\d)\s*부/);
  const chap = q.match(/(\d+(?:\.\d+)?)\s*장/);
  const partKey = part ? part[1] : /주장/.test(q) ? '3' : null;
  for (const [re, id] of ALIASES) if (re.test(q)) warIds.push(id);
  // "오픈 전", "다음 이벤트": 한국 서버에 아직 열리지 않은 다음 이벤트
  if (/오픈\s*전|다음\s*이벤트|미개방/.test(q)) warIds.push(...wars.filter((w) => w.soon !== undefined).map((w) => w.id));
  if (!warIds.length && partKey) {
    const ch = /서장/.test(q) ? '0' : /종장/.test(q) ? '8' : chap?.[1];
    if (ch !== undefined) {
      const id = PART_CHAPTER[`${partKey}-${ch}`];
      if (id) warIds = partKey === '2' && ch === '5' ? [305, 306] : [id];
    }
  }
  const nq = norm(q);
  // "메인 인터루드": 뒤에 붙은 말이 제목에 맞는 것만, 없으면 메인 인터루드 전부
  if (!warIds.length && MAIN_INTERLUDE.test(q)) {
    const mi = wars.filter(isMainInterlude), rest = norm(q.replace(MAIN_INTERLUDE, ''));
    const named = rest ? mi.filter((w) => longNameHit(w, rest)) : [];
    warIds = (named.length ? named : mi).map((w) => w.id);
  }
  if (!warIds.length) {
    warIds = wars.filter((w) => longNameHit(w, nq)).map((w) => w.id);
  }
  const scope = warIds.length ? wars.filter((w) => warIds.includes(w.id)) : wars;
  const section = q.match(/(\d+)\s*[절막]/);
  const battle = q.match(/(\d+)\s*번째|(\d+)\s*(?:배틀|전투)|(?:배틀|전투)\s*(\d+)/);
  const battleNo = battle ? Number(battle[1] ?? battle[2] ?? battle[3]) : 0;
  const wantFree = /프리/.test(q);

  let cands: Candidate[] = [];
  for (const w of scope) {
    let qs = w.quests;
    if (section) qs = qs.filter((x) => x.type === 'main' && x.sub === Number(section[1]));
    else if (wantFree) qs = qs.filter((x) => x.type === 'free');
    cands.push(...battles(w, qs));
  }
  if (section && battleNo) cands = cands.filter((c) => c.battleNo === battleNo);

  // 장·절로 좁히지 못했으면 퀘스트명·지명으로 검색
  if (!section) {
    // 문장부호는 검색어와 퀘스트명 양쪽에서 지운다("칼데아 게이트-종화 수집 극급" ↔ "종화 수집<살・창 편>《극급》")
    const plain = (s: string) => norm(s.replace(PUNCT, ''));
    const words = q.replace(PUNCT, ' ').split(/\s+/).map(norm)
      .filter((w) => w && !/^(\d+(\.\d+)?부|\d+(\.\d+)?장|프리|퀘스트|배틀|전투|\d+번째|칼데아|게이트|요일|강화|강퀘|막간의?|이야기|인연퀘(스트)?|인연|메인|인터루드|오픈|전|다음|이벤트|미개방)$/.test(w));
    const stripped = words.filter((w) => !scope.some((s) => warIds.includes(s.id) && longNameHit(s, w)));
    if (stripped.length) {
      const hit = cands.filter((c) => stripped.every((w) => plain(c.quest.name + c.quest.spot).includes(w)));
      // 강화 퀘스트·막간의 이야기는 수백 개라, 이름이 안 맞으면 전부 보여 주지 않고 없다고 답한다
      if (hit.length || !warIds.length || warIds.every((id) => id === 1001 || id === 1003)) cands = hit;
    } else if (!warIds.length) cands = [];
    if (battleNo) cands = cands.filter((c) => c.battleNo === battleNo);
  }
  const note = !cands.length ? '일치하는 퀘스트가 없습니다. "2부 6장 4절 2번째 배틀" 또는 퀘스트명·지명으로 검색해 보세요.'
    : cands.length > 1 ? `후보 ${cands.length}개 — 하나를 선택하세요.` : '';
  return { candidates: cands.slice(0, 200), note };
}

function longNameHit(w: War, nq: string): boolean {
  const parts = w.longName.split(/[\s/・]+/).map(norm).filter((p) => p.length >= 2 && !/^lostbelt|^no\.\d|^제\d특이점$|^퀘스트$|^메인$|^인터루드$/.test(p));
  return parts.some((p) => nq.includes(p) || (nq.length >= 2 && p.includes(nq)));
}

/** 나무위키 검색어: "Lostbelt No.6", "제1특이점" 같은 머리말과 가운뎃점을 빼야 검색 결과가 나온다. */
export function namuQuery(longName: string): string {
  const words = longName.replace(/・/g, ' ').split(/\s+/)
    .filter((w) => !/^(Lostbelt|No\.\d+|제\d특이점|특이점F|종국특이점|아종특이점.?|아종평행세계|주장.)$/.test(w));
  return words.length >= 2 ? words.join(' ') : longName;
}

// 적 패시브 중 시뮬레이터가 읽는 것: 방어력 증감, 보구 대미지 내성 증감, 고정 대미지 컷·추가, 회피·무적
const ENEMY_PASSIVE = new Set(['upDefence', 'downDefence', 'downDefenceNpdamage', 'upDefenceNpdamage', 'subSelfdamage', 'addSelfdamage', 'avoidance', 'invincible', 'upSpecialdefence', 'downSpecialdefence', 'upDefencecommandall', 'downDefencecommandall']);

const CLS_KO: Record<string, string> = {
  saber: '세이버', archer: '아처', lancer: '랜서', rider: '라이더', caster: '캐스터', assassin: '어새신', berserker: '버서커',
  shielder: '실더', ruler: '룰러', avenger: '어벤저', alterEgo: '얼터에고', moonCancer: '문캔서', foreigner: '포리너', pretender: '프리텐더',
};
const clsKo = (c: string) => CLS_KO[c] ?? c;

const API = 'https://api.atlasacademy.io';

const compact = makeCompact();
const sameSkill = (a: Skill, b: Skill | undefined) => !!b && JSON.stringify([a.cd, a.fn, a.init, a.needNp]) === JSON.stringify([b.cd, b.fn, b.init, b.needNp]);
const sameNp = (a: NP, b: NP | null | undefined) => !!b && JSON.stringify({ ...a, name: '' }) === JSON.stringify({ ...b, name: '' });

/**
 * 지정 서포트(NPC) 한 기를 시뮬레이터용으로 옮긴다.
 * NPC는 레벨·ATK·스킬 레벨·보구 레벨이 정해져 있고, 강화 전 스킬을 쓰거나 스킬이 덜 열려 있는 경우가 많다.
 * 그래서 도감 데이터가 아니라 퀘스트에 실린 스킬·보구를 변환해 쓴다(지금 도감의 것과 같으면 한국어 이름이 있는 도감 것을 쓴다).
 */
function toNpc(s: any, names: Record<string, string>, servants: Servant[] | undefined, front: boolean): NpcSupport {
  const base = servants?.find((x) => x.id === s.svt.id);
  const jp: NonNullable<NpcSupport['jp']> = { skills: [] };
  const skills: Skill[] = [], skillLvs: number[] = [];
  for (const n of [1, 2, 3]) {
    const raw = s.skills?.[`skill${n}`];
    if (!raw || !s.skills[`skillId${n}`]) continue;
    const k = compact.compactSkill(raw, 10) as Skill;
    const known = base?.skills.find((b) => sameSkill(k, b));
    if (!known) jp.skills.push([skills.length, raw.id]);
    skills.push(known ?? k);
    skillLvs.push(s.skills[`skillLv${n}`] || 1);
  }
  let np: NP | null = null;
  const td = s.noblePhantasm?.noblePhantasm;
  if (td && s.noblePhantasm.noblePhantasmId) {
    const k = compact.compactNp(td) as NP;
    if (sameNp(k, base?.np)) np = base!.np; else { np = k; jp.np = td.id; }
  }
  const name = names[s.svt.id] || base?.name || s.svt.name;
  const svt: Servant = {
    id: s.svt.id, no: s.svt.collectionNo, name, cls: s.svt.className, rarity: s.svt.rarity, cost: base?.cost ?? 0, attr: s.svt.attribute,
    traits: base?.traits ?? (s.svt.traits || []).map((t: any) => t.id), atk: base?.atk ?? { 1: s.atk, max: s.atk, 100: s.atk, 120: s.atk },
    skills, np, passive: base?.passive ?? [], face: base?.face ?? s.svt.face ?? '',
  };
  return { svt, lv: s.lv, atk: s.atk, npLv: s.noblePhantasm?.noblePhantasmLv || 1, skillLvs, front: front || undefined, jp: jp.skills.length || jp.np ? jp : undefined };
}

/** 지정 서포트의 스킬·보구 이름 중 일본어로 남은 것을 한국 서버 이름으로 바꾼다(받지 못하면 그대로 둔다). */
export async function localizeNpc(q: QuestData): Promise<QuestData> {
  const nameOf = async (path: string): Promise<string | undefined> => {
    try { const r = await fetch(`${API}/nice/KR/${path}`); return r.ok ? (await r.json()).name : undefined; } catch { return undefined; }
  };
  const one = async (x: NpcSupport): Promise<NpcSupport> => {
    const jp = x.jp;
    if (!jp) return x;
    const svt = { ...x.svt, skills: x.svt.skills.slice() };
    await Promise.all([
      ...jp.skills.map(async ([i, id]) => { const n = await nameOf(`skill/${id}`); if (n) svt.skills[i] = { ...svt.skills[i], name: n }; }),
      (async () => { if (jp.np && svt.np) { const n = await nameOf(`NP/${jp.np}`); if (n) svt.np = { ...svt.np, name: n }; } })(),
    ]);
    return { ...x, svt, jp: undefined };
  };
  if (!q.npc?.jp && !q.guests?.some((g) => g.jp)) return q;
  return { ...q, npc: q.npc && await one(q.npc), guests: q.guests && await Promise.all(q.guests.map(one)) };
}

/** 퀘스트가 쓰는 AI 스크립트: 필드 AI(웨이브에 걸린 기믹)와 적 개별 AI. AI id → Atlas Academy의 /nice/JP/ai 응답 */
export interface QuestAis { field: Record<number, any>; svt: Record<number, any> }

/** 퀘스트의 웨이브·적이 쓰는 AI를 받는다. 기믹 스킬 이름은 한국 서버 것으로 바꾼다. 받지 못한 것은 빠진다. */
export async function fetchAis(raw: any): Promise<QuestAis> {
  const stages: any[] = raw.stages || [];
  const fieldIds = [...new Set<number>(stages.flatMap((st) => (st.fieldAis || []).map((a: any) => a.id)))];
  const svtIds = [...new Set<number>(stages.flatMap((st) => (st.enemies || []).filter((e: any) => e.deck === 'enemy' || e.deck === 'shift').map((e: any) => e.ai?.aiId)))].filter(Boolean);
  const out: QuestAis = { field: {}, svt: {} };
  const get = async (url: string) => { try { const r = await fetch(url); return r.ok ? await r.json() : undefined; } catch { return undefined; } };
  await Promise.all([
    ...fieldIds.map(async (id) => { const d = await get(`${API}/nice/JP/ai/field/${id}`); if (d) out.field[id] = d; }),
    ...svtIds.map(async (id) => { const d = await get(`${API}/nice/JP/ai/svt/${id}`); if (d) out.svt[id] = d; }),
  ]);
  const skills = new Map<number, any[]>();
  for (const d of Object.values(out.field)) for (const a of d.mainAis || []) {
    const sk = a.aiAct?.skill;
    if (sk?.name) skills.set(sk.id, [...(skills.get(sk.id) || []), sk]);
  }
  await Promise.all([...skills].map(async ([id, list]) => { const kr = await get(`${API}/nice/KR/skill/${id}`); if (kr?.name) for (const sk of list) sk.name = kr.name; }));
  return out;
}

const AI_TIMING: Record<string, string> = { waveStart: '웨이브 시작 시', turnStart: '턴 시작 시', turnEnemyStart: '적 행동 시작 시', turnEnemyEnd: '적 행동 종료 시', turnPlayerEnd: '아군 행동 종료 시' };
// 턴 수만으로 참·거짓이 정해지는 조건(Higher는 "이상")
const AI_TURN_COND = new Set(['turn', 'turnHigher', 'fieldturn', 'fieldturnHigher', 'charactorTurn', 'charactorTurnHigher']);
// 발동 시점: 그 턴의 아군 행동 전 / 후. 여기에 없는 시점(사망 시, 차지 MAX 시 등)은 언제 일어날지 알 수 없다.
const AI_BEFORE = new Set(['waveStart', 'turnStart', 'turnPlayerStart', 'reactionTurnstart', 'reactionWavestart']);
const AI_AFTER = new Set(['turnPlayerEnd', 'turnEnemyStart', 'turnEnemyEnd', 'anytime', 'afterTurnPlayerEnd', 'reactionEnemyturnStart', 'reactionEnemyTurnStartPriority', 'reactionEnemyturnEnd']);
const AI_END = new Set(['battleEnd', 'battleEndNotRelatedSurvivalStatus', 'allBattleEnd']);

interface AiScan {
  /** 전투가 반드시 끝나는 시점: 아군이 행동할 수 있는 턴 수(0 = 시작하자마자). 조건이 턴 수뿐일 때만 들어 있다. */
  end?: number;
  /** 적이 스스로 쓰러지는 시점(같은 뜻의 턴 수). 전투가 아니라 그 적만 사라진다. */
  kill?: number;
  /** 대상이 적 한 마리뿐인 kill */
  killOne?: boolean;
  /** 이 턴 수 안에 끝내지 못하면 패배 */
  lose?: number;
  /** 턴 수가 아닌 조건(HP, 특성, 사망 등)으로 전투가 끝나거나 패배하는 경우가 있다 */
  maybe?: boolean;
  /** 그 밖에 이름이 붙은 기믹 */
  others: string[];
}

/**
 * AI 스크립트 하나를 읽어 "턴 수만으로 정해지는" 전투 종료를 찾는다.
 * AI는 여러 묶음으로 되어 있고 changeThinking으로 다른 묶음으로 넘어간다. 조건 없이, 또는 턴 조건만으로 넘어가는 길만 따라간다.
 */
function scanAi(d: any, kind: 'field' | 'svt'): AiScan {
  const res: AiScan = { others: [] };
  if (!d) return res;
  const groups = new Map<number, any[]>();
  for (const a of [...(d.mainAis || []), ...(d.relatedAis || [])]) groups.set(a.id, [...(groups.get(a.id) || []), a]);
  const mainId = d.mainAis?.[0]?.id;
  const isEnd = (a: any) => AI_END.has(a.aiAct?.type);
  const killFn = (a: any) => (a.aiAct?.skill?.functions || []).find((f: any) => /instantDeath/i.test(f.funcType)
    && (kind === 'field' ? String(f.funcTargetType).startsWith('enemy') : f.funcTargetType === 'self'));
  const seen = new Map<number, number>();
  const queue: [number, number][] = mainId === undefined ? [] : [[mainId, 1]];
  const min = (a: number | undefined, b: number) => (a === undefined ? b : Math.min(a, b));
  while (queue.length) {
    const [id, t0] = queue.shift()!;
    if ((seen.get(id) ?? Infinity) <= t0) continue;
    seen.set(id, t0);
    for (const a of groups.get(id) || []) {
      const type = a.aiAct?.type;
      const when: string = kind === 'field' ? a.timingDescription : a.actNum;
      const exact = a.cond === 'turn' || a.cond === 'fieldturn' || a.cond === 'charactorTurn';
      const n: number | undefined = a.cond === 'none' ? t0
        : AI_TURN_COND.has(a.cond) && !a.condNegative && a.vals?.[0] >= (exact ? t0 : 0) ? Math.max(t0, a.vals[0]) : undefined;
      const turns = n === undefined ? undefined : AI_BEFORE.has(when) ? n - 1 : AI_AFTER.has(when) ? n : undefined;
      if (type === 'changeThinking') { if (n !== undefined && a.avals?.[0]) queue.push([a.avals[0], n]); continue; }
      const kill = killFn(a);
      if (isEnd(a)) { if (turns !== undefined) res.end = min(res.end, turns); else res.maybe = true; continue; }
      if (type === 'loseEnd') { if (turns !== undefined) res.lose = min(res.lose, turns); else res.maybe = true; continue; }
      if (kill) {
        if (turns !== undefined) { res.kill = min(res.kill, turns); res.killOne = kill.funcTargetType === 'enemy'; } else res.maybe = true;
        continue;
      }
      const sk = a.aiAct?.skill;
      if (kind === 'field' && id === mainId && sk?.name) {
        const turn = a.cond === 'turn' && !a.condNegative ? `${a.vals?.[0]}턴째` : '';
        res.others.push(`${[turn, AI_TIMING[when] ?? ''].filter(Boolean).join(' ')} '${sk.name}'`.trim());
      }
    }
  }
  // 조건이 맞아야 넘어가는 묶음에 든 전투 종료
  for (const [id, list] of groups) if (!seen.has(id) && list.some((a) => isEnd(a) || a.aiAct?.type === 'loseEnd' || killFn(a))) res.maybe = true;
  res.others = [...new Set(res.others)];
  return res;
}

/** 적의 패시브에 든 근성: 횟수(-1 = 무제한). 없으면 undefined */
function gutsOf(e: any): number | undefined {
  for (const p of [...(e.classPassive?.classPassive || []), ...(e.classPassive?.addPassive || [])]) {
    for (const fn of p.functions || []) {
      if (!(fn.buffs || []).some((b: any) => b.type === 'guts' || b.type === 'gutsRatio')) continue;
      return fn.svals?.[0]?.Count ?? -1;
    }
  }
  return undefined;
}

/** Atlas Academy 응답(일본 서버 전투 데이터)을 시뮬레이터 입력으로 변환한다. ais는 fetchAis로 받은 AI 스크립트(없으면 기믹을 읽지 않는다). */
export function toQuestData(raw: any, names: Record<string, string>, title?: string, servants?: Servant[], ais?: QuestAis): QuestData {
  const warnings: string[] = [];
  // ---- 편성 제한: 지정 서포트(NPC), 서포트 자리 고정, 편성 금지 서번트
  const restr: { type: string; rangeType: string; targetVals: number[] }[] = (raw.restrictions || []).map((r: any) => r.restriction);
  const sups: any[] = raw.supportServants || [];
  // 스타팅 멤버 강제: 내 서번트나 NPC 중 하나로 전열에 세워야 하는 서번트 / 내 서번트로 전열에 세워야 하는 서번트
  const need = restr.filter((r) => r.type === 'mySvtOrNpc').flatMap((r) => r.targetVals);
  const needMain = restr.filter((r) => r.type === 'fixedMySvtIndividualityPositionMain').flatMap((r) => r.targetVals);
  const nameOf = (id: number) => names[id] || servants?.find((x) => x.id === id)?.name || `#${id}`;
  let npc: NpcSupport | undefined;
  let npcId: number | undefined;
  if (raw.isNpcOnly && sups.length) {
    const fix = restr.find((r) => r.type === 'fixedSupportPosition');
    // 후보가 여럿이면 반드시 편성해야 하는 서번트의 NPC를 고른다(내 서번트를 따로 넣지 않아도 된다)
    const sup = sups.find((s) => need.includes(s.svt?.id)) ?? sups[0];
    npcId = sup.svt?.id;
    // 전열 고정: 서포트 자리가 전열로 묶여 있거나, 이 NPC가 스타팅 멤버로 지정된 서번트일 때
    const front = (!!fix && fix.targetVals.length > 0 && fix.targetVals.every((p) => p <= 3)) || need.includes(npcId as number);
    npc = toNpc(sup, names, servants, front);
    warnings.push(`지정 서포트 전투입니다: 프렌드 대신 ${npc.svt.name}(Lv.${npc.lv}, 보구 Lv.${npc.npLv}, 예장 없음)을(를) 데려가야 합니다. 프렌드 관련 설정은 적용되지 않습니다.`);
    if (front) warnings.push('지정 서포트는 전열에 고정됩니다. 전투 중 오더 체인지로는 후열과 바꿀 수 있습니다("오더 체인지 사용"을 켜면 그 편성도 찾습니다).');
    if (sups.length > 1) warnings.push(`지정 서포트 후보가 ${sups.length}기입니다. ${npc.svt.name}을(를) 고른 것으로 계산합니다.`);
  }
  const must = [...new Set([...needMain, ...need.filter((id) => id !== npcId)])];
  if (must.length) warnings.push(`이 전투에는 ${must.map(nameOf).join(', ')}을(를) 전열(스타팅 멤버)에 세워야 해서, 내 서번트로 전열에 세운 편성만 찾습니다.`);
  const viaNpc = need.filter((id) => id !== npcId && sups.some((s) => s.svt?.id === id));
  if (viaNpc.length) warnings.push(`내 서번트 대신 서포트 목록의 NPC ${viaNpc.map(nameOf).join(', ')}을(를) 전열에 세워도 조건이 채워지지만, 그 경우는 계산하지 않습니다.`);
  const ban = [...new Set(restr.filter((r) => r.type === 'individuality' && r.rangeType === 'notEqual').flatMap((r) => r.targetVals))];
  if (ban.length) {
    const who = ban.map(nameOf).join(', ');
    warnings.push(`이 전투에는 ${who}을(를) 내 파티에 넣을 수 없습니다.`);
  }
  const flags: string[] = raw.flags || [];
  // ---- 고정 출전 NPC(게스트): 전용 편성에서 자리가 정해진 NPC. 내 서번트 자리를 차지하고, 프렌드(서포트)는 따로 고른다.
  const guests: NpcSupport[] = [];
  const guestSups = !raw.isNpcOnly && flags.includes('userEventDeck') ? sups.filter((s) => s.script?.eventDeckIndex) : [];
  const movable = flags.includes('supportSvtEditablePosition');
  guestSups.forEach((s, i) => {
    const g = toNpc(s, names, servants, !movable && s.script.eventDeckIndex <= 3);
    guests.push({ ...g, svt: { ...g.svt, no: -(i + 1), cost: 0 } });
  });
  // 출전 인원 제한: 내 서번트 상한이 정확히 (5 - 게스트 수)이고 프렌드 1기까지 6기가 되면 계산에 반영된 것이다.
  // 그렇지 않으면(예: 게스트 2기 + 내 서번트 4기) 내 서번트를 5 - 게스트 수까지만 넣어 계산하고 경고를 남긴다.
  const limitOf = (type: string) => { const v = restr.filter((r) => r.type === type && r.rangeType === 'below').map((r) => r.targetVals[0]); return v.length ? Math.min(...v) : undefined; };
  const ownMax = limitOf('mySvtNum'), partyMax = limitOf('svtNum');
  const limitsOk = guests.length > 0 && restr.filter((r) => r.type === 'svtNum' || r.type === 'mySvtNum').every((r) => r.rangeType === 'below')
    && (ownMax === undefined || ownMax === 5 - guests.length) && (partyMax === undefined || partyMax >= 6);
  if (guests.length) {
    warnings.push(`고정 출전 NPC가 있는 전투입니다: ${guests.map((g) => `${g.svt.name}(Lv.${g.lv}, 보구 Lv.${g.npLv})`).join(', ')}이(가) 내 서번트 자리를 차지하고 반드시 함께 나갑니다. 내 서번트는 ${5 - guests.length}기까지, 프렌드는 따로 고릅니다. 고정 출전 NPC는 인연을 받지 않고 인연 예장도 낄 수 없습니다.`);
    if (guests.some((g) => g.front)) warnings.push(`${guests.filter((g) => g.front).map((g) => g.svt.name).join(', ')}은(는) 전열에 고정됩니다.`);
    const others = sups.filter((s) => !s.script?.eventDeckIndex).map((s) => names[s.svt.id] || servants?.find((x) => x.id === s.svt.id)?.name || s.svt.name);
    if (others.length) warnings.push(`서포트로 프렌드 대신 NPC ${[...new Set(others)].join(', ')}을(를) 고를 수도 있지만, 그 경우는 계산하지 않습니다(프렌드를 빌리는 것으로 계산).`);
  }
  const odd = [
    flags.some((f) => f === 'supportOnlyBattle' || f === 'supportOnlyForceBattle') && '서포트만 출전',
    flags.includes('userEventDeck') && !guests.length && '전용 편성',
    restr.some((r) => r.type === 'svtNum' || r.type === 'mySvtNum') && !limitsOk && '출전 인원 제한',
    flags.includes('disableMasterSkill') && '마스터 스킬 사용 불가',
  ].filter(Boolean);
  if (odd.length) warnings.push(`이 전투에는 계산에 반영하지 못한 편성 제한이 있습니다: ${odd.join(', ')}. 결과가 실제와 다를 수 있습니다.`);

  const waves: EnemyDef[][] = [];
  const waveCalls: EnemyDef[][] = [];
  const waveSize: number[] = [];
  const waveNoEntry: number[][] = [];
  const survive: NonNullable<QuestData['survive']> = [];
  for (const st of raw.stages || []) {
    const cutNote: string[] = [];
    const byNpc = new Map<number, any>();
    for (const e of st.enemies) byNpc.set(e.npcId, e);
    const toDef = (e: any): EnemyDef => {
      const bars = [e.hp];
      // 브레이크하면 다음 게이지의 적으로 교체된다: 클래스·속성·특성·패시브가 달라질 수 있다
      const forms: any[] = [];
      for (const id of e.enemyScript?.shift || []) {
        const n = byNpc.get(id);
        if (!n) continue;
        // 다음 게이지의 AI가 조건 없이 전투를 끝내면, 앞 게이지를 깎는 순간(브레이크) 전투가 끝난다
        if ((scanAi(ais?.svt[n.ai?.aiId], 'svt').end ?? 9) <= 1) { cutNote.push(`${names[e.svt.id] || e.name}의 게이지를 ${bars.length}줄 깎으면 전투가 끝나는 기믹이 있어 남은 게이지는 깎지 않아도 됩니다(같은 웨이브의 다른 적과 뒤 웨이브도 쓰러뜨릴 필요가 없지만, 계산은 쓰러뜨리는 것으로 합니다)`); break; }
        bars.push(n.hp);
        forms.push(n);
      }
      const def = formDef(e, bars);
      const key = (d: EnemyDef) => JSON.stringify([d.name, d.cls, d.attr, d.traits, d.tdRate, d.deathRate, d.rarity, d.passive, d.rel]);
      const rest = forms.map((n, i) => formDef(n, bars.slice(i + 1)));
      if (rest.some((d) => key(d) !== key(def))) {
        let cur = def;
        for (const d of rest) { cur.next = d; cur = d; }
      }
      return def;
    };
    /** 게이지 하나의 적(브레이크 전후의 한 모습)을 옮긴다 */
    const formDef = (e: any, bars: number[]): EnemyDef => {
      // 적의 패시브: 특성 부여는 특성 목록에 합치고, 받는 대미지에 영향을 주는 버프는 따로 옮긴다
      const traits: number[] = (e.traits || []).map((t: any) => t.id);
      const passive: NonNullable<EnemyDef['passive']> = [];
      const rel: NonNullable<EnemyDef['rel']> = {};
      const idsOf = (l: any[] | undefined) => (l || []).map((t: any) => t.id);
      for (const p of [...(e.classPassive?.classPassive || []), ...(e.classPassive?.addPassive || [])]) {
        for (const fn of p.functions || []) {
          if ((fn.funcType !== 'addState' && fn.funcType !== 'addStateShort') || fn.funcTargetType !== 'self') continue;
          const sv = fn.svals?.[0] ?? {};
          if ((sv.Rate ?? 1000) < 1000) continue;
          for (const b of fn.buffs || []) {
            if (b.type === 'addIndividuality') { if (sv.Value) traits.push(sv.Value); continue; }
            // 클래스 상성 덮어쓰기: 이 적이 맞을 때의 것(defSide)만 옮긴다. 공격 쪽 클래스 → 이 적의 클래스에 대한 배율
            if (b.type === 'overwriteClassRelation') {
              for (const [atk, row] of Object.entries<any>(b.script?.relationId?.defSide || {})) {
                const cell = row?.[e.svt.className];
                if (cell?.damageRate !== undefined) rel[atk] = [cell.damageRate, cell.type === 'overwriteForce' ? 'f' : 'm'];
              }
              continue;
            }
            if (!ENEMY_PASSIVE.has(b.type)) continue;
            passive.push({ t: b.type, val: sv.Value ?? 0, turn: sv.Turn ?? -1, count: sv.Count ?? -1, cs: idsOf(b.ckSelfIndv), co: idsOf(b.ckOpIndv) });
          }
        }
      }
      return {
        name: names[e.svt.id] || e.name, cls: e.svt.className, attr: e.svt.attribute,
        traits, bars, tdRate: e.serverMod?.tdRate ?? 1000, starRate: e.serverMod?.starRate, deckId: e.deckId, deathRate: e.deathRate,
        rarity: e.svt.rarity, passive: passive.length ? passive : undefined,
        ...(Object.keys(rel).length ? { rel } : {}),
      };
    };
    // 증원(call 덱): 적 AI가 필드에 빈자리가 있을 때 불러낸다. 소환 목록은 적 개별(enemyScript.call) 또는 웨이브 공통(stage.call).
    const callDefs = (ids: number[] | undefined): EnemyDef[] =>
      (ids || []).map((id) => byNpc.get(id)).filter((e: any) => e && e.deck === 'call').map(toDef);
    const wave: EnemyDef[] = [];
    for (const e of st.enemies) {
      if (e.deck !== 'enemy') continue;
      const def = toDef(e);
      const call = callDefs(e.enemyScript?.call);
      if (call.length) for (let d: EnemyDef | undefined = def; d; d = d.next) d.call = call;
      wave.push(def);
    }
    const stageCall = callDefs(st.call);
    // ---- 기믹: AI 스크립트(전투 종료·필드 기믹)와 근성
    const hasCall = stageCall.length > 0 || wave.some((e) => e.call);
    const fieldScans = (st.fieldAis || []).map((r: any) => scanAi(ais?.field[r.id], 'field'));
    const front = st.enemies.filter((e: any) => e.deck === 'enemy');
    const svtScans: AiScan[] = front.map((e: any) => scanAi(ais?.svt[e.ai?.aiId], 'svt'));
    const least = (l: (number | undefined)[]) => { const v = l.filter((x): x is number => x !== undefined); return v.length ? Math.min(...v) : undefined; };
    // 적 개별 AI의 종료는 그 적이 살아 있어야 일어나므로, 웨이브의 적 전원이 가지고 있을 때만 확정으로 본다
    const all = (pick: (s: AiScan) => number | undefined) => (svtScans.length && svtScans.every((s) => pick(s) !== undefined) && !hasCall ? Math.max(...svtScans.map((s) => pick(s)!)) : undefined);
    const endTurn = least([...fieldScans.map((s: AiScan) => s.end), all((s) => s.end)]);
    const killTurn = least([...fieldScans.map((s: AiScan) => (s.killOne && (hasCall || wave.length !== 1) ? undefined : s.kill)), all((s) => s.kill)]);
    const loseTurn = least([...fieldScans, ...svtScans].map((s: AiScan) => s.lose));
    const others = [...new Set<string>(fieldScans.flatMap((s: AiScan) => s.others))];
    const guts = front.filter((e: any) => gutsOf(e) !== undefined)
      .map((e: any) => `${names[e.svt.id] || e.name}(${gutsOf(e)! < 0 ? '횟수 제한 없음' : gutsOf(e) + '회'})`);
    if (others.length) warnings.push(`${st.wave}웨이브에는 계산에 반영하지 못한 필드 기믹이 있습니다: ${others.join(', ')}. 아군이 받는 피해나 상태가 달라질 수 있습니다.`);
    if (loseTurn !== undefined) warnings.push(`${st.wave}웨이브는 ${loseTurn}턴 안에 끝내지 못하면 패배합니다. 턴 제한을 그 이하로 두세요.`);
    if ([...fieldScans, ...svtScans].some((s: AiScan) => s.maybe) || cutNote.length) {
      warnings.push(`${st.wave}웨이브에는 ${[...cutNote, [...fieldScans, ...svtScans].some((s: AiScan) => s.maybe) ? '턴 수가 아닌 조건(적의 HP, 특정 상태, 아군의 퇴장 등)에 따라 전투가 중간에 끝나는 기믹이 있어 실제 진행이 계산과 다를 수 있습니다' : ''].filter(Boolean).join(' 또한 ')}.`);
    }
    const wait = least([endTurn, killTurn]);
    if (wait !== undefined && wave.length) {
      const whole = endTurn !== undefined && endTurn <= wait;
      const rest = whole ? (raw.stages || []).filter((x: any) => x.wave > st.wave).length : 0;
      survive.push({ wave: st.wave, turns: wait, enemies: wave });
      warnings.push(`${st.wave}웨이브는 버티기 전투입니다: ${wait > 0 ? `${wait}턴째${whole ? '까지 버티면 전투가 끝납니다' : ' 적 행동이 끝나면 적이 스스로 쓰러져 웨이브가 끝납니다'}` : '시작하자마자 전투가 끝납니다'}${guts.length ? `(${guts.join(', ')}은(는) 근성이 있어 그 전에 쓰러뜨리기 어렵습니다)` : ''}. 이 웨이브는 클리어 판정에서 빼고 ${wait}턴으로 셉니다. 그 전에 적을 모두 쓰러뜨려도 끝나지만 그 경우는 계산하지 않고, 그동안 아군이 전멸하지 않는지도 계산하지 않습니다.${rest ? ` 전투가 여기서 끝나므로 뒤의 ${rest}개 웨이브는 진행하지 않습니다.` : ''}`);
      if (whole) break;
      continue;
    }
    if (guts.length) warnings.push(`${st.wave}웨이브의 ${guts.join(', ')}은(는) 근성을 가지고 있습니다. 근성은 계산에 반영하지 않아, 실제로는 되살아난 적을 다시 쓰러뜨려야 합니다.`);
    if (stageCall.length || wave.some((e) => e.call)) {
      warnings.push(`${st.wave}웨이브의 적은 빈자리가 생기면 증원을 계속 소환합니다. 소환하는 적까지 같은 턴에 쓰러뜨려야 웨이브가 끝납니다.`);
    }
    if (wave.some((e) => e.bars.length > 1)) warnings.push(`${st.wave}웨이브에 브레이크 게이지를 가진 적이 있습니다.`);
    if (wave.some((e) => e.rel)) warnings.push(`${st.wave}웨이브의 ${wave.filter((e) => e.rel).map((e) => e.name).join(', ')}은(는) 클래스 상성을 바꾸는 패시브를 가지고 있어, 일반 상성표가 아니라 그 패시브의 배율로 계산합니다.`);
    // 브레이크가 아니라 스킬·기믹으로 다른 적과 교체되는 경우(change·skillShift·transform 덱): 언제 바뀌는지 알 수 없다
    const swaps = new Set<string>();
    for (const e of st.enemies) {
      const sc = e.enemyScript || {};
      const ids: number[] = [...(sc.change || []), ...(sc.skillShift || []), ...(sc.missionTargetSkillShift || [])];
      if (e.deck !== 'enemy' && e.deck !== 'shift') continue;
      for (const n of ids.map((id) => byNpc.get(id)).filter(Boolean)) {
        if (n.svt.className !== e.svt.className || n.svt.attribute !== e.svt.attribute) swaps.add(`${names[e.svt.id] || e.name}(${clsKo(e.svt.className)}) → ${names[n.svt.id] || n.name}(${clsKo(n.svt.className)})`);
      }
    }
    const tf = st.enemies.filter((e: any) => e.deck === 'transform').map((e: any) => `${names[e.svt.id] || e.svt.name || e.name}(${clsKo(e.svt.className)})`);
    if (swaps.size || tf.length) {
      warnings.push(`${st.wave}웨이브에는 브레이크가 아닌 기믹(스킬·변신)으로 적이 다른 모습으로 바뀌는 연출이 있습니다${swaps.size ? `: ${[...swaps].join(', ')}` : ''}${tf.length ? `${swaps.size ? ' /' : ':'} 변신 후 ${[...new Set(tf)].join(', ')}` : ''}. 바뀌는 시점을 알 수 없어 처음 모습의 클래스·속성으로 계산하므로 실제 상성이 다를 수 있습니다.`);
    }
    if (st.enemies.some((e: any) => (e.deck === 'enemy' || e.deck === 'shift') && [...(e.classPassive?.classPassive || []), ...(e.classPassive?.addPassive || [])].some((p: any) => (p.functions || []).some((fn: any) => (fn.buffs || []).some((b: any) => b.type === 'overwriteSubattribute'))))) {
      warnings.push(`${st.wave}웨이브에는 전투 중 속성(천·지·인 등)이 바뀌는 적이 있습니다. 어느 속성이 될지 정해져 있지 않아 원래 속성으로 계산합니다.`);
    }
    for (const e of wave) {
      const chain: EnemyDef[] = [];
      for (let d: EnemyDef | undefined = e; d; d = d.next) chain.push(d);
      if (chain.some((d) => d.cls !== e.cls || d.name !== e.name)) {
        warnings.push(`${st.wave}웨이브의 ${e.name}은(는) 브레이크할 때마다 다른 적으로 바뀝니다: ${chain.map((d) => d.name).join(' → ')}. 게이지마다 바뀐 클래스·속성·특성으로 계산합니다.`);
      }
    }
    if (wave.length) {
      const size = st.enemyFieldPosCount || 3;
      waves.push(wave); waveCalls.push(stageCall); waveSize.push(size); waveNoEntry.push(st.NoEntryIds || []);
      // 자리 번호(deckId)가 필드 자리 수보다 큰 적은 대기 중이며, 앞의 적이 쓰러진 다음 턴에 들어온다
      const late = wave.filter((e) => e.deckId > size);
      if (late.length && late.length < wave.length) {
        warnings.push(`${st.wave}웨이브의 ${late.map((e) => e.name).join(', ')}은(는) 처음에는 나오지 않고, 먼저 나온 적이 쓰러진 다음 턴에 등장합니다.`);
      }
    }
  }
  if (!waves.length) warnings.push(survive.length ? '이 전투에는 쓰러뜨려야 하는 적이 없습니다. 어떤 파티든 클리어되는 것으로 보고 인연 포인트만 최대화합니다(전투 계산과 관련된 조건은 쓰이지 않습니다).' : '이 전투는 Atlas Academy에 적 데이터가 없습니다.');
  if (/랜덤|ランダム/.test(`${title ?? ''}${raw.name ?? ''}`)) {
    warnings.push('이 퀘스트는 적 클래스가 판마다 바뀝니다. 아래는 데이터에 기록된 한 가지 구성이라, 실제 판과 상성이 다를 수 있습니다.');
  }
  return {
    id: raw.id, phase: raw.phase, name: title || raw.name, bond: raw.bond ?? 0, ap: raw.consume ?? 0,
    fieldTraits: (raw.individuality || []).map((t: any) => t.id), waves, warnings,
    questTraits: (raw.phaseIndividuality || []).map((t: any) => t.id),
    waveCalls: waveCalls.some((c) => c.length) ? waveCalls : undefined,
    waveSize: waveSize.some((n) => n !== 3) ? waveSize : undefined,
    waveNoEntry: waveNoEntry.some((l) => l.length) ? waveNoEntry : undefined,
    survive: survive.length ? survive : undefined,
    npc, guests: guests.length ? guests : undefined, ban: ban.length ? ban : undefined, must: must.length ? must : undefined,
  };
}

import mirror from './questMirror.ts';

let archive: Promise<Record<string, QuestData>> | undefined;
async function unpackArchive(): Promise<Record<string, QuestData>> {
  const { default: packed } = await import('./questArchive.ts');
  const bytes = Uint8Array.from(atob(packed), c => c.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}

export async function fetchQuest(id: number, phase: number, names: Record<string, string>, title?: string, servants?: Servant[], retry: (message: string) => void = () => {}): Promise<QuestData> {
  const key = id + '_' + phase;
  const bundled = (mirror as unknown as Record<string, QuestData>)[key];
  if (bundled) return { ...structuredClone(bundled), name: title || bundled.name };
  let raw;
  try {
    raw = await download(`nice/JP/quest/${id}/${phase}`, retry);
  } catch (error) {
    const backup = await (archive ??= unpackArchive()).catch(() => { archive = undefined; return undefined; });
    const saved = backup?.[key];
    if (!saved) throw error;
    const q = structuredClone(saved);
    q.name = title || q.name;
    q.warnings.unshift('Atlas 연결 실패로 저장된 적 구성을 사용합니다. 최신 변경 사항과 전투 AI 기믹이 반영되지 않을 수 있습니다.');
    return q;
  }
  return localizeNpc(toQuestData(raw, names, title, servants, await fetchAis(raw)));
}
