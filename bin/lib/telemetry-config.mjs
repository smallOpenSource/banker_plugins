/*
 * telemetry-config - banker 텔레메트리 config/consent 공용 모듈 (bin·hook 공유).
 * 의존성 0 (Node 내장 모듈만: node:fs, node:module, node:path, node:os, node:url. node:crypto 는 임시 이름의
 * 난수가 필요할 때만 불러온다). ESM(.mjs).
 * import 시 부작용 없음: 경로는 resolver 로 호출 시 계산하고, 파일시스템 접근·mkdir 은
 * 각 함수 호출 시에만 일어난다. readConfig/isEnabled/endpoint 는 어떤 예외도 밖으로 던지지 않는다.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// 단일 config-path resolver. 호출 시점의 env 를 읽어 계산한다 (테스트는 XDG_CONFIG_HOME 으로 격리).
export function configDir() {
  const xdg = process.env.XDG_CONFIG_HOME;
  if (xdg) return path.join(xdg, 'banker');
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'banker');
  }
  return path.join(os.homedir(), '.config', 'banker');
}

// 공유 경로 상수: import 시점의 resolver 결과를 캡처한다 (bin·hook 은 단명 프로세스라 env 안정적).
// 순수 경로 계산이라 파일시스템을 건드리지 않는다. 내부 함수는 configDir() 를 매 호출 재계산하므로
// 테스트가 XDG_CONFIG_HOME 을 바꿔도 올바르게 격리된다.
export const USAGE_LOG_PATH = path.join(configDir(), 'usage-log');   // 사용량 로그 절대경로
export const LAST_FLUSH_PATH = path.join(configDir(), 'last-flush');
// USAGE_LOG 계약: 한 줄 = `<skill-name>\t<hour 0-23>` (스킬 이름 + TAB + 기록 시각의 로컬 hour).
// flush 는 이 줄들을 스킬별 x 시간대별로 집계한다. LOG_MAX_LINES 는 (필드 아닌) 줄 수 상한이며,
// 초과 시 오래된 줄부터 잘라내 24h 윈도우를 근사한다.
export const LOG_MAX_LINES = 5000;

// 개인화 알림용 로컬 "써 본 스킬" 집합 경로 + 상한. 이 파일은 절대 전송하지 않는다(로컬 전용).
// update-checkin 페이로드는 usage-log 집계만 담고 이 집합은 건드리지 않는다. update-notify 만 읽는다.
export const USED_SKILLS_PATH = path.join(configDir(), 'used-skills.json');
export const USED_SKILLS_MAX = 300;

// update-check 캐시 파일({latest,checkedAt,notified})의 절대경로. USAGE_LOG_PATH 와 동일하게
// import 시점 resolver 결과를 캡처한다(단명 hook 프로세스용). writeUpdateCache 는 테스트 격리를 위해
// configDir() 를 매 호출 재계산하므로 이 상수에 의존하지 않는다.
export const UPDATE_CHECK_PATH = path.join(configDir(), 'update-check.json');
// Codex 카운팅 훅이 턴 시작을 못 찾은 Codex 판({version, notified}). 다음 Codex 세션 시작 때 한 번 알린다.
export const CODEX_SHAPE_MISS_PATH = path.join(configDir(), 'codex-shape-miss.json');
// 업데이트 체크/체크인 스로틀 창(24h). 이 간격 미경과면 재조회하지 않는다.
export const UPDATE_THROTTLE_MS = 24 * 60 * 60 * 1000;

// 업데이트 확인을 다시 할 때인지: 마지막 성공(checkedAt)과 마지막 실패한 시도(triedAt) 모두에서 하루가 지났을 때.
// 그래서 네트워크에 닿지 못한 확인도 하루를 쉰다(세션마다 다시 시도하지 않음). 숫자가 아닌 시각은 없는 것으로 본다.
// 지금보다 뒤의 시각(적은 뒤 시계가 되돌려짐)은 쉼으로 세지 않는다. 그 시각이 올 때까지 확인이 멈추지 않게.
export function updateCheckDue(cache, now = Date.now()) {
  const times = [cache?.checkedAt, cache?.triedAt].filter((t) => typeof t === 'number' && Number.isFinite(t));
  return times.every((t) => t > now || now - t >= UPDATE_THROTTLE_MS);
}
// 최신 버전 조회용 공개 npm 레지스트리 URL. 본문 .version 을 직접 반환한다(실측 확정).
export const NPM_LATEST_URL = 'https://registry.npmjs.org/@kaydash9999/banker-plugins/latest';
// 버전별 "바뀐 스킬 목록" 매니페스트(공개 GitHub raw JSON: {"x.y.z": ["banker:skill", ...]}). update-fetch/
// update-checkin 이 best-effort GET 해 changedSkills 를 캐시에 채우고, update-notify 가 로컬 "써 본 스킬"과
// 교차해 개인화 알림을 만든다. GET 뿐이라 페이로드/식별자 전송이 없고, 실패해도 무해하다(일반 알림으로 폴백).
// 테스트는 BANKER_SKILL_CHANGES_URL 로 loopback mock 을 주입해 실제 네트워크를 때리지 않는다.
export const SKILL_CHANGES_URL = 'https://raw.githubusercontent.com/smallOpenSource/banker_plugins/main/skill-changes.json';

// usage-log 와 체크인 본문에 실리는 스킬/커맨드 이름 꼴. 쓰는 훅 둘과 보내는 훅이 같은 규칙을 쓴다.
// 이름은 64자까지다(가장 긴 실제 이름은 24자). 모델이 지어낸 긴 이름이 기록과 체크인에 실리지 않게 한다.
// 스킬 폴더 이름은 모두 소문자라 대문자는 받지 않는다(`banker:FRONT-QA` 가 다른 이름으로 세어지지 않게).
export const SKILL_NAME_RE = /^banker:[a-z0-9_-]{1,64}$/;

// 갱신 확인 요청 하나의 전체 마감(ms). 시험이 줄일 수 있게 BANKER_NET_DEADLINE_MS 를 받되 줄이기만 한다: 30초보다
// 길면 30초다. setTimeout 이 1ms 로 바꿔 버리는 값(0 이하, 숫자 아님)도 버리고 30초를 쓴다. 문서에 적지 않는 시험용 장치다.
export function netDeadlineMs(env = process.env) {
  const v = Number(env.BANKER_NET_DEADLINE_MS);
  return Number.isFinite(v) && v > 0 ? Math.min(v, 30_000) : 30_000;
}

// 네트워크 응답 본문을 maxBytes 까지만 모아 done(문자열)로 넘긴다. 한도를 넘으면 연결을 끊고 done(null),
// 응답 스트림 오류도 done(null). 낯선 서버가 끝없이 보내도 메모리가 한도 밖으로 늘지 않게 한다.
// done 은 한 번만 부른다. 끊은 뒤에 오는 end 로 잘린 몸을 다시 넘기지 않는다.
export function collectBody(res, maxBytes, done) {
  const chunks = [];
  let size = 0;
  let settled = false;
  const once = (body) => { if (!settled) { settled = true; done(body); } };
  res.on('data', (c) => {
    if (settled) return;
    size += c.length;
    if (size > maxBytes) { res.destroy(); once(null); return; }
    chunks.push(c);
  });
  res.on('end', () => once(Buffer.concat(chunks).toString('utf8')));
  res.on('error', () => once(null));
}

// banker 의 스킬 이름({ all: Claude, Codex 이름과 은퇴한 이름, codexNpm: `banker setup --codex` 가 만드는 폴더 이름 }).
// scripts/sync-codex-plugin.js 가 매니페스트에서 만든다. 읽지 못하면 빈 목록이라 아무 이름도 세거나 보내지 않는다.
export function skillNames(file = fileURLToPath(new URL('./skill-names.json', import.meta.url))) {
  try {
    const { all, codexNpm } = JSON.parse(readRegular(file));
    return { all: new Set(all), codexNpm: new Set(codexNpm) };
  } catch {
    return { all: new Set(), codexNpm: new Set() };
  }
}

// 일반 파일의 글. 그 밖(FIFO, 폴더)과 오류는 ''. 막지 않고 열어 FIFO 를 기다리지 않는다.
export function readRegular(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
    return fs.fstatSync(fd).isFile() ? fs.readFileSync(fd, 'utf8') : '';
  } catch {
    return '';
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* best-effort */ }
  }
}

