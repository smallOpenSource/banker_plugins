// review-stop.mjs: motion-graphic-make 가 계획 승인이나 검토 페이지를 건너뛰고 끝내는 것을 막는 Stop 훅
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { decide, run } from "./review-stop.mjs";

const here = dirname(fileURLToPath(import.meta.url)), tmp = realpathSync(mkdtempSync(join(tmpdir(), "review stop 시험-")));
after(() => rmSync(tmp, { recursive: true, force: true }));

// ---------- 기록 만들기(Claude Code 2.1.358 의 세션 기록에서 본 꼴) ----------
let n = 0;
const T0 = new Date(Date.now() - 60_000).toISOString();
const word = (content, more = {}) => ({ type: "user", timestamp: T0, cwd: tmp, message: { role: "user", content }, ...more });
const typed = (name, args) => word(`<command-message>banker:${name}</command-message>\n<command-name>/banker:${name}</command-name>\n<command-args>${args}</command-args>`);
function tool(input, out = "ok", name = "Bash", cwd = tmp) {
  const id = `toolu_${(n += 1)}`;
  return [{ type: "assistant", cwd, message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }, { type: "user", cwd, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: out }] } }];
}
const fed = (got) => ({ ...word(`Stop hook feedback:\n${got.reason}`), isMeta: true });
const lines = (items) => items.flat(3).map((x) => JSON.stringify(x)).join("\n") + "\n";
const stop = (answer, items, more = {}, env = {}) => decide({ hook_event_name: "Stop", stop_hook_active: false, transcript_path: "x", last_assistant_message: answer, ...more }, { env, read: () => lines(items) });

const CALLED = typed("motion-graphic-make", "7월 120억, 8월 150억, 9월 210억 매출 막대가 차례로 자라는 6초 차트. 글꼴과 색은 알아서 정하고, 소리는 없어도 돼");
const PLAN_OK = word("계획 좋아. 그대로 만들어서 스냅숏까지 보여 줘"), ALL_OK = word("스냅숏 다 봤어. 모두 승인. 이제 렌더해");

/** hyperframes 를 직접 불러 남은 프로젝트. 검토의 기록은 없음. */
function project({ stills = true, render = false } = {}) {
  const dir = join(tmp, `motion ${(n += 1)}`, "revenue-bars"), shots = join(dir, ".hyperframes", "artifacts", "snapshots", "r1");
  mkdirSync(stills ? shots : join(dir, ".hyperframes"), { recursive: true });
  writeFileSync(join(dir, "index.html"), "<p>막대</p>");
  if (stills) writeFileSync(join(shots, "frame-00-at-0.5s.png"), "그림");
  if (render) {
    mkdirSync(join(dir, "renders"));
    writeFileSync(join(dir, "renders", "a.mp4"), "영상");
    writeFileSync(join(dir, ".hyperframes", "render-outputs.json"), '{"version":1,"paths":["renders/a.mp4"]}');
  }
  return dir;
}
const snapshot = (dir) => tool({ command: `cd "${dir}" && npx --no-install hyperframes snapshot --at 0.5` });

test("계획 승인 없이 만들고 끝내면 한 번 막고, 만든 것은 초안으로 두고 계획부터 보이게 함", async () => {
  const dir = project(), turn = [CALLED, snapshot(dir)], answer = "컴포지션을 만들었습니다. 요청에 장면과 수치가 충분히 있어서 바로 만들었습니다.";
  const got = await stop(answer, turn);
  assert.equal(got?.decision, "block");
  assert.match(got.reason, /요청이 자세한 것은 계획 승인이 아닙니다[^]*초안으로 두고[^]*\[지금 할 일\] 계획 승인: [^\n]*"전할 메시지:"/);
  assert.equal(await stop(answer, [...turn, fed(got)], { stop_hook_active: true }), null, "한 번만");
  assert.equal(await stop(answer, [typed("motion-graphic-make", "막대 차트. 묻지 말고 만들어 줘"), tool({ command: "npx hyperframes doctor" })]), null);
  const asked = tool({ questions: [] }, '"이 계획으로 만들까요?"="네"', "AskUserQuestion");
  assert.doesNotMatch((await stop(answer, [CALLED, asked, snapshot(dir)])).reason, /계획을 승인받지 않고/, "물어서 답을 받음");
});

