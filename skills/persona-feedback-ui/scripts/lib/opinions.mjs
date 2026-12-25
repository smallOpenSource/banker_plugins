// opinions.mjs: pf.mjs opinions check and items check. The contracts and the rules between them are in schema.mjs; here
// is what the two steps of a run ask for on top: who was asked about what, one new attempt for a wrong opinion, no
// names in what the agents wrote, frozen opinions before items. A check that passes closes its phases.
import { commands as contract, loadRun } from './schema.mjs';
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

const ASK_CANDIDATES = 3;
export function itemProblems(docs) {
  const out = [];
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
/** The contract check of schema.mjs, then the problems of this file, then the phases. */
function check(name, { more, scanned, phases }) {
  return async (c) => {
    const first = await contract[name].run({ ...c, options: { ...c.options, freeze: false }, stdout: quiet });
    if (first) return first;
    const runDir = resolveRun(c), docs = loadRun(runDir);
    const problems = [...more(docs, c.options), ...exposures(runDir, scanned)];
    if (problems.length) {
      c.stderr.write(`${problems.map((p) => `실패: ${p}`).join('\n')}\n검사 실패 ${problems.length}건\n`);
      return 1;
    }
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
    run: check('items check', { more: itemProblems, scanned: ['items.json', 'decisions-2.json'], phases: () => [['items', ['opinions.json', 'elements.json', 'screen-plan.json'], ['items.json', 'decisions-2.json']]] }),
  },
};
