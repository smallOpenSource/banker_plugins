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
export function openRalph(meta, env = process.env) {
  if (meta?.runtime !== "codex" || !meta.repo || !ralphState?.activeRun) return null;
  try {
    return ralphState.activeRun({ cwd: meta.repo, sessionId: env.CODEX_THREAD_ID }, { env, platform: process.platform });
  } catch {
    return null;
  }
}

const command = (open, name, rest = "") => `\`node "${slashed(SCRIPT)}" ${name} --dir "${slashed(open.dir)}"${rest}\``;
const said = ({ dir, state }) => `이 세션이 시작한 banker ralph 가 아직 active 임(게이트 폴더 ${slashed(dir)}, 반복 ${state.iter}/${state.max})`;

/** The first commands of a ralph that was called and has no open run. Its gate folder is its own: ralph removes it when it ends. */
export const beginRalph = ({ repo }, plan) => (SCRIPT ? `이 세션이 시작한 실행이 없음. 지금 \`node "${slashed(join(dirname(SCRIPT), "gate-evidence.mjs"))}" init --cwd "${slashed(repo ?? ".")}"\` 를 돌리고, 출력의 dir 을 <g> 로 하여 `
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
