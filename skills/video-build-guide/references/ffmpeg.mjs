/*
 * ffmpeg 를 찾고, 한 번에 하나만, 낮은 우선순위로, 시간 상한을 두고 돌림. 내려받지 않음.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CODE, Stop, below, isMine, makeDir, removeFile, removeFolder, writeWhole } from './common.mjs';

/** 박스에서 돌려 본 가장 낮은 판. 운영체제마다 다름. */
export const OLDEST = { linux: [4, 4], win32: [6, 1], darwin: [6, 1] };
const NEEDS = { filters: ['ebur128', 'fps', 'overlay', 'tile', 'tpad', 'xfade', 'alimiter'], encoders: ['libx264', 'aac', 'ffv1'] };

const PACKAGES = 'Debian 13 은 sudo apt-get install ffmpeg. Rocky 8 과 AlmaLinux 8 은 sudo dnf install epel-release dnf-plugins-core https://mirrors.rpmfusion.org/free/el/rpmfusion-free-release-8.noarch.rpm 다음 sudo dnf config-manager --set-enabled powertools 다음 sudo dnf install ffmpeg';
const EVERMEET = 'https://evermeet.cx/ffmpeg/ 에서 ffmpeg 의 zip 을 받아 풀고, 푼 파일의 절대 경로를 FFMPEG_PATH 에 줌. 브라우저로 받았으면 macOS 가 막으므로 xattr -d com.apple.quarantine <푼 파일> 을 한 번 돌림';
/** 설치 방법. need 는 ffmpeg 자체가 필요할 때, text 는 글자 기능만 없을 때. */
const HOW = {
  win32: { need: 'winget install Gyan.FFmpeg', text: 'winget install Gyan.FFmpeg 로 까는 것에는 들어 있음' },
  linux: { need: PACKAGES, text: `정적 빌드에는 빠진 것이 있음. 배포판 묶음에는 들어 있음. ${PACKAGES}` },
  darwin: { need: EVERMEET, text: `Homebrew 의 ffmpeg 에는 빠져 있음. ${EVERMEET}` },
  apple: { need: 'brew install ffmpeg', text: 'brew install ffmpeg 로 까는 것에는 빠져 있음. brew install ffmpeg-full 로 설치함' },
};
const howOf = (platform, apple) => HOW[platform === 'darwin' && apple ? 'apple' : platform] ?? HOW.linux;
const NONE = 'merge.md 의 "ffmpeg 없이 합치기" 를 따름';
const install = (platform, apple) => `ffmpeg 를 설치하고 다시 돌림. ${howOf(platform, apple).need}. 이미 있으면 FFMPEG_PATH 에 절대 경로를 줌. 설치할 수 없으면 ${NONE}`;
const installText = (platform, apple) => `글자 기능이 든 ffmpeg 를 설치하고 다시 돌림. ${howOf(platform, apple).text}. FFMPEG_PATH 를 주었으면 그 파일로 바꾸거나 비움. 글자가 없어도 되면 edits.json 의 text 를 뺌`;

const APPLE = /Apple/;
/** 영상 명령을 막지 않는 기기. 앞의 셋은 돌려 봄. macOS arm64 는 아직 시험하지 않음. GitHub Actions 에서 돌려 통과하지 못하면 뺌. */
const DEVICES = ['win32 x64', 'linux x64', 'darwin x64', 'darwin arm64'];
/** 목록에 없는 기기의 영상 명령을 막을지('stop'), 알리고 이어 갈지('note'). */
const OTHERS = 'stop';
const cpuName = () => os.cpus()[0]?.model ?? '';
/** 이 기기의 이름과 지원하는지. x64 Node 가 Rosetta 로 돌면 arch 는 x64 라 칩의 이름으로 가름. */
export function deviceOf(platform = process.platform, arch = process.arch, cpu = cpuName()) {
  const name = `${platform} ${platform === 'darwin' && APPLE.test(cpu) ? 'arm64' : arch}`;
  return { name, ok: DEVICES.includes(name) };
}
/** 지원하지 않는 기기면 종료 3. rule 이 'note' 면 알릴 글. 지원하면 null. */
export function checkDevice(device = deviceOf(), rule = OTHERS) {
  if (device.ok) return null;
  const reason = `재기, 편집, 합치기를 지원하지 않는 기기임: ${device.name}`;
  if (rule === 'stop') throw new Stop(CODE.ffmpeg, reason, `글과 작업 페이지까지만 쓰고, 합치기는 ${NONE}`);
  return `${reason}. 합치기는 ${NONE}`;
}

