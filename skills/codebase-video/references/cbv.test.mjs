// 명령 시험. 가짜 블렌더와 ffmpeg 로 끝 코드와 이어 그리기를 봄. 실행: node --test references/cbv.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { findProgram } from './common.mjs';
import { PAD } from './media.mjs';
import { claim, frameDir, frameName, openProject, wholeFrames } from './project.mjs';
import { HERE, PLAN, cbv, fakePrograms, makeProject, needs, png, readLog, realFfmpeg, tempDir } from './test-kit.test.mjs';

const real = needs('ffmpeg');
const plain = (sec, more = '') => `SECONDS = ${sec}\n${more}\n`;
const two = (dir) => makeProject(path.join(dir, '내 영상'), { '01-a': plain(1), '02-b': plain(0.5) });
const names = (dir, shot) => fs.readdirSync(path.join(dir, 'out', 'frames', shot)).sort();
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

// code 를 먼저 돌린 뒤 도구를 부르는 껍데기
function wrapped(root, name, code) {
  const file = path.join(root, name + '.mjs');
  fs.writeFileSync(file, `import fs from 'node:fs';
${code}
const { main } = await import(${JSON.stringify(pathToFileURL(path.join(HERE, 'cbv.mjs')).href)});
process.exitCode = await main(process.argv.slice(2));
`);
  return file;
}
// 도구를 띄워 두고 끝날 때의 끝 코드와 출력을 약속으로 줌
function begin(args, env, tool = path.join(HERE, 'cbv.mjs')) {
  const child = spawn(process.execPath, [tool, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const got = { out: '', err: '' };
  child.stdout.on('data', (d) => { got.out += d; });
  child.stderr.on('data', (d) => { got.err += d; });
  const done = new Promise((r) => { child.on('close', (code) => r({ code, ...got })); });
  return { child, got, done };
}
async function until(ready, what) {
  for (let i = 0; i < 600; i += 1) { if (ready()) return; await wait(50); }
  assert.fail('30초 안에 되지 않음: ' + what);
}

test('doctor: 둘 다 있으면 0, 하나라도 없거나 4.5 아래거나 6.0 부터거나 libx264 가 없으면 3 과 설치 안내', (t) => {
  const env = fakePrograms(tempDir(t));
  const ok = cbv(['doctor'], { env });
  assert.deepEqual([ok.code, ok.last.ok, ok.last.blenderVersion, ok.last.ffmpegVersion, ok.last.testedVersion], [0, true, '5.3.1', '0-fake', true]);
  for (const more of [{ CODEBASE_VIDEO_BLENDER: 'no-such' }, { CODEBASE_VIDEO_FFMPEG: 'no-such' }, { FAKE_NO_X264: '1' }, { FAKE_VERSION: '4.4.3' }, { FAKE_VERSION: '3.6.0' }, { FAKE_VERSION: '6.0.0' }]) {
    const r = cbv(['doctor'], { env: { ...env, ...more } });
    assert.deepEqual([r.code, r.last.exit], [3, 3]);
  }
  assert.match(cbv(['doctor'], { env: { ...env, FAKE_NO_X264: '1' } }).err, /libx264.*install\.md/);
  const old = cbv(['doctor'], { env: { ...env, FAKE_VERSION: '4.4.3', FAKE_NO_X264: '1' } });
  assert.match(old.err, /4\.4\.3.*4\.5.*libx264.*install\.md/, '모자란 것을 한 번에 알림');
  assert.deepEqual([old.last.blenderVersion, old.last.ffmpegVersion], ['4.4.3', '0-fake']);
});

test('doctor: ffmpeg 가 답 없이 죽으면 libx264 가 아니라 그 까닭을 말함. macOS 에서는 격리 표시를 푸는 법도', (t) => {
  const env = fakePrograms(tempDir(t));
  fs.writeFileSync(env.CODEBASE_VIDEO_FFMPEG, "process.kill(process.pid, 'SIGKILL');");
  const r = cbv(['doctor'], { env });
  assert.deepEqual([r.code, /ffmpeg 가 답하지 않음.*fake-ffmpeg.*install\.md/.test(r.err), /libx264/.test(r.err)], [3, true, false], r.err);
  assert.equal(/xattr -d com\.apple\.quarantine ".*fake-ffmpeg\.mjs"/.test(r.err), process.platform === 'darwin', r.err);
});

test('doctor: 돌려 보지 않은 판은 0 이고, JSON 과 글로 알림', (t) => {
  const env = fakePrograms(tempDir(t));
  const at = (version) => { const r = cbv(['doctor'], { env: { ...env, FAKE_VERSION: version } }); return [r.code, r.last.testedVersion, /돌려 보지 않은 판/.test(r.out)]; };
  assert.deepEqual(['4.5.0', '5.2.6', '5.4.0', '5.0.1'].map(at), [[0, true, false], [0, true, false], [0, false, true], [0, false, true]]);
});

test('블렌더 고르기: 맞지 않는 판이면 그리는 명령도 3. BANKER_BLENDER 로도 줌', (t) => {
  const root = tempDir(t);
  const [{ CODEBASE_VIDEO_BLENDER: shared, ...env }, dir] = [fakePrograms(root), two(root)];
  const run = (name, more) => cbv([name, '--dir', dir], { env: { ...env, CODEBASE_VIDEO_BLENDER: '', BANKER_BLENDER: shared, ...more } });
  for (const name of ['still', 'check', 'time', 'render']) {
    const r = run(name, { FAKE_VERSION: '4.2.0' });
    assert.deepEqual([r.code, r.last.exit, /4\.2\.0.*4\.5/.test(r.err)], [3, 3, true], name + r.err);
  }
  assert.deepEqual(readLog(env), [], '맞지 않는 블렌더로는 아무 일도 시키지 않음');
  assert.equal(run('render').code, 0);
});

test('블렌더가 죽은 까닭: CPU 에 없는 명령과 SIGSEGV 를 알아보고 할 일을 말함', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  const die = (how) => cbv(['check', '--dir', dir], { env: { ...env, FAKE_CRASH: how } });
  const cpu = die('SIGILL');
  assert.deepEqual([cpu.code, /01-a: .*CPU.*가상 머신.*4\.5 LTS/.test(cpu.err)], [1, true], cpu.err);
  const seg = die('SIGSEGV');
  assert.deepEqual([seg.code, /Metal.*샌드박스/.test(seg.err)], [1, process.platform === 'darwin'], seg.err);
  assert.match(seg.err, process.platform === 'win32' ? /끝 코드 3221225477/ : /SIGSEGV/);
});

test('doctor --smoke: 그린 장을 굽고, 장을 꺼내고, 영상을 검사하는 데까지 해 봄', real, (t) => {
  const smoke = (guard) => cbv(['doctor', '--smoke'], { env: realFfmpeg(tempDir(t), guard) });
  const ok = smoke('');
  assert.deepEqual([ok.code, ok.last.smoke], [0, true], ok.err);
  // 굽기, 장 꺼내기, 영상 검사에만 쓰는 인자를 하나씩 모르는 ffmpeg
  for (const word of ['libx264', '-vf', 'rawvideo']) {
    const no = smoke(`if (args.includes('${word}')) { console.error('모르는 인자'); process.exit(1); }`);
    assert.deepEqual([no.code, /모르는 인자/.test(no.err)], [1, true], word + no.out);
  }
});

test('init: 틀을 만들고, 있는 폴더는 덮지 않고 2', (t) => {
  const dir = path.join(tempDir(t), '새 영상');
  assert.equal(cbv(['init', '--dir', dir]).code, 0);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['kit', 'plan.md', 'shots', 'video.json']);
  fs.writeFileSync(path.join(dir, 'plan.md'), '내 글');
  assert.equal(cbv(['init', '--dir', dir]).code, 2);
  assert.equal(fs.readFileSync(path.join(dir, 'plan.md'), 'utf8'), '내 글');
});

test('인자와 입력이 틀리면 2, 도움말은 0', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  const bad = [[], ['nope'], ['still'], ['still', '--dir', dir, '--no'], ['still', '--dir', dir, '--shot', '9'], ['still', '--dir', dir, '--zoom', '2,0,3'],
    ['check', '--dir', path.join(root, 'none')], ['render', '--dir', dir, '--frames', '0-1'], ['render', '--dir', dir, '--shot', '1', '--frames', '5-99'],
    ['bake', '--dir', dir], ['verify', path.join(root, 'none.mp4')], ['render', '--dir', dir, 'extra']];
  for (const args of bad) assert.equal(cbvCode(args, env), 2, args.join(' '));
  assert.equal(cbvCode(['--help'], env), 0);
  for (const video of [{ size: [101, 50] }, { fps: 0 }, { samples: 0 }, { color: 'x' }]) {
    makeProject(dir, {}, video);
    assert.equal(cbvCode(['check', '--dir', dir], env), 2, JSON.stringify(video));
  }
});
// 도움말은 마지막 줄이 JSON 이 아니라 끝 코드만 봄
function cbvCode(args, env) {
  try { return cbv(args, { env }).code; } catch { return args[0] === '--help' ? 0 : 2; }
}

