// preview-plan.test.mjs: what gets a preview, in which order and up to which limit, and what a missing one means.
// No browser. The pages themselves are tested in preview.test.mjs.
import { strict as assert } from 'node:assert';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { change, pf, proposalRun } from './checkpoint-fixtures.mjs';
import { previewShortfall } from './lib/checkpoint.mjs';
import { linkPreviews, pickCombined, pickProbes, pickStates, pixelsChanged, planPreviews, settleActions, unagreedText } from './lib/preview.mjs';
import { PREVIEW_LIMITS, readJson, updateRun, writeJson } from './lib/run-state.mjs';
import { png } from './report-fixtures.mjs';

const SCREENS = [{ id: 'S01', priority: 2, states: [{ key: 'a' }, { key: 'b' }] }, { id: 'S02', priority: 1, states: [{ key: 'a' }] }];
const option = (id, more = {}) => ({ id, text: id, previewIds: [], noPreviewReason: '', incompatibleWith: [], ...more });
const KEEP = option('K', { keep: true });
/** An item with its own decision. `more` changes both. */
const pair = (id, more = {}) => {
  const { screen = 'S01', state = 'a', irreversible = false, dependsOn = [], final = 'visual', targets, ...rest } = more;
  return { item: { id, screen, state, irreversible, dependsOn, display: { declared: final, final } },
    decision: { id: `D-${id}`, targets: targets ?? [{ item: id, defaultAction: 'implement', holdReason: '' }], options: [option('A'), option('B'), option('C'), KEEP], pick: 'A', confidence: 0.9, askCandidate: false, ask: false, belowThreshold: false, ...rest } };
};
const setOf = (id, opt = 'A') => ({ items: [{ item: id, option: opt }], probes: [] });
const planOf = (pairs, { sets = pairs.map((p) => setOf(p.item.id)), limits = PREVIEW_LIMITS } = {}) => planPreviews({ items: pairs.map((p) => p.item), decisions: pairs.map((p) => p.decision), screens: SCREENS, sets, limits });
const actionsOf = (pairs, entries = []) => settleActions({ items: pairs.map((p) => p.item), decisions: pairs.map((p) => p.decision), entries }).flatMap((d) => d.targets.map((t) => `${t.item} ${t.defaultAction} ${t.holdReason}`.trim()));
const entry = (id, status, opt = 'A', kind = 'single') => ({ id: `V-${id}-${opt}`, kind, items: [id], option: opt, status });
const names = (jobs) => jobs.map((j) => `${j.item} ${j.option}`);

describe('priority', () => {
  test('low confidence first, then hard to undo, then the importance of the screen, then the number', () => {
    const plan = planOf([pair('S01-10'), pair('S01-2'), pair('S02-1', { screen: 'S02' }), pair('S01-3', { irreversible: true }), pair('S01-4', { confidence: 0.8 })]);
    assert.deepEqual(plan.singles.map((j) => j.item), ['S01-4', 'S01-3', 'S02-1', 'S01-2', 'S01-10']);
  });
  test('an item whose recommendation keeps the screen needs no preview, one that is on hold does', () => {
    const plan = planOf([pair('S01-1', { pick: 'K' }), pair('S01-2', { targets: [{ item: 'S01-2', defaultAction: 'none', holdReason: '' }] }), pair('S01-3', { targets: [{ item: 'S01-3', defaultAction: 'hold', holdReason: 'below-threshold' }] })]);
    assert.deepEqual(plan.singles.map((j) => j.item), ['S01-3']);
  });
  test('an item that stays as it is gets its alternatives tried, also when it is a wording', () => {
    for (const final of ['visual', 'wording']) assert.deepEqual(names(planOf([pair('S01-1', { ask: true, pick: 'K', final })]).alternatives), ['S01-1 A', 'S01-1 B'], final);
  });
  test('an item without a change set is planned with none, so that its author can be asked', () => {
    const plan = planOf([pair('S01-1'), pair('S01-2')], { sets: [setOf('S01-1'), { items: [{ item: 'S01-1', option: 'A' }, { item: 'S01-2', option: 'A' }], probes: [] }] });
    assert.deepEqual(plan.singles.map((j) => Boolean(j.set)), [true, false], 'a combination set is not the own set of an item');
  });
});

