// 기본 모드는 보구만 계산한다. 커맨드 탐색 모드는 확정 패의 평타도 처리한다.
// 적의 행동(피격 NP, 디버프, 사망)은 계산하지 않는다.
// 후열: 전열이 퇴장(보구의 즉사 효과)하거나 오더 체인지를 쓰면 후열 선두가 들어온다.
import { APPEND2 } from './importLogin.ts';
import type { AppendTrial, ActorCfg, BuffDef, Card, ClassScore, EnemyDef, Fn, NP, Op, QuestData, Rel, Servant, SimResult, Skill, Sv, TurnLog } from './types.ts';

const CARD_TRAIT: Record<string, number> = { arts: 4001, buster: 4002, quick: 4003, extra: 4004 };
const CARD_DMG: Record<string, number> = { arts: 1, buster: 1.5, quick: 0.8 };
const CARD_NP: Record<string, number> = { arts: 3, buster: 0, quick: 1 };
const isCardTrait = (id: number) => id >= 4001 && id <= 4008;
const NP_CARD_TRAIT = 4007;

interface Buff { t: string; val: number; turn: number; count: number; d: BuffDef; /** 수치가 다른 값에 비례하는 버프의 원래 수치(매턴 증가, 상태 수 비례) */ p?: Sv; /** 클래스 변경(overwriteBattleclass)으로 바뀐 클래스 */ cls?: string; /** 적의 패시브(브레이크로 모습이 바뀌면 새 모습의 것으로 갈린다) */ pv?: boolean; /** 전투 내내 걸려 있고 해제되지 않는 것: p 클래스 스킬(패시브), x 클래스 스코어·이벤트 예장 */ perm?: 'p' | 'x' }
interface Actor {
  cfg: ActorCfg; gauge: number; buffs: Buff[]; cd: number[]; fired: boolean;
  /** 영구수면 등으로 더는 행동할 수 없다 */
  disabled?: boolean;
  /** 어펜드 스킬 5: 남은 횟수와, 이미 쿨타임 감소를 받은 스킬 */
  reload: number; reloaded: boolean[];
  /** 전투 중 쌓인 게이지(에레쉬키갈의 마스터 호감도), 다음 행동 전에 더해질 몫(보구의 오버차지분은 보구 뒤에 반영된다), 필드 특성분을 이미 받았는가 */
  bp?: number; bpPend?: number; bpField?: boolean;
  /** 조건(BuffDef.si)이 지금 맞지 않아 꺼져 있는 버프. 조건이 맞으면 buffs로 돌아온다(syncCond). */
  cond?: Buff[];
  /** 스킬별 사용 횟수(Fn.nth 판정용) */
  uses?: number[];
}
interface Enemy { def: EnemyDef; bars: number[]; buffs: Buff[]; dead: boolean; summoned?: boolean; brokenThisTurn?: boolean; /** 필드 자리 번호(1부터). 대기 중이면 0 */ pos: number }
interface State {
  actors: Actor[]; /** 후열에서 대기 중인 서번트(앞에서부터 들어온다) */ bench: Actor[];
  field: Enemy[]; reserve: Enemy[]; wave: number; quest: QuestData;
  rel: Rel; roll: number; killed: number; broken: number;
  /** 마술예장 스킬을 쓰는 가상의 행동 주체(전투에는 참가하지 않는다) */
  master: Actor | null;
  /** 버프 부여 성공률을 깎는 패시브를 적용하는가(전투 개시 때의 패시브 부여가 끝난 뒤 켠다) */
  auraOn?: boolean;
  /** 적에게 거는 약화가 전부 걸리는가(아니면 전부 실패) */
  debuff?: boolean;
  cardNp: number;
  commandSearch?: boolean;
  hand?: number;
  handLock?: { actor: number; owner: number };
  targetPos?: number;
  /** 전투 중 추가된 필드 특성(보구·스킬의 필드 변경). turn은 남은 턴 */
  fieldAdd: { trait: number; turn: number }[];
  /** 이번 턴에 쓴 스킬 수(마술예장 포함) */
  turnSkills?: number;
  /** 이번 계산에서 쓴 스킬 수(같은 턴에 쿨타임이 풀린 스킬을 다시 쓰는지 판단) */
  used: number;
  /**
   * 지금 가진 스타: 앞 턴의 보구 효과로 확정 획득한 것 + 이번 턴에 스킬로 얻은 것.
   * 보구·스킬의 스타 조건과 커맨드 크리티컬 판정에 쓴다.
   * 커맨드 탐색에서는 히트별 확정분만 더한다. 쓰지 않은 스타는 턴이 끝나면 사라진다.
   */
  stars: number;
  /** 이번 턴의 보구 효과·턴 종료 효과로 얻은 스타: 다음 턴에 쓸 수 있다 */
  starsNext: number;
  /** 적의 턴이 한 번이라도 지났다: 아군 HP가 가득이어야 하는 효과는 그 뒤로 인정하지 않는다(HP를 계산하지 않으므로 불리한 쪽) */
  enemyActed?: boolean;
  /** 기록을 재생하는 중: 디메리트를 막는 스킬을 알아서 끼워 쓰지 않는다(기록에 이미 들어 있다) */
  noAid?: boolean;
  /** 이번 웨이브를 맡고 나면 더 쓸 일이 없는 딜러. 행동 불능이 되는 스킬(꿈의 끝)을 써도 된다. */
  expend: Actor | null;
  /** 웨이브 분담 중 주 딜러가 아닌 딜러의 차례를 준비하고 있는가 */
  expendPhase?: boolean;
  /** 필드 특성을 주는 버프가 한 번이라도 걸렸는가 */
  fieldBuff?: boolean;
  /** 조건부 버프(BuffDef.si)가 한 번이라도 걸렸는가: 그때부터 조건을 수시로 다시 판정한다 */
  hasCond?: boolean;
  /** 스킬이 보구에 영향을 주는지 가리는 데 쓰는 편성·퀘스트 정보(전투 내내 같다) */
  ctx: SkillCtx;
}
interface SkillCtx {
  /** 걸린 상태의 수를 세는 효과(중첩 특공, 상태 특공, 상태 수 비례 충전)가 있다: 어떤 버프든 의미가 있을 수 있다 */
  stateful: boolean;
  /** 서번트나 적의 특성이 전투 중 바뀔 수 있다(특성 부여 스킬): 특성 조건은 따지지 않는다 */
  dynTraits: boolean;
  /** 무적·회피가 나올 수 있다(적 패시브, 오베론 보구) */
  evasive: boolean;
  /** 확률로 걸리는 대미지 관련 버프가 있다: 강화 성공률 UP이 의미가 있다 */
  chancy: boolean;
  /** 이 퀘스트에 나오는 적들의 특성 */
  enemyTraits: Set<number>;
}

export interface SimExtra {
  /** 빠른 탐색의 종료 시각(performance.now 기준). */
  deadline?: number;
  /** 같은 탐색 안에서만 공유하는 커맨드 실패 기록. */
  commandMisses?: { keys: Set<string>; id: (obj: object) => number };
  commandSearch?: boolean;
  /** 마술예장 스킬(없으면 미사용) */
  mc?: Skill[] | null;
  /** 보구를 쓰지 않은 턴에 평타로 얻는다고 가정하는 NP (10000 = 100%) */
  cardNp?: number;
  /** 령주 1획을 쓸 수 있다: 아군 한 명의 NP를 100% 채운다(전투당 1회) */
  commandSpell?: boolean;
  /** 클래스 스코어: 내 서번트용 / 프렌드 서번트용 */
  score?: ClassScore; friendScore?: ClassScore;
  /** false면 보구 계획 탐색(서포터 보구, 한 턴에 보구 여러 개)을 하지 않는다 */
  plan?: boolean;
  /** false면 NP 수급 상한으로 미리 걸러 내지 않는다(검증용) */
  prune?: boolean;
  /** 적에게 거는 약화: true면 확률과 무관하게 전부 걸리고, 아니면 전부 걸리지 않는다(적의 내성·약화 무효를 알 수 없으므로 사용자가 정한다) */
  debuff?: boolean;
}
export type SimMode = 'lazy' | 'eager' | 'relay';
export interface SimOptions extends SimExtra { maxTurns: number; roll: number; mode: SimMode }

const pickLv = (sv: Sv | Sv[], idx: number): Sv => (Array.isArray(sv) ? sv[Math.min(idx, sv.length - 1)] : sv);
/** 레벨(스킬·보구)과 오버차지 단계에 맞는 수치 */
const svAt = (fn: Fn, idx: number, oc = 1): Sv => pickLv(oc > 1 && fn.oc ? fn.oc[Math.min(oc, 5) - 2] : fn.sv, idx);
// 특성은 전투 중 바뀔 수 있다: 특성 부여 버프(addIndividuality), 필드 특성 부여
const withAdded = (base: number[], buffs: Buff[]) => (buffs.some((b) => b.t === 'addIndividuality') ? [...base, ...buffs.filter((b) => b.t === 'addIndividuality').map((b) => b.val)] : base);
const actorTraits = (a: Actor) => withAdded(a.cfg.svt.traits, a.buffs);
const enemyTraits = (e: Enemy) => withAdded(e.def.traits, e.buffs);
function fieldTraits(s: State): number[] {
  // 대부분의 전투는 필드가 바뀌지 않는다: 그때는 목록을 새로 만들지 않는다
  if (!s.fieldAdd.length && !s.fieldBuff) return s.quest.fieldTraits;
  const out = s.quest.fieldTraits.slice();
  for (const f of s.fieldAdd) out.push(f.trait);
  for (const a of s.actors) for (const b of a.buffs) if (b.t === 'fieldIndividuality') out.push(b.val);
  return out;
}
/** 대상이 가진 특성·상태 중 목록에 해당하는 것의 수(중첩 특공, NP 충전량 계산용) */
const countIndiv = (traits: number[], buffs: Buff[], list: number[]) =>
  // 특성 부여(addIndividuality)로 같은 특성이 여러 번 붙었으면 붙은 수만큼 센다(우르즈의 [과거 개찬]: traits에 그 수만큼 들어 있다)
  traits.filter((t) => list.includes(t)).length + buffs.filter((b) => b.d.v?.some((x) => list.includes(x))).length;
const hasAny = (list: number[] | undefined, set: number[]) => !list || !list.length || list.some((x) => set.includes(x));

// 전투 기록에 쓰는 이름. 프렌드는 '(프렌드)'를 붙이고, 이름이 같은 다른 서번트가 함께 있으면 클래스로 구분한다.
const labels = new WeakMap<ActorCfg, string>();
const nameOf = (a: Actor) => labels.get(a.cfg) ?? a.cfg.svt.name;
/** NP 게이지 상한: 보구 레벨 1은 100%, 2~4는 200%, 5는 300% */
const npCap = (a: { cfg: { npLv: number } }) => (a.cfg.npLv >= 5 ? 30000 : a.cfg.npLv >= 2 ? 20000 : 10000);
const CLASS_LABEL: Record<string, string> = {
  saber: '세이버', archer: '아처', lancer: '랜서', rider: '라이더', caster: '캐스터', assassin: '어새신', berserker: '버서커',
  shielder: '실더', ruler: '룰러', avenger: '어벤저', alterEgo: '얼터에고', moonCancer: '문캔서', foreigner: '포리너', pretender: '프리텐더', beast: '비스트',
};
const slotOf = new WeakMap<ActorCfg, number>();
const slot = (a: Actor) => slotOf.get(a.cfg) ?? -1;
function setLabels(lineup: ActorCfg[]) {
  lineup.forEach((c, i) => slotOf.set(c, i));
  for (const c of lineup) {
    const twins = lineup.filter((x) => x !== c && x.svt.name === c.svt.name);
    let label = c.svt.name;
    // 이름만 같은 다른 서번트(예: 세이버와 랜서 알트리아)는 클래스를 붙인다
    if (twins.some((x) => x.svt.no !== c.svt.no)) label += `[${CLASS_LABEL[c.svt.cls] ?? c.svt.cls}]`;
    if (c.friend) label += c.npc ? '(지정 서포트)' : '(프렌드)';
    labels.set(c, label);
  }
}

// 변신 전 시작 모습(멜뤼진·프톨레마이오스의 제1·2단계). 시작 모습의 서번트 데이터를 만들어 두고, 변신 스킬을 쓰면 기본 모습으로 바꿔 끼운다.
const startForms = new WeakMap<Servant, Servant>(), formBase = new WeakMap<Servant, Servant>();
function startForm(svt: Servant): Servant {
  let v = startForms.get(svt);
  if (!v && svt.alt) {
    // 특성은 제1단계 것을 쓴다(멜뤼진은 제1단계에만 [원탁의 기사]가 있다). 변신하면 기본 모습(최종 단계)의 특성으로 바뀐다.
    v = { ...svt, skills: svt.alt.skills.map((k, i) => k ?? svt.skills[i]), np: svt.alt.np, traits: svt.asc?.[0] ?? svt.traits, alt: undefined };
    startForms.set(svt, v);
    formBase.set(v, svt);
  }
  return v ?? svt;
}
// 스킬로 보구를 다른 종류로 바꾸는 선택지(에미야 Arts, 스페이스 이슈타르 Buster·Quick, UDK 바게스트 단일, 옥토끼 광역):
// 그 스킬(효과 npForm)을 쓰면 정해진 턴 동안 보구가 바뀌고, 상태가 끝나면 원래 보구로 돌아온다.
const npVariants = new WeakMap<Servant, Servant[]>(), npFormTo = new WeakMap<Servant, Servant>(), npFormBack = new WeakMap<Servant, Servant>();
function npVariantsOf(svt: Servant): Servant[] {
  let v = npVariants.get(svt);
  if (!v) {
    v = (svt.npAlts ?? []).map((x) => {
      const s0: Servant = { ...svt, skills: x.skills.map((k, i) => k ?? svt.skills[i]), alt: undefined, npAlts: undefined };
      const s1: Servant = { ...s0, np: x.np };
      npFormTo.set(s0, s1);
      npFormBack.set(s1, s0);
      return s0;
    });
    npVariants.set(svt, v);
  }
  return v;
}
const skToForms = new WeakMap<Servant, Servant>(), npNextForms = new WeakMap<Servant, Servant>();
/** 보구를 쓰면 정해진 턴 동안 바뀌는 보구(마슈)를 든 서번트 데이터. 끝나면 원래 데이터로 돌아온다. */
function npNextForm(svt: Servant): Servant {
  let v = npNextForms.get(svt);
  if (!v) {
    npNextForms.set(svt, (v = { ...svt, np: svt.npNext!.np, npNext: undefined }));
    npFormBack.set(v, svt);
  }
  return v;
}
const CARD_KO: Record<string, string> = { arts: 'Arts', buster: 'Buster', quick: 'Quick' };
/**
 * 이 서번트를 기본과 달리 운용하는 선택지와 결과에 적을 문구.
 * 변신 전 모습으로 시작하는 것은 내 서번트만이다(프렌드·NPC의 영기재림 표시는 내가 고를 수 없다). 보구 종류는 스킬로 고르므로 누구든 된다.
 */
function formOptions(c: ActorCfg): { svt: Servant; label: string }[] {
  const svt = c.svt, out: { svt: Servant; label: string }[] = [];
  // 단계별 특성이 다르면(멜뤼진) 제1단계 특성으로 계산하므로 제1단계로 적는다
  if (svt.alt && !c.friend && !c.npc) out.push({ svt: startForm(svt), label: `${svt.name}: ${svt.asc && svt.asc[0].join() !== svt.asc[1].join() ? '제1단계' : '제1·2단계'} 모습으로 시작` });
  npVariantsOf(svt).forEach((v, j) => {
    const x = svt.npAlts![j];
    out.push({ svt: v, label: `${svt.name}: ${svt.skills[x.k].name}(${x.k + 1}스)로 ${CARD_KO[x.np.card] ?? x.np.card} ${x.np.aoe ? '전체' : '단일'} 보구 선택` });
  });
  // 스킬의 선택지로 다른 모습이 되는 운용(프렐라티 1스 → 프란체스카): 그 스킬을 쓰면 바뀐 모습의 스킬·보구·특성이 된다(쿨타임은 이어진다)
  if (svt.skTo) {
    let v = skToForms.get(svt);
    if (!v) {
      const x = svt.skTo;
      v = { ...svt, skills: svt.skills.map((k, i) => (i === x.k ? x.skill : k)), alt: undefined, npAlts: undefined, skTo: undefined };
      const to = { ...v, skills: x.skills, np: x.np, traits: x.traits };
      formBase.set(v, to);
      // 정해진 턴 뒤에 원래 모습으로 돌아온다(플로라의 [명계의 화원] 5턴)
      if (x.skill.fn.some((f) => f.t === 'npForm')) npFormBack.set(to, v);
      skToForms.set(svt, v);
    }
    out.push({ svt: v, label: `${svt.name}: ${svt.skTo.skill.name}(${svt.skTo.k + 1}스)로 ${svt.skTo.name === svt.name ? '' : svt.skTo.name + ' '}모습 교체(보구 ${svt.skTo.np.name})` });
  }
  return out;
}
// 딜러의 운용 선택지, 그리고 서포터라도 보구가 달라지는 모습 교체(플로라)는 시험한다
const formSlots = (front: ActorCfg[], commands?: boolean) => front.map((f, i) => (
  (f.role === 'dealer' || (f.svt.skTo && !f.svt.skTo.np.dmg) || (commands && f.svt.alt?.commandOnly)) &&
  (commands || !f.svt.alt?.commandOnly) && formOptions(f).length ? i : -1)).filter((i) => i >= 0);
const withForms = (front: ActorCfg[], forms: [number, number][]) => front.map((f, i) => { const p = forms.find((x) => x[0] === i); return p ? { ...f, svt: formOptions(f)[p[1]].svt } : f; });
const npToForms = new WeakMap<Servant, Servant>();
/** 보구로 바뀌는 모습(슈퍼 아오코)의 서번트 데이터 */
function npToForm(svt: Servant): Servant {
  let v = npToForms.get(svt);
  if (!v) npToForms.set(svt, (v = { ...svt, skills: svt.npTo!.skills, np: svt.npTo!.np, traits: svt.npTo!.traits, npTo: undefined, alt: undefined, npAlts: undefined }));
  return v;
}
/** 대미지 보구를 쏠 수 있는 서번트인가: 지금 보구가 대미지 보구이거나, 보구로 변신한 뒤의 모습에 대미지 보구가 있다 */
const canDeal = (svt: Servant) => !!svt.np?.dmg || !!svt.npTo || !!svt.npNext || !!formBase.get(svt)?.np?.dmg;
/** 배우의 서번트 데이터를 바꿔 끼운다(자리 번호·표시 이름은 이어받는다) */
function swapSvt(a: Actor, to: Servant) {
  const c = { ...a.cfg, svt: to };
  slotOf.set(c, slot(a));
  const label = labels.get(a.cfg);
  if (label) labels.set(c, label);
  a.cfg = c;
}
const cloneActor = (a: Actor): Actor => ({ cond: a.cond?.map((b) => ({ ...b })), uses: a.uses?.slice(), bp: a.bp, bpPend: a.bpPend, bpField: a.bpField, cfg: a.cfg, gauge: a.gauge, cd: a.cd.slice(), fired: a.fired, disabled: a.disabled, reload: a.reload, reloaded: a.reloaded.slice(), buffs: a.buffs.map((b) => ({ ...b })) });

function cloneState(s: State): State {
  return {
    ...s,
    actors: s.actors.map(cloneActor),
    bench: s.bench.map(cloneActor),
    master: s.master && { ...s.master, cd: s.master.cd.slice(), buffs: [] },
    fieldAdd: s.fieldAdd.map((f) => ({ ...f })),
    expend: null,
    field: s.field.map((e) => ({ ...e, bars: e.bars.slice(), buffs: e.buffs.map((b) => ({ ...b })) })),
    reserve: s.reserve.map((e) => ({ def: e.def, bars: e.bars.slice(), dead: e.dead, pos: 0, buffs: [] })),
  };
}

/** 적이 처음부터 가지고 있는 패시브 버프 */
const passiveBuffs = (def: EnemyDef): Buff[] => (def.passive ?? []).map((p) => ({ t: p.t, val: p.val, turn: p.turn, count: p.count, d: { t: p.t, cs: p.cs, co: p.co }, pv: true }));

/** 이 웨이브에서 적이 동시에 설 수 있는 자리 수(보통 3, 일부 퀘스트는 6) */
const fieldSize = (s: State) => s.quest.waveSize?.[s.wave] ?? 3;

/** 비어 있고 적이 들어올 수 있는 자리 중 가장 앞 번호(없으면 0). 진입 금지 자리는 건너뛴다 */
function freePos(s: State): number {
  const no = s.quest.waveNoEntry?.[s.wave];
  for (let p = 1, n = fieldSize(s); p <= n; p++) if (!no?.includes(p) && !s.field.some((e) => e.pos === p)) return p;
  return 0;
}

/** 대기 중인 적을 빈자리로 들여보낸다 */
function refill(s: State) {
  for (let p = freePos(s); p && s.reserve.length; p = freePos(s)) { const e = s.reserve.shift()!; e.pos = p; s.field.push(e); }
}

function loadWave(s: State) {
  const defs = s.quest.waves[s.wave].slice().sort((a, b) => a.deckId - b.deckId);
  const size = fieldSize(s);
  s.field = []; s.reserve = [];
  // 자리 번호(deckId)가 필드 자리 수 이하인 적만 처음부터 서 있고, 나머지는 자리가 날 때까지 대기한다
  for (const def of defs) {
    const e: Enemy = { def, bars: def.bars.slice(), buffs: passiveBuffs(def), dead: false, pos: 0 };
    if (def.deckId >= 1 && def.deckId <= size && !s.field.some((x) => x.pos === def.deckId)) { e.pos = def.deckId; s.field.push(e); } else s.reserve.push(e);
  }
  if (!s.field.length) refill(s);
  summon(s, false); // 웨이브 시작 시 소환(자기 증원 목록을 가진 적만)
}

/**
 * 증원 소환. 적 AI는 필드에 빈자리가 있으면 소환 스킬을 쓰며, 같은 증원을 몇 번이고 다시 부른다.
 * 자기 목록(def.call)을 가진 적은 그 적이 살아 있을 때, 웨이브 공통 목록은 적이 하나라도 남아 있을 때 소환된다.
 */
function summon(s: State, withStage: boolean) {
  const add = (def: EnemyDef) => { const pos = freePos(s); if (pos) s.field.push({ def, bars: def.bars.slice(), buffs: passiveBuffs(def), dead: false, summoned: true, pos }); };
  const callers = s.field.filter((e) => !e.dead);
  if (!callers.length) return;
  for (const c of callers) for (const d of c.def.call ?? []) add(d);
  if (withStage) for (const d of s.quest.waveCalls?.[s.wave] ?? []) add(d);
}

const alive = (s: State) => s.field.filter((e) => !e.dead);
function pickEnemy(s: State): Enemy | undefined {
  const picked = s.field.find((e) => !e.dead && e.pos === s.targetPos);
  if (picked) return picked;
  return alive(s).reduce<Enemy | undefined>((a, e) => (!a || e.bars[0] > a.bars[0] ? e : a), undefined);
}

function guaranteedHand(s: State) {
  const selectable = s.actors.filter((a) => !a.disabled && !a.buffs.some((b) => b.t === 'donotSelectCommandcard'));
  return selectable.length === 1 && s.actors.length > 1 ? slot(selectable[0]) : undefined;
}

/**
 * 쓰는 쪽의 성공률 보정 합(강화 성공률 UP은 강화에만, 약화 성공률 UP은 약화에만).
 * 필드에 있는 아군의 패시브가 쓰는 쪽의 버프 부여 성공률을 깎는 경우(음수)도 여기에 들어간다.
 */
