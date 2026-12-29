// Tests for seat-cited.mjs: the lines a seat named, copied out of the repo. Run: node --test skills/ralph-qa/references/seat-cited.test.mjs
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { after, test } from "node:test";
import { citedLines } from "./seat-cited.mjs";

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "seat cited 시험-"))), top = join(root, "repo");
after(() => rmSync(root, { recursive: true, force: true }));
for (const d of ["src", ".omc/plans", ".git"]) mkdirSync(join(top, d), { recursive: true });
const put = (name, text) => writeFileSync(join(top, name), text);
put("src/a.mjs", Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join("\n"));
const relOf = (from, full) => { const rel = relative(from, full).split(sep).join("/"); return rel.startsWith("..") ? null : rel; };
const cited = (answer) => citedLines(answer, top, relOf);
const numbers = (answer) => [...(cited(answer) ?? "").matchAll(/^(\d+): /gm)].map((m) => Number(m[1]));

test("a line, a range, a line and column, a bare line after its file, an absolute path; each line once, in order", () => {
  assert.equal(cited("**src/a.mjs:3**"), "=== src/a.mjs\n3: line 3");
  assert.deepEqual(numbers("위치: `src/a.mjs:23-25`, 단언은 `:24` 와 :9. (src/a.mjs:40:7)"), [9, 23, 24, 25, 40]);
  assert.deepEqual(numbers(`${join(top, "src", "a.mjs")}:5 이다`), [5]);
  assert.deepEqual(numbers("src/a.mjs:0-2, src/a.mjs:99-140, src/a.mjs:500"), [1, 2, 99, 100]);
  for (const none of ["", "10:30 에 봄 :3", "http://localhost:80", "src/none.mjs:3 과 :4", "src:1"]) assert.equal(cited(none), null, none);
});

test("a citation costs no more than its share: 20 lines each, 60 in all, 400 letters a line", () => {
  assert.equal(numbers("src/a.mjs:1-90").length, 20);
  assert.equal(numbers("src/a.mjs:1-20 src/a.mjs:21-40 src/a.mjs:41-60 src/a.mjs:61-80").length, 60);
  put("long.txt", "x".repeat(5000));
  assert.equal(cited("long.txt:1").length, "=== long.txt\n1: ".length + 400);
  const at = Date.now();
  cited("a".repeat(300000));
  assert.ok(Date.now() - at < 5000);
});

test("nothing from outside the repo, a tool's folder, a file with a secret, or one that is no UTF-8 text", (t) => {
  writeFileSync(join(root, "out.txt"), "outside\n");
  put(".omc/plans/p.md", "the author's plan\n");
  put(".git/config", "x\n");
  put("key.txt", ("a\n-----BEGIN RSA " + "PRIVATE KEY-----\nabc\n"));
  put("cp949.txt", Buffer.from([0xb0, 0xa1, 0x0a]));
  put("nul.bin", "a\0b\n");
  for (const path of ["../out.txt", join(root, "out.txt"), ".omc/plans/p.md", ".git/config", "key.txt", "cp949.txt", "nul.bin"]) assert.equal(cited(`${path}:1`), null, path);
  try { symlinkSync(join(root, "out.txt"), join(top, "link.txt")); } catch { return t.diagnostic("링크를 만들 수 없음"); }
  assert.equal(cited("link.txt:1"), null);
});
