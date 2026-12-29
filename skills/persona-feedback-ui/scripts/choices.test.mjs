// choices.test.mjs: the values of selects, radio buttons and tabs that nobody chose while the screens were searched.
import { strict as assert } from 'node:assert';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { removeProfile } from './lib/browser-adapter.mjs';
import { choiceLines, noteChoices, noteShown, unchosen, unkept } from './lib/choices.mjs';
import { createRun, writeJson } from './lib/run-state.mjs';
import { main } from './pf.mjs';

const field = (selector, name, labels, now, at = () => null) => ({ selector, name, count: labels.length, now: [now], values: labels.map((l) => ({ value: l, label: l, at: at(l) })) });
const left = (session, told) => unchosen(session, told).map((c) => [c.selector, c.left]);

test('a value counts as chosen once the screen has shown it, and a line in coverage.json or a step of the plan answers for the rest', () => {
  const session = { choices: {} }, floors = (now) => [field('#floor', '층', ['모든 층', '2층', '3층', '4층'], now)];
  for (const now of ['모든 층', '3층', '모든 층']) noteChoices(session, floors(now));
  assert.deepEqual(left(session), [['#floor', ['2층', '4층']]]);
  assert.deepEqual(left(session, { steps: [{ do: 'fill', selector: '#floor', value: '4층' }] }), [['#floor', ['2층']]]);
  assert.deepEqual(left(session, { unpressed: [{ selector: '#floor', reason: '같은 틀' }] }), []);
  assert.deepEqual(choiceLines(unchosen(session)), ['고르지 않은 값\t층\t#floor\t2층, 4층']);
  assert.deepEqual(unchosen({}), []); // explore.json of an older version
});

test('the same field in each row of a table is one, and a tab is chosen by a press and stays one when its number changes', () => {
  const session = { choices: {} }, at = (l) => `#t-${l.replace(/ \d+/, '')}`;
  for (let i = 1; i < 90; i++) noteChoices(session, [field(`tr:nth-of-type(${i}) > td > select`, '', ['대기', '완료'], i === 7 ? '완료' : '대기')]);
  noteChoices(session, [field('#t-새', '', ['새 글 3', '지난 글', '보관'], '새 글 3', at)]);
  noteChoices(session, [field('#t-새', '', ['새 글 2', '지난 글', '보관'], '새 글 2', at)], '#t-보관');
  assert.deepEqual(left(session), [['#t-새', ['지난 글']]]);
  assert.deepEqual(left(session, { steps: [{ do: 'click', selector: '#t-지난 글' }] }), []);
});

test('a value that changed the screen needs a state or a line in coverage.json, the first value and one that changed nothing do not', () => {
  const session = { choices: {} }, floors = (now) => [field('#floor', '층', ['모든 층', '2층', '4층'], now)];
  const choose = (from, to, changed, shown) => { noteChoices(session, floors(from)); noteChoices(session, floors(to)); noteShown(session, floors(from), floors(to), { pressed: '#floor', by: '#floor', changed, shown }); };
  const lost = (told) => unkept(session, told).map((c) => c.left);
  choose('모든 층', '2층', ['#floor'], 9);
  assert.deepEqual(lost(), []);
  choose('2층', '4층', ['#floor', '#seats'], 3);
  choose('4층', '모든 층', ['#seats'], 9);
  assert.deepEqual(lost(), [['4층(보이는 것 3개)']]);
  assert.deepEqual(lost({ steps: [{ do: 'fill', selector: '#floor', value: '4층' }] }), []);
  assert.deepEqual(lost({ steps: [{ do: 'click', selector: '#floor' }] }), [['4층(보이는 것 3개)']]); // a press on the select chooses nothing
  assert.deepEqual(lost({ unpressed: [{ selector: '#floor', reason: '같은 틀' }] }), []);
  assert.deepEqual(choiceLines(unkept(session), '상태로 남기지 않은 값'), ['상태로 남기지 않은 값\t층\t#floor\t4층(보이는 것 3개)']);
  for (const v of session.choices['#floor 층'].values) delete v.start;
  assert.deepEqual([lost(), unkept({})], [[], []]); // explore.json of an older version
});

