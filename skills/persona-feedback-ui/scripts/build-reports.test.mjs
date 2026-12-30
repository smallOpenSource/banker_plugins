// The two reports: what they show, every check once where it passes and once where it fails, and how they look in a real
// browser. The browser part skips with the reason when no Chrome, Edge or Chromium is found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { withBrowser } from './lib/browser-adapter.mjs';
import { FILES, readMaterial, reportProblems } from './lib/build-reports.mjs';
import { hashJson, readJson, readRun, sha256, writeJson } from './lib/run-state.mjs';
import { serve } from './lib/static-server.mjs';
import { decodePng } from './png.mjs';
import { change, item, pf, withoutCombined } from './checkpoint-fixtures.mjs';
import { BLUE, BUTTON, GRAY, RED, finishedRun, ok, png, put } from './report-fixtures.mjs';

const { proposals: F01, feedback: F02 } = FILES, H = (v) => sha256(String(v));
const pagesOf = (dir) => Object.fromEntries([F01, F02].map((f) => [f, readFileSync(join(dir, 'out', f), 'utf8')]));
const between = (html, open, close) => { const s = html.slice(html.indexOf(open)); return s.slice(0, s.indexOf(close, open.length)); };
const cardOf = (html, n) => between(html, `<article class="item" id="item-${item(n)}">`, '</article>');
const limitsOf = (html) => between(html, '<h2 id="limits">', '</main>');
const textOf = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
async function reported(t, options) {
  const dir = await finishedRun(t, options);
  await ok(pf(dir, 'report'));
  return dir;
}
const difference = (more = {}) => ({ pair: 'approved-final', screen: 'S01', state: 'a', probe: null, selector: '#save', property: 'padding', before: '4px', after: '6px', verdict: 'mismatch',
  cause: { code: 'unknown', item: null, seq: null, verifiedBy: null }, derivedFrom: null, declared: false, review: { accepted: false, evidence: '', reviewer: '' }, ...more });
const pushed = (more = {}) => difference({ selector: '#list', property: 'y', before: '110', after: '112', derivedFrom: { selector: '#save', property: 'padding' }, ...more });
const agreed = { verdict: 'expected', pair: 'preview-approved', cause: { code: 'other-item', item: item(7), seq: null, verifiedBy: 'combination-check' }, review: { accepted: true, evidence: '함께 승인한 항목의 결과', reviewer: 'reviewer' } };
/** A recorded change after the approval. */
const record = (seq, id, reason, more) => ({ schemaVersion: 1, seq, item: id, active: true, reason, author: 'writer', beforeSha256: H(seq), afterSha256: H(seq + 1),
  edits: [{ layer: 'html', op: 'replace', find: '<title>메모', text: '<title>메모 (개선안)', copyIds: [] }], stateSteps: [], probeChanges: [], intendedDiffs: [], why: '필요한 보완', ...more });
/** The records that the answer asks for. Returns the next number. */
function recorded(dir) {
  const needed = readJson(join(dir, 'approval-2.json')).approvedItems.flatMap((a) => a.requiredReasons.map((r) => [a.item, r]));
  needed.forEach(([id, reason], i) => writeJson(join(dir, `modify/supplements/${i + 1}-${id}.json`), record(i + 1, id, reason)));
  return needed.length + 1;
}
const factsOf = (html) => between(html, '<h2 id="facts">', '<h2 id="list">');
/** What the checks say when `from` is missing in 01, which has to be there. */
const without = (dir, good, from) => { const html = good[F01].replace(from, ''); assert.notEqual(html, good[F01], `nothing was changed: ${from}`); return reportProblems(dir, { ...good, [F01]: html }).join('\n'); };
const compared = (files, n) => files['preview-compare.json'].entries.find((e) => e.item === item(n));