test('still: 기본 6장을 낮은 품질로, --at 은 그 시각, --zoom 은 자른 자리를 넘김', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  assert.equal(cbv(['still', '--dir', dir, '--shot', '1'], { env }).code, 0);
  const row = readLog(env).find((x) => x.do === 'draw');
  assert.deepEqual([row.frames, row.samples], [[0, 1, 3, 4, 6, 7], 2]);
  const r = cbv(['still', '--dir', dir, '--shot', '01-a', '--at', '0,0.5,9', '--zoom', '0.5,0.5,3'], { env });
  assert.deepEqual([r.last.sheets[0].at, path.basename(r.last.sheets[0].file)], [[0, 0.5, 0.88], 'still-01-a-zoom.png']);
  assert.equal(cbv(['still', '--dir', dir, '--shot', '1'], { env }).code, 0);
  assert.ok(fs.existsSync(path.join(dir, 'out', 'still-01-a-prev.png')), '앞 회차 그림이 남음');
});

test('check: 장면마다 카메라가 움직였는지 한 줄로 냄. 흠이 있어도 내고, 흠으로 세지 않음', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  fs.writeFileSync(path.join(dir, 'shots', '02-b.py'), plain(1, '# CAMERA {"turn":20.5,"shift":0.31,"zoom":1.4}'));
  const r = cbv(['check', '--dir', dir], { env });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^01-a: 카메라 움직이지 않음\n01-a: [^\n]*\n02-b: 카메라 움직임\(처음 장에서 가장 멀 때 방향 20\.5도, 자리 0\.31m, 배율 1\.4배\)\n02-b: [^\n]*\n걸린 것 없음$/m);
  assert.deepEqual(r.last.cameras.map((c) => c.shot), ['01-a', '02-b']);
  fs.writeFileSync(path.join(dir, 'shots', '02-b.py'), plain(1, '# FAULT'));
  const bad = cbv(['check', '--dir', dir], { env });
  assert.deepEqual([bad.code, bad.last.faults.length, bad.last.cameras[1].camera], [1, 1, '카메라 움직이지 않음']);
});

// 2026-12-28 세션: 공과 책상의 짝을 적지 않아 60mm 파묻혔는데 "겹침 검사 0건" 이라고 알림
test('check: 파고듦을 무엇끼리 보았는지 장면마다 한 줄로 냄. 0건이어도 내고, 흠이 있으면 JSON 에도 남음', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  const near = Array.from({ length: 10 }, (_, i) => `ball > p${i}`);
  fs.writeFileSync(path.join(dir, 'shots', '02-b.py'), plain(1, `# PAIRS ${JSON.stringify({ solid: ['ball > box'], near, stuck: { 'car > wheel': 12.5 }, open: ['ball > paper'] })}`));
  const r = cbv(['check', '--dir', dir], { env });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^01-a: 파고듦을 본 짝: SOLID 에 적은 0개\. 주인공에 닿을 만한 나머지 0개\. 그 밖의 짝은 보지 않음$/m);
  assert.match(r.out, /^02-b: 파고듦을 본 짝: SOLID 에 적은 1개\(ball > box\)\. 주인공에 닿을 만한 나머지 10개\(ball > p0, [^)]*ball > p7 외 2개\)\. 늘 붙은 채 파고든 것 1개\(car > wheel 12\.5mm\)\. 일부러 박은 부품이 아니면 고침\. 겉면이 열려 재지 못한 것 1개\(ball > paper\)\. 그 밖의 짝은 보지 않음$/m);
  fs.writeFileSync(path.join(dir, 'shots', '02-b.py'), plain(1, '# FAULT'));
  assert.match(cbv(['check', '--dir', dir], { env }).last.pairs[1].pairs, /^파고듦을 본 짝: /);
});

test('check: 걸리면 1 과 목록, 없으면 0. 장면 오류는 1 과 파일, 줄 번호', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  assert.equal(cbv(['check', '--dir', dir], { env }).code, 0);
  fs.writeFileSync(path.join(dir, 'shots', '02-b.py'), plain(1, '# FAULT'));
  const r = cbv(['check', '--dir', dir], { env });
  assert.deepEqual([r.code, r.last.faults.length, r.last.faults[0].shot], [1, 1, '02-b']);
  fs.writeFileSync(path.join(dir, 'shots', '02-b.py'), plain(1, '# BROKEN'));
  const e = cbv(['check', '--dir', dir], { env });
  assert.equal(e.code, 1);
  assert.match(e.err, /02-b\.py", line 7.*NameError/);
});

test('render: 상한에서 4 로 멈추고, 다시 부르면 빠진 장만 그려 0. 진행 줄에 그린 장, 전체, 남은 시간', (t) => {
  const root = tempDir(t);
  const [env, dir] = [{ ...fakePrograms(root), FAKE_MS: '800' }, two(root)];
  const first = cbv(['render', '--dir', dir, '--limit', '4'], { env });
  assert.equal(first.code, 4);
  assert.match(first.out, /장 0 \(0\.5초\) {2}이번에 1\/12, 남은 시간 약 \d+초/);
  const have = names(dir, '01-a').length;
  assert.ok(have > 0 && have < 8 && first.last.left === 12 - have, JSON.stringify(first.last));
  readLog(env);
  const next = cbv(['render', '--dir', dir], { env: { ...env, FAKE_MS: '0' } });
  assert.deepEqual([next.code, next.last.left, readLog(env).filter((x) => x.do === 'draw')[0].frames[0]], [0, 0, have]);
  fs.rmSync(path.join(dir, 'out', 'frames', '02-b', '00002.png'));
  assert.equal(cbv(['render', '--dir', dir, '--shot', '2', '--frames', '2'], { env }).code, 0);
  assert.deepEqual(readLog(env).filter((x) => x.do === 'draw').map((x) => x.frames), [[2]]);
});

// 2026-12-28 세션: 진행 줄의 45장과 완성 영상의 48장이 맞지 않는다고 보고함
test('render: 이미 그린 장과 이번에 그릴 장을 나눠 알리고, 끝에 전체 장 수를 찍음', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  const draw = (...args) => cbv(['render', '--dir', dir, ...args], { env });
  assert.equal(cbv(['time', '--dir', dir], { env }).code, 0);
  const r = draw();
  const [, whole, have, now] = r.out.match(/^(\d+)장 가운데 (\d+)장은 이미 그림.* 이번에 (\d+)장을 그림$/m).map(Number);
  assert.deepEqual([r.code, whole, have + now, r.last.frames], [0, 12, 12, 12]);
  assert.ok(have > 0 && r.out.includes(`이번에 ${now}/${now}, `) && /^다 그림\. 모두 12장$/m.test(r.out), r.out);
  assert.match(draw('--shot', '2', '--frames', '1').out, /^4장 가운데 3장은 이미 그림.* 이번에 1장을 그림$/m);
  assert.doesNotMatch(draw('--fresh').out, /이미 그림/);
});

test('render: 구간을 다시 그리다 상한에 멈추면 옛 장을 다 그린 것으로 세지 않음', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  cbv(['render', '--dir', dir], { env });
  fs.writeFileSync(path.join(dir, 'shots', '01-a.py'), plain(1, '# 고침'));
  const cut = cbv(['render', '--dir', dir, '--shot', '1', '--frames', '0-7', '--keep', '--limit', '4'], { env: { ...env, FAKE_MS: '800' } });
  assert.ok(cut.code === 4 && cut.last.left > 0, JSON.stringify(cut.last));
  assert.match(cut.err, /시간 상한에서 멈춤.*--fresh, --keep, --frames 를 빼고/);
  assert.equal(cbv(['render', '--dir', dir], { env }).code, 0);
  for (const n of names(dir, '01-a')) assert.match(fs.readFileSync(path.join(dir, 'out', 'frames', '01-a', n), 'utf8'), /고침/, n);
});

test('render: --fresh 가 상한에 멈춘 뒤 --fresh 를 빼고 부르면 끝까지 감. --frames 와는 함께 못 씀', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  cbv(['render', '--dir', dir], { env });
  fs.writeFileSync(path.join(dir, 'shots', '01-a.py'), plain(1, '# 고침'));
  const cut = cbv(['render', '--dir', dir, '--fresh', '--limit', '4'], { env: { ...env, FAKE_MS: '800' } });
  const have = names(dir, '01-a').length;
  assert.ok(cut.code === 4 && have > 0);
  readLog(env);
  assert.equal(cbv(['render', '--dir', dir], { env }).code, 0);
  assert.equal(readLog(env)[0].frames[0], have);
  assert.equal(cbv(['render', '--dir', dir, '--shot', '1', '--frames', '3', '--fresh'], { env }).code, 2);
  assert.equal(names(dir, '01-a').length, 8);
});

test('render: 고른 장을 다 그렸는데 다른 장이 남았으면 4 이고, 상한에서 멈췄다고 하지 않음', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  const r = cbv(['render', '--dir', dir, '--shot', '1', '--frames', '3'], { env });
  assert.deepEqual([r.code, r.last.left, /시간 상한/.test(r.err)], [4, 7, false]);
});

test('render: 깨진 장을 남은 장으로 세어 다시 그림', real, (t) => {
  const root = tempDir(t);
  const [env, dir] = [realFfmpeg(root), two(root)];
  const file = path.join(dir, 'out', 'frames', '01-a', '00003.png');
  const call = (name, ...more) => { const r = cbv([name, '--dir', dir, ...more], { env }); return [r.code, r.last.left ?? 0]; };
  const bake = () => call('bake', '--out', path.join(root, 'a.mp4'));
  assert.deepEqual(call('render'), [0, 0]);
  const good = fs.readFileSync(file);
  const bad = {
    '0바이트': Buffer.alloc(0), '1바이트': good.subarray(0, 1), '반쪽': good.subarray(0, good.length >> 1),
    '가운데가 0': Buffer.from(good).fill(0, good.length - 60, good.length - 30), '다른 크기': png(100, 100),
  };
  for (const [why, bytes] of Object.entries(bad)) {
    fs.writeFileSync(file, bytes);
    assert.deepEqual(bake(), [4, 1], why);
    readLog(env);
    assert.deepEqual(call('render'), [0, 0], why);
    assert.deepEqual(readLog(env).filter((x) => x.do === 'draw').map((x) => x.frames), [[3]], why);
    assert.deepEqual(bake(), [0, 0], why);
  }
});

