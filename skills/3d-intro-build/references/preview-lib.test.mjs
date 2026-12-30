// Tests for preview-lib.mjs and serve.mjs: the local servers of the 3d-intro-build and
// motion-graphic-make skills. Run from the repo root:
//   node --test skills/3d-intro-build/references/preview-lib.test.mjs
import { strict as assert } from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  MIME, PID_ROUTE, STRICT_CSP, askHost, cspFrom, decodePath, hostAllowed, hostWarning, portMatches, readState, resolveInside, stopServer,
  thisMachine, urlFor,
} from './preview-lib.mjs';
import { startServe } from './serve.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const made = [];
process.on('exit', () => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-lib-')); made.push(d); return d; };
const portOpen = (port) => new Promise((resolve) => {
  const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
});
// A request sent as written: fetch() would fold `..` segments before they reach the server. A server
// that never answers is a result, not a hang.
const raw = (port, p, headers = {}) => new Promise((resolve, reject) => {
  const req = http.get({ host: '127.0.0.1', port, path: p, headers, timeout: 5000 }, (res) => { res.resume(); resolve(res.statusCode); });
  req.on('timeout', () => { req.destroy(); resolve('no answer in 5 s'); });
  req.on('error', reject);
});
const site = () => {
  const dir = path.join(tmp(), 'site');
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>t</title>');
  fs.writeFileSync(path.join(dir, 'assets', 'a.mp4'), Buffer.alloc(1000, 7));
  return dir;
};

test('a path stays inside the served folder, and a malformed one is refused', () => {
  const dir = path.resolve('/srv/site');
  assert.equal(resolveInside(dir, '/assets/a.mp4'), path.join(dir, 'assets', 'a.mp4'));
  assert.equal(resolveInside(dir, '/../secret.txt'), null);
  assert.equal(resolveInside(dir, '/assets/../../x'), null);
  assert.equal(decodePath('/a%20b.png?x=1'), '/a b.png');
  assert.equal(decodePath('/%E0%A4%A'), null, 'a broken escape is not a path');
});

test('a CSP comes from a preset, a policy text or nothing', () => {
  assert.equal(cspFrom('strict'), STRICT_CSP);
  assert.match(STRICT_CSP, /media-src 'self' blob:/);
  assert.doesNotMatch(STRICT_CSP, /unsafe-inline/);
  assert.equal(cspFrom("default-src 'self'"), "default-src 'self'");
  assert.equal(cspFrom(undefined), null);
});

test('only a host other than loopback carries a warning', () => {
  assert.equal(hostWarning('127.0.0.1'), null);
  assert.match(hostWarning('0.0.0.0'), /0\.0\.0\.0/);
});

test('a request is answered only for a Host that names this machine by address or as localhost', () => {
  for (const ok of ['localhost:8080', '127.0.0.1:9', '192.168.0.7:3000', '[::1]:9', 'localhost']) assert.equal(hostAllowed(ok), true, ok);
  for (const bad of ['evil.example:8080', 'localhost.evil.example', '', undefined]) assert.equal(hostAllowed(bad), false, String(bad));
  assert.equal(hostAllowed('devbox:8080', ['devbox']), true, 'the name the server was bound to');
  assert.equal(hostAllowed('devbox:8080'), false);
});

test('a running server answers a start asking no port, its port, or the port its own start asked for', () => {
  const st = { port: 5000, requestedPort: 8080 };
  assert.equal(portMatches(st, undefined), true);
  assert.equal(portMatches(st, Number.NaN), true, 'a --port that is not a number asks nothing');
  assert.equal(portMatches(st, 5000), true);
  assert.equal(portMatches(st, 8080), true, 'asked before, busy then, so the system gave 5000');
  assert.equal(portMatches(st, 8081), false);
  assert.equal(portMatches({ port: 5000 }, 8080), false, 'a record without requestedPort');
});

test('a stop asks the address the server was bound to, a wildcard at loopback; IPv6 sits in brackets', () => {
  assert.equal(askHost('0.0.0.0'), '127.0.0.1');
  assert.equal(askHost('::'), '::1');
  assert.equal(askHost('192.168.0.7'), '192.168.0.7');
  assert.equal(askHost(undefined), '127.0.0.1');
  assert.equal(urlFor('::1', 9000), 'http://[::1]:9000/');
  assert.equal(urlFor('192.168.0.7', 9000), 'http://192.168.0.7:9000/');
});

test('the server takes a port the system gives, records it with its PID, and answers who it is', async (t) => {
  const dir = site();
  const s = await startServe(dir, {});
  t.after(() => s.close());
  assert.ok(s.port > 0);
  const state = readState(s.stateFile);
  assert.equal(state.port, s.port);
  assert.equal(state.pid, process.pid);
  assert.equal(state.dir, dir);
  assert.equal(path.dirname(s.stateFile), path.dirname(dir), 'the state file sits beside the served folder, not in it');
  assert.equal(fs.existsSync(path.join(dir, 'port.txt')), false, 'nothing is written into the served folder');
  const who = await (await fetch(`http://127.0.0.1:${s.port}${PID_ROUTE}`)).json();
  assert.equal(who.pid, process.pid);
});

test('the server sends the CSP header, ranges for video, and refuses escapes', async (t) => {
  const dir = site();
  const s = await startServe(dir, { csp: 'strict' });
  t.after(() => s.close());
  const base = `http://127.0.0.1:${s.port}`;
  const page = await fetch(`${base}/`);
  assert.equal(page.headers.get('content-security-policy'), STRICT_CSP);
  const part = await fetch(`${base}/assets/a.mp4`, { headers: { Range: 'bytes=0-99' } });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
  assert.equal(await raw(s.port, '/../x'), 403);
  assert.equal(await raw(s.port, '/%2e%2e/%2e%2e/x'), 403);
  assert.equal(await raw(s.port, '/%E0%A4%A'), 400);
  assert.equal(await raw(s.port, '/missing.png'), 404);
  assert.equal(await raw(s.port, '/', { Host: 'evil.example' }), 403, 'a rebound DNS name is refused');
  assert.equal(await raw(s.port, '/', { Host: `localhost:${s.port}` }), 200);
});

test('a second start finds the recorded server running and only reports its address', async (t) => {
  const dir = site();
  const script = path.join(HERE, 'serve.mjs');
  const child = spawn(process.execPath, [script, '--foreground', dir], { stdio: 'ignore' });
  reap(t, child);
  const stateFile = path.join(path.dirname(dir), 'site.server.json');
  for (let i = 0; i < 100 && !fs.existsSync(stateFile); i++) await new Promise((r) => setTimeout(r, 50));
  const first = readState(stateFile);
  const again = spawn(process.execPath, [script, dir], { stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  again.stdout.on('data', (c) => { out += c; });
  const code = await new Promise((resolve) => again.on('exit', resolve));
  assert.equal(code, 0);
  assert.match(out, /already running/);
  assert.equal(readState(stateFile).pid, first.pid, 'the record still names the first server');
  const strict = spawn(process.execPath, [script, dir, '--csp', 'strict'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  strict.stderr.on('data', (c) => { err += c; });
  assert.equal(await new Promise((resolve) => strict.on('exit', resolve)), 1, 'other settings never pass for the running ones');
  assert.match(err, /different settings[\s\S]*--stop/);
  assert.equal(readState(stateFile).pid, first.pid);
  const exited = new Promise((resolve) => child.on('exit', resolve));
  assert.equal((await stopServer(stateFile, { timeoutMs: 5000 })).reason, 'stopped');
  await exited;
});

// Ends a spawned server even when an assertion fails first, so the test run never hangs on it.
const reap = (t, child) => t.after(() => { try { process.kill(child.pid); } catch { /* gone */ } });

// Runs serve.mjs to its exit: { code, out } with stdout and stderr together.
const runServe = (args) => new Promise((resolve) => {
  const c = spawn(process.execPath, [path.join(HERE, 'serve.mjs'), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { out += d; });
  c.on('exit', (code) => resolve({ code, out }));
});

// A session asked `serve.mjs --help` for its options: a server came up with the whole project open, its .env too, for 720 minutes.
test('--help, an option it does not know, one without its value and a start without a folder start nothing and leave no state file', (t) => {
  const root = path.join(tmp(), '작업 폴더'), dir = path.join(root, 'project');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.env'), 'KEY=x\n');
  const state = path.join(root, 'x.json');
  t.after(async () => { for (const f of [`${dir}.server.json`, state]) if (fs.existsSync(f)) await stopServer(f); });
  const run = (...args) => {
    const r = spawnSync(process.execPath, [path.join(HERE, 'serve.mjs'), ...args], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    assert.doesNotMatch(r.stdout, /PREVIEW/, args.join(' '));
    assert.deepEqual([fs.readdirSync(root), fs.readdirSync(dir)], [['project'], ['.env']], `nothing written: ${args.join(' ')}`);
    return r;
  };
  for (const args of [['--help'], ['-h'], [dir, '--help'], ['--stop', '-h'], ['--port', '--help']]) {
    const r = run(...args);
    assert.deepEqual([r.status, r.stderr], [0, ''], args.join(' '));
    assert.match(r.stdout, /^쓰는 법:\n {2}node serve\.mjs <폴더>/);
  }
  const wrong = [[[dir, '--prot', '3000'], /모르는 옵션입니다: "--prot"/], [['--open'], /모르는 옵션입니다: "--open"/], [[dir, '-p', '3000'], /모르는 옵션입니다: "-p"/], [['--stop', '--al'], /모르는 옵션입니다: "--al"/],
    [[dir, '--port'], /--port 에 값이 없습니다/], [[dir, '--csp', '--state', state], /--csp 에 값이 없습니다/], [[dir, '--state='], /--state 에 값이 없습니다/], [[dir, '--minutes', ''], /--minutes 에 값이 없습니다/],
    [[dir, '--port', 'abc'], /--port 는 0 에서 65535 사이의 수입니다/], [[dir, '--port=70000'], /65535/],
    [[], /열 폴더를 주지 않았습니다/], [[''], /열 폴더를 주지 않았습니다/], [['--foreground', '--state', state], /열 폴더를 주지 않았습니다/], [[dir, 'other'], /폴더는 하나만 줍니다/]];
  for (const [args, why] of wrong) {
    const r = run(...args);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, why);
    assert.match(r.stderr, /쓰는 법:/);
  }
});

test('the forms the skills call: a folder with its options, both ways of a value, and --stop by the folder or the state file alone', async (t) => {
  const dir = site(), state = path.join(tmp(), '재생 1.json');
  t.after(async () => { for (const f of [`${dir}.server.json`, state]) if (fs.existsSync(f)) await stopServer(f); });
  const said = async (code, re, ...args) => { const r = await runServe(args); assert.equal(r.code, code, r.out); assert.match(r.out, re, args.join(' ')); };
  await said(0, /^PREVIEW http/m, dir);
  await said(0, /^STOP stopped$/m, '--stop', dir);
  await said(0, /with Content-Security-Policy/, dir, '--csp', 'strict', '--minutes', '5', '--port=0');
  await said(0, /^STOP stopped$/m, dir, '--stop');
  await said(0, /^PREVIEW http/m, dir, "--csp=default-src 'self'; img-src a=b", '--state', state);
  assert.equal(readState(state).csp, "default-src 'self'; img-src a=b");
  await said(0, /^STOP stopped$/m, '--stop', '--state', state);
  await said(0, /^STOP no-state$/m, '--stop');
});

test('a start asking another port than the running server is refused; the port its start asked for is not', async (t) => {
  const dir = site();
  const busy = net.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => busy.once('listening', resolve));
  t.after(() => busy.close());
  const asked = busy.address().port;
  const child = spawn(process.execPath, [path.join(HERE, 'serve.mjs'), '--foreground', dir, '--port', String(asked)], { stdio: 'ignore' });
  reap(t, child);
  const stateFile = path.join(path.dirname(dir), 'site.server.json');
  for (let i = 0; i < 100 && !fs.existsSync(stateFile); i++) await new Promise((r) => setTimeout(r, 50));
  const first = readState(stateFile);
  assert.notEqual(first.port, asked, 'the asked port was busy, so the system gave another');
  assert.equal(first.requestedPort, asked);
  for (const port of [asked, first.port]) {
    const r = await runServe([dir, '--port', String(port)]);
    assert.deepEqual([r.code, /already running/.test(r.out)], [0, true], `--port ${port}`);
  }
  const other = [1, 2, 3].map((k) => first.port + k).find((p) => p !== asked);
  const refused = await runServe([dir, '--port', String(other)]);
  assert.equal(refused.code, 1);
  assert.match(refused.out, new RegExp(`different settings[\\s\\S]*port: ${first.port}[\\s\\S]*--stop`));
  assert.equal(readState(stateFile).pid, first.pid, 'the record still names the first server');
  const exited = new Promise((resolve) => child.on('exit', resolve));
  assert.equal((await stopServer(stateFile, { timeoutMs: 5000 })).reason, 'stopped');
  await exited;
});

test('a file the server cannot read gets 403 and the server keeps serving; a folder is 404', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'file modes do not stop this user' }, async (t) => {
  const dir = site();
  const clip = path.join(dir, 'assets', 'a.mp4');
  fs.chmodSync(clip, 0o000);
  t.after(() => fs.chmodSync(clip, 0o644));
  const s = await startServe(dir, {});
  t.after(() => s.close());
  assert.equal(await raw(s.port, '/assets/a.mp4'), 403);
  assert.equal(await raw(s.port, '/assets/a.mp4', { Range: 'bytes=0-9' }), 403);
  assert.equal(await raw(s.port, '/assets'), 404);
  assert.equal(await raw(s.port, '/'), 200, 'the server is still up');
});

test('a download the browser drops midway closes its file', { skip: process.platform === 'win32' && 'counts open files under /proc or /dev/fd' }, async (t) => {
  const dir = site();
  fs.writeFileSync(path.join(dir, 'assets', 'big.mp4'), Buffer.alloc(4 * 1024 * 1024, 7));
  const s = await startServe(dir, {});
  t.after(() => s.close());
  const open = () => fs.readdirSync(process.platform === 'linux' ? '/proc/self/fd' : '/dev/fd').length;
  const drop = (headers) => new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: s.port, path: '/assets/big.mp4', headers }, (res) => {
      res.once('data', () => { req.destroy(); resolve(); });
    });
    req.on('error', () => resolve());
  });
  const before = open();
  for (let k = 0; k < 20; k++) await drop(k % 2 ? { Range: 'bytes=0-' } : {});
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(open() - before <= 2, `open files grew by ${open() - before} after 20 dropped downloads`);
});

