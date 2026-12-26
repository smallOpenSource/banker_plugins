// common.mjs 시험. 실행: node --test references/common.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { dropFile, findProgram, foundPrograms, makeDir, needProgram, numbers, parseArgs, places, readJson, run, threadCount, writeJson } from './common.mjs';
import { HERE, tempDir } from './test-kit.test.mjs';

const code = (n) => (e) => e.code === n;

test('인자: 종류대로 읽고 모르는 인자, 빠진 값, 수가 아닌 값은 2', () => {
  const spec = { '--dir': 'text', '--n': 'number', '--fast': 'bool' };
  assert.deepEqual(parseArgs(['--dir', 'a b', '--n', '1.5', '--fast', 'x'], spec), { rest: ['x'], dir: 'a b', n: 1.5, fast: true });
  for (const bad of [['--no'], ['--dir'], ['--dir', '--fast'], ['--n', 'abc'], ['--n', '-1']]) assert.throws(() => parseArgs(bad, spec), code(2));
  assert.deepEqual(numbers('0, 1.5,3', '--at'), [0, 1.5, 3]);
  assert.throws(() => numbers('0,,1', '--at'), code(2));
});

test('JSON: 없으면 null, 깨졌으면 2, BOM 은 넘어감, 쓰기는 반쪽 파일을 남기지 않음', (t) => {
  const f = path.join(tempDir(t), '깊은 곳', 'a.json');
  assert.equal(readJson(f), null);
  writeJson(f, { a: 1 });
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['a.json']);
  fs.writeFileSync(f, '\uFEFF{"a":2}');
  assert.deepEqual(readJson(f), { a: 2 });
  fs.writeFileSync(f, '{');
  assert.throws(() => readJson(f), code(2));
});

test('JSON 쓰기: 디스크가 차거나 바꿔 끼우지 못하면 오류를 내고 임시 파일을 남기지 않음', (t) => {
  const dir = tempDir(t);
  const f = path.join(dir, 'a.json');
  const write = fs.writeFileSync;
  t.after(() => { fs.writeFileSync = write; });
  fs.writeFileSync = (file, text, o) => { write(file, text.slice(0, 1), o); throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); };
  assert.throws(() => writeJson(f, { a: 1 }), code('ENOSPC'));
  fs.writeFileSync = write;
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.mkdirSync(f);
  assert.throws(() => writeJson(f, { a: 1 }), (e) => e.syscall === 'rename');
  assert.deepEqual(fs.readdirSync(dir), ['a.json']);
});

test('파일 지우기: 없는 파일은 넘어가고, 지우지 못한 것은 알림', (t) => {
  const dir = tempDir(t);
  const f = path.join(dir, '가.txt');
  fs.writeFileSync(f, 'x');
  dropFile(f);
  dropFile(f);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.throws(() => dropFile(dir), (e) => e.code !== 'ENOENT');
});

test('프로그램 자리: 운영체제마다 PATH 를 먼저, 흔한 설치 자리를 다음에 봄', () => {
  const win = places('blender', 'win32', { Path: 'C:\\a;C:\\b' });
  assert.ok(win[0].startsWith('C:\\a') && win[0].endsWith('blender.exe') && win.length >= 2);
  assert.ok(places('ffmpeg', 'win32', {}).some((p) => p.endsWith('ffmpeg.exe')));
  assert.equal(places('ffmpeg', 'linux', { PATH: '/x:/y' })[1], path.join('/y', 'ffmpeg'));
});

test('프로그램 자리: 운영체제마다 블렌더의 표준 자리를 모두 봄. 뿌리 폴더를 바꿔 볼 수 있음', (t) => {
  const root = tempDir(t);
  const [home, pf, pf86] = ['home', 'pf', 'pf86'].map((n) => path.join(root, n));
  const trees = {
    linux: [[home, 'blender', 'blender-5.3.1-linux-x64', 'blender'], [home, 'blender', 'blender-4.5.18-linux-x64', 'blender'], [root, 'opt', 'blender-5.2.6', 'blender'], [root, 'snap', 'bin', 'blender']],
    darwin: [[root, 'Applications', 'Blender.app', 'Contents', 'MacOS', 'Blender'], [root, 'Applications', 'Blender 4.5.app', 'Contents', 'MacOS', 'Blender'], [home, 'Applications', 'Blender.app', 'Contents', 'MacOS', 'Blender']],
    win32: [[pf, 'Blender Foundation', 'Blender 5.3', 'blender.exe'], [pf86, 'Blender Foundation', 'Blender 4.5', 'blender.exe']],
  };
  const env = { HOME: home, ProgramFiles: pf, 'ProgramFiles(x86)': pf86 };
  for (const [platform, tree] of Object.entries(trees)) {
    const files = tree.map((parts) => path.join(...parts));
    files.forEach((f) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); });
    assert.deepEqual(places('blender', platform, env, root).sort(), files.sort(), platform);
  }
});

