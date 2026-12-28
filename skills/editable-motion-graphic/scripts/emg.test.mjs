// test_emg.py 의 시험 하나하나를 node 시험으로 내보낸다. 이름은 `emg: <묶음>.<시험>` 이거나 `emg: <제목> (<묶음>.<시험>)`.
// 기본은 Blender 와 브라우저를 쓰지 않는 묶음(QUICK)만 돌고, 나머지는 `따로 도는 묶음` 이라는 건너뜀으로 보인다.
//   EMG_TEST_ALL=1       Blender, HyperFrames, 브라우저를 쓰는 묶음까지 모두
//   EMG_REQUIRE_TOOLS=1  `도구 없음` 건너뜀을 실패로. 다른 건너뜀은 그대로
//   EMG_TEST_PYTHON      시험을 돌릴 파이썬. 주면 이것만 봄
//   EMG_TEST_ENGINES     Player 묶음의 브라우저. 기본 chromium. 여럿이면 chromium,firefox 처럼 이음
// 실행: node --test [--test-name-pattern="<이름>"] skills/editable-motion-graphic/scripts/emg.test.mjs
import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url), HERE = dirname(SELF);
const QUICK = new Set(["Cli", "Comp", "Fake", "Hyper", "Result", "Smoke"]);
const LIMIT = 1_800_000; // 묶음 하나의 상한. 바쁜 4코어 PC 에서 가장 긴 묶음이 900초를 넘었다
const NO_TOOL = "도구 없음: ";
const all = process.env.EMG_TEST_ALL === "1", strict = process.env.EMG_REQUIRE_TOOLS === "1";

const call = (python, args) => spawnSync(python, ["-B", ...args], { cwd: HERE, encoding: "utf8", timeout: 60_000, windowsHide: true });
const READY = "import sys, numpy, PIL; sys.exit(not (3, 11) <= sys.version_info[:2] <= (3, 15))";
const list = (python) => {
  const done = call(python, ["test_emg.py", "--list"]);
  return done.status === 0 ? done.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line)) : null;
};
// 차례는 scripts/test-fixtures/find-python.mjs 와 같고, EL8 처럼 python3 가 옛것인 PC 를 위해 판이 붙은 이름을 더 본다
const { EMG_TEST_PYTHON, A4P_PYTHON, PYTHON } = process.env;
const names = EMG_TEST_PYTHON ? [EMG_TEST_PYTHON] : [A4P_PYTHON, PYTHON, "python3", "python",
  "python3.15", "python3.14", "python3.13", "python3.12", "python3.11"].filter(Boolean);
const python = names.find((p) => call(p, ["-c", READY]).status === 0) ?? names.find(list);
const rows = python ? list(python) : [];

/** 도구가 없어 돌지 못한 시험. EMG_REQUIRE_TOOLS 면 실패다. */
function lacking(t, name) {
  assert.ok(!strict, `${NO_TOOL}${name} (EMG_REQUIRE_TOOLS=1)`);
  t.skip(NO_TOOL + name);
}

test("emg: 파이썬", (t) => { if (!python) lacking(t, "python"); });

// --test-name-pattern 으로 고른 이름만 파이썬에 넘긴다. 읽지 못하면 모두 돌고 node 가 가린다
const patterns = process.execArgv.filter((a) => a.startsWith("--test-name-pattern=")).map((a) => a.slice(a.indexOf("=") + 1));
const wanted = ({ name }) => !patterns.length || patterns.some((p) => {
  try { return new RegExp(p).test(name); } catch { return true; }
});