function grantRate(s: State, user: Actor, fn: Fn): number {
  if (!fn.b) return 0;
  let n = 0;
  if (s.auraOn) {
    for (const a of s.actors) for (const au of a.cfg.svt.aura ?? []) {
      if (au.other && a === user) continue;
      if (au.tv.length && !au.tv.some((t) => user.cfg.svt.traits.includes(t))) continue;
      if (au.cs.length && !fn.b.some((d) => d.v?.some((x) => au.cs.includes(x)))) continue;
      n -= au.v;
    }
  }
  for (const b of user.buffs) if (b.t === 'upGrantstate' && (!b.d.cs?.length || fn.b.some((d) => d.v?.some((x) => b.d.cs!.includes(x))))) n += b.val;
  return n;
}
/** 받는 쪽에 걸린 '받는 강화 성공률 UP' 중 이 효과의 버프에 해당하는 것의 합 */
function receiveRate(target: Actor, fn: Fn): number {
  if (!fn.b) return 0;
  let n = 0;
  for (const b of target.buffs) if (b.t === 'downTolerance' && (!b.d.co?.length || fn.b.some((d) => d.v?.some((x) => b.d.co!.includes(x))))) n += b.val;
  return n;
}
/** 조건부 효과: 앞 효과(on)가 성공했어야 하거나, 앞 효과(off)가 실패했어야 발동한다. ran은 같은 스킬·보구 안에서 앞 효과들의 성공 여부다. */
const gated = (fn: Fn, ran: boolean[]) => (fn.on !== undefined && !ran[fn.on]) || (fn.off !== undefined && !!ran[fn.off]);
/** 조건부 충전(on)이 지금 발동할 수 있는가를 쓰기 전에 어림한다: 앞 효과가 특성 조건이 붙은 아군 버프일 때 그 대상이 있는지만 본다 */
function gateOpen(s: State | undefined, user: Actor, fns: Fn[], fn: Fn): boolean {
  if (fn.on === undefined) return true;
  const pre = fns[fn.on];
  if (!s || !pre?.b || !pre.tv?.length) return false;
  const pool = pre.tg === 'self' ? [user] : pre.tg === 'ptAll' || pre.tg === 'ptFull' ? s.actors
    : pre.tg === 'ptOther' || pre.tg === 'ptOtherFull' ? s.actors.filter((a) => a !== user) : [];
  return pool.some((a) => pre.tv!.some((t) => actorTraits(a).includes(t) || a.buffs.some((b) => b.d.v?.includes(t))));
}
/** 효과의 제외 조건(ntv)에 걸려 a에게는 들어가지 않는가 */
const barred = (fn: Fn, a: Actor) => !!fn.ntv?.some((t) => actorTraits(a).includes(t) || a.buffs.some((b) => b.d.v?.includes(t)));
/** 스킬·보구의 부가 효과 1개를 적용한다. 반환값: 효과가 적어도 한 대상에게 들어갔는가(뒤따르는 조건부 효과의 판정에 쓴다). */
function applyFn(s: State, user: Actor, fn: Fn, lvIdx: number, ally: Actor | undefined, oc = 1, foes?: Enemy[]): boolean {
  if (fn.bp && bpPhase(user) < fn.bp) return false; // 게이지 단계 조건
  if (!branchOk(fn, user, ally)) return false;
  if (fn.t === 'cardReset') {
    if (!s.commandSearch) return false;
    s.handLock = undefined;
    s.hand = guaranteedHand(s);
    return true;
  }
  // 쓸 수 있는 마술예장 스킬 수에 비례하는 효과(킹프로테아 얼터 보구). 마술예장이 없으면 0개다. 령주는 세지 않는다.
  if (fn.mcn) {
    const m = s.master;
    const open = m ? m.cd.map((c, i) => (c === 0 && m.cfg.svt.skills[i] !== COMMAND_SPELL ? i : -1)).filter((i) => i >= 0).slice(0, fn.mcn) : [];
    if (fn.t === 'extendMc') { for (const i of open) m!.cd[i] += svAt(fn, lvIdx, oc).Value ?? 0; return open.length > 0; }
    if (!open.length) return false;
    const mul = (v: Sv): Sv => ({ ...v, Value: (v.Value ?? 0) * open.length });
    const scale = (x: Sv | Sv[]) => (Array.isArray(x) ? x.map(mul) : mul(x));
    return applyFn(s, user, { ...fn, mcn: undefined, sv: scale(fn.sv), oc: fn.oc?.map(scale) as Fn['oc'] }, lvIdx, ally, oc, foes);
  }
  const sv = svAt(fn, lvIdx, oc);
  // 확률 효과는 실패로 가정한다. 단, 아군에게 거는 버프는 쓰는 쪽의 강화 성공률 UP과 받는 쪽의 받는 강화 성공률 UP을 더해
  // 100% 이상이면 확정이다(아래에서 대상별로 가린다).
  // 적에게 거는 약화는 적의 내성을 알 수 없다: '디버프 무조건 성공' 설정이면 확률과 무관하게 전부 걸리고, 아니면 전부 걸리지 않는다(아래에서 버프별로 가린다).
  // 약화가 아닌 것(오베론 보구가 적에게 거는 무적 등)은 전처럼 확률이면 실패, 확정이면 걸린다.
  const chance = sv.Rate !== undefined && sv.Rate < 1000;
  const foe = fn.tg.startsWith('enemy');
  if (chance && (!fn.b || (foe && (!s.debuff || (sv.Rate ?? 0) <= 0)))) return false;
  // 필드의 적이 일정 수 이하일 때만 발동하는 효과(아소카왕 보구)
  if (fn.ec !== undefined && alive(s).length > fn.ec) return false;
  // 필드에 그 특성의 적이 있을 때만 발동하는 효과(마슈 보구)
  if (fn.etv?.length && !alive(s).some((e) => fn.etv!.some((t) => enemyTraits(e).includes(t)))) return false;
  // 스타가 일정 수 이상일 때만 발동하는 효과
  if (sv.StarHigher && s.stars < sv.StarHigher) return false;
  const field = fieldTraits(s);
  if (fn.qtv?.length && !fn.qtv.some((t) => field.includes(t))) return false;
  if (fn.t === 'addFieldChangeToField') { for (const t of sv.FieldIndividuality ?? []) s.fieldAdd.push({ trait: t, turn: sv.Turn ?? -1 }); return true; }
  let allies: Actor[] = [];
  let enemies: Enemy[] = [];
  switch (fn.tg) {
    case 'self': allies = [user]; break;
    case 'ptAll': case 'ptFull': allies = s.actors; break;
    case 'ptOne': allies = ally ? [ally] : []; break;
    case 'ptOneOther': allies = s.commandSearch && ally && fn.b?.some((b) => b.t === 'donotSelectCommandcard') ? s.actors.filter((a) => a !== ally) : []; break;
    case 'ptOther': case 'ptOtherFull': allies = s.actors.filter((a) => a !== user); break;
    case 'ptSelfAnotherFirst': { const o = s.actors.find((a) => a !== user); allies = o ? [o] : []; break; }
    // 자신을 뺀 필드 전원(미유 3스: 자신 이외의 아군과 적 전체에게 특성 부여)
    case 'fieldOther': allies = s.actors.filter((a) => a !== user); enemies = alive(s); break;
    case 'enemyAll': enemies = alive(s); break;
    // foes: 공격 시 발동 효과는 고른 적이 아니라 그 공격을 맞는 적에게 걸린다
    case 'enemy': { const e = pickEnemy(s); enemies = foes ?? (e ? [e] : []); break; }
    default: return false;
  }
  const v = sv.Value ?? 0;
  // 특성·상태의 수에 비례하는 NP 충전: tv는 대상 조건이 아니라 세는 특성 목록이다
  if (fn.t === 'gainNpBuffIndividualSum' || fn.t === 'gainNpIndividualSum' || fn.t === 'gainNpTargetSum') {
    const list = fn.tv ?? [];
    let counted = false;
    for (const a of allies) {
      let n: number;
      if (fn.t === 'gainNpBuffIndividualSum') n = a.buffs.filter((b) => b.d.v?.some((x) => list.includes(x))).length;
      else {
        // Value2: 세는 대상 (0 본인, 1 아군 전체, 2 적 전체, 3 전원, 4 본인 제외 전원)
        const kind = sv.Value2 ?? 0;
        const al = kind === 0 ? [a] : kind === 2 ? [] : s.actors.filter((x) => kind !== 4 || x !== a);
        const en = kind === 0 || kind === 1 ? [] : alive(s);
        // 대상의 수를 세는 쪽(TargetSum)은 조건에 맞는 개체 수, 특성·상태의 수를 세는 쪽은 그 합이다
        const cnt = (traits: number[], buffs: Buff[]) => { const c = countIndiv(traits, buffs, list); return fn.t === 'gainNpTargetSum' ? Math.min(1, c) : c; };
        n = al.reduce((c, x) => c + cnt(actorTraits(x), x.buffs), 0) + en.reduce((c, e) => c + cnt(enemyTraits(e), e.buffs), 0);
      }
      if (n > 0) counted = true;
      a.gauge = Math.min(npCap(a), a.gauge + v * n);
    }
    return counted;
  }
  // 상태 해제: 세어서 쓴 상태(tv 특성의 버프)를 지운다
  if (fn.t === 'subState') {
    const list = fn.tv ?? [];
    let removed = false;
    // 정해진 수만큼만 지우는 해제(슈퍼 아오코 보구: 마탄 10개 소모)
    let left = !fn.cl && sv.Value ? sv.Value : Infinity;
    if (fn.rm) {
      // 디메리트인 해제. 자신의 강화 해제(우미인 보구): 패시브와 약화·행동 제한만 남기고 전부 지운다(특성이 적히지 않은 발동형 버프도 강화로 본다).
      const stays = (b: Buff) => !!b.perm || !!b.d.v?.includes(3005) || LOCK_T.has(b.t) || b.t === 'npForm' || (b.t === 'delay' && b.d.dl?.fx !== 'fn') || (b.t === 'turnEnd' && !!b.d.te?.length);
      // 강화 해제 내성의 합이 해제 확률 이상이면(100%) 지워지지 않는다. 그보다 낮으면 확률이라 지워지는 것으로 본다(불리한 쪽).
      const resists = (a: Actor) => a.buffs.reduce((n, b) => n + (b.t === 'resistSub' && b.count !== 0 ? b.val : 0), 0) >= (sv.Rate ?? 1000);
      for (const a of allies) { if (resists(a)) continue; const n = a.buffs.length + (a.cond?.length ?? 0); a.buffs = a.buffs.filter(stays); if (a.cond) a.cond = a.cond.filter(stays); if (a.buffs.length + (a.cond?.length ?? 0) < n) removed = true; }
      // 적의 독·저주·화상 해제(UDK-바게스트·산타 나이팅게일 보구): 뒤따르는 상태 특공의 재료가 사라진다
      for (const e of enemies) { const n = e.buffs.length; e.buffs = e.buffs.filter((b) => !b.d.v?.some((x) => list.includes(x))); if (e.buffs.length < n) removed = true; }
      return removed;
    }
    // 패시브(해제 불능)는 지워지지 않는다
    for (const a of allies) { const n = a.buffs.length; a.buffs = a.buffs.filter((b) => !!b.perm || (!!fn.cl && (!!b.d.fc || b.turn === -1)) || !b.d.v?.some((x) => list.includes(x)) || left-- <= 0); if (a.buffs.length < n) removed = true; }
    return removed;
  }
  if (fn.tv?.length) {
    // 대상 조건: 서번트의 특성이나 걸려 있는 상태의 특성(예: [근성] 상태인 아군)
    // xu: 해제 불능 상태(패시브·클래스 스코어)는 조건으로 치지 않는다(유이 쇼세츠 보구)
    const has = (traits: number[], buffs: Buff[]) => fn.tv!.some((t) => traits.includes(t) || buffs.some((b) => !(fn.xu && b.perm) && b.d.v?.includes(t)));
    allies = allies.filter((a) => has(actorTraits(a), a.buffs));
    enemies = enemies.filter((e) => has(enemyTraits(e), e.buffs));
  }
  if (fn.tva?.length) {
    const fits = (traits: number[], buffs: Buff[]) => fn.tva!.some((g) => g.every((t) => traits.includes(t) || buffs.some((b) => b.d.v?.includes(t))));
    allies = allies.filter((a) => fits(actorTraits(a), a.buffs));
    enemies = enemies.filter((e) => fits(enemyTraits(e), e.buffs));
  }
  if (fn.ntv?.length) {
    allies = allies.filter((a) => !barred(fn, a));
    enemies = enemies.filter((e) => !fn.ntv!.some((t) => enemyTraits(e).includes(t) || e.buffs.some((b) => b.d.v?.includes(t))));
  }
  // 확률 효과이거나, 쓰는 쪽의 버프 부여 성공률이 깎여 있으면 대상별로 확정인지 가린다
  const g = fn.b && allies.length ? grantRate(s, user, fn) : 0;
  if (chance || g < 0) {
    allies = allies.filter((a) => (sv.Rate ?? 1000) + g + receiveRate(a, fn) >= 1000);
    if (!allies.length) return false;
  }
  // 스타 획득: 대상 수만큼 얻는 것(조건에 맞는 아군 1기당)과 한 번만 얻는 것이 있다
  if (fn.t === 'gainStar') { s.stars += v * (sv.MultipleGainStar ? allies.length : Math.min(1, allies.length)); return allies.length > 0; }
  if (fn.t === 'gainMultiplyNp') { for (const a of allies) a.gauge = Math.min(npCap(a), a.gauge + Math.floor((a.gauge * v) / 1000)); return allies.length > 0; }
  // 다른 아군의 NP를 줄이고, 줄어든 만큼 자신이 얻는다
  if (fn.t === 'absorbNp') { let got = 0; for (const a of allies) { const d = Math.min(a.gauge, v); a.gauge -= d; got += d; } user.gauge = Math.min(npCap(user), user.gauge + got); return got > 0; }
  let hit = false;
  if (fn.t === 'gainNp') for (const a of allies) a.gauge = Math.min(npCap(a), a.gauge + v);
  else if (fn.t === 'lossNp') for (const a of allies) a.gauge = Math.max(0, a.gauge - v);
  // 변신: 기본 모습의 스킬·보구로 바뀐다. 쿨타임·버프·NP는 그대로 이어진다.
  else if (fn.t === 'transformServant') {
    const to = formBase.get(user.cfg.svt);
    if (to) swapSvt(user, to);
    // 보구로 다른 모습이 된다(아오코 → 슈퍼 아오코): 스킬·보구·특성·ATK가 바뀐다. 버프와 NP는 이어지고,
    // 스킬 쿨타임은 같은 자리끼리 이어진다(사용자 확인 2026-12-21): 변신 전에 쓴 자리의 스킬은 변신 뒤에도 쿨타임이 남는다.
    else if (user.cfg.svt.npTo) {
      const next = npToForm(user.cfg.svt);
      const atk = user.cfg.atk + user.cfg.svt.npTo.atk;
      const passive = user.cfg.svt.npTo.passive;
      swapSvt(user, next);
      user.cfg.atk = atk;
      // 클래스 스킬(패시브)도 바뀐 모습의 것으로 갈린다(슈퍼 아오코: 턴 종료 시 마탄 +2, 아군 전체 NP 10%)
      if (passive) {
        user.buffs = user.buffs.filter((b) => b.perm !== 'p');
        if (user.cond) user.cond = user.cond.filter((b) => b.perm !== 'p');
        applyPassive(s, user, passive);
      }
    }
  }
  // 보구 종류 변경: 정해진 턴 동안 다른 보구로 바뀐다(표식 버프 npForm이 끝나면 턴 종료 때 되돌린다)
  else if (fn.t === 'npForm') {
    const to = npFormTo.get(user.cfg.svt) ?? (user.cfg.svt.npNext ? npNextForm(user.cfg.svt) : undefined);
    if (to) swapSvt(user, to);
    if (npFormBack.has(user.cfg.svt)) {
      user.buffs = user.buffs.filter((b) => b.t !== 'npForm');
      user.buffs.push({ t: 'npForm', val: 0, turn: sv.Turn ?? -1, count: -1, d: { t: 'npForm' } });
    }
  }
  // 상태 흡수(반 고흐 3스): 적에게 걸린 그 상태(저주)가 사라진다
  // mv: 적에게서 사라진 상태가 자신에게 붙는다(레이디 아발론 3스: 적에게 건 표식을 가져와 센다)
  else if (fn.t === 'moveState') for (const e of enemies) {
    const hit = (b: Buff) => !!b.d.v?.some((t) => sv.TargetList?.includes(t));
    if (fn.mv) for (const b of e.buffs) if (hit(b)) user.buffs.push({ ...b, t: 'state', val: 0, pv: undefined });
    e.buffs = e.buffs.filter((b) => !hit(b));
  }
  // 해당 상태의 남은 턴 연장(미코케르 1스). 턴 제한이 없는 것은 그대로다.
  else if (fn.t === 'extendBuffturn') {
    const ext = (buffs: Buff[]) => { for (const b of buffs) if (b.turn > 0 && b.d.v?.some((t) => sv.TargetList?.includes(t))) b.turn += v; };
    for (const a of allies) ext(a.buffs);
    for (const e of enemies) ext(e.buffs);
  }
  // 쿨타임 단축: Value2가 있으면 그 번호의 스킬만 줄인다(예: 토네리코 보구는 3스킬만)
  else if (fn.t === 'shortenSkill') for (const a of allies) a.cd = a.cd.map((c, i) => (sv.Value2 && sv.Value2 - 1 !== i ? c : Math.max(0, c - v)));
  else if (fn.b) {
    for (const d of fn.b) {
      if (!s.commandSearch && COMMAND_BUFFS.has(d.t)) continue;
      if (d.t === 'fixCommandcard' && s.hand !== undefined) s.handLock = { actor: s.hand, owner: slot(user) };
      // 발동 효과를 담은 버프(공격 시 onAtk, 턴 종료 turnEnd, 턴 개시 turnStart)의 val은 발동하는 스킬의 레벨(Value2)이다
      // 필드의 대상 수에 비례하는 버프(존 왕·하베트롯 보구): 거는 시점에 살아 있는 대상만 센다(쓰러진 대상도 세는 것으로 보이지만 불리한 쪽)
      let add = 0;
      if (sv.ParamAddField && sv.ParamAddValue) {
        const fits = (l: number[][], tr: number[]) => l.some((g) => g.every((t) => tr.includes(t)));
        const pf = sv.ParamAddField;
        add = sv.ParamAddValue * ((pf.s ? s.actors.filter((x) => fits(pf.s!, actorTraits(x))).length : 0) + alive(s).filter((e) => fits(pf.o, enemyTraits(e))).length);
      }
      const dyn = sv.ParamAdd !== undefined || sv.ParamAddOpIndividuality !== undefined || sv.ParamAddSelfIndividuality !== undefined;
      // 대상과 같은 클래스가 되는 버프(카즈라드롭 3스): 쓰는 시점에 노리는 적의 클래스를 적어 둔다
      const toCls = d.t === 'overwriteBattleclass' ? pickEnemy(s)?.def.cls : undefined;
      if (d.t === 'overwriteBattleclass' && !toCls) continue;
      const mk = (): Buff => ({ t: d.t, val: d.at || d.dl ? sv.Value2 ?? 1 : v + add, turn: sv.Turn ?? -1, count: sv.Count ?? -1, d, ...(dyn ? { p: sv } : {}), ...(toCls ? { cls: toCls } : {}) });
      // 같은 상태의 중첩 한도(킹프로테아의 [증식] 10개)
      const full = (a: Actor) => !!sv.SameBuffLimitNum && a.buffs.filter((b) => b.d.v?.includes(sv.SameBuffLimitTargetIndividuality ?? -1)).length >= sv.SameBuffLimitNum;
      if (d.t === 'fieldIndividuality') s.fieldBuff = true;
      // 특성 조건이 붙은 버프는 보유자나 필드가 그 특성을 가질 때만 건다
      // 필드에 조건에 맞는 아군이 있어야 걸리는 버프(네모/노아 3스). 건 뒤에 그 아군이 물러나도 유지되는 것으로 본다.
      if (d.fa && !s.actors.some((x) => d.fa!.p.every((t) => actorTraits(x).includes(t)) && !d.fa!.n?.some((t) => actorTraits(x).includes(t)))) continue;
      // 조건이 지금 맞지 않으면 꺼진 채로 걸어 두고(cond), 조건이 맞게 되면 켠다(syncCond): 전투 중에 생기는 필드·상태·클래스 변경을 따라간다
      const cond = !!d.si?.length && !sv.ParamAddSelfIndividuality;
      for (const a of allies) {
        if (warded(a, d) || full(a)) continue;
        const b = mk();
        if (cond) s.hasCond = true;
        if (cond && !siOk(a, b, field)) (a.cond ??= []).push(b);
        else { a.buffs.push(b); hit = true; }
      }
      // 적에게 거는 약화의 조건은 그 적의 상태다(애비게일(여름) 1스: 수면 상태일 때 방어력 DOWN). 걸 때 한 번만 본다.
      const weak = !d.v || d.v.includes(3005); // 약화(특성 3005)인가
      for (const e of enemies) {
        if (weak ? !s.debuff : chance) continue;
        if (d.si?.length && !d.si.some((t) => enemyTraits(e).includes(t) || e.buffs.some((b) => b.d.v?.includes(t)))) continue;
        e.buffs.push(mk()); hit = true;
      }
    }
  }
  return fn.b ? hit : allies.length + enemies.length > 0;
}

const LOCK_T = new Set(['stun', 'sealNp', 'sealSkill', 'sealCard']);
// 클래스를 나타내는 특성: 클래스 변경(카즈라드롭 3스)을 하면 바뀐 클래스의 것으로 본다
const CLASS_TRAIT: Record<string, number> = { saber: 100, lancer: 101, archer: 102, rider: 103, caster: 104, assassin: 105, berserker: 106, shielder: 107, ruler: 108, alterEgo: 109, avenger: 110, moonCancer: 115, foreigner: 117, pretender: 120 };
const CLASS_TRAITS = new Set(Object.values(CLASS_TRAIT));
/** 조건부 버프 b의 조건(보유자의 특성·상태, 필드 특성)이 지금 맞는가 */
function siOk(a: Actor, b: Buff, field: number[]): boolean {
  const traits = actorTraits(a);
  // 클래스 조건: 클래스 변경 중이면 바뀐 클래스로 본다. 일반 클래스가 아닌 상대의 클래스로는 바뀌지 않을 수 있으므로 그때는 어느 쪽도 인정하지 않는다(불리한 쪽).
  const swap = a.buffs.filter((x) => x.t === 'overwriteBattleclass' && x.cls).pop()?.cls;
  const cls = !swap ? CLASS_TRAIT[a.cfg.svt.cls] : PLAIN_CLASS.has(swap) ? CLASS_TRAIT[swap] : -1;
  return b.d.si!.some((t) => (CLASS_TRAITS.has(t) ? t === cls : traits.includes(t) || field.includes(t) || a.buffs.some((x) => x !== b && x.d.v?.includes(t))));
}
/** 조건부 버프를 조건에 맞춰 켜고 끈다. 버프·필드가 바뀔 수 있는 행동(스킬, 보구의 효과, 턴 종료) 앞뒤에서 부른다. */
function syncCond(s: State) {
  if (!s.hasCond) return;
  const field = fieldTraits(s);
  for (const a of s.actors) {
    // 켜진 버프가 다른 조건부 버프의 조건이 될 수 있어(네모: [물가]에서 특성 부여) 두 번 돈다
    for (let pass = 0; pass < 2; pass++) {
      const off = a.buffs.filter((b) => b.d.si?.length && !b.p?.ParamAddSelfIndividuality && !siOk(a, b, field));
      const on = (a.cond ?? []).filter((b) => siOk(a, b, field));
      if (!off.length && !on.length) break;
      a.buffs = [...a.buffs.filter((b) => !off.includes(b)), ...on];
      a.cond = [...(a.cond ?? []).filter((b) => !on.includes(b)), ...off];
    }
  }
}
/** 클래스 스킬(패시브)을 건다. 전투 개시 때의 NP 획득은 전열에서 시작할 때만 받는 것으로 본다(후열도 받는지 확인하지 못했다: 불리한 쪽). */
function applyPassive(s: State, a: Actor, fns: Fn[], front = true) {
  const n = a.buffs.length, m = a.cond?.length ?? 0;
  for (const fn of fns) if (fn.b || front) applyFn(s, a, fn, 0, a);
  for (const b of a.buffs.slice(n)) b.perm = 'p';
  for (const b of (a.cond ?? []).slice(m)) b.perm = 'p';
}
/** 공격자 쪽 버프가 이번 보구 공격에 적용되는지 */
function attackerBuffApplies(b: Buff, attTraits: number[], card: string, defTraits: number[], np = true): boolean {
  const cs = b.d.cs;
  if (b.d.all) {
    // 전부 만족해야 하는 조건(예: [중립]이면서 [서번트]인 적)
    if (cs?.some((x) => (isCardTrait(x) ? x !== CARD_TRAIT[card] && !(np && x === NP_CARD_TRAIT) : !attTraits.includes(x)))) return false;
    return !b.d.co?.some((x) => !defTraits.includes(x)) && !b.d.nco?.some((x) => defTraits.includes(x));
  }
  if (cs?.length) {
    const cardIds = cs.filter(isCardTrait);
    const other = cs.filter((x) => !isCardTrait(x));
    if (cardIds.length && !cardIds.includes(CARD_TRAIT[card]) && !(np && cardIds.includes(NP_CARD_TRAIT))) return false;
    if (other.length && !other.some((x) => attTraits.includes(x))) return false;
  }
  // '그 특성이 아닌 상대' 조건: co 중 하나를 갖거나 nco 중 하나를 갖지 않으면 된다
  if (b.d.nco?.length) return !!b.d.co?.some((x) => defTraits.includes(x)) || b.d.nco.some((x) => !defTraits.includes(x));
  return hasAny(b.d.co, defTraits);
}
/** 적에게 걸린 디버프가 이번 보구 공격에 적용되는지 */
function defenderBuffApplies(b: Buff, attTraits: number[], card: string): boolean {
  const all = [...(b.d.cs || []), ...(b.d.co || [])];
  const cardIds = all.filter(isCardTrait);
  if (cardIds.length && !cardIds.includes(CARD_TRAIT[card])) return false;
  const other = (b.d.co || []).filter((x) => !isCardTrait(x));
  return !other.length || other.some((x) => attTraits.includes(x));
}

