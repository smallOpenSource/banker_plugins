// cdp.mjs: minimal headless Chrome / Edge / Chromium driver over the DevTools protocol, no dependencies. The
// protocol runs over the browser's own pipe (--remote-debugging-pipe: Node writes to its fd 3 and reads its fd 4,
// one NUL-terminated JSON message each), so no debugging port is opened that other users of the PC could reach.
// Used by check.mjs, record.mjs, pptx-edit.mjs, pptx.mjs and the tests.
//   const b = await launch();  const p = await b.open(url);  await p.eval('expr');  await p.shot(file);  b.close();
// Browser: env CHROME, else Chrome, Edge, Chromium, then Playwright's chromium cache (Windows, macOS, Linux).
// Each launch uses a fresh profile folder from mkdtemp that close() removes. SIGINT, SIGTERM, SIGHUP and any other exit
// of this program, also while a browser is still starting, close every browser it still has and remove every folder of
// scratchDir (only SIGKILL leaves them behind). On Windows the folder starts with a
// Local State that stops the browser's blank-password sign-in test (each test is a failed sign-in, see seedLocalState).
import { spawn, execFileSync } from 'node:child_process';
import { accessSync, closeSync, constants, existsSync, mkdirSync, mkdtempSync, openSync, readSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeTree } from './remove-tree.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The reply time of one protocol command, unless the caller gives its own. A busy PC takes long, for a screen capture above
// all, so the wait goes on, and stderr says every LATE_MS which command is late.
const LATE_MS = 30000;
export const CMD_MS = 240000;
const noReply = (e) => /: no reply in \d+ ms$/.test(e.message);
/** For .catch() of a question to a page that may still load: false, to ask again. A page that gave no reply hangs. */
export const notYet = (e) => { if (noReply(e)) throw e; return false; };

function playwrightRoots() {
  const roots = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) roots.push(process.env.PLAYWRIGHT_BROWSERS_PATH);
  if (process.platform === 'win32') roots.push(join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'ms-playwright'));
  else if (process.platform === 'darwin') roots.push(join(homedir(), 'Library', 'Caches', 'ms-playwright'));
  else roots.push(join(homedir(), '.cache', 'ms-playwright'));
  return roots;
}

