// report.mjs - 잰 값을 말로 옮기고, 모델이 적은 판정을 잰 값과 그림의 CODE 에 견줘 본 뒤 보고 글을 냄
import path from 'node:path';
import { LOOKS, VERDICTS, actName, filled, isReason, keySaid, list, playsIn, shortName, unreadParts, wayName } from './plan.mjs';
import { DEVICES, kindOf, lengthOf } from './player.mjs';
import { START_SHARE, controlId, filmLength, freezes, hungIn, idleHangs, judge, lookId, touchesOf, waysOf } from './work.mjs';

const good = (v) => list(v).filter((r) => r.ok);
const digits = (v) => String(v === undefined ? '' : v).replace(/\D/g, '');
const cell = (v) => String(v).replace(/\s*\r?\n\s*/g, ' ').replace(/\|/g, '/').trim();
const WANT = { ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0], ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1] };

// ---------- 한 줄의 결과 ----------

function watched(way, state) {
  const runs = good(state.runs[way.id]), shown = runs.filter((r) => r.sheets).pop() || runs[0];
  return { way, runs, shown, ready: runs.length > 0, blank: runs.some((r) => r.score.blank), scrolled: runs.some((r) => r.scrolled), noisy: runs.every((r) => r.score.noisy),
    changes: runs.some((r) => r.score.changes.length) ? shown.score.changes : [], other: runs.some((r) => r.score.changes.length) ? [] : list(shown && shown.score.other), events: shown ? shown.events : [], frames: Math.max(0, ...runs.map((r) => r.frames)), sheets: shown ? list(shown.sheets) : [] };
}
function pressed(way, state) {
  const probe = state.probes[way.id], ready = good(state.runs[way.id]).length > 1 && good(state.controls[controlId(way)]).length > 0;
  return { way, ready, outside: ready && good(state.runs[way.id]).every((r) => r.outside), j: ready ? judge(way, state) : null, tried: probe && probe.ok ? probe.tried : [], sheets: list(state.sheets[way.id] && state.sheets[way.id].sheets) };
}
/** 같은 키를 do 만큼은 누른 다른 방법이 가려지지 않고 그대로면, 가렸을 수 있다던 방법도 그대로로 봄. 탭과 끌기는 방법마다 자리가 달라 빼 둠 */
function unveil(row, done) {
  const clear = row.do.key && done.some(({ way, j }) => j && j.changed === false && !j.veiled && !j.hits && !j.faint && lengthOf(way.acts[0]) >= lengthOf(row.do));
  return clear ? done.map((d) => (d.j && d.j.changed === false ? { ...d, j: { ...d.j, veiled: false } } : d)) : done;
}
/** 조작 앞뒤가 그대로이거나 페이지만 밀린 방법 */
const unmoved = (d) => Boolean(d.j) && (d.j.changed === false || Boolean(d.j.scrolled));
/** do 의 시작 자리가 게임 화면(캔버스) 밖이라 그대로였고 안에서 하니 바뀐 것. 그 방법의 이름, 아니면 빈 글 */
function misplaced([d, ...more]) {
  const other = d.tried.find((t) => t.changed) || more.filter((m) => m.j && m.j.changed && !m.outside).map((m) => m.way).pop();
  return d.outside && unmoved(d) && other ? other.name : '';
}
/** 게임 화면 밖을 짚어 게임에 닿지 않은 방법. 밖을 짚은 다른 방법이 되었으면 밖도 듣는 게임이라 아님 */
const missed = (d, o) => d.outside && unmoved(d) && !o.ways.some((x) => x.outside && x.j.changed);
/** 결함의 근거가 게임 화면 밖을 짚은 more 뿐인 줄의 그 방법들. 바뀐 방법이 있고, 안에서 그대로인 방법은 없을 때만 */
function strays(o) {
  const lost = o.ways.filter(unmoved);
  return !o.left && o.ways.some((d) => d.j.changed) && lost.every((d) => missed(d, o)) ? lost.map((d) => d.way.name) : [];
}
const anyOf = (seen) => (seen.includes(true) ? true : seen.includes(null) ? null : false);
/** 안내가 그 줄의 키를 말하는지. false 는 안내에 없음, null 은 안내에서 키를 읽지 못함. 키가 아닌 줄은 true */
const saidOf = (row, plan) => (row.kind === 'score' || !row.do.key ? true : keySaid(row.do.key, row, plan).said);
const bare = (way) => ({ way, runs: [], shown: { every: 200 }, changes: [], other: [], events: [], frames: 0, sheets: [] });
const scoreSeen = (d) => (d.noisy || d.scrolled || !d.way.at ? null : d.changes.length > 0);
// 시작인데 조금만 바뀌었거나 도로 돌아온 것은 기계가 가르지 않음
const pressSeen = (d) => (d.way.kind === 'start' && d.j.changed && !(d.j.stays && d.j.share >= START_SHARE) ? null : d.j.changed);
/** 점수 줄에서 볼 방법 하나: 숫자가 바뀐 것, 닿은 장이 있는 것, 살펴볼 장이 있는 것, 첫 방법의 차례 */
const mainOf = (ready) => ready.find((d) => d.changes.length) || ready.find((d) => touchesOf(d.events).length) || ready.find((d) => d.events.length) || ready[0];
/** 꼭 열 그림. 점수 줄은 그 방법의 한 장, 조작 줄은 do 의 그림과 결과가 다른 방법 하나의 그림 */
function mustSee(score, ready, main) {
  if (score) return main.sheets.filter((s) => s.must);
  const other = ready.find((d) => pressSeen(d) !== pressSeen(ready[0]));
  return ready[0].sheets.concat(other ? other.sheets : []);
}
/** { row, ways, main, blocked, error, retried, hung, sheets, extra, code, tried, changed } hung 은 게임이 멈춘 판의 수, froze 는 되풀이해 멈춘다고 가른 것, idle 은 그 가운데 그대로 두어도 멈추는 것, misplaced 는 놀이판 밖을 짚은 do 대신 된 방법, left 는 조작 뒤 옮겨 간 주소. 조작 줄의 changed 는 do 만 봄. changed 는 true, false, null(가를 수 없음) */
export function outcome(row, plan, state) {
  const ways = waysOf(row, plan, state), enter = state.enter[row.device], score = row.kind === 'score';
  if (!ways) return { row, blocked: true, ways: [], sheets: [], failed: Boolean(enter && enter.error), why: (enter && enter.error) || '', tried: (enter && enter.tried) || [] };
  const done = score ? ways.map((w) => watched(w, state)) : unveil(row, ways.map((w) => pressed(w, state))), ready = done.filter((d) => d.ready);
  const failed = ways.flatMap((w) => [...list(state.controls[controlId(w)]), ...list(state.runs[w.id])]).filter((r) => !r.ok).map((r) => r.error);
  const still = ways.find((w) => idleHangs(w, state)), idle = Boolean(still), frozen = still || ways.find((w) => freezes(w, state)), froze = Boolean(frozen);
  const stuck = frozen || ways.find((w) => hungIn(w, state)), hung = idle ? idleHangs(still, state) : stuck ? hungIn(stuck, state) : 0;
  if (idle || froze && !ready.some((d) => d.way.id === stuck.id)) {
    const sheets = list(state.sheets[stuck.id] && state.sheets[stuck.id].sheets);
    return { row, hung, froze, idle, stuck, ways: ready, main: bare(stuck), sheets, code: sheets.map((s) => s.code).join(''), tried: ways.map((w) => w.name), changed: null };
  }
  if (!(score ? ready.length : done[0].ready)) return { row, error: failed[0] || '아직 해 보지 않음', retried: Boolean(state.retried && state.retried[ways[0].id]), ways: [], main: bare(ways[0]), sheets: [], tried: ways.map((w) => w.name) };
  const main = score ? mainOf(ready) : ready[0], sheets = mustSee(score, ready, main), extra = score ? main.sheets.filter((s) => !s.must) : [], tried = ready.flatMap((d) => [d.way.name, ...(d.tried || []).map((t) => t.name)]);
  const left = good(state.runs[main.way.id]).map((r) => r.left).find(Boolean) || '';
  return { row, said: saidOf(row, plan), hung, froze, stuck, left, misplaced: score ? '' : misplaced(ready), ways: ready, main, sheets, extra, code: sheets.map((s) => s.code).join(''), tried, changed: score ? anyOf(ready.map(scoreSeen)) : pressSeen(main) };
}

// ---------- 잰 값을 말로 ----------

