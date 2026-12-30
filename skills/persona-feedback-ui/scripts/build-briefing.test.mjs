// The assembly of the briefing and its comparison with the two reports: what the page holds, every check once where it
// fails, and what stops the command. No browser is needed: the pictures and their record are written by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { briefingProblems } from './lib/build-briefing.mjs';
import { dataOf } from './lib/build-mirror.mjs';
import { madeLines } from './lib/agent-files.mjs';
import { FILES, TEST_ANSWER, noticeOf } from './lib/build-reports.mjs';
import { jsonText, stripShim } from './lib/html-inject.mjs';
import { hashJson, hashPath, readJson, readRun, sha256, updateRun, writeFileAtomic, writeJson } from './lib/run-state.mjs';
import { change, item, lookAtSlides, pf } from './checkpoint-fixtures.mjs';
import { finishedRun, ok, png, put, shootBriefing } from './report-fixtures.mjs';
import { removeFile } from './remove-tree.mjs';

const OUT = 'out/presentational.html', INDEX = 'shots/briefing/index.json', S1 = 'briefing/S01.json', S2 = 'briefing/S02.json';
const PREFLIGHT = { schemaVersion: 1, headCount: 1, routing: 'hash', editability: 'source', editabilityEvidence: { samples: 1, traced: 1, markerSurvivedRerender: true }, scriptKinds: ['js'], external: [], storage: [], titleWrites: 0, usesClock: false, usesRandom: false, frameBusting: false, csp: null,
  srcdocParity: { start: true, mismatchedStates: [] }, limits: [], verdict: 'supported' };
const click = (selector) => [{ do: 'click', selector, value: '' }];
const slide = (state, more = {}) => ({ state, opinion: '', items: [], who: '', when: '', now: '저장 단추만 있음', head: '저장 단추에 대상을 적음', body: '나머지는 그대로 둠', cur: [], aft: [], aftBy: '', curSteps: [], aftSteps: [], ...more });
const spoken = (n, selector, more = {}) => slide('a', { opinion: `O0${n}`, who: '사무원', when: '급하게 봄', now: '', cur: selector ? [[selector]] : [], aft: selector ? [[selector]] : [], ...more });
const slidesOf = () => ({ [S1]: [slide('a', { items: [item(3)] }), spoken(1, '#save', { cur: [['#list', '#save'], ['#save']] }), spoken(2, '#list', { aftBy: 'review' }), spoken(4), spoken(5, '#save'), spoken(6, '#list')], [S2]: [spoken(3)] });

/** The opinions of the items: 1 has made and held items, 2 a solved one, 4 only items that were not made, 6 one that is open. */
const LINKED = { 1: ['O01'], 2: ['O02'], 3: ['O01'], 4: ['O04'], 5: ['O01'], 6: ['O06'], 7: ['O01'], 8: ['O04'] };
const linked = (files) => { for (const x of files['items.json'].items) x.opinions = LINKED[x.id.split('-')[1]]; };
const OPEN = '필요한 승인 기록이 없어 #save 를 만들지 못함';
/**
 * The compared run of report-fixtures.mjs with slides, reports and pictures, waiting for `briefing build`. S01:a has steps of
 * its own on the improved page. S02 has the width of a phone, is about the whole page and has no improved picture.
 */
async function briefed(t, { work = () => {}, before = () => {}, slides = () => {}, ...options } = {}) {
  const dir = await finishedRun(t, { ...options, before: (files) => { linked(files); before(files); } }), list = slidesOf();
  updateRun(dir, (r) => { r.viewports.push({ id: 'mobile', w: 390, h: 844, dpr: 2, mobile: true, touch: true }); });
  change(dir, 'screen-plan.json', (p) => { p.screens[1].viewport = 'mobile'; });
  change(dir, 'spec/S02.json', (s) => { Object.assign(s.states[0], { aft: null, aftReason: '개선한 화면에서 <창> 을 열 수 없음' }); });
  change(dir, 'after-plan.json', (p) => { p.states[0].aftSteps = click('#menu'); });
  writeJson(join(dir, 'preflight.json'), PREFLIGHT);
  if (!options.given) change(dir, 'status.json', (v) => { v.items[item(6)] = { status: 'unresolved', reason: OPEN }; });
  slides(list);
  for (const [file, own] of Object.entries(list)) writeJson(join(dir, file), { schemaVersion: 1, slides: own });
  work(dir);
  await ok(pf(dir, 'report'));
  shootBriefing(dir);
  return dir;
}
const pageOf = (dir) => readFileSync(join(dir, OUT), 'utf8'), build = (dir) => pf(dir, 'briefing', 'build');
async function built(t, options) {
  const dir = await briefed(t, options), { out } = await ok(build(dir)), html = pageOf(dir);
  return { dir, out, html, data: dataOf(html), slide: (n) => dataOf(html).slides[n - 1] };
}
const refused = async (dir, expected, code = 1) => { const r = await build(dir); assert.deepEqual([r.code, existsSync(join(dir, OUT))], [code, false], r.err); assert.match(r.err, expected); };
/** The page with other data. */
function changed(html, work) {
  const open = '<script type="application/json" id="data">', from = html.indexOf(open) + open.length, data = dataOf(html);
  work(data);
  return html.slice(0, from) + jsonText(data) + html.slice(html.indexOf('</script>', from));
}
const report = (dir, name) => readFileSync(join(dir, 'out', FILES[name]), 'utf8');
const between = (html, open, close) => { const s = html.slice(html.indexOf(open) + open.length); return s.slice(0, s.indexOf(close)); };
const textOf = (html) => html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

test('briefing build makes one file that lacks nothing of the reports, and is not built again without a reason', async (t) => {
  const { dir, out, html, data, slide: at } = await built(t);
  assert.deepEqual(briefingProblems(dir), []);
  assert.match(out, /presentational\.html: \d+\.\dMB\n화면 2개, 상태 2개, 장 7개, 의견 6건, 항목 8건/);
  const { status, outputs, metrics } = readRun(dir).phases.briefing;
  assert.deepEqual([status, outputs, metrics], ['done', { [OUT]: hashPath(join(dir, OUT)) }, { screens: 2, states: 2, slides: 7, opinions: 6, items: 8 }]);
  assert.match((await ok(build(dir))).out, /다시 만들지 않음/);
  assert.deepEqual(Object.keys(data), ['title', 'testAnswer', 'observations', 'groups', 'screens', 'slides', 'shots', 'details', 'record', 'pages', 'source']);
  assert.deepEqual([data.title, data.observations], ['메모', [{ id: 'U01', text: '저장 뒤 아무 안내가 없었다는 전달' }]]);
  assert.deepEqual(data.source, Object.fromEntries([...Object.values(FILES), 'mock.html', 'modify.html'].map((f) => [f, hashPath(join(dir, 'out', f))])));
  for (const id of ['mock', 'modify']) assert.ok(data.pages[id].includes('data-pf-shim') && stripShim(data.pages[id]) === readFileSync(join(dir, `out/${id}.html`), 'utf8'), id);
  assert.deepEqual(at(2), { screen: 'S01', state: 'a', caption: '처음', width: 1440, height: 900, mobile: false, opinion: { id: 'O01', text: '저장 단추가 무엇을 저장하는지 모르겠어요', object: '저장 단추', age: 40, unplaced: '' },
    who: '사무원', when: '급하게 봄', now: '', head: '저장 단추에 대상을 적음', body: '나머지는 그대로 둠', items: [item(1), item(3), item(5), item(7)], result: 'partly', reasons: [],
    cur: { shot: 'cur-S01-a', boxes: [[120, 60, 100, 70], [120, 60, 80, 30]], why: '' }, aft: { shot: 'aft-S01-a', boxes: [[120, 60, 80, 30]], why: '' }, route: '#memo', windowNote: '' });
  assert.deepEqual([at(1).opinion, at(1).now, at(1).items, at(3).aft.shot], [null, '저장 단추만 있음', [item(3)], 'aft-S01-a:review']);
  const { shots } = readJson(join(dir, INDEX));
  assert.deepEqual(Object.keys(data.shots).sort(), shots.map((s) => s.name).sort());
  for (const s of shots) assert.deepEqual(data.shots[s.name], { src: `data:image/png;base64,${readFileSync(join(dir, s.file)).toString('base64')}`, top: s.top, height: s.height });
  assert.doesNotMatch(JSON.stringify([data.details, data.record]), /<a |href=| id=|화면 열기/);
});

