// codebase-video 를 진짜 블렌더와 ffmpeg 로 처음부터 끝까지 돌림(모델과 네트워크 없음). Node 16.7 에서도 돎(node:test 를 쓰지 않음)
// 쓰기: node cbv-table.mjs <codebase-video 폴더> <빈 작업 폴더> <out.tap> [이름표]
//   CODEBASE_VIDEO_BLENDER, CODEBASE_VIDEO_FFMPEG 가 있어야 함. 없으면 첫 단계에서 실패
//   이름표는 시험 이름 앞에 붙음
// flow.mjs 는 film() 만 부름: 작은 영상 한 편을 만들고 verify 까지
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const LIMIT_MS = 900000;
const SIZE = { size: [320, 180], samples: 8, fps: 24 };
const TABLE = 'table = P.box((1.2, 0.8, 0.3), m, loc=(0, 0, 0.15), name="table")\n    S["ball"] = P.ball((0.12, 0.12, 0.12), n, name="ball")\n    HERO.append(S["ball"])\n    SOLID.append((S["ball"], table, 0.004))';
// 상판 위를 구르는 공. z 는 공의 높이(닿으면 0.42), far 는 옆으로 가는 거리
const shot = ({ z = 0.42, far = 0.3, color = '#c96f4a', more = '' } = {}) => `import os
import bpy
import parts as P
SECONDS = 1
BLUR = 0.35
HERO, SOLID, S = [], [], {}
def build():
    m, n = P.mat("m", "#e8dccb"), P.mat("n", "${color}")
    P.backdrop(P.mat("w", "#dfe6e2"))
    ${TABLE}
    S["cam"] = P.Camera(50)
    P.studio((0, 0, 0.4), 0.9)
    ${more || 'pass'}
def pose(t):
    S["ball"].location = (P.mix(-${far}, ${far}, P.ease(t, 0, 1)), 0, ${z})
    S["cam"].orbit((0, 0, 0.35), 0.8, 0, 14)
`;
// 자기를 그리는 블렌더의 프로세스 번호와 스레드 수를 적음
const TELL = 'open(os.path.join(os.path.dirname(__file__), "..", "blender.txt"), "w").write(f"{os.getpid()} {bpy.context.scene.render.threads}")';
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

