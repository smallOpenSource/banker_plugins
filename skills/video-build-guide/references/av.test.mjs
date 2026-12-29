/* 재기, 구간 편집, 합치기의 시험. 셈만 보는 시험은 늘 돌고, 영상을 만드는 시험은 ffmpeg 가 있을 때 돎. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { HERE } from './common.mjs';
import { textNotes } from './edit.mjs';
import { alone, checkDevice, deviceOf, ff, findFfmpeg, judgeBuild, lastWords, pickFfmpeg, programOf, startedAt, usualPlaces } from './ffmpeg.mjs';
import { findFont, fontDirs, missingGlyphs, widthsOf } from './fonts.mjs';
import { runInit } from './init.mjs';
import { judgeSound, patchOf } from './inspect.mjs';
import { FF, SIZE, TEXT, avg, between, chip, cmap12, db, fakeFfmpeg, ffmpeg, firstLoud, firstPicture, framesOf, gapIn, make, pcmOf, preload, project, run, running, skip, temp, tempEnv, tinyFont, tone, until, wiped } from './lab.test.mjs';
import { findBlacks, findCuts, findFlashes, findJumps, findStills, rate, readPicture, sheetFrames, soundState } from './measure.mjs';
import { joinFilters, level, placeOf, planned, settle, target } from './merge.mjs';
import { copies, ducking, fades } from './mix.mjs';
import { reportLines, sendNext } from './report.mjs';
import { placeNew, save } from './store.mjs';
import { laid, readEdits, sized } from './timeline.mjs';

const near = (a, b, gap, what = '') => assert.ok(Math.abs(a - b) <= gap, `${what} ${a} 와 ${b} 의 차이가 ${gap} 을 넘음`);
const sha = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const ffmpegTest = (name, fn) => test(name, { skip }, fn);

test('ffmpeg 찾기: FFMPEG_PATH 는 절대 경로만, PATH 의 상대 항목은 보지 않음, 운영체제마다 흔한 자리', () => {
  const only = (...ok) => (f) => ok.includes(f);
  assert.deepEqual(findFfmpeg({ FFMPEG_PATH: '/a/ffmpeg', PATH: '/b' }, 'linux', only('/a/ffmpeg', '/b/ffmpeg')), ['/a/ffmpeg']);
  assert.throws(() => findFfmpeg({ FFMPEG_PATH: 'ffmpeg', PATH: '/b' }, 'linux', () => true), { code: 3 });
  assert.throws(() => findFfmpeg({ FFMPEG_PATH: '/a/ffmpeg', PATH: '/b' }, 'linux', only('/b/ffmpeg')), { code: 3 });
  assert.deepEqual(findFfmpeg({ PATH: '.:bin:/b' }, 'linux', only('ffmpeg', 'bin/ffmpeg', '/b/ffmpeg')), ['/b/ffmpeg']);
  assert.deepEqual(findFfmpeg({ PATH: '/b:/usr/bin' }, 'linux', only('/b/ffmpeg', '/usr/bin/ffmpeg')), ['/b/ffmpeg', '/usr/bin/ffmpeg'], '같은 자리는 한 번만');
  assert.deepEqual(findFfmpeg({ Path: 'x;C:\\t' }, 'win32', only('C:\\t\\ffmpeg.exe')), ['C:\\t\\ffmpeg.exe']);
  for (const [os, env] of [['win32', { LOCALAPPDATA: 'C:\\L' }], ['darwin', {}]]) for (const p of usualPlaces(os, env)) assert.deepEqual(findFfmpeg({ PATH: '', ...env }, os, only(p)), [p]);
  assert.throws(() => findFfmpeg({ PATH: '/b' }, 'linux', () => false), { code: 3 });
});

// ffmpeg 가 -version, -filters, -encoders 에 적는 글. 실제 글의 꼴 그대로
const FILTERS = ['ebur128', 'fps', 'overlay', 'tile', 'tpad', 'xfade', 'alimiter', 'drawtext'];
const listText = (names, mark) => ` ${mark} = 설명\n${names.map((n) => ` ${mark} ${n.padEnd(17)} V->V       about ${n}.`).join('\n')}\n`;
const build = (version, { filters = FILTERS, encoders = ['libx264', 'aac', 'ffv1'] } = {}) => ({ version: `ffmpeg version ${version} Copyright (c) 2000-2026 the FFmpeg developers\n`, filters: listText(filters, 'T.C'), encoders: listText(encoders, 'V....D') });
const NOTEXT = { filters: FILTERS.filter((f) => f !== 'drawtext') };
const verdict = (b, platform, more = {}) => { try { judgeBuild(b, { platform, ...more }); return 0; } catch (e) { return e.code; } };

test('판정: 낮은 판, 받는 판, 날짜로 적은 빌드', () => {
  const codes = (platform, ...list) => list.map((v) => verdict(build(v), platform));
  assert.deepEqual(codes('linux', '4.3', '3.4.13', '4.4', '4.4.9', '5.1.6-0+deb12u1', 'n7.0', '7.0.2-static', 'n8.1.3-18-g46d899d7a0-20261013', '10.0'), [3, 3, 0, 0, 0, 0, 0, 0, 0]);
  for (const os of ['win32', 'darwin']) assert.deepEqual(codes(os, '4.4.9', '6.0', '6.0.1-essentials_build-www.gyan.dev', '6.1', '6.1.1', '9.1-tessus', '10.0'), [3, 3, 3, 0, 0, 0, 0], os);
  for (const os of ['linux', 'win32', 'darwin']) assert.deepEqual(codes(os, '2026-10-13-git-46d899d7a0-full_build-www.gyan.dev', 'N-119000-g46d899d7a0'), [0, 0], os);
  assert.throws(() => judgeBuild({ ...build('4.3'), bin: '/a/ffmpeg' }, { platform: 'linux' }), { message: /4\.4 이상.*\/a\/ffmpeg.*4\.3/ });
});

test('판정: libx264 가 없음, drawtext 가 없음', () => {
  const noCoder = build('8.1', { encoders: ['libx264rgb', 'aac', 'ffv1'] });
  assert.throws(() => judgeBuild(noCoder, { platform: 'linux' }), { code: 3, message: /없는 기능: libx264 / });
  assert.deepEqual([verdict(build('8.1', NOTEXT), 'linux'), verdict(build('8.1', NOTEXT), 'linux', { text: true }), verdict(build('8.1'), 'linux', { text: true })], [0, 3, 0]);
});

// Codex 의 Linux 샌드박스는 표준 입력까지 파이프인 spawnSync 를 EPERM 으로 끝냄. 그때와 같은 답을 냄
const NO_PIPED_INPUT = "const c = require('child_process'); const real = c.spawnSync; c.spawnSync = (f, a, o) => (o?.stdio?.[0] === 'ignore' ? real(f, a, o) : { ...real(f, a, o), stdout: '', error: Object.assign(new Error(`spawnSync ${f} EPERM`), { code: 'EPERM' }) }); require('module').syncBuiltinESMExports();";
ffmpegTest('ffmpeg: 표준 입력을 파이프로 열지 못하는 샌드박스에서도 재기가 됨', (t) => {
  const file = path.join(temp(t), 'a.mp4');
  make(file, { seconds: 1 });
  const r = run(['inspect', '--file', file], preload(t, NO_PIPED_INPUT));
  assert.ok([0, 1].includes(r.code), JSON.stringify(r.last));
});

test('ffmpeg: 앞의 것에 drawtext 가 없으면 있는 것을 씀', () => {
  const all = { '/a/ffmpeg': build('7.0.2', NOTEXT), '/b/ffmpeg': build('4.3'), '/usr/bin/ffmpeg': build('5.1') };
  const pick = (env, text, on = all) => pickFfmpeg({ text, env, platform: 'linux', exists: (f) => f in on, ask: (f) => on[f] });
  assert.equal(pick({ PATH: '/a:/b' }, false), '/a/ffmpeg');
  assert.equal(pick({ PATH: '/a:/b' }, true), '/usr/bin/ffmpeg');
  assert.throws(() => pick({ PATH: '/a:/b', FFMPEG_PATH: '/a/ffmpeg' }, true), { code: 3, message: /drawtext.*\/a\/ffmpeg/ }, '정한 것은 바꾸지 않음');
  assert.throws(() => pick({ PATH: '/a' }, true, { '/a/ffmpeg': all['/a/ffmpeg'] }), { code: 3, message: /drawtext/ });
  assert.equal(pick({ PATH: '/b' }, false), '/usr/bin/ffmpeg', '앞의 것이 낮은 판이면 받는 판을 씀');
  assert.throws(() => pick({ PATH: '/b' }, false, { '/b/ffmpeg': all['/b/ffmpeg'] }), { code: 3, message: /4\.4 이상/ });
});

test('ffmpeg: 가짜 실행 파일을 정말로 부름', (t) => {
  const { dir } = project(t, { a: null });
  fs.mkdirSync(path.join(dir, 'upload/a'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'upload/a/1.mp4'), 'x');
  const r = run(['inspect', '--dir', dir], { FFMPEG_PATH: fakeFfmpeg(temp(t), 'ffmpeg version 4.3 Copyright (c) 2000-2020 the FFmpeg developers') });
  assert.equal(r.code, 3, r.err);
  assert.match(r.last.reason, /이상이 필요함: .* 은 4\.3 판/);
  if (process.platform === 'win32') return; // Windows 에는 신호가 없음
  const dead = path.join(temp(t), 'ffmpeg');
  fs.writeFileSync(dead, '#!/bin/sh\nkill -9 $$\n', { mode: 0o755 }); // macOS 가 격리 표시가 붙은 것을 끝내는 모양
  const killed = run(['inspect', '--dir', dir], { FFMPEG_PATH: dead });
  assert.deepEqual([killed.code, killed.last.reason], [3, `ffmpeg 가 돌지 않음(${dead}): 신호 SIGKILL`]);
  assert.equal(/xattr -d com\.apple\.quarantine/.test(killed.last.next), deviceOf().name === 'darwin x64');
});

test('기기: 영상 명령을 막지 않는 것과 막는 것', () => {
  const ok = (...a) => deviceOf(...a).ok;
  assert.deepEqual([ok('win32', 'x64', 'Intel'), ok('linux', 'x64', 'AMD EPYC'), ok('darwin', 'x64', 'Intel(R) Core(TM) i7')], [true, true, true]);
  // x64 Node 가 Rosetta 로 돌아도 같은 기기로 봄
  assert.deepEqual([deviceOf('darwin', 'arm64', 'Apple M2'), deviceOf('darwin', 'x64', 'Apple M2 (Virtual)')], [{ name: 'darwin arm64', ok: true }, { name: 'darwin arm64', ok: true }]);
  assert.equal(deviceOf('darwin', 'x64', 'Intel').name, 'darwin x64');
  assert.deepEqual([ok('linux', 'arm64', ''), ok('win32', 'arm64', 'Snapdragon'), ok('linux', 'ia32', 'Intel'), ok('freebsd', 'x64', 'Intel')], [false, false, false, false]);
});

test('기기: 아니면 영상 명령은 3, init 은 알림', (t) => {
  const other = deviceOf('linux', 'arm64', '');
  assert.throws(() => checkDevice(other), { code: 3, message: /linux arm64/, next: /ffmpeg 없이 합치기/ });
  assert.match(checkDevice(other, 'note'), /linux arm64/, '상수를 알림으로 두면 이어 감');
  assert.equal(checkDevice(deviceOf('linux', 'x64', '')), null);
  assert.match(runInit(path.join(temp(t), 'v'), ['blank'], other).notes.join(), /linux arm64/);
  assert.deepEqual(runInit(path.join(temp(t), 'v'), ['blank'], deviceOf('win32', 'x64', '')).notes, []);
  // 실제 명령. FFMPEG_PATH 로도 넘기지 못함
  const env = { ...chip(t, 'ia32'), FFMPEG_PATH: FF ?? '/없음/ffmpeg' };
  const { dir } = project(t, { a: null });
  for (const a of [['inspect', '--dir', dir], ['inspect', '--file', path.join(HERE, 'SKILL.md')], ['edit', '--dir', dir, '--segment', 'a'], ['merge', '--dir', dir]]) {
    const r = run(a, env);
    assert.deepEqual([r.code, /ia32/.test(r.last.reason), /ffmpeg 없이 합치기/.test(r.last.next)], [3, true, true], a.join(' '));
  }
  const made = run(['init', '--dir', path.join(temp(t), 'v')], env);
  assert.deepEqual([made.code, made.last.notes.length, (made.out.match(/^알림 .*ia32/gm) ?? []).length], [0, 1, 1]);
});

test('안내: 글자가 안 되는 까닭과 판이 낮은 까닭이 다른 글', () => {
  const next = (b, platform, more) => { try { judgeBuild(b, { platform, ...more }); return null; } catch (e) { return e.next; } };
  const HOW = [['win32', false, /winget install Gyan\.FFmpeg/], ['darwin', false, /evermeet\.cx.*FFMPEG_PATH/], ['darwin', true, /brew install ffmpeg/], ['linux', false, /apt-get install.*rpmfusion.*dnf install/]];
  const seen = new Set();
  for (const [platform, apple, how] of HOW) {
    const [old, bare] = [next(build('4.3'), platform, { apple }), next(build('8.1', NOTEXT), platform, { apple, text: true })];
    assert.match(old, how, platform); assert.match(bare, how, platform);
    assert.match(old, /merge\.md 의 "ffmpeg 없이 합치기"/); assert.match(bare, /글자/); assert.doesNotMatch(old, /글자/);
    seen.add(old).add(bare);
  }
  assert.equal(seen.size, HOW.length * 2, '기기와 까닭마다 다른 글');
  assert.doesNotMatch(next(build('4.3'), 'darwin', { apple: false }), /brew/, 'Intel Mac 의 Homebrew 에는 묶음이 없음');
  assert.match(next(build('8.1', NOTEXT), 'darwin', { apple: true, text: true }), /ffmpeg-full/, '보통의 묶음에는 글자 기능이 없음');
});

test('잠금: 살아 있으면 기다린 뒤 4, 죽었거나 번호만 같은 프로세스면 풀림', async (t) => {
  const file = path.join(temp(t), 'lock');
  await alone(async () => { await assert.rejects(alone(async () => 0, { file, wait: 60 }), { code: 4 }); }, { file });
  assert.ok(!fs.existsSync(file));
  for (const dead of [{ pid: 2 ** 30, started: 'x' }, { pid: process.pid, started: '다른 때' }]) {
    if (!startedAt(process.pid) && dead.pid === process.pid) continue;
    fs.writeFileSync(file, JSON.stringify(dead));
    assert.equal(await alone(async () => '됨', { file, wait: 0 }), '됨');
  }
  await assert.rejects(alone(async () => { throw new Error('안'); }, { file }), /안/);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
});

test('치울 수 없는 잠금: 기다림 상한 뒤 4', async (t) => {
  const file = path.join(temp(t), 'lock');
  const dead = JSON.stringify({ pid: 2 ** 30, started: 'x' });
  // Windows 는 기다림을 세기 전에 PowerShell 로 자기의 시작 시각을 물음. 바쁜 PC 에서 그것만 몇 초가 걸리고, 상한이 10초임
  const most = 3000 + (process.platform === 'win32' ? 10e3 : 0);
  /** 1초 넘게 기다리고 3초 안에 4 로 끝남. 파일의 경로를 알리고 그대로 둠. */
  const stuck = async (what) => {
    const from = Date.now();
    await assert.rejects(alone(async () => 0, { file, wait: 1000 }), (e) => e.code === 4 && e.message.includes(file), what);
    assert.ok(Date.now() - from >= 1000 && Date.now() - from < most, `${what}: ${Date.now() - from}`);
    assert.ok(fs.lstatSync(file), what);
  };
  fs.writeFileSync(file, dead);
  const shut = t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); });
  await stuck('이름을 못 바꿈');
  shut.mock.restore();
  assert.equal(await alone(async () => '됨', { file, wait: 0 }), '됨');
  if (process.platform === 'win32') return;
  fs.symlinkSync(path.join(path.dirname(file), '없음'), file);
  await stuck('가리키는 곳이 없는 링크');
  fs.unlinkSync(file);
  if (process.getuid() === 0) return; // root 는 권한에 막히지 않음
  fs.writeFileSync(file, dead);
  fs.chmodSync(path.dirname(file), 0o555);
  try {
    await stuck('쓸 수 없는 폴더');
    fs.chmodSync(file, 0);
    await stuck('읽을 수 없는 파일');
  } finally { fs.chmodSync(path.dirname(file), 0o755); }
});

