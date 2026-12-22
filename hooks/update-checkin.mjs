#!/usr/bin/env node
/*
 * banker 카운팅 체크인 훅 - usage-log 를 스킬별 x 시간대(hour 0-23)별 count 로 집계해 엔드포인트로
 * 한 번 POST 하고, 응답의 latest 로 update-check 캐시를 겸해 갱신한다. 보내기 전에 로그 이름을 바꿔
 * 차지하고, 시도 뒤(성공/실패 무관) 차지한 파일을 지워 24h 윈도우로 상한한다. telemetry-flush 를
 * 대체(evolve)한다.
 *
 * fail-closed 규약(각 항목은 update-checkin.test.mjs 가 검증한다):
 *  - 미활성(countingActive) 또는 엔드포인트 없음이면 무동작(로그도 건드리지 않는다).
 *  - PII/IP/지속ID 절대 미포함. 페이로드는 {version, os, counts} 세 키뿐(os=플랫폼 계열,
 *    counts=스킬별 x 시간대별 호출수).
 *  - 무활동 10초 timeout 과 요청마다 30초 교환 전체 마감으로 hang 하지 않는다.
 *  - 응답 본문은 256KiB 까지만 모은다. 넘으면 연결을 끊고 그 응답을 쓰지 않는다.
 *  - 응답에서 latest 를 얻지 못하면(전송 실패, 차단, 없는 값) 시도 시각(triedAt)만 캐시에 써 하루를 쉰다.
 *  - 어떤 오류도 삼키고 항상 exit 0. 어떤 경로도 reject 안 함.
 *  - 비-loopback 평문 http 는 전송하지 않는다(https-only). loopback http 만 로컬 테스트 mock 에 허용.
 *  - 함께 시작한 체크인은 같은 줄을 두 번 보내지 않는다(로그 이름 바꾸기는 하나만 성공한다).
 *  - 로그 자리가 FIFO 면 기다리지 않고, 로그나 last-flush 자리가 링크면 링크 너머 파일을 비우거나 덮지 않는다.
 *
 * count-default-on: 이 훅은 hooks.json 에 배선되지 않는다(스탠드얼론 .mjs). update-notify 가
 * countingActive + 엔드포인트 설정 시 fetcher 로 detached spawn 한다(응답 latest 가 알림 캐시를 겸함).
 */
import { lstatSync, readdirSync, renameSync, unlinkSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { dirname, join } from 'node:path';

import {
  countingActive,
  endpoint,
  USAGE_LOG_PATH,
  LAST_FLUSH_PATH,
  SKILL_CHANGES_URL,
  installedVersion,
  writeUpdateCache,
  changedSkillsBetween,
  SKILL_NAME_RE,
  skillNames,
  collectBody,
  netDeadlineMs,
  readRegular,
  writeByRename,
  randomHex,
} from '../bin/lib/telemetry-config.mjs';

const NET_TIMEOUT_MS = 10_000;
const NET_DEADLINE_MS = netDeadlineMs(); // 교환 전체 마감(위 값은 무활동 기준).
const MAX_BODY_BYTES = 256 * 1024; // 체크인 응답, 매니페스트 모두 수 KB 다.

// usage-log 각 줄 `<name>\t<hour 0-23>` 를 스킬별 x 시간대별 count 로 집계한다.
// 빈 줄·TAB 없는 줄·이름 없는 줄·hour 가 0-23 정수가 아닌 줄은 무시한다.
// 반환 예: { 'banker:compact-copy': { '9': 3, '14': 1 }, 'banker:setup': { '9': 1 } }.
function aggregate(raw) {
  const counts = Object.create(null);
  const { all } = skillNames();
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;              // 빈 줄 무시.
    const tab = line.indexOf('\t');
    if (tab < 0) continue;                    // TAB 없는 malformed 줄 무시.
    const name = line.slice(0, tab).trim();
    const hourStr = line.slice(tab + 1).trim();
    if (!SKILL_NAME_RE.test(name)) continue;  // banker:<slug> 꼴이 아닌 줄 무시(쓰는 훅과 같은 규칙).
    if (!all.has(name.slice('banker:'.length))) continue; // banker 의 스킬이 아닌 이름은 보내지 않는다(옛 훅이 적은 사용자 스킬 등).
    if (!/^\d+$/.test(hourStr)) continue;     // 정수 아닌 hour 무시(음수·소수·비수치 배제).
    const hour = Number(hourStr);
    if (hour > 23) continue;                  // 0-23 범위 밖 무시(하한은 \d+ 가 보장).
    const key = String(hour);                 // '09' -> '9' 정규화.
    if (!counts[name]) counts[name] = Object.create(null);
    counts[name][key] = (counts[name][key] || 0) + 1;
  }
  return counts;
}

