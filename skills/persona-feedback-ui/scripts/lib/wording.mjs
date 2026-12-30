// wording.mjs: the link to the consensus loop. pf.mjs wording extract, wording merge, wording tally, wording apply.
// extract writes the texts of a run into one text.md, one block for each text. The seats work on it: merge and tally run
// the copies of consensus.mjs and apply-fix.mjs beside pf.mjs on the last round, once the models in seats.json are ones
// that ran. apply puts the result back into the same places.
//
// Passes: wording/ is the first, wording/after-1/ and so on follow for texts that came later. Each has map.json,
// text.md, seats.json and round-NN/. A text agreed once is not taken out again; wording/agreed.json holds the hashes.
//   before the answer to checkpoint 2   items.json, decisions-2.json, copy.json
//   after it, while the page is made    copy.json only: the items are approved
//   after the page is made              the new sentences of the reports and the slides of the briefing, whose number lines
//                                       show how many characters fit; screen texts stay as they are
// The opinions, the approval and the improved page keep their hashes through every pass.
//   openWording(runDir)        what the consensus still has to do before draft, checkpoint 2 or report may go on
//   lateTexts(runDir)          screen texts that came after the first pass and are not agreed on, with the commands to run
//   agreedTexts(runDir, file)  the agreed text for each text that a pass took out of a file, for a command that writes it again
//   insideWords(text)          numbers, selectors and property names that a sentence for the user may not hold
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { slidesBy } from './agent-files.mjs';
import { missingSlides, slideFiles } from './briefing.mjs';
import { keepSlides, slidesLeft, slidesWrong } from './look.mjs';
import { PfError, beginPhase, canSkip, filledIn, finishPhase, goOn, hashInputs, hashJson, hashPath, noteOutput, readJson, readRun, recordMetrics, resolveRun, sha256, writeFileAtomic, writeJson } from './run-state.mjs';
import { codexModel, codexRanOn } from './said-since.mjs';
import { SLIDE_TEXTS, STYLE_PROPS, checkDocs, loadRun, slideTextProblem } from './schema.mjs';
import { readReplies, readSeats, runMerge, runTally } from '../consensus.mjs';

const ROUNDS = 5;
const FIXED = ['opinions.json', 'approval-2.json', 'out/modify.html'];

// What the program writes itself is not agreed on: why an option has no preview, and where a change of diff-catalog.json is.
const NO_PREVIEW = ['현재 화면', '화면 변화 없음', '시안 없음', '시안 없음(대안)'];
/** Where a change is that no item brought: the title of the document, or a supplement. */
export const ADDED = { document: '문서 전체', supplement: '구현하며 더한 보완' };

// ---------- where the texts are ----------

