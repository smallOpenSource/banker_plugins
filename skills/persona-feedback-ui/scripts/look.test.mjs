// look.mjs and what checkpoint 1, checkpoint 2 and the approval make of it: a session said that it had checked the
// previews and the captures, and had opened none and one of them.
// node --test skills/persona-feedback-ui/scripts/look.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { answer, change, emptyRun, lookAll, openDraft, pf, proposalRun } from './checkpoint-fixtures.mjs';
import { requireApproval } from './lib/checkpoint.mjs';
import { PREVIEWS, SHOTS, fixesOf, lookAt, toLook, unlooked } from './lib/look.mjs';
import { readJson, readRun, sha256, updateRun, writeFileAtomic, writeJson } from './lib/run-state.mjs';
import { removeTree } from './remove-tree.mjs';
import { draftRun } from './report-fixtures.mjs';

const open2 = (dir, ...more) => pf(dir, 'checkpoint', 'open', '2', ...more);
const NOBODY = /시안 그림 7장을 사용자에게 보이기 전에 아무도 보지 않음/;
/** A run before checkpoint 2 whose previews nobody looked at. */
function unseenRun(t) {
  const dir = proposalRun(t);
  removeTree(join(dir, PREVIEWS));
  return dir;
}

test('checkpoint 2 does not open before every preview has words of its own, and says what to do', async (t) => {
  const dir = unseenRun(t), stopped = await open2(dir);
  assert.deepEqual([stopped.code, readRun(dir).checkpoints.length], [1, 1]);
  assert.match(stopped.err, /그림 7장 가운데 7장에 본 것을 적지 않음\. 빈 칸: V001, V002, V004, V006, V007, V011, V020\n할 일: [^\n]*Read[^\n]*view_image[^\n]*look\.json 의 saw 에[^\n]*\n[^\n]*--no-look/);
  assert.equal(readJson(join(dir, PREVIEWS)).pictures.length, 7, 'the rows to fill are there');
  const write = (texts) => change(dir, PREVIEWS, (v) => { v.pictures.forEach((p, i) => { p.saw = texts[i] ?? p.saw; p.fix = '없음'; }); });
  write(['V001 이상 없음', 'V002: 이상 없음.', '단추가 파랗고 박스가 단추를 가리킴', ' ', '목록의 글이 오른쪽에서 잘림', '초록 단추', '두 단추 사이가 4px 로 좁음']);
  const same = await open2(dir);
  assert.equal(same.code, 1);
  assert.match(same.err, /7장 가운데 3장에 본 것을 적지 않음\. 빈 칸: V006\. 다른 그림과 똑같은 글: V001, V002\n/);
  write(['파란 단추', '두 단추 사이가 8px 로 좁음', undefined, '표가 한 줄로 줄어듦']);
  const shown = await open2(dir);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /\n시안 그림 7장을 열어 보고 본 것을 적음\(previews\/look\.json\)\n[^]*\n물을 것\n/);
  assert.deepEqual(readRun(dir).checkpoints[1].look, { pictures: 7, unseen: 0 });
  const given = await answer(dir, 2, { answer: 'approved' });
  assert.equal(given.code, 0, given.err);
  assert.doesNotMatch(given.out, /보지 않음/);
  assert.equal(requireApproval(dir, 2).look.unseen, 0);
});

/** A preview that another change set gave another picture. */
const redrawn = (dir, id, text = 'made again') => change(dir, 'previews.json', (v) => { const e = v.entries.find((x) => x.id === id); e.preview.sha256 = sha256(text); e.changesSha256 = [sha256(text)]; });