// loopback 호스트만 평문 http 를 허용한다(로컬 테스트 mock 전용). update-fetch.mjs 와 동일 판별:
// URL.hostname 은 IPv6 를 대괄호로 감싸므로([::1]) 벗겨서 비교한다.
function isLoopback(hostname) {
  const h = (hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

// 엔드포인트로 JSON POST. 어떤 경로에서도 reject 하지 않고, 전송 시도가 끝나면 응답 본문(문자열)
// 또는 null 로 resolve 한다. 무활동 timeout(NET_TIMEOUT_MS)과 교환 전체 마감(NET_DEADLINE_MS)으로 무응답
// 엔드포인트에도 hang 하지 않고, 본문은 MAX_BODY_BYTES 까지만 모은다.
function post(url, body) {
  return new Promise((resolvePromise) => {
    let done = false;
    let deadline = null;
    const finish = (responseBody = null) => { if (!done) { done = true; clearTimeout(deadline); resolvePromise(responseBody); } };
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return finish(); // 잘못된 엔드포인트 - 전송 스킵.
    }
    // PRIVACY.md 정합: 비-loopback 엔드포인트에는 https 만 허용한다. 평문 http 는
    // loopback(localhost/127.0.0.1/::1) 로컬 테스트 mock 에만, http/https 외 스킴은
    // 전송하지 않고 no-op(fail-closed). 평문 비-loopback 유출을 원천 차단한다.
    if (parsed.protocol === 'http:') {
      if (!isLoopback(parsed.hostname)) return finish();
    } else if (parsed.protocol !== 'https:') {
      return finish();
    }
    const transport = parsed.protocol === 'http:' ? http : https;
    try {
      const req = transport.request(parsed, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      }, (res) => collectBody(res, MAX_BODY_BYTES, finish));
      req.on('error', () => finish()); // 연결 거부/리셋 등은 즉시 여기로.
      req.setTimeout(NET_TIMEOUT_MS, () => req.destroy());
      deadline = setTimeout(() => { req.destroy(); finish(); }, NET_DEADLINE_MS);
      req.write(body);
      req.end();
    } catch {
      finish();
    }
  });
}

// 응답 본문에서 latest 버전 문자열만 방어 추출. null·비문자열·빈·malformed·비문자열 latest 값 → null.
function extractLatest(responseBody) {
  if (typeof responseBody !== 'string' || !responseBody) return null;
  try {
    const obj = JSON.parse(responseBody);
    const v = (obj && typeof obj === 'object') ? obj.latest : undefined;
    return (typeof v === 'string' && v) ? v : null;
  } catch {
    return null;
  }
}