const requireBuiltin = createRequire(import.meta.url);

// 16진 소문자 8자 난수. node:crypto 는 부를 때 불러온다: 맨 위에서 가져오면 훅을 시작할 때마다 약 8ms 가 든다(node 24
// 실측). crypto 없이 빌드한 Node 에서는 Math.random 으로 만든다. 임시 이름을 미리 알기 어렵게 하려는 값이라 비밀이 아니다.
export function randomHex() {
  try {
    return requireBuiltin('node:crypto').randomBytes(4).toString('hex');
  } catch {
    return Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  }
}

// from 을 to 로 옮긴다. Windows 는 다른 프로세스가 그 파일을 읽거나 백신이 쥔 동안 거절하므로(EPERM, EBUSY, EACCES)
// 쉬었다 다시 하고, 끝내 안 되거나 다른 오류면 던진다. 쉼을 점점 늘리는 것은 같은 간격으로 읽는 쪽과 박자가 맞아 번번이
// 부딪치지 않게 하고, 짧은 읽기는 빨리, 오래 쥔 것은 끝까지 기다리기 위해서다. 다 더해 0.215초라 훅의 제한(5초) 안에 든다.
// POSIX 는 읽는 쪽 때문에 거절하지 않고, 쓸 수 없는 폴더에서는 writeByRename 이 임시 파일부터 만들지 못해 여기 오지 않는다.
const RENAME_BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_RESTS_MS = [10, 25, 60, 120];
export function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      if (i >= RENAME_RESTS_MS.length || !RENAME_BUSY.has(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_RESTS_MS[i]);
    }
  }
}