/** 버프의 지금 수치: 대상·자신에게 걸린 해당 상태의 수에 비례해 커지는 것은 그만큼 더한다 */
function buffVal(b: Buff, att: Actor, e: Enemy): number {
  const p = b.p;
  if (!p || !p.ParamAddValue) return b.val;
  const cnt = (buffs: Buff[], list: number[]) => buffs.filter((x) => x.d.v?.some((t) => list.includes(t))).length;
  let n = (p.ParamAddOpIndividuality ? cnt(e.buffs, p.ParamAddOpIndividuality) : 0) + (p.ParamAddSelfIndividuality ? cnt(att.buffs, p.ParamAddSelfIndividuality) : 0);
  if (p.ParamAddMaxCount) n = Math.min(n, p.ParamAddMaxCount);
  const add = n * p.ParamAddValue;
  return b.val + (p.ParamAddMaxValue ? Math.min(add, p.ParamAddMaxValue) : add);
}
/** 클래스 변경으로 확실히 바뀌는 일반 클래스. 그 밖(비스트 등)은 변경이 무효일 수 있다. */
const PLAIN_CLASS = new Set(['saber', 'archer', 'lancer', 'rider', 'caster', 'assassin', 'berserker', 'shielder', 'ruler', 'alterEgo', 'avenger', 'moonCancer', 'foreigner', 'pretender']);
interface Mods { card: number; cardAtk: number; atk: number; power: number; np: number; crit: number; gain: number; add: number; /** 적의 특수 내성(대미지에 따로 곱해진다) */ sdef: number }
function mods(att: Actor, e: Enemy, card: string, pierceDef = false, np = true): Mods {
  const m: Mods = { card: 0, cardAtk: 0, atk: 0, power: 0, np: 0, crit: 0, gain: 0, add: 0, sdef: 0 };
  const rates = att.buffs.filter((b) => b.t === 'buffRate');
  const aT = actorTraits(att), eT = enemyTraits(e);
  const ignoreDef = pierceDef || att.buffs.some((b) => b.t === 'pierceDefence');
  for (const b of att.buffs) {
    // 상태 특공: 대상에게 그 상태(버프·디버프)가 걸려 있을 때만
    // upDamageIndividuality도 상대의 '상태' 특공이다(애비게일 3스의 [공포] 특공, 저주·화상·매료·행동 불능 특공). 서번트의 특성이 아니라 걸린 상태를 본다.
    if (b.t === 'upDamageIndividualityActiveonly' || (b.t === 'upDamageIndividuality' && b.d.co?.length && !b.d.cs && !b.d.nco)) {
      if (b.d.co?.length && e.buffs.some((x) => x.d.v?.some((t) => b.d.co!.includes(t)))) m.power += buffVal(b, att, e) / 1000;
      continue;
    }
    if (!attackerBuffApplies(b, aT, card, eT, np)) continue;
    const v = buffVal(b, att, e) / 1000;
    switch (b.t) {
      case 'upDamageIndividuality': m.power += v; break;
      // 클래스 스코어의 카드 위력은 대미지에만 적용한다. NP와 스타 획득은 카드 성능만 반영한다.
      case 'upCommandatk': m.cardAtk += v; break;
      case 'upCommandall': m.card += v; break;
      case 'downCommandall': m.card -= v; break;
      case 'upAtk': m.atk += v; break;
      case 'downAtk': m.atk -= v; break;
      case 'upDamage': m.power += v; break;
      case 'upCriticaldamage': m.crit += v; break;
      case 'upNpdamage': {
        // 보구 위력 UP 부스트(오베론의 꿈의 끝)는 중복되지 않는다: 가장 큰 것 하나만 적용
        let boost = 0;
        for (const r of rates) if (r.d.ur?.some((x) => b.d.v?.includes(x))) boost = Math.max(boost, r.val / 1000);
        m.np += v * (1 + boost);
        break;
      }
      case 'downNpdamage': m.np -= v; break;
      case 'upDropnp': m.gain += v; break;
      case 'downDropnp': m.gain -= v; break;
      case 'addDamage': m.add += b.val; break;
    }
  }
  for (const b of e.buffs) {
    if (!defenderBuffApplies(b, aT, card)) continue;
    const v = b.val / 1000;
    if (b.t === 'downDefence') m.atk += v;
    else if (b.t === 'upDefence') { if (!ignoreDef) m.atk -= v; }
    else if (b.t === 'downDefenceNpdamage') m.np += v;
    else if (b.t === 'upDefenceNpdamage') m.np -= v;
    else if (b.t === 'subSelfdamage') { if (!att.buffs.some((x) => x.t === 'pierceSubdamage')) m.add -= b.val; }
    else if (b.t === 'addSelfdamage') m.add += b.val;
    else if (b.t === 'downDefencecommandall') m.card += v;
    else if (b.t === 'upDefencecommandall') m.card -= v;
    else if (b.t === 'upSpecialdefence') m.sdef += v;
    else if (b.t === 'downSpecialdefence') m.sdef -= v;
  }
  return m;
}

/** 게이지를 쌓는 서번트인가: 프렌드(서포트)의 게이지는 오르지 않고 단계는 0이다 */
const bpOwn = (a: Actor) => !!a.cfg.svt.bp && !a.cfg.friend;
/** 게이지 단계(에레쉬키갈의 마스터 호감도 레벨 1~10. 프렌드는 0) */
const bpPhase = (a: Actor) => (bpOwn(a) ? a.cfg.svt.bp!.steps.filter((v) => v <= (a.bp ?? 0)).length : 0);
/** 미뤄 둔 게이지(앞 보구의 오버차지분)와 필드 특성분(전투 중 1회)을 반영한다 */
function bpSync(s: State) {
  for (const a of s.actors) {
    if (!bpOwn(a)) continue;
    if (a.bpPend) { a.bp = (a.bp ?? 0) + a.bpPend; a.bpPend = 0; }
    const f = a.cfg.svt.bp!.field;
    if (f && !a.bpField && fieldTraits(s).includes(f[0])) { a.bp = (a.bp ?? 0) + f[1]; a.bpField = true; }
  }
}
/** 보구의 특공 배율 */
function superEffective(fn: Fn, sv: Sv, e: Enemy, att: Actor): number {
  const eT = enemyTraits(e);
  const corr = (sv.Correction ?? 1000) / 1000;
  switch (fn.t) {
    case 'damageNpIndividual':
      return sv.Target !== undefined && eT.includes(sv.Target) ? corr : 1;
    case 'damageNpIndividualSum': {
      // 중첩 특공: 대상(Target 1) 또는 자신(0)이 가진 해당 특성·상태의 수만큼 배율이 오른다
      const list = sv.TargetList ?? [];
      let n = sv.Target === 1 ? countIndiv(eT, e.buffs, list) : countIndiv(actorTraits(att), att.buffs, list);
      if (n <= 0) return 1;
      if (sv.ParamAddMaxCount) n = Math.min(n, sv.ParamAddMaxCount);
      return ((sv.Value2 ?? 1000) + n * (sv.Correction ?? 0)) / 1000;
    }
    case 'damageNpBattlePointPhase': // 게이지 단계에 비례(에레쉬키갈: 100% + 단계 × 10%)
      return ((sv.Value2 ?? 1000) + bpPhase(att) * (sv.Correction ?? 0)) / 1000;
    case 'damageNpStateIndividualFix': // 대상에게 해당 상태가 걸려 있을 때
      return sv.Target !== undefined && e.buffs.some((b) => b.d.v?.includes(sv.Target!)) ? corr : 1;
    case 'damageNpRare':
      return e.def.rarity !== undefined && sv.TargetRarityList?.includes(e.def.rarity) ? corr : 1;
    case 'damageNpAndOrCheckIndividuality':
      return sv.AndCheckIndividualityList?.length && sv.AndCheckIndividualityList.every((t) => eT.includes(t)) ? corr : 1;
    default:
      return 1; // HP 비례(피해를 받지 않으므로 기본 배율), 배틀 포인트 등
  }
}

const CONSUMED = new Set(['upCommandall', 'upAtk', 'upDamage', 'upNpdamage', 'upDropnp', 'addDamage', 'buffRate', 'upChagetd', 'upDamageIndividuality', 'upDamageIndividualityActiveonly']);

/**
 * 오버차지 추가 대미지: 첫 공격과 대상이 같은 뒤따르는 damageNp(진궁·아라쉬·비마).
 * 따로 한 번 더 때리는 것이 아니라 첫 공격의 배율에 더해진다(히트 수와 NP 회수는 한 번분).
 */
function bonusDamageFns(np: NP): Fn[] {
  const dmg = np.fn.filter((f) => f.t.startsWith('damageNp'));
  return dmg.slice(1).filter((f) => f.t === 'damageNp' && f.tg === dmg[0].tg);
}

/** 적 패시브가 덮어쓰는 클래스 상성. 후보 정렬과 전투 판정에 같은 규칙을 쓴다. */
export function enemyAffinity(rel: Rel, cls: string, foe: EnemyDef, modified?: number): number {
  const base = rel.classRelation[cls]?.[foe.cls] ?? 1000;
  const ov = foe.rel?.[cls];
  if (!ov) return modified ?? base;
  return ov[1] === 'f' ? ov[0] : Math.min(base, modified ?? base, ov[0]);
}

function attackMatchup(s: State, a: Actor, e: Enemy): [number, number, number] {
  const svt = a.cfg.svt;
  // 클래스 변경(카즈라드롭 3스): 가장 나중에 걸린 것의 클래스로 공격한다. 일반 클래스가 아닌 상대의 클래스로는 바뀌지 않을 수 있으므로
  // 그때는 원래 클래스와 바뀐 클래스 중 불리한 쪽으로 계산한다. 클래스 보정(공격력 배율)은 둘 중 낮은 쪽을 쓴다.
  const swap = a.buffs.filter((b) => b.t === 'overwriteBattleclass' && b.cls).pop()?.cls;
  const relOf = (cls: string) => {
    // 자신의 버프·패시브가 공격 상성을 덮어쓴다(f: 무조건, m: 원래 상성이 더 클 때만, l: 더 작을 때만)
    let r = s.rel.classRelation[cls]?.[e.def.cls] ?? 1000;
    for (const b of a.buffs) {
      const c = b.t === 'overwriteClassRelation' ? b.d.cr?.[cls]?.[e.def.cls] : undefined;
      if (c) r = c[1] === 'f' ? c[0] : c[1] === 'm' ? Math.min(r, c[0]) : Math.max(r, c[0]);
    }
    // 적의 패시브가 클래스 상성을 덮어쓰면 그 배율을 쓴다(f: 무조건, m: 원래 상성이 더 클 때만). 자신의 버프와 겹치면 불리한 쪽.
    return enemyAffinity(s.rel, cls, e.def, r);
  };
  const classAtk = Math.min(s.rel.classAttack[svt.cls] ?? 1000, swap ? s.rel.classAttack[swap] ?? 1000 : Infinity) / 1000;
  const affinity = (!swap ? relOf(svt.cls) : PLAIN_CLASS.has(swap) ? relOf(swap) : Math.min(relOf(svt.cls), relOf(swap))) / 1000;
  const attr = (s.rel.attribute[svt.attr]?.[e.def.attr] ?? 1000) / 1000;
  return [classAtk, affinity, attr];
}

function dealDamage(s: State, e: Enemy, dmg: number): TurnLog['nps'][number]['hits'][number] | undefined {
  if (!e.dead) {
    const before = e.bars[0], name = e.def.name;
    let kill = false;
    if (dmg >= before) {
      e.bars.shift();
      if (!e.summoned) s.broken++;
      if (!e.bars.length) { e.dead = true; kill = true; if (!e.summoned) s.killed++; }
      else {
        if (s.commandSearch) e.brokenThisTurn = true;
        if (e.def.next) {
          // 브레이크 뒤에는 적의 기본 특성과 패시브만 새 모습으로 바뀐다.
          e.def = e.def.next;
          e.buffs = [...e.buffs.filter((b) => !b.pv), ...passiveBuffs(e.def)];
        }
      }
    } else e.bars[0] -= dmg;
    return { enemy: name, dmg, hp: before, kill };
  }
}

function onAttack(s: State, a: Actor, card: string, np: boolean, w: 'a' | 'b', hit: Enemy[]) {
  for (const b of a.buffs.slice()) {
    if (b.t !== 'onAtk' || !b.d.at || b.d.at.w !== w || b.count === 0) continue;
    const cards = b.d.cs?.filter(isCardTrait) ?? [];
    if (cards.length && !cards.includes(CARD_TRAIT[card]) && !(np && cards.includes(NP_CARD_TRAIT))) continue;
    // 주 대상에게만(공격 1회에 한 번) 발동하는 것은 맞은 적 수와 무관하게 한 번이다
    const k = !hit.length ? 0 : b.d.at.m ? 1 : b.count > 0 ? Math.min(b.count, hit.length) : hit.length;
    if (!k) continue;
    const done: boolean[] = [];
    b.d.at.fn.forEach((g, gi) => {
      if (gated(g, done)) return;
      done[gi] = g.tg === 'enemy' ? applyFn(s, a, g, b.val - 1, a, 1, hit.slice(0, k).filter((e) => !e.dead)) : applyFn(s, a, g, b.val - 1, a);
    });
    if (b.count > 0) b.count -= k;
  }
}

/** chain: 이번 턴에 앞서 쏜 보구의 수. 보구를 이어 쏘면 뒤의 것일수록 오버차지가 1단계씩 오른다. */
function fireNp(s: State, a: Actor, log?: TurnLog, chain = 0) {
  const np = a.cfg.svt.np!;
  // 보구를 쓰면 다음 턴까지 자신이 스턴되는 디메리트(프랑켄슈타인 등): 쓸 수 있는 약화 무효를 먼저 건다
  if (!s.noAid) for (const f of np.fn) for (const b of f.b ?? []) {
    if (!locksNp(b) || b.fc || !b.v || f.tg !== 'self' || (pickLv(f.sv, 0).Turn ?? 1) <= 1 || wardOf(a, b)) continue;
    const sh = aidFor(s, a, b.v, 'shield');
    if (sh) useSkill(s, sh, a, log);
  }
  // 오버차지: NP 100%마다 1단계(최대 3) + 보구 연계 순서 + 오버차지 UP 버프, 최대 5단계
  syncCond(s);
  const oc = Math.max(1, Math.min(5, Math.min(3, Math.floor(a.gauge / 10000)) + chain + a.buffs.reduce((n, b) => n + (b.t === 'upChagetd' ? b.val : 0), 0)));
  // 게이지: 오버차지 2단계부터 단계마다 오른다. 이 보구가 끝난 뒤에 반영한다.
  bpSync(s);
  if (bpOwn(a)) a.bpPend = (a.bpPend ?? 0) + a.cfg.svt.bp!.oc * (oc - 1);
  const nextBefore = s.starsNext;
  const entry: TurnLog['nps'][number] = { who: nameOf(a), np: np.name, hits: [] as TurnLog['nps'][0]['hits'], refund: 0 };
  const starsBefore = s.stars;
  let refund = 0;
  const spent = a.gauge; // 이 보구에 소모한 NP(다른 아군의 '보구 사용 시 NP 환원' 계산용)
  a.gauge = 0;
  a.fired = true;
  const leaving: Actor[] = []; // 이 보구로 퇴장하는 아군
  let toBack = false;          // 보구를 쓴 뒤 자신이 후열 맨 뒤로 물러난다(미스 크레인)
  const pierce = a.buffs.some((b) => b.t === 'pierceInvincible');
  const sureHit = a.buffs.some((b) => b.t === 'breakAvoidance');
  // 공격보다 먼저 즉사가 걸릴 수 있는 적(니토크리스 등): 즉사하면 공격을 맞지 않아 NP가 회수되지 않는다.
  // 즉사는 확률이라 처치는 대미지로만 판정하고, NP 회수는 즉사한 것으로 보고 세지 않는다(둘 다 불리한 쪽).
  const doomed = new Set<Enemy>();
  const bonus = bonusDamageFns(np);
  let extra = bonus.reduce((n, f) => n + (svAt(f, a.cfg.npLv - 1, oc).Value ?? 0), 0);
  const ran: boolean[] = []; // 효과별 성공 여부(조건부 효과의 판정용). 공격과 즉사는 성공으로 치지 않는다(즉사는 확률이다).
  /**
   * 공격할 때 발동하는 효과(w: 'b' 대미지 전, 'a' 대미지 후). 공격을 맞는 적마다 한 번씩 발동하고 그만큼 횟수를 쓴다.
   * 적에게 거는 효과는 맞는 적 각각에게(남은 횟수만큼), 자신·아군에게 오는 효과는 적이 몇이든 한 번만 센다(불리한 쪽).
   */
  let struck: Enemy[] | null = null; // 첫 공격을 맞은 적(공격 시 발동 효과는 보구 한 번에 한 차례만 판정한다)
  for (let fi = 0; fi < np.fn.length; fi++) {
    const fn = np.fn[fi];
    if (bonus.includes(fn) || gated(fn, ran)) continue;
    if (fn.t === 'instantDeath') {
      if ((svAt(fn, a.cfg.npLv - 1, oc).Rate ?? 0) <= 0) continue;
      const hit = fn.tg === 'enemyAll' ? s.field : (() => { const e = pickEnemy(s); return e ? [e] : []; })();
      for (const e of hit) {
        if (e.dead || (e.def.deathRate ?? 1000) <= 0) continue;
        if (fn.tv?.length && !fn.tv.some((t) => enemyTraits(e).includes(t))) continue;
        doomed.add(e);
      }
      continue;
    }
    if (fn.t === 'forceInstantDeath') {
      // 자신이 죽거나(아라쉬 등), 선두의 다른 아군 1기를 제물로 쓴다(진궁). 영구수면 상태의 아군은 제물이 될 수 없다.
      // 자신이 그 특성을 가졌을 때만 죽는 것(뱀 아내: 첫 사용 때 붙는 표식이 있어야, 즉 2회째 사용부터)은 조건을 본다
      if (fn.tg === 'self' && fn.tv?.length && !fn.tv.some((t) => actorTraits(a).includes(t))) continue;
      const victim = fn.tg === 'self' ? a : s.actors.find((x) => x !== a && !x.disabled);
      if (victim && !leaving.includes(victim)) leaving.push(victim);
      continue;
    }
    if (fn.t === 'moveToLastSubmember') { toBack = true; continue; }
    if (!fn.t.startsWith('damageNp')) { ran[fi] = applyFn(s, a, fn, a.cfg.npLv - 1, a, oc); syncCond(s); continue; }
    const sv = svAt(fn, a.cfg.npLv - 1, oc);
    if (!sv.Value) continue; // 오버차지 단계가 올라야 생기는 추가 공격
    const value = sv.Value + extra;
    extra = 0;
    const targets = fn.tg === 'enemyAll' ? s.field.slice() : (() => { const e = pickEnemy(s); return e ? [e] : []; })();
    if (!struck) { struck = targets.filter((e) => !e.dead); onAttack(s, a, np.card, true, 'b', struck); }
    for (const e of targets) {
      const m = mods(a, e, np.card, fn.t === 'damageNpPierce');
      const [classAtk, affinity, attr] = attackMatchup(s, a, e);
      // 무적 상태의 적에게는 대미지가 들어가지 않는다(오베론 보구에 맞은 적은 그 턴 동안 무적)
      const blocked = e.brokenThisTurn || (!pierce && e.buffs.some((b) => b.t === 'invincible' || (b.t === 'avoidance' && !sureHit)));
      const dmg = blocked ? 0 : Math.max(0, Math.floor(
        a.cfg.atk * (value / 1000) * CARD_DMG[np.card] * Math.max(0, 1 + m.card + m.cardAtk) * classAtk * affinity * attr * 0.23 *
        Math.max(0, 1 + m.atk) * Math.max(0.001, 1 + m.power + m.np) * Math.max(0, 1 - m.sdef) * superEffective(fn, sv, e, a) * s.roll,
      ) + m.add);
      // NP 회수: 히트별 계산, 적을 쓰러뜨린 히트부터 오버킬 1.5배
      let hp = e.dead ? 0 : e.bars[0];
      let dealt = 0;
      const perHit = np.gain * CARD_NP[np.card] * (1 + m.card) * (e.def.tdRate / 1000) * Math.max(0, 1 + m.gain);
      const dropRate = s.commandSearch ? attackStarRate(a, e, np.card, 0, m.card, false, false, true) : 0;
      np.dist.forEach((d, i) => {
        const hd = i === np.dist.length - 1 ? dmg - dealt : Math.floor((dmg * d) / 100);
        dealt += hd;
        hp -= hd;
        // 오버킬: 이 히트까지 맞고 HP가 0 아래로 내려갔을 때(딱 0이면 아니다)
        if (!doomed.has(e)) {
          refund += hp < 0 ? Math.floor(Math.floor(perHit) * 1.5) : Math.floor(perHit);
          if (s.commandSearch && !blocked) s.starsNext += guaranteedStars(dropRate, hp < 0);
        }
      });
      const hit = dealDamage(s, e, dmg);
      if (hit) entry.hits.push(hit);
    }
  }
  a.gauge = Math.min(npCap(a), a.gauge + refund);
  entry.refund = refund;
  if (log && doomed.size && np.dmg) (log.events ??= []).push(`${nameOf(a)}: 즉사가 걸릴 수 있는 적 ${doomed.size}기에게서는 NP 회수를 세지 않음`);
  // 횟수제 버프는 공격할 때만 줄어든다(대미지 없는 보구는 그대로 둔다)
  if (np.dmg) for (const b of a.buffs) if (b.count > 0 && CONSUMED.has(b.t)) b.count--;
  // 보구로 공격한 뒤 붙는 상태(수영복 클로에 1스의 [원고 완성]): 횟수만큼만 붙는다
  if (np.dmg) for (const b of a.buffs.slice()) {
    if (b.t !== 'afterNp' || !b.d.an || b.count === 0) continue;
    a.buffs.push({ t: 'state', val: 0, turn: b.d.an.turn, count: b.d.an.count, d: { t: 'state', v: b.d.an.v } });
    if (b.count > 0) b.count--;
  }
  a.buffs = a.buffs.filter((b) => b.count !== 0);
  // 공격 뒤 발동하는 효과: 이번 공격으로 얻은 버프는 이번 공격의 횟수 소모와 무관하므로 그 뒤에 건다
  if (struck) { onAttack(s, a, np.card, true, 'a', struck); a.buffs = a.buffs.filter((b) => b.count !== 0); }
  // 다른 아군이 보구를 쓰면 소모한 NP에 비례해 NP가 차는 상태(솔로몬 2스): 소모 NP(%) × 레벨별 비율, 1% 미만은 버린다.
  // 이번 턴의 카드는 이미 골랐으므로 이렇게 찬 NP는 다음 턴부터 쓸 수 있다(보구 준비 여부는 쏘기 전에 가려 둔다).
  for (const x of s.actors) {
    if (x === a) continue;
    for (const b of x.buffs) {
      if (b.t !== 'npEcho' || !b.d.at || (b.d.co?.length && !b.d.co.some((t) => actorTraits(a).includes(t)))) continue;
      const rate = svAt(b.d.at.fn[0], b.val - 1).Value ?? 0;
      x.gauge = Math.min(npCap(x), x.gauge + Math.floor((spent * rate) / 100000) * 100);
    }
  }
  // 보구 효과로 얻은 스타는 다음 턴에 쓸 수 있다
  s.starsNext += s.stars - starsBefore;
  s.stars = starsBefore;
  if (log) {
    if (s.commandSearch && s.starsNext > nextBefore) entry.nextStars = s.starsNext - nextBefore;
    log.nps.push(entry);
    (log.ops ??= []).push(['n', slot(a), chain]);
  }
  for (const v of leaving) leave(s, v, log);
  if (toBack) leave(s, a, log, true);
  syncCond(s);
}

/** 전열에서 퇴장시키고 후열 선두를 그 자리에 들인다. 들어온 서번트는 다음 턴부터 행동한다. */
function leave(s: State, a: Actor, log?: TurnLog, toBack = false) {
  if (s.commandSearch) { s.hand = undefined; s.handLock = undefined; }
  const i = s.actors.indexOf(a);
  if (i < 0) return;
  const next = s.bench.shift();
  if (next) s.actors[i] = next; else s.actors.splice(i, 1);
  if (!log) return;
  // toBack: 죽는 것이 아니라 후열 맨 뒤로 물러난다. 계산에 넣지 않는 인연용 서번트가 그 앞에 서 있으므로 다시 나오지 않는 것으로 본다.
  if (toBack) (log.events ??= []).push(next ? `${nameOf(a)} 후열 맨 뒤로 이동 → ${nameOf(next)} 등장` : `${nameOf(a)} 후열 맨 뒤로 이동 → 후열 선두 서번트 등장`);
  else (log.events ??= []).push(next ? `${nameOf(a)} 퇴장 → ${nameOf(next)} 등장` : `${nameOf(a)} 퇴장`);
}

/** 적에게 무적을 거는 보구(오베론)는 같은 턴의 다른 보구를 막으므로 맨 뒤에 쏜다 */
const blocksLater = (a: Actor) => a.cfg.svt.np!.fn.some((f) => f.tg.startsWith('enemy') && f.b?.some((b) => b.t === 'invincible'));

