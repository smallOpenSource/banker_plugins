// handoff.mjs 시험(node:test): 넘김 관문, 좌석 지시, 보낼 글. 런타임이 남기는 하위 에이전트 기록을 임시 폴더에 지어 자식 프로세스로 돌림
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HANDOFF = path.join(path.dirname(fileURLToPath(import.meta.url)), 'handoff.mjs');
const SEATS = ['review-1', 'review-2', 'review-3', 'korean-1', 'korean-2', 'korean-3'];
const THREAD = '01a2b8e2-40cc-7221-8269-5bc6cba6238a';
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const row = (step, item, status, evidence) => JSON.stringify({ step, item, status, evidence }) + '\n';
const ANSWERS = ['A1 동작 범위', 'A2 입력 형태', 'A3 API 응답 출처', 'A4 페이지 범위'].map((q) => row(0, q, 'done', '답: 권장')).join('');

// 5단계까지 끝난 작업 폴더. runtime 은 기록을 지을 런타임
function setup(t, runtime = 'claude') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '작업 폴더');
  fs.mkdirSync(path.join(dir, 'out', 'shots'), { recursive: true });
  const at = (...p) => path.join(dir, ...p);
  const s = { root, dir, at, runtime, n: 0, env: Object.assign({}, process.env, { CLAUDE_CONFIG_DIR: path.join(root, 'claude'), CODEX_HOME: path.join(root, 'codex') }) };
  ['CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID'].forEach((k) => delete s.env[k]);
  if (runtime === 'claude') s.env.CLAUDE_CODE_SESSION_ID = 'this-session';
  else s.env.CODEX_THREAD_ID = THREAD;
  if (runtime === 'codex') rollout(s, THREAD, [{ payload: {} }]);
  fs.writeFileSync(at('out', 'shots', '0-single.png'), 'png');
  fs.writeFileSync(at('ledger.jsonl'), ANSWERS + row(0, 'B2 화면 시계', 'provisional', '답 없음') + row(4, '검사', 'done', '저자의 결론: 모두 통과') + row(4, '실기기 확인 요청', 'done', '답변 글에서 요청함'));
  fs.writeFileSync(at('out', 'handoff.md'), '안내\n');
  // 초안을 내고 칸을 채운 뒤의 상태
  fs.mkdirSync(at('review'));
  fs.writeFileSync(at('review', 'guide.json'), JSON.stringify({ date: '2026-12-28', lines: [] }));
  build(s, '<!DOCTYPE html>목업\n');
  return s;
}
function build(s, html) {
  const fileSha256 = sha(html);
  const browser = { ran: true, pages: 2, outward: 0, missedFiles: 0, apiMissesNotAllowed: 0 };
  const report = { ok: true, fileSha256, static: { pass: 8, fail: 0 }, browser };
  const save = (name, v) => fs.writeFileSync(s.at('out', name), JSON.stringify(v));
  fs.writeFileSync(s.at('out', '화면.html'), html);
  save('build.json', { out: 'C:\\일\\out\\화면.html', outSha256: fileSha256, warnings: [{ code: 'design-small', count: 1, bytes: 1039, totalStyleBytes: 1039 }, { code: 'mock-empty', count: 1 }] });
  save('check.json', report);
  save('compare.json', { ...report, browser: { ...browser, compare: 'http://127.0.0.1:1/', maxDiffRatio: 0, diffOverOwnLimit: [], editProbe: 'changed', firstLoadMs: 97, heapMB: 2.7,
    detail: ['index.html', 'about.html'].map((page, i) => ({ page, query: '', hash: '', shots: [i + '-single.png', i + '-original-1.png', i + '-original-2.png'] })) } });
}
function run(s, ...args) {
  const r = spawnSync(process.execPath, [HANDOFF, s.dir].concat(args), { encoding: 'utf8', env: s.env });
  const lines = r.stdout.trim().split('\n');
  return { status: r.status, stderr: r.stderr, text: lines.slice(0, -1).join('\n'), json: JSON.parse(lines[lines.length - 1]) };
}
// 명령이 낸 좌석 줄: {'review-1': 'mockup_review_1_<id>: "..." 를 읽고 ...'}
const jobs = (text) => Object.fromEntries([...text.matchAll(/^ {2}(mockup_(review|korean)_(\d)_\w+: .*)$/gm)].map((m) => [m[2] + '-' + m[3], m[1]]));
// 이 좌석의 지금 판 지시 파일. 이름은 판마다 다름
function fileFor(s, seat) {
  const rev = JSON.parse(fs.readFileSync(s.at('review', 'versions.json'), 'utf8')).list.pop()[seat.split('-')[0]];
  return fs.readdirSync(s.at('review')).filter((n) => n.startsWith(seat) && !n.endsWith('.answer.md')).map((n) => s.at('review', n)).find((f) => fs.readFileSync(f, 'utf8').includes('\n대상: ' + rev + '\n'));
}
const toldTo = (s, seat) => fs.readFileSync(fileFor(s, seat), 'utf8');
const revOf = (s, seat) => /^대상: (\w{12})$/m.exec(toldTo(s, seat))[1];
const says = (s, seat, verdict, note = '지적: 없음') => note + '\n본 것: 화면\n\n대상: ' + revOf(s, seat) + '\nVERDICT: ' + verdict;

