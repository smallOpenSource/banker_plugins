---
name: all-in-one
description: "코딩 작업을 한 명령으로 계획부터 QA 통과까지 엄격하게 진행. `ralplan` 으로 합의 계획, `ralph` 로 검증 구현을 하고, 두 런타임 모두 `ralph-qa` 의 독립 검토자 3명 이상과 실행기가 돌린 게이트 증거로 마무리. 'all-in-one'/'all in one' 시 사용. 부르기 전에 고름: 한 줄 수정은 `ralph`, 아이디어 확장은 `autopilot`. 불렸으면 작업이 작아 보여도 단계를 모두 밟음."
argument-hint: "[--short] [--checkpoint] [--critic=critic|architect|codex] [--qa=tests,build,lint,typecheck,scenarios] [--codex[=<model>]] [--gemini[=<model>]] [--opencode[=<provider/model>]] [--no-deslop] <task description>"
level: 4
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/run.cjs" "${CLAUDE_PLUGIN_ROOT}/hooks/stage-check.mjs" all-in-one'
          timeout: 20
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# /all-in-one — Plan → Implement → QA, one command

[ALL-IN-ONE ACTIVATED — SEQUENTIAL 3-STAGE PIPELINE]

**Answer language:** write every message to the user in Korean, the final report
included (technical tokens, paths, commands and quoted output stay as they are).
Only when the user writes in another language, use that one. This file being in
English changes nothing.

## Start here

Once this skill is invoked, run its stages in order even when the task looks
small. Do not switch to another skill or go straight to editing files: "When
NOT to use" is for choosing before the invocation.

**banker 의 `node` 명령은 하나씩 따로 부른다(Claude Code).** 파일 보기나 다른 명령과 한 호출에 묶지 않는다. `.omc` 폴더를 적은 명령이 함께 있으면 OMC 의 훅이 그 호출을 막는다(`[EFFECT GUARD]`). 막히면 이 문서나 스크립트가 적은 그 명령만 그대로 한 번 다시 부른다. 이 명령들은 훅이 지키는 `.omc/state/effects` 에 쓰지 않는다. 그래도 막히면 훅의 글을 보이고 멈춘다. 훅의 상태 파일을 만들거나 훅을 끄지 않는다.

1. First action: the §0 check for this runtime (`omc ralph verify --help` on
   Claude Code, `omx --version` on Codex), then the cost limit (§0, Claude Code).
2. Stage 1: invoke `ralplan` (Codex: §0 says which planning procedure and which
   `ralph`). The plan is approved only when the Critic's last verdict is
   `APPROVE` and the Architect's is not `BLOCK`; a plan made by `codex-plan.md`,
   only when both gave `VERDICT: APPROVE` in the same round. After any other
   verdict (`ITERATE` or `REJECT`), revise the plan and send it to the
   Architect and then the Critic again, never to the Critic alone.