function toward({ dx, dy }) {
  const parts = [];
  if (Math.abs(dx) >= 4) parts.push((dx < 0 ? '왼쪽' : '오른쪽') + ' ' + Math.abs(dx));
  if (Math.abs(dy) >= 4) parts.push((dy < 0 ? '위' : '아래') + ' ' + Math.abs(dy));
  return parts.length ? parts.join(', ') + ' 화소' : '제자리';
}
function pressedWords(d) {
  const j = d.j, moved = d.way.kind === 'move' ? j.moved.filter(Boolean).map(toward) : [];
  const works = d.tried.find((t) => t.changed), but = (d.outside ? '. 게임 화면 밖을 짚었음' : '') + (works ? '. 그러나 ' + works.name + ' 때는 바뀜' : '');
  if (j.scrolled) return '페이지가 ' + j.scrolled + ' 화소 밀렸을 뿐(스크롤), 되돌려 보면 조작 앞뒤가 그대로. 게임이 답한 것이 아님' + but;
  if (j.split) return '같은 조작인데 ' + j.runs + '번 가운데 ' + j.hits + '번만 바뀌어 기계가 가르지 못함';
  if (j.changed === null) return '화면 거의 모두가 저절로 바뀌어 조작의 결과를 기계가 가를 수 없음';
  if (!j.changed) {
    const torn = d.tried.filter((t) => t.changed === null), same = d.tried.filter((t) => t.changed === false).length;
    return j.runs + '번 다 조작 앞뒤가 그대로' + (j.hits ? '(' + j.hits + '번 바뀐 것은 같은 자리에서 되풀이되지 않음)' : '') + (same ? '. 다른 방법 ' + same + '가지도 그대로' : '') + but + (torn.length ? '. ' + torn[0].name + ' 때는 잴 때마다 달라 가르지 못함' : '') + (j.veiled ? '. 저절로 움직이는 것이 가렸을 수 있음' : '');
  }
  const w = j.where, where = j.share > 0.5 ? '화면이 거의 모두 바뀜' : '조작한 때만 (' + w.x + ', ' + w.y + ') 에서 ' + w.w + 'x' + w.h + ' 자리가 바뀜';
  return where + '(' + j.hits + '/' + j.runs + '번)' + (moved.length ? '. 옮겨 간 쪽: ' + moved.join(' / ') : '') + (j.random ? '. 저절로 움직이는 것이 판마다 달라 그림으로 한 번 더 봄' : '');
}
/** 스크립트가 잰 것으로 채우는 앞뒤 칸 [앞, 뒤]. 빈 글이면 모델이 그림을 보고 적는 칸 */
export function cellsOf(o) {
  const none = ['', ''], { row, main } = o, j = main && main.j, start = row.kind === 'start';
  if (o.blocked || o.error || o.hung || o.left || o.changed === null) return none;
  if (row.kind === 'score') return o.changed ? ['0번 장부터 ' + main.shown.score.held + '번 장까지 숫자가 그대로', main.changes.length + '번 바뀜(바뀐 숫자가 보인 장 ' + main.changes.join(', ') + ')'] : none;
  if (!j) return none;
  if (!j.changed) return j.veiled ? none : start ? ['처음 화면', '처음 화면 그대로'] : ['조작하기 전', '조작하기 전과 같음'];
  const went = start || j.moved.some((m) => !m) ? [] : [...new Set(j.moved.map(toward))], ways = new Set(went.map((w) => w.replace(/\d+/g, '')));
  return start ? ['처음 화면', ''] : ways.size === 1 && went[0] !== '제자리' ? ['조작하기 전 자리', went.join(' / ') + ' 옮겨 감'] : none;
}
/** 줄의 방법 말고 바뀐 자리들의 이름: 스크립트가 해 본 다른 자리와, 같은 조작의 다른 시작 줄에서 된 자리. 키는 자리가 없음 */
function spotsOf({ row }, bad, rows) {
  const kind = kindOf(row.do), near = row.kind === 'start' ? rows.filter((r) => r.kind === 'start' && r.device === row.device && r.verdict === '됨' && kindOf(r.do) === kind) : [];
  return kind === 'key' ? [] : [...near.map((r) => wayName(r.do, r.device)), ...bad.flatMap((d) => d.tried).filter((t) => t.changed).map((t) => t.name)];
}
/** 결함인 조작 줄에서 방법마다 결과가 갈린 것 { bad: 그대로인 방법들의 이름, fine: 바뀐 방법들의 이름, own: do 도 그대로인지 }. 갈리지 않았으면 null. 반대쪽으로 간 키는 바뀌었어도 된 것이 아니라 가르지 않음 */
function splitOf(o, rows = []) {
  if (o.row.kind === 'score' || o.row.verdict !== '결함' || o.froze || o.left || wrongWay(o)) return null;
  const bad = o.ways.filter((d) => unmoved(d) && !missed(d, o)), fine = [...new Set([...o.ways.filter((d) => d.j && d.j.changed).map((d) => d.way.name), ...spotsOf(o, bad, rows)])];
  return bad.length && fine.length ? { bad: bad.map((d) => d.way.name), fine, own: bad.includes(o.ways[0]) } : null;
}
/** 보고에 나갈 앞뒤 칸. do 는 되고 more 의 자리만 안 된 결함은 안 된 것의 앞뒤를 적음 */
function cells(o) {
  const split = splitOf(o);
  if (split && !split.own) return o.row.kind === 'start' ? ['처음 화면', '처음 화면 그대로'] : ['조작하기 전', '조작하기 전과 같음'];
  return cellsOf(o).map((v, i) => v || o.row[['before', 'after'][i]]);
}
/** 보고에 나갈 한 것. 방법마다 갈린 결함은 안 된 것만 */
const doneWords = (o) => (splitOf(o)?.bad || [wayName(o.row.do, o.row.device)]).join(' / ');
/** 모델이 적어야 하는 앞뒤 칸의 이름 */
export const ownCells = (o) => ['before', 'after'].filter((k, i) => !cellsOf(o)[i]);
/** 놀아 본 판들에서 움직이던 것이 다른 것에 닿아 사라진 듯한 장의 수 */
const metIn = ({ runs }) => runs.reduce((n, r) => n + r.events.filter((e) => e.touch).length, 0);
const placeOf = (b) => '[' + [b.x, b.y, b.w, b.h].join(', ') + ']';
/** 놀아 본 판의 수와 시간, 그동안 닿은 듯한 장의 수. 놀아 보기가 아니면 빈 글 */
function played(d) {
  const { way, runs } = d;
  return way.play ? runs.length + '판, 모두 ' + runs.length * way.secs + '초를 놀아 봄. 움직이던 것이 다른 것에 닿아 사라진 듯한 장 ' + metIn(d) + '개. ' : '';
}
function watchedWords(d) {
  const other = list(d.other).length ? '. 닿은 때에 바뀌어 남은 다른 자리: ' + d.other.map(placeOf).join(', ') : '';
  if (d.blank) return '점수 자리(at)에 글자가 없음. 눈금을 다시 읽어 at 을 고침' + other;
  const score = !d.way.at ? '이기고 지는 것은 기계가 재지 못함. ' + d.frames + '장에서 끝난 화면을 찾음' : d.scrolled ? '조작이 페이지를 밀어(스크롤) 점수 자리를 잴 수 없음' : d.noisy ? '점수 자리가 쉬지 않고 바뀌어 잴 수 없음' : d.changes.length ? '점수 자리가 바뀐 장 ' + d.changes.slice(0, 6).join(', ') : '점수 자리는 ' + d.frames + '장 내내 그대로(' + d.runs.length + '번)';
  return played(d) + score + other + '. ' + (d.events.length ? '살펴볼 장 ' + d.events.slice(0, 5).map((e) => e.frame + '(' + e.how + ', ' + e.x + ', ' + e.y + ')').join(', ') : '따로 살펴볼 장을 찾지 못함');
}
export function measuredWords(o) {
  if (o.blocked) return '이 기기에서 게임에 들어가지 못해 해 보지 못함';
  if (o.error) return '끝내지 못함: ' + o.error;
  const froze = o.idle ? '아무것도 넣지 않아도 게임이 멈춰 화면이 답하지 않음(' + o.hung + '번)' : o.hung ? o.stuck.name + ' 뒤에 게임이 멈춰 화면이 답하지 않음(' + o.hung + '번)' : '';
  if (froze && !o.main.j && !o.main.runs.length) return froze;
  const name = (d) => (o.ways.length > 1 ? d.way.name + ': ' : '');
  return (froze ? froze + '. 다른 판: ' : '') + (o.row.kind === 'score' ? name(o.main) + watchedWords(o.main) : o.ways.map((d) => name(d) + pressedWords(d)).join(' / ')) + (o.left ? '. 조작 뒤 게임의 주소를 떠나 ' + o.left + ' 로 옮겨 감' : '');
}
const framesOf = (events) => [...new Set(events.map((e) => e.frame))].slice(0, 4).join(', ');
/** 점수 자리는 그대로인데 닿은 때에 다른 자리가 바뀌어 남음. 자리를 잘못 짚은 것일 수 있음. 거기 있는 것을 other 에 적으면 풀림 */
const astray = (o) => o.row.kind === 'score' && !o.blocked && !o.error && o.changed === false && list(o.main.other).length > 0 && !(filled(o.row.other) && o.row.other.trim().length >= 6);
const astrayHint = (o) => '점수 자리(at)를 잘못 짚은 듯함: 적은 자리는 그대로인데 ' + o.main.other.map(placeOf).join(', ') + ' 가 닿은 때에 바뀌어 남음. 그림의 OTHER PLACE 칸에서 그 자리의 앞뒤를 봄. 점수나 목숨의 숫자면 at 을 그 자리로 고치고 run 을 다시 실행함. 다른 것이면 그 줄의 "other": "<그 앞뒤 그림에서 거기 있는 것>" 을 적음. 그러면 이 물음은 끝나고 판정을 받음';
/** 점수가 그대로인데 살펴볼 장이 있음. 잰 것은 결함을 가리킴 */
const pointsAtBug = (o) => o.row.kind === 'score' && !o.blocked && !o.error && o.changed === false && !o.main.blank && !astray(o) && o.main.events.length > 0;
const touched = (o) => (pointsAtBug(o) ? touchesOf(o.main.events) : []);
function touchHint(list) {
  const all = list.map((t) => t.frame + '번 장 (' + t.x + ', ' + t.y + ')' + (t.lit ? '(닿은 것의 색이나 꼴도 바로 그때 바뀜)' : '')).join(', ');
  return '잰 것은 결함을 가리킴: 점수 자리가 내내 그대로인데 움직이던 것이 다른 것에 닿는 자리에서 사라짐: ' + all + '. 확대 그림에서 분홍 표시는 사라지기 바로 앞의 자리, 주황 표시는 그것이 이어 갔을 자리. 장 사이가 0.2초라 닿는 순간은 찍히지 않을 수 있으니, 주황 표시가 받는 것에 걸치고 다음 장에 없으면 닿은 것임. 안내가 말한 대상이면 verdict 는 결함, frame 은 그 장 번호. 짚은 장의 주황 표시 자리에 그것이 아직 보이면 사라진 것도 닿은 것도 아님. 다른 자리에 보이는 같은 꼴은 다른 것임';
}
export const bugHint = (o) => (astray(o) ? astrayHint(o) : touched(o).length ? touchHint(touched(o)) : pointsAtBug(o) ? (o.main.way.play ? '결함일 수 있음(조작한 것이 자리를 옮긴 것뿐이면 아님)' : '잰 것은 결함을 가리킴') + ': 점수 자리가 내내 그대로인데 ' + framesOf(o.main.events) + '번 장에서 무엇이 닿거나 사라짐. 확대 그림 한 장에서 그 장만 보고, 안내가 말한 대상이면 verdict 는 결함, frame 은 그 장 번호. 그 그림의 위쪽 띠에 숫자가 온전히 보이지 않으면 at 을 고치고 run 을 다시 실행함' : '');