/** 단계를 적는 상자와, 도구를 부르는 함수. 마지막 줄이 JSON 이 아니면 그 단계는 실패. */
export function runner(skill, work) {
  const tool = path.join(skill, 'references', 'cbv.mjs'), steps = [];
  const env = { ...process.env, TMPDIR: work, TEMP: work, TMP: work };
  const ok = (name, pass, detail = '') => { steps.push({ name, pass: Boolean(pass), detail: String(detail).slice(-900) }); return pass; };
  const cbv = (args, more = {}) => {
    const t0 = Date.now(), r = spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', timeout: LIMIT_MS, env: { ...env, ...more }, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    let last = {};
    try { last = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* 아래의 code 가 -1 이 됨 */ }
    const text = `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`;
    return { code: last.tool === 'cbv' ? r.status : -1, last, text: text.replace(/^장 \d+ .*\n/gm, ''), secs: (Date.now() - t0) / 1000 };
  };
  /** 명령 하나. want 는 끝 코드, has 는 나와야 할 글. */
  const step = (name, args, { want = 0, has = null, env: more } = {}) => {
    const r = cbv(args, more);
    ok(`${name}: 끝 코드 ${want}`, r.code === want && (!has || has.test(r.text)), `끝 코드 ${r.code}, ${r.secs.toFixed(1)}초 ${r.text}`);
    return r;
  };
  return { steps, ok, cbv, step, tool, env };
}
/** 영상 폴더. 장면마다 1초 24장 */
function project({ step }, dir, name) {
  step(`${name}init`, ['init', '--dir', dir]);
  fs.writeFileSync(path.join(dir, 'plan.md'), '| 물건 | 알아볼 특징 | 시안에서 찾은 것 |\n|---|---|---|\n| 상자 | 가 | 있음: 가운데 |\n| 상자 | 나 | 있음: 가운데 |\n| 상자 | 다 | 있음: 가운데 |\n\n| 장면 | 초 | 보이는 것 | 움직임 | 카메라 |\n|---|---|---|---|---|\n| 1 | 1 | 상자 | 구름 | 돎 |\n| 2 | 1 | 상자 | 구름 | 돎 |\n'); // time 은 특징을 찾았다고 적어야 돎
  fs.unlinkSync(path.join(dir, 'shots', '01-main.py'));
  fs.writeFileSync(path.join(dir, 'video.json'), JSON.stringify({ ...SIZE, color: 'Standard' }));
  put(dir, '01-a', shot());
  put(dir, '02-b', shot({ color: '#4a7fc9' }));
}
const put = (dir, name, text) => fs.writeFileSync(path.join(dir, 'shots', name + '.py'), text);
const framesOf = (dir, name) => path.join(dir, 'out', 'frames', name);
/** 그린 장의 시각. { '00000.png': ms } */
function drawn(dir, name) {
  const at = framesOf(dir, name);
  if (!fs.existsSync(at)) return {};
  return Object.fromEntries(fs.readdirSync(at).filter((n) => /^\d{5}\.png$/.test(n)).map((n) => [n, fs.statSync(path.join(at, n)).mtimeMs]));
}
const changed = (a, b) => Object.keys(b).filter((n) => a[n] !== b[n]).map((n) => parseInt(n, 10));
/** 정상 종료 뒤에 남으면 안 되는 것 */
function traces(dir) {
  const jobs = path.join(dir, 'out', 'jobs');
  return [...fs.readdirSync(path.join(dir, 'out')).filter((n) => /drawing\.lock|\.taken$/.test(n)), ...(fs.existsSync(jobs) ? fs.readdirSync(jobs) : [])];
}

/** 작은 영상 한 편(320x180, 장면 2개, 48장): init 부터 verify 까지. 단계 목록을 돌려줌 */
export function film(skill, work) {
  const r = runner(skill, work), dir = path.join(work, '작은 영상'), out = path.join(dir, '영상.mp4');
  r.step('codebase-video doctor --smoke', ['doctor', '--smoke']);
  project(r, dir, 'codebase-video ');
  for (const [name, ...more] of [['still'], ['still', '--at', '0.2,0.5'], ['still', '--count', '2', '--zoom', '0.5,0.5,3'], ['check'], ['time']]) r.step(`codebase-video ${[name, ...more].join(' ')}`, [name, '--dir', dir, ...more]); // time 은 장면마다 다른 시안을 세 번 봐야 돎
  r.step('codebase-video render', ['render', '--dir', dir, '--limit', '0']);
  const baked = r.step('codebase-video bake', ['bake', '--dir', dir, '--out', out]);
  const seen = r.step('codebase-video verify', ['verify', out]);
  r.steps[r.steps.length - 1].pass = seen.code === 0 && baked.last.frames === 48 && seen.last.judgedCuts === true && seen.last.faults.length === 0;
  return r.steps;
}

// ---------- 전체 ----------

