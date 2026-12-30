// opinions.mjs: pf.mjs opinions assign, opinions check and items check. The contracts and the rules between them are in
// schema.mjs; here is what the two steps of a run ask for on top: who was asked about what, one new attempt for a wrong
// opinion, not everybody about the same element, no names in what the agents wrote, no numbers of screens or selectors in
// the reason of a verdict, frozen opinions before items. A check that passes closes its phases.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { commands as contract, groupBy, loadRun, sourcesIn, sourcesOf, validate } from './schema.mjs';
import { crowdedAgent, notWritten, noteWriters, unmerged } from './agent-files.mjs';
import { againBriefs, handOver, opinionBriefs } from './briefs.mjs';
import { countedVoices } from './counted-voices.mjs';
import { exposures } from './names.mjs';
import { otherAsked } from './other-change.mjs';
import { NO_REASON, PfError, beginPhase, canSkip, filledIn, finishPhase, hashInputs, hashJson, readJson, readRun, resolveRun, writeJson } from './run-state.mjs';
import { unquoted } from './wording.mjs';

const valueOf = (docs, path) => docs.get(path)?.value;
const MISSED = ['route-mismatch', 'not-found'];

// ---------- pf.mjs opinions assign ----------

// A long list counts as this many elements at most: its rows are alike.
const ELEMENTS_MAX = 20;
/** How many elements each screen shows that no screen before it has. What lies under a dialog belongs to the first screen. */
function weigh(runDir, screens) {
  const seen = new Set();
  return screens.map(({ id }) => {
    const file = join(runDir, 'agents/screens', `${id}.json`);
    if (!existsSync(file)) throw new PfError(`화면 파일이 없음: ${file}. panel fetch 를 먼저 끝냄`);
    const own = readJson(file).elements.filter((e) => !e.box && !seen.has(e.selector));
    for (const e of own) seen.add(e.selector);
    return Math.min(ELEMENTS_MAX, Math.max(1, own.length));
  });
}

// Somebody young, somebody old and somebody between them see each screen when there are people enough.
const AGES = 3;
/** One seat for each task, by priority. Each seat left goes to the screen with the most elements for the people it has. */
function seatsOf(screens, weights, people) {
  const wanted = screens.map((s) => Math.max(AGES, s.tasks.length)), roomy = wanted.reduce((a, b) => a + b, 0) <= people;
  let left = people;
  const seats = screens.map((s, i) => { const n = Math.min(left, roomy ? wanted[i] : s.tasks.length); left -= n; return n; });
  const need = (i) => (seats[i] ? weights[i] / (2 * seats[i] + 1) : 0);
  for (; left > 0; left--) seats[seats.reduce((best, _, i) => (need(i) > need(best) ? i : best), 0)]++;
  return seats;
}

/** The table: the seats of each screen lie evenly over the people from young to old, so no screen gets one age only. */
function assign(personas, screens, weights) {
  const seats = seatsOf(screens, weights, personas.length), byAge = [...personas].sort((a, b) => a.facts.age - b.facts.age || (a.id < b.id ? -1 : 1));
  const places = screens.flatMap((s, i) => Array.from({ length: seats[i] }, (_, k) => ({ i, k, at: (k + 0.5) / seats[i] }))).sort((a, b) => a.at - b.at || a.i - b.i);
  const rows = places.map(({ i, k }, n) => ({ i, personaId: byAge[n].id, screen: screens[i].id, task: screens[i].tasks[k % screens[i].tasks.length] })).sort((a, b) => a.i - b.i);
  const uncoveredScreens = screens.flatMap((s, i) => (seats[i] < s.tasks.length ? [{ screen: s.id, reason: `인원 ${personas.length}명이 모자라 배정하지 못한 과업: ${s.tasks.slice(seats[i]).join(', ')}` }] : []));
  return { schemaVersion: 1, rows: rows.map(({ i, ...row }) => row), uncoveredScreens };
}

/** Whether opinions were already given for the table that is there. */
function answered(runDir) {
  const has = (f) => existsSync(join(runDir, f));
  return has('assignments.json') && (has('opinions.json') || (has('agents') && readdirSync(join(runDir, 'agents')).some((f) => /^opinions-.*\.json$/.test(f))));
}

