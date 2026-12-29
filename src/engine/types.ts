export interface Sv {
  Rate?: number; Turn?: number; Count?: number; Value?: number; Value2?: number;
  Correction?: number; Target?: number; TargetRarityList?: number[];
  TargetList?: number[]; ParamAddMaxCount?: number; MultipleGainStar?: number; AndCheckIndividualityList?: number[]; FieldIndividuality?: number[];
  /** 매턴 ParamAdd만큼 커지는 버프(상한 ParamMax) */
  ParamAdd?: number; ParamMax?: number;
  /** 대상(Op)·자신(Self)에게 걸린 해당 상태 1개당 ParamAddValue만큼 커지는 버프(개수 상한 ParamAddMaxCount, 수치 상한 ParamAddMaxValue) */
  ParamAddValue?: number; ParamAddMaxValue?: number; ParamAddOpIndividuality?: number[]; ParamAddSelfIndividuality?: number[];
  /** 필드에 있는 대상 1기당 ParamAddValue만큼 커지는 버프: s 아군 쪽·o 적 쪽 특성 조합(AND 묶음의 OR) */
  ParamAddField?: { s?: number[][]; o: number[][] };
  /** 이 특성을 가진 상태는 SameBuffLimitNum개까지만 걸린다 */
  SameBuffLimitNum?: number; SameBuffLimitTargetIndividuality?: number;
  /** 스타가 이 수 이상일 때만 발동한다 */
  StarHigher?: number;
}
/** 클래스 스코어 판 하나. sq: 칸 id → [종류(b 버스터·a 아츠·q 퀵 카드 위력, np 보구 위력), 천분율] */
export interface ClassBoard { id: number; name: string; cls: string[]; sq: Record<string, [string, number]> }
/** 클래스 이름 → [버스터, 아츠, 퀵 카드 위력, 보구 위력] 천분율 */
export type ClassScore = Record<string, number[]>;
export interface BuffDef {
  t: string; cs?: number[]; co?: number[]; v?: number[]; ur?: number[];
  /** 클래스 상성 덮어쓰기(t가 overwriteClassRelation): 공격 쪽 클래스 → 상대 클래스 → [배율(천분율), f 무조건·m 원래 상성이 더 클 때만·l 더 작을 때만] */
  cr?: Record<string, Record<string, [number, 'f' | 'm' | 'l']>>;
  /** 상대가 이 특성을 갖지 않을 때 적용된다(co와 함께 있으면 둘 중 하나만 맞아도 된다) */
  nco?: number[];
  /** cs·co의 특성을 전부 만족해야 적용된다(없으면 하나만 맞아도 된다) */
  all?: number;
  /** 필드의 아군 중에 p를 모두 갖고 n을 하나도 갖지 않은 서번트가 있을 때만 걸리는 버프 */
  fa?: { p: number[]; n?: number[] };
  /** 보유자가 이 특성·상태 중 하나(또는 필드 특성)를 가진 동안만 켜지는 버프. 조건은 전투 중 수시로 다시 판정한다. 적에게 거는 약화에서는 걸 때 그 적의 상태를 본다. */
  si?: number[];
  /** t가 'turnEnd'일 때: 턴 종료 시 보유자에게 일어나는 일 */
  te?: { t: 'lossNp' | 'gainNp' | 'clear' | 'disable'; v?: number }[];
  /** t가 'delay'일 때: 버프의 턴 수가 지난 뒤(그 턴이 끝날 때) 보유자에게 일어나는 일. stun은 turn턴 동안 행동 불능, die는 퇴장. */
  dl?: { fx: 'stun' | 'die' | 'fn'; turn?: number; /** 스킬 레벨별 턴 수(레벨에 따라 다를 때만) */ tl?: number[]; v?: number[]; fc?: number; /** fx가 'fn'일 때: 그때 보유자가 쓴 것처럼 발동하는 이득 */ fn?: Fn[] };
  /** t가 'avoidState'일 때: 막는 상태의 특성(약화 무효는 약화 전반) */
  im?: number[];
  /** 약화 무효로 막을 수 없고 해제도 되지 않는 디메리트 */
  fc?: number;
  /** t가 'afterNp'일 때: 보구로 공격한 뒤 보유자에게 붙는 상태(특성 v, 지속 turn·count). 수를 세는 효과의 재료다. */
  an?: { v: number[]; turn: number; count: number };
  /**
   * t가 'onAtk'일 때: 보유자가 공격할 때 발동하는 효과(w: b 대미지 전, a 대미지 후). 보구 공격에도 발동한다.
   * cs는 카드 조건, 버프의 횟수는 발동 횟수, 버프의 val은 발동하는 효과의 레벨이다.
   * t가 'turnEnd'(w: e) / 'turnStart'(w: s)일 때: 매턴 종료 시 / 개시 시 보유자가 쓴 것처럼 발동하는 이득.
   * t가 'npEcho'(w: u)일 때: 다른 아군(co 특성을 가진 쪽)이 보구를 쓰면 소모한 NP × fn[0]의 Value(천분율)만큼 보유자의 NP가 찬다.
   */
  at?: { w: 'a' | 'b' | 'e' | 's' | 'u'; fn: Fn[]; /** 아군 HP가 가득이어야 발동: 첫 턴 종료에만 인정 */ hp?: 1; /** 공격 1회에 한 번(주 대상)만 발동 */ m?: 1 };
}
export interface Fn {
  t: string; tg: string; sv: Sv | Sv[]; tv?: number[]; qtv?: number[]; b?: BuffDef[];
  /** 대상에 따라 갈리는 스킬의 가지: os 스킬의 대상이 사용자 자신일 때만, ns 다른 아군일 때만 발동한다 */
  os?: 1; ns?: 1;
  /** 지금 쓸 수 있는 마술예장 스킬 수(상한 mcn)만큼 수치가 곱해진다. t가 extendMc면 그 스킬들의 쿨타임을 Value만큼 늘린다(킹프로테아 얼터 보구). */
  mcn?: number;
  /** 사용자의 게이지 단계(Servant.bp)가 이 값 이상일 때만 발동한다 */
  bp?: number;
  /** 이 특성·상태를 하나도 갖지 않은 대상에게만 들어간다 */
  ntv?: number[];
  /** 대상 조건의 묶음: 한 묶음의 특성을 모두 가진 대상에게만 들어간다(묶음 중 하나만 맞으면 된다) */
  tva?: number[][];
  /** 필드의 적 중에 이 특성을 가진 적이 있을 때만 발동한다 */
  etv?: number[];
  /** 오버차지 2~5단계의 수치(보구만, 1단계와 다를 때만) */
  oc?: (Sv | Sv[])[];
  /** 스타를 이만큼 소비해야 붙는 추가 효과(스킬의 star만큼 한 번 소비하면 그 스킬의 st 효과가 모두 붙는다) */
  st?: number;
  /** 상태 해제(subState) 중 아군의 약화 해제 */
  cl?: number;
  /** 상태 해제(subState) 중 보구의 디메리트: 자신의 강화 해제(우미인), 적의 독·저주·화상 해제(UDK-바게스트·산타 나이팅게일) */
  rm?: 1;
  /** moveState: 적에게서 지운 상태가 자신에게 붙는다(레이디 아발론 3스) */
  mv?: 1;
  /** 대상 조건(tv)의 상태에서 해제 불능 상태(패시브)는 빼고 본다(유이 쇼세츠 보구) */
  xu?: 1;
  /** 그 스킬을 n번째로 쓸 때만 들어가는 효과(베니엔마(버서커) 1스: 첫 사용에만 배식 효과) */
  nth?: number;
  /** 조건부 효과: 같은 스킬·보구의 fn[on]이 성공했을 때만 / fn[off]가 실패했을 때만 발동한다 */
  on?: number;
  off?: number;
  /** 필드의 적이 이 수 이하일 때만 발동한다 */
  ec?: number;
}
export interface Skill {
  name: string; cd: number[]; fn: Fn[];
  /** 배틀 개시 시의 선쿨타임(레벨별) */
  init?: number[];
  /** 사용에 필요한 최소 NP(%, 레벨별) */
  needNp?: number[];
  /** 대상을 턴 종료 후 행동 불능으로 만드는 스킬. 마지막 웨이브나 곧 퇴장할 대상에게만 쓴다. */
  fin?: boolean;
  /** 스타를 소비하면 추가 효과(fn의 st)가 붙는 스킬의 소비량. 스타가 모자라면 기본 효과만 낸다. */
  star?: number;
  /** 스타가 이 수 이상이어야 쓸 수 있다 / 쓰면 이만큼 스타가 줄어든다 */
  minStar?: number; loseStar?: number;
}
export type Card = 'arts' | 'buster' | 'quick';
export interface NP {
  name: string; card: Card; gain: number; dist: number[]; fn: Fn[]; dmg: boolean; aoe: boolean;
  /** 보구 사용 후 퇴장: 'self' 자신이 죽는다, 'ally' 선두의 다른 아군 1기를 제물로 쓴다 */
  dies?: 'self' | 'ally';
  /** 이 수 이상의 스타가 있어야 쓸 수 있다(카드를 고르는 시점 기준) */
  needStar?: number;
}
export interface Servant {
  id: number; no: number; name: string; cls: string; rarity: number; cost: number; attr: string;
  traits: number[]; atk: { 1: number; max: number; 100: number; 120: number };
  /** 레벨별 ATK(색인 0 = Lv1). 예전 데이터에는 없을 수 있다. */
  growth?: number[];
  skills: Skill[]; np: NP | null; passive: Fn[]; face: string;
  commands?: { deck: Card[]; hits: Record<string, number[]>; gain: Record<string, number>; starGen?: number };
  /** 이름(내성형 포함)과 대상 클래스 조건이 붙은 공격 적성 효과 */
  append3?: { name: string; attack: Fn[] };
  /**
   * 변신 전 시작 모습(멜뤼진·프톨레마이오스의 제1·2단계)의 스킬·보구. 기본 모습(제3단계)과 같은 스킬은 null이다.
   * 이 모습의 변신 스킬(효과 transformServant)을 쓰면 기본 모습의 스킬·보구로 바뀐다.
   */
  alt?: { skills: (Skill | null)[]; np: NP; commandOnly?: boolean };
  /**
   * 스킬로 보구를 다른 종류로 바꾸는 선택지(에미야 Arts, 스페이스 이슈타르 Buster·Quick 등). k: 그 스킬의 자리(0부터), np: 바뀐 보구.
   * skills는 그 보구의 카드에 맞춰 고른 스킬 한 벌이고(기본과 같으면 null), k번 스킬에는 효과 npForm(Turn: 지속 턴)이 들어 있다.
   */
  npAlts?: { k: number; np: NP; skills: (Skill | null)[] }[];
  /**
   * 보구(효과 transformServant)를 쓰면 바뀌는 모습(아오자키 아오코 → 슈퍼 아오코)의 스킬·보구·특성. atk: 최대 레벨 ATK의 차이.
   * 기본 모습의 보구는 대미지가 없고, 바뀐 모습의 보구가 대미지 보구다.
   */
  npTo?: { skills: Skill[]; np: NP; atk: number; traits: number[]; /** 바뀐 모습의 클래스 스킬(패시브). 변신하면 기본 모습의 것 대신 걸린다. */ passive?: Fn[] };
  /**
   * 전투 중 쌓이는 게이지(에레쉬키갈(비스트)의 마스터 호감도). steps: 단계 1, 2, …가 되는 누적치. 단계에 따라 보구 위력(damageNpBattlePointPhase)과 Fn.bp 조건이 정해진다.
   * start: 스타팅 멤버, field: [필드 특성, 값](전투 중 1회), skill: 자신의 스킬 사용, first: 그 턴에 누구보다 먼저 쓴 스킬, oc: 오버차지 2단계부터 단계마다, mc: 마술예장 스킬의 대상.
   * 프렌드는 오르지 않는다(단계 0).
   */
  bp?: { steps: number[]; start: number; /** 인연 레벨 조건분(달성한 것으로 본다) */ bond: number; field?: [number, number]; skill: number; first: number; oc: number; mc: number };
  /** 보구(효과 npForm)를 쓰면 정해진 턴 동안 바뀌는 대미지 보구(마슈: 3턴 동안 광역 Buster 보구) */
  npNext?: { np: NP };
  /**
   * 스킬의 선택지로 다른 모습이 되는 운용(프렐라티 1스 → 프란체스카). k: 그 스킬의 자리(0부터), skill: "바꾼다"를 고른 그 스킬(효과 transformServant 포함),
   * skills·np·traits: 바뀐 모습의 것, name: 바뀐 모습의 이름. 기본 모습의 보구는 대미지 보구가 아니다.
   */
  skTo?: { k: number; skill: Skill; skills: Skill[]; np: NP; traits: number[]; name: string };
  /**
   * 필드에 있는 동안 아군에게 걸리는 패시브 중 버프 부여 성공률을 깎는 것.
   * tv 특성을 가진 아군(비어 있으면 전원, other면 자신 제외)이 cs 종류의 버프를 걸 때 성공률이 v(천분율)만큼 내려간다.
   */
  aura?: { t: 'downGrantstate'; v: number; tv: number[]; cs: number[]; other?: boolean }[];
  /** 영기재림 단계(0~4)별 특성. 단계에 따라 특성이 달라지는 서번트에만 있다. traits는 4단계 기준. */
  asc?: number[][];
  /** 이벤트 보너스(기간 한정 패시브). 끝나지 않은 것만 들어 있다. */
  evb?: EventBonus[];
}
/**
 * 이벤트 보너스 한 줄. s~e: 적용 기간(초).
 * d: 자신의 공격 위력 UP(천분율). q가 있으면 그 특성이 모두 붙은 퀘스트에서만, 없으면 모든 퀘스트에서 걸린다.
 * b: 인연 획득량 UP(천분율). ev 이벤트의 퀘스트에서만 걸리고, all이면 자신이 아니라 내 파티 전원에게 걸린다(서포트로 빌렸을 때는 무효).
 * p: 이벤트가 아닌 상시 보너스(인연 UP). ev 대신 q의 퀘스트 특성으로 판정하고, 이벤트 보너스 자동 적용을 꺼도 걸린다.
 * rk: 이 인연 랭크 이상이어야 한다. tr: 자신이 이 특성을 모두 가져야 한다.
 */
