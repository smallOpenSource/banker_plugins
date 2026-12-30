// plan.mjs - 조작표 파일(plan.json)을 읽어 꼴을 보고, 화면의 안내에 견줘 빠진 줄을 찾음
import fs from 'node:fs';
import { isAgain, readGuide, saysEnd, saysKey } from './guide.mjs';
import { DEVICES, keyOf, kindOf, lengthOf } from './player.mjs';

const ROW = ['n', 'device', 'kind', 'guide', 'do', 'more', 'prep', 'at', 'secs', 'expect', 'code', 'before', 'after', 'verdict', 'because', 'frame', 'saw', 'other', 'again'];
const TOP = ['guide', 'rows', 'skip', 'noStart', 'enter', 'settle', 'looks'];
const KINDS = ['start', 'move', 'score'];
const LOOK = ['device', 'screen', 'kind', 'at', 'saw', 'code', 'again'];
/** 화면에서 본 것의 종류와 결함으로 세는지. 글자 내용은 작은 글자를 잘못 읽은 것일 수 있어 세지 않고 확인할 것으로 적음 */
export const LOOKS = { '깨짐': true, '겹침': true, '잘림': true, '빈 그림': true, '그 밖': true, '글자 내용': false };
export const VERDICTS = ['됨', '결함', '확인하지 못함'];

export const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
export const filled = (v) => typeof v === 'string' && v.trim() !== '';
// 까닭 칸에 적어도 까닭이 아닌 말("없음", "-", "N/A"). 빈 칸과 같게 봄. 뜻이 있는 글("상태 파일이 없음")은 까닭임
const NOTHING = /^(?:(?:해당(?: ?사항)?[이은]? ?)?없(?:음|었음|습니다|다)|none|no|n\/?a|not applicable|null|nothing|false|[-–—]*)$/i;
export const isReason = (v) => !NOTHING.test(String(v ?? '').trim().replace(/[\s.!]+$/, ''));
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// PowerShell 5.1 의 > 와 Out-File 은 UTF-16 으로 씀
function decode(bytes) {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe;
  return bytes.toString(wide ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '');
}
export function readPlan(file) {
  const text = decode(fs.readFileSync(file));
  let plan;
  try { plan = JSON.parse(text); } catch (e) {
    const at = /position (\d+)/.exec(e.message);
    throw new Error('조작표가 올바른 JSON 이 아님' + (at ? ' (' + text.slice(0, Number(at[1])).split('\n').length + '번째 줄 근처)' : '') + ': ' + e.message);
  }
  if (!isObject(plan)) throw new Error('조작표는 {"guide": [...], "rows": [...]} 꼴이어야 함');
  return { ...plan, guide: list(plan.guide), rows: list(plan.rows), skip: list(plan.skip), looks: list(plan.looks), enter: plan.enter || {} };
}

// ---------- 부르는 말 ----------

const KEY_NAMES = { ArrowLeft: '왼쪽 키(ArrowLeft)', ArrowRight: '오른쪽 키(ArrowRight)', ArrowUp: '위쪽 키(ArrowUp)', ArrowDown: '아래쪽 키(ArrowDown)', Space: 'Space 키', Enter: 'Enter 키' };
const spot = (p) => '(' + Math.round(p[0]) + ', ' + Math.round(p[1]) + ')';
const seconds = (ms) => (ms / 1000).toFixed(2).replace(/0$/, '') + '초';
/** 조작 하나를 말로 */
export function actName(act, device) {
  const kind = kindOf(act), ms = seconds(lengthOf(act));
  if (kind === 'tap') return (device === 'phone' ? '탭 ' : '클릭 ') + spot(act.tap) + ' ' + ms;
  if (kind === 'key') return (KEY_NAMES[act.key] || act.key + ' 키') + ' ' + ms + ' 누름';
  if (kind === 'drag') return '끌기 ' + act.drag.map(spot).join('에서 ') + '까지 ' + ms;
  if (kind === 'play') return '놀아 보기';
  return '아무것도 누르지 않고 기다림';
}
/** 조작의 이름만. 자리와 시간은 뺌 */
export function shortName(act, device) {
  const kind = kindOf(act);
  return kind === 'tap' ? (device === 'phone' ? '탭' : '클릭') : kind === 'key' ? KEY_NAMES[act.key] || act.key + ' 키' : kind === 'drag' ? '끌기' : '기다리기';
}
export const wayName = (way, device) => list(way).map((a) => actName(a, device)).join(', ');