/** 보구에 필요한 스타 수(없으면 0) */
const needStar = (a: Actor) => a.cfg.svt.np?.needStar ?? 0;
/** 카드를 고르는 시점에 보구를 쓸 수 있는가: NP 100% 이상, 스타 조건이 있으면 그만큼의 스타 */
const npReady = (s: State, a: Actor) => a.gauge >= 10000 && !npBlocked(a) && s.stars >= needStar(a) && hasVictim(s, a);
/** 다른 아군을 제물로 쓰는 보구(진궁)는 제물이 될 아군이 필드에 있어야 쓸 수 있다(영구수면 상태의 아군은 제물이 될 수 없다) */
const hasVictim = (s: State, a: Actor) => a.cfg.svt.np?.dies !== 'ally' || s.actors.some((x) => x !== a && !x.disabled);
/** 스턴이나 보구 봉인으로 이번 턴에 보구를 쓸 수 없다(스킬·보구의 디메리트) */
const npBlocked = (a: Actor) => a.buffs.some((b) => locksNp(b.d, a));
/** 카드 봉인 d가 a의 보구 카드를 막는가(Arts 봉인이면 Arts 보구를 쓸 수 없다) */
const sealsCard = (d: BuffDef, a: Actor) => !!a.cfg.svt.np && !!d.cs?.includes(CARD_TRAIT[a.cfg.svt.np.card]);
/** 스턴이나 스킬 봉인으로 이번 턴에 스킬을 쓸 수 없다 */
const skillBlocked = (a: Actor) => a.buffs.some((b) => b.t === 'stun' || b.t === 'sealSkill');
/** 보구를 막는 상태인가. who를 주면 카드 봉인은 who의 보구 카드가 그 종류일 때만 센다. */
const locksNp = (b: BuffDef, who?: Actor) => b.t === 'stun' || b.t === 'sealNp' || (b.t === 'sealCard' && (!who || sealsCard(b, who)));
const locksAny = (b: BuffDef) => locksNp(b);
/** 효과 f를 user가 target을 골라 썼을 때 who에게 걸리는가(제외 조건 ntv에 걸리는 대상은 뺀다) */
/** 대상에 따라 갈리는 스킬(패션립 3스, 하산 사바흐 2스)의 효과가 이 대상 선택에서 발동하는가 */
const branchOk = (f: Fn, user: Actor, target: Actor | undefined) => !(f.os && target !== user) && !(f.ns && target === user);
const covers = (f: Fn, user: Actor, target: Actor, who: Actor) => branchOk(f, user, target) && (f.tg === 'self' ? user === who : f.tg === 'ptOther' || f.tg === 'ptOtherFull' ? user !== who : f.tg === 'ptOne' ? target === who : f.tg === 'ptAll' || f.tg === 'ptFull') && !barred(f, who);
/** a가 약화 무효 등으로 상태 d를 막는가(막으면 횟수를 쓴다) */
const wardOf = (a: Actor, d: { v?: number[]; fc?: number }) => (d.fc || !d.v ? undefined : a.buffs.find((b) => b.t === 'avoidState' && b.count !== 0 && b.d.im?.some((t) => d.v!.includes(t))));
function warded(a: Actor, d: { v?: number[]; fc?: number }): boolean {
  const w = wardOf(a, d);
  if (!w) return false;
  if (w.count > 0) w.count--;
  return true;
}
/** who의 디메리트(특성 v)를 막아 주거나(shield: 약화 무효) 지워 주는(cleanse: 약화 해제) 지금 쓸 수 있는 스킬 */
function aidFor(s: State, who: Actor, v: number[], kind: 'shield' | 'cleanse', except?: SkillRef): SkillRef | undefined {
  return available(s).find((r) => !(except && r.a === except.a && r.i === except.i)
    && !skillFns(r).some((f) => f.b?.some(locksAny))
    && skillFns(r).some((f) => covers(f, r.a, who, who) && (kind === 'shield'
      ? !!f.b?.some((b) => b.t === 'avoidState' && b.im?.some((t) => v.includes(t)))
      : f.t === 'subState' && !!f.cl && !!f.tv?.some((t) => v.includes(t)))));
}
/**
 * 이 스킬을 쓰면 target이 이번 턴에 보구를 쓸 수 없게 되는가(자신을 스턴·보구 봉인하는 디메리트).
 * 이미 약화 무효가 걸려 있거나, 약화 무효·약화 해제 스킬을 쓸 수 있으면 막히지 않는다.
 */
function blocksNp(r: SkillRef, target: Actor, s?: State): boolean {
  for (const f of skillFns(r)) for (const b of f.b ?? []) {
    if (!locksNp(b, target) || !covers(f, r.a, target, target)) continue;
    if (!s || s.noAid || b.fc || !b.v) return true;
    if (wardOf(target, b) || aidFor(s, target, b.v, 'shield', r) || aidFor(s, target, b.v, 'cleanse', r)) continue;
    return true;
  }
  return false;
}
/** 스턴·보구 봉인이 걸린 a를 약화 해제 스킬로 풀어 준다(쓸 수 있는 것이 있을 때) */
function unblock(s: State, a: Actor, log?: TurnLog) {
  if (s.noAid || !npBlocked(a)) return;
  const v = a.buffs.filter((b) => locksNp(b.d, a) && !b.d.fc).flatMap((b) => b.d.v ?? []);
  if (a.buffs.some((b) => locksNp(b.d, a) && (b.d.fc || !b.d.v))) return; // 지울 수 없는 것이 섞여 있다
  const r = aidFor(s, a, v, 'cleanse');
  if (r) useSkill(s, r, a, log);
}
/** a가 스턴·보구 봉인으로 막혀 있고 풀어 줄 스킬도 없다 */
const stuck = (s: State, a: Actor) => npBlocked(a) && (s.noAid || a.buffs.some((b) => locksNp(b.d, a) && (b.d.fc || !b.d.v)) || !aidFor(s, a, a.buffs.filter((b) => locksNp(b.d, a)).flatMap((b) => b.d.v ?? []), 'cleanse'));

const dealers = (s: State) => s.actors.filter((a) => a.cfg.role === 'dealer' && canDeal(a.cfg.svt) && !a.disabled);

/** 준비된 딜러의 보구를 차례로 발동한다. 필드가 비면 남은 보구는 아낀다. */
function npPhase(s: State, log?: TurnLog) {
  // 보구는 카드를 고르는 시점에 NP가 100%여야 쓸 수 있다: 같은 턴에 먼저 나간 보구가 채워 준 NP로는 쏠 수 없다
  for (const a of dealers(s)) if (a.gauge >= 10000) unblock(s, a, log);
  const order = dealers(s).filter((a) => npReady(s, a)).sort((x, y) => Number(blocksLater(x)) - Number(blocksLater(y)));
  let chain = 0;
  for (const a of order) {
    // 앞선 보구의 제물이 되어 이미 퇴장했을 수 있다
    if (!s.actors.includes(a) || !alive(s).length) continue;
    fireNp(s, a, log, chain++);
  }
}
function wouldClear(s: State): boolean {
  const c = cloneState(s);
  npPhase(c);
  return !alive(c).length;
}

interface SkillRef { a: Actor; i: number }
const skillFns = (r: SkillRef) => r.a.cfg.svt.skills[r.i].fn;
const skillLvOf = (r: SkillRef) => r.a.cfg.skillLvs?.[r.i] ?? r.a.cfg.skillLv;
/** 스타가 모자라 지금은 쓸 수 없는 스킬인가 */
const starShort = (s: State, r: SkillRef) => s.stars < (r.a.cfg.svt.skills[r.i].minStar ?? 0);
function chargeFor(r: SkillRef, target: Actor, s?: State): number {
  if (blocksNp(r, target, s)) return 0; // NP를 채워도 이번 턴에는 보구를 쓸 수 없다
  // 스타가 모자라고, 스타를 주는 스킬도 남아 있지 않으면 이 스킬의 충전은 기대할 수 없다
  if (s && starShort(s, r) && !available(s).some((x) => givesStar(x))) return 0;
  let sum = 0;
  for (const fn of skillFns(r)) {
    if (fn.t !== 'gainNp' || !gateOpen(s, r.a, skillFns(r), fn) || !branchOk(fn, r.a, target)) continue;
    if (s && s.stars < (svAt(fn, skillLvOf(r) - 1).StarHigher ?? 0)) continue;
    const hit = fn.tg === 'self' ? r.a === target
      : fn.tg === 'ptAll' || fn.tg === 'ptFull' || fn.tg === 'ptOne' ? true
        : fn.tg === 'ptOther' || fn.tg === 'ptOtherFull' ? r.a !== target : false;
    if (hit) sum += svAt(fn, skillLvOf(r) - 1).Value ?? 0;
  }
  // 상태·대상의 수에 비례하는 충전(레이디 아발론 3스, 반 고흐 1스, 미유 2스)은 지금 상태에서 스킬을 써 본 결과로 어림한다
  if (s && skillFns(r).some((f) => COUNT_CHARGE.has(f.t))) {
    const c = cloneState(s);
    const ti = s.actors.indexOf(target), ui = s.actors.indexOf(r.a);
    const user = r.a === s.master ? c.master : c.actors[ui];
    if (ti < 0 || !user) return sum;
    const before = c.actors[ti].gauge, ran: boolean[] = [];
    skillFns(r).forEach((fn, fi) => { if (!fn.st && !gated(fn, ran)) ran[fi] = applyFn(c, user, fn, skillLvOf(r) - 1, c.actors[ti]); });
    return Math.max(0, c.actors[ti].gauge - before);
  }
  return sum;
}
const COUNT_CHARGE = new Set(['gainNpBuffIndividualSum', 'gainNpIndividualSum', 'gainNpTargetSum']);
/** 매턴 다른 아군의 NP를 흡수하는 상태를 거는 스킬인가 */
const drains = (r: SkillRef) => skillFns(r).some((f) => f.b?.some((b) => b.t === 'turnEnd' && b.at?.fn.some((g) => g.t === 'absorbNp')));
const BUFFLIKE = new Set(['shortenSkill', 'addFieldChangeToField']);
// 매턴 스타 획득만 거는 효과는 버프로 치지 않는다(NP 충전이 함께 있는 스킬을 버프용으로 미리 써 버리거나, 보구를 지원 보구로 잘못 가리지 않도록)
const COMMAND_BUFFS = new Set(['upCriticaldamage', 'upStarweight', 'donotSelectCommandcard', 'upCriticalpoint', 'fixCommandcard', 'overwriteSvtCardType']);
const INERT = new Set(['regainStar', 'addMaxhp', 'overwriteClassRelation', 'overwriteBattleclass', 'pierceSubdamage', 'npForm', 'resistSub', ...COMMAND_BUFFS]);
// 아군에게 걸리는 독·화상·저주(디메리트)는 세는 용도의 표식일 뿐이다
const buffy = (f: Fn) => !!f.b && (!f.b.length || f.b.some((b) => !INERT.has(b.t) && !(b.t === 'reduceHp' && !f.tg.startsWith('enemy'))));
const hasBuff = (r: SkillRef) => skillFns(r).some((f) => buffy(f) || BUFFLIKE.has(f.t));
const CHARGE = new Set(['gainNp', 'gainNpBuffIndividualSum', 'gainNpIndividualSum', 'gainNpTargetSum', 'gainMultiplyNp', 'absorbNp']);
const shortens = (r: SkillRef) => skillFns(r).some((f) => f.t === 'shortenSkill');
const hasCharge = (r: SkillRef) => skillFns(r).some((f) => CHARGE.has(f.t));

// 보구 대미지·NP 회수에 영향을 주는 버프(아군에게 거는 것 / 적에게 거는 것)와 조건 없이 의미가 있는 버프
const ATT_BUFF = new Set(['upDamageIndividuality', 'upCommandall', 'downCommandall', 'upAtk', 'downAtk', 'upDamage', 'upNpdamage', 'downNpdamage', 'upDropnp', 'downDropnp', 'addDamage']);
const DEF_BUFF = new Set(['downDefence', 'upDefence', 'downDefenceNpdamage', 'upDefenceNpdamage', 'subSelfdamage', 'addSelfdamage', 'downDefencecommandall', 'addIndividuality', 'invincible', 'avoidance']);
const ANY_BUFF = new Set(['upDamageIndividualityActiveonly', 'buffRate', 'upChagetd', 'pierceDefence', 'addIndividuality', 'fieldIndividuality', 'regainNp', 'turnEnd', 'onAtk', 'turnStart', 'npEcho']);
const STATE_FN = new Set(['damageNpIndividualSum', 'damageNpStateIndividualFix', 'gainNpBuffIndividualSum', 'gainNpIndividualSum', 'gainNpTargetSum']);

// 편성마다 다시 훑지 않도록 서번트·마술예장·퀘스트별로 한 번만 계산해 둔다
interface Flags { stateful: boolean; dyn: boolean; evasive: boolean; chancy: boolean }
const flagsOf = (top: Fn[]): Flags => {
  // 공격 시 발동 효과 안의 효과도 함께 본다
  const fns = top.flatMap((f) => [f, ...(f.b ?? []).flatMap((b) => [...(b.at?.fn ?? []), ...(b.dl?.fn ?? [])])]);
  const buffs = fns.flatMap((f) => f.b ?? []);
  return {
    stateful: fns.some((f) => STATE_FN.has(f.t)) || buffs.some((b) => b.t === 'upDamageIndividualityActiveonly'),
    dyn: buffs.some((b) => b.t === 'addIndividuality'),
    evasive: buffs.some((b) => b.t === 'invincible' || b.t === 'avoidance'),
    chancy: fns.some((f) => !!f.b && !f.tg.startsWith('enemy') && (pickLv(f.sv, 9).Rate ?? 1000) < 1000 && f.b.some((b) => ATT_BUFF.has(b.t) || DEF_BUFF.has(b.t) || ANY_BUFF.has(b.t))),
  };
};
const svtFlags = new WeakMap<Servant, Flags>();
const mcFlags = new WeakMap<Skill[], Flags>();
const questFlags = new WeakMap<QuestData, { dyn: boolean; evasive: boolean; enemyTraits: Set<number> }>();
function skillCtx(front: ActorCfg[], quest: QuestData, mc: Skill[] | null | undefined): SkillCtx {
  let q = questFlags.get(quest);
  if (!q) {
    const cur = { dyn: false, evasive: false, enemyTraits: new Set<number>() };
    const scan = (e: EnemyDef) => {
      for (const x of e.traits) cur.enemyTraits.add(x);
      for (const p of e.passive ?? []) { if (p.t === 'invincible' || p.t === 'avoidance') cur.evasive = true; if (p.t === 'addIndividuality') cur.enemyTraits.add(p.val); }
      for (const c of e.call ?? []) scan(c);
      if (e.next) scan(e.next);
    };
    for (const w of quest.waves) for (const e of w) scan(e);
    for (const w of quest.waveCalls ?? []) for (const e of w) scan(e);
    questFlags.set(quest, (q = cur));
  }
  let stateful = false, dyn = q.dyn, evasive = q.evasive, chancy = false;
  const add = (f: Flags) => { stateful ||= f.stateful; dyn ||= f.dyn; evasive ||= f.evasive; chancy ||= f.chancy; };
  for (const c of front) {
    let f = svtFlags.get(c.svt);
    if (!f) svtFlags.set(c.svt, (f = flagsOf([...c.svt.skills.flatMap((sk) => sk.fn), ...(c.svt.np?.fn ?? []), ...c.svt.passive])));
    add(f);
    // 변신 전 모습으로 시작했으면 변신 뒤 모습의 스킬·보구도 함께 본다
    const to = formBase.get(c.svt) ?? npFormTo.get(c.svt) ?? (c.svt.npTo ? npToForm(c.svt) : c.svt.npNext ? npNextForm(c.svt) : undefined);
    if (to) add(flagsOf([...to.skills.flatMap((sk) => sk.fn), ...(to.np?.fn ?? [])]));
    // 성공률을 깎는 패시브가 있으면 성공률 UP 스킬이 의미를 가진다
    if (c.svt.aura?.length) chancy = true;
  }
  if (mc?.length) {
    let f = mcFlags.get(mc);
    if (!f) mcFlags.set(mc, (f = flagsOf(mc.flatMap((sk) => sk.fn))));
    add(f);
  }
  return { stateful, dynTraits: dyn, evasive, chancy, enemyTraits: q.enemyTraits };
}
/** 아군에게 거는 버프 d가 a의 보구에 적용될 수 있는가(카드 종류, 자신·적의 특성 조건) */
function buffFits(s: State, d: BuffDef, a: Actor): boolean {
  const np = a.cfg.svt.np;
  if (!np?.dmg || a.disabled) return false;
  if (d.cs?.length) {
    const cardIds = d.cs.filter(isCardTrait);
    if (cardIds.length && !cardIds.includes(CARD_TRAIT[np.card]) && !cardIds.includes(NP_CARD_TRAIT)) return false;
    if (!s.ctx.dynTraits) {
      const other = d.cs.filter((x) => !isCardTrait(x));
      if (other.length && !other.some((x) => a.cfg.svt.traits.includes(x))) return false;
    }
  }
  if (d.nco?.length) return true;
  if (d.all) return s.ctx.dynTraits || !d.co?.some((x) => !s.ctx.enemyTraits.has(x));
  return s.ctx.dynTraits || !d.co?.length || d.co.some((x) => s.ctx.enemyTraits.has(x));
}
/**
 * 이 스킬을 target을 대상으로 썼을 때 보구(대미지·NP)에 영향이 있는가.
 * 카드 종류가 맞지 않는 카드 버프, 이 퀘스트에 없는 적에 대한 특공, 무적이 없는데 쓰는 무적 관통,
 * 방어·회복처럼 계산에 들어가지 않는 효과만 있는 스킬은 쓰지 않는다.
 */
function useful(s: State, r: SkillRef, target: Actor): boolean {
  if (blocksNp(r, target, s)) return false;
  // 매턴 다른 아군의 NP를 흡수하는 스킬(아무르 1스)은 쓰는 쪽이 보구를 쏠 딜러일 때만 쓴다(다른 딜러의 NP를 깎는다)
  if (r.a !== target && drains(r)) return false;
  // 대상과 같은 클래스가 되는 스킬(카즈라드롭 3스)은 딜러 자신의 상성이 지금 필드의 적에게 나빠지면 쓰지 않는다
  if (r.a === target && skillFns(r).some((f) => f.tg === 'self' && f.b?.some((b) => b.t === 'overwriteBattleclass'))) {
    const to = pickEnemy(s)?.def.cls, rel = s.rel.classRelation;
    if (to && alive(s).some((e) => (rel[to]?.[e.def.cls] ?? 1000) < (rel[r.a.cfg.svt.cls]?.[e.def.cls] ?? 1000))) return false;
  }
  if (s.ctx.stateful) return true;
  const lv = skillLvOf(r) - 1;
  for (const fn of skillFns(r)) {
    if (!branchOk(fn, r.a, target)) continue;
    const rate = svAt(fn, lv).Rate;
    // 확률 효과는 실패로 본다(성공률 UP으로 확정이 된 아군 버프는 아래에서 따로 가린다)
    const chance = rate !== undefined && rate < 1000;
    if (chance && !fn.b) continue;
    if (!fn.b) { if (CHARGE.has(fn.t) || BUFFLIKE.has(fn.t)) return true; continue; }
    // 적에게 거는 약화는 '디버프 무조건 성공' 설정일 때만 걸린다(확률과 무관)
    if (fn.tg.startsWith('enemy')) { if (s.debuff && (rate ?? 1000) > 0 && fn.b.some((d) => DEF_BUFF.has(d.t))) return true; continue; }
    let rec = fn.tg === 'self' ? [r.a] : fn.tg === 'ptOne' ? [target]
      : fn.tg === 'ptAll' || fn.tg === 'ptFull' ? s.actors
        : fn.tg === 'ptOther' || fn.tg === 'ptOtherFull' ? s.actors.filter((a) => a !== r.a) : [];
    const g = grantRate(s, r.a, fn);
    if (chance || g < 0) rec = rec.filter((a) => (rate ?? 1000) + g + receiveRate(a, fn) >= 1000);
    if (!rec.length) continue;
    for (const d of fn.b) {
      if (ANY_BUFF.has(d.t) || (d.t === 'delay' && d.dl?.fx === 'fn')) return true;
      if (d.t === 'upGrantstate' || d.t === 'downTolerance') { if (s.ctx.chancy) return true; continue; }
      if (d.t === 'pierceInvincible' || d.t === 'breakAvoidance') { if (s.ctx.evasive && rec.some((a) => a.cfg.svt.np?.dmg)) return true; continue; }
      if (ATT_BUFF.has(d.t) && rec.some((a) => buffFits(s, d, a))) return true;
    }
  }
  return false;
}
/** 지금 쓸 수 있는 스킬 중 target의 보구에 도움이 되는 버프 스킬 */
const buffSkills = (s: State, target: Actor) => {
  // 스타를 소비하는 스킬(쿠쿨칸)을 쓸 수 있는데 스타가 모자라면, 스타를 주는 스킬도 쓸모가 있다
  const wantStar = s.actors.some((a) => !a.disabled && a.cfg.svt.skills.some((k, i) => !!k.star && a.cd[i] === 0 && s.stars < k.star));
  // 디메리트를 막거나 지우는 데 필요한 약화 무효·약화 해제 스킬은 버프용으로 먼저 써 버리지 않는다(필요한 때 끼워 쓴다)
  const all = available(s);
  const lockV = s.noAid ? [] : all.flatMap((r) => skillFns(r).flatMap((f) => (f.b ?? []).filter((b) => locksNp(b, target) && !b.fc && !!b.v && covers(f, r.a, target, target)).flatMap((b) => b.v!)));
  const aid = (r: SkillRef) => lockV.length > 0 && !skillFns(r).some((f) => f.b?.some(locksAny))
    && skillFns(r).some((f) => (f.t === 'subState' && !!f.cl && !!f.tv?.some((t) => lockV.includes(t))) || !!f.b?.some((b) => b.t === 'avoidState' && b.im?.some((t) => lockV.includes(t))));
  return all.filter((r) => !aid(r) && ((hasBuff(r) && useful(s, r, target)) || (wantStar && givesStar(r))));
};
const givesStar = (r: SkillRef) => skillFns(r).some((f) => f.t === 'gainStar' && !f.st);

function available(s: State): SkillRef[] {
  const out: SkillRef[] = [];
  // 앞 웨이브를 다른 딜러에게 맡길 때는 마술예장 스킬을 아껴 둔다(주 딜러의 마지막 웨이브에 쓴다)
  for (const a of s.master && !s.expendPhase ? [...s.actors, s.master] : s.actors) {
    if (a.disabled || skillBlocked(a)) continue;
    a.cfg.svt.skills.forEach((sk, i) => {
      if (a.cd[i] !== 0) return;
      const lv = a.cfg.skillLvs?.[i] ?? a.cfg.skillLv;
      const need = sk.needNp?.[Math.min(lv, sk.needNp.length) - 1] ?? 0; // NP가 모자라면 쓸 수 없는 스킬
      if (need && a.gauge < need * 100) return;
      out.push({ a, i });
    });
  }
  return out;
}
function useSkill(s: State, r: SkillRef, target: Actor, log?: TurnLog) {
  // 스킬을 쓰는 도중에 스턴·스킬 봉인이 걸린 서번트의 남은 스킬은 쓸 수 없다
  if (skillBlocked(r.a)) return;
  bpSync(s);
  const sk = r.a.cfg.svt.skills[r.i];
  // 스타가 모자라면 쓸 수 없는 스킬(확정으로 얻은 스타만 센다): 쓰려는 그때 스타를 주는 스킬을 먼저 끼워 쓰고, 그래도 모자라면 쓰지 않는다
  if (sk.minStar && !ensureStars(s, sk.minStar, target, log)) return;
  // 자신·대상의 보구를 막는 디메리트가 있는 스킬: 쓸 수 있는 약화 무효를 먼저 걸고, 걸린 뒤에는 약화 해제로 푼다
  const locked = s.noAid ? [] : [...new Set([target, r.a])].filter((who) => who !== s.master && !!who.cfg.svt.np?.dmg && sk.fn.some((f) => covers(f, r.a, target, who) && f.b?.some((b) => locksNp(b, who) && !b.fc && !!b.v)));
  for (const who of locked) for (const f of sk.fn) for (const b of f.b ?? []) {
    if (!locksNp(b, who) || b.fc || !b.v || !covers(f, r.a, target, who) || wardOf(who, b)) continue;
    const sh = aidFor(s, who, b.v, 'shield', r);
    if (sh) useSkill(s, sh, who, log);
  }
  const lv = skillLvOf(r);
  // 스타를 소비하는 추가 효과: 스타가 충분하면 소비하고 붙인다
  const beforeStars = s.stars;
  const pay = !!sk.star && s.stars >= sk.star;
  if (pay) s.stars -= sk.star!;
  if (sk.loseStar) s.stars = Math.max(0, s.stars - sk.loseStar);
  const ran: boolean[] = [];
  syncCond(s);
  if (s.commandSearch && sk.fn.some((f) => f.t === 'cardReset' && !f.st)) {
    for (const a of s.actors) a.buffs = a.buffs.filter((b) => b.t !== 'donotSelectCommandcard');
  }
  // nth: 그 스킬을 n번째로 쓸 때만 들어가는 효과(베니엔마(버서커) 1스의 배식 효과)
  const nth = ((r.a.uses ??= [])[r.i] = (r.a.uses[r.i] ?? 0) + 1);
  sk.fn.forEach((fn, fi) => { if ((!fn.st || pay) && (!fn.nth || fn.nth === nth) && !gated(fn, ran)) ran[fi] = applyFn(s, r.a, fn, lv - 1, target); });
  syncCond(s);
  r.a.cd[r.i] = sk.cd[Math.min(lv, sk.cd.length) - 1];
  // 어펜드 스킬 5(스킬 재장전): 스킬마다 처음 쓸 때 쿨타임 1 감소
  if (r.a.reload > 0 && !r.a.reloaded[r.i]) { r.a.cd[r.i] = Math.max(0, r.a.cd[r.i] - 1); r.a.reload--; r.a.reloaded[r.i] = true; }
  s.used++;
  // 게이지(에레쉬키갈의 호감도): 자신의 스킬 사용, 그 턴에 누구보다 먼저 쓴 스킬, 마술예장 스킬의 대상(오더 체인지 제외)
  if (bpOwn(r.a)) r.a.bp = (r.a.bp ?? 0) + r.a.cfg.svt.bp!.skill + (s.turnSkills ? 0 : r.a.cfg.svt.bp!.first);
  if (r.a === s.master && !sk.fn.some((f) => f.t === 'replaceMember')) {
    for (const a of s.actors) if (bpOwn(a) && sk.fn.some((f) => f.tg === 'ptAll' || f.tg === 'ptFull' || (f.tg === 'ptOne' && target === a))) a.bp = (a.bp ?? 0) + a.cfg.svt.bp!.mc;
  }
  s.turnSkills = (s.turnSkills ?? 0) + 1;
  const needsTarget = sk.fn.some((f) => f.tg === 'ptOne' || f.tg === 'ptOneOther');
  log?.skills.push({ who: nameOf(r.a), skill: sk === COMMAND_SPELL ? sk.name : `${sk.name}(${r.i + 1}스)`, target: needsTarget ? nameOf(target) : undefined,
    ...(s.commandSearch && s.stars !== beforeStars ? { starDelta: s.stars - beforeStars, starLevel: lv } : {}) });
  if (log) (log.ops ??= []).push(['s', slot(r.a), r.i, slot(target)]);
  for (const who of locked) unblock(s, who, log);
}

