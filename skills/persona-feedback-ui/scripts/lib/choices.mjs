// choices.mjs: which values of the selects, radio buttons and tabs of a mock were chosen while its screens were searched.
// A value that nobody chose may hide a screen, as a filter that leaves the list empty. explore.json keeps them in
// `choices`; explore snapshot names those of the screen, and preflight names all before it replays the screen plan.
//   choicesOn(page)                        what the page offers now: [{ selector, name, count, values, now }]
//   noteChoices(session, list, pressed)    adds them to the session; `pressed` is the selector that was used
//   noteShown(session, before, after, step)  marks the values that a step chose and that changed the screen
//   unchosen(session, { unpressed, steps }, list)
//                                          [{ selector, name, left, count }]: without what coverage.json gives a reason for
//                                          and what the steps of the plan choose. With `list` only those of that screen
//   unkept(session, { unpressed, steps })  the same list for the values that changed the screen and are in no state
//   unproven(session, { unpressed, steps, ends })
//                                          [{ selector, name, left, count, why }]: values that a line of coverage.json answers
//                                          for although the search does not bear it out. `ends`: the last step of each state
//   choiceNames(found)                     some of the values of one of them, and how many more there are
//   choiceLines(found, what)               a line for each, with some of the values, and how many more there are
// The reason given for a floor that nobody had chosen was that it looks the same. Its list was empty, and the run missed it.
const KEPT = 50, NAMED = 8, LINES = 10;
/** A filter with at most so many values is chosen value by value. */
export const EACH = 12;
/** Words of a reason that say what a value shows. */
const GUESS = /같은 (?:모습|화면|결과|목록|동작|틀|구조)|(?:모습|화면|결과|목록|동작|틀|구조)[이가은는도]? 같|같음|똑같|동일|(?:바뀌|달라지|변하)지 않|(?:변화|차이|결과|자리)[가는]? ?없(?![는을던])|빈 (?:목록|화면|결과)/;

/** The rows of a table have a field each, at places that differ by a number or a quoted text. They count as one. */
const alike = (s) => s.replace(/"[^"]*"|\d+/g, '0');
const keyOf = ({ selector, name }) => `${alike(selector)} ${alike(name)}`;

export async function choicesOn(page) {
  const list = await page.run((kept) => {
    const known = new Map(), seen = (el) => [el, ...el.labels ?? []].some(__pf.visible), groups = new Map();
    const first = (all, now) => { const some = all.slice(0, kept); return [...some, ...all.filter((v) => now.includes(v.value) && !some.includes(v))]; };
    const selects = [...document.querySelectorAll('select:enabled')].filter(__pf.visible).map((el) => {
      const all = [...el.options].filter((o) => !o.matches(':disabled') && !o.hidden).map((o) => ({ value: o.value, label: __pf.tidy(o.label) || o.value, at: null })), now = [...el.selectedOptions].map((o) => o.value);
      return { selector: __pf.selectorOf(el, known), name: __pf.nameOf(el), count: all.length, values: first(all, now), now };
    });
    for (const el of document.querySelectorAll('input[type=radio]:enabled, [role=radio], [role=tab]')) {
      const group = el.localName === 'input' ? `${el.name} ${el.form ? [...document.forms].indexOf(el.form) : ''}` : el.closest('[role=radiogroup], [role=tablist]') ?? el.parentElement;
      if (seen(el)) groups.set(group, [...groups.get(group) ?? [], el]);
    }
    const isOn = (el) => el.checked ?? ['aria-checked', 'aria-selected'].some((a) => el.getAttribute(a) === 'true');
    return [...selects, ...[...groups.values()].map((els) => {
      const all = els.map((el) => { const label = __pf.nameOf(el) || el.value || __pf.selectorOf(el, known); return { value: label, label, at: __pf.selectorOf(el, known) }; }), now = all.filter((_, i) => isOn(els[i])).map((v) => v.value);
      return { selector: all[0].at, name: '', count: all.length, values: first(all, now), now };
    })];
  }, KEPT);
  return list.map((c) => ({ ...c, name: page.hide(c.name), now: c.now.map(page.hide), values: c.values.map((v) => ({ ...v, value: page.hide(v.value), label: page.hide(v.label) })) }));
}

export function noteChoices(session, list, pressed = null) {
  const { choices } = session;
  for (const c of list) {
    const isNew = !choices[keyOf(c)], kept = choices[keyOf(c)] ??= { selector: c.selector, name: c.name, count: 0, values: [] };
    for (const v of c.values) {
      const isChosen = c.now.includes(v.value) || (v.at !== null && v.at === pressed);
      // a tab with a number in its name, as of new messages, is the same tab when the number changes
      const old = kept.values.find((o) => o.value === v.value) ?? kept.values.find((o) => o.at !== null && o.at === v.at && alike(o.value) === alike(v.value));
      if (old) Object.assign(old, { ...v, chosen: old.chosen || isChosen });
      else if (isChosen || kept.values.length < KEPT) kept.values.push({ ...v, chosen: isChosen, ...(isNew && c.now.includes(v.value) && { start: true }) });
    }
    kept.count = Math.max(kept.count, c.count, kept.values.length);
  }
}

