---
name: omx-reference
description: "OMX 의 에이전트, 도구, 팀, 커밋, 스킬 레지스트리 참고 자료(Claude Code 쪽 표도 함께 실림). 에이전트에게 맡기거나, 팀을 꾸리거나, 커밋하거나, OMX 의 도구와 스킬을 쓸 때 자동 로드."
user-invocable: false
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# OMC Reference

Use this built-in reference when you need detailed agent/tool/skill catalog information that does not need to live in every `CLAUDE.md` / `AGENTS.md` session.

**런타임 — 이 문서는 양 런타임 카탈로그를 병기한다.** Claude Code는 **OMC(oh-my-claudecode)**, Codex CLI는 대응 프레임워크 **OMX(oh-my-codex)** 를 쓴다. 아래 §Agent Catalog ~ §Commit Protocol 은 **OMC(Claude) 5.29.1** 기준이고(에이전트 모델은 판마다 다를 수 있음. 설치된 판의 `agents/<이름>.md` 의 `model:` 이 기준), 말미의 **§OMX (Codex) Catalog** 에 OMX 대응 카탈로그를 실측 정리했다. 이름이 대체로 대응하나 1:1은 아닐 수 있으니 설치 환경(`~/.claude` ↔ `~/.codex`) 기준으로 확인하라. **OMC 5.0.0 은 워크플로 17개를 별칭 없이 삭제했다**(§Retired in OMC 5). 삭제된 이름을 부르면 실패한다.

## Agent Catalog

Prefix: `oh-my-claudecode:`. See `agents/*.md` for full prompts.

- `explore` (haiku) — fast codebase search and mapping
- `analyst` (opus) — requirements clarity and hidden constraints
- `planner` (opus) — sequencing and execution plans
- `architect` (opus) — system design, boundaries, and long-horizon tradeoffs
- `debugger` (sonnet) — root-cause analysis and failure diagnosis
- `executor` (sonnet) — implementation and refactoring
- `verifier` (sonnet) — completion evidence and validation
- `tracer` (sonnet) — trace gathering and evidence capture
- `security-reviewer` (sonnet in 5.29.1; opus in 5.8.10 and earlier) — trust boundaries and vulnerabilities
- `code-reviewer` (opus) — comprehensive code review
- `test-engineer` (sonnet) — testing strategy and regression coverage
- `designer` (sonnet) — UX and interaction design
- `writer` (haiku) — documentation and concise content work
- `qa-tester` (sonnet) — runtime/manual validation
- `scientist` (sonnet) — data analysis and statistical reasoning
- `document-specialist` (sonnet) — SDK/API/framework documentation lookup
- `git-master` (sonnet) — commit strategy and history hygiene
- `code-simplifier` (opus) — behavior-preserving simplification
- `critic` (opus) — plan/design challenge and review

## Model Routing

- `haiku` — quick lookups, lightweight inspection, narrow docs work
- `sonnet` — standard implementation, debugging, and review
- `opus` — architecture, deep analysis, consensus planning, and high-risk review
- `fable` — Claude Fable 5, above Opus, when passed explicitly

The session model chosen with `/model` drives only the main loop; delegated agents run on their pinned tier unless `model` is passed or `agents.<name>.model` overrides it.

## Tools Reference

### External AI / orchestration
- `/team N:executor "task"` (`team-exec` worker type: executor, debugger, designer, codex, gemini, antigravity)
- `omc team N:claude|codex|gemini|cursor|grok|antigravity[:role] "..."`
- `omc ask <claude|codex|gemini|antigravity|grok|cursor|muse>` (skill: `/oh-my-claudecode:ask`)
- Multi-model synthesis (formerly `/ccg`, removed in 5.0.0): `/oh-my-claudecode:ask codex` + `/oh-my-claudecode:ask antigravity`, then synthesize, or `/team`

### OMC CLI (OMC 5)
- `omc ralph verify [--write-baseline] [--session <id>]` — feedback baseline and gate that `ralph` runs itself; the global CLI must match the plugin (a 4.x CLI lacks it, and `ralph` then stops)
- `omc ultragoal create-goals|complete-goals|add-goal|checkpoint|record-review-blockers|record-user-blocker|status|list-plans` — durable multi-goal ledger under `.omc/ultragoal/`

### OMC state
- `state_read`, `state_write`, `state_clear`, `state_list_active`, `state_get_status`, `state_migrate_non_git`

