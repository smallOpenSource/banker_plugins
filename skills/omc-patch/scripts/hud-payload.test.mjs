// Tests for hud-payload.mjs and the shared engine site-patch.mjs. Run from the repo root:
//   node --test skills/omc-patch/scripts/hud-payload.test.mjs
// No real home: every run gets a fake HOME (and USERPROFILE) in a temp dir.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { symlinkSkip } from "../../../scripts/test-fixtures/can-symlink.mjs";
import { stateOf, transform, untransform } from "./site-patch.mjs";
import { SPEC } from "./hud-payload.mjs";

const TOOL = fileURLToPath(new URL("./hud-payload.mjs", import.meta.url));
// The tool follows OMC_PLUGIN_ROOT first, as the status line loader does. A value from the shell running the tests would
// point the apply runs at a real OMC folder, so it is dropped here; the tests that need it set their own.
delete process.env.OMC_PLUGIN_ROOT;
const base = mkdtempSync(join(tmpdir(), "hud-payload-test-"));
after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;

// A small HUD in the shape of OMC 5.8.9 dist/hud/index.js: it reads the status line input, estimates the payload from the
// transcript size (the warning starts at 22 MB, as in OMC) and prints a ctx line and the warning line.
const INDEX_JS = `import { readFileSync, statSync } from "node:fs";
function estimatePayloadFromTranscriptPath(p) {
  try { const b = statSync(p).size; return b >= 22e6 ? { label: "payload est ~" + Math.round(b / 1e6) + " MB / 32 MB" } : null; }
  catch { return null; }
}
const stdin = JSON.parse(readFileSync(0, "utf8"));
const resolvedTranscriptPath = stdin.transcript_path;
const payloadEstimate = estimatePayloadFromTranscriptPath(resolvedTranscriptPath);
console.log("[OMC#test] | ctx:46%");
if (payloadEstimate) console.log("[!] " + payloadEstimate.label + " - consider /compact soon");
`;
const WARNING_JS = "export function renderPayloadLimitWarning(payloadEstimate) {\n    if (!payloadEstimate || payloadEstimate.pressure === 'normal') {\n        return null;\n    }\n}\n";
const INDEX = "dist/hud/index.js";
const MARK = SPEC.files[0].repl;

function plugin({ version = "5.8.9", index = INDEX_JS, warning = WARNING_JS, name = "oh-my-claudecode", dir = join(base, `p${n++}`) } = {}) {
  const put = (rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
  put(".claude-plugin/plugin.json", JSON.stringify({ name, version }));
  put("package.json", JSON.stringify({ type: "module" }));
  if (index !== null) put(INDEX, index);
  if (warning !== null) put("dist/hud/elements/context-warning.js", warning);
  return dir;
}

function home() {
  const h = join(base, `h${n++}`);
  mkdirSync(join(h, ".claude", "plugins"), { recursive: true });
  return h;
}

function activate(h, root) {
  const entry = { scope: "user", installPath: root, version: "x" };
  writeFileSync(join(h, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "oh-my-claudecode@omc": [entry] } }));
}

const run = (args, h = home()) => spawnSync(process.execPath, [TOOL, ...args], {
  encoding: "utf8", env: { ...process.env, HOME: h, USERPROFILE: h },
});
const read = (root, rel = INDEX) => readFileSync(join(root, rel), "utf8");
const result = (r) => r.stdout.split("\n").find((l) => l.startsWith("결과:"));

test("transform and untransform change exactly the one call and nothing else", () => {
  const f = SPEC.files[0];
  const patched = transform(INDEX_JS, f);
  assert.ok(patched.includes(`const payloadEstimate = ${MARK};`));
  assert.equal(untransform(patched, f), INDEX_JS);
  assert.equal(stateOf(INDEX_JS, f).state, "original");
  assert.equal(stateOf(patched, f).state, "patched");
  assert.equal(transform(patched, f), null, "a patched text is not patched again");
  assert.equal(untransform(INDEX_JS, f), null, "an original text has nothing to revert");
});

