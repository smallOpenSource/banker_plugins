// codebase-video 와 editable-motion-graphic 이 한 PC 에서 같은 블렌더를 고르는지 봄. 블렌더는 부르지 않음
// 파이썬 쪽은 emg_tools.py 를 실제로 불러 답을 받음. 표준 라이브러리만 쓰는 파일이라 numpy 는 없어도 됨
// 실행: node --test scripts/blender-policy.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ENV_NAME, places } from '../skills/codebase-video/references/common.mjs';
import { pickBlender, verdict, wanted } from '../skills/codebase-video/references/find-blender.mjs';

const EMG = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'editable-motion-graphic', 'scripts');
// 표준 입력의 JSON 을 읽어 견줄 답을 모두 냄. 판은 파일에 적힌 글을 읽음
const ASK = `
import json, sys, types
sys.path.insert(0, sys.argv[1])
import emg_tools as t
q = json.loads(sys.stdin.buffer.read().decode("utf-8"))

def ask(name, program, *words):
    with open(program, encoding="utf-8") as f:
        text = f.read()
    return types.SimpleNamespace(stdout=text, stderr="", returncode=0 if text else 1)

def pick(case):
    try:
        got = t.pick_blender(ask, "", case["env"], case["root"])
    except t.Stop as e:
        return e.code
    return [got["program"], got["version"], got["tested"], len(got["notes"])]

out = {
    "places": [t.blender_places(c["system"], c["env"], c["root"]) for c in q["places"]],
    "picks": [pick(c) for c in q["picks"]],
    "verdicts": [t.blender_verdict(v) for v in q["versions"]],
    "wanted": [t.wanted_blender(*c) for c in q["wanted"]],
    "shared": [n for n in t.BLENDER_ENV if n != "EMG_BLENDER"],
}
sys.stdout.buffer.write(json.dumps(out).encode("utf-8"))
`;

const { EMG_TEST_PYTHON, PYTHON } = process.env;
const names = EMG_TEST_PYTHON ? [EMG_TEST_PYTHON] : [PYTHON, 'python3', 'python', 'python3.12', 'python3.11'].filter(Boolean);
const python = names.find((p) => spawnSync(p, ['-c', 'import sys; sys.exit(sys.version_info < (3, 6))'], { windowsHide: true }).status === 0);

function emg(question) {
  assert.ok(python, '파이썬이 없음. EMG_TEST_PYTHON 으로 줄 것');
  const r = spawnSync(python, ['-B', '-c', ASK, EMG], { input: JSON.stringify(question), encoding: 'utf8', timeout: 60_000, windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

// 빈 뿌리 폴더에 files 를 만듦. 값은 --version 의 답이고, 비면 답하지 않는 블렌더
function tree(t, files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'blender-policy-')));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  for (const [name, version] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, version && `Blender ${version}\n`);
  }
  return root;
}
const ask = async (program) => {
  const version = (fs.readFileSync(program, 'utf8').match(/Blender (\S+)/) || [])[1];
  return version ? { program, version } : { program, version: null, why: '답하지 않음' };
};
async function cbv({ env, root }) {
  try {
    const b = await pickBlender({ env, root, ask });
    return [b.program, b.version, b.tested, b.notes.length];
  } catch (e) { return e.code; }
}

const EXE = process.platform === 'win32' ? 'blender.exe' : 'blender';
// 이 운영체제의 표준 자리에 깐 블렌더의 상대 경로
const std = {
  win32: (v) => `Blender Foundation/Blender ${v}/blender.exe`,
  darwin: (v) => `Applications/Blender ${v}.app/Contents/MacOS/Blender`,
}[process.platform] || ((v) => `opt/blender-${v}-linux-x64/blender`);
const TREES = {
  '옛 판이 PATH 에, 새 판이 표준 자리에': { [`bin/${EXE}`]: '4.2.0', [std('5.3')]: '5.3.1' },
  '돌려 본 두 판': { [std('4.5')]: '4.5.18', [std('5.3')]: '5.3.1' },
  '돌려 보지 않은 새 판과 돌려 본 옛 판': { [`bin/${EXE}`]: '5.4.0', [std('4.5')]: '4.5.18' },
  '돌려 보지 않은 판만': { [std('5.4')]: '5.4.0', [std('5.10')]: '5.10.0' },
  '쓸 수 없는 판과 답하지 않는 것만': { [`bin/${EXE}`]: '', [std('3.6')]: '3.6.0', [std('6.0')]: '6.0.0' },
  '없음': {},
};

