// agent-files.mjs: a session wrote an opinion again by itself, called it confirmed, and told of five agents where one had
// written everything. The numbers of that run are the ones here.
// node --test skills/persona-feedback-ui/scripts/agent-files.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { byAgents, change, lookAtSlides, pf, proposalRun } from './checkpoint-fixtures.mjs';
import { madeLines, noteWriters, rechecksOf, slidesBy } from './lib/agent-files.mjs';
import { hashJson, readJson, recordMetrics, writeJson } from './lib/run-state.mjs';
import { loadRun } from './lib/schema.mjs';
import { removeTree } from './remove-tree.mjs';

const NEW = '날짜 칸에 3/4 만 적혀 있어서 무슨 날짜인지 모르겠어요', SESSION = 'cd8395a5-dd87-4a5f-8efe-c27470646a98';
const freeze = (dir) => pf(dir, 'opinions', 'check', '--freeze');
/** Not frozen; the agents wrote both opinions and found the first one on another screen. */
function judged(t) {
  const dir = proposalRun(t, (f) => { f['opinions.json'].frozenSha256 = ''; f['opinions.json'].opinions[1].text = '조회할 곳을 못 찾겠음'; Object.assign(f['opinions.json'].opinions[0], { verdict: 'route-mismatch', verdictReason: '다른 상태에 있음' }); });
  return dir;
}
/** What the session of that run did: other words, another verdict and attempt 2, right into opinions.json. */
function madeAgain(dir) {
  change(dir, 'opinions.json', (v) => {
    v.discarded = [{ id: 'O01', text: v.opinions[0].text, reason: 'route-mismatch: 다른 상태에 있음' }];
    Object.assign(v.opinions[0], { text: NEW, verdict: 'confirmed', verdictReason: '', attempt: 2 });
  });
}

test('an opinion made again by the session itself is not frozen, nor its verdict, and the message says whom to ask', async (t) => {
  const dir = judged(t);
  madeAgain(dir);
  assert.equal((await pf(dir, 'opinions', 'check')).code, 0, 'before the freeze the agents may still be at work');
  const r = await freeze(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /파일\(agents\/\)에 없는 의견 1건: O01\(P01, S01 저장\)\. [^]*의견 에이전트 1개에[^\n]*\n {2}[^\n]*agents[\\/]brief-opinions-redo-01\.md\n/);
  assert.match(r.err, /파일\(agents\/\)에 없는 판정 1건: O01 confirmed\. [^\n]*의견을 쓰지 않은 검토 에이전트에[^\n]*agents\/verdicts-redo-O01\.json/);
  assert.equal(readJson(join(dir, 'opinions.json')).frozenSha256, '');
  writeJson(join(dir, 'agents/opinions-redo-P01.json'), { opinions: [{ text: NEW }] });
  const half = await freeze(dir);
  assert.equal(half.code, 1);
  assert.doesNotMatch(half.err, /없는 의견/);
  writeJson(join(dir, 'agents/verdicts-redo-O01.json'), { verdicts: [{ id: 'O01', verdict: 'confirmed', verdictReason: '' }] });
  const good = await freeze(dir);
  assert.equal(good.code, 0, good.err);
});

test('the files of the agents may have any shape that recorded runs had', async (t) => {
  for (const wrap of [(x) => x, (x) => [x], (x) => ({ schemaVersion: 1, checks: [x] }), (x) => ({ people: [{ id: 'P01', opinion: x }] })]) {
    const dir = judged(t);
    madeAgain(dir);
    writeJson(join(dir, 'agents/redo-P01.json'), wrap({ personaId: 'P01', text: `${NEW}\r\n` }));
    writeJson(join(dir, 'agents/verdict-retry-01.json'), wrap({ id: 'O01', verdict: 'confirmed' }));
    writeFileSync(join(dir, 'agents/broken.json'), '{ "opinions": [');
    const r = await freeze(dir);
    assert.equal(r.code, 0, r.err);
  }
});

test('the words of another person, or a changed first opinion or verdict, are not those of the agent', async (t) => {
  const other = judged(t);
  madeAgain(other);
  writeJson(join(other, 'agents/redo.json'), [{ personaId: 'P02', text: NEW }, { id: 'O01', verdict: 'confirmed' }]);
  assert.match((await freeze(other)).err, /없는 의견 1건: O01/);
  const first = judged(t);
  change(first, 'opinions.json', (v) => { v.opinions[0].verdict = 'confirmed'; v.opinions[1].text = '고쳐 쓴 글'; });
  assert.match((await freeze(first)).err, /없는 의견 1건: O02[^]*없는 판정 1건: O01 confirmed/);
});