describe('alternatives of the decisions that may become a question', () => {
  test('two options at most, never the recommended one and never keep', () => {
    assert.deepEqual(names(planOf([pair('S01-1', { ask: true }), pair('S01-2')]).alternatives), ['S01-1 B', 'S01-1 C']);
    assert.deepEqual(names(planOf([pair('S01-1', { ask: true, pick: 'B' })]).alternatives), ['S01-1 A', 'S01-1 C']);
  });
  test('when the question goes to another decision, its alternatives are planned instead', () => {
    const plan = (first, second) => names(planOf([pair('S01-1', { askCandidate: first }), pair('S01-2', { askCandidate: second })]).alternatives);
    assert.deepEqual(plan(true, false), ['S01-1 B', 'S01-1 C']);
    assert.deepEqual(plan(false, true), ['S01-2 B', 'S01-2 C']);
    assert.deepEqual(plan(false, false), []);
  });
  test('six in all; the rest is named as left out', () => {
    const plan = planOf([1, 2, 3, 4].map((n) => pair(`S01-${n}`, { askCandidate: true })));
    assert.equal(plan.alternatives.length, 6);
    assert.deepEqual(names(plan.leftOut), ['S01-4 B', 'S01-4 C']);
    assert.deepEqual(planOf([1, 2, 3].map((n) => pair(`S01-${n}`, { askCandidate: true }))).leftOut, []);
  });
  test('every visual item of a decision gets one, a wording does not', () => {
    const [a, b, c] = [pair('S01-1', { askCandidate: true, targets: ['S01-1', 'S01-2', 'S01-3'].map((id) => ({ item: id, defaultAction: 'implement', holdReason: '' })) }), pair('S01-2'), pair('S01-3', { final: 'wording' })];
    assert.deepEqual(names(planPreviews({ items: [a.item, b.item, c.item], decisions: [a.decision], screens: SCREENS, sets: [], limits: PREVIEW_LIMITS }).alternatives), ['S01-1 B', 'S01-2 B', 'S01-1 C', 'S01-2 C']);
  });
});

describe('limits of probes and states', () => {
  const probe = (id, screen, items) => ({ id, from: { screen, state: 'a' }, ...(items ? { items } : {}) });
  test('cross probes first, then the importance of the screen; the rest is listed as not checked', () => {
    const { chosen, skipped } = pickProbes([probe('S01-1-P1', 'S01'), probe('S02-1-P1', 'S02'), probe('X01', 'S01', ['S01-1', 'S02-1'])], { screens: SCREENS, limit: 2 });
    assert.deepEqual(chosen.map((p) => p.id), ['X01', 'S02-1-P1']);
    assert.deepEqual(skipped, [{ id: 'S01-1-P1', reason: '상한' }]);
  });
  test('48 probes fit, the 49th does not, and one probe named twice counts once', () => {
    const many = (n) => Array.from({ length: n }, (_, i) => probe(`P${100 + i}`, 'S01'));
    assert.equal(pickProbes([...many(48), ...many(48)], { screens: SCREENS, limit: PREVIEW_LIMITS.singleProbes }).skipped.length, 0);
    assert.deepEqual(pickProbes(many(49), { screens: SCREENS, limit: PREVIEW_LIMITS.comboProbes }).skipped.map((p) => p.id), ['P148']);
  });
  test('states follow the importance of the screens', () => {
    assert.deepEqual(pickStates(SCREENS, 2), { chosen: [{ screen: 'S02', state: 'a' }, { screen: 'S01', state: 'a' }], skipped: [{ screen: 'S01', state: 'b' }] });
    assert.deepEqual(pickStates(SCREENS, 64).skipped, []);
  });
});

describe('pictures of the whole set', () => {
  const at = (id, screen, state = 'a') => ({ id, screen, state });
  const items = [at('S01-1', 'S01'), at('S01-2', 'S01'), at('S01-3', 'S01'), at('S01-4', 'S01', 'b'), at('S02-1', 'S02'), at('S02-2', 'S02')], all = ['S01:a', 'S01:b', 'S02:a'];
  const pick = (more) => pickCombined({ items, linked: [], screens: SCREENS, replayed: all, limit: 32, ...more });
  test('a state with one change and a picture of its own needs none', () => {
    assert.deepEqual(pick({}), { chosen: [{ screen: 'S01', state: 'a' }, { screen: 'S02', state: 'a' }], omitted: [] });
  });
  test('a state with an item that has no picture of its own comes first', () => {
    assert.deepEqual(pick({ linked: ['S01-4'] }).chosen[0], { screen: 'S01', state: 'b' });
    assert.deepEqual(pick({ linked: ['S01-4'], limit: 1 }).chosen, [{ screen: 'S01', state: 'b' }]);
  });
  test('a state that the limit leaves out is named, and so is one that was not replayed', () => {
    assert.deepEqual(pick({ limit: 1 }), { chosen: [{ screen: 'S01', state: 'a' }], omitted: [{ screen: 'S02', state: 'a', reason: 'limit' }] });
    assert.deepEqual(pick({ replayed: ['S01:a'] }).omitted, [{ screen: 'S02', state: 'a', reason: 'not-replayed' }]);
  });
  test('as many changes: the more important screen wins', () => {
    assert.deepEqual(pickCombined({ items: items.filter((x) => x.id !== 'S01-3'), linked: [], screens: SCREENS, replayed: all, limit: 1 }).chosen, [{ screen: 'S02', state: 'a' }]);
  });
});