test('checkpoint 2 does not open before the look says what to mend, and tells what was not mended', async (t) => {
  const dir = proposalRun(t), fix = (id, text) => change(dir, PREVIEWS, (v) => { v.pictures.find((p) => p.id === id).fix = text; });
  fix('V001', '');
  change(dir, PREVIEWS, (v) => { delete v.pictures[1].fix; });
  const stopped = await open2(dir);
  assert.equal(stopped.code, 1, stopped.out);
  assert.match(stopped.err, /그림 7장 가운데 2장에 고칠 점을 적지 않음: V001, V002\n할 일: [^\n]*look\.json 의 fix 에는 고칠 점을 적고 없으면 없음 이라고 적음/);
  fix('V001', '층 고르개의 높이가\n 옆 칸과 어긋남');
  fix('V002', ' 없음. ');
  const shown = await open2(dir);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out.split('\n물을 것\n')[0], /그림 검토에서 나왔으나 고치지 않은 점 1건\n {4}V001\(S01-1\) 층 고르개의 높이가 옆 칸과 어긋남\n/);
  // made again: the note is of a picture that is gone
  writeFileAtomic(join(dir, 'previews/img/V001.png'), 'made again');
  redrawn(dir, 'V001');
  lookAt(dir, PREVIEWS);
  assert.deepEqual(fixesOf(dir), { left: [], untold: [] });
});

test('a proposal shown before there was a place for what to mend is shown again, and says so', async (t) => {
  const dir = proposalRun(t);
  assert.equal((await open2(dir)).code, 0);
  change(dir, PREVIEWS, (v) => { for (const p of v.pictures) delete p.fix; });
  removeTree(join(dir, 'look-made.json')); // an older version had neither
  const r = await open2(dir);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /본 것만 적고 고칠 점이 있는지는 적지 않은 시안 그림 7장: V001, /);
});

test('a preview made again loses its words; the others keep theirs', async (t) => {
  const dir = proposalRun(t);
  writeFileAtomic(join(dir, 'previews/img/V002.png'), 'made again');
  redrawn(dir, 'V002');
  const kept = readJson(join(dir, PREVIEWS)).pictures.find((p) => p.id === 'V001').saw, look = lookAt(dir, PREVIEWS);
  assert.deepEqual([look.pictures, look.left, look.unseen], [7, 1, ['V002']]);
  assert.equal(readJson(join(dir, PREVIEWS)).pictures.find((p) => p.id === 'V001').saw, kept);
});

test('a run that cannot open pictures goes on with --no-look, and the user is told at both ends', async (t) => {
  const dir = unseenRun(t), r = await open2(dir, '--no-look', '그림을 여는 도구가 없음');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out.split('\n물을 것\n')[0], new RegExp(`\n${NOBODY.source}[^\n]*까닭: 그림을 여는 도구가 없음\n`), 'before the questions, which is what goes to the user');
  const given = await answer(dir, 2, { answer: 'approved' });
  assert.equal(given.code, 0, given.err);
  assert.match(given.out, NOBODY);
  assert.deepEqual(requireApproval(dir, 2).look, { pictures: 7, unseen: 7 });
  change(dir, 'approval-2.json', (v) => { v.look.unseen = 0; });
  assert.throws(() => requireApproval(dir, 2), /해시와 다름/, 'the approval cannot be made another one later');
});

test('--no-look counts only what nobody saw, does not last, and needs a reason and checkpoint 2', async (t) => {
  const dir = proposalRun(t);
  change(dir, PREVIEWS, (v) => { v.pictures[0].saw = ''; });
  assert.match((await open2(dir, '--no-look', '시간이 모자람')).out, /시안 그림 7장 가운데 1장을 사용자에게 보이기 전에 아무도 보지 않음/);
  assert.equal((await open2(dir)).code, 1, 'shown again without it: the pictures have to be looked at');
  lookAll(dir);
  assert.match((await open2(dir, '--no-look', '시간이 모자람')).out, /시안 그림 7장을 열어 보고 본 것을 적음/);
  for (const none of ['없음', '없음.', '-', 'none', 'N/A', '해당 없음']) {
    const r = await open2(dir, '--no-look', none);
    assert.equal(r.code, 2, none);
    assert.match(r.err, /까닭을 한 줄로 적음[^\n]*checkpoint open 2 --no-look '<까닭>' 을 다시 실행/);
  }
  for (const args of [['2', '--no-look', ' '], ['2', '--no-look', '가\n나'], ['1', '--no-look', '까닭']]) assert.equal((await pf(dir, 'checkpoint', 'open', ...args)).code, 2, args.join(' '));
});

