#!/usr/bin/env node
// cbv.mjs - 코드로 지은 3차원 장면을 시안, 검사, 렌더, 굽기까지. 사용법은 --help
// 표준 출력 마지막 줄은 JSON 한 줄. 끝 코드: 0 됨, 1 흠이나 장면 오류, 2 인자, 입력, 파일 오류, 3 프로그램 없음, 4 남음
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bakeAll, verify } from './bake.mjs';
import { EXIT, GUIDE, ToolError, ending, halt, makeDir, needProgram, numbers, parseArgs, readJson, realPath, run, say, threadCount, writeJson } from './common.mjs';
import { pickBlender } from './find-blender.mjs';
import { bake, cropText, evenly, grab, inspect, sheet } from './media.mjs';
import { CHANGED, DEFAULTS, HERE, blender, blenderOf, claim, dropFrames, fingerprint, frameDir, frameName, missingFrames, openProject, readState, standing, wholeFrames, writeState } from './project.mjs';
import { forgetSpent, keepCheck, pairsLine, paste, planLines, planTable, plannedScenes, spentClock, took } from './report.mjs';

const USAGE = `사용: node cbv.mjs <명령> [인자]
  doctor [--smoke]                                   블렌더와 ffmpeg 확인. --smoke 는 작은 장면을 그리고 구워 검사함
  init   --dir 폴더                                  영상 폴더의 틀을 만듦
  still  --dir 폴더 [--shot 번호] [--count 6] [--at 0,1.5] [--zoom x,y,배율]   시안 모음 그림
  check  --dir 폴더 [--shot 번호]                    겹친 면, 파고듦, 닿지 않음, 튐, 화면 밖
  time   --dir 폴더                                  본 렌더 시간을 어림
  render --dir 폴더 [--shot 번호] [--frames a-b] [--limit 540] [--fresh] [--keep]   빠진 장만 그림
  bake   --dir 폴더 --out 파일.mp4 [--poster 초]     영상, 대표 그림, 모음 그림
  verify 파일.mp4                                    완성 영상 검사
  블렌더를 부르는 명령에는 [--threads 수]
끝 코드: 0 됨, 1 흠이나 장면 오류, 2 인자나 입력이 틀림(파일을 읽거나 쓰지 못한 때도), 3 프로그램 없음, 4 그릴 장이 남음`;

const clock = (sec) => (sec < 90 ? `${Math.ceil(sec)}초` : `${Math.round(sec / 60)}분`);

// ---------- doctor, init ----------

// macOS 는 브라우저로 받은 서명 없는 프로그램을 오류 글 없이 SIGKILL 로 끝냄
const blocked = (r, program, platform = process.platform) => (platform === 'darwin' && r.signal === 'SIGKILL' ? `. 브라우저로 받은 파일이면 macOS 가 막은 것. 받은 곳이 맞으면 xattr -d com.apple.quarantine "${program}"` : '');

async function ffmpegFacts(program) {
  const v = await run(program, ['-hide_banner', '-version']);
  if (v.code !== 0) throw new ToolError(EXIT.missing, `ffmpeg 가 답하지 않음(${ending(v)}): ${program}${blocked(v, program)}. 설치 안내: ${GUIDE}`);
  const enc = await run(program, ['-hide_banner', '-encoders']);
  return { version: (v.out.match(/ffmpeg version (\S+)/) || [])[1], x264: /\blibx264\b/.test(enc.out) };
}

