// handoff.mjs - 6단계 안내 초안과 7단계 넘김. 다시 돌릴 때마다 지금 상태를 보고 다음 할 일 하나를 내거나, 넘길 파일을 확정하고 보낼 글을 냄
// 좌석(독립 검토 3, 한글 검수 3)의 지시는 여기서 만들고, 판정은 런타임이 남긴 하위 에이전트 기록에서 읽음. 저자가 적은 판정은 받지 않음
// Node 내장 모듈만 씀(ESM). 기록을 읽는 일은 ralph-qa 스킬의 seat-answers.mjs 가 함
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isAmendment, isObject, isReason, isUnasked, printResult, readLedger, readMockTable, reportFailure, screenOf, unansweredIn, writeJson } from './common.mjs';
import { draftGuide, guideText, openSlots, readSingle, staleLines } from './guide.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const READER = ['ralph-qa', 'banker-ralph-qa'].map((name) => path.join(HERE, '..', '..', name, 'references', 'seat-answers.mjs')).find((f) => fs.existsSync(f));
const USAGE = [
  '쓰기: node handoff.mjs <작업 폴더> [--site <사이트>] [--fixed <글>] [--device <글>] [--incomplete <까닭>] [--seat <좌석>=<에이전트 id>]',
  '  지금 상태를 보고 [다음 할 일] 이나 [보낼 글] 을 냄. [보낼 글] 이 나올 때까지 시킨 일을 하고 다시 돌림',
  '  --site: 원본 사이트 폴더. 검토자가 볼 자리로 적음',
  '  --fixed: 검토에서 나온 지적과 고친 것. 한두 문장',
  '  --device: 받는 팀에서 받은 실기기 확인 결과. 회신을 받았을 때만',
  '  --incomplete: 합의 없이 끝낼 때의 까닭. "띄울 수 없음: <오류 글>", "사용자 지시: <사용자의 말>", "합의 못 함: <까닭>", "검사 실패: <까닭>" 가운데 하나',
  '  --seat: 태스크 이름이 기록에 없는 Codex 에서 좌석과 에이전트 id 를 이음. 여러 번 줄 수 있음',
  '종료: 0 보낼 글을 냄, 1 할 일이 남음, 2 인자 오류, 읽기나 쓰기 실패'
].join('\n');
const REVIEW = [
  ['review-1', '독립 검토 1', '완성도. 원본의 화면과 동작이 단일 파일에 모두 있는지, 안내 문서대로 열고 고칠 수 있는지 봄'],
  ['review-2', '독립 검토 2', '반증. 이 파일을 넘기면 안 되는 까닭을 찾음. 안내 문서의 문장마다 단일 파일과 보고 JSON 에 맞는지 틀린 곳을 찾음'],
  ['review-3', '독립 검토 3', '수용 기준. 관문 표의 행마다 보고 JSON 의 값으로 통과, 실패, 미확인을 가림']
];
const KOREAN = [1, 2, 3].map((i) => ['korean-' + i, '한글 검수 ' + i, null]);
const WHY = /^(띄울 수 없음|사용자 지시|합의 못 함|검사 실패): *\S/, WHY_HEAD = /^[^:]*: */;
// 좌석이 열면 안 되는 파일을 여는 꼴: 경로로 줌, 읽는 명령에 줌, 코드로 엶. 저자의 결론과 앞 판정이 있는 파일임
const BANNED = '(?:ledger\\.jsonl|RESUME\\.md|seat-answers\\.md)';
const OPENS = new RegExp('[\\\\/]' + BANNED + '|(?:\\b(?:cat|type|head|tail|less|more|gc|Get-Content)\\s+(?:(?:-\\S+|\\d+)\\s+)*|\\b(?:open|Path|readFileSync)\\(\\s*)[\\\\"\']*' + BANNED, 'i');
// 지시대로 그 파일을 빼고 찾는 꼴. 연 것이 아님
const SKIPS = new RegExp('(?:(?:!|-not)\\s+-i?(?:name|path)\\s+|--exclude(?:=|\\s+)|!)[\\\\"\'*./]*' + BANNED, 'gi');
const LEADING = /VERDICT|APPROVE|ITERATE|ledger\.jsonl|RESUME\.md/;
// 모자란 녹화의 사유를 적은 장부 줄
const GAPS = /녹화 (틈|범위|대조)|recording/;
// 지시에 옮길 녹화 요청의 상한
const REQUESTS = 60;
// 반대가 나온 회차의 상한. 닿으면 좌석을 더 부르지 않고 합의하지 못했다고 적어 끝냄
const ROUNDS = 5;
// 한글 검수가 바뀐 줄과 앞 지적만 판정하기 시작하는 회차. 새로 뜬 좌석이 매번 전체를 보고 앞부터 있던 줄을 새로 지적해 끝나지 않은 세션이 있었음
const NARROW = 3;
const STALLED = 20 * 60 * 1000;
// 한 판에서 한 자리에 새로 띄우는 좌석의 상한. 모두 그 판을 판정하지 않으면 합의하지 못했다고 적어 끝냄
const FRESH = 3;

class UsageError extends Error {}
// 다음 할 일. 글을 내고 종료 1
class Todo extends Error {
  constructor(what, lines) { super(what); this.lines = lines || []; }
}

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const one = (text) => String(text).replace(/\s+/g, ' ').trim();
const cut = (text, n) => (text.length > n ? text.slice(0, n) + '(줄임)' : text);
const readOr = (file, other) => { try { return fs.readFileSync(file); } catch (e) { return other; } };
function readJson(file) {
  try { const v = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); return isObject(v) ? v : null; } catch (e) { return null; }
}

function checkWhy(why) {
  if (!WHY.test(why)) throw new UsageError('--incomplete 는 정해진 네 말 가운데 하나로 시작함: ' + why);
  if (!isReason(why.replace(WHY_HEAD, ''))) {
    throw new UsageError('--incomplete 의 "' + why + '" 에 까닭이 없음. 콜론 뒤에 받은 오류 글이나 사용자의 말, 고치지 않은 까닭을 적고 같은 명령을 다시 돌림. 까닭이 없으면 --incomplete 를 빼고 돌림');
  }
}
function readArgs(argv) {
  const o = { files: [], seats: {} };
  const values = ['--site', '--fixed', '--device', '--incomplete', '--seat'];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.slice(0, 2) !== '--') { o.files.push(a); continue; }
    if (values.indexOf(a) < 0) throw new UsageError('알 수 없는 인자: ' + a);
    const v = argv[++i];
    if (!v || !v.trim()) throw new UsageError(a + ' 값 없음');
    const seat = /^((?:review|korean)-[123])=(\S+)$/.exec(v);
    if (a !== '--seat') o[a.slice(2)] = v.trim();
    else if (seat) o.seats[seat[1]] = seat[2];
    else throw new UsageError('--seat 은 review-1=<에이전트 id> 꼴: ' + v);
  }
  if (o.files.length !== 1) throw new UsageError('작업 폴더 하나를 주세요');
  if (o.incomplete) checkWhy(o.incomplete);
  return o;
}

// ---------- 작업 폴더의 지금 상태 ----------

function openWork(o) {
  const given = path.resolve(o.files[0]);
  if (!fs.existsSync(path.join(given, 'out'))) throw new Error('작업 폴더가 아님(out 폴더 없음): ' + given);
  // 폴더를 다른 표기(대소문자, 링크)로 줘도 좌석 이름과 지시 줄이 같게 함
  const dir = fs.realpathSync.native(given);
  const out = (name) => path.join(dir, 'out', name);
  const [build, check, compare] = ['build', 'check', 'compare'].map((n) => readJson(out(n + '.json')));
  const name = String((build && build.out) || '').split(/[\\/]/).pop();
  const html = name ? readOr(out(name), null) : null;
  const guide = readOr(out('handoff.md'), null);
  const evidenceFile = path.join(dir, 'review', 'evidence.md');
  const evidence = readOr(evidenceFile, Buffer.from('')).toString('utf8').trim();
  const rev = (parts) => sha(parts.map((p) => sha(p || '')).join()).slice(0, 12);
  return { o, dir, out, build, check, compare, name, html, guide, evidence, evidenceFile, sha: html && sha(html),
    ledger: path.join(dir, 'ledger.jsonl'), id: sha(dir).slice(0, 8), versions: [],
    revs: { review: rev([html, guide, evidence]), korean: rev([guide, evidence]) } };
}
const ran = (report) => Boolean(report && report.browser && report.browser.ran);