test('a run that is frozen already is not asked for the files of its agents', async (t) => {
  const dir = proposalRun(t);
  change(dir, 'opinions.json', (v) => { v.opinions[1].text = '조회할 곳을 못 찾겠음'; v.frozenSha256 = hashJson(v.opinions); });
  removeTree(join(dir, 'agents'));
  const r = await freeze(dir);
  assert.equal(r.code, 0, r.err);
  assert.match(madeLines(dir)[0], /^의견 2건\. 누가 몇 개의 파일에 썼는지는 기록에 없음$/);
});

// ---------- the record of Claude Code ----------

/** The record of a session: `calls` of it and of each agent as [tool, input]. Sets the environment of the test to it. */
function recorded(t, calls, agents) {
  const home = mkdtempSync(join(tmpdir(), 'pf-record-')), was = { ...process.env };
  t.after(() => { for (const k of ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID']) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; removeTree(home); });
  const write = (file, list) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, `${list.map(([name, input]) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })).join('\n')}\n{"cut`); };
  const base = join(home, 'projects', '-tmp-x', SESSION);
  write(`${base}.jsonl`, calls);
  agents.forEach((a, i) => write(join(base, 'subagents', `agent-${i}.jsonl`), a));
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_SESSION_ID: SESSION });
}
const file = (dir, name, value) => ['Write', { file_path: join(dir, 'agents', name), content: JSON.stringify(value, null, 1) }];
const textsOf = (dir) => readJson(join(dir, 'agents/opinions-01.json'));

test('a file in agents/ that the session wrote itself does not count while it has agents', async (t) => {
  const dir = judged(t), first = textsOf(dir), verdicts = readJson(join(dir, 'agents/verdicts-01.json'));
  madeAgain(dir);
  writeJson(join(dir, 'agents/opinions-redo-P01.json'), [{ text: NEW }]);
  writeJson(join(dir, 'agents/verdicts-redo-O01.json'), [{ id: 'O01', verdict: 'confirmed' }]);
  const agents = [[file(dir, 'opinions-01.json', first)], [file(dir, 'verdicts-01.json', verdicts)]];
  const own = ['Bash', { command: `node -e 'write("agents/opinions-redo-P01.json", [{"text":"${NEW}"}]); write("agents/verdicts-redo-O01.json", [{"id":"O01","verdict":"confirmed"}])'` }];
  recorded(t, [own], agents);
  assert.match((await freeze(dir)).err, /없는 의견 1건: O01[^]*없는 판정 1건: O01/);
  // the session reads and merges what agents wrote
  recorded(t, [['Bash', { command: 'cat agents/opinions-redo-P01.json agents/verdicts-redo-O01.json | grep -c confirmed' }]], [...agents, [file(dir, 'opinions-redo-P01.json', [{ text: NEW }])], [['Bash', { command: 'cat > agents/verdicts-redo-O01.json <<E\n[{"id":"O01","verdict":"confirmed"}]\nE' }]]]);
  const good = await freeze(dir);
  assert.equal(good.code, 0, good.err);
  assert.match(madeLines(dir)[0], /^의견 2건, 의견 파일 2개, 쓴 하위 에이전트 2개$/);
});

test('a session without agents may write the files itself, and the user is told', async (t) => {
  const dir = judged(t);
  madeAgain(dir);
  byAgents(dir);
  recorded(t, [file(dir, 'opinions-01.json', textsOf(dir)), file(dir, 'verdicts-01.json', [{ id: 'O01', verdict: 'confirmed' }]), ['Write', { file_path: join(dir, 'private/names.json'), content: '{}' }]], []);
  const r = await freeze(dir);
  assert.equal(r.code, 0, r.err);
  const lines = madeLines(dir).join('\n');
  assert.match(lines, /쓴 하위 에이전트 0개\. 하위 에이전트의 기록에서 쓴 에이전트를 찾지 못한 의견 2건: O01, O02\n/);
  assert.match(lines, /이름: 하위 에이전트 없이 세션이 찾음/);
});

