// opinions.mjs: pf.mjs opinions check and items check. The contracts and the rules between them are in schema.mjs; here
// is what the two steps of a run ask for on top: who was asked about what, one new attempt for a wrong opinion, no
// names in what the agents wrote, frozen opinions before items. A check that passes closes its phases.
import { commands as contract, loadRun, sourcesIn, sourcesOf, validate } from './schema.mjs';
import { exposures } from './names.mjs';
import { beginPhase, canSkip, finishPhase, hashInputs, readRun, resolveRun } from './run-state.mjs';

const valueOf = (docs, path) => docs.get(path)?.value;
const MISSED = ['route-mismatch', 'not-found'];

/** Problems of the assignments and opinions. `freeze` also asks that a wrong opinion was made again once. */
export function opinionProblems(docs, { freeze = false } = {}) {
  const [run, plan, { rows, uncoveredScreens }, { opinions, discarded, userObservations, frozenSha256 }] = ['run.json', 'screen-plan.json', 'assignments.json', 'opinions.json'].map((f) => valueOf(docs, f));
  const out = [];
  for (const s of plan.screens) {
    const asked = rows.filter((r) => r.screen === s.id).map((r) => r.task);
    for (const task of new Set(asked)) if (!s.tasks.includes(task)) out.push(`배정표에 화면의 과업이 아닌 글이 있음: ${s.id} ${task}`);
    // A screen without enough people is named in uncoveredScreens with the reason.
    if (!uncoveredScreens.some((u) => u.screen === s.id)) for (const task of s.tasks) if (!asked.includes(task)) out.push(`배정도 사유도 없는 과업: ${s.id} ${task}`);
  }
  for (const [i, o] of opinions.entries()) {
    // two people may both say that nothing is in the way; texts that were frozen cannot be made again
    const same = !frozenSha256 && opinions.slice(0, i).find((v) => [v, o].every((x) => x.stance === 'issue') && v.text.trim() === o.text.trim());
    if (same) out.push(`${o.id} 의 글이 ${same.id} 의 글과 같음. ${o.personaId} 의 의견을 다시 받음`);
    if (!rows.some((r) => r.personaId === o.personaId && r.screen === o.screen)) out.push(`${o.id} 이 배정하지 않은 화면을 말함: ${o.personaId} ${o.screen}`);
    const dropped = discarded.filter((d) => d.id === o.id).length;
    if (dropped !== o.attempt - 1) out.push(`${o.id} 은 ${o.attempt}번째 의견인데 버린 원문의 기록이 ${dropped}건임`);
    if (freeze && o.attempt === 1 && MISSED.includes(o.verdict)) out.push(`화면과 맞지 않는 의견을 한 번 다시 만들지 않음: ${o.id}`);
  }
  for (const d of discarded) if (!opinions.some((o) => o.id === d.id)) out.push(`버린 원문의 의견이 없음: ${d.id}`);
  for (const u of run.request.observations) if (!userObservations.some((x) => x.id === u.id && x.text === u.text)) out.push(`받은 관찰이 빠지거나 바뀜: ${u.id}`);
  return out;
}

/** The findings that neither an item nor a reason in `excluded` speaks of, all in one problem. */
function droppedFindings(docs) {
  const [run, plan, opinions, { items, excluded }] = ['run.json', 'screen-plan.json', 'opinions.json', 'items.json'].map((f) => valueOf(docs, f));
  if (!excluded && run.phases.items.status === 'done') return []; // an older version closed the step before there was such a list
  const told = new Set([...items.flatMap(sourcesIn), ...(excluded ?? []).flatMap((x) => x.sources)]);
  const lost = [...sourcesOf(plan, opinions)].filter(([id, s]) => s.finding && !told.has(id));
  return lost.length ? [`항목에도 excluded 에도 없는 지적 ${lost.length}건. 같은 문제의 항목에 번호를 넣거나 항목을 만들고, 만들지 않으면 items.json 의 excluded 에 번호와 까닭을 적음\n${lost.map(([id, s]) => `  ${id}\t${s.text}`).join('\n')}`] : [];
}

const ASK_CANDIDATES = 3;
export function itemProblems(docs) {
  const out = droppedFindings(docs);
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
 *  needs, both kinds of problems are named at once. */
function check(name, { more, scanned, phases, reads = null }) {
  return async (c) => {
    const first = await contract[name].run({ ...c, options: { ...c.options, freeze: false }, stdout: quiet });
    if (first && !reads) return first;
    const runDir = resolveRun(c), docs = loadRun(runDir);
    if (first && !sound(docs, reads)) return first;
    const problems = [...more(docs, c.options), ...exposures(runDir, scanned)];
    if (problems.length) {
      c.stderr.write(`${problems.map((p) => `실패: ${p}`).join('\n')}\n검사 실패 ${problems.length}건\n`);
      return 1;
    }
    if (first) return first;
    const code = await contract[name].run(c); // reports, and freezes when asked
    if (!code) for (const p of phases(c.options)) closePhase(runDir, ...p);
    return code;
  };
}

const WRITTEN = ['assignments.json', 'opinions.json'];
export const commands = {
  'opinions check': {
    ...contract['opinions check'],
    run: check('opinions check', {
      more: (docs, { freeze }) => opinionProblems(docs, { freeze }), scanned: ['panel.json', ...WRITTEN],
      phases: ({ freeze }) => [['opinions', ['panel.json', 'screen-plan.json', 'elements.json'], WRITTEN], ...(freeze ? [['verdicts', WRITTEN, ['opinions.json']]] : [])],
    }),
  },
  'items check': {
    ...contract['items check'],
    run: check('items check', { more: itemProblems, reads: ['run.json', 'screen-plan.json', 'opinions.json', 'items.json', 'decisions-2.json'], scanned: ['items.json', 'decisions-2.json'], phases: () => [['items', ['opinions.json', 'elements.json', 'screen-plan.json'], ['items.json', 'decisions-2.json']]] }),
  },
};