// ---------- 꼴 ----------

const inside = (p, { width, height }) => Array.isArray(p) && p.length === 2 && p[0] >= 0 && p[1] >= 0 && p[0] < width && p[1] < height;
const ACTS = {
  tap: (v, d) => (inside(v, d) ? '' : 'tap 은 화면 안의 [x, y] (' + d.width + 'x' + d.height + ')'),
  drag: (v, d) => (Array.isArray(v) && v.length > 1 && v.every((p) => inside(p, d)) ? '' : 'drag 는 화면 안의 [[x, y], [x, y]] (' + d.width + 'x' + d.height + ')'),
  key: (v) => (keyOf(String(v)) ? '' : '모르는 키 ' + v + '. Space, Enter, ArrowLeft, KeyA, Digit1 처럼 KeyboardEvent.code 로 적음'),
  wait: () => ''
};
function actProblem(act, device) {
  if (!isObject(act)) return 'do 는 {"tap": [x, y]}, {"key": "ArrowLeft"}, {"drag": [[x, y], [x, y]]}, {"wait": true} 가운데 하나';
  const named = Object.keys(ACTS).filter((k) => Object.hasOwn(act, k)), odd = Object.keys(act).filter((k) => k !== 'ms' && named.indexOf(k) < 0);
  if (named.length !== 1 || odd.length) return 'do 에는 tap, key, drag, wait 가운데 하나와 ms 만 적음. 조작이 둘이면 줄을 나눔';
  if (act.ms !== undefined && !(act.ms >= 20 && act.ms <= 10000)) return 'ms 는 20 에서 10000';
  return ACTS[named[0]](act[named[0]], DEVICES[device]);
}
function insideBox(at, { width, height }) {
  const [x, y, w, h] = list(at);
  return x >= 0 && y >= 0 && w >= 8 && h >= 8 && x + w <= width && y + h <= height;
}
function scoreShape(r, plan) {
  const out = [], ends = saysEnd(plan.guide[r.guide - 1] || '');
  if (!(r.at === undefined && ends) && !insideBox(r.at, DEVICES[r.device])) out.push('at 은 게임 화면 그림의 눈금으로 읽은 숫자 자리 [x, y, 너비, 높이]');
  if (r.secs !== undefined && !(r.secs >= 10 && r.secs <= 30)) out.push('secs 는 10 에서 30');
  return out;
}
/** 스크립트가 알아서 노는 방법. 점수 줄에만 적음 */
export const isPlay = (way) => isObject(way) && way.play === true && Object.keys(way).length === 1;
export const playsIn = (row) => [row.do, ...list(row.more)].some(isPlay);
const sameAct = (a, b) => kindOf(a) === kindOf(b) && a.key === b.key;
function actsShape(r) {
  const score = r.kind === 'score', acts = [r.do, ...list(r.more)].filter((w) => !(score && isPlay(w))).flatMap((w) => (Array.isArray(w) && score ? w : [w]));
  const out = acts.concat(list(r.prep)).map((a) => actProblem(a, r.device)).filter(Boolean);
  if (out.length) return out;
  if (r.device === 'phone' && acts.some((a) => kindOf(a) === 'key')) out.push('휴대폰에는 키보드가 없음. 키는 device 가 pc 인 줄에 적음');
  if (!score && !acts.every((a) => sameAct(a, r.do))) out.push('more 는 do 와 같은 조작의 다른 자리나 시간만 적음. 안내에 있는 다른 키와 다른 입력은 저마다 줄을 나눔. 안내에 없는 키는 줄로 만들지 말고 more 에서 지움(예: 안내가 "왼쪽, 오른쪽 키" 면 ArrowRight 는 새 줄로, KeyA 는 지움)');
  return !score && isObject(r.do) && Object.hasOwn(r.do, 'wait') ? out.concat('기다리기만 하는 줄은 kind 가 score 일 때만') : out;
}
const BEGINS = ['Space', 'Enter'];
/** 안내가 그 키를 말하는지 { said: true | false | null(안내에서 키를 읽지 못함), at: 그 키를 말한 안내의 번호 }. 줄이 적은 안내가 가르면 그것으로, 아니면 모든 안내로 봄. 조작 없이 점수나 이기고 지는 것만 말한 안내는 뺌 */
export function keySaid(key, row, plan) {
  const all = plan.guide.map((text, i) => ({ n: i + 1, text: String(text ?? '') })).map((l) => ({ ...l, said: saysKey(l.text, key) })).filter((l) => l.said !== null || !isRule(l.text));
  const own = all.find((l) => l.n === row.guide), at = all.filter((l) => l.said).map((l) => l.n)[0];
  if (own && own.said !== null) return { said: own.said, at };
  return { said: at ? true : own || !all.length || all.some((l) => l.said === null) ? null : false, at };
}
/** 조작 줄에 적은, 안내에 없는 키. 시작 키를 찾으려고 눌러 보는 Space 와 Enter 는 받음 */
function keyProblems(r, plan) {
  const keys = r.device === 'pc' && r.kind !== 'score' ? [...new Set([r.do, ...list(r.more)].map((a) => isObject(a) && a.key).filter(Boolean))] : [];
  return keys.filter((k) => !(r.kind === 'start' && BEGINS.includes(k))).map((k) => [k, keySaid(k, r, plan)]).filter(([, { said }]) => said === false).map(([k, { at }]) => {
    const own = plan.guide[r.guide - 1], where = k + ' 는 안내' + (own ? ' ' + r.guide + '번 "' + own + '"' : '') + '에 없는 키. ';
    if (at) return where + '안내 ' + at + '번이 말한 키이니 guide 를 ' + at + ' 로 고침';
    return where + '눌러서 되지 않아도 결함이 아니니 ' + (k === r.do?.key ? '이 줄을 지움' : 'more 에서 지움') + '. "왼쪽" 같은 방향 말은 화살표 키이고, 글자 키는 안내가 WASD 나 그 글자를 적은 때만 줄로 만듦. 화면이나 사용자가 그 키를 말했는데 guide 에 빠졌으면 그 글을 그대로 더함';
  });
}
function rowProblems(r, i, plan, devices) {
  if (!isObject(r)) return ['rows 의 ' + (i + 1) + '번째가 객체가 아님'];
  const odd = Object.keys(r).filter((k) => ROW.indexOf(k) < 0), out = [
    [odd.length, '모르는 칸 ' + odd.join(', ') + '. 쓸 수 있는 칸: ' + ROW.join(', ')],
    [!Number.isInteger(r.n), 'n(줄 번호)은 정수'],
    [KINDS.indexOf(r.kind) < 0, 'kind 는 start(시작), move(움직임과 그 밖의 조작), score(점수나 목숨이 바뀌는 행동) 가운데 하나'],
    [!filled(r.expect), 'expect(안내가 말한 변화)가 비어 있음'],
    [r.guide !== undefined && !(Number.isInteger(r.guide) && plan.guide[r.guide - 1] !== undefined), 'guide 는 guide 목록의 차례(1 에서 ' + plan.guide.length + ')'],
    [devices.indexOf(r.device) < 0, 'device 는 ' + devices.join(', ') + ' 가운데 하나']
  ].filter(([wrong]) => wrong).map(([, text]) => text);
  if (devices.indexOf(r.device) < 0) return out;
  return out.concat(actsShape(r), keyProblems(r, plan), r.kind === 'score' ? scoreShape(r, plan) : []);
}
// 낱말을 놓고 오타인지 따지는 말. 종류를 잘못 적어 결함으로 세는 것을 막는 덧댐
const SPELLING = /오타|오탈자|맞춤법|철자|띄어쓰기|\btypo|spelling|misspel/i;
function lookProblems(l, plan, devices) {
  if (!isObject(l)) return ['{"device", "screen", "kind", "at", "saw"} 꼴의 객체여야 함'];
  const odd = Object.keys(l).filter((k) => LOOK.indexOf(k) < 0), kinds = Object.keys(LOOKS), row = plan.rows.find((r) => isObject(r) && r.n === l.screen);
  return [
    [odd.length, '모르는 칸 ' + odd.join(', ') + '. 쓸 수 있는 칸: ' + LOOK.join(', ')],
    [devices.indexOf(l.device) < 0, 'device 는 ' + devices.join(', ') + ' 가운데 하나'],
    [kinds.indexOf(l.kind) < 0, 'kind 는 ' + kinds.join(', ') + ' 가운데 하나. 오타나 맞춤법처럼 글자를 무엇으로 읽었는지의 문제는 글자 내용'],
    [l.screen !== 'title' && l.screen !== 'play' && !(row && row.kind !== 'score' && row.device === l.device), 'screen 은 "title"(처음 화면), "play"(게임 화면), 그 기기의 start 나 move 줄 번호(그 조작 뒤의 화면) 가운데 하나'],
    [devices.indexOf(l.device) >= 0 && !insideBox(l.at, DEVICES[l.device]), 'at 은 그 자리를 처음 화면이나 게임 화면 그림의 눈금으로 읽은 [x, y, 너비, 높이]'],
    [!filled(l.saw), 'saw(본 것)가 비어 있음'],
    [LOOKS[l.kind] && SPELLING.test(l.saw), '글자를 무엇으로 읽었는지의 문제는 kind 를 글자 내용 으로 적음']
  ].filter(([wrong]) => wrong).map(([, text]) => text);
}
// 숫자의 이름만 있는 글("점수 0", "BEST SCORE"). 규칙을 말한 안내가 아님
const LABEL = /^[^\p{L}\d]*(?:(?:최고|현재|내|남은|best|high|your|my)\s*)?(?:점수|목숨|생명|체력|score|points?|life|lives|hp)[^\p{L}]*$/iu;
/** 안내가 약속한 규칙(점수, 목숨, 이기고 지는 조건) */
export const isRule = (text) => filled(text) && !LABEL.test(text) && (SCORE.test(text) || saysEnd(text));
function skipProblems(plan) {
  return plan.skip.flatMap((s) => {
    if (isObject(s) && !isReason(s.why)) return ['skip 의 안내 ' + s.guide + ': why 에 까닭이 없음(적은 값: "' + (s.why ?? '') + '"). 그 안내를 왜 해 볼 수 없는지 적음(예: 제목 글자라 누를 조작이 없음, 점수가 없는 게임). 해 볼 수 있으면 skip 에서 지우고 run 을 다시 실행하면 적을 줄을 알려 줌'];
    const n = isObject(s) ? s.guide : 0, at = n === 'score' ? plan.guide.findIndex((t) => isRule(t) && SCORE.test(t)) : isRule(plan.guide[n - 1]) ? n - 1 : -1;
    return at < 0 ? [] : ['skip 에 적을 수 없음: 안내 ' + (at + 1) + '번 "' + plan.guide[at] + '" 은 점수, 목숨, 이기고 지는 규칙이라 놀아 보기 전에는 넘기지 않음. 자리를 맞추는 조작은 score 줄의 "do": {"play": true} 가 대신 함. skip 에서 지우고 run 을 다시 실행하면 적을 줄을 알려 줌'];
  });
}
export function planProblems(plan, devices) {
  const odd = Object.keys(plan).filter((k) => TOP.indexOf(k) < 0), ns = plan.rows.map((r) => r && r.n), out = [];
  if (odd.length) out.push('모르는 이름 ' + odd.join(', ') + '. 쓸 수 있는 이름: ' + TOP.join(', '));
  if (!plan.guide.every(filled)) out.push('guide 는 화면에 적힌 안내를 한 줄씩 옮긴 글의 목록');
  const twice = ns.filter((n, i) => ns.indexOf(n) !== i);
  if (twice.length) out.push('줄 번호가 겹침: ' + twice.join(', '));
  for (const [d, act] of Object.entries(plan.enter)) {
    const wrong = devices.indexOf(d) < 0 ? ['이름은 기기(' + devices.join(', ') + ')'] : list(act).map((a) => actProblem(a, d)).filter(Boolean);
    out.push(...wrong.map((p) => 'enter.' + d + ': ' + p));
  }
  if (plan.settle !== undefined && !(plan.settle >= 0 && plan.settle <= 20000)) out.push('settle 은 0 에서 20000');
  plan.looks.forEach((l, i) => out.push(...lookProblems(l, plan, devices).map((p) => 'looks 의 ' + (i + 1) + '번째: ' + p)));
  return out.concat(skipProblems(plan), plan.rows.flatMap((r, i) => rowProblems(r, i, plan, devices).map((p) => (r && r.n ? r.n + '번 줄: ' : '') + p)));
}