test('render: 방금 그린 장이 깨져 있으면 남은 장으로 되풀이하지 않고 1', (t) => {
  const root = tempDir(t);
  const [env, dir] = [{ ...fakePrograms(root), FAKE_HALF: '1' }, two(root)];
  const r = cbv(['render', '--dir', dir, '--shot', '2'], { env });
  assert.deepEqual([r.code, r.last.broken], [1, [0, 1, 2, 3]]);
  assert.match(r.err, /방금 그린 장이 깨져 있음: 0, 1, 2, 3\. 디스크/);
});

test('장 확인: 같은 장은 한 번만 읽고 바뀐 장은 다시 읽음. 확인하는 동안 다른 일이 밀리지 않음', async (t) => {
  const p = openProject(two(tempDir(t)));
  const [shot] = p.shots;
  const [w, h] = p.video.size.map((x) => x + 2 * PAD);
  const put = (n, bytes) => fs.writeFileSync(path.join(frameDir(p, shot), frameName(n)), bytes);
  fs.mkdirSync(frameDir(p, shot), { recursive: true });
  for (let n = 0; n < 8; n += 1) put(n, png(w, h, n));
  const { readFile } = fs.promises;
  t.after(() => { fs.promises.readFile = readFile; });
  let [reads, turns, busy] = [0, 0, true];
  fs.promises.readFile = (...a) => { reads += 1; return readFile(...a); };
  const other = () => { turns += 1; if (busy) setImmediate(other); };
  setImmediate(other);
  assert.deepEqual(await wholeFrames(p, shot), [0, 1, 2, 3, 4, 5, 6, 7]);
  busy = false;
  assert.ok(turns >= 8, '장마다 한 번은 다른 일에 차례를 줌: ' + turns);
  put(3, png(100, 100));
  assert.deepEqual([await wholeFrames(p, shot), reads], [[0, 1, 2, 4, 5, 6, 7], 9]);
});

test('still, bake: 경로에 %d 가 있어도 그 이름으로 만듦', real, (t) => {
  const root = tempDir(t);
  const [env, dir] = [realFfmpeg(root), makeProject(path.join(root, '100%d점'), { '01-a': plain(1) })];
  const still = cbv(['still', '--dir', dir], { env });
  assert.deepEqual([still.code, fs.existsSync(still.last.sheets[0].file)], [0, true], still.err);
  assert.equal(cbv(['render', '--dir', dir], { env }).code, 0);
  const at = path.join(dir, '새 폴더');
  const r = cbv(['bake', '--dir', dir, '--out', path.join(at, 'a%d.mp4')], { env });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([r.last.file, r.last.poster, r.last.sheet].map((f) => path.basename(f)), ['a%d.mp4', 'a%d.png', 'a%d-sheet.png']);
  assert.deepEqual(fs.readdirSync(at).sort(), ['a%d-sheet.png', 'a%d.mp4', 'a%d.mp4.json', 'a%d.png']);
});

test('verify: 구운 뒤에 바뀐 영상이면 changedAfterBake. 기록이 없는 영상은 아님', real, (t) => {
  const root = tempDir(t);
  const [env, dir] = [realFfmpeg(root), makeProject(path.join(root, 'v'), { '01-a': plain(1) })];
  const [out, other] = [path.join(root, 'a.mp4'), path.join(root, 'b.mp4')];
  cbv(['render', '--dir', dir], { env });
  assert.equal(cbv(['bake', '--dir', dir, '--out', out], { env }).code, 0);
  const see = (file) => { const r = cbv(['verify', file], { env }); return [r.code, r.last.judgedCuts, r.last.changedAfterBake]; };
  assert.deepEqual(see(out), [0, true, false]);
  fs.copyFileSync(out, other);
  assert.deepEqual(see(other), [0, false, false]);
  fs.appendFileSync(out, 'x');
  assert.deepEqual(see(out), [0, false, true]);
  fs.truncateSync(out, fs.statSync(out).size >> 1);
  assert.deepEqual(see(out), [1, false, true], '잘린 영상에서도 알림');
});

test('render: 장면을 줄이고 --keep 하면 넘치는 옛 장을 지움', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  cbv(['render', '--dir', dir], { env });
  fs.writeFileSync(path.join(dir, 'shots', '01-a.py'), plain(0.5));
  assert.equal(cbv(['render', '--dir', dir, '--keep'], { env }).code, 0);
  assert.deepEqual(names(dir, '01-a'), ['00000.png', '00001.png', '00002.png', '00003.png']);
});

test('장면 이름: 번호 순서로 잇고, 규칙에 맞지 않는 이름은 빼지 않고 2', (t) => {
  const root = tempDir(t);
  const env = fakePrograms(root);
  const dir = makeProject(path.join(root, 'v'), { '1-a': plain(1), '10-c': plain(1), '2-b': plain(1) });
  cbv(['check', '--dir', dir], { env });
  assert.deepEqual(readLog(env).map((x) => x.shot), ['1-a.py', '2-b.py', '10-c.py']);
  fs.writeFileSync(path.join(dir, 'shots', '03 컵.py'), plain(1));
  const r = cbv(['check', '--dir', dir], { env });
  assert.equal(r.code, 2);
  assert.match(r.err, /03 컵\.py.*번호로 시작하지 않는 이름/);
  fs.renameSync(path.join(dir, 'shots', '03 컵.py'), path.join(dir, 'shots', '03-컵.py'.normalize('NFD')));
  assert.equal(cbv(['check', '--dir', dir, '--shot', '03-컵'], { env }).code, 0, '자모가 풀린 이름도 같은 이름');
});

test('bake: 설정 파일과 남의 파일을 덮지 않음', real, (t) => {
  const root = tempDir(t);
  const [env, dir] = [realFfmpeg(root), two(root)];
  cbv(['render', '--dir', dir], { env });
  const setup = fs.readFileSync(path.join(dir, 'video.json'), 'utf8');
  const bake = (name) => cbv(['bake', '--dir', dir, '--out', path.join(dir, name)], { env });
  assert.equal(bake('video.mp4').code, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'video.json'), 'utf8'), setup);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'video.mp4.json'), 'utf8')).frames, 12);
  assert.equal(bake('video.mp4').code, 0, '전에 구운 것은 다시 구움');
  fs.writeFileSync(path.join(dir, 'mine.png'), '내 그림');
  const r = bake('mine.mp4');
  assert.deepEqual([r.code, fs.readFileSync(path.join(dir, 'mine.png'), 'utf8')], [2, '내 그림']);
  assert.match(r.err, /덮지 않음.*mine\.png/);
  fs.appendFileSync(path.join(dir, 'video.mp4'), '소리를 넣음');
  const e = bake('video.mp4');
  assert.deepEqual([e.code, /소리를 넣음/.test(fs.readFileSync(path.join(dir, 'video.mp4'), 'utf8'))], [2, true]);
});

// 한 번 구운 폴더. again 은 그림이 달라지게 다시 그린 뒤 부름
const BAKED = ['a-sheet.png', 'a.mp4', 'a.mp4.json', 'a.png'];
function bakedOnce(t, guard) {
  const root = tempDir(t);
  const [env, dir, at] = [realFfmpeg(root, guard), makeProject(path.join(root, 'v'), { '01-a': plain(0.5) }), path.join(root, '완성')];
  const see = () => Object.fromEntries(BAKED.map((n) => [n, crypto.createHash('sha256').update(fs.readFileSync(path.join(at, n))).digest('hex')]));
  const bake = (more = {}, tool) => cbv(['bake', '--dir', dir, '--out', path.join(at, 'a.mp4')], { env: { ...env, ...more }, tool });
  let shift = 0;
  const redraw = () => assert.equal(cbv(['render', '--dir', dir, '--fresh'], { env: { ...env, FAKE_SHIFT: String(shift += 20) } }).code, 0);
  redraw();
  assert.equal(bake().code, 0);
  assert.deepEqual(fs.readdirSync(at).sort(), BAKED);
  return { root, env, dir, at, see, bake, redraw };
}
// 이름을 바꾸는 순간에 끼어드는 도구. body 는 done(이미 바꾼 파일 수)과 to 를 봄
function onRename(root, name, body) {
  return wrapped(root, name, `const rename = fs.renameSync;
let done = 0;
fs.renameSync = (from, to) => {
  if (!/\\.(mp4|png)$/.test(to)) return rename(from, to);
  ${body}
  rename(from, to);
  done += 1;
};`);
}

test('bake: 사용자가 바꾼 대표 그림과 모음 그림을 덮지 않음', real, (t) => {
  const { at, see, bake, redraw } = bakedOnce(t);
  redraw();
  for (const name of ['a.png', 'a-sheet.png']) {
    const file = path.join(at, name);
    const made = fs.readFileSync(file);
    fs.writeFileSync(file, '내 그림');
    const before = see();
    const r = bake();
    assert.deepEqual([r.code, r.err.includes(file), fs.readFileSync(file, 'utf8')], [2, true, '내 그림'], r.err);
    assert.deepEqual([see(), fs.readdirSync(at).sort()], [before, BAKED]);
    fs.writeFileSync(file, made);
  }
  assert.equal(bake().code, 0);
});