// ---------- 판정이 근거에 맞는지 ----------

/** 같은 조건으로 다시 재어 갈린 줄. 방법이 셋이 안 돼도 확인하지 못함 으로 둘 수 있음 */
const torn = (o) => o.ways.some((d) => (d.j && d.j.split) || (d.tried || []).some((t) => t.changed === null));
/** 닿은 듯한 장 가운데 무엇이 보였는지 saw 에 적지 않은 것 */
const unsaid = (r, o) => touched(o).map((t) => t.frame).filter((f) => !(r.saw && filled(r.saw[f]) && r.saw[f].trim().length >= 10));
const reason = (r) => filled(r.because) && r.because.trim().length >= 6 && isReason(r.because);
function wrongWay(o) {
  const want = WANT[o.row.do.key], moved = o.ways[0] && o.ways[0].j && o.ways[0].j.moved.filter(Boolean);
  if (!want || !moved || !moved.length) return false;
  return moved.every((m) => { const along = want[0] ? m.dx * want[0] : m.dy * want[1], side = want[0] ? Math.abs(m.dy) : Math.abs(m.dx); return along < -4 && -along > side; });
}
// [걸린 때, 할 말] 의 차례. 처음 걸린 것 하나만 말함
// 떨어지는 것이 조작한 것의 자리까지 지나가면, 움직였어도 저절로 바뀐 자리로 보아 그대로로 잼
const COVERED = '조작 앞뒤가 그대로로 쟀으나, 저절로 움직이는 것이 가렸을 수 있음. 그림에서 조작한 것의 자리를 견줘, 안내대로 바뀌었으면 됨, 아니면 결함 으로 하고 본 자리를 because 에 적음';
const firstOf = (rules) => (rules.find(([hit]) => hit) || [false, ''])[1];
function pressedProblem(r, o) {
  const good = r.verdict === '됨', bad = r.verdict === '결함', why = reason(r), more = o.ways.slice(1).some((d) => pressSeen(d)), other = more || o.ways.some((d) => d.tried.some((t) => t.changed));
  const covered = o.changed === false && o.ways[0].j.veiled, lost = bad ? strays(o) : [];
  return firstOf([
    [lost.length, 'more 의 ' + lost.join(', ') + ' 는 게임 화면 밖이라 게임에 닿지 않았음. 결함의 근거가 아님. more 에서 빼거나 게임 화면 안의 자리로 고치고 run 을 다시 실행함. 남은 방법이 안내대로 됐으면 verdict 는 됨'],
    [covered && (good || bad), why ? '' : COVERED],
    [good && o.changed === false && more, 'do 는 그대로이고 more 만 바뀌어 됨 이 아님. do 가 안내대로면 결함. do 의 자리를 잘못 짚었으면 do 를 고치고 run 을 다시 실행함'],
    [good && o.changed === false, '조작 앞뒤가 그대로라 됨 이 아님. 결함 이거나, 방법을 more 에 더해 다시 해 봄'],
    [good && !why && wrongWay(o), '키와 반대쪽으로 움직인 것으로 잼. 그림을 다시 보고, 그래도 됨 이면 because 에 까닭을 적음'],
    [good && o.ways[0].j.scrolled && !why, '페이지가 밀렸을 뿐 게임은 그대로임. 안내대로 되지 않았으면 결함. 게임이 페이지를 밀어 움직이는 것이면 because 에 적음'],
    [bad && o.ways[0].j.scrolled && !other, ''],
    [o.changed === null && !why, '기계가 가르지 못한 줄임. 그림에서 본 근거를 because 에 적음'],
    [bad && o.changed && !why, '조작한 때만 바뀐 자리가 있음. 그런데도 결함이면 무엇이 안내와 다른지 because 에 적음'],
    [bad && !o.changed && other && !why, '다른 방법으로는 바뀌었음. do 의 자리를 고쳐 다시 하거나, 그래도 결함인 까닭을 because 에 적음'],
    [bad && !o.changed && torn(o) && !why, '다른 방법은 잴 때마다 갈렸음. 확인하지 못함 으로 두거나, 그림에서 본 결함의 근거를 because 에 적음']
  ]);
}
/** before 나 after 에 적은 첫 숫자. "7번 장" 같은 장 번호는 뺌. 없으면 빈 글 */
const numberIn = (v) => (/\d+/.exec(String(v ?? '').replace(/\d+\s*번/g, '')) || [''])[0];
const namesFrame = (r, events) => events.some((e) => new RegExp('(?<!\\d)' + e.frame + '(?!\\d)').test(r.because || ''));
function scoreProblem(r, o) {
  const { events, frames } = o.main, bad = r.verdict === '결함', why = reason(r);
  const framed = Number.isInteger(r.frame) && r.frame >= 0 && r.frame < frames;
  return firstOf([
    [o.ways.some((d) => d.blank), '점수 자리(at)에 글자가 없음. play 그림의 눈금으로 at 을 고치고 run 을 다시 실행함'],
    [bad && r.at && !o.changed && (!numberIn(r.before) || !numberIn(r.after)), '그림의 위쪽 띠에서 읽은 숫자를 before 와 after 에 그대로 적음(목숨이 그림이면 센 수). 띠에 숫자가 보이지 않으면 결함이 아니라 자리를 잘못 짚은 것이니 at 을 고치고 run 을 다시 실행함'],
    [bad && r.at && !o.changed && numberIn(r.before) !== numberIn(r.after) && !why, 'before 의 숫자와 after 의 숫자가 다름. 숫자가 바뀌었는데도 결함이면 무엇이 안내와 다른지 because 에 적음'],
    [r.verdict === '됨' && o.changed === false, '점수 자리가 내내 그대로라 됨 이 아님. 행동이 된 장이 있으면 결함, 없으면 more 에 다른 방법을 더함'],
    [o.changed === null && !o.main.way.at && !why, '이기고 지는 것은 그림으로만 봄. 게임이 끝났거나 끝났어야 할 장의 번호와 거기서 본 것을 because 에 적음'],
    [o.changed === null && !why, '점수 자리를 잴 수 없었음. 그림에서 읽은 값을 because 에 적음'],
    [bad && o.changed && !why, '점수 자리가 바뀌었음. 그런데도 결함이면 무엇이 안내와 다른지 because 에 적음'],
    [bad && !framed, '행동이 된(대상이 닿거나 번쩍이거나 사라진) 장의 번호를 frame 에 적음.' + (events.length ? ' 살펴볼 장: ' + framesOf(events) : ' 그런 장이 없으면 more 에 다른 방법을 더함')],
    [bad && !events.length && !why, '기계는 행동이 된 장을 찾지 못했음. ' + r.frame + '번 장에서 무엇이 닿았는지 because 에 적음. 그림에서도 그런 장을 찾지 못했으면 결함이 아니라 확인하지 못함']
  ]);
}
/** 그림의 CODE 를 모두 적었는지. 차례가 다르거나 더 본 그림의 숫자가 섞여도 됨 */
function readCodes(r, o) {
  const groups = String(r.code).match(/\d{3}/g) || [];
  return digits(r.code) === o.code || (o.sheets.length > 0 && o.sheets.every((s) => groups.indexOf(s.code) >= 0));
}
const open = (r) => r.verdict === VERDICTS[2];

