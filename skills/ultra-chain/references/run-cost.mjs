#!/usr/bin/env node
/**
 * run-cost: settles, before a run goes on alone, the USD cost limit that OMC's ralph asks for when it starts (5.30).
 *
 *   node run-cost.mjs start <repo> --question-tool <yes|no> [--answer <금액|없음> --said <사용자의 말 원문>] [--auto]
 *   node run-cost.mjs set <repo>      once ralph's state is on: gives OMC the amount
 *   node run-cost.mjs line <repo>     the report's line
 *
 * ralph's question ended the turn of a `claude -p` run nobody could answer, and two others went on with reasons they made
 * up. So a script tells whether someone can answer: nobody in a `claude -p` run (sdk-cli), whatever the model says of the
 * tool (one said yes with no such tool in its list, and the run ended on the question); in another SDK run whoever its
 * question tool reaches; in any other session the user.
 * It keeps the user's words, and the reports read them from here. `omc budget usd` is called only when its own help shows
 * it: an `omc` without the command, that of the 5.30.0 plugin among them, takes the words for a prompt and starts Claude.
 * The record is <repo>/.omc/plans/run-cost.json, of this session alone. Claude Code only: Codex's ralph asks nothing.
 * Exit: 0 settled, 1 ask the user or try again, 2 a wrong call.
 * front-qa's copy is the source; skills/ralph-qa and skills/visual-ralph hold copies (scripts/sync-adapter.js).
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const USAGE = `사용법(Claude Code 안에서): node run-cost.mjs start <저장소> --question-tool <yes|no> [--answer <금액|없음> --said '<사용자의 말 원문>'] [--auto]
       node run-cost.mjs set <저장소>
       node run-cost.mjs line <저장소>`;
const FREE = /^(?:없음|한도 ?없음|none|0)$/i, USD = /^\$?(\d+(?:\.\d+)?) ?(?:USD|달러)?$/i;

// Words for "no limit". A session handed over "끝까지 진행해 줘", said of the whole task, as the answer 없음, and the report
// called that the user's answer. Words these miss are still quoted in the report, as an answer in which none were found.
const NONE_SAID = [
  /^["'“]?(?:없음|없어요?|없다|없습니다|없이(?: 해 ?줘| 진행)?|상관 ?없(?:음|어요?|습니다|이)|none|0|\$0|0 ?(?:usd|달러|불|원))["'”]?[\s.!]*$/,
  /(?:한도|상한|제한|예산|비용|금액|돈|리밋|limit|budget)[^.!?\n\d]{0,12}?(?:없|불필요|상관 ?안|무관|신경 ?(?:쓰지|안)|무시|해제|풀어|빼|안 ?(?:둬|두|걸|정|잡)|(?:두|걸|정하|잡|설정하|넣|하)지 ?(?:마|말|않)|필요하지 ?않)/,
  /무제한|무한정|무한도|얼마든지|얼마가 ?(?:들|나오|나와)(?:든|건|더라도|어도|도)/,
  /\b(?:no|without|zero)\s+(?:(?:a|an|any|the|set|hard|cost|usd|dollar|spend(?:ing)?|money|price|budget)\s+){0,3}(?:limits?|caps?|budget|ceiling|maximum)\b/,
  /\b(?:unlimited|uncapped|limitless|unrestricted)\b|\bwhatever it (?:costs|takes)\b/,
  /\b(?:don't|do not|no need to|needn't)\s+(?:(?:set|put|use|add|apply|need|want|have|a|an|any|the|cost|usd|spending)\s+){0,4}(?:limit|cap|budget)\b/,
  /\b(?:cost|money|price|budget)\s+(?:does not|doesn't|is no|is not|isn't)\s+(?:matter|object|(?:an? )?(?:issue|concern|problem))/,
];
const NOT_WITHOUT = /없(?:이|이는|으면|는 ?건|는 ?것은?)[^.!?\n]{0,6}(?:안 ?(?:돼|되|됩)|하지 ?(?:마|말)|곤란)|\b(?:don't|do not|never)\b[^.!?\n]{0,20}\bwithout\b/;
const plain = (said) => said.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
const saysNone = (said) => NONE_SAID.some((re) => re.test(plain(said))) && !NOT_WITHOUT.test(plain(said));
const hasNumber = (said, usd) => (said.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).some((n) => Number(n) === usd);
// The amounts of money in the words, the lowest first. A number alone is one only when it is the whole answer.
const amountsIn = (said) => [...plain(said).matchAll(/^\$?(\d+(?:\.\d+)?)$|\$ ?(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?) ?(?:usd|달러|불|dollars?|bucks)/g)].map((m) => Number(m[1] ?? m[2] ?? m[3])).filter((n) => n > 0).sort((a, b) => a - b);

const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { return null; } };
const recordFile = (repo) => join(repo, ".omc", "plans", "run-cost.json");

function save(repo, record) {
  const file = recordFile(repo);
  mkdirSync(dirname(file), { recursive: true });
  const fresh = `${file}.${randomBytes(6).toString("hex")}.new`;
  writeFileSync(fresh, `${JSON.stringify({ ...record, at: new Date().toISOString() }, null, 2)}\n`, { flag: "wx" });
  renameSync(fresh, file);
}

// omc in the repo, with no stdin. On Windows it is a .cmd, which needs a shell; the words are this file's own and a number.
function omc(repo, env, ...args) {
  const opts = { cwd: repo, env, encoding: "utf8", timeout: 60000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] };
  return process.platform === "win32" ? spawnSync(["omc", ...args].join(" "), { ...opts, shell: true }) : spawnSync("omc", args, opts);
}
const canSet = (repo, env) => /^Usage: omc budget usd\b/m.test(omc(repo, env, "budget", "usd", "--help").stdout || "");

// Whether the ralph of an OMC this session can have asks for a limit: the plugins' bin folders are on PATH. Unknown counts as yes.
function ralphAsks(env) {
  const real = (p) => { try { return realpathSync(p); } catch { return p; } };
  const bins = (env.PATH || env.Path || "").split(delimiter).filter(Boolean).flatMap((d) => [d, dirname(real(join(d, "omc")))]);
  const list = readJson(join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "plugins", "installed_plugins.json"))?.plugins || {};
  const plugins = Object.keys(list).filter((k) => k.startsWith("oh-my-claudecode@")).flatMap((k) => list[k]).map((p) => p?.installPath).filter(Boolean);
  const files = [...bins.map((d) => dirname(d)), ...plugins].map((d) => join(d, "skills", "ralph", "SKILL.md")).filter((f) => existsSync(f));
  return !files.length || files.some((f) => readFileSync(f, "utf8").includes("<Run_Cost_Limit>"));
}

// `loose`: the words do not have the amount the session handed over with them.
function usdLine({ usd, said, set: done, why = "걸지 않음", loose }) {
  if (loose) return `구현 단계에 ${usd} USD 를 ${done ? "OMC 에 걺" : `OMC 에 걸지 못하고 한도 없이 진행함(${why})`}. 사용자의 답("${said}")에 그 숫자는 없음`;
  return done ? `사용자의 답("${said}")대로 구현 단계에 ${usd} USD 를 OMC 에 걺` : `사용자가 ${usd} USD 로 답했으나("${said}") OMC 에 걸지 못하고 한도 없이 진행함(${why})`;
}

/** The report's line on the limit of this session's run. `since` (ms): a run that goes on over sessions takes what was settled after it began. */
export function costLine(repo, env, since = Infinity) {
  const r = readJson(recordFile(repo)), mine = r?.session === env.CLAUDE_CODE_SESSION_ID || Date.parse(r?.at) >= since ? r : null;
  const why = {
    free: `사용자의 답("${mine?.said}")대로 한도 없이 진행함`, auto: "묻지 말라는 --auto 라 묻지 않고 한도 없이 진행함",
    nobody: "답할 사용자가 없는 실행이라 묻지 않고 한도 없이 진행함", absent: "이 OMC 에는 한도가 없어 묻지 않음",
    unsaid: `물었으나 답("${mine?.said}")에서 금액이나 한도가 없다는 말을 찾지 못해 한도 없이 진행함`, usd: mine && usdLine(mine),
  }[mine?.how];
  return `비용 한도: ${why || "사용자의 답 없이 한도 없이 진행함"}`;
}

