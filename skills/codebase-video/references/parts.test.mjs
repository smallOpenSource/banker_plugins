// 부품, 실행기, 수치 검사 시험. 블렌더 안에서 돎. 실행: node --test references/parts.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ToolError } from './common.mjs';
import { blender, frameName, openProject } from './project.mjs';
import { HERE, makeProject, needs, pixels, scene, tempDir } from './test-kit.test.mjs';

const real = needs('blender', 'ffmpeg');

const TABLE = 'table = P.box((1, 1, 0.4), m, loc=(0, 0, 0.2), name="table")\n';
const BALL = TABLE + 'S["b"] = P.ball((0.1, 0.1, 0.1), m, loc=(0, 0, 0.6), name="ball")\nHERO.append(S["b"])\n';
const MAN = 'S["p"] = people.Person("man")\nHERO.append(P.box((0.1, 0.1, 0.1), m, loc=(0.7, 0, 0.3), name="hero"))\n';
// 옆면 없이 앞뒤 두 겹인 종이
const PAPER = 'card = P.mesh([(x, y, z) for z in (0, -0.002) for x, y in ((0, 0), (0.3, 0), (0.3, 0.2), (0, 0.2))], [(0, 1, 2, 3), (7, 6, 5, 4)], m, loc=(0, 0, 0.8), name="card")\n';
const SCENES = {
  '01-planes': scene(TABLE + 'HERO.append(table)\nP.box((0.5, 0.5, 0.4), m, loc=(0.1, 0, 0.2), name="drawer")'),
  '01b-touch': scene(TABLE + 'HERO.append(table)\nfor name, tri in (("stone a", ((0, 0), (0.3, 0), (0, 0.3))), ("stone b", ((0.3, 0), (0.3, 0.3), (0, 0.3)))):\n    P.mesh([(x, y, 0.6) for x, y in tri], [(0, 1, 2)], m, name=name)'),
  '01c-under': scene(TABLE + 'HERO.append(table)\nP.box((0.3, 0.3, 0.3), m, loc=(0, 0, 0.555), name="house")\nP.box((0.2, 0.2, 0.5), m, loc=(0, 0, 0.655), name="tower")'),
  '02-sink': scene(BALL + 'SOLID.append((S["b"], table, 0.004))', 'S["b"].location.z = 0.6 - 0.2 * t'),
  '03-jump': scene(BALL, 'S["b"].location.x = 0 if t < 0.5 else 0.4'),
  '03b-outside': scene(BALL + 'S["far"] = P.ball((0.3, 0.3, 0.3), m, name="far")', 'S["far"].location = (4 + 12 * t, 0, 0.6)'),
  '04-out': scene(BALL, 'S["b"].location.x = 4 * t', 'SECONDS = 1\nJUMP = 1'),
  '05-reach': scene(MAN, 'S["p"].stand()\nS["p"].hand("R", (0.2, -2, 1.0))'),
  '06-elbow': scene(MAN, 'S["p"].stand()\nS["p"].hand("L", (0.18, -0.25, 0.95), elbow=(1, 0, 0) if t < 0.5 else (-1, 0, 0))'),
  '06b-start': scene(BALL, 'S["b"].location.x = 0.7 * max(0, t - 0.4)'),
  '07-empty': scene(TABLE),
  '07b-beside': scene(TABLE + PAPER + 'S["b"] = P.ball((0.05, 0.05, 0.05), m, name="ball")\nHERO.append(card)\nSOLID.append((S["b"], card, 0.002))',
    'a = 6.28 * t\nS["b"].location = (0.1 + 0.4 * math.cos(a), 0.07 + 0.4 * math.sin(a), 0.7995)', 'SECONDS = 1\nJUMP = 1\nimport math'),
  '07c-through': scene(TABLE + PAPER + 'S["b"] = P.ball((0.05, 0.05, 0.05), m, loc=(0.08, 0.06, 0.7995), name="ball")\nHERO.append(card)\nSOLID.append((S["b"], card, 0.0005))'),
  '07d-floor': scene(TABLE + 'HERO.append(table)\nP.box((0.4, 0.4, 0.3), m, loc=(0.4, 0.2, 0.15), name="shelf")'),
  '08-good': scene(BALL + 'S["p"] = people.Person("man")\n' + 'SOLID.append((S["b"], table, 0.004))\nP.box((0.2, 0.2, 0.2), m, loc=(-0.3, 0, 0.503), name="on table")',
    'S["b"].location.z = 0.6 - 0.1 * P.ease(t, 0, 1) - 0.002\nS["p"].stand((0, 0.9, 0))\nS["p"].hand("L", P.mix((0.18, 0.7, 0.9), (0.2, 0.65, 1.0), t), elbow=(1, 0, 0))'),
};