// Replaces fs.fstatSync (which sendFile calls on the file it opened) for one test: `wrap` gets the
// real call.
function wrapFstat(t, wrap) {
  const real = fs.fstatSync;
  fs.fstatSync = (fd, ...rest) => wrap(() => real(fd, ...rest));
  t.after(() => { fs.fstatSync = real; });
}

test('a file whose status cannot be read once it is open gets 403, and the server keeps serving', async (t) => {
  const dir = site();
  const s = await startServe(dir, {});
  t.after(() => s.close());
  let fail = true;
  wrapFstat(t, (stat) => {
    if (!fail) return stat();
    fail = false;
    throw Object.assign(new Error('i/o error'), { code: 'EIO' });
  });
  assert.equal(await raw(s.port, '/assets/a.mp4'), 403);
  assert.equal(await raw(s.port, '/'), 200);
});

test('a file that grows while it is sent goes out at the size it had', async (t) => {
  const dir = site();
  const clip = path.join(dir, 'assets', 'a.mp4');
  const s = await startServe(dir, {});
  t.after(() => s.close());
  wrapFstat(t, (stat) => {
    const st = stat();
    fs.appendFileSync(clip, Buffer.alloc(256 * 1024, 1));
    return st;
  });
  // Every byte on the connection: fetch would stop at Content-Length and hide what runs past it.
  const wire = await new Promise((resolve, reject) => {
    const chunks = [];
    const sock = net.connect({ host: '127.0.0.1', port: s.port }, () => {
      sock.write(`GET /assets/a.mp4 HTTP/1.1\r\nHost: localhost:${s.port}\r\nConnection: close\r\n\r\n`);
    });
    sock.on('data', (c) => chunks.push(c));
    sock.on('end', () => resolve(Buffer.concat(chunks)));
    sock.on('error', reject);
  });
  const split = wire.indexOf('\r\n\r\n');
  assert.match(wire.subarray(0, split).toString(), /content-length: 1000/i);
  assert.equal(wire.length - split - 4, 1000, 'nothing past the declared length');
});

