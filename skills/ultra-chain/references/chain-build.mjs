// What OMC (Claude Code) holds of this session while the chain runs: its real session id, the one next step of a ralph
// that is on, and the modes whose Stop hook would turn the last answer back. One run gave OMC's state tools the number of
// its run folder as the session id: they found nothing, ralph stayed on, and the report never came. Pure Node.
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ralphOn } from "./ralph-signoff.mjs";
import { approved, ralphCalled, readReviews } from "./review-records.mjs";

const STALE = 2 * 60 * 60 * 1000; // as OMC's Stop hook lets go of a state
const MODES = ["ralph", "ralplan"];
/** A path as a command line takes it on every system. What is no text is refused on every system: Windows alone broke on it. */
export function slashed(p) {
  if (typeof p !== "string") throw new TypeError(`경로가 글이 아님: ${p}`);
  return process.platform === "win32" ? p.replaceAll("\\", "/") : p;
}
const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { return null; } };
const changedAt = (file) => { try { return statSync(file).mtimeMs; } catch { return 0; } };

/** This session's id as OMC knows it, or null (Codex, or no Claude Code session). */
export function sessionOf(meta, env = process.env) {
  const id = env.CLAUDE_CODE_SESSION_ID ?? "";
  return meta.runtime !== "codex" && /^[\w-]{4,100}$/.test(id) ? id : null;
}
const fileOf = (repo, session, name) => slashed(join(repo, ".omc", "state", "sessions", session, name));

/** Said where OMC's state tools are about to be called. */
export const sessionLine = (meta, env) => (sessionOf(meta, env)
  ? `OMC 상태 도구(state_write, state_read, state_clear, state_list_active)와 omc 명령의 session_id 는 \`${sessionOf(meta, env)}\` 다. \`${meta.id}\` 는 실행 폴더의 번호이지 세션 번호가 아니다.` : null);

const TOOL = "mcp__plugin_oh-my-claudecode_t__state_clear";
export const clearCall = (mode, session) => `\`${TOOL}\` 를 {"mode": "${mode}", "session_id": "${session}"} 로 부름(목록에 없으면 먼저 \`ToolSearch("select:${TOOL}")\`)`;

/** The modes still on in this session: [{ mode, file }]. */
export function modesOn(meta, env = process.env) {
  const session = sessionOf(meta, env);
  if (!session || !meta.repo) return [];
  return MODES.map((mode) => ({ mode, file: fileOf(meta.repo, session, `${mode}-state.json`) }))
    .filter(({ mode, file }) => (mode === "ralph" ? ralphOn(meta.repo, env) : readJson(file)?.active === true && Date.now() - changedAt(file) < STALE));
}

/** Turns one mode of this session off as OMC's own hook does at its limit (`active: false`); whether it is off now. */
export function turnOff({ file }) {
  try {
    const part = `${file}.${process.pid}`;
    writeFileSync(part, `${JSON.stringify({ ...readJson(file), active: false, last_checked_at: new Date().toISOString() }, null, 2)}\n`);
    renameSync(part, file);
  } catch {
    // held open by another program: the caller says so
  }
  return readJson(file)?.active === false;
}

// The stories of this build in the session's PRD, or null: none written yet, one OMC would not read, or an earlier build's.
function storiesOf(file, since) {
  const prd = readJson(file);
  const whole = prd && ["project", "branchName", "description"].every((k) => typeof prd[k] === "string") && Array.isArray(prd.userStories) && prd.userStories.length;
  return whole && changedAt(file) >= since ? prd.userStories : null;
}

const prdText = (file, { run }) => `코드를 더 고치기 전에 파일 도구로 \`${file}\` 을 씀. 이야기는 ${run}/03-plan.md 의 단계, 기준은 ${run}/02-spec.md 의 수용 기준을 그대로 옮김: `
  + '{"project": "<저장소 이름>", "branchName": "<지금 브랜치>", "description": "<작업 한 줄>", "userStories": [{"id": "US-1", "title": "<제목>", "description": "<할 일>", "acceptanceCriteria": ["<기준>"], "priority": 1, "passes": false}]}. '
  + "이미 만든 코드가 있어도 passes 는 모두 false 로 시작함(feedbackCommands 와 repoQualityClass 는 5단계 2)";

const reviewText = (last, { run }) => `${last?.line ? `앞 검토(${last.label})의 판정이 "${last.line}" 이니 지적을 고친 뒤, ` : ""}\`Agent\` 로 subagent_type \`oh-my-claudecode:critic\` 검토자 하나를 띄워 구현을 판정받음(좌석 critic#<i> 는 그 뒤임). `
  + `지시에 넣을 것: 파일을 고치지 말 것, ${run}/03-plan.md 와 02-spec.md 의 경로, 바뀐 파일 목록과 새 파일, 시험 명령과 그 출력, 답의 끝에 단독 줄 \`VERDICT: APPROVE\` 나 \`VERDICT: ITERATE\``;

function storyText(open, file) {
  const [{ id, title }] = open;
  return `이야기 ${id}(${String(title ?? "").slice(0, 80)}) 하나를 끝냄: 수용 기준마다 지금 코드에서 확인하고, 모자라면 구현하고, 모두 확인했으면 \`${file}\` 에서 이 이야기의 passes 만 true 로 바꿈. 남은 이야기 ${open.length}개`;
}

// The approval into the ledger. With ralph gone before the sign-off there is no closeout any more: the report says so.
function recordText(last, signed, { run, note }) {
  const event = { verdict: { by: "ralph-reviewer", result: "APPROVE", note: `${last.label}: ${last.line}`.replace(/[\r\n]+/g, " ").slice(0, 300) },
    ...(signed ? {} : { checklist: [{ item: "ralph closeout 거부", why: "승인 기록과 closeout 을 마치기 전에 ralph 가 꺼짐" }] }) };
  return `prd.json 을 ${run}/05-prd.json 으로 복사하고, 파일 도구로 \`${run}/.event.json\` 에 ${JSON.stringify(event)} 를 쓴 뒤 ${note} --file "${run}/.event.json"\` 를 돌림`;
}

/**
 * The one next step of the build while its ralph waits for a reviewer's approval, read from the PRD and the reviewers'
 * own answers; null when ralph has not been called (or its state is kept elsewhere). `since`: when the build began (ms).
 * `texts`: { run (the folder), signoff, note } as the ledger writes its commands.
 */
export function ralphStep(meta, since, texts, env = process.env) {
  const session = sessionOf(meta, env);
  if (!session || !meta.repo || env.OMC_STATE_DIR) return null;
  const file = fileOf(meta.repo, session, "prd.json");
  const [on, stories] = [ralphOn(meta.repo, env), storiesOf(file, since)];
  if (!stories) return on || ralphCalled({ since, env }) ? prdText(file, texts) : null;
  const open = stories.filter((s) => s.passes !== true);
  return open.length ? storyText(open, file) : reviewStep({ since, env, on, session, signed: stories.every((s) => s.architectVerified === true) }, texts);
}

// Every story done: the reviewer, then the sign-off and ralph's end, then the record of it.
function reviewStep({ since, env, on, session, signed }, texts) {
  const last = readReviews({ codex: false, since, env, planned: false })?.after.at(-1);
  if (!last?.line || !approved(last.line)) return reviewText(last, texts);
  if (!on) return recordText(last, signed, texts);
  return `검토자(${last.label})가 승인했으니 ${texts.signoff} 를 돌리고, 그 출력의 차례대로 closeout, verify 를 한 뒤 ralph 를 끔: ${clearCall("ralph", session)}`;
}
