#!/usr/bin/env node
/*
 * The two review gates of motion-graphic-make, each one command: stills go up for review as soon as
 * they are taken, and a render runs only when every still is approved. hyperframes takes the stills
 * and renders; curate.mjs (beside this file, shared with 3d-intro-build) is the page and the record.
 *
 * Usage (every other option goes to hyperframes as given):
 *   node gate.mjs snapshot <projectDir> [--at 0.3,1.2]   hyperframes snapshot, then `open`
 *   node gate.mjs open <projectDir>                      list the newest stills in curate-input.json, one
 *                   scene per moment, and serve the page once every scene's `prompt` is written. The server is a
 *                   process of its own (curate.mjs): no command here waits for the person
 *   node gate.mjs open <projectDir> --file <video>       put a rendered file (a preview of a .mov) on the page
 *   node gate.mjs open <projectDir> [--file <video>] --no-page "<what the person said>"   the person wants no page or
 *                   has no browser: names the files to look at instead, and the verdict comes in chat (`open` alone
 *                   brings the page back)
 *   node gate.mjs approve <projectDir>                   the person approved everything on the page, in chat
 *   node gate.mjs render <projectDir> --output <file>    hyperframes render, only when every still is
 *                   approved as it is now and no .html is newer than the stills; then the file goes on the page
 *   node gate.mjs next <projectDir>                      the one thing the review still lacks, read from the files and
 *                   decisions.json whoever made them: [지금 할 일] or [기다림] (exit 1), or [검토 끝] (exit 0). Changes
 *                   nothing. review-stop.mjs asks the same when a turn of Claude Code ends
 * Exit 0 done, 1 refused or not finished (the message names what is left), else hyperframes' own code.
 *
 * Runtime: Node >=18 builtins only. No shell, cross-platform.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEXT, approvalOf, approveAll, hashFile, launchPage, readDecisions, readInput, recordDecision } from './curate.mjs';
import { hostWarning, isRunning, readState } from './preview-lib.mjs';

const SELF = fileURLToPath(import.meta.url);
const CURATE = path.join(path.dirname(SELF), 'curate.mjs');
const INPUT = 'curate-input.json';
const SHOTS = '.hyperframes/artifacts/snapshots';
// frame-00-at-0.3s.png, beat-01-at-1.5s.png. Not the contact sheets, nor ref-/pair- (a reference video's own frames).
const FRAME = /^(?!ref-|pair-).*?at-(\d+(?:\.\d+)?)s\.png$/;
const PLAYS = /\.(mp4|webm|gif)$/i;
const RENDERED = /\.(mp4|webm|gif|mov)$/i;

// A reason that is none, the same list in every script that takes one.
const NOTHING = /^(?:(?:해당(?: ?사항)?[이은]? ?)?없(?:음|었음|습니다|다)|none|no|n\/?a|not applicable|null|nothing|false|[-–—]*)$/i;

const fail = (text) => { throw new Error(`gate: ${text}`); };
const again = (cmd, dir, rest = '') => `node "${SELF}" ${cmd} "${dir}"${rest}`;
const lastTake = (scene) => scene.takes.at(-1);
const reopen = (dir, { noPage }) => again('open', dir, noPage ? ` --no-page "${noPage}"` : ''); // `open` alone brings the page back
const pageUp = (dir) => isRunning(path.join(dir, 'curate.server.json'));

// ---- curate-input.json ----------------------------------------------------------

// The review input, or an empty one. Once a render is on the page, the stills wait in `snapshotScenes`.
function load(dir) {
  if (!fs.existsSync(path.join(dir, INPUT))) return { title: path.basename(dir), stage: 'snapshots', scenes: [] };
  return readInput(dir);
}

const stills = (input) => (input.stage === 'snapshots' ? input.scenes : input.snapshotScenes) ?? [];

function save(dir, input) {
  const file = path.join(dir, INPUT);
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(input, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(tmp, file);
}

// ---- stills -----------------------------------------------------------------------

function framesIn(dir, folder) {
  return fs.readdirSync(path.join(dir, SHOTS, folder)).filter((f) => FRAME.test(f)).map((f) => {
    const file = `${SHOTS}/${folder}/${f}`;
    return { file, seconds: Number(FRAME.exec(f)[1]), mtimeMs: fs.statSync(path.join(dir, file)).mtimeMs };
  }).sort((a, b) => a.seconds - b.seconds);
}

const takenAt = (frames) => Math.max(...frames.map((f) => f.mtimeMs));

// The stills of the newest snapshot run, by the time of the files: moving a rejected take out changes its folder's.
function newestFrames(dir) {
  const root = path.join(dir, SHOTS);
  if (!fs.existsSync(root)) return [];
  const runs = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory())
    .map((e) => framesIn(dir, e.name)).filter((frames) => frames.length);
  return runs.sort((a, b) => takenAt(b) - takenAt(a))[0] ?? [];
}

async function sameStill(dir, a, b) {
  if (!a || !fs.existsSync(path.join(dir, a))) return false;
  return await hashFile(path.join(dir, a)) === await hashFile(path.join(dir, b));
}

// The stills not on the list yet. One with the same bytes as the scene's last take is that take: its approval holds.
async function unlisted(dir, scenes, frames) {
  const out = [];
  for (const frame of frames) {
    const scene = scenes.find((s) => s.id === `${frame.seconds}s` || s.takes.some((t) => t.file === frame.file));
    const listed = scene && (scene.takes.some((t) => t.file === frame.file) || await sameStill(dir, lastTake(scene)?.file, frame.file));
    if (!listed) out.push({ frame, scene });
  }
  return out;
}

// Lists a still as its scene's new take. A take nobody judged is replaced; a judged one stays beside it.
function listStill(scenes, { frame, scene }, judged) {
  const s = scene ?? { id: `${frame.seconds}s`, label: `${frame.seconds}초`, takes: [] };
  if (!scene) scenes.push(s);
  const before = lastTake(s);
  if (before && !judged.has(s.id)) s.takes.pop();
  s.takes.push({ file: frame.file, take: (lastTake(s)?.take ?? 0) + 1, prompt: before?.prompt ?? '' });
}

const secondsOf = (scene) => Number.parseFloat(scene.id);

// Puts the newest stills on the list. A scene with a new take waits for a verdict again.
async function listNewest(dir) {
  const input = load(dir);
  const scenes = stills(input);
  const added = await unlisted(dir, scenes, newestFrames(dir));
  if (!added.length) return input;
  const judged = new Set((readDecisions(dir).snapshots?.scenes ?? []).filter((e) => e.verdict !== 'pending').map((e) => e.id));
  const retaken = added.filter((a) => a.scene && judged.has(a.scene.id)).map((a) => a.scene.id);
  for (const a of added) listStill(scenes, a, judged);
  scenes.sort((a, b) => secondsOf(a) - secondsOf(b) || 0);
  const next = { ...input, stage: 'snapshots', scenes, snapshotScenes: undefined };
  save(dir, next);
  for (const scene of retaken) recordDecision(dir, { scene, verdict: 'pending' });
  return next;
}

const unwritten = (input) => input.scenes.filter((s) => !String(lastTake(s)?.prompt ?? '').trim());

// ---- the page ------------------------------------------------------------------------

// For a person who wants no page: the files themselves.
function showFiles(dir, { scenes, noPage }) {
  console.log(`검토 페이지 없이 판정받습니다(${noPage}). 이 파일의 경로를 사용자에게 알리고 대화로 판정을 청한 뒤 턴을 끝내세요:`);
  for (const s of scenes) console.log(`- ${s.label}: ${path.join(dir, lastTake(s).file)}`);
  console.log(`사용자가 "모두 승인" 하면: ${again('approve', dir)}`);
}

async function showPage(dir, what) {
  const input = load(dir);
  if (input.noPage) return showFiles(dir, input);
  const state = path.join(dir, 'curate.server.json');
  const { url, host } = await pageUp(dir) ? readState(state) : await launchPage(dir);
  const warn = hostWarning(host);
  if (warn) console.warn(warn);
  console.log(`CURATE ${url}`);
  console.log(`${what} ${NEXT}`);
  console.log(`답을 보는 명령: node "${CURATE}" --status "${dir}"`);
  console.log(`사용자가 대화로 "모두 승인" 하면: ${again('approve', dir)}`);
}

// ---- commands --------------------------------------------------------------------------

async function open(dir) {
  const input = await listNewest(dir);
  if (!input.scenes.length) fail(`정지 화면이 없습니다. 먼저: ${again('snapshot', dir, ' --at <초,초,...>')}`);
  const blank = unwritten(input);
  if (blank.length) {
    fail(`아직 검토 페이지를 올리지 않았습니다. ${path.join(dir, INPUT)} 에서 이 장면의 마지막 테이크마다 prompt 에 구성 지시문(문구, 시각, 강조 요소)을 적으세요: `
      + `${blank.map((s) => s.label).join(', ')}\n그 다음 같은 턴에서: ${reopen(dir, input)}`);
  }
  return showPage(dir, `${input.stage === 'render' ? '렌더' : `정지 화면 ${input.scenes.length}장`}을 검토 페이지에 올렸습니다.`);
}

// The person said yes to everything on the page: the last take of every scene.
async function approve(dir) {
  const input = load(dir);
  const left = !input.scenes.length || unwritten(input).length || (await unlisted(dir, stills(input), newestFrames(dir))).length;
  if (left) fail(`검토 페이지에 올리지 않은 정지 화면이 있습니다. 먼저: ${again('open', dir)}`);
  const { stage, scenes } = await approveAll(dir, { pick: (s) => lastTake(s).file });
  console.log(`승인을 decisions.json 의 ${stage} 에 적었습니다: ${scenes.map((s) => `${s.label} ${s.file}`).join(', ')}`);
}

// The newest .html of the project (index.html, compositions/), outside the tool's own and the rendered folders.
function editedAt(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((max, e) => {
    if (e.name.startsWith('.') || ['node_modules', 'renders'].includes(e.name)) return max;
    const fp = path.join(dir, e.name);
    if (e.isDirectory()) return Math.max(max, editedAt(fp));
    return e.isFile() && /\.html?$/i.test(e.name) ? Math.max(max, fs.statSync(fp).mtimeMs) : max;
  }, 0);
}

// With curate-input.json cleared away after the work: whether decisions.json approves the stills, each one still there, and
// the composition is the one they show.
async function approvedOnRecord(dir, frames) {
  const entries = readDecisions(dir).snapshots?.scenes ?? [];
  if (!entries.length || entries.some((e) => e.verdict !== 'approve')) return false;
  if (!(editedAt(dir) <= (frames.length ? takenAt(frames) : Math.max(...entries.map((e) => Date.parse(e.at)))))) return false;
  for (const f of frames) {
    const e = entries.find((x) => x.id === `${f.seconds}s`);
    if (!e || !(e.sha256 ? e.sha256 === await hashFile(path.join(dir, f.file)) : f.mtimeMs <= Date.parse(e.at))) return false;
  }
  return true;
}

function takeAgain(dir, scenes, why, note = '') {
  const at = scenes.map(secondsOf).filter(Number.isFinite).join(',') || '<초,초,...>';
  return { why, todo: `같은 시점을 다시 찍으세요${note}: ${again('snapshot', dir, ` --at ${at}`)}` };
}

// hyperframes clears the stills away when it has rendered. The approval of one that is gone holds while the composition is
// no newer than the approval, or than the last render that found every still approved (`heldAt`).
function goneStill(dir, scene, heldAt) {
  const { file } = lastTake(scene);
  const e = (readDecisions(dir).snapshots?.scenes ?? []).find((x) => x.id === scene.id && x.verdict === 'approve' && x.chosen === file);
  if (!e) return 'unapproved';
  return editedAt(dir) <= Math.max(Date.parse(e.at), Date.parse(heldAt) || 0) ? 'approved' : 'edited';
}

async function approvalState(dir, scene, heldAt) {
  const file = lastTake(scene)?.file;
  if (file && !fs.existsSync(path.join(dir, file))) return goneStill(dir, scene, heldAt);
  try { await approvalOf(dir, { stage: 'snapshots', file }); return 'approved'; } catch { return 'asked'; }
}

// What the approvals of the listed stills lack, in the shape of stillsLeft.
async function approvalsLeft(dir, scenes, heldAt) {
  const by = { approved: [], asked: [], edited: [], unapproved: [] };
  for (const s of scenes) by[await approvalState(dir, s, heldAt)].push(s);
  const names = (list) => list.map((s) => s.label).join(', ');
  if (by.edited.length) return takeAgain(dir, scenes, '정지 화면을 승인한 뒤에 컴포지션이 바뀌었습니다');
  if (by.unapproved.length) return takeAgain(dir, scenes, `승인이 없고 그림 파일도 없는 장면: ${names(by.unapproved)}`);
  if (!by.asked.length) return null;
  return {
    asked: true,
    why: `승인이 없는 장면: ${names(by.asked)}`,
    todo: `페이지의 판정을 기다리거나, 사용자가 대화로 모두 승인했을 때만: ${again('approve', dir)}`,
  };
}

// What the review of the stills lacks: { why, todo }, `asked` when only the person's word is missing; null when nothing.
async function stillsLeft(dir) {
  const frames = newestFrames(dir);
  const input = load(dir);
  const scenes = stills(input);
  if (!scenes.length && await approvedOnRecord(dir, frames)) return null;
  if ((await unlisted(dir, scenes, frames)).length || unwritten({ scenes }).length) {
    return { why: '검토 페이지에 올리지 않은 정지 화면이 있습니다', todo: `먼저: ${reopen(dir, input)}` };
  }
  if (!scenes.length) return { why: '검토받은 정지 화면이 없습니다', todo: `먼저: ${again('snapshot', dir, ' --at <초,초,...>')}` };
  if (frames.length && editedAt(dir) > takenAt(frames)) {
    return takeAgain(dir, scenes, '정지 화면을 찍은 뒤에 컴포지션이 바뀌었습니다', '(모습이 같은 장면의 승인은 남습니다)');
  }
  return approvalsLeft(dir, scenes, input.heldAt);
}

// Stops with the reason unless every still is approved as it is now.
async function checkApproved(dir, not) {
  const left = await stillsLeft(dir);
  if (left) fail(`${left.why}. ${not}. ${left.todo}`);
}

// The --output of a render, inside the project: the page shows files of the project only.
function outputOf(dir, args) {
  const at = args.findIndex((a) => a === '--output' || a === '-o' || a.startsWith('--output='));
  const value = at < 0 ? '' : args[at].startsWith('--output=') ? args[at].slice('--output='.length) : args[at + 1];
  if (!value) fail('render 에는 --output <파일> 이 필요합니다(예: --output renders/final.mp4)');
  return insideProject(dir, value);
}

function insideProject(dir, file) {
  const rel = path.relative(dir, path.resolve(dir, file));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) fail(`${file}: 프로젝트 폴더 안의 파일이어야 검토 페이지에 올립니다`);
  return rel.split(path.sep).join('/');
}

function lengthOf(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const n = Number.parseFloat(r.stdout);
  return Number.isFinite(n) ? n : undefined;
}

async function showRender(dir, given) {
  const file = insideProject(dir, given);
  if (!fs.existsSync(path.join(dir, file))) fail(`파일이 없습니다: ${file}`);
  if (!PLAYS.test(file)) {
    fail(`렌더는 끝났지만 브라우저가 ${path.extname(file)} 를 재생하지 못해 검토 페이지에 올리지 않았습니다. webm 이나 mp4 미리보기를 만들어 같은 턴에서: `
      + again('open', dir, ' --file <미리보기>'));
  }
  const input = load(dir);
  const snapshotScenes = stills(input);
  const prompt = snapshotScenes.map((s) => `${s.label}: ${lastTake(s)?.prompt ?? ''}`).join('\n');
  const takes = [{ file, take: 1, prompt, seconds: lengthOf(path.join(dir, file)) }];
  save(dir, { ...input, stage: 'render', scenes: [{ id: 'render', label: '렌더', takes }], snapshotScenes });
  // Never dated before the file: on Windows a file's time can be some ms ahead of Date, and renderLeft would take it for a later render.
  const at = Math.max(Date.now(), Math.ceil(fs.statSync(path.join(dir, file)).mtimeMs));
  recordDecision(dir, { scene: 'render', verdict: 'pending' }, new Date(at));
  await showPage(dir, `${file} 을 검토 페이지에 올렸습니다.`);
}

// ---- hyperframes --------------------------------------------------------------------------

const upward = (dir) => (path.dirname(dir) === dir ? [dir] : [dir, ...upward(path.dirname(dir))]);

// How to run hyperframes with no shell: the project's own, else one on PATH (on Windows npm puts the package beside
// its .cmd), else npx. The order npx itself looks in.
export function hyperframes(dir, { env = process.env, windows = process.platform === 'win32' } = {}) {
  const onPath = String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const base of [...upward(dir), ...(windows ? onPath : [])]) {
    const pkg = path.join(base, 'node_modules', 'hyperframes');
    let bin;
    try { bin = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).bin; } catch { continue; }
    return [process.execPath, path.join(pkg, typeof bin === 'string' ? bin : bin.hyperframes)];
  }
  if (windows) return [process.execPath, path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js'), 'hyperframes'];
  return onPath.some((p) => fs.existsSync(path.join(p, 'hyperframes'))) ? ['hyperframes'] : ['npx', 'hyperframes'];
}

// Runs one hyperframes command in the project; a failure ends this command with the same code.
function run(dir, command, args) {
  const [exe, ...first] = hyperframes(dir);
  const r = spawnSync(exe, [...first, command, '.', ...args], { cwd: dir, stdio: 'inherit', windowsHide: true });
  if (r.error) fail(`hyperframes 를 실행하지 못했습니다(${r.error.code}). motion-graphic-setup 스킬로 설치를 확인하세요`);
  if (r.status !== 0) {
    console.error(`gate: hyperframes ${command} 이 실패했습니다(종료 ${r.status ?? r.signal}). 고친 뒤 다시 하세요`);
    process.exit(r.status || 1);
  }
}

async function snapshot(dir, args) {
  if (args.some((a) => /^(-o|--output)(=|$)/.test(a))) fail('snapshot 에는 --output 을 쓰지 않습니다. hyperframes 의 기본 폴더에서 정지 화면을 찾습니다');
  run(dir, 'snapshot', args);
  return open(dir);
}

async function render(dir, args) {
  const file = outputOf(dir, args);
  await checkApproved(dir, '렌더하지 않았습니다');
  if (fs.existsSync(path.join(dir, INPUT))) save(dir, { ...load(dir), heldAt: new Date().toISOString() });
  run(dir, 'render', args);
  return showRender(dir, file);
}

// The options of `open`: { file, noPage }.
function openOptions(args) {
  const out = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = { '--file': 'file', '--no-page': 'noPage' }[args[i]];
    const value = String(args[i + 1] ?? '').replace(/["`$\\\s]+/g, ' ').trim();
    if (!name || value.startsWith('--') || NOTHING.test(value)) fail('open 은 --file <영상> 과 --no-page "<사용자가 한 말>" 만 받습니다');
    out[name] = name === 'file' ? args[i + 1] : value;
  }
  return out;
}

async function openMain(dir, args) {
  const { file, noPage } = openOptions(args);
  if (file) await checkApproved(dir, '렌더를 올리지 않았습니다');
  const input = file ? load(dir) : await listNewest(dir);
  if (input.noPage !== noPage && (noPage || !file)) save(dir, { ...input, noPage });
  return file ? showRender(dir, file) : open(dir);
}

// `approve <dir> --scene 1` must not approve everything.
function approveMain(dir, args) {
  if (args.length) fail(`approve 는 모든 장면을 승인으로 적고 다른 인자를 받지 않습니다. 장면마다 다르면: node "${CURATE}" --record "${dir}" --scene <번호> --verdict approve --take <번호>`);
  return approve(dir);
}

// ---- what is left --------------------------------------------------------------------------

function listOf(dir, folder) {
  try { return fs.readdirSync(path.join(dir, folder)).map((f) => `${folder}/${f}`); } catch { return []; }
}

// The newest rendered video, through this command or not: hyperframes' own list, renders/, and the one on the page.
function newestRender(dir) {
  let own = [];
  try { own = JSON.parse(fs.readFileSync(path.join(dir, '.hyperframes', 'render-outputs.json'), 'utf8')).paths; } catch { /* an older hyperframes, or no render yet */ }
  const input = load(dir);
  const shown = input.stage === 'render' ? input.scenes.map((s) => lastTake(s)?.file) : [];
  return [...(Array.isArray(own) ? own : []), ...listOf(dir, 'renders'), ...shown].filter((f) => typeof f === 'string' && RENDERED.test(f)).flatMap((f) => {
    const st = fs.statSync(path.resolve(dir, f), { throwIfNoEntry: false });
    return st?.isFile() ? [{ file: f, mtimeMs: st.mtimeMs }] : [];
  }).sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
}

