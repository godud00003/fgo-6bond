// scripts/transform.mjs 의 타입 선언(앱의 자동 업데이트가 같은 변환 로직을 쓴다)
export const SOURCES: Record<string, string>;
export const SOURCES_JP: Record<string, string>;
/** 서버(KR·JP)별로 받아야 하는 원본 파일 */
export function sourcesOf(region: 'KR' | 'JP'): Record<string, string>;
/** 한국어 이름표: 종류(svt·skill·np·ce·war·spot·quest·sub·mc·board) → id → 이름 */
export type KoNames = Record<string, Record<string, unknown>>;
export function koNames(files: Record<string, unknown>): KoNames;
export function missingServants(basic: unknown[], detailed: unknown[]): { id: number; collectionNo: number }[];
export function completeServants(region: 'KR' | 'JP', files: Record<string, unknown>, get: (path: string) => Promise<unknown>): Promise<void>;
export const API: string;
export function triggerSkillIds(rawServants: unknown[]): number[];
/** 한국 서버에 아직 열리지 않은 다음 이벤트 후보(일본 서버 개최 순). est: 한국 서버 예상 개시 시각(초) */
export function upcomingEvents(files: Record<string, unknown>, max?: number): { id: number; name: string; warIds: number[]; est: number }[];
/** 스킬·보구 변환기(원본 Atlas JSON → 앱 형식). 반환값의 형식은 src/engine/types.ts 의 Skill·NP·Fn 과 같다. */
export function makeCompact(triggerSkills?: Record<number, unknown>): {
  compactFn(f: unknown, levels: number, np?: boolean): unknown;
  compactSkill(k: unknown, levels: number): unknown;
  compactNp(n: unknown): unknown;
};
export function eventCEPresets(equips: unknown[]): import('../src/engine/types.ts').EventCEPreset[];
export function transform(
  raw: { region?: 'KR' | 'JP'; ko?: KoNames; files: Record<string, unknown>; triggerSkills: Record<number, unknown>; upcoming?: { event: unknown; wars: unknown[] }[] },
  now: number,
): { servants: unknown[]; ces: unknown[]; eventCes: unknown[]; wars: unknown[]; mcs: unknown[]; boards: unknown[]; names: Record<string, string>; rel: unknown };
