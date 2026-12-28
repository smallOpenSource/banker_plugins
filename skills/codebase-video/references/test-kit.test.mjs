// test-kit.test.mjs - 시험이 함께 쓰는 모듈(임시 영상 폴더, 가짜 프로그램, 진짜 PNG, 건너뜀 판정). 배포물에서 빠지도록 시험 이름을 씀. CLI 와 시험 없음
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { findProgram, run } from './common.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url));

// 진짜 프로그램이 필요한 시험. 없으면 건너뛰고, CODEBASE_VIDEO_REQUIRE_BLENDER=1 이면 건너뛰지 않고 실패
export const needs = (...names) => lacking(names.filter((n) => !findProgram(n)));
function lacking(none) {
  if (!none.length) return {};
  if (process.env.CODEBASE_VIDEO_REQUIRE_BLENDER === '1') throw new Error('시험에 필요한 프로그램이 없음: ' + none.join(', '));
  return { skip: '없음: ' + none.join(', ') };
}

// run.py 를 블렌더 없이 돌릴 파이썬 3. Windows 의 python 은 스토어를 여는 껍데기일 수 있어 돌려 보고 고름
export function python() {
  const names = [process.env.A4P_PYTHON, process.env.PYTHON, 'python3', 'python', 'python3.13', 'python3.12', 'python3.11'].filter(Boolean);
  const program = names.find((n) => spawnSync(n, ['-c', 'import sys; sys.exit(sys.version_info[0] != 3)'], { windowsHide: true }).status === 0);
  return { program, ...lacking(program ? [] : ['python3']) };
}

export function tempDir(t, name = 'cbv 시험 ') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

export function cbv(args, { env, tool = path.join(HERE, 'cbv.mjs') } = {}) {
  const r = spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  const lines = r.stdout.trim().split('\n');
  return { code: r.status, out: r.stdout, err: r.stderr, last: JSON.parse(lines[lines.length - 1]) };
}

// 시안에서 특징을 다 찾고 장면 둘을 적은 장면표
export const PLAN = '| 물건 | 알아볼 특징 | 시안에서 찾은 것 |\n|---|---|---|\n| 책상 | 다리 4개 | 있음: 아래쪽 |\n| 공 | 구를 때 도는 점 | 있음: 가운데 |\n| 상자 | 닫힌 뚜껑 | 있음: 오른쪽 |\n'
  + '\n| 장면 | 초 | 보이는 것 | 움직임 | 카메라 |\n|---|---|---|---|---|\n| 01-a | 1 | 책상과 공 | 구름 | 카메라 움직이지 않음 |\n| 02-b | 0.5 | 상자 | 멈춤 | 카메라 움직이지 않음 |\n';

