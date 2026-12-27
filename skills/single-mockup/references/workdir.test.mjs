// workdir.mjs 시험(node:test): 가짜 토큰, 장부 읽기, sha256 대조. 자식 프로세스로 돌리고 임시 폴더는 os.tmpdir() 아래에만 만듦
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'workdir.mjs');

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workdir-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return (name, data) => {
    const file = path.join(dir, name);
    if (data !== undefined) fs.writeFileSync(file, data);
    return file;
  };
}
// {status, stderr, lines: 마지막 줄을 뺀 표준 출력, json: 마지막 줄}
function run(...args) {
  const r = spawnSync(process.execPath, [WD].concat(args), { encoding: 'utf8' });
  const out = r.stdout.trim().split('\n');
  return { status: r.status, stderr: r.stderr, lines: out.slice(0, -1), json: JSON.parse(out[out.length - 1]) };
}
const mock = (recorded) => JSON.stringify({ version: 1, clock: { recorded }, routes: [] });
const claimsOf = (file, key) => {
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual([Object.keys(saved), saved.session], [['local', 'session'], {}]);
  const parts = saved.local[key].split('.');
  assert.strictEqual(parts.length, 3);
  const read = (s) => JSON.parse(Buffer.from(s, 'base64').toString('utf8'));
  return Object.assign(read(parts[1]), { alg: read(parts[0]).alg });
};
const sec = (iso) => Date.parse(iso) / 1000;

test('token: 녹화 시각부터 1년 뒤에 끝나는 JWT 꼴 토큰을 BOM 없는 UTF-8 저장소 파일로 씀', (t) => {
  const at = folder(t);
  const out = at('storage.json');
  const r = run('token', '--mock', at('mock.json', mock('2026-05-28T09:00:00.000Z')), '--key', '토큰 key', '--out', out);
  assert.deepStrictEqual([r.status, r.json.tool, r.json.ok, r.json.exit], [0, 'workdir', true, 0], r.stderr);
  assert.deepStrictEqual(claimsOf(out, '토큰 key'), { sub: 'mock-user', iat: sec('2026-05-28T09:00:00Z'), exp: sec('2027-05-28T09:00:00Z'), alg: 'HS256' });
  const bytes = fs.readFileSync(out);
  assert.ok(bytes[0] === 0x7B && bytes.indexOf(0) < 0, bytes.subarray(0, 8).toString('hex'));
  assert.ok(bytes.toString('utf8').includes('"토큰 key"'));
});

test('token: --clock 은 응답 표 없이 그 시각부터, --days 와 --claims 로 만료와 필드를 바꿈', (t) => {
  const at = folder(t);
  const claims = at('claims.json', '\uFEFF{"name":"홍길동","sub":"u-7"}');
  const r = run('token', '--clock', '2030-01-01T00:00:00+09:00', '--key', 'k', '--days', '2', '--claims', claims, '--out', at('s.json'));
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(claimsOf(at('s.json'), 'k'),
    { sub: 'u-7', iat: sec('2029-12-31T15:00:00Z'), exp: sec('2030-01-02T15:00:00Z'), name: '홍길동', alg: 'HS256' });
});

test('token: 녹화 시각이 없는 응답 표, 틀린 값, 빠진 인자, 입력을 덮어쓰는 --out 은 종료 2 이고 아무것도 쓰지 않음', (t) => {
  const at = folder(t);
  const table = at('mock.json', mock(null));
  const good = at('good.json', mock('2026-05-28T09:00:00.000Z'));
  const out = at('s.json');
  const cases = [
    [/녹화 시각/, '--mock', table, '--key', 'k', '--out', out],
    [/--mock 이나 --clock/, '--key', 'k', '--out', out],
    [/--clock/, '--clock', '어제', '--key', 'k', '--out', out],
    [/--days/, '--clock', '2026-01-01', '--days', '0', '--key', 'k', '--out', out],
    [/--claims/, '--clock', '2026-01-01', '--claims', at('list.json', '[]'), '--key', 'k', '--out', out],
    [/--key/, '--mock', good, '--out', out],
    [/--out/, '--mock', good, '--key', 'k'],
    [/덮어/, '--mock', good, '--key', 'k', '--out', good],
    [/읽을 수 없음/, '--mock', at('none.json'), '--key', 'k', '--out', out]
  ];
  cases.forEach(([why, ...args]) => {
    const r = run('token', ...args);
    assert.deepStrictEqual([r.status, r.json.ok, r.json.exit], [2, false, 2], args.join(' '));
    assert.match(r.json.error, why);
  });
  assert.strictEqual(fs.existsSync(out), false);
  assert.strictEqual(fs.readFileSync(good, 'utf8'), mock('2026-05-28T09:00:00.000Z'));
});

const row = (step, item, status, extra) => JSON.stringify(Object.assign({ step, item, status, evidence: 'e' }, extra));

