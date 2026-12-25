// Names in the people's texts: what counts as a name, what replaces it, and what is found in a page afterwards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { applyNames, exposures, nameExposures, partsOf, readNames, replaceNames, withoutBase64 } from './lib/names.mjs';
import { readJson, writeFileAtomic, writeJson } from './lib/run-state.mjs';
import { change, proposalRun } from './checkpoint-fixtures.mjs';

const person = (names, ordinary = [], id = 'P07') => ({ id, names, ordinary: ordinary.map((text) => ({ text, why: '화면의 낱말' })) });
const HINT = '. 이 사람을 가리키는 글이 아니면 private/names.json 의 ordinary 에 이유와 함께 적음';
const kinds = (text, ...people) => nameExposures(text, people).map((e) => `${e.id} ${e.kind} ${e.count}`);

test('the parts of a name', () => {
  for (const [name, parts] of [['김나래', ['나래']], ['남궁다온', ['다온']], ['이솔', []], ['Mary Ann Lee', ['Mary', 'Ann', 'Lee']], ['Ana de Souza', ['Ana', 'Souza']], ['J. Park', ['Park']], ['Mary', []], ['山田太郎', ['田太郎', '山田', '太郎', '山田太']]]) {
    assert.deepEqual(partsOf(name).sort(), parts.sort(), name);
  }
});
test('a name is replaced everywhere, also a part that is an ordinary word on a page', () => {
  assert.equal(replaceNames('김나래 씨와 김 나래, 나래는 달나래와 다르다', person(['김나래'])), 'P07 씨와 P07, P07는 달나래와 다르다');
  for (const ordinary of [[], ['수정']]) assert.equal(replaceNames('김수정은 문서를 수정한다. 수정 씨', person(['김수정'], ordinary)), 'P07은 문서를 P07한다. P07 씨', 'in the own text no given name stays');
  assert.equal(replaceNames('MARY  LEE met Mary. Maryland, will and Will Lee', person(['Mary Lee', 'Will Lee'])), 'P07 met P07. Maryland, will and P07');
  assert.equal(replaceNames('Mary Lee Park', person(['Mary Lee', 'Mary Lee Park'])), 'P07', 'the longer name first');
  assert.equal(replaceNames('山田太郎さんと太郎さん', person(['山田太郎'])), 'P07さんとP07さん');
});
test('a surname before a title is replaced in the own text, with or without a space', () => {
  const own = (text, ...names) => replaceNames(text, person(names));
  assert.equal(own('김 과장은 박 부장님과 김과장님께, 김모 씨는 김 대리에게', '김나래', '박다온', '나래'), 'P07 과장은 P07 부장님과 P07과장님께, P07모 씨는 P07 대리에게');
  assert.equal(own('남궁 팀장과 이 씨', '남궁다온', '이솔'), 'P07 팀장과 P07 씨', 'a double surname, a name of two letters');
  assert.equal(own('이 양식은 이 대표적인 최 과장의 것. 달김 과장', '이나래', '김다온'), '이 양식은 이 대표적인 최 과장의 것. 달김 과장', 'words that only begin like a title, other surnames');
  assert.equal(own('나 과장', '김나래', '나래'), '나 과장', 'the first letter of a given name is no surname');
  assert.equal(own('김 과장은 바쁘다. 과장 업무', '김 과장'), 'P07은 바쁘다. 과장 업무', 'listed with the title: the title alone stays');
  assert.deepEqual([partsOf('김 과장'), partsOf('김과장')], [[], []]);
  assert.deepEqual(kinds('<p>이 대표 화면, 과장 승인</p>', person(['이나래', '이 과장'])), [], 'on a page a title is no name');
  assert.deepEqual(kinds('<p>이 과장은</p>', person(['이 과장'])), ['P07 name 1']);
});
test('a surname before a title is replaced before any common particle, also with a title that begins like another', () => {
  const own = (text) => replaceNames(text, person(['김나래', '이다온']));
  for (const after of ['', '은', '으로', '으로부터', '부터', '까지', '에게서', '들', '들과', '인', '일', '인데', '님께서', '마저', '마다', '조차', '뿐', '밖에']) assert.equal(own(`김 과장${after} 보고`), `P07 과장${after} 보고`, after || 'nothing after');
  for (const title of ['부사장', '이사장', '센터장', '파트장', '책임']) assert.equal(own(`김 ${title}님과 이 ${title}은`), `P07 ${title}님과 P07 ${title}은`);
  for (const text of ['이 군인은 이 대리인과 만남', '이 책임감, 이 책임자', '이 양식부터 이 대표적인 글', '최 센터장으로부터']) assert.equal(own(text), text, 'another word or another surname');
});
test('a page with panel numbers only passes', () => {
  assert.deepEqual(kinds('<p>P07 은 저장 단추를 찾지 못함. 달나래, 수정</p>', person(['김나래']), person(['김수정'], ['수정'], 'P08')), []);
  assert.deepEqual(kinds(`<img src="data:image/png;base64,${'Mary'.repeat(80)}">`, person(['Mary Lee'])), []);
});
test('an embedded picture of many megabytes does not stop the search, and a name beside it is found', () => {
  const picture = `<img src="data:image/png;base64,${'Mary'.repeat(6e6)}=="><script>const a = "${'Mary'.repeat(100)}";</script>`, page = (name) => `${picture}<p>${name}</p>${picture}`;
  assert.deepEqual(kinds(page('P07'), person(['Mary Lee'])), []);
  assert.deepEqual(kinds(page('Mary Lee'), person(['Mary Lee'])), ['P07 name 1', 'P07 part 1', 'P07 part 1']);
  assert.deepEqual(['a'.repeat(199), `${'a'.repeat(200)}. ${'b'.repeat(300)}`].map(withoutBase64), ['a'.repeat(199), ' .  ']);
});
for (const [name, text, expected] of [
  ['the whole name', '<td>김나래</td>', ['P07 name 1']], ['the given name', '<td>나래 씨</td>', ['P07 part 1']], ['a space after the surname', '김 나래', ['P07 name 1', 'P07 part 1']], ['tags inside the name', '김<b>나래</b>', ['P07 name 1', 'P07 part 1']],
  ['escapes in a script', String.raw`"\uae40\ub098\ub798"`, ['P07 name 1']], ['entities', '&#44608;&#45208;&#47000;', ['P07 name 1']], ['an address', '?q=%EA%B9%80%EB%82%98%EB%9E%98', ['P07 name 1']],
]) test(`a page with ${name} is found`, () => assert.deepEqual(kinds(text, person(['김나래'])), expected));