// 장면마다 시안을 3번 본 기록
export function seedRounds(dir, shots) {
  fs.mkdirSync(path.join(dir, 'out', 'still'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out', 'still', 'rounds.json'), JSON.stringify(Object.fromEntries(shots.map((n) => [n, ['a', 'b', 'c']]))));
}

// 시안 검토까지 마친 영상 폴더. shots: { '01-a': '파이썬' }
export function makeProject(dir, shots, video = {}) {
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
  fs.cpSync(path.join(HERE, 'kit'), path.join(dir, 'kit'), { recursive: true, filter: (f) => !/__pycache__/.test(f) });
  for (const [name, text] of Object.entries(shots)) fs.writeFileSync(path.join(dir, 'shots', name + '.py'), text);
  fs.writeFileSync(path.join(dir, 'video.json'), JSON.stringify({ size: [192, 108], fps: 8, samples: 2, color: 'Standard', ...video }));
  fs.writeFileSync(path.join(dir, 'plan.md'), PLAN);
  if (Object.keys(shots).length) seedRounds(dir, Object.keys(shots));
  return dir;
}

// 카메라와 빛까지 갖춘 장면 파일. body 는 build 안, move 는 pose 안
export const scene = (body, move = 'pass', head = 'SECONDS = 1') => `
import parts as P
import people
import pour
${head}
HERO, SOLID, S = [], [], {}
def build():
    m = P.mat("a", "#cc8866")
${body.trim().split('\n').map((l) => '    ' + l).join('\n')}
    S["cam"] = P.Camera(50)
    P.studio((0, 0, 0.4), 1.0)
def pose(t):
${move.trim().split('\n').map((l) => '    ' + l).join('\n')}
    S["cam"].orbit((0, 0, 0.4), 1.0, 0, 15)
`;

// 그림의 화소(회색). ffmpeg 로 풀어 견줌
export async function pixels(file) {
  const r = await run(findProgram('ffmpeg'), ['-v', 'error', '-nostdin', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { raw: true });
  if (r.code !== 0 || !r.out.length) throw new Error('읽을 수 없는 그림: ' + file + ' ' + r.err);
  return r.out;
}

function crc(bytes) {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([size, body, sum]);
}
// 진짜 PNG 한 장(8비트 RGB). 밝기 back 인 바탕에 왼쪽에서 x 만큼 떨어진 네모 하나. note 는 tEXt 조각에 넣음
export function png(w, h, x = 0, note = '', back = 0xc0) {
  const [line, wide] = [w * 3 + 1, w >> 3];
  const raw = Buffer.alloc(line * h, back);
  const left = Math.min(x, w - wide) * 3 + 1;
  for (let y = 0; y < h; y += 1) {
    raw[y * line] = 0;
    if (y > h * 0.4 && y < h * 0.7) raw.fill(back >> 1, y * line + left, y * line + left + wide * 3);
  }
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('tEXt', Buffer.from('shot\0' + note)),
    chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// 진짜 블렌더처럼 일감의 크기에 맞는 PNG 를 씀. 장면 글은 PNG 의 tEXt 조각에 넣어 새로 그린 장인지 볼 수 있게 함
const FAKE_BLENDER = `
import fs from 'node:fs';
import path from 'node:path';
import { png } from ${JSON.stringify(import.meta.url)};
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('Blender ' + (process.env.FAKE_VERSION || '5.3.1')); process.exit(0); }
const job = JSON.parse(fs.readFileSync(args[args.length - 1], 'utf8'));
const text = fs.readFileSync(job.shot, 'utf8');
if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ do: job.do, shot: path.basename(job.shot), frames: job.frames, scale: job.scale, samples: job.samples, threads: args[args.indexOf('-t') + 1], inOrder: args.includes('--debug-depsgraph-no-threads') }) + '\\n');
if (/BROKEN/.test(text)) { console.error('  File "' + job.shot + '", line 7, in pose\\nNameError: name x is not defined'); process.exit(1); }
console.log('CBV TOTAL ' + Math.round(Number(text.match(/SECONDS = ([\\d.]+)/)[1]) * job.fps));
if (process.env.FAKE_CRASH) {
  // Windows 에는 신호가 없어 그 운영체제의 끝 코드로 죽음
  if (process.platform === 'win32') process.exit({ SIGILL: 0xC000001D, SIGSEGV: 0xC0000005 }[process.env.FAKE_CRASH] | 0);
  process.kill(process.pid, process.env.FAKE_CRASH);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
}
if (job.do === 'check') console.log('CBV CAMERA ' + (text.match(/CAMERA (\\{.*\\})/) || [, '{"turn":0,"shift":0,"zoom":1}'])[1]);
if (job.do === 'check') console.log('CBV PAIRS ' + (text.match(/PAIRS (\\{.*\\})/) || [, '{"solid":[],"near":[],"stuck":{},"open":[]}'])[1]);
if (job.do === 'check' && /FAULT/.test(text)) console.log('CBV CHECK ' + JSON.stringify({ kind: '튐', what: 'box', value: 20, unit: '%', at: 0.5 }));
const [w, h] = job.size.map((x) => Math.round((job.zoom ? x / job.zoom[2] : x + 2 * job.pad) * job.scale / 100));
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(ms || 0));
if (job.do !== 'count') pause(process.env.FAKE_PREP);
let [stopped, worst] = [false, 0];
for (const [i, f] of (job.do === 'draw' ? job.frames : []).entries()) {
  // run.py 의 draw 와 같은 식
  if (job.limit && i && Date.now() / 1000 - job.start + worst * 1.3 > job.limit) { stopped = true; break; }
  if (i && process.env.FAKE_DIE) process.kill(process.pid, 'SIGKILL');
  const t0 = Date.now();
  pause(process.env.FAKE_MS);
  const bytes = png(w, h, 10 + 2 * f + Number(process.env.FAKE_SHIFT || 0), text);
  fs.writeFileSync(path.join(job.out, String(f).padStart(5, '0') + '.png'), process.env.FAKE_HALF ? bytes.subarray(0, bytes.length >> 1) : bytes);
  worst = Math.max(worst, (Date.now() - t0) / 1000);
  console.log('CBV FRAME ' + f + ' 0.5');
}
console.log(stopped ? 'CBV STOP' : 'CBV DONE');
`;
const FAKE_FFMPEG = `
import fs from 'node:fs';
const args = process.argv.slice(2);
if (args.includes('-version')) { console.log('ffmpeg version 0-fake'); process.exit(0); }
if (args.includes('-encoders')) { console.log(process.env.FAKE_NO_X264 ? ' V..... mpeg4' : ' V..... libx264 H.264'); process.exit(0); }
const out = args[args.length - 1];
if (out !== '-') fs.writeFileSync(out, 'fake');
`;

// 가짜 블렌더와 ffmpeg 를 가리키는 환경 변수
export function fakePrograms(dir) {
  const at = { CODEBASE_VIDEO_BLENDER: path.join(dir, 'fake-blender.mjs'), CODEBASE_VIDEO_FFMPEG: path.join(dir, 'fake-ffmpeg.mjs'), FAKE_LOG: path.join(dir, 'log.jsonl') };
  fs.writeFileSync(at.CODEBASE_VIDEO_BLENDER, FAKE_BLENDER);
  fs.writeFileSync(at.CODEBASE_VIDEO_FFMPEG, FAKE_FFMPEG);
  return at;
}
// 가짜 블렌더와 진짜 ffmpeg. guard 를 주면 진짜를 감싼 껍데기를 씀. guard 는 args 를 보고 끝낼 수 있는 코드
export function realFfmpeg(dir, guard = '') {
  const env = { ...fakePrograms(dir), CODEBASE_VIDEO_FFMPEG: findProgram('ffmpeg') };
  if (!guard) return env;
  const shell = path.join(dir, 'shell-ffmpeg.mjs');
  fs.writeFileSync(shell, `import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
const args = process.argv.slice(2);
${guard}
process.exit(spawnSync(${JSON.stringify(env.CODEBASE_VIDEO_FFMPEG)}, args, { stdio: 'inherit' }).status ?? 1);
`);
  return { ...env, CODEBASE_VIDEO_FFMPEG: shell };
}
export function readLog(env) {
  if (!fs.existsSync(env.FAKE_LOG)) return [];
  const rows = fs.readFileSync(env.FAKE_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  fs.rmSync(env.FAKE_LOG);
  return rows;
}
