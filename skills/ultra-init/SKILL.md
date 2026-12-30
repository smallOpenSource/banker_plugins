---
name: ultra-init
description: "아이디어나 대략적인 요구, 새 프로젝트를 한 번의 지시로 받아 계획, 구현, QA 통과까지 자율 실행. `ralplan`, `ralph`, 두 런타임 모두 `ralph-qa` 의 독립 QA 게이트를 차례로 씀. 'ultra-init'/'알아서 만들어'/'핸즈오프 빌드'/'idea to passing' 시 사용."
argument-hint: "[--short|--deliberate] [--gated] [--qa tests,build,lint,typecheck,scenarios] [--critic=architect|critic|codex] <브리프 / 만들 것>"
level: 4
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/run.cjs" "${CLAUDE_PLUGIN_ROOT}/hooks/stage-check.mjs" ultra-init'
          timeout: 20
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# ultra-init — 자율 풀사이클 오케스트레이터 (Autonomous Full-Cycle Orchestrator)

**답변 언어:** 사용자에게 보이는 글은 모두 한국어로 쓴다(사용자가 다른 말로 쓰라고 했으면 그 말). 진행 글, 질문, 멈춤 보고, 완료 보고가 다 해당한다. 안쪽 스킬의 글이나 하위 에이전트의 답이 영어여도 한국어로 쓴다. 코드, 경로, 명령, 오류 메시지, 검토자의 판정 줄은 원문 그대로 둔다.

## 시작 (Start here)
Once this skill is invoked, run its phases in order even when the work looks small. Do not switch to another skill or go straight to editing files. The user accepted the cost by choosing this command: "too small for consensus, ralph or ralph-qa" is no reason to leave one out. Writing the plan yourself, coding without `ralph`, or running the tests yourself in place of `ralph-qa` is a skipped phase.

**banker 의 `node` 명령은 하나씩 따로 부른다(Claude Code).** 파일 보기나 다른 명령과 한 호출에 묶지 않는다. `.omc` 폴더를 적은 명령이 함께 있으면 OMC 의 훅이 그 호출을 막는다(`[EFFECT GUARD]`). 막히면 이 문서나 스크립트가 적은 그 명령만 그대로 한 번 다시 부른다. 이 명령들은 훅이 지키는 `.omc/state/effects` 에 쓰지 않는다. 그래도 막히면 훅의 글을 보이고 멈춘다. 훅의 상태 파일을 만들거나 훅을 끄지 않는다.

1. First action: Phase 0. Read the brief and the flags, then run the tool check for this runtime (`omc ralph verify --help` on Claude Code, `omx --version` on Codex), then settle the cost limit (Claude Code).
2. Before Phase 1, put the five rows below on the task list, one item each, with the evidence in the item's text (Claude Code `TaskCreate`, or `TodoWrite` where it is missing; Codex `update_plan`). In a session with none of these tools, write the same five rows in a progress message (not the final one) and go on. That is no reason to stop, no item left out and nothing to report: the list only keeps the order, and the evidence is the files and command output the rows name.

   | Item | Call | Evidence that closes it |
   |---|---|---|
   | Phase 1 plan | `ralplan` | the plan file, and the last verdicts of an Architect and a Critic, each a sub-agent spawned in this run: the Critic's `APPROVE` with no `BLOCK` from the Architect (`codex-plan.md`: `VERDICT: APPROVE` from both in the same round) |
   | Before Phase 2 baseline | `gate-evidence.mjs` `init`, `run --iter 0` | an iteration-0 record per dimension in `<g>/evidence.md` (or its `not-a-git-tree` stop) |
   | Phase 2 build | `ralph` | Claude Code: this session's `prd.json` with every story `passes: true`. Codex: the `RALPH COMPLETE` line |
   | Phase 3 QA | `ralph-qa` | its `판정: APPROVE` line, given by 3 or more reviewer sub-agents |
   | Phase 4 complete | `cancel`, the summary | the whole text of ralph-qa's `report`, copied |

