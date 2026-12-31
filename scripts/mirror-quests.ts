import fs from 'node:fs';
import { fetchAis, toQuestData, localizeNpc } from '../src/engine/quest.ts';
import { gunzipSync } from 'node:zlib';

const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const names = read('public/data/names.json'), servants = read('public/data/servants.json');
// The JP quest endpoint can return 500 even when individual AI endpoints work.
const phases = JSON.parse(gunzipSync(Buffer.from(read('scripts/gloucester.json'), 'base64')).toString());
const records: Record<string, unknown> = {};
for (const phase of [2, 1, 3]) {
  const id = 3000806;
  const key = id + '_' + phase;
  try {
    const raw = phases[phase - 1];
    if (raw.id !== id || raw.phase !== phase || !raw.stages?.length) throw Error('Invalid phase');
    const ais = await fetchAis(raw);
    const q = await localizeNpc(toQuestData(raw, names, undefined, servants, ais));
    if (raw.stages.some((s: any) => (s.fieldAis || []).some((f: any) => !ais.field[f.id]) ||
        s.enemies.some((e: any) => ['enemy','shift'].includes(e.deck) && e.ai?.aiId && !ais.svt[e.ai.aiId]))) {
      q.warnings.push('일부 전투 AI를 받지 못해 기믹이 누락될 수 있습니다.');
    }
    if (!q.waves.length && !q.survive?.length) throw Error('Empty battle');
    records[key] = q;
    console.log('Bundled', key, q.waves.flat().map(e => e.bars), q.warnings);
  } catch (error) { console.warn('Using archive for', key, error); }
}
fs.writeFileSync('src/engine/questMirror.ts', 'export default ' + JSON.stringify(records) + ';\n');
