// picks.mjs: the numbers of the recommended items of checkpoint 2, and which item the words of the user name.
//   recommendedOf(run)       the items that are built when the user agrees, in the order of the draft: the first has number 1
//   picksOf(run)             { chosen, rest }: those lines with their number, and the items that are not recommended
//   numberedAnswer(a, list)  an answer with "recommended": [1, 2] or a number as target, written with item ids
//   pointsAt(run, text)      (id, words) => whether `text` names the item
// `run` is { plan, items, decisions }. The page, the question and the reading of the answer all count with recommendedOf.
// A session that was told "only the first two" counted by itself and took an item on hold for one of them.
import { groupsOf } from './report-kit.mjs';
import { PfError } from './run-state.mjs';

export const HELD = { 'no-preview': '시안 없음', 'below-threshold': '확신 미달', dependency: '의존 항목 보류', conflict: '남은 충돌' };
export const targetsOf = (decisions) => new Map(decisions.flatMap((d) => d.targets.map((t) => [t.item, { ...t, decision: d }])));

export function recommendedOf({ plan, items, decisions }) {
  const targets = targetsOf(decisions), states = groupsOf(plan).flatMap((g) => g.screens.flatMap((s) => s.states.map((x) => `${s.id}:${x.key}`))), place = (x) => states.indexOf(`${x.screen}:${x.state}`);
  return items.filter((x) => targets.get(x.id).defaultAction === 'implement').sort((a, b) => place(a) - place(b)); // items of one state keep their order
}

export const COUNTED = '번호는 항목마다 하나씩 붙임. 결정 하나에 항목이 여럿이어도 따로 셈';
export const NOT_COUNTED = '번호로 세지 않음. 항목 번호나 이름을 말하지 않으면 구현하지 않음';
export function picksOf(run) {
  const targets = targetsOf(run.decisions), chosen = recommendedOf(run), why = (t) => (t.defaultAction === 'none' ? '현재 화면 유지' : `보류(${HELD[t.holdReason]})`);
  return {
    chosen: chosen.map((x) => ({ id: x.id, text: `${x.title}(결정 ${targets.get(x.id).decision.id}${x.dependsOn.length ? `, 먼저 필요한 항목 ${x.dependsOn.join(', ')}` : ''})` })),
    rest: run.items.filter((x) => !chosen.includes(x)).map((x) => ({ id: x.id, text: `${x.title}: ${why(targets.get(x.id))}` })),
    example: chosen.length > 1 ? `권고 ${chosen.length > 2 ? '1, 2번' : '1번'}만 하고 나머지는 하지 않음` : '',
  };
}

/** The answer with item ids. What `recommended` leaves out is rejected; with every number it is the recommendation. */
export function numberedAnswer(answer, list) {
  const idOf = (n) => {
    if (!Number.isInteger(n) || !list[n - 1]) throw new PfError(`없는 권고 번호: ${n}. 이 실행의 권고 번호는 1부터 ${list.length}까지`, 2);
    return list[n - 1].id;
  };
  const changes = answer.changes.map((c) => (typeof c.target === 'number' ? { ...c, target: idOf(c.target) } : c));
  if (!answer.recommended) return { ...answer, changes };
  const kept = answer.recommended.map(idOf), refused = changes.find((c) => c.action === 'reject' && kept.includes(c.target));
  if (refused) throw new PfError(`recommended 로 고른 항목을 거절로도 적음: ${refused.target}`, 2);
  changes.push(...list.filter((x) => !kept.includes(x.id)).map((x) => ({ target: x.id, action: 'reject' })));
  return { ...answer, changes, answer: changes.length ? answer.answer : 'approved' };
}

// ---------- the words of the user ----------

/** S01-3 is also said as s1-3, D07 as d7. */
function says(text, id) {
  const digits = id.replace(/[A-Z]+|\d+|-/g, (part) => (/\d/.test(part) ? `0*${Number(part)}` : part === '-' ? '\\s*-\\s*' : part));
  return new RegExp(`(?<![a-z0-9])${digits}(?!\\d)`, 'i').test(text);
}
const ANY = ['권고', '제시', '제시본', '가운데', '나머지', '항목', '화면', '번호', '하나', '모두', '전부', '먼저', '처음', '다음', '마지막', '보류', '시안', '승인', '거절', '구현', '지금', '이번']; // words of any answer
const stem = (word) => (word.length > 2 ? word.replace(/[은는이가을를의에로와과도]$/, '') : word);
const wordsOf = (title) => (title.match(/[\p{L}\p{N}]+/gu) ?? []).map(stem).filter((w) => w.length > 1 && !ANY.includes(w));
const GROUPS = { 'no-preview': /시안[이은도]?\s*없/, 'below-threshold': /확신[이은도]?\s*미달/, conflict: /충돌/ };

/**
 * Whether the words of the user name an item: its number, its decision, a word that only its title has, or one of
 * `words` (what was chosen for it). `all` are the items on hold that the answer builds: "보류" or "시안 없음" names an item
 * when every item of that kind is among them.
 */
export function pointsAt({ items, decisions }, given, all = []) {
  const targets = targetsOf(decisions), text = given.normalize('NFC');
  const whole = (kind) => [...targets].filter(([, t]) => t.defaultAction === 'hold' && (!kind || t.holdReason === kind)).every(([id]) => all.includes(id));
  const inGroup = ({ defaultAction, holdReason }) => defaultAction === 'hold' && ((/보류/.test(text) && whole()) || (Boolean(GROUPS[holdReason]?.test(text)) && whole(holdReason)));
  const inTitle = (id) => {
    const others = items.filter((x) => x.id !== id).map((x) => x.title).join('\n');
    return wordsOf(items.find((x) => x.id === id).title.normalize('NFC')).some((w) => text.includes(w) && !others.includes(w));
  };
  return (id, words = []) => says(text, id) || says(text, targets.get(id).decision.id) || words.some((w) => w.trim().length > 1 && text.includes(w.trim())) || inTitle(id) || inGroup(targets.get(id));
}
