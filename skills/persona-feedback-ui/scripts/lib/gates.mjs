// gates.mjs: the last check of a run. pf.mjs verify-run repeats it for a finished run and writes nothing; pf.mjs finish
// also writes report.json, which holds what the last message to the user has to say.
//   CHECKS                     the 17 checks in order: { name, reads, from, browser, run(ctx) }
//   runChecks(runDir, say)     [{ name, result: 'passed' | 'failed' | 'not-run' | 'unchecked', problems, notes, unchecked }]; say(line)
//                              gets the result of each check as it ends and, in the slow ones, each state, with the time it took.
//                              `unchecked` is a check that ran and found no place where it could look
//   exitCodeOf(results)        1 when a check failed, else 2 when one was not run, else 0. `unchecked` is told and does not fail
//   closingOf(runDir)          differences, accepted supplements, items without a preview, unchecked places, limits, times
//   observationsOf(runDir)     numbers only; signalsOf(observations) names the unusual ones
// The rules themselves are in the modules that own them. checkRun, draftProblems and reportProblems each cover several
// checks, so SORT gives each of their lines to the check it belongs to; a line that no pattern knows stays with the
// check named after its source and is never lost.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { findBrowser } from '../cdp.mjs';
import { madeLines } from './agent-files.mjs';
import { withBrowser } from './browser-adapter.mjs';
import { briefingProblems } from './build-briefing.mjs';
import { draftProblems } from './build-draft.mjs';
import { mirrorProblems } from './build-mirror.mjs';
import { FILES, TEST_ANSWER, reportProblems } from './build-reports.mjs';
import { DOCUMENTS, reviewsProblems } from './build-reviews.mjs';
import { doSteps } from './capture.mjs';
import { PATH_ONLY, presentedHash, refuseStopped, requireApproval, unseenSet } from './checkpoint.mjs';
import { coverageProblems, reportLines } from './compare.mjs';
import { approvedMaterial, isApproval, modifyProblems, unjudged } from './modify.mjs';
import { unlooked } from './look.mjs';
import { exposures } from './names.mjs';
import { lostMarks } from './preview.mjs';
import { partsOf, pieceOf, sourceLines } from './report-kit.mjs';
import { PfError, assertInputUnchanged, beginPhase, failPhase, finishPhase, hashInputs, hashJson, hashPath, readJson, readRun, resolveRun, writeJson } from './run-state.mjs';
import { checkRun, groupBy, loadRun } from './schema.mjs';
import { serve } from './static-server.mjs';
import { noteToSend } from './to-send.mjs';
import { cappedLines } from './wording.mjs';

const REPORT = 'report.json', MODIFY = 'out/modify.html', TITLE_END = ' (개선안)';
const read = (runDir, file) => readJson(join(runDir, file));

// ---------- which check a problem belongs to ----------

const SOURCES = { contract: (dir) => checkRun(dir, { complete: true }), draft: (dir) => draftProblems(dir), report: (dir) => reportProblems(dir) };
const HOME = { contract: 'contracts', draft: 'preview-label', report: 'reports' };
/** [source, check, pattern]. The first pattern that fits decides. */
const SORT = [
  ['contract', 'open-question', /openQuestion|belowThreshold|확신 미달/],
  ['contract', 'combined-set', /모음 시안의 항목이|점검한 조합의|모음 시안도 빠졌다는|모음 시안 번호는|가리키는 모음 시안|모음 시안에 연결했는데/],
  ['contract', 'wording-before-after', /\.wording|before 가 화면의|문구 요소가 화면에|바꾸기 전과 뒤의|before 는 null/],
  ['contract', 'checkpoints', /^run\.json \$\.checkpoints|^approval-\d|^checkpoint-2\/|두 확인의 답|제시 해시가 다름|sameAsRecommended|권고대로 승인했는데|기본 처리와 다른데/],
  ['contract', 'combination-coverage', /재생한 상태와|재생하지 않은 확인 조작|cross-probes\.json \$|확인 조작이 없음|\$\.probes/],
  ['contract', 'preview-coverage', /^previews\.json(?::| \$\.(?:entries|counts))|시안도 없는 사유도|시안이 없는데 보류가|표시 유형을 확정하지|시안 없이 승인한|의 시안이 없음/],
  ['contract', 'aft-source', /비교한 개선본과 다른 문서|^spec\/\S+ \$.*\.aft/],
  ['contract', 'compare-coverage', /^(?:preview-compare|recheck)\.json|removedRecords|원인 기록|원인으로 적|흔들리는 영역|스스로 인정함|문서 제목용 기록/],
  ['contract', 'modify-rebuild', /^modify\/supplements|보완 기록|승인 내용 기록|거절하거나 보류한|순번이 다름/],
  ['draft', 'open-question', /남은 질문|확신 미달/],
  ['draft', 'wording-before-after', /전후 문구/],
  ['draft', 'combination-coverage', /조합 미점검/],
  ['draft', 'preview-coverage', /시안도 없는 사유도|화면 변화 없음 표시|개별 시안 없음 표시|시안 없음/],
  ['draft', 'combined-set', /모음 시안/],
  ['report', 'aft-source', /에서 찍은 그림이 아님|찍은 뒤 바뀜|시안과 비교한 개선본이/],
];

/** A module that meets a file it cannot use throws. That is a problem of the run, never a pass. */
const reasonOf = (e) => (e instanceof PfError ? e.message : `자료를 읽지 못해 확인하지 못함(${e.message})`);
const attempt = (work) => { try { return { lines: work() }; } catch (e) { return { lines: [], broken: reasonOf(e) }; } };
/** The problems of all sources, and what each could not read. */
function gather(runDir) {
  const found = Object.fromEntries(Object.entries(SOURCES).map(([name, work]) => [name, attempt(() => work(runDir))])), sorted = new Map();
  for (const [source, { lines }] of Object.entries(found)) for (const line of lines) {
    const check = SORT.find(([from, , pattern]) => from === source && pattern.test(line))?.[1] ?? HOME[source];
    sorted.set(check, [...(sorted.get(check) ?? []), line]);
  }
  // A rule is skipped while a file it reads is missing or breaks its contract, so the checks that need the file cannot pass.
  const unusable = new Set(found.contract.lines.map((l) => /^(\S+\.json) \$/.exec(l)?.[1] ?? /^(\S+): 파일이 없음/.exec(l)?.[1]).filter(Boolean));
  return { of: ({ name, from = [], reads = [] }) => [...sorted.get(name) ?? [], ...from.map((s) => found[s].broken).filter(Boolean),
    ...(name === 'contracts' ? [] : reads.filter((f) => unusable.has(f)).map((f) => `${f} 이 없거나 계약에 맞지 않아 모두 확인하지 못함`))] };
}

// ---------- checks on files ----------

const changedFiles = (runDir, list) => list.filter((f) => hashPath(join(runDir, f.file)) !== f.sha256).map((f) => `파일이 없거나 기록과 다름: ${f.file}`);

function inputProblems({ runDir }) {
  const run = readRun(runDir);
  assertInputUnchanged(run);
  return changedFiles(runDir, ['base.html', 'out/mock.html'].map((file) => ({ file, sha256: run.base?.sha256 })));
}

function checkpointProblems({ runDir }) {
  const { checkpoints } = readRun(runDir), out = [];
  if (checkpoints.map((c) => c.n).join() !== '1,2' || checkpoints.some((c) => !c.closedAt)) out.push(`확인 1과 2의 답을 한 번씩 받은 기록이 아님: ${checkpoints.map((c) => c.n).join(', ') || '없음'}`);
  for (const c of checkpoints) if (![0, 1].includes(c.inputFollowUps)) out.push(`확인 ${c.n} 의 추가 입력은 한 번까지임: ${c.inputFollowUps}`);
  requireApproval(runDir, 1);
  const shown = requireApproval(runDir, 2).presentedSha256;
  if (read(runDir, 'checkpoint-2/manifest.json').presentedSha256 !== shown) out.push('제시본의 해시와 승인 기록의 제시 해시가 다름');
  try { if (presentedHash(runDir, 2) !== shown) out.push('확인 2에서 보인 내용이 승인 뒤 바뀜'); } catch (e) { out.push(...e.message.split('\n').filter((l) => /^제시한 파일/.test(l))); }
  return out;
}

