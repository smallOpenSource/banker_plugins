/*
 * 작업 페이지와 서버의 시험. ffmpeg 와 브라우저 없이 돎.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { HERE, fileFault } from './common.mjs';
import { preload, run as vbg, temp } from './lab.test.mjs';
import { pageSlots, viewOf } from './page.mjs';
import { app, hostOf, hostNotice } from './serve.mjs';

dns.setDefaultResultOrder('ipv4first'); // 서버는 127.0.0.1 만 듣는데 Node 18 의 fetch 는 localhost 를 ::1 로만 열어 봄. 브라우저는 둘 다 열어 봄

const VBG = path.join(HERE, 'vbg.mjs');
/** 명령을 돌려 마지막 줄의 JSON 을 줌. ffmpeg 는 못 찾게 함. */
const run = (...args) => { const r = vbg(args, { FFMPEG_PATH: '/없음/ffmpeg' }); return { ...r.last, code: r.code }; };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([0, 0, 4, 56, 0, 0, 7, 128, 8, 2, 0, 0, 0]), Buffer.alloc(64)]);
const WAV = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEfmt '), Buffer.alloc(400, 7)]);

function made(t) {
  const dir = path.join(temp(t), '새 영상');
  assert.equal(run('init', '--dir', dir).code, 0);
  const r = run('page', '--dir', dir);
  assert.equal(r.code, 0);
  assert.match(r.next, /띄우지 않았어도 \[보낼 글\] 과 \[보낼 글 끝\] 사이를 글자 그대로 마지막 답으로 보냄/);
  return dir;
}
const editKit = (dir, fn) => { const f = path.join(dir, 'kit.json'); const kit = JSON.parse(fs.readFileSync(f, 'utf8')); fn(kit); fs.writeFileSync(f, JSON.stringify(kit)); };

/** 떠 있는 서버에 묻고 올리는 것. */
function client(port) {
  const ask = (method, url, { headers = {}, body } = {}) => new Promise((ok, no) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => { const data = Buffer.concat(parts); ok({ status: res.statusCode, headers: res.headers, data, json: () => JSON.parse(data) }); });
    });
    r.on('error', no);
    r.end(body);
  });
  const put = (slot, body, headers = {}) => ask('POST', `/api/upload/${slot}`, { body, headers: { origin: `http://127.0.0.1:${port}`, ...headers } });
  return { ask, put, port };
}
async function live(t, dir) {
  const server = app(dir);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => { server.close(); server.closeAllConnections?.(); });
  return client(server.address().port);
}

// 2026-12-28 세션: "옮겨 적을 줄" 하나로 냈더니 기준일의 말을 빼고 답함
test('page: 보낼 글은 JSON 바로 앞에 나오고 할 일의 끝이 첫 줄, 끝 줄, 줄 수를 짚음. 페이지를 만들지 못하면 나오지 않음', (t) => {
  const dir = made(t);
  const good = vbg(['page', '--dir', dir]);
  const sent = /\n\[보낼 글\]\n([^]*?)\n\[보낼 글 끝\]\n[^\n]*\n$/.exec(good.out)[1].split('\n');
  assert.equal(good.code, 0);
  assert.ok(sent.includes(`작업 페이지: ${path.join(dir, 'index.html')}`), sent.join('\n'));
  assert.ok(sent.some((l) => / 값은 확인한 날을 알 수 없음\.$/.test(l)), sent.join('\n'));
  assert.deepEqual(Object.keys(good.last), ['code', 'reason', 'file', 'errors', 'notes', 'next']);
  assert.ok(good.last.next.endsWith(`첫 줄은 '${sent[0]}', 끝 줄은 '${sent.at(-1)}' 이고 그 사이까지 모두 ${sent.length}줄임. 새로 쓴 요약은 마지막 답이 아님`), good.last.next);
  editKit(dir, (k) => { k.clips[0].prompt = ''; });
  const bad = vbg(['page', '--dir', dir]);
  assert.deepEqual([bad.code, bad.out.includes('[보낼 글]'), bad.out.includes('\n[보낼 글 없음]\n')], [1, false, true]);
  fs.writeFileSync(path.join(dir, 'kit.json'), '{');
  assert.match(vbg(['page', '--dir', dir]).out, /^\[보낼 글 없음\]\n/, '멈춘 오류');
});