test('프로그램 찾기: 환경 변수가 먼저, 그 자리가 틀리면 3, 어디에도 없으면 null', (t) => {
  assert.equal(findProgram('ffmpeg', { CODEBASE_VIDEO_FFMPEG: process.execPath }), process.execPath);
  assert.throws(() => findProgram('ffmpeg', { CODEBASE_VIDEO_FFMPEG: path.join('no', 'such') }), code(3));
  assert.equal(findProgram('blender', { PATH: '', HOME: path.join('no', 'such'), ProgramFiles: 'no', 'ProgramFiles(x86)': 'no' }, tempDir(t)), null);
});

test('프로그램 찾기: 없으면 3 과 설치 안내의 절대 경로. 부른 자리가 어디든 열 수 있음', (t) => {
  const [stat, given] = [fs.statSync, process.env.CODEBASE_VIDEO_FFMPEG || ''];
  t.after(() => { fs.statSync = stat; process.env.CODEBASE_VIDEO_FFMPEG = given; });
  process.env.CODEBASE_VIDEO_FFMPEG = '';
  fs.statSync = () => { throw new Error('ENOENT'); }; // 이 PC 에 깔린 ffmpeg 를 못 보게 함
  assert.throws(() => needProgram('ffmpeg'), (e) => e.code === 3 && e.message.includes(path.join(HERE, 'install.md')));
});

test('프로그램 찾기: 두 스킬이 함께 쓰는 BANKER_BLENDER 도 봄. 스킬의 것이 먼저', (t) => {
  const [mine, shared] = ['mine', 'shared'].map((n) => path.join(tempDir(t), n));
  for (const f of [mine, shared]) fs.writeFileSync(f, '');
  assert.equal(findProgram('blender', { BANKER_BLENDER: shared }), shared);
  assert.equal(findProgram('blender', { BANKER_BLENDER: shared, CODEBASE_VIDEO_BLENDER: mine }), mine);
  assert.throws(() => findProgram('blender', { BANKER_BLENDER: shared + '-no' }), (e) => e.code === 3 && e.message.includes('BANKER_BLENDER'));
});

test('프로그램 찾기: 있는 것을 차례대로 모두. 같은 파일을 가리키는 것은 한 번만', (t) => {
  const root = tempDir(t);
  const name = process.platform === 'win32' ? 'blender.exe' : 'blender';
  const [a, b, c] = ['a', 'b', 'c'].map((n) => path.join(root, n));
  for (const d of [a, b]) { fs.mkdirSync(d); fs.writeFileSync(path.join(d, name), ''); }
  fs.symlinkSync(a, c, 'junction');
  const env = { PATH: [c, a, b].join(path.delimiter), HOME: root, ProgramFiles: root, 'ProgramFiles(x86)': root };
  assert.deepEqual(foundPrograms('blender', env, root), [path.join(c, name), path.join(b, name)]);
});

test('스레드: 코어의 절반이 기본, --threads 는 기본을 대신, 환경 변수는 넘지 못하는 상한', () => {
  assert.equal(threadCount(undefined, 16, {}), 8);
  assert.equal(threadCount(undefined, 1, {}), 1);
  assert.equal(threadCount(12, 16, {}), 12);
  assert.equal(threadCount(12, 16, { CODEBASE_VIDEO_THREADS: '6' }), 6);
  assert.equal(threadCount(undefined, 16, { CODEBASE_VIDEO_THREADS: '3' }), 3);
});