test('report writes both pages from the answers, the pictures and the comparison', async (t) => {
  const dir = await finishedRun(t), first = await ok(pf(dir, 'report')), pages = pagesOf(dir);
  assert.deepEqual(reportProblems(dir), []);
  assert.equal(readRun(dir).phases.reports.status, 'done');
  assert.deepEqual(Object.keys(readRun(dir).phases.reports.outputs).sort(), [`out/${F01}`, `out/${F02}`]);
  assert.match(first.out, /01-uiux-improvement\.html: \d+\.\dMB/);
  assert.match((await ok(pf(dir, 'report'))).out, /다시 만들지 않음/);
  assert.deepEqual(pagesOf(dir), pages);
  for (const html of Object.values(pages)) {
    assert.match(html, /시험용 응답으로 진행한 실행/);
    assert.doesNotMatch(html, /<script|시안<\/th>|src="|@import|\r/);
    assert.deepEqual([...new Set([...html.matchAll(/<th scope="col">([^<]*)<span/g)].map((m) => m[1]))], ['현재 화면', '개선 화면']);
  }

  const one = cardOf(pages[F01], 1);
  for (const text of ['문제 1', '제안 1', '승인한 안 A: 파랑', '메모 화면: 단추의 색', 'S01-1 의 문제가 보이지 않음', '화면 열기: <a href="mirror.html#memo">대조</a> <a href="modify.html#memo">개선제안본</a> <a href="mock.html#memo">원본</a></p>']) assert.ok(one.includes(text), text);
  assert.match(one, /class="syn" href="02-persona-feedback\.html#syn-O01">합성 01<\/a><span class="pq">저장 단추가/);
  assert.deepEqual([...new Set([...one.matchAll(/data-box="([^"]+)"/g)].map((m) => m[1]))], ['cur-1', 'aft-1']);
  assert.match(cardOf(pages[F01], 3), /<td>저장<\/td><td>메모 저장<\/td>/);
  assert.match(between(pages[F01], `<tr id="item-${item(5)}">`, '</tr>'), /개선 5.*문제 5.*제안 5.*보류\. /);
  assert.match(between(pages[F01], `<tr id="item-${item(5)}">`, '</tr>'), /<td><span class="idb">S01-5<\/span><\/td>/);
  assert.match(pages[F01], /\.idb\{[^}]*white-space:nowrap/, 'the number of an item does not break into two lines');
  assert.match(pages[F01], /개선 항목 8건 가운데 5건을 구현/);
  assert.match(limitsOf(pages[F01]), /시안과 같음 5건, 의도한 차이 0건, 시안과 다름 0건/);
});

test('a finding that became no item stands in 01 with its reason, and nothing is said when there is none', async (t) => {
  const dir = await reported(t, { before: (f) => { f['screen-plan.json'].screens[0].observed = ['저장한 시각이 없음']; f['items.json'].items[1].opinions = ['O01']; f['items.json'].items[3].userObservations = []; f['items.json'].excluded = [{ sources: ['O02', 'U01', 'S01:observed1'], why: '업무 규칙을 <화면> 에서 알 수 없음' }]; } });
  const good = pagesOf(dir), part = between(good[F01], '<h2 id="excluded">', '<h2 id="');
  assert.match(textOf(part), /항목으로 만들지 않은 지적 .*합성 02 .*실제 사용자 관찰 U01: 저장 뒤 아무 안내가 없었다는 전달 S01 조사 기록: 저장한 시각이 없음 업무 규칙을 &lt;화면&gt; 에서 알 수 없음/);
  assert.match(good[F01], /<a href="#excluded">항목으로 만들지 않은 지적<\/a>/);
  assert.match(without(dir, good, '업무 규칙을 &lt;화면&gt; 에서'), /01 항목으로 만들지 않은 지적이나 그 이유가 없음/);
  change(dir, 'items.json', (v) => { delete v.excluded; }); // a run of an older version
  assert.equal(readMaterial(dir).excluded.length, 0);
});

test('the table of opinions has every column, the settings as assumptions and the opinions word by word', async (t) => {
  const dir = await reported(t), html = pagesOf(dir)[F02], whole = between(html, '<table id="opinions">', '</table>');
  assert.match(whole, /<caption>6개 합성 검토 시나리오 - 실제 사용자 자료가 아님<\/caption>/);
  assert.deepEqual([...whole.matchAll(/<th scope="col">([^<]*)</g)].map((m) => m[1]), ['번호', '페르소나와 가상 설정', '화면과 경로', '대상 객체', '의견', '관련 캡처', '근거']);
  const row = (n) => between(whole, `<tr id="syn-O0${n}">`, '</tr>');
  for (const { id, text } of readJson(join(dir, 'opinions.json')).opinions) assert.ok(row(Number(id.slice(1))).includes(`<td class="pq">${text}</td>`), id);
  for (const text of ['합성 01', '사무원', '연령 40세', '경력 1년 (가정)', '디지털 숙련 보통 (가정)', '기기 노트북 (가정)', '과업 조건 급한 업무 (가정)', 'S01 메모', '경로 #memo', '저장 단추', 'S01 처음', '박스 1, 3', '가상 시나리오. 실제 발언, 관찰, 표본 아님']) assert.ok(textOf(row(1)).includes(text), text);
  assert.match(textOf(row(3)), /S02 화면 전반 .*화면 전반 글자가 전체적으로 .*박스 없음/);
  assert.match(textOf(between(html, '<h2 id="unplaced">', '<h2 id="all">')), /화면에서 찾지 못함 합성 04 인쇄 단추가 보이지 않아요/);
  assert.match(between(html, '<h2 id="wide">', '<h2 id="unplaced">'), /data-opinion="O03"/);
  assert.match(between(html, '<h2 id="observations">', '<h2 id="summary">'), /id="obs-U01"><b>U01<\/b> 저장 뒤 아무 안내가 없었다는 전달/);
  // an opinion that no item covers has a number of its own, on the current screen only
  assert.match(between(html, '<li data-opinion="O06">', '</li>'), /<span class="nb">10<\/span>/);
  assert.match(html, /data-box="cur-10"/);
  assert.match(html, /번호 10 없음: 개선 항목이 없는 의견/);
  // a state is called by its caption, in the headings and in the links to the pictures; its key is in the ids only
  assert.match(html, /<h4 id="st-S01-a">처음<\/h4>/);
  assert.doesNotMatch(textOf(html), /S0\d:a|(?:^|\s)a: /);
  assert.match(textOf(between(html, '<h2 id="screens">', '<h2 id="wide">')), /확인 한계: 저장한 뒤의 모습은 확인하지 않음/);
});

test('every check of the reports fails when a page loses what it looks for', async (t) => {
  const dir = await reported(t), good = pagesOf(dir);
  const row = (n, from, to) => (h) => { const r = between(h, `<tr id="syn-O0${n}">`, '</tr>'); return h.replace(r, () => r.replace(from, to)); };
  const inCard = (n, from, to) => (h) => h.replace(cardOf(h, n), () => cardOf(h, n).replace(from, to));
  const other = `url(data:image/png;base64,${png(RED).toString('base64')})`;
  for (const [name, file, spoil, expected] of [
    ['the title of the table', F02, (h) => h.replace('<caption>6개', '<caption>5개'), /02 합성 의견 표의 제목이 다름/],
    ['a column', F02, (h) => h.replace('<th scope="col">근거</th>', ''), /02 합성 의견 표의 열이 다름/],
    ['the name of a column', F02, (h) => h.replace('<th scope="col">관련 캡처</th>', '<th scope="col">캡처</th>'), /02 합성 의견 표의 열이 다름/],
    ['a cell', F02, row(2, /<td>[^<]*<\/td>$/, ''), /02 O02 의 행이 없거나 칸이 모자람/],
    ['a row', F02, (h) => h.replace(`${between(h, '<tr id="syn-O04">', '</tr>')}</tr>`, ''), /행이 5개\. 의견은 6건/],
    ['one letter of an opinion', F02, row(1, '모르겠어요', '모르겠어여'), /02 O01 의 의견이 확정한 글과 다름/],
    ['the bold red of an opinion', F02, row(1, 'class="pq"', ''), /02 O01 의 의견이 확정한 글과 다름/],
    ['the rule of bold red', F02, (h) => h.replace('font-weight:700;color:#c92a2a', 'font-weight:400;color:#c92a2a'), /굵은 붉은색으로 보이는 규칙이 없음/],
    ['an opinion beside its screen', F02, (h) => h.replace(/<li data-opinion="O02">[^]*?<\/li>/, ''), /화면별 의견에 O02 이 없음/],
    ['the number of an opinion', F02, row(1, '합성 01', '01'), /02 O01 의 번호가 합성 번호 형식이 아님/],
    ['the evidence phrase', F02, row(2, '가상 시나리오.', '시나리오.'), /02 O02 의 근거 문구가 없음/],
    ['the mark of an assumption', F02, row(1, '1년 (가정)', '1년'), /02 O01 에 가정 표시가 없는 설정: 경력/],
    ['a setting', F02, row(1, /<li>기기[^<]*<\/li>/, ''), /02 O01 에 빠진 가상 설정: 기기/],
    ['the age', F02, row(1, '연령 40세', ''), /02 O01 의 연령이 없음/],
    ['the title of a screen', F02, row(1, 'S01 메모', 'S01 쪽지'), /02 O01 의 화면이 화면 목록과 다름/],
    ['the object', F02, row(1, '<td>저장 단추</td>', '<td></td>'), /02 O01 의 대상 객체가 비어 있음/],
    ['the picture of an opinion', F02, row(1, /<a href="#st-S01-a">S01 처음<\/a>/, ''), /02 O01 의 관련 캡처가 없음/],
    ['the place of an opinion', F02, (h) => h.replace('<li data-opinion="O02"><span class="nb">2</span>', '<li data-opinion="O02">'), /02 O02 의 박스 번호가 없음/],
    ['a number that is in the picture', F02, (h) => h.replace('<li data-opinion="O02"><span class="nb">2</span>', '<li data-opinion="O02"><span class="nb">42</span>'), /02 O02 의 번호 42 이 그림에 없음/],
    ['a real observation', F02, (h) => h.replace('저장 뒤 아무 안내가 없었다는 전달', ''), /실제 사용자 관찰이 따로 있지 않음: U01/],
    ['the border between real and synthetic', F02, (h) => h.replace('<p id="obs-U01">', '<p id="obs-U01"><a class="syn" href="#syn-O01">합성 01</a>'), /실제 사용자 관찰에 합성 의견이 섞임/],
    ['an item', F01, (h) => h.replace(`${cardOf(h, 1)}</article>`, ''), /01 구현한 항목이 없음: S01-1/],
    ['the problem', F01, inCard(1, '문제 1', ''), /01 S01-1 에 빠진 문제: 문제 1/],
    ['the fix', F01, inCard(1, '제안 1', ''), /01 S01-1 에 빠진 제안: 제안 1/],
    ['the opinion of an item', F01, inCard(1, 'class="pq"', ''), /01 S01-1 에 빠진 의견/],
    ['the comparison', F01, inCard(2, /<table class="cmp">[^]*?<\/table>/, ''), /01 S01-2 의 화면 비교가 없음/],
    ['the number of finished items at the top', F01, (h) => h.replace('가운데 5건을 구현', '가운데 6건을 구현'), /01 머리글의 건수가 항목의 상태와 다름/],
    ['the number of finished items in the facts', F01, (h) => h.replace('<li>구현 5건', '<li>구현 6건'), /01 핵심 사실의 건수가 항목의 상태와 다름/],
    ['the state of the pictures', F01, inCard(2, '<h4>화면 비교: 처음</h4>', '<h4>화면 비교</h4>'), /01 S01-2 의 그림이 어느 상태인지 알리지 않음/],
    ['the boxes of an item', F01, inCard(2, /data-box="[^"]*"/g, ''), /01 S01-2 의 자리를 표시한 박스가 없음/],
    ['the reason of an item that was not done', F01, (h) => h.replace(/(<tr id="item-S01-4">[^]*?<td>)보류\. [^<]*/, '$1'), /01 구현하지 않은 항목의 상태와 이유가 없음: S01-4/],
    ['a limit', F01, (h) => h.replace('<li>S01 삭제: 되돌릴 수 없음</li>', ''), /01 한계 항목에 빠지거나 바뀐 내용이 있음/],
    ['the name of the final screen', F01, (h) => h.replace('<th scope="col">개선 화면<', '<th scope="col">시안<'), /01 그림 제목이 현재 화면, 개선 화면 이 아님/],
    ['one picture', F01, (h) => h.replace('data-side="aft"', ''), /01 한쪽 그림이 없음: 개선 화면/],
    ['the partner of a number', F01, inCard(1, 'data-box="aft-1"', 'data-box="aft-9"'), /01 짝이 없는 박스 번호: 1/],
    ['a box inside the picture', F01, (h) => h.replace('width:8%', 'width:101%'), /01 그림의 0~100% 를 벗어난 박스/],
    ['a picture that was captured', F01, (h) => h.replace(/url\(data:image\/png;base64,[^)]*\)/, other), /01 현재 화면과 개선 화면의 캡처가 아닌 그림 1장/],
    ['the mark of a test', F01, (h) => h.replace('시험용 응답으로 진행한 실행', ''), /01 시험용 응답이라는 표시가 없음/],
    ['the mark of a test in 02', F02, (h) => h.replace('시험용 응답으로 진행한 실행', ''), /02 시험용 응답이라는 표시가 없음/],
    ['freedom from outside pictures', F02, (h) => h.replace('</main>', '<img alt="" src="https://example.com/a.png"></main>'), /02 페이지 밖의 자원/],
    ['freedom from outside styles', F02, (h) => h.replace('<style>', '<style>@import "a.css";'), /02 페이지 밖의 자원: @import/],
    ['the target of a link in the page', F02, (h) => h.replace('id="ps-S01"', ''), /01 끊긴 링크: 02-persona-feedback\.html#ps-S01/],
    ['the target of a link in the other page', F01, (h) => h.replace(`id="item-${item(8)}"`, ''), /02 끊긴 링크: 01-uiux-improvement\.html#item-S01-8/],
    ['unique ids', F02, (h) => h.replace('id="ps-S02"', 'id="ps-S01"'), /02 두 번 나온 id: ps-S01/],
    ['freedom from scripts', F02, (h) => h.replace('</main>', '<script>1</script></main>'), /02 쓸 수 없는 요소: script/],
  ]) {
    const spoiled = spoil(good[file]);
    assert.notEqual(spoiled, good[file], `${name}: nothing was changed`);
    assert.match(reportProblems(dir, { ...good, [file]: spoiled }).join('\n'), expected, name);
  }
  assert.deepEqual(reportProblems(dir, { ...good, [F02]: good[F02].replace('</main>', '<p>https://example.com/a.png</p></main>') }), []); // an address in a text loads nothing
  change(dir, 'approval-1.json', (v) => { v.approvedPanel.rule.assumptionFields.push('disability'); });
  assert.match(reportProblems(dir).join('\n'), /02 P01 에 승인한 가정이 없음: 장애/);
});

test('report stops when the pictures or the page changed after the captures', async (t) => {
  const dir = await reported(t), refused = async (expected, why) => {
    const r = await pf(dir, 'report');
    assert.equal(r.code, 1, why);
    assert.match(r.err, expected);
    assert.match(reportProblems(dir).join('\n'), expected);
  };
  const modify = readFileSync(join(dir, 'out/modify.html')), mock = readFileSync(join(dir, 'out/mock.html'));
  writeFileSync(join(dir, 'out/modify.html'), `${modify} `);
  await refused(/개선 화면 S01:a 이 지금의 out\/modify\.html 에서 찍은 그림이 아님[^]*시안과 비교한 개선본이 지금의 out\/modify\.html 이 아님/);
  writeFileSync(join(dir, 'out/modify.html'), modify);
  writeFileSync(join(dir, 'out/mock.html'), `${mock} `);
  await refused(/현재 화면 S01:a 이 지금의 out\/mock\.html 에서 찍은 그림이 아님/);
  writeFileSync(join(dir, 'out/mock.html'), mock);
  put(dir, 'shots/aft/S01-a.png', png(RED));
  await refused(/그림이 없거나 찍은 뒤 바뀜: shots\/aft\/S01-a\.png/);
  put(dir, 'shots/aft/S01-a.png', png(BLUE));
  assert.deepEqual(reportProblems(dir), []);
});

test('differences from the previews are told at the item, with how far they pushed other elements', async (t) => {
  const dir = await reported(t, { more: (files) => {
    const c = files['preview-compare.json'];
    Object.assign(compared(files, 1), { verdict: 'mismatch', reportText: '안쪽 여백이 4px 에서 6px 로 달라짐', differences: [difference(), pushed()], probes: [] });
    Object.assign(compared(files, 6), { verdict: 'expected', reportText: '함께 승인한 항목 때문에 색이 달라짐', differences: [difference({ ...agreed, property: 'color', before: 'red', after: 'blue' })] });
    c.derivedShifts = [{ screen: 'S01', state: 'a', probe: null, cause: { selector: '#save', property: 'padding' }, maxPx: 2 }];
    c.sideEffects = [difference({ selector: 'title', property: 'text', before: '메모', after: '쪽지' }), difference({ selector: '#list', property: 'pixels', before: 'a', after: 'b' })];
    Object.assign(compared(files, 7), { verdict: 'mismatch', reportText: '글자 가장자리의 픽셀이 다름', differences: [difference({ selector: '#list', property: 'pixels', before: 'a', after: 'b' })] });
    c.pixelChecks = [{ screen: 'S01', state: 'a', changedShare: 0.6, excludedShare: 0.51, unexplained: 0 }, { screen: 'S02', state: 'a', changedShare: 0.5, excludedShare: 0.5, unexplained: 0 }];
    c.skipped = [{ screen: 'S02', state: 'a', probe: null, reason: '시간 부족' }];
  } }), good = pagesOf(dir), html = good[F01], limits = textOf(limitsOf(html));
  assert.match(cardOf(html, 1), /<h4>시안과 다른 점<\/h4><p><span class="badge bad">시안과 다름<\/span>안쪽 여백이 4px 에서 6px 로 달라짐/);
  assert.match(textOf(cardOf(html, 1)), /저장 단추의 안쪽 여백 때문에 밀린 요소의 최대 이동 2px\(S01 처음\)/);
  assert.match(cardOf(html, 6), /의도한 차이<\/span>함께 승인한 항목 때문에/);
  assert.doesNotMatch(cardOf(html, 2), /시안과 다른 점/);
  // a difference of the pixels alone has a name of its own, and the numbers are those of the lists
  assert.match(cardOf(html, 7), /<span class="badge bad">그림만 다름<\/span>글자 가장자리/);
  assert.match(limits, /항목마다 시안과 같음 2건, 의도한 차이 1건, 시안과 다름 1건, .*그림만 다름 1건\. 항목의 대상 밖에서 달라진 곳 2건\(그림만 다름 1건\)/);
  assert.match(limits, /항목의 대상 밖에서 달라진 곳 시안과 다름\. S01 처음, 문서 제목의 글자: 메모 에서 쪽지/);
  assert.match(limits, /그림만 다른 곳\. [^.]*픽셀만 다름 S01 처음, 목록 보기/);
  assert.match(limits, /픽셀 점검이 약한 상태 S01 처음\. 바뀐 요소 때문에 비교에서 뺀 면적 51%/);
  assert.doesNotMatch(limits, /S02 처음\. 바뀐 요소/);
  assert.match(limits, /조합 미점검 S02 처음: 시간 부족/);
  const lost = (from) => without(dir, good, from);
  assert.match(lost(/<h4>시안과 다른 점<\/h4><p><span class="badge bad">[^]*?<\/p>/), /01 S01-1 의 시안과 다른 점이 없음/);
  assert.match(lost(/<li>저장 단추의 안쪽 여백[^]*?<\/li>/), /01 S01-1 의 차이 가운데 알리지 않은 것이 있음/);
  for (const from of [/<li>시안과 비교한 결과[^<]*<\/li>/, /<li>S01 처음\. 바뀐 요소[^<]*<\/li>/, /<li>S02 처음: 시간 부족<\/li>/, /<li>시안과 다름\. S01 처음, 문서 제목[^]*?<\/li>/, /<li>S01 처음, 목록 보기<\/li>/]) assert.match(lost(from), /01 한계 항목에 빠지거나 바뀐/, String(from));
});

test('what was removed, left in conflict, not solved or approved without a preview is told', async (t) => {
  const given = { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(1), option: 'C' }, { target: item(2), action: 'reject' }, { target: item(3), instruction: '더 짧게' }] };
  const dir = await finishedRun(t, { given, more: (files) => {
    files['recheck.json'].checks.find((c) => c.item === item(6)).result = 'unresolved';
    files['modify/approved-check.json'].conflicts = [{ items: [item(6), item(7)], kind: 'interaction', foundIn: { set: 'approved', screen: 'S01', state: 'a', probe: null }, evidence: '색', verdict: 'conflict', why: '색이 서로 덮임', resolution: 'remaining' }];
  } });
  change(dir, 'status.json', (v) => { v.items[item(6)] = { status: 'unresolved', reason: '두 번 고쳐도 남음' }; });
  assert.ok(readJson(join(dir, 'approval-2.json')).approvedWithoutPreview.includes(item(1)));
  const seq = recorded(dir);
  writeJson(join(dir, `modify/supplements/${seq}-${item(7)}.json`), record(seq, item(7), 'accessibility', { active: false }));
  change(dir, 'preview-compare.json', (v) => {
    v.removedRecords = [{ seq, item: item(7), reason: 'accessibility', why: '시안과 다른 색을 만들어 뺌' }];
    for (const e of v.entries) if (!e.previewId) e.verdict = 'not-comparable';
  });
  await ok(pf(dir, 'report'));
  const good = pagesOf(dir), html = good[F01], limits = textOf(limitsOf(html));
  assert.match(cardOf(html, 1), /시안 없이 승인.*승인한 안 C/);
  assert.equal(between(html, '<div class="lead"><b>', '</b>'), '<div class="lead"><b>개선 항목 8건 가운데 승인 4건. 구현 3건, 미해소 1건');
  assert.match(textOf(factsOf(html)), /구현 3건, 보류 2건, 하지 않음 2건, 미해소 1건/);
  assert.match(cardOf(html, 3), /사용자 지시: 더 짧게/);
  assert.match(cardOf(html, 6), /<span class="badge bad">미해소<\/span>.*미해소\. 두 번 고쳐도 남음/);
  assert.match(between(html, `<tr id="item-${item(2)}">`, '</tr>'), /하지 않음\. /);
  assert.match(limits, /보지 못한 조합: .*확인 2에서 보인 적이 없음/);
  assert.match(limits, /최종 화면에서 뺀 보완 S01-7: 시안과 다른 색을 만들어 뺌/);
  assert.match(limits, /남은 충돌 S01-6, S01-7: 색이 서로 덮임/);
  assert.match(limits, /시안이 없어 비교하지 않음 [1-9]건/);
  const problems = (n, from, to = '') => reportProblems(dir, { ...good, [F01]: html.replace(cardOf(html, n), () => cardOf(html, n).replaceAll(from, to)) }).join('\n');
  assert.match(problems(1, '시안 없이 승인'), /01 S01-1 에 시안 없이 승인했다는 표시가 없음/);
  assert.match(problems(6, '미해소'), /01 S01-6 에 미해소 표시가 없음/);
  for (const line of ['S01-7: 시안과 다른 색을 만들어 뺌', 'S01-6, S01-7: 색이 서로 덮임']) assert.match(reportProblems(dir, { ...good, [F01]: html.replace(line, '') }).join('\n'), /한계 항목에 빠지거나 바뀐/, line);
});

test('an approval of a proposal that no browser showed is told in the limits of 01, and only then', async (t) => {
  const line = /확인 2의 제시본을 브라우저로 열지 못하고 경로만 알린 채 승인받음/, dir = await reported(t, { notOpened: '화면이 없는 환경' }), pages = pagesOf(dir);
  assert.match(limitsOf(pages[F01]), line);
  assert.deepEqual(reportProblems(dir, pages), []);
  assert.match(reportProblems(dir, { ...pages, [F01]: pages[F01].replace(/<li>확인 2의 제시본을[^<]*<\/li>/, '') }).join('\n'), /01 한계 항목에 빠지거나 바뀐/);
  assert.doesNotMatch(pagesOf(await reported(t))[F01], line);
});

test('a consensus on the words that ended at its limit is told in the limits of 01', async (t) => {
  const rounds = (n, left, dir) => {
    writeJson(join(dir, 'wording/map.json'), { applied: true });
    for (let i = 1; i <= n; i++) writeJson(join(dir, `wording/round-0${i}/round.json`), { newConsensus: left });
  };
  for (const [n, left, isTold] of [[5, 2, true], [5, 0, false], [2, 0, false]]) {
    const dir = await reported(t), was = pagesOf(dir)[F01];
    rounds(n, left, dir);
    assert.equal(/멈춤/.test(limitsOf(was)), false);
    await rm(join(dir, 'out', F01)); // written again, although no input is new
    assert.equal((await pf(dir, 'report')).code, 0);
    assert.equal(limitsOf(pagesOf(dir)[F01]).includes('문안 합의. 개선 항목의 문안(wording): 5회차 상한에서 멈춤. 마지막 회차의 새 합의 2건은 넣었고 더 검토하지 않음'), isTold, `${n} ${left}`);
  }
});

test('the values that nobody chose are named beside the reason that was given for them', async (t) => {
  const dir = await reported(t, { before: (files) => { files['coverage.json'].unpressed.push({ screen: 'S01', selector: '#floor', name: '층', reason: '같은 모습' }); } }), value = (label, chosen) => ({ value: label, label, at: null, chosen });
  writeJson(join(dir, 'explore.json'), { choices: { '#floor 층': { selector: '#floor', name: '층', count: 3, values: [value('모든 층', true), value('3층', false), value('4층', false)] } } });
  await rm(join(dir, 'out', F01));
  assert.equal((await pf(dir, 'report')).code, 0);
  assert.match(limitsOf(pagesOf(dir)[F01]), /S01 층: 같은 모습\. 골라 보지 않은 값: 3층, 4층</);
});

test('what the run could not show and what lies outside the items is told', async (t) => {
  const probe = { id: 'S01-6-P1', from: { screen: 'S01', state: 'a' }, steps: [{ do: 'press', selector: '', value: 'Tab' }], ready: { selector: '#save' }, expect: [{ selector: '#save', check: 'exists', value: '' }], why: '다른 경로' };
  const dir = await finishedRun(t, { before: (files) => {
    files['screen-plan.json'].screens[0].scope = 'wide';
    files['coverage.json'].notReached = [{ what: '관리자 화면', reason: '들어가는 단추가 없음' }];
    Object.assign(files['previews/changes/g/S01-6-A.json'], { probes: [probe], probeSkipReason: '' });
    const { entries, counts, combination } = files['previews.json'], still = entries.find((e) => e.id === 'V006');
    Object.assign(still, { status: 'no-visible-change', preview: null, elements: null, checks: null, boxes: [], missingReason: '' });
    Object.assign(counts, { ready: counts.ready - 1, noVisibleChange: 1 });
    combination.probesChecked = 1;
  }, more: (files) => {
    files['after-plan.json'].states[1] = { ...files['after-plan.json'].states[1], reason: '단추의 자리가 바뀜', item: item(1), originalReplay: 'intended-change' };
    const [state] = files['spec/S01.json'].states;
    state.aft.boxes = state.aft.boxes.filter((b) => b.item !== item(2));
    compared(files, 6).probes = [{ id: probe.id, passed: true }];
    files['preview-compare.json'].entries.push({ ...compared(files, 1), item: 'DOC', previewId: null, verdict: 'expected', reportText: '문서 제목에 개선안 표시를 붙임',
      differences: [difference({ ...agreed, selector: 'title', property: 'text', before: '메모', after: '메모 (개선안)' })] });
  } });
  change(dir, 'run.json', (v) => { v.base = { ...v.base, byteIdentical: false, transforms: [{ kind: 'css', ref: 'memo.css', sha256: H('css') }] }; });
  writeJson(join(dir, 'preflight.json'), { schemaVersion: 1, headCount: 1, routing: 'none', editability: 'source', editabilityEvidence: { samples: 1, traced: 1, markerSurvivedRerender: null }, scriptKinds: ['js'], external: [], storage: [], titleWrites: 0,
    usesClock: false, usesRandom: false, frameBusting: false, csp: null, srcdocParity: { start: true, mismatchedStates: [] }, limits: [{ code: 'fetch', message: '서버에서 읽는 목록은 비어 있음' }], verdict: 'limited' });
  await ok(pf(dir, 'report'));
  const { [F01]: one, [F02]: two } = pagesOf(dir), limits = textOf(limitsOf(one));
  for (const text of ['실제 사용자 시험은 하지 않음', '접근성 적합 여부를 뜻하지 않음', '확인 조작 1개 가운데 1개가 기대와 같음', '문서 전체에 적용한 변경의 차이 의도한 차이: 문서 제목에 개선안 표시를 붙임', '들어가는 동작이 달라진 상태 S02 처음: 단추의 자리가 바뀜',
    '한쪽 그림에만 박스가 있는 항목 S01-2: 개선 화면에 이 요소가 보이지 않음', '시안에 있던 상자가 없는 항목 S01-2: 시안의 상자 1개가 개선 화면의 그림에 없음', '도달하지 못한 화면 관리자 화면: 들어가는 단추가 없음', '원본 문서의 제한 서버에서 읽는 목록은 비어 있음', '원본은 자산 포함본']) assert.ok(limits.includes(text), text);
  assert.match(cardOf(one, 1), /화면 전체에 걸친 항목/);
  assert.match(cardOf(one, 6), /화면 변화 없음/);
  assert.doesNotMatch(cardOf(one, 1), /화면 변화 없음/);
  assert.match(between(two, '<h3 id="ps-S01">', '<section'), /화면 전반의 예시/);
});

test('a state that only the improved page has, and a state it lost, are shown with the reason', async (t) => {
  const dir = await reported(t, { more: (files) => { Object.assign(files['spec/S02.json'].states[0], { aft: null, aftReason: '개선한 화면에서 들어갈 수 없음' }); } }), good = pagesOf(dir);
  assert.match(good[F02], /개선 화면 없음: 개선한 화면에서 들어갈 수 없음/);
  assert.match(reportProblems(dir, { ...good, [F02]: good[F02].replace(/ data-reason(="[^"]*")?/, '') }).join('\n'), /02 한쪽 그림이 없음: 개선 화면/);
  const next = await reported(t, { more: (files) => {
    files['after-plan.json'].states.push({ screen: 'S01', key: 'n', origin: 'new', aftSteps: [], aftReady: null, reason: '새로 생긴 안내', item: item(1), originalReplay: null });
    const [a] = files['spec/S01.json'].states;
    files['spec/S01.json'].states.push({ ...structuredClone(a), key: 'n' });
  } });
  assert.match(cardOf(pagesOf(next)[F01], 1), /<h4>화면 비교: 새로 생긴 안내<\/h4>/);
  assert.match(pagesOf(next)[F02], /<section data-state="S01:n">/);
});

const rowsIn = (piece) => [...piece.matchAll(/<tr><td>([^]*?)<\/tr>/g)].map((r) => textOf(r[1].replaceAll('</td><td>', ' | ')).trim());
const textsOf = (html, n) => rowsIn(between(cardOf(html, n), '<h4>바뀐 글</h4>', '</table>'));
/** Finds an element of the improved page on S01 by its selector. */
const improved = (files) => (selector) => files['shots/aft/elements.json'].items.find((e) => e.screen === 'S01' && e.selector === selector);

/** Adds the state b of S01, where only the list is, to the documents of a run. */
const detail = {
  before: (files) => {
    files['screen-plan.json'].screens[0].states.push({ key: 'b', caption: '상세를 연 상태', steps: [], ready: null, clip: null });
    const { items } = files['elements.json'];
    items.push({ ...structuredClone(items.find((e) => e.screen === 'S01' && e.selector === '#list')), state: 'b' });
    files['previews.json'].combination.statesChecked = 3;
    files['previews.json'].entries.find((e) => e.id === 'V002').state = 'b';
  },
  more: (files) => {
    const { states } = files['spec/S01.json'], aft = files['shots/aft/elements.json'].items.find((e) => e.screen === 'S01' && e.state === 'b');
    aft.rect = { ...aft.rect, x: 300 };
    states.push(structuredClone(states[0]));
    Object.assign(states[1], { key: 'b' });
    for (const shot of [states[1].cur, states[1].aft]) shot.boxes = [];
    // in its own state the item cannot be seen at all
    for (const shot of [states[0].cur, states[0].aft]) shot.boxes = shot.boxes.filter((b) => b.item !== item(2));
    files['after-plan.json'].states.push({ ...files['after-plan.json'].states[0], key: 'b' });
  },
};

test('an item that was approved with a preview of another state is shown in that state', async (t) => {
  const dir = await reported(t, detail), good = pagesOf(dir), card = cardOf(good[F01], 2), line = '<p class="note">이 변경이 보이는 상태: 상세를 연 상태</p>';
  assert.ok(card.includes(`<h4>화면 비교: 상세를 연 상태</h4>${line}`));
  assert.match(card, /aria-label="S01 상세를 연 상태: 개선 화면"/);
  // measured in the state that is shown: the list at 120 of 1000 before, at 300 after
  assert.match(card, /data-box="cur-2" style="left:12%[^]*data-box="aft-2" style="left:30%/);
  assert.match(cardOf(good[F01], 1), /<h4>화면 비교: 처음<\/h4><table/);
  assert.deepEqual(reportProblems(dir), []);
  assert.match(reportProblems(dir, { ...good, [F01]: good[F01].replace(line, '') }).join('\n'), /01 S01-2 의 그림이 어느 상태인지 알리지 않음/);
});

test('every text that changed is in a table of before and after, at the item, the other screen or the document', async (t) => {
  const dir = await finishedRun(t, { before: (files) => {
    files['items.json'].items[2].wording.push({ selector: '#list', objectLabel: '목록 보기', kind: 'text', before: '목록 보기', after: '메모 저장 목록', at: 'S02:a' });
    files['copy.json'].entries.push({ id: 'C02', item: item(3), option: 'A', text: '메모 저장 목록' }, { id: 'C03', item: item(1), option: 'A', text: '저장하지 못함' });
    files['wording/agreed.json'].sha256.push(sha256('메모 저장 목록'), sha256('저장하지 못함'));
    const { items } = files['elements.json'];
    items.push({ ...structuredClone(items[1]), selector: '#old', text: '예전 안내' });
  }, more: (files) => {
    const page = files['shots/aft/elements.json'], find = (screen, selector) => page.items.find((e) => e.screen === screen && e.selector === selector);
    page.items = structuredClone(page.items).filter((e) => e.selector !== '#old');
    find('S01', '#save').text = '메모 저장';
    find('S02', '#list').text = '메모 저장 목록';
    page.items.push({ ...structuredClone(find('S01', '#list')), selector: '#who', item: item(1), text: '담당 02-555-0142' });
  } });
  inPage(dir, '저장하지 못함');
  await ok(pf(dir, 'report'));
  const good = pagesOf(dir), html = good[F01];
  assert.deepEqual(rowsIn(between(cardOf(html, 1), '<h4>바뀐 글</h4>', '<h4>바뀐 곳')), ['S01 메모(처음), 더한 화면 글자 | 없음 | 담당 02-555-0142 예시 값', 'S01 메모(그림에 없는 때), 더한 화면 글자 | 없음 | 저장하지 못함']);
  assert.deepEqual(textsOf(html, 3), ['S01 메모(처음), 저장 단추, 화면 글자 | 저장 | 메모 저장', 'S02 화면 전반(처음), 목록 보기, 화면 글자 | 목록 보기 | 메모 저장 목록']);
  assert.match(cardOf(html, 1), /예시 값에 든 이름, 번호, 시각, 입력은 [^<]*실제 자료가 아님/);
  assert.doesNotMatch(cardOf(html, 3), /예시 값/);
  const whole = rowsIn(between(html, '<h2 id="document">', '<h2 id="limits">'));
  assert.deepEqual(whole, ['문서 제목 | 메모 | 메모 (개선안)', 'S01 메모(처음), 화면 글자 | 예전 안내 | 없앰']);
  assert.match(without(dir, good, /<tr><td>[^<]*<\/td><td>없음<\/td><td>담당 [^]*?<\/tr>/), /01 S01-1 에 바뀐 글의 전후가 빠짐/);
  assert.match(without(dir, good, /<tr><td>S02 [^<]*<\/td><td>목록 보기[^]*?<\/tr>/), /01 S01-3 에 바뀐 글의 전후가 빠짐/);
  assert.match(without(dir, good, /<tr><td>문서 제목[^]*?<\/tr>/), /01 문서 전체의 바뀐 글이 없음/);
  assert.match(without(dir, good, /<tr><td>[^<]*<\/td><td>예전 안내[^]*?<\/tr>/), /01 문서 전체의 바뀐 글이 없음/);
});

test('words that the user asked for take the place of the ones that were proposed', async (t) => {
  const told = async (words, given, visible = true) => {
    const dir = await finishedRun(t, { given, before: (files) => {
      files['copy.json'].entries.push({ id: 'C02', item: item(3), option: 'A', text: '적어 둠' });
      files['wording/agreed.json'].sha256.push(sha256('적어 둠'));
    }, more: (files) => {
      Object.assign(improved(files)('#save'), { text: words, visible });
      files['diff-catalog.json'].entries.push({ item: item(3), sel: '#save', kind: 'change', text: '저장 단추: 메모 저장', where: '메모(처음)' });
    } });
    recorded(dir);
    await ok(pf(dir, 'report'));
    const html = pagesOf(dir)[F01];
    return [textsOf(html, 3), textOf(between(cardOf(html, 3), '<h4>바뀐 곳</h4>', '<h4>화면')).trim()];
  };
  const [texts, places] = await told('적어 둠', { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(3), instruction: '단추는 적어 둠 으로' }] });
  assert.deepEqual(texts, ['S01 메모(처음), 저장 단추, 화면 글자 | 저장 | 적어 둠']);
  assert.match(places, /저장 단추: 적어 둠/);
  assert.doesNotMatch(places, /메모 저장/);
  const [same, line] = await told('메모 저장', { answer: 'approved' });
  assert.equal(same[0], 'S01 메모(처음), 저장 단추, 화면 글자 | 저장 | 메모 저장');
  assert.match(line, /저장 단추: 메모 저장/);
  const [left, still] = await told('저장', { answer: 'approved' });
  assert.ok(!left.some((r) => r.includes('메모 저장')), left.join('\n'));
  assert.match(still, /저장 단추: 바꾸지 않음/);
  const [gone] = await told('메모 저장', { answer: 'approved' }, false);
  assert.deepEqual(gone.filter((r) => r.includes('저장 단추')), ['S01 메모(처음), 저장 단추, 화면 글자 | 저장 | 없앰']);
});

/** Writes `text` into the improved page of a finished run as if the captures were taken after that. */
function inPage(dir, text) {
  const file = join(dir, 'out/modify.html'), old = readFileSync(file, 'utf8'), now = `${old}<script>const texts = ${JSON.stringify([text])};</script>`;
  writeFileSync(file, now);
  for (const f of readdirSync(dir, { recursive: true }).filter((x) => /\.json$/.test(x))) { const v = readFileSync(join(dir, f), 'utf8'); if (v.includes(sha256(old))) writeFileSync(join(dir, f), v.replaceAll(sha256(old), sha256(now))); }
}
/**
 * The texts and the changed places of item 3, the texts of item 1 and those of no item, when #form of S01 gets `before`
 * and in the improved page `after`: [selector, tag, class, text, more]. An object of such lists has a state each: a, b
 * (on S01 too) or S02:a. `w` is the wording of item 3, or several.
 */
const rebuilt = async (t, w, before, after, { given = { answer: 'approved' }, copy = [], more = () => {}, page = '' } = {}) => {
  const byState = (parts) => Object.entries(Array.isArray(parts) ? { a: parts } : parts), wordings = [w].flat().map((v) => ({ kind: 'text', ...v })), own = byState(before).flatMap(([, parts]) => parts.map(([selector]) => selector));
  const fill = (doc, parts) => {
    const { items } = doc, base = items.find((e) => e.selector === '#list');
    for (const [place, list] of byState(parts)) {
      const at = new Map(), [screen, state] = place.includes(':') ? place.split(':') : ['S01', place];
      for (const [selector, tag, name, text, { inside = '#form', attrs = {}, words = {}, ...rest } = {}] of [['#form', 'div', 'form', ''], ...list]) {
        const pseudo = Object.fromEntries(Object.entries(words).map(([side, content]) => [side, { content, w: 10, h: 10, style: base.style }]));
        at.set(selector, items.push({ ...structuredClone(base), screen, state, selector, text, attrs: { ...base.attrs, ...attrs }, dom: { id: /^#[\w-]+$/.test(selector) ? selector.slice(1) : null, tag, classes: [name].filter(Boolean), parent: at.get(inside) ?? null }, ...pseudo, ...rest }) - 1);
      }
    }
  };
  const two = byState(before).some(([place]) => place === 'b');
  const dir = await finishedRun(t, { given, before: (files) => {
    if (two) {
      files['screen-plan.json'].screens[0].states.push({ key: 'b', caption: '적은 뒤', steps: [{ do: 'fill', selector: '#minutes', value: '45' }], ready: null, clip: null });
      files['previews.json'].combination.statesChecked = 3;
    }
    files['items.json'].items[2].wording = wordings;
    files['copy.json'].entries.find((c) => c.text === '메모 저장').text = wordings[0].after;
    files['wording/agreed.json'].sha256.push(...wordings.map((v) => sha256(v.after)));
    for (const [i, [id, text, option = 'A']] of copy.entries()) { files['copy.json'].entries.push({ id: `C1${i}`, item: id, option, text }); files['wording/agreed.json'].sha256.push(sha256(text)); }
    fill(files['elements.json'], before);
  }, more: (files) => {
    const doc = files['shots/aft/elements.json'], { states } = files['spec/S01.json'], plan = files['after-plan.json'].states;
    if (two) { states.push({ ...structuredClone(states[0]), key: 'b' }); plan.push({ ...plan[0], key: 'b' }); }
    doc.items = doc.items.filter((e) => e.selector !== '#form' && !own.includes(e.selector));
    fill(doc, after);
    for (const v of wordings) files['diff-catalog.json'].entries.push({ item: item(3), sel: v.selector, kind: 'change', text: `${v.objectLabel}: ${v.after}`, where: v.at === 'S01:b' ? '메모(적은 뒤)' : '메모(처음)' });
    more(files);
  } });
  if (page) inPage(dir, page);
  recorded(dir);
  await ok(pf(dir, 'report'));
  assert.deepEqual(reportProblems(dir), []);
  const html = pagesOf(dir)[F01], one = cardOf(html, 1), plain = (rows) => rows.map((r) => r.replace(' 예시 값', ''));
  return { dir, three: cardOf(html, 3).includes('<h4>바뀐 글</h4>') ? plain(textsOf(html, 3)) : [], one: one.includes('<h4>바뀐 글</h4>') ? plain(textsOf(html, 1)) : [], places: [...between(cardOf(html, 3), '<h4>바뀐 곳</h4>', '<h4>화면').matchAll(/<li>([^<]*)/g)].map((x) => x[1]), rest: plain(rowsIn(between(html, '<h2 id="document">', '<h2 id="limits">')).slice(1)) };
};
const ERROR = { selector: '#form > p', objectLabel: '오류 안내', before: '잘못됨', after: '분을 숫자로 적어 주세요' }, KEEP = ['#keep', 'p', 'hint', '나가면 적은 글이 지워짐', { item: item(1) }];
const STANDS = '원래 글은 없음. 같은 자리에 다른 글이 있음'; // what a row says of old words in whose place others stand
const askedFor = { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(3), instruction: '글은 다른 말로' }] };
/** A row of the tables of 01. `label` is the name of the element, `at` the caption of the state. */
const said = (before, after, label = '', at = '처음', kind = '화면 글자') => `S01 메모(${at}), ${label && `${label}, `}${before === null ? '더한 ' : ''}${kind} | ${before ?? '없음'} | ${after ?? '없앰'}`;
/** Compares the rows and the changed places with `expected`: what it does not name is empty. */
const shows = async (t, name, [w, before, after, options], expected) => { const { dir, places, ...rows } = await rebuilt(t, w, before, after, options); assert.deepEqual({ ...rows, places }, { three: [], one: [], rest: [], ...expected, places: expected.places.map((x) => (/^(메모|화면 전반)\(/.test(x) ? x : `메모(처음): ${x}`)) }, name); return dir; };

test('agreed words that moved to another element stay, also when a new element took the place of the old one', async (t) => {
  const old = [['#form > p', 'p', 'error', '잘못됨']], why = (text) => ['#why', 'small', 'hint', text, { item: item(3) }], copy = [[item(1), KEEP[3]]], one = [said(null, KEEP[3])];
  await shows(t, 'agreed', [ERROR, old, [why(ERROR.after), KEEP], { copy }], { three: [said('잘못됨', ERROR.after, '오류 안내')], one, places: [`오류 안내: ${ERROR.after}`] });
  // words that nobody shows are not told as shown: neither when the user asked for others, nor when the agreed ones are hidden
  const gone = { three: [said('잘못됨', null, '오류 안내')], one, places: ['오류 안내: 원래 글을 없앰'] };
  await shows(t, 'others', [ERROR, old, [why('숫자만 적기'), KEEP], { copy, given: askedFor }], { ...gone, three: [...gone.three, said(null, '숫자만 적기')] });
  const hidden = ['#why', 'small', 'hint', ERROR.after, { item: item(3), visible: false }];
  await shows(t, 'hidden', [ERROR, old, [hidden, KEEP], { copy }], gone);
  await shows(t, 'hidden, in the source', [ERROR, old, [hidden, KEEP], { copy, page: ERROR.after }], { ...gone, three: [...gone.three, said(null, ERROR.after, '', '그림에 없는 때')] });
  // nor when another element said them before the change already
  const already = ['#other', 'p', 'note', ERROR.after];
  await shows(t, 'already', [ERROR, [...old, already], [already], { given: askedFor }], { ...gone, one: [] });
});

test('words that are added beside an old text that stays are new words, not a change of the old text', async (t) => {
  const old = [['#form > p', 'p', 'error', '잘못됨']], beside = (text, mark) => ['#why', 'small', 'hint', text, { item: mark }], places = ['오류 안내: 바꾸지 않음'];
  for (const mark of [item(3), null]) await shows(t, `mark ${mark}`, [ERROR, old, [...old, beside(ERROR.after, mark)]], { three: [said(null, ERROR.after)], places });
  // also when another item gave the old text another look, and the user asked for other words
  await shows(t, 'restyled', [ERROR, old, [['#form > p', 'p', 'calm', '잘못됨', { item: item(1) }], beside('숫자만 적기', item(3))], { given: askedFor }], { three: [said(null, '숫자만 적기')], places });
  // a name that was missing before is no old text that stays: an element inside may get it
  const label = { selector: '#form', objectLabel: '입력 칸', kind: 'aria-label', before: null, after: '분 입력' };
  await shows(t, 'a name', [label, old, [...old, ['#why', 'small', 'hint', '', { attrs: { 'aria-label': '분 입력' } }]]], { three: [said(null, '분 입력', '', '처음', '화면 낭독기 이름(aria-label)')], places: ['입력 칸: 분 입력'] });
});

test('words of a button that moved into an element inside it are one change', async (t) => {
  const w = { selector: '#go', objectLabel: '쓰기 단추', before: '쓰기', after: '보고서 쓰기' }, old = [['#go', 'button', 'wide', '쓰기']], button = ['#go', 'button', 'wide', ''], icon = ['#go > i', 'i', 'icon', '', { inside: '#go' }];
  const label = (text, more) => ['#go > span', 'span', '', text, { inside: '#go', ...more }], one = (after) => ({ three: [said('쓰기', after, '쓰기 단추')], places: [`쓰기 단추: ${after}`] });
  await shows(t, 'agreed', [w, old, [button, icon, label('보고서 쓰기')]], one('보고서 쓰기'));
  await shows(t, 'a part of the words', [w, old, [['#go', 'button', 'wide', '쓰기'], ['#go > b', 'b', '', '보고서', { inside: '#go' }]]], one('보고서 쓰기'));
  await shows(t, 'user words', [w, old, [button, icon, label('새 보고서')], { given: askedFor }], one('새 보고서'));
  // what another item put into the element is a thing of its own
  await shows(t, 'another item', [w, old, [button, label('다른 안내', { item: item(1) })], { given: askedFor }], { three: [said('쓰기', STANDS, '쓰기 단추')], one: [said(null, '다른 안내')], places: [`쓰기 단추: ${STANDS}`] });
  // the same words in parts are no change
  await shows(t, 'the same', [w, [...old, ['#note', 'p', '', '오늘 할 일']], [['#go', 'button', 'wide', '보고서 쓰기'], ['#note', 'p', '', '할 일'], ['#note > b', 'b', '', '오늘', { inside: '#note' }]]], one('보고서 쓰기'));
});

test('agreed words that only a new state of the improved page shows are told in that state', async (t) => {
  await shows(t, 'new state', [ERROR, [['#form > p', 'p', 'error', '잘못됨']], [KEEP], { copy: [[item(1), KEEP[3]]], more: (files) => {
    const { items } = files['shots/aft/elements.json'], { states } = files['spec/S01.json'];
    items.push({ ...structuredClone(items.find((e) => e.selector === '#list')), state: 'n', selector: '#why', text: ERROR.after, item: item(3) });
    states.push({ ...structuredClone(states[0]), key: 'n' });
    files['after-plan.json'].states.push({ ...files['after-plan.json'].states[0], key: 'n', origin: 'new', reason: '새로 생긴 안내', item: item(1), originalReplay: null });
  } }], { three: [said('잘못됨', null, '오류 안내'), said(null, ERROR.after, '', '새로 생긴 안내')], one: [said(null, KEEP[3])], places: ['오류 안내: 원래 글을 없앰'] });
});

const GO = { selector: 'button[data-go="r"]', objectLabel: '쓰기 단추', before: '쓰기', after: '보고서 쓰기' }, button = (text, more) => [GO.selector, 'button', 'wide', text, more], link = (text) => ['a.go', 'a', 'go', text];
const paired = { three: [said('쓰기', '보고서 쓰기', '쓰기 단추')], places: ['쓰기 단추: 보고서 쓰기'] }, removed = { three: [said('쓰기', null, '쓰기 단추')], places: ['쓰기 단추: 원래 글을 없앰'] };

test('old and new words are one row only in the same element or as an agreed wording', async (t) => {
  const old = [button('쓰기')], heading = (more) => ['#head', 'h2', '', GO.after, more];
  await shows(t, 'the old words stay', [GO, old, [button('쓰기'), ['#cap', 'small', '', GO.after]]], { three: [said(null, GO.after)], places: ['쓰기 단추: 바꾸지 않음'] });
  for (const more of [{}, { item: item(3) }]) for (const given of [askedFor, undefined]) await shows(t, 'the element got other words, a heading the agreed ones', [GO, old, [button('시작'), heading(more)], { given }], { three: [said('쓰기', '시작', '쓰기 단추'), said(null, GO.after)], places: ['쓰기 단추: 시작'] });
  await shows(t, 'the element got the words of a text that went', [GO, [...old, ['#form > p', 'p', '', GO.after]], [button(GO.after)]], { ...paired, rest: [said(GO.after, null)] });
  await shows(t, 'another tag', [GO, old, [link(GO.after)]], paired);
  await shows(t, 'another tag with other words', [GO, old, [link('양식 열기')], { given: askedFor }], { ...removed, rest: [said(null, '양식 열기')] });
  await shows(t, 'moved', [GO, old, [['#nav', 'nav', '', ''], button(GO.after, { inside: '#nav' })]], paired);
  await shows(t, 'the new words twice', [GO, old, [button(GO.after), ['#two', 'button', '', GO.after, { item: item(3) }]]], { ...paired, three: [...paired.three, said(null, GO.after)] });
  await shows(t, 'hidden', [GO, old, [button('쓰기', { visible: false })]], removed);
  await shows(t, 'hidden, other words in a new element', [GO, old, [button('쓰기', { visible: false }), link('양식 열기')], { given: askedFor }], { ...removed, rest: [said(null, '양식 열기')] });
  await shows(t, 'hidden, the agreed words in a new element', [GO, old, [button('쓰기', { visible: false }), link(GO.after)]], paired);
  await shows(t, 'not approved', [GO, old, old, { given: { answer: 'changed', userText: '이 항목은 빼기', changes: [{ target: item(3), action: 'reject' }] }, copy: [[item(3), '지우지 않은 문안']], page: '지우지 않은 문안' }], { places: [] });
});

test('every state has its own words', async (t) => {
  const p = (text, more) => ['#form > p', 'p', 'error', text, more], both = { a: [p('잘못됨')], b: [p('잘못됨')] };
  const first = said('잘못됨', ERROR.after, '오류 안내'), agreed = `오류 안내: ${ERROR.after}`;
  await shows(t, 'other words in one state', [ERROR, both, { a: [p(ERROR.after)], b: [p('숫자만 적기', { item: item(3) })] }], { three: [first, said('잘못됨', STANDS, '오류 안내', '적은 뒤'), said(null, '숫자만 적기', '', '적은 뒤')], places: [agreed, `메모(적은 뒤): 오류 안내: ${STANDS}`] });
  await shows(t, 'the old words in one state', [ERROR, both, { a: [p(ERROR.after)], b: [p('잘못됨')] }], { three: [first], places: [agreed] });
  // a button whose words depend on the state, its new words in the button or in an element inside it
  const other = { ...GO, before: '보기', after: '보낸 보고서 보기', at: 'S01:b' }, inside = (text) => [button(''), [`${GO.selector} > span`, 'span', '', text, { inside: GO.selector }]];
  for (const now of [(text) => [button(text)], inside]) await shows(t, 'a button by state', [[GO, other], { a: [button('쓰기')], b: [button('보기')] }, { a: now(GO.after), b: now(other.after) }], { three: [...paired.three, said('보기', other.after, '쓰기 단추', '적은 뒤')], places: [...paired.places, `메모(적은 뒤): 쓰기 단추: ${other.after}`] });
});

test('two elements that change their words by state share a row and keep their own words', async (t) => {
  const p = (selector, text, more) => [selector, 'p', 'error', text, more], old = [button('쓰기'), p('#e1', '잘못됨'), p('#e2', '잘못됨')], now = (one, two, more) => [button(GO.after), p('#e1', one), p('#e2', two, more)], hidden = { visible: false }, at = '처음 외 상태 1개', two = '같은 변경이 있는 요소 2개';
  const both = { three: [said('쓰기', GO.after, '쓰기 단추', at)], places: [`메모(${at}): 쓰기 단추: ${GO.after}`] }, empty = said('잘못됨', '빈 칸', two, at);
  await shows(t, 'the words swap', [GO, { a: old, b: old }, { a: now('빈 칸', '날짜 아님'), b: now('날짜 아님', '빈 칸') }], { ...both, rest: [empty, said('잘못됨', '날짜 아님', two, at)] });
  const dir = await shows(t, 'one is hidden first', [GO, { a: [...old.slice(0, 2), p('#e2', '잘못됨', hidden)], b: old }, { a: now('빈 칸', '', hidden), b: now('날짜 아님', '빈 칸') }], { ...both, rest: [empty, said('잘못됨', '날짜 아님', '', '적은 뒤')] });
  // the check looks at the elements of the state, and still finds the words of the other one
  const m = readMaterial(dir), row = m.texts.find((r) => r.after === '날짜 아님');
  row.after = '빈 칸';
  assert.match(reportProblems(dir, pagesOf(dir), m).join('\n'), /01 S01 적은 뒤: 바꾼 뒤의 글이 그 요소의 글이 아님: 빈 칸/);
  // the changed places say of each element what it says in that state
  const w = { selector: '#e1', objectLabel: '시작 안내', before: '잘못됨', after: '빈 칸' };
  await shows(t, 'an agreed one', [w, { a: old.slice(1), b: old.slice(1) }, { a: now('빈 칸', '날짜 아님').slice(1), b: now('날짜 아님', '빈 칸').slice(1) }], { three: [said('잘못됨', '빈 칸', `시작 안내, ${two}`, at), said('잘못됨', '날짜 아님', '시작 안내', '적은 뒤')], rest: [said('잘못됨', '날짜 아님')], places: ['시작 안내: 빈 칸', '메모(적은 뒤): 시작 안내: 날짜 아님'] });
});

test('a part of a text that stays is not told as taken away or added', async (t) => {
  const text = (selector, words, inner) => [[selector, 'p', '', words], [`${selector} > b`, 'b', '', inner, { inside: selector }]], places = ['알림: 오늘 할 방문 3건'];
  let dir;
  for (const selector of ['#msg', '#form > p']) {
    const w = { selector, objectLabel: '알림', before: '오늘 방문 건', after: '오늘 할 방문 3건' }, three = [said(w.before, w.after, '알림')];
    dir = await shows(t, `${selector}, the number stays`, [w, text(selector, w.before, '3'), text(selector, '오늘 할 방문 건', '3')], { three, places });
    await shows(t, `${selector}, another number`, [w, text(selector, w.before, '2'), text(selector, '오늘 할 방문 건', '3')], { three, rest: [said('2', STANDS)], places });
  }
  const label = { selector: '#l', objectLabel: '이름표', before: '이름', after: '담당자 이름 *' };
  await shows(t, 'a sign', [label, text('#l', '이름', '*'), text('#l', '담당자 이름', '*')], { three: [said('이름', label.after, '이름표')], places: [`이름표: ${label.after}`] });
  // the check counts the parts by themselves, so it finds a row for one that stays
  for (const row of [{ before: '3', after: null }, { before: null, after: '3' }]) {
    const m = readMaterial(dir);
    m.texts.push({ ...m.texts.find((r) => r.after === '오늘 할 방문 3건'), ...row });
    assert.match(reportProblems(dir, pagesOf(dir), m).join('\n'), /01 S01 처음: 바뀌지 않은 글이 바뀐 글의 표에 있음: 3/);
  }
  // cells that together read like another text of the page are no text of their own
  const cells = (a, b, other) => [['#other', 'p', '', other], ['#r', 'tr', '', ''], ...[a, b].map((x, i) => [`#r > td:nth-of-type(${i + 1})`, 'td', '', x, { inside: '#r' }])], table = (name, was, now, rest) => shows(t, name, [GO, [button('쓰기'), ...cells(...was)], [button(GO.after), ...cells(...now)]], { ...paired, rest });
  await table('one cell', ['1', '0', '10'], ['1', '2', '10'], [said('0', STANDS), said(null, '2')]);
  await table('one cell and the text', ['전체', '3', '전체 3'], ['전체', '5', '전체 5'], [said('전체 3', '전체 5'), said('3', STANDS), said(null, '5')]);
  // the agreed words stand in one place already and come to another one in parts
  await shows(t, 'agreed words twice', [GO, [button('쓰기'), ...text('#cap', '보고서', '쓰기')], [button(''), ['#in', 'i', '', '보고서', { inside: GO.selector }], ['#in2', 'b', '', '쓰기', { inside: GO.selector }], ...text('#cap', '보고서', '쓰기')]], paired);
});

test('a filled in field, words of the style sheet and an input hint are texts, what a step typed in is not', async (t) => {
  const page = (...parts) => [button(parts.length ? GO.after : '쓰기'), ...parts], field = (value, more = {}) => ['#minutes', 'input', '', '', { attrs: { type: 'text', value, ...more } }], VALUE = '입력란에 채워진 값';
  const select = (n) => [['#kind', 'select', '', '', { attrs: { value: `v${n}` } }], ...[1, 2].map((i) => [`#kind > option:nth-of-type(${i})`, 'option', '', `종류 ${i}`, { inside: '#kind', visible: false, attrs: { value: `v${i}`, selected: i === n } }])];
  const only = (rest, w) => ({ ...paired, rest, ...w });
  await shows(t, 'filled in from the start', [GO, { a: [button('쓰기'), field('')], b: [field('45')] }, { a: page(field('30')), b: [field('45')] }], only([said(null, '30', '', '처음', VALUE)]));
  await shows(t, 'typed in', [GO, { a: [button('쓰기'), field('')], b: [field('')] }, { a: page(field('')), b: [field('45')] }], only([]));
  await shows(t, 'typed in, and the page writes it in another way', [GO, { a: [button('쓰기'), field('')], b: [button('쓰기'), field('45')] }, { a: page(field('')), b: page(field('45분')) }], { three: [said('쓰기', GO.after, '쓰기 단추', '처음 외 상태 1개')], places: [`메모(처음 외 상태 1개): 쓰기 단추: ${GO.after}`] });
  await shows(t, 'a chosen option', [GO, [button('쓰기'), ...select(1)], page(...select(2))], only([said('종류 1', '종류 2', '', '처음', VALUE)]));
  await shows(t, 'a password', [GO, [button('쓰기'), field('', { type: 'password' })], page(field(`sha256:${H('x')}`, { type: 'password' }))], only([]));
  await shows(t, 'an input hint', [GO, [button('쓰기'), field('', { placeholder: '메모' })], page(field('', { placeholder: '한 일' }))], only([said('메모', '한 일', '', '처음', '입력 안내(placeholder)')]));
  const send = (words) => ['#form > b', 'b', '', '보내기', { words }];
  await shows(t, 'words of the style sheet', [GO, [button('쓰기'), send({})], page(send({ after: '"(필수)"' }))], only([said(null, '(필수)')]));
  await shows(t, 'other words of the style sheet', [GO, [button('쓰기'), send({ before: '"새 " / "새 글"' })], page(send({ before: '"지난 "' }))], only([said('새', STANDS), said(null, '지난')]));
  await shows(t, 'a picture of an icon font', [GO, [button('쓰기'), send({})], page(send({ before: '"\ue900"', after: 'url("a.png")' }))], only([]));
});

test('rows of a list are not taken for each other', async (t) => {
  const row = (selector, name, status, more) => [[selector, 'button', 'row', '', more], [`${selector} > small`, 'small', '', `${name} / ${status}`, { inside: selector, ...more }]], own = (n) => `button[data-row="${n}"]`, nth = (n) => `#form > button:nth-of-type(${n})`;
  const words = (at) => [1, 2].map((n) => ({ selector: `${at(n)} > small`, objectLabel: '때와 상태', before: `${n}시 / 열림`, after: `${n}시 / 안 보냄` })), list = (at) => [...row(at(1), '1시', '열림'), ...row(at(2), '2시', '열림')], line = (n) => said(`${n}시 / 열림`, `${n}시 / 안 보냄`, '때와 상태'), places = [1, 2].map((n) => `때와 상태: ${n}시 / 안 보냄`);
  await shows(t, 'sorted', [words(own), list(own), [...row(own(2), '2시', '안 보냄'), ...row(own(1), '1시', '안 보냄')]], { three: [line(2), line(1)], places });
  await shows(t, 'one row is gone', [words(own), list(own), [...row(own(1), '1시', '안 보냄'), ...row(own(2), '2시', '안 보냄', { visible: false })]], { three: [line(1), said('2시 / 열림', null, '때와 상태')], places: [places[0], '때와 상태: 원래 글을 없앰'] });
  const sorted = [...row(nth(1), '2시', '안 보냄'), ...row(nth(2), '1시', '안 보냄')];
  await shows(t, 'sorted, without an attribute', [words(nth), list(nth), sorted], { three: [line(2), line(1)], places });
  await shows(t, 'sorted, without an attribute and without a wording', [GO, [button('쓰기'), ...list(nth)], [button(GO.after), ...sorted]], { ...paired, rest: [said('1시 / 열림', STANDS), said(null, '2시 / 안 보냄'), said('2시 / 열림', STANDS), said(null, '1시 / 안 보냄')] });
});

test('the words of another option than the one of the wording are a change where they stand in the same element', async (t) => {
  const row = (selector, text, more) => [[selector, 'button', 'row', '', more], [`${selector} > small`, 'small', '', text, { inside: selector, ...more }]], own = (n) => `button[data-row="${n}"]`, nth = (n) => `#form > button:nth-of-type(${n})`;
  const list = (at, ...texts) => texts.flatMap((text, i) => (text ? row(at(i + 1), text) : [])), words = (at) => [1, 2].map((n) => ({ selector: `${at(n)} > small`, objectLabel: '때와 상태', before: `${n}시 / 열림`, after: `${n}시 / 안 보냄` }));
  const copy = [[item(3), '보고 전', 'B']], given = { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(3), option: 'B' }] }, was = ['1시 / 열림', '2시 / 열림'];
  const row1 = said(was[0], '1시 / 보고 전', '때와 상태'), row2 = said(was[1], '2시 / 보고 전', '때와 상태'), places = [1, 2].map((n) => `때와 상태: ${n}시 / 보고 전`);
  for (const at of [own, nth]) await shows(t, 'in place', [words(at), list(at, ...was), list(at, '1시 / 보고 전', '2시 / 보고 전'), { given, copy }], { three: [row1, row2], places });
  // what is no such change: rows in another order, a row that is gone, words that nobody agreed on, and a request in words
  const left = (n, now) => said(was[n - 1], now, '때와 상태'), stand = [`때와 상태: ${STANDS}`];
  await shows(t, 'sorted', [words(nth), list(nth, ...was), list(nth, '2시 / 보고 전', '1시 / 보고 전'), { given, copy }], { three: [left(1, STANDS), left(2, STANDS)], rest: [said(null, '2시 / 보고 전'), said(null, '1시 / 보고 전')], places: stand });
  await shows(t, 'a row is gone', [words(own), list(own, ...was), list(own, '1시 / 보고 전', ''), { given, copy }], { three: [row1, left(2, null)], places: [places[0], '때와 상태: 원래 글을 없앰'] });
  for (const more of [{ given, copy: [[item(3), '다른 문안', 'B']] }, { given: { ...given, changes: [{ ...given.changes[0], instruction: '글은 다른 말로' }] }, copy }]) await shows(t, 'not agreed', [words(own), list(own, ...was), list(own, '1시 / 보고 전', '2시 / 보고 전'), more], { three: [left(1, STANDS), left(2, STANDS)], rest: [said(null, '1시 / 보고 전'), said(null, '2시 / 보고 전')], places: stand });
  // a new element of the item in the place of the old one is not the same element
  const p = (text, more) => [['#form > p', 'p', 'error', text, more]];
  await shows(t, 'the same element', [ERROR, p('잘못됨'), p('보고 전'), { given, copy }], { three: [said('잘못됨', '보고 전', '오류 안내')], places: ['오류 안내: 보고 전'] });
  await shows(t, 'a new element', [ERROR, p('잘못됨'), p('보고 전', { item: item(3) }), { given, copy }], { three: [said('잘못됨', STANDS, '오류 안내'), said(null, '보고 전')], places: [`오류 안내: ${STANDS}`] });
});

test('an element whose new words are in an element inside it is not told as emptied', async (t) => {
  const given = { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(3), option: 'B' }] }, copy = [[item(3), '보고 전', 'B']], stand = (before) => [said(before, STANDS, '상태')], left = [`상태: ${STANDS}`];
  for (const selector of ['#form > p', '#st']) {
    const w = { selector, objectLabel: '상태', before: '열림', after: '안 보냄' }, p = (text) => [selector, 'p', '', text], inner = (text, more, tag = 'b') => [`${selector} > ${tag}`, tag, '', text, { inside: selector, ...more }], change = (...now) => [w, [p('열림')], [p(''), ...now], { given, copy }];
    for (const mark of [null, item(3)]) await shows(t, `agreed, ${selector}, mark ${mark}`, change(inner('보고 전', { item: mark })), { three: [said('열림', '보고 전', '상태')], places: ['상태: 보고 전'] });
    await shows(t, `agreed, in two parts, ${selector}`, change(inner('보고'), inner('전', {}, 'i')), { three: [said('열림', '보고 전', '상태')], places: ['상태: 보고 전'] });
    // words that nobody agreed on, and those of another item, are no pair
    await shows(t, `not agreed, ${selector}`, change(inner('기다림', { item: item(3) })), { three: [...stand('열림'), said(null, '기다림')], places: left });
    await shows(t, `another item, ${selector}`, change(inner('다른 안내', { item: item(1) })), { three: stand('열림'), one: [said(null, '다른 안내')], places: left });
    // the element stands without words: also when the words inside it were there before, or new ones stand beside it
    const gone = { three: [said('열림', null, '상태')], places: ['상태: 원래 글을 없앰'] }, kept = inner('그대로인 글');
    await shows(t, `emptied, ${selector}`, change(), gone);
    await shows(t, `emptied around old words, ${selector}`, [w, [p('열림'), kept], [p(''), kept], { given, copy }], gone);
    await shows(t, `emptied beside new words, ${selector}`, change(['#beside', 'p', '', '새 안내']), { ...gone, rest: [said(null, '새 안내')] });
  }
});

test('old words are told as taken away when only an old text has moved into their place', async (t) => {
  const p = (...texts) => texts.map((text, i) => [`#form > p:nth-of-type(${i + 1})`, 'p', '', text]);
  await shows(t, 'the first line is gone', [GO, [button('쓰기'), ...p('하나', '둘', '셋')], [button(GO.after), ...p('둘', '셋')]], { ...paired, rest: [said('하나', null)] });
  await shows(t, 'the first line is another one', [GO, [button('쓰기'), ...p('하나', '둘', '셋')], [button(GO.after), ...p('넷', '둘', '셋')]], { ...paired, rest: [said('하나', STANDS), said(null, '넷')] });
});

test('a text that goes and one that another item adds in the same place are not a change', async (t) => {
  const hint = (selector, text, more) => [selector, 'p', 'hint', text, more], copy = [[item(1), KEEP[3]]];
  await shows(t, 'an added hint', [GO, [button('쓰기'), hint('#form > p:nth-of-type(2)', '보고서는 18시에 보냄')], [button(GO.after), KEEP], { copy }], { ...paired, one: [said(null, KEEP[3])], rest: [said('보고서는 18시에 보냄', null)] });
});

test('a wording of another screen is told there, and not when the user asked for other words', async (t) => {
  const w = { selector: '#form > b', objectLabel: '보고 상태', before: '열림', after: '안 보냄', at: 'S02:a' }, old = { a: [button('쓰기')], 'S02:a': [['#form > b', 'b', '', '열림']] }, there = (row) => row.replace('S01 메모', 'S02 화면 전반');
  const now = (text) => ({ a: [button(GO.after)], 'S02:a': [['#form > b', 'b', '', text]] });
  await shows(t, 'agreed', [[GO, w], old, now('안 보냄')], { three: [...paired.three, there(said('열림', '안 보냄', '보고 상태'))], places: [...paired.places, '화면 전반(처음): 보고 상태: 안 보냄'] });
  await shows(t, 'agreed on the other screen only', [[GO, { ...w, at: undefined, selector: '#state' }], { a: [...old.a, ['#state', 'b', '', '열림']], 'S02:a': old['S02:a'] }, { a: [button(GO.after), ['#state', 'b', '', '안 보냄']], 'S02:a': now('안 보냄')['S02:a'] }], { three: [...paired.three, said('열림', '안 보냄', '보고 상태'), there(said('열림', '안 보냄'))], places: [...paired.places, '보고 상태: 안 보냄'] });
  await shows(t, 'user words', [[GO, w], old, now('기다림'), { given: askedFor }], { three: [...paired.three, there(said('열림', STANDS, '보고 상태'))], rest: [there(said(null, '기다림'))], places: [...paired.places, `화면 전반(처음): 보고 상태: ${STANDS}`] });
});

test('a new text that is in no picture is told only when the improved page has it', async (t) => {
  const copy = [[item(3), '저장 안 한 글이 사라짐']], now = [button(GO.after), ['#hint', 'p', '', '적은 글이 사라짐', { item: item(3) }]], three = [...paired.three, said(null, '적은 글이 사라짐')];
  await shows(t, 'the user replaced it', [GO, [button('쓰기')], now, { copy, given: askedFor }], { ...paired, three });
  await shows(t, 'it is in the page', [GO, [button('쓰기')], now, { copy, given: askedFor, page: copy[0][1] }], { ...paired, three: [...three, said(null, copy[0][1], '', '그림에 없는 때')] });
});

test('a row that the pages do not bear out, and a changed text without a row, fail the check', async (t) => {
  const { dir } = await rebuilt(t, GO, { a: [button('쓰기'), ['#old', 'p', '', '숨은 글', { visible: false }], ['#stay', 'p', '', '그대로인 글']], b: [button('쓰기')] }, { a: [button(GO.after), ['#new', 'p', '', '새 안내'], ['#stay', 'p', '', '그대로인 글']], b: [button('쓰기')] }), pages = pagesOf(dir);
  const check = (spoil) => { const m = readMaterial(dir), [row] = m.texts.filter((r) => r.before === '쓰기'); spoil(m, row); return reportProblems(dir, pages, m).join('\n'); };
  assert.equal(check(() => {}), '');
  for (const [name, spoil, expected] of [
    ['an old text that nobody shows', (m, r) => { r.before = '없던 글'; }, /01 S01 처음: 바꾸기 전의 글이 화면에 보이지 않음: 없던 글/],
    ['a hidden old text', (m, r) => { r.before = '숨은 글'; }, /01 S01 처음: 바꾸기 전의 글이 화면에 보이지 않음: 숨은 글/],
    ['a new text that nobody shows', (m, r) => { r.after = '시작'; }, /01 S01 처음: 바꾼 뒤의 글이 화면에 보이지 않음: 시작/],
    ['a new text of another element', (m, r) => { r.after = '새 안내'; }, /01 S01 처음: 바꾼 뒤의 글이 그 요소의 글이 아님: 새 안내/],
    ['one new text in two rows', (m, r) => { m.texts.push({ ...r, before: null }); }, /01 S01 처음: 바꾼 뒤의 글이 화면보다 표에 더 많음: 보고서 쓰기/],
    ['a state without the change', (m, r) => { r.states.push('b'); }, /01 S01 적은 뒤: 바꾼 뒤의 글이 화면에 보이지 않음: 보고서 쓰기/],
    ['a text that stands as taken away', (m, r) => { m.texts.push({ ...r, before: '그대로인 글', after: null }); }, /01 S01 처음: 바뀌지 않은 글이 바뀐 글의 표에 있음: 그대로인 글/],
    ['a text that stands as added', (m, r) => { m.texts.push({ ...r, before: null, after: '그대로인 글' }); }, /01 S01 처음: 바뀌지 않은 글이 바뀐 글의 표에 있음: 그대로인 글/],
    ['a missing change', (m, r) => { m.texts.splice(m.texts.indexOf(r), 1); }, /바뀐 글의 표에 없는 글: 쓰기\n[^]*바뀐 글의 표에 없는 글: 보고서 쓰기/],
    ['a missing new text', (m) => { m.texts = m.texts.filter((r) => r.after !== '새 안내'); }, /바뀐 글의 표에 없는 글: 새 안내/],
    ['a text that the improved page does not have', (m, r) => { m.texts.push({ ...r, states: [], before: null, after: '버린 문안' }); }, /01 그림에 없는 때의 글이 out\/modify\.html 에 없음: 버린 문안/],
  ]) assert.match(check(spoil), expected, name);
});

test('a text that the change hides or shows, and the label of an input button, are in the table', async (t) => {
  const html = pagesOf(await reported(t, { before: (files) => {
    const { items } = files['elements.json'], add = (selector, more) => items.push({ ...structuredClone(items[1]), selector, ...more });
    add('#hint', { text: '숨은 안내', visible: false });
    add('#note', { text: '보이던 안내' });
    add('#find', { text: '', attrs: { ...items[1].attrs, placeholder: '이름으로 찾기' } });
    add('#never', { text: '늘 숨은 글', visible: false });
    add('#send', { text: '', dom: { ...items[1].dom, tag: 'input' }, attrs: { ...items[1].attrs, type: 'submit', value: '보내기' } });
    add('#name', { text: '', dom: { ...items[1].dom, tag: 'input' }, attrs: { ...items[1].attrs, type: 'text', value: '적은 글' } });
  }, more: (files) => {
    const find = improved(files);
    find('#hint').visible = true;
    find('#note').visible = false;
    find('#find').visible = false;
    find('#never').text = '바뀌어도 숨은 글';
    find('#send').attrs.value = '보고서 보내기';
    find('#name').attrs.value = '다른 글';
  } }))[F01];
  assert.deepEqual(rowsIn(between(html, '<h2 id="document">', '<h2 id="limits">')).slice(1).map((r) => r.replace(' 예시 값', '')), ['S01 메모(처음), 더한 화면 글자 | 없음 | 숨은 안내', 'S01 메모(처음), 화면 글자 | 보이던 안내 | 없앰',
    'S01 메모(처음), 입력 안내(placeholder) | 이름으로 찾기 | 없앰', 'S01 메모(처음), 화면 글자 | 보내기 | 보고서 보내기', 'S01 메모(처음), 입력란에 채워진 값 | 적은 글 | 다른 글']);
});

test('two places that get the same words are both named', async (t) => {
  const html = pagesOf(await reported(t, { before: (files) => {
    const { items } = files['elements.json'], { opinions } = files['opinions.json'];
    items.push({ ...structuredClone(items[1]), selector: '#state', text: '저장' }, { ...structuredClone(items[1]), selector: '#other', text: '저장' });
    Object.assign(opinions[5], { selector: '#state', objectLabel: '상태 칸', evidence: { kind: 'text', value: '저장' } });
    files['opinions.json'].frozenSha256 = hashJson(opinions);
  }, more: (files) => {
    const find = improved(files);
    for (const selector of ['#save', '#state', '#other']) find(selector).text = '메모 저장';
  } }))[F01];
  assert.deepEqual(textsOf(html, 3), ['S01 메모(처음), 저장 단추, 상태 칸, 같은 변경이 있는 요소 3개, 화면 글자 | 저장 | 메모 저장']);
});

test('decisions that differ from the recommendation, and what was added after the approval, are named', async (t) => {
  const given = { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(1), option: 'B' }, { target: item(2), action: 'reject' }, { target: item(3), instruction: '더 짧게' }, { target: item(4), option: 'A' }] };
  const dir = await finishedRun(t, { given }), seq = recorded(dir);
  writeJson(join(dir, `modify/supplements/${seq}-${item(7)}.json`), record(seq, item(7), 'accessibility', { why: '단추의 이름을 읽어 주게 함' }));
  await ok(pf(dir, 'report'));
  const good = pagesOf(dir), html = good[F01], facts = textOf(factsOf(html)), told = /권고와 다르게 정한 항목 (\d+)건((?: S01-\d : 권고는 [^:]*(?=\s))+)/.exec(facts);
  assert.equal(told[1], '4');
  for (const [n, text] of [[1, '권고는 안 A(파랑). 확인 2의 답에 따라 안 A 대신 안 B(초록) 구현'], [2, '권고는 안 A(파랑) 구현. 확인 2의 답에 따라 하지 않음'], [3, '구현. 사용자 지시를 더함'], [4, '권고는 보류(확신 미달). 확인 2의 답에 따라 안 A(파랑) 구현']]) {
    assert.ok(facts.includes(text), text);
    const place = n === 2 ? between(html, `<tr id="item-${item(2)}">`, '</tr>') : cardOf(html, n);
    assert.ok(textOf(place).includes(text), `${n}: ${text}`);
    assert.match(reportProblems(dir, { ...good, [F01]: html.replace(place, () => place.replaceAll(text, '')) }).join('\n'), new RegExp(`01 S01-${n} 에 권고와 다르게 정했다는 말이 없음`));
  }
  assert.doesNotMatch(cardOf(html, 6), /권고/);
  assert.match(facts, /승인 뒤에 더한 보완 1건: S01-7/);
  assert.match(facts, /보지 못한 조합: 권고와 다르게 정해/);
  assert.match(cardOf(html, 7), /<h4>승인 뒤에 더한 보완<\/h4><p class="note">시안에는 없던 변경[^<]*<\/p><ul[^>]*><li>단추의 이름을 읽어 주게 함\. 화면의 모습은 그대로<\/li>/);
  assert.match(without(dir, good, /<li>단추의 이름을 읽어 주게 함[^<]*<\/li>/), /01 S01-7 에 승인 뒤에 더한 보완이 빠짐/);
  for (const from of [/권고와 다르게 정한 항목 4건/, /<li>보지 못한 조합[^<]*<\/li>/, /<li>승인 뒤에 더한 보완 1건[^]*?<\/li>/]) assert.match(without(dir, good, from), /01 핵심 사실에 빠지거나 바뀐 내용이 있음/, String(from));
});

test('what was proposed for another option than the approved one is not told as built', async (t) => {
  const dir = await finishedRun(t, { given: { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(1), option: 'B' }] }, before: (files) => { files['items.json'].items[0].fix.push('더 진하게'); } });
  recorded(dir);
  await ok(pf(dir, 'report'));
  const good = pagesOf(dir), html = good[F01], built = (n) => between(cardOf(html, n), '<h4>개선 내용</h4>', '<h4>');
  assert.match(textOf(built(1)), /승인한 안 B: 초록/);
  assert.doesNotMatch(built(1), /제안 1|더 진하게/);
  assert.match(textOf(built(6)), /제안 6 승인한 안 A: 파랑/);
  // the title may speak of the option that was not built, so the words of the approved one take its place
  for (const page of [between(html, '<h2 id="list">', '</table>'), cardOf(html, 1), good[F02]]) { assert.ok(page.includes('초록 (승인한 안 B)')); assert.doesNotMatch(page, /개선 1[<( ]|개선 [2-8] \(/); }
  assert.match(without(dir, good, '승인한 안 B: 초록'), /01 S01-1 에 승인한 안이 없음/);
  const worded = await finishedRun(t, { given: { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(1), option: 'B' }] }, before: (files) => { files['decisions-2.json'].decisions.find((d) => d.targets[0]?.item === item(1)).options.find((o) => o.id === 'B').text = '#save 를 초록으로'; } });
  recorded(worded);
  await ok(pf(worded, 'report'));
  assert.match(cardOf(pagesOf(worded)[F01], 1), /<h3>[^]*?저장 단추 를 초록으로 \(승인한 안 B\)<\/h3>/);
  // all of it, one line of it, or a line that is no list
  for (const left of ['<ul><li>제안 1</li><li>더 진하게</li></ul>', '<ul><li>더 진하게</li></ul>', '<p>제안 1</p>']) assert.match(reportProblems(dir, { ...good, [F01]: html.replace(built(1), (s) => s.replace('</h4>', `</h4>${left}`)) }).join('\n'), /01 S01-1 에 구현하지 않은 안의 제안이 개선 내용으로 있음/);
  // the approved option and the words of the user may say the same as a line of it
  const same = await finishedRun(t, { given: { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(1), option: 'B', instruction: '더 진하게' }] }, before: (files) => { files['items.json'].items[0].fix = ['초록', '더 진하게']; } });
  recorded(same);
  await ok(pf(same, 'report'));
  assert.deepEqual(reportProblems(same), []);
});

