// Tests for ../assets/omc-hud-custom.mjs (the statusline wrapper). Run from the repo root:
// node --test skills/setup-omc-hud/scripts/*.test.mjs
// Each render copies the wrapper into a temp hud/ folder next to a fake omc-hud.mjs that prints a fixed
// OMC output, the way OMC 5.7.4 lays it out (captured from a real render on 2026-10-19).
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import {
  appendFileSync, chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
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
// The env a render runs with: an account file in its own CLAUDE_CONFIG_DIR, its own temp folder, no width,
// and `env` on top (null removes a name).
function renderEnv(dir, env, payloadBytes) {
  const cfg = join(dir, "cfg");
  mkdirSync(cfg, { recursive: true });
  writeFileSync(join(cfg, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "user@example.com" } }));
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(COLUMNS|CLAUDE_CONFIG_DIR)$/i.test(k)));
  const merged = { ...base, CLAUDE_CONFIG_DIR: cfg, TMPDIR: dir, TEMP: dir, TMP: dir, PL_BYTES: String(payloadBytes ?? 0), ...env };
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
    "Op5.5/high|5h:8%/1h23m|wk:96%/1h23m|Fa:0%/1h31m|think|PL:0.5M|se:0.7h|ctx:12%|🤖1|🔧14|⚡3|agents:1|/home/u/proj|user|main",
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
  assert.match(line("branch:[main]"), /\|user\|main$/);
  assert.match(line("branch:[fix/a-b] wt:[my-wt]"), /\|user\|fix\/a-b \(wt:my-wt\)$/);
  assert.match(line("repo:[o/r] | branch:[main]"), /\|repo:o\/r\|user\|main$/);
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
  assert.match(firstLine(renderWith()), /\|user\|main$/);
  const home = join(root, `home-${++seq}`);
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "home@example.com" } }));
  const line = firstLine(renderWith({ env: { CLAUDE_CONFIG_DIR: null, HOME: home, USERPROFILE: home } }));
  assert.match(line, /\|home\|main$/);
});

// The account shown when .claude.json holds `text` (a string as it is, anything else as JSON), "" for none.
function accountOf(text) {
  const cfg = join(root, `acct-${++seq}`);
  mkdirSync(cfg, { recursive: true });
  writeFileSync(join(cfg, ".claude.json"), typeof text === "string" ? text : JSON.stringify(text, null, 2));
  const line = firstLine(renderWith({ env: { CLAUDE_CONFIG_DIR: cfg } }));
  return line.split("|/home/u/proj|")[1].replace(/\|?main$/, "");
}
const OLD_ACCOUNTS = { "uuid-1": { emailAddress: "old.one@example.com" }, "uuid-2": { emailAddress: "now.two@example.com" } };
const NOW = { accountUuid: "uuid-2", emailAddress: "now.two@example.com" };

test("계정은 지금 로그인한 oauthAccount 것: 예전 계정 목록이 앞이나 뒤에 있어도, 안쪽에 같은 이름이 있어도", () => {
  const cases = {
    "목록이 앞": { knownAccounts: OLD_ACCOUNTS, oauthAccount: NOW },
    "목록이 뒤": { oauthAccount: NOW, knownAccounts: OLD_ACCOUNTS },
    "다른 객체 안의 oauthAccount": { projects: { "/p": { oauthAccount: OLD_ACCOUNTS["uuid-1"] } }, oauthAccount: NOW },
    "oauthAccount 안쪽 객체의 emailAddress": { oauthAccount: { organization: { emailAddress: "org@example.com" }, ...NOW } },
    "글 속의 인용": { note: '"oauthAccount": {"emailAddress": "quoted@example.com"}', oauthAccount: NOW },
    "큰 파일": { projects: { "/p": { history: "x".repeat(3 * 1024 * 1024) } }, knownAccounts: OLD_ACCOUNTS, oauthAccount: NOW },
  };
  for (const [name, json] of Object.entries(cases)) assert.equal(accountOf(json), "now.two", name);
  assert.equal(accountOf("\ufeff" + JSON.stringify({ oauthAccount: NOW })), "now.two", "BOM");
});

test("지금 계정을 모르면 다른 계정을 보이지 않고 칸을 뺌", () => {
  const whole = JSON.stringify({ knownAccounts: OLD_ACCOUNTS, oauthAccount: NOW });
  const cases = {
    "oauthAccount 없음": { knownAccounts: OLD_ACCOUNTS },
    "oauthAccount 가 null": { knownAccounts: OLD_ACCOUNTS, oauthAccount: null },
    "emailAddress 없음": { knownAccounts: OLD_ACCOUNTS, oauthAccount: { accountUuid: "uuid-2" } },
    "글이 아님": { oauthAccount: { emailAddress: 7 } },
    "@ 앞이 없음": { oauthAccount: { emailAddress: "@example.com" } },
    "잘린 JSON": whole.slice(0, -1),
    "JSON 아님": "null",
  };
  for (const [name, json] of Object.entries(cases)) assert.equal(accountOf(json), "", name);
});

// ultracode: the records Claude Code 2.1.358 writes to the transcript (measured), as JSON lines.
const row = (r) => JSON.stringify({ parentUuid: "p", isSidechain: false, ...r, sessionId: "s" }) + "\n";
const stdoutRow = (text, over = {}) =>
  row({ type: "user", message: { role: "user", content: `<local-command-stdout>${text}</local-command-stdout>` }, rowSource: "local", ...over });
