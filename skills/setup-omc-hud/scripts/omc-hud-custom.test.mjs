// Tests for ../assets/omc-hud-custom.mjs (the statusline wrapper). Run from the repo root:
// node --test skills/setup-omc-hud/scripts/*.test.mjs
// Each render copies the wrapper into a temp hud/ folder next to a fake omc-hud.mjs that prints a fixed
// OMC output, the way OMC 5.7.4 lays it out (captured from a real render on 2026-10-19).
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { turnOn } from "../../payload-mon/scripts/payload-mon.mjs";

const ASSETS = fileURLToPath(new URL("../assets/", import.meta.url));
const WRAPPER = readFileSync(join(ASSETS, "omc-hud-custom.mjs"));
const root = mkdtempSync(join(tmpdir(), "omc-hud-custom-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

// Stands in for omc-hud.mjs: like the real loader it prints on import, with no export.
const FAKE_OMC = 'import { readFileSync } from "node:fs";\n' +
  'process.stdout.write(readFileSync(new URL("./omc-out.txt", import.meta.url), "utf8"));\n';
// Stands in for payload-mon's module copy; the size comes from PL_BYTES.
const FAKE_PAYLOAD = [
  "export const REQUEST_LIMIT_BYTES = 32 * 1024 * 1024;",
  "export const estimatePayloadBytes = () => Number(process.env.PL_BYTES);",
  "export const payloadSegment = (b) => b >= 8 * 1024 * 1024 ?",
  "  `payload:${Math.floor((b / REQUEST_LIMIT_BYTES) * 100)}%/${(b / 1048576).toFixed(1)}MB` : '';",
  "",
].join("\n");

const PATH_LINE = "/home/u/proj | branch:main";
const AGENT_LINE = "└─ E Explore      28m  find files (t14)";
const HINTS = [
  "[!] omc 5.7.5 - paste: ! claude plugin marketplace update omc && claude plugin update oh-my-claudecode@omc",
  "[!] claude 2.1.302 - paste: ! claude update",
];
const PARTS = {
  notice: "\x1b[1m[Claude#2.1.300] -> 2.1.302 claude update\x1b[22m",
  model: "Model: Opus 5.5",
  effort: "effort:high",
  rates: "5h:8%(1h23m) wk:96%(1h23m) fable:0%(1h31m)",
  think: "think",
  session: "session:42m",
  ctx: "ctx:12%",
  agents: "agents:1",
  counts: "🔧14 🤖1 ⚡3",
};
// OMC's two lines, with some parts replaced (a string) or left out (null).
function omcOut(over = {}, below = [AGENT_LINE, ...HINTS]) {
  const parts = Object.entries({ ...PARTS, ...over }).filter(([, v]) => v !== null).map(([, v]) => v);
  return [PATH_LINE, ["\x1b[2m[OMC#5.7.4L]\x1b[0m", ...parts].join(" | "), ...below].join("\n") + "\n";
}

let seq = 0;
const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
// Lays out hud/: the wrapper (unless `hud` already holds one), the fake loader with its output and,
// for a PL size, payload-mon's module.
function layHud(dir, { hud, omc, payloadBytes }) {
  const hudDir = hud || join(dir, "hud");
  mkdirSync(join(hudDir, "payload-mon"), { recursive: true });
  if (!hud) writeFileSync(join(hudDir, "omc-hud-custom.mjs"), WRAPPER);
  if (!hud && payloadBytes !== undefined) writeFileSync(join(hudDir, "payload-mon", "payload-size.mjs"), FAKE_PAYLOAD);
  writeFileSync(join(hudDir, "omc-hud.mjs"), FAKE_OMC);
  writeFileSync(join(hudDir, "omc-out.txt"), omc);
  return hudDir;
}
// The env a render runs with: an account file in its own CLAUDE_CONFIG_DIR, no width, and `env` on top
// (null removes a name).
function renderEnv(dir, env, payloadBytes) {
  const cfg = join(dir, "cfg");
  mkdirSync(cfg, { recursive: true });
  writeFileSync(join(cfg, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "user@example.com" } }));
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(COLUMNS|CLAUDE_CONFIG_DIR)$/i.test(k)));
  const merged = { ...base, CLAUDE_CONFIG_DIR: cfg, PL_BYTES: String(payloadBytes ?? 0), ...env };
  for (const [k, v] of Object.entries(env)) if (v === null) delete merged[k];
  return merged;
}
// Renders once. `stdin` is the statusline JSON; a PL size adds a transcript path to it.
function renderWith({ omc = omcOut(), stdin = { effort: { level: "high" } }, env = {}, payloadBytes, hud } = {}) {
  const dir = join(root, `r-${++seq}`);
  const hudDir = layHud(dir, { hud, omc, payloadBytes });
  const input = payloadBytes === undefined ? stdin : { ...stdin, transcript_path: join(dir, "t.jsonl") };
  const r = spawnSync(process.execPath, [join(hudDir, "omc-hud-custom.mjs")], {
    input: JSON.stringify(input), env: renderEnv(dir, env, payloadBytes), encoding: "utf8", timeout: 30000,
  });
  return r.stdout;
}
const firstLine = (out) => plain(out).split("\n")[0];

