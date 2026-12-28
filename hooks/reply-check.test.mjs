// reply-check.mjs: 스크립트가 낸 "보낼 글" 이 마지막 답에 없으면 한 번 막는 Stop 훅
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { decide, replyIn, replyOf, run } from "./reply-check.mjs";

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), "reply-check-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

const SENT = "완성본 보고\n완성본: C:\\영상\\out\\a-1.mp4\n- down: 4.00초 ~ 6.96초\n끝까지 직접 봐 주십시오.";
const printed = (text) => `알림 하나\n[보낼 글]\n${text}\n[보낼 글 끝]\n{"code":0,"next":"[보낼 글] 과 [보낼 글 끝] 사이를 보냄"}`;

// ---------- 기록 만들기(Claude Code 2.1.358 의 꼴) ----------
let n = 0;
const word = (text, more = {}) => ({ type: "user", message: { role: "user", content: text }, ...more });
/** 도구 하나를 부르고 받은 두 줄 */
function tool(input, out, name = "Bash", more = {}) {
  const id = `toolu_${(n += 1)}`;
  return [{ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] }, ...more }, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: out }] }, ...more }];
}
const merge = (text = SENT, command = 'node "/플러그인/references/vbg.mjs" merge --dir dot') => tool({ command }, printed(text));
const lines = (...items) => items.flat(3).map((x) => JSON.stringify(x)).join("\n") + "\n";
const verdict = (answer, items, more = {}) => decide({ hook_event_name: "Stop", stop_hook_active: false, transcript_path: "x", last_assistant_message: answer, ...more }, "vbg.mjs", () => lines(...items));
const ASK = word("합쳐 줘");

test("막음: 이번 턴에 낸 글이 마지막 답에 없으면 그 글 전체를 이유에 넣음", () => {
  for (const answer of ["완성본을 만들었습니다. 움직임은 자연스러웠습니다.", "", SENT.replace("6.96초", "6.9초"), SENT.split("\n").slice(0, 3).join("\n")]) {
    const got = verdict(answer, [ASK, merge()]);
    assert.equal(got?.decision, "block", answer);
    assert.ok(got.reason.endsWith(`\n\n[보낼 글]\n${SENT}\n[보낼 글 끝]`), got.reason);
    assert.match(got.reason, /글자 그대로 마지막 답으로 보내고[^\n]*더할 말은 그 아래에/);
  }
  const twice = verdict("다시 만들었습니다", [ASK, merge("첫 글"), merge("둘째 글")]);
  assert.ok(twice.reason.includes("둘째 글") && !twice.reason.includes("첫 글"), "마지막에 낸 것");
});

test("막음: 글을 낸 뒤 같은 스크립트의 다른 명령, 스킬 글과 훅의 말, 대화 요약, 뒤에서 끝난 일의 알림이 와도 그대로 봄", () => {
  const between = [tool({ command: "node vbg.mjs serve --dir dot --stop" }, '{"code":0}'), word([{ type: "text", text: "Base directory for this skill" }], { isMeta: true }), word("지금까지의 요약", { isCompactSummary: true }),
    { type: "attachment", attachment: { type: "queued_command", commandMode: "task-notification", prompt: "<task-notification>" } }];
  for (const x of between) assert.equal(verdict("끝", [ASK, merge(), x])?.decision, "block", JSON.stringify(x));
});

test("막음: Windows 의 경로와 줄바꿈, 변수로 부른 명령, PowerShell, 뒤에서 돈 명령의 결과", () => {
  const win = [tool({ command: 'node "C:\\Users\\홍 길동\\.claude\\plugins\\references\\vbg.mjs" merge --dir "D:\\내 영상"' }, printed(SENT).replace(/\n/g, "\r\n"), "PowerShell")];
  assert.equal(verdict("끝", [ASK, win])?.decision, "block");
  assert.equal(verdict(SENT, [ASK, win]), null);
  assert.equal(verdict("끝", [ASK, merge(SENT, "V=/a/vbg.mjs; node $V merge --dir dot")])?.decision, "block");
  const later = (out) => [tool({ command: "node vbg.mjs merge --dir dot" }, "Command running in background with ID: b1x2. Output is being written to: /tmp/tasks/b1x2.output"), word("<task-notification>"), out];
  const numbered = printed(SENT).split("\n").map((l, i) => `${i + 1}\t${l}`).join("\n");
  const asRead = verdict("끝", [ASK, ...later(tool({ file_path: "/tmp/tasks/b1x2.output" }, numbered, "Read"))]);
  assert.ok(asRead?.reason.includes(`\n${SENT}\n`), "줄 번호를 뗌");
  assert.equal(verdict("끝", [ASK, ...later(tool({ task_id: "b1x2" }, [{ type: "text", text: printed(SENT) }], "TaskOutput"))])?.decision, "block");
});