/** Executables in Playwright's chromium-<n> folders, newest first; the folder names follow playwright-core's registry. */
export function playwrightCandidates(platform = process.platform, roots = playwrightRoots()) {
  const tails = {
    win32: [['chrome-win64', 'chrome.exe'], ['chrome-win', 'chrome.exe']],
    darwin: [['chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
      ['chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
      ['chrome-mac', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
      ['chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium']],
    linux: [['chrome-linux64', 'chrome'], ['chrome-linux', 'chrome']],
  }[platform === 'win32' || platform === 'darwin' ? platform : 'linux'];
  const out = [];
  for (const root of roots) {
    let dirs = [];
    try { dirs = readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => +b.split('-')[1] - +a.split('-')[1]); } catch { continue; }
    for (const d of dirs) for (const t of tails) out.push(join(root, d, ...t));
  }
  return out;
}

function onPath(names) {
  const out = [];
  // absolute PATH entries only: a relative one would name a program in whatever folder the helper runs in
  for (const dir of (process.env.PATH || '').split(delimiter)) for (const n of names) if (dir && isAbsolute(dir)) out.push(join(dir, n));
  return out;
}

/** Candidate browser paths in search order (env CHROME first). */
export function browserCandidates() {
  const env = process.env.CHROME ? [resolve(process.env.CHROME)] : [];
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files', pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const la = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
    return env.concat([
      join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'), join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(la, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(la, 'Chromium', 'Application', 'chrome.exe'),
    ], playwrightCandidates());
  }
  if (process.platform === 'darwin') {
    return env.concat([
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', join(homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ], playwrightCandidates());
  }
  return env.concat(onPath(['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'microsoft-edge-stable', 'chromium', 'chromium-browser']),
    ['/opt/google/chrome/chrome', '/snap/bin/chromium'], playwrightCandidates());
}

/** The first browser that exists, or null. A CHROME that names no file is not overridden by a search. */
export function findBrowser() {
  if (process.env.CHROME) return existsSync(process.env.CHROME) ? resolve(process.env.CHROME) : null;
  for (const p of browserCandidates()) if (p && existsSync(p)) return p;
  return null;
}

const KEYS = {
  ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40], Enter: ['Enter', 13], ' ': ['Space', 32], PageDown: ['PageDown', 34],
  ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], PageUp: ['PageUp', 33], Backspace: ['Backspace', 8], b: ['KeyB', 66],
};

// ---------- snap Chromium (Linux) ----------
// A snap browser runs confined: it has its own /tmp and sees only non-hidden folders under the home folder (and
// its own ~/snap/<name>/). /snap/bin/chromium is a link to /usr/bin/snap, and Ubuntu's chromium-browser and
// chromium commands are scripts that run /snap/bin/chromium.

/** True when the browser is a snap: its path, its real path, and the first bytes of the real file. Pure. */
export function isSnap(path, real = path, head = '') {
  const p = String(path), r = String(real);
  return p.startsWith('/snap/') || r.includes('/snap/') || /(^|\/)snap$/.test(r) || (/^#!/.test(head) && /\/snap\/bin\//.test(head));
}

/** isSnap for a browser on this PC (Linux only). */
export function snapBrowser(browser, platform = process.platform) {
  if (platform !== 'linux' || !browser) return false;
  let real = browser, head = '';
  try { real = realpathSync(browser); } catch { /* keep the given path */ }
  try {
    const fd = openSync(real, 'r'), buf = Buffer.alloc(4096);
    try { head = buf.toString('latin1', 0, readSync(fd, buf, 0, buf.length, 0)); } finally { closeSync(fd); }
  } catch { /* unreadable: decided by the paths */ }
  return isSnap(browser, real, head);
}

// Linux: the browser keeps a socket in its temp folder, /org.chromium.Chromium.<6>/SingletonSocket or a longer name, and
// ends itself while it starts when the path has more than the 107 bytes that a socket may have. Measured: 62 bytes work.
const SOCKET_ROOM = 62;
const isLong = (dir, platform = process.platform) => platform === 'linux' && Buffer.byteLength(dir) > SOCKET_ROOM;
const canWrite = (dir) => { try { accessSync(dir, constants.W_OK | constants.X_OK); return true; } catch { return false; } };

/** Where the profile and other files the browser must read go: OS temp, or for a snap ~/snap/chromium/common, the one
 * folder under home a snap Chromium may write (any hidden folder is unreadable to it). scratchDir creates it when the
 * snap has never run; snapd creates its own folders with MkdirAll, so one that already exists is kept. When a profile in
 * the OS temp folder has too long a path to be the temp folder of the browser (browserEnv), /tmp is used. */
export function scratchBase(snap, home = homedir(), { tmp = tmpdir(), platform = process.platform } = {}) {
  if (snap) return join(home, 'snap', 'chromium', 'common');
  return isLong(join(tmp, 'pgg-chrome-XXXXXX'), platform) && canWrite('/tmp') ? '/tmp' : tmp;
}

/** Windows Chrome and Edge (Chromium 153 and later) test a fresh profile's OS account for a blank password with an
 * empty-password LogonUser. Windows counts each test as a failed sign-in (event 4625), so ten launches inside the
 * lockout window lock the user's account (Chromium issue 562403601). A Local State that already holds the answer skips
 * the test: os_password_blank false only means Chrome would ask for the OS password before it shows saved passwords.
 * Written into the new empty profile before the browser starts; other OSes do not run the test. */
export function seedLocalState(profile, platform = process.platform) {
  if (platform !== 'win32') return false;
  const state = { password_manager: { os_password_blank: false, os_password_last_changed: '9223372036854775807' } };
  writeFileSync(join(profile, 'Local State'), JSON.stringify(state), { flag: 'wx' });
  return true;
}

/** A new empty folder in scratchBase. The caller removes it with removeScratch; a signal or an exit before that does too. */
export function scratchDir(browser, prefix) {
  const base = scratchBase(snapBrowser(browser));
  mkdirSync(base, { recursive: true });
  if (!scratch.size) setHandlers('on'); // before the folder is there: a signal without a handler ends the program at once
  try {
    const dir = mkdtempSync(join(base, prefix));
    scratch.set(dir, () => {});
    return dir;
  } finally {
    if (!scratch.size) setHandlers('off');
  }
}

/** Removes a folder of scratchDir. */
export function removeScratch(dir) {
  removeDir(dir);
  if (scratch.delete(dir) && !scratch.size) setHandlers('off');
}

/** Whether a snap browser can read the file: under home, no hidden folder on the way (except ~/snap/chromium/). Pure. */
export function snapCanRead(file, home = homedir()) {
  const rel = relative(home, resolve(file));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return false;
  const parts = rel.split(sep);
  if (parts[0] === 'snap' && parts[1] === 'chromium') return true;
  return !parts.some((x) => x.startsWith('.'));
}

export const snapUnreadable = (file) => Object.assign(new Error(`snap Chromium cannot read ${file}: a snap browser sees only non-hidden folders under your home, not /tmp. `
  + "Put the deck under your home folder, or set CHROME to a browser not installed by snap (Chrome, Edge or Playwright's chromium)"), { exit: 2 });

// ---------- launch ----------
// Windows: taskkill from System32 (a bare name is looked up in the current folder first)
const taskkill = () => win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');

function killTree(proc) {
  if (!proc.pid || proc.exitCode != null || proc.signalCode != null) return;
  try {
    if (process.platform === 'win32') execFileSync(taskkill(), ['/T', '/F', '/PID', String(proc.pid)], { stdio: 'ignore', windowsHide: true });
    else process.kill(-proc.pid, 'SIGKILL'); // its whole group: a helper it has just started would make the profile folder again
  } catch { /* already gone */ }
}

function removeDir(dir) {
  // Windows keeps the profile locked until the last process of the browser is gone, on a busy PC for some seconds
  for (const end = Date.now() + (process.platform === 'win32' ? 15000 : 3000); ;) {
    try { removeTree(dir); } catch { /* locked, retry */ }
    if (!existsSync(dir) || Date.now() >= end) break;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
  }
}

// The folders of scratchDir still in use, each with what to end before it is removed (the browser of a profile). While
// there is one, a signal exits with 128 + its number and the exit ends the browsers, then removes the folders; after the
// last one the handlers go, so signals work as if this file were not loaded.
const SIGNAL_EXIT = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
const scratch = new Map();
const closeAll = () => {
  for (const end of [...scratch.values()]) end();
  for (const dir of [...scratch.keys()]) removeScratch(dir);
};
const onSignal = (sig) => process.exit(SIGNAL_EXIT[sig]);

function setHandlers(how) {
  process[how]('exit', closeAll);
  for (const sig of Object.keys(SIGNAL_EXIT)) process[how](sig, onSignal);
}

/** Splits a byte stream into NUL-terminated messages; feed(chunk) calls onMessage(text) per complete message. */
export function nulSplitter(onMessage) {
  let parts = [];
  return (chunk) => {
    let start = 0;
    for (let i; (i = chunk.indexOf(0, start)) !== -1; start = i + 1) {
      parts.push(chunk.subarray(start, i));
      const text = Buffer.concat(parts).toString('utf8');
      parts = [];
      onMessage(text);
    }
    if (start < chunk.length) parts.push(chunk.subarray(start));
  };
}

/** Says on stderr, every LATE_MS until it is cleared, which command still has no reply and is waited for. */
function sayLate(method, params, ms) {
  const what = params.expression ? `${method} (${params.expression.replace(/\s+/g, ' ').slice(0, 60)})` : method;
  let sec = 0;
  return setInterval(() => {
    sec += LATE_MS / 1000;
    if (sec * 1000 < ms) process.stderr.write(`cdp: no reply for ${sec} s to ${what}, waiting up to ${Math.ceil(ms / 1000)} s\n`);
  }, LATE_MS);
}

/** The protocol over the browser's fd 3 (we write) and fd 4 (we read). */
function pipeTransport(proc, onEvent) {
  const toB = proc.stdio[3], fromB = proc.stdio[4];
  let id = 0, gone = null;
  const pending = new Map();
  const failAll = (why) => { gone = gone || why; for (const p of pending.values()) p.rej(new Error(`${p.method}: ${gone}`)); pending.clear(); };
  fromB.on('data', nulSplitter((text) => {
    const d = JSON.parse(text);
    if (d.id && pending.has(d.id)) {
      const p = pending.get(d.id);
      pending.delete(d.id);
      if (d.error) p.rej(new Error(`${p.method}: ${d.error.message}`)); else p.res(d.result);
    } else if (d.method && onEvent) onEvent(d.method, d.params, d.sessionId);
  }));
  // a browser that breaks down breaks its pipe first: its exit, which says more, comes a moment later
  for (const s of [toB, fromB]) s.on('error', () => { if (!gone) setTimeout(() => failAll('the browser pipe broke'), 1000); });
  proc.on('exit', (code, sig) => failAll(`the browser exited (${sig || code})`));
  proc.on('error', (e) => failAll(`the browser did not run (${e.code || e.message})`));
  const send = (method, params = {}, sessionId, ms = CMD_MS) => new Promise((res, rej) => {
    if (gone) { rej(new Error(`${method}: ${gone}`)); return; }
    const i = ++id, late = sayLate(method, params, ms);
    const end = (done) => (v) => { clearTimeout(t); clearInterval(late); done(v); };
    const p = { method, res: end(res), rej: end(rej) };
    const t = setTimeout(() => { pending.delete(i); p.rej(new Error(`${method}: no reply in ${ms} ms`)); }, ms);
    pending.set(i, p);
    toB.write(JSON.stringify(sessionId ? { id: i, method, params, sessionId } : { id: i, method, params }) + '\0');
  });
  const end = () => { failAll('the browser was closed'); for (const s of [toB, fromB]) { try { s.destroy(); } catch { /* closed */ } } };
  return { send, end };
}

// Linux: what the browser writes beside its profile goes into the profile. One that is ended at once leaves its temp files
// behind, and full Chrome ends when it has no folder for its crash reports (~/.config that cannot be written).
function browserEnv(profile, snap) {
  if (process.platform !== 'linux' || snap) return process.env;
  return { ...process.env, BREAKPAD_DUMP_LOCATION: profile, ...(isLong(profile) ? {} : { TMPDIR: profile }) };
}

function browserArgs(profile, extraArgs) {
  const args = ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--allow-file-access-from-files', '--hide-scrollbars', '--mute-audio', '--window-size=1920,1080', '--force-device-scale-factor=1',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions'];
  if (process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0) args.push('--no-sandbox');
  if (process.platform === 'darwin') args.push('--use-mock-keychain'); // a wait of 10 s for the user's keychain when the browser ends
  return [...args, ...extraArgs, 'about:blank'];
}

/** Opens a tab. init: scripts run before any page script on every load (tests use it to hold document.fonts.ready);
 * dpr: the device pixel ratio the page sees (check.mjs plays the deck at 1.5 as well). */
async function openPage(send, url, options = {}) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await preparePage((method, params = {}) => send(method, params, sessionId), options);
  const page = pageOf(send, { targetId, sessionId });
  if (url) await page.goto(url);
  return page;
}
async function preparePage(send, { width = 1920, height = 1080, dpr = 1, network = false, init = [], media = [] }) {
  for (const domain of ['Runtime', 'Page', 'Log', ...(network ? ['Network'] : [])]) await send(`${domain}.enable`);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  if (media.length) await send('Emulation.setEmulatedMedia', { features: media });
  for (const source of init) await send('Page.addScriptToEvaluateOnNewDocument', { source });
}
const TYPED = { ' ': ' ', Enter: '\r', b: 'b' }; // the keys that write something
function pageOf(send, { targetId, sessionId }) {
  const page = {
    sessionId, targetId,
    // ms: the reply time for an expression that awaits longer than one command (pptx.mjs compareMs)
    async eval(expression, ms) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId, ms);
      if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text) + ' :: ' + expression.slice(0, 100));
      return r.result.value;
    },
    async goto(u, { wait = true } = {}) {
      await send('Page.navigate', { url: u }, sessionId);
      if (wait) await page.ready();
    },
    async ready(ms = 20000) {
      for (let k = 0; k < ms / 100; k++) {
        if (await page.eval("document.documentElement.dataset.ready === '1' && !!window.__deck").catch(notYet)) return;
        await sleep(100);
      }
      throw new Error('page not ready');
    },
    async press(key) {
      const [code, vk] = KEYS[key];
      for (const type of ['keyDown', 'keyUp']) {
        const text = type === 'keyDown' ? TYPED[key] : undefined;
        await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, text }, sessionId);
      }
    },
    async click(x, y) {
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, sessionId);
    },
    async settle(ms = 20000) {
      for (let k = 0; k < ms / 50; k++) { if (!(await page.eval('__deck.animating'))) return true; await sleep(50); }
      return false;
    },
    // PNG screenshot (bytes); clip = { x, y, width, height } in CSS px
    async shot(file, clip) {
      const r = await send('Page.captureScreenshot', clip ? { format: 'png', clip: Object.assign({ scale: 1 }, clip) } : { format: 'png' }, sessionId);
      const bytes = Buffer.from(r.data, 'base64');
      if (file) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, bytes); }
      return bytes;
    },
    close: () => send('Target.closeTarget', { targetId }),
  };
  return page;
}

