// plan.mjs - 조작표 파일(plan.json)을 읽어 꼴을 보고, 화면의 안내에 견줘 빠진 줄을 찾음
import fs from 'node:fs';
import { DEVICES, keyOf, kindOf, lengthOf } from './player.mjs';

const ROW = ['n', 'device', 'kind', 'guide', 'do', 'more', 'prep', 'at', 'secs', 'expect', 'code', 'before', 'after', 'verdict', 'because', 'frame'];
const TOP = ['guide', 'rows', 'skip', 'noStart', 'enter', 'settle', 'looks'];
const KINDS = ['start', 'move', 'score'];
export const VERDICTS = ['됨', '결함', '확인하지 못함'];

export const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
export const filled = (v) => typeof v === 'string' && v.trim() !== '';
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
function scoreShape(r) {
  const { width, height } = DEVICES[r.device], [x, y, w, h] = list(r.at), out = [];
  if (!(x >= 0 && y >= 0 && w >= 8 && h >= 8 && x + w <= width && y + h <= height)) out.push('at 은 게임 화면 그림의 눈금으로 읽은 숫자 자리 [x, y, 너비, 높이]');
  if (r.secs !== undefined && !(r.secs >= 10 && r.secs <= 30)) out.push('secs 는 10 에서 30');
  return out;
}
function actsShape(r) {
  const score = r.kind === 'score', acts = [r.do, ...list(r.more)].flatMap((w) => (Array.isArray(w) && score ? w : [w]));
  const out = acts.concat(list(r.prep)).map((a) => actProblem(a, r.device)).filter(Boolean);
  return !score && isObject(r.do) && Object.hasOwn(r.do, 'wait') ? out.concat('기다리기만 하는 줄은 kind 가 score 일 때만') : out;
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
  return out.concat(actsShape(r), r.kind === 'score' ? scoreShape(r) : []);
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
  plan.looks.forEach((l, i) => { if (!isObject(l) || devices.indexOf(l.device) < 0 || !filled(l.saw)) out.push('looks 의 ' + (i + 1) + '번째: {"device", "saw"} 가 필요함'); });
  return out.concat(plan.rows.flatMap((r, i) => rowProblems(r, i, plan, devices).map((p) => (r && r.n ? r.n + '번 줄: ' : '') + p)));
}

// ---------- 빠진 줄 ----------

const START = /시작|재개|이어\s*하기|계속\s*하|\bstart|\bbegin|\bplay\b|\bcontinue/i;
const POINT = /탭|클릭|터치|누르|눌러|마우스|\btap|click|touch|\bpress\b(?!\s*(?:the\s*)?(?:space|enter|any\s*key|key))/i;
const DRAG = /끌|드래그|스와이프|밀어|\bdrag|swipe|slide/i;
const KEYS = /키|방향|화살표|\bkeys?\b|arrow|wasd|[←→↑↓]/i;
const SCORE = /점수|\d\s*점|목숨|생명|체력|\bscore|\bpoints?\b|\blife\b|\blives\b|\bHP\b/i;
const DIRECTIONS = [['왼쪽', 'ArrowLeft', 'KeyA', /왼|좌|\bleft\b|←/i], ['오른쪽', 'ArrowRight', 'KeyD', /오른|우측|좌우|\bright\b|→/i],
  ['위', 'ArrowUp', 'KeyW', /위쪽|위로|위,|위\s*(?:키|방향)|상하|\bup\b|↑/i], ['아래', 'ArrowDown', 'KeyS', /아래|상하|\bdown\b|↓/i]];
const START_KEYS = [['Space', /space|스페이스/i], ['Enter', /enter|엔터/i], ['Space', /아무\s*키|any\s*key/i]];
const has = (row, kind) => isObject(row.do) && Object.hasOwn(row.do, kind);

