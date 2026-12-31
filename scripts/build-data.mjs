// Atlas Academy 원본 데이터(data/)를 앱용 경량 JSON으로 변환한다.
// 한국 서버는 public/data/, 일본 서버는 public/data/jp/ 에 따로 만든다(스킬·보구 강화 현황이 서버마다 다르다).
// 사용법: node scripts/build-data.mjs [--download]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, completeServants, missingServants, koNames, sourcesOf, transform, triggerSkillIds, upcomingEvents } from './transform.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');
const skillsDir = path.join(dataDir, 'skills');
fs.mkdirSync(skillsDir, { recursive: true });
const download = process.argv.includes('--download');
const info = download ? await (await fetch(API + 'info')).json() : null;

/** 한 서버의 원본을 받아(--download) 읽는다. 원본이 없으면 null */
async function readSources(region) {
  const sources = sourcesOf(region);
  const files = {};
  for (const [file, url] of Object.entries(sources)) {
    const p = path.join(dataDir, file);
    // 두 서버가 함께 쓰는 파일(상성표 등)은 한 번만 받는다
    if (download && !fetched.has(file)) {
      const res = await fetch(API + url + '?v=' + info[url.split('/')[1]].hash);
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      fs.writeFileSync(p, Buffer.from(await res.arrayBuffer()));
      fetched.add(file);
      console.log('downloaded', file);
    }
    // 이벤트 목록은 나중에 추가된 원본이라 아직 받지 않았을 수 있다(없으면 다음 이벤트만 빠진다)
    if (fs.existsSync(p)) files[file] = JSON.parse(fs.readFileSync(p, 'utf8'));
    else if (!/basic_event/.test(file)) return null;
  }
  if (download) await completeServants(region, files, async path => {
    console.log('Recovering missing servant', path);
    const res = await fetch(API + path);
    if (!res.ok) throw Error(path + ': HTTP ' + res.status);
    return res.json();
  });
  return files;
}
const fetched = new Set();

/** 턴 종료 발동 스킬: data/skills/{id}.json 에 받아 둔다(--download 일 때만 네트워크 사용) */
async function readTriggerSkills(rawServants) {
  const out = {};
  for (const id of triggerSkillIds(rawServants)) {
    const file = path.join(skillsDir, `${id}.json`);
    if (!fs.existsSync(file) && download) {
      const res = await fetch(`${API}nice/JP/skill/${id}`);
      if (res.ok) fs.writeFileSync(file, Buffer.from(await res.arrayBuffer())); else console.warn('trigger skill', id, 'HTTP', res.status);
    }
    if (fs.existsSync(file)) out[id] = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  return out;
}

function writeAll(region, outDir, out, extra) {
  const missing = missingServants((region === 'JP' ? jp : kr)[region + '_basic_svt.json'], out.servants);
  if (missing.length) throw Error('Missing servants: ' + missing.map(s => s.collectionNo));
  console.log(region, 'last servant', out.servants.at(-1).no, out.servants.at(-1).name);
  fs.mkdirSync(outDir, { recursive: true });
  const metaFile = path.join(outDir, 'meta.json');
  // 데이터 버전: Atlas가 알려 주는 그 서버 데이터의 해시와 시각. 앱이 새 데이터가 있는지 판단하는 기준이다.
  const old = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {};
  const meta = info ? { ver: info[region], builtAt: Math.floor(Date.now() / 1000) }
    : { ver: old.ver ?? old.kr ?? { hash: '', timestamp: 0 }, builtAt: old.builtAt ?? 0 };
  const write = (f, v) => {
    const s = JSON.stringify(v);
    fs.writeFileSync(path.join(outDir, f), s);
    console.log(`[${region}]`, f, (s.length / 1024).toFixed(0) + ' KB');
  };
  for (const k of ['servants', 'ces', 'eventCes', 'wars', 'mcs', 'boards', 'names', 'rel']) write(`${k}.json`, out[k]);
  for (const [f, v] of Object.entries(extra)) write(f, v);
  write('meta.json', meta);
  console.log(`[${region}]`, 'servants', out.servants.length, 'bond CEs', out.ces.length, 'wars', out.wars.length);
}

// ---------- 한국 서버 ----------
const kr = await readSources('KR');
if (!kr) throw new Error('한국 서버 원본이 없습니다. --download 로 받으세요.');
// 한국 서버에 아직 열리지 않은 다음 이벤트: 일본 서버의 워 데이터를 data/upcoming.json 에 받아 둔다
const upFile = path.join(dataDir, 'upcoming.json');
if (download) {
  const upcoming = [];
  for (const event of upcomingEvents(kr)) {
    const wars = [];
    for (const id of event.warIds) {
      const res = await fetch(`${API}nice/JP/war/${id}`);
      if (res.ok) wars.push(await res.json()); else console.warn('upcoming war', id, 'HTTP', res.status);
    }
    upcoming.push({ event, wars });
  }
  fs.writeFileSync(upFile, JSON.stringify(upcoming));
}
const upcoming = fs.existsSync(upFile) ? JSON.parse(fs.readFileSync(upFile, 'utf8')) : [];
const now = Date.now() / 1000;
writeAll('KR', path.join(root, 'public', 'data'),
  transform({ files: kr, triggerSkills: await readTriggerSkills(kr['KR_nice_servant.json']), upcoming }, now), {});

// ---------- 일본 서버 ----------
// 한국 서버에 이미 있는 것은 한국어 이름으로 바꾼다. 이름표(ko.json)는 앱이 브라우저에서 데이터를 새로 받을 때도 쓴다.
const ko = koNames(kr);
const jp = await readSources('JP');
if (!jp) console.warn('일본 서버 원본이 없어 일본 서버 데이터는 만들지 않았습니다. --download 로 받으세요.');
else {
  writeAll('JP', path.join(root, 'public', 'data', 'jp'),
    transform({ region: 'JP', files: jp, triggerSkills: await readTriggerSkills(jp['JP_nice_servant.json']), ko }, now), { 'ko.json': ko });
}