test('no selector, property, number of a probe or word of the program reaches the reader of 01', async (t) => {
  const dir = await reported(t, { before: (files) => {
    Object.assign(files['items.json'].items[0], { problem: ['`#save` 의 color 가 배경과 가까움'], fix: ['#save 의 backgroundColor 를 진하게 바꿈'] });
  }, more: (files) => {
    files['recheck.json'].checks[0].evidence = 'fix 대로 #save 의 padding 이 넓어짐. 확인 조작 S01-6-P1 뒤에도 S01:a 에서 V001 과 같음';
    files['diff-catalog.json'].entries.push({ item: item(1), sel: '#save', kind: 'change', text: '단추의 색', where: '메모 화면' }, { item: item(1), sel: '#new', kind: 'add', text: '개선 1', where: '메모 화면 아래' });
    files['preview-compare.json'].sideEffects = [difference({ selector: '#list', property: 'fontSize', before: '14px', after: '15px' })];
  } }), good = pagesOf(dir), html = good[F01], text = textOf(html.replace(/<style>[^]*?<\/style>/g, '')), card = textOf(cardOf(html, 1));
  assert.doesNotMatch(text, /#save|#list|#new|padding|backgroundColor|fontSize|\bcolor\b|\bfix\b|S\d\d-\d+-P\d|\bV\d{3}\b|S01:a/);
  for (const words of ['저장 단추의 배경색 를 진하게 바꿈', '제안대로 저장 단추의 안쪽 여백 이 넓어짐', 'S01 처음 에서 시안 과 같음']) assert.ok(card.includes(words) || card.includes(words.replace('제안대로', '제안 대로')), `${words}: ${card}`);
  assert.match(textOf(limitsOf(html)), /S01 처음, 목록 보기의 글자 크기: 14px 에서 15px/);
  // a line is told once, and one that only repeats the title says what kind of change it is
  const places = between(cardOf(html, 1), '<h4>바뀐 곳</h4>', '<h4>화면 비교');
  assert.deepEqual([...places.matchAll(/<li>([^<]*)<\/li>/g)].map((x) => x[1]), ['메모 화면: 단추의 색', '메모 화면 아래: 요소를 더함']);
  assert.match(without(dir, good, '<li>메모 화면 아래: 요소를 더함</li>'), /01 S01-1 에 바뀐 곳이 빠짐/);
});

test('names of files, tags and models in a text stay, and only names and numbers of the run are replaced', async (t) => {
  const kept = ['허용 형식 .xlsx 와 .pdf 를 적음', '주소의 #settings 와 #memo 로 바로 감', '납품 번호 V1024 와 모델 X10 을 보임', '부품 S09-1-B 를 고름', '"#save 와 .wide 파일의 color" 로 바꿈', '‘V001’ 이라는 글을 보임'];
  const dir = await reported(t, { before: (files) => {
    for (const e of files['elements.json'].items) if (e.selector === '#save') Object.assign(e.dom, { classes: ['wide'] });
    files['elements.json'].items.push({ ...structuredClone(files['elements.json'].items[1]), selector: '#memo', dom: { ...files['elements.json'].items[1].dom, id: 'memo' } });
    files['previews/changes/g/S01-1-A.json'].edits[0].text = '.a{color:blue}.fresh{background:url(a.png)}';
    files['items.json'].items[0].fix = kept;
    files['items.json'].items[1].fix = ['button.wide > button 와 .fresh 를 고침', '시안 V001 과 S01-1-B 를 견줌', '#save.wide 의 color 를 바꿈', '.png 그림은 그대로'];
  } }), html = pagesOf(dir)[F01], fixes = (n) => [...between(cardOf(html, n), '<h4>개선 내용</h4>', '</ul>').matchAll(/<li>([^<]*)/g)].map((x) => x[1].replaceAll('&quot;', '"'));
  assert.deepEqual(fixes(1), kept);
  assert.deepEqual(fixes(2), ['화면의 모양 규칙 와 화면의 모양 규칙 를 고침', '시안 과 S01-1 안 B 를 견줌', '저장 단추의 글자색 를 바꿈', '.png 그림은 그대로']);
});

test('an item that is solved in part and what is not known about a held item are told', async (t) => {
  const dir = await reported(t, { more: (files) => { files['recheck.json'].checks.find((c) => c.item === item(6)).result = 'partly'; } }), good = pagesOf(dir), html = good[F01], facts = textOf(factsOf(html));
  assert.match(facts, /구현 5건\(일부 해소 1건\), 보류/);
  assert.match(facts, /일부 해소 1건: S01-6 \. 덜 풀렸거나, 풀렸는지 그림으로 확인하지 못한 점이 있음\. 까닭은 항목에 적음/);
  assert.match(cardOf(html, 6), /<span class="badge bad">일부 해소<\/span>/);
  assert.doesNotMatch(cardOf(html, 7), /일부 해소/);
  assert.match(without(dir, good, /<span class="badge bad">일부 해소<\/span>/), /01 S01-6 에 일부 해소 표시가 없음/);
  assert.match(textOf(between(html, `<tr id="item-${item(4)}">`, '</tr>')), /보류\. .*정하지 못한 것: 사용자\. 남은 질문: 누가 씁니까/);
  assert.match(without(dir, good, /\. 정하지 못한 것: 사용자/), /01 구현하지 않은 항목의 상태와 이유가 없음: S01-4/);
});

test('an item that was held because of the answer says so, and one without a clear answer still has its question', async (t) => {
  const held = async (more) => { const dir = await reported(t, { given: { answer: 'changed', userText: '나머지는 권고대로', changes: [more] } }), html = pagesOf(dir)[F01]; return [textOf(between(html, `<tr id="item-${item(4)}">`, '</tr>')), dir]; };
  const [answered, dir] = await held({ target: 'D04', choice: 3, confidence: 0.6, confidenceWhy: '사용자가 답함' });
  assert.match(answered, /보류\. 확인 2의 답에 따라 보류함\. 질문: 누가 씁니까\. 답: 모름/);
  assert.doesNotMatch(answered, /남은 질문|정하지 못한 것/);
  assert.match(without(dir, pagesOf(dir), '. 답: 모름'), /01 구현하지 않은 항목의 상태와 이유가 없음: S01-4/);
  assert.match((await held({ target: 'D04', unclear: '두 가지로 들림' }))[0], /보류\. 답이 모호함: 두 가지로 들림\. 정하지 못한 것: 사용자\. 남은 질문: 누가 씁니까/);
});

test('an element with another selector in the improved page keeps its box and its number', async (t) => {
  const renamed = (keep) => (files) => {
    const page = files['shots/aft/elements.json'], [state] = files['spec/S01.json'].states;
    page.items = structuredClone(page.items).filter((e) => keep || e.selector !== '#list' || e.screen !== 'S01');
    for (const e of page.items) if (e.selector === '#list') Object.assign(e, { selector: '#rows', dom: { ...e.dom, id: 'rows' } });
    state.aft.boxes = state.aft.boxes.filter((b) => b.item !== item(2));
  };
  const dir = await finishedRun(t, { more: renamed(true) }), said = await ok(pf(dir, 'report')), { [F01]: one, [F02]: two } = pagesOf(dir);
  assert.match(cardOf(one, 2), /data-box="cur-2"[^]*data-box="aft-2"/);
  assert.match(between(two, '<section data-state="S01:a">', '</section>'), /data-box="cur-2"[^]*data-box="aft-2"/);
  assert.doesNotMatch(said.out + one, /시안의 상자/);
  // an element that was added for the item does not take the box of the one that was there
  const added = await reported(t, { more: (files) => {
    const page = files['shots/aft/elements.json'], [state] = files['spec/S01.json'].states, tip = { ...page.items.find((e) => e.selector === '#list'), selector: '#tip', item: item(2), text: '눌러서 엶', rect: { x: 400, y: 200, w: 90, h: 20 } };
    page.items = [...structuredClone(page.items), tip];
    state.aft.boxes = [...state.aft.boxes.filter((b) => b.item !== item(2)), { n: 2, item: item(2), selector: '#tip', ...tip.rect }];
  } });
  const lefts = [...cardOf(pagesOf(added)[F01], 2).matchAll(/data-box="aft-2" style="left:([\d.]+)%/g)].map((x) => x[1]);
  assert.ok(lefts.includes('12') && lefts.includes('40'), lefts.join());
  // when the element is gone the box is missed, on the screen of the writer and in the report
  const gone = await finishedRun(t, { more: renamed(false) }), told = await ok(pf(gone, 'report'));
  assert.match(told.out, /S01-2: 시안의 상자 1개가 개선 화면의 그림에 없음/);
  assert.match(limitsOf(pagesOf(gone)[F01]), /S01-2: 시안의 상자 1개가 개선 화면의 그림에 없음/);
});

test('an opinion about another state than the one of its item has the number and the boxes of the item', async (t) => {
  const dir = await reported(t, { more: detail.more, before: (files) => {
    detail.before(files);
    const { opinions } = files['opinions.json'];
    Object.assign(opinions[5], { state: 'b', shotRef: 'S01:b' });
    files['opinions.json'].frozenSha256 = hashJson(opinions);
    files['items.json'].items[1].opinions.push('O06');
  } }), html = pagesOf(dir)[F02], section = between(html, '<section data-state="S01:b">', '</section>');
  assert.match(section, /data-box="cur-2"[^]*data-box="aft-2"/);
  assert.match(between(section, '<li data-opinion="O06">', '</li>'), /<span class="nb">2<\/span>/);
  assert.doesNotMatch(section, /개선 항목이 없는 의견|개선 화면에 이 요소가 보이지 않음/);
});

test('an opinion about another element than its item has boxes of its own', async (t) => {
  // O06 speaks of #list, the element of item 2; item 1 is about #save
  for (const [n, number] of [[1, 10], [2, 2]]) {
    const html = pagesOf(await reported(t, { before: (files) => { files['items.json'].items[n - 1].opinions.push('O06'); } }))[F02], section = between(html, '<section data-state="S01:a">', '</section>');
    assert.match(between(section, '<li data-opinion="O06">', '</li>'), new RegExp(`<span class="nb">${number}</span>.*#item-S01-${n}"`));
    assert.deepEqual(['cur-10', 'aft-10'].map((box) => section.includes(`data-box="${box}"`)), [n === 1, n === 1]);
  }
  // the row right below the one of the item: rounded, the two share a hair
  const html = pagesOf(await reported(t, {
    before: (files) => { files['items.json'].items[0].opinions.push('O06'); files['elements.json'].items.find((e) => e.screen === 'S01' && e.selector === '#list').rect = { x: 40, y: 25.578125, w: 200, h: 20 }; },
    more: (files) => { Object.assign(files['spec/S01.json'].states[0].cur.boxes.find((b) => b.item === item(1)), { x: 40, y: 6.3, w: 200, h: 19.28 }); },
  }))[F02];
  assert.match(between(html, '<li data-opinion="O06">', '</li>'), /<span class="nb">11<\/span>/); // O02, about the same row, has 10
});

test('report stops while a text is not agreed on and names it, also one that came after the approval', async (t) => {
  const dir = await finishedRun(t), late = () => ({ id: 'C09', item: item(1), option: 'A', text: '늦게 더한 말' });
  await ok(pf(dir, 'report'));
  change(dir, 'copy.json', (v) => { v.entries.push(late()); });
  const r = await pf(dir, 'report');
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /합의하지 않은 화면 문구: C09 화면 문구\. wording extract/);
  change(dir, 'wording/agreed.json', (v) => { v.sha256.push(sha256('늦게 더한 말')); });
  await ok(pf(dir, 'report'));
});

test('a combination that nobody saw is told only when there were pictures of a combination', async (t) => {
  const given = { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(3), action: 'reject' }] };
  for (const [before, times] of [[() => {}, 1], [withoutCombined, 0]]) {
    const html = pagesOf(await reported(t, { given, before }))[F01];
    assert.deepEqual([factsOf(html), limitsOf(html)].map((part) => part.split('보지 못한 조합').length - 1), [times, times]);
    assert.match(factsOf(html), /권고와 다르게 정한 항목 1건/);
  }
});