// 앞 촬영을 보고 적은 값: 스크립트가 줄마다 보여 준 그림의 이름(state.shown)과, 칸마다 적은 글과 그때의 그림(state.wrote)을 적어 두고 견줌
const REASKS = 2; // 같은 촬영에서 다시 적으라고 돌려보내는 수
const filmOf = (o) => (o.sheets.length ? path.basename(o.sheets[0].file) : '');
/** 줄에 적은 칸들. [[이름, 글]]. saw 는 장마다 하나 */
function notesOf(r) {
  const saw = r.saw && typeof r.saw === 'object' ? Object.entries(r.saw).map(([f, v]) => ['saw.' + f, v]) : [];
  return ['before', 'after', 'because', 'frame', 'again'].map((k) => [k, r[k]]).concat(saw).map(([k, v]) => [k, String(v ?? '').replace(/\s+/g, ' ').trim()]).filter(([, text]) => text);
}
/** 새로 적은 칸에 그때 보여 준 그림의 이름을 붙임. 글이 그대로인 칸은 처음 본 그림을 지킴. 다시 찍기 전에 부름 */
export function noteWritten(plan, state) {
  const shown = (state.shown ||= {}), wrote = (state.wrote ||= {});
  for (const r of plan.rows.filter((x) => shown[x.n])) {
    const o = outcome(r, plan, state), film = o.sheets.length && readCodes(r, o) ? filmOf(o) : shown[r.n], was = (wrote[r.n] ||= {});
    for (const [k, text] of notesOf(r)) if (!was[k] || was[k].text !== text) was[k] = { text, film };
  }
}
/** outcome 에 worn(앞 촬영을 보고 적은 그대로라 근거로 쓰지 못하는 칸의 이름)과 basis(보고에 적을 근거)를 더함 */
export function freshen(o, state) {
  const r = o.row, film = filmOf(o), was = (state.wrote || {})[r.n] || {};
  if (!film) return { ...o, worn: [], basis: r.because };
  const old = new Set(notesOf(r).filter(([k, text]) => was[k] && was[k].text === text && was[k].film !== film).map(([k]) => k));
  const now = (k) => (filled(r[k]) && r[k].trim().length >= 6 && !old.has(k) ? r[k] : ''), again = now('again'), told = [now('because'), again].filter(Boolean).join(' ');
  // 스크립트가 짚지 않은 장도 받되, 새로 적은 글이 그 번호를 말해야 함
  const backed = told && (list(o.main.events).some((e) => e.frame === r.frame) || new RegExp('(?<!\\d)' + r.frame + '(?!\\d)').test(told));
  const mine = ownCells(o), worn = [
    [mine.join(', '), mine.length > 0 && mine.every((k) => old.has(k)) && !told],
    ['because', old.has('because') && !again],
    ['frame', old.has('frame') && r.kind === 'score' && r.verdict === '결함' && !backed],
    ['saw', open(r) && !again && touched(o).some((t) => old.has('saw.' + t.frame))]
  ].filter(([, hit]) => hit).map(([name]) => name);
  return { ...o, worn: worn.length && old.has('again') ? worn.concat('again') : worn, basis: (old.has('because') && again) || r.because || again };
}
export const wornHint = (o) => '이 줄은 다시 찍었는데, 앞 촬영의 그림을 보고 적은 그대로인 칸: ' + o.worn.join(', ') + '. 지금 그림을 열어 그 칸과 verdict 를 다시 적음. 다시 보아도 같으면 "again": "<지금 그림에서 다시 본 것' + (o.worn.includes('frame') ? '과 그 장 번호' : '') + '>" 을 새로 적음';
/** 거듭 돌려보내도 다시 적지 않은 줄은 옛 판정을 쓰지 않고 확인하지 못함 으로 끝냄 */
export function lapse(o, state) {
  const asked = (state.asked || {})[o.row.n];
  if (!o.worn.length || !asked || asked.film !== filmOf(o) || asked.times < REASKS) return o;
  Object.assign(o.row, { verdict: VERDICTS[2], before: '', after: '', frame: undefined, saw: {}, because: '다시 찍은 뒤 지금 그림을 보고 적은 판정이 없음' });
  return { ...o, basis: o.row.because, lapsed: true };
}
/** 보여 준 그림과, 다시 적으라고 돌려보낸 수를 적어 둠. asked 는 이번에 돌려보낸 줄 */
export function noteShown(outs, state, asked = []) {
  for (const o of outs.filter(filmOf)) (state.shown ||= {})[o.row.n] = filmOf(o);
  for (const o of asked) {
    const was = (state.asked ||= {})[o.row.n], film = filmOf(o);
    state.asked[o.row.n] = { film, times: was && was.film === film ? was.times + 1 : 1 };
  }
}
/** 잰 것은 숫자가 바뀌지 않는 결함을 가리키는데(닿아 사라진 장이 여럿) 확인하지 못함 으로 둔 줄 */
const suspect = (o) => open(o.row) && touched(o).length > 0 && metIn(o.main) > 1;
/** 닿은 듯한 장에 적은 saw 의 글들 */
const sawOf = (o) => touched(o).map((t) => String(o.row.saw?.[t.frame] ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean);
function recheckHint(o, same) {
  const at = touched(o).map(({ frame, x, y }) => frame - 1 + '번 장의 분홍 표시 (' + x + ', ' + y + ') 에 있던 것이 ' + frame + '번 장의 그 자리나 주황 표시 자리에 있는지').join(', ');
  return (same ? 'saw 에 글자까지 같은 글이 둘 이상임(다른 줄 포함). ' : '') + '잰 것은 움직이던 것이 다른 것에 닿아 사라졌다고 함. 그림을 다시 열고 표시 자리만 봄: ' + at + '. 다른 자리에 보이는 같은 꼴은 다른 것임. 없으면 닿은 것이니 verdict 는 결함, frame 은 그 장 번호. 그래도 확인하지 못함 이면 saw 를 장마다 지금 본 것으로 다시 적고 because 에 까닭을 적음';
}
/** 닿은 듯한 장을 두고 확인하지 못함 이라 한 줄에 recheck(그림을 다시 보라는 말)를 더함. 같은 촬영에서는 한 번만 */
export function doubt(outs, state) {
  const all = outs.filter((o) => open(o.row)).flatMap(sawOf);
  return outs.map((o) => {
    const mine = open(o.row) ? sawOf(o) : [], same = mine.some((text) => all.indexOf(text) !== all.lastIndexOf(text));
    const due = !o.lapsed && (same || suspect(o)) && (state.doubted || {})[o.row.n] !== filmOf(o);
    return due ? { ...o, recheck: recheckHint(o, same) } : o;
  });
}
/** 다시 보라고 돌려보낸 줄(asked)과 그때의 그림을 적어 둠 */
export function noteDoubt(asked, state) {
  for (const o of asked) (state.doubted ||= {})[o.row.n] = filmOf(o);
}

// 화소로 잰 것이 결함을 가리키는 조작 줄: 어느 방법에서도 그대로인데, 같은 기기에서 짝이 되는 조작(같은 축의 방향 키나 끌기)은 움직임
const ROOM = 24; // 그 쪽으로 갈 자리가 이만큼은 남아 있어야 벽에 붙은 것이 아님
/** 조작이 말하는 쪽 [x, y]. 방향 키와 끌기가 아니면 null */
function aimOf({ key, drag }) {
  if (!drag) return WANT[key] || null;
  const [dx, dy] = [0, 1].map((i) => drag[drag.length - 1][i] - drag[0][i]);
  return Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
}
/** 재는 데에 의심할 것이 없이 그대로인 줄. 한 판이라도 바뀌었거나, 가려졌거나, 문턱에 못 미치게 달라진 화소가 있으면 아님 */
const fixed = (o) => o.row.kind === 'move' && o.said === true && !o.froze && o.ways.length > 0 && plain(o) && o.ways.every((d) => d.j.changed === false && !d.j.hits && !d.j.faint && !d.outside);
/** 그 줄의 do 가 aim 쪽으로 옮긴 화소(반대쪽이면 음수). 재지 못했거나 판마다 쪽이 다르면 0 */
function strideOf(o, aim) {
  const j = o.row.kind === 'move' && o.ways.length ? o.ways[0].j : null, along = j && j.changed ? j.moved.map((m) => (m ? m.dx * aim[0] + m.dy * aim[1] : 0)) : [0];
  return along.every((v) => v >= 4) ? Math.min(...along) : along.every((v) => v <= -4) ? Math.max(...along) : 0;
}
/** 반대쪽으로 옮긴 줄이 떠난 자리에서 aim 쪽으로 남은 화소 */
function roomOf(o, aim, state) {
  const { from } = o.ways[0].j.moved[0], play = state.enter[o.row.device].play || state.devices[o.row.device].play;
  if (!from || !play) return 0;
  return aim[0] < 0 ? from.x0 - play.x : aim[0] > 0 ? play.x + play.w - from.x1 : aim[1] < 0 ? from.y0 - play.y : play.y + play.h - from.y1;
}
/** 잰 것이 결함을 가리키는 줄이면 짝이 되어 움직인 줄, 아니면 undefined */
function pairOf(o, outs, state) {
  const aim = fixed(o) && aimOf(o.row.do), peers = aim ? outs.filter((x) => x !== o && x.row.device === o.row.device && aimOf(x.row.do) && strideOf(x, aim)) : [];
  return peers.find((x) => strideOf(x, aim) > 0) || peers.find((x) => roomOf(x, aim, state) >= ROOM);
}
const pairWords = ({ row, ways }) => row.n + '번 줄 ' + shortName(row.do, row.device) + ' 때는 ' + toward(ways[0].j.moved[0]) + ' 옮겨 감';
const stillWords = (o) => '해 본 방법 ' + new Set(o.tried).size + '가지 모두 앞뒤 그림에서 바뀐 자리 없음, 옮겨 간 화소 0';
/** 잰 것이 결함을 가리키는 줄에 할 말. 아니면 빈 글 */
export function pairHint(o, outs, state) {
  const peer = pairOf(o, outs, state);
  return peer ? '잰 것은 결함을 가리킴: ' + stillWords(o) + '. 같은 기기에서 같은 방식으로 잰 ' + pairWords(peer) + '. 그림에서 움직인 듯 보여도 그대로인 것임. verdict 는 결함 으로 하고 because 는 비움. 방법을 더하지 않음' : '';
}
/** 그 조작으로 움직였다는 말. "움직이지 않음", "옮겨 가지 못함" 은 아님 */
const saysMoved = (r) => /움직|이동|옮겨|옮긴|moved?\b/i.test([r.because, r.again].join(' ').replace(/(?:안|못)\s*(?:움직|이동|옮)[가-힣]*|(?:움직|이동|옮)[가-힣]*(?:\s+[가-힣]+){0,2}\s*(?:않|없|못|안)[가-힣]*/g, ' '));
// 모델이 적은 자리와 거리: "x≈105", "(640, 660)", "13 화소", "20px", "92 지점", "640→448"
const PLACES = /(?<![A-Za-z])[xy]\s*(?:좌표|축|값)?(?:는|은|가|이)?\s*[≈~=:]?\s*(?:약\s*)?\d+|\(\s*\d+\s*,\s*\d+\s*\)|(?:좌표|눈금|위치)\s*(?:약\s*)?\d+|\d+(?:\.\d+)?\s*(?:화소|픽셀|px|pixels?|지점|부근|근처|만큼)|\d{2,}\s*(?:→|->|에서)\s*\d{2,}/gi;
const NOTES = ['before', 'after', 'because', 'again'], VEILED = '저절로 움직이는 것에 가려져 재지 못함';
/** 해 본 방법에 가려졌을 수 있는 것이 남은 조작 줄 */
const hiddenRow = (o) => o.row.kind !== 'score' && !o.lapsed && !o.froze && !o.left && o.changed === false && o.ways.some((d) => d.j.veiled);
export const hiddenHint = (o) => (hiddenRow(o) ? '저절로 움직이는 것이 가려 자리와 거리를 재지 못했음. 앞뒤 칸과 because 에는 그림에서 본 것을 낱말로만 적고(예: "가운데", "가운데 그대로") 좌표나 화소 수는 적지 않음' : '');
/** 가려져 재지 못한 조작 줄에 모델이 적은, 스크립트가 재지도 넣지도 않은 자리와 거리 [[칸, 글]]. 다른 줄에서 잰 거리와 그 줄에 넣은 자리는 받음 */
function inventedIn(o, outs) {
  if (!hiddenRow(o)) return [];
  const numbers = (text) => text.match(/\d+(?:\.\d+)?/g) || [], known = new Set(numbers(o.tried.join(' ')).concat(outs.filter((x) => x.ways.length && x.row.kind !== 'score').flatMap((x) => (measuredWords(x).match(/\d+ 화소/g) || []).flatMap(numbers))));
  return NOTES.flatMap((k) => (String(o.row[k] ?? '').match(PLACES) || []).filter((text) => !numbers(text).every((n) => known.has(n))).map((text) => [k, text.trim()]));
}
/** 재지 못한 자리와 거리를 적은 줄: REASKS 번까지 지우라고 돌려보내고, 그래도 남은 칸은 통째로 바꿔 실음. 까닭까지 그 수였던 됨 은 근거가 없으니 확인하지 못함 */
function unnumber(o, outs, spent) {
  const found = inventedIn(o, outs), { row } = o, bad = new Set(found.map(([k]) => k));
  if (!found.length) return o;
  if (!spent) return { ...o, denial: [...bad].join(', ') + ' 에 적은 ' + [...new Set(found.map(([, text]) => '"' + text + '"'))].join(', ') + ' 는 스크립트가 잰 값이 아님. 이 줄은 저절로 움직이는 것이 가려 자리와 거리를 재지 못했음. 그림을 다시 열어 조작한 것의 앞뒤 자리를 견주고, 수를 지우고 본 것만 낱말로 적음(예: "가운데", "가운데 그대로")' };
  for (const k of bad) row[k] = VEILED;
  const groundless = row.verdict === VERDICTS[0] && !['because', 'again'].some((k) => !bad.has(k) && filled(row[k]));
  if (groundless) Object.assign(row, { verdict: VERDICTS[2], because: VEILED });
  return { ...o, worn: [], lapsed: groundless, basis: bad.has('because') || groundless ? VEILED : o.basis };
}
/** 잰 것이 결함을 가리키는데 다르게 판정한 줄에 denial(돌려보낼 말)을 더함. 같은 촬영에서 REASKS 번 돌려보낸 뒤에는 잰 것을 앞세움:
 * 됨 이나 움직였다는 까닭은 화소와 맞지 않으니 결함으로 싣고(overruled), 다른 까닭으로 확인하지 못한 줄은 그대로 두되 직접 확인할 것에 올림(pointed) */
export function weigh(outs, state) {
  return outs.map((o) => {
    const { row } = o, peer = [VERDICTS[0], VERDICTS[2]].includes(row.verdict) && pairOf(o, outs, state), was = (state.denied || {})[row.n], spent = Boolean(was) && was.film === filmOf(o) && was.times >= REASKS;
    if (!peer) return unnumber(o, outs, spent);
    if (!o.lapsed && !spent) return { ...o, denial: pairHint(o, outs, state) };
    if (open(row) && !saysMoved(row)) return { ...o, pointed: peer };
    Object.assign(row, { verdict: VERDICTS[1], because: '', again: '' });
    return { ...o, worn: [], overruled: peer, basis: '판정은 잰 값으로 정함. ' + stillWords(o) + '. 같은 기기의 ' + pairWords(peer) };
  });
}
/** 이번에 돌려보낸 줄과 그때의 그림, 돌려보낸 수 */
export function noteDenied(asked, state) {
  for (const o of asked) {
    const was = (state.denied ||= {})[o.row.n], film = filmOf(o);
    state.denied[o.row.n] = { film, times: was && was.film === film ? was.times + 1 : 1 };
  }
}
const NOWHERE = 'about:blank'; // 게임을 열기 앞의 빈 페이지. 뒤로 가기로 돌아간 것이라 단추의 결함이 아님
const MORE = '두 번 다 그대로로 쟀고 안내에 있는 조작이면 결함 임. 자리를 잘못 짚은 것이면 more 에 다른 자리를 더하고 run 을 다시 실행함';
const written = (v) => filled(String(v ?? ''));
const NUMBERS = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5 }, COUNT = '(\\d+|' + Object.keys(NUMBERS).join('|') + ')\\s*판', SECS = '(\\d+(?:\\.\\d+)?)\\s*초';
// 놀아 본 판의 수와 시간: "3판 모두", "3판을 놀았지만", "3판 각 60초", "20초 한 판", "60초 동안 놀아". "같은 판에서", "2번째 판", "1판을 깨고", "두 발판" 은 아님
const PLAYED = new RegExp('(?<![\\d.가-힣])' + COUNT + '(?=[^가-힣]|$|(?:을|이나|에서|에)?\\s*(?:놀|모두))(?:[\\s/,(]*(각|모두)?\\s*' + SECS + '(씩)?)?', 'g');
const TIMED = new RegExp(SECS + '(씩|\\s*동안|\\s*내내)?\\s*(?:놀|' + COUNT + ')');
/** 글에서 놀아 본 판의 수와 시간을 말한 곳들. [{ text, plays, secs, each }]. each 는 판마다의 시간, 한 판은 시간과 함께 말한 때만 */
function playsSaid(text) {
  const all = String(text ?? ''), timed = TIMED.exec(all);
  const said = [...all.matchAll(PLAYED)].map(([whole, n, how, secs, each]) => ({ text: whole.trim(), plays: NUMBERS[n] || Number(n), secs: Number(secs || 0), each: how === '각' || Boolean(each) }));
  return said.concat(timed ? { text: timed[0].trim(), plays: 0, secs: Number(timed[1]), each: timed[2] === '씩' } : []).filter((s) => s.plays > 1 || s.secs);
}
/** 말한 판의 수나 시간이 스크립트가 해 본 것과 다름 */
function wrongPlays({ plays, secs, each }, o) {
  const runs = [o.hung, ...o.ways.map((d) => (d.j ? d.j.runs : list(d.runs).length))], long = o.ways.filter((d) => d.way.secs).flatMap((d) => (each ? [d.way.secs] : [d.way.secs, d.way.secs * d.runs.length]));
  return (plays > 1 && !runs.includes(plays)) || (secs && long.length > 0 && !long.includes(secs));
}
/** 보고에 나갈 because, again, saw 에 적은 놀아 본 판의 수나 시간. 점수 줄은 스크립트가 잰 것 칸에 적으므로 맞아도, 다른 줄은 틀릴 때만. 할 말이나 빈 글 */
function playsHint(r, o) {
  const cells = ['because', 'again'].map((k) => [k, r[k]]).concat(r.verdict === VERDICTS[2] && r.saw ? Object.values(r.saw).map((v) => ['saw', v]) : []);
  const [name, said] = (r.verdict === '됨' ? [] : cells).map(([k, v]) => [k, playsSaid(v).find((s) => r.kind === 'score' || wrongPlays(s, o))]).find(([, s]) => s) || [];
  return said ? name + ' 에 적은 "' + said.text + '" 은 놀아 본 판의 수나 시간임. 스크립트가 잰 것 칸에 적으므로 지우고 그림에서 본 것만 적음(게임 안의 판 번호면 "2단계" 처럼 적음)' : '';
}
/** 앞뒤 그림의 칸에 적은 "3번 모두" 가 스크립트가 해 본 횟수와 다르거나, 놀아 본 판의 수나 시간이 다르면 그 글. "3번 줄", "3번 장", "3번 다시" 는 횟수로 보지 않음 */
function miscounted(r, o) {
  const mine = ownCells(o).map((k) => r[k]), [text, n] = /(\d+)\s*[번회]\s*(?:모두|다(?![가-힣]))/.exec(mine.join(' / ')) || [];
  if (text && wrongPlays({ plays: Number(n) }, o)) return text;
  return (mine.flatMap(playsSaid).find((s) => wrongPlays(s, o)) || { text: '' }).text;
}
/** 한 줄에서 고칠 것 하나. 없으면 빈 글 */
export function verdictProblem(o) {
  if (o.lapsed || o.overruled) return '';
  const r = o.row, tried = new Set(o.tried).size, pictures = '그림 ' + o.sheets.length + '장을 ';
  if (o.blocked) return tried >= 3 || o.failed ? '' : '게임에 들어가지 못함. 화면을 보고 enter.' + r.device + ' 에 되는 시작 조작을 적음';
  if (o.error) {
    return firstOf([[!o.retried, o.error + '. run 을 다시 실행함'], [r.verdict !== VERDICTS[2], '두 번 다시 해도 끝내지 못해 재지 못한 줄임(' + o.error + '). 됨 도 결함 도 아님. verdict 를 확인하지 못함 으로 함'],
      [!reason(r), 'because 에 끝내지 못한 까닭을 적음']]);
  }
  if (o.misplaced) return 'do 의 시작 자리가 게임 화면 밖이라 게임에 닿지 않았음. ' + o.misplaced + ' 때는 바뀜. do 를 게임 화면 안의 자리로 고치고(안내가 말한 쪽은 그대로 둠) run 을 다시 실행함';
  const seen = o.sheets.length > 0; // 그림을 만들지 못한 줄에는 CODE 를 묻지 않음
  return firstOf([
    [(seen && !written(r.code)) || !written(r.verdict), pictures + '열고 ' + ['code', ...ownCells(o), 'verdict'].join(', ') + ' 를 적음'],
    [seen && !readCodes(r, o), 'code 가 그림에 적힌 CODE 와 다름. ' + pictures + '차례로 열어 모두 적음'],
    [VERDICTS.indexOf(r.verdict) < 0, 'verdict 는 ' + VERDICTS.join(', ') + ' 가운데 하나'],
    [ownCells(o).some((k) => !written(r[k])), ownCells(o).join(' 와 ') + ' 에 그림에서 본 자리나 값을 적음'],
    [list(o.worn).length, list(o.worn).length ? wornHint(o) : ''],
    [miscounted(r, o), 'before 와 after 에 적은 "' + miscounted(r, o) + '" 가 스크립트가 해 본 횟수나 시간과 다름. 그 말을 지우고 그림에서 본 자리나 값만 적음(횟수와 시간은 잰 것 칸에 나감)'],
    [playsHint(r, o), playsHint(r, o)],
    [o.denial, o.denial],
    [o.froze && r.verdict === '됨' && !(o.changed && reason(r)), (o.idle ? '그대로 두어도' : '조작 뒤') + ' 게임이 멈췄음. 됨 이 아니라 결함'],
    [o.hung && !o.froze && r.verdict !== VERDICTS[2] && !reason(r), '한 판에서 게임이 멈췄으나 다시 하니 멈추지 않음. 그림에서 본 근거를 because 에 적음'],
    [o.left && r.verdict === '결함' && (o.left === NOWHERE || !reason(r)), '조작 뒤 게임의 주소를 떠나 ' + o.left + ' 로 옮겨 감.' + (o.left === NOWHERE ? '' : ' 안내에 있는 단추가 없는 페이지로 간 것이면 그 화면에서 본 것을 because 에 적음.') + ' 그 밖은 게임의 결함으로 세지 않음. do 의 자리를 고치고 run 을 다시 실행하거나, verdict 를 확인하지 못함 으로 하고 because 에 본 것을 적음'],
    [o.left && !reason(r), '조작 뒤 ' + o.left + ' 로 옮겨 감. 그곳이 게임의 화면인지 because 에 적음'],
    [astray(o), bugHint(o)],
    [open(r) && unsaid(r, o).length, bugHint(o) + '. 아니면 "saw": {' + unsaid(r, o).map((f) => '"' + f + '": "<' + f + '번 장과 그 앞뒤에서 사라진 것과 주황 표시 자리에 있는 것>"').join(', ') + '} 를 장마다 적음'],
    [open(r) && o.recheck, o.recheck],
    [open(r) && bugHint(o) && !touched(o).length && !namesFrame(r, o.main.events), bugHint(o) + '. 아니면 그 장 번호와 거기서 본 것을 because 에 적음'],
    [open(r) && !reason(r), 'because 에 확인하지 못한 까닭을 적음'],
    [open(r) && r.kind === 'score' && !playsIn(r) && !o.froze && !o.left, '확인하지 못함 은 놀아 본 뒤에만 됨. more 에 {"play": true} 를 더하고 run 을 다시 실행함'],
    [open(r) && r.kind !== 'score' && tried < 3 && !torn(o) && !o.froze && !o.left, '확인하지 못함 은 해 본 방법이 셋 이상이어야 함(지금 ' + tried + '가지). ' + MORE]
  ]) || (o.froze ? '' : r.kind === 'score' ? scoreProblem(r, o) : pressedProblem(r, o));
}