// target 자리에 data 를 놓는다. 새 임시 파일을 만들어(wx: 그 이름에 무엇이 있으면 만들지 않음) 쓰고 rename 으로
// 옮겨, 임시 이름이나 target 자리의 링크를 따라 다른 파일을 덮지 않는다. 임시 이름에 난수를 붙이는 것은 Windows 의
// wx 가 끊어진 링크를 따라가 그 너머에 새 파일을 만들기 때문이다: 이름을 미리 알 수 없어야 링크를 심어 둘 수 없다.
// 실패하면 던진다. 지우는 것은 이 호출이 만든 임시 파일뿐이고, 그 이름에 이미 있던 것은 둔다.
export function writeByRename(target, data) {
  const tmp = `${target}.${process.pid}.${randomHex()}.tmp`;
  let made = false;
  try {
    const fd = fs.openSync(tmp, 'wx');
    made = true;
    try {
      fs.writeFileSync(fd, data);
    } finally {
      fs.closeSync(fd);
    }
    renameRetry(tmp, target);
  } catch (e) {
    if (made) try { fs.unlinkSync(tmp); } catch { /* best-effort */ }
    throw e;
  }
}

// 사용 기록을 덧붙이기로 여는 깃발. 같은 fd 로 줄 수도 센다. 링크를 따르지 않고(O_NOFOLLOW) FIFO 를 기다리지
// 않는다(O_NONBLOCK). Windows 에는 둘 다 없어 열기 전에 자리를 보고 링크면 두며, 그 뒤에 바뀌어 든 링크는 거기서
// 따라간다(obsidize 훅과 같은 한계. Windows 는 wx 도 끊어진 링크를 따라가 원자적으로 막을 수단이 없다).
const NO_FOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const APPEND_FLAGS = fs.constants.O_RDWR | fs.constants.O_APPEND | fs.constants.O_CREAT | NO_FOLLOW
  | (fs.constants.O_NONBLOCK ?? 0);

function isLink(file) {
  try { return fs.lstatSync(file).isSymbolicLink(); } catch { return false; }
}

// 사용 기록을 덧붙이기로 연 fd. 일반 파일이고 이름이 하나(nlink 1)일 때만 돌려주고, 그 밖(링크, 하드 링크, FIFO,
// 폴더)은 연 것을 닫고 null. 없으면 새로 만든다. 열기 자체의 오류는 던진다.
function openLogForAppend(file) {
  if (!NO_FOLLOW && isLink(file)) return null;
  const fd = fs.openSync(file, APPEND_FLAGS);
  let ok = false;
  try {
    const st = fs.fstatSync(fd);
    ok = st.isFile() && st.nlink <= 1;
  } finally {
    if (!ok) fs.closeSync(fd);
  }
  return ok ? fd : null;
}