const started = new Map();
/** 묶음 하나를 파이썬 하나로 돌린다. 시험 이름마다 결과를 기다릴 약속을 돌려준다. */
function run(group) {
  if (started.has(group)) return started.get(group);
  const whole = rows.filter((r) => r.group === group);
  // 앞 시험의 결과를 이어 고치는 묶음은 고른 시험의 앞까지 함께 돈다
  const mine = whole[0].chained ? whole.slice(0, whole.findLastIndex(wanted) + 1) : whole.filter(wanted);
  const results = new Map(mine.map((r) => [r.name, waiter()]));
  started.set(group, results);
  const args = ["-B", "test_emg.py", "--json", ...(strict ? ["--require-all"] : []), ...mine.map((r) => `${group}.${r.test}`)];
  const child = spawn(python, args, { cwd: HERE, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  child.stderr.setEncoding("utf8").on("data", (text) => { said = (said + text).slice(-4000); });
  createInterface({ input: child.stdout }).on("line", (line) => {
    const row = JSON.parse(line);
    results.get(row.name).resolve(row);
  });
  const end = () => child.kill();
  const timer = setTimeout(end, LIMIT);
  process.once("exit", end);
  child.on("error", (e) => { said += e.message; });
  child.on("close", (code, signal) => {
    clearTimeout(timer);
    process.removeListener("exit", end);
    const why = `묶음 ${group} 이 이 시험을 마치지 못함(종료 ${code ?? signal})\n${said}`;
    for (const r of results.values()) r.resolve({ result: "fail", why });
  });
  return results;
}
function waiter() {
  const out = {};
  out.promise = new Promise((resolve) => { out.resolve = resolve; });
  return out;
}

for (const { group, name } of rows) {
  const skip = all || QUICK.has(group) ? false : "따로 도는 묶음: EMG_TEST_ALL 이 없음";
  test(name, { skip }, async (t) => {
    const row = await run(group).get(name).promise;
    if (row.result === "skip") t.skip(row.why);
    else assert.equal(row.result, "ok", row.why);
  });
}

// ---- SKILL.md 의 틀에 적힌 확인용 서버 ----

test("emg.test: 확인용 서버는 띄운 명령이 끝나도 남고, 적힌 명령으로 꺼짐", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "emg 확인 ")), out = join(root, "out"), state = join(root, "play.json"), page = join(out, "index.html");
  const lines = [...readFileSync(join(HERE, "..", "SKILL.md"), "utf8").matchAll(/^ +node "<S>\/scripts\/(serve\.mjs)"(.*)$/gm)].map(([, file, rest]) =>
    [join(HERE, file), ...rest.match(/"[^"]*"|\S+/g).map((a) => a.replaceAll('"', "").replace("<임시 폴더>", root).replace("<폴더>", root))]);
  assert.equal(lines.length, 2, "띄우는 줄과 끄는 줄");
  // spawnSync 는 명령이 끝나야 돌아오므로, 뒤에 답하는 서버는 그 명령보다 오래 산 것
  const [start, stop] = lines.map((args) => () => spawnSync(process.execPath, args, { encoding: "utf8", timeout: 60_000, windowsHide: true }));
  t.after(() => { stop(); unlinkSync(page); rmdirSync(out); rmdirSync(root); });
  mkdirSync(out);
  writeFileSync(page, "<!doctype html>확인");
  const up = start(), url = /^PREVIEW (http:\S+)$/m.exec(up.stdout)?.[1];
  assert.ok(up.status === 0 && url, up.stdout + up.stderr);
  assert.equal(await (await fetch(url)).text(), "<!doctype html>확인");
  assert.match(stop().stdout, /^STOP stopped$/m);
  await assert.rejects(fetch(url));
  assert.ok(!existsSync(state));
});

// ---- 이 파일의 시험. 자기를 다시 불러 TAP 을 읽는다 ----

/** 이름이 pattern 에 맞는 시험만 돌린다. {code, text, rows: [{ok, name, skip}]} */
function again(pattern, env) {
  const { NODE_TEST_CONTEXT, EMG_TEST_ALL, EMG_REQUIRE_TOOLS, ...rest } = process.env;
  const done = spawnSync(process.execPath, ["--test-reporter=tap", `--test-name-pattern=${pattern}`, SELF],
    { encoding: "utf8", env: { ...rest, EMG_TEST_PYTHON: python, ...env }, timeout: 300_000, windowsHide: true });
  const lines = [...done.stdout.matchAll(/^(ok|not ok) \d+ - (.*?)(?: # SKIP(?: (.*))?)?$/gm)]
    .map(([, state, name, skip]) => ({ ok: state === "ok", name, skip }))
    .filter((r) => !/does not match/.test(r.skip ?? "")); // 옛 Node 는 고르지 않은 이름도 건너뜀으로 적는다
  return { code: done.status, text: done.stdout + done.stderr, rows: lines };
}
const NOWHERE = join(HERE, "no-such-tool");
const ready = python && call(python, ["-c", READY]).status === 0;

test("emg.test: 도구를 가리면 묶음 이름이 건너뜀으로 보임", (t) => {
  if (!ready) return lacking(t, "numpy");
  const got = again("Comp\\.test_i5", { EMG_FFMPEG: NOWHERE });
  assert.equal(got.code, 0, got.text);
  const hidden = got.rows.filter((r) => r.skip?.startsWith(`${NO_TOOL}ffmpeg`)).map((r) => r.name);
  assert.deepEqual(hidden, ["bad_input", "film", "film_alpha", "lost_frames", "one_key_frame", "record_written_twice", "size_limit"].map((n) => `emg: Comp.test_i5_${n}`));
  assert.match(got.text, /^# skipped 7$/m);
});

test("emg.test: 고르지 않은 묶음도 이름이 보임", (t) => {
  if (!python) return lacking(t, "python");
  const got = again("(Blend|Player)\\.test_", {});
  assert.equal(got.code, 0, got.text);
  assert.deepEqual(got.rows.map((r) => r.name), rows.filter((r) => /^(Blend|Player)$/.test(r.group)).map((r) => r.name));
  assert.ok(got.rows.length > 20 && got.rows.every((r) => r.skip?.startsWith("따로 도는 묶음: ")), got.text);
});

test("emg.test: numpy 가 없어도 시험 이름이 모두 보임", (t) => {
  if (!ready) return lacking(t, "numpy");
  const folder = mkdtempSync(join(tmpdir(), "emg-numpy-")), fake = join(folder, "numpy.py");
  t.after(() => { unlinkSync(fake); rmdirSync(folder); });
  writeFileSync(fake, 'raise ModuleNotFoundError("No module named \'numpy\'", name="numpy")\n');
  const got = again("^emg: ", { EMG_TEST_ALL: "1", PYTHONPATH: folder });
  assert.equal(got.code, 0, got.text);
  const [first, ...rest] = got.rows;
  assert.deepEqual([first.name, first.ok, first.skip], ["emg: 파이썬", true, undefined]);
  assert.deepEqual(rest.map((r) => r.name), rows.map((r) => r.name));
  assert.deepEqual([...new Set(rest.map((r) => r.skip))], [`${NO_TOOL}numpy`]);
});

test("emg.test: EMG_REQUIRE_TOOLS 는 도구 부족만 실패로", (t) => {
  if (!ready) return lacking(t, "numpy");
  const lost = again("Comp\\.test_i5_bad_input", { EMG_FFMPEG: NOWHERE, EMG_REQUIRE_TOOLS: "1" });
  assert.notEqual(lost.code, 0, lost.text);
  assert.deepEqual(lost.rows.map((r) => r.ok), [false], lost.text);
  const fine = again("Comp\\.test_sheet|Cli\\.test_cmd_gets", { EMG_REQUIRE_TOOLS: "1" });
  assert.equal(fine.code, 0, fine.text);
  const cmd = fine.rows.find((r) => /test_cmd_gets/.test(r.name));
  if (process.platform !== "win32") assert.match(cmd.skip, /^이 OS 의 시험이 아님: /);
  assert.equal(fine.rows.length, 2, fine.text);
  assert.notEqual(again("^emg: 파이썬$", { EMG_TEST_PYTHON: NOWHERE, EMG_REQUIRE_TOOLS: "1" }).code, 0);
});