const picturesOf = (runDir) => read(runDir, 'previews.json').entries.flatMap((e) => [e.preview, e.elements]).filter(Boolean);

/** A picture of a preview that is listed as something else. The labels on the page are checked by draftProblems. */
function labelProblems({ runDir }) {
  const previews = new Set(read(runDir, 'previews.json').entries.map((e) => e.preview?.sha256));
  return read(runDir, 'checkpoint-2/manifest.json').images.filter((i) => previews.has(i.sha256) && i.label !== '시안').map((i) => `시안의 그림에 시안 표시가 없음: ${i.file}`);
}

/** Names that two approved changes share and nobody judged. */
function candidateProblems({ runDir }) {
  return unjudged(approvedMaterial(runDir)).map((c) => `판정하지 않은 공유 식별자 후보: ${c.token} ${c.writer} ${c.reader}`);
}

/** The captures of the improved page. The pictures inside 01 are checked by reportProblems. */
function sourceProblems({ runDir }) {
  const now = hashPath(join(runDir, MODIFY));
  return ['shots/aft/index.json', 'shots/aft/elements.json'].filter((f) => read(runDir, f).source.sha256 !== now).map((f) => `지금의 ${MODIFY} 에서 찍은 기록이 아님: ${f}`);
}

/** The comparison against the measurements, and report.json against the comparison. */
function compareProblems({ runDir }) {
  const out = coverageProblems(runDir);
  if (!existsSync(join(runDir, REPORT))) return [...out, `${REPORT} 이 없음. finish 를 먼저 실행`];
  const { closing, checks = [] } = read(runDir, REPORT), now = closingOf(runDir);
  now.unchecked.push(...uncheckedIn(checks)); // finish adds these when its checks are done
  for (const line of now.differences) if (!closing?.differences?.includes(line)) out.push(`${REPORT} 에 없는 차이나 뺀 기록: ${line}`);
  for (const [name, value] of Object.entries(now)) if (hashJson(closing?.[name] ?? null) !== hashJson(value)) out.push(`${REPORT} 의 ${name} 가 지금의 실행과 다름. finish 를 다시 실행`);
  return out;
}

const PUBLIC = ['out', 'checkpoint-2', 'run.json', 'previews.json', REPORT];
function privacyProblems({ runDir }) {
  const out = exposures(runDir, PUBLIC, { originals: true }), numbers = (v) => (v && typeof v === 'object' ? Object.values(v).every(numbers) : Number.isFinite(v) || typeof v === 'boolean');
  if (existsSync(join(runDir, REPORT)) && !numbers(read(runDir, REPORT).observations)) out.push(`${REPORT} 의 observations 에 숫자가 아닌 값이 있음`);
  return out;
}

function documentProblems({ runDir }) {
  const wanted = [...DOCUMENTS.map((d) => d.file), 'reviews.html'], there = readdirSync(join(runDir, 'out'));
  return [...wanted.filter((f) => !there.includes(f)).map((f) => `문서가 없음: out/${f}`), ...there.filter((f) => !wanted.includes(f)).map((f) => `정한 문서가 아닌 파일: out/${f}`), ...mirrorProblems(runDir), ...briefingProblems(runDir), ...reviewsProblems(runDir)];
}

// ---------- checks in a browser ----------

const placeOf = (p) => `${p.screen}:${p.state}`;
/** Serves the files one after the other and keeps each server in `servers` at once, so that a file that cannot be read leaves none open. */
async function serveFiles(runDir, files, servers) {
  for (const f of files) servers.push(await serve({ html: readFileSync(join(runDir, f)) }));
  return servers.map((s) => s.url);
}
/** States of the plan with the page they belong to: { screen, state, steps, ready, viewport }, and the texts that a capture has there. */
function placesOf(runDir) {
  const run = readRun(runDir), after = read(runDir, 'after-plan.json').states;
  return read(runDir, 'screen-plan.json').screens.flatMap((s) => s.states.map((x) => {
    const own = after.find((a) => a.screen === s.id && a.key === x.key);
    return { screen: s.id, state: x.key, steps: x.steps, ready: x.ready ?? null, viewport: run.viewports.find((v) => v.id === s.viewport), own: own?.aftSteps.length || own?.aftReady ? { steps: own.aftSteps.length ? own.aftSteps : x.steps, ready: own.aftReady ?? null } : null };
  }));
}
/** Texts of a measured state, without those in an area that changes by itself. */
function textsAt(doc, { screen, state }) {
  const areas = doc.unstable.filter((u) => u.screen === screen && u.state === state).map((u) => u.rect), clear = (r) => !areas.some((a) => r.x < a.x + a.w && a.x < r.x + r.w && r.y < a.y + a.h && a.y < r.y + r.h);
  return doc.items.filter((e) => e.screen === screen && e.state === state && !e.probe && e.visible && e.text && clear(e.rect)).map((e) => ({ selector: e.selector, text: e.text }));
}
/** The elements of `wanted` that the page, or one of its frames, does not show with their text, with what they show now: { selector, now }. */
const absentIn = (page, wanted, frame = null) => page.run(({ list, n }) => {
  const w = n === null ? window : window.frames[n], own = (el) => w.__pf.tidy([...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.data).join(' '));
  return list.map(({ selector, text }) => { const el = w.document.querySelector(selector); return { selector, text, now: el && w.__pf.visible(el) ? own(el) : null }; }).filter((x) => x.now !== x.text).map(({ selector, now }) => ({ selector, now }));
}, { list: wanted, n: frame });

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const secondsSince = (from) => `${((Date.now() - from) / 1000).toFixed(1)}초`;
const TOP = [{ do: 'goto', value: '#' }], MENU = 10, TICK_MS = 1200, GUESS_MS = 1500, LOOK_MS = 60000;
/** What a reader can press on the screen, by selector and name. What the screen `first` has too comes first: a menu stays when the screen changes. Under an open modal dialog nothing can be pressed. */
const pressable = (page, first = []) => page.run((known) => {
  const modal = [...document.querySelectorAll('dialog:modal')].at(-1) ?? document.body, points = (el) => getComputedStyle(el).cursor === 'pointer', stays = (el) => !el.matches(':disabled, [target], [download]') && (el.localName !== 'a' || new URL(el.href, location.href).origin === location.origin);
  const list = [...modal.querySelectorAll('*')].filter((el) => (el.matches('a[href], button, [role=button], [role=tab], [role=menuitem], [onclick]') || (points(el) && !points(el.parentElement))) && __pf.visible(el) && stays(el));
  const found = list.map((el) => ({ do: 'click', selector: __pf.selectorOf(el), name: __pf.nameOf(el) })), shared = (x) => known.some((k) => k.selector === x.selector && k.name === x.name);
  return [...found.filter(shared), ...found.filter((x) => !shared(x))];
}, first);
/**
 * The page as it is now: `all`, its address, its elements, the values in its fields and the size of what is visible, and
 * `set`, each visible element with its attributes and value and without its content, for a class can be all that tells
 * that a button is on. A size that a script wrote into an element, as for a field that grows with its text, shows in the
 * sizes and not in the elements, and an empty class or style is none. So does `display`, as the browser has it: a script
 * that hid a section with display = 'none' shows it with display = 'block', and it had no style before. The copy is in a
 * document of its own, where nothing runs or loads.
 */