/** Every text of a document that readers see: [{ path, label, text }], and `max` where only so many characters fit. Words quoted from the mock, `before`, are left out. */
const PLACES = {
  'items.json': (d) => d.items.flatMap((x, i) => [
    { path: ['items', i, 'title'], label: `${x.id} 제목` },
    ...x.problem.map((_, k) => ({ path: ['items', i, 'problem', k], label: `${x.id} 문제` })),
    ...x.fix.map((_, k) => ({ path: ['items', i, 'fix', k], label: `${x.id} 제안` })),
    ...x.wording.map((_, k) => ({ path: ['items', i, 'wording', k, 'after'], label: `${x.id} 화면 문구`, screen: true })),
  ]),
  'decisions-2.json': (d) => d.decisions.flatMap((x, i) => [
    ...['why', 'confidenceWhy'].map((k) => ({ path: ['decisions', i, k], label: `${x.id} 근거` })),
    ...x.options.flatMap((o, k) => [{ path: ['decisions', i, 'options', k, 'text'], label: `${x.id} 선택지 ${o.id}` }, ...(NO_PREVIEW.includes(o.noPreviewReason) ? [] : [{ path: ['decisions', i, 'options', k, 'noPreviewReason'], label: `${x.id} 시안 없는 이유` }])]),
    ...(x.openQuestion ? [{ path: ['decisions', i, 'openQuestion', 'question'], label: `${x.id} 질문` }, ...x.openQuestion.choices.map((_, k) => ({ path: ['decisions', i, 'openQuestion', 'choices', k, 'text'], label: `${x.id} 답` }))] : []),
  ]),
  'copy.json': (d) => d.entries.map((x, i) => ({ path: ['entries', i, 'text'], label: `${x.id} 화면 문구`, screen: true })),
  'preview-compare.json': (d) => d.entries.map((x, i) => ({ path: ['entries', i, 'reportText'], label: `${x.item} 비교` })),
  'recheck.json': (d) => d.checks.map((x, i) => ({ path: ['checks', i, 'evidence'], label: `${x.item} 해소 확인` })),
  // The other entries repeat approved titles and screen texts. The name of a state stays the one of the screen plan.
  'diff-catalog.json': (d) => d.entries.flatMap((x, i) => (Object.values(ADDED).includes(x.where) ? [{ path: ['entries', i, 'text'], label: `${x.item} 변경 설명` }] : [])),
};
const slidePlaces = (d, file) => d.slides.flatMap((_, i) => Object.entries(SLIDE_TEXTS).map(([k, [name, max]]) => ({ path: ['slides', i, k], label: `${file.slice(9, -5)} ${i + 1}번째 장 ${name}`, max })));
const at = (doc, path) => path.reduce((v, k) => v?.[k], doc);
const put = (doc, path, text) => { at(doc, path.slice(0, -1))[path.at(-1)] = text; };

/** The files of this moment and the phase that the pass belongs to. */
function stageOf(runDir) {
  const run = readRun(runDir);
  if (!run.checkpoints.find((c) => c.n === 2)?.closedAt) return { files: ['items.json', 'decisions-2.json', 'copy.json'], phase: 'wording' };
  if (run.phases.modify.status !== 'done') return { files: ['copy.json'], phase: null };
  return { files: ['preview-compare.json', 'recheck.json', 'diff-catalog.json', ...slideFiles(runDir)], phase: 'after-wording' };
}
const textsIn = (runDir, files) => files.filter((f) => existsSync(join(runDir, f))).flatMap((file) => {
  const doc = readJson(join(runDir, file));
  return (PLACES[file] ?? slidePlaces)(doc, file).map((p) => ({ ...p, file, text: at(doc, p.path) })).filter((p) => typeof p.text === 'string' && p.text.trim());
});

const agreedFile = (runDir) => join(runDir, 'wording', 'agreed.json');
const agreedOf = (runDir) => new Set(existsSync(agreedFile(runDir)) ? readJson(agreedFile(runDir)).sha256 : []);
const clean = (text) => text.replace(/\r\n?/g, '\n').trim();
const key = (text) => sha256(clean(text));

/** Screen texts of the items and of copy.json that no pass has agreed on, by label. */
export function unagreedScreenTexts(runDir) {
  const agreed = agreedOf(runDir);
  return [...new Set(textsIn(runDir, ['items.json', 'copy.json']).filter((p) => p.screen && !agreed.has(key(p.text))).map((p) => p.label))];
}

/** One pass takes them out while the page is made. When it is made already, step 11 has to be opened again first. */
export function lateTexts(runDir) {
  const left = unagreedScreenTexts(runDir), made = readRun(runDir).phases.modify.status === 'done';
  return left.length ? [`합의하지 않은 화면 문구: ${left.join(', ')}. ${made ? 'modify compose 를 다시 실행한 뒤 ' : ''}wording extract, 합의 회차, wording apply 를 차례로 실행하고 modify compose 부터 이어감`] : [];
}

// ---------- text.md ----------

