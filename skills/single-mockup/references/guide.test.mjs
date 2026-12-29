// guide.mjs 시험(node:test): 안내 초안의 문장이 보고와 단일 파일의 값에 맞는 것만 나오는지
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { needBrowser, openBrowser } from '../../../scripts/test-fixtures/find-browser.mjs';
import { build, readArgs } from './build-single.mjs';
import { draftGuide, guideText, openSlots, staleLines } from './guide.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const page = (title, css, body = '') => '<!doctype html><html><head><meta charset="utf-8"><title>' + title + '</title>'
  + css.map((c) => '<link rel="stylesheet" href="' + c + '">').join('') + '</head><body><h1>' + title + '</h1>' + body + '</body></html>';
const PLAIN = { 'index.html': page('출고 현황', ['a.css', 'b.css'], '<a href="about.html">도움말</a><script src="app.js"></script>'), 'about.html': page('도움말', ['a.css', 'b.css']),
  'a.css': 'body { margin: 0 }', 'b.css': 'body { color: red }', 'app.js': 'var x = 1;' };
const TABLE = { version: 1, clock: { recorded: '2026-12-01T00:00:01.000Z' }, apiPrefixes: ['/api'], routes: [{ method: 'GET', path: '/api/orders', query: '', seq: [{ status: 200, headers: {}, body: '{}', enc: 'utf8' }] }] };
const seen = (more) => ({ browser: { ran: true, firstLoadMs: 101, detail: [], lists: { nearest: [] }, allowed: [], ...more } });

// 사이트 폴더를 진짜로 빌드해 초안을 냄
function made(t, files, { mock = TABLE, args = [], compare = seen(), ledger = '' } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guide-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  Object.entries(files).forEach(([name, data]) => { fs.mkdirSync(path.dirname(path.join(dir, 'site', name)), { recursive: true }); fs.writeFileSync(path.join(dir, 'site', name), data); });
  const at = (name) => path.join(dir, name);
  if (mock) fs.writeFileSync(at('mock.json'), JSON.stringify(mock));
  fs.writeFileSync(at('ledger.jsonl'), ledger);
  const pages = Object.keys(files).filter((f) => /\.html$/.test(f) && f !== 'index.html');
  const report = build(readArgs([at('site'), '--entry', 'index.html'].concat(pages.length ? ['--pages', pages.join(',')] : [], mock ? ['--mock', at('mock.json')] : ['--clock', 'off'], args, ['--out', at('목업.html')])));
  const w = { html: fs.readFileSync(at('목업.html')), name: '목업.html', build: JSON.parse(JSON.stringify(report)), check: null, compare, ledger: at('ledger.jsonl') };
  const draft = draftGuide(w, '2026-12-28');
  return { w, draft, text: guideText(draft), file: at('목업.html') };
}

