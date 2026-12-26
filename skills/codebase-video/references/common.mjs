// common.mjs - 도구가 함께 쓰는 모듈(인자, 프로그램 찾기, 실행, JSON 읽고 쓰기). CLI 없음
// Node 내장 모듈만 씀(ESM)
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';

export const EXIT = { ok: 0, bad: 1, input: 2, missing: 3, left: 4 };
// 설치 안내의 절대 경로. 부른 자리가 어디든 열 수 있게 함
export const GUIDE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'install.md');

// 끝 코드를 함께 나르는 오류
export class ToolError extends Error {
  constructor(code, message, more = {}) {
    super(message);
    this.code = code;
    this.more = more;
  }
}

export const say = (text) => process.stdout.write(text + '\n');

// ---------- 인자 ----------

const READ = {
  bool: () => true,
  text: (v) => v,
  number: (v, flag) => {
    if (!/^\d+(\.\d+)?$/.test(v)) throw new ToolError(EXIT.input, flag + ' 에는 0 이상의 수가 필요함: ' + v);
    return Number(v);
  },
};

// spec: { '--dir': 'text', '--smoke': 'bool' }. 이름 없는 값은 rest 로
export function parseArgs(argv, spec) {
  const o = { rest: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (!flag.startsWith('--')) { o.rest.push(flag); continue; }
    const kind = spec[flag];
    if (!kind) throw new ToolError(EXIT.input, '모르는 인자: ' + flag);
    const value = kind === 'bool' ? '' : argv[i += 1];
    if (value === undefined || (kind !== 'bool' && value.startsWith('--'))) throw new ToolError(EXIT.input, flag + ' 에 값이 없음');
    o[flag.slice(2)] = READ[kind](value, flag);
  }
  return o;
}

// "0,1.5,3" 을 수 목록으로
export function numbers(text, flag) {
  return text.split(',').map((x) => READ.number(x.trim(), flag));
}

// ---------- 파일 ----------