const textFile = (runDir, pass) => readFileSync(join(runDir, pass, 'text.md'), 'utf8').replace(/\r\n/g, '\n');
// The number stands in inline code, which the consensus tools protect.
const render = (entries) => entries.map((e) => `\`${e.n} ${e.label}\`\n${e.text}\n`).join('\n');
/** The texts by number, or null when a block line is gone, moved or changed. */
function parse(markdown, entries) {
  const parts = markdown.split(/^`(\d+ [^`\n]+)`\n/m); // ['', '1 label', 'text', '2 label', 'text', ...]
  if (parts[0] || parts.length !== entries.length * 2 + 1 || entries.some((e, i) => parts[i * 2 + 1] !== `${e.n} ${e.label}`)) return null;
  return entries.map((_, i) => parts[i * 2 + 2].trim());
}

// ---------- passes ----------

function passes(runDir) {
  const dir = join(runDir, 'wording');
  const later = existsSync(dir) ? readdirSync(dir).filter((n) => /^after-\d+$/.test(n)).sort((a, b) => a.slice(6) - b.slice(6)).map((n) => `wording/${n}`) : [];
  return ['wording', ...later].filter((p) => existsSync(join(runDir, p, 'map.json')));
}
const roundsOf = (runDir, pass) => readdirSync(join(runDir, pass)).filter((n) => /^round-\d{1,3}$/.test(n)).sort((a, b) => a.slice(6) - b.slice(6));
const fixedNow = (runDir) => Object.fromEntries(FIXED.map((f) => [f, hashPath(join(runDir, f))]).filter(([, h]) => h));
const appliedPasses = (runDir) => passes(runDir).map((pass) => ({ pass, map: readJson(join(runDir, pass, 'map.json')) })).filter((p) => p.map.applied);
const isOpen = (runDir, pass) => Boolean(pass) && !readJson(join(runDir, pass, 'map.json')).applied;

export function agreedTexts(runDir, file) {
  const out = new Map();
  for (const { pass, map } of appliedPasses(runDir)) {
    const texts = parse(textFile(runDir, pass), map.entries);
    if (texts) map.entries.forEach((e, i) => { if (e.places.some((p) => p.file === file)) out.set(e.text, texts[i]); });
  }
  return { of: (text) => out.get(clean(text)) ?? text };
}

export function openWording(runDir) {
  const { files, phase } = stageOf(runDir), pass = passes(runDir).at(-1), { phases } = readRun(runDir);
  if (isOpen(runDir, pass)) return [`문안 합의가 끝나지 않음: ${pass}. 회차를 마치고 wording apply 를 실행`];
  const late = phase === 'wording' ? [] : lateTexts(runDir); // before checkpoint 2 the checkpoint names them itself
  if (late.length || !phase || phases[phase].status === 'skipped') return late;
  if (phases[phase].status === 'running') return ['문안 합의를 시작하고 끝내지 않음. wording extract 를 다시 실행'];
  const agreed = agreedOf(runDir), left = phase === 'after-wording' ? textsIn(runDir, files).filter((p) => !agreed.has(key(p.text))) : [];
  return left.length ? [`합의하지 않은 문안 ${left.length}개: ${[...new Set(left.map((p) => p.label))].join(', ')}. wording extract 를 실행`] : [];
}

// Longest first, and each as a script and as a style sheet writes it.
const PROPERTIES = [...new Set(STYLE_PROPS.flatMap((p) => [p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), p]))].sort((a, b) => b.length - a.length).join('|');
const TAG = '[a-z][a-z0-9]*', NTH = ':nth-[a-z-]+\\([^)]*\\)';
const INSIDE = new RegExp(`\\b[A-Z]\\d{2}-\\d+-[A-Z]\\d*\\b|(?<![\\w)\\]}])[.#](?![0-9a-fA-F]{3,8}\\b)[A-Za-z_][\\w-]*|\\[[a-z][a-z-]*(?:=[^\\]]*)?\\]|\\b${TAG}(?:${NTH})?(?:\\s*>\\s*${TAG}(?:${NTH})?)+|${NTH}|\\b(?:${PROPERTIES}|pixels|fix)\\b`, 'g');
/** Words that are quoted come from the screen and count for nothing here. */
export const unquoted = (text) => text.replace(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|(?<!\w)'(?:[^'\n]|(?<=\w)'(?=\w))*'/g, '""');
export const insideWords = (text) => [...new Set(unquoted(text).match(INSIDE) ?? [])];

