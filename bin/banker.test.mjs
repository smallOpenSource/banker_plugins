/*
 * banker.js CLI 유닛테스트 (node:test): telemetry 서브커맨드(US-08, count-default-on) + 비TTY setup 가드(US-6).
 * 카운팅은 opt-in 이 아니라 기본-on(default-on): off 는 opt-out 저장, on 은 opt-out 해제(기본값 복귀).
 * status 는 카운팅(countingActive)·업데이트-체크(noUpdateCheck) 양쪽 상태를 정직하게 표시한다.
 * 블랙박스로 실제 CLI 를 자식프로세스로 실행한다. stdin 은 파이프('' 입력)라 항상 비TTY 이며,
 * 프롬프트/고지 경로는 절대 진입하지 않는다(hang 불가). 인터랙티브 경로는 자식프로세스 없이 본다:
 * 별 물음([y/N], y 와 yes 만 예)과 텔레메트리 투명 고지는 maybeFirstRunPrompts 에 답, 출력, 별 누르기를 주입하고,
 * 끊긴 입력(Ctrl-C, Ctrl-D, 입력 끝)은 askLine 에 가짜 터미널 스트림을 주어 확인한다. 진짜 gh 는 부르지 않는다.
 * XDG_CONFIG_HOME 임시 디렉터리로 실제 config 격리.
 * 파일명이 .test.mjs 라 package.json files[] 의 test 제외 글롭으로 배포에서 빠진다.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { pwshVars } from '../scripts/test-fixtures/pwsh-env.mjs';

// banker.js 는 require.main 가드가 있어 import 해도 main 이 안 돈다. 노출한 함수는 모두 주입으로 시험한다.
const { starRepo, askLine, maybeFirstRunPrompts } = createRequire(import.meta.url)('./banker.js');

const BANKER = fileURLToPath(new URL('./banker.js', import.meta.url));

function withXdg(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banker-cli-'));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function run(args, dir, extraEnv = {}) {
  // CLAUDE_CONFIG_DIR: setup --claude reads installed_plugins.json there (retired plugins), never the developer's.
  const env = { ...process.env, XDG_CONFIG_HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, 'claude-config') };
  // The developer's own opt-outs would turn the default-state tests red; each test passes the ones it wants.
  for (const k of ['BANKER_NO_TELEMETRY', 'BANKER_NO_UPDATE_CHECK', 'BANKER_TELEMETRY_ENDPOINT']) delete env[k];
  Object.assign(env, extraEnv);
  // input:'' -> stdin is a closed pipe (never a TTY); timeout guards against any accidental hang.
  const r = spawnSync(process.execPath, [BANKER, ...args], { encoding: 'utf8', input: '', env, timeout: 20000 });
  return { out: `${r.stdout || ''}${r.stderr || ''}`, code: r.status, r };
}
const cfgPath = (dir) => path.join(dir, 'banker', 'config.json');
const readCfg = (dir) => JSON.parse(fs.readFileSync(cfgPath(dir), 'utf8'));
const updateCachePath = (dir) => path.join(dir, 'banker', 'update-check.json');
const writeUpdateCacheFixture = (dir, obj) => {
  fs.mkdirSync(path.join(dir, 'banker'), { recursive: true });
  fs.writeFileSync(updateCachePath(dir), JSON.stringify(obj));
};

test('telemetry status 기본값: 카운팅 enabled(내장 기본 엔드포인트) · opt-out 미적용 · 업데이트체크 캐시 없음', () => withXdg((dir) => {
  const { out, code } = run(['telemetry', 'status'], dir);
  assert.strictEqual(code, 0);
  assert.match(out, /엔드포인트 설정: 설정됨/);
  assert.match(out, /opt-out\(BANKER_NO_TELEMETRY\): 미적용/);
  assert.match(out, /opt-out\(config\.telemetry=false\): 미적용/);
  assert.match(out, /실효 상태\(effective\): enabled/);
  assert.match(out, /opt-out\(BANKER_NO_UPDATE_CHECK\/config\.updateCheck=false\): 미적용/);
  assert.match(out, /마지막 체크: 없음/);
  assert.match(out, /캐시된 최신 버전: 없음/);
  assert.ok(!fs.existsSync(cfgPath(dir)), 'status 는 read-only: config 를 만들지 않는다');
}));

test('status: config.telemetry=false 가 카운팅 opt-out 을 정직히 반영', () => withXdg((dir) => {
  run(['telemetry', 'off'], dir);
  const { out } = run(['telemetry', 'status'], dir, { BANKER_TELEMETRY_ENDPOINT: 'https://env.test/c' });
  assert.match(out, /opt-out\(config\.telemetry=false\): 적용됨/);
  assert.match(out, /실효 상태\(effective\): disabled/);
}));

test('status: BANKER_NO_UPDATE_CHECK opt-out 을 정직히 반영', () => withXdg((dir) => {
  const { out } = run(['telemetry', 'status'], dir, { BANKER_NO_UPDATE_CHECK: '1' });
  assert.match(out, /opt-out\(BANKER_NO_UPDATE_CHECK\/config\.updateCheck=false\): 적용됨/);
}));

test('status: 업데이트-체크 캐시 반영 (마지막 체크 시각 · 캐시 latest vs 설치버전 · 업데이트 있음)', () => withXdg((dir) => {
  const checkedAt = 1700000000000;
  writeUpdateCacheFixture(dir, { latest: '999.0.0', checkedAt });
  const { out } = run(['telemetry', 'status'], dir);
  assert.ok(out.includes(new Date(checkedAt).toISOString()), '마지막 체크 시각이 ISO 로 출력되어야 한다');
  assert.match(out, /캐시된 최신 버전: 999\.0\.0/);
  assert.match(out, /업데이트 있음/);
}));

test('status: 지금보다 뒤의 시도 시각은 하루를 쉰다고 하지 않고 다음 세션에 다시 시도한다고 한다', () => withXdg((dir) => {
  const triedAt = Date.now() + 10 * 24 * 3600000;                           // 시계를 되돌린 PC
  writeUpdateCacheFixture(dir, { triedAt });
  const { out, code } = run(['telemetry', 'status'], dir);
  assert.equal(code, 0);
  assert.match(out, /마지막 시도: [^\n]*\(실패\. 시각이 지금보다 뒤라 다음 세션 시작에 다시 시도합니다\)/, out);
  assert.doesNotMatch(out, /그 뒤 24시간은 다시 시도하지 않습니다/, out);
}));

test('status: 마지막으로 실패한 시도는 마지막 체크와 따로 보인다', () => withXdg((dir) => {
  const checkedAt = 1700000000000;
  const triedAt = checkedAt + 3600000;
  writeUpdateCacheFixture(dir, { latest: '999.0.0', checkedAt, triedAt });
  const { out, code } = run(['telemetry', 'status'], dir);
  assert.equal(code, 0);
  assert.ok(out.includes(`마지막 시도: ${new Date(triedAt).toISOString()}`), out);
  assert.match(out, /마지막 시도: [^\n]*실패/);
  writeUpdateCacheFixture(dir, { latest: '999.0.0', checkedAt: triedAt + 1, triedAt });
  assert.doesNotMatch(run(['telemetry', 'status'], dir).out, /마지막 시도:/, '그 뒤에 성공했으면 보이지 않는다');
  writeUpdateCacheFixture(dir, { checkedAt: 1e20, triedAt: 8.64e15 + 1 });     // 날짜로 바꿀 수 없는 값
  assert.equal(run(['telemetry', 'status'], dir).code, 0, '깨진 시각에도 멈추지 않는다');
  writeUpdateCacheFixture(dir, { triedAt });                                // 확인에 성공한 적이 없는 캐시
  const tried = run(['telemetry', 'status'], dir).out;
  assert.match(tried, /비교 불가 \(확인에 성공한 적이 없어 최신 버전 정보 없음\)/, tried);
  assert.doesNotMatch(tried, /캐시 없음 또는 malformed/, '캐시는 있고 깨지지 않았다');
  writeUpdateCacheFixture(dir, null);                                       // 객체가 아닌 JSON
  assert.equal(run(['telemetry', 'status'], dir).code, 0, 'null 캐시에도 멈추지 않는다');
}));

test('status: 업데이트-체크 캐시 자리가 FIFO 여도 기다리지 않는다', { skip: process.platform === 'win32' && 'Windows 에는 FIFO 가 없다' }, () => withXdg((dir) => {
  fs.mkdirSync(path.join(dir, 'banker'), { recursive: true });
  assert.strictEqual(spawnSync('mkfifo', [updateCachePath(dir)]).status, 0, 'mkfifo');
  const { out, code, r } = run(['telemetry', 'status'], dir);
  assert.strictEqual(r.signal, null, '명령이 스스로 끝났다');
  assert.strictEqual(code, 0);
  assert.match(out, /비교 불가/, '캐시를 읽지 못하면 비교하지 않는다');
}));

test('telemetry on (기본 상태) -> opt-out 해제 확인 (내장 기본 엔드포인트라 미설정 안내 없음)', () => withXdg((dir) => {
  const { out, code } = run(['telemetry', 'on'], dir);
  assert.strictEqual(code, 0);
  assert.strictEqual(readCfg(dir).telemetry, undefined);
  assert.match(out, /해제했습니다 \(on\)/);
  assert.ok(!/엔드포인트가 설정되어 있지 않아/.test(out), '내장 기본 엔드포인트가 있으므로 미설정 안내는 출력하지 않는다');
}));

test('telemetry off -> config telemetry:false (opt-out)', () => withXdg((dir) => {
  run(['telemetry', 'on'], dir);
  const { out } = run(['telemetry', 'off'], dir);
  assert.strictEqual(readCfg(dir).telemetry, false);
  assert.match(out, /껐습니다 \(off\)/);
}));

test('telemetry on 은 기존 config 키를 보존하며 opt-out 을 해제한다 (spread merge)', () => withXdg((dir) => {
  fs.mkdirSync(path.join(dir, 'banker'), { recursive: true });
  fs.writeFileSync(cfgPath(dir), JSON.stringify({ endpoint: 'https://keep.test/c', foo: 1, telemetry: false }));
  run(['telemetry', 'on'], dir);
  assert.deepStrictEqual(readCfg(dir), { endpoint: 'https://keep.test/c', foo: 1 });
}));

test('status: opt-out 해제 + 엔드포인트(env) 설정 시 effective enabled', () => withXdg((dir) => {
  run(['telemetry', 'on'], dir);
  const { out } = run(['telemetry', 'status'], dir, { BANKER_TELEMETRY_ENDPOINT: 'https://env.test/c' });
  assert.match(out, /엔드포인트 설정: 설정됨/);
  assert.match(out, /실효 상태\(effective\): enabled/);
}));

test('status: BANKER_NO_TELEMETRY opt-out 이 실효를 disabled 로 강제', () => withXdg((dir) => {
  run(['telemetry', 'on'], dir);
  const { out } = run(['telemetry', 'status'], dir, {
    BANKER_TELEMETRY_ENDPOINT: 'https://env.test/c', BANKER_NO_TELEMETRY: '1',
  });
  assert.match(out, /opt-out\(BANKER_NO_TELEMETRY\): 적용됨/);
  assert.match(out, /실효 상태\(effective\): disabled/);
}));

test('알 수 없는/누락 하위명령 -> 사용법 출력', () => withXdg((dir) => {
  assert.match(run(['telemetry', 'bogus'], dir).out, /Usage: banker telemetry <on\|off\|status>/);
  assert.match(run(['telemetry'], dir).out, /Usage: banker telemetry <on\|off\|status>/);
}));

test('비TTY setup --claude --dry-run: hang·프롬프트·고지·persist 없이 done', () => withXdg((dir) => {
  const { out, code } = run(['setup', '--claude', '--dry-run'], dir);
  assert.strictEqual(code, 0);
  assert.match(out, /done\./);
  assert.ok(!/GitHub 별/.test(out) && !/익명 사용량 카운트/.test(out), '비TTY 는 프롬프트·고지 금지');
  assert.ok(!fs.existsSync(cfgPath(dir)), '비TTY/dry-run 은 config 를 쓰지 않는다');
}));

test('비TTY setup --codex --scope project --dry-run: config 미기록', () => withXdg((dir) => {
  const { out, code } = run(['setup', '--codex', '--scope', 'project', '--dry-run'], dir);
  assert.strictEqual(code, 0);
  assert.match(out, /done\./);
  assert.ok(!fs.existsSync(cfgPath(dir)), '비TTY/dry-run 은 config 를 쓰지 않는다');
}));

test('help 에 telemetry 서브커맨드가 문서화됨', () => withXdg((dir) => {
  assert.match(run(['help'], dir).out, /banker telemetry <on\|off\|status>/);
}));

// ---- starRepo (y = 실제 GitHub star; gh CLI 인증 사용) ----

test('starRepo: gh 미설치면 {ok:false} + PUT 시도 안 함', () => {
  const seen = [];
  const spawn = (_cmd, args) => { seen.push(args.join(' ')); return { error: new Error('ENOENT'), status: null }; };
  const r = starRepo(spawn);
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /gh CLI 없음/);
  assert.strictEqual(seen.length, 1, 'gh --version 만 시도(star PUT 없음)');
  assert.match(seen[0], /--version/);
});

test('starRepo: gh 있고 PUT 성공이면 {ok:true} + 올바른 star 엔드포인트', () => {
  const seen = [];
  const spawn = (_cmd, args) => { seen.push(args); return { status: 0 }; };
  const r = starRepo(spawn);
  assert.strictEqual(r.ok, true);
  const put = seen.find((a) => a.includes('PUT'));
  assert.ok(put, 'PUT 요청이 있었다');
  assert.ok(put.join(' ').includes('/user/starred/smallOpenSource/banker_plugins'), 'star API 경로 정확');
});

test('starRepo: PUT 실패(status!=0)면 {ok:false, reason=stderr 첫 줄}', () => {
  const spawn = (_cmd, args) => (args.includes('--version') ? { status: 0 } : { status: 1, stderr: 'gh: HTTP 401: Bad credentials\n(더 있음)' });
  const r = starRepo(spawn);
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /401|Bad credentials/);
  assert.ok(!/\n/.test(r.reason), 'reason 은 첫 줄만');
});

test('starRepo: PUT 단계 error(타임아웃 등)면 {ok:false, reason=error.message}', () => {
  const spawn = (_cmd, args) => (args.includes('--version') ? { status: 0 } : { error: new Error('ETIMEDOUT') });
  const r = starRepo(spawn);
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /ETIMEDOUT/);
});

test('starRepo: PUT non-zero 인데 stderr 없으면 reason=`gh exited N`', () => {
  const spawn = (_cmd, args) => (args.includes('--version') ? { status: 0 } : { status: 7, stderr: '', stdout: '' });
  const r = starRepo(spawn);
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /gh exited 7/);
});

// ---- 첫 대화형 setup 의 별 물음과 텔레메트리 고지 ----

// maybeFirstRunPrompts 를 메모리 설정으로 돌린다. gh 는 starRepo 에 가짜 spawn 을 넣어 부른 명령만 적는다.
async function firstRun(answer, { a = {}, cfg = {}, isTTY = true, gh = () => ({ status: 0 }) } = {}) {
  const seen = { asked: [], gh: [], out: [], writes: [] };
  let stored = cfg;
  await maybeFirstRunPrompts({ claude: false, codex: true, dryRun: false, ...a }, {
    isTTY,
    ask: async (question) => { seen.asked.push(question); return answer; },
    out: (line) => seen.out.push(line),
    star: () => starRepo((cmd, args) => { seen.gh.push([cmd, ...args].join(' ')); return gh(args, seen); }),
    loadConfig: async () => ({ readConfig: () => ({ ...stored }), writeConfig: (obj) => { seen.writes.push(obj); stored = obj; return true; } }),
  });
  return { ...seen, out: seen.out.join('\n') };
}
const STAR_PUT = 'gh api -X PUT /user/starred/smallOpenSource/banker_plugins';

test('별 물음: [y/N] 이고 y 를 입력하면 로그인된 gh 계정으로 누른다고 알린다', async () => {
  const { asked } = await firstRun('');
  assert.deepEqual(asked, ['GitHub 별(star)로 banker 를 응원하시겠어요? y 를 입력하면 로그인된 gh 계정으로 별을 누릅니다. [y/N] ']);
});

for (const answer of ['y', 'Y', 'yes', 'YES', 'Yes', '  y  ', '\tyes ']) {
  test(`별 물음: ${JSON.stringify(answer)} 는 예. gh 로 별을 한 번 누르고 물었음을 적는다`, async () => {
    const r = await firstRun(answer);
    assert.deepEqual(r.gh, ['gh --version', STAR_PUT]);
    assert.match(r.out, /GitHub 별을 눌렀습니다/);
    assert.deepEqual(r.writes, [{ promptedStarV1: true }]);
  });
}

// null 은 답 없이 끊긴 입력(Ctrl-C, Ctrl-D, 입력 끝)에 askLine 이 주는 값.
for (const answer of ['', '   ', 'n', 'N', 'no', 'ye', 'yy', 'yes please', 'y n', 'ok', '1', '예', 'ㅛ', null]) {
  test(`별 물음: ${JSON.stringify(answer)} 는 아니오. gh 를 한 번도 부르지 않고 물었음을 적는다`, async () => {
    const r = await firstRun(answer);
    assert.equal(r.asked.length, 1);
    assert.deepEqual(r.gh, []);
    assert.equal(r.out, '');
    assert.deepEqual(r.writes, [{ promptedStarV1: true }]);
  });
}

test('별 물음: y 인데 gh 가 실패하면 이유와 저장소 주소를 보이고 물었음을 적는다', async () => {
  const r = await firstRun('y', { gh: () => ({ error: new Error('ENOENT'), status: null }) });
  assert.deepEqual(r.gh, ['gh --version']);
  assert.match(r.out, /자동으로 누르지 못했습니다\(gh CLI 없음\)/);
  assert.match(r.out, /https:\/\/github\.com\/smallOpenSource\/banker_plugins/);
  assert.deepEqual(r.writes, [{ promptedStarV1: true }]);
});

// gh 가 도는 동안 setup 이 끊길 수 있다(터미널을 닫는 등). 그때 이미 적혀 있어야 다음 실행에서 또 묻지 않는다.
test('별 물음: gh 를 부르기 전에 물었음을 적는다', async () => {
  const atCall = [];
  await firstRun('y', { gh: (_args, seen) => { atCall.push([...seen.writes]); return { status: 0 }; } });
  assert.deepEqual(atCall, [[{ promptedStarV1: true }], [{ promptedStarV1: true }]]);
});

test('별 물음: gh 가 도는 동안만 SIGINT 를 받아 두고, 끝나면(던져도) 신호 처리를 남기지 않는다', async () => {
  const before = process.listeners('SIGINT');
  const held = [];
  await firstRun('y', { gh: () => { held.push(process.listeners('SIGINT').length - before.length); return { status: 0 }; } });
  assert.deepEqual(held, [1, 1]);
  assert.deepEqual(process.listeners('SIGINT'), before);
  await assert.rejects(maybeFirstRunPrompts({ claude: false, dryRun: false }, {
    isTTY: true, ask: async () => 'y', out: () => {}, star: () => { throw new Error('star'); },
    loadConfig: async () => ({ readConfig: () => ({}), writeConfig: () => true }),
  }), /star/);
  assert.deepEqual(process.listeners('SIGINT'), before);
});

test('별 물음: Ctrl-C 로 끝난 gh 는 없는 것이 아니라 멈춘 것으로 알리고, 다음 gh 를 부르지 않는다', async () => {
  const stopped = { status: null, signal: 'SIGINT' };
  const first = await firstRun('y', { gh: () => stopped });
  assert.deepEqual(first.gh, ['gh --version']);
  assert.match(first.out, /자동으로 누르지 못했습니다\(Ctrl-C 로 멈춤\)/);
  const second = await firstRun('y', { gh: (args) => (args.includes('--version') ? { status: 0 } : stopped) });
  assert.match(second.out, /자동으로 누르지 못했습니다\(Ctrl-C 로 멈춤\)/);
});

// gh 자리에는 잠만 자는 node 를 둔다. 잠들면 ready 파일을 쓴다: Windows 에서는 상속한 출력이 있으면 자식이 콘솔을 함께
// 쓰게 되므로, starRepo 가 준 옵션(출력 포함)을 바꾸지 않아야 진짜 gh 와 같다.
const interruptedSetup = (stage, ready) => `
  const cp = require('node:child_process');
  const { starRepo, maybeFirstRunPrompts } = require(${JSON.stringify(BANKER)});
  const out = (line) => process.stdout.write(line + '\\n');
  const sleeper = 'require("node:fs").writeFileSync(process.argv[1], ""); setTimeout(() => {}, 20000)';
  const gh = (_cmd, args, opts) => ((args.includes('--version') ? 'version' : 'put') === ${JSON.stringify(stage)}
    ? cp.spawnSync(process.execPath, ['-e', sleeper, ${JSON.stringify(ready)}], opts)
    : { status: 0 });
  let cfg = {};
  maybeFirstRunPrompts({ claude: true, dryRun: false }, {
    isTTY: true, ask: async () => 'y', out, star: () => starRepo(gh),
    loadConfig: async () => ({ readConfig: () => cfg, writeConfig: (c) => { cfg = c; return true; } }),
  }).then(() => out('done. ' + JSON.stringify(cfg)));`;

// 터미널의 Ctrl-C 처럼 프로세스 묶음 전체에 SIGINT 를 준다.
async function pressCtrlCPosix(script, ready) {
  const child = spawn(process.execPath, [script], { detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
  let text = '';
  child.stdout.on('data', (chunk) => { text += chunk; });
  const ended = new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal })));
  for (const until = Date.now() + 15000; !fs.existsSync(ready) && child.exitCode === null && Date.now() < until;) await new Promise((r) => setTimeout(r, 20));
  assert.ok(fs.existsSync(ready), `gh 자리의 node 가 돎: ${text}`);
  const at = Date.now();
  process.kill(-child.pid, 'SIGINT');
  const { code, signal } = await ended;
  return { code: signal || code, ms: Date.now() - at, text };
}

// Windows 의 Ctrl-C 는 콘솔에 붙은 모든 프로세스가 받는다. 새 콘솔에서 도는 PowerShell 이 setup 을 띄우고 그 콘솔에 Ctrl-C 를 보낸다.
const CTRL_C_PS1 = `param($Node, $Script, $Ready, $Out)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class Con {
  public delegate bool Handler(uint type);
  [DllImport("kernel32")] public static extern bool SetConsoleCtrlHandler(Handler h, bool add);
  [DllImport("kernel32")] public static extern bool GenerateConsoleCtrlEvent(uint type, uint group);
  static Handler keep = delegate(uint type) { return true; };
  public static void Survive() { SetConsoleCtrlHandler(null, false); SetConsoleCtrlHandler(keep, true); }
}
'@
[Con]::Survive()
$p = Start-Process -FilePath $Node -ArgumentList ('"' + $Script + '"') -NoNewWindow -PassThru -RedirectStandardOutput $Out
$null = $p.Handle
$until = (Get-Date).AddSeconds(20)
while (-not (Test-Path -LiteralPath $Ready) -and -not $p.HasExited -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 20 }
$at = [Diagnostics.Stopwatch]::StartNew()
$sent = [Con]::GenerateConsoleCtrlEvent(0, 0)
$p.WaitForExit()
"$sent $($p.ExitCode) $($at.ElapsedMilliseconds)"
`;
function pressCtrlCWindows(script, ready, dir) {
  const ps1 = path.join(dir, 'ctrl-c.ps1');
  const outFile = path.join(dir, 'out.txt');
  fs.writeFileSync(ps1, CTRL_C_PS1);
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // windowsHide 와 파이프만 쓴 출력이면 자식이 창 없는 새 콘솔을 가져, 시험을 돌리는 콘솔에는 Ctrl-C 가 가지 않는다.
  const r = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1, process.execPath, script, ready, outFile],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 90000, env: { ...process.env, HOME: dir, USERPROFILE: dir, ...pwshVars(dir) } });
  const m = /^True (-?\d+) (\d+)\s*$/m.exec(r.stdout);
  assert.ok(m && fs.existsSync(ready), `Ctrl-C 를 보냄: ${r.stdout}${r.stderr}`);
  return { code: Number(m[1]), ms: Number(m[2]), text: fs.readFileSync(outFile, 'utf8') };
}

for (const stage of ['version', 'put']) {
  test(`별 물음: gh 가 도는 동안(${stage}) Ctrl-C 를 누르면 바로 텔레메트리 고지와 done. 까지 간다`, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banker-ctrl-c-'));
    try {
      const [script, ready] = [path.join(dir, 'setup.cjs'), path.join(dir, 'ready')];
      fs.writeFileSync(script, interruptedSetup(stage, ready));
      const r = await (process.platform === 'win32' ? pressCtrlCWindows : pressCtrlCPosix)(script, ready, dir);
      assert.equal(r.code, 0, r.text);
      assert.match(r.text, /Ctrl-C 로 멈춤[\s\S]*익명 사용량 카운트[\s\S]*done\. \{"promptedStarV1":true,"promptedTelemetryV2":true\}/);
      assert.ok(r.ms < 2500, `gh 의 시간 제한(3초, 10초)을 기다리지 않음: ${r.ms} ms`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('첫 실행: 끊긴 입력 뒤에도 --claude 의 텔레메트리 고지가 나오고 두 키를 적는다', async () => {
  const r = await firstRun(null, { a: { claude: true } });
  assert.match(r.out, /익명 사용량 카운트를 기본 수집합니다/);
  assert.match(r.out, /banker telemetry off/);
  assert.deepEqual(r.gh, []);
  assert.deepEqual(r.writes, [{ promptedStarV1: true }, { promptedStarV1: true, promptedTelemetryV2: true }]);
});

test('첫 실행: promptedStarV1 이 true 면 다시 묻지 않는다. 고지만 남았으면 고지만 한다', async () => {
  const done = await firstRun('y', { cfg: { promptedStarV1: true } });
  assert.deepEqual(done, { asked: [], gh: [], out: '', writes: [] });
  const notice = await firstRun('y', { a: { claude: true }, cfg: { promptedStarV1: true } });
  assert.deepEqual([notice.asked, notice.gh], [[], []]);
  assert.match(notice.out, /익명 사용량 카운트/);
  assert.deepEqual(notice.writes, [{ promptedStarV1: true, promptedTelemetryV2: true }]);
});

test('첫 실행: 비대화형과 dry-run 은 묻지도 적지도 않는다', async () => {
  const none = { asked: [], gh: [], out: '', writes: [] };
  assert.deepEqual(await firstRun('y', { a: { claude: true }, isTTY: false }), none);
  assert.deepEqual(await firstRun('y', { a: { claude: true, dryRun: true } }), none);
});

// 답을 기다리는 동안 다른 프로세스가 config.json 을 바꿈. 실제 파일과 실제 `banker telemetry off` 로 본다.
test('첫 실행: 답을 기다리는 동안 다른 프로세스가 바꾼 설정을 덮어쓰지 않는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banker-cli-'));
  const before = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = dir;
  try {
    fs.mkdirSync(path.dirname(cfgPath(dir)), { recursive: true });
    fs.writeFileSync(cfgPath(dir), JSON.stringify({ updateCheck: false }));
    await maybeFirstRunPrompts({ claude: true, dryRun: false }, {
      isTTY: true,
      ask: async () => { assert.equal(run(['telemetry', 'off'], dir).code, 0); return ''; },
      out: () => {},
      star: () => assert.fail('엔터에 별을 누름'),
    });
    assert.deepEqual(readCfg(dir), { updateCheck: false, telemetry: false, promptedStarV1: true, promptedTelemetryV2: true });
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = before;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// askLine 을 가짜 터미널로 돌린다. 답이 안 오면 시험이 멈추지 않고 'no answer' 로 끝난다.
async function askWith(act, { terminal = true } = {}) {
  const input = Object.assign(new PassThrough(), { isTTY: true, raw: [], setRawMode(on) { this.raw.push(on); } });
  const output = Object.assign(new PassThrough(), { isTTY: terminal, columns: 80 });
  const listeners = process.listeners('SIGINT');
  const pending = askLine('Q? [y/N] ', input, output);
  act(input, process.listeners('SIGINT').filter((l) => !listeners.includes(l)));
  let timer;
  const answer = await Promise.race([pending, new Promise((res) => { timer = setTimeout(res, 3000, 'no answer'); })]);
  clearTimeout(timer);
  assert.deepEqual(process.listeners('SIGINT'), listeners, '신호 처리를 남기지 않음');
  return { answer, raw: input.raw, out: String(output.read() || '') };
}

test('askLine: 엔터까지의 글을 그대로 주고 터미널을 원래 상태로 돌린다', async () => {
  const typed = await askWith((input) => input.write(' Yes \r'));
  assert.equal(typed.answer, ' Yes ');
  assert.deepEqual(typed.raw, [true, false]);
  assert.equal((await askWith((input) => input.write('\r'))).answer, '');
});

for (const [name, act] of [['Ctrl-C', (input) => input.write('\x03')], ['Ctrl-D', (input) => input.write('\x04')], ['입력 끝', (input) => input.end()], ['y 를 치다 만 Ctrl-C', (input) => input.write('y\x03')]]) {
  test(`askLine: 답 없음(null) - ${name}. 줄을 바꾸고 터미널을 원래 상태로 돌린다`, async () => {
    const r = await askWith(act);
    assert.equal(r.answer, null);
    assert.deepEqual(r.raw, [true, false]);
    assert.match(r.out, /\n$/);
  });
}

// 출력을 파일이나 파이프로 보내면 readline 이 터미널 모드가 아니라 Ctrl-C 가 글자가 아닌 SIGINT 로 온다.
test('askLine: 출력이 터미널이 아닐 때의 SIGINT 도 답 없음(null)', async () => {
  const r = await askWith((_input, added) => { assert.equal(added.length, 1); added[0]('SIGINT'); }, { terminal: false });
  assert.equal(r.answer, null);
});

// 0.20.5 (final batch deferred row 13): a try time ahead of now does not count as rest, but a last check less than a day
// old still makes the hook rest (updateCheckDue). status says when the next try comes by that same rule.
test('status: 시도 시각이 지금보다 뒤여도 하루가 안 된 마지막 체크가 쉬게 하면 다음 세션에 다시 시도한다고 하지 않는다', async () => {
  const { updateCheckDue } = await import('./lib/telemetry-config.mjs');
  const hour = 3600000;
  for (const checkedAt of [undefined, Date.now() - hour, Date.now() - 25 * hour]) {
    withXdg((dir) => {
      const cache = { latest: '999.0.0', checkedAt, triedAt: Date.now() + 10 * 24 * hour };
      writeUpdateCacheFixture(dir, cache);
      const { out, code } = run(['telemetry', 'status'], dir);
      assert.equal(code, 0);
      assert.equal(/다음 세션 시작에 다시 시도합니다/.test(out), updateCheckDue(cache), `${checkedAt}: ${out}`);
      if (!updateCheckDue(cache)) {
        assert.match(out, /마지막 시도: [^\n]*\(실패\. 시각이 지금보다 뒤라 쉼으로 세지 않지만, 마지막 체크에서 24시간이 지나야 다시 시도합니다\)/, out);
      }
    });
  }
});

test('doctor: the newest Codex record is checked for what banker reads, and a shape it cannot read is flagged', () => withXdg((dir) => {
  const day = path.join(dir, 'codex', 'sessions', '2026', '10', '28');
  fs.mkdirSync(day, { recursive: true });
  const meta = JSON.stringify({ type: 'session_meta', payload: { id: 'x', cli_version: '9.9.9' } });
  fs.writeFileSync(path.join(day, 'rollout-a.jsonl'), `${meta}\n{"type":"event_msg","payload":{"type":"task_started","turn_id":"t"}}\n{"type":"event_msg","payload":{"type":"user_message","message":"hi"}}\n`);
  let { out } = run(['doctor'], dir, { CODEX_HOME: path.join(dir, 'codex') });
  assert.match(out, /Codex record shape \(Codex 9\.9\.9, rollout-a\.jsonl\): turn start ok, user text ok, tool calls MISSING/);
  assert.doesNotMatch(out, /may not read/);
  fs.writeFileSync(path.join(day, 'rollout-b.jsonl'), `${meta}\n{"type":"event_msg","payload":{"type":"turn_begun_v2"}}\n{"type":"event_msg","payload":{"type":"user_message","message":"hi"}}\n`);
  ({ out } = run(['doctor'], dir, { CODEX_HOME: path.join(dir, 'codex') }));
  assert.match(out, /rollout-b\.jsonl\): turn start MISSING, user text ok/);
  assert.match(out, /banker may not read this Codex version's records/, 'user text with no turn start');
  fs.writeFileSync(path.join(day, 'rollout-b2.jsonl'), `${meta}\n{"type":"event_msg","payload":{"type":"turn_begun_v2"}}\n{"type":"response_item","payload":{"type":"function_call","name":"x"}}\n`);
  ({ out } = run(['doctor'], dir, { CODEX_HOME: path.join(dir, 'codex') }));
  assert.match(out, /rollout-b2\.jsonl\): turn start MISSING, user text MISSING, tool calls ok/);
  assert.match(out, /banker may not read this Codex version's records/, 'tool calls with no turn start');
  fs.writeFileSync(path.join(day, 'rollout-b3.jsonl'), `${meta}\n{"type":"event_msg","payload":{"type":"thread_settings_applied"}}\n{"type":"world_state"}\n`);
  ({ out } = run(['doctor'], dir, { CODEX_HOME: path.join(dir, 'codex') }));
  assert.match(out, /⚠ Codex record shape \(Codex 9\.9\.9, rollout-b3\.jsonl\): it has lines after session_meta but no turn start, user text or tool call banker reads - the record shape may have changed/);
  assert.doesNotMatch(out, /holds no turn yet/, 'lines after session_meta of which banker reads none are not taken for a session with no turn yet');
  // A Codex update that renamed every record type: one whole turn banker cannot read is flagged, not told to run a turn.
  fs.writeFileSync(path.join(day, 'rollout-b4.jsonl'), `${meta}\n${['{"type":"event","payload":{"kind":"turn.started"}}', '{"type":"event","payload":{"kind":"user.text"}}', '{"type":"event","payload":{"kind":"tool"}}', '{"type":"event","payload":{"kind":"turn.completed"}}'].join('\n')}\n`);
  ({ out } = run(['doctor'], dir, { CODEX_HOME: path.join(dir, 'codex') }));
  assert.match(out, /⚠ Codex record shape \(Codex 9\.9\.9, rollout-b4\.jsonl\): .*the record shape may have changed/);
  assert.doesNotMatch(out, /holds no turn yet/);
  fs.writeFileSync(path.join(day, 'rollout-c.jsonl'), `${meta}\n`);
  ({ out } = run(['doctor'], dir, { CODEX_HOME: path.join(dir, 'codex') }));
  assert.match(out, /rollout-c\.jsonl holds no turn yet/);
  assert.doesNotMatch(out, /may not read/, 'a session just opened is no shape change');
  fs.writeFileSync(path.join(day, 'rollout-d.jsonl'), 'x'.repeat((8 << 20) + 10));
  ({ out } = run(['doctor'], dir, { CODEX_HOME: path.join(dir, 'codex') }));
  assert.match(out, /rollout-d\.jsonl opens with a line over 8 MB, not checked/);
  fs.writeFileSync(path.join(day, 'rollout-e.jsonl'), '가'.repeat(2 << 20));
  ({ out } = run(['doctor'], dir, { CODEX_HOME: path.join(dir, 'codex') }));
  assert.doesNotMatch(out, /rollout-e\.jsonl opens with a line over 8 MB/, '6 MB of bytes in 2 M characters is under 8 MB');
}));

test('doctor: a Codex home inside this folder, other than its top .codex, is flagged', () => withXdg((dir) => {
  const work = path.join(dir, 'work');
  fs.mkdirSync(path.join(work, 'deep', '.codex'), { recursive: true });
  const doctorIn = (home) => {
    const env = { ...process.env, XDG_CONFIG_HOME: dir, CODEX_HOME: home, BANKER_NO_UPDATE_CHECK: '1', BANKER_NO_TELEMETRY: '1' };
    const r = spawnSync(process.execPath, [BANKER, 'doctor'], { cwd: work, encoding: 'utf8', input: '', env, timeout: 20000 });
    return `${r.stdout || ''}${r.stderr || ''}`;
  };
  assert.match(doctorIn(path.join(work, 'deep', '.codex')), /⚠ the Codex home .*deep.* is inside this folder \(not its top \.codex\)/);
  assert.doesNotMatch(doctorIn(path.join(work, '.codex')), /is inside this folder/);
  assert.doesNotMatch(doctorIn(path.join(dir, 'other')), /is inside this folder/);
}));

// Plan 22.5, 22.7: Codex names two skills apart (codex/manifest.json codexName), and setup-hud had two older names there
// (setup-omc-hud, then setup-omx-hud until 0.35.0). An update sweeps the old folders (formerCodexNames), installs the new
// names, says so, and every installed frontmatter says OMX, not OMC (omc-patch and payload-mon keep their names and say
// they handle Claude Code's OMC).
test('setup --codex: an update installs the Codex names, says what was renamed, and no installed frontmatter says OMC', () => withXdg((dir) => {
  const home = path.join(dir, 'codex');
  const skills = path.join(home, 'skills');
  for (const old of ['setup-omc', 'omc-reference', 'setup-omc-hud', 'setup-omx-hud']) {
    fs.mkdirSync(path.join(skills, `banker-${old}`), { recursive: true });
    fs.writeFileSync(path.join(skills, `banker-${old}`, 'SKILL.md'), `---\nname: banker-${old}\n---\n`);
  }
  const env = { CODEX_HOME: home, HOME: path.join(dir, 'home'), USERPROFILE: path.join(dir, 'home'), BANKER_NO_UPDATE_CHECK: '1', BANKER_NO_TELEMETRY: '1' };
  const { out, code } = run(['setup', '--codex', '--scope', 'user'], dir, env);
  assert.equal(code, 0, out);
  for (const [from, to] of [['setup-omc', 'setup-omx'], ['omc-reference', 'omx-reference'], ['setup-omc-hud', 'setup-hud'], ['setup-omx-hud', 'setup-hud']]) {
    assert.match(out, new RegExp(`이름 바뀜: banker-${from} 에서 banker-${to} \\(부를 때는 \\$banker-${to}\\)`));
    assert.ok(!fs.existsSync(path.join(skills, `banker-${from}`)), `banker-${from} swept`);
    assert.ok(fs.existsSync(path.join(skills, `banker-${to}`, 'SKILL.md')), `banker-${to} installed`);
  }
  assert.match(out, /옛 이름으로 끈 설정\(config\.toml 의 \[\[skills\.config\]\]\)은 새 이름에 닿지 않으니 새 이름으로 다시 적으십시오/);
  const installed = fs.readdirSync(skills).filter((d) => d.startsWith('banker-'));
  assert.ok(!installed.includes('banker-ultraqa'));
  for (const d of installed) {
    const fm = (/^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(path.join(skills, d, 'SKILL.md'), 'utf8')) || [, ''])[1];
    assert.match(fm, new RegExp(`^name: ${d}\\r?$`, 'm'), d);
    if (d === 'banker-omc-patch' || d === 'banker-payload-mon') assert.match(fm, /^description: "Claude Code 의 OMC 를 다룸\(Codex 에서 실행해도 같음\)\. /m, d);
    else assert.doesNotMatch(fm, /omc/i, d);
  }
  const again = run(['setup', '--codex', '--scope', 'user'], dir, env).out;
  assert.doesNotMatch(again, /이름 바뀜/, 'a second run renames nothing');
}));

// A 0.35.0 install holds one old name. The notice, the skills.config line and the removal all come from formerCodexNames.
test('setup --codex over a 0.35.0 install: banker-setup-omx-hud becomes banker-setup-hud, and uninstall --codex takes the old folder too', () => withXdg((dir) => {
  const home = path.join(dir, 'codex');
  const old = path.join(home, 'skills', 'banker-setup-omx-hud');
  const putOld = () => { fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, 'SKILL.md'), '---\nname: banker-setup-omx-hud\n---\n'); };
  const env = { CODEX_HOME: home, HOME: path.join(dir, 'home'), USERPROFILE: path.join(dir, 'home'), BANKER_NO_UPDATE_CHECK: '1', BANKER_NO_TELEMETRY: '1' };
  putOld();
  const dry = run(['setup', '--codex', '--dry-run'], dir, env).out;
  assert.match(dry, /이름 바뀜: banker-setup-omx-hud 에서 banker-setup-hud /);
  assert.ok(fs.existsSync(old), 'a dry run removes nothing');
  const { out, code } = run(['setup', '--codex'], dir, env);
  assert.equal(code, 0, out);
  assert.deepEqual(out.split('\n').filter((l) => l.includes('이름 바뀜:')), ['  이름 바뀜: banker-setup-omx-hud 에서 banker-setup-hud (부를 때는 $banker-setup-hud)']);
  assert.match(out, /옛 이름으로 끈 설정\(config\.toml 의 \[\[skills\.config\]\]\)은 새 이름에 닿지 않으니/);
  assert.match(out, /skills this version no longer has, removed: banker-setup-omx-hud\n/);
  assert.doesNotMatch(out, /left as it is \(banker did not install it\)/);
  assert.deepEqual(fs.readdirSync(path.join(home, 'skills')).filter((d) => d.endsWith('-hud')), ['banker-setup-hud']);
  putOld();
  run(['uninstall', '--codex'], dir, env);
  assert.deepEqual(fs.readdirSync(path.join(home, 'skills')), []);
}));

// A banker-* that banker never installed is the user's own: update and uninstall used to delete it with the rest.
test('setup --codex and uninstall --codex take out only what banker installed, and name the retired and the kept', () => withXdg((dir) => {
  const home = path.join(dir, 'codex');
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true }); fs.writeFileSync(path.join(home, rel), text); };
  const has = (rel) => fs.existsSync(path.join(home, rel));
  const manifest = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../codex/manifest.json', import.meta.url)), 'utf8'));
  const retired = [...manifest.retired, ...formerNames(manifest)];
  for (const n of [...retired, 'my-own', 'lineage']) put(`skills/banker-${n}/SKILL.md`, `---\nname: banker-${n}\n---\nold ${n}\n`);
  put('prompts/banker-my-prompt.md', 'mine\n');
  put('prompts/banker-setup.md', 'old\n');
  const env = { CODEX_HOME: home, HOME: path.join(dir, 'home'), USERPROFILE: path.join(dir, 'home'), BANKER_NO_UPDATE_CHECK: '1', BANKER_NO_TELEMETRY: '1' };
  const mine = () => {
    assert.equal(fs.readFileSync(path.join(home, 'skills', 'banker-my-own', 'SKILL.md'), 'utf8'), '---\nname: banker-my-own\n---\nold my-own\n');
    assert.equal(fs.readFileSync(path.join(home, 'prompts', 'banker-my-prompt.md'), 'utf8'), 'mine\n');
  };
  const kept = (out) => { for (const n of ['banker-my-own', 'banker-my-prompt.md']) assert.match(out, new RegExp(`left as it is \\(banker did not install it\\): .*${n}`)); };

  const dry = run(['setup', '--codex', '--dry-run'], dir, env).out;
  assert.doesNotMatch(dry, /\[dry-run\] sweep .*banker-my-/);
  assert.match(dry, /\[dry-run\] skills this version no longer has, removed: .*banker-game-qa/);
  kept(dry);
  assert.ok(has('skills/banker-game-qa'), 'a dry run removes nothing');

  const { out, code } = run(['setup', '--codex'], dir, env);
  assert.equal(code, 0, out);
  mine();
  kept(out);
  const line = out.split('\n').find((l) => l.includes('no longer has, removed'));
  for (const n of retired) { assert.ok(line.includes(`banker-${n}`), n); assert.ok(!has(`skills/banker-${n}`), n); }
  assert.doesNotMatch(fs.readFileSync(path.join(home, 'skills', 'banker-lineage', 'SKILL.md'), 'utf8'), /old lineage/);
  assert.doesNotMatch(run(['setup', '--codex'], dir, env).out, /no longer has/, 'a second run has none left');
  for (const s of manifest.surfaces.filter((x) => x.type === 'command')) for (const f of s.supportingFiles) {
    const own = fs.readFileSync(fileURLToPath(new URL(`../commands/${s.name}/${f}`, import.meta.url)));
    assert.ok(own.equals(fs.readFileSync(path.join(home, 'skills', `banker-${s.name}`, f))), `the command skill ${s.name} brings ${f}`);
  }

  const gone = run(['uninstall', '--codex'], dir, env).out;
  mine();
  kept(gone);
  assert.deepEqual(fs.readdirSync(path.join(home, 'skills')), ['banker-my-own']);
  assert.deepEqual(fs.readdirSync(path.join(home, 'prompts')), ['banker-my-prompt.md']);
  assert.match(run(['doctor'], dir, env).out, /installed banker skills in .*: 0\n/, 'doctor does not count the user\'s own');
}));

// The old Codex names of the surfaces (manifest formerCodexNames).
function formerNames(m) { return m.surfaces.flatMap((s) => s.formerCodexNames || []); }

test('codex/manifest.json: an old Codex name is written once, in formerCodexNames or in retired, and none is in use', () => {
  const m = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../codex/manifest.json', import.meta.url)), 'utf8'));
  const gone = [...m.retired, ...formerNames(m)];
  assert.deepEqual(gone.filter((n, i) => gone.indexOf(n) !== i), []);
  assert.deepEqual(m.surfaces.map((s) => s.codexName || s.name).filter((n) => gone.includes(n)), []);
  assert.deepEqual(m.surfaces.find((s) => s.name === 'setup-hud')?.formerCodexNames, ['setup-omc-hud', 'setup-omx-hud']);
});

// The names this repository's history ever sent to Codex: each is a surface now, a former name of one, or in `retired`. A
// rename without its line there would leave the old skill beside the new one on every update.
test('codex/manifest.json: every Codex name in the git history is a surface, a former name or retired', (t) => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const git = (args, input) => spawnSync('git', args, { cwd: root, input, encoding: 'utf8', maxBuffer: 1 << 28 });
  const names = (m) => m.surfaces.filter((s) => s.target !== 'claude-only').map((s) => s.codexName || s.name);
  const now = JSON.parse(fs.readFileSync(path.join(root, 'codex', 'manifest.json'), 'utf8'));
  const known = new Set([...names(now), ...now.retired, ...formerNames(now)]);
  const revs = git(['rev-list', 'HEAD', '--', 'codex/manifest.json']).stdout.split('\n').filter(Boolean);
  if (!revs.length) return t.skip('no git history here (a copy of the tree, not a clone)');
  const all = git(['cat-file', '--batch=@@%(objecttype)'], revs.map((r) => `${r}:codex/manifest.json\n`).join('')).stdout;
  const missing = new Set();
  for (const text of all.split('@@blob\n').slice(1)) for (const n of names(JSON.parse(text))) if (!known.has(n)) missing.add(n);
  assert.deepEqual([...missing], []);
  assert.deepEqual([...now.retired, ...formerNames(now)].filter((n) => names(now).includes(n)), [], 'a retired name is not in use');
});

test('setup --codex and uninstall --codex end with exit 1 when the Codex hooks could not be changed, and leave hooks.json as it is', () => withXdg((dir) => {
  const codex = path.join(dir, 'codex');
  fs.mkdirSync(codex, { recursive: true });
  const file = path.join(codex, 'hooks.json');
  // Broken JSON, and JSON whose Korean is cp949.
  for (const bytes of [Buffer.from('{"hooks": {,,}'), Buffer.concat([Buffer.from('{"note":"'), Buffer.from([0xc7, 0xd1]), Buffer.from('","hooks":{}}')])]) {
    fs.writeFileSync(file, bytes);
    for (const cmd of ['setup', 'uninstall']) {
      const { out, code } = run([cmd, '--codex'], dir, { CODEX_HOME: codex, HOME: dir, USERPROFILE: dir });
      assert.strictEqual(code, 1, `${cmd}: ${out}`);
      assert.match(out, /Codex hooks not changed: /);
      assert.ok(fs.readFileSync(file).equals(bytes), cmd);
    }
  }
}));

// The dry run of uninstall --codex says what the real run does: the user-scope npm skills go in the same run, so they do
// not keep teamwork; a Codex plugin install does.
test('uninstall --codex --dry-run: teamwork goes when only the npm skills it removes are left, and stays beside the plugin', () => withXdg((dir) => {
  const home = path.join(dir, 'codex');
  fs.mkdirSync(path.join(home, 'teamwork'), { recursive: true });
  fs.mkdirSync(path.join(home, 'skills', 'banker-teamwork'), { recursive: true });
  fs.writeFileSync(path.join(home, 'skills', 'banker-teamwork', 'SKILL.md'), '---\nname: banker-teamwork\n---\n');
  const env = { CODEX_HOME: home };
  let { out, code } = run(['uninstall', '--codex', '--dry-run'], dir, env);
  assert.equal(code, 0, out);
  assert.match(out, /\[dry-run\] rm .*banker-teamwork/);
  assert.match(out, /\[dry-run\] teamwork uninstall in /);
  assert.doesNotMatch(out, /teamwork kept/);
  assert.ok(fs.existsSync(path.join(home, 'skills', 'banker-teamwork')) && fs.existsSync(path.join(home, 'teamwork')), 'a dry run removes nothing');
  fs.writeFileSync(path.join(home, 'config.toml'), '[plugins."banker@banker-plugins"]\nenabled = true\n');
  ({ out } = run(['uninstall', '--codex', '--dry-run'], dir, env));
  assert.match(out, /teamwork kept: banker is still in this Codex home \(banker@banker-plugins\)/);
}));

// in-korean's hooks and never-public's values sit in the user's own settings, so uninstall names them in one line.
test('uninstall says when in-korean hooks or never-public values stay in the user settings', () => withXdg((dir) => {
  const claude = path.join(dir, 'claude');
  const codex = path.join(dir, 'codex');
  fs.mkdirSync(claude, { recursive: true });
  fs.mkdirSync(codex, { recursive: true });
  const env = { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex };
  let { out, code } = run(['uninstall', '--codex', '--dry-run'], dir, env);
  assert.equal(code, 0, out);
  assert.doesNotMatch(out, /stay after uninstall/, 'nothing to say when neither skill is on');
  const hook = { type: 'command', command: "printf '%s\\n' '{}' # banker:in-korean" };
  fs.writeFileSync(path.join(claude, 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [hook] }] } }));
  fs.writeFileSync(path.join(codex, 'hooks.json'), JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [hook] }] } }));
  fs.mkdirSync(path.join(dir, 'banker'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'banker', 'config.json.never-public.json'), '{}');
  ({ out, code } = run(['uninstall', '--codex', '--dry-run'], dir, env));
  assert.equal(code, 0, out);
  const line = out.split('\n').find((l) => l.includes('stay after uninstall')) || '';
  assert.ok(line.includes(path.join(claude, 'settings.json')) && line.includes(path.join(codex, 'hooks.json')) && line.includes('in-korean off'), line);
  assert.ok(line.includes(path.join(dir, 'banker', 'config.json')) && line.includes('never-public off'), line);
}));

// teamwork's hook wrapper needs its engine and node only; send and reply start the recorded codex.
test('doctor: teamwork says what a missing recorded node or codex stops', () => withXdg((dir) => {
  const home = path.join(dir, 'codex');
  fs.mkdirSync(path.join(home, 'teamwork'), { recursive: true });
  const state = (tools) => fs.writeFileSync(path.join(home, 'teamwork', 'state.json'), JSON.stringify({ enabled: true, version: '1.0.0', tools }));
  const gone = path.join(dir, 'gone');
  state({ node: process.execPath, codex: gone });
  let { out } = run(['doctor'], dir, { CODEX_HOME: home });
  assert.match(out, /teamwork: on \(engine 1\.0\.0\) ⚠ recorded codex missing: send and reply fail until \$banker-teamwork on runs again/);
  assert.doesNotMatch(out, /hooks stay silent/, 'the hooks still run without the recorded codex');
  state({ node: gone, codex: process.execPath });
  ({ out } = run(['doctor'], dir, { CODEX_HOME: home }));
  assert.match(out, /⚠ recorded node missing: its hooks stay silent until \$banker-teamwork on runs again/);
  state({ node: gone, codex: gone });
  ({ out } = run(['doctor'], dir, { CODEX_HOME: home }));
  assert.match(out, /⚠ recorded node, codex missing: its hooks stay silent and send and reply fail until/);
}));

// gh is started by bare name: from the home folder, with Windows' search of the current folder off.
test('starRepo: gh runs from the home folder with NoDefaultCurrentDirectoryInExePath set', () => {
  const seen = [];
  starRepo((_cmd, _args, opts) => { seen.push(opts); return { status: 0 }; });
  assert.equal(seen.length, 2);
  for (const o of seen) {
    assert.equal(o.cwd, os.homedir());
    assert.equal(o.env.NoDefaultCurrentDirectoryInExePath, '1');
    // windowsHide would give gh a console of its own on Windows, out of reach of the terminal's Ctrl-C.
    assert.ok(!o.windowsHide);
  }
});

// setup --claude uninstalls humanize-korean@im-not-ai (user and local scope) with `claude plugin uninstall`, reports a
// project scope one with its command, and reads each result back. claude is a stand-in: on POSIX a shell script, on
// Windows a copy of node.exe named claude.exe that runs the file `plugin` of its working folder (execFile runs no .cmd).
const RETIRED_ID = 'humanize-korean@im-not-ai';
const FAKE_CLAUDE = `const fs = require('fs'), path = require('path');
const args = process.argv.slice(2);
const argv = path.basename(process.argv[1]) === 'plugin' ? ['plugin', ...args] : args;
fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ argv, cwd: process.cwd() }) + '\\n');
if (argv[1] === 'uninstall' && process.env.FAKE_CLAUDE_KEEP !== '1') {
  const f = path.join(process.env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  const scope = argv[argv.indexOf('--scope') + 1];
  j.plugins[argv[2]] = j.plugins[argv[2]].filter((e) => e.scope !== scope);
  fs.writeFileSync(f, JSON.stringify(j));
}
`;
function fakeClaude(dir, folders) {
  const bin = path.join(dir, 'fakebin');
  fs.mkdirSync(bin, { recursive: true });
  const js = path.join(bin, 'fake-claude.cjs');
  fs.writeFileSync(js, FAKE_CLAUDE);
  if (process.platform === 'win32') {
    fs.copyFileSync(process.execPath, path.join(bin, 'claude.exe'));
    for (const f of folders) fs.writeFileSync(path.join(f, 'plugin'), `require(${JSON.stringify(js)});`);
  } else {
    fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(js)} "$@"\n`, { mode: 0o755 });
  }
  return bin;
}

test('setup --claude: uninstalls the retired plugin in user and local scope, leaves project scope with its command', () => withXdg((dir) => {
  const home = path.join(dir, 'home');
  const proj = path.join(dir, 'proj');
  const cfg = path.join(dir, 'claude-config');
  for (const d of [home, proj, path.join(cfg, 'plugins')]) fs.mkdirSync(d, { recursive: true });
  const installed = path.join(cfg, 'plugins', 'installed_plugins.json');
  fs.writeFileSync(installed, JSON.stringify({ version: 2, plugins: { [RETIRED_ID]: [{ scope: 'user' }, { scope: 'local', projectPath: proj }, { scope: 'project', projectPath: proj }] } }));
  const log = path.join(dir, 'claude.log');
  const bin = fakeClaude(dir, [home, proj]);
  const env = { HOME: home, USERPROFILE: home, PATH: `${bin}${path.delimiter}${process.env.PATH}`, FAKE_CLAUDE_LOG: log };
  const { out, code } = run(['setup', '--claude'], dir, env);
  assert.strictEqual(code, 0, out);
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const uninstalls = calls.filter((c) => c.argv[1] === 'uninstall');
  assert.deepEqual(uninstalls.map((c) => [c.argv.join(' '), fs.realpathSync(c.cwd)]), [
    [`plugin uninstall ${RETIRED_ID} --scope user`, fs.realpathSync(home)],
    [`plugin uninstall ${RETIRED_ID} --scope local`, fs.realpathSync(proj)],
  ]);
  assert.ok(!calls.some((c) => c.argv.includes('marketplace') && c.argv.includes('remove')), 'its marketplace stays');
  assert.match(out, /uninstalled: humanize-korean@im-not-ai \(scope user\)/);
  assert.match(out, /uninstalled: humanize-korean@im-not-ai \(scope local\)/);
  assert.match(out, new RegExp(`left as it is: humanize-korean@im-not-ai \\(scope project\\): the project shares it in \\.claude/settings\\.json\\. To remove it: .* claude plugin uninstall ${RETIRED_ID} --scope project`));
  assert.deepEqual(JSON.parse(fs.readFileSync(installed, 'utf8')).plugins[RETIRED_ID].map((e) => e.scope), ['project']);
}));

test('setup --claude: an uninstall that leaves the plugin in place is reported as still installed; --dry-run runs none', () => withXdg((dir) => {
  const home = path.join(dir, 'home');
  const cfg = path.join(dir, 'claude-config');
  for (const d of [home, path.join(cfg, 'plugins')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { [RETIRED_ID]: [{ scope: 'user' }] } }));
  const log = path.join(dir, 'claude.log');
  const env = { HOME: home, USERPROFILE: home, PATH: `${fakeClaude(dir, [home])}${path.delimiter}${process.env.PATH}`, FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_KEEP: '1' };
  let { out, code } = run(['setup', '--claude'], dir, env);
  assert.strictEqual(code, 0, out);
  assert.match(out, /still installed: humanize-korean@im-not-ai \(scope user\)\. To remove it: claude plugin uninstall humanize-korean@im-not-ai --scope user/);
  fs.rmSync(log);
  ({ out, code } = run(['setup', '--claude', '--dry-run'], dir, env));
  assert.strictEqual(code, 0, out);
  assert.match(out, /\[dry-run\] claude plugin uninstall humanize-korean@im-not-ai --scope user/);
  assert.ok(!fs.existsSync(log), 'a dry run starts no claude');
}));

// A claude that writes "nope" and exits 3 (claude.cmd on Windows, as npm installs it: the script beside it by %~dp0,
// since cmd.exe reads the file in the console's code page and a path with Korean letters would break): what banker says
// about the step follows Claude Code's own records, and a step that did not happen ends with exit 1.
function brokenClaude(dir, code = "console.error('nope'); process.exit(3);\n") {
  const bin = path.join(dir, 'brokenbin');
  fs.mkdirSync(bin, { recursive: true });
  const js = path.join(bin, 'broken.cjs');
  fs.writeFileSync(js, code);
  if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}" "%~dp0broken.cjs" %*\r\n`);
  else fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(js)} "$@"\n`, { mode: 0o755 });
  return { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}
function claudeRecords(dir, { plugin, marketplace }) {
  const plugins = path.join(dir, 'claude-config', 'plugins');
  fs.mkdirSync(plugins, { recursive: true });
  fs.writeFileSync(path.join(plugins, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: plugin ? { 'banker@banker-plugins': [{ scope: 'user' }] } : {} }));
  fs.writeFileSync(path.join(plugins, 'known_marketplaces.json'), JSON.stringify(marketplace ? { 'banker-plugins': { source: marketplace } } : {}));
}

test('setup --claude: steps claude refuses end with exit 1 and no "available" line; a marketplace in place already is said so', () => withXdg((dir) => {
  const env = brokenClaude(dir);
  let { out, code } = run(['setup', '--claude'], dir, env);
  assert.strictEqual(code, 1, out);
  assert.match(out, /step failed \(exit 3\): claude plugin marketplace add/);
  assert.match(out, /step failed \(exit 3\): claude plugin install banker@banker-plugins/);
  assert.match(out, /setup did not finish/);
  assert.doesNotMatch(out, /available as \/banker/);
  // The same name from GitHub is not this package's folder: the marketplace step is still a failure.
  claudeRecords(dir, { plugin: true, marketplace: { source: 'github', repo: 'smallOpenSource/banker_plugins' } });
  ({ out, code } = run(['setup', '--claude'], dir, env));
  assert.strictEqual(code, 1, out);
  assert.match(out, /step failed \(exit 3\): claude plugin marketplace add/);
  // A record of the plugin is no proof either (settings.json broken: recorded, and off). claude 2.1.355 ends an install of
  // what is installed with 0.
  claudeRecords(dir, { plugin: true, marketplace: { source: 'directory', path: path.resolve(BANKER, '..', '..') } });
  ({ out, code } = run(['setup', '--claude'], dir, env));
  assert.strictEqual(code, 1, out);
  assert.match(out, /step failed \(exit 3\), but it was already in place: claude plugin marketplace add/);
  assert.match(out, /step failed \(exit 3\): claude plugin install/);
  assert.doesNotMatch(out, /available as \/banker/);
  const installs = "if (process.argv.includes('marketplace')) process.exit(3);\n";
  ({ out, code } = run(['setup', '--claude'], dir, brokenClaude(dir, installs)));
  assert.strictEqual(code, 0, out);
  assert.match(out, /already in place: claude plugin marketplace add/);
  assert.match(out, /available as \/banker/);
}));

test('uninstall --claude: what is left is read after both steps (removing the marketplace takes a project-scope plugin out)', () => withXdg((dir) => {
  const code = `const fs = require('fs'), path = require('path');
if (!process.argv.includes('marketplace')) process.exit(1);
for (const f of ['installed_plugins.json', 'known_marketplaces.json']) fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'plugins', f), '{}');
`;
  claudeRecords(dir, { plugin: true, marketplace: { source: 'directory', path: dir } });
  const r = run(['uninstall', '--claude'], dir, brokenClaude(dir, code));
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /\(not present\) claude plugin uninstall banker/);
}));

test('uninstall --claude: a refused step is a failure while the record shows banker, and "not present" when it does not', () => withXdg((dir) => {
  const env = brokenClaude(dir);
  claudeRecords(dir, { plugin: true, marketplace: false });
  let { out, code } = run(['uninstall', '--claude'], dir, env);
  assert.strictEqual(code, 1, out);
  assert.match(out, /failed \(exit 3\), still there: claude plugin uninstall banker/);
  assert.match(out, /\(not present\) claude plugin marketplace remove banker-plugins/);
  claudeRecords(dir, { plugin: false, marketplace: false });
  ({ out, code } = run(['uninstall', '--claude'], dir, env));
  assert.strictEqual(code, 0, out);
}));

test('setup --claude and uninstall --claude without a claude on PATH end with exit 1; a dry run does not', () => withXdg((dir) => {
  const env = { PATH: path.join(dir, 'empty') };
  for (const cmd of ['setup', 'uninstall']) {
    const { out, code } = run([cmd, '--claude'], dir, env);
    assert.strictEqual(code, 1, out);
    assert.match(out, /claude CLI not found/);
    assert.strictEqual(run([cmd, '--claude', '--dry-run'], dir, env).code, 0);
  }
}));

test('claude.cmd goes through System32 cmd.exe with every word quoted; a word cmd.exe would read is refused', async () => {
  const { claudeCommand } = await import('./lib/claude-cli.mjs');
  const env = { SystemRoot: 'C:\\Windows' };
  assert.deepEqual(claudeCommand('C:\\n p\\claude.cmd', ['plugin', 'marketplace', 'add', 'C:\\a b\\'], env), {
    file: 'C:\\Windows\\System32\\cmd.exe', args: ['/d', '/v:off', '/s', '/c', '""C:\\n p\\claude.cmd" "plugin" "marketplace" "add" "C:\\a b\\\\""'], verbatim: true,
  });
  assert.match(claudeCommand('C:\\claude.cmd', ['C:\\R&D'], env).why, /cmd\.exe would read/);
  assert.deepEqual(claudeCommand('/usr/bin/claude', ['a&b'], env), { file: '/usr/bin/claude', args: ['a&b'], verbatim: false });
});
