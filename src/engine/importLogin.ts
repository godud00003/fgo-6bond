// 게임 로그인 응답(HTTPS 스니핑으로 얻는 JSON, Chaldea가 받는 것과 같은 형식)에서
// 보유 서번트·인연 예장·코스트 상한을 읽는다. 필요한 수치만 뽑고 원본은 보관하지 않는다.
import type { BondCE, ClassBoard, Servant } from './types.ts';

export interface RosterEntry {
  owned: boolean; npLv: number; lv: 'max' | '100' | '120'; skillLv: number; bondMax: boolean; bond15?: boolean;
  /** 가져온 ATK(포우 강화 포함). 로그인 값에 관위 보너스가 있으면 중복 적용하지 않는다. */
  atk?: number;
  /** 금포우를 포함한 포우 ATK 강화량(0~2,000). */
  fou?: number;
  /** 스킬 1~3의 레벨. 있으면 skillLv 대신 쓴다. */
  skills?: number[];
  /** 어펜드 레벨 0은 미개방. 2·5가 없으면 기존 저장값 또는 조건 탭의 설정을 따른다. */
  append1Lv?: number; append2Lv?: number; append3Lv?: number; append4Lv?: number; append5Lv?: number;
  /** 예전 저장 데이터의 어펜드 5 재장전 횟수와 어펜드 2 시작 NP. */
  reload?: number;
  startNp?: number;
  grand?: boolean;
  /** 편성 화면에 보이는 영기재림 단계(0~4). 단계별로 특성이 다른 서번트의 판정에 쓴다. */
  asc?: number;
  /** 표시용: 실제 레벨, 인연 레벨 */
  level?: number; bond?: number;
}
export type Roster = Record<number, RosterEntry>;
export type Stock = Record<number, { count: number; mlb: boolean; atk?: number }>;

export interface LoginImport {
  roster: Roster; stock: Stock; costCap: number | null;
  /** 클래스 스코어: 판 id → [버스터, 아츠, 퀵, 보구] 천분율. 파일에 없으면 null */
  score: Record<number, number[]> | null;
  servants: number; ceKinds: number; ceCopies: number; unknown: number;
}

// 어펜드 스킬 2(마력장전) 레벨별 시작 NP(%)
export const APPEND2 = [10, 11, 12, 13, 14, 15, 16, 17, 18, 20];
export const rosterStartNp = (r: RosterEntry) => r.append2Lv === undefined ? r.startNp : (APPEND2[r.append2Lv - 1] ?? 0) * 100;
export const rosterReload = (r: RosterEntry) => {
  const lv = r.append5Lv;
  return lv === undefined ? r.reload : lv >= 10 ? 3 : lv >= 6 ? 2 : lv >= 1 ? 1 : 0;
};

interface UserSvt {
  id: number; svtId: number; lv: number; atk: number; adjustAtk?: number; limitCount: number; dispLimitCount?: number;
  skillLv1: number; skillLv2: number; skillLv3: number; treasureDeviceLv1: number;
}

function parse(text: string): any {
  const t = text.trim();
  try { return JSON.parse(t); } catch { /* base64로 저장된 경우 */ }
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(decodeURIComponent(t)), (c) => c.charCodeAt(0))));
}

const SCORE_KINDS = ['b', 'a', 'q', 'np', 'bc', 'ac', 'qc', 'crit', 'star', 'extra'];

/** 판 하나에서 연 칸의 효과 합계(천분율). ids를 주지 않으면 전부 연 것으로 본다. */
export function boardScore(board: ClassBoard, ids?: number[]): number[] {
  const out = SCORE_KINDS.map(() => 0);
  const open = ids && new Set(ids.map(String));
  for (const [id, [kind, val]] of Object.entries(board.sq)) {
    const index = SCORE_KINDS.indexOf(kind);
    if (index >= 0 && (!open || open.has(id))) out[index] += val;
  }
  return out;
}