test('a path that is a FIFO is refused at once instead of stopping the server', { skip: (process.platform === 'win32' || spawnSync('mkfifo', ['--help']).error) && 'needs mkfifo', timeout: 20_000 }, async (t) => {
  const dir = site();
  assert.equal(spawnSync('mkfifo', [path.join(dir, 'assets', 'pipe.mp4')]).status, 0);
  const state = path.join(tmp(), 'fifo.server.json');
  const child = spawn(process.execPath, [path.join(HERE, 'serve.mjs'), '--foreground', dir, '--state', state], { stdio: 'ignore' });
  // SIGKILL: a server stuck opening the FIFO cannot run its SIGTERM handler.
  t.after(() => { try { process.kill(child.pid, 'SIGKILL'); } catch { /* gone */ } });
  for (let i = 0; i < 100 && !fs.existsSync(state); i++) await new Promise((r) => setTimeout(r, 50));
  const { port } = readState(state);
  const status = await new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/assets/pipe.mp4', timeout: 3000 }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('timeout', () => { req.destroy(); resolve('no answer in 3 s'); });
    req.on('error', () => resolve('error'));
  });
  assert.equal(status, 404);
});

test('stop reports a stopped server even when its state file cannot be removed', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'file modes do not stop this user' }, async (t) => {
  const dir = site();
  const parent = tmp();
  const state = path.join(parent, 'ro.server.json');
  const child = spawn(process.execPath, [path.join(HERE, 'serve.mjs'), '--foreground', dir, '--state', state], { stdio: 'ignore' });
  reap(t, child);
  for (let i = 0; i < 100 && !fs.existsSync(state); i++) await new Promise((r) => setTimeout(r, 50));
  const exited = new Promise((resolve) => child.on('exit', resolve));
  fs.chmodSync(parent, 0o555);
  let r;
  try {
    r = await stopServer(state, { timeoutMs: 5000 });
  } finally {
    fs.chmodSync(parent, 0o755);
  }
  assert.equal(r.reason, 'stopped');
  await exited;
});