const U = {
  cmdOn: stdoutRow("Ultracode on (this session only): dynamic workflows on every task. Effort stays high."),
  cmdOff: stdoutRow("Ultracode off. Effort stays high."),
  enter: row({ attachment: { type: "ultra_effort_enter", reminderType: "full" }, type: "attachment", rendered: [{ content: "Ultracode is on" }] }),
  exit: row({ attachment: { type: "ultra_effort_exit" }, type: "attachment", rendered: [{ content: "Ultracode is off" }] }),
  talk: row({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "ok" }] } }),
  effort: stdoutRow("Set effort level to high (saved as your default for new sessions): x"),
  pause: stdoutRow("Set model to `Sonnet 4.5` and saved as your default for new sessions · Ultracode off for this model"),
  model: (name) => stdoutRow(`Set model to \`${name}\` and saved as your default for new sessions`),
  reply: (model) => row({ message: { model, type: "message", role: "assistant", content: [{ type: "text", text: "ok" }] }, type: "assistant" }),
  typed: (text = "hi") => row({ type: "user", message: { role: "user", content: text }, promptSource: "typed", origin: { kind: "human" } }),
  leave: JSON.stringify({ type: "cost-state", sessionId: "s", totalCostUSD: 0, startTime: 1 }) + "\n", // on /exit, /resume, SIGTERM
  compact: row({ parentUuid: null, logicalParentUuid: "p", type: "system", subtype: "compact_boundary", content: "Conversation compacted" }),
  command: row({ type: "user", message: { role: "user", content: "<command-message>x</command-message>\n<command-name>/x</command-name>" } }),
  shell: row({ type: "user", message: { role: "user", content: "<bash-input> ls</bash-input>" }, rowSource: "local" }),
};
const OPUS = { model: { id: "claude-opus-5-5" } };
const SONNET = { model: { id: "claude-sonnet-4-5" } };
// One session: a transcript, a hud/ and the temp folder its renders share. shown() renders it and gives the
// model segment ("Op5.5/high/U").
function session(text, { wrapper = WRAPPER, theme } = {}) {
  const dir = join(root, `u-${++seq}`);
  const hud = layHud(dir, { omc: omcOut() });
  writeFileSync(join(hud, "omc-hud-custom.mjs"), wrapper);
  const file = join(dir, "t.jsonl");
  writeFileSync(file, text);
  const cfg = join(dir, "cfg");
  mkdirSync(cfg);
  if (theme !== undefined) writeFileSync(join(cfg, "settings.json"), typeof theme === "string" ? JSON.stringify({ theme }) : theme.raw);
  const env = { TMPDIR: dir, TEMP: dir, TMP: dir, CLAUDE_CONFIG_DIR: cfg };
  const render = (stdin = {}) =>
    renderWith({ hud, env, stdin: { effort: { level: "high" }, prompt_id: "p-1", transcript_path: file, ...stdin } });
  const cacheDir = () => readdirSync(dir).filter((n) => n.startsWith("omc-hud-ultracode")).map((n) => join(dir, n))[0];
  return { dir, file, env, render, cacheDir, shown: (stdin) => firstLine(render(stdin)).split("|")[0] };
}
const shownFor = (text, stdin) => session(text).shown(stdin);
const ON = "Op5.5/high/U";
const OFF = "Op5.5/high";

test("ultracode: 기록의 마지막 표지로 /U 를 정함", () => {
  assert.equal(shownFor(U.talk + U.cmdOn), ON, "명령으로 켬");
  assert.equal(shownFor(U.enter + U.talk.repeat(3)), ON, "첫 메시지의 켬 표지");
  assert.equal(shownFor(U.cmdOn + U.enter + U.talk + U.cmdOff), OFF, "명령으로 끔");
  assert.equal(shownFor(U.enter + U.exit + U.talk), OFF, "끈 뒤 첫 메시지");
  assert.equal(shownFor(U.cmdOn + U.cmdOff + U.exit + U.cmdOn + U.effort), ON, "껐다 다시 켜고 강도만 바꿈");
  assert.equal(shownFor(U.talk), OFF, "표지 없음");
  assert.equal(shownFor(""), OFF, "빈 기록");
});

// The /effort panel changes both at once (Tab, an arrow key, then Enter or s). The words at the end tell, not the start
// (measured; the last one is with CLAUDE_CODE_EFFORT_LEVEL=low).
test("ultracode: /effort 창에서 강도와 함께 켜고 꺼도 바로 맞음", () => {
  const starts = [
    "Set effort level to medium (saved as your default for new sessions): Balanced approach with standard implementation and testing",
    "Set effort level to high (this session only): Comprehensive implementation with extensive testing and documentation",
    "CLAUDE_CODE_EFFORT_LEVEL=low overrides this session \u2014 clear it and high takes over",
  ];
  for (const start of starts) {
    const [on, off] = ["on", "off"].map((word) => stdoutRow(`${start} \u00b7 Ultracode ${word}`));
    const s = session(opusTurn);
    for (const [i, [text, want]] of [[on, ON], [U.typed() + U.enter + U.talk, ON], [off, OFF], [U.effort, OFF], [on, ON], [stdoutRow(start), ON]].entries()) {
      appendFileSync(s.file, text);
      assert.equal(s.shown(OPUS), want, `${start.slice(0, 40)}: 이어 읽기 ${i}`);
    }
    for (const quoted of [off.replace('"rowSource":"local"', '"promptSource":"typed"'), stdoutRow(`${start} \u00b7 Ultracode off, said the user`)]) {
      assert.equal(shownFor(U.enter + quoted, OPUS), ON, `${start.slice(0, 40)}: 인용`);
    }
  }
  assert.equal(shownFor(U.enter + stdoutRow(`${starts[0]} \u00b7 Effort isn't used on claude-sonnet-4-5`), OPUS), ON, "다른 말이 붙음");
});