test('a tab counts as kept by a press on it or on its label', () => {
  const session = { choices: {} }, tabs = (now) => [field('#t-새', '', ['새', '보관'], now, (l) => `#t-${l}`)];
  noteChoices(session, tabs('새'));
  noteChoices(session, tabs('보관'), '#t-보관');
  noteShown(session, tabs('새'), tabs('보관'), { pressed: '#t-보관', by: 'label.old', changed: ['#list'], shown: 4 });
  assert.deepEqual(unkept(session).map((c) => c.left), [['보관(보이는 것 4개)']]);
  for (const selector of ['#t-보관', 'label.old']) assert.deepEqual(unkept(session, { steps: [{ do: 'click', selector }] }), []);
});

test('a field with very many values, and very many fields, stay short in the file and on the screen', () => {
  const session = { choices: {} }, years = Array.from({ length: 5000 }, (_, i) => `${i}년`), one = field('#year', '연도', years, '4000년');
  noteChoices(session, [{ ...one, values: [...one.values.slice(0, 50), one.values[4000]] }]);
  assert.equal(session.choices['#year 연도'].values.length, 51);
  assert.deepEqual(choiceLines(unchosen(session)), ['고르지 않은 값\t연도\t#year\t0년, 1년, 2년, 3년, 4년, 5년, 6년, 7년 외 4991개']);
  noteChoices(session, [...'가나다라마바사아자차카타파'].map((n) => field(`#${n}`, n, ['ㄱ', 'ㄴ'], 'ㄱ')));
  const lines = choiceLines(unchosen(session));
  assert.deepEqual([lines.length, lines.at(-1)], [11, '고르지 않은 값이 있는 곳 4개 더 있음']);
});