// ---------- 빠진 줄 ----------

const SCORE = /점수|\d\s*점|목숨|생명|체력|\bscore|\bpoints?\b|\blife\b|\blives\b|\bHP\b/i;
const has = (row, kind) => isObject(row.do) && Object.hasOwn(row.do, kind);
const pressing = (row, keys) => row.device === 'pc' && isObject(row.do) && keys.indexOf(row.do.key) >= 0;
/** 안내의 줄마다 { n, text, clauses, rest, act } */
const readAll = (plan) => plan.guide.map((text, i) => ({ n: i + 1, text, ...readGuide(text) }));
/** 시작을 말하는 듯하나 어느 조작인지 확실하지 않음. "PRESS SPACE" 처럼 무엇이 되는지 적지 않은 것도 */
const maybeStart = (c) => (c.act === 'start' && (!c.sure || !(c.keys.length || c.any || c.tap))) || (!c.act && (c.any || c.keys.some((k) => BEGINS.indexOf(k) >= 0)));

function startWants(plan, devices) {
  if (plan.noStart) return [];
  const all = readAll(plan).flatMap((l) => (l.clauses.length ? l.clauses : [{ act: l.act, sure: true, keys: [], tap: true }]).map((c) => ({ ...c, n: l.n })));
  const sure = all.filter((c) => c.act === 'start' && c.sure && !maybeStart(c)), vague = all.find(maybeStart), at = (sure[0] || vague || {}).n;
  const keys = [...new Set(sure.flatMap((c) => c.keys.concat(c.any ? 'Space' : [])))], click = sure.some((c) => c.tap && !c.phoneOnly);
  const wants = devices.filter((d) => d === 'phone' || click || (!keys.length && !vague)).map((d) => ({
    what: DEVICES[d].name + '에서 ' + (d === 'phone' ? '탭' : '클릭') + '으로 시작', ok: (r) => r.kind === 'start' && r.device === d && has(r, 'tap'),
    row: { device: d, kind: 'start', guide: at, do: { tap: [DEVICES[d].width / 2, DEVICES[d].height / 2] }, expect: '게임이 시작됨' }
  }));
  if (devices.indexOf('pc') < 0) return wants;
  if (!keys.length && !click && vague) wants.push({ what: 'PC에서 시작', ok: (r) => r.kind === 'start' && r.device === 'pc', row: { device: 'pc', kind: 'start', guide: at, do: '<안내 ' + at + '번에 적힌 시작 조작>', expect: '게임이 시작됨' } });
  return wants.concat(keys.map((k) => ({
    what: 'PC에서 ' + k + ' 로 시작', ok: (r) => r.kind === 'start' && pressing(r, [k]),
    row: { device: 'pc', kind: 'start', guide: sure.find((c) => c.any || c.keys.indexOf(k) >= 0).n, do: { key: k, ms: 250 }, expect: '게임이 시작됨' }
  })));
}
/** 조작 하나가 요구하는 줄. 뜻을 적지 않은 키는 시작 줄로도 채움 */
function clauseWants(c, n, devices) {
  if (!c.sure || c.act === 'start') return [];
  const pc = devices.indexOf('pc') >= 0, free = (r) => !c.act || r.kind !== 'start', move = { kind: 'move', guide: n };
  const keys = c.keys.filter((k) => c.act || BEGINS.indexOf(k) < 0);
  return [...(pc ? c.dirs : []).map((d) => ({ what: 'PC에서 ' + d.name + ' 키', ok: (r) => free(r) && pressing(r, d.keys), row: { device: 'pc', ...move, do: { key: d.key, ms: 800 }, expect: c.text + ' (' + d.name + ')' } })),
    ...(pc ? keys : []).map((k) => ({ what: 'PC에서 ' + k + ' 키', ok: (r) => free(r) && pressing(r, [k]), row: { device: 'pc', ...move, do: { key: k, ms: 250 }, expect: c.text } })),
    ...(c.drag ? devices : []).map((d) => ({ what: DEVICES[d].name + '에서 끌기', ok: (r) => r.device === d && has(r, 'drag'), row: { device: d, ...move, do: { drag: '<게임 화면 그림에서 읽은 [[x, y], [x, y]]>' }, expect: c.text } }))];
}
function lineWants(plan, devices) {
  return readAll(plan).flatMap(({ n, text, clauses, act }) => {
    const all = clauses.flatMap((c) => clauseWants(c, n, devices)), out = all.filter((w, i) => all.findIndex((x) => x.what === w.what) === i);
    if (!out.length && act !== 'start' && !clauses.some((c) => c.act === 'start' || maybeStart(c)) && !SCORE.test(text) && !saysEnd(text)) out.push({ what: '안내 ' + n + '번 "' + text + '"', ok: (r) => r.guide === n, row: { device: devices[0], kind: 'move', guide: n, do: '<이 안내의 조작>', expect: text } });
    return out.map((w) => ({ ...w, n }));
  });
}
/** 줄의 조작이 안내에서 말하는 뜻. { again } 은 일시정지나 다시 시작 */
export function readAct(row, plan) {
  const said = readGuide(plan.guide[row.guide - 1] || '').clauses.filter((c) => (row.do.key ? c.keys.indexOf(row.do.key) >= 0 : c.tap && has(row, 'tap')));
  return { again: isAgain(row.expect) || said.some((c) => c.act === 'again') };
}
/** 확실히 읽지 못해 조작표에 요구하지 않은 부분. [{ n, text }]. 줄 전체를 한 줄로 물은 안내와 건너뛴 안내는 뺌 */
export function unreadParts(plan) {
  const skipped = (n) => plan.skip.some((s) => isObject(s) && s.guide === n), asked = (l) => l.clauses.some((c) => c.act === 'start' || maybeStart(c) || clauseWants(c, l.n, ['pc']).length);
  const tapped = (n) => plan.rows.some((r) => r.guide === n && r.kind !== 'start' && has(r, 'tap'));
  return readAll(plan).filter((l) => !skipped(l.n) && asked(l)).flatMap((l) => l.clauses.filter((c) => (!c.sure ? true : c.tap && c.act !== 'start' && !tapped(l.n))).map((c) => c.text).concat(l.rest)
    .map((text) => ({ n: l.n, text })));
}
/** 점수나 목숨, 이기고 지는 조건을 말한 안내마다 한 줄. 점수나 목숨을 말한 안내가 없으면 숫자 자리를 보는 줄 아무것이나 하나 */
function scoreWants(plan, devices) {
  const device = devices.indexOf('pc') < 0 ? devices[0] : 'pc', row = { device, kind: 'score', do: { play: true } }, at = '<점수 숫자 자리 [x, y, 너비, 높이]>';
  const lines = plan.guide.map((text, i) => ({ text, n: i + 1, score: SCORE.test(text) })).filter((l) => l.score || saysEnd(l.text)), many = lines.length > 1;
  const wants = lines.map(({ text, n, score }) => ({
    n: score ? 'score' : n, guide: n, what: (score ? '점수나 목숨을 바꾸는 행동' : '이기고 지는 조건') + (many || !score ? '(안내 ' + n + '번)' : ''), ok: (r) => r.kind === 'score' && (r.guide === n || (score && !many)),
    row: { ...row, guide: n, ...(score ? { at } : {}), expect: text }
  }));
  return lines.some((l) => l.score) ? wants : wants.concat({ n: 'score', what: '점수나 목숨을 바꾸는 행동', ok: (r) => r.kind === 'score' && r.at !== undefined, row: { ...row, guide: undefined, at, expect: '<무엇을 하면 숫자가 어떻게 바뀌는지>' } });
}
// 사용자의 말이 기기를 부르는 이름과, 하나로 좁히는 말
const CALLED = { phone: '(?:휴대폰|핸드폰|스마트폰|폰|모바일|태블릿|smartphone|phone|mobile|tablet)', pc: '(?:pc|피씨|컴퓨터|데스크톱|데스크탑|노트북|desktop|laptop|computer)' };
const BOTH = /둘\s*다|두\s*(?:기기|군데|곳)|양쪽|모두|\bboth\b/i;
const calls = (d, said) => new RegExp(CALLED[d], 'i').test(said);
/** 기기 이름에 붙어 그것만 하자거나(only) 그것은 빼자는(drop) 말 */
const only = (d, said) => new RegExp(CALLED[d] + '(?:에서|으로|로|용|버전|판|쪽|화면|게임|\\s)*만(?!들|든)|\\b(?:only|just)\\s+(?:\\w+\\s+){0,2}' + CALLED[d] + '|' + CALLED[d] + '[\\s-]*only', 'i').test(said);
const drop = (d, said) => new RegExp(CALLED[d] + '(?:에서|쪽|판|버전|은|는|을|를|이|가|\\s)*(?:빼|말고|제외|필요\\s*없|안\\s|하지\\s*마)|\\b(?:not|without|except|skip|no)\\s+(?:\\w+\\s+){0,2}' + CALLED[d], 'i').test(said);
/** 기기를 줄인 까닭으로 준 사용자의 말이 정말 그 기기 하나를 말하는지. 아니면 할 말 */
export function narrowProblem(devices, because) {
  const others = Object.keys(DEVICES).filter((d) => devices.indexOf(d) < 0);
  if (!others.length) return '';
  const again = '. 그런 말이 없으면 --device 없이 다시 실행해 두 기기를 모두 봄';
  if (!filled(because)) return '기기를 줄이려면 사용자가 그 기기만 말한 원문을 --because "<사용자의 말>" 로 함께 줌' + again;
  if (!devices.every((d) => calls(d, because))) return '--because 의 말에 ' + devices.map((d) => DEVICES[d].name).join(', ') + ' 이야기가 없음' + again;
  const told = devices.some((d) => only(d, because)) || others.every((d) => drop(d, because));
  return others.some((d) => calls(d, because)) && (BOTH.test(because) || !told) ? '--because 의 말은 ' + others.map((d) => DEVICES[d].name).join(', ') + ' 도 말하고 있음' + again : '';
}
/** 안내가 말했는데 조작표에 없는 줄. { starts, others } 저마다 [{ what, row }] */
export function missingRows(plan, devices) {
  const skipped = (n) => plan.skip.some((s) => isObject(s) && s.guide === n && isReason(s.why));
  const lost = (wants) => wants.filter((w) => !skipped(w.n) && !(w.guide && skipped(w.guide)) && !plan.rows.some((r) => w.ok(r)));
  return { starts: lost(startWants(plan, devices)), others: lost(lineWants(plan, devices).concat(scoreWants(plan, devices))) };
}