test('시작 시각: 언어와 시간대를 바꿔도 같음', (t) => {
  const kept = { TZ: process.env.TZ, LC_ALL: process.env.LC_ALL, LANG: process.env.LANG };
  const back = (env) => { for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  t.after(() => back(kept));
  // Linux 에서도 macOS 의 방법(ps)을 함께 봄
  for (const platform of new Set([process.platform, ...(process.platform === 'win32' ? [] : ['darwin'])])) {
    const seen = [{ TZ: 'UTC', LC_ALL: 'C', LANG: 'C' }, { TZ: 'Asia/Seoul', LC_ALL: 'ko_KR.UTF-8', LANG: 'ko_KR.UTF-8' }, { TZ: 'America/New_York', LC_ALL: undefined, LANG: 'de_DE.UTF-8' }].map((env) => { back(env); return startedAt(process.pid, platform); });
    if (platform === process.platform) assert.ok(seen[0]);
    assert.deepEqual(seen, [seen[0], seen[0], seen[0]], platform);
  }
});

test('재기: ffmpeg 가 적은 화면 줄과 초당 장 수를 읽음', () => {
  const line = (color, size = '720x1280') => `Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), ${color}, ${size}, 5890 kb/s, 23.98 fps, 24 tbr`;
  assert.deepEqual(readPicture(line('yuv420p(tv, smpte170m/bt709/bt709, progressive)')), { w: 720, h: 1280, fps: 23.98, sar: 1, matrix: 'bt601', hdr: null, full: false });
  assert.equal(readPicture(line('yuv420p(tv, bt709, progressive)')).matrix, 'bt709');
  assert.equal(readPicture(line('yuvj420p(pc, progressive)')).full, true);
  assert.equal(readPicture(line('yuv420p(progressive)', '1080x1920 [SAR 1:1 DAR 9:16]')).matrix, null);
  assert.deepEqual([rate(23.98).text, rate(29.97).text, rate(30).text, rate(12.5).text], ['24000/1001', '30000/1001', '30', '12.5']);
});

test('화면 줄 읽기: PQ, HLG, SAR 4:3, 값 하나로 줄인 색', () => {
  const line = (color, size = '1920x1080') => `  Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), ${color}, ${size}, 5890 kb/s, 24 fps, 24 tbr, 12288 tbn (default)`;
  const hdr = (color) => { const { matrix, hdr: kind } = readPicture(line(color)); return [matrix, kind]; };
  assert.deepEqual(hdr('yuv420p10le(tv, bt2020nc/bt2020/smpte2084, progressive)'), ['bt2020', 'PQ']);
  assert.deepEqual(hdr('yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67, progressive)'), ['bt2020', 'HLG']);
  assert.deepEqual(hdr('yuv420p10le(tv, unknown/unknown/smpte2084)'), [null, 'PQ']);
  assert.deepEqual([hdr('yuv420p(tv, bt709, progressive)'), hdr('yuv420p10le(bt2020nc/bt2020/bt2020-10)'), hdr('yuv420p(smpte170m/bt470bg/smpte170m)')], [['bt709', null], ['bt2020', null], ['bt601', null]]);
  const sar = (size) => readPicture(line('yuv420p(progressive)', size)).sar;
  assert.deepEqual([sar('1440x1080 [SAR 4:3 DAR 16:9]'), sar('608x1080 [SAR 1215:1216 DAR 9:16]'), sar('1920x1080')], [4 / 3, 1215 / 1216, 1]);
  assert.equal(sar('1440x1080 [SAR 1:1 DAR 4:3], SAR 4:3 DAR 16:9'), 4 / 3, '담은 파일에 적은 값이 화면에 적은 값보다 먼저임');
});

test('재기: 말소리가 없음, 너무 짧음, 있음을 가름', () => {
  const state = (lufs, peak, seconds) => soundState({ lufs, peak, seconds });
  assert.deepEqual([soundState(null), state(-70, -99, 5), state(-70, -99, 0.3), state(-70, -6, 0.3), state(-70, -6, 5), state(-20, -6, 0.6), state(-60, -40, 5)], ['none', 'none', 'none', 'short', 'none', 'ok', 'ok']);
  assert.equal(level({ lufs: -70, peak: -6, seconds: 0.3 }), 0, '재지 못한 것은 키우지 않음');
});

test('재기: 컷, 한 장 번쩍임, 멈춤, 검은 장을 가름', () => {
  const calm = Array(60).fill(2);
  const put = (list, ...at) => { const out = [...list]; for (const [i, v] of at) out[i] = v; return out; };
  const cut = put(calm, [20, 40]);
  assert.deepEqual(findCuts({ gap: cut, flash: Array(60).fill(0) }), [20]);
  assert.deepEqual(findCuts({ gap: calm.map((v, i) => 12 + (i % 3)), flash: Array(60).fill(0) }), [], '내내 빠른 움직임은 컷이 아님');
  const calmer = Array(60).fill(0.1);
  assert.deepEqual([findJumps({ gap: put(calmer, [20, 2]), flash: Array(60).fill(0) }), findJumps({ gap: cut, flash: Array(60).fill(0) })], [[20], []], '작은 곳만 튐');
  const flash = put(Array(60).fill(0), [30, 0.8]);
  assert.deepEqual(findCuts({ gap: put(calm, [30, 50], [31, 50]), flash }), []);
  assert.deepEqual(findFlashes({ flash }), [30]);
  const stop = (from, to) => ({ calm: calm.map((v, i) => i >= from && i < to), fps: 24 });
  assert.deepEqual(findStills(stop(10, 30)), [{ from: 10, to: 29 }]);
  assert.deepEqual(findStills(stop(10, 20)), []);
  assert.deepEqual(findBlacks({ avg: [90, 3, 3, 90], top: [200, 9, 9, 200] }), [{ from: 1, to: 2 }]);
  assert.deepEqual(findBlacks({ avg: [9], top: [220] }), [], '어두운 밤 장면의 밝은 점');
});

test('말소리의 크기: 맞출 크기와 10 넘게 다르면 알림. 음악은 짧을 때만 알림', () => {
  const heard = (lufs, seconds = 5) => ({ heard: { lufs, seconds } });
  assert.match(judgeSound(heard(-39.7), { kind: 'voice' }).notes.join(), /^소리가 작음: -39\.7 LUFS\. 합칠 때 \+23\.7dB/);
  assert.match(judgeSound(heard(-3), { kind: 'voice' }).notes.join(), /^소리가 큼: -3 LUFS\. 합칠 때 -13\.0dB/);
  assert.deepEqual(judgeSound(heard(-24), { kind: 'voice' }).notes, []);
  assert.match(judgeSound(heard(-39), { kind: 'music', length: 8 }).notes.join(), /늦게 시작하거나 되풀이해/);
  assert.deepEqual(judgeSound(heard(-39, 9), { kind: 'music', length: 8 }).notes, []);
});

test('모음 그림: 1초마다, 마지막 1초는 4장 이상, 걸린 자리의 앞뒤', () => {
  const list = sheetFrames(192, 24, [100]);
  for (const f of [0, 24, 168, 191, 99, 100, 101]) assert.ok(list.includes(f), `${f}`);
  assert.ok(list.filter((f) => f >= 191 - 24).length >= 4);
  assert.ok(sheetFrames(24 * 600, 24).length < 60);
});

test('구간의 장 수: 자르기, 빠르기, 멈춤, 겹치기', () => {
  const source = { seen: { frames: 192, fps: 24 } };
  const s = (x) => sized({ id: 'a', ...x }, source, 24);
  assert.equal(s({}).frames, 192);
  assert.equal(s({ start: 1, end: 5 }).frames, 96);
  assert.equal(s({ start: 1, end: 5, speed: 2, hold: 0.5 }).frames, 60);
  assert.throws(() => s({ end: 8.1 }), { code: 2 });
  assert.throws(() => s({ start: 3, end: 3 }), { code: 2 });
  assert.throws(() => s({ cover: [{ box: [0, 0, 1, 1], with: { at: 9 } }] }), { code: 2 });
  const row = (...fade) => laid([...fade, undefined].map((f, i) => ({ id: `s${i}`, frames: 48, fade: f })), 24);
  assert.deepEqual(row(0.5, 0).segments.map((x) => x.at), [0, 36, 84]);
  assert.equal(row(0.5, 0).frames, 132);
  assert.throws(() => laid([{ id: 'a', frames: 48, fade: 0.2 }], 24), { code: 2, message: /마지막 구간/ });
  assert.throws(() => row(1.1), { code: 2, message: /절반/ });
});

test('구간의 장 수: 이어지게 나누면 장도 소리의 자리도 빠지거나 겹치지 않음', () => {
  const source = { seen: { frames: 192, fps: 24 } };
  const s = (start, end) => sized({ id: 'a', start, end }, source, 24);
  for (const at of [1.02, 1.03, 0.98]) {
    const [a, b] = [s(0.52, at), s(at, undefined)];
    assert.deepEqual([a.to, a.end], [b.from, b.start], `${at}`);
    assert.equal(a.frames + b.frames, s(0.52, undefined).frames, `${at}`);
    assert.deepEqual([a.start * 24, a.end * 24], [a.from, a.to], '소리도 장이 시작하는 때부터');
  }
  assert.equal(s(0, 8.02).to, 192, '원본의 끝을 넘지 않음');
  assert.throws(() => s(1, 1.01), { code: 2, message: /한 장보다 짧음/ });
});

test('구간의 장 수: 원본의 끝에서 시작해 멈추는 구간은 마지막 장을 씀', () => {
  const s = (more) => sized({ id: 'a', start: 7.99, ...more }, { seen: { frames: 192, fps: 24 } }, 24);
  assert.deepEqual([s({ hold: 1 })].map((x) => [x.from, x.to, x.frames, x.held]), [[191, 192, 25, 24]]);
  assert.throws(() => s({}), { code: 2, message: /한 장보다 짧음/ });
});

/** 조각들을 이어 보낼 글을 만듦. own 은 원본의 [장 수, 초당 장 수]. */
const sentOf = (items, { length = 8, silent = false, own = [96, 24], clips = [], heard = { lufs: -29.5, peak: -15.7, seconds: 4 }, ...kit } = {}) => {
  const source = { sound: Boolean(heard), heard, seen: { frames: own[0], fps: own[1] } };
  const got = laid(items.map((s) => sized({ use: 1, sound: 'keep', ...s }, source, 24)), 24);
  return reportLines({ file: '/영상/out/a-1.mp4', kit: { fps: 24, length, clips, voices: [], music: null, ...kit }, ...got, silent, values: { size: '720x1280', fps: 24, lufs: -16.1, peak: -5.2 } });
};

test('보낼 글: 구간의 완성본 시각을 셈하고, 잘라 낸 곳과 까닭은 완성된 문장으로 적음', () => {
  // 실제로 틀리게 답한 편집: 4초 조각 둘, 뒤의 것은 0~3초만 씀
  const clips = [{ id: 'slide-right', name: '조각 1: 왼쪽에서 오른쪽으로' }, { id: 'fall-down', name: '조각 2: 위에서\n아래로' }];
  assert.deepEqual(sentOf([{ id: 'slide', slot: 'slide-right' }, { id: 'drop', slot: 'fall-down', start: 0, end: 3, why: '3초부터\n엉뚱한 장면' }], { clips }).slice(0, 11), [
    '완성본 보고(사용자께 드리는 보고이며, 올릴 글이 아님)',
    '완성본: /영상/out/a-1.mp4',
    '길이: 7.00초, 크기: 720x1280, 초당 24장',
    '구간(완성본의 시각):',
    '- slide: 0.00초 ~ 4.00초, "조각 1: 왼쪽에서 오른쪽으로" 1판',
    '- drop: 4.00초 ~ 7.00초(영상의 끝), "조각 2: 위에서 아래로" 1판',
    '잘라 낸 곳: "조각 2: 위에서 아래로" 1판에서 3.00초 ~ 4.00초(받은 조각의 시각)를 뺐습니다. 뺀 부분은 완성본에 없고, 자른 자리는 완성본의 7.00초(drop 의 끝)입니다. 까닭: 3초부터 엉뚱한 장면',
    '동작이 끝나기 전에 끝날 수 있음: 완성본 7.00초(drop 의 끝). 조각을 잘라 낸 자리이니 직접 봐 주십시오.',
    '받은 조각의 소리(크기를 맞추기 전): -29.5 LUFS, 가장 큰 순간 -15.7 dBTP("조각 1: 왼쪽에서 오른쪽으로" 1판, "조각 2: 위에서 아래로" 1판)',
    '완성본의 소리: 있음(들림). 크기를 맞춘 뒤 전체 -16.1 LUFS, 가장 큰 순간 -5.2 dBTP. 이 소리가 무엇인지(말소리, 음악, 효과음)는 도구가 가리지 못하니 직접 들어 주십시오. 원하지 않는 소리가 들리면 말씀해 주십시오. 조각의 소리를 끄고 다시 합칠 수 있습니다(edits.json 의 sound: mute)',
    '계획한 길이: 8초보다 1.00초 짧음',
  ]);
});

test('보낼 글: 나눈 조각, 겹침, 빠르기, 멈춤, 소리 뺀 구간', () => {
  const split = sentOf([{ id: 'x', slot: 'a', start: 1, end: 2 }, { id: 'y', slot: 'a', start: 3 }], { length: 2, own: [120, 30] });
  assert.equal(split.find((l) => /^잘라 낸/.test(l)), '잘라 낸 곳: "a" 1판에서 0.00초 ~ 1.00초(받은 조각의 시각)를 뺐습니다. 뺀 부분은 완성본에 없고, 자른 자리는 완성본의 0.00초(x 의 시작)입니다 / "a" 1판에서 2.00초 ~ 3.00초(받은 조각의 시각)를 뺐습니다. 뺀 부분은 완성본에 없고, 자른 자리는 완성본의 1.00초(x 의 끝)입니다');
  assert.ok(split.includes('계획한 길이: 2초와 같음'));
  const mixed = sentOf([{ id: 'x', slot: 'a', speed: 2, fade: 0.5 }, { id: 'y', slot: 'b', hold: 1, sound: 'mute' }], { length: 5 });
  assert.deepEqual(mixed.slice(4, 7), ['- x: 0.00초 ~ 2.00초, "a" 1판, 빠르기 2배', '- y: 1.50초 ~ 6.50초(영상의 끝), "b" 1판, 앞 구간과 0.50초 겹침, 끝 1.00초는 멈춘 그림, 조각의 소리 없음', '잘라 낸 곳: 없음. 쓴 조각은 모두 처음부터 끝까지 들어감']);
  assert.ok(mixed.includes('계획한 길이: 5초보다 1.50초 김'));
  const quiet = sentOf([{ id: 'x', slot: 'a', sound: 'mute' }], { silent: true });
  assert.ok(quiet.includes('완성본의 소리: 없음. 받은 조각에 있던 소리를 끈 구간: x(-29.5 LUFS, 가장 큰 순간 -15.7 dBTP). 살리려면 말씀해 주십시오') && quiet.some((l) => /^받은 조각의 소리.*-29\.5 LUFS/.test(l)) && !quiet.join().includes('조각의 소리 없음'));
});

test('보낼 글: 잘라 낸 앞뒤만 동작이 끊길 수 있는 자리로 냄', () => {
  const told = (items) => sentOf(items).find((l) => /^동작이/.test(l));
  const see = '. 조각을 잘라 낸 자리이니 직접 봐 주십시오.';
  assert.equal(told([{ id: 'x', slot: 'a' }, { id: 'y', slot: 'b', hold: 1 }]), undefined, '자르지 않음');
  assert.equal(told([{ id: 'x', slot: 'a', end: 2 }, { id: 'y', slot: 'a', start: 2 }]), undefined, '같은 조각이 바로 이어짐');
  assert.equal(told([{ id: 'x', slot: 'a', end: 1 }, { id: 'y', slot: 'a', start: 2 }]), `동작이 끝나기 전에 끝날 수 있음: 완성본 1.00초(x 의 끝). 동작이 시작한 뒤부터 보일 수 있음: 완성본 1.00초(y 의 시작)${see}`, '가운데를 뺌');
  assert.equal(told([{ id: 'x', slot: 'a', end: 2, hold: 1 }]), `동작이 끝나기 전에 끝날 수 있음: 완성본 2.00초(x 의 그림이 멈추는 때)${see}`);
});

test('보낼 글: 받은 조각의 소리와 완성본의 소리를 이름을 붙여 따로 내고, 청하지 않은 소리만 끄는 법을 알림', () => {
  const clips = [{ id: 'a', name: '가' }], one = [{ id: 'x', slot: 'a' }];
  const lines = (more, items = one) => sentOf(items, { clips, ...more }).filter((l) => /소리\(|소리: /.test(l));
  const offered = (more, items) => /sound: mute/.test(lines(more, items).join());
  assert.equal(offered({}), true);
  for (const more of [{ music: { prompt: '-' } }, { voices: [{ id: 'v' }] }, { clips: [{ id: 'a', name: '가', say: '안녕' }] }]) assert.equal(offered(more), false, JSON.stringify(more));
  assert.equal(offered({}, [{ id: 'x', slot: 'a', sound: 'mute' }]), false, '이미 끔');
  assert.equal(offered({ heard: { lufs: -70, peak: -99, seconds: 4 } }), false, '들리는 소리가 없음');
  assert.equal(lines({ heard: null, silent: true })[0], '받은 조각의 소리(크기를 맞추기 전): 소리 없음("가" 1판)');
  assert.match(lines({ heard: { lufs: -70, peak: -20, seconds: 0.2 } })[0], /너무 짧아 크기를 못 잼/);
});

// 2026-12-28 세션: 크기만 재고 듣지 못했는데 "말소리와 음악은 없지만 배경 소리가 있습니다" 라고 답함
test('보낼 글: 완성본에 소리가 있으면 무엇인지는 가리지 못한다고 하고, 청했는지를 들어 있는지처럼 적지 않음', () => {
  const kind = /이 소리가 무엇인지\(말소리, 음악, 효과음\)는 도구가 가리지 못하니 직접 들어 주십시오/;
  const one = [{ id: 'x', slot: 'a' }];
  for (const more of [{}, { music: { prompt: '-' } }, { voices: [{ id: 'v' }] }]) {
    const lines = sentOf(one, more);
    assert.match(lines.find((l) => /^완성본의 소리/.test(l)), kind, JSON.stringify(more));
    assert.doesNotMatch(lines.join('\n'), /청하지 않았/);
  }
  assert.doesNotMatch(sentOf(one, { silent: true, heard: null }).join('\n'), kind, '소리가 없음');
  assert.match(sendNext(sentOf(one)), /소리를 물으면 '완성본의 소리' 줄을 그대로 옮기고, 무슨 소리가 있다거나 없다고 하지 않음/);
});

ffmpegTest('재기: 소리가 든 파일이면 무엇인지 가리지 못한다는 말이 할 일에 있음. 소리가 없으면 없음', (t) => {
  const p = project(t, { a: { size: TINY }, b: { size: TINY, sound: null } }, { size: TINY, length: 4 });
  const next = (slot) => run(['inspect', '--dir', p.dir, '--slot', slot]).last.next;
  assert.match(next('a'), /무엇인지\(말소리, 음악, 효과음\)는 도구가 가리지 못함\. 무엇이 있다거나 없다고 하지 않고 사용자에게 들어 달라고 함$/);
  assert.doesNotMatch(next('b'), /효과음/);
  p.write({ segments: [{ id: 'a', slot: 'a', use: 1 }] });
  assert.match(run(['inspect', '--file', merged(p.dir).last.file]).last.next, /효과음/, '완성본만 다시 재도 알림');
});

// 2026-12-28 세션: -29.5 LUFS 의 소리를 끄고 "원래 소리가 거의 없었고", 모음 그림만 보고 "이음매가 자연스럽고" 라고 답함
test('보낼 글: 끈 소리는 잰 값과 함께 구간마다 적고, 원래 소리가 없으면 끈다고 하지 않음. 이음매와 움직임은 재지 못한다고 함', () => {
  const sound = (items, more) => sentOf(items, more).find((l) => /^완성본의 소리/.test(l));
  const [on, off] = [{ id: 'x', slot: 'a' }, { id: 'y', slot: 'b', sound: 'mute' }];
  const told = '. 받은 조각에 있던 소리를 끈 구간: ';
  assert.ok(sound([on, off]).endsWith(`${told}y(-29.5 LUFS, 가장 큰 순간 -15.7 dBTP). 살리려면 말씀해 주십시오`));
  assert.ok(sound([{ ...on, sound: 'mute' }, off], { silent: true }).includes(`없음${told}x, y(-29.5 LUFS,`));
  assert.ok(sound([off], { silent: true, heard: { lufs: -70, peak: -20, seconds: 0.2 } }).includes(`${told}y(너무 짧아 크기를 못 잼)`));
  assert.ok(!sound([on]).includes(told));
  for (const heard of [null, { lufs: -70, peak: -99, seconds: 4 }]) assert.equal(sound([off], { silent: true, heard }), '완성본의 소리: 없음');
  const lines = sentOf([on, off]);
  assert.match(lines[lines.length - 1], /^도구는 [^\n]*만 잽니다\. 이음매와 움직임이 자연스러운지[^\n]*재지 못합니다/);
  assert.doesNotMatch(lines.join(), /그림으로만 보았/, '모음 그림을 열었는지는 도구가 모름');
  // 할 일은 JSON 의 한 칸이라 따옴표와 역슬래시가 없어야 그대로 읽힘
  const next = sendNext(lines);
  assert.ok(next.endsWith(`첫 줄은 '${lines[0]}', 끝 줄은 '${lines[lines.length - 1]}' 이고 그 사이까지 모두 ${lines.length}줄임. 새로 쓴 요약은 마지막 답이 아님`));
  assert.equal(JSON.stringify(next).includes('\\'), false);
  assert.ok(!next.includes('/영상/'), '첫 줄과 끝 줄에는 경로가 없음');
});

test('보낼 글: 구간이 몇이든 10~15줄이고 하나도 빠지지 않음', () => {
  for (const n of [1, 2, 5, 6, 11, 40]) {
    const lines = sentOf(Array.from({ length: n }, (_, i) => ({ id: `s${i}`, slot: `c${i}`, end: n % 2 ? 4 : 3.999, ...(n === 5 ? { start: 0.01 } : {}) })));
    assert.ok(lines.length >= 10 && lines.length <= 15, `${n}: ${lines.length}`);
    for (let i = 0; i < n; i += 1) assert.ok(lines.join('\n').includes(`s${i}: ${(i * 4).toFixed(2)}초 ~ `), `${n} 가운데 ${i}`);
    assert.match(lines.at(-2), /AI 로 만들었다고 밝혀/);
    assert.match(lines.at(-1), /재지 못합니다\. 처음부터 끝까지 직접 보고 들어/);
  }
});

test('구간 밖의 글자와 덮기', () => {
  const source = { seen: { frames: 192, fps: 24 } };
  // 원본 2~5초를 쓰는 3초짜리 구간
  const notes = (more) => sized({ id: 's', start: 2, end: 5, ...more }, source, 30).notes;
  const words = (from, to) => notes({ text: [{ words: '가', from, to }] });
  const cover = (from, to) => notes({ cover: [{ box: [0, 0, 9, 9], with: { blur: true }, from, to }] });
  for (const [from, to] of [[3], [5, 6], [1, 1.01]]) assert.throws(() => words(from, to), { code: 2, message: /^구간 s 의 text\[0\]: 보이는 장이 없음.*0~3초/, next: /text 의 시각은 구간이 시작한 뒤의 초, cover 는 원본의 초/ }, `글자 ${from}~${to}`);
  for (const [from, to] of [[5], [0, 1], [undefined, 2], [6, 7]]) assert.throws(() => cover(from, to), { code: 2, message: /^구간 s 의 cover\[0\]: 보이는 장이 없음.*2~5초/, next: /cover 는 원본의 초/ }, `덮기 ${from}~${to}`);
  for (const list of [words(2, 4), cover(1, 3), cover(4, 6)]) { assert.equal(list.length, 1); assert.match(list[0], /구간 s 의 (text|cover)\[0\]: 일부가 구간 밖/); }
  for (const list of [words(), words(0, 3), words(1), words(undefined, 1), cover(), cover(2, 5), cover(3), cover(undefined, 3), notes({})]) assert.deepEqual(list, []);
  assert.deepEqual(notes({ hold: 1, text: [{ words: '가', from: 3, to: 4 }] }), [], '멈춘 동안에도 글자가 보임');
  assert.deepEqual(sized({ id: 's', cover: [patchOf(191, 24)] }, source, 24).notes, [], '재기가 준 덮기 값');
});

test('edits.json: 모르는 필드, 빠진 필드, 틀린 값은 모두 적어 2', (t) => {
  const { dir, write } = project(t, { a: null });
  const bad = [
    [{ segments: [{ id: 'a', slot: 'a' }] }, /use 가 없음/], [{ segments: [{ slot: 'a', use: 1 }] }, /id 가 없음/],
    [{ segments: [{ id: 'a', slot: 'a', use: 1, sped: 2 }] }, /모르는 필드 sped/], [{ segments: [{ id: 'a', slot: 'a', use: 1, speed: 3 }] }, /speed 의 값/],
    [{ segments: [{ id: 'a', slot: 'a', use: 1 }, { id: 'a', slot: 'a', use: 1 }] }, /id 가 겹침/],
    [{ segments: [{ id: 'a', slot: 'a', use: 1, cover: [{ box: [90, 0, 20, 10], with: { blur: true } }] }] }, /box 의 값/],
    [{ segments: [{ id: 'a', slot: 'a', use: 1, cover: [{ box: [0, 0, 20, 10], with: { color: '#fff' } }] }] }, /with 의 값/],
    [{ segments: [{ id: 'a', slot: 'a', use: 1, text: [{ words: '가', from: 2, to: 1 }] }] }, /to 는 from 보다/],
    [{ segments: [], narration: [{ slot: 'v', use: 1, segment: 'z' }] }, /없는 구간 z/], [{ segments: [], loud: 1 }, /모르는 필드 loud/],
  ];
  for (const [e, re] of bad) { write(e); assert.throws(() => readEdits(dir), (x) => x.code === 2 && re.test(x.message), String(re)); }
  write({ segments: [], output: { peak: -2 } });
  assert.deepEqual(readEdits(dir).output, { loudness: -16, peak: -2 });
});

test('글꼴: 없는 글자를 가려내고, 파일이 없거나 웹 글꼴이면 2', (t) => {
  const dir = temp(t);
  fs.writeFileSync(path.join(dir, 'a.ttf'), tinyFont('%AB가'));
  fs.writeFileSync(path.join(dir, 'b.ttf'), tinyFont('A', cmap12(0x1f600, 0x1f610)));
  fs.writeFileSync(path.join(dir, 'c.woff'), 'wOF2'.padEnd(64, ' '));
  assert.deepEqual(missingGlyphs(path.join(dir, 'a.ttf'), 'A나 %가\nC'), ['나', 'C']);
  assert.deepEqual(missingGlyphs(path.join(dir, 'b.ttf'), '\u{1f600}A'), ['A']);
  assert.throws(() => missingGlyphs(path.join(dir, 'c.woff'), 'A'), { code: 2 });
  assert.throws(() => findFont(dir, 'no.ttf', 'A'), { code: 2 });
});

test('글꼴: 운영체제에서 글을 모두 그릴 수 있는 것을 찾음. 이름을 아는 글꼴이 먼저임', (t) => {
  const dir = temp(t);
  const put = (name, chars) => fs.writeFileSync(path.join(dir, name), chars ? tinyFont(chars) : 'broken');
  const find = (words) => path.basename(findFont(dir, null, words, [undefined, path.join(dir, 'none'), dir]));
  put('AAA.ttf', null);
  put('Other.ttf', 'A가나');
  put('malgun.ttf', 'A가');
  assert.equal(find('가A'), 'malgun.ttf');
  assert.equal(find('나'), 'Other.ttf', '아는 글꼴에 없는 글자면 다른 글꼴');
  assert.throws(() => find('다'), { code: 2 });
  assert.deepEqual([fontDirs('win32', {})[0], fontDirs('darwin', {})[0], fontDirs('linux', {})[0]], ['C:\\Windows\\Fonts', '/System/Library/Fonts', '/usr/share/fonts']);
});

test('글꼴: 두 단계 아래와, 못 읽는 폴더 옆의 글꼴을 찾음', (t) => {
  const dir = temp(t);
  const put = (...at) => { const f = path.join(dir, ...at); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, tinyFont('가')); return f; };
  const deep = put('truetype', '나눔', 'NanumGothicBold.ttf');
  assert.equal(findFont(dir, null, '가', [dir]), deep);
  const shut = path.dirname(put('잠김', 'malgun.ttf'));
  fs.symlinkSync(dir, path.join(dir, 'truetype', '돌아옴'), 'junction'); // 위를 가리키는 링크를 따라가면 끝나지 않음
  const locked = process.platform !== 'win32' && process.getuid() !== 0;
  if (locked) fs.chmodSync(shut, 0o000);
  let found;
  try { found = findFont(dir, null, '가', [dir]); } finally { fs.chmodSync(shut, 0o755); }
  assert.equal(path.basename(found), locked ? 'NanumGothicBold.ttf' : 'malgun.ttf');
});

test('글자: 화면보다 넓으면 2, 빠듯하면 알림', (t) => {
  const dir = temp(t);
  fs.writeFileSync(path.join(dir, 'a.ttf'), tinyFont('가나')); // 글자마다 너비가 글자 크기와 같음
  const told = (count, more) => textNotes(dir, { id: 's', text: [{ words: `나\n${'가'.repeat(count)}`, size: 1, font: 'a.ttf', ...more }] }, [1000, 1000]);
  const cut = (re, ...a) => assert.throws(() => told(...a), { code: 2, message: re, next: /줄을 나누거나 size 를 줄/ }, String(a));
  cut(/^구간 s 의 text\[0\]: 글자가 화면 밖으로 나가 잘림.*너비의 101%/, 101);
  assert.equal(told(95).length, 1);
  assert.match(told(95)[0], /구간 s 의 text\[0\]: .*너비의 95%/);
  assert.deepEqual(told(80), []);
  cut(/너비의 50%/, 50, { x: 20 });
  assert.deepEqual([told(38, { x: 20 }).length, told(38, { x: 80 }).length, told(28, { x: 20 }).length], [1, 1, 0], '자리까지 봄');
  cut(/높이의 24%/, 5, { size: 10, y: 10 });
  assert.deepEqual([told(5, { size: 10, y: 15 }).length, told(5, { size: 10, y: 20 }).length], [1, 0], '위아래로도 봄');
  assert.deepEqual(textNotes(dir, { id: 's' }, [1000, 1000]), []);
});

test('소리 셈: 겹치기의 크기, 음악 되풀이, 음악 낮추기', () => {
  const [out, into] = [fades(1000, 0, 200), fades(1000, 200, 0)];
  for (const i of [0, 60, 120, 199]) near(out(800 + i) ** 2 + into(i) ** 2, 1, 1e-6);
  assert.deepEqual(copies(100, 60), [{ at: 0, skip: 0, length: 60, into: 0, out: 0 }]);
  assert.deepEqual(copies(90, 100), [{ at: 10, skip: 0, length: 90, into: 0, out: 0 }], '조금 짧으면 늦게 시작');
  const laps = copies(48000 * 10, 48000 * 25);
  assert.deepEqual(laps.map((c) => [c.at / 48000, c.skip / 48000, c.length / 48000]), [[0, 3, 7], [6, 0, 10], [15, 0, 10]]);
  for (const [i, c] of laps.entries()) if (i) assert.equal(laps[i - 1].at + laps[i - 1].length - c.at, 48000, '1초씩 겹침');
  const talk = new Float32Array(600);
  talk.fill(480 * 0.01, 200, 300);
  const low = ducking(talk, 9);
  assert.equal(low[150], 1);
  near(20 * Math.log10(low[200]), -9, 0.01, '말하기 시작할 때');
  assert.ok(low[299 + 15 + 40 + 1] > 0.99, '끝난 뒤 0.6초 안에 돌아옴');
  const pause = new Float32Array(600);
  pause.fill(480 * 0.01, 100, 200).fill(480 * 0.01, 235, 300);
  assert.ok(ducking(pause, 9).subarray(110, 300).every((v) => v < 0.36), '문장 사이의 짧은 쉼에서는 올라오지 않음');
  const steady = (dB) => ducking(new Float32Array(200).fill(480 * 10 ** (dB / 10)), 9)[199];
  assert.deepEqual([steady(-40), steady(-30) < 0.4], [1, true], '현장 소리에는 낮추지 않고 말소리에만 낮춤');
  const knock = new Float32Array(300);
  knock.fill(480 * 0.01, 100, 115);
  assert.ok(ducking(knock, 9).every((v) => v === 1), '짧게 부딪는 소리에는 낮추지 않음');
  assert.deepEqual([level({ lufs: -28 }), level({ lufs: -70 }), level(null), level({ lufs: -50 })], [12, 0, 0, 24]);
});

test('잇는 필터: 컷은 concat, 겹치기는 xfade', () => {
  const f = joinFilters([{ over: 0, at: 0 }, { over: 12, at: 48 }, { over: 0, at: 84 }, { over: 0, at: 132 }], rate(24));
  assert.equal(f.filter((x) => x.includes('concat=n=2')).length, 2);
  assert.match(f.join('\n'), /\[g0\]tpad=.*\[p1\]\n\[g1\]tpad=.*\[q1\]\n\[p1\]\[q1\]xfade=transition=fade:duration=0\.5:offset=3\.5/);
  assert.match(joinFilters([{ over: 0, at: 0 }], rate(24)).at(-1), /^\[v0\]/);
});

test('잇는 필터: 모든 줄이 fps 로 끝남', () => {
  // ffmpeg 7.0 과 7.1 의 setpts 는 초당 장 수를 지움. 뒤에 fps 가 없으면 컷은 25 로 나오고 겹침은 실패함
  const LISTS = [[[0, 0]], [[0, 0], [0, 48], [0, 96]], [[12, 0], [6, 36], [0, 78]], [[0, 0], [12, 48], [0, 84], [0, 132]]];
  for (const fps of [rate(24), rate(23.976)]) for (const list of LISTS) {
    const lines = joinFilters(list.map(([over, at]) => ({ over, at })), fps);
    const last = lines.pop();
    assert.match(last, /^\[\w+\]setparams=.*\[v\]$/);
    for (const l of lines) assert.ok(l.replace(/\[\w+\]$/, '').endsWith(`,fps=${fps.text}`), l);
    assert.ok(lines.length >= list.length);
  }
});

test('ffmpeg 오류 글: 끝 세 줄과, 까닭이 든 첫 줄', () => {
  const text = "[fc#0] 준비\n[Parsed_xfade_12] The inputs needs to be a constant frame rate; current rate of 1/0 is invalid\n[x] 하나\n[x] 둘\n\n[out#0] 셋\nConversion failed!\n";
  assert.equal(lastWords(text), '[Parsed_xfade_12] The inputs needs to be a constant frame rate; current rate of 1/0 is invalid / [x] 둘 / [out#0] 셋 / Conversion failed!');
  assert.equal(lastWords('a\nError opening output\nb'), 'a / Error opening output / b', '끝 세 줄에 있으면 한 번만');
  assert.equal(lastWords(''), '');
});

test('--out: 없는 드라이브와 공유 폴더는 2', (t) => {
  const win = (...there) => ({ way: path.win32, exists: (f) => there.includes(f), follow: (f) => f });
  for (const p of ['Z:\\영상\\out.mp4', '\\\\srv\\share\\a\\out.mp4']) assert.throws(() => placeOf(p, win()), { code: 2, message: /없는 드라이브나 공유 폴더/ }, p);
  assert.equal(placeOf('C:\\영상\\새\\out.mp4', win('C:\\')), 'C:\\영상\\새\\out.mp4');
  assert.equal(placeOf('\\\\srv\\share\\a\\out.mp4', win('\\\\srv\\share\\')), '\\\\srv\\share\\a\\out.mp4');
  // 조각을 재기 전에 봄: ffmpeg 가 없어도 2 이고, 잰 값을 두는 폴더가 생기지 않음
  const { dir } = project(t, { a: null });
  fs.mkdirSync(path.join(dir, 'upload/a'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'upload/a/1.mp4'), 'x');
  const r = run(['merge', '--dir', dir, '--out', path.join(dir, 'upload', 'x.mp4')], { FFMPEG_PATH: '/없음/ffmpeg' });
  assert.deepEqual([r.code, fs.existsSync(path.join(dir, 'out/cache'))], [2, false], r.err);
});

const failing = (code) => () => { throw Object.assign(new Error(code), { code }); };
test('놓기: 있는 파일을 덮지 않음. 하드 링크가 없는 드라이브에서도 같고, 실패하면 자기가 만든 것만 지움', (t) => {
  const dir = temp(t);
  const [from, to, mine] = ['from', 'to', 'mine'].map((f) => path.join(dir, f));
  fs.writeFileSync(mine, '내 것');
  const check = () => {
    fs.writeFileSync(from, '새것'); // 하드 링크가 없으면 놓을 때 옮겨짐
    assert.deepEqual([placeNew(from, mine), fs.readFileSync(mine, 'utf8')], [false, '내 것']);
    assert.deepEqual([placeNew(from, to), fs.readFileSync(to, 'utf8')], [true, '새것']);
    fs.unlinkSync(to);
  };
  check();
  t.mock.method(fs, 'linkSync', failing('ENOTSUP'));
  check();
  fs.writeFileSync(from, '새것');
  for (const way of ['renameSync', 'copyFileSync']) t.mock.method(fs, way, failing('ENOSPC'));
  assert.throws(() => placeNew(from, to), { code: 'ENOSPC' });
  assert.equal(placeNew(from, mine), false);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['from', 'mine'], '반쪽 파일이 남지 않음');
});