// 검사가 이 파일의 것이고 통과했는지. 아니면 할 일
function proofGap(w) {
  const again = '입력이나 옵션을 고쳐 3단계부터 다시 함. 결과 파일과 보고 JSON 은 손으로 고치지 않음';
  if (!w.html) return ['본 빌드를 만듦(3단계). out/build.json 이나 그 파일이 없음'];
  const reports = [['build.json', w.build.outSha256], ['check.json', w.check && w.check.fileSha256]].concat(ran(w.check) ? [['compare.json', w.compare && w.compare.fileSha256]] : []);
  const stale = reports.filter((r) => r[1] !== w.sha).map((r) => r[0]);
  if (stale.length) return ['검사를 다시 함(4, 5단계). 넘길 파일의 검사가 아니거나 없는 보고: ' + stale.join(', ')];
  if (!w.check.ok) return ['4단계 검사의 실패를 고침(out/check.json)', again];
  if (!ran(w.check)) return null;
  if (!w.compare.ok) return ['5단계 비교의 실패를 고침(out/compare.json)', again];
  return w.compare.browser.compare ? null : ['5단계 비교를 돌림(--compare-dir). out/compare.json 이 원본과 견준 보고가 아님'];
}
// 앞서 낸 초안의 줄을 review/guide.json 에 모아 둠. 다시 빌드한 뒤 안내에 남은 옛 줄을 이것으로 찾음
function draftFor(w) {
  const file = path.join(w.dir, 'review', 'guide.json'), kept = readJson(file), draft = draftGuide(w, kept ? kept.date : undefined);
  const seen = kept ? kept.lines : [];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJson(file, { date: draft.date, lines: seen.concat(draft.lines.filter((l) => l.text && !seen.some((s) => s.text === l.text))) });
  return { draft, seen, first: !kept };
}
function slotLines(draft, text) {
  const slots = openSlots(draft, text);
  return slots.length ? ['- 채울 칸: ' + slots.join(', '), '- 채우는 법은 handoff-template.md 의 "작성자가 채우는 칸". 해당이 없는 칸이면 그 줄을 지움'].concat(draft.hints.map((h) => '- ' + h)) : [];
}
// 안내의 초안을 내고, 값이 달라진 줄과 남은 칸을 알림
function requireGuide(w) {
  const { draft, seen, first } = draftFor(w), out = w.out('handoff.md');
  if (!w.guide) {
    fs.writeFileSync(out, guideText(draft));
    throw new Todo('받는 팀 안내의 초안을 냄. 남은 칸만 채움: ' + out, slotLines(draft, guideText(draft)).concat('- 나머지 줄은 보고의 값으로 고른 것임. 틀을 보고 다시 쓰지 않음'));
  }
  const text = w.guide.toString('utf8');
  if (first) {
    const at = path.join(w.dir, 'review', 'guide-draft.md');
    fs.writeFileSync(at, guideText(draft));
    throw new Todo('안내를 도구의 초안에 맞춤. 초안: ' + at, ['- 초안을 out/handoff.md 로 옮기고 칸을 채움. 지금 안내에서 이 서비스만의 문장은 옮겨 적음'].concat(slotLines(draft, guideText(draft))));
  }
  const stale = staleLines(draft, seen, text);
  if (stale.length) throw new Todo('빌드나 검사의 값이 달라져 안내의 줄을 바꿈: ' + out, stale.flatMap((s) => ['- 옛 줄: ' + s.old].concat(s.now.length ? s.now.map((t) => '  지금 줄: ' + t) : ['  지금은 해당이 없음. 줄을 지움'])));
  const left = slotLines(draft, text);
  if (left.length) throw new Todo('안내의 남은 칸을 채움: ' + out, left);
}
const lastRows = (rows) => [...new Map(rows.map((r) => [r.step + ' ' + r.item, r])).values()];
const isOpen = (r) => r.status === 'fail' || r.status === 'redo';
const STILL = /^\s*지금도 실패:/;
// 실패로 남았는데 뒤에 다른 이름의 줄이 통과한 것. 다시 돌려 통과한 것인지 도구가 가리지 못하므로 숨기지 않고 물음
function requireSettled(w) {
  const { rows } = readLedger(w.ledger);
  const unclear = lastRows(rows).filter((r) => r.step !== 7 && isOpen(r) && !STILL.test(r.evidence || '')
    && rows.slice(rows.indexOf(r)).some((x) => x.status === 'done' && x.step >= r.step && x.step !== 7));
  if (!unclear.length) return;
  throw new Todo('장부에 실패로 남은 항목의 지금 상태를 한 줄씩 더함: ' + w.ledger, unclear.map((r) => '- step ' + r.step + ', item "' + one(r.item) + '": ' + cut(one(r.evidence || ''), 160)).concat([
    '- step 과 item 은 위의 것 그대로. 이름이 다르면 앞의 실패가 남음',
    '- 다시 돌려 통과했으면 status 는 done, evidence 는 통과를 보인 보고 파일과 값. 확인하지 않고 done 으로 적지 않음',
    '- 아직 실패면 status 는 fail, evidence 는 `지금도 실패: <까닭>`. 보낼 글에 하지 못한 것으로 적힘']));
}
function requireReady(w) {
  const missing = unansweredIn(w.ledger);
  if (missing.length) {
    throw new Todo('사용자에게 1묶음 질문을 냄(questions.md). 답이 장부에 없음: ' + missing.join(', '), [
      '- 질문 도구가 없으면 번호 선택지를 답변 글로 적고 턴을 끝냄. 다음 사용자 글이 답임',
      '- 답을 받으면 질문마다 한 줄씩 장부에 적음(ledger.md 2절). 묻지 않은 질문을 답을 받은 것처럼 적지 않음']);
  }
  const gap = proofGap(w);
  if (gap && !w.o.incomplete) throw new Todo(gap[0], gap.slice(1).map((s) => '- ' + s));
  if (!w.o.incomplete) requireSettled(w);
  if (!w.o.incomplete) requireGuide(w);
  const leading = LEADING.exec(w.evidence);
  if (leading) throw new Todo('근거 글에서 판정이나 장부를 말하는 줄을 지움: ' + w.evidenceFile, ['- 근거 파일 경로와 명령만 남김. 걸린 말: ' + leading[0]]);
  return gap;
}

// 좌석에 준 판을 review/versions.json 에 모아 둠. 좌석이 앞에서 답한 판과 지금 안내의 다른 줄을 여기서 찾음
function keepVersion(w) {
  const file = path.join(w.dir, 'review', 'versions.json'), kept = readJson(file);
  w.versions = (kept ? kept.list : []).filter((v) => v.review !== w.revs.review).concat({ review: w.revs.review, korean: w.revs.korean, html: w.sha, guide: String(w.guide) });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJson(file, { list: w.versions });
}

// ---------- 좌석의 지시 ----------

// 지시 파일의 이름은 판마다 다름. 이름이 같으면 이어 부른 좌석이 이미 읽은 파일로 알고 앞 답을 되풀이함(2026-12-29 Codex 세션 251rx).
// 이름에서 대상 해시를 알 수 없게 해, 파일을 열지 않은 좌석이 지금 판의 답을 꾸밀 수 없음
const tagOf = (w, seat) => sha('지시 ' + w.revs[seat.split('-')[0]]).slice(0, 6);
const untagged = (text) => text.replace(/((?:review|korean)-[123])-[0-9a-f]{6}\.md/g, '$1.md');
const fileOf = (w, seat) => path.join(w.dir, 'review', seat + '-' + tagOf(w, seat) + '.md');
// n 은 그 자리에 몇 번째로 띄운 좌석인지. Codex 는 앞 좌석의 이름을 다시 쓰지 못함
const nameOf = (w, seat, n = 1) => 'mockup_' + seat.replace('-', '_') + '_' + w.id + (n > 1 ? '_' + n : '');
const lineOf = (w, seat, n) => nameOf(w, seat, n) + ': "' + fileOf(w, seat) + '" 를 읽고 그 지시대로 함';