test("check, apply, check again, apply again, revert", () => {
  const root = plugin();
  const h = home();
  let r = run(["--check", "--root", root], h);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /dist\/hud\/index\.js: 패치 필요/);
  assert.equal(result(r), "결과: 적용되지 않았습니다.");

  r = run(["--root", root], h);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /완료\. 실패 0건\./);
  assert.ok(read(root).includes(MARK));
  assert.equal(readFileSync(join(root, `${INDEX}.omcbak`), "utf8"), INDEX_JS, "the original stays as .omcbak");
  assert.ok(!existsSync(join(h, ".claude", "omc-local-patches", "hud-payload.json")), "--root on a folder that is not active leaves no record");

  assert.equal(result(run(["--check", "--root", root], h)), "결과: 적용된 상태입니다.");
  const once = read(root);
  r = run(["--root", root], h);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /이미 적용됨/);
  assert.equal(read(root), once, "a second apply changes nothing");

  r = run(["--revert", "--root", root], h);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /되돌리기 완료\./);
  assert.equal(read(root), INDEX_JS);
  assert.ok(!existsSync(join(root, `${INDEX}.omcbak`)), "revert removes the backup");
  r = run(["--revert", "--root", root], h);
  assert.equal(r.status, 0, "a second revert is a no-op");
  assert.equal(read(root), INDEX_JS);
});

for (const [label, text, word] of [
  ["no site", INDEX_JS.replace("estimatePayloadFromTranscriptPath(resolvedTranscriptPath)", "null"), "바꿀 자리 0개"],
  ["two sites", `${INDEX_JS}const again = estimatePayloadFromTranscriptPath(resolvedTranscriptPath);\n`, "바꿀 자리 2개"],
]) {
  test(`${label}: nothing is written and the result line says so`, () => {
    const root = plugin({ index: text });
    let r = run(["--check", "--root", root]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, new RegExp(`처음 보는 모양 \\(${word}`));
    assert.equal(result(r), "결과: 고칠 수 없는 파일이 있습니다. 위의 줄을 확인하십시오.");
    r = run(["--root", root]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /완료\. 실패 1건\./);
    assert.equal(read(root), text);
    assert.ok(!existsSync(join(root, `${INDEX}.omcbak`)));
  });
}

test("a patch that breaks the syntax is rolled back and leaves no backup", () => {
  // As a method name the call is valid; once replaced by null it is not, so node --check fails after the write.
  const text = "export const o = { estimatePayloadFromTranscriptPath(resolvedTranscriptPath) { return 1; } };\n";
  const root = plugin({ index: text });
  const r = run(["--root", root]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /고친 뒤 문법 오류/);
  assert.equal(read(root), text, "the file is back to the original");
  assert.ok(!existsSync(join(root, `${INDEX}.omcbak`)), "the backup made by this run is gone");
});

