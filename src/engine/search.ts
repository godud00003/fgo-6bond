// 클리어 가능한 전열 조합을 찾고, 그 위에서 인연 포인트 총합이 최대가 되는 파티·예장을 고른다.
import { canGiveCommandControl, canMonopolize, enemyAffinity, keepsHand, canSupportCommands, COMMAND_SPELL_NAME, hasCommandControl, simulateBest, trimSkills, checkAppends } from './sim.ts';
import type { ActorCfg, AppendTrial, BondCE, CEBuffs, ClassScore, EventCEBuild, EventCEPreset, MysticCode, QuestData, Rel, Servant, SimResult } from './types.ts';

export interface PoolEntry {
  svt: Servant; npLv: number; skillLv: number; atk: number; weight: number; bond15?: boolean;
  appendTrials?: AppendTrial[];
  /** 스킬별 레벨, 서번트별 시작 NP(없으면 공통 설정) */
  skillLvs?: number[]; startNp?: number; append1Lv?: number; append3Lv?: number; append4Lv?: number;
  /** 어펜드 스킬 5(스킬 재장전) 횟수(없으면 공통 설정) */
  reload?: number;
  /** 인연 레벨(알 때만). 인연 랭크 조건이 붙은 이벤트 보너스 판정에 쓴다. */
  bondLv?: number;
  /** 퀘스트의 고정 출전 NPC: 내 서번트 자리를 차지하지만 인연을 받지 않고, 인연 예장·ATK 예장도 끼지 않는다 */
  guest?: boolean;
}
export interface CEStock { ce: BondCE; count: number; mlb: boolean; /** 보유한 예장의 실제 ATK(없으면 최대 레벨 기준) */ atk?: number }
export interface Settings {
  maxTurns: number; costCap: number; roll: number; startNp: number;
  friendCe: { no: number; mlb: boolean } | null; topN: number;
  /** 프렌드가 낀 인연 예장을 자동으로 고른다: 어떤 예장을 낀 프렌드를 빌리면 인연 합계가 가장 큰지 찾는다(최대해방 기준) */
  friendCeAuto?: boolean;
  /** 프렌드 서번트의 어펜드: 시작 NP(어펜드 2)와 스킬 재장전 횟수(어펜드 5). 없으면 startNp·reload와 같게 본다. */
  friendAppendNp?: number; friendReload?: number;
  /** 프렌드 서번트의 보구 레벨(1~5). 없으면 1 */
  friendNpLv?: number;
  /** 프렌드 서번트의 레벨(90·100·110·120). 없거나 90이면 기본 최대 레벨(★5는 90) */
  friendLv?: number;
  /** 프렌드가 인연 예장 대신 시작 NP 예장을 낀 경우의 추가 시작 NP (10000 = 100%). friendCe와 함께 쓸 수 없다. */
  friendStartNp?: number;
  /** 찻주전자 배수(1 = 미사용). 최종 인연 포인트에 곱해진다. */
  teapot: number;
  /** 어펜드 스킬 5(스킬 재장전)의 기본 횟수: 등록하지 않은 서번트와 프렌드에 적용(0~3) */
  reload?: number;
  /** 적에게 거는 약화가 전부 걸리는 것으로 본다(아니면 전부 실패) */
  debuff?: boolean;
  /** 마술예장(없으면 미사용). mcAuto가 있으면 무시하고 자동으로 고른다. */
  mc?: MysticCode | null;
  /** 자동 선택 후보(전체 마술예장). 예장 없이 먼저 계산하고, 안 되는 편성에만 가장 도움이 되는 예장을 쓴다. */
  mcAuto?: MysticCode[];
  /** 오더 체인지를 쓰는 편성도 찾는다(오더 체인지가 있는 마술예장일 때만) */
  orderChange?: boolean;
  /** 보구를 쓰지 않은 턴에 평타로 얻는다고 가정하는 NP (10000 = 100%) */
  cardNp?: number;
  /** 령주 1획(NP +100%)을 쓰는 편성도 찾는다. 령주 없이 되는 편성은 령주를 쓰지 않는다. */
  commandSpell?: boolean;
  /**
   * 보구 계획 탐색(기본 켬): 정해진 운용으로 안 되는 편성은 턴마다 누가 보구를 쏠지 바꿔 가며 찾는다.
   * 서포터의 보구(버프·디버프 보구 포함)와 한 턴에 보구 여러 개를 쏘는 경우가 여기에 들어간다. 끄면 빨라진다.
   */
  npPlan?: boolean;
  commandSearch?: boolean;
  commandPreviewMs?: number;
  /** false면 NP 수급 상한으로 미리 걸러 내지 않는다(검증용) */
  prune?: boolean;
  /** 클래스 스코어(내 서번트 / 프렌드) */
  score?: ClassScore; friendScore?: ClassScore;
  /** 프렌드로 내 파티에 있는 것과 같은 서번트를 빌리는 편성을 허용한다(기본 허용) */
  allowDup?: boolean;
  /** 반드시 내 파티에 포함할 서번트(도감 번호). 딜러·서포터가 아니면 인연용 자리에 넣는다. */
  must?: number[];
  /** 프렌드로 빌릴 수 없는 서번트(도감 번호). 퀘스트의 편성 제한에서 채워진다. */
  friendBan?: number[];
  /**
   * 사용자가 제외한 서번트(도감 번호): 내 파티의 어느 자리에도 넣지 않는다. excludeFriend가 켜져 있으면 프렌드로도 빌리지 않는다.
   * 퀘스트가 편성을 강제하는 서번트와 지정 서포트(NPC)는 제외할 수 없다.
   */
  exclude?: number[]; excludeFriend?: boolean;
  /** must 중 전열(스타팅 멤버)에서 시작해야 하는 서번트(도감 번호). 퀘스트의 편성 제한에서 채워진다. */
  mustFront?: number[];
  /**
   * 인연 우선 서번트(도감 번호): 이 서번트들이 받는 인연이 가장 큰 구성을 먼저 찾는다(같으면 파티 합계가 큰 순).
   * 반드시 내 파티에 들어가고, 남는 전열 자리와 조건부 예장 선택에서 우선한다.
   */
  focus?: number[];
  /**
   * 이벤트 예장(인연 효과 없음): 내 딜러가 장착하는 전투용 예장.
   * np: 시작 NP(10000 = 100%), power: 공격 위력 UP(천분율), count: 가진 장수(주 딜러부터 끼운다), cost: 코스트.
   * 이 예장 없이 클리어되는 편성은 끼우지 않고, 안 되는 편성만 끼운 조건으로 다시 계산한다(인연 예장 칸과 코스트를 차지하므로).
   */
  eventCe?: { np: number; power: number; count: number; cost: number; atk?: number; buffs?: CEBuffs;
    name?: string; rarity?: 3 | 4 | 5; face?: string; mlb?: boolean; automatic?: boolean } | null;
  /**
   * 인연 예장 대신 끼우는 이벤트 예장의 등급별 장수. 효과와 ATK는 0으로 보고 예장 칸과 코스트만 차지한다.
   * 딜러용 이벤트 예장은 같은 등급의 장수에 우선 포함하고, 남는 칸에는 인연 예장을 넣는다.
   */
  plainCe?: { r3: number; r4: number; r5: number } | null;
  /**
   * 이벤트 보너스 자동 적용: 이 시각(초)에 진행 중인 이벤트 보너스(서번트별 공격 위력 UP·인연 획득량 UP)를 계산에 넣는다.
   * 없으면 적용하지 않는다.
   */
  eventAt?: number;
}
/** 서번트 하나가 이 퀘스트에서 받는 이벤트 보너스(천분율): 공격 위력 UP, 자신의 인연 UP, 내 파티 전원의 인연 UP */
export interface EvBonus { power: number; bond: number; team: number }
const NO_BONUS: EvBonus = { power: 0, bond: 0, team: 0 };
/**
 * at: 판정 시각(초). 없으면 이벤트 보너스는 빼고 상시 보너스만 친다. rank: 인연 레벨(모르면 0).
 * 같은 종류의 보너스가 여럿이면 가장 큰 것 하나만 친다(게임에서도 대부분 겹치지 않고, 겹쳐 세면 대미지를 과하게 잡는다).
 */
export function eventBonusOf(s: Servant, quest: Pick<QuestData, 'fieldTraits' | 'questTraits' | 'eventId'>, at: number | undefined, rank = 0): EvBonus {
  if (!s.evb?.length) return NO_BONUS;
  let power = 0, bond = 0, team = 0;
  for (const x of s.evb) {
    if ((x.p ? false : !at || at < x.s || at > x.e) || (x.rk ?? 0) > rank || x.tr?.some((t) => !s.traits.includes(t))) continue;
    const qOk = !x.q || x.q.every((t) => quest.fieldTraits.includes(t) || !!quest.questTraits?.includes(t));
    if (x.d) { if (qOk) power = Math.max(power, x.d); }
    else if (x.b && (x.p ? !!x.q && qOk : !!x.ev && x.ev === quest.eventId)) { if (x.all) team = Math.max(team, x.b); else bond = Math.max(bond, x.b); }
  }
  return power || bond || team ? { power, bond, team } : NO_BONUS;
}
/** 등급별 예장 코스트 */
const CE_COST = { 3: 5, 4: 9, 5: 12 } as const;
/** 효과 없이 칸과 코스트만 차지하는 이벤트 예장 목록(코스트가 큰 순). 도감 번호는 -(등급)으로 둔다. */
function plainCes(st: Settings, dealerCopies = 0): { ce: BondCE; mlb: boolean }[] {
  const p = st.plainCe;
  if (!p) return [];
  const replaced = st.eventCe?.rarity ?? 5;
  return ([5, 4, 3] as const).flatMap((rarity) => {
    const auto = st.eventCe?.automatic && rarity === replaced ? st.eventCe : undefined;
    const copies = Math.max(0, p[`r${rarity}`] - (replaced === rarity ? dealerCopies : 0));
    const ce: BondCE = { id: 0, no: -rarity, name: auto?.name ?? `이벤트 예장 ★${rarity}`, rarity, cost: auto?.cost ?? CE_COST[rarity],
      kind: 'pct', val: [0, 0], cond: [], sup: null, face: auto?.face ?? '', atk: auto?.atk ?? 0 };
    return Array.from({ length: copies }, () => ({ ce, mlb: auto?.mlb ?? true }));
  });
}
/** 고정 출전 NPC와 효과 없는 이벤트 예장을 빼고 남는 내 예장 칸 */
const ceRoom = (quest: QuestData, st: Settings) => 5 - (quest.guests?.length ?? 0) - plainCes(st).length;
export function eventCEOptions(presets: EventCEPreset[], event?: number) {
  return event === undefined ? [] : presets.filter((c) => c.rarity === 5 && c.events.includes(event));
}
/** 직접 고른 예장이 없거나 유효하지 않으면 보상 예장을 자동으로 고른다. */
export function autoEventCE(presets: EventCEPreset[], quest: QuestData | null, builds?: Record<number, EventCEBuild>, selectedNo?: number):
  (NonNullable<Settings['eventCe']> & EventCEBuild & { no: number; maxLevel: number }) | null {
  const event = quest?.eventId;
  if (!quest || event === undefined) return null;
  const activeTraits = new Set([...quest.fieldTraits, ...(quest.questTraits ?? [])]);
  const powerFor = (effects: EventCEPreset['effects'][number]) => (effects.power ?? []).reduce((n, b) => b.event === event &&
    b.traits.every((t) => activeTraits.has(t)) ? n + b.value : n, 0);
  // 보상 예장이 여러 종이면 이벤트 특공, 시작 NP가 큰 순으로 고른다.
  const options = eventCEOptions(presets, event);
  const ce = options.find((c) => c.no === selectedNo) ?? options.filter((c) => c.reward)
    .sort((a, b) => powerFor(b.effects[1]) - powerFor(a.effects[1]) || (b.effects[1].np ?? 0) - (a.effects[1].np ?? 0))[0];
  if (!ce) return null;
  const build = builds?.[ce.no];
  const mlb = build?.mlb ?? !!ce.reward;
  const maxLevel = Math.max(1, Math.min(ce.atk.length, mlb ? ce.atk.length : ce.unmlbMaxLevel ?? ce.atk.length));
  const level = Math.min(maxLevel, Math.max(1, Math.trunc(build?.level ?? 1)));
  const effects = ce.effects[mlb ? 1 : 0];
  return { no: ce.no, name: ce.name, face: ce.face, rarity: ce.rarity, cost: ce.cost, count: 1, mlb, automatic: true,
    level, maxLevel, atk: ce.atk[level - 1] ?? 0, np: effects.np ?? 0, power: powerFor(effects), buffs: effects.buffs };
}
const eventCeOf = (st: Settings) => {
  const ev = st.eventCe;
  return ev && ev.count > 0 && (ev.automatic || ev.np > 0 || ev.power > 0 || (ev.atk ?? 0) > 0 ||
    Object.values(ev.buffs ?? {}).some((v) => Array.isArray(v) ? v.length > 0 : v > 0)) ? ev : null;
};
/** 이벤트 예장을 인연 최적화에 넣는 항목(인연 효과 0). 도감 번호 -1로 구분한다. */
export const EVENT_CE_NO = -1;
const eventCeStock = (ev: NonNullable<Settings['eventCe']>): CEStock => ({
  ce: {
    id: 0, no: EVENT_CE_NO, name: ev.name ?? '직접 입력 이벤트 예장', rarity: ev.rarity ?? 5, cost: ev.cost,
    kind: 'pct', val: [0, 0], cond: [], sup: null, face: ev.face ?? '', atk: ev.atk ?? 0,
  },
  count: ev.count, mlb: ev.mlb ?? true, atk: ev.atk ?? 0,
});
export interface Member {
  svt: Servant; friend: boolean; role: 'dealer' | 'support' | 'filler'; bond: number; counted: boolean;
  /** 후열에서 시작해 전투 중 들어오는 교체 요원 / 오더 체인지로 내보내는 서번트 */
  sub?: boolean; swapOut?: boolean;
  /** 퀘스트가 지정한 서포트(NPC). friend와 함께 켜진다. */
  npc?: boolean;
  /** 퀘스트의 고정 출전 NPC(내 서번트 자리를 차지한다) */
  guest?: boolean;
  /** 인연 우선 서번트 */
  focus?: boolean;
  /** 누구를 넣어도 결과가 같은 자리 채우기: 전투에 쓰지 않고, 파티 인연을 올리지 않으며, 받는 인연도 서번트에 따라 달라지지 않는다
   *  (인연 MAX라 받지 않거나, 특성 조건 예장·이벤트 보너스에 걸리지 않아 누구나 같은 양을 받는다). 코스트가 같거나 낮은 아무 서번트로 바꿔도 된다. */
  any?: boolean;
  /** 이 퀘스트에서 받는 이벤트 보너스(천분율): 공격 위력 UP, 인연 획득량 UP, 내 파티 전원 인연 UP */
  ev?: Partial<EvBonus>;
  /** 이 서번트에게 끼우는 예장(인연 효과는 누가 껴도 같고, ATK가 높은 예장을 딜러에게 먼저 준다). 프렌드는 프렌드가 낀 예장. */
  ce?: { ce: BondCE; mlb: boolean };
}
export interface PartyResult {
  turns: number; front: Member[]; back: Member[]; ces: { ce: BondCE; mlb: boolean }[];
  friendCe: BondCE | null; total: number; cost: number; sim: SimResult;
  /** 인연 우선 서번트들이 받는 인연의 합(우선 서번트를 골랐을 때만) */
  focus?: number;
  /** 이 예장을 표시된 딜러에게 끼워야 클리어된다(예장 ATK가 필요한 편성) */
  atkCe?: { ce: BondCE; atk: number; dealer: string };
  /** 이벤트 예장을 표시된 딜러들에게 끼워야 클리어된다 */
  eventCe?: { name: string; dealers: string[]; cost: number; atk: number; np: number; power: number; buffs?: CEBuffs };
  /** 이 마술예장을 써야 클리어된다(없으면 예장과 무관) */
  mc?: { id: number; name: string; face?: string };
  /** 령주 1획을 써야 클리어된다 */
  cs?: boolean;
}
export interface SearchOutput {
  results: PartyResult[]; simulated: number; feasible: number; bestFail: { names: string[]; sim: SimResult } | null;
  /** 필수 포함 서번트 때문에 결과가 없을 때의 안내 */
  note?: string;
  /** 자동 선택 모드에서 고른 마술예장 이름(예장이 도움이 안 되면 null) */
  autoMc?: string | null;
  /** 프렌드 예장 자동 선택에서 고른 예장 이름(도움이 되는 예장이 없으면 null) */
  autoFriendCe?: string | null;
}

