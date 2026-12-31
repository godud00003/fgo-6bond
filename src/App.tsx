import { useEffect, useMemo, useRef, useState } from 'react';
// 인라인 워커: 파일을 직접 열어도(file://) 동작하도록 워커 코드를 번들 안에 넣는다
import SearchWorker from './worker.ts?worker&inline';
import UpdateWorker from './update.worker.ts?worker&inline';
import { DATA_FMT, REGION_KO, rosterIncomplete, latestVer, loadCached, saveCached, type Dataset, type Region } from './update.ts';
import { fetchQuest, namuQuery, resolveQuest, type Candidate } from './engine/quest.ts';
import { EVENT_CE_NO, autoEventCE, eventCEOptions, eventBonusOf } from './engine/search.ts';
import type { CEStock, CorePart, PartyResult, PoolEntry, ResultServant, SearchOutput, Settings } from './engine/search.ts';
import type { WorkerMessage, WorkerReply } from './worker.ts';
import type { BondCE, CEBuffs, EnemyDef, EventCEBuild, MysticCode, QuestData, Rel, Servant, War } from './engine/types.ts';

type Data = Dataset;
import { boardScore, importLogin, raiseTo90, rosterAtk, rosterGrand, rosterReload, rosterStartNp, type Roster, type RosterEntry, type Stock } from './engine/importLogin.ts';

interface Prefs {
  ownedMcIds?: number[];
  commandSearch?: boolean;
  /** 인연 예장 대신 끼우는 이벤트 예장의 등급별 장수. */
  ev3?: number; ev4?: number; ev5?: number;
  eventCEBuilds?: Record<number, EventCEBuild>;
  eventCEByEvent?: Record<number, number>;
  /** 이벤트 보너스(서번트별 공격 위력 UP·인연 획득량 UP)를 자동으로 적용한다(기본 켬) */
  evAuto?: boolean;
  poolMode: 'all' | 'owned'; maxTurns: number; costCap: number; roll: number; append2: boolean; append5: boolean; fAppend2: boolean; fAppend5: boolean; fou: number;
  friendCe: string; np5: number; np4: number; np3: number; teapot: number; mc: number; cardNp: number; /** 적에게 거는 약화가 전부 걸리는 것으로 계산한다(끄면 전부 실패) */ debuff?: boolean; allowDup: boolean; must: number[]; oc: boolean; cs: boolean; npPlan: boolean; autoUpdate: boolean;
  /** 프렌드로 빌리는 서번트의 보구 레벨(1~5) */
  fNp?: number;
  /** 프렌드로 빌리는 서번트의 레벨(90·100·110·120). 90은 기본 최대 레벨 */
  fLv?: number;
  maxSkill?: boolean; maxAppend?: boolean; trainAppends?: number[];
  /** 내 서번트 중 Lv90 미만을 Lv90까지 올린 것으로 가정하고 계산한다 */
  maxLevel?: boolean;
  /** 인연 우선 서번트(도감 번호): 이 서번트가 받는 인연이 가장 큰 구성을 먼저 찾는다 */
  focus?: number[];
  /** 제외할 서번트(도감 번호): 내 파티에 넣지 않는다(프렌드로는 빌릴 수 있다) */
  exclude?: number[];
  /** 클래스 스코어: 내 것(없음 / 전부 개방 / 가져온 데이터), 프렌드 것, 가져온 판별 수치 */
  score: 'none' | 'full' | 'own'; fScore: 'none' | 'full'; scoreOwn?: Record<number, number[]>;
}
const DEFAULT_PREFS: Prefs = {
  poolMode: 'all', maxTurns: 3, costCap: 112, roll: 0.9, append2: true, append5: true, fAppend2: true, fAppend5: true, fou: 1000, friendCe: '', np5: 1, np4: 2, np3: 5, teapot: 1, mc: -1, cardNp: 0, debuff: false, allowDup: true, must: [], oc: false, cs: false, npPlan: true, autoUpdate: true, score: 'none', fScore: 'none',
};

const CLASS_KO: Record<string, string> = {
  saber: '세이버', archer: '아처', lancer: '랜서', rider: '라이더', caster: '캐스터', assassin: '어새신',
  berserker: '버서커', shielder: '실더', ruler: '룰러', avenger: '어벤저', alterEgo: '얼터에고',
  moonCancer: '문캔서', foreigner: '포리너', pretender: '프리텐더', beast: '비스트',
};
const ATTR_KO: Record<string, string> = { human: '인', sky: '천', earth: '지', star: '성', beast: '수' };
/** 브레이크할 때마다 바뀌는 적의 뒤 모습들(바뀌지 않으면 빈 목록) */
function formsAfter(e: EnemyDef): EnemyDef[] {
  const out: EnemyDef[] = [];
  for (let d = e.next; d; d = d.next) out.push(d);
  return out;
}
const ROLE_KO ={ dealer: '딜러', support: '서포터', filler: '인연' } as const;

function usePersist<T>(key: string, init: T): [T, (v: T | ((p: T) => T)) => void] {
  const [val, setVal] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) return typeof init === 'object' && init && !Array.isArray(init) ? { ...init, ...JSON.parse(raw) } : JSON.parse(raw);
    } catch { /* 저장소를 못 쓰면 기본값 */ }
    return init;
  });
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* 무시 */ } }, [key, val]);
  return [val, setVal];
}

/** 한국 서버와 일본 서버는 게임 데이터도, 저장하는 내 정보(보유 서번트·인연 예장·조건)도 따로 쓴다. */
export default function App() {
  const [region, setRegion] = usePersist<Region>('fgo-bond.region', 'KR');
  const r: Region = region === 'JP' ? 'JP' : 'KR';
  // key: 서버를 바꾸면 화면 전체를 새로 만들어 그 서버의 저장 내용을 읽는다
  return <RegionApp key={r} region={r} setRegion={setRegion} />;
}