/** region: 지금 보고 있는 서버('KR'·'JP'). Chaldea 백업에 계정이 여럿이면 그 서버의 계정을 고른다. */
export function importLogin(text: string, servants: Servant[], ces: BondCE[], boards: ClassBoard[] = [], region?: string): LoginImport {
  let json: any;
  try { json = parse(text); } catch { throw new Error('JSON 형식이 아닙니다. 게임 로그인 응답 파일이나 Chaldea 백업 파일인지 확인하세요.'); }
  // Chaldea 앱의 유저데이터 백업(chaldea-userdata-*.json)
  if (Array.isArray(json?.users) && json.users.length) return importChaldea(json, servants, ces, boards, region);
  const tables = json?.cache?.replaced ?? json?.replaced ?? json;
  const rows: UserSvt[] = [...(tables?.userSvt ?? []), ...(tables?.userSvtStorage ?? [])];
  if (!rows.length) throw new Error('보유 서번트 목록(userSvt)이 없습니다. 게임 로그인 응답 파일인지 확인하세요.');

  const collection = new Map<number, any>((tables.userSvtCollection ?? []).map((c: any) => [c.svtId, c]));
  const appends = new Map<number, Map<number, number>>();
  for (const a of tables.userSvtAppendPassiveSkillLv ?? []) {
    appends.set(a.userSvtId, new Map((a.appendPassiveSkillNums ?? []).map((num: number, i: number) => [num, a.appendPassiveSkillLvs?.[i] ?? 0])));
  }

  const svtById = new Map(servants.map((s) => [s.id, s]));
  const ceById = new Map(ces.map((c) => [c.id, c]));
  const best = new Map<number, UserSvt>();
  const ceLimits = new Map<number, number[]>();
  const ceAtk = new Map<number, number>(); // 예장별 가장 높은 ATK(예장 레벨에 따라 다르다)
  let unknown = 0;
  // 같은 서번트가 여러 기면 가장 많이 키운 쪽을 쓴다
  const score = (u: UserSvt) => u.lv * 1000 + u.treasureDeviceLv1 * 100 + u.skillLv1 + u.skillLv2 + u.skillLv3;
  for (const u of rows) {
    const svt = svtById.get(u.svtId);
    if (svt) {
      const cur = best.get(svt.no);
      if (!cur || score(u) > score(cur)) best.set(svt.no, u);
    } else if (ceById.has(u.svtId)) {
      const ce = ceById.get(u.svtId)!;
      ceLimits.set(ce.no, [...(ceLimits.get(ce.no) ?? []), u.limitCount]);
      ceAtk.set(ce.no, Math.max(ceAtk.get(ce.no) ?? 0, u.atk ?? 0));
    } else unknown++;
  }

  const roster: Roster = {};
  for (const [no, u] of best) {
    const col = collection.get(u.svtId);
    const bond: number = col?.friendshipRank ?? 0;
    const bondCap = Math.min(15, 10 + (col?.friendshipExceedCount ?? 0));
    const append = appends.get(u.id);
    roster[no] = {
      owned: true, npLv: Math.max(1, Math.min(5, u.treasureDeviceLv1)),
      lv: u.lv >= 120 ? '120' : u.lv >= 100 ? '100' : 'max',
      skillLv: Math.min(u.skillLv1, u.skillLv2, u.skillLv3), skills: [u.skillLv1, u.skillLv2, u.skillLv3],
      atk: u.atk, fou: (u.adjustAtk ?? 0) * 10, level: u.lv, bond,
      asc: u.dispLimitCount !== undefined && u.dispLimitCount >= 0 && u.dispLimitCount <= 4 ? u.dispLimitCount : undefined,
      append1Lv: append?.get(100) ?? 0, append4Lv: append?.get(103) ?? 0,
      append2Lv: append?.get(101) ?? 0, append3Lv: append?.get(102) ?? 0, append5Lv: append?.get(104) ?? 0,
      bondMax: bond >= bondCap, bond15: bond >= 15,
    };
  }

  // 인연 예장: 최대해방본이 있으면 그 장수, 없으면 미해방 장수. 없는 예장은 0장.
  const stock: Stock = {};
  let ceCopies = 0;
  for (const ce of ces) {
    const limits = ceLimits.get(ce.no) ?? [];
    const mlb = limits.filter((l) => l >= 4).length;
    stock[ce.no] = { ...(mlb ? { count: mlb, mlb: true } : { count: limits.length, mlb: false }), atk: ceAtk.get(ce.no) ?? 0 };
    ceCopies += limits.length;
  }
  const costMax = tables.userGame?.[0]?.costMax;
  // 클래스 스코어: 판마다 강화한 칸 id 목록
  let classScore: LoginImport['score'] = null;
  if (Array.isArray(tables.userClassBoardSquare)) {
    classScore = {};
    for (const b of boards) {
      const row = tables.userClassBoardSquare.find((r: any) => r.classBoardBaseId === b.id);
      classScore[b.id] = boardScore(b, row?.classBoardSquareIds ?? []);
    }
  }
  return {
    score: classScore,
    roster, stock, costCap: typeof costMax === 'number' && costMax > 0 ? costMax : null,
    servants: best.size, ceKinds: ceLimits.size, ceCopies, unknown,
  };
}

