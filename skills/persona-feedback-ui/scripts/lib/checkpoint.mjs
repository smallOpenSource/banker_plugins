// checkpoint.mjs: the two approvals of a run. pf.mjs checkpoint open, checkpoint answer.
//   presentedHash(runDir, n)      hash of what the user is shown; refuses files that differ from their record
//   answerTwo(material, answer)   the approved list that an answer to checkpoint 2 gives
//   wordedOption(decisions, item) the option whose words `wording` of an item has: words of another one were never shown
//   requireApproval(runDir, n)    the gate of every later step: throws with exit code 1 unless the approval still holds
//
// The answer file of `checkpoint answer`, written from what the user said:
//   { "answer": "approved|changed|stopped", "answeredBy": "user|test", "userText": "<the words of the user>", "changes": [...] }
//   answeredBy and userText have no default: without them nobody could tell an answer from a guess.
//   checkpoint 1  "changes": [{ "target": "D04", "to": "50명" }, { "target": "D02", "unclear": "<why>" }], and with a `to`
//                 "candidate": "B", or "rule": { ... } for a panel that was not prepared. It is then picked at once.
//   checkpoint 2  "target" is an item or a decision with all its items, and one of
//                 "action": "approve|reject"; "option": "B"; "unclear": "<why>"
//                 "choice": 1 with "confidence" and "confidenceWhy": the answer to the open question of a decision
//                 "instruction": "<what to do>", also with an "option" that changes the screen
//                 "recommended": [1, 2] beside the changes: only these of the numbered recommendations, the others are
//                 rejected. A "target" may be such a number too. The program knows the items (picks.mjs), nobody counts them.
// What the answer does not name follows its default action. Changes made after the answer live in modify/supplements/
// only, so the approved hash never covers them. Pictures may be made again after the answer; it does not cover them.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ChangeError, chooseSets, compareItems, composeSets, documentText, hashSets, mergeStateSteps } from './change-set.mjs';
import { leftOutLine, partialHere } from './changed-values.mjs';
import { countedVoices } from './counted-voices.mjs';
import { findSetup, runSetup } from './find-setup.mjs';
import { madeLines } from './agent-files.mjs';
import { PREVIEWS, SHOTS, lookAt, toLook, unlooked } from './look.mjs';
import { exposures } from './names.mjs';
import { otherAsked, otherChange, otherLine } from './other-change.mjs';
import { COUNTED, HELD, NOT_COUNTED, numberedAnswer, picksOf, pointsAt, recommendedOf, targetsOf } from './picks.mjs';
import { ASSUMPTION, occupationName, originName } from './report-kit.mjs';
import { PfError, assertInputUnchanged, beginPhase, canSkip, closeCheckpoint, countFollowUp, filledIn, finishPhase, hashInputs, hashJson, hashPath, openCheckpoint, readJson, readRun, resolveRun, updateRun, writeJson } from './run-state.mjs';
import { saidSince } from './said-since.mjs';
import { DOC_ITEM, NO_PREVIEW, checkDocs, checkRun, loadRun, validate } from './schema.mjs';
import { noteToSend } from './to-send.mjs';
import { agreedTexts, openWording, unagreedScreenTexts } from './wording.mjs';

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k] ?? null]));
const fileOf = (n) => `approval-${n}.json`;
const failed = (problems) => { throw new PfError(`${problems.join('\n')}\n검사 실패 ${problems.length}건`); };

// ---------- the two hashes ----------

const ITEM = ['id', 'title', 'problem', 'fix', 'selectors', 'display', 'wording', 'dependsOn'];
const DECISION = ['id', 'targets', 'options', 'pick', 'why', 'confidence', 'confidenceWhy', 'openQuestion'];
const itemsShown = (runDir) => readJson(join(runDir, 'items.json')).items.map((x) => pick(x, ITEM));
const decisionsShown = (runDir, n) => readJson(join(runDir, `decisions-${n}.json`)).decisions.map((d) => pick(d, DECISION));
const panelOf = (c) => pick(c, ['rule', 'seed', 'sha', 'origin']);

/** The hash of what checkpoint n shows. Throws when a picture, a measurement or the draft is gone or changed. */
export function presentedHash(runDir, n) {
  if (n === 1) {
    const candidates = readJson(join(runDir, 'panel-candidates.json')).candidates.map((c) => pick(c, ['id', 'recommended', 'rule', 'seed', 'sha', 'origin', 'uuidListSha256', 'shortage']));
    return hashJson({ checkpoint: 1, candidates, decisions: decisionsShown(runDir, 1) });
  }
  const previews = readJson(join(runDir, 'previews.json')), manifest = readJson(join(runDir, 'checkpoint-2', 'manifest.json')), changed = [];
  const same = (file, sha256) => { if (hashPath(join(runDir, file)) !== sha256) changed.push(`제시한 파일이 없거나 바뀜: ${file}`); return sha256; };
  const shown = previews.entries.map((e) => ({
    ...pick(e, ['id', 'kind', 'items', 'option', 'screen', 'state', 'probe', 'heldItems', 'withDependencies', 'changesSha256', 'boxes', 'status', 'missingReason', 'linkedPreviewId']),
    files: [e.current, e.preview, e.elements].map((f) => f && same(f.file, f.sha256)),
  }));
  const c = previews.combination;
  const value = {
    checkpoint: 2, items: itemsShown(runDir), decisions: decisionsShown(runDir, 2), previews: shown, conflicts: previews.conflicts.filter((x) => x.resolution === 'remaining'),
    unchecked: c && pick(c, ['statesSkipped', 'probesSkipped', 'combinedOmitted']),
    draft: same('checkpoint-2/draft.html', manifest.draftSha256), images: manifest.images.map((i) => ({ ...i, sha256: same(`checkpoint-2/${i.file}`, i.sha256) })),
  };
  if (changed.length) throw new PfError(`${changed.join('\n')}\n시안과 제시본을 다시 만든 뒤 확인 2를 이어감`);
  return hashJson(value);
}

const SAID = ['answeredBy', 'userText'];
const APPROVED = ['presentedSha256', 'opened', 'changes', 'approvedItems', 'approvedCombos', 'sameAsRecommended', 'approvedWithoutPreview', 'heldByDependency'];
/** The hash of what was approved, by whom and in which words: for checkpoint 1 the rule, for checkpoint 2 the answer and its list with the items and decisions. */
const approvedHash = (runDir, a) => hashJson({ checkpoint: a.checkpoint, ...pick(a, SAID), ...(a.checkpoint === 1 ? { panel: a.approvedPanel ?? null }
  : { items: itemsShown(runDir), decisions: decisionsShown(runDir, 2), ...pick(a, APPROVED), ...(a.look ? { look: a.look } : {}) }) }); // approvals from before the look have none

const setsOf = (docs) => [...docs.values()].filter((d) => d.kind === 'change-set').map((d) => d.value);

/** Ends a command when the user stopped the run at a checkpoint. */
export function refuseStopped(runDir) {
  for (const n of [1, 2]) if (existsSync(join(runDir, fileOf(n))) && readJson(join(runDir, fileOf(n))).answer === 'stopped') throw new PfError(`확인 ${n} 에서 사용자가 중단함. 이 실행은 더 진행하지 않음`);
}
/** The approval of checkpoint n when it still holds. Without one, or after any change to what was approved, it throws. */
export function requireApproval(runDir, n) {
  const file = join(runDir, fileOf(n)), closed = readRun(runDir).checkpoints.find((c) => c.n === n)?.closedAt;
  if (!existsSync(file) || !closed) throw new PfError(`확인 ${n} 의 승인 기록이 없음. 답을 받은 뒤 다시 실행`);
  const a = readJson(file), problems = validate('approval', a);
  if (problems.length) failed(problems.map((p) => `${fileOf(n)} ${p}`));
  if (a.checkpoint !== n) throw new PfError(`${fileOf(n)} 이 다른 확인의 기록임`);
  if (a.answer === 'stopped') throw new PfError(`확인 ${n} 에서 사용자가 중단함. 이 실행은 더 진행하지 않음`);
  if (n === 1 && (!a.approvedPanel || presentedHash(runDir, 1) !== a.presentedSha256)) throw new PfError('확인 1에서 보인 후보안이나 결정이 승인 뒤 바뀜');
  if (approvedHash(runDir, a) !== a.approvedSha256) throw new PfError(`승인한 내용이 승인 뒤 바뀜: ${fileOf(n)} 의 해시와 다름`);
  if (n === 2) {
    const now = new Set(setsOf(loadRun(runDir)).map(hashJson));
    const gone = [...a.approvedItems.map((x) => [x.item, x.changesSha256]), ...a.approvedCombos.map((x) => [x.items.join('+'), x.changesSha256])].filter(([, h]) => h && !now.has(h));
    if (gone.length) throw new PfError(`승인한 변경 묶음이 승인 뒤 바뀜: ${gone.map(([id]) => id).join(', ')}`);
  }
  return a;
}