test("ultracode: 지원하지 않는 모델로 바꾸면 바로 /U 없음", () => {
  const opus = U.reply("claude-opus-5-5");
  const sonnet = U.reply("claude-sonnet-4-5");
  assert.equal(shownFor(U.cmdOn + U.enter + opus + U.pause, SONNET), OFF, "메시지 전");
  assert.equal(shownFor(U.cmdOn + U.pause, SONNET), OFF, "켠 뒤 메시지 없이 바꿈");
  assert.equal(shownFor(U.enter + U.pause + opus, SONNET), OFF, "바꾸기 전에 시작한 답이 뒤에 남음");
  assert.equal(shownFor(U.enter + U.pause + U.exit + sonnet, SONNET), OFF, "다음 메시지 뒤");
  assert.equal(shownFor(U.cmdOn + U.pause + sonnet, SONNET), OFF, "켠 것을 모델이 받은 적 없으면 끔 표지도 없음");
  assert.equal(shownFor(U.enter + U.pause + U.model("Haiku 4.5"), { model: { id: "claude-haiku-4-5" } }), OFF, "지원하지 않는 다른 모델로 또 바꿈");
});

test("ultracode: 지원하는 모델로 되돌리면 그 모델이 답한 뒤 다시 /U", () => {
  const back = U.enter + U.talk + U.pause + U.model("Opus 5.5");
  const reply = U.reply("claude-opus-5-5");
  assert.equal(shownFor(back, OPUS), OFF, "메시지 전에는 모름");
  assert.equal(shownFor(back + U.typed(), OPUS), OFF, "답이 오기 전에는 모름");
  assert.equal(shownFor(back + U.typed() + reply, OPUS), ON);
  assert.equal(shownFor(back + reply, OPUS), OFF, "바꾸기 전에 시작한 답이 뒤에 남음");
  assert.equal(shownFor(back + U.typed() + U.reply("<synthetic>"), OPUS), OFF, "답 대신 오류");
  assert.equal(shownFor(back + U.typed() + reply + U.pause, SONNET), OFF, "또 바꿈");
  assert.equal(shownFor(back + U.typed() + reply + U.cmdOff, OPUS), OFF, "명령으로 끔");
  assert.equal(shownFor(U.enter + U.pause + U.exit + U.model("Opus 5.5") + U.enter + reply, OPUS), ON, "그 사이 메시지가 있었음");
  assert.equal(shownFor(back + U.typed() + reply.replace('"isSidechain":false', '"isSidechain":true'), OPUS), OFF, "서브에이전트의 답");
  for (const wrapper of [undefined, withChunk(1000)]) {
    const s = session(U.enter + U.talk.repeat(9), { wrapper });
    const steps = [["", ON, OPUS], [U.pause, OFF, SONNET], [U.model("Opus 5.5"), OFF, OPUS], [U.typed(), OFF, OPUS],
      [reply, ON, OPUS], [U.talk, ON, OPUS], [U.exit, OFF, OPUS]];
    for (const [text, want, stdin] of steps) {
      appendFileSync(s.file, text);
      assert.equal(s.shown(stdin), want, `이어 읽기: ${text.slice(0, 200)}`);
    }
  }
});

// Asked for again while already on: no new ultra_effort_enter follows (measured).
const opusTurn = U.typed() + U.reply("claude-opus-5-5");
const sonnetTurn = U.typed() + U.reply("claude-sonnet-4-5");
const toOpus = U.model("Opus 5.5");

test("ultracode: 이미 켜진 채 다시 켜고 메시지를 보냈으면, 모델을 되돌려 답이 온 뒤 다시 /U", () => {
  const again = U.cmdOn + U.typed() + U.enter + U.reply("claude-opus-5-5") + U.cmdOn + opusTurn + U.pause;
  assert.equal(shownFor(again, SONNET), OFF, "지원하지 않는 모델");
  assert.equal(shownFor(again + toOpus, OPUS), OFF, "답이 오기 전");
  assert.equal(shownFor(again + toOpus + opusTurn.repeat(3), OPUS), ON);
  assert.equal(shownFor(again + toOpus + opusTurn + U.pause + toOpus + opusTurn, OPUS), ON, "두 번 바꾸고 되돌림");
  assert.equal(shownFor(again + U.typed() + U.exit + U.reply("claude-sonnet-4-5"), SONNET), OFF, "지원하지 않는 모델의 답");
  assert.equal(shownFor(again + toOpus + opusTurn + U.cmdOff, OPUS), OFF, "명령으로 끔");
  assert.equal(shownFor(U.enter + U.cmdOn + U.pause + toOpus + opusTurn, OPUS), ON, "다시 켠 뒤 메시지 없이 바꿨다 되돌림");
  for (const wrapper of [undefined, withChunk(401)]) {
    const s = session(U.enter + U.cmdOn, { wrapper });
    const steps = [["", ON, OPUS], [opusTurn, ON, OPUS], [U.pause, OFF, SONNET], [toOpus, OFF, OPUS], [opusTurn, ON, OPUS],
      [U.pause, OFF, SONNET], [toOpus + opusTurn, ON, OPUS], [U.cmdOff, OFF, OPUS]];
    for (const [i, [text, want, stdin]] of steps.entries()) {
      appendFileSync(s.file, text);
      assert.equal(s.shown(stdin), want, `이어 읽기 ${i}`);
    }
  }
});