test("OMC 출력이 다 있으면 첫 줄이 요청한 순서", () => {
  const out = renderWith({ payloadBytes: 0.5 * 1024 * 1024 });
  assert.equal(
    firstLine(out),
    "Op5.5/high|5h:8%/1h23m|wk:96%/1h23m|Fa:0%/1h31m|think|PL:0.5M|se:0.7h|ctx:12%|🤖1|🔧14|⚡3|agents:1|/home/u/proj|user|main|claude2.1.300→2.1.302",
  );
});

test("모델 칸은 OMC 의 옛 표기와 새 표기(대괄호) 모두 같은 모양", () => {
  for (const model of ["Model: Opus 5.6", "model: Opus 5.6", "model:[Opus 5.6]", "Opus 5.6"]) {
    const line = firstLine(renderWith({ omc: omcOut({ model }) }));
    assert.ok(line.startsWith("Op5.6/high|5h:8%/1h23m|"), `${model}: ${line}`);
    assert.doesNotMatch(line, /model|\[|\]/i, model);
  }
  assert.ok(firstLine(renderWith({ omc: omcOut({ model: "model:[claude-x-5]" }) })).startsWith("claude-x-5/high|"));
  assert.ok(firstLine(renderWith({ omc: omcOut({ model: "model:[Opus]" }) })).startsWith("Opus/high|"));
});

test("저장소, 브랜치, 워크트리 칸은 OMC 의 옛 표기와 새 표기 모두 같은 모양", () => {
  const line = (git) => firstLine(renderWith({ omc: omcOut().replace(PATH_LINE, `/home/u/proj | ${git}`) }));
  const pairs = [
    ["branch:main", "branch:[main]"],
    ["branch:fix/a-b (wt:my-wt)", "branch:[fix/a-b] wt:[my-wt]"],
    ["repo:o/r | branch:main", "repo:[o/r] | branch:[main]"],
  ];
  for (const [old, now] of pairs) assert.equal(line(now), line(old), now);
  assert.match(line("branch:[main]"), /\|user\|main\|claude/);
  assert.match(line("branch:[fix/a-b] wt:[my-wt]"), /\|user\|fix\/a-b \(wt:my-wt\)\|/);
  assert.match(line("repo:[o/r] | branch:[main]"), /\|repo:o\/r\|user\|main\|/);
});

test("횟수 칸은 에이전트, 툴, 스킬 순서이고 0 인 칸은 없음", () => {
  const counts = (c) => firstLine(renderWith({ omc: omcOut({ counts: c, agents: null }) })).split("|ctx:12%|")[1].split("|/home")[0];
  assert.equal(counts("🔧14 🤖1 ⚡3"), "🤖1|🔧14|⚡3");
  assert.equal(counts("🔧14 ⚡3"), "🔧14|⚡3");
  assert.equal(counts("🔧14"), "🔧14");
  assert.equal(counts("T:14 A:1 S:3"), "A:1|T:14|S:3");
});