const sameSources = (runDir, map) => map.entries.every((e) => e.places.every((p) => clean(String(at(readJson(join(runDir, p.file)), p.path))) === e.text));

/** A new text of step 11 is part of the step that makes the page, so a run that stops there does not go back to the first pass. */
export function noteCopy(runDir) {
  if (existsSync(join(runDir, 'copy.json')) && !unagreedScreenTexts(runDir).length) noteOutput(runDir, 'modify', 'copy.json');
}
function closeStage(runDir, { files, phase }, pass) {
  const inputs = hashInputs(runDir, ['opinions.json']);
  if (!phase) { noteCopy(runDir); return; }
  if (canSkip(runDir, phase, inputs).skip) return;
  if (readRun(runDir).phases[phase].status !== 'running') beginPhase(runDir, phase, inputs);
  const kept = [...files, ...(phase === 'after-wording' ? ['status.json'] : []), ...(pass ? [`${pass}/map.json`, `${pass}/text.md`] : [])].filter((f) => existsSync(join(runDir, f)));
  finishPhase(runDir, phase, kept);
}

// Said right before the seats start: a run read the reference long before, and took the first and largest model listed.
// Another started its seats again with a large model, because a seat had named that one as its own.
const SEAT_MODELS = '좌석은 작은 모델로 띄움: Claude Code 는 sonnet 과 haiku, Codex 는 모델 목록에서 이름에 luna 가 든 것(맨 앞의 큰 모델이 아님). Codex 에서 세션의 모델로 띄우면 seats.json 의 model 에 이름 대신 session 을 적음. Codex 의 좌석이 답에 적은 모델 이름은 실제와 다를 수 있음. 그 이름으로 seats.json 을 고치거나 다시 띄우지 않음. 고르는 법은 references/wording-loop.md 의 "좌석"\n';

/** Stops before the seats when a slide was not looked at: a slide that is mended after they agreed needs them again. */
function reviewSlides(runDir, why) {
  if (why !== undefined && !/[\p{L}\p{N}]/u.test(filledIn(why))) throw new PfError("--no-look 에는 이 실행이 그림을 열 수 없는 까닭을 적음. '없음' 은 까닭이 아님", 2);
  const wrong = slidesWrong(runDir), left = slidesLeft(runDir), by = slidesBy(runDir);
  if (wrong) throw new PfError(lateTexts(runDir)[0] ?? [wrong, left].filter(Boolean).join('\n'));
  if (left && !why) throw new PfError(`${lateTexts(runDir)[0] ?? `${left}\n그 뒤 wording extract 를 다시 실행. 에이전트를 띄울 수 없으면 세션이 직접 열어 봄. 그림을 열 수 없는 실행이면 wording extract --no-look '<까닭>'. 그러면 최종 보고에 아무도 검토하지 않은 장이라고 나옴`}`);
  recordMetrics(runDir, 'after-wording', { slidesByAgent: by === 'agent', slidesBySession: by === 'session', slidesSkipped: Boolean(left) });
}

