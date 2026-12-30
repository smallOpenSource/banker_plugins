// work.mjs - 조작표에서 남은 일 하나(새 페이지 한 번)를 골라 하고 state.json 에 적음. 끊겨도 다음에 이어서 함
import { createHash, randomInt, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CELL, biggest, both, countOn, restless, spread, without } from './measure.mjs';
import { sleep } from './cdp.mjs';
import { isPlay, list, readAct, shortName, wayName } from './plan.mjs';
import { DEVICES, film, kindOf, lengthOf, load, perform, withGame } from './player.mjs';

const EVERY = 120, WATCH_EVERY = 200, CONTROL_MORE = 500; // 대조는 조작보다 길게 찍어 저절로 가는 데까지 덮음
const TAIL = { start: 1500, move: 500, score: 0 };
export const START_SHARE = 0.03; // 시작으로 볼 만큼 바뀐 칸의 몫(그려진 칸에 견줌)
const DEATHS = 3;         // 같은 일을 하다 브라우저가 이만큼 죽으면 그 일의 실패로 셈
const DEAD = /the browser (exited|was closed)/;
const RANDOM_RUNS = 5, RANDOM_CONTROLS = 8; // 무작위 게임에서 겹친 변화가 우연인지 보려고 찍는 조작한 판과 그대로 둔 판의 수
const COVERED = 0.85;     // 저절로 바뀌는 칸이 놀이판을 이만큼 덮으면 조작한 것도 가렸을 수 있음. 배를 제대로 잰 게임은 0.8 까지, 놓친 게임은 0.91 부터였음
export const PLAYS = 3;   // 점수가 그대로일 때 노는 판의 수. 판마다 조작의 길이와 차례가 다름
const TRIES = 2;          // 한 일이 오류로 끝났을 때 다시 해 보는 수

const hash = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 10);
export function readState(dir) { return JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); }
export function writeState(dir, state) {
  const file = path.join(dir, 'state.json'), part = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(part, JSON.stringify(state));
  fs.renameSync(part, file);
}

// ---------- 방법 하나 ----------

/** 줄의 방법들(do 와 more). id 가 같으면 이미 한 것을 다시 하지 않음 */
export function waysOf(row, plan, state) {
  const enter = row.kind === 'start' || plan.noStart ? [] : enterOf(row.device, state);
  if (!enter) return null;
  return [row.do, ...list(row.more)].map((way) => {
    const play = isPlay(way) && playOf(row, plan, state), acts = play ? playActs(play, 0) : list(way), base = { device: row.device, kind: row.kind, enter, prep: list(row.prep), settle: plan.settle || 0 };
    const what = row.kind === 'score' ? { ...base, acts, at: row.at, secs: play ? play.secs : row.secs || 12, ...(play ? { play } : {}) } : { ...base, acts };
    return { ...what, id: hash(what), name: play ? playName(play, row.device) : wayName(way, row.device) };
  });
}
/** 앞서 들어간 방법. 들어가지 못했으면 null */
const enterOf = (device, state) => (state.enter[device] && state.enter[device].ok ? state.enter[device].acts : null);
export const filmLength = (way) => Math.max((way.secs || 0) * 1000, way.acts.reduce((s, a) => s + lengthOf(a), 0) + TAIL[way.kind]);
export const controlId = (way) => hash([way.device, way.enter, way.prep, way.settle, Math.ceil(filmLength(way) / 500)]);
const again = (was, now) => (now.ok ? now : { ...now, failed: ((was && was.failed) || 0) + 1 });
const settled = (e) => e && (e.ok || e.failed >= TRIES);
const good = (runs) => list(runs).filter((r) => r.ok);
/** 그 방법을 하고 게임이 멈춘 판의 수 */
export const hungIn = (way, state) => list(state.runs[way.id]).filter((r) => r.hung).length;
const hungStill = (way, state) => list(state.controls[controlId(way)]).filter((r) => r.hung).length;
/** 그대로 두어도 게임이 멈춘 판의 수. 모두 두 번 이상 멈췄고 그 가운데 아무것도 넣지 않은 판이 있을 때만, 아니면 0 */
export function idleHangs(way, state) {
  const runs = hungIn(way, state), still = hungStill(way, state), waits = way.acts.every((a) => kindOf(a) === 'wait');
  return (still || (waits && runs)) && runs + still >= TRIES ? runs + still : 0;
}
/** 그 조작이 게임을 멈춤: 새로 연 페이지에서 되풀이해도 멈추고, 그대로 둔 판은 멈추지 않음 */
export const freezes = (way, state) => hungIn(way, state) >= TRIES && good(state.controls[controlId(way)]).length > 0 && !hungStill(way, state);

// ---------- 놀아 보기 ----------