export interface EventBonus { s: number; e: number; d?: number; q?: number[]; b?: number; ev?: number; all?: 1; p?: 1; rk?: number; tr?: number[] }
export interface BondCE {
  id: number; no: number; name: string; rarity: number; cost: number; kind: 'pct' | 'flat';
  val: [number, number]; cond: number[][]; sup: [number, number] | null; face: string;
  /** 최대 레벨일 때의 ATK */
  atk: number;
}
/** 항상 적용되는 예장 버프(천분율). */
export interface CEBuffs {
  buster?: number; arts?: number; quick?: number; extra?: number;
  attack?: number; npDamage?: number; critical?: number; npGain?: number;
  /** 매 턴 충전(10000 = 100%). */
  turnNp?: number;
  special?: { traits: number[]; value: number; active: boolean }[];
}
interface EventCEEffects {
  np?: number; buffs: CEBuffs;
  power?: { event: number; traits: number[]; value: number }[];
}
export interface EventCEPreset {
  no: number; name: string; rarity: 3 | 4 | 5; cost: number; face: string;
  /** Atlas가 이벤트 보상으로 분류한 예장. */
  reward?: true;
  /** Lv1부터 최대 레벨까지의 ATK. */
  atk: number[];
  /** 최대해방 전 마지막 단계의 레벨 상한. */
  unmlbMaxLevel?: number;
  events: number[];
  effects: [EventCEEffects, EventCEEffects];
}
export interface EventCEBuild { level: number; mlb: boolean }
export interface QuestRef {
  id: number; type: 'main' | 'free' | 'rankup' | 'interlude'; name: string; spot: string; chapter: number; sub: number;
  subStr: string; phases: number[]; noBattle: number[]; ap: number; lv: string;
  /** 기간 한정(요일·이벤트) 퀘스트가 열리는 기간 [시작, 종료] (초). 없으면 상시. */
  open?: [number, number];
  /** 강화 퀘스트·막간의 이야기: 반드시 편성해야 하는 서번트(도감 번호) */
  svt?: number;
}
export interface War {
  id: number; name: string; longName: string; quests: QuestRef[];
  /** 한국 서버에 아직 열리지 않은 다음 이벤트(일본 서버 데이터). 값은 한국 서버 예상 개시 시각(초). */
  soon?: number;
  /** 이 워가 속한 이벤트 번호(이벤트 보너스 판정에 쓴다) */
  ev?: number;
}
export interface Rel {
  classRelation: Record<string, Record<string, number>>;
  classAttack: Record<string, number>;
  attribute: Record<string, Record<string, number>>;
}

