// 게임 데이터 자동 업데이트: Atlas Academy에 새 데이터가 올라오면 브라우저에서 직접 받아 변환하고,
// 결과를 이 브라우저(IndexedDB)에 저장한다. 변환 로직은 빌드 스크립트와 같은 것을 쓴다.
// 한국 서버와 일본 서버의 데이터는 따로 받고 따로 저장한다.
import { API, completeServants, missingServants, sourcesOf, transform, triggerSkillIds, upcomingEvents, type KoNames } from '../scripts/transform.mjs';
import type { BondCE, ClassBoard, EventCEPreset, MysticCode, Rel, Servant, War } from './engine/types.ts';

/** 게임 서버: 한국(KR) 또는 일본(JP) */
export type Region = 'KR' | 'JP';
export const REGION_KO: Record<Region, string> = { KR: '한국', JP: '일본' };
/** ver: 그 서버 데이터의 Atlas 버전 */
export interface Meta { ver: { hash: string; timestamp: number }; builtAt: number; /** 브라우저에 저장한 데이터의 형식 번호 */ fmt?: number; skipped?: number }
/** 저장 데이터 형식. 변환 결과에 담는 내용이 늘면 올린다(예전 형식으로 저장된 데이터는 쓰지 않는다). 2: 오픈 전 이벤트, 3: 서버별 저장, 5: 메인 인터루드 */
export const DATA_FMT = 26;
export interface Dataset {
  servants: Servant[]; ces: BondCE[]; eventCes: EventCEPreset[]; wars: War[]; names: Record<string, string>; rel: Rel; mcs: MysticCode[]; boards: ClassBoard[]; meta: Meta;
  /** 일본 서버 데이터에만 있다: 한국 서버에 이미 있는 것의 한국어 이름표(브라우저에서 데이터를 새로 받을 때 다시 쓴다) */
  ko?: KoNames;
}

type Progress = (text: string) => void;
const RETRIES = 2;
const PARALLEL = 4;

async function download(path: string, retry: Progress, auxiliary = false) {
  const timeout = path.startsWith('export/') ? 120_000 : 15_000;
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    let transient = true;
    let delay = 1000 * 2 ** attempt;
    try {
      const res = await fetch(API + path, { signal: controller.signal, cache: auxiliary ? 'default' : 'no-store' });
      if (res.ok) return await res.json();
      void res.body?.cancel().catch(() => {});
      // Atlas에 등록되지 않은 보조 항목은 기존처럼 건너뛴다.
      if (auxiliary && res.status === 404) return undefined;
      transient = res.status === 408 || res.status === 429 || res.status >= 500;
      const wait = res.headers.get('Retry-After');
      if (wait) {
        const ms = /^\d+$/.test(wait) ? Number(wait) * 1000 : Date.parse(wait) - Date.now();
        if (ms > 60_000) transient = false;
        else if (ms > delay) delay = ms;
      }
      throw new Error('HTTP ' + res.status);
    } catch (error) {
      const reason = controller.signal.aborted ? `${timeout / 1000}초 시간 초과` : error instanceof Error ? error.message : String(error);
      if (!transient || attempt >= RETRIES) throw new Error(`${path} — ${reason}`);
      retry(`${path} 재시도 ${attempt + 1}/${RETRIES} (${reason})`);
    } finally {
      clearTimeout(timer);
    }
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}

export async function latestVer(region: Region, retry: Progress = () => {}): Promise<Meta['ver']> {
  return (await download('info', retry))[region];
}

export async function rosterIncomplete(region: Region, servants: Servant[], retry: Progress) {
  const basic = await download('export/' + region + '/basic_svt.json', retry);
  return missingServants(basic, servants).length > 0;
}

export async function buildDataset(region: Region, ko: KoNames | undefined, onProgress: Progress): Promise<Dataset> {
  const ver = await latestVer(region, onProgress);
  const files: Record<string, unknown> = {};
  // 대용량 원본은 메모리 사용량을 제한하기 위해 순차 처리한다.
  const sources = Object.entries(sourcesOf(region));
  for (const [i, [name, path]] of sources.entries()) {
    const label = `원본 데이터 받는 중 (${i + 1}/${sources.length})`;
    onProgress(label);
    files[name] = await download(path, msg => onProgress(label + ' · ' + msg));
  }

  await completeServants(region, files, path => {
    onProgress('누락된 서번트 상세 받는 중 · ' + path);
    return download(path, onProgress);
  });
  const skills = triggerSkillIds(files[`${region}_nice_servant.json`] as unknown[]);
  const events = region === 'KR' ? upcomingEvents(files) : [];
  const paths = [...new Set([
    ...skills.map(id => 'nice/JP/skill/' + id),
    ...events.flatMap(event => event.warIds.map(id => 'nice/JP/war/' + id)),
  ])];
  const results = new Map<string, unknown>();
  let skipped = 0, next = 0, completed = 0, stopped = false;
  const retries = new Map<string, string>();
  const report = () => {
    if (stopped) return;
    const detail = retries.values().next().value;
    onProgress(`보조 데이터 받는 중 (${completed}/${paths.length})` + (detail ? ' · ' + detail : ''));
  };
  report();
  async function run() {
    while (!stopped && next < paths.length) {
      const path = paths[next++];
      try {
        const value = await download(path, msg => { retries.set(path, msg); report(); }, true);
        if (value !== undefined) results.set(path, value);
      } catch (error) {
        // 개별 스킬 API가 지속적으로 5xx를 반환해도 다른 서번트는 반영한다.
        if (path.startsWith('nice/JP/skill/') && error instanceof Error && /HTTP 5\d\d$/.test(error.message)) {
          skipped++;
        } else {
          stopped = true;
          throw error;
        }
      }
      retries.delete(path);
      completed++;
      report();
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, run));
  const triggerSkills: Record<number, unknown> = {};
  for (const id of skills) {
    const path = 'nice/JP/skill/' + id;
    if (results.has(path)) triggerSkills[id] = results.get(path);
  }
  const upcoming = events.map(event => ({
    event, wars: event.warIds.map(id => results.get('nice/JP/war/' + id)).filter(w => w !== undefined),
  }));
  onProgress('변환하는 중');
  const now = Math.floor(Date.now() / 1000);
  const out = transform({ region, ko, files, triggerSkills, upcoming }, now) as unknown as Omit<Dataset, 'meta'>;
  const missing = missingServants(files[region + '_basic_svt.json'] as unknown[], out.servants);
  if (missing.length) throw Error('서번트 누락 ' + missing.map(s => s.collectionNo).join(', '));
  return { ...out, ...(ko ? { ko } : {}), meta: { ver, builtAt: now, fmt: DATA_FMT, skipped } };
}

// ---- 저장(IndexedDB). 데이터가 수 MB라 localStorage에는 넣을 수 없다.
const DB = 'fgo-bond', STORE = 'data';
const keyOf = (region: Region) => `dataset-${region}`;
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function loadCached(region: Region): Promise<Dataset | null> {
  try {
    const db = await open();
    return await new Promise((resolve) => {
      const req = db.transaction(STORE).objectStore(STORE).get(keyOf(region));
      req.onsuccess = () => resolve((req.result as Dataset) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch { return null; }
}
export async function saveCached(region: Region, ds: Dataset): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(ds, keyOf(region));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* 저장소를 못 쓰면 이번 실행에서만 새 데이터를 쓴다 */ }
}