function extract(runDir, stdout, { 'no-look': noLook } = {}) {
  const { opinions, frozenSha256 } = readJson(join(runDir, 'opinions.json'));
  if (!frozenSha256 || frozenSha256 !== hashJson(opinions)) throw new PfError('의견을 동결하지 않았거나 동결한 뒤 바뀜. opinions check --freeze 를 먼저 실행');
  const stage = stageOf(runDir), before = passes(runDir), last = before.at(-1), [noSlides] = stage.phase === 'after-wording' ? missingSlides(runDir) : [];
  if (noSlides) throw new PfError(lateTexts(runDir)[0] ?? noSlides);
  if (isOpen(runDir, last)) {
    if (sameSources(runDir, readJson(join(runDir, last, 'map.json')))) { stdout.write(`진행 중인 문안 합의를 이어감: ${last}\n${SEAT_MODELS}`); return 0; }
    if (roundsOf(runDir, last).length) throw new PfError(`합의하는 동안 원본 문안이 바뀜: ${last}. 원본을 되돌리거나 이 폴더를 지우고 다시 시작`);
  }
  if (stage.phase === 'after-wording') reviewSlides(runDir, noLook);
  const agreed = agreedOf(runDir), byText = new Map();
  for (const { text, label, max = Infinity, file, path } of textsIn(runDir, stage.files)) {
    const t = clean(text);
    if (agreed.has(key(t))) continue;
    if (!byText.has(t)) byText.set(t, { n: byText.size + 1, label, max, text: t, places: [] }); // equal texts stay equal
    const e = byText.get(t);
    e.max = Math.min(e.max, max);
    e.places.push({ file, path });
  }
  const entries = [...byText.values()].map(({ n, label, max, ...e }) => ({ n, label: max < Infinity ? `${label}, ${max}자까지` : label, ...e }));
  const late = stage.phase === 'after-wording' && !entries.length ? lateTexts(runDir) : [];
  if (late.length) throw new PfError(late[0]);
  if (!entries.length) { closeStage(runDir, stage, null); stdout.write(`새로 합의할 문안이 없음\n${goOn(runDir)}`); return 0; }
  const pass = isOpen(runDir, last) ? last : before.length ? `wording/after-${before.length}` : 'wording';
  const markdown = render(entries);
  if (parse(markdown, entries)?.some((t, i) => t !== entries[i].text) !== false) throw new PfError('문안에 번호 줄과 같은 줄이 있어 뽑지 못함');
  if (stage.phase) beginPhase(runDir, stage.phase, hashInputs(runDir, ['opinions.json']));
  writeFileAtomic(join(runDir, pass, 'text.md'), markdown);
  const seats = join(runDir, 'wording', 'seats.json');
  if (pass !== 'wording' && existsSync(seats)) writeJson(join(runDir, pass, 'seats.json'), readJson(seats));
  writeJson(join(runDir, pass, 'map.json'), { schemaVersion: 1, applied: false, fixed: fixedNow(runDir), entries });
  stdout.write(`문안 ${entries.length}개를 뽑음: ${pass}/text.md\n합의 회차는 ${pass}/round-01 부터 만들고, 끝나면 wording apply 를 실행\n${ROUNDS}회차에도 새 합의가 있으면 회차만 그만두고 wording apply 를 실행한 뒤 다음 단계로 계속함. 실행 전체를 멈추지 않음\n${goOn(runDir)}${SEAT_MODELS}`);
  return 0;
}

/** The new agreements of the last round of a pass that ended at the limit of rounds, else 0. */
function leftAtLimit(runDir, pass) {
  const rounds = roundsOf(runDir, pass), last = rounds.length >= ROUNDS && join(runDir, pass, rounds.at(-1), 'round.json');
  return last && existsSync(last) ? readJson(last).newConsensus : 0;
}
const CAPPED = `${ROUNDS}회차 상한에서 멈춤`, BEFORE = ['items.json', 'decisions-2.json'];
/** The applied passes with a name for a reader: { pass, called }. */
function namedPasses(runDir) {
  let later = 0;
  return appliedPasses(runDir).map(({ pass, map: { entries = [] } }) => {
    const files = entries.flatMap((e) => e.places.map((p) => p.file)), isFirst = pass === 'wording' || files.some((f) => BEFORE.includes(f));
    const name = isFirst ? '개선 항목의 문안' : files.every((f) => f === 'copy.json') ? '나중에 더한 화면 문구' : `구현 뒤 ${++later}번째 문안`;
    return { pass, called: `문안 합의. ${name}(${pass})` };
  });
}
/**
 * What the user is told when a pass ended there: how each pass ended, a line for each, or []. One line for all of them
 * was taken for another pass, whose last round had agreed on nothing, and the user was told that the line was wrong.
 */
export function cappedLines(runDir) {
  const all = namedPasses(runDir).map(({ pass, called }) => ({ called, left: leftAtLimit(runDir, pass), rounds: roundsOf(runDir, pass).length }));
  return all.some((p) => p.left) ? all.map(({ called, left, rounds }) => `${called}: ${left ? `${CAPPED}. 마지막 회차의 새 합의 ${left}건은 넣었고 더 검토하지 않음` : `${rounds}회차에 새 합의가 없어 끝남`}`) : [];
}