test("막지 않음: 답에 글이 있음. 빈칸, 줄바꿈, 인용 표시, 한글의 조합 방식의 차이는 같은 것으로 봄", () => {
  const same = [SENT, `머리말\n\n${SENT}\n\n주소: http://127.0.0.1:1`, `\n  ${SENT.replace(/\n/g, "  \r\n\r\n")}  `, SENT.split("\n").map((l) => `> ${l}`).join("\n"), SENT.normalize("NFD")];
  for (const answer of same) assert.equal(verdict(answer, [ASK, merge()]), null, answer);
  assert.equal(verdict(SENT, [ASK, merge(SENT.normalize("NFD"))]), null, "macOS 의 파일 이름");
});

test("막지 않음: 이미 막은 뒤, 하위 에이전트, 사용자의 새 말 뒤, 거둔 글, 다른 스크립트의 글, 글이 없는 턴", () => {
  assert.equal(verdict("끝", [ASK, merge()], { stop_hook_active: true }), null);
  assert.equal(verdict("끝", [ASK, merge()], { agent_id: "a1" }), null);
  assert.equal(verdict("왜냐하면", [ASK, merge(), word("왜 잘랐나")]), null);
  assert.equal(verdict("왜냐하면", [ASK, merge(), word([{ type: "text", text: "왜 잘랐나" }])]), null);
  assert.equal(verdict("네", [ASK, merge(), { type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: "멈춰" } }]), null, "도는 동안 넣은 말");
  assert.equal(verdict("걸림이 있습니다", [ASK, merge(), tool({ command: "node vbg.mjs merge --dir dot" }, "[보낼 글 없음]\n{\"code\":1}")]), null);
  assert.equal(verdict("끝", [ASK, merge(SENT, "node other.mjs report")]), null);
  assert.equal(verdict("끝", [ASK, tool({ command: "node vbg.mjs merge" }, printed(SENT), "Bash", { isSidechain: true })]), null, "하위 에이전트의 줄");
  assert.equal(verdict("끝", [ASK, tool({ command: "cat merge.md vbg.mjs" }, "끝나면 `[보낼 글]` 과 `[보낼 글 끝]` 이 나온다")]), null, "문서의 표지는 줄 하나가 아님");
  assert.equal(verdict("끝", [ASK]), null);
});

test("표지를 읽음: 짝이 없으면 정하지 않고, 거둔 뒤에 다시 내면 뒤의 것", () => {
  assert.deepEqual(["[보낼 글]\n가", "가\n[보낼 글 끝]", "없음"].map(replyIn), [null, null, null]);
  assert.equal(replyIn("[보낼 글 없음]"), "");
  assert.equal(replyIn("[보낼 글 없음]\n[보낼 글]\n나\n다\n[보낼 글 끝]"), "나\n다");
  assert.equal(replyOf(`{"type":"us\n${lines(ASK, merge())}{"type":"assis`, "vbg.mjs"), SENT, "잘린 줄은 건너뜀");
});

test("실제 명령: 늘 종료 0. 막을 때만 ASCII JSON 한 줄, 기록이나 입력을 읽지 못하면 아무것도 내지 않음. 빈칸과 한글이 든 경로도 됨", () => {
  const dir = join(tmp, "내 기록 폴더"), file = join(dir, "a.jsonl"), empty = join(dir, "없음.jsonl");
  mkdirSync(dir);
  writeFileSync(file, lines(ASK, merge()));
  const input = (more) => JSON.stringify({ transcript_path: file, last_assistant_message: "끝", ...more });
  const call = (raw, ...args) => { const r = spawnSync(process.execPath, [join(here, "run.cjs"), join(here, "reply-check.mjs"), ...args], { input: raw, encoding: "utf8" }); assert.deepEqual([r.status, r.stderr], [0, ""]); return r.stdout; };
  const out = call(input(), "vbg.mjs");
  assert.match(out, /^[\x20-\x7e]+\n$/);
  assert.ok(JSON.parse(out).reason.includes(SENT));
  assert.ok(call(`\uFEFF${input()}`, "vbg.mjs"), "PowerShell 이 붙인 BOM");
  for (const raw of [input({ last_assistant_message: SENT }), input({ transcript_path: empty }), input({ transcript_path: null }), input({ last_assistant_message: undefined }), "", "{", "null"]) assert.equal(call(raw, "vbg.mjs"), "", raw);
  assert.equal(call(input()), "", "스크립트 이름 없이 부름");
  assert.equal(run("vbg.mjs", input(), () => { throw new Error("읽지 못함"); }), "");
});
