// find-blender.mjs 시험. 판 방침, 여러 블렌더 가운데 고르기, 죽은 까닭의 안내. 실행: node --test references/find-blender.test.mjs
import assert from 'node:assert/strict';
import child from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { ToolError } from './common.mjs';
import { choose, crashHelp, isAppleChip, pickBlender, verdict, wanted } from './find-blender.mjs';
import { tempDir } from './test-kit.test.mjs';

const EXE = process.platform === 'win32' ? 'blender.exe' : 'blender';

test('판 방침: 4.5 부터 6.0 앞까지. 돌려 본 것은 4.5, 5.2, 5.3', () => {
  const by = (list) => list.map(verdict);
  assert.deepEqual(by(['2.93.1', '3.6.0', '4.2.0', '4.4.3']), Array(4).fill('old'));
  assert.deepEqual(by(['4.5.0', '4.5.18', '5.2.6', '5.3.1']), Array(4).fill('tested'));
  assert.deepEqual(by(['5.0.0', '5.1.4', '5.4.0', '5.10.0']), Array(4).fill('untested'));
  assert.deepEqual(by(['6.0.0', '6.1.2', '10.0.0']), Array(3).fill('new'));
});

test('고르기: 돌려 본 가장 새 판, 없으면 안 돌려 본 가장 새 판. 같은 판이면 먼저 찾은 것', () => {
  const from = (...versions) => choose(versions.map((version, i) => ({ version, program: 'p' + i })))?.program;
  assert.equal(from('4.2.0', '4.5.18', '5.3.1', '5.2.6'), 'p2');
  assert.equal(from('5.4.0', '4.5.9', '4.5.18', '6.0.0'), 'p2');
  assert.equal(from('5.1.0', '5.10.0', '5.4.0'), 'p1');
  assert.equal(from('5.3.1', '5.3.1'), 'p0');
  assert.equal(from(null, '6.0.0', '4.4.0'), undefined);
});

// PATH 의 폴더마다 블렌더를 하나씩 둠. versions 의 값이 null 이면 답하지 않는 블렌더
function machine(t, versions) {
  const root = tempDir(t);
  const at = Object.keys(versions).map((n) => path.join(root, n, EXE));
  for (const f of at) { fs.mkdirSync(path.dirname(f)); fs.writeFileSync(f, ''); }
  const env = { PATH: at.map((f) => path.dirname(f)).join(path.delimiter), HOME: root, ProgramFiles: root, 'ProgramFiles(x86)': root };
  const asked = [];
  const ask = async (program) => {
    asked.push(path.basename(path.dirname(program)));
    const version = versions[path.basename(path.dirname(program))];
    return version ? { program, version } : { program, version: null, why: '블렌더가 답하지 않음: ' + program };
  };
  const pick = (more = {}) => pickBlender({ env: { ...env, ...more }, root, ask });
  const from = async (more) => { const b = await pick(more); return [path.basename(path.dirname(b.program)), b.tested, b.notes.length]; };
  return { at, asked, pick, from };
}
const three = (...words) => (e) => {
  assert.ok(e instanceof ToolError && e.code === 3, String(e));
  for (const w of words) assert.ok(e.message.includes(w), `${w} 가 없음: ${e.message}`);
  return true;
};

test('찾기: PATH 의 못 쓰는 블렌더를 지나쳐 맞는 것을 고르고 알림', async (t) => {
  const { from, pick } = machine(t, { a: '4.2.0', b: '5.3.1', c: '4.5.18' });
  assert.deepEqual(await from(), ['b', true, 1]);
  const [note] = (await pick()).notes;
  for (const word of ['4.2.0', '5.3.1', 'BANKER_BLENDER']) assert.ok(note.includes(word), note);
});

test('찾기: 답하지 않는 블렌더는 지나침. 처음 찾은 것이 맞으면 알릴 것이 없음', async (t) => {
  assert.deepEqual(await machine(t, { a: null, b: '4.5.18' }).from(), ['b', true, 1]);
  assert.deepEqual(await machine(t, { a: '5.3.1', b: '4.5.18' }).from(), ['a', true, 0]);
});

// 운영체제가 실행을 바로 거절하면 Node 의 spawn 은 'error' 를 알리지 않고 던짐. 칩이 다른 Mac 용 블렌더, Windows 의 맞지 않는 exe
// refused: { 폴더: 던질 오류 }. 나머지 블렌더는 4.5.18 이라고 답함
const spawn = child.spawn;
const put = (f) => { child.spawn = f; syncBuiltinESMExports(); };
function refusing(t, refused, names) {
  const root = tempDir(t);
  const answer = path.join(root, 'answer.mjs');
  fs.writeFileSync(answer, "console.log('Blender 4.5.18');");
  const at = names.map((n) => path.join(root, n, EXE));
  for (const f of at) { fs.mkdirSync(path.dirname(f)); fs.writeFileSync(f, ''); }
  t.after(() => put(spawn));
  put((program, args, o) => {
    const bad = refused[path.basename(path.dirname(program))];
    if (bad) throw Object.assign(new Error('spawn ' + bad.code), { syscall: 'spawn', ...bad });
    return spawn(process.execPath, [answer], o);
  });
  return () => pickBlender({ env: { PATH: at.map((f) => path.dirname(f)).join(path.delimiter), HOME: root, ProgramFiles: root, 'ProgramFiles(x86)': root }, root });
}
const WRONG_CHIP = { errno: -86, code: 'Unknown system error -86' };