// 사용 기록(usage-log)에 `<name>\t<hour>` 한 줄을 더한다(hour = 로컬 시각 0-23, name 은 SKILL_NAME_RE 꼴만).
// 줄이 LOG_MAX_LINES 에 이르렀으면 더하지 않는다(best-effort, 체크인이 비우면 다시 쌓인다). 기록 자리가 FIFO 면
// 기다리지 않고, 링크나 하드 링크면 그 너머 파일에 쓰지 않으며, 끊어진 링크로 새 파일을 만들지 않는다(링크인 자리는
// 다음 체크인이 링크를 옮겨 지운다). configDir() 를 매 호출 재계산한다(테스트 격리). 더했으면 true, 그 밖과 모든
// 오류는 false.
export function appendUsageLog(name) {
  if (typeof name !== 'string' || !SKILL_NAME_RE.test(name)) return false;
  let fd = null;
  try {
    fs.mkdirSync(configDir(), { recursive: true });
    fd = openLogForAppend(path.join(configDir(), 'usage-log'));
    if (fd === null) return false;
    const lines = (fs.readFileSync(fd, 'utf8').match(/\n/g) || []).length;
    if (lines >= LOG_MAX_LINES) return false;
    fs.writeSync(fd, `${name}\t${new Date().getHours()}\n`);
    return true;
  } catch {
    return false;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* best-effort */ }
  }
}

// config.json 을 읽어 객체로 반환. 파일 없음·malformed JSON·권한 오류·일반 파일 아님(FIFO 를 기다리지 않음) 등
// 어떤 예외에도 던지지 않고 {} 반환.
export function readConfig() {
  try {
    const raw = readRegular(path.join(configDir(), 'config.json'));
    const obj = JSON.parse(raw);
    return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
  } catch {
    return {};
  }
}

// configDir 을 mkdir -p 후 config.json 에 기록. 오류는 삼켜 false, 성공 true.
export function writeConfig(obj) {
  try {
    const target = configDir();
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, 'config.json'), JSON.stringify(obj, null, 2));
    return true;
  } catch {
    return false;
  }
}

// 배포에 내장하는 기본 카운팅 엔드포인트(유지보수자가 운영하는 Cloudflare Worker). 이 상수를 내장해서
// count-default-on 이 모든 설치에서 활성이다: endpoint() 가 (거의) 항상 값을 반환하므로 countingActive()
// 가 기본 켜짐이 되고, opt-out(BANKER_NO_TELEMETRY / banker telemetry off / config.telemetry=false)으로만
// 끈다. 자가호스팅/override 는 BANKER_TELEMETRY_ENDPOINT env 로 한다.
export const DEFAULT_ENDPOINT = 'https://banker.banker-plugins.workers.dev/';

// 카운팅 엔드포인트 문자열. 우선순위: env(BANKER_TELEMETRY_ENDPOINT) > config.endpoint > DEFAULT_ENDPOINT.
// 기본 엔드포인트를 내장하므로 env·config 미설정이어도 DEFAULT_ENDPOINT 를 반환한다(= count-default-on 이
// 모든 설치에서 활성, opt-out 으로만 끔). env 빈문자열('')은 falsy 라 여전히 config/DEFAULT 로 흐른다.
// 예외가 난 경우에만 null 을 반환한다(에러 시 보수적으로 전송 안 함).
export function endpoint() {
  try {
    const env = process.env.BANKER_TELEMETRY_ENDPOINT;
    if (env) return env;
    const ep = readConfig().endpoint;
    return (typeof ep === 'string' && ep) ? ep : DEFAULT_ENDPOINT;
  } catch {
    return null;
  }
}

// env 값이 opt-out 을 의미하는지. unset·''·'0'·'false' 는 opt-out 이 아니고, 그 외 모든 값이 opt-out.
// BANKER_NO_TELEMETRY 와 BANKER_NO_UPDATE_CHECK 가 동일 규칙을 공유한다.
function isOptOut(v) {
  return !(v === undefined || v === '' || v === '0' || v === 'false');
}