function RegionApp({ region, setRegion }: { region: Region; setRegion: (r: Region) => void }) {
  // 저장 키: 한국 서버는 예전부터 쓰던 이름 그대로, 일본 서버는 따로
  const ns = region === 'KR' ? 'fgo-bond' : 'fgo-bond.jp';
  const [data, setData] = useState<Data | null>(null);
  const [upd, setUpd] = useState('');
  const updating = useRef(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'party' | 'roster' | 'ce' | 'mc'>('party');
  const [roster, setRoster] = usePersist<Roster>(`${ns}.roster`, {});
  const [stock, setStock] = usePersist<Stock>(`${ns}.stock`, {});
  const [prefs, setPrefs] = usePersist<Prefs>(`${ns}.prefs`, DEFAULT_PREFS);

  useEffect(() => {
    // 단일 HTML 배포본에는 게임 데이터가 파일 안에 들어 있다
    const win = window as unknown as { __FGO_DATA__?: Data; __FGO_DATA_JP__?: Data };
    const embedded = region === 'KR' ? win.__FGO_DATA__ : win.__FGO_DATA_JP__;
    const dir = region === 'KR' ? 'data/' : 'data/jp/';
    const get = (f: string) => fetch(`${import.meta.env.BASE_URL}${dir}${f}`, { cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
      return r.json();
    });
    const base: Promise<Data> = embedded ? Promise.resolve(embedded)
      : Promise.all(['servants.json', 'ces.json', 'eventCes.json', 'wars.json', 'names.json', 'rel.json', 'mcs.json', 'boards.json', 'meta.json', ...(region === 'JP' ? ['ko.json'] : [])].map(get))
        .then(([servants, ces, eventCes, wars, names, rel, mcs, boards, meta, ko]) => ({ servants, ces, eventCes, wars, names, rel, mcs, boards, meta, ...(ko ? { ko } : {}) }));
    base.then(async (b) => {
      if (!b.meta?.ver) b.meta = { ver: { hash: '', timestamp: 0 }, builtAt: 0 };
      // 이전에 이 브라우저에서 받아 둔 더 새로운 데이터가 있으면 그것을 쓴다
      const cached = await loadCached(region);
      // 예전 형식(오픈 전 이벤트 없음 등)으로 저장된 데이터는 쓰지 않는다
      const cur = cached && cached.meta.fmt === DATA_FMT && cached.meta.ver.timestamp > b.meta.ver.timestamp ? { ...cached, ko: b.ko ?? cached.ko } : b;
      setData(cur);
      if (prefs.autoUpdate ?? true) void checkUpdate(cur, false);
    }).catch((e) => setError(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 이 서버의 새 데이터가 있으면 받아서 바꾼다. manual: 사용자가 직접 누른 경우(결과를 항상 알려 준다) */
  const checkUpdate = async (cur: Data, manual: boolean) => {
    if (updating.current) return;
    updating.current = true;
    try {
      if (manual) setUpd('새 데이터가 있는지 확인하는 중…');
      const ver = await latestVer(region, msg => { if (manual) setUpd(msg); });
      if (ver.timestamp < cur.meta.ver.timestamp || (ver.timestamp === cur.meta.ver.timestamp &&
          !(manual && (cur.meta.skipped || await rosterIncomplete(region, cur.servants, setUpd))))) { updating.current = false; setUpd(manual ? '이미 최신 데이터입니다.' : ''); return; }
    } catch {
      updating.current = false;
      setUpd(manual ? '확인하지 못했습니다. 인터넷 연결을 확인하세요.' : '');
      return;
    }
    setUpd('새 게임 데이터를 받는 중…');
    const w = new UpdateWorker();
    w.onmessage = async (ev) => {
      if (ev.data.type === 'progress') { setUpd(`새 게임 데이터로 업데이트하는 중 — ${ev.data.text}`); return; }
      if (ev.data.type === 'done') {
        const ds: Data = ev.data.dataset;
        await saveCached(region, ds);
        setData(ds);
        setUpd(`새 게임 데이터로 업데이트했습니다 (서번트 ${ds.servants.length}기).` + (ds.meta.skipped ? ` 보조 스킬 ${ds.meta.skipped}건 수신 실패 · 일부 효과 미반영` : ''));
      } else setUpd(`업데이트하지 못했습니다: ${ev.data.message}`);
      updating.current = false;
      w.terminate();
    };
    w.postMessage({ region, ko: cur.ko });
  };

  /** 게임 로그인 데이터를 읽어 보유 서번트·인연 예장·코스트 상한을 한 번에 채운다(브라우저 안에서만 처리) */
  const onLogin = async (f: File): Promise<string> => {
    if (!data) return '';
    const r = importLogin(await f.text(), data.servants, data.ces, data.boards, region);
    setRoster(r.roster);
    setStock(r.stock);
    setPrefs((p) => ({ ...p, poolMode: 'owned', costCap: r.costCap ?? p.costCap, ...(r.score ? { score: 'own' as const, scoreOwn: r.score } : {}) }));
    return `가져왔습니다: 서번트 ${r.servants}기, 인연 예장 ${r.ceKinds}종 ${r.ceCopies}장${r.costCap ? `, 코스트 상한 ${r.costCap}` : ''}${r.score ? ', 클래스 스코어' : ''}. 서번트 풀은 "내 보유 서번트만"으로 바꿨고, 이 브라우저에 저장했습니다.`;
  };

  if (error) return <div className="app"><p className="error">데이터를 불러오지 못했습니다: {error}</p></div>;
  if (!data) return <div className="app"><p className="muted">데이터를 불러오는 중…</p></div>;
  const owned = Object.values(roster).filter((r) => r.owned).length;
  const ownedMcs = data.mcs.filter((m) => !prefs.ownedMcIds || prefs.ownedMcIds.includes(m.id));
  const saveMcs = (ids: number[]) => setPrefs((p) => ({
    ...p, ownedMcIds: ids, mc: p.mc > 0 && !ids.includes(p.mc) ? -1 : p.mc,
  }));

  return (
    <div className="app">
      <header>
        <h1>
          FGO 인연 파티 최적화
          <span className="region" role="group" aria-label="게임 서버">
            <button className={region === 'KR' ? 'on' : ''} onClick={() => setRegion('KR')}>한그오</button>
            <button className={region === 'JP' ? 'on' : ''} onClick={() => setRegion('JP')}>일그오</button>
          </span>
        </h1>
        <p className="muted">{REGION_KO[region]} 서버 기준 · 인연 예장을 끼고도 클리어되는 파티 중 인연 포인트가 가장 많은 구성을 찾습니다.</p>
        <p className="muted small dataline">
          게임 데이터: {data.meta.ver.timestamp ? new Date(data.meta.ver.timestamp * 1000).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) : '알 수 없음'} 기준
          <button onClick={() => void checkUpdate(data, true)}>업데이트 확인</button>
          <label className="check"><input type="checkbox" checked={prefs.autoUpdate ?? true} onChange={(e) => setPrefs((p) => ({ ...p, autoUpdate: e.target.checked }))} /> 열 때마다 자동 업데이트</label>
          {upd && <b>{upd}</b>}
        </p>
        {region === 'JP' && <p className="muted small">일그오의 내 서번트·인연 예장·조건은 한그오와 따로 저장됩니다. 한국 서버에 아직 없는 서번트·스킬·퀘스트는 이름이 일본어로 나옵니다.</p>}
        <nav>
          <button className={tab === 'party' ? 'on' : ''} onClick={() => setTab('party')}>파티 추천</button>
          <button className={tab === 'roster' ? 'on' : ''} onClick={() => setTab('roster')}>내 서번트 ({owned})</button>
          <button className={tab === 'ce' ? 'on' : ''} onClick={() => setTab('ce')}>인연 예장</button>
          <button className={tab === 'mc' ? 'on' : ''} onClick={() => setTab('mc')}>마술예장 ({ownedMcs.length}/{data.mcs.length})</button>
        </nav>
      </header>
      <div hidden={tab !== 'party'}><PartyTab region={region} data={data} ownedMcs={ownedMcs} roster={roster} stock={stock} prefs={prefs} setPrefs={setPrefs} /></div>
      {tab === 'mc' && <MysticCodeTab codes={data.mcs} owned={ownedMcs} save={saveMcs} />}
      {tab === 'roster' && <RosterTab region={region} data={data} roster={roster} setRoster={setRoster} onLogin={onLogin} fouDefault={prefs.fou} />}
      {tab === 'ce' && <CETab data={data} stock={stock} setStock={setStock} />}
      <footer className="muted">
        게임 데이터: Atlas Academy ({region === 'KR' ? '서번트·예장·퀘스트는 한국 서버, 적 구성은 같은 퀘스트의 일본 서버 데이터' : '일본 서버'}).
        클리어 판정은 시뮬레이션 결과이며 실제 전투와 다를 수 있습니다.
      </footer>
    </div>
  );
}

// ------------------------------------------------------------------ 파티 추천

const appendLabels = ['Extra +50%', '시작 NP +20%', '클래스 적성', '크리 위력 +30%', '재장전 3회'];
const trainAppends = (p: Prefs) => p.trainAppends ?? (p.maxAppend ? [2, 5] : []);

function buildPool(data: Data, roster: Roster, prefs: Prefs): PoolEntry[] {
  const out: PoolEntry[] = [];
  for (const svt of data.servants) {
    const r = roster[svt.no];
    if (prefs.poolMode === 'owned' && !r?.owned) continue;
    const npDefault = svt.rarity >= 5 ? prefs.np5 : svt.rarity === 4 ? prefs.np4 : prefs.np3;
    const useOwn = !!r?.owned;
    const train = useOwn ? trainAppends(prefs) : [];
    const np = useOwn ? rosterStartNp(r) ?? (prefs.append2 ? 2000 : 0) : 0;
    const reload = useOwn ? rosterReload(r) ?? ((prefs.append5 ?? true) ? 3 : 0) : 0;
    const levels = [r?.append1Lv, r?.append2Lv, r?.append3Lv, r?.append4Lv, r?.append5Lv];
    // 재림 단계에 따라 특성이 달라지는 서번트는 등록한 단계의 특성으로 판정한다
    const stage = useOwn && svt.asc ? svt.asc[r.asc ?? 4] : undefined;
    // 육성 가정: Lv90 미만인 내 서번트는 Lv90까지 올린 ATK로 본다
    const up = useOwn && prefs.maxLevel ? raiseTo90(svt, r, prefs.fou) : null;
    out.push({
      svt: stage ? { ...svt, traits: stage } : svt, npLv: useOwn ? r.npLv : npDefault, skillLv: useOwn && !prefs.maxSkill ? r.skillLv : 10,
      skillLvs: useOwn && !prefs.maxSkill ? r.skills : undefined,
      startNp: !useOwn ? undefined : train.includes(2) ? 2000 : np,
      reload: !useOwn ? undefined : train.includes(5) ? 3 : reload,
      append1Lv: train.includes(1) ? 10 : useOwn ? r.append1Lv : undefined,
      append3Lv: train.includes(3) ? 10 : useOwn ? r.append3Lv : undefined,
      append4Lv: train.includes(4) ? 10 : useOwn ? r.append4Lv : undefined,
      appendTrials: train.map((id) => ({
        id, level: levels[id - 1] ?? (id === 2 && np || id === 5 && reload ? -1 : 0),
        value: id === 2 ? np : id === 5 ? reload : levels[id - 1] ?? 0,
      })).filter(({ id, value }) => value < (id === 2 ? 2000 : id === 5 ? 3 : 10)),
      atk: up?.atk ?? (useOwn ? rosterAtk(svt, r, prefs.fou) : svt.atk.max + prefs.fou),
      weight: useOwn && (r.bondMax || r.bond15) ? 0 : 1, bond15: useOwn && !!r.bond15,
      bondLv: useOwn ? bondLvOf(r) : 0,
    });
  }
  return out;
}

/** 인연 레벨(모르면 표시해 둔 상태로 짐작한다): 인연 랭크 조건이 붙은 이벤트 보너스 판정에 쓴다 */
const bondLvOf = (r: RosterEntry) => r.bond ?? (r.bond15 ? 15 : r.bondMax ? 10 : 0);
const pctText = (v: number) => `+${v / 10}%`;

function eventEffectsText(ev: { atk?: number; np: number; power: number; buffs?: CEBuffs }) {
  const names = { buster: '버스터', arts: '아츠', quick: '퀵', extra: '엑스트라',
    attack: '공격력', npDamage: '보구 위력', critical: '크리티컬 위력', npGain: 'NP 획득량' };
  const buffs = (Object.keys(names) as (keyof typeof names)[]).flatMap((k) => ev.buffs?.[k] ? [`${names[k]} ${pctText(ev.buffs[k])}`] : []);
  const traitNames: Record<number, string> = { 300: '질서', 301: '혼돈', 3011: '독 상태' };
  for (const b of ev.buffs?.special ?? []) buffs.push(`${traitNames[b.traits[0]] ?? '조건부'} 특공 ${pctText(b.value)}`);
  return [ev.atk ? `ATK +${ev.atk.toLocaleString()}` : '', ev.np ? `시작 NP +${ev.np / 100}%` : '',
    ev.buffs?.turnNp ? `매 턴 NP +${ev.buffs.turnNp / 100}%` : '',
    ev.power ? `이벤트 특공 ${pctText(ev.power)}` : '', ...buffs].filter(Boolean).join(' · ');
}

/** 이 퀘스트에서 이벤트 보너스를 받는 서번트를 종류·수치별로 묶는다(풀에 있는 서번트만) */
function eventBonusGroups(servants: Servant[], roster: Roster, quest: QuestData, at: number | undefined): { label: string; names: string[] }[] {
  const groups = new Map<string, string[]>();
  const add = (kind: string, v: number, name: string) => { if (v) { const k = `${kind} ${pctText(v)}`; groups.set(k, [...(groups.get(k) ?? []), name]); } };
  for (const s of servants) {
    const r = roster[s.no];
    const b = eventBonusOf(s, quest, at, r?.owned ? bondLvOf(r) : 0);
    add('공격 위력', b.power, s.name); add('인연', b.bond, s.name); add('파티 전원 인연', b.team, s.name);
  }
  return [...groups].map(([label, names]) => ({ label, names }));
}

/** waves[i]의 실제 웨이브 번호: 버티기 웨이브는 waves에서 빠져 있어, 그 뒤의 웨이브는 번호가 밀린다 */
function waveNo(q: QuestData, i: number): number {
  let n = i + 1;
  for (const sv of (q.survive ?? []).slice().sort((a, b) => a.wave - b.wave)) if (sv.wave <= n) n++;
  return n;
}

/** 권장 턴 수: 웨이브마다 처음 나온 적과 대기 중인 적을 차례로 정리하는 턴 수와 브레이크 게이지 줄 수 중 큰 쪽 */
function suggestTurns(q: QuestData): number {
  return q.waves.reduce((n, w, i) => {
    const size = q.waveSize?.[i] ?? 3;
    const late = w.filter((e) => e.deckId > size).length;
    const open = Math.max(1, size - (q.waveNoEntry?.[i]?.length ?? 0));
    const clear = late < w.length ? 1 + Math.ceil(late / open) : Math.ceil(late / open);
    return n + Math.max(clear, ...w.map((e) => e.bars.length));
  }, 0);
}

function MysticCodeTab({ codes, owned, save }: { codes: MysticCode[]; owned: MysticCode[]; save: (ids: number[]) => void }) {
  const ids = owned.map((m) => m.id);
  return (
    <main>
      <section className="card">
        <h2>내 마술예장</h2>
        <p className="muted small">없는 마술예장은 체크를 해제하세요. 체크한 예장만 파티 추천에 사용하며, 변경 사항은 서버별로 자동 저장됩니다.</p>
        <div className="row">
          <button onClick={() => save(codes.map((m) => m.id))}>전체 선택</button>
          <button onClick={() => save([])}>전체 해제</button>
          {!ids.length && <span className="small">마술예장 스킬 없이 탐색합니다.</span>}
        </div>
        <div className="grid mc-list">
          {codes.map((m) => (
            <label key={m.id} className="check">
              <input type="checkbox" checked={ids.includes(m.id)}
                onChange={(e) => save(e.target.checked ? [...ids, m.id] : ids.filter((id) => id !== m.id))} />
              {m.face && <img className="mcicon" src={m.face} alt="" loading="lazy" />}
              {m.name.replace(/^마술예장 /, '')}
            </label>
          ))}
        </div>
      </section>
    </main>
  );
}

function PartyTab({ region, data, ownedMcs, roster, stock, prefs, setPrefs }: {
  ownedMcs: MysticCode[];
  region: Region; data: Data; roster: Roster; stock: Stock; prefs: Prefs; setPrefs: (v: Prefs | ((p: Prefs) => Prefs)) => void;
}) {
  const [query, setQuery] = useState('2부 6장 4절 2번째 배틀');
  const [cands, setCands] = useState<Candidate[]>([]);
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<Candidate | null>(null);
  const [quest, setQuest] = useState<QuestData | null>(null);
  const selection = useRef(0);
  const [loading, setLoading] = useState('');
  const [err, setErr] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [quickSearch, setQuickSearch] = useState(false);
  const [output, setOutput] = useState<(SearchOutput & { servants: ResultServant[] }) | null>(null);
  const [resultFilter, setResultFilter] = useState<{ no: number; results: PartyResult[] | null } | null>(null);
  const eventId = quest?.eventId;
  const options = useMemo(() => eventCEOptions(data.eventCes ?? [], eventId), [data.eventCes, eventId]);
  const selectedNo = eventId === undefined ? undefined : prefs.eventCEByEvent?.[eventId];
  const automatic = useMemo(() => autoEventCE(options, quest, prefs.eventCEBuilds), [options, quest, prefs.eventCEBuilds]);
  const eventCe = selectedNo ? autoEventCE(options, quest, prefs.eventCEBuilds, selectedNo) : automatic;
  const event5 = prefs.ev5 ?? (eventCe && (prefs.ev3 ?? 0) + (prefs.ev4 ?? 0) < 5 ? 1 : 0);
  const setEventCEBuild = (no: number, change: Partial<EventCEBuild>) => setPrefs((p) => ({
    ...p,
    eventCEBuilds: { ...p.eventCEBuilds, [no]: { level: 1, mlb: eventCe?.mlb ?? false, ...p.eventCEBuilds?.[no], ...change } },
  }));
  const workers = useRef<Worker[]>([]);
  const stopWorkers = () => { for (const w of workers.current) w.terminate(); workers.current = []; };
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v }));

  const filterResults = (no: number | null) => {
    if (no === null || no === resultFilter?.no) { setResultFilter(null); return; }
    const worker = workers.current[0];
    if (!worker) return;
    setResultFilter({ no, results: null });
    worker.postMessage({ type: 'filter', no } satisfies WorkerMessage);
  };

  const pick = async (c: Candidate) => {
    stopWorkers();
    setProgress(null); setResultFilter(null);
    setPicked(c); setQuest(null); setOutput(null); setErr(''); setLoading('적 구성을 불러오는 중…');
    const request = ++selection.current;
    try {
      const q = await fetchQuest(c.quest.id, c.phase, data.names, c.label, data.servants, message => {
        if (request === selection.current) setLoading(message);
      });
      if (request !== selection.current) return;
      setQuest({ ...q, eventId: c.war.ev });
      const minTurns = suggestTurns(q);
      if (minTurns) set('maxTurns', Math.max(minTurns, 1));
    } catch (e) {
      if (request !== selection.current) return;
      setErr(e instanceof Error ? e.message : String(e));
    }
    setLoading('');
  };
  const doSearch = () => {
    stopWorkers();
    setProgress(null); setResultFilter(null);
    const r = resolveQuest(query, data.wars);
    selection.current++;
    setLoading(''); setErr('');
    setCands(r.candidates); setNote(r.note); setPicked(null); setQuest(null); setOutput(null);
    if (r.candidates.length === 1) void pick(r.candidates[0]);
  };

  const run = (full = false) => {
    if (!quest) return;
    stopWorkers();
    const quick = !!prefs.commandSearch && !full && quest.waves.length > 0;
    setQuickSearch(quick);
    // 편성 찾기는 워커 여러 개가 나눠 맡고(코어 수 - 1, 최대 8), 다 끝나면 한 워커가 합쳐서 인연을 최적화한다
    const count = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
    const ws = Array.from({ length: count }, () => new SearchWorker());
    workers.current = ws;
    setProgress(0); setOutput(null); setResultFilter(null); setErr('');
    const prog = ws.map(() => [0, 1]);
    const parts: CorePart[] = [];
    ws.forEach((w, index) => {
      w.onerror = () => {
        if (workers.current !== ws) return;
        stopWorkers();
        setProgress(null);
        setErr('파티 탐색 중 오류가 발생했습니다. 다시 시도해 주세요.');
      };
      w.onmessage = (ev: MessageEvent<WorkerReply>) => {
        if (workers.current !== ws) return; // 새 계산이 시작됐다
        const message = ev.data;
        if (message.type === 'progress') {
          prog[index] = [message.done, message.total];
          setProgress(prog.reduce((n, p) => n + p[0], 0) / Math.max(1, prog.reduce((n, p) => n + p[1], 0)));
        } else if (message.type === 'cores') {
          parts.push(message.part);
          if (parts.length === count) {
            ws[0].postMessage({ type: 'finish', parts } satisfies WorkerMessage);
            parts.length = 0;
            for (const other of ws.slice(1)) other.terminate();
          }
        } else if (message.type === 'done') {
          setOutput({ ...message.output, servants: message.servants });
          setProgress(null);
        } else if (message.type === 'filtered') {
          setResultFilter((prev) => prev?.no === message.no ? { no: message.no, results: message.results } : prev);
        } else {
          setErr(message.message);
          setProgress(null);
          setResultFilter(null);
          setOutput((prev) => prev && { ...prev, servants: [] });
          stopWorkers();
        }
      };
    });
    const ceStock: CEStock[] = data.ces.map((ce) => ({ ce, count: stock[ce.no]?.count ?? 1, mlb: stock[ce.no]?.mlb ?? true, atk: stock[ce.no]?.atk ?? ce.atk }));
    const [fNo, fMlb] = prefs.friendCe.split(':');
    // 클래스 스코어: 판별 수치를 클래스 이름별로 펼친다
    const scoreOf = (mode: string | undefined) => {
      if (!mode || mode === 'none') return undefined;
      const out: Record<string, number[]> = {};
      for (const b of data.boards ?? []) {
        const v = mode === 'full' ? boardScore(b) : prefs.scoreOwn?.[b.id];
        if (v?.some((x) => x > 0)) for (const c of b.cls) out[c] = v;
      }
      return out;
    };
    const settings: Settings = {
      score: scoreOf(prefs.score), friendScore: scoreOf(prefs.fScore),
      maxTurns: prefs.maxTurns, costCap: prefs.costCap, roll: prefs.roll, startNp: prefs.append2 ? 2000 : 0, reload: prefs.append5 ? 3 : 0,
      friendAppendNp: (prefs.fAppend2 ?? true) ? 2000 : 0, friendReload: (prefs.fAppend5 ?? true) ? 3 : 0, friendNpLv: prefs.fNp ?? 1, friendLv: prefs.fLv ?? 90,
      // 프렌드 예장 칸은 하나: 인연 예장이거나, 시작 NP 예장(np:수치)이거나
      friendCe: fNo && fNo !== 'np' && fNo !== 'auto' ? { no: Number(fNo), mlb: fMlb === '1' } : null, friendCeAuto: fNo === 'auto', friendStartNp: fNo === 'np' ? Number(fMlb) : 0, topN: 10, teapot: prefs.teapot,
      // 마술예장: -1 자동 선택, 0 사용 안 함, 그 외 지정
      mc: ownedMcs.find((m) => m.id === prefs.mc) ?? null, mcAuto: prefs.mc === -1 ? ownedMcs : undefined, orderChange: prefs.oc && ownedMcs.length > 0, commandSpell: !!prefs.cs, npPlan: prefs.npPlan ?? true, commandSearch: prefs.commandSearch, cardNp: prefs.cardNp, debuff: !!prefs.debuff, allowDup: prefs.allowDup,
      commandPreviewMs: quick ? 15_000 : undefined,
      // 퀘스트가 편성을 강제하는 서번트는 검색 쪽에서 더한다(막간의 이야기·강화 퀘스트라고 해서 그 서번트가 필수인 것은 아니다)
      must: prefs.must ?? [],
      // 인연 우선 서번트: 인연 MAX로 표시한 서번트는 받을 인연이 없으므로 뺀다
      focus: (prefs.focus ?? []).filter((no) => !(roster[no]?.owned && (roster[no].bondMax || roster[no].bond15))),
      // 제외할 서번트: 내 파티에서만 뺀다(프렌드로는 빌릴 수 있다)
      exclude: prefs.exclude ?? [],
      eventCe: eventCe && event5 > 0 ? { ...eventCe, count: event5 } : null,
      // 인연 예장 대신 끼우는 이벤트 예장: 칸과 코스트만 차지한다
      plainCe: { r3: prefs.ev3 ?? 0, r4: prefs.ev4 ?? 0, r5: event5 },
      // 이벤트 보너스: 지금 진행 중인 것만 자동으로 적용한다
      eventAt: (prefs.evAuto ?? true) ? Math.floor(Date.now() / 1000) : undefined,
    };
    const req = { pool: buildPool(data, roster, prefs), servants: data.servants, stock: ceStock, quest, rel: data.rel, settings };
    ws.forEach((w, index) => w.postMessage({ type: 'cores', req, shard: { index, count } }));
  };
  useEffect(() => {
    setOutput(null);
    setResultFilter(null);
    setProgress(null);
    return stopWorkers;
  }, [prefs.ownedMcIds, selectedNo, prefs.eventCEBuilds, event5]);

  // 이 퀘스트에서 이벤트 보너스를 받는 서번트(서번트 풀 기준)
  const evGroups = useMemo(() => (quest
    ? eventBonusGroups((prefs.poolMode === 'owned' ? data.servants.filter((s) => roster[s.no]?.owned) : data.servants).filter((s) => !prefs.exclude?.includes(s.no)), roster, quest, (prefs.evAuto ?? true) ? Math.floor(Date.now() / 1000) : undefined)
    : []), [quest, data, roster, prefs.poolMode, prefs.evAuto, prefs.exclude]);
  const ownedCount = useMemo(() => Object.values(roster).filter((r) => r.owned).length, [roster]);
  const minTurns = quest ? suggestTurns(quest) : 0;
  const results = resultFilter ? resultFilter.results ?? [] : output?.results ?? [];
  const selectedServant = output?.servants.find((s) => s.no === resultFilter?.no);
  // 반드시 포함·인연 우선으로 고를 수 있는 서번트: 서번트 풀에서 제외한 서번트를 뺀 것
  const poolSvts = (prefs.poolMode === 'owned' ? data.servants.filter((s) => roster[s.no]?.owned) : data.servants).filter((s) => !prefs.exclude?.includes(s.no));

  return (
    <main>
      <section className="card">
        <h2>1. 퀘스트</h2>
        <form className="row" onSubmit={(e) => { e.preventDefault(); doSearch(); }}>
          <input className="grow" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="예: 2부 6장 4절 2번째 배틀 / 아발론 프리 / 솔즈베리" />
          <button className="primary" type="submit">찾기</button>
        </form>
        {note && <p className="muted">{note}</p>}
        {cands.length > 1 && (
          <ul className="cands">
            {cands.map((c) => (
              <li key={`${c.quest.id}-${c.phase}`}>
                <button className={picked === c ? 'on' : ''} onClick={() => void pick(c)}>
                  {c.label} <span className="muted">· AP {c.quest.ap}{c.quest.lv ? ` · Lv ${c.quest.lv}` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {loading && <p className="muted">{loading}</p>}
        {picked && !quest && err && <p className="error">적 구성을 불러오지 못했습니다. {err} <button onClick={() => void pick(picked)}>다시 시도</button></p>}
        {quest && picked && (
          <div className="quest">
            <h3>{quest.name}</h3>
            <p className="muted">
              기본 인연 포인트 <b>{quest.bond.toLocaleString()}</b> · AP {picked.quest.ap} ·{' '}
              <a href={`https://namu.wiki/Search?q=${encodeURIComponent(namuQuery(picked.war.longName))}`} target="_blank" rel="noreferrer">나무위키에서 이 장 찾기</a>
            </p>
            {picked.war.soon !== undefined && (
              <p className="warn">
                한국 서버에 아직 열리지 않은 이벤트입니다(예상 {new Date(picked.war.soon * 1000).toLocaleDateString('ko-KR')}경). 일본 서버 데이터라 이름이 일본어로 나오고, 한국 서버에서는 내용이나 일정이 달라질 수 있습니다.
              </p>
            )}
            {quest.warnings.map((w) => <p key={w} className="warn">{w}</p>)}
            {evGroups.length > 0 && (
              <p className="small">
                <span className="tag">보너스 서번트</span>{' '}
                자동 적용 중{(prefs.evAuto ?? true) ? '' : ' (이벤트 보너스는 꺼져 있음)'} —{' '}
                {evGroups.map((g, i) => (
                  <span key={g.label} title={g.names.join(', ')}>
                    {i > 0 && ' · '}<b>{g.label}</b> {g.names.slice(0, 5).join(', ')}{g.names.length > 5 ? ` 외 ${g.names.length - 5}기` : ''}
                  </span>
                ))}
              </p>
            )}
            {quest.waves.map((wave, i) => (
              <div key={i} className="wave">
                <span className="tag">{waveNo(quest, i)}웨이브</span>
                {wave.map((e, k) => (
                  <span key={k} className={`enemy cls-${e.cls}`} title={e.deckId > (quest.waveSize?.[i] ?? 3) ? '먼저 나온 적이 쓰러진 다음 턴에 등장' : undefined}>
                    <b>{e.deckId > (quest.waveSize?.[i] ?? 3) ? '대기: ' : ''}{e.name}</b> {CLASS_KO[e.cls] ?? e.cls}·{ATTR_KO[e.attr] ?? e.attr}
                    {formsAfter(e).map((d, j) => <span key={j}> → <b>{d.name}</b> {CLASS_KO[d.cls] ?? d.cls}·{ATTR_KO[d.attr] ?? d.attr}</span>)}
                    <span className="hp">{e.bars.map((h) => h.toLocaleString()).join(' / ')}</span>
                  </span>
                ))}
                {[...wave.flatMap((e) => e.call ?? []), ...(quest.waveCalls?.[i] ?? [])]
                  .filter((e, k, all) => all.findIndex((x) => x.name === e.name && x.cls === e.cls && x.bars[0] === e.bars[0]) === k)
                  .map((e, k) => (
                    <span key={`c${k}`} className={`enemy call cls-${e.cls}`} title="빈자리가 생기면 반복 소환되는 증원">
                      <b>증원: {e.name}</b> {CLASS_KO[e.cls] ?? e.cls}·{ATTR_KO[e.attr] ?? e.attr}
                      <span className="hp">{e.bars.map((h) => h.toLocaleString()).join(' / ')}</span>
                    </span>
                  ))}
              </div>
            ))}
            {quest.survive?.map((sv) => (
              <div key={`s${sv.wave}`} className="wave">
                <span className="tag">{sv.wave}웨이브 · {sv.turns}턴 버티기</span>
                {sv.enemies.map((e, k) => (
                  <span key={k} className={`enemy cls-${e.cls}`} title="쓰러뜨리지 않아도 정해진 턴이 지나면 끝나는 적(클리어 판정 제외)">
                    <b>{e.name}</b> {CLASS_KO[e.cls] ?? e.cls}·{ATTR_KO[e.attr] ?? e.attr}
                    <span className="hp">{e.bars.map((h) => h.toLocaleString()).join(' / ')}</span>
                  </span>
                ))}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h2>2. 조건</h2>
        <div className="grid">
          <label>서번트 풀
            <select value={prefs.poolMode} onChange={(e) => set('poolMode', e.target.value as Prefs['poolMode'])}>
              <option value="all">{REGION_KO[region]} 서버 전체 서번트</option>
              <option value="owned">내 보유 서번트만 ({ownedCount}기)</option>
            </select>
          </label>
          <label>턴 제한{minTurns ? ` (권장 ${minTurns}턴 이상)` : ''}
            <input type="number" min={1} max={15} value={prefs.maxTurns} onChange={(e) => set('maxTurns', Number(e.target.value) || 1)} />
          </label>
          <label>파티 코스트 상한
            <input type="number" min={30} max={130} value={prefs.costCap} onChange={(e) => set('costCap', Number(e.target.value) || 112)} />
          </label>
          <label>대미지 난수
            <select value={prefs.roll} onChange={(e) => set('roll', Number(e.target.value))}>
              <option value={0.9}>최저(0.9) — 확정 클리어</option>
              <option value={1}>평균(1.0)</option>
            </select>
          </label>
          <label>프렌드 서포트의 예장
            <select value={prefs.friendCe} onChange={(e) => set('friendCe', e.target.value)}>
              <option value="">인연 예장 없음</option>
              <option value="auto">자동 선택 (가장 도움이 되는 인연 예장)</option>
              {data.ces.filter((c) => c.kind === 'pct').map((c) => (
                <option key={c.no} value={`${c.no}:1`}>{c.name} (최대해방 {(c.sup ?? c.val)[1] / 10}%)</option>
              ))}
              <option value={`${data.ces.find((c) => c.kind === 'flat')?.no}:1`}>영령초상 (+50)</option>
              <option value="np:5000">시작 NP 50% 예장 (인연 효과 없음)</option>
              <option value="np:8000">시작 NP 80% 예장 (인연 효과 없음)</option>
              <option value="np:10000">시작 NP 100% 예장 — 칼레이도스코프 최대해방 (인연 효과 없음)</option>
            </select>
          </label>
          <label>포우 ATK 강화
            <select value={prefs.fou} onChange={(e) => set('fou', Number(e.target.value))}>
              <option value={0}>없음</option><option value={1000}>+1000</option><option value={2000}>+2000</option>
            </select>
          </label>
          <label>마술예장 (레벨 10 기준)
            <select value={ownedMcs.length ? prefs.mc : 0} disabled={!ownedMcs.length} onChange={(e) => set('mc', Number(e.target.value))}>
              <option value={-1}>자동 선택 (보유 예장 중)</option>
              <option value={0}>사용 안 함</option>
              {ownedMcs.map((m) => <option key={m.id} value={m.id}>{m.name.replace(/^마술예장 /, '')}</option>)}
            </select>
          </label>
          <label>평타로 얻는 NP 가정 (보구를 안 쓴 턴마다)
            <select value={prefs.cardNp} onChange={(e) => set('cardNp', Number(e.target.value))}>
              <option value={0}>없음 — 확정 클리어</option><option value={500}>5%</option><option value={1000}>10%</option>
            </select>
          </label>
          <div>
            <label title="인연 예장 대신 끼울 이벤트 예장 장수입니다. 선택한 ★5 예장은 지정한 장수만큼 장착합니다.">이벤트 예장 (인연 예장 대신)
              <span className="evrow">
                {([['ev3', 3], ['ev4', 4], ['ev5', 5]] as const).map(([k, star]) => {
                  const v = k === 'ev5' ? event5 : prefs[k] ?? 0;
                  const max = 5 - ((prefs.ev3 ?? 0) + (prefs.ev4 ?? 0) + event5 - v);
                  return (
                    <select key={k} aria-label={`★${star} 이벤트 예장 장수`} value={v} onChange={(e) => set(k, Number(e.target.value))}>
                      {Array.from({ length: max + 1 }, (_, n) => <option key={n} value={n}>★{star} {n}장</option>)}
                    </select>
                  );
                })}
              </span>
            </label>
            {eventId !== undefined && options.length > 0 && event5 > 0 && <fieldset className="event-ce-build">
              <legend>★5 이벤트 예장{event5 > 1 && ` (동일 예장 ${event5}장)`}</legend>
              <select aria-label="★5 이벤트 예장 종류" value={eventCe?.no === selectedNo ? selectedNo ?? 0 : 0}
                onChange={(e) => set('eventCEByEvent', { ...prefs.eventCEByEvent, [eventId]: Number(e.target.value) })}>
                <option value={0}>{automatic ? `자동 (보상) · ${automatic.name}` : '자동 (효과 없음)'}</option>
                {options.map((ce) => <option key={ce.no} value={ce.no}>{ce.reward ? '보상' : '가챠'} · {ce.name}</option>)}
              </select>
              {eventCe && <>
              <div className="row">
                <label>예장 레벨
                  <input type="number" min={1} max={eventCe.maxLevel} value={eventCe.level} onChange={(e) => {
                    const level = e.target.valueAsNumber;
                    if (Number.isFinite(level)) setEventCEBuild(eventCe.no, { level: Math.min(eventCe.maxLevel, Math.max(1, Math.trunc(level))) });
                  }} />
                </label>
                <label className="check">
                  <input type="checkbox" checked={eventCe.mlb} onChange={(e) => setEventCEBuild(eventCe.no, { mlb: e.target.checked })} />
                  최대해방 (풀돌)
                </label>
              </div>
              <span className="small muted">{eventEffectsText(eventCe)}</span>
              </>}
            </fieldset>}
          </div>
          <label>찻주전자
            <select value={prefs.teapot} onChange={(e) => set('teapot', Number(e.target.value))}>
              <option value={1}>사용 안 함</option><option value={2}>인연 2배</option><option value={3}>인연 3배</option>
            </select>
          </label>
          <label title="카드·보구 위력을 반영합니다. 커맨드 탐색에서는 크리티컬 위력과 스타 발생도 반영합니다. 예전에 가져온 데이터는 다시 가져와야 새 항목이 채워집니다.">클래스 스코어 (내 서번트)
            <select value={prefs.score ?? 'none'} onChange={(e) => set('score', e.target.value as Prefs['score'])}>
              <option value="none">적용 안 함</option>
              <option value="full">전부 개방 (카드 +20%, 보구 +10%)</option>
              {prefs.scoreOwn && <option value="own">가져온 내 데이터</option>}
            </select>
          </label>
          <label title="프렌드 서번트에는 그 프렌드의 클래스 스코어가 적용됩니다. 빌리는 상대에 맞게 고르세요.">클래스 스코어 (프렌드)
            <select value={prefs.fScore ?? 'none'} onChange={(e) => set('fScore', e.target.value as Prefs['fScore'])}>
              <option value="none">적용 안 함</option>
              <option value="full">전부 개방</option>
            </select>
          </label>
        </div>
        <div className="optgroups">
          <div className="optgroup">
            <span className="ohead"><span className="tag">탐색 범위</span></span>
            <div className="opts">
              <label className="check" title="프렌드로 내 파티에 있는 것과 같은 서번트를 빌리는 편성(예: 같은 딜러 2기, 같은 서포터 2기)을 후보에 넣습니다."><input type="checkbox" checked={prefs.allowDup} onChange={(e) => set('allowDup', e.target.checked)} /> 프렌드로 같은 서번트 빌리기</label>
              <label className="check" title="정해진 운용으로 안 깨지는 편성은 턴마다 누가 보구를 쏠지 바꿔 가며 다시 찾습니다. 서포터의 보구(제갈공명·알트리아 캐스터 같은 버프·디버프 보구 포함)를 쓰는 경우와 한 턴에 보구 2~3개를 함께 쏘는 경우가 여기에 들어갑니다. 끄면 계산이 2~3배 빨라지지만 찾는 편성이 줄어듭니다."><input type="checkbox" checked={prefs.npPlan ?? true} onChange={(e) => set('npPlan', e.target.checked)} /> 보구 조합 탐색 (서포터 보구 · 한 턴에 여러 개)</label>
              <label className="check" title="카드 구성이 확정된 턴의 보구·평타 순서를 찾습니다. 공격 직전 스타 50개 이상이면 모든 평타, 30개 이상이면 해당 카드 색 스타 집중 +1,000% 이상일 때만 크리티컬로 계산합니다. 커맨드 코드 효과는 포함하지 않습니다."><input type="checkbox" checked={!!prefs.commandSearch} onChange={(e) => set('commandSearch', e.target.checked)} /> 커맨드 탐색</label>
              <label className="check" title="서포터 하나의 스킬을 다 쓴 뒤 후열의 다른 서포터와 바꾸는 편성도 찾습니다. 오더 체인지가 있는 마술예장(칼데아 전투복, 결전용 칼데아 제복)을 쓸 때만 적용됩니다. 계산이 조금 더 오래 걸립니다."><input type="checkbox" checked={!!prefs.oc} onChange={(e) => set('oc', e.target.checked)} /> 오더 체인지 (전투복·결전용 제복)</label>
              <label className="check" title="령주 1획으로 아군 한 명의 NP를 100% 채우는 것을 허용합니다. 령주 없이 깨지는 편성에는 쓰지 않고, 령주를 써야만 되는 편성에는 결과에 표시합니다. 령주는 하루에 1획씩 회복됩니다."><input type="checkbox" checked={!!prefs.cs} onChange={(e) => set('cs', e.target.checked)} /> 령주 1획 (NP +100%)</label>
            </div>
          </div>
          <div className="optgroup">
            <span className="ohead"><span className="tag">미등록 서번트</span><span className="help" tabIndex={0} data-tip={'내 서번트 탭에 등록하지 않은 서번트입니다. 서번트 풀이 한국 전체 서번트일 때는 등록하지 않은 서번트도 내가 가진 것으로 보고 내 파티에 넣는데, 육성 상태를 알 수 없어서 여기서 정한 값으로 계산합니다. 프렌드(빌려 오는 서번트)와는 다릅니다. 등록한 서번트는 등록한 수치를 씁니다.\n\n한 줄 요약: 어지간하면 켜 두기'}>?</span></span>
            <div className="opts">
              <label className="check"><input type="checkbox" checked={prefs.append2} onChange={(e) => set('append2', e.target.checked)} /> 어펜드 2 (시작 NP 20%)</label>
              <label className="check" title="스킬 재장전 Lv10: 스킬마다 처음 쓸 때 쿨타임이 1 줄어듭니다. 로그인 데이터로 가져온 서번트는 실제 레벨을 쓰고, 등록하지 않은 서번트와 프렌드에만 이 설정을 적용합니다."><input type="checkbox" checked={prefs.append5 ?? true} onChange={(e) => set('append5', e.target.checked)} /> 어펜드 5 (쿨타임 -1)</label>
            </div>
          </div>
          <div className="optgroup">
            <span className="ohead"><span className="tag">프렌드</span></span>
            <div className="opts">
              <label className="check" title="프렌드로 빌리는 서번트가 어펜드 스킬 2를 열었는지. 빌리는 상대에 따라 다르니 실제 프렌드에 맞게 고르세요."><input type="checkbox" checked={prefs.fAppend2 ?? true} onChange={(e) => set('fAppend2', e.target.checked)} /> 어펜드 2 (시작 NP 20%)</label>
              <label className="check" title="프렌드로 빌리는 서번트가 어펜드 스킬 5를 Lv10까지 올렸는지."><input type="checkbox" checked={prefs.fAppend5 ?? true} onChange={(e) => set('fAppend5', e.target.checked)} /> 어펜드 5 (쿨타임 -1)</label>
              <label className="check" title="프렌드로 빌리는 서번트의 보구 레벨. 빌리는 상대에 따라 다르니 실제 프렌드에 맞게 고르세요. 지정 서포트(NPC)에는 적용되지 않습니다.">보구 레벨 <NumSel v={prefs.fNp ?? 1} on={(v) => set('fNp', v)} /></label>
              <label className="check" title="프렌드로 빌리는 서번트의 레벨(ATK만 달라집니다). 90은 성배를 쓰지 않은 기본 최대 레벨이라 ★4 이하는 그 등급의 최대 레벨로 계산합니다. 지정 서포트(NPC)와 레벨 1 고정 퀘스트에는 적용되지 않습니다.">레벨 <select value={prefs.fLv ?? 90} onChange={(e) => set('fLv', Number(e.target.value))}>{[90, 100, 110, 120].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
            </div>
          </div>
          <div className="optgroup">
            <span className="ohead"><span className="tag">육성 가정 (내 서번트)</span></span>
            <div className="opts">
              <label className="check" title="등록한 내 서번트의 스킬을 전부 레벨 10으로 보고 계산합니다. 지금은 안 되지만 스킬을 올리면 되는 편성을 찾을 때 켭니다. 결과에 어떤 서번트의 스킬을 올려야 하는지 표시됩니다."><input type="checkbox" checked={!!prefs.maxSkill} onChange={(e) => set('maxSkill', e.target.checked)} /> 스킬 전부 Lv10</label>
              <label className="check"><input type="checkbox" checked={trainAppends(prefs).length === 5}
                onChange={(e) => set('trainAppends', e.target.checked ? [1, 2, 3, 4, 5] : [])} /> 어펜드 전부 Lv10</label>
              <label className="check" title="등록한 내 서번트 중 레벨 90 미만인 서번트를 레벨 90까지 올린 것으로 보고 계산합니다(ATK만 달라집니다). ★4 이하는 성배가 필요합니다. 결과에 어떤 서번트의 레벨을 올려야 하는지, 성배가 몇 개 드는지 표시됩니다."><input type="checkbox" checked={!!prefs.maxLevel} onChange={(e) => set('maxLevel', e.target.checked)} /> 레벨 90</label>
            </div>
            <span className="ohead">
              <span className="tag">어펜드 Lv10</span>
              <span className="help" tabIndex={0} data-tip="선택한 어펜드는 Lv10으로 탐색합니다. 1(Extra 공격 성능)·4(크리티컬 위력)는 커맨드 탐색에서만, 3은 공격 적성이 맞는 적에게만 적용됩니다.">?</span>
            </span>
            <div className="opts append-options">
              {appendLabels.map((label, i) => {
                const id = i + 1, selected = trainAppends(prefs);
                return <label key={id} className="check"><input type="checkbox" checked={selected.includes(id)}
                  onChange={(e) => set('trainAppends', e.target.checked ? [...selected, id] : selected.filter((n) => n !== id))} />
                  {id} · {label}</label>;
              })}
            </div>
          </div>
          <div className="optgroup">
            <span className="ohead"><span className="tag">기타</span></span>
            <div className="opts">
              <label className="check" title="진행 중인 이벤트의 보너스 서번트에게 붙는 공격 위력 UP과 인연 획득량 UP을 자동으로 계산에 넣습니다. 공격 위력 UP은 프렌드 서번트에게도 걸리고, 인연 UP은 내 서번트에게만 걸립니다. 어떤 서번트가 받는지는 퀘스트를 고르면 위에 표시됩니다."><input type="checkbox" checked={prefs.evAuto ?? true} onChange={(e) => set('evAuto', e.target.checked)} /> 이벤트 보너스 자동 적용 (공격 위력·인연)</label>
              <label className="check" title="적에게 거는 약화(방어력 DOWN, 독·저주·화상, 매료·공포·스킬 봉인 같은 상태)가 확률과 무관하게 전부 걸리는 것으로 계산합니다. 끄면 전부 걸리지 않는 것으로 계산합니다(적의 약화 내성·약화 무효를 알 수 없기 때문). 약화가 걸려야 켜지는 특공·NP 충전도 여기에 따라갑니다."><input type="checkbox" checked={!!prefs.debuff} onChange={(e) => set('debuff', e.target.checked)} /> 디버프 무조건 성공</label>
            </div>
          </div>
        </div>
        <MustPicker
          servants={poolSvts}
          all={data.servants} value={prefs.must ?? []} onChange={(v) => set('must', v)}
        />
        <MustPicker
          title="인연 우선 서번트" placeholder="이름으로 검색해 추가 — 이 서번트가 인연을 가장 많이 받는 파티를 찾습니다"
          help="고른 서번트는 내 파티에 반드시 들어가고, 이 서번트가 받는 인연이 가장 큰 구성부터 보여 줍니다(같으면 파티 합계가 큰 순). 남는 전열 자리(+20%)와 조건부 인연 예장을 이 서번트에게 맞춥니다. 예장 효과는 대부분 파티 전원에게 같아서, 퀘스트에 따라 기본 결과와 차이가 작을 수 있습니다."
          servants={poolSvts.filter((s) => !(roster[s.no]?.owned && (roster[s.no].bondMax || roster[s.no].bond15)))}
          all={data.servants} value={prefs.focus ?? []} onChange={(v) => set('focus', v)} missing="인연 MAX이거나 풀에 없음"
        />
        <MustPicker
          title="제외할 서번트" placeholder="이름으로 검색해 추가 — 이 서번트를 내 파티에서 뺀 편성을 찾습니다" max={30}
          help={`고른 서번트는 내 파티의 어느 자리(딜러·서포터·인연)에도 넣지 않습니다. 프렌드로 빌리는 것은 그대로 허용합니다. 반드시 포함·인연 우선 목록에 있던 서번트는 그 목록에서 빠집니다. 퀘스트가 편성을 강제하는 서번트와 지정 서포트는 제외되지 않습니다.`}
          servants={data.servants} all={data.servants} value={prefs.exclude ?? []}
          onChange={(v) => setPrefs((p) => ({ ...p, exclude: v, must: (p.must ?? []).filter((no) => !v.includes(no)), focus: (p.focus ?? []).filter((no) => !v.includes(no)) }))}
        />
        {prefs.poolMode === 'all' && (
          <div className="row muted small">
            미등록 서번트의 보구 레벨 가정: ★5
            <NumSel v={prefs.np5} on={(v) => set('np5', v)} /> ★4 <NumSel v={prefs.np4} on={(v) => set('np4', v)} /> ★3 이하 <NumSel v={prefs.np3} on={(v) => set('np3', v)} />
            (내 서번트 탭에 등록한 서번트는 등록한 수치를 씁니다)
          </div>
        )}
        <div className="row">
          <button className="primary" disabled={!quest || (!quest.waves.length && !quest.survive) || progress !== null} onClick={() => run()}>최적 파티 찾기</button>
          {progress !== null && <>
            <progress aria-label="파티 탐색 진행 상태" value={quickSearch || progress >= 1 ? undefined : progress} max={1} />
            <span role="status" className="muted small">{quickSearch ? '커맨드 편성 빠른 탐색 중' : progress >= 1 ? '추가 편성 확인 중' : '파티 탐색 중'}</span>
            <button onClick={() => { stopWorkers(); setProgress(null); }}>탐색 중지</button>
          </>}
        </div>
        {err && (!picked || quest) && <p className="error">{err}</p>}
      </section>

      {output && quest && (
        <section className="card">
          <h2>3. 추천 파티</h2>
          {quickSearch && <div className="row">
            <p className="muted small">빠른 탐색에서는 전열 위주로 확인했습니다. 퇴장·후열 교체를 포함한 더 많은 조합은 전체 범위에서 확인할 수 있습니다.</p>
            {prefs.commandSearch && <button onClick={() => run(true)}>전체 범위 탐색</button>}
          </div>}
          <p className="muted small">{quest.waves.length ? <>전투 조합 {output.simulated.toLocaleString()}개를 계산했고, 그중 {prefs.maxTurns}턴 안에 클리어되는 조합은 {output.feasible.toLocaleString()}개입니다.</> : '쓰러뜨려야 하는 적이 없는 전투라 전투 계산 없이 인연 포인트가 가장 큰 구성을 골랐습니다.'}
            {output.autoFriendCe !== undefined && (output.autoFriendCe ? ` 프렌드 예장 자동 선택: "${output.autoFriendCe}"(최대해방)을 낀 프렌드를 빌릴 때 인연이 가장 큽니다.` : ' 프렌드 예장 자동 선택: 도움이 되는 인연 예장이 없었습니다.')}
            {output.autoMc !== undefined && (output.autoMc ? ` 마술예장 자동 선택: 예장 없이 안 되는 편성에는 "${output.autoMc}"을(를) 썼습니다.` : ' 마술예장 자동 선택: 도움이 되는 예장이 없었습니다.')}</p>
          {output.note && <div className="warn"><p>{output.note}</p></div>}
          {!output.results.length && !output.note && (
            <div className="warn">
              <p>{quickSearch && '빠른 탐색 범위에서 '}{prefs.ev3 || prefs.ev4 || event5 ? '고른 예장 조건으로' : '인연 예장만 끼고'} {prefs.maxTurns}턴 안에 {prefs.commandSearch ? '보구·커맨드로' : '보구로'} 정리할 수 있는 조합을 찾지 못했습니다.</p>
              <p className="small">
                {prefs.commandSearch ? '커맨드 탐색은 카드가 확정된 턴의 평타만 계산합니다. ' : '평타를 섞으려면 커맨드 탐색을 켜세요. '}시도해 볼 것:
              {prefs.mc === 0 && ownedMcs.length > 0 && ' 마술예장을 자동 선택으로 ·'}
                {!prefs.friendCe.startsWith('np:') && ' 프렌드 예장을 시작 NP 예장으로(프렌드가 칼레이도스코프를 낀 경우) ·'}
                {!prefs.oc && ' 오더 체인지 켜기 ·'}
                {!prefs.cs && ' 령주 1획 사용 켜기 ·'}
                {' '}턴 제한 늘리기 · 대미지 난수를 평균으로 · 평타 NP 가정 올리기
                {prefs.poolMode === 'owned' && ' · 서번트 풀을 전체로 바꿔 가능한 편성 확인'}
              </p>
              {output.bestFail && <p>가장 근접한 조합: {output.bestFail.names.join(' + ')} — 적 {output.bestFail.sim.total}기 중 {output.bestFail.sim.killed}기 처치{output.bestFail.sim.bars > output.bestFail.sim.total ? `, HP 게이지 ${output.bestFail.sim.bars}줄 중 ${output.bestFail.sim.broken}줄 파괴` : ''}</p>}
            </div>
          )}
          {output.servants.length > 0 && (
            <div className="result-filters" role="group" aria-label="포함 서번트로 추천 파티 필터">
              <button type="button" className={!resultFilter ? 'on' : ''} aria-pressed={!resultFilter} onClick={() => filterResults(null)}>전체</button>
              {output.servants.map((s) => (
                <button type="button" key={s.no} className={resultFilter?.no === s.no ? 'on' : ''}
                  aria-label={`${s.name} 포함 편성 ${s.count}개`} aria-pressed={resultFilter?.no === s.no}
                  title={`${s.name} · ${s.count}개`} onClick={() => filterResults(s.no)}>
                  <Face src={s.face} name={s.name} />
                </button>
              ))}
            </div>
          )}
          {selectedServant && (
            <p className="muted small" role="status">
              {selectedServant.name} 포함 편성 {selectedServant.count.toLocaleString()}개
              {resultFilter?.results === null ? ' · 불러오는 중…' : results.length < selectedServant.count ? ` · 상위 ${results.length}개 표시` : ''}
            </p>
          )}
          {results.map((r, i) => <Result key={`${resultFilter?.no ?? 'all'}:${i}`} r={r} rank={i + 1} base={quest.bond} wait={(quest.survive ?? []).reduce((n, sv) => n + sv.turns, 0)} raise={raiseList(r, roster, prefs)} selectedNo={resultFilter?.no} />)}
        </section>
      )}
    </main>
  );
}

/** 반드시 파티에 넣을 서번트를 고른다. 이름을 입력하면 후보가 뜨고, 고르면 칩으로 추가된다. */
function MustPicker({ servants, all, value, onChange, title = '반드시 포함할 서번트', placeholder = '이름으로 검색해 추가 (예: 로우히)', help = '고른 서번트는 내 파티에 반드시 들어갑니다. 딜러나 서포터로 쓰이지 않으면 인연을 받는 자리에 넣습니다.', missing = '풀에 없음', max = 5 }: {
  servants: Servant[]; all: Servant[]; value: number[]; onChange: (v: number[]) => void; title?: string; placeholder?: string; help?: string; missing?: string;
  /** 고를 수 있는 최대 수 */
  max?: number;
}) {
  const [text, setText] = useState('');
  const label = (s: Servant) => `${s.name} (★${s.rarity} ${CLASS_KO[s.cls] ?? s.cls} · No.${s.no})`;
  const q = text.trim();
  const hits = q ? servants.filter((s) => !value.includes(s.no) && s.name.includes(q)).slice(0, 8) : [];
  const add = (no: number) => { onChange([...value, no]); setText(''); };
  return (
    <div className="must">
      <div className="row">
        <span className="small">{title}</span>
        {value.map((no) => {
          const s = all.find((x) => x.no === no);
          return (
            <span key={no} className="ce need">
              {s ? s.name : `No.${no}`}{s && !servants.includes(s) ? ` (${missing})` : ''}
              <button className="x" title="빼기" onClick={() => onChange(value.filter((v) => v !== no))}>×</button>
            </span>
          );
        })}
        <input className="grow" placeholder={value.length >= max ? `최대 ${max}기` : placeholder} value={text} disabled={value.length >= max}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && hits.length) { e.preventDefault(); add(hits[0].no); } }} />
      </div>
      {hits.length > 0 && (
        <div className="row">
          {hits.map((s) => <button key={s.no} onClick={() => add(s.no)}>{label(s)}</button>)}
        </div>
      )}
      {value.length > 0 && <p className="muted small">{help}</p>}
    </div>
  );
}

function NumSel({ v, on }: { v: number; on: (v: number) => void }) {
  return <select value={v} onChange={(e) => on(Number(e.target.value))}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select>;
}

function Face({ src, name }: { src: string; name: string }) {
  return src ? <img className="face" src={src} alt="" loading="lazy" /> : <span className="face ph">{name.slice(0, 1)}</span>;
}

/** 육성 가정으로 계산했을 때, 이 편성의 딜러·서포터 중 실제 육성이 가정에 못 미치는 서번트와 올려야 할 것 */
function raiseList(r: PartyResult, roster: Roster, prefs: Prefs): { name: string; todo: string[] }[] {
  if (!prefs.maxSkill && !prefs.maxLevel) return [];
  const out: { name: string; todo: string[] }[] = [];
  for (const m of [...r.front, ...r.back]) {
    if (!m.svt || m.friend || m.guest || m.role === 'filler') continue;
    const ro = roster[m.svt.no];
    if (!ro?.owned) continue;
    const todo: string[] = [];
    if (prefs.maxSkill) {
      const lv = ro.skills ?? [ro.skillLv, ro.skillLv, ro.skillLv];
      if (lv.some((x) => x < 10)) todo.push(`스킬 ${lv.join('/')} → 10/10/10`);
    }
    const up = prefs.maxLevel ? raiseTo90(m.svt, ro, prefs.fou) : null;
    if (up) todo.push(`레벨 ${up.level} → 90${up.grails ? ` (성배 ${up.grails}개)` : ''}`);
    if (todo.length) out.push({ name: m.svt.name, todo });
  }
  return out;
}

function Result({ r, rank, base, wait, raise, selectedNo }: { r: PartyResult; rank: number; base: number; wait: number; raise: { name: string; todo: string[] }[]; selectedNo?: number }) {
  const [open, setOpen] = useState(rank === 1);
  // 게임의 편성 화면처럼 한 칸에 서번트와 그 서번트가 끼는 예장을 함께 보여 준다
  const member = (m: PartyResult['front'][0], k: number, pos: number) => {
    const selected = selectedNo !== undefined && m.svt?.no === selectedNo;
    const any = m.any && !selected;
    return (
      <div key={k} className={`slot ${m.friend ? 'friend' : ''}${selected ? ' selected-servant' : ''}`}>
        <div className="pos">{pos}</div>
        {any ? <span className="face ph" title={`예: ${m.svt.name}`}>?</span> : m.svt ? <Face src={m.svt.face} name={m.svt.name} /> : <span className="face ph">?</span>}
        <div className="mname">{m.focus && <b className="bond" title="인연 우선 서번트">★ </b>}{any ? '상관없음' : m.svt ? m.svt.name : '프렌드 (자유)'}</div>
        <div className="small muted">
          {any ? <span title={`전투에 쓰지 않는 자리입니다. ${m.counted ? '받는 인연은 누구를 넣어도 같습니다(인연 MAX가 아닌 서번트 기준). ' : '인연을 받지도 올리지도 않습니다. '}코스트 ${m.svt.cost} 이하면 누구든 됩니다. 계산에 쓴 서번트: ${m.svt.name}`}>★{m.svt.rarity} 이하 아무 서번트 (코스트 {m.svt.cost})</span> : m.guest ? `고정 출전 NPC${m.role === 'dealer' ? ' (딜러)' : m.role === 'support' ? ' (서포터)' : ' (전투에 쓰지 않음)'}` : m.npc ? `지정 서포트${m.role === 'dealer' ? ' (딜러)' : m.role === 'filler' ? ' (전투에 쓰지 않음)' : ''}` : m.friend ? (m.svt ? `프렌드 ${m.role === 'dealer' ? '(딜러)' : '서포트'}` : '아무 서번트나') : ROLE_KO[m.role]}
          {m.sub && <b className="sub"> · 교체 투입</b>}{m.swapOut && <b className="sub"> · 오더 체인지로 나감</b>}
        </div>
        {m.svt && !m.friend && !m.guest && !(any && !m.counted) && <div className="small"><b className={m.counted ? 'bond' : 'muted'}>{m.counted ? `+${m.bond.toLocaleString()}` : '인연 MAX'}</b></div>}
        {m.ev && <div className="small sub" title="이 퀘스트에서 받는 보너스">{[m.ev.power && `위력 ${pctText(m.ev.power)}`, m.ev.bond && `인연 ${pctText(m.ev.bond)}`, m.ev.team && `전원 인연 ${pctText(m.ev.team)}`].filter(Boolean).join(' · ')}</div>}
        <div className={`slotce ${!m.friend && m.ce && ((r.atkCe && m.ce.ce.no === r.atkCe.ce.no) || (r.eventCe && m.ce.ce.no === EVENT_CE_NO)) ? 'need' : ''}`}>
          {m.ce ? (
            <>
              <Face src={m.ce.ce.face} name={m.ce.ce.name} />
              <span className="small">{m.ce.ce.name}{!m.ce.mlb && (m.ce.ce.rarity === 5 || m.ce.ce.no === EVENT_CE_NO) ? ' (미해방)' : ''}</span>
            </>
          ) : <span className="small muted">{m.guest ? 'NPC 고정 예장 (인연 효과 없음)' : m.friend && !m.npc ? '인연 예장 없음' : '예장 없음'}</span>}
        </div>
      </div>
    );
  };
  return (
    <article className="result">
      <div className="rhead" onClick={() => setOpen(!open)}>
        <span className="rank">#{rank}</span>
        {r.focus !== undefined && <span className="total">우선 서번트 +{r.focus.toLocaleString()}</span>}
        <span className={r.focus !== undefined ? 'muted' : 'total'}>인연 합계 {r.total.toLocaleString()}</span>
        <span className="muted">기본치의 {(r.total / base).toFixed(2)}배 · {wait && !r.turns ? `버티기 ${wait}턴` : `${r.turns}턴${wait ? ` + 버티기 ${wait}턴` : ''}`} · 코스트 {r.cost}</span>
        <span className="toggle">{open ? '접기' : '자세히'}</span>
      </div>
      <div className="formation">
        <div className="row3"><span className="tag">전열</span>{r.front.map((m, k) => member(m, k, k + 1))}</div>
        <div className="row3"><span className="tag">후열</span>{r.back.map((m, k) => member(m, k, k + 4))}</div>
      </div>
      <div className="line">
        <span className="tag">마술예장</span>
        {r.mc ? (
          <>
            <span className="ce need mc">{r.mc.face && <img className="mcicon" src={r.mc.face} alt="" loading="lazy" />}{r.mc.name.replace(/^마술예장 /, '')}</span>
            <span className="small muted">이 예장의 스킬을 써야 클리어됩니다 (레벨 10 기준)</span>
          </>
        ) : <span className="small muted">아무거나 (마술예장 스킬 없이 클리어)</span>}
        {r.cs && <span className="ce need">령주 1획 사용 (NP +100%)</span>}
        {!!r.sim.altNames?.length && <span className="ce need" title="이 운용이어야 클리어됩니다. '모습으로 시작'은 적힌 영기재림 단계의 모습으로 출격해야 한다는 뜻이고(전투 중 스킬로 제3단계 모습이 됩니다), '보구 선택'은 그 스킬을 쓸 때 적힌 종류의 보구를 골라야 한다는 뜻입니다.">{r.sim.altNames.join(' · ')}</span>}
      </div>
      {r.sim.appendUnverified && <p className="small">어펜드 필요 레벨을 확인하지 못했습니다. 선택한 어펜드 Lv10 기준 결과입니다.</p>}
      {!!r.sim.appendAdvice?.length && <div className="append-advice">
        <b>어펜드 육성 추천</b>
        {r.sim.appendAdvice.map((x, i) => <div key={i}>
          <strong>{x.name} · 어펜드 {x.id}</strong>　{x.from < 0 ? '기존 설정' : x.from ? `Lv${x.from}` : '미개방'} → Lv{x.to}
          <div className="small">{x.reason}</div>
        </div>)}
        <span className="small muted">아래 순서로 클리어를 확인한 조합입니다. 다른 육성 가정은 그대로 유지했습니다.</span>
      </div>}
      {r.sim.appendAdvice?.length === 0 && <p className="small">현재 설정으로 이 순서를 실행할 수 있어 추가 어펜드 육성이 필요 없습니다.</p>}
      {raise.length > 0 && (
        <div className="line">
          <span className="tag">육성 필요</span>
          <span className="small">{raise.map((x) => `${x.name}: ${x.todo.join(', ')}`).join(' · ')}</span>
          <span className="small muted">육성 가정으로 계산한 편성입니다. 여기 적힌 것이 지금 계정과 다른 부분입니다.</span>
        </div>
      )}
      {open && (
        <div className="log">
          <p className="small muted">
            예장의 인연 효과는 누가 껴도 같습니다(파티 전체 적용).
            {r.eventCe ? ` ${r.eventCe.dealers.join(', ')}에게 "${r.eventCe.name}"을 장착하세요. 적용 효과는 ${eventEffectsText(r.eventCe)}이고 장당 코스트는 ${r.eventCe.cost}입니다.` : r.atkCe ? ` 단, "${r.atkCe.ce.name}" 예장은 ${r.atkCe.dealer}에게 끼우세요. 이 예장의 ATK +${r.atkCe.atk.toLocaleString()}까지 더해야 클리어됩니다.` : ' ATK가 붙은 예장은 딜러에게 끼우면 여유가 생깁니다.'}
            {' '}스킬 순서는 시뮬레이터가 고른 한 가지 예시입니다.
          </p>
          {r.sim.log.map((t) => (
            <div key={t.turn} className="turn">
              <b>{t.turn}턴</b> <span className="muted small">({t.wave}웨이브{t.stars !== undefined ? ` · 스타 ${t.startStars ?? 0}개(턴 시작) → ${t.stars}개(스킬 사용 후)` : ''}{t.target ? ` · 시작 타깃 ${t.target}` : ''})</span>
              {t.events?.map((e, k) => <div key={`e${k}`} className="np"><b className="sub">{e}</b></div>)}
              {t.skills.length > 0 && <ol>{t.skills.map((s, k) => <li key={k}>{s.who} — {s.skill}{s.target ? ` → ${s.target}` : ''}{!!s.starDelta && <span className="small muted"> · Lv.{s.starLevel} 스타 {s.starDelta > 0 ? '+' : ''}{s.starDelta}개</span>}</li>)}</ol>}
              {(t.attackOrder ?? t.nps.map((_, index) => ({ kind: 'np' as const, index }))).map(({ kind, index }, k) => {
                if (kind === 'card') {
                  const c = t.commands![index];
                  return <div key={k} className="np">{c.who} · {{ buster: '버스터', arts: '아츠', quick: '퀵', extra: '엑스트라' }[c.card]}{c.crit ? ' 크리티컬' : ''}
                    {!!c.hits.length && <span className="small muted"> {c.hits.map((h) => `${h.enemy} ${h.dmg.toLocaleString()}/${h.hp.toLocaleString()}${h.kill ? ' 처치' : ''}`).join(' · ')}</span>}</div>;
                }
                const n = t.nps[index];
                return (
                <div key={k} className="np">
                  보구: {n.who} 「{n.np}」
                  <span className="small muted"> {n.hits.length ? <>{n.hits.map((h) => `${h.enemy} ${h.dmg.toLocaleString()}/${h.hp.toLocaleString()}${h.kill ? ' 처치' : ''}`).join(' · ')} · NP 회수 {(n.refund / 100).toFixed(0)}%</> : '버프·디버프 보구 (대미지 없음)'}{!!n.nextStars && ` · 다음 턴 스타 +${n.nextStars}개`}</span>
                </div>
                );
              })}
              {!t.nps.length && !t.commands?.length && <div className="small muted">보구 없음</div>}
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

// ------------------------------------------------------------------ 내 서번트

const NEW_ENTRY: RosterEntry = { owned: true, npLv: 1, lv: 'max', skillLv: 10, bondMax: false, bond15: false };
const SKILL_LEVELS = Array.from({ length: 10 }, (_, i) => i + 1);

function SkillLevelSelect({ value, onChange, append, fallback }: {
  value?: number; onChange: (v: number | undefined) => void; append?: boolean; fallback?: string;
}) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}>
      {fallback && <option value="">{fallback}</option>}
      {append && <option value={0}>미개방</option>}
      {SKILL_LEVELS.map((lv) => <option key={lv} value={lv}>Lv{lv}</option>)}
    </select>
  );
}

function RosterTab({ region, data, roster, setRoster, onLogin, fouDefault }: {
  region: Region; data: Data; roster: Roster; setRoster: (v: Roster | ((p: Roster) => Roster)) => void; onLogin: (f: File) => Promise<string>;
  fouDefault: number;
}) {
  const loginFile = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const doLogin = async (f: File) => {
    try { setMsg({ ok: true, text: await onLogin(f) }); setOnlyOwned(true); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
  };
  const [q, setQ] = useState('');
  const [cls, setCls] = useState('');
  const [onlyOwned, setOnlyOwned] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const classes = useMemo(() => [...new Set(data.servants.map((s) => s.cls))], [data]);
  const list = data.servants.filter((s) =>
    (!q || s.name.includes(q)) && (!cls || s.cls === cls) && (!onlyOwned || roster[s.no]?.owned));
  const upd = (no: number, patch: Partial<RosterEntry>) =>
    setRoster((r) => ({ ...r, [no]: { ...NEW_ENTRY, ...r[no], ...patch } }));
  const setSkill = (no: number, index: number, level: number) => setRoster((prev) => {
    const r = prev[no];
    const skills = [0, 1, 2].map((i) => i === index ? level : (r.skills?.[i] ?? r.skillLv));
    return { ...prev, [no]: { ...r, skills, skillLv: Math.min(...skills) } };
  });
  const setFou = (s: Servant, r: RosterEntry, value: string) => {
    const fou = value === '' ? undefined : Math.max(0, Math.min(2000, Math.round(Number(value))));
    const atk = r.atk !== undefined && r.fou !== undefined && fou !== undefined ? r.atk + fou - r.fou : undefined;
    upd(s.no, { fou, atk, grand: rosterGrand(s, r) });
  };
  const exportJson = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(roster)], { type: 'application/json' }));
    a.download = region === 'KR' ? 'fgo-bond-roster.json' : 'fgo-bond-roster-jp.json';
    a.click();
  };
  const importJson = async (f: File) => {
    try { setRoster(JSON.parse(await f.text())); } catch { alert('파일을 읽지 못했습니다.'); }
  };
  return (
    <main>
      <section className="card">
        <h2>내 서번트</h2>
        <p className="muted small">보유한 서번트를 체크하세요. "인연 MAX"로 표시한 서번트는 전투에는 쓰지만 인연 합계에서 빼고, 인연을 받는 자리에는 넣지 않습니다. "인연 15"로 표시한 서번트는 파티에 있으면 다른 파티원 전원의 인연이 25% 늘어납니다. 이 브라우저에 저장됩니다.</p>
        <div className="row">
          <button className="primary" onClick={() => loginFile.current?.click()}>계정 데이터 가져오기</button>
          <input ref={loginFile} type="file" accept=".txt,.json,application/json,text/plain" hidden
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void doLogin(f); }} />
          <span className="muted small">{REGION_KO[region]} 서버 계정의 게임 로그인 응답 파일이나 Chaldea 앱의 백업 파일(chaldea-userdata-….json)을 고르면 보유 서번트, 레벨·보구·스킬·어펜드, 인연 레벨, 인연 예장이 한 번에 채워집니다. 파일은 이 브라우저 안에서만 읽고, 기존 등록 내용은 덮어씁니다. Chaldea 백업에는 레벨과 코스트 상한이 없어서 레벨은 재림 단계로 추정합니다.</span>
        </div>
        {msg && <p className={msg.ok ? 'ok' : 'error'}>{msg.text}</p>}
        <div className="row">
          <input className="grow" placeholder="이름 검색" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={cls} onChange={(e) => setCls(e.target.value)}>
            <option value="">모든 클래스</option>
            {classes.map((c) => <option key={c} value={c}>{CLASS_KO[c] ?? c}</option>)}
          </select>
          <label className="check"><input type="checkbox" checked={onlyOwned} onChange={(e) => setOnlyOwned(e.target.checked)} /> 보유만</label>
          <button onClick={() => setRoster((r) => { const n = { ...r }; for (const s of list) n[s.no] = { ...NEW_ENTRY, ...n[s.no], owned: true }; return n; })}>표시된 서번트 모두 보유</button>
          <button onClick={exportJson}>백업 내보내기</button>
          <button onClick={() => file.current?.click()}>백업 가져오기</button>
          <input ref={file} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && void importJson(e.target.files[0])} />
        </div>
        <div className="roster">
          {list.map((s) => {
            const r = roster[s.no];
            return (
              <div key={s.no} className={`rrow ${r?.owned ? 'owned' : ''}`}>
                <label className="rname">
                  <input type="checkbox" checked={!!r?.owned} onChange={(e) => upd(s.no, { owned: e.target.checked })} />
                  <Face src={s.face} name={s.name} />
                  <span>{s.name}<br /><span className="small muted">★{s.rarity} {CLASS_KO[s.cls] ?? s.cls}</span></span>
                </label>
                {r?.owned && (
                  <div className="rctl small">
                    <span className="imported">ATK {rosterAtk(s, r, fouDefault).toLocaleString()}{r.bond !== undefined ? ` · 인연 ${r.bond}` : ''}</span>
                    <label>보구 <NumSel v={r.npLv} on={(v) => upd(s.no, { npLv: v })} /></label>
                    <label>레벨
                      <select value={r.level === undefined ? r.lv : 'imported'} onChange={(e) => upd(s.no, { lv: e.target.value as RosterEntry['lv'], atk: undefined, level: undefined, grand: rosterGrand(s, r) })}>
                        {r.level !== undefined && <option value="imported" disabled>가져온 Lv{r.level}</option>}
                        <option value="max">기본 최대</option><option value="100">100</option><option value="120">120</option>
                      </select>
                    </label>
                    <label title="금포우 포함 ATK 증가량. 비우면 조건 탭의 기본값을 씁니다.">포우 ATK
                      <input type="number" className="roster-fou" min={0} max={2000} step={1} placeholder={String(fouDefault)}
                        value={r.fou ?? ''} onChange={(e) => setFou(s, r, e.target.value)} />
                    </label>
                    <label className="check" title="관위 지정 시 ATK +1,000"><input type="checkbox" checked={rosterGrand(s, r)}
                      onChange={(e) => upd(s.no, { grand: e.target.checked })} /> 그랜드</label>
                    <div className="roster-controls">
                      {[0, 1, 2].map((i) => (
                        <label key={i}>스킬 {i + 1} <SkillLevelSelect value={r.skills?.[i] ?? r.skillLv} onChange={(lv) => setSkill(s.no, i, lv ?? 1)} /></label>
                      ))}
                    </div>
                    <div className="roster-controls">
                      <label title="Extra 공격 성능">어펜드 1 <SkillLevelSelect append value={r.append1Lv ?? 0}
                        onChange={(append1Lv) => upd(s.no, { append1Lv })} /></label>
                      <label title="마력장전 · 시작 NP">어펜드 2 <SkillLevelSelect append value={r.append2Lv}
                        fallback={r.startNp === undefined ? '조건 설정' : `기존 NP ${r.startNp / 100}%`} onChange={(append2Lv) => upd(s.no, { append2Lv })} /></label>
                      <label title={s.append3?.name}>어펜드 3 <SkillLevelSelect append value={r.append3Lv ?? 0}
                        onChange={(append3Lv) => upd(s.no, { append3Lv })} /></label>
                      <label title="크리티컬 위력">어펜드 4 <SkillLevelSelect append value={r.append4Lv ?? 0}
                        onChange={(append4Lv) => upd(s.no, { append4Lv })} /></label>
                      <label title="스킬 재장전">어펜드 5 <SkillLevelSelect append value={r.append5Lv}
                        fallback={r.reload === undefined ? '조건 설정' : `기존 ${r.reload}회`} onChange={(append5Lv) => upd(s.no, { append5Lv })} /></label>
                    </div>
                    {s.append3 && !!r.append3Lv && (
                      <span className="imported">{s.append3.name}{!s.append3.attack.length && ' · 보구 대미지 영향 없음'}</span>
                    )}
                    {s.asc && (
                      <label title="이 서번트는 영기재림 단계(모습)에 따라 특성이 달라져 조건부 인연 예장 적용 여부가 바뀝니다">모습
                        <select value={r.asc ?? 4} onChange={(e) => upd(s.no, { asc: Number(e.target.value) })}>
                          {[0, 1, 2, 3, 4].map((n) => <option key={n} value={n}>재림 {n}단계</option>)}
                        </select>
                      </label>
                    )}
                    <label className="check"><input type="checkbox" checked={r.bondMax || !!r.bond15} disabled={!!r.bond15} onChange={(e) => upd(s.no, { bondMax: e.target.checked })} /> 인연 MAX</label>
                    <label className="check"><input type="checkbox" checked={!!r.bond15} onChange={(e) => upd(s.no, { bond15: e.target.checked })} /> 인연 15</label>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </main>
  );
}

// ------------------------------------------------------------------ 인연 예장

function CETab({ data, stock, setStock }: { data: Data; stock: Stock; setStock: (v: Stock | ((p: Stock) => Stock)) => void }) {
  const upd = (no: number, patch: Partial<{ count: number; mlb: boolean }>) =>
    setStock((s) => ({ ...s, [no]: { ...(s[no] ?? { count: 1, mlb: true }), ...patch } }));
  const desc = (c: BondCE, mlb: boolean) => {
    const v = c.val[mlb ? 1 : 0];
    return c.kind === 'flat' ? `+${v}` : `+${v / 10}%`;
  };
  const groups: [string, BondCE[]][] = [
    ['조건부 (조건에 맞는 파티원 전원)', data.ces.filter((c) => c.kind === 'pct' && c.cond.length > 0)],
    ['조건 없음 %', data.ces.filter((c) => c.kind === 'pct' && !c.cond.length)],
    ['고정치', data.ces.filter((c) => c.kind === 'flat')],
  ];
  return (
    <main>
      <section className="card">
        <h2>인연 예장 보유 현황</h2>
        <p className="muted small">기본값은 모든 예장 1장씩, ★5는 최대해방입니다. 가지고 있지 않은 예장은 0으로 바꾸세요. 이벤트 기간 한정 효과는 제외했습니다.</p>
        {groups.map(([title, list]) => (
          <div key={title}>
            <h3>{title}</h3>
            <div className="celist">
              {list.map((c) => {
                const s: Stock[number] = stock[c.no] ?? { count: 1, mlb: true };
                const ceAtk = s.atk ?? c.atk;
                return (
                  <div key={c.no} className="cerow">
                    <Face src={c.face} name={c.name} />
                    <span className="grow">{c.name} <span className="muted small">★{c.rarity} · 코스트 {c.cost} · {desc(c, s.mlb)}{ceAtk ? ` · ATK +${ceAtk.toLocaleString()}` : ''}</span></span>
                    <label className="small">보유 <input type="number" min={0} max={5} value={s.count} onChange={(e) => upd(c.no, { count: Math.max(0, Math.min(5, Number(e.target.value) || 0)) })} /></label>
                    {c.val[0] !== c.val[1] && <label className="check small"><input type="checkbox" checked={s.mlb} onChange={(e) => upd(c.no, { mlb: e.target.checked })} /> 최대해방</label>}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </section>
    </main>
  );
}