/** { file, candidate } of the approved panel: one of the prepared candidates, or the one picked for the answer. */
export function approvedCandidate(runDir) {
  const wanted = hashJson(requireApproval(runDir, 1).approvedPanel);
  for (const name of ['panel-candidates.json', 'panel-changed.json']) {
    const file = join(runDir, name), candidate = existsSync(file) && readJson(file).candidates.find((c) => hashJson(panelOf(c)) === wanted);
    if (candidate) return { file, candidate };
  }
  throw new PfError('승인한 규칙, 시드, SHA 와 같은 후보안이 없음');
}

// ---------- the answer to checkpoint 2 ----------

const isKeep = (t, option) => Boolean(t.decision.options.find((o) => o.id === option)?.keep) || (t.defaultAction === 'none' && option === t.decision.pick);
/** The recommended option, or the first one that changes something when the recommendation is to keep the screen. */
export function wordedOption(decisions, item) {
  const t = targetsOf(decisions).get(item);
  return (isKeep(t, t.decision.pick) && t.decision.options.find((o) => !isKeep(t, o.id))?.id) || t.decision.pick;
}
/** What an item is called: its title, or the words of the approved option when the title was written for another one. */
export function calledOf(decisions, { id, title }, approved) {
  if (!approved || approved.option === wordedOption(decisions, id)) return title;
  const { targets, options } = targetsOf(decisions).get(id).decision; // one answer to several items would give them one name
  return `${options.find((o) => o.id === approved.option).text} (승인한 안 ${approved.option}${targets.length > 1 ? `. 권고안의 제목: ${title}` : ''})`;
}
const KEPT = '권고안이 유지';
const byDefault = (t) => (t.defaultAction === 'implement' ? { option: t.decision.pick } : t.defaultAction === 'none' ? { option: null, status: 'rejected', reason: KEPT } : { option: null, status: 'deferred', reason: HELD[t.holdReason] });

/** What one change of the answer means for one item: { option } to build, or { option: null, status, reason }. */
function chosenBy(change, t) {
  const pickOption = (option) => {
    if (!t.decision.options.some((o) => o.id === option)) throw new PfError(`${t.decision.id} 에 없는 선택지: ${option}`, 2);
    return isKeep(t, option) ? { option: null, status: 'rejected', reason: '유지를 선택' } : { option };
  };
  if (change.unclear) return { option: null, status: 'deferred', reason: `답이 모호함: ${change.unclear}`, to: 'hold' };
  if (change.action === 'reject') return { option: null, status: 'rejected', reason: '사용자가 거절', to: 'reject' };
  if (change.choice) {
    const answer = t.decision.openQuestion?.choices[change.choice - 1];
    if (!answer) throw new PfError(`${t.decision.id} 에 없는 답 번호: ${change.choice}`, 2);
    return answer.leadsTo === 'hold' ? { option: null, status: 'deferred', reason: '남은 질문의 답이 보류', to: 'hold' } : { ...pickOption(answer.leadsTo), to: answer.leadsTo };
  }
  if (change.instruction && change.option && isKeep(t, change.option)) throw new PfError(`${change.target}: 선택지 ${change.option}(유지)와 수정 요청을 함께 적을 수 없음. option 없이 instruction 만 적음`, 2);
  if (change.instruction && !change.option && isKeep(t, t.decision.pick)) return { option: t.decision.options.find((o) => !isKeep(t, o.id))?.id ?? t.decision.pick, instruction: true };
  return { ...pickOption(change.option ?? t.decision.pick), instruction: Boolean(change.instruction) };
}

/** The items of one change of an answer: those of its decision, or the item itself. */
function itemsOf(decisions, targets, c) {
  const own = decisions.find((d) => d.id === c.target)?.targets.map((t) => t.item) ?? (targets.has(c.target) ? [c.target] : null);
  if (!own) throw new PfError(`없는 항목이나 결정: ${c.target}`, 2);
  if (c.choice && targets.has(c.target)) throw new PfError(`남은 질문의 답은 결정 번호로 적음: ${targets.get(c.target).decision.id}`, 2);
  return own;
}

/**
 * What an answer says of items that the words of the user do not name. `built`: not recommended, and the answer builds
 * them. `refused`: recommended, and the answer rejects them while others stay that nobody named either, so somebody
 * counted. A number as target is counted by the program.
 */
export function unsaidOf(run, answer) {
  const { decisions } = run, targets = targetsOf(decisions), list = recommendedOf(run).map((x) => x.id);
  const each = numberedAnswer({ ...answer, recommended: undefined }, recommendedOf(run)).changes.flatMap((c, i) => itemsOf(decisions, targets, c).map((id) => ({ id, c, counted: typeof answer.changes[i].target === 'number' })));
  const built = each.filter(({ id, c }) => !list.includes(id) && chosenBy(c, targets.get(id)).option), named = pointsAt(run, answer.userText, built.map((x) => x.id));
  const wordsOf = ({ id, c }) => { const d = targets.get(id).decision; return [d.openQuestion?.choices[c.choice - 1]?.text, d.options.find((o) => o.id === c.option)?.text].filter(Boolean); };
  const refused = each.filter(({ id, c }) => list.includes(id) && c.action === 'reject'), left = list.filter((id) => !refused.some((x) => x.id === id) && !named(id));
  return { built: built.filter((x) => !named(x.id, wordsOf(x))).map((x) => x.id), refused: answer.recommended || !left.length ? [] : refused.filter((x) => !x.counted && !named(x.id)).map((x) => x.id) };
}
/** An item that the answer builds although the user did not name it stays what it was. */
const leftAlone = (t) => ({ ...byDefault(t), reason: `${byDefault(t).reason}. 사용자의 말에 없어 승인하지 않음`, to: t.defaultAction });

/** The items that can be built from their change sets, and the ones that need a record because sets do not fit together. */
function fitTogether(base, sets, ids, options) {
  const redo = [];
  for (let left = [...ids], pool = sets; ;) {
    try {
      const chosen = left.length ? chooseSets(pool, left.map((item) => ({ item, option: options.get(item) }))) : [];
      composeSets(base, chosen);
      mergeStateSteps(chosen);
      return { chosen, redo };
    } catch (e) {
      const last = e instanceof ChangeError && e.items.filter((id) => left.includes(id)).sort(compareItems).at(-1); // earlier numbers keep their set
      if (!last) throw e;
      const without = pool.filter((s) => !(s.items.length > 1 && s.items.some((x) => x.item === last) && s.items.every((x) => left.includes(x.item) && options.get(x.item) === x.option)));
      if (e.code === 'combo' && without.length < pool.length) pool = without;
      else { left = left.filter((id) => id !== last); redo.push(last); }
    }
  }
}

/**
 * The approved list for an answer. `material` is { items, decisions, previews, sets, base } of the run, `base` the text
 * of base.html. Returns the fields of approval-2.json, the status of each item and the changes as they are recorded.
 * `unsaid` are the items that the answer builds without a word of the user.
 */