/**
 * Codex: a sub-agent does not know its model, and a session that believed the name in an answer started large models that
 * nobody had asked for. So `session` becomes the name in the record of the session, and only a small model, the one of the
 * session or one that the user named may stand in seats.json.
 */
function checkSeatModels(file, env = process.env) {
  const seats = readJson(file), rows = [...seats.proposers, ...seats.voters], own = rows.filter((s) => s.model === 'session');
  const name = own.length && codexModel(env);
  for (const s of own) s.model = name || '모름';
  if (own.length) writeJson(file, seats);
  const wrong = [...new Set(rows.map((s) => s.model))].filter((m) => m !== '모름' && !/luna/i.test(m) && !(seats.userModels ?? []).includes(m) && codexRanOn(env, m) === false);
  if (wrong.length) throw new PfError(`좌석의 모델이 아닌 이름: ${wrong.join(', ')}. 좌석이 답에 적은 이름은 근거가 아님. ${file} 의 model 을 띄울 때 준 luna id 로, model 을 주지 않고 띄웠으면 session 으로 고치고 같은 명령을 다시 실행. 그 이름으로 띄운 좌석만 다시 띄움. 사용자가 그 모델을 직접 고른 때만 맨 앞에 "userModels": ${JSON.stringify(wrong)} 를 더함`, 2);
}
/** Runs a step of the consensus tool on the last round of the open pass. */
function onRound(runDir, stdout, step) {
  const pass = passes(runDir).at(-1);
  if (!isOpen(runDir, pass)) throw new PfError('진행 중인 문안 합의가 없음. wording extract 를 먼저 실행', 2);
  const root = join(runDir, pass), round = roundsOf(runDir, pass).at(-1);
  if (!round) throw new PfError(`회차 폴더가 없음. 제안 좌석의 답을 ${join(root, 'round-01')} 에 씀`, 2);
  const dir = join(root, round), file = [dir, root].map((d) => join(d, 'seats.json')).find(existsSync);
  try {
    const byName = readSeats(dir).modelCheck === 'reply'; // Codex says none
    if (!byName) checkSeatModels(file);
    // a name that a seat gave is not shown where it says nothing
    stdout.write(`${step(dir, { root }).map((line) => (byName ? line : line.replace(/^(proposer \S+ \([^)]*?), reported [^)]*\)/, '$1)'))).join('\n')}\n`);
  } catch (e) { throw e.exit ? new PfError(e.message, e.exit) : e; }
  return 0;
}
const merge = (runDir, stdout) => onRound(runDir, stdout, (dir, at) => {
  // the voters voted on what the first merge gave
  if (existsSync(join(dir, 'round.json'))) throw new PfError(`집계를 끝낸 회차: ${dir}. 다음 회차면 제안 좌석의 답을 새 round 폴더에 쓰고 다시 실행`, 2);
  return runMerge(dir, at);
});
const SAME_VOTES = 'same-votes.json';
/**
 * Seats that did not see each other seldom give the very same reasons for every vote: 8 of 262 recorded rounds, and in one
 * run a loop had written them. Whether it was a loop no file tells, so the round goes back once and is then taken.
 */
