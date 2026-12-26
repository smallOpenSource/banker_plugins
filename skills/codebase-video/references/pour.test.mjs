// 쏟아짐 부품 시험. 블렌더 안에서 돎. 실행: node --test references/pour.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { blender, openProject } from './project.mjs';
import { makeProject, needs, scene, tempDir } from './test-kit.test.mjs';

const real = needs('blender');

const CUP = 'cup = P.lathe([(0, 0), (0.12, 0), (0.15, 0.3), (0.135, 0.3), (0.11, 0.015), (0, 0.015)], m, r=0.004, name="cup")\nHERO.append(cup)\n'
  + 'floor = P.box((3, 3, 0.1), m, loc=(0, 0, -0.05), name="floor")\nbean = P.ball((0.03, 0.02, 0.02), m, name="bean")\n';
const pourInto = (x, more = '') => CUP + `S["p"] = pour.Pour(bean, 12, (${x}, 0, 0.6), [cup, floor], cup, over=0.5, seconds=SECONDS${more})\n`;

// 알갱이가 나타나는 장에 멀리서 끌려오면 번짐 줄무늬가 됨. 한 장 동안 떨어지는 거리보다 멀면 오류
const NO_STREAK = `
S["p"].show(t)
for i, o in enumerate(S["p"].items):
    was = S.get(i)
    if was and was[0] and not o.hide_render and (o.matrix_basis.translation - was[1]).length > S["p"].speed / 24 + 9.81 / 576 + 0.03:
        raise ValueError("줄무늬 " + o.name)
    S[i] = (o.hide_render, o.matrix_basis.translation.copy())`;

test('쏟아짐: 다시 계산해도 같고, 저장한 것을 쓰고, 인자를 바꾸면 새로 계산하고, 밖으로 나간 수를 냄', real, async (t) => {
  const p = openProject(makeProject(tempDir(t), {
    '01-in': scene(pourInto(0), NO_STREAK, 'SECONDS = 2'),
    '02-seed': scene(pourInto(0, ', seed=2'), 'S["p"].show(t)', 'SECONDS = 2'),
    '03-miss': scene(pourInto(0.6), 'S["p"].show(t)', 'SECONDS = 2'),
  }, { fps: 24 }));
  const cache = path.join(p.out, 'cache');
  const saved = () => fs.readdirSync(cache).filter((n) => n.startsWith('pour-'));
  const kinds = async (i) => (await blender(p, p.shots[i], { do: 'check' })).faults;
  assert.deepEqual(await kinds(0), []);
  const [name] = saved();
  const text = fs.readFileSync(path.join(cache, name), 'utf8');
  const made = fs.statSync(path.join(cache, name)).mtimeMs;
  await kinds(0);
  assert.deepEqual([saved().length, fs.statSync(path.join(cache, name)).mtimeMs], [1, made]);
  fs.rmSync(path.join(cache, name));
  await kinds(0);
  assert.equal(fs.readFileSync(path.join(cache, name), 'utf8'), text);
  await kinds(1);
  assert.equal(saved().length, 2);
  const miss = await kinds(2);
  assert.deepEqual([miss.length, miss[0].kind, miss[0].value], [1, '밖으로 나감', 12]);
});

const FLOOR = 'floor = P.box((3, 3, 0.1), m, loc=(0, 0, -0.05), name="floor")\nHERO.append(P.box((0.1, 0.1, 0.1), m, loc=(0.6, 0, 0.3), name="hero"))\n';
const SHOW = 'S["p"].show(t)';
// 장면마다 check 를 부름. 장면 안의 raise 가 그대로 시험의 실패 글이 됨
async function faultsOf(t, name, text) {
  const p = openProject(makeProject(tempDir(t), { [name]: text }, { fps: 24 }));
  return (await blender(p, p.shots[0], { do: 'check' })).faults;
}

test('쏟아짐: after 가 음수면 처음부터 쌓여 있음', real, async (t) => {
  const body = CUP + 'S["p"] = pour.Pour(bean, 60, (0, 0, 0.45), [cup, floor], cup, over=1.0, after=-2.5, seconds=SECONDS)';
  // 컵 안쪽 벽의 반지름은 바닥에서 0.11, 입구에서 0.135
  const seen = `${SHOW}
out = [tuple(round(x, 3) for x in o.location) for o in S["p"].items if o.hide_render or not 0 < o.location.z < 0.3 or math.hypot(o.location.x, o.location.y) > 0.135]
if t == 0 and out:
    raise ValueError(f"컵 밖에 {len(out)}개 {out[:3]}")`;
  assert.deepEqual(await faultsOf(t, '01-full', scene(body, seen, 'SECONDS = 1\nimport math')), []);
});

test('쏟아짐: 놓이기 전에는 일정한 빠르기', real, async (t) => {
  // 놓이는 장에는 이미 중력이 걸려 그 앞까지만 봄. 저장 값은 1e-5 m 로 반올림되므로 한 장에 2 mm 넘게 내려가게 함
  const body = CUP + `S["p"] = p = pour.Pour(bean, 60, (0, 0, 0.6), [cup, floor], cup, over=0.5, after=0.5, seconds=SECONDS, allow=60)
import statistics
for i, wait in enumerate(p.leave):
    z = [p.way[f][i][2] for f in range(p.pre + round(wait * p.fps))]
    fall = [a - b for a, b in zip(z, z[1:])]
    mid = statistics.median(fall)
    if mid < 0.002 or max(abs(x - mid) for x in fall) > 0.02 * mid:
        raise ValueError(f"빠르기가 고르지 않음 {i}: {min(fall):.5f} {mid:.5f} {max(fall):.5f}")`;
  assert.deepEqual(await faultsOf(t, '01-even', scene(body, SHOW, 'SECONDS = 2')), []);
});