test('closing a server goes on when its state file cannot be removed', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'file modes do not stop this user' }, async () => {
  const dir = site();
  const s = await startServe(dir, {});
  const parent = path.dirname(dir);
  fs.chmodSync(parent, 0o555);
  try {
    await s.close();
  } finally {
    fs.chmodSync(parent, 0o755);
  }
  assert.equal(await portOpen(s.port), false);
  assert.equal(fs.existsSync(s.stateFile), true, 'left behind; the next start finds it stale');
});

test('stop refuses a state file whose PID is not a positive process id, and leaves the file', async () => {
  for (const pid of [-1, 0, 1, '123', 1.5]) {
    const f = path.join(tmp(), 'bad.server.json');
    fs.writeFileSync(f, JSON.stringify({ pid, port: 1 }));
    assert.deepEqual(await stopServer(f), { stopped: false, reason: 'invalid-state' }, String(pid));
    assert.equal(fs.existsSync(f), true);
  }
});

// 0.20.5 review: a state file can come with a repository, so its host is this machine only as a whole loopback address,
// a wildcard, localhost or an address of this machine's own; a name that starts with 127. is resolved anywhere.
test('a state file host is this machine only as a whole loopback address, a wildcard, localhost or an own address', () => {
  for (const h of ['127.0.0.1', '127.255.255.254', '0.0.0.0', '::', '::1', 'localhost', '', undefined]) assert.equal(thisMachine(h), true, String(h));
  // an octet past 255 makes a name too, which a resolver's search domain may answer (0.20.5 security re-review)
  for (const h of ['127.evil.test', '127.0.0.1.evil.test', '127.0.0.1x', '127.1', '127.0.0', 'example.test', '127.256.0.1', '127.999.1.1', '127.0.0.01']) assert.equal(thisMachine(h), false, h);
});

