// explore.test.mjs: the explore commands on the neutral sample. Browser tests skip with the reason when no Chrome,
// Edge or Chromium is found.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { removeProfile } from './lib/browser-adapter.mjs';
import { changesBetween, dropPassing } from './lib/explore.mjs';
import { createRun, readJson } from './lib/run-state.mjs';
import { main } from './pf.mjs';

const MOCK = fileURLToPath(new URL('../assets/sample/mock-hash.html', import.meta.url));

test('changes between two measurements: appeared, gone, text and state, and nothing when equal', () => {
  const e = (selector, text, attrs = {}, visible = true) => ({ selector, text, role: 'button', dom: { tag: 'button' }, attrs, visible });
  const before = { items: [e('#a', '하나'), e('#b', '둘'), e('#c', '셋', { 'aria-expanded': 'false' }), e('#d', '넷', {}, false)] };
  const now = { items: [e('#a', '하나'), e('#c', '새 셋', { 'aria-expanded': 'true' }), e('#d', '넷')] };
  assert.deepEqual(changesBetween(before, now), ['나타남\tbutton\t넷\t#d', '사라짐\tbutton\t둘\t#b', '글자 바뀜\t셋 > 새 셋\t#c', '펼침 바뀜\tfalse > true\t#c']);
  assert.deepEqual(changesBetween(now, now), []);
});

test('of two looks that take turns without a step, each comes back once at most', () => {
  /** What look() does with the looks. Gives which of them count after it. */
  const see = (session, look, steps) => {
    const now = { look, steps, gone: {} };
    if (session.last) dropPassing(session, now);
    session.last = now;
    if (session.looks[look] !== null) session.looks[look] ??= ['/'];
    return ['a', 'b'].map((k) => Boolean(session.looks[k]));
  };
  // every order of the two looks, each after a wait more, a wait less or none
  const moves = ['a', 'b'].flatMap((look) => [1, 0, -1].map((d) => [look, d]));
  const walk = (session, steps, counted, back, depth) => {
    assert.ok(back.every((n) => n <= 1), JSON.stringify(back));
    if (depth) for (const [look, d] of moves) {
      const next = structuredClone(session), now = see(next, look, steps + d);
      walk(next, steps + d, now, back.map((n, i) => n + (session.looks['ab'[i]] === null && now[i] ? 1 : 0)), depth - 1);
    }
  };
  walk({ looks: {}, same: {}, last: null }, 9, [false, false], [0, 0], 6);
  const session = { looks: {}, same: {}, last: null };
  assert.deepEqual([['a', 0], ['b', 0], ['a', 1], ['b', 2], ['a', 3], ['b', 4]].map(([look, steps]) => see(session, look, steps)),
    [[true, false], [false, true], [true, false], [false, true], [false, false], [false, false]]);
});