const lookOf = (page) => page.run(() => {
  const known = new Map(), fields = [...document.querySelectorAll('input, select, textarea')], own = (el) => el.cloneNode(false).outerHTML, displayOf = (el) => getComputedStyle(el).display;
  const copy = document.implementation.createHTMLDocument('').importNode(document.documentElement, true), sizes = [...document.querySelectorAll('body *')].map((el) => { const { width, height } = el.getBoundingClientRect(); return `${displayOf(el)}${__pf.visible(el) ? ` ${Math.round(width)} ${Math.round(height)}` : ''}`; });
  for (const el of copy.querySelectorAll('[style]')) for (const name of ['width', 'height', 'display']) el.style?.removeProperty(name);
  for (const name of ['class', 'style']) for (const el of copy.querySelectorAll(`[${name}=""]`)) el.removeAttribute(name);
  const copies = [copy, ...copy.querySelectorAll('*')], set = [document.documentElement, ...document.documentElement.querySelectorAll('*')].flatMap((el, i) => (__pf.visible(el) ? [JSON.stringify([__pf.selectorOf(el, known), own(copies[i]), displayOf(el), __pf.valueOf(el), el.checked ?? null])] : []));
  return { all: JSON.stringify([location.href, own(copy), copy.querySelector('body').outerHTML, fields.map((el) => [el.value, el.checked ?? null]), sizes]), set };
});

/** The steps that put the fields a state fills back to the values they have before: a list that is filtered may not show what leads on. */
const undoOf = (page, { steps }) => page.run((list) => list.flatMap((selector) => { const el = document.querySelector(selector), value = el && __pf.valueOf(el); return typeof value === 'string' ? [{ do: 'fill', selector, value }] : []; }), [...new Set(steps.filter((s) => s.do === 'fill').map((s) => s.selector))]);
const isNamed = ({ steps }) => steps.find((s) => s.do !== 'wait')?.do === 'goto';
/** Does steps after a way that is only a guess. When the first element does not come soon, the way was wrong, and the long wait of a step is spared. */
async function doGuessed(page, place) {
  const [s] = place.steps;
  if (!isNamed(place) && ['click', 'tap', 'fill', 'hover', 'press'].includes(s?.do) && s.selector && !await until(() => page.run((q) => __pf.target(q).x !== undefined, s.selector), GUESS_MS)) throw new PfError(`첫 동작을 할 수 없음: ${s.selector}`);
  await doSteps(page, place);
}

/**
 * Leaves a screen of the current page by the steps `out` and those of the other screen, and comes back by the steps
 * `home` and those of the screen, without loading the page again. { left, back, redone, errors, menu, stuck }: whether
 * the screen was left, whether it is there again, how many of its steps that took, the console errors, what can be
 * pressed on the other screen, and why the steps of the screen could not be done a second time.
 * After all steps the texts of the screen and its elements, each as it was, have to be there again. A state that the page
 * has kept is there before that, and its other steps would change it or cannot be done; this counts only when the whole
 * page and its address are as they were at first, nothing more and nothing less. A scrolled or hovered part does not show
 * there.
 * `seen` is kept for all trips of one state: { texts } at first, then the texts that stand still, `page` and `set` as
 * lookOf gives them (no page when it changes by itself), the menu of the screen, `undo`, and `failed`, the pages on which its
 * steps led nowhere, with the reason. The same page gives the same answer, so there the steps are not done again; that
 * can leave a state unchecked, but it never makes a trip count as back.
 */
async function tripOnMock(browser, run, url, here, { out, away, home }, seen) {
  const page = await browser.newPage({ url, viewport: here.viewport, clock: run.clock, seed: run.randomSeed }), stayed = () => page.run(() => window.__pfStayed === true);
  let menu = [], left = false;
  const lost = (stuck) => ({ left, back: false, errors: [], menu, stuck });
  try {
    await page.goto(url);
    seen.undo ??= await undoOf(page, here);
    await doSteps(page, here);
    if (!seen.stands) {
      // what changes by itself cannot tell whether the screen is back
      const gone = await absentIn(page, seen.texts), look = await lookOf(page);
      await sleep(TICK_MS);
      gone.push(...await absentIn(page, seen.texts));
      const later = await lookOf(page);
      Object.assign(seen, { stands: seen.texts.filter((t) => !gone.some((g) => g.selector === t.selector)), page: later.all === look.all ? look.all : null, set: look.set.filter((x) => later.set.includes(x)), first: await pressable(page), failed: new Map() });
    }
    const kept = async (rest) => !rest.some((s) => ['scroll', 'hover'].includes(s.do)) && await stayed() && (await lookOf(page)).all === seen.page;
    const again = async () => { const { set } = await lookOf(page); return await stayed() && !(await absentIn(page, seen.stands)).length && seen.set.every((x) => set.includes(x)); };
    await page.run(() => { window.__pfStayed = true; });
    await doGuessed(page, { steps: out });
    await doGuessed(page, away);
    left = await stayed() && (await absentIn(page, seen.stands)).length > 0;
    if (!left) return lost();
    menu = await pressable(page, seen.first);
    await doGuessed(page, { steps: home });
    const at = hashJson(await page.run(() => [location.href, document.documentElement.outerHTML, [...document.querySelectorAll('input, select, textarea')].map((e) => [e.value, e.checked ?? null]), { ...localStorage }, { ...sessionStorage }]));
    if (seen.failed.has(at)) return lost(seen.failed.get(at));
    const all = here.steps.length;
    let redone = 0, back = false;
    try {
      while (redone < all && !(back = await kept(here.steps.slice(redone)))) { await (redone ? doSteps : doGuessed)(page, { steps: [here.steps[redone]] }); redone += 1; }
      if (!back) await doSteps(page, { steps: [], ready: here.ready });
    } catch (e) {
      if (!(e instanceof PfError)) throw e;
      const why = e.message.replace(/^1번째/, `${redone + 1}번째`); // the steps are done one by one
      seen.failed.set(at, why);
      return lost(why);
    }
    back ||= await again();
    if (!back) seen.failed.set(at, undefined);
    return { ...lost(), back, redone, errors: back ? [...page.errors] : [] };
  } catch (e) { if (!(e instanceof PfError)) throw e; return lost(); } finally { await page.close(); }
}
/**
 * How the current page leaves a screen and shows it again: { out, away, home, redone, errors }, or { why } when it does
 * not. Steps that start with an address work from everywhere, so when they fail the second time, as after an order that
 * is already placed, only another screen to come from can help. Other steps begin on the start screen, for the other
 * screen too, so its address without a hash and then the menu are tried. `known` are ways that worked before; they come
 * first, because a wrong way costs time. Each entry of the menu is first pressed alone, with the start screen to go to: that
 * is the shortest way to see whether it leaves the screen, as the button that closes a dialog does.
 */
async function wayBack(browser, run, url, here, others, texts, known) {
  if (!others.length) return { why: '다녀올 다른 화면이 없음' };
  const end = Date.now() + LOOK_MS, seen = { texts }, named = isNamed(here), entries = (menu) => menu.slice(0, MENU).map((m) => [m]);
  const ways = [...known, [], ...(known.includes(TOP) ? [] : [TOP])], from = others.filter((p) => !isNamed(p)), left = new Set();
  const pairs = (outs, places) => outs.flatMap((out) => places.map((away) => ({ away, out }))), isStart = (p) => !p.steps.length;
  let why = null;
  // one way to all other screens before the next way; both lists grow while they are gone through
  const exits = [...others.map((away) => ({ away, out: isNamed(away) ? [] : ways[0] })), ...pairs(ways.slice(1), from)];
  for (const { away, out } of exits) {
    // a way that worked for another state may begin with a button that is not here; without steps nothing is left
    if (left.has(away) || ![...out, ...away.steps].length || (out[0]?.do === 'click' && seen.first && !seen.first.some((x) => x.selector === out[0].selector))) continue;
    const homes = named ? [[]] : ways.filter((w) => w.length || here.steps.length);
    let menu = named;
    for (const home of homes) {
      if (Date.now() > end) return { why: why ?? `원본에서 이 상태로 돌아오는 동작을 ${LOOK_MS / 1000}초 안에 찾지 못함` };
      const looked = Boolean(seen.first), trip = await tripOnMock(browser, run, url, here, { out, away, home }, seen);
      if (trip.back) return { out, away, home, redone: trip.redone, errors: trip.errors };
      if (!looked && seen.first) exits.push(...pairs(seen.undo.length ? [seen.undo] : [], from), ...pairs(entries(seen.first), from.filter(isStart)), ...pairs(entries(seen.first), from.filter((p) => !isStart(p))));
      if (!trip.left) break;
      left.add(away);
      if (named && trip.stuck) why = `원본에서 다른 화면에 다녀온 뒤 같은 동작을 다시 할 수 없음. ${trip.stuck}`;
      if (!menu && trip.menu.length) { menu = true; homes.push(...entries(trip.menu)); }
    }
  }
  return { why: why ?? '원본에서 다른 화면에 다녀와 이 상태로 돌아오는 동작을 찾지 못함' };
}
/** The title of the improved page in a state that nobody could leave and enter again. */
async function titleIn(browser, run, url, here) {
  const page = await browser.newPage({ url, viewport: here.viewport, clock: run.clock, seed: run.randomSeed });
  try { await page.goto(url); await doSteps(page, here); return await page.run(() => document.title); } finally { await page.close(); }
}

