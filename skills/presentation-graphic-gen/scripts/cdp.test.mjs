// cdp.test.mjs: the browser driver. Browser search (Playwright's folders on every OS), the snap Chromium rules
// (decided by pure functions: no snap is needed to test them), the NUL-framed pipe protocol, the System32 taskkill,
// and, when a browser is found, a real launch over the pipe that opens no debugging port.
// Run: node --test scripts/cdp.test.mjs
import { strict as assert } from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, describe, test } from 'node:test';
import { SKILL } from './build.mjs';
import { findBrowser, isSnap, launch, nulSplitter, playwrightCandidates, scratchBase, seedLocalState, snapBrowser, snapCanRead, snapUnreadable } from './cdp.mjs';

const TMP = mkdtempSync(join(tmpdir(), 'pgg-cdp-test-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const SRC = readFileSync(join(SKILL, 'scripts', 'cdp.mjs'), 'utf8');

test('Playwright chromium: the Intel Mac (chrome-mac-x64) and Apple silicon folders are both searched, newest first', () => {
  const root = join(TMP, 'pw');
  for (const d of ['chromium-1217', 'chromium-1248', 'chromium_headless_shell-1248', 'ffmpeg-1011']) mkdirSync(join(root, d), { recursive: true });
  const mac = playwrightCandidates('darwin', [root]);
  const app = ['Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'];
  assert.ok(mac.includes(join(root, 'chromium-1248', 'chrome-mac-x64', ...app)), 'x64');
  assert.ok(mac.includes(join(root, 'chromium-1248', 'chrome-mac-arm64', ...app)), 'arm64');
  assert.ok(mac.indexOf(join(root, 'chromium-1248', 'chrome-mac-x64', ...app)) < mac.indexOf(join(root, 'chromium-1217', 'chrome-mac-x64', ...app)), 'newest first');
  assert.ok(mac.every((p) => !p.includes('headless_shell') && !p.includes('ffmpeg')));
  assert.ok(playwrightCandidates('win32', [root]).includes(join(root, 'chromium-1248', 'chrome-win64', 'chrome.exe')));
  assert.ok(playwrightCandidates('linux', [root]).includes(join(root, 'chromium-1248', 'chrome-linux64', 'chrome')));
});

test('snap Chromium is recognized by its path, its real path, or a wrapper script that runs /snap/bin', () => {
  assert.equal(isSnap('/snap/bin/chromium', '/usr/bin/snap'), true, '/snap/bin/chromium is a link to /usr/bin/snap');
  assert.equal(isSnap('/usr/bin/chromium', '/snap/chromium/3000/usr/lib/chromium-browser/chrome'), true);
  assert.equal(isSnap('/usr/bin/chromium-browser', '/usr/bin/chromium-browser', '#! /bin/sh\nexec /snap/bin/chromium "$@"\n'), true, "Ubuntu's transitional wrapper");
  assert.equal(isSnap('/usr/bin/google-chrome', '/opt/google/chrome/google-chrome', '#!/bin/bash\nexec -a "$0" "$HERE/chrome" "$@"\n'), false);
  assert.equal(isSnap('/opt/pw/chromium-1217/chrome-linux64/chrome', '/opt/pw/chromium-1217/chrome-linux64/chrome', '\x7fELF'), false);
  assert.equal(snapBrowser('/snap/bin/chromium', 'darwin'), false, 'only Linux has snaps');
  assert.equal(snapBrowser(findBrowser() || process.execPath), false, 'the browser of this test run is not a snap');
});

test('snap Chromium: the profile always goes under ~/snap/chromium/common (a folder the snap can read), never the OS temp folder or a hidden folder', () => {
  const home = join(TMP, 'home');
  assert.equal(scratchBase(false, home, { platform: 'darwin' }), tmpdir());
  const base = scratchBase(true, home);
  assert.equal(base, join(home, 'snap', 'chromium', 'common'), 'also when the snap has never run and the folder does not exist yet');
  assert.equal(snapCanRead(join(base, 'pgg-chrome-x', 'Default'), home), true);
});

test('Linux: a temp folder whose path leaves no room for the socket of the browser in a profile there is not used, /tmp is', { skip: process.platform === 'win32' && 'POSIX only: Windows has no /tmp' }, () => {
  const at = (tmp, platform) => scratchBase(false, TMP, { tmp, platform }), long = `/${'x'.repeat(44)}`; // a profile in it: 63 bytes
  assert.equal(at(long, 'linux'), '/tmp');
  assert.equal(at(`/${'\uac00'.repeat(15)}`, 'linux'), '/tmp', 'the room is counted in bytes');
  assert.equal(at(long.slice(0, -1), 'linux'), long.slice(0, -1), 'a profile of 62 bytes is not too long');
  for (const platform of ['darwin', 'win32']) assert.equal(at(long, platform), long, platform);
});

test('snap Chromium can read non-hidden folders under home only; anything else fails with a sentence that names CHROME', () => {
  const home = join(TMP, 'home');
  assert.equal(snapCanRead(join(home, 'talks', 'deck.html'), home), true);
  assert.equal(snapCanRead(join(home, 'snap', 'chromium', 'common', 'pgg-verify-x', 'frames.html'), home), true);
  assert.equal(snapCanRead(join(home, '.cache', 'deck.html'), home), false, 'hidden folder');
  assert.equal(snapCanRead(join(home, 'talks', '.out', 'deck.html'), home), false, 'hidden folder deeper down');
  assert.equal(snapCanRead(join(tmpdir(), 'deck.html'), home), false, 'the OS temp folder');
  assert.equal(snapCanRead(home, home), false);
  const e = snapUnreadable('/tmp/x/deck.html');
  assert.equal(e.exit, 2);
  assert.match(e.message, /snap Chromium cannot read \/tmp\/x\/deck\.html/);
  assert.match(e.message, /set CHROME to a browser not installed by snap/);
});

test('Windows: the new profile starts with a Local State that answers the blank-password test (each test is a failed sign-in)', () => {
  const win = mkdtempSync(join(TMP, 'seed-win-'));
  assert.equal(seedLocalState(win, 'win32'), true);
  const state = JSON.parse(readFileSync(join(win, 'Local State'), 'utf8'));
  assert.deepEqual(state, { password_manager: { os_password_blank: false, os_password_last_changed: '9223372036854775807' } });
  assert.equal(typeof state.password_manager.os_password_last_changed, 'string', 'Chrome reads this int64 pref from a string');
  assert.throws(() => seedLocalState(win, 'win32'), { code: 'EEXIST' }, 'an existing Local State is never overwritten');
  for (const os of ['linux', 'darwin']) {
    const d = mkdtempSync(join(TMP, `seed-${os}-`));
    assert.equal(seedLocalState(d, os), false);
    assert.deepEqual(readdirSync(d), [], `${os}: the profile stays empty`);
  }
  assert.match(SRC, /scratchDir\(browser, 'pgg-chrome-'\);\n  seedLocalState\(profile\);\n  const args/, 'launch() seeds the profile before the browser starts');
});

test('pipe protocol: NUL-terminated JSON messages, split across chunks or several in one chunk', () => {
  const got = [];
  const feed = nulSplitter((t) => got.push(JSON.parse(t)));
  const a = Buffer.from(JSON.stringify({ id: 1, result: { v: '가나' } }) + '\0' + JSON.stringify({ method: 'x' }) + '\0');
  feed(a.subarray(0, 7)); feed(a.subarray(7, 20)); feed(a.subarray(20));
  feed(Buffer.from(JSON.stringify({ id: 2 }).slice(0, 3))); feed(Buffer.from(JSON.stringify({ id: 2 }).slice(3) + '\0'));
  assert.deepEqual(got, [{ id: 1, result: { v: '가나' } }, { method: 'x' }, { id: 2 }]);
});

test('the driver opens no debugging port and takes taskkill from System32', () => {
  assert.match(SRC, /'--remote-debugging-pipe'/);
  assert.doesNotMatch(SRC, /remote-debugging-port|DevToolsActivePort|new WebSocket/);
  assert.match(SRC, /win32\.join\(process\.env\.SystemRoot \|\| 'C:\\\\Windows', 'System32', 'taskkill\.exe'\)/);
  assert.doesNotMatch(SRC, /execFileSync\(\s*['"]taskkill/);
  assert.match(SRC, /windowsHide: true/);
});

test('a helper reached through a linked folder still runs its command (it once exited 0 and did nothing)', () => {
  const link = join(TMP, 'skill-link');
  symlinkSync(SKILL, link, 'junction'); // a junction on Windows (no admin right needed), a symlink elsewhere
  for (const [file, re] of [['cdp.mjs', /^(browser |no Chrome)/], ['build.mjs', /usage: node scripts\/build\.mjs/]]) {
    const r = spawnSync(process.execPath, [join(link, 'scripts', file)], { encoding: 'utf8' });
    assert.match(r.stdout + r.stderr, re, file);
    assert.notEqual(r.stdout + r.stderr, '');
  }
});

test('every command file can be imported when argv[1] is not a file (node -e): no ENOENT from realpath, nothing runs', () => {
  for (const file of ['apply-fix', 'build', 'cdp', 'check', 'consensus', 'make', 'pptx-edit', 'pptx-video', 'pptx', 'record']) {
    const url = pathToFileURL(join(SKILL, 'scripts', `${file}.mjs`)).href;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(url)})`, 'no-such-file'], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${file}: ${r.stderr}`);
    assert.equal(r.stdout + r.stderr, '', file);
  }
});

// A program that launches a browser (argv[2]), prints { pid, profile } and then runs argv[3] or waits.
const HOLDER = join(TMP, 'holder.mjs');
writeFileSync(HOLDER, `import { launch } from ${JSON.stringify(pathToFileURL(join(SKILL, 'scripts', 'cdp.mjs')).href)};
const b = await launch({ browser: process.argv[2] });
process.stdout.write(JSON.stringify({ pid: b.pid, profile: b.profile }) + '\\n', () => { if (process.argv[3] === 'exit') process.exit(7); });
setInterval(() => {}, 1000);
`);

// Starts HOLDER, calls act(child) once the browser runs, and resolves { code, signal, pid, profile }.
function hold(browser, args, act) {
  return new Promise((done, fail) => {
    const c = spawn(process.execPath, [HOLDER, browser, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    c.stdout.on('data', (d) => { out += d; if (out.endsWith('\n')) act(c); });
    c.on('close', (code, signal) => { try { done({ code, signal, ...JSON.parse(out) }); } catch (e) { fail(e); } });
  });
}

async function goneSoon(pid) {
  for (let k = 0; k < 50; k++) { try { process.kill(pid, 0); await new Promise((r) => setTimeout(r, 100)); } catch { return true; } }
  return false;
}

// Windows cannot send these to a process (kill ends it at once); there the exit test below covers the same clean-up.
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  test(`${sig} while a browser runs: the browser ends, its profile is removed, exit ${code}`, { skip: process.platform === 'win32' && 'POSIX only' }, async () => {
    // a hung browser: it answers the first command and does not end when its pipe closes
    const fake = join(TMP, 'hung-browser.mjs'), exe = join(TMP, 'hung-browser');
    writeFileSync(fake, `import { createReadStream, writeSync } from 'node:fs';
const s = createReadStream(null, { fd: 3 });
s.on('data', () => writeSync(4, JSON.stringify({ id: 1, result: {} }) + '\\0'));
s.on('error', () => {});
setInterval(() => {}, 1000);
`);
    writeFileSync(exe, `#!/bin/sh\nexec "${process.execPath}" "${fake}"\n`, { mode: 0o755 });
    const r = await hold(exe, [], (c) => c.kill(sig));
    try {
      assert.deepEqual([r.code, r.signal], [code, null]);
      assert.equal(await goneSoon(r.pid), true, 'the browser is gone');
      assert.equal(existsSync(r.profile), false, 'the profile folder is removed');
    } finally {
      try { process.kill(r.pid, 'SIGKILL'); } catch { /* gone */ }
      rmSync(r.profile, { recursive: true, force: true });
    }
  });
}

test('a browser that breaks down while it starts: the reason names the signal, at once', { skip: process.platform === 'win32' && 'POSIX only' }, async () => {
  const exe = join(TMP, 'broken-browser');
  const breaksBy = (signal) => writeFileSync(exe, `#!/bin/sh\nkill -${signal} $$\n`, { mode: 0o755 });
  breaksBy('ABRT');
  await assert.rejects(launch({ browser: exe }), /browser did not start: \S+ \(Browser\.getVersion: the browser exited \(SIGABRT\)\)/);
  // timed without a core dump: Linux lets systemd-coredump finish before it tells of the exit, 3 s each on a busy PC
  breaksBy('KILL');
  const from = Date.now();
  for (let i = 0; i < 5; i++) await assert.rejects(launch({ browser: exe }), /browser did not start: \S+ \(Browser\.getVersion: the browser exited \(SIGKILL\)\)/);
  assert.ok(Date.now() - from < 10000, `took ${Date.now() - from} ms`);
});

test('Linux: when /tmp cannot be used either, the reason names the long path', { skip: process.platform !== 'linux' && 'Linux only' }, () => {
  const exe = join(TMP, 'stops-at-once'), temp = join(TMP, 'y'.repeat(80));
  mkdirSync(temp);
  writeFileSync(exe, '#!/bin/sh\nkill -ABRT $$\n', { mode: 0o755 });
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
fs.accessSync = (p) => { throw new Error(p); }; syncBuiltinESMExports();
const { launch } = await import(${JSON.stringify(pathToFileURL(join(SKILL, 'scripts', 'cdp.mjs')).href)});
await launch({ browser: ${JSON.stringify(exe)} }).catch((e) => console.log(e.message));`], { encoding: 'utf8', env: { ...process.env, TMPDIR: temp } });
  assert.match(r.stdout, /exited \(SIGABRT\); the path of the temp folder has more than 62 bytes, set TMPDIR to a shorter one\)/, r.stderr);
  assert.deepEqual(readdirSync(temp), []);
});

// The same signals before the browser has answered, and folders of scratchDir other than a profile. Each program gets its
// own temp folder, which must be empty in the end. The browser stand-in never answers and writes its pid to $STARTED.
const CDP_URL = JSON.stringify(pathToFileURL(join(SKILL, 'scripts', 'cdp.mjs')).href);
const SILENT = join(TMP, 'silent-browser');
writeFileSync(join(TMP, 'silent-browser.mjs'), `import { renameSync, writeFileSync } from 'node:fs';
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => {});
writeFileSync(process.env.STARTED + '.tmp', String(process.pid));
renameSync(process.env.STARTED + '.tmp', process.env.STARTED);
setInterval(() => {}, 1000);
`);
writeFileSync(SILENT, `#!/bin/sh\nexec "${process.execPath}" "${join(TMP, 'silent-browser.mjs')}"\n`, { mode: 0o755 });

// Runs `code` (a module that got launch, scratchDir and SILENT) in its own temp folder, calls act(child) once the file $STARTED is
// there, and resolves { code, signal, temp, pid (what $STARTED holds), left (what stayed in the temp folder) }.
let runs = 0;
async function inOwnTemp(code, act = () => {}) {
  const temp = join(TMP, `temp-${++runs}`), started = join(TMP, `started-${runs}`), file = join(TMP, `program-${runs}.mjs`);
  mkdirSync(temp);
  writeFileSync(file, `import fs from 'node:fs';\nimport { syncBuiltinESMExports } from 'node:module';\nconst SILENT = ${JSON.stringify(SILENT)};\n${code}`);
  const c = spawn(process.execPath, [file], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp, STARTED: started } });
  const ended = new Promise((done) => c.on('close', (status, signal) => done({ code: status, signal })));
  for (const until = Date.now() + 15000; !existsSync(started) && c.exitCode === null && c.signalCode === null && Date.now() < until;) await new Promise((r) => setTimeout(r, 20));
  act(c);
  const end = await ended;
  return { ...end, temp, pid: existsSync(started) ? Number(readFileSync(started, 'utf8')) : null, left: readdirSync(temp) };
}
const posixOnly = { skip: process.platform === 'win32' && 'POSIX only' };

for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  test(`${sig} while the browser is still starting: the browser ends, no folder stays, exit ${code}`, posixOnly, async () => {
    const r = await inOwnTemp(`const { launch } = await import(${CDP_URL});\nawait launch({ browser: SILENT });`, (c) => c.kill(sig));
    try {
      assert.deepEqual([r.code, r.signal, r.left], [code, null, []]);
      assert.equal(await goneSoon(r.pid), true, 'the browser is gone');
    } finally {
      try { process.kill(r.pid, 'SIGKILL'); } catch { /* gone */ }
    }
  });

  test(`${sig} at the moment a folder is made: the handlers are already there, no folder stays, exit ${code}`, posixOnly, async () => {
    const r = await inOwnTemp(`const real = fs.mkdtempSync;
fs.mkdtempSync = (...a) => { const dir = real(...a); process.kill(process.pid, '${sig}'); return dir; };
syncBuiltinESMExports();
const { launch } = await import(${CDP_URL});
await launch({ browser: SILENT });`);
    assert.deepEqual([r.code, r.signal, r.left], [code, null, []]);
    if (r.pid) assert.equal(await goneSoon(r.pid), true, 'the browser is gone');
  });

  test(`${sig} with a folder of scratchDir in use: it is removed, exit ${code}`, posixOnly, async () => {
    const r = await inOwnTemp(`const { scratchDir } = await import(${CDP_URL});
fs.writeFileSync(scratchDir(SILENT, 'pgg-verify-') + '/v1.mp4', 'x');
fs.writeFileSync(process.env.STARTED, '0');
setInterval(() => {}, 1000);`, (c) => c.kill(sig));
    assert.deepEqual([r.code, r.signal, r.left], [code, null, []]);
  });
}

test('an exit while the browser is still starting leaves neither the browser nor a folder', posixOnly, async () => {
  const r = await inOwnTemp(`const { launch, scratchDir } = await import(${CDP_URL});
scratchDir(SILENT, 'pgg-verify-');
launch({ browser: SILENT });
setInterval(() => { if (fs.existsSync(process.env.STARTED)) process.exit(7); }, 20);`);
  assert.deepEqual([r.code, r.left], [7, []]);
  assert.equal(await goneSoon(r.pid), true, 'the browser is gone');
});

// Chrome starts its network service while it starts itself, and that process makes the profile folder when it is missing.
test('a helper process of the browser does not bring the profile back after it was removed', posixOnly, async () => {
  const exe = join(TMP, 'browser-with-helper');
  writeFileSync(exe, `#!/bin/sh
for a in "$@"; do case "$a" in --user-data-dir=*) dir="\${a#*=}";; esac; done
(for i in 1 2 3 4 5 6 7 8 9 10; do sleep 0.1; mkdir -p "$dir"; done) &
exec "${process.execPath}" "${join(TMP, 'silent-browser.mjs')}"
`, { mode: 0o755 });
  const r = await inOwnTemp(`const { launch } = await import(${CDP_URL});\nawait launch({ browser: ${JSON.stringify(exe)} });`, (c) => c.kill('SIGTERM'));
  assert.equal(r.code, 143);
  await new Promise((done) => setTimeout(done, 500));
  assert.deepEqual(readdirSync(r.temp), []);
});

test('an exit removes the folders of scratchDir; removeScratch removes one and takes the handlers off after the last', async () => {
  const r = await inOwnTemp(`const { removeScratch, scratchDir } = await import(${CDP_URL});
const count = () => ['SIGINT', 'SIGTERM', 'SIGHUP', 'exit'].map((e) => process.listenerCount(e)).join();
const before = count();
const [a, b] = [scratchDir(SILENT, 'pgg-a-'), scratchDir(SILENT, 'pgg-b-')];
removeScratch(a);
if (fs.existsSync(a) || !fs.existsSync(b) || count() === before) process.exit(1);
removeScratch(b);
if (fs.existsSync(b) || count() !== before) process.exit(2);
fs.writeFileSync(scratchDir(SILENT, 'pgg-c-') + '/v1.mp4', 'x');
process.exit(7);`);
  assert.deepEqual([r.code, r.left], [7, []]);
});

const BROWSER = findBrowser();
const SKIP = BROWSER ? false : 'no Chrome, Edge or Chromium found (set CHROME to the browser executable); launch test not run';
if (SKIP) process.stdout.write(`# SKIP cdp launch test: ${SKIP}\n`);

describe('launch over the pipe', { skip: SKIP }, () => {
  test('a real browser answers over fd 3 / fd 4, two tabs work, close() ends the process and removes the profile', async () => {
    const events = [];
    const b = await launch({ browser: BROWSER, onEvent: (m, p, sid) => { if (m === 'Runtime.consoleAPICalled') events.push(sid); } });
    let closed = false;
    try {
      assert.match((await b.send('Browser.getVersion')).product, /Chrome|Edg|Chromium/i);
      const p1 = await b.open(null), p2 = await b.open(null);
      assert.notEqual(p1.sessionId, p2.sessionId);
      assert.equal(await p1.eval('1 + 2'), 3);
      await p2.eval('console.log("from tab 2")');
      for (let k = 0; k < 50 && !events.length; k++) await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(events, [p2.sessionId], 'events carry the session of the tab that sent them');
      assert.ok(!existsSync(join(b.profile, 'DevToolsActivePort')), 'no port file: no debugging port is open');
      assert.ok(b.profile.startsWith(join(scratchBase(false), 'pgg-chrome-')), 'not a snap: the profile is in the OS temp folder, or in /tmp when that path is long');
      if (process.platform === 'win32') {
        const state = JSON.parse(readFileSync(join(b.profile, 'Local State'), 'utf8'));
        assert.equal(state.password_manager?.os_password_blank, false, 'the running browser kept the seeded answer');
      }
      b.close();
      closed = true;
      let alive = true;
      for (let k = 0; k < 50 && alive; k++) { try { process.kill(b.pid, 0); await new Promise((r) => setTimeout(r, 100)); } catch { alive = false; } }
      assert.equal(alive, false, 'the browser process is gone after close()');
      assert.ok(!existsSync(b.profile), 'the profile folder is removed');
      await assert.rejects(b.send('Browser.getVersion'), /browser/);
    } finally {
      if (!closed) b.close();
    }
  });

  test('a program that exits without close() leaves neither the browser nor its profile, and keeps its exit code', async () => {
    const r = await hold(BROWSER, ['exit'], () => {});
    assert.equal(r.code, 7);
    assert.equal(await goneSoon(r.pid), true, 'the browser is gone');
    assert.equal(existsSync(r.profile), false, 'the profile folder is removed');
  });

  test('after close() a signal ends the program as before: no handler stays', async () => {
    const before = ['SIGINT', 'SIGTERM', 'SIGHUP', 'exit'].map((e) => process.listenerCount(e));
    const [b1, b2] = await Promise.all([launch({ browser: BROWSER }), launch({ browser: BROWSER })]);
    try {
      b1.close();
      assert.equal(process.listenerCount('SIGINT'), before[0] + 1, 'one handler while a browser still runs');
    } finally {
      b2.close();
    }
    assert.deepEqual(['SIGINT', 'SIGTERM', 'SIGHUP', 'exit'].map((e) => process.listenerCount(e)), before);
  });

  // the browser keeps a socket in its temp folder and stops when the path is too long; ended at once, it leaves that folder
  test('Linux: with a temp folder of a long path too the browser starts, and nothing stays in it', { skip: process.platform !== 'linux' && 'Linux only' }, async (t) => {
    // 50 bytes: the folder itself is short enough for the socket, a profile in it is not
    const middle = mkdtempSync('/tmp/pgg-cdp-middle-'), room = 50 - Buffer.byteLength(middle) - 1;
    t.after(() => rmSync(middle, { recursive: true, force: true }));
    for (const temp of [join(TMP, 'short'), join(middle, 'x'.repeat(room)), join(TMP, 'x'.repeat(80))]) {
      const code = `const { launch } = await import(${CDP_URL}); const b = await launch(); await b.open(null); b.close();`;
      mkdirSync(temp);
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, CHROME: BROWSER, TMPDIR: temp } });
      assert.deepEqual([r.status, r.stderr, readdirSync(temp)], [0, '', []], `${Buffer.byteLength(temp)} bytes`);
    }
  });

  // full Chrome wants a folder for its crash reports there and ends without one (a sandbox, a home that is read only)
  test('Linux: the browser starts where the folder of the settings cannot be written', { skip: process.platform !== 'linux' && 'Linux only' }, async () => {
    const settings = join(TMP, 'settings-is-a-file'), code = `const { launch } = await import(${CDP_URL}); const b = await launch(); await b.open(null); b.close();`;
    writeFileSync(settings, '');
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, CHROME: BROWSER, XDG_CONFIG_HOME: settings } });
    assert.deepEqual([r.status, r.stderr], [0, '']);
  });

  // seen on a busy macOS: once in some hundred starts the browser hangs without a word, and the next one starts
  test('a browser that says nothing is ended and started once more', { skip: process.platform === 'win32' && 'POSIX only: the stand-in is a script', timeout: 120000 }, async (t) => {
    const said = [], stand = join(TMP, 'hangs-first.sh'), first = join(TMP, 'first-pid');
    writeFileSync(stand, `#!/bin/sh\nif [ -e "${first}" ]; then exec "${BROWSER}" "$@"; fi\necho $$ > "${first}"\nexec sleep 300\n`, { mode: 0o755 });
    t.mock.method(process.stderr, 'write', (line) => said.push(line));
    const b2 = await launch({ browser: stand });
    try { assert.equal(await (await b2.open(null)).eval('1 + 1'), 2); } finally { b2.close(); }
    assert.deepEqual(said.filter((l) => l.includes('Browser.getVersion')), [], 'it does not say that it waits on when it ends the browser');
    assert.throws(() => process.kill(Number(readFileSync(first, 'utf8')), 0), { code: 'ESRCH' });
  });

  // a busy PC answers late, a screen capture above all: the wait goes on and says for what; only a page that hangs ends it
  test('a command that answers late is waited for and named, one that never answers ends with an error', { timeout: 120000 }, async (t) => {
    const loops = join(TMP, 'loops.html');
    writeFileSync(loops, '<!doctype html><script>for (;;);</script>');
    const b = await launch({ browser: BROWSER });
    try {
      const page = await b.open(null), hung = await b.open(null), said = [];
      await hung.goto(pathToFileURL(loops).href, { wait: false });
      // from here on the clock of the driver runs 50 times as fast: its 30 s are 0.6 s
      for (const name of ['setTimeout', 'setInterval']) { const real = globalThis[name]; t.mock.method(globalThis, name, (f, ms, ...a) => real(f, ms / 50, ...a)); }
      t.mock.method(process.stderr, 'write', (line) => said.push(line));
      const later = (ms) => `new Promise((r) => setTimeout(() => r(${ms}), ${ms}))`;
      assert.equal(await page.eval(later(1500)), 1500);
      assert.equal(said[0], `cdp: no reply for 30 s to Runtime.evaluate (${later(1500)}), waiting up to 240 s\n`);
      assert.match(said[1], /^cdp: no reply for 60 s to /);
      said.length = 0;
      await assert.rejects(page.eval(later(1500), 60000), /no reply in 60000 ms$/);
      assert.equal(said.length, 1, 'nothing more at the moment the wait ends');
      said.length = 0;
      await assert.rejects(page.eval(later(1500), 10000), /Runtime\.evaluate: no reply in 10000 ms$/, 'a caller with a reply time of its own gets that time');
      assert.deepEqual(said, []);
      await assert.rejects(hung.ready(), /Runtime\.evaluate: no reply in 240000 ms$/, 'not once more for each time it looks');
      assert.equal(said.length, 7, said.join(''));
    } finally {
      b.close();
    }
  });

  test('a program that is not a browser fails to start with the reason (no 60 s wait when it exits)', async () => {
    const t0 = Date.now();
    await assert.rejects(launch({ browser: process.execPath }), /browser did not start: \S.* \(Browser\.getVersion: the browser (exited|pipe broke)/i);
    assert.ok(Date.now() - t0 < 15000, `took ${Date.now() - t0} ms`);
  });
});
