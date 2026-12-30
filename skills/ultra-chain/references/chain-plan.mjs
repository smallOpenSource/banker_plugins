#!/usr/bin/env node
// The request and the criteria ralph-qa's plan review gets (<d>/short.md), written from the run folder every round, and
// what a fix has to settle first. The plan goes into <d>/spec.md beside it as what is judged (a `review` line), and the
// prepare command to go on with is given. One run typed them by hand: the criteria changed every round and named AC-1~AC-9
// without their text, AC-5 was turned round three times after whichever seat had spoken last, and each turn left old
// sentences in the spec and the plan, which were the next round's blockers. Pure Node, no dependencies.
//
//   node chain-plan.mjs <run> --out <d>/short.md [--why "AC-5=<why>"] [--basis "AC-5=<sentence>"] [--read]
//
// From the second round on it compares 02-spec.md and 03-plan.md with the round before and writes nothing while
//   - a criterion was reworded or dropped without --why; one already changed in an earlier round also needs --basis, a
//     sentence that stands in the request, the user's answers in 02-spec.md or a tracked document of the repository
//     (for a new criterion --why is taken and not asked for),
//   - other lines still hold words the fix took out, or name a changed criterion, and --read does not say they were read.
//
// Exit codes: 0 written, 1 a file could not be read or written, 2 usage or something to settle first.
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DECIDE, UsageError, appendPlanChange, decodeText, git, planPrepare, readRun, slashed } from "./chain-ledger.mjs";
import { NOTHING } from "./chain-declare.mjs";
import { AC_LINE, criteriaOf, flat } from "./chain-spec.mjs";

const ROUNDS_FILE = ".plan-rounds.json";
const SHOWN = 15;
const DOC_MAX = 1_000_000;
const BASIS_MIN = 8;

const readText = (file) => readFileSync(file, "utf8").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
const clip = (s, max = 220) => (flat(s).length > max ? `${flat(s).slice(0, max)} (줄임)` : flat(s));

// ── the spec ─────────────────────────────────────────────────────────────────

export { criteriaOf };

