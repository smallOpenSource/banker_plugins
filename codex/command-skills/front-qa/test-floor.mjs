#!/usr/bin/env node
/**
 * test-floor: whether TEST_FLOOR in scripts/parity-gate.sh was raised to what the gate counts now.
 *
 *   node test-floor.mjs <repo>/.omc/plans                              (Codex: <repo>/.omx/plans)
 *   node test-floor.mjs <repo>/.omc/plans --before '<test command>'    counts the tests before the code is changed (test-counts.mjs)
 *
 * A run went from 2 tests to 5, left TEST_FLOOR=2 and reported itself done. Gates count in their own ways, so the number
 * the model gives for the tests is not compared: the gate runs once with the floor one higher, and a floor that is right
 * fails there. One that passes runs again with a floor nothing reaches: if it passes that too, it does not hold its count
 * against TEST_FLOOR and there is nothing to say. The file is not touched: BASH_ENV sets a trap that gives the variable
 * its other value before each command. The answer is kept in <plans>/test-floor for front-qa-report.mjs. A call that does
 * not find the floor too low counts the tests again, by the command --before was given.
 * A run that is still on the branch the user works from is sent back before the gate is run (run-branch.mjs).
 * In the Codex Linux sandbox `node --test` counts files, not tests: a gate that starts it there is not judged.
 * Exit: 0 right, or nothing to check, 1 too low, or no branch of its own yet, 2 a wrong call.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RULES } from "./ralph-signoff.mjs";
import { branchProblem, sendBack } from "./run-branch.mjs";
import { countBefore, countNow, ownFolder } from "./test-counts.mjs";
import { FILES_ONLY, pipesLose } from "./test-summary.mjs";

const GATE = "scripts/parity-gate.sh", NEVER = 999999999, LIMIT = 30 * 60 * 1000;
const LINE = /^[ \t]*(?:export[ \t]+)?TEST_FLOOR=(["']?)(?:\$\{TEST_FLOOR:-)?(\d+)\}?\1[ \t]*(?:[;#].*)?\r?$/m;
const recordOf = (plans) => join(plans, "test-floor", "result.json");
const commandOf = (plans) => `node "${fileURLToPath(import.meta.url)}" "${plans}"`;

/** The value in the repo's gate, or null when there is no such gate or line. */
export function floorOf(repo) {
  try { return Number(LINE.exec(readFileSync(join(repo, GATE), "utf8"))[2]); } catch { return null; }
}

function kept(plans) {
  try { return JSON.parse(readFileSync(recordOf(plans), "utf8")); } catch { return null; }
}

/** What a report has to be sent back for, or "". `change`: the newest change to a file of the run, { file, at (ms) }. */
export function floorProblem(repo, plans, change) {
  const floor = floorOf(repo), r = kept(plans);
  if (floor === null) return "";
  if (r?.floor !== floor || change?.at > r.at) return `TEST_FLOOR=${floor} 이 지금 시험 수에 맞는지 확인하지 않음${r ? "(확인한 뒤에 코드나 값이 바뀜)" : ""}. ${commandOf(plans)} 를 실행함`;
  return r.how === "low" ? `TEST_FLOOR=${floor} 이 게이트가 세는 시험 수보다 낮음. 올리고 ${commandOf(plans)} 를 다시 실행한 뒤 검토자에게 지금 코드를 다시 보임` : "";
}

/** Why the value could not be checked, for the report, or "". */
export const floorNote = (repo, plans) => { const r = kept(plans); return r && r.floor === floorOf(repo) ? r.why || "" : ""; };