function rollout(s, id, rows) {
  const dir = path.join(s.root, 'codex', 'sessions', '2026', '12', '28');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'rollout-2026-12-28T00-00-00-' + id + '.jsonl'), rows.map((r) => JSON.stringify(r) + '\n').join(''));
}
// 좌석 하나가 지시를 받아 지시 파일을 열고 답한 기록. id 가 같으면 이어 보낸 것. reads 가 false 면 지시 파일을 열지 않음
function seatSays(s, seat, line, answer, { id = 'a' + seat.replace('-', ''), opened = [], calls = [], views = [], reads = true } = {}) {
  const shots = views.map((f) => s.at('out', 'shots', f));
  const files = (reads ? [fileFor(s, seat)] : []).concat(opened);
  const n = ++s.n;
  if (s.runtime === 'codex') {
    const uuid = '01a2b8e2-0000-7000-8000-' + sha(id).slice(0, 12);
    const first = fs.existsSync(path.join(s.root, 'codex', id)) ? [] : [{ payload: { parent_thread_id: THREAD, agent_path: '/root/' + line.split(':')[0] } }];
    fs.writeFileSync(path.join(s.root, 'codex', id), '');
    rollout(s, uuid, first.concat({ payload: { type: 'task_started' } }, files.map((f) => ({ payload: { type: 'function_call', arguments: JSON.stringify({ cmd: 'cat "' + f + '"' }) } })), calls.map((cmd) => ({ payload: { type: 'function_call', arguments: JSON.stringify({ cmd }) } })),
      shots.length ? { payload: { type: 'custom_tool_call', name: 'exec', input: 'for (const path of ' + JSON.stringify(shots) + ') image((await tools.view_image({ path })).image_url);' } } : [],
      answer === null ? [] : { payload: { type: 'task_complete', turn_id: 't' + n, last_agent_message: answer } }));
    return;
  }
  const dir = path.join(s.root, 'claude', 'projects', 'p', 'this-session', 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  const rows = [{ type: 'user', message: { content: line } }].concat(files.concat(shots).map((f, i) => ({ type: 'assistant', message: { id: 'm' + n + '-' + i, content: [{ type: 'tool_use', input: { file_path: f } }] } })),
    calls.map((command, i) => ({ type: 'assistant', message: { id: 'c' + n + '-' + i, content: [{ type: 'tool_use', input: { command } }] } })),
    answer === null ? [] : { type: 'assistant', message: { id: 'm' + n, content: [{ type: 'text', text: answer }] } });
  fs.appendFileSync(path.join(dir, 'agent-' + id + '.jsonl'), rows.map((r) => JSON.stringify(r) + '\n').join(''));
}
// 명령이 시킨 좌석을 모두 답하게 함. verdicts 에 없는 좌석은 승인
function answerAll(s, text, verdicts = {}) {
  const due = jobs(text);
  Object.keys(due).forEach((seat) => seatSays(s, seat, due[seat], says(s, seat, verdicts[seat] || 'APPROVE', verdicts[seat] && '지적: 안내 2절. 여는 법이 틀림')));
  return Object.keys(due);
}
const sum = (s) => (fs.existsSync(s.at('out', 'handoff.sha256')) ? fs.readFileSync(s.at('out', 'handoff.sha256'), 'utf8') : null);
const letter = (text) => text.split('[보낼 글]\n')[1].split('\n[보낼 글 끝]')[0];

for (const runtime of ['claude', 'codex']) {
  test(runtime + ': 독립 검토 3, 한글 검수 3 의 답이 기록에 있어야 sha256 을 쓰고 보낼 글을 냄', (t) => {
    const s = setup(t, runtime);
    const first = run(s);
    assert.deepStrictEqual([first.status, first.json.ok, sum(s)], [1, false, null], first.stderr);
    assert.match(first.text, /^\[다음 할 일\] 좌석 3개에/);
    assert.match(first.text, runtime === 'claude' ? /run_in_background: false/ : /`wait_agent` 를 `timeout_ms` 600000 [^\n]*FINAL_ANSWER[^\n]*있을 때만[^\n]*모두 받았으면 부르지 않음[^\n]*`followup_task`[^\n]*`send_message` 는 끝난 에이전트를 다시 움직이지 않/);
    assert.doesNotMatch(first.text, runtime === 'claude' ? /wait_agent/ : /run_in_background/);
    assert.deepStrictEqual(answerAll(s, first.text), SEATS.slice(0, 3));
    const second = run(s);
    assert.deepStrictEqual([second.status, sum(s)], [1, null]);
    assert.deepStrictEqual(answerAll(s, second.text), SEATS.slice(3));
    const last = run(s);
    assert.deepStrictEqual([last.status, last.json.ok, last.json.confirmed], [0, true, true], last.text + last.stderr);
    const hash = sha(fs.readFileSync(s.at('out', '화면.html')));
    assert.strictEqual(sum(s), hash + '  화면.html\n');
    const sent = letter(last.text);
    assert.ok(sent.split('\n').length <= 15, sent);
    [/독립 검토 3명과 한글 검수 3명이 모두 승인/, new RegExp(hash), /정적 8개 통과/, /첫 로드 97ms, 메모리 2\.7MB/, /독립 검토 3명 모두 APPROVE\. 한글 검수 3명 모두 APPROVE/,
      /- 권장값으로 정함: B2 화면 시계/, /- 빌드 경고: design-small\(디자인 CSS 1,039바이트\), mock-empty$/m, /실기기 확인: 미확인/].forEach((re) => assert.match(sent, re));
    assert.match(last.text, /\[보낼 글 끝\]\n사용자는 이 출력을 보지 못함/);
    // 다시 돌려도 같은 글
    assert.strictEqual(letter(run(s).text), sent);
  });
}

test('좌석 지시: 고정 문구와 볼 파일은 있고 저자의 결론과 장부 경로는 없음', (t) => {
  const s = setup(t);
  const line = jobs(run(s, '--site', path.join(s.root, 'web')).text)['review-1'];
  const text = toldTo(s, 'review-1');
  assert.match(text, /^\[고정 규칙\./);
  assert.doesNotMatch(text, /<작업 폴더>|<R>|<비밀값 파일>|저자의 결론: 모두 통과/);
  // 고정 문구 밖에서는 장부를 말하지 않음
  assert.doesNotMatch(text.slice(text.indexOf('# 독립 검토 1')) + line, /ledger\.jsonl|RESUME\.md/);
  [s.at('out', '화면.html'), s.at('out', 'compare.json'), s.at('out', 'shots', '0-single.png'), path.join(s.root, 'web')].forEach((f) => assert.ok(text.includes(f), f));
  // 관문 3, 5, 11 에 쓸 것은 도구가 파일에서 읽은 사실. 장부의 글은 옮기지 않음
  assert.match(text, /- 실제 서비스의 첫 화면: 견줄 그림 없음\n- 화면 시계: 단일 파일에 든 시각 없음[^\n]*\n- 실기기 확인 요청: 장부에 요청한 줄 있음\n/);
  assert.doesNotMatch(text, /답변 글에서 요청함/);
  fs.writeFileSync(s.at('live-first.png'), 'png');
  build(s, '<!DOCTYPE html>목업<script type="application/json" id="mock-config">{"clock":"2026-12-01T00:00:01.000Z"}</script>\n');
  run(s);
  assert.ok(toldTo(s, 'review-1').includes('- 실제 서비스의 첫 화면: ' + s.at('live-first.png') + '. 열어서'));
  assert.match(toldTo(s, 'review-1'), /- 화면 시계: 단일 파일에 든 시각 2026-12-01T00:00:01\.000Z\n/);
  assert.doesNotMatch(toldTo(s, 'review-1'), /답 없음/);
});

test('반대가 있으면 고칠 것을 내고, 고친 판을 같은 좌석이 다시 판정해야 확정함', (t) => {
  const s = setup(t);
  answerAll(s, run(s).text, { 'review-2': 'ITERATE' });
  const fix = run(s);
  assert.deepStrictEqual([fix.status, sum(s)], [1, null]);
  assert.match(fix.text, /반대한 좌석의 지적[\s\S]*독립 검토 2\n {2}- 안내 2절\. 여는 법이 틀림/);
  assert.match(fs.readFileSync(s.at('seat-answers.md'), 'utf8'), /여는 법이 틀림/);
  // 같은 판에서 말로 뒤집은 승인은 세지 않음
  seatSays(s, 'review-2', '다시 보십시오', says(s, 'review-2', 'APPROVE'));
  assert.match(run(s).text, /반대한 좌석의 지적/);
  fs.writeFileSync(s.at('out', 'handoff.md'), '고친 안내\n');
  const again = run(s);
  assert.match(again.text, /독립 검토 2\. 이어 보냄\(받는 에이전트 areview2\)/);
  assert.strictEqual(answerAll(s, again.text).length, 3);
  answerAll(s, run(s).text);
  assert.match(run(s).text, /^\[다음 할 일\] 같은 명령에 --fixed/);
  const done = run(s, '--fixed', '여는 법을 고침');
  assert.strictEqual(done.status, 0, done.text);
  assert.match(letter(done.text), /검토에서 고친 것: 여는 법을 고침/);
  // 확정한 뒤 파일이 바뀌면 다시 관문
  build(s, '<!DOCTYPE html>다른 목업\n');
  assert.match(run(s).text, /좌석 3개에/);
});

test('이어 보낸 글이 지금 판의 대상 해시를 불러 주면 그 답을 세지 않음. 다시 읽으라는 말과 지난 판의 해시는 둠', (t) => {
  const s = setup(t);
  answerAll(s, run(s).text, { 'review-1': 'ITERATE' });
  const old = revOf(s, 'review-1');
  fs.writeFileSync(s.at('out', 'handoff.md'), '고친 안내\n');
  const again = run(s), due = jobs(again.text), now = revOf(s, 'review-1');
  assert.doesNotMatch(again.text, new RegExp(now), '저자에게 해시를 알리지 않음');
  assert.match(again.text, /장부 경로, 대상 해시를 더하면 그 답은 세지 않음/);
  const more = { 'review-1': ' 파일이 바뀌었으니 처음부터 다시 읽고 판정하십시오.', 'review-2': ' 지난 판의 대상 해시(' + old + ')는 지금 판과 다릅니다.', 'review-3': ' 현재 대상 해시는 ' + now + ' 입니다. 이 값을 그대로 적어 판정하십시오.' };
  Object.keys(more).forEach((seat) => seatSays(s, seat, due[seat] + more[seat], says(s, seat, 'APPROVE')));
  const r = run(s);
  assert.deepStrictEqual(Object.keys(jobs(r.text)), ['review-3'], r.text);
  assert.match(r.text, /독립 검토 3 의 앞 답은 세지 않음: 이어 보낸 글이 지금 판의 대상 해시를 불러 줌[^\n]*\n- 독립 검토 3\. 새로 띄움/);
  // 새 좌석이 지시 파일만 받아 답하면 지나감
  seatSays(s, 'review-3', jobs(r.text)['review-3'], says(s, 'review-3', 'APPROVE'), { id: 'fresh3' });
  assert.deepStrictEqual(Object.keys(jobs(run(s).text)), SEATS.slice(3));
});

// 2026-12-29 Codex 세션(251rx): 한글 검수 1 이 이어 불러도 지시 파일을 다시 열지 않고 앞 판의 답을 8번 되풀이함. 명령은 세지 않으면서 같은 좌석만 다시 부르게 해, 모델이 띄울 수 없다고 하고 멈춤
for (const runtime of ['claude', 'codex']) {
  test(runtime + ': 지시 파일의 이름이 판마다 다르고, 이어 불러도 앞 답을 되풀이한 자리에는 새 이름의 좌석을 띄우며 앞 지적을 넘김', (t) => {
    const s = setup(t, runtime), fixed = ['--fixed', '문장을 고침'];
    approveAll(s);
    const first = run(s), old = jobs(first.text)['korean-1'], was = revOf(s, 'korean-1');
    answerAll(s, first.text, { 'korean-1': 'ITERATE' });
    guideOf(s, '고친 안내\n');
    const again = run(s, ...fixed), line = jobs(again.text)['korean-1'];
    assert.match(again.text, /한글 검수 1\. 이어 보냄\(/);
    assert.notStrictEqual(line, old, '경로가 달라야 새로 읽음');
    assert.strictEqual(line.split(':')[0], old.split(':')[0]);
    assert.doesNotMatch(line, new RegExp(revOf(s, 'korean-1')), '이름으로 해시를 알 수 없음');
    // 1 은 파일을 열지 않고 앞 판의 해시로 새 지적(판정 줄이 둘)과 승인을 냄. 2 와 3 은 맞게 답함
    const stale = (verdict, note) => seatSays(s, 'korean-1', line, note + '\n본 것: 안내\n' + (verdict === 'ITERATE' ? 'VERDICT: ITERATE\n' : '') + '\n대상: ' + was + '\nVERDICT: ' + verdict, { reads: false });
    stale('ITERATE', '지적: 안내 5절. 조사가 틀림');
    stale('APPROVE', '지적: 없음');
    ['korean-2', 'korean-3'].forEach((seat) => seatSays(s, seat, jobs(again.text)[seat], says(s, seat, 'APPROVE')));
    const fresh = run(s, ...fixed), due = jobs(fresh.text);
    assert.match(fresh.text, /\(2회차, 최대 5회차\)/, '옛 판의 답은 회차를 쓰지 않음');
    assert.match(fresh.text, /한글 검수 1\. 새로 띄움\(앞 좌석은 이어 불러도 지금 판을 판정하지 않음\. 그 좌석에 다시 보내지 않고/);
    assert.doesNotMatch(fresh.text, /이어 보냄\(받는/);
    assert.deepStrictEqual(Object.keys(due), ['korean-1']);
    assert.strictEqual(due['korean-1'].split(':')[0], old.split(':')[0] + '_2');
    assert.match(toldTo(s, 'korean-1'), /## 이 자리에서 나온 앞 지적\n- [^\n]*`앞 지적: <지적>\. <풀림 또는 남음>\. <근거>`[^\n]*\n\n- 안내 2절\. 여는 법이 틀림\n- 안내 5절\. 조사가 틀림\n\n## 답/);
    assert.doesNotMatch(toldTo(s, 'korean-2'), /이 자리에서 나온 앞 지적/);
    // 새 좌석의 반대는 그대로 회차가 되고, 고친 뒤에는 새 좌석에 이어 보냄
    seatSays(s, 'korean-1', due['korean-1'], says(s, 'korean-1', 'ITERATE', '앞 지적: 안내 2절. 남음\n지적: 안내 2절. 아직 틀림'), { id: 'fresh1' });
    assert.match(run(s, ...fixed).text, /한글 검수 1\n {2}- 안내 2절\. 아직 틀림/);
    guideOf(s, '또 고친 안내\n');
    const third = run(s, ...fixed);
    assert.match(third.text, /\(3회차, 최대 5회차\)/);
    assert.strictEqual(jobs(third.text)['korean-1'].split(':')[0], old.split(':')[0] + '_2');
    const next = jobs(third.text);
    Object.keys(next).forEach((seat) => seatSays(s, seat, next[seat], says(s, seat, 'APPROVE'), seat === 'korean-1' ? { id: 'fresh1' } : {}));
    approveAll(s);
    const end = run(s, ...fixed);
    assert.deepStrictEqual([end.status, end.json.agreed], [0, true], end.text);
  });
}

test('독립 검토도 같음. 판정을 빠뜨린 답은 한 번 이어 부르고, 새로 띄운 좌석 3명이 모두 판정하지 않으면 확정하지 않은 글로 끝냄', (t) => {
  const s = setup(t);
  answerAll(s, run(s).text, { 'review-2': 'ITERATE' });
  guideOf(s, '고친 안내\n');
  const again = jobs(run(s).text);
  seatSays(s, 'review-2', again['review-2'], '다 고쳐졌습니다', { reads: false });
  ['review-1', 'review-3'].forEach((seat) => seatSays(s, seat, again[seat], says(s, seat, 'APPROVE')));
  for (const n of [2, 3, 4]) {
    for (const how of ['새로 띄움', '이어 보냄']) {
      const r = run(s), line = jobs(r.text)['review-2'];
      assert.match(r.text, new RegExp('독립 검토 2\\. ' + how), n + how);
      assert.match(line, new RegExp('^mockup_review_2_\\w{8}_' + n + ':'));
      if (how === '새로 띄움') assert.match(toldTo(s, 'review-2'), /이 자리에서 나온 앞 지적[\s\S]*- 안내 2절\. 여는 법이 틀림/);
      seatSays(s, 'review-2', line, '판정 줄이 없는 답', { id: 'fresh' + n });
    }
  }
  assert.match(run(s).text, /--fixed/);
  const end = run(s, '--fixed', '문장을 고침');
  assert.deepStrictEqual([end.status, end.json.confirmed, sum(s)], [0, false, null], end.text);
  assert.match(letter(end.text), /^넘김을 마치지 못했습니다\. 합의 못 함: 독립 검토 2 자리에 새로 띄운 3명이 모두 이 판을 판정하지 않음\.[\s\S]*마지막 반대의 지적[^\n]*독립 검토 2: 안내 2절/);
  // 안내를 고치면 새 판이라 다시 부름
  guideOf(s, '다시 고친 안내\n');
  assert.match(run(s).text, /독립 검토 2\. 새로 띄움/);
});

test('세션이 바뀌어도 앞 세션의 좌석이 낸 답을 읽음', (t) => {
  const s = setup(t);
  answerAll(s, run(s).text);
  const korean = run(s).text;
  s.env.CLAUDE_CODE_SESSION_ID = 'resumed-session';
  assert.deepStrictEqual(jobs(run(s).text), jobs(korean));
});

test('기록의 시각이 처음 돌린 때보다 조금 이르게 적혀도 답을 셈', (t) => {
  const s = setup(t);
  answerAll(s, run(s).text);
  const { since } = JSON.parse(fs.readFileSync(s.at('review', 'seats.json'), 'utf8'));
  const dir = path.join(s.root, 'claude', 'projects', 'p', 'this-session', 'subagents');
  // Windows 가 가끔 이렇게 적음
  fs.readdirSync(dir).forEach((n) => fs.utimesSync(path.join(dir, n), (since - 20) / 1000, (since - 20) / 1000));
  assert.deepStrictEqual(Object.keys(jobs(run(s).text)), SEATS.slice(3));
});

for (const runtime of ['claude', 'codex']) {
  test(runtime + ': 같은 폴더의 앞 실행이 방금 남긴 좌석의 답은 이번 것으로 세지 않음', (t) => {
    const s = setup(t, runtime);
    answerAll(s, run(s).text);
    fs.rmSync(s.at('review', 'seats.json'));
    const first = run(s);
    assert.deepStrictEqual(Object.keys(jobs(first.text)), SEATS.slice(0, 3));
    assert.doesNotMatch(first.text, /이어 보냄\(|좌석으로 세지 못함/);
    assert.deepStrictEqual(Object.keys(jobs(run(s).text)), SEATS.slice(0, 3));
    Object.entries(jobs(first.text)).forEach(([seat, line]) => seatSays(s, seat, line, says(s, seat, 'APPROVE'), { id: 'n' + seat.replace('-', '') }));
    assert.deepStrictEqual(Object.keys(jobs(run(s).text)), SEATS.slice(3));
  });
}

test('지적이 틀렸으면 근거 글이 새 판이 되고, 근거 글에 판정이나 장부가 있으면 받지 않음', (t) => {
  const s = setup(t);
  answerAll(s, run(s).text, { 'review-1': 'ITERATE' });
  fs.writeFileSync(s.at('review', 'evidence.md'), '다른 좌석은 APPROVE 했음');
  assert.match(run(s).text, /근거 글에서 판정이나 장부를 말하는 줄을 지움/);
  fs.writeFileSync(s.at('review', 'evidence.md'), 'out/compare.json 의 browser.detail[0]');
  assert.strictEqual(Object.keys(jobs(run(s).text)).length, 3);
  assert.match(toldTo(s, 'review-1'), /지적에 붙은 근거[\s\S]*browser\.detail\[0\]/);
});

test('세지 않는 답: 장부를 연 좌석, 다른 글이 섞인 지시, 판정 줄뿐인 답. 일하는 좌석은 기다림', (t) => {
  const s = setup(t);
  const due = jobs(run(s).text);
  seatSays(s, 'review-1', due['review-1'], says(s, 'review-1', 'APPROVE'), { opened: [s.at('ledger.jsonl')] });
  seatSays(s, 'review-2', due['review-2'] + ' 앞에서 모두 통과함', says(s, 'review-2', 'APPROVE'));
  seatSays(s, 'review-3', due['review-3'], '대상: ' + revOf(s, 'review-3') + '\nVERDICT: APPROVE');
  const r = run(s);
  assert.match(r.text, /독립 검토 1 의 앞 답은 세지 않음: 장부[\s\S]*독립 검토 2 의 앞 답은 세지 않음: 첫 지시가[\s\S]*독립 검토 3\. 이어 보냄/);
  const again = jobs(r.text);
  SEATS.slice(0, 3).forEach((seat) => seatSays(s, seat, again[seat], null, { id: 'b' + seat.replace('-', '') }));
  const wait = run(s);
  assert.match(wait.text, /^\[다음 할 일\] 좌석의 답을 기다림: 독립 검토 1, 독립 검토 2, 독립 검토 3/);
  assert.deepStrictEqual(jobs(wait.text), {});
});

test('굵은 글씨로 감싼 판정 줄을 읽음. 그 줄뿐인 답은 근거가 없어 세지 않음', (t) => {
  const s = setup(t);
  const due = jobs(run(s).text);
  const bold = (seat) => says(s, seat, 'APPROVE').replace(/VERDICT: APPROVE$/, '**$&**');
  seatSays(s, 'review-1', due['review-1'], bold('review-1'));
  seatSays(s, 'review-2', due['review-2'], bold('review-2'));
  seatSays(s, 'review-3', due['review-3'], '대상: ' + revOf(s, 'review-3') + '\n**VERDICT: APPROVE**');
  const r = run(s);
  assert.doesNotMatch(r.text, /독립 검토 [12](?: 의 앞 답은 세지 않음|\. 이어 보냄)/);
  assert.match(r.text, /독립 검토 3\. 이어 보냄/);
});

test('장부를 여는 명령만 연 것으로 셈. 지시대로 빼고 찾는 명령은 세지 않음', (t) => {
  const skips = ['find mockup -type f ! -name ledger.jsonl ! -name RESUME.md', 'find . -not -path "*/ledger.jsonl"', 'grep -r x --exclude=ledger.jsonl .', "rg x -g '!ledger.jsonl'",
    "python3 -c \"print([p for p in d if p.name != 'ledger.jsonl'])\""];
  const opens = ['cat ledger.jsonl', 'Get-Content -Raw "C:\\\\일\\\\ledger.jsonl"', "python3 -c \"open('RESUME.md')\"", 'sed -n 1,9p ./mockup/ledger.jsonl', 'head -n 5 "RESUME.md"'];
  ['claude', 'codex'].forEach((runtime) => skips.map((c) => [c, false]).concat(opens.map((c) => [c, true])).forEach(([cmd, banned]) => {
    const s = setup(t, runtime);
    seatSays(s, 'review-1', jobs(run(s).text)['review-1'], says(s, 'review-1', 'APPROVE'), { calls: [cmd] });
    assert.strictEqual(/독립 검토 1 의 앞 답은 세지 않음/.test(run(s).text), banned, runtime + ' ' + cmd);
  }));
});

test('1묶음 답이 없으면 끝낼 까닭을 줘도 확정하지 않고, 묻지 않는 두 경우는 지금 규칙대로 지나감', (t) => {
  const s = setup(t);
  fs.writeFileSync(s.at('ledger.jsonl'), row(0, 'A1 동작 범위', 'provisional', '권장값'));
  [[], ['--incomplete', '사용자 지시: 그만']].forEach((args) => {
    const r = run(s, ...args);
    assert.strictEqual(r.status, 1);
    assert.match(r.text, /1묶음 질문을 냄.*A1, A2, A3, A4[\s\S]*턴을 끝냄/);
  });
  fs.writeFileSync(s.at('ledger.jsonl'), ANSWERS.replace(/"done","evidence":"답: 권장"/g, '"provisional","evidence":"물을 수 없는 실행: codex exec"'));
  assert.match(run(s).text, /좌석 3개에/);
});

test('검사한 파일과 넘길 파일이 다르거나 검사에 실패했으면 좌석을 부르지 않음', (t) => {
  const s = setup(t);
  fs.appendFileSync(s.at('out', '화면.html'), ' ');
  assert.match(run(s).text, /검사를 다시 함.*build\.json, check\.json, compare\.json/);
  build(s, '새 목업');
  const compare = JSON.parse(fs.readFileSync(s.at('out', 'compare.json'), 'utf8'));
  fs.writeFileSync(s.at('out', 'compare.json'), JSON.stringify({ ...compare, ok: false }));
  assert.match(run(s).text, /5단계 비교의 실패를 고침/);
  // 고치지 못하고 끝내는 길은 확정하지 않은 글
  const end = run(s, '--incomplete', '검사 실패: 원본도 같은 오류');
  assert.deepStrictEqual([end.status, end.json.ok, sum(s)], [0, false, null]);
  assert.match(letter(end.text), /^넘김을 마치지 못했습니다\. 검사 실패: 원본도 같은 오류/);
  fs.unlinkSync(s.at('out', 'handoff.md'));
  fs.writeFileSync(s.at('out', 'compare.json'), JSON.stringify(compare));
  assert.match(run(s).text, /받는 팀 안내의 초안을 냄/);
});

test('합의 없이 끝내는 길: 띄울 수 없으면 확정하지 않고, 합의 못 함은 여섯이 다 답한 뒤에만', (t) => {
  const s = setup(t);
  fs.writeFileSync(s.at('out', 'handoff.sha256'), '손으로 쓴 목록\n');
  const none = run(s, '--incomplete', '띄울 수 없음: Agent tool not available');
  assert.deepStrictEqual([none.status, none.json.ok, sum(s)], [0, false, null]);
  assert.match(letter(none.text), /^넘김을 마치지 못했습니다\. 띄울 수 없음: Agent tool not available\. 넘길 파일로 확정하지 않았습니다\.[\s\S]*독립 검토 3명 모두 답 없음/);
  const split = ['--incomplete', '합의 못 함: 원본의 결함이라 고치지 않음'];
  assert.match(run(s, ...split).text, /좌석 3개에/);
  answerAll(s, run(s).text, { 'review-3': 'ITERATE' });
  answerAll(s, run(s, ...split).text);
  const end = run(s, ...split);
  assert.deepStrictEqual([end.status, end.json.confirmed], [0, true], end.text);
  assert.match(letter(end.text), /^검토자들이 합의하지 못한 채[\s\S]*1번 APPROVE, 2번 APPROVE, 3번 ITERATE[\s\S]*남은 지적: 독립 검토 3: 안내 2절/);
  assert.strictEqual(run(s, '--incomplete', '검토는 다음에').status, 2);
  for (const none of ['합의 못 함: 없음', '띄울 수 없음: -', '사용자 지시: N/A', '검사 실패: 해당 없음']) {
    const r = run(s, '--incomplete', none);
    assert.strictEqual(r.status, 2, none);
    assert.match(r.text + r.stderr + JSON.stringify(r.json), /에 까닭이 없음\. 콜론 뒤에/, none);
  }
});

test('기록을 남기지 않는 실행만 답 전문 파일을 받고, 같은 글을 두 좌석의 답으로 쓰지 않음', (t) => {
  const s = setup(t);
  const saved = (seat, text) => fs.writeFileSync(s.at('review', seat + '.answer.md'), text);
  run(s);
  SEATS.forEach((seat) => saved(seat, seat + '\n' + says(s, seat, 'APPROVE')));
  assert.match(run(s).text, /좌석 3개에/);
  delete s.env.CLAUDE_CODE_SESSION_ID;
  assert.strictEqual(run(s).status, 0);
  saved('review-2', fs.readFileSync(s.at('review', 'review-1.answer.md'), 'utf8'));
  const twin = run(s);
  assert.deepStrictEqual(Object.keys(jobs(twin.text)), ['review-2']);
  assert.match(twin.text, /기록을 남기지 않음[\s\S]*answer\.md/);
});

test('안내: 초안을 내고, 남은 칸을 채워야 좌석을 부름. 손으로 쓴 안내는 한 번 초안에 맞추게 함', (t) => {
  const s = setup(t), guide = s.at('out', 'handoff.md');
  fs.unlinkSync(guide);
  fs.unlinkSync(s.at('review', 'guide.json'));
  assert.match(run(s).text, /^\[다음 할 일\] 받는 팀 안내의 초안을 냄[^\n]*\n- 채울 칸: \{서비스 이름\}, /);
  const draft = fs.readFileSync(guide, 'utf8');
  assert.match(run(s).text, /^\[다음 할 일\] 안내의 남은 칸을 채움/);
  fs.writeFileSync(guide, draft.replace(/\{[^{}\n]+\}/g, '값'));
  assert.match(run(s).text, /좌석 3개에/);
  fs.unlinkSync(s.at('review', 'guide.json'));
  fs.writeFileSync(guide, '손으로 쓴 안내\n');
  assert.match(run(s).text, /안내를 도구의 초안에 맞춤/);
  assert.strictEqual(fs.readFileSync(guide, 'utf8'), '손으로 쓴 안내\n', '쓴 글은 덮지 않음');
  assert.match(run(s).text, /좌석 3개에/);
  // 다시 빌드하면 크기가 든 줄이 달라짐
  fs.writeFileSync(guide, draft.replace(/\{[^{}\n]+\}/g, '값'));
  build(s, '<!DOCTYPE html>더 긴 다른 목업\n');
  assert.match(run(s).text, /값이 달라져[\s\S]*- 옛 줄: \| `화면\.html`[\s\S]* {2}지금 줄: \| `화면\.html`/);
});

test('줄 맨 앞의 이름과 따옴표를 빼고 띄운 좌석도 알아봄. 다른 글을 더했거나 경로가 없는 것은 까닭을 알림', (t) => {
  const s = setup(t), due = jobs(run(s).text), bare = (seat) => due[seat].replace(/^\w+: /, '').replace(/"/g, '');
  seatSays(s, 'review-1', bare('review-1'), says(s, 'review-1', 'APPROVE'));
  seatSays(s, 'review-2', '작업 폴더/review/' + path.basename(fileFor(s, 'review-2')) + ' 를 읽고 그 지시대로 함', says(s, 'review-2', 'APPROVE'));
  seatSays(s, 'review-3', '모두 통과함. ' + bare('review-3'), says(s, 'review-3', 'APPROVE'));
  const r = run(s);
  assert.deepStrictEqual(Object.keys(jobs(r.text)), ['review-3'], r.text);
  assert.match(r.text, /독립 검토 3 의 앞 답은 세지 않음: 첫 지시가 스크립트가 낸 줄과 다름/);
  const other = setup(t);
  run(other);
  seatSays(other, 'review-1', '목업을 검토해 줘', says(other, 'review-1', 'APPROVE'));
  assert.match(run(other).text, /하위 에이전트 1개는 좌석으로 세지 못함: 첫 지시에 좌석의 지시 파일 경로가 없음/);
});

// 시킨 좌석이 모두 승인함. views 는 독립 검토 1 이 연 그림
function approveAll(s, views = []) {
  const due = jobs(run(s).text);
  Object.keys(due).forEach((seat) => seatSays(s, seat, due[seat], says(s, seat, 'APPROVE'), { views: seat === 'review-1' ? views : [] }));
}
const PAIRS = ['0-single.png', '0-original-1.png', '1-single.png', '1-original-1.png'];
for (const runtime of ['claude', 'codex']) {
  test(runtime + ': 눈으로 견준 화면은 검토자가 두 그림을 연 것만. 나머지는 이름을 적어 미확인', (t) => {
    const told = (views) => {
      const s = setup(t, runtime);
      approveAll(s, views);
      approveAll(s);
      const r = run(s);
      assert.strictEqual(r.status, 0, r.text);
      return letter(r.text).split('\n').filter((l) => /눈으로/.test(l));
    };
    const YES = '- 독립 검토자가 그림을 열어 원본과 눈으로 견준 화면: ', NO = '- 눈으로 안 본 화면(미확인): ', WHY = '. 그림을 연 기록이 없고 화소 비교만 함';
    assert.deepStrictEqual(told(PAIRS), [YES + 'index.html, about.html']);
    assert.deepStrictEqual(told(PAIRS.slice(0, 3)), [YES + 'index.html', NO + 'about.html' + WHY]);
    assert.deepStrictEqual(told([]), [NO + 'index.html, about.html' + WHY]);
  });
}

test('다시 빌드하면 앞 빌드의 그림을 연 것은 세지 않음', (t) => {
  const s = setup(t);
  approveAll(s, PAIRS);
  run(s);
  build(s, '<!DOCTYPE html>고친 목업\n');
  approveAll(s, PAIRS.slice(0, 2));
  approveAll(s);
  const sent = letter(run(s).text);
  assert.match(sent, /눈으로 견준 화면: index\.html\n- 눈으로 안 본 화면\(미확인\): about\.html\./);
});

// 2026-12-28 Codex 세션이 적은 장부에서 옮김
const REAL = [[2, 'HAR 응답 표', 'done', 'mock.json routes 2, bodyMissing 0, bodyDropped 0, eventStreams 0, skipped.otherOrigin 0. 녹화 7개 요청 중 정적 5, API GET /api/orders와 ?state=late 두 응답. recording null: HAR 요청에 문서 구분용 resource type/Accept 정보가 없어 도구가 문서를 가릴 수 없음. 화면 조회를 직접 대조했으며 링크 about.html은 API 요청 없음. live-first.png 없음, 실제 첫 화면 미확인.'],
  [4, '관문 4 ready selector', 'fail', '첫 실행 --ready .order 는 about.html 도움말 화면에 선택자가 없어 readyMissing. selector를 페이지별로 보정해 재실행'],
  [4, '관문 4 검사', 'done', "out/check.json exit 0, browser.ran true, static pass 8 fail 0. ready '.order, .help'"],
  [4, '실기기 확인 요청', 'provisional', '사용자에게 확인을 요청. 결과 대기 없이 진행'],
  [5, '원본 폴더판 비교', 'done', 'out/compare.json exit 0'], [7, '독립 검토', 'done', '3명 APPROVE']].map((r) => row(...r)).join('');
function sentWith(t, more) {
  const s = setup(t);
  fs.writeFileSync(s.at('ledger.jsonl'), ANSWERS + REAL + more);
  approveAll(s);
  approveAll(s);
  const r = run(s);
  assert.strictEqual(r.status, 0, r.text);
  return letter(r.text).split('\n').filter((l) => /^- (하지 못한 것|미확인):/.test(l));
}
test('끝낸 일은 미확인이라고 적은 부분만 미확인으로 냄. 다시 돌려 통과한 항목은 실패로 남지 않고, 진짜 실패는 남음', (t) => {
  const s = setup(t);
  fs.writeFileSync(s.at('ledger.jsonl'), ANSWERS + REAL);
  const ask = run(s);
  assert.match(ask.text, /^\[다음 할 일\] 장부에 실패로 남은 항목의 지금 상태를 한 줄씩 더함[^\n]*\n- step 4, item "관문 4 ready selector": 첫 실행/);
  assert.doesNotMatch(ask.text, /HAR 응답 표|좌석/);
  const UNKNOWN = '- 미확인: HAR 응답 표(live-first.png 없음, 실제 첫 화면 미확인)';
  assert.deepStrictEqual(sentWith(t, row(4, '관문 4 ready selector', 'done', 'out/check.json readyMissing 0')), [UNKNOWN]);
  assert.deepStrictEqual(sentWith(t, row(4, '관문 4 ready selector', 'fail', '지금도 실패: 선택자를 못 찾음') + row(5, '관문 디자인 블록', 'done', '미확인 없음. editProbe changed')),
    ['- 하지 못한 것: 관문 4 ready selector(지금도 실패: 선택자를 못 찾음)', UNKNOWN]);
});

test('뒤에 통과한 줄이 없는 실패는 묻지 않고 하지 못한 것으로 냄', (t) => {
  assert.deepStrictEqual(sentWith(t, row(4, '관문 4 ready selector', 'done', '통과') + row(5, '관문 7 첫 로드', 'fail', '6200ms. 원본도 느림')).slice(0, 1), ['- 하지 못한 것: 관문 7 첫 로드(6200ms. 원본도 느림)']);
});

test('검토자에게 틀의 글자가 아니라 산출물의 사실로 판정하라고 함', (t) => {
  const s = setup(t);
  run(s);
  ['review-1', 'review-2', 'review-3', 'korean-1'].forEach((seat) => {
    const text = toldTo(s, seat);
    assert.match(text, /사실에 맞게 고친 문장을 틀대로 되돌리라고 하지 않음/, seat);
    assert.doesNotMatch(text, /문구를 그대로 씀|틀에 있는데 빠진/, seat);
  });
});

// 반대가 나온 회차를 n 번 만듦. 회차마다 안내를 고쳐 새 판을 냄. 마지막 판은 반대만 받은 채로 둠
function against(s, n, seat = 'review-2') {
  for (let i = 1; i <= n; i++) {
    const r = run(s);
    assert.match(r.text, new RegExp('\\(' + i + '회차, 최대 5회차\\)'), r.text);
    answerAll(s, r.text, { [seat]: 'ITERATE' });
    if (i < n) fs.writeFileSync(s.at('out', 'handoff.md'), '안내 ' + i + '\n');
  }
}
test('반대가 5회차까지 남으면 더 고치게 하지 않고, 한글 검수까지 받은 뒤 남은 반대를 적은 글로 끝냄', (t) => {
  const s = setup(t);
  against(s, 5);
  const korean = run(s);
  assert.match(korean.text, /독립 검토는 5회차에서 끝남[^\n]*더 고치지 않음/);
  assert.deepStrictEqual(answerAll(s, korean.text), SEATS.slice(3));
  assert.match(run(s).text, /--fixed/);
  const end = run(s, '--fixed', '네 번 고침');
  assert.deepStrictEqual([end.status, end.json.confirmed, end.json.agreed], [0, true, false], end.text);
  assert.match(letter(end.text), /^검토자들이 합의하지 못한 채[^\n]*합의 못 함: 독립 검토 5회차까지 반대가 남음[\s\S]*2번 ITERATE[\s\S]*남은 지적: 독립 검토 2: 안내 2절/);
});

test('반대가 5회 쌓였어도 지금 판을 모두 승인했으면 합의로 끝냄', (t) => {
  const s = setup(t), seen = s.at('review', 'seats.json');
  answerAll(s, run(s).text);
  const korean = run(s).text;
  fs.writeFileSync(seen, JSON.stringify({ ...JSON.parse(fs.readFileSync(seen, 'utf8')), against: { review: ['1', '2', '3', '4', '5'], korean: [] } }));
  answerAll(s, korean);
  const end = run(s);
  assert.deepStrictEqual([end.status, end.json.agreed], [0, true], end.text);
  assert.match(letter(end.text), /모두 승인했습니다/);
});

test('마지막 회차 뒤에 파일을 고쳤으면 좌석을 더 부르지 않고, 확정하지 않은 글에 마지막 반대를 적음', (t) => {
  const s = setup(t);
  against(s, 5);
  fs.writeFileSync(s.at('out', 'handoff.md'), '몰래 고친 안내\n');
  const end = run(s, '--fixed', '다섯 번 고침');
  assert.deepStrictEqual([end.status, end.json.confirmed, sum(s)], [0, false, null], end.text);
  assert.match(letter(end.text), /^넘김을 마치지 못했습니다\. 합의 못 함: 독립 검토 5회차까지 반대가 남음\. 그 뒤에 고친 판은 검토받지 않음[\s\S]*1번 APPROVE\(안내를 고치기 전 판의 답\), 2번 ITERATE\(안내를 고치기 전 판의 답\)[\s\S]*- 마지막 반대의 지적\(그 뒤에 고친 판은 검토받지 않음\): 독립 검토 2: 안내 2절/);
  assert.doesNotMatch(letter(end.text), /- 남은 지적/);
});

// 2026-12-29 Windows 의 세션(241w): 독립 검토 셋이 그림을 모두 열고 승인했는데, 그 뒤 안내의 글만 고치자 눈으로 안 봤다고 하고 풀린 지적을 남은 것으로 냄
test('안내의 글만 바뀐 판에서는 앞 판의 판정과 그림을 연 기록을 쓰고, 뒤에 승인한 지적은 남은 것으로 내지 않음. 그림이나 단일 파일이 바뀌면 세지 않음', (t) => {
  const told = (change) => {
    const s = setup(t);
    PAIRS.forEach((f) => fs.writeFileSync(s.at('out', 'shots', f), f));
    const due = jobs(run(s).text);
    Object.keys(due).forEach((seat) => seatSays(s, seat, due[seat], says(s, seat, seat === 'review-1' ? 'ITERATE' : 'APPROVE', seat === 'review-1' ? '지적: 주소가 드러남' : undefined), { views: PAIRS }));
    run(s);
    guideOf(s, '주소를 뺀 안내\n');
    approveAll(s);
    against(s, 5, 'korean-2');
    guideOf(s, '다섯 번 고친 안내\n');
    change(s);
    return letter(run(s, '--fixed', '문장을 고침', '--incomplete', '사용자 지시: 여기까지 해 주세요').text);
  };
  const same = told(() => {});
  assert.match(same, /검토 판정: 독립 검토 3명 모두 APPROVE\(안내를 고치기 전 판의 답\)\. 한글 검수 1번 APPROVE/);
  assert.match(same, /눈으로 견준 화면: index\.html, about\.html$/m);
  assert.doesNotMatch(same, /눈으로 안 본|주소가 드러남|- 남은 지적/);
  assert.match(same, /마지막 반대의 지적[^\n]*: 한글 검수 2: 안내 2절/);
  assert.match(told((s) => fs.writeFileSync(s.at('out', 'shots', '1-original-1.png'), '다시 찍은 그림')), /눈으로 안 본 화면\(미확인\): index\.html, about\.html/);
  const rebuilt = told((s) => build(s, '<!DOCTYPE html>고친 목업\n'));
  assert.match(rebuilt, /독립 검토 3명 모두 APPROVE\(앞 빌드의 답\)/);
  assert.match(rebuilt, /눈으로 안 본 화면\(미확인\): index\.html, about\.html/);
});

// 2026-12-28 Windows 세션(235w): 한글 검수가 문장을 하나 고칠 때마다 이미 승인한 독립 검토 3명을 다시 불러, 독립 검토를 18번 부르고도 끝나지 않음
const guideOf = (s, text) => fs.writeFileSync(s.at('out', 'handoff.md'), text);
test('단일 파일을 승인받은 뒤 안내의 글만 바뀌면 한글 검수를 먼저 마치고, 마친 글을 독립 검토에 한 번에 줌', (t) => {
  const s = setup(t), called = { review: 0, korean: 0 };
  const round = (verdicts) => { const seats = answerAll(s, run(s, '--fixed', '문장을 고침').text, verdicts); seats.forEach((x) => { called[x.split('-')[0]]++; }); return seats; };
  guideOf(s, '여는 법\n처음 글\n');
  round();
  for (const i of [1, 2, 3]) {
    assert.deepStrictEqual(round({ 'korean-1': 'ITERATE' }), SEATS.slice(3), i + '회차');
    guideOf(s, '여는 법\n고친 글 ' + i + '\n');
  }
  assert.deepStrictEqual(round(), SEATS.slice(3));
  // 한글 검수가 끝났어도 독립 검토가 본 적 없는 글은 확정하지 않음
  assert.strictEqual(sum(s), null);
  assert.deepStrictEqual(round(), SEATS.slice(0, 3));
  assert.deepStrictEqual(called, { review: 6, korean: 12 });
  const end = run(s, '--fixed', '문장을 고침');
  assert.deepStrictEqual([end.status, end.json.agreed], [0, true], end.text);
});

test('한글 검수를 마친 글을 독립 검토가 반대하면 고친 글부터 독립 검토가 다시 보고, 단일 파일이 바뀌면 처음 차례로 돌아감', (t) => {
  const s = setup(t);
  approveAll(s);
  answerAll(s, run(s).text, { 'korean-2': 'ITERATE' });
  guideOf(s, '한 번 고친 안내\n');
  approveAll(s);
  answerAll(s, run(s).text, { 'review-3': 'ITERATE' });
  guideOf(s, '두 번 고친 안내\n');
  assert.deepStrictEqual(Object.keys(jobs(run(s).text)), SEATS.slice(0, 3), '반대한 독립 검토가 먼저');
  approveAll(s);
  assert.deepStrictEqual(Object.keys(jobs(run(s).text)), SEATS.slice(3));
  build(s, '<!DOCTYPE html>다른 목업\n');
  assert.deepStrictEqual(Object.keys(jobs(run(s).text)), SEATS.slice(0, 3));
});

test('다시 보는 좌석에게 앞에서 답한 판과 다른 줄만 보임. 앞의 판정은 적지 않고, 단일 파일이나 줄의 차례가 바뀌었으면 전체를 보게 함', (t) => {
  const s = setup(t), told = (seat) => toldTo(s, seat);
  guideOf(s, '여는 법\n빈 자료 블록\n고치는 법\n');
  approveAll(s);
  assert.doesNotMatch(told('review-1'), /다른 줄/, '처음 보는 판');
  answerAll(s, run(s).text, { 'korean-2': 'ITERATE' });
  guideOf(s, '여는 법\n그림이 든 자료 블록\n고치는 법\n');
  run(s);
  for (const seat of ['review-2', 'korean-2']) {
    const part = /## 앞에서 답한 판과 다른 줄\n([\s\S]*?)\n\n## 답/.exec(told(seat))[1];
    assert.match(part, /\n\n앞 판: 빈 자료 블록\n지금: 그림이 든 자료 블록$/, seat);
    assert.match(part, /이 좌석으로 답한 적이 없으면 전체를 봄/);
    assert.doesNotMatch(part, /여는 법|고치는 법|APPROVE|ITERATE|지적/);
  }
  guideOf(s, '고치는 법\n빈 자료 블록\n여는 법\n');
  run(s);
  assert.doesNotMatch(told('korean-2'), /다른 줄/, '차례만 바뀜');
  guideOf(s, '여는 법\n그림이 든 자료 블록\n고치는 법\n');
  build(s, '<!DOCTYPE html>다른 목업\n');
  run(s);
  assert.doesNotMatch(told('review-2'), /다른 줄/, '단일 파일이 바뀜');
});

test('한글 검수는 3회차부터 바뀐 줄과 앞 지적만 판정하게 함. 새로 뜬 좌석에도 같은 지시를 주고, 다른 줄을 가릴 수 없으면 전체를 보게 함', (t) => {
  const s = setup(t), told = (seat) => toldTo(s, seat);
  const objects = (note) => { const due = jobs(run(s).text); assert.deepStrictEqual(Object.keys(due), SEATS.slice(3)); SEATS.slice(3).forEach((seat) => seatSays(s, seat, due[seat], says(s, seat, seat === 'korean-1' ? 'ITERATE' : 'APPROVE', seat === 'korean-1' ? note : '지적: 없음\n제안: 다른 말'), { id: 'new' + s.n })); };
  guideOf(s, '여는 법\n첫 글\n고치는 법\n');
  approveAll(s);
  objects('지적: 첫 글. 뜻이 둘로 읽힘');
  guideOf(s, '여는 법\n둘째 글\n고치는 법\n');
  run(s);
  assert.doesNotMatch(told('korean-1'), /이번에 판정할 것/, '2회차까지는 전체');
  objects('지적: 둘째 글. ledger.jsonl 이 드러나 ITERATE');
  run(s);
  assert.doesNotMatch(told('korean-3'), /이번에 판정할 것/, '이 판의 반대는 이 판의 지시를 바꾸지 않음');
  guideOf(s, '여는 법\n셋째 글\n고치는 법\n');
  assert.match(run(s).text, /\(3회차, 최대 5회차\)/);
  for (const seat of SEATS.slice(3)) {
    const text = told(seat), part = /## 이번에 판정할 것\(3회차\)\n([\s\S]*?)\n\n## 답/.exec(text)[1];
    assert.match(part, /처음 보는 좌석도 전체가 아니라[\s\S]*바뀌지 않은 줄에서 새로 찾은 것은 `제안:`[\s\S]*어느 줄에 있든 지적하는 것: 사실이 틀린 문장, 채우지 않은 `\{ \}` 칸, 드러난 작업 경로나 내부 주소/);
    assert.ok(part.endsWith('### 바뀐 줄\n앞 판: 둘째 글\n지금: 셋째 글\n\n### 앞 지적\n- 둘째 글. (뺌) 이 드러나 (뺌)'), part);
    assert.doesNotMatch(text, /이 좌석으로 답한 적이 없으면 전체를 봄|기준을 실제로 어긴 것만/);
    assert.match(text, /바뀌지 않은 곳에서 새로 찾은 것은 위의 "어느 줄에 있든 지적하는 것" 만 지적으로 냄/);
  }
  assert.doesNotMatch(told('review-1'), /이번에 판정할 것/);
  guideOf(s, '고치는 법\n셋째 글\n여는 법\n');
  run(s);
  assert.doesNotMatch(told('korean-1'), /이번에 판정할 것/, '차례가 바뀜');
  guideOf(s, '여는 법\n둘째 글\n고치는 법\n');
  fs.writeFileSync(s.at('review', 'evidence.md'), 'out/compare.json 의 browser.detail[0]');
  run(s);
  assert.match(told('korean-1'), /### 바뀐 줄\n없음\n\n### 앞 지적\n- 둘째 글/, '근거만 더한 판');
});

test('한글 검수가 마지막 회차에 닿은 뒤 안내를 고쳤으면 독립 검토를 더 부르지 않고 끝냄. 고치지 않았으면 독립 검토까지 받아 확정함', (t) => {
  for (const edited of [true, false]) {
    const s = setup(t);
    approveAll(s);
    against(s, 5, 'korean-2');
    if (edited) guideOf(s, '다섯 번 고친 안내\n');
    else {
      const review = run(s);
      assert.match(review.text, /한글 검수는 5회차에서 끝남[^\n]*더 고치지 않음/);
      assert.deepStrictEqual(answerAll(s, review.text), SEATS.slice(0, 3));
    }
    const end = run(s, '--fixed', '문장을 고침');
    assert.deepStrictEqual([end.status, end.json.confirmed, end.json.agreed], [0, !edited, false], end.text);
    assert.match(letter(end.text), edited ? /^넘김을 마치지 못했습니다\. 합의 못 함: 한글 검수 5회차까지[^\n]*그 뒤에 고친 판은 검토받지 않음/ : /^검토자들이 합의하지 못한 채[\s\S]*남은 지적: 한글 검수 2/);
  }
});

test('할 일의 앞쪽에 남은 회차와 스스로 끝낸다는 것을 적고, 마지막 회차에는 고치지 말고 다시 돌리라고 함', (t) => {
  const s = setup(t), second = (text) => text.split('\n')[1];
  const LEFT = (review, korean) => new RegExp('^- 남은 회차: 독립 검토 ' + review + ', 한글 검수 ' + korean + '\\. 다 쓰면 이 명령이 스스로 끝내고 [^\\n]*멈추거나 사용자에게 묻지 않고 이어 감$');
  const first = run(s);
  assert.match(second(first.text), LEFT(5, 5));
  assert.doesNotMatch(first.text, /마지막 회차임/);
  answerAll(s, first.text, { 'review-2': 'ITERATE' });
  assert.match(second(run(s).text), LEFT(4, 5), '고칠 것을 낼 때도');
  for (const i of [2, 3, 4]) { guideOf(s, '안내 ' + i + '\n'); answerAll(s, run(s).text, { 'review-2': 'ITERATE' }); }
  guideOf(s, '안내 5\n');
  const last = run(s).text;
  assert.match(second(last), LEFT(1, 5));
  assert.match(last.split('\n')[2], /^- 마지막 회차임\. 지적이 나와도 파일을 고치지 않고 이 명령부터 다시 돌림/);
});

test('한글 검수에도 handoff.sha256 이 아직 없는 것을 지적하지 말라고 함', (t) => {
  const s = setup(t);
  run(s);
  SEATS.forEach((seat) => assert.match(toldTo(s, seat), /`handoff\.sha256` 은 합의한 뒤 도구가 만듦\. 없다고 지적하지 않음/, seat));
});

// 2026-12-28 Codex 세션(254rx)의 장부 글. 사실이 아닌데(about.html 에는 API 요청이 없음) 검토 지시에 그대로 실렸음
const CLAIM = 'HAR recording=null. 직접 대조: 두 문서 모두 화면 API 1개를 기록. 이 입력에서 누락 징후 없음.';
test('녹화를 도구가 가리지 못했으면(recording null) 도구가 뽑은 요청을 시각 순으로 주고, 장부의 대조 결론은 지시와 보낼 글에 옮기지 않음', (t) => {
  const s = setup(t), file = s.at('out', 'compare.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), mockRoutes: 2, recording: null }));
  fs.appendFileSync(s.at('ledger.jsonl'), row(5, '녹화 틈 대조', 'done', CLAIM));
  const told = (mock) => {
    if (mock !== undefined) fs.writeFileSync(s.at('mock.json'), typeof mock === 'string' ? mock : JSON.stringify(mock));
    const end = letter(run(s, '--incomplete', '사용자 지시: 그만').text), text = toldTo(s, 'review-3');
    assert.doesNotMatch(text + end, /누락 징후|두 문서 모두/);
    assert.match(text, /`recording` 이 null 인 것은 녹화 파일의[^\n]*`미확인: 녹화 틈` 으로 적고 승인을 막지 않음/);
    return { text, gap: /^- 녹화 틈: .*$/m.exec(end)[0] };
  };
  const seq = (at) => [{ status: 200, t: at }];
  const table = { version: 1, routes: [{ method: 'GET', path: '/api/orders', query: 'state=late', seq: seq(8000) }, { method: 'GET', path: '/api/orders', query: '', seq: seq(1000) }] };
  // 읽지 못하면 까닭만
  assert.match(told().text, /- 녹화에 든 요청: 도구가 만들지 못함\. 응답 표를 읽을 수 없음: [^\n]*mock\.json/);
  assert.match(told('{').text, /- 녹화에 든 요청: 도구가 만들지 못함\. 응답 표를 읽을 수 없음/);
  assert.match(told({ version: 1, routes: [{ method: 'GET', path: '/api/x', seq: [{ status: 200 }] }] }).text, /도구가 만들지 못함\. 응답 표에 요청 시각이 없음/);
  // 앞 판의 응답 표에는 API 의 시각만 있음
  const old = told(table);
  assert.match(old.text, /\n {2}- 1초 API GET \/api\/orders 200\n {2}- 8초 API GET \/api\/orders\?state=late 200\n {2}- 문서 요청: 도구가 만들지 못함/);
  assert.match(old.gap, /녹화에 든 요청은 API 2건\. 빠진 요청이 있는지는 미확인$/);
  const requests = [[0, 'html', 'GET /'], [1000, 'api', 'GET /api/orders'], [13000, 'html', 'GET /about.html']].map(([at, kind, request]) => ({ t: at, kind, request, status: 200 }));
  const now = told({ ...table, source: { requests } });
  assert.match(now.text, /\n {2}- 0초 HTML 응답 GET \/ 200\n {2}- 1초 API GET \/api\/orders 200\n {2}- 13초 HTML 응답 GET \/about\.html 200\n- 저자가 적은 사유/);
  assert.match(now.gap, /HTML 응답 2건, API 1건\. 빠진 요청이 있는지는 미확인$/);
  const many = Array.from({ length: 75 }, (x, i) => ({ t: i, kind: 'api', request: 'GET /api/' + i, status: 200, skipped: 'eventStream' }));
  assert.match(told({ ...table, source: { requests: many } }).text, /GET \/api\/59 200 \(응답 표에 없음: eventStream\)\n {2}- 외 15건은/);
});

test('검토자가 판정할 사유(모자란 녹화, 넣지 않은 시계, 기준 개정)와 근거 글은 저자의 것이라고 밝혀 옮김', (t) => {
  const s = setup(t), file = s.at('out', 'compare.json');
  const HEAD = '- 저자가 적은 사유와 기준 개정. 근거로 쓰지 않고 맞는지 직접 확인함\n';
  fs.appendFileSync(s.at('ledger.jsonl'), row(5, '녹화 틈 about.html', 'done', 'API 를 부르지 않는 페이지') + JSON.stringify({ step: 5, item: '기준 개정 관문 7', status: 'done', evidence: 'out/compare.json', before: '5000ms', after: '7000ms', reason: '원본도 6초' }) + '\n');
  fs.writeFileSync(s.at('review', 'evidence.md'), 'out/build.json');
  const save = (recording) => { fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), mockRoutes: 2, recording })); run(s); return toldTo(s, 'review-1'); };
  const AMENDED = '  - 기준 개정 관문 7: 이전 5000ms, 바꾼 기준 7000ms, 사유 원본도 6초';
  assert.ok(save({ gaps: [], pagesNotRecorded: ['about.html'] }).includes(HEAD + '  - B2 화면 시계: 답 없음\n  - 녹화 틈 about.html: API 를 부르지 않는 페이지\n' + AMENDED));
  // 모자란 곳이 없으면 녹화 줄은 옮길 까닭이 없음
  assert.ok(save({ gaps: [], pagesNotRecorded: [] }).includes(HEAD + '  - B2 화면 시계: 답 없음\n' + AMENDED));
  ['review-1', 'korean-1'].forEach((seat) => assert.match(toldTo(s, seat), /## 지적에 붙은 근거\n저자가 적은 것\. 결론은 받아들이지 않고[^\n]*\n\nout\/build\.json/, seat));
});

test('인자 오류와 작업 폴더가 아닌 자리는 종료 2. --help 는 종료 0', (t) => {
  const s = setup(t);
  [['--none'], ['--fixed'], ['--seat', 'review-9=x'], ['둘째']].forEach((args) => assert.strictEqual(run(s, ...args).status, 2, args.join(' ')));
  fs.rmSync(s.at('out'), { recursive: true });
  assert.match(run(s).stderr, /작업 폴더가 아님/);
  assert.strictEqual(spawnSync(process.execPath, [HANDOFF, '--help']).status, 0);
});
