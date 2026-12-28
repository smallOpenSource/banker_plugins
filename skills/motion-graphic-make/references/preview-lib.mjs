/*
 * Shared by serve.mjs and curate.mjs: the local servers of the 3d-intro-build skill (mirrored
 * byte-identical into motion-graphic-make by scripts/sync-adapter.js).
 *
 * - A port the system picks (a preferred one first when asked), bound to loopback by default.
 * - A state file recording { pid, port, requestedPort, host, url, dir }: serve.mjs keeps it beside
 *   the folder it serves, curate.mjs in the project folder, which it does not serve (it serves
 *   listed takes only).
 * - Requests whose Host is a name other than localhost are refused, so a DNS name rebound to this
 *   machine cannot read what is served.
 * - A stop that ends only the process answering on that port with the recorded PID (a whole number
 *   above 1), then waits for the port to close. Nothing is matched by command line (no pkill -f).
 * - Files open before any header goes out, so one that cannot be read gets 403 and the server
 *   stays up, and a download the browser drops closes its file.
 * - An optional Content-Security-Policy header, so a page is checked under the policy it ships with.
 * - A server started as a process of its own, which outlives the command that started it and ends by
 *   itself once nobody has asked it for anything for a while.
 *
 * Runtime: Node >=18 builtins only (node:child_process / node:fs / node:http / node:net / node:path). No shell.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Transform, pipeline } from 'node:stream';

export const LOOPBACK = '127.0.0.1';
// Answers { pid } so a stop can tell this server from another process on the same port.
export const PID_ROUTE = '/__preview/pid';
// As strict as a production site: no inline script or style. The scrub engine fetches its clips
// from its own origin and plays them from blob: URLs.
export const STRICT_CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:",
  "media-src 'self' blob:", "connect-src 'self'", "font-src 'self'", "object-src 'none'",
  "base-uri 'self'", "frame-ancestors 'none'",
].join('; ');

export const MIME = {
  '.html': 'text/html;charset=utf-8', '.css': 'text/css;charset=utf-8', '.js': 'text/javascript;charset=utf-8',
  '.mjs': 'text/javascript;charset=utf-8', '.json': 'application/json;charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.woff2': 'font/woff2',
  // Notes and logs a report links to open as text in the browser instead of downloading.
  '.md': 'text/plain;charset=utf-8', '.txt': 'text/plain;charset=utf-8', '.log': 'text/plain;charset=utf-8', '.jsonl': 'text/plain;charset=utf-8',
};

// `strict` is the policy above; any other text is a policy as written; nothing means no header.
export const cspFrom = (value) => (value ? (value === 'strict' ? STRICT_CSP : String(value)) : null);

export function hostWarning(host) {
  if (!host || [LOOPBACK, 'localhost', '::1'].includes(host)) return null;
  return `주의: ${host} 에 바인드합니다. 같은 네트워크의 기기가 아직 공개하지 않은 산출물을 볼 수 있습니다. 끝나면 --stop 으로 닫으세요.`;
}

// True for a Host header naming this machine as localhost, by an IP address, or by a name the server
// was bound to (`names`); any other DNS name fails, which is what a rebinding attack needs.
export function hostAllowed(hostHeader, names = []) {
  const h = String(hostHeader || '').trim().toLowerCase();
  if (!h) return false;
  if (h.startsWith('[')) return /^\[[0-9a-f:.]+\](:\d+)?$/.test(h);
  const name = h.split(':')[0];
  return name === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || names.map((n) => String(n).toLowerCase()).includes(name);
}

// The request path without its query, or null when its escapes are broken.
export function decodePath(rawUrl) {
  try { return decodeURIComponent(String(rawUrl || '/').split('?')[0]); } catch { return null; }
}

// The file a request path names inside `dir`, or null when the path leaves it.
export function resolveInside(dir, urlPath) {
  const fp = path.normalize(path.join(dir, urlPath));
  return fp === dir || fp.startsWith(dir + path.sep) ? fp : null;
}

export function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...headers, 'Content-Type': 'text/plain;charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(String(body));
}

// Read flags that never wait: a path that has turned into a FIFO opens at once and is then refused.
export const READ_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0);

// An open regular file: { fd, size }, or { status } when there is none (404) or it cannot be read (403).
// With `expect` ({ dev, ino } of the file a check passed, as BigInt), another file at the path is none:
// the path changed between that check and this open. BigInt, since an NTFS file id is 64 bits and a
// Number keeps only 53: two files could read as one.
function openRegular(fp, expect) {
  let fd;
  try { fd = fs.openSync(fp, READ_FLAGS); } catch (e) { return { status: ['ENOENT', 'ENOTDIR', 'EISDIR'].includes(e.code) ? 404 : 403 }; }
  let st = null;
  try { st = fs.fstatSync(fd, { bigint: true }); } catch { /* a status the system cannot give (EIO on a network drive) */ }
  if (st && st.isFile() && sameFile(st, expect)) return { fd, size: Number(st.size) };
  fs.closeSync(fd);
  return { status: st ? 404 : 403 };
}