function assignCommand(c) {
  const runDir = resolveRun(c), file = join(runDir, 'assignments.json');
  if (!existsSync(join(runDir, 'panel.json'))) throw new PfError('panel.json 이 없음. panel fetch 를 먼저 끝냄');
  if (answered(runDir)) {
    c.stdout.write(`${[`이 배정표로 받은 의견이 있어 그대로 둠: ${file}`, ...handOver('의견을 아직 쓰지 않은 의견 에이전트', opinionBriefs(runDir, { fresh: false }))].join('\n')}\n`);
    return 0;
  }
  const { personas } = readJson(join(runDir, 'panel.json')), screens = readJson(join(runDir, 'screen-plan.json')).screens.sort((a, b) => a.priority - b.priority);
  const weights = weigh(runDir, screens), table = assign(personas, screens, weights);
  writeJson(file, table);
  const lines = screens.map((s, i) => {
    const ages = table.rows.filter((r) => r.screen === s.id).map((r) => personas.find((p) => p.id === r.personaId).facts.age);
    return ages.length ? `  ${s.id} ${s.title}: ${ages.length}명(${Math.min(...ages)}~${Math.max(...ages)}세)` : `  ${s.id} ${s.title}: 배정 없음`;
  });
  c.stdout.write(`배정표: ${file}\n${lines.join('\n')}\n${handOver('의견 에이전트', opinionBriefs(runDir, { fresh: true })).join('\n')}\n`);
  return 0;
}

// ---------- pf.mjs opinions check, items check ----------

const ASKED = 'agents/asked-again.json';
const saidOf = ({ stance, selector, text }) => hashJson([stance, selector, text]);
/**
 * How many people of a screen may name the same element as a problem. Counted, not compared by words: in recorded runs
 * the people who all named one button used words less alike (0.67) than two in a good run did (0.88). It is not a share
 * of the people: 5 of 22 said that a number had no hint, and 5 that a list was empty. In 27 recorded runs this asks
 * for 0 to 3 opinions again in most, and for 7 at most.
 */
const sameMax = (people) => Math.max(2, Math.min(people - 1, 3));

/**
 * The opinions beyond sameMax, to be asked for again: { problems, kept, back }. Everybody is asked again once at most, which
 * ASKED records with what was said then. Another answer is kept, whatever it names, and `kept` tells of it.
 */
function repeated(runDir, docs) {
  const { rows } = valueOf(docs, 'assignments.json'), { opinions, frozenSha256 } = valueOf(docs, 'opinions.json'), out = { problems: [], kept: [], back: [] };
  if (frozenSha256) return out;
  const file = join(runDir, ASKED), asked = existsSync(file) ? readJson(file) : {}, again = { ...asked };
  const open = (o) => o.attempt === 1 && (!asked[o.personaId] || asked[o.personaId] === saidOf(o));
  for (const [where, all] of groupBy(opinions.filter((o) => o.stance === 'issue' && o.selector), (o) => `${o.screen} ${o.selector}`)) {
    const max = sameMax(new Set(rows.filter((r) => r.screen === all[0].screen).map((r) => r.personaId)).size);
    // those who were asked and have not answered yet come last, so the same people are named until they do
    const back = all.filter(open).sort((a, b) => Boolean(asked[a.personaId]) - Boolean(asked[b.personaId])).slice(max);
    for (const o of back) again[o.personaId] = saidOf(o);
    out.back.push(...back.map((o) => ({ id: o.id, why: `${all.length}명이 같은 요소(${o.selector})를 지적함` })));
    if (back.length) out.problems.push(`${where}: ${all.length}명이 지적함. ${max}명까지만 둠. 다시 받을 사람: ${back.map((o) => `${o.personaId}(${o.id})`).join(', ')}`);
    else if (all.length > max) out.kept.push(`${where}: ${all.length}명이 지적함. 이미 다시 받았으므로 그대로 둠`);
  }
  if (out.problems.length) writeJson(file, again);
  return out;
}

const REASONS_MAX = 2;
/**
 * The names of this run that a text uses and no reader can see: numbers of screens, keys of states, ids, classes and tags.
 * A word that a screen shows, or that is quoted, is a word of the reader, and #notes may be an address. A key or tag of one
 * letter is a name only beside the word that says so.
 */