function doctorSteps(r, work) {
  const want = process.env.CBV_WANT; // 부른 쪽이 기대하는 블렌더 판
  const smoke = r.step('doctor --smoke', ['doctor', '--smoke']);
  r.ok('doctor 가 돌려 본 판이라고 말함', smoke.last.testedVersion === true && (!want || smoke.last.blenderVersion === want), JSON.stringify(smoke.last));
  const fake = (name, code) => { const f = path.join(work, name); fs.writeFileSync(f, code); return f; };
  const none = path.join(work, '없음');
  const old = fake('old-blender.mjs', "console.log('Blender 4.4.3');");
  const next = fake('next-blender.mjs', "console.log('Blender 6.0.0');");
  const bare = fake('bare-ffmpeg.mjs', "console.log(process.argv.includes('-version') ? 'ffmpeg version 9.1' : ' V..... mpeg4');");
  for (const [name, more, has] of [['블렌더가 없음', { CODEBASE_VIDEO_BLENDER: none }, /CODEBASE_VIDEO_BLENDER/], ['ffmpeg 가 없음', { CODEBASE_VIDEO_FFMPEG: none }, /CODEBASE_VIDEO_FFMPEG/],
    ['블렌더 4.4', { CODEBASE_VIDEO_BLENDER: old }, /4\.4\.3.*install\.md/], ['블렌더 6.0', { CODEBASE_VIDEO_BLENDER: next }, /6\.0\.0.*install\.md/], ['libx264 없는 ffmpeg', { CODEBASE_VIDEO_FFMPEG: bare }, /libx264.*install\.md/]]) {
    r.step(`doctor ${name}`, ['doctor'], { want: 3, has, env: more });
  }
  r.step('doctor BANKER_BLENDER 로', ['doctor'], { env: { CODEBASE_VIDEO_BLENDER: '', BANKER_BLENDER: process.env.CODEBASE_VIDEO_BLENDER } });
}

function lookSteps(r, dir) {
  r.step('init 을 다시', ['init', '--dir', dir], { want: 2 });
  const still = r.step('still 6장', ['still', '--dir', dir]);
  r.ok('모음 그림이 있음', (still.last.sheets || []).length === 2 && still.last.sheets.every((s) => s.at.length === 6 && fs.statSync(s.file).size > 5000), still.text);
  r.step('still --at', ['still', '--dir', dir, '--shot', '1', '--at', '0.2,0.4,0.6']);
  r.step('still --zoom', ['still', '--dir', dir, '--shot', '1', '--count', '2', '--zoom', '0.5,0.5,3']);
  const flaws = { 파고듦: { z: 0.36 }, '화면 밖': { far: 3 }, '겹친 면': { more: 'P.box((0.3, 0.3, 0.3), n, loc=(0.2, 0, 0.15), name="drawer")' } };
  for (const [name, how] of Object.entries(flaws)) {
    put(dir, '01-a', shot(how));
    r.step(`check 흠 ${name}`, ['check', '--dir', dir, '--shot', '1'], { want: 1, has: new RegExp(name) });
  }
  put(dir, '01-a', shot());
  r.step('check 고친 뒤', ['check', '--dir', dir]);
}

function renderSteps(r, dir) {
  r.step('시안을 한 번만 본 장면이 있으면 time 은 1', ['time', '--dir', dir], { want: 1, has: /02-b 1\/3회/ });
  r.step('둘째 장면 still --at', ['still', '--dir', dir, '--shot', '2', '--at', '0.2,0.5']);
  r.step('둘째 장면 still --zoom', ['still', '--dir', dir, '--shot', '2', '--count', '2', '--zoom', '0.5,0.5,3']);
  const time = r.step('time', ['time', '--dir', dir]);
  const t0 = Date.now(), first = r.step('render 상한에 멈춤', ['render', '--dir', dir, '--limit', '0.5'], { want: 4 });
  const before = drawn(dir, '01-a'), rest = r.step('render 이어 그림', ['render', '--dir', dir]);
  r.ok('이어 그릴 때 그린 장은 그대로', first.last.left > 0 && rest.last.left === 0 && Object.keys(before).every((n) => drawn(dir, '01-a')[n] === before[n]), JSON.stringify(before));
  r.steps[r.steps.length - 1].name += ` (어림 ${time.last.seconds}초, 실제 ${Math.round((Date.now() - t0) / 1000)}초)`;
  let was = drawn(dir, '01-a');
  fs.unlinkSync(path.join(framesOf(dir, '01-a'), '00005.png'));
  r.step('render 빠진 장만', ['render', '--dir', dir]);
  r.ok('빠진 5번만 그림', String(changed(was, drawn(dir, '01-a'))) === '5', String(changed(was, drawn(dir, '01-a'))));
  was = drawn(dir, '01-a');
  const pixels = framePixels(dir, 7);
  r.step('render --frames', ['render', '--dir', dir, '--shot', '1', '--frames', '7-8']);
  r.ok('고른 7, 8번만 그림', String(changed(was, drawn(dir, '01-a'))) === '7,8', String(changed(was, drawn(dir, '01-a'))));
  r.ok('같은 장을 두 번 그려도 화소가 같음', pixels && pixels === framePixels(dir, 7), pixels);
  was = drawn(dir, '02-b');
  put(dir, '02-b', shot({ color: '#5fa463' }));
  r.step('고친 장면은 --fresh 없이 2', ['render', '--dir', dir], { want: 2, has: /02-b/ });
  r.step('render --fresh', ['render', '--dir', dir, '--shot', '2', '--fresh']);
  r.ok('--fresh 뒤 모든 장이 새것', changed(was, drawn(dir, '02-b')).length === 24, String(changed(was, drawn(dir, '02-b'))));
  r.ok('표지와 일감 파일이 남지 않음', !traces(dir).length, traces(dir).join());
}
function framePixels(dir, n) {
  const r = spawnSync(process.env.CODEBASE_VIDEO_FFMPEG, ['-v', 'error', '-i', path.join(framesOf(dir, '01-a'), String(n).padStart(5, '0') + '.png'), '-f', 'md5', '-'], { encoding: 'utf8' });
  return (r.stdout || '').trim();
}