test('작은 목업: 그림과 글꼴이 있다거나 큰 파일이라거나 몇 초 걸린다는 말이 없고, 해당 없는 줄은 빠짐', (t) => {
  const { w, draft, text } = made(t, PLAIN);
  assert.match(text, /^\| `목업\.html` \| 화면 목업 파일 하나\([\d,]+바이트\)입니다\. 페이지 2개, 화면 코드, 화면 데이터가 들어 있습니다 \|$/m);
  assert.ok(text.includes(w.html.length.toLocaleString('en-US') + '바이트'));
  assert.doesNotMatch(text, /큰 파일|몇 초|--mock-asset|@font-face|로그인|바깥 사이트|화면 안 주소|둘 다 고치십시오|견본 데이터|한 줄씩|\{\?|undefined|null/);
  assert.match(text, /첫 화면이 1초 안에 열렸습니다/);
  assert.match(text, /같습니다\. 이 파일에서는 비어 있습니다\. 자료 블록은 고치지 마세요/);
  assert.match(text, /주소 끝에 `\?__mp=about\.html`처럼 페이지 이름이 붙습니다/);
  assert.match(text, /^\| `about\.html`\(도움말\) \| [^\n]*`\?__mp=about\.html`을 붙입니다 \|$/m);
  assert.match(text, /^\| `a\.css` \| `index\.html`, `about\.html` \| \{`a\.css`가 꾸미는 것\} \|$/m);
  assert.match(text, /날짜와 시각은 202\d-\d\d-\d\d \d\d:\d\d부터 흐릅니다/);
  assert.deepStrictEqual(openSlots(draft, text), ['{서비스 이름}', '{받는 팀 브라우저}', '{`a.css`가 꾸미는 것}', '{`b.css`가 꾸미는 것}', '{받는 곳}', '{돌려받는 방법}', '{그 밖에 원본과 다른 곳}']);
  assert.strictEqual((text.match(/^### /gm) || []).length, 8);
});

test('든 것이 있으면 그 줄이 나옴: 그림, 글꼴, 같은 규칙, 저장소 값, 바깥 링크, 하위 폴더, 해시 화면, 느린 첫 화면', (t) => {
  const files = { ...PLAIN, 'index.html': page('첫', ['a.css'], '<img src="img/x.png"><a href="https://example.com/">밖</a>'), 'sub/p.html': page('하위', ['../b.css']), 'img/x.png': PNG, 'f.woff2': PNG,
    'a.css': '@font-face { font-family: F; src: url(f.woff2) } .btn, .x { color : red } h1 { background: url(img/x.png) }', 'b.css': '/* .no { a: b } */ @media print { .btn { color: red } }' };
  const storage = path.join(fs.realpathSync(os.tmpdir()), 'guide-storage-' + process.pid + '.json');
  fs.writeFileSync(storage, '{"local":{"token":"x"}}');
  t.after(() => fs.rmSync(storage, { force: true }));
  const compare = seen({ firstLoadMs: 3400, detail: [{ page: 'index.html', hash: '#/report' }] });
  const { text } = made(t, files, { args: ['--storage', storage, '--external', 'keep-links'], compare });
  [/그림, 글꼴, 화면 데이터가 들어/, /약 3초 만에 열렸습니다/, /이 파일의 그림 변수: `--mock-asset-img-x-png`/, /`@font-face`\)는 그림과 글꼴 자료 블록에/, /같은 규칙이 `a\.css`와 `b\.css`에 모두 있습니다\(예: `\.btn`\)/,
    /\| 로그인 \| 로그인한 상태로 열립니다 \|$/m, /`token` 값을 지운 뒤/, /\| 바깥 사이트 링크 \| 인터넷이 될 때만 열립니다 \|/, /맨 위에서 1단계 이상 안쪽 폴더\(예: `C:\\목업`\)/, /열립니다\. 옮길 폴더도 1단계/, /`목업\.html\?__mp=index\.html#\/report`/]
    .forEach((re) => assert.match(text, re));
  assert.doesNotMatch(text, /비어 있습니다/);
});

test('조회와 저장: 근사로 답한 것과 면제한 것이 있을 때만 옮겨 적을 칸이 남고, 원문은 안내가 아니라 할 일로 냄', (t) => {
  const none = made(t, PLAIN).text;
  assert.match(none, /확인할 때 연 화면의 조회는 모두 받아 둔 데이터로 채워졌습니다 \|\n\| 실패로 보이는 조회 \| 확인할 때 연 화면에는 없었습니다 \|\n\| 저장, 삭제 같은 동작 \| 받아 둔 저장, 삭제 요청이 없습니다/);
  const compare = seen({ lists: { nearest: [{ asked: 'GET /api/orders?d=1', answered: 'GET /api/orders' }] }, allowed: [{ kind: 'api', value: 'GET /api/x', reason: '없음', items: ['GET /api/x'] }, { kind: 'console', items: ['오류'] }] });
  const some = made(t, PLAIN, { compare, mock: { ...TABLE, routes: TABLE.routes.concat({ ...TABLE.routes[0], method: 'POST' }) } });
  assert.match(some.text, /\{근사 목록\} \|\n[^\n]*보입니다: \{실패로 보이는 화면\} \|\n[^\n]*\{쓰기 요청의 답\} \|/);
  assert.doesNotMatch(some.text, /\/api\//);
  assert.deepStrictEqual(some.draft.hints.map((h) => h.split(':')[0]), ['근사 목록', '실패로 보이는 화면']);
  // 브라우저 검사를 못 했으면 확인했다고 적지 않음
  assert.doesNotMatch(made(t, PLAIN, { compare: null }).text, /확인한 (화면|PC)|확인할 때/);
});

// 2026-12-29 Windows 의 세션(241w)의 한글 검수가 되풀이해 지적한 문장: 블록과 파일의 수, <이름>, "두 번 나옵니다", 없는 글꼴 크기, 어느 블록의 body 인지, 조회의 어긋남, 받는 곳
test('틀의 문장: 블록의 수와 이름, 글꼴을 정한 규칙, 조회 조건을 이 파일의 사실대로 적고, 채우지 않은 칸처럼 보이는 꺾쇠가 없음', (t) => {
  const asked = { ...TABLE, routes: TABLE.routes.concat({ ...TABLE.routes[0], query: 'state=late' }) };
  const one = made(t, { 'index.html': page('하나', ['css/one.css']), 'css/one.css': 'h1, .x { font-size: 20px; border-radius: 3px }' }).text;
  const two = made(t, { ...PLAIN, 'a.css': 'body { margin: 0; font-family: serif }' }, { mock: asked }).text;
  const many = made(t, { ...PLAIN, 'a.css': 'p { font: 12px/1 serif } .a { font-size: 1px; & b { color: red } }', 'b.css': '/* font-family: x */ h1 { font-size: 1px } h2 { font-size: 1px } @media print { h3 { font-size: 2px } } h4 { font-size: 3px }' }).text;
  const nested = made(t, { ...PLAIN, 'b.css': '.a { font-size: 1px; & b { color: red } }' }).text;
  for (const [text, n, first] of [[one, 1, 'css/one.css'], [two, 2, 'a.css'], [many, 2, 'a.css']]) {
    assert.ok(text.includes('디자인 블록 ' + n + '개뿐입니다') && text.includes('디자인 블록 ' + n + '개 바로 뒤에 그림과 글꼴 자료 블록 ' + n + '개가 이어집니다'), text);
    assert.ok(text.includes('예: `원본 파일: ' + first + '`') && text.includes('까지가 `' + first + '` 블록입니다'), text);
    assert.doesNotMatch(text.replace(/<\/?style[^`]*`/g, ''), /<[가-힣]+>|두 번 나옵니다|블록마다 CSS|해당 규칙/);
    assert.strictEqual(text.split('{받는 곳}').length, 3, '고친 결과와 확인한 결과를 보낼 곳이 같음');
  }
  assert.match(one, /값을 고칩니다\(글꼴 크기, 모서리 등\)\n/);
  assert.match(one, /글꼴 종류\(`font-family`\)를 정한 규칙은 디자인 블록에 없습니다[^\n]*\n {2}- 글꼴 크기\(`font-size`\)는 `css\/one\.css` 블록의 `h1`, `\.x` 규칙에서 고칩니다/);
  assert.match(two, /값을 고칩니다\(색, 여백 등\)\n/);
  assert.match(two, /글꼴 종류\(`font-family`\)는 `a\.css` 블록의 `body` 규칙에서 고칩니다\n {2}- 글꼴 크기\(`font-size`\)를 정한 규칙은 디자인 블록에 없습니다/);
  assert.match(many, /글꼴 종류\(`font`\)는 `a\.css` 블록의 `p` 규칙에서 고칩니다\n {2}- 글꼴 크기\(`font-size`, `font`\)는 `b\.css` 블록의 `h1`, `h2`, `h3` 등의 규칙에서 고칩니다/);
  assert.match(nested, /글꼴 크기\(`font-size`\)는 디자인 블록 안에서 그 속성을 찾아 고칩니다/, '규칙 안의 규칙은 선택자를 읽지 못해도 없다고 하지 않음');
  assert.match(two, /\| 고른 조건\(날짜, 상태 등\)으로 받아 둔 데이터가 없으면, 같은 조회를 다른 조건으로 받아 둔 데이터가 대신 보입니다/);
  assert.match(one, /\| 받아 둔 적 없는 조회 \| 오류나 빈칸으로 보이거나, 조건과 다른 데이터가 보일 수 있습니다\. 확인할/);
});

// 2026-12-29 Codex 세션(251rx)의 한글 검수가 회차마다 지적한 것. 받는 팀에게 나가는 글이라 코드 뒤에서도 조사를 붙임
test('초안의 모든 줄에서 조사를 앞말에 붙여 씀', (t) => {
  const storage = path.join(fs.realpathSync(os.tmpdir()), 'guide-josa-' + process.pid + '.json');
  fs.writeFileSync(storage, '{"local":{"token":"x"}}');
  t.after(() => fs.rmSync(storage, { force: true }));
  const rich = { ...PLAIN, 'index.html': page('첫', ['a.css'], '<img src="img/x.png"><a href="https://example.com/">밖</a>'), 'sub/p.html': page('하위', ['../b.css']), 'img/x.png': PNG, 'f.woff2': PNG,
    'a.css': '@font-face { font-family: F; src: url(f.woff2) } .btn { color: red } h1 { background: url(img/x.png) }', 'b.css': '.btn { color: red }' };
  const lists = { nearest: [{ asked: 'GET /api/orders?d=1', answered: 'GET /api/orders' }] }, allowed = [{ kind: 'api', value: 'GET /api/x', reason: '없음', items: ['GET /api/x'] }];
  const drafts = [made(t, PLAIN), made(t, rich, { args: ['--storage', storage, '--external', 'keep-links'], compare: seen({ firstLoadMs: 3400, detail: [{ page: 'index.html', hash: '#/report' }], lists, allowed }), mock: { ...TABLE, routes: TABLE.routes.concat({ ...TABLE.routes[0], method: 'POST', query: 'a=1' }) } }),
    made(t, { 'index.html': page('하나', ['css/one.css']), 'css/one.css': 'h1 { font-size: 20px }' }, { compare: null }), made(t, { 'index.html': page('하나', []) }, { mock: null, ledger: '{"step":0,"item":"A3 API 응답 출처","status":"done","evidence":"답: 앱 자체 가짜 API"}\n' })];
  const JOSA = /[`)}"'\dA-Za-z] (?:의|를|을|은|는|이|가|에|에서|에게|에는|에서는|에도|로|으로|와|과|도|만|까지|까지가|부터|처럼|라면|이면|이나|입니다)(?=[\s.,|)]|$)/;
  drafts.forEach(({ text }) => assert.deepStrictEqual(text.split('\n').filter((l) => JOSA.test(l)), []));
  // 어느 초안에도 나오지 않은 틀의 줄이 없는지. 새 줄도 위의 검사를 거치게 함
  const seenAt = new Set(drafts.flatMap((d) => d.draft.lines.map((l) => l.at)));
  const all = fs.readFileSync(new URL('handoff-template.md', import.meta.url), 'utf8').split(/\r?\n/);
  assert.deepStrictEqual(all.filter((l, at) => at > all.indexOf('---') + 1 && !seenAt.has(at)), []);
});

test('응답 표가 없는 길, 페이지 하나, 디자인 블록 없는 사이트', (t) => {
  const one = { 'index.html': page('하나', [], '<p>글</p>') };
  const { text } = made(t, one, { mock: null, ledger: '{"step":0,"item":"A3 API 응답 출처","status":"done","evidence":"답: 앱 자체 가짜 API"}\n' });
  assert.match(text, /페이지 1개가 들어 있습니다/);
  assert.match(text, /앱에 들어 있는 견본 데이터입니다\n- 화면의 날짜와 시각은 PC의 날짜와 시각을 따릅니다/);
  assert.match(text, /이 파일은 페이지가 하나입니다/);
  assert.doesNotMatch(text, /실제 화면에서 받아 둔|다른 페이지로 가면|디자인 블록 안|`data-role="mock-assets"`|고치는 법입니다/);
  assert.match(text, /### 4\. [^\n]*\n\n- 이 파일에는 고칠 디자인 블록이 없습니다\n\n### 5\. [^\n]*\n\n- 이 파일에는 고칠 디자인 블록이 없습니다\n\n### 6\. /);
  assert.doesNotMatch(made(t, one, { mock: null }).text, /견본 데이터/);
});

test('다시 빌드해 값이 달라지면 안내에 남은 옛 줄과 지금 줄을 짝지어 냄', (t) => {
  const old = made(t, PLAIN), now = made(t, { ...PLAIN, 'index.html': PLAIN['index.html'].replace('</body>', '<img src="x.png"></body>'), 'x.png': PNG });
  const filled = old.text.replace('{서비스 이름}', '출고');
  const stale = staleLines(now.draft, old.draft.lines, filled);
  assert.strictEqual(stale.length, 1);
  assert.match(stale[0].old, /화면 코드, 화면 데이터가/);
  assert.match(stale[0].now[0], /화면 코드, 그림, 화면 데이터가/);
  assert.deepStrictEqual(staleLines(now.draft, old.draft.lines, filled.replace(stale[0].old, stale[0].now[0])), []);
});

test('안내의 말대로 __mp 를 주소창에서 지우고 열면 첫 페이지, 새로 고치면 같은 페이지가 열림', async (t) => {
  if (!needBrowser(t)) return;
  const { file } = made(t, PLAIN);
  const browser = await openBrowser();
  t.after(() => browser.close());
  const tab = await (await browser.newContext()).newPage();
  const url = pathToFileURL(file).href;
  const shows = (title) => tab.waitForFunction((x) => document.querySelector('h1') && document.querySelector('h1').textContent === x, title, { timeout: 30000 });
  await tab.goto(url);
  await tab.click('text=도움말');
  await shows('도움말');
  assert.match(tab.url(), /\?__mp=about\.html$/);
  await tab.reload();
  await shows('도움말');
  await tab.goto(url);
  await shows('출고 현황');
});