test('bake: 굽는 동안 사용자가 바꾼 파일도 덮지 않음', real, (t) => {
  // 영상을 검사하는 때에 사용자가 대표 그림을 고침
  const { at, see, bake, redraw } = bakedOnce(t, "if (process.env.EDIT && args.includes('rawvideo')) fs.writeFileSync(process.env.EDIT, '내 그림');");
  redraw();
  const { 'a.png': _, ...before } = see();
  const file = path.join(at, 'a.png');
  const r = bake({ EDIT: file });
  assert.deepEqual([r.code, r.err.includes(file), fs.readFileSync(file, 'utf8')], [2, true, '내 그림'], r.err);
  const { 'a.png': __, ...after } = see();
  assert.deepEqual([after, fs.readdirSync(at).sort()], [before, BAKED]);
});

test('bake: 쓸 수 없는 자리는 장면의 흠(1)이 아니라 2', real, (t) => {
  // 권한은 운영체제와 계정마다 달라, 도구와 ffmpeg 가 모두 거절당하는 것으로 흉내 냄
  const { root, at, bake } = bakedOnce(t, "if (process.env.DENY && /\\.mp4$/.test(args[args.length - 1])) { console.error('Permission denied'); process.exit(1); }");
  const tool = wrapped(root, 'deny', `const write = fs.writeFileSync;
fs.writeFileSync = (f, ...a) => {
  if (/\\.part\\.mp4$/.test(f)) throw Object.assign(new Error('EACCES: permission denied, open ' + f), { code: 'EACCES', errno: -13 });
  return write(f, ...a);
};`);
  const r = bake({ DENY: '1' }, tool);
  assert.deepEqual([r.code, /파일을 읽거나 쓰지 못함: EACCES/.test(r.err), fs.readdirSync(at).sort()], [2, true, BAKED], r.err);
});

test('bake: 결과 자리가 링크이면 링크를 두고 가리키는 파일을 바꿈', real, (t) => {
  const { root, at, bake, redraw } = bakedOnce(t);
  const [link, far] = [path.join(at, 'a.mp4'), path.join(root, '다른 자리')];
  const file = path.join(far, '진짜.mp4');
  fs.mkdirSync(far);
  fs.renameSync(link, file);
  fs.symlinkSync(file, link, 'file');
  const before = fs.readFileSync(file);
  redraw();
  const stale = path.join(far, '진짜.mp4.0123456789ab.part.mp4'); // 끊긴 굽기가 링크 너머에 남긴 것
  fs.writeFileSync(stale, '');
  fs.utimesSync(stale, new Date(0), new Date(0));
  const r = bake();
  assert.deepEqual([r.code, fs.lstatSync(link).isSymbolicLink(), before.equals(fs.readFileSync(file))], [0, true, false], r.err);
  assert.deepEqual([fs.readdirSync(at).sort(), fs.readdirSync(far)], [BAKED, ['진짜.mp4']]);
});

test('bake: 실패하면 옛 완성본이 그대로', real, (t) => {
  // 디스크가 찬 것처럼 반쪽만 쓰고 끝나는 ffmpeg. FAIL_ON 이 든 부름에서만
  const { at, see, bake, redraw } = bakedOnce(t, `if (process.env.FAIL_ON && args.join(' ').includes(process.env.FAIL_ON)) {
    if (args[args.length - 1] !== '-') fs.writeFileSync(args[args.length - 1], 'half');
    console.error('No space left on device');
    process.exit(1);
  }`);
  redraw();
  const before = see();
  for (const where of ['libx264', '-update 1', 'tile=', 'rawvideo']) {
    const r = bake({ FAIL_ON: where });
    assert.deepEqual([r.code, /No space left on device/.test(r.err)], [1, true], where + r.err);
    assert.deepEqual([see(), fs.readdirSync(at).sort()], [before, BAKED], where);
  }
  assert.equal(bake().code, 0);
  const after = see();
  assert.ok(BAKED.every((n) => after[n] !== before[n]), '고친 뒤에는 네 파일이 모두 새것');
});

test('bake: 흠이 있으면 새 파일로 바꾸고 1', real, (t) => {
  const { dir, see, bake } = bakedOnce(t);
  const before = see();
  fs.writeFileSync(path.join(dir, 'out', 'frames', '01-a', '00002.png'), png(192 + 2 * PAD, 108 + 2 * PAD, 0, '', 0));
  const r = bake();
  assert.deepEqual([r.code, path.basename(r.last.sheet)], [1, 'a-sheet.png'], r.out);
  assert.match(r.last.faults.join(), /검은 장: 2/);
  assert.notEqual(see()['a.mp4'], before['a.mp4']);
});

// 2026-12-28 세션: 고르게 뽑은 12장에 없는 장이 깨졌는데 아무도 보지 못함
test('bake: 한 장만 다른 곳을 1 로 알리고 그 장을 모음 그림에 넣음. 다시 그리면 0', real, (t) => {
  const root = tempDir(t);
  const [env, dir] = [realFfmpeg(root), makeProject(path.join(root, 'v'), { '01-a': plain(4) })];
  const bake = () => cbv(['bake', '--dir', dir, '--out', path.join(root, 'a.mp4')], { env });
  assert.equal(cbv(['render', '--dir', dir], { env }).code, 0);
  const even = [0, 3, 6, 8, 11, 14, 17, 20, 23, 25, 28, 31];
  const good = bake();
  assert.deepEqual([good.code, good.last.shown, good.last.odd], [0, even, []], good.err);
  assert.match(good.out, /모음 그림 .*a-sheet\.png \(32장 가운데 12장: 0, 3, /);
  const [frame, spoiled] = [path.join(dir, 'out', 'frames', '01-a', '00016.png'), path.join(root, 'b.png')];
  assert.equal(spawnSync(findProgram('ffmpeg'), ['-v', 'error', '-i', frame, '-vf', 'drawbox=x=150:y=20:w=12:h=12:color=black:t=fill', spoiled]).status, 0);
  fs.copyFileSync(spoiled, frame);
  const r = bake();
  assert.deepEqual([r.code, r.last.faults, r.last.shown], [1, ['한 장만 다른 곳: 16'], [...even, 16].sort((a, b) => a - b)]);
  assert.equal(cbv(['render', '--dir', dir, '--shot', '1', '--frames', '16'], { env }).code, 0);
  assert.equal(bake().code, 0);
});

test('bake: 남의 기록 파일을 덮지 않음', real, (t) => {
  const { at, bake, dir, env } = bakedOnce(t);
  for (const text of ['{"my": 1}', 'null', '내 메모', '{"made": {}, "before": {}}', '{"tool": "other", "made": {}, "before": {}}']) {
    const mine = path.join(at, 'b.mp4.json');
    fs.writeFileSync(mine, text);
    const r = cbv(['bake', '--dir', dir, '--out', path.join(at, 'b.mp4')], { env });
    assert.deepEqual([r.code, r.err.includes(mine), fs.readFileSync(mine, 'utf8')], [2, true, text]);
    fs.rmSync(mine);
  }
  assert.deepEqual(fs.readdirSync(at).sort(), BAKED);
  assert.equal(bake().code, 0);
});

test('bake: 이름을 바꾸다 끊겨도 다시 구워짐. 남은 임시 파일은 한 시간 뒤의 굽기가 치움', real, (t) => {
  const { root, at, see, bake, redraw } = bakedOnce(t);
  const parts = () => fs.readdirSync(at).filter((n) => n.includes('.part.')).map((n) => path.join(at, n));
  for (const n of [0, 1]) {
    redraw();
    const before = see();
    const tool = onRename(root, 'kill-' + n, `if (done === ${n}) process.kill(process.pid, 'SIGKILL');`);
    const cut = spawnSync(process.execPath, [tool, 'bake', '--dir', path.join(root, 'v'), '--out', path.join(at, 'a.mp4')], { env: { ...process.env, ...realFfmpeg(root) } });
    assert.notEqual(cut.status, 0);
    const after = see();
    assert.deepEqual(['a.mp4', 'a.png', 'a-sheet.png'].map((x) => after[x] !== before[x]), [n > 0, false, false]);
    assert.equal(parts().length, [3, 5][n], '앞 회차의 3개는 아직 남아 있음');
    const old = new Date(Date.now() - 2 * 3600e3);
    if (n) parts().forEach((f) => fs.utimesSync(f, old, old));
    const r = bake();
    assert.deepEqual([r.code, r.last.judgedCuts, parts().length], [0, true, n ? 0 : 3], r.err);
    const now = see();
    assert.ok(['a.mp4', 'a.png', 'a-sheet.png'].every((x) => now[x] !== before[x]));
  }
  assert.deepEqual(fs.readdirSync(at).sort(), BAKED);
});

test('bake: 다른 프로그램이 열어 둔 파일을 바꾸지 못하면 2 이고 옛 완성본이 그대로', real, (t) => {
  const { root, env, at, see, bake, redraw } = bakedOnce(t);
  redraw();
  const { 'a.mp4.json': _, ...before } = see();
  const r = bake({}, onRename(root, 'locked', "throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });"));
  assert.deepEqual([r.code, /a\.mp4 \(EPERM\).*연 프로그램을 닫고/.test(r.err)], [2, true], r.err);
  const { 'a.mp4.json': __, ...after } = see();
  assert.deepEqual([after, fs.readdirSync(at).sort()], [before, BAKED]);
  const seen = cbv(['verify', path.join(at, 'a.mp4')], { env });
  assert.deepEqual([seen.code, seen.last.judgedCuts, seen.last.changedAfterBake], [0, false, false], seen.err);
  assert.match(seen.out, /다시 굽다가 바꾸지 못하고 남은 옛 영상임/);
  assert.doesNotMatch(seen.out, /구운 뒤에 바뀐/);
  assert.equal(bake().code, 0);
});

test('바뀜: 고친 장면만 2, 다른 장면은 그대로 0. --fresh 는 다시, --keep 은 그대로', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  cbv(['render', '--dir', dir], { env });
  const old = fs.readFileSync(path.join(dir, 'out', 'frames', '01-a', '00000.png'), 'utf8');
  fs.writeFileSync(path.join(dir, 'shots', '01-a.py'), plain(1, '# 고침'));
  const r = cbv(['render', '--dir', dir], { env });
  assert.deepEqual([r.code, r.last.changed], [2, ['01-a']]);
  assert.equal(cbv(['bake', '--dir', dir, '--out', path.join(dir, 'a.mp4')], { env }).code, 2);
  readLog(env);
  assert.equal(cbv(['render', '--dir', dir, '--shot', '2'], { env }).code, 0);
  assert.deepEqual(readLog(env), []);
  // time 을 먼저 불러도 옛 장이 새 장으로 남지 않음
  assert.equal(cbv(['time', '--dir', dir], { env }).code, 2);
  assert.equal(cbv(['render', '--dir', dir], { env }).code, 2);
  assert.equal(cbv(['render', '--dir', dir, '--shot', '1', '--fresh'], { env }).code, 0);
  assert.notEqual(fs.readFileSync(path.join(dir, 'out', 'frames', '01-a', '00000.png'), 'utf8'), old);
  assert.equal(cbv(['render', '--dir', dir], { env }).code, 0);
});