test("ctx 는 se 와 횟수 사이에 두고 COMPRESS?, CRITICAL 글자를 뺌", () => {
  const ctxOf = (c) => {
    const out = renderWith({ omc: omcOut({ ctx: c }) });
    assert.match(plain(out).split("\n")[0], /\|se:0\.7h\|ctx:\d+%\|🤖1\|/);
    return out.split("\n")[0].split("\x1b[2m|\x1b[0m").find((s) => plain(s).startsWith("ctx:"));
  };
  assert.equal(ctxOf("ctx:82% COMPRESS?"), "ctx:\x1b[33m82%\x1b[0m");
  assert.equal(ctxOf("ctx:90% CRITICAL"), "ctx:\x1b[38;5;213m90%\x1b[0m");
  assert.equal(ctxOf("ctx:69%"), "ctx:\x1b[32m69%\x1b[0m");
  assert.equal(ctxOf("ctx:70%"), "ctx:\x1b[33m70%\x1b[0m");
  assert.equal(ctxOf("ctx:85%"), "ctx:\x1b[38;5;213m85%\x1b[0m");
  assert.ok(renderWith().includes("wk:\x1b[38;5;213m96%\x1b[0m"), "rates use the same scale");
});

test("ctx 가 없으면 칸도 없음", () => {
  assert.doesNotMatch(firstLine(renderWith({ omc: omcOut({ ctx: null }) })), /ctx:/);
});

// Columns a terminal gives the text: ANSI none, the emoji and CJK here two.
const width = (s) => [...plain(s)].reduce((w, ch) => {
  const c = ch.codePointAt(0);
  return w + (c >= 0x1f300 || c === 0x26a1 || (c >= 0xac00 && c <= 0xd7a3) ? 2 : 1);
}, 0);

test("폭을 받으면 칸 사이에서 접고 말줄임으로 자르지 않음", () => {
  const whole = firstLine(renderWith());
  const out = renderWith({ env: { COLUMNS: "60" } });
  const rows = out.split("\n").filter(Boolean);
  const wrapped = rows.slice(0, rows.length - 1); // the agent line comes last
  assert.ok(wrapped.length > 1, out);
  for (const row of wrapped) {
    const single = !plain(row).includes("|");
    assert.ok(single || width(row) <= 56, `${width(row)} > 56: ${plain(row)}`);
  }
  assert.equal(wrapped.map(plain).join("|"), whole);
  assert.doesNotMatch(out, /…/);
  assert.equal(plain(rows[rows.length - 1]), AGENT_LINE);
});

test("상세 줄은 남기고 OMC 갱신 안내 두 줄은 뺌", () => {
  const lines = plain(renderWith()).split("\n").filter(Boolean);
  assert.deepEqual(lines.slice(1), [AGENT_LINE]);
});

// OMC 5.8.x's payload warning measures the transcript file (about 2.5 to 3 times the request); with PL known the
// wrapper swaps it for one from PL's bytes at PL's colour steps (70%, 85% of 32 MiB).
const OMC_WARN = "[!] payload est ~28 MB / 32 MB - consider /compact soon";
const OMC_CRIT = "\x1b[31m\x1b[1m[!!] payload est ~30 MB / 32 MB - compact may fail; consider new session\x1b[0m";
const MiB = 1024 * 1024;
const belowOf = (out) => plain(out).split("\n").filter(Boolean).slice(1);

test("PL 이 있으면 OMC 의 payload 경고 줄을 빼고, 70% 아래면 경고 줄이 없음", () => {
  for (const omcLine of [OMC_WARN, OMC_CRIT]) {
    const out = renderWith({ omc: omcOut({}, [AGENT_LINE, omcLine, ...HINTS]), payloadBytes: 9.5 * MiB });
    assert.deepEqual(belowOf(out), [AGENT_LINE], omcLine);
  }
});