describe('default actions', () => {
  test('a missing preview puts an item on hold, every other status keeps the recommendation', () => {
    for (const status of ['ready', 'combined-only', 'no-visible-change']) assert.deepEqual(actionsOf([pair('S01-1')], [entry('S01-1', status)]), ['S01-1 implement'], status);
    assert.deepEqual(actionsOf([pair('S01-1')], [entry('S01-1', 'missing')]), ['S01-1 hold no-preview']);
  });
  test('the missing preview of an alternative does not count', () => {
    assert.deepEqual(actionsOf([pair('S01-1')], [entry('S01-1', 'ready'), entry('S01-1', 'missing', 'B', 'alternative')]), ['S01-1 implement']);
  });
  test('when the recommendation moves to an option without a preview, the item is on hold until it has one', () => {
    const moved = pair('S01-1', { pick: 'B', targets: [{ item: 'S01-1', defaultAction: 'implement', holdReason: '' }] });
    assert.deepEqual(actionsOf([moved], [entry('S01-1', 'ready'), entry('S01-1', 'missing', 'B')]), ['S01-1 hold no-preview']);
    assert.deepEqual(actionsOf([moved], [entry('S01-1', 'ready'), entry('S01-1', 'ready', 'B')]), ['S01-1 implement']);
  });
  test('a preview that was made after all takes the item off hold', () => {
    const held = pair('S01-1', { targets: [{ item: 'S01-1', defaultAction: 'hold', holdReason: 'no-preview' }] });
    assert.deepEqual(actionsOf([held], [entry('S01-1', 'ready')]), ['S01-1 implement']);
  });
  test('low confidence holds, a conflict stays held, a kept screen is none', () => {
    const conflict = pair('S01-2', { targets: [{ item: 'S01-2', defaultAction: 'hold', holdReason: 'conflict' }] });
    assert.deepEqual(actionsOf([pair('S01-1', { belowThreshold: true }), conflict, pair('S01-3', { pick: 'K' })]), ['S01-1 hold below-threshold', 'S01-2 hold conflict', 'S01-3 none']);
  });
  test('none stays none only when no option keeps the screen; otherwise the recommendation decides', () => {
    const none = (options) => pair('S01-1', { targets: [{ item: 'S01-1', defaultAction: 'none', holdReason: '' }], options });
    assert.deepEqual(actionsOf([none([option('A')])]), ['S01-1 none']);
    assert.deepEqual(actionsOf([none([option('A'), KEEP])]), ['S01-1 implement']);
  });
  test('hold passes on along dependencies, also over two steps, and only there', () => {
    const three = [pair('S01-3', { dependsOn: ['S01-2'] }), pair('S01-2', { dependsOn: ['S01-1'] }), pair('S01-1'), pair('S01-4')];
    assert.deepEqual(actionsOf(three, [entry('S01-1', 'missing')]), ['S01-3 hold dependency', 'S01-2 hold dependency', 'S01-1 hold no-preview', 'S01-4 implement']);
    assert.deepEqual(actionsOf(three, [entry('S01-1', 'ready')]), ['S01-3 implement', 'S01-2 implement', 'S01-1 implement', 'S01-4 implement']);
  });
});

test('options name their previews or the reason why there is none', () => {
  const links = (entries, more = {}) => linkPreviews([pair('S01-1', more).decision], entries)[0].options.map((o) => o.previewIds[0] ?? o.noPreviewReason);
  assert.deepEqual(links([entry('S01-1', 'ready'), entry('S01-1', 'ready', 'B', 'alternative')]), ['V-S01-1-A', 'V-S01-1-B', '시안 없음(대안)', '현재 화면']);
  assert.deepEqual(links([entry('S01-1', 'missing')])[0], '시안 없음');
  assert.deepEqual(links([entry('S01-1', 'no-visible-change')])[0], '화면 변화 없음');
});

