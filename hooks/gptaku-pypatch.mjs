#!/usr/bin/env node
/*
 * gptaku-core py.sh 패치 훅 (Claude Code SessionStart 전용).
 *
 * gptaku-core 는 banker 와 따로 업데이트되어 새 판 폴더가 생기면 패치가 없다. 그래서 세션을 시작할 때마다
 * installed_plugins.json 이 가리키는 판의 hooks/py.sh 를 보고, 고칠 모양(원본)이면 bin/lib/gptaku-pypatch.mjs 의 applyOne 으로
 * 고치고 검증한다. 옛 판 폴더와 Codex 설치본은 banker gptaku-patch(update-banker 2c)가 다룬다.
 *   - 고칠 것이 없으면(gptaku-core 없음, py.sh 없음, 이미 적용됨, 모양 다름) py.sh 만 읽고 아무것도 찍지 않는다.
 *   - 시작부터 3.5초 안에 끝낸다(훅 제한 5초). 시간이 모자라면 고치지 않고 다음 세션에 한다. 고치는 도중에 끊겨도
 *     py.sh 는 원본이거나 검증된 글이다(새 글은 임시 파일에서 검증한 뒤에만 rename).
 *   - 고쳤으면 한 줄 알린다. 실패와 검증이 시간 안에 끝나지 않은 경우(느린 PC)는 그 py.sh 글에 한 번 알리고 하루 동안
 *     다시 시도하지 않는다(그동안 세션 시작이 느려지지 않게). banker gptaku-patch 는 시간 제한 없이 바로 다시 할 수 있다.
 *     "Python 3.8 이상 없음" 은 한 번 알리되 다음 세션에도 다시 찾는다(설치하면 바로 고친다).
 *     같은 세션에서 앞 판이 검증에 시간을 써서 남은 시간이 모자라 시작하지 못한 판은 미루지 않고 다음 세션에 바로
 *     다시 한다. 앞 판이 없거나 검증까지 가지 않았는데 시간이 모자라면 느린 PC 로 보고 하루 미룬다.
 *     알림 기록은 py.sh 글과 알린 종류로 남겨, 같은 글이라도 다른 종류(예: 느림 뒤 없음)는 다시 알린다.
 *     이 기록은 banker 설정 폴더의 gptaku-pypatch.json 이다.
 *   - BANKER_NO_GPTAKU_PATCH=1 이면 아무것도 하지 않는다.
 *   - 같은 세션 시작에서 gptaku-core 의 훅도 함께 돌므로, 새 판의 첫 세션에서는 그 훅의 오류가 한 번 더 보일 수 있다.
 * hooks/hooks.json(Claude Code)에만 등록한다. Codex 훅은 이 파일을 쓰지 않아 banker-hooks-rev 가 바뀌지 않는다.
 * 어떤 오류도 삼키고 늘 종료 0.
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { DEFERRED, SHORT_OF_TIME, applyOne, pythonState, shState, survey, targets } from '../bin/lib/gptaku-pypatch.mjs';
import { configDir, readRegular, writeByRename } from '../bin/lib/telemetry-config.mjs';

const BUDGET_MS = 3500;
const RETRY_MS = 24 * 60 * 60 * 1000;
const STATE = () => path.join(configDir(), 'gptaku-pypatch.json');
// 글이 같으면 같은 값. 시작마다 node:crypto 를 불러오지 않으려고 FNV-1a 를 쓴다(비밀 아님, 같은 글인지만 본다).
const hash = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return `${s.length}:${h.toString(16)}`; };

function drainStdin() {
  return new Promise((done) => {
    process.stdin.on('data', () => {});
    process.stdin.on('end', done);
    process.stdin.on('error', done);
  });
}

/** { failed: { <py.sh>: { hash, at } }, told: { <py.sh>: { hash, kinds: [종류...] } } } */
function readState() {
  try {
    const j = JSON.parse(readRegular(STATE()));
    return { failed: j?.failed && typeof j.failed === 'object' ? j.failed : {}, told: j?.told && typeof j.told === 'object' ? j.told : {} };
  } catch { return { failed: {}, told: {} }; }
}