test('스레드: 소수는 내리고 1 아래로 가지 않음', () => {
  assert.deepEqual([2.5, 0.5, 0, 1.99].map((n) => threadCount(n, 16, {})), [2, 1, 1, 1]);
  assert.equal(threadCount(undefined, 5, {}), 2);
  assert.deepEqual(['2.9', '0.5'].map((cap) => threadCount(12, 16, { CODEBASE_VIDEO_THREADS: cap })), [2, 1]);
});

test('프로그램 찾기: 상대 경로로 준 것도 절대 경로로 돌려줌', (t) => {
  const file = path.join(tempDir(t), process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  fs.writeFileSync(file, '');
  const near = path.relative(process.cwd(), file);
  assert.equal(findProgram('ffmpeg', { CODEBASE_VIDEO_FFMPEG: near }), file);
  assert.equal(findProgram('ffmpeg', { PATH: path.dirname(near) }), file);
});

test('줄 읽기: 글자 가운데서 끊겨도 한글이 온전함', async (t) => {
  const f = path.join(tempDir(t), 'p.mjs');
  fs.writeFileSync(f, `const b = Buffer.from('첫 줄\\n가나다 장면\\n');
const both = (x) => { process.stdout.write(x); process.stderr.write(x); };
both(b.subarray(0, 12)); // '나' 의 가운데
setTimeout(() => both(b.subarray(12)), 200);`);
  const lines = [];
  const r = await run(f, [], { onLine: (l) => lines.push(l) });
  assert.deepEqual([lines, r.out, r.err], [['첫 줄', '가나다 장면'], '첫 줄\n가나다 장면\n', '첫 줄\n가나다 장면\n']);
});

test('실행: 신호로 죽으면 끝 코드가 아니라 신호 이름', async (t) => {
  const f = path.join(tempDir(t), 'p.mjs');
  fs.writeFileSync(f, "process.kill(process.pid, 'SIGKILL');");
  const r = await run(f, []);
  assert.deepEqual([r.code, r.signal], process.platform === 'win32' ? [1, null] : [null, 'SIGKILL']); // Windows 에는 신호가 없어 끝 코드로만 보임
});

test('멈춤: 도는 프로그램을 끝내고, 듣지 않으면 두 번째에 강제로 끝냄. 그 뒤로는 새로 띄우지 않음', (t) => {
  const dir = tempDir(t);
  const [deaf, main] = [path.join(dir, 'deaf.mjs'), path.join(dir, 'main.mjs')];
  fs.writeFileSync(deaf, "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('떴음');");
  // 멈춤은 프로세스 하나에 한 번이라 따로 띄워 봄
  fs.writeFileSync(main, `import { ToolError, halt, run } from ${JSON.stringify(pathToFileURL(path.join(HERE, 'common.mjs')).href)};
const deaf = ${JSON.stringify(deaf)};
const onLine = () => { halt(new ToolError(4, '첫째')); setTimeout(() => halt(new ToolError(1, '둘째')), 300); };
const end = (e) => e.message;
console.log(await run(deaf, [], { onLine }).catch(end), await run(deaf, []).catch(end));`);
  assert.equal(spawnSync(process.execPath, [main], { encoding: 'utf8', timeout: 60e3 }).stdout.trim(), '첫째 첫째');
});

test('실행: 줄마다 부르고 끝 코드와 출력을 돌려줌, 없는 프로그램은 3', async (t) => {
  const f = path.join(tempDir(t), 'p.mjs');
  fs.writeFileSync(f, 'console.log("가\\n나"); console.error("문제"); process.exit(5);');
  const lines = [];
  const r = await run(f, [], { onLine: (l) => lines.push(l) });
  assert.deepEqual([r.code, lines, r.err.trim()], [5, ['가', '나'], '문제']);
  await assert.rejects(run(path.join('no', 'such'), []), code(3));
});

test('makeDir: 여러 단계를 만들고, 이미 있으면 넘어가고, 파일이 막으면 그 까닭을 던짐', (t) => {
  const root = tempDir(t);
  const deep = path.join(root, '커피 영상', 'out', 'jobs');
  makeDir(deep);
  makeDir(deep);
  assert.ok(fs.statSync(deep).isDirectory());
  fs.writeFileSync(path.join(root, 'file'), '');
  assert.throws(() => makeDir(path.join(root, 'file')), { code: 'EEXIST' });
  for (const under of ['a', 'a/b']) assert.throws(() => makeDir(path.join(root, 'file', under)), { code: 'ENOTDIR' });
});