test("a link to a file outside the plugin folder is not written", { skip: symlinkSkip }, () => {
  const root = plugin({ index: null });
  const outside = join(base, `outside${n++}.js`);
  writeFileSync(outside, INDEX_JS);
  symlinkSync(outside, join(root, INDEX));
  const r = run(["--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /쓰지 않음 \(링크가 플러그인 폴더 밖을 가리킴\)/);
  assert.equal(readFileSync(outside, "utf8"), INDEX_JS);
});

test("a link at the backup spot is refused", { skip: symlinkSkip }, () => {
  const root = plugin();
  const elsewhere = join(base, `elsewhere${n++}`);
  writeFileSync(elsewhere, "keep");
  symlinkSync(elsewhere, join(root, `${INDEX}.omcbak`));
  const r = run(["--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /백업 자리가 링크임/);
  assert.equal(readFileSync(elsewhere, "utf8"), "keep");
  assert.equal(read(root), INDEX_JS);
});

test("a folder in place of the file is not a regular file", () => {
  const root = plugin({ index: null });
  mkdirSync(join(root, INDEX));
  const r = run(["--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /일반 파일이 아님/);
});

// 2026-12-02 measured on real OMC copies of each version (payload est 1 line before, 0 after, revert leaves the original).
test("the versions added to the known list (measured on real OMC copies, here a 5.8.9-shaped fixture) apply without --accept-version", () => {
  for (const v of ["5.7.0", "5.7.21", "5.7.31", "5.8.6", "5.8.10"]) {
    assert.ok(SPEC.knownVersions.includes(v), v);
    const root = plugin({ version: v });
    const c = run(["--check", "--root", root]);
    assert.match(c.stdout, new RegExp(`판 ${v.replace(/\./g, "\\.")} \\(확인한 판\\)`), v);
    assert.equal(result(c), "결과: 적용되지 않았습니다.", v);
    assert.equal(run(["--root", root]).status, 0, v);
    assert.notEqual(read(root), INDEX_JS, v);
  }
});

test("a version the tool has not seen needs --accept-version with that version", () => {
  const root = plugin({ version: "9.9.9" });
  let r = run(["--check", "--root", root]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /판 9\.9\.9 \(처음 보는 판\)/);
  assert.match(r.stdout, /dist\/hud\/index\.js:8: const payloadEstimate = estimatePayloadFromTranscriptPath/);
  assert.match(r.stdout, /dist\/hud\/elements\/context-warning\.js:2: if \(!payloadEstimate/);
  assert.equal(result(r), "결과: 처음 보는 판이라 적용 전에 위의 자리 줄을 확인해야 합니다.");
  r = run(["--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /--accept-version 9\.9\.9/);
  assert.equal(read(root), INDEX_JS);
  r = run(["--root", root, "--accept-version", "9.9.8"]);
  assert.equal(r.status, 1, "a different version is not an acceptance");
  assert.equal(read(root), INDEX_JS);
  r = run(["--root", root, "--accept-version", "9.9.9"]);
  assert.equal(r.status, 0, r.stdout);
  assert.ok(read(root).includes(MARK));
});

test("a warning function that does not take null blocks the patch", () => {
  const root = plugin({ warning: "export function renderPayloadLimitWarning(p) { return p.label; }\n" });
  const r = run(["--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /모양 확인 실패: dist\/hud\/elements\/context-warning\.js/);
  assert.equal(read(root), INDEX_JS);
});

test("a version with no HUD has nothing to do", () => {
  const root = plugin({ index: null, warning: null });
  const r = run(["--check", "--root", root]);
  assert.equal(r.status, 0);
  assert.equal(result(r), "결과: 이 판에는 바꿀 코드가 없어 할 일이 없습니다.");
});

test("the check tells when another version had the patch and the active one does not", () => {
  const h = home();
  const old = plugin({ version: "5.8.8" });
  activate(h, old);
  assert.equal(run([], h).status, 0);
  const recFile = join(h, ".claude", "omc-local-patches", "hud-payload.json");
  assert.equal(JSON.parse(readFileSync(recFile, "utf8")).version, "5.8.8", "applying to the active version records it");
  if (process.platform !== "win32") assert.equal(statSync(recFile).mode & 0o777, 0o600);
  const now = plugin({ version: "5.8.9" });
  activate(h, now);
  const r = run(["--check"], h);
  assert.match(r.stdout, /다른 판\(5\.8\.8\)에 적용한 이력이 있음\. 지금 판\(5\.8\.9\)에는 없음/);
  assert.equal(result(r), "결과: 적용되지 않았습니다.");
});

test("hud-config: a hidden payloadWarning is reported with the backups that can bring it back, and restored", () => {
  const h = home();
  activate(h, plugin());
  const omc = join(h, ".claude", ".omc");
  mkdirSync(omc, { recursive: true });
  const cfgFile = join(omc, "hud-config.json");
  const shown = { preset: "full", layout: { detail: ["agents", "contextWarning", "payloadWarning", "todos"] } };
  writeFileSync(cfgFile, JSON.stringify({ ...shown, layout: { detail: ["agents", "contextWarning", "todos"] }, elements: { cwd: false } }));
  writeFileSync(join(omc, "hud-config.json.bak-20261201"), JSON.stringify(shown));
  writeFileSync(join(omc, "hud-config.json.bak-20261130"), JSON.stringify({ layout: { detail: ["agents"] } })); // also hidden: not offered
  let r = run(["--check"], h);
  assert.match(r.stdout, /hud-config: payloadWarning 숨김/);
  assert.match(r.stdout, /되돌릴 백업: .*hud-config\.json\.bak-20261201/);
  assert.doesNotMatch(r.stdout, /bak-20261130/);

  r = run(["--restore-config", join(omc, "hud-config.json.bak-20261201")], h);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(result(r), "결과: hud-config.json 의 layout 을 백업대로 되돌렸습니다.");
  const cfg = JSON.parse(readFileSync(cfgFile, "utf8"));
  assert.deepEqual(cfg.layout, shown.layout);
  assert.deepEqual(cfg.elements, { cwd: false }, "keys other than layout keep their current values");
  assert.match(run(["--check"], h).stdout, /hud-config: 숨김 없음/);
  r = run(["--restore-config", join(omc, "hud-config.json.bak-20261201")], h);
  assert.equal(result(r), "결과: hud-config.json 의 layout 이 이미 백업과 같습니다.");
});

test("hud-config: a backup without a layout removes the layout the hiding added", () => {
  const h = home();
  const omc = join(h, ".claude", ".omc");
  mkdirSync(omc, { recursive: true });
  writeFileSync(join(omc, "hud-config.json"), JSON.stringify({ preset: "full", layout: { detail: ["agents"] } }));
  writeFileSync(join(omc, "hud-config.json.bak-1"), JSON.stringify({ preset: "full" }));
  const r = run(["--restore-config", join(omc, "hud-config.json.bak-1")], h);
  assert.equal(r.status, 0, r.stdout);
  assert.deepEqual(JSON.parse(readFileSync(join(omc, "hud-config.json"), "utf8")), { preset: "full" });
});

test("hud-config: only a hud-config.json.bak-* next to the file is accepted", () => {
  const h = home();
  const omc = join(h, ".claude", ".omc");
  mkdirSync(omc, { recursive: true });
  writeFileSync(join(omc, "hud-config.json"), JSON.stringify({ layout: { detail: [] } }));
  const elsewhere = join(base, `hud-config.json.bak-x${n++}`);
  writeFileSync(elsewhere, "{}");
  for (const p of [elsewhere, join(omc, "other.json")]) {
    const r = run(["--restore-config", p], h);
    assert.equal(r.status, 1);
    assert.equal(result(r), "결과: hud-config.json 을 되돌리지 못했습니다.");
  }
  assert.deepEqual(JSON.parse(readFileSync(join(omc, "hud-config.json"), "utf8")), { layout: { detail: [] } });
});

test("hud-config: a linked backup is not read", { skip: symlinkSkip }, () => {
  const h = home();
  const omc = join(h, ".claude", ".omc");
  mkdirSync(omc, { recursive: true });
  writeFileSync(join(omc, "hud-config.json"), JSON.stringify({ layout: { detail: [] } }));
  const target = join(base, `t${n++}.json`);
  writeFileSync(target, JSON.stringify({ preset: "x" }));
  symlinkSync(target, join(omc, "hud-config.json.bak-link"));
  const r = run(["--restore-config", join(omc, "hud-config.json.bak-link")], h);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /링크임/);
});

test("render: the warning line shows before the patch and is gone after it, the rest of the HUD still draws", () => {
  const h = home();
  const root = plugin();
  activate(h, root);
  const wrapper = join(base, `wrapper${n++}.mjs`);
  writeFileSync(wrapper, 'import { readFileSync } from "node:fs";\nreadFileSync(0);\nconsole.log("PL:0.6M|ctx:46%");\n');
  writeFileSync(join(h, ".claude", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: `"${process.execPath}" "${wrapper}"` } }));
  const session = join(h, ".claude", "projects", "-p", "s.jsonl");
  mkdirSync(dirname(session), { recursive: true });
  writeFileSync(session, '{"type":"user"}\n');
  utimesSync(session, new Date(), new Date());

  let r = run(["--render"], h);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /가짜 기록[\s\S]*OMC HUD: 종료 0, payload est 줄 1, ctx 있음/);
  assert.equal(result(r), "결과: payload est 줄이 남았거나 HUD 가 제대로 그려지지 않았습니다.");

  assert.equal(run([], h).status, 0);
  r = run(["--render"], h);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, new RegExp(`실제 기록: ${session.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}`));
  assert.match(r.stdout, /상태표시줄 명령: 종료 0, payload est 줄 0, ctx 있음, PL 있음/);
  assert.doesNotMatch(r.stdout, /settings\.json 에 없음/, "a command that was drawn is not reported missing");
  assert.doesNotMatch(r.stdout, /payload est 줄 [1-9]/);
  assert.equal(result(r), "결과: payload est 줄이 없고 HUD 가 그려집니다.");
});

test("arguments: unknown ones, --check with --revert, and --accept-version outside apply are refused", () => {
  const root = plugin();
  for (const args of [["--nope"], ["--check", "--revert"], ["--check", "--accept-version", "5.8.9"], ["--render", "a", "b"]]) {
    const r = run([...args, "--root", root]);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stdout, /사용법:/);
  }
  assert.equal(read(root), INDEX_JS);
});

test("--root refuses a folder that names another plugin", () => {
  const root = plugin({ name: "something-else" });
  const r = run(["--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /OMC 플러그인 폴더가 아님 \(something-else\)/);
  assert.equal(read(root), INDEX_JS);
});

// ── the version the status line loads ──────────────────────────────────────
const cached = (h, version, opts = {}) => plugin({ version, ...opts, dir: join(h, ".claude", "plugins", "cache", "omc", "oh-my-claudecode", version) });

test("an active version without a HUD build: the built version the status line loads is checked and patched", () => {
  const h = home();
  const built = cached(h, "5.8.4");
  const unbuilt = cached(h, "5.8.6", { index: null, warning: null });
  activate(h, unbuilt);
  let r = run(["--check"], h);
  assert.match(r.stdout, new RegExp(`상태표시줄이 HUD 를 불러오는 판: ${built.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}`));
  assert.match(r.stdout, /활성 판\(.*5\.8\.6\)과 다름/);
  assert.equal(result(r), "결과: 적용되지 않았습니다.", "not 'nothing to do' while the loaded HUD still reads the transcript");
  r = run([], h);
  assert.equal(r.status, 0, r.stdout);
  assert.ok(read(built).includes(MARK));
});

test("a higher built version left in the cache is the one patched, not the active one", () => {
  const h = home();
  const active = cached(h, "5.8.8");
  const higher = cached(h, "5.8.9");
  activate(h, active);
  assert.equal(run([], h).status, 0);
  assert.ok(read(higher).includes(MARK));
  assert.equal(read(active), INDEX_JS);
});

test("OMC_PLUGIN_ROOT comes first, as in the loader", () => {
  const h = home();
  cached(h, "5.8.9");
  const own = plugin({ version: "5.8.8" });
  const r = spawnSync(process.execPath, [TOOL, "--check"], { encoding: "utf8", env: { ...process.env, HOME: h, USERPROFILE: h, OMC_PLUGIN_ROOT: own } });
  assert.match(r.stdout, new RegExp(`- ${own.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")} \\(상태표시줄\\)`));
});

test("render goes through the loader: a patch on another version than the loaded one fails the check", () => {
  const h = home();
  const active = cached(h, "5.8.8");
  const higher = cached(h, "5.8.9");
  activate(h, active);
  const loader = join(h, ".claude", "hud", "omc-hud.mjs");
  mkdirSync(dirname(loader), { recursive: true });
  writeFileSync(loader, `await import(${JSON.stringify(pathToFileURL(join(higher, INDEX)).href)});\n`);
  const session = join(h, ".claude", "projects", "-p", "s.jsonl");
  mkdirSync(dirname(session), { recursive: true });
  writeFileSync(session, '{"type":"user"}\n');
  assert.equal(run(["--root", active], h).status, 0);
  let r = run(["--render"], h);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /OMC HUD \(로더\): 종료 0, payload est 줄 1/);
  assert.equal(run([], h).status, 0);
  r = run(["--render"], h);
  assert.equal(r.status, 0, r.stdout);
});

test("the check tells when this very version had the patch and lost it", () => {
  const h = home();
  const root = plugin();
  activate(h, root);
  assert.equal(run([], h).status, 0);
  writeFileSync(join(root, INDEX), INDEX_JS); // another tool put the original back
  const r = run(["--check"], h);
  assert.match(r.stdout, /이 판\(5\.8\.9\)에 적용한 기록이 있는데 지금은 패치가 없음/);
  assert.doesNotMatch(run(["--check", "--root", root], h).stdout, /기록이 있는데/, "--root compares nothing with the record");
  assert.match(run(["--check", "--root", root], h).stdout, /\(지정\)/);
});

test("hud-config: a backup named by setup-omc-hud is offered, and restore keeps the file it replaces", () => {
  const h = home();
  const omc = join(h, ".claude", ".omc");
  mkdirSync(omc, { recursive: true });
  const hidden = { layout: { detail: ["agents"] } };
  writeFileSync(join(omc, "hud-config.json"), JSON.stringify(hidden));
  writeFileSync(join(omc, "hud-config.json.backup.2026-10-19T02-29-13-411Z"), JSON.stringify({ preset: "full" }));
  assert.match(run(["--check", "--root", plugin()], h).stdout, /되돌릴 백업: .*hud-config\.json\.backup\.2026-10-19/);
  const r = run(["--restore-config", join(omc, "hud-config.json.backup.2026-10-19T02-29-13-411Z")], h);
  assert.equal(r.status, 0, r.stdout);
  const kept = readdirSync(omc).filter((f) => f.startsWith("hud-config.json.bak-omc-patch-"));
  assert.equal(kept.length, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(omc, kept[0]), "utf8")), hidden);
});

test("hud-config: payloadWarning hidden in settings.json omcHud is reported", () => {
  const h = home();
  writeFileSync(join(h, ".claude", "settings.json"), JSON.stringify({ omcHud: { layout: { detail: ["agents"] } } }));
  assert.match(run(["--check", "--root", plugin()], h).stdout, /settings\.json 의 omcHud\.layout\.detail 이 payloadWarning 을 숨김/);
});

test("render: the setup-omc-hud wrapper must show PL only when it has payload-mon's module copy", () => {
  const h = home();
  activate(h, plugin());
  const wrapper = join(base, `w${n++}`, "omc-hud-custom.mjs");
  mkdirSync(dirname(wrapper), { recursive: true });
  writeFileSync(wrapper, 'import { readFileSync } from "node:fs";\nreadFileSync(0);\nconsole.log("ctx:46%");\n');
  writeFileSync(join(h, ".claude", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: `"${process.execPath}" "${wrapper}"` } }));
  const session = join(h, ".claude", "projects", "-p", "s.jsonl");
  mkdirSync(dirname(session), { recursive: true });
  writeFileSync(session, "{}\n");
  assert.equal(run([], h).status, 0);
  let r = run(["--render"], h);
  assert.equal(r.status, 0, "without the module copy the wrapper draws no PL, and that is not a failure");
  assert.match(r.stdout, /PL 없음[\s\S]*참고: payload-mon 모듈 사본이 없어/);
  mkdirSync(join(dirname(wrapper), "payload-mon"));
  writeFileSync(join(dirname(wrapper), "payload-mon", "payload-size.mjs"), "export {};\n");
  r = run(["--render"], h);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /상태표시줄 명령: 종료 0, payload est 줄 0, ctx 있음, PL 없음/);
});

test("a HUD loaded from the marketplace git clone is not patched; the check says why", () => {
  const h = home();
  const market = plugin({ dir: join(h, ".claude", "plugins", "marketplaces", "omc") });
  activate(h, market);
  let r = run(["--check"], h);
  assert.match(r.stdout, /마켓플레이스 git 사본.*고치지 않음/);
  r = run([], h);
  assert.equal(r.status, 1, r.stdout);
  assert.equal(result(r), "결과: 적용되지 않았습니다.");
  assert.equal(r.stdout.split("\n").filter((l) => l.includes("마켓플레이스 git 사본")).length, 1, "said once");
  assert.equal(read(market), INDEX_JS);
  assert.ok(!existsSync(join(market, `${INDEX}.omcbak`)));
  r = run(["--root", market], h);
  assert.equal(r.status, 0, "--root names the folder on purpose");
});

test("OMC_PLUGIN_ROOT in use is called out: it is this shell's value", () => {
  const h = home();
  const own = plugin({ version: "5.8.8" });
  const r = spawnSync(process.execPath, [TOOL, "--check"], { encoding: "utf8", env: { ...process.env, HOME: h, USERPROFILE: h, OMC_PLUGIN_ROOT: own } });
  assert.match(r.stdout, /OMC_PLUGIN_ROOT\(.*\) 를 따름\. 이 셸의 값이라/);
});

test("no version found: the message names where the status line looks; usage names the loaded version", () => {
  const r = run([], home());
  assert.equal(r.status, 1);
  assert.match(r.stdout, /상태표시줄이 불러올 OMC 판을 찾지 못함 \(OMC_PLUGIN_ROOT, 플러그인 캐시/);
  const help = run(["--help"]);
  assert.match(help.stdout, /상태표시줄이 불러오는 판에 적용/);
  assert.doesNotMatch(help.stdout, /활성 판/);
});

test("the wrapper path may start with ~ or $HOME, as the shell expands it", async () => {
  const { wrapperDrawsPl } = await import("./hud-payload.mjs");
  const h = home();
  mkdirSync(join(h, "w", "payload-mon"), { recursive: true });
  writeFileSync(join(h, "w", "payload-mon", "payload-size.mjs"), "export {};\n");
  const keep = process.env.HOME;
  process.env.HOME = h;
  try {
    for (const cmd of ["node ~/w/omc-hud-custom.mjs", "node $HOME/w/omc-hud-custom.mjs", 'node "${HOME}/w/omc-hud-custom.mjs"']) {
      assert.equal(wrapperDrawsPl(cmd), true, cmd);
    }
    assert.equal(wrapperDrawsPl("node ~other/w/omc-hud-custom.mjs"), false, "another user's home is not this one");
  } finally {
    if (keep === undefined) delete process.env.HOME; else process.env.HOME = keep;
  }
});