export function answerTwo({ items, decisions, previews, sets, base }, answer, unsaid = []) {
  const targets = targetsOf(decisions), named = new Map(), changes = [];
  for (const c of answer.changes) {
    const own = itemsOf(decisions, targets, c);
    for (const id of own) {
      if (named.has(id)) throw new PfError(`답에 두 번 나온 항목: ${id}`, 2);
      named.set(id, unsaid.includes(id) ? leftAlone(targets.get(id)) : chosenBy(c, targets.get(id)));
    }
    const first = own.find((id) => !unsaid.includes(id)) ?? own[0], t = targets.get(first), to = named.get(first);
    changes.push({ target: c.target, from: t.defaultAction === 'implement' ? t.decision.pick : t.defaultAction, to: to.to ?? to.option ?? c.option ?? t.decision.pick, userText: c.instruction ?? answer.userText,
      ...(c.choice ? { confidence: c.confidence, confidenceWhy: c.confidenceWhy } : {}) });
  }
  const state = new Map(items.map((x) => [x.id, { ...(named.get(x.id) ?? byDefault(targets.get(x.id))) }]));
  const ids = [...state.keys()].sort(compareItems), option = (id) => state.get(id)?.option ?? null, heldByDependency = [];
  const hold = (item, because, reason) => { Object.assign(state.get(item), { option: null, status: 'deferred', reason }); heldByDependency.push({ item, because }); };
  const holdDependents = () => {
    for (let again = true; again;) {
      again = false;
      for (const x of items) {
        const missing = option(x.id) && x.dependsOn.find((id) => !option(id));
        if (missing) { hold(x.id, missing, `의존 항목 ${missing} 을 구현하지 않음`); again = true; }
      }
    }
  };
  holdDependents();
  for (const a of ids) {
    for (const rival of targets.get(a).decision.options.find((o) => o.id === option(a))?.incompatibleWith ?? []) {
      if (!option(a) || option(rival.item) !== rival.option) continue;
      // What the user named stays. Between two of the same kind the earlier number stays.
      const [stays, goes] = [a, rival.item].sort((x, y) => named.has(y) - named.has(x) || compareItems(x, y));
      hold(goes, stays, `${stays} 의 선택지와 함께 쓸 수 없음`);
    }
  }
  holdDependents();

  const approved = ids.filter(option), options = new Map(approved.map((id) => [id, option(id)]));
  const isVisual = (id) => items.find((x) => x.id === id).display.final === 'visual';
  const previewOf = (id) => previews.entries.find((e) => e.kind !== 'combined' && e.items[0] === id && e.option === option(id) && e.status !== 'missing');
  const ownSet = (id) => ((!isVisual(id) || previewOf(id)) && sets.find((s) => s.items.length === 1 && s.items[0].item === id && s.items[0].option === option(id))) || null;
  const { chosen, redo } = fitTogether(base, sets, approved.filter(ownSet), options);
  const recommended = ids.filter((id) => targets.get(id).defaultAction === 'implement');
  const sameAsRecommended = approved.length === recommended.length && recommended.every((id) => option(id) === targets.get(id).decision.pick);
  if (sameAsRecommended && redo.length) throw new PfError(`점검한 권고 조합을 그대로 적용하지 못함: ${redo.join(', ')}. preview combine 을 다시 실행`);

  const approvedItems = approved.map((id) => {
    const set = chosen.find((s) => s.items.some((x) => x.item === id)), instruction = state.get(id).instruction ? ['user-instruction'] : [];
    const how = set ? { changesSha256: hashJson(set), appliedBy: set.items.length > 1 ? 'combo' : 'change-set', requiredReasons: instruction }
      : redo.includes(id) ? { changesSha256: hashJson(ownSet(id)), appliedBy: 'supplement', requiredReasons: ['combo', ...instruction] }
        : { changesSha256: null, appliedBy: 'supplement', requiredReasons: instruction.length ? instruction : ['no-preview-option'] };
    return { item: id, option: option(id), ...how, previewId: previewOf(id)?.id ?? null };
  });
  const status = Object.fromEntries(ids.map((id) => [id, option(id) ? { status: 'approved', reason: '' } : { status: state.get(id).status, reason: state.get(id).reason }]));
  return {
    changes, status,
    lists: {
      approvedItems, sameAsRecommended, heldByDependency: heldByDependency.sort((a, b) => compareItems(a.item, b.item)),
      approvedCombos: chosen.filter((s) => s.items.length > 1).map((s) => ({ items: s.items.map((x) => x.item).sort(compareItems), changesSha256: hashJson(s) })),
      approvedWithoutPreview: approvedItems.filter((a) => !a.changesSha256 || (!a.previewId && (isVisual(a.item) || a.option !== wordedOption(decisions, a.item)))).map((a) => a.item),
    },
  };
}

// ---------- reading the answer file ----------

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const KEYS = { 1: ['target', 'to', 'unclear'], 2: ['target', 'action', 'option', 'choice', 'confidence', 'confidenceWhy', 'instruction', 'unclear'] };
const WAYS = { 1: ['to', 'unclear'], 2: ['action', 'choice', 'instruction', 'unclear'] };
/** How many ways to change something `c` names. In checkpoint 2 an option without an instruction is one of its own. */
const waysOf = (c, n) => WAYS[n].filter((k) => c[k] !== undefined).length + Number(n === 2 && c.option !== undefined && !c.instruction);
const isChoice = (c) => Number.isInteger(c.choice) && c.choice > 0 && c.confidence >= 0 && c.confidence <= 1 && isText(c.confidenceWhy);
function checkChange(given, n, bad) {
  const c = given ?? {}, say = (message) => bad(`${c.target ?? '대상 없는 변경'}: ${message}`), odd = Object.keys(c).filter((k) => !KEYS[n].includes(k));
  if (!(isText(c.target) || (n === 2 && Number.isInteger(c.target))) || odd.length) say(`target 이 없거나 모르는 항목 ${odd.join(', ')}`);
  if (waysOf(c, n) !== 1) say('바꾸는 방법을 하나만 적음');
  for (const k of ['to', 'unclear', 'instruction', 'option'].filter((name) => c[name] !== undefined && !isText(c[name]))) say(`${k} 가 비어 있음`);
  if (c.action !== undefined && !['approve', 'reject'].includes(c.action)) say('action 은 approve, reject 가운데 하나');
  if (c.choice !== undefined && !isChoice(c)) say('choice 에는 1부터 세는 번호와 다시 산정한 confidence, confidenceWhy 가 필요함');
}
const PICKS = '권고 번호의 목록. 예: [1, 2]. 권고를 하나도 하지 않는 답이면 recommended 없이 changes 에 모두 거절로 적음';
function checkAnswer({ answer, answeredBy, userText, changes, candidate, rule, recommended }, bad) {
  if (!['approved', 'changed', 'stopped'].includes(answer)) bad('answer 는 approved, changed, stopped 가운데 하나');
  if (!['user', 'test'].includes(answeredBy)) bad('answeredBy 에 user 나 test 를 적음. user 는 사용자가 직접 답했을 때만 적고, 추측한 답은 기록하지 않음');
  if (typeof userText !== 'string' || !Array.isArray(changes)) bad('userText 는 글, changes 는 목록이어야 함');
  if (recommended !== undefined && !(Array.isArray(recommended) && recommended.length && new Set(recommended).size === recommended.length)) bad(`recommended 는 겹치지 않는 ${PICKS}`);
  if (answer !== 'changed' && (changes.length || candidate || rule || recommended)) bad(`${answer} 에는 바꿀 내용을 적지 않음`);
}
function readAnswer(file, n) {
  const a = readJson(file), bad = (why) => { throw new PfError(`답 파일: ${why}`, 2); };
  const unknown = Object.keys(a).filter((k) => !['answer', 'answeredBy', 'userText', 'changes', ...(n === 1 ? ['candidate', 'rule'] : ['recommended'])].includes(k));
  if (unknown.length) bad(`모르는 항목 ${unknown.join(', ')}`);
  const { answer, answeredBy, userText = '', changes = [], candidate, rule, recommended } = a, given = { answer, answeredBy, userText, changes, candidate, rule, recommended };
  checkAnswer(given, bad);
  for (const c of changes) checkChange(c, n, bad);
  const empty = answer === 'changed' && !changes.length && !recommended; // what to change is asked for once more
  if (!empty && !isText(userText)) bad('userText 에 사용자가 한 말을 그대로 적음. 고른 답이면 그 답의 글');
  return given;
}

// ---------- the answer to checkpoint 1 ----------

/** The candidate of a rule that was not prepared, picked from the source of the recommended one. */
async function redrawn(runDir, rule, recommended, { setup, ...io }) {
  const rules = join(runDir, 'panel-changed-rules.json'), out = join(runDir, 'panel-changed.json');
  writeJson(rules, { candidates: [{ id: 'changed', recommended: true, seed: recommended.seed, rule }] });
  const code = await setup(['plan', '--rules', rules, '--out', out, '--run', runDir], { cwd: runDir, ...io });
  if (code) throw new PfError('바꾼 규칙으로 패널을 다시 뽑지 못함. 답은 기록하지 않았고 확인 1은 열린 채임', code);
  const picked = readJson(out), problems = validate('panel-candidates', picked);
  if (problems.length) failed(problems.map((p) => `panel-changed.json ${p}`));
  const [chosen] = picked.candidates;
  if (chosen.origin.bundleSha256 !== recommended.origin.bundleSha256) throw new PfError(`바꾼 규칙을 권고안과 다른 원천에서 뽑음(${originName(chosen.origin)}). 답은 기록하지 않았고 확인 1은 열린 채임. panel-rules.json 에 그 규칙을 넣고 panel candidates 부터 다시 함`);
  io.stdout.write(`바꾼 규칙으로 다시 뽑음: ${chosen.members.length}명, 부족한 칸 ${chosen.shortage.length}개\n`);
  return chosen;
}