test('ledger: 같은 단계와 항목은 마지막 줄만 내고, --todo 는 fail 과 redo 만. 깨진 줄은 줄 번호로 알림', (t) => {
  const at = folder(t);
  const amend = row(5, '기준 개정 관문 7', 'done', { before: '5000', after: '8000', reason: '까닭', at: '2026-01-05 10:00' });
  const file = at('ledger.jsonl', ['\uFEFF' + row(3, '빌드', 'fail'), row(4, '검사', 'fail'), '', row(3, '빌드', 'done'), 'null', amend,
    row(0, 'B2', 'redo'), '{"step":4,"item":"끊'].join('\r\n'));
  const all = run('ledger', file);
  assert.strictEqual(all.status, 0, all.stderr);
  assert.deepStrictEqual(all.lines, [row(3, '빌드', 'done'), row(4, '검사', 'fail'), amend, row(0, 'B2', 'redo')]);
  assert.deepStrictEqual([all.json.tool, all.json.items, all.json.todo, all.json.broken], ['workdir', 4, 2, [5, 8]]);
  assert.match(all.stderr, /5, 8/);
  const todo = run('ledger', file, '--todo');
  assert.deepStrictEqual([todo.status, todo.lines], [0, [row(4, '검사', 'fail'), row(0, 'B2', 'redo')]]);
  assert.strictEqual(run('ledger', at('none.jsonl')).status, 2);
});

test('sha256: 목록의 파일을 목록이 있는 폴더에서 찾아 대조. 한 바이트만 달라도, 파일이 없어도 종료 1', (t) => {
  const at = folder(t);
  const bytes = Buffer.from('<!DOCTYPE html>목업\n');
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const html = at('화면 목업.html', bytes);
  const good = run('sha256', at('handoff.sha256', hash + '  화면 목업.html\n'));
  assert.deepStrictEqual([good.status, good.json.checked, good.json.failed], [0, 1, []], good.stderr);
  // Windows 도구가 쓴 꼴: BOM, 대문자, *, CRLF
  assert.strictEqual(run('sha256', at('win.sha256', '\uFEFF' + hash.toUpperCase() + ' *화면 목업.html\r\n')).status, 0);
  bytes[bytes.length - 1] ^= 1;
  fs.writeFileSync(html, bytes);
  const bad = run('sha256', at('handoff.sha256'));
  assert.deepStrictEqual([bad.status, bad.json.ok, bad.json.failed], [1, false, ['화면 목업.html']]);
  fs.rmSync(html);
  const gone = run('sha256', at('handoff.sha256'));
  assert.deepStrictEqual([gone.status, gone.json.failed], [1, ['화면 목업.html']]);
});

test('sha256: 읽을 수 없는 목록, 빈 목록, 꼴이 틀린 줄은 통과가 아니라 종료 2', (t) => {
  const at = folder(t);
  assert.strictEqual(run('sha256', at('none')).status, 2);
  assert.strictEqual(run('sha256', at('empty', '\n')).status, 2);
  assert.strictEqual(run('sha256', at('short', 'abc  a.html\n')).status, 2);
});

test('ledger --amendments: 기준 개정 줄만 판정 말(status) 없이 --out 파일에 씀. 검토자가 저자의 결론을 읽지 않게 함', (t) => {
  const at = folder(t);
  const amend = { before: '5000', after: '8000', reason: '까닭', at: '2026-01-05 10:00' };
  const file = at('ledger.jsonl', ['\uFEFF' + row(5, '기준 개정 관문 7', 'done', amend), row(7, '독립 검토', 'done', { evidence: '3인 합의 APPROVE' }),
    row(5, '기준 개정 관문 7', 'redo', { ...amend, after: '9000' }), row(5, '관문 1', 'done', { after: '1' }), row(4, '기준 개정 관문 2', 'done'), '{"step":4'].join('\n'));
  const out = at('amendments.json');
  const r = run('ledger', file, '--amendments', '--out', out);
  assert.deepStrictEqual([r.status, r.lines, r.json.amendments, r.json.broken], [0, [], 4, [6]], r.stderr);
  const text = fs.readFileSync(out, 'utf8');
  assert.doesNotMatch(text, /APPROVE|독립 검토|status|redo|done/);
  const got = JSON.parse(text);
  assert.deepStrictEqual(got.map((x) => [x.item, x.after]), [['기준 개정 관문 7', '8000'], ['기준 개정 관문 7', '9000'], ['관문 1', '1'], ['기준 개정 관문 2', null]]);
  assert.deepStrictEqual(Object.keys(got[3]), ['step', 'item', 'before', 'after', 'reason', 'evidence', 'at']);
  assert.strictEqual(got[3].reason, null); // 사유가 없는 개정은 무효라 빈 칸이 보여야 함
  assert.strictEqual(run('ledger', at('empty.jsonl', row(3, '빌드', 'done')), '--amendments', '--out', out).json.amendments, 0);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(out, 'utf8')), []);
  const before = fs.readFileSync(file, 'utf8');
  [['--amendments'], ['--out', out], ['--amendments', '--todo', '--out', out], ['--amendments', '--out', file]]
    .forEach((args) => assert.strictEqual(run('ledger', file, ...args).status, 2, args.join(' ')));
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});

test('모르는 명령, 모르는 옵션, 값 없는 옵션은 종료 2 와 사용법. --help 는 종료 0', () => {
  [[], ['none'], ['ledger'], ['ledger', 'a', 'b'], ['sha256', 'a', '--todo'], ['token', '--key']].forEach((args) => {
    const r = run(...args);
    assert.deepStrictEqual([r.status, r.json.exit], [2, 2], args.join(' '));
    assert.match(r.stderr, /쓰기: node workdir\.mjs/);
  });
  const help = spawnSync(process.execPath, [WD, '--help'], { encoding: 'utf8' });
  assert.deepStrictEqual([help.status, help.stderr], [0, '']);
  assert.match(help.stdout, /^쓰기: node workdir\.mjs /);
});
