// modify.mjs: out/modify.html, made again from the base page, the approved change sets and the supplement records. The
// page is never edited by hand; a change of it is a record in modify/supplements/<seq>-<item>.json.
//   modify compose   fills the two hashes of every record, checks the approved set (modify/approved-*), and writes
//                    out/modify.html, diff-catalog.json and after-plan.json. It may run after every new record
//   modify check     the page is what the records give, nothing in it is refused, the approved set was checked to the end,
//                    and every new screen text is agreed on. This closes the phase
//   approvedMaterial(runDir)     what was approved, with its sets and records; compare.mjs reads it too
//   writePage(m, made)           writes the page and what follows from it
//   lostIds(base, page)          ids of the base page that a page made from it does not have any more
//   modifyProblems(runDir)       the problems that `modify check` and verify-run report
//
// Working files that are no contract: modify/work.json (what the approved set was checked with) and
// modify/candidates.json (shared names without a verdict, which goes to modify/cross-probes.json).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { documentText, rebuild, rebuildProblems, recordProblems, unjudgedIdentifiers } from './change-set.mjs';
import { requireApproval } from './checkpoint.mjs';
import { addsUnmarked, checkOverlay, lostIds, markKinds, rejectedTraces, uncommented, unsureLine } from './no-overlay.mjs';
import { pickStates, commands as previewCommands } from './preview.mjs';
import { PfError, assertInputUnchanged, beginPhase, failPhase, filledIn, finishPhase, hashInputs, hashJson, hashPath, readJson, readRun, recordMetrics, resolveRun, sha256, writeFileAtomic, writeJson } from './run-state.mjs';
import { APPROVAL_REASONS, DOC_ITEM, checkDocs, loadRun, validate } from './schema.mjs';
import { ADDED, agreedTexts, insideWords, lateTexts, noteCopy } from './wording.mjs';
import { removeTree } from '../remove-tree.mjs';

const PAGE = 'out/modify.html', WORK = 'modify/work.json', REVIEW = 'modify/review.json', CHECKED = ['modify/approved-elements.json', 'modify/approved-check.json', 'modify/approved-shots'], TITLE_END = ' (개선안)';
const NEEDED = ['base.html', 'screen-plan.json', 'items.json', 'decisions-2.json', 'previews.json', 'approval-2.json', 'status.json'];
// What the records have to fit. Files that come later, such as the check of the approved set, are not judged here.
const BEFORE = ['screen-plan', 'items', 'decisions', 'copy', 'change-set', 'cross-probes', 'approval', 'status', 'supplement'];
export const isApproval = (record) => APPROVAL_REASONS.includes(record.reason);

// ---------- what was approved ----------

/** The approved items, the sets that build them, the sets that were not used, and the records in order. Stops when the approval does not hold. */
export function approvedMaterial(runDir) {
  const run = readRun(runDir), absent = NEEDED.filter((f) => !existsSync(join(runDir, f)));
  if (absent.length) throw new PfError(`개선본에 필요한 파일이 없음: ${absent.join(', ')}`, 2);
  assertInputUnchanged(run);
  const approval = requireApproval(runDir, 2), docs = loadRun(runDir), base = readFileSync(join(runDir, 'base.html'));
  if (run.base?.sha256 !== sha256(base)) throw new PfError('base.html 이 준비 단계 뒤에 바뀜');
  const broken = [...docs].filter(([, d]) => d.value === undefined).map(([path]) => path);
  if (broken.length) throw new PfError(`올바른 JSON 이 아님: ${broken.join(', ')}`, 2);
  const of = (f) => docs.get(f)?.value, all = (kind) => [...docs].filter(([, d]) => d.kind === kind);
  // A new record may leave its hashes out; compose fills them in.
  for (const [, d] of all('supplement')) if (d.value && typeof d.value === 'object') d.value = { beforeSha256: '0'.repeat(64), afterSha256: '0'.repeat(64), ...d.value };
  const problems = checkDocs(new Map([...docs].filter(([, d]) => BEFORE.includes(d.kind))), { groups: ['previews', 'modify'] });
  const used = new Set(approval.approvedItems.filter((a) => a.appliedBy !== 'supplement').map((a) => a.changesSha256)), sets = all('change-set').map(([, d]) => d.value);
  const files = all('supplement').map(([path, d]) => ({ path, record: d.value }));
  return { runDir, run, docs, of, approval, base, problems, sets: sets.filter((s) => used.has(hashJson(s))), unused: sets.filter((s) => !used.has(hashJson(s))), files, records: files.map((f) => f.record),
    screens: of('screen-plan.json').screens, items: of('items.json').items.filter((x) => approval.approvedItems.some((a) => a.item === x.id)), entries: of('previews.json').entries };
}
/** Every probe with the items it is for. */
export const probesOf = (m) => [...m.docs.values()].flatMap(({ kind, value }) => (kind === 'change-set' ? value.probes.map((p) => ({ ...p, items: value.items.map((x) => x.item) })) : kind === 'cross-probes' ? value.probes : []));
/** The page with the approved sets and the approval records only: the reference of the final comparison. */
export const approvedPage = (m) => rebuild({ base: m.base, sets: m.sets, records: m.records.filter(isApproval) });