const AIMED = /^(?:Arrow|Key[WASD]$)/; // 누르는 동안 움직이는 키로 봄
const playName = (play, device) => '놀아 보기(' + ([...new Set(play.controls.map((c) => shortName(c, device)))].join(', ') || '화면 여러 곳 누르기') + ' 되풀이, ' + play.secs + '초)';
/** 놀 때 쓸 조작: 그 기기의 move 줄이 한 것. 게임을 멈추거나 떠나게 한 것과 일시정지, 다시 시작은 뺌. 하나도 없으면 화면 여러 곳을 누름 */
function playOf(row, plan, state) {
  const harmful = (r) => waysOf(r, plan, state).some((w) => list(state.runs[w.id]).some((x) => x.hung || x.left));
  const own = plan.rows.filter((r) => r.kind === 'move' && r.device === row.device && !readAct(r, plan).again && !harmful(r)).map((r) => r.do);
  return { secs: row.secs || 20, box: state.enter[row.device].play || state.devices[row.device].play, controls: own.filter((a, i) => own.findIndex((b) => JSON.stringify([a.key, a.tap, a.drag]) === JSON.stringify([b.key, b.tap, b.drag])) === i) };
}
/** 놀이판의 한쪽 끝에서 다른 끝까지 훑는 끌기. 적은 끌기의 방향(가로나 세로)을 따름 */
function sweep([from, to], box) {
  const wide = Math.abs(to[0] - from[0]) >= Math.abs(to[1] - from[1]), low = wide ? box.x : box.y, size = wide ? box.w : box.h;
  return { drag: [from, ...[0.06, 0.94].map((u) => Math.round(low + size * u)).map((v) => (wide ? [v, from[1]] : [from[0], v]))], ms: 2400 };
}
function stroke(act, box, hold, { round, back }) {
  if (act.key) return { key: act.key, ms: AIMED.test(act.key) ? hold : Math.min(600, lengthOf(act)) };
  if (act.tap) return { tap: act.tap, ms: Math.min(600, lengthOf(act)) };
  const path = [act.drag[0], act.drag[act.drag.length - 1]];
  return round % 2 ? { drag: back ? path.reverse() : path, ms: lengthOf(act) } : sweep(path, box);
}
/** 한 판의 조작들. 첫 판은 앞의 30% 를 가만히 서 있다가, 그 뒤와 다른 판은 내내 조작을 번갈아 되풀이함. 누르는 길이는 판마다 다르되 늘 같은 차례 */
export function playActs({ controls, box, secs }, round) {
  const spots = [[0.5, 0.5], [0.3, 0.7], [0.7, 0.7], [0.5, 0.3]].map(([u, v]) => ({ tap: [Math.round(box.x + box.w * u), Math.round(box.y + box.h * v)], ms: 120 }));
  const own = controls.length ? controls : spots, acts = round ? [] : [{ wait: true, ms: secs * 300 }];
  let left = secs * (round ? 1000 : 700), seed = round * 131 + 7;
  for (let i = 0; left > 0; i++) {
    seed = (seed * 73 + 41) % 997;
    const act = stroke(own[i % own.length], box, 300 + (seed % 900), { round, back: Math.floor(i / own.length) % 2 });
    acts.push(act, { wait: true, ms: 200 });
    left -= lengthOf(act) + 200;
  }
  return acts;
}

// ---------- 잰 값 읽기 ----------

/** 저절로 바뀌는 것이 판마다 다른 게임. 대조를 둘씩 양쪽으로 견줘 앎. 잘못 짚어도 판을 더 찍을 뿐임 */
export function isRandom(controls) {
  const odd = (a, b) => (biggest(without(a.active, restless([b.active], a.cols, a.rows)), a.cols, a.rows)?.cells || 0) >= 3;
  return controls.some((a) => controls.some((b) => a !== b && odd(a, b)));
}
/** 적어도 m 판이 함께(한 칸 어긋남까지) 바꾼 칸 */
export function repeated(list, m, cols, rows) {
  const wide = list.map((on) => spread(on, cols, rows, 1));
  return Array.from(list[0], (x, i) => (list.some((on) => on[i] === '1') && wide.filter((on) => on[i] === '1').length >= m ? '1' : '0')).join('');
}
/** 조작한 판들(only: 저절로 바뀌는 칸을 뺀 것)이 함께 말하는 자리. { shared, hits, split, more } split 은 판마다 갈림, more 는 판을 더 찍어야 앎.
 * 무작위 게임에서는 저절로 간 것이 몇 판에서 우연히 겹칠 수 있어, 겹치면 다섯 판까지 찍어 모든 판에서 되풀이된 자리만 셈. 한 판만 빠졌으면 갈림 */
