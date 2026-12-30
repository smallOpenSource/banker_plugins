// reply-check.mjs: 스크립트가 낸 "보낼 글" 이 마지막 답에 없으면 한 번 막는 Stop 훅
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { decide, progressOf, replyIn, replyOf, run } from "./reply-check.mjs";

const here = dirname(fileURLToPath(import.meta.url)), tmp = realpathSync(mkdtempSync(join(tmpdir(), "reply-check-"))); // macOS 의 임시 폴더는 링크이고 스크립트는 실제 경로를 냄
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
    assert.ok(got.reason.endsWith(`\n\n[보낼 글]\n${SENT}\n[보낼 글 끝]\n\n답은 "완성본 보고" 부터 시작합니다. 위의 글은 아직 사용자에게 보이지 않았습니다.`), got.reason);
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

// ---------- 글을 내지 않고 끝낸 인터뷰(ultra-interview) ----------
const ITEMS = "/tmp/banker-interview-Ab12cD/items.json", IVM = "/플러그인/references/interview.mjs";
const fromSkill = (name, file = ITEMS) => `node "${join(here, "..", "skills", "ultra-interview", "references", "interview.mjs")}" ${name} "${file}"`;
const begin = (file = ITEMS) => tool({ command: `node "${IVM}" new` }, `${file}\n[다음 차례] 아래를 1부터 하나씩 함. --next "ultra-interview 로 돌아가 실행함: node '${IVM}' ask '${file}'"`);
const iv = (name, out) => tool({ command: `node "${IVM}" ${name} "${ITEMS}"` }, out);
const refused = (name = "ask", more = "") => iv(name, `고칠 것 2건. 보낼 글을 내지 않았음\n- #1 근거가 없음\n[다음 할 일] ${ITEMS} 에서 고치고 다시 실행함: node "${IVM}" ${name} "${ITEMS}"${more}`);
const lfm = tool({ command: `node "/플러그인/lfm-report.mjs" new "폼 설계" --next "돌아가 실행함: node '${IVM}' ask '${ITEMS}'" && node "/플러그인/lfm-report.mjs" check` }, "[넘길 글]\n그룹 0곳\n[넘길 글 끝]");
const blockedBy = (reason) => word(`Stop hook feedback:\n${reason}`, { isMeta: true });
const GAVE_UP = "인터뷰를 끝내지 못했습니다. 다음 두 가지 중 골라 주세요.";
const interview = (answer, items, more = {}) => decide({ stop_hook_active: false, transcript_path: "x", last_assistant_message: answer, ...more }, "interview.mjs", () => lines(...items));
const left = (items, more) => interview(GAVE_UP, items, more)?.reason ?? "";