const lack = (reason, next = install(process.platform, APPLE.test(cpuName()))) => new Stop(CODE.ffmpeg, reason, next);

const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };

/** 운영체제마다 흔히 설치되는 자리. */
export function usualPlaces(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    return [env.LOCALAPPDATA && `${env.LOCALAPPDATA}\\Microsoft\\WinGet\\Links\\ffmpeg.exe`, `${env.ProgramData ?? 'C:\\ProgramData'}\\chocolatey\\bin\\ffmpeg.exe`, env.USERPROFILE && `${env.USERPROFILE}\\scoop\\shims\\ffmpeg.exe`, 'C:\\ffmpeg\\bin\\ffmpeg.exe'].filter(Boolean);
  }
  return ['/opt/homebrew/bin/ffmpeg', '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg', env.HOME && `${env.HOME}/.local/bin/ffmpeg`].filter(Boolean);
}

const onPath = (p, env, platform) => (env.PATH ?? env.Path ?? '').split(p.delimiter).filter((d) => p.isAbsolute(d)).map((d) => p.join(d, platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'));

/** 있는 ffmpeg 모두. FFMPEG_PATH 가 있으면 그것만 봄. 상대 경로와 PATH 의 상대 항목은 쓰지 않음(지금 폴더의 가짜 실행 파일을 막음). */
export function findFfmpeg(env = process.env, platform = process.platform, exists = isFile) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (env.FFMPEG_PATH) {
    if (p.isAbsolute(env.FFMPEG_PATH) && exists(env.FFMPEG_PATH)) return [env.FFMPEG_PATH];
    throw lack(`FFMPEG_PATH 의 파일을 쓸 수 없음(절대 경로여야 함): ${env.FFMPEG_PATH}`);
  }
  const found = [...new Set([...onPath(p, env, platform), ...usualPlaces(platform, env)])].filter(exists);
  if (!found.length) throw lack('ffmpeg 를 찾지 못함');
  return found;
}

// 표준 입력은 열지 않음. Codex 의 Linux 샌드박스는 그것이 파이프인 spawnSync 를 EPERM 으로 끝냄
const ask = (bin, what) => {
  const r = spawnSync(bin, ['-hide_banner', what], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 30e3, maxBuffer: 1e7, windowsHide: true });
  if (r.error || r.status !== 0) throw lack(`ffmpeg 가 돌지 않음(${bin}): ${r.error?.message ?? (r.stderr.trim().split('\n').at(-1) || (r.signal ? `신호 ${r.signal}` : `종료 코드 ${r.status}`))}`);
  return r.stdout;
};
const asked = new Map();
/** 판과 기능의 글. 같은 파일에는 한 번만 물음. */
function askBuild(bin) {
  if (!asked.has(bin)) asked.set(bin, { version: ask(bin, '-version'), filters: ask(bin, '-filters'), encoders: ask(bin, '-encoders') });
  return asked.get(bin);
}