// ---------- 자가 점검(smoke.py)이 kit 을 빠짐없이 부르는지 ----------

const read = (...at) => fs.readFileSync(path.join(HERE, ...at), 'utf8');
// kit 의 함수마다 { name, code, body }. code 는 파이썬이 부르는 이름, name 은 부를 때 적는 이름(클래스는 __init__ 대신 클래스 이름)
function defsOf(text) {
  const out = [];
  let owner = '';
  for (const line of text.split('\n')) {
    const [, pad, kind, name] = line.match(/^( {4})?(def|class) (\w+)/) || [];
    if (name && !pad) owner = kind === 'class' ? name : '';
    const code = pad ? owner + '.' + name : name;
    if (kind === 'def') out.push({ name: code.replace('.__init__', ''), code, body: '' });
    else if (out.length) out[out.length - 1].body += line + '\n';
  }
  return out;
}
const KIT = ['parts', 'people', 'pour'].flatMap((n) => defsOf(read('kit', n + '.py')));
const OPEN = KIT.filter(({ name }) => !/(^|\.)_/.test(name));

// 부르는 꼴로 적힌 이름만 따라감: 이름(...), x.이름(...), shape=self.이름
function reached(text) {
  const bodies = [text];
  const seen = new Set();
  while (bodies.length) {
    const body = bodies.pop();
    const called = new Set([...body.matchAll(/(\w+)\(/g), ...body.matchAll(/shape=self\.(\w+)/g)].map((m) => m[1]));
    for (const { name, body: inner } of KIT) {
      if (seen.has(name) || !called.has(name.split('.').pop())) continue;
      seen.add(name);
      bodies.push(inner);
    }
  }
  return seen;
}

test('자가 점검: smoke.py 가 kit 의 공개 함수를 모두 부름. 하나라도 빠지면 그 이름을 냄', () => {
  const smoke = read('blender', 'smoke.py');
  const names = OPEN.map((x) => x.name);
  const missing = (text) => { const seen = reached(text); return names.filter((n) => !seen.has(n)); };
  assert.ok(names.length > 50 && ['tube', 'Camera', 'Camera.orbit', 'Person.sit', 'Pour.show'].every((n) => names.includes(n)), names.join());
  assert.deepEqual(missing(smoke), []);
  for (const [name, line] of Object.entries({ mist: /P\.mist\("steam"\)/, 'Person.look': /^ *woman\.look.*$/m, slab: /^ *P\.slab.*$/m })) {
    assert.deepEqual(missing(smoke.replace(line, 'None')), [name]);
  }
});

test('재질과 하늘: 6.0 에서 없어질 use_nodes 는 5.0 앞의 판에서만 대입함', () => {
  const text = read('kit', 'parts.py');
  assert.equal((text.match(/use_nodes = /g) || []).length, 2);
  assert.equal((text.match(/if bpy\.app\.version < \(5,\):\n +\w\.use_nodes = True/g) || []).length, 2);
});

// 블렌더 안에서 실제로 불린 kit 함수의 이름을 파일로 남김
const TRACE = `
import json, os, sys
_called = set()
def _watch(frame, event, arg):
    code = frame.f_code
    if event == "call" and os.path.basename(os.path.dirname(code.co_filename)) == "kit":
        _called.add(code.co_qualname)
sys.setprofile(_watch)
`;
const TELL = `
_pose = pose
def pose(t):
    _pose(t)
    with open(os.path.join(os.path.dirname(os.path.dirname(__file__)), "called.json"), "w", encoding="utf-8") as f:
        json.dump(sorted(_called), f)
`;
test('자가 점검: 블렌더에서 실제로 불린 함수에도 빠진 것이 없고 검사에 걸리지 않음', real, async (t) => {
  const p = openProject(makeProject(tempDir(t), { '01-smoke': TRACE + read('blender', 'smoke.py') + TELL }, { size: [320, 180], fps: 24 }));
  const { faults } = await blender(p, p.shots[0], { do: 'check' });
  const called = JSON.parse(fs.readFileSync(path.join(p.root, 'called.json'), 'utf8'));
  assert.deepEqual([OPEN.map((x) => x.code).filter((n) => !called.includes(n)), faults], [[], []]);
});

test('검사: 일부러 넣은 흠은 그 흠으로 잡고, 고친 장면과 허용 접촉과 놓인 물건은 걸리지 않음', real, async (t) => {
  const p = openProject(makeProject(tempDir(t), SCENES));
  const kinds = {};
  for (const shot of p.shots) {
    const { faults } = await blender(p, shot, { do: 'check' });
    kinds[shot.name] = [...new Set(faults.map((f) => f.kind))];
    if (shot.name === '02-sink') assert.ok(Math.abs(faults[0].value - 75) < 1 && faults[0].at > 0.8, JSON.stringify(faults));
  }
  assert.deepEqual(kinds, {
    '01-planes': ['겹친 면'], '01b-touch': [], '01c-under': [], '02-sink': ['파고듦'], '03-jump': ['튐'], '03b-outside': [], '04-out': ['화면 밖'],
    '05-reach': ['닿지 않음'], '06-elbow': ['튐'], '06b-start': [], '07-empty': ['주인공 없음'], '07b-beside': [], '07c-through': ['파고듦'], '07d-floor': [], '08-good': [],
  });
});

test('검사: 카메라가 실제로 달라진 만큼을 잼. 고정값으로 부른 orbit 은 움직이지 않은 것', real, async (t) => {
  const with_ = (call) => scene(BALL).replace('S["cam"].orbit((0, 0, 0.4), 1.0, 0, 15)', call);
  const calls = {
    '01-still': 'S["cam"].orbit((-0.12, 0, 0.8), 0.55, az=-12, el=14, fill=1.4)',
    '02-turn': 'S["cam"].orbit((0, 0, 0.4), 1.0, az=-10 + 20 * t, el=15)',
    '03-zoom': 'S["cam"].at((0, -4, 0.6), (0, 0, 0.6), lens=50 + 40 * t)',
    '04-slide': 'S["cam"].at((0.8 * t, -4, 0.6), (0.8 * t, 0, 0.6))',
  };
  const p = openProject(makeProject(tempDir(t), Object.fromEntries(Object.entries(calls).map(([n, c]) => [n, with_(c)]))));
  const got = [];
  for (const shot of p.shots) got.push((await blender(p, shot, { do: 'check' })).camera);
  // 1초, 8장이라 마지막 장은 0.875초
  assert.deepEqual(got[0], { turn: 0, shift: 0, zoom: 1 });
  assert.ok(got[1].turn === 17.5 && got[1].shift > 0.5 && got[1].zoom === 1, JSON.stringify(got[1]));
  assert.deepEqual(got[2], { turn: 0, shift: 0, zoom: 1.7 });
  assert.deepEqual(got[3], { turn: 0, shift: 0.7, zoom: 1 });
});

test('같은 장은 처음부터 그려도 그 장만 그려도 같은 그림이고, 화면 비율을 바꿔도 그려짐', real, async (t) => {
  for (const size of [[192, 108], [108, 192], [120, 120]]) {
    const p = openProject(makeProject(tempDir(t), { '01-a': scene(BALL, 'S["b"].location.x = 0.3 * t') }, { size }));
    const [all, one] = ['all', 'one'].map((n) => path.join(p.out, n));
    await blender(p, p.shots[0], { do: 'draw', frames: [0, 1, 2, 3, 4, 5], out: all });
    await blender(p, p.shots[0], { do: 'draw', frames: [5], out: one });
    const [a, b] = [await pixels(path.join(all, frameName(5))), await pixels(path.join(one, frameName(5)))];
    assert.equal(a.length, (size[0] + 16) * (size[1] + 16));
    assert.ok(a.equals(b), size.join('x'));
  }
});

test('번짐: BLUR 를 켜면 움직이는 물건의 가장자리가 흐려짐', real, async (t) => {
  const make = (blur) => scene('HERO.append(P.box((0.3, 0.3, 0.3), P.mat("k", "#101010"), loc=(0, 0, 0.4), name="k"))\nP.backdrop(P.mat("w", "#ffffff"))',
    'HERO[0].location.x = 1.5 * (t - 0.5)', 'SECONDS = 1\nJUMP = 1\nBLUR = ' + blur);
  const p = openProject(makeProject(tempDir(t), { '01-off': make(0), '02-on': make(0.6) }, { samples: 24 }));
  const steep = [];
  for (const shot of p.shots) {
    const out = path.join(p.out, shot.name);
    await blender(p, shot, { do: 'draw', frames: [4], out });
    const px = await pixels(path.join(out, frameName(4)));
    const row = px.subarray(208 * 60, 208 * 61);
    steep.push(Math.max(...row.subarray(1).map((x, i) => Math.abs(x - row[i]))));
  }
  assert.ok(steep[1] < steep[0] * 0.6, steep.join(' '));
});

// 2026-12-28 세션: 블렌더 5.3.1 에서 구르던 공이 멈춘 뒤 처음 그린 장(2)의 음영이 깨짐
test('번짐: 구르던 물건이 멈춘 뒤 처음 그린 장도 그 뒤의 장과 같은 그림', real, async (t) => {
  const roll = 'k = min(1, t / 0.2)\nS["b"].location.x = 0.4 * k - 0.4\nS["b"].rotation_euler = (0, 3.7 * k, 0)';
  const p = openProject(makeProject(tempDir(t), { '01-a': scene(BALL, roll, 'SECONDS = 1\nJUMP = 1\nBLUR = 0.3') }, { samples: 8 }));
  const out = path.join(p.out, 'a');
  await blender(p, p.shots[0], { do: 'draw', frames: [0, 1, 2, 3], out });
  const [moving, first, next] = await Promise.all([1, 2, 3].map((n) => pixels(path.join(out, frameName(n)))));
  const far = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
  assert.ok(far(moving, next) > 20, '움직이다 멈춘 장면이어야 뜻이 있음');
  assert.ok(far(first, next) <= 2, `가장 다른 화소 ${far(first, next)}`);
});

test('김: 가운데는 희고 가장자리로 갈수록 사라짐', real, async (t) => {
  const make = (m) => scene(`P.backdrop(P.mat("w", "#202020"))\nHERO.append(P.tube([(0, 0, z / 10) for z in range(9)], 0.25, ${m}, name="fog"))`);
  const p = openProject(makeProject(tempDir(t), { '01-mist': make('P.mist("f")'), '02-none': make('P.mist("f", amount=0)'), '03-hard': make('P.mat("f", "#ffffff", glow=1)') }, { samples: 16 }));
  const rows = [];
  for (const shot of p.shots) {
    const out = path.join(p.out, shot.name);
    await blender(p, shot, { do: 'draw', frames: [4], out });
    rows.push([...(await pixels(path.join(out, frameName(4)))).subarray(208 * 62, 208 * 63)]);
  }
  const [mist, none, hard] = rows;
  const steep = (r) => Math.max(...r.slice(1).map((x, i) => Math.abs(x - r[i])));
  assert.ok(mist[104] > none[104] + 40, `${mist[104]} ${none[104]}`);
  assert.ok(steep(mist) < steep(hard) * 0.4, `${steep(mist)} ${steep(hard)}`);
});

test('장면 오류는 끝 코드 1 과 장면 파일 이름, 줄 번호를 냄', real, async (t) => {
  const p = openProject(makeProject(tempDir(t), { '01-err': scene(BALL, 'S["b"].location.x = nope'), '02-short': scene(BALL, 'pass', 'SECONDS = 0.01') }));
  const line = fs.readFileSync(p.shots[0].file, 'utf8').split('\n').findIndex((l) => l.includes('nope')) + 1;
  await assert.rejects(blender(p, p.shots[0], { do: 'draw', frames: [0], out: path.join(p.out, 'x') }), (e) => e instanceof ToolError
    && e.code === 1 && e.message.includes('01-err.py') && e.message.includes('line ' + line) && e.message.includes('NameError'));
  await assert.rejects(blender(p, p.shots[1], { do: 'check' }), (e) => e.code === 1 && /02-short: SECONDS 가 짧아 그릴 장이 없음/.test(e.message));
});

// 장면 하나를 check 에 넣고 '종류 이름' 목록을 냄
async function seen(t, body, move, head) {
  const p = openProject(makeProject(tempDir(t), { '01-a': scene(body, move, head) }));
  const { faults } = await blender(p, p.shots[0], { do: 'check' });
  return faults.map((f) => `${f.kind} ${f.what}`);
}
const PROP = 'HERO.append(P.box((0.05, 0.05, 0.05), m, loc=(-0.7, 0, 0.8), name="hero"))\n';
const solid = (a, b, allow = 0.004) => `SOLID.append((${a}, ${b}, ${allow}))\n`;

test('검사: 큰 상판이 좁은 받침에 박히면 파고듦', real, async (t) => {
  const body = PROP + 'leg = P.box((0.2, 0.2, 0.4), m, loc=(0, 0, 0.2), name="leg")\ntop = P.box((1, 1, 0.2), m, loc=(0, 0, 0.4), name="top")\n';
  assert.deepEqual(await seen(t, body + solid('top', 'leg')), ['파고듦 top > leg']);
});

test('검사: 십자로 엇갈린 막대와 꿰뚫은 기둥도 파고듦', real, async (t) => {
  const body = PROP + 'a = P.box((0.8, 0.06, 0.06), m, loc=(0, 0, 0.3), name="a")\nb = P.box((0.06, 0.8, 0.06), m, loc=(0, 0, 0.32), name="b")\n'
    + 'top = P.box((0.5, 0.5, 0.05), m, loc=(0, 0, 0.6), name="top")\npole = P.cyl(0.03, 0.5, m, loc=(0.1, 0.05, 0.4), name="pole")\n';
  assert.deepEqual(await seen(t, body + solid('a', 'b') + solid('pole', 'top')), ['파고듦 a > b', '파고듦 pole > top']);
});

test('검사: 정확히 얹은 상판과 숨긴 물체는 걸리지 않음', real, async (t) => {
  // 숨긴 것은 0.5초부터 보이지 않고, 그때부터 박힘. 컵 속의 공과 뚜껑, 뒤집힌 면으로 만든 상자도 닿기만 함
  const body = PROP + TABLE + 'top = P.box((1.4, 1.2, 0.1), m, loc=(0, 0, 0.45), name="top")\nS["b"] = P.ball((0.1, 0.1, 0.1), m, loc=(0, 0, 0.6), name="ball")\n'
    + 'cup = P.lathe([(0, 0), (0.12, 0), (0.12, 0.2), (0.1, 0.2), (0.1, 0.02), (0, 0.02)], m, r=0, loc=(0.4, 0, 0.5), name="cup")\n'
    + 'pea = P.ball((0.08, 0.08, 0.08), m, loc=(0.4, 0, 0.6), name="pea")\nlid = P.cyl(0.12, 0.02, m, r=0, loc=(0.4, 0, 0.7), name="lid")\n'
    + 'lamp = P.ball((0.05, 0.05, 0.05), m, loc=(0, 0.4, 0.55), name="lamp")\nlamp.data.flip_normals()\n'
    + solid('top', 'table') + solid('table', 'top') + solid('S["b"]', 'top') + solid('pea', 'cup') + solid('cup', 'pea') + solid('lid', 'cup') + solid('lamp', 'top');
  assert.deepEqual(await seen(t, body, 'S["b"].hide_render = t >= 0.5\nS["b"].location.z = 0.6 if t < 0.5 else 0.45'), []);
});

test('검사: 허용 깊이보다 얇은 종이를 상판에 얹어도 걸리지 않음', real, async (t) => {
  // 종이 넷: 얹은 것, 1 mm 박힌 것, 상판 밖으로 나온 것, 상판 위로 늘어진 한 겹 천
  const thin = (x, y, z, n) => `s${n} = P.box((0.3, 0.2, 0.002), m, r=0, loc=(${x}, ${y}, ${z}), name="sheet ${n}")\n` + solid('s' + n, 'table');
  const cloth = 'cloth = P.mesh([(x / 10, y, 0.401 - max(0, x - 5) * 0.06) for y in (-0.1, 0.1) for x in range(8)], [(x, x + 1, x + 9, x + 8) for x in range(7)], m, name="cloth")\n' + solid('cloth', 'table');
  assert.deepEqual(await seen(t, PROP + TABLE + thin(-0.3, -0.3, 0.401, 1) + thin(0, -0.3, 0.4, 2) + thin(-0.45, 0.3, 0.401, 3) + cloth), []);
});

test('검사: 받침을 덮어 늘어진 한 겹 천은 걸리지 않음', real, async (t) => {
  // 겉면이 열린 천에는 안이 없음. 받침의 점은 모두 천의 뒤쪽에 있음
  const body = PROP + 'post = P.box((0.2, 0.2, 0.4), m, loc=(0, 0, 0.2), name="post")\n'
    + 'cloth = P.mesh([(x, y, z) for y in (-0.15, 0.15) for x, z in ((-0.2, 0.1), (-0.15, 0.402), (0.15, 0.402), (0.2, 0.1))], [(x, x + 1, x + 5, x + 4) for x in range(3)], m, name="cloth")\n';
  assert.deepEqual(await seen(t, body + solid('cloth', 'post')), []);
});

test('검사: 면이 뒤집혔거나 거울로 뒤집은 덩어리 속에 든 것도 파고듦', real, async (t) => {
  // 공이 통째로 들어 있어 덩어리의 안쪽이 어디인지 알아야만 잡힘
  const block = (n, x, more) => `${n} = P.box((0.3, 0.3, 0.3), m, loc=(${x}, 0, 0.2), name="${n}")\n${more}\n${n}_ball = P.ball((0.05, 0.05, 0.05), m, loc=(${x}, 0.03, 0.22), name="${n} ball")\n` + solid(n + '_ball', n);
  const body = PROP + block('flipped', -0.4, 'flipped.data.flip_normals()') + block('mirror', 0, 'mirror.scale.x = -1') + block('both', 0.4, 'both.data.flip_normals()\nboth.scale.x = -1');
  assert.deepEqual(await seen(t, body), ['파고듦 both ball > both', '파고듦 flipped ball > flipped', '파고듦 mirror ball > mirror']);
});

test('검사: 종이처럼 얇은 막는 물체를 꿰뚫어도 파고듦', real, async (t) => {
  // 공과 기둥은 종이의 가운데를 지나고, 종이는 옆면이 없는 두 겹(card)과 닫힌 판(sheet)
  const body = PROP + PAPER + 'S["b"] = P.ball((0.05, 0.05, 0.05), m, loc=(0.15, 0.1, 0.8), name="ball")\n'
    + 'sheet = P.box((0.3, 0.2, 0.002), m, r=0, loc=(0, 0, 0.4), name="sheet")\npole = P.cyl(0.02, 0.4, m, loc=(0.05, 0.02, 0.2), name="pole")\n';
  assert.deepEqual(await seen(t, body + solid('S["b"]', 'card') + solid('pole', 'sheet')), ['파고듦 ball > card', '파고듦 pole > sheet']);
});

test('검사: 막는 물체에 딸린 부품과 손에 박혀도 파고듦', real, async (t) => {
  // 막는 쪽이 손의 빈 물체와, 뚜껑이 딸린 통. 떨어져 있는 짝은 걸리지 않음
  const body = PROP + 'S["p"] = people.Person("man")\nS["pin"] = P.box((0.02, 0.02, 0.2), m, r=0.002, name="pin")\n'
    + 'can = P.cyl(0.1, 0.2, m, loc=(0.7, 0, 0), name="can")\nP.box((0.3, 0.3, 0.05), m, loc=(0, 0, 0.3), parent=can, name="lid")\n'
    + 'S["b"] = P.ball((0.05, 0.05, 0.05), m, loc=(0.8, 0.1, 0.33), name="ball")\n'
    + solid('S["pin"]', 'S["p"].hands["R"].root', 0.006) + solid('S["b"]', 'can') + solid('S["b"]', 'S["p"].hands["L"].root');
  const move = 'S["p"].stand()\nS["p"].hand("R", (-0.2, -0.3, 0.9), curl=0)\nS["pin"].location = S["p"].hands["R"].root.matrix_basis @ Vector((0, 0.05, 0))';
  assert.deepEqual(await seen(t, body, move, 'SECONDS = 1\nfrom mathutils import Vector'), ['파고듦 ball > can', '파고듦 pin > man hand R']);
});

// 2026-12-28 세션의 장면: 반지름 0.22 의 공이 윗면 0.68 의 책상에 z 만큼 떠 구름. 상자와의 짝만 적음
const ROLL = (z, more = '') => ['desk = P.box((3.5, 1.8, 0.12), m, r=0.035, loc=(0, 0.12, 0.62), name="desk")\nbox = P.box((0.48, 0.48, 0.48), m, r=0.045, loc=(0.72, 0.35, 0.92), name="box")\n'
  + `S["b"] = P.ball((0.22, 0.22, 0.22), m, nu=32, nv=20, loc=(0.66, -0.6, ${z}), name="ball")\nHERO.extend([S["b"], box])\nP.backdrop(m)\n` + solid('S["b"]', 'box', 0.025) + more,
'S["b"].location.y = -0.6 + 0.48 * t\nS["b"].rotation_euler[0] = 0.48 * t / 0.22', 'SECONDS = 1\nJUMP = 1'];
async function facts(t, body, move, head) {
  const p = openProject(makeProject(tempDir(t), { '01-a': scene(body, move, head) }));
  const { faults, pairs } = await blender(p, p.shots[0], { do: 'check' });
  return { faults, pairs };
}

test('검사: SOLID 에 적지 않아도 주인공이 받침에 파묻히면 걸리고, 맞닿은 것과 적은 짝은 걸리지 않음', real, async (t) => {
  const sunk = await facts(t, ...ROLL(0.84));
  assert.deepEqual(sunk.faults.map((f) => `${f.kind} ${f.what}`), ['파고듦 ball > desk(SOLID 에 없음)']);
  assert.ok(Math.abs(sunk.faults[0].value - 60) < 2, JSON.stringify(sunk.faults));
  assert.deepEqual(sunk.pairs.solid, ['ball > box']);
  for (const z of [0.9, 0.897]) {
    const fine = await facts(t, ...ROLL(z));
    assert.deepEqual([fine.faults, fine.pairs.near.includes('ball > desk'), fine.pairs.stuck], [[], true, {}], String(z));
  }
  const told = await facts(t, ...ROLL(0.84, solid('S["b"]', 'desk', 0.07)));
  assert.deepEqual([told.faults, told.pairs.near.includes('ball > desk')], [[], false]);
});

test('검사: 떨어져 박힌 것과 바닥에 빠진 차는 걸리고, 차에 박은 바퀴는 이름만, 한 묶음의 부품은 내지 않음', real, async (t) => {
  const drop = await facts(t, TABLE + 'S["b"] = P.ball((0.1, 0.1, 0.1), m, name="ball")\nHERO.append(S["b"])', 'S["b"].location.z = max(0.44, 0.9 - 2 * t)', 'SECONDS = 1\nJUMP = 1');
  assert.deepEqual(drop.faults.map((f) => f.what), ['ball > table(SOLID 에 없음)']);
  // 바퀴는 parent 로 묶지 않고 pose 가 차와 함께 옮기며 돌림. 등은 차에 묶음
  const car = 'P.backdrop(m)\nS["car"] = P.box((1, 0.5, 0.3), m, name="car")\nHERO.append(S["car"])\nP.ball((0.05, 0.05, 0.05), m, loc=(0.48, 0, 0), parent=S["car"], name="light")\n'
    + 'for i in (0, 1):\n    S[i] = P.ball((0.15, 0.15, 0.15), m, name=f"wheel {i}")';
  const go = (z) => `S["car"].location = (0.4 * t, 0, ${z})\nfor i in (0, 1):\n    S[i].location = (0.4 * t - 0.3 + 0.6 * i, 0.25, 0.15)\n    S[i].rotation_euler.y = 0.4 * t / 0.15`;
  const fine = await facts(t, car, go(0.35), 'SECONDS = 1\nJUMP = 1');
  assert.deepEqual([fine.faults, Object.keys(fine.pairs.stuck)], [[], ['car > wheel 0', 'car > wheel 1']]);
  const low = await facts(t, car, go(0.1), 'SECONDS = 1\nJUMP = 1');
  assert.deepEqual(low.faults.map((f) => f.what), ['car > backdrop(SOLID 에 없음)']);
});

test('검사: 예시 장면은 새 검사에도 걸리지 않음', real, async (t) => {
  const p = openProject(makeProject(tempDir(t), { '01-main': read('starter', 'shots', '01-main.py') }, { fps: 12 }));
  const { faults, pairs } = await blender(p, p.shots[0], { do: 'check' });
  assert.deepEqual([faults, pairs.stuck], [[], {}], JSON.stringify(pairs));
});

// 냄비에 경첩으로 묶은 뚜껑, 빈 물체에 묶은 서랍, 손에 묶은 펜. 부품은 저마다 제 몸통에 박아 만듦
const NESTED = PROP + `pot = P.box((0.3, 0.3, 0.2), m, loc=(0, 0, 0.1), name="pot")
hinge = P.empty(loc=(0, 0.15, 0.1), parent=pot, name="hinge")
S["lid"] = P.box((0.3, 0.3, 0.02), m, loc=(0, -0.15, 0.011), parent=hinge, name="lid")
P.cyl(0.02, 0.05, m, parent=S["lid"], name="knob")
desk = P.empty(loc=(0.7, 0, 0), name="desk")
P.box((0.4, 0.4, 0.05), m, loc=(0, 0, 0.6), parent=desk, name="top")
S["drawer"] = P.box((0.3, 0.3, 0.1), m, loc=(0, 0, 0.5), parent=desk, name="drawer")
P.box((0.1, 0.04, 0.02), m, loc=(0, -0.16, 0), parent=S["drawer"], name="handle")
S["p"] = people.Person("man")
hand = S["p"].hands["R"].root
pen = P.cyl(0.008, 0.1, m, r=0.001, loc=(0, 0.04, 0.2), parent=hand, name="pen")
P.cyl(0.012, 0.03, m, r=0.001, loc=(0, 0, 0.04), parent=pen, name="cap")
` + solid('S["lid"]', 'pot') + solid('pot', 'S["lid"]') + solid('S["drawer"]', 'desk') + solid('pen', 'hand');

test('검사: 막는 물체에 묶인 뚜껑, 서랍, 펜의 부품은 제 몸통과 견주지 않음', real, async (t) => {
  assert.deepEqual(await seen(t, NESTED, 'S["p"].stand((0, 0.9, 0))'), []);
});

test('검사: 한쪽이 다른 쪽에 묶여 있어도 정말 박히면 파고듦', real, async (t) => {
  const move = 'S["p"].stand((0, 0.9, 0))\nS["lid"].location.z = 0.011 - 0.03 * t\nS["drawer"].location.z = 0.5 + 0.06 * t';
  assert.deepEqual(await seen(t, NESTED, move), ['파고듦 drawer > desk', '파고듦 lid > pot', '파고듦 pot > lid']);
});

test('검사: 그려지는 것이 끝까지 없는 짝과 주인공은 그 이름으로 알림', real, async (t) => {
  const body = PROP + TABLE + 'none = P.empty(name="none")\nwall = P.box((0.1, 0.1, 0.1), m, name="wall")\nwall.hide_render = True\nHERO.append(none)\n' + solid('table', 'none') + solid('table', 'wall');
  assert.deepEqual(await seen(t, body), ['주인공 없음 none', '짝 없음 table > none', '짝 없음 table > wall']);
});

test('검사: 묶음의 빈 물체를 주인공으로 적어도 화면 밖을 잡음', real, async (t) => {
  const body = 'S["car"] = P.empty(name="car")\nHERO.append(S["car"])\nP.box((0.6, 0.3, 0.2), m, loc=(0, 0, 0.4), parent=S["car"], name="body")';
  assert.deepEqual(await seen(t, body, 'S["car"].location.x = 4 * t', 'SECONDS = 1\nJUMP = 1'), ['화면 밖 car']);
  assert.deepEqual(await seen(t, body), []);
  // 묶음의 원점은 화면 가운데 있고 딸린 물체만 밖
  assert.deepEqual(await seen(t, body + '\nP.box((0.2, 0.2, 0.2), m, loc=(3, 0, 0.4), parent=S["car"], name="trailer")'), ['화면 밖 car']);
});

test('사람: 손가락을 아래로 뻗어도 손 방향이 맞음', real, async (t) => {
  // 손의 축과 fwd 의 각도. 손바닥은 아래로 뻗으면 몸 쪽, 위로 뻗으면 앞쪽을 봄. 기울여 가다 나란해져도 뒤집히지 않음
  const body = MAN;
  const move = `p = S["p"]
p.stand((0, 0, 0), face=30)
ahead = p.world.to_3x3() @ Vector((0, -1, 0))
for fwd, palm, want in (((0, 0, -1), None, -ahead), ((0, 0, 1), None, ahead), (ahead * 0.01 - Vector((0, 0, 1)), None, -ahead), (ahead, ahead, Vector((0, 0, -1))), ((0, 0, -2), (0, 0, 3), ahead), (ahead, None, Vector((0, 0, -1)))):
    p.hand("R", (-0.2, -0.3, 0.8), fwd=fwd, **({"palm": palm} if palm else {}))
    m = p.hands["R"].root.rotation_quaternion.to_matrix()
    off = math.degrees(m.col[1].angle(Vector(fwd))), math.degrees((-m.col[2]).angle(want))
    if off[0] > 1 or off[1] > 1:
        raise ValueError(f"손의 축이 어긋남 {fwd} {off}")
p.hand("R", (-0.2, -0.3, 0.8), fwd=(0, 0, -1))`;
  assert.deepEqual(await seen(t, body, move, 'SECONDS = 1\nimport math\nfrom mathutils import Vector'), []);
});

test('사람: 45도 숙이고 sink 0.03 이면 발이 닿음', real, async (t) => {
  const bow = (more) => seen(t, MAN, `S["p"].stand((0, 0, 0), lean=45${more})`);
  assert.deepEqual(await bow(', sink=0.03'), []);
  assert.deepEqual(await bow(''), ['닿지 않음 man foot L', '닿지 않음 man foot R']);
});

test('검사: 사람이 책상에 손을 얹고, 종이를 받치고, 막대를 쥔 멀쩡한 장면은 걸리지 않음', real, async (t) => {
  // people.md 가 적은 값 그대로: 손과 물건의 허용 깊이 0.006, 종이는 두 손바닥에 curl -0.08, thumb -0.25, size 0.002
  const body = 'desk = P.box((1.2, 0.5, 0.05), m, loc=(0, -0.45, 0.925), name="desk")\nHERO.append(desk)\nS["a"], S["b"] = people.Person("a"), people.Person("b")\n'
    + 'S["paper"] = P.box((0.3, 0.2, 0.002), m, r=0, name="paper")\nS["pin"] = P.cyl(0.012, 0.16, m, r=0.002, name="pin")\n'
    + 'for side in "LR":\n    SOLID.append((S["a"].hands[side].root, desk, 0.006))\n    SOLID.append((S["paper"], S["b"].hands[side].root, 0.006))\n'
    + 'SOLID.append((S["pin"], desk, 0.002))';
  const move = `a, b = S["a"], S["b"]
a.stand((0, 0, 0))
b.stand((0, -1.1, 0), face=180)
a.hand("L", (0.2, -0.32, 0.95 + 0.002), size=0.002, curl=-0.08, thumb=-0.25, elbow=(1, 0.3, -0.5))
a.hand("R", (-0.2, -0.32, P.mix(1.05, 1.15, P.ease(t, 0, 1))), curl=0.7, size=0.012, elbow=(-1, 0.3, -0.5))
S["pin"].matrix_basis = a.grip("R", size=0.012) @ P.turn("Y", 90) @ Matrix.Translation((0, 0, -0.08))
for side, x in (("L", -0.08), ("R", 0.08)):
    b.hand(side, (x, -0.75, 1.1), fwd=(0, 1, 0), palm=(0, 0, 1), curl=-0.08, thumb=-0.25, size=0.002)
S["paper"].location = (0, -0.75, 1.1)`;
  assert.deepEqual(await seen(t, body, move, 'SECONDS = 1\nfrom mathutils import Matrix'), []);
});
