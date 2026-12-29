// The Node floor check itself: it finds a newer API anywhere shipped, and a row of its table does not outlive its gate.
import { strict as assert } from "node:assert";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { removeTree } from "../bin/lib/remove-tree.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { ALLOWED, newer, problems } = createRequire(import.meta.url)("./node-floor.js");
const dirs = [];
after(() => dirs.forEach((d) => removeTree(d)));

const FOLDERS = ["bin", "hooks", "commands", "skills", "codex"];
/** A small shipped tree with the given files. */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), "node-floor-"));
  dirs.push(root);
  for (const d of FOLDERS) mkdirSync(join(root, d));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  return root;
}

test("what is shipped now holds", () => assert.deepEqual(problems(ROOT), []));

test("a newer name is found in every shipped folder, with its file and line", () => {
  const files = Object.fromEntries(FOLDERS.map((d) => [`${d}/a/b.mjs`, "\nObject.hasOwn(a, b);\n"]));
  assert.deepEqual(problems(tree({ ...files, "skills/a/b.test.mjs": "structuredClone(1);", "skills/a/SKILL.md": "structuredClone(1)" }), []), FOLDERS.map((d) => `${d}/a/b.mjs:2: Object.hasOwn`));
});

test("each of the newer calls and forms is seen", () => {
  for (const line of ["structuredClone(a)", "a.findLast(f)", "a.findLastIndex(f)", "a.toSorted()", "a.with(0, 1)", "Object.groupBy(a, f)", "Array.fromAsync(a)", "s.toWellFormed()",
    "AbortSignal.timeout(5)", "AbortSignal.any([a])", "Promise.withResolvers()", "await fetch(url)", "globalThis.fetch", "new FormData()", "new WebSocket(url)", "import.meta.dirname",
    "URL.canParse(a)", "readdirSync(d, { recursive: true })", "fs.statfsSync(d)", "os.availableParallelism()", "server.closeAllConnections()", "m.values().filter(f)", "s.matchAll(re).map(f)",
    "new Error('a', { cause: e })", "import { parseArgs } from 'node:util';", "import {\n  a,\n  styleText,\n} from \"node:util\";", "import rl from 'node:readline/promises';", "class A {\n  static {\n  }\n}",
    "import a from './a.json' with { type: 'json' };", "/a/v.test(b)"]) assert.equal(newer(line).length, 1, line);
});

test("what Node 16.7 has, what is asked for first and what is only said are left alone", () => {
  for (const line of ["a.at(-1)", "Object.values(a).map(f)", "Object.entries(a).filter(f)", "[...m.values()].map(f)", "s.toWellFormed?.() ?? s", "os.availableParallelism?.()", "server.closeAllConnections?.()",
    "// Object.hasOwn(a, b)", " * structuredClone(a)", "typeof fetch !== 'function'", "page.fetch(a)", "import { parseArgs } from './args.mjs';", "mkdirSync(d, { recursive: true })"]) assert.deepEqual(newer(line), [], line);
});

test("a row lets its own files through, one name when it names one, and a file that cannot load only when it is read late", () => {
  const root = tree({ "skills/a/x.mjs": "structuredClone(a);\nObject.hasOwn(a, b);\nimport { parseArgs } from 'node:util';\n" });
  assert.equal(problems(root, [["skills/a/", "why", { late: true }]]).length, 0);
  assert.deepEqual(problems(root, [["skills/a/", "why"]]), ["skills/a/x.mjs:3: a static import of a new name"]);
  assert.deepEqual(problems(root, [["skills/a/x.mjs", "why", { only: "structuredClone", late: true }]]), ["skills/a/x.mjs:2: Object.hasOwn", "skills/a/x.mjs:3: a static import of a new name"]);
  assert.deepEqual(problems(tree({}), [["skills/a/", "why"]]), ["skills/a/: nothing here needs a row any more"]);
});

test("a row whose Node check is gone is a finding: every file the table names as a gate, emptied in a copy", () => {
  const root = tree({});
  for (const d of FOLDERS) cpSync(join(ROOT, d), join(root, d), { recursive: true });
  const gates = [...new Set(ALLOWED.flatMap(([, , o]) => (o?.gates ?? []).map(([f]) => f)))];
  for (const f of gates) writeFileSync(join(root, f), "");
  const found = problems(root);
  assert.ok(gates.length > 20, `${gates.length} files`);
  assert.deepEqual(gates.filter((f) => !found.some((p) => p.endsWith(`its Node check is gone from ${f}`))), []);
});