// ---------- what the page may not hold ----------

export { lostIds };
/** Problems of a page made from the approved material, and the code that a reviewer should look at. `rebuilt` is what the records give. */
function contentProblems(m, page, rebuilt = page) {
  const base = documentText(m.base), overlay = checkOverlay(base, page), problems = overlay.failures.map((f) => `덧입히기: ${f.line ? `${f.line}행 ` : ''}${f.message}${f.code ? `. ${f.code}` : ''}`);
  const gone = lostIds(base, page);
  if (gone.length) problems.push(`기준 문서의 id 가 없어짐: ${gone.join(', ')}. id 를 되살리는 보완 기록이 필요함`);
  const entries = [...m.sets, ...m.records.filter((r) => r.active && r.item !== DOC_ITEM).map((r) => ({ items: [{ item: r.item }], edits: r.edits }))];
  for (const entry of entries) if (addsUnmarked(base, page, entry)) problems.push(`요소를 추가했는데 data-mx-item 표시가 없음: ${entry.items.map((x) => x.item).join(', ')}. 표시를 붙이는 보완 기록이 필요함`);
  for (const folder of ['previews/', 'checkpoint-2/']) if (page.includes(folder) && !base.includes(folder)) problems.push(`시안 폴더의 경로가 들어 있음: ${folder}`);
  const traces = rejectedTraces({ base, rebuilt, out: page, applied: m.sets, rejected: m.unused, records: m.records }), kinds = markKinds(base, page);
  return { problems: [...problems, ...kinds.failures, ...traces.map((t) => `적용하지 않은 변경의 흔적: ${t.item} ${t.text.slice(0, 80)}`)], review: overlay.review, unsure: kinds.unsure };
}
/** Records that bring in more than their reason allows. An item that was not approved has its own sets among the unused ones; those of another option of an approved item are not meant. */
function reasonProblems(m) {
  const approved = new Set(m.approval.approvedItems.map((a) => a.item)), refused = m.unused.filter((s) => s.items.every((x) => !approved.has(x.item)));
  return recordProblems({ base: documentText(m.base), sets: m.sets, records: m.records, refused, pool: [...m.sets, ...m.unused] });
}

/** Preview pictures in out/, by name or by content. */
function previewFiles(m) {
  const known = new Set(m.entries.map((e) => e.preview?.sha256)), dir = join(m.runDir, 'out');
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && (/^V\d{3,}[-.]/.test(f.name) || known.has(hashPath(join(f.parentPath ?? f.path, f.name))))).map((f) => `out/ 에 시안 파일이 있음: ${f.name}`);
}

export function modifyProblems(runDir) {
  const m = approvedMaterial(runDir);
  if (!existsSync(join(runDir, PAGE))) throw new PfError(`${PAGE} 이 없음. modify compose 를 먼저 실행`, 2);
  if (m.problems.length) return m.problems;
  const modify = readFileSync(join(runDir, PAGE)), out = modify.toString('utf8'), problems = rebuildProblems({ base: m.base, sets: m.sets, records: m.records, modify });
  let rebuilt;
  try { rebuilt = rebuild({ base: m.base, sets: m.sets, records: m.records }).text; } catch (e) { if (!(e instanceof PfError)) throw e; } // rebuildProblems has named it
  return [...problems, ...(rebuilt ? reasonProblems(m) : []), ...contentProblems(m, out, rebuilt).problems, ...previewFiles(m)];
}