// ---------------------------------------------------------------- Chaldea 유저데이터

// 재림 단계별 레벨 상한(★0은 ★2와 같다)
const ASC_CAP: Record<number, number[]> = {
  5: [50, 60, 70, 80, 90], 4: [40, 50, 60, 70, 80], 3: [30, 40, 50, 60, 70], 2: [25, 35, 45, 55, 65], 1: [20, 30, 40, 50, 60], 0: [25, 35, 45, 55, 65],
};
/** 성배를 n개 쓴 뒤의 레벨: 90까지는 5씩(★1·★2의 첫 단계는 70으로), 그 뒤로는 2씩, 최대 120 */
function grailLevel(maxLv: number, grails: number): number {
  let lv = maxLv;
  for (let i = 0; i < grails && lv < 120; i++) lv = lv < 70 ? 70 : lv < 90 ? lv + 5 : lv + 2;
  return lv;
}
/** 레벨에 맞는 ATK. 레벨별 표가 없는 예전 데이터에서는 Lv1·기본 최대·100·120 사이를 직선으로 잇는다(근사치). */
function atkAt(svt: Servant, lv: number, maxLv: number): number {
  if (svt.growth?.[lv - 1] !== undefined) return svt.growth[lv - 1];
  const pts: [number, number][] = [[1, svt.atk[1]], [maxLv, svt.atk.max], [100, svt.atk[100]], [120, svt.atk[120]]];
  for (let i = 1; i < pts.length; i++) {
    const [l0, a0] = pts[i - 1], [l1, a1] = pts[i];
    if (lv <= l1 && l1 > l0) return Math.round(a0 + ((a1 - a0) * (lv - l0)) / (l1 - l0));
  }
  return svt.atk[120];
}

const GRAND_ATK = 1000;
// 로그인 ATK가 성장표와 포우의 합보다 정확히 1,000 높으면 이미 관위 보너스를 포함한다.
function grandInImportedAtk(svt: Servant, r: RosterEntry): boolean {
  const base = r.level === undefined ? undefined : svt.growth?.[r.level - 1];
  return base !== undefined && r.fou !== undefined && r.atk === base + r.fou + GRAND_ATK;
}

export const rosterGrand = (svt: Servant, r: RosterEntry) => r.grand ?? grandInImportedAtk(svt, r);

export function rosterAtk(svt: Servant, r: RosterEntry, fouDefault: number): number {
  const maxLv = (ASC_CAP[svt.rarity] ?? ASC_CAP[3])[4];
  const base = r.atk === undefined
    ? (r.level === undefined ? svt.atk[r.lv] : atkAt(svt, r.level, maxLv)) + (r.fou ?? fouDefault)
    : r.atk - (grandInImportedAtk(svt, r) ? GRAND_ATK : 0);
  return base + (rosterGrand(svt, r) ? GRAND_ATK : 0);
}

/**
 * 육성 가정 "레벨 90": 등록한 서번트가 Lv90 미만이면 Lv90까지 올렸을 때의 ATK(포우 포함)와
 * 지금 레벨, 더 필요한 성배 수를 돌려준다. 이미 Lv90 이상이면 null.
 */
export function raiseTo90(svt: Servant, r: RosterEntry, fouDefault: number): { level: number; atk: number; grails: number } | null {
  const maxLv = (ASC_CAP[svt.rarity] ?? ASC_CAP[3])[4];
  const level = r.level ?? (r.lv === '120' ? 120 : r.lv === '100' ? 100 : maxLv);
  if (level >= 90) return null;
  // 지금 레벨 상한(기본 최대에서 이미 쓴 성배만큼 올라간 값)에서 90까지 남은 성배
  let cap = maxLv, grails = 0;
  while (cap < level) cap = grailLevel(cap, 1);
  for (; cap < 90; grails++) cap = grailLevel(cap, 1);
  return { level, atk: atkAt(svt, 90, maxLv) + (r.fou ?? fouDefault) + (rosterGrand(svt, r) ? GRAND_ATK : 0), grails };
}