function agreed(only, random, cols, rows) {
  const n = only.length, on = (v) => countOn(v) > 0, hit = only.filter(on), some = hit.length;
  if (!random) {
    const shared = some > 1 ? hit.slice(1).reduce((a, b) => both(a, spread(b, cols, rows, 1)), hit[0]) : hit[0] || '', split = some > 0 && some < n;
    return { shared, hits: some, split: split && on(shared), more: n < 3 && split };
  }
  const every = repeated(only, n, cols, rows), whole = on(every), but = !whole && n > 3 ? repeated(only, n - 1, cols, rows) : '', split = on(but);
  return { shared: whole ? every : split ? but : '', hits: whole ? n : split ? n - 1 : some, split, more: n > 1 && n < RANDOM_RUNS && on(repeated(only, n < 4 ? 2 : n - 1, cols, rows)) };
}
/** 저절로 바뀌는 칸(quiet)이 놀이판(play, 화면 화소)을 덮은 몫 */
export function coverOf(quiet, play, { cols, scale }) {
  const size = CELL / scale, inside = (v, low, len) => v >= low && v < low + len;
  const board = Array.from(quiet).filter((v, i) => inside((i % cols + 0.5) * size, play.x, play.w) && inside((Math.floor(i / cols) + 0.5) * size, play.y, play.h));
  return board.length ? board.filter((v) => v === '1').length / board.length : 0;
}
/** 저절로 움직이는 것이 조작한 것을 가렸을 수 있는지. 판마다 다르거나, 놀이판을 거의 다 덮어 판마다 다른지도 가를 수 없는 때 */
function mayHide(way, state, quiet, run, random) {
  const play = (way.kind !== 'start' && state.enter[way.device]?.play) || state.devices[way.device].play;
  return random || Boolean(play) && coverOf(quiet, play, run) >= COVERED;
}
/** 방법 하나의 결과. { changed: true | false | null, where, moved, why } null 은 기계가 가를 수 없음(split 이면 판마다 갈림) */
export function judge(way, state) {
  const runs = good(state.runs[way.id]), controls = good(state.controls[controlId(way)]);
  const { cols, rows, scale } = runs[0], quiet = restless(controls.map((c) => c.active), cols, rows), random = isRandom(controls);
  const { shared, hits, split, more } = agreed(runs.map((r) => without(r.active, quiet)), random, cols, rows), where = shared && biggest(shared, cols, rows);
  const box = where && { x: Math.round(where.x / scale), y: Math.round(where.y / scale), w: Math.round(where.w / scale), h: Math.round(where.h / scale) };
  const all = state.devices[way.device].drawn, share = Math.min(1, countOn(shared) / all), last = runs.filter((r) => countOn(without(r.last, quiet)) / all >= START_SHARE).length;
  const out = { runs: runs.length, hits, share, more, stirs: countOn(quiet) > 0, stays: last * 2 > runs.length, rests: runs.filter((r) => countOn(without(r.last, quiet)) > 0).length * 2 > runs.length, where: box, random, veiled: mayHide(way, state, quiet, runs[0], random), moved: runs.map((r) => r.moved), faint: Math.max(...runs.map((r) => r.faint || 0)) };
  if (countOn(quiet) > quiet.length * 0.4 && !box) return { ...out, changed: null };
  if (!box && runs.some((r) => r.scrolled)) return { ...out, changed: null, scrolled: Math.max(...runs.map((r) => r.scrolled || 0)) }; // 페이지만 밀림
  if (split) return { ...out, changed: null, split: true }; // 같은 조작인데 판마다 갈림
  return { ...out, changed: Boolean(box) };
}

// ---------- 다른 자리, 다른 때 ----------

/** 두 번 다 그대로일 때 한 페이지에서 이어 해 볼 것. 자리를 잘못 짚은 것과 정말 안 되는 것을 가름 */
export function probesOf(way, play) {
  const act = way.acts[0], kind = kindOf(act), across = (u) => Math.round(play.x + play.w * u), down = (v) => Math.round(play.y + play.h * v);
  if (kind === 'key') return [{ first: { tap: [across(0.5), down(0.5)] }, act: { key: act.key, ms: Math.min(3000, lengthOf(act) * 2) }, note: '화면을 한 번 누른 뒤 ' }];
  if (kind === 'tap') {
    return [[0.5, 0.5], [0.5, 0.25], [0.5, 0.75], [0.5, 0.9]].map(([u, v]) => [across(u), down(v)])
      .filter((p) => Math.hypot(p[0] - act.tap[0], p[1] - act.tap[1]) > 40).slice(0, 3).map((p) => ({ act: { tap: p, ms: 250 }, note: '' }));
  }
  const from = act.drag[0], to = act.drag[act.drag.length - 1], keep = (v, low, size) => Math.round(Math.max(low + 4, Math.min(low + size - 4, v)));
  const dx = to[0] - from[0], dy = to[1] - from[1];
  return [0.5, 0.8, 0.92].map((v) => [across(0.5), down(v)])
    .map((p) => ({ act: { drag: [p, [keep(p[0] + dx, play.x, play.w), keep(p[1] + dy, play.y, play.h)]], ms: lengthOf(act) }, note: '' }));
}

// ---------- 일 하나 ----------

const gameOf = (state, plan, url) => ({ url, sure: Object.fromEntries(Object.entries(state.enter).map(([d, e]) => [d, Boolean(e.sure)])), settle: plan.settle === undefined ? 400 : plan.settle,
  boot: Object.fromEntries(Object.entries(state.devices).map(([d, v]) => [d, v.boot])), drawn: Object.fromEntries(Object.entries(state.devices).map(([d, v]) => [d, v.drawn])) });
