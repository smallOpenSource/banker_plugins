// A home, a base folder and a git repo for the tests that drive ralph-qa's seat-run.mjs, with the records Claude Code
// and Codex keep of a sub-agent. Nothing here starts a model.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RUNNER = fileURLToPath(new URL("../../skills/ralph-qa/references/seat-run.mjs", import.meta.url));
const WIN = process.platform === "win32";
const GIT = spawnSync(WIN ? "where" : "sh", WIN ? ["git"] : ["-c", "command -v git"], { encoding: "utf8" }).stdout.split(/\r?\n/)[0].trim();
const line = (o) => `${JSON.stringify(o)}\n`;

export function world(t, name = "rq 좌석-") {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), name)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, "home");
  const base = WIN ? join(home, "Temp") : join(dir, "run");
  const repo = join(dir, "repo");
  mkdirSync(base, { recursive: true, mode: 0o700 });
  mkdirSync(repo);
  const env = { PATH: GIT ? dirname(GIT) : "", HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot || "", TEMP: base, TMP: base, TMPDIR: base, XDG_RUNTIME_DIR: base, GIT_CONFIG_NOSYSTEM: "1" };
  // Every git on the repo goes through this: with the PC's own settings (core.autocrlf on Windows) a copy of it has other bytes.
  const git = (...args) => spawnSync(GIT, ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, env, encoding: "utf8" });
  git("init", "-q");
  writeFileSync(join(repo, "a.txt"), "one\n");
  writeFileSync(join(repo, "README.md"), "rules\n");
  git("add", ".");
  git("commit", "-qm", "base");
  writeFileSync(join(repo, "a.txt"), "two\n");
  const run = (args, extra = {}, cwd = undefined) => {
    const r = spawnSync(process.execPath, [RUNNER, ...args], { encoding: "utf8", env: { ...env, ...extra }, cwd, timeout: 60000 });
    return { code: r.status, stderr: r.stderr, json: r.stdout ? JSON.parse(r.stdout) : null };
  };
  // init, short.md with the request and the criteria alone, spec.md, prepare
  const prepare = (extra = [], { id = "a1b2c3d4", spec = "", short = "사용자 요청: 할 일을 고쳐 줘.\n수용 기준:\n1. AUTHOR-CRITERION\n", env: extraEnv = {} } = {}) => {
    const d = run(["init"], extraEnv).json.dir;
    writeFileSync(join(d, "short.md"), short);
    writeFileSync(join(d, "spec.md"), spec);
    return { d, ...run(["prepare", "--dir", d, "--repo", repo, "--base", "HEAD", "--id", id, ...extra], extraEnv) };
  };
  // What Claude Code writes for a sub-agent: each block of a message on a line of its own. `asks[i]`: what the author
  // told it before its text i. `began`: the time of its first row (ISO); `description`: what the author called it.
  const claude = (id, prompt, texts, { type = "Plan", model = "claude-haiku-5-5", working = false, named = false, asks = [], began, description } = {}) => {
    const folder = join(home, ".claude", "projects", "-p", "s1", "subagents");
    mkdirSync(folder, { recursive: true });
    const said = (n, content) => line({ type: "assistant", effort: "low", message: { id: `${id}-m${n}`, model, role: "assistant", content: [content] } });
    const rows = [line({ type: "user", timestamp: began, message: { role: "user", content: prompt } }), said(0, { type: "text", text: "먼저 파일을 읽는다" }), said(0, { type: "tool_use", name: "Read" }),
      ...texts.flatMap((x, i) => [...(asks[i] ? [line({ type: "user", message: { role: "user", content: asks[i] } })] : []), said(i + 1, { type: "thinking", thinking: "t" }), said(i + 1, { type: "text", text: x })]), ...(working ? [said(99, { type: "tool_use", name: "Read" })] : [])];
    writeFileSync(join(folder, `agent-${id}.jsonl`), rows.join(""));
    writeFileSync(join(folder, `agent-${id}.meta.json`), JSON.stringify({ agentType: type, description, modelNotNamed: !named }));
    return id;
  };
  // What Codex writes for a spawned agent: one rollout, a task_complete for each task it was given. `opened[i]`: the
  // command of its tool call in task i.
  const codex = (thread, parent, path, texts, { model = "gpt-6.1-sol", working = false, opened = [] } = {}) => {
    const folder = join(home, ".codex", "sessions", "2026", "12", "27");
    mkdirSync(folder, { recursive: true });
    const event = (type, rest) => line({ type: "event_msg", payload: { type, ...rest } });
    const rows = [line({ type: "session_meta", payload: { id: thread, parent_thread_id: parent, agent_path: path, agent_role: null } }), line({ type: "turn_context", payload: { model, effort: "low" } }),
      ...texts.flatMap((x, i) => [event("task_started"), ...(opened[i] ? [line({ type: "response_item", payload: { type: "custom_tool_call", name: "exec", input: opened[i] } })] : []), event("task_complete", { turn_id: `${thread}-${i}`, last_agent_message: x })]), ...(working ? [event("task_started")] : [])];
    writeFileSync(join(folder, `rollout-2026-12-27T21-22-22-${thread}.jsonl`), rows.join(""));
  };
  // The session's own record: the model its last answer came from, and the time it `began` (ISO). Claude Code's opens
  // with rows of other models and ends with a made-up one, as an API error leaves it.
  const session = (model, began) => {
    const row = (m, more = {}) => line({ type: "assistant", timestamp: began, message: { id: "m", model: m, role: "assistant", content: [] }, ...more });
    mkdirSync(join(home, ".claude", "projects", "-p"), { recursive: true });
    writeFileSync(join(home, ".claude", "projects", "-p", "s1.jsonl"), row("claude-old") + row(model) + row("claude-side", { isSidechain: true }) + row("<synthetic>"));
  };
  return { dir, home, base, repo, git, run, prepare, claude, codex, session };
}
