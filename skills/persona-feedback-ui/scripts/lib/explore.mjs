// explore.mjs: looks at the screens of a mock one action at a time.
//   explore open       a new browser with an empty storage and no steps
//   explore snapshot   what can be used on the screen now: role, name, selector, whether it was pressed before, and the
//                      values of a select, of radio buttons or tabs that were not chosen yet
//   explore act        one step of a screen plan, then what changed on the screen
//   explore back       takes the last step back
// No browser stays open between two commands. The steps are kept in <run>/explore.json and every command replays
// them from the start, so a state found here can be replayed later by the same steps.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stepText, withBrowser } from './browser-adapter.mjs';
import { doSteps, measure } from './capture.mjs';
import { choiceLines, choicesOn, noteChoices, noteShown, unchosen } from './choices.mjs';
import { PfError, assertInputUnchanged, readJson, readRun, resolveRun, sha256, writeJson } from './run-state.mjs';
import { serve } from './static-server.mjs';

const FILE = 'explore.json', MAX_LINES = 40;
const STEPS = ['goto', 'click', 'tap', 'fill', 'press', 'hover', 'scroll', 'wait'];
const USABLE = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=checkbox], [role=switch], [role=radio], [onclick], [tabindex]:not([tabindex="-1"]), [contenteditable=""], [contenteditable=true]';

/** Replays the steps in a new browser and gives the page to `work`. */
async function onScreen(runDir, session, work) {
  const run = readRun(runDir), viewport = run.viewports.find((v) => v.id === session.viewport);
  assertInputUnchanged(run);
  const server = await serve({ html: readFileSync(join(runDir, 'base.html')) });
  try {
    return await withBrowser(async (browser) => {
      const page = await browser.newPage({ url: server.url, viewport, clock: run.clock, seed: run.randomSeed });
      await page.goto(server.url);
      await doSteps(page, session);
      return work(page);
    });
  } finally { await server.close(); }
}

async function place(page) {
  const at = await page.run(() => ({ route: location.pathname + location.search + location.hash, title: document.title,
    focus: document.activeElement && document.activeElement !== document.body ? __pf.selectorOf(document.activeElement) : '' }));
  return { ...at, route: page.hide(at.route), title: page.hide(at.title) }; // a form may have put a password into the address
}
/** What can be used on the screen, and what it shows. Read at one time, so that no change comes between the two. */
async function usable(page) {
  const { list, shown } = await page.run((query) => {
    const known = new Map();
    return { shown: [document.body?.innerText, [...document.images].map((i) => i.getAttribute('src'))], list: [...document.querySelectorAll(query)].filter(__pf.visible).map((el) => ({
      selector: __pf.selectorOf(el, known), role: __pf.roleOf(el) ?? el.localName, name: __pf.nameOf(el), typed: el.isContentEditable, disabled: el.matches(':disabled') })) };
  }, USABLE);
  return { shown, list: list.map((e) => ({ ...e, name: page.hide(e.name) })) };
}

const START = '/'; // the address where every replay begins
/** Buttons of two screens may share a selector and differ by name. A number in it, or a text typed into it, changes in one element. */
const idOf = (route, { selector, name, typed }) => `${route} ${selector} ${typed ? '' : name.replace(/\d+/g, '0')}`;
const entryOf = ({ seen }, route, e) => seen[idOf(route, e)] ??= { route, selector: e.selector, name: e.name, typed: e.typed, pressed: false };
/**
 * Drops the look that passes when the screen changed without a step. Every command replays the steps in a new browser, so
 * on a busy PC the screen may be seen loaded first and loading after that. What is there after more waits stays, and it
 * counts again when it was dropped before (`gone`). Each look comes back once only: two that take turns end up dropped both.
 */
export function dropPassing({ looks, same, last }, now) {
  now.gone = last.gone ?? {};
  if (last.look !== now.look) {
    const { look: passing } = now.steps < last.steps ? now : last;
    if (looks[passing]) now.gone[passing] = passing in now.gone ? null : looks[passing];
    looks[passing] = null;
    for (const [id, s] of Object.entries(same)) if (s.look === passing) delete same[id];
  }
  if (now.steps > last.steps && looks[now.look] === null && now.gone[now.look]) looks[now.look] = now.gone[now.look];
}
/**
 * Adds the elements of the screen to the session, each under the address where it was seen, so that what was never
 * pressed can be counted. The start address often shows a screen that has an address of its own too: what both showed
 * in one look counts once (`same`). A look that changes without a step, as while loading, says nothing about that.
 */