test("ultracode: 다시 켠 뒤 모델이 받은 적 없으면 지원하지 않는 모델의 답에 /U 를 내지 않음", () => {
  const reply = U.reply("claude-opus-5-5");
  const cases = {
    "켠 뒤 메시지 없이 바꿈": U.cmdOn + U.pause,
    "켜기 전에 시작한 답이 뒤에 남음": U.typed() + U.cmdOn + reply + U.pause,
    "메시지에 답이 없었음": U.cmdOn + U.typed() + U.pause,
    "답 대신 오류": U.cmdOn + U.typed() + U.reply("<synthetic>") + U.pause,
    "서브에이전트의 메시지와 답": U.cmdOn + opusTurn.replaceAll('"isSidechain":false', '"isSidechain":true') + U.pause,
    // Measured: the turn between the two pauses was the unsupported model's, so no ultra_effort_exit follows.
    "바꾼 모델에서만 답을 받고 되돌렸다 또 바꿈": U.cmdOn + U.pause + sonnetTurn + toOpus + U.pause,
  };
  for (const [name, text] of Object.entries(cases)) assert.equal(shownFor(text + sonnetTurn, SONNET), OFF, name);
  const s = session(U.cmdOn);
  for (const text of [U.pause, sonnetTurn, toOpus, U.pause, sonnetTurn]) {
    appendFileSync(s.file, text);
    assert.equal(s.shown(SONNET).includes("/U"), false, "이어 읽기");
  }
});

test("ultracode: 되돌린 뒤의 답이 멀리(5MB 이미지 줄 뒤) 있어도 /U", () => {
  const image = U.typed("x".repeat(5 * MiB)); // a line longer than one read
  const reply = U.reply("claude-opus-5-5");
  const shownSoon = (text) => {
    const s = session(text);
    let out = s.shown(OPUS);
    for (let i = 0; i < 20 && out !== ON; i++) out = s.shown(OPUS); // a loaded machine takes more than one render
    return out;
  };
  assert.equal(shownSoon(U.enter + U.pause + toOpus + image + reply), ON);
  assert.equal(shownFor(U.enter + U.pause + toOpus + image, OPUS), OFF, "답이 오기 전");
  assert.equal(shownFor(U.enter + U.pause + image + U.exit + U.reply("claude-sonnet-4-5"), SONNET), OFF, "지원하지 않는 모델");
  assert.equal(shownSoon(U.enter + U.cmdOn + image + reply + U.pause + toOpus + image + reply), ON, "다시 켠 뒤에도 이미지");
});

test("ultracode: 되돌린 뒤의 답을 한 번에 다 못 찾으면 다음 번에 이어서 찾음", () => {
  const wrapper = withChunk(400).replace(/^const ULTRA_BUDGET_MS = .*$/m, "const ULTRA_BUDGET_MS = -1;");
  const s = session(U.enter + U.cmdOn + opusTurn, { wrapper });
  const until = (want, stdin) => {
    const seen = [];
    while (seen.length < 60 && seen.at(-1) !== want) seen.push(s.shown(stdin));
    assert.equal(seen.at(-1), want, seen.join(" "));
    return seen.length;
  };
  until(ON, OPUS);
  appendFileSync(s.file, U.pause + toOpus);
  assert.equal(s.shown(OPUS), OFF);
  appendFileSync(s.file, U.talk.repeat(8) + U.typed("x".repeat(900)) + U.reply("claude-opus-5-5"));
  assert.ok(until(ON, OPUS) > 1, "여러 번에 나눠 읽음");
  assert.equal(s.shown(OPUS), ON, "찾은 뒤에는 그대로");
  appendFileSync(s.file, U.exit);
  assert.equal(s.shown(OPUS), OFF, "끈 뒤");
});

// Claude Code starts a session it opens again with ultracode off. U.leave: it was left, not killed (measured).
test("ultracode: 켜기만 하고 끝낸 세션을 이어 열면 /U 없음", () => {
  for (const [name, left] of [["종료", U.leave.repeat(2)], ["강제 종료", ""]]) {
    const s = session(opusTurn + U.cmdOn);
    assert.equal(s.shown(OPUS), ON, "끝내기 전");
    for (const [i, text] of [left + U.typed(), U.reply("claude-opus-5-5"), opusTurn, U.pause + sonnetTurn].entries()) {
      appendFileSync(s.file, text);
      assert.equal(s.shown(OPUS), OFF, `${name}: 이어 읽기 ${i}`);
    }
    for (const input of [U.typed(), U.command, U.shell]) {
      assert.equal(shownFor(U.cmdOn + left + input + U.reply("claude-opus-5-5"), OPUS), OFF, `${name}: ${input}`);
    }
    assert.equal(shownFor(U.enter + U.exit + U.cmdOn + left + opusTurn, OPUS), OFF, `${name}: 전에 껐다 켬`);
  }
});

test("ultracode: 이어 연 뒤 첫 입력이 명령이어도 옛 /U 를 보이지 않음", () => {
  const before = U.cmdOn + U.typed() + U.enter + U.reply("claude-opus-5-5");
  for (const left of [U.leave, U.leave.repeat(2)]) {
    assert.equal(shownFor(before + left + U.effort, OPUS), OFF);
    const s = session(before);
    for (const [text, want] of [["", ON], [left + U.effort, OFF], [U.typed(), OFF], [U.exit, OFF], [U.reply("claude-opus-5-5"), OFF]]) {
      appendFileSync(s.file, text);
      assert.equal(s.shown(OPUS), want, `이어 읽기: ${text.slice(0, 200)}`);
    }
  }
});

test("ultracode: 이어 연 뒤 다시 켜져 있으면 /U", () => {
  const before = U.typed() + U.enter + U.reply("claude-opus-5-5");
  assert.equal(shownFor(before + U.cmdOn + opusTurn, OPUS), ON, "강제 종료 뒤 다시 켬. 새 켬 표지는 남지 않음");
  assert.equal(shownFor(before + U.leave + U.cmdOn, OPUS), ON, "다시 켠 직후");
  assert.equal(shownFor(before + U.leave + U.cmdOn + opusTurn.repeat(2), OPUS), ON, "다시 켜고 메시지");
  assert.equal(shownFor(before + U.leave + opusTurn, OPUS), ON, "--effort ultracode 로 이어 엶. 끔 표지가 없으면 켜진 것");
  assert.equal(shownFor(before + U.cmdOff + U.cmdOn + opusTurn, OPUS), ON, "이어 열지 않고 껐다 켬");
  assert.equal(shownFor(before + U.leave + U.cmdOn + opusTurn + U.leave + U.typed() + U.exit + U.reply("claude-opus-5-5"), OPUS), OFF, "또 이어 엶");
});

