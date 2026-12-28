// Tests for ctx-guard.mjs. Run from the repo root: node --test skills/omc-patch/scripts/ctx-guard.test.mjs
// No real home: every run gets a fake HOME (and USERPROFILE) in a temp dir.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { SPEC } from "./ctx-guard.mjs";
import { SPEC as HUD_SPEC } from "./hud-payload.mjs";

const TOOL = fileURLToPath(new URL("./ctx-guard.mjs", import.meta.url));
const base = mkdtempSync(join(tmpdir(), "ctx-guard-test-"));
after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;

// The three hooks cut down to the lines the patch reads, in the shape of OMC 5.8.9. Each exports a function that
// returns what the hook would tell the session at 80% context, so a test can see the warning stop.
const GUARD = `const THRESHOLD = 75;
async function resolveContextPercent() { return 80; }
export async function decide(data = {}, transcriptPath = "") {
  const pct = (await resolveContextPercent(data, transcriptPath, data.cwd)) ?? 0;
  if (pct >= THRESHOLD) return { decision: "block", reason: "Run /compact immediately" };
  return { continue: true };
}
`;
const VERIFIER = `async function maybeBuildPreemptiveCompactionMessage() { return "[OMC WARNING] Plan a /compact soon"; }
function combineMessages(...messages) { return messages.filter(Boolean).join(" | "); }
export async function message(toolName = "Read", data = {}, directory = "") {
  return combineMessages(
    "tool ok",
    await maybeBuildPreemptiveCompactionMessage(toolName, data, directory),
  );
}
`;
const PREFLIGHT = `function estimateContextPercent() { return 80; }
export function evaluateAgentHeavyPreflight({ transcriptPath = "" } = {}) {
  const threshold = 72;
  const contextPercent = estimateContextPercent(transcriptPath);
  if (contextPercent < threshold) return null;
  return { decision: "block", reason: "run /compact now" };
}
`;
const FILES = {
  "scripts/context-guard-stop.mjs": GUARD,
  "scripts/post-tool-verifier.mjs": VERIFIER,
  "scripts/lib/pre-tool-enforcer-preflight.mjs": PREFLIGHT,
};
const RELS = Object.keys(FILES);