const sameFile = (st, expect) => !expect || (st.dev === expect.dev && st.ino === expect.ino);

// Sends the bytes `start`..`end` of an open file (what the headers declared, even if the file grows
// meanwhile) and closes it, also when the browser drops the download midway (a pipe would keep the
// file open). Nothing to send closes the file and ends the response.
// A HEAD request gets the headers only: the file is closed unread.
function stream(res, fp, { fd, start, end, head }) {
  if (head || end < start) {
    fs.closeSync(fd);
    return void res.end();
  }
  pipeline(fs.createReadStream(fp, { fd, start, end }), declaredLength(end - start + 1), res, () => {});
}

// Passes the bytes on and fails at the end when they were fewer than the headers declared (the file
// shrank since): the pipeline then destroys the response, which closes the connection. Ended as
// usual, it would leave the browser waiting on a kept-alive connection for bytes that never come.
function declaredLength(want) {
  let sent = 0;
  return new Transform({
    transform(chunk, _enc, done) { sent += chunk.length; done(null, chunk); },
    flush(done) { done(sent < want ? new Error('the file is shorter than its declared length') : null); },
  });
}

// A file, with byte ranges for video (smoother scrubbing). Never cached: a rebuilt page is fresh.
// The file is opened before any header goes out, so one that cannot be read gets 403 instead of
// ending the server. `expect` ({ dev, ino }) names the only file that may go out (404 otherwise).
export function sendFile(req, res, fp, headers = {}, { expect } = {}) {
  const f = openRegular(fp, expect);
  if (f.status) return send(res, f.status, String(f.status), headers);
  f.head = req.method === 'HEAD';
  const type = MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream';
  const base = { ...headers, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const range = type.startsWith('video/') ? /bytes=(\d+)-(\d*)/.exec(req.headers.range || '') : null;
  if (range) return sendRange(res, fp, f, range, base, headers);
  res.writeHead(200, { ...base, 'Content-Length': f.size });
  stream(res, fp, { fd: f.fd, start: 0, end: f.size - 1, head: f.head });
}

function sendRange(res, fp, f, range, base, headers) {
  const start = Number(range[1]);
  const end = Math.min(range[2] ? Number(range[2]) : f.size - 1, f.size - 1);
  if (start >= f.size || start > end) {
    fs.closeSync(f.fd);
    res.writeHead(416, { ...headers, 'Content-Range': `bytes */${f.size}` });
    return void res.end();
  }
  res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${f.size}`, 'Content-Length': end - start + 1 });
  stream(res, fp, { fd: f.fd, start, end, head: f.head });
}

// True when the request was the PID question, which this answers.
export function answersPid(urlPath, res) {
  if (urlPath !== PID_ROUTE) return false;
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ pid: process.pid }));
  return true;
}

// Listens on `port` when given and free, else on a port the system picks. Resolves to the port.
export function listen(server, { host = LOOPBACK, port } = {}) {
  const attempt = (p) => new Promise((resolve, reject) => {
    const onError = (e) => { server.off('listening', onListening); reject(e); };
    const onListening = () => { server.off('error', onError); resolve(server.address().port); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(p, host);
  });
  if (!port) return attempt(0);
  return attempt(port).catch((e) => (e.code === 'EADDRINUSE' ? attempt(0) : Promise.reject(e)));
}

// The address a person opens: localhost for loopback and the wildcard, IPv6 in brackets.
export function urlFor(host, port) {
  if (!host || host === LOOPBACK || host === '0.0.0.0') return `http://localhost:${port}/`;
  if (host === '::' || host === '::1') return `http://[::1]:${port}/`;
  return host.includes(':') ? `http://[${host}]:${port}/` : `http://${host}:${port}/`;
}

// Where a stop asks a server for its PID: the address it was bound to, a wildcard at loopback.
export function askHost(host) {
  if (!host || host === '0.0.0.0') return LOOPBACK;
  return host === '::' ? '::1' : host;
}
/**
 * Whether the server a state file records answers a start that asks for `port`: one that asks no
 * port, the port it listens on, or the port its own start asked for (busy then, so it got another).
 */
export const portMatches = (st, port) => !port || st.port === port || st.requestedPort === port;

// The state file of a server for `dir`: beside the folder, so a deployed folder never carries it.
export const siblingState = (dir) => path.join(path.dirname(dir), `${path.basename(dir)}.server.json`);

// Through a fresh random name opened exclusively, then renamed over the old file: a link at the state
// file's name (one a repository can bring) is replaced, never written through.
export function writeState(file, info) {
  const tmp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(info, null, 2) + '\n', { flag: 'wx' });
  try { fs.renameSync(tmp, file); } catch (e) { removeState(tmp); throw e; }
}