// /compact writes the last ultra_effort_* again, on or not (measured).
test("ultracode: 압축이 다시 남긴 켬 표지는 켠 것이 아님", () => {
  const before = opusTurn + U.enter;
  assert.equal(shownFor(before + U.leave + U.compact + U.enter, OPUS), OFF, "이어 연 뒤 압축");
  assert.equal(shownFor(before + U.pause + U.compact + U.enter, SONNET), OFF, "지원하지 않는 모델에서 압축");
  assert.equal(shownFor(before + U.leave + U.compact + U.enter + U.typed() + U.exit + U.reply("claude-opus-5-5"), OPUS), OFF, "그다음 메시지");
  assert.equal(shownFor(before + U.compact + U.enter, OPUS), ON, "켜진 채 압축");
  assert.equal(shownFor(before + U.leave + U.compact + U.enter + U.typed() + U.exit + U.cmdOn + U.typed() + U.enter, OPUS), ON, "압축 뒤 다시 켬");
  assert.equal(shownFor(U.cmdOn + U.compact + U.leave + U.typed() + U.enter, OPUS), ON, "압축하고 --effort ultracode 로 이어 엶");
});

// /rewind leaves what it takes back in the file; the next record names an earlier one as its parent (measured).
test("ultracode: 되감아 버린 메시지의 표지는 세지 않음", () => {
  const n = (line, uuid, parentUuid) => JSON.stringify({ ...JSON.parse(line), uuid, parentUuid }) + "\n";
  const reply = U.reply("claude-opus-5-5");
  const caveat = row({ type: "user", message: { role: "user", content: "<local-command-caveat>x</local-command-caveat>" }, isMeta: true, rowSource: "harness" });
  const turn = (id, parent, mark = "") => n(U.typed(), id, parent) + (mark && n(mark, `${id}m`, id)) + n(reply, `${id}r`, mark ? `${id}m` : id);
  const before = turn("a", null) + n(U.cmdOn, "on", "ar") + turn("b", "on", U.enter);
  const high = (parent) => n(caveat, "c1", parent) + n(U.effort, "c2", "c1");
  for (const wrapper of [undefined, withChunk(400)]) {
    const shown = (text) => session(text, { wrapper }).shown(OPUS);
    assert.equal(shown(before + high("on")), ON, "되감았을 뿐 아직 켜짐");
    assert.equal(shown(before + high("on") + U.leave + turn("d", "c2") + turn("e", "dr")), OFF, "이어 엶. 끔 표지는 남지 않음");
    assert.equal(shown(before + n(U.shell, "s", "on") + n(reply, "sr", "s") + U.leave + turn("d", "sr")), OFF, "되감고 셸 명령");
    assert.equal(shown(before + high("br") + U.leave + turn("d", "c2")), ON, "되감지 않음. --effort ultracode 로 이어 엶");
    assert.equal(shown(before + turn("c", "br") + turn("d", "br")), ON, "켬 표지 뒤까지만 되감음");
    assert.equal(shown(before + n(U.cmdOff, "o", "br") + turn("c", "o", U.exit) + n(U.cmdOn, "x", "br") + turn("d", "x")), ON, "끔 표지가 있는 메시지를 되감고 다시 켬");
    assert.equal(shown(before + U.leave + n(U.compact.replace('Uuid":"p"', 'Uuid":"on"'), "k", null) + turn("d", "k")), OFF, "되감고 압축");
    assert.equal(shown(before + turn("c", null) + U.leave + turn("d", "cr")), OFF, "첫 메시지 앞까지 되감음");
    assert.equal(shown(before + turn("c", "nowhere") + turn("d", "cr")), ON, "기록에 없는 부모");
  }
});

test("ultracode: prompt_id 가 없으면(이어 연 직후, 옛 Claude Code) /U 없음", () => {
  assert.equal(shownFor(U.enter, { prompt_id: undefined }), OFF);
  assert.equal(shownFor(U.enter, { prompt_id: null }), OFF);
  assert.equal(shownFor(U.enter, { prompt_id: "" }), OFF);
});

test("ultracode: 강도가 없으면 Op5.5/U", () => {
  const s = session(U.enter);
  const out = renderWith({ omc: omcOut({ effort: null }), env: s.env, stdin: { prompt_id: "p", transcript_path: s.file } });
  assert.equal(firstLine(out).split("|")[0], "Op5.5/U");
});