test("PL 이 70% 이상이면 그 자리에 PL 기준 [!] 경고, 85% 이상이면 [!!]", () => {
  const warn = renderWith({ omc: omcOut({}, [AGENT_LINE, OMC_CRIT, ...HINTS]), payloadBytes: 23.1 * MiB });
  assert.deepEqual(belowOf(warn), [AGENT_LINE, "[!] payload ~23.1 MB / 32 MB - consider /compact soon"]);
  assert.match(warn, /\x1b\[1;33m\[!\] payload ~23\.1 MB/, "노랑");
  const crit = renderWith({ omc: omcOut({}, [OMC_WARN, AGENT_LINE]), payloadBytes: 28 * MiB });
  assert.deepEqual(belowOf(crit), ["[!!] payload ~28.0 MB / 32 MB - compact may fail; consider new session", AGENT_LINE], "OMC 줄이 있던 자리");
  assert.match(crit, /\x1b\[1;38;5;213m\[!!\]/, "분홍");
  const noOmc = renderWith({ omc: omcOut({}, [AGENT_LINE]), payloadBytes: 27.5 * MiB });
  assert.deepEqual(belowOf(noOmc), [AGENT_LINE, "[!!] payload ~27.5 MB / 32 MB - compact may fail; consider new session"], "OMC 줄이 없어도 PL 이 85% 를 넘으면 경고");
});

test("경고 단계는 PL 색과 같은 경계: 69% 없음, 70% [!], 84% [!], 85% [!!]; 상세 줄 가운데 자리에 다시 넣음", () => {
  const at = (pct) => Math.ceil((pct / 100) * 32 * MiB);
  const two = [AGENT_LINE, OMC_WARN, "└─ R review  later  (t2)"];
  const kinds = [69, 70, 84, 85].map((p) => belowOf(renderWith({ omc: omcOut({}, two), payloadBytes: at(p) })));
  assert.deepEqual(kinds[0], [AGENT_LINE, "└─ R review  later  (t2)"]);
  assert.match(kinds[1][1], /^\[!\] payload ~22\.4 MB/);
  assert.match(kinds[2][1], /^\[!\] payload ~26\.9 MB/);
  assert.match(kinds[3][1], /^\[!!\] payload ~27\.2 MB/);
  for (const k of kinds.slice(1)) assert.equal(k.length, 3, "가운데 자리, 줄 수 그대로");
});

// The rows after the agent line (the main line above it may itself be wrapped), with and without colour.
const warningRows = (out) => {
  const rows = out.split("\n").filter(Boolean);
  return rows.slice(rows.map(plain).indexOf(AGENT_LINE) + 1);
};
const WARN_TEXT = "[!] payload ~23.1 MB / 32 MB - consider /compact soon";
const CRIT_TEXT = "[!!] payload ~28.0 MB / 32 MB - compact may fail; consider new session";
const warnAt = (bytes, env) => warningRows(renderWith({ omc: omcOut({}, [AGENT_LINE, OMC_WARN]), payloadBytes: bytes, env }));

test("payload 경고 줄: 넓은 터미널(120)과 폭을 모를 때는 한 줄", () => {
  for (const env of [{ COLUMNS: "120" }, {}]) {
    assert.deepEqual(warnAt(23.1 * MiB, env).map(plain), [WARN_TEXT], JSON.stringify(env));
    assert.deepEqual(warnAt(28 * MiB, env).map(plain), [CRIT_TEXT], JSON.stringify(env));
  }
});

test("payload 경고 줄: 폭을 넘으면 ' - ' 자리에서 나누고, 그래도 넘으면 단어 경계에서 나눔(각 줄 같은 색)", () => {
  const cases = [
    ["60", 28 * MiB, ["[!!] payload ~28.0 MB / 32 MB", "compact may fail; consider new session"], `1;38;5;213`],
    ["60", 23.1 * MiB, [WARN_TEXT], "1;33"],
    ["40", 23.1 * MiB, ["[!] payload ~23.1 MB / 32 MB", "consider /compact soon"], "1;33"],
    ["40", 28 * MiB, ["[!!] payload ~28.0 MB / 32 MB", "compact may fail; consider new", "session"], `1;38;5;213`],
  ];
  for (const [cols, bytes, want, color] of cases) {
    const rows = warnAt(bytes, { COLUMNS: cols });
    assert.deepEqual(rows.map(plain), want, `COLUMNS ${cols}`);
    const max = Number(cols) - 4;
    for (const r of rows) {
      assert.ok(width(r) <= max, `${width(r)} > ${max}: ${plain(r)}`);
      assert.ok(r.startsWith(`\x1b[${color}m`) && r.endsWith("\x1b[0m"), `COLUMNS ${cols} colour: ${JSON.stringify(r)}`);
    }
  }
});

test("PL 이 없으면(payload-mon 꺼짐) OMC 의 payload 경고 줄을 그대로 둠", () => {
  const out = renderWith({ omc: omcOut({}, [AGENT_LINE, OMC_WARN, ...HINTS]) });
  assert.deepEqual(belowOf(out), [AGENT_LINE, OMC_WARN]);
  assert.doesNotMatch(firstLine(out), /PL:/);
});

test("OMC 출력이 없으면 [OMC HUD] no output 한 줄", () => {
  assert.equal(renderWith({ omc: "\n" }), "[OMC HUD] no output\n");
});

test("OMC 줄이 없으면 원문을 그대로 냄", () => {
  assert.equal(renderWith({ omc: "something else\n" }), "something else\n");
});

test("모르는 칸은 흐리게 횟수와 경로 사이에 남음", () => {
  const out = renderWith({ omc: omcOut({ agents: "todo:2/5" }) });
  assert.match(firstLine(out), /\|⚡3\|todo:2\/5\|\/home\/u\/proj\|/);
  assert.ok(out.includes("\x1b[2mtodo:2/5\x1b[0m"));
});

test("payload-mon 블록이 있어도 PL 하나만 나옴", () => {
  const hud = join(root, `pm-${++seq}`, "hud");
  mkdirSync(hud, { recursive: true });
  writeFileSync(join(hud, "omc-hud-custom.mjs"), WRAPPER);
  const source = join(root, `pm-src-${seq}.mjs`);
  writeFileSync(source, FAKE_PAYLOAD);
  const on = turnOn({ hudFile: join(hud, "omc-hud-custom.mjs"), moduleSource: source, settingsFile: join(hud, "none.json") });
  assert.ok(on.ok, on.message);
  assert.ok(readFileSync(join(hud, "omc-hud-custom.mjs"), "utf8").includes("// >>> payload-mon >>>"));
  const line = firstLine(renderWith({ hud, payloadBytes: 9 * 1024 * 1024 }));
  assert.match(line, /\|PL:9\.0M\|se:0\.7h\|/);
  assert.doesNotMatch(line, /payload:/);
});

test("계정은 CLAUDE_CONFIG_DIR 의 .claude.json, 없으면 홈의 .claude.json", () => {
  assert.match(firstLine(renderWith()), /\|user\|main\|/);
  const home = join(root, `home-${++seq}`);
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "home@example.com" } }));
  const line = firstLine(renderWith({ env: { CLAUDE_CONFIG_DIR: null, HOME: home, USERPROFILE: home } }));
  assert.match(line, /\|home\|main\|/);
});

