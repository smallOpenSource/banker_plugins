// The bash a test runs a skill's shell command with. Windows: Git for Windows' own, which Claude Code uses there. It is
// found from where git is, for its installer puts git on PATH and not bash, and a bare `bash` may be the WSL launcher.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

const execPath = () => spawnSync("git", ["--exec-path"], { encoding: "utf8", windowsHide: true }).stdout?.trim() ?? "";

/** "bash", or on Windows the full path of Git Bash; null when there is none. `at`: git's exec path, `<Git>/mingw64/libexec/git-core`. */
export function gitBash({ win = process.platform === "win32", env = process.env, at = win ? execPath() : "" } = {}) {
  if (!win) return "bash";
  const roots = [env.ProgramFiles, env["ProgramFiles(x86)"]].filter(Boolean).map((d) => join(d, "Git"));
  if (at) roots.unshift(dirname(dirname(dirname(at))), dirname(dirname(at)));
  return roots.map((d) => join(d, "bin", "bash.exe")).find((f) => existsSync(f)) ?? null;
}
export const NO_GIT_BASH = "Git Bash 가 없음(git 의 자리와 Program Files 에서 찾지 못함)";