test('E2, E3: the result of a slide follows its items, and an open item says why as the report does', async (t) => {
  const { dir, data } = await built(t), improve = report(dir, 'proposals');
  assert.deepEqual(data.slides.map((s) => s.result), ['fixed', 'partly', 'fixed', 'left', 'kept', 'open', 'left']);
  const told = textOf(/<li>미해소\. ([^]*?)<\/li>/.exec(between(improve, `id="item-${item(6)}">`, '</article>'))[1]);
  assert.deepEqual(data.slides.map((s) => s.reasons), [[], [], [], [], [], [told], []]);
  assert.notEqual(told, OPEN, 'in the words of the report');
});
test('E3: an item that was made and did not solve its problem is open with the evidence, and partly with one that did', async (t) => {
  const evidence = '바뀐 뒤에도 무엇을 저장하는지 알 수 없음', { data } = await built(t, { slides: (list) => { list[S1][5].items = [item(2)]; }, work: (dir) => {
    change(dir, 'recheck.json', (r) => { Object.assign(r.checks.find((c) => c.item === item(6)), { result: 'unresolved', evidence }); Object.assign(r.checks.find((c) => c.item === item(2)), { result: 'partly' }); });
    change(dir, 'status.json', (v) => { v.items[item(6)].reason = evidence; });
  } });
  assert.deepEqual([data.slides[5].result, data.slides[5].reasons, data.slides[2].result], ['partly', [evidence], 'partly']);
});
test('E3: several open items on a slide say which reason belongs to which item', async (t) => {
  const { dir, html, data } = await built(t, { slides: (list) => { list[S1][5].items = [item(7)]; }, work: (d) => change(d, 'status.json', (v) => { v.items[item(7)] = { status: 'unresolved', reason: '색이 시안과 다름' }; }) });
  assert.deepEqual([data.slides[5].reasons.map((r) => r.split(': ')[0]), data.slides[5].reasons[1], data.slides[1].reasons], [['개선 6', '개선 7'], '개선 7: 색이 시안과 다름', ['색이 시안과 다름']]);
  assert.match(briefingProblems(dir, changed(html, (d) => { d.slides[5].reasons = d.slides[5].reasons.map((r) => r.split(': ')[1]); })).join('\n'), /^6번째 장\(S01 처음\): 미해소의 까닭/m);
});
test('E1: an item without an opinion that was not made has its reason in the record', async (t) => {
  const { dir, html, data } = await built(t, { before: (files) => { Object.assign(files['items.json'].items[4], { opinions: [], userObservations: ['U01'] }); }, slides: (list) => { list[S1][0].items = [item(5)]; } });
  assert.deepEqual([data.slides[0].result, data.details.items[item(5)]], ['left', undefined]);
  assert.match(briefingProblems(dir, changed(html, (d) => { const r = d.record.find((x) => x.title === '구현하지 않은 항목'), was = r.html; r.html = was.replace(/(>S01-5<[^]*?)보류\. [^<]*/, '$1'); assert.notEqual(r.html, was); })).join('\n'), /^항목 S01-5: 검토 기록에 없음/m);
});
test('E1: items that were not made are in the record, and their reasons with the opinions they belong to', async (t) => {
  const { dir, data } = await built(t), improve = report(dir, 'proposals'), record = data.record.find((r) => r.title === '구현하지 않은 항목').html;
  for (const n of [4, 5, 8]) {
    const cells = between(improve, `<tr id="item-${item(n)}">`, '</tr>').split('</td>').map(textOf), [opinion] = LINKED[n];
    assert.ok(textOf(record).includes(cells.join('')), item(n));
    assert.ok(textOf(data.details.opinions[opinion]).includes(cells[4]), opinion);
  }
  assert.deepEqual(Object.keys(data.details.items), [1, 2, 3, 6, 7].map(item));
});
test('E1: findings that became no item stand in the record, and an opinion among them has the reason with it', async (t) => {
  const why = '업무 규칙을 <화면> 에서 알 수 없음', note = '저장한 시각이 없음', plain = (html) => textOf(html).replace(/\s+/g, ' ');
  const run = (sources) => built(t, { before: (files) => {
    files['screen-plan.json'].screens[0].observed = [note];
    if (sources.includes('O02')) files['items.json'].items[1].opinions = ['O01'];
    files['items.json'].excluded = [{ sources, why }];
  } });
  for (const [sources, said] of [[['S01:observed1'], note], [['O02'], '목록이 어디 있는지'], [['O02', 'S01:observed1'], note]]) {
    const { dir, html, data } = await run(sources), record = data.record.find((r) => r.title === '항목으로 만들지 않은 지적');
    assert.deepEqual(briefingProblems(dir), []);
    assert.ok(plain(record.html).includes(said) && plain(record.html).includes(why), sources.join());
    assert.equal(textOf(data.details.opinions.O02).includes(why), sources.includes('O02'), sources.join());
    assert.match(briefingProblems(dir, changed(html, (d) => { d.record = d.record.filter((r) => r.title !== record.title); })).join('\n'), /^검토 기록의 항목으로 만들지 않은 지적: 글이 보고서와 다름/m);
    if (sources.includes('O02')) assert.match(briefingProblems(dir, changed(html, (d) => { d.details.opinions.O02 = d.details.opinions.O02.replace(/<h4>항목으로 만들지 않은 이유[^]*/, ''); })).join('\n'), /^의견 O02: 자세히에 없는 글: 업무 규칙을/m);
  }
});
test('a part of a report that the briefing does not know stands in the record under its own heading, in both reports', async (t) => {
  const { dir } = await built(t), put2 = (name, text) => { const f = join(dir, 'out', FILES[name]); writeFileSync(f, readFileSync(f, 'utf8').replace('<h2 id="limits">', () => `<h2 id="later">뒤에 생긴 &lt;절&gt;</h2>${text}<h2 id="limits">`)); };
  put2('proposals', '<ul><li>01 에 새로 생긴 글</li></ul>');
  put2('feedback', '<p>02 에 새로 생긴 글</p>');
  await ok(build(dir));
  const html = readFileSync(join(dir, OUT), 'utf8'), record = dataOf(html).record.filter((r) => r.title === '뒤에 생긴 <절>');
  assert.deepEqual(record.map((r) => textOf(r.html)), ['01 에 새로 생긴 글', '02 에 새로 생긴 글']);
  assert.match(briefingProblems(dir, changed(html, (d) => { d.record = d.record.filter((r) => !r.html.includes('02 에')); })).join('\n'), /^검토 기록의 뒤에 생긴 <절>: 글이 보고서와 다름[^]*^02 의 글이 없음: 02 에 새로 생긴 글/m);
});
test('words of a report that no slide can mend are told as that, with what to do', async (t) => {
  const { dir } = await built(t), f = join(dir, 'out', FILES.feedback), was = readFileSync(f, 'utf8'), told = /보고서에서 읽지 못한 글은 장을 고쳐서 풀리지 않음\. report 와 mirror 를 다시 실행/;
  writeFileSync(f, was.replace('<h2 id="summary">', () => '<h2 id="summary">').replace(/(<h2 id="screens">[^]*?<h3>)/, (all) => all.replace('<h3>', '<p>묶음 앞의 글</p><h3>')));
  assert.notEqual(readFileSync(f, 'utf8'), was);
  const r = await build(dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /실패: 02 의 글이 없음: 묶음 앞의 글\n/);
  assert.match(r.err, told);
  writeFileSync(f, was);
  change(dir, S1, (d) => { d.slides[1].opinion = d.slides[2].opinion; });
  const own = await build(dir);
  assert.equal(own.code, 1);
  assert.doesNotMatch(own.err, told, 'a slide that has to be mended');
});
test('E4: an opinion without a place says why, in the words of the report', async (t) => {
  const { dir, slide: at } = await built(t), feedback = report(dir, 'feedback');
  assert.deepEqual([at(4).opinion.unplaced, at(7).opinion.unplaced, at(4).cur.boxes], ['화면에서 찾지 못함. 인쇄 단추가 없는 화면', '화면 전체에 대한 의견', []]);
  assert.ok(feedback.includes('<p class="note">화면에서 찾지 못함</p>') && between(feedback, '<li data-opinion="O04">', '</li>').includes('인쇄 단추가 없는 화면'));
});
test('E5, E6: a screen for the whole page and one outside the groups are marked as in the report, and a screen without notes has none', async (t) => {
  const { data } = await built(t);
  assert.deepEqual(data.groups, [{ name: '메모 쓰기', screens: ['S01'] }, { name: '그 밖의 화면', screens: ['S02'] }]);
  assert.deepEqual(data.screens.S02, { title: '화면 전반', wide: true, note: '' });
  assert.deepEqual([data.screens.S01.title, data.screens.S01.wide, textOf(data.screens.S01.note)], ['메모', false, '확인 한계: 저장한 뒤의 모습은 확인하지 않음']);
});
test('E9, E10: a state without an improved picture has the reason of the report in its place, and every slide the size of its screen', async (t) => {
  const { dir, slide: at } = await built(t);
  assert.deepEqual(at(7).aft, { shot: null, boxes: [], why: '개선 화면 없음: 개선한 화면에서 <창> 을 열 수 없음' });
  assert.equal(textOf(/data-reason="aft">([^]*?)<\/p>/.exec(report(dir, 'feedback'))[1]), at(7).aft.why);
  assert.deepEqual([1, 7].map((n) => { const { width, height, mobile } = at(n); return [width, height, mobile]; }), [[1440, 900, false], [390, 844, true]]);
});
test('E12: a run with test answers says so in the words of the reports, another one does not', async (t) => {
  assert.equal((await built(t)).data.testAnswer, TEST_ANSWER);
  const { data } = await built(t, { given: { answer: 'approved', answeredBy: 'user' }, work: (dir) => change(dir, 'approval-1.json', (a) => {
    a.answeredBy = 'user';
    a.approvedSha256 = hashJson({ checkpoint: 1, panel: a.approvedPanel, answeredBy: a.answeredBy, userText: a.userText });
  }) });
  assert.deepEqual([data.testAnswer, JSON.stringify(data.record).includes(TEST_ANSWER)], ['', false]);
});
test('E13: a run whose items were all refused has slides that say only that nothing was changed', async (t) => {
  const given = { answer: 'changed', userText: '모두 하지 않음', changes: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ target: item(n), action: 'reject' })) }, { dir, data } = await built(t, { given });
  assert.deepEqual(data.slides.map((s) => s.result), ['left', 'left', 'left', 'left', 'kept', 'left', 'left']);
  assert.deepEqual([data.details.items, briefingProblems(dir)], [{}, []]);
});