test('elements of one name that were not pressed are told apart in words, without a selector', async (t) => {
  const told = async (gone) => between(limitsOf(pagesOf(await reported(t, { before: (files) => {
    const { items } = files['elements.json'], button = items.find((e) => e.screen === 'S01' && e.selector === '#save');
    for (const selector of ['#one', '#two', '#three']) items.push({ ...structuredClone(button), selector, text: '삭제' });
    files['coverage.json'].unpressed = [['#three', '삭제'], ['#one', '삭제'], ...gone.map((s) => [s, '삭제']), ['#print', '인쇄']].map(([selector, name]) => ({ screen: 'S01', selector, name, reason: '같은 동작' }));
  } }))[F01]), '누르지 않은 요소', '</ul>').matchAll(/<li>S01 ([^<]*): 같은 동작/g);
  for (const [gone, names] of [[['#gone'], ['삭제(그림에 없는 요소)']], [['#gone', '#far'], ['삭제(그림에 없는 요소 2개 가운데 1번째)', '삭제(그림에 없는 요소 2개 가운데 2번째)']]])
    assert.deepEqual([...await told(gone)].map((x) => x[1]), ['삭제(처음, 같은 이름 3개 가운데 3번째)', '삭제(처음, 같은 이름 3개 가운데 1번째)', ...names, '인쇄']);
});