test('바뀜: 부품, 보조 파일, 표본은 모든 장면이 2. --keep 은 그린 장을 그대로 씀', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  cbv(['render', '--dir', dir], { env });
  const touch = [() => fs.appendFileSync(path.join(dir, 'kit', 'parts.py'), '\n# x\n'), () => fs.writeFileSync(path.join(dir, 'shots', 'helper.py'), 'x = 1\n'),
    () => makeProject(dir, {}, { samples: 9 })];
  for (const change of touch) {
    change();
    const r = cbv(['render', '--dir', dir], { env });
    assert.deepEqual([r.code, r.last.changed], [2, ['01-a', '02-b']]);
    readLog(env);
    assert.equal(cbv(['render', '--dir', dir, '--keep'], { env }).code, 0);
    assert.deepEqual(readLog(env).filter((x) => x.do === 'draw'), []);
  }
});

test('바뀜: 크기나 fps 가 다르면 --keep 도 2', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  cbv(['render', '--dir', dir], { env });
  readLog(env);
  for (const video of [{ size: [108, 192] }, { fps: 12 }]) {
    makeProject(dir, {}, video);
    for (const more of [[], ['--keep'], ['--keep', '--shot', '1', '--frames', '0-1']]) {
      const r = cbv(['render', '--dir', dir, ...more], { env });
      assert.deepEqual([r.code, r.last.changed.includes('01-a'), /--fresh/.test(r.err), /쓰려면 --keep/.test(r.err)], [2, true, true, false], r.err);
    }
    assert.equal(cbv(['time', '--dir', dir, '--keep'], { env }).code, 2);
    assert.deepEqual([readLog(env).filter((x) => x.do === 'draw'), names(dir, '01-a').length], [[], 8], '그린 장은 그대로 둠');
  }
  assert.equal(cbv(['render', '--dir', dir, '--fresh'], { env }).code, 0);
  assert.equal(names(dir, '01-a').length, 12);
});

test('time: 장면마다 세 장만 그려 어림하고, 그 장을 render 가 다시 씀', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  const r = cbv(['time', '--dir', dir], { env });
  assert.deepEqual([r.code, r.last.seconds, names(dir, '01-a')], [0, 3, ['00000.png', '00004.png', '00006.png']]);
  readLog(env);
  cbv(['render', '--dir', dir], { env });
  assert.deepEqual(readLog(env)[0].frames, [1, 2, 3, 5, 7]);
  assert.equal(cbv(['time', '--dir', dir], { env }).last.seconds, 0);
});

// 2026-12-27 세션: plan.md 에 적은 나뭇결과 다리가 그림에 없는데 "나무 결이 있는 갈색 책상" 이라고 답함
test('time: plan.md 의 특징을 시안에서 찾았다고 적기 전에는 그리지 않고 1. still 이 찾을 특징을 하나씩 알림', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  const plan = path.join(dir, 'plan.md');
  const time = () => cbv(['time', '--dir', dir], { env });
  for (const [from, to] of [['있음: 아래쪽', '없음'], ['있음: 아래쪽', ''], ['있음: 아래쪽', '있음'], ['있음: 아래쪽', '있음:']]) {
    fs.writeFileSync(plan, PLAN.replace(from, to));
    const r = time();
    assert.deepEqual([r.code, r.last.unseen], [1, ['책상: 다리 4개']], to);
  }
  const still = cbv(['still', '--dir', dir, '--shot', '1'], { env });
  assert.match(still.out, /특징을 하나씩 찾아[^\n]*\n- 책상: 다리 4개 {2}\(지금 적힌 것: 있음:\)\n- 공: 구를 때 도는 점 /);
  for (const text of [PLAN.replace(/\| 상자.*\n/, ''), PLAN.replace('닫힌 뚜껑', ''), '- 알아볼 특징: 갈색 책상, 주황 공, 파란 상자\n', fs.readFileSync(path.join(HERE, 'starter', 'plan.md'), 'utf8')]) {
    fs.writeFileSync(plan, text);
    assert.match(time().err, /특징이 3개 이상/);
  }
  fs.rmSync(plan);
  assert.match(time().err, /특징이 3개 이상/);
  assert.ok(!fs.existsSync(path.join(dir, 'out', 'frames')), '그린 장이 없음');
  fs.writeFileSync(plan, '# 장면표\r\n\r\n' + PLAN.replace(/\n/g, '\r\n') + '\r\n| 장면 | 초 |\r\n|---|---|\r\n| 01-a | 1 |\r\n');
  assert.equal(time().code, 0, '줄 끝이 CRLF 이고 뒤에 다른 표가 있어도 됨');
});

// 2026-12-28 세션: 다리 없는 판을 "나무 책상" 이라 하고, 특징은 시안을 한 번 그린 뒤 그림에 있는 것만 적음
test('still: 물건마다 알아볼 특징을 plan.md 에 적기 전에는 그리지 않고 1', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  fs.copyFileSync(path.join(HERE, 'starter', 'plan.md'), path.join(dir, 'plan.md'));
  const r = cbv(['still', '--dir', dir], { env });
  assert.equal(r.code, 1);
  assert.match(r.err, /\| 물건 \| 알아볼 특징 \|[^\n]*3개 이상[^\n]*물건마다/);
  assert.deepEqual(readLog(env), [], '블렌더를 부르지 않음');
});

test('time: 장면마다 서로 다른 시안을 3번 보기 전에는 그리지 않고 1. 같은 그림은 다시 세지 않고, 채운 횟수는 줄지 않음', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  fs.rmSync(path.join(dir, 'out'), { recursive: true });
  const time = () => { const r = cbv(['time', '--dir', dir], { env }); return [r.code, r.last.short]; };
  const still = (...args) => { const r = cbv(['still', '--dir', dir, ...args], { env }); assert.equal(r.code, 0, r.err); return r.out; };
  const both = (a, b) => [1, [{ shot: '01-a', rounds: a }, { shot: '02-b', rounds: b }]];
  assert.deepEqual(time(), both(0, 0));
  still();
  assert.match(still(), /01-a: 시안 검토 1회\. 3회부터 time 이 됨\n02-b: 시안 검토 1회/);
  assert.deepEqual(time(), both(1, 1), '같은 그림');
  still('--zoom', '0.5,0.5,3');
  fs.appendFileSync(path.join(dir, 'shots', '01-a.py'), '# 고침\n');
  still('--shot', '1');
  assert.deepEqual(time(), [1, [{ shot: '02-b', rounds: 2 }]]);
  assert.ok(!fs.existsSync(path.join(dir, 'out', 'frames')), '그린 장이 없음');
  still('--shot', '2', '--at', '0.25');
  assert.deepEqual(time(), [0, undefined]);
  fs.appendFileSync(path.join(dir, 'shots', '02-b.py'), '# 사용자가 고쳐 달라 함\n');
  assert.equal(cbv(['time', '--dir', dir, '--fresh'], { env }).code, 0);
});

// 2026-12-27 세션: 첫 장 뒤의 "남은 시간 약 79초" 를 실제 렌더 시간으로 보고함. 실제는 약 40초
test('render: 끝에 이번 실행에 걸린 시간을 찍음. 상한에 멈춘 실행도', (t) => {
  const root = tempDir(t);
  const [env, dir] = [{ ...fakePrograms(root), FAKE_MS: '800' }, two(root)];
  for (const [args, code] of [[['--limit', '3'], 4], [[], 0]]) {
    const began = Date.now();
    const r = cbv(['render', '--dir', dir, ...args], { env });
    const whole = (Date.now() - began) / 1000;
    assert.equal(r.code, code);
    assert.ok(r.last.seconds >= 1 && r.last.seconds <= Math.ceil(whole), `${r.last.seconds} / ${whole}`);
    const [, min, sec] = r.out.match(/^이번 실행에 걸린 시간 (?:(\d+)분 )?(\d+)초$/m);
    assert.equal(Number(min || 0) * 60 + Number(sec), r.last.seconds);
  }
});