test('놓기: 하드 링크가 없는 드라이브에서도 정식 이름으로 보이는 크기는 0 이나 전체뿐', async (t) => {
  const dir = temp(t);
  const whole = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(4000, 9)]);
  const seen = [];
  /** 이때 프로세스가 강제로 끝나거나 다른 프로그램이 보면 남거나 보이는 것. */
  const look = (at = dir) => {
    for (const e of fs.readdirSync(at, { withFileTypes: true })) {
      if (e.isDirectory()) look(path.join(at, e.name));
      else if (/^(영상-)?\d+\.(mp4|json)$/.test(e.name)) seen.push(fs.statSync(path.join(at, e.name)).size);
    }
  };
  t.mock.method(fs, 'linkSync', failing('ENOTSUP'));
  // 큰 파일의 복사는 오래 걸리므로 반만 쓴 때를 봄
  t.mock.method(fs, 'copyFileSync', (a, b) => { const data = fs.readFileSync(a); fs.writeFileSync(b, data.subarray(0, 2000)); look(); fs.writeFileSync(b, data); });
  for (const way of ['openSync', 'renameSync']) { const own = fs[way]; t.mock.method(fs, way, (...a) => { const r = own(...a); look(); return r; }); }
  assert.equal((await save(path.join(dir, 'upload'), 'a', 'video', Readable.from([whole]))).n, 1);
  const [film, info] = ['film', 'info'].map((f) => path.join(dir, f));
  for (const f of [film, info]) fs.writeFileSync(f, whole);
  settle(film, info, path.join(dir, 'out', '영상-1.mp4'), () => assert.fail('자리가 비어 있음'));
  assert.deepEqual([...new Set(seen)].sort((a, b) => a - b), [0, whole.length]);
  assert.deepEqual([fs.readdirSync(path.join(dir, 'upload/a')), fs.readdirSync(path.join(dir, 'out')).sort()], [['1.mp4'], ['영상-1.json', '영상-1.mp4']]);
});