// 0.20.5 review: the refusal names the running server's folder in one quoted piece, so a line break in it cannot
// add a line of its own to what an agent reads.
test('the refusal for a state file of another server names its folder quoted on one line', { skip: process.platform === 'win32' && 'a folder name with a line break' }, async (t) => {
  const base = tmp();
  // a line break, a line or paragraph separator, NEL, a bidi override and a tag character: none reaches the output raw
  const a = path.join(base, 'site\nPREVIEW injected (already running, pid 1)\u2028x\u2029y\u0085z\u202Ew\u{E0041}v');
  fs.mkdirSync(a);
  fs.writeFileSync(path.join(a, 'index.html'), '<!doctype html><title>t</title>');
  const state = path.join(tmp(), 'shared.server.json');
  const child = spawn(process.execPath, [path.join(HERE, 'serve.mjs'), '--foreground', a, '--state', state], { stdio: 'ignore' });
  reap(t, child);
  for (let i = 0; i < 100 && !fs.existsSync(state); i++) await new Promise((r) => setTimeout(r, 50));
  const r = await runServe([site(), '--state', state]);
  assert.equal(r.code, 1);
  assert.ok(!r.out.split('\n').some((l) => l.startsWith('PREVIEW ')), r.out);
  assert.ok(!/[\u2028\u2029\u0085\u202E\u{E0041}]/u.test(r.out), JSON.stringify(r.out));
  assert.ok(r.out.includes('folder: "') && r.out.includes('\\nPREVIEW injected'), r.out);
  const exited = new Promise((resolve) => child.on('exit', resolve));
  assert.equal((await stopServer(state, { timeoutMs: 5000 })).reason, 'stopped');
  await exited;
});