function bash(repo, env, ...args) {
  return spawnSync("bash", args, { cwd: repo, env, encoding: "utf8", windowsHide: true, timeout: LIMIT, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
}

// The gate with another floor. The trap's file is named from the repo, so that every bash (Windows has several) finds it.
function passes(repo, plans, env, floor) {
  writeFileSync(join(plans, "test-floor", "env.sh"), `set -T\ntrap 'TEST_FLOOR=${floor}' DEBUG\n`);
  const r = bash(repo, { ...env, BASH_ENV: `${basename(dirname(plans))}/plans/test-floor/env.sh` }, GATE);
  return { ok: r.status === 0, error: r.error?.message || "", tail: `${r.stdout}${r.stderr}`.trim().split(/\r?\n/).slice(-5) };
}

// Whether the gate starts `node --test`, by itself or through npm or make: every node program loads a file first that notes it.
function watchNode(plans, env) {
  const [note, hook] = ["node-test", "node-test.cjs"].map((f) => join(plans, "test-floor", f));
  writeFileSync(note, "");
  writeFileSync(hook, `if (process.execArgv.includes("--test")) require("fs").writeFileSync(${JSON.stringify(note)}, "1");\n`);
  return { env: { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS || ""} --require ${JSON.stringify(hook)}`.trim() }, started: () => readFileSync(note, "utf8") === "1" };
}

function check(repo, plans, env, floor, lose) {
  if (bash(repo, env, "-n", GATE).status !== 0) return { how: "unknown", why: `bash 로 ${GATE} 를 읽지 못함` };
  const node = lose() ? watchNode(plans, env) : null, higher = passes(repo, plans, node ? node.env : env, floor + 1);
  if (higher.error) return { how: "unknown", why: `게이트를 끝까지 돌리지 못함(${higher.error})` };
  if (node?.started()) return { how: "unknown", why: FILES_ONLY, next: `명령: ${commandOf(plans)}. TEST_FLOOR 를 이 샌드박스에서 나온 수로 바꾸지 않음` };
  if (!higher.ok) return { how: "right" };
  return passes(repo, plans, env, NEVER).ok ? { how: "unknown", why: "이 게이트는 센 수를 TEST_FLOOR 와 견주지 않음" } : { how: "low", tail: higher.tail };
}

const SAID = {
  right: (floor) => `TEST_FLOOR=${floor} 확인함: ${floor + 1} 로 높이면 게이트가 통과하지 않음. 게이트가 지금 값으로 통과하는지는 따로 돌려 봄`,
  unknown: (floor, { why, next = "게이트의 출력에 시험 수가 있으면 그것과 견줌" }) => `TEST_FLOOR=${floor} 이 맞는지 확인하지 못함: ${why}. 막지 않음. ${next}`,
  low: (floor, { tail }, plans) => `TEST_FLOOR=${floor} 이 낮음: ${floor + 1} 로 높여도 게이트가 통과함. 그때 출력의 끝(견준 값은 ${floor + 1} 로 바꿔 돌린 것)\n${tail.map((l) => `| ${l}`).join("\n")}
다음 할 일: 검토자를 부르기 전에 ${GATE} 의 TEST_FLOOR 를 게이트가 센 수로 올리고 같은 명령을 다시 실행한다: ${commandOf(plans)}
검토자가 계획에 없는 변경이라며 막아도 되돌리지 않는다. front-qa 가 정한 변경이라 되돌리면 완료 보고가 나오지 않는다. 그 검토자에게 ${join(plans, RULES)} 의 "TEST_FLOOR 상향" 절을 읽고 지금 코드를 다시 판정하게 한다`,
};

function checkFloor(repo, plans, env, lose) {
  const floor = floorOf(repo);
  if (floor === null) return [`${GATE} 에 TEST_FLOOR=<수> 줄이 없음. 확인할 것이 없음`, 0];
  ownFolder(plans);
  const found = check(repo, plans, env, floor, lose);
  writeFileSync(recordOf(plans), `${JSON.stringify({ floor, how: found.how, why: found.why, at: Date.now() }, null, 2)}\n`);
  return [SAID[found.how](floor, found, plans), found.how === "low" ? 1 : 0];
}

export function main(argv, env, lose = pipesLose) {
  const plans = argv[0] && resolve(argv[0]), [, flag, command] = argv, before = argv.length === 3 && flag === "--before" && command.trim();
  if ((argv.length !== 1 && !before) || basename(plans) !== "plans" || !existsSync(plans)) return ["사용법: node test-floor.mjs <저장소>/.omc/plans [--before '<시험 명령>'] (Codex 는 .omx/plans). 계획 폴더가 있어야 함", 2];
  const repo = dirname(dirname(plans));
  if (before) {
    const [said, code] = countBefore(repo, plans, before), problem = code ? "" : branchProblem(plans);
    return problem ? [`${said}\n${problem}`, 1] : [said, code];
  }
  const back = sendBack(plans);
  if (back) return [`${back}\n그다음 이것을 다시 실행한다: ${commandOf(plans)}`, 1];
  const [text, status] = checkFloor(repo, plans, env, lose), counted = status ? "" : countNow(repo, plans);
  return [counted ? `${text}\n${counted}` : text, status];
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  const [out, status] = main(process.argv.slice(2), process.env);
  console.log(out);
  process.exitCode = status;
}