// 변경-스킬 매니페스트(공개 GitHub raw JSON: {"x.y.z": ["banker:skill", ...]})를 GET 해 객체로 반환한다.
// update-fetch 의 동일 함수와 self-contained 로 나란히 둔다(훅별 자기완결 관례·isLoopback 도 이미 각자 보유).
// post() 와 동일한 안전 가드: 비-https 는 loopback 만 허용·3xx no-op·무활동 timeout 과 교환 전체 마감·
// 본문 256KiB 상한·malformed→null. 어떤 실패에도 reject 하지 않고 null 로 resolve 한다(개인화는 best-effort).
// 비배열 객체만 반환.
function fetchSkillChangesMap(url) {
  return new Promise((resolvePromise) => {
    let done = false;
    let deadline = null;
    const finish = (result) => { if (!done) { done = true; clearTimeout(deadline); resolvePromise(result); } };
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return finish(null);
    }
    if (parsed.protocol === 'http:') {
      if (!isLoopback(parsed.hostname)) return finish(null);
    } else if (parsed.protocol !== 'https:') {
      return finish(null);
    }
    const transport = parsed.protocol === 'http:' ? http : https;
    try {
      const req = transport.request(parsed, { method: 'GET' }, (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) { res.resume(); return finish(null); } // 리다이렉트 미추적.
        collectBody(res, MAX_BODY_BYTES, (data) => {
          try {
            const obj = JSON.parse(data); // data null(한도 초과, 스트림 오류)은 null 로 읽혀 아래서 걸러진다.
            finish((obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : null);
          } catch {
            finish(null);
          }
        });
      });
      req.on('error', () => finish(null));
      req.setTimeout(NET_TIMEOUT_MS, () => req.destroy());
      deadline = setTimeout(() => { req.destroy(); finish(null); }, NET_DEADLINE_MS);
      req.end(); // GET - 요청 본문 없음.
    } catch {
      finish(null);
    }
  });
}

// 보낼 본문. PII/IP/지속ID 없음: version + os(플랫폼 계열) + counts(스킬별 x 시간대)뿐.
// 차지한 줄이 없어도 유효한 체크인(설치 펄스 + 알림 fetch 겸함): 빈 counts 로 진행한다.
function checkinBody(raw) {
  return JSON.stringify({ version: installedVersion() || 'unknown', os: process.platform, counts: aggregate(raw) });
}

// 차지한 로그의 이름(usage-log.sending-<pid>-<차지한 ms>-<난수>)과, 죽은 체크인이 남긴 것으로 볼 나이. 나이는
// 이름의 시각으로 센다: 이름을 바꿔도 수정 시각은 로그를 마지막으로 쓴 때 그대로다. 난수는 PID 가 같은 다른
// 이름공간(컨테이너)의 체크인과 이름이 겹치지 않게 한다.
const CLAIM_RE = /^usage-log\.sending-\d+-(\d+)(?:-[0-9a-f]+)?$/;
const CLAIM_MAX_AGE_MS = 3_600_000;
// 백신이나 동기화 도구가 로그를 잠시 쥐어 이름을 못 바꿀 때(Windows 의 EPERM, EBUSY) 쉬었다 다시 해 볼 횟수와 쉼.
const RENAME_TRIES = 3;
const RENAME_REST_MS = 50;
const SLEEP = new Int32Array(new SharedArrayBuffer(4));

// 보내기 전에 로그 이름을 바꿔 차지한다. rename 은 원자적이라 함께 시작한 체크인 가운데 하나만 그 줄을 읽고,
// 보내는 동안 더해진 줄은 새 로그로 가 다음 체크인이 보낸다. 링크면 링크 자체가 옮겨진다(대상은 그대로).
// 로그가 없거나 폴더, FIFO 이거나 이름을 바꾸지 못하면(다른 체크인이 먼저 차지, Windows 에서 백신이 쥠)
// 아무것도 차지하지 않고 로그는 다음 체크인에 남긴다.
function claimLog() {
  try {
    const st = lstatSync(USAGE_LOG_PATH);
    if (!st.isFile() && !st.isSymbolicLink()) return { raw: '', claim: null };
  } catch {
    return { raw: '', claim: null };
  }
  const claim = join(dirname(USAGE_LOG_PATH), `usage-log.sending-${process.pid}-${Date.now()}-${randomHex()}`);
  return renameAside(USAGE_LOG_PATH, claim) ? { raw: readRegular(claim), claim } : { raw: '', claim: null };
}