// 부품을 모두 쓰는 작은 장면을 본 절차 그대로 다룸: 검사, 그리기, 장 확인, 굽기, 장 꺼내기, 영상 검사
async function smoke(threads, picked) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbv-smoke-'));
  try {
    copyStarter(dir);
    fs.copyFileSync(path.join(HERE, 'blender', 'smoke.py'), path.join(dir, 'shots', '01-main.py'));
    writeJson(path.join(dir, 'video.json'), { ...DEFAULTS, size: [320, 180], samples: 4 });
    const p = { ...openProject(dir), blender: picked };
    const [shot] = p.shots;
    const { faults } = await blender(p, shot, { do: 'check' }, { threads });
    if (faults.length) throw new ToolError(EXIT.bad, '시험 장면이 검사에 걸림: ' + faults.map(faultLine).join(', '));
    await blender(p, shot, { do: 'draw', frames: [0, 1], out: frameDir(p, shot) }, { threads });
    const bad = missingFrames(2, await wholeFrames(p, shot));
    if (bad.length) throw new ToolError(EXIT.bad, '블렌더가 그린 시험 장을 읽을 수 없음: ' + bad.map(frameName).join(', '));
    await smokeVideo(p, shot, path.join(dir, 'smoke'));
  } finally { await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5 }); }
}
async function smokeVideo(p, shot, stem) {
  await sheet([path.join(frameDir(p, shot), frameName(1))], stem + '-still.png', cropText(p.video.size));
  await bake(path.join(p.out, 'frames'), [shot.name], p.video, stem + '.mp4');
  await grab(stem + '.mp4', [0, 1], stem + '-sheet.png', 160);
  const { faults } = await inspect(stem + '.mp4', { frames: 2, cuts: [], size: p.video.size });
  if (faults.length) throw new ToolError(EXIT.bad, '시험 영상에 흠: ' + faults.join(', '));
}

// 프로그램 하나를 봄. 없거나 맞지 않으면 까닭을 missing 에 적고 null
async function look(missing, facts, work) {
  try { return await work(); } catch (e) {
    if (!(e instanceof ToolError) || e.code !== EXIT.missing) throw e;
    missing.push(e.message);
    Object.assign(facts, e.more);
    return null;
  }
}

async function doctor(o) {
  const facts = { blender: null, ffmpeg: null, cores: os.cpus().length, threads: threadCount(o.threads), freeGB: null };
  try { const s = fs.statfsSync(process.cwd()); facts.freeGB = Math.round(s.bavail * s.bsize / 1e9); } catch { /* Node 18.15 앞에는 없음 */ }
  const missing = [];
  const picked = await look(missing, facts, pickBlender);
  if (picked) {
    picked.notes.forEach(say);
    Object.assign(facts, { blender: picked.program, blenderVersion: picked.version, testedVersion: picked.tested });
  }
  await look(missing, facts, async () => {
    facts.ffmpeg = needProgram('ffmpeg');
    const f = await ffmpegFacts(facts.ffmpeg);
    facts.ffmpegVersion = f.version;
    if (!f.x264) missing.push(`ffmpeg 에 libx264 가 없음(${facts.ffmpeg}). 설치 안내: ${GUIDE}`);
  });
  if (missing.length) throw new ToolError(EXIT.missing, missing.join('. '), facts);
  if (o.smoke) await smoke(o.threads, picked);
  say(`블렌더 ${facts.blenderVersion}, ffmpeg ${facts.ffmpegVersion}, 스레드 ${facts.threads}/${facts.cores}` + (o.smoke ? ', 시험 장면을 그리고 구움' : ''));
  return { ...facts, smoke: Boolean(o.smoke) };
}

// 폴더를 통째로 복사함. Node 의 폴더 복사 함수는 Windows 의 일부 판에서 한글 경로를 잘못 읽어 쓰지 않음
function copyTree(from, to) {
  makeDir(to);
  for (const name of fs.readdirSync(from).filter((n) => n !== '__pycache__')) {
    const [a, b] = [path.join(from, name), path.join(to, name)];
    if (fs.statSync(a).isDirectory()) copyTree(a, b); else fs.copyFileSync(a, b);
  }
}
function copyStarter(dir) {
  copyTree(path.join(HERE, 'starter'), dir);
  copyTree(path.join(HERE, 'kit'), path.join(dir, 'kit'));
}

function init(o) {
  if (!o.dir) throw new ToolError(EXIT.input, '--dir 에 만들 폴더가 필요함');
  const dir = path.resolve(o.dir);
  const there = ['plan.md', 'video.json', 'shots', 'kit'].filter((n) => fs.existsSync(path.join(dir, n)));
  if (there.length) throw new ToolError(EXIT.input, '이미 있어 덮지 않음: ' + there.join(', '));
  makeDir(dir);
  copyStarter(dir);
  writeJson(path.join(dir, 'video.json'), DEFAULTS);
  say('만듦: ' + dir);
  return { dir };
}

