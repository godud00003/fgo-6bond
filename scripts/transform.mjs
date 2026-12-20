// Atlas Academy 원본 데이터를 앱용 경량 데이터로 바꾸는 순수 변환 로직.
// Node(scripts/build-data.mjs)와 브라우저(앱의 자동 업데이트)가 같이 쓴다. 파일·네트워크 입출력은 호출하는 쪽이 맡는다.

/** 받아야 하는 원본 파일: 내부 이름 → Atlas 주소 */
export const SOURCES = {
  'KR_nice_servant.json': 'export/KR/nice_servant.json',
  'KR_nice_war.json': 'export/KR/nice_war.json',
  'KR_basic_svt.json': 'export/KR/basic_svt.json',
  'ce.json': 'export/KR/nice_equip.json',
  'KR_nice_mystic_code.json': 'export/KR/nice_mystic_code.json',
  'KR_nice_class_board.json': 'export/KR/nice_class_board.json',
  'JP_NiceClassRelation.json': 'export/JP/NiceClassRelation.json',
  'JP_NiceClassAttackRate.json': 'export/JP/NiceClassAttackRate.json',
  'JP_NiceAttributeRelation.json': 'export/JP/NiceAttributeRelation.json',
  'KR_basic_event.json': 'export/KR/basic_event.json',
  'JP_basic_event.json': 'export/JP/basic_event.json',
};
/** 일본 서버용 원본 파일. 한국 서버에 없는 "오픈 전 이벤트"는 필요 없으므로 이벤트 목록은 받지 않는다. */
export const SOURCES_JP = {
  'JP_nice_servant.json': 'export/JP/nice_servant.json',
  'JP_nice_war.json': 'export/JP/nice_war.json',
  'JP_basic_svt.json': 'export/JP/basic_svt.json',
  'JP_nice_equip.json': 'export/JP/nice_equip.json',
  'JP_nice_mystic_code.json': 'export/JP/nice_mystic_code.json',
  'JP_nice_class_board.json': 'export/JP/nice_class_board.json',
  'JP_NiceClassRelation.json': 'export/JP/NiceClassRelation.json',
  'JP_NiceClassAttackRate.json': 'export/JP/NiceClassAttackRate.json',
  'JP_NiceAttributeRelation.json': 'export/JP/NiceAttributeRelation.json',
};
/** 서버(KR·JP)별로 받아야 하는 원본 파일 */
export const sourcesOf = (region) => (region === 'JP' ? SOURCES_JP : SOURCES);
export const API = 'https://api.atlasacademy.io/';

/** 메인 인터루드(상설이 된 이벤트 스토리) 워들이 달려 있는 폴더 워 */
export const MAIN_INTERLUDE_WAR = 1004;
/** 메인 인터루드 워의 제목: 이벤트 이름에서 "메인 인터루드" 머리말을 뗀 것(워 이름은 "크리스마스2019" 같은 내부 표기인 경우가 있다) */
export const mainInterludeTitle = (w) => (w.eventName || w.longName || w.name).replace(/\s+/g, ' ')
  .replace(/^(메인\s*인터루드|メイン・インタールード)\s*/, '').trim();

/**
 * 한국 서버 원본에서 한국어 이름표를 뽑는다(종류 → id → 이름).
 * 일본 서버 데이터를 변환할 때 한국 서버에 이미 있는 서번트·스킬·보구·예장·퀘스트의 이름을 한국어로 바꾸는 데 쓴다.
 */
export function koNames(files) {
  const ko = { svt: {}, skill: {}, np: {}, ce: {}, war: {}, spot: {}, quest: {}, sub: {}, mc: {}, board: {} };
  for (const s of files['KR_basic_svt.json'] || []) ko.svt[s.id] = s.name;
  for (const s of files['KR_nice_servant.json'] || []) {
    for (const k of s.skills || []) ko.skill[k.id] = k.name;
    for (const n of s.noblePhantasms || []) ko.np[n.id] = n.name;
  }
  for (const c of files['ce.json'] || []) {
    if (c.skills.some((sk) => sk.functions.some((f) => f.funcType === 'servantFriendshipUp'))) ko.ce[c.id] = c.name;
  }
  for (const w of files['KR_nice_war.json'] || []) {
    // 이벤트는 두 서버의 개최 시기가 달라 겹치지 않는다. 메인 인터루드는 상설이라 양쪽에 같은 id로 있다.
    const mi = w.parentWarId === MAIN_INTERLUDE_WAR;
    if (w.id >= 8000 && !mi) continue;
    ko.war[w.id] = [w.name, mi ? mainInterludeTitle(w) : w.longName];
    for (const sp of w.spots) {
      ko.spot[sp.id] = sp.name;
      for (const q of sp.quests) {
        ko.quest[q.id] = q.name.trim();
        const sub = (q.chapterSubStr || '').trim();
        if (sub) ko.sub[q.id] = sub;
      }
    }
  }
  for (const m of files['KR_nice_mystic_code.json'] || []) {
    ko.mc[m.id] = m.name;
    for (const k of m.skills || []) ko.skill[k.id] = k.name;
  }
  for (const b of files['KR_nice_class_board.json'] || []) ko.board[b.id] = b.name;
  return ko;
}

/** 보구 카드로 공격한 뒤 발동하는 버프인가(커맨드 카드 전용은 계산하지 않는다) */
const afterNpBuff = (b) => b.type === 'attackAfterFunction' && (!b.ckSelfIndv?.length || b.ckSelfIndv.some((t) => t.id === 4007));

/** 턴 종료 시 발동하는 효과가 가리키는 스킬 id 목록(따로 받아야 한다: nice/JP/skill/{id}) */
export function triggerSkillIds(rawServants) {
  const need = new Set();
  for (const s of rawServants) {
    for (const k of [...s.skills, ...s.noblePhantasms]) for (const f of k.functions) {
      if ((f.buffs || []).some((b) => b.type === 'selfturnendFunction' || b.type === 'selfturnstartFunction') && f.svals?.[0]?.Value) need.add(f.svals[0].Value);
      // 다른 아군이 보구를 쓴 뒤 발동하는 효과(솔로몬 2스)
      if (f.funcTargetTeam !== 'enemy' && (f.buffs || []).some((b) => b.type === 'treasureDevicePostAfterFunction') && f.svals?.[0]?.Value) need.add(f.svals[0].Value);
      // 보구로 공격한 뒤 발동하는 효과(수영복 클로에의 [원고 완성] 부여)
      if (f.funcTargetTeam !== 'enemy' && (f.buffs || []).some(afterNpBuff) && f.svals?.[0]?.Value) need.add(f.svals[0].Value);
      // 공격할 때 발동하는 효과(보구 공격에도 발동한다)
      if (f.funcTargetTeam !== 'enemy' && f.funcTargetType === 'self' && (f.buffs || []).some((b) => b.type === 'attackAfterFunction' || b.type === 'attackBeforeFunction') && f.svals?.[0]?.Value) need.add(f.svals[0].Value);
      // 몇 턴 뒤 발동하는 효과(자신의 스턴·즉사 같은 디메리트)
      if (f.funcTargetTeam !== 'enemy' && !/^enemy/.test(f.funcTargetType) && (f.buffs || []).some((b) => b.type === 'delayFunction') && f.svals?.[0]?.Value) need.add(f.svals[0].Value);
    }
  }
  return [...need];
}

/**
 * 한국 서버에 아직 열리지 않은 다음 이벤트 후보를 일본 서버 개최 순으로 돌려준다(따로 받아야 한다: nice/JP/war/{id}).
 * 한국 서버는 일본 서버의 이벤트 일정을 따라가므로, 한국에 마지막으로 열린 이벤트보다 일본에서 늦게 열린 이벤트가 다음 차례다.
 * est: 한국 서버 예상 개시 시각(초). 최근 이벤트들의 한일 시차(중앙값)를 일본 개시 시각에 더한 값이다.
 */
export function upcomingEvents(files, max = 3) {
  const kr = files['KR_basic_event.json'], jp = files['JP_basic_event.json'];
  if (!Array.isArray(kr) || !Array.isArray(jp)) return [];
  // 이벤트 워(8000번대 이상)가 딸린 이벤트만 본다. 캠페인이나 메인 스토리 개방은 뺀다.
  const ok = (e) => e.type === 'eventQuest' && (e.warIds || []).some((id) => id >= 8000);
  const jpOf = new Map(jp.map((e) => [e.id, e]));
  const done = kr.filter((e) => ok(e) && jpOf.has(e.id)).sort((a, b) => a.startedAt - b.startedAt);
  if (!done.length) return [];
  const lastJp = Math.max(...done.map((e) => jpOf.get(e.id).startedAt));
  const gaps = done.slice(-9).map((e) => e.startedAt - jpOf.get(e.id).startedAt).sort((a, b) => a - b);
  const gap = gaps[gaps.length >> 1];
  const have = new Set(kr.map((e) => e.id));
  return jp.filter((e) => ok(e) && !have.has(e.id) && e.startedAt > lastJp).sort((a, b) => a.startedAt - b.startedAt).slice(0, max)
    .map((e) => ({ id: e.id, name: e.name.replace(/\s+/g, ' ').trim(), warIds: e.warIds.filter((id) => id >= 8000), est: e.startedAt + gap }));
}