// 붙일 글의 줄들. 없으면 null. JSON 줄 바로 앞에 있고, 할 일은 JSON 의 마지막 칸
function pasted(r) {
  const [, text] = /\n\[보고에 그대로 붙임\]\n([^]*)\n\[붙일 글 끝\]\n\{[^\n]*\n$/.exec('\n' + r.out) || [];
  if (text !== undefined) assert.equal(Object.keys(r.last).pop(), 'next');
  return text === undefined ? null : text.split('\n');
}

// 2026-12-28 세션: 첫 답이 장면표를 plan.md 링크로 대신함
test('time: 장면표, 시안의 경로, 어림한 시간을 붙일 글로 냄. 장면표가 비면 그리지 않고 1', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  const plan = path.join(dir, 'plan.md');
  const time = () => cbv(['time', '--dir', dir], { env });
  for (const text of [PLAN.split('\n| 장면')[0], PLAN.replace(/\| 02-b.*/, '| 02-b | 0.5 |  |  |  |')]) {
    fs.writeFileSync(plan, text);
    const r = time();
    assert.deepEqual([r.code, pasted(r)], [1, null]);
    assert.match(r.err, /채운 줄이 [01]개이고 장면은 2개/);
  }
  assert.ok(!fs.existsSync(path.join(dir, 'out', 'frames')), '그린 장이 없음');
  fs.writeFileSync(plan, PLAN.replace(/\n/g, '\r\n'));
  const r = time();
  const table = PLAN.trim().split('\n').slice(-4);
  const at = (n) => `시안 ${n}: ${path.join(dir, 'out', `still-${n}.png`)}`;
  assert.deepEqual(pasted(r), ['장면표', '', ...table, '', at('01-a'), at('02-b'), '어림한 렌더 시간: 약 3초(지금 부하로 잰 값)']);
  assert.match(r.last.next, /^01-a, 02-b 의 전체 시안이 지금 장면의 것이 아님\. still 을 --zoom 없이/);
  for (const args of [['--zoom', '0.5,0.5,2'], ['--shot', '1']]) cbv(['still', '--dir', dir, ...args], { env });
  assert.match(time().last.next, /^02-b 의 전체 시안이/);
  cbv(['still', '--dir', dir], { env });
  assert.match(time().last.next, /^\[보고에 그대로 붙임\] 과/);
});

// 2026-12-28 세션: check 가 SOLID 3쌍과 나머지 7쌍을 보았는데 "그 밖의 물체 쌍은 확인하지 않았습니다" 라고 보고함
test('bake, verify: 파일, 걸린 시간, 카메라, 본 짝, 본 장을 붙일 글로 냄', real, (t) => {
  const root = tempDir(t);
  const [env, dir, out] = [realFfmpeg(root), two(root), path.join(root, '완성.mp4')];
  const pairs = { solid: ['ball > desk'], near: ['desk > leg', 'ball > wall'], stuck: { 'desk > leg': 15 }, open: [] };
  fs.writeFileSync(path.join(dir, 'shots', '02-b.py'), plain(1, `# PAIRS ${JSON.stringify(pairs)}`));
  const bake = () => { const r = cbv(['bake', '--dir', dir, '--out', out], { env }); assert.equal(r.code, 0, r.err); return r; };
  cbv(['render', '--dir', dir], { env });
  const early = bake();
  assert.match(early.last.next, /^먼저 check 를 부르고 bake 를 다시 부름\(지금 장면으로 보지 않은 것: 01-a, 02-b\)/);
  assert.ok(pasted(early).includes('02-b: 이 장면으로 check 를 돌리지 않아 카메라와 겹침을 보지 않음'));
  for (const n of ['1', '2']) cbv(['check', '--dir', dir, '--shot', n], { env });
  const r = bake();
  const [film, poster, facts, spent, ...rest] = pasted(r);
  assert.deepEqual([film, poster], [`영상: ${out}`, `대표 그림: ${path.join(root, '완성.png')}`]);
  assert.match(facts, /^길이 2\.00초, 192x108, 초당 8장, \d+KB$/);
  assert.match(spent, /^렌더에 걸린 시간: \d+초\(render 1번의 합\. 어림할 때 그린 장의 시간은 뺌\)$/);
  assert.deepEqual(rest, [
    '01-a: 카메라 움직이지 않음',
    '01-a: 파고듦을 본 짝: 장면 파일에 적은 0개. 주인공에 닿을 만한 나머지 0개. 그 밖의 짝은 보지 않음',
    '02-b: 카메라 움직이지 않음',
    '02-b: 파고듦을 본 짝: 장면 파일에 적은 1개(ball > desk). 주인공에 닿을 만한 나머지 2개(desk > leg, ball > wall). 늘 붙은 채 파고든 것 1개(desk > leg 15mm). 그 밖의 짝은 보지 않음',
    '눈으로 본 장: 16장 가운데 모음 그림에 든 12장. 나머지 4장은 보지 않음',
  ]);
  assert.match(r.last.next, /^모음 그림을 열어/);
  assert.deepEqual(pasted(cbv(['verify', out], { env })), pasted(r), 'verify 도 같은 글');
  const record = JSON.parse(fs.readFileSync(out + '.json', 'utf8'));
  fs.writeFileSync(out + '.json', JSON.stringify({ ...record, facts: undefined }));
  assert.equal(pasted(cbv(['verify', out], { env })), null, '옛 판의 기록');
  fs.appendFileSync(out, 'x');
  fs.writeFileSync(out + '.json', JSON.stringify(record));
  assert.equal(pasted(cbv(['verify', out], { env })), null, '구운 뒤에 바뀐 영상');
});

test('check: 걸린 채 구우면 남은 흠도 붙일 글에 있음. 모든 장이 모음 그림에 들면 보지 않은 장이 없음', real, (t) => {
  const root = tempDir(t);
  const [env, dir] = [realFfmpeg(root), makeProject(path.join(root, 'v'), { '01-a': plain(1, '# FAULT') })];
  cbv(['render', '--dir', dir], { env });
  assert.equal(cbv(['check', '--dir', dir], { env }).code, 1);
  const lines = pasted(cbv(['bake', '--dir', dir, '--out', path.join(root, 'a.mp4')], { env }));
  assert.deepEqual(lines.slice(-2), ['01-a: 고치지 않고 남은 흠: 튐 box 20% (0.5초)', '눈으로 본 장: 8장 가운데 모음 그림에 든 8장. 보지 않은 장 없음']);
});

test('render: 걸린 시간을 실행마다 더해 적고, 그린 장을 모두 지우면 새로 셈. 그릴 장이 없던 실행은 세지 않음', (t) => {
  const root = tempDir(t);
  const [env, dir] = [{ ...fakePrograms(root), FAKE_MS: '300' }, two(root)];
  const spent = () => JSON.parse(fs.readFileSync(path.join(dir, 'out', 'render-time.json'), 'utf8'));
  const render = (...args) => cbv(['render', '--dir', dir, ...args], { env }).last.seconds;
  const first = render('--limit', '1');
  assert.equal(spent().runs, 1);
  assert.ok(Math.abs(spent().seconds - first) <= 1, `${spent().seconds} / ${first}`);
  const both = first + render();
  assert.equal(spent().runs, 2);
  assert.ok(Math.abs(spent().seconds - both) <= 1.1, `${spent().seconds} / ${both}`);
  render();
  assert.equal(spent().runs, 2);
  render('--fresh');
  assert.equal(spent().runs, 1);
});

test('bake: 그릴 장이 남으면 4', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  assert.equal(cbv(['bake', '--dir', dir, '--out', path.join(dir, 'a.mp4')], { env }).code, 4);
  cbv(['render', '--dir', dir], { env });
  fs.rmSync(path.join(dir, 'out', 'frames', '01-a', '00003.png'));
  assert.equal(cbv(['bake', '--dir', dir, '--out', path.join(dir, 'a.mp4')], { env }).last.left, 1);
});

// ---------- 지우기와 표지 ----------

test('한글 경로를 못 지우는 Node 에서도 --fresh 가 옛 장을 남기지 않음', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  const frames = () => ['01-a', '02-b'].flatMap((s) => names(dir, s).map((n) => path.join(dir, 'out', 'frames', s, n)));
  cbv(['render', '--dir', dir], { env });
  const old = new Date(Date.now() - 3600e3);
  frames().forEach((f) => fs.utimesSync(f, old, old));
  // Windows 의 Node 24.13.0 까지처럼 ASCII 밖 경로에서는 아무것도 지우지 않고 돌아옴
  const tool = wrapped(root, 'no-rm', 'const rm = fs.rmSync;\nfs.rmSync = (p, ...a) => (/[^\\x00-\\x7f]/.test(p) ? undefined : rm(p, ...a));');
  const r = cbv(['render', '--dir', dir, '--fresh'], { env, tool });
  assert.deepEqual([r.code, r.last.left, frames().length], [0, 0, 12], r.err);
  for (const f of frames()) assert.ok(fs.statSync(f).mtimeMs > old.getTime() + 60e3, '옛 장이 남음: ' + f);
  assert.deepEqual([fs.existsSync(path.join(dir, 'out', 'drawing.lock')), fs.readdirSync(path.join(dir, 'out', 'jobs'))], [false, []]);
});