3. Before you start an item, look at the evidence of the item above it. If it is not there, do that item now; do not start the next one. No product file changes before `ralph` has been called in Phase 2.
4. ralplan ends by marking the plan `pending approval` and stopping. That ends Phase 1, not the run: in the same turn go on to the baseline (`--gated` alone waits for the user here). A long inner skill makes you forget this, so its args carry the way back. End the args of each call with its line, as it is:
   ```text
   ralplan: 계획이 승인되면 턴을 끝내지 말고 같은 턴에서 ultra-init 의 기준선 기록(Before Phase 2)과 Phase 2(`ralph`)로 간다. 기준선을 기록하기 전에는(대상이 git 저장소가 아니라고 확인했으면 예외) `ralph` 를 부르지 않는다. `--gated` 면 먼저 계획의 승인을 묻는다. 사용자에게 보이는 글은 한국어로 쓴다(사용자가 다른 말로 쓰라고 했으면 그 말).
   ralph: 구현이 끝나면 턴을 끝내지 말고 같은 턴에서 ultra-init 의 Phase 3(`ralph-qa`)으로 간다. 사용자에게 보이는 글은 한국어로 쓴다(사용자가 다른 말로 쓰라고 했으면 그 말).
   ralph-qa: 판정이 나오면 그 보고로 턴을 끝내지 말고 같은 턴에서 ultra-init 의 Phase 4(정리와 요약)로 간다. 사용자에게 보이는 글은 한국어로 쓴다(사용자가 다른 말로 쓰라고 했으면 그 말).
   ```
5. If you end with any item left out, the first line of the final message is `STOPPED(<item> 건너뜀)`. Do not write it up as finished. On Claude Code this skill's Stop hook sends such an end back with the next step while one is left (`[지금 할 일]`): do that step, whatever the last answer said.

## 한 줄 요약
거친 브리프 하나를 받아 **계획 → 영속 실행 → QA**까지 멈추지 않고 끝내는, OMC 스킬을 묶은 단일 진입점.

<Purpose>
ultra-init is a **THIN ORCHESTRATOR**. It does NOT re-implement the skills it bundles — it INVOKES each one in dependency-correct order and supplies only the connective tissue: hand-offs, conflict/precedence rules, and a single completion gate. Because it always calls the real skills, its behavior stays in sync as each skill evolves. Do not copy any sub-skill's internals into this file.

Bundled pipeline (effective execution order):

```
ralplan --deliberate  →  ralph  →  QA gate  →  complete
계획(합의)               영속 실행   QA 순환    완료/정리
```

**Order note:** the literal request listed `ralplan --deliberate → ralph → ultragoal → ultrawork → ultraqa`. On OMC 5 three of those changed:
- **No ultrawork step.** OMC 5.0.0 retired `ultrawork` (replacement: `execute` / `team`); ralph delegates its stories to parallel agents itself.
- **No ultraqa.** OMC 5.0.0 retired it; Phase 3 runs banker's `ralph-qa` on both runtimes instead (on Codex too, where OMX still ships its own).
- **No ultragoal ledger.** OMC 5.6.1's `omc ultragoal checkpoint` records progress only for a goal started with `complete-goals`, and only with a snapshot of the Claude Code `/goal` that goal arms. Arming `/goal` would put a second Stop-hook loop beside ralph's, so ultra-init does not use the ledger. The run stays resumable through the plan file and ralph's PRD (Phase 4). If a durable multi-goal ledger is what the user wants, that is the separate `/oh-my-claudecode:ultragoal` workflow.

So the effective order is `ralplan → ralph → QA gate`. This is intentional, not a mistake.
</Purpose>

<Autonomy_Contract>
- **기본값 = 완전 자율 (default = fully autonomous).** Invoking `/ultra-init` *is itself* explicit execution approval for the current turn. This satisfies ralplan's planning/execution boundary, so the pipeline proceeds **past ralplan's "pending approval" gate without pausing**.
- Run all phases end-to-end with **no approval prompts between them**.
- The only legitimate stops are in `<Stop_Conditions>` below.
- Overrides (opt out of autonomy when needed): `--gated` = pause for user approval right after Phase 1 (planning), then continue automatically. The baked-in default with no flag is fully autonomous.
</Autonomy_Contract>

<Loop_Authority_Rules>
Several bundled skills are loop/persistence engines. To prevent competing loops, **only ONE loop authority is active at a time, and the phases run strictly sequentially** (a phase fully completes before the next begins):