/**
 * Chaldea 백업에는 레벨이 없고 재림 단계와 성배 수만 있다. 그래서 레벨은 이렇게 본다:
 * 재림 4단계는 기본 최대(+성배), 1~3단계는 그 단계의 레벨 상한, 0단계는 Lv1.
 * (실제 계정과 대조하면 재림한 서번트는 대개 그 단계의 상한까지, 재림하지 않은 서번트는 대개 Lv1이다.)
 * 예장은 종류별 보유 여부만 있어 1장으로 보고, 코스트 상한은 들어 있지 않다.
 */
function importChaldea(json: any, servants: Servant[], ces: BondCE[], boards: ClassBoard[], region?: string): LoginImport {
  const cur = json.users[json.curUserKey ?? 0] ?? json.users[0];
  // 지금 쓰는 계정이 다른 서버 것이면, 백업 안에서 이 서버의 계정을 찾아 쓴다
  const same = (u: any) => !region || !u?.region || String(u.region).toUpperCase() === region;
  const user = same(cur) ? cur : json.users.find((u: any) => u?.region && same(u)) ?? cur;
  const roster: Roster = {};
  let count = 0;
  for (const svt of servants) {
    const st = user.servants?.[svt.no];
    const cur = st?.cur;
    if (!cur?.favorite) continue;
    count++;
    const caps = ASC_CAP[svt.rarity] ?? ASC_CAP[3];
    const maxLv = caps[4];
    const asc: number = Math.max(0, Math.min(4, cur.ascension ?? 0));
    const level = asc >= 4 ? grailLevel(maxLv, cur.grail ?? 0) : asc === 0 ? 1 : caps[asc];
    const fou = (cur.fouAtk3 ?? 0) * 50 + (cur.fouAtk ?? 0) * 20;
    const skills: number[] = (cur.skills ?? [1, 1, 1]).map((n: number) => Math.max(1, Math.min(10, n || 1)));
    const append: number[] = cur.appendSkills ?? [];
    const bond: number = st.bond ?? 0;
    const bondCap: number = cur.bondLimit ?? 10;
    roster[svt.no] = {
      owned: true, npLv: Math.max(1, Math.min(5, cur.npLv ?? 1)),
      lv: level >= 120 ? '120' : level >= 100 ? '100' : 'max',
      skillLv: Math.min(...skills), skills,
      atk: atkAt(svt, level, maxLv) + fou, fou, level, bond, asc,
      append1Lv: append[0] ?? 0, append4Lv: append[3] ?? 0,
      append2Lv: append[1] ?? 0, append3Lv: append[2] ?? 0, append5Lv: append[4] ?? 0,
      grand: st.grandSvt === true,
      bondMax: bond >= bondCap, bond15: bond >= 15,
    };
  }
  if (!count) throw new Error('Chaldea 백업에 보유(즐겨찾기) 표시된 서번트가 없습니다.');
  const stock: Stock = {};
  let kinds = 0;
  for (const ce of ces) {
    const c = user.craftEssences?.[ce.no];
    const has = c?.status === 2;
    if (has) kinds++;
    // 예장 ATK는 레벨에 비례한다: Lv1에서 최대치의 1/4
    const lvMax = ce.rarity >= 5 ? 100 : ce.rarity === 4 ? 80 : 60;
    const atk = has ? Math.floor(ce.atk * (0.25 + (0.75 * (Math.min(c.lv ?? 1, lvMax) - 1)) / (lvMax - 1))) : 0;
    stock[ce.no] = { count: has ? 1 : 0, mlb: has && (c.limitCount ?? 0) >= 4, atk };
  }
  let score: LoginImport['score'] = null;
  if (user.classBoards) {
    score = {};
    for (const b of boards) score[b.id] = boardScore(b, user.classBoards[b.id]?.enhancedSquares ?? []);
  }
  return { score, roster, stock, costCap: null, servants: count, ceKinds: kinds, ceCopies: kinds, unknown: 0 };
}