/** 부품 셋을 모두 쓰는 장면(doctor 의 것에 번짐을 더함)에서 같은 장을 두 번 */
function kitSteps(r, skill, work) {
  const dir = path.join(work, 'kit');
  project(r, dir, '부품 ');
  fs.unlinkSync(path.join(dir, 'shots', '02-b.py'));
  put(dir, '01-a', fs.readFileSync(path.join(skill, 'references', 'blender', 'smoke.py'), 'utf8').replace(/^SECONDS = 1$/m, 'SECONDS = 1\nBLUR = 0.35'));
  r.step('부품 check', ['check', '--dir', dir]);
  const seen = [1, 2].map((n) => { r.step(`부품 render ${n}번째`, ['render', '--dir', dir, '--shot', '1', '--frames', '12'], { want: 4 }); return framePixels(dir, 12); });
  r.ok('사람과 쏟아짐과 번짐이 든 장도 두 번이 같음', seen[0] && seen[0] === seen[1], seen.join());
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}
/** node 만 강제로 끝냄: 5초 안에 블렌더 없음, 10초 동안 장이 늘지 않음, 다시 부르면 끝까지 */
async function killSteps(r, work) {
  const dir = path.join(work, 'kill'), note = path.join(dir, 'blender.txt');
  project(r, dir, '강제로 끊기 ');
  fs.unlinkSync(path.join(dir, 'shots', '02-b.py'));
  put(dir, '01-a', shot({ more: TELL }));
  fs.writeFileSync(path.join(dir, 'video.json'), JSON.stringify({ ...SIZE, samples: 16, color: 'Standard' }));
  const child = spawn(process.execPath, [r.tool, 'render', '--dir', dir, '--threads', '2.5'], { stdio: 'ignore', env: r.env });
  const count = () => Object.keys(drawn(dir, '01-a')).length;
  for (let i = 0; i < 1200 && count() < 2; i += 1) await wait(100);
  const [pid, threads] = fs.existsSync(note) ? fs.readFileSync(note, 'utf8').split(' ').map(Number) : [0, 0];
  r.ok('도는 블렌더: --threads 2.5 는 2, 낮은 우선순위', pid && alive(pid) && threads === 2 && os.getPriority(pid) >= os.constants.priority.PRIORITY_BELOW_NORMAL, `${pid} ${threads}`);
  const gone = new Promise((done) => { child.on('close', done); });
  child.kill('SIGKILL');
  await gone;
  const t0 = Date.now();
  while (pid && alive(pid) && Date.now() - t0 < 30000) await wait(50);
  r.ok(`5초 안에 블렌더가 없음 (${((Date.now() - t0) / 1000).toFixed(1)}초)`, pid && !alive(pid) && Date.now() - t0 < 5000, String(pid));
  const had = count();
  await wait(10000);
  r.ok('10초 동안 장이 늘지 않음', count() === had && had < 24, `${had} 다음 ${count()}`);
  r.step('다시 부르면 이어 그림', ['render', '--dir', dir]);
  r.ok('24장이 됨. 표지와 일감 파일이 새로 남지 않음', count() === 24 && !fs.existsSync(path.join(dir, 'out', 'drawing.lock')), String(count()));
}