export type ResultServant = Pick<Servant, 'no' | 'name' | 'face'> & { count: number };

/** 주회 서포터로 쓰이는 서번트(도감 번호) */
export const SUPPORT_NOS = [284, 314, 316, 215, 357, 37, 150, 353, 62, 241, 307, 90, 34, 79, 249];

interface Core {
  own: PoolEntry[]; friend: Servant | null; friendRole?: 'dealer' | 'support'; roles: Map<number, 'dealer' | 'support'>; sim: SimResult;
  /** 클리어에 쓴 마술예장 */
  mc: MysticCode | null;
  /** 령주를 써야 클리어되는 편성인가 */
  cs?: boolean;
  /** 후열에서 시작하는 내 서번트(도감 번호), 프렌드가 후열인지, 오더 체인지로 내보내는 서번트 */
  bench: Set<number>; friendBench: boolean; swapOut?: number;
  /** 전열의 자리 순서(도감 번호, 프렌드는 'f'). 진궁의 제물처럼 위치가 의미 있는 편성이 있다. */
  seq: string[];
  /** 시뮬레이션한 편성 그대로(필요 없는 스킬을 뺄 때 다시 재생한다) */
  lu: ActorCfg[];
  /** 탐색 단위 번호: 여러 워커가 나눠 찾은 결과를 한 번에 찾았을 때와 같은 순서로 합치는 데 쓴다 */
  u: number;
}

/** 탐색을 여러 워커가 나눠 맡을 때의 몫: 탐색 단위(딜러, 딜러 쌍 등)를 번호순으로 count개 중 index번째만 맡는다 */
export interface Shard { index: number; count: number }
/** 워커 사이에 주고받는 코어: 서번트·마술예장은 번호로만 싣는다 */
interface PackedCore {
  own: number[]; friend: number | null; friendRole?: 'dealer' | 'support'; roles: [number, 'dealer' | 'support'][]; sim: SimResult;
  mc: number | null; cs?: boolean; bench: number[]; friendBench: boolean; swapOut?: number; seq: string[]; u: number;
  lu: (Omit<ActorCfg, 'svt'> & { no: number })[];
}
/** 클리어되는 편성을 찾는 단계의 결과(한 워커의 몫) */
export interface CorePart {
  cores: PackedCore[]; coresAtk: PackedCore[]; simulated: number;
  bestFail: { names: string[]; sim: SimResult; u: number } | null;
  autoMc?: string | null;
  /** 오더 체인지를 켰지만 쓸 수 있는 마술예장이 없었다 */
  noOc: boolean;
}
const pack = (c: Core): PackedCore => ({
  own: c.own.map((p) => p.svt.no), friend: c.friend?.no ?? null, friendRole: c.friendRole, roles: [...c.roles], sim: c.sim,
  mc: c.mc?.id ?? null, cs: c.cs, bench: [...c.bench], friendBench: c.friendBench, swapOut: c.swapOut, seq: c.seq, u: c.u,
  lu: c.lu.map(({ svt, ...rest }) => ({ ...rest, no: svt.no })),
});

/**
 * 퀘스트의 편성 제한을 설정에 반영한다.
 * - 편성 금지 서번트는 풀과 필수 포함 목록에서 뺀다.
 * - 스타팅 멤버로 지정된 서번트는 필수 포함 목록에 더하고, 전열에서 시작하게 한다.
 * - 지정 서포트(NPC)가 있으면 프렌드를 고를 수 없으므로 프렌드 예장·프렌드 시작 NP 설정을 끈다.
 */
function questRules(pool: PoolEntry[], all: Servant[], quest: QuestData, st: Settings): { pool: PoolEntry[]; all: Servant[]; st: Settings } {
  const ban = quest.ban;
  // 사용자가 제외한 서번트: 풀·필수 포함·인연 우선 목록에서 빼고, 설정에 따라 프렌드로도 빌리지 않는다
  if (st.exclude?.length) {
    const forced = new Set((quest.must ?? []).flatMap((id) => { const s = all.find((x) => x.id === id); return s ? [s.no] : []; }));
    const ex = new Set(st.exclude.filter((no) => !forced.has(no)));
    pool = pool.filter((p) => !ex.has(p.svt.no));
    st = { ...st, must: st.must?.filter((no) => !ex.has(no)), focus: st.focus?.filter((no) => !ex.has(no)) };
    if (st.excludeFriend) st = { ...st, friendBan: [...new Set([...(st.friendBan ?? []), ...ex])].filter((no) => no !== quest.npc?.svt.no) };
  }
  if (ban?.length) {
    const banned = new Set(pool.filter((p) => ban.includes(p.svt.id)).map((p) => p.svt.no));
    pool = pool.filter((p) => !banned.has(p.svt.no));
    st = { ...st, must: st.must?.filter((no) => !all.some((s) => s.no === no && ban.includes(s.id))) };
  }
  // 퀘스트가 편성을 강제하는 서번트는 필수 포함 목록에 더한다
  if (quest.must?.length) {
    const nos = quest.must.flatMap((id) => { const s = all.find((x) => x.id === id); return s ? [s.no] : []; });
    st = { ...st, must: [...new Set([...(st.must ?? []), ...nos])], mustFront: nos };
  }
  // 인연 우선 서번트는 반드시 내 파티에 들어간다(편성 금지 서번트는 뺀다)
  if (st.focus?.length) {
    const focus = st.focus.filter((no) => !all.some((s) => s.no === no && ban?.includes(s.id)));
    st = { ...st, focus, must: [...new Set([...(st.must ?? []), ...focus])] };
  }
  const npc = quest.npc;
  if (npc) {
    st = { ...st, friendCe: null, friendCeAuto: false, friendStartNp: 0 };
    all = [...all.filter((s) => s.no !== npc.svt.no), npc.svt];
  }
  // 고정 출전 NPC: 정해진 육성 상태의 내 서번트처럼 풀에 넣고 반드시 포함시킨다(어펜드·클래스 스코어 없음)
  const guests = quest.guests ?? [];
  if (guests.length) {
    pool = [...pool, ...guests.map((g): PoolEntry => ({
      svt: g.svt, npLv: g.npLv, skillLv: 10, skillLvs: g.skillLvs, atk: g.atk, weight: 0, startNp: 0, reload: 0, guest: true,
    }))];
    const nos = guests.map((g) => g.svt.no);
    st = { ...st, must: [...new Set([...(st.must ?? []), ...nos])], mustFront: [...new Set([...(st.mustFront ?? []), ...guests.filter((g) => g.front).map((g) => g.svt.no)])] };
    // "게스트로만 출전 가능"한 서번트는 프렌드로도 빌릴 수 없다
    if (ban?.length) st = { ...st, friendBan: [...new Set([...(st.friendBan ?? []), ...all.filter((s) => ban.includes(s.id)).map((s) => s.no)])] };
  }
  // 딜러용 이벤트 예장은 같은 등급의 이벤트 예장 칸과 남는 예장 칸에 낄 수 있다
  if (st.eventCe) {
    const slots = ceRoom(quest, st) + (st.plainCe?.[`r${st.eventCe.rarity ?? 5}`] ?? 0);
    st = { ...st, eventCe: { ...st.eventCe, count: Math.max(0, Math.min(st.eventCe.count, slots)) } };
  }
  return { pool, all, st };
}

const condMatch = (cond: number[][], traits: number[]) => !cond.length || cond.some((g) => g.every((t) => traits.includes(t)));

/** 한 번에 전부 계산한다(워커를 나누지 않을 때). */
export function search(
  pool: PoolEntry[], all: Servant[], stock: CEStock[], quest: QuestData, rel: Rel, st: Settings,
  onProgress?: (done: number, total: number) => void,
): SearchOutput {
  return finishSearch([findCores(pool, all, stock, quest, rel, st, onProgress)], pool, all, stock, quest, st, rel);
}

/** 보유 인연 예장 중 ATK가 가장 높은 것(주 딜러에게 끼운다고 본다) */
const ceAtkOf = (s: CEStock) => s.atk ?? s.ce.atk;
const bestAtkStock = (stock: CEStock[]) => stock.filter((s) => s.count > 0 && ceAtkOf(s) > 0)
  .sort((a, b) => ceAtkOf(b) - ceAtkOf(a) || b.ce.val[b.mlb ? 1 : 0] - a.ce.val[a.mlb ? 1 : 0])[0] ?? null;

