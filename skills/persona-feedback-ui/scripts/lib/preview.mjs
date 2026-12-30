// preview.mjs: pictures and measurements of change sets that were not approved yet. A changed page exists only in memory
// and is served from a random port to a new browser context each time, so nothing of it reaches out/ or another preview.
//   preview check <set>     one change set and its probes, for its author
//   preview build           the own preview of every item, and those of the alternatives that may become a question
//   preview candidates      names that two items share, for the reviewer
//   preview combine --set   one set of items in every state and probe: recommended before checkpoint 2, approved after it
//   preview status          counts, failures, time and limits
// The exported functions without a browser decide the plan: planPreviews, pickProbes, pickStates, pickCombined,
// settleActions, linkPreviews, unagreedText.
//
// Working files that are no contract, all under previews/ (approved: modify/): work.json (results of build and their
// cache keys), candidates.json (shared names without a verdict), review.json (differences for the reviewer, who fills
// verdict, why and resolution; `spots` says which comparisons showed each), combination/ (pictures and measurements of the last set).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decodePng } from '../png.mjs';
import { withBrowser } from './browser-adapter.mjs';
import { boxesOf, captureState, checkExpect, elementsDoc, leaveMouse, measure, replay, tilesOf, unstableAreas } from './capture.mjs';
import { applyRecords, chooseSets, compareItems, composeSets, documentText, findOverlaps, hashSets, mergeStateSteps, rebuild, recordProblems, unjudgedIdentifiers } from './change-set.mjs';
import { previewShortfall, requireApproval, wordedOption } from './checkpoint.mjs';
import { classify, noVisibleChangeProblems } from './classify.mjs';
import { askedOf, changedValues, droppedIn, droppedLine, leftOut, leftOutLine, textsOf } from './changed-values.mjs';
import { PREVIEWS, lookAt, toLook } from './look.mjs';
import { addsUnmarked, checkOverlay, lostIds, markKinds, unsureLine } from './no-overlay.mjs';
import { goneRows, interactions, itemElements, pairNodes, placeOf, readPages, rowsByQuestion, rowsIn, sideEffects, tellRows } from './preview-compare.mjs';
import { NO_REASON, PfError, assertInputUnchanged, beginPhase, failPhase, filledIn, finishPhase, hashInputs, hashJson, hashPath, phaseElapsed, readJson, readRun, recordMetrics, resolveRun, sha256, writeFileAtomic, writeJson } from './run-state.mjs';
import { APPROVAL_REASONS, DOC_ITEM, checkDocs, loadRun, validate } from './schema.mjs';
import { serve } from './static-server.mjs';
import { insideWords } from './wording.mjs';
import { removeTree } from '../remove-tree.mjs';

const NOISE = 8; // a channel difference up to this is not a change
const NO_PICTURE = '시안 없음(대안)';
const UNWRITTEN = { reason: 'unwritten', detail: '변경 묶음을 쓰지 않음' };

// ---------- the plan, without a browser ----------

const targetsOf = (decisions) => new Map(decisions.flatMap((d) => d.targets.map((t) => [t.item, { ...t, decision: d }])));
const keeps = (decision, option) => decision.options.find((o) => o.id === option)?.keep === true;
const setFor = (sets, item, option) => sets.find((s) => s.items.length === 1 && s.items[0].item === item && s.items[0].option === option) ?? null;

/** Items in the order of the plan: low confidence, hard to undo, then the importance of the screen. */
function byNeed({ items, decisions, screens }) {
  const targets = targetsOf(decisions), rank = new Map(screens.map((s) => [s.id, s.priority]));
  return [...items].sort((a, b) => targets.get(a.id).decision.confidence - targets.get(b.id).decision.confidence || b.irreversible - a.irreversible || rank.get(a.screen) - rank.get(b.screen) || compareItems(a.id, b.id));
}

/**
 * What build has to try: `singles` for the recommendation of each item (one that keeps the screen needs none) and
 * `alternatives` for the decisions that may become a question, at most two options each and `limits.alternative` in all.
 * An item that stays as it is shows its type only in its alternatives, so a wording is tried there too.
 */
export function planPreviews({ items, decisions, screens, sets, limits }) {
  const targets = targetsOf(decisions), wanted = byNeed({ items, decisions, screens }), item = (id) => items.find((x) => x.id === id);
  const kept = (id) => targets.get(id).defaultAction === 'none' || keeps(targets.get(id).decision, targets.get(id).decision.pick);
  const singles = wanted.filter((x) => !kept(x.id))
    .map((x) => { const option = targets.get(x.id).decision.pick; return { item: x.id, option, set: setFor(sets, x.id, option) }; });
  const alternatives = decisions.filter((d) => d.askCandidate || d.ask).flatMap((d) => d.options.filter((o) => o.id !== d.pick && !o.keep).slice(0, 2)
    .flatMap((o) => d.targets.filter((t) => kept(t.item) || (item(t.item).display.final ?? item(t.item).display.declared) === 'visual').map((t) => ({ item: t.item, option: o.id, set: setFor(sets, t.item, o.id) }))));
  return { singles, alternatives: alternatives.slice(0, limits.alternative), leftOut: alternatives.slice(limits.alternative) };
}

/** The first `limit` probes. Cross probes come first, then the importance of the screen they start from. */
export function pickProbes(probes, { screens, limit }) {
  const rank = new Map(screens.map((s) => [s.id, s.priority]));
  const sorted = [...new Map(probes.map((p) => [p.id, p])).values()].sort((a, b) => Boolean(b.items) - Boolean(a.items) || rank.get(a.from.screen) - rank.get(b.from.screen) || (a.id < b.id ? -1 : 1));
  return { chosen: sorted.slice(0, limit), skipped: sorted.slice(limit).map((p) => ({ id: p.id, reason: '상한' })) };
}
export function pickStates(screens, limit) {
  const all = [...screens].sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1)).flatMap((s) => s.states.map((x) => ({ screen: s.id, state: x.key })));
  return { chosen: all.slice(0, limit), skipped: all.slice(limit) };
}

/**
 * The states that get a picture of the whole set: those of an item without a picture of its own first, then those with
 * the most changes, then the importance of the screen. A state with two or more changes and no picture is in `omitted`.
 */
export function pickCombined({ items, linked, screens, replayed, limit }) {
  const at = (x) => `${x.screen}:${x.state}`, places = new Map();
  for (const x of items) places.set(at(x), [...(places.get(at(x)) ?? []), x]);
  const rank = new Map(screens.map((s) => [s.id, s.priority])), needs = (list) => list.some((x) => linked.includes(x.id));
  const wanted = [...places.values()].filter((list) => list.length > 1 || needs(list))
    .sort((a, b) => needs(b) - needs(a) || b.length - a.length || rank.get(a[0].screen) - rank.get(b[0].screen) || (at(a[0]) < at(b[0]) ? -1 : 1));
  const place = ([x]) => ({ screen: x.screen, state: x.state }), seen = wanted.filter((l) => replayed.includes(at(l[0])));
  const omitted = (list, reason) => list.filter((l) => l.length > 1).map((l) => ({ ...place(l), reason }));
  return { chosen: seen.slice(0, limit).map(place), omitted: [...omitted(seen.slice(limit), 'limit'), ...omitted(wanted.filter((l) => !seen.includes(l)), 'not-replayed')] };
}

/** Decisions with the default action of every item: what `approve as recommended` does with it. */
export function settleActions({ items, decisions, entries }) {
  const next = structuredClone(decisions), targets = new Map(next.flatMap((d) => d.targets.map((t) => [t.item, { t, d }])));
  const isMissing = (x, d) => x.display.final === 'visual' && entries.some((e) => e.kind !== 'combined' && e.items[0] === x.id && e.option === d.pick && e.status === 'missing');
  for (const x of items) {
    const { t, d } = targets.get(x.id);
    // `none` without an option that keeps the screen was meant so; with one, the recommendation says it.
    const reason = keeps(d, d.pick) || (t.defaultAction === 'none' && !d.options.some((o) => o.keep)) ? null : isMissing(x, d) ? 'no-preview' : d.belowThreshold ? 'below-threshold' : t.holdReason === 'conflict' ? 'conflict' : '';
    Object.assign(t, reason === null ? { defaultAction: 'none', holdReason: '' } : { defaultAction: reason ? 'hold' : 'implement', holdReason: reason });
  }
  for (let again = true; again;) {
    again = false;
    for (const x of items) {
      const { t } = targets.get(x.id);
      if (t.defaultAction === 'implement' && x.dependsOn.some((id) => targets.get(id)?.t.defaultAction !== 'implement')) { Object.assign(t, { defaultAction: 'hold', holdReason: 'dependency' }); again = true; }
    }
  }
  return next;
}

/** Decisions whose options name their previews, or say that there is none. */
export function linkPreviews(decisions, entries) {
  return decisions.map((d) => ({ ...d, options: d.options.map((o) => {
    const own = entries.filter((e) => e.kind !== 'combined' && e.option === o.id && d.targets.some((t) => t.item === e.items[0])), shown = own.filter((e) => ['ready', 'combined-only'].includes(e.status)).map((e) => e.id);
    const why = o.id === d.pick ? own.some((e) => e.status === 'no-visible-change') ? '화면 변화 없음' : own.length ? '시안 없음' : o.noPreviewReason ?? '' : o.keep ? '현재 화면' : NO_PICTURE;
    return { ...o, previewIds: shown, noPreviewReason: shown.length ? '' : o.noPreviewReason || why };
  }) }));
}

const TEXTS = ['placeholder', 'aria-label', 'title', 'alt'];
const textsIn = (doc) => new Set(doc.items.flatMap((e) => [e.text, ...TEXTS.map((n) => e.attrs[n]), ...[e.before, e.after].map((p) => p && p.content.replace(/^"|"$/g, ''))]).filter(Boolean));
/**
 * Words that a change writes on the screen and nobody agreed on. A word of the base page and numbers are free, but not
 * a line of several such words that an edit writes and the base page does not have.
 */
export function unagreedText({ before, after, base, edits, agreed }) {
  const had = textsIn(before), found = new Set(), tidy = (s) => s.replace(/\s+/g, ' '), page = tidy(base), written = edits.map((e) => tidy(e.text)), wrote = (s) => written.some((t) => t.includes(s));
  for (const text of textsIn(after)) {
    if (had.has(text)) continue;
    const parts = [...agreed].filter(Boolean).sort((a, b) => b.length - a.length).reduce((list, a) => list.flatMap((s) => s.split(a)), [text]);
    for (const part of parts.map(tidy)) {
      const words = [...part.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ word: m[0], from: m.index, to: m.index + m[0].length, free: !/\p{L}/u.test(m[0]) || !wrote(m[0]) }));
      for (let i = 0; i < words.length; i++) {
        if (words[i].free) continue;
        let last = i;
        while (last + 1 < words.length && !words[last + 1].free && wrote(part.slice(words[i].from, words[last + 1].to))) last++;
        const line = part.slice(words[i].from, words[last].to), fresh = words.slice(i, last + 1).filter((w) => !page.includes(w.word));
        if (fresh.length) for (const w of fresh) found.add(w.word); else if (!page.includes(line)) found.add(line);
        i = last;
      }
    }
  }
  return [...found];
}

// ---------- pictures ----------

/** Pixels that differ inside one of the areas (CSS pixels from the top left of the picture), or anywhere without areas. */
export function pixelsChanged(a, b, dpr, areas = null) {
  if (a.equals(b)) return 0;
  const [A, B] = [decodePng(a), decodePng(b)], w = Math.max(A.width, B.width), h = Math.max(A.height, B.height), seen = new Uint8Array(w * h);
  let n = 0;
  for (const r of areas ?? [{ x: 0, y: 0, w: w / dpr, h: h / dpr }]) {
    for (let y = Math.max(0, Math.floor(r.y * dpr)); y < Math.min(h, Math.ceil((r.y + r.h) * dpr)); y++) {
      for (let x = Math.max(0, Math.floor(r.x * dpr)); x < Math.min(w, Math.ceil((r.x + r.w) * dpr)); x++) {
        if (seen[y * w + x]) continue;
        seen[y * w + x] = 1;
        const inA = x < A.width && y < A.height, inB = x < B.width && y < B.height, p = (y * A.width + x) * 4, q = (y * B.width + x) * 4;
        if (!(inA && inB) || [0, 1, 2].some((c) => Math.abs(A.data[p + c] - B.data[q + c]) > NOISE)) n++;
      }
    }
  }
  return n;
}