export function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new ToolError(EXIT.input, 'JSON 을 읽을 수 없음: ' + file + ' (' + e.message + ')');
  }
}
// 폴더를 위에서부터 한 단계씩 만듦. 이미 있으면 넘어감. Windows 의 Node 22.9.0 은 한글이 든 자리(예: 영상)에서 recursive 로 여러 단계를 만들면 말없이 죽음
export function makeDir(dir) {
  try { fs.mkdirSync(dir); } catch (e) {
    const up = path.dirname(dir);
    if (e.code === 'ENOENT' && !fs.existsSync(up) && up !== dir) { makeDir(up); makeDir(dir); return; }
    if (fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
    if (e.code === 'ENOENT' && fs.statSync(up, { throwIfNoEntry: false })?.isFile()) e.code = 'ENOTDIR'; // Windows 는 파일 아래에 만들려 해도 ENOENT 를 냄
    throw e;
  }
}
// 다른 이름으로 쓴 뒤 바꿔 끼움. 도중에 끊겨도 반쪽 파일이 남지 않고, 실패하면 그 다른 이름도 치움
export function writeJson(file, obj) {
  makeDir(path.dirname(file));
  const part = `${file}.${crypto.randomBytes(6).toString('hex')}.part`;
  try {
    fs.writeFileSync(part, JSON.stringify(obj, null, 1) + '\n', { flag: 'wx' });
    fs.renameSync(part, file);
  } catch (e) { dropFile(part); throw e; }
}

// 링크를 모두 푼 자리. 읽지 못하는 자리면 받은 경로를 절대 경로로
export function realPath(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

// 파일 하나를 지움. 이미 없으면 넘어감
export function dropFile(file) {
  try { fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}

// ---------- 프로그램 찾기 ----------

// 폴더 안에서 이름이 맞는 하위 폴더를 새 판부터
function versions(dir, pattern) {
  try {
    const hit = fs.readdirSync(dir).filter((n) => pattern.test(n));
    return hit.sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((n) => path.join(dir, n));
  } catch { return []; }
}

// 표준 설치 자리. e 는 환경 변수, root 는 뿌리 폴더(시험에서 바꿈)
const PLACES = {
  blender: {
    win32: (e) => [e.ProgramFiles || 'C:\\Program Files', e['ProgramFiles(x86)'] || 'C:\\Program Files (x86)']
      .flatMap((d) => versions(path.join(d, 'Blender Foundation'), /^Blender/)).map((d) => path.join(d, 'blender.exe')),
    darwin: (e, root) => [root, e.HOME || ''].flatMap((d) => versions(path.join(d, 'Applications'), /^Blender.*\.app$/)).map((d) => path.join(d, 'Contents', 'MacOS', 'Blender')),
    linux: (e, root) => [...versions(path.join(e.HOME || '', 'blender'), /^blender-/), ...versions(path.join(root, 'opt'), /^blender/)]
      .map((d) => path.join(d, 'blender')).concat(path.join(root, 'snap', 'bin', 'blender')),
  },
  ffmpeg: {
    win32: (e) => [path.join(e.ProgramFiles || 'C:\\Program Files', 'ffmpeg', 'bin', 'ffmpeg.exe'), 'C:\\ffmpeg\\bin\\ffmpeg.exe'],
    darwin: () => ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'],
    linux: (e) => [path.join(e.HOME || '', '.local/bin/ffmpeg')],
  },
};
// 앞의 것이 먼저. BANKER_BLENDER 는 editable-motion-graphic 과 함께 씀
export const ENV_NAME = { blender: ['CODEBASE_VIDEO_BLENDER', 'BANKER_BLENDER'], ffmpeg: ['CODEBASE_VIDEO_FFMPEG'] };

// 찾아볼 자리를 순서대로: PATH, 운영체제마다 흔한 설치 자리
export function places(name, platform = process.platform, env = process.env, root = '/') {
  const win = platform === 'win32';
  const dirs = (env.PATH || env.Path || '').split(win ? ';' : ':').filter(Boolean);
  const known = PLACES[name][platform] || PLACES[name].linux;
  return [...dirs.map((d) => path.join(d, win ? name + '.exe' : name)), ...known(env, root)];
}

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

// 환경 변수로 준 자리. 없으면 null. 그 자리가 틀리면 다른 곳을 찾지 않고 알림
// ffmpeg 는 다른 폴더에서도 부르므로 절대 경로로 돌려줌
export function givenProgram(name, env = process.env) {
  const key = ENV_NAME[name].find((k) => env[k]);
  if (key && !isFile(env[key])) throw new ToolError(EXIT.missing, key + ' 가 가리키는 파일이 없음: ' + env[key]);
  return key ? path.resolve(env[key]) : null;
}
// 찾아볼 자리에 있는 것 모두. 링크로 같은 파일을 가리키는 것은 앞의 것만
export function foundPrograms(name, env = process.env, root = '/') {
  const seen = new Set();
  return places(name, process.platform, env, root).filter(isFile).map((p) => path.resolve(p)).filter((p) => {
    const real = realPath(p);
    return !seen.has(real) && seen.add(real);
  });
}
export const findProgram = (name, env = process.env, root = '/') => givenProgram(name, env) || foundPrograms(name, env, root)[0] || null;
export function needProgram(name) {
  const p = findProgram(name);
  if (!p) throw new ToolError(EXIT.missing, name + ' 을 찾을 수 없음. 설치 안내: ' + GUIDE + '. 다른 자리에 있으면 환경 변수 ' + ENV_NAME[name].join(' 나 ') + ' 에 실행 파일 경로');
  return p;
}

// ---------- 실행 ----------

// 블렌더가 쓸 스레드 수. 기본은 코어의 절반. CODEBASE_VIDEO_THREADS 는 넘을 수 없는 상한
// 블렌더는 소수나 0 을 받으면 모든 코어를 쓰므로, 내리고 1 아래로 가지 않게 함
export function threadCount(asked, cores = os.cpus().length, env = process.env) {
  const want = asked === undefined ? cores / 2 : asked;
  const cap = Number(env.CODEBASE_VIDEO_THREADS) || Infinity;
  return Math.max(1, Math.floor(Math.min(want, cap)));
}

function lineReader(onLine) {
  const decoder = new StringDecoder('utf8'); // 글자 가운데서 끊긴 조각을 이어 읽음
  let rest = '';
  return (chunk) => {
    const lines = (rest + decoder.write(chunk)).split(/\r?\n/);
    rest = lines.pop();
    lines.forEach(onLine);
  };
}

function lowerPriority(child) {
  try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* 못 낮춰도 그대로 돎 */ return false; }
  return true;
}

const live = new Set(); // 지금 도는 프로그램
let why = null; // 멈춘 까닭
// 하던 일을 멈추게 함. 도는 프로그램을 끝내고(두 번째에는 강제로), 그 뒤로는 run 과 checkHalt 가 이 오류를 냄
export function halt(error) {
  live.forEach((child) => child.kill(why ? 'SIGKILL' : 'SIGTERM'));
  why = why || error;
}
export function checkHalt() { if (why) throw why; }

export const ending = (r) => (r.signal ? '신호 ' + r.signal : '끝 코드 ' + r.code);

// 운영체제가 실행을 거절함. errno 86 은 다른 칩용 실행 파일을 띄운 때의 macOS 오류
function refused(cmd, e) {
  const hint = e.errno === -86 ? '. 이 Mac 의 칩에 맞지 않는 프로그램' : '';
  return new ToolError(EXIT.missing, '실행하지 못함: ' + cmd + ' (' + e.message + ')' + hint);
}
// spawn 은 거절을 'error' 로 알리기도 하고(EACCES, ENOENT 따위) 바로 던지기도 함. run 은 둘을 같은 오류로 냄
function launch(cmd, args, options) {
  try { return spawn(cmd, args, options); } catch (e) { throw refused(cmd, e); }
}

// 프로그램을 돌리고 { code, signal, out, err } 를 돌려줌. 신호로 죽었으면 code 는 null. raw 면 out 은 Buffer
// .mjs 를 주면 node 로 돌림(시험용 가짜 프로그램)
export async function run(program, args, { onLine, raw = false, low = false, env, cwd } = {}) {
  checkHalt();
  const [cmd, all] = program.endsWith('.mjs') ? [process.execPath, [program, ...args]] : [program, args];
  return new Promise((resolve, reject) => {
    const child = launch(cmd, all, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const chunks = [];
    let err = '';
    const feed = onLine && lineReader(onLine);
    live.add(child);
    if (low && child.pid) lowerPriority(child);
    child.stdout.on('data', (c) => { chunks.push(c); if (feed) feed(c); });
    child.stderr.setEncoding('utf8').on('data', (c) => { err = (err + c).slice(-20000); });
    child.on('error', (e) => { live.delete(child); reject(refused(cmd, e)); });
    child.on('close', (code, signal) => {
      live.delete(child);
      if (why) { reject(why); return; }
      const out = Buffer.concat(chunks);
      resolve({ code, signal, out: raw ? out : out.toString('utf8'), err });
    });
  });
}