test('어긋남이 있으면 페이지를 만들지 않고, --force 면 만듦', (t) => {
  const dir = path.join(temp(t), 'v');
  run('init', '--dir', dir);
  editKit(dir, (k) => { k.length = 99; });
  assert.equal(run('page', '--dir', dir).code, 1);
  assert.equal(fs.existsSync(path.join(dir, 'index.html')), false);
  const forced = run('page', '--dir', dir, '--force');
  assert.equal(forced.code, 0);
  assert.equal(forced.errors.length, 1);
  assert.ok(fs.existsSync(path.join(dir, 'index.html')));
});

test('page: size, ratio, title 이 틀리면 --force 도 1', (t) => {
  const dir = path.join(temp(t), 'v');
  run('init', '--dir', dir);
  const good = fs.readFileSync(path.join(dir, 'kit.json'), 'utf8');
  const WRONG = [(k) => { k.size = '1080x1920'; }, (k) => { delete k.size; }, (k) => { k.ratio = '세로'; }, (k) => { delete k.title; }, (k) => { k.clips[1].id = k.clips[0].id; }, (k) => { k.clips[0].id = '조각'; }, (k) => { k.length = '길게'; }, (k) => { k.fps = 0; }, (k) => { k.language = ''; }, (k) => { k.clips = []; }];
  for (const change of WRONG) {
    fs.writeFileSync(path.join(dir, 'kit.json'), good);
    editKit(dir, change);
    const r = run('page', '--dir', dir, '--force');
    assert.deepEqual([r.code, fs.existsSync(path.join(dir, 'index.html'))], [1, false], String(change));
    assert.match(r.next, /--force 로도 넘기지 못함/, String(change));
  }
});