test('찾기: 운영체제가 실행을 거절한 블렌더는 지나쳐 다음 것을 고름', async (t) => {
  for (const bad of [WRONG_CHIP, { errno: -4094, code: 'UNKNOWN' }, { errno: -26, code: 'ETXTBSY' }]) {
    const b = await refusing(t, { a: bad }, ['a', 'b'])();
    assert.deepEqual([path.basename(path.dirname(b.program)), b.version, b.notes.length], ['b', '4.5.18', 1], bad.code);
  }
});

test('찾기: 거절한 블렌더뿐이면 3 과 까닭, 설치 안내. 칩이 다르면 그렇다고 말함', async (t) => {
  await assert.rejects(refusing(t, { a: WRONG_CHIP }, ['a'])(), three('실행하지 못함', '-86', '이 Mac 의 칩에 맞지 않는', 'install.md'));
  await assert.rejects(refusing(t, { a: { errno: -4094, code: 'UNKNOWN' } }, ['a'])(), (e) => three('실행하지 못함', 'UNKNOWN', 'install.md')(e) && !e.message.includes('Mac'));
});

test('찾기: 돌려 보지 않은 판은 알리고 씀', async (t) => {
  const { from, pick } = machine(t, { a: '5.4.0' });
  assert.deepEqual(await from(), ['a', false, 1]);
  assert.match((await pick()).notes[0], /5\.4\.0.*doctor --smoke/);
});

test('찾기: 맞는 것이 없으면 3. 지금 판과 필요한 판, 자리를 말함', async (t) => {
  const old = machine(t, { a: '4.4.3' });
  await assert.rejects(old.pick(), three('4.4.3', '4.5', old.at[0]));
  await assert.rejects(machine(t, { a: '6.0.0' }).pick(), three('6.0.0', '6.0'));
  await assert.rejects(machine(t, { a: null }).pick(), three('답하지 않음'));
  await assert.rejects(machine(t, {}).pick(), three('찾을 수 없음', '4.5', 'install.md', 'CODEBASE_VIDEO_BLENDER', 'BANKER_BLENDER'));
});

test('찾기: 환경 변수로 준 것만 봄. CODEBASE_VIDEO_BLENDER 가 BANKER_BLENDER 보다 먼저. 맞지 않아도 바꿔 고르지 않음', async (t) => {
  const { at, asked, from, pick } = machine(t, { a: '5.3.1', b: '4.5.18', c: '4.2.0' });
  assert.deepEqual(await from({ BANKER_BLENDER: at[1] }), ['b', true, 0]);
  assert.deepEqual(await from({ BANKER_BLENDER: at[1], CODEBASE_VIDEO_BLENDER: at[0] }), ['a', true, 0]);
  await assert.rejects(pick({ BANKER_BLENDER: at[2] }), three('4.2.0'));
  assert.deepEqual(asked, ['b', 'a', 'c']);
  await assert.rejects(pick({ BANKER_BLENDER: path.join('no', 'such') }), three('BANKER_BLENDER', '없음'));
});

test('필요한 판: Intel Mac 에는 5.x 를 권하지 않고, Apple Silicon 에는 5.3 이상을 권함', () => {
  const [intel, apple] = ['Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz', 'Apple M4 Pro'];
  assert.match(wanted('darwin', isAppleChip('x64', intel)), /4\.5 LTS/);
  assert.doesNotMatch(wanted('darwin', isAppleChip('x64', intel)), /5\.[1-9]/);
  for (const [arch, cpu] of [['arm64', apple], ['x64', apple], ['x64', 'VirtualApple @ 2.50GHz processor']]) assert.match(wanted('darwin', isAppleChip(arch, cpu)), /5\.3/);
  for (const os of ['linux', 'win32']) assert.match(wanted(os, false), /4\.5.*6\.0/);
});

test('죽은 까닭: macOS 의 SIGSEGV 는 그래픽 장치와 샌드박스. 단정하지 않음', () => {
  for (const r of [{ code: null, signal: 'SIGSEGV' }, { code: 139, signal: null }]) {
    const [intel, apple] = [false, true].map((chip) => crashHelp({ ...r, out: '', err: '' }, 'darwin', chip));
    for (const text of [intel, apple]) assert.match(text, /Metal.*않았을 수|Metal.*못했을 수.*샌드박스.*승인/);
    assert.match(apple, /5\.3/);
    assert.doesNotMatch(intel, /5\.\d/);
    assert.equal(crashHelp({ ...r, out: '', err: '' }, 'linux', false), '');
  }
});

test('죽은 까닭: CPU 에 없는 명령. 세 운영체제의 모양이 달라도 알아봄', () => {
  const seen = [{ code: null, signal: 'SIGILL' }, { code: 132, signal: null }, { code: 3221225501, signal: null },
    { code: 11, signal: null, out: 'Error   : EXCEPTION_ILLEGAL_INSTRUCTION\n' }, { code: 1, signal: null, err: 'line 3: 812 Illegal instruction (core dumped)\n' }];
  for (const r of seen) assert.match(crashHelp({ out: '', err: '', ...r }, 'linux', false), /CPU.*가상 머신.*4\.5 LTS/, JSON.stringify(r));
  for (const r of [{ code: 1, signal: null }, { code: null, signal: 'SIGKILL' }]) assert.equal(crashHelp({ out: '', err: '', ...r }, 'linux', false), '');
});
