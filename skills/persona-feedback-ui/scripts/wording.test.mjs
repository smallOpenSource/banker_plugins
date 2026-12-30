// The link to the consensus loop (I11): texts go out into text.md, the copies of the consensus tools edit it, and the
// agreed texts come back while the opinions stay as they are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPath, nextPhase, readJson, readRun, sha256, updateRun, writeFileAtomic, writeJson } from './lib/run-state.mjs';
import { noteSlides, slidesLeft, slidesSeen } from './lib/look.mjs';
import { linkPreviews } from './lib/preview.mjs';
import { agreedTexts, cappedLines, insideWords, lateTexts, openWording, unagreedScreenTexts } from './lib/wording.mjs';
import { removeFile, removeTree } from './remove-tree.mjs';
import { answer, change, item, lookAtSlides, pf, proposalRun } from './checkpoint-fixtures.mjs';

const CONSENSUS = fileURLToPath(new URL('consensus.mjs', import.meta.url));
const seat = (name) => ({ seat: name, model: 'sonnet', effort: 'low' });
const SEATS = { scope: 'full', proposers: ['p1', 'p2', 'p3'].map(seat), voters: ['v1', 'v2', 'v3'].map(seat) };
const textOf = (dir, pass = 'wording') => readFileSync(join(dir, pass, 'text.md'), 'utf8');

