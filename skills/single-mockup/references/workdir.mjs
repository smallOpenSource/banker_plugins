// workdir.mjs - 작업 폴더의 도우미 명령(가짜 토큰, 장부 읽기, sha256 대조). 셸마다 다른 명령을 대신함
// Node 내장 모듈만 씀(ESM). 파일은 --out 으로만 씀. PowerShell 5.1 의 > 는 UTF-16 으로 씀
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { outputConflict, printResult, readMockTable, reportFailure, writeJson } from './common.mjs';

const USAGE = [
  '쓰기: node workdir.mjs <명령>',
  '  token (--mock <응답표.json> | --clock <ISO>) --key <브라우저 저장소 키> --out <storage.json>',
  '    [--days 365] [--claims <필드.json>]',
  '    build-single --storage 에 줄 가짜 JWT. 발급 시각은 응답 표의 녹화 시각이나 --clock, 만료는 --days 뒤.',
  '    --claims 는 앱이 읽는 필드를 담은 JSON 객체(예: sub, name, exp)',
  '  ledger <ledger.jsonl> [--todo | --amendments --out <amendments.json>]',
  '    같은 step 과 item 은 마지막 줄만 냄. --todo 는 status 가 fail, redo 인 것만',
  '    --amendments 는 검토자에게 줄 기준 개정 줄을 모두 --out 파일에 씀. 판정 말(status)은 뺌. 빈 칸은 null',
  '  sha256 <handoff.sha256>',
  '    줄마다 <sha256>, 빈칸 둘, <파일 이름>. 파일은 목록이 있는 폴더에서 찾아 대조',
  '종료: 0 통과, 1 대조 실패(다르거나 없는 파일), 2 인자 오류, 입력 못 읽음, --out 이 입력을 덮어씀, 쓰기 실패'
].join('\n');
const DAY = 24 * 3600;

class UsageError extends Error {}

// 첫 인자(명령)를 뺀 인자. values 는 값을 받는 옵션, flags 는 값이 없는 옵션, files 는 옵션이 아닌 인자의 수
function readArgs(argv, { values, flags, files }) {
  const o = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.slice(0, 2) !== '--') o.files.push(a);
    else if (flags.indexOf(a) >= 0) o[a.slice(2)] = true;
    else if (values.indexOf(a) < 0) throw new UsageError('알 수 없는 인자: ' + a);
    else if (i + 1 >= argv.length) throw new UsageError(a + ' 값 없음');
    else o[a.slice(2)] = argv[++i];
  }
  if (o.files.length !== files) throw new UsageError('파일 인자는 ' + files + '개여야 함');
  return o;
}
function readText(file, what) {
  try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch (e) {
    throw new Error(what + ' 을(를) 읽을 수 없음: ' + file + ' (' + e.message + ')');
  }
}

// ---------- token ----------