const titleProblem = (here, title) => (title.endsWith(TITLE_END) ? [] : [`${placeOf(here)} 에서 문서 제목이 '${TITLE_END.trim()}' 으로 끝나지 않음: ${title}`]);
/** What is wrong with the title in a state whose marks are not looked at again. */
async function titleProblemsIn(browser, run, url, here) {
  try { return titleProblem(here, await titleIn(browser, run, url, here)); } catch (e) { if (!(e instanceof PfError)) throw e; return [`${placeOf(here)} 에 들어가지 못함. ${e.message}`]; }
}
const NOTHING = '승인한 항목이 없어 다시 그린 뒤에 볼 표시가 없음';

const TRIES = 3; // other screens to leave to, for a mock that does not come back from the first
const on = (p) => ({ ...p, ...p.own });
/** The states whose marks are looked at again: those that show a mark, and those of an approved item. */
function wantedOf(runDir, places) {
  const approved = new Set(read(runDir, 'approval-2.json').approvedItems.map((a) => a.item)), marked = read(runDir, 'shots/aft/elements.json').items.filter((e) => e.visible && e.item && !e.probe).map(placeOf);
  const own = read(runDir, 'items.json').items.filter((x) => approved.has(x.id)).map(placeOf);
  return places.filter((p) => marked.includes(placeOf(p)) || own.includes(placeOf(p)));
}
/**
 * Where to go from a state: the start screen, which closing a dialog may lead to, and TRIES more. The states of a screen
 * have much the same way, so one of each screen comes before the second of any: three states of one dialog, which hides
 * nothing of the list below it, left no place for the screen that does.
 */
function othersOf(places, here) {
  const near = (a, b) => a.steps.length - b.steps.length || isNamed(b) - isNamed(a), rows = places.filter((p) => p.screen !== here.screen).sort(near);
  const start = rows.filter((p) => !p.steps.length).slice(0, 1), turns = [...groupBy(rows.filter((p) => p.steps.length), (p) => p.screen).values()].flatMap((list) => list.map((p, turn) => ({ p, turn })));
  return [...start, ...turns.sort((a, b) => a.turn - b.turn || near(a.p, b.p)).slice(0, TRIES).map((x) => x.p)];
}
/**
 * The way from a state to another screen and back in the improved page: { steps, leaving, last, errors }, or { why } when
 * there is none. The steps after number `entered` leave the screen, those after number `leaving` are the way back, and
 * after number `last` the state is there.
 */
async function tripFrom(look, here) {
  const { browser, run, mock, places, current, known, left } = look;
  const others = othersOf(places, here).sort((a, b) => left.has(b) - left.has(a));
  const trip = await wayBack(browser, run, mock, here, others, textsAt(current, here), known);
  if (trip.why) return { why: trip.why };
  const { out: way, away, home, redone } = trip, steps = [...way, ...on(away).steps, ...home], own = on(here).steps, isWhole = redone >= here.steps.length;
  left.add(away); // the screen that was left to and the ways to the start screen that worked are tried first for the next state
  for (const w of [way, home]) if (w.length && w[0].do !== 'fill' && !known.includes(w)) known.unshift(w); // the fields of a state are its own
  if (!isWhole && hashJson(own.slice(0, redone)) !== hashJson(here.steps.slice(0, redone))) return { why: '개선본에서 다녀오는 동작을 정하지 못함' };
  return { steps, entered: own.length, leaving: own.length + way.length, last: own.length + steps.length + (isWhole ? own.length : redone), errors: trip.errors };
}
/** The words that an approved item changes: a menu entry with the new name is still the same one. */
function renamedOf(runDir) {
  const approved = new Set(read(runDir, 'approval-2.json').approvedItems.map((a) => a.item));
  return read(runDir, 'items.json').items.filter((x) => approved.has(x.id)).flatMap((x) => x.wording);
}
/**
 * A browser for lostMarks, which closes its page. What else the page tells is read here: its errors, and its title just
 * before the end. `unsure` is why the way of the original may not be one here. An approved change may show a state in
 * another way, as without the dialog that had to be closed first (`here.own`): what cannot be pressed there is left out.
 */
function spyOn({ browser, renamed }, here, { entered, leaving, last }) {
  const seen = { page: null, title: '', unsure: null }, isSame = (name, now) => now === name || renamed.some((w) => w.before === name && w.after === now);
  let done = 0;
  const follow = async (s) => {
    // another element at the place of the menu entry would lead somewhere else
    if (s.name !== undefined && !isSame(s.name, await seen.page.run(({ selector }) => { const el = document.querySelector(selector); return el && __pf.nameOf(el); }, s))) { seen.unsure = `${done <= leaving ? '나가는' : '돌아오는'} 메뉴가 바뀜: ${s.name}`; throw new PfError(seen.unsure); }
    return seen.page.step(s);
  };
  const step = async (s) => {
    if ((done += 1) > last) return true; // the state is there already, as on the original after the same steps
    try { return await follow(s); } catch (e) {
      if (!(e instanceof PfError) || !here.own || done <= entered || done > leaving) throw e;
      seen.unsure ??= `개선본에서 나가는 동작을 할 수 없음: ${e.message}`;
      return true;
    }
  };
  const newPage = async (o) => {
    const page = seen.page = await browser.newPage(o);
    return { ...page, step, close: async () => { seen.title = await page.run(() => document.title).catch(() => ''); await page.close(); } };
  };
  return { seen, newPage };
}
/** What is wrong with a state of the improved page after another screen was shown: { problems }, or { why } when that cannot be looked at. */
async function leaveAndReturn(look, here) {
  const { run, modify, logged } = look, trip = await tripFrom(look, here);
  if (trip.why) return trip;
  const { seen, newPage } = spyOn(look, here, trip), at = `${placeOf(here)} 에서 다른 화면에`;
  try {
    const lost = await lostMarks({ newPage }, run, { url: modify, here: on(here), away: { steps: trip.steps }, viewport: here.viewport }), fresh = seen.page.errors.filter((e) => !trip.errors.includes(e) && !logged.includes(e));
    return { problems: [...(lost.length ? [`${at} 다녀온 뒤 표시가 사라짐: ${lost.join(', ')}`] : []), ...titleProblem(here, seen.title), ...(fresh.length ? [`${at} 다녀오는 동안 새 콘솔 오류 ${fresh.length}건. ${fresh[0]}`] : [])] };
  } catch (e) {
    if (!(e instanceof PfError)) throw e;
    return seen.unsure ? { why: `${seen.unsure}. 개선본에서 다녀오는 동작을 정하지 못함` } : { problems: [`${at} 다녀오지 못함. ${e.message}`] };
  }
}
async function rerender(job) {
  const { runDir, notes, unchecked, say = () => {} } = job, run = readRun(runDir), places = placesOf(runDir), wanted = wantedOf(runDir, places), servers = [], out = [];
  try {
    const [mock, modify] = await serveFiles(runDir, ['out/mock.html', MODIFY], servers);
    let checked = 0;
    await withBrowser(async (browser) => {
      const look = { browser, run, mock, modify, places, current: read(runDir, 'elements.json'), logged: read(runDir, 'shots/cur/index.json').states.flatMap((s) => s.errors ?? []), known: [], left: new Set(), renamed: renamedOf(runDir) };
      /** The title is still read where the marks are not looked at again. */
      const skip = async (here, why) => { unchecked.push(`${placeOf(here)}: ${why}`); out.push(...await titleProblemsIn(browser, run, modify, on(here))); };
      for (const [i, here] of wanted.entries()) {
        const from = Date.now(), { why, problems } = await leaveAndReturn(look, here);
        if (why) await skip(here, why); else { checked += 1; out.push(...problems); }
        say(`  다시 그린 뒤 ${i + 1}/${wanted.length} ${placeOf(here)}: ${why ? '확인하지 못함' : '확인함'}. ${secondsSince(from)}`);
      }
      // nothing is marked when the user refused every item, and the script of the mock may still write over the title
      for (const here of wanted.length ? [] : places) await skip(here, NOTHING);
    });
    job.looked = checked;
    notes.push(`다시 그린 뒤를 확인한 상태 ${checked}개`);
  } finally { for (const s of servers) await s.close(); }
  return out;
}

