// schema.mjs: the JSON contracts of a run and the rules between them that need only JSON.
//   validate(kind, value)          problems of one document, as '<path>: <reason>' lines
//   loadRun(runDir)                every contract file of a run folder
//   checkRun(runDir, { complete }) both levels for a run folder; complete also asks for what a finished run must have:
//                                  its files, both answers, every phase but the last, a comparison of each approved
//                                  item, and true counts
// Rules that need HTML, images or a browser belong to the modules that read those. So does this part of the comparison:
// whether every measured difference is recorded, whether the element of a derived one lies in or next to its cause, and
// whether the element of an unstable one lies in a recorded area. Here that screen state only needs to have an area.
// Unknown keys are refused, so a misspelt field cannot pass as a missing optional one.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PHASES, PfError, assertInputUnchanged, hashJson, parseJson, readJson, readRun, resolveRun, sha256, writeJson, filledIn } from './run-state.mjs';

// ---------- names shared with the measuring and comparing modules ----------

/** Drawn properties compared between two pages (computed style names). */
export const DRAW_PROPS = ['color', 'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing', 'textDecoration',
  'backgroundColor', 'backgroundImage', 'borderColor', 'borderWidth', 'borderStyle', 'borderRadius', 'padding',
  'boxShadow', 'outline', 'outlineOffset', 'opacity', 'filter', 'transform', 'fill', 'stroke'];
/** Layout properties. A move caused by one of these is a cause of its own, never a derived shift. */
export const LAYOUT_PROPS = ['margin', 'gap', 'display', 'position', 'inset', 'flex', 'order', 'justifyContent', 'alignItems', 'alignSelf', 'textAlign'];
export const STYLE_PROPS = [...DRAW_PROPS, ...LAYOUT_PROPS];
/** Differences measured without a style. `order` is the order among siblings and also the CSS property of that name. */
export const MEASURED_PROPS = ['exists', 'text', 'graphic', 'x', 'y', 'w', 'h', 'order', 'pixels'];
const UNVALUED_PROPS = ['x', 'y', 'w', 'h', 'order', 'graphic', 'pixels']; // from and to may be null
const PSEUDO_PROPS = ['content', 'w', 'h', ...STYLE_PROPS].flatMap((p) => [`::before.${p}`, `::after.${p}`]);

export const APPROVAL_REASONS = ['combo', 'no-preview-option', 'user-instruction', 'conflict', 'document'];
export const QUALITY_REASONS = ['state-work', 'width', 'accessibility', 'repair'];
/** The item name of a change to the whole document. */
export const DOC_ITEM = 'DOC';