function unseenNames(docs) {
  const { screens } = valueOf(docs, 'screen-plan.json'), { items } = valueOf(docs, 'elements.json'), keys = new Set(screens.flatMap((s) => s.states.map((x) => x.key))), tags = new Set(['html', 'body', ...items.map((e) => e.dom.tag)]);
  const known = new Set([...screens.map((s) => s.id), ...keys, ...tags, ...items.flatMap((e) => [e.dom.id && `#${e.dom.id}`, ...e.dom.classes.map((c) => `.${c}`)])]), routes = screens.map((s) => s.route);
  const wordsIn = (text) => text.match(/[#.][A-Za-z_][\w-]*|(?<![\w./#-])[A-Za-z][\w-]*/g) ?? [], shown = new Set([...items.flatMap((e) => [e.text, ...Object.values(e.attrs)]), ...screens.flatMap((s) => [s.title, ...s.states.map((x) => x.caption)])].filter((v) => typeof v === 'string').flatMap((v) => wordsIn(v.toLowerCase())));
  const single = (text) => [...text.matchAll(/(?<![\w-])([A-Za-z]) (상태|태그)/g)].filter(([, name, what]) => (what === '상태' ? keys : tags).has(name)).map(([all]) => all);
  return (text) => { const t = unquoted(text); return [...new Set([...wordsIn(t).filter((w) => w.length > 1 && known.has(w) && !shown.has(w.toLowerCase()) && !routes.includes(w)), ...single(t)])]; };
}
/**
 * The reasons of verdicts that stand in the reports and the briefing with such names, all in one problem. ASKED keeps by the
 * number of the opinion which words were sent back. After REASONS_MAX of them the next ones are kept, whatever they name.
 */
function unseenReasons(runDir, docs, freeze) {
  const { opinions, frozenSha256 } = valueOf(docs, 'opinions.json');
  if (!freeze || frozenSha256) return [];
  const file = join(runDir, ASKED), asked = existsSync(file) ? readJson(file) : {}, was = hashJson(asked), namesIn = unseenNames(docs), back = [];
  for (const o of opinions.filter((x) => x.verdictReason && !missed(x))) {
    const names = namesIn(o.verdictReason), sent = asked[o.id] ?? [], now = hashJson(o.verdictReason);
    if (!names.length || (sent.length >= REASONS_MAX && sent.at(-1) !== now)) continue;
    if (sent.at(-1) !== now) asked[o.id] = [...sent, now];
    back.push(`${o.id}(${names.join(', ')})`);
  }
  if (hashJson(asked) !== was) writeJson(file, asked);
  return back.length ? [`판정의 까닭에 화면에서 볼 수 없는 이름이 있음: ${back.join(', ')}. verdictReason 은 보고서와 브리핑에 그대로 나옴. 검토 에이전트에 그 의견만 다시 맡겨 상태는 caption 으로, 요소는 화면에 보이는 말로 바꿔 받고 verdictReason 만 옮김. verdict 는 그대로 둠. confirmed 의 까닭은 "" 로 비워도 됨. 화면에 실제로 적힌 말이면 따옴표로 묶음`] : [];
}

/** The opinion before this one with the same words. Two people may both say that nothing is in the way; texts that were frozen cannot be made again. */
const sameBefore = ({ opinions, frozenSha256 }, o) => !frozenSha256 && opinions.slice(0, opinions.indexOf(o)).find((v) => [v, o].every((x) => x.stance === 'issue') && v.text.trim() === o.text.trim());
const missed = (o) => o.attempt === 1 && MISSED.includes(o.verdict);

/** Every opinion that has to come from an agent again, with one reason, and what the session does about it. */
function askAgain(docs, { freeze }, runDir) {
  const given = valueOf(docs, 'opinions.json'), why = new Map(), add = (id, reason) => { if (!why.has(id)) why.set(id, reason); };
  if (given.frozenSha256) return [];
  for (const o of given.opinions) if (freeze && missed(o)) add(o.id, `화면과 맞지 않음. ${o.verdictReason}`);
  for (const o of given.opinions) { const same = sameBefore(given, o); if (same) add(o.id, `${same.id} 와 글이 같음`); }
  for (const b of repeated(runDir, docs).back) add(b.id, b.why);
  if (freeze) for (const o of notWritten(runDir, docs).texts) add(o.id, '의견 에이전트가 쓴 글이 아님');
  const there = unmerged(runDir, docs, [...why.keys()]), left = [...why].filter(([id]) => !there.some((x) => x.id === id)).map(([id, reason]) => ({ id, why: reason }));
  return [...(there.length ? [`다시 받은 글이 이미 있음. 다시 맡기지 않고 opinions.json 에 그대로 옮김: ${there.map((x) => `${x.id}(agents/${x.file})`).join(', ')}`] : []), ...handOver('의견 에이전트', againBriefs(runDir, docs, left))];
}

/** Problems of the assignments and opinions. `freeze` also asks that a wrong opinion was made again once. */
export function opinionProblems(docs, { freeze = false } = {}) {
  const [run, plan, { rows, uncoveredScreens }, given] = ['run.json', 'screen-plan.json', 'assignments.json', 'opinions.json'].map((f) => valueOf(docs, f));
  const { opinions, discarded, userObservations, frozenSha256 } = given, out = [];
  for (const s of plan.screens) {
    const asked = rows.filter((r) => r.screen === s.id).map((r) => r.task);
    for (const task of new Set(asked)) if (!s.tasks.includes(task)) out.push(`배정표에 화면의 과업이 아닌 글이 있음: ${s.id} ${task}`);
    // A screen without enough people is named in uncoveredScreens with the reason.
    if (!uncoveredScreens.some((u) => u.screen === s.id && (frozenSha256 || filledIn(u.reason)))) for (const task of s.tasks) if (!asked.includes(task)) out.push(`배정도 사유도 없는 과업: ${s.id} ${task}`);
  }
  for (const o of opinions) {
    const same = sameBefore(given, o);
    if (same) out.push(`${o.id} 의 글이 ${same.id} 의 글과 같음. ${o.personaId} 의 의견을 다시 받음`);
    if (!rows.some((r) => r.personaId === o.personaId && r.screen === o.screen)) out.push(`${o.id} 이 배정하지 않은 화면을 말함: ${o.personaId} ${o.screen}`);
    const dropped = discarded.filter((d) => d.id === o.id).length;
    if (dropped !== o.attempt - 1) out.push(`${o.id} 은 ${o.attempt}번째 의견인데 버린 원문의 기록이 ${dropped}건임`);
    if (freeze && !frozenSha256 && MISSED.includes(o.verdict) && !filledIn(o.verdictReason)) out.push(`화면과 맞지 않는다는 판정의 까닭이 없음: ${o.id}. 검토 에이전트에 다시 맡겨 화면과 무엇이 다른지 verdictReason 에 받음`);
    if (freeze && missed(o)) out.push(`화면과 맞지 않는 의견을 한 번 다시 만들지 않음: ${o.id}`);
  }
  for (const d of discarded) {
    if (!opinions.some((o) => o.id === d.id)) out.push(`버린 원문의 의견이 없음: ${d.id}`);
    if (!frozenSha256 && !filledIn(d.reason)) out.push(`첫 의견을 버린 까닭이 없음: ${d.id}. opinions.json 의 discarded 에 화면과 무엇이 맞지 않았는지, 어느 의견과 같았는지를 reason 으로 적고 opinions check 를 다시 실행`);
  }
  for (const u of run.request.observations) if (!userObservations.some((x) => x.id === u.id && x.text === u.text)) out.push(`받은 관찰이 빠지거나 바뀜: ${u.id}`);
  return out;
}

/** The findings that neither an item nor a reason in `excluded` speaks of, all in one problem. */
function droppedFindings(docs) {
  const [run, plan, opinions, { items, excluded }] = ['run.json', 'screen-plan.json', 'opinions.json', 'items.json'].map((f) => valueOf(docs, f));
  if (!excluded && run.phases.items.status === 'done') return []; // an older version closed the step before there was such a list
  const done = run.phases.items.status === 'done', told = new Set([...items.flatMap(sourcesIn), ...(excluded ?? []).filter((x) => done || filledIn(x.why)).flatMap((x) => x.sources)]);
  const lost = [...sourcesOf(plan, opinions)].filter(([id, s]) => s.finding && !told.has(id));
  return lost.length ? [`항목에도 excluded 에도 없는 지적 ${lost.length}건. 같은 문제의 항목에 번호를 넣거나 항목을 만들고, 만들지 않으면 items.json 의 excluded 에 번호, 까닭, coveredBy 를 적음. ${NO_REASON}\n${lost.map(([id, s]) => `  ${id}\t${s.text}`).join('\n')}`] : [];
}

/** A finding that another item mends belongs to that item: left out, it is told as not mended in the reports and slides. */
function coveredFindings(docs) {
  const { items, excluded = [] } = valueOf(docs, 'items.json'), known = items.map((x) => x.id), names = (list) => list.flatMap((x) => x.sources).join(', ');
  if (valueOf(docs, 'run.json').phases.items.status === 'done') return []; // closed before this was asked
  const silent = excluded.filter((x) => x.coveredBy === undefined), odd = excluded.filter((x) => x.coveredBy && !known.includes(x.coveredBy)), covered = excluded.filter((x) => known.includes(x.coveredBy));
  return [...(silent.length ? [`excluded 의 coveredBy 가 없음: ${names(silent)}. 그 지적을 함께 고치는 항목이 있으면 그 번호(예: "${known[0] ?? 'S01-1'}"), 없으면 "" 을 적음`] : []),
    ...odd.map((x) => `excluded 의 coveredBy 에 적은 항목이 없음: ${x.coveredBy}(${x.sources.join(', ')})`),
    ...covered.map((x) => `${x.coveredBy} 이 함께 고치는 지적이 excluded 에 있음: ${x.sources.join(', ')}. ${x.coveredBy} 의 opinions(관찰은 userObservations, 조사에서 본 것은 observed)에 번호를 넣고 excluded 에서 뺌. 다른 화면의 지적도 넣을 수 있음`)];
}

const ASK_CANDIDATES = 3;
export function itemProblems(docs) {
  const out = [...droppedFindings(docs), ...coveredFindings(docs), ...countedVoices(docs)];
  if (!valueOf(docs, 'opinions.json').frozenSha256) out.push('의견을 동결하지 않음. opinions check --freeze 를 먼저 실행');
  const asked = valueOf(docs, 'decisions-2.json').decisions.filter((d) => d.askCandidate).length;
  if (asked > ASK_CANDIDATES) out.push(`질문 후보는 ${ASK_CANDIDATES}개까지임: ${asked}개`);
  return out;
}

/** Marks a phase done for the files that are there now. A phase already recorded for them stays as it is. */
function closePhase(runDir, name, inputs, outputs) {
  const now = hashInputs(runDir, inputs);
  if (canSkip(runDir, name, now).skip) return;
  if (readRun(runDir).phases[name].status !== 'running') beginPhase(runDir, name, now);
  finishPhase(runDir, name, outputs);
}

const quiet = { write() {} };
const sound = (docs, files) => files.every((f) => { const d = docs.get(f); return d?.value !== undefined && !validate(d.kind, d.value).length; });
/** The contract check of schema.mjs, then the problems of this file, then the phases. With `reads`, the files that `more`
 *  needs, both kinds of problems are named at once. `todo` gives the lines after the problems: what to do about them. */
function check(name, { more, scanned, phases, reads = null, tell = () => [], todo = () => [] }) {
  return async (c) => {
    const first = await contract[name].run({ ...c, options: { ...c.options, freeze: false }, stdout: quiet });
    if (first && !reads) return first;
    const runDir = resolveRun(c), docs = loadRun(runDir);
    if (first && !sound(docs, reads)) return first;
    const problems = [...more(docs, c.options, runDir), ...exposures(runDir, scanned)];
    if (problems.length) {
      c.stderr.write(`${problems.map((p) => `실패: ${p}`).join('\n')}\n검사 실패 ${problems.length}건\n${todo(docs, c.options, runDir).map((l) => `${l}\n`).join('')}`);
      return 1;
    }
    if (first) return first;
    for (const line of tell(docs, runDir)) c.stdout.write(`알림: ${line}\n`);
    const code = await contract[name].run(c); // reports, and freezes when asked
    if (!code) for (const p of phases(c.options)) closePhase(runDir, ...p);
    return code;
  };
}

const WRITTEN = ['assignments.json', 'opinions.json'];
/** Before the freeze: is every opinion and verdict the words of an agent? What is frozen is not asked again. */
const byAgents = (runDir, docs, freeze) => (freeze && !valueOf(docs, 'opinions.json').frozenSha256 ? notWritten(runDir, docs).problems : []);
const writers = (runDir, docs) => (valueOf(docs, 'opinions.json').frozenSha256 ? [] : crowdedAgent(noteWriters(runDir, docs)));
export const commands = {
  'opinions assign': { usage: '[--run <실행 폴더>]', options: { run: { type: 'string' } }, run: assignCommand },
  'opinions check': {
    ...contract['opinions check'],
    run: check('opinions check', {
      more: (docs, { freeze }, runDir) => [...opinionProblems(docs, { freeze }), ...repeated(runDir, docs).problems, ...unseenReasons(runDir, docs, freeze), ...byAgents(runDir, docs, freeze)], tell: (docs, runDir) => [...repeated(runDir, docs).kept, ...writers(runDir, docs)], todo: askAgain, scanned: ['panel.json', ...WRITTEN],
      phases: ({ freeze }) => [['opinions', ['panel.json', 'screen-plan.json', 'elements.json'], WRITTEN], ...(freeze ? [['verdicts', WRITTEN, ['opinions.json']]] : [])],
    }),
  },
  'items check': {
    ...contract['items check'],
    run: check('items check', { more: (docs, _, runDir) => [...itemProblems(docs), ...otherAsked(runDir, docs)], reads: ['run.json', 'screen-plan.json', 'opinions.json', 'items.json', 'decisions-2.json'], scanned: ['items.json', 'decisions-2.json'], phases: () => [['items', ['opinions.json', 'elements.json', 'screen-plan.json'], ['items.json', 'decisions-2.json']]] }),
  },
};