const WAIT_MS = 10000, VIEWER = { w: 1600, h: 900, dpr: 1, mobile: false, touch: false };
/** Waits until `check` gives true. */
async function until(check, ms = WAIT_MS) {
  for (const end = Date.now() + ms; ;) {
    if (await check().catch(() => false)) return true;
    if (Date.now() >= end) return false;
    await sleep(50);
  }
}
const stillFrames = async (page) => { for (const n of [0, 1]) await page.run(({ frame, ms }) => window.frames[frame].__pf.settle(ms), { frame: n, ms: 5000 }); };
const WATCH_MS = 3000;
/** The selectors of `wanted` that a frame never shows together. A text that became another one twice while it was watched, like a countdown, changes by itself and is left out. */
async function missingIn(page, wanted, frame) {
  const looks = [], texts = new Map();
  await until(async () => {
    const absent = await absentIn(page, wanted, frame);
    looks.push(absent.map((x) => x.selector));
    for (const { selector, now } of absent) if (now !== null) texts.set(selector, (texts.get(selector) ?? new Set()).add(now));
    return !absent.length;
  }, WATCH_MS);
  if (!looks.length) throw new PfError('대조의 화면을 읽지 못함');
  return looks.map((list) => list.filter((s) => !(texts.get(s)?.size > 2))).reduce((a, b) => (b.length < a.length ? b : a));
}

/** Waits until both frames show an element, as page.waitFor does for a page. */
async function shownInBoth(page, selector) {
  for (const [n, name] of ['현재 화면', '개선 화면'].entries()) {
    const shown = () => page.run(({ s, frame }) => { const w = window.frames[frame]; return [...w.document.querySelectorAll(s)].some(w.__pf.visible); }, { s: selector, frame: n });
    if (!await until(shown)) throw new PfError(`${name}에 준비를 나타내는 요소가 보이지 않음: ${selector}`);
  }
}

/** One step of the screen plan, done in the left frame of the comparison the way a reader does it. */
async function stepLeft(page, { do: action, selector, value }) {
  if (action === 'goto') await page.run((v) => { window.frames[0].location.hash = v.slice(v.indexOf('#')); }, value);
  else if (action === 'press') {
    await page.run((s) => { const w = window.frames[0]; w.focus(); if (s) w.document.querySelector(s)?.focus(); }, selector ?? '');
    await page.press(value);
  } else if (action === 'wait') {
    await page.step({ do: 'wait', value });
    if (selector) await shownInBoth(page, selector);
  } else {
    let at = null;
    await until(async () => { at = await page.run((s) => { const f = document.querySelector('iframe'), t = f.contentWindow.__pf.target(s), box = f.getBoundingClientRect(), scale = box.width / f.offsetWidth; return t.x === undefined ? null : { x: box.left + t.x * scale, y: box.top + t.y * scale }; }, selector); return Boolean(at); });
    if (!at) throw new PfError(`대조의 현재 화면에서 누를 수 없는 요소: ${selector}`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) });
  }
  await stillFrames(page);
}

/** Opens the comparison, does the steps on the left and tells which side does not show what was captured there. */
async function followed(browser, run, url, place, sides) {
  const page = await browser.newPage({ url, viewport: VIEWER });
  try {
    await page.send('Emulation.setTimezoneOverride', { timezoneId: run.clock.timezone });
    // The captures were taken at one moment, so the clock of both documents stands still too. That of the comparison goes on: it needs it to follow.
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'if (window !== top) { const now = Date.now(); Date.now = () => now; }' });
    await page.goto(url);
    if (!await until(() => page.run(() => [0, 1].every((n) => window.frames[n].location.href === 'about:srcdoc' && window.frames[n].document.readyState === 'complete')))) return ['두 화면이 열리지 않음'];
    await page.click('#guide-close');
    await stillFrames(page);
    for (const s of place.steps) await stepLeft(page, s);
    if (place.ready) { await shownInBoth(page, place.ready.selector); await stillFrames(page); }
    // both at the same time, because a message may go away while the other side is read
    const absent = await Promise.all(sides.map((wanted, n) => missingIn(page, wanted, n)));
    return ['현재 화면', '개선 화면'].flatMap((name, n) => (absent[n].length ? [`${name}에 없는 요소 ${absent[n].length}개. ${absent[n][0]}`] : []));
  } catch (e) { if (!(e instanceof PfError)) throw e; return [e.message]; } finally { await page.close(); }
}