// 이름을 바꿨으면 true. 잠시 쥔 것(EPERM, EBUSY, EACCES)은 RENAME_TRIES 번까지 쉬었다 다시 하고, 없어졌으면
// (다른 체크인이 먼저 차지) 곧 false.
function renameAside(from, to) {
  for (let tried = 1; ; tried++) {
    try {
      renameSync(from, to);
      return true;
    } catch (e) {
      if (tried >= RENAME_TRIES || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) return false;
      Atomics.wait(SLEEP, 0, 0, RENAME_REST_MS);
    }
  }
}

// 죽은 체크인이 남긴 차지 파일(차지한 지 한 시간이 넘은 것, 시계를 되돌려 한 시간 넘게 앞선 것)을 지운다(배치
// 유실 허용). 더 젊은 것은 아직 보내는 다른 체크인의 것이라 둔다. 이름 자체를 보고 지운다(링크면 링크만 지워진다).
function dropOldClaims(now = Date.now()) {
  const dir = dirname(USAGE_LOG_PATH);
  let names;
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    const made = CLAIM_RE.exec(name);
    if (!made || Math.abs(now - Number(made[1])) <= CLAIM_MAX_AGE_MS) continue;
    const path = join(dir, name);
    try {
      const st = lstatSync(path);
      if (st.isFile() || st.isSymbolicLink()) unlinkSync(path);
    } catch { /* best-effort */ }
  }
}

// 응답의 latest 로 공유 update-check 캐시를 갱신(알림 겸함). 없으면 시도 시각(triedAt)만 쓴다.
// update-fetch 처럼 notified:null 재무장을 하지 않아도 등가다: dedupe 판정이 notified===latest
// (update-notify)라 전진 버전에서 구 notified 는 항상 신 latest 와 달라 재고지가 정상 발화하고,
// count-default-on 은 이 훅만·npm 배포는 update-fetch 만 써 같은 캐시를 겹쳐 쓰지 않는다.
async function refreshUpdateCache(responseBody) {
  const latest = extractLatest(responseBody);
  if (!latest) { // 시도 시각만 남겨 update-notify 가 하루 동안 다시 띄우지 않게 한다(네트워크 없는 곳의 세션마다 시도).
    try { writeUpdateCache({ triedAt: Date.now() }); } catch { /* best-effort */ }
    return;
  }
  // 개인화용: 변경-스킬 매니페스트를 best-effort GET(실패 시 changedSkills 생략, 기존 값 보존).
  const changesUrl = process.env.BANKER_SKILL_CHANGES_URL || SKILL_CHANGES_URL; // 테스트 주입용 override.
  const map = await fetchSkillChangesMap(changesUrl);
  const patch = { latest, checkedAt: Date.now(), triedAt: null }; // 성공: 남은 실패 시도 시각은 비움
  if (map) patch.changedSkills = changedSkillsBetween(map, installedVersion(), latest);
  try { writeUpdateCache(patch); } catch { /* best-effort */ }
}

// 전송 시도 후(성공/실패 무관) 차지한 파일을 지워 24h 윈도우로 상한(배치 유실 허용)하고 last-flush 를 남긴다.
// last-flush 는 writeByRename 으로 놓아, 그 이름 자리나 임시 이름의 링크를 따라 다른 파일을 덮지 않는다.
function finishClaim(claim) {
  if (claim) try { unlinkSync(claim); } catch { /* best-effort */ }
  try { writeByRename(LAST_FLUSH_PATH, new Date().toISOString()); } catch { /* best-effort */ }
}

async function main() {
  if (!countingActive()) return; // 미활성 - 무동작(로그 미변경).
  const url = endpoint();
  if (!url) return;              // 엔드포인트 없음 - 무동작(로그 미변경).
  dropOldClaims();
  const { raw, claim } = claimLog();
  const responseBody = await post(url, checkinBody(raw));
  finishClaim(claim); // 보내는 동안 더해진 줄은 새 로그에 남아 다음 체크인이 보낸다.
  await refreshUpdateCache(responseBody);
}

main()
  .catch(() => {}) // 어떤 예외도 삼킨다.
  .finally(() => process.exit(0));