function save(ctx, name, base64) {
  const file = path.join(ctx.dir, 'shots', name + '.png');
  fs.writeFileSync(file, Buffer.from(base64, 'base64'));
  return name;
}
/** 게임이 멈춘 판은 오류로 버리지 않고 앞 그림과 마지막 그림을 남김 */
async function orHung(ctx, way, control, work) {
  try { return await work(); } catch (e) {
    if (!e.hung) throw e;
    const name = control ? 'hc-' + controlId(way) + '-' + hungStill(way, ctx.state) : 'h-' + way.id + '-' + hungIn(way, ctx.state);
    return { ok: false, hung: true, error: e.message, files: { before: save(ctx, name + '-before', e.shots[0]), end: save(ctx, name + '-end', e.shots[e.shots.length - 1]) } };
  }
}
async function runOnce(ctx, way, control) {
  const id = control ? 'c-' + controlId(way) : 'r-' + way.id, n = list((control ? ctx.state.controls[controlId(way)] : ctx.state.runs[way.id])).length;
  const quiet = control ? undefined : quietOf(way, ctx.state);
  const [act] = way.acts, spot = !control && (act.tap || (act.drag && act.drag[0]));
  let outside = false;
  const got = await withGame(ctx.bw, ctx.game, way.device, way, async (page) => {
    if (spot) outside = await page.outside(spot);
    return film(page, control ? [{ wait: true, ms: Math.ceil(filmLength(way) / 500) * 500 + CONTROL_MORE }] : way.acts, { tail: control ? 0 : TAIL[way.kind], every: EVERY });
  });
  const keys = await load(ctx.bw, 'run', got.shots), seen = await ctx.bw.ask('lookAtRun', keys, got.endAt, quiet);
  await ctx.bw.ask('drop', 'run');
  const pick = { before: 0, end: control ? got.shots.length - 1 : got.endAt, peak: seen.peak, later: got.shots.length - 1 };
  const files = Object.fromEntries(Object.entries(pick).map(([k, i]) => [k, save(ctx, id + '-' + n + '-' + k, got.shots[i])]));
  return { ok: true, ...seen, files, scrolled: got.scrolled, left: got.left, outside };
}
function quietOf(way, state) {
  const c = good(state.controls[controlId(way)]);
  return restless(c.map((x) => x.active), c[0].cols, c[0].rows);
}
/** 다른 자리와 방법을 한 페이지에서 차례로 해 봄. silent 면 조작보다 길게 두기만 함. 저마다 바뀐 칸 */
async function probePass(ctx, way, probes, silent) {
  const seen = [];
  await withGame(ctx.bw, ctx.game, way.device, way, async (page) => {
    for (const p of probes) {
      if (p.first) { await perform(page, { ...p.first, ms: 120 }); await sleep(400); }
      const got = await film(page, [silent ? { wait: true, ms: lengthOf(p.act) + CONTROL_MORE * 2 } : p.act], { tail: 500, every: EVERY });
      seen.push(await ctx.bw.ask('lookAtRun', await load(ctx.bw, 'run', got.shots), got.endAt));
      await ctx.bw.ask('drop', 'run');
    }
  });
  return seen;
}
/** 다른 방법마다 바뀜(true), 그대로(false), 잴 때마다 갈림(null). random(무작위 게임)이면 되풀이되지 않은 것은 잡음으로 보아 그대로. dids 는 해 본 판들, stills 는 두기만 한 판들, 판마다 방법 차례대로 바뀐 칸 */
export function probeVerdicts(dids, stills, controls, cols, rows, random = false) {
  const quiet = restless(controls.concat(stills.flat()), cols, rows), cells = (on) => biggest(on, cols, rows)?.cells || 0;
  return dids[0].map((_, i) => {
    const only = dids.map((d) => without(d[i], quiet)), hits = only.filter((on) => cells(on) >= 3);
    if (!hits.length) return false;
    return hits.length === dids.length && cells(hits.reduce((a, b) => both(a, spread(b, cols, rows, 1)))) >= 3 ? true : random && dids.length > 1 ? false : null;
  });
}
async function probeOnce(ctx, way) {
  const play = ctx.state.enter[way.device]?.play || ctx.state.devices[way.device].play, probes = probesOf(way, play), controls = good(ctx.state.controls[controlId(way)]).map((c) => c.active);
  const first = await probePass(ctx, way, probes, false), { cols, rows } = first[0], cellsOf = (pass) => pass.map((p) => p.active), dids = [cellsOf(first)], stills = [], random = isRandom(good(ctx.state.controls[controlId(way)]));
  const read = () => probeVerdicts(dids, stills, controls, cols, rows, random);
  // 이어 하는 동안 저절로 일어난 일일 수 있어, 바뀐 것이 남으면 두기만 한 판과 해 본 판을 번갈아 더 찍음
  for (const silent of random ? [true, false, true, false, false] : [true, false, true]) if (read().some((v) => v !== false)) (silent ? stills : dids).push(cellsOf(await probePass(ctx, way, probes, silent)));
  const seen = read(), at = seen.indexOf(true);
  return { ok: true, tried: probes.slice(0, at < 0 ? probes.length : at + 1).map((p, i) => ({ name: p.note + wayName(p.act, way.device), changed: seen[i] })) };
}
/** 점수 줄의 대조: 같은 동안 그대로 둠. 멈추지 않으면 됨 */
async function stillOnce(ctx, way) {
  await withGame(ctx.bw, ctx.game, way.device, way, (page) => film(page, [{ wait: true, ms: filmLength(way) }], { tail: 0, every: WATCH_EVERY }));
  return { ok: true };
}
async function watchOnce(ctx, way) {
  const acts = way.play ? playActs(way.play, good(ctx.state.runs[way.id]).length) : way.acts;
  const got = await withGame(ctx.bw, ctx.game, way.device, way, (page) => film(page, acts, { tail: 0, every: WATCH_EVERY, atLeast: way.secs * 1000 }));
  const keys = await load(ctx.bw, 'watch', got.shots), seen = await ctx.bw.ask('lookAtWatch', keys, way.at);
  const out = { ok: true, ...seen, scrolled: got.scrolled, left: got.left, frames: got.shots.length, every: Math.round(got.times[got.times.length - 1] / (got.shots.length - 1)) || WATCH_EVERY };
  // 볼 그림은 첫 판과, 앞 판보다 볼 것이 더 있는 판(점수가 바뀜 > 닿은 장이 있음 > 살펴볼 장이 있음 > 아무 일도 없음)
  const before = good(ctx.state.runs[way.id]), gain = (r) => (r.score.changes.length ? 4 : list(r.score.other).length ? 3 : r.events.some((e) => e.touch) ? 2 : r.events.length ? 1 : 0), needed = !before.length || gain(seen) > Math.max(...before.map(gain));
  if (needed) out.sheets = await watchSheets(ctx, way, keys, seen, before.length);
  await ctx.bw.ask('drop', 'watch');
  return out;
}