describe('in the browser', { skip: SKIP }, () => {
  const LONG = { timeout: 300000 }, MOCK = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>예약</title></head><body><header><h1>열람석 예약</h1><a href="#">도움말</a></header>
    <section id="list"><select id="floor" aria-label="층"><option value="">모든 층</option><option value="2">2층</option><option value="4">4층</option><option disabled>5층</option></select>
    <label><input type="radio" name="way" id="window" checked>창가</label><label><input type="radio" name="way" id="inner">안쪽</label>
    <div role="tablist"><button role="tab" aria-selected="true" id="today">오늘</button><button role="tab" id="tomorrow">내일</button></div>
    <select id="year" aria-label="연도"></select><p id="seats"></p><button id="go">예약하기</button></section>
    <section id="done" style="display:none"><h2>예약을 마쳤습니다</h2><button id="again">처음으로</button></section>
    <script>const $ = (id) => document.getElementById(id), draw = () => { $('seats').textContent = $('floor').value === '4' ? '' : '창가 자리가 있습니다'; };
    for (let i = 0; i < 3000; i++) $('year').add(new Option((1900 + i) + '년', i)); $('floor').onchange = draw; draw();
    $('go').onclick = () => { $('list').style.display = 'none'; $('done').style.display = 'block'; }; $('again').onclick = () => { $('done').style.display = 'none'; $('list').style.display = 'block'; };</script></body></html>`;
  let root, runDir;
  const pf = async (...args) => {
    let out = '', err = '';
    const code = await main(args, { cwd: runDir, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
    return { code, out, err };
  };
  const names = ['TEMP', 'TMP', 'TMPDIR'], was = names.map((n) => process.env[n]), click = (selector) => ({ do: 'click', selector, value: '' });
  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'pf-choices-'));
    for (const n of names) process.env[n] = root;
    writeFileSync(join(root, 'a.html'), MOCK);
    runDir = createRun({ mock: join(root, 'a.html'), cwd: root });
    const first = await pf('preflight');
    assert.equal(first.code, 0, first.err);
  });
  after(() => { names.forEach((n, i) => { if (was[i] === undefined) delete process.env[n]; else process.env[n] = was[i]; }); removeProfile(root); });
  const plan = (screens, unpressed = [], reason = '같은 틀') => {
    writeJson(join(runDir, 'screen-plan.json'), { schemaVersion: 1, groups: [{ id: 'g', name: 'g', screens: Object.keys(screens) }],
      screens: Object.entries(screens).map(([id, states]) => ({ id, title: 't', route: '', scope: 'screen', viewport: 'desktop', priority: 1, tasks: ['t'], observed: [], cautions: [], states: Object.entries(states).map(([key, steps]) => ({ key, caption: key, steps, ready: null, clip: null })) })) });
    writeJson(join(runDir, 'coverage.json'), { schemaVersion: 1, unpressed: unpressed.map((selector) => ({ screen: 'S01', selector, name: '', reason })), notReached: [] });
  };

  test('explore names what was not chosen, and preflight goes on once it was chosen, planned or given a reason', LONG, async () => {
    const linesOf = (text) => text.split('\n').filter((l) => l.startsWith('고르지 않은 값\t')).map((l) => l.split('\t').slice(2));
    const YEAR = ['#year', '1901년, 1902년, 1903년, 1904년, 1905년, 1906년, 1907년, 1908년 외 2991개'], WAY = ['#window', '안쪽'], TAB = ['#today', '내일'];
    assert.deepEqual(linesOf((await pf('explore', 'open')).out), [['#floor', '2층, 4층'], YEAR, WAY, TAB]);
    await pf('explore', 'act', 'click', '--selector', '#tomorrow');
    await pf('explore', 'act', 'fill', '--selector', '#floor', '--value', '2');
    assert.deepEqual(linesOf((await pf('explore', 'snapshot')).out), [['#floor', '4층'], YEAR, WAY]);
    plan({ S01: { a: [], inner: [click('#inner')] } }, ['#year', '#floor'], '해당 없음');
    assert.deepEqual(linesOf((await pf('preflight')).err).map(([s]) => s), ['#floor', '#year'], 'that is no reason');
    plan({ S01: { a: [], inner: [click('#inner')] } }, ['#year']);
    const stopped = await pf('preflight');
    assert.equal(stopped.code, 1);
    assert.deepEqual(linesOf(stopped.err), [['#floor', '4층']]);
    assert.match(stopped.err, /coverage\.json 의 unpressed 에 위 선택자마다 한 줄로 까닭을 적은 뒤 다시 실행\. '없음' 은 까닭이 아님/);
    plan({ S01: { a: [], inner: [click('#inner')], none: [{ do: 'fill', selector: '#floor', value: '4' }] } }, ['#year']);
    const good = await pf('preflight');
    assert.equal(good.code, 0, good.err);
    assert.doesNotMatch(good.out, /본문이 하나도/); // a filtered list is a state of its screen
  });

  test('preflight asks for the state of a value that left the list empty, once, with what was not chosen', LONG, async () => {
    await pf('explore', 'open');
    const act = await pf('explore', 'act', 'fill', '--selector', '#floor', '--value', '4');
    assert.equal(act.code, 0, act.err);
    plan({ S01: { a: [] } }, ['#year']);
    const stopped = await pf('preflight');
    assert.equal(stopped.code, 1);
    assert.match(stopped.err, /고르지 않은 값\t[^\n]*#window\t안쪽\n[^\n]*explore 로 하나씩 골라 보고[^\n]*\n상태로 남기지 않은 값\t층\t#floor\t4층\(보이는 것 \d+개\)\n[^\n]*결과가 없는 화면인지 다시 봄\n[^\n]*까닭을 적은 뒤 다시 실행\. '없음' 은 까닭이 아님\n$/);
    plan({ S01: { a: [], none: [{ do: 'fill', selector: '#floor', value: '4' }] } }, ['#year', '#window']);
    const good = await pf('preflight');
    assert.equal(good.code, 0, good.err);
  });

  test('preflight names a state that shows nothing of the only screen, and is quiet once it has a number of its own', LONG, async () => {
    const all = ['#floor', '#year', '#window', '#today'];
    plan({ S01: { a: [], done: [click('#go')], back: [click('#go'), click('#again')] } }, all);
    const one = await pf('preflight');
    assert.equal(one.code, 0, one.err);
    assert.match(one.out, /모두 재생함\n판정: .*\n첫 상태의 본문이 하나도 남지 않는 상태: S01:done\. 다른 화면이면 새 화면 번호로 나눈 뒤 다시 실행/);
    plan({ S01: { a: [], back: [click('#go'), click('#again')] }, S02: { done: [click('#go')] } }, all);
    const two = await pf('preflight');
    assert.equal(two.code, 0, two.err);
    assert.doesNotMatch(two.out, /본문이 하나도/);
  });
});