test('완성본 놓기: 합치는 동안 같은 이름이 생기면 다음 이름으로 가고, 정보 파일도 온전함. 하드 링크가 없어도 같음', (t) => {
  const work = temp(t);
  const [film, info] = [['film', '화면'], ['info', '{"정보":1}']].map(([f, text]) => { fs.writeFileSync(path.join(work, f), text); return path.join(work, f); });
  for (const linked of [true, false]) {
    if (!linked) t.mock.method(fs, 'linkSync', failing('ENOTSUP'));
    const [out, other] = [temp(t), temp(t)];
    const read = (...at) => fs.readFileSync(path.join(...at), 'utf8');
    fs.writeFileSync(path.join(other, 'x.mp4'), '내 영상');
    fs.writeFileSync(path.join(out, '영상-1.json'), '내 정보');
    fs.writeFileSync(path.join(out, '영상-2.mp4'), '내 영상');
    let n = 0;
    const to = settle(film, info, path.join(other, 'x.mp4'), () => path.join(out, `영상-${(n += 1)}.mp4`));
    assert.equal(to, path.join(out, '영상-3.mp4'));
    assert.deepEqual([read(to), read(out, '영상-3.json')], ['화면', '{"정보":1}'], `${linked}`);
    assert.deepEqual([read(other, 'x.mp4'), read(out, '영상-1.json'), read(out, '영상-2.mp4')], ['내 영상', '내 정보', '내 영상']);
    assert.deepEqual([fs.readdirSync(other), fs.readdirSync(out).sort()], [['x.mp4'], ['영상-1.json', '영상-2.mp4', '영상-3.json', '영상-3.mp4']], '흔적이 없음');
  }
});

test('완성본 자리: 정하지 않으면 다음 번호, upload 안과 입력과 있는 파일은 2(심볼릭 링크로 가리켜도)', (t) => {
  const { dir, kit } = project(t, { a: null });
  const first = target(dir, { ...kit, title: ' 물/가:의 "배" ' }, null, []);
  assert.equal(path.basename(first), '물-가-의-배-1.mp4');
  fs.writeFileSync(first, '');
  assert.match(target(dir, { ...kit, title: '물/가:의 "배"' }, null, []), /-2\.mp4$/);
  fs.writeFileSync(first.replace(/1\.mp4$/, '2.json'), '{}');
  assert.match(target(dir, { ...kit, title: '물/가:의 "배"' }, null, []), /-3\.mp4$/, '옆의 JSON 만 있는 번호도 건너뜀');
  if (process.platform !== 'win32') { // 가리키는 곳이 없는 링크도 이름을 차지함. 건너뛰지 않으면 놓을 자리를 끝없이 찾음
    fs.symlinkSync(path.join(dir, '없음'), first.replace(/1\.mp4$/, '3.mp4'));
    assert.match(target(dir, { ...kit, title: '물/가:의 "배"' }, null, []), /-4\.mp4$/);
  }
  const refuse = (p, list = []) => assert.throws(() => target(dir, kit, p, list), { code: 2 }, p);
  refuse(path.join(dir, 'upload', 'x.mp4'));
  refuse(path.join(dir, 'a.mov'));
  refuse(first);
  for (const name of ['edits', 'kit']) refuse(path.join(dir, `${name}.mp4`)); // 옆에 쓰는 JSON 이 사용자의 파일을 덮음
  fs.symlinkSync(path.join(dir, 'upload'), path.join(dir, 'link'), 'junction');
  refuse(path.join(dir, 'link', 'x.mp4'));
  refuse(path.join(dir, 'new.mp4'), [path.join(dir, 'new.mp4')]);
});

test('계획한 자리: 구간 경계, 원본의 컷과 검은 장, 덮기와 글자의 때, 멈춘 곳', () => {
  const seen = { fps: 24, cuts: [36, 90], jumps: [], blacks: [{ from: 40, to: 41 }] };
  const s = { at: 100, start: 1, end: 3, speed: 2, from: 24, to: 72, frames: 36, held: 12, source: { seen }, cover: [{ from: 1.5, to: 2 }], text: [{ from: 0.5, to: 1 }] };
  const p = planned([s], 24);
  assert.deepEqual(p.cuts, [100, 106, 112, 124]);
  assert.deepEqual(p.holds, [{ from: 124, to: 135 }]);
  assert.deepEqual(p.blacks, [{ from: 108, to: 110 }]);
});

// 만든 조각을 재기. [이름, 만드는 법, 걸림, 알림]
const MOVE = 'testsrc2';
const FLAWS = [
  ['한 장 번쩍임', { picture: MOVE, filter: "drawbox=c=white:t=fill:enable='eq(n,20)'" }, /한 장만 튀는 화면: 0\.83초/],
  ['검은 장', { picture: MOVE, filter: "drawbox=c=black:t=fill:enable='between(n,20,25)'" }, /검은 화면: 0\.83초~1\.08초/],
  ['틀린 비율', { picture: MOVE, size: [568, 320] }, /비율이 다름: 568x320/],
  ['끊겨 바뀜', { picture: MOVE, filter: "hue=h=180:enable='gte(n,24)',negate=enable='gte(n,24)'" }, null, /끊겨 바뀌는 곳: 1\.00초/],
  ['일부만 바뀜', { picture: 'color=c=0x406080', filter: "drawbox=x=100:y=100:w=60:h=60:c=white:t=fill:enable='gte(n,24)'" }, null, /일부가 갑자기 바뀌는 곳: 1\.00초/],
  ['멈춤', { picture: MOVE, filter: 'trim=end=1,tpad=stop_mode=clone:stop_duration=1' }, null, /거의 움직이지 않는 곳: 1\.0\d초/],
  ['소리 없음', { picture: MOVE, sound: null }, null, /소리가 없음/],
  ['늦은 화면', { picture: MOVE, delay: 0.5 }, null, /0\.5\d?초 늦게/],
  ['색 정보 없음', { picture: MOVE, tag: '' }, null, /색 정보가 없음/],
];
ffmpegTest('자료: 늦은 화면이 정말 늦음', (t) => {
  for (const [delay, how] of [[0.5, {}], [0.25, { fps: 25, seconds: 1 }]]) {
    const file = make(path.join(temp(t), 'late.mp4'), { delay, ...how });
    near(firstPicture(file), delay, 1 / (how.fps ?? 24), '첫 장의 시각');
    assert.equal(framesOf(file, { w: 8, h: 8 }).length >= Math.round(((how.seconds ?? 2) - delay) * (how.fps ?? 24)), true, '장이 빠지지 않음');
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['late.mp4']);
  }
});

ffmpegTest('inspect: 흠마다 걸리거나 알림', (t) => {
  const { dir } = project(t, Object.fromEntries(FLAWS.map(([, how], i) => [`f${i}`, how])));
  const r = run(['inspect', '--dir', dir]);
  assert.equal(r.code, 1, r.err);
  FLAWS.forEach(([name, , hit, note], i) => {
    const item = r.last.items[i];
    if (hit) assert.match(item.hits.join('\n'), hit, name); else assert.deepEqual(item.hits, [], name);
    if (note) assert.match(item.notes.join('\n'), note, name);
    assert.ok(fs.statSync(item.sheet.file).size > 2000);
  });
});

ffmpegTest('inspect: 빠른 움직임, 고정 화면, 컷이 든 정상 조각에서 걸림 0. 말소리 칸이 조용하면 걸림', (t) => {
  const still = { picture: 'color=c=0x406080', filter: 'noise=alls=6:allf=t' };
  const { dir, kit } = project(t, {
    fast: { picture: 'testsrc2', filter: 'scroll=horizontal=0.05:vertical=0.03' }, still,
    slow: { picture: 'color=c=0x406080', filter: "geq=lum='if(between(X,40+N/4,90+N/4)*between(Y,200,230),220,90)':cb=128:cr=128" },
    cut: { filter: "hue=h=180:enable='gte(n,24)'" }, mute: { ...still, sound: null },
  });
  const r = run(['inspect', '--dir', dir]);
  assert.equal(r.code, 0, JSON.stringify(r.last));
  assert.doesNotMatch(r.last.items[2].notes.join(), /움직이지 않는/, '1초에 6픽셀씩 움직이는 작은 물건');
  kit.clips.forEach((c) => { c.say = '말'; });
  kit.clips[0].voice = 'v';
  fs.writeFileSync(path.join(dir, 'kit.json'), JSON.stringify(kit));
  const again = run(['inspect', '--dir', dir]).last.items;
  assert.deepEqual(again.map((x) => x.hits.length), [0, 0, 0, 0, 1]);
  assert.match(again[4].hits[0], /말소리가 있어야/);
});

ffmpegTest('inspect: 읽을 수 없는 파일은 1, 해설과 음악과 그림도 봄, --file 은 남의 폴더에 쓰지 않음', async (t) => {
  const { dir } = project(t, { a: {} }, { voices: [{ id: 'v', prompt: '-', say: '-' }], music: { prompt: '-', seconds: 2 } });
  tone(path.join(dir, 'upload/v/1.wav'), 'anullsrc', 1);
  tone(path.join(dir, 'upload/music/1.wav'), 'sine=f=300', 2);
  const r = run(['inspect', '--dir', dir]);
  assert.match(r.last.items[1].hits.join(), /소리가 없음/);
  assert.match(r.last.items[2].notes.join(), /2\.0초가 완성본 4초보다 짧음/);
  const file = path.join(dir, 'x.mp4');
  fs.copyFileSync(path.join(dir, 'upload/a/1.mp4'), file);
  const before = fs.readdirSync(dir);
  const one = run(['inspect', '--file', file]);
  assert.equal(one.code, 0);
  assert.ok(fs.existsSync(one.last.items[0].sheet.file));
  assert.deepEqual(fs.readdirSync(dir), before);
  await wiped(path.dirname(one.last.items[0].sheet.file));
  fs.writeFileSync(file, 'x'.repeat(4000));
  assert.equal(run(['inspect', '--file', file]).code, 1);
});

const TINY = [128, 128];
/** 만들어 둔 영상을 다시 담거나 바꿔 같은 폴더에 둠. */
const remux = (from, name, args) => { const to = path.join(path.dirname(from), name); ffmpeg([...args.flatMap((a) => (a === 'IN' ? ['-i', from] : [a])), to]); return to; };

/** 앞 55% 만 받은 것. */
const firstPart = (file) => { const data = fs.readFileSync(file); return data.subarray(0, Math.round(data.length * 0.55)); };
/** 도중의 세 곳에서 바이트가 깨진 것. */
function garbled(file) {
  const data = fs.readFileSync(file);
  for (const part of [0.4, 0.5, 0.6]) data.subarray(Math.round(data.length * part)).subarray(0, 400).forEach((v, i, list) => { list[i] = (v * 7 + 13) & 255; });
  return data;
}