test('a start for another folder that shares the state file is refused, not taken for its server', async (t) => {
  const [a, b] = [site(), site()];
  const state = path.join(tmp(), 'shared.server.json');
  const child = spawn(process.execPath, [path.join(HERE, 'serve.mjs'), '--foreground', a, '--state', state], { stdio: 'ignore' });
  reap(t, child);
  for (let i = 0; i < 100 && !fs.existsSync(state); i++) await new Promise((r) => setTimeout(r, 50));
  const r = await runServe([b, '--state', state]);
  assert.equal(r.code, 1);
  assert.match(r.out, /different settings[\s\S]*folder[\s\S]*--stop/);
  const exited = new Promise((resolve) => child.on('exit', resolve));
  assert.equal((await stopServer(state, { timeoutMs: 5000 })).reason, 'stopped');
  await exited;
});

test('stop ends only the recorded server, waits for its port to close and removes the state file', async (t) => {
  const dir = site();
  const child = spawn(process.execPath, [path.join(HERE, 'serve.mjs'), '--foreground', dir], { stdio: 'ignore' });
  reap(t, child);
  const stateFile = path.join(path.dirname(dir), 'site.server.json');
  for (let i = 0; i < 100 && !fs.existsSync(stateFile); i++) await new Promise((r) => setTimeout(r, 50));
  const { port, pid } = readState(stateFile);
  assert.equal(pid, child.pid);
  assert.equal(await portOpen(port), true);
  const exited = new Promise((resolve) => child.on('exit', resolve));
  const r = await stopServer(stateFile, { timeoutMs: 5000 });
  assert.deepEqual([r.stopped, r.reason], [true, 'stopped']);
  await exited;
  assert.equal(await portOpen(port), false);
  assert.equal(fs.existsSync(stateFile), false);
});

test('stop leaves a port alone when another process answers there, and clears a stale record', async (t) => {
  const dir = site();
  const s = await startServe(dir, {});
  t.after(() => s.close());
  const fake = path.join(tmp(), 'other.server.json');
  fs.writeFileSync(fake, JSON.stringify({ pid: 999999, port: s.port, dir }));
  const r = await stopServer(fake, { timeoutMs: 500 });
  assert.deepEqual([r.stopped, r.reason], [false, 'other-process']);
  assert.equal(await portOpen(s.port), true, 'the live server is untouched');
  const free = await new Promise((resolve) => { const x = net.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => resolve(p)); }); });
  const stale = path.join(tmp(), 'stale.server.json');
  fs.writeFileSync(stale, JSON.stringify({ pid: 999999, port: free, dir }));
  const r2 = await stopServer(stale, { timeoutMs: 500 });
  assert.deepEqual([r2.stopped, r2.reason], [false, 'not-running']);
  assert.equal(fs.existsSync(stale), false);
  assert.deepEqual(await stopServer(path.join(tmp(), 'none.json')), { stopped: false, reason: 'no-state' });
});

