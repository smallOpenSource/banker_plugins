// compare.mjs: what the user saw, the approved set and the final page, compared in every state and probe, also outside
// the elements of the items. pf.mjs compare captures the final page first (it is kept when it did not change), then
// goes on to the next of these steps and stops with exit code 1 when somebody has work to do:
//   1. every difference gets a cause: a quality record whose removal makes it disappear, or an area that changes by itself
//   2. modify/compare-review.json: a reviewer accepts or refuses each declared difference and says why
//   3. what is still a mismatch may be repaired once: change the records, modify compose, modify check, compare
//   4. what is then a mismatch loses the quality records that cause it, unless the page without them fails the regression test
//   5. modify/recheck-input.json: a reviewer says whether the first problem of each item is solved, in agents/recheck-<page>.json,
//      from which recheck.json is made
// The result is preview-compare.json and the final state of each item in status.json.
//   coverageProblems(runDir)   compares the stored measurements and pictures again: is every difference recorded as it is?
//   reportLines(runDir)        what the last report to the user has to name
//   otherVerdicts(doc, checked)  what the check of the approved set called intended and no recorded difference tells
// modify/compare-work.json is no contract: causes found so far, and what repair and removal were used.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rechecksOf } from './agent-files.mjs';
import { handOver, recheckBrief } from './briefs.mjs';
import { withBrowser } from './browser-adapter.mjs';
import { captureState, commands as captureCommands, elementsDoc } from './capture.mjs';
import { composeSets, documentText, mergeStateSteps, removeRecords } from './change-set.mjs';
import { wordedOption } from './checkpoint.mjs';
import { approvedMaterial, approvedPage, isApproval, modifyProblems, probesOf, writePage } from './modify.mjs';
import { afterRemoval, belongs, compareElements, declares, entryVerdict, goneRows, interactions, judge, pairNodes, placeOf, readPages, refusal, removable, residualPixels, rowsByQuestion, rowsIn, sideEffects, tellRows } from './preview-compare.mjs';
import { NO_REASON, PfError, beginPhase, filledIn, finishPhase, hashInputs, hashJson, hashPath, readJson, readRun, recordMetrics, resolveRun, sha256, writeJson } from './run-state.mjs';
import { checkRun, layoutProps, validate } from './schema.mjs';
import { serve } from './static-server.mjs';
import { agreedTexts, insideWords } from './wording.mjs';
import { removeFile } from '../remove-tree.mjs';

const RESULT = 'preview-compare.json', REVIEW = 'modify/compare-review.json', WORK = 'modify/compare-work.json', RECHECK = 'modify/recheck-input.json', SHOWN_EXPECTED = 8, WEAK_SHARE = 0.5;
const COMBINATION_REVIEWER = '승인 조합 검토자';

// ---------- the three pages ----------

function material(runDir) {
  const m = approvedMaterial(runDir), read = (f) => readJson(join(runDir, f)), page = approvedPage(m), modifySha256 = hashPath(join(runDir, 'out/modify.html'));
  const absent = ['modify/approved-elements.json', 'modify/approved-check.json', 'modify/approved-shots/index.json', 'shots/aft/elements.json', 'shots/aft/index.json'].filter((f) => !existsSync(join(runDir, f)));
  if (absent.length) throw new PfError(`비교에 필요한 파일이 없음: ${absent.join(', ')}`, 2);
  Object.assign(m, { page, modifySha256, approved: read('modify/approved-elements.json'), final: read('shots/aft/elements.json'), before: read('modify/approved-shots/index.json'), after: read('shots/aft/index.json'), checked: read('modify/approved-check.json'), current: read('elements.json') });
  if (m.approved.source.sha256 !== page.sha256) throw new PfError('승인 조합의 측정값이 지금의 승인 내용 기록과 다름. modify compose 를 다시 실행');
  if (m.final.source.sha256 !== modifySha256) throw new PfError('개선 화면의 캡처가 지금의 out/modify.html 과 다름. shoot aft 를 다시 실행');
  m.quality = m.records.filter((r) => r.active && !isApproval(r));
  return m;
}
const rectsAt = (m, d) => [...m.approved.unstable, ...m.final.unstable].filter((u) => u.screen === d.screen && u.state === d.state).map((u) => u.rect);
const pictureOf = (m, s) => ({ clipCss: s.clipCss, dpr: s.dpr, tiles: s.tiles.map((t) => ({ yCss: t.yCss, hCss: t.hCss, png: readFileSync(join(m.runDir, (t.png ?? t).file)) })) });
const finalPicture = (m) => (p) => { const s = m.after.states.find((x) => x.screen === p.screen && x.key === p.state); return s && !s.error ? pictureOf(m, s) : null; };

/** The approved set against a page: `doc` has its measurements, `shotOf(place)` gives its picture or null. */
function measured(m, doc, shotOf) {
  const c = compareElements(m.approved, doc, { pair: 'approved-final', prefer: (d) => m.quality.some((r) => declares(r, d)) }), pixels = [], pixelChecks = [], written = new Set(m.quality.flatMap((r) => r.edits.flatMap(layoutProps)));
  // A margin or an inset follows a size only when it is an automatic one. A record that writes one has to declare it.
  // The alignment of text never follows a size; an element that has it from its parent stays with the parent.
  for (const d of c.differences) if (written.has(d.property) && d.property !== 'textAlign') d.root = d;
  for (const p of m.before.places.filter((x) => !x.probe && !x.error && x.tiles.length)) {
    const units = c.units.get(placeOf(p)), after = units && shotOf(p);
    if (!after) continue;
    const at = { screen: p.screen, state: p.state }, r = residualPixels({ before: pictureOf(m, p), after, units, recorded: c.differences.filter((d) => placeOf(d) === placeOf(p)), unstable: rectsAt(m, p) });
    for (const x of r.unexplained) {
      const d = { ...at, probe: null, selector: x.selector, property: 'pixels', before: null, after: `${x.pixels}픽셀`, unit: units.find((u) => (u.a ?? u.b).e.selector === x.selector) };
      pixels.push(Object.assign(d, { root: d }));
    }
    pixelChecks.push({ ...at, changedShare: r.changedShare, excludedShare: r.excludedShare, unexplained: r.unexplained.reduce((n, x) => n + x.pixels, 0) });
  }
  return { ...c, differences: [...c.differences, ...pixels], pixelChecks };
}

// ---------- where a difference comes from ----------

/** The same element in two comparisons. A new element has no place in the approved page, so its own words name it. */
const elementOf = ({ unit: { a, b }, selector, property }) => (a || property === 'pixels' ? selector : `${b.e.dom.tag}.${b.e.dom.classes.join('.')} ${b.e.item ?? ''} ${b.e.text}`);