const listed = (text, name) => new RegExp(`^\\s*\\S+\\s+${name}\\s`, 'm').test(text);
/** 가장 낮은 판 아래면 그 까닭. 날짜로 판을 적은 빌드는 새것으로 봄. */
function tooOld(bin, version, platform) {
  const least = OLDEST[platform] ?? OLDEST.linux;
  const own = /^ffmpeg version n?(\d+)\.(\d+)/.exec(version)?.slice(1).map(Number);
  return own && below(own, least) ? `ffmpeg ${least.join('.')} 이상이 필요함: ${bin} 은 ${own.join('.')} 판` : null;
}
/** 판이 낮거나 필요한 기능이 없으면 종료 3. 글자를 얹는 필터는 빠진 배포본이 있어 쓸 때(text)만 봄. */
export function judgeBuild({ bin = 'ffmpeg', version, filters, encoders }, { platform = process.platform, text = false, apple = APPLE.test(cpuName()) } = {}) {
  const old = tooOld(bin, version, platform);
  if (old) throw lack(old, install(platform, apple));
  const missing = [...NEEDS.filters.filter((n) => !listed(filters, n)), ...NEEDS.encoders.filter((n) => !listed(encoders, n))];
  if (missing.length) throw lack(`이 ffmpeg 에 없는 기능: ${missing.join(', ')} (${bin})`, install(platform, apple));
  if (text && !listed(filters, 'drawtext')) throw lack(`이 ffmpeg 에 글자를 얹는 기능(drawtext)이 없음: ${bin}`, installText(platform, apple));
}

/** 있는 것 가운데 쓸 수 있는 첫 ffmpeg. 없으면 맨 앞의 것이 안 되는 까닭. */
export function pickFfmpeg({ text = false, env = process.env, platform = process.platform, exists = isFile, ask: read = askBuild } = {}) {
  let why = null;
  for (const bin of findFfmpeg(env, platform, exists)) {
    try { judgeBuild({ ...read(bin), bin }, { platform, text }); return bin; } catch (e) { why ??= e; }
  }
  throw why;
}

let known = null;
/** 쓸 수 있는 ffmpeg 의 경로. 판이 낮거나 꼭 필요한 기능이 없으면 3. */
export function ready() { return (known ??= pickFfmpeg()); }
/** 글자를 얹을 때 부름. 앞의 것에 그 기능이 없으면 이 뒤로는 있는 것을 씀. */
export function needText() { return (known = pickFfmpeg({ text: true })); }

const CORES = os.availableParallelism?.() ?? os.cpus().length;
export const THREADS = Math.max(1, Math.min(4, Math.floor(CORES / 2)));
// 읽는 쪽은 적게. 여러 조각을 함께 열 때 읽기 스레드마다 장을 쥐고 있어 메모리가 불어남.
export const input = (file, ...before) => ['-threads', '2', ...before, '-i', file];

let child = null;
let stopped = false;
function stopAll() { stopped = true; child?.kill('SIGKILL'); }
let watching = false;
function watch() {
  if (watching) return;
  watching = true;
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, stopAll);
}
const checkStopped = () => { if (stopped) throw new Stop(CODE.failed, '도중에 멈춤', '같은 명령을 다시 돌림'); };

/** 오류 글의 끝 세 줄. 까닭은 그보다 앞에 적히는 일이 많아 error 나 invalid 가 든 첫 줄을 함께 냄. */
export function lastWords(text) {
  const lines = text.trim().split('\n').filter((l) => l.trim());
  const tail = lines.slice(-3);
  const cause = lines.find((l) => /\b(error|invalid)\b/i.test(l));
  return [...(cause && !tail.includes(cause) ? [cause.slice(0, 300)] : []), ...tail].join(' / ').slice(0, 800);
}

const KEEP = 8e6; // 돌려줄 글의 길이
/**
 * ffmpeg 를 한 번 돌림. 표준 출력은 onData 로, 표준 오류의 글은 onText 로 받는 대로 넘김. 글은 끝쪽 800만 자를 돌려줌.
 * loose 면 종료 코드가 0 이 아니어도 됨(정보만 읽을 때).
 */