test("ultracode: 인용한 글, 도구 결과, 서브에이전트 레코드, 직접 친 글, 깨진 줄에 속지 않음", () => {
  const stdout = "<local-command-stdout>Ultracode off. Effort stays high.</local-command-stdout>";
  const result = (content) => row({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content }] } });
  const decoys = {
    "도구 결과 속 레코드": result(U.exit + U.cmdOff),
    "도구 결과가 표지 글": result(stdout),
    "도구 원본 사본": row({ type: "user", message: { role: "user", content: [] }, toolUseResult: { type: "ultra_effort_exit", stdout } }),
    "답변 속 글": row({ type: "assistant", message: { role: "assistant", content: stdout }, rowSource: "local" }),
    "사용자가 친 같은 글": stdoutRow("Ultracode off. Effort stays high.", { rowSource: undefined, promptSource: "typed" }),
    "글 가운데의 표지": row({ type: "user", message: { role: "user", content: `see ${stdout}` }, rowSource: "local" }),
    "서브에이전트의 표지": row({ type: "attachment", attachment: { type: "ultra_effort_exit" }, isSidechain: true }),
    "서브에이전트의 명령": stdoutRow("Ultracode off. Effort stays high.", { isSidechain: true }),
    "다른 레코드의 attachment": row({ type: "progress", attachment: { type: "ultra_effort_exit" } }),
    "깨진 줄": U.exit.slice(0, -3) + "\n",
    "객체 아닌 줄": '"ultra_effort_exit"\nnull\n',
    "도구 결과 속 모델 바꿈": result(U.pause),
    "도구 결과가 모델 바꿈 글": result(JSON.parse(U.pause).message.content),
    "사용자가 친 모델 바꿈 글": U.pause.replace('"rowSource":"local"', '"promptSource":"typed"'),
    "다른 명령의 출력": stdoutRow("see: Set model to `Sonnet 4.5` · Ultracode off for this model"),
    "서브에이전트의 모델 바꿈": U.pause.replace('"isSidechain":false', '"isSidechain":true'),
  };
  for (const [name, decoy] of Object.entries(decoys)) {
    assert.equal(shownFor(U.enter + decoy), ON, `${name}: 켬이 그대로`);
    const on = decoy.replaceAll("ultra_effort_exit", "ultra_effort_enter").replaceAll("Ultracode off.", "Ultracode on (this session only): x.");
    assert.equal(shownFor(U.talk + on), OFF, `${name}: 켠 것으로 보지 않음`);
  }
});

test("ultracode: 이어 읽음. 쓰다 만 마지막 줄은 다 쓰인 뒤에 셈", () => {
  const s = session(U.talk + U.cmdOn);
  assert.equal(s.shown(), ON);
  appendFileSync(s.file, U.talk + U.exit.slice(0, 60));
  assert.equal(s.shown(), ON, "반만 쓰인 끔 표지");
  appendFileSync(s.file, U.exit.slice(60));
  assert.equal(s.shown(), OFF);
  appendFileSync(s.file, U.enter);
  assert.equal(s.shown(), ON);
  appendFileSync(s.file, U.exit.slice(0, -1));
  assert.equal(s.shown(), ON, "줄바꿈이 아직 없는 줄");
  appendFileSync(s.file, "\n");
  assert.equal(s.shown(), OFF);
});

test("ultracode: 기록이 줄거나 바뀌면(같은 파일에 다시 씀, 새 파일로 바꿈) 처음부터 다시 봄", () => {
  const s = session(U.talk + U.enter + U.talk);
  assert.equal(s.shown(), ON);
  writeFileSync(s.file, U.talk);
  assert.equal(s.shown(), OFF, "줄어듦");
  writeFileSync(s.file, U.enter + U.talk);
  assert.equal(s.shown(), ON);
  writeFileSync(s.file, U.exit + U.talk.repeat(9));
  assert.equal(s.shown(), OFF, "같은 파일에 더 길게 다시 씀");
  writeFileSync(s.file + ".new", U.enter + U.talk.repeat(20));
  renameSync(s.file + ".new", s.file);
  assert.equal(s.shown(), ON, "새 파일");
  // The same size, the same first and last bytes: only the mark itself tells.
  const same = (a, b, name) => {
    const rest = U.talk.repeat(9);
    const t = session(rest + a + rest);
    assert.equal(t.shown(), ON, name);
    writeFileSync(t.file, rest + b + " ".repeat(a.length - b.length - 1) + "\n" + rest);
    assert.equal(statSync(t.file).size, Buffer.byteLength(rest + a + rest));
    assert.equal(t.shown(), OFF, name);
  };
  same(U.enter, U.exit.trimEnd(), "끔 표지로 바꿔 씀");
  same(U.cmdOn, U.cmdOff.trimEnd(), "끄는 명령으로 바꿔 씀");
});

// The wrapper with a smaller read size, so a few lines already span many reads.
const withChunk = (bytes) => {
  const text = WRAPPER.toString("utf8");
  const small = text.replace(/^const ULTRA_CHUNK = .*$/m, `const ULTRA_CHUNK = ${bytes};`);
  assert.notEqual(small, text);
  return small;
};

test("ultracode: 읽는 조각의 경계가 어디에 와도 같은 답", () => {
  const long = row({ type: "user", message: { role: "user", content: "가".repeat(300) } });
  const longest = Math.max(...[U.enter, U.exit, U.cmdOn, U.cmdOff, U.pause].map((line) => Buffer.byteLength(line)));
  for (const bytes of [longest, longest + 1, 401, 523]) { // a longer line is no mark
    const wrapper = withChunk(bytes);
    assert.equal(session(U.enter + long + U.talk.repeat(3), { wrapper }).shown(), ON, `${bytes}: 켬`);
    assert.equal(session(U.enter + long + U.exit + long, { wrapper }).shown(), OFF, `${bytes}: 끔`);
    const s = session(U.enter + long, { wrapper });
    assert.equal(s.shown(), ON);
    appendFileSync(s.file, long + U.cmdOff + U.talk + U.exit.slice(0, 40));
    assert.equal(s.shown(), OFF, `${bytes}: 이어 읽기`);
  }
  // A message longer than one read, its promptSource before, across and after the end of the first one.
  const wrapper = withChunk(longest);
  const head = U.typed("").indexOf('"promptSource"');
  for (const cut of [-17, -14, -8, -2, 0]) {
    const message = U.typed("x".repeat(longest + cut - head));
    assert.equal(message.indexOf('"promptSource"'), longest + cut);
    const text = U.enter + U.pause + toOpus + message + U.reply("claude-opus-5-5");
    assert.equal(session(text, { wrapper }).shown(OPUS), ON, `${cut}: 긴 메시지`);
  }
});

