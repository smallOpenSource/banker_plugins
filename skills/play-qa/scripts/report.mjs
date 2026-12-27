// report.mjs - 잰 값을 말로 옮기고, 모델이 적은 판정을 잰 값과 그림의 CODE 에 견줘 본 뒤 보고 글을 냄
import { VERDICTS, actName, filled, list, shortName, wayName } from './plan.mjs';
import { DEVICES, kindOf } from './player.mjs';
import { START_SHARE, controlId, judge, waysOf } from './work.mjs';

const good = (v) => list(v).filter((r) => r.ok);
const digits = (v) => String(v === undefined ? '' : v).replace(/\D/g, '');
const cell = (v) => String(v).replace(/\s*\r?\n\s*/g, ' ').replace(/\|/g, '/').trim();
const WANT = { ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0], ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1] };

// ---------- 한 줄의 결과 ----------

function watched(way, state) {
  const runs = good(state.runs[way.id]);
  return { way, runs, ready: runs.length > 0, blank: runs.some((r) => r.score.blank), noisy: runs.every((r) => r.score.noisy),
    changes: runs.flatMap((r) => r.score.changes), events: runs.flatMap((r) => r.events), frames: Math.max(0, ...runs.map((r) => r.frames)), sheets: runs.flatMap((r) => list(r.sheets)) };
}
function pressed(way, state) {
  const probe = state.probes[way.id], ready = good(state.runs[way.id]).length > 1 && good(state.controls[controlId(way)]).length > 0;
  return { way, ready, j: ready ? judge(way, state) : null, tried: probe && probe.ok ? probe.tried : [], sheets: list(state.sheets[way.id] && state.sheets[way.id].sheets) };
}
const anyOf = (seen) => (seen.includes(true) ? true : seen.includes(null) ? null : false);
const scoreSeen = (d) => (d.noisy ? null : d.changes.length > 0);
// 시작인데 조금만 바뀌었거나 도로 돌아온 것은 기계가 가르지 않음
const pressSeen = (d) => (d.way.kind === 'start' && d.j.changed && !(d.j.stays && d.j.share >= START_SHARE) ? null : d.j.changed);
/** { row, ways, blocked, error, sheets, code, tried, changed } changed 는 true, false, null(가를 수 없음) */
export function outcome(row, plan, state) {
  const ways = waysOf(row, plan, state), enter = state.enter[row.device], score = row.kind === 'score';
  if (!ways) return { row, blocked: true, ways: [], sheets: [], tried: (enter && enter.tried) || [] };
  const done = ways.map((w) => (score ? watched(w, state) : pressed(w, state))), ready = done.filter((d) => d.ready);
  const failed = ways.flatMap((w) => [...list(state.runs[w.id]), ...(score ? [] : list(state.controls[controlId(w)]))]).filter((r) => !r.ok).map((r) => r.error);
  if (!ready.length) return { row, error: failed[0] || '아직 해 보지 않음', ways: [], sheets: [], tried: [] };
  const sheets = done.flatMap((d) => d.sheets), tried = ready.flatMap((d) => [d.way.name, ...(d.tried || []).map((t) => t.name)]);
  return { row, ways: ready, sheets, code: sheets.map((s) => s.code).join(''), tried, changed: anyOf(ready.map(score ? scoreSeen : pressSeen)) };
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
  if (j.split) return '같은 조작인데 ' + j.runs + '번 가운데 ' + j.hits + '번만 바뀌어 기계가 가르지 못함';
  if (j.changed === null) return '화면 거의 모두가 저절로 바뀌어 조작의 결과를 기계가 가를 수 없음';
  if (!j.changed) {
    const other = d.tried.filter((t) => t.changed), torn = d.tried.filter((t) => t.changed === null), same = d.tried.length - other.length - torn.length;
    return j.runs + '번 다 조작 앞뒤가 그대로' + (j.hits ? '(' + j.hits + '번 바뀐 것은 서로 다른 자리)' : '') + (same ? '. 다른 방법 ' + same + '가지도 그대로' : '') + (other.length ? '. 그러나 ' + other[0].name + ' 때는 바뀜' : '') + (torn.length ? '. ' + torn[0].name + ' 때는 잴 때마다 달라 가르지 못함' : '');
  }
  const w = j.where, where = j.share > 0.5 ? '화면이 거의 모두 바뀜' : '조작한 때만 (' + w.x + ', ' + w.y + ') 에서 ' + w.w + 'x' + w.h + ' 자리가 바뀜';
  return where + '(' + j.hits + '/' + j.runs + '번)' + (moved.length ? '. 옮겨 간 쪽: ' + moved.join(' / ') : '') + (j.random ? '. 저절로 움직이는 것이 판마다 달라 그림으로 한 번 더 봄' : '');
}
function watchedWords(d) {
  if (d.blank) return '점수 자리(at)에 글자가 없음. 눈금을 다시 읽어 at 을 고침';
  const score = d.noisy ? '점수 자리가 쉬지 않고 바뀌어 잴 수 없음' : d.changes.length ? '점수 자리가 바뀐 장 ' + d.changes.slice(0, 6).join(', ') : '점수 자리는 ' + d.frames + '장 내내 그대로(' + d.runs.length + '번)';
  const events = d.runs[0].events.length ? d.runs[0].events : d.events;
  return score + '. ' + (events.length ? '살펴볼 장 ' + events.slice(0, 5).map((e) => e.frame + '(' + e.how + ', ' + e.x + ', ' + e.y + ')').join(', ') : '따로 살펴볼 장을 찾지 못함');
}
export function measuredWords(o) {
  if (o.blocked) return '이 기기에서 게임에 들어가지 못해 해 보지 못함';
  if (o.error) return '끝내지 못함: ' + o.error;
  return o.ways.map((d) => (o.ways.length > 1 ? d.way.name + ': ' : '') + (o.row.kind === 'score' ? watchedWords(d) : pressedWords(d))).join(' / ');
}

