#!/usr/bin/env node
// play-qa.mjs - 조작표의 줄마다 새 페이지에서 조작 하나만 해 보고, 앞뒤 그림과 잰 값을 내고, 판정을 확인해 보고 글을 냄
// Node 내장 모듈과 이 PC 의 Chrome, Edge, Chromium 만 씀. 아무것도 내려받지 않고, 게임의 변수나 소스를 읽지 않음
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { list, missingRows, narrowProblem, planProblems, playsIn, readPlan, wayName } from './plan.mjs';
import { DEVICES, browserPath, firstOpen, openBrowser } from './player.mjs';
import { bugHint, cellsOf, doubt, freshen, hiddenHint, lapse, lookOutcome, lookProblem, measuredWords, noteDenied, noteDoubt, noteMeasured, noteShown, noteWritten, outcome, pairHint, reportText, sendLines, verdictProblem, weigh, wornHint } from './report.mjs';
import { serveGame } from './site.mjs';
import { nextWork, readState, retryFailed, workOn, writeState } from './work.mjs';

const SELF = fileURLToPath(import.meta.url), LIMIT = 90;
const USAGE = ['쓰기: node play-qa.mjs <명령>',
  '  open <주소 | 게임 폴더 | HTML 파일> [--boot <ms>] [--out <폴더>] [--device phone --because "<사용자의 말>"]',
  '    기기마다 처음 화면을 찍고 조작표 파일(plan.json)을 만듦. 불러오는 화면이 찍혔으면 --boot 로 더 기다림',
  '    휴대폰과 PC 를 모두 봄. 사용자가 한 기기만 말했을 때만 --device phone 이나 pc 와, 그 말의 원문을 --because 로 줌',
  '  run <폴더> [--limit <초>]',
  '    조작표에서 남은 줄을 해 봄. 한 번에 ' + LIMIT + '초쯤 하고 멈추며, 다시 실행하면 이어서 함',
  '  report <폴더>',
  '    판정을 잰 값과 견줘 보고, 다 맞으면 보고 글을 냄',
  '종료: 0 됨, 1 더 할 것이나 고칠 것이 있음, 2 인자 오류나 파일 오류, 3 브라우저를 찾거나 띄우지 못함'].join('\n');
class UsageError extends Error {}
class BrowserError extends Error {}

process.stdout.on('error', () => {}); // 출력을 head 로 자르면 파이프가 먼저 닫힘
const say = (...lines) => process.stdout.write(lines.flat().join('\n') + '\n');
const command = (name, dir) => 'node "' + SELF + '" ' + name + ' "' + dir + '"';

function readArgs(argv, options) {
  const o = { rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].slice(2);
    if (argv[i].slice(0, 2) !== '--') { o.rest.push(argv[i]); continue; }
    if (options.indexOf(name) < 0 || argv[i + 1] === undefined) throw new UsageError('알 수 없거나 값이 없는 인자: ' + argv[i]);
    o[name] = argv[++i];
  }
  if (o.rest.length !== 1) throw new UsageError(options.indexOf('device') >= 0 ? '열 주소나 폴더 하나가 필요함' : 'open 이 알려 준 폴더 하나가 필요함');
  return o;
}
function numberOf(v, low, high, name) {
  const n = Number(v);
  if (!(n >= low && n <= high)) throw new UsageError(name + ' 은 ' + low + ' 에서 ' + high);
  return n;
}
async function browser() {
  if (!browserPath()) throw new BrowserError('Chrome, Edge, Chromium 을 찾지 못함. setup-playwright 스킬로 Chromium 을 설치하거나 환경 변수 CHROME 에 실행 파일을 적음');
  try { return await openBrowser(); } catch (e) {
    throw new BrowserError('브라우저를 띄우지 못함: ' + e.message + '. Codex 샌드박스 안이면 같은 명령을 sandbox_permissions "require_escalated" 로 다시 청함. 그 밖에는 setup-playwright 스킬로 확인함');
  }
}

// ---------- open ----------