export async function ff(args, { cwd, seconds = 120, onData = () => {}, onText = () => {}, loose = false, what = '영상 처리' } = {}) {
  const bin = ready();
  watch();
  checkStopped();
  const list = ['-hide_banner', '-nostdin', '-nostats', '-y', '-filter_threads', '2', '-filter_complex_threads', '2', ...args];
  const { code, err, late } = await new Promise((done, fail) => {
    child = spawn(bin, list, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    noteChild(child.pid);
    try { os.setPriority(child.pid, 10); } catch { /* 이미 끝났거나 바꿀 수 없는 환경 */ }
    let text = '';
    let over = false;
    const timer = setTimeout(() => { over = true; child.kill('SIGKILL'); }, seconds * 1000);
    child.stdout.on('data', onData);
    child.stderr.setEncoding('utf8').on('data', (d) => { onText(d); text += d; if (text.length > 2 * KEEP) text = text.slice(-KEEP); }); // 받을 때마다 자르면 긴 영상에서 자르는 데만 몇 배가 걸림
    child.on('error', (e) => { clearTimeout(timer); fail(lack(`ffmpeg 를 띄우지 못함: ${e.message}`)); });
    child.on('close', (c) => { clearTimeout(timer); done({ code: c, err: text.slice(-KEEP), late: over }); });
  }).finally(() => { child = null; });
  checkStopped();
  if (late) throw new Stop(CODE.failed, `${what}: ${seconds}초 안에 끝나지 않아 멈춤`, 'PC 의 다른 무거운 일을 줄이고 다시 돌림');
  if (code !== 0 && !loose) throw new Stop(CODE.failed, `${what} 실패: ${lastWords(err)}`, '원본 파일이 재생되는지 보고, 되면 위 오류를 봄');
  return err;
}

/** ps 에 프로세스 하나를 물음. 언어와 시간대에 따라 글이 달라지지 않게 함. */
function ps(field, pid) {
  const r = spawnSync('ps', ['-ww', '-o', `${field}=`, '-p', String(pid)], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 10e3, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });
  return r.stdout?.trim() || null;
}