test('쏟아짐: loc 과 rot 이 있는 알갱이도 바닥을 뚫지 않음', real, async (t) => {
  // 부모에 묶이고 옮겨지고 세워지고 커진 동전. 계산은 그 크기로 하고, 화면의 복사본은 계산한 자리에 있어야 함
  const body = FLOOR + `held = P.empty(loc=(0.4, 0.2, 0.5), rot=(0.3, 0, 0))
coin = P.cyl(0.03, 0.006, m, r=0.001, loc=(0, 0, 1), rot=(math.radians(90), 0, 0), parent=held, name="coin")
coin.scale = (1.5, 1.5, 1.5)
S["p"] = pour.Pour(coin, 6, (0, 0, 0.3), [floor], floor, over=0.4, spread=0.3, seconds=SECONDS)`;
  const seen = `${SHOW}
if t > SECONDS - 1.5 / 24:
    bpy.context.view_layer.update()
    low = [min((o.matrix_world @ v.co).z for v in o.data.vertices) for o in S["p"].items]
    wide = max(max(o.dimensions) for o in S["p"].items)
    if min(low) < -0.001 or max(low) > 0.003 or abs(wide - 0.09) > 0.001:
        raise ValueError(f"바닥에서의 높이 {low}, 크기 {wide}")`;
  assert.deepEqual(await faultsOf(t, '01-coin', scene(body, seen, 'SECONDS = 2.5\nimport bpy\nimport math')), []);
});

test('쏟아짐: 쏟는 중에 끝나도 밖으로 센 것이 없음', real, async (t) => {
  const body = CUP + 'S["p"] = pour.Pour(bean, 60, (0, 0, 1.6), [cup, floor], cup, over=2, seconds=SECONDS)';
  assert.deepEqual(await faultsOf(t, '01-half', scene(body, SHOW)), []);
  // 입구 밖에서 쏟으면 나온 것만 셈. 아직 기다리는 것은 세지 않음
  const miss = CUP + `S["p"] = p = pour.Pour(bean, 20, (0.6, 0, 0.6), [cup, floor], cup, over=2, seconds=SECONDS, allow=20)
out = sum(wait <= SECONDS for wait in p.leave)
if not 0 < out < 20 or p.lost != out:
    raise ValueError(f"나온 것 {out}, 밖으로 센 것 {p.lost}")`;
  assert.deepEqual(await faultsOf(t, '02-wait', scene(miss, SHOW)), []);
});

test('쏟아짐: 그릇의 모퉁이 밖과 좁은 밑동 옆은 밖, 안과 입구 위는 안', real, async (t) => {
  // 마지막 자리를 손으로 놓고 셈. 컵의 반지름은 바닥에서 0.12, 입구에서 0.15
  const body = CUP + `S["p"] = p = pour.Pour(bean, 1, (0, 0, 0.6), [cup, floor], cup, over=0.2, seconds=SECONDS)
for spot, want in (((0, 0, 0.1), 0), ((0.09, 0.09, 0.28), 0), ((0.05, 0, 0.9), 0), ((0.13, 0.13, 0.1), 1), ((0.14, 0, 0.02), 1), ((0.3, 0, 0.9), 1), ((0, 0, -1), 1)):
    p.way[-1][0][:3] = spot
    if p.count_lost() != want:
        raise ValueError(f"{spot} 를 {p.count_lost()} 로 셈")
p.way[-1][0][:3] = (0, 0, 0.1)
# 두께가 없는 판과 굽은 배경도 그릇으로 셈
for tray, want in ((P.mesh([(-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0)], [(0, 1, 2, 3)], m, name="tray"), 0), (P.backdrop(m), 0), (P.box((0.05, 0.05, 0.05), m, name="far"), 1)):
    tray.hide_render, p.into, p.way[-1][0][:3] = True, tray, (0.5, 0.5, 0.02)
    if p.count_lost() != want:
        raise ValueError(f"{tray.name} 에서 {p.count_lost()} 로 셈")
S["p"].allow = 1`;
  assert.deepEqual(await faultsOf(t, '01-edge', scene(body, SHOW)), []);
});

test('쏟아짐: seconds 를 빼거나 넘으면 장면 오류', real, async (t) => {
  const make = (more) => scene(CUP + `S["p"] = pour.Pour(bean, 3, (0, 0, 0.6), [cup, floor], cup, over=0.2${more})`, SHOW, 'SECONDS = 1');
  const fails = async (name, more, why) => assert.rejects(faultsOf(t, name, make(more)), (e) => e.code === 1 && why.test(e.message));
  await fails('01-none', '', /missing 1 required .*'seconds'/);
  await fails('02-short', ', seconds=0.5', /ValueError: .*seconds/);
  // 한 장 안의 넘침(반올림한 장 수)은 됨
  assert.deepEqual(await faultsOf(t, '03-edge', make(', seconds=SECONDS - 1 / 24')), []);
});