/** 후보 순서만 결정한다. 실제 피해량과 클리어 여부는 전투 엔진에서 계산한다. */
export function rankDealers(dealers: PoolEntry[], quest: QuestData, rel: Rel, st: Settings) {
  const required = new Set(st.must);
  const waves = quest.waves.filter((wave) => wave.length).map((wave) => {
    const hp = wave.map((e) => Math.max(1, e.bars.reduce((sum, n) => sum + n, 0)));
    return { wave, hp, total: hp.reduce((a, b) => a + b, 0) };
  });
  const rows = dealers.map((d) => {
    const s = d.svt;
    const power = d.guest ? 0 : eventBonusOf(s, quest, st.eventAt, d.bondLv).power;
    const strength = d.atk * (rel.classAttack[s.cls] ?? 1000) / 1000 * (1 + 0.15 * d.npLv) * (1 + power / 1000);
    const area = [s.np, s.alt?.np, s.npTo?.np, s.skTo?.np, s.npNext?.np, ...(s.npAlts ?? []).map((x) => x.np)]
      .some((np) => np?.dmg && np.aoe);
    const affinity = waves.map(({ wave, hp, total }) =>
      wave.reduce((sum, e, i) => sum + hp[i] * enemyAffinity(rel, s.cls, e), 0) / total);
    // 다수전에서는 단일 보구가 맡을 수 있는 최대 HP 비중만큼 반영한다.
    const scores = waves.map(({ hp, total }, i) => strength * affinity[i] * (area ? 1 : Math.max(...hp) / total));
    const score = scores.reduce((sum, n, i) => sum + n * waves[i].total, 0);
    return { d, scores, score, required: required.has(s.no), weak: affinity.every((v) => v < 1000) };
  });
  rows.sort((a, b) => Number(b.required) - Number(a.required) || Number(a.weak) - Number(b.weak) || b.score - a.score);
  // 혼합 클래스에서도 앞 웨이브를 맡을 딜러가 마지막 보스의 높은 HP에 밀리지 않게 한다.
  const eligible = rows.filter((r) => !r.weak);
  const options = eligible.length ? eligible : rows;
  const specialists = options.length ? waves.map((_, i) =>
    options.reduce((best, row) => row.scores[i] > best.scores[i] ? row : best).d) : [];
  const order = rows.map((r) => r.d);
  const quick = [...new Set([...rows.filter((r) => r.required).map((r) => r.d), ...specialists.slice().reverse(), ...order])];
  return { order, quick, specialists, weak: new Set(rows.filter((r) => r.weak && !r.required).map((r) => r.d)) };
}