// The user's own answers, word for word: the section stage 2 keeps them in.
function answersOf(spec) {
  const lines = spec.split("\n");
  const at = lines.findIndex((l) => /^#+\s.*사용자 답변 원문/.test(l));
  if (at < 0) return "";
  const end = lines.findIndex((l, i) => i > at && /^#+\s/.test(l));
  return lines.slice(at + 1, end < 0 ? undefined : end).join("\n").trim();
}

// ── what a fix left behind ───────────────────────────────────────────────────

const PARTICLE = /(?:으로|에서|이나|거나|으면|하면|한다|된다|을|를|은|는|이|가|의|에|로|도|만|과|와|면|고|다)$/;
const stem = (w) => (/^[가-힣]{2,}$/.test(w) ? w.replace(PARTICLE, "") || w : w.toLowerCase());
const ALONE = /^(?:을|를|은|는|이|가|의|에|로|도|만|과|와)$/;
const wordsOf = (line) => (line.replaceAll("`", " ").match(/[\p{L}\p{N}_=<>-]+/gu) ?? []).filter((w) => !ALONE.test(w)).map(stem);
const pairsOf = (line) => wordsOf(line).map((w, i, all) => `${w} ${all[i + 1]}`).slice(0, -1);
const idsIn = (line) => [...new Set(line.match(/\bAC-[A-Za-z0-9]+(?:-\d+)?/g) ?? [])];

// Lines of `now` that still hold two neighbouring words only the lines taken out had, or cite a changed criterion (a line
// that lists three or more only counts them); those that cite one first, then those with the most such words.
export function leftBehind(before, now, changedIds) {
  const files = Object.keys(now);
  const lines = (docs) => files.flatMap((f) => docs[f].split("\n"));
  const [had, has] = [new Set(lines(before)), new Set(lines(now))];
  const added = lines(now).filter((l) => !had.has(l));
  const kept = new Set(added.flatMap(pairsOf));
  const gone = new Set(lines(before).filter((l) => !has.has(l)).flatMap(pairsOf).filter((p) => !kept.has(p)));
  return files.flatMap((file) => now[file].split("\n").map((line, i) => ({ file, no: i + 1, line }))
    .filter(({ line }) => had.has(line) && !changedIds.includes(AC_LINE.exec(line)?.[1]))
    .map((at) => ({ ...at, old: pairsOf(at.line).filter((p) => gone.has(p)), cites: idsIn(at.line).length < 3 ? idsIn(at.line).filter((id) => changedIds.includes(id)) : [] }))
    .filter(({ old, cites }) => old.length || cites.length))
    .sort((a, b) => b.cites.length - a.cites.length || b.old.length - a.old.length);
}

// ── a criterion that changed ─────────────────────────────────────────────────

function changesOf(before, now) {
  const [was, is] = [criteriaOf(before), criteriaOf(now)];
  return [...was].filter(([id, text]) => flat(is.get(id) ?? "") !== flat(text)).map(([id, from]) => ({ id, from, to: is.get(id) ?? null }));
}

// Whether the sentence stands in the request, the user's answers or a tracked document of the repository.
function hasSentence(dir, run, spec, sentence) {
  const want = flat(sentence);
  if (want.length < BASIS_MIN) return false;
  if ([readText(join(dir, "task.md")), answersOf(spec)].some((t) => flat(t).includes(want))) return true;
  const docs = run.repo ? (git(run.repo, ["-c", "core.quotePath=false", "ls-files", "--", "*.md", "*.rst", "README*"]) ?? "").split("\n").filter(Boolean) : [];
  return docs.map((f) => join(run.repo, f)).some((f) => existsSync(f) && statSync(f).size <= DOC_MAX && flat(readText(f)).includes(want));
}

const command = (dir, out) => `node "${slashed(fileURLToPath(import.meta.url))}" "${slashed(resolve(dir))}" --out "${slashed(resolve(out))}"`;

function changeLines({ id, from, to }, again) {
  const lines = [`${id} 의 글이 앞 회차와 다름`, `  앞: ${clip(from)}`, `  지금: ${to === null ? "없음(지움)" : clip(to)}`];
  if (again) {
    return [...lines, `  ${id} 는 앞 회차에서도 고쳤음(${again.why}). 좌석마다 반대로 말해 뒤집는 것일 수 있어, 이번에는 요청이나 저장소 문서의 문장이 있어야 바꿈: --why "${id}=<까닭>" --basis "${id}=<그 문장 그대로>". 사용자가 실제로 답해 정했으면 그 답을 02-spec.md 의 "사용자 답변 원문" 절에 그대로 적고 그 문장을 줌. 문장이 없으면 앞 글로 되돌림`];
  }
  return [...lines, `  고칠 까닭이 맞으면 --why "${id}=<까닭>" 을 더함`];
}

const CHANGE_RULE = [
  "수용 기준을 고치기 전에 볼 것",
  "- 지적이 이 기준과 반대를 요구한 것이면, 요청과 저장소 문서(README 등)에서 앞 글을 받치는 문장을 먼저 찾음. 있으면 기준은 앞 글로 되돌리고 그 문장을 계획의 그 규칙 옆에 그대로 적음. 출처-독립 좌석은 수용 기준을 받지 않고 계획과 저장소 문서로만 판정함",
  "- 거절하기로 한 입력을 말없이 다른 뜻으로 저장하게 바꾸지 않음",
  "- 명세에 없던 것을 정한 것이면 기준을 고치지 않고 새 번호로 더하고, 그 까닭도 --why 로 줌",
];

function unsettled(dir, run, { spec, changes, why, basis, rounds }) {
  const before = new Map(rounds.flatMap((r) => (r.changed ?? []).map((c) => [c.id, c])));
  return changes.flatMap((c) => {
    const again = before.get(c.id);
    const said = basis[c.id] ?? "";
    if (why[c.id] && !NOTHING.test(why[c.id]) && (!again || hasSentence(dir, run, spec, said))) return [];
    return [...changeLines(c, again), ...(again && said && !hasSentence(dir, run, spec, said) ? [`  --basis 의 글은 요청에도 저장소 문서에도 없음: ${clip(said, 120)}`] : [])];
  });
}

// ── short.md ─────────────────────────────────────────────────────────────────

// A line that reads as short.md's own marks would cut the request there (partsOf in ralph-qa's seat-files.mjs).
const quoted = (text) => text.split("\n").map((l) => (/^[\s#*]*(?:수용 기준|시험 근거)[\s*]*(?:[:\uff1a]|$)/.test(l) ? `> ${l}` : l)).join("\n").trim();

// What was settled over the rounds, for the seats: the criteria above it are what counts. Without the reasons one round
// asked for a refusal, the next called it too wide, and neither knew why it stood there. They are told as a record, with
// no word on how to weigh them (ralph-qa: facts only, the seat weighs them).
function settledText(rounds) {
  const line = (s) => s.replace(/\s+/g, " ").replace(/^[-*+]\s+/, "").trim();
  const reason = (c) => `${c.why ? `. 적어 둔 까닭: ${line(c.why)}` : ""}${c.basis ? `. 근거 문장: ${line(c.basis)}` : ""}`;
  const lines = ({ changed = [], added = [] }) => [...changed.map((c) => `- ${c.id} ${c.to === null ? "지움" : "고침"}. 앞 회차의 글: ${line(c.from)}${reason(c)}`), ...added.map((c) => `- ${c.id} 새로 더함${reason(c)}`)];
  const now = lines(rounds.at(-1) ?? {});
  const old = rounds.slice(0, -1).flatMap((r, i) => lines(r).map((l) => `${l} (${i + 1}회차)`));
  return [...(now.length ? ["앞 회차와 달라진 기준:", ...now] : []), ...(old.length ? ["그보다 앞에서 달라진 기준:", ...old] : [])];
}

// `rounds`: what each round settled ({ changed, added }), this one last.
export function shortText(dir, spec, rounds = []) {
  const masters = join(dir, "01-masters.md");
  const answers = answersOf(spec);
  return [
    `사용자 요청: ${quoted(readText(join(dir, "task.md")))}`, ...(answers ? ["사용자 답변:", quoted(answers)] : []),
    "수용 기준:", "구현 전 계획 검토. 계획대로 만들면 아래가 모두 이루어지는지 봄.",
    ...[...criteriaOf(spec).values()].map((t) => (/^[-*+|#]/.test(t) ? t : `- ${t}`)),
    "- 계획에 사전 부검과 확장 시험 계획이 있음",
    ...(existsSync(masters) && /\bM-\d+\b/.test(readText(masters)) ? [`- ${slashed(resolve(masters))} 의 M-n 이 모두 계획의 "전문가 작업 방식 적용" 절에 판정과 함께 있고, 조정과 제외에는 이유가 있음`] : []),
    ...settledText(rounds),
  ].join("\n") + "\n";
}

// ── spec.md ──────────────────────────────────────────────────────────────────

// The plan as a `review` line in <d>/spec.md, added to what is there. A run that wrote short.md by hand left spec.md empty,
// was stopped with no diff, and took the plan for a text of the author's that may not be reviewed.
function specWithPlan(dir, repo, d) {
  const [file, plan] = [join(d, "spec.md"), slashed(join(resolve(dir), "03-plan.md"))];
  const had = existsSync(file) ? decodeText(readFileSync(file)).replaceAll("\r\n", "\n") : "";
  const listed = had.split("\n").some((l) => l.startsWith("review ") && slashed(resolve(repo ?? ".", l.slice(7))) === plan);
  if (!listed) writeFileSync(file, `${had}${had && !had.endsWith("\n") ? "\n" : ""}review ${plan}\n`);
}

// ── one round ────────────────────────────────────────────────────────────────

function readRounds(dir) {
  const file = join(dir, ROUNDS_FILE);
  if (!existsSync(file)) return [];
  try {
    const rounds = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(rounds) ? rounds : [];
  } catch {
    return [];
  }
}

function needFile(dir, name, what) {
  const file = join(dir, name);
  if (!existsSync(file)) throw new UsageError(`${name} 이 없습니다. ${what}`);
  return readText(file);
}

const leftLines = (left) => [
  "이번에 뺀 말이 남았거나 고친 수용 기준을 말하는 줄. 고친 규칙과 어긋나는 문장이면 다음 회차의 blocker 가 됨",
  ...left.slice(0, SHOWN).map((l) => `- ${l.file}:${l.no} ${clip(l.line)}${l.old.length ? ` [뺀 말: ${l.old.slice(0, 3).join(", ")}]` : ""}${l.cites.length ? ` [${l.cites.join(", ")} 를 말함]` : ""}`),
  ...(left.length > SHOWN ? [`- 그 밖에 ${left.length - SHOWN}줄`] : []),
];

function held(dir, out, { open, left }) {
  const steps = [...(open.length ? ["수용 기준을 되돌리거나 위의 값을 더함"] : []),
    ...(left.length ? ["위의 줄을 모두 읽고, 어긋나는 문장은 명세와 계획에서 고침. 계획의 원본이 따로 있으면 그것도 고쳐 03-plan.md 로 다시 복사함"] : [])];
  return [...(open.length ? [...open, ...CHANGE_RULE, ""] : []), ...(left.length ? [...leftLines(left), ""] : []),
    "[지금 할 일] short.md 를 아직 쓰지 않았음. 좌석을 띄우지 않음", ...steps.map((s, i) => `${i + 1}. ${s}`),
    `${steps.length + 1}. 다시 돌림: \`${command(dir, out)}${left.length ? " --read" : ""}\`${left.length ? "(--read 는 그 줄을 읽고 맞췄다는 뜻)" : ""}`].join("\n");
}

function readDocs(dir, out) {
  if (basename(out ?? "") !== "short.md" || !existsSync(dirname(resolve(out)))) throw new UsageError("--out 은 ralph-qa 의 init 이 만든 <d> 안의 short.md 입니다");
  needFile(dir, "task.md", "0단계에서 씁니다");
  const spec = needFile(dir, "02-spec.md", "2단계에서 씁니다");
  if (!criteriaOf(spec).size) throw new UsageError("02-spec.md 에 AC-1 처럼 번호로 시작하는 수용 기준 줄이 없습니다(2단계)");
  return { spec, plan: needFile(dir, "03-plan.md", "합의된 계획을 먼저 복사합니다(3단계 3)") };
}

const byName = ({ spec, plan }) => ({ "02-spec.md": spec, "03-plan.md": plan });

// What the documents changed since the last round, and of that what is not settled yet.
function since(dir, docs, rounds, { why, basis, read }) {
  const last = rounds.at(-1);
  if (!last) return { changes: [], added: [], open: [], left: [] };
  const changes = changesOf(last.spec, docs.spec);
  const had = criteriaOf(last.spec);
  const added = [...criteriaOf(docs.spec)].filter(([id]) => !had.has(id)).map(([id, to]) => ({ id, to, ...(why[id] ? { why: flat(why[id]) } : {}) }));
  return { changes, added, open: unsettled(dir, readRun(dir), { spec: docs.spec, changes, why, basis, rounds }),
    left: read ? [] : leftBehind(byName(last), byName(docs), changes.map((c) => c.id)) };
}

// What to look at when the verdicts are in, said while the criteria are at hand: that run took a seat's word against a
// criterion as the new rule each time.
function beforeFixing(rounds, auto) {
  const turned = [...new Set(rounds.flatMap((r) => (r.changed ?? []).map((c) => c.id)))];
  return `${auto ? `좌석끼리 의견이 다르거나 앞 회차와 반대여도 멈추지 않음. ${DECIDE}. 새로 더한 기준의 까닭은 다음 회차의 이 명령에 --why "AC-n=<까닭>" 으로 줌(다음 좌석이 봄)\n` : ""}판정이 오면 계획을 고치기 전에, 그 고침이 02-spec.md 의 수용 기준과 어긋나는지 지적마다 봄. 어긋나면 기준을 뒤집지 않고 그 기준을 받치는 문장을 계획에 적음${turned.length ? `(이미 한 번 고친 기준: ${turned.join(", ")})` : ""}`;
}

/** One round: { ok, text }. Writes <d>/short.md and remembers the two documents, or says what is to be settled first. */
export function planRound(dir, { out, why = {}, basis = {}, read = false }) {
  const docs = readDocs(dir, out);
  // The same <d> again is the same round: compared with the one before it, and put in its place.
  const at = slashed(resolve(out));
  const rounds = readRounds(dir).filter((r) => r.out !== at);
  const { changes, added, open, left } = since(dir, docs, rounds, { why, basis, read });
  if (open.length || left.length) return { ok: false, text: held(dir, out, { open, left }) };
  const round = rounds.length + 1;
  const changed = changes.map((c) => ({ ...c, why: flat(why[c.id]), ...(basis[c.id] ? { basis: flat(basis[c.id]) } : {}) }));
  const all = [...rounds, { out: at, ...docs, changed, added }];
  const run = readRun(dir), auto = run?.auto === true, d = dirname(resolve(out));
  specWithPlan(dir, run?.repo, d);
  writeFileSync(out, shortText(dir, docs.spec, all));
  writeFileSync(join(dir, ROUNDS_FILE), `${JSON.stringify(all)}\n`);
  if (changed.length || (auto && added.length)) appendPlanChange(dir, round, changed, auto ? added : []);
  const same = rounds.length && rounds.at(-1).spec === docs.spec && rounds.at(-1).plan === docs.plan;
  return { ok: true, text: `${round}회차의 ${at} 를 씀(요청 원문과 수용 기준 ${criteriaOf(docs.spec).size}개). 이 파일은 고치지 않음. 같은 폴더의 spec.md 에 계획의 review 줄이 있음(검토 대상은 계획이라 저자가 썼어도 됨. 02-spec.md 는 적지 않음)\n`
    + `[지금 할 일] 이어서 돌림: ${planPrepare(dir, run ?? {}, d)}${rounds.length ? ' 앞 회차의 verdicts 를 적었으면 --verdicts "<v>"(그 출력의 dir) 를 더함' : ""}\n${beforeFixing(all, auto)}`
    + `${same ? "\n명세와 계획이 앞 회차와 같음. 지적을 고쳤으면 03-plan.md 로 다시 복사하고 이 명령을 다시 돌림" : ""}` };
}

// ── command line ─────────────────────────────────────────────────────────────

const USAGE = 'usage: node chain-plan.mjs <run> --out <d>/short.md [--why "AC-5=<까닭>"] [--basis "AC-5=<문장>"] [--read]';

function pair(value, name) {
  const [, id, text] = /^(AC-[A-Za-z0-9-]+)=([\s\S]*\S[\s\S]*)$/.exec(value ?? "") ?? [];
  if (!id) throw new UsageError(`${name} 의 값은 "AC-5=<글>" 꼴입니다(받은 값 ${value})`);
  return { [id]: text };
}

export function parseArgs(argv) {
  const [dir, ...rest] = argv;
  if (!dir || dir.startsWith("--")) throw new UsageError(USAGE);
  const o = { why: {}, basis: {}, read: false };
  while (rest.length) {
    const name = rest.shift();
    if (name === "--read") o.read = true;
    else if (name === "--out" && rest.length) o.out = rest.shift();
    else if (name === "--why" || name === "--basis") Object.assign(o[name.slice(2)], pair(rest.shift(), name));
    else throw new UsageError(`모르는 인자 ${name}\n${USAGE}`);
  }
  return { dir: resolve(dir), o };
}

export function main(argv, out = process.stdout, err = process.stderr) {
  try {
    const { dir, o } = parseArgs(argv);
    const { ok, text } = planRound(dir, o);
    out.write(`${text}\n`);
    return ok ? 0 : 2;
  } catch (e) {
    err.write(`chain-plan: ${e.message}\n`);
    return e instanceof UsageError ? 2 : 1;
  }
}

const invokedDirectly = () => {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