/** When the newest still or render of the project was made, 0 when there is none. */
export const madeAt = (dir) => Math.max(0, newestRender(dir)?.mtimeMs ?? 0, ...newestFrames(dir).map((f) => f.mtimeMs));

const todo = (text) => ({ state: 'todo', text });
const wait = (text) => ({ state: 'wait', text });

// The file when decisions.json approves it as it is now, else ''.
async function approvedRender(dir, file) {
  try { return (await approvalOf(dir, { stage: 'render', file })).file; } catch { return ''; }
}

// What the review of the render lacks, once the stills are approved.
async function renderLeft(dir, render, shown) {
  if (!render) return wait(`정지 화면의 승인이 모두 있습니다. 사용자가 렌더를 승인했을 때만: ${again('render', dir, ' --output renders/<이름>.mp4')}`);
  const last = (readDecisions(dir).render?.scenes ?? []).reduce((a, x) => (a && a.at >= x.at ? a : x), null);
  // Its own approval, or that of a file made after it (the preview of a .mov).
  const approved = await approvedRender(dir, render.file) || (Date.parse(last?.at) >= render.mtimeMs && await approvedRender(dir, last.chosen));
  if (!approved) {
    const waiting = shown && last && last.verdict !== 'approve' && Date.parse(last.at) >= render.mtimeMs;
    return waiting
      ? wait(`렌더의 승인이 없습니다${last.note ? `(고칠 점: ${last.note})` : ''}. 판정을 기다리거나, 사용자가 대화로 승인했을 때만: ${again('approve', dir)}`)
      : todo(`판정받지 않은 렌더가 있습니다: ${render.file}. 먼저: ${again('open', dir, ` --file "${render.file}"`)}`);
  }
  if (await pageUp(dir)) return todo(`렌더까지 승인됐는데 검토 서버가 켜져 있습니다. 끄세요: node "${CURATE}" --stop "${dir}"`);
  return { state: 'done', text: `정지 화면과 렌더(${approved})의 승인이 decisions.json 에 있고 검토 서버가 꺼져 있습니다.` };
}