test('page: 규격, 길이 합, 이름표 차례가 틀리면 --force 는 0', (t) => {
  const dir = path.join(temp(t), 'v');
  run('init', '--dir', dir, '--spec', 'muse');
  const good = fs.readFileSync(path.join(dir, 'kit.json'), 'utf8');
  const WRONG = [(k) => { k.clips[0].seconds = 99; }, (k) => { k.length += 5; }, (k) => { k.clips[0].prompt = k.clips[0].prompt.replace('@Image1', '@Image9'); }, (k) => { k.clips[0].prompt = ''; k.moood = 1; }];
  for (const change of WRONG) {
    fs.writeFileSync(path.join(dir, 'kit.json'), good);
    editKit(dir, change);
    const stopped = run('page', '--dir', dir);
    assert.deepEqual([stopped.code, /--force 를 줌/.test(stopped.next)], [1, true], String(change));
    const r = run('page', '--dir', dir, '--force');
    assert.deepEqual([r.code, r.errors.length > 0, r.reason], [0, true, `어긋남 ${r.errors.length}건을 둔 채 페이지를 만듦`], String(change));
    const kit = JSON.parse(fs.readFileSync(path.join(dir, 'kit.json'), 'utf8'));
    const { items } = JSON.parse(/id="data">([^<]*)</.exec(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'))[1]);
    assert.equal(items.length, kit.images.length + kit.clips.length + kit.voices.length + (kit.music ? 1 : 0));
    fs.unlinkSync(path.join(dir, 'index.html'));
  }
});

test('page: CRLF 로 받은 사본에서도 CSP 의 해시가 맞음', (t) => {
  // git for Windows 의 기본 설정으로 받은 플러그인. 브라우저는 줄바꿈을 LF 로 바꾼 뒤 해시를 셈함
  const copy = path.join(temp(t), 'references');
  const bring = (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      const [a, b] = [path.join(from, e.name), path.join(to, e.name)];
      if (e.isDirectory()) bring(a, b); else fs.writeFileSync(b, fs.readFileSync(a, 'utf8').replace(/\r?\n/g, '\r\n'));
    }
  };
  bring(HERE, copy);
  assert.ok(fs.readFileSync(path.join(copy, 'page/page.js'), 'utf8').includes('\r\n'));
  const pages = [HERE, copy].map((from, i) => {
    const dir = path.join(temp(t), `v${i}`);
    for (const a of [['init'], ['page']]) { const r = spawnSync(process.execPath, [path.join(from, 'vbg.mjs'), ...a, '--dir', dir], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); }
    return fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  });
  const html = pages[1];
  const seen = html.replace(/\r\n?/g, '\n'); // 브라우저가 읽는 글
  for (const [name, re] of [['script', /<script>([^]*?)<\/script>/], ['style', /<style>([^]*?)<\/style>/]]) {
    const want = createHash('sha256').update(re.exec(seen)[1]).digest('base64');
    assert.ok(html.includes(`${name}-src 'sha256-${want}'`), name);
  }
  const [lf, crlf] = pages.map((h) => h.replace(/"layouts":\{.*?\},"files"/, '')); // 배치 그림은 사용자의 파일이라 줄바꿈까지 그대로 넣음
  assert.equal(crlf, lf, '줄바꿈만 다른 사본은 같은 페이지를 만듦');
});

test('자료의 태그는 페이지를 깨지 않고, 돌 수 있는 스크립트는 페이지의 것뿐임', (t) => {
  const dir = path.join(temp(t), 'v');
  run('init', '--dir', dir);
  editKit(dir, (k) => { k.title = '</script><script>alert(1)</script> $& $1'; });
  run('page', '--dir', dir);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.equal(html.match(/<script/g).length, 2);
  assert.ok(html.includes('\\u003c/script>\\u003cscript>alert(1)\\u003c/script> $& $1'));
  assert.match(html, /script-src 'sha256-[A-Za-z0-9+/=]+'; style-src 'sha256-/);
  assert.equal(/\/\*(POLICY|ICON|CSS|JS|DATA)\*\//.test(html), false);
  assert.deepEqual(pageSlots(html).map((s) => s.id), ['boat', 'leave', 'arrive', 'story', 'music', 'final']);
});

test('규격을 정하지 않은 해설과 음악에도 만드는 방법이 나옴', (t) => {
  const dir = made(t);
  editKit(dir, (k) => { delete k.use.voice; delete k.use.music; });
  const { items } = viewOf(dir, JSON.parse(fs.readFileSync(path.join(dir, 'kit.json'), 'utf8')));
  assert.match(items.find((x) => x.kind === 'voice').service.how, /녹음/);
  assert.match(items.find((x) => x.kind === 'music').service.how, /음악을 만드는 앱/);
});

test('올린 파일은 내용으로 가르고 판이 늘며, 영상 폴더의 정한 자리에만 놓임', async (t) => {
  const dir = made(t);
  const { ask, put } = await live(t, dir);
  assert.deepEqual((await put('boat', PNG)).json(), { n: 1, url: 'upload/boat/1.png', w: 1080, h: 1920 });
  assert.equal((await put('boat', PNG)).json().n, 2);
  const bad = await put('boat', WAV);
  assert.equal(bad.status, 400);
  assert.match(bad.json().error, /그림만 받음/);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'upload/boat')).sort(), ['1.png', '2.png']);
  assert.equal((await put('nobody', PNG)).status, 404);
  assert.deepEqual((await ask('GET', '/api/state')).json().files, { boat: { n: 2, count: 2, url: 'upload/boat/2.png', w: 1080, h: 1920 } });
  assert.deepEqual((await ask('GET', '/upload/boat/2.png')).data, PNG);
});