test("인터뷰: 시작하고 글 없이 끝내면 막고, 못 한 조사를 적는 꼴과 실행할 명령을 냄. lfm 에 넘긴 명령과 lfm 의 글은 인터뷰의 것이 아님", () => {
  for (const items of [[ASK, begin()], [ASK, begin(), lfm], [ASK, begin(), begin()]]) {
    const reason = left(items);
    assert.match(reason, /^인터뷰의 글이 아직 나오지 않았습니다\./);
    assert.ok(reason.includes(`실행합니다: ${fromSkill("ask")}\n`), reason);
    assert.match(reason, /"masters": \{"failed": "<까닭>", "opened": \[\{"url": [^\n]+\n[^\n]*"noWeb": "웹 조사 불가: /);
  }
  const win = "C:\\Users\\홍 길동\\Temp\\banker-interview-x_1\\items.json";
  assert.ok(left([ASK, tool({ command: "node $I new" }, "x"), tool({ command: `node "C:\\p\\interview.mjs" new` }, `${win}\r\nexit=0`, "PowerShell")]).includes(fromSkill("ask", win)));
});

test("인터뷰: 돌려보낸 채 끝내면 막고, 그 출력에 든 명령을 그대로 냄. 앞이나 끝만 잘라 본 출력도 앎", () => {
  assert.ok(left([ASK, begin(), refused()]).includes(`실행합니다: node "${IVM}" ask "${ITEMS}"\n`));
  assert.ok(left([ASK, begin(), refused("final", " --threshold 5 --auto --nested")]).includes(`final "${ITEMS}" --threshold 5 --auto --nested\n`));
  assert.ok(left([ASK, begin(), iv("ask", printed("글")), word("답할게"), refused("final")]).includes(`final "${ITEMS}"\n`), "뒤 턴의 final");
  assert.ok(left([ASK, begin(), iv("ask", printed("글")), word("답할게"), iv("final", "exit 1\n꼴은 모두 맞음. 보낼 글은 아직 내지 않았음")]).includes(`${fromSkill("final")}\n`), "head");
  assert.ok(left([ASK, iv("ask", `[다음 할 일] 다시 실행함: node "${IVM}" ask "${ITEMS}"`)]), "tail");
});

test("인터뷰: 한 턴에 세 번까지, 스크립트를 부르지 않은 뒤 턴에서는 모두 합쳐 한 번만 막음. 센 것이 기록에 없으면 더 막지 않음", () => {
  const told = blockedBy(left([ASK, begin()])), active = { stop_hook_active: true };
  assert.ok(left([ASK, begin(), told], active));
  assert.ok(left([ASK, begin(), told, refused(), told], active));
  assert.equal(left([ASK, begin(), told, refused(), told, told], active), "");
  assert.equal(left([ASK, begin()], active), "", "훅이 막은 기록이 없음");
  assert.ok(left([ASK, begin(), blockedBy("다른 훅이 막음")], active), "다른 훅이 막은 것은 세지 않음");
  assert.ok(left([ASK, begin(), word("계속해 줘")]), "막은 적 없는 뒤 턴");
  assert.equal(left([ASK, begin(), told, word("다른 것부터 하자")]), "");
  assert.ok(left([ASK, begin(), told, told, told, word("계속해 줘"), refused()]), "뒤 턴에서 다시 부르면 새로 셈");
  assert.equal(progressOf(lines(ASK, begin(), told, word("<task-notification>끝</task-notification>"), told)).blocks, 2, "뒤에서 끝난 일의 알림은 새 턴이 아님");
});

test("인터뷰: 막지 않음. 글이 나옴, 넘긴 글, 그만두라는 말, 뒤에서 도는 일, 하위 에이전트, 인터뷰를 시작하지 않음", () => {
  assert.equal(interview("글", [ASK, begin(), refused(), iv("ask", printed("글"))]), null);
  assert.equal(left([ASK, begin(), iv("ask", printed("글")), iv("final --auto --nested", "[넘길 글]\n정한 것")]), "", "앞의 ask 글도 거둠");
  for (const said of ["그만해", "인터뷰는 이제 그만", "여기서 중단해 줘.", "취소", "stop", "[Request interrupted by user]"]) assert.equal(left([ASK, begin(), word(said)]), "", said);
  assert.equal(left([ASK, begin(), { type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: "그만" } }]), "", "도는 동안 넣은 말");
  for (const said of ["예약 취소 화면이 필요해", "서비스를 중단하는 시간은 1시간이야"]) assert.ok(left([ASK, begin(), word(said)]), said);
  assert.ok(left([word("예약을 취소해 줘"), begin()]), "시작하기 전의 말");
  assert.equal(left([ASK, begin()], { background_tasks: [{ id: "b1", type: "subagent", status: "running" }] }), "");
  assert.ok(left([ASK, begin()], { background_tasks: [] }));
  assert.equal(left([ASK, begin()], { agent_id: "a1" }), "");
  for (const x of [tool({ command: `sed -n 1,99p "${IVM}"` }, "  say(['고칠 것 ' + n + '건. 보낼 글을 내지 않았음'"), lfm, tool({ command: `node "${IVM}" fetch "${ITEMS}" "https://a.example"` }, "[다음 할 일] 시간이 다 되어 남은 주소를 이어서 받음")]) assert.equal(left([ASK, x]), "");
});

test("인터뷰: 나온 글이 답에 없으면 한 턴에 한 번 막음. 앞에서 글을 내라고 막은 뒤에도 봄", () => {
  const told = blockedBy(left([ASK, begin()])), sent = [ASK, begin(), told, iv("ask", printed("글\n둘째 줄"))], active = { stop_hook_active: true };
  const again = interview("새로 쓴 말", sent, active);
  assert.ok(again.reason.includes("[보낼 글]\n글\n둘째 줄\n[보낼 글 끝]\n\n답은 \"글\" 부터"));
  assert.equal(interview("새로 쓴 말", [...sent, blockedBy(again.reason)], active), null);
  assert.equal(interview("글\n둘째 줄", sent, active), null);
});

// 270w: 표가 쓰지 않는다고 한 3년을 추천으로 정한 값이라 하고, 이 세션이 고친 항목 파일을 제가 고친 것이 아니라고 함
const DECIDED = ['## 정한 것', '', '| # | 물음 | 정한 내용 | 정한 방법 |', '|---|---|---|---|', '| 8 | 승인 단계는? | 팀장 1단계 | 사용자 답변 |', '| 10 | 넘김 시한은? | 2영업일 뒤 인사팀 | 추천 |', '| 17 | 접근성 목표는? | WCAG 2.2 AA | 추천 |', '',
  '| 16 | 기록의 보관 기간 = 법령이 정하는 값을 따름 | I | 본문 확인 못 함. 적혀 있던 "신청과 승인 기록은 3년 보관한다" 은(는) 법을 보고 정한 값이 아니라 쓰지 않음 |', '', '- 판정: 통과'].join("\n");
const MOVED = "- 인터뷰 도중 `items.json` 이 디스크에서 바뀌었습니다. 제가 고친 것이 아니라서 그대로 두었습니다.";
const fixed = tool({ command: `cd /tmp/banker-interview-Ab12cD && node -e 'fs.writeFileSync("items.json", x)'` }, "ok");
test("인터뷰: 덧붙인 말이 낸 글이나 기록과 다르면 다른 줄을 모두 알리며 한 턴에 한 번 막음. 빠진 글로 막은 뒤에도 봄", () => {
  const sent = [ASK, begin(), fixed, iv("final", printed(DECIDED))], active = { stop_hook_active: true };
  const wrong = "- 추천으로 정한 값 중 법과 관련된 것은 #16(보관 기간 3년)입니다. 확정 전에 조문을 확인해 주세요.", answer = [DECIDED, "", "---", "", wrong, MOVED, "- 구현은 아직 하지 않았습니다."].join("\n");
  const { reason } = interview(answer, sent);
  assert.match(reason, /^마지막 답에 덧붙인 말이 스크립트가 낸 글이나 이 대화의 기록과 다릅니다\./);
  assert.match(reason, /#16\(보관 기간 3년\)입니다[^\n]*": 그 글에서 추천으로 정한 것은 #10, #17 이고 #16 은\(는\) 아님\. 그 글의 #16 에는 3년 이\(가\) 없음\n- "인터뷰 도중 `items\.json`[^\n]*: 항목 파일은 이 대화에서 돌린 명령이 고쳤음/);
  assert.ok(reason.includes(`[보낼 글]\n${DECIDED}\n[보낼 글 끝]`) && !reason.includes("구현은 아직"));
  assert.equal(interview(answer, [...sent, blockedBy(reason)], active), null, "한 턴에 한 번");
  const unsent = interview("손으로 쓴 요약", sent).reason;
  assert.match(unsent, /^마지막 답에 스크립트가 낸 보낼 글이 없습니다\.[^\n]*더할 말은 한두 줄이고/);
  assert.doesNotMatch(unsent, /앞 답에만 있던 필요한 것/);
  assert.ok(interview(answer, [...sent, blockedBy(unsent)], active));
  assert.ok(interview(answer, [...sent, blockedBy(reason), word("마무리해 줘"), iv("final", printed(DECIDED))]), "새 턴");
});

// 274r: 표에는 근거 있는 가정으로 둔 번호를, 덧붙인 말은 추천으로 정한 것이라고 함
test("인터뷰: 덧붙인 말이 정한 방법을 표와 다르게 부르면 막음", () => {
  const said = (line) => interview([DECIDED, "", line].join("\n"), [ASK, begin(), iv("final", printed(DECIDED))])?.reason ?? "";
  assert.match(said("#16 는 법에서 도출한 값이 아니라 추천으로 정한 것입니다. 근로기준법은 차감 여부는 정하지 않습니다."), /추천으로 정한 것은 #10, #17 이고 #16 은\(는\) 아님/);
  assert.match(said("#10 은 추천이 아니라 근거로 정한 값입니다."), /그 글에서 #10 은\(는\) 추천으로 정한 것임/);
});

test("인터뷰: 덧붙인 말이 맞으면 줄이 많아도 막지 않음", () => {
  const sent = [ASK, begin(), fixed, iv("final", printed(DECIDED))], also = (...more) => interview([DECIDED, "---", ...more].join("\n"), sent);
  assert.equal(also("- 추천으로 정한 것은 #10(넘김 시한 2영업일)과 #17입니다. 바꾸고 싶으면 번호로 알려 주세요.", "- #16 은 추천값이나 추정치가 아니라 법이 정하는 값을 따릅니다.", "- 앞서 말한 #16(3년)은 쓰지 않았습니다.", "- 가정 #16 과 추천으로 정한 #10 을 훑어 주세요.", "- #8 은 2026년 11월 1일부터 적용합니다.", "- 항목 파일을 수정한 뒤 다시 셌습니다."), null);
  assert.equal(also("- #10 은 법이 정한 값이 아니라 추천으로 정한 것입니다.", "- #8 은 추천이 아니라 답변대로 정한 것입니다.", "- #16 은 추천으로 정한 것이 아닙니다."), null);
  assert.equal(interview([DECIDED, MOVED].join("\n"), [ASK, begin(), iv("final", printed(DECIDED))]), null, "이 대화가 쓴 기록이 없으면 거짓이라고 할 수 없음");
  assert.equal(interview([DECIDED, "추천으로 정한 것은 #16입니다."].join("\n"), [ASK, begin(), iv("final --nested", `[넘길 글]\n${DECIDED}\n[넘길 글 끝]`)]), null, "부른 스킬에 넘긴 글");
});

test("인터뷰: 표지를 보지 못했어도 옆에 쓰인 글이 답에 있으면 막지 않음", () => {
  const dir = mkdtempSync(join(tmp, "banker-interview-")), file = join(dir, "items.json"), items = [ASK, begin(file), tool({ command: `node "${IVM}" ask "${file}" > out.txt` }, "")];
  assert.ok(left(items));
  writeFileSync(join(dir, "items.ask.md"), "## 조사\n모호도 3/9\n");
  assert.ok(left(items));
  assert.equal(interview("## 조사\n\n모호도 3/9", items), null);
});

// ---------- 글을 내는 명령을 다시 부름 ----------
const OLD = "완성본: 동그라미-1.mp4", NEW = "완성본: 동그라미-2.mp4", VBG = 'node "/플러그인/references/vbg.mjs"';
const vbg = (rest, out = "") => tool({ command: `${VBG} ${rest}` }, out);

test("다시 부름: 출력을 파일로 돌렸으면 앞의 낡은 글을 요구하지 않고, 그 파일을 읽은 결과의 글을 봄", () => {
  const cut = '","next":"..."}\nexit=0';
  const ways = [["> /tmp/merge2.txt 2>&1; tail -c 1500 /tmp/merge2.txt", "sed -n '/^\\[보낼 글\\]/,$p' /tmp/merge2.txt"], [">> out.log", "cat ./out.log"], ["1>'/tmp/내 글.txt'", 'cat "/tmp/내 글.txt"'], ["&> /tmp/a.txt", "cat /tmp/a.txt"], ["2>&1 | tee -a /tmp/a.txt | tail -1", "cat /tmp/a.txt"],
    ['| Out-File -Encoding utf8 -FilePath "C:\\t\\a.txt"', "Get-Content C:\\t\\a.txt"], ["| Tee-Object a.txt | Select-Object -Last 1", "Get-Content a.txt"], ["*> $env:TEMP\\a.txt", "gc $env:TEMP\\a.txt"], ["\\\n  > /tmp/a.txt", "cat /tmp/a.txt"]];
  for (const [to, read] of ways) {
    const again = [ASK, merge(OLD), vbg(`merge --dir dot ${to}`, cut)];
    assert.equal(verdict(NEW, again), null, to);
    assert.equal(verdict("끝", again), null, `보지 못함: ${to}`);
    const seen = [...again, tool({ command: read }, printed(NEW))];
    assert.equal(verdict(NEW, seen), null, read);
    assert.ok(verdict(OLD, seen)?.reason.includes(`\n${NEW}\n`), read);
  }
  const byTool = [ASK, merge(OLD), vbg("merge --dir dot > /tmp/m.txt"), tool({ file_path: "C:\\Temp\\m.txt" }, printed(NEW).split("\n").map((l, i) => `${i + 1}\t${l}`).join("\n"), "Read")];
  assert.ok(verdict("끝", byTool)?.reason.includes(`\n${NEW}\n`), "읽는 도구, 다른 꼴의 경로");
  assert.ok(verdict("끝", [ASK, vbg("merge --dir dot > /tmp/m.txt"), tool({ command: "cat /tmp/m.txt" }, printed(NEW))]), "첫 실행부터 파일로");
});

test("다시 부름: 앞의 실행이 남긴 파일, 이름이 겹치는 다른 파일, 버린 출력과 오류의 자리는 새 글이 아님", () => {
  const first = vbg("merge --dir dot > /tmp/m1.txt"), readFirst = tool({ command: "cat /tmp/m1.txt" }, printed(OLD));
  assert.ok(verdict("끝", [ASK, first, merge(NEW), readFirst])?.reason.includes(`\n${NEW}\n`), "새 글을 본 뒤에 옛 파일을 읽음");
  assert.equal(verdict("끝", [ASK, first, readFirst, vbg("merge --dir dot > /tmp/m2.txt"), readFirst]), null);
  assert.ok(verdict("끝", [ASK, first, readFirst, vbg("merge --dir dot > /tmp/m1.txt"), tool({ command: "cat /tmp/m1.txt" }, printed(NEW))])?.reason.includes(`\n${NEW}\n`), "같은 파일에 다시 씀");
  assert.equal(verdict("끝", [ASK, first, tool({ command: "cat /tmp/m1.txt.old /tmp/xm1.txt" }, printed(OLD))]), null);
  for (const to of ["2> /tmp/m1.txt", "> /dev/null 2>&1", "2>&1", "| Out-File $null"]) assert.equal(verdict("끝", [ASK, vbg(`merge --dir dot ${to}`), readFirst]), null, to);
});

test("다시 부름: 잘라 본 출력과 뒤에서 도는 실행도 앞의 글을 거둠. 글을 내지 않는 명령은 거두지 않음", () => {
  const V = 'V="node /a/vbg.mjs"; ';
  for (const command of [`${VBG} merge --dir dot | tail -1`, `${VBG} page --dir dot | head -3`, `${V}$V edit --segment a; $V merge --dir dot | grep code`, `${V}\${V} merge`, '$v = "C:\\p\\vbg.mjs"; & node $v merge | Select-Object -Last 1']) assert.equal(verdict("끝", [ASK, merge(OLD), tool({ command }, '{"code":0}')]), null, command);
  const later = [ASK, merge(OLD), vbg("merge --dir dot", "Command running in background with ID: b1x2. Output is being written to: /tmp/tasks/b1x2.output")];
  assert.equal(verdict("끝", later), null);
  assert.ok(verdict("끝", [...later, tool({ file_path: "/tmp/tasks/b1x2.output" }, printed(NEW), "Read")])?.reason.includes(`\n${NEW}\n`));
  const quiet = ["check --dir dot", "serve --dir dot --stop > /tmp/s.txt", "inspect --file out/merge.mp4", "status --dir page", "add --slot a --file merge", "--help"].map((x) => vbg(x, '{"code":0}'));
  quiet.push(tool({ command: `cat merge.md; ls merge; ${V}$V status` }, "x"), tool({ file_path: "/a/메모.md", content: "node vbg.mjs merge --dir dot" }, "File created", "Write"), tool({ file_path: "/플러그인/references/vbg.mjs" }, "merge", "Read"));
  for (const x of quiet) assert.ok(verdict("끝", [ASK, merge(OLD), x])?.reason.includes(`\n${OLD}\n`), JSON.stringify(x[0].message.content[0].input));
});

test("인터뷰: ask 를 다시 불러 잘라 봤으면 앞의 글을 요구하지 않음. 돌려보냈으면 새 명령을 내고, 앞의 글을 보낸 답은 막지 않음. 새 폴더와 쪽 받기는 거두지 않음", () => {
  const sent = [ASK, begin(), iv("ask", printed("앞의 글"))];
  assert.equal(interview("끝", [...sent, iv("ask", "모호도 3/9")]), null, "표지가 보이지 않음");
  assert.match(interview("끝", [...sent, refused()])?.reason, /^인터뷰의 글이 아직/);
  assert.equal(interview("앞의 글", [...sent, refused()]), null);
  assert.ok(interview("끝", [...sent, iv("fetch", "받음")])?.reason.includes("\n앞의 글\n"));
  const filed = [...sent, tool({ command: `node "${IVM}" final "${ITEMS}" > /tmp/f.txt 2>&1` }, ""), tool({ command: "cat /tmp/f.txt" }, printed("마지막 글"))];
  assert.ok(interview("앞의 글", filed)?.reason.includes("\n마지막 글\n"));
  assert.equal(interview("마지막 글", filed), null);
});

// ---------- 설치 스킬의 setup-check: 부르는 것이 곧 글을 내는 실행 ----------
const at = (skill, ext = "sh") => `/p/내 폴더/skills/${skill}/scripts/setup-check.${ext}`;
const check = (command, ...texts) => tool({ command }, texts.map((x) => `${printed(x)}\n[다음 물음] 다시 돌림`).join("\n"));
const setup = (answer, items, more = {}) => decide({ stop_hook_active: false, transcript_path: "x", last_assistant_message: answer, ...more }, "setup-check.", () => lines(ASK, ...items))?.reason ?? "";
const JAVA = `bash "${at("setup-java")}"`, PY = `bash "${at("setup-python")}"`;
/** 돌려준 글들 */
const asks = (reason) => [...reason.matchAll(/^\[보낼 글\]\n([^]*?)\n\[보낼 글 끝\]$/gm)].map((m) => m[1]);

test("설치 확인: 다시 재고 출력을 돌리거나 잘랐으면 앞의 글을 요구하지 않음. 실행하는 여러 꼴을 앎", () => {
  const win = '"C:\\\\a\\\\skills\\\\setup-java\\\\scripts\\\\setup-check.ps1"', ps = "powershell.exe -NoProfile -ExecutionPolicy Bypass";
  const runs = [`${JAVA} > /tmp/o.txt`, `S=/p/skills/setup-java; bash "$S/scripts/setup-check.sh" 2>&1 | tail -5`, `S="${at("setup-java")}"\nbash "\${S}" | head -2`, `${ps} -File ${win} | Out-File o.txt`, `& ${win} > o.txt`, `$s = ${win}; & $s | Select-Object -Last 1`,
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${ps} -File ${win} | Out-Null`, `${ps} -Command "& 'C:\\a b\\skills\\setup-java\\scripts\\setup-check.ps1'" | tail -1`, `wsl bash -lc "bash \\"${at("setup-java")}\\" | tail -1"`, `cd /tmp && LANG=C bash -x '${at("setup-java")}' 2>/dev/null | tail -1`,
    `/p/skills/setup-java/scripts/setup-check.sh | tail -1`, `if [ -f "${at("setup-java")}" ]; then ${JAVA} | tail -1; fi`, `X="$(${JAVA})"; echo done`, `[ -f ${win} ] && echo found; cd "C:/x" && ${ps} -File ${win} 2>&1 | tail -1`, `bash \\\n  "${at("setup-java")}" | tail -1`, 'cd /p/skills/setup-java && bash scripts/setup-check.sh | tail -1', 'bash "$S/scripts/setup-check.sh" 2>&1 | tail -5'];
  for (const command of runs) assert.equal(setup("끝", [check(JAVA, OLD), tool({ command }, "exit=0")]), "", command);
  for (const to of ["> /tmp/o.txt", "2>&1 | tee /tmp/o.txt | tail -1"]) assert.deepEqual(asks(setup(OLD, [check(JAVA, OLD), tool({ command: `${JAVA} ${to}` }, ""), tool({ command: "cat /tmp/o.txt" }, printed(NEW))])), [NEW], to);
});

test("설치 확인: 스크립트를 읽거나 찾거나 적기만 한 명령은 실행이 아니라 앞의 글을 그대로 요구함", () => {
  const file = `"${at("setup-java")}"`;
  for (const command of [`cat ${file}`, `ls -l ${file}`, `sed -n 1,40p ${file}`, `grep -c "보낼" ${file}`, `grep -c "${at("setup-java")}" notes.md`, `[ -f ${file} ] && echo found`, `bash -n ${file}`, `echo bash ${file}`, `# bash ${file}`, `S=${file}; ls "$S"`, `$s = ${file}`, `bash /a/other.sh ${file}`, `cat < ${file}`, `cp ${file} /tmp/setup-check.sh`,
    `cat > memo.md <<'EOF'\n다시 재려면\nbash ${file}\nEOF\nls`]) assert.deepEqual(asks(setup("끝", [check(JAVA, OLD), tool({ command }, "x")])), [OLD], command);
  assert.deepEqual(asks(setup("끝", [check(JAVA, OLD), tool({ file_path: at("setup-java") }, "echo '[보낼 글]'", "Read")])), [OLD]);
});

test("설치 확인: 한 턴에 여러 스킬의 것을 부르면 스킬마다 마지막 글을 모아 답에 빠진 것을 한 번에 돌려줌", () => {
  const both = [check(JAVA, "- java 17"), check(PY, "- python 3.12"), check(JAVA, "- java 21")];
  assert.deepEqual(asks(setup("끝", both)), ["- python 3.12", "- java 21"], "같은 스킬의 앞 글은 낡음");
  assert.match(setup("끝", both), /글 2개를 모두 차례대로/);
  const one = setup("- java 21", both);
  assert.deepEqual(asks(one), ["- python 3.12"]);
  assert.match(one, /앞 답에 넣은 다른 보낼 글도 빼지 않고/);
  assert.equal(setup("- java 21\n\n- python 3.12", both), "");
  assert.equal(setup("끝", both, { stop_hook_active: true }), "");
  assert.deepEqual(asks(setup("끝", [check(`${JAVA}; ${PY}`, "- java", "- python")])), ["- java", "- python"], "한 명령");
  assert.deepEqual(asks(setup("끝", [check(JAVA, "- java"), check(`bash "${at("setup-java", "ps1")}"`, "- java 새것"), tool({ command: `${PY} | tail -1` }, "x")])), ["- java 새것"]);
  const files = [tool({ command: `${JAVA} > /tmp/j.txt; ${PY} > /tmp/p.txt` }, ""), tool({ command: "cat /tmp/p.txt /tmp/j.txt" }, `${printed("- python")}\n${printed("- java")}`)];
  assert.deepEqual(asks(setup("- python", files)), ["- java"], "파일을 읽은 차례");
  assert.deepEqual(asks(setup("끝", [...files, check(JAVA, "- java 새것"), files[1]])), ["- java 새것", "- python"], "낡은 파일의 글은 다시 보지 않음");
});

test("설치 확인: 어느 스킬의 것인지 모르는 실행이 있으면 앞의 글을 모두 거두고 마지막 글 하나만 봄", () => {
  const unknown = 'bash "$S/scripts/setup-check.sh"';
  assert.deepEqual(asks(setup("끝", [check(JAVA, "- java"), check(unknown, "- 모름")])), ["- 모름"]);
  assert.deepEqual(asks(setup("끝", [check(unknown, "- 모름"), check(JAVA, "- java")])), ["- java"]);
  assert.deepEqual(asks(setup("끝", [check('for s in setup-java setup-python; do bash "/p/skills/$s/scripts/setup-check.sh"; done', "- java", "- python")])), ["- python"]);
  assert.deepEqual(asks(setup("끝", [check(`(${JAVA}; ${PY}) | tail -9`, "- python")])), ["- python"], "실행의 수와 글의 수가 다름");
});

test("설치 확인: 명령으로 스킬을 몰라도 글 뒤의 [다음 물음] 줄에 든 경로로 갈라 모두 봄", () => {
  const LOOP = 'for s in setup-java setup-python; do bash "/p/skills/$s/scripts/setup-check.sh"; done';
  const owned = (command, ...texts) => tool({ command }, texts.map(([path, x]) => `${printed(x)}\n[다음 물음] 같은 명령을 다시 돌림: \`bash "${path}"\``).join("\n---\n"));
  const java = [at("setup-java"), "- java"], py = [at("setup-python"), "- python"], win = ["C:\\a b\\skills\\setup-node\\scripts\\setup-check.ps1", "- node"];
  assert.deepEqual(asks(setup("끝", [owned(LOOP, java, py)])), ["- java", "- python"]);
  assert.deepEqual(asks(setup("- java", [owned(LOOP, java, py)])), ["- python"]);
  assert.deepEqual(asks(setup("끝", [owned(JAVA, java), owned('& "$s" -File setup-check.ps1', win), owned('bash "$S/scripts/setup-check.sh"', py)])), ["- java", "- node", "- python"], "다른 스킬의 앞 글을 거두지 않음");
  assert.deepEqual(asks(setup("끝", [owned(LOOP, java, py), owned(JAVA, [java[0], "- java 새것"])])), ["- python", "- java 새것"], "같은 스킬의 앞 글은 낡음");
  assert.deepEqual(asks(setup("끝", [owned(LOOP, java, py), tool({ command: `${LOOP} > /tmp/o.txt` }, "")])), [], "다시 재고 출력을 돌림");
});

test("이유: 다시 재라는 말은 설치 확인에만 넣음", () => {
  const again = /이 글이 나온 뒤에 고친 것이 있으면 그 명령을 다시 실행해/;
  assert.match(setup("끝", [check(JAVA, OLD)]), again);
  assert.doesNotMatch(verdict("끝", [ASK, merge()]).reason, again);
});

// 219md: 이미 있던 Node 의 판을 맞게 적은 답이, setup-python 의 글만 돌려받고는 "Node 는 확인하지 않았습니다" 로 바뀜
test("이유: 설치 확인은 앞 답에 있던 다른 항목의 결과를 빼지 말라고 하고, 다른 스크립트의 말은 그대로임", () => {
  const reason = setup("Node v22.23.3(/usr/local/bin/node) 이미 있음", [tool({ command: "node -v" }, "v22.23.3"), check(PY, "- python")]);
  assert.match(reason, /다른 항목의 결과[^\n]*도구 출력에 있으면 그 아래에 그대로 다시 적습니다\. 앞 답에 있던 사용자가 할 일\(다시 시작, `\/reload-plugins` 같은 명령\)과 남은 것도 도구 출력에 없어도 그대로 다시 적습니다\. 이 글에 없다고 빼거나 "확인하지 않음" 으로 바꾸지 않습니다/);
  // 247md: 지우지 않은 임시 폴더를 "바꾼 파일" 항목에 붙여 지웠다고 적음. 확인을 돌리지 않은 때의 말에도 같이 나옴
  for (const said of [reason, setup("끝", [...loaded("setup-python"), RAN])]) assert.match(said, /지웠거나 정리했다는 말은 그 경로를 지운 명령이 종료 0 일 때만 적고, 남은 것은 경로를 적습니다\. 이 확인이 있었다는 말은 하지 않습니다\./);
  assert.match(verdict("끝", [ASK, merge()]).reason, /앞 답에만 있던 필요한 것\(주소, 넣을 글\)은 그 아래에 다시 적고, 이 글과 어긋나거나 재지 않은 것을 단정한 말은 빼십시오\. 이 확인이 있었다는 말은 하지 않습니다\.\n/);
});

// 220wd: 돌려받은 글을 이미 보낸 것으로 여겨, 둘째 답이 "[보낼 글 끝]" 으로 시작해 본문 없이 나감
test("둘째 막기: 막은 뒤의 답에도 글의 줄이 빠졌으면 한 번만 더 막음(설치 확인과 vbg)", () => {
  const NONE = "[보낼 글 끝]\n\n이 글 위에 적힌 항목은 방금 다시 돌린 검증 출력에서 옮긴 것입니다.", active = { stop_hook_active: true }, alarm = word("<task-notification>끝</task-notification>");
  const kinds = [[check(JAVA, SENT), (answer, items, more) => setup(answer, items, more)], [merge(), (answer, items, more) => verdict(answer, [ASK, ...items], more)?.reason ?? ""]];
  for (const [made, stop] of kinds) {
    const told = blockedBy(stop("요약", [made])), after = (answer, ...items) => asks(stop(answer, [made, ...items], active));
    assert.deepEqual(after(NONE, told), [SENT]);
    assert.deepEqual(after(SENT.split("\n").slice(1).join("\n"), told), [SENT], "첫 줄만 빠짐");
    assert.deepEqual(after(NONE, blockedBy("다른 훅이 막음"), told), [SENT], "다른 훅의 말은 세지 않음");
    assert.deepEqual([after(NONE, told, told), after(NONE, told, told, alarm, made)], [[], []], "두 번까지. 뒤에서 끝난 일의 알림은 새 턴이 아님");
    assert.deepEqual([after(NONE), after(NONE, blockedBy("다른 훅이 막음"))], [[], []], "이 훅이 막은 기록이 없음");
    assert.deepEqual([after(SENT, told), after(`[${SENT.replace("\n", "]\n")}`, told)], [[], []], "보냄. 첫 줄을 괄호로 감싼 답도 줄은 다 있음");
    assert.deepEqual(after(NONE, told, told, word("다시 재 줘"), made, told), [SENT], "새 턴은 새로 셈");
  }
});

// ---------- 설치 확인을 돌리지 않고 끝냄 ----------
const skillDir = (skill) => join(here, "..", "skills", skill);
const loaded = (skill) => [tool({ skill: `banker:${skill}` }, `Launching skill: banker:${skill}`, "Skill"), word([{ type: "text", text: `Base directory for this skill: ${skillDir(skill)}\n\n# ${skill}` }], { isMeta: true })];
const RAN = tool({ command: "node -v" }, "v22.23.3");
const fedBack = (reason) => word(`Stop hook feedback:\n${reason}`, { isMeta: true });
/** 이유에 든 확인 명령의 스킬들 */
const owes = (reason) => [...reason.matchAll(/^- (?:bash|powershell\.exe) .*[\\/]([\w-]+)[\\/]scripts[\\/]setup-check\.(?:sh|ps1)"/gm)].map((m) => m[1]);

// 219wd: setup-node 와 setup-python 을 고른 세션이 확인 스크립트를 둘 다 돌리지 않고 "돌리지 않았습니다" 라고 적음
test("안 돌림: 부른 설치 스킬의 setup-check 를 한 번도 돌리지 않고 끝내면 칠 명령을 줌", () => {
  const both = [loaded("setup-node"), loaded("setup-python"), RAN], reason = setup("돌리지 않았습니다.", both);
  assert.deepEqual(owes(reason), ["setup-node", "setup-python"]);
  assert.match(reason, /이미 있어 깔지 않았거나 설치가 실패했어도 돌립니다/);
  assert.match(reason, /스크립트가 돌지 않으면 그 오류와 종료 코드를 적고 "확인하지 못함" 으로 끝냅니다/);
  // 219md: 하나만 돌렸으면 빠진 글과 돌리지 않은 것을 한 번에
  const one = setup("끝", [...both, check(`bash "${skillDir("setup-python")}/scripts/setup-check.sh"`, "- python")]);
  assert.deepEqual([asks(one), owes(one)], [["- python"], ["setup-node"]]);
  assert.deepEqual(owes(setup("- python", [...both, check(`bash "${skillDir("setup-python")}/scripts/setup-check.sh"`, "- python")])), ["setup-node"]);
  // 고르는 물음으로 끝난 턴 뒤에 깐 턴
  assert.deepEqual(owes(setup("끝", [loaded("setup-java"), word("응 깔아 줘"), RAN])), ["setup-java"]);
});

test("안 돌림: 막지 않음. 이미 막음, 물음, 명령 없는 턴, 뒤에서 도는 일, 그만두라는 말, 확인 스크립트가 없는 스킬, 돌렸으나 오류", () => {
  const items = [loaded("setup-node"), RAN];
  assert.notEqual(setup("끝", items), "");
  assert.equal(setup("끝", items, { stop_hook_active: true }), "");
  const told = fedBack(setup("끝", items)), ran = check(`bash "${skillDir("setup-node")}/scripts/setup-check.sh"`, "- node");
  assert.equal(setup("끝", [...items, told], { stop_hook_active: true }), "", "돌리라는 말은 한 번만");
  assert.deepEqual(asks(setup("끝", [...items, told, ran], { stop_hook_active: true })), ["- node"], "그 뒤에 돌리고 글을 빠뜨린 답은 한 번 더 막음");
  assert.equal(setup("끝", items, { agent_id: "a1" }), "");
  assert.equal(setup("끝", items, { background_tasks: [{ status: "running" }] }), "");
  assert.equal(setup("sudo 암호가 필요합니다. 직접 돌리시겠습니까?", items), "");
  assert.equal(setup("설명", [loaded("setup-node")]), "");
  assert.equal(setup("끝", [...items, word("그만해"), RAN]), "");
  assert.equal(setup("끝", [...items, fedBack(setup("끝", items)), word("고마워. 이제 시험 돌려 줘"), RAN]), "", "한 번 막은 뒤에는 다시 요구하지 않음");
  assert.equal(setup("끝", [loaded("setup-mcp"), RAN]), "");
  for (const command of [`bash "${skillDir("setup-node")}/scripts/setup-check.sh"`, 'bash "$S/scripts/setup-check.sh"']) assert.equal(setup("돌지 못함", [...items, tool({ command }, "Exit code 1\n실행할 수 없음")]), "", command);
  assert.equal(verdict("끝", [ASK, ...items]), null, "다른 스크립트의 훅은 보지 않음");
});

// 219wd motion-graphic-setup: 둘째 턴의 "새 터미널을 열면 되는 것" 에 다시 재지 않고 기억으로 답함
test("안 돌림: 잰 뒤에 새 터미널을 물었는데 다시 재지 않으면 [다음 물음] 줄의 명령을 줌", () => {
  const win = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\\a b\\skills\\motion-graphic-setup\\scripts\\setup-check.ps1"', sh = `bash "${at("setup-java")}" 25`;
  const measured = (command) => tool({ command }, `${printed("- node 24")}\n[다음 물음] 위의 글은 지금 잰 것임. 같은 명령을 그때 다시 돌려 새 글을 보냄: \`${command}\`\n[적을 때] 적힌 것만`);
  for (const command of [win, sh]) {
    const again = (text, ...more) => setup("- node 24", [measured(command), word(text), ...more]);
    assert.ok(again("새 터미널을 열면 되는 것과 그 판을 적어 줘").includes(`\n- ${command}\n`), command);
    assert.ok(again("새로 연 셸에서도 돼?", RAN).includes(command));
    assert.equal(again("새 터미널에서 돼?", measured(command)), "", "다시 잼");
    assert.equal(again("깐 게 뭐야?"), "");
    assert.equal(setup("- node 24", [measured(command)]), "");
  }
  assert.equal(setup("답", [word("새 터미널에서 되나?"), RAN]), "", "잰 적이 없음");
  const then = (text, ...more) => setup("다 했습니다", [measured(sh), word(text), ...more, RAN]);
  for (const text of ["새 셸 스크립트를 만들어 줘", "write a new shell script", "새 쉘스크립트 파일 하나", "Add a new shell-script for the build", "new terminal app 추천해 줘"]) assert.equal(then(text), "", text);
  for (const text of ["새 터미널을 열면 되는 것과 그 판을 적어 줘", "새 셸에서 스크립트가 돌아?", "does it work in a new shell?", "Open a new terminal and tell me what works"]) assert.notEqual(then(text), "", text);
});

test("안 돌림: 설치 스킬이 아닌 스킬을 부른 턴에는 그 앞의 설치 확인을 요구하지 않음. 그 턴에 함께 부른 설치 스킬의 것은 요구함", () => {
  const sh = `bash "${at("setup-java")}"`, measured = tool({ command: sh }, `${printed("- java")}\n[다음 물음] 다시 돌림: \`${sh}\``);
  const slash = word("<command-message>banker:play-qa</command-message>\n<command-name>/banker:play-qa</command-name>\n<command-args>새 터미널에서</command-args>");
  for (const more of [[word("새 터미널에서 도는 게임을 검사해 줘"), loaded("play-qa"), RAN], [slash, RAN]]) {
    assert.equal(setup("끝", [measured, ...more]), "", "다시 재라는 요구");
    assert.equal(setup("끝", [loaded("setup-node"), ...more]), "", "앞 턴에 돌리지 않은 것");
  }
  assert.deepEqual(owes(setup("끝", [word("lsp 깔아 줘"), loaded("setup-lsp"), loaded("setup-python"), RAN])), ["setup-python"]);
});

test("lfm: check 를 다시 부르면 앞의 글을 거두고, 인터뷰와 함께 돈 명령의 글은 보지 않음", () => {
  const L = 'node "/플러그인/lfm-report.mjs"', report = (answer, items) => asks(decide({ transcript_path: "x", last_assistant_message: answer }, "lfm-report.mjs", () => lines(ASK, ...items))?.reason ?? "");
  const first = tool({ command: `${L} check r.md /tmp/l` }, printed("표 1"));
  assert.deepEqual(report("끝", [first]), ["표 1"]);
  assert.deepEqual(report("끝", [first, tool({ command: `${L} clean /tmp/l` }, "[지금 할 일] 보냄")]), ["표 1"], "clean 은 거두지 않음");
  assert.deepEqual(report("끝", [first, tool({ command: `${L} check r.md /tmp/l | tail -3` }, "x")]), []);
  const ask = `node "${IVM}" ask "${ITEMS}"`;
  assert.deepEqual(report("끝", [tool({ command: `${L} clean /tmp/l; ${ask}` }, printed("인터뷰"))]), []);
  assert.deepEqual(report("끝", [first, tool({ command: `${L} check r.md; ${ask}` }, printed("인터뷰"))]), [], "check 를 다시 돌렸으면 앞의 표도 낡음");
  assert.deepEqual(report("끝", [tool({ command: `${L} new "폼" --next "돌아가 실행함: node '${IVM}' ask '${ITEMS}'" && ${L} check r.md` }, printed("표 2"))]), ["표 2"], "넘긴 명령은 실행이 아님");
  assert.equal(interview("끝", [ASK, begin(), tool({ command: `${L} clean /tmp/l; ${ask}` }, printed("인터뷰"))])?.reason.includes("[보낼 글]\n인터뷰\n[보낼 글 끝]"), true);
});

// 2026-12-28 Rocky 8 과 Windows 의 세션(217r, 217w): 낸 글 뒤에 "보고" 와 "실행 메모" 를 붙였고, 그 가운데 하나는 같은 답의 표와 어긋남
test("lfm: lfm 만 부른 턴에는 낸 글 앞뒤에 더한 글도 한 번 막음. 다른 스킬도 부른 턴의 말은 막지 않음", () => {
  const typed = (name) => word(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>DB 이관 --out lfm.md</command-args>`), skill = (name) => tool({ skill: name, args: "DB 이관" }, "Launching skill", "Skill");
  const REPLY = "전문가 작업 방식: DB 이관\n\n| M-1 | 적용 |\n\n## 한계\n- 웹 검색: 됨", ran = tool({ command: 'node "/플러그인/lfm-report.mjs" check lfm.md /tmp/l' }, printed(REPLY));
  const stop = (answer, items, more = {}) => decide({ transcript_path: "x", last_assistant_message: answer, ...more }, "lfm-report.mjs", () => lines(...items, ran))?.reason ?? "";
  const alone = [[typed("banker:lfm")], [word("이관을 조사해 줘"), skill("banker:lfm")]];
  for (const items of alone) {
    for (const more of [`${REPLY}\n\n---\n\n**보고**\n- 배치 백필은 근거를 찾지 못했다`, `조사를 마쳤습니다.\n\n${REPLY}`]) {
      const reason = stop(more, items);
      assert.match(reason, /^마지막 답에 스크립트가 낸 보낼 글 말고 다른 글이 더 있습니다\. [^\n]*글자 그대로/, more);
      assert.ok(reason.endsWith(`\n\n[보낼 글]\n${REPLY}\n[보낼 글 끝]`), reason);
      assert.equal(stop(more, items, { stop_hook_active: true }), "", "한 번만");
    }
    const lacking = stop(REPLY.replace("\n- 웹 검색: 됨", ""), items);
    assert.match(lacking, /^마지막 답에 스크립트가 낸 보낼 글이 없습니다\. [^\n]*앞뒤에 보고, 메모, 요약, 인사를 붙이지 않습니다/, "빠짐");
    for (const same of [REPLY, `\n  ${REPLY.replace(/\n/g, " \r\n\r\n")}\n`, `${REPLY}\n\n지우지 못한 것: /tmp/a b/x.html`, `\`\`\`markdown\n${REPLY}\n\`\`\`\n\n---`]) assert.equal(stop(same, items), "", same);
  }
  // 한 턴에 두 분야를 조사함
  const OTHER = "전문가 작업 방식: 게임 QA\n\n- 웹 검색: 됨", two = [...alone[0], tool({ command: 'node "/플러그인/lfm-report.mjs" check qa.md /tmp/q' }, printed(OTHER))];
  assert.equal(stop(`${OTHER}\n\n${REPLY}`, two), "");
  assert.match(stop(`${OTHER}\n\n${REPLY}\n\n실행 메모: 끝`, two), /다른 글이 더 있습니다[^]*게임 QA[^]*DB 이관/);
  assert.match(stop(OTHER, two), /^마지막 답에 스크립트가 낸 보낼 글이 없습니다[^]*게임 QA[^]*DB 이관/);
  const chat = `${REPLY}\n\n이 결과로 계획을 이어 갑니다.`;
  for (const items of [[typed("banker:ultra-interview"), skill("banker:lfm")], [typed("banker:lfm"), skill("my:plan")], [typed("banker:lfm"), word("한계를 더 풀어 줘")]]) {
    assert.equal(stop(chat, items), "", JSON.stringify(items[0]));
    assert.match(stop("끝냈습니다.", items), /^마지막 답에 스크립트가 낸 보낼 글이 없습니다\. (?![^\n]*더할 말은)[^\n]*남겨도 되는 것은 사용자가 이 조사 말고 따로 청한 일의 답/, "빠졌다는 말도 SKILL.md 만큼만 허락함");
  }
});

// ---------- 글을 내지 않고 끝낸 lfm ----------
// 2026-12-28 Windows 의 세션(220w): check 가 두 번, clean 이 한 번 돌려보내자 "검사를 통과하지 못했다" 는 답으로 끝냄
const LFM = join(here, "..", "skills", "lfm", "scripts", "lfm-report.mjs"), STOPPED = "**막힌 곳:** `lfm` 검사를 통과하지 못했습니다. 원하시면 이어서 하겠습니다.";
const CALLED = word("<command-message>banker:lfm</command-message>\n<command-name>/banker:lfm</command-name>\n<command-args>DB 이관 --out lfm.md</command-args>");
const lfmStop = (items, more = {}, answer = STOPPED) => decide({ stop_hook_active: false, transcript_path: "x", last_assistant_message: answer, ...more }, "lfm-report.mjs", () => lines(CALLED, ...items))?.reason ?? "";
/** 진짜 스크립트로 조사 하나를 엶. 돌린 것은 기록의 꼴로 받음 */
function study(args = "", env = {}) {
  const home = mkdtempSync(join(tmp, "조사 ")), clear = Object.fromEntries(["CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID"].map((k) => [k, undefined]));
  const call = (...words) => { const r = spawnSync(process.execPath, [LFM, ...words], { cwd: home, encoding: "utf8", env: { ...process.env, ...clear, TMPDIR: home, TMP: home, TEMP: home, ...env } }); return tool({ command: `node "${LFM}" ${words.map((w) => (w.startsWith("--") ? w : `"${w}"`)).join(" ")}; echo "exit=$?"` }, `${r.stdout}${r.stderr}exit=${r.status}`); };
  const begun = call("new", "이중 쓰기", ...(args ? args.split(" ") : [])), dir = begun[1].message.content[0].content.split("\n")[0].trim(), file = join(home, "lfm.md");
  const start = (more) => writeFileSync(join(dir, ".start.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(dir, ".start.json"), "utf8")), ...more }));
  return { dir, file, begun, start, check: () => { writeFileSync(file, "# 전문가 작업 방식: DB 이관\n"); return call("check", file, dir); }, clean: () => call("clean", dir, file) };
}

test("lfm: 검사가 돌려보낸 채 끝내면 막고, 마지막 check 가 청한 것과 칠 명령을 냄. clean 이 돌려보낸 뒤도 같음", () => {
  const { dir, file, begun, check, clean, start } = study("--out lfm.md --no-questions"), first = check(), out = first[1].message.content[0].content;
  assert.match(out, /^고칠 것 \d+개\. 고친 뒤/);
  const again = `node "${LFM}" check "${file}" "${dir}"`;
  for (const items of [[begun, first], [begun, first, check()], [first]]) {
    const reason = lfmStop(items);
    assert.match(reason, /^lfm 의 글이 아직 나오지 않았습니다\. [^\n]*실패가 아니라 남은 차례/);
    assert.ok(reason.includes(`\n2. 실행합니다: ${again}\n`), reason);
    assert.ok(reason.includes(`: node "${LFM}" clean "${dir}" "${file}"\n`), reason);
    assert.ok(reason.endsWith(`\n\n마지막 check 가 청한 것:\n${out.slice(0, out.lastIndexOf("\nexit="))}`), reason);
  }
  writeFileSync(join(dir, "raw-opened.tsv"), "https://a.example/x\t본문을 받음\n"); // 본문을 읽은 쪽이 있어 clean 이 돌려보냄
  const kept = clean();
  assert.match(kept[1].message.content[0].content, /^폴더를 아직 지우지 않음\./);
  assert.ok(lfmStop([begun, first, kept]).includes(`실행합니다: ${again}\n`), "clean 이 돌려보냄");
  assert.ok(lfmStop([begun, first, tool({ command: `node "${LFM}" check "${file}" "${dir}" | head -1` }, "고칠 것 6개. 고친 뒤 다시 돌림")]), "앞만 잘라 봄");
  start({ sent: true });
  assert.ok(lfmStop([begun, tool({ command: `node "${LFM}" check "${file}" "${dir}"` }, printed("앞의 글")), first]), "글을 낸 뒤에 고쳐 다시 걸림");
  assert.equal(lfmStop([begun, first, tool({ command: `node "${LFM}" check "${file}" "${dir}" | tail -1` }, "[지금 할 일] clean 을 실행한 뒤 보냄")]), "", "지난 글을 잘라 봄");
});

// 2026-12-28 Rocky 8 의 Claude Code 세션(272r): 같은 일을 세 번 청하자 세 번 다 멈춰 글 없이 끝남. --out 은 new 에 넘기지 않았음
test("lfm: 한 번 막은 뒤에도 멈추면 돌려보내지 않는 finish 하나만 청함. 모르던 --out 은 부른 말에서 찾음", () => {
  const { dir, begun, check } = study("--no-questions"), first = [begun, check()], home = dirname(dir), told = blockedBy(lfmStop(first));
  assert.doesNotMatch(lfmStop(first), /\bfinish\b/, "처음에는 알려 주지 않음");
  for (const items of [[...first, told], [...first, told, check(), told]]) {
    const reason = lfmStop(items, { stop_hook_active: true });
    assert.match(reason, /^lfm 의 글이 아직 나오지 않았습니다\. [^\n]*이 명령 하나만 실행합니다: /);
    assert.ok(reason.includes(`: node "${LFM}" finish "${dir}" --out "${join(home, "lfm.md")}"\n`), reason);
    assert.doesNotMatch(reason, /마지막 check 가 청한 것|" check "/);
  }
  assert.equal(lfmStop([...first, told, tool({ command: `node "${LFM}" finish "${dir}"` }, printed(STOPPED))], { stop_hook_active: true }), "", "글이 나와 그대로 보냄");
  assert.match(lfmStop([...first, told, tool({ command: `node "${LFM}" finish "${dir}"` }, printed("낸 글"))], { stop_hook_active: true }), /^마지막 답에 스크립트가 낸 보낼 글이 없습니다/);
  const known = study("--out 낸것.md"), ran = known.check();
  assert.ok(lfmStop([known.begun, ran, told]).includes(` finish "${known.dir}"\n`), "new 가 --out 을 받음");
  const none = study();
  assert.doesNotMatch(lfmStop([none.begun, told]), /\bfinish\b/, "검사를 받은 적이 없음");
});

test("lfm: 시작하고 검사를 받지 않은 채 끝내면 막음. 웹이 막혔다는 답과 분야를 좁히는 물음은 둠", () => {
  const { dir, file, begun } = study("--out lfm.md"), plain = study();
  const reason = lfmStop([begun]);
  assert.ok(reason.includes(`결과를 ${file} 에 씁니다`) && reason.includes(`2. 실행합니다: node "${LFM}" check "${file}" "${dir}"\n`), reason);
  assert.doesNotMatch(reason, /마지막 check 가 청한 것/);
  assert.ok(lfmStop([plain.begun]).includes(` check "${join(plain.dir, "lfm.md")}" "${plain.dir}"\n`), "--out 이 없음");
  for (const answer of ["웹 조사 불가: getaddrinfo ENOTFOUND a.example\n- https://a.example: 연결되지 않음", "**웹 조사 불가: 승인이 거절됨**", "어느 쪽을 볼까요?"]) assert.equal(lfmStop([begun], {}, answer), "", answer);
  assert.ok(lfmStop([study("--no-questions").begun], {}, "어느 쪽을 볼까요?"), "묻지 말라고 받음");
  assert.equal(lfmStop([begun, word("고마워. 이제 README 를 고쳐 줘")]), "", "검사를 받지 않은 채 넘어간 뒤 턴");
});

test("lfm: 한 턴에 세 번까지, 스크립트를 부르지 않은 뒤 턴에서는 한 번만 막음. 글이 나온 뒤에는 그 글을 한 번 요구함", () => {
  const { begun, check } = study(), items = [begun, check()], told = blockedBy(lfmStop(items)), active = { stop_hook_active: true };
  assert.ok(lfmStop([...items, told], active));
  assert.ok(lfmStop([...items, told, check(), told], active));
  assert.equal(lfmStop([...items, told, told, told], active), "");
  assert.equal(lfmStop(items, active), "", "훅이 막은 기록이 없음");
  assert.ok(lfmStop([...items, blockedBy("인터뷰의 글이 아직 나오지 않았습니다.")], active), "다른 훅이 막은 것은 세지 않음");
  assert.ok(lfmStop([...items, word("계속해 줘")]));
  assert.equal(lfmStop([...items, told, word("다른 것부터 하자")]), "");
  const passed = [...items, told, tool({ command: `node "${LFM}" check lfm.md` }, printed("전문가 작업 방식: DB 이관"))], unsent = lfmStop(passed, active);
  assert.match(unsent, /^마지막 답에 스크립트가 낸 보낼 글이 없습니다\./);
  assert.match(lfmStop(passed, active, "전문가 작업 방식: DB 이관\n\n보고: 끝"), /^마지막 답에 스크립트가 낸 보낼 글 말고/);
  for (const said of [unsent, lfmStop(passed, active, "전문가 작업 방식: DB 이관\n\n보고: 끝")]) assert.equal(lfmStop([...passed, blockedBy(said)], active, "전문가 작업 방식: DB 이관\n\n보고: 끝"), "", "한 번만");
  assert.equal(lfmStop(passed, active, "전문가 작업 방식: DB 이관"), "");
});

test("lfm: 막지 않음. 뒤에서 도는 일, 그만두라는 말, 하위 에이전트, 할 일을 넘긴 스킬, 지운 폴더, 나온 글, 시작하지 않음", () => {
  const { begun, check, clean, start, dir } = study(), items = [begun, check()];
  assert.ok(lfmStop(items));
  assert.equal(lfmStop(items, { background_tasks: [{ id: "b1", status: "running" }] }), "");
  assert.ok(lfmStop(items, { background_tasks: [{ id: "b1", status: "completed" }] }));
  for (const said of ["그만해", "여기서 중단해 줘.", "stop", "[Request interrupted by user]"]) assert.equal(lfmStop([...items, word(said)]), "", said);
  assert.equal(lfmStop(items, { agent_id: "a1" }), "");
  assert.equal(lfmStop([word("조사해 줘")]), "");
  assert.equal(lfmStop([...items, tool({ command: "node lfm-report.mjs check x" }, "[넘길 글]\n표\n[넘길 글 끝]")]), "", "넘긴 글");
  start({ next: "ultra-interview 로 돌아감" });
  assert.equal(lfmStop(items), "", "부른 스킬의 할 일이 있음");
  start({ next: "" });
  const skill = (name, args = "DB 이관") => tool({ skill: name, args }, "Launching skill", "Skill"), other = (...before) => decide({ transcript_path: "x", last_assistant_message: STOPPED }, "lfm-report.mjs", () => lines(...before, ...items))?.reason ?? "";
  assert.ok(other(word("이관을 조사해 줘"), skill("banker:lfm")), "모델이 lfm 만 부름");
  // 2026-12-28 Windows 의 연쇄(217wc): 받은 --next 를 new 에 넘기지 않음
  for (const before of [[word("<command-name>/banker:ultra-interview</command-name>"), skill("banker:lfm")], [word("정해 줘"), skill("my:plan"), skill("banker:lfm")], [word("조사"), skill("banker:lfm", '--no-questions --next "돌아감"')]]) assert.equal(other(...before), "", JSON.stringify(before));
  assert.equal(lfmStop([...items, word("<command-name>/banker:remains</command-name>")]), "", "뒤 턴의 다른 스킬");
  const gone = clean();
  assert.match(gone[1].message.content[0].content, /임시 폴더를 지움: /);
  assert.equal(lfmStop([...items, gone], {}, replyIn(gone[1].message.content[0].content)), "", "clean 이 낸 글을 보냄");
  assert.match(lfmStop([...items, gone], {}, "웹 조사 불가: 검사를 못 지남"), /^마지막 답에 스크립트가 낸 보낼 글이 없습니다/, "검사에 걸린 것은 웹이 막힌 것이 아님");
  const offline = study(), ended = [offline.begun, offline.clean()], said = replyIn(ended[1][1].message.content[0].content);
  assert.equal(lfmStop(ended, {}, said.replace(/^[^\n]*/, "웹 조사 불가: getaddrinfo ENOTFOUND a.example")), "", "clean 이 첫 줄을 바꾸게 함");
  assert.ok(lfmStop(ended));
  assert.equal(lfmStop([...items, tool({ command: `node "${LFM}" clean "${dir}"` }, `임시 폴더를 지움: ${dir}`)]), "");
});

// 2026-12-28 Windows 의 세션(275w): clean 이 거절되자 rm -r 로 폴더를 지우고 "끝내지 못했다" 는 답으로 끝냄
test("lfm: 검사가 돌려보낸 채 폴더를 직접 지우고 끝내면 한 턴에 한 번 막고, 새 폴더로 이어 갈 명령 하나를 냄", () => {
  const { dir, file, begun, check, clean } = study("--out lfm.md --no-questions"), first = check(), active = { stop_hook_active: true };
  const removed = tool({ command: `rm -r "${dir}" && echo removed` }, "removed"), items = [begun, first, removed];
  rmSync(dir, { recursive: true });
  const reason = lfmStop(items), told = blockedBy(reason);
  assert.match(reason, /^lfm 의 글이 아직 나오지 않았습니다\. 검사가 남은 채 임시 폴더가 지워졌습니다\. /);
  assert.ok(reason.includes(`결과 파일 ${file} 은 그대로 두고 실행합니다: node "${LFM}" check "${file}" "${dir}"\n`), reason);
  assert.equal(lfmStop([...items, told], active), "", "한 번만");
  for (const said of ["그만해", "stop"]) assert.equal(lfmStop([...items, word(said)]), "", said);
  assert.equal(lfmStop([...items, word("이제 README 를 고쳐 줘")]), "", "스크립트를 부르지 않은 뒤 턴");
  assert.equal(lfmStop([begun, removed]), "", "검사를 받은 적이 없음");
  assert.equal(lfmStop([...items, tool({ skill: "my:plan", args: "" }, "Launching skill", "Skill")]), "", "다른 스킬도 부름");
  // 청한 명령이 새 폴더를 만들고, 다시 멈추면 전처럼 막음
  const on = check(), fresh = / check "[^"\n]+" "([^"\n]+)"/.exec(on[1].message.content[0].content)[1];
  assert.notEqual(fresh, dir);
  assert.match(lfmStop([...items, told, on], active), /마지막 check 가 청한 것/);
  assert.match(lfmStop([...items, told, on, blockedBy(lfmStop([...items, told, on], active))], active), new RegExp(`이 명령 하나만 실행합니다: [^\\n]* finish "`));
  rmSync(file);
  rmSync(fresh, { recursive: true });
  const lost = lfmStop(items);
  assert.match(lost, /결과 파일도 없으므로 node "[^"\n]+" new "<중심 방법>" 을 다시 실행하고/);
  assert.doesNotMatch(lost, / check "/);
});

// ---------- 보고서를 내지 않고 끝낸 deep-research ----------
// 2026-12-29 Rocky 8 의 세션(228r): new 뒤에 쪽 둘만 읽고 "3표 독립 검증과 보고서 생성 절차를 거치지 않았다" 고 적은 답으로 끝냄
const RSC = join(here, "..", "skills", "deep-research", "scripts", "research-report.mjs"), BY_HAND = "**결론: 재시도는 한다.**\n\n- 이 실행은 3표 독립 검증과 보고서 생성 절차를 거치지 않았다. 정식 보고서가 필요하면 말해 달라.";
const ASKED = word("<command-message>banker:deep-research</command-message>\n<command-name>/banker:deep-research</command-name>\n<command-args>rmSync 가 다시 시도하는지</command-args>");
const STUDY = "# rmSync 가 다시 시도하는지\n\n## 요약\n- 기본값은 0\n\n## 한계\n- 웹 검색: 됨", outOf = (item) => item[1].message.content[0].content;
const rsc = (name, at) => `node "${RSC}" ${name} "${at}"`;
const researchStop = (items, more = {}, answer = BY_HAND) => decide({ stop_hook_active: false, transcript_path: "x", last_assistant_message: answer, ...more }, "research-report.mjs", () => lines(...items))?.reason ?? "";
/** 진짜 스크립트로 조사 하나를 엶. 웹을 여는 데까지 가지 않는 것만 부름 */
function research() {
  const home = mkdtempSync(join(tmp, "리서치 ")), env = { ...process.env, CLAUDECODE: "1", CODEX_THREAD_ID: undefined, CLAUDE_CODE_SESSION_ID: undefined, TMPDIR: home, TMP: home, TEMP: home };
  const call = (name, at) => { const r = spawnSync(process.execPath, [RSC, name, ...(at ? [at] : [])], { cwd: home, encoding: "utf8", env }); return tool({ command: `${at ? rsc(name, at) : `node "${RSC}" ${name}`}; echo "exit=$?"` }, `${r.stdout}${r.stderr}exit=${r.status}`); };
  const begun = call("new"), file = / check "([^"\n]+)"/.exec(outOf(begun))[1], none = join(dirname(file), "offline.json");
  const put = (at, data) => { writeFileSync(at, JSON.stringify(data)); return at; };
  return { dir: dirname(file), file, none, begun, check: () => call("check", put(file, { question: "q", claims: [{ id: "C-1", claim: "" }] })), offline: (data) => call("offline", put(none, data)) };
}
const agent = (nth) => tool({ prompt: `ask-${nth}.md 를 끝까지 읽고 적힌 대로 한다.` }, "Async agent launched", "Agent"), NOTE = word("<task-notification>\n<task-id>a1</task-id>\n</task-notification>");

test("deep-research: 시작만 했거나 check 와 offline 이 돌려보낸 채 끝내면 막고, 칠 명령과 마지막으로 청한 것을 냄", () => {
  const { file, none, begun, check, offline } = research(), second = (reason) => /\n2\. 실행합니다: ([^\n]+)\n/.exec(reason)?.[1];
  const fetched = tool({ command: `${rsc("fetch", file)} "https://a.example/x" --find "maxRetries" | head -60` }, "[받음] https://a.example/x (10자, 1줄): /r/x.md");
  for (const items of [[ASKED, begun], [ASKED, begun, fetched], [word("조사해 줘"), skill("banker:deep-research"), begun]]) {
    const reason = researchStop(items);
    assert.match(reason, /^deep-research 의 보고서가 아직 나오지 않았습니다\. /);
    assert.equal(second(reason), rsc("check", file));
    assert.ok(reason.includes(`주장을 ${file} 에`) && reason.includes(`실행합니다: ${rsc("offline", none)}\n`), reason);
    assert.doesNotMatch(reason, /마지막으로 청한 것/);
  }
  const sent = check(), reason = researchStop([ASKED, begun, sent]);
  assert.match(outOf(sent), /^아직 답을 보낼 때가 아님\.[^\n]*\n주장 자료에 고칠 것/);
  assert.equal(second(reason), rsc("check", file));
  assert.ok(reason.endsWith(`\n\n마지막으로 청한 것:\n${outOf(sent)}`), reason);
  assert.match(researchStop([ASKED, begun, tool({ command: `${rsc("check", file)} | tail -3` }, outOf(sent).split("\n").slice(-4).join("\n"))]), /마지막으로 청한 것/, "끝만 잘라 봄");
  assert.equal(second(researchStop([ASKED, begun, offline({ cause: "모름" })])), rsc("offline", none));
  assert.ok(researchStop([ASKED, begun, tool({ command: `cd "${dirname(file)}" && ${rsc("check", "research.json")}` }, outOf(sent).split(file).join("research.json"))]).includes(`실행합니다: ${rsc("offline", none)}\n`), "파일 이름만 줌");
  const open = tool({ command: rsc("offline", none) }, `아직 답을 보낼 때가 아님. 다음 할 일을 함.\n"웹 조사 불가" 가 아님. 웹은 열림\n\n[다음 할 일]\n주장을 ${file} 에 적고 실행함: ${rsc("check", file)}\n6곳을 열어도 없을 때만 다시 실행함: ${rsc("offline", none)}`);
  assert.equal(second(researchStop([ASKED, begun, open], {}, "웹 조사 불가: 막힘")), rsc("check", file), "웹이 열렸으면 조사를 이어 감");
});

test("deep-research: 한 턴에 세 번까지, 스크립트를 부르지 않은 뒤 턴에서는 돌려보낸 채일 때 한 번만. 손으로 쓴 웹 조사 불가도 한 번만 막음", () => {
  const { begun, check } = research(), items = [ASKED, begun, check()], told = blockedBy(researchStop(items)), active = { stop_hook_active: true };
  assert.ok(researchStop([...items, told, told], active));
  assert.equal(researchStop([...items, told, told, told], active), "");
  assert.equal(researchStop(items, active), "", "훅이 막은 기록이 없음");
  assert.ok(researchStop([...items, word("계속해 줘")]));
  assert.equal(researchStop([...items, told, word("다른 것부터 하자")]), "");
  assert.equal(researchStop([ASKED, begun, word("고마워. 이제 README 를 고쳐 줘")]), "", "check 를 부르지 않은 채 넘어간 뒤 턴");
  const NO = "웹 조사 불가: WebSearch 가 없음\n- 해 본 것: ToolSearch";
  assert.match(researchStop([ASKED, begun], {}, NO), / offline "/);
  assert.equal(researchStop([ASKED, begun, told], active, NO), "", "파일을 쓰지 못하는 세션");
  assert.ok(researchStop([...items, told], active, NO), "돌려보낸 채임");
});

test("deep-research: 막지 않음. 뒤에서 도는 검증자, 검증자 안, 다른 스킬이 부름, 그만두라는 말, 물음, offline 의 글, 나온 보고서, 없는 폴더", () => {
  const { dir, file, begun, check, offline } = research(), items = [ASKED, begun, check()], WAIT = "검증자의 답을 기다리는 중";
  const flying = [...items, agent(1), agent(2), agent(3)], tasks = (status) => ({ background_tasks: [{ id: "a1", status }] });
  assert.equal(researchStop(flying, tasks("running"), WAIT), "");
  assert.equal(researchStop([...flying, NOTE], tasks("running"), WAIT), "", "하나만 끝남");
  assert.ok(researchStop([...flying, NOTE], tasks("completed"), WAIT), "모두 끝났는데 check 를 하지 않음");
  const vote = tool({ command: rsc("vote", join(dir, "verify-1", "vote-1.md")) }, "고칠 것 1개. 답 파일을 고치고 같은 명령을 다시 실행함\n- C-1: 까닭이 비었음");
  assert.equal(researchStop([...items, vote], { agent_id: "a1" }, "C-1 | 유지 | 읽음 | https://a.example"), "", "검증자 안");
  assert.equal(researchStop([ASKED, vote]), "", "vote 는 시작이 아님");
  for (const said of ["그만해", "stop", "[Request interrupted by user]"]) assert.equal(researchStop([...items, word(said)]), "", said);
  for (const asked of ["어느 판을 볼까요?", "어느 판을 볼까요?\n\n- 24\n- 22"]) assert.equal(researchStop([ASKED, begun], {}, asked), "", asked);
  const passed = tool({ command: rsc("check", file) }, printed(STUDY));
  for (const before of [[typed("banker:ultra-interview"), skill("banker:deep-research")], [word("정해 줘"), skill("my:plan"), skill("banker:deep-research")], [typed("banker:ultra-chain"), word("네"), skill("banker:deep-research")]]) {
    assert.equal(researchStop([...before, begun, check()]), "", JSON.stringify(before[0]));
    assert.equal(researchStop([...before, begun, passed], {}, "계획: 재시도를 직접 둠"), "", "부른 스킬이 제 글로 끝냄");
  }
  assert.equal(researchStop([...items, typed("banker:remains")]), "", "뒤 턴의 다른 스킬");
  assert.equal(researchStop([ASKED]), "", "시작하지 않음");
  const none = offline({ cause: "도구 없음", tried: [{ tool: "WebSearch" }, { tool: "WebFetch" }] }), said = replyIn(outOf(none));
  assert.match(said, /^웹 조사 불가: /);
  assert.equal(researchStop([ASKED, begun, none], {}, said), "");
  assert.match(researchStop([ASKED, begun, none]), /^마지막 답에 스크립트가 낸 보낼 글이 없습니다/);
  writeFileSync(join(dir, "report.md"), STUDY);
  assert.equal(researchStop(items), "", "출력은 못 봤어도 보고서는 나옴");
  rmSync(dir, { recursive: true });
  assert.equal(researchStop(items), "", "폴더가 없음");
});

test("deep-research: 물음으로 끝난 답은 check 나 offline 이 돌려보낸 채일 때만 막음", () => {
  const { begun, check, offline } = research(), back = check(), OFFER = `${BY_HAND}\n\n정식 보고서를 만들까요?`, active = { stop_hook_active: true };
  for (const answer of [OFFER, "어느 판을 볼까요?\n\n- 24\n- 22"]) {
    assert.equal(researchStop([ASKED, begun], {}, answer), "", "돌려보내기 전");
    for (const refused of [back, offline({ cause: "모름" })]) assert.match(researchStop([ASKED, begun, refused], {}, answer), /마지막으로 청한 것/);
  }
  const items = [ASKED, begun, back], told = blockedBy(researchStop(items, {}, OFFER));
  assert.ok(researchStop([...items, told, told], active, OFFER));
  assert.equal(researchStop([...items, told, told, told], active, OFFER), "", "세 번까지");
  assert.equal(researchStop(items, { background_tasks: [{ id: "a1", status: "running" }] }, OFFER), "", "검증자가 도는 중");
});

test("deep-research: 낸 보고서가 답에 없거나 다른 글이 더 있으면 한 번 막음. 사용자가 따로 청한 뒤 턴의 말은 둠", () => {
  const { file, begun, check } = research(), passed = tool({ command: rsc("check", file) }, printed(STUDY)), active = { stop_hook_active: true };
  for (const items of [[ASKED, begun, passed], [ASKED, begun, check(), agent(1), NOTE, passed]]) {
    assert.equal(researchStop(items, {}, STUDY), "");
    const missing = researchStop(items), extra = researchStop(items, {}, `${STUDY}\n\n## 참고\n- 직접 재현해 보는 것이 가장 확실하다.`);
    assert.match(missing, /^마지막 답에 스크립트가 낸 보낼 글이 없습니다\. /);
    assert.match(extra, /^마지막 답에 스크립트가 낸 보낼 글 말고 다른 글이 더 있습니다\. /);
    for (const reason of [missing, extra]) {
      assert.ok(reason.endsWith(`\n\n[보낼 글]\n${STUDY}\n[보낼 글 끝]`), reason);
      assert.equal(researchStop([...items, blockedBy(reason)], active), "", "한 번만");
    }
  }
  const later = [ASKED, begun, passed, word("한계를 더 풀어서 다시 내 줘"), passed];
  assert.equal(researchStop(later, {}, `${STUDY}\n\n한계는 이런 뜻입니다.`), "");
  assert.match(researchStop(later), /보낼 글이 없습니다[^\n]*앞뒤에 결론, 요약, 권장을 붙이지 않습니다\. 남겨도 되는 것은 사용자가 따로 묻거나 청한 것의 답뿐/);
  assert.doesNotMatch(researchStop(later), /더할 말은/);
});

test("deep-research: SKILL.md 의 앞머리가 lfm 과 같은 꼴로 이 훅을 부름", () => {
  const front = (name) => readFileSync(join(here, "..", "skills", name, "SKILL.md"), "utf8").replace(/\r\n/g, "\n").split("\n---\n")[0].split("\nhooks:\n")[1];
  assert.equal(front("deep-research"), front("lfm").replace("lfm-report.mjs", "research-report.mjs"));
});

// visual-ralph 가 보고 뒤에 덧붙인 말이 보고와 어긋난 세션이 있었다
const VISUAL_REPORT = "visual-ralph: 완료\n판정: score 96\n이 보고의 파일: /p/report.md", ADDED = "색과 간격을 `:root` 변수로 옮겼고, 값은 바꾸지 않았습니다.";
const typed = (name, args = "") => word(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>`);
const skill = (name, args) => tool({ skill: name, args }, `Launching skill: ${name}`, "Skill");
const report = (text = VISUAL_REPORT) => tool({ command: "node '/플러그인/skills/visual-ralph/references/visual-loop.mjs' report '/p/today' --ralph '승인' --reviewer approved" }, printed(text));
const VR = typed("banker:visual-ralph", "goal.png 처럼"), INNER = ["oh-my-claudecode:ralph", "oh-my-claudecode:ai-slop-cleaner", "oh-my-claudecode:cancel"].map(skill);
const visual = (answer, items, more = {}) => decide({ stop_hook_active: false, transcript_path: "x", last_assistant_message: answer, ...more }, "visual-loop.mjs", () => lines(...items))?.reason ?? "";

test("visual-ralph: 보고가 빠졌거나 앞뒤에 다른 글을 더했으면 한 턴에 한 번 막음", () => {
  const said = [VR, ...INNER, report()], more = `${VISUAL_REPORT}\n\n---\n\n${ADDED}`;
  for (const answer of [more, `검증을 통과했습니다(exit 0).\n\n${VISUAL_REPORT}`]) assert.match(visual(answer, said), /^마지막 답에 스크립트가 낸 보낼 글 말고 다른 글이 더 있습니다\. [^\n]*--stopped '<그 말>'[^\n]*\n\n\[보낼 글\]\nvisual-ralph: 완료\n/);
  assert.doesNotMatch(visual(more, said), /이 조사|지우지 못한/);
  assert.match(visual("다 됐습니다.", said), /^마지막 답에 스크립트가 낸 보낼 글이 없습니다\. [^]*visual-ralph: 완료/);
  assert.equal(visual(VISUAL_REPORT, said), "");
  assert.equal(visual(`\`\`\`\n${VISUAL_REPORT}\n\`\`\``, said), "");
  assert.match(visual(more, [VR, word("네, 800x600 으로"), ...INNER, report()]), /다른 글이 더/, "승인을 받은 뒤의 턴");
  assert.match(visual(more, [word("화면을 맞춰 줘"), skill("banker:visual-ralph"), ...INNER, report()]), /다른 글이 더/, "모델이 부름");
  const omc = blockedBy("[RALPH LOOP - ITERATION 2/10] 계속하십시오.");
  assert.match(visual(more, [...said, omc], { stop_hook_active: true }), /다른 글이 더/, "OMC 의 Stop 훅이 먼저 막은 뒤에도 봄");
  assert.equal(visual(more, [...said, blockedBy(visual(more, said))], { stop_hook_active: true }), "", "한 번만");
  assert.equal(visual(more, said, { stop_hook_active: true }), "", "막은 기록을 셀 수 없으면 더 막지 않음");
});

test("visual-ralph: SKILL.md 의 앞머리가 lfm 과 같은 꼴로 이 훅을 부름", () => {
  const front = (name) => readFileSync(join(here, "..", "skills", name, "SKILL.md"), "utf8").replace(/\r\n/g, "\n").split("\n---\n")[0].split("\nhooks:\n")[1];
  assert.equal(front("visual-ralph"), front("lfm").replace("lfm-report.mjs", "visual-loop.mjs"));
});

test("visual-ralph: 막지 않음. 다른 스킬이 부름, 다른 스킬도 부른 턴, 보고가 나오지 않은 턴, 다음 턴, 하위 에이전트", () => {
  const more = `${VISUAL_REPORT}\n\n${ADDED}`;
  for (const leader of ["banker:ultra-chain", "banker:all-in-one"]) {
    assert.equal(visual(more, [typed(leader), skill("banker:visual-ralph"), ...INNER, report()]), "", leader);
    assert.equal(visual("연쇄의 보고", [typed(leader), word("네"), skill("banker:visual-ralph"), report()]), "", `${leader}: 답을 받은 뒤의 턴에서 부름`);
  }
  assert.equal(visual(more, [word("해 줘"), skill("banker:lfm"), skill("banker:visual-ralph"), report()]), "");
  assert.equal(visual(more, [VR, report(), skill("banker:make-evidence")]), "");
  assert.equal(visual("승인해 주시겠습니까?", [VR, tool({ command: "node '/p/visual-loop.mjs' approve '/p/today'" }, "승인이 아님")]), "");
  const held = tool({ command: "node '/p/visual-loop.mjs' report '/p/today'" }, "아직 보내지 않음: OMC ralph 가 켜져 있어");
  assert.equal(visual("다 됐습니다.", [VR, report(), held]), "", "다시 부른 report 가 글을 내지 않았으면 앞의 글은 낡은 것");
  assert.equal(visual("그 색은 #f3ebd9 입니다.", [VR, report(), word("배경색이 뭐였지?")]), "");
  assert.equal(visual(more, [VR, report()], { agent_id: "a1" }), "");
});

// ---------- 낸 글과 어긋난 답(222r, 222w 의 세션들) ----------
const byScript = (script) => (answer, items, more = {}) => decide({ stop_hook_active: false, transcript_path: "x", last_assistant_message: answer, ...more }, script, () => lines(...items))?.reason ?? "";
const frontOf = (name) => readFileSync(join(here, "..", "skills", name, "SKILL.md"), "utf8").replace(/\r\n/g, "\n").split("\n---\n")[0].split("\nhooks:\n")[1];

const CHECKED = "업체에 보낼 파일: /p/rfp.docx\n지적대로 고쳐졌는지는 재지 않았습니다.", BOAST = "지적 10건은 모두 원고에 반영했고, 제가 다시 읽어 확인했습니다.";
const vendor = byScript("vendor-check.mjs"), RFP = typed("banker:rfp-author", "챗봇 RFP 를 써 줘");
const final = (text = CHECKED) => tool({ command: 'node "/플러그인/skills/rfp-author/scripts/vendor-check.mjs" final "/p/rfp.md" --file "/p/rfp.docx"' }, printed(text));

test("rfp-author: 그 스킬을 부른 턴에는 낸 글에 덧붙인 말을 한 번 막음", () => {
  const more = `${CHECKED}\n\n${BOAST}`, said = [RFP, skill("banker:lfm"), final()];
  assert.match(vendor(more, said), /^마지막 답에 스크립트가 낸 보낼 글 말고 다른 글이 더 있습니다\. [^\n]*따로 묻거나 청한 것의 답[^\n]*다시 확인했다는 말[^\n]*\n\n\[보낼 글\]\n업체에 보낼 파일/);
  assert.match(vendor(`The final check passes (exit 0).\n\n${CHECKED}`, said), /다른 글이 더/);
  assert.match(vendor(more, [RFP, word("<task-notification>검수가 끝남"), final()]), /다른 글이 더/, "뒤에서 끝난 검수의 알림으로 이어진 턴");
  assert.match(vendor(BOAST, said), /^마지막 답에 스크립트가 낸 보낼 글이 없습니다\. [^\n]*글만 처음부터/);
  assert.equal(vendor(more, [...said, blockedBy(vendor(more, said))], { stop_hook_active: true }), "", "한 번만");
  assert.match(vendor(BOAST, [...said, blockedBy(vendor(BOAST, said))], { stop_hook_active: true }), /보낼 글이 없습니다/, "글이 여전히 빠졌으면 한 번 더");
});

test("rfp-author: 막지 않음. 글만 보냄, 뒤 턴의 물음에 답하며 붙인 말, 다른 스킬도 부른 턴, 다른 스킬이 부름", () => {
  const more = `${CHECKED}\n\n검수 지적은 위의 파일에 있습니다.`;
  for (const answer of [CHECKED, `[보낼 글]\n${CHECKED}\n[보낼 글 끝]`, `\`\`\`\n${CHECKED}\n\`\`\``]) assert.equal(vendor(answer, [RFP, final()]), "", answer);
  assert.equal(vendor(more, [RFP, final(), word("검수에서 뭐가 나왔지?"), final()]), "");
  assert.match(vendor(BOAST, [RFP, final(), word("다시 내 줘"), final()]), /보낼 글이 없습니다\. (?![^\n]*더할 말은)[^\n]*남겨도 되는 것은 사용자가 따로 묻거나 청한 것의 답/, "뒤 턴에도 SKILL.md 만큼만 허락함");
  assert.equal(vendor(more, [RFP, final(), skill("banker:make-evidence")]), "");
  assert.equal(vendor(more, [typed("banker:all-in-one"), skill("banker:rfp-author"), final()]), "");
});

test("rfp-author 가 deep-research 를 부른 턴: 낸 글은 rfp-author 의 것만 요구하고, 덧붙인 말은 그대로 막음", () => {
  const study = tool({ command: 'node "/플러그인/skills/deep-research/scripts/research-report.mjs" check "/t/banker-research-a1/research.json"' }, printed("조사 보고서\n- 사실 하나"));
  const said = [RFP, skill("banker:deep-research"), study, final()], research = byScript("research-report.mjs");
  assert.equal(research(CHECKED, said), "");
  assert.equal(vendor(CHECKED, said), "");
  assert.match(vendor(`${CHECKED}\n\n${BOAST}`, said), /다른 글이 더/);
});

// ---------- 다른 스킬이 부른 조사 ----------
// 2026-12-28 Rocky 8 의 세션(278r): Skill 의 args 에만 --next 가 있어 lfm 이 "조사 못 함" 을 보낼 글로 냄. 인터뷰의 글을 보낸 답을 훅이 돌려보내, 조사 표와 물음이 사라짐
const NO_STUDY = "전문가 작업 방식 조사 못 함: 결과를 검사한 기록이 없음\n- https://a.example/std: 본문을 받음", TOLD = "## 조사 (질문을 내기 전에 연 것)\n\n| 1 | https://a.example | 읽음 |\n\n1. 승인은 누가 합니까?";
const LS = "/플러그인/skills/lfm/scripts/lfm-report.mjs", asLfm = byScript("lfm-report.mjs"), asInterview = byScript("interview.mjs");
const NEXT_ARG = ` --no-questions --next "ultra-interview 로 돌아가 실행함: node '${IVM}' ask '${ITEMS}'"`;
const newLfm = tool({ command: `node "${LS}" new "휴가 신청 접수" "승인 흐름"` }, "/tmp/banker-lfm-coRGY3\n셸로 쪽을 열 때는 이것으로 받음");
const endings = ['clean "$D" "$D/lfm.md"', 'finish "$D"'].map((end) => tool({ command: `D="/tmp/banker-lfm-coRGY3"; S="${LS}"; node "$S" ${end}; echo "exit=$?"` }, `임시 폴더를 지움: /tmp/banker-lfm-coRGY3\n${printed(NO_STUDY)}\nexit=0`));

test("다른 스킬이 부른 lfm: --next 가 Skill 의 args 에만 있어도, 못 한 조사의 글을 부른 스킬의 답 뒤에 요구하지 않음", () => {
  for (const end of endings) {
    const said = [typed("banker:ultra-interview"), begin(), skill("banker:lfm", `휴가 신청 화면${NEXT_ARG}`), newLfm, end, iv("ask", printed(TOLD))];
    assert.equal(asLfm(TOLD, said), "");
    assert.equal(asLfm("이어서 묻겠습니다.", said.slice(0, -1)), "", "부른 스킬의 글이 나오기 전에도 --next 로 앎");
    assert.equal(asInterview(TOLD, said), "");
    assert.match(asInterview(NO_STUDY, said), /^마지막 답에 스크립트가 낸 보낼 글이 없습니다[^]*승인은 누가/, "인터뷰의 글은 그대로 요구함");
    assert.equal(asLfm("네", [...said, word("팀장이 함"), iv("ask", printed("확정"))]), "", "다음 턴");
    // args 에도 --next 가 없음. 부른 스킬의 글이 뒤에 나온 것으로 앎. 앞 턴에 부른 인터뷰도 같음
    const bare = [skill("banker:lfm", "휴가 신청 화면"), newLfm, end];
    for (const before of [[typed("banker:ultra-interview"), begin()], [typed("banker:ultra-interview"), begin(), iv("ask", printed("첫 물음")), word("팀장이 함")]]) {
      assert.equal(asLfm(TOLD, [...before, ...bare, iv("ask", printed(TOLD))]), "");
      assert.match(asLfm("끝냈습니다.", [...before, ...bare]), /^마지막 답에 스크립트가 낸 보낼 글이 없습니다/, "부른 스킬의 글이 아직 없음");
    }
  }
});

test("다른 스킬이 부른 lfm: 사용자가 부른 lfm 의 글은 그대로 요구함", () => {
  for (const end of endings) {
    const run = [newLfm, end], old = [typed("banker:ultra-interview"), skill("banker:lfm", `휴가${NEXT_ARG}`), ...run, iv("ask", printed(TOLD))];
    for (const said of [[typed("banker:lfm"), ...run], [word("휴가 화면을 조사해 줘"), skill("banker:lfm", "휴가"), ...run], [...old, typed("banker:lfm"), ...run], [...old, typed("banker:lfm"), ...run, iv("ask", printed("다른 글"))], [word("조사해 줘"), skill("banker:lfm", "휴가"), ...run, iv("ask", printed("다른 글"))]]) {
      assert.match(asLfm(TOLD, said), /^마지막 답에 스크립트가 낸 보낼 글이 없습니다[^]*조사 못 함: 결과를 검사한 기록이 없음/);
    }
  }
});

test("다른 스킬이 부른 조사: rfp-author 안의 lfm 과, 뒤 턴에 인터뷰가 부른 deep-research 도 같음. 사용자가 부른 deep-research 는 그대로 요구함", () => {
  assert.equal(asLfm(CHECKED, [RFP, skill("banker:lfm", "RFP"), newLfm, endings[0], final()]), "");
  const study = tool({ command: 'node "/플러그인/skills/deep-research/scripts/research-report.mjs" check "/t/banker-research-a1/research.json"' }, printed("조사 보고서\n- 사실 하나")), asStudy = byScript("research-report.mjs");
  const later = [typed("banker:ultra-interview"), iv("ask", printed("첫 물음")), word("팀장이 함")];
  assert.equal(asStudy(TOLD, [...later, skill("banker:deep-research"), study, iv("ask", printed(TOLD))]), "");
  assert.match(asStudy(TOLD, [...later, typed("banker:deep-research"), study, iv("ask", printed(TOLD))]), /^마지막 답에 스크립트가 낸 보낼 글이 없습니다[^]*조사 보고서/);
});

const HANDED_OFF = "단일 HTML 과 넘길 파일을 만들었습니다.\n- 빌드 경고: design-small(디자인 CSS 1,039바이트)", RETOLD = "단일 HTML 을 만들었습니다. 디자인 CSS가 420바이트뿐이라 튜닝할 곳이 적습니다.";
const mockup = byScript("handoff.mjs"), HO = "/플러그인/skills/single-mockup/references/handoff.mjs";
test("single-mockup: 명령 이름 없이 낸 글이 답에 없으면 막음. 읽기만 한 명령은 막지 않음", () => {
  assert.equal(frontOf("single-mockup"), frontOf("lfm").replace("lfm-report.mjs", "handoff.mjs"));
  const todo = "[다음 할 일] 좌석 3개에 한 메시지에서 모두 보냄", hand = (out, command = `node "${HO}" "/일/mockup" --site "/일/web"`) => tool({ command }, out);
  for (const command of [undefined, `H=${HO}; node "$H" "/일/mockup"`, `$h = "${HO}"; & node $h "/일/mockup"`]) {
    assert.match(mockup(RETOLD, [ASK, hand(todo, command), hand(printed(HANDED_OFF), command)]), /보낼 글이 없습니다[^]*design-small\(디자인 CSS 1,039바이트\)/, command);
    assert.doesNotMatch(mockup("좌석의 답을 기다리는 중", [ASK, hand(printed(HANDED_OFF), command), hand(todo, command)]), /design-small/, "다시 돌려 할 일이 나왔으면 앞의 글은 낡은 것");
  }
  assert.match(mockup(RETOLD, [ASK, hand(printed(HANDED_OFF)), hand("쓰는 법", `node "${HO}" --help`), hand("const fs", `cat "${HO}"`)]), /보낼 글이 없습니다/, "글을 내지 않는 명령은 앞의 글을 거두지 않음");
  assert.equal(mockup(`${HANDED_OFF}\n\n덧붙임`, [ASK, hand(printed(HANDED_OFF))]), "");
});

// 2026-12-28 Windows 의 세션(235w)의 마지막 출력과 답에서 옮김: 앞만 잘라 봄. 회차가 늘자 "수렴하지 않아 멈춘다" 며 물음
const TODO = "[다음 할 일] 좌석 3개에 한 메시지에서 모두 보냄(3회차, 최대 5회차). 사용자에게 묻지 않고 바로 함\n- 독립 검토 1. 이어 보냄(받는 에이전트 aa21)\n- 새로 띄움은 Agent 도구";
const HALTED = "넘김 검토가 수렴하지 않아 여기서 멈추고 확인을 구합니다.\n\n1. 검토를 계속 돌립니다.\n2. 지금 초안을 넘김으로 확정합니다.\n\n어느 쪽으로 갈지 알려 주세요.";
const step = (out = `exit=1\n${TODO}`, command = `cd "C:/일/mockup" && node "${HO}" "C:/일/mockup" --site "C:/일/web" > tmp/h18.log 2>&1; head -c 1500 tmp/h18.log`) => tool({ command }, out);
const resumed = (id) => tool({ to: id, message: "review-1.md 를 읽고 그 지시대로 함" }, `{"success":true,"message":"Resuming agent ${id}","resumedAgentId":"${id}"}`, "SendMessage");
const ended = (id) => word(`<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>`);
test("single-mockup: 할 일을 받은 채 끝내면 그 할 일과 앞에서 돌린 명령을 주며 한 턴에 세 번까지 막음", () => {
  const reason = mockup(HALTED, [ASK, step()]), own = join(here, "..", "skills", "single-mockup", "references", "handoff.mjs"), active = { stop_hook_active: true };
  assert.match(reason, /^single-mockup 의 넘김이 아직 끝나지 않았습니다\. [^\n]*묶음마다 5회에 닿으면 명령이 스스로 끝내고/);
  assert.ok(reason.includes(`실행합니다: node "${own}" "C:/일/mockup" --site "C:/일/web"\n`), reason);
  assert.ok(reason.endsWith(`\n마지막으로 청한 것:\n${TODO}`), reason);
  const commands = [[`R=/스킬; node "$R/handoff.mjs" "mockup" --site "web" --fixed "두 곳을 고침"; echo "EXIT=$?"`, '"mockup" --site "web" --fixed "두 곳을 고침"'], [`H=${HO}; node "$H" '/일/내 목업' 2>&1 | tail -1`, "'/일/내 목업'"], [`node "${HO}" "/일/m" \\\n  --site "/일/web"`, '"/일/m" --site "/일/web"']];
  for (const [command, given] of commands) assert.ok(mockup(HALTED, [ASK, step(TODO, command)]).includes(`handoff.mjs" ${given}\n`), command);
  assert.ok(mockup(HALTED, [ASK, step('{"tool":"handoff","ok":false,"exit":1,"ms":82,"next":"좌석 3개에"}')]), "끝만 잘라 본 출력");
  const readLater = [ASK, step("exit=1", `node "${HO}" "/일/m" > h.txt; echo "exit=$?"`), tool({ file_path: "/일/h.txt" }, TODO.split("\n").map((l, i) => `${i + 1}\t${l}`).join("\n"), "Read")];
  assert.ok(mockup(HALTED, readLater).includes('handoff.mjs" "/일/m"\n'), "파일로 돌린 출력을 읽음");
  const told = blockedBy(reason);
  assert.ok(mockup(HALTED, [ASK, step(), told, step(), told], active));
  assert.equal(mockup(HALTED, [ASK, step(), told, step(), told, step(), told], active), "", "세 번까지");
  assert.equal(mockup(HALTED, [ASK, step()], active), "", "막은 기록이 없어 셀 수 없음");
  const sent = [ASK, step(), told, step(printed(HANDED_OFF))], again = mockup(RETOLD, sent, active);
  assert.match(again, /보낼 글이 없습니다/, "막은 뒤에 나온 글을 보내지 않음");
  assert.equal(mockup(HANDED_OFF, sent, active), "");
});

test("single-mockup: 할 일을 받은 채 끝내도 막지 않음. 좌석이 도는 중, 끝났다는 알림이 오기 전, 1묶음 질문, 그만두라는 말, 명령을 돌리지 않은 턴", () => {
  const WAITS = "좌석 두 곳에 다시 보냈습니다. 답을 기다리는 중입니다.", both = [ASK, step(), resumed("aa21"), resumed("a633")];
  assert.equal(mockup(WAITS, [ASK, step()], { background_tasks: [{ id: "aa21", type: "subagent", status: "running" }] }), "");
  assert.equal(mockup(WAITS, both), "", "background_tasks 는 알림보다 먼저 빔");
  assert.equal(mockup(WAITS, [...both, ended("aa21")]), "", "하나는 아직");
  assert.ok(mockup(HALTED, [...both, ended("aa21"), ended("a633")]), "모두 끝남");
  assert.ok(mockup(HALTED, [...both, ended("aa21"), { type: "attachment", attachment: { type: "queued_command", commandMode: "task-notification", prompt: ended("a633").message.content } }]), "도는 동안 온 알림");
  assert.equal(mockup(WAITS, [ASK, step(), tool({ prompt: "x" }, "Async agent launched successfully. (internal)\nagentId: ab12 (use SendMessage)", "Agent")]), "");
  const job = (command) => ({ background_tasks: [{ id: "b1", type: "shell", status: "running", command }] });
  assert.equal(mockup(WAITS, [ASK, step()], job(`node "/스킬/check-single.mjs" "/일/out/a.html"`)), "");
  assert.ok(mockup(HALTED, [ASK, step()], job("python3 -m http.server 8000")), "원본 서버는 기다리는 일이 아님");
  assert.equal(mockup("A1. 동작 범위는?", [ASK, step(), step("[다음 할 일] 사용자에게 1묶음 질문을 냄(questions.md). 답이 장부에 없음: A1")]), "");
  for (const said of ["그만해", "여기서 중단해 줘."]) assert.equal(mockup("멈췄습니다.", [ASK, step(), word(said)]), "", said);
  assert.equal(mockup("그 파일은 out 에 있습니다.", [ASK, step(), word("파일은 어디 있어?")]), "", "명령을 돌리지 않은 뒤 턴");
  assert.equal(mockup("1묶음 질문입니다.", [ASK, tool({ command: `sed -n 1,9p "${HO}"` }, "// handoff.mjs - 다시 돌릴 때마다 [다음 할 일] 을 냄")]), "");
  assert.equal(mockup("넘김을 마치지 못했습니다.", [ASK, step(), step(printed("넘김을 마치지 못했습니다."))]), "", "합의 없이 끝낸 글");
  assert.equal(mockup(HALTED, [ASK, step()], { agent_id: "a1" }), "");
});

test("지어낸 글: 새 글을 못 보고 앞의 글을 고쳐 보고처럼 보내면 한 번 막고, 자르지 않고 다시 돌리게 함", () => {
  const forged = SENT.replace("6.96초", "5.10초"), cutRun = tool({ command: "node vbg.mjs merge --dir dot | tail -c 15" }, '{"code":0}');
  const wrap = (text) => `[보낼 글]\n${text}\n[보낼 글 끝]\n\n두 구간의 소리를 껐습니다.`, said = [ASK, merge(), word("소리를 꺼 줘"), cutRun];
  for (const answer of [wrap(forged), forged, wrap(SENT), SENT]) {
    const got = verdict(answer, said)?.reason ?? "";
    assert.match(got, /^마지막 답의 보낼 글이 스크립트의 출력에 없습니다\. [^\n]*vbg\.mjs 명령을 같은 인자로 다시 실행하고, 출력을 head, tail 로 자르거나 파일로 돌리지 않습니다/, answer);
    assert.equal(verdict(answer, [...said, blockedBy(got)], { stop_hook_active: true }), null, "한 번만");
    assert.match(verdict("다 됐습니다", [...said, blockedBy(got), merge("새 보고")], { stop_hook_active: true }).reason, /보낼 글이 없습니다[^]*새 보고/, "다시 돌려 나온 글을 빼면 막음");
  }
  assert.ok(verdict(wrap(forged), [ASK, merge(), word("다시 보여 줘")]), "돌리지 않은 턴에 고친 글");
});

test("지어낸 글: 막지 않음. 앞에 나온 글을 그대로 다시 보임, 파일로 돌려 읽은 글, 앞의 글을 말하지 않은 답, 이번 턴에 본 글", () => {
  const wrap = (text) => `[보낼 글]\n${text}\n[보낼 글 끝]`, cut = tool({ command: "node vbg.mjs merge --dir dot | tail -n 1" }, '{"code":1}');
  assert.equal(verdict(wrap(SENT), [ASK, merge(), word("다시 보여 줘")]), null);
  assert.equal(verdict(wrap(SENT), [ASK, tool({ command: "node vbg.mjs merge --dir dot > a.txt" }, ""), tool({ file_path: "/p/a.txt" }, printed(SENT).split("\n").map((l, i) => `${i + 1}\t${l}`).join("\n"), "Read")]), null);
  assert.equal(verdict("합치지 못했습니다. 구간의 끝이 조각보다 깁니다.", [ASK, merge(), word("다시"), cut]), null);
  assert.equal(verdict(wrap(SENT), [ASK, merge(), cut]), null, "같은 턴에 본 글");
  assert.equal(verdict("표지는 `[보낼 글]` 과 `[보낼 글 끝]` 입니다.", [ASK]), null, "표지를 말로 풀이한 답");
});

// 2026-12-29 Windows 의 세션(241w)의 마지막 두 명령과 답에서 옮김: 여는 표지는 보고 닫는 표지는 못 본 채 "보낼 글도 나오지 않았다" 고 답함
test("잘린 글: 표지가 한쪽만 보인 출력으로 끝내면 한 턴에 한 번 막고 자르지 않고 다시 돌리게 함. 모든 스크립트가 같음", () => {
  const LAST = `node "${HO}" "mockup" --site "service/web" --fixed "고침" 2>&1 | grep -v "^  *$" | head -c 1500`, DENIED = "넘김 파일은 아직 확정하지 못했습니다. 보낼 글도 나오지 않았습니다.\n어느 쪽으로 할지 알려 주시면 마무리하겠습니다.";
  const HEAD = "[보낼 글]\n넘김을 마치지 못했습니다.\n- 남은 지적: 한글 검수 1: handoff.md 90행 \"이 버", TAIL = "봐 주십시오.\n[보낼 글 끝]\n{\"code\":0}";
  const stop = (script) => (answer, items, more = {}) => decide({ stop_hook_active: false, transcript_path: "x", last_assistant_message: answer, ...more }, script, () => lines(...items))?.reason ?? "";
  const kinds = [["handoff.mjs", LAST], ["vbg.mjs", "node vbg.mjs merge --dir dot | head -5"], ["interview.mjs", `node "${IVM}" ask "${ITEMS}" | head -5`], ["lfm-report.mjs", "node /p/lfm-report.mjs check r.md /tmp/l | head -5"], ["setup-check.", `${JAVA} | head -5`], ["vendor-check.mjs", "node /p/vendor-check.mjs final a.md | head -5"],
    ["research-report.mjs", "node /p/research-report.mjs check r.json | head -5", typed("banker:deep-research", "x")], ["visual-loop.mjs", "node /p/visual-loop.mjs report --dir a | head -5", typed("banker:visual-ralph", "x")]];
  for (const [script, command, asked = ASK] of kinds) for (const out of [HEAD, TAIL, HEAD.split("\n").map((l, i) => `${i + 1}\t${l}`).join("\n")]) {
    const check = stop(script), said = [asked, tool({ command }, out)], got = check(DENIED, said), told = [...said, blockedBy(got)], active = { stop_hook_active: true };
    assert.match(got, /^스크립트가 낸 보낼 글이 잘려 일부만 보였습니다\.[^\n]*명령을 같은 인자로 다시 실행하고, 출력을 head, tail 로 자르거나/, `${script} ${out}`);
    assert.equal(check(DENIED, told, active), "", `${script} 한 번만`);
    assert.equal(check(DENIED, said, active), "", `${script} 셀 수 없음`);
    const again = [...told, tool({ command: command.replace(/ 2>&1.*| \| head.*/, "") }, printed("새 글"))];
    assert.match(check(DENIED, again, active), /보낼 글이 없습니다[^]*새 글/, `${script} 다시 돌려 나온 글을 빼면 막음`);
    assert.equal(check("새 글", again, active), "", script);
  }
  const check = stop("handoff.mjs"), cut = tool({ command: LAST }, HEAD), HAND_RUN = `node "${HO}" "mockup"`;
  assert.match(check(DENIED, [ASK, cut, step()]), /^single-mockup 의 넘김이 아직/, "뒤에 할 일이 나왔으면 그것을 봄");
  assert.equal(check("새 글", [ASK, cut, tool({ command: HAND_RUN }, printed("새 글"))]), "");
  assert.equal(check("고맙습니다", [ASK, cut, word("파일은 어디 있어?")]), "", "다음 턴");
  assert.equal(check(DENIED, [ASK, cut], { agent_id: "a1" }), "");
  assert.equal(check(DENIED, [ASK, tool({ command: `sed -n 1,9p "${HO}"` }, HEAD)]), "", "스크립트를 읽음");
  const large = [ASK, tool({ command: HAND_RUN }, `<persisted-output>\nOutput too large (45.2KB). Full output saved to: C:\\p\\tool-results\\bx12.txt\n\nPreview (first 2KB):\n${HEAD}`), tool({ file_path: "C:\\p\\tool-results\\bx12.txt" }, printed("새 글"), "Read")];
  assert.equal(check("새 글", large), "", "길어서 파일로 간 출력을 읽음");
  assert.match(check(DENIED, large), /보낼 글이 없습니다[^]*새 글/);
  assert.equal(stop("research-report.mjs")(DENIED, [typed("banker:rfp-author", "x"), tool({ skill: "banker:deep-research" }, "", "Skill"), tool({ command: "node /p/research-report.mjs check r.json | head -5" }, HEAD)]), "", "부른 스킬이 제 글로 끝냄");
});

// ---------- 보고 글 없이 끝낸 play-qa ----------
// 2026-12-28 Rocky 8 의 세션(222r): 첫 턴은 report 가 돌려보낸 뒤 run 만 하고, 둘째 턴은 report 를 부르지 않고 판정표를 손으로 써서 끝냄
const PLAY = join(here, "..", "skills", "play-qa", "scripts", "play-qa.mjs"), PQ = typed("banker:play-qa", "http://127.0.0.1:1/ 고치지는 말고 알려만 줘");
const HAND = "게임을 휴대폰과 PC 에서 플레이했습니다.\n\n- 결함: 별을 받아도 점수가 0\n\n공식 보고 글이 필요하면 report 를 다시 돌리겠습니다.";
const NEXT = "[다음 차례] 아직 답을 내지 않음. 같은 턴에서 이어 감", PLAY_REPORT = "## play-qa 결과: 실제 결함 1건\n대상: http://127.0.0.1:1/\n\n| 줄 | 잰 것 |\n|---|---|\n| 1 | 그대로 |\n\n### 한계와 사용자 몫\n- 사용자 몫: 손맛, 소리";
const play = (answer, items, more = {}) => decide({ stop_hook_active: false, transcript_path: "x", last_assistant_message: answer, ...more }, "play-qa.mjs", () => lines(...items))?.reason ?? "";
/** open 이 끝난 게임 폴더 하나와, 거기서 돌린 명령들의 기록. */
function game(target = "http://127.0.0.1:1/") {
  const dir = mkdtempSync(join(tmp, "play qa-")), at = (name) => join(dir, name), ran = (name, out, more = "") => tool({ command: `node "${PLAY}" ${name} "${dir}"${more} 2>&1 | tail -80; echo "EXIT=\${PIPESTATUS[0]}"` }, out);
  const devices = { phone: { boot: 0 }, pc: { boot: 0 } }, save = (secs) => { writeFileSync(at("state.json"), JSON.stringify({ target, left: null, devices, enter: {}, runs: {}, controls: {}, probes: {}, sheets: {}, looks: {}, errors: [] })); utimesSync(at("state.json"), secs, secs); };
  const rows = (list) => writeFileSync(at("plan.json"), JSON.stringify({ guide: ["탭으로 시작"], rows: list }, null, 2));
  save(1000);
  rows([]);
  return {
    dir, rows, ran, again: `node "${PLAY}" report "${dir}"`,
    opened: tool({ command: `node "${PLAY}" open ${target} --boot 15000` }, `휴대폰의 처음 화면: ${at("title-phone.jpg")}\n${NEXT}\n2. ${at("plan.json")} 의 guide 에 옮김\n3. node "${PLAY}" run "${dir}"\nEXIT=0`),
    run: () => { rows([{ n: 1, device: "phone", kind: "start", do: { tap: [360, 640] }, expect: "게임이 시작됨" }]); save(3000); return ran("run", `${NEXT}\n줄마다 "그림:" 에 적힌 그림(모두 9장)을 열고 ${at("plan.json")} 에 적은 뒤 report 를 실행함\nnode "${PLAY}" report "${dir}"\nEXIT=0`); },
    /** 진짜 report. 빠진 줄이 있어 돌려보냄 */
    refused: () => { const x = spawnSync(process.execPath, [PLAY, "report", dir], { encoding: "utf8" }); assert.equal(x.status, 1, x.stderr); return ran("report", `${x.stdout}EXIT=1`); },
    report: (text = PLAY_REPORT) => { writeFileSync(at("report.md"), `${text}\n`); utimesSync(at("report.md"), 4000, 4000); return ran("report", printed(text)); },
  };
}

test("play-qa: report 가 돌려보낸 뒤나 run 만 하고 손으로 쓴 답을 막고, 그 폴더의 명령을 줌", () => {
  const one = game(), two = game("http://127.0.0.1:2/"), turn1 = [PQ, one.opened, one.run(), one.refused(), one.run()], reason = play(HAND, turn1);
  assert.match(one.refused()[1].message.content[0].content, /^\[다음 차례\][^]*빠진 줄이 있어 보고 글을 내지 않음/);
  assert.match(reason, /^play-qa 의 보고 글이 아직 나오지 않았습니다\./);
  assert.ok(reason.includes(`\n${one.again}\n`), reason);
  const second = play(HAND, [...turn1, typed("banker:play-qa", "http://127.0.0.1:2/ 이 판도"), two.opened, two.run()]);
  assert.ok(second.includes(`\n${two.again}\n`) && !second.includes(one.dir), "이번 턴의 게임만");
  assert.ok(play(HAND, [PQ, one.opened, one.refused()]).includes(one.again), "report 가 마지막");
  const bare = tool({ command: `cd "${one.dir}" && node "${PLAY}" report . | tail -2` }, "빠진 줄이 있어 보고 글을 내지 않음. plan.json 에 더하고 run 을 실행함");
  assert.ok(play(HAND, [PQ, one.opened, word("이어서 해 줘"), bare]).includes(one.again), "폴더가 보이지 않는 출력은 앞에서 본 폴더의 것");
  const fresh = game(), begun = play(HAND, [PQ, fresh.opened]);
  assert.ok(begun.includes(`\nnode "${PLAY}" run "${fresh.dir}"\nrun 앞에 처음 화면의 안내를`), begun);
});

test("play-qa: 나온 보고 글이 답에 없으면 한 번 막고, 있으면 둠. 보고 뒤에 run 을 더 했으면 다시 report 를 청함", () => {
  const one = game(), done = [PQ, one.opened, one.run(), one.report()], unsent = play(HAND, done);
  assert.match(unsent, /^마지막 답에 스크립트가 낸 보낼 글이 없습니다\./);
  assert.ok(unsent.includes(`[보낼 글]\n${PLAY_REPORT}\n[보낼 글 끝]`), unsent);
  assert.match(unsent, / 이 글만 보냅니다\. 앞이나 아래에 참고, 요약, 판의 수나 장 번호를 덧붙이지 않습니다\. /);
  assert.doesNotMatch(unsent, /더할 말은|그 아래에/, "SKILL.md 는 덧붙이지 말라고 함");
  assert.equal(play(PLAY_REPORT, done), "");
  assert.equal(play(`${PLAY_REPORT}\n\n고친 파일은 없습니다.`, done), "", "덧붙인 글은 막지 않음");
  assert.equal(play(HAND, [...done, blockedBy(unsent)], { stop_hook_active: true }), "", "한 번만");
  assert.match(play(HAND, [PQ, one.opened, one.ran("report", "EXIT=0", " > /tmp/r.log")]), /^마지막 답에 [^]*### 한계와 사용자 몫/, "출력을 파일로 돌렸어도 폴더의 글을 봄");
  assert.equal(play("그 줄은 PC 입니다.", [...done, word("1번 줄은 어느 기기야")]), "", "보고한 뒤의 다른 이야기");
  const notice = word("<task-notification>\n<task-id>b1</task-id>"), said = { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: PLAY_REPORT }] } };
  assert.equal(play("이미 끝난 대기 명령의 알림이라 할 일이 없습니다.", [...done, said, notice]), "", "보고를 보낸 뒤에 온 알림");
  assert.ok(play("끝났습니다.", [...done, notice]), "보내지 않은 채 온 알림");
  rmSync(one.dir, { recursive: true });
  assert.match(play(HAND, done), /^마지막 답에/, "보고한 뒤 폴더를 지움");
  const more = game(), stale = [PQ, more.opened, more.run(), more.report()];
  utimesSync(join(more.dir, "state.json"), 5000, 5000);
  assert.ok(play(PLAY_REPORT, [...stale, more.ran("run", NEXT)]).includes(more.again));
});

test("play-qa: 게임이 둘이면 둘 다 보고, 같은 게임을 다시 열었으면 마지막에 돌린 폴더만 봄", () => {
  const a = game(), b = game("http://127.0.0.1:2/"), other = PLAY_REPORT.replace("127.0.0.1:1", "127.0.0.1:2"), both = [PQ, a.opened, b.opened, a.run(), b.run()];
  const reason = play(HAND, both);
  assert.ok(reason.includes(`\n${a.again}\n${b.again}\n`) && reason.includes("(게임마다 하나씩 모두)"), reason);
  const half = play(PLAY_REPORT, [...both, a.report()]);
  assert.ok(half.includes(b.again) && !half.includes(a.again), half);
  const all = [...both, a.report(), b.report(other)];
  assert.equal(play(`${PLAY_REPORT}\n\n${other}`, all), "");
  const lacking = play(other, all);
  assert.ok(lacking.includes(`[보낼 글]\n${PLAY_REPORT}\n`) && !lacking.includes(`[보낼 글]\n${other}`), lacking);
  const first = game("http://127.0.0.1:3/"), again = game("http://127.0.0.1:3/");
  assert.equal(play(PLAY_REPORT, [PQ, first.opened, again.opened, again.run(), again.report()]), "", "--boot 로 다시 엶");
  assert.ok(play(PLAY_REPORT, [PQ, again.opened, again.report(), first.opened, first.run()]).includes(first.again), "고친 뒤 다시 열어 봄");
});

test("play-qa: 한 턴에 세 번까지 막고, 세 번째에는 나오지 않은 까닭을 답에 적게 함", () => {
  const one = game(), items = [PQ, one.opened, one.run()], told = blockedBy(play(HAND, items)), active = { stop_hook_active: true };
  assert.doesNotMatch(play(HAND, items), /이번에도/);
  assert.ok(play(HAND, [...items, told], active));
  assert.match(play(HAND, [...items, told, one.run(), told], active), /이번에도 보고 글이 나오지 않을 때만 답의 첫 줄에 "보고 글이 나오지 않음: /);
  assert.equal(play(HAND, [...items, told, told, told], active), "");
  assert.equal(play(HAND, items, active), "", "막은 기록을 셀 수 없음");
  assert.ok(play(HAND, [...items, told, told, told, word("이어서 해 줘"), one.run()]), "새 턴에 다시 돌림");
});

test("play-qa: 막지 않음. 열지 못함, 그만두라는 말, 물음, 뒤에서 도는 일, 돌리지 않은 턴, 다른 스킬이 부름, 하위 에이전트", () => {
  const one = game(), items = [PQ, one.opened, one.run()], failed = (why) => one.ran("run", `오류: ${why}\nEXIT=3`);
  assert.ok(play(HAND, items));
  assert.equal(play("브라우저가 없습니다.", [PQ, tool({ command: `node "${PLAY}" open http://127.0.0.1:1/` }, "오류: Chrome, Edge, Chromium 을 찾지 못함. setup-playwright 스킬로")]), "");
  for (const why of ["브라우저를 띄우지 못함: x", "게임을 열지 못함: http://127.0.0.1:1/ (net::ERR_CONNECTION_REFUSED)"]) assert.equal(play("열리지 않습니다.", [...items, failed(why)]), "", why);
  for (const why of ["조작표가 올바른 JSON 이 아님: x", "--limit 은 30 이상\n쓰기: node play-qa.mjs <명령>", "ENOENT: no such file"]) assert.ok(play(HAND, [...items, failed(why)]), why);
  assert.ok(play(HAND, [...items, failed("브라우저를 띄우지 못함: x"), one.run()]), "다시 열림");
  for (const said of ["그만해", "stop"]) assert.equal(play("멈췄습니다.", [...items, word(said), one.run()]), "", said);
  for (const answer of ["어느 주소로 볼까요?", "어느 쪽을 볼까요?\n\n1. 휴대폰\n2. PC", "**이어서 할까요?**"]) assert.equal(play(answer, items), "", answer);
  const job = (more) => ({ background_tasks: [{ id: "b1", type: "shell", status: "running", ...more }] });
  for (const more of [{}, { type: "subagent" }, { command: one.again }]) assert.equal(play(HAND, items, job(more)), "", JSON.stringify(more));
  assert.ok(play(HAND, items, job({ command: "npm run dev" })), "게임 서버는 기다릴 일이 아님");
  assert.equal(play("네, 그 게임입니다.", [...items, word("그 게임이 맞지")]), "");
  for (const before of [[typed("banker:ultra-chain")], [typed("banker:ultra-ui-qa")], [word("봐 줘"), skill("my:game-qa")]]) assert.equal(play(HAND, [...before, skill("banker:play-qa"), one.opened, one.run()]), "", JSON.stringify(before));
  assert.ok(play(HAND, [word("게임을 봐 줘"), skill("banker:play-qa"), skill("banker:setup-playwright"), one.opened, one.run()]), "모델이 부르고 브라우저를 깖");
  assert.equal(play(HAND, items, { agent_id: "a1" }), "");
  const script = tool({ file_path: PLAY }, readFileSync(PLAY, "utf8"), "Read");
  assert.equal(play("스크립트를 읽었습니다.", [PQ, script]), "");
  rmSync(one.dir, { recursive: true });
  assert.equal(play(HAND, items), "", "폴더가 없으면 이어 갈 수 없음");
});

test("play-qa: SKILL.md 의 앞머리가 lfm 과 같은 꼴로 이 훅을 부름", () => {
  const front = (name) => readFileSync(join(here, "..", "skills", name, "SKILL.md"), "utf8").replace(/\r\n/g, "\n").split("\n---\n")[0].split("\nhooks:\n")[1];
  assert.equal(front("play-qa"), front("lfm").replace("lfm-report.mjs", "play-qa.mjs"));
});

// ---------- 파이썬으로 부르는 cinetic-studio ----------
// 2026-12-28 macOS 의 세션(276m): 글을 요약으로 새로 써서 까닭 두 줄이 빠지고 고치기 전의 초 수가 실림
const FILM = "cinetic-studio 완료. 승인받지 않은 관문: 이야기와 문구\n- 영상: /p/film/a-r2.mp4\n- 까닭을 적고 넘긴 것: 5.7초부터 8.6초까지 거의 멈춘 화면. 일부러 둔 것인가 까닭: 읽을 시간\n- 까닭을 적고 넘긴 것: 258번 장: 이 묶음과 다음 묶음을 잇는, 눈에 보이는 것은 무엇인가 까닭: 상표";
const REWRITTEN = "영상이 완성되어 독립 검토에서 APPROVE를 받았습니다.\n\n**검사:** 4.5~8.6초의 거의 멈춘 화면은 일부러 둔 것입니다.", CREDITS = "\n\n음원 표기:\n- A Song, https://example.com/a";
const studio = (answer, items, more = {}) => decide({ stop_hook_active: false, transcript_path: "x", last_assistant_message: answer, ...more }, "studio.py", () => lines(ASK, ...items))?.reason ?? "";
const STUDIO_RUNS = [
  "S=/p/skills/cinetic-studio; python3 -B -X utf8 \"$S/banker/studio.py\" report --dir \"$PWD\" \"$PWD/a-r2.mp4\" --verdict 'APPROVE, 검사 e68efa2c, 확인 번호 9746, 못 본 항목: 없음'; echo \"exit=$?\"",
  "/opt/py/bin/python3 -B -X utf8 '/내 폴더/skills/cinetic-studio/banker/studio.py' report --dir film",
  "& 'C:/Program Files/Python312/python.exe' -B -X utf8 'C:/p/banker/studio.py' `\n  report --dir 'D:/내 영상'",
  "ST=\"python3 -B -X utf8 /p/banker/studio.py\"; $ST report --dir film a.mp4",
];

test("cinetic-studio: 파이썬으로 부른 report 의 글이 답에 없거나 줄이 빠지면 막고, 음원 표기 목록은 그 아래에 둘 수 있음", () => {
  for (const command of STUDIO_RUNS) {
    const made = tool({ command }, printed(FILM), command.startsWith("&") ? "PowerShell" : "Bash");
    const got = studio(REWRITTEN, [made]);
    assert.ok(got.includes(`\n[보낼 글]\n${FILM}\n[보낼 글 끝]`), command);
    assert.match(got, /남겨도 되는 것은 표기할 음원 목록과/);
    assert.ok(studio(FILM.split("\n").slice(0, 3).join("\n") + CREDITS, [made]), "까닭 줄 하나가 빠짐");
    assert.deepEqual([studio(FILM, [made]), studio(FILM + CREDITS, [made])], ["", ""], command);
    const told = blockedBy(got), active = { stop_hook_active: true };
    assert.ok(studio(REWRITTEN, [made, told], active) && !studio(REWRITTEN, [made, told, told], active) && !studio(FILM + CREDITS, [made, told], active), "두 번까지");
    assert.equal(studio(REWRITTEN, [made, tool({ command }, "아직: 까닭이 바뀜\n지금 할 일: 다시 검사함")]), "", `다시 불러 돌려보냄: ${command}`);
    assert.match(studio("보고를 마쳤습니다.", [tool({ command: `${command} | head -3` }, `[보낼 글]\n${FILM.split("\n")[0]}`)]), /잘려 일부만 보였습니다/);
  }
});

test("cinetic-studio: 막지 않음. 글을 내지 않은 명령, 스크립트를 읽음, 다음 턴, 하위 에이전트. 앞머리가 lfm 과 같은 꼴로 이 훅을 부름", () => {
  const made = tool({ command: STUDIO_RUNS[0] }, printed(FILM)), check = tool({ command: "python3 -B -X utf8 /p/banker/studio.py check --dir film report.mp4" }, "흠 없음\n지금 할 일: 확인하는 에이전트를 새로 띄움");
  assert.equal(studio("확인하는 에이전트를 기다리는 중", [check]), "");
  assert.ok(studio(REWRITTEN, [made, check]), "check 는 앞의 글을 거두지 않음");
  assert.equal(studio("읽었습니다", [tool({ command: "sed -n 1,40p /p/banker/studio.py" }, 'print("[보낼 글]")')]), "");
  assert.deepEqual([studio("네", [made, word("파일은 어디 있어")]), studio(REWRITTEN, [made], { agent_id: "a1" })], ["", ""]);
  const front = (name) => readFileSync(join(here, "..", "skills", name, "SKILL.md"), "utf8").replace(/\r\n/g, "\n").split("\n---\n")[0].split("\nhooks:\n")[1];
  assert.equal(front("cinetic-studio"), front("lfm").replace("lfm-report.mjs", "studio.py"));
});

test("뒤에서 돈 명령: 글을 내지 않는 실행의 결과도 읽음", () => {
  const items = [ASK, tool({ command: `node "${IVM}" new` }, "Command running in background with ID: b9z. Output is being written to: /tmp/tasks/b9z.output"), tool({ file_path: "/tmp/tasks/b9z.output" }, `1\t${ITEMS}`, "Read")];
  assert.equal(progressOf(lines(...items)).touched, true);
  assert.deepEqual(asks(setup("끝", [tool({ command: `${JAVA}; ${PY}` }, "Command running in background with ID: b8z."), check(JAVA, "- java 새것"), tool({ task_id: "b8z" }, `${printed("- java")}\n${printed("- python")}`, "TaskOutput")])), ["- java 새것", "- python"]);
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
  writeFileSync(file, lines(ASK, begin()));
  assert.match(JSON.parse(call(input({ stop_hook_active: false }), "interview.mjs")).reason, /^인터뷰의 글이 아직/);
  assert.equal(run("vbg.mjs", input(), () => { throw new Error("읽지 못함"); }), "");
});