/** { approvedPanel, changes } of an answer to checkpoint 1. A rule that was not prepared is checked and picked now. */
async function answerOne(runDir, answer, io) {
  const { candidates } = readJson(join(runDir, 'panel-candidates.json')), { decisions } = readJson(join(runDir, 'decisions-1.json'));
  const recommended = candidates.find((c) => c.recommended);
  const changes = answer.changes.map((c) => {
    const d = decisions.find((x) => x.id === c.target);
    if (!d) throw new PfError(`없는 결정: ${c.target}`, 2);
    const from = d.options.find((o) => o.id === d.pick).text;
    return { target: c.target, from, to: c.to ?? from, userText: answer.userText };
  });
  if (new Set(changes.map((c) => c.target)).size !== changes.length) throw new PfError('답에 두 번 나온 결정이 있음', 2);
  const wanted = answer.changes.some((c) => c.to), given = [answer.candidate, answer.rule].filter(Boolean).length;
  if (given !== (wanted ? 1 : 0)) throw new PfError(wanted ? '바꾼 값에 맞는 candidate 나 rule 을 하나 적음' : '바꾼 값이 없는데 candidate 나 rule 이 있음', 2);
  if (!wanted) return { approvedPanel: panelOf(recommended), changes };
  const chosen = candidates.find((c) => c.id === answer.candidate || (answer.rule && hashJson(c.rule) === hashJson(answer.rule)));
  if (answer.candidate && !chosen) throw new PfError(`없는 후보안: ${answer.candidate}`, 2);
  if (chosen === recommended) throw new PfError('바꾼 값이 있는데 고른 규칙이 권고안과 같음', 2);
  return { approvedPanel: panelOf(chosen ?? await redrawn(runDir, answer.rule, recommended, io)), changes };
}

// ---------- pf.mjs checkpoint answer ----------

function openedEntry(runDir, n) {
  const entry = readRun(runDir).checkpoints.find((c) => c.n === n);
  if (!entry) throw new PfError(`열지 않은 확인: ${n}`);
  if (entry.closedAt) throw new PfError(`이미 답을 받은 확인: ${n}`);
  if (presentedHash(runDir, n) !== entry.presentedSha256) throw new PfError(`보인 뒤 내용이 바뀜. checkpoint open ${n} 으로 다시 보인 다음 답을 받음`);
  const old = n === 2 ? oldPreviews(runDir) : [];
  if (old.length) failed(old);
  return entry;
}

/** Whether the approved items were shown only in other pictures than they are built: together with others, or one item
 *  that has no picture of its own. Without a combined preview there is no such picture. */
export const unseenSet = ({ sameAsRecommended, approvedItems }, { entries }) => !sameAsRecommended && entries.some((e) => e.kind === 'combined')
  && (approvedItems.length > 1 || approvedItems.some((a) => entries.some((e) => e.status === 'combined-only' && e.items[0] === a.item && e.option === a.option)));

/** How the proposal was shown. Nobody approves one that was never opened; stopping needs no look. */
function openedFor(runDir, { answer }) {
  const { method } = readJson(join(runDir, 'checkpoint-2', 'manifest.json')).opened;
  if (method === 'not-tried' && answer !== 'stopped') throw new PfError('제시본을 아직 열지 않음. 답을 기록하지 않음. draft open 을 실행해 사용자가 본 뒤 답을 받아 checkpoint answer 2 를 다시 실행');
  return method;
}
/** Told wherever a question is due. A session asked with a tool that only takes the question and then slept for two hours. */
const THEN_END = "물은 뒤: 질문 도구가 사용자의 답을 바로 돌려주면 이어 감. 질문 도구가 없거나 접수만 알리면(request_user_input_async) 물음을 마지막 답으로 보내고 거기서 턴을 끝냄. 답은 다음 턴에 옴. sleep 같은 대기 도구나 되풀이 확인으로 기다리지 않음";
const UNPROVEN = '사용자의 답이 제시본을 연 뒤에 왔는지 세션 기록으로 확인하지 못함. 먼저 온 말이었으면 답이 아니므로 사용자에게 다시 물음';
/** Nobody answers a proposal before it is there. Refuses words that came earlier, and returns what is not known, or ''. */
function answeredAfter(runDir, entry, { answer, answeredBy }, env) {
  if (answer === 'stopped' || answeredBy !== 'user') return '';
  const { at } = readJson(join(runDir, 'checkpoint-2', 'manifest.json')).opened, shown = [entry.shownAt ?? entry.openedAt, at].filter(Boolean).sort().at(-1);
  const said = saidSince(env, Date.parse(shown));
  if (said === false) throw new PfError(`제시본을 연 뒤(${shown})에 온 사용자의 말이 없음. 답을 기록하지 않음. 그 전에 한 말은 제시본을 보고 한 답이 아님. test 로 바꿔 적지도 않음\n할 일: checkpoint open 2 의 출력과 제시본의 경로를 보이고 '물을 것' 을 물음. 답이 오면 checkpoint answer 2 를 다시 실행\n${THEN_END}`);
  return said ? '' : UNPROVEN;
}
/** What the reports and the last message say of an approval that no browser showed the proposal for. */
export const PATH_ONLY = '확인 2의 제시본을 브라우저로 열지 못하고 경로만 알린 채 승인받음';

/** The run of picks.mjs: what the numbers of the recommendations are made of. */
const picksRun = (runDir) => ({ plan: readable(runDir, 'screen-plan.json'), items: readable(runDir, 'items.json').items, decisions: readable(runDir, 'decisions-2.json').decisions });

/** The lines that send an answer back, or []. Once in a run: what is then still not named is not built. */
function sendBack(runDir, entry, { built, refused }) {
  if (entry.sentBack || !(built.length || refused.length)) return [];
  updateRun(runDir, (r) => { r.checkpoints.find((c) => c.n === 2).sentBack = true; });
  const run = picksRun(runDir), names = (ids) => ids.map((id) => `${id} ${run.items.find((x) => x.id === id).title}`).join(', '), { chosen } = picksOf(run);
  return ['답을 아직 기록하지 않음. 답 파일을 한 번 더 봄. 이 되돌림은 한 번뿐임',
    ...(built.length ? [`권고에 들지 않은 항목을 구현하라고 적었는데 userText 에 그 항목이나 결정을 가리키는 말이 없음: ${names(built)}`,
      '  사용자가 말하지 않은 항목이면 그 변경을 뺌. 말했으면 그 말을 userText 에 빠짐없이 적음. 사용자가 하지 않은 말을 지어 적지 않음', '  그대로 다시 실행하면 승인하지 않고 권고대로 둠'] : []),
    ...(refused.length ? [`권고한 항목을 거절로 나열했는데 userText 에 그 항목을 가리키는 말이 없음: ${names(refused)}`,
      `  "앞의 두 개만" 처럼 순서나 개수로 고른 말이면 나열을 모두 지우고 "recommended": [1, 2] 처럼 권고 번호만 적음. 어느 항목인지는 프로그램이 정하고 나머지 권고는 거절로 적음`, '  내용으로 고른 말이면 맞는지 본 뒤 그대로 다시 실행'] : []),
    '권고 번호', ...chosen.map((x, i) => `  ${i + 1}) ${x.id} ${x.text}`)];
}

/** { fields, status } of an answer: what the record holds beside the words of the user, and the status of every item. */
async function meaningOf(runDir, n, answer, io, unsaid) {
  if (answer.answer === 'stopped') return { fields: n === 2 ? { approvedItems: [], approvedCombos: [], sameAsRecommended: false, approvedWithoutPreview: [], heldByDependency: [] } : {}, status: null };
  if (n === 1) return { fields: await answerOne(runDir, answer, io), status: null };
  const docs = loadRun(runDir), of = (f) => docs.get(f).value;
  const { lists, changes, status } = answerTwo({ items: of('items.json').items, decisions: of('decisions-2.json').decisions, previews: of('previews.json'), sets: setsOf(docs), base: documentText(readFileSync(join(runDir, 'base.html'))) }, answer, unsaid);
  return { fields: { ...lists, changes }, status };
}

const FOLLOW_UP = { 1: '바꿀 결정과 값을 한 번 더 받음', 2: '바꿀 항목 번호와 내용을 한 번 더 받음' };

