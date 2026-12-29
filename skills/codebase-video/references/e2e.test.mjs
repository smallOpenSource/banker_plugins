// 진짜 블렌더와 ffmpeg 로 처음부터 끝까지. 실행: node --test references/e2e.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { HERE, cbv, makeProject, needs, pixels, scene, tempDir } from './test-kit.test.mjs';

const real = needs('blender', 'ffmpeg');
const BOX = 'P.backdrop(P.mat("w", "#e8dccb"))\nS["b"] = P.box((0.3, 0.3, 0.3), m, loc=(0, 0, 0.15), name="b")\nHERO.append(S["b"])';
const MOVE = 'S["b"].location.x = P.mix(-0.3, 0.3, P.ease(t, 0, 1))';

test('doctor --smoke: 부품 모두와 검사를 부른 작은 장면을 그림', real, () => {
  assert.deepEqual([cbv(['doctor', '--smoke']).last.smoke], [true]);
});

test('공백과 한글이 든 폴더에서 처음부터 끝까지 되고, 구운 뒤 바꾼 영상은 컷을 판정하지 않음', real, (t) => {
  const dir = path.join(tempDir(t), '내 첫 영상');
  assert.equal(cbv(['init', '--dir', dir]).code, 0);
  makeProject(dir, { '02-box': scene(BOX, MOVE, 'SECONDS = 0.5') }, { size: [128, 72], fps: 6 });
  for (const args of [['still', '--count', '2'], ['still', '--count', '1'], ['still', '--count', '1', '--zoom', '0.5,0.5,2'], ['check'], ['time'], ['render']]) {
    const r = cbv([args[0], '--dir', dir, ...args.slice(1)]);
    assert.equal(r.code, 0, args[0] + r.err);
  }
  const out = path.join(dir, '완성.mp4');
  const r = cbv(['bake', '--dir', dir, '--out', out]);
  assert.deepEqual([r.code, r.last.frames, r.last.faults, r.last.judgedCuts], [0, 27, [], true], r.err);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, '완성.mp4.json'), 'utf8')).cuts, [24]);
  assert.deepEqual(['완성.png', '완성-sheet.png'].map((n) => fs.existsSync(path.join(dir, n))), [true, true]);
  fs.appendFileSync(out, 'x');
  assert.equal(cbv(['verify', out]).last.judgedCuts ?? false, false);
});

test('스킬 폴더를 옮기고 부품을 바꿔도 예전 영상 폴더가 같은 그림으로 렌더되고 검사도 됨', real, async (t) => {
  const root = tempDir(t);
  const dir = makeProject(path.join(root, 'v'), { '01-b': scene(BOX, MOVE) });
  const moved = path.join(root, '옮긴 스킬');
  fs.cpSync(HERE, moved, { recursive: true, filter: (f) => !/__pycache__/.test(f) });
  fs.writeFileSync(path.join(moved, 'kit', 'parts.py'), 'raise RuntimeError("새 판")\n');
  const frame = path.join(dir, 'out', 'frames', '01-b', '00003.png');
  const draw = (tool, more = []) => cbv(['render', '--dir', dir, '--shot', '1', '--frames', '3', ...more], { tool });
  draw(path.join(HERE, 'cbv.mjs'));
  const before = await pixels(frame);
  fs.rmSync(frame);
  assert.equal(draw(path.join(moved, 'cbv.mjs')).last.left, 7);
  assert.ok(before.equals(await pixels(frame)));
  assert.equal(cbv(['check', '--dir', dir], { tool: path.join(moved, 'cbv.mjs') }).code, 0);
});

test('render: --limit 1 을 되풀이하면 부를 때마다 장이 늘고 끝남', real, (t) => {
  const dir = makeProject(path.join(tempDir(t), 'v'), { '01-b': scene(BOX, MOVE, 'SECONDS = 1') }, { size: [128, 72], fps: 4 });
  let left = 4;
  while (left) {
    const r = cbv(['render', '--dir', dir, '--limit', '1']);
    assert.deepEqual([r.code, r.last.left < left], [r.last.left ? 4 : 0, true], r.err);
    left = r.last.left;
  }
});

// 장면이 자기를 그리는 블렌더의 프로세스 번호와 스레드 수를 적음. 세 운영체제에서 같은 방법으로 봄
const TELL = `import os, bpy
with open(os.path.join(os.path.dirname(__file__), "..", "blender.txt"), "w") as f:
    f.write(f"{os.getpid()} {bpy.context.scene.render.threads}")
`;
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('강제로 끊어도 깨진 장이 없고 블렌더가 남지 않으며, 낮은 우선순위와 정한 스레드로 돎', real, async (t) => {
  const dir = makeProject(path.join(tempDir(t), 'v'), { '01-b': scene(TELL + BOX, MOVE, 'SECONDS = 4') }, { size: [320, 180], samples: 16 });
  const tool = spawn(process.execPath, [path.join(HERE, 'cbv.mjs'), 'render', '--dir', dir, '--threads', '2'], { stdio: 'ignore' });
  t.after(() => tool.kill('SIGKILL'));
  const frames = path.join(dir, 'out', 'frames', '01-b');
  const count = () => (fs.existsSync(frames) ? fs.readdirSync(frames).filter((n) => /^\d{5}\.png$/.test(n)) : []);
  for (let i = 0; i < 300 && count().length < 3; i += 1) await wait(100);
  const [pid, threads] = fs.readFileSync(path.join(dir, 'blender.txt'), 'utf8').split(' ').map(Number);
  assert.deepEqual([threads, alive(pid)], [2, true]);
  assert.ok(os.getPriority(pid) >= os.constants.priority.PRIORITY_BELOW_NORMAL, '우선순위');
  const gone = new Promise((r) => { tool.on('close', r); });
  tool.kill('SIGKILL');
  await gone;
  const left = count();
  for (let i = 0; i < 100 && alive(pid); i += 1) await wait(100);
  assert.equal(alive(pid), false, '블렌더가 남음');
  assert.deepEqual([count(), left.length < 32], [left, true], '끊긴 뒤에 장이 늘지 않음');
  for (const n of count()) assert.equal((await pixels(path.join(frames, n))).length, 336 * 196);
});