/** The routes and the notes of the window for two screens at these addresses. */
async function windows(t, one, two, work = () => {}) {
  const { data } = await built(t, { work: (dir) => { change(dir, 'screen-plan.json', (p) => { [p.screens[0].route, p.screens[1].route] = [one, two]; }); change(dir, 'preflight.json', work); } });
  return [data.slides[0], data.slides[6]].map((s) => [s.route, s.windowNote]);
}
const FROM_START = '첫 화면부터 열립니다. 보던 화면까지 눌러서 옮기십시오.', DIFFERENT = '이 화면은 이 창에서 원래와 다르게 보일 수 있습니다.';
test('E14: only an address that is all fragment is opened, and another page of a single-mockup file says that the window starts at the first one', async (t) => {
  assert.deepEqual(await windows(t, '/?__mp=detail.html#x', '/_pf/?__mp=detail.html#x'), [['', FROM_START], ['', FROM_START]]);
  assert.deepEqual(await windows(t, '/_pf/', '/_pf/_pf/#x'), [['', ''], ['#x', '']]);
});
test('E11: a mock that moves by path says so in the window, and a state that looks different there too', async (t) => {
  const note = noticeOf({ file: 'mock.html, modify.html' });
  assert.deepEqual(await windows(t, '/', '/settings', (p) => { p.routing = 'history-path'; }), [['', note], ['', note]]);
  assert.deepEqual(await windows(t, '#a', '/settings', (p) => { p.srcdocParity.mismatchedStates = ['S01:a', 'S02:a']; }), [['#a', DIFFERENT], ['', DIFFERENT]]);
});

/** Item 7 was approved with a preview after a probe and has a state of its own. `file` is the current picture that the reports show beside it. */