/** Map.groupBy, which Node 20 lacks: the groups in the order of their first element. */
export function groupBy(list, key) {
  const groups = new Map();
  for (const x of list) {
    const k = key(x);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  return groups;
}

// ---------- types: (value, path, problems) => void ----------

const type = (ok, what) => (v, at, out) => { if (!ok(v)) out.push(`${at}: ${what}`); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = type((v) => typeof v === 'string', '문자열이어야 함');
const text = type((v) => typeof v === 'string' && v.trim() !== '', '빈 값이 아닌 문자열이어야 함');
const num = type(Number.isFinite, '숫자여야 함');
const count = type((v) => Number.isInteger(v) && v >= 0, '0 이상의 정수여야 함');
const size = type((v) => Number.isFinite(v) && v >= 0, '0 이상의 숫자여야 함');
const share = type((v) => Number.isFinite(v) && v >= 0 && v <= 1, '0~1 사이의 숫자여야 함');
const bool = type((v) => typeof v === 'boolean', 'true 또는 false 여야 함');
const sha = type((v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v), 'sha256 값이어야 함');
const revision = type((v) => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v), '40자리 판 SHA 여야 함');
const time = type((v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && !Number.isNaN(Date.parse(v)), 'ISO 시각이어야 함');
const matching = (re, what) => type((v) => typeof v === 'string' && re.test(v), what);
const oneOf = (...values) => type((v) => values.includes(v), `${values.map((v) => JSON.stringify(v)).join(', ')} 가운데 하나여야 함`);
const either = (a, also) => (v, at, out) => { if (v !== also) a(v, at, out); };
const nullable = (t) => either(t, null);
const orEmpty = (t) => either(t, '');
/** May be missing or null. */
const opt = (t) => Object.assign((v, at, out) => { if (v !== undefined && v !== null) t(v, at, out); }, { optional: true });
const arr = (t, min = 0) => (v, at, out) => {
  if (!Array.isArray(v)) { out.push(`${at}: 배열이어야 함`); return; }
  if (v.length < min) out.push(`${at}: ${min}개 이상이어야 함`);
  v.forEach((x, i) => t(x, `${at}[${i}]`, out));
};
const map = (t) => (v, at, out) => {
  if (!isObj(v)) out.push(`${at}: 객체여야 함`);
  else for (const [k, x] of Object.entries(v)) t(x, `${at}.${k}`, out);
};
/** An object with exactly these keys. `rule(value, at, problem)` runs only when every field is well formed. */
const obj = (fields, rule) => (v, at, out) => {
  if (!isObj(v)) { out.push(`${at}: 객체여야 함`); return; }
  const before = out.length;
  for (const [k, t] of Object.entries(fields)) {
    if (Object.hasOwn(v, k)) t(v[k], `${at}.${k}`, out);
    else if (!t.optional) out.push(`${at}.${k}: 값이 없음`);
  }
  for (const k of Object.keys(v)) if (!Object.hasOwn(fields, k)) out.push(`${at}.${k}: 계약에 없는 항목`);
  if (rule && out.length === before) rule(v, (msg, sub = '') => out.push(`${at}${sub}: ${msg}`));
};
const doc = (fields, rule) => obj({ schemaVersion: oneOf(1), ...fields }, rule);

const repeated = (list) => [...new Set(list.filter((x, i) => list.indexOf(x) !== i))];
const uniqueBy = (list, key, problem, what) => { for (const d of repeated(list.map(key))) problem(`${what} 중복: ${d}`); };
const sameSet = (a, b) => a.length === b.length && new Set([...a, ...b]).size === new Set(a).size;

// ---------- shared pieces ----------

const screenId = matching(/^S\d{2,}$/, 'S01 형식의 화면 번호여야 함');
const itemId = matching(/^S\d{2,}-\d+$/, 'S01-1 형식의 항목 번호여야 함');
const itemOrDoc = either(itemId, DOC_ITEM);
const personaId = matching(/^P\d{2,}$/, 'P01 형식이어야 함');
const previewId = matching(/^V\d{3,}$/, 'V001 형식이어야 함');
const stateRef = matching(/^S\d{2,}:\S+$/, 'S01:a 형식이어야 함');
const rect = obj({ x: num, y: num, w: size, h: size });
const ready = opt(obj({ selector: str }));
const place = { screen: screenId, state: text, probe: opt(text) };
/** A plain relative path below one of these folders: no '..', '.', empty part, drive or backslash. */
const under = (...dirs) => matching(new RegExp(`^(${dirs.join('|')})(/(?!\\.{1,2}(/|$))[^/\\\\:]+)+$`), `${dirs.join(', ')} 안의 상대 경로여야 함`);

const NEEDS_SELECTOR = ['click', 'tap', 'fill', 'hover'], NEEDS_VALUE = ['goto', 'fill', 'press'];
const steps = arr(obj({ do: oneOf('goto', 'click', 'tap', 'fill', 'press', 'hover', 'scroll', 'wait'), selector: opt(str), value: opt(str) }, (s, problem) => {
  if (NEEDS_SELECTOR.includes(s.do) && !s.selector) problem(`${s.do} 에는 선택자가 필요함`);
  if (NEEDS_VALUE.includes(s.do) && typeof s.value !== 'string') problem(`${s.do} 에는 값이 필요함`);
}));
const from = obj({ screen: screenId, state: text });
const expect = obj({ selector: text, check: oneOf('text', 'exists', 'absent'), value: opt(str) }, (e, problem) => {
  if (e.check === 'text' && typeof e.value !== 'string') problem('text 확인에는 값이 필요함');
});
const probe = { id: text, from, steps, ready, expect: arr(expect, 1), why: text };
const edit = obj({ op: oneOf('replace', 'insert-before', 'insert-after'), find: matching(/[^]/, '찾을 글이 비어 있음'), text: str,
  layer: oneOf('css', 'html', 'template', 'logic', 'text'), copyIds: arr(text) }, (e, problem) => {
  if (e.op === 'replace' ? e.find === e.text : e.text === '') problem('바뀌는 내용이 없는 편집');
});
const stateSteps = arr(obj({ screen: screenId, state: text, steps, ready }));
const itemOption = obj({ item: itemId, option: text });
const intBox = { n: type((v) => Number.isInteger(v) && v > 0, '1 이상의 정수여야 함'), item: itemId, selector: text, x: size, y: size, w: size, h: size };

const conflicts = arr(obj({ items: arr(itemOrDoc, 1), kind: oneOf('overlap', 'interaction', 'side-effect', 'replay'),
  foundIn: obj({ set: oneOf('recommended', 'alternative', 'approved'), ...place }), evidence: text,
  verdict: oneOf('intended', 'conflict'), why: text,
  resolution: opt(oneOf('', 'merged-decision', 'combo-change', 'held', 'supplement', 'remaining')) }, (c, problem) => {
  if (c.verdict === 'conflict' && !c.resolution) problem('충돌의 처리가 없음');
}));
const combination = obj({ items: arr(itemOption), setSha256: sha, statesChecked: count,
  statesSkipped: arr(obj({ screen: screenId, state: text })), probesChecked: count,
  probesSkipped: arr(obj({ id: text, reason: text })), rounds: count,
  combinedOmitted: arr(obj({ screen: screenId, state: text, reason: oneOf('limit', 'not-replayed') })) });

const withoutComments = (s) => s.replace(/\/\*[^]*?\*\//g, ' ');
/**
 * Layout properties whose declarations an edit adds, removes or changes. Reads CSS text, <style>, style attributes and
 * the ways a script sets a style. A name before a selector's pseudo class (`.flex:hover {`) is not a declaration.
 */
export function layoutProps(e) {
  const names = { margin: /^margin/, gap: /gap$/, display: /^display$/, position: /^position$/, inset: /^(inset|top|right|bottom|left)/, flex: /^flex/, order: /^order$/,
    justifyContent: /^(justify|place)-?content$/, alignItems: /^(align|place)-?items$/, alignSelf: /^(align|place)-?self$/, textAlign: /^text-?align$/ };
  const declared = (raw) => {
    const s = withoutComments(raw), all = (re, n) => [...s.matchAll(re)].map((m) => m[n] ?? m[n + 1] ?? '');
    const css = e.layer === 'css' ? [s] : [...all(/<style[^>]*>([^]*?)(?:<\/style|$)/gi, 1), ...all(/\bstyle\s*=\s*(?:\\?(["'])([^]*?)\1|([^\s"'`<>{]+))/gi, 2),
      ...all(/(?:\bcssText\s*\+?=|\bsetAttribute\(\s*["']style["']\s*,)\s*(["'`])([^]*?)\1/g, 2),
      ...all(/(?:\bstyle\s*=\s*\{|\.style\s*,)\s*\{([^{}]*)\}/g, 1).map((v) => v.replace(/,/g, ';'))]; // JSX style and Object.assign
    return [...css.flatMap((c) => [...c.matchAll(/(?<![\w.#-])([a-z][a-z-]*)\s*:\s*((?:\$\{[^}]*\}|[^;{}])*)(?=[;}]|$)/gi)].map((m) => [m[1], m[2]])),
      ...[...s.matchAll(/\.style\.([A-Za-z]+)\s*=(?!=)\s*([^;\n]*)/g)].map((m) => [m[1], m[2]]),
      ...[...s.matchAll(/\.setProperty\(\s*(["'`])([\w-]+)\1\s*,\s*([^;\n]*)/g)].map((m) => [m[2], m[3]])].map(([name, value]) => `${name.toLowerCase()}:${value.trim()}`);
  };
  const old = e.op === 'replace' ? declared(e.find) : [], now = declared(e.text);
  const changed = [...now.filter((d) => !old.includes(d)), ...old.filter((d) => !now.includes(d))].map((d) => d.split(':')[0]);
  return LAYOUT_PROPS.filter((p) => changed.some((c) => names[p].test(c)));
}

// ---------- 7.1 settings and run ----------

/** Where the people came from: the network, or a bundle with its hash. `sourceRows` is what can be read there. */
const origin = obj({ kind: oneOf('network', 'import', 'attached'), bundleSha256: nullable(sha), sourceRows: count, totalRows: count }, (o, problem) => {
  if ((o.kind === 'network') !== (o.bundleSha256 === null)) problem('묶음의 해시는 묶음일 때만, 이때는 반드시 적음', '.bundleSha256');
  if (o.sourceRows > o.totalRows) problem('원천의 행이 전체 행보다 많음');
});
const edition = obj({ dataset: text, sha: revision, origin, verifiedAt: time, license: text, split: text, columns: map(text), codec: text });
// A bundle for one run only is in runEditions. A run folder with nothing else has no default country.
const source = doc({ defaultCountry: opt(text), editions: map(edition), runEditions: opt(map(edition)) }, (d, problem) => {
  if (Object.keys(d.editions).length && !Object.hasOwn(d.editions, d.defaultCountry ?? '')) problem(`editions 에 없는 국가판: ${d.defaultCountry}`, '.defaultCountry');
});

const phase = obj({ status: oneOf('pending', 'running', 'done', 'failed', 'skipped'), inputs: map(sha), outputs: map(sha), rewrites: opt(arr(text)),
  startedAt: str, elapsedMs: opt(size), totalElapsedMs: opt(size), note: opt(str), metrics: opt(map(type((v) => Number.isFinite(v) || typeof v === 'boolean' || /^[0-9a-f]{64}$/.test(v), '숫자, 참거짓, 해시만 넣을 수 있음'))) }, (p, problem) => {
  if (p.status === 'done' && !(p.startedAt && Number.isFinite(p.elapsedMs) && Number.isFinite(p.totalElapsedMs))) problem('완료한 단계에 시작 시각이나 경과 시간이 없음');
  if (p.totalElapsedMs < p.elapsedMs) problem('누적 시간이 이번 실행의 시간보다 짧음');
  if (p.status === 'failed' && !p.note?.trim()) problem('실패한 단계에 사유가 없음');
});
// How many previews there were when checkpoint 2 was shown, and how many of them nobody had looked at.
const look = obj({ pictures: count, unseen: count }, (v, problem) => { if (v.unseen > v.pictures) problem('보지 않은 그림이 모든 그림보다 많음'); });
const LIMIT_KEYS = ['single', 'combined', 'alternative', 'total', 'comboStates', 'comboProbes', 'singleProbes', 'probesPerItem', 'rewrite', 'minutes', 'comboMinutes', 'finalMinutes', 'missingMin'];
const run = doc({ runId: text, title: text, kind: oneOf('ui'), input: obj({ path: text, sha256: sha, bytes: count }),
  base: nullable(obj({ sha256: sha, byteIdentical: bool, transforms: arr(obj({ kind: text, ref: str, sha256: sha })) }, (b, problem) => {
    if (b.byteIdentical === b.transforms.length > 0) problem('byteIdentical 과 transforms 가 맞지 않음');
  })),
  locale: obj({ mock: text, report: text }), imageFormat: opt(oneOf('webp', 'png')),
  viewports: arr(obj({ id: text, w: size, h: size, dpr: oneOf(2), mobile: bool, touch: bool }), 1),
  clock: obj({ startAt: time, timezone: text }), randomSeed: text,
  request: obj({ country: nullable(text), audience: nullable(text), panel: nullable(count), observations: arr(obj({ id: text, text, source: str })) }),
  previewLimits: obj({ ...Object.fromEntries(LIMIT_KEYS.map((k) => [k, count])), missingShare: share }),
  checkpoints: arr(obj({ n: oneOf(1, 2), openedAt: time, closedAt: orEmpty(time), inputFollowUps: oneOf(0, 1), sentBack: opt(bool), presentedSha256: opt(sha), shownAt: opt(time), look: opt(look) }, (c, problem) => {
    if (c.closedAt && Date.parse(c.closedAt) < Date.parse(c.openedAt)) problem('답을 받은 시각이 연 시각보다 빠름');
  })),
  phases: map(phase) }, (d, problem) => {
  if (d.checkpoints.some((c, i) => c.n !== i + 1)) problem('확인 1과 2가 순서대로 한 번씩이어야 함', '.checkpoints');
  if (d.checkpoints.length === 2 && !d.checkpoints[0].closedAt) problem('확인 1의 답 없이 확인 2가 열림', '.checkpoints');
  uniqueBy(d.viewports, (v) => v.id, problem, '뷰포트 번호');
  const names = Object.keys(d.phases), odd = [...PHASES.filter((p) => !names.includes(p)), ...names.filter((p) => !PHASES.includes(p))];
  if (odd.length) problem(`단계 이름이 정해진 목록과 다름: ${odd.join(', ')}`, '.phases');
});

const preflight = doc({ headCount: count, routing: oneOf('hash', 'history-hash', 'history-path', 'none', 'multipage'),
  editability: oneOf('source', 'bundled', 'opaque'), editabilityEvidence: obj({ samples: count, traced: count, markerSurvivedRerender: nullable(bool) }),
  scriptKinds: arr(oneOf('js', 'module', 'jsx')),
  external: arr(obj({ kind: oneOf('css', 'js', 'module', 'img', 'font', 'fetch'), ref: text, result: oneOf('inlined', 'missing', 'blocked') })),
  storage: arr(text), titleWrites: count, usesClock: bool, usesRandom: bool, frameBusting: bool, csp: nullable(str),
  srcdocParity: obj({ start: nullable(bool), mismatchedStates: arr(text) }), limits: arr(obj({ code: text, message: text })),
  verdict: oneOf('supported', 'limited', 'unsupported') }, (d, problem) => {
  const blocked = d.routing === 'multipage' || d.editability !== 'source' || d.frameBusting || d.srcdocParity.start === false;
  if (blocked && d.verdict !== 'unsupported') problem('지원하지 않는 구조인데 unsupported 가 아님', '.verdict');
  if (d.verdict !== 'supported' && !d.limits.length) problem('제한이나 미지원의 이유가 없음', '.limits');
});

// ---------- 7.2 panel and opinions ----------

const shortage = arr(obj({ band: text, sex: text, want: count, got: count, pool: count, scannedRows: count, sourceRows: count, totalRows: count }, (s, problem) => {
  if (s.got >= s.want) problem('부족하지 않은 칸');
  if (s.scannedRows > s.sourceRows || s.sourceRows > s.totalRows) problem('읽은 행이 원천이나 전체 행보다 많음');
}));
const tier = type((v) => Number.isInteger(v) && v > 0, '1 이상의 정수여야 함');
const ASSUMPTIONS = ['career', 'digital_literacy', 'device', 'task_condition', 'disability', 'trade_context'];
const panelRule = obj({ country: text, split: text, audience: text, workforce: bool, occupations: arr(obj({ value: text, tier })), excludedOccupations: arr(text),
    bands: arr(type((b) => Array.isArray(b) && b.length === 2 && b.every(Number.isInteger) && b[0] <= b[1], '[시작 나이, 끝 나이] 여야 함'), 1),
    size: type((v) => Number.isInteger(v) && v >= 25 && v <= 50, '25~50 사이의 정수여야 함'), quota: text, shortageFallback: text, assumptionFields: arr(oneOf(...ASSUMPTIONS)) });
const candidates = doc({ candidates: arr(obj({ id: text, recommended: bool, rule: panelRule,
  seed: text, sha: revision, origin, uuidListSha256: sha, shortage,
  members: arr(obj({ uuid: text, globalRow: count, age: count, sex: text, occupation: text, region: str, tier }), 1) }, (c, problem) => {
  uniqueBy(c.members, (m) => m.uuid, problem, 'uuid');
  if (c.members.length > c.rule.size) problem('명단이 규칙의 인원보다 많음', '.members');
  if (c.members.length < c.rule.size && !c.shortage.length) problem('인원이 모자란데 부족한 칸의 기록이 없음', '.shortage');
}), 1) }, (d, problem) => {
  uniqueBy(d.candidates, (c) => c.id, problem, '후보 번호');
  if (d.candidates.filter((c) => c.recommended).length !== 1) problem('권고안이 하나여야 함', '.candidates');
});

const panel = doc({ source: obj({ dataset: text, revision, url: text, license: text, licenseUrl: text, attribution: text, notices: arr(text), caveats: arr(text), changes: text,
    split: text, seed: text, files: arr(text, 1), origin }),
  ruleSha256: sha, excludedGroups: arr(text), shortage,
  personas: arr(obj({ id: personaId, uuid: text, file: text, row: count, globalRow: count, tier,
    facts: obj({ age: count, sex: text, occupation: text, education: str, region: str }), summary: text, rawRef: matching(/^private\/[^/\\]+\.json$/, 'private/ 안의 파일이어야 함'),
    nameCheck: oneOf('replaced', 'none-confirmed'),
    assumptions: arr(obj({ field: oneOf(...ASSUMPTIONS), value: text, reason: text, label: oneOf('가정') })) }), 1) });

const assignments = doc({ rows: arr(obj({ personaId, screen: screenId, task: text }), 1), uncoveredScreens: arr(obj({ screen: screenId, reason: text })) });

const OPINION_MAX = 55;
const observation = obj({ id: matching(/^U\d{2,}$/, 'U01 형식이어야 함'), text, source: str });
const opinions = doc({ frozenSha256: orEmpty(sha),
  opinions: arr(obj({ id: matching(/^O\d{2,}$/, 'O01 형식이어야 함'), personaId, synthetic: oneOf(true), stance: oneOf('issue', 'no-issue'),
    screen: screenId, state: text, selector: str, objectLabel: str, shotRef: stateRef,
    text: type((v) => typeof v === 'string' && v.trim() !== '' && [...v].length <= OPINION_MAX, `1~${OPINION_MAX}자여야 함`),
    evidence: obj({ kind: oneOf('text', 'element', 'measurement'), value: str }),
    verdict: opt(oneOf('', 'confirmed', 'screen-wide', 'route-mismatch', 'not-found')), verdictReason: opt(str), attempt: oneOf(1, 2) }, (o, problem) => {
    if (o.stance === 'issue' && !o.evidence.value.trim()) problem('지적의 근거가 없음', '.evidence');
    if (['route-mismatch', 'not-found'].includes(o.verdict) && !o.verdictReason?.trim()) problem('판정의 이유가 없음', '.verdictReason');
  })),
  discarded: arr(obj({ id: text, text, reason: text })), userObservations: arr(observation) }, (d, problem) => {
  uniqueBy(d.opinions, (o) => o.id, problem, '의견 번호');
  uniqueBy(d.opinions, (o) => o.personaId, problem, '한 사람의 의견');
  uniqueBy(d.userObservations, (o) => o.id, problem, '관찰 번호');
  if (d.frozenSha256 && d.opinions.some((o) => !o.verdict)) problem('판정이 없는 의견이 있는데 동결됨', '.frozenSha256');
  if (d.frozenSha256 && d.frozenSha256 !== hashJson(d.opinions)) problem('동결한 뒤 의견이 바뀜', '.frozenSha256');
});

// ---------- 7.3 screens and elements ----------

const screenPlan = doc({ groups: arr(obj({ id: text, name: text, screens: arr(screenId, 1) })),
  screens: arr(obj({ id: screenId, title: text, route: str, scope: oneOf('screen', 'wide'), viewport: text, priority: count, tasks: arr(text, 1),
    states: arr(obj({ key: matching(/^[^\s:]+$/, '빈칸과 쌍점이 없는 이름이어야 함'), caption: text, steps, ready, clip: nullable(rect) }), 1),
    observed: arr(text), cautions: arr(text) }, (s, problem) => uniqueBy(s.states, (x) => x.key, problem, '상태')), 1) }, (d, problem) => {
  uniqueBy(d.screens, (s) => s.id, problem, '화면 번호');
  for (const id of d.groups.flatMap((g) => g.screens)) if (!d.screens.some((s) => s.id === id)) problem(`없는 화면: ${id}`, '.groups');
});
const coverage = doc({ unpressed: arr(obj({ screen: screenId, selector: text, name: str, reason: text })), notReached: arr(obj({ what: text, reason: text })) });

const TEXT_ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
const pseudo = nullable(obj({ content: str, w: size, h: size, style: count }));
const elements = doc({ source: obj({ set: oneOf('current', 'single', 'recommended', 'approved', 'final'), sha256: sha }),
  items: arr(obj({ ...place, selector: text, item: nullable(itemOrDoc), text: str, role: nullable(str),
    dom: obj({ id: nullable(str), tag: text, classes: arr(text), parent: nullable(count) }),
    // type is recorded for form fields only. The value of a password field is stored as sha256:<hex>.
    attrs: obj({ ...Object.fromEntries(TEXT_ATTRS.map((a) => [a, nullable(str)])), value: nullable(str), checked: nullable(bool), selected: nullable(bool),
      'aria-expanded': nullable(str), 'aria-pressed': nullable(str), type: opt(str) }, (a, problem) => {
      if (a.type === 'password' && a.value && !/^sha256:[0-9a-f]{64}$/.test(a.value)) problem('비밀번호 값은 해시로만 저장', '.value');
    }),
    style: count, before: pseudo, after: pseudo, graphic: nullable(sha), rect, visible: bool, contrast: nullable(num) })),
  styles: arr(obj(Object.fromEntries(STYLE_PROPS.map((p) => [p, str])))),
  unstable: arr(obj({ screen: screenId, state: text, rect, reason: text })) }, (d, problem) => {
  d.items.forEach((e, i) => {
    for (const s of [e.style, e.before?.style, e.after?.style]) if (s !== undefined && s >= d.styles.length) problem(`styles 에 없는 순번: ${s}`, `.items[${i}]`);
    const parent = e.dom.parent === null ? null : d.items[e.dom.parent];
    if (parent === undefined || parent === e || (parent && placeKey(parent) !== placeKey(e))) problem('부모가 같은 상태의 다른 요소가 아님', `.items[${i}].dom.parent`);
  });
});

// ---------- 7.4 items, decisions, previews ----------

const display = nullable(oneOf('visual', 'wording'));
// observed, excluded, coveredBy: a run of an older version has none of them
const items = doc({ excluded: opt(arr(obj({ sources: arr(text, 1), why: text, coveredBy: opt(str) }))), items: arr(obj({ id: itemId, screen: screenId, state: text, title: text, opinions: arr(text), userObservations: arr(text), observed: opt(arr(matching(/^S\d{2,}:observed[1-9]\d*$/, 'S01:observed1 형식의 번호여야 함'))),
  selectors: arr(text, 1), problem: arr(text, 1), fix: arr(text, 1), decisionId: text, irreversible: bool, dependsOn: arr(itemId),
  display: obj({ declared: oneOf('visual', 'wording'), final: display, reason: str, promoted: bool }, (v, problem) => {
    if (v.declared === 'visual' && v.final === 'wording') problem('visual 을 wording 으로 낮출 수 없음');
    if (v.final && v.promoted !== (v.declared !== v.final)) problem('promoted 가 유형의 변화와 맞지 않음');
  }),
  // at: the screen and state that show this wording when they are not those of the item
  wording: arr(obj({ selector: text, objectLabel: text, kind: oneOf('text', ...TEXT_ATTRS), before: nullable(str), after: str, at: opt(stateRef) }, (w, problem) => {
    if (w.kind === 'text' && w.before === null) problem('화면 글자의 before 는 null 일 수 없음', '.before');
    if (w.before === w.after) problem('바꾸기 전과 뒤의 문구가 같음');
  })) }, (v, problem) => {
  if (!v.id.startsWith(`${v.screen}-`)) problem('항목 번호와 화면이 다름', '.id');
  if (!v.opinions.length && !v.userObservations.length) problem('관련 의견이나 관찰이 없음', '.opinions');
  if ((v.display.final ?? v.display.declared) === 'wording' && !v.wording.length) problem('문구 항목에 전후 문구가 없음', '.wording');
})) }, (d, problem) => {
  uniqueBy(d.items, (v) => v.id, problem, '항목 번호');
  const byId = new Map(d.items.map((v) => [v.id, v]));
  for (const id of byId.keys()) {
    const reached = new Set(byId.get(id).dependsOn);
    for (const n of reached) for (const next of byId.get(n)?.dependsOn ?? []) reached.add(next); // also walks what it adds
    if (reached.has(id)) problem(`서로 의존하는 순환: ${id}`);
  }
});

// example: a made-up value, such as a name, that only shows what a real one looks like
const copy = doc({ entries: arr(obj({ id: matching(/^C\d{2,}$/, 'C01 형식이어야 함'), item: itemOrDoc, option: nullable(text), text, example: opt(bool) })) }, (d, problem) => uniqueBy(d.entries, (e) => e.id, problem, '문구 번호'));

const THRESHOLD = 0.8;
const decisions = doc({ checkpoint: oneOf(1, 2), decisions: arr(obj({ id: matching(/^D\d{2,}$/, 'D01 형식이어야 함'),
  targets: arr(obj({ item: itemId, defaultAction: oneOf('implement', 'hold', 'none'), holdReason: opt(oneOf('', 'no-preview', 'below-threshold', 'dependency', 'conflict')) }, (t, problem) => {
    if ((t.defaultAction === 'hold') !== Boolean(t.holdReason)) problem('holdReason 은 보류일 때만, 보류이면 반드시 적음');
  })),
  options: arr(obj({ id: text, text, previewIds: arr(previewId), noPreviewReason: opt(str), incompatibleWith: arr(itemOption),
    keep: opt(bool) }), 2),
  pick: text, why: text, confidence: share, confidenceWhy: text, askCandidate: bool, ask: bool,
  research: arr(obj({ round: oneOf(1, 2, 3), checked: text, result: text, from: share, to: share })), belowThreshold: bool,
  openQuestion: nullable(obj({ variable: text, question: text, choices: arr(obj({ text, leadsTo: text }), 2) })) }, (d, problem) => {
  const ids = d.options.map((o) => o.id);
  uniqueBy(d.options, (o) => o.id, problem, '선택지');
  if (!ids.includes(d.pick)) problem(`없는 선택지: ${d.pick}`, '.pick');
  if (d.belowThreshold !== d.confidence <= THRESHOLD) problem(`확신 ${THRESHOLD} 이하와 belowThreshold 가 맞지 않음`, '.belowThreshold');
  if (d.belowThreshold && !d.research.length) problem('확신 미달인데 조사 이력이 없음', '.research');
  if (d.belowThreshold !== Boolean(d.openQuestion)) problem('openQuestion 은 확신 미달일 때만, 미달이면 반드시 적음', '.openQuestion');
  for (const c of d.openQuestion?.choices ?? []) if (c.leadsTo !== 'hold' && !ids.includes(c.leadsTo)) problem(`없는 선택지를 가리킴: ${c.leadsTo}`, '.openQuestion');
  if (d.belowThreshold && d.targets.some((t) => t.defaultAction === 'implement')) problem('확신 미달 결정의 기본 처리는 보류여야 함', '.targets');
}), 1) }, (d, problem) => {
  uniqueBy(d.decisions, (x) => x.id, problem, '결정 번호');
  uniqueBy(d.decisions.flatMap((x) => x.targets), (t) => t.item, problem, '두 결정에 든 항목');
  if (d.decisions.filter((x) => x.ask).length > 3) problem('개별 질문은 3개까지임');
  if (d.checkpoint === 2 && d.decisions.some((x) => !x.targets.length)) problem('대상 항목이 없는 결정');
});

const changeSet = doc({ items: arr(itemOption, 1), requires: arr(itemId), baseSha256: sha, edits: arr(edit, 1), stateSteps, probes: arr(obj(probe)),
  probeSkipReason: opt(str), removes: opt(arr(obj({ text, why: str }))), why: text }, (d, problem) => {
  uniqueBy(d.items, (x) => x.item, problem, '항목');
  uniqueBy(d.probes, (p) => p.id, problem, '확인 조작 번호');
  uniqueBy(d.stateSteps, placeKey, problem, '진입 동작의 상태');
  if (d.requires.some((r) => d.items.some((x) => x.item === r))) problem('자기 자신에 의존함', '.requires');
  if (!d.probes.length && !d.probeSkipReason?.trim()) problem('확인 조작도 적지 않은 이유도 없음', '.probes');
  if (d.probes.length > 3 * d.items.length) problem('확인 조작은 항목마다 3개까지임', '.probes');
});

const crossProbes = doc({ candidates: arr(obj({ token: text, writer: itemOrDoc, reader: either(itemOrDoc, 'base'), where: text,
  verdict: oneOf('probe-added', 'unrelated'), why: text, probeIds: arr(text) }, (c, problem) => {
  if ((c.verdict === 'probe-added') !== c.probeIds.length > 0) problem('probeIds 는 probe-added 일 때만, 이때는 반드시 적음', '.probeIds');
})), probes: arr(obj({ ...probe, items: arr(itemOrDoc, 1) })) }, (d, problem) => {
  uniqueBy(d.probes, (p) => p.id, problem, '교차 조작 번호');
  for (const id of d.candidates.flatMap((c) => c.probeIds)) if (!d.probes.some((p) => p.id === id)) problem(`없는 교차 조작: ${id}`, '.candidates');
});

const picture = nullable(obj({ file: under('shots/cur', 'previews'), sha256: sha }));
/** Why an item has no preview, in the words of the user. `unwritten`: nobody wrote its change set, although there was time. */
export const NO_PREVIEW = { anchor: '고칠 위치를 찾지 못함', 'script-error': '스크립트 오류', state: '화면 상태에 들어가지 못함', 'no-change': '차이가 보이지 않음', copy: '확정한 문구가 없음', unstable: '화면이 계속 흔들림', unwritten: '변경 묶음을 쓰지 않음', limit: '시간이나 장수 상한' };
const MISSING = Object.keys(NO_PREVIEW);
const previews = doc({ baseSha256: sha, settings: obj({ format: oneOf('png'), dpr: size, clockStartAt: time, randomSeed: text }),
  entries: arr(obj({ id: previewId, kind: oneOf('single', 'combined', 'alternative'), label: oneOf('시안'), items: arr(itemId, 1), withDependencies: arr(itemId),
    option: nullable(text), ...place, viewport: text, heldItems: arr(itemId), changesSha256: arr(sha), stepsSha256: orEmpty(sha), current: picture, preview: picture,
    yCss: opt(size), // where the pictures begin in the state, when it is higher than one picture
    elements: nullable(obj({ file: matching(/^previews\/elements\/[^/\\]+\.json$/, 'previews/elements/ 안의 파일이어야 함'), sha256: sha })),
    boxes: arr(obj({ ...intBox, side: oneOf('current', 'preview') })),
    checks: nullable(obj({ changedInBox: bool, newConsoleErrors: count, clipped: arr(text), overflow: arr(text), copyMatches: bool })),
    status: oneOf('ready', 'combined-only', 'no-visible-change', 'missing'), linkedPreviewId: nullable(previewId),
    missingReason: opt(oneOf('', ...MISSING)), attempts: count, elapsedMs: size }, (e, problem) => {
    if (e.kind !== 'combined' && (e.items.length !== 1 || !e.option)) problem('개별 시안은 항목 하나와 선택지 하나를 가짐');
    if (e.status === 'ready' && !(e.preview && e.elements && e.checks && e.current)) problem('완성한 시안에 그림, 측정값, 점검 결과 가운데 없는 것이 있음');
    if (e.status !== 'ready' && e.preview) problem(`${e.status} 에는 그림이 없어야 함`, '.preview');
    if (['missing', 'no-visible-change'].includes(e.status) && e.elements) problem(`${e.status} 에는 측정값이 없어야 함`, '.elements');
    if (e.status === 'missing' && !e.missingReason) problem('시안이 없는 사유가 없음', '.missingReason');
    if (e.missingReason && !['missing', 'combined-only'].includes(e.status)) problem('시안이 있는데 없는 사유를 적음', '.missingReason');
    if ((e.status === 'combined-only') !== Boolean(e.linkedPreviewId)) problem('모음 시안 번호는 combined-only 일 때만, 이때는 반드시 적음', '.linkedPreviewId');
    if (e.status === 'ready' && e.kind !== 'combined' && e.checks && (e.checks.newConsoleErrors || e.checks.clipped.length || e.checks.overflow.length || !e.checks.copyMatches || !e.checks.changedInBox)) problem('점검을 통과하지 못했는데 ready 로 표시', '.checks');
  })),
  conflicts, combination: nullable(combination),
  counts: obj({ visual: count, wording: count, ready: count, combinedOnly: count, noVisibleChange: count, missing: count }), elapsedMs: size }, (d, problem) => {
  uniqueBy(d.entries, (e) => e.id, problem, '시안 번호');
  for (const e of d.entries.filter((x) => x.linkedPreviewId)) {
    if (!d.entries.some((x) => x.id === e.linkedPreviewId && x.kind === 'combined' && x.status === 'ready' && x.items.includes(e.items[0]))) problem(`${e.id} 이 가리키는 모음 시안이 없거나 그 항목이 없음: ${e.linkedPreviewId}`, '.entries');
  }
});
const approvedCheck = doc({ conflicts, combination });

const OPENED = oneOf('browser', 'path-only', 'not-tried'); // path-only: tried, and no browser showed it
const manifest = doc({ presentedSha256: sha, draftSha256: sha, images: arr(obj({ file: matching(/^img\/[^/\\]+$/, 'img/ 안의 파일이어야 함'), sha256: sha, label: oneOf('시안', '현재 화면') })),
  opened: obj({ method: OPENED, ok: bool, at: opt(time) }) });

// ---------- 7.5 approval and status ----------

function approvedProblems(d, problem) {
  uniqueBy(d.approvedItems, (a) => a.item, problem, '승인 항목');
  if (d.opened === 'not-tried' && d.answer !== 'stopped') problem('제시본을 열지 않은 채 승인함', '.opened');
  if (d.answer === 'stopped' && d.approvedItems.length) problem('중단했는데 승인 항목이 있음', '.approvedItems');
  for (const a of d.approvedItems) {
    if (d.heldByDependency.some((h) => h.item === a.item)) problem(`보류한 항목이 승인 목록에 있음: ${a.item}`, '.approvedItems');
    if (!a.changesSha256 && !d.approvedWithoutPreview.includes(a.item)) problem(`시안 없이 승인한 표시가 없음: ${a.item}`, '.approvedWithoutPreview');
  }
  for (const id of d.approvedWithoutPreview.filter((x) => !d.approvedItems.some((a) => a.item === x))) problem(`승인하지 않은 항목: ${id}`, '.approvedWithoutPreview');
}
/** A combined change set is applied only when all its items are approved, and an item takes part in one at most. */
function comboProblems(d, problem) {
  const inCombo = d.approvedCombos.flatMap((c) => c.items), byCombo = d.approvedItems.filter((a) => a.appliedBy === 'combo').map((a) => a.item);
  uniqueBy(inCombo, (id) => id, problem, '조합에 두 번 든 항목');
  for (const id of new Set(inCombo)) if (!byCombo.includes(id)) problem(`조합으로 적용할 승인 항목이 아님: ${id}`, '.approvedCombos');
  for (const id of byCombo) if (!inCombo.includes(id)) problem(`조합 묶음이 없는 항목: ${id}`, '.approvedCombos');
}
const APPROVED_FIELDS = ['opened', 'approvedItems', 'approvedCombos', 'sameAsRecommended', 'approvedWithoutPreview', 'heldByDependency'];
const approval = doc({ checkpoint: oneOf(1, 2), presentedSha256: sha, approvedSha256: sha, answeredAt: time, answeredBy: oneOf('user', 'test'), userText: text,
  answer: oneOf('approved', 'changed', 'stopped'), changes: arr(obj({ target: text, from: str, to: str, userText: str, confidence: opt(share), confidenceWhy: opt(text) })),
  approvedPanel: opt(obj({ rule: panelRule, seed: text, sha: revision, origin })), // checkpoint 1 only
  opened: opt(OPENED), // how the draft had been shown when the answer came
  look: opt(look), // absent in the approvals of runs from before it
  approvedItems: opt(arr(obj({ item: itemId, option: text, changesSha256: nullable(sha), appliedBy: oneOf('change-set', 'combo', 'supplement'), previewId: nullable(previewId),
    requiredReasons: arr(oneOf('combo', 'no-preview-option', 'user-instruction')) }, (a, problem) => {
    if (a.appliedBy !== 'supplement' && !a.changesSha256) problem('변경 묶음을 쓰는 항목에 해시가 없음', '.changesSha256');
    if (a.appliedBy === 'supplement' && !a.requiredReasons.length) problem('보완 기록으로 만드는 항목에 이유가 없음', '.requiredReasons');
  }))),
  approvedCombos: opt(arr(obj({ items: arr(itemId, 2), changesSha256: sha }))), sameAsRecommended: opt(bool), approvedWithoutPreview: opt(arr(itemId)),
  heldByDependency: opt(arr(obj({ item: itemId, because: itemId }))) }, (d, problem) => {
  const present = [...APPROVED_FIELDS, 'look'].filter((f) => d[f] !== undefined);
  if (d.checkpoint === 1 && present.length) problem(`확인 1에는 쓰지 않는 항목: ${present.join(', ')}`);
  if ((d.answer === 'changed') !== d.changes.length > 0) problem('changes 는 일부 변경일 때만, 이때는 반드시 적음', '.changes');
  if (d.checkpoint === 1) return;
  if (d.approvedPanel) problem('확인 2에는 쓰지 않는 항목', '.approvedPanel');
  const absent = APPROVED_FIELDS.filter((f) => d[f] === undefined || d[f] === null);
  if (absent.length) { problem(`값이 없음: ${absent.join(', ')}`); return; }
  approvedProblems(d, problem);
  comboProblems(d, problem);
});
const status = doc({ items: map(obj({ status: oneOf('proposed', 'approved', 'deferred', 'rejected', 'implemented', 'unresolved'), reason: str })) }, (d, problem) => {
  for (const [id, s] of Object.entries(d.items)) if (['deferred', 'unresolved'].includes(s.status) && !s.reason.trim()) problem(`${s.status} 의 이유가 없음`, `.items.${id}`);
});

// ---------- 7.6 implementation, captures, comparison ----------

const supplement = doc({ seq: tier, item: itemOrDoc, active: bool, reason: oneOf(...APPROVAL_REASONS, ...QUALITY_REASONS), author: text, beforeSha256: sha, afterSha256: sha,
  edits: arr(edit, 1), stateSteps, probeChanges: arr(obj({ id: text, expect: arr(expect), why: text })),
  intendedDiffs: arr(obj({ selector: text, states: arr(text, 1), property: oneOf(...new Set([...MEASURED_PROPS, ...STYLE_PROPS, ...PSEUDO_PROPS])), from: nullable(str), to: nullable(str), why: text }, (d, problem) => {
    if (!UNVALUED_PROPS.includes(d.property) && (d.from === null || d.to === null)) problem(`${d.property} 에는 from 과 to 가 필요함`);
  })), why: text }, (d, problem) => {
  if ((d.item === DOC_ITEM) !== (d.reason === 'document')) problem('document 는 문서 전체용 기록에만, 문서 전체용 기록은 document 로만 적음', '.reason');
  if (APPROVAL_REASONS.includes(d.reason)) {
    if (!d.active) problem('승인 내용 기록은 뺄 수 없음', '.active');
    if (d.intendedDiffs.length) problem('intendedDiffs 는 품질 보완 기록에만 씀', '.intendedDiffs');
  } else {
    const missing = [...new Set(d.edits.flatMap(layoutProps))].filter((p) => !d.intendedDiffs.some((x) => x.property === p));
    if (missing.length) problem(`편집에 있는 배치 속성을 선언하지 않음: ${missing.join(', ')}`, '.intendedDiffs');
  }
});

const afterPlan = doc({ states: arr(obj({ screen: screenId, key: text, origin: oneOf('existing', 'new'), aftSteps: steps, aftReady: ready, reason: str, item: nullable(itemOrDoc),
  originalReplay: nullable(oneOf('ok', 'intended-change', 'regression')) }, (s, problem) => {
  if ((s.origin === 'new' || s.originalReplay !== 'ok') && !s.reason.trim()) problem('새 동선이나 재생 실패의 이유가 없음', '.reason');
})) }, (d, problem) => uniqueBy(d.states, (s) => `${s.screen}:${s.key}`, problem, '상태'));

// Boxes and tiles are measured in CSS pixels from the top left of the whole picture; w and h are device pixels.
const shot = (file, ...dirs) => obj({ w: size, h: size, dpr: type((v) => v > 0, '0보다 커야 함'), clipCss: rect, source: obj({ file: oneOf(file), sha256: sha, capturedAt: time }),
  tiles: arr(obj({ file: under(...dirs), sha256: sha, yCss: size, hCss: size }), 1), boxes: arr(obj(intBox)) }, (s, problem) => {
  const w = s.w / s.dpr, h = s.h / s.dpr, slack = 1 / s.dpr;
  for (const b of s.boxes) if (b.x + b.w > w + slack || b.y + b.h > h + slack) problem(`그림 밖으로 나간 박스: ${b.n}`, '.boxes');
  let end = 0;
  for (const t of [...s.tiles].sort((a, b) => a.yCss - b.yCss)) {
    if (Math.abs(t.yCss - end) > slack) problem(`조각 사이의 빈틈이나 겹침: ${t.file}`, '.tiles');
    end = t.yCss + t.hCss;
  }
  if (Math.abs(end - h) > slack) problem('조각을 합한 높이가 그림의 높이와 다름', '.tiles');
});
const spec = doc({ id: screenId, states: arr(obj({ key: text, cur: shot('out/mock.html', 'shots/cur-probe', 'shots/cur'), aft: nullable(shot('out/modify.html', 'shots/aft')), aftReason: opt(str) }, (s, problem) => {
  if (!s.aft && !s.aftReason?.trim()) problem('개선 화면이 없는 이유가 없음', '.aftReason');
}), 1) });
const diffCatalog = doc({ entries: arr(obj({ item: itemOrDoc, sel: text, kind: oneOf('add', 'change', 'global'), text: str, where: str })) });

const VERIFIED_BY = { 'quality-record': 'without-record', 'other-item': 'combination-check', 'approval-record': 'combination-check', unstable: 'unstable-area' };
// What can make a difference in each pair: quality records are applied after the approved set is measured.
const PAIR_CAUSES = { 'preview-approved': ['other-item', 'approval-record', 'unstable'], 'approved-final': ['quality-record', 'unstable'] };
const NEVER_DERIVED = ['exists', 'text', 'content', 'graphic', 'order', 'pixels'];
/** A property without the pseudo element in front of it. */
const plain = (property) => property.replace(/^::(before|after)\./, '');
const difference = obj({ pair: oneOf('preview-approved', 'approved-final'), ...place, selector: text, property: oneOf(...new Set([...MEASURED_PROPS, ...STYLE_PROPS, ...PSEUDO_PROPS])),
  before: nullable(str), after: nullable(str), verdict: oneOf('expected', 'mismatch'),
  cause: obj({ code: oneOf('other-item', 'approval-record', 'quality-record', 'unstable', 'unknown'), item: nullable(either(itemOrDoc, '')), seq: nullable(tier),
    verifiedBy: nullable(oneOf('combination-check', 'without-record', 'unstable-area')) }),
  derivedFrom: nullable(obj({ selector: text, property: text })), declared: bool, review: obj({ accepted: bool, evidence: str, reviewer: str }) }, (d, problem) => {
  if (d.derivedFrom) {
    if (NEVER_DERIVED.includes(plain(d.property))) problem(`${d.property} 는 파생 차이가 될 수 없음`, '.derivedFrom');
    return; // declaration and review are asked of the cause only
  }
  if (['approval-record', 'quality-record'].includes(d.cause.code) && !d.cause.seq) problem('원인 기록의 순번이 없음', '.cause.seq');
  if (d.verdict !== 'expected') return;
  if (d.cause.verifiedBy !== VERIFIED_BY[d.cause.code]) problem('원인을 확인하지 않은 차이를 허용함', '.cause');
  else if (!PAIR_CAUSES[d.pair].includes(d.cause.code)) problem(`${d.pair} 의 차이를 만들 수 없는 원인으로 허용함: ${d.cause.code}`, '.cause.code');
  if (d.cause.code === 'quality-record' && !d.declared) problem('선언하지 않은 차이를 허용함', '.declared');
  if (d.cause.code !== 'unstable' && !(d.review.accepted && d.review.evidence.trim() && d.review.reviewer.trim())) problem('검토자의 인정이나 근거 없이 허용함', '.review');
});

const PUSHES = ['w', 'h', 'exists', 'padding', 'borderWidth'], COLOR_FOLLOWERS = ['borderColor', 'outline', 'fill'];
const PAINT_ONLY = ['color', 'textDecoration', 'backgroundColor', 'backgroundImage', 'borderColor', 'borderRadius', 'boxShadow', 'outline', 'outlineOffset', 'opacity', 'filter', 'transform', 'fill', 'stroke', 'pixels'];
/** Why a difference cannot follow from its cause, or ''. `here` holds all differences of the same pair and state. */
function notDerived(d, cause, here) {
  const name = plain(d.property), by = plain(cause.property), sameValues = (x) => x.before === cause.before && x.after === cause.after;
  if (['x', 'y'].includes(name)) {
    if (here.some((x) => x.selector === d.selector && LAYOUT_PROPS.includes(x.property))) return '배치 속성이 함께 바뀐 요소의 이동은 파생 차이가 아님';
    // The cause may also have changed the size of an element in between, which then pushes this one.
    const between = here.some((x) => ['w', 'h'].includes(x.property) && x.selector !== d.selector && x.derivedFrom?.selector === cause.selector && x.derivedFrom.property === cause.property);
    return PUSHES.includes(by) || between ? '' : '요소를 밀어낼 수 없는 원인';
  }
  if (['w', 'h'].includes(name)) return (d.selector === cause.selector && d.property === cause.property) || PAINT_ONLY.includes(by) ? '안에 든 요소의 크기를 바꾸지 않는 원인' : '';
  // The used value of an automatic margin or inset follows the size around it.
  if (['margin', 'inset'].includes(name) && PUSHES.includes(by)) return '';
  if (name === by && sameValues(d)) return ''; // inherited
  const followsColor = COLOR_FOLLOWERS.includes(name) && by === 'color' && cause.before && here.some((x) => x.selector === d.selector && x.property === 'color' && sameValues(x));
  // `outline` is measured with its style and width, so the colour is replaced inside the value.
  return followsColor && d.before?.split(cause.before).join(cause.after) === d.after ? '' : '원인 차이와 값이 다름';
}
const previewCompare = doc({ modifySha256: sha, approvedSetSha256: sha,
  entries: arr(obj({ item: itemOrDoc, previewId: nullable(previewId), verdict: oneOf('match', 'expected', 'mismatch', 'not-comparable'), differences: arr(difference),
    moved: nullable(obj({ x: num, y: num })), probes: arr(obj({ id: text, passed: bool })),
    repair: obj({ attempted: bool, result: nullable(oneOf('fixed', 'records-removed', 'restored', 'kept')) }), reportText: str }, (e, problem) => {
    const mismatch = e.probes.some((p) => !p.passed) || e.differences.some((d) => d.verdict === 'mismatch');
    const allowed = mismatch ? ['mismatch'] : e.differences.length ? ['expected'] : e.previewId ? ['match'] : ['match', 'not-comparable'];
    if (!allowed.includes(e.verdict)) problem(`차이와 확인 조작으로 보면 ${allowed.join(' 또는 ')} 여야 함`, '.verdict');
    if (['expected', 'mismatch'].includes(e.verdict) && !e.reportText.trim()) problem('보고할 문장이 없음', '.reportText');
  })),
  sideEffects: arr(difference),
  // The largest shift, in CSS pixels, of the elements grouped under one cause in one state.
  derivedShifts: arr(obj({ ...place, cause: obj({ selector: text, property: text }), maxPx: size })),
  pixelChecks: arr(obj({ screen: screenId, state: text, changedShare: share, excludedShare: share, unexplained: count })),
  removedRecords: arr(obj({ seq: tier, item: itemOrDoc, reason: oneOf(...QUALITY_REASONS), why: text })), skipped: arr(obj({ ...place, reason: text })) }, (d, problem) => {
  uniqueBy(d.entries, (e) => e.item, problem, '항목');
  const all = [...d.entries.flatMap((e) => e.differences), ...d.sideEffects];
  const same = (a, b) => a.pair === b.pair && placeKey(a) === placeKey(b);
  for (const x of all.filter((y) => y.derivedFrom)) {
    const at = `${placeKey(x)} ${x.selector} ${x.property}`;
    const here = all.filter((y) => same(x, y)), cause = here.find((y) => !y.derivedFrom && y.selector === x.derivedFrom.selector && y.property === x.derivedFrom.property);
    const reason = cause ? notDerived(x, cause, here) : '같은 상태에 원인 차이가 없는 파생 차이';
    if (reason) problem(`${reason}: ${at}`);
    if (cause && (x.verdict !== cause.verdict || x.cause.code !== cause.cause.code || x.cause.seq !== cause.cause.seq)) problem(`원인 차이와 판정이나 원인 기록이 다른 파생 차이: ${at}`);
    if (['x', 'y'].includes(x.property) && !d.derivedShifts.some((s) => placeKey(s) === placeKey(x) && s.cause.selector === x.derivedFrom.selector && s.cause.property === x.derivedFrom.property)) problem(`최대 이동량의 기록이 없는 파생 차이: ${at}`, '.derivedShifts');
  }
  for (const p of d.pixelChecks) {
    if (p.unexplained && !all.some((x) => x.pair === 'approved-final' && x.property === 'pixels' && placeKey(x) === placeKey(p))) problem(`남은 픽셀이 차이로 적히지 않음: ${placeKey(p)}`, '.pixelChecks');
  }
});
const recheck = doc({ checks: arr(obj({ item: itemId, order: oneOf('before-first', 'after-first'), result: oneOf('resolved', 'partly', 'unresolved'), withinApprovedFix: bool, evidence: text })) });

// ---------- 7.7 briefing ----------

/** The texts of a slide: the name of each place and how many characters it may have. */
export const SLIDE_TEXTS = { who: ['직업', 16], when: ['보는 때', 30], now: ['지금 화면', 60], head: ['제목', 42], body: ['설명', 110] };
const BANNED = /[→⇒←↑↓·…※★✓✗●■—–!]|\p{Extended_Pictographic}/u;
/** Why the place `k` of a slide cannot hold a text, or ''. */
export function slideTextProblem(k, text) {
  const [, max] = SLIDE_TEXTS[k], n = [...text].length, bad = BANNED.exec(text);
  return n > max ? `${n}자임. ${max}자까지` : bad ? `쓰지 않는 글자 ${bad[0]}` : '';
}
const boxes = arr(arr(text, 1));
const slide = obj({ state: text, opinion: str, items: arr(itemId), ...Object.fromEntries(Object.keys(SLIDE_TEXTS).map((k) => [k, str])), cur: boxes, aft: boxes, aftBy: oneOf('', 'review'), curSteps: steps, aftSteps: steps }, (s, problem) => {
  for (const [k, [name]] of Object.entries(SLIDE_TEXTS)) {
    const unused = s.opinion ? k === 'now' : ['who', 'when'].includes(k), wrong = slideTextProblem(k, s[k]);
    if (unused && s[k]) problem(`${name}: 의견이 ${s.opinion ? '있는' : '없는'} 장에서는 비움`, `.${k}`);
    if (!unused && !filledIn(s[k])) problem(`${name}: 비었음`, `.${k}`);
    if (wrong) problem(`${name}: ${wrong}`, `.${k}`);
  }
});
/** Says which slide a problem is in, counted as the readers of text.md do. */
const slides = (v, at, out) => {
  const own = [];
  arr(slide, 1)(v, at, own);
  out.push(...own.map((p) => p.replace(/^(\S+?\[(\d+)\]\S*): /, (_, path, i) => `${path}: ${Number(i) + 1}번째 장. `)));
};
const briefing = doc({ slides });
// Places are CSS pixels from the top left of the document. A box is [x, y, w, h].
const briefingShots = doc({ source: obj({ cur: sha, aft: sha }), shots: arr(obj({ name: matching(/^(cur|aft)-S\d{2,}-\S+$/, 'cur-S01-a 형식이어야 함'), file: matching(/^shots\/briefing\/[0-9a-f]{12}\.(webp|png)$/, 'shots/briefing/ 안의 그림이어야 함'), sha256: sha, input: sha,
  viewport: text, width: size, dpr: size, top: size, height: type((v) => v > 0, '0보다 커야 함'), boxes: map(type((v) => Array.isArray(v) && v.length === 4 && v.every(Number.isFinite), '[x, y, w, h] 여야 함')), texts: opt(map(arr(str))) }, (s, problem) => {
  if (s.file.slice(15, 27) !== s.input.slice(0, 12)) problem('파일 이름이 입력 해시와 다름', '.file');
})) }, (d, problem) => uniqueBy(d.shots, (s) => s.name, problem, '그림 이름'));

function placeKey(p) { return `${p.screen}:${p.state}${p.probe ? `#${p.probe}` : ''}`; }

export const CONTRACTS = { source, run, preflight, 'panel-candidates': candidates, panel, assignments, opinions, 'screen-plan': screenPlan, coverage, elements, items, copy, decisions,
  'change-set': changeSet, 'cross-probes': crossProbes, previews, 'approved-check': approvedCheck, manifest, approval, status, supplement, 'after-plan': afterPlan, spec,
  'diff-catalog': diffCatalog, 'preview-compare': previewCompare, recheck, briefing, 'briefing-shots': briefingShots };

/** Problems of one document as '<path>: <reason>' lines. An empty list means it follows its contract. */
export function validate(kind, value) {
  if (!Object.hasOwn(CONTRACTS, kind)) throw new PfError(`모르는 계약: ${kind}`, 2);
  const out = [];
  CONTRACTS[kind](value, '$', out);
  return out;
}

// ---------- a run folder ----------

/** Contract files by path inside the run folder, and whether a finished run must have one. */
const FILES = [
  [/^run\.json$/, 'run', true], [/^preflight\.json$/, 'preflight', true], [/^screen-plan\.json$/, 'screen-plan', true], [/^coverage\.json$/, 'coverage', true],
  [/^elements\.json$/, 'elements', true], [/^previews\/elements\/[^/]+\.json$/, 'elements'], [/^modify\/approved-elements\.json$/, 'elements', true],
  [/^shots\/aft\/elements\.json$/, 'elements', true], [/^panel-candidates\.json$/, 'panel-candidates', true], [/^panel\.json$/, 'panel', true],
  [/^assignments\.json$/, 'assignments', true], [/^opinions\.json$/, 'opinions', true], [/^items\.json$/, 'items', true], [/^copy\.json$/, 'copy', true],
  [/^decisions-1\.json$/, 'decisions', true], [/^decisions-2\.json$/, 'decisions', true], [/^previews\/changes\/.+\.json$/, 'change-set'],
  [/^previews\/cross-probes\.json$/, 'cross-probes', true], [/^modify\/cross-probes\.json$/, 'cross-probes'], [/^previews\.json$/, 'previews', true], [/^modify\/approved-check\.json$/, 'approved-check', true],
  [/^checkpoint-2\/manifest\.json$/, 'manifest', true], [/^approval-1\.json$/, 'approval', true], [/^approval-2\.json$/, 'approval', true], [/^status\.json$/, 'status', true],
  [/^modify\/supplements\/[^/]+\.json$/, 'supplement'], [/^after-plan\.json$/, 'after-plan', true], [/^spec\/[^/]+\.json$/, 'spec', true],
  [/^diff-catalog\.json$/, 'diff-catalog', true], [/^preview-compare\.json$/, 'preview-compare', true], [/^recheck\.json$/, 'recheck', true],
  [/^briefing\/S\d{2,}\.json$/, 'briefing', true], [/^shots\/briefing\/index\.json$/, 'briefing-shots', true],
];

/** Reads every contract file: Map of path to { kind, value, sha256 }. A file that is not JSON has value undefined. */
export function loadRun(runDir) {
  const docs = new Map();
  const walk = (dir) => {
    for (const e of readdirSync(join(runDir, dir), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!['private', 'out'].includes(path)) walk(path); continue; }
      const kind = FILES.find(([re]) => re.test(path))?.[1];
      if (!kind) continue;
      const bytes = readFileSync(join(runDir, path));
      let value;
      try { value = parseJson(bytes.toString('utf8')); } catch { /* reported by checkDocs */ }
      docs.set(path, { kind, value, sha256: sha256(bytes) });
    }
  };
  walk('');
  return docs;
}

/** What an item may be made from: Map of number to { text, screen, finding }. A finding needs an item or a reason in `excluded`. */
export function sourcesOf(plan, { opinions, userObservations }) {
  return new Map([
    ...opinions.map((o) => [o.id, { text: o.text, screen: o.screen, opinion: o, finding: o.stance === 'issue' && ['confirmed', 'screen-wide'].includes(o.verdict) }]),
    ...userObservations.map((u) => [u.id, { text: u.text, screen: '', finding: true }]),
    ...plan.screens.flatMap((s) => s.observed.map((t, i) => [`${s.id}:observed${i + 1}`, { text: t, screen: s.id, finding: true }])),
  ]);
}
/** The numbers that an item was made from. */
export const sourcesIn = (x) => [...x.opinions, ...x.userObservations, ...x.observed ?? []];

const placesOf = (plan) => new Set(plan.screens.flatMap((s) => s.states.map((x) => `${s.id}:${x.key}`)));
/** item id to { decision, action } of checkpoint 2. */
const targetsOf = (decisions2) => new Map(decisions2.decisions.flatMap((d) => d.targets.map((t) => [t.item, { decision: d, action: t.defaultAction }])));
/** Pairs of chosen options that a decision says cannot be used together. `chosen` maps an item to its option. */
const clashesOf = (chosen, targets) => [...chosen].flatMap(([id, option]) => (targets.get(id)?.decision.options.find((o) => o.id === option)?.incompatibleWith ?? [])
  .filter((x) => chosen.get(x.item) === x.option).map((x) => `${id} ${option}, ${x.item} ${x.option}`));
/** Whether an edit adds, removes or changes a rule with this pseudo class. One that is only context stays the same. */
function changesRule(e, pseudo) {
  // Text between braces, one piece at a time: one regex over everything takes minutes for an embedded picture.
  const rules = (s) => withoutComments(s).split(/([{}])/).flatMap((piece, i, all) => {
    const at = piece.search(new RegExp(`:${pseudo}\\b`));
    return at < 0 ? [] : [`${piece.slice(piece.lastIndexOf(';', at) + 1)}${all[i + 1] === '{' ? `{${all[i + 2]}` : ''}`.replace(/\s+/g, '')];
  }).sort().join('\n');
  return rules(e.text) !== (e.op === 'replace' ? rules(e.find) : '');
}
/** Whether a quote runs over the texts of neighbours. It has to begin and end at a word, so `Save|List` has no `veLi`. */
function spans(elements, quote) {
  const words = elements.flatMap((i) => i.text.split(/\s+/)).filter(Boolean);
  return words.some((_, from) => {
    let s = '';
    for (let i = from; i < words.length && s.length < quote.length; i++) s += words[i];
    return s === quote;
  });
}

// Each rule: [group, contract files it needs, (documents in that order, problem, all) => void].
// `all(kind)` gives [path, value] of every document of a kind. A rule is skipped while a needed file does not exist.
const RULES = [
  ['opinions', ['panel.json', 'assignments.json', 'screen-plan.json'], (p, a, plan, problem) => {
    const people = p.personas.map((x) => x.id), screens = plan.screens.map((s) => s.id);
    uniqueBy(p.personas, (x) => x.id, problem, '페르소나 번호');
    uniqueBy(p.personas, (x) => x.uuid, problem, '페르소나 uuid');
    for (const r of a.rows) if (!people.includes(r.personaId)) problem(`배정표에 없는 페르소나: ${r.personaId}`);
    for (const id of people) if (!a.rows.some((r) => r.personaId === id)) problem(`배정하지 않은 페르소나: ${id}`);
    for (const s of [...a.rows, ...a.uncoveredScreens]) if (!screens.includes(s.screen)) problem(`배정표에 없는 화면: ${s.screen}`);
    for (const id of screens) if (![...a.rows, ...a.uncoveredScreens].some((r) => r.screen === id)) problem(`배정도 사유도 없는 화면: ${id}`);
  }],
  ['opinions', ['opinions.json', 'panel.json', 'screen-plan.json'], (o, p, plan, problem) => {
    const people = p.personas.map((x) => x.id), places = placesOf(plan);
    for (const id of people) if (!o.opinions.some((x) => x.personaId === id)) problem(`의견이 없는 페르소나: ${id}`);
    for (const x of o.opinions) {
      if (!people.includes(x.personaId)) problem(`${x.id} 의 페르소나가 없음: ${x.personaId}`);
      const ref = `${x.screen}:${x.state}`;
      if (!places.has(ref)) problem(`${x.id} 의 화면 상태가 없음: ${ref}`);
      if (x.shotRef !== ref) problem(`${x.id} 의 shotRef 가 screen, state 와 다름: ${x.shotRef}. ${ref} 로 적음`);
    }
  }],
  ['opinions', ['opinions.json', 'elements.json'], (o, e, problem) => {
    const flat = (s) => s.replace(/\s+/g, ''), selectors = new Set(e.items.map((i) => i.selector));
    for (const x of o.opinions) {
      // Also before there is a verdict and for an opinion without a problem. Whether the element is on that screen is asked below.
      if (x.evidence.kind === 'element' && !['route-mismatch', 'not-found'].includes(x.verdict) && !selectors.has(x.evidence.value)) {
        problem(`${x.id} 이 근거로 든 요소가 화면에 없음: ${x.evidence.value}. evidence.kind 가 element 면 value 에 agents/screens/${x.screen}.json 의 selector 를 글자 그대로 적음`);
        continue;
      }
      if (x.stance !== 'issue' || !['confirmed', 'screen-wide'].includes(x.verdict)) continue;
      const here = e.items.filter((i) => i.visible && i.screen === x.screen && i.state === x.state && !i.probe);
      if (x.verdict === 'confirmed' && !here.some((i) => i.selector === x.selector)) problem(`${x.id} 의 요소가 화면에 없는데 confirmed 임: ${x.selector}`);
      const quote = flat(x.evidence.value), single = here.flatMap((i) => [i.text, ...Object.values(i.attrs).filter((v) => typeof v === 'string')]).map(flat);
      const families = [...new Set(here.map((i) => i.dom.parent))].filter((n) => n !== null).map((n) => here.filter((i) => i === e.items[n] || i.dom.parent === n));
      if (x.evidence.kind === 'text' && !single.some((s) => s.includes(quote)) && !families.some((f) => spans(f, quote))) problem(`${x.id} 이 인용한 문구가 화면에 없음`);
      if (x.evidence.kind === 'element' && !here.some((i) => i.selector === x.evidence.value)) problem(`${x.id} 이 근거로 든 요소가 화면에 없음: ${x.evidence.value}`);
    }
  }],
  ['items', ['items.json', 'opinions.json', 'screen-plan.json'], (v, o, plan, problem) => {
    const places = placesOf(plan), ids = v.items.map((x) => x.id), known = sourcesOf(plan, o), used = new Set(v.items.flatMap(sourcesIn)), left = (v.excluded ?? []).flatMap((x) => x.sources);
    uniqueBy(left, (id) => id, problem, 'excluded 의 번호');
    for (const id of new Set(left)) {
      if (!known.has(id)) problem(`excluded 가 가리킨 의견이나 관찰이 없음: ${id}`);
      if (used.has(id)) problem(`항목에 넣었는데 excluded 에도 있음: ${id}`);
    }
    for (const x of v.items) {
      if (!places.has(`${x.screen}:${x.state}`)) problem(`${x.id} 의 화면 상태가 없음: ${x.screen}:${x.state}`);
      for (const w of x.wording) if (w.at && !places.has(w.at)) problem(`${x.id} 의 문구가 있는 화면 상태가 없음: ${w.at}`);
      for (const id of x.opinions) if (!o.opinions.some((y) => y.id === id)) problem(`${x.id} 의 의견이 없음: ${id}`);
      for (const id of x.userObservations) if (!o.userObservations.some((y) => y.id === id)) problem(`${x.id} 의 관찰이 없음: ${id}`);
      for (const id of x.observed ?? []) if (!known.has(id)) problem(`${x.id} 의 observed 가 없음: ${id}`);
      for (const id of x.dependsOn) if (!ids.includes(id)) problem(`${x.id} 의 의존 항목이 없음: ${id}`);
    }
  }],
  ['items', ['items.json', 'elements.json'], (v, e, problem) => {
    for (const x of v.items) for (const w of x.wording) {
      const same = e.items.filter((i) => i.selector === w.selector && !i.probe), found = same.filter((i) => i.screen === x.screen);
      const el = w.at ? same.find((i) => `${i.screen}:${i.state}` === w.at) : found.find((i) => i.state === x.state) ?? found[0];
      if (!el) { problem(`${x.id} 의 문구 요소가 화면에 없음: ${w.selector}${w.at ? `(${w.at})` : same.length ? '. 다른 화면의 문구면 at 에 그 화면과 상태를 적음' : ''}`); continue; }
      if ((w.kind === 'text' ? el.text : el.attrs[w.kind]) !== w.before) problem(`${x.id} 의 before 가 화면의 값과 다름: ${w.selector}(${w.kind})`);
    }
  }],
  ['items', ['items.json', 'decisions-2.json'], (v, d, problem) => {
    const targets = targetsOf(d), byId = new Map(v.items.map((x) => [x.id, x]));
    for (const x of v.items) {
      const t = targets.get(x.id);
      if (!t || t.decision.id !== x.decisionId) problem(`${x.id} 이 결정 ${x.decisionId} 의 대상에 없음`);
      if (t?.action !== 'implement') continue;
      for (const id of x.dependsOn) if (targets.get(id)?.action !== 'implement') problem(`의존 대상 ${id} 을 구현하지 않는데 ${x.id} 을 구현으로 둠`);
    }
    for (const id of targets.keys()) if (!byId.has(id)) problem(`결정의 대상 항목이 없음: ${id}`);
    for (const x of d.decisions.flatMap((y) => y.options).flatMap((y) => y.incompatibleWith)) {
      if (!targets.get(x.item)?.decision.options.some((y) => y.id === x.option)) problem(`함께 쓸 수 없다고 적은 항목이나 선택지가 없음: ${x.item} ${x.option}`);
    }
    const recommended = new Map([...targets].filter(([, t]) => t.action === 'implement').map(([id, t]) => [id, t.decision.pick]));
    for (const pair of clashesOf(recommended, targets)) problem(`함께 쓸 수 없는 선택지를 권고함: ${pair}`);
  }],
  ['items', ['items.json', 'copy.json'], (v, c, problem) => {
    for (const x of c.entries) if (x.item !== DOC_ITEM && !v.items.some((y) => y.id === x.item)) problem(`문구 ${x.id} 의 항목이 없음: ${x.item}`);
  }],
  ['run', ['run.json', 'screen-plan.json'], (r, plan, problem) => {
    for (const s of plan.screens) if (!r.viewports.some((v) => v.id === s.viewport)) problem(`${s.id} 의 뷰포트가 없음: ${s.viewport}`);
  }],
  ['run', ['screen-plan.json'], (plan, problem, all) => {
    // What is measured, checked or compared names a planned state, or one that the improvement added, and a real probe.
    const places = new Set([...placesOf(plan), ...all('after-plan').flatMap(([, a]) => a.states.map((s) => `${s.screen}:${s.key}`))]);
    const probes = new Set([...all('change-set'), ...all('cross-probes')].flatMap(([, c]) => c.probes.map((p) => p.id)));
    const known = (path, seen, ids = []) => {
      for (const at of new Set(seen.map((p) => `${p.screen}:${p.state}`))) if (!places.has(at)) problem(`없는 화면 상태: ${at}(${path})`);
      for (const id of new Set([...seen.map((p) => p.probe), ...ids])) if (id && !probes.has(id)) problem(`없는 확인 조작: ${id}(${path})`);
    };
    for (const [path, e] of all('elements')) known(path, [...e.items, ...e.unstable]);
    for (const [path, p] of [...all('previews'), ...all('approved-check')]) known(path, p.conflicts.map((c) => c.foundIn), [...(p.entries ?? []).map((e) => e.probe), ...(p.combination?.probesSkipped ?? []).map((x) => x.id)]);
    for (const [path, r] of all('supplement')) known(path, [], r.probeChanges.map((c) => c.id));
    for (const [path, c] of all('preview-compare')) {
      known(path, [...c.entries.flatMap((e) => e.differences), ...c.sideEffects, ...c.derivedShifts, ...c.pixelChecks, ...c.skipped], c.entries.flatMap((e) => e.probes.map((p) => p.id)));
    }
  }],
  ['run', ['screen-plan.json', 'coverage.json'], (plan, c, problem) => {
    for (const u of c.unpressed) if (!plan.screens.some((s) => s.id === u.screen)) problem(`누르지 않은 요소의 화면이 없음: ${u.screen}`);
  }],
  ['previews', ['run.json'], (r, problem, all) => {
    for (const [path, v] of [...all('change-set'), ...all('previews')]) if (v.baseSha256 !== r.base?.sha256) problem(`기준 문서의 해시가 run.json 과 다름: ${path}`);
  }],
  ['previews', ['decisions-2.json', 'screen-plan.json'], (d, plan, problem, all) => {
    const targets = targetsOf(d), places = placesOf(plan), copies = all('copy').flatMap(([, c]) => c.entries.map((e) => e.id));
    const place = (path, p) => { if (!places.has(`${p.screen}:${p.state}`)) problem(`없는 화면 상태: ${p.screen}:${p.state}(${path})`); };
    for (const [path, c] of all('change-set')) {
      for (const x of c.items) if (!targets.get(x.item)?.decision.options.some((o) => o.id === x.option)) problem(`없는 항목이나 선택지: ${x.item} ${x.option}(${path})`);
      for (const id of c.requires) if (!targets.has(id)) problem(`없는 의존 항목: ${id}(${path})`);
      c.stateSteps.forEach((s) => place(path, s));
    }
    for (const [path, c] of [...all('change-set'), ...all('cross-probes')]) c.probes.forEach((p) => place(path, p.from));
    for (const [path, c] of all('cross-probes')) {
      const names = [...c.probes.flatMap((p) => p.items), ...c.candidates.flatMap((x) => [x.writer, x.reader])];
      for (const id of new Set(names)) if (!['base', DOC_ITEM].includes(id) && !targets.has(id)) problem(`없는 항목: ${id}(${path})`);
    }
    for (const [path, c] of [...all('change-set'), ...all('supplement')]) {
      for (const id of c.edits.flatMap((e) => e.copyIds)) if (!copies.includes(id)) problem(`copy.json 에 없는 문구: ${id}(${path})`);
    }
  }],
  ['previews', [], (problem, all) => {
    // A style that shows only on focus or hover needs a probe that enters that state.
    // For a record only the probes count that are replayed for its item: those of the approved sets, and the cross probes
    // among approved items.
    const cross = all('cross-probes').flatMap(([, c]) => c.probes), of = (probes, ids) => probes.filter((p) => p.items.some((id) => ids.includes(id)));
    const sets = all('change-set').map(([path, c]) => { const items = c.items.map((x) => x.item); return [path, c, [...c.probes, ...of(cross, items)]]; });
    const chosen = new Map(all('approval').filter(([, a]) => a.checkpoint === 2).flatMap(([, a]) => a.approvedItems.map((x) => [x.item, x.option])));
    const applied = all('change-set').filter(([, c]) => c.items.every((x) => chosen.get(x.item) === x.option)).flatMap(([, c]) => c.probes.map((p) => ({ ...p, items: c.items.map((x) => x.item) })));
    const replayed = [...applied, ...cross.filter((p) => p.items.every((id) => id === DOC_ITEM || chosen.has(id)))];
    const records = all('supplement').filter(([, s]) => s.active).map(([path, s]) => [path, s, of(replayed, [s.item])]);
    for (const [path, c, probes] of [...sets, ...records]) {
      const done = probes.flatMap((p) => p.steps.map((s) => s.do));
      for (const [pseudo, step] of [['focus', 'press'], ['hover', 'hover']]) {
        if (c.edits.some((e) => changesRule(e, pseudo)) && !done.includes(step)) problem(`:${pseudo} 편집에 ${step} 확인 조작이 없음: ${path}`);
      }
    }
  }],
  ['previews', ['previews.json', 'decisions-2.json', 'screen-plan.json'], (p, d, plan, problem) => {
    const targets = targetsOf(d), places = placesOf(plan);
    for (const e of p.entries) {
      if (!places.has(`${e.screen}:${e.state}`)) problem(`${e.id} 의 화면 상태가 없음: ${e.screen}:${e.state}`);
      for (const id of [...e.items, ...e.withDependencies, ...e.heldItems, ...e.boxes.map((b) => b.item)]) if (!targets.has(id)) problem(`${e.id} 의 항목이 없음: ${id}`);
    }
    for (const id of p.conflicts.flatMap((c) => c.items)) if (id !== DOC_ITEM && !targets.has(id)) problem(`충돌에 적은 항목이 없음: ${id}`);
    for (const x of d.decisions) for (const id of x.options.flatMap((o) => o.previewIds)) if (!p.entries.some((e) => e.id === id)) problem(`${x.id} 의 시안이 없음: ${id}`);
  }],
  ['previews', ['previews.json', 'decisions-2.json', 'items.json', 'screen-plan.json'], (p, d, v, plan, problem, all) => {
    const targets = targetsOf(d), wanted = [...targets].filter(([, t]) => t.action === 'implement').map(([id]) => id);
    if (!p.combination) { // the recommended set is not settled yet
      if (all('manifest').length) problem('권고 조합을 점검하지 않았는데 제시본이 있음');
      return;
    }
    const visual = v.items.filter((x) => x.display.final === 'visual');
    for (const x of v.items) if (!x.display.final) problem(`표시 유형을 확정하지 않은 항목: ${x.id}`);
    for (const x of visual) {
      const t = targets.get(x.id);
      if (!t || t.action === 'none') continue; // the recommendation keeps the screen as it is
      const e = p.entries.find((y) => y.kind !== 'combined' && y.items[0] === x.id && y.option === t.decision.pick);
      if (!e) problem(`시안도 없는 사유도 없는 항목: ${x.id}`);
      else if (e.status === 'missing' && t.action !== 'hold') problem(`시안이 없는데 보류가 아닌 항목: ${x.id}`);
      else if (e.status === 'combined-only' && t.action !== 'implement') problem(`모음 시안에 연결했는데 구현 대상이 아닌 항목: ${x.id}`);
    }
    if (!sameSet(p.combination.items.map((x) => x.item), wanted)) problem('점검한 조합의 항목이 구현할 항목과 다름');
    for (const x of p.combination.items) if (targets.get(x.item) && targets.get(x.item).decision.pick !== x.option) problem(`점검한 조합의 선택지가 권고와 다름: ${x.item} ${x.option}`);
    for (const e of p.entries.filter((y) => y.kind === 'combined')) if (!sameSet(e.items, wanted)) problem(`모음 시안의 항목이 구현할 항목과 다름: ${e.id}`);
    for (const at of placesOf(plan)) {
      const here = visual.filter((x) => `${x.screen}:${x.state}` === at && wanted.includes(x.id));
      const shown = p.entries.some((e) => e.kind === 'combined' && e.status === 'ready' && `${e.screen}:${e.state}` === at);
      if (here.length > 1 && !shown && !p.combination.combinedOmitted.some((x) => `${x.screen}:${x.state}` === at)) problem(`권고가 둘 이상인데 모음 시안도 빠졌다는 기록도 없는 상태: ${at}`);
    }
  }],
  ['previews', ['screen-plan.json'], (plan, problem, all) => {
    const places = placesOf(plan);
    for (const [path, x] of [...all('previews'), ...all('approved-check')]) {
      const c = x.combination;
      if (!c) continue;
      if (new Set(c.statesSkipped.map(placeKey)).size + c.statesChecked !== places.size) problem(`재생한 상태와 재생하지 않은 상태의 합이 전체 상태와 다름: ${path}`);
      for (const s of [...c.statesSkipped, ...c.combinedOmitted]) if (!places.has(placeKey(s))) problem(`없는 화면 상태: ${placeKey(s)}(${path})`);
      const chosen = new Map(c.items.map((i) => [i.item, i.option]));
      const single = all('change-set').filter(([, s]) => s.items.length === 1 && chosen.get(s.items[0].item) === s.items[0].option).flatMap(([, s]) => s.probes);
      const cross = all('cross-probes').filter(([p]) => path !== 'previews.json' || p.startsWith('previews/')).flatMap(([, s]) => s.probes.filter((p) => p.items.every((i) => i === DOC_ITEM || chosen.has(i))));
      const needed = new Set([...single, ...cross].map((p) => p.id));
      if (c.probesChecked + new Set(c.probesSkipped.map((p) => p.id).filter((id) => needed.has(id))).size < needed.size) problem(`재생하지 않은 확인 조작의 기록이 모자람: ${path}`);
    }
  }],
  ['previews', ['decisions-2.json', 'previews.json', 'manifest', 'approval-2.json'], (d, p, m, a, problem) => {
    if (m.presentedSha256 !== a.presentedSha256) problem('제시본과 승인 기록의 제시 해시가 다름');
    const targets = targetsOf(d);
    for (const x of a.approvedItems) {
      if (!targets.get(x.item)?.decision.options.some((o) => o.id === x.option)) problem(`승인한 항목이나 선택지가 없음: ${x.item} ${x.option}`);
      if (x.previewId && !p.entries.some((e) => e.id === x.previewId)) problem(`승인 기록의 시안이 없음: ${x.previewId}`);
    }
  }],
  ['previews', ['decisions-2.json', 'items.json', 'previews.json', 'approval-2.json'], (d, v, p, a, problem, all) => {
    // An answer that differs from the recommendation names each item or its decision in `changes`, one per entry.
    const targets = targetsOf(d), chosen = new Map(a.approvedItems.map((x) => [x.item, x.option]));
    const differs = [...targets].filter(([id, t]) => chosen.get(id) !== (t.action === 'implement' ? t.decision.pick : undefined));
    if (a.answer !== 'stopped' && a.sameAsRecommended !== !differs.length) problem('sameAsRecommended 가 권고와 비교한 결과와 다름');
    for (const [id, t] of a.answer === 'stopped' ? [] : differs) {
      if (a.answer === 'approved') problem(`권고대로 승인했는데 승인 목록이 기본 처리와 다름: ${id}`);
      else if (!a.changes.some((c) => [id, t.decision.id].includes(c.target)) && !a.heldByDependency.some((h) => h.item === id)) problem(`기본 처리와 다른데 답에 근거가 없음: ${id}`);
    }
    for (const x of a.approvedItems) {
      const e = p.entries.find((y) => y.kind !== 'combined' && y.items[0] === x.item && y.option === x.option);
      const visual = v.items.find((y) => y.id === x.item)?.display.final === 'visual';
      if (visual && (!e || e.status === 'missing') && !a.approvedWithoutPreview.includes(x.item)) problem(`시안 없이 승인한 표시가 없음: ${x.item}`);
    }
    for (const pair of clashesOf(chosen, targets)) problem(`함께 쓸 수 없는 선택지를 승인함: ${pair}`);
    const sets = all('change-set').map(([, c]) => c.items);
    for (const x of a.approvedItems) if (x.appliedBy === 'change-set' && !sets.some((s) => s.length === 1 && s[0].item === x.item && s[0].option === x.option)) problem(`승인한 항목의 변경 묶음 파일이 없음: ${x.item} ${x.option}`);
    for (const c of a.approvedCombos) if (!sets.some((s) => sameSet(s.map((x) => x.item), c.items) && s.every((x) => chosen.get(x.item) === x.option))) problem(`승인한 조합의 변경 묶음 파일이 없음: ${c.items.join(', ')}`);
  }],
  ['modify', ['items.json', 'approval-2.json'], (v, a, problem) => {
    const approved = a.approvedItems.map((x) => x.item);
    for (const x of v.items.filter((y) => approved.includes(y.id))) for (const id of x.dependsOn) if (!approved.includes(id)) problem(`의존 대상 ${id} 을 승인하지 않았는데 ${x.id} 을 승인함`);
  }],
  ['modify', ['approval-2.json', 'status.json'], (a, s, problem, all) => {
    const records = all('supplement'), approved = a.approvedItems.map((x) => x.item);
    const seqs = (reasons) => records.filter(([, r]) => reasons.includes(r.reason)).map(([, r]) => r.seq);
    uniqueBy(records, ([, r]) => r.seq, problem, '보완 기록의 순번');
    if (Math.max(0, ...seqs(APPROVAL_REASONS)) > Math.min(Infinity, ...seqs(QUALITY_REASONS))) problem('승인 내용 기록이 품질 보완 기록보다 뒤에 있음');
    for (const x of a.approvedItems) {
      const own = records.map(([, r]) => r).filter((r) => r.active && r.item === x.item);
      if (s.items[x.item]?.status === 'unresolved') continue;
      // An item applied by supplement always has a reason, so this also covers one without any record.
      for (const reason of x.requiredReasons) if (!own.some((r) => r.reason === reason)) problem(`${x.item} 에 필요한 승인 내용 기록이 없음: ${reason}`);
    }
    for (const [path, r] of records) {
      if (Number.parseInt(path.split('/').at(-1), 10) !== r.seq) problem(`파일 이름과 순번이 다름: ${path}`);
      if (r.active && r.item !== DOC_ITEM && !approved.includes(r.item)) problem(`승인하지 않은 항목의 보완 기록: ${path}`);
    }
    for (const x of approved) if (['rejected', 'deferred'].includes(s.items[x]?.status)) problem(`거절하거나 보류한 항목이 승인 목록에 있음: ${x}`);
  }],
  ['modify', ['items.json'], (v, problem, all) => {
    const known = [DOC_ITEM, ...v.items.map((x) => x.id)];
    const named = [...all('status').flatMap(([p, s]) => Object.keys(s.items).map((id) => [p, id])),
      ...all('supplement').map(([p, s]) => [p, s.item]), ...all('after-plan').flatMap(([p, s]) => s.states.filter((x) => x.item).map((x) => [p, x.item])),
      ...all('spec').flatMap(([p, s]) => s.states.flatMap((x) => [...x.cur.boxes, ...(x.aft?.boxes ?? [])]).map((b) => [p, b.item])),
      ...all('diff-catalog').flatMap(([p, s]) => s.entries.map((x) => [p, x.item])), ...all('preview-compare').flatMap(([p, s]) => s.entries.map((x) => [p, x.item])),
      ...all('recheck').flatMap(([p, s]) => s.checks.map((x) => [p, x.item]))];
    for (const line of new Set(named.filter(([, id]) => !known.includes(id)).map(([p, id]) => `없는 항목: ${id}(${p})`))) problem(line);
  }],
  ['modify', ['screen-plan.json', 'after-plan.json'], (plan, a, problem, all) => {
    const places = placesOf(plan), planned = new Set(a.states.map((s) => `${s.screen}:${s.key}`));
    for (const s of a.states) if (places.has(`${s.screen}:${s.key}`) !== (s.origin === 'existing')) problem(`origin 이 화면 목록과 맞지 않음: ${s.screen}:${s.key}`);
    for (const [path, s] of all('spec')) for (const x of s.states) {
      const at = `${s.id}:${x.key}`;
      if (!places.has(at) && !planned.has(at)) problem(`없는 화면 상태: ${at}(${path})`);
    }
  }],
  ['compare', ['preview-compare.json'], (c, problem, all) => {
    const records = new Map(all('supplement').map(([, r]) => [r.seq, r]));
    const entryIds = all('previews').flatMap(([, p]) => p.entries.map((e) => e.id));
    for (const e of c.entries) if (e.previewId && !entryIds.includes(e.previewId)) problem(`비교한 시안이 없음: ${e.previewId}`);
    // An area that changes by itself is seen by the capture of one of the two pages of a pair.
    const pages = { 'preview-approved': /^(previews\/elements\/|modify\/approved-elements\.json$)/, 'approved-final': /^(modify\/approved-elements|shots\/aft\/elements)\.json$/ };
    const shaky = (x) => all('elements').some(([path, e]) => pages[x.pair].test(path) && e.unstable.some((u) => u.screen === x.screen && u.state === x.state));
    for (const x of [...c.entries.flatMap((e) => e.differences), ...c.sideEffects]) {
      if (x.cause.code === 'unstable' && x.verdict === 'expected' && !x.derivedFrom && !shaky(x)) problem(`흔들리는 영역의 기록이 없는데 허용함: ${placeKey(x)} ${x.selector} ${x.property}`);
      if (x.cause.seq === null) continue;
      const r = records.get(x.cause.seq);
      if (!r) { problem(`원인으로 적은 보완 기록이 없음: ${x.cause.seq}`); continue; }
      if (!r.active) problem(`뺀 보완 기록을 원인으로 적음: ${x.cause.seq} ${x.selector} ${x.property}`);
      const code = APPROVAL_REASONS.includes(r.reason) ? 'approval-record' : 'quality-record', at = x.probe ?? `${x.screen}:${x.state}`;
      if (![code, 'unknown'].includes(x.cause.code)) problem(`원인 기록의 부류와 원인 코드가 다름: ${x.cause.seq} ${x.cause.code}`);
      const declares = (i) => i.selector === x.selector && i.property === x.property && (i.states.includes('*') || i.states.includes(at))
        && (i.from === null || i.from === x.before) && (i.to === null || i.to === x.after);
      if (x.declared && !x.derivedFrom && !r.intendedDiffs.some(declares)) problem(`원인 기록이 선언하지 않은 차이를 declared 로 적음: ${x.cause.seq} ${x.selector} ${x.property}`);
      if (r.reason === 'document' && x.verdict === 'expected') problem(`문서 제목용 기록이 화면 요소를 바꿨는데 허용함: ${x.cause.seq} ${x.selector} ${x.property}`);
      if (!x.derivedFrom && x.verdict === 'expected' && r.author === x.review.reviewer) problem(`보완 기록의 작성자가 스스로 인정함: ${x.cause.seq}`);
    }
    const inactive = [...records.values()].filter((r) => !r.active).map((r) => r.seq);
    if (!sameSet(inactive, c.removedRecords.map((r) => r.seq))) problem('뺀 보완 기록과 removedRecords 가 다름');
    for (const [path, s] of all('spec')) if (s.states.some((x) => x.aft && x.aft.source.sha256 !== c.modifySha256)) problem(`비교한 개선본과 다른 문서의 캡처: ${path}`);
  }],
  // Only screens that have their slides already: before they are written this says nothing.
  ['briefing', ['screen-plan.json', 'after-plan.json', 'opinions.json', 'items.json'], (plan, after, o, v, problem, all) => {
    for (const [path, { slides: list }] of all('briefing')) {
      const id = path.slice(9, -5), screen = plan.screens.find((s) => s.id === id);
      if (!screen) { problem(`${path}: 없는 화면의 장`); continue; }
      const own = after.states.filter((s) => s.screen === id), added = own.filter((s) => s.origin === 'new').map((s) => s.key), ways = own.filter((s) => s.origin === 'existing' && s.aftSteps.length).map((s) => s.key);
      const replaced = own.filter((s) => ways.includes(s.key) && s.originalReplay === 'intended-change').map((s) => s.key); // the current steps do not lead there any more
      const keys = [...screen.states.map((s) => s.key), ...added], notImproved = all('spec').filter(([, s]) => s.id === id).flatMap(([, s]) => s.states.filter((x) => !x.aft).map((x) => x.key));
      list.forEach((s, i) => {
        const say = (message) => problem(`${path} ${i + 1}번째 장: ${message}`), opinion = o.opinions.find((x) => x.id === s.opinion);
        if (!keys.includes(s.state)) say(`없는 상태: ${s.state}`);
        if (s.opinion && !opinion) say(`없는 의견: ${s.opinion}`);
        if (opinion && (opinion.screen !== id || opinion.state !== s.state)) say(`${s.opinion} 은 ${opinion.screen}:${opinion.state} 를 보고 쓴 의견임`);
        for (const x of s.items) if (!v.items.some((y) => y.id === x)) say(`없는 항목: ${x}`);
        if (s.aftBy && !ways.includes(s.state)) say('개선 화면만의 동작이 없는 상태임. aftBy 를 비움');
        if (!s.aftBy && replaced.includes(s.state) && !notImproved.includes(s.state)) say('개선 화면에서는 원래 동작으로 들어갈 수 없는 상태임. aftBy 를 "review" 로 적음');
        const cur = s.cur.length > 0, aft = s.aft.length > 0, onlyAft = aft && added.includes(s.state); // a new state may show what the current page lacks
        if (['screen-wide', 'route-mismatch', 'not-found'].includes(opinion?.verdict)) { if (cur || aft) say('자리를 정하지 못한 의견임. cur 와 aft 를 비움'); return; }
        if (opinion?.verdict === 'confirmed' && opinion.selector && !cur && !onlyAft) say('의견이 가리킨 자리를 cur 에 적음');
        else if (notImproved.includes(s.state)) { if (aft) say('개선 화면이 없는 상태임. aft 를 비움'); } else if (cur !== aft && !onlyAft) say('cur 와 aft 를 함께 적거나 함께 비움');
      });
      for (const { id: opinion } of o.opinions.filter((x) => x.screen === id)) {
        const at = list.flatMap((s, i) => (s.opinion === opinion ? [i + 1] : []));
        if (at.length !== 1) problem(`${path}: ${opinion} 의 장이 ${at.length}개임${at.length ? `(${at.join(', ')}번째)` : ''}. 하나여야 함`);
      }
      for (const key of keys) if (!list.some((s) => s.state === key)) problem(`${path}: 장이 없는 상태: ${key}`);
      for (const key of ways) if (!list.some((s) => s.state === key && s.aftBy)) problem(`${path}: aftBy 가 "review" 인 장이 없는 상태: ${key}`);
    }
  }],
];

/** What a finished run must have. A missing file is reported by its path, so its rules are left out here. */
function unfinished(docs, one) {
  const out = FILES.filter(([re, , required]) => required && ![...docs.keys()].some((p) => re.test(p))).map(([re]) => `${re.source.replace('\\d{2,}', 'xx').replace(/[\\^$]/g, '')}: 파일이 없음`);
  const [run, items, previews, approval, compare] = ['run.json', 'items.json', 'previews.json', 'approval-2.json', 'preview-compare.json'].map(one);
  if (run && !(run.checkpoints.length === 2 && run.checkpoints.every((c) => c.closedAt))) out.push('run.json: 두 확인의 답이 모두 있어야 함');
  const open = run ? PHASES.filter((p) => p !== 'finish' && !['done', 'skipped'].includes(run.phases[p].status)) : []; // finish runs this check
  if (open.length) out.push(`run.json: 끝나지 않은 단계: ${open.join(', ')}`);
  if (approval && compare) for (const { item } of approval.approvedItems) if (!compare.entries.some((e) => e.item === item)) out.push(`preview-compare.json: 승인한 항목의 비교 기록이 없음: ${item}`);
  if (items && previews) { // previews of every kind are counted
    const shown = (type) => items.items.filter((x) => x.display.final === type).length, made = (status) => previews.entries.filter((e) => e.status === status).length;
    const real = { visual: shown('visual'), wording: shown('wording'), ready: made('ready'), combinedOnly: made('combined-only'), noVisibleChange: made('no-visible-change'), missing: made('missing') };
    for (const [k, n] of Object.entries(real)) if (previews.counts[k] !== n) out.push(`previews.json: counts.${k} 이 실제 수와 다름: ${previews.counts[k]}, 실제 ${n}`);
  }
  return out;
}

/** Problems of loaded documents. `groups` limits the rules between documents, `only` the documents checked alone. */
export function checkDocs(docs, { groups = null, only = null, complete = false } = {}) {
  const out = [], broken = new Set();
  for (const [path, d] of docs) {
    const problems = d.value === undefined ? ['$: 올바른 JSON 이 아님'] : validate(d.kind, d.value);
    const n = /^(?:decisions|approval)-([12])\.json$/.exec(path)?.[1];
    if (!problems.length && n && d.value.checkpoint !== Number(n)) problems.push('$.checkpoint: 파일 이름의 번호와 다름');
    if (problems.length) broken.add(path);
    if (!only || only.includes(path)) for (const p of problems) out.push(`${path} ${p}`);
  }
  const sound = [...docs].filter(([path]) => !broken.has(path)); // a rule reads only documents that follow their contract
  const all = (kind) => sound.filter(([, d]) => d.kind === kind).map(([path, d]) => [path, d.value]);
  const one = (name) => sound.find(([path, d]) => path === name || d.kind === name)?.[1].value;
  for (const [group, needs, rule] of RULES) {
    const values = needs.map(one);
    if ((groups && !groups.includes(group)) || values.includes(undefined)) continue;
    rule(...values, (msg) => out.push(`${needs.join(', ') || group}: ${msg}`), all);
  }
  if (!groups) {
    for (const e of one('previews.json')?.entries ?? []) {
      if (e.elements && docs.get(e.elements.file)?.sha256 !== e.elements.sha256) out.push(`previews.json: ${e.id} 의 측정값이 없거나 바뀜: ${e.elements.file}`);
      // The picture of a combined-only item is left out, its own measurement is not.
      if (e.status === 'combined-only' && !docs.has(`previews/elements/single-${e.items[0]}.json`)) out.push(`previews.json: ${e.id} 의 단독 측정값이 없음: ${e.items[0]}`);
    }
  }
  if (complete) out.push(...unfinished(docs, one));
  return out;
}

export const checkRun = (runDir, options) => checkDocs(loadRun(runDir), options);

// ---------- pf.mjs opinions check, items check ----------

function checkCommand({ files, groups, extra }) {
  return async ({ positionals, options, cwd, stdout, stderr }) => {
    if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
    const runDir = resolveRun({ options, cwd });
    for (const f of files) if (!existsSync(join(runDir, f))) throw new PfError(`검사할 파일이 없음: ${f}`, 2);
    assertInputUnchanged(readRun(runDir));
    const problems = checkRun(runDir, { groups, only: files });
    if (problems.length) {
      stderr.write(`${problems.map((p) => `실패: ${p}`).join('\n')}\n검사 실패 ${problems.length}건\n`);
      return 1;
    }
    stdout.write(`통과: ${files.join(', ')}\n`);
    return extra ? extra(runDir, options, stdout) : 0;
  };
}

function freezeOpinions(runDir, options, stdout) {
  if (!options.freeze) return 0;
  const file = join(runDir, 'opinions.json'), value = readJson(file);
  if (value.opinions.some((o) => !o.verdict)) throw new PfError('판정이 없는 의견이 있어 동결하지 못함');
  value.frozenSha256 = hashJson(value.opinions);
  writeJson(file, value);
  stdout.write(`의견 동결: ${value.frozenSha256}\n`);
  return 0;
}

const RUN_OPTION = { run: { type: 'string' } };
export const commands = {
  'opinions check': {
    usage: '[--run <실행 폴더>] [--freeze]',
    options: { ...RUN_OPTION, freeze: { type: 'boolean' } },
    run: checkCommand({ files: ['screen-plan.json', 'elements.json', 'panel.json', 'assignments.json', 'opinions.json'], groups: ['opinions'], extra: freezeOpinions }),
  },
  'items check': {
    usage: '[--run <실행 폴더>]',
    options: RUN_OPTION,
    run: checkCommand({ files: ['screen-plan.json', 'elements.json', 'opinions.json', 'items.json', 'decisions-2.json'], groups: ['items'] }),
  },
};