/**
 * 스킬·보구 변환기. triggerSkills: 스킬 id → 스킬 JSON(턴 종료 효과를 읽는 데 쓴다. 없으면 그 효과만 빠진다).
 * 데이터 빌드와, 퀘스트가 지정한 서포트(NPC)의 스킬·보구를 앱에서 변환할 때 함께 쓴다.
 */
export function makeCompact(triggerSkills) {
  const ids = (list) => (list || []).map((t) => t.id);

  const BUFFS = new Set([
    'upAtk', 'downAtk', 'upCommandall', 'downCommandall', 'upNpdamage', 'downNpdamage', 'upDamage',
    'upDropnp', 'downDropnp', 'downDefence', 'upDefence', 'downDefencecommandall', 'regainNp',
    'addDamage', 'buffRate', 'pierceInvincible',
    // 매턴 스타 획득: 턴이 끝날 때 얻어 다음 턴에 쓴다(스타가 필요한 보구·스킬의 판정용)
    'regainStar',
    // 최대 HP UP: 그 자체는 계산하지 않고, 이 상태의 수에 비례하는 효과(킹프로테아의 [증식], 하베트롯 3스)를 세는 데만 쓴다.
    // 자기 스킬·보구가 세지 않는 서번트의 것은 변환 끝에서 뺀다.
    'addMaxhp',
    // 클래스 상성 변경: 공격하는 쪽의 상성을 덮어쓰는 것(세미라미스 2스, 카마 3스 등)과 대상과 같은 클래스가 되는 것(카즈라드롭 3스)
    'overwriteClassRelation', 'overwriteBattleclass',
    // 근성: 대미지와는 무관하지만 '[근성] 상태인 아군'을 조건으로 하는 효과(테스카틀리포카 1스)가 있어 상태로 남긴다
    'guts',
    // 강화 성공률 UP: 확률로 걸리는 버프(황제특권 등)를 확정으로 만든다
    'upGrantstate',
    // 받는 강화 성공률 UP(강화 내성 DOWN): 받는 쪽에 걸린다(스카사하 2스)
    'downTolerance',
    // 오버차지 단계 UP, 특성 특공(대상의 특성 / 대상에게 걸린 상태), 특성 부여, 필드 특성 부여, 방어 무시
    'breakAvoidance', 'upChagetd', 'upDamageIndividuality', 'upDamageIndividualityActiveonly', 'addIndividuality', 'fieldIndividuality', 'pierceDefence',
  ]);
  // 버프가 아닌 효과 중 계산에 넣는 것
  const PLAIN_FN = new Set([
    'gainNp', 'lossNp', 'shortenSkill', 'forceInstantDeath', 'replaceMember',
    'moveToLastSubmember', // 보구 사용 후 자신이 후열 맨 뒤로 물러난다(미스 크레인)
    'gainStar',            // 스타 획득: 스타가 있어야 쓸 수 있는 보구(미스 크레인)의 조건 판정에만 쓴다
    'gainNpBuffIndividualSum', 'gainNpIndividualSum', 'gainNpTargetSum', 'gainMultiplyNp', 'addFieldChangeToField',
  ]);
  // 적에게 걸리는 버프 중 계산에 넣는 것: 무적(오베론 보구의 단점 — 같은 턴의 뒤따르는 공격이 막힌다)
  // 독·화상·저주(reduceHp)는 대미지는 계산하지 않고, 그 상태를 조건으로 하는 특공(상태 특공, 상태 수 비례 특공)의 판정에만 쓴다
  const ENEMY_BUFFS = new Set(['invincible', 'reduceHp']);
  // 공격 시 발동 효과의 카드 조건 중 보구 공격에 해당할 수 있는 것(Arts·Buster·Quick·보구)
  const NP_CARDS = new Set([4001, 4002, 4003, 4007]);

  /** 턴 종료 효과를 시뮬레이터용으로 줄인다: NP 증감, 강화 해제, 행동 불능(영구수면) */
  function turnEndFx(id) {
    const skill = triggerSkills?.[id];
    if (!skill) return [];
    const out = [];
    for (const f of skill.functions || []) {
      if (f.funcTargetTeam === 'enemy') continue;
      const sv = f.svals?.[0] || {};
      // NP 획득은 turnFx가 옮긴다(대상과 레벨별 수치가 필요하다)
      if (f.funcType === 'lossNp') out.push({ t: f.funcType, v: sv.Value || 0 });
      else if (f.funcType === 'subState' && !out.some((x) => x.t === 'clear')) out.push({ t: 'clear' });
      else if ((f.buffs || []).some((b) => b.type === 'donotAct') && sv.Turn === -1) out.push({ t: 'disable' });
    }
    // 강화 해제는 행동 불능과 함께 올 때만 옮긴다(다른 스킬의 해제는 약화 해제 등 종류가 달라 구분할 수 없다)
    if (!out.some((x) => x.t === 'disable')) return out.filter((x) => x.t !== 'clear');
    return out;
  }
  /** 보구 공격 뒤 발동하는 효과 중 자신에게 상태(세는 용도의 표식)를 붙이는 것: 그 상태의 특성과 지속 */
  function afterNpFx(id) {
    const skill = triggerSkills?.[id];
    for (const f of skill?.functions || []) {
      if (f.funcTargetTeam === 'enemy' || f.funcTargetType !== 'self' || !/^addState/.test(f.funcType)) continue;
      const b = (f.buffs || []).find((x) => x.type === 'addIndividuality' && x.vals?.length);
      if (b) return { v: ids(b.vals), turn: f.svals?.[0]?.Turn ?? -1, count: f.svals?.[0]?.Count ?? -1 };
    }
    return null;
  }
  /**
   * 공격할 때 발동하는 효과(attackBeforeFunction / attackAfterFunction)가 가리키는 스킬의 효과 중 계산에 넣는 것:
   * 자신·아군의 NP 충전·스타·버프와, 공격 대상에게 거는 약화(방어력 DOWN, 독·화상·저주).
   * 앞 효과의 성공을 조건으로 하는 효과(약화 해제 성공 시 NP 획득 등)는 앞 효과가 계산에 없으면 빠진다.
   */
  /**
   * 매턴 발동하는 효과(턴 종료 시 / 턴 개시 시)가 가리키는 스킬의 효과 중 이득: 아군의 NP 충전·버프, 적 전체에 거는 약화.
   * 스타 획득은 다음 턴으로 넘어간다. HP 조건(토네리코 2스: 아군 HP가 가득일 때)은 피해를 받지 않는다고 보므로 만족한 것으로 둔다.
   * 다른 아군의 NP를 흡수하는 것(아무르 1스)도 옮긴다. NP 감소·행동 불능은 turnEndFx가 옮긴다.
   */
  const TURN_FN = new Set(['gainNp', 'gainStar', 'gainNpFromTargets', 'addState', 'addStateShort']);
  // 지연 발동으로 옮길 만한 이득(보구 대미지·NP 회수에 걸리는 것)
  const GAIN_BUFF = new Set(['upAtk', 'upCommandall', 'upNpdamage', 'upDamage', 'upDropnp', 'upChagetd', 'upDamageIndividuality', 'upDamageIndividualityActiveonly', 'regainNp', 'downDefence', 'downDefencecommandall']);
  const TURN_TG = new Set(['self', 'ptAll', 'ptFull', 'ptOther', 'ptOtherFull', 'enemyAll']);
  function turnFx(id) {
    const raw = triggerSkills?.[id]?.functions;
    if (!raw) return [];
    const fns = raw.map((g, i) => (TURN_FN.has(g.funcType) && TURN_TG.has(g.funcTargetType) ? compactFn(g, 10, false, i + 1) : null)).filter(Boolean);
    return resolveFns(raw, fns.filter(trigOk));
  }
  /** 아군의 HP가 조건인 발동 효과(토네리코 2스: 아군 전체의 HP가 100%일 때). HP는 계산하지 않으므로 적이 한 번도 행동하지 않은 첫 턴에만 인정한다. */
  const hpGated = (id) => (triggerSkills?.[id]?.functions || []).some((g) => g.svals?.[0]?.TriggeredTargetHpRateRange !== undefined);
  // 발동 효과 안의 효과 중 옮기는 것: 아군 쪽은 계산에 넣는 버프, 적 쪽은 받는 대미지에 영향을 주는 약화와 독·화상·저주뿐이다.
  // 발동 효과가 다시 발동 효과를 거는 것(지연·턴 종료 등)은 옮기지 않는다.
  const FOE_DEBUFF = new Set(['downDefence', 'downDefencecommandall', 'reduceHp']);
  const trigOk = (g) => !g.b || g.b.every((b) => (/^enemy/.test(g.tg) ? FOE_DEBUFF.has(b.t) : BUFFS.has(b.t)));
  const ATK_FN = new Set(['gainNp', 'gainStar', 'addState', 'addStateShort']);
  const ATK_TG = new Set(['self', 'ptAll', 'ptFull', 'enemy']);
  function attackFx(id) {
    const raw = triggerSkills?.[id]?.functions;
    if (!raw) return [];
    const fns = raw.map((g, i) => (ATK_FN.has(g.funcType) && ATK_TG.has(g.funcTargetType) ? compactFn(g, 10, false, i + 1) : null)).filter(Boolean);
    return resolveFns(raw, fns.filter(trigOk));
  }
  /** 지연 발동 효과 중 보유자 자신에게 오는 디메리트: 스턴·수면(행동 불능), 즉사. 근성이 함께 걸리는 즉사는 살아남으므로 뺀다. */
  function delayFx(id) {
    const fns = triggerSkills?.[id]?.functions || [];
    const self = fns.filter((f) => f.funcTargetTeam !== 'enemy' && f.funcTargetType === 'self');
    const stun = self.find((f) => (f.buffs || []).some((b) => b.type === 'donotAct'));
    if (stun) {
      const sv = stun.svals?.[0] || {}, t = sv.Turn ?? -1;
      const o = { fx: 'stun', turn: t < 0 ? 99 : t, v: ids(stun.buffs.find((b) => b.type === 'donotAct').vals) };
      if (sv.ForceAddState) o.fc = 1; // 약화 무효로 막을 수 없고 해제되지 않는다
      return o;
    }
    if (self.some((f) => f.funcType === 'forceInstantDeath') && !self.some((f) => (f.buffs || []).some((b) => b.type === 'guts'))) return { fx: 'die' };
    // 디메리트가 아닌 지연 발동: 몇 턴 뒤에 오는 이득(이슈타르 3스·수영복 알트리아 1스의 공격력 UP, 살로메 3스의 아군 전체 NP)
    const fn = hpGated(id) ? [] : turnFx(id).filter((g) => g.t === 'gainNp' || (g.b || []).some((b) => GAIN_BUFF.has(b.t)));
    if (fn.length) return { fx: 'fn', fn };
    return null;
  }
  // 아군에게 걸리는 행동 제한(스킬·보구의 디메리트): 스턴, 보구 봉인, 스킬 봉인
  // 약화 해제가 지우는 특성: 약화 전반, 스턴, 보구 봉인, 스킬 봉인
  const CLEANSE = new Set([3005, 3014, 3020, 3025]);
  const LOCKS = { donotAct: 'stun', donotNoble: 'sealNp', donotSkill: 'sealSkill' };
  // 수만큼 NP를 채우는 효과: 세는 특성 목록이 functvals가 아니라 traitVals에 들어 있다
  const COUNT_FN = new Set(['gainNpBuffIndividualSum', 'gainNpIndividualSum', 'gainNpTargetSum']);
  const DAMAGE = new Set([
    'damageNp', 'damageNpIndividual', 'damageNpPierce', 'damageNpIndividualSum', 'damageNpStateIndividualFix',
    'damageNpHpratioLow', 'damageNpRare', 'damageNpAndOrCheckIndividuality', 'damageNpBattlePointPhase',
  ]);
  const SV_KEYS = ['Rate', 'Turn', 'Count', 'Value', 'Value2', 'Correction', 'Target', 'TargetRarityList', 'TargetList', 'ParamAddMaxCount', 'AndCheckIndividualityList', 'FieldIndividuality', 'MultipleGainStar',
    // 수치가 다른 값에 비례하는 버프: 매턴 커지는 것(ParamAdd·ParamMax), 대상·자신의 상태 수에 비례하는 것(ParamAddValue…), 같은 상태의 중첩 한도
    'ParamAdd', 'ParamMax', 'ParamAddValue', 'ParamAddMaxValue', 'ParamAddOpIndividuality', 'ParamAddSelfIndividuality', 'SameBuffLimitNum', 'SameBuffLimitTargetIndividuality'];

  function pickSv(sv) {
    const o = {};
    for (const k of SV_KEYS) if (sv[k] !== undefined) o[k] = sv[k];
    // 필드에 있는 대상 수에 비례(존 왕 보구: 적·아군 전체 32, 하베트롯 보구: 적 전체 6). 특성 조합(AND 묶음의 OR)이 전부 양수일 때만 옮긴다.
    const tt = sv.ParamAddIndividualityTargetType;
    if (sv.ParamAddValue !== undefined && (tt === 32 || tt === 6)) {
      const pos = (l) => Array.isArray(l) && l.length > 0 && l.every((g) => Array.isArray(g) && g.length > 0 && g.every((x) => x > 0));
      const s = tt === 32 ? sv.ParamAddSelfIndividualityAndCheck : undefined, op = sv.ParamAddOpIndividualityAndCheck;
      if ((s === undefined || pos(s)) && pos(op)) o.ParamAddField = { ...(s ? { s } : {}), o: op };
    }
    return o;
  }

  /**
   * 효과 1개를 변환한다. pos: 원본 스킬·보구 안에서의 순번(1부터). 조건부·무작위 효과는 순번이 있어야 가려낼 수 있으므로
   * 순번 없이 부른 경우(패시브)에는 뺀다. 임시 표시(_p 순번, _tr 조건, _as 무작위 세트)는 resolveFns가 정리한다.
   */
  function compactFn(f, levels, np = false, pos = 0) {
    if (f.funcTargetTeam === 'enemy') return null; // 적이 사용할 때만 적용되는 효과
    const sv0 = f.svals?.[0] || {};
    // 앞 효과의 성공·실패에 따라 발동하는 효과
    const trg = sv0.TriggeredFuncPosition ?? sv0.TriggeredFuncPositionAll ?? sv0.TriggeredFuncPositionSameTarget;
    if (!pos && (trg !== undefined || sv0.ActSet !== undefined)) return null;
    // HP가 일정 이하일 때만 발동: 피해를 받지 않는다고 보므로 뺀다
    if (sv0.TriggeredTargetHpRateRange !== undefined) return null;
    // 게이지(배틀 포인트) 조건: 게이지 양을 계산하지 않으므로 '가득 차지 않았을 때'(<=999)만 남기고 나머지는 뺀다
    if ((sv0.TriggeredTargetBattlePointRateRange || []).some((x) => (x.range || []).some((r) => r !== '<=999'))) return null;
    // 게이지 단계 조건(에레쉬키갈 보구: 마스터 호감도 4·7·10 이상): 단계가 오르는 것을 계산하지 않으므로 뺀다
    if (sv0.CheckBattlePointPhaseRange !== undefined) return null;
    // 필드의 수 조건: '적이 1기일 때'(아소카왕 보구)만 옮기고 그 밖의 꼴은 뺀다
    const fieldOne = sv0.TriggeredFieldCountTarget === 1 && sv0.TriggeredFieldCountRange === '<1';
    if (sv0.TriggeredFieldCountRange !== undefined && !fieldOne) return null;
    const o = compactFn0(f, levels, np);
    if (!o) return null;
    if (fieldOne) o.ec = 1;
    if (pos) o._p = pos;
    if (trg !== undefined) o._tr = trg;
    if (sv0.ActSet !== undefined) o._as = sv0.ActSet;
    return o;
  }
  /**
   * 조건부 효과와 무작위 효과를 정리한다. raw: 원본 효과 목록, fns: 변환된 효과 목록(임시 표시가 붙어 있다).
   * - 무작위(ActSet): 여러 세트 중 하나만 발동한다. 어느 세트가 나와도 똑같이 들어 있는 효과만 남긴다.
   * - 조건부(TriggeredFuncPosition n): n번째 효과가 성공했을 때(음수면 실패했을 때)만 발동한다.
   *   그 효과가 변환 결과에 있으면 on / off로 그 위치를 적어 시뮬레이터가 판정하게 하고,
   *   없으면(즉사처럼 확률이거나 계산하지 않는 효과) 실패한 것으로 본다: 성공 조건의 효과는 빼고, 실패 조건의 효과는 그대로 둔다.
   */
  function resolveFns(raw, fns) {
    const sets = [...new Set(raw.filter((f) => f.funcTargetTeam !== 'enemy').map((f) => f.svals?.[0]?.ActSet).filter((x) => x !== undefined))];
    const sig = ({ _p, _tr, _as, ...f }) => JSON.stringify(f);
    if (sets.length) {
      const first = Math.min(...sets);
      const all = fns;
      fns = all.filter((f) => f._as === undefined || (f._as === first && sets.every((id) => all.some((g) => g._as === id && sig(g) === sig(f)))));
    }
    for (let again = true; again;) {
      again = false;
      const cur = fns;
      fns = cur.filter((f) => !(f._tr > 0) || cur.some((g) => g._p === f._tr));
      if (fns.length !== cur.length) again = true;
    }
    return fns.map((f) => {
      const { _p, _tr, _as, ...o } = f;
      if (_tr !== undefined) { const j = fns.findIndex((g) => g._p === Math.abs(_tr)); if (j >= 0) o[_tr > 0 ? 'on' : 'off'] = j; }
      return o;
    });
  }

  function compactFn0(f, levels, np = false) {
    // 적 즉사: 보구에서만 옮긴다(즉사한 적은 뒤따르는 공격을 맞지 않아 NP가 회수되지 않는다)
    if (f.funcType === 'instantDeath' && np && /^enemy/.test(f.funcTargetType)) {
      const o = { t: 'instantDeath', tg: f.funcTargetType, sv: { Rate: f.svals[0]?.Rate ?? 0 } };
      if (f.functvals?.length) o.tv = ids(f.functvals);
      return o;
    }
    const isDamage = DAMAGE.has(f.funcType);
    const lowUse = f.svals.slice(0, levels).some((sv) => sv.UseRate !== undefined && sv.UseRate < 1000);
    if (lowUse && !/^addState/.test(f.funcType)) return null;
    let buffs;
    if (f.funcType === 'addState' || f.funcType === 'addStateShort') {
      // HP가 일정 이하일 때만 켜지는 버프는 뺀다(시뮬레이터는 피해를 받지 않는다고 본다)
      const toEnemy = /^enemy/.test(f.funcTargetType);
      const turnEnd = f.buffs.filter((b) => b.type === 'selfturnendFunction' && !toEnemy)
        .map(() => { const fn = turnFx(f.svals[0]?.Value); return { t: 'turnEnd', te: turnEndFx(f.svals[0]?.Value), ...(fn.length ? { at: { w: 'e', fn, ...(hpGated(f.svals[0]?.Value) ? { hp: 1 } : {}) } } : {}) }; }).filter((b) => b.te.length || b.at);
      // 턴 개시 시 발동하는 효과(카즈라드롭 1스: 2회에 걸쳐 적 전체 Quick 내성 DOWN)
      if (!toEnemy && (f.svals[0]?.Rate ?? 0) >= 1000) for (const b of f.buffs) if (b.type === 'selfturnstartFunction') { const fn = hpGated(f.svals[0]?.Value) ? [] : turnFx(f.svals[0]?.Value); if (fn.length) turnEnd.push({ t: 'turnStart', at: { w: 's', fn } }); }
      buffs = f.buffs.filter((b) => (BUFFS.has(b.type) || (toEnemy && ENEMY_BUFFS.has(b.type))) && b.script?.HP_LOWER === undefined).map((b) => {
        const o = { t: b.type };
        if (b.type === 'overwriteClassRelation') {
          // 공격할 때의 상성(atkSide)만 옮긴다: 공격 쪽 클래스 → 상대 클래스 → [배율, f 무조건·m 원래 상성이 더 클 때만·l 더 작을 때만]. 맞을 때의 상성(defSide)은 계산과 무관하다.
          if (toEnemy) return null;
          const cr = {};
          for (const [atk, row] of Object.entries(b.script?.relationId?.atkSide || {})) for (const [def, cell] of Object.entries(row || {})) {
            if (cell?.damageRate === undefined) continue;
            (cr[atk] = cr[atk] || {})[def] = [cell.damageRate, cell.type === 'overwriteForce' ? 'f' : cell.type === 'overwriteMoreThanTarget' ? 'm' : 'l'];
          }
          if (!Object.keys(cr).length) return null;
          o.cr = cr;
        }
        // 클래스 변경은 '적 단일 대상과 같은 클래스'인 것만 옮긴다
        if (b.type === 'overwriteBattleclass' && (toEnemy || f.funcTargetType !== 'self' || f.svals[0]?.TargetEnemyClass !== 1)) return null;
        // 보유자가 특정 특성(또는 필드 특성)을 가질 때만 켜지는 버프
        const need = [b.script?.INDIVIDUALITIE, ...(b.script?.INDIVIDUALITIE_OR || [])].filter(Boolean);
        // 근성의 INDIVIDUALITIE는 반대 뜻이다(근성 봉인 상태면 발동하지 않는다): 조건으로 옮기지 않는다
        if (b.type !== 'guts') {
          // '그 특성이 없을 때'(negative)만 켜지는 버프는 판정하지 않으므로 뺀다
          if (need.some((t) => t.negative)) return null;
          if (need.length) o.si = ids(need);
        }
        // 필드의 아군 중에 이 특성을 모두 가진(n은 하나도 갖지 않은) 서번트가 있을 때만 켜지는 버프(네모/노아 3스: 필드에 동물이 있는 동안)
        const and = b.script?.INDIVIDUALITIE_AND;
        if (and?.length) { o.fa = { p: ids(and.filter((t) => !t.negative)) }; const n = ids(and.filter((t) => t.negative)); if (n.length) o.fa.n = n; }
        if (b.ckSelfIndv?.length) o.cs = ids(b.ckSelfIndv);
        // 상대의 특성 조건: '그 특성이 아닌 상대'(negative)는 nco로 따로 적는다(킹프로테아 얼터 3스: [초거대]가 아닌 적 특공)
        const opPos = (b.ckOpIndv || []).filter((t) => !t.negative || b.type === 'guts'), opNeg = (b.ckOpIndv || []).filter((t) => t.negative && b.type !== 'guts');
        if (opPos.length) o.co = ids(opPos);
        if (opNeg.length) o.nco = ids(opNeg);
        // 조건의 특성을 전부 가져야 하는 버프(세이 쇼나곤 보구: [중립]이면서 [서번트]인 적 특공)
        if (b.script?.checkIndvType === 1 && ((b.ckSelfIndv || []).length > 1 || (b.ckOpIndv || []).length > 1)) o.all = 1;
        if (b.vals?.length) o.v = ids(b.vals);
        const ur = b.script?.UpBuffRateBuffIndiv;
        if (ur?.length) o.ur = ids(ur);
        return o;
      }).filter(Boolean);
      buffs.push(...turnEnd);
      // 약화 무효 등: 디메리트(스턴·봉인)를 막는 데 쓴다. im은 막는 상태의 특성이다.
      if (!toEnemy && (f.svals[0]?.Rate ?? 0) >= 1000) for (const b of f.buffs) if (b.type === 'avoidState' && b.ckOpIndv?.length) buffs.push({ t: 'avoidState', im: ids(b.ckOpIndv) });
      // 디메리트: 확정으로 걸리는 것만 옮긴다(확률인 것은 걸리지 않는 것으로 본다)
      if (!toEnemy && (f.svals[0]?.Rate ?? 0) >= 1000) for (const b of f.buffs) {
        if (LOCKS[b.type]) buffs.push({ t: LOCKS[b.type], v: ids(b.vals), ...(f.svals[0]?.ForceAddState ? { fc: 1 } : {}) });
        // 카드 봉인(노크나레아 3스의 Arts 봉인): 그 종류의 커맨드 카드와 보구를 쓸 수 없다. cs는 막히는 카드의 특성이다.
        else if (b.type === 'donotActCommandtype' && b.ckSelfIndv?.length) buffs.push({ t: 'sealCard', cs: ids(b.ckSelfIndv), v: ids(b.vals), ...(f.svals[0]?.ForceAddState ? { fc: 1 } : {}) });
        else if (b.type === 'delayFunction') { const dl = delayFx(f.svals[0]?.Value); if (dl) buffs.push({ t: 'delay', dl }); }
      }
      // 다른 아군이 보구를 쓰면 그때 소모한 NP에 비례해 자신의 NP가 차는 상태(솔로몬 2스: 캐스터 클래스의 아군). co는 보구를 쓴 쪽의 조건이다.
      if (!toEnemy && f.funcTargetType === 'self' && (f.svals[0]?.Rate ?? 0) >= 1000) for (const b of f.buffs) {
        if (b.type !== 'treasureDevicePostAfterFunction' || (b.ckOpIndv || []).some((t) => t.negative)) continue;
        const g = (triggerSkills?.[f.svals[0]?.Value]?.functions || []).find((x) => x.funcType === 'gainNpFromOtherUsedNpValue' && x.funcTargetType === 'self' && x.funcTargetTeam !== 'enemy');
        if (g) buffs.push({ t: 'npEcho', at: { w: 'u', fn: [{ t: 'gainNp', tg: 'self', sv: g.svals.map((x) => ({ Rate: x.Rate, Value: x.Value })) }] }, ...(b.ckOpIndv?.length ? { co: ids(b.ckOpIndv) } : {}) });
      }
      if (!toEnemy) for (const b of f.buffs) if (afterNpBuff(b)) { const an = afterNpFx(f.svals[0]?.Value); if (an) buffs.push({ t: 'afterNp', an }); }
      // 공격할 때 발동하는 효과(대미지 전 b / 후 a): 보구 공격에도 발동한다. 카드 조건(cs)은 보구의 카드 종류로 판정한다.
      // 상대의 상태를 조건으로 하는 것(화상 상태인 적을 공격할 때 등)과 확률로 걸리는 것은 옮기지 않는다.
      if (!toEnemy && f.funcTargetType === 'self' && (f.svals[0]?.Rate ?? 0) >= 1000) for (const b of f.buffs) {
        const w = b.type === 'attackAfterFunction' ? 'a' : b.type === 'attackBeforeFunction' ? 'b' : '';
        if (!w || b.ckOpIndv?.length || (b.ckSelfIndv || []).some((t) => t.negative)) continue;
        if (b.ckSelfIndv?.length && !b.ckSelfIndv.some((t) => NP_CARDS.has(t.id))) continue;
        if (afterNpBuff(b) && afterNpFx(f.svals[0]?.Value)) continue; // 표식 부여는 위에서 afterNp로 옮겼다
        const fn = attackFx(f.svals[0]?.Value);
        if (fn.length) buffs.push({ t: 'onAtk', at: { w, fn }, ...(b.ckSelfIndv?.length ? { cs: ids(b.ckSelfIndv) } : {}) });
      }
      // 확률로만 발동하는 상태(UseRate): 발동하지 않는 것으로 본다. 근성은 상태가 걸려 있는지만 쓰므로 남긴다.
      if (lowUse) buffs = buffs.filter((b) => b.t === 'guts');
      if (!buffs.length) return null;
    } else if (f.funcType === 'gainNpFromTargets') {
      // 다른 아군의 NP를 줄이고 줄인 만큼 얻는 효과만 옮긴다(적의 차지를 빼앗는 쪽은 적 행동을 계산하지 않으므로 제외)
      const dep = f.svals[0]?.DependFunc;
      if (dep?.funcType !== 'lossNp' || dep.funcTargetTeam === 'enemy') return null;
      return { t: 'absorbNp', tg: dep.funcTargetType, sv: f.svals.slice(0, levels).map((sv) => ({ Rate: sv.Rate, Value: sv.DependFuncVals?.Value ?? 0 }))[levels - 1] ?? { Value: 0 } };
    } else if (f.funcType === 'subState') {
      // 상태 해제: 같은 스킬이 그 상태의 수를 세어 NP를 채울 때만 남긴다(compactSkill에서 가린다)
      if (!f.traitVals?.length) return null;
      const tv = ids(f.traitVals);
      // 아군의 약화 해제(cl): 스턴·봉인 같은 디메리트를 지운다
      const cleanse = !/^enemy/.test(f.funcTargetType) && tv.some((t) => CLEANSE.has(t)) && (f.svals[0]?.Rate ?? 0) >= 1000;
      if (np && !cleanse) return null;
      return { t: 'subState', tg: f.funcTargetType, sv: { Rate: f.svals[0]?.Rate ?? 0 }, tv, ...(cleanse ? { cl: 1 } : {}) };
    } else if (!isDamage && !PLAIN_FN.has(f.funcType)) {
      return null;
    }
    if (f.svals[0]?.StarHigher) return null; // 스타가 일정 수 이상일 때만 발동(스타 수를 따지는 효과는 계산하지 않는다)
    if (f.funcType === 'gainStar' && !f.svals.some((sv) => sv.Value > 0)) return null;
    const svs = f.svals.slice(0, levels).map(pickSv);
    const same = svs.every((s) => JSON.stringify(s) === JSON.stringify(svs[0]));
    const o = { t: f.funcType, tg: f.funcTargetType, sv: same ? svs[0] : svs };
    // 오버차지 2~5단계의 수치(1단계와 다를 때만). 보구에만 있다.
    if (f.svals2?.length) {
      const ocs = [f.svals2, f.svals3, f.svals4, f.svals5].map((list) => {
        const l = (list || f.svals).slice(0, levels).map(pickSv);
        return l.every((s) => JSON.stringify(s) === JSON.stringify(l[0])) ? l[0] : l;
      });
      if (ocs.some((x) => JSON.stringify(x) !== JSON.stringify(o.sv))) o.oc = ocs;
    }
    // 대상 조건: 이 특성 중 하나를 가진 대상(tv), 이 특성을 하나도 갖지 않은 대상(ntv, 원본의 negative)
    const posTv = (f.functvals || []).filter((t) => !t.negative), negTv = (f.functvals || []).filter((t) => t.negative);
    // 대상 조건이 '특성을 모두 가진 대상'의 묶음으로 적힌 것(길가메시 1스: [서번트]이면서 [천 속성]인 아군). 묶음 중 하나만 맞으면 된다.
    const groups = (f.overWriteTvalsList || []).filter((g) => g.length);
    if (COUNT_FN.has(f.funcType) && f.traitVals?.length) o.tv = ids(f.traitVals);
    else if (groups.length) o.tva = groups.map(ids);
    // 대상이 아니라 필드의 적이 그 특성을 가질 때 발동하는 효과(마슈 보구: [인류의 위협] 적이 있을 때 보구 위력 UP)
    else if (posTv.length && f.svals[0]?.FuncCheckTargetIndividualityTargetType === 6) o.etv = ids(posTv);
    else if (posTv.length) o.tv = ids(posTv);
    if (negTv.length) o.ntv = ids(negTv);
    if (f.funcquestTvals?.length) o.qtv = ids(f.funcquestTvals);
    if (buffs) o.b = buffs;
    // 선택형 스킬: 여러 효과 중 하나만 고르는 스킬의 선택지 번호
    if (f.svals[0]?.ActSelectIndex !== undefined) o._sel = f.svals[0].ActSelectIndex;
    return o;
  }

  /** 선택형 스킬은 계산에 가장 도움이 되는 선택지 하나만 남긴다(보구 위력 > 공격력 > 카드 성능 > NP 충전 순으로 수치가 큰 쪽) */
  function pickSelection(fns, npCard = 0) {
    const groups = new Map();
    for (const f of fns) if (f._sel !== undefined) groups.set(f._sel, [...(groups.get(f._sel) || []), f]);
    if (!groups.size) return fns;
    const last = (f) => (Array.isArray(f.sv) ? f.sv[f.sv.length - 1] : f.sv).Value || 0;
    const score = (list) => Math.max(0, ...list.map((f) => {
      if (f.t === 'gainNp') return last(f) / 10;
      // 지연 발동 이득(시즈키 소주로 3스: 고른 카드의 성능 UP): 보구의 카드 종류에 걸리는 선택지를 고른다
      const late = (f.b || []).flatMap((b) => b.dl?.fn || []);
      if (late.length) return late.some((g) => (g.b || []).some((b) => b.t === 'upCommandall' && npCard && b.cs?.includes(npCard))) ? 1 : 0;
      const kinds = (f.b || []).map((b) => b.t);
      if (kinds.includes('upNpdamage')) return last(f) * 1.1;
      if (kinds.includes('upAtk') || kinds.includes('upDamage')) return last(f);
      if (kinds.includes('upCommandall')) return last(f) * 0.9;
      return 0;
    }));
    let bestIdx = -1, bestScore = -1;
    for (const [idx, list] of groups) { const sc = score(list); if (sc > bestScore) { bestScore = sc; bestIdx = idx; } }
    return fns.filter((f) => f._sel === undefined || f._sel === bestIdx).map(({ _sel, ...f }) => f);
  }

  /** 스킬 1개를 앱용으로 변환한다. 선쿨타임·사용 조건을 함께 옮긴다. */
  /** 지연 발동으로 자신을 후열로 물리는 효과의 스킬 id */
  const RETREAT_SKILL = new Set([970409]);
  function compactSkill(k, levels, npCard = 0) {
    const sc = k.script || {};
    // 스타 수·낮은 HP를 요구하는 스킬은 조건을 계산할 수 없으므로 쓰지 않는 것으로 본다
    // 쓰면 턴 종료 시 자신이 후열로 물러나는 스킬(수영복 클로에 2스)도 쓰지 않는다: 물러나는 것을 계산하지 않는다
    const retreat = k.functions.some((f) => (f.buffs || []).some((b) => b.type === 'delayFunction') && RETREAT_SKILL.has(f.svals?.[0]?.Value));
    // 쓰면 반드시 다른 모습으로 바뀌는 스킬(프톨레마이오스 3스: 제3단계 → 제1단계, 보구가 단일 Buster로 바뀐다)도 쓰지 않는다:
    // 앱은 변신을 계산하지 않고 한 가지 모습(보구·스킬)으로만 본다. 바꿀지 고를 수 있는 스킬(프렐라티 1스, 플로라 3스)은 바꾸지 않는 쪽으로 둔다.
    const morph = k.functions.some((f) => f.funcType === 'transformServant' && f.funcTargetTeam !== 'enemy' && f.svals?.[0]?.ActSelectIndex === undefined);
    const blocked = sc.STAR_HIGHER !== undefined || sc.HP_PER_LOWER !== undefined || retreat || morph;
    // 스타를 소비하면 추가 효과가 붙는 선택형 스킬(쿠쿨칸): 그 선택지의 효과에 필요한 스타 수(st)를 적어 둔다
    const starSel = new Map();
    (sc.SelectAddInfo?.[0]?.btn || []).forEach((b, i) => { const c = (b.conds || []).find((x) => x.cond === 'STAR_HIGHER'); if (c) starSel.set(i, c.value); });
    const tag = (f) => (f && starSel.has(f._sel) ? { ...f, st: starSel.get(f._sel) } : f);
    const o = { name: k.name, cd: k.coolDown, fn: blocked ? [] : pickSelection(k.functions.map((f, i) => tag(compactFn(f, levels, false, i + 1))).filter(Boolean), npCard) };
    // 세어서 쓴 상태만 해제한다: 그 밖의 해제(약화 해제 등)는 계산과 무관하다
    const counted = new Set(o.fn.filter((f) => f.t === 'gainNpBuffIndividualSum').flatMap((f) => f.tv || []));
    o.fn = resolveFns(k.functions, o.fn.filter((f) => f.t !== 'subState' || f.cl || f.tv.some((t) => counted.has(t))));
    const cost = Math.max(0, ...o.fn.map((f) => f.st || 0));
    if (cost) o.star = cost;
    if (sc.battleStartRemainingTurn) o.init = sc.battleStartRemainingTurn; // 배틀 개시 시 바로 쓸 수 없는 스킬의 선쿨타임
    if (sc.NP_HIGHER) o.needNp = sc.NP_HIGHER;                             // NP가 일정 % 이상이어야 쓸 수 있는 스킬
    // 대상을 턴 종료 후 행동 불능으로 만드는 스킬(오베론의 꿈의 끝): 마무리용으로만 써야 한다
    if (o.fn.some((f) => (f.b || []).some((b) => (b.te || []).some((x) => x.t === 'disable')))) o.fin = true;
    // 쓴 턴이 끝나면 자신이 즉사하는 스킬(하베트롯 3스)도 마찬가지다
    if (o.fn.some((f) => f.tg === 'self' && (f.b || []).some((b) => b.dl?.fx === 'die') && [f.sv].flat().every((v) => (v.Turn ?? 1) <= 1))) o.fin = true;
    return o;
  }

  /** 보구 1개를 앱용으로 변환한다. */
  function compactNp(n) {
    const all = n.functions.map((f, i) => compactFn(f, 5, true, i + 1)).filter(Boolean);
    // 즉사는 그 뒤에 공격이 이어질 때만 남긴다(공격 뒤의 즉사는 NP 회수와 무관하다)
    let fn = resolveFns(n.functions, all.filter((f, i) => f.t !== 'instantDeath' || all.slice(i + 1).some((x) => DAMAGE.has(x.t))));
    // 디메리트만 남은 보구는 효과가 없는 보구로 둔다(쓸 이유가 없다)
    const demerit = (f) => !!f.b && f.b.every((b) => ['stun', 'sealNp', 'sealSkill', 'sealCard', 'delay'].includes(b.t) && b.dl?.fx !== 'fn');
    if (fn.every(demerit)) fn = [];
    const dmgFn = fn.find((f) => DAMAGE.has(f.t));
    const np = {
      name: n.name, card: { 1: 'arts', 2: 'buster', 3: 'quick' }[n.card] || n.card, gain: n.npGain.np[0], dist: n.npDistribution, fn,
      dmg: !!dmgFn, aoe: dmgFn ? dmgFn.tg === 'enemyAll' : false,
    };
    // 보구 사용 후 퇴장: 자신이 죽거나(아라쉬 등), 다른 아군 1기를 제물로 쓴다(진궁)
    // 스타가 일정 수 이상 있어야 쓸 수 있는 보구(미스 크레인: 20개)
    if (n.script?.STAR_HIGHER?.length) np.needStar = Math.max(...n.script.STAR_HIGHER);
    const death = fn.find((f) => f.t === 'forceInstantDeath');
    if (death) np.dies = death.tg === 'self' ? 'self' : 'ally';
    return np;
  }

  return { ids, compactFn, compactSkill, compactNp };
}