const probe = { id: 'S01-7-P1', from: { screen: 'S01', state: 'a' }, steps: click('#open'), ready: { selector: '#save' }, expect: [{ selector: '#save', check: 'exists', value: '' }], why: '확인' };
const added = (file, key = 'n') => ({ before: (files) => {
  Object.assign(files['previews/changes/g/S01-7-A.json'], { probes: [probe], probeSkipReason: '' });
  files['previews.json'].combination.probesChecked = 1;
  files['previews.json'].entries.find((e) => e.id === 'V007').probe = probe.id;
}, more: (files) => { files['preview-compare.json'].entries.find((e) => e.item === item(7)).probes = [{ id: probe.id, passed: true }]; }, slides: (list) => { list[S1].push(slide(key, { items: [item(7)], aft: [['#save']] })); }, work: (dir) => {
  put(dir, file, readFileSync(join(dir, 'shots/cur/S01-a.png')));
  change(dir, 'after-plan.json', (p) => { p.states.push({ screen: 'S01', key, origin: 'new', aftSteps: click('#new'), aftReady: null, reason: '메뉴를 연 뒤', item: item(7), originalReplay: null }); });
  change(dir, 'spec/S01.json', (s) => { const n = structuredClone(s.states[0]); n.cur.tiles[0].file = file; s.states.push({ ...n, key }); });
  change(dir, 'shots/aft/elements.json', (e) => { e.items.push(...structuredClone(e.items.filter((x) => x.screen === 'S01')).map((x) => ({ ...x, state: key }))); });
} });
test('E7: a new state has its slide, and a current picture of another kind than the one in spec/ stops the assembly', async (t) => {
  for (const [file, other] of [['shots/cur-probe/S01-n.png', 'shots/cur/S01-a.png'], ['shots/cur/S01-a.png', 'shots/cur-probe/S01-n.png']]) {
    const { dir, slide: at } = await built(t, added(file));
    assert.deepEqual([at(7).caption, at(7).cur.shot, at(7).cur.boxes, at(7).aft.shot], ['메뉴를 연 뒤', 'cur-S01-n', [], 'aft-S01-n']);
    put(dir, other, readFileSync(join(dir, 'shots/cur/S01-a.png')));
    change(dir, 'spec/S01.json', (s) => { s.states[1].cur.tiles[0].file = other; });
    await refused(dir, /낡은 그림: cur-S01-n\. briefing shoot 를 다시 실행/);
  }
});
test('E7, E8: a slide with the picture of the state before does not pass', async (t) => {
  const { dir, html } = await built(t, added('shots/cur-probe/S01-n.png')), problems = (work) => briefingProblems(dir, changed(html, work)).join('\n');
  assert.match(problems((d) => { d.shots['cur-S01-n'] = d.shots['cur-S01-a']; }), /7번째 장\(S01 메뉴를 연 뒤\): 지금 화면의 그림이 없거나 찍은 것과 다름/);
  assert.match(problems((d) => { d.slides[6].cur.shot = 'cur-S01-a'; }), /7번째 장\(S01 메뉴를 연 뒤\): 지금 화면의 그림이 없거나/);
  assert.match(problems((d) => { d.slides[6].items = []; }), /항목 S01-7: .*S01 메뉴를 연 뒤/);
});
test('a state whose name looks like the end of another picture has a picture of its own', async (t) => {
  const { dir, html, data, slide: at } = await built(t, added('shots/cur-probe/S01-n.png', 'a-review')), [review, own] = [at(3), at(7)].map((s) => s.aft.shot);
  assert.deepEqual([at(3).state, at(7).state], ['a', 'a-review']);
  assert.notEqual(data.shots[review].src, data.shots[own].src);
  const problems = briefingProblems(dir, changed(html, (d) => { d.slides[2].aft.shot = own; })).join('\n');
  assert.match(problems, /^3번째 장\(S01 처음\): 개선안 화면의 그림이 없거나/m);
  assert.match(problems, /^S01 처음: 개선 화면만의 동작 뒤의 그림을 보이는 장이 없음/m);
});