function sameVotes(dir) {
  const { voters } = readSeats(dir), given = readReplies(dir, voters, 'none').map((r) => r.items?.map((x) => [x?.id, String(x?.reason ?? '').trim()]));
  if (voters.length < 3 || !given[0]?.length || given[0].some(([, why]) => !why) || new Set(given.map((g) => JSON.stringify(g))).size > 1 || existsSync(join(dir, SAME_VOTES))) return;
  writeJson(join(dir, SAME_VOTES), { schemaVersion: 1, seats: voters.map((v) => v.seat) });
  throw new PfError(`투표 좌석 ${voters.length}개의 까닭이 글자까지 같음: ${voters.map((v) => join(dir, `${v.seat}.md`)).join(', ')}. 집계하지 않음\n할 일: 좌석마다 하위 에이전트가 낸 답과 견줌. 세션이 지어 적었거나 한 답을 여러 파일에 썼으면 저마다의 답을 글자 그대로 옮겨 적음. 받은 답이 정말 같으면 고치지 않음. 그 뒤 같은 명령을 다시 실행. 좌석을 다시 띄우지 않음. 이 되돌림은 회차마다 한 번뿐임`);
}
function tally(runDir, stdout, { 'dry-run': dryRun = false, exclude = '' }) {
  const ids = exclude ? exclude.split(',').map(Number) : [];
  if (ids.some((n) => !Number.isInteger(n) || n < 1)) throw new PfError('--exclude 는 후보 번호: 3 또는 3,5', 2);
  return onRound(runDir, stdout, (dir, at) => { sameVotes(dir); return runTally(dir, { ...at, apply: true, dryRun, exclude: ids }); });
}

/** text.md as the rounds must have left it: the extracted texts with every accepted edit, and nothing else. */
function replay(runDir, pass, text) {
  const rounds = roundsOf(runDir, pass);
  if (!rounds.length) throw new PfError(`문안 합의를 하지 않음: ${pass} 에 회차가 없음`);
  let newConsensus = 0;
  for (const name of rounds) {
    const dir = join(runDir, pass, name);
    if (!existsSync(join(dir, 'round.json'))) throw new PfError(`끝나지 않은 회차: ${pass}/${name}`);
    const round = readJson(join(dir, 'round.json')), skipped = round.skipped.map((s) => s.from);
    newConsensus = round.newConsensus;
    const edits = readJson(join(dir, 'accepted.json')).filter((e) => !skipped.includes(e.from)).map((e) => ({ ...e, start: text.indexOf(e.from) }));
    for (const e of edits.sort((a, b) => b.start - a.start)) {
      if (e.start < 0) throw new PfError(`${pass}/${name} 의 합의를 뽑은 글에서 찾지 못함`);
      text = text.slice(0, e.start) + e.to + text.slice(e.start + e.from.length);
    }
  }
  if (newConsensus && rounds.length < ROUNDS) throw new PfError(`마지막 회차에 새 합의가 ${newConsensus}건 있음. 합의가 0건이 되거나 ${ROUNDS}회차가 될 때까지 계속`);
  return text;
}

/** Screen texts that the user gave word for word in the answer to checkpoint 2, by item. The consensus may name a mistake in one, but does not change it. */
function givenByUser(runDir) {
  const file = join(runDir, 'approval-2.json');
  if (!existsSync(file)) return () => false;
  const { changes } = readJson(file), { items } = readJson(join(runDir, 'items.json')), { entries } = readJson(join(runDir, 'copy.json'));
  return (e) => e.places.some((p) => p.file === 'copy.json' && changes.some((c) => [entries[p.path[1]].item, items.find((x) => x.id === entries[p.path[1]].item)?.decisionId].includes(c.target) && clean(c.userText).includes(e.text)));
}

/** Why a slide cannot hold a text, or ''. Its own text did fit when the pictures were taken. */
const unfit = (e, text) => (text === e.text ? '' : e.places.filter((p) => p.file.startsWith('briefing/')).map((p) => slideTextProblem(p.path.at(-1), text)).find(Boolean) ?? '');