/** 1단계: 클리어되는 편성(코어)을 찾는다. shard를 주면 그 몫만 계산한다. */
export function findCores(
  pool: PoolEntry[], all: Servant[], stock: CEStock[], quest: QuestData, rel: Rel, st: Settings,
  onProgress?: (done: number, total: number) => void, shard?: Shard,
): CorePart {
  ({ pool, all, st } = questRules(pool, all, quest, st));
  const npc = quest.npc;
  // 쓰러뜨려야 하는 적이 없는 전투(버티기만 있는 전투): 어떤 파티든 클리어로 보고, 조건 없는 빈 편성 하나만 넘겨 인연만 최적화한다.
  // 지정 서포트는 그래도 데려가야 한다.
  if (!quest.waves.length) {
    const free: Core = {
      own: [], friend: npc ? npc.svt : null, friendRole: npc ? 'support' : undefined, roles: new Map(),
      sim: { cleared: true, turns: 0, killed: 0, total: 0, log: [], broken: 0, bars: 0 },
      mc: null, bench: new Set(), friendBench: !!npc && !npc.front, seq: npc?.front ? ['f'] : [], lu: [], u: 0,
    };
    return { cores: !shard || shard.index === 0 ? [pack(free)] : [], coresAtk: [], simulated: 0, bestFail: null, noOc: false };
  }
  const byNo = new Map(pool.map((p) => [p.svt.no, p]));
  const allByNo = new Map(all.map((s) => [s.no, s]));
  // 이벤트 보너스의 공격 위력 UP: 전투 내내 걸린 것으로 본다(고정 출전 NPC와 지정 서포트에는 적용하지 않는다)
  const evPower = (s: Servant, rank = 0) => { const v = eventBonusOf(s, quest, st.eventAt, rank).power; return v ? { power: v } : {}; };
  const cfg = (p: PoolEntry, role: 'dealer' | 'support', plusAtk = 0): ActorCfg =>
    ({ svt: p.svt, npLv: p.npLv, skillLv: p.skillLv, skillLvs: p.skillLvs, atk: p.atk + (p.guest ? 0 : plusAtk), startNp: p.startNp ?? st.startNp, reload: p.reload ?? st.reload ?? 0, append1Lv: p.append1Lv, append3Lv: p.append3Lv, append4Lv: p.append4Lv, role, npc: p.guest || undefined, ...(p.guest ? {} : evPower(p.svt, p.bondLv)) });
  /** 프렌드의 ATK(포우 제외): 레벨 90 이하 설정이면 기본 최대 레벨, 그보다 높으면 그 레벨의 수치(레벨별 표가 없으면 100·120 수치 중 낮은 쪽) */
  const fLv = st.friendLv ?? 90;
  const lentAtk = (s: Servant): number =>
    fLv <= 90 ? s.atk.max : s.growth?.[fLv - 1] ?? (fLv >= 120 ? s.atk[120] : fLv >= 100 ? s.atk[100] : s.atk.max);
  /** 빌린 프렌드(풀스펙 가정) */
  const lentCfg = (s: Servant, role: 'dealer' | 'support' = 'support'): ActorCfg =>
    ({ svt: s, npLv: st.friendNpLv ?? 1, skillLv: 10, atk: lentAtk(s) + 1000, startNp: (st.friendAppendNp ?? st.startNp) + (st.friendStartNp ?? 0), reload: st.friendReload ?? st.reload ?? 0, role, friend: true, ...evPower(s) });
  /** 서포트 자리: 지정 서포트(NPC)가 있으면 그 NPC를 정해진 육성 상태 그대로(예장·어펜드 없음), 없으면 빌린 프렌드 */
  const friendCfg = (s: Servant, role: 'dealer' | 'support' = 'support'): ActorCfg => (npc
    ? { svt: npc.svt, npLv: npc.npLv, skillLv: 10, skillLvs: npc.skillLvs, atk: npc.atk, startNp: 0, reload: 0, role, friend: true, npc: true }
    : lentCfg(s, role));
  // 예장 ATK: 보유한 인연 예장 중 ATK가 가장 높은 것을 주 딜러에게 끼운다고 본다.
  // 예장 없이도 클리어되는 편성은 그대로 두고, 안 되는 편성만 이 예장을 낀 조건으로 다시 계산한다.
  // 이벤트 예장을 쓰는 설정이면 주 딜러의 예장 칸은 이벤트 예장 몫이다(인연 예장의 ATK는 더하지 않는다).
  const ev = eventCeOf(st);
  const atkStock = ev || ceRoom(quest, st) <= 0 ? null : bestAtkStock(stock);
  const plusAtk = atkStock ? ceAtkOf(atkStock) : 0;
  const boostOn = plusAtk > 0 || !!ev;
  const allowDup = st.allowDup !== false;
  const deadline = st.commandSearch && st.commandPreviewMs !== undefined ? performance.now() + st.commandPreviewMs : undefined;
  const expired = () => deadline !== undefined && performance.now() >= deadline;
  let simulated = 0;
  let useCs = false; // 지금 계산에서 령주를 쓸 수 있는가(령주 없이 안 될 때만 켠다)
  let usePlan = st.npPlan !== false; // 지금 계산에서 보구 계획 탐색을 하는가
  // score: 클리어 여부가 아니라 준 대미지로 점수를 매기는 계산. 실패하더라도 어디까지 갔는지가 필요하므로 미리 걸러 내지 않는다.
  const ids = new Map<object, number>();
  const commandMisses = st.commandSearch ? {
    keys: new Set<string>(),
    id: (obj: object) => {
      if (!ids.has(obj)) ids.set(obj, ids.size);
      return ids.get(obj)!;
    },
  } : undefined;
  const run = (lineup: ActorCfg[], mc: MysticCode | null, score = false) => {
    simulated++;
    return simulateBest(lineup, quest, rel, st.maxTurns, st.roll, { mc: mc?.skills, cardNp: st.cardNp, commandSpell: useCs, score: st.score, friendScore: st.friendScore, plan: usePlan, commandSearch: !score && st.commandSearch, prune: score ? false : st.prune, debuff: st.debuff, deadline, commandMisses });
  };
  const dmgOf = (s: SimResult) => s.log.reduce((n, t) => n + t.nps.reduce((m, x) => m + x.hits.reduce((k, h) => k + Math.min(h.dmg, h.hp), 0), 0), 0);

  // 보구로 변신한 뒤에 대미지 보구를 쏘는 서번트(아오코)도 딜러 후보다
  const dealers = pool.filter((p) => p.svt.np?.dmg || p.svt.npTo || p.svt.npNext || p.svt.skTo?.np.dmg || (st.commandSearch && hasCommandControl(p.svt)));
  // 지정 서포트는 스킬만 쓰는 서포터로도 세워 본다
  // 고정 출전 NPC도 스킬만 쓰는 서포터로 세워 본다
  const guestNos = pool.filter((p) => p.guest).map((p) => p.svt.no);
  const friendBan = new Set(st.friendBan ?? []);
  const baseSupports = new Set([...SUPPORT_NOS.filter((n) => allByNo.has(n)), ...(npc ? [npc.svt.no] : []), ...guestNos]);
  const commandSupports = st.commandSearch ? all.filter((s) => canSupportCommands(s) || s.skills.some((k) => k.fn.some((f) =>
    f.t === 'gainStar' && [f.sv].flat().some((v) => (v.Value ?? 0) >= 30)))).map((s) => s.no) : [];
  const extraSupports = new Set(commandSupports.filter((no) => !baseSupports.has(no)));
  const supports = [...new Set([...SUPPORT_NOS.filter((n) => allByNo.has(n)), ...commandSupports, ...baseSupports])];
  const controllers = new Set<number>();
  if (st.commandSearch) {
    for (const s of [...all, ...pool.map((p) => p.svt), ...(npc ? [npc.svt] : [])]) if (hasCommandControl(s)) controllers.add(s.no);
  }
  // 서포터 조합: 없음, 1명, 2명(같은 서번트 2명 포함)
  const combos: number[][] = [[]];
  for (const a of supports) combos.push([a]);
  for (let i = 0; i < supports.length; i++) for (let j = i; j < supports.length; j++) combos.push([supports[i], supports[j]]);

  // ---- 마술예장 후보
  // 지정: 그 예장만. 자동: 예장 없이 먼저 해 보고, 안 되면 이 퀘스트에서 가장 도움이 되는 예장을 쓴다.
  const hasOc = (m: MysticCode) => m.skills.some((k) => k.fn.some((f) => f.t === 'replaceMember'));
  const required = new Set(st.must);
  const ranked = rankDealers(dealers, quest, rel, st);
  const topD = deadline !== undefined ? ranked.quick : dealers.map((d) =>
    ({ d, score: dmgOf(run([cfg(d, 'dealer')], st.mc ?? null, true)) })
  ).sort((a, b) => b.score - a.score).map((x) => x.d);
  let mcList: (MysticCode | null)[] = [st.mc ?? null];
  let mixedMc: MysticCode | undefined;
  if (st.mcAuto?.length) {
    // 대표 편성(대미지 상위 딜러 × 단독·캐스토리아 2기)으로 예장마다 점수를 매긴다
    const cas = allByNo.get(284);
    const samples = topD.slice(0, deadline === undefined ? 12 : 0).flatMap((d) => [[cfg(d, 'dealer')], ...(cas ? [[cfg(d, 'dealer'), lentCfg(cas), lentCfg(cas)]] : [])]);
    let best: MysticCode | null = null, bestScore = -1;
    for (const m of st.mcAuto) {
      if (!m.skills.some((k) => k.fn.some((f) => f.t !== 'replaceMember'))) continue;
      let score = 0;
      for (const lu of samples) { const r = run(lu, m, true); score += r.cleared ? 100000 - r.turns * 1000 : r.broken * 100 + dmgOf(r) / 1e6; }
      if (score > bestScore) { bestScore = score; best = m; }
    }
    // NP가 조금 모자라 못 쏘는 편성이 많으므로 NP 충전 예장도 후보에 둔다:
    // 충전량이 가장 큰 예장과, 충전에 더해 대미지 버프가 가장 좋은 예장
    const lastSv = (f: { sv: unknown }) => { const v = f.sv as { Value?: number } | { Value?: number }[]; return (Array.isArray(v) ? v[v.length - 1] : v).Value ?? 0; };
    const chargeOf = (m: MysticCode) => m.skills.reduce((n, k) => n + k.fn.reduce((x, f) => x + (f.t === 'gainNp' ? lastSv(f) : 0), 0), 0);
    const buffOf = (m: MysticCode) => m.skills.reduce((n, k) => n + k.fn.reduce((x, f) => x + (f.b?.some((b) => ['upNpdamage', 'upAtk', 'upCommandall'].includes(b.t)) ? lastSv(f) * (f.tg === 'ptAll' ? 1.5 : 1) : 0), 0), 0);
    if (deadline !== undefined) best = st.mcAuto.slice().sort((a, b) => buffOf(b) - buffOf(a))[0] ?? null;
    const chargers = st.mcAuto.filter((m) => chargeOf(m) >= 1000);
    const bigCharge = chargers.slice().sort((a, b) => chargeOf(b) - chargeOf(a) || buffOf(b) - buffOf(a))[0] ?? null;
    const buffCharge = chargers.slice().sort((a, b) => buffOf(b) - buffOf(a) || chargeOf(b) - chargeOf(a))[0] ?? null;
    const starCharge = (m: MysticCode) => m.skills.reduce((n, k) => n + k.fn.reduce((sum, f) => sum + (f.t === 'gainStar' ? lastSv(f) : 0), 0), 0);
    const starMc = st.commandSearch ? st.mcAuto.filter((m) => starCharge(m) > 0).sort((a, b) => starCharge(b) - starCharge(a))[0] : undefined;
    // 크리티컬 웨이브와 보구 웨이브를 나눠 맡을 때 각각 쓸 수 있는 공격력·보구 위력 버프를 본다.
    const mixedBuffs = (m: MysticCode) => {
      const funcs = m.skills.flatMap((k) => k.fn);
      const attack = Math.max(0, ...funcs.filter((f) => f.b?.some((b) => b.t === 'upAtk')).map(lastSv));
      const np = Math.max(0, ...funcs.filter((f) => f.b?.some((b) => b.t === 'upNpdamage')).map(lastSv));
      return attack * np;
    };
    mixedMc = st.commandSearch ? st.mcAuto.filter((m) => mixedBuffs(m) > 0).sort((a, b) => mixedBuffs(b) - mixedBuffs(a))[0] : undefined;
    mcList = [null, ...new Set([best, bigCharge, buffCharge, starMc, mixedMc].filter((m): m is MysticCode => !!m))];
  }
  // 후보 예장의 스킬을 모두 가진 가상의 예장: '어느 예장으로도 안 된다'를 한 번에 가려내는 데 쓴다
  const superMc: MysticCode = { id: -1, name: '', skills: mcList.filter((m): m is MysticCode => !!m).flatMap((m) => m.skills) };
  // 오더 체인지: 체크했을 때만, 오더 체인지가 있는 예장으로만
  const ocMc = !st.orderChange ? null
    : st.mcAuto?.length ? (st.mcAuto.find((m) => m.id === 210 && hasOc(m)) ?? st.mcAuto.find(hasOc) ?? null)
      : st.mc && hasOc(st.mc) ? st.mc : null;

  const cores: Core[] = [];
  const coresAtk: Core[] = [];
  let bestFail: CorePart['bestFail'] = null;
  // 시뮬레이션 없이 걸러진 편성(기록이 비어 있다)은 '가장 근접한 실패'로 치지 않는다
  const noteFail = (names: string[], sim: SimResult) => { if (!sim.log.length) return; if (!bestFail || sim.broken > bestFail.sim.broken) bestFail = { names, sim, u: unit }; };
  // 탐색 단위마다 번호를 매기고, 나눠 맡을 때는 자기 몫만 계산한다
  let unit = -1;
  const mine = () => { unit++; return !shard || unit % shard.count === shard.index; };

  /** 전투 결과를 가르는 육성 상태(값이 클수록 유리): 시작 NP, 스킬 재장전, 스킬 레벨, 보구 레벨, (공격 보구면) ATK */
  const specOf = (c: ActorCfg): number[] =>
    [c.startNp, c.reload ?? 0, ...[0, 1, 2].map((i) => c.skillLvs?.[i] ?? c.skillLv), c.npLv, c.append1Lv ?? 0, c.append3Lv ?? 0, c.append4Lv ?? 0, c.power ?? 0, ...(c.svt.np?.dmg || c.svt.npTo || c.svt.npNext || c.svt.skTo?.np.dmg ? [c.atk] : [])];
  // 클래스 스코어가 내 서번트와 프렌드에서 다르면 육성 상태가 같아도 결과가 다를 수 있다
  const scoreDiff = JSON.stringify(st.score ?? null) !== JSON.stringify(st.friendScore ?? null);

  /** 편성의 한 자리. no는 도감 번호. */
  interface Slot {
    no: number; role: 'dealer' | 'support';
    /** 후열에서 시작 / 오더 체인지로 내보낼 자리 / 예장 ATK를 받는 주 딜러 */
    bench?: boolean; swapOut?: boolean; boost?: boolean;
    /** 프렌드 전용 자리(같은 딜러를 빌리는 경우) */
    friendOnly?: boolean;
    /** 보구도 쏘는 서포터(앞 웨이브 담당). 딜러 역할이지만 프렌드여도 된다. */
    sub?: boolean;
  }
  /** 어느 자리를 프렌드로 채울지(-1 = 프렌드 없이 전부 내 서번트). 내 서번트끼리는 겹칠 수 없다. */
  const assignments = (slots: Slot[]): number[] => {
    const out: number[] = [];
    const fixed = slots.findIndex((s) => s.friendOnly);
    for (let f = -1; f < slots.length; f++) {
      if (fixed >= 0 && f !== fixed) continue;
      if (f >= 0 && (slots[f].boost || (slots[f].role === 'dealer' && !slots[f].friendOnly && !slots[f].sub))) continue;
      // 프렌드로 빌릴 수 없는 서번트: 고정 출전 NPC, 편성 제한에 걸린 서번트
      if (f >= 0 && (!allByNo.has(slots[f].no) || friendBan.has(slots[f].no))) continue;
      const own = slots.filter((_, i) => i !== f).map((s) => s.no);
      if (own.some((n) => !byNo.has(n)) || new Set(own).size !== own.length) continue;
      if (npc) {
        // 서포트 자리에는 지정 서포트만 설 수 있다
        if (f >= 0 && slots[f].no !== npc.svt.no) continue;
        if (npc.front) {
          // 전열 고정: 전투에 쓰든 안 쓰든 전열 한 자리를 차지한 채 시작한다
          if (f >= 0 ? slots[f].bench : slots.filter((s) => !s.bench).length > 2) continue;
        }
      } else if (f >= 0 && !allowDup && own.includes(slots[f].no)) continue;
      out.push(f);
    }
    return out;
  };
  /**
   * 편성 하나를 시뮬레이션해 클리어되면 코어로 등록한다.
   * 반환: 0 = 실패, 1 = 예장 ATK 없이 클리어, 2 = 예장 ATK를 더해야 클리어.
   * 전투 결과는 누가 프렌드든 같다고 보고(프렌드는 풀스펙 가정) 내 서번트가 가장 많은 배치로 한 번만 계산한다.
   */
  const tryLineup = (slots: Slot[], mcs: (MysticCode | null)[]): number => {
    if (expired()) return 0;
    // 커맨드 모드에서 추가한 서포터는 카드 확정이 가능한 편성에만 붙인다.
    if (slots.some((s) => (s.role === 'support' || s.sub) && extraSupports.has(s.no)) && !slots.some((s) => controllers.has(s.no))) return 0;
    const as = assignments(slots);
    if (!as.length) return 0;
    /** 프렌드 자리를 f0로 놓고 계산한다. 클리어되면 조건(마술예장·예장 ATK)을 가장 덜어 낸 결과를 돌려준다. */
    const attemptBase = (f0: number): { sim: SimResult; mc: MysticCode | null; atk: boolean; lu: ActorCfg[] } | null => {
      const mk = (on: boolean): ActorCfg[] => {
        // 주 딜러부터 장착한다. 자동 설정에서 남는 장수는 전투에 참여하는 내 서포터에게도 장착한다.
        const evAt = new Set<number>();
        if (on && ev) {
          const order = slots.map((_, i) => i).filter((i) => i !== f0 && (ev.automatic || slots[i].role === 'dealer') && !byNo.get(slots[i].no)?.guest)
            .sort((a, b) => Number(!!slots[b].boost) - Number(!!slots[a].boost) ||
              Number(slots[b].role === 'dealer') - Number(slots[a].role === 'dealer'));
          for (const i of order.slice(0, ev.count)) evAt.add(i);
        }
        return slots.map((s, i) => {
          const c = i === f0 ? friendCfg(allByNo.get(s.no)!, s.role) : cfg(byNo.get(s.no)!, s.role, on && s.boost ? plusAtk : 0);
          return {
            ...c, ...(ev && evAt.has(i) ? { atk: c.atk + (ev.atk ?? 0), startNp: c.startNp + ev.np,
              power: (c.power ?? 0) + ev.power, ceBuffs: ev.buffs, ev: true } : {}),
            bench: s.bench, swapOut: s.swapOut, main: s.boost,
          };
        });
      };
      const lu0 = mk(!!ev?.automatic);
      const hasAutoCe = lu0.some((a) => a.ev);
      const tryBoost = boostOn && !ev?.automatic;
      const lu1 = tryBoost ? mk(true) : lu0;
      // 대부분의 편성은 실패한다. 그래서 가장 유리한 조건(예장 ATK + 후보 예장의 스킬을 전부 가진 가상의 예장)부터
      // 계산해, 그걸로도 안 되면 한 번에 포기한다.
      let topMc = mcs.length > 2 ? superMc : mcs[mcs.length - 1];
      let top = mcs.length > 1 || tryBoost ? run(lu1, topMc) : null;
      // 가상 예장은 버프 선택·소비 시점이 달라 실제 예장으로만 성립하는 진행을 놓칠 수 있다.
      if (top && !top.cleared && topMc === superMc && mixedMc && mcs.includes(mixedMc)
        && slots.some((s) => controllers.has(s.no)) && !expired()) {
        topMc = mixedMc;
        top = run(lu1, topMc);
      }
      if (top && !top.cleared) { noteFail(lu0.map((x) => x.svt.name), top); return null; }
      const test = (mc: MysticCode | null, lineup: ActorCfg[]) => top && mc === topMc && lineup === lu1 ? top : expired() ? null : run(lineup, mc);
      // 되는 편성이면 가장 가벼운 조건부터 찾는다: 첫 예장(보통 없음)·예장 ATK 없음
      const first = test(mcs[0], lu0);
      if (first?.cleared) return { sim: first, mc: mcs[0], atk: hasAutoCe, lu: lu0 };
      if (mcs.length === 1 && !tryBoost) { if (first) noteFail(lu0.map((x) => x.svt.name), first); return null; }
      // 되는 것을 확인했으니 실제 조건을 찾는다: 마술예장만 → 예장 ATK만 → 둘 다
      for (const m of mcs.slice(1)) { const r = test(m, lu0); if (r?.cleared) return { sim: r, mc: m, atk: hasAutoCe, lu: lu0 }; }
      if (tryBoost) {
        const r0 = test(mcs[0], lu1);
        if (r0?.cleared) return { sim: r0, mc: mcs[0], atk: true, lu: lu1 };
        for (const m of mcs.slice(1)) { const r = test(m, lu1); if (r?.cleared) return { sim: r, mc: m, atk: true, lu: lu1 }; }
      }
      if (first) noteFail(lu0.map((x) => x.svt.name), first);
      return null;
    };
    // 령주는 아껴 쓴다: 령주 없이 먼저 해 보고, 안 될 때만 령주를 쓴 계산을 한다
    const attempt = (f0: number) => {
      if (expired()) return null;
      const plain = attemptBase(f0);
      if (plain || !st.commandSpell || expired()) return plain && { ...plain, cs: false };
      useCs = true;
      const withCs = attemptBase(f0);
      useCs = false;
      return withCs && { ...withCs, cs: true };
    };
    const push = (f: number, r: { sim: SimResult; mc: MysticCode | null; atk: boolean; cs?: boolean; lu: ActorCfg[] }) => {
      const own = slots.filter((_, i) => i !== f);
      const roles = new Map<number, 'dealer' | 'support'>(own.map((s) => [s.no, s.role]));
      (r.atk ? coresAtk : cores).push({
        own: own.map((s) => byNo.get(s.no)!), friend: f >= 0 ? allByNo.get(slots[f].no)! : null,
        friendRole: f >= 0 ? slots[f].role : undefined, roles, sim: r.sim, mc: r.mc, cs: r.cs,
        bench: new Set(own.filter((s) => s.bench).map((s) => s.no)), friendBench: f >= 0 && !!slots[f].bench,
        swapOut: slots.find((s) => s.swapOut)?.no,
        seq: slots.map((s, i) => ({ s, i })).filter((x) => !x.s.bench).map((x) => (x.i === f ? 'f' : String(x.s.no))),
        u: unit, lu: r.lu,
      });
    };
    // 프렌드가 내 서번트와 조건이 다르면(시작 NP 예장) 프렌드 자리마다 따로 계산한다.
    // 그렇지 않으면 전투 결과는 누가 프렌드든 같다고 보고 내 서번트가 가장 많은 배치로 한 번만 계산한다.
    // 이벤트 예장도 내 딜러만 끼므로 누가 프렌드인지에 따라 결과가 달라진다.
    if (st.friendStartNp || npc || ev) {
      let best = 0;
      for (const f of as) { const r = attempt(f); if (r) { push(f, r); best = best === 1 ? 1 : r.atk ? 2 : 1; } }
      return best;
    }
    // 프렌드는 조건 탭의 프렌드 설정(어펜드·보구 레벨·레벨)으로, 내 서번트는 등록한 육성 상태로 계산한다.
    // 누가 프렌드인지에 따라 전투 조건이 달라지므로, 조건이 같은 배치끼리만 계산 결과를 함께 쓴다.
    const groups = new Map<string, { fs: number[]; specs: number[][] }>();
    for (const f of as) {
      const specs = slots.map((s, i) => specOf(i === f ? friendCfg(allByNo.get(s.no)!, s.role) : cfg(byNo.get(s.no)!, s.role)));
      const key = slots.map((s, i) => `${s.no}:${s.role}:${+!!s.bench}${+!!s.swapOut}${+!!s.boost}:${specs[i].join(',')}${scoreDiff && i === f ? ':f' : ''}`).sort().join('|');
      const g = groups.get(key);
      if (g) g.fs.push(f); else groups.set(key, { fs: [f], specs });
    }
    let best = 0;
    const failed: number[][][] = [];
    for (const g of groups.values()) {
      // 이미 실패한 배치보다 모든 자리의 조건이 같거나 나쁘면 계산하지 않는다
      if (!scoreDiff && failed.some((x) => g.specs.every((v, i) => v.every((n, k) => n <= x[i][k])))) continue;
      const r = attempt(g.fs[0]);
      if (!r) { failed.push(g.specs); continue; }
      for (const f of g.fs) push(f, r);
      best = best === 1 ? 1 : r.atk ? 2 : 1;
    }
    return best;
  };
  const sup = (no: number, o: Partial<Slot> = {}): Slot => ({ no, role: 'support', ...o });
  const deal = (d: PoolEntry, o: Partial<Slot> = {}): Slot => ({ no: d.svt.no, role: 'dealer', ...o });

  const packPart = (): CorePart => ({
    cores: cores.map(pack), coresAtk: coresAtk.map(pack), simulated, bestFail, noOc: !!st.orderChange && !ocMc,
    autoMc: st.mcAuto?.length ? (mcList.slice(1).map((m) => m!.name.replace(/^마술예장 /, '')).join(', ') || null) : undefined,
  });
  if (deadline !== undefined) {
    // 카드 고정 요원과 딜러를 먼저 묶고, 여러 딜러·서포터에 고르게 시간을 쓴다.
    // 한 스킬로 스타 50개를 주는 서포터를 일반 서포터 상한 안에 먼저 넣는다.
    // 조건부 효과의 실제 발동 여부는 전투 시점에 다시 판정한다.
    const burst = new Set(supports.filter((no) => {
      const own = byNo.get(no);
      return (own?.svt ?? allByNo.get(no))?.skills.some((sk, i) => sk.fn.some((f) => {
        if (f.t !== 'gainStar') return false;
        const level = own?.skillLvs?.[i] ?? own?.skillLv ?? 10;
        const sv = Array.isArray(f.sv) ? f.sv[Math.min(level, f.sv.length) - 1] : f.sv;
        return (sv?.Value ?? 0) >= 50;
      }));
    }));
    const priority = (no: number) => 4 * Number(required.has(no)) + 2 * Number(byNo.has(no)) + Number(burst.has(no));
    // 내 딜러의 카드를 고정해 줄 수 있는 프렌드는 자신 카드만 고정하는 내 서번트보다 먼저 본다.
    const rigPriority = (no: number) => {
      const svt = byNo.get(no)?.svt ?? allByNo.get(no);
      return 8 * Number(required.has(no)) + 4 * Number(!!svt && canGiveCommandControl(svt))
        + 2 * Number(!!svt && canMonopolize(svt)) + Number(byNo.has(no));
    };
    const rigs = [...controllers].sort((a, b) => rigPriority(b) - rigPriority(a));
    const helpers = supports.filter((no) => !controllers.has(no)).sort((a, b) => priority(b) - priority(a)).slice(0, 12);
    const locks = supports.filter((no) => {
      const svt = byNo.get(no)?.svt ?? allByNo.get(no);
      return svt && keepsHand(svt);
    });
    // 다른 딜러에게 패를 몰아주는 경우도 패 고정 서포터가 일반 후보 상한 밖으로 밀리지 않게 한다.
    const withLock = [...new Set([...locks.filter((no) => !controllers.has(no)), ...helpers])];
    const candidates: { slots: Slot[]; rank: number }[] = [];
    const add = (slots: Slot[], rank: number) => { candidates.push({ slots, rank }); };
    const quickDealers = [...new Set([...topD.slice(0, 16), ...topD.filter((d) => controllers.has(d.svt.no))])];
    for (const [index, d] of quickDealers.entries()) {
      const i = index + (ranked.weak.has(d) ? quickDealers.length : 0);
      const main = deal(d, { boost: true });
      const no = d.svt.no;
      add([main], i);
      // 독점 딜러에게 패 고정과 스타 공급을 따로 붙이면 다음 턴에도 같은 패로 공격할 수 있다.
      if (canMonopolize(d.svt)) {
        for (const lock of locks) for (const stars of burst) {
          if (lock === no || stars === no || stars === lock || controllers.has(stars)) continue;
          add([main, sup(lock), sup(stars)], i + 1);
        }
      }
      // 보스 담당과 앞 웨이브 담당의 클래스가 다르면 두 딜러가 보구를 나누는 편성도 본다.
      if (d === ranked.specialists.at(-1)) {
        for (const other of new Set(ranked.specialists)) {
          if (other.svt.cls === d.svt.cls) continue;
          const sub = deal(other);
          add([main, sub], i + 1);
          for (const [j, rig] of rigs.entries()) if (rig !== no && rig !== sub.no) add([main, sub, sup(rig)], i + 2 + j);
        }
      }
      for (const [j, rig] of rigs.entries()) {
        if (rig === no && !allowDup) continue;
        const svt = byNo.get(rig)?.svt ?? allByNo.get(rig);
        const partners = svt && canMonopolize(svt) ? withLock : helpers;
        const control = sup(rig);
        const rank = i + j * 2;
        add([main, control], rank);
        const double = allowDup && rig !== no && byNo.has(rig);
        if (double) add([main, control, sup(rig, { friendOnly: true })], rank);
        for (const [k, helper] of partners.entries()) if (helper !== no) add([main, control, sup(helper)], rank + 2 + k);
        // 카드 고정 요원이 공격 보구도 맡으면 내 서번트의 이벤트 예장 차지를 활용할 수 있다.
        if (ev && ev.count > 1 && rig !== no && byNo.get(rig)?.svt.np?.dmg) {
          const secondary = sup(rig, { role: 'dealer', sub: true });
          add([main, secondary], rank + 1);
          if (double) add([main, secondary, sup(rig, { friendOnly: true })], rank + 1);
          for (const [k, helper] of partners.entries()) if (helper !== no) add([main, secondary, sup(helper)], rank + 3 + k);
        }
      }
      for (const [j, helper] of helpers.entries()) if (helper !== no) {
        add([main, sup(helper)], i + 4 + j);
        if (allowDup && byNo.has(helper)) add([main, sup(helper), sup(helper, { friendOnly: true })], i + 6 + j);
      }
    }
    candidates.sort((a, b) => a.rank - b.rank);
    for (const { slots } of candidates) {
      if (expired()) break;
      if (!mine()) continue;
      tryLineup(slots, mcList);
    }
    return packPart();
  }

  const total = dealers.filter((_, i) => !shard || i % shard.count === shard.index).length * combos.length;
  let done = 0;
  let plain = 0; // 딜러 1기 + 서포터 편성으로 예장 ATK 없이 클리어된 수
  for (const d of ranked.order) {
    if (!mine()) continue;
    const okSingles = new Set<number>();
    let soloOk = false;
    for (const combo of combos) {
      done++;
      if (soloOk || combo.includes(d.svt.no)) continue;
      if (combo.some((n) => okSingles.has(n))) continue; // 더 작은 조합으로 이미 클리어 가능
      let got = tryLineup([deal(d, { boost: true }), ...combo.map((n) => sup(n))], mcList);
      // 안 되면 서포터도 보구를 쏘는 운용: 서포터가 앞 웨이브를 맡고 딜러는 마지막 웨이브에 집중한다
      if (!got && quest.waves.length > 1 && combo.some((n) => allByNo.get(n)?.np?.dmg)) {
        // 보구 계획 탐색은 역할과 무관하게 같은 조합을 보므로 위에서 이미 했다: 여기서는 웨이브 분담 운용만 본다
        const keep = usePlan;
        usePlan = false;
        got = tryLineup([deal(d, { boost: true }), ...combo.map((n): Slot => (allByNo.get(n)?.np?.dmg ? { no: n, role: 'dealer', sub: true } : sup(n)))], mcList);
        usePlan = keep;
      }
      if (got) {
        if (got === 1) plain++;
        if (combo.length === 0) soloOk = true;
        else if (combo.length === 1) okSingles.add(combo[0]);
      }
    }
    // 프렌드로 같은 딜러를 빌려 보구를 번갈아 쓰는 편성(프렌드 보구 레벨은 조건 탭의 설정, 기본 1)
    if (allowDup && !soloOk && !tryLineup([deal(d, { boost: true }), deal(d, { friendOnly: true })], mcList)) {
      for (const n of supports) if (n !== d.svt.no) tryLineup([deal(d, { boost: true }), deal(d, { friendOnly: true }), sup(n)], mcList);
    }
    onProgress?.(done, total);
  }

  // 지정 서포트가 주 딜러인 편성(내 딜러 없이 서포터만 붙인다)
  if (npc?.svt.np?.dmg && mine()) {
    const me: Slot = { no: npc.svt.no, role: 'dealer', friendOnly: true };
    for (const combo of combos) if (!combo.includes(npc.svt.no)) tryLineup([me, ...combo.map((n) => sup(n))], mcList);
  }

  // 딜러 후보: 혼자서 준 대미지가 큰 딜러 + 마지막 웨이브(보스)에 강한 딜러
  const top = topD.slice(0, 14);
  if (dealers.length > 1) {
    const lastQuest: QuestData = { ...quest, waves: [quest.waves[quest.waves.length - 1]], waveCalls: undefined };
    const finishers = dealers
      .map((d) => ({ d, score: dmgOf(simulateBest([{ ...cfg(d, 'dealer'), startNp: 10000 }], lastQuest, rel, 1, st.roll, { cardNp: st.cardNp, score: st.score, prune: false, debuff: st.debuff })) }))
      .sort((a, b) => b.score - a.score).slice(0, 8).map((x) => x.d);
    for (const d of finishers) if (!top.includes(d)) top.push(d);
  }

  // 딜러 2~3명 조합. 딜러 1명 편성이 있더라도 항상 시도한다(인연용 자리가 줄지만 더 적은 조건으로 깨지는 경우가 있다).
  void plain;
  if (dealers.length > 1) {
    const single = combos.filter((c) => c.length <= 1);
    for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) {
      if (!mine()) continue;
      for (const c of single) if (tryLineup([deal(top[i], { boost: true }), deal(top[j]), ...c.map((n) => sup(n))], mcList) && c.length === 0) break;
    }
    // 같은 딜러 2기(내 것 + 프렌드)에 다른 딜러 1기를 더한 편성
    if (allowDup) for (const d of top) if (mine()) for (const d2 of top) if (d2 !== d) tryLineup([deal(d, { boost: true }), deal(d, { friendOnly: true }), deal(d2)], mcList);
    // 내 딜러 3기
    const t3 = top.slice(0, 12);
    for (let i = 0; i < t3.length; i++) for (let j = i + 1; j < t3.length; j++) if (mine()) for (let k = j + 1; k < t3.length; k++) {
      tryLineup([deal(t3[i], { boost: true }), deal(t3[j]), deal(t3[k])], mcList);
    }
  }

  // ---- 후열 교체를 쓰는 편성
  const subD = top.slice(0, 20);
  const optSup: (number | null)[] = [null, ...supports];
  // 보구를 쓰면 퇴장하는 서번트(아라쉬, 진궁 등): 퇴장한 자리에 후열 선두가 들어와 오더 체인지와 비슷한 효과를 낸다
  for (const x of dealers.filter((p) => p.svt.np?.dies)) {
    for (const d of subD) {
      if (d === x || !mine()) continue;
      for (const s1 of optSup) for (const s2 of optSup) {
        if (x.svt.np!.dies === 'ally') {
          // 진궁: 선두의 다른 아군(스킬을 다 쓴 서포터)을 제물로 쓴다
          if (s1 === null) continue;
          tryLineup([deal(x), sup(s1), deal(d, { boost: true }), ...(s2 === null ? [] : [sup(s2, { bench: true })])], mcList);
        } else {
          if (s2 === null && s1 === null) continue;
          tryLineup([deal(x), deal(d, { boost: true }), ...(s1 === null ? [] : [sup(s1)]), ...(s2 === null ? [] : [sup(s2, { bench: true })])], mcList);
        }
      }
    }
    onProgress?.(done, total);
  }
  // 오더 체인지: 서포터 하나의 스킬을 다 쓰고 후열의 다른 서포터와 바꾼다
  if (ocMc) {
    for (const d of subD) {
      for (const s1 of optSup) if (mine()) for (const s2 of supports) for (const s3 of supports) {
        tryLineup([deal(d, { boost: true }), ...(s1 === null ? [] : [sup(s1)]), sup(s2, { swapOut: true }), sup(s3, { bench: true })], [ocMc]);
      }
      onProgress?.(done, total);
    }
  }

  return packPart();
}