test('every check fails when the page loses or changes what it looks for', async (t) => {
  const { dir, html } = await built(t), said = (d, n) => d.slides.find((s) => s.opinion?.id === `O0${n}`), sectionOf = (d, title) => d.record.find((r) => r.title === title), swap = (list, a, b) => { [list[a], list[b]] = [list[b], list[a]]; };
  const cut = (holder, key, from) => { const was = holder[key]; holder[key] = was.replace(from, ''); assert.notEqual(holder[key], was, `nothing was cut: ${from}`); };
  for (const [name, work, expected] of [
    ['an opinion', (d) => { d.slides = d.slides.filter((s) => s.opinion?.id !== 'O05'); }, /^의견 O05: 장이 0개임/m],
    ['an opinion twice', (d) => d.slides.push(said(d, 5)), /^의견 O05: 장이 2개임/m],
    ['the words of an opinion', (d) => { said(d, 5).opinion.text += '요'; }, /^의견 O05: 의견의 말/m],
    ['the age', (d) => { said(d, 5).opinion.age = 99; }, /^의견 O05: 나이/m],
    ['the object', (d) => { said(d, 5).opinion.object = '목록'; }, /^의견 O05: 대상/m],
    ['the state of an opinion', (d) => { said(d, 3).screen = 'S01'; }, /^의견 O03: 화면이나 상태/m],
    ['E4: why an opinion has no place', (d) => { said(d, 4).opinion.unplaced = '화면에서 찾지 못함'; }, /^의견 O04: 자리를 정하지 못한 까닭/m],
    ['E4: a place that is known', (d) => { said(d, 1).opinion.unplaced = '화면에서 찾지 못함'; }, /^의견 O01: 자리를 정하지 못한 까닭/m],
    ['a state', (d) => { d.slides = d.slides.filter((s) => s.screen !== 'S02'); }, /^S02 처음: 장이 없음/m],
    ['a state that is not in the report', (d) => { d.slides[0].state = 'z'; }, /^1번째 장\(S01 처음\): 보고서에 없는 상태/m],
    ['the name of a state', (d) => { d.slides[0].caption = '나중'; }, /^1번째 장\(S01 처음\): 상태의 이름/m],
    ['the pictures', (d) => { for (const s of Object.values(d.shots)) s.src = ''; }, /^1번째 장\(S01 처음\): 지금 화면의 그림이 없거나/m],
    ['a picture', (d) => { delete d.shots['aft-S01-a']; }, /^1번째 장\(S01 처음\): 개선안 화면의 그림이 없거나/m],
    ['an old picture', (d) => { d.shots['aft-S01-a'].src = `data:image/png;base64,${png([1, 2, 3], undefined, { w: 4, h: 4 }).toString('base64')}`; }, /^1번째 장\(S01 처음\): 개선안 화면의 그림이 없거나/m],
    ['the place of a picture', (d) => { d.shots['cur-S01-a'].top += 5; }, /^1번째 장\(S01 처음\): 지금 화면의 그림이 없거나/m],
    ['the picture after the steps of the improved page', (d) => { said(d, 2).aft.shot = 'aft-S01-a'; }, /^S01 처음: 개선 화면만의 동작 뒤의 그림을 보이는 장이 없음/m],
    ['E9: why there is no picture', (d) => { d.slides[6].aft.why = ''; }, /^7번째 장\(S02 처음\): 개선 화면이 없는 까닭/m],
    ['E9: a reason beside a picture', (d) => { d.slides[0].aft.why = '없음'; }, /^1번째 장\(S01 처음\): 개선 화면이 없는 까닭/m],
    ['E10: whether it is a phone', (d) => { delete d.slides[6].mobile; }, /^7번째 장\(S02 처음\): 화면의 크기/m],
    ['E10: the width', (d) => { d.slides[6].width = 1440; }, /^7번째 장\(S02 처음\): 화면의 크기/m],
    ['E14: the route', (d) => { d.slides[6].route = '#x'; }, /^7번째 장\(S02 처음\): 창이 여는 화면/m],
    ['a title of its own', (d) => { d.slides[0].head = '다른 제목'; }, /^1번째 장\(S01 처음\): 글이나 항목, 상자의 수가 briefing\/S01\.json 의 1번째 장과 다름/m],
    ['a lost text', (d) => { said(d, 2).when = ''; }, /^3번째 장\(S01 처음\): 글이나 항목, 상자의 수가 briefing\/S01\.json 의 3번째 장/m],
    ['an item that belongs to another slide', (d) => { d.slides[0].items.push(item(1)); }, /^1번째 장\(S01 처음\): 글이나 항목, 상자의 수가 briefing\/S01\.json 의 1번째 장과 다름/m],
    ['a lost box', (d) => { said(d, 1).cur.boxes.pop(); }, /^2번째 장\(S01 처음\): 글이나 항목, 상자의 수가/m],
    ['no boxes on the right', (d) => { said(d, 1).aft.boxes = []; }, /^2번째 장\(S01 처음\): 글이나 항목, 상자의 수가/m],
    ['a slide without an opinion taken out', (d) => { d.slides.shift(); }, /^화면 S01: 장이 5개임\. briefing\/S01\.json 에는 6개/m],
    ['an item with another state of the same caption only', (d) => { for (const s of d.slides) if (s.items.includes(item(3))) s.state = 'z'; }, /^항목 S01-3: 개선제안이 그림을 보이는 상태\(S01 처음\)의 장에 없음\. briefing\/S01\.json 에서 state 가 a 인 장의 items 에 적음/m],
    ['no details at all', (d) => { delete d.details.items; }, /^브리핑에 빠진 자료: details\.items/m],
    ['an item in no slide', (d) => { for (const s of d.slides) s.items = s.items.filter((i) => i !== item(2)); }, /^항목 S01-2: .*S01 처음/m],
    ['an item only on another screen', (d) => { for (const s of d.slides) s.items = s.items.filter((i) => i !== item(2)); d.slides[6].items.push(item(2)); }, /^항목 S01-2: .*S01 처음/m],
    ['an item of an opinion', (d) => { said(d, 1).items = [item(1)]; }, /^항목 S01-5: 의견 O01 의 장에 이어지지 않음/m],
    ['E2: partly shown as fixed', (d) => { said(d, 1).result = 'fixed'; }, /^2번째 장\(S01 처음\): 결과 표시가 fixed 임\. 보고서로는 partly/m],
    ['fixed shown as kept', (d) => { said(d, 2).result = 'kept'; }, /결과 표시가 kept 임\. 보고서로는 fixed/],
    ['E3: open shown as left', (d) => { said(d, 6).result = 'left'; }, /^6번째 장\(S01 처음\): 결과 표시가 left 임\. 보고서로는 open/m],
    ['the result of a slide without an opinion', (d) => { d.slides[0].result = null; }, /^1번째 장\(S01 처음\): 결과 표시가 null 임\. 보고서로는 fixed/m],
    ['E3: why an item is open', (d) => { said(d, 6).reasons = []; }, /^6번째 장\(S01 처음\): 미해소의 까닭/m],
    ['the title of the document', (d) => { d.title = '다른 문서'; }, /^문서의 이름이 다름/m],
    ['the title of a screen', (d) => { d.screens.S01.title = '다른 이름'; }, /^화면 S01: 이름/m],
    ['E5: the mark of a screen for the whole page', (d) => { d.screens.S02.wide = false; }, /^화면 S02: 화면 전반의 예시/m],
    ['E5: the group of a screen outside the groups', (d) => { d.groups = [{ name: '메모 쓰기', screens: ['S01', 'S02'] }]; }, /^화면의 묶음이 보고서와 다름\. 보고서: 메모 쓰기\(S01\), 그 밖의 화면\(S02\)/m],
    ['the notes of a screen', (d) => { d.screens.S01.note = ''; }, /^화면 S01: 관찰과 확인 한계/m],
    ['E6: the notes of two screens exchanged', (d) => { [d.screens.S01.note, d.screens.S02.note] = [d.screens.S02.note, d.screens.S01.note]; }, /^화면 S02: 관찰과 확인 한계/m],
    ['a line of an item', (d) => cut(d.details.items, item(1), /<li>[^]*?<\/li>/), /^항목 S01-1: 자세히의 글/m],
    ['the details of two items exchanged', (d) => swap(d.details.items, item(1), item(2)), /^항목 S01-1: 자세히의 글[^]*^항목 S01-2: 자세히의 글/m],
    ['the details of two opinions exchanged', (d) => swap(d.details.opinions, 'O05', 'O02'), /^의견 O05: 자세히에 없는 글/m],
    ['E1: why an item was not made', (d) => cut(d.details.opinions, 'O04', /보류\. [^<]*/), /^의견 O04: 자세히에 없는 글: 보류\. /m],
    ['E1: the row of an item that was not made', (d) => cut(sectionOf(d, '구현하지 않은 항목'), 'html', /<tr><td><span class="idb">S01-4[^]*?<\/tr>/), /^항목 S01-4: 검토 기록에 없음/m],
    ['the limits', (d) => { d.record = d.record.filter((r) => r.title !== '개선제안의 한계'); }, /^검토 기록의 개선제안의 한계: 글이 보고서와 다름[^]*^01 의 글이 없음: /m],
    ['a line of the source', (d) => cut(sectionOf(d, '페르소나 피드백의 한계'), 'html', /<li>출처 표시: [^<]*<\/li>/), /^02 의 글이 없음: 출처 표시: /m],
    ['a line of the license', (d) => cut(sectionOf(d, '페르소나 피드백의 한계'), 'html', /<li>라이선스: [^<]*<\/li>/), /^02 의 글이 없음: 라이선스: /m],
    ['a notice', (d) => cut(sectionOf(d, '페르소나 피드백의 한계'), 'html', /<li>고지: [^<]*<\/li>/), /^02 의 글이 없음: 고지: /m],
    ['the observations', (d) => { d.observations = []; }, /^실제 사용자 관찰이 보고서와 다름: U01/m],
    ['E12: the mark of a test', (d) => { d.testAnswer = ''; }, /^시험용 응답 표시가 보고서와 다름/m],
    ['pages of another run', (d) => { d.source['modify.html'] = '0'; }, /^out\/modify\.html 이 브리핑을 만든 뒤 바뀜/m],
    ['one of the two documents', (d) => { delete d.pages.mock; }, /^브리핑에 든 원본 문서가 out\/mock\.html 과 다름/m],
    ['an old document', (d) => { d.pages.modify = d.pages.modify.replace('개선안', '옛 안'); }, /^브리핑에 든 개선제안본 문서가 out\/modify\.html 과 다름/m],
    ['a link in the details', (d) => { d.details.items[item(1)] += '<a href="mirror.html">대조</a>'; }, /^다른 파일을 부름: .*mirror\.html/m],
  ]) assert.match(briefingProblems(dir, changed(html, work)).join('\n'), expected, name);
  for (const [name, code, expected] of [
    ['a link to another file', '<a href="reviews.html">검토 모음</a>', /^다른 파일을 부름: href="reviews\.html/m], ['a script that opens one', '<script>open(\'mirror.html\')</script>', /^다른 파일을 부름: 'mirror\.html/m],
    ['a font', '<style>@font-face { src: url(font.woff2); }</style>', /^다른 파일을 부름: url\(font\.woff2/m], ['a font of another server', '<link rel="stylesheet" href="https://font.example/a.css">', /^다른 파일을 부름: href="https:/m],
  ]) assert.match(briefingProblems(dir, html.replace('</body>', () => `${code}</body>`)).join('\n'), expected, name);
});

test('what a person says of others, a space after an occupation and a reason that begins like another line do not mislead the check', async (t) => {
  const { slide: at } = await built(t, { before: (files) => {
    const [first] = files['panel.json'].personas;
    Object.assign(first, { summary: '연령 65세 손님을 자주 맞는 사무원', facts: { ...first.facts, occupation: '사무원 ' } });
    files['opinions.json'].opinions[3].verdictReason = '지적 없음으로 볼 근거를 찾지 못함';
    files['opinions.json'].frozenSha256 = hashJson(files['opinions.json'].opinions);
  } });
  assert.deepEqual([at(2).opinion.age, at(4).result], [40, 'left']);
});
test('a slide that lacks an item, a changed report and a name each stop the command and leave no page', async (t) => {
  const { dir } = await built(t), good = pageOf(dir), again = async () => { shootBriefing(dir); writeFileAtomic(join(dir, OUT), good); };
  change(dir, S1, (d) => { d.slides[0].items = []; });
  change(dir, 'items.json', (v) => { Object.assign(v.items[2], { opinions: [], userObservations: ['U01'] }); });
  await ok(pf(dir, 'report'));
  await refused(dir, /실패: 항목 S01-3: 개선제안이 그림을 보이는 상태\(S01 처음\)의 장에 없음/);
  change(dir, S1, (d) => { d.slides[0].items = [item(3)]; });
  await ok(build(dir));
  const file = join(dir, 'out', FILES.feedback), feedback = readFileSync(file, 'utf8');
  writeFileAtomic(file, feedback.replaceAll('인쇄 단추가 보이지 않아요', '인쇄 단추가 안 보여요'));
  await refused(dir, /실패: 의견 O04: 의견의 말/);
  writeFileAtomic(file, feedback);
  await again();
  change(dir, S1, (d) => { d.slides[0].body = '김나래 씨에게 보임'; });
  await refused(dir, /실패: out\/presentational\.html: P01 의 이름 1곳/);
  assert.notEqual(readRun(dir).phases.briefing.status, 'done');
});
test('texts changed after the consensus, an old or lost picture and a check that contradicts the status stop the command', async (t) => {
  const { dir } = await built(t), agreed = (d) => d.slides.flatMap((s) => [s.who, s.when, s.now, s.head, s.body]).filter(Boolean);
  updateRun(dir, (r) => { for (const p of ['modify', 'after-wording']) Object.assign(r.phases[p], { status: 'done', startedAt: '2026-01-02T03:04:05.000Z' }); });
  change(dir, 'wording/agreed.json', (a) => { a.sha256.push(...[S1, S2].flatMap((f) => agreed(readJson(join(dir, f)))).concat(readJson(join(dir, 'recheck.json')).checks.map((c) => c.evidence)).map(sha256)); });
  assert.match((await ok(build(dir))).out, /다시 만들지 않음/);
  change(dir, S1, (d) => { d.slides[0].head = '합의하지 않은 제목'; });
  await refused(dir, /합의하지 않은 문안 1개: S01 1번째 장 제목\. wording extract 를 실행/);
  change(dir, S1, (d) => { d.slides[0].head = '저장 단추에 대상을 적음'; });
  await ok(build(dir));

  change(dir, S1, (d) => { d.slides[0].cur = d.slides[0].aft = [['#list']]; d.slides[4].aftSteps = click('#menu'); });
  await refused(dir, /실패: 찍지 않았거나 낡은 그림: aft-S01-a:[0-9a-f]{6}\. briefing shoot 를 다시 실행/);
  change(dir, S1, (d) => { d.slides[4].aftSteps = []; });
  await ok(build(dir));
  const { file } = readJson(join(dir, INDEX)).shots[0], picture = readFileSync(join(dir, file));
  put(dir, file, png([1, 2, 3], undefined, { w: 4, h: 4 }));
  await refused(dir, new RegExp(`그림이 없거나 찍은 뒤 바뀜: ${file}`));
  put(dir, file, picture);

  change(dir, 'recheck.json', (r) => { r.checks.find((c) => c.item === item(1)).result = 'unresolved'; });
  await refused(dir, /구현한 항목 S01-1 의 해소 확인이 unresolved 임\. compare 를 다시 실행/);
  removeFile(join(dir, INDEX));
  await refused(dir, /찍은 그림의 기록이 없음: shots\/briefing\/index\.json\. briefing shoot 를 먼저 실행/, 2);
});
test('briefing shoot leaves a row to fill for every slide, with the boxes in pixels of the picture, and names the look as the next step', async (t) => {
  const LOOK = 'agents/briefing-look-S01.json', dir = await briefed(t), shoot = async (...more) => (await ok(pf(dir, 'briefing', 'shoot', ...more))).out;
  updateRun(dir, (r) => { for (const [name, p] of Object.entries(r.phases)) p.status = ['after-wording', 'reports', 'mirror', 'briefing', 'reviews', 'finish'].includes(name) ? 'pending' : 'skipped'; Object.assign(r.phases.compare, { status: 'done', startedAt: '2026-01-02T03:04:05.000Z', elapsedMs: 1, totalElapsedMs: 1 }); });
  const first = await shoot();
  assert.match(first, /찍은 그림 0개[^\n]*\n검토하지 않은 장: S01 1, 2, 3, 4, 5, 6번째, S02 1번째\n할 일: 장을 쓰지 않은 검토 에이전트 2개에 아래 한 줄씩을 그대로 맡김[^\n]*\n {2}다음 파일을 읽고 적힌 대로 함: [^\n]*brief-slides-S01\.md\n[^\n]*brief-slides-S02\.md\n그 뒤: 고칠 점이 있으면 장을 고치고 briefing shoot 를 다시 실행\. 없으면 wording extract\n/);
  const { shots } = readJson(join(dir, INDEX)), cur = shots.find((s) => s.name === 'cur-S01-a'), rows = readJson(join(dir, LOOK)).pictures, { dpr } = readRun(dir).viewports[0];
  assert.deepEqual([rows.length, rows[1].id, rows[1].cur], [6, 'S01 2번째 장', { file: cur.file, sha256: cur.sha256, size: [1440 * dpr, 400 * dpr], boxes: { '#list': [120, 110, 100, 20].map((n) => n * dpr), '#save': [120, 60, 80, 30].map((n) => n * dpr) } }]);
  assert.deepEqual([dpr, rows[2].aft.boxes['#list'][1]], [2, (110 - shots.find((s) => s.name === 'aft-S01-a:review').top) * dpr], 'from the top of the picture');
  assert.equal(readJson(join(dir, 'agents/briefing-look-S02.json')).pictures[0].aft, null);
  lookAtSlides(dir, { fix: (p) => (p.id === 'S01 2번째 장' ? '상자가 다른 단추를 가리킴' : '없음') });
  assert.match(await shoot(), /건너뛴 그림 \d+개[^\n]*\n다음 단계: 14 after-wording\. 그 단계의 명령: briefing shoot 와 장의 검토를 아직 하지 않았으면 [^\n]*wording extract\n/);
  change(dir, S1, (d) => { d.slides[1].head = '고친 제목'; });
  assert.match(await shoot(), /\n검토하지 않은 장: S01 2번째\n/, 'only what changed is looked at again');
});
test('a slide that says something else than its pictures stops the wording and the build, with the replaced values beside it', async (t) => {
  const LOOK = 'agents/briefing-look-S01.json', dir = await briefed(t), rows = () => readJson(join(dir, LOOK)).pictures, shoot = async () => (await ok(pf(dir, 'briefing', 'shoot'))).out;
  updateRun(dir, (r) => { Object.assign(r.phases.compare, { status: 'done', startedAt: '2026-01-02T03:04:05.000Z', elapsedMs: 1, totalElapsedMs: 1 }); });
  await ok(build(dir)); // nobody was asked: a run of an older version has no such rows
  await shoot();
  assert.deepEqual(rows()[1].slide, { now: '', head: '저장 단추에 대상을 적음', body: '나머지는 그대로 둠', result: '일부 고침', changed: ['S01-3 글자 "저장" 대신 "메모 저장"'] });
  assert.deepEqual(readJson(join(dir, 'agents/briefing-look-S02.json')).pictures[0].slide.changed, [], 'no item of this slide or its screen replaced a value');
  const brief = readFileSync(join(dir, 'agents/brief-slides-S01.md'), 'utf8');
  for (const part of ['`fits`: 장의 글과 결과 표시를', '`head` 가 `의견이 가리킨 요소` 와', '### S01 2번째 장\n', join(dir, rows()[1].cur.file), '- 의견: "저장 단추가 무엇을 저장하는지 모르겠어요"\n- 의견이 가리킨 요소: 저장 단추(`#save`)\n- 장의 글: head "저장 단추에 대상을 적음", body "나머지는 그대로 둠"\n- 결과 표시: 일부 고침\n- 바뀐 값: S01-3 글자 "저장" 대신 "메모 저장"\n']) assert.ok(brief.includes(part), part);
  await refused(dir, /검토하지 않은 장: S01 1, 2, 3, 4, 5, 6번째, S02 1번째/);

  lookAtSlides(dir, { fits: (p) => (p.id === 'S01 2번째 장' ? '' : '맞음') });
  await refused(dir, /^오류: 글이 그림과 맞는지 적지 않은 장[^\n]*: S01 2번째\n할 일: [^\n]*\n[^\n]*brief-slides-S01\.md\n장의 글을 고쳤으면/m);
  assert.doesNotMatch(readFileSync(join(dir, 'agents/brief-slides-S01.md'), 'utf8'), /### S01 1번째/, 'only what is left');
  lookAtSlides(dir, { fits: (p) => (p.id === 'S01 2번째 장' ? '다름: 글자가 메모 저장으로 바뀌었는데 그대로라고 함' : '맞음.') });
  const wrong = /글이나 결과 표시가 그림과 다른 장 1개\n {2}S01 2번째 장\(briefing\/S01\.json 의 slides\[1\]\): 다름: 글자가 [^\n]*\n {4}장의 글: head [^\n]*\n {4}결과 표시: 일부 고침\n {4}바뀐 값: S01-3 [^\n]*\n할 일: [^\n]*items 에 더함[^\n]*\n3번 고쳐서 [^\n]*\n[^\n]*\n {2}node "[^"\n]*pf\.mjs" briefing shoot --run "[^"\n]*"\n/;
  await refused(dir, wrong);
  updateRun(dir, (r) => { r.phases['after-wording'].metrics = { slidesSkipped: true }; });
  await refused(dir, wrong); // no pictures is no reason once somebody saw that the words are wrong
  assert.match(await shoot(), wrong, 'taking the pictures again takes no answer back');

  change(dir, S1, (d) => { d.slides[1].items = [item(6)]; });
  await refused(dir, /그림을 찍은 뒤 장이 바뀌었거나 찍지 않은 화면: S01\n할 일: briefing shoot/);
  assert.match(await shoot(), /\n검토하지 않은 장: S01 2번째\n/);
  await ok(build(dir)); // `wording extract --no-look` said that nobody can look
  updateRun(dir, (r) => { r.phases['after-wording'].metrics = {}; });
  await refused(dir, /검토하지 않은 장: S01 2번째\n/);
  lookAtSlides(dir);
  await ok(build(dir));
  change(dir, 'look-made.json', (v) => { v.records[LOOK].rows[1].slide.changed = []; });
  await refused(dir, /briefing shoot 를 실행/); // looked at with other values than there are now
  change(dir, LOOK, (v) => { for (const p of v.pictures) { delete p.slide; delete p.fits; } });
  removeFile(join(dir, 'look-made.json')); // an older version had none of them
  await ok(build(dir));
});
test('a slide that says that nothing was done names the text that its box shows now, else the build stops', async (t) => {
  const dir = await briefed(t);
  updateRun(dir, (r) => { Object.assign(r.phases.compare, { status: 'done', startedAt: '2026-01-02T03:04:05.000Z', elapsedMs: 1, totalElapsedMs: 1 }); });
  const shoot = async () => (await ok(pf(dir, 'briefing', 'shoot'))).out, texts = (side, list) => change(dir, INDEX, (d) => { for (const s of d.shots) if (s.name.startsWith(side) && s.boxes['#save']) s.texts = { '#save': list }; });
  texts('cur-', ['A1', '2층 자리']);
  await shoot();
  lookAtSlides(dir);
  await ok(build(dir)); // a picture of an older version has no texts, and nothing is asked
  removeFile(join(dir, OUT));
  texts('aft-', ['A1', '이용 가능']);
  await refused(dir, /그림을 찍은 뒤 장이 바뀌었거나/);
  await shoot();
  lookAtSlides(dir);
  const wrong = /글이나 결과 표시가 그림과 다른 장 1개\n {2}S01 5번째 장\(briefing\/S01\.json 의 slides\[4\]\): 결과 표시가 "그대로 둠" 이고 상자 안 글자가 두 화면에서 다른데[^\n]*\n[^]*\n {4}상자 안 글자: 현재 화면에만 "2층 자리"\. 개선 화면에만 "이용 가능"\n할 일: /;
  await refused(dir, wrong);
  assert.match(readFileSync(join(dir, 'agents/briefing-look-S01.json'), 'utf8'), /"이용 가능"/);
  change(dir, S1, (d) => { d.slides[4].body = '층 표시가 이용 가능으로 바뀜'; });
  assert.doesNotMatch(await shoot(), /다른 장 1개/);
  assert.match(readFileSync(join(dir, 'agents/brief-slides-S01.md'), 'utf8'), /- 상자 안 글자: 현재 화면에만 "2층 자리"\. 개선 화면에만 "이용 가능"\n/);
  lookAtSlides(dir);
  const r = await build(dir);
  assert.doesNotMatch(r.err, /상자 안 글자/, 'one true sentence ends it');
  for (const n of [1, 2, 3]) { // the seats may take the word out each time
    change(dir, S1, (d) => { d.slides[4].body = `나머지는 그대로 둠 ${n}`; });
    const out = await shoot();
    if (n < 3) assert.match(out, new RegExp(`S01 5번째 장\\([^\\n]*말하지 않음\\. 고쳐서 다시 본 횟수 ${n}\\n`)); else assert.match(out, /더 막지 않는 장: S01 5번째 장\./);
  }
  lookAtSlides(dir);
  assert.doesNotMatch((await build(dir)).err, /그림과 다른 장/);
  assert.ok(madeLines(dir).join('\n').includes('상자 안 글자가 달라졌는데 장의 글이 말하지 않은 채 남은 장 1개\n  S01 5번째 장 상자 안 글자: 현재 화면에만 "2층 자리". 개선 화면에만 "이용 가능"'));
});
test('a slide with the result 고침 that says only that nothing changed is sent back, three times at most, and an honest one is not', async (t) => {
  const dir = await briefed(t), NTH = 'S01 2번째 장', change1 = (head, body) => change(dir, S1, (d) => { Object.assign(d.slides[1], { head, body }); });
  updateRun(dir, (r) => { Object.assign(r.phases.compare, { status: 'done', startedAt: '2026-01-02T03:04:05.000Z', elapsedMs: 1, totalElapsedMs: 1 }); });
  change(dir, INDEX, (d) => { for (const s of d.shots) if (s.boxes['#save']) s.texts = { '#save': [s.name.startsWith('cur-') ? '2층 자리' : '2층 자리 · 예약 마감'] }; });
  const shoot = async () => (await ok(pf(dir, 'briefing', 'shoot'))).out, denied = new RegExp(`${NTH}\\([^\\n]*: 결과 표시가 "일부 고침" 이고 상자 안 글자가 두 화면에서 다른데 장의 글은 바꾸지 않았다고만 함`);
  change1('층수라는 말은 그대로 두고 상태를 덧붙임', '나머지는 바꾸지 않음');
  assert.doesNotMatch(await shoot(), denied);
  for (const n of [0, 1, 2]) { change1('자리 층수 표시는 현재대로 둠', `2층 자리라는 글자를 바꾸지 않음 ${n}`); assert.match(await shoot(), denied); }
  change1('자리 층수 표시는 현재대로 둠', '2층 자리라는 글자를 바꾸지 않음 3');
  const out = await shoot();
  assert.doesNotMatch(out, denied);
  assert.match(out, new RegExp(`더 막지 않는 장: [^\\n]*${NTH}`));
});
test('a slide that is refused in every form stops nothing after three mended ones, and the user reads why', async (t) => {
  const dir = await briefed(t), NTH = 'S01 2번째 장', shoot = async () => (await ok(pf(dir, 'briefing', 'shoot'))).out, mend = (text) => change(dir, S1, (d) => { d.slides[1].body = text; });
  updateRun(dir, (r) => { Object.assign(r.phases.compare, { status: 'done', startedAt: '2026-01-02T03:04:05.000Z', elapsedMs: 1, totalElapsedMs: 1 }); });
  const refuse = (why) => lookAtSlides(dir, { fits: (p) => (p.id === NTH ? `다름: ${why}` : '맞음') }), again = (n) => new RegExp(`${NTH}\\([^\\n]*: 다름: 까닭 ${n}${n ? `\\. 고쳐서 다시 본 횟수 ${n}` : ''}\\n`);
  await shoot();
  refuse('까닭 0');
  for (const _ of [1, 2, 3, 4, 5]) { await shoot(); await refused(dir, again(0)); } // called again and nothing mended: not counted
  for (const n of [1, 2]) {
    mend(`고친 글 ${n}`);
    await shoot();
    refuse(`까닭 ${n}`);
    await refused(dir, again(n));
  }
  mend('고친 글 1'); // an older form again is another try too, else two forms could take turns
  assert.match(await shoot(), /검토하지 않은 장: S01 2번째\n/, 'the third one is looked at like the others');
  refuse('까닭 3');
  assert.match(await shoot(), new RegExp(`여러 번 고쳐도 검토와 맞지 않아 더 막지 않는 장: ${NTH}\\. 까닭은 결과 보고에 나옴\\n`));
  const { err } = await build(dir);
  assert.doesNotMatch(err, /그림과 다른 장/);
  assert.match(madeLines(dir).join('\n'), new RegExp(`\\n검토자가 그림과 다르다고 한 채 남은 장 1개\\n {2}${NTH} 다름: 까닭 3(\\n|$)`));

  lookAtSlides(dir, { fits: (p) => (p.id === 'S01 3번째 장' || p.id === NTH ? '다름: 다른 장' : '맞음') });
  const other = (await build(dir)).err;
  assert.match(other, /그림과 다른 장 1개\n {2}S01 3번째 장/, 'each slide has a count of its own');
  lookAtSlides(dir);
  assert.doesNotMatch(madeLines(dir).join('\n'), /한 채 남은 장/);
});
test('an agent that writes the record of the slides again with nothing but its words keeps them, and the build goes on', async (t) => {
  const dir = await briefed(t), LOOK = 'agents/briefing-look-S01.json', rows = () => readJson(join(dir, LOOK)).pictures;
  updateRun(dir, (r) => { Object.assign(r.phases.compare, { status: 'done', startedAt: '2026-01-02T03:04:05.000Z', elapsedMs: 1, totalElapsedMs: 1 }); });
  await ok(pf(dir, 'briefing', 'shoot'));
  lookAtSlides(dir);
  const whole = rows();
  writeJson(join(dir, LOOK), { pictures: whole.map(({ id, saw, fits, fix }) => ({ id, saw, fits, fix })) });
  await ok(build(dir));
  const shot = await ok(pf(dir, 'briefing', 'shoot'));
  assert.doesNotMatch(shot.out, /검토하지 않은 장|비운 칸/);
  assert.deepEqual(rows(), whole);
  change(dir, S1, (d) => { d.slides[1].body = '고친 글'; });
  assert.match((await ok(pf(dir, 'briefing', 'shoot'))).out, /검토하지 않은 장: S01 2번째\n[^]*agents\/briefing-look-S01\.json 에서 비운 칸: S01 2번째 장\. 까닭: 장이나 그림이 바뀜\n/);
});
test('briefing build waits for the slides and the reports', async (t) => {
  const dir = await briefed(t);
  removeFile(join(dir, 'out', FILES.proposals));
  await refused(dir, /단계에 필요한 파일이 없음: out\/01-uiux-improvement\.html/, 2);
  removeFile(join(dir, S2));
  await refused(dir, /장이 없는 화면: S02\. briefing\/S02\.json 을 references\/briefing\.md 대로 쓰고, briefing shoot 와 장의 검토를/);
  assert.throws(() => briefingProblems(dir), { message: /브리핑이 없음: out\/presentational\.html\. briefing build 를 먼저 실행/, exitCode: 2 });
});