function issuedAt(o) {
  if (!o.mock && !o.clock) throw new UsageError('--mock 이나 --clock 이 필요함');
  const iso = o.clock || (readMockTable(o.mock).clock || {}).recorded;
  const sec = Math.floor(Date.parse(iso) / 1000);
  if (Number.isFinite(sec)) return sec;
  throw new UsageError(o.clock ? '--clock 은 ISO 시각: ' + o.clock : '응답 표에 녹화 시각이 없음. --clock <ISO> 를 주세요: ' + o.mock);
}
function readClaims(file) {
  if (!file) return {};
  let v;
  try { v = JSON.parse(readText(file, '--claims 파일')); } catch (e) { throw new Error('--claims 파일이 올바른 JSON 이 아님: ' + e.message); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('--claims 파일은 JSON 객체여야 함: ' + file);
  return v;
}
function encode(obj) { return Buffer.from(JSON.stringify(obj)).toString('base64url'); }
function token(argv) {
  const o = readArgs(argv, { values: ['--mock', '--clock', '--key', '--out', '--days', '--claims'], flags: [], files: 0 });
  if (!o.key) throw new UsageError('--key(브라우저 저장소 키)가 필요함');
  if (!o.out) throw new UsageError('--out 경로가 필요함');
  const days = o.days === undefined ? 365 : Number(o.days);
  if (!(days > 0 && days < Infinity)) throw new UsageError('--days 는 양수');
  const clash = outputConflict([{ flag: '--out', file: o.out }], [{ flag: '--mock', file: o.mock }, { flag: '--claims', file: o.claims }]);
  if (clash) throw new Error(clash);
  const iat = issuedAt(o);
  const claims = Object.assign({ sub: 'mock-user', iat, exp: iat + Math.round(days * DAY) }, readClaims(o.claims));
  const jwt = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode(claims) + '.fake-signature';
  writeJson(o.out, { local: { [o.key]: jwt }, session: {} });
  return { out: o.out, claims };
}

// ---------- ledger ----------

function parseRow(line) {
  try {
    const r = JSON.parse(line);
    return r && typeof r === 'object' && !Array.isArray(r) ? r : null;
  } catch (e) { return null; }
}
const AMENDMENT = ['step', 'item', 'before', 'after', 'reason', 'evidence', 'at'];
function isAmendment(r) { return /^기준 개정/.test(r.item) || r.before !== undefined || r.after !== undefined; }
// 검토자는 저자의 결론이 든 장부를 읽지 않으므로 개정 줄만 따로 냄
function writeAmendments(o, rows) {
  const clash = outputConflict([{ flag: '--out', file: o.out }], [{ flag: '장부', file: o.files[0] }]);
  if (clash) throw new Error(clash);
  const list = rows.filter(isAmendment).map((r) => Object.fromEntries(AMENDMENT.map((k) => [k, r[k] === undefined ? null : r[k]])));
  writeJson(o.out, list);
  return list.length;
}
function ledger(argv) {
  const o = readArgs(argv, { values: ['--out'], flags: ['--todo', '--amendments'], files: 1 });
  if (Boolean(o.amendments) !== Boolean(o.out) || (o.amendments && o.todo)) throw new UsageError('--amendments 와 --out 은 함께 주고, --todo 와는 함께 주지 않음');
  const all = [];
  const last = new Map();
  const broken = [];
  readText(o.files[0], '장부').split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const r = parseRow(line);
    if (!r) { broken.push(i + 1); return; }
    all.push(r);
    last.set(JSON.stringify([r.step, r.item]), r);
  });
  if (broken.length) process.stderr.write('경고: JSON 객체가 아니라 건너뛴 줄: ' + broken.join(', ') + '\n');
  if (o.amendments) return { out: o.out, amendments: writeAmendments(o, all), broken };
  const rows = Array.from(last.values());
  const todo = rows.filter((r) => r.status === 'fail' || r.status === 'redo');
  (o.todo ? todo : rows).forEach((r) => process.stdout.write(JSON.stringify(r) + '\n'));
  return { items: rows.length, todo: todo.length, broken };
}

// ---------- sha256 ----------

function parseSum(line) {
  const m = /^([0-9a-f]{64}) [ *](.+)$/i.exec(line);
  if (!m) throw new Error('sha256 목록의 줄이 <sha256>, 빈칸 둘, <파일 이름> 꼴이 아님: ' + line);
  return { sha256: m[1].toLowerCase(), name: m[2] };
}
function hashOf(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch (e) { return null; }
}
function sha256(argv) {
  const list = readArgs(argv, { values: [], flags: [], files: 1 }).files[0];
  const sums = readText(list, 'sha256 목록').split(/\r?\n/).filter((s) => s.trim()).map(parseSum);
  if (!sums.length) throw new Error('sha256 목록이 비어 있음: ' + list);
  const failed = sums.filter((s) => {
    const got = hashOf(path.resolve(path.dirname(list), s.name));
    if (got !== s.sha256) process.stderr.write((got ? 'sha256 이 다름: ' : '파일을 읽을 수 없음: ') + s.name + '\n');
    return got !== s.sha256;
  }).map((s) => s.name);
  return { exit: failed.length ? 1 : 0, checked: sums.length, failed };
}

// ---------- 명령 ----------

const COMMANDS = { token, ledger, sha256 };

function main(argv) {
  const t0 = Date.now();
  if (argv.indexOf('--help') >= 0) { process.stdout.write(USAGE + '\n'); return 0; }
  try {
    const name = argv[0];
    if (!Object.prototype.hasOwnProperty.call(COMMANDS, name)) {
      throw new UsageError((name ? '알 수 없는 인자: ' + name + '. ' : '') + '명령은 ' + Object.keys(COMMANDS).join(', ') + ' 가운데 하나');
    }
    const r = Object.assign({ exit: 0 }, COMMANDS[name](argv.slice(1)));
    printResult(Object.assign({ tool: 'workdir', ok: r.exit === 0, exit: r.exit, ms: Date.now() - t0, command: name }, r));
    return r.exit;
  } catch (e) {
    return reportFailure({ tool: 'workdir', exit: 2, t0, message: e.message, error: e.message,
      log: 'workdir: ' + e.message + (e instanceof UsageError ? '\n' + USAGE : '') });
  }
}

// realpath 가 읽지 못하는 경로는 resolve 로 견줌. false 로 답하면 아무 일도 안 하고 종료 0 이 됨
function invokedDirectly() {
  const ranAs = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