/** 2단계: 찾은 코어(여러 워커의 몫을 합친 것) 위에서 인연을 최적화해 결과를 만든다. */
export function finishSearch(parts: CorePart[], pool: PoolEntry[], all: Servant[], stock: CEStock[], quest: QuestData, st: Settings, rel?: Rel): SearchOutput {
  return prepareSearchResults(parts, pool, all, stock, quest, st, rel).output;
}

export function prepareSearchResults(parts: CorePart[], pool: PoolEntry[], all: Servant[], stock: CEStock[], quest: QuestData, st: Settings, rel?: Rel) {
  const asked = st;
  ({ pool, all, st } = questRules(pool, all, quest, st));
  const byNo = new Map(pool.map((p) => [p.svt.no, p]));
  const allByNo = new Map(all.map((s) => [s.no, s]));
  const mcById = new Map([st.mc, ...(st.mcAuto ?? [])].filter((m): m is MysticCode => !!m).map((m) => [m.id, m]));
  const ev = eventCeOf(st);
  const atkStock = ev || ceRoom(quest, st) <= 0 ? null : bestAtkStock(stock);
  const evCount = (c: Core) => c.lu.filter((x) => x.ev && !x.friend).length;
  const unpack = (c: PackedCore): Core => ({
    own: c.own.map((n) => byNo.get(n)!), friend: c.friend === null ? null : allByNo.get(c.friend)!, friendRole: c.friendRole, roles: new Map(c.roles), sim: c.sim,
    mc: c.mc === null ? null : mcById.get(c.mc) ?? null, cs: c.cs, bench: new Set(c.bench), friendBench: c.friendBench, swapOut: c.swapOut, seq: c.seq, u: c.u,
    lu: c.lu.map(({ no, ...rest }) => ({ ...rest, svt: rest.friend ? allByNo.get(no)! : byNo.get(no)!.svt })),
  });
  // 단위 번호순으로 합치면 한 번에 찾았을 때와 순서가 같다(같은 단위 안의 순서는 그대로 둔다)
  const merge = (pick: (p: CorePart) => PackedCore[]) => parts.flatMap(pick).map(unpack).sort((a, b) => a.u - b.u);
  const cores = merge((p) => p.cores), coresAtk = merge((p) => p.coresAtk);
  const simulated = parts.reduce((n, p) => n + p.simulated, 0);
  let bestFail: CorePart['bestFail'] = null;
  for (const p of parts) if (p.bestFail && (!bestFail || p.bestFail.sim.broken > bestFail.sim.broken || (p.bestFail.sim.broken === bestFail.sim.broken && p.bestFail.u < bestFail.u))) bestFail = p.bestFail;
  const noOc = parts.some((p) => p.noOc);

  /** 클리어되는 편성들 위에서 인연을 최적화한다. 프렌드 예장은 전투에 영향이 없으므로 여기서만 바뀐다. */
  const rank = (s2: Settings): PartyResult[] => {
    // 예장 ATK가 필요한 편성은 그 예장을 반드시 포함하는 조건으로 인연을 따로 최적화한다
    const all2 = [...optimizeBond(cores, pool, stock, quest, s2, null), ...(atkStock ? optimizeBond(coresAtk, pool, stock, quest, s2, atkStock) : [])];
    // 이벤트 예장이 필요한 편성: 끼는 장수만큼 예장 칸과 코스트를 미리 뺀 조건으로 인연을 최적화한다
    if (ev) for (let n = 1; n <= 5; n++) all2.push(...optimizeBond(coresAtk.filter((c) => evCount(c) === n), pool, stock, quest, s2, eventCeStock(ev), n));
    // 인연이 같으면 턴이 적고, 조건(예장 ATK·마술예장·교체)이 덜 붙은 편성을 앞에 둔다
    const burden = (r: PartyResult) => Number(!!r.atkCe) + (r.eventCe?.dealers.length ?? 0) + Number(!!r.mc) + Number(r.back.some((m) => m.sub)) + (r.cs ? 3 : 0);
    all2.sort((a, b) => (b.focus ?? 0) - (a.focus ?? 0) || b.total - a.total || a.turns - b.turns || burden(a) - burden(b) || a.cost - b.cost);
    // 멤버 구성이 완전히 같은 결과는 하나만
    const seen = new Set<string>();
    return all2.filter((r) => {
      const k = [...r.front, ...r.back].filter((m) => m.svt).map((m) => m.svt.no + (m.friend ? 'f' : '')).sort().join(',') + '|' + r.ces.map((c) => c.ce.no).sort().join(',');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  let ranked = rank(st);
  let autoFriendCe: string | null | undefined;
  if (st.friendCeAuto && !st.friendStartNp && (cores.length || coresAtk.length)) {
    // 후보: 조건마다 프렌드가 꼈을 때 수치가 가장 큰 예장 하나씩(조건 없는 % 중에서는 칼데아 티타임), 고정치 하나
    const supVal = (c: BondCE) => (c.sup ?? c.val)[1];
    const byCond = new Map<string, BondCE>();
    for (const c of stock.map((s) => s.ce)) {
      const key = c.kind === 'flat' ? 'flat' : JSON.stringify(c.cond);
      const cur = byCond.get(key);
      if (!cur || supVal(c) > supVal(cur)) byCond.set(key, c);
    }
    autoFriendCe = null;
    for (const c of byCond.values()) {
      const r = rank({ ...st, friendCe: { no: c.no, mlb: true } });
      if (r[0] && (!ranked[0] || (r[0].focus ?? 0) > (ranked[0].focus ?? 0) || ((r[0].focus ?? 0) === (ranked[0].focus ?? 0) && r[0].total > ranked[0].total))) { ranked = r; autoFriendCe = c.name; }
    }
  }
  // 보여 줄 결과만, 없어도 클리어되는 스킬을 뺀다. 마술예장·령주 스킬이 하나도 남지 않으면 그 조건도 뗀다.
  const bySim = new Map<SimResult, Core>();
  const rankedSims = new Set(ranked.map((r) => r.sim));
  for (const c of [...cores, ...coresAtk]) if (rankedSims.has(c.sim) && !bySim.has(c.sim)) bySim.set(c.sim, c);
  const trimmed = new Map<SimResult, SimResult>();
  const display = (rows: PartyResult[]) => rows.slice(0, st.topN).map((r) => {
    if (!rel || !quest.waves.length) return r;
    const core = bySim.get(r.sim);
    if (!core) return r;
    let t = trimmed.get(r.sim);
    if (!t) {
      const opt = { mc: core.mc?.skills, cardNp: st.cardNp, commandSpell: !!core.cs, score: st.score, friendScore: st.friendScore, roll: st.roll, debuff: st.debuff };
      const base = trimSkills(core.lu, quest, rel, opt, r.sim);
      const trials = core.lu.map((a) => a.friend || a.npc ? undefined : byNo.get(a.svt.no)?.appendTrials);
      t = checkAppends(core.lu, quest, rel, opt, base, trials);
      trimmed.set(r.sim, t);
    }
    const ops = t.log.flatMap((x) => x.ops ?? []);
    const usedCs = t.log.some((x) => x.skills.some((k) => k.skill === COMMAND_SPELL_NAME));
    const masterUses = ops.filter((o) => o[0] === 's' && o[1] === -1).length - (usedCs ? 1 : 0);
    return { ...r, sim: t, turns: t.turns, cs: usedCs ? r.cs : undefined, mc: masterUses || ops.some((o) => o[0] === 'x') ? r.mc : undefined };
  });
  const results = display(ranked);
  // 화면에 처음 보이는 순위에 관계없이, 확정 편성에 들어간 서번트마다 후보를 모아 둔다.
  const byServant = new Map<number, { servant: ResultServant; matches: PartyResult[] }>();
  for (const r of ranked) {
    const seen = new Set<number>();
    for (const { svt } of [...r.front, ...r.back]) {
      if (!svt || seen.has(svt.no)) continue;
      seen.add(svt.no);
      let group = byServant.get(svt.no);
      if (!group) {
        group = { servant: { no: svt.no, name: svt.name, face: svt.face, count: 0 }, matches: [] };
        byServant.set(svt.no, group);
      }
      group.servant.count++;
      if (group.matches.length < st.topN) group.matches.push(r);
    }
  }
  const feasible = cores.length + coresAtk.length;
  let note: string | undefined;
  if (st.must?.length && feasible && !results.length) {
    const missing = (st.must ?? []).filter((no) => !byNo.has(no)).map((no) => allByNo.get(no)?.name ?? `#${no}`);
    note = missing.length
      ? `필수 포함 서번트가 서번트 풀에 없습니다: ${missing.join(', ')}. 보유 서번트만 쓰는 중이라면 "내 서번트"에 등록되어 있는지 확인하세요.`
      : `클리어되는 조합은 있지만, 필수 포함 서번트를 모두 넣으면 자리(내 서번트 5기, 고정 출전 NPC 포함${st.mustFront?.length ? ', 전열 3자리' : ''})나 코스트가 모자랍니다.`;
  }
  const plain = plainCes(st);
  if (plain.length && !results.length) {
    if (ceRoom(quest, st) < 0) note = `이벤트 예장 ${plain.length}장을 낄 자리가 없습니다. 고정 출전 NPC는 예장을 바꿀 수 없어 이 퀘스트에서는 ${5 - (quest.guests?.length ?? 0)}장까지 낄 수 있습니다.`;
    else if (feasible && !note) note = `클리어되는 조합은 있지만, 이벤트 예장 ${plain.length}장(코스트 ${plain.reduce((n, c) => n + c.ce.cost, 0)})을 끼면 코스트나 예장 칸이 모자랍니다. 장수를 줄이거나 등급을 낮춰 보세요.`;
  }
  if (noOc) note = [note, '오더 체인지를 켰지만 고른 마술예장에 오더 체인지가 없어 쓰지 않았습니다. 마술예장을 자동 선택으로 두거나 전투복·결전용 제복을 고르세요.'].filter(Boolean).join(' ');
  const fail = bestFail as CorePart['bestFail'];
  const output: SearchOutput = { results, simulated, feasible, bestFail: feasible || !fail ? null : { names: fail.names, sim: fail.sim }, note, autoFriendCe, autoMc: parts[0]?.autoMc };
  return {
    output,
    servants: [...byServant.values()].map((g) => g.servant),
    forServant: (no: number) => display(byServant.get(no)?.matches ?? []),
  };
}

// ---------------------------------------------------------------- 인연 포인트 최적화

// 한국 서버 게임 상수(Atlas NiceConstant): STARTING_MEMBER_FRIENDSHIP_RATE 1200, MAX_FRIEND_SHIP_UP_RATIO 3000
/** 전열에 선 내 서번트 본인에게 붙는 보너스(‰) */
export const FRONT_OWN = 200;
/** 프렌드 서포트가 전열에 서면 파티 전원에게 붙는 보너스(‰) */
export const FRONT_FRIEND = 40;
/** 인연 15인 내 서번트 1기마다 파티 전원에게 붙는 보너스(‰). 예장 %와 합산된다. */
export const BOND15 = 250;
/** 예장·이벤트 % 합의 상한(‰) */
export const PCT_CAP = 3000;
// 5기 편성의 평균 전열 보너스(내 서번트 3기 전열 = 프렌드 포함 2기 전열 = 12%). 조건 없는 예장을 고를 때의 근사치.
const AVG_FRONT = 1.12;
/** 인연 우선 서번트의 가중치(다른 서번트 1기 = 1) */
const FOCUS_WEIGHT = 1000;

/** 인연 포인트 = 내림(내림(기본치 × (1 + 전열 보너스)) × (1 + % 합)) + 고정치. 찻주전자 배수는 이 값에 곱한다. */
export function bondFor(base: number, front: number, pct: number, flat: number): number {
  const b = Math.floor((base * (1000 + front)) / 1000);
  return Math.floor((b * (1000 + Math.min(pct, PCT_CAP))) / 1000) + flat;
}

interface UniItem { ce: BondCE; mlb: boolean; cost: number; g: number; pct: number; flat: number; atk: number }
interface Node { item: UniItem; prev: Node | null; pct: number; flat: number }

/**
 * forced: 반드시 포함할 예장(주 딜러에게 끼우는 ATK 예장, 또는 딜러들이 끼는 이벤트 예장). nForced장만큼 예장 칸과 코스트를 미리 차지한다.
 */
function optimizeBond(cores: Core[], pool: PoolEntry[], stock: CEStock[], quest: QuestData, st: Settings, forced: CEStock | null, nForced = forced ? 1 : 0): PartyResult[] {
  if (!cores.length) return [];
  const npc = quest.npc;
  const base = quest.bond;
  const isEv = forced?.ce.no === EVENT_CE_NO;
  // 딜러용으로 장착한 만큼 같은 등급의 일반 이벤트 예장을 빼서 슬롯과 코스트가 중복되지 않게 한다.
  const plain = plainCes(st, isEv ? nForced : 0);
  const cap = st.costCap - plain.reduce((n, c) => n + c.ce.cost, 0) - (forced ? forced.ce.cost * nForced : 0);
  if (cap < 0) return [];
  const SLOTS = 5;                 // 내 서번트 자리(고정 출전 NPC 포함)
  const nGuests = pool.filter((p) => p.guest).length;
  const CE_SLOTS = 5 - nGuests - nForced - plain.length;    // 자유롭게 고를 수 있는 예장 칸(고정 출전 NPC는 예장을 끼지 않는다)
  if (CE_SLOTS < 0) return [];
  const pctOf = (s: CEStock) => s.ce.val[s.mlb ? 1 : 0];
  const xVal = forced ? pctOf(forced) : 0;
  const xCondFor = (traits: number[]) => (forced && forced.ce.kind === 'pct' && forced.ce.cond.length && condMatch(forced.ce.cond, traits) ? xVal : 0);
  const xUni = forced && forced.ce.kind === 'pct' && !forced.ce.cond.length ? xVal : 0;
  const xFlat = forced && forced.ce.kind === 'flat' ? xVal : 0;

  // 프렌드 예장: 슬롯·코스트를 쓰지 않고 효과만 더해진다
  const fStock = st.friendCe ? stock.find((s) => s.ce.no === st.friendCe!.no) : undefined;
  const fCe = fStock?.ce ?? null;
  const fMlb = st.friendCe?.mlb ? 1 : 0;
  const fPct = fCe && fCe.kind === 'pct' ? (fCe.sup ? fCe.sup[fMlb] : fCe.val[fMlb]) : 0;
  const fFlat = fCe && fCe.kind === 'flat' ? fCe.val[fMlb] : 0;
  const friendPctFor = (traits: number[]) => (fCe && fCe.kind === 'pct' && condMatch(fCe.cond, traits) ? fPct : 0);

  // 조건부 예장은 조건별로 묶는다(영령봉마 7종은 같은 조건)
  interface CondType { cond: number[][]; copies: { ce: BondCE; mlb: boolean; pct: number; cost: number }[] }
  const condTypes: CondType[] = [];
  const uni: UniItem[] = [];
  for (const s of stock) {
    const have = s.count - (forced && s.ce.no === forced.ce.no ? 1 : 0);
    if (have <= 0) continue;
    const n = Math.min(have, CE_SLOTS);
    if (s.ce.kind === 'pct' && s.ce.cond.length) {
      const key = JSON.stringify(s.ce.cond);
      let t = condTypes.find((x) => JSON.stringify(x.cond) === key);
      if (!t) condTypes.push((t = { cond: s.ce.cond, copies: [] }));
      for (let i = 0; i < n; i++) t.copies.push({ ce: s.ce, mlb: s.mlb, pct: pctOf(s), cost: s.ce.cost });
    } else {
      const isFlat = s.ce.kind === 'flat';
      const g = isFlat ? pctOf(s) : (base * AVG_FRONT * pctOf(s)) / 1000;
      for (let i = 0; i < n; i++) uni.push({ ce: s.ce, mlb: s.mlb, cost: s.ce.cost, g, pct: isFlat ? 0 : pctOf(s), flat: isFlat ? pctOf(s) : 0, atk: s.atk ?? s.ce.atk });
    }
  }
  for (const t of condTypes) t.copies.sort((a, b) => b.pct - a.pct || a.cost - b.cost);
  // 인연 효과와 코스트가 같으면 ATK가 높은 예장을 고른다(예: 칼데아 티타임 대신 명탐정 폼즈).
  // 아래 계산은 먼저 본 예장을 유지하므로 ATK가 높은 순으로 늘어놓는다.
  uni.sort((a, b) => b.atk - a.atk);

  // 조건 없는 예장: 슬롯 j개, 코스트 c 이하에서 얻는 서번트 1기당 최대 이득
  const dp: number[][] = [], pick: (Node | null)[][] = [];
  for (let j = 0; j <= CE_SLOTS; j++) { dp.push(new Array(cap + 1).fill(j === 0 ? 0 : -1)); pick.push(new Array(cap + 1).fill(null)); }
  for (const it of uni) {
    for (let j = CE_SLOTS; j >= 1; j--) for (let c = cap; c >= it.cost; c--) {
      const prev = dp[j - 1][c - it.cost];
      if (prev >= 0 && prev + it.g > dp[j][c]) {
        const pn = pick[j - 1][c - it.cost];
        dp[j][c] = prev + it.g;
        pick[j][c] = { item: it, prev: pn, pct: (pn?.pct ?? 0) + it.pct, flat: (pn?.flat ?? 0) + it.flat };
      }
    }
  }
  const uniBest = (r: number, budget: number): { g: number; node: Node | null } => {
    let g = 0, node: Node | null = null;
    for (let j = 1; j <= r; j++) for (let c = 0; c <= Math.min(budget, cap); c++) if (dp[j][c] > g) { g = dp[j][c]; node = pick[j][c]; }
    return { g, node };
  };
  const uniCache = new Map<number, { g: number; node: Node | null }>();
  const uniGet = (r: number, budget: number) => {
    const k = r * 1000 + budget;
    let v = uniCache.get(k);
    if (!v) uniCache.set(k, (v = uniBest(r, budget)));
    return v;
  };

  const match = pool.map((p) => condTypes.map((t) => condMatch(t.cond, p.svt.traits)));
  const idx = new Map(pool.map((p, i) => [p.svt.no, i]));
  // 필수 포함 서번트: 풀에 없는 서번트가 하나라도 있으면 만족하는 편성이 없다
  const mustIdx: number[] = [];
  for (const no of st.must ?? []) { const i = idx.get(no); if (i === undefined) return []; mustIdx.push(i); }
  // 그중 전열(스타팅 멤버)에서 시작해야 하는 서번트
  const mustFront = new Set((st.mustFront ?? []).map((no) => idx.get(no)!));
  // 이벤트 보너스(인연): 자신에게만 붙는 %와, 내 파티에 있으면 전원에게 붙는 %
  const evOf = pool.map((p) => (p.guest ? NO_BONUS : eventBonusOf(p.svt, quest, st.eventAt, p.bondLv)));
  // 파티에 있으면 전원에게 붙는 %: 인연 15(1기마다 25%) + 이벤트 보너스
  const is15 = pool.map((p, i) => (p.bond15 ? BOND15 : 0) + evOf[i].team);
  // 인연 우선 서번트는 가중치를 크게 준다: 그 서번트의 인연이 먼저, 나머지 합계는 그다음 기준이 된다
  const focusNos = new Set(st.focus ?? []);
  const wt = pool.map((p) => p.weight * (focusNos.has(p.svt.no) ? FOCUS_WEIGHT : 1));
  // 슬롯을 쓰지 않고 더해지는 효과: 프렌드 예장 + 반드시 포함하는 예장
  const extraCondFor = (traits: number[]) => (fCe && fCe.cond.length ? friendPctFor(traits) : 0) + xCondFor(traits);
  const fCond = pool.map((p, i) => extraCondFor(p.svt.traits) + evOf[i].bond);
  const fUniPct = (fCe && fCe.kind === 'pct' && !fCe.cond.length ? fPct : 0) + xUni;
  const extraFlat = fFlat + xFlat;

  // 빌린 프렌드는 공격 위력 UP만 받는다(표시용)
  const friendEv = (s: Servant) => { const v = npc ? 0 : eventBonusOf(s, quest, st.eventAt).power; return v ? { power: v } : undefined; };
  // 코어는 보유 멤버 구성이 같으면 턴 수가 적은 것만 남긴다
  const uniq = new Map<string, Core>();
  for (const c of cores) {
    // 시작 위치(전열·후열)가 다르면 전열 보너스가 달라지므로 따로 본다
    const k = c.own.map((p) => p.svt.no + (c.bench.has(p.svt.no) ? 'b' : '')).sort().join(',') + (c.friend ? (c.friendBench ? '|fb' : '|ff') : '');
    const cur = uniq.get(k);
    const worse = (x: Core) => x.sim.turns * 10 + (x.mc ? 1 : 0) + (x.swapOut !== undefined ? 2 : 0) + (x.cs ? 4 : 0);
    if (!cur || worse(c) < worse(cur)) uniq.set(k, c);
  }
  const coreList = [...uniq.values()].sort((a, b) => a.own.length - b.own.length || a.sim.turns - b.sim.turns).slice(0, 600);

  interface Best { value: number; core: Core; vec: number[]; fillers: number[]; uni: Node | null }
  const bests = new Map<Core, Best>();

  // 전열 자리 우선순위: 인연을 받는 서번트 먼저, 그중 조건부 %가 높은 순
  // 스타팅 멤버로 지정된 서번트는 무엇보다 먼저 전열에 선다
  const frontKey = (i: number, condPct: number[]) => (mustFront.has(i) ? 1e15 : 0) + wt[i] * (10000 + condPct[i]);

  // 조건부 예장 장수 벡터 열거
  const vec = new Array(condTypes.length).fill(0);
  const costs = [...new Set(pool.filter((p) => p.weight > 0).map((p) => p.svt.cost))].sort((a, b) => a - b);
  const evalVec = () => {
    const used = vec.reduce((a, b) => a + b, 0);
    let cc = 0;
    const typePct = condTypes.map((t, i) => { let s = 0; for (let k = 0; k < vec[i]; k++) { s += t.copies[k].pct; cc += t.copies[k].cost; } return s; });
    if (cc > cap) return;
    const condPct = pool.map((_, i) => { let s = fCond[i]; for (let t = 0; t < condTypes.length; t++) if (match[i][t]) s += typePct[t]; return s; });
    // 코스트별 후보(조건 일치율 높은 순) + 인연이 필요 없는 저코스트 서번트
    const classes: number[][] = costs.map((c) =>
      pool.map((_, i) => i).filter((i) => pool[i].weight > 0 && pool[i].svt.cost === c).sort((a, b) => condPct[b] - condPct[a]).slice(0, 9));
    const zero = pool.map((_, i) => i).filter((i) => pool[i].weight <= 0 && !pool[i].guest).sort((a, b) => is15[b] - is15[a] || pool[a].svt.cost - pool[b].svt.cost).slice(0, 9);
    if (zero.length) classes.push(zero);
    const r = CE_SLOTS - used;
    if (r < 0) return;

    for (const core of coreList) {
      const ownIdx = core.own.map((p) => idx.get(p.svt.no)!);
      // 필수 포함 서번트 중 코어에 없는 서번트는 인연용 자리를 미리 차지한다
      const pre = mustIdx.filter((i) => !ownIdx.includes(i));
      const free = Math.min(SLOTS - ownIdx.length, pool.length - ownIdx.length) - pre.length;
      if (free < 0) continue;
      // 전열 보너스: 코어(딜러·서포터)는 항상 전열, 남는 전열 자리는 인연을 가장 많이 받는 서번트에게 준다
      // 후열에서 시작하는 교체 요원은 전열 보너스를 받지 못하고, 프렌드가 후열이면 전원 보너스도 없다
      const friendFront = core.friend ? !core.friendBench : !!npc?.front;
      const allFront = friendFront && !npc ? FRONT_FRIEND : 0;
      const frontFree = Math.max(0, 3 - (friendFront ? 1 : 0) - (ownIdx.length - core.bench.size));
      // 스타팅 멤버 강제: 후열에서 시작하는 편성이거나 남는 전열 자리가 모자라면 쓸 수 없다
      if (mustFront.size && (ownIdx.some((i) => mustFront.has(i) && core.bench.has(pool[i].svt.no)) || pre.filter((i) => mustFront.has(i)).length > frontFree)) continue;
      const coreMul = (1000 + FRONT_OWN + allFront) / 1000, backMul = (1000 + allFront) / 1000;
      // a = Σ 가중치×전열배율, c = Σ 가중치×전열배율×조건부%
      let costM = cc, wM = 0, aM = 0, cM = 0, n15M = 0;
      for (const i of ownIdx) {
        const w = wt[i];
        n15M += is15[i];
        const mul = core.bench.has(pool[i].svt.no) ? backMul : coreMul;
        costM += pool[i].svt.cost; wM += w; aM += w * mul; cM += w * mul * condPct[i];
      }
      for (const i of pre) costM += pool[i].svt.cost;
      if (costM > cap) continue;
      const chosen: number[] = pre.slice();
      const rec = (ci: number, left: number, cost: number) => {
        if (left === 0) {
          const u = uniGet(r, cap - cost);
          const order = frontFree ? chosen.slice().sort((x, y) => frontKey(y, condPct) - frontKey(x, condPct)) : chosen;
          let w = wM, a = aM, c = cM, n15 = n15M;
          order.forEach((i, k) => {
            n15 += is15[i];
            const wi = wt[i], mul = k < frontFree ? coreMul : backMul;
            w += wi; a += wi * mul; c += wi * mul * condPct[i];
          });
          const uPct = (u.node?.pct ?? 0) + fUniPct + n15, uFlat = (u.node?.flat ?? 0) + extraFlat;
          const value = base * (a * (1 + uPct / 1000) + c / 1000) + w * uFlat;
          const cur = bests.get(core);
          if (!cur || value > cur.value) bests.set(core, { value, core, vec: vec.slice(), fillers: chosen.slice(), uni: u.node });
          return;
        }
        if (ci >= classes.length) return;
        rec(ci + 1, left, cost);
        let c2 = cost, taken = 0;
        for (const i of classes[ci]) {
          if (ownIdx.includes(i) || pre.includes(i)) continue;
          c2 += pool[i].svt.cost;
          if (c2 > cap) break;
          chosen.push(i); taken++;
          if (taken <= left) rec(ci + 1, left - taken, c2);
          if (taken >= left) break;
        }
        chosen.length -= taken;
      };
      rec(0, free, costM);
    }
  };
  const enumVec = (t: number, slots: number) => {
    if (t === condTypes.length) { evalVec(); return; }
    for (let n = 0; n <= Math.min(slots, condTypes[t].copies.length); n++) { vec[t] = n; enumVec(t + 1, slots - n); }
    vec[t] = 0;
  };
  enumVec(0, CE_SLOTS);

  // 정확한 수치(내림 포함)로 다시 계산해 결과를 만든다
  const out: PartyResult[] = [];
  for (const b of bests.values()) {
    const ces: { ce: BondCE; mlb: boolean }[] = [];
    b.vec.forEach((n, t) => { for (let k = 0; k < n; k++) ces.push({ ce: condTypes[t].copies[k].ce, mlb: condTypes[t].copies[k].mlb }); });
    for (let n = b.uni; n; n = n.prev) ces.push({ ce: n.item.ce, mlb: n.item.mlb });
    const n15 = [...b.core.own.map((p) => idx.get(p.svt.no)!), ...b.fillers].reduce((n, i) => n + is15[i], 0);
    let flat = extraFlat, uPct = fUniPct + n15;
    for (const c of ces) {
      const v = c.ce.val[c.mlb ? 1 : 0];
      if (c.ce.kind === 'flat') flat += v; else if (!c.ce.cond.length) uPct += v;
    }
    const pctFor = (traits: number[], no?: number) => {
      let p = uPct + extraCondFor(traits) + (no === undefined ? 0 : evOf[idx.get(no)!]?.bond ?? 0);
      for (const c of ces) if (c.ce.kind === 'pct' && c.ce.cond.length && condMatch(c.ce.cond, traits)) p += c.ce.val[c.mlb ? 1 : 0];
      return p;
    };
    const friendFront = b.core.friend ? !b.core.friendBench : !!npc?.front;
    const allFront = friendFront && !npc ? FRONT_FRIEND : 0;
    const mk = (p: PoolEntry, role: Member['role'], inFront: boolean): Member => ({
      svt: p.svt, friend: false, role, counted: p.weight > 0, focus: focusNos.has(p.svt.no) || undefined, guest: p.guest || undefined,
      bond: bondFor(base, allFront + (inFront ? FRONT_OWN : 0), pctFor(p.svt.traits, p.svt.no), flat) * st.teapot,
      ev: evOf[idx.get(p.svt.no)!] !== NO_BONUS ? evOf[idx.get(p.svt.no)!] : undefined,
    });
    const coreMembers = b.core.own.map((p): Member => {
      const sub = b.core.bench.has(p.svt.no);
      return { ...mk(p, b.core.roles.get(p.svt.no) ?? 'filler', !sub), sub, swapOut: b.core.swapOut === p.svt.no && !sub };
    });
    const friend: Member | null = b.core.friend
      ? { svt: b.core.friend, friend: true, npc: !!npc || undefined, role: b.core.friendRole ?? 'support', bond: 0, counted: false, ev: friendEv(b.core.friend), sub: b.core.friendBench, swapOut: b.core.swapOut === b.core.friend.no && !b.core.friendBench && !b.core.own.some((p) => p.svt.no === b.core.swapOut) }
      : null;
    const pos = (m: Member) => { const i = b.core.seq.indexOf(m.friend ? 'f' : String(m.svt.no)); return i < 0 ? 99 : i; };
    const front: Member[] = [...coreMembers.filter((m) => !m.sub), ...(friend && friendFront ? [friend] : [])].sort((x, y) => pos(x) - pos(y));
    // 후열은 교체 요원을 맨 앞에 둔다(퇴장·오더 체인지 때 후열 선두가 들어온다)
    const back: Member[] = [...coreMembers.filter((m) => m.sub), ...(friend && !friendFront ? [friend] : [])];
    // 전투에 쓰지 않는 지정 서포트: 전열 고정이면 전열 한 자리를, 아니면 후열 끝자리를 차지한다
    const idle: Member | null = !friend && npc ? { svt: npc.svt, friend: true, npc: true, role: 'filler', bond: 0, counted: false } : null;
    if (idle && npc?.front) front.push(idle);
    const frontFree = Math.max(0, 3 - front.length);
    const fillers = b.fillers.map((i) => pool[i])
      .sort((x, y) => Number(mustFront.has(idx.get(y.svt.no)!)) - Number(mustFront.has(idx.get(x.svt.no)!))
        || wt[idx.get(y.svt.no)!] * (10000 + pctFor(y.svt.traits, y.svt.no)) - wt[idx.get(x.svt.no)!] * (10000 + pctFor(x.svt.traits, x.svt.no)))
      .map((p, k): Member => {
        const i = idx.get(p.svt.no)!;
        return { ...mk(p, 'filler', k < frontFree), any: (!is15[i] && !mustIdx.includes(i) && !p.guest && !focusNos.has(p.svt.no) && (wt[i] <= 0 || pctFor(p.svt.traits, p.svt.no) === pctFor([]))) || undefined };
      });
    fillers.forEach((f, k) => (k < frontFree ? front : back).push(f));
    if (idle && !npc?.front) back.push(idle);
    else if (!friend && !idle) back.push({ svt: null as unknown as Servant, friend: true, role: 'filler', bond: 0, counted: false });
    const own = [...coreMembers, ...fillers];
    // 반드시 포함하는 예장은 효과를 위에서 이미 더했으므로 목록에만 추가한다
    const allCes = [...(forced ? Array.from({ length: nForced }, () => ({ ce: forced.ce, mlb: forced.mlb })) : []), ...ces, ...plain];
    // 이벤트 예장을 끼는 내 딜러(시뮬레이션한 편성 그대로)
    const evNos = isEv ? b.core.lu.filter((x) => x.ev && !x.friend).map((x) => x.svt.no) : [];
    // 누가 어떤 예장을 끼는지 정한다: 필수 ATK 예장은 지정된 딜러에게, 나머지는 ATK가 높은 것부터 딜러 → 그 외 순으로
    const atkOwner = b.core.own.find((p) => b.core.roles.get(p.svt.no) === 'dealer' && !p.svt.np?.dies && !p.guest) ?? b.core.own.find((p) => !p.guest) ?? b.core.own[0];
    const atkDealer = forced && atkOwner ? atkOwner.svt.no : NaN;
    const ceAtk = (c: { ce: BondCE }) => stock.find((x) => x.ce.no === c.ce.no)?.atk ?? c.ce.atk;
    const rest = [...ces.slice().sort((x, y) => ceAtk(y) - ceAtk(x)), ...plain];
    const ownInOrder = [...front, ...back].filter((m) => m.svt && !m.friend && !m.guest);
    for (const m of ownInOrder) if (forced && (isEv ? evNos.includes(m.svt.no) : m.svt.no === atkDealer)) m.ce = { ce: forced.ce, mlb: forced.mlb };
    for (const m of [...ownInOrder.filter((x) => x.role === 'dealer'), ...ownInOrder.filter((x) => x.role !== 'dealer')]) if (!m.ce && rest.length) m.ce = rest.shift();
    if (fCe) for (const m of [...front, ...back]) if (m.friend) m.ce = { ce: fCe, mlb: fMlb === 1 };
    out.push({
      turns: b.core.sim.turns, front, back, ces: allCes, friendCe: fCe, sim: b.core.sim,
      total: own.reduce((s, m) => s + (m.counted ? m.bond : 0), 0),
      focus: focusNos.size ? own.reduce((s, m) => s + (m.focus && m.counted ? m.bond : 0), 0) : undefined,
      cost: own.reduce((s, m) => s + m.svt.cost, 0) + allCes.reduce((s, c) => s + c.ce.cost, 0),
      eventCe: isEv && st.eventCe ? { name: forced!.ce.name, cost: forced!.ce.cost, atk: forced!.ce.atk,
        np: st.eventCe.np, power: st.eventCe.power, buffs: st.eventCe.buffs,
        dealers: evNos.map((no) => b.core.own.find((p) => p.svt.no === no)?.svt.name ?? `#${no}`) } : undefined,
      atkCe: forced && !isEv ? { ce: forced.ce, atk: forced.atk ?? forced.ce.atk, dealer: atkOwner?.svt.name ?? '' } : undefined,
      mc: b.core.mc ? { id: b.core.mc.id, name: b.core.mc.name, face: b.core.mc.face } : undefined,
      cs: b.core.cs || undefined,
    });
  }
  return out;
}