async function look(page, session, { route, title }) {
  const { looks, same, last } = session, { list, shown } = await usable(page), entries = list.map((e) => ({ ...e, entry: entryOf(session, route, e) })), hash = (v) => sha256(JSON.stringify(v));
  const now = { look: hash([title, shown, list.map((e) => [e.selector, e.name, e.typed])]), after: hash([session.viewport, session.steps.slice(0, session.steps.findLastIndex((s) => s.do !== 'wait') + 1)]), steps: session.steps.length, gone: {} };
  if (last?.after === now.after) dropPassing(session, now);
  session.last = now;
  if (looks[now.look] === null) return entries;
  const routes = looks[now.look] ??= [];
  if (!routes.includes(route)) routes.push(route);
  const other = routes.find((r) => r !== START);
  if (other && routes.includes(START)) for (const e of list) same[idOf(START, e)] = { id: idOf(other, e), look: now.look };
  return entries;
}
async function snapshot(page, session, stdout) {
  const { route, title } = await place(page), list = await look(page, session, { route, title }), choices = await choicesOn(page);
  noteChoices(session, choices);
  const one = (id) => session.same[id]?.id ?? id, all = Object.entries(session.seen);
  const pressed = new Set(all.filter(([, e]) => e.pressed).map(([id]) => one(id)));
  const left = (of) => new Set(of.map(([id]) => one(id)).filter((id) => !pressed.has(id))).size;
  const lines = list.map((e) => `${pressed.has(one(idOf(route, e))) ? '누름' : '안 누름'}\t${e.role}\t${e.name || '(이름 없음)'}\t${e.selector}${e.disabled ? '\t사용 안 됨' : ''}`);
  lines.push(...choiceLines(unchosen(session, {}, choices)));
  stdout.write(`${[`주소: ${route}`, `제목: ${title}`, `동작: ${session.steps.length}개`, ...lines, ...notices(page).map(page.hide), ...unrest(page)].join('\n')}\n`);
  stdout.write(`누르지 않은 요소: 이 화면 ${left(all.filter(([, e]) => e.route === route))}개, 지금까지 본 화면 전체 ${left(all)}개\n`);
}

const notices = (page) => [
  ...page.errors.map((e) => `콘솔 오류: ${e}`), ...page.dialogs.map((d) => `알림창(${d.type}): ${d.message}`), ...page.windows.map((u) => `새 창: ${u}`),
  ...page.requests.filter((r) => r.blocked).map((r) => `막은 외부 요청(${r.type}): ${r.url}`)];
const unrest = (page) => (page.unrest ? [`다 그려지기 전의 화면일 수 있음: ${page.unrest}`] : []);

const ATTRS = { value: '값', checked: '선택', selected: '선택', 'aria-expanded': '펼침', 'aria-pressed': '눌림', placeholder: '안내', title: '설명', 'aria-label': '이름' };
const plain = (e) => e.text || (e.role && e.role !== 'list'); // boxes without text or role say little
/** The visible elements before and after a step as lines: what appeared, what went away, what changed. */
export function changesBetween(before, after) {
  const mapOf = (m) => new Map(m.items.filter((e) => e.visible).map((e) => [e.selector, e]));
  const old = mapOf(before), now = mapOf(after), lines = [];
  const show = (e) => `${e.role ?? e.dom.tag}\t${e.text || e.attrs['aria-label'] || e.attrs.placeholder || '(글자 없음)'}\t${e.selector}`;
  for (const [s, e] of now) if (!old.has(s) && plain(e)) lines.push(`나타남\t${show(e)}`);
  for (const [s, e] of old) if (!now.has(s) && plain(e)) lines.push(`사라짐\t${show(e)}`);
  for (const [s, e] of now) {
    const was = old.get(s);
    if (!was) continue;
    if (was.text !== e.text) lines.push(`글자 바뀜\t${was.text || '(없음)'} > ${e.text || '(없음)'}\t${s}`);
    for (const [a, name] of Object.entries(ATTRS)) if (was.attrs[a] !== e.attrs[a]) lines.push(`${name} 바뀜\t${was.attrs[a] ?? '(없음)'} > ${e.attrs[a] ?? '(없음)'}\t${s}`);
  }
  return lines;
}

function readSession(runDir) {
  if (!existsSync(join(runDir, FILE))) throw new PfError('먼저 explore open 을 실행', 2);
  const session = readJson(join(runDir, FILE));
  if (!session.same) throw new PfError(`${FILE} 이 예전 형식이라 이어서 할 수 없음. explore open 을 다시 실행`, 2);
  return { choices: {}, ...session };
}
const saveSession = (runDir, session) => writeJson(join(runDir, FILE), session);

const RUN = { run: { type: 'string' } };
function command(usage, options, work, positional = 0) {
  return { usage, options: { ...RUN, ...options }, async run({ positionals, options: given, cwd, stdout }) {
    if (positionals.length > positional) throw new PfError(`모르는 인자: ${positionals.slice(positional).join(' ')}`, 2);
    const runDir = resolveRun({ options: given, cwd });
    if (!existsSync(join(runDir, 'base.html'))) throw new PfError('base.html 이 없음. preflight 를 먼저 실행', 2);
    await work({ runDir, options: given, positionals, stdout });
    return 0;
  } };
}