// ---------- 볼 그림 ----------

/** 점수 줄에서 하나씩 답할 장 셋. 닿은 것도 함께 바뀐 장을 먼저 고름 */
export function touchesOf(events) {
  const all = events.filter((e) => e.touch);
  return all.filter((e) => e.lit).concat(all.filter((e) => !e.lit)).slice(0, 3).sort((a, b) => a.frame - b.frame);
}
const newCode = () => String(randomInt(100, 1000));
async function sheet(ctx, name, spec) {
  const code = newCode(), file = path.join(ctx.dir, name + '.jpg');
  fs.writeFileSync(file, Buffer.from(await ctx.bw.ask('drawSheet', { ...spec, code }), 'base64'));
  return { file, code };
}
const pad = (b, by, device) => {
  const { width, height } = DEVICES[device], x = Math.max(0, b.x - by), y = Math.max(0, b.y - by);
  return { x, y, w: Math.min(width, b.x + b.w + by) - x, h: Math.min(height, b.y + b.h + by) - y };
};
const cover = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
/** 닿은 듯한 장마다 그 앞 두 장과 뒤 한 장을 크게. 분홍은 사라진 것, 주황은 그것이 이어 갔을 자리 */
function touchCells(touches, cells, device) {
  return touches.flatMap(({ frame, x, y, to }) => {
    const crop = pad(cover({ x, y, w: 0, h: 0 }, { x: to[0], y: to[1], w: 0, h: 0 }), 130, device);
    return [frame - 2, frame - 1, frame, frame + 1].map((i) => Math.max(0, Math.min(cells.length - 1, i)))
      .map((i) => ({ ...cells[i], crop, hot: i === frame, marks: i === frame - 1 ? [{ cross: [x, y] }, { cross: to, color: '#ff7a00' }] : [] }));
  });
}
/** 점수 자리가 아닌데 닿은 때에 바뀌어 남은 곳의 앞과 뒤 */
function otherCells(other, cells, device) {
  return list(other).flatMap((b) => [b.held, b.frame].map((i) => ({ ...cells[i], label: i + ' OTHER PLACE', part: null, crop: pad(b, 30, device), marks: [{ box: b }] })));
}
/** 살펴볼 장의 칸 크기. 세로 화면은 네 줄이 되면 긴 변이 2000 을 넘어, 한 줄에 여덟 칸을 놓음 */
export const closeShape = (wide, count) => (wide ? { across: 4, w: 400, h: 250 } : count > 12 ? { across: 8, w: 236, h: 400 } : { across: 4, w: 260, h: 400 });
/** 꼭 볼 그림 한 장(must)과, 필요할 때만 보는 이어 찍은 장 모두 */
async function watchSheets(ctx, way, keys, seen, round) {
  const crop = pad((await ctx.bw.ask('firstLook', keys[0])).play, 4, way.device), [x, y, w, h] = list(way.at), part = way.at && pad({ x, y, w, h }, 6, way.device), wide = crop.w > crop.h;
  const hot = new Map(seen.events.map((e) => [e.frame, e])), out = [], name = 'score-' + way.id + '-' + round, many = wide ? 20 : 24, strip = part ? 44 : 0;
  const cells = keys.map((key, i) => ({ key, label: String(i), crop, part, hot: hot.has(i) }));
  for (let i = 0; i < cells.length; i += many) {
    out.push(await sheet(ctx, name + '-' + (out.length + 1), { title: 'frames ' + i + '-' + (Math.min(cells.length, i + many) - 1), across: wide ? 4 : 8, w: wide ? 330 : 165, h: wide ? 200 : 280, strip, cells: cells.slice(i, i + many) }));
  }
  const others = otherCells(seen.score.other, cells, way.device), touches = seen.score.changes.length || !part ? [] : touchesOf(seen.events);
  if (touches.length) return [{ ...await sheet(ctx, name + '-look', { title: 'touch? frame ' + touches.map((t) => t.frame).join(', '), across: 4, w: 300, h: 300, strip: 70, cells: touchCells(touches, cells, way.device).concat(others) }), must: true }, ...out];
  const near = !part ? [] : [...new Set(seen.score.changes.slice(0, 2).concat(seen.events.map((e) => e.frame)))].slice(0, 4).sort((a, b) => a - b);
  if (near.length) {
    const close = near.flatMap((f) => [f - 1, f, f + 1, f + 3].map((i) => Math.min(keys.length - 1, i))).map((i) => ({ ...cells[i], hot: near.indexOf(i) >= 0, marks: hot.has(i) && hot.get(i).x ? [{ cross: [hot.get(i).x, hot.get(i).y] }] : [] }));
    return [{ ...await sheet(ctx, name + '-look', { title: 'close look', ...closeShape(wide, close.length + others.length), strip: 70, cells: close.concat(others) }), must: true }, ...out];
  }
  if (out.length === 1) return [{ ...out[0], must: true }];
  const step = (cells.length - 1) / (many - 1), some = [...new Set(Array.from({ length: many }, (x, i) => Math.round(i * step)))].map((i) => cells[i]);
  return [{ ...await sheet(ctx, name + '-look', { title: 'some of ' + cells.length + ' frames', across: wide ? 4 : 8, w: wide ? 330 : 165, h: wide ? 200 : 280, strip, cells: some }), must: true }, ...out];
}
/** 조작 한 줄의 그림: 두 판의 앞, 조작 끝, 나중과 그대로 둔 판, 바뀐 자리를 크게 */
async function runSheet(ctx, way) {
  const { state, bw } = ctx, j = judge(way, state), runs = good(state.runs[way.id]).slice(0, 2), control = good(state.controls[controlId(way)])[0], act = way.acts[0];
  const put = async (name) => { await bw.ask('put', 'sheet:' + name, fs.readFileSync(path.join(ctx.dir, 'shots', name + '.png')).toString('base64')); return 'sheet:' + name; };
  const ends = await Promise.all([runs[0].files.before, runs[0].files.later].map(async (name) => (await bw.ask('firstLook', await put(name))).play));
  const crop = pad(cover(ends[0], ends[1]), 6, way.device), wide = crop.w > crop.h, spots = act.tap ? [act.tap] : list(act.drag), marks = spots.map((cross) => ({ cross })), box = j.where && { box: pad(j.where, 4, way.device), color: '#ff7a00' };
  const cells = [];
  for (const [i, r] of runs.entries()) {
    const at = 'try ' + (i + 1) + ' ';
    cells.push({ key: await put(r.files.before), label: at + 'BEFORE', crop, marks }, { key: await put(r.files.end), label: at + 'AFTER', crop, marks: box ? [box] : [] }, { key: await put(r.files.later), label: at + 'LATER', crop });
    const zoom = j.where && way.kind !== 'start' && pad(j.where, 90, way.device);
    if (zoom) cells.push({ key: await put(r.files.before), label: at + 'zoom BEFORE', crop: zoom }, { key: await put(r.files.peak), label: at + 'zoom CHANGED', crop: zoom });
    else cells.push({ key: await put(control.files.before), label: 'no input, start', crop }, { key: await put(control.files.end), label: 'no input, end', crop });
  }
  const made = await sheet(ctx, way.kind + '-' + way.id, { title: way.device + ' ' + (act.key || kindOf(act)), across: 5, w: wide ? 300 : 230, h: wide ? 190 : 400, cells });
  await bw.ask('drop', 'sheet:');
  return { ok: true, sheets: [made] };
}