/** 프로세스가 시작한 때. 같은 번호를 다른 프로세스가 다시 쓴 것을 가름. 모르면 null. */
export function startedAt(pid, platform = process.platform) {
  if (platform === 'linux') {
    try { return fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1).split(' ')[19]; } catch { return null; }
  }
  if (platform !== 'win32') return ps('lstart', pid);
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${Number(pid)}).StartTime.ToFileTimeUtc()`], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 10e3, windowsHide: true });
  return r.stdout?.trim() || null;
}

/** 프로세스가 돌리는 실행 파일의 경로. 모르거나 Windows 면 null. */
export function programOf(pid) {
  if (process.platform === 'win32') return null;
  if (process.platform !== 'linux') return ps('comm', pid);
  try { return fs.readlinkSync(`/proc/${pid}/exe`); } catch { return null; }
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const owner = () => String(process.getuid?.() ?? os.userInfo().username).replace(/[^A-Za-z0-9]/g, '_');
const lockFile = () => path.join(os.tmpdir(), `video-build-guide-${owner()}.lock`);

let holding = null; // 쥔 잠금 { file, me }
/** 띄운 ffmpeg 를 쥔 잠금에 적음. node 만 강제로 끝나면 다음 명령이 이것을 보고 끝냄. Windows 는 Node 가 함께 끝내므로 적지 않음. */
function noteChild(pid) {
  if (!holding || !pid || process.platform === 'win32') return;
  const child = { pid, started: startedAt(pid), bin: programOf(pid) };
  try { writeWhole(holding.file, JSON.stringify({ ...holding.me, child }), 0o600); } catch (e) { console.error(`잠금에 적지 못함(${e.code}): ${holding.file}`); }
}

const read = (text) => { try { return JSON.parse(text); } catch { return null; } };
/** 죽은 잠금에 적힌 ffmpeg 를 끝냄. 번호, 시작한 때, 실행 파일이 모두 맞고 이름이 ffmpeg 일 때만. 하나라도 모르면 건드리지 않음. */
function endLeft(child) {
  if (!Number.isInteger(child?.pid) || child.pid <= 1) return;
  const [started, bin] = [startedAt(child.pid), programOf(child.pid)];
  if (!started || !bin || started !== child.started || bin !== child.bin) return;
  if (path.basename(bin).startsWith('ffmpeg')) try { process.kill(child.pid, 'SIGKILL'); } catch { /* 그 사이 끝남 */ }
}

/** 잠금을 쥔 프로세스가 살아 있는가. 막 만드는 중이라 비어 있으면 살아 있다고 봄. */
function held(file, text) {
  const who = read(text);
  if (!Number.isInteger(who?.pid)) try { return Date.now() - fs.statSync(file).mtimeMs < 10e3; } catch { return false; }
  if (!alive(who.pid)) return false;
  const now = startedAt(who.pid);
  return !who.started || !now || who.started === now;
}

/** 죽은 잠금을 치우고, 거기 적힌 ffmpeg 를 끝냄. 그 사이 다른 프로세스가 새로 잡았으면 돌려놓음. 이름을 못 바꾸면 false. */
function clear(file, dead) {
  const aside = `${file}.${randomUUID()}`;
  try { fs.renameSync(file, aside); } catch (e) { return e.code === 'ENOENT'; }
  if (fs.readFileSync(aside, 'utf8') === dead) endLeft(read(dead)?.child);
  else try { fs.linkSync(aside, file); } catch { /* 이미 또 다른 쪽이 잡음 */ }
  removeFile(aside);
  return true;
}

const named = (file) => { try { fs.lstatSync(file); return true; } catch (e) { return e.code !== 'ENOENT'; } };
/** 있는 잠금을 봄: busy 도는 중, gone 풀렸거나 치움, stuck 죽었거나 모르는데 치울 수 없음. */
function look(file, own) {
  let [text, mine] = ['', false];
  try { [text, mine] = [fs.readFileSync(file, 'utf8'), own(file)]; } catch { return named(file) ? 'stuck' : 'gone'; }
  if (held(file, text)) return 'busy';
  return mine && clear(file, text) ? 'gone' : 'stuck';
}

const giveUp = (state, file) => (state === 'busy'
  ? new Stop(CODE.notYet, '다른 영상 작업이 도는 중', '그 작업이 끝난 뒤 다시 돌림')
  : new Stop(CODE.notYet, `앞 작업이 남긴 잠금 파일을 치울 수 없음: ${file}`, '도는 영상 작업이 없으면 그 파일을 지우고 다시 돌림'));

/** 잠금을 쥠. 기다려도 안 풀리거나 치울 수 없으면 4. */
async function take(file, text, { wait, own }) {
  const until = Date.now() + wait;
  for (;;) {
    try { fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 }); return; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const state = look(file, own);
    if (state === 'gone') continue;
    if (Date.now() >= until) throw giveUp(state, file);
    await new Promise((r) => setTimeout(r, Math.min(500, wait)));
  }
}

/** 같은 사용자의 영상 작업을 한 번에 하나만 돌림. 잠금은 임시 폴더에 둠. */
export async function alone(work, { file = lockFile(), wait = 60e3, own = isMine } = {}) {
  const me = { pid: process.pid, started: startedAt(process.pid) };
  await take(file, JSON.stringify(me), { wait, own });
  holding = { file, me };
  try { return await work(); } finally { holding = null; removeFile(file); }
}

/** 임시 작업 폴더. 끝나거나 실패하면 지움. */
export async function inWork(root, work) {
  makeDir(root);
  const dir = fs.mkdtempSync(path.join(root, '.work-'));
  try { return await work(dir); } finally { await removeFolder(dir); }
}