test('render: 옛 장을 지우지 못하면 다 그렸다고 하지 않고 2', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  cbv(['render', '--dir', dir], { env });
  readLog(env);
  const tool = wrapped(root, 'no-unlink', 'const drop = fs.unlinkSync;\nfs.unlinkSync = (p) => (/\\.png$/.test(p) ? undefined : drop(p));');
  const r = cbv(['render', '--dir', dir, '--fresh'], { env, tool });
  assert.deepEqual([r.code, readLog(env).filter((x) => x.do === 'draw')], [2, []]);
  assert.match(r.err, /01-a: 옛 장을 지우지 못함: 0, 1, 2/);
});

const lockOf = (dir) => path.join(dir, 'out', 'drawing.lock');
function putLock(dir, text) {
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(lockOf(dir), text);
}
const traces = (dir) => fs.readdirSync(path.join(dir, 'out')).filter((n) => n.startsWith('drawing'));
// 시계를 열 배 빠르게. 표지를 지켜보는 20초가 2초, 갱신하는 5초가 0.5초
const FAST = `for (const k of ['setTimeout', 'setInterval']) {
  const real = globalThis[k];
  globalThis[k] = (f, ms, ...a) => real(f, ms / 10, ...a);
}
`;
const OWN_PID = 'fs.writeFileSync(process.env.LOCK, String(process.pid));\n';

test('표지: 갱신이 멈춘 것은 낡은 것, PID 가 자기와 같아도', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  putLock(dir, '');
  const t0 = Date.now();
  const r = cbv(['render', '--dir', dir], { env: { ...env, LOCK: lockOf(dir) }, tool: wrapped(root, 'own', OWN_PID + FAST) });
  assert.deepEqual([r.code, names(dir, '01-a').length, traces(dir)], [0, 8, []], r.err);
  assert.ok(Date.now() - t0 >= 2000, '지켜본 뒤에 치움');
});

test('표지: 갱신 중이면 PID 가 같아도, 보이지 않아도 2', async (t) => {
  const root = tempDir(t);
  const [env, dir] = [{ ...fakePrograms(root), LOCK: lockOf(two(root)) }, path.join(root, '내 영상')];
  const gone = String(spawnSync(process.execPath, ['-e', '']).pid);
  putLock(dir, gone);
  const beat = spawn(process.execPath, ['-e', 'setInterval(() => { const n = new Date(); fs.utimesSync(process.env.LOCK, n, n); }, 500)'], { env: { ...process.env, ...env }, stdio: 'ignore' });
  t.after(() => beat.kill());
  for (const [name, tool] of [['render', undefined], ['time', undefined], ['render', wrapped(root, 'own', OWN_PID)]]) {
    if (!tool) fs.writeFileSync(lockOf(dir), gone);
    const r = cbv([name, '--dir', dir], { env, tool });
    assert.deepEqual([r.code, /이미 그리는 중/.test(r.err), readLog(env), traces(dir)], [2, true, [], ['drawing.lock']], name + r.err);
  }
});

// 표지 하나를 두고 다투는 한쪽. 스레드가 달라, 한쪽을 세워 두어도 다른 쪽은 돎
const RIVAL = `
import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
const { claim } = await import(workerData.project);
let [slow, free] = ['', null];
const hold = (when, name, mine) => {
  const real = fs[name];
  fs[name] = (f, ...a) => { if (slow === when && mine.test(f)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); return real(f, ...a); };
};
// 낡았다고 판정한 뒤 치우기 앞. 그냥 지우거나 이름을 바꿔 치우는 방법도 여기서 늦어짐
hold('치우기', 'writeFileSync', /\\.taken$/);
hold('치우기', 'renameSync', /drawing\\.lock$/);
hold('치우기', 'rmSync', /drawing\\.lock$/);
// 표지를 다시 본 뒤 지우기 앞
hold('지우기', 'unlinkSync', /drawing\\.lock$/);
parentPort.on('message', async (m) => {
  if (m.free) { free(); parentPort.postMessage('freed'); return; }
  slow = m.slow;
  try { free = await claim({ out: workerData.out }, { watch: 300, beat: 30 }); parentPort.postMessage(0); } catch (e) { parentPort.postMessage(e.code); }
});
parentPort.postMessage('ready');
`;

test('표지: 낡은 표지에 둘이 함께 와도 하나만 얻음', async (t) => {
  const [root, dir] = [tempDir(t), tempDir(t)];
  const file = path.join(root, 'rival.mjs');
  fs.writeFileSync(file, RIVAL);
  const answer = (w) => new Promise((done) => { w.once('message', done); });
  const workerData = { out: path.join(dir, 'out'), project: pathToFileURL(path.join(HERE, 'project.mjs')).href };
  const rivals = [0, 1].map(() => new Worker(file, { workerData, stdout: true }));
  t.after(() => Promise.all(rivals.map((w) => w.terminate())));
  await Promise.all(rivals.map(answer));
  for (let i = 0; i < 20; i += 1) {
    putLock(dir, 'old-' + i);
    const ends = rivals.map(answer);
    rivals.forEach((w, k) => w.postMessage({ slow: k === i % 2 ? ['치우기', '지우기'][(i >> 1) % 2] : '' }));
    const got = await Promise.all(ends);
    assert.deepEqual([...got].sort(), [0, 2], i + '회');
    const winner = rivals[got.indexOf(0)];
    const freed = answer(winner);
    winner.postMessage({ free: true });
    await freed;
    assert.deepEqual(traces(dir), [], i + '회 뒤에 남은 것');
  }
});

test('표지: 치우다 끊긴 자리는 1분 안이면 2, 지난 것은 치우고 얻음', async (t) => {
  const p = openProject(two(tempDir(t)));
  const quick = { watch: 40, beat: 5000 };
  putLock(p.root, 'old');
  // 치우는 쪽이 만든 .taken 이 남은 자리
  const drop = fs.unlinkSync;
  t.after(() => { fs.unlinkSync = drop; });
  fs.unlinkSync = () => { throw new Error('끊김'); };
  await assert.rejects(claim(p, quick), /끊김/);
  fs.unlinkSync = drop;
  const taken = traces(p.root).find((n) => n.endsWith('.taken'));
  assert.equal(traces(p.root).length, 2);
  await assert.rejects(claim(p, quick), (e) => e.code === 2);
  const before = new Date(Date.now() - 61e3);
  fs.utimesSync(path.join(p.out, taken), before, before);
  (await claim(p, quick))();
  assert.deepEqual(traces(p.root), []);
});

test('render: 표지를 기다린 시간도 --limit 에 듦', (t) => {
  const root = tempDir(t);
  const [env, dir] = [{ ...fakePrograms(root), FAKE_MS: '200' }, makeProject(path.join(root, 'v'), { '01-a': plain(20) })];
  putLock(dir, 'old');
  const t0 = Date.now();
  const r = cbv(['render', '--dir', dir, '--limit', '25'], { env });
  const sec = (Date.now() - t0) / 1000;
  // 20초를 기다리고 남은 5초에 한 장 0.2초면 많아야 26장. 기다린 시간을 빼먹으면 125장까지 감
  const have = names(dir, '01-a').length;
  assert.ok(r.code === 4 && have > 0 && have <= 26, JSON.stringify([r.last, have]));
  assert.ok(sec > 20, sec + '초. 지켜본 뒤에 그림');
});

test('같은 폴더를 두 번 동시에 그리면 뒤의 것은 2 이고 먼저 것은 끝까지 감', async (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  const first = begin(['render', '--dir', dir], { ...env, FAKE_MS: '600' }, wrapped(root, 'fast', FAST));
  await until(() => /장 0/.test(first.got.out), '첫 장');
  for (const name of ['render', 'time']) {
    const r = cbv([name, '--dir', dir], { env });
    assert.deepEqual([r.code, /이미 그리는 중/.test(r.err)], [2, true], r.out);
  }
  assert.equal(first.child.exitCode, null, '먼저 것은 아직 그리는 중');
  const { code, err } = await first.done;
  assert.deepEqual([code, err, traces(dir)], [0, '', []]);
});

test('강제로 끊긴 실행이 남긴 표지는 치우고 이어 그림', async (t) => {
  const root = tempDir(t);
  const [env, dir, tool] = [fakePrograms(root), two(root), wrapped(root, 'fast', FAST)];
  const cut = begin(['render', '--dir', dir], { ...env, FAKE_MS: '300' });
  await until(() => /장 0/.test(cut.got.out), '첫 장');
  cut.child.kill('SIGKILL');
  await cut.done;
  assert.deepEqual(traces(dir), ['drawing.lock']);
  const r = cbv(['render', '--dir', dir], { env, tool });
  assert.deepEqual([r.code, names(dir, '01-a').length, traces(dir)], [0, 8, []], r.err);
});