/** Runs in the page. For each visible element: lines of its own text, whether that is cut off, and what sticks out. */
function readLayout() {
  const known = new Map(), out = [], wide = document.documentElement.clientWidth, get = (el, key) => __pf.prop(el, key);
  const hides = (el) => /hidden|clip/.test(getComputedStyle(el).overflow);
  for (const el of document.querySelectorAll('body, body *')) {
    if (!__pf.visible(el)) continue;
    const r = el.getBoundingClientRect(), rects = [];
    for (const n of get(el, 'childNodes')) {
      if (n.nodeType !== Node.TEXT_NODE || !n.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      rects.push(...[...range.getClientRects()].filter((q) => q.width > 0));
    }
    let clipped = false, held = false;
    for (let box = el; box; box = get(box, 'parentElement')) {
      if (box !== document.body && box !== document.documentElement && getComputedStyle(box).overflow !== 'visible') held = true;
      if (!rects.length || !hides(box) || box === document.documentElement || box === document.body) continue;
      const b = box.getBoundingClientRect();
      if (rects.some((q) => q.right > b.right + 1 || q.bottom > b.bottom + 1)) clipped = true;
    }
    const pastPage = r.right > wide + 1 && !held, pastBox = rects.length > 0 && get(el, 'clientWidth') > 0 && getComputedStyle(el).overflow === 'visible' && rects.some((q) => q.right > r.right + 1);
    out.push({ selector: __pf.selectorOf(el, known), lines: new Set(rects.map((q) => Math.round(q.top))).size, clipped, overflow: pastPage || pastBox });
  }
  return out;
}

/**
 * Runs in the page after its pictures. Selectors of the visible elements that lie under others: neither the middle of
 * the element nor a point near its corners has the element, or something in it, on top. An element below the window is
 * scrolled to; what stands fixed in the window lies elsewhere in the picture, so it does not count then.
 * Only what draws something there covers it: not a link stretched over a card, or a transparent field over a drop zone.
 */
function readCovered() {
  const known = new Map(), start = [scrollX, scrollY], inFixed = (n) => { for (let e = n; e; e = __pf.prop(e, 'parentElement')) if (getComputedStyle(e).position === 'fixed') return true; return false; };
  const points = (el) => [...el.getClientRects()].flatMap((r) => [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].map(([x, y]) => [r.x + r.width * x, r.y + r.height * y]));
  const inView = ([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
  const free = (el, [x, y], scrolled) => {
    const top = el.getRootNode().elementsFromPoint(x, y).find((n) => el.contains(n) || (!(scrolled && inFixed(n)) && (!onlyText.has(n) || textAt(n, x, y))));
    return Boolean(top) && (el.contains(top) || Boolean(el.ownerSVGElement?.contains(top)));
  };
  // What draws nothing is taken out of the hit test. Without its box, an element is still found where its ::before or ::after draws.
  const MARK = 'data-pf-draws', onlyText = new Set(), sheet = new CSSStyleSheet(), clear = (color) => color === 'none' || /^rgba\(.*, 0\)$|\/ 0\)$/.test(color);
  sheet.replaceSync(`*, *::before, *::after { pointer-events: none !important } [${MARK}~=box], [${MARK}~=before]::before, [${MARK}~=after]::after { pointer-events: auto !important }`);
  const paints = (css) => !clear(css.backgroundColor) || css.backgroundImage !== 'none' || css.backdropFilter !== 'none';
  const textOf = (el) => [...__pf.prop(el, 'childNodes')].filter((n) => n.nodeType === Node.TEXT_NODE && n.data.trim());
  const textAt = (el, x, y) => textOf(el).some((n) => { const range = document.createRange(); range.selectNodeContents(n); return [...range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom); });
  // A field for text and a select count by their background: a plain one has a white one, and without it a label under it shows.
  const drawsItself = (el, css) => {
    if (el.ownerSVGElement) return ['fill', 'stroke'].some((k) => !clear(css[k]) && css[`${k}Opacity`] !== '0');
    if (el.matches('img, video, canvas, iframe, object, embed, input[type=file]') || (el.matches('input:is([type=checkbox], [type=radio], [type=range], [type=color]), progress, meter') && css.appearance !== 'none')) return true;
    return (el !== document.body && paints(css)) || Boolean(el.shadowRoot) || el.localName.includes('-');
  };
  const markDrawn = () => {
    const unseen = new Set();
    for (const el of document.querySelectorAll('body, body *')) {
      const css = getComputedStyle(el);
      if (css.opacity === '0' || unseen.has(__pf.prop(el, 'parentElement'))) { unseen.add(el); continue; }
      const marks = ['before', 'after'].filter((side) => { const own = getComputedStyle(el, `::${side}`); return !['none', 'normal'].includes(own.content) && own.opacity !== '0' && own.pointerEvents !== 'none' && (own.content !== '""' || paints(own)); });
      if (css.pointerEvents !== 'none') {
        if (drawsItself(el, css)) marks.push('box'); else if (!marks.length && !clear(css.color) && textOf(el).length) { marks.push('box'); onlyText.add(el); }
      }
      if (marks.length) el.setAttribute(MARK, marks.join(' '));
    }
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  };
  const test = (el, work) => {
    const old = el.getAttribute('style'), through = getComputedStyle(el).pointerEvents === 'none';
    if (through) el.style.setProperty('pointer-events', 'auto', 'important');
    const result = work();
    if (through) { if (old === null) el.removeAttribute('style'); else el.setAttribute('style', old); }
    return result;
  };
  const inWindow = (el) => test(el, () => points(el).some((p) => inView(p) && free(el, p, false)));
  let under = [...document.querySelectorAll('body, body *')].filter((el) => __pf.visible(el) && !inWindow(el));
  if (!under.length) return [];
  markDrawn();
  under = under.filter((el) => !inWindow(el));
  const below = under.map((el) => points(el).map((p, i) => (inView(p) ? -1 : i)).filter((i) => i >= 0));
  const out = under.filter((el, n) => !test(el, () => below[n].some((i) => {
    let p = points(el)[i];
    if (!inView(p)) { scrollTo({ left: scrollX + p[0] - innerWidth / 2, top: scrollY + p[1] - innerHeight / 2, behavior: 'instant' }); p = points(el)[i]; }
    return inView(p) && free(el, p, true);
  })));
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((v) => v !== sheet);
  for (const el of document.querySelectorAll(`[${MARK}]`)) el.removeAttribute(MARK);
  scrollTo({ left: start[0], top: start[1], behavior: 'instant' });
  return out.map((el) => __pf.selectorOf(el, known));
}

/** Replays a place and measures it. With `picture` it also has the fields of a capture (tiles, clipCss, w, h, dpr). */
async function take(browser, { url, steps, ready, clip, viewport, run, picture, expect }) {
  const page = await browser.newPage({ url, viewport, clock: run.clock, seed: run.randomSeed });
  try {
    await replay(page, { url, steps, ready });
    await page.hold(true);
    const result = { ...await measure(page), layout: await page.run(readLayout), errors: page.errors.map(page.hide), expect: expect ? await checkExpect(page, expect) : [] };
    if (!picture) return result;
    const area = clip ? { x: Math.floor(clip.x), y: Math.floor(clip.y), w: Math.ceil(clip.w), h: Math.ceil(clip.h) }
      : await page.run(() => { const d = document.documentElement; return { x: 0, y: 0, w: d.clientWidth, h: Math.max(d.scrollHeight, d.clientHeight, document.scrollingElement?.scrollHeight ?? 0) }; });
    const tiles = tilesOf(area.w, area.h, viewport.dpr);
    for (const t of tiles) t.png = await page.shot({ format: 'png', clip: { x: area.x, y: area.y + t.yCss, w: area.w, h: t.hCss } });
    return { ...result, covered: await page.run(readCovered), clipCss: area, dpr: viewport.dpr, w: area.w * viewport.dpr, h: area.h * viewport.dpr, tiles };
  } finally { await page.close(); }
}

/** Pages held in memory, each with a server of its own, and what was seen in them. A repeated look is not taken again. */
function variants(browser, run) {
  const servers = new Map(), seen = new Map();
  const urlOf = async (html) => {
    const key = sha256(html);
    if (!servers.has(key)) servers.set(key, await serve({ html }));
    return servers.get(key).url;
  };
  return {
    urlOf,
    /** A look at one place, or { failed: reason } when it cannot be entered. */
    async look(html, place, { picture = false } = {}) {
      const key = hashJson([sha256(html), place.steps, place.ready ?? null, place.clip ?? null, place.viewport, place.expect ?? null]), old = seen.get(key);
      if (old && (old.failed || old.tiles || !picture)) return old;
      let made;
      try { made = await take(browser, { url: await urlOf(html), ...place, run, picture }); } catch (e) {
        if (!(e instanceof PfError)) throw e;
        made = { failed: e.message };
      }
      seen.set(key, made);
      return made;
    },
    forget: () => seen.clear(),
    close: async () => { for (const s of servers.values()) await s.close(); },
  };
}

/** Browser and pages for `work(pages, browser)`; both are closed whatever happens. */
const inBrowser = (run, work) => withBrowser(async (browser) => {
  const pages = variants(browser, run);
  try { return await work(pages, browser); } finally { await pages.close(); }
});

/**
 * Which marks of items are gone after leaving a screen and coming back without loading the page again. Source changes
 * keep them; a patch of the finished screen loses them. `prepare(page)` is only used by the test of that.
 */
export async function lostMarks(browser, run, { url, here, away, viewport, prepare = null }) {
  const page = await browser.newPage({ url, viewport, clock: run.clock, seed: run.randomSeed });
  const marks = () => page.run(() => [...document.querySelectorAll('[data-mx-item]')].filter(__pf.visible).map((e) => e.getAttribute('data-mx-item')));
  try {
    await replay(page, { url, ...here });
    if (prepare) await prepare(page);
    const before = await marks();
    for (const s of [...away.steps, ...here.steps]) await page.step(s);
    await leaveMouse(page, [{ do: 'click' }, ...here.steps]); // the way back has used the mouse, also when this place needs no click
    const after = await marks();
    return [...new Set(before)].filter((id) => !after.includes(id));
  } finally { await page.close(); }
}

// ---------- the material of a run ----------

const NAME = /^[\p{L}\p{N}_.-]+$/u;
const WORK = 'previews/work.json';

/**
 * Everything the commands read. Stops when a file is missing or breaks its contract. With `file`, a change set to check,
 * the other change sets may be half written by their authors: those are left out, and `broken` has their problems.
 */
function material(runDir, needed, file = null) {
  const run = readRun(runDir), docs = loadRun(runDir), absent = ['base.html', ...needed].filter((f) => !existsSync(join(runDir, f)));
  if (absent.length) throw new PfError(`시안에 필요한 파일이 없음: ${absent.join(', ')}`, 2);
  assertInputUnchanged(run);
  const bytes = readFileSync(join(runDir, 'base.html'));
  if (run.base?.sha256 !== sha256(bytes)) throw new PfError('base.html 이 준비 단계 뒤에 바뀜');
  const files = [...docs].filter(([path, d]) => needed.includes(path) || ['change-set', 'supplement', 'cross-probes'].includes(d.kind));
  const problems = [], broken = new Map();
  for (const [path, d] of files) {
    const own = (d.value === undefined ? ['올바른 JSON 이 아님'] : validate(d.kind, d.value)).map((p) => `${path} ${p}`);
    if (!own.length) continue;
    if (!file || needed.includes(path) || resolve(runDir, path) === file) problems.push(...own); else { broken.set(path, own); docs.delete(path); }
  }
  if (problems.length) throw new PfError(`${problems.join('\n')}\n계약에 맞지 않는 곳 ${problems.length}건`);
  const of = (f) => docs.get(f)?.value, all = (kind) => [...docs.values()].filter((d) => d.kind === kind).map((d) => d.value);
  const probes = [...all('change-set'), ...all('cross-probes')].flatMap((s) => s.probes), odd = probes.find((p) => !NAME.test(p.id));
  if (odd) throw new PfError(`파일 이름으로 쓸 수 없는 확인 조작 번호: ${odd.id}`);
  return { runDir, run, docs, broken, base: documentText(bytes), sets: all('change-set'), records: all('supplement'), cross: of('previews/cross-probes.json') ?? null, crossLater: of('modify/cross-probes.json') ?? null,
    screens: of('screen-plan.json')?.screens, items: of('items.json')?.items, decisions: of('decisions-2.json')?.decisions, copy: of('copy.json')?.entries ?? [], elements: of('elements.json'), previews: of('previews.json') ?? null };
}
/**
 * Removes measurements of probes that no change set and no cross probe file has any more: every later command refuses
 * them. The name counts too, because a probe that the current page cannot replay leaves a file without elements.
 */
function dropOldProbes(ctx) {
  const ids = [...ctx.sets, ctx.cross, ctx.crossLater].flatMap((s) => (s ? s.probes.map((p) => p.id) : [])), at = join(ctx.runDir, 'previews', 'elements'), work = readWork(ctx.runDir);
  const old = (name) => { const id = /^(?:V\d+-)?(?:current-)?(?:probe|cross)-(.+)$/.exec(name)?.[1]; return id !== undefined && !ids.some((v) => id === v || id.startsWith(`${v}-`)); };
  for (const f of existsSync(at) ? readdirSync(at).filter((v) => v.endsWith('.json')) : []) {
    const path = `previews/elements/${f}`, doc = ctx.docs.get(path)?.value;
    if (!old(f.slice(0, -5)) && !doc?.items?.some((e) => e.probe && !ids.includes(e.probe))) continue;
    unlinkSync(join(at, f));
    ctx.docs.delete(path);
  }
  const gone = Object.keys(work.looks ?? {}).filter(old);
  for (const name of gone) delete work.looks[name];
  if (gone.length) writeJson(join(ctx.runDir, WORK), work);
}
const PROPOSAL = ['screen-plan.json', 'items.json', 'decisions-2.json', 'elements.json'];

/** The current pictures of a state from step 2: { tiles: [{ file, png }], clipCss, w, h, dpr, errors }. */
function currentShot(ctx, screen, key) {
  ctx.index ??= readJson(join(ctx.runDir, 'shots', 'cur', 'index.json'));
  const s = ctx.index.states.find((x) => x.screen === screen && x.key === key);
  if (!s || s.error) throw new PfError(`현재 화면의 캡처가 없음: ${screen}:${key}. shoot cur 를 먼저 실행`);
  return { ...s, tiles: s.tiles.map((t) => ({ yCss: t.yCss, hCss: t.hCss, file: t.png.file, png: readFileSync(join(ctx.runDir, t.png.file)) })) };
}

const viewportOf = (ctx, screen) => ctx.run.viewports.find((v) => v.id === ctx.screens.find((s) => s.id === screen).viewport);
/** How to enter a state, with the steps of the change sets where they bring their own. */
function stateIn(ctx, { screen, state }, stateSteps = []) {
  const s = ctx.screens.find((x) => x.id === screen), planned = s?.states.find((x) => x.key === state);
  if (!planned) throw new PfError(`없는 화면 상태: ${screen}:${state}`);
  const own = stateSteps.find((x) => x.screen === screen && x.state === state);
  return { screen, state, probe: null, viewport: viewportOf(ctx, screen), clip: planned.clip, steps: own?.steps ?? planned.steps, ready: (own ?? planned).ready ?? null };
}
function probeIn(ctx, probe, stateSteps = []) {
  const from = stateIn(ctx, probe.from, stateSteps);
  return { ...from, probe: probe.id, clip: null, steps: [...from.steps, { do: 'wait', selector: from.ready?.selector ?? '' }, ...probe.steps], ready: probe.ready ?? null, expect: probe.expect };
}
const inContract = (kind, value) => {
  const problems = validate(kind, value);
  if (problems.length) throw new PfError(`${kind} 자료가 계약에 맞지 않음. ${problems.slice(0, 5).join(', ')}`);
  return value;
};
const docOf = (set, html, looks, unstable = []) => elementsDoc(set, sha256(html), looks.map(([place, r]) => ({ screen: place.screen, state: place.state, probe: place.probe, items: r.items, styles: r.styles })), unstable);
/** Writes a contract file and returns { file, sha256 }. */
function keep(ctx, file, kind, value) {
  writeJson(join(ctx.runDir, file), inContract(kind, value));
  return { file, sha256: hashPath(join(ctx.runDir, file)) };
}
const picture = (ctx, file, png) => { writeFileAtomic(join(ctx.runDir, file), png); return { file, sha256: sha256(png) }; };
/** The line that names what a check of a set did not look at, or nothing. */
const uncheckedLine = (c) => (c.statesSkipped.length + c.probesSkipped.length ? `조합 미점검: ${[...c.statesSkipped.map((s) => placeOf(s)), ...c.probesSkipped.map((p) => `${p.id}(${p.reason})`)].join(', ')}\n` : '');

/** The sets an item needs, itself last. A dependency uses its recommended option. */
function withNeeds(ctx, set) {
  const targets = targetsOf(ctx.decisions), out = [];
  const add = (s, path) => {
    for (const id of s.requires) {
      if (path.includes(id)) throw Object.assign(new PfError(`서로 의존하는 순환: ${[...path, id].join(', ')}`), { code: 'cycle' });
      const need = s.items.some((x) => x.item === id) ? null : setFor(ctx.sets, id, targets.get(id)?.decision.pick);
      if (!need) throw Object.assign(new PfError(`의존 대상의 변경 묶음이 없음: ${id}`), { code: 'dependency' });
      add(need, [...path, id]);
    }
    if (!out.includes(s)) out.push(s);
  };
  add(set, set.items.map((x) => x.item));
  return out;
}

// ---------- one item alone ----------

const FAILURE = { 'no-change': 'no-change', script: 'script-error', 'state-steps': 'state' }; // every other ChangeError is about the place of an edit
/** What modify refuses in the improved page, said before the user sees a preview of it. */
function pageProblems(base, page, sets) {
  const gone = lostIds(base, page), bare = sets.filter((s) => addsUnmarked(base, page, s));
  return [...(gone.length ? [`기준 문서의 id 가 없어짐: ${gone.join(', ')}`] : []), ...bare.map((s) => `요소를 추가했는데 data-mx-item 표시가 없음: ${s.items.map((x) => x.item).join(', ')}`), ...markKinds(base, page).failures];
}
class Failed extends Error { constructor(reason, detail) { super(detail); this.reason = reason; } }
const freshErrors = (now, before) => now.filter((e) => !before.includes(e));

/**
 * Applies the set of one item in memory, enters its state and its probes, checks what it shows and settles its type.
 * Returns { status: ready | wording | no-visible-change | missing, reason, detail, display, ... } and, for a picture,
 * the place, the two pictures, the boxes and the checks. `measures` are the documents to keep: [name, set, document].
 */
async function tryItem(ctx, pages, { set, item, option, probes = set.probes }) {
  const x = ctx.items.find((v) => v.id === item), measures = [], notes = [], made = { measures, notes, display: null, probeErrors: {} };
  try {
    let chain, html, before, stateSteps;
    try {
      chain = withNeeds(ctx, set);
      before = composeSets(ctx.base, chain.slice(0, -1));
      html = composeSets(ctx.base, chain);
      stateSteps = mergeStateSteps(chain);
    } catch (e) { if (e instanceof PfError) throw new Failed(FAILURE[e.code] ?? 'anchor', e.message); throw e; }
    Object.assign(made, { html, changes: chain.map(hashJson), needs: chain.slice(0, -1).flatMap((s) => s.items.map((v) => v.item)) });
    const overlay = checkOverlay(before, html);
    notes.push(...overlay.review.map((r) => `검토할 코드 ${r.line}행: ${r.message}. ${r.code}`));
    if (overlay.failures.length) throw new Failed('script-error', overlay.failures.map((f) => `${f.line}행: ${f.message}`).join(', '));
    const refused = pageProblems(ctx.base, html, [set]);
    if (refused.length) throw new Failed('script-error', refused.join(', '));
    notes.push(...markKinds(before, html).unsure.map(unsureLine));
    const own = ctx.copy.filter((c) => c.item === item && (c.option === null || c.option === option)), agreed = [...own.map((c) => c.text), ...x.wording.map((w) => w.after)];
    for (const e of set.edits) for (const id of e.copyIds) if (!ctx.copy.some((c) => c.id === id && set.items.some((v) => v.item === c.item && (c.option === null || c.option === v.option)))) throw new Failed('copy', `이 항목의 확정 문구가 아님: ${id}`);

    const oldSteps = mergeStateSteps(chain.slice(0, -1)), main = { screen: x.screen, state: x.state };
    const see = async (at, probe, options) => {
      const place = probe ? probeIn(ctx, probe, stateSteps) : stateIn(ctx, at, stateSteps), was = probe ? probeIn(ctx, probe, oldSteps) : stateIn(ctx, at, oldSteps), name = placeOf(place);
      const now = await pages.look(html, place, options);
      if (now.failed) throw new Failed('state', `${name}: ${now.failed}`);
      const old = await pages.look(before, was, options), wrong = now.expect.filter((e) => !e.passed);
      if (wrong.length) throw new Failed('state', `확인 조작 ${probe.id} 가 기대와 다름. ${wrong.map((e) => e.reason).join(', ')}`);
      const errors = freshErrors(now.errors, old.errors ?? []);
      if (errors.length) throw new Failed('script-error', `${name} 에 새 콘솔 오류 ${errors.length}건. ${errors[0]}`);
      return { place, now, old, name };
    };
    const seen = [await see(main, null, { picture: true })], elsewhere = [...new Set(x.wording.map((w) => w.at ?? placeOf(main)))].filter((at) => at !== placeOf(main));
    for (const at of elsewhere) { const [screen, state] = at.split(':'); seen.push(await see({ screen, state })); }
    for (const p of probes) {
      const s = await see(null, p), current = chain.length > 1 ? await pages.look(ctx.base, probeIn(ctx, p)) : s.old;
      seen.push(s);
      measures.push([`probe-${p.id}`, 'single', docOf('single', html, [[s.place, s.now]])]);
      made.probeErrors[p.id] = current.errors ?? [];
      if (current.failed) notes.push(`현재 화면에서는 재생할 수 없는 확인 조작(실패가 아님. 새 요소를 쓰는 조작은 현재 화면과 견주지 않음): ${p.id}. ${current.failed}`);
      measures.push([`current-probe-${p.id}`, 'current', docOf('current', ctx.base, current.failed ? [] : [[s.place, current]])]);
    }
    measures.push([`single-${item}`, 'single', docOf('single', html, seen.filter((s) => !s.place.probe).map((s) => [s.place, s.now]))]);

    // The type: what the edits touch and what is measured in every place that both pages can enter.
    const both = seen.filter((s) => !s.old.failed), after = docOf('single', html, both.map((s) => [s.place, s.now])), was = docOf('single', before, both.map((s) => [s.place, s.old]));
    const layout = both.flatMap(({ place, now, old }) => now.layout.flatMap((l) => {
      const o = old.layout.find((v) => v.selector === l.selector);
      return o ? [{ screen: place.screen, state: place.state, probe: place.probe, selector: l.selector, linesBefore: o.lines, linesAfter: l.lines, clippedBefore: o.clipped, clippedAfter: l.clipped }] : [];
    }));
    Object.assign(made, classify({ declared: x.display.declared, page: before, set, before: was, after, layout }));
    made.dropped = droppedIn(both.map(({ name, now, old }) => ({ place: name, was: old.items, now: now.items })), { changes: changedValues(before, [{ items: [item], edits: set.edits }]), items: ctx.items.filter((v) => set.items.some((o) => o.item === v.id)), removes: set.removes });
    notes.push(...made.dropped.map((d) => `화면에서 사라지는 글자 ${droppedLine(d)}`));
    const missed = leftOut({ asked: askedOf(x, targetsOf(ctx.decisions).get(item).decision, option), edits: set.edits, base: before, shown: textsOf(seen.flatMap((s) => s.now.items)) });
    if (missed.length) notes.push(`고침의 일부만 담음. ${leftOutLine(missed)}. 변경 묶음에 더함. 그대로 두면 확인 2와 제시본에 일부만 담은 시안이라고 나옴`);
    const words = unagreedText({ before: was, after, base: before, edits: set.edits, agreed });
    if (words.length) throw new Failed('copy', `합의하지 않은 문구: ${words.join(', ')}`);
    if (made.display.final === 'wording') {
      const valueOf = (w) => { const e = seen.find((s) => s.name === (w.at ?? placeOf(main))).now.items.find((v) => v.selector === w.selector); return w.kind === 'text' ? e?.text : e?.attrs[w.kind]; };
      const wrong = x.wording.filter((w) => valueOf(w) !== w.after);
      if (wrong.length) throw new Failed('copy', `바꾼 뒤의 문구가 화면에 없음: ${wrong.map((w) => `${w.at ? `${w.at} ` : ''}${w.selector} ${w.after}`).join(', ')}`);
      return { ...made, status: 'wording', reason: '', detail: '' };
    }

    // The picture: the state of the item, or the first other state of its screen or probe where the change can be seen.
    const others = ctx.screens.find((s) => s.id === x.screen).states.filter((s) => s.key !== x.state).map((s) => ({ screen: x.screen, state: s.key })), pixelDiffs = [];
    let nothing = '';
    for (const [at, probe] of [[main, null], ...others.map((s) => [s, null]), ...probes.map((p) => [null, p])]) {
      const { place, now, old, name } = await see(at, probe, { picture: true });
      if (old.failed) { nothing ||= `${name} 을 현재 화면에서 열 수 없어 비교하지 못함`; pixelDiffs.push({ place: name, pixels: 1 }); continue; }
      const current = place.probe || chain.length > 1 ? await pages.look(ctx.base, probe ? probeIn(ctx, probe) : stateIn(ctx, at), { picture: true }) : { ...old, ...currentShot(ctx, place.screen, place.state) };
      const found = shownIn(ctx, { item: x, place, now, current: current.failed ? old : current });
      pixelDiffs.push({ place: name, pixels: Math.max(old.tiles.length === now.tiles.length ? 0 : 1, ...now.tiles.map((t, i) => (old.tiles[i] ? pixelsChanged(old.tiles[i].png, t.png, now.dpr) : 1))) });
      if (!found.changedInBox) { if (at === main) nothing = found.boxes.length ? `${name} 에서 박스 안이 바뀌지 않음` : `${name} 에서 대상 요소가 보이지 않거나 다른 요소에 가려짐`; continue; }
      if (found.shaky) throw new Failed('unstable', `${name} 의 대상이 흔들리는 영역 안에 있음`);
      const news = (key) => now.layout.filter((l) => l[key] && !old.layout.find((o) => o.selector === l.selector)?.[key]).map((l) => l.selector), clipped = news('clipped'), overflow = news('overflow');
      if (clipped.length || overflow.length) throw new Failed('copy', `${name} 에서 새로 ${[clipped.length && `잘린 요소 ${clipped.join(', ')}`, overflow.length && `넘친 요소 ${overflow.join(', ')}`].filter(Boolean).join(', ')}`);
      return { ...made, status: 'ready', reason: '', detail: '', place, png: now.tiles[found.tile].png, currentPng: found.currentTile.png, currentFile: found.currentTile.file ?? null, yCss: now.tiles[found.tile].yCss, boxes: found.boxes, doc: docOf('single', html, [[place, now]]),
        checks: { changedInBox: true, newConsoleErrors: 0, clipped, overflow, copyMatches: true } };
    }
    const why = noVisibleChangeProblems({ page: before, set, before: was, after, places: pixelDiffs.map((d) => d.place), pixelDiffs });
    if (why.length) throw new Failed('no-change', [nothing, ...why].filter(Boolean).join(', '));
    return { ...made, status: 'no-visible-change', reason: '', detail: '' };
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    return { ...made, display: made.display?.final === 'visual' ? made.display : { declared: x.display.declared, final: 'visual', reason: '묶음을 적용하지 못해 유형을 확인하지 못함', promoted: x.display.declared !== 'visual' }, status: 'missing', reason: e.reason, detail: e.message };
  }
}

/** The elements of one place of a document, with their parents counted from the first of them. */
function only(doc, at) {
  const items = doc.items.filter((e) => placeOf(e) === at);
  if (!items.length) return null;
  const first = doc.items.indexOf(items[0]);
  return { ...doc, items: items.map((e) => ({ ...e, dom: { ...e.dom, parent: e.dom.parent === null ? null : e.dom.parent - first } })) };
}
/** Boxes of items in the part of the picture that shows most of them, on both sides. An element that lies under others has none. */
function boxesIn(items, place, now, current) {
  const flat = (r) => ({ ...r, items: r.items.map((e) => ({ ...e, screen: place.screen, state: place.state, probe: null })) });
  const nodesOf = (r) => [...readPages(flat(r)).values()][0] ?? [], was = nodesOf(current), is = nodesOf(now);
  // The elements are found here, so boxesOf() gets their selectors and no marks.
  const named = (nodes, r, original) => items.map((x) => ({ id: x.id, selectors: itemElements(x, nodes, original).map((n) => n.e.selector).filter((s) => !r.covered.includes(s)) }));
  const wanted = new Map([[current, named(was, current, null)], [now, named(is, now, was)]]);
  const on = (r, tile, sideName) => boxesOf({ items: flat(r).items.map((e) => ({ ...e, item: null })) }, wanted.get(r), { screen: place.screen, key: place.state, dpr: r.dpr, w: r.w, h: tile.hCss * r.dpr, clipCss: { ...r.clipCss, y: r.clipCss.y + tile.yCss, h: tile.hCss } }).map((b) => ({ ...b, side: sideName }));
  const parts = now.tiles.map((t, i) => ({ tile: i, currentTile: current.tiles[i] ?? current.tiles.at(-1), boxes: [...(current.tiles[i] ? on(current, current.tiles[i], 'current') : []), ...on(now, t, 'preview')] }));
  return parts.reduce((m, p) => (new Set(p.boxes.map((b) => b.item)).size > new Set(m.boxes.map((b) => b.item)).size ? p : m));
}
function shownIn(ctx, { item, place, now, current }) {
  const part = boxesIn([item], place, now, current), dpr = now.dpr;
  const unstable = place.probe ? [] : ctx.elements.unstable.filter((u) => u.screen === place.screen && u.state === place.state).map((u) => u.rect);
  const top = now.clipCss.y + now.tiles[part.tile].yCss, within = (b, r) => b.x + now.clipCss.x >= r.x - 1 && b.y + top >= r.y - 1 && b.x + now.clipCss.x + b.w <= r.x + r.w + 1 && b.y + top + b.h <= r.y + r.h + 1;
  return { ...part, shaky: part.boxes.length > 0 && part.boxes.every((b) => unstable.some((r) => within(b, r))), changedInBox: part.boxes.length > 0 && pixelsChanged(part.currentTile.png, now.tiles[part.tile].png, dpr, part.boxes) > 0 };
}

// ---------- preview check ----------

/** Problems of the other sets that this one is checked with: those it requires and, for a combination, those of its items. */
function brokenNeeds(ctx, set) {
  const targets = targetsOf(ctx.decisions), asked = new Set(), out = new Set();
  const ask = (s) => {
    if (asked.has(s)) return;
    asked.add(s);
    for (const { item, option } of [...s.requires.map((item) => ({ item, option: targets.get(item)?.decision.pick })), ...(s.items.length > 1 ? s.items : [])]) {
      const own = setFor(ctx.sets, item, option);
      if (own) ask(own); else for (const [path, problems] of ctx.broken) if (path.endsWith(`/${slot({ item, option })}.json`)) problems.forEach((p) => out.add(p));
    }
  };
  ask(set);
  return [...out];
}

/** Sets that say neither how to try the change nor why nobody can. */
const untried = (sets) => sets.filter((s) => !s.probes.length && !filledIn(s.probeSkipReason)).map((s) => `${s.items.map(slot).join(', ')} 에 확인 조작이 없음. 변경 묶음의 probes 에 조작을 적거나, 할 조작이 없는 까닭을 probeSkipReason 에 적고 다시 실행. ${NO_REASON}`);

/** Texts that the change takes off the screen, and nobody asked for that or said why. A reason in the set ends it. */
const unasked = (item, option, dropped) => dropped.filter((d) => !d.why).map((d) => `${item} ${option}: 있던 글자가 화면에서 사라지는데 항목의 fix 와 wording 에 없음. ${droppedLine(d)}. 원래 글자를 그대로 두고 새 글자를 더함. 꼭 지워야 하면 변경 묶음의 removes 에 { "text": ${JSON.stringify(d.texts[0])}, "why": "<지우는 까닭>" } 을 적음. 그 까닭은 확인 2에서 사용자가 읽음`);

async function check({ runDir, file, stdout, stderr }) {
  const ctx = material(runDir, PROPOSAL, file), path = [...ctx.docs].find(([p, d]) => d.kind === 'change-set' && resolve(runDir, p) === file)?.[0];
  if (!path) throw new PfError(`previews/changes/ 안의 변경 묶음 파일이 아님: ${file}`, 2);
  const set = ctx.docs.get(path).value, problems = checkDocs(ctx.docs, { groups: ['previews'], only: [path] }).filter((p) => p.includes(path));
  problems.push(...brokenNeeds(ctx, set), ...untried([set]));
  if (!problems.length) {
    await inBrowser(ctx.run, async (pages) => {
      for (const { item, option } of set.items) {
        const known = ctx.items.find((v) => v.id === item);
        if (!known) { problems.push(`없는 항목: ${item}`); continue; }
        const own = set.items.length > 1 ? [...new Map([...(setFor(ctx.sets, item, option)?.probes ?? []), ...set.probes].map((p) => [p.id, p])).values()] : set.probes;
        const r = await tryItem(ctx, pages, { set, item, option, probes: own });
        for (const n of r.notes) stdout.write(`${n}\n`);
        problems.push(...unasked(item, option, r.dropped ?? []));
        if (r.status === 'missing') { problems.push(`${item} ${option}: ${r.reason}. ${r.detail}`); continue; }
        stdout.write(`${item} ${option}: 유형 ${r.display.final}(${r.display.reason})${r.status === 'no-visible-change' ? ', 화면 변화 없음' : ''}, 확인 조작 ${own.length}건 통과\n`);
        if (r.png) { const trial = file.replace(/\.json$/, `${set.items.length > 1 ? `-${item}` : ''}.png`); writeFileAtomic(trial, r.png); stdout.write(`시험 그림: ${trial}. 확인 2에는 쓰지 않음\n`); }
      }
    });
  }
  if (!problems.length) return 0;
  stderr.write(`${problems.map((p) => `실패: ${p}`).join('\n')}\n`);
  return 1;
}

// ---------- preview build ----------

const beforeAnswer = (run) => { if (run.checkpoints.find((c) => c.n === 2)?.closedAt) throw new PfError('확인 2의 답을 받은 뒤에는 시안을 고치지 않음'); };
/** Files that a preview must not touch. They are read before and after a command. */
const untouched = (ctx) => JSON.stringify([hashPath(ctx.run.input.path), hashPath(join(ctx.runDir, 'base.html')), hashPath(join(ctx.runDir, 'out'))]);
async function isolated(ctx, work) {
  if (existsSync(join(ctx.runDir, 'out', 'modify.html')) && !ctx.run.checkpoints.some((c) => c.n === 2 && c.closedAt)) throw new PfError('승인 전에 out/modify.html 이 있음');
  const before = untouched(ctx), code = await work();
  if (untouched(ctx) !== before) throw new PfError('시안을 만드는 동안 입력, base.html, out/ 가운데 하나가 바뀜');
  return code;
}

/** Starts a phase, or goes on with one that runs. Returns { fresh, left } with the milliseconds left of this execution. */
function openPhase(ctx, name, inputs, minutes, rewrites) {
  const fresh = readRun(ctx.runDir).phases[name].status !== 'running';
  if (fresh) beginPhase(ctx.runDir, name, hashInputs(ctx.runDir, inputs), { rewrites });
  const end = performance.now() + minutes * 60000 - phaseElapsed(ctx.runDir, name);
  return { fresh, left: () => end - performance.now() };
}
const settingsOf = (run) => ({ format: 'png', dpr: run.viewports[0].dpr, clockStartAt: run.clock.startAt, randomSeed: run.randomSeed });

/** Everything that decides the picture of an item. An equal key means the old one is still good. */
function keyOf(ctx, { set, item }) {
  let chain;
  try { chain = withNeeds(ctx, set).map(hashJson).sort(); } catch (e) { if (!(e instanceof PfError)) throw e; chain = [e.message, hashJson(set)]; }
  const x = ctx.items.find((v) => v.id === item);
  return hashJson({ base: sha256(ctx.base), chain, settings: settingsOf(ctx.run), viewport: viewportOf(ctx, x.screen), states: ctx.screens.find((s) => s.id === x.screen).states, from: [...set.probes.map((p) => p.from), ...x.wording.filter((w) => w.at).map((w) => { const [screen, state] = w.at.split(':'); return { screen, state }; })].map((at) => stateIn(ctx, at)),
    item: [x.screen, x.state, x.selectors, x.wording, x.display.declared], copy: ctx.copy.filter((c) => c.item === item), current: ctx.currentSha, unstable: ctx.elements.unstable });
}
const intact = (ctx, r) => [r.preview, r.current, r.elements, ...(r.measured ?? [])].every((f) => !f || hashPath(join(ctx.runDir, f.file)) === f.sha256);

/** Tries an item and keeps its files. `drawn` is false for one whose picture is left to the set of all items. */
async function makeItem(ctx, pages, job, { id, drawn, alternative = false }) {
  const started = performance.now(), r = await tryItem(ctx, pages, job);
  pages.forget();
  const kept = { status: r.status, reason: r.reason, detail: r.detail, display: r.display, needs: r.needs ?? [], changes: r.changes ?? [], notes: r.notes, probeErrors: r.probeErrors, preview: null, current: null, elements: null, boxes: [], checks: null, place: null };
  if (r.status !== 'missing') kept.measured = r.measures.filter(([name]) => !alternative || name.startsWith('probe-')).map(([name, , doc]) => keep(ctx, `previews/elements/${alternative ? `${id}-` : ''}${name}.json`, 'elements', doc));
  if (r.status === 'ready') {
    const { screen, state, probe, steps } = r.place;
    Object.assign(kept, { place: { screen, state, probe }, stepsSha256: hashJson(steps), yCss: r.yCss, boxes: r.boxes, checks: r.checks });
    if (drawn) {
      kept.preview = picture(ctx, `previews/img/${id}.png`, r.png);
      kept.current = r.currentFile ? { file: r.currentFile, sha256: sha256(r.currentPng) } : picture(ctx, `previews/img/${id}-current.png`, r.currentPng);
      kept.elements = keep(ctx, `previews/elements/${id}.json`, 'elements', r.doc);
    }
  }
  return { ...kept, elapsedMs: Math.round(performance.now() - started) };
}

const readWork = (runDir) => (existsSync(join(runDir, WORK)) ? readJson(join(runDir, WORK)) : { schemaVersion: 1, ids: {}, results: {}, tried: '' });
function idFor(work, key) {
  const last = Math.max(0, ...Object.values(work.ids).map((v) => Number(v.slice(1))));
  return (work.ids[key] ??= `V${String(last + 1).padStart(3, '0')}`);
}
const slot = (j) => `${j.item}-${j.option}`;

/** Everything that decides the check of the recommended set. An equal stamp means the old one still holds. */
const stampOf = (ctx, entries) => hashJson([sha256(ctx.base), settingsOf(ctx.run), hashSets(ctx.sets), ...['previews/cross-probes.json', 'previews/review.json', 'screen-plan.json', 'elements.json', 'shots/cur'].map((f) => (existsSync(join(ctx.runDir, f)) ? hashPath(join(ctx.runDir, f)) : null)), ctx.items,
  ctx.decisions.map((d) => [d.id, d.pick, d.targets, d.options.map((o) => [o.id, o.keep ?? false, o.incompatibleWith])]), entries.filter((e) => e.kind !== 'combined' && e.status !== 'combined-only').sort((a, b) => (a.id < b.id ? -1 : 1))]);

/** Where a picture begins that is not the top part of its state. */
const yOf = ({ yCss }) => (yCss ? { yCss } : {});
/** The record of an item in previews.json. */
function entryOf(ctx, work, j, kind) {
  const r = work.results[slot(j)], x = ctx.items.find((v) => v.id === j.item), place = r.place ?? { screen: x.screen, state: x.state, probe: null };
  const current = r.current ?? (r.status === 'ready' ? null : (({ file, png }) => ({ file, sha256: sha256(png) }))(currentShot(ctx, x.screen, x.state).tiles[0]));
  return { id: idFor(work, slot(j)), kind, label: '시안', items: [j.item], withDependencies: r.needs, option: j.option, ...place, viewport: viewportOf(ctx, place.screen).id, heldItems: [], changesSha256: r.changes, stepsSha256: r.stepsSha256 ?? '',
    current, preview: r.preview, ...yOf(r), elements: r.status === 'missing' ? null : r.elements, boxes: r.boxes, checks: r.checks, status: r.status, linkedPreviewId: null, missingReason: r.status === 'missing' ? r.reason : '', attempts: r.attempts, elapsedMs: r.elapsedMs };
}
/** Writes previews.json with the counts of its entries. */
function savePreviews(ctx, { entries, conflicts = [], combination = null }) {
  const type = (t) => ctx.items.filter((x) => x.display.final === t).length, made = (s) => entries.filter((e) => e.status === s).length;
  const doc = { schemaVersion: 1, baseSha256: sha256(ctx.base), settings: settingsOf(ctx.run), entries: entries.sort((a, b) => (a.id < b.id ? -1 : 1)), conflicts, combination,
    counts: { visual: type('visual'), wording: type('wording'), ready: made('ready'), combinedOnly: made('combined-only'), noVisibleChange: made('no-visible-change'), missing: made('missing') }, elapsedMs: entries.reduce((n, e) => n + e.elapsedMs, 0) };
  writeJson(join(ctx.runDir, 'previews.json'), inContract('previews', doc));
  return doc;
}
/** Tells which pictures have to be looked at, while the change sets can still be corrected. */
function tellLook(ctx, say) {
  const left = toLook(lookAt(ctx.runDir, PREVIEWS));
  if (left) say(`시안 ${left}`);
}
const saveItems = (ctx) => writeJson(join(ctx.runDir, 'items.json'), inContract('items', { ...ctx.docs.get('items.json').value, items: ctx.items }));
function saveDecisions(ctx, decisions) {
  ctx.decisions = decisions;
  writeJson(join(ctx.runDir, 'decisions-2.json'), inContract('decisions', { ...ctx.docs.get('decisions-2.json').value, decisions }));
}

async function build({ runDir, stdout, stderr }) {
  const ctx = material(runDir, [...PROPOSAL, 'shots/cur/index.json']), { run } = ctx, limits = run.previewLimits;
  beforeAnswer(run);
  const bare = untried(ctx.sets);
  if (bare.length) throw new PfError(bare.join('\n'));
  dropOldProbes(ctx);
  ctx.currentSha = hashPath(join(runDir, 'shots', 'cur'));
  const { fresh, left } = openPhase(ctx, 'previews', ['base.html', 'screen-plan.json', 'elements.json', 'shots/cur'], limits.minutes, ['items.json', 'decisions-2.json', 'previews.json']);
  const work = readWork(runDir), changes = hashJson([hashPath(join(runDir, 'previews', 'changes')), hashPath(join(runDir, 'copy.json'))]);
  if (fresh) { // a new execution gives every failed item one more rewrite
    work.tried = '';
    for (const r of Object.values(work.results)) if (r.status === 'missing') Object.assign(r, { attempts: Math.min(r.attempts, limits.rewrite), final: false });
  }
  const stuck = work.tried === changes; // nothing new since the last build: what is missing stays missing
  const save = () => writeJson(join(runDir, WORK), work);
  // Without previews yet: a `none` that the recommendation does not mean any more gets its preview too.
  ctx.decisions = settleActions({ items: ctx.items, decisions: ctx.decisions, entries: [] });
  const planned = () => planPreviews({ items: ctx.items, decisions: ctx.decisions, screens: ctx.screens, sets: ctx.sets, limits }), plan = planned();
  const probes = pickProbes(plan.singles.filter((j) => j.set).flatMap((j) => j.set.probes), { screens: ctx.screens, limit: limits.singleProbes });
  const allowed = new Set(probes.chosen.map((p) => p.id)), say = (s) => stdout.write(`${s}\n`), again = [], waiting = [], pending = [];
  let cached = 0, taken = 0, drawnSingles = 0;
  const kept = targetsOf(ctx.decisions);
  for (const x of ctx.items) if (kept.get(x.id).defaultAction === 'none') x.display = { declared: x.display.declared, final: x.display.declared, reason: '지금 그대로 두는 권고', promoted: false };

  const code = await isolated(ctx, () => inBrowser(run, async (pages) => {
    const attempt = async (j, options) => {
      const key = `${keyOf(ctx, j)} ${j.set.probes.map((p) => allowed.has(p.id)).join()}`, old = work.results[slot(j)];
      if (old?.key === key && intact(ctx, old) && (old.preview || old.status !== 'ready' || !options.drawn)) { cached++; return old; }
      const r = await makeItem(ctx, pages, { ...j, probes: options.alternative ? j.set.probes : j.set.probes.filter((p) => allowed.has(p.id)) }, { ...options, id: idFor(work, slot(j)) });
      taken++;
      for (const n of r.notes) say(`${slot(j)}: ${n}`);
      work.results[slot(j)] = { ...r, key, attempts: (old?.status === 'missing' ? old.attempts : 0) + 1, final: false };
      save();
      return work.results[slot(j)];
    };
    for (const j of plan.singles) {
      const x = ctx.items.find((v) => v.id === j.item), late = left() <= 0;
      if (!j.set) {
        if (!stuck && !late) { waiting.push(j); continue; }
        work.results[slot(j)] = { status: 'missing', ...(late ? { reason: 'limit', detail: '시간 상한까지 변경 묶음을 쓰지 못함' } : UNWRITTEN), display: { ...x.display, final: 'visual', promoted: x.display.declared !== 'visual' }, needs: [], changes: [], notes: [], preview: null, current: null, elements: null, boxes: [], checks: null, attempts: 0, final: true, elapsedMs: 0, key: '' }; // 0: never written, so it still has a rewrite
      } else if (late && work.results[slot(j)]?.status === undefined) { // written but not tried: shown in the picture of the whole set
        Object.assign(x.display, { final: 'visual', promoted: x.display.declared !== 'visual', reason: '시간 상한으로 유형을 확인하지 못함' });
        pending.push({ ...j, reason: 'limit' });
        continue;
      } else {
        const r = await attempt(j, { drawn: drawnSingles < limits.single });
        if (r.status === 'missing' && r.attempts <= limits.rewrite && !stuck && !late) { again.push(j); say(`${slot(j)} 실패(${r.reason}): ${r.detail}`); continue; }
        r.final = true;
      }
      const r = work.results[slot(j)];
      x.display = { ...r.display };
      if (r.status === 'ready' && r.preview) drawnSingles++;
      if (r.status === 'ready' && !r.preview) pending.push({ ...j, reason: 'limit' });
      if (r.status === 'missing') say(`${slot(j)} 시안 없음(${r.reason}): ${r.detail}`);
    }
    const { alternatives, leftOut } = planned(); // a wording that has just become visual needs its alternatives too
    Object.assign(plan, { alternatives, leftOut });
    if (!waiting.length && !again.length) for (const j of plan.alternatives.filter((a) => a.set)) {
      if (left() <= 0) break;
      const r = await attempt(j, { drawn: true, alternative: true });
      if (r.status === 'missing') say(`${slot(j)} 시안 없음(${r.reason}): ${r.detail}`);
      const x = ctx.items.find((v) => v.id === j.item); // an item that stays as it is has the type of its alternative
      if (kept.get(x.id).defaultAction === 'none' && r.status === 'ready' && x.display.final !== 'visual') x.display = { ...r.display };
    }
    return 0;
  }));
  work.tried = changes;
  work.pending = pending.map(({ item, option, reason }) => ({ item, option, reason }));
  save();

  saveItems(ctx);
  const settled = plan.singles.filter((j) => work.results[slot(j)]?.final && work.results[slot(j)].status !== 'wording' && !pending.some((p) => slot(p) === slot(j)));
  const entries = [...settled.map((j) => entryOf(ctx, work, j, 'single')), ...plan.alternatives.filter((j) => j.set && ['ready', 'missing'].includes(work.results[slot(j)]?.status)).map((j) => entryOf(ctx, work, j, 'alternative'))];
  ctx.decisions = settleActions({ items: ctx.items, decisions: ctx.decisions, entries });
  // Nothing new since preview combine: its pictures and its check stay.
  const old = ctx.previews, holds = old?.combination && !waiting.length && !again.length && work.combined === stampOf(ctx, entries) && old.entries.every((e) => intact(ctx, e)), all = holds ? old.entries : entries;
  savePreviews(ctx, holds ? old : { entries });
  save();
  saveDecisions(ctx, linkPreviews(ctx.decisions, all));
  if (holds) say('권고 조합 점검을 그대로 씀. preview combine 을 다시 실행하지 않아도 됨');
  recordMetrics(runDir, 'previews', { captured: taken, cached, failed: entries.filter((e) => e.status === 'missing').length, firstTryFailed: Object.values(work.results).filter((r) => r.attempts > 1 || r.status === 'missing').length, promoted: ctx.items.filter((x) => x.display.promoted).length, probesSkipped: probes.skipped.length });

  if (probes.skipped.length) say(`확인 조작 상한을 넘어 단독으로 재생하지 않음: ${probes.skipped.map((p) => p.id).join(', ')}`);
  if (pending.length) say(`모음 시안에 연결할 항목: ${pending.map(slot).join(', ')}`);
  for (const j of [...plan.alternatives.filter((a) => !work.results[slot(a)]), ...plan.leftOut]) say(`${NO_PICTURE}: ${slot(j)}`);
  say(`시안 ${entries.filter((e) => e.status === 'ready').length}장, 새로 만듦 ${taken}건, 그대로 씀 ${cached}건`);
  if (waiting.length || again.length) {
    const inPages = (list) => list.sort((a, b) => compareItems(a.item, b.item));
    stderr.write(`${[...inPages(waiting).map((j) => `작성할 변경 묶음: ${slot(j)}`), ...inPages(again).map((j) => `다시 작성할 변경 묶음: ${slot(j)}`)].join('\n')}\n변경 묶음을 쓴 뒤 preview build 를 다시 실행. 바뀐 것 없이 실행하면 남은 항목은 시안 없음이 됨\n`);
    return 1;
  }
  const shortfall = previewShortfall({ items: ctx.items, decisions: ctx.decisions, limits, previews: { entries: [...entries, ...pending.map((j) => ({ kind: 'single', items: [j.item], option: j.option, status: 'combined-only' }))] } });
  if (shortfall) { failPhase(runDir, 'previews', shortfall); stderr.write(`확인 2를 열지 않음. ${shortfall}\n`); return 1; }
  tellLook(ctx, say);
  finishPhase(runDir, 'previews', ['items.json', 'decisions-2.json', 'previews.json', ...(existsSync(join(runDir, 'previews', 'changes')) ? ['previews/changes'] : [])]);
  return code;
}

// ---------- preview candidates ----------

/** Shared names of a set of changes that nobody judged yet. They are written to <dir>/candidates.json for the reviewer. */
function unjudged(ctx, sets, records, dir) {
  const given = [ctx.cross, ctx.crossLater].filter(Boolean).map((c) => ({ ...c, candidates: c.candidates.filter((x) => x.verdict !== 'unrelated' || filledIn(x.why)) }));
  const list = unjudgedIdentifiers(ctx.base, sets, records, given);
  writeJson(join(ctx.runDir, dir, 'candidates.json'), { schemaVersion: 1, candidates: list });
  return list;
}
const askFor = (list, dir) => list.map((c) => `판정하지 않은 공유 식별자 후보: ${c.token} ${c.writer} ${c.reader}. ${c.where}. 후보는 ${dir}/candidates.json, 판정과 까닭은 ${dir}/cross-probes.json 에 적음. ${NO_REASON}`);
const recommendedOf = (decisions) => [...targetsOf(decisions)].filter(([, t]) => t.defaultAction === 'implement').map(([item, t]) => ({ item, option: t.decision.pick })).sort((a, b) => compareItems(a.item, b.item));

function candidates({ runDir, stdout }) {
  const ctx = material(runDir, PROPOSAL), approved = ctx.run.checkpoints.find((c) => c.n === 2)?.closedAt;
  const { sets, records } = approved ? approvedSets(ctx) : { sets: chooseSets(ctx.sets, recommendedOf(ctx.decisions)), records: [] };
  const dir = approved ? 'modify' : 'previews', file = `${dir}/cross-probes.json`, list = unjudged(ctx, sets, records, dir);
  if (!existsSync(join(runDir, file))) writeJson(join(runDir, file), { schemaVersion: 1, candidates: [], probes: [] });
  for (const c of list) stdout.write(`${c.token}: ${c.writer} 이 쓰고 ${c.reader === 'base' ? '기준 문서' : c.reader} 가 찾음. ${c.where}\n`);
  stdout.write(`판정할 후보 ${list.length}건. 판정은 ${file} 에 적음\n`);
  return 0;
}

// ---------- one set of changes in every place ----------

/**
 * Replays a page in the given states and probes and keeps pictures and measurements in <dir>. A place that was done
 * for the same page, steps and settings is not done again, except one that could not be entered: that may have been a
 * slow PC. After the time limit the rest is skipped.
 */
async function replayAll(ctx, pages, browser, { dir, html, stateSteps, states, probes, left, stdout }) {
  const at = join(ctx.runDir, dir), file = join(at, 'index.json'), page = sha256(html), old = existsSync(file) ? readJson(file) : null, same = old?.page === page && old.settings === hashJson(settingsOf(ctx.run));
  if (!same) removeTree(at);
  mkdirSync(at, { recursive: true });
  const index = { schemaVersion: 1, page, settings: hashJson(settingsOf(ctx.run)), places: same ? old.places : [] }, done = [], statesSkipped = [], probesSkipped = [], url = await pages.urlOf(html);
  const crossed = new Set(probes.filter((p) => p.items).map((p) => p.id)), jobs = [...states.map((s) => stateIn(ctx, s, stateSteps)), ...probes.map((p) => probeIn(ctx, p, stateSteps))];
  for (const job of jobs) {
    const name = job.probe ? `probe-${job.probe}` : `${job.screen}-${job.state}`, steps = hashJson([job.steps, job.ready, job.clip, job.expect ?? null]), known = index.places.find((p) => p.name === name && p.steps === steps);
    if (known && existsSync(join(at, `${name}.json`)) && (!known.error || left() <= 0) && (known.error || known.tiles.length || !crossed.has(job.probe))) { done.push(known); continue; }
    if (left() <= 0) { if (job.probe) probesSkipped.push({ id: job.probe, reason: '시간 상한' }); else statesSkipped.push({ screen: job.screen, state: job.state }); continue; }
    const made = { name, steps, screen: job.screen, state: job.state, probe: job.probe, error: null, errors: [], failed: [], unstable: [], tiles: [] };
    try {
      const shot = { url, ...job, clock: ctx.run.clock, seed: ctx.run.randomSeed, formats: job.probe && !crossed.has(job.probe) ? [] : ['png'] }, r = await captureState(browser, shot);
      if (!job.probe) made.unstable = unstableAreas(await captureState(browser, shot), r);
      if (r.tiles) { // a state, or a cross probe: several changes meet there, so a reviewer has to see it
        Object.assign(made, { w: r.w, h: r.h, dpr: r.dpr, clipCss: r.clipCss, tiles: r.tiles.map((t, i) => ({ yCss: t.yCss, hCss: t.hCss, ...picture(ctx, `${dir}/${name}${r.tiles.length > 1 ? `-part${i + 1}` : ''}.png`, t.png) })) });
      }
      Object.assign(made, { errors: r.errors, failed: (r.expect ?? []).filter((e) => !e.passed).map((e) => e.reason) });
      writeJson(join(at, `${name}.json`), { items: r.items, styles: r.styles });
    } catch (e) { if (!(e instanceof PfError)) throw e; made.error = e.message; writeJson(join(at, `${name}.json`), { items: [], styles: [] }); }
    index.places = [...index.places.filter((p) => p.name !== name), made];
    writeJson(file, index);
    done.push(made);
    stdout.write(`${placeOf(made)} 재생${made.error ? ` 실패. ${made.error}` : ''}${made.probe && made.tiles.length ? `. 그림: ${made.tiles.map((t) => t.file).join(', ')}` : ''}\n`);
  }
  const capture = (p) => ({ screen: p.screen, state: p.state, probe: p.probe, ...readJson(join(at, `${p.name}.json`)) });
  return { places: done, statesSkipped, probesSkipped, captures: new Map(done.filter((p) => !p.error).map((p) => [placeOf(p), capture(p)])), unstable: done.flatMap((p) => p.unstable.map((u) => ({ screen: p.screen, state: p.state, ...u }))) };
}

const evidenceOf = (d) => `${d.selector} 의 ${d.property}: ${d.before} 에서 ${d.after}`;
/** The same for elements that look alike in one state of a screen, such as the rows of a list, when the same happened to them. */
function likeOf(kind, d) {
  const path = [];
  for (let n = d.unit.b ?? d.unit.a; n; n = n.parent) path.push(`${n.e.dom.tag}.${n.e.dom.classes.join('.')}`);
  return hashJson([kind, d.screen, d.state, path, d.property, d.before, d.after]);
}
const placed = (d) => ({ screen: d.screen, state: d.state, probe: d.probe ?? null });

/** The approved list as sets and approval records. */
function approvedSets(ctx) {
  const { approvedItems } = requireApproval(ctx.runDir, 2), used = new Set(approvedItems.filter((a) => a.appliedBy !== 'supplement').map((a) => a.changesSha256));
  return { approvedItems, sets: ctx.sets.filter((s) => used.has(hashJson(s))), records: ctx.records.filter((r) => r.active && APPROVAL_REASONS.includes(r.reason)) };
}

/** Sets in an order where each stands after the ones it needs. */
function inOrder(sets) {
  const out = [], has = (id) => out.some((s) => s.items.some((x) => x.item === id));
  for (let left = [...sets].sort((a, b) => compareItems(a.items[0].item, b.items[0].item)); left.length;) {
    const next = left.find((s) => s.requires.every((id) => has(id) || s.items.some((x) => x.item === id)));
    if (!next) throw new PfError(`의존 순서를 정할 수 없음: ${left.flatMap((s) => s.items.map((x) => x.item)).join(', ')}`);
    out.push(next);
    left = left.filter((s) => s !== next);
  }
  return out;
}

/**
 * Compares a replayed set with every item alone and with the current page. Returns { list, checked }: candidates for the
 * reviewer [{ key, items, kind, foundIn, evidence, spots }] and the spots that were looked at. A spot is a place, or a
 * place and what the set was compared with there. The same difference in several places is one candidate. Its key does
 * not depend on who caused it, because that is not always known: then it is marked `unsure`.
 */
async function findCandidates(ctx, pages, { name, sets, records, options, seen, probes, currents, singles, wordingOf, left }) {
  const chosen = ctx.items.filter((x) => options.has(x.id)), found = new Map(), order = inOrder(sets), setOf = (id) => order.find((s) => s.items.some((x) => x.item === id));
  const checked = new Set(seen.captures.keys());
  const keyOfFound = (kind, item, what) => hashJson([name, kind, kind === 'side-effect' ? '' : item, what]);
  const add = (kind, items, at, spot, what, evidence, unsure = false) => {
    const key = keyOfFound(kind, items[0], what);
    if (found.has(key)) found.get(key).spots.push(spot); else found.set(key, { key, like: at.unit ? likeOf(kind, at) : key, items, kind, foundIn: { set: name, ...placed(at) }, evidence, spots: [spot], unsure });
  };
  const docAt = (at) => elementsDoc('recommended', sha256(ctx.base), [seen.captures.get(at)]);

  /** The items whose set or record brings a difference: the shortest list of sets, then records, that shows it ends with them.
   *  A combination set in `first` may bring it before any of them. Null when time is up. */
  const blame = async (at, first, shows) => {
    const rest = [...order.filter((s) => !first.includes(s)), ...[...records].sort((a, b) => a.seq - b.seq)], probe = probes.find((p) => p.id === at.probe);
    const combo = first.findLast((s) => s.items.length > 1);
    let [low, high] = [combo ? 0 : 1, rest.length];
    while (low < high && left() > 0) {
      const middle = Math.floor((low + high) / 2), now = rest.slice(0, middle), part = order.filter((s) => first.includes(s) || now.includes(s)), more = records.filter((r) => now.includes(r)), steps = mergeStateSteps(part, more);
      const place = probe ? probeIn(ctx, { ...probe, expect: [] }, steps) : stateIn(ctx, at, steps), r = await pages.look(applyRecords(composeSets(ctx.base, part), more).text, place);
      if (!r.failed && shows(r)) high = middle; else low = middle + 1;
    }
    const by = low ? rest[low - 1] : combo;
    return low < high ? null : (by?.items?.map((x) => x.item) ?? [by?.item]).filter((id) => id && id !== DOC_ITEM);
  };
  /** What a comparison finds in a page of blame(). Many differences ask about the same few pages. */
  const partly = (at, compare) => {
    const known = new Map();
    return (r) => { if (!known.has(r)) known.set(r, compare(elementsDoc('recommended', sha256(ctx.base), [{ ...placed(at), items: r.items, styles: r.styles }]))); return known.get(r); };
  };
  const closure = (set) => { const out = []; const go = (s) => { for (const id of s.requires) { const n = setOf(id); if (n && n !== s) go(n); } if (!out.includes(s)) out.push(s); }; if (set) go(set); return out; };
  const alike = (list, d) => list.some((o) => o.selector === d.selector && o.property === d.property && o.after === d.after);

  for (const p of seen.places) {
    const at = placeOf(p), probe = probes.find((v) => v.id === p.probe), own = probe ? chosen.filter((x) => (probe.items ?? [probe.owner]).includes(x.id)).map((x) => x.id) : chosen.filter((x) => `${x.screen}:${x.state}` === at).map((x) => x.id);
    const some = own.length ? own : chosen.length ? chosen.map((x) => x.id) : [DOC_ITEM]; // without items only a record of the document can differ
    if (p.error) { add('replay', some, p, at, `${at} ${p.error}`, `${at} 에 들어가지 못함. ${p.error}`); continue; }
    if (p.failed.length) add('interaction', some, p, at, `${at} ${p.failed.join()}`, `확인 조작의 기대와 다름. ${p.failed.join(', ')}`);
    const withCurrent = `${at} current`, current = currents.get(at) ?? null, fresh = current ? freshErrors(p.errors, current.errors) : [];
    if (fresh.length) add('replay', some, p, withCurrent, `${at} ${fresh[0]}`, `새 콘솔 오류. ${fresh[0]}`);
    const combined = docAt(at);
    for (const x of chosen) {
      const spot = `${x.id} ${at}`, single = singles.get(spot);
      if (!single) continue;
      checked.add(spot);
      const compare = (doc) => interactions({ item: x, single, combined: doc, current: current?.doc ?? null });
      const part = partly(p, compare);
      for (const d of compare(combined)) {
        const what = [d.selector, d.property, d.before, d.after];
        const others = found.has(keyOfFound('interaction', x.id, what)) ? [] : await blame(p, closure(setOf(x.id)), (r) => alike(part(r), d));
        add('interaction', [x.id, ...(others ?? []).filter((id) => id !== x.id)], d, spot, what, evidenceOf(d), !others);
      }
    }
    if (currents.has(at)) checked.add(withCurrent);
    if (!current) continue;
    const compare = (doc) => sideEffects({ items: chosen, current: current.doc, combined: doc });
    const part = partly(p, compare);
    for (const d of compare(combined)) {
      const what = [d.selector, d.property, d.before, d.after];
      const items = found.has(keyOfFound('side-effect', '', what)) ? [] : await blame(p, [], (r) => alike(part(r), d));
      add('side-effect', items?.length ? items : some, d, withCurrent, what, evidenceOf(d), !items);
    }
  }
  for (const x of chosen.filter((v) => v.display.final === 'wording')) {
    // The element is found where the wording stands alone, and followed into the set: another item may have put one before it.
    // Words of an option that the user did not choose, or that the user asked to change, are not expected.
    const own = `${x.screen}:${x.state}`, alone = wordingOf(x), meant = options.get(x.id) === wordedOption(ctx.decisions, x.id) && !records.some((r) => r.item === x.id && r.reason === 'user-instruction');
    for (const at of alone ? new Set(x.wording.map((w) => w.at ?? own)) : []) {
      const spot = `${x.id} ${at}`, from = readPages(alone).get(at), [screen, state] = at.split(':');
      if (!seen.captures.has(at) || !from) continue;
      checked.add(spot);
      const to = pairNodes(from, readPages(docAt(at)).get(at));
      for (const w of x.wording.filter((v) => meant && (v.at ?? own) === at)) {
        const was = from.find((n) => n.e.selector === w.selector), now = to.get(was)?.e;
        if ((w.kind === 'text' ? now?.text : now?.attrs[w.kind]) !== w.after || (was.e.visible && !now.visible)) add('interaction', [x.id], { screen, state }, spot, w, `확정한 문구가 보이지 않음. ${w.selector} ${w.after}`);
      }
    }
  }
  return { checked, list: [...found.values()].map((c) => ({ ...c, evidence: c.spots.length > 1 ? `${c.evidence}. 같은 차이가 다른 ${c.spots.length - 1}곳에도 있음` : c.evidence })) };
}

const isText = (v) => typeof v === 'string' && v !== '', textOf = (v) => (typeof v === 'string' ? v : '');
const spotted = (o) => Array.isArray(o.spots) && o.spots.length > 0 && o.spots.every(isText);
/** Whether a row says what it is about, so that it can stand without a candidate of now. */
const isWhole = (o) => Array.isArray(o.items) && o.items.length > 0 && [...o.items, o.kind, o.evidence, o.foundIn?.set, o.foundIn?.screen, o.foundIn?.state].every(isText);
/** What a reader of review.json sees of the parts of `key`, and the verdict in a row. */
const VERDICTS = { idOf: (c) => (isWhole(c) ? hashJson([c.kind, c.items, c.foundIn.set, placeOf(c.foundIn), c.evidence.replace(/\. 같은 차이가 다른 \d+곳에도 있음$/, '')]) : ''), said: (c) => (textOf(c.verdict) || textOf(c.why).trim() ? hashJson([c.verdict ?? '', c.why ?? '', c.resolution ?? '']) : '') };
/** The rows of the reviewer: { of, rest, lost }, those of the candidates in `list`, whole ones of no candidate, and the verdicts that count for nothing. */
function verdictsIn(path, file, list) {
  const old = existsSync(path) ? rowsIn(readJson(path), file) : [], { of, gone, lost } = rowsByQuestion(old, list, VERDICTS);
  const rest = gone.filter(isWhole).map((o) => ({ ...o, ...Object.fromEntries(['verdict', 'why', 'resolution'].map((k) => [k, textOf(o[k])])), foundIn: { ...o.foundIn, probe: o.foundIn.probe ?? null } }));
  return { of, rest, lost: [...lost, ...gone.filter((o) => !isWhole(o) && VERDICTS.said(o)).map((row) => ({ row, why: '항목, 자리, 근거 칸이 빠져 무엇의 판정인지 알 수 없음' }))] };
}

/**
 * Puts candidates before the reviewer in <file> and reads the verdicts back. Returns { conflicts, open, cleared }: the
 * judged ones as conflicts of the contract, what still has to be done, and why verdicts were taken out. A candidate of an
 * earlier run that is not in `list` is solved when an item of it left the set (`held`) or when all its spots were looked
 * at again (`checked(spot)`); one that lost its spots, only when this run skipped nothing (`complete`).
 * Otherwise nobody knows, so it stays: without a verdict it is still open, and a conflict is reported as remaining.
 * An `unsure` candidate keeps the items that an earlier run named for it. Every element stays in the file, but the same
 * difference in elements that look alike (`like`) is told once, and one verdict on any of them holds for all of them.
 */
export function review(ctx, file, list, { checked, held = () => false, solved, complete }) {
  const path = join(ctx.runDir, file), { of, rest, lost } = verdictsIn(path, file, list), open = [], unseen = (o) => (spotted(o) ? o.spots.filter((s) => !checked(s)) : []);
  const merged = list.map(({ unsure, ...c }) => { const was = of.get(c.key) ?? {}; return { ...c, items: unsure && isWhole(was) && !held(was) ? was.items : c.items, spots: [...new Set([...c.spots, ...unseen(was)])], verdict: textOf(was.verdict), why: textOf(was.why), resolution: textOf(was.resolution), gone: false }; });
  const stays = rest.filter((o) => (!o.gone || o.resolution === 'held') && !held(o) && (spotted(o) ? unseen(o).length > 0 : !complete));
  const gone = rest.filter((o) => o.verdict === 'conflict' && !stays.includes(o)).map((o) => ({ ...o, gone: true, resolution: !['', 'remaining', 'held'].includes(o.resolution) ? o.resolution : held(o) ? 'held' : solved }));
  const groups = new Map(), judged = (c) => ['intended', 'conflict'].includes(c.verdict) && filledIn(c.why) !== '';
  for (const c of [...merged, ...stays]) { const k = hashJson([c.like ?? c.key ?? VERDICTS.idOf(c), c.items, c.foundIn.set]); groups.set(k, [...(groups.get(k) ?? []), c]); }
  for (const list of groups.values()) {
    const given = new Map(list.filter(judged).map(({ verdict, why, resolution }) => [`${verdict} ${resolution}`, { verdict, why, resolution }]));
    if (given.size === 1) for (const c of list) if (!c.verdict && !c.why.trim()) Object.assign(c, [...given.values()][0]);
  }
  writeJson(path, { schemaVersion: 1, candidates: [...merged, ...stays.map((o) => ({ ...o, gone: false, resolution: o.resolution === 'held' ? '' : o.resolution })), ...gone] });
  for (const list of groups.values()) {
    const tell = (some, line) => { if (some.length) open.push(`${line(some[0])}${some.length > 1 ? `. 모양이 같은 요소 ${some.length - 1}개도 같음` : ''}`); };
    tell(list.filter((c) => !judged(c)), (c) => `판정할 차이: ${c.kind} ${c.items.join(', ')} ${placeOf(c.foundIn)} ${c.evidence}${c.verdict ? `. why 에 까닭이 없음. ${NO_REASON}` : ''}`);
    tell(list.filter((c) => judged(c) && c.verdict === 'conflict' && c.resolution !== 'remaining' && merged.includes(c)), (c) => `충돌이 남음: ${c.items.join(', ')} ${placeOf(c.foundIn)} ${c.evidence}`);
  }
  const record = ({ items, kind, foundIn, evidence, verdict, why, resolution }) => ({ items, kind, foundIn, evidence, verdict, why, resolution: verdict === 'conflict' ? resolution : '' });
  return { conflicts: open.length ? [] : [...merged, ...stays.map((c) => ({ ...c, resolution: 'remaining' })), ...gone].map(record), open,
    cleared: tellRows(file, [...goneRows(rest.filter((o) => !stays.includes(o) && o.verdict !== 'conflict' && VERDICTS.said(o))), ...lost], (o) => `${isWhole(o) ? `${o.items.join(', ')} ${placeOf(o.foundIn)} ` : ''}${textOf(o.evidence) || textOf(o.why) || '내용 없음'}`) };
}

/**
 * Measurements of the current page (`currents` by place, null where it cannot go) and of each item alone (`singles` by
 * item and place). Missing ones are taken now. Those of cross probes are kept for the next run of the same page and steps.
 */
async function baselines(ctx, pages, { options, probes, stateList, left }) {
  const work = readWork(ctx.runDir), read = (file) => { const f = join(ctx.runDir, file); return existsSync(f) ? readJson(f) : null; }, singles = new Map(), currents = new Map(), untested = new Map();
  const singleFile = (x) => `previews/elements/single-${x.id}.json`;
  ctx.index ??= readJson(join(ctx.runDir, 'shots', 'cur', 'index.json'));
  for (const s of stateList) {
    const at = placeOf({ ...s, probe: null }), doc = only(ctx.elements, at);
    if (doc) currents.set(at, { doc, errors: ctx.index.states.find((x) => x.screen === s.screen && x.key === s.state)?.errors ?? [] });
  }
  const chosen = ctx.items.filter((x) => options.has(x.id));
  for (const x of chosen) {
    const set = setFor(ctx.sets, x.id, options.get(x.id));
    if (!set) continue;
    const r = work.results[slot({ item: x.id, option: options.get(x.id) })], entry = ctx.previews?.entries.find((e) => e.kind !== 'combined' && e.items[0] === x.id && e.option === options.get(x.id));
    const isPick = targetsOf(ctx.decisions).get(x.id).decision.pick === options.get(x.id), own = work.ids[slot({ item: x.id, option: options.get(x.id) })], prefix = isPick || !own ? '' : `${own}-`;
    const put = (doc) => { if (doc) for (const at of new Set(doc.items.map(placeOf))) singles.set(`${x.id} ${at}`, only(doc, at)); }, file = singleFile(x);
    if (isPick && !existsSync(join(ctx.runDir, file)) && r?.status !== 'missing' && left() > 0) work.results[slot({ item: x.id, option: options.get(x.id) })] = { ...await makeItem(ctx, pages, { set, item: x.id, option: options.get(x.id) }, { id: idFor(work, slot({ item: x.id, option: options.get(x.id) })), drawn: false }), key: '', attempts: 1, final: true };
    if (x.display.final !== 'wording') {
      if (isPick) put(read(file));
      if (entry?.elements) put(read(entry.elements.file));
    }
    for (const p of set.probes) {
      put(read(`previews/elements/${prefix}probe-${p.id}.json`));
      if (!singles.has(`${x.id} ${placeOf({ ...p.from, probe: p.id })}`)) untested.set(p.id, '단독 적용본에서 재생하지 않음');
    }
  }
  const errorsOf = Object.assign({}, ...Object.values(work.results).map((r) => r.probeErrors));
  // Cross probes run on each of their items alone first, and on the current page. One of the items has to pass.
  const bad = [], looks = work.looks ??= {};
  /** A look at a cross probe: { failed, passed, errors, doc }, the one of an earlier run when it is still true, or null when time is up. */
  const look = async (name, set, html, place) => {
    const file = `previews/elements/${name}.json`, key = hashJson([sha256(html), place.steps, place.ready, place.expect, place.viewport, settingsOf(ctx.run)]);
    if (looks[name]?.key !== key || (!looks[name].failed && !existsSync(join(ctx.runDir, file)))) {
      if (left() <= 0) return null;
      const r = await pages.look(html, place);
      looks[name] = { key, failed: Boolean(r.failed), passed: !r.failed && r.expect.every((e) => e.passed), errors: r.errors ?? [], why: r.failed ?? r.expect.filter((e) => !e.passed).map((e) => e.reason).join(', ') };
      if (!r.failed) keep(ctx, file, 'elements', docOf(set, html, [[place, r]]));
    }
    return { ...looks[name], doc: looks[name].failed ? null : read(file) };
  };
  for (const p of probes) {
    const at = placeOf({ ...p.from, probe: p.id }), current = read(`previews/elements/current-probe-${p.id}.json`);
    if (current && !p.items) { currents.set(at, current.items.length ? { doc: current, errors: errorsOf[p.id] ?? [] } : null); continue; }
    const base = await look(`current-cross-${p.id}`, 'current', ctx.base, probeIn(ctx, p));
    if (base) currents.set(at, base.failed ? null : base); else untested.set(p.id, '시간 상한');
    if (!p.items) continue;
    const passed = [], whys = [];
    for (const id of p.items.filter((v) => v !== DOC_ITEM)) {
      const set = setFor(ctx.sets, id, options.get(id));
      if (!set) continue;
      const chain = withNeeds(ctx, set), html = composeSets(ctx.base, chain), r = await look(`probe-${p.id}-${id}`, 'single', html, probeIn(ctx, p, mergeStateSteps(chain)));
      if (!r) untested.set(p.id, '시간 상한');
      passed.push(r?.passed ?? true); // one that was not looked at is not called wrong
      if (r && !r.passed) whys.push(`${id}: ${r.why}`);
      if (r?.doc) singles.set(`${id} ${at}`, r.doc);
    }
    if (passed.length && !passed.includes(true)) bad.push(`교차 조작 ${p.id} 이 어느 단독 적용본에서도 기대를 통과하지 못함. ${whys.join('. ')}. expect 는 관련 항목 하나만 적용한 화면에서도 맞아야 함. 함께 적용할 때만 나오는 것을 expect 에서 빼거나, 한 항목만 적용한 화면에서도 있는 요소로 바꿈. 고칠 곳: ${ctx.cross?.probes.some((v) => v.id === p.id) ? 'previews' : 'modify'}/cross-probes.json`);
  }
  pages.forget();
  writeJson(join(ctx.runDir, WORK), work);
  if (bad.length) throw new PfError(bad.join('\n'));
  return { work, untested, currents, singles, wordingOf: (x) => read(singleFile(x)) };
}

/** Probes of the items of a set: those of their own sets, the combination sets and the cross probes among them. A
 *  record of the approval may expect something else of a probe. */
function probesOf(ctx, sets, options, records) {
  const single = [...options].flatMap(([item, option]) => (setFor(ctx.sets, item, option)?.probes ?? []).map((p) => ({ ...p, owner: item })));
  const combo = sets.filter((s) => s.items.length > 1).flatMap((s) => s.probes.map((p) => ({ ...p, owner: s.items[0].item })));
  const cross = [ctx.cross, ctx.crossLater].filter(Boolean).flatMap((c) => c.probes).filter((p) => p.items.every((id) => id === DOC_ITEM || options.has(id)));
  const changed = new Map(records.flatMap((r) => r.probeChanges.map((c) => [c.id, c.expect])));
  return [...cross, ...combo, ...single].map((p) => ({ ...p, expect: changed.get(p.id) ?? p.expect }));
}

/** Replays one set of items everywhere and finds what does not fit. Shared by the recommended and the approved set. */
async function combineSet(ctx, { name, dir, html, sets, records = [], options, stateSteps, left, stdout }) {
  const limits = ctx.run.previewLimits, states = pickStates(ctx.screens, limits.comboStates), probes = pickProbes(probesOf(ctx, sets, options, records), { screens: ctx.screens, limit: limits.comboProbes });
  return inBrowser(ctx.run, async (pages, browser) => {
    const base = await baselines(ctx, pages, { options, probes: probes.chosen, stateList: states.chosen, left });
    const seen = await replayAll(ctx, pages, browser, { dir, html, stateSteps, states: states.chosen, probes: probes.chosen, left, stdout });
    const { list, checked } = await findCandidates(ctx, pages, { name, sets, records, options, seen, probes: probes.chosen, left, ...base });
    const done = seen.places.filter((p) => !p.probe && !p.error), failed = seen.places.filter((p) => !p.probe && p.error);
    const probesSkipped = [...probes.skipped, ...seen.probesSkipped];
    for (const [id, reason] of base.untested) if (!probesSkipped.some((p) => p.id === id)) probesSkipped.push({ id, reason });
    return { list, checked, seen, work: base.work, replayed: done.map(placeOf), combination: { items: [...options].map(([item, option]) => ({ item, option })), setSha256: hashSets(sets), statesChecked: done.length, statesSkipped: [...states.skipped, ...seen.statesSkipped, ...failed.map(({ screen, state }) => ({ screen, state }))],
      probesChecked: seen.places.filter((p) => p.probe).length, probesSkipped, rounds: 1, combinedOmitted: [] } };
  });
}
const skippedNothing = ({ combination: c }) => !c.statesSkipped.length && !c.probesSkipped.length;
const elementsOfSet = (set, html, seen) => elementsDoc(set, sha256(html), [...seen.captures.values()], seen.unstable);

// ---------- preview combine --set recommended ----------

async function combineRecommended({ runDir, stdout, stderr }) {
  const ctx = material(runDir, [...PROPOSAL, 'previews.json', 'shots/cur/index.json']), { run } = ctx, limits = run.previewLimits, say = (s) => stdout.write(`${s}\n`);
  const stop = (lines, note = null) => { if (note) failPhase(runDir, 'proposal', note); stderr.write(`${lines.join('\n')}\n`); return 1; };
  beforeAnswer(run);
  dropOldProbes(ctx);
  if (run.phases.previews.status !== 'done') throw new PfError('preview build 를 먼저 끝내야 함');
  ctx.currentSha = hashPath(join(runDir, 'shots', 'cur'));
  if (!ctx.cross) throw new PfError('previews/cross-probes.json 이 없음. preview candidates 를 먼저 실행', 2);
  const before = ctx.previews.entries.filter((e) => e.kind !== 'combined' && e.status !== 'combined-only');
  saveDecisions(ctx, settleActions({ items: ctx.items, decisions: ctx.decisions, entries: before }));
  const options = new Map(recommendedOf(ctx.decisions).map((x) => [x.item, x.option])), sets = chooseSets(ctx.sets, recommendedOf(ctx.decisions));
  const { results } = readWork(runDir), stale = [...options].filter(([item, option]) => { const r = results[slot({ item, option })], own = setFor(ctx.sets, item, option); return r?.changes.length && own && !r.changes.includes(hashJson(own)); });
  if (stale.length) return stop([`시안을 만든 뒤 변경 묶음이 바뀐 항목: ${stale.map(([id]) => id).join(', ')}. preview build 를 다시 실행`]);
  const clashes = findOverlaps(ctx.base, sets);
  if (clashes.length) return stop(clashes.map((c) => `조합 묶음이 필요함. 바뀌는 구간이 겹침: ${c.items.join(', ')}`));
  const html = composeSets(ctx.base, sets), stateSteps = mergeStateSteps(sets), overlay = checkOverlay(ctx.base, html);
  const refused = [...overlay.failures.map((f) => `${f.line}행 ${f.message}`), ...pageProblems(ctx.base, html, sets)];
  if (refused.length) return stop(refused.map((p) => `실패: ${p}`));
  const names = unjudged(ctx, sets, [], 'previews');
  if (names.length) return stop(askFor(names, 'previews'));

  const { left } = openPhase(ctx, 'proposal', ['base.html', 'screen-plan.json', 'elements.json', 'items.json'], limits.comboMinutes, ['items.json', 'decisions-2.json', 'previews.json', 'previews/changes', 'copy.json']);
  return isolated(ctx, async () => {
    const setSha256 = hashSets(sets), metrics = run.phases.proposal.metrics ?? {}, rounds = metrics.setSha256 === setSha256 ? metrics.rounds : (metrics.rounds ?? 0) + 1;
    recordMetrics(runDir, 'proposal', { setSha256, rounds });
    const r = await combineSet(ctx, { name: 'recommended', dir: 'previews/combination', html, sets, options, stateSteps, left, stdout });
    if (options.size && !r.replayed.length) return stop(['권고 조합을 어느 상태에서도 재생하지 못함. 모음 시안이 지금의 권고와 다름. 다시 실행하면 새 시간으로 이어감'], '조합 점검의 시간 상한 또는 재생 실패');
    const other = await alternativeCandidates(ctx, { options, left }), list = [...r.list, ...other.list];
    const { conflicts, open, cleared } = review(ctx, 'previews/review.json', list, { complete: skippedNothing(r) && !other.skipped.size, checked: (spot) => r.checked.has(spot) || (spot.startsWith('alternative ') && !other.skipped.has(spot)), held: (c) => c.foundIn.set === 'recommended' && !c.items.every((id) => options.has(id)), solved: 'combo-change' });
    stdout.write(cleared);
    recordMetrics(runDir, 'proposal', { candidates: list.length, statesSkipped: r.combination.statesSkipped.length, probesSkipped: r.combination.probesSkipped.length });
    if (open.length) return stop([...open, 'previews/review.json 에 verdict, why, resolution 을 적고 다시 실행. 모양이 같은 요소는 하나만 적으면 됨. 충돌은 조합 묶음을 쓰거나 결정의 targets 를 hold(conflict) 로 바꾼 뒤 다시 실행하고, 더 고치지 못하면 resolution 을 remaining 으로 적음']);
    // The draft shows these reasons, and step 11 carries them into the reports.
    const inside = conflicts.filter((c) => ['', 'remaining'].includes(c.resolution) && insideWords(c.why).length).map((c) => `까닭에 내부 말이 있음(${insideWords(c.why).join(', ')}): ${c.items.join(', ')} ${c.evidence}`);
    if (inside.length) return stop([...inside, '사용자에게 그대로 보이므로 previews/review.json 의 why 를 화면의 말로 고치고 다시 실행']);
    return present(ctx, { r, before, html, sets, options, conflicts, rounds, stdout, say, stop });
  });
}

/** Makes the pictures of the whole set and links the items without a picture of their own. */
async function present(ctx, { r, before, html, sets, options, conflicts, rounds, stdout, say, stop }) {
  const limits = ctx.run.previewLimits, { work } = r, visual = ctx.items.filter((x) => options.has(x.id) && x.display.final === 'visual'), idOf = (key) => idFor(work, key);
  const targets = targetsOf(ctx.decisions), pickOf = (id) => targets.get(id).decision.pick;
  const unseen = ctx.items.filter((x) => x.display.final === 'visual' && targets.get(x.id).defaultAction !== 'none' && !before.some((e) => e.items[0] === x.id && e.option === pickOf(x.id))).map((x) => x.id);
  // A picture of the set can stand for an item only when its change shows in the state of the item, not after a probe or elsewhere.
  const linked = unseen.filter((id) => { const x = ctx.items.find((v) => v.id === id), r = work.results[slot({ item: id, option: pickOf(id) })]; return options.has(id) && r?.status === 'ready' && placeOf(r.place) === `${x.screen}:${x.state}` && work.pending.some((p) => p.item === id && p.option === pickOf(id)); });
  const drawn = before.filter((e) => e.status === 'ready').length, picked = pickCombined({ items: visual, linked, screens: ctx.screens, replayed: r.replayed, limit: Math.min(limits.combined, limits.total - drawn) });
  const everyone = [...options.keys()], held = [...targets].filter(([, t]) => t.defaultAction === 'hold').map(([id]) => id), entries = [...before];
  const changesSha256 = sets.map(hashJson), showing = new Map(); // item: the picture of the set that shows its change
  const covered = new Map(); // place: what lies under other elements in the set and in the current page
  if (picked.chosen.length) await inBrowser(ctx.run, async (pages) => {
    const steps = mergeStateSteps(sets), under = async (page, place) => (await pages.look(page, place, { picture: true })).covered ?? [];
    for (const at of picked.chosen) covered.set(placeOf(at), { now: await under(html, stateIn(ctx, at, steps)), current: await under(ctx.base, stateIn(ctx, at)) });
  });
  for (const at of picked.chosen) {
    const p = r.seen.places.find((x) => !x.probe && x.screen === at.screen && x.state === at.state), id = idOf(`combined:${at.screen}:${at.state}`), cur = currentShot(ctx, at.screen, at.state);
    const now = { ...p, ...r.seen.captures.get(placeOf(p)), tiles: p.tiles.map((t) => ({ ...t, png: readFileSync(join(ctx.runDir, t.file)) })) };
    // Only the items of this screen: a selector of another screen may fit something here, and its number is used twice.
    const part = boxesIn(visual.filter((x) => x.screen === at.screen), p, { ...now, covered: covered.get(placeOf(p)).now }, { ...cur, ...(only(ctx.elements, placeOf(p)) ?? { items: [], styles: [] }), covered: covered.get(placeOf(p)).current }), changedIn = (boxes) => boxes.length > 0 && pixelsChanged(part.currentTile.png, now.tiles[part.tile].png, p.dpr, boxes) > 0;
    for (const item of linked) if (changedIn(part.boxes.filter((b) => b.item === item && b.side === 'preview'))) showing.set(item, id);
    entries.push({ id, kind: 'combined', label: '시안', items: everyone, withDependencies: [], option: null, ...at, probe: null, viewport: viewportOf(ctx, at.screen).id, heldItems: ctx.items.filter((x) => held.includes(x.id) && x.screen === at.screen && x.state === at.state).map((x) => x.id),
      changesSha256, stepsSha256: p.steps, current: { file: part.currentTile.file, sha256: sha256(part.currentTile.png) }, preview: picture(ctx, `previews/img/${id}.png`, now.tiles[part.tile].png), ...yOf(now.tiles[part.tile]),
      elements: keep(ctx, `previews/elements/${id}.json`, 'elements', elementsDoc('recommended', sha256(html), [r.seen.captures.get(placeOf(p))], r.seen.unstable.filter((u) => u.screen === at.screen && u.state === at.state))),
      boxes: part.boxes, checks: { changedInBox: changedIn(part.boxes), newConsoleErrors: freshErrors(p.errors, cur.errors ?? []).length, clipped: [], overflow: [], copyMatches: true }, status: 'ready', linkedPreviewId: null, missingReason: '', attempts: 1, elapsedMs: 0 });
  }

  // An item without a picture of its own is linked, or gets one after all when no picture of the set shows it.
  const alone = [];
  for (const id of unseen) {
    const option = pickOf(id), to = entries.find((e) => e.id === showing.get(id));
    if (to) entries.push({ ...entryOf(ctx, work, { item: id, option }, 'single'), current: to.current, preview: null, boxes: [], checks: null, elements: to.elements, status: 'combined-only', linkedPreviewId: to.id, missingReason: 'limit' });
    else alone.push({ item: id, option, set: setFor(ctx.sets, id, option) });
  }
  if (alone.length) await inBrowser(ctx.run, async (pages) => {
    for (const j of alone) {
      const x = ctx.items.find((v) => v.id === j.item), full = entries.filter((e) => e.status === 'ready').length >= limits.total;
      if (!full && j.set) work.results[slot(j)] = { ...await makeItem(ctx, pages, j, { id: idOf(slot(j)), drawn: true }), key: `${keyOf(ctx, j)} ${j.set.probes.map(() => true).join()}`, attempts: 1, final: true };
      else Object.assign(work.results[slot(j)] ??= { needs: [], changes: [], boxes: [], checks: null, elapsedMs: 0, attempts: 0, preview: null, current: null, elements: null }, { status: 'missing', ...(j.set ? { reason: 'limit', detail: '장수 상한' } : UNWRITTEN) });
      if (work.results[slot(j)].status === 'wording') { x.display = { ...work.results[slot(j)].display }; continue; } // build had no time to see that
      entries.push(entryOf(ctx, work, j, 'single'));
    }
    saveItems(ctx);
  });
  writeJson(join(ctx.runDir, WORK), work);
  const lost = entries.filter((e) => e.status === 'missing' && options.get(e.items[0]) === e.option);
  if (lost.length) { // the set changes, so the pictures of it are not true any more
    savePreviews(ctx, { entries: entries.filter((e) => e.kind !== 'combined' && e.status !== 'combined-only') });
    saveDecisions(ctx, linkPreviews(settleActions({ items: ctx.items, decisions: ctx.decisions, entries }), entries.filter((e) => e.kind !== 'combined' && e.status !== 'combined-only')));
    return stop([`시안을 만들지 못해 보류로 바꾼 항목: ${lost.map((e) => e.items[0]).join(', ')}. preview combine 을 다시 실행`]);
  }
  keep(ctx, 'previews/elements/combination.json', 'elements', elementsOfSet('recommended', html, r.seen));
  savePreviews(ctx, { entries, conflicts, combination: { ...r.combination, rounds, combinedOmitted: picked.omitted } });
  saveDecisions(ctx, linkPreviews(ctx.decisions, entries));
  work.combined = stampOf(ctx, entries);
  writeJson(join(ctx.runDir, WORK), work);
  say(`권고 조합 점검: 상태 ${r.combination.statesChecked}개, 확인 조작 ${r.combination.probesChecked}건, 모음 시안 ${picked.chosen.length}장, 남은 충돌 ${conflicts.filter((c) => c.resolution === 'remaining').length}건`);
  stdout.write(uncheckedLine(r.combination));
  if (picked.omitted.length) say(`모음 시안 없음: ${picked.omitted.map((o) => `${o.screen}:${o.state}(${o.reason === 'limit' ? '상한' : '재생하지 못함'})`).join(', ')}`);
  tellLook(ctx, say);
  return 0;
}

/**
 * Puts each alternative with a preview into the recommended set and looks at its own places only. Returns { list,
 * skipped } like findCandidates, `skipped` being the spots that were not looked at.
 */
async function alternativeCandidates(ctx, { options, left }) {
  const out = [], skipped = new Set(), list = ctx.previews.entries.filter((e) => e.kind === 'alternative' && e.status === 'ready');
  if (!list.length) return { list: out, skipped };
  await inBrowser(ctx.run, async (pages) => {
    for (const e of list) {
      const item = e.items[0], banned = new Set(targetsOf(ctx.decisions).get(item).decision.options.find((o) => o.id === e.option).incompatibleWith.filter((x) => options.get(x.item) === x.option).map((x) => x.item));
      const x = ctx.items.find((v) => v.id === item), chosen = new Map([...options, [item, e.option]]), at = placed(e);
      for (let again = true; again;) { again = false; for (const id of [...chosen.keys()]) if (banned.has(id) || ctx.items.find((v) => v.id === id).dependsOn.some((d) => !chosen.has(d))) { chosen.delete(id); again = true; banned.delete(id); } }
      const probes = setFor(ctx.sets, item, e.option).probes, spotOf = (place) => `alternative ${item} ${e.option} ${placeOf(place)}`;
      const add = (kind, items, foundIn, evidence) => out.push({ key: hashJson(['alternative', kind, item, e.option, items, evidence]), items, kind, foundIn: { set: 'alternative', ...foundIn }, evidence: `${item} 의 안 ${e.option}. ${evidence}`, spots: [kind === 'overlap' ? `alternative ${item} ${e.option}` : spotOf(foundIn)] });
      let html, stateSteps;
      try {
        const sets = chooseSets(ctx.sets, [...chosen].map(([id, option]) => ({ item: id, option })));
        html = composeSets(ctx.base, sets);
        stateSteps = mergeStateSteps(sets);
      } catch (error) {
        if (!(error instanceof PfError)) throw error;
        add('overlap', [...new Set([item, ...(error.items ?? [])])], at, error.message);
        for (const place of [at, ...probes.map((p) => ({ ...p.from, probe: p.id }))]) skipped.add(spotOf(place));
        continue;
      }
      const file = (name) => join(ctx.runDir, 'previews', 'elements', name);
      const checks = [[e.probe ? null : stateIn(ctx, e, stateSteps), file(`${e.id}.json`)], ...probes.map((p) => [probeIn(ctx, p, stateSteps), file(`${e.id}-probe-${p.id}.json`)])];
      for (const [place, single] of checks) {
        if (!place) continue;
        if (left() <= 0 || !existsSync(single)) { skipped.add(spotOf(place)); continue; }
        const r = await pages.look(html, place), found = placed(place);
        if (r.failed) { add('replay', [item], found, r.failed); continue; }
        for (const w of r.expect.filter((v) => !v.passed)) add('interaction', [item], found, w.reason);
        for (const d of interactions({ item: x, single: readJson(single), combined: docOf('recommended', html, [[place, r]]) })) add('interaction', [item], found, evidenceOf(d));
      }
    }
  });
  return { list: out, skipped };
}

// ---------- preview combine --set approved ----------

const SHOTS = 'modify/approved-shots';
async function combineApproved({ runDir, stdout, stderr }) {
  const ctx = material(runDir, [...PROPOSAL, 'previews.json', 'approval-2.json', 'shots/cur/index.json']), { run } = ctx;
  dropOldProbes(ctx);
  const { approvedItems, sets, records } = approvedSets(ctx), page = rebuild({ base: readFileSync(join(runDir, 'base.html')), sets, records }), states = ctx.docs.get('status.json')?.value?.items ?? {};
  // An item that nobody could build is `unresolved` in status.json. It stops nothing, and without a trace in the page it is not checked.
  const waiting = approvedItems.filter((a) => a.requiredReasons.some((why) => !records.some((r) => r.item === a.item && r.reason === why))), late = waiting.filter((a) => states[a.item]?.status !== 'unresolved');
  if (late.length) throw new PfError(`승인 내용 기록을 먼저 써야 하는 항목: ${late.map((a) => a.item).join(', ')}`);
  const options = new Map(approvedItems.filter((a) => !waiting.includes(a) || a.appliedBy !== 'supplement' || records.some((r) => r.item === a.item)).map((a) => [a.item, a.option]));
  const overlay = checkOverlay(ctx.base, page.text);
  const refused = [...overlay.failures.map((f) => `${f.line}행 ${f.message}`), ...recordProblems({ base: ctx.base, sets, records })];
  if (refused.length) { stderr.write(`${refused.map((p) => `실패: ${p}`).join('\n')}\n`); return 1; }
  const finish = (conflicts, combination, elements) => {
    keep(ctx, 'modify/approved-elements.json', 'elements', elements);
    keep(ctx, 'modify/approved-check.json', 'approved-check', { schemaVersion: 1, conflicts, combination });
    stdout.write(`승인 조합 점검: 상태 ${combination.statesChecked}개, 확인 조작 ${combination.probesChecked}건, 남은 충돌 ${conflicts.filter((c) => c.resolution === 'remaining').length}건\n${uncheckedLine(combination)}`);
    return 0;
  };
  return isolated(ctx, async () => {
    const c = ctx.previews.combination, from = join(runDir, 'previews', 'combination'), later = ctx.crossLater?.probes.length;
    // The same set and at most a new document title: the check of the recommended set holds.
    if (c && c.setSha256 === page.setSha256 && records.every((r) => r.reason === 'document') && !later && existsSync(from)) {
      const doc = readJson(join(runDir, 'previews', 'elements', 'combination.json')), at = join(runDir, SHOTS);
      removeTree(at);
      mkdirSync(at, { recursive: true });
      for (const f of readdirSync(from)) copyFileSync(join(from, f), join(at, f));
      return finish(ctx.previews.conflicts, c, { ...doc, source: { set: 'approved', sha256: page.sha256 } });
    }
    const names = unjudged(ctx, sets, records, 'modify');
    if (names.length) { stderr.write(`${askFor(names, 'modify').join('\n')}\n`); return 1; }
    const running = run.phases.modify.status === 'running', end = performance.now() + run.previewLimits.finalMinutes * 60000 - (running ? phaseElapsed(runDir, 'modify') : 0);
    const r = await combineSet(ctx, { name: 'approved', dir: SHOTS, html: page.text, sets, records, options, stateSteps: page.stateSteps, left: () => end - performance.now(), stdout }), { conflicts, open, cleared } = review(ctx, 'modify/review.json', r.list, { complete: skippedNothing(r), checked: (spot) => r.checked.has(spot), held: (c) => !c.items.every((id) => options.has(id)), solved: 'supplement' });
    stdout.write(cleared);
    if (open.length) { stderr.write(`${open.join('\n')}\nmodify/review.json 에 verdict, why, resolution 을 적고 다시 실행. 모양이 같은 요소는 하나만 적으면 됨. 충돌은 보완 기록 conflict 로 한 번 고치고, 더 고치지 못하면 resolution 을 remaining 으로 적음\n`); return 1; }
    if (!r.replayed.length) { stderr.write('승인 조합을 어느 상태에서도 재생하지 못함. 시간 상한 또는 재생 실패. 다시 실행하면 새 시간으로 이어감\n'); return 1; }
    return finish(conflicts, { ...r.combination, setSha256: page.setSha256 }, elementsOfSet('approved', page.text, r.seen));
  });
}

// ---------- preview status ----------

function status({ runDir, stdout }) {
  const run = readRun(runDir), limits = run.previewLimits, file = join(runDir, 'previews.json'), say = (s) => stdout.write(`${s}\n`), minutes = (ms) => `${Math.round(ms / 6000) / 10}분`;
  for (const [name, limit] of [['previews', limits.minutes], ['proposal', limits.comboMinutes]]) {
    const p = run.phases[name], m = p.metrics ?? {};
    say(`${name}: ${p.status}, ${minutes(phaseElapsed(runDir, name))} / ${limit}분, 누적 ${minutes(p.totalElapsedMs ?? 0)}${p.note ? `. ${p.note}` : ''}`);
    const numbers = Object.entries(m).filter(([, v]) => typeof v === 'number');
    if (numbers.length) say(`  ${numbers.map(([k, v]) => `${k} ${v}`).join(', ')}`);
  }
  if (!existsSync(file)) { say('시안 없음. preview build 를 실행'); return 0; }
  const { entries, counts, conflicts, combination: c } = readJson(file), ready = (kind) => entries.filter((e) => e.kind === kind && e.status === 'ready');
  say(`개별 시안 ${ready('single').length} / ${limits.single}장, 모음 시안 ${ready('combined').length} / ${limits.combined}장, 대안 시안 ${ready('alternative').length} / ${limits.alternative}장, 전체 ${counts.ready} / ${limits.total}장`);
  const times = entries.map((e) => e.elapsedMs).filter(Boolean);
  if (times.length) say(`한 건의 평균 시간 ${Math.round(times.reduce((a, b) => a + b, 0) / times.length / 100) / 10}초`);
  const missing = entries.filter((e) => e.status === 'missing');
  say(`시안 없음 ${missing.length}건${missing.length ? `: ${missing.map((e) => `${e.items[0]} ${e.missingReason}`).join(', ')}` : ''}. 모음 시안에 연결 ${counts.combinedOnly}건, 화면 변화 없음 ${counts.noVisibleChange}건`);
  if (c) say(`조합 점검: 상태 ${c.statesChecked}개(미점검 ${c.statesSkipped.length}), 확인 조작 ${c.probesChecked}건(미점검 ${c.probesSkipped.length}), 충돌 후보 ${conflicts.length}건, 남은 충돌 ${conflicts.filter((x) => x.resolution === 'remaining').length}건`);
  return 0;
}

// ---------- commands ----------

const command = (usage, options, work, args = 0) => ({
  usage: `${usage}[--run <실행 폴더>]`, options: { run: { type: 'string' }, ...options },
  async run(c) {
    if (c.positionals.length > args) throw new PfError(`모르는 인자: ${c.positionals.slice(args).join(' ')}`, 2);
    if (c.positionals.length < args) throw new PfError('변경 묶음 파일을 지정', 2);
    return work({ ...c, runDir: resolveRun(c) });
  },
});
export const commands = {
  'preview check': command('<변경 묶음> ', {}, (c) => check({ ...c, file: resolve(c.cwd, c.positionals[0]) }), 1),
  'preview build': command('', {}, build),
  'preview candidates': command('', {}, candidates),
  'preview combine': command('--set <recommended|approved> ', { set: { type: 'string' } }, (c) => {
    if (!['recommended', 'approved'].includes(c.options.set)) throw new PfError('--set 은 recommended 또는 approved', 2);
    return c.options.set === 'approved' ? combineApproved(c) : combineRecommended(c);
  }),
  'preview status': command('', {}, status),
};