test("모르는 모델 id 에도 effort 를 붙임", () => {
  assert.match(firstLine(renderWith({ omc: omcOut({ model: "Model: claude-x-5" }) })), /^claude-x-5\/high\|/);
});

test("버전 태그 없는 갱신 안내는 claude→<new>", () => {
  const line = firstLine(renderWith({ omc: omcOut({ notice: "[Claude] -> 2.1.302 claude update" }) }));
  assert.match(line, /\|claude→2\.1\.302$/);
});

test("stdin 에 effort 가 없으면 OMC 의 effort 칸에서 가져옴", () => {
  const line = firstLine(renderWith({ omc: omcOut({ effort: "effort:max" }), stdin: {} }));
  assert.match(line, /^Op5\.5\/max\|/);
  assert.doesNotMatch(line, /effort:/);
});

test("래퍼에 절대경로가 없음", () => {
  // A drive letter stands alone: "Model:/" in a regex is not one.
  assert.doesNotMatch(WRAPPER.toString("utf8"), /\/home\/|\/Users\/|(?<![A-Za-z0-9])[A-Za-z]:[\\/]/);
});

// A file link needs a privilege on Windows, so the tests that make one run only where this account can.
const canLinkFiles = (() => {
  const probe = mkdtempSync(join(tmpdir(), "link-probe-"));
  try {
    writeFileSync(join(probe, "a"), "");
    symlinkSync(join(probe, "a"), join(probe, "b"));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
})();
const fileLinks = { skip: !canLinkFiles && "this account cannot make file links" };
const MB9 = 9 * 1024 * 1024;
// real/ holds the wrapper, the loader and payload-mon's copy; link/ holds links to the wrapper and the
// loader, as when a dotfiles setup links both files into hud/.
function linkedLayout() {
  const dir = join(root, `r-${++seq}`);
  const real = layHud(join(dir, "real-root"), { omc: omcOut() });
  writeFileSync(join(real, "payload-mon", "payload-size.mjs"), FAKE_PAYLOAD);
  const link = join(dir, "link");
  mkdirSync(link, { recursive: true });
  for (const f of ["omc-hud-custom.mjs", "omc-hud.mjs"]) symlinkSync(join(real, f), join(link, f));
  return { real, link };
}

test("래퍼 파일만 다른 폴더로 링크해도 링크 옆의 로더로 그림", fileLinks, () => {
  const hud = layHud(join(root, `r-${++seq}`), { omc: omcOut() });
  const dot = join(hud, "..", "dot");
  mkdirSync(dot);
  renameSync(join(hud, "omc-hud-custom.mjs"), join(dot, "omc-hud-custom.mjs"));
  symlinkSync(join(dot, "omc-hud-custom.mjs"), join(hud, "omc-hud-custom.mjs"));
  assert.equal(firstLine(renderWith({ hud })), firstLine(renderWith()));
});

test("--preserve-symlinks-main 이어도 링크가 가리키는 파일 옆의 PL 사본을 씀", fileLinks, () => {
  const { link } = linkedLayout();
  const out = renderWith({ hud: link, payloadBytes: MB9, env: { NODE_OPTIONS: "--preserve-symlinks-main" } });
  assert.match(firstLine(out), /PL:9\.0M/);
});

test("링크 옆에 남은 옛 사본보다 링크가 가리키는 파일 옆의 사본을 씀", fileLinks, () => {
  const { link } = linkedLayout();
  mkdirSync(join(link, "payload-mon"), { recursive: true });
  writeFileSync(join(link, "payload-mon", "payload-size.mjs"), FAKE_PAYLOAD.replace("Number(process.env.PL_BYTES)", "1"));
  assert.match(firstLine(renderWith({ hud: link, payloadBytes: MB9 })), /PL:9\.0M/);
});

test("다른 스크립트가 불러와도 이 파일 옆의 로더를 씀", () => {
  const dir = join(root, `r-${++seq}`);
  const hud = layHud(dir, { omc: omcOut() });
  const outer = join(dir, "outer");
  mkdirSync(outer, { recursive: true });
  writeFileSync(join(outer, "omc-hud.mjs"), 'console.log("DECOY");\n');
  writeFileSync(join(outer, "run.mjs"), `await import(${JSON.stringify(pathToFileURL(join(hud, "omc-hud-custom.mjs")).href)});\n`);
  const r = spawnSync(process.execPath, [join(outer, "run.mjs")], {
    input: JSON.stringify({ effort: { level: "high" } }), env: renderEnv(dir, {}), encoding: "utf8", timeout: 30000,
  });
  assert.doesNotMatch(r.stdout, /DECOY/);
  assert.equal(firstLine(r.stdout), firstLine(renderWith()));
});

// Renders the wrapper at `file` as the test laid it out (no layHud), from `cwd` when given.
function renderAt(file, { stdin = { effort: { level: "high" } }, env = {}, cwd } = {}) {
  const dir = join(root, `r-${++seq}`);
  mkdirSync(dir, { recursive: true });
  const r = spawnSync(process.execPath, [file], {
    input: JSON.stringify(stdin), env: renderEnv(dir, env), encoding: "utf8", timeout: 30000, cwd,
  });
  return r.stdout;
}

test("명령 경로 옆의 omc-hud.mjs 가 폴더면 실제 파일 옆의 로더를 씀", fileLinks, () => {
  const { link } = linkedLayout();
  rmSync(join(link, "omc-hud.mjs"));
  mkdirSync(join(link, "omc-hud.mjs"));
  assert.equal(firstLine(renderAt(join(link, "omc-hud-custom.mjs"))), firstLine(renderWith()));
});

test("다른 스크립트가 링크 경로로 불러와도 설정 폴더 hud 의 로더와 PL 사본을 씀", fileLinks, () => {
  const dir = join(root, `r-${++seq}`);
  const real = join(dir, "real");
  mkdirSync(real, { recursive: true });
  writeFileSync(join(real, "omc-hud-custom.mjs"), WRAPPER);
  const env = renderEnv(dir, {}, MB9);
  const cfgHud = join(env.CLAUDE_CONFIG_DIR, "hud");
  mkdirSync(join(cfgHud, "payload-mon"), { recursive: true });
  writeFileSync(join(cfgHud, "omc-hud.mjs"), FAKE_OMC);
  writeFileSync(join(cfgHud, "omc-out.txt"), omcOut());
  writeFileSync(join(cfgHud, "payload-mon", "payload-size.mjs"), FAKE_PAYLOAD);
  symlinkSync(join(real, "omc-hud-custom.mjs"), join(cfgHud, "omc-hud-custom.mjs"));
  const outer = join(dir, "outer");
  mkdirSync(outer);
  writeFileSync(join(outer, "run.mjs"), `await import(${JSON.stringify(pathToFileURL(join(cfgHud, "omc-hud-custom.mjs")).href)});\n`);
  const r = spawnSync(process.execPath, [join(outer, "run.mjs")], {
    input: JSON.stringify({ effort: { level: "high" }, transcript_path: join(dir, "t.jsonl") }), env, encoding: "utf8", timeout: 30000,
  });
  assert.equal(firstLine(r.stdout), firstLine(renderWith({ payloadBytes: MB9 })));
});

// A project folder holding a config folder named relatively, `rel`, with its own account.
function relativeConfig() {
  const dir = join(root, `r-${++seq}`);
  const hud = layHud(dir, { omc: omcOut() });
  const proj = join(dir, "proj");
  mkdirSync(join(proj, "rel"), { recursive: true });
  writeFileSync(join(proj, "rel", ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "relacct@example.com" } }));
  const elsewhere = join(dir, "elsewhere");
  mkdirSync(elsewhere);
  return { wrapper: join(hud, "omc-hud-custom.mjs"), proj, elsewhere };
}