test('a made-up value for the whole document is marked as one, in its title and in its texts', async (t) => {
  const made = async (example) => {
    const words = ['(개선안)', '새 안내 02'], html = pagesOf(await reported(t, { before: (files) => {
      words.forEach((text, i) => files['copy.json'].entries.push({ id: `C0${i + 7}`, item: 'DOC', option: null, text, ...(example ? { example } : {}) }));
      files['wording/agreed.json'].sha256.push(...words.map((s) => sha256(s)));
    }, more: (files) => { const page = files['shots/aft/elements.json']; page.items = [...structuredClone(page.items), { ...structuredClone(page.items[1]), selector: '#news', text: words[1] }]; } }))[F01];
    return rowsIn(between(html, '<h2 id="document">', '<h2 id="limits">')).map((r) => r.split(' | ').at(-1));
  };
  assert.deepEqual(await made(true), ['메모 (개선안) 예시 값', '새 안내 02 예시 값']);
  assert.deepEqual(await made(false), ['메모 (개선안)', '새 안내 02']);
});

test('a page that moves by path says that it needs a web server', async (t) => {
  const dir = await finishedRun(t), needs = /주소의 경로로 화면을 옮김\. [^<]*웹 서버에 올려 열어야 함/, flight = (routing) => writeJson(join(dir, 'preflight.json'), { schemaVersion: 1, headCount: 1, routing, editability: 'source', editabilityEvidence: { samples: 1, traced: 1, markerSurvivedRerender: null }, scriptKinds: ['js'], external: [], storage: [], titleWrites: 0,
    usesClock: false, usesRandom: false, frameBusting: false, csp: null, srcdocParity: { start: true, mismatchedStates: [] }, limits: [], verdict: 'supported' });
  flight('hash');
  await ok(pf(dir, 'report'));
  assert.doesNotMatch(pagesOf(dir)[F01], needs);
  flight('history-path');
  await ok(pf(dir, 'report'));
  const good = pagesOf(dir);
  assert.match(limitsOf(good[F01]), needs);
  assert.match(without(dir, good, /<li>mock\.html 과 modify\.html 은 주소의[^<]*<\/li>/), /01 한계 항목에 빠지거나 바뀐/);
});