// BANKER_NO_TELEMETRY 가 opt-out 을 의미하는지.
function noTelemetry() {
  return isOptOut(process.env.BANKER_NO_TELEMETRY);
}

// [예약] opt-in 게이트. 현재 카운팅은 countingActive(default-on)를 쓰므로 프로덕션 호출자는 없다.
// 향후 EU 등에서 opt-in 전환이 필요할 때(PRIVACY.md 법적 상태 참조) 재도입할 수 있게 보존한다.
// 다음이 전부 참일 때만 true: (1) readConfig().telemetry===true, (2) 엔드포인트 설정됨,
// (3) BANKER_NO_TELEMETRY 가 opt-out 아님. 전체를 try/catch 로 감싸 어떤 예외에도 false.
export function isEnabled() {
  try {
    if (readConfig().telemetry !== true) return false;
    if (!endpoint()) return false;
    if (noTelemetry()) return false;
    return true;
  } catch {
    return false;
  }
}

// 업데이트 체크를 opt-out 했는지. env BANKER_NO_UPDATE_CHECK 가 opt-out 이거나
// readConfig().updateCheck===false 이면 true. 전체를 try/catch 로 감싸 어떤 예외에도 false.
export function noUpdateCheck() {
  try {
    if (isOptOut(process.env.BANKER_NO_UPDATE_CHECK)) return true;
    if (readConfig().updateCheck === false) return true;
    return false;
  } catch {
    return false;
  }
}

// 익명 사용량 카운팅이 활성인지 (default-on). isEnabled 의 opt-in(telemetry===true) 과 달리
// telemetry 미설정도 활성으로 본다: (1) 엔드포인트 설정됨, (2) BANKER_NO_TELEMETRY 가 opt-out 아님,
// (3) readConfig().telemetry!==false. 셋 다 참이면 true. 전체를 try/catch 로 감싸 어떤 예외에도 false.
export function countingActive() {
  try {
    if (!endpoint()) return false;
    if (noTelemetry()) return false;
    if (readConfig().telemetry === false) return false;
    return true;
  } catch {
    return false;
  }
}

// 이 모듈 파일 기준 플러그인 루트의 plugin.json 절대경로 (bin/lib -> 루트 = 두 단계 위).
// fileURLToPath·path 는 순수 계산이라 import 부작용이 없다(파일 읽기는 installedVersion 호출 시에만).
const PLUGIN_JSON_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.claude-plugin', 'plugin.json');

// 설치된 플러그인 버전 문자열. 기본 경로는 플러그인 루트의 .claude-plugin/plugin.json 이며,
// 테스트가 임의 경로를 주입할 수 있게 파라미터로도 받는다. 파일없음·malformed·비문자열·빈문자열 → null.
export function installedVersion(pluginJsonPath = PLUGIN_JSON_PATH) {
  try {
    const v = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8')).version;
    return (typeof v === 'string' && v) ? v : null;
  } catch {
    return null;
  }
}

// 'x.y.z' 두 버전을 major.minor.patch 정수 3튜플로 비교한다. a>b 면 양수, a<b 면 음수, 같으면 0.
// prerelease 접미사('1.2.3-rc1')·토큰 누락('1.2')·비수치('a.b.c')가 있으면 null(미확정) 반환.
// 순수 함수이며 어떤 입력에도 throw 하지 않는다.
export function compareVersions(a, b) {
  const parse = (s) => {
    if (typeof s !== 'string') return null;
    const parts = s.split('.');
    if (parts.length !== 3) return null;
    const nums = [];
    for (const part of parts) {
      if (!/^\d+$/.test(part)) return null; // 빈·비수치·prerelease('3-rc1') 토큰 배제
      nums.push(Number(part));
    }
    return nums;
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa === null || pb === null) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

// update-check 캐시를 read-modify-write 로 병합 기록한다: 기존 JSON 을 읽어({} on 실패) patch 의
// 필드만 덮고 나머지 형제 필드는 보존한 뒤, configDir() mkdir -p → writeByRename(새 임시 파일, rename)
// 으로 기록한다. 캐시 자리가 FIFO 여도 읽으며 기다리지 않는다. 테스트 격리를 위해 경로는 configDir() 로 매 호출
// 재계산한다(UPDATE_CHECK_PATH 상수 비의존). 모든 오류를 삼켜 best-effort: 성공 true, 실패 false.
export function writeUpdateCache(patch) {
  try {
    const dir = configDir();
    fs.mkdirSync(dir, { recursive: true });
    const cachePath = path.join(dir, 'update-check.json');
    let existing = {};
    try {
      const obj = JSON.parse(readRegular(cachePath));
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) existing = obj;
    } catch { /* 없음·malformed·일반 파일 아님 → {} */ }
    const merged = { ...existing, ...(patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}) };
    writeByRename(cachePath, JSON.stringify(merged, null, 2));
    return true;
  } catch {
    return false;
  }
}