const forRalph = (r, repo) => ({
  usd: `비용 한도: ${r.loose ? `이 실행의 한도는 ${r.usd} USD 로 정해져 있다` : `사용자가 이 실행에 ${r.usd} USD 로 이미 답했다`}. Run_Cost_Limit 의 물음을 다시 묻지 않는다. 상태 파일이 켜진 뒤 첫 작업 전에 \`node "${SELF}" set "${repo}"\` 를 돌린다. \`omc budget usd\` 를 직접 부르지 않는다(그 명령이 없는 판은 Claude 를 새로 띄운다). 한도에 닿아 도구가 막히면 새 작업을 하지 않고 \`/oh-my-claudecode:cancel\` 을 부른 뒤, 부른 스킬의 보고에 한도에 닿아 멈췄다고 적는다.`,
  free: "비용 한도: 사용자가 이 실행은 한도 없이 하라고 이미 답했다. Run_Cost_Limit 의 물음을 다시 묻지 않는다.",
  unsaid: "비용 한도: 이미 물었고, 사용자의 답에서 금액을 찾지 못해 이 실행은 한도 없이 진행한다. Run_Cost_Limit 의 물음을 다시 묻지 않는다.",
  auto: "비용 한도: 사용자가 묻지 말라고 한 실행이다(no user can answer). Run_Cost_Limit 의 물음을 건너뛰고 한도 없이 진행한다.",
  nobody: "비용 한도: 답할 사용자가 없는 실행이다(headless run, no user can answer). Run_Cost_Limit 의 물음을 건너뛰고 한도 없이 진행한다.",
  absent: "",
}[r.how]);

