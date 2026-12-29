// project.mjs - 영상 폴더 하나를 다루는 모듈(장면 목록, 설정, 지문, 그린 장, 블렌더 부르기). CLI 없음
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT, ToolError, checkHalt, dropFile, ending, halt, makeDir, readJson, realPath, run, say, threadCount, writeJson } from './common.mjs';
import { crashHelp, pickBlender } from './find-blender.mjs';
import { PAD, wholePng } from './media.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOT = /^\d+[-_0-9A-Za-z\u3131-\u318E\uAC00-\uD7A3]*$/;
export const DEFAULTS = { size: [960, 540], fps: 24, samples: 16, color: 'Standard' };

export const frameName = (n) => String(n).padStart(5, '0') + '.png';

// 폴더 안의 모든 파일. 링크는 따라가고, 자기 위의 폴더로 돌아가는 링크는 넘어감. above 는 지나온 폴더의 실제 자리
function filesUnder(dir, above = []) {
  if (!fs.existsSync(dir)) return [];
  const here = realPath(dir);
  if (above.includes(here)) return [];
  return fs.readdirSync(dir).filter((n) => n !== '__pycache__' && !n.startsWith('.')).flatMap((n) => {
    const p = path.join(dir, n);
    return fs.statSync(p).isDirectory() ? filesUnder(p, [...above, here]) : [p];
  }).sort();
}

const VIDEO_RULES = [
  [(v) => Array.isArray(v.size) && v.size.length === 2 && v.size.every((x) => Number.isInteger(x) && x >= 64 && x % 2 === 0), 'size 는 짝수 두 개. 예: [960, 540]'],
  [(v) => Number.isInteger(v.fps) && v.fps >= 1 && v.fps <= 60, 'fps 는 1~60 의 정수'],
  [(v) => Number.isInteger(v.samples) && v.samples >= 1, 'samples 는 1 이상의 정수'],
  [(v) => ['Standard', 'AgX'].includes(v.color), 'color 는 Standard 나 AgX'],
];

// 장면은 shots/ 의 <번호-이름>.py 를 번호 순서로. 번호로 시작하는데 이름이 어긋난 파일은 말없이 빼지 않음
const nameOf = (file) => path.basename(file, '.py').normalize('NFC'); // 자모가 풀린 한글 이름도 같은 이름으로 봄
const numberOf = (file) => Number(path.basename(file).match(/^\d+/)[0]);
function shotFiles(dir) {
  const numbered = filesUnder(dir).filter((f) => path.dirname(f) === dir && /^\d.*\.py$/.test(path.basename(f)));
  const odd = numbered.filter((f) => !SHOT.test(nameOf(f)));
  if (odd.length) throw new ToolError(EXIT.input, '장면 파일 이름은 번호 뒤에 글자, 숫자, -, _ 만 씀: ' + odd.map((f) => path.basename(f)).join(', ') + '. 장면이 아닌 파일은 번호로 시작하지 않는 이름으로 바꿈');
  return numbered.sort((a, b) => numberOf(a) - numberOf(b));
}

// 영상 폴더를 읽음
export function openProject(dir, only) {
  if (!dir) throw new ToolError(EXIT.input, '--dir 에 영상 폴더가 필요함');
  const root = path.resolve(dir);
  const video = { ...DEFAULTS, ...readJson(path.join(root, 'video.json')) };
  const wrong = VIDEO_RULES.filter(([ok]) => !ok(video)).map(([, why]) => why);
  if (wrong.length) throw new ToolError(EXIT.input, 'video.json: ' + wrong.join('. '));
  const shotDir = path.join(root, 'shots');
  const all = shotFiles(shotDir);
  if (!all.length) throw new ToolError(EXIT.input, '장면 파일이 없음: ' + path.join(shotDir, '01-이름.py'));
  const shots = all.map((file) => ({ file, name: nameOf(file) }));
  const picked = only === undefined ? shots : shots.filter((s) => s.name === String(only).normalize('NFC') || numberOf(s.file) === Number(only));
  if (!picked.length) throw new ToolError(EXIT.input, '--shot 에 맞는 장면이 없음: ' + only);
  const helpers = [...filesUnder(path.join(root, 'kit')), ...filesUnder(shotDir)].filter((f) => !all.includes(f));
  return { root, video, shots: picked, helpers, out: path.join(root, 'out'), seen: new Map(), blender: null };
}