### Wiki, shared memory, traces
- `wiki_ingest`, `wiki_query`, `wiki_list`, `wiki_read`, `wiki_lint`, `wiki_add`, `wiki_delete`
- `shared_memory_read`, `shared_memory_write`, `shared_memory_list`, `shared_memory_delete`, `shared_memory_cleanup`
- `trace_timeline`, `trace_summary`, `session_search`

### Team runtime
- Claude Code 2.1.178+ removed native `TeamCreate`/`TeamDelete`. With `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` each session has one implicit team: spawn teammates directly with the Agent/Task tool (`name="worker-N"`) and coordinate through `SendMessage` and the shared task list (`TaskCreate`, `TaskList`, `TaskGet`, `TaskUpdate`)

### Notepad
- `notepad_read`, `notepad_write_priority`, `notepad_write_working`, `notepad_write_manual`, `notepad_prune`, `notepad_stats`

### Project memory
- `project_memory_read`, `project_memory_write`, `project_memory_add_note`, `project_memory_add_directive`

### Code intelligence
- LSP: `lsp_hover`, `lsp_goto_definition`, `lsp_find_references`, `lsp_diagnostics`, and related helpers
- AST: `ast_grep_search`, `ast_grep_replace`
- Utility: `python_repl`, `deepinit_manifest`, `list_omc_skills`, `load_omc_skills_local`, `load_omc_skills_global`

## Skills Registry

Invoke built-in workflows via `/oh-my-claudecode:<name>` (OMC 5.29.1).

### Canonical workflows (Tier-0)
- `plan` → `execute` → `review` → `verify` — plan, build, review, verify. As plugin skills they are `/oh-my-claudecode:plan` and `/oh-my-claudecode:review`; a standalone install (`omc setup` copying skills into `~/.claude/skills/`) names them `omc-plan` and `omc-review`, because the bare names collide with Claude Code's own `/plan` and `/review`
- `ralplan` — consensus planning (Planner → Architect → Critic); stops at a `pending approval` plan
- `deep-interview` — Socratic ambiguity-gated requirements workflow

### Directly invocable workflows
- `autopilot` — full autonomous execution from idea to working code
- `ralph` — PRD-driven persistence loop with a configurable reviewer; needs the `omc` CLI (`omc ralph verify`)
- `ultragoal` — durable multi-goal plan and ledger with Claude Code `/goal` handoff
- `autoresearch` — stateful single-mission improvement loop

### Lanes and quality
- `team` — N coordinated agents on a shared task list (`team-plan` → `team-prd` → `team-exec` → `team-verify` → `team-fix`)
- `research` — grounded, sourced investigation; `external-context` — parallel external doc lookup
- `trace` — competing-hypothesis tracing; `debug` — diagnose OMC session or repo state
- `verify` — evidence before a completion claim (gathers evidence, does not fix)
- `visual-verdict` — screenshot-to-reference QA verdict
- `tdd` — test-first at agreed seams
- `ai-slop-cleaner` — regression-safe cleanup, an opt-in lane of `review`
- `minimal-code-discipline`, `minimal-prose-discipline`, `agent-doc-discipline` — writing-time disciplines for code, replies, and agent-facing docs