1. In **Phase 2, ralph is the sole loop authority** ("the boulder never stops" in Claude Code; on Codex banker's `ralph` Stop hook keeps the turn going). Let its loop run to completion. Do **NOT** arm a Claude Code `/goal` Stop-hook loop beside it.
2. **The QA gate runs only in Phase 3, AFTER ralph has finished**, as the terminal QA sub-gate — never concurrently with ralph. banker's `ralph-qa` owns that judge → fix loop on both runtimes; ultra-init owns no loop.
3. **There is no ultrawork phase.** OMC 5.0.0 retired `ultrawork`; ralph's own parallel delegation covers it inside Phase 2.
</Loop_Authority_Rules>

## Phases

### Phase 0 — Preflight (준비)
- Resolve the brief from the skill arguments. If it is empty, ask once for the brief, then proceed.
- Parse flags: planning depth (`--deliberate` = default, `--short` = lighter ralplan), `--gated`, `--qa <dims>`, `--critic=...`. An old `--plan-id <id>` (the retired ledger's id) is ignored; say so.
- **OMC prerequisite (Claude Code: OMC 5 with a matching `omc` CLI)**: this skill orchestrates OMC's `ralplan`/`ralph`, then banker's `ralph-qa` as the QA gate. OMC 5's `ralph` runs `omc ralph verify` on its first iteration and stops when the command is missing, and a global `omc` CLI older than the plugin (4.x) lacks it. Judge by the output, not the exit code (given `--help`, a 4.x CLI prints its general help and exits 0; without `--help` an unknown command makes the CLI launch Claude Code, so keep it):
  ```bash
  omc ralph verify --help 2>&1 | grep -q 'Usage: omc ralph verify' && echo "omc ok" || echo "omc CLI missing or too old"
  ```
  If the check fails, **guide installation or update first** via `/banker:setup` → oh-my-claudecode (or the `setup-omc` skill / `npm install -g oh-my-claude-sisyphus@latest`), then resume once it passes. There is no way around a missing or stale CLI: ralph itself stops without `omc ralph verify`, so do not start Phase 1.
- **비용 한도를 먼저 정한다(Claude Code 만).** OMC 5.30 의 `ralph` 는 시작할 때 USD 비용 한도를 묻고 턴을 끝낸다. 그 물음을 연쇄 한가운데가 아니라 여기서(`--gated` 면 계획의 승인을 물을 때 함께) 한 번만 받는다: `node '<RQ>/run-cost.mjs' start '<repo>' --question-tool <yes|no>`. `--question-tool` 은 이 세션의 도구 목록에 `AskUserQuestion` 이 있으면 `yes` 다. 이름만 보이고 `ToolSearch` 로 불러오는 것도 있는 것이다. 답할 사용자가 있는지는 짐작하지 않고 이 명령이 정한다. 종료 1 이면 출력의 `[물을 글]` 로 묻고 답을 기다린다. 이 물음 하나는 "no approval prompts" 의 예외다. 사용자의 말에 처음부터 금액이나 한도 없음이 있으면 `--answer <금액|없음> --said '<그 말 원문>'` 을 더한다. 작업을 맡긴 말은 그 답이 아니다. 이 명령이 낸 줄을 `ralph` 의 인자 끝에 글자 그대로 붙인다.
- **런타임 매핑 (Claude Code ↔ Codex).** `ralplan`·`cancel` 은 Claude Code에선 OMC, **Codex에선 oh-my-codex(OMX)가 제공하는 동명 스킬**이다(Codex는 `omx setup` 전제, 점검은 `omx --version`). `ralph` 는 Claude Code에선 OMC, **Codex에선 banker 의 Codex 전용 `ralph`** 다(npm 길 `$banker-ralph`, 플러그인 길 `$banker:ralph`, `SKILL.md` 는 npm 길 `<S>/../banker-ralph/SKILL.md`, 플러그인 길 `<S>/../../codex/skills/ralph/SKILL.md`). OMX 0.21 이 `$ralph` 를 없앴으므로 OMX 의 `$ralph` 는 부르지 않는다. banker `ralph` 는 OMX 와 `omc` CLI 를 쓰지 않으므로 위 `omc` 점검은 Claude Code 에만 해당한다. Phase 3 QA 게이트는 두 런타임 모두 banker `ralph-qa` 다: Claude Code `Skill("banker:ralph-qa")`, Codex npm 길 `$banker-ralph-qa`, 플러그인 길 `$banker:ralph-qa`. Codex 에는 Skill 도구가 없으니 그 `SKILL.md` 를 읽고 그대로 따른다(npm 길 `<S>/../banker-ralph-qa/SKILL.md`, 플러그인 길 `<S>/../ralph-qa/SKILL.md`, `<S>` 는 이 스킬 폴더). `<RQ>` 는 ralph-qa 의 `references` 폴더다(Claude Code 와 Codex 플러그인 길 `<S>/../ralph-qa/references`, Codex npm 길 `<S>/../banker-ralph-qa/references`). 아래 Phase들의 `Skill("oh-my-claudecode:<name>")` 표기는 Claude Code 기준 — **Codex 런타임에선 OMX의 해당 스킬을 적용**한다(`ralph` 만 banker `ralph`).
- **Codex 의 계획 단계 고르기.** 계획을 시작하기 전에 이 세션의 `spawn_agent` 도구 정의를 본다(판 번호로 짐작하지 않음). 인자에 `agent_type` 이 있으면 OMX `ralplan` 을 부른다. 없으면(Codex 0.179.0 등) OMX `ralplan` 을 부르지도, 그 `SKILL.md` 를 따르지도 않는다. OMX `ralplan` 은 역할을 지정할 수 없으면 멈추기 때문이다. 대신 `<RQ>/codex-plan.md` 를 읽고 그 대체 절차로 계획을 세운 뒤 다음 단계로 이어 간다. 대체 절차에는 OMX 가 필요 없으므로 `omx --version` 이 실패해도 멈추지 않는다. `agent_type` 이 있어 부른 OMX `ralplan` 이 검토자 판정이 하나도 나오기 전에 실행 오류로 끝나도 멈추지 않고 `<RQ>/codex-plan.md` 의 대체 절차로 이어 간다. 합의 실패나 사용자의 결정이 필요한 멈춤은 해당하지 않는다(그 문서의 "고르기"). 아래 tmux 밖 실행 규칙은 OMX `ralplan` 을 부를 때만 계획 단계에 쓰고, 판정 전의 실행 오류에는 그 규칙의 `STOPPED` 보다 이 규칙을 먼저 쓴다.
- **Codex 의 tmux 밖 실행.** banker `ralph` 는 tmux 가 필요 없다. OMX 의 런타임 워크플로(`team` 등)는 OMX tmux 런타임을 요구한다. OMX 의 `AGENTS.md` 는 tmux 밖(Codex App, 일반 `codex`, `codex exec`)이면 그 사실을 알리고 가장 가까운 대체 경로로 계속하라고 정한다(oh-my-codex 0.20.2 `templates/AGENTS.md`). 그래서 tmux 밖이라는 사실만으로는 멈추지 않는다. 그 단계는 이 세션이 그 스킬의 `SKILL.md` 절차를 네이티브 하위 에이전트로 그대로 따르고, 보고에 `<단계>: tmux 밖 대체 실행(OMX 런타임 없음)` 한 줄을 적는다. 종결 낱말은 다른 멈춤 조건과 마지막 ralph-qa 판정으로만 정한다. 대체 실행도 할 수 없으면(하위 에이전트 기능이 꺼짐 등) `STOPPED(omx-runtime-unavailable)` 로 멈추고 tmux 안의 OMX 에서 다시 실행하라고 안내한다.
- **Codex 의 계획과 상태 경로.** 이 문서의 `.omc/plans/`, `.omc/state/sessions/<id>/prd.json` 은 Claude Code(OMC) 경로다. Codex 에서는 OMX 경로를 쓴다: 계획은 `.omx/plans/`(ralplan 이 쓰는 `prd-*.md`, `test-spec-*.md`), ralph 의 진행 기록은 저장소 밖 게이트 폴더의 `ralph.md`(banker `ralph` 의 `ralph-state.mjs`). Codex 에서 `.omc/` 아래에 계획을 쓰지 않는다.

### Phase 1 — PLAN: ralplan --deliberate (합의 계획)
- Invoke `Skill("oh-my-claudecode:ralplan")` with `--deliberate <brief>` (`--short`: the brief alone, which drops the deliberate items but not the Architect and Critic sub-agents) in **non-interactive** mode (so it produces the consensus-approved plan, marks it `pending approval`, and **stops without launching team/ralph itself** — ultra-init controls the hand-off). First copy the review rules into the plan folder, so that nobody retypes them. `<R>` is the absolute path of the copy, `<repo>/.omc/plans/rules-for-review.md` (Codex `<repo>/.omx/plans/rules-for-review.md`):
  ```bash
  node -e "const f=require('fs'),p=require('path'),[,a,b]=process.argv;f.mkdirSync(p.dirname(b),{recursive:true});f.copyFileSync(a,b)" "<RQ>/rules-for-review.md" "<R>"
  ```
  After the brief, put this text in the args as it is, with the real path for `<R>` (OMX's `$ralplan` too; `codex-plan.md` has it), then the `ralplan` line of "시작".
  ```text
  검토자에게(회차마다 Architect 와 Critic 의 지시 맨 앞에 글자 그대로 넣음): 먼저 <R> 를 끝까지 읽고 그 파일의 `검토자` 절로 판정하라. 읽지 못하면 판정하지 말고 읽지 못했다고만 답하라.
  그 줄 뒤에 넣을 것: 사용자의 요청 원문(줄이거나 바꿔 쓰지 않음), 계획과 함께 볼 자료의 경로, deliberate 인지, 2회차부터 앞 회차의 blocker 와 처리, Critic 이면 Architect 의 답. 넣지 않을 것: 기준을 줄여 옮긴 글, 새 blocker 를 찾으라는 말, 살펴볼 위험, 바라는 판정.
  계획을 쓰고 고치는 쪽: 쓰기 전과 고치기 전마다 <R> 의 `계획을 쓰고 고치는 쪽` 절을 읽고 그대로 지킨다.
  ```
- **Codex without `agent_type` in `spawn_agent`:** do not call OMX's `$ralplan`. Plan by `<RQ>/codex-plan.md` (Phase 0), with its `--deliberate` items unless `--short` was passed, and go on with the plan it leaves in `.omx/plans/`. Do the same when OMX's `$ralplan` ends in a runtime error before any reviewer verdict (Phase 0). The Phase 4 summary carries the one line it asks for.
- **Codex: plan only.** OMX 0.21's `$ralplan` ends by moving on to `$ultragoal`. Tell it to write the plan and stop there: no `$ultragoal`, `$ralph`, `$team` or implementation. Phase 2 is banker's `ralph`.
- ralplan runs **Planner → Architect → Critic** to consensus (max 5 iterations), and in deliberate mode adds a **pre-mortem (3 scenarios) + expanded test plan (unit/integration/e2e/observability)**.
- **`ITERATE` or `REJECT` is not the end of planning.** Revise the plan, then get a new Architect review and a new Critic verdict on the revised text, never the Critic's alone, until the Phase 1 row of "시작" holds or until all 5 rounds are used; stop earlier only when a blocker needs the user's decision. A plan only revised after `ITERATE` or `REJECT` with no new verdict is unapproved, however small the points left. Suggestions that came with the `APPROVE` may be merged. Do not lower a reviewer's blocker to a note yourself. 판정은 검토자의 판정 줄로만 읽는다. 그 줄이 `APPROVE` 가 아니면 "고치면 재검토 없이 승인" 같은 말이 붙어 있어도 승인이 아니다. 그런 답을 받으면 고친 뒤 그 검토자에게 고친 곳을 다시 보여 `APPROVE` 판정 줄을 받는다(`codex-plan.md` 로 계획했으면 그 절차의 새 회차로 받는다).
- Capture the final plan and its path in `.omc/plans/`: **ADR + ordered user stories + per-story testable acceptance criteria + the test plan**. This is the seed for Phases 2–3 and the durable record of the run.
- Autonomy: treat the consensus-approved plan as approved-for-execution and continue. (`--gated` → pause here for user approval, then continue.)

### Before Phase 2 — record what already fails
- Make the gate folder with `node '<RQ>/gate-evidence.mjs' init --cwd '<repo>'` (its `dir` is the gate folder `<g>`) and run each targeted QA dimension's command once on the unchanged tree, through ralph-qa's runner, as iteration 0: `node '<RQ>/gate-evidence.mjs' run --dir '<g>' --id <dimension> --cmd '<command>' --timeout <seconds> --iter 0 --cwd '<repo>'`. One command per dimension (no `&&` or `;` chains), a `--timeout` on each; `scenarios` has no baseline (its rows test the change).
- This **pre-change record** (iteration 0 in `<g>/evidence.md`) is the QA gate's baseline: ralph-qa counts a failure with the same command and failure signature as not this change's (`baseline`). It covers checks outside ralph's feedback commands. On Codex banker's `ralph` keeps a baseline of its own in its own gate folder; this one is still the QA gate's. On Codex the runner writes outside the workspace: ask for approval to run it outside the sandbox.
- Never use `git stash` or `git reset` for this; if the tree already has changes, take the record from a clean copy of HEAD (`git worktree add --detach <tmp> HEAD`, run with `--cwd <tmp>`, then `git worktree remove <tmp>`). A fresh worktree has no installed dependencies (`node_modules`, a venv): link or install them there first, and confirm the commands really ran — a record made only of "command not found" errors is no baseline. The runner writes the folder a command ran in as `<repo>` in the failure signature, so a failure in the copy and the same failure in the repo match.
- The record lives in `<g>`; if the session may compact or end before Phase 3, put the `<g>` path in the `ready-compact` note. The gate folder lives until Phase 3 has its end word: no cleanup's day rule takes it (ralph-qa's gate folder rule).
- **Not a git repo** (common for a new project): if `init` (or `run`) stops with `not-a-git-tree` (exit 3, nothing made or run), first check that the folder the stop names (`checked` in its JSON, an absolute path) is the target repo; if not, call it again with `--cwd '<repo>'`. Only when the target really is no git repo: the gates cannot have evidence (the work tree fingerprint sees no change). Take no baseline, and in Phase 3 hand ralph-qa no `--gates`; it then writes `게이트: 선언 없음(git 저장소 아님)` in its report and seat instructions. Never run `git init` yourself: tell the user that `git init` and a first commit make the gates work next time. The same on both runtimes (Claude Code, and Codex on the npm and the plugin route).

### Phase 2 — EXECUTE: ralph (영속 실행)
- Invoke `Skill("oh-my-claudecode:ralph")` and pass **the plan path plus its stories and acceptance criteria** as ralph's input, so ralph's `prd.json` refinement (its Step 1c) adopts the high-quality, task-specific criteria already produced in Phase 1 — skipping generic "Implementation is complete" PRD theater. Thread `--critic=...` through if specified. End the args with the `ralph` line of "시작" and, on Claude Code, the line `run-cost.mjs` printed (Phase 0).
- **No questions mid-run:** ralph 5.6.1 asks the user once for the PRD's `repoQualityClass` (`prototype`, `production` or `library`) when the task does not say. Infer it from repo signals (CI config, test depth, published package metadata) and put it in the handoff; let ralph ask only when the signals genuinely conflict.
- ralph first records the feedback baseline (`omc ralph verify --write-baseline`: the failures that already existed), then iterates **story-by-story**, delegating to parallel agents where stories allow, until all stories `passes: true`, followed by **reviewer verification → mandatory ai-slop-cleaner deslop → post-deslop regression re-verify**. ralph is the loop authority for this phase. Note its session id (the `<id>` in its PRD path `.omc/state/sessions/<id>/prd.json`) for a resume, and the baseline failures it reports at its closeout for the Phase 4 summary.
- **Close ralph in this order (Claude Code).** Right after its reviewer's approval run `node '<RQ>/ralph-signoff.mjs' '<repo>'`: it writes the recorded approval into ralph's PRD, which `omc ralph closeout` asks for. Then do what it prints: closeout, `omc ralph verify`, `/oh-my-claudecode:cancel`. When it or closeout refuses, never set `architectVerified` by hand or through OMC's `dist` functions: go on, and put the refusing line in the Phase 4 summary. Cancel's summary is no answer; go to Phase 3 in the same turn.
- **Feedback commands are judged by their exit code.** `omc ralph verify` takes exit 0 as a pass and reads no output then, so never pipe a test straight into a filter and never append `|| true`: a failing test then passes. Output still matters: OMC 5.6.1 fingerprints every output line and normalizes only `<number><unit>` durations, timestamps, `/tmp` paths and hex ids, so a summary line that changes between runs or when tests are added reads as a NEW failure (node:test's default reporter: `ℹ duration_ms 151.4`, `ℹ tests 8` — red on every run with no change). Have ralph set the PRD `feedbackCommands` before it records the baseline to forms that are constant on success and name each failure (node:test: `o=$(FORCE_COLOR=0 NODE_NO_WARNINGS=1 node --test --test-reporter=dot 2>&1) || { printf '%s\n' "$o" | grep -Ev '^[.X]+$'; exit 1; }` — the variables keep color codes from slipping past the filter and process-id warnings out of the output; on Windows, where `cmd` runs it, plain `node --test --test-reporter=dot`). If the gate still flags only such lines, fix the commands and re-record ralph's baseline on the current tree (`omc ralph verify --write-baseline`); the pre-change record still tells old failures from new ones. Never edit the baseline file by hand; never stash or reset.
- **Codex: banker `ralph`.** Follow its `SKILL.md` (paths in Phase 0) instead of OMC `ralph`. Hand it the plan path with its stories and acceptance criteria, each targeted dimension's command as a gate (one command per gate id), `--no-deslop` if passed, and "no questions: write assumptions down". `--critic` has no Codex counterpart: ralph's fresh reviewer takes that place. It runs its own gate folder, apart from `<g>`. Go on to Phase 3 only after its `RALPH COMPLETE` line; on `RALPH STOPPED` stop and report its reason. The `repoQualityClass` and `omc ralph verify` bullets above are Claude Code only. For a resume, note its gate folder (`ralph-state.mjs find --cwd '<repo>'` lists it).
- Do not interrupt on "The boulder never stops" continuations (Claude Code) or banker ralph's Stop-hook continuations (Codex) — that signal means ralph's iteration continues. Let it run to completion.

### Phase 3 — QA GATE: banker ralph-qa (QA 순환)
- After ralph completes, invoke ralph-qa once with `--gates=<dimensions> --lens=both` and the `ralph-qa` line of "시작" at the end of the args: every dimension the project supports (default `typecheck,lint,build,tests`, or the `--qa` list; `scenarios` adds adversarial scenario rows). One run covers every dimension: its gate conjunct holds only when each one does.
- Hand it the plan path with its stories and acceptance criteria, the change since `HEAD` as Phase 2 began, the gate folder `<g>` with its iteration-0 baseline (ralph-qa uses it, runs no iteration 0 of its own and does not remove it), and each dimension's one command and timeout. Add the acceptance criterion "each dimension's real command ran through the runner (`gate-evidence.mjs run`) on the tree being judged, as an `observed` record"; a model's account of a command (`reported`) is not evidence. `<g>` holds the gate records only: ralph-qa sends any external-seat payload from a folder of its own.
- Keep author text away from ralph-qa's source-independent seat. In this phase the diff is what is judged (when it is empty because ralph committed, give `prepare --base` the commit from before Phase 2; never put the plan in its place). The Phase 1 files (plan, prd, test-spec) and the acceptance criteria written there never go into ralph-qa's `spec.md`, not as a `file`, `review`, `gate` or `new` line: that puts them in `raw.md`, which this seat reads. Give their paths with ralph-qa's `prepare --author-file '<path>'` (never put in this seat's instructions), and the criteria under `수용 기준:` in `short.md`. The source-independent seat gets the user's request word for word, `raw.md`, `unsent.md`, the repository's own reference files and the gate output. A new plan file is listed in `unsent.md`: the instruction file `prepare` writes already tells this seat not to open `.omc` or `.omx`.
- If author text reached that seat anyway (a tracked or staged plan file is in the diff by itself, or the seat opened one): do not mark 프레이밍 `✅` on ralph-qa's `독립성 축` line (give its `report` `--framing-broken '<reason>'`), and give the reason in the Phase 4 summary.
- With `scenarios`: ralph-qa's nine adversarial classes (malformed input, repeated interruption, prompt injection, cancel and resume, stale state, dirty work tree, hung command, flaky test, misleading success output) each get a scenario row run as `scenario-<n>`, or a one-line reason it does not apply.
- Never fix a baseline failure here; report it apart. A baseline failure whose failing lines point at a file the change touched counts as new, as in ralph: the seats raise it as a blocker.
- If `<g>` is gone (the runner stops with `not-a-run-folder`: a logout or reboot emptied `$XDG_RUNTIME_DIR`, or it was removed): make a new one with `gate-evidence.mjs init` and hand that, with no iteration 0. Never run iteration 0 on the changed tree. Failures that were there before then count as this change's: put the line `gate baseline: none (<g> was gone)` in the summary, with ralph's closeout baseline list beside it.
- ralph-qa owns the loop: its seats judge, the author fixes, it runs the gates again and the same seats judge again, up to its `--max` (5). ultra-init adds no cycle. Read its end word (the word before any parenthesis): `APPROVE` is green; `ITERATE` (its `--max` spent; `원인 gate` when only the gates held it) or `INCONCLUSIVE` is a stop: report the text of Phase 4 and the blockers left. When it has its end word, write its report by its own contract (`보고 계약`) while `<g>` still exists: its `report` command takes `--gates '<g>' --cleaned '게이트 기록 폴더는 호출자가 지움(<g>)'`, since `<g>` is not removed yet, and `--plan '<path>'` for each file Phase 1 wrote (when `codex-plan.md` stood in for OMX's ralplan, also `--plan-by` with its `계획:` line up to the paths). Then run `node '<RQ>/gate-evidence.mjs' cleanup --dir '<g>'` (a `<g>` named `ralph-qa.*`, made before this version, goes with `node '<RQ>/seat-run.mjs' cleanup --dir '<g>'`).
- This is a belt-and-suspenders gate over ralph's own regression: a final all-green check under ultra-init's authority (ralph has already finished, so there is no competing loop).

### Phase 4 — COMPLETE (완료 / 정리)
- `Skill("oh-my-claudecode:cancel")` before the summary, if ralph or another mode is still on: OMC's Stop hook turns back an answer sent while it is. What cancel says is not the answer; the summary below is, in the same turn. If a hook, a notification or a timer calls you after it, do only what it asks and send the whole summary again. On Codex banker's `ralph` sets no OMX mode: there is nothing to cancel for it.
- Emit a **concise, evidence-backed summary**. Its first line is `완료` only when every item of the task list has its evidence, else `STOPPED(<item> 건너뜀)` for an item left out, or `STOPPED(<ITERATE, INCONCLUSIVE or what stopped it>)`. Right under it goes the whole text of ralph-qa's `report`, then: stories delivered, every file this run changed (the paths in `git status --porcelain -uall`, test files included, and those of any commit ralph made), reviewer verdict, deslop result, where the build differs from the plan (read the plan file again beside the final tree; say that a file records it only after reading that file again), the result of the `<g>` cleanup (removed, or the path left and why), and the baseline failures that predate the change (the `baseline` gates and ralph's closeout list), listed apart.
- **The text of `report`** is pasted character for character, never shortened or reworded: `계획:` first, `비용 한도:`, the seats, the gates, `판정:`, `반복:` and any `알림:` line. A sentence such as "QA approved, all tests passed" does not replace it. The number of tests is its `시험:` line: count none yourself and write no other number. Add no reading of your own to its lines: the model and strength of the seats are what `백본(선언):` says, and nothing more. Stopped before Phase 3, there is no such text: write `계획: <the plan's files, or 없음>`, `판정: 없음(Phase 3 미실행)` and, on Claude Code, the line of `node '<RQ>/run-cost.mjs' line '<repo>'`.
- **Resuming an interrupted run:** the plan file in `.omc/plans/` and ralph's PRD (`.omc/state/sessions/<id>/prd.json`, with its stories' `passes` flags) are the durable record. Hand both to a new `ralph` run; for a new session, prepare it with `ready-compact --hand-off`, which must also carry the `<g>` path (the pre-change record) and the first ralph session id. On resume, Phase 3 judges against the iteration-0 records in `<g>`; never run iteration 0 again on the half-changed tree, and do not judge by the baseline a new ralph records there: either would excuse regressions made before the interruption. The same goes for a resume in the same session.

<Stop_Conditions>
Even in autonomous mode, STOP and report when:
- A hard blocker needs user input (missing credentials, external service down, a genuinely ambiguous requirement that scoping cannot resolve).
- The user says stop / cancel / abort → run `Skill("oh-my-claudecode:cancel")`.
- The `omc` CLI check in Phase 0 fails and the user does not update it — ralph cannot run.
- The same failure recurs **3×** across iterations of Phase 2 or 3 — surface it as a potential fundamental problem (mirrors the early exit of ralph and the QA gate).
- ralplan (or the Codex plan procedure in its place) cannot reach consensus within 5 iterations → present the best plan and ask whether to proceed. Write the number of rounds really run (a round is an Architect and a Critic answer on the same plan text), not the cap: `STOPPED(합의 없음, 검토 <n>회)`.
- Phase 3's ralph-qa ends `ITERATE` (its `--max` spent) or `INCONCLUSIVE` → report its verdict line and blockers; do not claim the gate passed.

After STOPPED, change no file, not even a one-line fix: report only, until the user gives a new instruction. Nothing in this skill (its description's "one-line fix" pointer included) authorizes an edit after a stop.

Otherwise: do not stop, and do not ask for permission between phases (the cost limit of Phase 0 is the one question).
</Stop_Conditions>

<Final_Checklist>
- [ ] Phase 0: on Claude Code the `omc` CLI answered `omc ralph verify --help` with its usage (Codex: `omx --version`)
- [ ] Phase 1: consensus-approved plan in `.omc/plans/` with ADR, ordered stories, testable acceptance criteria, and an expanded test plan (deliberate)
- [ ] Phase 2: every ralph story `passes: true`; reviewer verification passed; ai-slop-cleaner deslop done; post-deslop regression green
- [ ] Before Phase 2: each targeted dimension but `scenarios` ran once through `gate-evidence.mjs run --iter 0` on the unchanged tree
- [ ] Phase 3: ralph-qa (`--gates=<dimensions>`) ended `APPROVE` on `observed` gate records for every targeted dimension (typecheck / lint / build / tests, and scenarios when asked); baseline failures reported apart, not fixed
- [ ] Phase 4: mode state cancelled & cleaned; the summary holds the whole text of ralph-qa's `report`, its `계획:` line first
- [ ] Final summary emitted with fresh evidence (no "should" / "looks good" claims — show actual command output)
</Final_Checklist>

## Notes
- **Thin-orchestrator rule:** always invoke the real skills/CLI; never duplicate their internals here. Identifier reference: `ralplan`, `ralph`, `cancel` are **skills** → `Skill("oh-my-claudecode:<name>")`, and banker's `ralph-qa` → `Skill("banker:ralph-qa")`; `architect`, `critic`, `executor`, `verifier`, `qa-tester` are **agents** → `Task(subagent_type="oh-my-claudecode:<name>", ...)`. If an `oh-my-claudecode:<name>` Skill call ever errors with "Agent type not found", you used `Task` for a skill — retry via the `Skill` tool (do not substitute a similarly-named agent).
- **Overrides recap:** `--short` (lighter ralplan), `--gated` (approval pause after planning), `--qa tests,build` (the ralph-qa `--gates` list; add `scenarios` for adversarial rows), `--critic=architect|critic|codex` (ralph reviewer). `--plan-id` went away with the ledger step.
- **Relationship to autopilot:** ultra-init is autopilot-shaped, but adds explicit **deliberate** consensus planning up front and an explicit **terminal QA gate**. If the user wants the stock autonomous pipeline instead, that's `autopilot`; for a durable multi-goal ledger across sessions, `ultragoal`.