test('notes and logs a report links to are text, so the browser shows them rather than downloading them', async (t) => {
  for (const ext of ['.md', '.txt', '.log', '.jsonl']) assert.equal(MIME[ext], 'text/plain;charset=utf-8', ext);
  assert.equal(MIME['.html'], 'text/html;charset=utf-8');
  const dir = site();
  fs.writeFileSync(path.join(dir, 'plan.md'), '# 계획\n<b>그대로</b>\n');
  const s = await startServe(dir, {});
  t.after(() => s.close());
  const res = await fetch(`http://127.0.0.1:${s.port}/plan.md`);
  assert.equal(res.headers.get('content-type'), 'text/plain;charset=utf-8');
  assert.equal(await res.text(), '# 계획\n<b>그대로</b>\n');
});

test('a file shorter than the length it was declared at ends the connection, so the browser does not wait for bytes that never come', { timeout: 15_000 }, async (t) => {
  const dir = site();
  const s = await startServe(dir, {});
  t.after(() => s.close());
  // the file shrinks after its length was read: the status says 500 bytes more than there are
  wrapFstat(t, (stat) => { const st = stat(); return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { size: st.size + (typeof st.size === 'bigint' ? 500n : 500) }); });
  const got = await new Promise((resolve) => {
    const chunks = [];
    const sock = net.connect({ host: '127.0.0.1', port: s.port }, () => {
      sock.write(`GET /assets/a.mp4 HTTP/1.1\r\nHost: localhost:${s.port}\r\nConnection: keep-alive\r\n\r\n`);
    });
    const timer = setTimeout(() => { sock.destroy(); resolve({ closed: false, wire: Buffer.concat(chunks) }); }, 3000);
    sock.on('data', (c) => chunks.push(c));
    sock.on('close', () => { clearTimeout(timer); resolve({ closed: true, wire: Buffer.concat(chunks) }); });
    sock.on('error', () => {});
  });
  assert.ok(got.closed, 'the server closed the connection within 3 s');
  const split = got.wire.indexOf('\r\n\r\n');
  assert.match(got.wire.subarray(0, split).toString(), /content-length: 1500/i);
  assert.equal(got.wire.length - split - 4, 1000, 'the bytes the file has');
});

test('a start ends at once and leaves the server running, until --stop or its idle limit', async (t) => {
  // a space, Hangul and an equals sign, as a person's folder and a policy may have
  const dir = path.join(tmp(), '사이트 a=b');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>t</title>');
  const stateFile = path.join(path.dirname(dir), '사이트 a=b.server.json');
  t.after(() => stopServer(stateFile));
  const policy = "default-src 'self'; img-src 'self' data:";
  // runServe resolves when the command has exited, so what answers below has outlived it
  const up = await runServe([dir, '--csp', policy]);
  assert.equal(up.code, 0, up.out);
  const { url, pid } = readState(stateFile);
  assert.ok(up.out.includes(`PREVIEW ${url}`), up.out);
  assert.match(up.out, /720분에 스스로 꺼집니다[^]*턴을 끝내세요/);
  const page = await fetch(url);
  assert.deepEqual([page.status, page.headers.get('content-security-policy')], [200, policy]);
  const again = await runServe([dir, '--csp', policy]);
  assert.match(again.out, new RegExp(`already running, pid ${pid}`));
  assert.match((await runServe(['--stop', dir])).out, /^STOP stopped$/m);
  await assert.rejects(fetch(url));
  assert.ok(!fs.existsSync(stateFile));

  assert.equal((await runServe([dir, '--minutes', '0.05'])).code, 0);
  for (let i = 0; i < 200 && fs.existsSync(stateFile); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(!fs.existsSync(stateFile), 'three idle seconds later it is gone, with its record');
  assert.match((await runServe([dir, '--minutes', '0'])).out, /--minutes 는/);
  const none = await runServe([path.join(dir, 'none')]);
  assert.deepEqual([none.code, /not a directory/.test(none.out)], [1, true]);
});