### Shipyard and repo workflows
- `drydock` (harness seed), `launch` (governed delivery pipeline), `harbor` (intake of issues and PRs), `intent` (requirements intake), `ask-navigator` (decision map), `map` (which skill owns which job), `loft` (throwaway design artifact), `refit` (environment retrospective), `architecture-survey`
- `graph` (declarative DAG runtime), `diagram`, `pr` (PR body from OMC's paper trail), `release`, `deepinit`, `self-improve`

### Utility skills
- `ask`, `cancel`, `remember`, `skillify`, `skill`, `wiki`, `omc-setup`, `omc-doctor`, `hud`, `project-session-manager` (alias `psm`), `configure-notifications`

### More skills in 5.29.1
Names only; read a skill's own description before calling it. Versions up to 5.8.10 may lack them.
- Debug, CI and review: `fix-ci`, `fix-merge-conflicts`, `get-pr-comments`, `babysit`, `interrogate`, `blast-radius`, `co-change`, `actions-audit`, `repo-health`, `agent-quality`, `design-audit`, `benchmark-checklist`, `architect`, `arena`
- Method: `sdd`, `principles`, `statechart`, `typescript-best-practices`, `hillclimb`, `reframe`, `figure-it-out`, `sharpen`, `correct`, `guard`, `create-verification-skill`, `maintain-verification-skill`, `create-formal-verification-skill`, `maintain-formal-verification-skill`
- Explain and write: `how`, `why`, `teach`, `learn-codebase`, `in-your-own-words`, `technical-writing`, `doc-delivery`, `doc-sync`, `show-me-your-work`, `ketchup`, `ketchup-video`, `video-pipeline`, `bro`
- Work tracking: `task-list`, `standup`, `what-did-i-get-done`, `goal-draft`, `pr-program`, `plan-clusters`, `stacked-delivery`, `handoff`, `session-flow`, `beads`, `recall`, `reflect`, `km`, `pathfinder`
- Delivery and setup: `blue-green-deploy`, `release-watch`, `whats-new`, `accounts`, `models`, `personal-mode`, `agent-topology`, `bot-webhook-ui`, `data-analysis`, `screenpipe`

### Retired in OMC 5 (removed, no alias)

| Removed | Use instead |
|---|---|
| `ultrawork`, `pipeline` | `execute` (or `team` for coordinated parallel workers) |
| `ultraqa` | `verify` |
| `ultrapilot`, `swarm`, `omc-teams` | `team` (or `omc team`) |
| `merge-readiness`, `understanding-gate` | `review` |
| `deep-dive`, `sciomc` | `research` |
| `ccg` | `ask` + `team` |
| `setup` | `omc-setup` |
| `mcp-setup` | `claude mcp add <name> ...` |
| `omc-reference` | `wiki` |
| `learner`, `writer-memory` | `remember` |
| `local-build-reminder` | none |

### Keyword triggers kept compact in CLAUDE.md
- `"autopilot"→autopilot`
- `"ralplan"→ralplan`
- `"deep interview"→deep-interview`
- `"deslop" / "anti-slop"→ai-slop-cleaner` (opt-in lane of review)
- `"deep-analyze"→analysis mode`
- `"tdd"→TDD mode`
- `"deepsearch"→codebase search`
- `"ultrathink"→deep reasoning`
- `"cancelomc"→cancel`
- Team orchestration is explicit via `/team`.

## Team Pipeline

Stages: `team-plan` → `team-prd` → `team-exec` → `team-verify` → `team-fix` (loop).

- Use `team-fix` for bounded remediation loops.
- `team ralph` links the team pipeline with Ralph-style sequential verification.
- Prefer team mode when independent parallel lanes justify the coordination overhead.

## Commit Protocol

Use git trailers to preserve decision context in every commit message.

### Format
- Intent line first: why the change was made
- Optional body with context and rationale
- Structured trailers when applicable

### Common trailers
- `Constraint:` active constraint shaping the decision
- `Rejected:` alternative considered | reason for rejection
- `Directive:` forward-looking warning or instruction
- `Confidence:` `high` | `medium` | `low`
- `Scope-risk:` `narrow` | `moderate` | `broad`
- `Not-tested:` known verification gap

### Example
```text
feat(docs): reduce always-loaded OMC instruction footprint

Move reference-only orchestration content into a native Claude skill so
session-start guidance stays small while detailed OMC reference remains available.

Constraint: Preserve CLAUDE.md marker-based installation flow
Rejected: Sync all built-in skills in legacy install | broader behavior change than issue requires
Confidence: high
Scope-risk: narrow
Not-tested: End-to-end plugin marketplace install in a fresh Claude profile
```

## OMX (Codex) Catalog

**런타임:** oh-my-codex(OMX), Codex CLI. 설치/점검 `omx setup` · `omx doctor`. 스킬은
`~/.codex/skills/<name>/SKILL.md`(**dir == frontmatter name**)를 자동탐색. 실측 기준 oh-my-codex
0.22.11 패키지 — `omx setup` 이 까는 묶음은 그 일부일 수 있고 버전에 따라 목록이 바뀌니 설치 환경에서 확인.
`omx setup --plugin` 으로 설치하면 스킬은 `~/.codex/plugins/cache/oh-my-codex-local/oh-my-codex/<판>/skills/<name>/SKILL.md` 에만 있고 `~/.codex/skills/`, `~/.codex/prompts/` 는 비어 있다.
OMC 5 와 달리 `ultraqa` 는 아직 있고, `ralph`·`ultrawork`·`pipeline`·`swarm` 은 OMX 에서도 없어졌다(아래 표).

### OMX Agent Prompts
`~/.codex/prompts/*.md`, 하위 에이전트 정의는 `~/.codex/agents/*.toml` (OMX 오케스트레이션이 사용, 0.22.11 기준. `--plugin` 설치에는 `agents/*.toml` 만 있음). OMC 에이전트에 대응 + Codex 확장:
- 대응: `analyst` · `architect` · `critic` · `debugger` · `executor` · `verifier` · `explore` · `planner` · `git-master` · `designer` · `qa-tester` · `security-reviewer` · `test-engineer` · `writer` · `code-reviewer` · `code-simplifier`
- 확장: `vision` · `researcher` · `ux-researcher` · `product-manager` · `product-analyst` · `information-architect` · `dependency-expert` · `api-reviewer` · `performance-reviewer` · `quality-reviewer` · `quality-strategist` · `style-reviewer` · `team-orchestrator` · `team-executor` · `build-fixer` · `explore-harness`

### OMX Skills Registry
`$<name>` 로 호출:
- **오케스트레이션**: `ralplan` · `plan` · `ultraqa` · `ultragoal` · `autopilot` · `team` · `ai-slop-cleaner` · `visual-ralph` · `deep-interview` · `cancel` · `worker`
- **리서치/분석**: `autoresearch` · `best-practice-research` · `analyze`
- **자문/리뷰**: `ask`(로컬 Claude/Gemini 자문 통합 진입점) · `code-review`
- **셋업/유틸**: `omx-setup` · `doctor` · `hud` · `wiki` · `skill` · `configure-notifications` · `design` · `git-master` · `performance-goal`

OMX 0.22.11 에서 없어진 스킬. 이름을 불러도 안내 글만 나오거나 스킬이 없다:

| 없어진 이름 | 대신 |
|---|---|
| `ralph`, `ralph-init` | banker `ralph`(npm 길 `$banker-ralph`, 플러그인 길 `$banker:ralph`) 또는 `$ultragoal`. `omx ralph` CLI 는 남아 있음 |
| `ultrawork`, `swarm`, `ecomode` | `$team` |
| `pipeline`, `prometheus-strict` | `$plan` |
| `autoresearch-goal` | `$autoresearch` |
| `deepsearch` | `$analyze` |
| `review`, `security-review` | `$code-review`(보안 검토는 `security-reviewer` 프롬프트) |
| `visual-verdict`, `web-clone` | `$visual-ralph` |
| `frontend-ui-ux` | `$design` |
| `ask-claude`, `ask-gemini` | `$ask` |
| `help` | `$omx-setup` 이나 `omx doctor` |
| `tdd`, `trace`, `note`, `build-fix` | 대체 스킬 없음 |

### OMX Interfaces
- **스킬**: `~/.codex/skills/<name>/`(dir==name. `--plugin` 설치는 위의 plugins/cache 경로). **커맨드/프롬프트**: `~/.codex/prompts/<name>.md`(스킬 목록과 별개 표면).
- **외부 LLM**: `$ask`(로컬 Claude/Gemini CLI 자문).
- **MCP**: `codex mcp add <NAME> (--url <URL> | -- <COMMAND>...)`.
- **`/copy` 등 슬래시 명령은 Codex TUI 내장**(컴파일 바이너리 — `~/.codex/skills`·`prompts`·`--help` 목록엔 안 뜸).
- ⚠️ `~/.codex/AGENTS.md` 본문은 `omx setup/doctor` 가 재생성 → **직접 쓰지 말 것**(조각 소실). `omx setup --merge-agents` 로 다시 만들 때 남는 것은 `<!-- USER:OMX:POLICY:START -->` … `<!-- USER:OMX:POLICY:END -->` 로 감싼 블록뿐이고(banker `tone-compact`, `anti-drm` 이 이 방식), `--force` 나 덮어쓰기 확인으로 새로 쓰면 그 블록도 사라진다(백업은 `~/.omx/backups/setup/`). 비대화형 `omx setup` 은 기존 AGENTS.md 덮어쓰기를 건너뛴다.

### OMC ↔ OMX 대응
OMC(Claude) ↔ OMX(Codex) 는 대체로 대칭이다: `claude mcp`↔`codex mcp`, `~/.claude`↔`~/.codex`,
`/copy`(양쪽 내장), 에이전트/스킬 이름 대응(1:1은 아님). banker/join-us 스킬은 양 런타임에 동일
본문으로 배포되며(Codex 복사 시 frontmatter `name:`만 `<plugin>-<name>` 으로 재작성) 본문이
**런타임 인식**으로 두 형태를 병기한다.