function settled(repo, env, found) {
  const record = { session: env.CLAUDE_CODE_SESSION_ID, ...found }, line = forRalph(record, repo);
  save(repo, record);
  return [[`정해짐: ${record.how === "usd" ? `${record.usd} USD("${record.said}")` : costLine(repo, env).replace(/^비용 한도: /, "")}`,
    ...(record.why ? [`지금 할 일: 진행 글로 사용자에게 바로 알리고 이어 감: ${record.why}. 정한 금액에서 저절로 멈추지 않음`] : []),
    line ? `ralph 의 인자 끝에 글자 그대로 붙일 줄:\n${line}` : "ralph 의 인자에 붙일 줄은 없음"].join("\n"), 0];
}

const NO_COMMAND = "깔린 `omc` 에 한도를 거는 명령(`omc budget usd`)이 없음";
function question(repo, env, o) {
  save(repo, { session: env.CLAUDE_CODE_SESSION_ID, how: "asked", ...(o.answer ? { usd: o.answer, said: o.said } : {}) });
  const can = canSet(repo, env);
  const text = o.answer
    ? `비용 한도로 ${o.answer} USD 를 말씀하셨지만("${o.said}"), 지금 깔린 \`omc\` 에는 한도를 거는 명령이 없어 그 금액에서 저절로 멈추지 않습니다. 저절로 멈추는 한도 없이 진행할까요, 여기서 멈출까요?`
    : `구현 단계(ralph)에 쓸 비용 한도를 USD 로 정해 주세요. 금액(예: 5)이나 "한도 없음" 으로 답하시면 됩니다. ${can ? "한도에 닿으면 새 작업을 멈춥니다. 계획과 QA 단계에는 걸리지 않습니다." : "다만 지금 깔린 `omc` 에는 한도를 거는 명령이 없어, 금액을 정해도 저절로 멈추지 않습니다."}`;
  return [`아직 정해지지 않음. 지금 사용자에게 한 번 묻고 답을 기다린다. 같은 때에 받을 다른 확인이 있으면 그 물음에 함께 넣는다. \`AskUserQuestion\` 이 없으면 글로 묻는다.
[물을 글]
${text}
[물을 글 끝]
${o.answer ? "진행하라는 답이면" : "답을 받으면"}: node "${SELF}" start "${repo}" --question-tool ${o["question-tool"]} --answer ${o.answer || "<금액|없음>"} --said '<답 원문>'`, 1];
}

function nobody(env, o) {
  const entry = env.CLAUDE_CODE_ENTRYPOINT || "";
  return entry === "sdk-cli" || (o["question-tool"] === "no" && entry.startsWith("sdk-"));
}

const lastOf = (repo, env) => { const r = readJson(recordFile(repo)); return r?.session === env.CLAUDE_CODE_SESSION_ID ? r : null; };