/** How to enter a state or a probe with the steps that the sets and records bring. */
function entryTo(m, { screen, state, probe }, records) {
  const s = m.screens.find((x) => x.id === screen), planned = s.states.find((x) => x.key === state), own = mergeStateSteps(m.sets, records).find((x) => x.screen === screen && x.state === state);
  const start = { steps: own?.steps ?? planned.steps, ready: (own ?? planned).ready ?? null }, common = { viewport: m.run.viewports.find((v) => v.id === s.viewport), clock: m.run.clock, seed: m.run.randomSeed };
  if (!probe) return { ...common, ...start, clip: planned.clip };
  const p = probesOf(m).find((x) => x.id === probe), changed = records.filter((r) => r.active).flatMap((r) => r.probeChanges).findLast((c) => c.id === probe);
  return { ...common, steps: [...start.steps, { do: 'wait', selector: start.ready?.selector ?? '' }, ...p.steps], ready: p.ready ?? null, expect: changed?.expect ?? p.expect };
}

/** Pages without some of the quality records, in a browser. Each is served from memory and never written. */
async function withVariants(m, work) {
  const base = composeSets(documentText(m.base), m.sets), made = new Map(), servers = [];
  const variant = (seqs) => { const key = seqs.join(); if (!made.has(key)) made.set(key, removeRecords(base, m.records, seqs)); return made.get(key); };
  try {
    return await withBrowser((browser) => work({
      variant,
      /** One place of a variant, or { failed } when it cannot be entered. */
      async look(seqs, place, formats = []) {
        if (m.left() <= 0) throw new PfError('비교가 시간 상한을 넘음. 다시 실행하면 찾은 원인을 두고 새 시간으로 이어감');
        const v = variant(seqs);
        if (!v.url) { const server = await serve({ html: v.text }); servers.push(server); v.url = server.url; }
        try { return await captureState(browser, { url: v.url, ...entryTo(m, place, v.records), formats }); } catch (e) { if (!(e instanceof PfError)) throw e; return { failed: e.message }; }
      },
    }));
  } finally { for (const s of servers) await s.close(); }
}

/**
 * The quality record that makes something happen. `gone(seqs)` says whether it stays away without these records. Returns
 * { seq } for the one record that is enough: the one that declares it, or the one with the fewest others depending on
 * it; { suspects } when only several together are; {} when it stays without any of them.
 */
async function narrow(m, variant, declared, gone) {
  const all = m.quality.map((r) => r.seq), cost = (seq) => variant([seq]).removed.length;
  if (!await gone(all)) return {};
  if (declared && cost(declared) === 1 && await gone([declared])) return { seq: declared };
  const enough = [];
  for (const seq of all) if (await gone([seq])) enough.push(seq);
  if (enough.length) return { seq: enough.sort((a, b) => cost(a) - cost(b) || b - a)[0] };
  let suspects = all;
  for (const seq of all) if (suspects.length > 1 && await gone(suspects.filter((s) => s !== seq))) suspects = suspects.filter((s) => s !== seq);
  return { suspects };
}

/** Finds the cause of each root difference and of each probe that fails only in the final page. Known ones are kept in the work file. */
async function findCauses(m, roots, failedProbes) {
  const known = m.work.causes ??= {}, keyOf = (what) => hashJson([m.page.sha256, m.modifySha256, what]), declarer = (d) => m.quality.find((r) => declares(r, d))?.seq ?? null;
  const jobs = [...roots.map((d) => ({ d, key: keyOf([placeOf(d), elementOf(d), d.property, d.before, d.after, declarer(d)]) })), ...failedProbes.map((p) => ({ p, key: keyOf(['probe', p.id]) }))], open = jobs.filter((j) => !known[j.key]);
  if (!m.quality.length) for (const j of open) known[j.key] = {};
  else if (open.length) {
    await withVariants(m, async ({ variant, look }) => {
      const seen = new Map();
      const without = async (seqs, d) => {
        const picture = d.property === 'pixels', key = `${seqs} ${placeOf(d)} ${picture}`;
        if (!seen.has(key)) {
          const r = await look(seqs, d, picture ? ['png'] : []);
          seen.set(key, r.failed ? null : measured(m, elementsDoc('final', m.modifySha256, [{ screen: d.screen, state: d.state, probe: d.probe, items: r.items, styles: r.styles }]), () => (picture ? r : null)).differences);
        }
        return seen.get(key);
      };
      for (const { d, p, key } of open) {
        if (d) known[key] = await narrow(m, variant, declarer(d), async (seqs) => { const left = await without(seqs, d); return Boolean(left) && !left.some((x) => x.property === d.property && elementOf(x) === elementOf(d)); });
        else known[key] = await narrow(m, variant, null, async (seqs) => { const r = await look(seqs, { ...p.from, probe: p.id }); return !r.failed && r.expect.every((e) => e.passed); });
        m.save();
      }
    });
  }
  return new Map(jobs.map((j) => [j.d ?? j.p, known[j.key]]));
}

// ---------- the preview and the approved set ----------