test('다른 출처, 모르는 Host, 폴더 밖 주소는 거절', async (t) => {
  const dir = made(t);
  const { ask, put } = await live(t, dir);
  for (const origin of ['http://evil.example', 'null', '']) assert.equal((await put('boat', PNG, { origin })).status, 403, origin);
  assert.equal(fs.existsSync(path.join(dir, 'upload/boat')), false);
  assert.equal((await ask('GET', '/', { headers: { host: 'evil.example' } })).status, 403);
  fs.writeFileSync(path.join(dir, 'secret.png'), 'x');
  // 밖을 가리키는 폴더 링크. Windows 에서도 권한 없이 만들 수 있음. 파일 링크는 Windows 에서 권한이 있어야 해 나머지에서만 봄
  const outside = temp(t);
  fs.writeFileSync(path.join(outside, '1.mp4'), '밖');
  fs.mkdirSync(path.join(dir, 'upload'), { recursive: true });
  fs.symlinkSync(outside, path.join(dir, 'upload/arrive'), 'junction');
  assert.equal(fs.readFileSync(path.join(dir, 'upload/arrive/1.mp4'), 'utf8'), '밖');
  assert.equal((await ask('GET', '/upload/arrive/1.mp4')).status, 404, '폴더 링크');
  fs.mkdirSync(path.join(dir, 'upload/leave'));
  if (process.platform !== 'win32') fs.symlinkSync('/etc/hostname', path.join(dir, 'upload/leave/1.mp4'));
  for (const url of ['/kit.json', '/secret.png', '/out/server.json', '/upload/boat/../../kit.json', '/upload/boat/..%2f..%2fkit.json', '/upload/..%2f/kit.json', '/upload/leave/1.mp4', '/%2e%2e/%2e%2e/etc/passwd', '/spec/blank.json']) assert.equal((await ask('GET', url)).status, 404, url);
  assert.equal((await ask('GET', '/%zz')).status, 400);
  assert.equal((await ask('DELETE', '/upload/boat/1.png')).status, 405);
});

test('소리와 영상은 일부만 달라는 요청에 206 으로 답함', async (t) => {
  const { ask, put } = await live(t, made(t));
  await put('music', WAV);
  const part = (range) => ask('GET', '/upload/music/1.wav', { headers: { range } });
  const cut = await part('bytes=10-19');
  assert.deepEqual([cut.status, cut.headers['content-range'], cut.headers['content-type']], [206, `bytes 10-19/${WAV.length}`, 'audio/wav']);
  assert.deepEqual(cut.data, WAV.subarray(10, 20));
  assert.deepEqual((await part('bytes=-5')).data, WAV.subarray(-5));
  assert.deepEqual((await part('bytes=400-')).data, WAV.subarray(400));
  assert.equal((await part('bytes=99999-')).status, 416);
  assert.equal((await ask('HEAD', '/upload/music/1.wav')).headers['content-length'], String(WAV.length));
});

test('같은 화면에서 나중에 고른 파일이 이김', async (t) => {
  const dir = made(t);
  const { put } = await live(t, dir);
  assert.equal((await put('boat', PNG, { 'x-pick': 'tab.2' })).status, 200);
  assert.equal((await put('boat', PNG, { 'x-pick': 'tab.1' })).status, 400);
  assert.equal((await put('boat', PNG, { 'x-pick': 'other.1' })).status, 200);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'upload/boat')).sort(), ['1.png', '2.png']);
});

test('페이지를 다시 만들면 새 칸에 올릴 수 있음. kit.json 이 깨져도 서버는 그대로임', async (t) => {
  const dir = made(t);
  const { ask, put } = await live(t, dir);
  assert.equal((await put('extra', WAV)).status, 404);
  const before = (await ask('GET', '/api/state')).json().built;
  editKit(dir, (k) => { k.voices.push({ id: 'extra', prompt: '읽음: "덧붙임"', say: '덧붙임' }); });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(run('page', '--dir', dir).code, 0);
  assert.equal((await put('extra', WAV)).status, 200);
  assert.notEqual((await ask('GET', '/api/state')).json().built, before);
  fs.writeFileSync(path.join(dir, 'kit.json'), '{');
  assert.equal((await put('extra', WAV)).status, 200);
});

test('완성본 칸은 합친 것과 올린 것 가운데 나중 것', async (t) => {
  const dir = made(t);
  const { ask } = await live(t, dir);
  const out = (name, at) => { const f = path.join(dir, 'out', name); fs.writeFileSync(f, 'mp4'); fs.utimesSync(f, at, at); };
  const final = async () => (await ask('GET', '/api/state')).json().files.final?.url;
  out('a-1.mp4', 1000);
  assert.equal(await final(), undefined); // 옆에 .json 이 없으면 완성본이 아님
  fs.writeFileSync(path.join(dir, 'out/a-1.json'), '{}');
  assert.equal(await final(), 'out/a-1.mp4');
  assert.equal((await ask('GET', '/out/a-1.mp4')).status, 200);
  out('가 #2.mp4', 2000);
  fs.writeFileSync(path.join(dir, 'out/가 #2.json'), '{}');
  assert.equal((await ask('GET', `/${await final()}`)).status, 200);
  assert.equal((await ask('GET', '/out/a-1.json')).status, 404);
  fs.mkdirSync(path.join(dir, 'upload/final'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'upload/final/1.mp4'), 'x');
  assert.equal(await final(), 'upload/final/1.mp4');
});