function newFolder(out) {
  const dir = out ? path.resolve(out) : fs.mkdtempSync(path.join(os.tmpdir(), 'play-qa-'));
  if (out && fs.existsSync(dir) && fs.readdirSync(dir).length) throw new UsageError('--out 폴더가 비어 있지 않음: ' + dir);
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
  return dir;
}
const NEXT = '[다음 차례] 아직 답을 내지 않음. 같은 턴에서 이어 감';
const OPENED = (dir) => [NEXT,
  '1. 위 그림을 모두 엶. 아직 불러오는 화면이면 --boot 15000 을 붙여 open 을 다시 실행함',
  '2. ' + path.join(dir, 'plan.json') + ' 의 guide 에 화면에 적힌 안내를 한 줄씩 그대로 옮김(예: "guide": ["<첫 줄>", "<둘째 줄>"]). 안내가 없으면 비워 둠. rows 는 비워 두면 run 이 필요한 줄을 알려 줌',
  '   시작 화면 없이 바로 게임이면 "noStart": true 를 더함',
  '3. ' + command('run', dir)];
async function open(argv) {
  const o = readArgs(argv, ['device', 'because', 'boot', 'out']), devices = (o.device || 'phone,pc').split(',').map((s) => s.trim()), target = o.rest[0], web = /^https?:\/\//i.test(target);
  if (!devices.length || devices.some((d) => !Object.hasOwn(DEVICES, d))) throw new UsageError('--device 는 phone, pc, phone,pc 가운데 하나');
  const narrow = narrowProblem(devices, o.because), left = Object.keys(DEVICES).filter((d) => devices.indexOf(d) < 0);
  if (narrow) throw new UsageError(narrow);
  if (!web && !fs.existsSync(target)) throw new UsageError('주소(http, https)도 있는 파일도 아님: ' + target);
  const boot = o.boot === undefined ? 0 : numberOf(o.boot, 0, 60000, '--boot');
  const state = { target: web ? target : path.resolve(target), left: left.length ? { devices: left, because: o.because } : null, devices: {}, enter: {}, runs: {}, controls: {}, probes: {}, sheets: {}, looks: {}, errors: [] }, lines = [];
  const site = await serveGame(state.target);
  let bw, dir;
  try {
    bw = await browser();
    dir = newFolder(o.out); // 브라우저가 없을 때 폴더만 남지 않게 뒤에 만듦
    for (const d of devices) {
      const got = await firstOpen(bw, d, site.url, boot), file = path.join(dir, 'title-' + d + '.jpg');
      fs.writeFileSync(path.join(dir, 'shots', 'title-' + d + '.png'), Buffer.from(got.shot, 'base64'));
      await bw.ask('put', 'title', got.shot);
      fs.writeFileSync(file, Buffer.from(await bw.ask('drawRuler', 'title'), 'base64'));
      state.devices[d] = { boot: got.boot, play: got.play, drawn: got.drawn };
      lines.push(DEVICES[d].name + '의 처음 화면: ' + file + (got.blank ? ' (아무것도 그려지지 않음)' : ''));
    }
    state.errors.push(...bw.errors);
  } finally { if (bw) bw.close(); site.close(); }
  writeState(dir, state);
  fs.writeFileSync(path.join(dir, 'plan.json'), '{\n  "guide": [],\n  "rows": []\n}\n');
  if (state.errors.length) lines.push('콘솔 오류: ' + state.errors.join(' / '));
  say(lines, OPENED(dir));
  return 0;
}

// ---------- run ----------