test('an item that was approved with a preview after a probe needs a new state of the improved page', async (t) => {
  const probe = { id: 'S01-6-P1', from: { screen: 'S01', state: 'a' }, steps: [{ do: 'press', selector: '', value: 'Tab' }], ready: { selector: '#save' }, expect: [{ selector: '#save', check: 'exists', value: '' }], why: '다른 경로' };
  const before = (files) => {
    Object.assign(files['previews/changes/g/S01-6-A.json'], { probes: [probe], probeSkipReason: '' });
    files['previews.json'].combination.probesChecked = 1;
    files['previews.json'].entries.find((e) => e.id === 'V006').probe = probe.id;
  };
  const probed = (files) => { compared(files, 6).probes = [{ id: probe.id, passed: true }]; };
  const added = (screen) => (files) => {
    probed(files);
    files['after-plan.json'].states.push({ screen, key: 'p', origin: 'new', aftSteps: probe.steps, aftReady: null, reason: '키보드로 옮긴 뒤', item: item(6), originalReplay: null });
  };
  const captured = (screen) => (files) => { added(screen)(files); const { states } = files[`spec/${screen}.json`]; states.push({ ...structuredClone(states[0]), key: 'p' }); };

  const dir = await finishedRun(t, { before, more: probed }), r = await pf(dir, 'report');
  assert.equal(r.code, 1);
  assert.match(r.err, /S01-6 은 확인 조작 S01-6-P1 뒤의 시안으로 승인함\. after-plan\.json 에 그 모습의 새 상태를 적고/);
  assert.equal(existsSync(join(dir, 'out', F01)), false);
  const early = await pf(await finishedRun(t, { before, more: added('S01') }), 'report');
  assert.equal(early.code, 1);
  assert.match(early.err, /S01-6 의 새 상태를 캡처하지 않음: S01:p/);
  // a probe may end on another screen, whose spec has no boxes of this item
  for (const screen of ['S01', 'S02']) {
    const card = cardOf(pagesOf(await reported(t, { before, more: (files) => {
      captured(screen)(files);
      const { items } = files['shots/aft/elements.json'];
      items.push(...structuredClone(items.filter((e) => e.screen === screen)).map((e) => ({ ...e, state: 'p' })));
    } }))[F01], 6);
    assert.match(card, /<h4>화면 비교: 키보드로 옮긴 뒤<\/h4><p class="note">이 변경이 보이는 상태/);
    assert.match(card, /data-box="cur-6"[^]*>6<\/span>개선 6<[^]*data-box="aft-6"/);
  }
});