/** `changed` are the selectors where the screen changed, `shown` is how much it shows now, `by` the selector as it was given. */
export function noteShown({ choices }, before, after, { pressed, by, changed, shown }) {
  const was = new Map(before.map((c) => [keyOf(c), c.now]));
  for (const c of after) {
    const own = [c.selector, ...c.values.map((v) => v.at)], old = was.get(keyOf(c));
    if (!old || !own.includes(pressed) || changed.every((s) => own.includes(s))) continue;
    for (const v of c.values.filter((x) => x.at === pressed || (c.now.includes(x.value) && !old.includes(x.value)))) {
      const kept = choices[keyOf(c)].values.find((o) => o.value === v.value);
      if (kept) Object.assign(kept, { shown, by });
    }
  }
}

/** A search of an older version has no `start`: nobody could tell its first value from the others. */
export function unkept({ choices = {} }, { unpressed = [], steps = [] } = {}) {
  const told = new Set(unpressed.map((u) => u.selector)), pressed = new Set(steps.filter((s) => s.do !== 'fill').map((s) => s.selector));
  return Object.values(choices).filter((c) => !told.has(c.selector) && c.values.some((v) => v.start)).map((c) => {
    const filled = steps.filter((s) => s.do === 'fill' && alike(s.selector) === alike(c.selector)).map((s) => s.value);
    const isKept = (v) => (v.at === null ? filled.includes(v.value) || filled.includes(v.label) : pressed.has(v.at) || pressed.has(v.by) || told.has(v.at));
    const left = c.values.filter((v) => v.shown !== undefined && !v.start && !isKept(v));
    return { selector: c.selector, name: c.name, left: left.map((v) => `${v.label}(보이는 것 ${v.shown}개)`), count: left.length };
  }).filter((c) => c.count);
}

export function unchosen({ choices = {} }, { unpressed = [], steps = [] } = {}, list = null) {
  const keys = list && new Set(list.map(keyOf)), told = new Set(unpressed.map((u) => u.selector)), pressed = new Set([...unpressed, ...steps.filter((s) => s.do !== 'fill')].map((s) => s.selector));
  return Object.entries(choices).filter(([key, c]) => c.count > 1 && (!keys || keys.has(key)) && !told.has(c.selector)).map(([, c]) => {
    const filled = steps.filter((s) => s.do === 'fill' && alike(s.selector) === alike(c.selector)).map((s) => s.value), left = c.values.filter((v) => !v.chosen && !pressed.has(v.at) && !filled.includes(v.value) && !filled.includes(v.label));
    return { selector: c.selector, name: c.name, left: left.map((v) => v.label), count: left.length + c.count - c.values.length };
  }).filter((c) => c.count);
}

/** The step chooses a value of this group. */
const chooses = (c, s) => (s.do === 'fill' ? alike(s.selector) === alike(c.selector) : c.values.some((v) => v.at !== null && [v.at, v.by].includes(s.selector)));
/** Why the reasons do not answer for the values of a group that nobody chose, or ''. */
function whyNot(c, reasons, { steps, ends }) {
  if (!c.values.some((v) => v.chosen && !v.start) && !steps.some((s) => chooses(c, s))) return '하나도 골라 보지 않음';
  if (!c.values.some((v) => v.shown !== undefined) && !ends.some((s) => chooses(c, s))) return ''; // the one that was chosen changed nothing
  if (c.count <= EACH) return '고르면 화면이 달라지는 고르개';
  return reasons.some((u) => GUESS.test(u.reason)) ? '까닭이 골라 보지 않은 값의 모습을 짐작함' : '';
}
/** The one value that shows less than all others, where nothing may have been found, and no state has it: [found] or []. */
function leastOf(c, steps) {
  const seen = c.values.filter((v) => v.shown !== undefined).sort((a, b) => a.shown - b.shown), [least, next] = seen;
  if (!next || least.shown === next.shown || least.start) return [];
  const { left } = unkept({ choices: { [keyOf(c)]: { ...c, values: [least, ...c.values.filter((v) => v.start)] } } }, { steps })[0] ?? { left: [] };
  return left.length ? [{ selector: c.selector, name: c.name, left, count: 1, why: '다른 값보다 적게 보이는데 상태가 없음' }] : [];
}
export function unproven(session, { unpressed = [], steps = [], ends = [] } = {}) {
  const groups = Object.values(session.choices ?? {}), told = new Set(unpressed.map((u) => u.selector));
  const least = groups.filter((c) => told.has(c.selector)).flatMap((c) => leastOf(c, steps));
  return [...least, ...unchosen(session, { steps }).flatMap((open) => {
    const c = groups.find((g) => g.selector === open.selector && g.name === open.name), reasons = unpressed.filter((u) => u.selector === c.selector || c.values.some((v) => v.at !== null && v.at === u.selector));
    const why = reasons.length ? whyNot(c, reasons, { steps, ends }) : '';
    return why ? [{ ...open, why }] : [];
  })];
}

export function choiceNames({ left, count }) {
  const named = left.slice(0, NAMED);
  return `${named.join(', ')}${count > named.length ? ` 외 ${count - named.length}개` : ''}`;
}
export function choiceLines(found, what = '고르지 않은 값') {
  const lines = found.slice(0, LINES).map((c) => `${what}\t${c.name || '(이름 없음)'}\t${c.selector}\t${choiceNames(c)}${c.why ? `\t${c.why}` : ''}`);
  return found.length > LINES ? [...lines, `${what}이 있는 곳 ${found.length - LINES}개 더 있음`] : lines;
}