const evidenceOf = (d) => `${d.selector} 의 ${d.property}: ${d.before} 에서 ${d.after}`;
/** The measurement of the page that the user saw for an item, or null when there was none for what is built now. */
function shownPage(m, item) {
  const a = m.approval.approvedItems.find((x) => x.item === item.id), e = m.entries.find((x) => x.id === a.previewId), alone = `previews/elements/single-${item.id}.json`;
  if (a.requiredReasons.some((r) => ['user-instruction', 'no-preview-option'].includes(r))) return null;
  const file = e?.elements?.file ?? (e || item.display.final === 'wording' ? alone : null);
  return file && existsSync(join(m.runDir, file)) ? readJson(join(m.runDir, file)) : null;
}
/** Does a record write a CSS value of this property that was not in the text it replaces? */
const writes = (record, property) => { const parts = (s) => s.split(/[;{}\n]/).map((v) => v.trim()), name = property.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`); return record.edits.some((e) => { const old = parts(e.find ?? ''); return e.layer === 'css' && parts(e.text).some((v) => v.startsWith(name) && !old.includes(v)); }); };
/** Whether a conflict of the approved set is about a difference, in this place or in another one. */
const isAbout = (c, d) => c.evidence === evidenceOf(d) || c.evidence.startsWith(`${evidenceOf(d)}. 같은 차이가`);
const verdictOf = (c) => c && { accepted: c.verdict === 'intended', evidence: c.why, reviewer: COMBINATION_REVIEWER };
/** What the approved set changed outside the elements of its items, with the verdict that step 11 gave. No preview of an item points at it. */
function outsideApproved(m) {
  const records = m.records.filter((r) => isApproval(r) && r.reason !== 'document'), facts = new Map();
  for (const x of sideEffects({ items: m.items, current: m.current, combined: m.approved })) {
    const d = { ...x }, c = m.checked.conflicts.find((v) => v.kind === 'side-effect' && isAbout(v, d)), record = records.findLast((r) => c?.items.includes(r.item) && writes(r, d.property)) ?? null;
    d.root = d;
    facts.set(d, { cause: record ? { code: 'approval-record', item: record.item, seq: record.seq } : { code: 'other-item', item: c?.items[0] ?? null, seq: null }, record, judged: verdictOf(c) });
  }
  return { differences: [...facts.keys()], facts };
}
/** Differences of the elements of one item, how far it moved, and the verdict that step 11 gave to each. */
function firstPair(m, item) {
  const shown = shownPage(m, item);
  if (!shown) return { compared: false, moved: null, differences: [], facts: new Map() };
  const differences = interactions({ item, single: shown, combined: m.approved, current: m.current }).map((x) => { const d = { ...x }; return Object.assign(d, { root: d }); }), facts = new Map();
  const at = placeOf(shown.items[0]), [from, to] = [shown, m.approved].map((doc) => readPages(doc).get(at));
  let moved = null;
  if (to) {
    const pairs = pairNodes(from, to), first = from.find((n) => n.e.visible && (n.e.item === item.id || item.selectors.includes(n.e.selector)) && pairs.get(n)?.e.visible);
    if (first) moved = Object.fromEntries(['x', 'y'].map((k) => [k, Math.round((pairs.get(first).e.rect[k] - first.e.rect[k]) * 100) / 100]));
    const meant = m.approval.approvedItems.find((a) => a.item === item.id).option === wordedOption(m.of('decisions-2.json').decisions, item.id); // the words of an option that was not chosen are not expected
    for (const w of meant ? item.wording : []) { // a wording has no picture, so the words that were agreed on are compared, each in its own state
      const here = w.at ?? at, own = here === at, approved = readPages(m.approved).get(here);
      if (!approved) continue; // the approved set was not looked at in this state, which the list of unchecked states says
      const page = own ? from : readPages(shown).get(here) ?? readPages(m.current).get(here), there = own ? pairs : pairNodes(page ?? [], approved);
      const was = page?.find((n) => n.e.selector === w.selector), now = there.get(was)?.e, words = (w.kind === 'text' ? now?.text : now?.attrs[w.kind]) ?? null;
      if (!was || words === w.after || differences.some((d) => d.selector === w.selector && d.property === 'text')) continue;
      const d = { screen: was.e.screen, state: was.e.state, probe: was.e.probe, selector: w.selector, property: 'text', before: w.after, after: words, unit: { a: was, b: there.get(was) ?? null } };
      differences.push(Object.assign(d, { root: d }));
    }
  }
  const records = m.records.filter((r) => isApproval(r) && r.reason !== 'document'), own = records.findLast((r) => r.item === item.id) ?? (records.length === 1 ? records[0] : null);
  for (const d of differences) {
    const writer = records.findLast((r) => writes(r, d.property)), record = writer ?? own;
    const c = m.checked.conflicts.find((x) => x.kind === 'interaction' && x.items.includes(item.id) && isAbout(x, d)), others = c?.items.filter((id) => id !== item.id) ?? [];
    const cause = !writer && others.length || !record ? { code: 'other-item', item: others[0] ?? null, seq: null } : { code: 'approval-record', item: record.item, seq: record.seq };
    facts.set(d, { cause, record: cause.seq ? record : null, judged: verdictOf(c) });
  }
  return { compared: Boolean(to), moved, differences, facts };
}

// ---------- the reviewer ----------

const str = (v) => (typeof v === 'string' ? v : '');
/** What a reader of modify/compare-review.json sees of the parts of `key`, and the answer in a row. */
const ANSWERS = { idOf: ({ item, seq, selector, property, before, after }) => JSON.stringify([item, seq, selector, property, before, after].map((v) => (v === undefined ? [] : v))), said: (r) => (typeof r.accepted === 'boolean' || str(r.evidence).trim() ? JSON.stringify([r.accepted, r.evidence, r.reviewer]) : '') };
/** Puts the questions before the reviewer and reads the answers back: Map of key to { accepted, evidence, reviewer }, what is open, and why answers were taken out. */
export function reviews(m, questions) {
  const file = join(m.runDir, REVIEW), old = existsSync(file) ? rowsIn(readJson(file), REVIEW) : [], byKey = new Map(), answers = new Map(), open = [];
  for (const { place, ...q } of questions) if (byKey.has(q.key)) byKey.get(q.key).places.push(place); else byKey.set(q.key, { ...q, places: [place] });
  const { of, gone, lost } = rowsByQuestion(old, [...byKey.values()], ANSWERS);
  for (const [key, { keyOnly, ...q }] of byKey) { const was = of.get(key); byKey.set(key, { ...q, accepted: was?.accepted ?? null, evidence: str(was?.evidence), reviewer: str(was?.reviewer) }); }
  if (questions.length || old.length) writeJson(file, { schemaVersion: 1, modifySha256: m.modifySha256, candidates: [...byKey.values()] });
  for (const c of byKey.values()) {
    const what = `${c.item ?? '대상 밖'} ${c.places.join(', ')} ${c.property === 'probe' ? `확인 조작 ${c.selector} 의 기대 변경` : evidenceOf(c)}`;
    if (typeof c.accepted !== 'boolean' || !filledIn(c.evidence) || !filledIn(c.reviewer)) open.push(`검토할 차이: ${what}. 기록 ${c.seq ?? '없음'}: ${c.why}${typeof c.accepted === 'boolean' ? `. evidence 나 reviewer 가 비어 있음. ${NO_REASON}` : ''}`);
    else if (c.reviewer === c.author) open.push(`기록의 작성자가 아닌 검토자가 필요함: ${what}`);
    else if (insideWords(c.evidence).length) open.push(`근거에 내부 말이 있음(${insideWords(c.evidence).join(', ')}): ${what}. 보고서에 그대로 나오므로 evidence 를 화면의 말로 고침`);
    else answers.set(c.key, { accepted: c.accepted, evidence: c.evidence, reviewer: c.reviewer });
  }
  return { answers, open, cleared: tellRows(REVIEW, [...goneRows(gone.filter(ANSWERS.said)), ...lost], (r) => `${str(r.item) || '대상 밖'} ${str(r.selector) || '요소 이름 없음'} 의 ${str(r.property) || '속성 이름 없음'}`) };
}

// ---------- everything together ----------

const SURE = { accepted: true, evidence: '-', reviewer: '-' };
const refusedBy = (review) => `검토자가 인정하지 않음. ${review.evidence}`;
/** Why a root difference may not be `expected`, or ''. When only the reviewer stands against it, the reviewer's own reason. */
const reasonAgainst = (d, f) => { const reason = refusal(d, f); return reason && f.review?.accepted === false && !refusal(d, { ...f, review: SURE }) ? refusedBy(f.review) : reason; };
/** The items of an element: named by one in the current page, marked with one, or inside such a mark. */
function owners(m) {
  const current = readPages(m.current), at = new Map();
  const targetsAt = (units, place) => m.items.map((item) => {
    const now = units.filter((u) => u.a), named = current.get(place)?.filter((n) => item.selectors.includes(n.e.selector));
    if (!named) return [item, new Set(now.filter((u) => item.selectors.includes(u.a.e.selector)))];
    const to = named.length ? pairNodes(current.get(place), now.map((u) => u.a)) : new Map(), wanted = new Set(named.map((n) => to.get(n)));
    return [item, new Set(now.filter((u) => wanted.has(u.a)))];
  });
  return (d, units) => {
    if (!d.unit) return [];
    if (!at.has(placeOf(d))) at.set(placeOf(d), targetsAt(units, placeOf(d)));
    return at.get(placeOf(d)).filter(([item, own]) => belongs(d.unit, item, own)).map(([item]) => item.id);
  };
}

/** One line for 01: the reasons, each with the first place it was seen. */
function reportText(m, differences, probes, why) {
  const lines = new Map(), roots = differences.filter((d) => !d.derivedFrom);
  for (const d of roots) {
    const record = m.records.find((r) => r.seq === d.cause.seq), text = d.verdict === 'mismatch' ? why.get(d) : d.cause.code === 'unstable' ? '저절로 바뀌는 자리' : `${record?.why ?? '함께 승인한 다른 항목의 영향'}. ${d.review.evidence}`;
    lines.set(text, [...(lines.get(text) ?? []), `${d.selector} 의 ${d.property}`]);
  }
  const out = [...lines].map(([text, where]) => `${text}: ${where[0]}${where.length > 1 ? ` 외 ${where.length - 1}곳` : ''}`);
  for (const p of probes.filter((x) => !x.passed)) out.push(`확인 조작 ${p.id} 가 기대와 다름`);
  if (!out.length && differences.length) out.push(`다른 자리의 변경 때문에 밀리거나 크기가 바뀜: ${differences[0].derivedFrom.selector} 의 ${differences[0].derivedFrom.property}`);
  return out.join('. ');
}

/**
 * What the reviewer decides: differences for which everything else is in order, and changed expectations of probes.
 * Returns { facts, changes, answers, open, cleared, count }: what is known about each difference, the changed expectations,
 * the answers by key, the questions without an answer as lines, why answers were taken out, and how many were asked.
 */
function askReviewer(m, { units, roots, causes, ownersOf, firsts, beside }) {
  const facts = new Map(), questions = [], keyOf = (d, cause) => hashJson([cause.code, cause.seq, cause.item, elementOf(d), d.property, d.before, d.after]);
  const ask = (d, f, owner) => {
    facts.set(d, f);
    if (f.judged || f.cause.code === 'unstable' || refusal(d, { ...f, review: SURE })) return;
    questions.push({ key: keyOf(d, f.cause), item: owner ?? null, seq: f.cause.seq, author: f.record?.author ?? '', why: f.record?.why ?? '', selector: d.selector, property: d.property, before: d.before, after: d.after, place: placeOf(d), ...(elementOf(d) === d.selector ? {} : { keyOnly: true }) }); // a new element: its text is in the key alone
  };
  for (const [id, { differences, facts: given }] of firsts) for (const d of differences) ask(d, given.get(d), id);
  for (const [d, f] of beside.facts) ask(d, f);
  for (const d of roots) ask(d, factOf(m, d, causes.get(d)), ownersOf(d, units.get(placeOf(d)))[0]);
  const changes = m.quality.flatMap((r) => r.probeChanges.map((p) => ({ ...p, record: r, key: hashJson(['probe', r.seq, p.id, p.expect]) })));
  for (const p of changes) questions.push({ key: p.key, item: p.record.item, seq: p.record.seq, author: p.record.author, why: p.why, selector: p.id, property: 'probe', before: null, after: JSON.stringify(p.expect), place: `확인 조작 ${p.id}` });
  const { answers, open, cleared } = reviews(m, questions);
  for (const [d, f] of facts) f.review = f.judged ?? answers.get(keyOf(d, f.cause)) ?? null;
  return { facts, changes, answers, open, cleared, count: questions.length };
}
const rectOf = (unit) => (unit?.b ?? unit?.a)?.e.rect ?? null;
/** What is known about a difference between the approved set and the final page. `found` is its cause. */
function factOf(m, d, found) {
  const record = m.records.find((r) => r.seq === found.seq) ?? null, { item = null, seq = null } = record ?? {}, rect = rectOf(d.unit), unstable = rectsAt(m, d), { suspects = [] } = found;
  const isShaky = !record && !found.suspects && refusal(d, { cause: { code: 'unstable' }, rect, unstable }) === '';
  return { cause: { code: record ? 'quality-record' : isShaky ? 'unstable' : 'unknown', item, seq }, record, confirmed: Boolean(record), rect, unstable, suspects };
}
/** The changed expectation of a probe that no reviewer accepted: { seq, reason }, or null. */
function refusedChange(p, { changes, answers }) {
  const change = changes.find((x) => x.id === p.id), answer = answers.get(change?.key);
  return !change || answer?.accepted ? null : { seq: change.record.seq, reason: answer ? refusedBy(answer) : '' };
}
/** The probe `p` as a mismatch, or null when it passed. Writes who may have done it to `suspectsOf` and the refusal of a reviewer to `why`. */
function wrongProbe(p, asked, causes, { suspectsOf, why }) {
  const refused = refusedChange(p, asked), { seq, suspects } = refused ?? causes.get(p) ?? {}, d = { verdict: 'mismatch', cause: { code: 'unknown', seq: null }, items: p.items };
  if (p.passed && !refused) return null;
  suspectsOf.set(d, seq ? [seq] : suspects ?? []);
  if (refused?.reason) why.set(d, refused.reason);
  return d;
}
/** The places that were not compared. The state that shows an item after a probe is the same place as that probe, which is compared. */
function notCompared(m, c) {
  const planned = readJson(join(m.runDir, 'after-plan.json')).states;
  const again = (s) => { const n = !s.probe && planned.find((x) => x.origin === 'new' && x.screen === s.screen && x.key === s.state), e = n && m.entries.find((v) => v.id === m.approval.approvedItems.find((a) => a.item === n.item)?.previewId); return Boolean(e?.probe) && c.units.has(placeOf(e)); };
  return c.skipped.filter((s) => !again(s));
}
/** What the mismatches ask for: { seqs, reasons, items }, the records to take out, why, and the items to be repaired: those that look different, and those whose records did it to something else. */
function repairsFor(m, entries, wrong, { suspectsOf, why }) {
  const { seqs } = removable(wrong, m.records, (d) => suspectsOf.get(d));
  const reasons = new Map(seqs.map((seq) => [seq, [...new Set(wrong.filter((d) => d.cause.seq === seq || suspectsOf.get(d).includes(seq)).map((d) => why.get(d) ?? '확인 조작의 기대 결과가 달라짐'))].join(', ')]));
  const isWrong = (e) => e.differences.some((d) => d.pair === 'approved-final' && d.verdict === 'mismatch') || e.probes.some((p) => !p.passed);
  return { seqs, reasons, items: [...new Set([...entries.filter(isWrong).map((e) => e.item), ...m.records.filter((r) => seqs.includes(r.seq)).map((r) => r.item)])] };
}

async function analyse(m) {
  const c = measured(m, m.final, finalPicture(m)), roots = c.differences.filter((d) => d.root === d), ownersOf = owners(m), firsts = new Map(m.items.map((x) => [x.id, firstPair(m, x)])), beside = outsideApproved(m);
  const beforeAt = (p) => m.before.places.find((x) => x.probe === p.id), all = probesOf(m), results = m.after.probes.map((r) => ({ ...r, ...all.find((p) => p.id === r.id) }));
  const failed = results.filter((p) => !p.passed && beforeAt(p) && !beforeAt(p).error && !beforeAt(p).failed.length), causes = await findCauses(m, roots, failed);
  const asked = askReviewer(m, { units: c.units, roots, causes, ownersOf, firsts, beside }), { facts } = asked, told = { suspectsOf: new Map(), why: new Map() };

  const judgedBy = (list, pair) => {
    const out = judge(list, { pair, about: (d) => facts.get(d) });
    out.forEach((d, i) => { const f = facts.get(list[i].root); told.suspectsOf.set(d, f.suspects ?? []); told.why.set(d, reasonAgainst(list[i].root, f)); });
    return out;
  };
  const finals = judgedBy(c.differences, 'approved-final'), of = new Map(m.items.map((x) => [x.id, []])), outside = [];
  finals.forEach((d, i) => {
    const own = ownersOf(c.differences[i], c.units.get(placeOf(d))), to = own.includes(d.cause.item) ? d.cause.item : own[0];
    (of.get(to) ?? outside).push(d);
  });
  const judged = results.map((p) => ({ p, wrong: wrongProbe(p, asked, causes, told) })), probes = judged.map(({ p, wrong }) => ({ id: p.id, items: p.items, passed: !wrong }));
  const entries = m.items.map((x) => {
    const first = firsts.get(x.id), differences = [...judgedBy(first.differences, 'preview-approved'), ...of.get(x.id)], own = probes.filter((p) => p.items.includes(x.id)).map(({ id, passed }) => ({ id, passed }));
    const a = m.approval.approvedItems.find((v) => v.item === x.id), verdict = entryVerdict({ previewId: first.compared, differences, probes: own });
    return { item: x.id, previewId: first.compared ? a.previewId : null, verdict, differences, moved: first.moved, probes: own, repair: { attempted: false, result: null }, reportText: ['expected', 'mismatch'].includes(verdict) ? reportText(m, differences, own, told.why) : '' };
  });
  const removedRecords = m.records.filter((r) => !r.active).map((r) => ({ seq: r.seq, item: r.item, reason: r.reason, why: m.work.removal?.why[r.seq] ?? '구현하면서 뺀 보완' }));
  const doc = { schemaVersion: 1, modifySha256: m.modifySha256, approvedSetSha256: m.page.setSha256, entries, sideEffects: [...judgedBy(beside.differences, 'preview-approved'), ...outside], derivedShifts: c.derivedShifts, pixelChecks: c.pixelChecks,
    removedRecords, skipped: notCompared(m, c) };
  const wrong = [...finals, ...judged.flatMap((x) => x.wrong ?? [])].filter((d) => d.verdict === 'mismatch');
  return { doc, open: asked.open, cleared: asked.cleared, ...repairsFor(m, entries, wrong, told), questions: asked.count };
}

/** What became of the one repair and of the removal, on the entries of the items. */
function withRepairs(m, doc) {
  const { repair, removal } = m.work;
  for (const e of doc.entries) {
    const tried = Boolean(repair?.tried && repair.items.includes(e.item)), kept = e.differences.some((d) => d.pair === 'preview-approved' && d.verdict === 'mismatch');
    e.repair = { attempted: tried, result: removal?.items.includes(e.item) ? removal.result : e.verdict !== 'mismatch' && tried ? 'fixed' : kept ? 'kept' : null };
  }
  return doc;
}

// ---------- taking records out ----------

/** Whether a probe failed for this reason already. `text` says why it failed in another page, or is null when it passed. How
 *  many elements were found does not matter, and a probe that could not be entered met no expectation at all. */
const failedToo = (text, reason) => text !== null && (!/^(기대와 다름|잘못된 선택자)/.test(text) || text.includes(reason.replace(/\d+\)$/, '')));
/** What no longer works on the page without the records: states, console errors, probes and marks. A probe that fails in
 *  the approved set and in the final page for the same reason is not the work of the removal. */
async function regressions(m, seqs) {
  return withVariants(m, async ({ look }) => {
    const out = [], approved = readPages(m.approved), marks = (nodes) => new Set(nodes.filter((e) => e.visible && e.item).map((e) => e.item));
    const places = [...m.after.states.filter((s) => !s.error && m.screens.find((x) => x.id === s.screen).states.some((x) => x.key === s.key)).map((s) => ({ screen: s.screen, state: s.key, probe: null, errors: s.errors, why: null })),
      ...m.after.probes.map((p) => ({ ...probesOf(m).find((x) => x.id === p.id).from, probe: p.id, errors: p.errors, why: p.passed ? null : p.reason }))];
    for (const p of places) {
      const r = await look(seqs, p), at = placeOf(p), was = m.before.places.find((x) => placeOf(x) === at), before = was?.error ?? (was?.failed.join(', ') || null), known = (reason) => failedToo(before, reason) && failedToo(p.why, reason);
      if (r.failed) { if (!known(r.failed)) out.push(`${at} 에 들어가지 못함. ${r.failed}`); continue; }
      const old = [...p.errors, ...(was?.errors ?? [])], fresh = r.errors.filter((e) => !old.includes(e)), here = marks(r.items);
      if (fresh.length) out.push(`${at} 에 새 콘솔 오류 ${fresh.length}건. ${fresh[0]}`);
      out.push(...(r.expect ?? []).filter((e) => !e.passed && !known(e.reason)).map((e) => `${at} ${e.reason}`));
      const lost = [...marks((approved.get(at) ?? []).map((n) => n.e))].filter((id) => !here.has(id));
      if (lost.length) out.push(`${at} 에서 승인 항목의 표시가 사라짐: ${lost.join(', ')}`);
    }
    return out;
  });
}

async function takeOut(m, { seqs, reasons, items }, stdout) {
  const found = await regressions(m, seqs), { use, result } = afterRemoval(found), out = removeRecords(composeSets(documentText(m.base), m.sets), m.records, seqs).removed;
  m.work.removal = { result, items, regressions: found, why: Object.fromEntries(out.map((seq) => [seq, reasons.get(seq) ?? '함께 뺀 기록이 만든 자리를 고치던 보완'])), written: false };
  m.save();
  if (use === 'with-records') { stdout.write(`보완 기록 ${out.join(', ')} 를 빼면 동작이 어긋나 그대로 둠. ${found[0]}\n`); return; }
  writeRemoval(m, stdout);
}
/** Writes the page without the records that were decided on. A run that stopped while writing left some of them switched off
 *  and others not, so it starts again from all of them. */
function writeRemoval(m, stdout) {
  const { removal } = m.work, seqs = Object.keys(removal.why).map(Number);
  const v = removeRecords(composeSets(documentText(m.base), m.sets), m.records.map((r) => (seqs.includes(r.seq) ? { ...r, active: true } : r)), seqs);
  writePage(m, { ...v, stateSteps: mergeStateSteps(m.sets, v.records) });
  removal.written = true;
  m.save();
  stdout.write(`시안과 다른 차이를 만든 보완 기록을 뺌: ${seqs.join(', ')}. 개선 화면을 다시 캡처\n`);
}

// ---------- the last steps ----------

/** What the user approved for an item, for the reviewer: the text of the approved option when `fix` speaks of another one, and what the user asked for in words. */
export function approvedFix(approval, decisions, x) {
  const a = approval.approvedItems.find((v) => v.item === x.id), own = a.option === wordedOption(decisions, x.id);
  const asked = a.requiredReasons.includes('user-instruction') ? approval.changes.filter((c) => [x.id, x.decisionId].includes(c.target) && c.userText).map((c) => `사용자 지시: ${c.userText}`) : [];
  return [...(own ? x.fix : [decisions.find((d) => d.id === x.decisionId).options.find((o) => o.id === a.option).text]), ...asked];
}
/** Two pictures of each item for the reviewer, in an order that changes from item to item. */
function recheckInput(m) {
  const { decisions } = m.of('decisions-2.json');
  const plan = readJson(join(m.runDir, 'after-plan.json')).states, files = (shot) => shot?.tiles.map((t) => t.file) ?? [];
  return { schemaVersion: 1, modifySha256: m.modifySha256, items: m.items.map((x, i) => {
    const added = plan.find((s) => s.origin === 'new' && s.item === x.id), screen = added?.screen ?? x.screen, key = added?.key ?? x.state, state = readJson(join(m.runDir, 'spec', `${screen}.json`)).states.find((s) => s.key === key);
    const pictures = [files(state.cur), files(state.aft)], order = i % 2 ? 'after-first' : 'before-first';
    return { item: x.id, screen, state: key, problem: x.problem, fix: approvedFix(m.approval, decisions, x), order, pictures: i % 2 ? pictures.reverse() : pictures };
  }) };
}
/**
 * What is missing in recheck.json, or []. It is made here from the file of the agent: a session that built the page wrote
 * it by itself. Words that were agreed on later stay. A recheck of an older page is thrown away.
 */
function recheckProblems(m) {
  const [input, file] = [RECHECK, 'recheck.json'].map((f) => join(m.runDir, f));
  if (!existsSync(input) || readJson(input).modifySha256 !== m.modifySha256) { removeFile(file); writeJson(input, recheckInput(m)); }
  if (!m.items.length) { writeJson(file, { schemaVersion: 1, checks: [] }); return []; }
  const { items } = readJson(input), id = m.modifySha256.slice(0, 8), { checks, refused, by } = rechecksOf(m.runDir, id, items), agreed = agreedTexts(m.runDir, 'recheck.json');
  const recheck = { schemaVersion: 1, checks: checks.map((c) => ({ item: c.item, order: c.order, result: c.result, withinApprovedFix: c.withinApprovedFix, evidence: typeof c.evidence === 'string' ? agreed.of(c.evidence) : c.evidence })) }, wrong = validate('recheck', recheck);
  const left = items.filter((x) => !checks.some((c) => c.item === x.item)), out = [...wrong.map((p) => `agents/recheck-${id}.json ${p}`), ...left.map((x) => `해소 확인이 없는 항목: ${x.item}(${x.order})${refused.includes(x.item) ? '. 세션이 쓴 답은 받지 않음' : ''}`)];
  if (out.length) return [...out, ...handOver('개선본을 만들지 않은 검토 에이전트', [recheckBrief(m.runDir, id)]), '하위 에이전트를 띄울 수 없는 실행이면 세션이 그 파일대로 하고, 보고에 그 사실이 나옴. recheck.json 은 프로그램이 만드니 쓰지 않음. 그 뒤 compare 를 다시 실행'];
  writeJson(file, recheck);
  recordMetrics(m.runDir, 'compare', { recheckByAgent: by === 'agent', recheckBySession: by === 'session' });
  return [];
}

/** Approved items become implemented, or unresolved with the reason. One whose record could not be written stays as it is. */
function settleStatus(m, doc) {
  const file = join(m.runDir, 'status.json'), status = readJson(file), { checks } = readJson(join(m.runDir, 'recheck.json')), restored = m.work.removal?.result === 'restored' ? m.work.removal.items : [];
  for (const a of m.approval.approvedItems) {
    if (status.items[a.item]?.status === 'unresolved' && a.requiredReasons.some((why) => !m.records.some((r) => r.item === a.item && r.reason === why))) continue;
    const e = doc.entries.find((x) => x.item === a.item), left = checks.find((c) => c.item === a.item && (c.result === 'unresolved' || !c.withinApprovedFix));
    const reason = e.verdict === 'mismatch' ? `${calledMismatch(e)}. ${e.reportText}` : restored.includes(a.item) ? '이 항목의 보완이 대상 밖의 모습을 바꿈' : left ? left.evidence : '';
    status.items[a.item] = { status: reason ? 'unresolved' : 'implemented', reason };
  }
  writeJson(file, status);
}

/** What a reviewer of the approved set called intended and no recorded difference tells: a new console error, a state entered in another way, or an item without a preview to compare with. */
export function otherVerdicts({ entries, sideEffects: beside }, { conflicts }) {
  const told = (c) => (c.kind === 'side-effect' ? beside : entries.filter((e) => c.items.includes(e.item)).flatMap((e) => e.differences)).some((d) => d.pair === 'preview-approved' && isAbout(c, d));
  return conflicts.filter((c) => c.verdict === 'intended' && c.foundIn.set !== 'alternative' && !told(c));
}

const roots = (list) => list.filter((d) => !d.derivedFrom);
/** Whether a mismatch shows in the pictures alone: no measured value of an element differs and no probe failed. */
const onlyPicture = ({ differences, probes = [] }) => { const wrong = roots(differences).filter((d) => d.verdict === 'mismatch'); return wrong.length > 0 && wrong.every((d) => d.property === 'pixels') && probes.every((p) => p.passed); };
const calledMismatch = (what) => (onlyPicture(what) ? '그림만 다름' : '시안과 다름'), calledOutside = (d) => (onlyPicture({ differences: [d] }) ? '대상 밖에서 그림만 다름' : '대상 밖의 차이');
/** The counts of a comparison. Every mismatch that reportLines names is in one of them. */
export function countsOf({ entries, sideEffects }) {
  const of = (verdict) => entries.filter((e) => e.verdict === verdict), pictureOnly = of('mismatch').filter(onlyPicture).length;
  return { match: of('match').length, expected: of('expected').length, mismatch: of('mismatch').length - pictureOnly, pictureOnly, notComparable: of('not-comparable').length, sideEffects: roots(sideEffects).length };
}
export function countLine(doc) {
  const n = countsOf(doc), pictures = roots(doc.sideEffects).filter((d) => onlyPicture({ differences: [d] })).length;
  return `시안과 같음 ${n.match}건, 의도한 차이 ${n.expected}건, 시안과 다름 ${n.mismatch}건, ${n.pictureOnly ? `그림만 다름 ${n.pictureOnly}건, ` : ''}비교할 시안 없음 ${n.notComparable}건. 항목의 대상 밖에서 달라진 곳 ${n.sideEffects}건${pictures ? `(그림만 다름 ${pictures}건)` : ''}`;
}

/** Lines for the last report: every mismatch and open item, every removed record, and the first 8 groups of expected differences. */
export function reportLines(runDir) {
  const read = (f) => readJson(join(runDir, f)), doc = read(RESULT), { items } = read('status.json'), { entries } = read('previews.json'), plan = read('items.json').items, after = read('shots/aft/index.json').states, added = read('after-plan.json').states.filter((s) => s.origin === 'new'), out = [], groups = new Map();
  const pictures = (id) => { const x = plan.find((v) => v.id === id), e = entries.find((v) => v.id === doc.entries.find((d) => d.item === id).previewId), shown = e?.preview ?? entries.find((v) => v.id === e?.linkedPreviewId)?.preview, own = added.find((s) => s.item === id), at = own ? { screen: own.screen, state: own.key } : shown ? e : x, s = after.find((v) => v.screen === at.screen && v.key === at.state); return `${shown || x.display.final !== 'wording' ? `시안 ${shown?.file ?? '없음'}` : '문구 변경이라 시안 그림 없이 전후 문구로 승인'}, 개선 화면 ${s?.tiles?.[0].file ?? '없음'}`; };
  const group = (name, d) => { const key = d.cause.seq ?? `${d.cause.code} ${d.cause.item ?? ''}`; if (!groups.has(key)) groups.set(key, { names: new Set(), first: d, all: [] }); groups.get(key).names.add(name); groups.get(key).all.push(d); };
  /** The largest shift that these causes made, with its place. */
  const pushed = (list) => { const [most] = doc.derivedShifts.filter((s) => list.some((d) => placeOf(d) === placeOf(s) && d.selector === s.cause.selector && d.property === s.cause.property)).sort((a, b) => b.maxPx - a.maxPx); return most ? `. ${most.cause.selector} 의 ${most.cause.property} 때문에 밀린 요소의 최대 이동 ${most.maxPx}px(${placeOf(most)})` : ''; };
  for (const e of doc.entries) {
    if (e.verdict === 'mismatch') out.push(`${e.item} ${calledMismatch(e)}. ${e.reportText}${pushed(roots(e.differences))}. ${pictures(e.item)}`);
    for (const d of roots(e.differences).filter((x) => x.verdict === 'expected')) group(e.item, d);
  }
  for (const d of roots(doc.sideEffects)) if (d.verdict === 'mismatch') out.push(`${placeOf(d)} ${calledOutside(d)}. ${evidenceOf(d)}${pushed([d])}`); else group(placeOf(d), d);
  for (const [id, s] of Object.entries(items)) if (s.status === 'unresolved') out.push(`${id} 미해소. ${s.reason}`);
  for (const r of doc.removedRecords) out.push(`뺀 보완 기록 ${r.seq}(${r.item}). ${r.why}`);
  const shown = [...groups.values()];
  for (const { names, first, all } of shown.slice(0, SHOWN_EXPECTED)) out.push(`${[...names].join(', ')} 의도한 차이. ${evidenceOf(first)}. ${first.review.evidence}${pushed(all)}${plan.some((x) => names.has(x.id)) ? `. ${pictures([...names].find((n) => plan.some((x) => x.id === n)))}` : ''}`);
  if (shown.length > SHOWN_EXPECTED) out.push(`의도한 차이 ${shown.length - SHOWN_EXPECTED}건은 01 문서에서 확인`);
  return out;
}

// ---------- the stored comparison, checked again ----------

/** Differences between what is recorded and what the stored measurements and pictures give. No browser is needed. */
export function coverageProblems(runDir) {
  const m = material(runDir), doc = readJson(join(runDir, RESULT)), problems = validate('preview-compare', doc);
  if (problems.length) return problems.map((p) => `${RESULT} ${p}`);
  if (doc.modifySha256 !== m.modifySha256 || doc.approvedSetSha256 !== m.page.setSha256) return [`${RESULT} 이 지금의 개선본이나 승인 조합을 비교한 것이 아님`];
  const out = checkRun(runDir, { groups: ['compare'], only: [RESULT] });
  for (const [side, tiles] of [['승인 조합', m.before.places.flatMap((p) => p.tiles)], ['개선 화면', m.after.states.flatMap((s) => (s.tiles ?? []).map((t) => t.png))]]) for (const t of tiles) if (hashPath(join(runDir, t.file)) !== t.sha256) out.push(`${side} 의 그림이 캡처한 뒤 바뀜: ${t.file}`);
  const c = measured(m, m.final, finalPicture(m)), recorded = [...doc.entries.flatMap((e) => e.differences), ...doc.sideEffects], line = (d) => `${placeOf(d)} ${evidenceOf(d)}`;
  const nameOf = (d, from) => `${line(d)}${from ? ` <- ${from.selector} ${from.property}` : ''}`;
  const pairs = [['approved-final', c.differences.map((d) => nameOf(d, d.root === d ? null : d.root))], ['preview-approved', [...m.items.flatMap((x) => firstPair(m, x).differences), ...outsideApproved(m).differences].map((d) => nameOf(d, null))]];
  for (const [pair, now] of pairs) {
    const stored = recorded.filter((d) => d.pair === pair).map((d) => nameOf(d, d.derivedFrom));
    out.push(...now.filter((n) => !stored.includes(n)).map((n) => `기록하지 않은 차이: ${n}`), ...stored.filter((n) => !now.includes(n)).map((n) => `측정값에 없는 차이를 적음: ${n}`));
  }
  for (const [name, now] of [['derivedShifts', c.derivedShifts], ['pixelChecks', c.pixelChecks]]) if (hashJson(doc[name]) !== hashJson(now)) out.push(`${name} 가 다시 계산한 값과 다름`);
  for (const d of recorded.filter((x) => x.pair === 'approved-final' && x.cause.code === 'unstable' && !x.derivedFrom)) {
    const unit = c.differences.find((x) => line(x) === line(d))?.unit;
    if (refusal(d, { cause: d.cause, rect: rectOf(unit), unstable: rectsAt(m, d) })) out.push(`흔들리는 영역 밖의 차이를 허용함: ${line(d)}`);
  }
  return out;
}

// ---------- the command ----------

const REWRITES = ['out/modify.html', 'diff-catalog.json', 'after-plan.json', 'modify/supplements', 'shots/aft', 'spec', 'status.json'];
async function compare({ runDir, stdout, stderr }) {
  const stop = (lines) => { stderr.write(`${lines.join('\n')}\n`); return 1; }, { phases } = readRun(runDir);
  if (phases.modify.status !== 'done') throw new PfError('modify check 를 먼저 통과해야 함');
  const work = existsSync(join(runDir, WORK)) ? readJson(join(runDir, WORK)) : { schemaVersion: 1 }, save = () => writeJson(join(runDir, WORK), work), records = () => hashPath(join(runDir, 'modify/supplements'));
  if (work.removal?.result === 'records-removed' && !work.removal.written) writeRemoval(Object.assign(approvedMaterial(runDir), { work, save }), stdout);
  const wrong = modifyProblems(runDir);
  if (wrong.length) return stop(wrong.map((p) => `실패: ${p}`));
  if (phases.compare.status !== 'running') beginPhase(runDir, 'compare', hashInputs(runDir, ['modify/approved-elements.json', 'previews.json', 'approval-2.json']), { rewrites: REWRITES });
  // The time spent waiting for a reviewer or a repair does not count, so each run has the whole limit.
  const end = performance.now() + readRun(runDir).previewLimits.finalMinutes * 60000;
  if (work.repair && work.repair.tried === undefined) work.repair.tried = records() !== work.repair.records;
  for (;;) {
    const code = await captureCommands['shoot aft'].run({ positionals: [], options: { run: runDir }, cwd: runDir, stdout, stderr });
    if (code) return code;
    const m = Object.assign(material(runDir), { work, save, left: () => end - performance.now() });
    m.save();
    const a = await analyse(m), doc = withRepairs(m, a.doc), agreed = agreedTexts(runDir, RESULT);
    stdout.write(a.cleared);
    for (const e of doc.entries) e.reportText = agreed.of(e.reportText);
    const problems = validate('preview-compare', doc);
    if (problems.length) throw new PfError(`비교 결과가 계약에 맞지 않음. ${problems.slice(0, 5).join(', ')}`);
    writeJson(join(runDir, RESULT), doc);
    if (a.open.length) return stop([...a.open, `${REVIEW} 에 accepted, evidence, reviewer 를 적고 compare 를 다시 실행`]);
    if (a.seqs.length && !work.repair) {
      work.repair = { items: a.items, seqs: a.seqs, records: records() };
      m.save();
      return stop([...a.seqs.map((seq) => `고칠 보완 기록 ${seq}(${m.records.find((r) => r.seq === seq).item}): ${a.reasons.get(seq)}`), ...reportMismatches(doc), '승인한 제안 안에서 한 번 고칠 수 있음. 기록을 고치면 modify compose, modify check, compare 를 차례로 실행. 고치지 않고 compare 를 다시 실행하면 이 기록을 뺌']);
    }
    if (a.seqs.length && !work.removal) { await takeOut(m, a, stdout); continue; }
    const missing = recheckProblems(m);
    if (missing.length) return stop(missing);
    settleStatus(m, doc);
    const differences = [...doc.entries.flatMap((e) => e.differences), ...doc.sideEffects];
    recordMetrics(runDir, 'compare', { ...countsOf(doc), derived: differences.filter((d) => d.derivedFrom).length,
      toReview: a.questions, undeclared: differences.filter((d) => !d.derivedFrom && d.cause.code === 'quality-record' && !d.declared).length, statesWithResidualPixels: doc.pixelChecks.filter((p) => p.unexplained).length, weakPixelChecks: doc.pixelChecks.filter((p) => p.excludedShare > WEAK_SHARE).length, removedRecords: doc.removedRecords.length, repaired: Boolean(work.repair?.tried) });
    finishPhase(runDir, 'compare', [RESULT, 'recheck.json', 'status.json', 'out/modify.html', 'diff-catalog.json', 'after-plan.json', ...(existsSync(join(runDir, 'modify/supplements')) ? ['modify/supplements'] : [])]);
    stdout.write(`비교 완료: ${countLine(doc)}\n${reportLines(runDir).map((l) => `${l}\n`).join('')}`);
    return 0;
  }
}
export const reportMismatches = (doc) => [...doc.entries.filter((e) => e.verdict === 'mismatch').map((e) => `${e.item} ${calledMismatch(e)}. ${e.reportText}`), ...doc.sideEffects.filter((d) => d.verdict === 'mismatch' && !d.derivedFrom).map((d) => `${placeOf(d)} ${calledOutside(d)}. ${evidenceOf(d)}`)];

export const commands = {
  compare: {
    usage: '[--run <실행 폴더>]', options: { run: { type: 'string' } },
    async run(c) {
      if (c.positionals.length) throw new PfError(`모르는 인자: ${c.positionals.join(' ')}`, 2);
      return compare({ ...c, runDir: resolveRun(c) });
    },
  },
};