// ---------- 판정이 근거에 맞는지 ----------

/** 같은 조건으로 다시 재어 갈린 줄. 방법이 셋이 안 돼도 확인하지 못함 으로 둘 수 있음 */
const torn = (o) => o.ways.some((d) => (d.j && d.j.split) || (d.tried || []).some((t) => t.changed === null));
const reason = (r) => filled(r.because) && r.because.trim().length >= 6;
function wrongWay(o) {
  const want = WANT[o.row.do.key], moved = o.ways[0] && o.ways[0].j && o.ways[0].j.moved.filter(Boolean);
  if (!want || !moved || !moved.length) return false;
  return moved.every((m) => { const along = want[0] ? m.dx * want[0] : m.dy * want[1], side = want[0] ? Math.abs(m.dy) : Math.abs(m.dx); return along < -4 && -along > side; });
}
// [걸린 때, 할 말] 의 차례. 처음 걸린 것 하나만 말함
const firstOf = (rules) => (rules.find(([hit]) => hit) || [false, ''])[1];
function pressedProblem(r, o) {
  const good = r.verdict === '됨', bad = r.verdict === '결함', why = reason(r), other = o.ways.some((d) => d.tried.some((t) => t.changed));
  return firstOf([
    [good && o.changed === false, '조작 앞뒤가 그대로라 됨 이 아님. 결함 이거나, 방법을 more 에 더해 다시 해 봄'],
    [good && !why && wrongWay(o), '키와 반대쪽으로 움직인 것으로 잼. 그림을 다시 보고, 그래도 됨 이면 because 에 까닭을 적음'],
    [o.changed === null && !why, '기계가 가르지 못한 줄임. 그림에서 본 근거를 because 에 적음'],
    [bad && o.changed && !why, '조작한 때만 바뀐 자리가 있음. 그런데도 결함이면 무엇이 안내와 다른지 because 에 적음'],
    [bad && !o.changed && other && !why, '다른 방법으로는 바뀌었음. do 의 자리를 고쳐 다시 하거나, 그래도 결함인 까닭을 because 에 적음'],
    [bad && !o.changed && torn(o) && !why, '다른 방법은 잴 때마다 갈렸음. 확인하지 못함 으로 두거나, 그림에서 본 결함의 근거를 because 에 적음']
  ]);
}
const namesFrame = (r, events) => events.some((e) => new RegExp('(?<!\\d)' + e.frame + '(?!\\d)').test(r.because || ''));
function scoreProblem(r, o) {
  const events = o.ways.flatMap((d) => d.events), frames = Math.max(...o.ways.map((d) => d.frames)), bad = r.verdict === '결함', why = reason(r);
  const framed = Number.isInteger(r.frame) && r.frame >= 0 && r.frame < frames, open = r.verdict === VERDICTS[2] && events.length > 0 && !o.changed;
  return firstOf([
    [o.ways.some((d) => d.blank), '점수 자리(at)에 글자가 없음. play 그림의 눈금으로 at 을 고치고 run 을 다시 실행함'],
    [r.verdict === '됨' && o.changed === false, '점수 자리가 내내 그대로라 됨 이 아님. 행동이 된 장이 있으면 결함, 없으면 more 에 다른 방법을 더함'],
    [o.changed === null && !why, '점수 자리를 잴 수 없었음. 그림에서 읽은 값을 because 에 적음'],
    [bad && o.changed && !why, '점수 자리가 바뀌었음. 그런데도 결함이면 무엇이 안내와 다른지 because 에 적음'],
    [bad && !framed, '행동이 된(대상이 닿거나 번쩍이거나 사라진) 장의 번호를 frame 에 적음. 그런 장이 없으면 more 에 다른 방법을 더함'],
    [bad && !events.length && !why, '기계는 행동이 된 장을 찾지 못했음. ' + r.frame + '번 장에서 무엇이 닿았는지 because 에 적음'],
    [open && !namesFrame(r, events), '살펴볼 장 ' + events.slice(0, 4).map((e) => e.frame).join(', ') + ' 에서 숫자를 견줌. 대상이 닿았는데 숫자가 그대로면 결함. 닿은 것이 아니면 그 장 번호와 본 것을 because 에 적음']
  ]);
}
const written = (v) => filled(String(v ?? ''));
/** 한 줄에서 고칠 것 하나. 없으면 빈 글 */
export function verdictProblem(o) {
  const r = o.row, tried = new Set(o.tried).size, pictures = '그림 ' + o.sheets.length + '장을 ';
  if (o.blocked) return tried >= 3 ? '' : '게임에 들어가지 못함. 화면을 보고 enter.' + r.device + ' 에 되는 시작 조작을 적음';
  if (o.error) return o.error + '. run 을 다시 실행함';
  return firstOf([
    [!written(r.code) || !written(r.verdict), pictures + '열고 code, before, after, verdict 를 적음'],
    [digits(r.code) !== o.code, 'code 가 그림에 적힌 CODE 와 다름. ' + pictures + '차례로 열어 모두 적음'],
    [VERDICTS.indexOf(r.verdict) < 0, 'verdict 는 ' + VERDICTS.join(', ') + ' 가운데 하나'],
    [!written(r.before) || !written(r.after), 'before 와 after 에 그림에서 본 자리나 값을 적음'],
    [r.verdict === VERDICTS[2] && ((tried < 3 && !torn(o)) || !reason(r)), '확인하지 못함 은 해 본 방법이 셋 이상이고 because 에 까닭이 있어야 함(지금 ' + tried + '가지). more 에 다른 방법을 더하고 run 을 다시 실행함']
  ]) || (r.kind === 'score' ? scoreProblem(r, o) : pressedProblem(r, o));
}

