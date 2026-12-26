// blender/run.py 의 시험. 블렌더 대신 bpy 흉내로 진짜 run.py 를 돌려 상한 식과 부른 도구가 죽은 뒤를 봄. 실행: node --test references/run.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { HERE, python, tempDir } from './test-kit.test.mjs';

const { program, skip } = python();
const real = skip ? { skip } : {};
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

// 그림 대신 장면의 이름표(MARK)를 씀. 한 장에 COST 초. FAKE_CLOCK 이면 기다리지 않고 시계만 넘기고, 처음 시각은 1000초
const STUB = `
import atexit, json, os, runpy, sys, time
from unittest.mock import MagicMock
bpy = sys.modules["bpy"] = MagicMock()
folder, now = os.environ["FAKE_DIR"], [1000.0]
def mark(name):
    open(os.path.join(folder, name), "w").close()
def render(write_still):
    shot = sys.modules["__main__"].shot
    mark("그리는 중")
    if os.environ.get("FAKE_CLOCK"):
        now[0] += shot["COST"]
    else:
        time.sleep(shot["COST"])
    with open(bpy.context.scene.render.filepath, "w") as f:
        f.write(shot["MARK"])
bpy.ops.render.render = render
if os.environ.get("FAKE_CLOCK"):
    time.time = lambda: now[0]
atexit.register(mark, "끝남")
run = sys.argv[1]
del sys.argv[1]
shot = runpy.run_path(json.load(open(sys.argv[2], encoding="utf-8"))["shot"])
runpy.run_path(run, run_name="run")
`;

// 일감 하나. 돌려주는 args 로 파이썬을 부름
function jobFor(t, { cost, frames, ...more }) {
  const dir = tempDir(t);
  const [stub, shot, job, out] = ['stub.py', 'shot.py', 'job.json', 'out'].map((n) => path.join(dir, n));
  fs.mkdirSync(out);
  fs.writeFileSync(stub, STUB);
  fs.writeFileSync(shot, `SECONDS, COST, MARK = 1, ${cost}, "old"\ndef build(): pass\ndef pose(t): pass\n`);
  fs.writeFileSync(job, JSON.stringify({ do: 'draw', dir, shot, out, frames, size: [64, 64], fps: 8, samples: 1, color: 'Standard', scale: 100, limit: 0, pad: 8, zoom: null, start: 0, ...more }));
  return { dir, out, args: [stub, path.join(HERE, 'blender', 'run.py'), '--', job], env: { ...process.env, FAKE_DIR: dir, PYTHONIOENCODING: 'utf-8' } };
}

test('상한: 첫 장은 늘 그리고, 일감에 적힌 시각부터 재어 다음 장이 넘칠 것 같으면 멈춤. 0 은 상한 없음', real, (t) => {
  const draw = (limit, start) => {
    const { args, env } = jobFor(t, { cost: 10, frames: [0, 1, 2, 3], limit, start });
    const r = spawnSync(program, args, { env: { ...env, FAKE_CLOCK: '1' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return [r.stdout.match(/CBV FRAME/g).length, /CBV STOP/.test(r.stdout)];
  };
  assert.deepEqual(draw(25, 1000), [2, true], '둘째 장 뒤 20초, 다음 장까지 어림 33초');
  assert.deepEqual(draw(25, 990), [1, true], '부른 도구가 앞서 쓴 10초도 상한에 듦');
  assert.deepEqual(draw(25, 0), [1, true], '상한이 이미 지났어도 한 장은 그림');
  assert.deepEqual([draw(0, 0), draw(60, 1000)], [[4, false], [4, false]]);
});

test('부른 도구가 죽으면 그리던 장을 버림. 그 사이 새 실행이 그린 장을 옛 장으로 바꾸지 않음', real, async (t) => {
  const { dir, out, args, env } = jobFor(t, { cost: 2, frames: [0, 1] });
  const parent = spawn(process.execPath, ['-e', `require('child_process').spawn(process.argv[1], process.argv.slice(2), { stdio: ['ignore', 'pipe', 'pipe'] }); setInterval(() => {}, 1000);`, program, ...args], { env, stdio: 'ignore' });
  t.after(() => parent.kill('SIGKILL'));
  const until = async (name) => { for (let i = 0; i < 600 && !fs.existsSync(path.join(dir, name)); i += 1) await wait(50); assert.ok(fs.existsSync(path.join(dir, name)), name); };
  await until('그리는 중');
  const gone = new Promise((r) => { parent.on('close', r); });
  parent.kill('SIGKILL');
  await gone;
  fs.writeFileSync(path.join(out, '00000.png'), 'new');
  // Windows 는 부른 도구와 함께 끝나 끝남 표시가 없음. 그리던 장이 끝날 시간만 기다림
  if (process.platform === 'win32') await wait(5000); else await until('끝남');
  assert.deepEqual([fs.readdirSync(out), fs.readFileSync(path.join(out, '00000.png'), 'utf8')], [['00000.png'], 'new']);
});