/** 낭비가 가장 적은 NP 충전 스킬 조합으로 대상의 게이지를 100%까지 채운다. */
function ensureCharge(s: State, d: Actor, log?: TurnLog, preferSelf = false): boolean {
  if (stuck(s, d)) return false; // 스턴·보구 봉인 중에는 채워도 쏠 수 없다
  const need = 10000 - d.gauge;
  if (need <= 0) return true;
  const cands = available(s).map((r) => ({ r, c: chargeFor(r, d, s) })).filter((x) => x.c > 0).slice(0, 10);
  // 자신의 충전만으로 충분하면 일부가 넘치더라도 다른 서번트의 버프·패 고정 스킬을 보존한다.
  if (preferSelf) {
    const own = cands.filter(({ r, c }) => r.a === d && c >= need && !rigsHand(r.a.cfg.svt.skills[r.i]));
    if (own.length) {
      useSkill(s, own.sort((a, b) => a.c - b.c)[0].r, d, log);
      return d.gauge >= 10000;
    }
  }
  let bestMask = -1, bestSum = Infinity, bestN = Infinity;
  for (let mask = 1; mask < 1 << cands.length; mask++) {
    let sum = 0, n = 0;
    for (let i = 0; i < cands.length; i++) if (mask & (1 << i)) { sum += cands[i].c; n++; }
    if (sum >= need && (sum < bestSum || (sum === bestSum && n < bestN))) { bestMask = mask; bestSum = sum; bestN = n; }
  }
  if (bestMask < 0) return false;
  const chosen = cands.filter((_, i) => bestMask & (1 << i)).map((x) => x.r);
  chosen.sort((x, y) => Number(y.a === d) - Number(x.a === d)); // 딜러 본인 스킬 먼저(쿨타임 단축 효과를 살리기 위해)
  for (const r of chosen) useSkill(s, r, d, log);
  return true;
}

function reachable(s: State, d: Actor): boolean {
  if (stuck(s, d)) return false;
  if (needStar(d) && s.stars + available(s).reduce((sum, r) => sum + starsFor(s, r), 0) < needStar(d)) return false;
  return d.gauge + available(s).reduce((sum, r) => sum + chargeFor(r, d, s), 0) >= 10000;
}

/** 이 스킬을 지금 쓰면 확정으로 얻는 스타 수 */
function starsFor(s: State, r: SkillRef): number {
  if (!skillFns(r).some((f) => f.t === 'gainStar')) return 0;
  const c = cloneState(s);
  const a = r.a === s.master ? c.master! : c.actors[s.actors.indexOf(r.a)];
  const before = c.stars;
  for (const fn of skillFns(r)) if (fn.t === 'gainStar' && fn.on === undefined) applyFn(c, a, fn, skillLvOf(r) - 1, a);
  return c.stars - before;
}
/** 스타가 need개가 될 때까지 스타를 주는 스킬을 쓴다(많이 주는 것부터). 채우지 못하면 false. */
function ensureStars(s: State, need: number, target: Actor, log?: TurnLog): boolean {
  if (s.stars >= need) return true;
  const cands = available(s).filter((r) => !r.a.cfg.svt.skills[r.i].minStar).map((r) => ({ r, n: starsFor(s, r) })).filter((x) => x.n > 0).sort((x, y) => y.n - x.n);
  if (s.stars + cands.reduce((n, x) => n + x.n, 0) < need) return false;
  for (const x of cands) { if (s.stars >= need) break; if (finOk(s, x.r, target)) useSkill(s, x.r, target, log); }
  return s.stars >= need;
}

/**
 * 대상을 턴 종료 후 행동 불능으로 만드는 스킬(오베론의 꿈의 끝)을 지금 써도 되는가.
 * 마지막 웨이브이거나, 대상이 어차피 이번 보구로 퇴장하는 서번트일 때만 쓴다.
 */
function finOk(s: State, r: SkillRef, target: Actor): boolean {
  if (!r.a.cfg.svt.skills[r.i].fin) return true;
  return s.wave >= s.quest.waves.length - 1 || target.cfg.svt.np?.dies === 'self' || s.expend === target;
}

/**
 * 오더 체인지: 내보내기로 정한 서번트의 스킬을 모두 쓴 뒤 후열 선두와 바꾼다.
 * 들어온 서번트는 같은 턴에 바로 스킬을 쓸 수 있다.
 */
function orderChange(s: State, log: TurnLog) {
  const m = s.master;
  if (!m || !s.bench.length) return;
  const oc = m.cfg.svt.skills.findIndex((sk) => sk.fn.some((f) => f.t === 'replaceMember'));
  if (oc < 0 || m.cd[oc] !== 0) return;
  const out = s.actors.find((a) => a.cfg.swapOut && !a.disabled);
  if (!out) return;
  const target = dealers(s)[0] ?? s.actors.find((a) => a !== out) ?? out;
  for (const r of available(s)) if (r.a === out && finOk(s, r, target) && r.a.cfg.svt.skills[r.i].fn.length) useSkill(s, r, target, log);
  swapOut(s, log);
}
/** 오더 체인지의 교체: 내보내기로 정한 서번트를 후열 선두와 바꾼다. 할 수 없으면 false. */
function swapOut(s: State, log: TurnLog): boolean {
  const m = s.master;
  const oc = m ? m.cfg.svt.skills.findIndex((sk) => sk.fn.some((f) => f.t === 'replaceMember')) : -1;
  const out = s.actors.find((a) => a.cfg.swapOut && !a.disabled);
  if (!m || oc < 0 || m.cd[oc] !== 0 || !out || !s.bench.length) return false;
  const next = s.bench.shift()!;
  s.actors[s.actors.indexOf(out)] = next;
  if (s.commandSearch) {
    s.hand = s.hand === slot(out) && !s.handLock ? slot(next) : undefined;
    s.handLock = undefined;
  }
  s.bench.push(out);
  const sk = m.cfg.svt.skills[oc];
  m.cd[oc] = sk.cd[Math.min(10, sk.cd.length) - 1];
  (log.events ??= []).push(`오더 체인지: ${nameOf(out)}의 스킬을 쓴 뒤 ${nameOf(next)}와(과) 교체`);
  (log.ops ??= []).push(['x']);
  return true;
}

/** 스킬이 대상 c에게 쓸모가 있는가: 남의 자기 전용 스킬은 c에게 아무 효과가 없다 */
const helps = (r: SkillRef, c: Actor) => r.a === c || skillFns(r).some((f) => f.tg !== 'self');

/** c 혼자 보구를 쏴서 지금 필드를 비울 수 있는가 */
function clearsAlone(s: State, i: number): boolean {
  const c = cloneState(s);
  unblock(c, c.actors[i]);
  if (c.actors[i].gauge < 10000 || npBlocked(c.actors[i]) || !hasVictim(c, c.actors[i])) return false;
  fireNp(c, c.actors[i]);
  return !alive(c).length;
}
/** i번 딜러 혼자 이번 웨이브를 정리하도록 NP를 채우고, 모자라면 버프를 하나씩 건다. 성공 여부를 돌려준다. */
function prepareSolo(s: State, i: number, expendable: boolean, log?: TurnLog): boolean {
  const c = s.actors[i];
  s.expend = expendable ? c : null;
  s.expendPhase = true;
  if (!ensureCharge(s, c, log)) { s.expend = null; s.expendPhase = false; return false; }
  for (let pass = 0; pass < 2 && !clearsAlone(s, i); pass++) {
    // 행동 불능을 부르는 스킬은 맨 마지막에, NP 충전이 딸린 버프는 그 앞에 쓴다(충전은 뒤 웨이브에도 쓸모가 있다)
    const list = buffSkills(s, c).filter((r) => helps(r, c) && finOk(s, r, c))
      .sort((x, y) => Number(!!x.a.cfg.svt.skills[x.i].fin) - Number(!!y.a.cfg.svt.skills[y.i].fin) || Number(hasCharge(x)) - Number(hasCharge(y)) || Number(y.a === c) - Number(x.a === c));
    for (const r of list) { if (clearsAlone(s, i)) break; useSkill(s, r, c, log); }
  }
  const ok = clearsAlone(s, i);
  s.expend = null;
  s.expendPhase = false;
  return ok;
}
/**
 * 웨이브 분담: 마지막 웨이브가 아니면 주 딜러를 아끼고, 다른 딜러 중 스킬을 가장 적게 쓰고 정리할 수 있는 쪽이 보구를 쏜다.
 * 누구도 혼자 정리하지 못하면 false를 돌려주고 평소 운용으로 넘어간다.
 */
function playRelay(s: State, log: TurnLog): boolean {
  const lastWave = s.quest.waves.length - 1;
  const main = s.actors.find((a) => a.cfg.main && !a.disabled);
  if (!main || s.wave >= lastWave) return false;
  // 다음이 마지막 웨이브면 이번에 쏘는 딜러는 더 쓸 일이 없다
  const expendable = s.wave === lastWave - 1;
  let best = -1, bestCost = Infinity;
  for (const d of dealers(s)) {
    if (d === main) continue;
    const i = s.actors.indexOf(d);
    const c = cloneState(s);
    if (!prepareSolo(c, i, expendable)) continue;
    // 스킬을 같은 만큼 쓴다면 약한 쪽이 먼저 쏜다: 앞 웨이브일수록 적이 약하므로 강한 쪽을 뒤 웨이브에 남긴다
    const cost = (c.used - s.used) * 1e6 + d.cfg.atk;
    if (cost < bestCost) { bestCost = cost; best = i; }
  }
  if (best < 0) return false;
  prepareSolo(s, best, expendable, log);
  fireNp(s, s.actors[best], log);
  return true;
}

/** 스킬을 쓰는 순서. 쿨타임 단축 스킬은 다른 스킬을 쓴 뒤에 써야 효과가 있으므로 맨 뒤로 보낸다. */
const skillOrder = (s: State, list: SkillRef[], d: Actor) => {
  const out = list.filter((r) => finOk(s, r, d));
  // 다른 스킬의 대상 조건이 되는 상태를 거는 스킬은 그 스킬보다 먼저 쓴다(테스카틀리포카: 근성을 거는 3스 → [근성] 상태 아군의 공격력을 올리는 1스)
  // 필드 특성을 조건으로 하는 스킬이 있으면 필드를 바꾸는 스킬을, 확률로 걸리는 버프가 있으면 강화 성공률 UP을 먼저 쓴다.
  const wants = out.flatMap((r) => stateNeeds(r.a.cfg.svt.skills[r.i]));
  const wantsField = out.some((r) => skillFns(r).some((f) => f.qtv?.length || f.b?.some((b) => b.si?.length)));
  const wantsRate = out.some((r) => hasChance(r.a.cfg.svt.skills[r.i]));
  // 스타를 소비하는 스킬이 있으면 스타를 주는 스킬을 먼저 쓴다
  const wantsStar = out.some((r) => !!r.a.cfg.svt.skills[r.i].star);
  const first = (r: SkillRef) => Number(
    (wants.length > 0 && stateGives(r.a.cfg.svt.skills[r.i]).some((t) => wants.includes(t)) && !stateNeeds(r.a.cfg.svt.skills[r.i]).length)
    || (wantsField && skillFns(r).some((f) => f.t === 'addFieldChangeToField' || f.b?.some((b) => b.t === 'fieldIndividuality')) && !skillFns(r).some((f) => f.qtv?.length))
    || (wantsRate && skillFns(r).some((f) => f.b?.some((b) => b.t === 'upGrantstate' || b.t === 'downTolerance')) && !hasChance(r.a.cfg.svt.skills[r.i]))
    || (wantsStar && givesStar(r) && !r.a.cfg.svt.skills[r.i].star));
  // 스킬 봉인을 거는 스킬(디메리트)은 다른 스킬을 다 쓴 뒤에 쓴다
  const seals = (r: SkillRef) => Number(skillFns(r).some((f) => f.b?.some((b) => b.t === 'sealSkill' || b.t === 'stun')));
  // 버프의 남은 턴을 늘리는 스킬(미코케르 1스)은 늘릴 버프를 건 뒤에 쓴다
  const extendsTurn = (r: SkillRef) => Number(skillFns(r).some((f) => f.t === 'extendBuffturn'));
  return out.sort((x, y) => seals(x) - seals(y) || first(y) - first(x) || extendsTurn(x) - extendsTurn(y) || Number(shortens(x)) - Number(shortens(y)) || Number(hasCharge(x)) - Number(hasCharge(y)) || Number(y.a === d) - Number(x.a === d));
};
const needsCache = new WeakMap<Skill, number[]>(), givesCache = new WeakMap<Skill, number[]>(), chanceCache = new WeakMap<Skill, boolean>();
/** 확률로 걸리는 버프가 있는 스킬인가 */
function hasChance(sk: Skill): boolean {
  let v = chanceCache.get(sk);
  if (v === undefined) chanceCache.set(sk, (v = sk.fn.some((f) => buffy(f) && !f.tg.startsWith('enemy') && (pickLv(f.sv, 9).Rate ?? 1000) < 1000))); // 적에게 거는 것은 확률이 아니라 설정으로 정한다
  return v;
}
/** 이 스킬의 효과가 대상에게 요구하는 특성·상태(개수를 세는 효과의 목록은 조건이 아니다) */
function stateNeeds(sk: Skill): number[] {
  let v = needsCache.get(sk);
  // 수를 세어 NP를 채우는 효과(미유 2스)는 세는 특성을 거는 스킬(미유 3스)이 먼저 나가야 한다
  if (!v) needsCache.set(sk, (v = sk.fn.flatMap((f) => [...(f.tv && ((!STATE_FN.has(f.t) && f.b) || COUNT_CHARGE.has(f.t)) ? f.tv : []), ...(f.b ?? []).flatMap((b) => b.si ?? [])])));
  return v;
}
/** 이 스킬이 거는 상태들의 특성 */
function stateGives(sk: Skill): number[] {
  let v = givesCache.get(sk);
  // 특성 부여(addIndividuality)가 주는 특성은 수치(Value)에 들어 있다
  if (!v) givesCache.set(sk, (v = sk.fn.flatMap((f) => (f.b ?? []).flatMap((b) => [...(b.v ?? []), ...(b.t === 'addIndividuality' ? [f.sv].flat().map((x) => x.Value ?? 0) : [])]))));
  return v;
}

/**
 * 변신 전 모습으로 시작한 서번트는 변신 스킬을 쓸 수 있는 대로 쓴다: 그 뒤의 버프 판단·보구 선택이 변신 뒤 보구를 기준으로 되게 한다.
 * (변신을 미루는 운용은 계산하지 않는다. 변신하지 않는 운용은 기본 모습으로 시작하는 쪽에서 따로 계산한다.)
 */
function openForms(s: State, log: TurnLog) {
  // 보구 종류를 바꾸는 스킬(에미야 3스 등)을 고른 운용이면, 이번 턴에 보구를 쏠 수 있을 때 그 스킬부터 쓴다:
  // 뒤따르는 버프의 판단(카드 종류가 맞는가)이 바뀐 보구를 기준으로 되게 한다.
  for (const a of s.actors) {
    if (a.disabled || !npFormTo.has(a.cfg.svt)) continue;
    const i = a.cfg.svt.skills.findIndex((k) => k.fn.some((f) => f.t === 'npForm'));
    if (i >= 0 && available(s).some((r) => r.a === a && r.i === i) && reachable(s, a)) useSkill(s, { a, i }, a, log);
  }
  for (const a of s.actors) {
    if (a.disabled || !formBase.has(a.cfg.svt)) continue;
    const i = a.cfg.svt.skills.findIndex((k) => k.fn.some((f) => f.t === 'transformServant'));
    if (i < 0 || !available(s).some((r) => r.a === a && r.i === i)) continue;
    // 변신하면 사라지는 특성(멜뤼진 제1단계의 [원탁의 기사])을 조건으로 하는 아군 버프(랜서 알트리아 2스)는 변신 전에 받아 둔다
    const to = formBase.get(a.cfg.svt)!;
    const lost = a.cfg.svt.traits.filter((t) => !to.traits.includes(t));
    if (lost.length) {
      for (const r of available(s)) {
        if (skillFns(r).some((f) => !f.tg.startsWith('enemy') && f.tg !== 'self' && !!f.b && f.tv?.some((t) => lost.includes(t)))) useSkill(s, r, a, log);
      }
    }
    useSkill(s, { a, i }, a, log);
  }
}
/**
 * 수를 세어 NP를 채우는 스킬(미유 2스: [이리야] 특성을 가진 대상의 수)이 있고, 세는 특성을 거는 스킬(미유 3스)을 먼저 써야 딜러의 NP가 100%에 닿을 때
 * 그 스킬을 먼저 쓴다. 이미 닿거나, 먼저 써도 닿지 않으면 쓰지 않는다.
 */
function primeCounts(s: State, log: TurnLog) {
  for (const d of dealers(s)) {
    if (reachable(s, d)) continue;
    const want = available(s).flatMap((r) => skillFns(r).filter((f) => COUNT_CHARGE.has(f.t)).flatMap((f) => f.tv ?? []));
    if (!want.length) return;
    for (const g of available(s)) {
      const sk = g.a.cfg.svt.skills[g.i];
      if (g.a === s.master || hasCharge(g) || !stateGives(sk).some((t) => want.includes(t)) || blocksNp(g, d, s) || !finOk(s, g, d)) continue;
      const c = cloneState(s);
      const ci = s.actors.indexOf(g.a), di = s.actors.indexOf(d);
      useSkill(c, { a: c.actors[ci], i: g.i }, c.actors[di]);
      if (reachable(c, c.actors[di])) { useSkill(s, g, d, log); break; }
    }
  }
}
function playTurn(s: State, mode: SimMode, log: TurnLog) {
  orderChange(s, log);
  openForms(s, log);
  primeCounts(s, log);
  if (mode === 'relay') {
    if (playRelay(s, log)) return;
    mode = 'eager'; // 마지막 웨이브(또는 분담 실패)는 버프를 몰아 쓴다
  }
  const ds = dealers(s).sort((x, y) => Number(!!y.cfg.main) - Number(!!x.cfg.main));
  if (!ds.length) return;
  const main = ds.find((d) => reachable(s, d));
  const order = (list: SkillRef[], d: Actor) => skillOrder(s, list, d);
  // 이번 턴에 쏠 수 있는 딜러의 보구가 전부 대미지 없는 준비용(아오코의 변신, 마슈의 보구 교체)이면
  // NP를 채우는 데 필요한 스킬만 쓰고 아군의 버프·충전은 대미지 보구를 쏘는 턴을 위해 아낀다.
  // 보구로 변신하는 서번트(아오코)는 쿨타임이 같은 자리끼리 이어지므로, 변신 뒤 그 자리의 스킬이 자신에게 필요 없는 것(NP를 내주는 스킬)일 때만 변신 전 스킬을 쓴다.
  const able = ds.filter((d) => reachable(s, d));
  if (able.length && able.every((d) => !d.cfg.svt.np?.dmg)) {
    for (const d of able) {
      if (d.cfg.svt.npTo) for (const r of order(available(s).filter((r) => r.a === d && !blocksNp(r, d, s) && !!d.cfg.svt.npTo!.skills[r.i]?.needNp), d)) useSkill(s, r, d, log);
      ensureCharge(s, d, log);
    }
    npPhase(s, log);
    return;
  }
  if (mode === 'eager' && main) {
    // 목록을 만든 뒤 앞선 스킬이 약화 무효를 써 버렸을 수 있으므로, 보구를 막는 디메리트는 쓰기 직전에 다시 가린다
    for (const r of order(buffSkills(s, main).filter((r) => !hasCharge(r) && !shortens(r)), main)) if (!blocksNp(r, main, s)) useSkill(s, r, main, log);
  }
  // 쿨타임 단축으로 같은 턴에 다시 쓸 수 있게 된 스킬이 있으면 한 번 더 돈다
  for (let pass = 0; pass < 3; pass++) {
    const before = s.used;
    for (const d of ds) {
      if (wouldClear(s)) break;
      ensureCharge(s, d, log);
    }
    const ready = ds.find((d) => d.gauge >= 10000 && !npBlocked(d));
    if (ready) {
      for (const r of order(buffSkills(s, ready), ready)) {
        if (wouldClear(s)) break;
        // 쿨타임 단축은 줄일 쿨타임이 있을 때만 쓴다
        if (shortens(r) && !skillFns(r).some((f) => buffy(f) || f.t !== 'shortenSkill') && !ready.cd.some((c) => c > 0) && !s.actors.some((a) => a !== ready && a.cd.some((c) => c > 0))) continue;
        if (blocksNp(r, ready, s)) continue;
        useSkill(s, r, ready, log);
      }
    }
    if (s.used === before) break;
  }
  npPhase(s, log);
}