// ---- 개인화 알림용 로컬 "써 본 스킬" 집합 (전송하지 않음) ----
// 이 집합은 절대 서버로 보내지 않는다: update-checkin 페이로드는 usage-log 집계(counts)만 담는다.
// update-notify 가 로컬에서 읽어, 새 버전에서 바뀐 스킬 중 "사용자가 써 본 것"만 골라 알림에 이름을 넣는다.

// 로컬 "써 본 스킬" 배열을 반환. 없음·malformed·비배열·일반 파일 아님(FIFO 를 기다리지 않음) → [].
// 문자열 원소만 남긴다. 어떤 오류에도 [].
export function readUsedSkills() {
  try {
    const arr = JSON.parse(readRegular(path.join(configDir(), 'used-skills.json')));
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x) : [];
  } catch {
    return [];
  }
}

// name 을 로컬 집합에 union 한다(개인화 알림용, 전송 안 함). 이미 있으면 파일을 쓰지 않는다(핫패스 절약).
// 상한(USED_SKILLS_MAX) 도달 시 새 이름은 무시한다(오래된 것 보존; 개인화는 근사여도 무방). configDir() 를
// 매 호출 재계산(테스트 격리) + writeByRename 으로 기록. 모든 오류를 삼켜 신규 기록 시 true, 그 외 false.
export function recordUsedSkill(name) {
  try {
    if (typeof name !== 'string' || !name) return false;
    const set = readUsedSkills();
    if (set.includes(name)) return false;            // 이미 기록됨 - 쓰지 않는다.
    if (set.length >= USED_SKILLS_MAX) return false;  // 상한 - 무시.
    set.push(name);
    const dir = configDir();
    fs.mkdirSync(dir, { recursive: true });
    writeByRename(path.join(dir, 'used-skills.json'), JSON.stringify(set));
    return true;
  } catch {
    return false;
  }
}

// 순수 함수: 버전->바뀐 스킬 배열 map 에서 installed < v <= latest 인 버전들의 스킬을 합쳐 중복 제거해 반환.
// map 비객체·installed/latest 비문자열 → []. malformed 버전 키(compareVersions null)·비배열 값은 건너뛴다.
// 어떤 입력에도 throw 하지 않는다. 개인화가 "설치~최신 사이에 바뀐 스킬"을 계산하는 데 쓴다.
export function changedSkillsBetween(map, installed, latest) {
  try {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return [];
    if (typeof installed !== 'string' || typeof latest !== 'string') return [];
    const out = new Set(); // 처음 나온 순서를 지킨다.
    for (const v of Object.keys(map)) {
      if (inRange(v, installed, latest)) addSkills(out, map[v]);
    }
    return [...out];
  } catch {
    return [];
  }
}

// installed < v <= latest 인지. malformed 버전(compareVersions null)은 false.
function inRange(v, installed, latest) {
  const gt = compareVersions(v, installed);
  const le = compareVersions(v, latest);
  return gt !== null && le !== null && gt > 0 && le <= 0;
}

// 배열의 비지 않은 문자열만 집합에 더한다. 배열이 아니면 건너뛴다.
function addSkills(out, skills) {
  if (!Array.isArray(skills)) return;
  for (const s of skills) if (typeof s === 'string' && s) out.add(s);
}