test('a file that cannot be read is told and not written over', async (t) => {
  const dir = proposalRun(t), file = join(dir, PREVIEWS);
  for (const text of ['{ "pictures": [ { "saw": "본 것" ', '[]']) {
    writeFileSync(file, text);
    const r = await open2(dir);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /look\.json (?:이 올바른 JSON 이 아님|에 pictures 목록이 없음)/);
    assert.equal(readFileSync(file, 'utf8'), text);
  }
});

test('a checkpoint opened before there was a record of the look: the answer is taken and nobody is said to have looked', async (t) => {
  const dir = proposalRun(t);
  assert.equal((await open2(dir)).code, 0);
  removeTree(join(dir, PREVIEWS));
  updateRun(dir, (r) => { delete r.checkpoints[1].look; });
  const r = await answer(dir, 2, { answer: 'approved' });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, NOBODY);
});

test('without a preview there is nothing to look at', async (t) => {
  const dir = emptyRun(t);
  assert.equal(toLook(lookAt(dir, PREVIEWS)), '');
  assert.equal(existsSync(join(dir, PREVIEWS)), false);
  assert.deepEqual([unlooked(undefined), unlooked({ pictures: 0, unseen: 0 })], ['', '']);
});

test('draft build says what is left to look at before the draft is opened', async (t) => {
  const dir = draftRun(t);
  assert.match((await pf(dir, 'draft', 'build')).out, /시안 없음 1건\n다음: draft open\n/);
  removeTree(join(dir, PREVIEWS));
  const { out, code } = await pf(dir, 'draft', 'build');
  assert.equal(code, 0);
  assert.match(out, /\n시안 그림 7장 가운데 7장에 본 것을 적지 않음[^]*그 뒤 고칠 점이 없으면 draft open/);
  await openDraft(dir);
  assert.equal((await open2(dir)).code, 1, 'an opened draft does not stand for the look');
});

test('checkpoint 1 tells how many captures were opened, and opens either way', async (t) => {
  const dir = proposalRun(t, () => {}, { until: 1 }), tile = (name) => ({ file: `shots/cur/${name}.webp`, sha256: sha256(`${name}w`), yCss: 0, hCss: 10, png: { file: `shots/cur/${name}.png`, sha256: sha256(name) } });
  writeJson(join(dir, 'shots/cur/index.json'), { states: [{ screen: 'S01', key: 'a', error: null, tiles: [tile('S01-a')] }, { screen: 'S01', key: 'b', error: null, tiles: [tile('S01-b'), tile('S01-b-2')] }] });
  const said = async () => (await pf(dir, 'checkpoint', 'open', '1')).out.split('\n물을 것\n')[0];
  assert.match(await said(), /캡처 3장 가운데 열어 보고 본 것을 적은 그림 0장\n/);
  assert.deepEqual(readJson(join(dir, SHOTS)).pictures.map((p) => [p.id, p.file]), [['S01:a', 'shots/cur/S01-a.png'], ['S01:b', 'shots/cur/S01-b.png'], ['S01:b', 'shots/cur/S01-b-2.png']]);
  change(dir, SHOTS, (v) => { v.pictures[1].saw = '빈 목록과 안내 글'; });
  assert.match(await said(), /캡처 3장 가운데 열어 보고 본 것을 적은 그림 1장\n/);
});