test('a picture of several megabytes neither stops the report nor hides a name in the page', async (t) => {
  // the search for names reads letters without end as one word, so the picture is noise that PNG cannot make smaller
  const large = Buffer.concat([png(BLUE).subarray(0, -12), randomBytes(5.5e6), png(BLUE).subarray(-12)]), dir = await finishedRun(t);
  put(dir, 'shots/aft/S01-a.png', large);
  change(dir, 'spec/S01.json', (v) => { v.states[0].aft.tiles[0].sha256 = sha256(large); });
  await ok(pf(dir, 'report'));
  assert.ok(pagesOf(dir)[F01].includes(large.toString('base64')));
  assert.deepEqual(reportProblems(dir), []);
  change(dir, 'recheck.json', (v) => { v.checks[0].evidence = '김나래 씨의 문제가 보이지 않음'; });
  const r = await pf(dir, 'report');
  assert.equal(r.code, 1);
  assert.match(r.err, /01-uiux-improvement\.html: P01 의 이름/);
  for (const f of [F01, F02]) assert.equal(existsSync(join(dir, 'out', f)), false, f);
});

test('a name of a person in a report removes both pages, and a run folder with a Korean name works', async (t) => {
  const dir = await finishedRun(t), away = mkdtempSync(join(tmpdir(), 'pf-실행 폴더-')), moved = join(away, '메모');
  t.after(() => rm(away, { recursive: true, force: true })); // rmSync ends Node 24 on Windows when a path is not ASCII
  renameSync(dir, moved);
  await ok(pf(moved, 'report'));
  change(moved, 'recheck.json', (v) => { v.checks[0].evidence = '김나래 씨의 문제가 보이지 않음'; });
  const r = await pf(moved, 'report');
  assert.equal(r.code, 1);
  assert.match(r.err, /01-uiux-improvement\.html: P01 의 이름/);
  assert.doesNotMatch(r.err, /나래/);
  for (const f of [F01, F02]) assert.equal(existsSync(join(moved, 'out', f)), false, f);
  assert.throws(() => reportProblems(moved), /보고서가 없음/);
});