/** 발동 효과 묶음을 보유자 a가 쓴 것으로 적용한다(앞 효과의 성공·실패 조건을 함께 판정한다) */
function runFns(s: State, a: Actor, fns: Fn[], lvIdx: number) {
  const done: boolean[] = [];
  fns.forEach((g, gi) => { if (!gated(g, done)) done[gi] = applyFn(s, a, g, lvIdx, a); });
}
function endTurn(s: State, log?: TurnLog): boolean {
  const dying: Actor[] = [];
  s.turnSkills = 0;
  s.hand = undefined;
  s.targetPos = undefined;
  const pendingHand: { actor: Actor; fns: Fn[]; lv: number }[] = [];
  syncCond(s);
  if (s.master) s.master.cd = s.master.cd.map((c) => Math.max(0, c - 1));
  // 턴 종료 시 발동하는 이득(아군 전체 NP 충전, 보구 위력 UP 등). 이때 걸린 버프도 아래에서 이번 턴분의 지속이 줄어든다(불리한 쪽).
  // 턴 종료 때 얻는 스타(발동 효과, 매턴 스타 획득 상태)는 다음 턴으로 넘어간다.
  const starsNow = s.stars;
  for (const a of s.actors.slice()) for (const b of a.buffs.slice()) {
    if (b.t === 'turnEnd' && b.d.at) { if (!b.d.at.hp || !s.enemyActed) runFns(s, a, b.d.at.fn, b.val - 1); }
    else if (b.t === 'regainStar' && b.val > 0) s.stars += b.val;
  }
  s.starsNext += s.stars - starsNow;
  s.stars = starsNow;
  s.enemyActed = true;
  // 매턴 커지는 버프(마왕 노부나가 1스, 앙리 마유 3스, 차차 3스): 턴이 지날 때마다 ParamAdd만큼, ParamMax까지
  const grow = (b: Buff) => { if (b.p?.ParamAdd) b.val = Math.min(b.p.ParamMax ?? Infinity, b.val + b.p.ParamAdd); };
  for (const a of s.actors) a.buffs.forEach(grow);
  for (const e of s.field) e.buffs.forEach(grow);
  for (const a of s.actors) {
    if (!a.fired && s.cardNp) a.gauge = Math.min(npCap(a), a.gauge + s.cardNp);
    a.fired = false;
    for (const b of a.buffs) if (b.t === 'regainNp') a.gauge = Math.min(npCap(a), a.gauge + b.val);
    // 턴 종료 시 발동하는 효과: NP 증감, 강화 해제 + 행동 불능(오베론의 꿈의 끝)
    let clear = false;
    for (const b of a.buffs) {
      if (b.t !== 'turnEnd' || !b.d.te) continue;
      for (const fx of b.d.te) {
        if (fx.t === 'gainNp') a.gauge = Math.min(npCap(a), a.gauge + (fx.v ?? 0));
        else if (fx.t === 'lossNp') a.gauge = Math.max(0, a.gauge - (fx.v ?? 0));
        else if (fx.t === 'clear') clear = true;
        else if (fx.t === 'disable') a.disabled = true;
      }
      if (b.count > 0) b.count--;
    }
    // 강화 해제: 패시브(무기한)만 남긴다
    if (clear) a.buffs = a.buffs.filter((b) => b.turn === -1 && b.count === -1 && b.t !== 'turnEnd');
    // 지연 발동 디메리트: 정해진 턴이 끝날 때 스턴(다음 턴부터 행동 불능)이나 즉사가 온다
    const due = a.buffs.filter((b) => b.t === 'delay' && b.turn === 1 && b.d.dl);
    for (const b of a.buffs) if (b.turn > 0) b.turn--;
    a.buffs = a.buffs.filter((b) => b.turn !== 0 && b.count !== 0);
    // 조건이 맞지 않아 꺼져 있는 버프도 턴은 흐른다
    if (a.cond) { for (const b of a.cond) if (b.turn > 0) b.turn--; a.cond = a.cond.filter((b) => b.turn !== 0); }
    // 보구 종류 변경 상태가 끝났으면 원래 보구로 돌아온다
    const back = npFormBack.get(a.cfg.svt);
    if (back && !a.buffs.some((b) => b.t === 'npForm')) swapSvt(a, back);
    for (const b of due) {
      if (b.d.dl!.fx === 'die') { if (!dying.includes(a)) dying.push(a); }
      // 지연 발동 이득: 이때 걸린 버프는 다음 턴부터 센다
      else if (b.d.dl!.fx === 'fn') {
        const fns = b.d.dl!.fn ?? [];
        const stars = s.stars;
        if (s.commandSearch) {
          const locks = fns.filter((f) => f.b?.some((x) => x.t === 'donotSelectCommandcard'));
          if (locks.length) pendingHand.push({ actor: a, fns: locks, lv: b.val - 1 });
          runFns(s, a, fns.filter((f) => !locks.includes(f)), b.val - 1);
          s.starsNext += s.stars - stars;
          s.stars = stars;
        } else runFns(s, a, fns, b.val - 1);
      }
      else if (!warded(a, b.d.dl!)) a.buffs.push({ t: 'stun', val: 0, turn: b.d.dl!.tl?.[Math.min(b.val, b.d.dl!.tl.length) - 1] ?? b.d.dl!.turn ?? 1, count: -1, d: { t: 'stun', v: b.d.dl!.v, fc: b.d.dl!.fc } });
    }
    a.cd = a.cd.map((c) => Math.max(0, c - 1));
  }
  for (const a of s.bench) a.cd = a.cd.map((c) => Math.max(0, c - 1));
  for (const a of dying) leave(s, a, log);
  if (s.handLock && s.actors.some((a) => slot(a) === s.handLock!.actor) &&
    s.actors.some((a) => slot(a) === s.handLock!.owner && a.buffs.some((b) => b.t === 'fixCommandcard'))) {
    s.hand = s.handLock.actor;
  } else s.handLock = undefined;
  // 다음 턴 카드 제한은 모든 전열 버프의 남은 턴을 줄인 뒤 걸어야 한다.
  for (const p of pendingHand) if (s.actors.includes(p.actor)) runFns(s, p.actor, p.fns, p.lv);
  if (pendingHand.length && s.handLock === undefined) s.hand = guaranteedHand(s);
  s.stars = s.starsNext;
  s.starsNext = 0;
  for (const f of s.fieldAdd) if (f.turn > 0) f.turn--;
  s.fieldAdd = s.fieldAdd.filter((f) => f.turn !== 0);
  s.field = s.field.filter((e) => !e.dead);
  for (const e of s.field) {
    e.brokenThisTurn = undefined;
    for (const b of e.buffs) if (b.turn > 0) b.turn--;
    e.buffs = e.buffs.filter((b) => b.turn !== 0);
  }
  refill(s);
  summon(s, true); // 플레이어 행동이 끝난 뒤 남은 적이 빈자리에 증원을 부른다
  if (!s.field.length) {
    s.wave++;
    if (s.wave >= s.quest.waves.length) return true;
    loadWave(s);
  }
  syncCond(s);
  // 턴 개시 시 발동하는 효과: 다음 턴의 필드가 정해진 뒤에 건다(횟수제)
  for (const a of s.actors.slice()) {
    for (const b of a.buffs.slice()) if (b.t === 'turnStart' && b.d.at && b.count !== 0) { runFns(s, a, b.d.at.fn, b.val - 1); if (b.count > 0) b.count--; }
    a.buffs = a.buffs.filter((b) => b.count !== 0);
  }
  return false;
}

/** 령주: 마스터 스킬처럼 다루되 한 번 쓰면 다시 돌아오지 않는다 */
export const COMMAND_SPELL_NAME = '령주 (NP 100%)';
const COMMAND_SPELL: Skill = { name: COMMAND_SPELL_NAME, cd: [999], fn: [{ t: 'gainNp', tg: 'ptOne', sv: { Rate: 1000, Value: 10000 } }] };

function masterActor(skills: Skill[]): Actor {
  const svt = { id: 0, no: 0, name: '마스터', cls: '', rarity: 0, cost: 0, attr: '', traits: [], atk: { 1: 0, max: 0, 100: 0, 120: 0 }, skills, np: null, passive: [], face: '' } as Servant;
  return { cfg: { svt, npLv: 1, skillLv: 10, atk: 0, startNp: 0, role: 'master' }, gauge: 0, buffs: [], cd: skills.map(() => 0), fired: false, reload: 0, reloaded: [] };
}

const SCORE_CARD = [4002, 4001, 4003]; // 버스터, 아츠, 퀵 카드 특성
const CE_CARD = { buster: 4002, arts: 4001, quick: 4003, extra: 4004 } as const;

// 선쿨타임이 있는 스킬은 그만큼 기다려야 쓸 수 있다
const mkActor = (cfg: ActorCfg): Actor => ({
  cfg, gauge: Math.min(npCap({ cfg }), cfg.startNp), buffs: [], fired: false, reload: cfg.reload ?? 0, reloaded: [],
  // 스타팅 멤버로 나오면 받는 게이지(에레쉬키갈의 호감도 +5)
  bp: cfg.svt.bp && !cfg.friend ? cfg.svt.bp.bond + (cfg.bench ? 0 : cfg.svt.bp.start) : 0,
  cd: cfg.svt.skills.map((sk, i) => { const lv = cfg.skillLvs?.[i] ?? cfg.skillLv; return sk.init?.[Math.min(lv, sk.init.length) - 1] ?? 0; }),
});

function initState(front: ActorCfg[], quest: QuestData, rel: Rel, opt: SimExtra & { roll: number }): State {
  const s: State = {
    actors: front.filter((c) => !c.bench).map(mkActor),
    bench: front.filter((c) => c.bench).map(mkActor),
    field: [], reserve: [], wave: 0, quest, rel, roll: opt.roll, killed: 0, broken: 0,
    master: opt.mc?.length || opt.commandSpell ? masterActor([...(opt.mc ?? []), ...(opt.commandSpell ? [COMMAND_SPELL] : [])]) : null, cardNp: opt.cardNp ?? 0, commandSearch: opt.commandSearch, debuff: !!opt.debuff, fieldAdd: [], used: 0, stars: 0, starsNext: 0, expend: null, ctx: null as unknown as SkillCtx,
  };
  s.ctx = skillCtx(front, quest, opt.mc);
  setLabels(front);
  for (const a of s.actors) applyPassive(s, a, a.cfg.svt.passive);
  for (const a of s.bench) applyPassive(s, a, a.cfg.svt.passive, false);
  for (const a of [...s.actors, ...s.bench]) {
    // 어펜드 3 공격 적성은 정해진 상대 클래스에만 적용되는 공격력 UP이다.
    const lv = a.cfg.append3Lv ?? 0;
    if (lv > 0) for (const fn of a.cfg.svt.append3?.attack ?? []) applyFn(s, a, fn, lv - 1, a);
    // 이벤트 예장의 공격 위력 UP(이벤트 특공): 조건 없이 전투 내내 걸린다
    if (a.cfg.power) applyFn(s, a, { t: 'addStateShort', tg: 'self', sv: { Rate: 1000, Turn: -1, Count: -1, Value: a.cfg.power }, b: [{ t: 'upDamage' }] }, 0, a);
    const permanent = (val: number | undefined, d: BuffDef) => {
      if (val) a.buffs.push({ t: d.t, val, turn: -1, count: -1, d });
    };
    const { append1Lv, append4Lv } = a.cfg;
    if (append1Lv) permanent(300 + 20 * (append1Lv === 10 ? 10 : append1Lv - 1), { t: 'upCommandall', cs: [4004] });
    if (append4Lv) permanent(200 + 10 * (append4Lv === 10 ? 10 : append4Lv - 1), { t: 'upCriticaldamage' });
    const ce = a.cfg.ceBuffs;
    if (ce) {
      for (const color of Object.keys(CE_CARD) as (keyof typeof CE_CARD)[]) permanent(ce[color], { t: 'upCommandall', cs: [CE_CARD[color]] });
      permanent(ce.attack, { t: 'upAtk' });
      permanent(ce.npDamage, { t: 'upNpdamage', v: [3030] });
      permanent(ce.critical, { t: 'upCriticaldamage' });
      permanent(ce.npGain, { t: 'upDropnp' });
      permanent(ce.turnNp, { t: 'regainNp' });
      for (const b of ce.special ?? []) permanent(b.value, { t: b.active ? 'upDamageIndividualityActiveonly' : 'upDamage', co: b.traits });
    }
  }
  // 버프 부여 성공률을 깎는 패시브는 전투가 시작된 뒤에 쓰는 스킬·보구부터 적용한다(위의 패시브 부여에는 걸지 않는다)
  s.auraOn = true;
  // 클래스 스코어: 그 클래스 서번트에게 전투 내내 걸리는 카드 위력·보구 위력 UP
  for (const a of [...s.actors, ...s.bench]) {
    const sc = (a.cfg.npc ? undefined : a.cfg.friend ? opt.friendScore : opt.score)?.[a.cfg.svt.cls];
    if (!sc) continue;
    SCORE_CARD.forEach((card, i) => { if (sc[i]) a.buffs.push({ t: 'upCommandatk', val: sc[i], turn: -1, count: -1, d: { t: 'upCommandatk', cs: [card] } }); });
    if (sc[3]) a.buffs.push({ t: 'upNpdamage', val: sc[3], turn: -1, count: -1, d: { t: 'upNpdamage' } });
    if (s.commandSearch) {
      const scoreBuff = (t: string, val: number | undefined, card?: number) => {
        if (val) a.buffs.push({ t, val, turn: -1, count: -1, d: { t, cs: card === undefined ? undefined : [card] } });
      };
      SCORE_CARD.forEach((card, i) => scoreBuff('upCriticaldamage', sc[i + 4], card));
      scoreBuff('upCriticaldamage', sc[7]);
      scoreBuff('upCriticalpoint', sc[8]);
      scoreBuff('upCommandall', sc[9], 4004);
    }
  }
  // 여기까지 걸린 것은 전투 내내 유지되고 해제되지 않는다(패시브는 applyPassive가 표시했다)
  for (const a of [...s.actors, ...s.bench]) for (const b of a.buffs) b.perm ??= 'x';
  return s;
}
const countTotal = (quest: QuestData) => quest.waves.reduce((n, w) => n + w.length, 0);
const countBars = (quest: QuestData) => quest.waves.reduce((n, w) => n + w.reduce((m, e) => m + e.bars.length, 0), 0);

/** front: 편성 전체. bench 표시가 있는 서번트는 후열에서 시작한다. */
export function simulate(front: ActorCfg[], quest: QuestData, rel: Rel, opt: SimOptions): SimResult {
  const s = initState(front, quest, rel, opt);
  const total = countTotal(quest);
  const log: TurnLog[] = [];
  const bars = countBars(quest);
  if (!total) return { cleared: false, turns: 0, killed: 0, total, log, broken: 0, bars };
  loadWave(s);
  for (let turn = 1; turn <= opt.maxTurns; turn++) {
    const entry: TurnLog = { turn, wave: s.wave + 1, skills: [], nps: [] };
    playTurn(s, opt.mode, entry);
    log.push(entry);
    if (endTurn(s, entry)) return { cleared: true, turns: turn, killed: s.killed, total, log, broken: s.broken, bars };
  }
  return { cleared: false, turns: opt.maxTurns, killed: s.killed, total, log, broken: s.broken, bars };
}

// ---------------------------------------------------------------- 보구 계획 탐색
// 위의 운용 방침(lazy·eager·relay)은 "누가 언제 보구를 쏠지"를 정해진 규칙으로 고른다.
// 그 규칙으로 안 되는 편성은 턴마다 보구를 쏠 서번트의 조합을 하나씩 시도한다:
// 서포터의 보구(대미지 없는 버프·디버프 보구 포함), 한 턴에 보구 2~3개를 함께 쏘는 경우가 여기서 다뤄진다.

/** 보구를 쓸 수 있는 서번트. 대미지가 없는 보구는 효과가 하나라도 있을 때만. */
const hasUsableNp = (a: Actor) => !a.disabled && !!a.cfg.svt.np && (a.cfg.svt.np.dmg || a.cfg.svt.np.fn.length > 0);
/** 보구에 다른 아군을 돕는 효과(아군 버프·NP 충전, 적 디버프)가 있는가 */
const aidsOthers = (a: Actor) => a.cfg.svt.np!.fn.some((f) => !f.t.startsWith('damageNp') && f.tg !== 'self' && (buffy(f) || f.t === 'gainNp'));
/**
 * 같은 턴에 쏘는 보구의 순서: 대미지 없는 보구(버프·디버프) → 대미지 보구.
 * 대미지 보구끼리는 뒤따르는 보구를 돕는 쪽과 약한 쪽을 먼저, 주 딜러를 뒤에 둔다(뒤일수록 오버차지가 오른다).
 * 적에게 무적을 거는 보구(오베론)는 맨 뒤.
 */
function fireOrder(list: Actor[]): Actor[] {
  const key = (a: Actor) => (a.cfg.svt.np!.dmg ? 8 : 0) + (blocksLater(a) ? 4 : 0) + (a.cfg.main ? 2 : 0) + (aidsOthers(a) ? 0 : 1);
  return list.slice().sort((x, y) => key(x) - key(y) || x.cfg.atk - y.cfg.atk);
}
/** 계획한 보구를 순서대로 쏜다. 필드가 비면 남은 대미지 보구는 아낀다. */
function firePlan(s: State, plan: Actor[], log?: TurnLog) {
  let chain = 0;
  // 카드를 고르는 시점에 NP가 100%인 보구만 쏠 수 있다(같은 턴의 앞선 보구가 채워 준 NP는 소용없다)
  for (const a of plan) if (a.gauge >= 10000) unblock(s, a, log);
  for (const a of plan.filter((x) => npReady(s, x))) {
    if (!s.actors.includes(a)) continue;
    if (a.cfg.svt.np!.dmg && !alive(s).length) continue;
    fireNp(s, a, log, chain++);
  }
}
function planClears(s: State, idx: number[]): boolean {
  const c = cloneState(s);
  firePlan(c, idx.map((i) => c.actors[i]));
  return !alive(c).length;
}
function* permutations(a: number[]): Generator<number[]> {
  if (a.length <= 1) { yield a; return; }
  for (let i = 0; i < a.length; i++) for (const p of permutations([...a.slice(0, i), ...a.slice(i + 1)])) yield [a[i], ...p];
}
/** 계획한 서번트 전원의 NP를 채울 수 있는 충전 순서를 찾는다(없으면 null). 상태는 바꾸지 않는다. */
function chargeOrder(s: State, idx: number[]): number[] | null {
  if (idx.every((i) => s.actors[i].gauge >= 10000 && !npBlocked(s.actors[i]))) return idx;
  // 쓸 수 있는 충전을 다 합쳐도 모자라면 순서를 따질 것도 없다
  const plan = idx.map((i) => s.actors[i]);
  let need = 0, pool = 0;
  for (const a of plan) need += Math.max(0, 10000 - a.gauge);
  for (const r of available(s)) for (const fn of skillFns(r)) {
    if (fn.t !== 'gainNp' || !gateOpen(s, r.a, skillFns(r), fn)) continue;
    const v = svAt(fn, skillLvOf(r) - 1).Value ?? 0;
    if (fn.tg === 'ptOne') pool += v;
    else if (fn.tg === 'self') pool += plan.includes(r.a) ? v : 0;
    else if (fn.tg === 'ptAll' || fn.tg === 'ptFull') pool += v * plan.length;
    else if (fn.tg === 'ptOther' || fn.tg === 'ptOtherFull') pool += v * plan.filter((a) => a !== r.a).length;
  }
  if (pool < need) return null;
  for (const p of permutations(idx)) {
    const c = cloneState(s);
    if (p.every((i) => ensureCharge(c, c.actors[i]))) return p;
  }
  return null;
}
/**
 * 계획대로 한 턴을 진행한다: idx(쏘는 순서)의 서번트 전원의 NP를 채우고, 버프를 걸고, 보구를 쏜다.
 * eager면 충전이 없는 버프를 먼저 모두 쓰고, 아니면 이번 턴의 보구로 필드가 비워질 때까지만 쓴다.
 * allIn(뒤가 없는 마지막 웨이브)이면 아낄 이유가 없으므로 확인 없이 모두 쓴다. 버프를 남기고 멈췄으면 note.spared를 켠다.
 * 전원의 NP를 채우지 못하면 false.
 */
function playPlan(s: State, idx: number[], charge: number[], eager: boolean, allIn: boolean, log: TurnLog, note?: { spared: boolean }): boolean {
  openForms(s, log);
  const plan = idx.map((i) => s.actors[i]);
  const dmg = plan.filter((a) => a.cfg.svt.np!.dmg);
  // 대상을 고르는 버프는 가장 뒤에 쏘는 대미지 보구(주 딜러가 있으면 주 딜러)에게 준다
  const target = dmg.find((a) => a.cfg.main) ?? dmg[dmg.length - 1];
  if (eager && target) {
    for (const r of skillOrder(s, buffSkills(s, target).filter((r) => !hasCharge(r) && !shortens(r)), target)) if (!blocksNp(r, target, s)) useSkill(s, r, target, log);
  }
  for (let pass = 0; pass < 3; pass++) {
    const before = s.used;
    for (const i of charge) ensureCharge(s, s.actors[i], log);
    for (const a of plan) if (a.gauge >= 10000) unblock(s, a, log);
    if (target && plan.every((a) => a.gauge >= 10000 && !npBlocked(a))) {
      for (const r of skillOrder(s, buffSkills(s, target), target)) {
        if (!allIn && planClears(s, idx)) { if (note) note.spared = true; break; }
        if (shortens(r) && !skillFns(r).some((f) => buffy(f) || f.t !== 'shortenSkill') && !target.cd.some((c) => c > 0) && !s.actors.some((a) => a !== target && a.cd.some((c) => c > 0))) continue;
        useSkill(s, r, target, log);
      }
    }
    if (s.used === before) break;
  }
  if (!plan.every((a) => a.gauge >= 10000 && !npBlocked(a))) return false;
  // 스타가 있어야 쓸 수 있는 보구: 스타를 주는 스킬로 모자란 만큼 채운다
  const stars = Math.max(0, ...plan.map(needStar));
  if (stars && !ensureStars(s, stars, target ?? plan[0], log)) return false;
  firePlan(s, plan, log);
  return true;
}

/** 편성 하나에서 시도하는 턴 진행 수의 상한(대부분의 편성은 첫 턴에 쏠 보구가 없어 바로 끝난다) */
const PLAN_BUDGET = 80;

/**
 * 턴마다 보구를 쏠 서번트의 조합을 바꿔 가며 클리어되는 진행을 찾는다. 못 찾으면 null.
 * 먼저 웨이브 수만큼의 턴으로 찾고, 안 되면 턴 제한까지 늘려 찾는다.
 */
export function simulatePlan(front: ActorCfg[], quest: QuestData, rel: Rel, opt: SimExtra & { maxTurns: number; roll: number }): SimResult | null {
  if (opt.deadline !== undefined && performance.now() >= opt.deadline) return null;
  const total = countTotal(quest);
  if (!total) return null;
  const start = initState(front, quest, rel, opt);
  setLabels(front);
  loadWave(start);
  const waves = quest.waves.length, bars = countBars(quest);
  let budget = PLAN_BUDGET;
  const note = { spared: false };
  const go = (s: State, turn: number, limit: number, log: TurnLog[], pol: boolean): SimResult | null => {
    if (opt.deadline !== undefined && performance.now() >= opt.deadline) return null;
    const head: TurnLog = { turn, wave: s.wave + 1, skills: [], nps: [] };
    let base = s;
    if (s.master && s.bench.length && s.actors.some((a) => a.cfg.swapOut)) { base = cloneState(s); orderChange(base, head); }
    // 이번 턴에 웨이브를 끝내지 못해도 남은 턴으로 나머지 웨이브를 돌 수 있는가
    const slack = limit - turn >= waves - base.wave;
    const lastWave = base.wave >= waves - 1;
    const cand = base.actors.map((_, i) => i).filter((i) => hasUsableNp(base.actors[i]) && reachable(base, base.actors[i]));
    const isDmg = (i: number) => base.actors[i].cfg.svt.np!.dmg;
    const subsets: number[][] = [];
    for (let m = 1; m < 1 << cand.length; m++) {
      const sub = cand.filter((_, k) => m & (1 << k));
      if (sub.some(isDmg) || slack) subsets.push(sub);
    }
    // 보구를 적게 쓰는 조합부터. 마지막 웨이브가 아니면 주 딜러를 아끼는 조합을 먼저 본다.
    const mainIn = (sub: number[]) => Number(sub.some((i) => base.actors[i].cfg.main));
    subsets.sort((x, y) => x.length - y.length || (lastWave ? mainIn(y) - mainIn(x) : mainIn(x) - mainIn(y)));
    if (slack) subsets.push([]); // 보구 없이 턴을 넘긴다(쿨타임·평타 NP를 기다린다)
    const allIn = lastWave && !slack;
    for (const sub of subsets) {
      if (opt.deadline !== undefined && performance.now() >= opt.deadline) return null;
      const actors = fireOrder(sub.map((i) => base.actors[i]));
      const idx = actors.map((a) => base.actors.indexOf(a));
      const charge = idx.length === 1 ? idx : chargeOrder(base, idx);
      if (!charge) continue;
      // 첫 턴에서 운용 방침을 정한다: 버프를 아끼는 쪽을 먼저 보고, 실제로 아낀 버프가 있었을 때만 몰아 쓰는 쪽도 본다
      // (아낀 적이 없으면 두 방침이 같은 스킬을 쓰므로 다시 볼 필요가 없다)
      if (turn === 1) note.spared = false;
      for (const p of turn === 1 ? [false, true] : [pol]) {
        if (turn === 1 && p && !note.spared) break;
        const eager = p && sub.some(isDmg);
        if (--budget < 0) return null;
        const c = cloneState(base);
        const entry: TurnLog = { ...head, skills: head.skills.slice(), nps: [], events: head.events?.slice(), ops: head.ops?.slice() };
        if (!playPlan(c, idx, charge, eager, allIn, entry, note)) continue;
        const next = [...log, entry];
        if (endTurn(c, entry)) return { cleared: true, turns: turn, killed: c.killed, total, log: next, broken: c.broken, bars };
        if (limit - turn < waves - c.wave) continue;
        const r = go(c, turn + 1, limit, next, p);
        if (r || budget < 0) return r;
      }
    }
    return null;
  };
  const first = Math.min(opt.maxTurns, waves);
  const r1 = go(start, 1, first, [], false);
  if (r1 || budget < 0 || opt.maxTurns <= first) return r1;
  const r = go(start, 1, opt.maxTurns, [], false);
  if (!r) return null;
  // 탐색은 먼저 찾은 클리어를 돌려준다. 그래서 1턴에 보구를 쓰고 3턴에 끝내는 길이, 2턴에 끝나는 다른 길보다 먼저 잡힐 수 있다.
  // 클리어를 찾았는데 최단이 아닐 수 있으면, 턴 상한을 그보다 줄여서(따로 센 예산으로) 더 빠른 길이 있는지 본다.
  for (let limit = first + 1; limit < r.turns; limit++) {
    budget = PLAN_BUDGET;
    const q = go(start, 1, limit, [], false);
    if (q) return q;
  }
  return r;
}

// ---------------------------------------------------------------- 확정 커맨드 탐색