test("상대경로 CLAUDE_CONFIG_DIR 는 Claude Code 를 시작한 폴더 기준으로 계정을 읽음", () => {
  const { wrapper, proj, elsewhere } = relativeConfig();
  const out = renderAt(wrapper, {
    stdin: { effort: { level: "high" }, workspace: { project_dir: proj } }, env: { CLAUDE_CONFIG_DIR: "rel" }, cwd: elsewhere,
  });
  assert.match(firstLine(out), /relacct/);
});

test("상대경로 CLAUDE_CONFIG_DIR 인데 project_dir 이 없으면 작업 폴더 기준", () => {
  const { wrapper, proj } = relativeConfig();
  assert.match(firstLine(renderAt(wrapper, { env: { CLAUDE_CONFIG_DIR: "rel" }, cwd: proj })), /relacct/);
});

test("상대경로 CLAUDE_CONFIG_DIR 인데 project_dir 도 상대경로면 작업 폴더 기준", () => {
  const { wrapper, proj } = relativeConfig();
  const stdin = { effort: { level: "high" }, workspace: { project_dir: "elsewhere" } };
  assert.match(firstLine(renderAt(wrapper, { stdin, env: { CLAUDE_CONFIG_DIR: "rel" }, cwd: proj })), /relacct/);
});