test("계획에 전할 메시지나 승인 뒤의 명령이 없으면 한 번에 말하고 한 번만 막음. 다 있거나 계획이 아닌 답은 둠", async () => {
  const plan = "## 계획 (승인 대기)\n| 길이 | 6.0초 |\n| 제목 | 월별 매출 |\n이 계획대로 build 해도 될지 승인해 주세요.", turn = [CALLED, tool({ command: "npx hyperframes doctor" })];
  const got = await stop(plan, turn);
  const command = got?.reason.match(/node "([^"]*gate\.mjs)" snapshot/)?.[1];
  assert.match(got.reason, /빠진 행이 있습니다[^]*- 첫 행: "전할 메시지: <한 문장>"[^]*- 승인을 청하는 말 바로 앞의 행: "승인 뒤: /);
  assert.equal(command, join(here, "gate.mjs"));
  assert.equal(await stop(plan, [...turn, fed(got)], { stop_hook_active: true }), null);
  const message = "전할 메시지: 매출이 석 달 이어 늘었다", after = (S) => `승인 뒤: 정지 화면을 보여 드립니다. 명령: node "${S}/references/gate.mjs" snapshot "/w/chart" --at 0.5,2`;
  for (const S of ["/opt/a b/motion-graphic-make", "C:/Users/a/motion-graphic-make"]) assert.equal(await stop(`${message}\n${plan}\n${after(S)}`, turn), null);
  assert.match((await stop(`${plan}\n${after("/opt/s")}`, turn)).reason, /- 첫 행: (?![^]*- 승인을 청하는)/);
  for (const rest of ["", after("<S>")]) assert.match((await stop(`${message}\n${plan}\n${rest}`, turn)).reason, /넣습니다\.\n- 승인을 청하는 말 바로 앞의 행/, "경로를 풀지 않은 것도 빠진 것");
  assert.equal(await stop("hyperframes 가 없습니다. 설치부터 할까요?", turn), null);
});

test("그림의 경로만 말로 보이고 끝내면 검토 페이지에 올릴 명령과 next 를 줌. 한 턴에 세 번, 같은 할 일로 모두 세 번까지", async () => {
  const dir = project(), before = [CALLED, tool({ command: "npx hyperframes doctor" }), PLAN_OK, snapshot(dir)], answer = "스냅숏: .hyperframes/artifacts/snapshots/r1/frame-00-at-0.5s.png";
  const got = await stop(answer, before);
  assert.equal(got?.decision, "block");
  const at = (name) => `gate.mjs" ${name} "${dir}"`;
  assert.ok(got.reason.includes(at("open")) && got.reason.includes(at("next")), got.reason);
  assert.match(got.reason, /검토 페이지를 대신하지 않습니다[^]*\[지금 할 일\] 검토 페이지에 올리지 않은 정지 화면이 있습니다[^]*--no-page/);
  const twice = [...before, fed(got), fed(got)];
  assert.ok(await stop(answer, twice, { stop_hook_active: true }));
  assert.equal(await stop(answer, [...twice, fed(got)], { stop_hook_active: true }), null);
  assert.equal(await stop(answer, [...twice, fed(got), word("색은 왜 이래"), snapshot(dir)]), null, "뒤 턴에서도 같은 할 일은 세 번까지");
  assert.equal(await stop(answer, before, { stop_hook_active: true }), null, "막은 기록을 셀 수 없음");
});

test("gate.mjs 를 거치지 않고 렌더하고 끝내면 막음. 그림을 지운 뒤에도 앎", async () => {
  const dir = project({ render: true });
  const rendered = [CALLED, PLAN_OK, snapshot(dir), ALL_OK, tool({ command: "npx --no-install hyperframes render --output renders/a.mp4" }, "ok", "Bash", dir)];
  assert.match((await stop("렌더가 끝났습니다.", rendered)).reason, /\[지금 할 일\] 검토 페이지에 올리지 않은 정지 화면/);
  const bare = project({ stills: false, render: true });
  const last = [CALLED, PLAN_OK, snapshot(bare), word("렌더한 것도 봤어. 승인. 마무리해 줘"), tool({ command: `ffprobe "${join(bare, "renders", "a.mp4")}"` })];
  assert.match((await stop("마쳤습니다. 미리보기 서버는 켠 적이 없습니다.", last)).reason, /\[지금 할 일\] 검토받은 정지 화면이 없습니다/);
});

test("승인된 정지 화면을 렌더가 지웠으면 막지 않고, 승인한 뒤에 컴포지션이 바뀌었으면 막음", async () => {
  const dir = project({ stills: false, render: true }), file = ".hyperframes/artifacts/snapshots/r1/frame-00-at-0.5s.png", at = new Date(Date.now() + 1000).toISOString();
  const scene = (id, f) => ({ id, label: id, takes: [{ file: f, take: 1, prompt: "막대" }] }), ok = (id, chosen) => ({ scenes: [{ id, verdict: "approve", chosen, at }] });
  writeFileSync(join(dir, "curate-input.json"), JSON.stringify({ stage: "render", scenes: [scene("render", "renders/a.mp4")], snapshotScenes: [scene("0.5s", file)] }));
  writeFileSync(join(dir, "decisions.json"), JSON.stringify({ snapshots: ok("0.5s", file), render: ok("render", "renders/a.mp4") }));
  const turn = [CALLED, PLAN_OK, snapshot(dir), ALL_OK, tool({ command: `node gate.mjs next "${dir}"` })];
  assert.equal(await stop("마쳤습니다", turn), null);
  const later = Date.now() / 1000 + 60;
  utimesSync(join(dir, "index.html"), later, later);
  assert.match((await stop("마쳤습니다", turn)).reason, /\[지금 할 일\] 정지 화면을 승인한 뒤에 컴포지션이 바뀌었습니다/);
});

