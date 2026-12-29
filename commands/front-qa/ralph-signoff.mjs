#!/usr/bin/env node
/**
 * ralph-signoff: writes a reviewer's approval into the PRD of OMC's ralph (Claude Code), from the record of that reviewer.
 *
 *   node ralph-signoff.mjs <repo>
 *
 * `omc ralph closeout` wants `architectVerified` on every story. OMC sets it from a Stop hook, one story per stop, and
 * only for an Architect that answered the hook's own request, so a reviewer a skill asks itself never counts. This sets
 * it when the last reviewer since ralph started approved (review-records.mjs) and no file of the run changed after that
 * answer. Nothing else sets it: without that record the PRD stays as it is, and the skill's report says so. Feedback
 * commands of the PRD that lose the exit code of their test are sent back once before that: `omc ralph verify` passed them.
 * Exit: 0 signed, 1 not signed and why, 2 a wrong call.
 *
 * The other exports are what a report asks about the run: the files changed since a commit, whether the last approval
 * still holds, and whether an OMC mode is still on (its Stop hook then turns every last answer back) and what ends it.
 * front-qa's copy is the source; skills/ralph-qa and skills/visual-ralph hold copies (scripts/sync-adapter.js).
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { approved, readReviews, watchLines } from "./review-records.mjs";

export const RULES = "rules-for-review.md";
const STALE = 2 * 60 * 60 * 1000; // OMC's Stop hook lets a state go that nobody touched for this long

// git's answer in the repo, or null. No stdin: the Codex sandbox on Linux gives a child none it can read.
export function git(repo, ...args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", windowsHide: true, maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
  return r.status === 0 ? r.stdout : null;
}

export const changedAt = (file) => { try { const s = statSync(file); return Math.max(s.ctimeMs, s.mtimeMs); } catch { return 0; } };

// The commit the run started from: the last one before `since` (ms), unless `told` names it.
export function baseOf(repo, told, since) {
  const commit = told ? git(repo, "rev-parse", "--verify", "--quiet", `${told}^{commit}`) : since && git(repo, "rev-list", "-1", `--before=${Math.floor(since / 1000)}`, "HEAD");
  return commit?.trim().slice(0, 12) || null;
}

/**
 * The newest change to a file of the run, from the commit `base` to the work tree: { file, at (ms) } or null. A file that
 * is gone has the time of its folder. `fresh` adds the files git does not track yet; a gate may write such files too.
 */