function apply(runDir, stdout) {
  const pass = passes(runDir).at(-1), map = pass && readJson(join(runDir, pass, 'map.json'));
  if (!map || map.applied) throw new PfError('되돌려 넣을 문안이 없음. wording extract 를 먼저 실행', 2);
  const stage = stageOf(runDir), now = fixedNow(runDir);
  const changed = [...new Set([...Object.keys(map.fixed), ...Object.keys(now)])].filter((f) => map.fixed[f] !== now[f]);
  if (changed.length) throw new PfError(`문안 합의 중 바뀌면 안 되는 파일이 바뀜: ${changed.join(', ')}`);
  if (!sameSources(runDir, map)) throw new PfError('문안을 뽑은 뒤 원본이 바뀜');
  const text = textFile(runDir, pass);
  if (text !== replay(runDir, pass, render(map.entries))) throw new PfError(`${pass}/text.md 에 합의하지 않은 수정이 있음`);
  const texts = parse(text, map.entries);
  if (!texts || texts.some((t) => !t)) throw new PfError(`${pass}/text.md 의 번호 줄이 없거나 바뀌었거나 빈 문안이 있음`);
  const given = givenByUser(runDir), kept = map.entries.flatMap((e, i) => (texts[i] !== e.text && given(e) ? [[i, texts[i]]] : []));
  for (const [i] of kept) texts[i] = map.entries[i].text;
  const long = map.entries.flatMap((e, i) => (unfit(e, texts[i]) ? [`장에 넣을 수 없어 원래 글로 둠: ${e.label}. ${unfit(e, texts[i])}. 합의한 제안: ${texts[i]}\n`] : []));
  map.entries.forEach((e, i) => { if (unfit(e, texts[i])) texts[i] = e.text; });

  const docs = new Map();
  const load = (file) => { if (!docs.has(file)) docs.set(file, readJson(join(runDir, file))); return docs.get(file); };
  map.entries.forEach((e, i) => {
    for (const { file, path } of e.places) {
      const doc = load(file), was = at(doc, path);
      put(doc, path, texts[i]);
      // The reason why an item stays open ends with a sentence of these two files.
      const open = ['preview-compare.json', 'recheck.json'].includes(file) && load('status.json').items[at(doc, path.slice(0, 2)).item];
      if (open?.status === 'unresolved' && open.reason.endsWith(was)) open.reason = open.reason.slice(0, -was.length) + texts[i];
    }
  });
  const all = loadRun(runDir);
  for (const [file, value] of docs) all.set(file, { ...all.get(file), value });
  const problems = checkDocs(all, { groups: ['items', 'compare', 'briefing'], only: [...docs.keys()] });
  if (problems.length) throw new PfError(`합의한 문안을 넣으면 검사에 실패함. 원본은 그대로임\n${problems.join('\n')}${problems.some((p) => p.startsWith('briefing/')) ? `\n할 일: ${pass} 폴더를 지우고 장을 고친 뒤 briefing shoot 부터 다시 함` : ''}`);
  keepSlides(runDir, () => { for (const [file, value] of docs) writeJson(join(runDir, file), value); });
  writeJson(agreedFile(runDir), { schemaVersion: 1, sha256: [...new Set([...agreedOf(runDir), ...texts.map(key)])].sort() });
  writeJson(join(runDir, pass, 'map.json'), { ...map, applied: true });
  closeStage(runDir, stage, pass);
  stdout.write(`합의한 문안을 넣음: ${pass}, 바뀐 문안 ${texts.filter((t, i) => t !== map.entries[i].text).length}개. 의견 해시는 그대로임\n${kept.map(([i, other]) => `사용자가 정한 문구라 고치지 않음: ${texts[i]}. 합의한 제안: ${other}. 오류이면 보고에 적음\n`).join('')}${long.join('')}`);
  if (leftAtLimit(runDir, pass)) stdout.write(`${namedPasses(runDir).at(-1).called}: ${CAPPED}. 실행은 멈추지 않고 다음 단계로 계속함. 멈춘 사실은 01 의 한계와 finish 의 옮길 줄에 나옴\n`);
  return 0;
}

const command = (work, usage = '', options = {}) => ({
  usage: `${usage}[--run <실행 폴더>]`,
  options: { run: { type: 'string' }, ...options },
  async run({ positionals, options, cwd, stdout }) {
    if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
    return work(resolveRun({ options, cwd }), stdout, options);
  },
});
export const commands = {
  'wording extract': command(extract, "[--no-look '<장의 그림을 볼 수 없는 까닭>'] ", { 'no-look': { type: 'string' } }),
  'wording merge': command(merge),
  'wording tally': command(tally, '[--dry-run] [--exclude <후보 번호,...>] ', { 'dry-run': { type: 'boolean' }, exclude: { type: 'string' } }),
  'wording apply': command(apply),
};