const nextNumber = (plan) => Math.max(0, ...plan.rows.map((r) => r.n)) + 1;
function rowLines(plan, lost) {
  let n = nextNumber(plan);
  return lost.map((w) => '  ' + JSON.stringify({ n: n++, ...w.row }) + '   <- ' + w.what);
}
function loadAll(dir) {
  const plan = readPlan(path.join(dir, 'plan.json')), state = readState(dir), devices = Object.keys(state.devices);
  return { plan, state, devices, wrong: planProblems(plan, devices), lost: missingRows(plan, devices) };
}
const wrongLines = (dir, wrong) => [NEXT, '고칠 것 ' + wrong.length + '건. ' + path.join(dir, 'plan.json') + ' 를 고치고 같은 명령을 다시 실행함', ...wrong.map((w) => '- ' + w)];
/** 스크립트가 채운 앞뒤 칸. 모델이 적을 칸은 이름으로 남김 */
const filledCells = (o) => (cellsOf(o).some(Boolean) ? ['  앞뒤: ' + cellsOf(o).map((v, i) => v || '<' + ['before', 'after'][i] + ' 에 적음>').join(' / ')] : []);
/** pointed 는 다른 줄과 견줘 잰 것이 결함을 가리키거나, 가려져 재지 못한 줄에 할 말 */
function rowReport(o, pointed) {
  const r = o.row;
  return [r.n + '번 줄 | ' + DEVICES[r.device].name + ' | ' + [r.do, ...list(r.more)].map((w) => wayName(w, r.device)).join(' / ') + ' | 기대: ' + r.expect, '  잰 것: ' + measuredWords(o), ...filledCells(o), ...(pointed || bugHint(o) ? ['  볼 것: ' + (pointed || bugHint(o))] : o.changed === false && playsIn(r) ? ['  볼 것: 놀아 보는 동안 숫자도 그대로이고 닿은 듯한 장도 없음. 그림에서도 찾지 못하면 결함이 아니라 확인하지 못함 이고, because 에 그림에서 본 것을 적음(몇 판을 놀았는지는 스크립트가 적음)'] : []), ...(o.worn.length ? ['  다시 적을 것: ' + wornHint(o)] : []), ...o.sheets.map((s) => '  그림: ' + s.file),
    ...(o.extra && o.extra.length ? ['  이어 찍은 장 모두(열지 않아도 됨): ' + o.extra.map((s) => path.basename(s.file)).join(', ')] : [])];
}
function lookReport(plan, state) {
  return plan.looks.map((l) => lookOutcome(l, state)).flatMap((o, i) => ['looks 의 ' + (i + 1) + '번째 | ' + DEVICES[o.look.device].name + ' | ' + o.look.kind + ' | ' + o.look.saw, o.sheets.length ? '  확대 그림: ' + o.sheets[0].file : '  확대 그림을 만들지 못함. 보고에는 확인할 것으로 나감']);
}
function playPictures(state) {
  return Object.entries(state.enter).map(([d, e]) => (e.ok ? DEVICES[d].name + '의 게임 화면: ' + e.file + ' (들어간 방법: ' + (wayName(e.acts, d) || '바로 시작') + ')'
    : DEVICES[d].name + '에서 게임에 들어가지 못함: ' + e.tried.join(' / ')));
}
const VERDICT_HELP = ['- code: 그림 오른쪽 위의 CODE 숫자. 그림이 둘이면 둘 다 적음', '- before, after: 조작 앞뒤 그림에서 본 자리나 값. "앞뒤:" 가 있는 줄은 스크립트가 채웠으므로 적지 않음(< > 로 남은 칸만 적음). 해 본 횟수, 놀아 본 판의 수와 시간은 스크립트가 적으므로 because 를 포함해 어느 칸에도 쓰지 않음',
  '- verdict: 됨, 결함, 확인하지 못함 가운데 하나. 잰 것과 다르게 보면 because 에 근거를 적음', '- score 줄이 결함이면 frame 에 행동이 된 장의 번호를 적음. 닿은 듯한 장이 있는데 확인하지 못함 이면 saw 에 그 장마다 본 것을 적음',
  '- looks 의 확대 그림도 열어 그 항목에 code 와 again(확대 그림에서 다시 본 것)을 적음. 다시 보니 멀쩡하면 그 항목을 지움'];