function bakeSteps(r, dir) {
  const out = path.join(dir, '완성.mp4'), other = path.join(dir, '남의 것.mp4'), cut = path.join(dir, '잘림.mp4');
  const baked = r.step('bake', ['bake', '--dir', dir, '--out', out]);
  r.ok('48장, 컷 하나, 대표 그림과 모음 그림', baked.last.frames === 48 && fs.existsSync(path.join(dir, '완성.png')) && fs.existsSync(path.join(dir, '완성-sheet.png')), baked.text);
  r.step('verify', ['verify', out]);
  fs.writeFileSync(other, '남의 파일');
  r.step('bake 는 남의 파일을 덮지 않음', ['bake', '--dir', dir, '--out', other], { want: 2 });
  r.ok('남의 파일이 그대로', fs.readFileSync(other, 'utf8') === '남의 파일');
  fs.writeFileSync(cut, fs.readFileSync(out).subarray(0, fs.statSync(out).size >> 1));
  r.step('verify 잘린 영상', ['verify', cut], { want: 1 });
  const was = hash(out);
  r.step('다시 굽기', ['bake', '--dir', dir, '--out', out]);
  r.ok('굽다 만 임시 파일이 남지 않음', !fs.readdirSync(dir).some((n) => /\.part/.test(n)) && Boolean(was), fs.readdirSync(dir).join());
}

async function whole(skill, work) {
  const r = runner(skill, work), dir = path.join(work, '내 영상 커피');
  doctorSteps(r, work);
  project(r, dir, '공백과 한글이 든 폴더 ');
  lookSteps(r, dir);
  renderSteps(r, dir);
  bakeSteps(r, dir);
  kitSteps(r, skill, work);
  await killSteps(r, work);
  return r.steps;
}
const PARTS_MIN = 50; // 단계가 빠지면 실패

export async function table([skill, work, out, label = '']) {
  if (!out) { console.error('쓰기: node cbv-table.mjs <codebase-video 폴더> <빈 작업 폴더> <out.tap> [이름표]'); return 2; }
  const t0 = Date.now(), at = fs.realpathSync(work);
  let steps;
  try { steps = await whole(fs.realpathSync(skill), at); } catch (e) { steps = [{ name: '끝까지 돎', pass: false, detail: e.stack }]; }
  if (steps.length < PARTS_MIN) steps.push({ name: '단계 수', pass: false, detail: `${steps.length}, 하한 ${PARTS_MIN}` });
  const bad = steps.filter((s) => !s.pass), secs = Math.round((Date.now() - t0) / 1000);
  const line = (s, i) => `${s.pass ? 'ok' : 'not ok'} ${i + 1} - cbv ${label}: ${s.name}`.replace(/#/g, '\\#') + (s.pass ? '' : `\n  ---\n  ${s.detail.replace(/\n/g, '\n  ')}\n  ...`);
  fs.writeFileSync(out, `TAP version 13\n${steps.map(line).join('\n')}\n1..${steps.length}\n# tests ${steps.length}\n# pass ${steps.length - bad.length}\n# fail ${bad.length}\n# skipped 0\n# secs ${secs}\n`);
  console.log(`${label} 확인 ${steps.length}, 실패 ${bad.length}, ${secs}초${bad.map((s) => '\n  ' + s.name + ': ' + s.detail.slice(-300)).join('')}`);
  return bad.length ? 1 : 0;
}