// A session wrote shots/look.json again without the sha256 of five pictures, called `shoot cur` with its output thrown
// away and then another command. The five texts were gone, and it stopped to ask the user who had done that.
const STATES = ['a', 'floor2', 'floor4', 'dialog', 'full'];
const shotsRun = (t) => {
  const dir = proposalRun(t, () => {}, { until: 1 }), page = readJson(join(dir, 'elements.json')), index = (over = {}) => writeJson(join(dir, 'shots/cur/index.json'), { states: STATES.map((key) => ({ screen: 'S01', key, error: null, tiles: [{ file: `shots/cur/S01-${key}.png`, sha256: sha256(over[key] ?? key), yCss: 0, hCss: 10 }] })) });
  writeJson(join(dir, 'elements.json'), { ...page, items: STATES.flatMap((state) => page.items.map((e) => ({ ...e, state }))) });
  index();
  lookAt(dir, SHOTS);
  const text = (key) => `${key} 화면에서 본 것`, measure = (key, words) => change(dir, 'elements.json', (d) => { d.items.find((e) => e.state === key).text = words; });
  return { dir, index, measure, text, rows: () => readJson(join(dir, SHOTS)).pictures, write: (more = () => ({})) => writeJson(join(dir, SHOTS), { schemaVersion: 1, pictures: STATES.map((key, i) => ({ id: `S01:${key}`, file: `shots/cur/S01-${key}.png`, saw: text(key), ...more(key, i) })) }) };
};
const next = async (dir) => { const r = await pf(dir, 'panel', 'candidates'); assert.notEqual(r.code, 0); return r.out; };

test('words stay with a picture that is the same, whatever else of its row was lost', async (t) => {
  const { dir, index, rows, write, text } = shotsRun(t), sums = rows().map((r) => r.sha256);
  const whole = (why) => { assert.deepEqual(rows().map((r) => [r.saw, r.sha256]), STATES.map((key, i) => [text(key), sums[i]]), why); assert.deepEqual(Object.keys(rows()[1]), ['id', 'file', 'sha256', 'saw']); };
  for (const [why, more] of [['five without sha256', (_, i) => (i ? {} : { sha256: sums[0] })], ['a wrong sha256', () => ({ sha256: 'abc' })], ['only the number', () => ({ file: undefined })], ['only the file, as a full path', (key) => ({ id: undefined, file: join(dir, `shots/cur/S01-${key}.png`) })]]) {
    write(more);
    assert.deepEqual([lookAt(dir, SHOTS).left, lookAt(dir, SHOTS).left], [0, 0], why);
    whole(why);
  }
  change(dir, SHOTS, (v) => { v.pictures = v.pictures.slice(0, 2); });
  lookAt(dir, SHOTS);
  whole('rows left out');
  index({ floor2: 'the same screen drawn a little differently' });
  assert.equal(lookAt(dir, SHOTS).left, 0, 'the way there and what was measured are the same');
  assert.deepEqual([rows()[1].saw, rows()[1].sha256 !== sums[1]], [text('floor2'), true]);
  assert.doesNotMatch(await next(dir), /비운 칸/);
  change(dir, SHOTS, (v) => { v.pictures[0].saw = ''; });
  assert.deepEqual(lookAt(dir, SHOTS).unseen, ['S01:a'], 'who empties a text means it');
});