export function lastChange(repo, base, fresh = false) {
  if (!base) return null;
  const names = (...args) => (git(repo, ...args) || "").split("\0").filter(Boolean);
  const files = names("diff", "--name-only", "--relative", "-z", base).filter((f) => !/^\.om[cx]\//.test(f))
    .concat(fresh ? names("ls-files", "--others", "--exclude-standard", "-z").filter((f) => !/^\.[^/]+\//.test(f)) : []);
  const timeOf = (path) => (existsSync(path) ? statSync(path).mtimeMs : timeOf(dirname(path)));
  return files.map((file) => ({ file, at: timeOf(join(repo, file)) })).sort((a, b) => b.at - a.at)[0] || null;
}

// What is wrong with the last answer of the code's reviewers, or "". An approval is of the code as it was then.
export function lastProblem(last, change) {
  if (!last) return "구현을 본 검토자가 없음. 구현 검토부터 받음";
  const said = last.held || last.verdict;
  if (said && !approved(said)) return `구현을 본 마지막 판정이 승인이 아님(${last.by}: "${said}"). 고칠 것을 고치고 검토를 다시 받음`;
  return change && change.at > last.at ? `마지막 승인(${last.by}) 뒤에 바뀐 파일이 있음: ${change.file}. 검토자에게 지금 코드를 다시 보임` : "";
}

const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { return null; } };
const sessionDir = (repo, env) => (/^[\w-]{4,100}$/.test(env.CLAUDE_CODE_SESSION_ID || "") ? join(repo, ".omc", "state", "sessions", env.CLAUDE_CODE_SESSION_ID) : "");

/** Whether OMC's ralph is still on in this session, so that its Stop hook would turn the last answer back. */
export function ralphOn(repo, env) {
  const dir = sessionDir(repo, env), s = dir && readJson(join(dir, "ralph-state.json"));
  const touched = s ? Math.max(...[s.last_checked_at, s.updated_at, s.started_at].map((t) => Date.parse(t) || 0)) : 0;
  return s?.active === true && Date.now() - touched < STALE;
}

// Why cancel gets no arguments: its text holds a shell function with "$1". Claude Code puts the second word of the
// arguments there, which breaks the function, and then does not add the arguments at the end of the text.
const BARE = "인자 없이(인자는 cancel 본문의 `$1` 자리에 들어가 그 명령을 깨뜨리고, 끝에 남지도 않는다)";

const TOOL = "mcp__plugin_oh-my-claudecode_t__state_clear";
export const clearCall = (mode, session) => `\`${TOOL}\` 를 {"mode": "${mode}", "session_id": "${session}"} 로 부름(목록에 없으면 먼저 \`ToolSearch("select:${TOOL}")\`)`;

/** The modes of this session whose Stop hook turns the last answer back: [{ mode, file }]. */
export function modesOn(repo, env) {
  const dir = sessionDir(repo, env), at = (mode) => join(dir, `${mode}-state.json`);
  const planning = () => { try { return readJson(at("ralplan"))?.active === true && Date.now() - statSync(at("ralplan")).mtimeMs < STALE; } catch { return false; } };
  return dir ? [["ralph", ralphOn(repo, env)], ["ralplan", planning()]].filter(([, on]) => on).map(([mode]) => ({ mode, file: at(mode) })) : [];
}

/** Turns one mode of this session off as OMC's own hook does at its limit (`active: false`); whether it is off now. */
export function turnOff({ file }) {
  try {
    const part = `${file}.${process.pid}`;
    writeFileSync(part, `${JSON.stringify({ ...readJson(file), active: false, last_checked_at: new Date().toISOString() }, null, 2)}\n`);
    renameSync(part, file);
  } catch {
    // held open by another program: the caller says so
  }
  return readJson(file)?.active === false;
}

// How often a report was held back, this time counted, in a file of the run's own folder. One that cannot be kept ends the holding.
const HELD_MAX = 2;
function countHeld(counter) {
  try {
    const nth = (Number(existsSync(counter) && readFileSync(counter, "utf8")) || 0) + 1;
    writeFileSync(counter, String(nth));
    return nth;
  } catch {
    return HELD_MAX + 1;
  }
}

/**
 * What a report does while a mode of OMC is on: { stop } is said instead of its text, HELD_MAX times. Then the modes of
 * this session are turned off here and { note } goes ahead of the text; {} when none is on. One run was told four times to
 * call the cancel, which looked in another session's folder and found nothing: so the file and the call are named.
 * `counter`: the file of the run's folder that counts. `command`: what gives the text once they are off. `first`: what is
 * left to do before that, `also`: a word on the session's id.
 */
export function holdAnswer(repo, env, { counter, command, first = "ralph 의 남은 마무리(검토 승인 기록, closeout)가 있으면 먼저 하고, ", also = "" }) {
  const on = modesOn(repo, env), names = on.map((m) => m.mode).join(", "), shown = (list) => list.map((m) => m.file.split(sep).join("/")).join(", "), files = shown(on), session = env.CLAUDE_CODE_SESSION_ID;
  const nth = on.length ? countHeld(counter) : 0;
  if (nth > HELD_MAX) {
    const left = on.filter((m) => !turnOff(m));
    if (left.length) return { note: `OMC 의 상태를 끄지 못함: ${shown(left)}. Stop 훅이 답을 막으면 그 지시를 따르지 않고 아래 글을 그대로 다시 보냄\n\n` };
  }
  if (!on.length || nth > HELD_MAX) {
    try { unlinkSync(counter); } catch { /* none, or counted on from there */ }
    return on.length ? { note: `켜져 있던 OMC 의 ${names} 를 이 명령이 껐음(${files} 의 active)\n\n` } : {};
  }
  return { stop: `아직 보내지 않음: 이 세션(${session})의 OMC ${names} 가 켜져 있어, 지금 답을 내면 OMC 의 Stop 훅이 막음. 본 파일: ${files}
[지금 할 일] ${first}${on.map((m) => clearCall(m.mode, session)).join(". 이어서 ")}. session_id 는 이 글자 그대로임${also}
그다음 같은 턴에서 아래 명령을 다시 돌려 나온 글을 마지막 답으로 보냄. 보고를 손으로 쓰거나 정리 글을 답으로 내지 않음. 도구가 끄지 못했어도 다시 돌림(지금 ${nth}번째. ${HELD_MAX + 1}번째에는 이 명령이 스스로 끄고 글을 냄)
${command}` };
}

// When ralph started in this session (ms), or 0. An OMC before 5.29 wrote another name.
function startOf(dir) {
  return ["ralph-state.json", "ralph.json"].map((n) => Date.parse(readJson(join(dir, n))?.started_at) || 0).find(Boolean) || 0;
}

/**
 * How the review of the code stands for this sign-off: { since, started, reviews, last, seat, problem }. `since` (ms): only
 * the reviews after it count, 0 when nothing tells when ralph began. `problem`: what is wrong with the last one, or "". A
 * chain that asks before it sends its author here gets the same answer: one counted the reviews from before ralph too, and
 * sent its author back to a refusal three times.
 */
export function reviewStanding(repo, env) {
  // Without ralph's own start, a front-qa run began when it copied its review rules, and its plan was reviewed after that.
  const started = startOf(sessionDir(repo, env)), since = started || changedAt(join(repo, ".omc", "plans", RULES));
  if (!since) return { since, started, reviews: null, last: undefined, seat: undefined, problem: lastProblem() };
  const reviews = readReviews({ codex: false, since, env, planned: !started }), last = reviews?.after.at(-1);
  const seat = last && { by: last.label, verdict: last.line, held: last.line ? "" : "판정 줄 없음", at: last.at };
  return { since, started, reviews, last, seat, problem: lastProblem(seat, lastChange(repo, baseOf(repo, "", since), true)) };
}

// Where OMC looks for the PRD, in its order.
function prdOf(repo, dir) {
  const file = [join(dir, "prd.json"), join(repo, "prd.json"), join(repo, ".omc", "prd.json")].find((f) => existsSync(f)), prd = file && readJson(file);
  return Array.isArray(prd?.userStories) && prd.userStories.length ? { file, prd } : null;
}

// Without a PRD there is nothing to sign, and no closeout to go on with. One run built straight from the plan and was
// told of the closeout here; all it had was the `stories` that OMC 5.29.1 and later puts in .omc/prd.json as a ralph starts.
function noPrd(repo, dir) {
  const file = join(dir, "prd.json"), made = join(repo, ".omc", "prd.json"), scaffold = Array.isArray(readJson(made)?.stories) ? `. ${made} 은 OMC 가 만든 처음 틀이라 PRD 가 아님` : "";
  return { why: `이 세션의 PRD 를 읽지 못함(${file})${scaffold}`, said: "ralph 의 PRD 를 쓰지 않아 승인을 적을 이야기가 없음",
    todo: `승인된 계획의 이야기와 수용 기준을 그대로 옮겨 ${file} 을 쓴다(project, branchName, description, userStories. 이야기의 passes 는 모두 false). 이야기마다 수용 기준을 지금 코드에서 확인해 확인한 이야기만 true 로 바꾸고, 그 PRD 를 주어 ralph 의 검토자에게 승인을 받는다. 계획에 없는 이야기나 기준을 지어 넣지 않는다.` };
}

// OMC's mark of the criteria a story was done to. A story that is done but has no mark gets the one of its criteria now.
function criteriaOf({ acceptanceCriteria = [], criterionAmendments }) {
  return `sha256:${createHash("sha256").update(JSON.stringify({ acceptanceCriteria, criterionAmendments: criterionAmendments || [] })).digest("hex")}`;
}

function sign({ file, prd }) {
  const userStories = prd.userStories.map((s) => {
    const mark = s.completionCriteriaRevision || criteriaOf(s);
    return { ...s, completionCriteriaRevision: mark, architectVerified: true, architectVerificationCriteriaRevision: mark };
  });
  const fresh = `${file}.${randomBytes(6).toString("hex")}.new`;
  writeFileSync(fresh, `${JSON.stringify({ ...prd, userStories }, null, 2)}\n`, { flag: "wx" });
  renameSync(fresh, file);
}

const NO_HANDS = "`architectVerified` 를 손으로 적거나 OMC 의 `dist` 함수를 불러 채우지 않는다.";
// The report's command of the skill whose copy this is, or "". It checks what it is given while ralph is still on, so that
// once ralph is off one command is left. A run that had cancel first never made the report, and wrote its own.
function reportCommand(repo) {
  const beside = (name) => { const file = join(dirname(fileURLToPath(import.meta.url)), name); return existsSync(file) ? file : ""; };
  const front = beside("front-qa-report.mjs"), visual = beside("visual-loop.mjs");
  return front ? `node "${front}" "${join(repo, ".omc", "plans", "front-qa-report.json")}"` : visual ? `node "${visual}" report '<아티팩트 경로>' 에 \`visual-loop.mjs next\` 가 알린 인자를 붙인 명령` : "";
}
const steps = (report) => (report ? `2. ralph 를 끄기 전에 보고 명령을 실행한다. ralph 가 켜진 동안에는 글 대신 채울 것이나 ralph 를 끄는 호출을 낸다: ${report}
3. 그 명령이 낸 호출을 그대로 부르고, 같은 턴에서 그 명령을 다시 실행해 나온 글을 마지막 답으로 보낸다. 정리 글이나 손으로 쓴 요약은 답이 아니다`
  : `2. \`/oh-my-claudecode:cancel\` 을 ${BARE} 부른다. 그 전에 답을 내면 Stop 훅이 막는다. cancel 의 정리 글은 답으로 내지 않는다
3. 같은 턴에서 부른 스킬의 다음 단계나 보고로 간다. 마지막 답은 그 스킬의 보고다`);
const closeout = (id) => `\`omc ralph closeout --deslop <completed|skipped> --session ${id}\``;
// The report command reads these itself. Any other skill writes its own report.
function watched(last, repo) {
  const lines = watchLines(last);
  return lines.length ? `${lines.join("\n")}\n${reportCommand(repo) ? "보고 명령이 남은 것에 옮기므로 따로 적지 않는다" : "부른 스킬의 보고에 남은 것으로 한 줄씩 적는다"}\n` : "";
}
const next = (id, repo) => `다음 할 일은 이 차례다.
1. 슬롭 정리가 남았으면 하고 ${closeout(id)}, \`omc ralph verify --session ${id}\`
${steps(reportCommand(repo))}
closeout 이 거부해도 멈추지 않고, 미완료인지 스스로 정하지 않는다. 그 오류 줄을 보고에 적는다(front-qa 는 자료의 closeout 칸, visual-ralph 는 report 의 --closeout). ${NO_HANDS}`;
// `todo`: what clears it. `said`: the reason as the report gives it. A run told the user another one, "no approval of each
// story", when only `passes` was missing.
const refused = ({ why, todo = "그것을 푼다.", said = why }, repo, id) => `적지 않음: ${why}
다음 할 일: ${todo} 그다음 같은 명령을 다시 실행한다: node "${fileURLToPath(import.meta.url)}" "${repo}"
${NO_HANDS} 끝내 풀 수 없으면 그대로 두고, closeout 이 거부한 줄과 이 까닭을 보고에 적는다(명령은 ${closeout(id)}). 까닭은 아래 줄을 글자 그대로 옮기고 다른 까닭을 붙이지 않는다.${reportCommand(repo) && ` 그때도 ralph 를 끄기 전에 보고 명령을 실행한다: ${reportCommand(repo)}`}
[보고에 옮길 까닭] 검토 승인을 prd.json 에 적지 못함: ${said}`;

// The stories the PRD does not call done, or null. `review`: what is wrong with the last review, or "".
function openStories({ file, prd }, review, seat) {
  const open = prd.userStories.filter((s) => s.passes !== true).map((s) => s.id).join(", ");
  if (!open) return null;
  const rest = review ? `그것과 따로 풀 것: ${review}` : `검토자의 승인은 기록에 있음(${seat.by}: "${seat.verdict}"). 이야기마다 따로 받을 승인은 없음`;
  return { why: `prd.json 에 끝냈다고 적지 않은 이야기: ${open}. ${rest}`, said: `passes 가 true 가 아닌 이야기가 있음(${open}). ${rest}`,
    todo: `이야기마다 수용 기준을 확인하고, 확인한 이야기에만 ${file} 의 passes 를 true 로 적는다(completionCriteriaRevision 은 이 명령이 채움).` };
}

// ── feedback commands that lose the exit code of their test ─────────────────
// `omc ralph verify` calls exit 0 a pass and reads no output then. Three skills told it to filter a test through
// `grep -Ev`: with a failing test grep finds lines and ends with 0. Only what surely loses the code is named here.

// A command line as the shell takes it apart: [{ text, op }], `op` being the operator after it. Quotes, ( ) and { } stay whole.
const TOKEN = /'[^']*'|"(?:\\[^]|[^"\\])*"|`[^`]*`|\$\{[^}]*\}|\\[^]|\$?\(|\)|\{(?=\s)|\}|\d*[<>]+&?[\d-]*|&>|\|\||&&|\|&?|[;&\n]|[^]/g;
function partsOf(line) {
  const parts = [{ text: "", op: "" }];
  let depth = 0;
  for (const token of line.trim().match(TOKEN) ?? []) {
    if (/^(\$?\(|\{)$/.test(token)) depth++;
    if (/^[)}]$/.test(token)) depth--;
    if (depth || !/^(\|\||&&|\|&?|[;&\n])$/.test(token)) parts[parts.length - 1].text += token;
    else {
      parts[parts.length - 1].op = token;
      parts.push({ text: "", op: "" });
    }
  }
  const whole = parts.map(({ text, op }) => ({ text: text.trim(), op })).filter((p) => p.text);
  return depth ? [] : whole;
}
const joined = (parts) => parts.map(({ text, op }) => (op ? `${text} ${op} ` : text)).join("");
const ALWAYS_ZERO = /^(true|:|exit(\s+\/b)?\s+0|(echo|printf)\b[^]*)$/i;
const OF_POWERSHELL = /^(Select-String|sls|Where-Object|Out-\w+)\b/i;
const NO_CODE = /^(tail|head|cat|tee|sort)\b/;
const FILTER = /^([efz]?grep|rg|findstr)\b/i;
const LEAVES_OUT = /\s-[a-z]*v|--invert-match|\s\/v\b/i;
const FAILED = /not ok|[✖✗✘×]|(?<!\b0 )\bfail(ed|ures?|ing|s)?\b(?![:=\s]+0)|(?<!\b0 )\berrors?\b(?![:=\s]+0)/i;
const RUNNER = /--test\b|\b(npm|pnpm|yarn|bun)\s+(run\s+)?(t|test|lint|build|typecheck|check)\b|\b(vitest|jest|mocha|ava|tap|pytest|tox|unittest|tsc|eslint|biome|ruff|mypy|flake8|phpunit|rspec|playwright)\b|\b(cargo|go|dotnet|mvn|gradlew?|make)\s[^]*\b(test|check|build|lint|vet|verify)\b/;
const loses = (first, last) => NO_CODE.test(last) || OF_POWERSHELL.test(last) || (FILTER.test(last) && RUNNER.test(first) && (LEAVES_OUT.test(last) || FAILED.test(last)));

/** The same command with the exit code of its test kept, or null when nothing is seen to lose it. */
export function keepsCode(line, platform = process.platform) {
  const inner = /^(?:\S*[\\/])?(?:ba|z|da)?(?:sh|cmd|powershell|pwsh)(?:\.exe)?\s+(?:[-/]\S+\s+)*(["'])((?:(?!\1)[^])*)\1$/i.exec(line.trim());
  if (inner) return keepsCode(inner[2], platform);
  if (/pipefail|LASTEXITCODE|PIPESTATUS/i.test(line)) return null;
  const parts = partsOf(line), last = parts[parts.length - 1], before = parts[parts.length - 2];
  if (!before) return null;
  if (["||", ";", "&", "\n"].includes(before.op) && ALWAYS_ZERO.test(last.text)) {
    const rest = joined([...parts.slice(0, -2), { text: before.text, op: "" }]);
    return keepsCode(rest, platform) ?? rest;
  }
  let from = parts.length - 1;
  while (from > 0 && /^\|&?$/.test(parts[from - 1].op)) from--;
  const first = parts[from];
  if (from === parts.length - 1 || first.text.startsWith("!") || !loses(first.text, last.text)) return null;
  const lead = joined(parts.slice(0, from));
  // cmd takes neither the filter's shell form nor `NAME=value` ahead of a command.
  return platform === "win32" || OF_POWERSHELL.test(last.text) ? `${lead}${first.text.replace(/\s*2>&1$/, "").replace(/^(\w+=\S*\s+)+/, "")}`
    : `${lead}o=$(${first.text}) || { printf '%s\\n' "$o" | ${joined(parts.slice(from + 1))}; exit 1; }`;
}

// What the PRD's own commands lose: { problem } once for the same commands, then { note }, a line for the report. A word
// this reads wrongly then holds nothing up; where it cannot be kept that it was said, it is only a line at once.
function lostCodes({ file, prd }, dir, id) {
  const commands = Array.isArray(prd.feedbackCommands) ? prd.feedbackCommands.filter((c) => typeof c === "string") : [];
  const lost = commands.map((command) => ({ command, kept: keepsCode(command) })).filter((c) => c.kept);
  if (!lost.length) return {};
  const names = lost.map((c) => `\`${c.command}\``).join(", "), told = join(dir, "banker-feedback.json"), said = JSON.stringify(lost.map((c) => c.command));
  const note = `남은 것으로 보고에 적음: 피드백 명령이 시험의 종료 코드를 잃어 떨어진 시험도 통과로 나올 수 있음. ${names}\n`;
  if (JSON.stringify(readJson(told)) === said) return { note };
  try { writeFileSync(told, said); } catch { return { note }; }
  return { problem: { why: `PRD 의 feedbackCommands 가 시험의 종료 코드를 잃어, 떨어진 시험도 \`omc ralph verify\` 를 통과함: ${names}`,
    todo: `${file} 의 feedbackCommands 를 이렇게 바꾼다.\n${lost.map((c) => `- \`${c.command}\` 대신 \`${c.kept}\``).join("\n")}
\`omc ralph verify --session ${id}\` 를 돌린다. 바꾼 명령은 기준선에 없어 실패가 모두 새 것으로 나온다. 이번 작업이 만든 실패는 고치고 검토를 다시 받는다. 시작 전 기록에도 있던 실패만 남았을 때만 \`omc ralph verify --write-baseline --session ${id}\` 로 기준선을 다시 적는다. closeout 이 없다는 줄은 아직 풀지 않는다.` } };
}

export function main(argv, env) {
  const repo = argv[0] && resolve(argv[0]), dir = repo ? sessionDir(repo, env) : "", id = env.CLAUDE_CODE_SESSION_ID;
  if (argv.length !== 1 || !dir) return ["사용법: Claude Code 안에서 node ralph-signoff.mjs <저장소>", 2];
  const found = prdOf(repo, dir);
  if (!found) return [refused(noPrd(repo, dir), repo, id), 1];
  const { since, reviews, last, seat, problem: review } = reviewStanding(repo, env);
  if (!since) return [refused({ why: "이 세션에서 ralph 를 시작한 기록(ralph-state.json)이 없음. cancel 을 먼저 불렀으면 남지 않음" }, repo, id), 1];
  const { problem: lost, note = "" } = lostCodes(found, dir, id);
  if (lost) return [refused(lost, repo, id), 1];
  if (found.prd.userStories.every((s) => s.architectVerified === true && reviews?.stories.includes(s.id))) return [`검토 승인이 이미 적혀 있음(OMC 의 Stop 훅이 이야기마다 받음)\n${note}${next(id, repo)}`, 0];
  const problem = openStories(found, review, seat) || (review && { why: review });
  if (problem) return [refused(problem, repo, id), 1];
  sign(found);
  return [`검토 승인을 적음: ${found.prd.userStories.map((s) => s.id).join(", ")}. 근거: ${last.label} 의 판정 줄 "${last.line}"\n${watched(last, repo)}${note}${next(id, repo)}`, 0];
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  const [out, status] = main(process.argv.slice(2), process.env);
  console.log(out);
  process.exitCode = status;
}
