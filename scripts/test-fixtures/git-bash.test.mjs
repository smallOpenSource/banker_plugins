// Run: node --test scripts/test-fixtures/git-bash.test.mjs
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { gitBash } from "./git-bash.mjs";

test("Git Bash is found from git's own place, then in Program Files, and is null when neither has it", (t) => {
  const root = mkdtempSync(join(tmpdir(), "git-bash-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bash = (...parts) => { const f = join(root, ...parts, "bin", "bash.exe"); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, ""); return f; };
  const own = bash("portable git"), shared = bash("Program Files", "Git"), env = { ProgramFiles: join(root, "Program Files") };
  const at = (name) => join(root, name, "mingw64", "libexec", "git-core");
  assert.equal(gitBash({ win: true, env, at: at("portable git") }), own);
  for (const none of ["", at("MinGit")]) assert.equal(gitBash({ win: true, env, at: none }), shared);
  assert.equal(gitBash({ win: true, env: {}, at: at("MinGit") }), null);
  assert.equal(gitBash({ win: false }), "bash");
});