test("명령 경로와 실제 파일 옆에 로더가 둘 다 있으면 명령 경로 옆 것을 씀", fileLinks, () => {
  const { link } = linkedLayout();
  rmSync(join(link, "omc-hud.mjs"));
  writeFileSync(join(link, "omc-hud.mjs"), FAKE_OMC);
  writeFileSync(join(link, "omc-out.txt"), omcOut().replace(PATH_LINE, "/home/u/linkside | branch:main"));
  assert.match(firstLine(renderAt(join(link, "omc-hud-custom.mjs"))), /\/home\/u\/linkside/);
});

test("사본이 명령 경로 옆에만 있어도 PL 칸이 보임", fileLinks, () => {
  const { real, link } = linkedLayout();
  rmSync(join(real, "payload-mon", "payload-size.mjs"));
  mkdirSync(join(link, "payload-mon"), { recursive: true });
  writeFileSync(join(link, "payload-mon", "payload-size.mjs"), FAKE_PAYLOAD);
  assert.match(firstLine(renderWith({ hud: link, payloadBytes: MB9 })), /PL:9\.0M/);
});

// B1-3: a preload under which the home folder cannot be told, as for an account with no HOME and no entry in
// the account list: os.homedir() throws.
function noHomePreload() {
  const file = join(root, `nohome-${++seq}.mjs`);
  writeFileSync(file, [
    'import os from "node:os";',
    'import { syncBuiltinESMExports } from "node:module";',
    'os.homedir = () => { throw Object.assign(new Error("uv_os_homedir returned ENOENT (test)"), { code: "ENOENT" }); };',
    "syncBuiltinESMExports();",
    "",
  ].join("\n"));
  return `--import=${pathToFileURL(file).href}`;
}