describe('share of failed previews', () => {
  const short = (missing, all, more = []) => {
    const pairs = [...Array.from({ length: all }, (_, i) => pair(`S01-${i + 1}`)), ...more];
    return previewShortfall({ items: pairs.map((p) => p.item), decisions: pairs.map((p) => p.decision), limits: PREVIEW_LIMITS, previews: { entries: pairs.filter((p) => p.decision.pick === 'A').map((p, i) => entry(p.item.id, i < missing ? 'missing' : 'ready')) } });
  };
  test('1 of 3 goes on; 3 of 3 and 4 of 10 stop', () => {
    assert.equal(short(1, 3), '');
    assert.match(short(3, 3), /모두 시안 없음/);
    assert.match(short(4, 10), /30%를 넘음/);
    assert.equal(short(3, 10), '', '30% is not over 30%');
  });
  test('a wording needs no preview, and an item that keeps the screen counts nowhere', () => {
    assert.equal(short(0, 0, [pair('S01-1', { final: 'wording' })]), '');
    const kept = [1, 2, 3, 4].map((n) => pair(`S02-${n}`, { pick: 'K', targets: [{ item: `S02-${n}`, defaultAction: 'none', holdReason: '' }] }));
    assert.match(short(3, 9, kept), /30%를 넘음/, 'four kept items do not lower the share');
  });
});

describe('words nobody agreed on', () => {
  const doc = (...texts) => ({ items: texts.map((text) => ({ text, attrs: {}, before: null, after: null })) });
  const words = (after, edit, agreed = []) => unagreedText({ before: doc('저장'), after: doc(...after), base: '<button>저장</button>', edits: [{ text: edit }], agreed });
  test('a new word is named, an agreed one, one of the page and a number are not', () => {
    assert.deepEqual(words(['임시 저장 3'], '>임시 저장 3<'), ['임시']);
    assert.deepEqual(words(['임시 저장 3'], '>임시 저장 3<', ['임시 저장']), []);
  });
  test('a new line of words that the page has elsewhere is named, unless it was agreed or the page has the line', () => {
    const line = (after, edit, base, agreed = []) => unagreedText({ before: doc('저장'), after: doc(after), base, edits: [{ text: edit }], agreed }), BASE_PAGE = '<b>저장</b><i>목록에 담음</i><p>자료를 지움</p>';
    assert.deepEqual(line('자료를 담음', "toast('자료를 담음')", BASE_PAGE), ['자료를 담음']);
    assert.deepEqual(line('자료를 담음', "toast('자료를 담음')", BASE_PAGE, ['자료를 담음']), []);
    assert.deepEqual(line('목록에 담음', "toast('목록에 담음')", BASE_PAGE), []);
    assert.deepEqual(line('자료를 담음', 'toast(what + did)', BASE_PAGE), [], 'the page put it together from its own words');
    assert.deepEqual(line('자료를 새로 담음', "toast('자료를 새로 담음')", BASE_PAGE), ['새로']);
  });
  test('a line around values is agreed on by the pieces that previews.md tells to write', () => {
    const look = (agreed) => words(['시작 18시 · 회원 4명 · 20분 안에 앉기'], '`시작 ${h}시 · 회원 ${n}명 · 20분 안에 앉기`', agreed);
    assert.deepEqual(look(['시작', '회원', '20분 안에 앉기']), []);
    assert.deepEqual(look(['시작', '20분 안에 앉기']), ['회원']);
  });
  test('a word that the page made itself is not one of the change', () => {
    assert.deepEqual(words(['오후'], 'color:red'), []);
  });
  test('placeholders and generated content count too', () => {
    const more = (e) => ({ items: [{ text: '', attrs: {}, before: null, after: null, ...e }] });
    assert.deepEqual(unagreedText({ before: doc(), after: more({ attrs: { placeholder: '새로움' } }), base: '', edits: [{ text: 'placeholder="새로움"' }], agreed: [] }), ['새로움']);
    assert.deepEqual(unagreedText({ before: doc(), after: more({ before: { content: '"필수"' } }), base: '', edits: [{ text: 'content:"필수"' }], agreed: [] }), ['필수']);
  });
});

test('changed pixels are counted inside the areas only, and light noise is none', () => {
  const box = { x: 1, y: 1, w: 2, h: 1 }, picture = (color) => png(color, box, { w: 10, h: 5 });
  const [a, b, c] = [picture([200, 0, 0]), picture([0, 0, 0]), picture([195, 0, 0])];
  assert.equal(pixelsChanged(a, b, 2), 8);
  assert.equal(pixelsChanged(a, b, 2, [{ x: 1, y: 1, w: 1, h: 1 }, { x: 1, y: 1, w: 1, h: 1 }]), 4, 'an area given twice counts once');
  assert.equal(pixelsChanged(a, b, 2, [{ x: 5, y: 0, w: 5, h: 5 }]), 0);
  assert.equal(pixelsChanged(a, c, 2), 0);
});