// ---------- 화면에서 본 것 ----------

/** { look, sheets, code, sure } sure 는 결함으로 세는 것: 글자 내용이 아니고 확대 그림으로 다시 본 것 */
export function lookOutcome(look, state) {
  const made = (state.looks || {})[lookId(look)], sheets = made && made.ok ? made.sheets : [];
  return { look, sheets, code: sheets.map((s) => s.code).join(''), sure: LOOKS[look.kind] && sheets.length > 0 };
}
export function lookProblem(o) {
  if (!o.sheets.length) return ''; // 확대 그림을 만들지 못한 것에는 묻지 않고 확인할 것으로 적음
  return firstOf([
    [!written(o.look.code) || !written(o.look.again), '확대 그림을 열고 code 와 again(확대 그림에서 다시 본 것)을 적음. 자리가 빗나갔으면 at 을 고치고 run 을 다시 실행함. 다시 보니 멀쩡하면 looks 에서 지움'],
    [!readCodes(o.look, o), 'code 가 확대 그림에 적힌 CODE 와 다름. 그림을 열어 적음']
  ]);
}
const lookWords = ({ look }) => nameOf(look.device) + ': ' + look.kind + '** ' + cell(look.saw) + '. 확대 그림에서 다시 본 것: ' + shown(look.again);
function doubtWords(o) {
  const why = o.sheets.length ? '그림의 작은 글자를 잘못 읽었을 수 있어 결함으로 세지 않음. 게임에 적힌 글을 직접 확인함. 확대 그림: ' + o.sheets[0].file : '확대 그림을 만들지 못해 다시 보지 못했으므로 결함으로 세지 않음. 화면에서 직접 확인함';
  return '- **' + lookWords(o) + '. ' + why;
}