const FOLLOWED = ['goto', 'click', 'tap', 'press', 'wait'];
/** Why a state cannot be entered on both sides of the comparison, or ''. `shot` is the state in the spec of its screen. */
function whyNotFollowed(p, { shut, shot }) {
  const other = p.steps.find((s) => !FOLLOWED.includes(s.do));
  if (shut.includes(placeOf(p))) return '대조의 틀 안에서 원본과 다르게 보이거나 열리지 않음';
  if (p.own) return '개선 화면에 들어가는 동작이 현재 화면과 다름';
  if (!shot?.aft) return '개선 화면의 그림이 없음';
  if (other) return `대조에서 따라 할 수 없는 동작: ${other.do}`;
  return p.steps.some((s) => s.do === 'goto' && !/^\/?#/.test(s.value)) ? '주소의 경로로 화면을 옮겨 대조에서 따라 할 수 없음' : '';
}
/** One state of each screen, the one with the most steps, that both sides enter in the same way inside a frame. `left` has a line for each screen without one. */
function mirrorPlaces(runDir) {
  const shut = existsSync(join(runDir, 'preflight.json')) ? read(runDir, 'preflight.json').srcdocParity.mismatchedStates : [], specs = [...loadRun(runDir).values()].filter((d) => d.kind === 'spec').map((d) => d.value);
  const all = placesOf(runDir).map((p) => ({ ...p, why: whyNotFollowed(p, { shut, shot: specs.find((s) => s.id === p.screen)?.states.find((x) => x.key === p.state) }) })), places = [], left = [];
  for (const [screen, list] of groupBy(all, (p) => p.screen)) {
    const fits = list.filter((p) => !p.why);
    if (fits.length) places.push(fits.reduce((a, b) => (b.steps.length > a.steps.length ? b : a)));
    else left.push(`${screen}: ${[...new Set(list.map((p) => p.why))].join(', ')}`);
  }
  return { places, left };
}

async function viewerLive(job) {
  const { runDir, notes, unchecked, say = () => {} } = job, run = readRun(runDir), docs = ['elements.json', 'shots/aft/elements.json'].map((f) => read(runDir, f)), { places, left } = mirrorPlaces(runDir), out = [], servers = [];
  job.looked = places.length;
  unchecked.push(...left);
  try {
    const [mirror, reviews] = await serveFiles(runDir, ['out/mirror.html', 'out/reviews.html'], servers);
    await withBrowser(async (browser) => {
      for (const [i, p] of places.entries()) {
        const sides = docs.map((d) => textsAt(d, p)), from = Date.now();
        // a difference has to show twice, because a message may go away while the page is read
        if ((await followed(browser, run, mirror, p, sides)).length) out.push(...(await followed(browser, run, mirror, p, sides)).map((l) => `대조에서 ${placeOf(p)} 에 들어간 뒤 ${l}`));
        say(`  대조 ${i + 1}/${places.length} ${placeOf(p)}: 확인함. ${secondsSince(from)}`);
      }
      const page = await browser.newPage({ url: reviews, viewport: VIEWER });
      try {
        await page.goto(reviews);
        for (const [n, d] of DOCUMENTS.entries()) {
          await page.click('#menu');
          await page.click(`#list li:nth-child(${n + 1}) button`);
          const open = await until(() => page.run((name) => {
            const f = document.querySelector('#stage iframe:not(.away)'), page_ = f?.contentDocument;
            return document.getElementById('note').hidden && f?.title === name && f.contentWindow.location.href.startsWith('about:srcdoc') && page_.readyState === 'complete' && page_.body.innerText.trim() !== '';
          }, d.name));
          if (!open) out.push(`최종 파일에서 문서가 열리지 않음: ${d.name}`);
        }
      } finally { await page.close(); }
    });
    notes.push(`대조에서 좌우를 확인한 상태 ${places.length}개`);
  } finally { for (const s of servers) await s.close(); }
  return out;
}

// ---------- the list ----------

const MATERIAL = ['items.json', 'decisions-2.json', 'previews.json', 'screen-plan.json'];
const LIVE = 'viewer-live';
export const CHECKS = [
  { name: 'contracts', from: ['contract'] },
  { name: 'input-unchanged', run: inputProblems },
  { name: 'checkpoints', reads: ['approval-1.json', 'approval-2.json', 'checkpoint-2/manifest.json'], run: checkpointProblems },
  { name: 'preview-coverage', from: ['draft'], reads: MATERIAL, run: ({ runDir }) => changedFiles(runDir, picturesOf(runDir)) },
  { name: 'wording-before-after', from: ['draft'], reads: ['items.json', 'elements.json'] },
  { name: 'preview-label', from: ['draft'], reads: ['checkpoint-2/manifest.json'], run: labelProblems },
  { name: 'combined-set', from: ['draft'], reads: MATERIAL },
  { name: 'combination-coverage', from: ['draft'], reads: ['previews.json', 'previews/cross-probes.json', 'modify/cross-probes.json', 'modify/approved-check.json', 'screen-plan.json'], run: candidateProblems },
  { name: 'open-question', from: ['draft'], reads: ['decisions-1.json', 'decisions-2.json'] },
  { name: 'modify-rebuild', run: ({ runDir }) => modifyProblems(runDir) },
  { name: 'aft-source', from: ['report'], reads: ['preview-compare.json'], run: sourceProblems },
  { name: 'compare-coverage', reads: ['preview-compare.json', 'recheck.json'], run: compareProblems },
  { name: 'reports', from: ['report'] },
  { name: 'privacy', run: privacyProblems },
  { name: 'documents', run: documentProblems },
  { name: 'rerender', browser: true, run: rerender },
  { name: LIVE, browser: true, run: viewerLive },
];

const WORDS = { passed: '통과', failed: '실패', 'not-run': '실행 못 함', unchecked: '확인 못 함' };
export async function runChecks(runDir, say = () => {}) {
  let from = Date.now(); // the first check has the time in which the problems of all files were gathered
  const found = gather(runDir), browser = Boolean(findBrowser()), out = [];
  const ended = (r) => {
    out.push(r);
    say(`${r.name}: ${WORDS[r.result]}${r.problems.length ? ` ${r.problems.length}건` : ''}. ${secondsSince(from)}${r.notes.length ? `. ${r.notes.join('. ')}` : ''}${r.unchecked.length ? `. 확인하지 못한 ${r.name === LIVE ? '화면' : '상태'} ${r.unchecked.length}개` : ''}`);
    from = Date.now();
  };
  for (const check of CHECKS) {
    const notes = [], unchecked = [], problems = found.of(check), job = { runDir, notes, unchecked, say };
    if (check.browser && !browser) { ended({ name: check.name, result: 'not-run', problems, notes: ['Chrome, Edge, Chromium 을 찾지 못함'], unchecked }); continue; }
    try { problems.push(...await check.run?.(job) ?? []); } catch (e) { problems.push(...reasonOf(e).split('\n')); }
    ended({ name: check.name, result: problems.length ? 'failed' : job.looked === 0 ? 'unchecked' : 'passed', problems: [...new Set(problems)], notes, unchecked });
  }
  return out;
}
const uncheckedIn = (results) => results.flatMap((r) => r.unchecked ?? []);
export const exitCodeOf = (results) => (results.some((r) => r.result === 'failed') ? 1 : results.some((r) => r.result === 'not-run') ? 2 : 0);

// ---------- what the last message says ----------

const supplementsOf = (runDir) => [...loadRun(runDir).values()].filter((d) => d.kind === 'supplement').map((d) => d.value).sort((a, b) => a.seq - b.seq);
const uncheckedOf = (runDir) => {
  const { statesSkipped, probesSkipped } = read(runDir, 'modify/approved-check.json').combination, { skipped } = read(runDir, 'preview-compare.json'), aft = read(runDir, 'shots/aft/index.json').probesSkipped ?? [];
  return [...new Set([...statesSkipped.map((s) => `상태 ${placeOf(s)}`), ...[...probesSkipped, ...aft].map((p) => `확인 조작 ${p.id}: ${p.reason}`), ...skipped.map((s) => `${placeOf(s)}${s.probe ? `, 확인 조작 ${s.probe}` : ''}: ${s.reason}`)])];
};
const CHARS = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&amp;': '&' };
const textOf = (html) => html.replace(/<[^>]*>/g, '').replace(/&(?:lt|gt|quot|amp);/g, (c) => CHARS[c]).trim();
const proposalsOf = (runDir) => partsOf(readFileSync(join(runDir, 'out', FILES.proposals), 'utf8')).markup;
/** The limits as 01 lists them, one line each. An entry of an inner list starts with the name of that list. */
const limitsOf = (runDir) => pieceOf(proposalsOf(runDir), '<h2 id="limits">', '</main>').replace(/<h2.*?<\/h2>|<p class="note">.*$/gs, '')
  .replace(/<li>([^<]*)<ul>(.*?)<\/ul>/gs, (_, name, list) => list.replaceAll('<li>', `<li>${name}: `)).replace(/<\/?(?:ul|li)>/g, '\n').split('\n').map(textOf).filter(Boolean);
/**
 * The items in the words of 01, for a reader: { id, title, status, why, differs, added }. `why` says why it is not done,
 * `differs` what is not as in the preview, and `added` are the lines about what was added after the approval.
 */
function itemsOf(runDir) {
  const markup = proposalsOf(runDir);
  return [...pieceOf(markup, '<h2 id="list">', '</table>').matchAll(/<tr><td>(.*?)<\/td><td>(.*?)<\/td><td>.*?<\/td><td>(.*?)<\/td>/gs)].map(([, ...cells]) => {
    const [id, title, status] = cells.map(textOf), card = pieceOf(markup, `<article class="item" id="item-${id}">`, '</article>'), left = pieceOf(markup, `<tr id="item-${id}">`, '</tr>');
    const why = textOf((/<li>(미해소\. .*?)<\/li>/s.exec(card)?.[1] ?? left.slice(left.lastIndexOf('<td>'))).replaceAll('<br>', '. ')).replace(`${status}. `, '');
    const differs = textOf(pieceOf(card, '<h4>시안과 다른 점</h4>', '</p>').replace(/^<h4>.*?<\/h4>/, '').replace('</span>', '. ')), added = [...pieceOf(card, '<h4>승인 뒤에 더한 보완</h4>', '</ul>').matchAll(/<li>(.*?)<\/li>/gs)].map((l) => textOf(l[1]));
    return { id, title, status, why, differs, added };
  });
}

/** What the user has to be told at the end, taken from the files of the run. */
export function closingOf(runDir) {
  const run = readRun(runDir), approval = read(runDir, 'approval-2.json'), compared = read(runDir, 'preview-compare.json'), all = [...compared.entries.flatMap((e) => e.differences), ...compared.sideEffects];
  const accepted = supplementsOf(runDir).filter((r) => r.active && !isApproval(r)).map(({ seq, item, reason, why }) => ({ seq, item, reason, why, evidence: [...new Set(all.filter((d) => d.cause.seq === seq && d.verdict === 'expected' && !d.derivedFrom).map((d) => d.review.evidence))] }));
  return {
    testAnswer: [approval, read(runDir, 'approval-1.json')].some((a) => a.answeredBy === 'test'),
    differences: reportLines(runDir),
    pushed: compared.derivedShifts.map((s) => `${placeOf(s)}${s.probe ? `, 확인 조작 ${s.probe}` : ''} ${s.cause.selector} 의 ${s.cause.property} 때문에 밀린 요소의 최대 이동 ${s.maxPx}px`),
    supplements: accepted, withoutPreview: approval.approvedWithoutPreview, unseenCombination: unseenSet(approval, read(runDir, 'previews.json')), unchecked: uncheckedOf(runDir), limits: limitsOf(runDir),
    steps: Object.entries(run.phases).filter(([name]) => name !== 'finish').map(([name, p]) => ({ name, status: p.status, elapsedMs: p.elapsedMs, totalElapsedMs: p.totalElapsedMs })),
  };
}

const countBy = (list, key) => Object.fromEntries([...groupBy(list, key)].map(([k, v]) => [k, v.length]));
/** Counts and times of the run. No text of the mock or of a person may be in here. */
export function observationsOf(runDir) {
  const run = readRun(runDir), previews = read(runDir, 'previews.json'), checked = read(runDir, 'modify/approved-check.json'), approval = read(runDir, 'approval-2.json'), records = supplementsOf(runDir), { items } = read(runDir, 'items.json');
  const docs = [...loadRun(runDir).values()], cross = docs.filter((d) => d.kind === 'cross-probes').map((d) => d.value), sets = docs.filter((d) => d.kind === 'change-set').map((d) => d.value), c = checked.combination, conflicts = [...previews.conflicts, ...checked.conflicts], candidates = cross.flatMap((x) => x.candidates);
  return {
    phases: Object.fromEntries(Object.entries(run.phases).filter(([name]) => name !== 'finish').map(([name, p]) => [name, { elapsedMs: p.elapsedMs, totalElapsedMs: p.totalElapsedMs, ...Object.fromEntries(Object.entries(p.metrics ?? {}).filter(([, v]) => typeof v !== 'string')) }])),
    checkpoints: run.checkpoints.map((x) => ({ n: x.n, waitedMs: Date.parse(x.closedAt) - Date.parse(x.openedAt), inputFollowUps: x.inputFollowUps })),
    items: items.length, promoted: items.filter((x) => x.display.promoted).length, declaredWording: items.filter((x) => x.display.declared === 'wording').length, approved: approval.approvedItems.length, withoutPreview: approval.approvedWithoutPreview.length,
    previews: previews.counts, previewLimit: run.previewLimits.total, candidates: candidates.length, unrelatedCandidates: candidates.filter((x) => x.verdict === 'unrelated').length, crossProbes: cross.flatMap((x) => x.probes).length,
    unchecked: c.statesSkipped.length + c.probesSkipped.length, conflicts: countBy(conflicts, (x) => x.kind), remainingConflicts: conflicts.filter((x) => x.resolution === 'remaining').length, itemsInCombos: new Set(sets.filter((s) => s.items.length > 1).flatMap((s) => s.items.map((x) => x.item))).size,
    supplements: countBy(records.filter((r) => r.active), (r) => r.reason), qualityPerItem: records.filter((r) => r.active && !isApproval(r)).length / Math.max(1, approval.approvedItems.length), removedRecords: records.filter((r) => !r.active).length,
  };
}
/** The unusual values of plan 10.4 as lines. */
export function signalsOf(o) {
  const minutes = (name) => (o.phases[name]?.elapsedMs ?? 0) / 60000, fetched = (name) => (o.phases.candidates?.[name] ?? 0) + (o.phases.panel?.[name] ?? 0), compared = o.phases.compare ?? {}, made = o.phases.previews ?? {}, taken = (made.captured ?? 0) + (made.cached ?? 0) + (made.failed ?? 0);
  return [
    [minutes('previews') > 30, `시안 제작 ${Math.round(minutes('previews'))}분`], [minutes('proposal') > 20, `조합 점검 ${Math.round(minutes('proposal'))}분`],
    [o.checkpoints.length !== 2, `확인 ${o.checkpoints.length}회`], [o.unchecked, `조합 미점검 ${o.unchecked}건`], [o.candidates && o.unrelatedCandidates >= o.candidates * 0.9, `여러 변경이 같이 쓰는 이름 ${o.candidates}건 가운데 ${o.unrelatedCandidates}건이 관련 없음`],
    [o.previews.ready >= o.previewLimit, `시안 ${o.previews.ready}장으로 상한 도달`], [taken && made.firstTryFailed > taken * 0.3, `첫 시도에 실패한 시안 ${made.firstTryFailed}건`], [o.remainingConflicts, `남은 충돌 ${o.remainingConflicts}건`],
    [o.supplements.conflict || o.supplements.repair, `충돌이나 재수정 때문에 더한 보완 ${(o.supplements.conflict ?? 0) + (o.supplements.repair ?? 0)}건`], [o.removedRecords, `뺀 보완 기록 ${o.removedRecords}건`],
    [o.itemsInCombos > o.items * 0.3, `함께 시안을 만든 항목 ${o.itemsInCombos}건`], [o.promoted && o.promoted >= o.declaredWording / 2, `문구 변경에서 화면 변경으로 바뀐 항목 ${o.promoted}건`],
    [compared.mismatch, `시안과 다른 항목 ${compared.mismatch}건`], [compared.pictureOnly, `그림만 다른 항목 ${compared.pictureOnly}건`], [compared.undeclared, `보완 기록에 미리 적지 않은 차이 ${compared.undeclared}건`], [compared.statesWithResidualPixels, `까닭을 찾지 못한 그림 차이가 있는 상태 ${compared.statesWithResidualPixels}개`], [compared.toReview > o.approved * 5, `검토할 차이 ${compared.toReview}건`],
    [fetched('status429') >= 4, `명단을 받는 동안 요청이 많다고 거절된 횟수 ${fetched('status429')}회`], [fetched('transferredMB') > 100, `명단을 받은 전송량 ${Math.round(fetched('transferredMB'))}MB`],
    [o.withoutPreview, `시안 없이 승인 ${o.withoutPreview}건`],
  ].filter(([unusual]) => unusual).map(([, line]) => line);
}

// ---------- pf.mjs finish, verify-run ----------

/** What runChecks did not say yet: the problems and the counts. */
function tell(results, { stdout, stderr }) {
  for (const r of results) for (const p of r.problems) stderr.write(`실패: ${r.name}: ${p}\n`);
  const count = (what) => results.filter((r) => r.result === what).length;
  stdout.write(`검사 ${results.length}개: 통과 ${count('passed')}, 실패 ${count('failed')}, 실행 못 함 ${count('not-run')}${count('unchecked') ? `, 확인 못 함 ${count('unchecked')}` : ''}\n`);
}

/** The limits of 01 that are copied as they are. Of the clicks that were checked, only when not all did what was expected. */
const WHOLE = /^(?:보지 못한 조합: |시안과 비교한 결과: |확인한 화면 폭: |원본 문서의 제한: (?!대조 화면에서 다르게)|mock\.html 과 modify\.html 은 주소의 |확인 조작 (\d+)개 가운데 (?!\1개))/;
const UNCHECKED = '조합 미점검';
/** The lists of 01 that are copied as a count with the places. */
const COUNTED = ['새로 더한 요소인지 있던 요소인지 확인 못 함', '남은 픽셀 점검이 약한 상태', '도달하지 못한 화면', '누르지 않은 요소'];
/** `<title> 3건: S01, S04`: the screen or the item of each line, or the name before the reason where there is none. */
function counted(title, lines) {
  const places = lines.map((l) => l.split(': ')[0]).map((l) => /\bS\d{2,}(?:-\d+)?/.exec(l)?.[0] ?? l);
  return lines.length ? [`${title} ${lines.length}건: ${[...new Set(places)].join(', ')}`] : [];
}
/** What was not seen or not checked, for the lines to copy: { whole, short }. `whole` are lines of 01 word for word. */
function openEnds(runDir, { limits }, lists) {
  const said = [PATH_ONLY, unlooked(read(runDir, 'approval-2.json').look), ...cappedLines(runDir)], entries = (title) => limits.filter((l) => l.startsWith(`${title}: `)).map((l) => l.slice(title.length + 2));
  const more = [['대조 화면에서 다르게 보이거나 열리지 않는 상태', read(runDir, 'preflight.json').srcdocParity?.mismatchedStates ?? []], ...COUNTED.map((title) => [title, entries(title)])];
  return { whole: [...said.filter((l) => limits.includes(l)), ...limits.filter((l) => WHOLE.test(l))], short: [...lists, ...more].flatMap(([title, lines]) => counted(title, lines)) };
}

/**
 * The end of the last message: what a session that read only the end or the start of the long message left out, and what
 * the Stop hook holds the answer to. First the files: a report in the session's own words left out the original. Then what was not as usual or not checked, then what the license asks for, the
 * license last. A session told none of the places that no check had looked at while they stood only further up.
 */
function tellSource(runDir, { open, signals }, stdout) {
  const [dataset, credit, license, ...more] = existsSync(join(runDir, 'panel.json')) ? sourceLines(read(runDir, 'panel.json').source) : [];
  const odd = signals.filter((l) => !l.startsWith(`${UNCHECKED} `)); // that count is among the open ends, with the places
  const lines = ['결과 파일', `  모두 한 파일로 봄: ${join(runDir, 'out', 'reviews.html')}`, ...DOCUMENTS.map((d) => `  ${d.name}: ${join(runDir, 'out', d.file)}`), ...open, ...(odd.length ? [`평소와 다른 값: ${odd.join(', ')}`] : []), ...madeLines(runDir), '합성 의견은 가설이고 실제 사용자 조사가 아님', ...more, ...[dataset, credit, license].filter(Boolean)];
  noteToSend(runDir, 'finish', lines.join('\n'));
  stdout.write("답의 첫머리: 아래 '결과 보고에 그대로 옮길 줄' 의 줄을 하나도 빼지 않고 통째로 먼저 붙인 뒤, 나머지 보고를 적음\n");
  stdout.write(`결과 보고에 그대로 옮길 줄\n${lines.map((l) => `  ${l}\n`).join('')}`);
}

const SHOWN = 8;
/** The last message, for a reader: what 01 says in plain words, and names of states in place of their keys. */
function tellClosing(runDir, { closing: c, checks, signals }, stdout) {
  const list = (title, lines, count = lines.length) => { if (lines.length) stdout.write(`${title} ${count}건\n${lines.map((l) => `  ${l}\n`).join('')}`); };
  const { screens } = read(runDir, 'screen-plan.json'), items = itemsOf(runDir), titled = (id) => `${id} ${items.find((x) => x.id === id)?.title ?? ''}`.trim();
  const named = (l) => l.replace(/\b(S\d{2,}):([\w-]+)/g, (all, s, key) => { const caption = screens.find((x) => x.id === s)?.states.find((x) => x.key === key)?.caption; return caption ? `${s} ${caption}` : all; });
  for (const [status, some] of groupBy(items, (x) => x.status)) list(`${status} 항목`, some.map((x) => `${x.id} ${x.title}${x.why ? `. ${x.why}` : ''}`));
  const differ = items.filter((x) => x.differs), wanted = differ.filter((x) => x.differs.startsWith('의도한 차이')), shown = [...differ.filter((x) => !wanted.includes(x)), ...wanted.slice(0, SHOWN)];
  list('시안과 다른 점이 있는 항목', shown.map((x) => `${x.id} ${x.differs}`), differ.length);
  if (wanted.length > SHOWN) stdout.write(`  의도한 차이 ${wanted.length - SHOWN}건은 ${FILES.proposals} 에서 확인\n`);
  list('승인 뒤 더한 보완', items.flatMap((x) => x.added.map((l) => `${x.id} ${l}`)));
  list('시안 없이 승인한 항목', c.withoutPreview.map(titled));
  const screenOf = (l) => l.replace(/^S\d{2,}/, (id) => `${id} ${screens.find((x) => x.id === id)?.title ?? ''}`.trim()), [unfollowed, unseen] = [checks.filter((r) => r.name === LIVE), checks.filter((r) => r.name !== LIVE)].map(uncheckedIn);
  const lists = [[UNCHECKED, c.unchecked.slice(0, c.unchecked.length - unseen.length - unfollowed.length)], ['대조 화면에서 좌우가 함께 움직이는지 확인 못 함. 화면', unfollowed], ['다시 그린 뒤를 확인하지 못한 상태', unseen]];
  const words = [named, screenOf, (l) => named(l).replace(/(같은 동작을 다시 할 수 없음)\..*$/s, '$1')]; // report.json has the step too
  lists.forEach(([title, lines], i) => list(title, lines.map(words[i])));
  const left = groupBy(items.filter((x) => /미해소|일부 해소/.test(x.status)), (x) => x.status), { whole, short } = openEnds(runDir, c, [...[...left].map(([status, some]) => [`${status} 항목`, some.map((x) => x.id)]), ...lists]);
  list('한계', c.limits.filter((l) => !whole.includes(l) && !l.startsWith(`${UNCHECKED}: `))); // told below, and above
  const timed = c.steps.filter((s) => s.totalElapsedMs);
  if (timed.length) stdout.write(`단계별 시간: ${timed.map((s) => `${s.name} ${Math.round(s.totalElapsedMs / 6000) / 10}분`).join(', ')}\n`);
  tellSource(runDir, { open: [...(c.testAnswer ? [TEST_ANSWER] : []), ...whole, ...short], signals }, stdout);
}

async function finish(runDir, io) {
  refuseStopped(runDir);
  const outputs = [...DOCUMENTS.map((d) => `out/${d.file}`), 'out/reviews.html'];
  beginPhase(runDir, 'finish', hashInputs(runDir, ['approval-1.json', 'approval-2.json', 'status.json', 'preview-compare.json', ...outputs]));
  let results;
  try {
    const observations = observationsOf(runDir), report = { schemaVersion: 1, runId: readRun(runDir).runId, checkedAt: new Date().toISOString(), result: 'running', checks: [], closing: closingOf(runDir), observations, signals: signalsOf(observations) };
    writeJson(join(runDir, REPORT), report); // the checks read it too
    results = await runChecks(runDir, (line) => io.stdout.write(`${line}\n`));
    Object.assign(report, { result: ['passed', 'failed', 'not-run'][exitCodeOf(results)], checks: results });
    report.closing.unchecked.push(...uncheckedIn(results));
    writeJson(join(runDir, REPORT), report);
    tell(results, io);
    tellClosing(runDir, report, io.stdout);
  } catch (e) { failPhase(runDir, 'finish', e.message); throw e; }
  const code = exitCodeOf(results);
  if (code) failPhase(runDir, 'finish', `${code === 1 ? '실패한 검사' : '실행하지 못한 검사'}: ${results.filter((r) => ['failed', 'not-run'].includes(r.result)).map((r) => r.name).join(', ')}`);
  else finishPhase(runDir, 'finish', [REPORT]);
  return code;
}

export const commands = {
  finish: {
    usage: '[--run <실행 폴더>]', options: { run: { type: 'string' } },
    async run({ positionals, options, cwd, ...io }) {
      if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
      return finish(resolveRun({ options, cwd }), io);
    },
  },
  'verify-run': {
    usage: '<실행 폴더>', options: {},
    async run({ positionals, cwd, ...io }) {
      if (positionals.length !== 1) throw new PfError(positionals.length ? `모르는 인자: ${positionals.slice(1).join(' ')}` : '확인할 실행 폴더를 지정', 2);
      const results = await runChecks(resolveRun({ options: { run: resolve(cwd, positionals[0]) }, cwd }), (line) => io.stdout.write(`${line}\n`));
      tell(results, io);
      return exitCodeOf(results);
    },
  },
};