// An amount this `omc` cannot hold, given before any question, is asked about once: the user has not been told.
function amount(repo, env, o) {
  const usd = Number(USD.exec(o.answer)[1]), last = lastOf(repo, env), before = last?.usd === usd && !last.loose; // the user named it, then was asked again
  const found = { how: "usd", usd, said: o.said, ...(before || hasNumber(o.said, usd) ? {} : { loose: true }) };
  if (canSet(repo, env)) return settled(repo, env, found);
  const told = ["asked", "usd"].includes(last?.how);
  return told || o.auto || nobody(env, o) ? settled(repo, env, { ...found, why: NO_COMMAND }) : question(repo, env, { ...o, answer: found.loose ? undefined : usd });
}

// 없음 is the user's answer only when their words say it. An amount in the words, or one they were just told cannot be held,
// is not dropped. Words with neither: a user who was asked is not asked again, any other call goes on as one without --answer.
function unlimited(repo, env, o) {
  if (saysNone(o.said)) return settled(repo, env, { how: "free", said: o.said });
  const last = lastOf(repo, env), asked = ["asked", "unsaid"].includes(last?.how), usd = amountsIn(o.said)[0] ?? (asked ? last.usd : undefined);
  if (usd) return amount(repo, env, { ...o, answer: String(usd) });
  return asked ? settled(repo, env, { how: "unsaid", said: o.said }) : start(repo, env, { ...o, answer: undefined, said: undefined });
}

function start(repo, env, o) {
  if (o.answer) return FREE.test(o.answer) ? unlimited(repo, env, o) : amount(repo, env, o);
  if (o.auto) return settled(repo, env, { how: "auto" });
  if (!ralphAsks(env) && !canSet(repo, env)) return settled(repo, env, { how: "absent" });
  return nobody(env, o) ? settled(repo, env, { how: "nobody" }) : question(repo, env, o);
}

function set(repo, env) {
  const r = readJson(recordFile(repo));
  if (r?.session !== env.CLAUDE_CODE_SESSION_ID || r.how !== "usd") return ["걸 금액이 없음. 이어 감", 0];
  const told = canSet(repo, env) ? omc(repo, env, "budget", "usd", String(r.usd)) : null, ok = told?.status === 0 && /"ok": *true/.test(told.stdout);
  const why = ok ? undefined : told ? `${told.stderr || told.stdout || told.error || "출력 없음"}`.trim().split("\n")[0].slice(0, 200) : NO_COMMAND;
  save(repo, { ...r, set: ok, why });
  if (ok) return [`한도를 걺: ${r.usd} USD\n${told.stdout.trim()}`, 0];
  if (!told) return [`걸지 못함: ${why}. 진행 글로 알리고 이어 감`, 0];
  return [`걸지 못함: ${why}\n다음 할 일: ralph 의 상태 파일이 켜진 뒤 같은 명령을 다시 돌린다. 그래도 걸리지 않으면 이 줄을 사용자에게 알리고, 답할 사용자가 있으면 그대로 갈지 묻는다.`, 1];
}

function options(rest) {
  const o = {};
  for (let i = 0; i < rest.length; i++) {
    const k = rest[i].replace(/^--/, "");
    if (k === "auto") o.auto = true;
    else if (["question-tool", "answer", "said"].includes(k) && rest[i + 1] !== undefined) o[k] = rest[++i].trim();
    else return null;
  }
  const answered = o.answer === undefined ? o.said === undefined : Boolean(o.said) && (FREE.test(o.answer) || USD.test(o.answer));
  return answered && (o.auto || /^(?:yes|no)$/.test(o["question-tool"] || "")) ? o : null;
}

export function main([command, at, ...rest], env) {
  const repo = at && !at.startsWith("--") && existsSync(at) ? resolve(at) : "", o = command === "start" ? options(rest) : rest.length ? null : {};
  if (!repo || !o || !env.CLAUDE_CODE_SESSION_ID || !["start", "set", "line"].includes(command)) return [USAGE, 2];
  return command === "start" ? start(repo, env, o) : command === "set" ? set(repo, env) : [costLine(repo, env), 0];
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(SELF)) {
  const [out, status] = main(process.argv.slice(2), process.env);
  console.log(out);
  process.exitCode = status;
}