// What every Buffer the wrapper makes adds up to, written to $ALLOC_LOG when it exits.
const COUNT_BUFFERS = `import { writeFileSync } from "node:fs";
let bytes = 0;
for (const name of ["alloc", "allocUnsafe", "allocUnsafeSlow", "concat"]) {
  const make = Buffer[name];
  Buffer[name] = (...a) => { const b = make.apply(Buffer, a); bytes += b.length; return b; };
}
process.on("exit", () => writeFileSync(process.env.ALLOC_LOG, String(bytes)));
`;

test("ultracode: 표지가 없는 긴 한 줄은 모으지 않고, 버퍼 하나를 다시 써서 읽음", () => {
  const s = session(U.enter);
  appendFileSync(s.file, row({ type: "user", message: { role: "user", content: "x".repeat(40 * MiB) } }) + U.talk);
  const count = join(s.dir, "count.mjs");
  writeFileSync(count, COUNT_BUFFERS);
  const env = { ...s.env, ALLOC_LOG: join(s.dir, "bytes.txt"), NODE_OPTIONS: `--import=${pathToFileURL(count).href}` };
  const render = () => firstLine(renderWith({ hud: join(s.dir, "hud"), env, stdin: { effort: { level: "high" }, prompt_id: "p", transcript_path: s.file } }));
  let out = render();
  const bytes = Number(readFileSync(env.ALLOC_LOG, "utf8"));
  assert.ok(bytes >= 4 * MiB && bytes < 6 * MiB, `버퍼 합계 ${(bytes / MiB).toFixed(1)}MB`);
  for (let i = 0; i < 20 && !out.startsWith(ON); i++) out = render(); // a loaded machine takes more than one render
  assert.ok(out.startsWith(`${ON}|`), out);
});

test("ultracode: 한 번에 다 못 읽으면 모른다고 두고 다음 번에 이어서 찾음", () => {
  const wrapper = withChunk(400).replace(/^const ULTRA_BUDGET_MS = .*$/m, "const ULTRA_BUDGET_MS = -1;");
  const s = session(U.enter + U.talk.repeat(6), { wrapper });
  const seen = [];
  for (let i = 0; i < 12 && seen.at(-1) !== ON; i++) {
    seen.push(s.shown());
    if (i === 1) appendFileSync(s.file, U.talk); // the session goes on meanwhile
  }
  assert.equal(seen[0], OFF);
  assert.equal(seen.at(-1), ON, seen.join(" "));
});

test("ultracode: 100MB 기록도 처음에 한 번만 훑고 다음부터는 덧붙은 곳만 읽음", () => {
  const s = session(U.enter);
  const block = row({ type: "user", message: { role: "user", content: "x".repeat(1024 * 1024 - 200) } }).repeat(4);
  for (let i = 0; i < 25; i++) appendFileSync(s.file, block);
  assert.ok(statSync(s.file).size > 99 * MiB);
  let out = s.shown();
  for (let i = 0; i < 20 && out !== ON; i++) out = s.shown(); // a loaded machine takes more than one render
  assert.equal(out, ON);
  const cache = readdirSync(s.cacheDir()).map((n) => JSON.parse(readFileSync(join(s.cacheDir(), n), "utf8")));
  assert.equal(cache.length, 1);
  assert.equal(cache[0].end, statSync(s.file).size);
  assert.equal(cache[0].on, true);
});

test("ultracode: 캐시 폴더와 파일은 이 계정만 쓰고, 깨진 캐시는 버림", { skip: process.platform === "win32" && "mode bits" }, () => {
  const s = session(U.enter);
  assert.equal(s.shown(), ON);
  const dir = s.cacheDir();
  const file = join(dir, readdirSync(dir)[0]);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(file, "utf8"), /ultra_effort|Ultracode/, "기록의 글은 담지 않음");
  for (const bad of ["{", "null", "[]", '{"v":1}', JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), end: "x", on: false })]) {
    writeFileSync(file, bad);
    assert.equal(s.shown(), ON, bad);
  }
  // One an older wrapper left (its on could stand for less than now).
  const old = session(U.cmdOn + U.leave + opusTurn);
  assert.equal(old.shown(), OFF);
  const oldFile = join(old.cacheDir(), readdirSync(old.cacheDir())[0]);
  const kept = JSON.parse(readFileSync(oldFile, "utf8"));
  writeFileSync(oldFile, JSON.stringify({ ...kept, on: true }));
  assert.equal(old.shown(), ON, "같은 버전의 캐시는 씀");
  writeFileSync(oldFile, JSON.stringify({ ...kept, on: true, v: kept.v - 1 }));
  assert.equal(old.shown(), OFF, "옛 버전의 캐시는 버림");
  // Another account could write here: what it says does not count, and nothing is written.
  const forged = JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), on: false });
  writeFileSync(file, forged);
  assert.equal(s.shown(), OFF, "이 계정의 폴더면 캐시를 씀");
  chmodSync(dir, 0o777);
  assert.equal(s.shown(), ON, "남이 쓸 수 있는 폴더의 캐시는 안 씀");
  assert.equal(readFileSync(file, "utf8"), forged);
});

test("ultracode: 캐시를 바꿔 넣지 못해도 임시 파일을 남기지 않고 맞게 보임", () => {
  const s = session(U.enter);
  assert.equal(s.shown(), ON);
  const [name] = readdirSync(s.cacheDir());
  rmSync(join(s.cacheDir(), name));
  mkdirSync(join(s.cacheDir(), name, "in the way"), { recursive: true }); // renameSync onto it fails
  assert.equal(s.shown(), ON);
  assert.deepEqual(readdirSync(s.cacheDir()), [name]);
});

