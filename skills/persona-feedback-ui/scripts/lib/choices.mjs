// choices.mjs: which values of the selects, radio buttons and tabs of a mock were chosen while its screens were searched.
// A value that nobody chose may hide a screen, as a filter that leaves the list empty. explore.json keeps them in
// `choices`; explore snapshot names those of the screen, and preflight names all before it replays the screen plan.
//   choicesOn(page)                        what the page offers now: [{ selector, name, count, values, now }]
//   noteChoices(session, list, pressed)    adds them to the session; `pressed` is the selector that was used
//   unchosen(session, { unpressed, steps }, list)
//                                          [{ selector, name, left, count }]: without what coverage.json gives a reason for
//                                          and what the steps of the plan choose. With `list` only those of that screen
//   choiceLines(found)                     a line for each, with some of the values, and how many more there are
const KEPT = 50, NAMED = 8, LINES = 10;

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
    const kept = choices[keyOf(c)] ??= { selector: c.selector, name: c.name, count: 0, values: [] };
    for (const v of c.values) {
      const isChosen = c.now.includes(v.value) || (v.at !== null && v.at === pressed);
      // a tab with a number in its name, as of new messages, is the same tab when the number changes
      const old = kept.values.find((o) => o.value === v.value) ?? kept.values.find((o) => o.at !== null && o.at === v.at && alike(o.value) === alike(v.value));
      if (old) Object.assign(old, { ...v, chosen: old.chosen || isChosen });
      else if (isChosen || kept.values.length < KEPT) kept.values.push({ ...v, chosen: isChosen });
    }
    kept.count = Math.max(kept.count, c.count, kept.values.length);
  }
}

export function unchosen({ choices = {} }, { unpressed = [], steps = [] } = {}, list = null) {
  const keys = list && new Set(list.map(keyOf)), told = new Set(unpressed.map((u) => u.selector)), pressed = new Set([...unpressed, ...steps.filter((s) => s.do !== 'fill')].map((s) => s.selector));
  return Object.entries(choices).filter(([key, c]) => c.count > 1 && (!keys || keys.has(key)) && !told.has(c.selector)).map(([, c]) => {
    const filled = steps.filter((s) => s.do === 'fill' && alike(s.selector) === alike(c.selector)).map((s) => s.value), left = c.values.filter((v) => !v.chosen && !pressed.has(v.at) && !filled.includes(v.value) && !filled.includes(v.label));
    return { selector: c.selector, name: c.name, left: left.map((v) => v.label), count: left.length + c.count - c.values.length };
  }).filter((c) => c.count);
}

export function choiceLines(found) {
  const lines = found.slice(0, LINES).map(({ selector, name, left, count }) => {
    const named = left.slice(0, NAMED);
    return `고르지 않은 값\t${name || '(이름 없음)'}\t${selector}\t${named.join(', ')}${count > named.length ? ` 외 ${count - named.length}개` : ''}`;
  });
  return found.length > LINES ? [...lines, `고르지 않은 값이 있는 곳 ${found.length - LINES}개 더 있음`] : lines;
}