// ---------- 블렌더 ----------

// 이 명령이 쓸 블렌더. 한 번만 고르고, 알릴 것도 한 번만 냄
export async function blenderOf(p) {
  if (!p.blender) {
    p.blender = await pickBlender();
    p.blender.notes.forEach(say);
  }
  return p.blender;
}

// 파이썬 오류에서 읽을 줄만. 장면 파일의 자리와 마지막 오류 글. 진행 줄(CBV)은 오류가 아니라 뺌
function whatFailed(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('CBV '));
  const where = lines.filter((l) => /^File ".*", line \d+/.test(l) && !/blender[\\/]run\.py/.test(l)).pop();
  const what = lines.filter((l) => /^[A-Za-z_.]*(Error|Exception|Interrupt)\b/.test(l) && !/^Error: script failed/.test(l)).pop();
  return [where, what].filter(Boolean).join(' - ') || lines.slice(-3).join(' / ');
}

function readLine(line, got, onFrame) {
  const [, word, rest] = line.match(/^CBV (\w+) ?(.*)$/) || [];
  if (word === 'TOTAL') got.total = Number(rest);
  if (word === 'CHECK') got.faults.push(JSON.parse(rest));
  if (word === 'CAMERA') got.camera = JSON.parse(rest);
  if (word === 'PAIRS') got.pairs = JSON.parse(rest);
  if (word === 'STOP') got.stopped = true;
  if (word === 'DONE') got.done = true;
  if (word === 'FRAME') {
    const [n, sec] = rest.split(' ').map(Number);
    got.frames.push([n, sec]);
    if (onFrame) onFrame(n, sec, got);
  }
}

// 블렌더가 일감을 끝내지 못한 까닭. 끝냈으면 빈 글
function whyNot(r, got, fps) {
  if (got.total !== null && got.total < 1) return `SECONDS 가 짧아 그릴 장이 없음. 초당 ${fps}장이라 한 장이 ${(1 / fps).toFixed(3)}초`;
  if (r.code === 0 && (got.done || got.stopped)) return '';
  const said = whatFailed(r.err + '\n' + r.out);
  const help = crashHelp(r);
  if (r.signal || help) return `블렌더가 ${ending(r)} 로 죽음. ${help || '메모리가 모자랐을 수 있음(크기를 줄이거나 다른 프로그램을 닫음)'}. ${said}`.trim();
  return said || '블렌더가 답 없이 끝남. ' + ending(r);
}

// 일감 하나를 블렌더에 맡김. job: { do, frames, out, scale, samples, limit, zoom }
export async function blender(p, shot, job, { threads, onFrame } = {}) {
  const full = { dir: p.root, shot: shot.file, ...p.video, scale: 100, frames: [], limit: 0, pad: PAD, zoom: null, start: Date.now() / 1000, ...job };
  const { program } = await blenderOf(p);
  const file = path.join(p.out, 'jobs', `${shot.name}-${job.do}-${crypto.randomBytes(6).toString('hex')}.json`);
  if (full.out) makeDir(full.out);
  writeJson(file, full);
  const got = { total: null, frames: [], faults: [], camera: null, stopped: false, done: false };
  // 장면 평가를 여러 스레드로 하면 서버가 바쁠 때 쏟아지는 알갱이의 자리가 실행마다 갈림. 렌더 스레드는 -t 그대로
  const args = ['-b', '--factory-startup', '--debug-depsgraph-no-threads', '-t', String(threadCount(threads)), '--python-exit-code', '1', '-P', path.join(HERE, 'blender', 'run.py'), '--', file];
  const env = { BLENDER_USER_RESOURCES: path.join(p.out, 'blender'), PYTHONDONTWRITEBYTECODE: '1' };
  let r;
  try { r = await run(program, args, { low: true, env, onLine: (l) => readLine(l, got, onFrame) }); } finally { dropFile(file); }
  const bad = whyNot(r, got, p.video.fps);
  if (bad) throw new ToolError(EXIT.bad, `${shot.name}: ${bad}`);
  return got;
}

