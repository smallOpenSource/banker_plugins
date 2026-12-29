// judge.mjs 가 좋은 기록은 통과시키고, 망가뜨린 기록은 하나도 통과시키지 않는지 봄. 쓰기: node judge-selftest.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-'));
const EXPECT = JSON.parse(fs.readFileSync(path.join(HERE, 'expect.json'), 'utf8'));
const ALLOW = fs.readFileSync(path.join(HERE, 'skip-allow.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));
const JOBS = [['blender', 'arm64', '5.3.1'], ['vbg-arm64', 'arm64'], ['vbg-x64', 'x64'], ['safari', 'arm64'], ['fast', 'arm64'], ['office', 'arm64']];
const FILES = ['a.test.mjs', 'b/c.test.mjs'], tapName = (n) => n.replace(/[\\#]/g, '\\$&');

function goodTap(step, want) {
  const skips = ALLOW.filter((a) => a[0] === step), again = ALLOW.filter((a) => a[1] === `again:${step}`), lines = [];
  for (const [, , name, why] of skips) lines.push(`${tapName(name)} # SKIP ${why}`);
  for (const [, , name] of again) lines.push(tapName(name));
  while (lines.length < (want.tests ?? skips.length + again.length + 5)) lines.push(`시험 ${lines.length}`);
  return `TAP version 13\n${lines.map((l, i) => `# Subtest: ${l}\nok ${i + 1} - ${l}\n  ---\n  duration_ms: 1\n  ...`).join('\n')}\n1..${lines.length}\n# tests ${lines.length}\n# suites 0\n# pass ${lines.length - skips.length}\n# fail 0\n# cancelled 0\n# skipped ${skips.length}\n# todo 0\n`;
}
function goodRecord(job, arch, blender) {
  const dir = fs.mkdtempSync(path.join(TMP, `${job}-`)), put = (name, text) => fs.writeFileSync(path.join(dir, name), text), rows = [{ kind: job, arch, node: '22.23.3' }];
  put('tools.tsv', `node\tv22\tx\n${blender ? `blender\tBlender ${blender}\tdmg\n` : ''}`);
  for (const step of EXPECT.jobs[job]) {
    const want = EXPECT.steps[step];
    rows.push({ step, secs: 1, code: 0, signal: null, timedOut: false, ...(want.files ? { files: FILES } : {}) });
    put(`${step}.log`, want.end ? `${'OK 확인\n'.repeat(want.ok ?? 0)}${want.end}\n뒤에 온 줄\n` : '');
    if (!want.end) put(`${step}.tap`, goodTap(step, want));
    if (want.files) put(`${step}.files.jsonl`, FILES.map((f) => `${JSON.stringify({ start: `/x/${f}` })}\n${JSON.stringify({ end: `/x/${f}`, ms: 1 })}\n`).join(''));
  }
  put('results.jsonl', rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  return dir;
}

const judge = (dir, args) => spawnSync(process.execPath, [path.join(HERE, 'judge.mjs'), dir, ...args], { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' } });
let bad = 0, seen = 0;
function check(what, args, breakIt, says) {
  const dir = goodRecord(...args), edit = (name, f) => { const p = path.join(dir, name), old = fs.readFileSync(p, 'utf8'), now = f(old); if (now === old) throw new Error(`${what}: 바뀐 것이 없음`); fs.writeFileSync(p, now); };
  breakIt?.(edit, dir);
  const r = judge(dir, args), last = r.stdout.trim().split('\n').pop(), ok = says ? r.status === 1 && /^JUDGE FAIL [1-9]/.test(last) && says.test(r.stdout) : r.status === 0 && last === `JUDGE PASS ${EXPECT.jobs[args[0]].length}`;
  seen += 1; if (!ok) { bad += 1; console.log(`BAD ${what}: 종료 ${r.status}\n${r.stdout.slice(-900)}${r.stderr}`); }
}

const [BL, , , SA, FA] = JOBS, res = (f) => (edit) => edit('results.jsonl', f), file = (name, f) => (edit) => edit(name, f);
const swap = (a, b) => (s) => s.replace(a, b), cut = (s) => s.slice(0, s.length / 2);
for (const j of JOBS) {
  check(`좋은 기록 ${j[0]}`, j);
  for (const step of EXPECT.jobs[j[0]]) {
    const one = (f) => res((s) => s.split('\n').flatMap((l) => (l.includes(`"step":"${step}"`) ? f(l) : [l])).join('\n')), text = EXPECT.steps[step].end ? `${step}.log` : `${step}.tap`;
    check(`${step} 이 빠짐`, j, one(() => []), /돌지 않음/);
    check(`${step} 이 두 번`, j, one((l) => [l, l]), /기록이 2번/);
    check(`${step} 의 끝 코드`, j, one((l) => [l.replace('"code":0', '"code":1')]), /끝 코드 1/);
    check(`${step} 의 신호`, j, one((l) => [l.replace('"code":0,"signal":null', '"code":null,"signal":"SIGSEGV"')]), /SIGSEGV/);
    check(`${step} 의 기록이 잘림`, j, file(text, EXPECT.steps[step].ok === 0 || EXPECT.steps[step].ok === null ? () => '' : cut), /잘림|끝 표지/);
    check(`${step} 의 기록이 없음`, j, (e, dir) => fs.unlinkSync(path.join(dir, text)), /TAP 이 없음|끝 표지/);
  }
}
const U = 'cbv-unit.tap', E = 'emg-unit.tap';
// 수는 기대표에서 읽음. 여기에 적어 두면 시험이 늘 때 바꿀 글을 찾지 못함
const N = EXPECT.steps['cbv-unit'].tests, P = EXPECT.steps['emg-unit'].tests - EXPECT.steps['emg-unit'].skipped;
check('시험 0개', BL, file(U, () => 'TAP version 13\n1..0\n# tests 0\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n'), /돈 시험이 없음/);
check('시험 하나가 줄었음', BL, file(U, (s) => s.replace(new RegExp(`# Subtest: 시험 ${N - 1}\\nok ${N}[^\\n]*\\n {2}---\\n[^\\n]*\\n {2}\\.\\.\\.`), '').replace(`1..${N}`, `1..${N - 1}`).replace(`tests ${N}`, `tests ${N - 1}`).replace(`pass ${N}`, `pass ${N - 1}`)), new RegExp(`시험 ${N - 1}, 기대 ${N}`));
check('줄만 빠짐', BL, file(U, swap('ok 7 - ', '# 7 - ')), /기록이 잘림/);
check('실패', BL, file(U, (s) => s.replace('ok 7 - ', 'not ok 7 - ').replace(`pass ${N}`, `pass ${N - 1}`).replace('fail 0', 'fail 1')), /실패: 시험 6/);
check('실패 줄이 있는데 요약은 0', BL, file(U, swap('ok 7 - ', 'not ok 7 - ')), /실패: 시험 6/);
check('취소', BL, file(U, (s) => s.replace(`pass ${N}`, `pass ${N - 1}`).replace('cancelled 0', 'cancelled 1')), /취소 1/);
check('할 일', BL, file(U, (s) => s.replace(`pass ${N}`, `pass ${N - 1}`).replace('todo 0', 'todo 1')), /할 일 1/);
check('도구가 없어 건너뜀', BL, file(U, (s) => s.replace(/(ok 7 - 시험 6)/, '$1 # SKIP 블렌더가 없음').replace(`pass ${N}`, `pass ${N - 1}`).replace('skipped 0', 'skipped 1')), /허용하지 않은 건너뜀: 시험 6/);
check('까닭 없는 건너뜀', BL, file(U, (s) => s.replace(/(ok 7 - 시험 6)/, '$1 # SKIP').replace(`pass ${N}`, `pass ${N - 1}`).replace('skipped 0', 'skipped 1')), /허용하지 않은 건너뜀: 시험 6/);
check('안쪽 시험의 건너뜀', BL, file(U, (s) => s.replace('ok 7 - ', '    ok 1 - 안쪽 # SKIP 없음\nok 7 - ').replace(`pass ${N}`, `pass ${N - 1}`).replace('skipped 0', 'skipped 1')), /허용하지 않은 건너뜀: 안쪽/);
check('요약에 없는 건너뜀', BL, file(U, (s) => s.replace(/(ok 7 - 시험 6)/, '$1 # SKIP 없음')), /건너뜀 줄 1, 요약 0/);
check('허용한 건너뜀 하나가 다른 것으로 바뀜', BL, file(E, (s) => s.replace(/ok 1 - .*/, 'ok 1 - 다른 것 # SKIP 도구 없음')), /허용하지 않은 건너뜀: 다른 것[\s\S]*기록에 없음/);
check('허용 목록의 시험이 돌았음', BL, file(E, (s) => s.replace(/(ok 1 - .*?) # SKIP .*/, '$1').replace(`pass ${P}`, `pass ${P + 1}`).replace('skipped 4', 'skipped 3')), /목록에서 뺌/);
check('BAD 한 줄', BL, file('emg-flow.log', swap('OK 확인', 'BAD 확인')), /BAD 확인/);
check('확인 하나가 줄었음', BL, file('emg-flow.log', swap('OK 확인\n', '')), /확인 19, 기대 20/);
check('다른 판의 블렌더', BL, file('tools.tsv', swap('5.3.1', '5.3.10')), /블렌더의 판/);
check('다른 칩', BL, res(swap('arm64', 'x64')), /러너의 칩/);
check('도구 기록이 빔', BL, file('tools.tsv', () => ''), /도구의 기록/);
check('상한을 넘김', BL, res(swap('"code":0,"signal":null,"timedOut":false', '"code":0,"signal":null,"timedOut":true')), /끝 코드|상한/);
check('모르는 단계', BL, res((s) => `${s}{"step":"덤","code":0}\n`), /기대표에 없는 단계/);
check('Safari 를 열지 못함', SA, file('safari.log', () => 'SAFARI-UNAVAILABLE 까닭\nSAFARI-FAIL\n'), /SAFARI-UNAVAILABLE 까닭/);
check('시험 파일 하나가 끝나지 않음', FA, file('fast.files.jsonl', (s) => s.split('\n').slice(0, 3).join('\n') + '\n'), /끝나지 않은 시험 파일 1개: b\/c/);
check('다시 돈다던 것이 거기서도 건너뜀', FA, file('omc-short.tap', (s) => s.replace(/(ok \d+ - a PINNED that is a socket.*)/, '$1 # SKIP no socket').replace(/pass (\d+)/, (m, n) => `pass ${n - 1}`).replace(/skipped (\d+)/, (m, n) => `skipped ${Number(n) + 1}`)), /omc-short 에서도 돌지 않음/);
check('빈 폴더', BL, (e, dir) => fs.unlinkSync(path.join(dir, 'results.jsonl')), /돌지 않음/);
fs.rmSync(TMP, { recursive: true, force: true });
console.log(bad ? `SELFTEST FAIL ${bad}/${seen}` : `SELFTEST PASS ${seen}`);
process.exitCode = bad ? 1 : 0;