/** looks 하나가 말한 화면의 원본 그림. 없으면 빈 글 */
function lookShot(l, plan, state) {
  if (l.screen === 'title') return 'title-' + l.device;
  if (l.screen === 'play') return state.enter[l.device]?.ok ? 'play-' + l.device : '';
  const row = plan.rows.find((r) => r.n === l.screen), [way] = (row && waysOf(row, plan, state)) || [];
  return (way && good(state.runs[way.id])[0]?.files?.later) || '';
}
export const lookId = (l) => hash([l.device, l.screen, l.at]);
/** 화면에서 본 것을 크게 잘라 다시 볼 그림. 왼쪽은 화면 모두에 자리를 표시한 것 */
async function lookSheet(ctx, l, shot) {
  if (!shot) throw new Error('그 화면의 그림이 없음');
  const [x, y, w, h] = l.at, box = { x, y, w, h }, key = 'sheet:look';
  await ctx.bw.ask('put', key, fs.readFileSync(path.join(ctx.dir, 'shots', shot + '.png')).toString('base64'));
  const made = await sheet(ctx, 'look-' + lookId(l), { title: l.device + ' close look', across: 2, w: 820, h: 620, cells: [{ key, label: 'WHERE', marks: [{ box }] }, { key, label: 'CLOSE', crop: pad(box, 16, l.device) }] });
  await ctx.bw.ask('drop', 'sheet:');
  return { ok: true, sheets: [made] };
}
function nextLook(plan, state) {
  const looks = (state.looks ||= {}), i = plan.looks.findIndex((l) => !settled(looks[lookId(l)])), l = plan.looks[i];
  return l ? filling(state, 'looks', lookId(l), 2, 'looks 의 ' + (i + 1) + '번째 확대 그림', (ctx) => lookSheet(ctx, l, lookShot(l, plan, state))) : null;
}

async function hungSheet(ctx, way) {
  const { files } = list(ctx.state.controls[controlId(way)]).concat(list(ctx.state.runs[way.id])).filter((r) => r.hung).pop(), cells = [];
  for (const [k, label] of [['before', 'BEFORE'], ['end', 'LAST PICTURE, then no reply']]) {
    await ctx.bw.ask('put', 'sheet:' + k, fs.readFileSync(path.join(ctx.dir, 'shots', files[k] + '.png')).toString('base64'));
    cells.push({ key: 'sheet:' + k, label });
  }
  const made = await sheet(ctx, way.kind + '-' + way.id + '-hung', { title: way.device + ' frozen', across: 2, w: 420, h: 420, cells });
  await ctx.bw.ask('drop', 'sheet:');
  return { ok: true, sheets: [made] };
}

// ---------- 게임에 들어가기 ----------

