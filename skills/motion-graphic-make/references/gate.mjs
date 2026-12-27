#!/usr/bin/env node
/*
 * The two review gates of motion-graphic-make, each one command: stills go up for review as soon as
 * they are taken, and a render runs only when every still is approved. hyperframes takes the stills
 * and renders; curate.mjs (beside this file, shared with 3d-intro-build) is the page and the record.
 *
 * Usage (every other option goes to hyperframes as given):
 *   node gate.mjs snapshot <projectDir> [--at 0.3,1.2]   hyperframes snapshot, then `open`
 *   node gate.mjs open <projectDir>                      list the newest stills in curate-input.json, one
 *                   scene per moment, and serve the page once every scene's `prompt` is written
 *   node gate.mjs open <projectDir> --file <video>       put a rendered file (a preview of a .mov) on the page
 *   node gate.mjs approve <projectDir>                   the person approved everything on the page, in chat
 *   node gate.mjs render <projectDir> --output <file>    hyperframes render, only when every still is
 *                   approved as it is now and no .html is newer than the stills; then the file goes on the page
 * Exit 0 done, 1 refused or not finished (the message names what is left), else hyperframes' own code.
 *
 * Runtime: Node >=18 builtins only. No shell, cross-platform.
 */
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { approvalOf, hashFile, readDecisions, readInput, recordDecision, recordFile } from './curate.mjs';
import { hostWarning, isRunning, readState } from './preview-lib.mjs';

const SELF = fileURLToPath(import.meta.url);
const CURATE = path.join(path.dirname(SELF), 'curate.mjs');
const INPUT = 'curate-input.json';
const SHOTS = '.hyperframes/artifacts/snapshots';
// frame-00-at-0.3s.png, beat-01-at-1.5s.png. Not the contact sheets, nor ref-/pair- (a reference video's own frames).
const FRAME = /^(?!ref-|pair-).*?at-(\d+(?:\.\d+)?)s\.png$/;
const PLAYS = /\.(mp4|webm|gif)$/i;

const fail = (text) => { throw new Error(`gate: ${text}`); };
const again = (cmd, dir, rest = '') => `node "${SELF}" ${cmd} "${dir}"${rest}`;
const lastTake = (scene) => scene.takes.at(-1);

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

// Codex's Linux sandbox ends every process a command started when the command ends: the page would be gone with it.
function insideSandbox() {
  let init = '';
  try { init = fs.readFileSync('/proc/1/cmdline', 'latin1'); } catch { return false; }
  return /^(codex-linux-sandbox|bwrap)$/.test(path.basename(init.split('\0')[0]));
}

