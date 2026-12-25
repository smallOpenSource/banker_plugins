// modify compose and modify check on a real run: the page is what the records give, and what check refuses. With test C3.
import { strict as assert } from 'node:assert';
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { change, pf } from './checkpoint-fixtures.mjs';
import { rebuild } from './lib/change-set.mjs';
import { approvedMaterial, writePage } from './lib/modify.mjs';
import { PHASES, hashPath, nextPhase, readJson, readRun, sha256, updateRun, writeJson } from './lib/run-state.mjs';
import { validate } from './lib/schema.mjs';
import { REFUSED, TIP, approvalRecords, approve, compose, diff, edit, openSpace, recommendOther, record, rule } from './modify-fixtures.mjs';

const SLOW = { timeout: 300000 }, PAGE = 'out/modify.html';

describe('the improved page in a real run', { skip: SKIP, concurrency: 3 }, () => {
  let space, composed;
  const read = (dir, file) => readJson(join(dir, file)), text = (dir) => readFileSync(join(dir, PAGE), 'utf8');
  before(async () => {
    space = await openSpace();
    composed = space.copy();
    approvalRecords(composed);
    const r = await compose(composed);
    assert.equal(r.code, 0, r.err);
  }, SLOW);
  after(() => space?.close());

  test('it is reproduced byte for byte, with the documents that follow from it', SLOW, async () => {
    const dir = space.copy(composed), html = readFileSync(join(dir, PAGE));
    const again = await pf(dir, 'modify', 'compose');
    assert.equal(again.code, 0, again.err);
    assert.match(again.out, /승인 조합이 그대로라 점검을 건너뜀/);
    assert.deepEqual(readFileSync(join(dir, PAGE)), html);
    assert.match(text(dir), /color: #1f6b3a; font-size: 19px; font-weight: 600;/);
    assert.equal(text(dir).includes(REFUSED), false);
    for (const [file, kind] of [['diff-catalog.json', 'diff-catalog'], ['after-plan.json', 'after-plan'], ['modify/approved-check.json', 'approved-check'], ['modify/approved-elements.json', 'elements'], ['modify/supplements/2-S01-4.json', 'supplement']]) assert.deepEqual(validate(kind, read(dir, file)), [], file);
    const catalog = read(dir, 'diff-catalog.json').entries;
    assert.deepEqual([...new Set(catalog.map((e) => e.item))], ['S01-1', 'S01-3', 'S01-4', 'S04-1', 'DOC'], 'the refused item is not in it');
    assert.ok(catalog.some((e) => e.kind === 'add' && e.sel === '[data-mx-item="S04-1"]'));
    assert.equal(readRun(dir).phases.modify.status, 'running');
    const r = await pf(dir, 'modify', 'check');
    assert.equal(r.code, 0, r.err);
    assert.equal(readRun(dir).phases.modify.status, 'done');
  });

  /** The page as the records give it now, written without the checks of compose. */
  const force = (dir) => { const m = approvedMaterial(dir); writePage(m, rebuild({ base: m.base, sets: m.sets, records: m.records })); };
  const quality = (dir, edits, more) => record(dir, 4, 'S01-1', 'state-work', edits, more);
  const late = '.badge.good { background: #e9efdc; color: var(--ok); }';
  /** Both commands on a copy; `wrong` prepares it. The page is what the records give unless `wrong` changes it by hand. */
  async function refused(wrong, message, both = true) {
    const dir = space.copy(composed);
    wrong(dir);
    if (both) { const r = await pf(dir, 'modify', 'compose'); assert.equal(r.code, 1, r.out); assert.match(r.err, message); force(dir); }
    const r = await pf(dir, 'modify', 'check');
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, message);
    assert.equal(readRun(dir).phases.modify.status, 'running');
    if (both) assert.doesNotMatch(r.err, /기록에서 다시 만든 결과와 다름/, 'only the content is wrong');
    space.drop(dir);
  }
  const byHand = (from, to) => (dir) => { const now = text(dir).replace(from, to); assert.notEqual(now, text(dir)); writeFileSync(join(dir, PAGE), now); };

  test('one changed character of the page is refused', SLOW, () => refused(byHand('지남</span>', '지난</span>'), /개선본이 기록에서 다시 만든 결과와 다름/, false));
  test('an approval record that was switched off is refused', SLOW, () => refused((dir) => change(dir, 'modify/supplements/2-S01-4.json', (r) => { r.active = false; }), /S01-4/, false));
  test('a trace of a refused item is refused, also when a record brings it in', SLOW, async () => {
    await refused(byHand('.side a {', `${REFUSED} font-weight: 700; }\n.side a {`), /적용하지 않은 변경의 흔적: S01-2 .*font-size: 18px/, false);
    await refused((dir) => quality(dir, [rule(late, '/* S01-2 */ .side { gap: 0; }')], { intendedDiffs: [diff('.side', 'gap', 'normal', '0px')] }), /적용하지 않은 변경의 흔적: S01-2/);
  });
  test('the change of a refused item is refused as a quality record', SLOW, async () => {
    const brand = (text) => (dir) => quality(dir, [rule(late, text)], { intendedDiffs: [diff('.brand', 'fontSize', '19px', '18px')] });
    await refused(brand('.brand { font-size: 18px; }'), /거절하거나 보류한 항목의 변경을 품질 보완으로 넣음: 보완 기록 4, S01-2\. \.brand \{ font-size: 18px \}/);
  });
  test('a mark whose kind contradicts the page is refused, and one that nobody can judge is told', SLOW, async () => {
    const empty = '<div class="empty">기록 없음</div>', add = (mark) => (dir) => quality(dir, [edit(empty, `<div class="empty">기록 없음 <b ${mark} data-mx-item="S01-1">0건</b></div>`, 'template')]);
    await refused(add('data-mx="new"'), /실패: 표시 종류가 add 나 wrap 이 아님: S01-1 b\. new/);
    await refused(add('id="none"'), /실패: 새 요소에 표시 종류가 없음: S01-1 #none/);
    await refused((dir) => quality(dir, [edit('<button class="btn" id="task-sort">', '<button class="btn" id="task-sort" data-mx="add" data-mx-item="S01-1">', 'template')]), /실패: 있던 요소를 새 요소로 표시함: S01-1 #task-sort/);
    const dir = space.copy(composed), sort = '<button class="btn" id="task-sort">정렬</button>', clear = '<button class="btn" id="task-clear">비우기</button>';
    add('')(dir);
    const unsure = await pf(dir, 'modify', 'compose');
    assert.equal(unsure.code, 0, unsure.err);
    assert.match(unsure.out, /표시 종류를 확인하지 못함: S01-1 '0건'/);
    // two elements that changed places, one of them in an element around it
    quality(dir, [edit(`${sort}${clear}`, `<span data-mx="wrap" data-mx-item="S01-1">${clear}</span>${sort.replace('>정렬', ' data-mx-item="S01-1">정렬')}`, 'template')]);
    const moved = await compose(dir);
    assert.equal(moved.code, 0, moved.err);
    assert.doesNotMatch(moved.out, /표시 종류/);
  });
  test('an overlay is refused', SLOW, () => refused((dir) => quality(dir, [edit("window.addEventListener('hashchange', () => {", "new MutationObserver(() => {}).observe(view, { childList: true });\nwindow.addEventListener('hashchange', () => {", 'logic')]), /덧입히기: .*MutationObserver/));
  test('an id of the base page that went away and an added element without a mark are refused', SLOW, async () => {
    await refused((dir) => quality(dir, [edit('id="toast-area" role', 'role', 'html')]), /기준 문서의 id 가 없어짐: toast-area\. id 를 되살리는 보완 기록이 필요함/);
    await refused((dir) => quality(dir, [edit('<div class="empty">기록 없음</div>', '<div class="empty">기록 없음 <b>0건</b></div>', 'template')]), /data-mx-item 표시가 없음: S01-1/);
  });
  test('an item that is named only in a comment marks nothing', SLOW, async () => {
    const plain = '<div class="empty">기록 없음</div>', more = '<div class="empty">기록 없음 <b>0건</b></div>', bare = edit(plain, more, 'template'), RENDER = 'function render() {', STORE = "const STORE = 'onjari-state';";
    await refused((dir) => quality(dir, [edit(plain, `<!-- S01-1 -->${more}`, 'template')]), /data-mx-item 표시가 없음: S01-1/);
    await refused((dir) => quality(dir, [bare, edit(RENDER, `// data-mx-item="S01-1"\n${RENDER}`, 'logic')]), /data-mx-item 표시가 없음: S01-1/);
    await refused((dir) => quality(dir, [bare, rule(late, '/* S01-1 */')]), /data-mx-item 표시가 없음: S01-1/);
    await refused((dir) => quality(dir, [bare, edit('</body>', '<!-- S01-1 --></body>', 'html')]), /data-mx-item 표시가 없음: S01-1/);
    // A real mark counts, also between two strings that look like the ends of a comment.
    const dir = space.copy(composed);
    quality(dir, [edit(STORE, `const EDGES = '<!--';\n${STORE}`, 'logic'), edit(plain, more.replace('<b>', '<b data-mx="add" data-mx-item="S01-1">'), 'template'), edit("window.addEventListener('hashchange', () => {", "const ENDS = '-->';\nwindow.addEventListener('hashchange', () => {", 'logic')]);
    const r = await pf(dir, 'modify', 'compose');
    assert.equal(r.code, 0, r.err);
    assert.ok(text(dir).indexOf("'<!--'") < text(dir).indexOf('data-mx-item="S01-1"') && text(dir).indexOf('data-mx-item="S01-1"') < text(dir).indexOf("'-->'"), 'the mark stands between the two');
  });
  test('a preview picture in out/ is refused', SLOW, () => refused((dir) => { const { preview } = read(dir, 'previews.json').entries.find((e) => e.preview?.file); copyFileSync(join(dir, preview.file), join(dir, 'out/picture.png')); }, /시안 파일이 있음: picture\.png/, false));

  test('a quality record goes into the page without a new check of the approved set', SLOW, async () => {
    const dir = space.copy(composed);
    quality(dir, [rule(late, '.badge.late { color: #8a1d16; }')], { intendedDiffs: [diff('.badge.late', 'color', 'rgb(163, 38, 31)', 'rgb(138, 29, 22)')] });
    const r = await pf(dir, 'modify', 'compose');
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /건너뜀[^]*품질 보완 기록 1건/);
    const { beforeSha256, afterSha256 } = read(dir, 'modify/supplements/4-S01-1.json');
    assert.ok(/^[0-9a-f]{64}$/.test(beforeSha256) && beforeSha256 !== afterSha256, 'compose fills the hashes');
    assert.ok(read(dir, 'diff-catalog.json').entries.some((e) => e.where === '구현하며 더한 보완' && e.sel === '.badge.late'));
    assert.equal((await pf(dir, 'modify', 'check')).code, 0);
  });

  test('a new screen text that is not agreed keeps the step open, an agreed one does not', SLOW, async () => {
    const dir = space.copy(composed), add = (id, text) => change(dir, 'copy.json', (c) => c.entries.push({ id, item: 'S04-1', option: 'A', text }));
    add('C09', '아직 정하지 않은 안내');
    const r = await pf(dir, 'modify', 'check');
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /합의하지 않은 화면 문구: C09 화면 문구\. wording extract/);
    assert.equal(readRun(dir).phases.modify.status, 'running', 'so wording extract takes the text out');
    change(dir, 'wording/agreed.json', (a) => a.sha256.push(sha256('아직 정하지 않은 안내')));
    assert.equal((await pf(dir, 'modify', 'check')).code, 0);
    assert.equal(readRun(dir).phases.modify.status, 'done');
    assert.ok(readRun(dir).phases.modify.outputs['copy.json']);
    add('C10', '더 늦은 안내');
    const later = await pf(dir, 'modify', 'check');
    assert.equal(later.code, 1, later.out);
    assert.match(later.err, /C10 화면 문구\. modify compose 를 다시 실행한 뒤 wording extract/);
    assert.equal((await pf(dir, 'modify', 'compose')).code, 0);
    assert.equal(readRun(dir).phases.modify.status, 'running');
  });

  const minutes = (dir, finalMinutes) => updateRun(dir, (r) => { r.previewLimits.finalMinutes = finalMinutes; });
  test('the wait for a record does not use up the time of the check of the approved set', SLOW, async () => {
    const dir = space.copy(composed), HOURS = 3 * 3600e3;
    updateRun(dir, (r) => { r.phases.modify.startedAt = new Date(Date.now() - HOURS).toISOString(); });
    record(dir, 4, 'S01-4', 'conflict', [edit('font-size: 19px; font-weight: 600;', 'font-size: 19px; font-weight: 500;')]);
    const r = await compose(dir);
    assert.equal(r.code, 0, r.err);
    const { statesChecked, statesSkipped, probesSkipped } = read(dir, 'modify/approved-check.json').combination;
    assert.deepEqual([statesChecked, statesSkipped, probesSkipped], [4, [], []]);
    assert.ok(read(dir, 'modify/approved-elements.json').items.length > 0);
    assert.ok(readRun(dir).phases.modify.totalElapsedMs >= HOURS, 'the time before counts in the total');
    assert.equal((await pf(dir, 'modify', 'check')).code, 0);
  });

  test('a check of the approved set that ran out of time is not kept as done; the next run goes on with what is left', SLOW, async () => {
    const dir = space.copy(composed), shots = 'modify/approved-shots/index.json', html = text(dir);
    writeJson(join(dir, 'modify/work.json'), { schemaVersion: 1 });
    change(dir, shots, (x) => { x.places = x.places.filter((p) => p.probe || p.screen !== 'S05'); });
    minutes(dir, 0);
    for (let i = 0; i < 2; i++) {
      const r = await pf(dir, 'modify', 'compose');
      assert.equal(r.code, 1, r.out);
      assert.match(r.err, /시간 상한을 넘음\. 점검하지 못한 자리: S05:kept\./);
    }
    assert.equal(text(dir), html, 'the page alone shows nothing');
    const refused = await pf(dir, 'modify', 'check');
    assert.equal(refused.code, 1);
    assert.match(refused.err, /승인 조합의 점검이 끝나지 않음/);
    assert.equal(readRun(dir).phases.modify.status, 'running');
    minutes(dir, 60);
    const r = await pf(dir, 'modify', 'compose');
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.out.match(/\S+ 재생/g), ['S05:kept 재생']);
    assert.equal((await pf(dir, 'modify', 'check')).code, 0);
  });

  test('an approved set that no state can show is refused', SLOW, async () => {
    const dir = space.copy(composed), steps = [{ do: 'click', selector: '#never' }], file = 'modify/supplements/4-S01-4.json';
    record(dir, 4, 'S01-4', 'conflict', [edit('font-size: 19px; font-weight: 600;', 'font-size: 19px; font-weight: 500;')], { stateSteps: [['S01', 'a'], ['S01', 'detail'], ['S04', 'a'], ['S05', 'kept']].map(([screen, state]) => ({ screen, state, steps, ready: null })) });
    assert.match((await pf(dir, 'modify', 'compose')).err, /판정할 차이/);
    change(dir, 'modify/review.json', (v) => { for (const c of v.candidates) if (!c.verdict) Object.assign(c, { verdict: 'conflict', why: '재생하지 못함', resolution: 'remaining' }); });
    const again = await pf(dir, 'modify', 'compose');
    assert.equal(again.code, 1, again.out);
    assert.match(again.err, /어느 상태에서도 재생하지 못함/);
    change(dir, file, (r) => { r.stateSteps = []; });
    assert.equal((await compose(dir)).code, 0, 'the places can be entered again');
  });

  test('the plan of the captures has the new steps of a state, and a new state for an item approved with a picture after a probe', SLOW, async () => {
    const dir = space.copy(composed), steps = [{ do: 'goto', value: '#/files' }, { do: 'press', value: 'Tab' }];
    quality(dir, [rule(late, '.badge.late { color: #8a1d16; }')], { stateSteps: [{ screen: 'S04', state: 'a', steps, ready: null }] });
    const m = approvedMaterial(dir), made = () => rebuild({ base: m.base, sets: m.sets, records: m.records });
    writePage(m, made());
    assert.deepEqual(read(dir, 'after-plan.json').states.map((s) => [s.screen, s.key, s.origin, s.item]), [['S04', 'a', 'existing', 'S01-1']], 'the picture was taken in the state itself');
    m.entries.find((e) => e.items[0] === 'S01-1').probe = 'S01-1-P1';
    writePage(m, made());
    const plan = read(dir, 'after-plan.json'), added = plan.states.find((s) => s.origin === 'new');
    assert.deepEqual(validate('after-plan', plan), []);
    assert.deepEqual([added.screen, added.key, added.item, added.reason], ['S01', 'S01-1-after', 'S01-1', '순서를 바꾼 뒤']);
    assert.deepEqual(added.aftSteps.map((s) => s.do), ['goto', 'wait', 'click']);
    const r = await pf(dir, 'shoot', 'aft');
    assert.equal(r.code, 0, r.err);
    const shots = read(dir, 'shots/aft/index.json').states;
    assert.ok(shots.find((s) => s.key === 'S01-1-after').tiles.length && shots.every((s) => !s.error));
  });

  test('a difference that step 10 judged keeps its verdict; with other values, items or another element it is asked again', SLOW, async () => {
    const dir = space.copy(), LATER = 'modify/review.json', EARLIER = 'previews/review.json';
    approvalRecords(dir);
    const first = await pf(dir, 'modify', 'compose');
    if (/판정하지 않은 공유 식별자/.test(first.err)) { writeJson(join(dir, 'modify/cross-probes.json'), { schemaVersion: 1, candidates: read(dir, 'modify/candidates.json').candidates.map((c) => ({ ...c, verdict: 'unrelated', why: '시험', probeIds: [] })), probes: [] }); await pf(dir, 'modify', 'compose'); }
    // The same list as step 10 would have left it, with every difference judged.
    const list = read(dir, LATER).candidates.map((c) => ({ ...c, verdict: '', why: '' })), looks = list.filter((c) => / 의 \w+: /.test(c.evidence)), n = looks.length;
    assert.ok(n >= 4, JSON.stringify(list.map((c) => c.evidence)));
    const again = async (work) => {
      writeJson(join(dir, LATER), { schemaVersion: 1, candidates: list });
      writeJson(join(dir, EARLIER), { schemaVersion: 1, candidates: structuredClone(looks).map((c, i) => { const o = { ...c, key: c.key.replace(/^./, '0'), verdict: 'intended', why: `앞의 까닭 ${i}` }; work(o, i); return o; }) });
      const r = await pf(dir, 'modify', 'compose'), now = new Map(read(dir, LATER).candidates.map((c) => [c.key, c]));
      assert.equal(r.code, 1);
      return { ...r, whys: looks.map((c) => now.get(c.key).why), asked: (r.err.match(/^판정할 차이/gm) ?? []).length };
    };
    const spoil = [(c) => { c.evidence = c.evidence.replace(/: .* 에서 /, ': 다른 값 에서 '); }, (c) => { c.evidence = c.evidence.replace(/ 에서 [^.]*/, ' 에서 다른 값'); }, (c) => { c.items = ['S05-9']; }, (c) => { c.evidence = `#other${c.evidence.slice(c.evidence.indexOf(' 의 '))}`; }];
    const other = await again((o, i) => spoil[i % 4](o));
    assert.deepEqual([other.whys, other.asked], [looks.map(() => ''), list.length], other.err);
    assert.doesNotMatch(other.out, /판정을 옮김/);
    const r = await again((o, i) => { if (i === 1) o.verdict = 'conflict'; });
    assert.match(r.out, new RegExp(`10단계의 판정을 옮김: ${n}건`));
    assert.deepEqual([r.whys, r.asked], [looks.map((_, i) => `앞의 까닭 ${i}`), list.length - n], r.err);
    assert.match(r.err, /^충돌이 남음/m, 'a conflict is repaired once in this step');
    assert.doesNotMatch((await pf(dir, 'modify', 'compose')).out, /판정을 옮김/, 'nothing is carried twice');

    // The reason goes into the report, so it may not hold selectors or numbers of probes.
    const judge = (why) => change(dir, LATER, (v) => { for (const c of v.candidates) Object.assign(c, { verdict: 'intended', why }); });
    judge('S01-1-P1 에서 .badge 의 fontSize 가 같음');
    const inside = await pf(dir, 'modify', 'compose');
    assert.equal(inside.code, 1);
    assert.match(inside.err, /까닭에 내부 말이 있음\(S01-1-P1, \.badge, fontSize\)/);
    assert.equal((await pf(dir, 'modify', 'check')).code, 2, 'no page yet');
    judge('S01-1 의 배지가 다른 글자와 같은 크기임');
    assert.equal((await pf(dir, 'modify', 'compose')).code, 0);
  });

  test('a verdict is not carried when an item is approved with another option than in step 10, or when its reason quotes words of a change that are not in the approved page', SLOW, async () => {
    const dir = space.copy(), LATER = 'modify/review.json', OTHER = 'S01-4', known = (c) => / 의 \w+: /.test(c.evidence);
    recommendOther(dir, OTHER);
    await approve(dir, [{ target: OTHER, option: 'A' }]);
    approvalRecords(dir);
    assert.equal((await compose(dir)).code, 0);
    const list = read(dir, LATER).candidates.map((c) => ({ ...c, verdict: '', why: '' })), looks = list.filter(known), same = looks.filter((c) => !c.items.includes(OTHER)), notUsed = '18px; font-weight: 700', replaced = '.brand { font-size: 19px';
    assert.ok(same.length && same.length < looks.length && REFUSED.includes('18px') && !text(dir).includes(notUsed), JSON.stringify(looks.map((c) => c.items)));
    const again = async (why) => {
      writeJson(join(dir, LATER), { schemaVersion: 1, candidates: list });
      writeJson(join(dir, 'previews/review.json'), { schemaVersion: 1, candidates: looks.map((c) => ({ ...c, verdict: 'intended', why })) });
      rmSync(join(dir, 'modify/work.json'));
      const r = await pf(dir, 'modify', 'compose');
      writeJson(join(dir, 'modify/work.json'), {});
      return { ...r, carried: read(dir, LATER).candidates.filter((c) => c.why).map((c) => c.key).sort() };
    };
    const used = await again('"이름으로 찾음" 이 보여도 그대로임');
    assert.deepEqual([used.code, used.carried], [1, same.map((c) => c.key).sort()], used.err);
    assert.match(used.out, new RegExp(`10단계의 판정을 옮김: ${same.length}건`));
    assert.match(used.err, /판정할 차이: .*S01-4/);
    // The second one is of S01-3, whose approved set is used, but a record of the user's instruction replaced these words.
    const sets = ['S01-3', 'S01-4'].map((id) => read(dir, `previews/changes/g/${id}-A.json`).edits[0].text.includes(replaced));
    assert.deepEqual([...sets, REFUSED.includes(replaced), text(dir).includes(replaced)], [true, false, false, false]);
    for (const words of [notUsed, replaced]) {
      const other = await again(`"${words}" 이 보임`);
      assert.deepEqual([other.code, other.carried], [1, []], other.err);
    }
  });

  test('a cross probe that waits for a part of an option that was not chosen names the wrong field; after its correction the run goes on from this step', SLOW, async () => {
    const dir = space.copy(), PROBES = 'previews/cross-probes.json', fine = read(dir, PROBES).probes[0];
    recommendOther(dir, 'S01-1');
    await approve(dir, [{ target: 'S01-1', option: 'A' }]);
    approvalRecords(dir);
    const put = (more) => change(dir, PROBES, (v) => { v.probes = [{ ...fine, ...more }]; }), attempt = async (more) => { put(more); const r = await pf(dir, 'modify', 'compose'); assert.equal(r.code, 1, r.err); return r.err; };
    writeJson(join(dir, 'modify/cross-probes.json'), { schemaVersion: 1, candidates: [], probes: [] });
    const first = await pf(dir, 'modify', 'compose');
    if (/판정하지 않은 공유 식별자/.test(first.err)) change(dir, 'modify/cross-probes.json', (v) => { v.candidates = read(dir, 'modify/candidates.json').candidates.map((c) => ({ ...c, verdict: 'unrelated', why: '시험', probeIds: [] })); });
    // Step 10 ended with the probe as it was then.
    updateRun(dir, (r) => {
      for (const name of PHASES.slice(0, PHASES.indexOf('modify'))) r.phases[name].status = 'skipped';
      Object.assign(r.phases.proposal, { status: 'done', inputs: {}, outputs: { [PROBES]: hashPath(join(dir, PROBES)) } });
    });
    const waits = await attempt({ ready: { selector: '#never' } });
    assert.match(waits, /교차 조작 X01 .*S01-1 의 승인한 안 A 는 10단계에서 점검한 안과 다름.*고칠 칸: ready\. .*고칠 곳: previews\/cross-probes\.json/);
    assert.doesNotMatch(waits, /expect/);
    assert.match(await attempt({ steps: [{ do: 'click', selector: '#never' }] }), /고칠 칸: steps\. /);
    assert.match(await attempt({ expect: [{ selector: '#never', check: 'exists' }] }), /고칠 칸: expect\. /);
    put({ why: '고른 안에 맞게 고침' });
    assert.equal(nextPhase(dir).name, 'modify', 'the corrected probe does not send the run back to step 10');
    for (const r of [await compose(dir), await pf(dir, 'modify', 'check')]) assert.equal(r.code, 0, r.err);
    assert.equal(nextPhase(dir).name, 'after');
    put({ why: '점검한 뒤에 또 고침' });
    assert.notEqual(nextPhase(dir).name, 'after', 'a correction that was not checked is seen');
  });

  test('a missing approval record, a missing page and unknown arguments stop with a message', SLOW, async () => {
    const dir = space.copy();
    assert.equal((await pf(dir, 'modify', 'check')).code, 2);
    const r = await pf(dir, 'modify', 'compose');
    assert.notEqual(r.code, 0);
    assert.match(r.err, /S01-3|S01-4/);
    for (const argv of [['compose', 'more'], ['check', 'more'], ['compose', '--more']]) assert.equal((await pf(dir, 'modify', ...argv)).code, 2, argv.join(' '));
  });

  test('C3: records written before, applied in one go or after an interruption, give the same page', SLOW, async () => {
    const later = (dir) => { quality(dir, [rule(late, '.badge.late { color: #8a1d16; }')]); record(dir, 5, 'S04-1', 'state-work', [edit(TIP, TIP.replace('이름으로 찾음</p>', '이름으로 찾음</p><!-- 안내 -->'), 'template')]); };
    const whole = space.copy(), resumed = space.copy(composed);
    approvalRecords(whole);
    later(whole);
    assert.equal((await compose(whole)).code, 0);
    // The other run stopped while the records so far were being written into the page.
    writeFileSync(join(resumed, PAGE), text(resumed).slice(0, 5000));
    assert.equal(readRun(resumed).phases.modify.status, 'running');
    assert.equal((await pf(resumed, 'modify', 'check')).code, 1);
    later(resumed);
    assert.equal((await compose(resumed)).code, 0);
    for (const dir of [whole, resumed]) assert.equal((await pf(dir, 'modify', 'check')).code, 0);
    assert.ok(text(whole).includes('#8a1d16') && text(whole).includes('<!-- 안내 -->'));
    assert.equal(text(resumed), text(whole));
  });
});