function startWants(plan, devices) {
  if (plan.noStart) return [];
  const lines = plan.guide.map((t, i) => [t, i + 1]).filter(([t]) => START.test(t)), at = lines.length ? lines[0][1] : undefined;
  const said = lines.map(([t]) => t).join(' '), keys = [...new Set(START_KEYS.filter(([, re]) => re.test(said)).map(([k]) => k))];
  const wants = devices.filter((d) => d === 'phone' || !keys.length || POINT.test(said)).map((d) => ({
    what: DEVICES[d].name + '에서 ' + (d === 'phone' ? '탭' : '클릭') + '으로 시작', ok: (r) => r.kind === 'start' && r.device === d && has(r, 'tap'),
    row: { device: d, kind: 'start', guide: at, do: { tap: [DEVICES[d].width / 2, DEVICES[d].height / 2] }, expect: '게임이 시작됨' }
  }));
  if (devices.indexOf('pc') < 0) return wants;
  return wants.concat(keys.map((k) => ({
    what: 'PC에서 ' + k + ' 로 시작', ok: (r) => r.kind === 'start' && r.device === 'pc' && r.do && r.do.key === k,
    row: { device: 'pc', kind: 'start', guide: at, do: { key: k, ms: 250 }, expect: '게임이 시작됨' }
  })));
}
function keyWants(text, n, plan) {
  if (!KEYS.test(text)) return [];
  const named = DIRECTIONS.filter((d) => d[3].test(text)), dirs = named.length ? named : /방향|화살표|arrow|wasd/i.test(text) ? DIRECTIONS : [];
  const wasd = /wasd/i.test(text) && !/방향|화살표|arrow|[←→↑↓]/i.test(text);
  return dirs.map(([name, arrow, letter]) => ({
    what: 'PC에서 ' + name + ' 키', ok: (r) => r.kind !== 'start' && r.device === 'pc' && r.do && [arrow, letter].indexOf(r.do.key) >= 0,
    row: { device: 'pc', kind: 'move', guide: n, do: { key: wasd ? letter : arrow, ms: 800 }, expect: plan.guide[n - 1] + ' (' + name + ')' }
  }));
}
function lineWants(plan, devices) {
  return plan.guide.flatMap((text, i) => {
    const n = i + 1, out = devices.indexOf('pc') < 0 ? [] : keyWants(text, n, plan);
    if (DRAG.test(text)) {
      out.push(...devices.map((d) => ({
        what: DEVICES[d].name + '에서 끌기', ok: (r) => r.device === d && has(r, 'drag'),
        row: { device: d, kind: 'move', guide: n, do: { drag: '<게임 화면 그림에서 읽은 [[x, y], [x, y]]>' }, expect: text }
      })));
    }
    if (!out.length && !START.test(text) && !SCORE.test(text)) out.push({ what: '안내 ' + n + '번 "' + text + '"', ok: (r) => r.guide === n, row: { device: devices[0], kind: 'move', guide: n, do: '<이 안내의 조작>', expect: text } });
    return out.map((w) => ({ ...w, n }));
  });
}
function scoreWant(plan, devices) {
  const n = plan.guide.findIndex((t) => SCORE.test(t)) + 1;
  return { n: 'score', what: '점수나 목숨을 바꾸는 행동', ok: (r) => r.kind === 'score', row: { device: devices.indexOf('pc') < 0 ? devices[0] : 'pc', kind: 'score', guide: n || undefined, do: { wait: true }, at: '<점수 숫자 자리 [x, y, 너비, 높이]>', secs: 12, expect: n ? plan.guide[n - 1] : '<무엇을 하면 숫자가 어떻게 바뀌는지>' } };
}
/** 안내가 말했는데 조작표에 없는 줄. { starts, others } 저마다 [{ what, row }] */
export function missingRows(plan, devices) {
  const skipped = (n) => plan.skip.some((s) => isObject(s) && s.guide === n && filled(s.why));
  const lost = (wants) => wants.filter((w) => !skipped(w.n) && !plan.rows.some((r) => w.ok(r)));
  return { starts: lost(startWants(plan, devices)), others: lost(lineWants(plan, devices).concat(scoreWant(plan, devices))) };
}