async function answerCheckpoint(runDir, n, file, io) {
  assertInputUnchanged(readRun(runDir));
  const entry = openedEntry(runDir, n), given = readAnswer(file, n), answer = n === 2 ? numberedAnswer(given, recommendedOf(picksRun(runDir))) : given, opened = n === 2 ? { opened: openedFor(runDir, answer), look: entry.look ?? countsOf(lookAt(runDir, PREVIEWS)) } : {}, unproven = n === 2 ? answeredAfter(runDir, entry, answer, io.env) : '';
  if (answer.answer === 'changed' && !answer.changes.length) {
    if (entry.inputFollowUps) throw new PfError('바꿀 내용이 다시 비어 있음. 추측하지 않고 저장한 채 멈춤. 재개하면 같은 확인을 이어감');
    countFollowUp(runDir, n);
    io.stdout.write(`바꿀 내용이 비어 있음. ${FOLLOW_UP[n]}. 예: ${exampleAnswer(readable(runDir, `decisions-${n}.json`).decisions, n)}\n새 권고나 그림은 보이지 않음\n${THEN_END}\n`);
    return 1;
  }
  const unsaid = n === 2 ? unsaidOf(picksRun(runDir), given) : { built: [], refused: [] }, back = sendBack(runDir, entry, unsaid);
  if (back.length) {
    io.stdout.write(`${back.join('\n')}\n`);
    return 1;
  }
  const { fields, status } = await meaningOf(runDir, n, answer, io, unsaid.built);
  const record = { schemaVersion: 1, checkpoint: n, presentedSha256: entry.presentedSha256, approvedSha256: '', answeredAt: new Date().toISOString(), ...pick(answer, SAID), answer: answer.answer, changes: [], ...opened, ...fields };
  record.approvedSha256 = approvedHash(runDir, record);
  const docs = loadRun(runDir);
  docs.set(fileOf(n), { kind: 'approval', value: record, sha256: '' });
  if (status) docs.set('status.json', { kind: 'status', value: { schemaVersion: 1, items: status }, sha256: '' });
  // Records of an approval are written in the next step, so the rules of that step do not apply yet.
  const problems = checkDocs(docs, { groups: ['opinions', 'items', 'run', 'previews'] });
  if (problems.length) failed(problems);
  writeJson(join(runDir, fileOf(n)), record);
  if (status) writeJson(join(runDir, 'status.json'), { schemaVersion: 1, items: status });
  if (n === 1) finishCandidates(runDir);
  closeCheckpoint(runDir, n); // last: until then the same answer can be given again
  io.stdout.write(`${[...reportOf(n, record, status, answer, docs), ...(unproven ? [unproven] : []), ...(n === 2 && record.answer !== 'stopped' ? [`다음: ${SHOW_READ} 턴을 끝내지 않고 이어서 승인 내용 기록, modify compose`] : [])].join('\n')}\n`);
  return 0;
}

/** Told with what comes after it: a session that is only told to send something may end its turn with it. */
const SHOW_READ = "'승인으로 적은 것' 부터의 목록을 중간 글로 줄이지 않고 옮겨 보이고(답을 잘못 옮겼으면 사용자가 바로 알게 함),";
/** What was made of the answer, with the names. The user reads it and sees at once when an item was taken for another one. */
function understood(record, status, docs) {
  const { items } = docs.get('items.json').value, { decisions } = docs.get('decisions-2.json').value, approvedOf = (x) => record.approvedItems.find((a) => a.item === x.id);
  const list = (what, of, why) => { const here = items.filter((x) => of(status[x.id])); return [`${what} ${here.length}건`, ...here.map((x) => `  ${x.id} ${calledOf(decisions, x, approvedOf(x))}${why ? `: ${status[x.id].reason}` : ''}`)]; };
  const kept = (s) => s.status === 'rejected' && s.reason.startsWith(KEPT);
  return [...list('승인으로 적은 것', (s) => s.status === 'approved'), ...list('거절로 적은 것', (s) => s.status === 'rejected' && !kept(s), true), ...list('보류로 둔 것', (s) => s.status === 'deferred', true),
    ...(items.some((x) => kept(status[x.id])) ? list('현재 화면을 유지하는 것', kept, true) : [])];
}

function reportOf(n, record, status, answer, docs) {
  if (record.answer === 'stopped') return [`확인 ${n}: 중단. 지금까지의 결과를 저장하고 끝냄`];
  const out = [`확인 ${n}: 답을 기록함. 승인 해시 ${record.approvedSha256}`];
  for (const c of answer.changes.filter((x) => x.unclear)) out.push(`모호해서 ${n === 1 ? '권고값을 유지함' : '보류함'}: ${c.target}(${c.unclear})`);
  if (n === 1) return [...out, ...record.changes.filter((c) => c.from !== c.to).map((c) => `바꿈: ${c.target} ${c.from} 에서 ${c.to}`)];
  const say = (what, list) => { if (list.length) out.push(`${what}: ${list.join(', ')}`); };
  out.push(...understood(record, status, docs));
  say('의존이나 선택지 때문에 자동으로 보류', record.heldByDependency.map((h) => `${h.item}(${h.because})`));
  say('시안 없이 승인', record.approvedWithoutPreview);
  say('승인 내용 기록이 필요함', record.approvedItems.filter((a) => a.requiredReasons.length).map((a) => `${a.item}(${a.requiredReasons.join(', ')})`));
  if (record.opened === 'path-only') out.push(`${PATH_ONLY}. 그림을 보여 준 뒤 승인받았다고 말하지 않음. 최종 보고에 적음`);
  if (record.look.unseen) out.push(`${unlooked(record.look)}. 확인했다고 말하지 않음. 최종 보고에 적음`);
  if (unseenSet(record, docs.get('previews.json').value)) out.push('보지 못한 조합: 승인한 조합이 모음 시안과 다름. 최종 보고에 적음');
  return out;
}

// ---------- pf.mjs checkpoint open ----------

/** Why checkpoint 2 cannot open because previews are missing, or ''. An item that keeps the screen needs no preview. */
export function previewShortfall({ items, decisions, previews, limits }) {
  const targets = targetsOf(decisions);
  const states = items.filter((x) => x.display.final === 'visual' && targets.get(x.id).defaultAction !== 'none')
    .map((x) => previews.entries.find((e) => e.kind !== 'combined' && e.items[0] === x.id && e.option === targets.get(x.id).decision.pick)?.status ?? 'missing').filter((s) => s !== 'no-visible-change');
  const missing = states.filter((s) => s === 'missing').length;
  if (states.length && missing === states.length) return `시안이 필요한 항목 ${states.length}건이 모두 시안 없음`;
  return missing >= limits.missingMin && missing > states.length * limits.missingShare ? `시안 없음 ${missing}건이 필요한 ${states.length}건의 ${Math.round(limits.missingShare * 100)}%를 넘음` : '';
}

const REDRAW = 'preview build, preview combine --set recommended, draft build 순서로 실행';
/** Why the words of the proposal are not settled, with what to run, or []. */
function openTexts(runDir) {
  const unagreed = unagreedScreenTexts(runDir), settled = ['done', 'skipped'].includes(readRun(runDir).phases.wording.status);
  const [why] = unagreed.length ? [`합의하지 않은 화면 문구: ${unagreed.join(', ')}`] : [...openWording(runDir), ...(settled ? [] : ['문안 합의를 마치지 않음'])];
  return why ? [`${why}. 순서: wording extract, 합의 회차, wording apply, 바뀐 화면 문구를 쓰는 변경 묶음 고치기, ${REDRAW}. 바뀐 화면 문구가 없으면 wording apply 다음에 draft build`] : [];
}

/** Screen texts that a consensus took out or gave back and that the run does not use any more. */
function formerTexts(runDir, current) {
  const dir = join(runDir, 'wording'), agreed = { 'items.json': agreedTexts(runDir, 'items.json'), 'copy.json': agreedTexts(runDir, 'copy.json') };
  const maps = existsSync(dir) ? ['', ...readdirSync(dir).filter((n) => /^after-\d+$/.test(n))].map((n) => join(dir, n, 'map.json')).filter((f) => existsSync(f)) : [];
  const texts = maps.flatMap((f) => readJson(f).entries).flatMap((e) => e.places.filter((p) => p.file === 'copy.json' || (p.file === 'items.json' && p.path.includes('wording'))).flatMap((p) => [e.text, agreed[p.file].of(e.text)]));
  return [...new Set(texts)].filter((t) => !current.includes(t));
}

/**
 * Why the previews do not show the change sets and the agreed words as they are now, with what to run, or [].
 * An edit is taken to write a former text when its new part holds it as whole words, not inside a text of now, and its
 * old part does not.
 */