/** A run before the first pass: no text is agreed. */
const start = (t, edit) => proposalRun(t, (f) => { delete f['wording/agreed.json']; edit?.(f); });
/** One round with the real tools: every seat proposes the same edits, and the voters answer as given. */
function round(dir, n, edits, { pass = 'wording', vote = 'accept', apply = true } = {}) {
  const at = join(dir, pass, `round-0${n}`), reply = (list) => `${JSON.stringify(list)}\nMODEL: claude-sonnet-4-5`;
  if (!existsSync(join(dir, pass, 'seats.json'))) writeJson(join(dir, pass, 'seats.json'), SEATS);
  const run = (...args) => { const r = spawnSync(process.execPath, [CONSENSUS, ...args, '--root', join(dir, pass)], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  for (const p of ['p1', 'p2', 'p3']) writeFileAtomic(join(at, `${p}.md`), reply(edits.map(([from, to]) => ({ file: 'text.md', from, to, kind: '어색함', reason: '자연스럽게' }))));
  const merged = run('merge', at);
  for (const v of ['v1', 'v2', 'v3']) writeFileAtomic(join(at, `${v}.md`), reply(readJson(join(at, 'candidates.json')).candidates.map((c) => ({ id: c.id, vote, preferredTo: c.to[0] }))));
  return merged + run('tally', at, ...(apply ? ['--apply'] : []));
}
const slide = (more = {}) => ({ state: 'a', opinion: '', items: [], who: '', when: '', now: '단추에 저장이라고만 적음', head: '단추에 저장할 것을 적음', body: '나머지는 그대로 둠', cur: [], aft: [], aftBy: '', curSteps: [], aftSteps: [], ...more });
const said = (more = {}) => slide({ opinion: 'O01', who: '사무원', when: '급하게 봄', now: '', ...more });
test('three voters with the very same reasons go back once, then the round is taken as it is', async (t) => {
  const dir = start(t, (f) => { f['items.json'].items[0].problem = ['무엇을 저장하는지에 대하여 알 수 없음']; }), at = (n) => join(dir, 'wording/round-01', n);
  await fine(dir, 'extract');
  round(dir, 1, [['저장하는지에 대하여', '저장하는지']], { apply: false }); // gives the candidates
  removeFile(at('round.json'));
  const [c] = readJson(at('candidates.json')).candidates, votes = (...whys) => whys.forEach((reason, i) => writeFileAtomic(at(`v${i + 1}.md`), `${JSON.stringify([{ id: c.id, vote: 'accept', preferredTo: c.to[0], reason }])}\nMODEL: claude-sonnet-4-5`));
  votes('짧아짐', '짧아짐', '짧아지고 뜻이 같음');
  assert.equal((await pf(dir, 'wording', 'tally', '--dry-run')).code, 0);
  votes('짧아짐', '짧아짐', '짧아짐');
  const back = await pf(dir, 'wording', 'tally', '--dry-run');
  assert.equal(back.code, 1, back.out);
  assert.match(back.err, /투표 좌석 3개의 까닭이 글자까지 같음: [^\n]*v1\.md, [^\n]*v3\.md\. 집계하지 않음\n할 일: [^\n]*글자 그대로 옮겨[^\n]*같은 명령을 다시 실행/);
  assert.match(await fine(dir, 'tally', '--dry-run'), /dry run/);
  assert.match(await fine(dir, 'tally'), /round 1: 1 new consensus/);
});
/** The slides of S01, looked at, which step 14 asks for. Their texts count as agreed unless `agreed` is false. */
function withSlides(dir, slides = [slide()], agreed = true) {
  writeJson(join(dir, 'briefing/S01.json'), { schemaVersion: 1, slides });
  lookAtSlides(dir, { shot: false });
  if (agreed) change(dir, 'wording/agreed.json', (a) => { a.sha256.push(...slides.flatMap((s) => [s.who, s.when, s.now, s.head, s.body]).filter(Boolean).map((text) => sha256(text))); });
}
const fine = async (dir, ...argv) => { const r = await pf(dir, 'wording', ...argv); assert.equal(r.code, 0, r.err); return r.out; };

test('agreed texts come back to every place, and the opinions and the words of the mock stay', async (t) => {
  const dir = start(t, (f) => { f['items.json'].items[0].problem = ['"저장" 단추가 무엇을 저장하는지에 대하여 알 수 없음']; }), opinions = hashPath(join(dir, 'opinions.json'));
  assert.deepEqual(unagreedScreenTexts(dir), ['S01-3 화면 문구', 'C01 화면 문구']);
  await fine(dir, 'extract');
  assert.match(textOf(dir), /^`1 S01-1 제목`\n개선 1\n/);
  assert.match(textOf(dir), /`\d+ S01-3 화면 문구`\n메모 저장\n/, 'a new screen text stands without quotes');
  assert.doesNotMatch(textOf(dir), /목록 보기|모르겠음/, 'neither the mock nor the opinions');
  assert.equal(readRun(dir).phases.wording.status, 'running');
  const log = round(dir, 1, [['저장하는지에 대하여 알 수 없음', '저장하는지 알 수 없음'], ['메모 저장', '메모 남기기'], ['"저장" 단추가', '"보관" 단추가']]);
  assert.match(log, /DROP p1 text\.md: .*changes protected text/);
  assert.match(log, /round 1: 2 new consensus/);
  round(dir, 2, []);
  assert.match(await fine(dir, 'apply'), /바뀐 문안 2개/);
  const items = readJson(join(dir, 'items.json')).items;
  assert.deepEqual(items[0].problem, ['"저장" 단추가 무엇을 저장하는지 알 수 없음']);
  assert.deepEqual([items[2].wording[0].before, items[2].wording[0].after], ['저장', '메모 남기기']);
  assert.equal(readJson(join(dir, 'copy.json')).entries[0].text, '메모 남기기');
  assert.equal(readJson(join(dir, 'decisions-2.json')).decisions[2].options[0].text, '메모 남기기', 'equal texts stay equal');
  assert.equal(hashPath(join(dir, 'opinions.json')), opinions);
  assert.equal(readRun(dir).phases.wording.status, 'done');
  assert.deepEqual(unagreedScreenTexts(dir), []);
  assert.equal((await pf(dir, 'wording', 'apply')).code, 2, 'nothing is open any more');
  assert.match(await fine(dir, 'extract'), /새로 합의할 문안이 없음/);
});
test('extract ends with how to pick the small models of the seats, also when a pass goes on, and not when nothing is left', async (t) => {
  const dir = start(t), line = /\n좌석은 작은 모델로 띄움: Claude Code 는 sonnet 과 haiku, Codex 는 [^\n]*luna[^\n]*맨 앞의 큰 모델이 아님[^\n]*이름 대신 session 을 적음[^\n]*답에 적은 모델 이름은 실제와 다를 수 있음\. 그 이름으로 seats\.json 을 고치거나 다시 띄우지 않음[^\n]*references\/wording-loop\.md 의 "좌석"\n$/;
  assert.match(await fine(dir, 'extract'), line);
  assert.match(await fine(dir, 'extract'), new RegExp(`^진행 중인 문안 합의를 이어감: wording${line.source}`));
  round(dir, 1, []);
  updateRun(dir, (r) => { for (const p of ['prepare', 'scout', 'current', 'candidates', 'panel', 'opinions', 'verdicts', 'items']) r.phases[p].status = 'skipped'; }); // so the next phase looks at the wording
  const goOn = '다음 단계: 9 previews. 그 단계의 명령: preview build\n기다릴 때: 하위 에이전트가 끝나면 알림이 옴(Codex 는 wait_agent). 깨우기(ScheduleWakeup)나 되풀이 예약(CronCreate)을 걸지 않음. 물음이나 보고 뒤에 울려 그 답이 덮음\n묻지 않고 같은 턴에서 이어 감. 다음에 묻는 자리는 확인 2. 그 전에는 비용, 시간, 범위, 진행 여부를 묻거나 진행 정리만 보내고 턴을 끝내지 않음\n';
  assert.ok((await fine(dir, 'apply')).endsWith(`\n${goOn}`));
  assert.equal(await fine(dir, 'extract'), `새로 합의할 문안이 없음\n${goOn}`);
});
test('the seats.json examples of the reference are read by the consensus tool, and a Codex seat that names the parent model counts', async (t) => {
  const doc = readFileSync(new URL('../references/wording-loop.md', import.meta.url), 'utf8');
  const examples = [...doc.matchAll(/^`W\/seats\.json`\((.+)\):\n\n```json\n([^]*?)\n```/gm)];
  assert.deepEqual(examples.map((m) => m[1]), ['Claude Code', 'Codex']);
  for (const [, runtime, json] of examples) {
    const dir = start(t);
    await fine(dir, 'extract');
    writeJson(join(dir, 'wording', 'seats.json'), JSON.parse(json.replaceAll('<luna id>', 'gpt-6-luna').replaceAll('haiku', 'sonnet'))); // round() answers as sonnet
    assert.match(round(dir, 1, [['메모 저장', '메모 남기기']]), /round 1: 1 new consensus/, runtime);
  }
});
// The answer of seat p1 of a real run on Codex, started without a model in a session of gpt-6-luna. The name in its last
// line is made up. The session took it for the model and started p2 and p3 again with that large model.
const P1 = `[{"file":"text.md","from":"유의사항 문장이 이전의 작고 흐린 표시보다 크게, 더 진한 색으로 보여 읽기 쉬워졌습니다.","to":"유의사항 문장이 이전보다 크게 표시되고 색도 진해져 읽기 쉬워졌습니다.","kind":"보고서 문장","reason":"크기와 색의 변화를 자연스럽고 간결하게 표현했습니다."}]\nMODEL: gpt-6.3-astra\n`;
/** The record of a Codex session that ran on these models, one after the other. */
function codexSession(t, models) {
  const home = mkdtempSync(join(tmpdir(), 'pf-codex-')), id = '01a2beaa-33fc-7bc0-a717-372ca20ed700', was = ['CODEX_HOME', 'CODEX_THREAD_ID'].map((k) => [k, process.env[k]]);
  const line = (payload) => JSON.stringify({ timestamp: '2026-12-28T21:59:15.201Z', ...payload });
  writeFileAtomic(join(home, 'sessions/2026/12/29', `rollout-2026-12-29T06-59-15-${id}.jsonl`), `${[line({ type: 'session_meta', payload: { id } }), ...models.map((model) => line({ type: 'turn_context', payload: { model, effort: 'low' } }))].join('\n')}\n`);
  Object.assign(process.env, { CODEX_HOME: home, CODEX_THREAD_ID: id });
  t.after(() => { for (const [k, v] of was) if (v === undefined) delete process.env[k]; else process.env[k] = v; rmSync(home, { recursive: true, force: true }); });
}
test('on Codex the name that a seat gives is not shown, and only a model that the session ran on, a small one or one of the user may stand in seats.json', async (t) => {
  codexSession(t, ['gpt-6-terra', 'gpt-6-luna']);
  const from = JSON.parse(P1.split('\n')[0])[0].from, dir = start(t, (f) => { f['copy.json'].entries[0].text = from; }), at = (...p) => join(dir, 'wording', ...p);
  await fine(dir, 'extract');
  const models = (name, more = {}) => writeJson(at('seats.json'), { modelCheck: 'none', ...more, proposers: ['p1', 'p2', 'p3'].map((s) => ({ ...seat(s), model: s === 'p1' ? 'session' : name })), voters: SEATS.voters.map((s) => ({ ...s, model: 'session' })) });
  models('session');
  for (const p of ['p1', 'p2', 'p3']) writeFileAtomic(at('round-01', `${p}.md`), P1);
  assert.equal(await fine(dir, 'merge'), ['p1', 'p2', 'p3'].map((p) => `proposer ${p} (gpt-6-luna, low): 1 items\n`).join('') + 'round 1: 1 candidates, 0 dropped\n');
  assert.deepEqual([...new Set(Object.values(readJson(at('seats.json'))).flat().map((s) => s.model).filter(Boolean))], ['gpt-6-luna']);
  for (const name of ['gpt-6.3-astra', 'gpt-6']) {
    models(name);
    const r = await pf(dir, 'wording', 'merge');
    assert.equal(r.code, 2);
    assert.ok(r.err.startsWith(`오류: 좌석의 모델이 아닌 이름: ${name}. 좌석이 답에 적은 이름은 근거가 아님. ${at('seats.json')} 의 model 을 `), r.err);
    assert.match(r.err, /model 을 주지 않고 띄웠으면 session 으로 고치고 같은 명령을 다시 실행/);
  }
  models('gpt-6.3-astra', { userModels: ['gpt-6.3-astra'] });
  assert.match(await fine(dir, 'merge'), /^proposer p1 \(gpt-6-luna, low\): 1 items\nproposer p2 \(gpt-6\.3-astra, low\)/);
  for (const name of ['gpt-6-terra', 'gpt-6.1-luna', 'session']) { models(name); await fine(dir, 'merge'); }
  for (const v of ['v1', 'v2', 'v3']) writeFileAtomic(at('round-01', `${v}.md`), `[{"id":1,"vote":"accept","reason":"${v} 가 보기에 자연스러움"}]\n`);
  assert.match(await fine(dir, 'tally', '--dry-run'), /1 new consensus .*dry run/);
  assert.doesNotMatch(await fine(dir, 'tally'), /다음 단계|astra/);
  const again = await pf(dir, 'wording', 'merge');
  assert.deepEqual([again.code, /집계를 끝낸 회차/.test(again.err)], [2, true]);
});
test('without a record of the session no name is refused, and the model of the session is unknown', async (t) => {
  const dir = start(t), seats = join(dir, 'wording/seats.json');
  await fine(dir, 'extract');
  assert.match((await pf(dir, 'wording', 'merge')).err, /회차 폴더가 없음/);
  writeJson(seats, { modelCheck: 'none', proposers: ['session', 'gpt-6', 'gpt-6-luna'].map((model, i) => ({ ...seat(`p${i + 1}`), model })), voters: SEATS.voters });
  for (const p of ['p1', 'p2', 'p3']) writeFileAtomic(join(dir, 'wording/round-01', `${p}.md`), '[]');
  assert.match(await fine(dir, 'merge'), /^proposer p1 \(모름, low\): 0 items\nproposer p2 \(gpt-6, low\)/);
});
test('on Claude Code a seat that names another model is shown and not counted, as before', async (t) => {
  const dir = start(t);
  await fine(dir, 'extract');
  writeJson(join(dir, 'wording/seats.json'), SEATS);
  for (const p of ['p1', 'p2', 'p3']) writeFileAtomic(join(dir, 'wording/round-01', `${p}.md`), `[]\nMODEL: claude-${p === 'p1' ? 'opus' : 'sonnet'}-5`);
  const r = await pf(dir, 'wording', 'merge');
  assert.equal(r.code, 1);
  assert.match(r.err, /2 counted proposers, three needed[^]*p1: reply names claude-opus-5, not sonnet/);
});
test('five rounds that still agree on something end the rounds and not the run, and the user is told', async (t) => {
  const dir = start(t), words = ['메모 저장', '메모 남기기', '메모 적기', '메모 쓰기', '메모 담기', '메모 넣기'];
  assert.match(await fine(dir, 'extract'), /5회차에도 새 합의가 있으면 회차만 그만두고 wording apply 를 실행한 뒤 다음 단계로 계속함/);
  for (let n = 1; n <= 5; n++) round(dir, n, [[words[n - 1], words[n]]]);
  assert.deepEqual(cappedLines(dir), [], 'nothing was put in yet');
  assert.match(await fine(dir, 'apply'), /\n문안 합의\. 개선 항목의 문안\(wording\): 5회차 상한에서 멈춤\. 실행은 멈추지 않고 다음 단계로 계속함/);
  assert.equal(readJson(join(dir, 'copy.json')).entries[0].text, '메모 넣기');
  const FIRST = '문안 합의. 개선 항목의 문안(wording): 5회차 상한에서 멈춤. 마지막 회차의 새 합의 1건은 넣었고 더 검토하지 않음';
  assert.deepEqual(cappedLines(dir), [FIRST]);

  // A session took the fifth round of another pass, which agreed on nothing, for this one and called the line wrong.
  const later = (name, file, rounds, left) => {
    writeJson(join(dir, `wording/${name}/map.json`), { schemaVersion: 1, applied: true, fixed: {}, entries: [{ n: 1, label: 'x', text: 'x', places: [{ file, path: [] }] }] });
    for (let n = 1; n <= rounds; n++) writeJson(join(dir, `wording/${name}/round-0${n}/round.json`), { newConsensus: n < rounds ? 1 : left });
  };
  later('after-1', 'copy.json', 1, 0);
  later('after-2', 'recheck.json', 5, 0);
  later('after-3', 'briefing/S01.json', 5, 3);
  assert.deepEqual(cappedLines(dir), [FIRST, '문안 합의. 나중에 더한 화면 문구(wording/after-1): 1회차에 새 합의가 없어 끝남', '문안 합의. 구현 뒤 1번째 문안(wording/after-2): 5회차에 새 합의가 없어 끝남',
    '문안 합의. 구현 뒤 2번째 문안(wording/after-3): 5회차 상한에서 멈춤. 마지막 회차의 새 합의 3건은 넣었고 더 검토하지 않음']);
});
test('a rejected edit leaves the text, which then counts as agreed', async (t) => {
  const dir = start(t);
  await fine(dir, 'extract');
  round(dir, 1, [['메모 저장', '메모 남기기']], { vote: 'reject' });
  await fine(dir, 'apply');
  assert.equal(readJson(join(dir, 'copy.json')).entries[0].text, '메모 저장');
  assert.deepEqual(unagreedScreenTexts(dir), []);
});
test('a later text gets a pass of its own with the same seats', async (t) => {
  const dir = start(t);
  await fine(dir, 'extract');
  round(dir, 1, []);
  await fine(dir, 'apply');
  change(dir, 'copy.json', (c) => c.entries.push({ id: 'C02', item: item(1), option: 'A', text: '새 안내' }));
  assert.deepEqual(unagreedScreenTexts(dir), ['C02 화면 문구']);
  assert.match(await fine(dir, 'extract'), /문안 1개를 뽑음: wording\/after-1\//);
  assert.deepEqual(readJson(join(dir, 'wording/after-1/seats.json')), SEATS);
  round(dir, 1, [['새 안내', '안내']], { pass: 'wording/after-1' });
  round(dir, 2, [], { pass: 'wording/after-1' });
  assert.doesNotMatch(await fine(dir, 'apply'), /상한/);
  assert.deepEqual(cappedLines(dir), []);
  assert.equal(readJson(join(dir, 'copy.json')).entries[1].text, '안내');
});
test('after the approval only new screen texts, and after the improved page only report sentences, go out', async (t) => {
  const dir = proposalRun(t);
  assert.equal((await pf(dir, 'checkpoint', 'open', '2')).code, 0);
  assert.equal((await answer(dir, 2, { answer: 'approved' })).code, 0);
  const approval = hashPath(join(dir, 'approval-2.json')), items = hashPath(join(dir, 'items.json'));
  change(dir, 'copy.json', (c) => c.entries.push({ id: 'C02', item: item(1), option: 'A', text: '승인 뒤 문구' }));
  assert.match(await fine(dir, 'extract'), /문안 1개를/);
  assert.match(textOf(dir), /C02 화면 문구`\n승인 뒤 문구/);
  round(dir, 1, []);
  await fine(dir, 'apply');
  updateRun(dir, (r) => { Object.assign(r.phases.modify, { status: 'done', startedAt: '2026-01-02T03:04:05.000Z' }); });
  writeFileAtomic(join(dir, 'out/modify.html'), '<p>개선본</p>');
  change(dir, 'copy.json', (c) => c.entries.push({ id: 'C03', item: item(1), option: 'A', text: '늦은 문구' }));
  writeJson(join(dir, 'recheck.json'), { schemaVersion: 1, checks: [{ item: item(1), order: 'before-first', result: 'resolved', withinApprovedFix: true, evidence: '문구가 확인되어짐' }] });
  withSlides(dir);
  await fine(dir, 'extract');
  assert.equal(textOf(dir, 'wording/after-1'), '`1 S01-1 해소 확인`\n문구가 확인되어짐\n', 'screen texts are left alone');
  round(dir, 1, [['확인되어짐', '확인됨']], { pass: 'wording/after-1' });
  round(dir, 2, [], { pass: 'wording/after-1' });
  await fine(dir, 'apply');
  assert.equal(readJson(join(dir, 'recheck.json')).checks[0].evidence, '문구가 확인됨');
  assert.equal(readRun(dir).phases['after-wording'].status, 'done');
  assert.deepEqual([hashPath(join(dir, 'approval-2.json')), hashPath(join(dir, 'items.json')), hashPath(join(dir, 'out/modify.html'))], [approval, items, sha256('<p>개선본</p>')]);
});

for (const [name, spoil, expected] of [
  ['an edited opinion', (dir) => change(dir, 'opinions.json', (o) => { o.opinions[0].text = '고친 의견'; }), /바뀌면 안 되는 파일이 바뀜: opinions\.json/],
  ['an edit of text.md that nobody agreed on', (dir) => writeFileAtomic(join(dir, 'wording/text.md'), textOf(dir).replace('개선 2', '개선 이')), /합의하지 않은 수정/],
  ['a source changed meanwhile', (dir) => change(dir, 'copy.json', (c) => { c.entries[0].text = '다른 문구'; }), /뽑은 뒤 원본이 바뀜/],
  ['no round', (dir) => rmSync(join(dir, 'wording/round-01'), { recursive: true }), /합의를 하지 않음/],
  ['a round without a tally', (dir) => rmSync(join(dir, 'wording/round-01/round.json')), /끝나지 않은 회차/],
  ['new consensus in the last round', (dir) => { rmSync(join(dir, 'wording/round-01'), { recursive: true }); round(dir, 1, [['메모 저장', '메모 남기기']]); }, /새 합의가 1건/],
  ['consensus that was not applied to text.md', (dir) => { rmSync(join(dir, 'wording/round-01'), { recursive: true }); round(dir, 1, [['메모 저장', '메모 남기기']], { apply: false }); rmSync(join(dir, 'wording/decided.json')); round(dir, 2, []); }, /합의하지 않은 수정/],
  ['an agreed text that breaks a contract', (dir) => { rmSync(join(dir, 'wording/round-01'), { recursive: true }); round(dir, 1, [['메모 저장', '저장']]); round(dir, 2, []); }, /원본은 그대로임[^]*문구가 같음/],
]) {
  test(`apply refuses ${name} and changes nothing`, async (t) => {
    const dir = start(t);
    await fine(dir, 'extract');
    round(dir, 1, []);
    spoil(dir);
    const before = ['items.json', 'copy.json', 'decisions-2.json'].map((f) => hashPath(join(dir, f))), r = await pf(dir, 'wording', 'apply');
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, expected);
    assert.deepEqual(['items.json', 'copy.json', 'decisions-2.json'].map((f) => hashPath(join(dir, f))), before);
  });
}
test('the fifth round ends the loop even with new consensus', async (t) => {
  const dir = start(t);
  await fine(dir, 'extract');
  const words = ['메모 저장', '메모 두기', '메모 넣기', '메모 쓰기', '메모 적기', '메모 남기기'];
  for (let n = 1; n <= 4; n++) round(dir, n, [[words[n - 1], words[n]]]);
  assert.match((await pf(dir, 'wording', 'apply')).err, /새 합의가 1건/);
  round(dir, 5, [[words[4], words[5]]]);
  await fine(dir, 'apply');
  assert.equal(readJson(join(dir, 'copy.json')).entries[0].text, '메모 남기기');
});
test('extract asks for frozen opinions, goes on with an open pass, and starts again only before the first round', async (t) => {
  const loose = start(t, (f) => { f['opinions.json'].frozenSha256 = ''; });
  assert.match((await pf(loose, 'wording', 'extract')).err, /동결하지 않았거나/);
  const dir = start(t);
  await fine(dir, 'extract');
  assert.match(await fine(dir, 'extract'), /이어감: wording/);
  change(dir, 'copy.json', (c) => { c.entries[0].text = '첫 회차 전에 고침'; });
  assert.match(await fine(dir, 'extract'), /뽑음: wording\/text\.md/);
  assert.match(textOf(dir), /첫 회차 전에 고침/);
  round(dir, 1, []);
  change(dir, 'copy.json', (c) => { c.entries[0].text = '회차 뒤에 고침'; });
  assert.match((await pf(dir, 'wording', 'extract')).err, /합의하는 동안 원본 문안이 바뀜/);
  assert.equal((await pf(dir, 'wording', 'extract', 'x')).code, 2);
});
test('a text that looks like a number line is refused, line breaks and spaces are kept in order', async (t) => {
  const bad = start(t, (f) => { f['items.json'].items[0].fix = ['첫 줄\n`2 S01-1 문제`\n둘째 줄']; });
  assert.match((await pf(bad, 'wording', 'extract')).err, /번호 줄과 같은 줄/);
  const dir = start(t, (f) => { f['items.json'].items[0].fix = ['첫 줄\r\n\r\n둘째 줄']; });
  await fine(dir, 'extract');
  round(dir, 1, []);
  await fine(dir, 'apply');
  assert.deepEqual(readJson(join(dir, 'items.json')).items[0].fix, ['첫 줄\n\n둘째 줄']);
});

/** A run that got its answer to checkpoint 2, with the first pass done by the real commands. What the other steps wrote does not count here. */
async function approved(t, given = { answer: 'approved' }) {
  const dir = start(t);
  await fine(dir, 'extract');
  round(dir, 1, []);
  await fine(dir, 'apply');
  assert.equal((await pf(dir, 'checkpoint', 'open', '2')).code, 0);
  assert.equal((await answer(dir, 2, given)).code, 0);
  updateRun(dir, (r) => { for (const [name, p] of Object.entries(r.phases)) if (name !== 'wording' && r.phases.modify !== p && Object.keys(r.phases).indexOf(name) < Object.keys(r.phases).indexOf('modify')) p.status = 'skipped'; });
  return dir;
}
const add = (dir, id, text, n = 1) => change(dir, 'copy.json', (c) => c.entries.push({ id, item: item(n), option: 'A', text }));
const next = async (dir) => /다음 단계: (.*)/.exec((await pf(dir, 'start', '--resume', dir)).out)[1];

test('a run that stopped after a new text of step 11 was agreed goes on with the page, and with a text that is not agreed it stops at the texts', async (t) => {
  const dir = await approved(t);
  assert.match(await next(dir), /^modify/);
  add(dir, 'C02', '새 안내');
  assert.match(await next(dir), /^wording\(다시 실행\. .*copy\.json/);
  await fine(dir, 'extract');
  assert.match(await next(dir), /^wording/, 'the pass is open');
  round(dir, 1, [['새 안내', '안내']], { pass: 'wording/after-1' });
  round(dir, 2, [], { pass: 'wording/after-1' });
  await fine(dir, 'apply');
  assert.match(await next(dir), /^modify/);
  add(dir, 'C03', '더 늦은 안내');
  assert.match(await next(dir), /^wording\(다시 실행\. .*copy\.json/, 'only the agreed content counts');
});
test('a run of an earlier version, where nothing was noted, goes on after one more extract', async (t) => {
  const dir = await approved(t);
  add(dir, 'C02', '새 안내');
  await fine(dir, 'extract');
  round(dir, 1, [], { pass: 'wording/after-1' });
  await fine(dir, 'apply');
  updateRun(dir, (r) => { r.phases.modify.outputs = {}; });
  assert.match(await next(dir), /^wording/);
  assert.match(await fine(dir, 'extract'), /새로 합의할 문안이 없음/);
  assert.match(await next(dir), /^modify/);
});
test('a new text that is not agreed when the page is made already is named, and step 11 takes it out again', async (t) => {
  const dir = await approved(t), modify = (status) => updateRun(dir, (r) => { Object.assign(r.phases.modify, { status, startedAt: '2026-01-02T03:04:05.000Z' }); });
  modify('done');
  assert.deepEqual([lateTexts(dir), openWording(dir)], [[], []]);
  add(dir, 'C02', '늦은 안내');
  const late = /합의하지 않은 화면 문구: C02 화면 문구\. modify compose 를 다시 실행한 뒤 wording extract/;
  assert.match(openWording(dir).join(), late);
  updateRun(dir, (r) => { r.phases['after-wording'].status = 'skipped'; });
  assert.match(openWording(dir).join(), late, 'also when step 14 is left out');
  updateRun(dir, (r) => { r.phases['after-wording'].status = 'pending'; });
  const r = await pf(dir, 'wording', 'extract');
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, late);
  assert.equal(readRun(dir).phases['after-wording'].status, 'pending');
  modify('running'); // as modify compose leaves it
  assert.match(lateTexts(dir).join(), /C02 화면 문구\. wording extract/);
  await fine(dir, 'extract');
  round(dir, 1, [], { pass: 'wording/after-1' });
  await fine(dir, 'apply');
  modify('done');
  assert.deepEqual([lateTexts(dir), openWording(dir)], [[], []]);
  withSlides(dir);
  assert.match(await fine(dir, 'extract'), /새로 합의할 문안이 없음/);
});
test('a text that the user gave word for word is kept, and the proposal is told', async (t) => {
  const dir = await approved(t, { answer: 'changed', userText: '1번은 안내를 바꿔 주세요', changes: [{ target: item(1), instruction: '안내는 "여기에 적읍니다" 로' }] });
  add(dir, 'C02', '여기에 적읍니다');
  add(dir, 'C03', '저장이 되어짐', 2);
  await fine(dir, 'extract');
  round(dir, 1, [['여기에 적읍니다', '여기에 적습니다'], ['저장이 되어짐', '저장함']], { pass: 'wording/after-1' });
  round(dir, 2, [], { pass: 'wording/after-1' });
  assert.match(await fine(dir, 'apply'), /바뀐 문안 1개[^]*사용자가 정한 문구라 고치지 않음: 여기에 적읍니다\. 합의한 제안: 여기에 적습니다/);
  assert.deepEqual(readJson(join(dir, 'copy.json')).entries.slice(1).map((e) => e.text), ['여기에 적읍니다', '저장함']);
  assert.deepEqual(unagreedScreenTexts(dir), []);
});

test('what the program wrote about a missing preview is not agreed on, a reason that somebody wrote is', async (t) => {
  const reasons = (d) => d.decisions.flatMap((x) => x.options.map((o) => o.noPreviewReason)).filter(Boolean), written = [];
  const dir = start(t, (f) => {
    const { decisions } = f['decisions-2.json'], { entries } = f['previews.json'];
    for (const o of decisions.flatMap((d) => d.options)) if (o.text !== '아이콘 추가') o.noPreviewReason = '';
    entries.find((e) => e.items[0] === item(6)).status = 'no-visible-change';
    f['decisions-2.json'].decisions = linkPreviews(decisions, entries);
    written.push(...new Set(reasons(f['decisions-2.json'])));
  });
  assert.deepEqual(written.sort(), ['글로 설명함', '시안 없음', '시안 없음(대안)', '현재 화면', '화면 변화 없음'], 'all that linkPreviews can write');
  await fine(dir, 'extract');
  assert.deepEqual(textOf(dir).split('\n').filter((l, i, all) => /시안 없는 이유`$/.test(all[i - 1] ?? '')), ['글로 설명함']);
});
test('step 14 asks for the sentences of the supplements, not for approved texts and names of states', async (t) => {
  const dir = proposalRun(t);
  updateRun(dir, (r) => { r.checkpoints.push({ n: 2, openedAt: '2026-01-02T03:04:05.000Z', closedAt: '2026-01-02T03:04:05.000Z', inputFollowUps: 0 }); Object.assign(r.phases.modify, { status: 'done', startedAt: '2026-01-02T03:04:05.000Z' }); });
  const entry = (text, where, id = item(1)) => ({ item: id, sel: '#save', kind: 'change', text, where });
  writeJson(join(dir, 'diff-catalog.json'), { schemaVersion: 1, entries: [entry('저장 단추: 메모 저장', '메모(처음)'), entry('대비를 높임으로써 잘 보이게 함', '구현하며 더한 보완'), entry('개선본임을 제목에 표시', '문서 전체', 'DOC')] });
  withSlides(dir);
  assert.match(openWording(dir).join(), /합의하지 않은 문안 2개: S01-1 변경 설명, DOC 변경 설명\. wording extract/);
  await fine(dir, 'extract');
  assert.equal(textOf(dir), '`1 S01-1 변경 설명`\n대비를 높임으로써 잘 보이게 함\n\n`2 DOC 변경 설명`\n개선본임을 제목에 표시\n');
  assert.match(openWording(dir).join(), /문안 합의가 끝나지 않음: wording\. /);
  round(dir, 1, [['높임으로써', '높여']]);
  round(dir, 2, []);
  const raw = readJson(join(dir, 'diff-catalog.json'));
  assert.equal(agreedTexts(dir, 'diff-catalog.json').of('대비를 높임으로써 잘 보이게 함'), '대비를 높임으로써 잘 보이게 함', 'nothing is agreed before apply');
  await fine(dir, 'apply');
  assert.deepEqual(openWording(dir), []);
  const of = agreedTexts(dir, 'diff-catalog.json');
  assert.deepEqual(raw.entries.map((e) => of.of(e.text)), readJson(join(dir, 'diff-catalog.json')).entries.map((e) => e.text), 'the same source gives the agreed text again');
  assert.equal(of.of('다른 까닭'), '다른 까닭');
  assert.equal(agreedTexts(dir, 'recheck.json').of('대비를 높임으로써 잘 보이게 함'), '대비를 높임으로써 잘 보이게 함', 'only in the file it was agreed for');
});
test('the reason of an item that stays open follows the agreed sentence, and any other reason stays', async (t) => {
  const dir = await approved(t), AT = '2026-01-02T03:04:05.000Z', done = { status: 'done', startedAt: AT, inputs: {} };
  const seen = '전화번호가 화면에 표시되어지지 않아 풀리지 않음', compared = '단추의 색이 옅어져 있음', own = '예시를 둘 자리를 찾지 못함';
  const pixels = { pair: 'approved-final', screen: 'S01', state: 'a', selector: '#save', property: 'pixels', before: null, after: null, verdict: 'mismatch', cause: { code: 'unknown', item: null, seq: null, verifiedBy: null }, derivedFrom: null, declared: false, review: { accepted: false, evidence: '', reviewer: '' } };
  const entry = (n, differences, reportText) => ({ item: item(n), previewId: null, verdict: differences.length ? 'mismatch' : 'match', differences, moved: null, probes: [], repair: { attempted: false, result: null }, reportText });
  const check = (n, evidence) => ({ item: item(n), order: 'before-first', result: 'unresolved', withinApprovedFix: true, evidence });
  writeJson(join(dir, 'preview-compare.json'), { schemaVersion: 1, modifySha256: sha256('m'), approvedSetSha256: sha256('s'), entries: [entry(1, [], '시안과 같음'), entry(2, [pixels], compared), entry(3, [], '시안과 같음')], sideEffects: [], derivedShifts: [], pixelChecks: [], removedRecords: [], skipped: [] });
  writeJson(join(dir, 'recheck.json'), { schemaVersion: 1, checks: [check(1, seen), check(3, '자리가 비어져 있음')] });
  writeJson(join(dir, 'status.json'), { schemaVersion: 1, items: { [item(1)]: { status: 'unresolved', reason: seen }, [item(2)]: { status: 'unresolved', reason: `그림만 다름. ${compared}` }, [item(3)]: { status: 'unresolved', reason: own } } });
  withSlides(dir);
  updateRun(dir, (r) => { Object.assign(r.phases.modify, done); r.phases.after.status = 'skipped'; Object.assign(r.phases.compare, done, { outputs: { 'status.json': hashPath(join(dir, 'status.json')) } }); });
  await fine(dir, 'extract');
  round(dir, 1, [['표시되어지지 않아', '보이지 않아'], ['옅어져 있음', '옅음'], ['비어져 있음', '비어 있음']], { pass: 'wording/after-1' });
  round(dir, 2, [], { pass: 'wording/after-1' });
  await fine(dir, 'apply');
  const reason = (n) => readJson(join(dir, 'status.json')).items[item(n)].reason;
  assert.equal(readJson(join(dir, 'recheck.json')).checks[0].evidence, '전화번호가 화면에 보이지 않아 풀리지 않음');
  assert.deepEqual([1, 2, 3].map(reason), ['전화번호가 화면에 보이지 않아 풀리지 않음', '그림만 다름. 단추의 색이 옅음', own]);
  assert.match(await next(dir), /^reports/, 'the comparison is not asked for again');
  change(dir, 'status.json', (s) => { s.items[item(1)].reason = '손으로 고침'; });
  assert.match(await next(dir), /^compare\(다시 실행\. .*status\.json/);
});
/** A run whose page is made and compared, so step 14 is next. */
async function compared(t) {
  const dir = await approved(t);
  updateRun(dir, (r) => { Object.assign(r.phases.modify, { status: 'done', startedAt: '2026-01-02T03:04:05.000Z' }); for (const p of ['after', 'compare']) r.phases[p].status = 'skipped'; });
  return dir;
}
const PASS = 'wording/after-1', slidesIn = (dir) => readJson(join(dir, 'briefing/S01.json')).slides;
test('step 14 waits for the slides of every screen, and a late screen text is told first', async (t) => {
  const dir = await compared(t), refused = async () => { const r = await pf(dir, 'wording', 'extract'); assert.equal(r.code, 1, r.out); assert.equal(readRun(dir).phases['after-wording'].status, 'pending'); return r.err; };
  assert.match(await refused(), /장이 없는 화면: S01\. briefing\/S01\.json 을 references\/briefing\.md 대로 쓰고, briefing shoot 와 장의 검토를 마친 뒤 이어감/);
  assert.deepEqual(openWording(dir), [], 'other steps ask openWording too');
  add(dir, 'C02', '늦은 안내');
  assert.match(await refused(), /합의하지 않은 화면 문구: C02 화면 문구\. modify compose/);
  change(dir, 'copy.json', (c) => c.entries.pop());
  withSlides(dir);
  assert.match(await fine(dir, 'extract'), /새로 합의할 문안이 없음/);
  assert.equal(readRun(dir).phases['after-wording'].status, 'done');
});
test('the texts of the slides go out with their limits and come back, and a later change of one asks for step 14 again', async (t) => {
  const dir = await compared(t), slides = [slide(), said(), said({ opinion: 'O02', who: '교사', when: '수업 뒤에 봄', head: '사무원', body: '안내를 한 줄 더함으로써 알림', cur: [['#save']], aft: [['#save']] })];
  withSlides(dir, slides, false);
  await fine(dir, 'extract');
  assert.deepEqual(textOf(dir, PASS).split('\n').filter((l) => l.startsWith('`')), ['`1 S01 1번째 장 지금 화면, 60자까지`', '`2 S01 1번째 장 제목, 42자까지`', '`3 S01 1번째 장 설명, 110자까지`', '`4 S01 2번째 장 직업, 16자까지`', '`5 S01 2번째 장 보는 때, 30자까지`',
    '`6 S01 3번째 장 직업, 16자까지`', '`7 S01 3번째 장 보는 때, 30자까지`', '`8 S01 3번째 장 설명, 110자까지`']);
  round(dir, 1, [['더함으로써 알림', '더해 알림'], ['사무원', '회사원']], { pass: PASS });
  round(dir, 2, [], { pass: PASS });
  await fine(dir, 'apply');
  slides[1].who = slides[2].head = '회사원';
  slides[2].body = '안내를 한 줄 더해 알림';
  assert.deepEqual(slidesIn(dir), slides);
  assert.deepEqual(openWording(dir), []);
  assert.match(await next(dir), /^reports/);
  change(dir, 'briefing/S01.json', (d) => { d.slides[2].head = '다시 고친 제목'; });
  assert.match(openWording(dir).join(), /합의하지 않은 문안 1개: S01 3번째 장 제목\. wording extract 를 실행/);
  assert.equal(nextPhase(dir).name, 'after-wording');
});
test('step 14 does not start before somebody looked at every slide, and what was seen outlives the agreed words but no other change', async (t) => {
  const dir = await compared(t), LOOK = 'agents/briefing-look-S01.json', row = (n, more) => change(dir, LOOK, (v) => Object.assign(v.pictures[n - 1], more));
  const refused = async (...more) => { const r = await pf(dir, 'wording', 'extract', ...more); assert.notEqual(r.code, 0, r.out); assert.deepEqual([readRun(dir).phases['after-wording'].status, existsSync(join(dir, PASS))], ['pending', false]); return r.err; };
  withSlides(dir, [slide(), said()], false);
  row(1, { saw: '' });
  row(2, { fix: ' ' });
  assert.match(await refused(), /검토하지 않은 장: S01 1번째\n고칠 점이 있는지 적지 않은 장: S01 2번째\n할 일: 장을 쓰지 않은 검토 에이전트 1개에 [^\n]*\n[^\n]*agents[\\/]brief-slides-S01\.md\n[^\n]*--no-look/);
  row(1, { saw: '시험용 글 2' });
  assert.match(await refused(), /다른 장과 똑같은 글을 적은 장: S01 1, 2번째/);
  row(1, { saw: '단추가 파랗고 상자가 단추를 가리킴', fix: '설명이 그림과 다름' });
  row(2, { fix: '없음' });
  change(dir, 'briefing/S01.json', (d) => { d.slides[1].body = '다시 쓴 설명'; });
  assert.match(await refused(), /장이 바뀌었거나 찍지 않은 화면: S01\n할 일: briefing shoot 를 실행/);
  assert.match(await refused('--no-look', '없음'), /'없음' 은 까닭이 아님/);
  change(dir, 'briefing/S01.json', (d) => { d.slides[1].body = said().body; });
  await fine(dir, 'extract');
  round(dir, 1, [['나머지는 그대로 둠', '나머지는 그대로임']], { pass: PASS });
  round(dir, 2, [], { pass: PASS });
  await fine(dir, 'apply');
  assert.equal(slidesIn(dir)[0].body, '나머지는 그대로임');
  assert.deepEqual([slidesLeft(dir), slidesSeen(dir).left], ['', ['S01 1번째 장 설명이 그림과 다름']]);
  change(dir, 'briefing/S01.json', (d) => { d.slides[0].body = '세션이 고친 설명'; });
  assert.deepEqual([slidesSeen(dir).unseen, slidesSeen(dir).left], [1, []], 'what was mended is looked at again');
});
test('a run that cannot open pictures says why and goes on', async (t) => {
  const dir = await compared(t);
  withSlides(dir);
  removeTree(join(dir, 'agents'));
  assert.equal((await pf(dir, 'wording', 'extract')).code, 1);
  assert.match(await fine(dir, 'extract', '--no-look', '그림을 여는 도구가 없음'), /새로 합의할 문안이 없음/);
});
test('step 14 does not start with a slide that says something else than its pictures, and the answer stands for what was asked', async (t) => {
  const dir = await compared(t), LOOK = 'agents/briefing-look-S01.json', row = () => readJson(join(dir, LOOK)).pictures[0], says = (changed) => ({ now: '', head: said().head, body: said().body, result: '고침', changed });
  const note = (changed) => noteSlides(dir, 'S01', [{ slide: says(changed), cur: null, aft: null }]), refused = async (...more) => { const r = await pf(dir, 'wording', 'extract', ...more); assert.notEqual(r.code, 0, r.out); return r.err; };
  withSlides(dir, [said()], false);
  note([]);
  assert.deepEqual([row().saw, row().fits], ['시험용 글 1', ''], 'what was seen stays when a new version asks for more');
  assert.match(await refused(), /글이 그림과 맞는지 적지 않은 장\(fits 는 맞음 이나 다름: <까닭>\): S01 1번째\n할 일: 장을 쓰지 않은 검토 에이전트/);
  change(dir, LOOK, (v) => { v.pictures[0].fits = '맞음. 다만 날짜가 바뀜'; });
  assert.match(await refused(), /맞는지 적지 않은 장[^\n]*: S01 1번째/);
  change(dir, LOOK, (v) => { v.pictures[0].fits = '다름: 날짜가 바뀜'; });
  for (const more of [[], ['--no-look', '그림을 여는 도구가 없음']]) assert.match(await refused(...more), /다른 장 1개\n {2}S01 1번째 장\(briefing\/S01\.json 의 slides\[0\]\): 다름: 날짜가 바뀜\n[^]*briefing shoot --run/);
  change(dir, LOOK, (v) => { v.pictures[0].fits = '맞음'; });
  note(['S01-1 입력값 "3/4" 대신 "12/29"']);
  assert.equal(row().fits, '', 'other values were replaced than the one who looked was told');
  change(dir, LOOK, (v) => { v.pictures[0].fits = '맞음'; });
  await fine(dir, 'extract');
  round(dir, 1, [['나머지는 그대로 둠', '나머지는 그대로임']], { pass: PASS });
  round(dir, 2, [], { pass: PASS });
  await fine(dir, 'apply');
  assert.deepEqual([row().slide.body, row().fits, slidesLeft(dir)], ['나머지는 그대로임', '맞음', '']);
});
test('a text in several places shows the smallest limit', async (t) => {
  const dir = await compared(t), same = '저장할 것을 적음';
  writeJson(join(dir, 'recheck.json'), { schemaVersion: 1, checks: [{ item: item(1), order: 'before-first', result: 'resolved', withinApprovedFix: true, evidence: same }] });
  withSlides(dir, [slide({ now: same, head: same, body: same })], false);
  await fine(dir, 'extract');
  assert.equal(textOf(dir, PASS), `\`1 S01-1 해소 확인, 42자까지\`\n${same}\n`);
});
test('an agreed text that a slide cannot hold stays as it was, and the others go in', async (t) => {
  const dir = await compared(t), long = '가'.repeat(17);
  withSlides(dir, [slide(), said({ when: '급하게 보아 옴' })], false);
  await fine(dir, 'extract');
  round(dir, 1, [['사무원', long], ['나머지는 그대로 둠', '나머지는 그대로임'], ['급하게 보아 옴', '급하게 봄 → 닫음']], { pass: PASS });
  round(dir, 2, [], { pass: PASS });
  const out = await fine(dir, 'apply');
  assert.match(out, /바뀐 문안 1개[^]*\n장에 넣을 수 없어 원래 글로 둠: S01 2번째 장 직업, 16자까지\. 17자임\. 16자까지\. 합의한 제안: 가{17}\n장에 넣을 수 없어 원래 글로 둠: S01 2번째 장 보는 때, 30자까지\. 쓰지 않는 글자 →\. /);
  assert.deepEqual(slidesIn(dir), [slide({ body: '나머지는 그대로임' }), said({ when: '급하게 보아 옴', body: '나머지는 그대로임' })]);
  assert.deepEqual([openWording(dir), readRun(dir).phases['after-wording'].status], [[], 'done']);
});
test('a slide whose own text breaks a rule stops the way back and changes nothing', async (t) => {
  const dir = await compared(t), files = () => ['briefing/S01.json', 'wording/agreed.json', `${PASS}/map.json`, 'run.json'].map((f) => hashPath(join(dir, f)));
  withSlides(dir, [slide(), said({ who: '가'.repeat(17) })], false);
  await fine(dir, 'extract');
  round(dir, 1, [], { pass: PASS });
  const before = files(), r = await pf(dir, 'wording', 'apply');
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /원본은 그대로임\nbriefing\/S01\.json \$\.slides\[1\]\.who: 2번째 장\. 직업: 17자임\. 16자까지\n할 일: wording\/after-1 폴더를 지우고 장을 고친 뒤 briefing shoot 부터 다시 함/);
  assert.deepEqual(files(), before);
});
test('an open pass before checkpoint 2 is named, a finished one is not', async (t) => {
  const dir = start(t);
  assert.deepEqual(openWording(dir), [], 'not begun yet: the checkpoint names the screen texts itself');
  await fine(dir, 'extract');
  assert.match(openWording(dir).join(), /문안 합의가 끝나지 않음: wording/);
  round(dir, 1, []);
  await fine(dir, 'apply');
  assert.deepEqual(openWording(dir), []);
  updateRun(dir, (r) => { r.phases.wording.status = 'running'; });
  assert.match(openWording(dir).join(), /wording extract 를 다시 실행/);
});
test('inside words are found in a sentence for the user, and words of the screen in quotes are none', () => {
  assert.deepEqual(insideWords('묶음 S02-2-A 의 .card small, S02-2-P1 에서 #app > p 의 fontSize 와 [data-go="v1"], 이 fix 와 pixels'), ['S02-2-A', '.card', 'S02-2-P1', '#app', 'fontSize', '[data-go=""]', 'fix', 'pixels']);
  for (const [text, found] of [['main > ul > li:nth-of-type(2) > span 의 color 가 같음', ['main > ul > li:nth-of-type(2) > span', 'color']], ['font-size 와 border-color 가 S01-2 와 같음', ['font-size', 'border-color']], ['.row:nth-child(2n + 1) 만 다름', ['.row', ':nth-child(2n + 1)']], ["Don't 와 can't 사이의 .card", ['.card']]]) assert.deepEqual(insideWords(text), found, text);
  for (const fine of ["새 말 'Quick fix' 도 같음", "새 말 'Don't fix it'도 같음", '새 말 ‘Reset order’ 도 같음', '홈 > 설정 > 알림', '3개 > 2개', 'S01-2 의 새 말 "Quick fix" 도 같은 색', '대비가 3.63에서 6.05로 오름. 45 min', '색 #f2b8b0, mock.html, (개선안) [닫기]', 'Today, 10:30 / Not sent']) assert.deepEqual(insideWords(fine), [], fine);
});
test('the consensus tools are the files of the humanizer skill', () => {
  for (const f of ['consensus.mjs', 'apply-fix.mjs']) assert.equal(hashPath(fileURLToPath(new URL(f, import.meta.url))), hashPath(fileURLToPath(new URL(`../../humanizer/scripts/${f}`, import.meta.url))), f);
});