/** 25 opinions as in the recorded run: 14 in items, O17 confirmed and left out, 10 without a problem. */
function wholePanel(t) {
  const two = (n) => String(n).padStart(2, '0'), used = [1, 2, 3, 4, 5, 8, 10, 12, 14, 20, 22, 23, 24, 25];
  return proposalRun(t, (f) => {
    const [p] = f['panel.json'].personas, [o] = f['opinions.json'].opinions, all = Array.from({ length: 25 }, (_, i) => i + 1);
    f['panel.json'].personas = all.map((n) => ({ ...structuredClone(p), id: `P${two(n)}`, uuid: `u${n}`, globalRow: n - 1, rawRef: `private/P${two(n)}.json`, summary: `사무원 ${n}` }));
    f['assignments.json'].rows = all.map((n) => ({ personaId: `P${two(n)}`, screen: 'S01', task: n % 2 ? '저장' : '조회' }));
    f['opinions.json'].opinions = all.map((n) => ({ ...structuredClone(o), id: `O${two(n)}`, personaId: `P${two(n)}`, text: `막힌 곳 ${n}번`, stance: used.includes(n) || n === 17 ? 'issue' : 'no-issue' }));
    f['opinions.json'].frozenSha256 = '';
    f['screen-plan.json'].screens[0].observed = ['층 고르개가 좁음', '글씨가 흐림'];
    f['items.json'].items.forEach((x, i) => { x.opinions = i ? ['O01'] : used.map((n) => `O${two(n)}`); });
    f['items.json'].excluded = [{ sources: ['O17', 'S01:observed1', 'S01:observed2'], why: '그림에는 2층으로 보임' }, { sources: ['O06'], why: '지적 없음' }];
  });
}

test('the numbers for the user are counted: one agent for 25 people, 14 opinions in items, the one left out with its verdict', async (t) => {
  const dir = wholePanel(t), all = textsOf(dir).opinions;
  removeTree(join(dir, 'agents/opinions-01.json'));
  const parts = [0, 5, 10, 15, 20].map((n, i) => [`opinions-0${i + 1}.json`, all.slice(n, n + 5)]);
  for (const [name, list] of parts) writeJson(join(dir, 'agents', name), list);
  recorded(t, [['Write', { file_path: 'C:\\run\\private\\names.json', content: '{}' }]], [parts.map(([name, list]) => file(dir, name, list))]);
  const docs = loadRun(dir), w = noteWriters(dir, docs);
  assert.deepEqual([w.files, w.agents, w.most, w.unknown, w.names], [5, 1, 25, [], 'session']);
  const lines = madeLines(dir);
  assert.equal(lines[0], '의견 25건, 의견 파일 5개, 쓴 하위 에이전트 1개. 한 에이전트가 25명의 의견을 씀(정한 것은 5명씩)');
  assert.deepEqual(lines.slice(1, 3), ['항목의 근거가 된 의견 14건, 지적했으나 항목으로 만들지 않은 의견 1건, 지적 없음 10건', '  항목으로 만들지 않음: O17(화면에서 확인한 의견), S01 화면 조사에서 본 것. 그림에는 2층으로 보임']);
  assert.deepEqual(lines.slice(3, 5), ['승인하면 바뀌는 기존 값 1곳', '  S01-3 글자 "저장" 대신 "메모 저장"']);
  assert.equal(lines[5], '합성 인물의 이름: 하위 에이전트 없이 세션이 찾음. 요약: 25명 가운데 25명의 글은 누가 썼는지 확인하지 못함(agents/ 의 파일에 같은 글이 없음)');
  assert.equal(lines.length, 6);
});

test('without a record the number of files is not told as a number of agents', async (t) => {
  const dir = judged(t);
  madeAgain(dir);
  writeJson(join(dir, 'agents/redo.json'), [{ text: NEW }, { id: 'O01', verdict: 'confirmed' }]);
  writeJson(join(dir, 'agents/summary-01.json'), readJson(join(dir, 'panel.json')).personas.map(({ id, summary }) => ({ id, summary })));
  assert.equal((await freeze(dir)).code, 0);
  assert.deepEqual(madeLines(dir).filter((l) => !l.startsWith('항목') && !l.startsWith('  항목')), ['의견 2건, 의견 파일 2개, 에이전트가 몇이었는지는 기록에 없음', '다시 만든 의견 1건', '  O01 첫 의견을 버린 까닭: route-mismatch: 다른 상태에 있음',
    '승인하면 바뀌는 기존 값 1곳', '  S01-3 글자 "저장" 대신 "메모 저장"', '합성 인물의 이름: 누가 찾았는지 기록에 없음. 요약: 2명 모두 하위 에이전트가 쓴 글']);
});

test('checkpoint 2 shows these lines before the questions', async (t) => {
  const dir = proposalRun(t), r = await pf(dir, 'checkpoint', 'open', '2');
  assert.equal(r.code, 0, r.err);
  const shown = r.out.split('\n물을 것\n')[0];
  for (const line of madeLines(dir)) assert.ok(shown.includes(`\n  ${line}\n`), line);
});