function oldPreviews(runDir) {
  const docs = loadRun(runDir), of = (f) => docs.get(f).value, sets = setsOf(docs), { entries, combination: c } = of('previews.json'), now = new Set(sets.map(hashJson)), out = [];
  const checked = () => { try { return hashSets(chooseSets(sets, c.items)) === c.setSha256; } catch (e) { if (e instanceof ChangeError) return false; throw e; } };
  const stale = [...new Set(entries.filter((e) => e.kind !== 'combined' && e.status !== 'missing' && e.changesSha256.some((h) => !now.has(h))).flatMap((e) => e.items))].sort(compareItems);
  if (stale.length) out.push(`시안을 만든 뒤 변경 묶음이 바뀐 항목: ${stale.join(', ')}. ${REDRAW}`);
  else if (c && !checked()) out.push(`권고 조합을 점검한 뒤 변경 묶음이 바뀜. ${REDRAW}`);

  const plain = (s) => s.replace(/\\(["'`])/g, '$1').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const current = [...of('items.json').items.flatMap((x) => x.wording.map((w) => w.after)), ...of('copy.json').entries.map((e) => e.text)].map((t) => t.trim()).filter(Boolean);
  const former = formerTexts(runDir, current).map((text) => ({ text, around: current.filter((t) => t.includes(text)).map(plain), word: new RegExp(`(?<![\\p{L}\\p{N}_])${plain(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u') }));
  for (const set of sets) {
    const left = former.filter(({ word, around }) => set.edits.some((e) => !word.test(plain(e.find)) && word.test(around.reduce((s, t) => s.replaceAll(t, '\n'), plain(e.text)))));
    if (left.length) out.push(`${set.items.map((x) => `${x.item}-${x.option}`).join('+')} 의 변경 묶음에 옛 문구가 남음(${left.map((f) => f.text).join(', ')}). 확정 문구로 고친 뒤 ${REDRAW}`);
  }
  return out;
}

/** Why the proposal does not show the words and the change sets of now, or []. Asked before the draft is made and before it is shown. */
export function unsettled(runDir) {
  const texts = openTexts(runDir);
  if (texts.length) return texts;
  // what the user saw already is not sent back
  const docs = loadRun(runDir), wrong = [...(readRun(runDir).checkpoints.some((c) => c.n === 2) ? [] : countedVoices(docs)), ...otherAsked(runDir, docs)];
  return wrong.length ? wrong.map((l) => `${l}. 고친 뒤 items check, wording extract 부터 다시 실행`) : oldPreviews(runDir);
}

const PROPOSAL = ['screen-plan.json', 'items.json', 'decisions-2.json', 'copy.json', 'previews.json', 'opinions.json', 'checkpoint-2/manifest.json'];
function readyToOpen(runDir, n) {
  const needed = n === 1 ? ['panel-candidates.json', 'decisions-1.json'] : PROPOSAL, docs = loadRun(runDir);
  const absent = needed.filter((f) => !docs.has(f));
  if (absent.length) throw new PfError(`확인 ${n} 에 보일 파일이 없음: ${absent.join(', ')}`, 2);
  if (n === 2) requireApproval(runDir, 1);
  const problems = checkRun(runDir);
  if (problems.length) failed(problems);
  if (n === 1) return presentedHash(runDir, 1);
  const of = (f) => docs.get(f).value, items = of('items.json').items;
  const shortfall = previewShortfall({ items, decisions: of('decisions-2.json').decisions, previews: of('previews.json'), limits: readRun(runDir).previewLimits });
  if (shortfall) throw new PfError(`확인 2를 열지 않음. ${shortfall}`);
  if (!of('opinions.json').frozenSha256) problems.push('의견을 동결하지 않음');
  problems.push(...unsettled(runDir), ...exposures(runDir, ['checkpoint-2'], { originals: true }));
  if (problems.length) failed(problems);
  const hash = presentedHash(runDir, 2);
  if (of('checkpoint-2/manifest.json').presentedSha256 !== hash) throw new PfError('제시본을 만든 뒤 항목이나 시안이 바뀜. draft build 를 다시 실행');
  return hash;
}

const countsOf = ({ pictures, left }) => ({ pictures, unseen: left });
/** { pictures, unseen } of the previews. Refuses pictures that nobody looked at unless `why` says why nobody can. */
function lookedAt(runDir, why, again) {
  const look = lookAt(runDir, PREVIEWS);
  if ((look.left || (look.open.length && !again)) && !why) throw new PfError(`확인 2를 열지 않음. 시안 ${toLook(look)}. 변경 묶음을 쓰지 않은 검토 에이전트 하나에 맡기고, 띄울 수 없으면 세션이 직접 열어 봄. 그 뒤 checkpoint open 2 를 다시 실행\n그림을 열 수 없는 실행이면 checkpoint open 2 --no-look '<까닭>'. 그러면 확인 2의 글과 최종 보고에 아무도 보지 않은 그림이라고 나옴`);
  return countsOf(look);
}

/** Ends the phase of the candidates with the files as they are shown now. After the answer no command could do it. */
function finishCandidates(runDir) {
  const inputs = hashInputs(runDir, ['screen-plan.json']);
  if (canSkip(runDir, 'candidates', inputs).skip) return;
  if (readRun(runDir).phases.candidates.status !== 'running') beginPhase(runDir, 'candidates', inputs);
  finishPhase(runDir, 'candidates', ['panel-candidates.json', 'decisions-1.json']);
}

/** One of the last two lines of `checkpoint open`: an agent acts on what it read last, and that was only the questions. */
const NO_RING = '묻기 전에: 이 실행이 건 예약이 있으면 거둠(ScheduleWakeup 의 stop: true, CronDelete). 그래도 물은 뒤에 예약이나 알림이 다시 부르면 새 요약을 쓰지 않고, 권고와 확신이 든 그 물음의 글 전체를 그대로 다시 냄';
const SHOW_FIRST = "먼저 할 일: 질문 도구를 부르거나 번호 목록으로 묻기 전에, 이 출력의 처음부터 '물을 것' 앞까지를 대화에 그대로 옮겨 보임. 요약하거나 다시 짜면 훅이 되돌려 같은 글을 한 번 더 씀(Claude Code). 결정마다 권고, 근거, 확신을 보이지 않고 받은 답은 승인이 아님";

/** A picture that the model opens for itself is on no screen of the user, and sessions said that they had shown it. */
const UNSEEN = '그림을 읽는 도구로 연 그림은 모델만 봄. 사용자에게 보였다고 말하지 않음';

async function openAndShow(runDir, n, stdout, noLook) {
  const run = readRun(runDir), entry = run.checkpoints.find((c) => c.n === n);
  assertInputUnchanged(run);
  if (![1, 2].includes(n) || entry?.closedAt || (n === 2 && !run.checkpoints.length)) openCheckpoint(runDir, n); // throws with the reason
  const hash = readyToOpen(runDir, n), look = n === 2 ? { look: lookedAt(runDir, noLook, Boolean(entry)) } : {};
  if (n === 1) finishCandidates(runDir);
  const { resumed } = openCheckpoint(runDir, n);
  updateRun(runDir, (r) => {
    const c = r.checkpoints.find((x) => x.n === n);
    Object.assign(c, look);
    if (c.presentedSha256 !== hash) Object.assign(c, { presentedSha256: hash, shownAt: new Date().toISOString() });
  });
  const state = !resumed ? '처음 보임. 아직 답을 받지 않음' : entry.presentedSha256 === hash ? '이어감. 보인 내용이 그대로임' : '이어감. 내용이 바뀌어 다시 보임';
  const shown = [...(n === 1 ? summaryOne(runDir) : summaryTwo(runDir, look.look, noLook)), ...decisionLines(runDir, n)];
  noteToSend(runDir, n, shown.join('\n'));
  stdout.write(`${[`확인 ${n}: ${state}`, ...shown, ...questions(runDir, n), ...(n === 2 && readable(runDir, 'checkpoint-2/manifest.json').opened.method === 'path-only' ? [UNSEEN] : []), NO_RING, SHOW_FIRST, THEN_END].join('\n')}\n`);
  return 0;
}

// ---------- what the conversation shows ----------

const readable = (runDir, f) => readJson(join(runDir, f));
const FALLBACK = { 'tier2-then-tier3': '2단계, 3단계 순으로 채움', none: '채우지 않음' };
const occupationsOf = (rule) => [1, 2, 3].map((t) => [t, rule.occupations.filter((o) => o.tier === t).map((o) => occupationName(o.value))]).filter(([, list]) => list.length).map(([t, list]) => `${t}단계 ${list.join(', ')}`).join(' / ') || '모든 직업';
/** Who does not work according to the registry of the setup skill: { label, pattern }, or null when that edition cannot tell. */
const nonWorkerOf = (country) => readJson(join(dirname(dirname(findSetup())), 'assets', 'registry.json')).editions[country]?.nonWorker ?? null;
/** Whom a rule leaves out as not working, or how many of them the panel has. */
function nonWorkers({ rule, members }) {
  const known = nonWorkerOf(rule.country), name = `비근로자${known ? `(${known.label})` : ''}`;
  if (rule.workforce) return `제외한 집단: ${name}`;
  return `제외한 집단: 없음. ${known ? `${name} ${members.filter((m) => new RegExp(known.pattern).test(m.occupation)).length}명` : '이 국가판에는 비근로자를 가르는 값이 없음'}`;
}
const cellsOf = ({ rule, members }) => rule.bands.map(([from, to]) => {
  const here = members.filter((m) => m.age >= from && m.age <= to);
  return `${from}-${to} ${[...new Set(members.map((m) => m.sex))].sort().map((sex) => `${sex} ${here.filter((m) => m.sex === sex).length}명`).join(', ')}`;
}).join(' / ');
/** What the program knows of the screens: it replayed them, and what was written down of each picture. */
function capturedLine(runDir) {
  const { pictures, left } = lookAt(runDir, SHOTS);
  return pictures ? [`화면 조사: 화면 계획의 상태를 모두 재생해 캡처함. 캡처 ${pictures}장 가운데 열어 보고 본 것을 적은 그림 ${pictures - left}장`] : [];
}
function summaryOne(runDir) {
  const out = capturedLine(runDir), none = (list) => list.join(', ') || '없음';
  for (const c of readable(runDir, 'panel-candidates.json').candidates) {
    const tiers = [...new Set(c.members.map((m) => m.tier))].sort().map((t) => `${t}단계 ${c.members.filter((m) => m.tier === t).length}명`);
    out.push(`후보안 ${c.id}${c.recommended ? '(권고)' : ''}: ${c.rule.country}, ${c.rule.audience}, ${c.rule.size}명, 연령 ${c.rule.bands.map((b) => b.join('-')).join(' / ')}, ${c.rule.workforce ? '직장인만' : '직장인 한정 없음'}`,
      `  대상 직업: ${occupationsOf(c.rule)}`, `  부족할 때의 처리: ${FALLBACK[c.rule.shortageFallback]}`,
      `  연령과 성별: ${cellsOf(c)}`, `  ${nonWorkers(c)}`, `  직업 일치: ${tiers.join(', ')}`, `  부족한 칸: ${none(c.shortage.map((s) => `${s.band} ${s.sex} ${s.got}/${s.want}명`))}`, `  제외한 직업: ${none(c.rule.excludedOccupations.map(occupationName))}`, `  가정: ${none(c.rule.assumptionFields.map((f) => ASSUMPTION[f]))}`,
      `  시드 ${c.seed}, SHA ${c.sha}`, `  원천: ${originName(c.origin)}`);
  }
  out.push('연령과 성별의 균등 할당은 설계 선택이며 인구 비율이 아님', '승인 대상은 명단이 아니라 추출 규칙, 부족할 때의 처리, 시드, SHA, 원천');
  const below = readable(runDir, 'decisions-1.json').decisions.filter((d) => d.belowThreshold);
  if (below.length) out.push(`확신 미달 ${below.length}건`, ...below.map((d) => `  ${d.id} ${d.openQuestion.question} ${choicesOf(d)}`));
  if (existsSync(join(runDir, 'coverage.json'))) {
    const { unpressed, notReached } = readable(runDir, 'coverage.json');
    out.push(`참고. 도달하지 못한 화면: ${none(notReached.map((x) => `${x.what}(${x.reason})`))}`, `참고. 누르지 않은 요소: ${none(unpressed.map((x) => `${x.screen} ${x.name ? `${x.name}${unpressed.some((y) => y !== x && y.screen === x.screen && y.name === x.name) ? `(${x.selector})` : ''}` : x.selector}`))}`);
  }
  return [...out, ...TIMES];
}
/** The measured part of the time and of the agents still to come. Nothing here is a guess. The cost is told here because no later place may ask. */
const TIMES = ['승인 뒤에 걸리는 시간. 전체 실행 네 번에서 잰 단계만 적음(화면 4~11개, 의견 25~30건, 개선 항목 9~14건). PC 와 화면 수에 따라 다름',
  '  시안 제작 5.8~15.4분, 조합 점검 5.3~16.3분, 개선본 구현에서 비교까지 11.5~18.7분, 마감 1.1~9.5분',
  '  다른 에이전트 단계(패널 요약, 의견, 의견 대조, 항목, 문안 합의)와 답을 기다리는 시간은 재지 않음. 전체 시간은 이보다 김',
  '승인 뒤에 드는 비용. 하위 에이전트를 많이 띄움. 의견 25건인 실행 하나에서 시안 제작 전까지 37번(의견 5, 대조 2, 문안 합의 5회차 30)이었고, 시안, 브리핑, 보고서에서 더 띄움. 금액은 재지 않음',
  '  비용 때문에 줄이거나 그만두려면 지금 답함. 승인하면 확인 2까지 비용이나 진행 여부를 다시 묻지 않음'];

const WORDINGS = 8;
/** A picture had one of the two things that its item asks for. The session said so once, and not when it sent the text again. */
export const PARTIAL = '고침의 일부만 담은 시안', APART = '권고 안의 글이 항목의 고침과 다름';
const OPENED = { browser: '기본 브라우저로 열었음', 'path-only': '제시본을 브라우저로 열지 못해 그림을 보여 드리지 못했습니다. 위 파일을 직접 열어 보신 뒤 답해 주십시오. 다른 PC 에서 보시려면 checkpoint-2 폴더를 통째로 옮기시면 됩니다', 'not-tried': '아직 열지 않음. draft open 을 실행해 보인 뒤 답을 받음' };
function summaryTwo(runDir, look, noLook) {
  const { items } = readable(runDir, 'items.json'), { decisions } = readable(runDir, 'decisions-2.json'), previews = readable(runDir, 'previews.json'), { opened } = readable(runDir, 'checkpoint-2/manifest.json');
  const targets = targetsOf(decisions), c = previews.combination, out = [], count = (type) => items.filter((x) => x.display.final === type).length;
  const list = (what, lines) => { if (lines.length) out.push(`${what} ${lines.length}건`, ...lines.map((l) => `  ${l}`)); };
  out.push(`제시본: ${join(runDir, 'checkpoint-2', 'draft.html')}`, OPENED[opened.method]);
  if (look.pictures) out.push(look.unseen ? `${unlooked(look)}. 까닭: ${noLook}` : `시안 그림 ${look.pictures}장을 열어 보고 본 것을 적음(${PREVIEWS})`);
  out.push(`전체 ${items.length}건, 화면 변경 항목 ${count('visual')}건, 문구 변경 항목 ${count('wording')}건, 권고대로 승인하면 구현 ${[...targets.values()].filter((t) => t.defaultAction === 'implement').length}건`);
  out.push(`이 실행이 한 일. 확인 2의 글과 결과 보고에 숫자를 새로 쓰지 않고 이 줄을 씀`, ...madeLines(runDir).map((l) => `  ${l}`));
  const picks = picksOf(picksRun(runDir)), lines = (part, number) => part.map((x, i) => `  ${number ? `${i + 1}) ` : ''}${x.id} ${x.text}`);
  if (picks.chosen.length) out.push(`권고(구현) ${picks.chosen.length}건. ${COUNTED}`, ...lines(picks.chosen, true));
  if (picks.rest.length) out.push(`권고에 들지 않음 ${picks.rest.length}건. ${NOT_COUNTED}`, ...lines(picks.rest));
  const held = (reason) => items.filter((x) => targets.get(x.id).holdReason === reason);
  list('시안 없음', held('no-preview').map((x) => `${x.id} ${x.title}(${NO_PREVIEW[previews.entries.find((e) => e.kind !== 'combined' && e.items[0] === x.id && e.status === 'missing')?.missingReason] ?? '사유 없음'})`));
  list(PARTIAL, partialHere(runDir).map((p) => `${p.item} ${items.find((x) => x.id === p.item).title}: ${leftOutLine(p.words)}`));
  list(APART, otherChange(loadRun(runDir)).map((x) => `${x.id} 안 ${x.option}(${x.items.join(', ')}): ${otherLine(x)}`));
  list('남은 충돌', previews.conflicts.filter((x) => x.resolution === 'remaining').map((x) => `${x.items.map((id) => (id === DOC_ITEM ? '문서' : id)).join(', ')}: ${x.why}`));
  list('조합 미점검', [...c.statesSkipped.map((s) => `상태 ${s.screen}:${s.state}`), ...c.probesSkipped.map((p) => `확인 조작 ${p.id}(${p.reason})`)]);
  list('모음 시안 없음', c.combinedOmitted.map((s) => `${s.screen}:${s.state}(${s.reason === 'limit' ? '상한' : '재생하지 못함'})`));
  list('되돌리기 어려운 변경', items.filter((x) => x.irreversible).map((x) => `${x.id} ${x.title}`));
  list('확신 미달. 기본 권고는 보류', decisions.filter((d) => d.belowThreshold).map((d) => `${d.id}(${d.targets.map((t) => t.item).join(', ')}) ${d.openQuestion.question} ${choicesOf(d)}`));
  // The words of the items that change only words come first. Those of the others are in the pictures too.
  const changing = items.filter((x) => targets.get(x.id).defaultAction !== 'none').sort((a, b) => (b.display.final === 'wording') - (a.display.final === 'wording'));
  const wording = changing.flatMap((x) => x.wording.map((w) => `  ${x.id}${w.at ? `(${w.at.split(':')[0]} 화면)` : ''} ${w.objectLabel}: ${w.before ?? '없음'} 에서 ${w.after}`));
  if (wording.length) out.push(`바뀌는 문구 ${wording.length}개`, ...wording.slice(0, WORDINGS));
  if (wording.length > WORDINGS) out.push(`  나머지 ${wording.length - WORDINGS}개는 제시본에서 확인`);
  return out;
}
const choicesOf = (d) => d.openQuestion.choices.map((x, i) => `${i + 1}) ${x.text}(${x.leadsTo === 'hold' ? '보류' : `안 ${x.leadsTo}`})`).join(' ');

const optionsText = (d, n) => d.options.map((o) => `${o.id}) ${o.text}${o.id === d.pick ? '(권고)' : n === 2 && !o.keep && !o.previewIds.length ? ' 시안 없음(대안)' : ''}`).join(' ');
/** Every decision with its options, the recommended one, why, and how sure. checkRun refused an empty one, so all of it is there. */
function decisionLines(runDir, n) {
  const { decisions } = readable(runDir, `decisions-${n}.json`), list = n === 2 ? recommendedOf(picksRun(runDir)).map((x) => x.id) : [];
  const target = (t) => `${t.item}${t.holdReason ? ` 보류: ${HELD[t.holdReason]}` : ''}${list.includes(t.item) ? ` 권고 ${list.indexOf(t.item) + 1}번` : ''}`;
  return [`결정 ${decisions.length}건`, ...decisions.flatMap((d) => [`  ${d.id}${d.targets.length ? `(${d.targets.map(target).join(', ')})` : ''}: ${optionsText(d, n)}`,
    `    근거: ${d.why}`, `    확신 ${d.confidence.toFixed(2)}${d.belowThreshold ? '(확신 미달)' : ''}. 확신의 근거: ${d.confidenceWhy}`])];
}

/**
 * An answer that changes a part, made of the items and options of this run, so that the user may give it as it stands.
 * At checkpoint 2 it rejects up to two items that would be built and answers the first open question.
 */
export function exampleAnswer(decisions, n) {
  const say = (...parts) => [...parts.filter(Boolean), '나머지는 권고대로'].join(', ');
  if (n === 1) {
    const [{ d, o }] = decisions.flatMap((d) => d.options.filter((o) => o.id !== d.pick).map((o) => ({ d, o }))).sort((a, b) => Boolean(a.o.keep) - Boolean(b.o.keep) || a.o.text.length - b.o.text.length);
    return say(`${d.id}: ${o.text}`);
  }
  const open = decisions.find((d) => d.openQuestion), others = decisions.filter((d) => d !== open).flatMap((d) => d.targets.map((t) => ({ ...t, d })));
  const built = others.filter((t) => t.defaultAction === 'implement').slice(0, 2).map((t) => t.item);
  if (built.length || open) return say(built.length && `${built.join(', ')} 거절`, open && `${open.id}: 1번`);
  const [{ item, defaultAction, d }] = others;
  return say(defaultAction === 'hold' ? `${item} 승인` : `${item}: ${d.options.find((o) => o.id !== d.pick).id}안`);
}

const TOOLS = [{ name: 'Claude Code AskUserQuestion', questions: 4, options: 4 }, { name: 'Codex request_user_input', questions: 3, options: 3 }];
/**
 * The calls of a question tool that hold every question: `questions` in a call and `options` to press in a question at
 * most. `asked` is [{ id, choices: [{ key, pick }] }]. A choice that does not fit is in `rest`, for the text of the
 * question; the recommended one always fits.
 */
export function toolCalls(asked, { questions, options }) {
  const fitted = asked.map(({ id, choices }) => {
    const press = [...choices].sort((a, b) => Boolean(b.pick) - Boolean(a.pick)).slice(0, options), keys = (pressed) => choices.filter((c) => press.includes(c) === pressed).map((c) => c.key);
    return { id, press: keys(true), rest: keys(false) };
  });
  return Array.from({ length: Math.ceil(fitted.length / questions) }, (_, i) => fitted.slice(i * questions, (i + 1) * questions));
}
/** One tool takes fewer questions in a call: a user who had said "as recommended" was asked again, and the run stood still for two turns. */
const restOf = (calls) => (calls.length < 2 ? [] : [`    호출 1 에서 전체를 권고대로 승인받았거나(말로 한 답도 같음) 중단이면 남은 호출을 부르지 않음. 권고대로면 묻지 않은 결정(${calls.slice(1).flat().map((q) => q.id).join(', ')})도 권고대로임. 호출 1 에서 바꾼 결정이 있거나 '일부 변경' 이면 이어서 부름`]);
const callLines = (asked) => TOOLS.map((tool) => [tool, toolCalls(asked, tool)]).flatMap(([tool, calls]) => [`  ${tool.name}(질문 ${tool.questions}개, 선택지 ${tool.options}개까지)`,
  ...calls.map((call, i) => `    호출 ${i + 1}: ${call.map((q) => `${q.id}[${q.press.join(', ')}]${q.rest.length ? ` 질문 글에 적고 기타로 받음[${q.rest.join(', ')}]` : ''}`).join(' / ')}`), ...restOf(calls)]);
const WHOLE = ['권고대로 승인', '일부 변경', '중단'];

function questions(runDir, n) {
  const { decisions } = readable(runDir, `decisions-${n}.json`), asked = decisions.filter((d) => d.ask);
  const options = (d) => (d.openQuestion ? `${d.openQuestion.question} ${choicesOf(d)}` : optionsText(d, n));
  const choices = (d) => (d.openQuestion ? d.openQuestion.choices.map((c, i) => ({ key: `${i + 1}` })) : d.options.map((o) => ({ key: o.id, pick: o.id === d.pick })));
  const byNumber = n === 2 ? picksOf(picksRun(runDir)).example : '';
  return ['물을 것', `  전체 승인: ${WHOLE.join(' / ')}`, ...asked.map((d) => `  ${d.id}: ${options(d)}`), `  일부 변경에 적을 예: ${exampleAnswer(decisions, n)}`, ...(byNumber ? [`  번호로 고르는 예: ${byNumber}`] : []),
    '질문 도구의 한도에 맞춘 묶음. 쓰는 도구의 것만 차례로 부르고, 답을 모두 모아 한 번에 기록함', ...callLines([{ id: '전체 승인', choices: WHOLE.map((key) => ({ key })) }, ...asked.map((d) => ({ id: d.id, choices: choices(d) }))])];
}

// ---------- commands ----------

const RUN_OPTION = { run: { type: 'string' } };
const numberOf = (positionals) => {
  if (positionals.length !== 1 || !/^\d+$/.test(positionals[0])) throw new PfError('확인 번호를 하나 지정. 1 또는 2', 2);
  return Number(positionals[0]);
};
export const commands = {
  'checkpoint open': {
    usage: "<번호> [--no-look '<시안 그림을 볼 수 없는 까닭>'] [--run <실행 폴더>]",
    options: { ...RUN_OPTION, 'no-look': { type: 'string' } },
    async run({ positionals, options, cwd, stdout }) {
      const n = numberOf(positionals), noLook = options['no-look'];
      if (noLook !== undefined && (n !== 2 || !/^[^\r\n]*[\p{L}\p{N}][^\r\n]*$/u.test(filledIn(noLook)))) throw new PfError("--no-look 은 확인 2에만 쓰고, 이 실행이 그림을 열 수 없는 까닭을 한 줄로 적음. '없음' 은 까닭이 아님. checkpoint open 2 --no-look '<까닭>' 을 다시 실행. 그림을 열 수 있으면 열어 보고 look.json 에 적은 뒤 checkpoint open 2", 2);
      return openAndShow(resolveRun({ options, cwd }), n, stdout, noLook);
    },
  },
  'checkpoint answer': {
    usage: '<번호> --answer <답 파일> [--run <실행 폴더>]',
    options: { ...RUN_OPTION, answer: { type: 'string' } },
    // setup is replaced only by tests
    async run({ positionals, options, cwd, stdout, stderr, setup = runSetup, env = process.env }) {
      const n = numberOf(positionals);
      if (!options.answer) throw new PfError('--answer <답 파일> 을 지정', 2);
      return answerCheckpoint(resolveRun({ options, cwd }), n, resolve(cwd, options.answer), { stdout, stderr, setup, env });
    },
  },
};