test('--host 는 이 PC 에 붙은 주소만', () => {
  const mine = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
  assert.equal(hostOf(undefined), '127.0.0.1');
  if (mine) assert.equal(hostOf(mine), mine);
  for (const bad of ['0.0.0.0', '::', '192.0.2.7', 'example.com', '']) assert.throws(() => hostOf(bad), { code: 2 }, bad);
});

const start = (dir, ...more) => startIn({}, dir, ...more);
/** 서버를 이 시험의 자식으로 띄움. out 과 err 는 지금까지 나온 표준 출력과 표준 오류. */
const startIn = (env, dir, ...more) => new Promise((ok, no) => {
  const p = spawn(process.execPath, [VBG, 'serve', '--foreground', '--dir', dir, ...more], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  let [text, told] = ['', ''];
  p.stderr.on('data', (d) => { told += d; });
  p.stdout.on('data', (d) => { text += d; const line = text.split('\n').find((l) => l.startsWith('{')); if (line) ok({ ...JSON.parse(line), p, out: () => text, err: () => told }); });
  p.on('exit', () => no(new Error(text + told)));
});

test('serve: 띄운 명령은 바로 끝나고 서버는 --stop 이나 정한 시간까지 남음', async (t) => {
  const dir = made(t);
  const state = path.join(dir, 'out/server.json');
  t.after(() => run('serve', '--dir', dir, '--stop'));
  // run 은 명령이 끝나야 돌아오므로, 아래에서 답하는 서버는 그 명령보다 오래 산 것
  const up = run('serve', '--dir', dir);
  assert.deepEqual([up.code, up.pid], [0, JSON.parse(fs.readFileSync(state, 'utf8')).pid], up.reason);
  assert.match(up.reason, /따로 돎.*720분에 스스로 꺼짐/);
  assert.match(up.next, /턴을 끝냄.*status/);
  assert.equal((await fetch(up.url)).status, 200);
  assert.equal((await client(up.port).put('boat', PNG)).status, 200);
  assert.deepEqual(run('status', '--dir', dir).fresh, ['boat']);
  const again = run('serve', '--dir', dir);
  assert.deepEqual([again.pid, again.next], [up.pid, up.next]);
  assert.match(run('serve', '--dir', dir, '--stop').reason, /서버를 끔/);
  await assert.rejects(fetch(up.url));
  assert.ok(!fs.existsSync(state));
  assert.equal(run('serve', '--dir', dir, '--minutes', '0.05').code, 0);
  for (let i = 0; i < 200 && fs.existsSync(state); i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.ok(!fs.existsSync(state), '3초 동안 요청이 없으면 기록과 함께 사라짐');
});

test('serve: 띄우고, 다시 띄우면 알려 주고, --stop 은 그 폴더의 서버만 끔', async (t) => {
  const [a, b] = [made(t), made(t)];
  const [one, two] = [await start(a), await start(b)];
  t.after(() => { one.p.kill('SIGKILL'); two.p.kill('SIGKILL'); });
  assert.match(one.url, /^http:\/\/localhost:\d+\/$/);
  assert.notEqual(one.port, two.port);
  const again = run('serve', '--dir', a);
  assert.deepEqual([again.code, again.url, again.pid], [0, one.url, one.pid]);
  assert.equal(run('serve', '--dir', a, '--port', String(two.port)).code, 2);
  const busy = made(t);
  const third = await start(busy, '--port', String(two.port));
  t.after(() => third.p.kill('SIGKILL'));
  assert.notEqual(third.port, two.port);
  assert.match(third.reason, /쓰는 중/);
  assert.match(run('serve', '--dir', a, '--stop').reason, /끔/);
  assert.match(run('serve', '--dir', a, '--stop').reason, /켜져 있지 않음/);
  assert.equal((await fetch(two.url)).status, 200);
  // 기록된 PID 와 답하는 PID 가 다르면 건드리지 않음
  const state = path.join(b, 'out/server.json');
  const real = fs.readFileSync(state, 'utf8');
  fs.writeFileSync(state, JSON.stringify({ ...JSON.parse(real), pid: third.pid }));
  const refused = run('serve', '--dir', b, '--stop');
  assert.equal(refused.code, 2);
  assert.match(refused.next, /Codex 샌드박스면 승인을 청/); // 샌드박스가 막아 답을 못 받아도 같은 자리로 옴
  assert.equal((await fetch(two.url)).status, 200);
  assert.equal((await fetch(third.url)).status, 200);
  fs.writeFileSync(state, real);
  assert.equal(run('serve', '--dir', b, '--stop').code, 0);
  assert.equal(run('serve', '--dir', busy, '--stop').code, 0);
});

test('serve: 열린 연결이 있어도 --stop 에 끝남. closeAllConnections 가 없는 낮은 Node 에서도', async (t) => {
  const old = preload(t, "delete require('http').Server.prototype.closeAllConnections;");
  for (const env of [{}, old]) {
    const dir = made(t);
    const one = await startIn(env, dir);
    t.after(() => one.p.kill('SIGKILL'));
    const gone = new Promise((ok) => one.p.on('exit', () => ok('끝남')));
    const line = net.connect(one.port, '127.0.0.1');
    line.on('error', () => {});
    t.after(() => line.destroy());
    await new Promise((ok) => line.write('GET /api/state HTTP/1.1\r\nhost: 127.0.0.1\r\n', ok)); // 끝내지 않은 요청
    assert.equal(run('serve', '--dir', dir, '--stop').code, 0);
    let timer;
    const late = new Promise((ok) => { timer = setTimeout(() => ok('안 끝남'), 5000); });
    assert.equal(await Promise.race([gone, late]), '끝남');
    clearTimeout(timer);
  }
});

test('serve: 오래된 .part 만 치움', async (t) => {
  const dir = made(t);
  const at = path.join(dir, 'upload/boat');
  fs.mkdirSync(at, { recursive: true });
  const id = '0f8fad5b-d9cb-469f-a165-70867728950';
  const put = (name, hours) => { const f = path.join(at, name); fs.writeFileSync(f, 'x'); const when = Date.now() / 1000 - hours * 3600; fs.utimesSync(f, when, when); };
  for (const [name, hours] of [[`${id}1.part`, 1.1], [`${id}2.part`, 30], [`${id}3.part`, 0], [`${id}4.part`, 0.9], ['1.mp4', 99], ['내 메모.part', 99], [`${id}5.part.mp4`, 99], [`x${id}6.part`, 99]]) put(name, hours);
  fs.mkdirSync(path.join(at, `${id}7.part`)); // 같은 이름의 폴더는 이 도구의 것이 아님
  fs.utimesSync(path.join(at, `${id}7.part`), 1, 1);
  const outside = temp(t);
  fs.writeFileSync(path.join(outside, `${id}8.part`), 'x');
  fs.utimesSync(path.join(outside, `${id}8.part`), 1, 1);
  fs.symlinkSync(outside, path.join(dir, 'upload/link'), 'junction');
  const one = await start(dir);
  t.after(() => one.p.kill('SIGKILL'));
  assert.deepEqual(fs.readdirSync(at).sort(), ['1.mp4', '내 메모.part', `${id}3.part`, `${id}4.part`, `${id}5.part.mp4`, `${id}7.part`, `x${id}6.part`].sort());
  assert.equal(fs.readdirSync(outside).length, 1, '링크 너머는 보지 않음');
  assert.equal(run('serve', '--dir', dir, '--stop').code, 0);
});

const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const answers = (port) => new Promise((ok) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); });