test('표지: 그리는 동안 남의 것이 되면 블렌더를 멈추고 2. 남의 표지는 그대로 둠', async (t) => {
  const root = tempDir(t);
  const dir = makeProject(path.join(root, 'v'), { '01-a': plain(20) });
  // 다른 실행이 표지를 바꿔 쓴 때와, 누가 지운 때
  for (const [steal, stays] of [[() => fs.writeFileSync(lockOf(dir), 'other'), 'other'], [() => fs.unlinkSync(lockOf(dir)), null]]) {
    const run = begin(['render', '--dir', dir], { ...fakePrograms(root), FAKE_MS: '200' }, wrapped(root, 'fast', FAST));
    await until(() => /장 \d/.test(run.got.out), '첫 장');
    steal();
    const { code, err } = await run.done;
    assert.deepEqual([code, /다른 실행/.test(err)], [2, true], err);
    const have = names(dir, '01-a').length;
    await wait(500);
    assert.deepEqual([names(dir, '01-a').length, have < 160], [have, true], '블렌더가 멈춤');
    assert.equal(fs.existsSync(lockOf(dir)) ? fs.readFileSync(lockOf(dir), 'utf8') : null, stays);
    if (stays) fs.unlinkSync(lockOf(dir));
  }
});

test('출력을 받던 쪽이 먼저 닫혀도 남은 장을 다 그리고 끝 코드 0', async (t) => {
  const root = tempDir(t);
  const [env, dir] = [{ ...process.env, ...fakePrograms(root), FAKE_MS: '30' }, two(root)];
  const child = spawn(process.execPath, [path.join(HERE, 'cbv.mjs'), 'render', '--dir', dir], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.stdout.once('data', () => child.stdout.destroy());
  const code = await new Promise((done) => { child.on('close', done); });
  assert.deepEqual([code, err, names(dir, '01-a').length, names(dir, '02-b').length], [0, '', 8, 4]);
});

test('스레드: 환경 변수의 상한을 넘지 않는 수를 블렌더에 넘김', (t) => {
  const root = tempDir(t);
  const [env, dir] = [{ ...fakePrograms(root), CODEBASE_VIDEO_THREADS: '3' }, two(root)];
  cbv(['check', '--dir', dir, '--threads', '9'], { env });
  assert.deepEqual([...new Set(readLog(env).map((x) => `${x.threads} ${x.inOrder}`))], ['3 true']);
});

// ---------- 멈춤과 오류 알림 ----------

test('render: --limit 1 을 되풀이하면 끝남', (t) => {
  const root = tempDir(t);
  const [env, dir] = [{ ...fakePrograms(root), FAKE_MS: '700' }, makeProject(path.join(root, 'v'), { '01-a': plain(0.375), '02-b': plain(0.25) })];
  const left = [5];
  while (left[left.length - 1] > 0) {
    const r = cbv(['render', '--dir', dir, '--limit', '1'], { env });
    assert.deepEqual([r.code, r.last.left < left[left.length - 1]], [r.last.left ? 4 : 0, true], left.join() + r.err);
    left.push(r.last.left);
  }
  assert.ok(left.length > 2, '한 번에 다 그린 것이 아님: ' + left);
});

test('render: 남은 시간이 짧으면 다음 장면을 시작하지 않음', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), makeProject(path.join(root, 'v'), { '01-a': plain(0.125), '02-b': plain(0.125) })];
  // 장 수를 미리 세어 두고 장만 지움. 확인에 드는 시간이 짧아짐
  assert.equal(cbv(['render', '--dir', dir], { env }).code, 0);
  for (const shot of ['01-a', '02-b']) fs.unlinkSync(path.join(dir, 'out', 'frames', shot, '00000.png'));
  readLog(env);
  // 장면마다 준비 2초와 한 장 1초. 첫 장면 뒤에는 많아야 3초가 남아, 다음 장면을 시작하면 상한 6초를 넘김
  const slow = { ...env, FAKE_PREP: '2000', FAKE_MS: '1000' };
  const call = () => { const r = cbv(['render', '--dir', dir, '--limit', '6'], { env: slow }); return [r.code, r.last.left, readLog(env).map((x) => x.shot)]; };
  assert.deepEqual(call(), [4, 1, ['01-a.py']]);
  assert.deepEqual(call(), [0, 0, ['02-b.py']], '다시 부르면 남은 장면부터');
});

test('장 수가 0 인 장면은 모든 명령에서 1', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), makeProject(path.join(root, 'v'), { '01-a': plain(1), '02-b': plain(0.01) })];
  for (const name of ['still', 'check', 'time', 'render']) {
    const r = cbv([name, '--dir', dir], { env });
    assert.deepEqual([r.code, /02-b: .*SECONDS/.test(r.err)], [1, true], name + r.err);
  }
});

// 도는 도구를 멈춤. Windows 에는 신호가 없어, 도구 안에서 같은 사건을 일으킴(Ctrl-C 가 하는 일)
const WINDOWS = process.platform === 'win32' || process.env.CBV_TEST_STOP_INSIDE === '1';
const STOP_INSIDE = `setInterval(() => {
  const signal = fs.existsSync(process.env.STOP) && fs.readFileSync(process.env.STOP, 'utf8');
  if (signal) { fs.unlinkSync(process.env.STOP); process.emit(signal); }
}, 50).unref();`;
function beginStoppable(root, args, env) {
  const file = path.join(root, 'stop');
  const tool = begin(args, { ...env, STOP: file }, WINDOWS ? wrapped(root, 'stoppable', STOP_INSIDE) : undefined);
  return { ...tool, stop: (signal) => (WINDOWS ? fs.writeFileSync(file, signal) : tool.child.kill(signal)) };
}

test('멈춤: SIGTERM 은 4, 블렌더가 죽으면 신호 이름과 1', async (t) => {
  const root = tempDir(t);
  const [env, dir] = [{ ...fakePrograms(root), FAKE_MS: '300' }, two(root)];
  const dead = cbv(['render', '--dir', dir], { env: { ...env, FAKE_DIE: '1' } });
  assert.deepEqual([dead.code, /CBV FRAME/.test(dead.out + dead.err), traces(dir)], [1, false, []], dead.err);
  assert.match(dead.err, process.platform === 'win32' ? /01-a: .*끝 코드 1$/m : /01-a: .*SIGKILL.*메모리/);
  for (const [name, signal, want, more] of [['render', 'SIGTERM', 4], ['render', 'SIGINT', 4], ['time', 'SIGTERM', 4, ['--fresh']], ['check', 'SIGTERM', 1]]) {
    readLog(env);
    const tool = beginStoppable(root, [name, '--dir', dir, ...(more || [])], { ...env, FAKE_PREP: '800' });
    await until(() => fs.existsSync(env.FAKE_LOG) && /"do":"(draw|check)"/.test(fs.readFileSync(env.FAKE_LOG, 'utf8')), name);
    await wait(name === 'check' ? 100 : 1200);
    tool.stop(signal);
    const { code, out, err } = await tool.done;
    const last = JSON.parse(out.trim().split('\n').pop());
    assert.deepEqual([code, last.exit, last.halted, /멈춤 신호를 받음/.test(last.error), /CBV FRAME/.test(err)], [want, want, true, true, false], name + err);
    assert.deepEqual([traces(dir), fs.readdirSync(path.join(dir, 'out', 'jobs'))], [[], []]);
  }
});

test('멈춤: 표지를 지켜보는 동안에도 바로 멈춤', async (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  putLock(dir, 'old');
  const tool = beginStoppable(root, ['render', '--dir', dir], env);
  await until(() => /지켜봄/.test(tool.got.out), '지켜봄');
  tool.stop('SIGTERM');
  const { code, err } = await tool.done;
  assert.deepEqual([code, /멈춤 신호를 받음/.test(err), readLog(env), traces(dir)], [4, true, [], ['drawing.lock']], err);
});

test('파일 오류는 2 와 JSON 줄', (t) => {
  const root = tempDir(t);
  const [env, dir] = [fakePrograms(root), two(root)];
  const file = path.join(root, '파일');
  fs.writeFileSync(file, 'x');
  const none = path.join(root, '없는 폴더');
  const blocked = makeProject(path.join(root, 'v'), { '01-a': plain(1) });
  fs.rmSync(path.join(blocked, 'out'), { recursive: true });
  fs.writeFileSync(path.join(blocked, 'out'), 'x');
  for (const [args, more] of [[['init', '--dir', file]], [['init', '--dir', path.join(file, '안')]], [['render', '--dir', blocked]], [['still', '--dir', blocked]],
    [['doctor', '--smoke'], { TMPDIR: none, TEMP: none, TMP: none }]]) {
    const r = cbv(args, { env: { ...env, ...more } });
    assert.deepEqual([r.code, r.last.ok, r.last.exit, /^\s+at /m.test(r.err)], [2, false, 2, false], args.join(' ') + r.err);
    assert.match(r.last.error, /파일을 읽거나 쓰지 못함: E[A-Z]+/);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), 'x');
  // 폴더를 가리키는 링크는 따라가 읽고, 자기 위를 가리키는 링크에서는 돌지 않음
  const more = path.join(root, '함께 쓰는 부품');
  fs.mkdirSync(more);
  fs.writeFileSync(path.join(more, 'cup.py'), 'x = 1\n');
  fs.symlinkSync(more, path.join(dir, 'kit', 'more'), 'junction');
  fs.symlinkSync(path.join(dir, 'kit'), path.join(dir, 'kit', 'loop'), 'junction');
  const r = cbv(['render', '--dir', dir], { env });
  assert.equal(r.code, 0, r.err);
  fs.writeFileSync(path.join(more, 'cup.py'), 'x = 2\n');
  assert.equal(cbv(['render', '--dir', dir], { env }).code, 2, '링크 너머의 부품이 바뀌어도 앎');
  fs.renameSync(more, more + ' 옮김');
  const gone = cbv(['render', '--dir', dir], { env });
  assert.deepEqual([gone.code, /파일을 읽거나 쓰지 못함.*more/.test(gone.err)], [2, true], '끊긴 링크: ' + gone.err);
});