/** 들어가 볼 방법: 그 기기에서 된 시작 줄, 다른 기기에서 된 시작 키, 흔한 키와 누르기. 하면 게임이 멈추는 것은 뺌. sure 는 화면이 바뀐다고 이미 잰 것 */
export function enterCandidates(device, plan, state) {
  const worked = (r) => { const w = waysOf(r, plan, state)[0], ok = good(state.runs[w.id]).length > 1 && judge(w, state); return ok && ok.changed !== false && ok.rests ? ok.share : 0; };
  const starts = plan.rows.filter((r) => r.kind === 'start').map((r) => ({ r, share: worked(r) })).filter((s) => s.share).sort((a, b) => b.share - a.share);
  const own = starts.filter((s) => s.r.device === device), other = starts.filter((s) => s.r.device !== device && s.r.do.key), { width, height } = DEVICES[device];
  const common = [{ key: 'Space', ms: 250 }, { key: 'Enter', ms: 250 }, { tap: [width / 2, height / 2], ms: 250 }, { tap: [width / 2, Math.round(height * 0.7)], ms: 250 }];
  const hung = plan.rows.filter((r) => r.kind === 'start' && hungIn(waysOf(r, plan, state)[0], state)).map((r) => r.do), same = (a, b) => JSON.stringify({ ...a, ms: 0 }) === JSON.stringify({ ...b, ms: 0 });
  const all = own.concat(other).map((s) => ({ act: s.r.do, sure: true })).concat(common.map((act) => ({ act }))).filter((c) => !hung.some((h) => same(h, c.act)));
  return all.filter((c, i) => all.findIndex((o) => same(o.act, c.act)) === i);
}
async function enterOnce(ctx, device, plan) {
  const tried = [], given = plan.enter[device] ? [{ acts: list(plan.enter[device]), sure: true }] : [];
  const set = plan.noStart && !given.length ? [{ acts: [] }] : given.concat(enterCandidates(device, plan, ctx.state).map((c) => ({ acts: [c.act], sure: c.sure })));
  for (const c of set) {
    try {
      return await withGame(ctx.bw, { ...ctx.game, sure: { [device]: c.sure } }, device, { enter: c.acts }, async (page) => {
        const shot = await page.shot(), file = path.join(ctx.dir, 'play-' + device + '.jpg');
        await ctx.bw.ask('put', 'play', shot);
        save(ctx, 'play-' + device, shot);
        fs.writeFileSync(file, Buffer.from(await ctx.bw.ask('drawRuler', 'play'), 'base64'));
        return { ok: true, acts: c.acts, sure: c.sure, tried, file, play: (await ctx.bw.ask('firstLook', 'play')).play };
      });
    } catch (e) {
      if (DEAD.test(e.message)) throw e; // 들어가는 방법의 탓이 아님. workOn 이 새 브라우저로 이어 하게 함
      tried.push(wayName(c.acts, device) + ': ' + e.message);
    }
  }
  return { ok: false, tried };
}

// ---------- 다음 일 ----------

const failsIn = (v) => list(v).filter((r) => !r.ok).length;
/** 목록(runs, controls)에 한 번을 더하는 일 */
const adding = (state, book, id, secs, name, work) => ({ secs, name, do: work, put: (v) => { state[book][id] = list(state[book][id]).concat(v); } });
/** 한 칸(probes, sheets)을 채우는 일 */
const filling = (state, book, id, secs, name, work) => ({ secs, name, do: work, put: (v) => { state[book][id] = again(state[book][id], v); } });
function nextWatch(way, name, state) {
  const runs = good(state.runs[way.id]), sure = runs.length >= (!way.play ? 2 : way.at ? PLAYS : 1) || (runs.length && (runs[0].score.changes.length || runs[0].score.blank));
  return sure ? null : adding(state, 'runs', way.id, way.secs, name, (ctx) => orHung(ctx, way, false, () => watchOnce(ctx, way)));
}
function nextPress(way, name, state) {
  const id = controlId(way), runs = good(state.runs[way.id]).length, controls = good(state.controls[id]);
  const tired = failsIn(state.controls[id]) >= TRIES; // 그대로 둔 판이 거듭 실패함. 이미 찍은 것으로만 봄
  if (tired && controls.length < 2) return null;
  const j = controls.length > 1 && runs > 1 ? judge(way, state) : null;
  const random = isRandom(controls), enough = !j ? (random ? 4 : 2) : !random ? (j.where && j.stirs ? 4 : 2) : j.where && !j.more ? RANDOM_CONTROLS : 4;
  if (!tired && controls.length < enough) return adding(state, 'controls', id, 3, name, (ctx) => orHung(ctx, way, true, () => runOnce(ctx, way, true)));
  if (!j || j.more) return adding(state, 'runs', way.id, 3, name, (ctx) => orHung(ctx, way, false, () => runOnce(ctx, way, false)));
  const slid = j.scrolled && kindOf(way.acts[0]) !== 'key'; // 자리를 잘못 짚어 페이지만 밀었을 수 있음
  if ((j.changed === false || slid) && !settled(state.probes[way.id])) return filling(state, 'probes', way.id, 28, name + '의 다른 자리', (ctx) => probeOnce(ctx, way));
  return settled(state.sheets[way.id]) ? null : filling(state, 'sheets', way.id, 2, name + '의 그림', (ctx) => runSheet(ctx, way));
}
function nextOfRow(row, plan, state) {
  for (const way of waysOf(row, plan, state) || []) {
    if (idleHangs(way, state)) return settled(state.sheets[way.id]) ? null : filling(state, 'sheets', way.id, 2, row.n + '번 줄의 그림', (ctx) => hungSheet(ctx, way));
    if (failsIn(state.runs[way.id]) >= TRIES) {
      const still = state.controls[controlId(way)];
      if (row.kind === 'score' && hungIn(way, state) >= TRIES && !good(still).length && failsIn(still) < TRIES) return adding(state, 'controls', controlId(way), way.secs, row.n + '번 줄을 그대로 둔 판', (ctx) => orHung(ctx, way, true, () => stillOnce(ctx, way)));
      if (freezes(way, state) && !settled(state.sheets[way.id])) return filling(state, 'sheets', way.id, 2, row.n + '번 줄의 그림', (ctx) => hungSheet(ctx, way));
      continue;
    }
    const next = (row.kind === 'score' ? nextWatch : nextPress)(way, row.n + '번 줄', state);
    if (next) return next;
    if (row.kind === 'score' && good(state.runs[way.id]).some((r) => r.score.changes.length && !r.scrolled)) return null; // 숫자가 바뀌는 것을 봤으면 다른 방법은 하지 않음
  }
  return null;
}
function nextEnter(device, plan, state) {
  const starts = plan.rows.filter((r) => r.kind === 'start').map((r) => [r.device, r.do]), key = hash([plan.enter[device] || null, Boolean(plan.noStart), plan.settle || 0, starts]);
  const was = state.enter[device] && state.enter[device].key === key ? state.enter[device] : null;
  if (was && !(was.error && !settled(was))) return null;
  return { secs: 6, name: DEVICES[device].name + '의 게임 화면', do: (ctx) => enterOnce(ctx, device, plan), put: (v) => { state.enter[device] = { tried: [], ...again(was, v), key }; } };
}
/** 시작 줄, 게임에 들어가기, 나머지 줄, 화면에서 본 것의 차례 */
export function nextWork(plan, state) {
  const starts = plan.rows.filter((r) => r.kind === 'start'), others = ['move', 'score'].flatMap((kind) => plan.rows.filter((r) => r.kind === kind)); // 놀아 보기가 move 줄의 결과를 씀
  const first = (list, find) => list.reduce((found, x) => found || find(x, plan, state), null);
  return first(starts, nextOfRow) || (plan.noStart || starts.length ? first(Object.keys(state.devices), nextEnter) || first(others, nextOfRow) || nextLook(plan, state) : null);
}