/** 전투에 나서는 서번트 1기의 육성 상태 */
export interface ActorCfg {
  svt: Servant;
  npLv: number;       // 1~5
  skillLv: number;    // 1~10
  skillLvs?: number[]; // 스킬별 레벨(있으면 skillLv 대신 사용)
  atk: number;        // 성배·포우 포함 최종 ATK
  startNp: number;    // 시작 NP (10000 = 100%)
  role: 'dealer' | 'support' | 'filler' | 'master';
  friend?: boolean;
  /** 퀘스트가 지정한 서포트(NPC). friend와 함께 켜진다. 클래스 스코어가 적용되지 않는다. */
  npc?: boolean;
  /** 이벤트 예장을 꼈다: 시작 NP는 startNp에 이미 더해져 있고, power는 전투 내내 걸리는 공격 위력 UP(천분율) */
  ev?: boolean; power?: number;
  ceBuffs?: CEBuffs;
  /** 어펜드 스킬 5(스킬 재장전)의 남은 횟수: 스킬을 처음 쓸 때 쿨타임이 1 줄어든다(스킬마다 1회) */
  reload?: number;
  append1Lv?: number; append3Lv?: number; append4Lv?: number;
  /** 후열에서 시작한다. 전열이 퇴장하거나 오더 체인지를 쓰면 들어온다. */
  bench?: boolean;
  /** 오더 체인지로 내보낼 서번트. 스킬을 다 쓴 뒤 후열 선두와 바꾼다. */
  swapOut?: boolean;
  /** 주 딜러: 마지막 웨이브를 맡는다. 다른 딜러(보구를 쏘는 서포터 포함)가 앞 웨이브를 나눠 맡는 운용에서 쓴다. */
  main?: boolean;
}