function saveState(st) {
  try { fs.mkdirSync(configDir(), { recursive: true }); writeByRename(STATE(), JSON.stringify(st)); } catch { /* 다음 세션에 다시 */ }
}

/** 하루 안에 같은 글로 실패한 py.sh 면 참. */
const recentlyFailed = (st, x, now) => st.failed[x.file]?.hash === hash(x.src) && now - st.failed[x.file].at < RETRY_MS;

/**
 * 결과 하나를 기록에 넣고, 알릴 줄이면 돌려준다. 시간 안에 끝내지 못한 것은 실패처럼 하루 미루고 한 번 알린다.
 * spent: 이 세션에서 앞 판이 검증에 시간을 썼음. 그 때문에 시작하지 못한 판은 다음 세션에 바로 다시.
 */
function note(st, x, r, now, spent) {
  if (spent && r.text.includes(SHORT_OF_TIME)) return null;
  const deferred = r.text.includes(DEFERRED);
  if (r.kind === 'fail' || deferred) st.failed[x.file] = { hash: hash(x.src), at: now };
  if (deferred) return tellOnce(st, x, r, 'slow');
  if (r.kind === 'ok' || r.kind === 'fail') return r.text.replace(/^\S+\s+/, '');
  return r.noPython ? tellOnce(st, x, r, 'none') : null;
}

/** 그 py.sh 글에 그 종류(slow, none)를 처음 알릴 때만 줄을 돌려준다. 글이 바뀌면 다시 센다. */
function tellOnce(st, x, r, kind) {
  const h = hash(x.src);
  const prev = st.told[x.file];
  const kinds = prev?.hash === h && Array.isArray(prev.kinds) ? prev.kinds : [];
  if (kinds.includes(kind)) return null;
  st.told[x.file] = { hash: h, kinds: [...kinds, kind] };
  return r.text.replace(/^\S+\s+/, '');
}

/** 이번 세션의 알림 줄들과 고쳤는지. 고칠 것이 없으면 { lines: [] }. */
export function sessionPatch(env = process.env, start = Date.now()) {
  if (env.BANKER_NO_GPTAKU_PATCH === '1') return { lines: [] };
  const originals = targets(env, { installedOnly: true }).map(survey).filter((x) => x.state === 'original');
  if (!originals.length) return { lines: [] };
  const st = readState();
  const todo = originals.filter((x) => !recentlyFailed(st, x, start));
  if (!todo.length) return { lines: [] };
  const deadline = start + BUDGET_MS;
  let probed; let shOk;
  const opts = { deadline, probe: () => (probed ??= pythonState(env, deadline)), sh: () => (shOk ??= shState(env, deadline)) };
  const results = todo.map((x) => [x, applyOne(x, env, opts)]);
  let spent = false;
  const lines = results.map(([x, r]) => { const l = note(st, x, r, start, spent); spent ||= Boolean(r.tried); return l; }).filter(Boolean);
  saveState(st);
  return { lines, patched: results.some(([, r]) => r.kind === 'ok') };
}

async function main() {
  await drainStdin();
  const { lines, patched } = sessionPatch();
  if (!lines.length) return;
  const tail = patched ? ' (되돌리기: banker gptaku-patch --revert, 끄기: BANKER_NO_GPTAKU_PATCH=1)' : ' (끄기: BANKER_NO_GPTAKU_PATCH=1)';
  const msg = `banker: ${lines.join('; ')}. Python 3.6 이 PATH 앞에 있는 환경(RHEL8 등)의 gptaku-core 훅 SyntaxError 대응${tail}`;
  process.stdout.write(JSON.stringify({ systemMessage: msg }));
}

const ranAs = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  main().catch(() => {}).finally(() => process.exit(0));
}