// ---------- 보고 글 ----------

const nameOf = (d) => DEVICES[d].name;
const enterWords = (o, state) => wayName((state.enter[o.row.device] || {}).acts, o.row.device);
/** 같은 결함으로 셀 줄. 기기만 다르고 조작이 같으면 하나 */
const bugKey = ({ row }) => (row.kind === 'score' ? 'score ' + (row.guide || row.expect) : row.kind + ' ' + (row.do.key || kindOf(row.do)));
function bugText(group, i, plan, state) {
  const [o] = group, r = o.row, devices = [...new Set(group.map((x) => nameOf(x.row.device)))].join(', '), enter = r.kind === 'start' ? '' : enterWords(o, state);
  const works = r.kind === 'start' ? [...new Set(plan.rows.filter((x) => x.kind === 'start' && x.verdict === '됨').map((x) => actName(x.do, x.device)))] : [];
  const acts = r.kind === 'score' ? '' : [...new Set(group.map((x) => shortName(x.row.do, x.row.device)))].join(', ');
  const what = r.kind === 'score' ? '점수나 목숨 숫자가 안내대로 바뀌지 않음' : acts + (r.kind === 'start' ? ': 해도 시작되지 않음' : ': 안내대로 되지 않음');
  const steps = ['게임을 새로 엶(' + devices + ')', ...(enter ? ['시작: ' + enter] : []), ...list(r.prep).map((a) => actName(a, r.device)),
    r.kind === 'score' ? wayName(r.do, r.device) + '. ' + r.frame + '번 장(시작하고 약 ' + ((r.frame * o.ways[0].runs[0].every) / 1000).toFixed(1) + '초 뒤)에 그 행동이 일어남' : group.map((x) => nameOf(x.row.device) + ' ' + wayName(x.row.do, x.row.device)).join(' / ')];
  return [i + 1 + '. **' + devices + ': ' + what + '** (줄 ' + group.map((x) => x.row.n).join(', ') + ')', '   - 되풀이할 순서: ' + steps.map((s, k) => k + 1 + ') ' + s).join(' '),
    '   - 기대: ' + cell(r.expect), '   - 앞 그림: ' + cell(r.before), '   - 뒤 그림: ' + cell(r.after), '   - 잰 것: ' + measuredWords(o)]
    .concat(filled(r.because) ? ['   - 근거: ' + cell(r.because)] : [], works.length ? ['   - 되는 시작 방법: ' + works.join(', ')] : []);
}
function tableOf(outs) {
  const rows = outs.map((o) => [o.row.n, nameOf(o.row.device), wayName(o.row.do, o.row.device), o.row.expect, o.blocked ? '-' : o.row.before, o.blocked ? '-' : o.row.after, measuredWords(o), o.blocked ? VERDICTS[2] : o.row.verdict]);
  return ['| 줄 | 기기 | 한 것 | 기대 | 앞 그림 | 뒤 그림 | 잰 것 | 판정 |', '|---|---|---|---|---|---|---|---|', ...rows.map((r) => '| ' + r.map(cell).join(' | ') + ' |')];
}
function limitsOf(outs, plan, state) {
  const open = outs.filter((o) => o.blocked || o.row.verdict === VERDICTS[2]);
  return open.map((o) => '- ' + o.row.n + '번 줄 확인하지 못함: ' + (o.blocked ? '게임에 들어가지 못함' : cell(o.row.because)) + '. 해 본 방법: ' + [...new Set(o.tried)].map(cell).join(', '))
    .concat(plan.skip.filter((s) => s && filled(s.why)).map((s) => '- 해 보지 않음: ' + (s.guide === 'score' ? '점수나 목숨' : '안내 "' + cell(plan.guide[s.guide - 1]) + '"') + ' (' + cell(s.why) + ')'),
      '- 브라우저에서 흉내 낸 화면과 입력으로 봤음(' + Object.keys(state.devices).map((d) => nameOf(d) + ' ' + DEVICES[d].width + 'x' + DEVICES[d].height).join(', ') + '). 실제 기기에서는 다를 수 있음',
      '- 사용자 몫: 손맛, 소리, 난이도, 실제 휴대폰에서의 터치 느낌');
}
/** 다 맞을 때의 보고 글(줄의 배열) */
export function reportText(outs, plan, state, dir) {
  const groups = new Map();
  for (const o of outs.filter((x) => x.row.verdict === '결함' && !x.blocked)) groups.set(bugKey(o), (groups.get(bugKey(o)) || []).concat(o));
  const bugs = [...groups.values()], n = bugs.length + plan.looks.length;
  const looks = plan.looks.flatMap((l, i) => [bugs.length + i + 1 + '. **' + nameOf(l.device) + ': 화면 결함** ' + cell(l.saw)]);
  return ['## play-qa 결과: 실제 결함 ' + n + '건', '', '대상: ' + state.target, '줄마다 게임을 새로 열어 조작 하나만 하고 앞뒤 화면을 견줬습니다. 게임 파일은 고치지 않았습니다.', '', '### 조작표', ...tableOf(outs), '',
    '실제 결함: ' + n + '건', ...bugs.flatMap((g, i) => bugText(g, i, plan, state)), ...looks, '',
    '### 콘솔', ...(state.errors.length ? state.errors.map((e) => '- ' + cell(e)) : ['오류 없음']), '', '### 한계와 사용자 몫', ...limitsOf(outs, plan, state), '- 그림: ' + dir];
}