/** 마술예장. 스킬은 서번트 스킬과 같은 형식이며 레벨 10 기준으로 쓴다. */
export interface MysticCode { id: number; name: string; skills: Skill[]; /** 아이콘 이미지 주소 */ face?: string }

export interface EnemyDef {
  name: string; cls: string; attr: string; traits: number[]; bars: number[]; tdRate: number; deckId: number;
  starRate?: number;
  /** 즉사 내성을 뺀 즉사 성공 배율(천분율). 0이면 즉사하지 않는다. 예전에 받은 퀘스트 데이터에는 없을 수 있다(즉사할 수 있는 것으로 본다). */
  deathRate?: number;
  /** 레어도(레어도 특공 판정용) */
  rarity?: number;
  /** 전투 시작부터 걸려 있는 패시브 중 받는 대미지에 영향을 주는 것(방어력, 대미지 컷, 회피 등) */
  passive?: { t: string; val: number; turn: number; count: number; cs?: number[]; co?: number[] }[];
  /** 이 적이 살아 있는 동안 빈자리에 불러내는 증원(순서대로, 반복 소환) */
  call?: EnemyDef[];
  /**
   * 맨 앞 게이지를 깎으면(브레이크) 바뀌는 모습. 게이지마다 다른 적으로 교체되어 클래스·속성·특성·패시브가 달라질 때만 들어 있다.
   * bars는 그 시점부터 남은 게이지다.
   */
  next?: EnemyDef;
  /**
   * 이 적이 받는 대미지의 클래스 상성을 덮어쓰는 패시브: 공격 쪽 클래스 → [배율(천분율), 방식].
   * 방식 f는 무조건 그 배율, m은 원래 상성이 그보다 클 때만 그 배율로 낮춘다(약점만 지운다).
   */
  rel?: Record<string, [number, 'f' | 'm']>;
}
/** 퀘스트가 지정한 서포트(NPC): 프렌드 대신 반드시 이 서번트를 데려가야 한다. 예장은 없는 것으로 본다. */
export interface NpcSupport {
  /** 도감 데이터에 이 NPC의 스킬·보구를 덮어쓴 서번트(쓸 수 없는 스킬은 빠져 있다) */
  svt: Servant;
  lv: number; atk: number; npLv: number;
  /** svt.skills와 같은 순서의 스킬 레벨 */
  skillLvs: number[];
  /** 전열에 고정된다(편성 화면에서 후열로 옮길 수 없다). 전투 중 오더 체인지로는 뺄 수 있다. */
  front?: boolean;
  /** 한국어 이름을 아직 받지 못한 스킬(svt.skills의 색인 → 스킬 id)과 보구 id */
  jp?: { skills: [number, number][]; np?: number };
}
export interface QuestData {
  id: number; phase: number; name: string; bond: number; ap: number;
  fieldTraits: number[]; waves: EnemyDef[][]; warnings: string[];
  /** 퀘스트 자체에 붙은 특성(이벤트 퀘스트 표식 등). 필드 특성과 달리 이벤트 보너스 판정에만 쓴다. */
  questTraits?: number[];
  /** 이 퀘스트가 속한 이벤트 번호(없으면 이벤트 퀘스트가 아니다) */
  eventId?: number;
  /** 웨이브별 증원 목록: 특정 적이 아니라 필드에 적이 하나라도 남아 있으면 빈자리에 소환된다 */
  waveCalls?: EnemyDef[][];
  /** 웨이브별 동시 등장 수(기본 3). 6마리가 한꺼번에 나오는 퀘스트에서만 들어 있다 */
  waveSize?: number[];
  /** 웨이브별 진입 금지 자리(1부터). 처음부터 비워 두는 자리로, 대기 중인 적도 이 자리로는 들어오지 않는다 */
  waveNoEntry?: number[][];
  /**
   * 격파가 아니라 정해진 턴을 버티면 끝나는 웨이브(그 턴의 적 행동이 끝나면 적이 스스로 쓰러진다).
   * 클리어 판정 대상이 아니라서 waves에는 들어 있지 않다. wave는 실제 웨이브 번호(1부터).
   */
  survive?: { wave: number; turns: number; enemies: EnemyDef[] }[];
  /** 지정 서포트(NPC). 있으면 프렌드를 고를 수 없다. */
  npc?: NpcSupport;
  /**
   * 고정 출전 NPC(게스트): 내 서번트 자리 하나를 차지한 채 반드시 함께 나간다. 프렌드는 따로 고른다.
   * svt.no는 도감 번호가 아니라 음수로 매긴 임시 번호다(내 서번트·프렌드와 겹치지 않게).
   */
  guests?: NpcSupport[];
  /** 내 파티에 넣을 수 없는 서번트(서번트 id) */
  ban?: number[];
  /** 내 서번트로 전열(스타팅 멤버)에 반드시 세워야 하는 서번트(서번트 id). 퀘스트에 편성 제한이 걸려 있을 때만 들어 있다. */
  must?: number[];
}