test("홈 폴더를 알 수 없어도 래퍼 옆의 로더로 그리고 계정만 빠짐", () => {
  const line = firstLine(renderWith({ env: { CLAUDE_CONFIG_DIR: null, NODE_OPTIONS: noHomePreload() } }));
  assert.equal(line, firstLine(renderWith()).replace("|user|", "|"));
});

// B1-4: a FIFO where a module is looked for. Opening one waits for a writer, so importing it would keep the
// statusline from ending. Windows cannot make one in a folder.
const fifos = { skip: process.platform === "win32" && "Windows cannot make a FIFO in a folder" };
const mkfifo = (p) => assert.equal(spawnSync("mkfifo", [p]).status, 0, `mkfifo ${p}`);
const renderBounded = (hud, dir, stdin) =>
  spawnSync(process.execPath, [join(hud, "omc-hud-custom.mjs")], {
    input: JSON.stringify(stdin), env: renderEnv(dir, {}), encoding: "utf8", timeout: 15000,
  });

test("PL 사본 자리가 FIFO 뿐이면 기다리지 않고 PL 칸만 뺌", fifos, () => {
  const dir = join(root, `r-${++seq}`);
  const hud = layHud(dir, { omc: omcOut() });
  mkfifo(join(hud, "payload-mon", "payload-size.mjs"));
  const r = renderBounded(hud, dir, { effort: { level: "high" }, transcript_path: join(dir, "t.jsonl") });
  assert.equal(r.status, 0, `ended by ${r.signal ?? r.status}`);
  assert.equal(firstLine(r.stdout), firstLine(renderWith()));
});

test("로더 자리가 FIFO 뿐이면 기다리지 않고 [OMC HUD] 한 줄", fifos, () => {
  const dir = join(root, `r-${++seq}`);
  const hud = layHud(dir, { omc: omcOut() });
  rmSync(join(hud, "omc-hud.mjs"));
  mkfifo(join(hud, "omc-hud.mjs"));
  const r = renderBounded(hud, dir, { effort: { level: "high" } });
  assert.equal(r.status, 0, `ended by ${r.signal ?? r.status}`);
  assert.equal(r.stdout, `[OMC HUD] omc-hud.mjs not found: ${join(hud, "omc-hud.mjs")}\n`);
});

test("로더 자리가 폴더뿐이면 Node 오류 대신 [OMC HUD] 한 줄", () => {
  const dir = join(root, `r-${++seq}`);
  const hud = layHud(dir, { omc: omcOut() });
  rmSync(join(hud, "omc-hud.mjs"));
  mkdirSync(join(hud, "omc-hud.mjs"));
  assert.equal(renderAt(join(hud, "omc-hud-custom.mjs")), `[OMC HUD] omc-hud.mjs not found: ${join(hud, "omc-hud.mjs")}\n`);
});