// ---------- 잰 뒤에 지운 줄 ----------

/** 같은 조작의 줄인지 보는 이름. 자리와 시간은 고칠 수 있어 뺌 */
const sameRow = (r) => [r.device, ...(r.kind === 'score' ? ['score'] : [kindOf(r.do), r.do.key])].join(' ');
/** 잰 적이 있는데 지금 조작표에 없는 줄. 번호가 같은 줄, 남은 줄의 차례로 하나씩 짝지음 */
export function droppedRows(plan, state) {
  const left = [...plan.rows], take = (hit) => { const i = left.findIndex(hit); return i >= 0 && left.splice(i, 1).length > 0; };
  return list(state.measured).filter((m) => !take((r) => r.n === m.n && sameRow(r) === m.same)).filter((m) => !take((r) => sameRow(r) === m.same));
}
/** 잰 줄과 잰 값을 적어 둠. 지운 줄은 그대로 남김 */
export function noteMeasured(outs, plan, state) {
  state.measured = droppedRows(plan, state).concat(outs.filter((o) => !o.blocked && !o.error).map((o) => ({ n: o.row.n, same: sameRow(o.row), device: o.row.device, name: wayName(o.row.do, o.row.device), expect: o.row.expect, words: measuredWords(o) })));
}

// ---------- 보고 글 ----------