/** The one thing the review of this project lacks: { state: todo | wait | done, text }. `wait`: the person has the word, or nothing is made yet. */
export async function reviewLeft(dir) {
  const left = await stillsLeft(dir);
  const render = newestRender(dir);
  const shown = Boolean(load(dir).noPage) || await pageUp(dir);
  if (!left) return renderLeft(dir, render, shown);
  const text = `${left.why}. ${left.todo}`;
  if (!madeAt(dir)) return wait(text);
  if (!left.asked) return todo(text);
  if (!shown) return todo(`${left.why}. 검토 페이지가 꺼져 있습니다. 다시 띄우세요: ${again('open', dir)}`);
  const early = render && render.mtimeMs > Math.max(0, ...newestFrames(dir).map((f) => f.mtimeMs));
  return early ? todo(`승인 없이 렌더한 파일이 있습니다(${render.file}). ${text}`) : wait(text);
}

async function next(dir, args) {
  if (args.length) fail('next 는 프로젝트 폴더만 받습니다');
  const { state, text } = await reviewLeft(dir);
  console.log(`${{ todo: '[지금 할 일]', wait: '[기다림]', done: '[검토 끝]' }[state]} ${text}`);
  if (state !== 'done') process.exitCode = 1;
}

const COMMANDS = { snapshot, open: openMain, approve: approveMain, render, next };

async function main() {
  const [name, given, ...args] = process.argv.slice(2);
  if (!Object.hasOwn(COMMANDS, name ?? '') || !given || given.startsWith('-')) {
    fail('쓰는 법: node gate.mjs snapshot|open|approve|render|next <projectDir> [hyperframes 옵션]');
  }
  const dir = path.resolve(given);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) fail(`폴더가 없습니다: ${dir}`);
  return COMMANDS[name](fs.realpathSync(dir), args);
}

// Compared through realpath as curate.mjs does: a run through a linked folder is still a direct run.
const invokedDirectly = () => {
  const ranAs = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(SELF);
};
if (invokedDirectly()) {
  main().catch((e) => { console.error(String(e?.message || e)); process.exit(1); });
}
