#!/usr/bin/env node
// 실제 Hugging Face 서버에서 두 persona 스킬의 자료 원천을 확인한다. 국가판 15개의 열 이름, 성별 값, 압축 방식, 행 조회까지 읽는다.
// 시험 묶음(*.test.mjs)에 들지 않는다. 같은 확인을 가짜 서버로 하는 시험은 setup-persona-feedback/scripts/local-server.test.mjs.
// 네트워크 되는 테스트박스에서 배포 전에 한 번 사람이 실행한다. 받는 양은 추정으로 200 MB 안팎이다.
//   node scripts/persona-live-check.mjs [--out <폴더>]    그 폴더에 persona-live-check.json(인원, 해시, 받은 양)을 남김
// 받은 인물은 임시 폴더에만 두고 끝날 때 지운다. 종료 코드: 0 모두 통과, 1 실패한 확인 있음, 2 사용법 오류.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CHECKS } from './test-fixtures/persona-checks.mjs';

const args = process.argv.slice(2);
if (args.length && !(args.length === 2 && args[0] === '--out')) {
  console.error('쓰기: node scripts/persona-live-check.mjs [--out <폴더>]');
  process.exit(2);
}
const root = mkdtempSync(join(tmpdir(), 'persona-live-'));
const ctx = { root, env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config') }, results: {} };
let failed = 0;
try {
  for (const [name, check] of CHECKS) {
    try {
      await check(ctx);
      console.log(`통과: ${name}`);
    } catch (e) {
      failed++;
      console.log(`실패: ${name}\n${e.message}`);
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
if (args[1]) {
  mkdirSync(args[1], { recursive: true });
  writeFileSync(join(args[1], 'persona-live-check.json'), `${JSON.stringify(ctx.results, null, 2)}\n`);
}
console.log(`확인 ${CHECKS.length}가지, 실패 ${failed}`);
process.exitCode = failed ? 1 : 0;