// ---------- 그린 장 ----------

export const frameDir = (p, shot) => path.join(p.out, 'frames', shot.name);
const stateFile = (p, shot) => path.join(p.out, 'frames', shot.name + '.json');
export const readState = (p, shot) => readJson(stateFile(p, shot));
export const writeState = (p, shot, s) => writeJson(stateFile(p, shot), s);

// 그림을 정하는 모든 것의 지문: 장면 파일, 보조 파일, 실행기, 설정, 블렌더 판
export function fingerprint(p, shot, version) {
  const h = crypto.createHash('sha256').update(JSON.stringify([p.video, version, PAD]));
  for (const f of [shot.file, ...p.helpers, path.join(HERE, 'blender', 'run.py')]) {
    h.update('\0' + (f === shot.file ? 'shot' : path.basename(f)) + '\0').update(fs.readFileSync(f));
  }
  return h.digest('hex').slice(0, 16);
}

export function drawnFrames(p, shot) {
  try { return fs.readdirSync(frameDir(p, shot)).filter((n) => /^\d{5}\.png$/.test(n)).map((n) => parseInt(n, 10)).sort((a, b) => a - b); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

// 그린 장 가운데 온전한 것. 깨졌거나 크기가 다른 장은 빼서, 부른 쪽이 남은 장으로 셈
// 같은 파일은 명령 하나에서 한 번만 봄(p.seen)
export async function wholeFrames(p, shot) {
  const [w, h] = p.video.size.map((x) => x + 2 * PAD);
  const good = [];
  for (const n of drawnFrames(p, shot)) {
    checkHalt();
    const file = path.join(frameDir(p, shot), frameName(n));
    const { size, mtimeMs } = fs.statSync(file);
    const key = [file, size, mtimeMs].join('\n');
    if (!p.seen.has(key)) p.seen.set(key, await wholePng(file, w, h));
    if (p.seen.get(key)) good.push(n);
  }
  return good;
}

export const CHANGED = '장면이 바뀌어 전에 그린 장과 맞지 않음: ';
// 그린 장이 지금 장면의 것인지. 'new' 그린 장 없음, 'same' 같음, 'changed' 바뀜
export function standing(p, shot, print) {
  const state = readState(p, shot);
  if (!drawnFrames(p, shot).length) return 'new';
  return state && state.print === print ? 'same' : 'changed';
}
// 고른 옛 장을 지움. 남은 옛 장은 새로 그린 장으로 세어지므로, 지운 뒤 다시 읽어 남았으면 멈춤
export function dropFrames(p, shot, pick) {
  const old = () => drawnFrames(p, shot).filter(pick);
  old().forEach((n) => dropFile(path.join(frameDir(p, shot), frameName(n))));
  const left = old();
  if (left.length) throw new ToolError(EXIT.input, `${shot.name}: 옛 장을 지우지 못함: ${left.slice(0, 5).join(', ')}. ${frameDir(p, shot)} 폴더를 지우고 다시 부름`);
}

export function missingFrames(total, drawn) {
  const have = new Set(drawn);
  return Array.from({ length: total }, (_, i) => i).filter((i) => !have.has(i));
}

// ---------- 표지 ----------

// 한 영상 폴더를 한 번에 하나만 그리게 하는 파일. 안에는 무작위 토큰이 있고, 그리는 동안 그 시각이 갱신됨
// 프로세스 번호로는 살았는지 알 수 없음. 샌드박스나 컨테이너 안의 번호는 서로 겹치고 밖에서 보이지 않음
const LOOKS = 20; // 이미 있는 표지를 몇 번에 나눠 볼지
const busy = (file) => new ToolError(EXIT.input, `이 폴더를 이미 그리는 중. 끝난 뒤 다시 부름. 표지: ${file}`);

// 새 파일을 만듦. 이미 있으면 false
function put(file, text) {
  try { fs.writeFileSync(file, text, { flag: 'wx' }); return true; } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  }
}
// 없는 파일이면 null
function ifThere(read) {
  try { return read(); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
const tokenOf = (file) => ifThere(() => fs.readFileSync(file, 'utf8'));
const lookAt = (file) => ifThere(() => fs.readFileSync(file, 'utf8') + ' ' + fs.statSync(file).mtimeMs);

// 이미 있는 표지를 지켜봄. 토큰이나 시각이 바뀌면 산 것이라 2, 그대로면 낡은 것이라 그 모습을, 사라졌으면 null 을 돌려줌
async function watchOver(file, watch) {
  const old = lookAt(file);
  if (old !== null) say(`그리는 중이라는 표지가 있어 산 것인지 ${Math.ceil(watch / 1000)}초까지 지켜봄`);
  for (let i = 0; i < LOOKS && old !== null; i += 1) {
    await new Promise((r) => { setTimeout(r, watch / LOOKS); });
    checkHalt();
    const now = lookAt(file);
    if (now === null) return null;
    if (now !== old) throw busy(file);
  }
  return old;
}

// 낡은 표지를 치움. .taken 을 만든 쪽만 치우고, 표지가 그 낡은 것이 아니게 되었으면 두고 2
// 그냥 지우거나 이름을 바꿔 치우면, 함께 온 둘 가운데 늦은 쪽이 앞선 쪽의 새 표지를 치워 둘 다 그림
function clearOld(file, old, junk) {
  const taken = `${file}.${crypto.createHash('sha256').update(old).digest('hex').slice(0, 12)}.taken`;
  const since = ifThere(() => fs.statSync(taken).mtimeMs);
  if (since !== null && Date.now() - since > junk) dropFile(taken); // 치우다 끊긴 자리
  if (!put(taken, '')) throw busy(file);
  try {
    if (lookAt(file) !== old) throw busy(file);
    dropFile(file);
  } finally { dropFile(taken); }
}

// 표지의 시각을 갱신함. 표지가 남의 것이 되었거나 사라졌으면 하던 일을 멈춤. 돌려주는 함수는 자기 표지만 지움
function keepFresh(file, token, beat) {
  const mine = () => tokenOf(file) === token;
  const timer = setInterval(() => {
    try {
      const now = new Date();
      if (mine()) { fs.utimesSync(file, now, now); return; }
    } catch { return; /* 다른 프로그램이 잠깐 잡은 파일. 다음 차례에 다시 함 */ }
    clearInterval(timer);
    halt(new ToolError(EXIT.input, `다른 실행이 이 폴더의 표지를 가져가 멈춤. 표지: ${file}`));
  }, beat);
  return () => { clearInterval(timer); if (mine()) dropFile(file); };
}

// 표지를 얻음. 돌려주는 함수를 부르면 풀림. watch, beat, junk 는 ms
export async function claim(p, { watch = 20e3, beat = 5e3, junk = 60e3 } = {}) {
  const [file, token] = [path.join(p.out, 'drawing.lock'), crypto.randomBytes(12).toString('hex')];
  makeDir(p.out);
  if (!put(file, token)) {
    const old = await watchOver(file, watch);
    if (old !== null) clearOld(file, old, junk);
    if (!put(file, token)) throw busy(file);
  }
  return keepFresh(file, token, beat);
}