function afterRun(dir, plan, state, lost) {
  const file = path.join(dir, 'plan.json'), outs = plan.rows.map((r) => freshen(outcome(r, plan, state), state));
  noteShown(outs, state);
  noteMeasured(outs, plan, state);
  writeState(dir, state);
  say(...outs.map((o) => rowReport(o, pairHint(o, outs, state) || hiddenHint(o))), ...lookReport(plan, state), ...playPictures(state));
  if (lost.starts.length) say('', NEXT, '빠진 시작 줄을 ' + file + ' 의 rows 에 더하고 run 을 다시 실행함. 누를 단추가 따로 있으면 tap 자리를 처음 화면의 눈금으로 고침', rowLines(plan, lost.starts));
  else if (lost.others.length) {
    say('', NEXT, '1. 게임 화면 그림을 열어 게임에 들어갔는지 봄. 아니면 "enter": {"<기기>": [<조작>, ...]} 를 적음. 새로 보이는 안내는 guide 끝에 더함',
      '2. 빠진 줄을 ' + file + ' 의 rows 에 더함. < > 자리는 게임 화면의 눈금을 읽어 채움. 점수, 목숨, 이기고 지는 줄은 "do": {"play": true} 그대로 두면 스크립트가 놀아 봄. 그 밖에 할 수 없는 줄만 "skip": [{"guide": <번호>, "why": "<까닭>"}]. 화면에 점수도 목숨도 없으면 "guide": "score"', rowLines(plan, lost.others), '3. ' + command('run', dir));
  } else say('', NEXT, '줄마다 "그림:" 에 적힌 그림(모두 ' + outs.reduce((n, o) => n + o.sheets.length, 0) + '장)을 열고 ' + file + ' 의 그 줄에 아래를 적은 뒤 report 를 실행함', VERDICT_HELP, command('report', dir));
  return lost.starts.length || lost.others.length ? 1 : 0;
}
async function run(argv) {
  const began = Date.now(), o = readArgs(argv, ['limit']), dir = path.resolve(o.rest[0]), limit = (o.limit === undefined ? LIMIT : numberOf(o.limit, 30, 3600, '--limit')) * 1000;
  const { plan, state, wrong, lost } = loadAll(dir);
  if (wrong.length) { say(wrongLines(dir, wrong)); return 1; }
  noteWritten(plan, state);
  writeState(dir, state); // 다시 찍기 전에 적어 둠
  if (nextWork(plan, state) || retryFailed(plan.rows.map((r) => outcome(r, plan, state)), plan, state)) {
    const site = await serveGame(state.target);
    let bw, done;
    try {
      bw = await browser();
      done = await workOn({ bw, dir, state, url: site.url, began }, plan, limit, say);
    } finally { if (bw) bw.close(); site.close(); }
    if (!done) {
      noteMeasured(plan.rows.map((r) => outcome(r, plan, state)), plan, state);
      writeState(dir, state);
      say('여기까지 적어 둠. 아직 남은 일이 있음', NEXT, '같은 명령을 다시 실행함: ' + command('run', dir));
      return 1;
    }
  }
  return afterRun(dir, plan, state, lost);
}

// ---------- report ----------

function report(argv) {
  const dir = path.resolve(readArgs(argv, []).rest[0]), { plan, state, wrong, lost } = loadAll(dir), out = path.join(dir, 'report.md');
  if (fs.existsSync(out)) fs.unlinkSync(out);
  if (wrong.length) { say(wrongLines(dir, wrong)); return 1; }
  noteWritten(plan, state);
  writeState(dir, state);
  const missing = lost.starts.concat(lost.others);
  if (missing.length) { say(NEXT, '빠진 줄이 있어 보고 글을 내지 않음. plan.json 에 더하고 run 을 실행함', rowLines(plan, missing)); return 1; }
  if (nextWork(plan, state)) { say(NEXT, '아직 해 보지 않은 일이 있음. ' + command('run', dir)); return 1; }
  const outs = weigh(doubt(plan.rows.map((r) => lapse(freshen(outcome(r, plan, state), state), state)), state), state), bad = outs.map((o) => [o, verdictProblem(o)]).filter(([, p]) => p);
  noteShown(outs, state, bad.filter(([o, p]) => o.worn.length && p === wornHint(o)).map(([o]) => o));
  noteDoubt(bad.filter(([o, p]) => p === o.recheck).map(([o]) => o), state);
  noteDenied(bad.filter(([o, p]) => p === o.denial).map(([o]) => o), state);
  writeState(dir, state);
  const pictures = (o) => o.sheets.map((s) => '\n    그림: ' + s.file).join(''), looks = plan.looks.map((l) => lookOutcome(l, state)).map((o, i) => [o, lookProblem(o), i + 1]).filter(([, p]) => p);
  const all = bad.map(([o, p]) => o.row.n + '번 줄: ' + p + pictures(o)).concat(looks.map(([o, p, i]) => 'looks 의 ' + i + '번째: ' + p + pictures(o)));
  if (all.length) { say(wrongLines(dir, all)); return 1; }
  const text = reportText(outs, plan, state, dir);
  fs.writeFileSync(out, text.join('\n') + '\n');
  say(sendLines(text, out));
  return 0;
}

async function main(argv) {
  if (!argv.length || argv.indexOf('--help') >= 0) { say(USAGE); return argv.length ? 0 : 2; }
  const work = { open, run, report }[argv[0]];
  try {
    if (!work) throw new UsageError('명령은 open, run, report 가운데 하나');
    return await work(argv.slice(1));
  } catch (e) {
    process.stderr.write('오류: ' + e.message + '\n' + (e instanceof UsageError ? USAGE + '\n' : ''));
    return e instanceof BrowserError ? 3 : 2;
  }
}
process.exitCode = await main(process.argv.slice(2));