type Command = { actor: number; color: Card; np: boolean; crit?: boolean };
type FaceCard = Card | 'extra';
const FACE_DAMAGE = { buster: [1.5, 1.8, 2.1], arts: [1, 1.2, 1.4], quick: [0.8, 0.96, 1.12], extra: [1, 1, 1] };
const FACE_NP = { buster: [0, 0, 0], arts: [3, 4.5, 6], quick: [1, 1.5, 2], extra: [1, 1, 1] };
const FACE_STARS = { buster: [100, 150, 200], arts: [0, 0, 0], quick: [800, 1300, 1800], extra: [1000, 1000, 1000] };

function attackStarRate(a: Actor, e: Enemy, card: FaceCard, pos: number, cardMod: number, quickFirst: boolean, crit: boolean, np: boolean): number {
  const self = actorTraits(a), target = enemyTraits(e);
  const buff = a.buffs.reduce((n, b) => n + (b.t === 'upCriticalpoint' && attackerBuffApplies(b, self, card, target, np) ? b.val : 0), 0);
  return (a.cfg.svt.commands?.starGen ?? 0) + FACE_STARS[card][pos] * Math.max(0, 1 + cardMod) -
    Math.abs(e.def.starRate ?? 0) + buff + (quickFirst ? 200 : 0) + (crit ? 200 : 0);
}
const guaranteedStars = (rate: number, overkill: boolean) => Math.max(0, Math.min(3, Math.floor((rate + (overkill ? 300 : 0)) / 1000)));

function commandCrit(a: Actor, card: Card, stars: number): boolean {
  return stars >= 50 || (stars >= 30 && a.buffs.some((b) =>
    b.t === 'upStarweight' && b.d.cs?.includes(CARD_TRAIT[card]) && b.val >= 10000));
}

function fireCard(s: State, a: Actor, e: Enemy, card: FaceCard, pos: number, crit: boolean, firstBuster: boolean, firstArts: boolean, firstQuick: boolean, bChain: boolean, extra: number, log: TurnLog) {
  const beforeStars = s.stars;
  const field = alive(s);
  const spread = card === 'extra' && field.length > 1 && a.buffs.some((b) => b.t === 'overwriteSvtCardType' && b.val === 104);
  const targets = spread ? field : [e];
  onAttack(s, a, card, false, 'b', targets);
  syncCond(s);
  const pierce = a.buffs.some((b) => b.t === 'pierceInvincible');
  const sureHit = pierce || a.buffs.some((b) => b.t === 'breakAvoidance');
  const data = a.cfg.svt.commands;
  const hits = data?.hits[card] ?? [];
  const impacts: TurnLog['nps'][number]['hits'] = [];
  let refund = 0;
  for (const enemy of targets) {
    const m = mods(a, enemy, card, false, false);
    const [classAtk, affinity, attr] = attackMatchup(s, a, enemy);
    const blocked = enemy.brokenThisTurn || enemy.buffs.some((b) => (b.t === 'invincible' && !pierce) || (b.t === 'avoidance' && !sureHit));
    const dmg = blocked ? 0 : Math.max(0, Math.floor(
      a.cfg.atk * (FACE_DAMAGE[card][pos] * Math.max(0, 1 + m.card + m.cardAtk) + (firstBuster ? 0.5 : 0)) *
      classAtk * affinity * attr * 0.23 * Math.max(0, 1 + m.atk) * (crit ? 2 : 1) * extra *
      Math.max(0.001, 1 + m.power + (crit ? m.crit : 0)) * Math.max(0, 1 - m.sdef) * s.roll * (spread ? 0.5 : 1) +
      m.add + (bChain && card !== 'extra' ? a.cfg.atk * 0.2 : 0)));
    let hp = enemy.dead ? 0 : enemy.bars[0], dealt = 0;
    const perHit = (data?.gain[card] ?? 0) * (FACE_NP[card][pos] * (1 + m.card) + Number(firstArts)) *
      (enemy.def.tdRate / 1000) * Math.max(0, 1 + m.gain) * (crit ? 2 : 1);
    const starRate = attackStarRate(a, enemy, card, pos, m.card, firstQuick, crit, false);
    hits.forEach((pct, i) => {
      const damage = i === hits.length - 1 ? dmg - dealt : Math.floor(dmg * pct / 100);
      dealt += damage;
      hp -= damage;
      refund += hp < 0 ? Math.floor(Math.floor(perHit) * 1.5) : Math.floor(perHit);
      if (!blocked) s.starsNext += guaranteedStars(starRate, hp < 0);
    });
    const hit = dealDamage(s, enemy, dmg);
    if (hit) impacts.push(hit);
  }
  a.gauge = Math.min(npCap(a), a.gauge + refund);
  for (const b of a.buffs) if (b.count > 0 && (CONSUMED.has(b.t) || (crit && b.t === 'upCriticaldamage'))) b.count--;
  onAttack(s, a, card, false, 'a', targets);
  a.buffs = a.buffs.filter((b) => b.count !== 0);
  s.starsNext += s.stars - beforeStars;
  s.stars = beforeStars;
  const commands = (log.commands ??= []);
  log.attackOrder!.push({ kind: 'card', index: commands.length });
  commands.push({ who: nameOf(a), card, crit, hits: impacts });
}

/** 준비된 보구와 확정 패의 카드에서 중복을 뺀 모든 순서를 만든다. 같은 색은 실제 패의 장수까지만 고른다. */
function* commandOrders(nps: Command[], cards: Command[], counts: Map<Card, number>, current: Command[] = []): Generator<Command[]> {
  const free = 3 - current.length;
  if (free === 0) { if (!nps.length) yield current; return; }
  for (let i = 0; i < nps.length; i++) yield* commandOrders(nps.filter((_, j) => j !== i), cards, counts, [...current, nps[i]]);
  // 준비한 보구가 남은 슬롯을 모두 써야 하면 평타를 넣을 수 없다.
  if (free === nps.length) return;
  for (const card of cards) {
    const n = counts.get(card.color) ?? 0;
    if (!n) continue;
    counts.set(card.color, n - 1);
    yield* commandOrders(nps, cards, counts, [...current, card]);
    counts.set(card.color, n);
  }
}

function fireCommands(s: State, plan: Command[], pos: number, log: TurnLog, afterNp = false) {
  log.plan = { cards: plan, target: pos };
  const color = plan[0].color;
  const colors = new Set(plan.map((x) => x.color));
  const mighty = colors.size === 3, chain = plan.length === 3 && colors.size === 1;
  const brave = plan.length === 3 && plan.every((x) => x.actor === plan[0].actor);
  const ownActor = (id: number) => s.actors.find((a) => slot(a) === id && !a.disabled);
  let target = s.field.find((e) => e.pos === pos);
  let previous: number | undefined, prevNp = afterNp, oc = afterNp ? 1 : 0;
  if (!afterNp) {
    log.attackOrder = [];
    log.stars = Math.min(50, s.stars);
    log.target = target?.def.name;
  }
  for (let i = afterNp ? 1 : 0; i < plan.length; i++) {
    const x = plan[i];
    if (!alive(s).length) break;
    const a = ownActor(x.actor);
    if (!a) continue;
    if (!target || (target.dead && (x.np || prevNp || previous !== x.actor))) {
      target = alive(s).sort((l, r) => r.pos - l.pos)[0];
    }
    if (!target) break;
    if (x.np) {
      if (!npReady(s, a)) continue;
      s.targetPos = target.pos;
      log.attackOrder!.push({ kind: 'np', index: log.nps.length });
      fireNp(s, a, log, oc++);
    } else {
      fireCard(s, a, target, x.color, i, !!x.crit, mighty || color === 'buster', mighty || color === 'arts', mighty || color === 'quick', chain && color === 'buster', 1, log);
      oc = 0;
    }
    previous = x.actor;
    prevNp = x.np;
  }
  const braveActor = ownActor(plan[0].actor);
  if (brave && braveActor && alive(s).length) {
    const e = target && (!target.dead || !prevNp) ? target : alive(s).sort((l, r) => r.pos - l.pos)[0];
    if (e) fireCard(s, braveActor, e, 'extra', 0, false, mighty || color === 'buster', mighty || color === 'arts', mighty || color === 'quick', false, chain ? 3.5 : 2, log);
  }
  if (chain && color === 'quick') s.starsNext += 20;
  if (chain && color === 'arts') for (const id of new Set(plan.map((x) => x.actor))) {
    const a = ownActor(id);
    if (a) a.gauge = Math.min(npCap(a), a.gauge + 2000);
  }
}

const rigsHand = (sk: Skill) => sk.fn.some((f) => f.t === 'cardReset' ||
  f.b?.some((b) => b.dl?.fn?.some((g) => g.b?.some((x) => x.t === 'donotSelectCommandcard'))));
export const hasCommandControl = (s: Servant) => s.skills.some(rigsHand) || !!s.alt?.skills.some((k) => k && rigsHand(k));
export const canGiveCommandControl = (s: Servant) => {
  const targetAlly = (sk: Skill) => rigsHand(sk) && sk.fn.some((f) =>
    f.tg === 'ptOneOther' && f.b?.some((b) => b.t === 'donotSelectCommandcard'));
  return s.skills.some(targetAlly) || !!s.alt?.skills.some((k) => k && targetAlly(k));
};
// 단순 셔플이나 한 명만 제외하는 효과는 전열 세 명의 카드를 한 명에게 몰아주지 못한다.
export const canMonopolize = (s: Servant) => {
  const excludesOthers = (f: Fn) => f.tg === 'ptOther' && f.b?.some((b) => b.t === 'donotSelectCommandcard');
  const self = (sk: Skill) => rigsHand(sk) && sk.fn.some((f) => excludesOthers(f) || f.b?.some((b) => b.dl?.fn?.some(excludesOthers)));
  return canGiveCommandControl(s) || s.skills.some(self) || !!s.alt?.skills.some((k) => k && self(k));
};
export const keepsHand = (s: Servant) => s.skills.some((sk) => sk.fn.some((f) => f.b?.some((b) => b.t === 'fixCommandcard')));
export const canSupportCommands = (s: Servant) => hasCommandControl(s) || keepsHand(s);
const commandBuff = (t: string) => ['upAtk', 'upCommandall', 'upDamage', 'upCriticaldamage', 'upStarweight', 'upDropnp', 'upNpdamage', 'regainStar', 'upCriticalpoint'].includes(t);

function copyTurn(log: TurnLog): TurnLog {
  return { ...log, skills: log.skills.slice(), nps: [], events: log.events?.slice(), ops: log.ops?.slice() };
}

function prepareCommandBuffs(s: State, target: Actor, log: TurnLog, final: boolean, conserve: boolean) {
  for (const r of available(s)) {
    const sk = r.a.cfg.svt.skills[r.i];
    if (r.a.cd[r.i] !== 0 || rigsHand(sk) || (sk.fin && !final)) continue;
    // 초반에는 지속 버프만 쓰고 횟수제 버프와 마술예장을 남기는 경로도 본다.
    if (conserve && (r.a === s.master || skillFns(r).some((f) => {
      if (!f.b?.some((b) => commandBuff(b.t))) return false;
      const v = pickLv(f.sv, skillLvOf(r) - 1);
      return (s.hand === undefined && (v.Count ?? -1) > 0) || v.Turn === 1;
    }))) continue;
    const fit = skillFns(r).some((f) => f.tg.startsWith('enemy')
      ? final && s.debuff && f.b?.some((b) => DEF_BUFF.has(b.t))
      : covers(f, r.a, target, target) && f.b?.some((b) => commandBuff(b.t)));
    if (fit) useSkill(s, r, target, log);
  }
}

export function simulateCommands(front: ActorCfg[], quest: QuestData, rel: Rel, opt: SimExtra & { maxTurns: number; roll: number }): SimResult | null {
  if (!quest.waves.length || !front.some((a) => hasCommandControl(a.svt))) return null;
  // 보구 전담 역할만 바꿔 재시도할 때 커맨드 계산은 같다. 교체 대상 결정에는 역할이 필요하므로 제외한다.
  const cache = front.some((a) => a.swapOut) ? undefined : opt.commandMisses;
  const key = cache && JSON.stringify([opt.maxTurns, opt.mc && cache.id(opt.mc), opt.commandSpell,
    front.map(({ svt, role: _role, ...cfg }) => [cache.id(svt), cfg])]);
  if (key && cache?.keys.has(key)) return null;
  const start = initState(front, quest, rel, { ...opt, commandSearch: true, cardNp: 0 });
  loadWave(start);
  const total = countTotal(quest), bars = countBars(quest);
  let budget = 1800;
  function visit(s: State, turn: number, log: TurnLog[], usedCrit: boolean): SimResult | null {
    if (budget <= 0 || turn > opt.maxTurns || quest.waves.length - s.wave > opt.maxTurns - turn + 1) return null;
    if (opt.deadline !== undefined && performance.now() >= opt.deadline) return null;
    const head: TurnLog = { turn, wave: s.wave + 1, skills: [], nps: [], startStars: s.stars };
    const base = cloneState(s);
    openForms(base, head);
    if (base.master && base.bench.length && base.actors.some((a) => a.cfg.swapOut)) orderChange(base, head);
    const opts: { state: State; log: TurnLog; locked: boolean }[] = [];
    for (const r of available(base)) {
      if (!rigsHand(r.a.cfg.svt.skills[r.i])) continue;
      const idx = base.actors.indexOf(r.a);
      const targets = skillFns(r).some((f) => f.tg === 'ptOneOther' || f.tg === 'ptOne') ? base.actors.map((_, i) => i) : [idx];
      for (const i of targets) {
        const c = cloneState(base), entry = copyTurn(head);
        useSkill(c, { a: idx < 0 ? c.master! : c.actors[idx], i: r.i }, c.actors[i] ?? c.actors[0], entry);
        opts.push({ state: c, log: entry, locked: c.hand !== undefined });
      }
    }
    opts.sort((a, b) => Number(b.locked) - Number(a.locked));
    if (base.hand !== undefined) opts.unshift({ state: base, log: head, locked: true });
    else opts.splice(turn === 1 ? 0 : opts.length, 0, { state: base, log: head, locked: false });

    const nextStates = new Set<string>();
    for (const { state, log: actions } of opts) {
      const prepared = new Set<string>();
      const ready = state.actors.filter((a) => hasUsableNp(a) && reachable(state, a));
      const wanted: number[][] = [[]];
      for (let mask = 1; mask < 1 << ready.length; mask++) wanted.push(ready.filter((_, i) => mask & (1 << i)).map(slot));
      if (state.hand === undefined) wanted.shift();
      const final = state.wave === quest.waves.length - 1;
      const modes = !final && (state.hand === undefined || turn > 1) ? ['save', 'none', 'all'] : ['none', 'all'];
      // 패 고정만 먼저 쓰고 화력 버프는 남기거나, 현재 패를 쓰고 다음 독점 때 고정한다.
      const lock = state.hand !== undefined && !state.handLock && turn < opt.maxTurns
        ? available(state).find((r) => skillFns(r).some((f) => f.b?.some((b) => b.t === 'fixCommandcard'))) : undefined;
      if (lock) modes.push('lockOnly', 'buffOnly');
      for (const ids of wanted) for (const mode of modes) {
        const buffs = mode !== 'none' && mode !== 'lockOnly';
        if (--budget < 0) return null;
        const c = cloneState(state), entry = copyTurn(actions);
        if (lock && mode !== 'none' && mode !== 'buffOnly') {
          const owner = lock.a === state.master ? c.master! : c.actors[state.actors.indexOf(lock.a)];
          useSkill(c, { a: owner, i: lock.i }, owner, entry);
        }
        const attackers = [...new Set([c.hand, ...ids])].flatMap((id) => c.actors.filter((a) => slot(a) === id));
        if (buffs) for (const a of attackers) prepareCommandBuffs(c, a, entry, final, mode === 'save');
        if (!ids.every((id) => {
          const a = c.actors.find((x) => slot(x) === id);
          return !!a && ensureCharge(c, a, entry, mode === 'save') && (unblock(c, a, entry), npReady(c, a));
        })) continue;
        const a = c.actors.find((x) => slot(x) === c.hand && !x.disabled && !x.buffs.some((b) => b.t === 'stun' || b.t === 'sealCard'));
        const deck = a?.cfg.svt.commands?.deck;
        const nps: Command[] = c.actors.filter((a) => ids.includes(slot(a)) && npReady(c, a))
          .map((a) => ({ actor: slot(a), color: a.cfg.svt.np!.card, np: true }));
        if (nps.length !== ids.length) continue;
        const loads = deck ? [0, 30, 50] : [0];
        const tried = new Set<number>();
        for (const starGoal of loads) {
          if (starGoal <= c.stars && tried.has(c.stars)) continue;
          // 스타를 채우지 않는 경우 전투 직전까지는 읽기만 한다.
          const charged = starGoal ? cloneState(c) : c, prefix = starGoal ? copyTurn(entry) : entry;
          if (starGoal && !ensureStars(charged, starGoal, a ? charged.actors[c.actors.indexOf(a)] : charged.actors[0], prefix)) continue;
          if (tried.has(charged.stars)) continue;
          tried.add(charged.stars);
          // 버프를 쓰는 갈래와 아끼는 갈래에서 실제 스킬 사용 순서가 같으면 같은 공격을 시험한다.
          const preparation = JSON.stringify([ids, prefix.ops]);
          if (prepared.has(preparation)) continue;
          prepared.add(preparation);
          const cardActor = a && charged.actors.find((x) => slot(x) === slot(a));
          const counts = new Map<Card, number>();
          for (const color of deck ?? []) counts.set(color, (counts.get(color) ?? 0) + 1);
          const cards = cardActor && charged.hand === slot(cardActor)
            ? [...counts.keys()].map((color): Command => ({ actor: slot(cardActor), color, np: false, crit: commandCrit(cardActor, color, charged.stars) })) : [];
          const targets = alive(charged);
          // 같은 서번트의 연속 평타는 오버킬로 이어진다. 전체 공격 Extra는 예외.
          if (!nps.length && targets.length > 1 && quest.waves.length - charged.wave > opt.maxTurns - turn &&
            !cardActor?.buffs.some((b) => b.t === 'overwriteSvtCardType' || b.t === 'onAtk')) continue;
          const canCrit = cards.some((x) => x.crit);
          if (turn === opt.maxTurns && !usedCrit && (!canCrit || nps.length === 3)) continue;
          const plans = canCrit ? commandOrders(nps, cards, counts) : (function* () {
            if (nps.length) for (const order of permutations(nps.map((_, i) => i))) yield order.map((i) => nps[i]);
          })();
          const npActors = charged.actors.filter((x) => ids.includes(slot(x)));
          // 단일 공격만으로 남은 적 수를 채울 수 있는지 상한을 본다. 연속 평타는 한 대상만 친다.
          const mustClear = quest.waves.length - charged.wave > opt.maxTurns - turn;
          const singleOnly = mustClear && targets.length > 1 && !charged.actors.some((x) =>
            x.buffs.some((b) => b.t === 'overwriteSvtCardType' || b.t === 'onAtk'));
          const damageFns = singleOnly ? npActors.flatMap((x) => x.cfg.svt.np!.fn.filter((f) => f.t.startsWith('damageNp'))) : [];
          const limited = singleOnly && damageFns.every((f) => f.tg !== 'enemyAll') &&
            npActors.every((x) => x.cfg.svt.np!.fn.every((f) => !f.b?.some((b) => b.t === 'overwriteSvtCardType' || b.t === 'onAtk')));
          if (limited && !canCrit && damageFns.length < targets.length) continue;
          // 보구만 쏘고 전부 광역이면 지정 대상이 달라도 전투 결과가 같다.
          const areaOnly = !canCrit && targets.length > 1 && npActors.every((x) =>
            x.cfg.svt.np?.fn.every((f) => f.tg !== 'enemy' && !f.b?.some((b) => b.t === 'overwriteBattleclass' || b.t === 'onAtk') &&
              (!(f.t.startsWith('damageNp') || f.t === 'instantDeath') || f.tg === 'enemyAll')) &&
            !x.buffs.some((b) => b.t === 'onAtk'));
          if (areaOnly) targets.length = 1;
          // 첫 보구로 전멸하면 뒷카드는 실행되지 않는다. 아츠/퀵 체인 보상은 구분한다.
          const openings = canCrit && nps.length === 1
            ? new Map<number, { state: State; log: TurnLog; swept: Set<boolean> }>() : undefined;
          for (const plan of plans) {
            if (opt.deadline !== undefined && performance.now() >= opt.deadline) return null;
            if (limited && canCrit) {
              let hits = damageFns.length;
              for (let i = 0; i < plan.length; i++) if (!plan[i].np && (!i || plan[i - 1].np)) hits++;
              if (plan.at(-1)?.np && plan.every((x) => x.actor === plan[0].actor)) hits++; // 보구 직후 Extra는 재지정
              if (hits < targets.length) continue;
            }
            for (const target of targets) {
              // 첫 보구는 뒤에 고른 평타·체인의 영향을 받지 않는다. 대상별로 한 번만 실행한다.
              let opening = plan[0].np ? openings?.get(target.pos) : undefined;
              if (openings && plan[0].np) {
                if (!opening) {
                  const state = cloneState(charged), log = copyTurn(prefix);
                  fireCommands(state, [plan[0]], target.pos, log);
                  opening = { state, log, swept: new Set<boolean>() };
                  openings.set(target.pos, opening);
                }
                if (!opening.state.field.some((e) => !e.dead)) {
                  const bonus = plan[0].color !== 'buster' && plan.every((x) => x.color === plan[0].color);
                  if (opening.swept.has(bonus)) continue;
                  opening.swept.add(bonus);
                }
              }
              const battle = cloneState(opening?.state ?? charged), result = copyTurn(opening?.log ?? prefix);
              if (opening) {
                result.nps = opening.log.nps.slice();
                result.attackOrder = opening.log.attackOrder?.slice();
              }
              fireCommands(battle, plan, target.pos, result, !!opening);
              // 적이 남아 있으면 이번 웨이브는 그대로다. 웨이브 수만큼 턴이 안 남으면 진행할 수 없다.
              if (mustClear && battle.field.some((e) => !e.dead)) continue;
              const crit = usedCrit || !!result.commands?.some((c) => c.crit);
              const history = [...log, result];
              if (endTurn(battle, result)) {
                if (crit) return { cleared: true, turns: turn, killed: battle.killed, total, log: history, broken: battle.broken, bars };
                continue;
              }
              if (turn >= opt.maxTurns || quest.waves.length - battle.wave > opt.maxTurns - turn) continue;
              // 같은 턴 결과를 만드는 카드 순서는 이후 턴을 중복 탐색하지 않는다.
              const key = JSON.stringify([crit, battle.wave, battle.field.map((e) => [e.pos, e.bars, e.buffs]), battle.stars, battle.hand, battle.handLock, battle.master?.cd,
                battle.actors.map((a) => [slot(a), a.gauge, a.cd, a.buffs, a.disabled, a.uses, a.reload]), battle.bench.map(slot)]);
              if (nextStates.has(key)) continue;
              nextStates.add(key);
              const found = visit(battle, turn + 1, history, crit);
              if (found || budget <= 0) return found;
            }
          }
        }
      }
    }
    return null;
  }
  const found = visit(start, 1, [], false);
  if (!found && key && cache && (opt.deadline === undefined || performance.now() < opt.deadline)) {
    if (cache.keys.size >= 512) cache.keys.clear();
    cache.keys.add(key);
  }
  return found;
}

// ---------------------------------------------------------------- 필요 없는 스킬 빼기
// 찾은 진행은 '되는 한 가지'일 뿐이라 없어도 되는 스킬이 섞여 있다(버프를 몰아 쓰는 운용의 오버딜 등).
// 기록한 행동을 그대로 다시 재생할 수 있으므로, 스킬을 하나씩 빼고 재생해 봐서 그래도 같은 턴 안에 클리어되면 뺀다.