function plugin({ version = "5.8.9", files = FILES } = {}) {
  const dir = join(base, `p${n++}`);
  const put = (rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
  put(".claude-plugin/plugin.json", JSON.stringify({ name: "oh-my-claudecode", version }));
  put("package.json", JSON.stringify({ type: "module" }));
  for (const [rel, text] of Object.entries(files)) if (text !== null) put(rel, text);
  return dir;
}

function home() {
  const h = join(base, `h${n++}`);
  mkdirSync(join(h, ".claude", "plugins"), { recursive: true });
  return h;
}

const run = (args, h = home()) => spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", env: { ...process.env, HOME: h, USERPROFILE: h } });
const read = (root, rel) => readFileSync(join(root, rel), "utf8");
const snapshot = (root) => Object.fromEntries(RELS.map((rel) => [rel, existsSync(join(root, rel)) ? read(root, rel) : null]));
const backups = (root) => RELS.filter((rel) => existsSync(join(root, `${rel}.omcbak-ctx`)));
const result = (r) => r.stdout.split("\n").find((l) => l.startsWith("결과:"));
const load = async (root, rel) => import(`${pathToFileURL(join(root, rel)).href}?v=${n++}`);

test("before the patch the three hooks warn or block at 80%, after it they do not, and revert brings them back", async () => {
  const root = plugin();
  assert.equal((await (await load(root, RELS[0])).decide()).decision, "block");
  assert.match(await (await load(root, RELS[1])).message(), /Plan a \/compact soon/);
  assert.equal((await load(root, RELS[2])).evaluateAgentHeavyPreflight().decision, "block");

  let r = run(["--root", root]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /완료\. 실패 0건\./);
  assert.deepEqual(backups(root), RELS, "each original stays as .omcbak-ctx");
  assert.deepEqual((await (await load(root, RELS[0])).decide()), { continue: true });
  assert.equal(await (await load(root, RELS[1])).message(), "tool ok", "the rest of the message stays");
  assert.equal((await load(root, RELS[2])).evaluateAgentHeavyPreflight(), null);
  assert.equal(result(run(["--check", "--root", root])), "결과: 적용된 상태입니다.");

  const once = snapshot(root);
  r = run(["--root", root]);
  assert.match(r.stdout, /이미 적용됨/);
  assert.deepEqual(snapshot(root), once);

  r = run(["--revert", "--root", root]);
  assert.equal(r.status, 0, r.stdout);
  assert.deepEqual(snapshot(root), FILES);
  assert.deepEqual(backups(root), []);
});

// OMC 5.30.0 passes the masked and the raw input to the same function.
const VERIFIER_530 = VERIFIER.replace("(toolName, data, directory),", "(toolName, maskedData, directory, data, secretLiterals),")
  .replace('  return combineMessages(', '  const maskedData = data, secretLiterals = [];\n  return combineMessages(');
const FILES_530 = { ...FILES, "scripts/post-tool-verifier.mjs": VERIFIER_530, "scripts/pre-tool-enforcer.mjs": "export {};\n" };
delete FILES_530["scripts/lib/pre-tool-enforcer-preflight.mjs"];

test("the call as OMC 5.30.0 writes it is turned off, and revert gives back that call, not the older one", async () => {
  const root = plugin({ version: "5.30.0", files: FILES_530 });
  assert.match(await (await load(root, RELS[1])).message(), /Plan a \/compact soon/);
  assert.equal(result(run(["--check", "--root", root])), "결과: 적용되지 않았습니다.");
  const r = run(["--root", root]);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(await (await load(root, RELS[1])).message(), "tool ok");
  assert.equal(result(run(["--check", "--root", root])), "결과: 적용된 상태입니다.");
  assert.equal(run(["--revert", "--root", root]).status, 0);
  assert.equal(read(root, RELS[1]), VERIFIER_530);
  assert.equal(read(root, RELS[0]), GUARD);
});

test("a file with the call in both forms is a shape the tool does not know: nothing is written, patched or not", () => {
  const verifier = `${VERIFIER_530}// await maybeBuildPreemptiveCompactionMessage(toolName, data, directory)\n`;
  const files = { ...FILES_530, "scripts/post-tool-verifier.mjs": verifier };
  const root = plugin({ version: "5.30.0", files });
  const r = run(["--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /post-tool-verifier\.mjs: 처음 보는 모양 \(바꿀 자리 2개, 바꾼 자리 0개/);
  assert.equal(read(root, RELS[1]), verifier);
  assert.equal(read(root, RELS[0]), GUARD);
});

test("all or nothing: a second site in one file leaves all three unchanged", () => {
  const files = { ...FILES, "scripts/post-tool-verifier.mjs": `${VERIFIER}// await maybeBuildPreemptiveCompactionMessage(toolName, data, directory)\n` };
  const root = plugin({ files });
  const r = run(["--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /post-tool-verifier\.mjs: 처음 보는 모양 \(바꿀 자리 2개/);
  assert.deepEqual(snapshot(root), files);
  assert.deepEqual(backups(root), []);
});

test("a missing file stops the patch: the result asks to check the OMC install", () => {
  const files = { ...FILES, "scripts/lib/pre-tool-enforcer-preflight.mjs": null };
  const root = plugin({ files });
  let r = run(["--check", "--root", root]);
  assert.equal(r.status, 1);
  assert.equal(result(r), "결과: 파일 중 일부가 없어 고치지 않습니다. OMC 설치가 온전한지 확인하십시오.");
  r = run(["--root", root]);
  assert.equal(r.status, 1);
  assert.deepEqual(snapshot(root), files);
});

// OMC 5.27.0 and 5.29.1 have no preflight file, and their pre-tool-enforcer.mjs imports none.
const PREFLIGHT_REL = "scripts/lib/pre-tool-enforcer-preflight.mjs";
const DROPPED = {
  ...FILES,
  [PREFLIGHT_REL]: null,
  "scripts/pre-tool-enforcer.mjs": "import { evaluateForceAgentDelegation } from './lib/force-agent-delegation-preflight.mjs';\n",
};
const LEFT = RELS.filter((rel) => rel !== PREFLIGHT_REL);

test("a file OMC dropped is no broken install: the other two hooks are patched, checked and reverted", async () => {
  for (const version of ["5.27.0", "5.29.1"]) {
    const root = plugin({ version, files: DROPPED });
    const before = snapshot(root);
    let r = run(["--check", "--root", root]);
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /pre-tool-enforcer-preflight\.mjs: 이 판에는 해당 없음/);
    assert.doesNotMatch(r.stdout, /모양 확인 실패/);
    assert.equal(result(r), "결과: 적용되지 않았습니다.");
    r = run(["--root", root]);
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual(backups(root), LEFT);
    assert.deepEqual(await (await load(root, RELS[0])).decide(), { continue: true });
    assert.equal(await (await load(root, RELS[1])).message(), "tool ok");
    assert.equal(result(run(["--check", "--root", root])), "결과: 적용된 상태입니다.");
    assert.match(run(["--root", root]).stdout, /이미 적용됨/);
    assert.equal(run(["--revert", "--root", root]).status, 0);
    assert.deepEqual(snapshot(root), before);
    assert.deepEqual(backups(root), []);
  }
});

test("a missing file that OMC still imports is a broken install, and so is one whose importer is gone", () => {
  const importer = "import { evaluateAgentHeavyPreflight } from './lib/pre-tool-enforcer-preflight.mjs';\n";
  for (const text of [importer, null]) {
    const root = plugin({ version: "5.29.1", files: { ...DROPPED, "scripts/pre-tool-enforcer.mjs": text } });
    const before = snapshot(root);
    const r = run(["--root", root]);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /pre-tool-enforcer-preflight\.mjs: 없음/);
    assert.match(r.stdout, /파일 중 일부가 없어 고치지 않음/);
    assert.deepEqual(snapshot(root), before);
    assert.deepEqual(backups(root), []);
  }
});

test("an unseen version without the dropped file shows only the sites it has", () => {
  const root = plugin({ version: "6.0.0", files: DROPPED });
  const r = run(["--check", "--root", root]);
  assert.equal(result(r), "결과: 처음 보는 판이라 적용 전에 위의 자리 줄을 확인해야 합니다.");
  assert.doesNotMatch(r.stdout, /preflight\.mjs: (읽지 못함|없음)/);
});

test("a syntax error after the second write rolls back the first file too", () => {
  // The verifier has a syntax error of its own, so node --check fails right after it is written.
  const files = { ...FILES, "scripts/post-tool-verifier.mjs": `${VERIFIER}const = ;\n` };
  const root = plugin({ files });
  const r = run(["--root", root]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /post-tool-verifier\.mjs: 고친 뒤 문법 오류/);
  assert.deepEqual(snapshot(root), files, "the guard hook written first is back to the original");
  assert.deepEqual(backups(root), []);
});

test("the hook patch's .omcbak and its edits in the same file are left alone", () => {
  // omc-patch.mjs wraps top-level imports in post-tool-verifier.mjs and keeps its own post-tool-verifier.mjs.omcbak.
  const wrapped = `const __omcRaceImport = (p) => p;\n${VERIFIER}`;
  const root = plugin({ files: { ...FILES, "scripts/post-tool-verifier.mjs": wrapped } });
  writeFileSync(join(root, "scripts/post-tool-verifier.mjs.omcbak"), VERIFIER);
  assert.equal(run(["--root", root]).status, 0);
  assert.equal(read(root, "scripts/post-tool-verifier.mjs.omcbak"), VERIFIER);
  assert.ok(read(root, "scripts/post-tool-verifier.mjs").startsWith("const __omcRaceImport"));
  assert.equal(run(["--revert", "--root", root]).status, 0);
  assert.equal(read(root, "scripts/post-tool-verifier.mjs"), wrapped, "revert undoes only this patch");
  assert.equal(read(root, "scripts/post-tool-verifier.mjs.omcbak"), VERIFIER, "the hook patch's backup stays");
});

test("a file this patch changed but someone edited since is not reverted", () => {
  const root = plugin();
  assert.equal(run(["--root", root]).status, 0);
  const p = join(root, RELS[0]);
  writeFileSync(p, `${read(root, RELS[0])}// ${SPEC.files[0].repl}\n`); // a second mark: the shape is no longer known
  const before = snapshot(root);
  const r = run(["--revert", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /되돌리지 않음: scripts\/context-guard-stop\.mjs \(처음 보는 모양이라 되돌리지 않음/);
  assert.deepEqual(snapshot(root), before, "nothing is reverted when one file cannot be");
});

// 2026-12-02 measured on real OMC copies of each version (apply, --check applied, revert leaves the original).
test("the versions added to the known list (measured on real OMC copies, here a 5.8.9-shaped fixture) apply without --accept-version", () => {
  for (const v of ["5.7.0", "5.7.21", "5.7.31", "5.8.6", "5.8.10"]) {
    assert.ok(SPEC.knownVersions.includes(v), v);
    const root = plugin({ version: v });
    assert.equal(result(run(["--check", "--root", root])), "결과: 적용되지 않았습니다.", v);
    assert.equal(run(["--root", root]).status, 0, v);
    assert.deepEqual(backups(root), RELS, v);
  }
});

test("a version the tool has not seen is refused until --accept-version names it", () => {
  const root = plugin({ version: "6.0.0" });
  const r = run(["--check", "--root", root]);
  assert.match(r.stdout, /scripts\/context-guard-stop\.mjs:4: const pct = \(await resolveContextPercent/);
  assert.match(r.stdout, /scripts\/lib\/pre-tool-enforcer-preflight\.mjs:4: const contextPercent = estimateContextPercent/);
  assert.equal(result(r), "결과: 처음 보는 판이라 적용 전에 위의 자리 줄을 확인해야 합니다.");
  assert.equal(run(["--root", root]).status, 1);
  assert.deepEqual(snapshot(root), FILES);
  assert.equal(run(["--root", root, "--accept-version", "6.0.0"]).status, 0);
  assert.deepEqual(backups(root), RELS);
});

test("the spec's sites and guards are what the hooks in the fixtures contain", () => {
  for (const f of SPEC.files) assert.equal(FILES[f.rel].split(f.find).length - 1, 1, f.rel);
  for (const g of SPEC.guards) assert.ok(FILES[g.rel].includes(g.text), g.rel);
});

test("the known versions are one list: ctx-guard, hud-payload and the SKILL's unseen-version rule name the same", () => {
  assert.deepEqual(HUD_SPEC.knownVersions, SPEC.knownVersions);
  const skill = readFileSync(fileURLToPath(new URL("../SKILL.md", import.meta.url)), "utf8");
  const m = /도구에 적힌 확인한 판\(([^)]*)\) 밖이면/.exec(skill);
  assert.ok(m, "the SKILL names the known versions");
  assert.deepEqual(m[1].split(", "), SPEC.knownVersions);
});
