// finish and verify-run on a complete run: every check passes, and every check fails for its own reason. Plan 6.2 and 10.5.
import { strict as assert } from 'node:assert';
import { execFile, execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { change, pf } from './checkpoint-fixtures.mjs';
import { madeLines } from './lib/agent-files.mjs';
import { dataOf } from './lib/build-mirror.mjs';
import { CHECKS, closingOf, exitCodeOf, observationsOf, runChecks, signalsOf } from './lib/gates.mjs';
import { jsonText } from './lib/html-inject.mjs';
import { sourceLines } from './lib/report-kit.mjs';
import { hashPath, nextPhase, readJson, readRun, updateRun, writeFileAtomic, writeJson } from './lib/run-state.mjs';
import { unsent } from './lib/to-send.mjs';
import { TIP, TITLE, edit, record } from './modify-fixtures.mjs';
import { removeTree } from './remove-tree.mjs';
import { goOn, openComplete, refuseAll } from './run-fixture.mjs';

const SLOW = { timeout: 300000 };
const NAMES = ['contracts', 'input-unchanged', 'checkpoints', 'preview-coverage', 'wording-before-after', 'preview-label', 'combined-set', 'combination-coverage', 'open-question',
  'modify-rebuild', 'aft-source', 'compare-coverage', 'reports', 'privacy', 'documents', 'rerender', 'viewer-live'];
const read = (dir, file) => readJson(join(dir, file));
/** Changes a text file of the run at one place that has to be there. */
function swap(dir, file, from, to) {
  const path = join(dir, file), text = readFileSync(path, 'utf8');
  assert.ok(text.includes(from), `${file}: ${from}`);
  writeFileSync(path, text.replace(from, () => to));
}
/** A command in a process of its own: the tests beside it need the browser, or have no session. */
function alone(dir, argv, more) {
  return new Promise((done, fail) => {
    const env = { ...process.env, ...more }, args = [join(import.meta.dirname, 'pf.mjs'), ...argv];
    execFile(process.execPath, args, { cwd: dir, env, maxBuffer: 1 << 26 }, (e, out, err) => { if (e && typeof e.code !== 'number') fail(e); else done({ code: e?.code ?? 0, out, err }); });
  });
}
const NO_BROWSER = { CHROME: join(import.meta.dirname, 'no-browser-here') }, IN_SESSION = { CLAUDE_CODE_SESSION_ID: 'gates-session' };
const without = (dir, ...argv) => alone(dir, argv, NO_BROWSER);
/** The lines at the end of `finish` that the answer has to carry. */
/** The heading of the files and the seven files, at the start of the lines to copy. */
const FILE_LINES = 8;
const copiedOf = ({ out }) => out.slice(out.lastIndexOf('\n결과 보고에 그대로 옮길 줄\n')).trim().split('\n').slice(1).map((l) => l.replace(/^ {2}/, ''));
/** `finish` ran in a session: the line is among those to copy, and the Stop hook sends an answer back that lacks it. */
function heldBack(dir, r, line) {
  const kept = { ...read(dir, 'to-send.json'), looked: false }, lines = copiedOf(r);
  updateRun(dir, (v) => { v.phases.finish.status = 'done'; }); // the hook looks at a run that passed, and the changed files here do not
  const ask = (reply) => { writeJson(join(dir, 'to-send.json'), kept); return unsent(dir, { session_id: IN_SESSION.CLAUDE_CODE_SESSION_ID, last_assistant_message: reply.join('\n') }); };
  assert.equal(kept.text, lines.join('\n'));
  assert.ok(lines.includes(line), `${line}\n${r.out}`);
  assert.equal(ask(lines), null);
  assert.ok(ask(lines.filter((l) => l !== line))?.includes(`1줄이 빠지거나 바뀜(예: ${line})`), line);
}
/** One round of the wording with the real tools: every seat proposes `edits` and every voter accepts, as in wording.test.mjs. */
function round(dir, n, edits) {
  const root = join(dir, 'wording'), at = join(root, `round-0${n}`), seats = (...names) => names.map((seat) => ({ seat, model: 'sonnet', effort: 'low' })), say = (seat, list) => writeFileAtomic(join(at, `${seat}.md`), `${JSON.stringify(list)}\nMODEL: claude-sonnet-4-5`);
  const run = (...args) => execFileSync(process.execPath, [join(import.meta.dirname, 'consensus.mjs'), ...args, '--root', root]);
  writeJson(join(root, 'seats.json'), { scope: 'full', proposers: seats('p1', 'p2', 'p3'), voters: seats('v1', 'v2', 'v3') });
  for (const p of ['p1', 'p2', 'p3']) say(p, edits.map(([from, to]) => ({ file: 'text.md', from, to, kind: '어색함', reason: '자연스럽게' })));
  run('merge', at);
  for (const v of ['v1', 'v2', 'v3']) say(v, read(dir, `wording/round-0${n}/candidates.json`).candidates.map((c) => ({ id: c.id, vote: 'accept', preferredTo: c.to[0] })));
  run('tally', at, '--apply');
}
const resultsOf = ({ out }) => Object.fromEntries([...out.matchAll(/^([a-z-]+): (통과|실패|실행 못 함|확인 못 함)/gm)].map((m) => [m[1], m[2]]));
const failedOf = (r) => Object.entries(resultsOf(r)).filter(([, v]) => v === '실패').map(([k]) => k);
const linesOf = (r, name) => r.err.split('\n').filter((l) => l.startsWith(`실패: ${name}: `)).join('\n');

const item = (dir, id, work) => change(dir, 'items.json', (v) => work(v.items.find((x) => x.id === id)));
// These three build the page again, so they cannot pass when the input or the approved content changed.
const READERS = ['combination-coverage', 'modify-rebuild', 'compare-coverage'];
const PNG = 'previews/img/V001.png';
/** [check, what is wrong, change, its message, the other checks that fail with it]. */
const BROKEN = [
  ['contracts', 'a screen without a persona and without a reason', (d) => change(d, 'assignments.json', (v) => { v.uncoveredScreens = []; }), /S05/, []],
  ['contracts', 'a phase that ended without its time', (d) => change(d, 'run.json', (v) => { delete v.phases.compare.elapsedMs; }), /compare: .*경과 시간이 없음/, ['compare-coverage']],
  ['contracts', 'a file that is not there', (d) => rmSync(join(d, 'coverage.json')), /coverage\.json/, ['aft-source', 'reports']],
  ['contracts', 'a scale that is not 2', (d) => change(d, 'run.json', (v) => { v.viewports[0].dpr = 1.75; }), /dpr/, []],
  ['input-unchanged', 'one more byte in the mock of the user', (d) => { const own = `${d}-mock.html`; copyFileSync(readRun(d).input.path, own); appendFileSync(own, ' '); updateRun(d, (r) => { r.input.path = own; }); }, /입력/, READERS],
  ['input-unchanged', 'a changed copy of the original in out/', (d) => appendFileSync(join(d, 'out/mock.html'), ' '), /out\/mock\.html/, ['aft-source', 'documents']],
  ['checkpoints', 'a third question', (d) => change(d, 'run.json', (v) => { v.checkpoints.push({ ...v.checkpoints[1], n: 3 }); }), /한 번씩/, []],
  ['checkpoints', 'asked for more input twice', (d) => change(d, 'run.json', (v) => { v.checkpoints[1].inputFollowUps = 2; }), /추가 입력/, []],
  ['checkpoints', 'a page that differs from the one that was approved', (d) => appendFileSync(join(d, 'checkpoint-2/draft.html'), ' '), /제시한 파일/, []],
  ['checkpoints', 'a proposal that changed after the approval', (d) => item(d, 'S01-1', (x) => { x.fix = ['다른 제안']; }), /승인한 내용이 승인 뒤 바뀜/, ['preview-label', ...READERS, 'reports']],
  ['checkpoints', 'a confidence that changed after the approval', (d) => change(d, 'decisions-2.json', (v) => { v.decisions[1].confidence = 0.95; }), /승인한 내용이 승인 뒤 바뀜/, READERS],
  ['preview-coverage', 'a preview without its picture', (d) => rmSync(join(d, PNG)), /V001\.png/, ['checkpoints']],
  ['preview-coverage', 'a visible change without a preview or a reason', (d) => change(d, 'previews.json', (v) => { v.entries = v.entries.filter((e) => e.id !== 'V001'); }), /S01-1/, ['checkpoints', 'compare-coverage']],
  ['wording-before-after', 'a first text that is not on the screen', (d) => item(d, 'S04-2', (x) => { x.wording[0].before = '찾기'; }), /S04-2/, ['checkpoints', ...READERS, 'reports']],
  ['preview-label', 'a preview without its label', (d) => change(d, 'checkpoint-2/manifest.json', (v) => { v.images.find((i) => i.file === 'img/V001.png').label = '개선 화면'; }), /V001/, ['checkpoints']],
  ['preview-label', 'a page without the badge', (d) => swap(d, 'checkpoint-2/draft.html', '개선 S01-2</h3><p><span class="badge new">시안</span>', '개선 S01-2</h3><p>'), /S01-2 의 배지/, ['checkpoints']],
  ['combined-set', 'an item on hold inside the combined preview', (d) => change(d, 'previews.json', (v) => { v.entries.find((e) => e.kind === 'combined').items.unshift('S01-1'); }), /모음 시안/, ['checkpoints']],
  ['combination-coverage', 'a probe that nobody replayed', (d) => change(d, 'previews/cross-probes.json', (v) => { v.probes.push({ ...v.probes[0], id: 'X02' }); }), /재생하지 않은 확인 조작/, []],
  ['combination-coverage', 'a name that two changes share and nobody judged', (d) => change(d, 'modify/supplements/4-S01-1.json', (v) => { v.edits[0].text = v.edits[0].text.replace('.badge.late {', '.badge.late, .note {'); }), /판정하지 않은 공유 식별자 후보: note S0/, ['modify-rebuild']],
  ['open-question', 'a decision below the threshold without a question', (d) => change(d, 'decisions-2.json', (v) => { v.decisions[0].openQuestion = null; }), /미달이면 반드시 적음/, ['checkpoints', 'preview-coverage', 'wording-before-after', 'preview-label', 'combined-set', ...READERS]],
  ['open-question', 'an answer that leads nowhere', (d) => change(d, 'decisions-2.json', (v) => { v.decisions[0].openQuestion.choices[0].leadsTo = 'Z'; }), /없는 선택지를 가리킴: Z/, ['checkpoints', 'preview-coverage', 'combined-set', ...READERS]],
  ['modify-rebuild', 'one letter written into the final page by hand', (d) => swap(d, 'out/modify.html', '온자리', '온자라'), /기록에서 다시 만든 결과와 다름/, ['aft-source', 'compare-coverage', 'reports', 'documents']],
  ['aft-source', 'pictures of another version of the page', (d) => change(d, 'shots/aft/index.json', (v) => { v.source.sha256 = '0'.repeat(64); }), /modify\.html/, []],
  ['compare-coverage', 'a difference that was not told', (d) => change(d, 'report.json', (v) => { v.closing.differences.shift(); }), /S01-1/, []],
  ['compare-coverage', 'an item that was not compared', (d) => change(d, 'preview-compare.json', (v) => { v.entries = v.entries.filter((e) => e.item !== 'S04-1'); }), /S04-1/, ['reports']],
  ['compare-coverage', 'a run without its last report', (d) => rmSync(join(d, 'report.json')), /finish 를 먼저 실행/, []],
  ['reports', 'a limit taken out of 01', (d) => swap(d, 'out/01-uiux-improvement.html', '실제 사용자 시험은 하지 않음', ''), /한계/, ['compare-coverage', 'documents']],
  ['privacy', 'the name of a panel person in the last report', (d) => change(d, 'report.json', (v) => { v.closing.supplements[0].why = '김보름 의견'; }), /report\.json/, ['compare-coverage']],
  ['privacy', 'a text in the observations', (d) => change(d, 'report.json', (v) => { v.observations.phases.compare.note = '제목'; }), /observations/, []],
  ['documents', 'a file that is none of the documents', (d) => writeFileSync(join(d, 'out/more.html'), ''), /more\.html/, []],
  ['documents', 'a document that is not there', (d) => rmSync(join(d, 'out/mirror.html')), /mirror\.html/, []],
  ['documents', 'no briefing', (d) => rmSync(join(d, 'out/presentational.html')), /presentational\.html/, []],
  ['documents', 'one letter of the briefing written by hand', (d) => swap(d, 'out/presentational.html', '정렬 단추는 그대로임', '정렬 단추도 그대로임'), /2번째 장\(S01 목록\): 글이나 항목, 상자의 수가 briefing\/S01\.json 의 2번째 장과 다름/, []],
  ['documents', 'an improved page of before in the briefing', (d) => { const path = join(d, 'out/presentational.html'), html = readFileSync(path, 'utf8'), data = dataOf(html); data.pages.modify = data.pages.modify.replace('이름으로 찾음', '이름으로 찾기'); writeFileSync(path, html.replace(/(id="data">)[^]*?(<\/script>)/, (_, open, close) => open + jsonText(data) + close)); }, /브리핑에 든 개선제안본 문서가 out\/modify\.html 과 다름/, []],
  ['privacy', 'the name of a panel person on a slide', (d) => swap(d, 'out/presentational.html', '무엇을 기준으로 정렬하는지는 아직 화면에 나오지 않음', '김보름 의견'), /out\/presentational\.html: P0\d 의 이름/, ['documents']],
];
const BROKEN_LIVE = [
  ['rerender', 'a mark that is gone after coming back', (d) => swap(d, 'out/modify.html', TIP, `\${window.shown ? '' : (window.shown = 1, '${TIP}')}`), /S04:a .*사라짐/],
  ['rerender', 'a console error on the second drawing', (d) => swap(d, 'out/modify.html', TIP, `${TIP}\${(window.drawn = (window.drawn ?? 0) + 1) > 1 ? (console.error('다시 그림'), '') : ''}`), /S04:a .*새 콘솔 오류/],
  ['rerender', 'a title that the mock writes over', (d) => swap(d, 'out/modify.html', '온자리 업무실 (개선안)`', '온자리 업무실`'), /S04:a .*제목이 '\(개선안\)' 으로 끝나지 않음/],
  ['viewer-live', 'a comparison whose right side does not follow', (d) => swap(d, 'out/mirror.html', 'let sync = true', 'let sync = false'), /개선 화면에 없는 요소/],
  ['viewer-live', 'a damaged document in the final file', (d) => { const path = join(d, 'out/reviews.html'), text = readFileSync(path, 'utf8'), at = text.lastIndexOf('H4sI'); writeFileSync(path, `${text.slice(0, at)}AAAA${text.slice(at + 4)}`); }, /문서가 열리지 않음/],
];

/** One check alone, on a run whose files do not fit together any more. */
async function only(name, runDir) {
  const notes = [], unchecked = [];
  return { problems: (await CHECKS.find((c) => c.name === name).run({ runDir, notes, unchecked })).join('\n'), notes: notes.join('\n'), unchecked };
}
/** Changes both pages inside the comparison, at places that are there once: [[from, to]]. */
function editSides(dir, parts) {
  const path = join(dir, 'out/mirror.html');
  writeFileSync(path, readFileSync(path, 'utf8').replace(/(<script type="application\/json" id="data">)(.*?)(<\/script>)/s, (_, open, text, close) => {
    const data = JSON.parse(text);
    for (const side of ['left', 'right']) for (const [from, to] of parts) { assert.equal(data[side].split(from).length, 2, from); data[side] = data[side].replace(from, () => to); }
    return open + jsonText(data) + close;
  }));
}
/** A mock with a slow clock and a count of seconds. The captures have the first value of both. */
function addClock(dir) {
  const at = readRun(dir).clock.startAt, parts = [['<script>\n', '<p id="now"></p><p id="count"></p>\n<script>\n'], ['\nrender();\n</script>', "\nrender();\nlet passed = 0;\nconst clock = () => { document.getElementById('now').textContent = new Date().toISOString(); }, count = () => { document.getElementById('count').textContent = `${passed++}초 지남`; };\nclock();\ncount();\nsetInterval(clock, 4000);\nsetInterval(count, 1000);\n</script>"]];
  editSides(dir, parts);
  for (const f of ['elements.json', 'shots/aft/elements.json']) change(dir, f, (v) => {
    for (const { screen, state } of [...v.items].filter((e, i, all) => !e.probe && all.findIndex((x) => x.screen === e.screen && x.state === e.state && !x.probe) === i)) {
      for (const [selector, text] of [['#now', new Date(at).toISOString()], ['#count', '0초 지남']]) v.items.push({ ...v.items[0], screen, state, probe: null, visible: true, rect: { x: 0, y: 0, w: 1, h: 1 }, selector, text });
    }
  });
}
/** A mock that saves `saved` ms after the click and shows the notes `drawn` ms after they were asked for. Only S05 is left in the plan. */
function answerLate(dir, saved = 1000, drawn = 5000) {
  editSides(dir, [["  addNote(`${name} 자료를 담음`);\n  toast('담았습니다');", `  setTimeout(() => { addNote(\`\${name} 자료를 담음\`); toast('담았습니다'); }, ${saved});`], ["layer.innerHTML = ''; render(); });", `layer.innerHTML = ''; render(); if (route() === 'notes') { const drawn = view.innerHTML; view.innerHTML = ''; setTimeout(() => { view.innerHTML = drawn; }, ${drawn}); } });`], ['}, 4000);', '}, 60000);']]);
  change(dir, 'screen-plan.json', (v) => { v.screens = v.screens.filter((s) => s.id === 'S05'); });
}
/** The steps of S05:kept with `wait` after the click, and what shows that the notes are there. */
const waiting = (dir, wait, ready = '[data-drop]') => change(dir, 'screen-plan.json', (v) => { const [s] = v.screens[0].states; s.steps = s.steps.filter((x) => x.do !== 'wait'); if (wait) s.steps.splice(2, 0, { do: 'wait', ...wait }); s.ready = ready && { selector: ready }; });
/** Two states that can be entered once: the button is gone after it was pressed. S04:done starts with its address, S01:done on the start screen. */
function addOnce(dir) {
  const later = '<button class="btn btn-small" data-later="${task.id}">미루기</button>', keep = '<button class="btn btn-small" data-keep="${f.id}">담기</button>';
  for (const f of ['out/mock.html', 'out/modify.html']) { swap(dir, f, later, `\${task.due === '다음 주' ? '' : \`${later}\`}`); swap(dir, f, keep, `\${state.notes.length ? '' : \`${keep}\`}`); }
  const press = (selector) => ({ do: 'click', selector });
  change(dir, 'screen-plan.json', (v) => { for (const [id, steps] of [['S01', [press('[data-later="t1"]')]], ['S04', [{ do: 'goto', value: '#/files' }, press('[data-keep="f1"]')]]]) { const { states } = v.screens.find((s) => s.id === id); states.push({ ...states[0], key: 'done', steps }); } });
  for (const f of ['elements.json', 'shots/aft/elements.json']) change(dir, f, (v) => { v.items.push(...v.items.filter((e) => e.state === 'a' && !e.probe && e.visible).map((e) => ({ ...e, state: 'done', item: `${e.screen}-1` }))); });
}
/** One more state of S01, after a press that the page keeps, entered by `first`. `work` changes both pages before. */
function addKept(dir, button, work, first = { do: 'click', selector: '[data-nav="tasks"]' }) {
  for (const f of ['out/mock.html', 'out/modify.html']) work((from, to) => swap(dir, f, from, to));
  change(dir, 'screen-plan.json', (v) => { const { states } = v.screens.find((s) => s.id === 'S01'); states.push({ ...states[0], key: 'kept', steps: [first, { do: 'click', selector: button }] }); });
  for (const f of ['elements.json', 'shots/aft/elements.json']) change(dir, f, (v) => { v.items.push(...v.items.filter((e) => e.screen === 'S01' && e.state === 'a' && !e.probe && e.visible).map((e) => ({ ...e, state: 'kept', item: 'S01-1' }))); });
}
/** The button of the first task is gone after it was pressed, and the task stays as it is. */
const once = (put) => put('<button class="btn btn-small" data-later="${task.id}">미루기</button>', '${task.due === \'다음 주\' ? \'\' : `<button class="btn btn-small" data-later="${task.id}">미루기</button>`}');
/** The first state of S01 is the start screen: nothing leads to it. */
const startEmpty = (dir) => change(dir, 'screen-plan.json', (v) => { const [s] = v.screens; s.states = [s.states[0]]; s.states[0].steps = []; });
const oneScreen = (dir) => { startEmpty(dir); change(dir, 'screen-plan.json', (v) => { v.screens.length = 1; }); };
/** The address without a hash changes nothing, so only the menu leads back to the start screen. */
const menuOnly = (dir) => { for (const f of ['out/mock.html', 'out/modify.html']) swap(dir, f, "'hashchange', () => { ", "'hashchange', () => { if (location.hash.length < 2) return; "); };
const HEAD_NOTE = '<p class="note" style="margin-top:0">${today}</p>';
const markOnce = (dir) => swap(dir, 'out/modify.html', HEAD_NOTE, HEAD_NOTE + "${(window.drawn = (window.drawn ?? 0) + 1) > 1 ? '' : '<i data-mx-item=\"S01-1\">새 안내</i>'}");
const badTitle = (dir) => swap(dir, 'out/modify.html', '온자리 업무실 (개선안)`', '온자리 업무실`');

test('a failed check wins over one that did not run, and one that did not run is never a pass', () => {
  const of = (...list) => exitCodeOf(list.map((result) => ({ result })));
  assert.deepEqual([of('passed', 'passed'), of('passed', 'not-run'), of('not-run', 'failed'), of('failed', 'passed'), of('passed', 'unchecked')], [0, 2, 1, 1, 0]);
  assert.deepEqual(CHECKS.map((c) => c.name), NAMES);
});

test('unknown arguments and a missing folder stop both commands', async () => {
  for (const argv of [['verify-run'], ['verify-run', 'a', 'b'], ['verify-run', 'nowhere'], ['verify-run', 'a', '--skip', 'privacy'], ['finish', 'a'], ['finish', '--force'], ['finish', '--run', 'nowhere']]) {
    const r = await pf(import.meta.dirname, ...argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.notEqual(r.err, '', argv.join(' '));
  }
});

/** A list of seats without addresses: a script hides and shows its two screens, a select filters it, and a dialog lies over it. */
const SEATS = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>예약</title><style>#done { display: none; }</style></head><body>
<section id="list"><select id="floor"><option value="">모든 층</option><option value="2">2층</option><option value="3">3층</option></select><div id="seats"></div></section>
<section id="done"><h2>처리함</h2><button id="again">처음으로</button></section>
<dialog id="book"><h2>예약 창</h2><button id="ok">확인</button><button id="close">확인 안 함</button></dialog>
<script>
const $ = (id) => document.getElementById(id), draw = () => { $('seats').innerHTML = [['A1', '2'], ['A2', '2'], ['B1', '3']].filter(([, f]) => !$('floor').value || f === $('floor').value).map(([id, f]) => '<p>' + f + '층 ' + id + ' <button data-seat="' + id + '">선택</button></p>').join(''); };
const show = (list, done) => { $('list').style.display = list; $('done').style.display = done; };
$('floor').onchange = draw; $('seats').onclick = (e) => { if (e.target.dataset.seat) $('book').showModal(); }; $('close').onclick = () => $('book').close();
$('ok').onclick = () => { $('book').close(); show('none', 'block'); }; $('again').onclick = () => show('block', 'none');
draw();
</script></body></html>`;
/** A run with only what rerender reads. `edits` change the improved page, `more` the run, and `own` is how it shows S01:full. */
async function seatRun(edits, { own = {}, more = () => {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pf-seats-')), at = (screen, state, selector, text) => ({ screen, state, probe: null, visible: true, selector, text, item: null, rect: { x: 0, y: 0, w: 1, h: 1 } });
  const press = (selector) => ({ do: 'click', selector }), state = (key, ...steps) => ({ key, caption: key, steps, ready: null }), screens = [{ id: 'S01', viewport: 'desktop', states: [state('floor3', { do: 'fill', selector: '#floor', value: '3' }), state('full', press('[data-seat="A2"]'))] }, { id: 'S02', viewport: 'desktop', states: [state('done', press('[data-seat="A1"]'), press('#ok'))] }];
  const items = [at('S01', 'floor3', '#seats > p', '3층 B1'), at('S01', 'full', '#book > h2', '예약 창'), at('S02', 'done', '#done > h2', '처리함')], improved = [['<title>예약', '<title>예약 (개선안)'], ...edits].reduce((s, [from, to]) => { assert.equal(s.split(from).length, 2, from); return s.replace(from, () => to); }, SEATS);
  for (const d of ['out', 'shots/cur', 'shots/aft']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'out/mock.html'), SEATS);
  writeFileSync(join(dir, 'out/modify.html'), improved);
  const files = { 'run.json': { schemaVersion: 1, viewports: [{ id: 'desktop', w: 900, h: 700, dpr: 2, mobile: false, touch: false }], clock: { startAt: '2026-01-02T03:04:05.000Z', timezone: 'Asia/Seoul' }, randomSeed: 'aa' }, 'screen-plan.json': { screens }, 'elements.json': { items, unstable: [] }, 'shots/aft/elements.json': { items }, 'shots/cur/index.json': { states: [] },
    'after-plan.json': { states: [{ screen: 'S01', key: 'full', aftSteps: [], aftReady: null, ...own }] }, 'approval-2.json': { approvedItems: [{ item: 'S01-1' }, { item: 'S01-2' }] },
    'items.json': { items: [{ id: 'S01-1', screen: 'S01', state: 'floor3', wording: [] }, { id: 'S01-2', screen: 'S01', state: 'full', wording: [{ selector: '#close', before: '확인 안 함', after: '닫기' }] }] } };
  for (const [name, value] of Object.entries(files)) writeJson(join(dir, name), value);
  more(dir);
  try { return await only('rerender', dir); } finally { removeTree(dir); }
}

describe('rerender on two screens that a script hides and shows', { skip: SKIP }, () => {
  const MARK = ["'<p>' + f", "'<p data-mx-item=\"S01-1\">' + f"], CLOSE = ['확인 안 함', '닫기'], FULL = ["if (e.target.dataset.seat)", "if (e.target.dataset.seat && e.target.dataset.seat !== 'A2')"];
  test('it comes back to a filtered list and to a dialog whose button got the approved name', SLOW, async () => {
    const r = await seatRun([MARK, CLOSE]);
    assert.deepEqual([r.problems, r.unchecked, r.notes], ['', [], '다시 그린 뒤를 확인한 상태 2개']);
  });
  test('it leaves a dialog that is a screen of its own by the button that closes it, and the list by the screen behind its three states', SLOW, async () => {
    const press = (selector) => ({ do: 'click', selector }), state = (key, ...steps) => ({ key, caption: key, steps, ready: null }), at = (screen, key, selector, text) => ({ screen, state: key, probe: null, visible: true, selector, text, item: null, rect: { x: 0, y: 0, w: 1, h: 1 } }), seats = ['A1', 'A2', 'B1'];
    const more = (dir) => {
      writeJson(join(dir, 'screen-plan.json'), { screens: [{ id: 'S01', viewport: 'desktop', states: [state('a')] }, { id: 'S02', viewport: 'desktop', states: seats.map((id) => state(id, press(`[data-seat="${id}"]`))) }, { id: 'S03', viewport: 'desktop', states: [state('done', press('[data-seat="A1"]'), press('#ok'))] }] });
      const items = [at('S01', 'a', '#seats > p', '2층 A1'), ...seats.map((id) => at('S02', id, '#book > h2', '예약 창')), at('S03', 'done', '#done > h2', '처리함')];
      for (const f of ['elements.json', 'shots/aft/elements.json']) change(dir, f, (v) => { v.items = items; });
      change(dir, 'after-plan.json', (v) => { v.states = []; });
      change(dir, 'items.json', (v) => { v.items = [['S01', 'a'], ['S02', 'A2']].map(([screen, key], i) => ({ id: `S01-${i + 1}`, screen, state: key, wording: [] })); });
    };
    const r = await seatRun([MARK], { more });
    assert.deepEqual([r.problems, r.unchecked, r.notes], ['', [], '다시 그린 뒤를 확인한 상태 2개']);
  });
  test('it sees there that a mark is gone', SLOW, async () => {
    const r = await seatRun([["'<p>' + f", "'<p' + ((window.drawn = (window.drawn ?? 0) + 1) > 6 ? '' : ' data-mx-item=\"S01-1\"') + '>' + f"], CLOSE]);
    assert.match(r.problems, /S01:floor3 에서 다른 화면에 다녀온 뒤 표시가 사라짐: S01-1/);
  });
  test('a name that nobody approved is another button', SLOW, async () => {
    const r = await seatRun([MARK, ['확인 안 함', '나가기']]);
    assert.deepEqual([r.problems, r.unchecked], ['', ['S01:full: 나가는 메뉴가 바뀜: 확인 안 함. 개선본에서 다녀오는 동작을 정하지 못함']]);
  });
  test('an approved change that shows the state without its dialog leaves out what closed it, and no other state does', SLOW, async () => {
    const good = await seatRun([MARK, FULL], { own: { aftReady: { selector: '#seats' } } });
    assert.deepEqual([good.problems, good.unchecked, good.notes], ['', [], '다시 그린 뒤를 확인한 상태 2개']);
    assert.match((await seatRun([MARK, FULL])).problems, /^S01:full 에서 다른 화면에 다녀오지 못함\. 보이지 않는 요소: #close/);
  });
});

describe('on a complete run', { skip: SKIP }, () => {
  let space, done, finished;
  before(async () => {
    space = await openComplete();
    done = space.copy();
    finished = await pf(done, 'finish');
  }, SLOW);
  after(() => space?.close());

  // these two look at the whole process, so nothing runs beside them
  test('the line of a check is said when it ends, not when all have ended', async () => {
    const dir = space.copy(done), said = [], was = CHECKS.map((c) => c.run);
    CHECKS.forEach((c, i) => { c.run = async () => { said.push(`start ${c.name}`); return i === 1 ? ['시험'] : []; }; });
    try { await runChecks(dir, (l) => said.push(l)); } finally { CHECKS.forEach((c, i) => { c.run = was[i]; }); }
    assert.deepEqual(said.map((l) => l.split(':')[0]), NAMES.flatMap((n) => [`start ${n}`, n]));
    assert.match(said[3], /^input-unchanged: 실패 1건\. \d+\.\d초$/);
    space.drop(dir);
  });

  test('a check in the browser whose second file is missing fails and leaves no server open', async () => {
    // a closed server leaves the list a moment later
    const open = async () => { await sleep(200); return process.getActiveResourcesInfo().filter((r) => r === 'TCPServerWrap').length; };
    for (const [name, file] of [['rerender', 'modify.html'], ['viewer-live', 'reviews.html']]) {
      const dir = space.copy(done), was = await open();
      rmSync(join(dir, 'out', file));
      await assert.rejects(only(name, dir), new RegExp(file));
      assert.equal(await open(), was, name);
      space.drop(dir);
    }
  });

  describe('each on a copy of its own', { concurrency: 3 }, () => {
    test('finish passes all checks, writes report.json and closes the run', () => {
      assert.equal(finished.code, 0, finished.err);
      assert.deepEqual(resultsOf(finished), Object.fromEntries(NAMES.map((n) => [n, '통과'])));
      const report = read(done, 'report.json');
      assert.equal(report.result, 'passed');
      assert.deepEqual(report.checks.map((c) => c.name), NAMES);
      assert.equal(readRun(done).phases.finish.status, 'done');
    });

    test('the closing data hold what the user has to be told', () => {
      const { closing, observations } = read(done, 'report.json');
      assert.equal(closing.testAnswer, true);
      assert.equal(closing.differences.length, 3);
      assert.match(closing.differences.join('\n'), /S01-1 의도한 차이.*color/);
      assert.deepEqual(closing.supplements, [{ seq: 4, item: 'S01-1', reason: 'accessibility', why: '보완 4', evidence: ['지난 일이 더 잘 읽힘'] }]);
      assert.deepEqual([closing.withoutPreview, closing.unchecked, closing.unseenCombination], [[], [], true]);
      assert.ok(closing.limits.includes('누르지 않은 요소: S01 삭제: 되돌릴 수 없음'), closing.limits.join('\n'));
      assert.ok(closing.limits.every((l) => l !== '맨 위로' && !/[<&]/.test(l)));
      assert.ok(closing.steps.find((s) => s.name === 'proposal').elapsedMs > 0 && !closing.steps.some((s) => s.name === 'finish'));
      assert.equal(observations.previews.ready, 6);
      for (const line of [...closing.limits, '시험용 응답', 'proposal ']) assert.ok(finished.out.includes(line), line);
    });

    test('an approval that only the path was told for stands in the record, in the last message and in the limits of 01', () => {
      assert.equal(read(done, 'approval-2.json').opened, 'path-only');
      const line = /확인 2의 제시본을 브라우저로 열지 못하고 경로만 알린 채 승인받음/;
      assert.match(copiedOf(finished).join('\n'), line);
      assert.match(readFileSync(join(done, 'out/01-uiux-improvement.html'), 'utf8').split('<h2 id="limits">')[1], line);
    });

    test('pictures that nobody looked at before the approval stand in the record, in the last message and in the limits of 01', () => {
      const { look } = read(done, 'approval-2.json'), line = /시안 그림 \d+장을 사용자에게 보이기 전에 아무도 보지 않음/;
      assert.ok(look.pictures > 0 && look.unseen === look.pictures, JSON.stringify(look));
      assert.match(copiedOf(finished).join('\n'), line);
      assert.match(readFileSync(join(done, 'out/01-uiux-improvement.html'), 'utf8').split('<h2 id="limits">')[1], line);
    });

    test('the last message names the files, every item with its status and reason, and the data set, in the words of 01', () => {
      const { items } = read(done, 'items.json'), { source } = read(done, 'panel.json'), { out } = finished, last = out.slice(/\n검사 \d+개: [^\n]*/.exec(out).index + 1);
      for (const f of ['reviews.html', 'mirror.html', '01-uiux-improvement.html', '02-persona-feedback.html', 'modify.html', 'mock.html', 'presentational.html']) assert.equal(copiedOf(finished).slice(1, FILE_LINES).filter((l) => l.endsWith(`: ${join(done, 'out', f)}`)).length, 1, f);
      assert.match(last, /\n구현 항목 5건\n(?: {2}.*\n)*? {2}S01-1 개선 S01-1\n/);
      assert.match(last, /\n하지 않음 항목 \d건\n(?: {2}.*\n)*? {2}S01-2 개선 S01-2\. 사용자가 거절\. 권고는 .*\n/);
      for (const x of items) assert.equal(last.split(`\n  ${x.id} ${x.title}`).length, 2, x.id);
      const page = readFileSync(join(done, 'out', '02-persona-feedback.html'), 'utf8');
      for (const v of [source.dataset, source.revision, source.license, source.attribution, source.url, source.licenseUrl, source.changes, ...source.notices, ...source.caveats, '원천: 네트워크, 전체 100행']) {
        assert.ok(last.includes(v), v);
        assert.ok(page.includes(v), `02 ${v}`);
      }
      // the lines to copy are the very end of the output, the license last
      assert.match(out, /\n답의 첫머리: [^\n]*통째로 먼저 붙인 뒤[^\n]*\n결과 보고에 그대로 옮길 줄\n/);
      const copied = copiedOf(finished), told = copied.indexOf('합성 의견은 가설이고 실제 사용자 조사가 아님'), made = madeLines(done), { signals, closing } = read(done, 'report.json');
      assert.deepEqual(copied.slice(told - made.length, told), made, 'who wrote the opinions and what became of them, as counted');
      assert.equal(copied[0], '결과 파일');
      const unusual = copied.slice(FILE_LINES, told - made.length);
      assert.deepEqual(unusual.slice(0, 2), ['시험용 응답으로 진행한 실행. 사용자가 승인한 결과가 아님', '확인 2의 제시본을 브라우저로 열지 못하고 경로만 알린 채 승인받음']);
      assert.match(unusual[2], /^시안 그림 \d+장을 [^\n]*아무도 보지 않음/);
      assert.equal(unusual.at(-1), `평소와 다른 값: ${signals.join(', ')}`);
      assert.deepEqual(copied.slice(-3), sourceLines(source).slice(0, 3));
      assert.equal(copied.length, FILE_LINES + unusual.length + made.length + 1 + sourceLines(source).length);
      // every limit is told once: whole in the lines to copy, or further up with its reason
      for (const l of closing.limits) assert.equal(out.split(`\n  ${l}\n`).length, 2, l);
      // what the comparison calls by selector and property is told as 01 tells it
      const raw = read(done, 'report.json').closing.differences.find((l) => l.startsWith('S01-1 의도한 차이'));
      assert.match(raw, /span:nth-of-type.* 의 color: rgb/);
      assert.match(last, /\n시안과 다른 점이 있는 항목 \d건\n(?: {2}.*\n)*? {2}S01-1 의도한 차이\. .*지난 일이 더 잘 읽힘.*글자색/);
      assert.match(last, /\n승인 뒤 더한 보완 \d건\n(?: {2}.*\n)*? {2}S01-1 .*보완 4/);
      assert.doesNotMatch(last, /nth-of-type|\bcolor:|S0\d[:]\w/);
      assert.equal(last.split('보지 못한 조합').length, 2, 'told once');
      assert.ok(copied.some((l) => l.startsWith('보지 못한 조합: 권고와 다르게 정해')), copied.join('\n'));
      for (const l of [/^확인한 화면 폭: /, /^시안과 비교한 결과: /, /^누르지 않은 요소 \d+건: S01/]) assert.equal(copied.filter((x) => l.test(x)).length, 1, l);
      assert.doesNotMatch(copied.join('\n'), /확인 조작 \d+개 가운데|되돌릴 수 없음/, 'nothing is missing there, and the reasons stay further up');
    });

    test('a page that moves by path is said to need a web server in the lines to copy, once', async () => {
      const dir = space.copy(done), said = (out) => out.split('웹 서버에 올려 열어야 함').length - 1;
      assert.equal(said(finished.out), 0);
      change(dir, 'preflight.json', (v) => { v.routing = 'history-path'; });
      for (const command of [['report'], ['mirror'], ['briefing', 'build'], ['reviews']]) assert.equal((await pf(dir, ...command)).code, 0, command.join(' '));
      const r = await without(dir, 'finish');
      assert.equal(r.code, 2, r.err);
      assert.ok(copiedOf(r).some((l) => /^mock\.html 과 modify\.html 은 주소의 경로로 화면을 옮김\. .*웹 서버에 올려 열어야 함/.test(l)), r.out);
      assert.equal(said(r.out), 1);
      space.drop(dir);
    });

    test('a combination that nobody saw is told only when there were pictures of one, and a picture-only difference has its own count', () => {
      const dir = space.copy(done), observed = observationsOf(done), signals = (compare) => signalsOf({ ...observed, phases: { ...observed.phases, compare } });
      change(dir, 'previews.json', (v) => { v.entries = v.entries.filter((e) => e.kind !== 'combined'); });
      assert.deepEqual([done, dir].map((d) => closingOf(d).unseenCombination), [true, false]);
      assert.deepEqual(signals({ mismatch: 0, pictureOnly: 2 }).filter((l) => /다른 항목/.test(l)), ['그림만 다른 항목 2건']);
      assert.deepEqual(signals({ mismatch: 1, pictureOnly: 0 }).filter((l) => /다른 항목/.test(l)), ['시안과 다른 항목 1건']);
      space.drop(dir);
    });

    test('items without a preview and places that nobody looked at are told', async () => {
      const dir = space.copy(done);
      change(dir, 'approval-2.json', (v) => { v.approvedWithoutPreview = ['S01-3']; });
      change(dir, 'modify/approved-check.json', (v) => { v.combination.statesSkipped = [{ screen: 'S05', state: 'kept' }]; v.combination.probesSkipped = [{ id: 'X01', reason: '상한' }]; });
      change(dir, 'preview-compare.json', (v) => { v.skipped = [{ screen: 'S04', state: 'a', probe: null, reason: '들어가지 못함' }]; });
      const closing = closingOf(dir);
      assert.deepEqual(closing.withoutPreview, ['S01-3']);
      assert.deepEqual(closing.unchecked, ['상태 S05:kept', '확인 조작 X01: 상한', 'S04:a: 들어가지 못함']);
      const page = join(dir, 'out/01-uiux-improvement.html'), html = readFileSync(page, 'utf8');
      writeFileSync(page, html.replace('<td>구현</td>', '<td>미해소</td>').replace(/확인 조작 (\d+)개 가운데 \1개가/, '확인 조작 $1개 가운데 0개가'));
      const r = await alone(dir, ['finish'], { ...NO_BROWSER, ...IN_SESSION });
      assert.equal(r.code, 1);
      const { caption } = read(dir, 'screen-plan.json').screens.find((s) => s.id === 'S05').states.find((s) => s.key === 'kept');
      assert.match(r.out, /시안 없이 승인한 항목 1건\n {2}S01-3 개선 S01-3\n/);
      assert.ok(r.out.includes(`조합 미점검 3건\n  상태 S05 ${caption}\n`), r.out);
      assert.match(r.out, /평소와 다른 값[^]*시안 없이 승인 1건/);
      heldBack(dir, r, '조합 미점검 3건: S05, 확인 조작 X01, S04');
      for (const start of ['보지 못한 조합: ', '미해소 항목 1건: S01-1', '확인 조작 ']) heldBack(dir, r, copiedOf(r).find((l) => l.startsWith(start)));
      assert.equal(copiedOf(r).filter((l) => l.includes('조합 미점검')).length, 1, 'not among the unusual values too');
      space.drop(dir);
    });

    test('numbers out of the ordinary are named, ordinary ones are not', () => {
      const quiet = { ...observationsOf(done), itemsInCombos: 0 };
      assert.deepEqual(signalsOf(quiet), []);
      const of = (more) => signalsOf({ ...quiet, ...more }).join();
      assert.match(of({ phases: { ...quiet.phases, previews: { ...quiet.phases.previews, elapsedMs: 31 * 60000 } } }), /시안 제작 31분/);
      assert.match(of({ phases: { ...quiet.phases, compare: { ...quiet.phases.compare, mismatch: 1 } } }), /시안과 다른 항목 1건/);
      assert.match(of({ checkpoints: [] }), /확인 0회/);
      assert.match(of({ supplements: { conflict: 1 } }), /보완 1건/);
      assert.match(of({ candidates: 10, unrelatedCandidates: 9 }), /10건 가운데 9건/);
      assert.equal(of({ candidates: 10, unrelatedCandidates: 8 }), '');
      // both phases ask the data source, so their numbers count together
      const network = (candidates, panel) => of({ phases: { ...quiet.phases, candidates, panel } });
      assert.match(network({ status429: 1, transferredMB: 60 }, { status429: 3, transferredMB: 41 }), /요청이 많다고 거절된 횟수 4회,.*전송량 101MB/);
      assert.equal(network({ status429: 1, transferredMB: 60 }, { status429: 2, transferredMB: 40 }), '');
    });

    test('verify-run names all checks and changes nothing', SLOW, async () => {
      const dir = space.copy(done), was = hashPath(dir), r = await pf(dir, 'verify-run', dir);
      assert.equal(r.code, 0, r.err);
      assert.deepEqual(resultsOf(r), Object.fromEntries(NAMES.map((n) => [n, '통과'])));
      assert.equal(hashPath(dir), was);
      // one line for each check with its time, and one for each state of the slow checks before the line of the check
      const lines = r.out.trimEnd().split('\n'), of = (name) => lines.findIndex((l) => new RegExp(`^${name}: 통과\\. \\d+\\.\\d초`).test(l));
      assert.deepEqual(NAMES.map(of).filter((i) => i < 0), []);
      assert.deepEqual(NAMES.map(of), NAMES.map(of).sort((a, b) => a - b));
      const states = lines.map((l, i) => [i, /^ {2}(다시 그린 뒤|대조) \d+\/\d+ S\d\d[:]\w+: 확인함\. \d+\.\d초$/.exec(l)?.[1]]).filter(([, name]) => name);
      assert.ok(states.some(([i, name]) => name === '다시 그린 뒤' && i < of('rerender')) && states.some(([i, name]) => name === '대조' && i > of('rerender') && i < of('viewer-live')), r.out);
      space.drop(dir);
    });

    test('without a browser the last two are told as not run, and the run stays open until they pass', SLOW, async () => {
      const dir = space.copy(), r = await without(dir, 'finish');
      assert.equal(r.code, 2, r.err);
      assert.deepEqual(resultsOf(r), Object.fromEntries(NAMES.map((n) => [n, n === 'rerender' || n === 'viewer-live' ? '실행 못 함' : '통과'])));
      assert.equal(read(dir, 'report.json').result, 'not-run');
      assert.equal(readRun(dir).phases.finish.status, 'failed');
      assert.equal((await without(dir, 'verify-run', dir)).code, 2);
      const again = await pf(dir, 'finish');
      assert.equal(again.code, 0, again.err);
      assert.equal(readRun(dir).phases.finish.status, 'done');
      space.drop(dir);
    });

    test('finish on a run that the user stopped says so', async () => {
      const dir = space.copy();
      change(dir, 'approval-2.json', (v) => { v.answer = 'stopped'; });
      rmSync(join(dir, 'preview-compare.json'));
      const r = await without(dir, 'finish');
      assert.equal(r.code, 1);
      assert.match(r.err, /확인 2 에서 사용자가 중단함/);
      space.drop(dir);
    });

    test('finish with a failed check says so, keeps the report and leaves the run open', async () => {
      const dir = space.copy();
      writeFileSync(join(dir, 'out/more.html'), '');
      const r = await without(dir, 'finish');
      assert.equal(r.code, 1);
      assert.match(linesOf(r, 'documents'), /more\.html/);
      assert.equal(read(dir, 'report.json').result, 'failed');
      assert.match(readRun(dir).phases.finish.note, /documents/);
      space.drop(dir);
    });

    for (const [check, what, breakIt, message, others] of BROKEN) test(`${check} fails: ${what}`, async () => {
      const dir = space.copy(done);
      breakIt(dir);
      const r = await without(dir, 'verify-run', dir);
      assert.equal(r.code, 1);
      assert.match(linesOf(r, check), message);
      assert.deepEqual(failedOf(r), NAMES.filter((n) => n === check || others.includes(n)), r.err);
      space.drop(dir);
    });

    for (const [check, what, breakIt, message] of BROKEN_LIVE) test(`${check} fails: ${what}`, SLOW, async () => {
      const dir = space.copy(done);
      breakIt(dir);
      const r = await pf(dir, 'verify-run', dir);
      assert.equal(r.code, 1);
      assert.match(linesOf(r, check), message);
      space.drop(dir);
    });

    test('viewer-live passes on a mock with a clock and a countdown, and still fails there when the right side does not follow', SLOW, async () => {
      const dir = space.copy(done);
      addClock(dir);
      const good = await only('viewer-live', dir);
      assert.equal(good.problems, '');
      assert.match(good.notes, /확인한 상태 3개/);
      swap(dir, 'out/mirror.html', 'let sync = true', 'let sync = false');
      const { problems } = await only('viewer-live', dir);
      assert.match(problems, /개선 화면에 없는 요소/);
      assert.doesNotMatch(problems, /현재 화면에 없는 요소|#now|#count/);
      space.drop(dir);
    });

    test('viewer-live waits as the plan says: after a step and for the last screen', SLOW, async () => {
      const HOUR = 3600000, late = (...times) => { const dir = space.copy(done); answerLate(dir, ...times); return dir; };
      const look = async (dir, ...plan) => { waiting(dir, ...plan); return (await only('viewer-live', dir)).problems; };
      const dir = late(), unsaved = late(HOUR), undrawn = late(1000, HOUR); // an hour: too late on a slow computer as well
      assert.equal(await look(dir, { value: '1500' }), '');
      assert.equal(await look(dir, { selector: '.toast' }), '');
      assert.match(await look(unsaved, null), /현재 화면에 준비를 나타내는 요소가 보이지 않음: \[data-drop\]/); // left before it was saved
      assert.match(await look(undrawn, { value: '1500' }, null), /현재 화면에 없는 요소/); // read before it was drawn
      swap(dir, 'out/mirror.html', 'let sync = true', 'let sync = false');
      assert.match(await look(dir, { value: '1500' }), /^대조에서 S05:kept 에 들어간 뒤 개선 화면에 준비를 나타내는 요소가 보이지 않음/);
      for (const d of [dir, unsaved, undrawn]) space.drop(d);
    });

    test('what the approved set changed beside the items, and a mark that nobody can judge, are in 01 and in the last message', SLOW, async () => {
      const dir = space.copy(), nav = edit('data-nav="settings">설정<', 'data-nav="settings">환경<', 'html');
      change(dir, 'modify/supplements/2-S01-4.json', (r) => { r.edits.push(nav); });
      record(dir, 5, 'S01-1', 'state-work', [edit('<div class="empty">기록 없음</div>', '<div class="empty">기록 없음 <b data-mx-item="S01-1">0건</b></div>', 'template')]);
      await goOn(dir);
      const beside = read(dir, 'preview-compare.json').sideEffects.filter((d) => d.property === 'text');
      assert.ok(beside.length > 1 && beside.every((d) => d.pair === 'preview-approved' && d.before === '설정' && d.after === '환경' && d.verdict === 'expected' && d.review.evidence === '함께 적용한 모습이 맞음'), JSON.stringify(beside));
      const r = await pf(dir, 'finish'), page = readFileSync(join(dir, 'out/01-uiux-improvement.html'), 'utf8'), { closing } = read(dir, 'report.json');
      assert.equal(r.code, 0, r.err);
      const told = closing.limits.find((l) => l.startsWith('항목의 대상 밖에서 달라진 곳: ') && l.includes('설정 에서 환경'));
      assert.match(told ?? closing.limits.join('\n'), /함께 적용한 모습이 맞음\. 같은 차이가 다른 \d+곳에도 있음$/);
      assert.ok(closing.differences.some((l) => l.includes('설정 에서 환경')), closing.differences.join('\n'));
      assert.ok(closing.limits.includes('새로 더한 요소인지 있던 요소인지 확인 못 함: S01-1: 0건'), closing.limits.join('\n'));
      for (const text of [told, 'S01-1: 0건']) assert.ok(r.out.includes(text), r.out);
      assert.ok(page.includes('설정 에서 환경'));
      change(dir, 'preview-compare.json', (v) => { v.sideEffects = v.sideEffects.filter((d) => d.property !== 'text'); });
      assert.match(linesOf(await without(dir, 'verify-run', dir), 'compare-coverage'), /기록하지 않은 차이: .*환경/);
      space.drop(dir);
    });

    test('elements that only moved, and one around them that says so, end with 0 and leave nothing open', SLOW, async () => {
      const dir = space.copy(), sort = '<button class="btn" id="task-sort">정렬</button>', clear = '<button class="btn" id="task-clear">비우기</button>', mark = 'data-mx-item="S01-4"';
      change(dir, 'modify/supplements/2-S01-4.json', (r) => { r.edits.push(edit(`${sort}${clear}`, `<span data-mx="wrap" ${mark}>${clear.replace('>비우기', ` ${mark}>비우기`)}</span>${sort.replace('>정렬', ` ${mark}>정렬`)}`, 'template')); });
      await goOn(dir);
      const r = await pf(dir, 'finish');
      assert.equal(r.code, 0, r.err);
      assert.doesNotMatch(r.out, /새로 더한 요소인지/);
      assert.ok(readFileSync(join(dir, 'out/modify.html'), 'utf8').includes('data-mx="wrap"'));
      space.drop(dir);
    });

    test('the texts of the slides are agreed on before the briefing is made, and only finish is left after it', SLOW, async () => {
      const dir = space.copy(), run = async (...argv) => { const r = await pf(dir, ...argv); assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`); return r.out; };
      updateRun(dir, (r) => { r.phases['after-wording'].status = 'pending'; });
      assert.equal(nextPhase(dir).name, 'after-wording');
      await run('wording', 'extract');
      round(dir, 1, [['글자를 더 진하게 함', '글자를 더 짙게 함']]);
      round(dir, 2, []);
      await run('wording', 'apply');
      assert.equal(read(dir, 'briefing/S01.json').slides[0].head, '지남 표시의 바탕과 글자를 더 짙게 함');
      assert.match(await run('briefing', 'shoot'), /찍은 그림 0개/);
      for (const argv of [['report'], ['mirror'], ['briefing', 'build'], ['reviews']]) await run(...argv);
      assert.ok(readFileSync(join(dir, 'out/presentational.html'), 'utf8').includes('더 짙게 함'));
      assert.equal(nextPhase(dir).name, 'finish');
      change(dir, 'briefing/S01.json', (v) => { v.slides[0].head = '지남 표시를 눈에 띄게 함'; });
      const late = await pf(dir, 'briefing', 'build');
      assert.equal(late.code, 1);
      assert.match(late.err, /합의/);
      space.drop(dir);
    });

    test('viewer-live is no pass when no screen can be followed: it names each screen and why, at the end too', SLOW, async () => {
      const dir = space.copy(done);
      change(dir, 'screen-plan.json', (v) => { for (const s of v.screens) for (const x of s.states) if (s.id === 'S04') x.steps = [...x.steps, { do: 'hover', selector: '.entry' }]; });
      change(dir, 'preflight.json', (v) => { v.srcdocParity.mismatchedStates = ['S01:a', 'S01:detail']; });
      const some = await only('viewer-live', dir);
      assert.deepEqual([some.problems, some.unchecked, some.notes], ['', ['S01: 대조의 틀 안에서 원본과 다르게 보이거나 열리지 않음', 'S04: 대조에서 따라 할 수 없는 동작: hover'], '대조에서 좌우를 확인한 상태 1개']);
      change(dir, 'preflight.json', (v) => { v.srcdocParity.mismatchedStates.push('S04:a', 'S05:kept'); });
      const r = await alone(dir, ['finish'], IN_SESSION);
      assert.equal(resultsOf(r)['viewer-live'], '확인 못 함', r.out);
      assert.match(r.out, /확인 못 함 1\n/);
      assert.ok(r.out.includes(`대조 화면에서 좌우가 함께 움직이는지 확인 못 함. 화면 3건\n  S01 할 일: 대조의 틀 안에서 원본과 다르게 보이거나 열리지 않음\n`), r.out);
      for (const l of ['대조 화면에서 좌우가 함께 움직이는지 확인 못 함. 화면 3건: S01, S04, S05', '대조 화면에서 다르게 보이거나 열리지 않는 상태 4건: S01, S04, S05']) heldBack(dir, r, l);
      assert.equal(read(dir, 'report.json').checks.find((c) => c.name === 'viewer-live').result, 'unchecked');
      space.drop(dir);
    });

    test('E13: a run in which the user refused everything has its briefing and no mark to look for: rerender is no pass, names each state and why, and still reads the titles', { timeout: 600000 }, async () => {
      const dir = space.copy(space.first), script = edit("document.title = `${TITLES[now]} - 온자리 업무실`;", "document.title = `${TITLES[now]} - 온자리 업무실 (개선안)`;", 'logic'), why = '승인한 항목이 없어 다시 그린 뒤에 볼 표시가 없음';
      await refuseAll(dir, [TITLE, script]);
      const r = await pf(dir, 'finish'), check = () => read(dir, 'report.json').checks.find((c) => c.name === 'rerender');
      assert.equal(r.code, 0, r.err);
      assert.deepEqual([resultsOf(r).rerender, check().result, check().unchecked], ['확인 못 함', 'unchecked', ['S01:a', 'S01:detail', 'S04:a', 'S05:kept'].map((s) => `${s}: ${why}`)], r.out);
      assert.ok(r.out.includes(`다시 그린 뒤를 확인하지 못한 상태 4건\n  S01 목록: ${why}\n`), r.out);
      assert.deepEqual(dataOf(readFileSync(join(dir, 'out/presentational.html'), 'utf8')).slides.map((s) => s.result), ['left', 'left', null, 'left', 'left', null]);
      // only the <title> says that it is the improved page, and the script of the mock writes over it
      await refuseAll(dir, [TITLE]);
      const undone = await pf(dir, 'finish');
      assert.deepEqual([undone.code, failedOf(undone)], [1, ['rerender']], undone.err);
      assert.match(linesOf(undone, 'rerender'), /S04:a 에서 문서 제목이 '\(개선안\)' 으로 끝나지 않음: 자료실 - 온자리 업무실/);
      space.drop(dir);
    });

    test('rerender gives up soon on a state that can be entered once, and says why', SLOW, async () => {
      const dir = space.copy(done);
      addOnce(dir);
      const { problems, notes, unchecked } = await only('rerender', dir);
      assert.equal(problems, '');
      assert.match(notes, /확인한 상태 2개/);
      assert.equal(unchecked.length, 2, unchecked.join('\n'));
      // every way home was tried, or the time was up
      assert.match(unchecked[0], /^S01:done: 원본에서 (?:이 상태로 돌아오는 동작을 60초 안에 찾지 못함|다른 화면에 다녀와 이 상태로 돌아오는 동작을 찾지 못함)$/);
      assert.match(unchecked[1], /^S04:done: 원본에서 다른 화면에 다녀온 뒤 같은 동작을 다시 할 수 없음\. 2번째 동작\(click \[data-keep="f1"\]\) 실패/);
      space.drop(dir);
    });

    /** The problems of rerender on a run with a kept state, and the line about that state when it was not looked at. */
    const kept = async (button, work, more = () => {}, first = undefined) => {
      const dir = space.copy(done);
      addKept(dir, button, work, first);
      more(dir);
      const r = await only('rerender', dir);
      space.drop(dir);
      return [r.problems, r.unchecked.filter((l) => l.startsWith('S01:kept')).join('\n').replace(/^(S01:kept): 원본에서 .*찾지 못함$/, '$1')];
    };
    const LATER = '[data-later="t1"]', SORT = '<button class="btn" id="task-sort">정렬</button>', PIN = '<button class="btn" id="pin" aria-pressed="${Boolean(window.pinned)}" onclick="window.pinned = !window.pinned; render()">고정</button>';
    // the same button, and only its class tells that it is on
    const STAR = '<button class="btn${window.pinned ? \' on\' : \'\'}" id="pin" onclick="window.pinned = !window.pinned; render()">고정</button>', ADDRESS = { do: 'goto', value: '#/tasks' };
    const putPin = (button, note = '') => (put) => { put(SORT, SORT + button); put(HEAD_NOTE, HEAD_NOTE + note); }, whenOn = (dir) => swap(dir, 'out/modify.html', HEAD_NOTE, HEAD_NOTE + "${window.pinned ? '<i data-mx-item=\"S01-1\">새 안내</i>' : ''}");
    const VISITS = "${(window.visits = (window.visits ?? 0) + 1) > 3 ? '<p>다시 옴</p>' : ''}"; // a line that is not there at first
    test('rerender comes back to a state that the page has kept, and looks for its marks there', SLOW, async () => {
      assert.deepEqual(await kept(LATER, once), ['', '']);
      assert.deepEqual(await kept('#pin', (put) => put(SORT, SORT + PIN)), ['', '']);
      const [lost] = await kept(LATER, once, (dir) => swap(dir, 'out/modify.html', HEAD_NOTE, HEAD_NOTE + "${(window.drawn = (window.drawn ?? 0) + 1) > 3 ? '' : '<i data-mx-item=\"S01-1\">새 안내</i>'}"));
      assert.match(lost, /S01:kept 에서 다른 화면에 다녀온 뒤 표시가 사라짐: S01-1/);
    });
    test('rerender does not take a screen for a kept state that only looks like it', SLOW, async () => {
      // all texts of the state and one line more
      assert.deepEqual(await kept(LATER, (put) => { once(put); put(HEAD_NOTE, HEAD_NOTE + VISITS); }), ['', 'S01:kept']);
      // the second press switches it off, which no text tells
      assert.deepEqual(await kept('#pin', putPin(PIN, VISITS)), ['', 'S01:kept']);
    });
    test('rerender finds a button on that the page has kept on, behind an address too', SLOW, async () => {
      // the improvement shows only while the button is on, so a second press would take its mark away
      for (const button of [PIN, STAR]) assert.deepEqual(await kept('#pin', putPin(button), whenOn, ADDRESS), ['', '']);
      assert.match((await kept('#pin', putPin(STAR), (dir) => swap(dir, 'out/modify.html', HEAD_NOTE, HEAD_NOTE + "${(window.drawn = (window.drawn ?? 0) + 1) > 3 ? '' : '<i data-mx-item=\"S01-1\">새 안내</i>'}"), ADDRESS))[0], /^S01:kept .*사라짐: S01-1$/);
    });
    test('rerender sees that a button is off again when only its class tells it', SLOW, async () => {
      // a line that changes by itself or that is new hides that the page has kept the state
      const TICK = '<p class="note" id="tick">0</p>', tick = (put) => { putPin(STAR, TICK)(put); put('\nrender();\n</script>', "\nrender();\nlet ticks = 0;\nsetInterval(() => { const el = document.getElementById('tick'); if (el) el.textContent = ticks += 1; }, 500);\n</script>"); };
      for (const work of [tick, putPin(STAR, VISITS)]) for (const first of [undefined, ADDRESS]) assert.deepEqual(await kept('#pin', work, whenOn, first), ['', 'S01:kept']);
    });

    for (const [way, prepare] of [['its address', () => {}], ['the menu', menuOnly]]) test(`rerender looks at a start screen without steps, back by ${way}`, SLOW, async () => {
      const dir = space.copy(done);
      startEmpty(dir);
      prepare(dir);
      const good = await only('rerender', dir);
      assert.deepEqual([good.problems, good.unchecked], ['', []]);
      assert.match(good.notes, /확인한 상태 2개/);
      markOnce(dir);
      assert.match((await only('rerender', dir)).problems, /^S01:a .*사라짐: S01-1$/);
      space.drop(dir);
    });

    test('rerender names a state it could not look at, and still reads its title', SLOW, async () => {
      const dir = space.copy(done), renamed = space.copy(done);
      oneScreen(dir);
      const good = await only('rerender', dir);
      assert.deepEqual([good.problems, good.unchecked], ['', ['S01:a: 다녀올 다른 화면이 없음']]);
      badTitle(dir);
      assert.match((await only('rerender', dir)).problems, /^S01:a .*제목이 '\(개선안\)' 으로 끝나지 않음/);
      // the menu entry that leads back on the original has another name on the improved page
      startEmpty(renamed);
      menuOnly(renamed);
      swap(renamed, 'out/modify.html', 'data-nav="tasks">할 일<', 'data-nav="tasks">오늘 할 일<');
      const other = await only('rerender', renamed);
      assert.equal(other.problems, '');
      assert.match(other.unchecked.join('\n'), /^S01:a: 돌아오는 메뉴가 바뀜: 할 일/);
      space.drop(dir);
      space.drop(renamed);
    });

    test('a state that rerender could not look at is told at the end, and leaving it out fails', SLOW, async () => {
      const dir = space.copy(done), line = 'S01:a: 다녀올 다른 화면이 없음';
      oneScreen(dir);
      const r = await alone(dir, ['finish'], IN_SESSION);
      const { caption } = read(dir, 'screen-plan.json').screens[0].states[0];
      assert.ok(r.out.includes(`다시 그린 뒤를 확인하지 못한 상태 1건\n  S01 ${caption}: 다녀올 다른 화면이 없음\n`), r.out);
      heldBack(dir, r, '다시 그린 뒤를 확인하지 못한 상태 1건: S01');
      assert.ok(read(dir, 'report.json').closing.unchecked.includes(line));
      const compared = async () => linesOf(await without(dir, 'verify-run', dir), 'compare-coverage');
      assert.doesNotMatch(await compared(), /unchecked/);
      change(dir, 'report.json', (v) => { v.closing.unchecked = v.closing.unchecked.filter((l) => l !== line); });
      assert.match(await compared(), /의 unchecked 가/);
      space.drop(dir);
    });
  });
});