test('a picture that changed loses its words, with the reason in the row and after the next commands', async (t) => {
  const { dir, index, measure, rows, write, text } = shotsRun(t), WHY = /shots\/look\.json 에서 비운 칸: S01:floor2\. 까닭: 다시 찍은 그림이 전과 다름\n이 프로그램이 한 일이라 사용자에게 묻지 않고 이어 감\./;
  write();
  index({ floor2: 'other' });
  measure('floor2', '다른 글자');
  const old = readJson(join(dir, 'look-made.json')).records[SHOTS].rows[1].sha256, look = lookAt(dir, SHOTS);
  assert.deepEqual([look.unseen, rows()[1].saw, rows()[1].cleared, rows()[0].saw], [['S01:floor2'], '', '다시 찍은 그림이 전과 다름', text('a')]);
  assert.match(await next(dir), WHY, 'the output of the command that did it may be lost');
  assert.equal(readJson(join(dir, 'look-made.json')).records[SHOTS].rows[1].past.at(-1).saw, text('floor2'));

  write((key) => (key === 'floor2' ? { sha256: old } : {}));
  assert.deepEqual([lookAt(dir, SHOTS).unseen, rows()[1].saw], [['S01:floor2'], ''], 'a row of the picture before');
  assert.match(await next(dir), /비운 칸: S01:floor2\. 까닭: 바뀌기 전 그림의 sha256 이 적힌 줄이라/);
  write();
  assert.deepEqual([lookAt(dir, SHOTS).copied, lookAt(dir, SHOTS).left], [['S01:floor2'], 1], 'the old words are no look at the new picture');
  change(dir, SHOTS, (v) => { v.pictures[1].saw = '새 그림에서 본 것'; });
  assert.equal(lookAt(dir, SHOTS).left, 0);
  assert.equal('cleared' in rows()[1], false);
  assert.doesNotMatch(await next(dir), /비운 칸/);

  index();
  measure('floor2', '저장');
  assert.deepEqual([lookAt(dir, SHOTS).left, rows()[1].saw], [0, text('floor2')], 'the picture is again what it was');
});

test('a reason is said three times at most, and rows of no picture are named', async (t) => {
  const { dir, index, measure, write } = shotsRun(t);
  write();
  index({ full: 'other' });
  measure('full', '다른 글자');
  lookAt(dir, SHOTS);
  for (const expected of [true, true, true, false]) assert.equal((await next(dir)).includes('비운 칸: S01:full'), expected);
  change(dir, SHOTS, (v) => { v.pictures.push({ id: 'S09:a', file: 'shots/cur/S09-a.png', saw: '어딘가에서 본 것' }); });
  lookAt(dir, SHOTS);
  assert.match(await next(dir), /shots\/look\.json 에서 뺀 줄: S09:a\. 까닭: 어느 그림의 줄인지 알 수 없어 뺌/);
  assert.match(readFileSync(join(dir, 'look-made.json'), 'utf8'), /어딘가에서 본 것/);
});

test('a record of an older version keeps what fits and says what it cannot tell', async (t) => {
  const { dir, rows, write, text } = shotsRun(t), sums = rows().map((r) => r.sha256);
  removeTree(join(dir, 'look-made.json'));
  write((_, i) => (i ? {} : { sha256: sums[0] }));
  assert.deepEqual([lookAt(dir, SHOTS).left, rows()[0].saw, rows()[1].saw], [4, text('a'), '']);
  assert.match(await next(dir), /비운 칸: S01:floor2, S01:floor4, S01:dialog, S01:full\. 까닭: sha256 이 지금 그림의 것이 아니고, 전 그림의 기록도 없음/);
});

test('a preview keeps its words when its record is written again, and when it is away for a while', (t) => {
  const dir = proposalRun(t), status = (to) => change(dir, 'previews.json', (v) => { v.entries.find((e) => e.id === 'V002').status = to; }), row = () => readJson(join(dir, PREVIEWS)).pictures.find((p) => p.id === 'V002');
  const { saw, fix } = row();
  writeJson(join(dir, PREVIEWS), { pictures: readJson(join(dir, PREVIEWS)).pictures.map((p) => ({ id: p.id, saw: p.saw, fix: p.fix })) });
  assert.equal(lookAt(dir, PREVIEWS).left, 0);
  status('missing');
  lookAt(dir, PREVIEWS);
  assert.equal(row(), undefined);
  status('ready');
  assert.equal(lookAt(dir, PREVIEWS).left, 0);
  assert.deepEqual([row().saw, row().fix], [saw, fix]);
});