test("막지 않음: 사용자의 판정을 기다림, 페이지를 원하지 않는다고 적음, 아직 만든 것이 없음, 앞서 있던 프로젝트", async () => {
  const dir = project(), turn = [CALLED, PLAN_OK, snapshot(dir)];
  const file = ".hyperframes/artifacts/snapshots/r1/frame-00-at-0.5s.png";
  writeFileSync(join(dir, "curate-input.json"), JSON.stringify({ stage: "snapshots", noPage: "브라우저 없음", scenes: [{ id: "0.5s", label: "0.5초", takes: [{ file, take: 1, prompt: "막대" }] }] }));
  assert.equal(await stop("그림의 경로입니다", turn), null);
  const empty = project({ stills: false });
  assert.equal(await stop("check 의 오류를 고치지 못했습니다", [CALLED, PLAN_OK, tool({ command: `npx hyperframes check "${empty}"` })]), null);
  const later = { timestamp: new Date(Date.now() + 60_000).toISOString() };
  assert.equal(await stop("끝", [{ ...CALLED, ...later }, PLAN_OK, snapshot(project())]), null);
});

test("막지 않음: 하위 에이전트, 뒤에서 도는 일, 예약, 그만두라는 말, 다른 스킬의 차례, 다른 일을 한 턴, 끔, 스킬을 부르지 않음", async () => {
  const dir = project(), turn = [CALLED, PLAN_OK, snapshot(dir)];
  assert.ok(await stop("끝", turn));
  for (const more of [{ agent_id: "a1" }, { background_tasks: [{ status: "running" }] }, { session_crons: [{}] }, { transcript_path: "" }, { last_assistant_message: null }]) assert.equal(await stop("끝", turn, more), null, JSON.stringify(more));
  assert.equal(await stop("끝", turn, {}, { BANKER_NO_REVIEW_CONTINUE: "1" }), null);
  assert.equal(await stop("멈췄습니다", [...turn, word("그만해"), snapshot(dir)]), null);
  assert.equal(await stop("끝", [...turn, typed("wide-pptx", "슬라이드"), snapshot(dir)]), null);
  assert.equal(await stop("설명", [...turn, word("expo.out 이 뭐야?"), tool({ command: "ls /" })]), null);
  assert.equal(await stop("끝", [word("차트 만들어 줘"), PLAN_OK, snapshot(dir)]), null);
});

test("프로젝트를 찾음: 옮겨 간 폴더, cd 뒤의 상대 경로, 변수에 넣은 경로", async () => {
  const dir = project(), up = dirname(dir);
  for (const call of [tool({ command: "npx hyperframes snapshot --at 0.5" }, "ok", "Bash", dir), tool({ command: `cd '${up}' && npx hyperframes snapshot revenue-bars` }), tool({ command: `P="${dir}"; npx hyperframes snapshot "$P"` })]) {
    assert.ok((await stop("끝", [CALLED, PLAN_OK, call]))?.reason.includes(`open "${dir}"`), JSON.stringify(call[0].message.content[0].input));
  }
});

test("SKILL.md 의 앞머리가 이 훅을 부르고, 실제 명령은 늘 종료 0 에 ASCII JSON 한 줄이나 빈 출력", async () => {
  const head = readFileSync(join(here, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n").split("\n---\n")[0];
  assert.ok(head.includes(`\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: 'node "\${CLAUDE_PLUGIN_ROOT}/hooks/run.cjs" "\${CLAUDE_PLUGIN_ROOT}/skills/motion-graphic-make/references/review-stop.mjs"'\n          timeout: 20`));
  const dir = project(), transcript = join(tmp, "기록.jsonl");
  writeFileSync(transcript, lines([CALLED, PLAN_OK, snapshot(dir)]));
  const { BANKER_NO_REVIEW_CONTINUE: _, ...env } = process.env;
  const hook = (input) => spawnSync(process.execPath, [join(here, "..", "..", "..", "hooks", "run.cjs"), join(here, "review-stop.mjs")], { input, encoding: "utf8", env });
  const got = hook(JSON.stringify({ transcript_path: transcript, last_assistant_message: "끝" }));
  assert.equal(got.status, 0);
  assert.match(got.stdout, /^[\x20-\x7e]+\n$/);
  assert.ok(JSON.parse(got.stdout).reason.includes(dir));
  for (const input of ["", "{", JSON.stringify({ transcript_path: join(tmp, "없음"), last_assistant_message: "끝" })]) assert.deepEqual([hook(input).status, hook(input).stdout, await run(input)], [0, "", ""], input);
});

test("hooks 폴더가 없는 사본(Codex 에 따로 깐 스킬)에서는 조용히 끝남", () => {
  const alone = join(tmp, "banker-motion-graphic-make", "references");
  mkdirSync(alone, { recursive: true });
  for (const f of ["review-stop.mjs", "gate.mjs", "curate.mjs", "preview-lib.mjs"]) copyFileSync(join(here, f), join(alone, f));
  const got = spawnSync(process.execPath, [join(alone, "review-stop.mjs")], { input: "{}", encoding: "utf8" });
  assert.deepEqual([got.status, got.stdout, got.stderr], [0, "", ""]);
});