test('the texts for the agents hold no name, and the check is recorded', (t) => {
  const dir = proposalRun(t), ids = ['P01', 'P02'];
  assert.deepEqual([...applyNames(dir, ids)], [['P01', 'replaced'], ['P02', 'replaced']]);
  assert.equal(readJson(join(dir, 'private/replaced/P01.json')).row.persona, 'P01 씨는 매일 아침 보고서를 정리하며 하루를 시작합니다. P01 씨는 표를 좋아합니다.');
  assert.deepEqual(exposures(dir, ['private/replaced', 'panel.json']), []);
  assert.match(readJson(join(dir, 'private/P01.json')).row.persona, /김나래/, 'the original stays');
  writeJson(join(dir, 'private/names.json'), { schemaVersion: 1, people: [{ id: 'P01', names: ['김나래'] }, { id: 'P02', names: [], recheck: '다시 읽어도 이름이 없음' }] });
  assert.equal(applyNames(dir, ids).get('P02'), 'none-confirmed');
});
test('a title of a listed name may stand in ordinary, though no part of a name', (t) => {
  const dir = proposalRun(t);
  writeJson(join(dir, 'private/names.json'), { schemaVersion: 1, people: [{ id: 'P01', names: ['김나래'], ordinary: [{ text: '주무관', why: '직함' }] }, { id: 'P02', names: ['이다온'] }] });
  assert.equal(applyNames(dir, ['P01', 'P02']).get('P01'), 'replaced');
});
for (const [name, people, expected] of [
  ['a name that the text does not hold', [{ id: 'P01', names: ['박나래'] }, { id: 'P02', names: ['이다온'] }], /P01: 원문에 그대로 있지 않은 이름 1개/], ['no name and no second reading', [{ id: 'P01', names: [] }, { id: 'P02', names: ['이다온'] }], /P01: .*recheck/],
  ['a missing person', [{ id: 'P01', names: ['김나래'] }], /패널과 다름: P02/], ['a person twice', [{ id: 'P01', names: ['김나래'] }, { id: 'P01', names: ['김나래'] }, { id: 'P02', names: ['이다온'] }], /패널과 다름: P01/], ['one letter', [{ id: 'P01', names: ['김'] }], /두 글자 이상/],
  ['a whole name as an ordinary word', [{ id: 'P01', names: ['김나래'], ordinary: [{ text: '김나래', why: 'x' }] }], /전체 이름은 입력 mock 에 이미 있을 때만/], ['an ordinary word without a reason', [{ id: 'P01', names: ['김나래'], ordinary: [{ text: '나래' }] }], /text 와 why/], ['an ordinary word from elsewhere', [{ id: 'P01', names: ['김나래'], ordinary: [{ text: '저장', why: 'x' }] }], /이름의 일부가 아닌/],
]) {
  test(`names.json with ${name} is refused without showing a name`, (t) => {
    const dir = proposalRun(t);
    writeJson(join(dir, 'private/names.json'), { schemaVersion: 1, people });
    assert.throws(() => applyNames(dir, ['P01', 'P02']), (e) => e.exitCode === 1 && expected.test(e.message) && !/나래|다온/.test(e.message));
  });
}
test('a missing names.json is refused', (t) => {
  const dir = proposalRun(t);
  rmSync(join(dir, 'private/names.json'));
  assert.throws(() => readNames(dir, ['P01', 'P02']), { exitCode: 1, message: /확인한 기록이 없음/ });
  assert.throws(() => exposures(dir, ['checkpoint-2']), { exitCode: 1 });
});
test('exposures in the files of a run: names, file names and original sentences, none of them shown', (t) => {
  const dir = proposalRun(t), look = () => exposures(dir, ['out', 'checkpoint-2'], { originals: true });
  assert.deepEqual(look(), []);
  writeFileAtomic(join(dir, 'out/01-a.html'), '<p>여자, 사무원, 서울. P01 의 의견</p>');
  assert.deepEqual(look(), [], 'facts of the panel may stand in a page');
  writeFileAtomic(join(dir, 'out/02-b.html'), '<p>이다온 씨는 회의  일정을\n관리합니다.</p><p>나래 씨는 <b>표를</b> 좋아합니다.</p>');
  writeFileAtomic(join(dir, 'out/김나래.png'), 'x');
  const found = look();
  assert.deepEqual(found.map((l) => l.replace(/^.*?(?=P0)/, '').replace(HINT, '')).sort(), ['P01 의 이름 1곳', 'P01 의 이름 일부 1곳', 'P01 의 원문 1곳', 'P02 의 이름 1곳', 'P02 의 원문 1곳'].sort());
  assert.ok(found.some((l) => l.startsWith('out/02-b.html: ')) && found.some((l) => l.startsWith('out 의 파일 이름: ')));
  assert.doesNotMatch(found.join('\n'), /나래|다온/);
  change(dir, 'private/names.json', (n) => { n.people[0].ordinary = [{ text: '나래', why: '화면의 낱말' }]; });
  assert.ok(!look().some((l) => /일부/.test(l)));
});
test('a name that the input page already shows can be listed, another whole name still counts', (t) => {
  const dir = proposalRun(t), base = '<p>담당자 김나래</p>', list = (text, i = 0) => change(dir, 'private/names.json', (n) => { n.people[i].ordinary = [{ text, why: '입력 화면의 담당자 예시' }]; });
  writeFileAtomic(join(dir, 'base.html'), base);
  writeFileAtomic(join(dir, 'out/mock.html'), base);
  assert.deepEqual(exposures(dir, ['out']), [`out/mock.html: P01 의 이름 1곳${HINT}`]);
  list('김나래');
  assert.deepEqual(exposures(dir, ['out']), []);
  writeFileAtomic(join(dir, 'out/01-a.html'), '<p>이다온</p>');
  assert.deepEqual(exposures(dir, ['out']), ['out/01-a.html: P02 의 이름 1곳'], 'no way out for a name that the page did not have');
  list('이다온', 1);
  assert.throws(() => exposures(dir, ['out']), { exitCode: 1, message: /P02: 전체 이름은 입력 mock 에 이미 있을 때만/ });
  change(dir, 'private/names.json', (n) => { n.people[1].ordinary = []; });
  applyNames(dir, ['P01', 'P02']);
  assert.doesNotMatch(JSON.stringify(readJson(join(dir, 'private/replaced/P01.json'))), /나래/, 'the own text is replaced all the same');
});