describe('explore', { skip: SKIP }, () => {
  let root, runDir;
  const pf = async (...args) => {
    let out = '', err = '';
    const code = await main(['explore', ...args], { cwd: runDir, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
    return { code, out, err };
  };
  const session = () => readJson(join(runDir, 'explore.json'));
  const names = ['TEMP', 'TMP', 'TMPDIR'], was = names.map((n) => process.env[n]);
  before(() => { root = mkdtempSync(join(tmpdir(), 'pf-explore-')); for (const n of names) process.env[n] = root; });
  beforeEach(() => { runDir = createRun({ mock: MOCK, cwd: root }); writeFileSync(join(runDir, 'base.html'), readFileSync(MOCK)); });
  after(() => { names.forEach((n, i) => { if (was[i] === undefined) delete process.env[n]; else process.env[n] = was[i]; }); removeProfile(root); });

  test('open, act and back lead to the same screen again, and pressed elements are counted', { timeout: 300000 }, async () => {
    const opened = await pf('open');
    assert.equal(opened.code, 0, opened.err);
    assert.match(opened.out, /주소: \/\n/);
    assert.match(opened.out, /안 누름\tbutton\t보기\tbutton\[data-open="task:t1"\]/);
    const act = await pf('act', 'click', '--selector', 'a[href="#/requests"]');
    assert.match(act.out, /주소 바뀜: \/ > \/#\/requests\n[^]*나타남\tbutton\t더보기\t#more/);
    assert.match((await pf('act', 'click', '--selector', '#more')).out, /펼침 바뀜\tfalse > true\t#more/);
    assert.match((await pf('act', 'press', '--value', 'Tab')).out, /포커스: button\[data-menu="print"\]/);
    assert.equal(session().steps.length, 3);
    const back = await pf('back');
    assert.match(back.out, /되돌림: press Tab\n주소: \/#\/requests\n[^]*\n누름\tbutton\t더보기\t#more[^]*\tbutton\t인쇄\t/);
    assert.match((await pf('back')).out, /되돌림: click #more/);
    const shown = (await pf('snapshot')).out;
    assert.doesNotMatch(shown, /인쇄/);
    assert.match(shown, /누르지 않은 요소: 이 화면 \d+개/);
    assert.equal(session().steps.length, 1);
    assert.match((await pf('open')).out, /주소: \/\n[^]*\n누름\tlink\t업무 요청\t/);
    assert.deepEqual(session().steps, []);
    assert.deepEqual(readdirSync(root).filter((n) => n.startsWith('pgg-chrome-')), []);
  });

  test('a screen with two addresses is counted once, and another screen at an address of its own is not', { timeout: 300000 }, async () => {
    const page = (path) => `<p>${path}</p><button id="x">${path} 단추</button>`;
    writeFileSync(join(runDir, 'base.html'), `<div id="app"></div><script>const draw = () => { app.innerHTML = location.hash === '#/two' ? '${page('둘')}<a href="#/list">목록으로</a>' : '${page('목록')}<a href="#/two">둘로</a>'; }; addEventListener('hashchange', draw); draw();</script>`);
    assert.match((await pf('open')).out, /이 화면 2개, 지금까지 본 화면 전체 2개/);
    await pf('act', 'click', '--selector', '#x');
    await pf('act', 'click', '--selector', 'a');
    assert.match((await pf('snapshot')).out, /주소: \/#\/two\n[^]*\n안 누름\tbutton\t둘 단추\t#x\n[^]*이 화면 2개, 지금까지 본 화면 전체 2개/);
    await pf('act', 'click', '--selector', 'a');
    const home = (await pf('snapshot')).out;
    assert.match(home, /주소: \/#\/list\n[^]*\n누름\tbutton\t목록 단추\t#x\n누름\tlink\t둘로\t[^]*이 화면 0개, 지금까지 본 화면 전체 1개/);
  });

  test('a screen that first looks different at its second address is one screen once both have looked the same', { timeout: 300000 }, async () => {
    writeFileSync(join(runDir, 'base.html'), `<button id="more" onclick="p.hidden ^= 1">더</button><p id="p" hidden>글</p><a href="#/a" onclick="p.hidden = false">가기</a>`);
    await pf('open');
    await pf('act', 'click', '--selector', 'a');
    assert.match((await pf('snapshot')).out, /\n안 누름\tlink\t가기\t[^]*이 화면 2개, 지금까지 본 화면 전체 3개/, 'nothing says yet that it is the same screen');
    await pf('act', 'click', '--selector', '#more');
    assert.match((await pf('snapshot')).out, /주소: \/#\/a\n[^]*\n누름\tbutton\t더\t#more\n누름\tlink\t가기\t[^]*이 화면 0개, 지금까지 본 화면 전체 0개/);
    assert.match((await pf('open')).out, /\n누름\tbutton\t더\t#more\n누름\tlink\t가기\t[^]*전체 0개/);
  });

  test('a button that shares the selector of a pressed one is shown as not pressed, and a number in the name makes no new button', { timeout: 300000 }, async () => {
    writeFileSync(join(runDir, 'base.html'), `<div id="app"><button data-page="info">신청</button></div><button id="n" onclick="this.textContent = '담기 ' + ++k">담기 0</button>
      <script>let k = 0; app.onclick = () => { app.innerHTML = '<button data-page="info">이전</button>'; };</script>`);
    assert.equal((await pf('open')).code, 0);
    await pf('act', 'click', '--selector', '#n');
    await pf('act', 'click', '--selector', '[data-page]');
    assert.match((await pf('snapshot')).out, /\n안 누름\tbutton\t이전\tbutton\[data-page="info"\]\n누름\tbutton\t담기 1\t#n\n누르지 않은 요소: 이 화면 1개, 지금까지 본 화면 전체 1개/);
    await pf('back');
    assert.match((await pf('snapshot')).out, /\n누름\tbutton\t신청\tbutton\[data-page="info"\]/);
  });

  /** A mock whose addresses first show the same loading message, each for `ms[hash]`. The save button is there from the start. */
  const loading = (names, ms = {}) => `<a href="#/a">A</a><a href="#/b">B</a><button id="save">저장</button><div id="app"></div><script>const V = ${JSON.stringify(names)}, MS = ${JSON.stringify(ms)};
    const draw = () => { const name = V[location.hash]; app.innerHTML = '<p>불러오는 중</p>'; setTimeout(() => { app.innerHTML = '<h1>' + name + '</h1><button>조회</button>'; }, MS[location.hash] ?? 700); }; addEventListener('hashchange', draw); draw();</script>`;
  const QUERY = '#app > button', wait = ['act', 'wait', '--selector', QUERY]; // until it is there, however slow the PC is

  test('addresses that look the same while loading are counted apart', { timeout: 300000 }, async () => {
    writeFileSync(join(runDir, 'base.html'), loading({ '': '처음', '#/a': '주문', '#/b': '고객' }));
    await pf('open');
    for (const args of [wait, ['act', 'click', '--selector', '#save'], ['act', 'click', '--selector', 'a[href="#/a"]']]) assert.equal((await pf(...args)).code, 0);
    assert.match((await pf('snapshot')).out, /주소: \/#\/a\n/);
    await pf(...wait);
    assert.match((await pf('snapshot')).out, /주소: \/#\/a\n[^]*\n안 누름\tbutton\t저장\t#save\n안 누름\tbutton\t조회\t[^]*이 화면 4개, /, 'the start address and another one');
    for (const s of ['#save', QUERY, 'a[href="#/b"]']) await pf('act', 'click', '--selector', s);
    await pf(...wait);
    assert.match((await pf('snapshot')).out, /주소: \/#\/b\n[^]*\n안 누름\tbutton\t저장\t#save\n안 누름\tbutton\t조회\t[^]*이 화면 4개, /, 'two addresses that are not the start');
  });

  test('a start address that shows the same after loading is the same screen', { timeout: 300000 }, async () => {
    writeFileSync(join(runDir, 'base.html'), loading({ '': '주문', '#/a': '주문', '#/b': '고객' }));
    await pf('open');
    for (const args of [wait, ['act', 'click', '--selector', QUERY], ['act', 'click', '--selector', 'a[href="#/a"]'], wait]) assert.equal((await pf(...args)).code, 0);
    assert.match((await pf('snapshot')).out, /주소: \/#\/a\n[^]*\n누름\tlink\tA\t[^]*\n안 누름\tbutton\t저장\t#save\n누름\tbutton\t조회\t[^]*이 화면 2개, 지금까지 본 화면 전체 2개/);
  });

  test('a screen that a busy PC saw loaded first and loading after that is still the same screen after a wait, and after a step back', { timeout: 300000 }, async () => {
    /** The command sees the address of `stuck` while it loads, and the other one loaded. */
    const seen = async (stuck, ...args) => {
      writeFileSync(join(runDir, 'base.html'), loading({ '': '주문', '#/a': '주문' }, { '': 0, '#/a': 0, [stuck]: 1e6 }));
      const r = await pf(...args);
      assert.equal(r.code, 0, r.err);
      return r.out;
    };
    const count = /누름\tlink\tA\t[^]*\n안 누름\tbutton\t저장\t#save\n누름\tbutton\t조회\t[^]*이 화면 2개, 지금까지 본 화면 전체 2개/;
    assert.match(await seen(null, 'open'), /조회/);
    assert.doesNotMatch(await seen('', 'snapshot'), /조회/);
    for (const args of [wait, ['act', 'click', '--selector', QUERY], ['act', 'click', '--selector', 'a[href="#/a"]'], wait]) await seen(null, ...args);
    assert.match(await seen(null, 'snapshot'), count);
    assert.doesNotMatch(await seen('#/a', 'back'), /조회/);
    await seen(null, ...wait);
    assert.match(await seen(null, 'snapshot'), count);
  });

  test('a screen that never rests is shown with the word that it may not be complete', { timeout: 300000 }, async () => {
    writeFileSync(join(runDir, 'base.html'), '<button id="b">저장</button><p id="p"></p><script>setInterval(() => { p.textContent = Math.random(); }, 20)</script>');
    const said = /다 그려지기 전의 화면일 수 있음: 화면이 계속 바뀌고 있거나 PC 가 바쁨/;
    assert.match((await pf('open')).out, said);
    assert.match((await pf('act', 'click', '--selector', '#b')).out, said);
    writeFileSync(join(runDir, 'base.html'), '<button id="b">저장</button>');
    assert.doesNotMatch((await pf('open')).out, /다 그려지기 전/);
  });

  test('addresses that show one message for all of them are counted apart once they differ', { timeout: 300000 }, async () => {
    writeFileSync(join(runDir, 'base.html'), `<a href="#/a">A</a><a href="#/b">B</a><div id="app"></div><script>let ok = false;
      const draw = () => { app.innerHTML = ok ? '<h1>' + location.hash + '</h1><button id="save">저장</button>' : '<p>로그인이 필요함</p><button id="login" onclick="ok = true; draw()">로그인</button>'; }; addEventListener('hashchange', draw); draw();</script>`);
    await pf('open');
    for (const s of ['a[href="#/a"]', 'a[href="#/b"]', 'a[href="#/a"]', '#login', '#save', 'a[href="#/b"]']) assert.equal((await pf('act', 'click', '--selector', s)).code, 0);
    assert.match((await pf('snapshot')).out, /주소: \/#\/b\n[^]*\n안 누름\tbutton\t저장\t#save\n/);
  });

  test('a switch that shows another name after the press is pressed, and a new element in its place is not, also when it is the same switch drawn again', { timeout: 300000 }, async () => {
    writeFileSync(join(runDir, 'base.html'), `<button id="t" onclick="this.textContent = this.textContent === '끔' ? '켬' : '끔'">끔</button><p><button id="u" onclick="this.parentElement.innerHTML = '<button id=u>뒤</button>'">앞</button></p><div id="app"></div>
      <script>let on = false; const draw = () => { app.innerHTML = '<button id="v" aria-pressed="' + on + '">' + (on ? '켬' : '끔') + '</button>'; }; app.onclick = () => { on = !on; draw(); }; draw();</script>`);
    await pf('open');
    for (const s of ['#t', '#u', '#v']) await pf('act', 'click', '--selector', s);
    assert.match((await pf('snapshot')).out, /\n누름\tbutton\t켬\t#t\n안 누름\tbutton\t뒤\t#u\n안 누름\tbutton\t켬\t#v\n누르지 않은 요소: 이 화면 2개, 지금까지 본 화면 전체 2개/);
  });

  test('a file of an older version asks for a new start, and the new start drops what it counted', { timeout: 300000 }, async () => {
    writeFileSync(join(runDir, 'base.html'), '<button id="x">x</button>');
    writeFileSync(join(runDir, 'explore.json'), JSON.stringify({ schemaVersion: 1, viewport: 'desktop', steps: [], seen: { '/ #y': { route: '/', selector: '#y', name: 'y', pressed: false } } }));
    for (const args of [['snapshot'], ['act', 'click', '--selector', '#x'], ['back']]) {
      const r = await pf(...args);
      assert.deepEqual([r.code, r.err], [2, '오류: explore.json 이 예전 형식이라 이어서 할 수 없음. explore open 을 다시 실행\n']);
    }
    assert.match((await pf('open')).out, /이 화면 1개, 지금까지 본 화면 전체 1개/);
    assert.equal((await pf('snapshot')).code, 0);
  });

  test('a value typed into a password field is announced as kept, another value is not', { timeout: 300000 }, async () => {
    writeFileSync(join(runDir, 'base.html'), '<input id="user"><input id="pw" type="password">');
    assert.equal((await pf('open')).code, 0);
    const [user, pw] = [await pf('act', 'fill', '--selector', '#user', '--value', 'kim'), await pf('act', 'fill', '--selector', '#pw', '--value', 'made-up')];
    assert.deepEqual([user, pw].map((r) => [r.code, /주의: 비밀번호 입력란의 값이 explore\.json 에 그대로 저장됨/.test(r.out)]), [[0, false], [0, true]]);
    assert.doesNotMatch(pw.out, /made-up/);
  });

  test('a password that a form puts into the address is a hash on the screen and in the file', { timeout: 300000 }, async () => {
    const secret = 'made ' + 'up&1';
    writeFileSync(join(runDir, 'base.html'), `<form><input name="user" value="kim"><input name="pw" type="password" value="${secret.replace('&', '&amp;')}"><button id="go">로그인</button></form>`);
    assert.equal((await pf('open')).code, 0);
    const outs = [await pf('act', 'click', '--selector', '#go'), await pf('snapshot')], hash = createHash('sha256').update(secret).digest('hex');
    for (const r of outs) assert.ok(r.out.includes(`/?user=kim&pw=sha256:${hash}`), r.out + r.err);
    assert.doesNotMatch(outs.map((r) => r.out).join('') + readFileSync(join(runDir, 'explore.json'), 'utf8'), /made.{1,3}up/);
  });

  test('a password that the page shows elsewhere is a hash on the screen and in the file', { timeout: 300000 }, async () => {
    const secret = 'made' + 'up22';
    writeFileSync(join(runDir, 'base.html'), `<title>t</title><input id="p" type="password" value="${secret}"><button id="go" onclick="document.title = 'pw ' + p.value; go.textContent = '보기: ' + p.value">가</button>`);
    assert.equal((await pf('open')).code, 0);
    const outs = [await pf('act', 'click', '--selector', '#go'), await pf('snapshot')], hash = `sha256:${createHash('sha256').update(secret).digest('hex')}`;
    assert.ok(outs[0].out.includes(`제목 바뀜: t > pw ${hash}`) && outs[1].out.includes(`button\t보기: ${hash}\t#go`), outs.map((r) => r.out + r.err).join(''));
    assert.ok(!(outs.map((r) => r.out).join('') + readFileSync(join(runDir, 'explore.json'), 'utf8')).includes(secret));
  });

  test('a step that fails is not kept', { timeout: 300000 }, async () => {
    assert.equal((await pf('open')).code, 0);
    const r = await pf('act', 'click', '--selector', '##');
    assert.deepEqual([r.code, session().steps], [1, []]);
    assert.match(r.err, /잘못된 선택자/);
    assert.match((await pf('back')).err, /되돌릴 동작이 없음/);
  });

  test('wrong use ends with a message and code 2', async () => {
    for (const args of [['snapshot'], ['open', '--viewport', 'none'], ['open', 'x'], ['act'], ['act', 'jump'], ['act', 'click'], ['act', 'fill', '--selector', '#a'], ['act', 'press'], ['act', 'click', '--force']]) {
      const r = await pf(...args);
      assert.deepEqual([r.code, r.err.startsWith('오류: ')], [2, true], args.join(' '));
    }
  });
});