ffmpegTest('재기: 55% 로 자른 조각은 걸림, 바이트가 깨진 조각은 알림', (t) => {
  const ids = ['mp4', 'mov', 'webm', 'longer', 'late', 'cut', 'bad'];
  const { dir } = project(t, Object.fromEntries(ids.map((id) => [id, null])), { size: TINY });
  const put = (id, ext = 'mp4') => { const f = path.join(dir, 'upload', id, `1.${ext}`); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };
  const from = make(path.join(dir, 'made', 'a.mp4'), { size: TINY, seconds: 4 });
  const NOISY = (seconds) => ['-f', 'lavfi', '-t', String(seconds), '-i', 'sine=f=300:r=48000'];
  const whole = remux(from, 'whole.mp4', ['IN', '-c', 'copy', '-movflags', '+faststart']);
  fs.copyFileSync(whole, put('mp4'));
  ffmpeg(['-i', from, '-c', 'copy', put('mov', 'mov')]);
  ffmpeg(['-i', from, '-c:v', 'libvpx', '-threads', '1', '-b:v', '500k', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', put('webm', 'webm')]);
  ffmpeg(['-i', from, ...NOISY(5), '-map', '0:v', '-map', '1:a', '-c:v', 'copy', put('longer')]);
  ffmpeg(['-i', from, '-itsoffset', '1', ...NOISY(4), '-map', '0:v', '-map', '1:a', '-c:v', 'copy', put('late')]); // 늦게 시작해 화면보다 늦게 끝나는 소리
  fs.writeFileSync(put('cut'), firstPart(whole));
  fs.writeFileSync(put('bad'), garbled(whole));
  const items = Object.fromEntries(run(['inspect', '--dir', dir]).last.items.map((x) => [x.name.split(' ')[0], x]));
  const fault = (id) => items[id].notes.filter((n) => /푸는 동안 오류/.test(n));
  for (const id of ids.slice(0, 5)) assert.deepEqual([items[id].hits, fault(id)], [[], []], id);
  assert.equal(items.cut.hits.length, 1, items.cut.hits.join());
  assert.match(items.cut.hits[0], /적힌 길이 4\.0\d초.*풀리는 길이 2\.\d+초/);
  assert.deepEqual([items.bad.hits, fault('bad').length], [[], 1], items.bad.notes.join());
  assert.doesNotMatch(fault('bad')[0], /0x[0-9a-f]{4}/, '돌릴 때마다 바뀌는 주소는 빼고 적음');
});

ffmpegTest('재기: 화면과 소리가 모두 늦게 시작하는 WebM 과 소리 줄이 둘인 조각은 걸림 0건', (t) => {
  const { dir } = project(t, { late: null, cut: null, two: null }, { size: TINY });
  const put = (id, ext) => { const f = path.join(dir, 'upload', id, `1.${ext}`); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };
  const from = make(path.join(dir, 'made', 'a.mp4'), { size: TINY, seconds: 4 });
  const late = put('late', 'webm');
  ffmpeg(['-i', from, '-c:v', 'libvpx', '-threads', '1', '-b:v', '500k', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-output_ts_offset', '1', late]);
  const [, stated, start] = /Duration: 00:00:([\d.]+), start: ([\d.]+)/.exec(infoText(late));
  assert.ok(start > 0.9 && stated > 4.9, `늦게 시작하고, 적힌 길이가 끝의 때인 자료여야 함: ${stated} ${start}`);
  fs.writeFileSync(put('cut', 'webm'), firstPart(late));
  ffmpeg(['-i', from, '-f', 'lavfi', '-t', '7', '-i', 'sine=f=300:r=48000', '-map', '0', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', put('two', 'mp4')]);
  const items = run(['inspect', '--dir', dir]).last.items;
  assert.deepEqual(items.map((x) => x.hits.length), [0, 1, 0], items.map((x) => x.hits.join()).join('\n'));
  assert.match(items[1].hits[0], /적힌 길이 4\.0\d초.*풀리는 길이 [12]\.\d+초/, '늦게 시작한 만큼을 빼도 덜 받은 것은 걸림');
});

ffmpegTest('재기: 머리글 없는 소리 파일은 걸림 0건', (t) => {
  // 앞 2초가 조용해 비트레이트로 어림한 길이가 크게 틀림
  const { dir } = project(t, { a: null }, { length: 4, voices: [{ id: 'v', prompt: '-', say: '-' }], music: { prompt: '-', seconds: 20 } });
  const sound = ['-f', 'lavfi', '-t', '20', '-i', "aevalsrc='0.4*(random(0)-0.5)*gte(t,2)':s=48000"];
  const files = [['1.aac', ['-c:a', 'aac', '-b:a', '128k']], ['2.mp3', ['-c:a', 'libmp3lame', '-q:a', '2', '-write_xing', '0']]];
  for (const slot of ['v', 'music']) fs.mkdirSync(path.join(dir, 'upload', slot), { recursive: true });
  for (const [name, coded] of files) {
    const file = path.join(dir, 'upload/v', name);
    ffmpeg([...sound, ...coded, file]);
    fs.copyFileSync(file, path.join(dir, 'upload/music', name));
    const [, h, m, sec] = /Duration: (\d+):(\d+):([\d.]+)/.exec(infoText(file));
    assert.ok(Number(h) * 3600 + Number(m) * 60 + Number(sec) > 40, `${name}: 적힌 길이가 2배를 넘는 자료여야 함: ${h}:${m}:${sec}`);
    for (const slot of ['v', 'music']) {
      const [item] = run(['inspect', '--dir', dir, '--slot', slot, '--use', name[0]]).last.items;
      assert.deepEqual(item.hits, [], `${slot} ${name}`);
      near(item.values.soundSeconds, 20, 0.1, `${slot} ${name} 의 길이`);
    }
  }
});

ffmpegTest('재기: 화면보다 0.1초 넘게 긴 소리는 알림', (t) => {
  const { dir } = project(t, { long: null, near: null, late: null }, { size: TINY });
  const bare = make(path.join(dir, 'made', 'a.mp4'), { size: TINY, sound: null });
  for (const [id, seconds, more] of [['long', 2.5, []], ['near', 2.05, []], ['late', 1.6, ['-itsoffset', '1']]]) {
    fs.mkdirSync(path.join(dir, 'upload', id), { recursive: true });
    ffmpeg(['-i', bare, ...more, '-f', 'lavfi', '-t', String(seconds), '-i', 'sine=f=300:r=48000', '-map', '0:v', '-map', '1:a', '-c:v', 'copy', path.join(dir, 'upload', id, '1.mp4')]);
  }
  const r = run(['inspect', '--dir', dir]);
  assert.equal(r.code, 0, r.err);
  const told = r.last.items.map((x) => x.notes.filter((n) => /소리가 화면보다/.test(n)));
  assert.deepEqual(told.map((x) => x.length), [1, 0, 1], told.join());
  assert.match(told[0][0], /0\.5\d?초 김/);
  assert.match(told[2][0], /0\.6\d?초 김/, '늦게 시작한 만큼을 더해 봄');
});

const PQ = 'setparams=range=tv:colorspace=bt2020nc:color_primaries=bt2020:color_trc=smpte2084';
ffmpegTest('재기: 1에 가까운 화소 비율은 걸림 0건', (t) => {
  const SARS = { near: '1215/1216', close: '1280/1281', wide: '4/3' };
  const p = project(t, Object.fromEntries(Object.entries(SARS).map(([id, sar]) => [id, { size: TINY, filter: `setsar=${sar}:max=2000` }])), { size: TINY }); // max 를 안 주면 분모가 100 을 넘는 값은 1:1 로 담김
  for (const [id, sar] of Object.entries(SARS)) assert.match(infoText(path.join(p.dir, 'upload', id, '1.mp4')), new RegExp(`SAR ${sar.replace('/', ':')} `), `${id}: 자료의 화소 비율`);
  const items = run(['inspect', '--dir', p.dir]).last.items;
  assert.deepEqual(items.map((x) => x.hits.length), [0, 0, 1], JSON.stringify(items));
  assert.match(items[2].hits[0], /화소가 정사각형이 아님/);
  const seg = (id) => ({ id, slot: id, use: 1 });
  p.write({ segments: ['near', 'close', 'wide'].map(seg) });
  assert.deepEqual(['near', 'close', 'wide'].map((id) => run(['edit', '--dir', p.dir, '--segment', id]).code), [0, 0, 2]);
  const r = run(['merge', '--dir', p.dir]);
  assert.deepEqual([r.code, /^wide 1판: 화소가 정사각형이 아님/.test(r.last.reason)], [2, true], r.last.reason);
});

/** MP4 의 화면에 90도 돌려 보라는 표시를 붙임. 붙이는 인자가 ffmpeg 의 판마다 달라 바이트로 적음. */
function turn(file, height) {
  const data = fs.readFileSync(file);
  const at = data.indexOf('tkhd') + 4 + 40; // 화면이 첫 트랙. 판 0 의 머리 40바이트 뒤가 행렬
  [0, 0x10000, 0, -0x10000, 0, 0, height * 0x10000, 0, 0x40000000].forEach((v, i) => data.writeInt32BE(v, at + i * 4));
  fs.writeFileSync(file, data);
}

ffmpegTest('재기: HDR 과 눌린 화소는 걸림, 회전은 바른 크기', (t) => {
  const size = [128, 224];
  // 누운 채 담긴 224x128. 왼쪽 절반이 흼. 돌리면 위나 아래 절반이 흼
  const p = project(t, { hdr: { size, tag: PQ, filter: 'setsar=4/3' }, hlg: { size, tag: PQ.replace('smpte2084', 'arib-std-b67') }, turned: { size: [224, 128], picture: 'color=c=black', filter: 'drawbox=x=0:y=0:w=112:h=128:c=white:t=fill' } }, { size, ratio: '4:7', length: 2 });
  turn(path.join(p.dir, 'upload/turned/1.mp4'), 128);
  const items = run(['inspect', '--dir', p.dir]).last.items;
  assert.deepEqual(items.map((x) => x.hits.length), [2, 1, 0], JSON.stringify(items));
  assert.match(items[0].hits.join('\n'), /HDR 화면\(PQ\)[^]*화소가 정사각형이 아님/);
  assert.match(items[1].hits[0], /HDR 화면\(HLG\)/);
  assert.equal(items[2].values.size, '128x224');
  p.write({ segments: [{ id: 'a', slot: 'hdr', use: 1 }] });
  for (const a of [['edit', '--segment', 'a'], ['merge']]) {
    const r = run([a[0], '--dir', p.dir, ...a.slice(1)]);
    assert.deepEqual([r.code, /^hdr 1판: HDR 화면\(PQ\)/.test(r.last.reason)], [2, true], r.last.reason);
  }
  p.write({ segments: [{ id: 'a', slot: 'turned', use: 1 }] });
  const film = merged(p.dir);
  assert.deepEqual([film.code, film.last.values.size], [0, '128x224'], film.out);
  const [, , , , f] = framesOf(film.last.file, { w: size[0], h: size[1] });
  const half = (from, to) => avg(f.subarray(from * size[0], to * size[0]));
  near(Math.abs(half(8, 104) - half(120, 216)), 255, 25, '위와 아래가 희고 검음');
  near(avg(f.filter((_, i) => i % 128 < 60)), avg(f.filter((_, i) => i % 128 >= 68)), 3, '왼쪽과 오른쪽은 같음');
});

ffmpegTest('재기: 0.3초 해설은 알림, 무음은 걸림', (t) => {
  const p = project(t, { a: { size: TINY }, say: { size: TINY, seconds: 0.375, sound: 'sine=f=500:r=48000' } }, { size: TINY, length: 2, voices: ['v', 'w', 'x'].map((id) => ({ id, prompt: '-', say: '-' })) });
  p.kit.clips[1].say = '네';
  fs.writeFileSync(path.join(p.dir, 'kit.json'), JSON.stringify(p.kit));
  tone(path.join(p.dir, 'upload/v/1.wav'), 'sine=f=500:r=48000', 0.3);
  tone(path.join(p.dir, 'upload/w/1.wav'), 'anullsrc=r=48000:cl=stereo', 0.3);
  tone(path.join(p.dir, 'upload/x/1.wav'), 'anullsrc=r=48000:cl=stereo', 1);
  const items = run(['inspect', '--dir', p.dir]).last.items.slice(1);
  const brief = (list) => list.filter((n) => /너무 짧아/.test(n));
  assert.deepEqual(items.map((x) => [x.hits.length, brief(x.notes).length]), [[0, 1], [0, 1], [1, 0], [1, 0]], JSON.stringify(items));
  for (const x of items.slice(2)) assert.match(x.hits[0], /소리가 없음/);
  // merge 도 같은 잣대로 알림
  p.write({ segments: [{ id: 'a', slot: 'a', use: 1 }, { id: 'say', slot: 'say', use: 1 }], narration: [{ slot: 'v', use: 1, segment: 'a' }, { slot: 'x', use: 1, segment: 'a', at: 0.5 }] });
  const r = merged(p.dir);
  assert.deepEqual(brief(r.last.notes).map((n) => n.split(':')[0]).sort(), ['say 1판', '해설 v 1판'].sort(), r.last.notes.join('\n'));
  assert.deepEqual(r.last.notes.filter((n) => /소리가 없음/.test(n)).map((n) => n.split(':')[0]), ['해설 x 1판']);
});

ffmpegTest('재기: 첫 장과 끝 장의 번쩍임에 덮기 값', (t) => {
  const p = project(t, { a: { size: TINY, filter: "drawbox=c=white:t=fill:enable='eq(n,0)+eq(n,47)'" }, b: { size: TINY, picture: 'color=c=0x406080', filter: "drawbox=x=40:y=40:w=24:h=24:c=white:t=fill:enable='eq(n,47)'" }, c: { size: TINY, filter: "hue=h=180:enable='gte(n,24)',negate=enable='gte(n,24)'" } }, { size: TINY });
  const [a, b, c] = run(['inspect', '--dir', p.dir]).last.items;
  const covers = (item) => item.notes.flatMap((n) => { const m = /\(cover 에 (.*)\)/.exec(n); return m ? JSON.parse(`[${m[1]}]`) : []; });
  assert.deepEqual([a.hits, covers(a)], [[], [patchOf(0, 24), patchOf(47, 24)]], a.notes.join());
  assert.deepEqual([b.hits, covers(b)], [[], [patchOf(47, 24)]], b.notes.join());
  assert.deepEqual(covers(c), [], '가운데의 장면 바뀜에는 덮기 값을 내지 않음');
  for (const [slot, item] of [['a', a], ['b', b]]) {
    p.write({ segments: [{ id: 's', slot, use: 1, cover: covers(item) }] });
    const r = run(['edit', '--dir', p.dir, '--segment', 's']);
    assert.equal(r.code, 0, r.err);
    const [again] = run(['inspect', '--file', r.last.file]).last.items;
    assert.deepEqual([again.hits, again.notes.filter((n) => /바뀌는 곳/.test(n))], [[], []], slot);
  }
});

/** 구간 하나를 만들어 화면을 풂. */
function edited(p, segment) {
  p.write({ segments: [{ id: 's', slot: 'a', use: 1, ...segment }] });
  const r = run(['edit', '--dir', p.dir, '--segment', 's']);
  assert.equal(r.code, 0, r.err);
  return { ...r.last, frames: framesOf(r.last.file) };
}
/** n 번째 장의 밝기가 n 에 비례하는 조각. 어느 장이 어디로 갔는지 밝기로 앎. */
const RAMP = { picture: 'color=c=black', filter: "geq=lum='16+N*4':cb=128:cr=128", seconds: 2 };
const lumas = (frames) => frames.map(avg);

ffmpegTest('edit: 자르기, 빠르기, 멈춤, 소리 길이', (t) => {
  const p = project(t, { a: RAMP });
  const all = lumas(edited(p, {}).frames);
  assert.equal(all.length, 48);
  const cut = lumas(edited(p, { start: 0.5, end: 1.5 }).frames);
  assert.equal(cut.length, 24);
  near(cut[0], all[12], 2.5, '첫 장'); near(cut[23], all[35], 2.5, '끝 장');
  const fast = lumas(edited(p, { speed: 2 }).frames);
  assert.equal(fast.length, 24);
  near(fast[12], all[24], 5, '빠르게');
  const held = edited(p, { end: 1, hold: 0.5 });
  const h = lumas(held.frames);
  assert.equal(h.length, 36);
  for (const v of h.slice(24)) near(v, all[23], 2.5, '멈춘 장');
  near(pcmOf(held.file).length, 1.5 * 48000, 1, '소리 길이');
});

ffmpegTest('edit: 덮기는 정한 자리와 때만 바꿈. crop 을 함께 써도 자리가 맞음', (t) => {
  // 왼쪽 아래에 앞쪽 1초만 흰 네모가 있음. 1.5초의 장으로 그 자리를 덮으면 사라져야 함
  const spot = { picture: 'gradients=c0=0x203040:c1=0x8090a0:speed=0.00001:seed=3', filter: "drawbox=x=iw*0.1:y=ih*0.6:w=iw*0.3:h=ih*0.1:c=white:t=fill:enable='lt(n,24)'" };
  const p = project(t, { a: spot });
  const plain = edited(p, {}).frames;
  const box = [8, 58, 36, 14];
  const covered = edited(p, { cover: [{ box, from: 0, to: 0.5, with: { at: 1.5 } }] }).frames;
  near(gapIn(covered[4], plain[40], box), 0, 4, '덮은 안쪽은 가져온 장과 같음');
  assert.ok(gapIn(plain[4], plain[40], box) > 20, '원래는 달랐음');
  near(gapIn(covered[4], plain[4], [6, 56, 40, 18], true), 0, 2, '바깥은 그대로');
  near(gapIn(covered[14], plain[14], box), 0, 2, '정한 때가 지나면 그대로');
  const blurred = edited(p, { cover: [{ box: [0, 50, 50, 30], with: { blur: true } }] }).frames;
  assert.ok(gapIn(blurred[4], plain[4], [8, 58, 36, 14]) > 5);
  near(gapIn(blurred[4], plain[4], [0, 48, 52, 34], true), 0, 2, '흐리게 한 바깥');
  // 넓은 원본을 왼쪽만 남기면 자리도 원본 기준으로 따라감
  const wide = project(t, { a: { picture: 'color=c=0x406080', size: [640, 568], filter: 'drawbox=x=0:y=0:w=64:h=57:c=white:t=fill' } });
  const left = edited(wide, { crop: [0, 0.5] }).frames[4];
  assert.ok(avg(left.subarray(0, 60)) > 200, '왼쪽을 남기면 흰 네모가 보임');
  const gone = edited(wide, { crop: [0, 0.5], cover: [{ box: [0, 0, 11, 11], with: { blur: true } }] }).frames[4];
  assert.ok(gapIn(gone, left, [0, 0, 20, 10]) > 10, '같은 자리가 흐려짐');
  assert.ok(avg(edited(wide, { crop: [1, 0.5] }).frames[4].subarray(0, 60)) < 150, '오른쪽을 남기면 안 보임');
});

ffmpegTest('edit: 그림으로 덮기. 같은 이름으로 그림을 바꾸면 다시 만들고, 바뀐 것이 없으면 다시 씀', (t) => {
  const p = project(t, { a: { picture: 'color=c=black' } });
  const patch = path.join(p.dir, 'patch.png');
  const paint = (c) => ffmpeg(['-f', 'lavfi', '-i', `color=c=${c}:s=64x64`, '-frames:v', '1', '-update', '1', patch]);
  const seg = { cover: [{ box: [25, 25, 50, 50], with: { image: 'patch.png' } }] };
  const mid = (r) => r.frames[4][SIZE[0] * (SIZE[1] / 2) + SIZE[0] / 2];
  paint('white');
  const one = edited(p, seg);
  assert.ok(mid(one) > 240 && one.made);
  assert.equal(edited(p, seg).made, false);
  paint('0x808080');
  const two = edited(p, seg);
  assert.ok(two.made);
  near(mid(two), 128, 4);
  assert.equal(edited(p, { ...seg, gain: 3, fade: 0.2 }).made, false, '소리 크기와 겹치기는 화면을 다시 만들지 않음');
  assert.ok(edited(p, { ...seg, end: 1 }).made);
  assert.equal(fs.readdirSync(path.join(p.dir, 'out/parts')).length, 1, '옛 중간 파일은 남기지 않음');
});

/** 글자 기능이 없는 ffmpeg 에서는 까닭과 글자 전용 안내를 냄. */
function lacksText(p) {
  p.write({ segments: [{ id: 's', slot: 'a', use: 1, text: [{ words: '가' }] }] });
  const r = run(['edit', '--dir', p.dir, '--segment', 's']);
  assert.equal(r.code, 3, r.err);
  assert.match(r.last.reason, /drawtext/);
  assert.match(r.last.next, /글자/);
  assert.equal(fs.existsSync(path.join(p.dir, 'out')), false, '원본을 재기 전에 알리므로 아무것도 남지 않음');
}

ffmpegTest('edit: 글자가 정한 때에만, 기호와 줄바꿈까지 그대로 보임. 원본은 그대로', (t) => {
  const p = project(t, { a: { picture: 'color=c=black' } });
  if (!TEXT) return lacksText(p);
  const chars = [...`%\\'":,{}[];=가나`].sort().join('');
  fs.writeFileSync(path.join(p.dir, '내 글꼴.ttf'), tinyFont(chars));
  const before = sha(path.join(p.dir, 'upload/a/1.mp4'));
  const words = `%{가}\\\n'":[나];=,`;
  const px = 28; // 글자 한 칸의 너비 = 크기 28px
  const { frames } = edited(p, { text: [{ words, x: 50, y: 50, size: (px / SIZE[1]) * 100, font: '내 글꼴.ttf', from: 0.5, to: 1.5 }] });
  for (const n of [10, 40]) assert.ok(frames[n].every((v) => v < 4), `${n}번째 장에는 글자가 없음`);
  const tall = (f, x, from, to) => { let n = 0; for (let y = from; y < to; y += 1) if (f[y * SIZE[0] + x] > 170) n += 1; return n; };
  const half = SIZE[1] / 2;
  words.split('\n').forEach((line, row) => {
    const start = (SIZE[0] - line.length * px) / 2; // drawtext 는 앞 여백을 빼고 가운데에 놓으므로 한 칸 안에서 찾음
    [...line].forEach((ch, i) => {
      const heights = Array.from({ length: px }, (_, k) => tall(frames[24], Math.round(start + i * px + k), row ? half : half - 60, row ? half + 60 : half));
      near(Math.max(...heights), ((150 + chars.indexOf(ch) * 50) / 1000) * px, 3, `${row + 1}번째 줄 ${ch}`);
    });
  });
  assert.equal(sha(path.join(p.dir, 'upload/a/1.mp4')), before);
  p.write({ segments: [{ id: 's', slot: 'a', use: 1, text: [{ words: '다', font: '내 글꼴.ttf' }] }] });
  const lack = run(['edit', '--dir', p.dir, '--segment', 's']);
  assert.equal(lack.code, 2);
  assert.match(lack.last.reason, /글꼴에 없는 글자: 다/);
});

ffmpegTest('글자: 셈한 너비가 그린 너비와 맞음. 운영체제의 한글 글꼴에서도', (t) => {
  const p = project(t, { a: { size: TINY } }, { size: TINY });
  if (!TEXT) return lacksText(p);
  const cwd = temp(t);
  fs.writeFileSync(path.join(cwd, 'tiny.ttf'), tinyFont('가나'));
  fs.copyFileSync(findFont(cwd, null, '가A'), path.join(cwd, 'own'));
  for (const [font, words] of [['tiny.ttf', '가나가'], ['own', '오늘부터 바로 신청할 수 있습니다'], ['own', 'To AVATAR, 100% (Wave) 가격']]) {
    fs.writeFileSync(path.join(cwd, 'words'), words);
    const r = spawnSync(FF, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=2000x200', '-vf', `drawtext=fontfile=${font}:textfile=words:expansion=none:fontsize=60:x=50:y=80:fontcolor=white:box=1:boxcolor=white:boxborderw=0,format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-'], { cwd, maxBuffer: 1e7 });
    assert.equal(r.status, 0, String(r.stderr));
    const lit = Array.from({ length: 2000 }, (_, x) => x).filter((x) => { for (let y = 0; y < 200; y += 1) if (r.stdout[y * 2000 + x] > 128) return true; return false; });
    const [drawn, [told]] = [lit.at(-1) - lit[0] + 1, widthsOf(path.join(cwd, font), [words])];
    near(told * 60, drawn, drawn * 0.05, `${words} 의 너비`);
  }
});

ffmpegTest('글자: 반투명 바탕 두 줄의 줄 사이 밝기가 같음', (t) => {
  const p = project(t, { a: { picture: 'color=c=0x406080' } });
  if (!TEXT) return lacksText(p);
  fs.writeFileSync(path.join(p.dir, 'a.ttf'), tinyFont('가나'));
  const px = 40; // 글자 한 칸의 너비
  const draw = (back, more) => edited(p, { text: [{ words: '가가가\n나', x: 50, y: 50, size: (px / SIZE[1]) * 100, font: 'a.ttf', back, ...more }] });
  const plain = edited(p, {}).frames[10];
  const [w, mid] = [SIZE[0], SIZE[1] / 2];
  const [left, right] = [w / 2 - 1.5 * px, w / 2 + 1.5 * px];
  const f = draw('#ffffff80', { from: 0.25, to: 1 }).frames;
  const column = (frame, x) => Array.from({ length: SIZE[1] }, (_, y) => frame[y * w + x]);
  for (const x of [left - 6, right + 5]) { // 바탕의 여백. 글자가 없음
    const lit = column(f[10], x).flatMap((v, y) => (v > plain[0] + 40 ? [[y, v]] : []));
    near(lit.length, px * 2.35 + px * 0.6, 4, '바탕의 높이');
    assert.equal(lit.at(-1)[0] - lit[0][0] + 1, lit.length, '줄 사이가 비지 않음');
    near(lit[0][0] + lit.length / 2, mid, 2, '바탕의 가운데');
    assert.ok(Math.max(...lit.map(([, v]) => v)) - Math.min(...lit.map(([, v]) => v)) <= 2, `띠가 없음: ${lit.map(([, v]) => v)}`);
  }
  near(gapIn(f[10], plain, [20, 35, 60, 30], true), 0, 1, '바탕 밖은 그대로');
  assert.deepEqual([4, 30].map((n) => Math.round(gapIn(f[n], plain, [0, 0, 100, 100]))), [0, 0], '정한 때에만 보임');
  // 바탕의 색이 적은 그대로 나옴
  const [red] = framesOf(draw('#c02010').file, { w: SIZE[0], h: SIZE[1], rgb: true });
  const at = (mid * w + left - 6) * 3;
  [0xc0, 0x20, 0x10].forEach((v, i) => near(red[at + i], v, 5, '바탕의 색'));
});

ffmpegTest('이름에 %d 가 든 그림으로 덮음', (t) => {
  const p = project(t, { a: { picture: 'color=c=black' } });
  const jpg = path.join(p.dir, 'x.jpg');
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=white:s=64x64', '-frames:v', '1', '-update', '1', jpg]);
  for (const name of ['100%d 할인.jpg', '표%03d.png', '그림']) { // 확장자가 틀리거나 없어도 내용으로 봄
    fs.copyFileSync(jpg, path.join(p.dir, name));
    const { frames } = edited(p, { cover: [{ box: [25, 25, 50, 50], with: { image: name } }] });
    assert.ok(frames[4][SIZE[0] * (SIZE[1] / 2) + SIZE[0] / 2] > 240, name);
  }
});

ffmpegTest('저절로 자른 구간과 덮은 구간을 알림', (t) => {
  const p = project(t, { wide: { size: [224, 128] }, a: { size: TINY } }, { size: TINY, length: 8 });
  const cover = [{ box: [0, 0, 50, 50], with: { blur: true } }];
  const segments = [{ id: 'auto', slot: 'wide', use: 1 }, { id: 'own', slot: 'wide', use: 1, crop: [0, 0.5] }, { id: 'hid', slot: 'a', use: 1, cover }, { id: 'same', slot: 'a', use: 1 }];
  p.write({ segments });
  const hidden = (r) => r.last.notes.filter((n) => /가려졌으면/.test(n));
  const told = Object.fromEntries(segments.map(({ id }) => { const r = run(['edit', '--dir', p.dir, '--segment', id]); assert.equal(r.code, 0, r.err); return [id, hidden(r)]; }));
  assert.deepEqual(Object.values(told).map((x) => x.length), [1, 0, 1, 0], JSON.stringify(told));
  assert.match(told.auto[0], /^구간 auto: .*저절로 잘림.*왼쪽과 오른쪽.*21%/);
  assert.match(told.hid[0], /^구간 hid: 화면을 덮은 곳/);
  const film = merged(p.dir);
  assert.equal(film.code, 0, film.out);
  assert.deepEqual(hidden(film), [...told.auto, ...told.hid]);
  assert.match(film.last.credit, /AI 로 만들었다고 밝히고.*가려졌으면 고쳐 다시 만듦/);
});

ffmpegTest('edit: 없는 구간, 없는 판은 2. 더 새 판이 있으면 알림', (t) => {
  const p = project(t, { a: {} });
  assert.equal(run(['edit', '--dir', p.dir, '--segment', 'z']).code, 2);
  p.write({ segments: [{ id: 's', slot: 'a', use: 3 }] });
  assert.match(run(['edit', '--dir', p.dir, '--segment', 's']).last.reason, /올린 파일이 없음: a 3판/);
  fs.copyFileSync(path.join(p.dir, 'upload/a/1.mp4'), path.join(p.dir, 'upload/a/2.mp4'));
  assert.match(edited(p, {}).notes.join(), /1판을 쓰는데 2판이 와 있음/);
});

const NOISE = (amplitude, seed = 1) => `anoisesrc=color=pink:amplitude=${amplitude}:seed=${seed}:r=48000`;
const merged = (dir, ...more) => { const r = run(['merge', '--dir', dir, ...more]); assert.ok(r.last.file, r.err + r.out); return r; };
const infoText = (file) => spawnSync(FF, ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr;

ffmpegTest('merge: 크기, 초당 장 수, 소리, 색, 시작 시각이 다른 조각 다섯을 이음', async (t) => {
  // 아는 색을 정한 방식(matrix)으로 담음
  const flat = (hex, matrix, more) => ({ picture: `color=c=0x${hex}`, seconds: 1, filter: `format=gbrp,scale=out_color_matrix=${matrix}:flags=accurate_rnd+full_chroma_int`, ...more });
  const colors = ['c03020', '20a040', '3050c0', 'b0a030', '804080'];
  const p = project(t, {
    a: flat(colors[0], 'bt709'), b: flat(colors[1], 'bt601', { size: [640, 1136], tag: 'setparams=range=tv:colorspace=smpte170m:color_primaries=bt709:color_trc=bt709' }),
    c: flat(colors[2], 'bt709', { fps: 30, sound: null }), d: flat(colors[3], 'bt601', { tag: '' }), e: flat(colors[4], 'bt709', { delay: 0.25, fps: 25 }),
  }, { length: 5 });
  const r = merged(p.dir);
  assert.equal(r.code, 0, r.out);
  const frames = framesOf(r.last.file, { w: 8, h: 8, rgb: true });
  near(frames.length, 120, 1, '장 수');
  colors.forEach((hex, i) => {
    const f = frames[i * 24 + 12];
    [0, 2, 4].forEach((k, c) => near(avg([...f].filter((_, j) => j % 3 === c)), parseInt(hex.slice(k, k + 2), 16), 4, `${'abcde'[i]} 의 색`));
  });
  const text = infoText(r.last.file);
  assert.match(text, /Video: h264 \(High\).*yuv420p\(tv, bt709.*320x568.* 24 fps/);
  assert.match(text, /Audio: aac/);
  const head = fs.readFileSync(r.last.file).toString('latin1');
  assert.ok(head.indexOf('moov') < head.indexOf('mdat'), '색인이 앞에 있음');
  assert.match(r.out, /AI 로 만들었다고 밝히고/);
  assert.equal(path.basename(r.last.file), '시험-영상-1.mp4');
  const again = run(['inspect', '--file', r.last.file]);
  assert.equal(again.code, 0, JSON.stringify(again.last));
  await wiped(path.dirname(path.dirname(again.last.sheet.file)));
});

ffmpegTest('merge: 화면과 소리의 어긋남이 한 장 안. 겹침이 여럿이고 초당 장 수가 다르고 늦게 시작해도', (t) => {
  // 조각마다 1초에 화면이 밝아지고 소리가 남
  const mark = (more = {}) => ({ picture: 'color=c=black', filter: "drawbox=c=white:t=fill:enable='gte(t,1)'", sound: "aevalsrc='0.4*sin(2*PI*600*t)*gte(t,1)':s=48000", ...more });
  const p = project(t, { a: mark(), b: mark({ fps: 30 }), c: mark({ fps: 25 }) }, { length: 5.4 });
  p.write({ segments: [{ id: 'a', slot: 'a', use: 1, fade: 0.31 }, { id: 'b', slot: 'b', use: 1, fade: 0.29 }, { id: 'c', slot: 'c', use: 1, end: 2 }] });
  const r = merged(p.dir);
  const info = JSON.parse(fs.readFileSync(r.last.file.replace('.mp4', '.json')));
  assert.equal(info.frames, 48 * 3 - 14);
  const [frames, pcm] = [framesOf(r.last.file, { w: 16, h: 16 }).map(avg), pcmOf(r.last.file)];
  for (const s of info.segments) {
    const from = Math.round((s.from + 0.6) * 24);
    const seen = (from + frames.slice(from).findIndex((v) => v > 128)) / 24;
    const heard = s.from + 0.6 + firstLoud(between(pcm, s.from + 0.6, s.from + 2), 0.03);
    near(seen, s.from + 1, 1.01 / 24, `${s.id} 화면`);
    near(heard, seen, 1.01 / 24, `${s.id} 소리`);
  }
});

// 소리가 화면보다 이만큼 길거나 짧아도 됨: 한 장과 AAC 한 묶음 가운데 큰 값에 0.005초를 더한 것
const loose = (fps) => Math.max(1 / fps, 1024 / 48000) + 0.005;

for (const fps of [24, 30, 23.976, 60]) {
  ffmpegTest(`merge: 끝 장과 초가 계획과 같음(${fps})`, (t) => {
    const count = Math.round(1.5 * fps);
    const step = 200 / count; // 장마다 밝기가 이만큼 다름. 빠지거나 끼어든 장을 밝기로 앎
    const p = project(t, { a: { picture: 'color=c=black', filter: `geq=lum='16+N*${step}':cb=128:cr=128`, size: [128, 128], fps: rate(fps).text, seconds: count / rate(fps).value, sound: 'sine=f=300:r=48000' } }, { fps, size: [128, 128], length: 3 });
    const small = { w: 16, h: 16 };
    const own = framesOf(path.join(p.dir, 'upload/a/1.mp4'), small).map(avg);
    assert.equal(own.length, count);
    const s = (id, more) => ({ id, slot: 'a', use: 1, ...more });
    const over = Math.round(0.25 * rate(fps).value);
    for (const [name, segments, want] of [['하나만', [s('x')], own], ['컷만', [s('x'), s('y'), s('z')], [...own, ...own, ...own]], ['겹침', [s('x', { fade: 0.25 }), s('y')], [...own.slice(0, -over), ...Array(over).fill(null), ...own.slice(over)]],
      ['겹침 둘', [s('x', { fade: 0.25 }), s('y', { fade: 0.25 }), s('z')], [...own.slice(0, -over), ...Array(over).fill(null), ...own.slice(over, -over), ...Array(over).fill(null), ...own.slice(over)]]]) {
      p.write({ segments });
      const r = merged(p.dir);
      assert.deepEqual([r.code, r.last.hits], [0, []], `${name}: ${r.out}`);
      const seen = framesOf(r.last.file, small).map(avg);
      near(seen.length, want.length, 1, `${name} 의 장 수`);
      want.forEach((v, i) => { if (v !== null && i < seen.length) near(seen[i], v, step + 2, `${name} 의 ${i}번째 장`); });
      near(seen.at(-1), own.at(-1), step + 2, `${name} 의 끝 장`);
      const seconds = want.length / rate(fps).value;
      near(r.last.values.seconds, seconds, 1.01 / fps, `${name} 의 화면`);
      near(pcmOf(r.last.file).length / 48000, seconds, loose(fps), `${name} 의 소리`);
    }
  });
}

/** 완성본을 다시 묶음. 옆의 계획도 함께 옮김. */
function remade(film, name, args) {
  const file = path.join(path.dirname(film), name);
  ffmpeg(['-i', film, ...args, file]);
  fs.copyFileSync(film.replace(/\.mp4$/, '.json'), file.replace(/\.mp4$/, '.json'));
  return run(['inspect', '--file', file]).last;
}

ffmpegTest('완성본 검사: 60fps 의 100장과 301장은 걸림 0건', (t) => {
  const p = project(t, { a: { picture: 'testsrc2', size: [128, 128], fps: 60, seconds: 5.1, sound: 'sine=f=300:r=48000' } }, { fps: 60, size: [128, 128], length: 5 });
  const gaps = [];
  for (const frames of [100, 301]) {
    p.write({ segments: [{ id: 'a', slot: 'a', use: 1, end: frames / 60 }] });
    const { code, last } = merged(p.dir);
    assert.deepEqual([code, last.hits], [0, []], `${frames}장`);
    // 소리를 AAC 한 묶음(1024)의 배수로 늘려 둠. ffmpeg 9.1 전의 판은 스스로 이렇게 적고, 9.1 은 화면과 같은 길이로 적음
    const pack = remade(last.file, `pack-${frames}.mp4`, ['-map', '0:v', '-map', '0:a', '-c:v', 'copy', '-af', `atrim=end=${frames / 60},apad=whole_len=${Math.ceil((frames * 800) / 1024) * 1024}`, '-c:a', 'aac', '-b:a', '256k']);
    assert.deepEqual(pack.hits, [], `${frames}장, 묶음의 배수`);
    gaps.push(pack.values.soundSeconds - pack.values.seconds);
    for (const [name, audio] of [['short', `atrim=end=${frames / 60 - 0.1}`], ['long', `atrim=end=${frames / 60},apad=pad_dur=0.1`]]) {
      const r = remade(last.file, `${name}-${frames}.mp4`, ['-map', '0:v', '-map', '0:a', '-c:v', 'copy', '-af', audio, '-c:a', 'aac', '-b:a', '256k']);
      assert.equal(r.hits.length, 1, `${name} ${r.hits}`);
      assert.match(r.hits[0], name === 'short' ? /소리가 화면보다 0\.\d+초 짧음/ : /소리가 화면보다 0\.\d+초 김/);
    }
  }
  assert.ok(Math.max(...gaps) > 1 / 60, `소리가 한 장보다 길게 끝나는 자료여야 함: ${gaps}`);
});

ffmpegTest('완성본 검사: 초당 장 수가 다르면 걸림', (t) => {
  const p = project(t, { a: { picture: 'testsrc2', size: [128, 128], fps: '24000/1001', sound: 'sine=f=300:r=48000' } }, { fps: 23.976, size: [128, 128], length: 2 });
  const film = merged(p.dir);
  assert.deepEqual([film.code, film.last.hits], [0, []], '23.976 과 ffmpeg 가 적는 23.98 은 같은 것');
  const r = remade(film.last.file, 'other.mp4', ['-r', '25', '-c:v', 'libx264', '-crf', '10', '-c:a', 'copy']);
  assert.ok(r.hits.some((h) => /초당 장 수가 다름: 25, 계획 23\.976/.test(h)), r.hits.join());
});

ffmpegTest('merge: 합치는 동안 생긴 같은 이름을 덮지 않음', async (t) => {
  const p = project(t, { a: { size: [128, 128] } }, { size: [128, 128], length: 2 });
  const out = path.join(p.dir, 'out');
  const work = () => { try { return fs.readdirSync(out).some((f) => f.startsWith('.work-')); } catch { return false; } };
  /** 합치는 동안 late 를 만들어 두고 끝까지 기다림. */
  const during = async (late, ...more) => {
    const child = spawn(process.execPath, [path.join(HERE, 'vbg.mjs'), 'merge', '--dir', p.dir, ...more], { env: { ...process.env, ...tempEnv(temp(t)) }, stdio: ['ignore', 'pipe', 'ignore'] });
    let text = '';
    child.stdout.on('data', (d) => { text += d; });
    const end = new Promise((r) => child.on('close', r));
    while (!work() && child.exitCode === null) await new Promise((r) => setTimeout(r, 10));
    fs.writeFileSync(late, '내 것', { flag: 'wx' });
    assert.equal(await end, 0, text);
    assert.equal(fs.readFileSync(late, 'utf8'), '내 것');
    return JSON.parse(text.trim().split('\n').at(-1));
  };
  const one = await during(path.join(out, '시험-영상-1.mp4'));
  assert.equal(one.file, path.join(out, '시험-영상-2.mp4'));
  assert.ok(one.notes.some((n) => n.includes('시험-영상-1.mp4') && n.includes(one.file)), one.notes.join());
  assert.equal(fs.existsSync(path.join(out, '시험-영상-1.json')), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, '시험-영상-2.json'), 'utf8')).tool, 'video-build-guide');
  // --out 의 자리에 옆의 JSON 만 생겨도 덮지 않고 out/ 의 다음 번호로 감
  fs.unlinkSync(path.join(out, 'parts', fs.readdirSync(path.join(out, 'parts'))[0]));
  const two = await during(path.join(p.dir, '밖.json'), '--out', path.join(p.dir, '밖.mp4'));
  assert.deepEqual([two.file, fs.existsSync(path.join(p.dir, '밖.mp4'))], [path.join(out, '시험-영상-3.mp4'), false]);
  assert.deepEqual(fs.readdirSync(out).filter((f) => f.startsWith('.')), []);
});

const notesOf = (r, re) => r.last.notes.filter((n) => re.test(n));
ffmpegTest('merge: 검은 장과 무음인 말 조각을 알림', (t) => {
  const size = [128, 128];
  const p = project(t, { a: { size, filter: "drawbox=c=black:t=fill:enable='between(n,20,25)'" }, b: { size, sound: 'anullsrc=r=48000:cl=stereo' } }, { size, length: 4 });
  p.kit.clips[1].say = '말';
  fs.writeFileSync(path.join(p.dir, 'kit.json'), JSON.stringify(p.kit));
  const r = merged(p.dir);
  assert.deepEqual([r.code, notesOf(r, /검은 화면/).length, notesOf(r, /말소리가 있어야/).length], [0, 1, 1], r.last.notes.join());
  assert.match(notesOf(r, /검은 화면/)[0], /구간 a.*0\.83초~1\.08초/);
  assert.match(notesOf(r, /말소리가 있어야/)[0], /^b 1판/);
  p.write({ segments: [{ id: 'a', slot: 'a', use: 1, end: 20 / 24 }, { id: 'a2', slot: 'a', use: 1, start: 26 / 24 }, { id: 'b', slot: 'b', use: 1, sound: 'mute' }] });
  const cut = merged(p.dir);
  assert.deepEqual([cut.code, notesOf(cut, /검은 화면|말소리가 있어야/)], [0, []]);
});

ffmpegTest('merge: 덜 받았거나 깨진 원본을 한 번씩 알림', (t) => {
  const p = project(t, { a: null, b: null, c: { size: TINY } }, { size: TINY, length: 9, voices: [{ id: 'v', prompt: '-', say: '-' }], music: { prompt: '-', seconds: 9 } });
  const from = make(path.join(p.dir, 'made', 'a.mp4'), { size: TINY, seconds: 4 });
  const whole = remux(from, 'whole.mp4', ['IN', '-c', 'copy', '-movflags', '+faststart']);
  const sound = remux(from, 'sound.mp3', ['IN', '-vn', '-c:a', 'libmp3lame', '-b:a', '128k']);
  for (const [name, data] of [['a/1.mp4', firstPart(whole)], ['b/1.mp4', garbled(whole)], ['v/1.mp3', garbled(sound)], ['music/1.mp3', garbled(sound)]]) {
    fs.mkdirSync(path.dirname(path.join(p.dir, 'upload', name)), { recursive: true });
    fs.writeFileSync(path.join(p.dir, 'upload', name), data);
  }
  const seg = (id, slot, more) => ({ id, slot, use: 1, ...more });
  p.write({ segments: [seg('a', 'a', { end: 1 }), seg('a2', 'a', { start: 1 }), seg('b', 'b'), seg('c', 'c')], narration: [{ slot: 'v', use: 1, segment: 'a' }], music: { slot: 'music', use: 1 } });
  const r = merged(p.dir);
  const names = (re) => notesOf(r, re).map((n) => n.split(':')[0]);
  assert.deepEqual([r.code, names(/끝까지 받지 못한 파일/)], [0, ['a 1판']], r.last.notes.join('\n'));
  assert.deepEqual(names(/푸는 동안 오류/).filter((n) => n !== 'a 1판').sort(), ['b 1판', '음악 1판', '해설 v 1판'].sort(), r.last.notes.join('\n')); // 덜 받은 것은 판에 따라 오류로도 나옴
});

ffmpegTest('merge: 소리 없는 조각만이면 0 과 알림', (t) => {
  const p = project(t, { a: { size: [128, 128], sound: null } }, { size: [128, 128], length: 2 });
  const r = merged(p.dir);
  assert.deepEqual([r.code, r.last.hits, r.last.notes.length], [0, [], 1], r.out);
  assert.match(r.last.notes[0], /소리가 없는 완성본/);
});

ffmpegTest('merge: 겹친 해설을 알림', (t) => {
  const p = project(t, { a: { size: [128, 128] }, b: { size: [128, 128] } }, { size: [128, 128], length: 4, voices: ['v', 'w'].map((id) => ({ id, prompt: '-', say: '-' })) });
  p.kit.clips[1].say = '말';
  fs.writeFileSync(path.join(p.dir, 'kit.json'), JSON.stringify(p.kit));
  for (const id of ['v', 'w']) tone(path.join(p.dir, `upload/${id}/1.wav`), 'sine=f=500:r=48000', 0.8);
  const segments = ['a', 'b'].map((id) => ({ id, slot: id, use: 1 }));
  const told = (segment, at) => { p.write({ segments, narration: [{ slot: 'w', use: 1, segment, at }, { slot: 'v', use: 1, segment: 'a', at: 0.1 }] }); const r = merged(p.dir); assert.equal(r.code, 0, r.out); return notesOf(r, /해설/); };
  const over = told('a', 0.5);
  assert.equal(over.length, 1, over.join());
  assert.match(over[0], /해설 w .*해설\(v\).*겹침/);
  assert.deepEqual(told('a', 0.9), [], '이어 놓음');
  const talk = told('b', 0.2);
  assert.equal(talk.length, 1, talk.join());
  assert.match(talk[0], /해설 w .*말하는 구간\(b\)/);
});

ffmpegTest('merge: 말소리 크기를 맞추고, 조용한 부분은 키우지 않고, 전체를 목표에 맞춤', (t) => {
  // 앞 1.2초는 조용하고(-20dB) 뒤는 말하는 조각 둘. 두 조각의 크기는 12dB 다름
  const talk = (amp) => ({ seconds: 4, sound: `aevalsrc='${amp}*(0.1+0.9*gte(t,1.2))*(random(0)-0.5)':s=48000` });
  const p = project(t, { a: talk(0.5), b: talk(0.125), c: { seconds: 2, sound: NOISE(0.004) } }, { length: 10 });
  p.kit.clips[0].say = '가'; p.kit.clips[1].say = '나';
  fs.writeFileSync(path.join(p.dir, 'kit.json'), JSON.stringify(p.kit));
  p.write({ segments: [{ id: 'a', slot: 'a', use: 1 }, { id: 'b1', slot: 'b', use: 1, end: 1.2 }, { id: 'b2', slot: 'b', use: 1, start: 1.2 }, { id: 'c', slot: 'c', use: 1 }] });
  const r = merged(p.dir);
  assert.equal(r.code, 0, r.out);
  const pcm = pcmOf(r.last.file);
  const [quietA, loudA, quietB, loudB, room] = [[0.1, 1.1], [1.4, 3.9], [4.1, 5.1], [5.4, 7.9], [8.1, 9.9]].map(([x, y]) => db(between(pcm, x, y)));
  near(loudA, loudB, 1, '두 말소리'); near(loudA - quietA, 20, 1, '조각 안의 차이'); near(loudB - quietB, 20, 1, '나눈 구간의 차이');
  const src = pcmOf(path.join(p.dir, 'upload/c/1.mp4'));
  const lift = loudA - db(between(pcmOf(path.join(p.dir, 'upload/a/1.mp4')), 1.4, 3.9));
  assert.ok(room - db(src) < lift + 12, '말 없는 조각은 말소리만큼 키우지 않음');
  near(r.last.values.lufs, -16, 1); assert.ok(r.last.values.peak <= -1, `${r.last.values.peak}`);
});

ffmpegTest('merge: 해설은 구간을 따라가고, 음악은 되풀이하고, 말할 때 6dB 넘게 낮아졌다가 1.5초 안에 돌아옴', (t) => {
  const quiet = { picture: 'testsrc2', sound: null, seconds: 3 };
  const p = project(t, { a: quiet, b: quiet }, { length: 6, voices: [{ id: 'v', prompt: '-', say: '-' }], music: { prompt: '-', seconds: 4 } });
  tone(path.join(p.dir, 'upload/v/1.wav'), "aevalsrc='0.3*sin(2*PI*1500*t)':s=48000", 1);
  tone(path.join(p.dir, 'upload/music/1.wav'), 'sine=f=200:r=48000', 2.5);
  const edits = { segments: [{ id: 'a', slot: 'a', use: 1 }, { id: 'b', slot: 'b', use: 1 }], narration: [{ slot: 'v', use: 1, segment: 'b', at: 0.5 }], music: { slot: 'music', use: 1 } };
  const starts = (file) => firstLoud(pcmOf(file, 'highpass=f=1000,highpass=f=1000'), 0.03);
  p.write(edits);
  const one = merged(p.dir);
  assert.equal(one.code, 0, one.out);
  near(starts(one.last.file), 3.5, 1 / 24, '해설');
  const low = pcmOf(one.last.file, 'lowpass=f=400,lowpass=f=400'); // 음악을 겹쳐 잇는 1.6~2.3초와 3.5~4.1초는 빼고 잼
  const [before, during] = [[2.4, 3.2], [4.15, 4.4]].map(([x, y]) => db(between(low, x, y)));
  assert.ok(before - during >= 6, `${before} 에서 ${during}`);
  p.write({ ...edits, segments: [...edits.segments].reverse() });
  near(starts(merged(p.dir).last.file), 0.5, 1 / 24, '구간을 앞으로 옮긴 뒤의 해설');
  const back = pcmOf(merged(p.dir).last.file, 'lowpass=f=400,lowpass=f=400');
  near(db(between(back, 2.4, 3)), db(between(back, 4.2, 4.6)), 0.5, '1.5초 안에 돌아와 있음');
  assert.ok(db(between(back, 0.8, 1.4)) < db(between(back, 2.4, 3)) - 6);
  p.write({ ...edits, segments: [{ ...edits.segments[0], end: 1 }, { ...edits.segments[0], id: 'a2', start: 1 }, edits.segments[1]] });
  near(starts(merged(p.dir).last.file), 3.5, 1 / 24, '앞 구간을 둘로 나눈 뒤의 해설');
});

ffmpegTest('merge: hold, fade, 컷, mute 가 든 정상 완성본은 걸림 0. 심은 번쩍임은 완성본에서도 걸림', (t) => {
  const p = project(t, { a: {}, b: { picture: 'color=c=0x406080', filter: 'noise=alls=8:allf=t', sound: null }, c: { filter: "hue=h=180:enable='gte(n,24)',negate=enable='gte(n,24)'" }, bad: { filter: "drawbox=c=white:t=fill:enable='eq(n,20)'" } }, { length: 6.5 });
  const segments = [{ id: 'a', slot: 'a', use: 1, hold: 1, fade: 0.5 }, { id: 'b', slot: 'b', use: 1 }, { id: 'c', slot: 'c', use: 1, sound: 'mute' }];
  p.write({ segments });
  const good = merged(p.dir);
  assert.deepEqual([good.code, good.last.hits], [0, []], good.out);
  assert.match(good.last.notes.join(), /받았지만 edits\.json 에 없음: bad/);
  p.write({ segments: [...segments, { id: 'bad', slot: 'bad', use: 1 }] });
  const r = merged(p.dir);
  assert.equal(r.code, 1);
  assert.match(r.last.hits.join(), /한 장만 튀는 화면/);
  assert.deepEqual([good, r].map((x) => /\[보낼 글\]\n/.test(x.out)), [true, false], '걸림이 있으면 보낼 글을 내지 않음');
  assert.match(r.last.next, /merge 를 다시 돌림/);
  const told = run(['inspect', '--dir', p.dir, '--slot', 'bad']).last.items[0].hits[0];
  assert.ok(told.includes(JSON.stringify(patchOf(20, 24))), told);
  p.write({ segments: [...segments, { id: 'bad', slot: 'bad', use: 1, cover: [patchOf(20, 24)] }] });
  assert.deepEqual(merged(p.dir).last.hits, [], '안내대로 덮으면 걸림이 없어짐');
  assert.match(r.last.notes.join(), /8\.50초가 계획한 length 6\.5초와 다름/);
  assert.ok(fs.readdirSync(path.join(p.dir, 'out')).every((f) => !f.startsWith('.work-') && !f.endsWith('.part')), '흔적이 없음');
});

/** 구간을 이은 완성본에서 이웃 표본의 가장 큰 차이와 초. 처음과 끝의 줄이기는 뺌. */
function steps(p, segments) {
  p.write({ segments: segments.map((s, i) => ({ id: `s${i}`, slot: 'a', use: 1, ...s })) });
  const r = merged(p.dir);
  const pcm = pcmOf(r.last.file).subarray(4800, -4800);
  let most = 0;
  for (let i = 1; i < pcm.length; i += 1) most = Math.max(most, Math.abs(pcm[i] - pcm[i - 1]));
  return { most, seconds: r.last.values.seconds };
}
// 낮은 음이라 이웃한 표본의 차이가 작음. 이음매에서 끊기면 크게 튐
const LOW = 'aevalsrc=0.4*sin(2*PI*217*t):s=48000';
const SAME = ['그대로', () => ({}), 0];
const MORE = [SAME, ['1.25배', () => ({ speed: 1.25 }), null], ['gain 만 다름', (i) => ({ gain: i % 2 ? -9 : 0 }), 0]];
// [완성본의 초당 장 수, 원본의 것, 나누는 자리(첫 값은 시작), 경우]. 나누는 자리는 소리의 값이 0 이 아닌 때라, 줄이지 않으면 튐.
// 29.97 은 한 장의 표본 수가 정수가 아니라, 자리마다 반올림하면 이음매에서 표본 하나가 비거나 모자람
const SPLITS = [
  [24, 24, [0, 1.12], [...MORE, ['멈춤', (i) => ({ hold: i ? 0 : 0.25 }), 0.25]]],
  [29.97, 29.97, [0.134, 0.868, 1.31], [...MORE, ['0.5배, 0.75배, 그대로', (i) => ({ speed: [0.5, 0.75, 1][i] }), 26 / 29.97]]],
  [24, 30, [0, 1.02], [SAME]],
];
for (const [fps, own, marks, cases] of SPLITS) {
  ffmpegTest(`나눈 자리에서 소리가 튀지 않음: 원본 ${own}, 완성본 ${fps}`, (t) => {
    const p = project(t, { a: { size: TINY, fps: rate(own).text, sound: LOW } }, { size: TINY, fps, length: 2 });
    const split = (each) => marks.map((start, i) => ({ start, ...(marks[i + 1] && { end: marks[i + 1] }), ...each(i) }));
    const whole = steps(p, [{ start: marks[0] }]);
    for (const [name, each, longer] of cases) {
      const one = longer === null ? steps(p, [{ start: marks[0], ...each(0) }]) : whole;
      const { most, seconds } = steps(p, split(each));
      assert.ok(most <= one.most * 2, `${name}: ${most.toFixed(4)}, 나누지 않으면 ${one.most.toFixed(4)}`);
      near(seconds, one.seconds + (longer ?? 0), longer === null ? (1.01 * marks.length) / fps : 1e-3, `${name} 의 길이`);
    }
  });
}

ffmpegTest('느리게 한 구간은 원본의 끝에서도 소리가 튀지 않음', (t) => {
  // 원본의 소리가 값이 0 이 아닌 때에 끝남. 멈춘 동안은 소리가 없음
  const p = project(t, { a: { size: TINY, sound: LOW.replace('217', '217.4') } }, { size: TINY, length: 2 });
  const [plain, slow] = [[1, 1], [0.5, 0.9]].map((speeds) => steps(p, speeds.map((speed) => ({ start: 1, speed, hold: 0.25 }))).most);
  assert.ok(slow <= plain * 2, `${slow.toFixed(4)}, 그대로면 ${plain.toFixed(4)}`);
});

ffmpegTest('merge: 음악 칸에 검은 화면 영상을 올려도 소리만 씀', (t) => {
  const p = project(t, { a: { sound: null } }, { length: 2, music: { prompt: '-', seconds: 3 } });
  make(path.join(p.dir, 'upload/music/1.mp4'), { picture: 'color=c=black', seconds: 3, sound: 'sine=f=300:r=48000' });
  assert.deepEqual(run(['inspect', '--dir', p.dir, '--slot', 'music']).last.items[0].hits, []);
  p.write({ segments: [{ id: 'a', slot: 'a', use: 1 }], music: { slot: 'music', use: 1 } });
  const r = merged(p.dir);
  assert.deepEqual([r.code, r.last.hits], [0, []], r.out);
  const pcm = pcmOf(r.last.file);
  assert.ok(db(pcmOf(r.last.file, 'bandpass=f=300:w=50')) - db(pcm) > -3, '들리는 것은 음악뿐');
});

ffmpegTest('merge: 해설이나 음악 칸의 파일에 소리가 없으면 2 와 파일 이름', (t) => {
  const p = project(t, { a: {} }, { length: 2, voices: [{ id: 'v', prompt: '-', say: '-' }], music: { prompt: '-', seconds: 2 } });
  for (const slot of ['v', 'music']) make(path.join(p.dir, `upload/${slot}/1.mp4`), { sound: null });
  const segments = [{ id: 'a', slot: 'a', use: 1 }];
  for (const [slot, more] of [['v', { narration: [{ slot: 'v', use: 1, segment: 'a' }] }], ['music', { music: { slot: 'music', use: 1 } }]]) {
    p.write({ segments, ...more });
    const r = run(['merge', '--dir', p.dir]);
    assert.deepEqual([r.code, r.last.reason], [2, `${slot} 에 올린 파일에 소리가 없음: 1.mp4`]);
  }
});

ffmpegTest('merge: 모두 mute 여도 되고, 빠진 판과 빈 목록과 받지 않는 자리는 2', (t) => {
  const p = project(t, { a: {} }, { length: 2 });
  p.write({ segments: [{ id: 'a', slot: 'a', use: 1, sound: 'mute' }] });
  const quiet = merged(p.dir);
  assert.equal(quiet.code, 0);
  assert.match(quiet.out, /\n완성본의 소리: 없음\. 받은 조각에 있던 소리를 끈 구간: a\(-[\d.]+ LUFS, 가장 큰 순간 -[\d.]+ dBTP\)\. 살리려면/);
  assert.equal(run(['merge', '--dir', p.dir, '--out', path.join(p.dir, 'upload/final/9.mp4')]).code, 2);
  const kept = fs.readFileSync(path.join(p.dir, 'edits.json'), 'utf8');
  assert.match(run(['merge', '--dir', p.dir, '--out', path.join(p.dir, 'edits.mp4')]).last.reason, /이미 있는 파일은 덮지 않음: .*edits\.json/);
  assert.deepEqual([fs.readFileSync(path.join(p.dir, 'edits.json'), 'utf8'), fs.existsSync(path.join(p.dir, 'edits.mp4'))], [kept, false]);
  p.write({ segments: [{ id: 'a', slot: 'a', use: 2 }] });
  assert.equal(run(['merge', '--dir', p.dir]).code, 2);
  p.write({ segments: [] });
  assert.match(run(['merge', '--dir', p.dir]).last.reason, /비어 있음/);
});

ffmpegTest('긴 영상: 돌려주는 글의 앞이 잘려도 첫 장의 글은 받음', async () => {
  let head = '';
  const text = await ff(['-f', 'lavfi', '-i', 'color=s=16x16:r=1000:d=40', '-vf', 'setpts=PTS+0.5/TB,showinfo', '-f', 'null', '-'], { seconds: 600, onText: (d) => { if (head.length < 1e5) head += d; } }); // 바쁜 PC 에서는 기본 상한 120초를 넘음
  assert.equal(text.length, 8e6);
  assert.deepEqual([/ n: +0 /.test(text), /pts_time:\s*([\d.]+)/.exec(head)?.[1]], [false, '0.5']);
});

ffmpegTest('중단: 신호를 받으면 5 와 JSON. 반쪽 파일과 잠금이 남지 않음', async (t) => {
  const p = project(t, { a: { seconds: 20, size: [1080, 1916] } }, { size: [1080, 1920], length: 20 });
  p.write({ segments: [{ id: 'a', slot: 'a', use: 1 }] });
  const env = { ...process.env, ...tempEnv(temp(t)) };
  const child = spawn(process.execPath, [path.join(HERE, 'vbg.mjs'), 'edit', '--dir', p.dir, '--segment', 'a'], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => child.kill('SIGKILL'));
  const end = new Promise((r) => child.on('close', r));
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const work = () => { try { return fs.readdirSync(path.join(p.dir, 'out')).find((f) => f.startsWith('.work-')); } catch { return null; } };
  await until(() => work() || child.exitCode !== null, '작업 폴더');
  await new Promise((r) => setTimeout(r, 300));
  child.kill('SIGINT');
  const code = await end;
  assert.deepEqual(fs.readdirSync(path.join(p.dir, 'out/parts')), []);
  if (process.platform === 'win32') { // 신호가 없어 바로 끝남. 다음 명령이 남은 잠금을 치우고 이어 감
    p.write({ segments: [{ id: 'a', slot: 'a', use: 1, end: 0.2 }] });
    assert.equal(run(['edit', '--dir', p.dir, '--segment', 'a'], env).code, 0);
  } else {
    assert.equal(code, 5);
    assert.match(JSON.parse(out.trim().split('\n').at(-1)).reason, /도중에 멈춤/);
    assert.ok(!work());
  }
  assert.deepEqual(fs.readdirSync(env.TMPDIR), []);
});

/** 잠금을 쥐고 끝나지 않는 ffmpeg 를 돌리는 다른 프로세스. pid 는 ffmpeg 의 번호. */
async function busy(t, env) {
  const file = path.join(temp(t), 'busy.mjs');
  fs.writeFileSync(file, `import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const spawn = cp.spawn;
cp.spawn = (...a) => { const c = spawn(...a); setImmediate(() => console.log(c.pid)); return c; };
syncBuiltinESMExports();
const { alone, ff } = await import(${JSON.stringify(pathToFileURL(path.join(HERE, 'ffmpeg.mjs')).href)});
await alone(() => ff(['-re', '-f', 'lavfi', '-i', 'color=s=16x16:r=5', '-f', 'null', '-'], { seconds: 600 }));
`);
  const node = spawn(process.execPath, [file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  const end = new Promise((r) => node.on('close', r));
  let text = '';
  node.stdout.on('data', (d) => { text += d; });
  t.after(() => node.kill('SIGKILL'));
  const pid = Number(await until(() => /^\d+\n/.exec(text)?.[0], 'ffmpeg 의 번호'));
  t.after(() => { if (running(pid)) process.kill(pid, 'SIGKILL'); });
  return { node, end, pid };
}

ffmpegTest('강제로 끝낸 뒤 다음 명령이 앞 ffmpeg 를 끝냄. 오래 남은 것도 치움', async (t) => {
  const { dir } = project(t, { a: { size: [128, 128] } }, { size: [128, 128] });
  const env = tempEnv(temp(t));
  const { node, end, pid } = await busy(t, env);
  const lock = fs.readdirSync(env.TMPDIR).find((f) => f.endsWith('.lock'));
  const noted = JSON.parse(fs.readFileSync(path.join(env.TMPDIR, lock), 'utf8'));
  node.kill('SIGKILL');
  await end;
  if (process.platform === 'win32') { // Node 가 함께 끝냄. 잠금에 적지 않음
    assert.equal(noted.child, undefined);
    await until(() => !running(pid), 'ffmpeg 가 함께 끝남', 5);
  } else {
    assert.ok(running(pid), 'node 만 끝나고 ffmpeg 는 남음');
    assert.deepEqual([noted.child?.pid, path.basename(noted.child?.bin ?? '').startsWith('ffmpeg')], [pid, true]);
  }
  const old = [path.join(dir, 'out/.work-aB3dEf'), path.join(env.TMPDIR, 'vbg-inspect-aB3dEf')];
  for (const f of old) { fs.mkdirSync(f, { recursive: true }); fs.utimesSync(f, 1, 1); }
  const r = run(['inspect', '--dir', dir], env);
  assert.equal(r.code, 0, r.err);
  await until(() => !running(pid), '앞 ffmpeg 가 끝남', 5);
  assert.deepEqual([fs.readdirSync(env.TMPDIR), old.filter((f) => fs.existsSync(f))], [[], []]);
});

ffmpegTest('가짜 잠금: 적힌 번호의 다른 프로세스를 끝내지 않음', async (t) => {
  const file = path.join(temp(t), 'lock');
  const noted = (pid) => ({ pid, started: startedAt(pid), bin: programOf(pid) });
  const put = (child) => fs.writeFileSync(file, JSON.stringify({ pid: 2 ** 30, started: 'x', child }));
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const real = spawn(FF, ['-v', 'quiet', '-nostdin', '-re', '-f', 'lavfi', '-i', 'color=s=16x16:r=5', '-f', 'null', '-'], { stdio: 'ignore' });
  t.after(() => { other.kill('SIGKILL'); real.kill('SIGKILL'); });
  const take = (more = {}) => alone(async () => '됨', { file, wait: 0, ...more });
  const [node, film] = [noted(other.pid), noted(real.pid)];
  const FAKES = [node, { ...film, started: '다른 때' }, { ...film, bin: '/다른/ffmpeg' }, { ...film, started: undefined }, { pid: film.pid }, { pid: -film.pid }, { pid: 0 }, '글', null];
  for (const child of FAKES) { put(child); assert.equal(await take(), '됨'); }
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual([running(other.pid), running(real.pid)], [true, true]);
  if (process.platform === 'win32') return; // 여기서는 적지도 끝내지도 않으므로 주인을 묻지 않음
  put(film);
  await assert.rejects(take({ own: () => false }), (e) => e.code === 4 && e.message.includes(file), '주인이 다르면 맞는 ffmpeg 라도 그대로');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual([running(real.pid), JSON.parse(fs.readFileSync(file, 'utf8')).child], [true, film]);
  assert.equal(await take(), '됨');
  await until(() => !running(real.pid), '넷이 모두 맞으면 끝냄', 5);
});

test('ffmpeg 가 없으면 재기, 편집, 합치기는 3 과 안내', (t) => {
  const p = project(t, { a: null });
  fs.mkdirSync(path.join(p.dir, 'upload/a'), { recursive: true });
  fs.writeFileSync(path.join(p.dir, 'upload/a/1.mp4'), 'x');
  for (const a of [['inspect'], ['edit', '--segment', 'a'], ['merge']]) {
    const r = run([a[0], '--dir', p.dir, ...a.slice(1)], { FFMPEG_PATH: '/없음/ffmpeg' });
    assert.equal(r.code, 3, a[0]);
    assert.match(r.last.next, { win32: /winget install.*merge\.md/, darwin: /(evermeet\.cx|brew install).*merge\.md/ }[process.platform] ?? /apt-get install.*dnf install.*merge\.md/);
  }
});