/** Starts a headless browser. onEvent(method, params, sessionId) receives protocol events; extraArgs are added browser flags.
 * One that says nothing is ended and started again, `again` times: on a busy macOS a start hangs now and then. */
export async function launch({ onEvent, browser = findBrowser(), extraArgs = [], again = 1 } = {}) {
  if (!browser) throw new Error('no Chrome, Edge or Chromium found (set CHROME to the browser executable)');
  browser = resolve(browser);
  const snap = snapBrowser(browser);
  const profile = scratchDir(browser, 'pgg-chrome-');
  seedLocalState(profile);
  const args = browserArgs(profile, extraArgs);
  // detached: a process group of its own, for killTree (on Windows it would only open a console window)
  const env = browserEnv(profile, snap);
  const proc = spawn(browser, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32', env });
  const pipe = pipeTransport(proc, onEvent);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    killTree(proc);
    pipe.end();
    removeScratch(profile);
  };
  scratch.set(profile, close); // no await since scratchDir: a signal is handled only after this
  // a file the snap browser cannot see fails here with the reason, not later as a page that never loads
  const send = (method, params = {}, sessionId, ms) => {
    const url = params && typeof params.url === 'string' ? params.url : '';
    if (snap && /^file:/i.test(url) && (method === 'Page.navigate' || method === 'Target.createTarget')) {
      const file = fileURLToPath(url.split('#')[0]);
      if (!snapCanRead(file)) return Promise.reject(snapUnreadable(file));
    }
    return pipe.send(method, params, sessionId, ms);
  };
  try {
    await pipe.send('Browser.getVersion', {}, undefined, LATE_MS); // no longer: one that hangs while it starts is started again
  } catch (e) {
    close();
    if (again && noReply(e)) return launch({ onEvent, browser, extraArgs, again: again - 1 });
    const long = isLong(env.TMPDIR ?? tmpdir()) ? `; the path of the temp folder has more than ${SOCKET_ROOM} bytes, set TMPDIR to a shorter one` : '';
    throw new Error(`browser did not start: ${browser} (${e.message}${long})`);
  }

  return { send, open: (url, options) => openPage(send, url, options), close, browser, snap, profile, pid: proc.pid };
}

// node scripts/cdp.mjs: prints the browser the gates will use, or says none was found (exit 2)
// real paths on both sides: node runs a script reached through a link (macOS /var is /private/var) by its real path.
// A name realpath cannot read (argv[1] of `node -e`, for one) is compared as given, so importing this file never throws.
const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  const found = findBrowser();
  process.stdout.write(found ? `browser ${found}\n` : 'no Chrome, Edge or Chromium found (set CHROME to the browser executable)\n');
  process.exit(found ? 0 : 2);
}