3. After approval, record the baseline with `gate-evidence.mjs` ("Before Stage
   2"). A test command you ran by hand is not the baseline.
4. In the same turn, invoke `ralph` with the plan path (Stage 2).
5. In the same turn as ralph's end, invoke `ralph-qa` (Stage 3).
6. Send the final report. Its first line is `ALL-IN-ONE COMPLETE` or
   `STOPPED(<reason>)`, nothing else.

**The end of an inner skill is not the end of all-in-one.** When ralplan, ralph
or ralph-qa tells you to report or to stop, do not end the turn with that text:
go on to the next step above. End the turn only to wait for the user's answer
or for an agent still running, or with the final report.

A long inner skill makes you forget this, so its args carry the way back. End the
args of each call with its line, as it is:

```text
ralplan: 계획이 승인되면 턴을 끝내지 말고 같은 턴에서 all-in-one 의 3번(기준선 기록)과 4번(`ralph`)으로 간다. 기준선을 기록하기 전에는(대상이 git 저장소가 아니라고 확인했으면 예외) `ralph` 를 부르지 않는다. `--checkpoint` 면 먼저 계획의 승인을 묻는다. 사용자에게 보이는 글은 한국어로 쓴다(사용자가 다른 말로 쓰라고 했으면 그 말).
ralph: 구현이 끝나면 턴을 끝내지 말고 같은 턴에서 all-in-one 의 5번(`ralph-qa`)으로 간다. 사용자에게 보이는 글은 한국어로 쓴다(사용자가 다른 말로 쓰라고 했으면 그 말).
ralph-qa: 판정이 나오면 그 보고로 턴을 끝내지 말고 같은 턴에서 all-in-one 의 6번(최종 보고)으로 간다. 사용자에게 보이는 글은 한국어로 쓴다(사용자가 다른 말로 쓰라고 했으면 그 말).
```

**Set no timer to wait for an agent**, in any stage (ralplan's and ralph's
reviewers and ralph-qa's seats included). Claude Code calls you back when an
agent ends; on Codex use `wait_agent`. A wakeup (`ScheduleWakeup`) or a
recurring job (`CronCreate`) rings after the final report, and the answer to it
covers the report.

**This session's own edit is not Stage 2.** Product files (tests included) change
only inside `ralph` and inside ralph-qa's fix loop. If you changed one before
`ralph` was invoked, leave it as it is (the user's own changes may be in the same
tree: no `git stash`, `git reset` or `git checkout`) and go back to the first step
left, Stage 1 included. Tell ralplan and ralph which files are such a draft, and
take the baseline from a clean copy of HEAD ("Before Stage 2"). A run that ends
without `ralph`, however small the change, is `STOPPED(Stage 2 skipped)`. On
Claude Code this skill's Stop hook sends such an end back with the next step
(`[지금 할 일]`): do that step, whatever the last answer said.

## 0. Prerequisite: OMC 5 with a matching `omc` CLI (check first)

This skill orchestrates OMC's `ralplan` → `ralph`, then banker's own `ralph-qa`
as the QA gate. **Check the dependency before Stage 1**; if it is missing or
stale, **guide installation first** rather than failing mid-pipeline. The `omc`
check below is for Claude Code. On Codex check OMX for Stage 1 (`omx --version`);
Stage 2 there is banker's Codex `ralph` (npm `$banker-ralph`, plugin
`$banker:ralph`), which needs neither OMX nor the `omc` CLI.

- **The `omc` CLI must have `ralph verify` (Claude Code).** OMC 5's `ralph` runs
  `omc ralph verify` on its first iteration and stops when the command is
  missing, and a global `omc` CLI older than the plugin (4.x) does not have it.
  Judge by the output, not the exit code: given `--help`, a 4.x CLI prints its
  general help and still exits 0. Keep the `--help`: without it, an unknown
  command makes the CLI launch Claude Code.
  ```bash
  omc ralph verify --help 2>&1 | grep -q 'Usage: omc ralph verify' && echo "omc ok" || echo "omc CLI missing or too old"
  ```
  ```powershell
  if ((omc ralph verify --help 2>&1 | Out-String) -match 'Usage: omc ralph verify') { 'omc ok' } else { 'omc CLI missing or too old' }
  ```
- **If the check fails:** stop before Stage 1 and guide the fix (`/banker:setup`
  → oh-my-claudecode, the `setup-omc` skill, or
  `npm install -g oh-my-claude-sisyphus@latest`), then resume. Do not start a
  pipeline whose Stage 2 will stop.
- **Stage 3 is banker's `ralph-qa` on both runtimes.** It ships with banker, so
  the gate needs no OMC or OMX skill; OMC and OMX serve Stages 1 and 2 only.
- On Codex the planning framework is OMX (`omx setup`). OMX 0.21 removed
  `$ralph` (a stub that points at `$ultragoal`), so Stage 2 never calls OMX's.

**런타임 매핑 (Claude Code ↔ Codex).** Stage 1 의 `ralplan` 은 Claude Code에선 OMC 스킬이고 **Codex에선 oh-my-codex(OMX)가 제공하는 동명 스킬**이다. Stage 2 의 `ralph` 는 Claude Code에선 OMC 스킬이고 **Codex에선 banker 의 Codex 전용 `ralph`** 다(npm 길 `$banker-ralph`, 플러그인 길 `$banker:ralph`). 그 `SKILL.md` 는 npm 길 `<S>/../banker-ralph/SKILL.md`, 플러그인 길 `<S>/../../codex/skills/ralph/SKILL.md` 다. OMX 의 `$ralph` 는 부르지 않는다(OMX 0.21 이 없앰). Stage 3 은 두 런타임 모두 banker `ralph-qa` 다: Claude Code `Skill("banker:ralph-qa")`, Codex npm 길 `$banker-ralph-qa`, 플러그인 길 `$banker:ralph-qa`. Codex 에는 Skill 도구가 없으니 그 `SKILL.md` 를 읽고 그대로 따른다(npm 길 `<S>/../banker-ralph-qa/SKILL.md`, 플러그인 길 `<S>/../ralph-qa/SKILL.md`, `<S>` 는 이 스킬 폴더). `<RQ>` 는 ralph-qa 의 `references` 폴더다(Claude Code 와 Codex 플러그인 길 `<S>/../ralph-qa/references`, Codex npm 길 `<S>/../banker-ralph-qa/references`). 아래 `Skill("oh-my-claudecode:<name>")` 표기는 Claude Code 기준이다.

**비용 한도를 먼저 정한다(Claude Code 만).** OMC 5.30 의 `ralph` 는 시작할 때 USD 비용 한도를 묻고 턴을 끝낸다. 그 물음을 연쇄 한가운데가 아니라 여기서(`--checkpoint` 면 계획의 승인을 물을 때 함께) 한 번만 받는다: `node '<RQ>/run-cost.mjs' start '<repo>' --question-tool <yes|no>`. `--question-tool` 은 이 세션의 도구 목록에 `AskUserQuestion` 이 있으면 `yes` 다. 이름만 보이고 `ToolSearch` 로 불러오는 것도 있는 것이다. 답할 사용자가 있는지는 짐작하지 않고 이 명령이 정한다. 종료 1 이면 출력의 `[물을 글]` 로 묻고 답을 기다린다. 사용자의 말에 처음부터 금액이나 한도 없음이 있으면 `--answer <금액|없음> --said '<그 말 원문>'` 을 더한다. 작업을 맡긴 말은 그 답이 아니다. 이 명령이 낸 줄을 `ralph` 의 인자 끝에 글자 그대로 붙인다.

**Codex 의 계획 단계 고르기.** 계획을 시작하기 전에 이 세션의 `spawn_agent` 도구 정의를 본다(판 번호로 짐작하지 않음). 인자에 `agent_type` 이 있으면 OMX `ralplan` 을 부른다. 없으면(Codex 0.179.0 등) OMX `ralplan` 을 부르지도, 그 `SKILL.md` 를 따르지도 않는다. OMX `ralplan` 은 역할을 지정할 수 없으면 멈추기 때문이다. 대신 `<RQ>/codex-plan.md` 를 읽고 그 대체 절차로 계획을 세운 뒤 다음 단계로 이어 간다. 대체 절차에는 OMX 가 필요 없으므로 `omx --version` 이 실패해도 멈추지 않는다. `agent_type` 이 있어 부른 OMX `ralplan` 이 검토자 판정이 하나도 나오기 전에 실행 오류로 끝나도 멈추지 않고 `<RQ>/codex-plan.md` 의 대체 절차로 이어 간다. 합의 실패나 사용자의 결정이 필요한 멈춤은 해당하지 않는다(그 문서의 "고르기"). 아래 tmux 밖 실행 규칙은 OMX `ralplan` 을 부를 때만 계획 단계에 쓰고, 판정 전의 실행 오류에는 그 규칙의 `STOPPED` 보다 이 규칙을 먼저 쓴다.

**Codex 의 tmux 밖 실행.** banker `ralph` 는 tmux 가 필요 없다. OMX 의 런타임 워크플로(`team` 등)는 OMX tmux 런타임을 요구한다. OMX 의 `AGENTS.md` 는 tmux 밖(Codex App, 일반 `codex`, `codex exec`)이면 그 사실을 알리고 가장 가까운 대체 경로로 계속하라고 정한다(oh-my-codex 0.20.2 `templates/AGENTS.md`). 그래서 tmux 밖이라는 사실만으로는 멈추지 않는다. 그 단계는 이 세션이 그 스킬의 `SKILL.md` 절차를 네이티브 하위 에이전트로 그대로 따르고, 보고에 `<단계>: tmux 밖 대체 실행(OMX 런타임 없음)` 한 줄을 적는다. 종결 낱말은 다른 멈춤 조건과 마지막 ralph-qa 판정으로만 정한다. 대체 실행도 할 수 없으면(하위 에이전트 기능이 꺼짐 등) `STOPPED(omx-runtime-unavailable)` 로 멈추고 tmux 안의 OMX 에서 다시 실행하라고 안내한다.

**Codex 의 계획과 상태 경로.** 이 문서의 `.omc/plans/`, `.omc/state/` 는 Claude Code(OMC) 경로다. Codex 에서는 OMX 경로를 쓴다: 계획은 `.omx/plans/`(ralplan 이 쓰는 `prd-*.md`, `test-spec-*.md`), ralph 의 진행 기록은 저장소 밖 게이트 폴더의 `ralph.md`(banker `ralph` 의 `ralph-state.mjs`). Codex 에서 `.omc/` 아래에 계획을 쓰지 않는다.

## Purpose

Run one substantial coding task through three independent quality gates in a
fixed order:

```
Stage 1  /ralplan --deliberate     consensus plan (Planner → Architect → Critic)
   │     → .omc/plans/ plan, "pending approval"
   ▼
Stage 2  /ralph --critic=critic    PRD-driven persistent build, critic-verified
   │     → implementation + deslop + regression, then ralph self-cancels
   ▼
Stage 3  ralph-qa --gates=<--qa>    3+ independent reviewers on runner-run gate evidence
         → ALL-IN-ONE COMPLETE, or honest STOPPED   (both runtimes)
```

This skill is a **thin sequential orchestrator**. It does not implement, plan,
or test directly, and it does **not** create its own state file. Each stage
hands every loop, retry, and verification to the skill it invokes: `ralplan`,
`ralph`, and banker's `ralph-qa`, whose judge → fix loop runs until its quorum
says `APPROVE` or its `--max` ends it. Beyond that, its only job is to record the
pre-change gate baseline, run the stages in order, bridge their handoffs, gate
each stage on the previous one's success, and report honestly.

## Why three stages (and not just ralph)

The three stages exist because they defend against three *distinct* failure
modes, and each stage's reviewer is independent of the previous stage's author
(the core anti-self-approval principle):

1. **Building the wrong or under-thought thing** → Stage 1's consensus +
   pre-mortem + expanded test plan catch this before any code is written.
2. **A partial or unverified build declared "done"** → Stage 2's PRD
   story-by-story persistence + critic verification catch this.
3. **Integration / regression breakage slipping past the builder's own checks**
   → Stage 3's independent quorum over gate evidence the runner, not a model,
   recorded catches this.

**On the apparent redundancy of Stage 3:** ralph (Stage 2) already runs its own
Step-7 reviewer verification and Step-7.6 regression re-run (`omc ralph verify`
against the baseline it recorded). Stage 3 is still worth running because it is
*independent* (3+ reviewers in contexts that did not build the change),
*evidence-bound* (each `--qa` goal's real command is run by ralph-qa's
`gate-evidence.mjs` and kept as an `observed` record; a model's word about a
command does not count), and *actively fixes* inside ralph-qa's bounded loop.
If ralph's regression already ran the suite green, the gate usually approves in
its first iteration (cheap); its value rises when the suite is broad, when
changes touched many files, or when integration/flaky issues hide behind
unit-level checks. Keeping it explicit gives a clean, separate PASS signal.

## When to use

- A substantial, mostly-specified coding task you want carried from plan →
  verified implementation → green test gate in one step, with the most
  front-loaded rigor OMC offers.
- You have been running `ralplan → ralph →` a QA pass by hand and want it as one
  command.
- The task is moderately under-specified — that's fine: Stage 1's consensus
  planning absorbs scoping, so all-in-one tolerates vaguer input than raw ralph.

## When NOT to use

Choose before you invoke. Once this skill is invoked, nothing in this list is a
reason to skip a stage.

- **One-line fix or tiny change** → use `/ralph` or delegate to an executor;
  three heavy multi-agent loops is overkill.
- **Pure exploration / brainstorming** → use `/oh-my-claudecode:ralplan` on its
  own (it stops at a `pending approval` plan) or the brainstorming skill;
  nothing should be implemented yet.
- **A 2-3 line product idea needing requirements expansion** → use
  `/autopilot` (it expands the idea first) or `/deep-interview`.
- **Frontend spec / reference-parity work** → use the specialized `/front-qa`.

## Flags

| Flag | Effect | Default |
|---|---|---|
| `--short` | Stage 1 runs ralplan **without** `--deliberate` (skips pre-mortem + expanded test plan) for lower-risk work | off → deliberate |
| `--checkpoint` | Insert an `AskUserQuestion` approval gate between Stage 1 (plan) and Stage 2 (implement) | off → auto-proceed |
| `--critic=critic\|architect\|codex` | Reviewer passed to ralph's verification | `critic` |
| `--qa=<goals>` | The Stage 3 gates, comma-separated: `tests`, `build`, `lint`, `typecheck`, `scenarios` (adversarial scenario rows). Passed to ralph-qa as `--gates` on both runtimes | `tests` |
| `--codex[=<model>]`, `--gemini[=<model>]`, `--opencode[=<provider/model>]` | Passed through to ralph-qa as external seats. Without them only its backbone of 3+ session-model reviewers sits | none |
| `--no-deslop` | Passed through to ralph (skip the post-review deslop pass) | off |

Everything before the flags / after them that isn't a recognized flag is the
`<task description>`.

## Execution

### Stage 1 — Plan: `/ralplan`

Invoke `Skill(oh-my-claudecode:ralplan)` with args `--deliberate <task description>`
(omit `--deliberate` if `--short` was passed). Do **not** pass `--interactive` —
all-in-one supplies its own checkpoint via `--checkpoint`.

First copy the review rules into the plan folder, so that nobody retypes them.
`<R>` is the absolute path of the copy, `<repo>/.omc/plans/rules-for-review.md`
(Codex `<repo>/.omx/plans/rules-for-review.md`):

```bash
node -e "const f=require('fs'),p=require('path'),[,a,b]=process.argv;f.mkdirSync(p.dirname(b),{recursive:true});f.copyFileSync(a,b)" "<RQ>/rules-for-review.md" "<R>"
```

After the task, put this text in the args as it is, with the real path for `<R>`
(OMX's `$ralplan` too; `codex-plan.md` has it), then the `ralplan` line of
"Start here":

```text
검토자에게(회차마다 Architect 와 Critic 의 지시 맨 앞에 글자 그대로 넣음): 먼저 <R> 를 끝까지 읽고 그 파일의 `검토자` 절로 판정하라. 읽지 못하면 판정하지 말고 읽지 못했다고만 답하라.
그 줄 뒤에 넣을 것: 사용자의 요청 원문(줄이거나 바꿔 쓰지 않음), 계획과 함께 볼 자료의 경로, deliberate 인지, 2회차부터 앞 회차의 blocker 와 처리, Critic 이면 Architect 의 답. 넣지 않을 것: 기준을 줄여 옮긴 글, 새 blocker 를 찾으라는 말, 살펴볼 위험, 바라는 판정.
계획을 쓰고 고치는 쪽: 쓰기 전과 고치기 전마다 <R> 의 `계획을 쓰고 고치는 쪽` 절을 읽고 그대로 지킨다.
```

ralplan runs the Planner → Architect → Critic consensus loop and, on Critic
approval, writes the final plan to `.omc/plans/` and marks it `pending approval`,
then **stops**.

> **This "stop" is the end of the PLANNING stage, not the end of all-in-one.**
> The user invoking `/all-in-one` is their standing, explicit opt-in to execute
> the whole chain in this turn — which satisfies ralplan's planning/execution
> boundary. Capture the plan file path and, in the same turn, record the
> baseline and invoke ralph.

- **`ITERATE` or `REJECT` is not the end of planning.** Revise the plan, then get
  a new Architect review and a new Critic verdict on the revised text. A plan
  only revised after `ITERATE` or `REJECT` with no new verdict is unapproved,
  however small the points left. Do not lower a reviewer's blocker to a note
  yourself. Go on until `APPROVE` or until all 5 rounds are used; stop earlier
  only when a blocker needs the user's decision.
  판정은 검토자의 판정 줄로만 읽는다. 그 줄이 `APPROVE` 가 아니면 "고치면 재검토 없이 승인" 같은 말이 붙어 있어도 승인이 아니다. 그런 답을 받으면 고친 뒤 그 검토자에게 고친 곳을 다시 보여 `APPROVE` 판정 줄을 받는다(`codex-plan.md` 로 계획했으면 그 절차의 새 회차로 받는다).
- **What keeps an `APPROVE`.** `ralplan` may merge into the plan the suggestions
  that came with the `APPROVE`: that is still the approved plan, and needs no new
  review (`codex-plan.md` merges none and leaves its approved plan as it is). If
  the scope or approach changes after the `APPROVE` in any other way (your own
  change, or one asked for at `--checkpoint`), the plan is unapproved until it is
  approved again as step 2 of "Start here" says. Once Stage 3 runs, narrowing the change to what the user asked
  for, to clear a blocker of ralph-qa, is not such a change: the plan's sentences
  are the author's, not the request. It needs no new plan review; name in the
  final report what now differs from the plan.
- **If `--checkpoint`:** before proceeding, use `AskUserQuestion` (Codex
  `request_user_input`; with no such tool, numbered choices in plain text, then
  wait for the answer) to present the plan and offer *Approve & implement /
  Request changes / Stop*. Only continue on approval.
- **Codex without `agent_type` in `spawn_agent`:** do not call OMX's
  `$ralplan`. Plan by `<RQ>/codex-plan.md` (§0), with its `--deliberate` items
  unless `--short` was passed, and go on to Stage 2 with the plan it leaves in
  `.omx/plans/`. Do the same when OMX's `$ralplan` ends in a runtime error
  before any reviewer verdict (§0).
- **Codex: plan only.** OMX 0.21's `$ralplan` ends by moving on to
  `$ultragoal`. Tell it to write the plan and stop there: no `$ultragoal`,
  `$ralph`, `$team` or implementation. Stage 2 is banker's `ralph`.
- **If consensus is NOT reached** (ralplan, or the Codex plan procedure in its
  place, hits its 5-iteration cap with no
  `APPROVE`): do not auto-proceed. Surface the best plan and ask the user how to
  proceed. Never build on an unapproved plan. Say how many rounds really ran (a
  round is an Architect and a Critic answer on the same plan text), not the cap;
  a run that ends here is `STOPPED(no consensus, <n> review rounds)`.

### Before Stage 2 — record what already fails

Make the gate folder and run each `--qa` goal's command once on the unchanged
tree, through ralph-qa's runner, as iteration 0:

```bash
node '<RQ>/gate-evidence.mjs' init --cwd '<repo>'   # its "dir" is the gate folder <g>
node '<RQ>/gate-evidence.mjs' run --dir '<g>' --id tests --cmd '<the tests command>' --timeout 600 --iter 0 --cwd '<repo>'
```

Then record the approval beside it, and invoke `ralph` in the same turn:

```bash
node '<RQ>/gate-evidence.mjs' note --dir '<g>' --id stage-1 --text '<the Architect and Critic verdicts, the plan path>'
```

One command per gate (no `&&` or `;` chains) and a `--timeout` on each.
`scenarios` has no baseline: its rows test the change. This **pre-change
record** (iteration 0 in `<g>/evidence.md`) is the gate's baseline: ralph-qa
counts a failure with the same command and failure signature as not this
change's (`baseline`). It covers checks that are not among ralph's feedback
commands. On Codex banker's `ralph` keeps a baseline of its own in its own
gate folder; this one is still the gate's. Never use `git stash` or `git reset` to get a pre-change state for it; if
the tree already has changes, take the record from a clean copy of HEAD
(`git worktree add --detach <tmp> HEAD`, run with `--cwd <tmp>`, then
`git worktree remove <tmp>`). A fresh worktree has no installed dependencies
(`node_modules`, a venv): link or install them there first, and confirm the
commands really ran — a record made only of "command not found" errors is no
baseline. The runner writes the folder a command ran in as `<repo>` in the
failure signature, so a failure in the copy and the same failure in the repo
match. On Codex the runner writes outside the workspace: ask for approval to
run it outside the sandbox. The record lives in `<g>`; if the session may
compact or end before Stage 3, put the `<g>` path in the `ready-compact` note.
The gate folder lives until Stage 3 has its end word: no cleanup's day rule
takes it (ralph-qa's gate folder rule).

**Not a git repo.** If `init` (or `run`) stops with `not-a-git-tree` (exit 3,
nothing made or run), first check that the folder the stop names (`checked` in
its JSON, an absolute path) is the target repo; if not, call it again with
`--cwd '<repo>'`. Only when the target really is no git repo: the gates cannot
have evidence (the work tree fingerprint sees no change). Take no baseline, and in Stage 3 hand ralph-qa no `--gates`; it
then writes `게이트: 선언 없음(git 저장소 아님)` in its report and seat
instructions. Never run `git init` yourself: tell the user that `git init` and a
first commit make the gates work next time. The same on both runtimes (Claude
Code, and Codex on the npm and the plugin route).

### Stage 2 — Implement: `/ralph`

Precondition: the plan is approved (Stage 1), as step 2 of "Start here" says, and nothing but its merged suggestions changed the scope or approach
since. With `--checkpoint`, the user approved it too. `<g>/evidence.md` holds the
iteration-0 records and the `stage-1` note (no `<g>` when the target is not a git
repo). Do whichever is missing first.

Invoke `Skill(oh-my-claudecode:ralph)` with args
`--critic=<critic flag> <plan-path + brief task restatement>` (add `--no-deslop`
if passed). Hand ralph the **plan file path from Stage 1** as the task
definition and tell it the plan is already Planner/Architect/Critic-validated —
its job is to turn the plan's stages into PRD stories and implement + verify
them, not to re-plan. (This mirrors how autopilot consumes a ralplan plan and
skips its own planning phase.) End the args with the `ralph` line of "Start here"
and, on Claude Code, the line `run-cost.mjs` printed (§0).

ralph runs its full loop on its own: feedback baseline (`omc ralph verify
--write-baseline`) → PRD refinement → implement per story → verify acceptance
criteria → Step-7 reviewer verification → Step-7.5 deslop → Step-7.6 regression
→ Step-8 closeout and `/oh-my-claudecode:cancel`.

> ralph's Step-8 cancel clears **ralph's own** session state — it ends the
> IMPLEMENTATION stage, not all-in-one. all-in-one is not a registered OMC mode,
> so the cancel does not affect it. Let ralph fully finish (reviewer APPROVE +
> deslop + regression + cancel) **before** Stage 3, so the gate checks the final
> tree and no ralph continuation is still steering the session.

- **Close ralph in this order (Claude Code).** Right after its reviewer's
  approval run `node '<RQ>/ralph-signoff.mjs' '<repo>'`: it writes the recorded
  approval into ralph's PRD, which `omc ralph closeout` asks for. Then do what it
  prints: closeout, `omc ralph verify`, `/oh-my-claudecode:cancel`. When it or
  closeout refuses, never set `architectVerified` by hand or through OMC's `dist`
  functions: go on, and put the refusing line in the final report. Cancel's
  summary is no answer; go to Stage 3 in the same turn.
- **Settle ralph's questions up front.** ralph 5.6.1 asks the user once for the
  PRD's `repoQualityClass` (`prototype`, `production` or `library`) when the task
  does not say. Infer it from repo signals (CI config, test depth, published
  package metadata) and put it in the handoff; let ralph ask only when the
  signals conflict.
- **Give ralph feedback commands that keep the test's exit code.** `omc ralph
  verify` takes exit 0 as a pass and reads no output then, so never pipe a test
  straight into a filter and never append `|| true`: a failing test then passes.
  Output still matters: OMC 5.6.1 fingerprints *every* output line of each command,
  and normalizes only durations written as `<number><unit>`, timestamps, `/tmp`
  paths and hex ids. A line that changes between runs or when a story adds
  tests therefore reads as a NEW failure: node:test's default reporter prints
  `ℹ duration_ms 151.4` and `ℹ tests 8`, so its gate fails on every run with no
  change at all. In the handoff, tell ralph to set the PRD's `feedbackCommands`
  **before it records the baseline** to forms whose output is constant on
  success and names each failure — for node:test,
  `o=$(FORCE_COLOR=0 NODE_NO_WARNINGS=1 node --test --test-reporter=dot 2>&1) || { printf '%s\n' "$o" | grep -Ev '^[.X]+$'; exit 1; }`
  (the two variables keep color codes from slipping past the filter and
  warnings with a process id out of the output; on Windows, where `cmd` runs it,
  plain `node --test --test-reporter=dot`);
  keep build/lint commands that are silent on success. If the gate still flags
  only such lines, fix the commands and re-record ralph's baseline on the
  current tree (`omc ralph verify --write-baseline`) — the pre-change record
  still tells old failures from new ones. Never edit the baseline file by
  hand; never stash or reset.
- **Carry the baseline forward.** ralph's own baseline (first iteration) also
  lists failures that existed before the change; ralph treats them as noise
  and reports them at Step 8. Keep that list for the final report, beside the
  gate baseline in `<g>`.
- **If ralph reports a fundamental blocker** (same issue across 3+ iterations,
  missing credentials, unclear requirement, external dependency down, or the
  `omc ralph verify` command unavailable): stop and report. Do **not** run
  Stage 3 on a broken or partial build and call it done.

**Codex: banker `ralph`.** Follow its `SKILL.md` (paths above) instead of the
OMC `ralph` above. Hand it the plan file path with its stories and acceptance
criteria, the `--qa` goals' commands as its gates (one command per gate id),
`--no-deslop` if passed, and "no questions: write assumptions down". `--critic`
has no Codex counterpart: ralph's fresh reviewer takes that place. It runs its
own gate folder, apart from `<g>`. Go on to Stage 3 only after its
`RALPH COMPLETE` line; on `RALPH STOPPED` stop and report its reason. The
`omc ralph verify` bullets above are Claude Code only.

**When ralph completes, go on in the same turn.** Its closing report is not the
final report. Record its end, then invoke ralph-qa:

```bash
node '<RQ>/gate-evidence.mjs' note --dir '<g>' --id stage-2 --text '<how ralph ended, its reviewer verdict>'
```

### Stage 3 — QA gate: banker `ralph-qa` (both runtimes)

Precondition: Stage 2's ralph has completed and self-cancelled.

Invoke ralph-qa (Claude Code `Skill("banker:ralph-qa")`; Codex
`$banker-ralph-qa`, plugin `$banker:ralph-qa`) with
`--gates=<the --qa goals> --lens=both`, plus any `--codex`, `--gemini` or
`--opencode` all-in-one was given, and the `ralph-qa` line of "Start here" at
the end. Hand it:

- **What to judge:** the change since `HEAD` as Stage 2 began (commits ralph
  made count as part of it), the plan path from Stage 1, and the plan's
  acceptance criteria.
- **Author text stays away from the source-independent seat:** here the diff is
  what is judged (when it is empty because ralph committed, give `prepare --base`
  the commit from before Stage 2; never put the plan in its place). The Stage 1 files
  (plan, prd, test-spec) and the acceptance criteria written there never go into
  ralph-qa's `spec.md`, not as a `file`, `review`, `gate` or `new` line: that
  puts them in `raw.md`, which this seat reads. Give their paths with ralph-qa's
  `prepare --author-file '<path>'` (never put in this seat's instructions), and
  the criteria under `수용 기준:` in `short.md`. The source-independent seat gets
  the user's request word for word, `raw.md`, `unsent.md`, the repository's own
  reference files and the gate output. A new plan file is listed in `unsent.md`: the instruction file
  `prepare` writes already tells this seat not to open `.omc` or `.omx`.
- **If author text reached that seat anyway** (a tracked or staged plan file is
  in the diff by itself, or the seat opened one): do not mark 프레이밍 `✅` on
  ralph-qa's `독립성 축` line (give its `report` `--framing-broken '<reason>'`),
  and give the reason in the final report.
- **Gate evidence:** the gate folder `<g>` with its iteration-0 baseline (ralph-qa
  uses it, runs no iteration 0 of its own and does not remove it), and
  for each goal the one command and timeout the baseline ran. Add the
  acceptance criterion "each `--qa` goal's real command ran through the runner
  (`gate-evidence.mjs run`) on the tree being judged, as an `observed` record";
  a model's account of a command (`reported`) is not evidence. `<g>` holds the
  gate records only: ralph-qa sends any external-seat payload from a folder of
  its own.
- **With `scenarios`:** ralph-qa's nine adversarial classes (malformed input,
  repeated interruption, prompt injection, cancel and resume, stale state, dirty
  work tree, hung command, flaky test, misleading success output) each get a
  scenario row run as `scenario-<n>`, or a one-line reason it does not apply.
- **Baseline rule:** never fix a baseline failure; report it apart. A baseline
  failure whose failing lines point at a file the change touched counts as new
  (as in ralph): the seats raise it as a blocker.
- **If `<g>` is gone** (the runner stops with `not-a-run-folder`: a logout or
  reboot emptied `$XDG_RUNTIME_DIR`, or it was removed): make a new one with
  `gate-evidence.mjs init` and hand that, with no iteration 0. Never run
  iteration 0 on the changed tree. Failures that were there before then count
  as this change's: put the line `gate baseline: none (<g> was gone)` in the
  report, with Stage 2's ralph baseline list beside it.

ralph-qa owns the loop: its seats judge, the author fixes, it runs the gates
again and the same seats judge again, up to its `--max` (5). all-in-one adds no
cycle of its own. `ITERATE` with rounds left is not its end word: its `report`
then gives no text (`not-over`) but the next commands. Fix the blocker and go on;
do not end the run or hand the user the choice. When it has its end word, write its report in its own form
(step 5 of its `기본 실행 순서`) while `<g>` still exists: its `report` command
takes `--gates '<g>' --cleaned '게이트 기록 폴더는 호출자가 지움(<g>)'`, since
`<g>` is not removed yet, and `--plan '<path>'` for each file Stage 1 wrote (when
`codex-plan.md` stood in for OMX's ralplan, also `--plan-by` with its `계획:` line
up to the paths). Read `<g>/evidence.md` now, before the cleanup: it must
hold, in `seq` order, the iteration-0 records, the `stage-1` and `stage-2` notes, and ralph-qa's records
(iteration 1 or later); `scenarios` has no iteration 0, and a `<g>` made anew
after the old one was gone holds only ralph-qa's. If something is missing, do not
write it now: when that stage or step did not run, end with
`STOPPED(<stage> skipped)`; when it ran and only its note is missing, say so in
the report. Then run
`node '<RQ>/gate-evidence.mjs' cleanup --dir '<g>'` (a `<g>` named `ralph-qa.*`,
made before this version, goes with `node '<RQ>/seat-run.mjs' cleanup --dir '<g>'`).

### Final report — the last message, complete or stopped

Send it right after the `<g>` cleanup. It starts with this block, filled in:

```
<ALL-IN-ONE COMPLETE, or STOPPED(<reason>)>
<the whole text of ralph-qa's `report`: from 계획: ... to 반복: ... and any 알림: line>
```

If this run set a timer all the same, cancel it before the report
(`ScheduleWakeup` with `stop: true`, `CronDelete`). If one still calls you after
the report, do not check or sum up anything: send the whole text of the final
report again, word for word. The same when OMC's Stop hook turns the report back:
ralph is still on, so call `/oh-my-claudecode:cancel` and send the report again.

- **First line.** `ALL-IN-ONE COMPLETE` only when ralph-qa's end word (the word
  before any parenthesis) is `APPROVE`, no stage or step was skipped (one a
  flag or this skill tells you to leave out does not count), and every seat judged the final tree. Otherwise `STOPPED`: `ITERATE` (its `--max` spent;
  `원인 gate` when only the gates held it; `사용자 결정 대기` when only the user
  can give what a blocker needs), `INCONCLUSIVE`, or the stage that
  stopped or was skipped (`Stage 2 skipped`). A run that ended early gets this
  block too, never a plain summary. Do **not** claim success if the gate did not
  approve.
- **The text of `report`** is pasted character for character, never shortened or
  reworded; a sentence such as "QA approved, all tests passed" does not replace
  it. Its first line is `계획:`. Add no reading of your own to its lines: the model
  and strength of the seats are what `백본(선언):` says, and nothing more.
- **Stopped before Stage 3**, there is no such text: write `계획: <the plan's
  files, or 없음>`, `판정: 없음(Stage 3 미실행)` and, on Claude Code, the line of
  `node '<RQ>/run-cost.mjs' line '<repo>'`.

Below the block, briefly and honestly, in Korean (see "Answer language"):

- **Plan**: consensus reached? Any alternatives rejected and why (1 line). Then
  where the build differs from the plan, written here: read the plan file again
  beside the final tree, after the last fix. Say that a file records the
  differences only after reading that file again and finding each of them there.
- **Implementation**: stories/stages completed, every file this run changed (the
  paths in `git status --porcelain -uall`, test files included, and those of any
  commit ralph made), the ralph critic verdict.
- **QA**: the `--qa` goals (the number of tests is the `시험:` line of the block:
  count none yourself and write no other number anywhere in the answer), the result of the `<g>` cleanup (removed, or the path
  left and why), the blockers left (STOPPED), and the baseline failures that
  predate the change (the `baseline` gates and ralph's Step-8 list), listed apart.
- **Unmet / scope-limited / deferred**: state plainly — never paper over a gate
  that did not pass.

## Orchestrator rules

- Stages run strictly in order; each stage's success gate must pass before the
  next begins. No skipping, no reordering, no running two stages' loops at once.
- Emit one clear progress line at each stage boundary so the user always knows
  where the pipeline is (`[all-in-one] Stage 1/3 — planning…`, etc.).
- Do not add an all-in-one state file or a second persistence loop. Stages 1–3
  own their loops and state; all-in-one adds none.
- Treat a sub-skill's internal "stop"/"cancel" as the end of *that stage*, never
  as the end of the pipeline: the next stage starts in the same turn.

## Examples

**Good** — `"all-in-one add idempotency keys to POST /api/v1/payments so retried
requests don't double-charge; keys stored in payment_requests, 24h TTL"`
Specific subsystem, concrete behavior, and a storage hint. Stage 1 plans the
schema + flow with a pre-mortem, Stage 2 implements story-by-story with critic
sign-off, Stage 3's ralph-qa judges the change on the test suite the runner
ran. Good fit.

**Good** — `"/all-in-one --short --qa=typecheck refactor user_context to drop the
unused Session import and split the god-object into mixins"`
Lower-risk refactor → `--short` skips the heavy pre-mortem; the final gate is a
typecheck rather than the full suite.

**Bad** — `"all-in-one fix the typo in the README header"`
A one-line change does not need three multi-agent loops. Before invoking, choose
`ralph` instead; once invoked, every stage runs.

**Bad** — `"all-in-one build me something cool for productivity"`
A vague idea with no concrete target — use `/autopilot` or `/deep-interview`
first to expand it into a spec.

## Stop conditions

- The `omc` CLI check in §0 fails → guide the install/update; do not start.
- Stage 1 cannot reach consensus → surface best plan, ask the user (don't build).
- Stage 2 ralph hits a fundamental blocker → stop and report (don't run QA).
- Stage 3's ralph-qa ends `ITERATE` (its `--max` spent, or `사용자 결정 대기`) or `INCONCLUSIVE` →
  report its verdict line and blockers honestly (don't claim success).
- User says "stop" / "cancel" / "abort" at any point → run
  `/oh-my-claudecode:cancel` and stop.
- After STOPPED, change no file, not even a one-line fix: report only, until the user gives a new instruction. Nothing in this skill (its description's "one-line fix" pointer included) authorizes an edit after a stop.

## Final checklist

- [ ] §0: on Claude Code the `omc` CLI answered `omc ralph verify --help` with its usage (Codex: `omx --version`)
- [ ] Stage 1 produced a consensus plan in `.omc/plans/` (or stopped honestly on
      no-consensus / checkpoint rejection)
- [ ] Stage 2 received the plan path, completed all PRD stories, passed critic
      verification, and self-cancelled before Stage 3
- [ ] Before Stage 2: each `--qa` goal but `scenarios` ran once through
      `gate-evidence.mjs run --iter 0` on the unchanged tree
- [ ] Stages did not overlap (ralph fully ended before the gate began)
- [ ] Stage 3: ralph-qa (`--gates=<the --qa goals>`) ended `APPROVE` on
      `observed` gate records (or STOPPED with its verdict line); baseline
      failures reported apart, not fixed
- [ ] The last message starts with the end word and the whole text of ralph-qa's
      `report`, its `계획:` line first; unmet items plainly