/** 턴별 행동 목록을 그대로 실행한다. 할 수 없는 행동이 있거나 클리어하지 못하면 null. */
interface ReplayTrace { turn: number; log: TurnLog[]; skill?: number; gauge?: number }
function replay(front: ActorCfg[], quest: QuestData, rel: Rel, opt: SimExtra & { roll: number }, script: Op[][], turns?: TurnLog[], failure?: ReplayTrace): SimResult | null {
  const s = initState(front, quest, rel, turns?.some((t) => t.plan) ? { ...opt, commandSearch: true, cardNp: 0 } : opt);
  s.noAid = true;
  const total = countTotal(quest), bars = countBars(quest);
  if (!total) return null;
  loadWave(s);
  const onField = (i: number) => (i < 0 ? s.master ?? undefined : s.actors.find((a) => slot(a) === i));
  const log: TurnLog[] = [];
  if (failure) { failure.log = log; failure.skill = failure.gauge = undefined; }
  for (let t = 0; t < script.length; t++) {
    const entry: TurnLog = { turn: t + 1, wave: s.wave + 1, skills: [], nps: [], startStars: s.stars };
    if (failure) failure.turn = t + 1;
    const plan = turns?.[t].plan;
    let picked = false; // 이 턴의 보구 카드를 골랐는가: 고르는 시점에 쏠 보구 전부의 NP가 100%여야 한다
    for (const op of script[t]) {
      if (plan && op[0] === 'n') continue;
      if (op[0] === 'n' && !picked) {
        picked = true;
        for (const o of script[t]) {
          if (o[0] !== 'n') continue;
          const x = onField(o[1]);
          if (x && !npReady(s, x)) {
            if (failure) failure.gauge = x.gauge;
            return null;
          }
        }
      }
      if (op[0] === 'x') { if (!swapOut(s, entry)) return null; continue; }
      const a = onField(op[1]);
      if (!a || a.disabled) return null;
      if (op[0] === 'n') {
        if (a.gauge < 10000 || npBlocked(a)) return null;
        if (a.cfg.svt.np!.dmg && !alive(s).length) continue;
        fireNp(s, a, entry, op[2]);
        continue;
      }
      const target = onField(op[3]) ?? a;
      if (!available(s).some((r) => r.a === a && r.i === op[2]) && !(a === s.master && a.cd[op[2]] === 0)) {
        if (failure) failure.skill = op[2] + 1;
        return null;
      }
      useSkill(s, { a, i: op[2] }, target, entry);
    }
    if (plan) {
      for (const x of plan.cards) {
        const a = onField(x.actor);
        if (!a || a.disabled) return null;
        if (x.np && !npReady(s, a)) {
          if (failure) failure.gauge = a.gauge;
          return null;
        }
        if (!x.np && (s.hand !== x.actor || (x.crit && !commandCrit(a, x.color, s.stars)))) return null;
      }
      fireCommands(s, plan.cards, plan.target, entry);
    }
    log.push(entry);
    if (endTurn(s, entry)) return { cleared: true, turns: t + 1, killed: s.killed, total, log, broken: s.broken, bars };
  }
  return null;
}

// 예장 NP를 보존하면서 같은 행동 순서로 육성 조합을 검증한다.
export function checkAppends(front: ActorCfg[], quest: QuestData, rel: Rel, opt: SimExtra & { roll: number },
  res: SimResult, trials: (AppendTrial[] | undefined)[]): SimResult {
  const jobs = trials.flatMap((list, slot) => (list ?? []).map((trial) => ({ ...trial, slot })))
    .filter(({ id, slot }) => {
      if (id === 3) return front[slot].svt.append3?.attack.length;
      if (id === 1 || id === 4) return res.log.some((t) => t.plan?.cards.some((x) => x.actor === slot && (id === 1 || x.crit)));
      return true;
    }).sort((a, b) => a.id - b.id);
  if (!jobs.length) return trials.some((x) => x?.length) ? { ...res, appendAdvice: [] } : res;
  const actors = (res.forms ? withForms(front, res.forms) : front).map((a) => ({ ...a }));
  const script = res.log.map((t) => t.ops ?? []);
  const failure: ReplayTrace = { turn: 0, log: [] };
  const run = () => replay(actors, quest, rel, opt, script, res.log, failure);
  const setLevel = ({ id, slot, level, value }: typeof jobs[number], lv: number) => {
    const a = actors[slot];
    const v = lv === level ? value : lv;
    if (id === 1) a.append1Lv = v;
    if (id === 2) a.startNp = front[slot].startNp - 2000 + (lv === level ? value : APPEND2[lv - 1] * 100);
    if (id === 3) a.append3Lv = v;
    if (id === 4) a.append4Lv = v;
    if (id === 5) a.reload = lv === level ? value : lv === 10 ? 3 : lv >= 6 ? 2 : 1;
  };
  const selected: typeof jobs = [];
  const advice: NonNullable<SimResult['appendAdvice']> = [];
  const verified = (r: SimResult) => ({ ...res, ...r, appendAdvice: advice });
  for (const job of jobs) setLevel(job, job.level);
  const actual = run();
  if (actual) return verified(actual);
  for (const job of jobs) setLevel(job, 10);
  let best = run();
  if (!best) return { ...res, appendUnverified: true };
  // 먼저 개방 수를 줄인 다음 남은 항목마다 낮은 레벨부터 확인한다.
  const needed = jobs.filter((job) => {
    setLevel(job, job.level);
    const result = run();
    if (result) { best = result; return false; }
    setLevel(job, 10);
    return true;
  });
  for (const job of needed) {
    const { slot, id, level, value } = job;
    const svt = actors[slot].svt;
    let to = 10;
    setLevel(job, level);
    const current = run();
    if (current) { best = current; continue; }
    for (let lv = Math.max(1, level + 1); lv < 10; lv++) {
      if (id === 5 && (lv !== 1 && lv !== 6 || (lv === 1 ? 1 : 2) <= value)) continue;
      if (id === 2 && APPEND2[lv - 1] * 100 <= value) continue;
      setLevel(job, lv);
      const result = run();
      if (result) { best = result; to = lv; break; }
    }
    setLevel(job, to);
    selected.push(job);
    advice.push({ name: svt.name, id, from: level, to, reason: '' });
  }
  // 최종 조합에서 해당 항목만 원래대로 되돌려 실제로 달라지는 턴을 찾는다.
  for (const [index, item] of advice.entries()) {
    const job = selected[index];
    setLevel(job, job.level);
    const without = run();
    if (without) {
      best = without;
      continue;
    }
    setLevel(job, item.to);
    const { turn, skill, gauge } = failure;
    if (job.id === 2) {
      const gap = gauge !== undefined && gauge < 10000 ? `보구 사용 시 NP가 ${(10000 - gauge) / 100}% 부족합니다.`
        : `${skill ? skill + '번 스킬' : '행동'}에 필요한 NP가 부족합니다.`;
      item.reason = `${turn}턴 ${gap} 시작 NP를 ${job.value / 100}%에서 ${APPEND2[item.to - 1]}%로 올립니다.`;
    } else if (job.id === 5) {
      const count = item.to === 10 ? 3 : item.to >= 6 ? 2 : 1;
      item.reason = `${turn}턴에 ${skill ? skill + '번 ' : ''}스킬을 다시 쓰려면 쿨타임을 1턴 줄여야 합니다. 재장전 ${count}회가 필요합니다.`;
    } else {
      const effect = job.id === 1 ? 'Extra 공격 성능' : job.id === 4 ? '크리티컬 위력' : actors[job.slot].svt.append3!.name;
      item.reason = `${effect} 강화가 필요합니다. 현재 레벨로는 ${res.turns}턴 내에 클리어할 수 없습니다.`;
      for (const t of best.log) {
        const prev = failure.log[t.turn - 1];
        if (!prev) break;
        const hits = (l: TurnLog) => [...l.nps, ...l.commands ?? []].flatMap((x) => x.hits);
        const before = hits(prev);
        const after = hits(t);
        const k = after.findIndex((h, k) => h.enemy === before[k]?.enemy && h.dmg > before[k].dmg);
        if (k < 0) continue;
        const old = before[k], diff = after[k];
        item.reason = `${effect} 강화로 ${t.turn}턴 ${diff.enemy} 대상 피해 증가 · ${old.dmg.toLocaleString()} → ${diff.dmg.toLocaleString()}`;
        break;
      }
    }
  }
  return { ...verified(best), appendAdvice: advice.filter((item) => item.reason) };
}

/**
 * 클리어한 진행에서 없어도 되는 스킬을 뺀다. 마술예장·령주 스킬을 먼저, 그다음 나중에 쓴 스킬부터 빼 본다.
 * 기록을 재생할 수 없는 진행(재생 결과가 원래와 다르다)은 그대로 돌려준다.
 */
export function trimSkills(front: ActorCfg[], quest: QuestData, rel: Rel, opt: SimExtra & { roll: number }, res: SimResult): SimResult {
  if (res.log.some((turn) => turn.attackOrder)) return res;
  if (!res.forms) return trimPlain(front, quest, rel, opt, res);
  // 기본과 다른 운용(변신 전 모습으로 시작, 보구 종류 선택)으로 얻은 진행은 같은 운용으로 재생한다
  const out = trimPlain(withForms(front, res.forms), quest, rel, opt, res);
  return out === res ? res : { ...out, forms: res.forms, altNames: res.altNames };
}
function trimPlain(front: ActorCfg[], quest: QuestData, rel: Rel, opt: SimExtra & { roll: number }, res: SimResult): SimResult {
  if (!res.cleared || res.log.some((t) => !t.ops)) return res;
  let script = res.log.map((t) => t.ops!.slice());
  let best = replay(front, quest, rel, opt, script);
  if (!best || best.turns !== res.turns) return res;
  const spots: [number, number][] = [];
  script.forEach((ops, t) => ops.forEach((op, k) => { if (op[0] === 's') spots.push([t, k]); }));
  const isMaster = (p: [number, number]) => script[p[0]][p[1]][1] === -1;
  // 뒤에서부터 빼면 앞쪽 자리 번호가 밀리지 않는다
  spots.sort((x, y) => Number(isMaster(y)) - Number(isMaster(x)) || y[0] - x[0] || y[1] - x[1]);
  const gone = new Set<Op>();
  for (const [t, k] of spots) {
    const op = res.log[t].ops![k];
    const trial = res.log.map((tl) => tl.ops!.filter((o) => o !== op && !gone.has(o)));
    const r = replay(front, quest, rel, opt, trial);
    if (r && r.turns <= best.turns) { best = r; gone.add(op); script = trial; }
  }
  return best;
}

// ---------------------------------------------------------------- NP 수급 상한
// 대부분의 편성은 NP가 모자라 실패한다. 평타가 없으므로 HP 게이지 한 줄마다 대미지 보구가 적어도 한 번 필요하고,
// 보구 한 번에는 NP 100%가 든다. 전투 내내 얻을 수 있는 NP를 넉넉하게 잡아도 필요량에 못 미치면 시뮬레이션 없이 버린다.

/** 레벨에 맞는 수치 중 오버차지 단계를 통틀어 가장 큰 Value */
const maxValue = (fn: Fn, lvIdx: number): number => {
  let v = 0;
  for (let oc = 1; oc <= (fn.oc ? 5 : 1); oc++) { const sv = svAt(fn, lvIdx, oc); if (sv.Rate === undefined || sv.Rate >= 1000 || fn.b) v = Math.max(v, sv.Value ?? 0); } // 확률 버프는 성공률 UP으로 확정이 될 수 있으므로 걸리는 것으로 본다
  return v;
};
/** 상한을 잡을 수 없는 충전 방식(상태 수 비례, 배율, 흡수) */
const WILD_CHARGE = new Set(['gainNpBuffIndividualSum', 'gainNpIndividualSum', 'gainNpTargetSum', 'gainMultiplyNp', 'absorbNp']);
const questNeed = new WeakMap<QuestData, { need: number; td3: number; td1: number }>();

/**
 * 이 편성이 얻을 수 있는 NP의 상한이 필요량에 닿는가. false면 어떤 운용으로도 클리어할 수 없다.
 * 필요량: 웨이브마다 가장 긴 HP 게이지 줄 수만큼의 대미지 보구 × 100%.
 * 공급 상한: 대미지 보구를 가진 서번트들의 시작 NP + 평타 NP 가정 + 모든 충전 스킬·보구 효과·턴 종료 충전 + 보구 NP 회수.
 * NP 회수는 모든 카드 버프·NP 획득량 버프가 걸리고 모든 히트가 오버킬인 것으로 본다.
 */
export function npSupplyOk(front: ActorCfg[], quest: QuestData, maxTurns: number, extra: SimExtra = {}): boolean {
  // 보구로 변신하는 서번트(아오코)는 변신 전후의 스킬이 달라 아래 상한 계산이 맞지 않는다: 거르지 않는다
  // 보구를 쓴 뒤에 대미지 보구가 생기는 마슈, 스킬로 다른 모습이 되는 프렐라티도 같다
  if (front.some((c) => c.svt.npTo || c.svt.npNext || (!c.svt.np?.dmg && formBase.get(c.svt)?.np?.dmg))) return true;
  let q = questNeed.get(quest);
  if (!q) {
    let need = 0, td3 = 0, td1 = 0;
    quest.waves.forEach((w, i) => {
      need += w.reduce((m, e) => Math.max(m, e.bars.length), 0);
      const tds: number[] = [];
      // 브레이크로 모습이 바뀌는 적은 그중 가장 높은 NP 획득 보정으로 본다(상한 계산이므로)
      const tdOf = (e: EnemyDef): number => Math.max(e.tdRate, e.next ? tdOf(e.next) : 0);
      const scan = (e: EnemyDef) => { tds.push(tdOf(e)); for (const c of e.call ?? []) scan(c); };
      for (const e of w) scan(e);
      for (const e of quest.waveCalls?.[i] ?? []) scan(e);
      tds.sort((a, b) => b - a);
      td3 = Math.max(td3, (tds[0] ?? 0) + (tds[1] ?? 0) + (tds[2] ?? 0));
      td1 = Math.max(td1, tds[0] ?? 0);
    });
    questNeed.set(quest, (q = { need, td3, td1 }));
  }
  if (q.need <= 0) return true;
  return npSupplyBy(front, q, maxTurns, q.need, extra);
}
/** T턴째까지 대미지 보구를 합쳐 N번 쏠 수 있는가(상한) */
function npSupplyBy(front: ActorCfg[], q: { td3: number; td1: number }, T: number, N: number, extra: SimExtra): boolean {
  const users = front.filter((c) => c.svt.np?.dmg);
  if (!users.length) return false;
  const master: Skill[] = [...(extra.mc ?? []), ...(extra.commandSpell ? [COMMAND_SPELL] : [])];
  // 쿨타임 단축: 단축 효과가 쓰이는 횟수와 그 덕에 줄어든 쿨타임이 서로 물려 있으므로, 한 번씩 쓴 데서 시작해 더 늘지 않을 때까지 되풀이한다.
  // 줄어드는 턴 수(cut)는 대상과 무관하게 모든 스킬이 전부 받는다고 본다.
  const cdOf = (sk: Skill, lv: number, reload: boolean) => sk.cd[Math.min(lv, sk.cd.length) - 1] - (reload ? 1 : 0);
  const usesOf = (cd: number, cut: number) => 1 + Math.floor((T - 1) / Math.max(1, cd - cut));
  const cutters: { v: number; cd: number }[] = []; // cd 0 = 보구(매 턴)
  const cutOf = (fns: Fn[], lvIdx: number) => fns.reduce((n, f) => n + (f.t === 'shortenSkill' ? maxValue(f, lvIdx) : 0), 0);
  for (const c of front) {
    c.svt.skills.forEach((sk, k) => { const lv = c.skillLvs?.[k] ?? c.skillLv; const v = cutOf(sk.fn, lv - 1); if (v) cutters.push({ v, cd: cdOf(sk, lv, (c.reload ?? 0) > 0) }); });
    const v = cutOf(c.svt.np?.fn ?? [], c.npLv - 1);
    if (v) cutters.push({ v, cd: 0 });
  }
  for (const sk of master) { const v = cutOf(sk.fn, 9); if (v) cutters.push({ v, cd: cdOf(sk, 10, false) }); }
  let cut = 0;
  for (;;) {
    const next = cutters.reduce((n, x) => n + x.v * (x.cd ? usesOf(x.cd, cut) : T), 0);
    if (next <= cut) break;
    cut = next;
  }
  // 서번트별로 받는 NP(base)와, 대상을 골라 주는 NP(pick: 누구에게 줄지는 아래에서 가장 유리하게 나눈다)
  const base = new Map<ActorCfg, number>(users.map((c) => [c, c.startNp + (extra.cardNp ?? 0) * Math.max(0, T - 1)]));
  let pick = 0;
  // NP 회수에 걸리는 버프: 카드 위력(카드 종류 조건), NP 획득량. self는 자신에게만 거는 버프의 주인.
  const cardBuffs: { v: number; cs?: number[]; self: ActorCfg | null }[] = [];
  const gainBuffs: { v: number; self: ActorCfg | null }[] = [];
  let wild = false;
  const give = (tg: string, user: ActorCfg | null, amount: number) => {
    if (tg === 'ptOne' || tg === 'ptSelfAnotherFirst') pick += amount;
    else for (const c of users) {
      if (tg === 'self' ? c === user : tg === 'ptAll' || tg === 'ptFull' ? true : tg === 'ptOther' || tg === 'ptOtherFull' ? c !== user : false) base.set(c, base.get(c)! + amount);
    }
  };
  /** uses: 전투 중 이 효과가 발동할 수 있는 횟수 */
  const take = (fn: Fn, lvIdx: number, user: ActorCfg | null, uses: number) => {
    if (WILD_CHARGE.has(fn.t)) { wild = true; return; }
    const v = maxValue(fn, lvIdx);
    if (!v) return;
    if (fn.t === 'gainNp') { give(fn.tg, user, v * uses); return; }
    for (const d of fn.b ?? []) {
      if (d.t === 'regainNp') give(fn.tg, user, v * Math.max(0, T - 1) * uses);
      else if (d.t === 'turnEnd') { for (const fx of d.te ?? []) if (fx.t === 'gainNp') give(fn.tg, user, (fx.v ?? 0) * Math.max(0, T - 1) * uses); }
      // 공격 시 NP 획득: 넉넉하게 매 턴 한 번씩 발동하는 것으로 본다
      else if (d.t === 'onAtk') { for (const g of d.at?.fn ?? []) if (g.t === 'gainNp' && g.tg !== 'enemy') give(g.tg, user, maxValue(g, 9) * T * uses); }
      // 매턴 발동하는 NP 충전: 보유자 자신에게 오는 것은 그 버프를 받은 쪽, 그 밖에는 효과의 대상에게 준다
      // 상한을 잡을 수 없는 것: 다른 아군의 보구에 비례하는 충전, 매턴 흡수
      if (d.t === 'npEcho' || d.at?.fn.some((g) => WILD_CHARGE.has(g.t))) wild = true;
      if (d.t === 'delay' && d.dl?.fn) { for (const g of d.dl.fn) if (g.t === 'gainNp') give(g.tg === 'self' ? fn.tg : g.tg, user, maxValue(g, 9) * uses); }
      if ((d.t === 'turnEnd' || d.t === 'turnStart') && d.at) { for (const g of d.at.fn) if (g.t === 'gainNp') give(g.tg === 'self' ? fn.tg : g.tg, user, maxValue(g, 9) * Math.max(0, T - 1) * uses); }
      else if (d.t === 'upCommandall') cardBuffs.push({ v: (v / 1000) * uses, cs: d.cs, self: fn.tg === 'self' ? user : null });
      else if (d.t === 'downDefencecommandall') cardBuffs.push({ v: (v / 1000) * uses, self: null });
      else if (d.t === 'upDropnp') gainBuffs.push({ v: (v / 1000) * uses, self: fn.tg === 'self' ? user : null });
    }
  };
  for (const c of front) {
    c.svt.skills.forEach((sk, k) => {
      const lv = c.skillLvs?.[k] ?? c.skillLv;
      const uses = usesOf(cdOf(sk, lv, (c.reload ?? 0) > 0), cut);
      for (const fn of sk.fn) take(fn, lv - 1, c, uses);
    });
    for (const fn of c.svt.np?.fn ?? []) if (!fn.t.startsWith('damageNp')) take(fn, c.npLv - 1, c, T);
    for (const fn of c.svt.passive) take(fn, 0, c, 1);
    give('self', c, (c.ceBuffs?.turnNp ?? 0) * Math.max(0, T - 1));
  }
  for (const sk of master) {
    const uses = usesOf(cdOf(sk, 10, false), cut);
    for (const fn of sk.fn) take(fn, 9, null, uses);
  }
  if (wild) return true;
  // dp[n]: 보구를 합쳐 n번(N 이상은 N으로) 쏘는 데 필요한, 대상을 골라 주는 NP의 최소량
  let dp = new Array<number>(N + 1).fill(Infinity);
  dp[0] = 0;
  for (const c of users) {
    const np = c.svt.np!;
    // 보구 한 번의 NP 회수 상한: 걸릴 수 있는 버프가 모두 걸리고 모든 히트가 오버킬
    let card = (c.ceBuffs?.[np.card] ?? 0) / 1000, gain = (c.ceBuffs?.npGain ?? 0) / 1000;
    for (const b of cardBuffs) {
      if (b.self && b.self !== c) continue;
      const ids = b.cs?.filter(isCardTrait) ?? [];
      if (!ids.length || ids.includes(CARD_TRAIT[np.card]) || ids.includes(NP_CARD_TRAIT)) card += b.v;
    }
    for (const b of gainBuffs) if (!b.self || b.self === c) gain += b.v;
    const aoe = np.fn.some((f) => f.t.startsWith('damageNp') && f.tg === 'enemyAll');
    const shots = np.fn.filter((f) => f.t.startsWith('damageNp')).length - bonusDamageFns(np).length;
    const refund = np.gain * CARD_NP[np.card] * (1 + card) * (1 + gain) * 1.5 * np.dist.length * shots * ((aoe ? q.td3 : q.td1) / 1000);
    if (refund >= 10000) return true; // 쏠 때마다 다시 찬다
    const b0 = base.get(c)!;
    const next = dp.slice();
    // 한 서번트는 한 턴에 보구를 한 번만 쏜다
    for (let k = 1; k <= Math.min(N, T); k++) {
      // k번 쏘려면 100% × k가 들고, 마지막을 뺀 k-1번의 회수를 돌려받는다
      const cost = Math.max(0, 10000 * k - (k - 1) * refund - b0);
      for (let n = 0; n <= N; n++) if (dp[n] + cost < next[Math.min(N, n + k)]) next[Math.min(N, n + k)] = dp[n] + cost;
    }
    dp = next;
  }
  return dp[N] <= pick;
}

/** 정해진 운용 방침을 차례로 돌려 더 나은 결과를 고르고, 그래도 안 되면 보구 계획을 탐색한다. */
export function simulateBest(front: ActorCfg[], quest: QuestData, rel: Rel, maxTurns: number, roll: number, extra: SimExtra = {}): SimResult {
  const base = bestOf(front, quest, rel, maxTurns, roll, extra);
  // 기본과 달리 운용할 수 있는 딜러(변신 전 모습으로 시작하는 멜뤼진·프톨레마이오스, 스킬로 보구 종류를 고르는 에미야 등)가 있으면
  // 그 운용으로도 돌려 본다. 최단 턴으로 이미 깨지면 하지 않고, 같은 결과면 기본 운용을 쓴다.
  const idx = formSlots(front, extra.commandSearch);
  if (!idx.length || (base.cleared && base.turns <= quest.waves.length)) return base;
  // 한 자리씩 바꿔 보고, 해당 자리가 둘 이상이면 전원이 첫 선택지를 쓰는 경우도 본다
  const trials: [number, number][][] = idx.flatMap((i) => formOptions(front[i]).map((_, j): [number, number][] => [[i, j]]));
  if (idx.length > 1) trials.push(idx.map((i): [number, number] => [i, 0]));
  let best = base;
  for (const forms of trials) {
    if (extra.deadline !== undefined && performance.now() >= extra.deadline) break;
    const r = bestOf(withForms(front, forms), quest, rel, maxTurns, roll, extra);
    const wins = r.cleared !== best.cleared ? r.cleared : r.cleared ? r.turns < best.turns : r.broken > best.broken;
    if (wins) best = { ...r, forms, altNames: forms.map(([i, j]) => formOptions(front[i])[j].label) };
    if (best.cleared && best.turns <= quest.waves.length) break;
  }
  return best;
}
function bestOf(front: ActorCfg[], quest: QuestData, rel: Rel, maxTurns: number, roll: number, extra: SimExtra): SimResult {
  if (extra.commandSearch) {
    const np = bestOf(front, quest, rel, maxTurns, roll, { ...extra, commandSearch: false });
    if (np.cleared && np.turns <= quest.waves.length) return np;
    const commands = simulateCommands(front, quest, rel, { ...extra, maxTurns: Math.min(maxTurns, np.cleared ? np.turns - 1 : maxTurns), roll });
    return commands ?? np;
  }
  // NP가 모자라 어떤 운용으로도 안 되는 편성은 시뮬레이션하지 않는다(기록이 빈 실패 결과를 돌려준다)
  if (extra.prune !== false && !npSupplyOk(front, quest, maxTurns, extra)) {
    return { cleared: false, turns: maxTurns, killed: 0, total: countTotal(quest), log: [], broken: 0, bars: countBars(quest) };
  }
  const a = simulate(front, quest, rel, { ...extra, maxTurns, roll, mode: 'lazy' });
  if (a.cleared && a.turns <= quest.waves.length) return a;
  const b = simulate(front, quest, rel, { ...extra, maxTurns, roll, mode: 'eager' });
  const better = (x: SimResult, y: SimResult) => (x.cleared !== y.cleared ? (x.cleared ? x : y) : x.cleared ? (y.turns < x.turns ? y : x) : y.broken > x.broken ? y : x);
  let best = better(a, b);
  // 웨이브 분담: 주 딜러가 정해져 있고 보구를 쏠 수 있는 서번트가 둘 이상이며 웨이브가 여럿일 때
  if (!(best.cleared && best.turns <= quest.waves.length) && quest.waves.length > 1 && front.some((f) => f.main) && front.filter((f) => f.role === 'dealer').length > 1) {
    best = better(best, simulate(front, quest, rel, { ...extra, maxTurns, roll, mode: 'relay' }));
  }
  if (extra.plan !== false && !(best.cleared && best.turns <= quest.waves.length)) {
    const p = simulatePlan(front, quest, rel, { ...extra, maxTurns, roll });
    if (p) best = better(best, p);
  }
  return best;
}
