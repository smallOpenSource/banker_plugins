// What OMC (Claude Code) holds of this session while the chain runs: its real session id, the one next step of a ralph
// that is on, and the modes whose Stop hook would turn the last answer back. One run gave OMC's state tools the number of
// its run folder as the session id: they found nothing, ralph stayed on, and the report never came. Pure Node.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gateWords, ralphCallAt } from "./chain-facts.mjs";
import { clearCall, modesOn as modesIn, ralphOn, reviewStanding } from "./ralph-signoff.mjs";
import { approved, ralphCalled, readReviews } from "./review-records.mjs";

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

/** The modes of OMC still on in this session: [{ mode, file }]. */
export const modesOn = (meta, env = process.env) => (sessionOf(meta, env) && meta.repo ? modesIn(meta.repo, env) : []);

// The stories of this build in the session's PRD, or null: none written yet, one OMC would not read, or an earlier build's.
function storiesOf(file, since) {
  const prd = readJson(file);
  const whole = prd && ["project", "branchName", "description"].every((k) => typeof prd[k] === "string") && Array.isArray(prd.userStories) && prd.userStories.length;
  return whole && changedAt(file) >= since ? prd.userStories : null;
}

const prdText = (file, { run }) => `코드를 더 고치기 전에 파일 도구로 \`${file}\` 을 씀. 이야기는 ${run}/03-plan.md 의 단계, 기준은 ${run}/02-spec.md 의 수용 기준을 그대로 옮김: `
  + '{"project": "<저장소 이름>", "branchName": "<지금 브랜치>", "description": "<작업 한 줄>", "userStories": [{"id": "US-1", "title": "<제목>", "description": "<할 일>", "acceptanceCriteria": ["<기준>"], "priority": 1, "passes": false}]}. '
  + "이미 만든 코드가 있어도 passes 는 모두 false 로 시작함(feedbackCommands 와 repoQualityClass 는 5단계 2)";

const reviewText = (why, { run }) => `${why}\`Agent\` 로 subagent_type \`oh-my-claudecode:critic\` 검토자 하나를 띄워 구현을 판정받음(좌석 critic#<i> 는 그 뒤임). `
  + `지시에 넣을 것: 파일을 고치지 말 것, ${run}/03-plan.md 와 02-spec.md 의 경로, 바뀐 파일 목록과 새 파일, 시험 명령과 그 출력, 답의 끝에 단독 줄 \`VERDICT: APPROVE\` 나 \`VERDICT: ITERATE\``;

function storyText(open, file) {
  const [{ id, title }] = open;
  return `이야기 ${id}(${String(title ?? "").slice(0, 80)}) 하나를 끝냄: 수용 기준마다 지금 코드에서 확인하고, 모자라면 구현하고, 모두 확인했으면 \`${file}\` 에서 이 이야기의 passes 만 true 로 바꿈. 남은 이야기 ${open.length}개`;
}

/** Whether ralph's own baseline (`omc ralph verify --write-baseline`) is there since `since` (ms); null where its state cannot be seen. */
export function ralphBaselined(meta, since, env = process.env) {
  const session = sessionOf(meta, env);
  return session && meta.repo && !env.OMC_STATE_DIR ? changedAt(fileOf(meta.repo, session, "feedback-baseline.json")) >= since : null;
}

/**
 * What to do with code written before ralph took its baseline. One run had measured the tree before the change, wrote the code,
 * called ralph, and stopped there three times because ralph's baseline would now hold the change: nobody told it that the
 * one of stage 5 answers that. `stands`: baselineStands. `texts`: { files, copy (how to measure a clean copy), note }.
 */
export function draftText({ how, gates }, { files, copy, note }, session) {
  const has = `구현 전 기준선은 05-baseline.md 에 이미 있음(반복 0: ${gateWords(gates)})`;
  const base = {
    early: has,
    apart: `05-baseline.md 의 반복 0 은 저장소 밖 폴더에서 잰 것임(${gateWords(gates)}). 그 폴더가 시작 커밋의 깨끗한 사본이면 그것이 구현 전 기준선임`,
    unknown: `05-baseline.md 의 반복 0 이 구현 전에 돈 것인지 장부가 확인하지 못함. 구현 전에 돌렸으면 그것이 기준선이고, 아니면 먼저 ${copy}`,
    late: `05-baseline.md 의 반복 0 은 구현 뒤에 돌아 구현 전 기준선이 아님. 먼저 ${copy}`,
    none: `구현 전 기준선(반복 0 기록)이 없음. 먼저 ${copy}`,
  }[how];
  const named = `${files.slice(0, 3).join(", ")}${files.length > 3 ? ` 등 ${files.length}개` : ""}`;
  return `. 제품 파일이 ralph 의 기준선보다 먼저 바뀐 것(${named})은 멈출 까닭도 사용자가 정할 일도 아님. ${base}. 코드는 그대로 두고(되돌리기, git stash, git reset 금지) prd.json 을 쓴 뒤 `
    + `지금 트리에서 \`omc ralph verify --write-baseline --session ${session ?? "<세션 id>"}\` 를 한 번 기록하고 이어 감. 피드백 명령이 지금 트리에서 떨어지고 반복 0 에는 없던 실패면 이번 변경의 실패이니, 먼저 고치고 기록함. `
    + `새 실패의 판정은 05-baseline.md 기준임. 이 사실을 ${note} --summary "ralph 의 기준선은 구현 뒤 트리에서 기록함. 새 실패의 판정은 05-baseline.md 기준"\` 로 적음`;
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
  return open.length ? storyText(open, file) : reviewStep({ repo: meta.repo, since, env, on, session, signed: stories.every((s) => s.architectVerified === true) }, texts);
}

const isApproval = (r) => Boolean(r?.line) && approved(r.line);

// The last reviewer of the code that ralph can take, and why it stands for nothing: { last, why }. While ralph is on this is
// what ralph-signoff.mjs itself says; once it is off, the reviews since it was called. One run had its critics before it
// called ralph: the ledger counted them, the sign-off did not, and the two sent it to each other three times.
function reviewNow({ repo, since, env, on }) {
  const from = (at) => readReviews({ codex: false, since: at, env, planned: false })?.after.at(-1);
  const { last, problem } = on ? reviewStanding(repo, env) : { last: from(Math.max(since, ralphCallAt(since, false, env) ?? 0)), problem: "" };
  if (last?.line && !isApproval(last)) return { last, why: `앞 검토(${last.label})의 판정이 "${last.line}" 이니 지적을 고친 뒤, ` };
  if (isApproval(last) && last.at >= since) return { last, why: problem && `${problem}. ` };
  const before = from(since);
  return { last: null, why: isApproval(before) && before.at !== last?.at ? `앞의 승인(${before.label})은 ralph 를 부르기 전 것이라 ralph 의 검토로 세지 않음. ` : "" };
}

// Every story done: the reviewer, then the sign-off and ralph's end, then the record of it.
function reviewStep({ on, session, signed, ...given }, texts) {
  const { last, why } = reviewNow({ on, ...given });
  if (!last || why) return reviewText(why, texts);
  if (!on) return recordText(last, signed, texts);
  return `검토자(${last.label})가 승인했으니 ${texts.signoff} 를 돌리고, 그 출력의 차례대로 closeout, verify 를 한 뒤 ralph 를 끔: ${clearCall("ralph", session)}`;
}