test('report asks for the slides of a screen that has none, and leaves no page', async (t) => {
  const dir = await finishedRun(t);
  await rm(join(dir, 'briefing/S02.json'));
  const r = await pf(dir, 'report');
  assert.deepEqual([r.code, existsSync(join(dir, 'out', F01)), existsSync(join(dir, 'out', F02))], [1, false, false]);
  assert.match(r.err, /장이 없는 화면: S02\. briefing\/S02\.json 을 references\/briefing\.md 대로 쓰고, briefing shoot 와 장의 검토를 마친 뒤 이어감/);
});

test('report refuses unknown arguments, a run without an answer and a run without comparison', async (t) => {
  const dir = await finishedRun(t);
  assert.equal((await pf(dir, 'report', '--fast')).code, 2);
  assert.equal((await pf(dir, 'report', 'x')).code, 2);
  await rm(join(dir, 'preview-compare.json'));
  const r = await pf(dir, 'report');
  assert.equal(r.code, 2);
  assert.match(r.err, /보고서에 필요한 파일이 없음: preview-compare\.json/);
  await rm(join(dir, 'approval-2.json'));
  assert.equal((await pf(dir, 'report')).code, 1);
  assert.equal(existsSync(join(dir, 'out', F01)), false);
});

test('in a real browser the opinions are bold and red and the boxes lie on the buttons', { skip: SKIP }, async (t) => {
  const dir = await reported(t), site = await serve({ root: join(dir, 'out'), start: F01 });
  t.after(() => site.close());
  await withBrowser(async (browser) => {
    for (const file of [F01, F02]) {
      const url = new URL(file, site.url).href, page = await browser.newPage({ url, viewport: { w: 1300, h: 900, dpr: 1, mobile: false, touch: false } });
      await page.goto(url);
      const seen = await page.run(() => {
        const rect = (e) => { const r = e.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height }; };
        const [cur, aft] = document.querySelectorAll('.zw');
        return { looks: [...document.querySelectorAll('.pq')].map((e) => { const s = getComputedStyle(e); return `${s.fontWeight} ${s.color}`; }), cur: rect(cur), aft: rect(aft),
          boxes: [cur, aft].map((z) => rect(z.querySelector('.pb'))), numbers: [cur, aft].map((z) => z.querySelector('.pb b').textContent), wide: document.documentElement.scrollWidth - innerWidth };
      });
      assert.ok(seen.looks.length >= 5);
      assert.deepEqual([...new Set(seen.looks)], ['700 rgb(201, 42, 42)']);
      assert.ok(seen.cur.x + seen.cur.w <= seen.aft.x && Math.abs(seen.cur.y - seen.aft.y) < 1);
      assert.deepEqual(seen.numbers, ['1', '1']);
      assert.ok(seen.wide <= 0, `${file} is wider than the window`);
      for (const [i, color] of [GRAY, BLUE].entries()) {
        assert.ok(Math.abs(seen.boxes[i].w / seen.cur.w - BUTTON.w / 1000) < 0.005);
        // enlarged, because the numbers of seven items cover the small button of this test
        await page.step({ do: 'click', selector: `label[for="z${i + 1}"]` });
        const b = await page.run((id) => { const r = document.querySelector(`label[for=${id}] .pb`).getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height }; }, `z${i + 1}`);
        assert.ok(b.w > seen.boxes[i].w * 1.5, `${file}: picture ${i} is not enlarged`);
        const { data } = decodePng(await page.shot({ clip: { x: Math.round(b.x + b.w / 2), y: Math.round(b.y + b.h * 0.8), w: 1, h: 1 } }));
        assert.ok([...data.slice(0, 3)].every((v, k) => Math.abs(v - color[k]) < 8), `${file}: box ${i} is not on the button, but on ${[...data]}`);
        await page.step({ do: 'press', value: 'Space' });
      }
      assert.deepEqual(page.errors.filter((e) => !/favicon/.test(e)), []);
      assert.deepEqual(page.requests.filter((r) => !r.url.startsWith(site.url)), []);
    }
  });
});