describe('commands without a browser', () => {
  /** The run before `preview combine`: step 9 is done unless `status` says otherwise. */
  const built = (t, status = 'done') => {
    const dir = proposalRun(t);
    writeJson(join(dir, 'shots/cur/index.json'), { schemaVersion: 1, states: [] });
    updateRun(dir, (r) => { r.phases.previews.status = status; });
    return dir;
  };
  test('unknown arguments and a wrong set end with 2', async (t) => {
    const dir = proposalRun(t);
    for (const [argv, message] of [[['preview', 'build', 'more'], /모르는 인자: more/], [['preview', 'check'], /변경 묶음 파일을 지정/], [['preview', 'combine'], /recommended 또는 approved/], [['preview', 'combine', '--set', 'all'], /recommended 또는 approved/], [['preview', 'check', 'items.json'], /변경 묶음 파일이 아님/]]) {
      const r = await pf(dir, ...argv);
      assert.equal(r.code, 2, argv.join(' '));
      assert.match(r.err, message);
    }
  });
  test('candidates lists a shared name until it is judged, and combine refuses before that', async (t) => {
    const dir = built(t);
    change(dir, 'previews/changes/g/S01-1-A.json', (s) => { s.edits[0].text = '.a{color:blue}\n.fresh{color:blue}'; });
    change(dir, 'previews/changes/g/S01-2-A.json', (s) => { s.edits[0].text = ".b{color:blue}\n.b .fresh{color:red}"; });
    const first = await pf(dir, 'preview', 'candidates'), list = readJson(join(dir, 'previews/candidates.json')).candidates;
    assert.equal(first.code, 0, first.err);
    assert.ok(list.length > 0, first.out);
    rmSync(join(dir, 'previews/candidates.json'));
    const refused = await pf(dir, 'preview', 'combine', '--set', 'recommended');
    assert.equal(refused.code, 1);
    assert.match(refused.err, /판정하지 않은 공유 식별자 후보/);
    assert.deepEqual(readJson(join(dir, 'previews/candidates.json')).candidates, list, 'the command that stops writes the list too');
    writeJson(join(dir, 'previews/cross-probes.json'), { schemaVersion: 1, candidates: list.map((c) => ({ ...c, verdict: 'unrelated', why: '시험', probeIds: [] })), probes: [] });
    assert.equal((await pf(dir, 'preview', 'candidates')).code, 0);
    assert.deepEqual(readJson(join(dir, 'previews/candidates.json')).candidates, []);
  });
  test('two sets that overlap without a combination set are named', async (t) => {
    const dir = built(t);
    rmSync(join(dir, 'previews/changes/combo/6-7.json'));
    const r = await pf(dir, 'preview', 'combine', '--set', 'recommended');
    assert.equal(r.code, 1);
    assert.match(r.err, /S01-6.*S01-7/);
  });
  test('combine waits for build, and nothing is made after the second answer', async (t) => {
    const dir = built(t, 'pending');
    assert.match((await pf(dir, 'preview', 'combine', '--set', 'recommended')).err, /preview build 를 먼저/);
    updateRun(dir, (r) => { r.checkpoints.push({ n: 2, openedAt: 'x', closedAt: 'x' }); });
    for (const argv of [['build'], ['combine', '--set', 'recommended']]) assert.match((await pf(dir, 'preview', ...argv)).err, /답을 받은 뒤에는/);
  });
  test('combine of the approved set needs the approval', async (t) => {
    const r = await pf(proposalRun(t), 'preview', 'combine', '--set', 'approved');
    assert.notEqual(r.code, 0);
    assert.match(r.err, /approval-2\.json/);
  });
  test('status prints counts, limits and time', async (t) => {
    const dir = proposalRun(t), r = await pf(dir, 'preview', 'status');
    assert.equal(r.code, 0);
    assert.match(r.out, /개별 시안 5 \/ 48장, 모음 시안 1 \/ 32장, 대안 시안 1 \/ 6장, 전체 7 \/ 86장/);
    assert.match(r.out, /시안 없음 1건: S01-5 anchor/);
    rmSync(join(dir, 'previews.json'));
    assert.match((await pf(dir, 'preview', 'status')).out, /preview build 를 실행/);
  });
});