test('블렌더 방침: 두 스킬이 같은 것을 고름', async (t) => {
  const cases = Object.entries(TREES).map(([name, files]) => {
    const root = tree(t, files);
    return { name, root, env: { PATH: path.join(root, 'bin'), HOME: path.join(root, 'home'), ProgramFiles: root, 'ProgramFiles(x86)': path.join(root, 'x86') } };
  });
  const [given] = cases.slice(1); // 함께 쓰는 이름으로 준 것은 두 스킬 모두 그대로 씀
  for (const [name, v] of [['BANKER_BLENDER 로 준 것', '4.5'], ['없는 파일을 준 것', '9.9']]) {
    cases.push({ ...given, name, env: { ...given.env, BANKER_BLENDER: path.join(given.root, std(v)) } });
  }
  const mine = emg({ places: [], versions: [], wanted: [], picks: cases }).picks;
  for (const [i, c] of cases.entries()) assert.deepEqual(mine[i], await cbv(c), c.name);
  const at = mine.map((x) => (Array.isArray(x) ? x[1] : x));
  assert.deepEqual(at, ['5.3.1', '5.3.1', '4.5.18', '5.10.0', 3, 3, '4.5.18', 3]);
});

test('블렌더 방침: 찾아볼 자리와 그 차례가 세 운영체제에서 같음', (t) => {
  const root = tree(t, Object.fromEntries(['opt/blender-4.5.18/x', 'opt/blender-5.10.0/x', 'opt/blender-5.3.1/x', 'opt/other/x',
    'home/blender/blender-5.2.6-linux-x64/x', 'home/blender/blender-4.5.18-linux-x64/x', 'home/blender/readme/x',
    'Applications/Blender.app/x', 'Applications/Blender 4.2.app/x', 'Applications/Blender-5.3.app/x', 'home/Applications/Blender.app/x',
    'Blender Foundation/Blender 4.5/x', 'Blender Foundation/Blender 5.3/x', 'x86/Blender Foundation/Blender 3.6/x'].map((f) => [f, ''])));
  const env = { HOME: path.join(root, 'home'), ProgramFiles: root, 'ProgramFiles(x86)': path.join(root, 'x86') };
  const asked = ['linux', 'darwin', 'win32'].map((system) => ({ system, root, env: { ...env, PATH: system === 'win32' ? 'C:\\a;;C:\\b' : '/a::/b' } }));
  const got = emg({ places: asked, versions: [], wanted: [], picks: [] }).places;
  for (const [i, c] of asked.entries()) {
    const want = places('blender', c.system, c.env, root).map((p) => path.normalize(p));
    assert.ok(want.length >= 5, String(want));
    assert.deepEqual(got[i].map((p) => path.normalize(p)), want, c.system);
  }
});

test('블렌더 방침: 받아 주는 판, 권하는 판, 함께 쓰는 환경 변수가 같음', () => {
  const versions = ['2.93.1', '3.6.0', '4.4.3', '4.5.0', '4.5.18', '4.6.0', '5.0.0', '5.1.4', '5.2.6', '5.3.1', '5.4.0', '5.10.0', '6.0.0', '10.0.0'];
  const systems = [['linux', false], ['win32', false], ['darwin', false], ['darwin', true]];
  const got = emg({ places: [], picks: [], versions, wanted: systems });
  assert.deepEqual(got.verdicts, versions.map(verdict));
  assert.deepEqual(got.wanted, systems.map(([system, apple]) => wanted(system, apple)));
  assert.deepEqual(got.shared, ENV_NAME.blender.filter((n) => n !== 'CODEBASE_VIDEO_BLENDER'));
});