export interface TurnLog {
  turn: number; wave: number;
  skills: { who: string; skill: string; target?: string; starDelta?: number; starLevel?: number }[];
  nps: { who: string; np: string; nextStars?: number; hits: { enemy: string; dmg: number; hp: number; kill: boolean }[]; refund: number }[];
  commands?: { who: string; card: Card | 'extra'; crit: boolean; hits: TurnLog['nps'][number]['hits'] }[];
  plan?: { cards: { actor: number; color: Card; np: boolean; crit?: boolean }[]; target: number };
  attackOrder?: { kind: 'np' | 'card'; index: number }[];
  startStars?: number;
  stars?: number;
  target?: string;
  /** 교체·퇴장 같은 사건 */
  events?: string[];
  /** 이 턴에 한 행동을 순서대로 적은 것(다시 재생하는 데 쓴다). 서번트는 편성 안의 자리 번호, 마스터는 -1. */
  ops?: Op[];
}
/** 스킬 사용 [s, 사용자, 스킬 번호, 대상] / 보구 [n, 사용자, 연계 순서] / 오더 체인지 교체 [x] */
export type Op = ['s', number, number, number] | ['n', number, number] | ['x'];
export interface AppendTrial {
  id: number; level: number; value: number;
}
export interface SimResult {
  appendAdvice?: { name: string; id: number; from: number; to: number; reason: string }[];
  appendUnverified?: boolean;
  cleared: boolean; turns: number; killed: number; total: number; log: TurnLog[];
  /** 깎아 낸 HP 게이지 수 / 전체 게이지 수(브레이크 포함) */
  broken: number; bars: number;
  /** 기본과 다른 운용으로 얻은 결과: [편성 안의 자리 번호, 그 서번트의 선택지 번호]와 표시 문구("멜뤼진: 제1단계 모습으로 시작") */
  forms?: [number, number][]; altNames?: string[];
}