function fixedRules(w) {
  const text = fs.readFileSync(path.join(HERE, 'preamble.md'), 'utf8').replace(/\r\n/g, '\n');
  const block = /^```text\n([\s\S]*?)^```$/m.exec(text)[1];
  return block.split('<작업 폴더>').join(w.dir).split('<R>').join(HERE).split('<비밀값 파일>').join('없음').trim();
}
// 눈으로 견줄 그림: 단일 파일과 원본
const PAIRED = /-(single|original-1)\.png$/;
function shotsOf(w) {
  const dir = w.out('shots');
  const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.png$/i.test(f)) : [];
  const first = all.filter((f) => /^\d+-(single|original-1)\.png$/.test(f));
  return (first.length ? first : all).slice(0, 12).map((f) => path.join(dir, f));
}
function shotsHash(w) {
  const dir = w.out('shots');
  return sha((fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((f) => PAIRED.test(f)).sort().map((f) => f + sha(fs.readFileSync(path.join(dir, f)))).join());
}
// 응답 표를 줬는데 비교 보고의 recording 이 null 인 것. 녹화 파일로는 도구가 연 문서를 가리지 못함
const blindRecording = (w) => ran(w.compare) && w.compare.mockRoutes > 0 && w.compare.recording === null;
// 응답 표에서 뽑은 녹화의 요청. docs 가 false 면 문서 요청을 남기지 않은 앞 판의 표라 API 만 있음. 뽑지 못하면 까닭(why)만
function requestsOf(w) {
  let mock;
  try { mock = readMockTable(path.join(w.dir, 'mock.json')); } catch (e) { return { why: one(e.message) }; }
  const kept = isObject(mock.source) && Array.isArray(mock.source.requests) ? mock.source.requests.filter(isObject) : null;
  const list = kept || mock.routes.flatMap((r) => r.seq.map((s) => ({ t: s.t, kind: 'api', request: r.method + ' ' + r.path + (r.query ? '?' + r.query : ''), status: s.status })));
  if (!list.length || list.some((r) => !Number.isFinite(r.t))) return { why: '응답 표에 요청 시각이 없음' };
  return { docs: Boolean(kept), list: list.sort((a, b) => a.t - b.t) };
}
function requestLines({ why, docs, list }) {
  if (why) return ['- 녹화에 든 요청: 도구가 만들지 못함. ' + why];
  const lines = list.slice(0, REQUESTS).map((r) => '  - ' + r.t / 1000 + '초 ' + (r.kind === 'html' ? 'HTML 응답 ' : 'API ') + cut(one(r.request), 200) + ' ' + r.status + (r.skipped ? ' (응답 표에 없음: ' + r.skipped + ')' : ''));
  return ['- 녹화에 든 요청. 도구가 뽑아 시각 순으로 적음. 앞의 수는 첫 요청부터 잰 시각', ...lines]
    .concat(list.length > REQUESTS ? ['  - 외 ' + (list.length - REQUESTS) + '건은 `mock.json` 에서 봄'] : [], docs ? [] : ['  - 문서 요청: 도구가 만들지 못함. 응답 표에 문서 요청이 없음']);
}
// 관문 3, 5, 11 의 판정에 쓸 사실. 장부의 글이 아니라 파일에서 읽음
function factsOf(w, clock) {
  const live = path.join(w.dir, 'live-first.png'), asked = readLedger(w.ledger).rows.some((r) => /실기기/.test(r.item));
  return ['- 실제 서비스의 첫 화면: ' + (fs.existsSync(live) ? live + '. 열어서 단일 파일의 첫 화면과 견줌' : '견줄 그림 없음'),
    '- 화면 시계: ' + (clock ? '단일 파일에 든 시각 ' + one(clock) : '단일 파일에 든 시각 없음. 실제 시계로 돎'),
    '- 실기기 확인 요청: ' + (asked ? '장부에 요청한 줄 있음' : '장부에 요청한 줄 없음. 보낼 글에 도구가 요청을 적음')].concat(blindRecording(w) ? requestLines(requestsOf(w)) : []);
}
// 검토자가 맞는지 판정할 저자의 사유: 모자란 녹화, 넣지 않은 시계, 기준 개정. 장부의 다른 글과 판정 말(status)은 옮기지 않음
function reasonsOf(w, clock) {
  const rows = readLedger(w.ledger).rows, rec = (w.compare && w.compare.recording) || {};
  const short = [].concat(rec.gaps || [], rec.pagesNotRecorded || []).length > 0;
  const plain = lastRows(rows).filter((r) => !isAmendment(r) && ((short && GAPS.test(r.item)) || (!clock && /시계/.test(r.item))));
  return plain.map((r) => '- ' + one(r.item) + ': ' + one(r.evidence || '없음')).concat(rows.filter(isAmendment).map((r) => '- ' + one(r.item) + ': 이전 ' + one(r.before || '없음') + ', 바꾼 기준 ' + one(r.after || '없음') + ', 사유 ' + one(r.reason || '없음') + ', 근거 ' + one(r.evidence || '없음')));
}
function ending(rev, rest = '기준을 실제로 어긴 것만') {
  return ['## 답', '- 보이는 지적을 이번 답에 모두 냄', '- 지적마다 한 줄: `지적: <파일과 자리>. <무엇이 틀렸나>. <근거>. <고칠 방법>`. 없으면 `지적: 없음`',
    '- 본 파일과 돌린 명령을 한두 줄로 적음', '- 고쳐야 넘길 수 있는 지적이 하나라도 있으면 ITERATE, 없으면 APPROVE',
    '- 마지막 두 줄은 아래 꼴 그대로. 코드 블록에 넣지 않음. 판정 줄은 답에 한 번만 씀', '', '대상: ' + rev, 'VERDICT: <APPROVE 또는 ITERATE>', '',
    '지시 파일을 읽으라는 말을 또 받으면 판이 바뀐 것임. 앞에서 읽은 것으로 답하지 않고, 받은 경로의 파일을 새로 열어 그 파일의 `대상:` 줄을 옮겨 적음. 앞에서 낸 지적이 고쳐졌는지와 바뀐 곳에 새로 생긴 결함을 보고, 위의 꼴로 새로 답함. 바뀌지 않은 곳에서 새로 찾은 것은 ' + rest + ' 지적으로 냄.', ''];
}
// 안내의 문장을 무엇으로 판정하는지. 사실에 맞게 고친 줄을 틀대로 되돌리게 하면 합의가 끝나지 않음
const GUIDE_RULE = ['- 안내 문서의 줄은 도구가 보고의 값으로 고르고 채운 것임. 이 파일에 해당이 없는 줄은 도구가 뺌',
  '- 안내 문서는 틀이 아니라 산출물의 사실로 판정함. 틀과 글자가 다르거나 틀의 줄이 없다는 까닭만으로 지적하지 않음. 사실에 맞게 고친 문장을 틀대로 되돌리라고 하지 않음'];
// lines 에서 other 에도 있는 줄(same)과 없는 줄(only). 같은 줄이 여러 번 나오면 그 수만큼만 짝지음
function splitLines(lines, other) {
  const left = other.slice(), same = [], only = [];
  lines.forEach((l) => { const at = left.indexOf(l); if (at >= 0) left.splice(at, 1); (at >= 0 ? same : only).push(l); });
  return { same: same.join('\n'), only: only.filter((l) => l.trim()) };
}
// 앞 판(guide)과 지금 안내의 다른 줄. 줄의 차례가 바뀌었거나 다른 줄이 많으면 null
function diffOf(guide, w) {
  const [was, now] = [guide, String(w.guide)].map((t) => t.split(/\r?\n/));
  const [gone, come] = [splitLines(was, now), splitLines(now, was)];
  if (gone.same !== come.same || gone.only.length + come.only.length > 40) return null;
  return gone.only.map((l) => '앞 판: ' + l.trim()).concat(come.only.map((l) => '지금: ' + l.trim()));
}
// 이 좌석이 앞에서 답한 판과 지금 안내의 다른 줄. 단일 파일도 바뀌었거나 다른 줄을 가릴 수 없으면 내지 않음(전체를 다시 봄)
function changedLines(w, s) {
  const said = s.finals.map((f) => revIn(f.text)).filter((r) => r && r !== w.revs[s.group]).pop();
  const old = said && w.versions.find((v) => v[s.group] === said && v.html === w.sha);
  const diff = old && diffOf(old.guide, w);
  if (!diff || !diff.length) return [];
  return ['', '## 앞에서 답한 판과 다른 줄', '- 단일 파일은 그대로이고 안내 문서의 아래 줄만 바뀜. 도구가 두 판을 견준 것임',
    '- 바뀐 줄마다 위의 기준으로 판정하고, 그 줄이 문서의 다른 곳과 어긋나지 않는지 봄. 이 좌석으로 답한 적이 없으면 전체를 봄', '', ...diff];
}
// 답 하나의 지적을 다른 좌석의 지시에 옮길 줄. 판정과 장부의 이름은 뺌
const pointLines = (f) => points(f.text).map((p) => '- ' + cut(p.replace(new RegExp(LEADING.source, 'g'), '(뺌)'), 400));
// 앞 좌석 대신 새로 띄우는 좌석이 이어받을 그 자리의 앞 지적. 마지막으로 센 판의 반대와, 그 뒤에 세지 않은 답의 반대. shown 은 이미 지시에 든 줄
function carried(s, shown) {
  if (s.ref || !s.heard || !s.heard.length) return [];
  const at = s.heard.map((f) => f.counted).lastIndexOf(true), rev = at < 0 ? null : revIn(s.heard[at].text);
  const lines = s.heard.filter((f, i) => f.against && (i > at || revIn(f.text) === rev)).flatMap(pointLines);
  const left = [...new Set(lines)].filter((l) => !shown.includes(l));
  return left.length ? ['', '## 이 자리에서 나온 앞 지적', '- 앞에서 이 자리를 맡은 좌석이 낸 것임. 하나씩 지금 파일을 직접 보고 `앞 지적: <지적>. <풀림 또는 남음>. <근거>` 로 답함. 남은 것은 `지적:` 으로도 냄', '', ...left] : [];
}
// NARROW 회차부터 한글 검수가 판정할 것. 처음 뜬 좌석에도 같음. 견줄 앞 판이 없거나 다른 줄을 가릴 수 없으면 null(전체를 봄)
function narrowed(w, { seats, past }) {
  if (past + 1 < NARROW) return null;
  const said = seats.filter((s) => s.group === 'korean').flatMap((s) => s.finals.filter((f) => f.verdict));
  const old = w.versions.filter((v) => v.korean !== w.revs.korean && said.some((f) => revIn(f.text) === v.korean)).pop();
  const diff = old && diffOf(old.guide, w);
  if (!diff) return null;
  const before = said.filter((f) => f.verdict === 'ITERATE' && revIn(f.text) === old.korean).flatMap(pointLines);
  return ['', '## 이번에 판정할 것(' + (past + 1) + '회차)', '- 처음 보는 좌석도 전체가 아니라 아래의 바뀐 줄과 앞 지적만 판정함. 바뀐 줄이 문서의 다른 곳과 어긋나지 않는지, 앞 지적이 풀렸는지 봄. 도구가 두 판을 견준 것임',
    '- 바뀌지 않은 줄에서 새로 찾은 것은 `제안:` 으로 적고 ITERATE 의 까닭으로 삼지 않음',
    '- 어느 줄에 있든 지적하는 것: 사실이 틀린 문장, 채우지 않은 `{ }` 칸, 드러난 작업 경로나 내부 주소',
    '', '### 바뀐 줄', ...(diff.length ? diff : ['없음']), '', '### 앞 지적', ...(before.length ? before : ['없음'])];
}
const evidenceLines = (w) => (w.evidence ? ['', '## 지적에 붙은 근거', '저자가 적은 것. 결론은 받아들이지 않고 아래 파일과 명령을 직접 확인함.', '', w.evidence] : []);
function reviewText(w, [, label, view], changed) {
  const files = [w.out(w.name), w.out('handoff.md'), w.out('build.json'), w.out('check.json')].concat(ran(w.check) ? [w.out('compare.json')] : [], [path.join(w.dir, 'mock.json')].filter((f) => fs.existsSync(f)));
  const site = w.o.site ? ['- 원본 사이트(읽기만): ' + path.resolve(w.o.site)] : [];
  const { clock } = readSingle(w.html).cfg, reasons = reasonsOf(w, clock);
  return [fixedRules(w), '', '# ' + label, '', '- 너는 이 단일 HTML 목업을 만들지 않은 독립 검토자임. 아래 파일과 스스로 돌린 명령으로만 판정함',
    '- 맡은 관점: ' + view, '- 파일을 고치지 않음. 이 폴더(review)에서는 받은 지시 파일만 엶', '', '## 볼 것',
    ...files.map((f) => '- ' + f), ...site, '- 기준: ' + path.join(HERE, 'gates.md') + ' 의 1절과 2절. 안내 문서의 기준은 단일 파일과 보고 JSON 의 사실임',
    '- 스크린샷은 이미지 보기 도구로 하나씩 열어 눈으로 봄. 원본과 단일 파일을 견주고, 둘 다 오류 화면이 아닌지 봄', ...shotsOf(w).map((f) => '  - ' + f),
    '', '## 판정에 쓰는 것', '- 명령 종료 코드와 보고 JSON 의 값. 단일 파일은 크니 통째로 읽지 않고 찾아 읽음', ...GUIDE_RULE,
    ...(blindRecording(w) ? ['- `compare.json` 의 `recording` 이 null 인 것은 녹화 파일의 요청에 자원 종류와 Accept 머리가 없어 도구가 연 문서를 가리지 못한 것임. 비교를 다시 돌려도 같으므로 결함으로 지적하지 않음. '
      + '녹화 틈은 아래의 요청 목록과 응답 표로 직접 봄. 그것으로 가릴 수 없는 것은 `미확인: 녹화 틈` 으로 적고 승인을 막지 않음'] : []),
    '- `handoff.sha256` 은 합의한 뒤 도구가 만듦. 없다고 지적하지 않음', '- 사용자만 풀 수 있는 것(실기기 확인, 견줄 그림이 없는 라이브 첫 화면)은 `미확인: <무엇>` 으로 적고 승인을 막지 않음',
    ...factsOf(w, clock), ...(reasons.length ? ['- 저자가 적은 사유와 기준 개정. 근거로 쓰지 않고 맞는지 직접 확인함', ...reasons.map((r) => '  ' + r)] : ['- 기준 개정 없음']),
    ...evidenceLines(w), ...changed, '', ...ending(w.revs.review)].join('\n');
}
function koreanText(w, [, label], changed, narrow) {
  return [fixedRules(w), '', '# ' + label, '', '- 너는 받는 팀 안내 문서의 한글 검수자임. 이 글을 처음 읽는 디자인 담당자의 눈으로 봄', '- 파일을 고치지 않음. 이 폴더(review)에서는 받은 지시 파일만 엶', '',
    '## 볼 것', '- ' + w.out('handoff.md'), '- 쓰지 않는 말: ' + path.join(HERE, 'handoff-template.md') + ' 의 머리 부분', ...GUIDE_RULE, '',
    '## 지적할 것', '- 뜻이 둘로 읽히거나 앞뒤가 어긋나는 문장', '- 맞춤법과 비문, 번역투, 합쇼체가 아닌 문장', '- 받는 팀이 모르는 말: 단계와 관문 번호, 도구 이름, 작업 경로, 채우지 않은 `{ }` 칸',
    '- `handoff.sha256` 은 합의한 뒤 도구가 만듦. 없다고 지적하지 않음',
    '- 뜻이 통하는 문장을 취향으로 바꾸자는 것은 `제안:` 으로 적고 ITERATE 의 까닭으로 삼지 않음',
    ...evidenceLines(w), ...changed, '', ...ending(w.revs.korean, narrow ? '위의 "어느 줄에 있든 지적하는 것" 만' : undefined)].join('\n');
}
function writeSeatFiles(w, read) {
  keepVersion(w);
  const narrow = narrowed(w, read);
  REVIEW.concat(KOREAN).forEach((s, i) => {
    const korean = i >= REVIEW.length, seat = read.seats[i], look = (korean && narrow) || changedLines(w, seat);
    fs.writeFileSync(fileOf(w, s[0]), (korean ? koreanText : reviewText)(w, s, look.concat(carried(seat, look)), korean && Boolean(narrow)));
  });
}

// ---------- 좌석의 답 ----------

const slashed = (text) => one(text).replace(/[\\/]+/g, '/').replace(/[`*"']/g, '');
// 첫 지시가 이 좌석의 것인지. 줄 맨 앞의 이름을 빼고 보내도 지시 파일의 경로로 알아봄
const isFor = (w, seat, told) => told.includes(nameOf(w, seat)) || untagged(slashed(told)).includes(slashed(path.basename(w.dir)) + '/review/' + seat + '.md');
// 첫 지시가 스크립트가 낸 줄인지. 이름은 없어도 되고, 경로는 앞쪽 폴더를 줄여 적어도 됨
function isLine(w, seat, told) {
  const [said, whole] = [told, lineOf(w, seat)].map((x) => untagged(slashed(x)).replace(new RegExp(nameOf(w, seat) + '(?:_\\d+)?: '), ''));
  return whole.endsWith(said) && said.includes('review/' + seat + '.md');
}
// 이 에이전트의 답을 세지 않는 까닭 또는 null
function flawOf(w, seat, record, rev) {
  const later = record.spoken ? record.told.slice(1) : [];
  if (record.calls.some((c) => OPENS.test(c.replace(SKIPS, '')))) return '장부, RESUME.md, 앞 답 가운데 하나를 엶';
  if (record.spoken && !isLine(w, seat, record.told[0] || '')) return '첫 지시가 스크립트가 낸 줄과 다름';
  if (later.some((t) => LEADING.test(t))) return '이어 보낸 글에 판정이나 장부가 있음';
  // 좌석이 지시 파일을 다시 열어 옮겨 적어야 지금 판을 본 증거가 됨. 지난 판의 해시를 말한 것은 둠
  if (later.some((t) => t.includes(rev))) return '이어 보낸 글이 지금 판의 대상 해시를 불러 줌. 좌석이 지시 파일에서 읽어 적어야 함';
  if (record.finals.length && !record.calls.some((c) => untagged(c).includes(seat + '.md'))) return '지시 파일을 열지 않음';
  return null;
}
// 답 하나의 판정. 판정 줄이 하나가 아니거나 근거 없이 판정만 있으면 null
function verdictOf(tools, text) {
  const said = tools.verdictLines(text).filter((v) => v !== 'ERROR');
  const body = text.split(/\r?\n/).filter((l) => l.trim() && !/^\s*(대상: *[0-9a-f]+|VERDICT: \w+)\s*$/.test(l) && !tools.verdictLines(l).length);
  return said.length === 1 && body.length ? said[0] : null;
}
const revIn = (text) => ([...text.matchAll(/대상: *`?([0-9a-f]{12})/g)].pop() || [])[1];
// 단일 파일이 같고 안내의 글만 다른 판의 답도 이 그림을 본 것임
const sameFile = (w, s, text) => w.versions.some((v) => v.html === w.sha && v[s.group] === revIn(text));
// 좌석이 마지막으로 답한 판의 판정. 지금 판의 답이 없으면 앞 판의 것(now 가 false). 같은 판을 두고 말로 뒤집은 승인은 승인이 아님
function standing(w, s) {
  if (s.answer) return { ...s.answer, now: true };
  const said = s.finals.filter((f) => f.verdict), last = said[said.length - 1];
  if (!last) return null;
  return { ...(said.find((f) => revIn(f.text) === revIn(last.text) && f.verdict !== 'APPROVE') || last), now: false, same: sameFile(w, s, last.text) };
}
// 지금 단일 파일과 그림을 연 부름만. 앞 빌드의 그림을 연 것은 세지 않음
const SHOWS = /"file_path"|view_image|^\s*\{\s*"path"/;
const looksOf = (w, x) => x.record.calls.slice(w.looked[x.ref] || 0).filter((c) => SHOWS.test(c) && /\.png/i.test(c));
// 에이전트 하나의 답 { text, verdict, against, late }. against 는 판정 줄을 두 번 적어 세지 않는 반대까지 봄. late 는 이어 부른 뒤에 왔는데 부른 판의 판정이 아닌 것(앞 답의 되풀이). asked 는 { rev, said: 부를 때까지의 답 수 }
function answersOf(tools, { ref, record }, asked) {
  const all = record.finals.map((f) => ({ ref, text: f.text, verdict: verdictOf(tools, f.text), against: tools.verdictLines(f.text).includes('ITERATE'), late: false }));
  const after = asked ? all.slice(asked.said) : [];
  if (!after.some((f) => f.verdict && f.text.includes(asked.rev))) after.forEach((f) => { f.late = true; });
  return all;
}
function seatAnswers(w, tools, seat, rev, refs, asked) {
  const tried = refs.map((ref) => ({ ref, record: tools.finalsOf(ref, process.env) })).filter((x) => x.record)
    .map((x) => Object.assign(x, { flaw: flawOf(w, seat, x.record, rev), answers: answersOf(tools, x, asked[x.ref]) }));
  const good = tried.filter((x) => !x.flaw);
  const finals = good.flatMap((x) => x.answers);
  const now = finals.filter((f) => f.verdict && f.text.includes(rev));
  // 마지막 좌석이 이어 불러도 앞 답을 되풀이했으면 더 부르지 않음. 더 앞의 좌석으로 돌아가지도 않음
  const newest = good[good.length - 1], repeated = Boolean(newest) && newest.answers.some((f) => f.late), last = repeated ? null : newest;
  const heard = tried.flatMap((x) => x.answers.filter((f) => f.verdict || f.against).map((f) => ({ ...f, counted: Boolean(!x.flaw && !f.late && f.verdict && revIn(f.text)) })));
  return { flaws: tried.filter((x) => x.flaw).map((x) => x.flaw), finals, heard, ref: last ? last.ref : null, said: last ? last.answers.length : 0, repeated, refs, looks: good.map((x) => looksOf(w, x)), called: Object.fromEntries(tried.map((x) => [x.ref, x.record.calls.length])),
    // 같은 판을 두고 여러 번 답했으면 처음 반대한 답을 씀. 말로 뒤집은 승인은 세지 않음
    answer: now.find((f) => f.verdict !== 'APPROVE') || now[0] || null,
    working: good.some((x) => x.record.unfinished && Date.now() - x.record.at < STALLED) };
}
// 기록을 남기지 않는 실행(codex exec --ephemeral)만 좌석의 답 전문을 파일로 받음
function savedAnswer(w, tools, seat, rev, taken) {
  const file = path.join(w.dir, 'review', seat + '.answer.md');
  const text = readOr(file, Buffer.from('')).toString('utf8').replace(/^\uFEFF/, '').trim();
  const verdict = text && taken.indexOf(text) < 0 ? verdictOf(tools, text) : null;
  if (text) taken.push(text);
  const answer = verdict && text.includes(rev) ? { ref: file, text, verdict } : null;
  return { flaws: [], finals: answer ? [answer] : [], ref: null, looks: [], called: {}, answer, working: false };
}
const keepsRecords = (tools, env) => Boolean(env.CLAUDE_CODE_SESSION_ID) || Boolean(env.CODEX_THREAD_ID && !tools.unrecorded(env.CODEX_THREAD_ID, env));

// 기록 파일의 시각은 Date.now() 와 눈금이 달라 뒤에 쓴 것도 조금 이르게 적힘(Windows 에서 2ms 안팎)
const CLOCK_SLACK = 2000;
function readSeats(w, tools) {
  const kept = keepsRecords(tools, process.env);
  // 좌석은 이 폴더에서 처음 돌린 뒤에 뜸. 이 세션의 기록에서 찾고, 찾은 id 를 남겨 세션이 바뀌어도 이어 읽음
  const file = path.join(w.dir, 'review', 'seats.json');
  const saved = readJson(file);
  const known = Object.assign({ since: Date.now(), before: [], refs: {}, against: {}, asked: {}, opened: {} }, saved);
  const found = kept ? tools.agentsOf(process.env, { since: known.since - CLOCK_SLACK }) : [];
  // 처음 돌릴 때 이미 있던 에이전트는 이번 좌석이 아님(같은 폴더에서 한 앞 실행의 좌석 포함)
  if (!saved) known.before = found.map((a) => a.ref);
  const agents = found.filter((a) => !known.before.includes(a.ref));
  const taken = [];
  // 단일 파일이나 그림이 바뀌면 그때까지의 부름 수부터 셈. 앞 판의 도구가 남긴 기록에는 shots 가 없음
  const shots = shotsHash(w);
  w.looked = known.html === w.sha && (known.shots || shots) === shots ? known.looked || {} : known.called || {};
  const seats = REVIEW.concat(KOREAN).map(([seat, label]) => {
    const group = seat.split('-')[0];
    const own = agents.filter((a) => isFor(w, seat, a.told[0] || '')).map((a) => a.ref);
    const refs = [...new Set((known.refs[seat] || []).concat(own, w.o.seats[seat] || []))];
    const rev = w.revs[group], found = kept ? seatAnswers(w, tools, seat, rev, refs, known.asked) : savedAnswer(w, tools, seat, rev, taken);
    // 이 판을 처음 볼 때 이미 있던 좌석의 수. 그 뒤에 늘어난 것이 이 판에서 새로 띄운 좌석임
    if (!known.opened[seat] || known.opened[seat].rev !== rev) known.opened[seat] = { rev, had: refs.length };
    const mute = kept && !found.answer && !found.ref && !found.working && refs.length - known.opened[seat].had >= FRESH;
    return Object.assign({ seat, label, group, mute }, found);
  });
  // 반대가 나온 판. 이 수가 회차임. 같은 판을 여러 좌석이 반대해도 한 번으로 셈
  const against = Object.fromEntries(['review', 'korean'].map((g) => [g, [...new Set((known.against[g] || []).concat(seats.filter((s) => s.group === g).flatMap((s) => s.finals.filter((f) => f.verdict === 'ITERATE' && !f.late).map((f) => revIn(f.text))).filter(Boolean)))]]));
  const state = { since: known.since, before: known.before, refs: kept ? Object.fromEntries(seats.map((s) => [s.seat, s.refs])) : known.refs, against,
    html: w.sha, shots, looked: w.looked, called: Object.assign({}, known.called, ...seats.map((s) => s.called)), asked: known.asked, opened: known.opened };
  writeJson(file, state);
  // 좌석을 띄운 뒤 뜬 에이전트인데 어느 좌석의 것도 아닌 것
  const strays = kept && !process.env.CODEX_THREAD_ID ? agents.filter((a) => !seats.some((s) => s.refs.includes(a.ref))).length : 0;
  return { kept, seats, strays, file, state, past: against.korean.filter((r) => r !== w.revs.korean).length, rounds: { review: against.review.length, korean: against.korean.length } };
}

// ---------- 다음 할 일 ----------

const WAIT = {
  claude: '- 기다리기: 한 메시지에서 모두 `run_in_background: false` 로 띄움(그 인자가 없으면 뺌). 답이 도구 결과로 와서 턴이 끝나지 않음. 백그라운드로 떴거나 SendMessage 로 이어 보냈을 때만 `좌석의 답을 기다리는 중` 한 줄로 차례를 끝내고, 끝났다는 알림을 받아 이어 감',
  codex: '- 기다리기: 띄운 턴에서 `wait_agent` 를 `timeout_ms` 600000 으로 부름. 답(FINAL_ANSWER)을 아직 받지 못한 에이전트가 있을 때만 부르고, 모두 받았으면 부르지 않음. 하나만 소식이 와도, 시간이 다 돼도 돌아오므로 그때마다 다시 보고, 답이 남은 에이전트가 있을 때만 다시 부름. 끝난 에이전트에 더 시킬 때는 `followup_task`(v1 은 `send_input`). `send_message` 는 끝난 에이전트를 다시 움직이지 않아 기다려도 올 답이 없음. 둘 다 없는 판이면 새로 띄움. 하위 에이전트가 끝나도 세션을 다시 부르지 않으니 모두 받기 전에 답을 보내 턴을 끝내지 않음'
};
const HOW = {
  claude: '- 새로 띄움은 Agent 도구(general-purpose, model 없이), 이어 보냄은 SendMessage. SendMessage 가 없으면 새로 띄움',
  codex: '- 새로 띄움은 `spawn_agent`(태스크 이름은 줄 맨 앞의 이름, `fork_turns="none"`, model 없이), 이어 보냄은 `followup_task`'
};
function runtimes() {
  if (process.env.CODEX_THREAD_ID) return ['codex'];
  return process.env.CLAUDE_CODE_SESSION_ID ? ['claude'] : ['claude', 'codex'];
}
// 회차가 불어난다고 멈추고 사용자에게 묻는 세션이 있어, 끝이 정해져 있음을 앞쪽에 적음(출력의 앞만 잘라 보는 일이 많음)
const limitLine = (rounds) => '- 남은 회차: ' + [['독립 검토', 'review'], ['한글 검수', 'korean']].map(([label, g]) => label + ' ' + Math.max(0, ROUNDS - rounds[g])).join(', ')
  + '. 다 쓰면 이 명령이 스스로 끝내고 남은 반대를 적은 [보낼 글] 을 냄. 지적이 되풀이돼도 멈추거나 사용자에게 묻지 않고 이어 감';
// 이어 부르는 좌석마다 부른 판과 그때까지의 답 수를 남김. 다음에 이 뒤의 답이 그 판의 것인지 봄
function keepCalls(w, { file, state }, due) {
  due.filter((s) => s.ref).forEach((s) => { state.asked[s.ref] = { rev: w.revs[s.group], said: s.said }; });
  writeJson(file, state);
}
// 좌석 하나를 부르는 두 줄: 어떻게 부르는지와 줄 지시
function callLines(w, s) {
  const refs = s.refs || [], n = s.ref ? refs.indexOf(s.ref) + 1 : refs.length + 1;
  const how = s.ref ? '. 이어 보냄(받는 에이전트 ' + s.ref + ')' : '. 새로 띄움' + (s.repeated ? '(앞 좌석은 이어 불러도 지금 판을 판정하지 않음. 그 좌석에 다시 보내지 않고 아래 이름으로 새 좌석을 띄움. 회차는 늘지 않음)' : '');
  return ['- ' + s.label + how, '  ' + lineOf(w, s.seat, n)];
}
function callSeats(w, group, read, notes) {
  const { kept, strays, rounds } = read;
  const waiting = group.filter((s) => !s.answer);
  if (!waiting.length) return;
  const due = waiting.filter((s) => !s.working);
  const names = runtimes();
  if (!due.length) throw new Todo('좌석의 답을 기다림: ' + waiting.map((s) => s.label).join(', '), names.map((n) => WAIT[n]));
  keepCalls(w, read, due);
  const jobs = due.flatMap((s) => (s.flaws.length ? ['- ' + s.label + ' 의 앞 답은 세지 않음: ' + s.flaws[s.flaws.length - 1]] : [])
    .concat(s.finals.length ? ['- ' + s.label + ' 의 앞 답은 이 판의 판정이 아님: 파일이 바뀌었거나, 지시 파일 끝의 `대상:` 줄과 판정 줄 하나와 근거 가운데 빠진 것이 있음'] : [])
    .concat(callLines(w, s)));
  const round = rounds[due[0].group] + 1;
  throw new Todo('좌석 ' + due.length + '개에 한 메시지에서 모두 보냄(' + round + '회차, 최대 ' + ROUNDS + '회차). 사용자에게 묻지 않고 바로 함', [limitLine(rounds)]
    .concat(round === ROUNDS ? ['- 마지막 회차임. 지적이 나와도 파일을 고치지 않고 이 명령부터 다시 돌림. 고친 판은 검토받지 않은 것이라 넘길 파일로 확정되지 않음'] : [], '- 지시는 아래 줄 하나만 그대로. 결론, 앞 판정, 장부 경로, 대상 해시를 더하면 그 답은 세지 않음', notes, jobs, strays && waiting.every((s) => !s.refs || !s.refs.length) ? ['- 앞서 띄운 하위 에이전트 ' + strays + '개는 좌석으로 세지 못함: 첫 지시에 좌석의 지시 파일 경로가 없음'] : [], names.map((n) => HOW[n]), names.map((n) => WAIT[n]),
      '- 답을 받으면 파일을 고치기 전에 이 명령을 먼저 다시 돌림. 고칠 것과 남은 회차를 명령이 냄',
      kept ? [] : ['- 이 실행은 하위 에이전트 기록을 남기지 않음. 받은 답 전문을 글자 그대로 저장함: ' + path.join(w.dir, 'review', '<review-1 같은 좌석>.answer.md')],
      '- 하위 에이전트 도구가 이 세션에 없거나 오류를 냈을 때만: --incomplete "띄울 수 없음: <받은 오류 글>" 을 더해 다시 돌림'));
}
const against = (seats) => seats.filter((s) => s.answer && s.answer.verdict !== 'APPROVE');
function points(text) {
  const all = text.split(/\r?\n/).map((l) => l.replace(/^[\s*-]+/, '').replace(/\*\*/g, '')).filter((l) => /^지적\s*\d*\s*:/.test(l) && !/^지적\s*\d*\s*:\s*없음/.test(l));
  return all.map((l) => one(l.replace(/^[^:]*:/, '')));
}
function fixPoints(w, group, rounds) {
  const no = against(group);
  if (!no.length || w.o.incomplete) return;
  throw new Todo('반대한 좌석의 지적을 한 번에 고침(' + rounds[no[0].group] + '회차, 최대 ' + ROUNDS + '회차). 답 전문: ' + path.join(w.dir, 'seat-answers.md'),
    [limitLine(rounds)].concat(no.flatMap((s) => ['- ' + s.label].concat((points(s.answer.text).length ? points(s.answer.text) : ['답 전문을 봄']).map((p) => '  - ' + cut(p, 300))))).concat([
      '- 안내 문서는 바로 고침. 단일 파일과 보고 JSON 은 손으로 고치지 않고 입력이나 옵션을 고쳐 3단계부터 다시 함. 고치면 같은 좌석이 새 판을 다시 판정함',
      '- 지적이 단일 파일이나 보고의 사실과 다르면 안내를 바꾸지 않음. 지적이 틀렸으면 그것을 보일 파일 경로와 명령만 적음: ' + w.evidenceFile,
      '- 고칠 수 없는 지적만 남았으면: --incomplete "합의 못 함: <고치지 않은 까닭>" 을 더해 다시 돌림']));
}
function keepAnswers(w, seats) {
  const text = seats.flatMap((s) => s.finals.map((f, i) => '## ' + s.label + ', 답 ' + (i + 1) + '\n\n' + f.text.trim() + '\n')).join('\n');
  if (text) fs.writeFileSync(path.join(w.dir, 'seat-answers.md'), '# 좌석의 답 전문. 검토자에게 주지 않음\n\n' + text);
}
// 독립 검토 3명이 이 단일 파일을 앞에서 승인했고 그 뒤로 안내의 글만 바뀌었는지
function onlyGuideChanged(w, seats) {
  return seats.filter((s) => s.group === 'review').every((s) => {
    const said = s.finals.filter((f) => f.verdict), rev = said.length && revIn(said[said.length - 1].text);
    // 같은 판을 두고 말로 뒤집은 승인은 승인이 아님
    return w.versions.some((v) => v.review === rev && v.html === w.sha) && said.every((f) => f.verdict === 'APPROVE' || revIn(f.text) !== rev);
  });
}
// 합의까지 남은 일이 있으면 던짐. 끝낼 까닭이 띄울 수 없음, 사용자 지시, 검사 실패면 좌석을 더 부르지 않음
function settle(w, read) {
  const { seats, rounds } = read;
  if (/^(띄울 수 없음|사용자 지시|검사 실패)/.test(w.o.incomplete || '')) return;
  const groups = [['review', '독립 검토'], ['korean', '한글 검수']].map(([g, label]) => {
    const group = seats.filter((s) => s.group === g);
    return { label, group, over: rounds[g] >= ROUNDS && !group.every((s) => s.answer && s.answer.verdict === 'APPROVE') };
  });
  const spent = (x) => '합의 못 함: ' + x.label + ' ' + ROUNDS + '회차까지 반대가 남음';
  // 문장을 고칠 때마다 독립 검토를 다시 부르지 않게, 한글 검수를 마친 글을 한 번에 줌. 차례만 바꿈: 확정은 여섯이 모두 답한 판만
  if (onlyGuideChanged(w, seats)) groups.reverse();
  // 마지막 회차 뒤에 파일을 고쳤으면 더 묻지 않음. 고친 판은 검토받지 않은 것이라 확정하지 않음
  const dead = groups.find((x) => x.over && x.group.some((s) => !s.answer));
  const mute = seats.find((s) => s.mute);
  if (dead) w.o.incomplete = (w.o.incomplete || spent(dead)) + '. 그 뒤에 고친 판은 검토받지 않음';
  else if (mute) w.o.incomplete = (w.o.incomplete ? w.o.incomplete + '. ' : '합의 못 함: ') + mute.label + ' 자리에 새로 띄운 ' + FRESH + '명이 모두 이 판을 판정하지 않음';
  else groups.forEach((x, i) => {
    if (x.over && !w.o.incomplete) w.o.incomplete = spent(x);
    callSeats(w, x.group, read, i && groups[0].over ? ['- ' + groups[0].label + '는 ' + ROUNDS + '회차에서 끝남. 남은 반대는 보낼 글에 적힘. 단일 파일과 안내를 더 고치지 않음'] : []);
    fixPoints(w, x.group, rounds);
  });
  const before = seats.flatMap((s) => s.finals.filter((f) => f.verdict === 'ITERATE' && f !== s.answer));
  if (before.length && !w.o.fixed) throw new Todo('같은 명령에 --fixed "<검토에서 나온 지적과 고친 것을 한두 문장으로>" 를 더해 다시 돌림', ['- 앞 지적은 seat-answers.md 에 있음: ' + path.join(w.dir, 'seat-answers.md')]);
}

// ---------- 보낼 글 ----------

const num = (v) => (typeof v === 'number' ? v.toLocaleString('en-US') : '미확인');
function checkLines(w) {
  if (!w.check || !w.html) return ['- 검사: 통과한 검사 없음'];
  const s = w.check.static || {};
  const head = '- 검사: 정적 ' + num(s.pass) + '개 통과, ' + num(s.fail) + '개 실패. ';
  if (!ran(w.check)) return [head + '브라우저 검사와 원본 비교는 안 함(' + cut(one(w.check.browser && w.check.browser.reason || '브라우저 없음'), 120) + ')'];
  const b = w.check.browser;
  return [head + '브라우저 ' + num(b.pages) + '쪽, 바깥 요청 ' + num(b.outward) + ', 놓친 파일 ' + num(b.missedFiles) + ', 답 없는 API ' + num(b.apiMissesNotAllowed)].concat(ran(w.compare) ? [compareLine(w.compare.browser)] : []);
}
function compareLine(c) {
  const over = [[c.firstLoadMs, 5000, '첫 로드'], [c.heapMB, 1024, '메모리']].filter((x) => x[0] > x[1]).map((x) => x[2] + ' 기준 초과');
  return '- 원본과 비교: 화면 차이 최대 ' + num(c.maxDiffRatio) + '(한도를 넘은 화면 ' + (c.diffOverOwnLimit || []).length + '), 디자인 편집 시험 ' + c.editProbe + ', 첫 로드 ' + num(c.firstLoadMs) + 'ms, 메모리 ' + num(c.heapMB) + 'MB' + (over.length ? '. ' + over.join(', ') : '');
}
function verdictLine(w, seats) {
  const say = (s) => { const x = standing(w, s); return !x ? '답 없음' : x.verdict + (x.now ? '' : x.same ? '(안내를 고치기 전 판의 답)' : '(앞 빌드의 답)'); };
  const groups = [['독립 검토', 'review'], ['한글 검수', 'korean']].map(([label, g]) => {
    const own = seats.filter((s) => s.group === g);
    return label + ' ' + (new Set(own.map(say)).size === 1 ? own.length + '명 모두 ' + say(own[0]) : own.map((s) => s.label.slice(-1) + '번 ' + say(s)).join(', '));
  });
  return '- 검토 판정: ' + groups.join('. ');
}
const few = (list, n) => list.slice(0, n).join(', ') + (list.length > n ? ' 외 ' + (list.length - n) + '건' : '');
// 단일 파일과 원본의 그림을 한 검토자가 다 연 화면만 눈으로 견준 것. 나머지는 이름을 적어 미확인
function eyeLines(w, seats) {
  if (!ran(w.compare)) return [];
  const looks = seats.filter((s) => s.group === 'review' && (s.answer || s.finals.some((f) => f.verdict && sameFile(w, s, f.text)))).flatMap((s) => s.looks);
  const opened = (calls, file) => calls.some((c) => c.split(/[\\/"'`\s]+/).includes(file));
  const pairOf = (d) => (d.shots || []).filter((f) => PAIRED.test(f));
  const seen = (d) => pairOf(d).length === 2 && looks.some((calls) => pairOf(d).every((f) => opened(calls, f)));
  const [yes, no] = [true, false].map((want) => (w.compare.browser.detail || []).filter((d) => seen(d) === want).map(screenOf));
  return [yes.length && '- 독립 검토자가 그림을 열어 원본과 눈으로 견준 화면: ' + few(yes, 8), no.length && '- 눈으로 안 본 화면(미확인): ' + few(no, 8) + '. 그림을 연 기록이 없고 화소 비교만 함'].filter(Boolean);
}
// 미확인이라고 적은 부분만. "미확인 없음", "미확인 0건" 은 뺌
const unknownIn = (r) => String(r.evidence || '').split(/\r?\n|;\s*|\.\s+/).filter((c) => /미확인/.test(c.replace(/미확인(인|한)?\s*(것|항목|화면)?(은|는|이|가)?\s*(0(?!\d)|없음)/g, ''))).map((c) => one(c).replace(/\.$/, '')).join('. ');
const sizeOf = (x) => (typeof x.bytes !== 'number' ? '' : '(' + (x.code === 'design-small' ? '디자인 CSS ' : '') + num(x.bytes) + '바이트)');
function countWords({ docs, list }) {
  const n = (kind) => list.filter((r) => (r.kind === 'html') === (kind === 'html')).length;
  return list ? '녹화에 든 요청은 ' + (docs ? 'HTML 응답 ' + n('html') + '건, ' : '') + 'API ' + n('api') + '건. ' : '';
}
// 장부에서 사용자에게 알릴 줄. 7단계 줄은 이 도구가 아는 것이라 뺌
function noteLines(w, seats) {
  const rows = lastRows(readLedger(w.ledger).rows).filter((r) => r.step !== 7 && !/실기기/.test(r.item));
  const chosen = (unasked) => rows.filter((r) => r.step === 0 && r.status === 'provisional' && isUnasked(r) === unasked).map((r) => one(r.item));
  const [unasked, advised] = [chosen(true), chosen(false)];
  const undone = rows.filter(isOpen).map((r) => one(r.item) + '(' + cut(one(r.evidence || ''), 100) + ')');
  const unknown = rows.filter((r) => !isOpen(r) && unknownIn(r)).map((r) => one(r.item) + '(' + cut(unknownIn(r), 160) + ')');
  const warned = ((w.build && w.build.warnings) || []).map((x) => (isObject(x) ? x.code + sizeOf(x) : x));
  // 반대한 좌석의 것을 앞에. 지금 판의 답이 없으면 마지막으로 답한 판의 반대를 따로 적어 반대가 숨지 않게 함. 그 뒤의 판에서 승인한 지적은 풀린 것이라 뺌
  const said = seats.map((s) => ({ s, x: standing(w, s) })).filter(({ x }) => x && (x.now || x.verdict === 'ITERATE')).sort((a, b) => (a.x.verdict === 'APPROVE') - (b.x.verdict === 'APPROVE'));
  const [open, unseen] = [true, false].map((now) => said.filter(({ x }) => x.now === now).flatMap(({ s, x }) => points(x.text).map((p) => s.label + ': ' + cut(p, 160))));
  const left = (name, all) => all.length && '- ' + name + ': ' + few(all, 3) + (all.length > 3 ? '. 전문: `' + path.join(w.dir, 'seat-answers.md') + '`' : '');
  const blind = blindRecording(w) && '- 녹화 틈: 녹화 파일로는 도구가 연 문서를 가리지 못함. ' + countWords(requestsOf(w)) + '빠진 요청이 있는지는 미확인';
  return [left('남은 지적', open), left('마지막 반대의 지적(그 뒤에 고친 판은 검토받지 않음)', unseen), blind, unasked.length && '- 묻지 않고 정함: ' + few(unasked, 8), advised.length && '- 권장값으로 정함: ' + few(advised, 8),
    undone.length && '- 하지 못한 것: ' + few(undone, 3), unknown.length && '- 미확인: ' + few(unknown, 3), warned.length && '- 빌드 경고: ' + few([...new Set(warned)], 5)].filter(Boolean);
}
function headline(w, gap, seats) {
  const no = against(seats).length;
  if (gap || !w.guide || seats.some((s) => !s.answer)) return '넘김을 마치지 못했습니다. ' + (w.o.incomplete || '') + '. 넘길 파일로 확정하지 않았습니다.';
  if (no) return '검토자들이 합의하지 못한 채 넘길 파일을 만들었습니다. 반대한 좌석은 ' + no + '개입니다. ' + w.o.incomplete;
  return '단일 HTML 과 넘길 파일을 만들었습니다. 독립 검토 3명과 한글 검수 3명이 모두 승인했습니다.';
}
function fileLines(w, sure) {
  const list = [w.html && '  - `' + w.name + '`: ' + num(w.html.length) + '바이트. 파일 하나로 열림', w.guide && '  - `handoff.md`: 받는 팀 안내',
    sure && '  - `handoff.sha256`: `' + w.sha + '`'].filter(Boolean);
  return ['- ' + (sure ? '넘길 파일' : '지금까지 만든 파일') + '(`' + path.join(w.dir, 'out') + '`)'].concat(list.length ? list : ['  - 없음']);
}
// 확정하면 sha256 목록을 쓰고, 아니면 앞서 확정한 목록이 남지 않게 지움
function writeSum(w, sure) {
  const file = w.out('handoff.sha256');
  if (sure) fs.writeFileSync(file, w.sha + '  ' + w.name + '\n');
  else if (fs.existsSync(file)) fs.unlinkSync(file);
}
function send(w, gap, seats) {
  const sure = !gap && Boolean(w.guide) && seats.every((s) => s.answer);
  writeSum(w, sure);
  const device = w.o.device ? cut(one(w.o.device), 200) : '미확인. 받는 팀 PC 에서 드라이브 문자 경로, 한글과 공백이 든 폴더, 쓰는 브라우저로 열리는지 확인해 주십시오';
  const text = [headline(w, gap, seats), ''].concat(fileLines(w, sure), checkLines(w), verdictLine(w, seats), eyeLines(w, seats),
    w.o.fixed ? ['- 검토에서 고친 것: ' + cut(one(w.o.fixed), 400)] : [], noteLines(w, seats), '- 실기기 확인: ' + device);
  process.stdout.write(['[보낼 글]'].concat(text, '[보낼 글 끝]',
    '사용자는 이 출력을 보지 못함. 두 표지 사이의 줄을 모두 그대로 마지막 답으로 보냄. 줄이거나 표로 바꾸지 않음. 더할 말은 그 아래에 한두 줄만').join('\n') + '\n');
  return { exit: 0, confirmed: sure, agreed: sure && !against(seats).length, sha256: w.sha };
}

async function next(argv) {
  const w = openWork(readArgs(argv));
  if (!READER) throw new Error('ralph-qa 스킬의 seat-answers.mjs 가 이 스킬 옆에 없어 좌석의 답을 읽지 못함. banker 를 다시 설치함');
  const tools = await import(pathToFileURL(READER).href);
  const gap = requireReady(w);
  const read = readSeats(w, tools);
  if (w.html && w.guide && w.check) writeSeatFiles(w, read);
  keepAnswers(w, read.seats);
  if (gap && !/^(검사 실패|사용자 지시)/.test(w.o.incomplete)) throw new Todo(gap[0], gap.slice(1).map((s) => '- ' + s));
  settle(w, read);
  return send(w, gap, read.seats);
}

function printTodo(e, t0) {
  process.stdout.write(['[다음 할 일] ' + e.message].concat(e.lines, '한 뒤 같은 명령을 다시 돌림. [보낼 글] 이 나오기 전에는 넘김이 끝나지 않은 것이라 끝났다고 답하지 않음').join('\n') + '\n');
  printResult({ tool: 'handoff', ok: false, exit: 1, ms: Date.now() - t0, next: e.message });
  return 1;
}
async function main(argv) {
  const t0 = Date.now();
  if (argv.indexOf('--help') >= 0) { process.stdout.write(USAGE + '\n'); return 0; }
  try {
    const r = await next(argv);
    printResult(Object.assign({ tool: 'handoff', ok: r.confirmed, exit: r.exit, ms: Date.now() - t0 }, r));
    return r.exit;
  } catch (e) {
    if (e instanceof Todo) return printTodo(e, t0);
    return reportFailure({ tool: 'handoff', exit: 2, t0, message: e.message, error: e.message, log: 'handoff: ' + e.message + (e instanceof UsageError ? '\n' + USAGE : '') });
  }
}

// realpath 가 읽지 못하는 경로는 resolve 로 견줌. false 로 답하면 아무 일도 안 하고 종료 0 이 됨
function invokedDirectly() {
  const ranAs = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
}

if (invokedDirectly()) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