export function readState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// Does what fs.rmSync(file, { force: true }) does. That call ends Node 23, 24.0 to 24.13.0 and 25.0 to 25.3 on Windows
// without a word when the path holds a character outside ASCII (the account's name, say).
export function removeState(file) {
  try { fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}

// Removes a state file if it can. One that cannot be removed (a folder made read-only) stays; the
// next start finds it stale. Stopping and closing go on either way.
function dropState(file) {
  try { removeState(file); } catch { /* left behind */ }
}

// Removes the state file when the process recorded there is this one.
export function forgetSelf(file) {
  if (readState(file)?.pid === process.pid) dropState(file);
}

const NONE = Symbol('none');
// The PID the server on `port` says it has; NONE when nothing listens; null for another program.
function askPid(port, timeoutMs, host) {
  return new Promise((resolve) => {
    const req = http.get({ host: askHost(host), port, path: PID_ROUTE, timeout: timeoutMs, headers: { Host: 'localhost' } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body).pid ?? null); } catch { resolve(null); } });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', (e) => resolve(e.code === 'ECONNREFUSED' ? NONE : null));
  });
}

const portOpen = (port, host) => new Promise((resolve) => {
  const s = net.connect({ host: askHost(host), port }, () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
});

async function waitClosed(port, timeoutMs, host) {
  for (const until = Date.now() + timeoutMs; Date.now() < until;) {
    if (!(await portOpen(port, host))) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return !(await portOpen(port, host));
}

// A PID a state file may name: a whole number above 1 (never a process group, never init).
const validPid = (pid) => Number.isInteger(pid) && pid > 1;

// A host a state file may name: this machine (loopback, a wildcard, an address of its own). A state file
// can come with a repository: its host must not send a request elsewhere, nor pick the PID a signal goes to.
// A record a stop or a start may act on: a PID that is a process id, on this machine.
const recordedHere = (st) => validPid(st.pid) && thisMachine(st.host);

// No host is the default loopback one. A loopback address counts only as an IPv4 address of 127/8: `127.evil.test`
// or `127.256.0.1` is a DNS name, resolved anywhere (a resolver's search domain may answer it).
export function thisMachine(host) {
  if (!host || ['0.0.0.0', '::', '::1', 'localhost'].includes(host) || (net.isIPv4(String(host)) && String(host).startsWith('127.'))) return true;
  return Object.values(os.networkInterfaces()).flat().some((a) => a && a.address === host);
}

/** True when the server a state file records still answers on its port with its PID. */
export async function isRunning(stateFile) {
  const st = readState(stateFile);
  return Boolean(st && st.port) && recordedHere(st) && (await askPid(st.port, 1500, st.host)) === st.pid;
}

export const IDLE_MINUTES = 720;

// The --minutes of a start: how long the server stays without a request.
export function idleMinutes(value) {
  const n = Number(value ?? IDLE_MINUTES);
  if (!(n > 0 && n <= 10_080)) throw new Error('--minutes 는 0보다 크고 10080(7일) 이하인 수입니다');
  return n;
}

/** Calls `quit` once `server` has had no request for `minutes`. The timer keeps no closed server's process alive. */
export function endWhenIdle(server, minutes, quit) {
  const idle = setTimeout(quit, minutes * 60_000).unref();
  server.on('request', () => idle.refresh());
}

// Codex's Linux sandbox ends every process a command started when the command ends: the server would be gone with it.
function insideSandbox() {
  let init = '';
  try { init = fs.readFileSync('/proc/1/cmdline', 'latin1'); } catch { return false; }
  return /^(codex-linux-sandbox|bwrap)$/.test(path.basename(init.split('\0')[0]));
}

const ESCALATE = 'Codex 면 승인 요청(sandbox_permissions: "require_escalated")으로 띄우세요';

/**
 * Runs `script` with `args` and --foreground as a process of its own, and resolves to the state it records in
 * `stateFile` once it answers there. detached is setsid() on Linux and macOS and a process without this console on
 * Windows. It works in the temporary folder: started in the user's folder it would keep Windows from moving or deleting that.
 */
export async function launch(script, args, stateFile) {
  const by = ['node', script, ...args].map((a) => (/^[\w./:=@-]+$/.test(a) ? a : `"${a}"`)).join(' ');
  if (insideSandbox()) throw new Error(`서버를 띄우지 않았습니다. 이 샌드박스는 명령이 끝나면 서버도 끕니다. ${ESCALATE}: ${by}`);
  const child = spawn(process.execPath, [script, ...args, '--foreground'], { cwd: os.tmpdir(), detached: true, stdio: 'ignore', windowsHide: true });
  let ended = false;
  child.once('error', () => { ended = true; });
  child.once('exit', () => { ended = true; });
  child.unref();
  for (const until = Date.now() + 20_000; Date.now() < until && !ended;) {
    if (await isRunning(stateFile)) return readState(stateFile);
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ended) child.kill();
  throw new Error(`서버가 뜨지 않았습니다. 까닭은 ${by} --foreground 로 봅니다(뜨면 멈춰 있으니 끕니다). ${ESCALATE}`);
}

function signal(pid, sig) {
  try { process.kill(pid, sig); } catch { /* already gone */ }
}

// Stops the server a state file records. Result reasons: stopped, no-state, invalid-state (a PID
// that is no process id; the file is left for a person to look at), not-running (the stale record
// is removed), other-process (left alone), still-open.
export async function stopServer(stateFile, { timeoutMs = 3000 } = {}) {
  const st = readState(stateFile);
  if (!st || !st.port) return { stopped: false, reason: 'no-state' };
  if (!recordedHere(st)) return { stopped: false, reason: 'invalid-state' };
  const who = await askPid(st.port, Math.min(timeoutMs, 1500), st.host);
  if (who === NONE) {
    dropState(stateFile);
    return { stopped: false, reason: 'not-running' };
  }
  if (who !== st.pid) return { stopped: false, reason: 'other-process' };
  if (!(await terminate(st, timeoutMs))) return { stopped: false, reason: 'still-open' };
  dropState(stateFile);
  return { stopped: true, reason: 'stopped' };
}

// Ends a server that answered with its PID: SIGTERM, then SIGKILL while its port stays open. True
// once the port is closed.
async function terminate(st, timeoutMs) {
  signal(st.pid, 'SIGTERM');
  if (await waitClosed(st.port, timeoutMs, st.host)) return true;
  signal(st.pid, 'SIGKILL');
  return waitClosed(st.port, timeoutMs, st.host);
}