// ---------- what follows from the page ----------

/** The words for the list of changes in 01 and in the mirror. */
function catalogOf(m, page) {
  const nameOf = (id, key) => { const s = m.screens.find((v) => v.id === id); return `${s.title}(${s.states.find((v) => v.key === key).caption})`; };
  const now = uncommented(page), marked = (id) => new RegExp(`(?<![\\w-])${id}(?![\\w-])`).test(now), adds = (entries) => entries.flatMap((s) => s.edits).some((e) => /data-mx=\\?["']add|\.mx\s*=\s*["']add|["']data-mx["']\s*,\s*["']add/.test(e.text));
  const entries = m.items.flatMap((x) => {
    const screen = m.screens.find((s) => s.id === x.screen), where = nameOf(x.screen, x.state), own = [...m.sets.filter((s) => s.items.some((v) => v.item === x.id)), ...m.records.filter((r) => r.active && r.item === x.id)];
    const words = x.wording.map((w) => ({ item: x.id, sel: w.selector, kind: 'change', text: `${w.objectLabel}: ${w.after}`, where: w.at ? nameOf(...w.at.split(':')) : where })), changes = own.length ? [{ item: x.id, sel: x.selectors.join(', '), kind: screen.scope === 'wide' ? 'global' : 'change', text: x.title, where }] : [];
    return [...(adds(own) && marked(x.id) ? [{ item: x.id, sel: `[data-mx-item="${x.id}"]`, kind: 'add', text: x.title, where }] : []), ...(words.length ? words : changes)];
  });
  const agreed = agreedTexts(m.runDir, 'diff-catalog.json'), records = m.records.filter((r) => r.active && (r.item === DOC_ITEM || r.intendedDiffs.length)).map((r) => {
    const text = agreed.of(r.why);
    if (r.item === DOC_ITEM) return { item: DOC_ITEM, sel: 'title', kind: 'global', text, where: ADDED.document };
    return { item: r.item, sel: [...new Set(r.intendedDiffs.map((d) => d.selector))].join(', '), kind: 'change', text, where: ADDED.supplement };
  });
  return { schemaVersion: 1, entries: [...entries, ...records] };
}

/**
 * How the captures enter each state. A state with steps of its own has them from the sets and records. An item that was
 * approved with a picture taken after a probe gets a new state that ends where the picture was taken.
 */
function afterPlanOf(m, stateSteps) {
  const file = join(m.runDir, 'after-plan.json'), old = existsSync(file) ? readJson(file).states : [], states = [];
  for (const s of stateSteps) {
    const has = (x) => x.stateSteps.some((v) => v.screen === s.screen && v.state === s.state), by = m.records.filter((r) => r.active && has(r)).at(-1) ?? m.sets.find(has);
    states.push({ screen: s.screen, key: s.state, origin: 'existing', aftSteps: s.steps, aftReady: s.ready ?? null, reason: by.why, item: by.item ?? by.items[0].item, originalReplay: null });
  }
  for (const a of m.approval.approvedItems) {
    const e = m.entries.find((x) => x.id === a.previewId), probe = e?.probe && probesOf(m).find((p) => p.id === e.probe);
    if (!probe) continue;
    const own = states.find((s) => s.screen === probe.from.screen && s.key === probe.from.state), from = m.screens.find((s) => s.id === probe.from.screen).states.find((s) => s.key === probe.from.state);
    const start = own ? { steps: own.aftSteps, ready: own.aftReady } : from;
    states.push({ screen: e.screen, key: `${a.item}-after`, origin: 'new', aftSteps: [...start.steps, { do: 'wait', selector: start.ready?.selector ?? '' }, ...probe.steps], aftReady: probe.ready ?? null, reason: probe.why, item: a.item, originalReplay: null });
  }
  // What a person or the capture noted about any other state stays. Entries of sets and records name an item.
  const kept = old.filter((o) => o.origin === 'existing' && o.item === null && !states.some((s) => s.screen === o.screen && s.key === o.key));
  return { schemaVersion: 1, states: [...states, ...kept] };
}

function writeRecords(m, records) {
  for (const { path } of m.files) {
    const old = readJson(join(m.runDir, path)), now = records.find((r) => r.seq === old.seq);
    if (hashJson(now) !== hashJson(old)) writeJson(join(m.runDir, path), now);
  }
}
/** Writes the records, the page, the list of changes and the plan of the captures. `made` comes from rebuild(). */
export function writePage(m, made) {
  const put = (file, kind, value) => {
    const problems = validate(kind, value);
    if (problems.length) throw new PfError(`${file} 이 계약에 맞지 않음. ${problems.slice(0, 5).join(', ')}`);
    writeJson(join(m.runDir, file), value);
  };
  m.records = made.records;
  writeRecords(m, made.records);
  writeFileAtomic(join(m.runDir, PAGE), made.text);
  put('diff-catalog.json', 'diff-catalog', catalogOf(m, made.text));
  put('after-plan.json', 'after-plan', afterPlanOf(m, made.stateSteps));
}

// ---------- modify compose ----------

/** What a check of the approved set was made with and what it gave: { approved, results }. */
function checkState(m) {
  const page = approvedPage(m), hash = (f) => hashPath(join(m.runDir, f));
  return { approved: hashJson([page.sha256, page.setSha256, m.screens, m.records.filter(isApproval).map((r) => r.probeChanges), ['previews/cross-probes.json', 'modify/cross-probes.json'].map(hash)]), results: CHECKED.map(hash) };
}
/** Whether the approved set was checked to the end with the same page, probes and results. */
function isChecked(m) {
  const file = join(m.runDir, WORK), { approved, results } = existsSync(file) ? readJson(file) : {};
  return hashJson({ approved: approved ?? null, results: results ?? null }) === hashJson(checkState(m));
}
/** The places that the check just made did not reach in time. What the recommended set had left out was shown at checkpoint 2. */
function unfinished(m) {
  const { combination } = readJson(join(m.runDir, CHECKED[1])), file = join(m.runDir, CHECKED[2], 'index.json'), seen = existsSync(file) ? readJson(file).places : [];
  if (hashJson(combination) === hashJson(m.of('previews.json').combination)) return [];
  const states = pickStates(m.screens, m.run.previewLimits.comboStates).chosen.filter((s) => !seen.some((p) => !p.probe && p.screen === s.screen && p.state === s.state));
  return [...states.map((s) => `${s.screen}:${s.state}`), ...combination.probesSkipped.filter((p) => p.reason === '시간 상한').map((p) => `확인 조작 ${p.id}`)];
}
/** The approved items whose option is not the one that was checked in step 10. */
function otherOptions(m) {
  const checked = new Map((m.of('previews.json').combination?.items ?? []).map((x) => [x.item, x.option]));
  return m.approval.approvedItems.filter((a) => checked.get(a.item) !== a.option);
}
/**
 * Gives a difference the verdict it got in step 10, when it is the same one: the same items with the same options, element,
 * property and both values. The reason goes into the report, so one that quotes words of a change that are not in the
 * approved page is not carried either. A conflict is open again, because step 11 may repair it once. Returns how many were carried.
 */
function carryVerdicts(m) {
  const { runDir } = m, others = otherOptions(m).map((a) => a.item), page = approvedPage(m).text;
  const absent = (why) => [...why.matchAll(/["“‘]([^"”’\n]+)["”’]/g)].some(([, word]) => !page.includes(word) && [...m.sets, ...m.unused].some((s) => s.edits.some((e) => e.text.includes(word))));
  const [now, before] = [REVIEW, 'previews/review.json'].map((f) => join(runDir, f));
  if (!existsSync(now) || !existsSync(before)) return 0;
  const values = (c) => c.evidence.replace(/\. 같은 차이가 다른 \d+곳에도 있음$/, ''), isDifference = (c) => c.kind !== 'replay' && / 의 [\w:.]+: /.test(c.evidence);
  const judged = readJson(before).candidates.filter((c) => !c.gone && isDifference(c) && ['intended', 'conflict'].includes(c.verdict) && filledIn(c.why) && !c.items.some((id) => others.includes(id)) && !absent(c.why)), review = readJson(now);
  const earlier = (c) => judged.find((o) => o.kind === c.kind && hashJson([...o.items].sort()) === hashJson([...c.items].sort()) && values(o) === values(c));
  const same = review.candidates.filter((c) => !c.gone && !c.verdict && !c.why && earlier(c));
  for (const c of same) { const { verdict, why } = earlier(c); Object.assign(c, { verdict, why }); }
  if (same.length) writeJson(now, review);
  return same.length;
}
/**
 * The message about cross probes that pass with none of their items alone, with the field that is wrong. It is often not
 * `expect`: a probe of step 10 may wait for a part of an option that was not chosen.
 */
function probeHelp(m, message) {
  const looks = readJson(join(m.runDir, 'previews/work.json')).looks ?? {}, others = otherOptions(m);
  return message.split('\n').map((line) => {
    const p = probesOf(m).find((v) => line.startsWith(`교차 조작 ${v.id} `)), failed = (p?.items ?? []).map((item) => ({ item, ...looks[`probe-${p.id}-${item}`] })).filter((r) => r.passed === false);
    if (!failed.length) return line;
    const fields = new Set(failed.map((r) => (!r.failed ? 'expect' : /^\d+번째 동작/.test(r.why) ? 'steps' : 'ready'))), other = others.filter((a) => p.items.includes(a.item));
    const file = m.of('previews/cross-probes.json')?.probes.some((v) => v.id === p.id) ? 'previews' : 'modify';
    return [`교차 조작 ${p.id} 이 관련 항목을 하나씩만 적용한 어느 화면에서도 통과하지 못함`, ...failed.map((r) => `${r.item}: ${r.why}`), ...other.map((a) => `${a.item} 의 승인한 안 ${a.option} 는 10단계에서 점검한 안과 다름`),
      `고칠 칸: ${[...fields].join(', ')}. 관련 항목 하나만 적용한 화면에도 있는 요소로 바꿈`, `고칠 곳: ${file}/cross-probes.json`].join('. ');
  }).join('\n');
}
/** Reasons of the reviewer that a report cannot show as they are. */
const insideReasons = ({ runDir }) => (existsSync(join(runDir, REVIEW)) ? readJson(join(runDir, REVIEW)).candidates : []).filter((c) => !c.gone && insideWords(c.why).length)
  .map((c) => `까닭에 내부 말이 있음(${insideWords(c.why).join(', ')}): ${c.items.join(', ')} ${c.evidence}. 보고서에 그대로 나오므로 ${REVIEW} 의 why 를 화면의 말로 고침`);

/** Checks the approved set in the browser, unless that was done. A check that was not finished is not kept as done. */
async function checkApproved(m, { stdout, stderr }) {
  if (isChecked(m)) { stdout.write('승인 조합이 그대로라 점검을 건너뜀\n'); return 0; }
  const combine = async (io) => {
    try { return await previewCommands['preview combine'].run({ positionals: [], options: { set: 'approved', run: m.runDir }, cwd: m.runDir, ...io }); } catch (e) {
      if (e instanceof PfError) e.message = probeHelp(m, e.message);
      throw e;
    }
  };
  let told = '', code = await combine({ stdout, stderr: { write: (s) => { told += s; } } });
  const carried = code ? carryVerdicts(m) : 0;
  if (carried) {
    stdout.write(`10단계의 판정을 옮김: ${carried}건. 항목과 승인한 안, 요소, 속성, 전후 값이 같음\n`);
    code = await combine({ stdout, stderr });
  } else stderr.write(told);
  if (code) return code;
  const inside = insideReasons(m);
  if (inside.length) return refuse(inside, stderr);
  const late = unfinished(m);
  if (late.length) return refuse([`승인 조합의 점검이 시간 상한을 넘음. 점검하지 못한 자리: ${late.join(', ')}. 다시 실행하면 끝난 자리를 두고 새 시간으로 이어감`], stderr);
  if (!readJson(join(m.runDir, CHECKED[1])).combination.statesChecked) {
    removeTree(join(m.runDir, CHECKED[2])); // the next run tries every place again
    return refuse(['승인 조합을 어느 상태에서도 재생하지 못함'], stderr);
  }
  writeJson(join(m.runDir, WORK), { schemaVersion: 1, ...checkState(m) });
  return 0;
}

/** Shared names of the approved sets and the records that nobody judged. */
export const unjudged = (m) => unjudgedIdentifiers(documentText(m.base), m.sets, m.records, [...m.docs.values()].filter((d) => d.kind === 'cross-probes').map((d) => d.value));

// A probe of step 10 that does not fit the approved option is corrected in this step, which does not send the run back.
const PROBES = 'previews/cross-probes.json';
const INPUTS = ['base.html', 'approval-2.json', 'items.json', 'screen-plan.json', 'previews/changes'];
const refuse = (problems, stderr) => { stderr.write(`${problems.map((p) => `실패: ${p}`).join('\n')}\n`); return 1; };

async function compose({ runDir, stdout, stderr }) {
  const m = approvedMaterial(runDir);
  // The time spent waiting for a verdict or a record does not count, so each run has the whole limit.
  if (m.run.phases.modify.status === 'running') failPhase(runDir, 'modify', '다시 실행');
  beginPhase(runDir, 'modify', hashInputs(runDir, INPUTS.filter((f) => existsSync(join(runDir, f)))), { rewrites: [PROBES] });
  noteCopy(runDir);
  if (m.problems.length) return refuse(m.problems, stderr);
  const made = rebuild({ base: m.base, sets: m.sets, records: m.records });
  const { problems, review, unsure } = contentProblems(m, made.text), names = unjudged(m);
  problems.unshift(...reasonProblems(m));
  if (names.length) {
    writeJson(join(runDir, 'modify/candidates.json'), { schemaVersion: 1, candidates: names });
    problems.push(...names.map((c) => `판정하지 않은 공유 식별자 후보: ${c.token} ${c.writer} ${c.reader}. ${c.where}. 판정은 modify/cross-probes.json 에 적음`));
  }
  if (problems.length) return refuse(problems, stderr);
  // The check of the approved set reads the records, so their hashes are written first.
  writeRecords(m, made.records);
  const code = await checkApproved(m, { stdout, stderr });
  if (code) return code;
  writePage(m, made);
  const count = (approval) => m.records.filter((r) => r.active && isApproval(r) === approval).length;
  recordMetrics(runDir, 'modify', { approvalRecords: count(true), qualityRecords: count(false), conflictRecords: m.records.filter((r) => r.active && r.reason === 'conflict').length, repairRecords: m.records.filter((r) => r.active && r.reason === 'repair').length, modifySha256: made.sha256 });
  for (const u of unsure) stdout.write(`${unsureLine(u)}\n`);
  for (const r of review) stdout.write(`검토할 코드 ${r.line}행: ${r.message}. ${r.code}\n`);
  if (!/<title[^>]*>([^<]*)/i.exec(made.text)?.[1].endsWith(TITLE_END)) stdout.write(`문서 제목 끝에 '${TITLE_END.trim()}' 이 없음. 제목은 이유 코드 document 인 DOC 기록으로 바꿈\n`);
  stdout.write(`${PAGE} 작성: 변경 묶음 ${m.sets.length}건, 승인 내용 기록 ${count(true)}건, 품질 보완 기록 ${count(false)}건\n기록을 모두 쓴 뒤 modify check 를 실행\n`);
  return 0;
}

// ---------- modify check ----------

const OUTPUTS = [PAGE, 'diff-catalog.json', 'after-plan.json', ...CHECKED, 'modify/supplements', 'copy.json', PROBES], MAY_LACK = ['modify/supplements', 'copy.json'];
function check({ runDir, stdout, stderr }) {
  const problems = modifyProblems(runDir);
  if (problems.length) return refuse(problems, stderr);
  if (!isChecked(approvedMaterial(runDir))) return refuse(['승인 조합의 점검이 끝나지 않음. modify compose 를 다시 실행'], stderr);
  const late = lateTexts(runDir);
  if (late.length) return refuse(late, stderr);
  if (readRun(runDir).phases.modify.status === 'running') finishPhase(runDir, 'modify', OUTPUTS.filter((f) => !MAY_LACK.includes(f) || existsSync(join(runDir, f))));
  stdout.write('통과: 개선본이 기록에서 다시 만든 결과와 같음\n');
  return 0;
}

const command = (work) => ({
  usage: '[--run <실행 폴더>]', options: { run: { type: 'string' } },
  async run(c) {
    if (c.positionals.length) throw new PfError(`모르는 인자: ${c.positionals.join(' ')}`, 2);
    return work({ ...c, runDir: resolveRun(c) });
  },
});
export const commands = { 'modify compose': command(compose), 'modify check': command(check) };