/** 오류로 끝난 일을 한 번 더 해 볼 수 있게 비움. outs 는 줄마다의 결과. 비운 것이 있으면 true */
export function retryFailed(outs, plan, state) {
  const seen = (state.retried ||= {}), first = (id) => (seen[id] ? false : (seen[id] = true));
  for (const o of outs.filter((x) => x.blocked && state.enter[x.row.device]?.error)) if (first('enter-' + o.row.device)) delete state.enter[o.row.device];
  for (const way of outs.filter((o) => o.error).flatMap((o) => waysOf(o.row, plan, state)).filter((w) => first(w.id))) {
    state.runs[way.id] = good(state.runs[way.id]);
    state.controls[controlId(way)] = list(state.controls[controlId(way)]).filter((r) => r.ok || r.hung);
  }
  return Boolean(nextWork(plan, state));
}
/** 일 하나를 ms 안에. 오류로 끝나면 { ok: false, error }, 시간이 다 되면 late 도 */
async function within(ms, work, ctx) {
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r({ ok: false, late: true, error: Math.round(ms / 1000) + '초 안에 끝나지 않음' }), ms); });
  try { return await Promise.race([work.do(ctx), late]); } catch (e) { return { ok: false, error: String(e.message).split('\n')[0] }; } finally { clearTimeout(timer); }
}
/** 남은 일을 limit(ms, 명령을 시작한 때부터) 안에서 함. 다 했으면 true */
export async function workOn(ctx, plan, limit, say) {
  const { state, bw, dir } = ctx, boot = Math.max(...Object.values(state.devices).map((d) => d.boot));
  let slow = 6000; // 일 하나가 어림보다 더 걸린 시간의 가장 큰 값
  for (const d of Object.keys(state.devices)) await bw.ask('put', 'title:' + d, fs.readFileSync(path.join(dir, 'shots', 'title-' + d + '.png')).toString('base64'));
  for (let work, first = true; (work = nextWork(plan, state)); first = false) {
    const left = limit - (Date.now() - ctx.began), at = Date.now(), guess = boot + work.secs * 1000;
    if (!first && guess + slow > left) return false;
    ctx.game = gameOf(state, plan, ctx.url);
    const result = await within(Math.max(15000, left), work, ctx);
    if (!result.ok && result.error) say(work.name + ': ' + result.error);
    if (result.late && !first) return false; // 남은 시간이 모자랐을 뿐이라 실패로 세지 않음. 다음 run 이 처음부터 함
    const dead = DEAD.test(result.error);
    if (dead) {
      const died = (state.died ||= {});
      died[work.name] = (died[work.name] || 0) + 1;
      if (died[work.name] < DEATHS) { writeState(dir, state); return false; } // 그 일의 탓이 아닐 수 있어 새 브라우저로 다시 함
    }
    work.put(result);
    slow = Math.max(slow, Date.now() - at - guess);
    for (const e of bw.errors) if (state.errors.indexOf(e) < 0 && state.errors.length < 20) state.errors.push(e);
    writeState(dir, state);
    if (dead) return false; // 이 브라우저로는 더 할 수 없음
    if (result.late) return false; // 멈추지 못한 일이 아직 페이지를 쓰고 있어 브라우저를 닫고 다시 시작함
  }
  return true;
}