const shown = (v) => (written(v) ? cell(v) : '-');
const basisOf = (o) => o.basis ?? o.row.because;
/** 잰 것만으로 결함인 조작 줄: 게임이 멈췄거나, 해 본 방법이 모두 그대로. 한 판만 멈췄거나 가려졌거나 갈렸거나 떠난 줄은 아님 */
const plain = (o) => !o.left && (o.froze || (!o.hung && o.changed === false && !torn(o) && o.ways.every((d) => unmoved(d) && !d.j.veiled && !d.tried.some((t) => t.changed))));
/** 결함의 근거. 잰 것이 판정을 받치면 잰 값으로 만든 문장이나 빈 글(잰 것 칸이 이미 말함). 모델의 글은 그림에 없던 일이나 틀린 장 번호, 횟수가 섞이므로 잰 것이 받치지 않을 때만 */
function proofOf(o) {
  const { kind, frame } = o.row;
  if (kind !== 'score') return o.overruled ? o.basis : plain(o) ? '' : wrongWay(o) ? '누른 키와 반대쪽으로 옮겨 간 것으로 잼' : basisOf(o);
  const met = pointsAtBug(o) && o.main.events.find((e) => e.touch && (e.frame === frame || e.frame === frame + 1)); // 닿기 바로 앞 장을 적기도 함
  return met ? '(' + met.x + ', ' + met.y + ') 에 있던 움직이던 것이 ' + met.frame + '번 장에서 다른 것에 닿는 자리에서 사라졌고, 점수 자리는 그 뒤에도 그대로인 것으로 잼' : o.froze ? '' : basisOf(o);
}
const nameOf = (d) => DEVICES[d].name;
/** 휴대폰을 키로 시작했으면 실제 휴대폰에서는 못 하는 일임을 덧붙임 */
const fakeKeys = (acts, device) => (device === 'phone' && list(acts).some((a) => a.key) ? '(흉내 낸 키로 시작함. 실제 휴대폰에는 키보드가 없음)' : '');
function enterWords({ row: { device } }, state) {
  const { acts } = state.enter[device] || {};
  return wayName(acts, device) + fakeKeys(acts, device);
}
const actOf = (row) => (row.kind === 'score' ? '' : ' ' + (row.do.key || kindOf(row.do)));
/** 줄이 말하는 안내. 번호를 적지 않은 줄은 조작이 같은 줄의 번호를 씀. 시작이 아니면 기대도 같아야 함 */
function guideOf(row, rows) {
  const near = [...new Set(rows.filter((r) => r.guide && r.kind === row.kind && actOf(r) === actOf(row) && (r.kind === 'start' || r.expect === row.expect)).map((r) => r.guide))];
  return row.guide || (near.length === 1 ? near[0] : row.kind === 'start' ? '' : row.expect);
}
const sameGuide = (row, rows) => row.kind + ' ' + guideOf(row, rows) + actOf(row);
/** 같은 결함으로 셀 줄. 같은 안내를 말하고 조작이 같으면 기기가 달라도 하나. 한 기기에 그런 줄이 여럿이면(단추 둘) 기대와 자리로 나눔 */
function bugKey({ row, idle }, rows) {
  if (idle) return 'idle'; // 어느 조작의 탓도 아니라 줄과 기기가 여럿이어도 한 건
  const base = sameGuide(row, rows), peers = rows.filter((r) => sameGuide(r, rows) === base), place = (r) => JSON.stringify([r.do.tap, r.do.drag]);
  if (!peers.some((r, i) => peers.findIndex((x) => x.device === r.device) !== i)) return base;
  const places = [...new Set(peers.filter((r) => r.device === row.device && r.expect === row.expect).map(place))];
  return base + ' ' + row.expect + ' ' + places.indexOf(place(row));
}
/** 끝 글자의 받침에 맞춘 "으로는" 이나 "로는". 받침이 없거나 ㄹ 이면 "로는". 한글이 아닌 끝은 "키(ArrowLeft)" 뿐 */
const by = (name) => name + (/[가-힣]$/.test(name) && ![0, 8].includes((name.charCodeAt(name.length - 1) - 0xac00) % 28) ? '으로는' : '로는');
/** 조작 줄의 결함 제목. 방법마다 갈렸으면 안 된 자리와 바뀐 자리를 함께 말함 */
function pressTitle(group, rows) {
  const splits = group.map((o) => splitOf(o, rows)), fine = [...new Set(splits.flatMap((s) => (s ? s.fine : [])))];
  const acts = [...new Set(group.flatMap((o, i) => (splits[i] ? splits[i].bad : shortName(o.row.do, o.row.device))))].join(', ');
  return by(acts) + (group[0].row.kind === 'start' ? ' 시작되지 않음' : ' 안내대로 되지 않음') + (fine.length ? '. ' + fine.join(', ') + ' 때는 바뀜' : '');
}
const frameWords = (o, frame) => frame + '번 장(시작하고 약 ' + ((frame * o.main.shown.every) / 1000).toFixed(1) + '초 뒤)';
/** 되풀이할 순서. act 는 마지막에 할 것 */
function stepsText(o, devices, state, act) {
  const r = o.row, enter = r.kind === 'start' ? '' : enterWords(o, state);
  return ['게임을 새로 엶(' + devices + ')', ...(enter ? ['시작: ' + enter] : []), ...list(r.prep).map((a) => actName(a, r.device)), act].map((s, k) => k + 1 + ') ' + s).join(' ');
}
/** 잰 것은 결함을 가리키는데 모델이 확인하지 못한 줄. 결함으로 세지 않되 보고 맨 위에 냄 */
function suspectText(o, state) {
  const frames = touched(o).map((t) => t.frame), name = nameOf(o.row.device);
  return ['- **' + name + ': 잰 것은 점수나 목숨 숫자가 안내대로 바뀌지 않는 결함을 가리킴** (줄 ' + o.row.n + '). 기대: ' + cell(o.row.expect) + '. 움직이던 것이 다른 것에 닿아 사라진 ' + frames.join(', ') + '번 장에서 숫자가 그대로임. 에이전트의 판정은 확인하지 못함. 직접 확인할 것',
    '   - 되풀이할 순서: ' + stepsText(o, name, state, o.main.way.name + '. ' + frameWords(o, frames[0]) + '에 닿은 것으로 잼'), ...o.sheets.slice(0, 1).map((s) => '   - 확대 그림: ' + s.file)];
}
/** 잰 것은 결함을 가리키는데 모델이 움직임 말고 다른 까닭으로 확인하지 못한 조작 줄 */
function pointedText(o, state) {
  const name = nameOf(o.row.device);
  return ['- **' + name + ': 잰 것은 ' + by(shortName(o.row.do, o.row.device)) + ' 안내대로 되지 않는 결함을 가리킴** (줄 ' + o.row.n + '). 기대: ' + cell(o.row.expect) + '. ' + stillWords(o) + '. 같은 기기의 ' + pairWords(o.pointed) + '. 에이전트의 판정은 확인하지 못함. 직접 확인할 것',
    '   - 되풀이할 순서: ' + stepsText(o, name, state, name + ' ' + doneWords(o))];
}
const namesOf = (group) => [...new Set(group.map((o) => nameOf(o.row.device)))].join(', ');
/** keyOf 가 같은 것끼리 모음. 처음 나온 차례대로 */
function gather(all, keyOf) {
  const groups = new Map();
  for (const o of all) groups.set(keyOf(o), (groups.get(keyOf(o)) || []).concat(o));
  return [...groups.values()];
}
/** 묶음의 제목. 한 줄만 멈췄거나 자리마다 갈렸으면 기기마다 나눠 말함 */
function bugTitle(group, rows) {
  if (group[0].idle) return '아무것도 하지 않아도 게임이 멈춤';
  const parts = gather(group, (o) => (o.froze ? '멈춤' : o.row.kind === 'score' ? Boolean(o.row.at) : splitOf(o, rows) ? o.row.n : ''));
  const say = ([o, ...more]) => (o.froze ? [...new Set([o, ...more].map((x) => x.stuck.name))].join(', ') + ' 뒤에 게임이 멈춤(그대로 두면 멈추지 않음)' : o.row.kind !== 'score' ? pressTitle([o, ...more], rows) : o.row.at ? '점수나 목숨 숫자가 안내대로 바뀌지 않음' : '이기고 지는 것이 안내대로 되지 않음');
  return parts.length === 1 ? say(group) : parts.map((part) => namesOf(part) + ' ' + say(part)).join(' / ');
}
/** 결함을 되풀이하는 마지막 조작 */
function lastAct(o, devices) {
  if (o.idle) return '아무것도 하지 않고 ' + Math.ceil(filmLength(o.stuck) / 1000) + '초쯤 둠';
  if (o.row.kind !== 'score') return devices + ' ' + doneWords(o);
  return o.main.way.name + (Number.isInteger(o.row.frame) ? '. ' + frameWords(o, o.row.frame) + '에 그 행동이 일어남' : '');
}
/** 묶인 줄마다 제 글을 냄. 글이 같은 줄은 한 번만 적고, 갈리면 어느 기기의 것인지 붙임(한 기기에 줄이 여럿이면 줄 번호도). words 는 (줄의 결과, 기기 이름) 을 받음 */
function eachRow(label, group, words) {
  const twin = (o) => group.some((x) => x !== o && x.row.device === o.row.device), whose = (o) => nameOf(o.row.device) + (twin(o) ? ' ' + o.row.n + '번 줄' : '');
  return gather(group.filter((o) => filled(words(o, ''))), (o) => words(o, '')).map((same) => '   - ' + label + (same.length === group.length ? '' : '(' + same.map(whose).join(', ') + ')') + ': ' + words(same[0], namesOf(same)));
}
function bugText(group, i, plan, state) {
  const all = group[0].idle ? group.filter((o, k) => group.findIndex((x) => x.row.device === o.row.device) === k) : group; // 그대로 두어도 멈추는 것은 줄마다 같은 일이라 기기마다 한 줄만
  const works = group[0].row.kind === 'start' ? [...new Set(plan.rows.filter((x) => x.kind === 'start' && x.verdict === '됨').map((x) => actName(x.do, x.device) + '(' + nameOf(x.device) + ')' + fakeKeys(x.do, x.device)))] : [];
  return [i + 1 + '. **' + namesOf(group) + ': ' + bugTitle(group, plan.rows) + '** (줄 ' + group.map((x) => x.row.n).join(', ') + ')',
    ...eachRow('되풀이할 순서', all, (o, devices) => stepsText(o, devices, state, lastAct(o, devices))), ...eachRow('기대', all, (o) => cell(o.row.expect)),
    ...eachRow('앞 그림', all, (o) => shown(cells(o)[0])), ...eachRow('뒤 그림', all, (o) => shown(cells(o)[1])), ...eachRow('잰 것', all, measuredWords),
    ...eachRow('근거', all, (o) => (filled(proofOf(o)) ? cell(proofOf(o)) : '')), ...(works.length ? ['   - 되는 시작 방법: ' + works.join(', ')] : [])];
}
function tableOf(outs) {
  const rows = outs.map((o) => [o.row.n, nameOf(o.row.device), doneWords(o), o.row.expect, ...cells(o).map(shown), measuredWords(o), o.blocked ? VERDICTS[2] : unpromised(o) ? '확인할 것' : o.row.verdict]);
  return ['| 줄 | 기기 | 한 것 | 기대 | 앞 그림 | 뒤 그림 | 잰 것 | 판정 |', '|---|---|---|---|---|---|---|---|', ...rows.map((r) => '| ' + r.map(cell).join(' | ') + ' |')];
}
/** 안내에서 확인하지 못한 키가 답하지 않은 것. 안내의 약속이 없으니 결함으로 세지 않음. 게임을 멈추게 했거나 한 번이라도 바뀐 키는 게임이 듣는 키라 판정대로 셈 */
const unpromised = (o) => o.row.verdict === '결함' && !o.froze && (o.said === false || o.said === null) && o.ways.length > 0 && o.ways.every((d) => unmoved(d) && !d.tried.some((t) => t.changed));
const promiseWords = (o) => '- **' + nameOf(o.row.device) + ': ' + by(shortName(o.row.do, o.row.device)) + ' 바뀌지 않음** (줄 ' + o.row.n + '). ' + (o.said === false ? '안내에 없는 키라' : '안내에서 이 키를 확실히 읽지 못해') + ' 결함으로 세지 않음. 화면의 안내가 이 키를 말하는지 직접 확인함. 기대: ' + cell(o.row.expect) + '. 잰 것: ' + cell(measuredWords(o));
const droppedWords = (m) => '- 잰 뒤에 조작표에서 지운 줄: ' + nameOf(m.device) + ' ' + cell(m.name) + '. 기대: ' + cell(m.expect) + '. 잰 것: ' + cell(m.words);
function unread(plan) {
  const parts = unreadParts(plan);
  return [...new Set(parts.map((p) => p.n))].map((n) => '- 안내 ' + n + '번에서 어느 조작의 말인지 확실히 읽지 못해 조작표에 요구하지 않은 부분: ' + parts.filter((p) => p.n === n).map((p) => '"' + cell(p.text) + '"').join(', '));
}
function limitsOf(outs, plan, state) {
  const open = outs.filter((o) => o.blocked || o.row.verdict === VERDICTS[2]);
  return open.map((o) => '- ' + o.row.n + '번 줄 확인하지 못함: ' + (o.blocked ? '게임에 들어가지 못함' + (o.why ? '(' + cell(o.why) + ')' : '') : cell(basisOf(o))) + touched(o).filter((t) => o.row.saw && o.row.saw[t.frame]).map((t) => '. ' + t.frame + '번 장: ' + cell(o.row.saw[t.frame])).join('') + (o.main && o.main.way.play && o.main.runs.length ? '. 잰 것: ' + cell(measuredWords(o)) : '') + '. 해 본 방법: ' + ([...new Set(o.tried)].map(cell).join(', ') || '없음'))
    .concat(unread(plan), droppedRows(plan, state).map(droppedWords))
    .concat(plan.skip.filter((s) => s && filled(s.why)).map((s) => '- 해 보지 않음: ' + (s.guide === 'score' ? '점수나 목숨' : '안내 "' + cell(plan.guide[s.guide - 1]) + '"') + ' (' + cell(s.why) + ')'),
      '- 브라우저에서 흉내 낸 화면과 입력으로 봤음(' + Object.keys(state.devices).map((d) => nameOf(d) + ' ' + DEVICES[d].width + 'x' + DEVICES[d].height).join(', ') + '). 실제 기기에서는 다를 수 있음',
      '- 사용자 몫: 손맛, 소리, 난이도, 실제 휴대폰에서의 터치 느낌');
}
/** 다 맞을 때의 보고 글(줄의 배열) */
export function reportText(outs, plan, state, dir) {
  const bugs = gather(outs.filter((x) => x.row.verdict === '결함' && !x.blocked && !unpromised(x)), (o) => bugKey(o, plan.rows));
  const seen = plan.looks.map((l) => lookOutcome(l, state)), sure = seen.filter((o) => o.sure), doubts = seen.filter((o) => !o.sure), keys = outs.filter(unpromised), n = bugs.length + sure.length;
  const looks = sure.map((o, i) => bugs.length + i + 1 + '. **' + lookWords(o));
  const unsure = outs.filter((o) => !o.blocked && suspect(o)), aside = outs.filter((o) => o.pointed), alert = unsure.length || aside.length ? ['먼저 직접 확인할 것(결함 수에 넣지 않음)', ...unsure.flatMap((o) => suspectText(o, state)), ...aside.flatMap((o) => pointedText(o, state)), ''] : [];
  const left = state.left ? ['보지 않은 기기: ' + state.left.devices.map(nameOf).join(', ') + '. 사용자의 말로 적은 까닭: "' + cell(state.left.because) + '"', ''] : [];
  return ['## play-qa 결과: 실제 결함 ' + n + '건', '', ...alert, ...left, '대상: ' + state.target, '줄마다 게임을 새로 열어 조작 하나만 하고 앞뒤 화면을 견줬습니다. 게임 파일은 고치지 않았습니다.', '', '### 조작표', ...tableOf(outs), '',
    '실제 결함: ' + n + '건', ...bugs.flatMap((g, i) => bugText(g, i, plan, state)), ...looks, '', ...(doubts.length || keys.length ? ['### 확인할 것(결함으로 세지 않음)', ...keys.map(promiseWords), ...doubts.map(doubtWords), ''] : []),
    '### 콘솔', ...(state.errors.length ? state.errors.map((e) => '- ' + cell(e)) : ['오류 없음']), '', '### 한계와 사용자 몫', ...limitsOf(outs, plan, state), '- 그림: ' + dir];
}
/** report 가 내는 출력. 할 일은 맨 끝에 둠: 앞에 두었더니 긴 표를 읽는 사이에 잊고, 머리말을 붙이고 칸을 빼고 다시 써서 답한 세션이 있음 */
export function sendLines(text, file) {
  const fix = text[0].endsWith(' 0건') ? '' : '게임까지 고칠 요청이면 SKILL.md 의 수정 루프를 먼저 함. ';
  return ['같은 글이 ' + file + ' 에 있음. 출력이 잘렸거나 한글이 깨져 보이면 그 파일을 파일 도구로 읽음', '', '[보낼 글]', ...text, '[보낼 글 끝]',
    '[지금 할 일] ' + fix + '사용자는 이 출력을 보지 못함. 두 표지 사이의 글만 글자 그대로, 표의 칸(잰 것 포함)과 줄도 모두 그대로 마지막 답으로 보냄. 답의 첫 줄은 "## play-qa 결과" 로 시작하고 마지막 줄은 "- 그림:" 줄로 끝남. 그 앞뒤에 머리말, 참고, 요약, 원인 추정을 포함해 아무 글도 쓰지 않음'];
}
