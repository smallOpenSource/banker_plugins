// The banker ralph (Codex) that this session has open in the chain's repository. One run opened it again to put right
// what the critics found, never closed it, and had its build taken as done; after the finished report the ralph's Stop
// hook went on with the turn, and the words about that ralph stood as the last answer. The question is the one that hook
// asks (activeRun of ralph-state.mjs), without its count of the stops. No file, or one that does not answer: nothing is held.
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { slashed } from "./chain-build.mjs";

// Beside this skill as npm puts it there (banker-ralph beside banker-ultra-chain), or the plugin's own folder for Codex.
const SKILL = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRIPT = [join(dirname(SKILL), basename(SKILL).replace(/ultra-chain$/, "ralph")), join(SKILL, "..", "..", "codex", "skills", "ralph")]
  .map((skill) => join(skill, "scripts", "ralph-state.mjs")).find((file) => existsSync(file));
const ralphState = SCRIPT ? await import(pathToFileURL(SCRIPT).href).catch(() => null) : null;

/** The open run: { dir, root, state }, or null. A run that was stopped or completed is not open. */
export const openRalph = (meta, env = process.env) => askState("activeRun", meta, env);
function askState(name, meta, env) {
  if (meta?.runtime !== "codex" || !meta.repo || !ralphState?.[name]) return null;
  try {
    return ralphState[name]({ cwd: meta.repo, sessionId: env.CODEX_THREAD_ID }, { env, platform: process.platform });
  } catch {
    return null;
  }
}

/**
 * The ralph of this session that ended with its own `done` since `since` (ms), or null: { at, fingerprint, note, where }. One run was
 * told right after that `done` that no ralph had been started, and did all of it once more on the same tree. The run's own record
 * says it; with its folder removed the session's does (`told`: ralphEnd of readHand), and `sure` is false when that shows a `done` and not what came of it.
 */
export function endedRalph(meta, since, told, env = process.env) {
  const run = askState("lastRun", meta, env), { status, startedAt, ended, verdicts = [], iter } = run?.state ?? {};
  if (status === "complete" && Date.parse(startedAt) >= since) {
    const last = verdicts.filter((v) => v.verdict === "APPROVE" && v.fingerprint === ended.fingerprint).at(-1);
    return { sure: true, at: Date.parse(ended.at), fingerprint: ended.fingerprint, note: last && `${last.by}(반복 ${last.iter}): ${last.note}`, where: `(게이트 폴더 ${slashed(run.dir)}, 반복 ${iter})` };
  }
  return told && !(Date.parse(startedAt) > told.at) ? { sure: told.ok, at: told.at, where: "" } : null;
}

/** What to do after it: its reviewer's approval into the ledger. `texts`: { file, note } as the ledger writes them, `begin`: beginRalph. */
export function recordRalph({ sure, fingerprint, note, where }, { file, note: command, now, begin }) {
  const event = { verdict: { by: "ralph-reviewer", result: "APPROVE", note: (note ?? "<ralph 검토자의 판정 한 줄>").replace(/[\r\n]+/g, " ").slice(0, 300) } };
  const record = `그 검토자의 승인을 기록함: 파일 도구로 \`${file}\` 에 ${JSON.stringify(event)} 를 쓴 뒤 ${command} --file "${file}"\` 를 돌림`;
  if (!sure) return `done 을 부른 기록은 있으나 그 결과를 확인하지 못함. done 이 RALPH COMPLETE 를 냈으면 새로 시작하지 않고 ${record}. 내지 않았으면 ${begin}`;
  const ended = `이 세션의 ralph 는 done 으로 끝났음${where}`;
  if (fingerprint && now && now !== fingerprint) return `${ended}. 그 뒤 작업 트리가 바뀜. 커밋이나 git add 만 했으면 새로 시작하지 않고 ${record}. 파일의 내용을 고쳤으면 ${begin}`;
  return `${ended}. 새로 시작하지 않고 ${record}`;
}

const command = (open, name, rest = "") => `\`node "${slashed(SCRIPT)}" ${name} --dir "${slashed(open.dir)}"${rest}\``;
const said = ({ dir, state }) => `이 세션이 시작한 banker ralph 가 아직 active 임(게이트 폴더 ${slashed(dir)}, 반복 ${state.iter}/${state.max})`;

/** The first commands of a ralph that was called and has no open run. Its gate folder is its own: ralph removes it when it ends. */
export const beginRalph = ({ repo }, plan) => (SCRIPT ? `이 세션이 시작해 열어 둔 실행이 없음. 지금 \`node "${slashed(join(dirname(SCRIPT), "gate-evidence.mjs"))}" init --cwd "${slashed(repo ?? ".")}"\` 를 돌리고, 출력의 dir 을 <g> 로 하여 `
  + `\`node "${slashed(SCRIPT)}" start --dir "<g>" --cwd "${slashed(repo ?? ".")}" --task "<한 줄 요약>" --gates <게이트 id 를 쉼표로> --plan "${plan}"\` 을 돌림. 그 출력의 baseline 을 따름` : "그 절차의 1절(시작)을 지금 함");

/** What is left of it, with the commands. */
export function finishRalph(open) {
  const cwd = ` --cwd "${slashed(open.root)}"`;
  return `${said(open)}. ${command(open, "check", cwd)} 를 돌려 출력의 todo 를 차례로 함. 지금 코드를 새 검토자에게 보이고 그 판정을 `
    + `${command(open, "verdict", `${cwd} --by reviewer-<번호> --verdict <APPROVE 나 REJECT> --fingerprint <check 의 fingerprint> --note "<요약>"`)} 로 적음. `
    + `check 가 ok 면 ${command(open, "done", cwd)} 로 끝냄. 끝낼 수 없는 까닭이 있을 때만 ${command(open, "stop", ' --reason "<까닭>"')}`;
}

/** The end of it in a chain that has stopped: no file changes any more. */
export const stopRalph = (open) => `${said(open)}. 연쇄가 멈췄으니 ralph 도 멈춤: ${command(open, "stop", ' --reason "<연쇄가 멈춘 까닭>"')}`;