// ---------- is the first problem solved ----------

test('an answer about the solved problems counts when an agent wrote it, or when the session has no agents', (t) => {
  const dir = proposalRun(t), items = [{ item: 'S01-1', order: 'before-first' }, { item: 'S01-2', order: 'after-first' }], name = 'recheck-0123abcd.json';
  const checks = items.map((x) => ({ ...x, result: 'resolved', withinApprovedFix: true, evidence: '안내가 보임' })), by = () => { const r = rechecksOf(dir, '0123abcd', items); return [r.checks.length, r.refused, r.by]; };
  assert.deepEqual(by(), [0, [], '']);
  writeJson(join(dir, 'agents', name), { schemaVersion: 1, checks });
  assert.deepEqual(by(), [2, [], ''], 'without a record nobody can tell');
  assert.equal(rechecksOf(dir, 'ffffffff', items).checks.length, 0, 'the answers about another page');
  assert.equal(rechecksOf(dir, '0123abcd', [{ item: 'S01-1', order: 'after-first' }]).checks.length, 0, 'the pictures in the other order');
  const own = [file(dir, name, { checks })], other = [file(dir, 'opinions-01.json', textsOf(dir))];
  recorded(t, own, [other]);
  assert.deepEqual(by(), [0, ['S01-1', 'S01-2'], 'session']);
  recorded(t, [['Bash', { command: `cat > agents/${name} <<E\n${JSON.stringify(checks)}\nE` }]], [other]);
  assert.equal(by()[2], 'session');
  recorded(t, own, []);
  assert.deepEqual(by(), [2, [], 'session']);
  recorded(t, [['Bash', { command: `cat agents/${name}` }]], [other, own]);
  assert.deepEqual(by(), [2, [], 'agent']);
});

test('the user is told who looked whether the problems are solved, once that was asked', (t) => {
  const dir = proposalRun(t), line = () => madeLines(dir).filter((l) => l.startsWith('처음 문제가 풀렸는지의 확인'));
  assert.deepEqual(line(), []);
  for (const [agent, own, words] of [[true, false, '하위 에이전트가 봄'], [false, true, '하위 에이전트 없이 구현한 세션이 직접 봄'], [false, false, '누가 봤는지 기록에 없음']]) {
    recordMetrics(dir, 'compare', { recheckByAgent: agent, recheckBySession: own });
    assert.deepEqual(line(), [`처음 문제가 풀렸는지의 확인: ${words}`]);
  }
});

test('the user is told who looked at the slides of the briefing, how many nobody saw and what was not mended', (t) => {
  const dir = proposalRun(t), LOOK = 'briefing-look-S01.json', lines = () => madeLines(dir).filter((l) => /브리핑|^ {2}S01 /.test(l)), slide = (state) => ({ state, head: state });
  assert.deepEqual(lines(), []);
  writeJson(join(dir, 'briefing/S01.json'), { schemaVersion: 1, slides: [slide('a'), slide('b'), slide('c')] });
  assert.deepEqual(lines(), ['브리핑의 장 3개 가운데 3개는 아무도 검토하지 않음. 상자가 엉뚱한 곳을 가리킬 수 있음']);
  lookAtSlides(dir, { shot: false, fix: (p) => (p.id === 'S01 2번째 장' ? '상자가\n옆 단추를 가리킴' : '없음') });
  const all = readJson(join(dir, 'agents', LOOK)), other = [file(dir, 'opinions-01.json', textsOf(dir))], edits = all.pictures.map((p) => ['Edit', { file_path: join(dir, 'agents', LOOK), new_string: `"saw": ${JSON.stringify(p.saw)}` }]);
  for (const [own, agents, by, words] of [[[], [other, edits], 'agent', '하위 에이전트가 봄'], [edits, [other], 'session', '하위 에이전트 없이 세션이 직접 본 장이 있음'], [edits.slice(2), [edits.slice(0, 2)], 'session', '하위 에이전트 없이 세션이 직접 본 장이 있음'], [[['Bash', { command: `cat agents/${LOOK}` }]], [other], '', '누가 봤는지 기록에 없음']]) {
    recorded(t, own, agents);
    assert.equal(slidesBy(dir), by);
    recordMetrics(dir, 'after-wording', { slidesByAgent: by === 'agent', slidesBySession: by === 'session' });
    assert.deepEqual(lines(), [`브리핑의 장 3개의 검토: ${words}`, '브리핑의 검토에서 나왔으나 고치지 않은 점 1건', '  S01 2번째 장 상자가 옆 단추를 가리킴']);
  }
});