async function startPage(dir, state) {
  if (insideSandbox()) {
    fail('아직 검토 페이지를 올리지 않았습니다. Codex 샌드박스 안에서 띄우면 이 명령과 함께 꺼집니다. 같은 턴에서 승인 요청(sandbox_permissions: "require_escalated")으로: '
      + again('open', dir));
  }
  const child = spawn(process.execPath, [CURATE, dir], { cwd: dir, detached: true, stdio: 'ignore', windowsHide: true });
  let ended = false;
  child.once('error', () => { ended = true; });
  child.once('exit', () => { ended = true; });
  child.unref();
  for (const until = Date.now() + 20_000; Date.now() < until && !ended;) {
    if (await isRunning(state)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  fail(`검토 페이지가 뜨지 않았습니다. 까닭은 node "${CURATE}" "${dir}" 로 봅니다`);
}

async function showPage(dir, what) {
  const state = path.join(dir, 'curate.server.json');
  if (!(await isRunning(state))) await startPage(dir, state);
  const { url, host } = readState(state);
  const warn = hostWarning(host);
  if (warn) console.warn(warn);
  console.log(`CURATE ${url}`);
  console.log(`${what} 이 주소를 사용자에게 알리고 판정을 청하세요.`);
  console.log(`대화로 "모두 승인" 하면: ${again('approve', dir)}`);
}

// ---- commands --------------------------------------------------------------------------

async function open(dir) {
  const input = await listNewest(dir);
  if (!input.scenes.length) fail(`정지 화면이 없습니다. 먼저: ${again('snapshot', dir, ' --at <초,초,...>')}`);
  const blank = unwritten(input);
  if (blank.length) {
    fail(`아직 검토 페이지를 올리지 않았습니다. ${path.join(dir, INPUT)} 에서 이 장면의 마지막 테이크마다 prompt 에 구성 지시문(문구, 시각, 강조 요소)을 적으세요: `
      + `${blank.map((s) => s.label).join(', ')}\n그 다음 같은 턴에서: ${again('open', dir)}`);
  }
  return showPage(dir, `${input.stage === 'render' ? '렌더' : `정지 화면 ${input.scenes.length}장`}을 검토 페이지에 올렸습니다.`);
}

// The person said yes to everything on the page. A change they asked for on the page is not overwritten by that.
async function approve(dir) {
  const input = load(dir);
  const left = !input.scenes.length || unwritten(input).length || (await unlisted(dir, stills(input), newestFrames(dir))).length;
  if (left) fail(`검토 페이지에 올리지 않은 정지 화면이 있습니다. 먼저: ${again('open', dir)}`);
  const asked = new Set((readDecisions(dir)[input.stage]?.scenes ?? []).filter((e) => e.verdict === 'regenerate').map((e) => e.id));
  const waiting = input.scenes.filter((s) => asked.has(s.id));
  if (waiting.length) {
    fail(`재생성 요청이 남은 장면이 있습니다: ${waiting.map((s) => s.label).join(', ')}. 고쳐서 다시 올리거나, 사용자가 이 장면도 지금 모습으로 승인했으면 `
      + `장면마다 node "${CURATE}" --record "${dir}" --stage ${input.stage} --file "<파일>" --verdict approve`);
  }
  for (const s of input.scenes) await recordFile(dir, { stage: input.stage, file: lastTake(s).file, verdict: 'approve' });
  console.log(`승인을 decisions.json 의 ${input.stage} 에 적었습니다: ${input.scenes.map((s) => `${s.label} ${lastTake(s).file}`).join(', ')}`);
}

async function notApproved(dir, scenes) {
  const out = [];
  for (const s of scenes) {
    try { await approvalOf(dir, { stage: 'snapshots', file: lastTake(s)?.file }); } catch { out.push(s.label); }
  }
  return out;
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

// Why this project may not be rendered now; returns when it may.
async function checkApproved(dir) {
  const frames = newestFrames(dir);
  const scenes = stills(load(dir));
  if (!scenes.length) fail(`검토받은 정지 화면이 없습니다. 렌더하지 않았습니다. 먼저: ${again('snapshot', dir, ' --at <초,초,...>')}`);
  if ((await unlisted(dir, scenes, frames)).length) fail(`검토 페이지에 올리지 않은 정지 화면이 있습니다. 렌더하지 않았습니다. 먼저: ${again('open', dir)}`);
  if (frames.length && editedAt(dir) > takenAt(frames)) {
    const at = scenes.map(secondsOf).filter(Number.isFinite).join(',') || '<초,초,...>';
    fail('정지 화면을 찍은 뒤에 컴포지션이 바뀌었습니다. 렌더하지 않았습니다. 같은 시점을 다시 찍으세요(모습이 같은 장면의 승인은 남습니다): '
      + again('snapshot', dir, ` --at ${at}`));
  }
  const missing = await notApproved(dir, scenes);
  if (missing.length) {
    fail(`승인이 없는 장면: ${missing.join(', ')}. 렌더하지 않았습니다. 페이지의 판정을 기다리거나, 사용자가 대화로 모두 승인했을 때만: ${again('approve', dir)}`);
  }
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
  recordDecision(dir, { scene: 'render', verdict: 'pending' });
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
  await checkApproved(dir);
  run(dir, 'render', args);
  return showRender(dir, file);
}

function openMain(dir, args) {
  if (!args.length) return open(dir);
  if (args.length !== 2 || args[0] !== '--file') fail('open 은 --file <영상> 만 받습니다');
  return showRender(dir, args[1]);
}

// `approve <dir> --scene 1` must not approve everything.
function approveMain(dir, args) {
  if (args.length) fail(`approve 는 모든 장면을 승인으로 적고 다른 인자를 받지 않습니다. 장면마다 다르면: node "${CURATE}" --record "${dir}" --scene <번호> --verdict approve --take <번호>`);
  return approve(dir);
}

const COMMANDS = { snapshot, open: openMain, approve: approveMain, render };

async function main() {
  const [name, given, ...args] = process.argv.slice(2);
  if (!Object.hasOwn(COMMANDS, name ?? '') || !given || given.startsWith('-')) {
    fail('쓰는 법: node gate.mjs snapshot|open|approve|render <projectDir> [hyperframes 옵션]');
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
