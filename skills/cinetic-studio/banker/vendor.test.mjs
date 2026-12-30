// 원본에서 온 파일이 적어 둔 sha256 그대로인지, 글의 링크가 살아 있는지 본다.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SKILL = join(dirname(fileURLToPath(import.meta.url)), "..");
const LIST = JSON.parse(readFileSync(join(SKILL, "banker", "vendor-sha256.json"), "utf8"));
const NOTICE = readFileSync(join(SKILL, "NOTICE.md"), "utf8");
const OURS = /^(SKILL\.md|NOTICE\.md|banker\/)/;

test("원본에서 온 파일은 목록과 같고, 목록에 없는 파일이 없다", () => {
  const files = readdirSync(SKILL, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => relative(SKILL, join(e.parentPath ?? e.path, e.name)).replaceAll("\\", "/")).filter((f) => !OURS.test(f)).sort();
  assert.deepEqual(files, Object.keys(LIST.files).sort());
  const sha = (f) => createHash("sha256").update(Buffer.from(readFileSync(join(SKILL, f), "latin1").replaceAll("\r\n", "\n"), "latin1")).digest("hex");
  assert.deepEqual(files.filter((f) => sha(f) !== LIST.files[f].sha256), []);
});

test("고친 원본 파일은 셋이고 NOTICE 에 까닭이 있다", () => {
  const changed = Object.keys(LIST.files).filter((f) => LIST.files[f].original);
  assert.deepEqual(changed, ["scripts/canvas_movie.py", "scripts/lettering.py", "studio-guide.md"]);
  for (const f of changed) assert.ok(new RegExp(`^\\| \`${f.replaceAll(".", "\\.")}\`[^|]*\\| [^|]+ \\| [^|]+ \\|$`, "m").test(NOTICE), f);
  assert.ok(NOTICE.includes(LIST.commit) && NOTICE.includes(LIST.repository));
});

test("SKILL.md, NOTICE.md, studio-guide.md 의 링크가 살아 있다", () => {
  for (const f of ["SKILL.md", "NOTICE.md", "studio-guide.md"]) {
    const links = [...readFileSync(join(SKILL, f), "utf8").matchAll(/\]\((?!https?:)([^)#]+)(?:#[^)]*)?\)/g)].map((m) => m[1]);
    assert.ok(links.length > 0, f);
    assert.deepEqual(links.filter((l) => !existsSync(join(SKILL, l))), [], f);
  }
});