export const commands = {
  'explore open': command('[--viewport <뷰포트 번호>] [--run <실행 폴더>]', { viewport: { type: 'string' } }, async ({ runDir, options, stdout }) => {
    const { viewports } = readRun(runDir), viewport = options.viewport ?? viewports[0].id;
    if (!viewports.some((v) => v.id === viewport)) throw new PfError(`없는 뷰포트: ${viewport}. 있는 것: ${viewports.map((v) => v.id).join(', ')}`, 2);
    // what was seen and pressed stays: the count covers the whole search, not one path
    const old = existsSync(join(runDir, FILE)) ? readJson(join(runDir, FILE)) : {}, { looks, same, seen, choices = {}, refused } = old.same ? old : { looks: {}, same: {}, seen: {} };
    const session = { schemaVersion: 1, viewport, steps: [], looks, same, seen, choices, refused };
    await onScreen(runDir, session, (page) => snapshot(page, session, stdout));
    saveSession(runDir, session);
  }),
  'explore snapshot': command('[--run <실행 폴더>]', {}, async ({ runDir, stdout }) => {
    const session = readSession(runDir);
    await onScreen(runDir, session, (page) => snapshot(page, session, stdout));
    saveSession(runDir, session);
  }),
  'explore act': command(`<${STEPS.join('|')}> [--selector <선택자>] [--value <값>] [--run <실행 폴더>]`, { selector: { type: 'string' }, value: { type: 'string' } }, async ({ runDir, options, positionals, stdout }) => {
    const step = { do: positionals[0], selector: options.selector ?? '', value: options.value ?? '' };
    if (!STEPS.includes(step.do)) throw new PfError(`동작은 ${STEPS.join(', ')} 가운데 하나: ${step.do ?? '(없음)'}`, 2);
    if (['click', 'tap', 'fill', 'hover'].includes(step.do) && !step.selector) throw new PfError(`${step.do} 에는 --selector 가 필요함`, 2);
    if (['goto', 'fill', 'press'].includes(step.do) && options.value === undefined) throw new PfError(`${step.do} 에는 --value 가 필요함`, 2);
    const session = readSession(runDir);
    await onScreen(runDir, session, async (page) => {
      const before = await measure(page), from = await place(page), old = notices(page);
      const list = await look(page, session, from);
      const offered = await choicesOn(page);
      noteChoices(session, offered);
      // the given selector may be written in another way than the one the snapshot shows
      const own = step.selector ? await page.run((s) => { try { const el = document.querySelector(s); __pf.used = el; return el && { selector: __pf.selectorOf(el), field: __pf.selectorOf((el.localName === 'label' && el.control) || el), password: __pf.isPassword(el) }; } catch { return null; } }, step.selector) : null;
      await page.step(step);
      const to = await place(page), after = await measure(page), changes = changesBetween(before, after), offers = await choicesOn(page);
      noteChoices(session, offers, own?.selector);
      if (['click', 'tap', 'fill'].includes(step.do)) noteShown(session, offered, offers, { pressed: own?.field, by: step.selector, changed: changes.map((l) => l.split('\t').at(-1)), shown: after.items.filter((e) => e.visible && plain(e)).length });
      const used = list.find((e) => e.selector === own?.selector);
      if (used && ['click', 'tap', 'fill', 'press'].includes(step.do)) {
        used.entry.pressed = true;
        // a switch that shows another name now is still the element that was pressed
        const now = await page.run(() => (__pf.used?.isConnected ? { selector: __pf.selectorOf(__pf.used), name: __pf.nameOf(__pf.used) } : null));
        if (now?.selector === used.selector && to.route === from.route) entryOf(session, to.route, { ...used, name: page.hide(now.name) }).pressed = true;
      }
      session.steps.push(step);
      const lines = [`실행: ${stepText(step)}`];
      if (step.do === 'fill' && own?.password) lines.push(`주의: 비밀번호 입력란의 값이 ${FILE} 에 그대로 저장됨. 지어낸 값만 사용`);
      if (to.route !== from.route) lines.push(`주소 바뀜: ${from.route} > ${to.route}`);
      if (to.title !== from.title) lines.push(`제목 바뀜: ${from.title} > ${to.title}`);
      if (to.focus !== from.focus) lines.push(`포커스: ${to.focus || '(없음)'}`);
      lines.push(...changes.slice(0, MAX_LINES));
      if (changes.length > MAX_LINES) lines.push(`그 밖의 변화 ${changes.length - MAX_LINES}건`);
      const told = [...old];
      lines.push(...notices(page).filter((n) => { const i = told.indexOf(n); if (i >= 0) told.splice(i, 1); return i < 0; }).map(page.hide));
      if (lines.length === 1) lines.push('화면의 글자와 요소에 변화 없음');
      lines.push(...unrest(page));
      stdout.write(`${lines.join('\n')}\n`);
    });
    saveSession(runDir, session);
  }, 1),
  'explore back': command('[--run <실행 폴더>]', {}, async ({ runDir, stdout }) => {
    const session = readSession(runDir), last = session.steps.pop();
    if (!last) throw new PfError('되돌릴 동작이 없음');
    stdout.write(`되돌림: ${stepText(last)}\n`);
    await onScreen(runDir, session, (page) => snapshot(page, session, stdout));
    saveSession(runDir, session);
  }),
};