test("ultracode: 캐시 폴더 자리가 링크면 쓰지 않고, 캐시 없이도 맞게 보임", { skip: process.platform === "win32" && "no uid" }, () => {
  const s = session(U.enter);
  const other = join(s.dir, "other");
  mkdirSync(other, { mode: 0o700 });
  symlinkSync(other, join(s.dir, `omc-hud-ultracode-${process.getuid()}`));
  assert.equal(s.shown(), ON);
  assert.deepEqual(readdirSync(other), []);
});

test("ultracode: 기록을 읽을 수 없어도 나머지 칸은 그대로", () => {
  const s = session(U.enter);
  const whole = firstLine(s.render()).replace("/U", "");
  const paths = { "없는 파일": join(s.dir, "none.jsonl"), 폴더: s.dir, 숫자: 7, 객체: {} };
  for (const [name, p] of Object.entries(paths)) assert.equal(firstLine(s.render({ transcript_path: p })), whole, name);
});

test("ultracode: /U 는 어두운 테마 141, 밝은 테마 93 이고 강도 색은 그대로", () => {
  const colour = (theme) => session(U.enter, { theme }).render().match(/\x1b\[33mhigh\x1b\[0m\x1b\[2m\/\x1b\[0m\x1b\[38;5;(\d+)mU\x1b\[0m\x1b\[2m\|/)?.[1];
  for (const t of [undefined, "dark", "dark-daltonized", "auto", { raw: "{" }, { raw: '{"theme":7}' }]) assert.equal(colour(t), "141", JSON.stringify(t));
  for (const t of ["light", "light-daltonized", "light-ansi"]) assert.equal(colour(t), "93", t);
});

test("ultracode: /U 까지 첫 칸의 폭으로 세고 칸 가운데서 줄을 나누지 않음", () => {
  const s = session(U.enter);
  const rowsAt = (columns) => {
    const env = { ...s.env, COLUMNS: String(columns) };
    const out = renderWith({ env, stdin: { effort: { level: "high" }, prompt_id: "p", transcript_path: s.file } });
    return plain(out).split("\n").filter(Boolean).slice(0, -1);
  };
  const whole = firstLine(s.render());
  const two = whole.split("|").slice(0, 2).join("|"); // "Op5.5/high/U|5h:..."
  assert.equal(rowsAt(two.length + 4)[0], two, "두 칸이 꼭 맞음");
  assert.equal(rowsAt(two.length + 3)[0], ON, "한 글자 모자라면 다음 칸이 내려감");
  assert.equal(rowsAt(two.length + 3).join("|"), whole);
});

test("ultracode: payload-mon 블록과 모듈이 있어도 /U 와 PL 이 함께 나옴", () => {
  const s = session(U.enter);
  const hudFile = join(s.dir, "hud", "omc-hud-custom.mjs");
  const on = turnOn({ hudFile, settingsFile: join(s.dir, "none.json") });
  assert.ok(on.ok, on.message);
  assert.match(firstLine(s.render()), /^Op5\.5\/high\/U\|.*\|PL:0\.0M\|/);
});

test("모르는 모델 id 에도 effort 를 붙임", () => {
  assert.match(firstLine(renderWith({ omc: omcOut({ model: "Model: claude-x-5" }) })), /^claude-x-5\/high\|/);
});

test("Claude Code 갱신 안내는 어느 자리에도 없음: 버전 태그가 없어도, 빈칸이 NBSP 여도(safeMode 끔)", () => {
  const nbsp = (s) => s.replace(/ /g, "\u00a0");
  const cases = [omcOut(), omcOut({ notice: "[Claude] -> 2.1.302 claude update" }), nbsp(omcOut())];
  for (const omc of cases) {
    const out = plain(renderWith({ omc }));
    assert.doesNotMatch(out, /claude|2\.1\.30|paste|→/i, out);
    assert.match(out, /E\sExplore/, "상세 줄은 남음");
  }
});

test("OMC 표시가 없어 원문을 그대로 낼 때도 갱신 안내만 뺌", () => {
  const omc = [
    "/home/u/proj | branch:main",
    "\x1b[1m[Claude#2.1.300] -> 2.1.302 claude update\x1b[22m\x1b[2m | \x1b[0mModel: Opus 5.5\x1b[2m | \x1b[0mctx:12%",
    AGENT_LINE, ...HINTS, "",
  ].join("\n");
  const out = renderWith({ omc });
  assert.deepEqual(plain(out).split("\n"), ["/home/u/proj | branch:main", " Model: Opus 5.5 | ctx:12%", AGENT_LINE, ""]);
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

test("계정 파일, 설정 파일, 기록 자리가 FIFO 여도 기다리지 않고 그 칸만 뺌", fifos, () => {
  const s = session(U.enter);
  rmSync(s.file);
  mkfifo(s.file);
  const cfg = join(s.dir, "fifo-cfg");
  mkdirSync(cfg);
  for (const f of [".claude.json", "settings.json"]) mkfifo(join(cfg, f));
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [join(s.dir, "hud", "omc-hud-custom.mjs")], {
    input: JSON.stringify({ effort: { level: "high" }, prompt_id: "p", transcript_path: s.file }),
    env: { ...process.env, ...s.env, CLAUDE_CONFIG_DIR: cfg }, encoding: "utf8", timeout: 15000,
  });
  assert.equal(r.status, 0, `ended by ${r.signal ?? r.status} after ${Date.now() - t0} ms`);
  assert.match(firstLine(r.stdout), /^Op5\.5\/high\|.*\|\/home\/u\/proj\|main$/);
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