test('serve: 상태 파일을 못 쓰면 5초 안에 끝남', async (t) => {
  const dir = made(t);
  fs.mkdirSync(path.join(dir, 'out/server.json/안'), { recursive: true });
  const port = await freePort();
  // 5초는 포트가 열린 때부터 셈. 바쁜 PC 에서는 Node 가 뜨는 데만 몇 초가 걸림
  const tell = preload(t, "const { Server } = require('net'); const { listen } = Server.prototype; Server.prototype.listen = function (...a) { this.once('listening', () => console.error('열림')); return listen.apply(this, a); };");
  const p = spawn(process.execPath, [VBG, 'serve', '--foreground', '--dir', dir, '--port', String(port)], { env: { ...process.env, ...tell }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => p.kill('SIGKILL'));
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  const end = new Promise((ok) => p.on('close', ok));
  await Promise.race([new Promise((ok) => p.stderr.once('data', ok)), end]);
  let timer;
  const code = await Promise.race([end, new Promise((ok) => { timer = setTimeout(() => ok('안 끝남'), 5000); })]);
  clearTimeout(timer);
  const last = JSON.parse(out.trim().split('\n').at(-1));
  assert.deepEqual([code, last.code, await answers(port)], [5, 5, false], out);
  assert.match(last.reason, /server\.json/);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'out')), ['server.json'], '반쪽 파일이 남지 않음');
});