// ---------- 알아볼 특징 ----------

const TABLE = '| 물건 | 알아볼 특징 | 시안에서 찾은 것 |';
const ROUNDS = 3;

// plan.md 의 특징 표. 셋째 칸은 시안에서 찾은 결과
function features(p) {
  return planTable(p, /^\|\s*물건\s*\|\s*알아볼 특징\s*\|/).slice(2).map((l) => l.split('|').map((c) => c.trim())).filter((c) => c[1] && c[2]).map(([, thing, part, seen]) => ({ name: `${thing}: ${part}`, seen: seen || '' }));
}
// 그리기 전에 물건마다 알아보게 하는 부분을 정하게 함. 그린 뒤에 적으면 그림에 있는 것만 적게 됨
function planned(p) {
  const list = features(p);
  if (list.length < 3) throw new ToolError(EXIT.bad, `plan.md 의 "${TABLE}" 표에 특징이 3개 이상 있어야 함. 화면에 나오는 물건마다, 없으면 다른 물건으로 보이는 부분을 한 줄에 하나씩 적고 장면에 만듦. 색만 적지 않음`);
  return list;
}

// 그림에 없는 특징을 사용자에게 있다고 말하지 않도록, 사용자에게 보이기 전에 하나씩 찾게 함
function askFeatures(list) {
  say('위 그림에서 plan.md 의 특징을 하나씩 찾아 표의 셋째 칸을 다시 적음. 보이면 "있음: 보이는 자리", 안 보이면 "없음"');
  list.forEach((f) => say(`- ${f.name}  (지금 적힌 것: ${f.seen || '빈칸'})`));
}
function needFeatures(p) {
  const unseen = planned(p).filter((f) => !/^있음\s*[:(,-]?\s*[^\s:(,-]/.test(f.seen)).map((f) => f.name);
  if (unseen.length) throw new ToolError(EXIT.bad, `시안에서 찾지 못한 특징: ${unseen.join(', ')}. 모음 그림을 열어 보이면 plan.md 의 그 줄에 "있음: 보이는 자리" 를 적음. 안 보이면 그 부분이 보이게 장면을 고침`, { unseen });
}

// 사용자에게 보일 장면표가 찼는지
function needScenes(p) {
  const [rows, want] = [plannedScenes(p), openProject(p.root).shots.length];
  if (rows < want) throw new ToolError(EXIT.bad, `plan.md 의 "| 장면 | 초 | 보이는 것 | 움직임 | 카메라 |" 표에 채운 줄이 ${rows}개이고 장면은 ${want}개. 이 표를 사용자에게 그대로 보이므로 장면마다 한 줄씩 채움`);
}

// ---------- 시안 검토 횟수 ----------

// 장면마다 서로 다른 시안을 몇 번 그렸는지. 장면도 시각도 자리도 같은 그림은 한 번으로 셈
const roundsFile = (p) => path.join(p.out, 'still', 'rounds.json');
const readRounds = (p) => readJson(roundsFile(p)) || {};
function addRounds(p, views) {
  const all = readRounds(p);
  for (const { shot, view } of views) all[shot] = [...new Set([...(all[shot] || []), view])];
  writeJson(roundsFile(p), all);
  views.forEach(({ shot }) => say(`${shot}: 시안 검토 ${all[shot].length}회. ${ROUNDS}회부터 time 이 됨`));
}
// 지금 장면의 전체 그림(--zoom 없는 시안)이 없는 장면
function staleStills(p, list) {
  const all = readRounds(p);
  return list.filter(({ shot, print }) => !(all[shot.name] || []).some((v) => v.startsWith(print + ' ') && v.endsWith(' '))).map((x) => x.shot.name);
}
// 횟수는 줄지 않으므로, 막혀도 그림을 몇 번 더 보면 끝남
function needRounds(p) {
  const all = readRounds(p);
  const short = p.shots.map((s) => ({ shot: s.name, rounds: (all[s.name] || []).length })).filter((s) => s.rounds < ROUNDS);
  if (short.length) throw new ToolError(EXIT.bad, `시안 검토가 모자람: ${short.map((s) => `${s.shot} ${s.rounds}/${ROUNDS}회`).join(', ')}. 흠을 고쳐 still 을 다시 부르거나, 흠이 없으면 --zoom 으로 물건을 하나씩 키워 봄. 같은 그림을 다시 그린 것은 세지 않음`, { short });
}

// ---------- still, check ----------

function stillFrames(o, total, fps) {
  if (o.at) return [...new Set(numbers(o.at, '--at').map((t) => Math.min(total - 1, Math.round(t * fps))))];
  return evenly(o.count || 6, total);
}
function readZoom(o) {
  if (!o.zoom) return null;
  const z = numbers(o.zoom, '--zoom');
  if (z.length !== 3 || z[0] > 1 || z[1] > 1 || z[2] < 1) throw new ToolError(EXIT.input, '--zoom 은 x,y,배율. x 와 y 는 0~1(왼쪽 위가 0,0), 배율은 1 이상');
  return z;
}

async function still(o) {
  const p = openProject(o.dir, o.shot);
  const zoom = readZoom(o);
  const list = planned(p);
  const { version } = await blenderOf(p);
  const [made, views] = [[], []];
  for (const shot of p.shots) {
    const { total } = await blender(p, shot, { do: 'count' }, o);
    const frames = stillFrames(o, total, p.video.fps);
    const dir = path.join(p.out, 'still', shot.name);
    const scale = Math.round(Math.min(100, 57600 / Math.max(...p.video.size)) * (zoom ? zoom[2] : 1));
    await blender(p, shot, { do: 'draw', frames, out: dir, scale, samples: Math.min(16, p.video.samples), zoom }, o);
    const out = path.join(p.out, `still-${shot.name}${zoom ? '-zoom' : ''}.png`);
    if (fs.existsSync(out)) fs.renameSync(out, out.replace(/\.png$/, '-prev.png'));
    await sheet(frames.map((f) => path.join(dir, frameName(f))), out, zoom ? 'null' : cropText(p.video.size));
    const at = frames.map((f) => Number((f / p.video.fps).toFixed(2)));
    say(`${out}  (왼쪽 위부터 ${at.join(', ')}초)`);
    made.push({ shot: shot.name, file: out, at });
    views.push({ shot: shot.name, view: [fingerprint(p, shot, version), frames, zoom || ''].join(' ') });
  }
  askFeatures(list);
  addRounds(p, views);
  return { sheets: made };
}

const faultLine = (f) => `${f.kind} ${f.what} ${f.value}${f.unit} (${f.at}초)`;

// 카메라가 실제로 움직였는지. 장면표와 보고가 이 줄을 옮김
function cameraLine({ turn, shift, zoom }) {
  const parts = [turn && `방향 ${turn}도`, shift && `자리 ${shift}m`, zoom !== 1 && `배율 ${zoom}배`].filter(Boolean);
  return parts.length ? `카메라 움직임(처음 장에서 가장 멀 때 ${parts.join(', ')})` : '카메라 움직이지 않음';
}

async function check(o) {
  const p = openProject(o.dir, o.shot);
  const { version } = await blenderOf(p);
  const [faults, cameras, pairs, rows] = [[], [], [], {}];
  for (const shot of p.shots) {
    const print = fingerprint(p, shot, version);
    const got = await blender(p, shot, { do: 'check' }, o);
    got.faults.forEach((f) => { say(`${shot.name}: ${faultLine(f)}`); faults.push({ shot: shot.name, ...f }); });
    cameras.push({ shot: shot.name, camera: cameraLine(got.camera) });
    pairs.push({ shot: shot.name, pairs: pairsLine(got.pairs, true) });
    rows[shot.name] = { print, camera: cameraLine(got.camera), pairs: got.pairs, faults: got.faults.map(faultLine) };
  }
  keepCheck(p, rows);
  cameras.forEach((c, i) => { say(`${c.shot}: ${c.camera}`); say(`${c.shot}: ${pairs[i].pairs}`); });
  if (faults.length) throw new ToolError(EXIT.bad, `걸린 것 ${faults.length}개`, { faults, cameras, pairs });
  say('걸린 것 없음');
  return { faults, cameras, pairs };
}

// ---------- time, render ----------

const HOW = '. 다시 그리려면 --fresh, 전에 그린 장을 그대로 쓰려면 --keep';
const HOW_NEW = '. 크기나 초당 장 수가 달라 전에 그린 장은 쓸 수 없음. --fresh 로 다시 그림';

// 장면마다 지문, 총 장 수, 그린 장의 상태
async function survey(p, o) {
  const { version } = await blenderOf(p);
  const list = [];
  for (const shot of p.shots) {
    const print = fingerprint(p, shot, version);
    const now = standing(p, shot, print);
    const old = readState(p, shot);
    const total = old && old.print === print ? old.total : (await blender(p, shot, { do: 'count' }, o)).total;
    list.push({ shot, print, now, total });
  }
  return list;
}

// 전에 그린 장과 크기, 초당 장 수가 같은지. 다르면 이어 붙일 때 찌그러지거나 시각이 섞임
function sameShape(p, shot) {
  const old = readState(p, shot);
  return Boolean(old) && String(old.size) === String(p.video.size) && old.fps === p.video.fps;
}

// 그린 장을 어떻게 할지 정함. 바뀐 장면이 있는데 고르지 않았거나 고른 것을 할 수 없으면 2
function settle(p, list, o) {
  const changed = list.filter((x) => x.now === 'changed').map((x) => x.shot);
  const usable = changed.every((s) => sameShape(p, s));
  const names = changed.map((s) => s.name);
  if (names.length && !o.fresh && !(o.keep && usable)) throw new ToolError(EXIT.input, CHANGED + names.join(', ') + (usable ? HOW : HOW_NEW), { changed: names });
  for (const x of list) {
    dropFrames(p, x.shot, (n) => o.fresh || n >= x.total); // 줄인 장면에 --keep 을 쓰면 끝의 옛 장이 남으므로 함께 지움
    writeState(p, x.shot, { print: x.print, total: x.total, size: p.video.size, fps: p.video.fps });
  }
  forgetSpent(p);
}

const drawInto = (p, x, frames, o, limit, onFrame) => blender(p, x.shot, { do: 'draw', frames, out: frameDir(p, x.shot), limit }, { ...o, onFrame });

// 처음 장은 준비 시간이 섞여 길고, 가운데 장이 보통 속도에 가까움
async function time(o) {
  const p = openProject(o.dir);
  needFeatures(p);
  needScenes(p);
  needRounds(p);
  const free = await claim(p);
  try { return await probe(p, o); } finally { free(); }
}
async function probe(p, o) {
  const list = await survey(p, o);
  settle(p, list, o);
  let left = 0;
  for (const x of list) {
    const need = missingFrames(x.total, await wholeFrames(p, x.shot));
    if (!need.length) continue;
    const picks = [...new Set([need[0], need[need.length >> 1], need[Math.floor(need.length * 0.85)]])];
    const got = await drawInto(p, x, picks, o, 0);
    const warm = got.frames.slice(1).map(([, s]) => s);
    const each = warm.length ? warm.reduce((a, b) => a + b, 0) / warm.length : got.frames[0][1];
    left += each * (need.length - picks.length);
    say(`${x.shot.name}: ${x.total}장, 한 장 약 ${each.toFixed(1)}초`);
  }
  say(`남은 렌더 시간 약 ${clock(left)}. 지금 부하로 잰 값. 다른 작업이 도는지는 이 명령이 보지 않음`);
  const stale = staleStills(p, list);
  const next = paste(planLines(p, clock(left)), stale.length && `${stale.join(', ')} 의 전체 시안이 지금 장면의 것이 아님. still 을 --zoom 없이 불러 새로 그린 그림을 본 뒤(time 은 다시 부르지 않음)`);
  return { seconds: Math.round(left), next };
}

function readRange(o, total) {
  if (!o.frames) return null;
  const m = o.frames.match(/^(\d+)(?:-(\d+))?$/);
  const [a, b] = m ? [Number(m[1]), Number(m[2] || m[1])] : [1, 0];
  if (!m || a > b || b >= total) throw new ToolError(EXIT.input, `--frames 는 a-b. 이 장면은 0-${total - 1}`);
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

const sum = (a) => a.reduce((x, y) => x + y, 0);

function progress(done, all, t0) {
  return (n, sec) => {
    done.count += 1;
    const left = (Date.now() - t0) / 1000 / done.count * (all - done.count);
    say(`장 ${n} (${sec.toFixed(1)}초)  이번에 ${done.count}/${all}, 남은 시간 약 ${clock(left)}`);
  };
}

async function render(o) {
  if (o.frames && (o.shot === undefined || o.fresh)) throw new ToolError(EXIT.input, '--frames 는 --shot 과 함께 씀. 그린 장을 모두 지우고 다시 그리는 --fresh 와는 함께 쓰지 않음');
  const t0 = Date.now(); // 표지를 기다리는 시간도 상한에 듦
  const p = openProject(o.dir, o.shot);
  const free = await claim(p);
  try { return await drawAll(p, o, t0); } finally { free(); }
}
async function drawAll(p, o, t0) {
  const list = await survey(p, o);
  const ranges = list.map((x) => readRange(o, x.total));
  settle(p, list, o);
  const work = [];
  for (const [i, x] of list.entries()) work.push({ x, need: ranges[i] || missingFrames(x.total, await wholeFrames(p, x.shot)), drawn: [] });
  // 다시 그릴 옛 장을 먼저 지움. 남겨 두면 상한에 멈췄을 때 다 그린 것으로 셈
  for (const { x, need } of work) dropFrames(p, x.shot, (n) => need.includes(n));
  const whole = sum(list.map((x) => x.total));
  const have = whole - await countLeft(p, work);
  if (have) say(`${whole}장 가운데 ${have}장은 이미 그림(time 이 그린 장도 셈). 이번에 ${sum(work.map((w) => w.need.length))}장을 그림`);
  const spent = spentClock(p, t0);
  const stopped = await drawEach(p, work, o, t0, spent);
  const left = await countLeft(p, work);
  if (work.some((w) => w.drawn.length)) spent();
  const seconds = Math.round((Date.now() - t0) / 1000);
  say(`이번 실행에 걸린 시간 ${took(seconds)}`);
  if (left) throw new ToolError(EXIT.left, `${stopped ? '시간 상한에서 멈춤' : '고른 장은 다 그림'}. 남은 장 ${left}. --fresh, --keep, --frames 를 빼고 다시 부르면 남은 장만 그림`, { left, seconds });
  say(`다 그림. 모두 ${whole}장`);
  return { left, seconds, frames: whole };
}

// 장면을 차례로 그리고, 그린 장의 번호를 drawn 에 적음. 시간 상한에 걸려 멈췄으면 true
// 부를 때마다 한 장은 그려 되풀이하면 끝나게 함. 다음 장면은 앞에서 잰 준비 시간과 한 장이 남은 시간에 들 때만 시작함
async function drawEach(p, work, o, t0, spent) {
  const limit = o.limit === undefined ? 540 : o.limit;
  const report = progress({ count: 0 }, sum(work.map((w) => w.need.length)), Date.now());
  let cost = 0;
  for (const w of work.filter((x) => x.need.length)) {
    const rest = limit - (Date.now() - t0) / 1000;
    if (limit && cost && rest < cost) return true;
    const began = Date.now();
    let ready = 0;
    const onFrame = (n, sec, { frames }) => {
      if (frames.length === 1) ready = (Date.now() - began) / 1000 - sec;
      cost = Math.max(cost, ready + sec);
      report(n, sec);
      try { spent(); } catch { /* 다른 프로그램이 잠깐 잡은 파일. 다음 장이나 끝에서 다시 적음 */ }
    };
    const got = await drawInto(p, w.x, w.need, o, limit && Math.max(rest, 0.01), onFrame); // 0 은 상한 없음
    w.drawn = got.frames.map(([n]) => n);
    if (got.stopped) return true;
  }
  return false;
}

// 남은 장 수. 방금 그린 장이 깨져 있으면 다시 불러도 끝나지 않으므로 오류로 멈춤
async function countLeft(p, work) {
  let left = 0;
  for (const { x, drawn } of work) {
    const miss = missingFrames(x.total, await wholeFrames(p, x.shot));
    const bad = miss.filter((n) => drawn.includes(n));
    if (bad.length) throw new ToolError(EXIT.bad, `${x.shot.name}: 방금 그린 장이 깨져 있음: ${bad.slice(0, 5).join(', ')}. 디스크의 빈 자리를 확인`, { broken: bad });
    left += miss.length;
  }
  return left;
}

// ---------- 진입 ----------

const DRAW = { '--dir': 'text', '--shot': 'text', '--threads': 'number' };
export const COMMANDS = {
  doctor: [doctor, { '--smoke': 'bool', '--threads': 'number' }],
  init: [init, { '--dir': 'text' }],
  still: [still, { ...DRAW, '--count': 'number', '--at': 'text', '--zoom': 'text' }],
  check: [check, DRAW],
  time: [time, { '--dir': 'text', '--fresh': 'bool', '--keep': 'bool', '--threads': 'number' }],
  render: [render, { ...DRAW, '--frames': 'text', '--limit': 'number', '--fresh': 'bool', '--keep': 'bool' }],
  bake: [bakeAll, { '--dir': 'text', '--out': 'text', '--poster': 'number' }],
  verify: [verify, {}],
};

// 파일 오류도 스택 대신 까닭과 끝 코드로 알림. 샌드박스는 쓰지 못하는 자리를 없는 자리로도 알림. 그 밖의 오류는 도구의 잘못이라 그대로 냄
function told(e) {
  if (e instanceof ToolError) return e;
  if (e.errno === undefined) throw e;
  return new ToolError(EXIT.input, '파일을 읽거나 쓰지 못함: ' + e.message);
}

export async function main(argv) {
  const [name, ...rest] = argv;
  if (!name || name === '--help') { say(USAGE); return name ? EXIT.ok : EXIT.input; }
  const base = { tool: 'cbv', command: name };
  // 사용자의 멈춤. 그린 장은 남으므로 그리는 명령은 4
  const stop = () => halt(new ToolError(['render', 'time'].includes(name) ? EXIT.left : EXIT.bad, '멈춤 신호를 받음', { halted: true }));
  process.on('SIGINT', stop).on('SIGTERM', stop);
  try {
    if (!COMMANDS[name]) throw new ToolError(EXIT.input, '모르는 명령: ' + name + '\n' + USAGE);
    const [work, spec] = COMMANDS[name];
    const o = parseArgs(rest, spec);
    if (o.rest.length > (name === 'verify' ? 1 : 0)) throw new ToolError(EXIT.input, '모르는 인자: ' + o.rest.join(' '));
    say(JSON.stringify({ ...base, ok: true, exit: 0, ...(await work(o)) }));
    return EXIT.ok;
  } catch (error) {
    const e = told(error);
    process.stderr.write(`cbv ${name}: ${e.message}\n`);
    say(JSON.stringify({ ...base, ok: false, exit: e.code, error: e.message.split('\n')[0], ...e.more }));
    return e.code;
  } finally { process.removeListener('SIGINT', stop).removeListener('SIGTERM', stop); }
}

// realpath 가 읽지 못하는 경로는 resolve 로 견줌. false 로 답하면 아무 일도 안 하고 끝 코드 0 이 됨
function invokedDirectly() {
  return Boolean(process.argv[1]) && realPath(process.argv[1]) === realPath(fileURLToPath(import.meta.url));
}

if (invokedDirectly()) {
  // 출력을 받던 쪽이 먼저 닫혀도(head 따위) 하던 일은 끝까지 함
  process.stdout.on('error', (e) => { if (e.code !== 'EPIPE') throw e; });
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