/**
 * raw.files: SOURCES의 내부 이름 → 파싱된 JSON, raw.triggerSkills: 스킬 id → 스킬 JSON, now: 기준 시각(초).
 * raw.upcoming: [{ event: upcomingEvents()의 항목, wars: 그 이벤트의 일본 서버 워 JSON 목록 }] (없어도 된다).
 * raw.region: 'KR'(기본) 또는 'JP'. raw.ko: koNames()의 결과(일본 서버 데이터의 이름을 한국어로 바꿀 때만 준다).
 * 반환: { servants, ces, wars, mcs, boards, names, rel }
 */
export function transform(raw, now) {
  const base = makeCompact(raw.triggerSkills);
  const { ids, compactFn } = base;
  const JP = raw.region === 'JP';
  // 서버별 원본 파일 이름
  const F = JP
    ? { svt: 'JP_nice_servant.json', war: 'JP_nice_war.json', basic: 'JP_basic_svt.json', ce: 'JP_nice_equip.json', mc: 'JP_nice_mystic_code.json', board: 'JP_nice_class_board.json' }
    : { svt: 'KR_nice_servant.json', war: 'KR_nice_war.json', basic: 'KR_basic_svt.json', ce: 'ce.json', mc: 'KR_nice_mystic_code.json', board: 'KR_nice_class_board.json' };
  /** 한국어 이름이 있으면 그것을, 없으면 원래 이름을 쓴다 */
  const ko = (kind, id, name) => raw.ko?.[kind]?.[id] ?? name;
  const compactSkill = (k, levels, npCard) => { const o = base.compactSkill(k, levels, npCard); o.name = ko('skill', k.id, o.name); return o; };
  const compactNp = (n) => { const o = base.compactNp(n); o.name = ko('np', n.id, o.name); return o; };

  // ---------- 서번트 ----------

  // 기본 특성 + 나중에 추가된 상시 특성(traitAdd). 이벤트 한정·특정 재림 한정 특성은 뺀다.
  // 예: 어둠의 코얀스카야의 [짐승과의 서번트](2821)는 traitAdd에만 들어 있다.
  const buildSec = now;
  // 영기재림 단계에 따라 특성이 달라지는 서번트가 있다(예: 로우히는 3·4단계에서만 [짐승과의 서번트]).
  // stage가 주어지면 그 단계의 특성 목록을, 없으면 기본 목록을 쓴다.
  function allTraits(s, stage) {
    const byStage = stage === undefined ? null : s.ascensionAdd?.individuality?.ascension?.[stage];
    const out = new Set(ids(byStage?.length ? byStage : s.traits));
    for (const a of s.traitAdd || []) {
      if (a.eventId !== 0 || a.condType !== 'none') continue;
      if (a.limitCount !== -1 && a.limitCount !== stage) continue;
      if (a.startedAt > buildSec || a.endedAt < buildSec) continue;
      for (const t of a.trait) out.add(t.id);
    }
    return [...out].sort((x, y) => x - y);
  }
  // 단계별 특성이 서로 다를 때만 5단계(0~4) 목록을 돌려준다
  function traitsByStage(s) {
    const lists = [0, 1, 2, 3, 4].map((st) => allTraits(s, st));
    return lists.every((l) => l.join() === lists[4].join()) ? undefined : lists;
  }

  const best = (list) => list.reduce((a, b) => (b.priority > a.priority || (b.priority === a.priority && b.id > a.id) ? b : a));

  const rawServants = raw.files[F.svt];
  // 인연 보너스는 그 이벤트의 퀘스트에서만 걸리므로, 워가 딸린 이벤트의 것만 담는다
  const warEvents = new Set([...raw.files[F.war], ...(raw.upcoming || []).flatMap((u) => u.wars || [])].map((w) => w.eventId).filter(Boolean));
  const servants = [];
  for (const s of rawServants) {
    if (!(s.type === 'normal' || s.type === 'heroine') || s.collectionNo <= 0) continue;
    let np = null;
    // 효과가 비어 있는 자리 채움용 보구(미야모토 이오리의 "???")는 후보에서 뺀다
    const tds = s.noblePhantasms.filter((n) => n.functions.length);
    if (s.noblePhantasms.length) np = compactNp(best(tds.length ? tds : s.noblePhantasms));
    // 대미지 보구의 카드 특성(없으면 0)
    const npCard = np?.dmg ? { arts: 4001, buster: 4002, quick: 4003 }[np.card] : 0;
    const skills = [];
    for (const num of [1, 2, 3]) {
      const cands = s.skills.filter((k) => k.num === num);
      if (!cands.length) continue;
      const k = best(cands);
      skills.push(compactSkill(k, 10, npCard));
    }
    // 공격 시 발동 효과 중 이 서번트의 보구로는 발동하지 않는 것(대미지 보구가 없거나 카드 종류가 다르다)은 뺀다
    const trims = (list) => {
      const fits = (b) => b.t !== 'onAtk' || (!!npCard && (!b.cs || b.cs.includes(npCard) || b.cs.includes(4007)));
      const linked = list.some((f) => f.on !== undefined || f.off !== undefined);
      const out = list.map((f) => (f.b?.some((b) => !fits(b)) ? { ...f, b: f.b.filter(fits) } : f));
      return linked ? out : out.filter((f) => !f.b || f.b.length);
    };
    for (const k of skills) k.fn = trims(k.fn);
    if (np) np.fn = trims(np.fn);
    // 최대 HP UP 표식은 이 서번트의 스킬·보구가 그 수를 셀 때만 남긴다
    {
      const lists = [...skills.map((k) => k.fn), ...(np ? [np.fn] : [])];
      const counted = new Set();
      const scan = (f) => {
        for (const v of [f.sv].flat()) for (const t of v?.ParamAddSelfIndividuality || []) counted.add(t);
        if (f.t === 'gainNpBuffIndividualSum') for (const t of f.tv || []) counted.add(t);
        for (const b of f.b || []) for (const g of [...(b.at?.fn || []), ...(b.dl?.fn || [])]) scan(g);
      };
      lists.flat().forEach(scan);
      const keep = (b) => b.t !== 'addMaxhp' || (b.v || []).some((t) => counted.has(t));
      const strip = (list, linked) => list.map((f) => {
        if (!f.b) return f;
        const b = f.b.filter(keep).map((x) => (x.at ? { ...x, at: { ...x.at, fn: strip(x.at.fn, false) } } : x)).filter((x) => !x.at || x.at.fn.length || x.te?.length || x.t === 'npEcho');
        return { ...f, b };
      }).filter((f) => linked || !f.b || f.b.length);
      const run = (list) => strip(list, list.some((f) => f.on !== undefined || f.off !== undefined));
      for (const k of skills) k.fn = run(k.fn);
      if (np) np.fn = run(np.fn);
    }
    const passive = [];
    // 필드에 있는 동안 아군의 버프 부여 성공률을 깎는 패시브(대상 특성 tv, 버프 종류 cs)
    const aura = [];
    for (const p of s.classPassive) {
      for (const f of p.functions) {
        if (/^pt/.test(f.funcTargetType) && f.funcTargetTeam !== 'enemy') {
          for (const b of f.buffs || []) {
            if (b.type !== 'downGrantstate' || !f.svals?.[0]?.Value) continue;
            aura.push({ t: b.type, v: f.svals[0].Value, tv: ids(f.functvals), cs: ids(b.ckSelfIndv), other: /Other/.test(f.funcTargetType) || undefined });
          }
        }
        if (f.funcTargetType !== 'self') continue;
        const c = compactFn(f, 1);
        if (c && c.b) passive.push(...trims([c]));
      }
    }
    // 이벤트 보너스: 기간 한정으로 붙는 패시브 중 자신의 공격 위력 UP과 인연 획득량 UP.
    // 이미 끝난 것, 입수 경로 같은 계정별 조건이 붙은 것(releaseConditions)은 뺀다.
    const evb = [];
    for (const k of s.extraPassive || []) for (const e of k.extraPassive || []) {
      if (e.endedAt < buildSec || e.releaseConditions?.length || e.condLv || e.condLimitCount) continue;
      for (const f of k.functions) {
        // 상시 패시브(이벤트 번호 없음)는 퀘스트 특성 조건이 붙은 인연 UP만 담는다.
        // 예: 마슈의 "별을 보는 자의 여정" — 제2부 메인 퀘스트(특성 94000081)에서 내 파티 전원 인연 +20%.
        // 스토리 진행으로 열리는 조건(condQuestId)은 채운 것으로 본다. 인연 15의 전원 +25%는 조건이 없어 여기 들지 않는다(따로 계산한다).
        if (!e.eventId) {
          const v = f.svals?.[0];
          if (f.funcType === 'servantFriendshipUp' && v?.RateCount > 0 && !v.Individuality && !v.EventId && f.funcquestTvals?.length && !e.condFriendshipRank && e.startedAt <= buildSec) {
            evb.push({ s: e.startedAt, e: e.endedAt, b: v.RateCount, q: ids(f.funcquestTvals), p: 1, ...(v.Target === 1 ? {} : { all: 1 }) });
          }
          continue;
        }
        const sv = f.svals?.[0];
        if (!sv) continue;
        const base = { s: e.startedAt, e: e.endedAt, ...(e.condFriendshipRank ? { rk: e.condFriendshipRank } : {}), ...(f.functvals?.length ? { tr: ids(f.functvals) } : {}) };
        const b = f.buffs?.[0];
        if (f.funcType === 'addStateShort' && f.funcTargetType === 'self' && b?.type === 'upDamage' && !b.ckSelfIndv?.length && !b.ckOpIndv?.length && sv.Value > 0) {
          evb.push({ ...base, d: sv.Value, ...(f.funcquestTvals?.length ? { q: ids(f.funcquestTvals) } : {}) });
        } else if (f.funcType === 'servantFriendshipUp' && sv.RateCount > 0 && !sv.Individuality && warEvents.has(sv.EventId || e.eventId)) {
          evb.push({ ...base, b: sv.RateCount, ev: sv.EventId || e.eventId, ...(sv.Target === 1 ? {} : { all: 1 }) });
        }
      }
    }
    const g = s.atkGrowth;
    servants.push({
      id: s.id, no: s.collectionNo, name: ko('svt', s.id, s.name), cls: s.className, rarity: s.rarity, cost: s.cost,
      attr: s.attribute, traits: allTraits(s, 4), asc: traitsByStage(s),
      atk: { 1: g[0], max: g[s.lvMax - 1], 100: g[99], 120: g[119] },
      // 레벨별 ATK(1~120). 레벨만 아는 데이터(Chaldea 백업)에서 정확한 ATK를 구하는 데 쓴다.
      growth: g.slice(0, 120),
      skills, np, passive, ...(aura.length ? { aura } : {}), ...(evb.length ? { evb } : {}),
      face: s.extraAssets?.faces?.ascension?.['1'] || '',
    });
  }
  servants.sort((a, b) => a.no - b.no);

  // ---------- 인연 예장 ----------
  const SUPPORT_PCT = { 910: [30, 150] }; // 칼데아 티타임: 서포트 편성 시 수치(일반, 최대해방)
  const ces = [];
  for (const c of raw.files[F.ce]) {
    const rows = [];
    for (const sk of c.skills) {
      for (const f of sk.functions) {
        if (f.funcType !== 'servantFriendshipUp') continue;
        const sv = f.svals[0];
        rows.push({ mlb: sk.condLimitCount >= 4, sv, f });
      }
    }
    if (!rows.length) continue;
    if (rows.some((r) => r.sv.EventId)) continue; // 이벤트 기간 한정 예장 제외
    const base = rows.find((r) => !r.mlb) || rows[0];
    const mlb = rows.find((r) => r.mlb) || base;
    const cond = [...ids(base.f.functvals).map((i) => [i]), ...(base.f.overWriteTvalsList || []).map(ids)];
    const flat = base.sv.AddCount !== undefined;
    ces.push({
      id: c.id, no: c.collectionNo, name: ko('ce', c.id, c.name), rarity: c.rarity, cost: c.cost,
      kind: flat ? 'flat' : 'pct',
      val: [flat ? base.sv.AddCount : base.sv.RateCount, flat ? mlb.sv.AddCount : mlb.sv.RateCount],
      cond,
      sup: SUPPORT_PCT[c.collectionNo] || null,
      atk: c.atkMax || 0,
      face: c.extraAssets?.faces?.equip?.[c.id] || '',
    });
  }

  // ---------- 퀘스트 색인 ----------
  const wars = [];
  const DAILY_WAR = 1002; // 칼데아 게이트의 요일 퀘스트(종화 수집, 수련장, 보물창고)
  const nowSec = now;
  // 강화 퀘스트(워 1001 전부)와 막간의 이야기(type friendship: 워 1003과 각 장의 지점에 흩어져 있다)는 따로 모아 워 하나씩으로 만든다.
  // 둘 다 해당 서번트를 편성해야 하므로 그 서번트(개방 조건의 svtGet)의 도감 번호를 함께 담는다.
  const RANKUP_WAR = 1001, INTERLUDE_WAR = 1003;
  const svtOf = new Map(rawServants.map((s) => [s.id, s]));
  const relateOf = new Map();
  for (const s of rawServants) for (const id of s.relateQuestIds || []) relateOf.set(id, s);
  const rankups = [], interludes = [];
  const svtQuest = (q, type) => {
    if (!q.phases.length) return;
    // 서번트: 개방 조건(svtGet, 없으면 svtLimit) → 서번트 쪽의 관련 퀘스트 목록 → 막간의 이야기 id 규칙(91 + 서번트 id 앞자리 + 순번)
    const cond = (t) => svtOf.get(q.releaseConditions?.find((r) => r.type === t)?.targetId);
    const owner = cond('svtGet') ?? cond('svtLimit') ?? relateOf.get(q.id)
      ?? (String(q.id).startsWith('91') ? svtOf.get(Number(String(q.id).slice(2, -2)) * 100) : undefined);
    const name = ko('quest', q.id, q.name.trim());
    const ownerName = owner && ko('svt', owner.id, owner.name);
    const o = {
      id: q.id, type, name: owner && !name.includes(ownerName) ? `${ownerName} · ${name}` : name, spot: '', chapter: 0, sub: 0, subStr: '',
      phases: q.phases, noBattle: q.phasesNoBattle || [], ap: q.consume, lv: q.recommendLv || '',
    };
    if (owner?.collectionNo > 0) o.svt = owner.collectionNo;
    (type === 'rankup' ? rankups : interludes).push(o);
  };
  // 메인 인터루드의 퀘스트 하나. 스토리·1회성 퀘스트는 메인 퀘스트로, 반복 퀘스트는 프리 퀘스트로 넣는다.
  // 전투가 없는 퀘스트(오오쿠의 빈 방 수백 개 등)와 설정용 더미(AP 999)는 뺀다.
  // 장·절 번호가 데이터에 없어서 이름 머리의 "제n절/막"을 절 번호로 쓴다.
  const miQuest = (q, sp) => {
    const noBattle = q.phasesNoBattle || [];
    if (!(q.closedAt > nowSec) || q.consume >= 999 || !q.phases.some((p) => !noBattle.includes(p))) return null;
    const repeat = q.afterClear === 'repeatLast';
    const full = ko('quest', q.id, q.name.trim());
    const m = repeat ? null : full.match(/^((?:제|第)\s*(\d+)\s*[절막節幕])[\s・·]*(.*)$/);
    return {
      id: q.id, type: repeat ? 'free' : 'main', name: m ? m[3] : full, spot: ko('spot', sp.id, sp.name), chapter: 0,
      sub: m ? Number(m[2]) : 0, subStr: m ? m[1].replace(/\s+/g, '') : '', phases: q.phases,
      noBattle, ap: q.consume, lv: q.recommendLv || '', open: [q.openedAt, q.closedAt],
    };
  };
  for (const w of raw.files[F.war]) {
    for (const sp of w.spots) for (const q of sp.quests) {
      if (w.id === RANKUP_WAR) svtQuest(q, 'rankup');
      else if (q.type === 'friendship') svtQuest(q, 'interlude');
    }
    const isMI = w.parentWarId === MAIN_INTERLUDE_WAR;
    // 이벤트 워(8000번대 이상): 반복해서 돌 수 있는 퀘스트만 넣는다
    const isEvent = w.id >= 8000 && !isMI;
    if (w.id >= 1000 && w.id !== DAILY_WAR && !isEvent && !isMI) continue;
    const quests = [];
    for (const sp of w.spots) {
      for (const q of sp.quests) {
        if (isMI) { const o = miQuest(q, sp); if (o) quests.push(o); continue; }
        // 요일·이벤트 퀘스트는 아직 닫히지 않은 것만 넣고 프리 퀘스트로 취급한다. 열리는 기간을 함께 담아 앱에서 지금 열린 것만 보여 준다.
        const timed = (w.id === DAILY_WAR || (isEvent && q.afterClear === 'repeatLast')) && q.closedAt > nowSec && q.phases.length > 0;
        if (isEvent && !timed) continue;
        if (q.type !== 'main' && q.type !== 'free' && !timed) continue;
        const o = {
          id: q.id, type: timed ? 'free' : q.type, name: ko('quest', q.id, q.name.trim()), spot: ko('spot', sp.id, sp.name), chapter: q.chapterId || 0,
          sub: q.chapterSubId || 0, subStr: ko('sub', q.id, (q.chapterSubStr || '').trim()), phases: q.phases,
          noBattle: q.phasesNoBattle || [], ap: q.consume, lv: q.recommendLv || '',
        };
        if (timed) o.open = [q.openedAt, q.closedAt];
        quests.push(o);
      }
    }
    if (!quests.length) continue;
    quests.sort((a, b) => a.id - b.id);
    const [wName, wLong] = ko('war', w.id, [w.name, isMI ? mainInterludeTitle(w) : w.longName]);
    const longName = w.id === DAILY_WAR ? '칼데아 게이트 요일 퀘스트' : isMI ? `메인 인터루드 ${wLong}` : isEvent ? `이벤트 ${(wLong || wName).replace(/\n/g, ' ')}` : wLong.replace(/\n/g, ' ');
    wars.push({ id: w.id, name: wName, longName, quests, ...(w.eventId ? { ev: w.eventId } : {}) });
  }
  // 한국 서버에 아직 열리지 않은 다음 이벤트: 후보 중 반복해서 돌 수 있는 퀘스트가 있는 첫 이벤트 하나만 넣는다.
  // 한국어 데이터가 없으므로 이름은 일본어 그대로다. 기간은 담지 않는다(한국에 열리면 한국 데이터의 것으로 바뀐다).
  for (const u of raw.upcoming || []) {
    const quests = [];
    for (const w of u.wars || []) for (const sp of w.spots || []) for (const q of sp.quests) {
      if (q.afterClear !== 'repeatLast' || !q.phases.length) continue;
      quests.push({
        id: q.id, type: 'free', name: q.name.trim(), spot: sp.name, chapter: 0, sub: 0, subStr: '', phases: q.phases,
        noBattle: q.phasesNoBattle || [], ap: q.consume, lv: q.recommendLv || '',
      });
    }
    if (!quests.length || !u.wars?.length || wars.some((w) => w.id === u.wars[0].id)) continue;
    quests.sort((a, b) => a.id - b.id);
    wars.push({ id: u.wars[0].id, name: u.event.name, longName: `오픈 전 이벤트 ${u.event.name}`, quests, soon: u.event.est, ...(u.wars[0].eventId ? { ev: u.wars[0].eventId } : {}) });
    break;
  }
  for (const [id, name, quests] of [[RANKUP_WAR, '강화 퀘스트', rankups], [INTERLUDE_WAR, '막간의 이야기', interludes]]) {
    if (!quests.length) continue;
    quests.sort((a, b) => a.id - b.id);
    wars.push({ id, name, longName: name, quests });
  }

  // ---------- 마술예장 ----------
  // 보구 대미지나 NP에 영향을 주는 스킬이 하나라도 있는 예장만 남긴다
  const mcs = [];
  for (const m of raw.files[F.mc]) {
    const skills = m.skills.map((k) => compactSkill(k, 10));
    // 최대 HP UP 표식은 서번트 자신의 스킬·보구로 건 것만 센다(불리한 쪽): 마술예장의 것은 뺀다
    for (const k of skills) k.fn = k.fn.map((f) => (f.b?.some((b) => b.t === 'addMaxhp') ? { ...f, b: f.b.filter((b) => b.t !== 'addMaxhp') } : f)).filter((f) => !f.b || f.b.length || f.on !== undefined || f.off !== undefined);
    if (skills.some((k) => k.fn.length)) mcs.push({ id: m.id, name: ko('mc', m.id, m.name), skills, face: m.extraAssets?.item?.male || '' });
  }

  // ---------- 이름, 상성 ----------
  const names = {};
  for (const s of raw.files[F.basic]) names[s.id] = ko('svt', s.id, s.name);

  const rel = {
    classRelation: raw.files['JP_NiceClassRelation.json'],
    classAttack: raw.files['JP_NiceClassAttackRate.json'],
    attribute: raw.files['JP_NiceAttributeRelation.json'],
  };

  // ---------- 클래스 스코어 ----------
  // 보구 대미지에 닿는 칸만 남긴다: 카드 위력 UP(버스터 b·아츠 a·퀵 q), 보구 위력 UP(np). 값은 천분율.
  const CARD_KIND = { 4001: 'a', 4002: 'b', 4003: 'q' };
  const boards = [];
  for (const bd of raw.files[F.board] || []) {
    const sq = {};
    for (const q of bd.squares) {
      const f = q.targetSkill?.functions?.[0], bf = f?.buffs?.[0];
      if (q.skillType !== 'passive' || !bf) continue;
      const val = f.svals?.[0]?.Value ?? 0;
      const kind = bf.type === 'upNpdamage' ? 'np' : bf.type === 'upCommandatk' ? CARD_KIND[bf.ckSelfIndv?.[0]?.id] : undefined;
      if (kind && val) sq[q.id] = [kind, val];
    }
    boards.push({ id: bd.id, name: ko('board', bd.id, bd.name), cls: bd.classes.map((c) => c.className), sq });
  }

  return { servants, ces, wars, mcs, boards, names, rel };
}