test('serve: 페이지를 못 읽을 때 올려도 살아 있음', async (t) => {
  const dir = made(t);
  const { ask, put } = await live(t, dir);
  const [page, aside] = [path.join(dir, 'index.html'), path.join(dir, '치움.html')];
  /** 페이지 자리에 폴더를 두어 읽지 못하게 함. */
  const hide = () => { fs.renameSync(page, aside); fs.mkdirSync(page); };
  const back = () => { fs.rmdirSync(page); fs.renameSync(aside, page); };
  hide();
  assert.equal((await put('boat', PNG)).status, 500, '한 번도 못 읽었으면 500');
  assert.equal((await ask('GET', '/upload/boat/1.png')).status, 500);
  back();
  assert.equal((await put('boat', PNG)).status, 200);
  hide();
  assert.deepEqual((await put('boat', PNG)).json().n, 2, '앞의 칸 목록을 씀');
  assert.equal((await put('nobody', PNG)).status, 404);
  fs.rmdirSync(page);
  assert.equal((await put('boat', PNG)).status, 200, '페이지가 없어도 같음');
  fs.renameSync(aside, page);
  assert.deepEqual([(await put('boat', PNG)).json().n, (await ask('GET', '/api/state')).status], [4, 200]);
});

test('serve: 출력이 닫힌 뒤 두 번 올려도 살아 있음', async (t) => {
  const dir = made(t);
  const one = await start(dir);
  t.after(() => one.p.kill('SIGKILL'));
  const { ask, put } = client(one.port);
  assert.equal((await put('boat', PNG)).status, 200);
  for (let i = 0; i < 100 && !/upload\/boat\/1\.png/.test(one.err()); i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.match(one.err(), /upload\/boat\/1\.png/, '올린 기록은 표준 오류에');
  assert.equal(JSON.parse(one.out().trim().split('\n').at(-1)).url, one.url, '표준 출력의 마지막 줄은 JSON');
  one.p.stdout.destroy();
  one.p.stderr.destroy();
  for (const n of [2, 3]) { assert.equal((await put('boat', PNG)).json().n, n); await new Promise((r) => setTimeout(r, 100)); }
  assert.deepEqual([(await ask('GET', '/api/state')).status, one.p.exitCode], [200, null]);
  assert.equal(run('serve', '--dir', dir, '--stop').code, 0);
});

test('serve: --host 의 경고에 올릴 수 있다는 말이 있음', async (t) => {
  assert.match(hostNotice('192.0.2.7'), /192\.0\.2\.7.*볼 수 있습니다.*파일을 올릴 수도 있습니다/);
  for (const own of [undefined, '127.0.0.1', '::1']) assert.equal(hostNotice(own), null);
  const mine = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
  for (const [more, want] of [[[], 0], ...(mine ? [[['--host', mine], 1]] : [])]) {
    const dir = made(t);
    const one = await start(dir, ...more);
    t.after(() => one.p.kill('SIGKILL'));
    const end = new Promise((ok) => one.p.on('close', ok));
    assert.equal(run('serve', '--dir', dir, '--stop').code, 0);
    await end;
    assert.equal((one.err().match(/올릴 수도 있습니다/g) ?? []).length, want, one.err());
  }
});

test('파일 오류의 까닭과 할 일', (t) => {
  /** 0 이 아니고, 까닭과 할 일이 있고, 뜻밖의 오류가 아님. */
  const told = (r, re) => { assert.ok(r.code > 0 && r.next, JSON.stringify(r)); assert.doesNotMatch(r.reason, /뜻밖의 오류/); assert.match(r.reason, re); return r; };
  const dir = made(t);
  fs.mkdirSync(path.join(dir, 'out/seen.json/안'), { recursive: true });
  assert.equal(told(run('status', '--dir', dir), /파일이 있어야 할 자리에 폴더가 있음: .*seen\.json/).code, 5);
  const file = path.join(temp(t), '파일');
  fs.writeFileSync(file, '내 것');
  told(run('init', '--dir', file), /폴더가 있어야 할 자리에 파일이 있음/);
  for (const name of ['status', 'page', 'serve']) told(run(name, '--dir', file), /영상 폴더가 아님/);
  assert.equal(fs.readFileSync(file, 'utf8'), '내 것');
  const shut = made(t);
  fs.rmdirSync(path.join(shut, 'upload'));
  fs.writeFileSync(path.join(shut, 'upload'), 'x');
  fs.writeFileSync(path.join(shut, 'x.png'), PNG);
  assert.equal(told(run('add', '--dir', shut, '--slot', 'boat', '--file', path.join(shut, 'x.png')), /폴더가 있어야 할 자리에 파일이 있음/).code, 5);
  if (process.platform !== 'win32' && process.getuid() !== 0) {
    fs.chmodSync(shut, 0o555);
    const r = run('page', '--dir', shut);
    fs.chmodSync(shut, 0o755);
    assert.equal(told(r, /권한이 없음/).code, 5);
    assert.match(r.next, /Codex 샌드박스면 승인을 청하고, 아니면 폴더 권한을 봄/);
  }
  const fault = (code, more) => fileFault(Object.assign(new Error('x'), { code, path: '/가/나', ...more }));
  for (const code of ['ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'EBUSY', 'EISDIR', 'ENOTDIR']) assert.ok(fault(code).reason.includes('/가/나') && fault(code).next, code);
  assert.match(fault('EROFS').next, /샌드박스/);
  assert.match(fault('EPERM', { syscall: 'rename', dest: dir }).reason, /폴더가 있음/, 'Windows 는 폴더를 덮으려 하면 EPERM 을 냄');
  assert.deepEqual([fault('ENOENT'), fileFault(new Error('x')), fileFault(null)], [null, null, null]);
  // Windows 는 다른 프로그램이 쥔 파일에 이름을 바꿔 놓아도 EPERM 을 냄
  const held = (platform, syscall) => fileFault(Object.assign(new Error('x'), { code: 'EPERM', syscall, path: '/가/나' }), platform).next;
  assert.match(held('win32', 'rename'), /그 파일을 연 프로그램이 있으면 닫고 다시 돌림.*폴더 권한을 봄/);
  for (const next of [held('linux', 'rename'), held('win32', 'open')]) assert.doesNotMatch(next, /연 프로그램/);
  // 샌드박스가 포트를 막으면 다른 포트로도 안 됨
  const barred = preload(t, "require('net').Server.prototype.listen = function () { process.nextTick(() => this.emit('error', Object.assign(new Error('listen EPERM: operation not permitted 127.0.0.1'), { code: 'EPERM', syscall: 'listen' }))); return this; };");
  const { last } = vbg(['serve', '--foreground', '--dir', dir], barred);
  assert.match(told(last, /서버를 띄우지 못함/).next, /Codex 샌드박스면 승인을 청/);
  told(vbg(['serve', '--dir', dir], barred).last, /서버가 뜨지 않았습니다.*--foreground.*Codex 면 승인 요청/);
});

test('serve: 인자가 틀리거나 페이지가 없으면 2', (t) => {
  const dir = path.join(temp(t), 'v');
  run('init', '--dir', dir);
  assert.equal(run('serve', '--dir', dir).code, 2);
  run('page', '--dir', dir);
  for (const bad of [['--port', 'x'], ['--port', '70000'], ['--host', '0.0.0.0'], ['--host', '192.0.2.7'], ['--minutes', '0'], ['--minutes', 'x']]) assert.equal(run('serve', '--dir', dir, ...bad).code, 2, bad.join(' '));
});
