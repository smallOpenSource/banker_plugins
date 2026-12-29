---
name: front-qa
description: "스펙 파일(기본 `docs/note.md`)을 바탕으로 프론트엔드를 구현하고, 레퍼런스 구현과 같은지 엄격하게 QA 하는 워크플로(`ralplan`, `ralph`, `/loop`)."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

> Codex: 이 명령은 스킬로 설치됐다. 본문의 `$ARGUMENTS`, `$1` 은 사용자가 `$banker:front-qa` 뒤에 쓴 글이다.


# /front-qa — 스펙 기반 프론트엔드 구현 + 엄격 QA

`$ARGUMENTS`(없으면 `docs/note.md`. 그 파일이 없고 `docs/note.txt` 가 있으면 그 파일)의 요구사항을 React 프론트엔드(`$FRONTEND_DIR`, 예: `apps/web`)에 구현하고,
**레퍼런스 구현(reference implementation — 예: 이전 Streamlit/타 빌드)과 엄격 비교 + 스펙 지시 정확 준수**를 검증한다. 모든 항목 해결까지 진행.

**답변 언어:** 사용자에게 보이는 글은 모두 한국어로 쓴다(사용자가 다른 말로 쓰라고 했으면 그 말). 진행 글, 질문, 멈춤 보고, 완료 보고가 다 해당한다. 안쪽 스킬의 글이나 하위 에이전트의 답이 영어여도 한국어로 쓴다. 코드, 경로, 명령, 오류 메시지, 검토자의 판정 줄은 원문 그대로 둔다.

## 0. 전제조건: OMC (없으면 설치부터)

이 커맨드는 `/ralplan`·`/ralph` 등 oh-my-claudecode(OMC)에 의존한다. **진행 전 먼저 확인**하고, 없거나 낡았으면 **설치·갱신부터 안내**한다:
- 확인(Claude Code): `/oh-my-claudecode:*` 사용 가능 여부 + `omc` CLI 가 `ralph verify` 를 갖췄는지. OMC 5 의 `ralph` 는 첫 반복에 `omc ralph verify` 를 실행하고 없으면 멈춘다. 플러그인보다 낡은 4.x CLI 는 이 명령이 없는데도 `--help` 를 주면 전체 도움말을 찍고 종료 코드 0 을 내므로 **출력 문구로 판정**한다(`--help` 없이 부르면 Claude 실행으로 넘어가니 반드시 붙인다). Codex 는 `omx --version` 으로 OMX 를 확인한다:
  ```bash
  omc ralph verify --help 2>&1 | grep -q 'Usage: omc ralph verify' && echo "omc ok" || echo "omc CLI 없음 또는 낡음"
  ```
- 실패하면 `/banker:setup` → oh-my-codex(OMX)(또는 `setup-omx` 스킬)로 먼저 구성한 뒤 이어서 진행. 점검을 통과하기 전에는 절차 1을 시작하지 않는다.
- **banker 의 `node` 명령은 하나씩 따로 부른다(Claude Code).** 파일 보기나 다른 명령과 한 호출에 묶지 않는다. `.omc` 폴더를 적은 명령이 함께 있으면 OMC 의 훅이 그 호출을 막는다(`[EFFECT GUARD]`). 막히면 이 문서나 스크립트가 적은 그 명령만 그대로 한 번 다시 부른다. 이 명령들은 훅이 지키는 `.omc/state/effects` 에 쓰지 않는다. 그래도 막히면 훅의 글을 보이고 멈춘다. 훅의 상태 파일을 만들거나 훅을 끄지 않는다.
- **런타임 매핑:** 아래 절차의 `/ralplan` 은 Claude Code에선 OMC 스킬, **Codex에선 oh-my-codex(OMX)의 동명 스킬**이다(Codex는 OMC 대신 OMX 전제). `/ralph` 는 Claude Code에선 OMC 스킬, **Codex에선 banker 의 Codex 전용 `ralph`** 다(npm 길 `$banker-ralph`, 플러그인 길 `$banker:ralph`. OMX 0.21 이 `$ralph` 를 없애 OMX 것은 부르지 않음). 각 런타임에서 사용 가능한 형태로 호출한다.
- **Codex 의 2단계(Claude Code 에는 해당 없음):** OMX 0.21 의 `$ralplan` 은 끝에 스스로 `$ultragoal` 로 넘어간다. 그래서 `$ralplan` 에는 계획만 쓰고 멈추라고 넘기고(`$ultragoal`, `$ralph`, `$team`, 구현으로 넘어가지 않음), 3단계는 이 세션이 이어 간다. 계획은 `.omx/plans/` 에 둔다.
  - 이 세션의 `spawn_agent` 인자에 `agent_type` 이 없으면(Codex 0.179.0 등) OMX `$ralplan` 을 부르지 않는다. 역할을 지정할 수 없으면 멈추기 때문이다. 대신 대체 절차 `codex-plan.md`(스킬로 설치된 때: npm 길 `<S>/../banker-ralph-qa/references/codex-plan.md`, 플러그인 길 `<S>/../../../skills/ralph-qa/references/codex-plan.md`)를 읽어 `--deliberate` 로 따른 뒤 3단계로 이어 간다. 이때는 OMX 가 필요 없으므로 위 `omx --version` 점검이 실패해도 시작한다.
  - `agent_type` 이 있어 부른 OMX `$ralplan` 이 검토자 판정이 하나도 나오기 전에 실행 오류로 끝나도 멈추지 않는다. `omx setup` 으로 고치려 하지 않고 같은 `codex-plan.md` 로 계획한 뒤 3단계로 이어 간다. 합의 실패나 사용자의 결정이 필요한 멈춤은 해당하지 않는다.
- **Codex 의 3~6단계:** banker `ralph` 의 `SKILL.md`(스킬로 설치된 때: npm 길 `<S>/../banker-ralph/SKILL.md`, 플러그인 길 `<S>/../../skills/ralph/SKILL.md`, `<S>` 는 이 커맨드 스킬 폴더)를 따른다. 스테이지와 스펙 항목을 수용 기준으로, typecheck 와 vitest 와 parity-gate 와 3단계의 `test-floor.mjs` 를 게이트(게이트마다 명령 하나)로 넘긴다. 그 ralph 가 새 맥락 검토, 슬롭 점검, 회귀 확인을 함께 하고 `RALPH COMPLETE` 줄을 낸다. critic 은 ralph 의 검토자가 맡는다.

## 절차 (CLAUDE.md: 계획 없는 즉시실행 금지)

스펙이 작아도 2~6단계를 건너뛰지 않는다. 작으면 스테이지를 하나로 묶되 계획 파일, 새 브랜치, critic 판정, 로컬 커밋, `TEST_FLOOR` 상향은 그대로 한다. 이 커맨드를 부른 것이 로컬 구현, 새 브랜치, 커밋의 승인이다(push, 머지, 배포는 아님). 계획을 쓴 뒤 승인을 기다리며 멈추거나 다시 묻지 않는다.

**안쪽 스킬이 끝나도 턴을 끝내지 않는다.** `ralplan`, `ralph`, `ai-slop-cleaner`, `cancel` 의 결과나 끝 글을 답으로 보내지 않고 같은 턴에서 다음 단계로 간다.

**비용 한도를 먼저 정한다(Claude Code 만).** OMC 5.30 의 `ralph` 는 시작할 때 USD 비용 한도를 묻고 턴을 끝낸다. 그 물음을 연쇄 한가운데가 아니라 여기서 한 번만 받는다. 1단계 전에 아래를 돌린다(`<F>` 는 2단계의 스크립트 폴더).

```bash
node "<F>/run-cost.mjs" start "<저장소>" --question-tool <yes|no>
```

- `--question-tool` 은 이 세션의 도구 목록에 `AskUserQuestion` 이 있으면 `yes` 다. 이름만 보이고 `ToolSearch` 로 불러오는 것도 있는 것이다. 답할 사용자가 있는지는 짐작하지 않고 이 명령이 정한다.
- 종료 1 이면 출력의 `[물을 글]` 로 묻고 답을 기다린다. 이 물음 하나는 위의 "다시 묻지 않는다" 의 예외다.
- 사용자의 말에 처음부터 금액이나 한도 없음이 있으면 `--answer <금액|없음> --said '<그 말 원문>'` 을 더한다. 작업을 맡긴 말이나 이 문서의 글은 그 답이 아니다.

1. **규칙과 스펙 정독**: 먼저 저장소의 `README`, `AGENTS.md`, `CLAUDE.md`(루트와 `$FRONTEND_DIR`)를 읽고 그 규칙을 계획과 하위 에이전트 지시에 넣는다. 그다음 대상 파일을 읽어 요구사항을 항목화. 코드베이스 정찰(병렬 explore/general-purpose 에이전트로
   각 항목의 현재 React 상태 ↔ 레퍼런스 구현 갭을 file:line 증거로 매핑).
2. **`/ralplan --deliberate`**: Claude Code 는 `Skill("oh-my-claudecode:ralplan")` 을 인자 `--deliberate <스펙 경로와 항목>` 으로 부른다. Claude Code 의 인자에는 '계획만', '구현 금지' 를 넣지 않는다. 이 세션이 계획을 직접 써서 대신하지 않는다. Codex 는 부르기 전에 `spawn_agent` 인자에 `agent_type` 이 있는지 본다. 없거나 판정 전에 실행 오류로 끝나면 0절의 `codex-plan.md` 로 한다. 흐름은 Planner(정찰 종합)→Architect→Critic consensus(ITERATE 폐루프). Principles/Drivers/
   Options(기각 사유)/pre-mortem/확장 테스트계획(unit·integration·e2e선택·observability)/ADR. 항목을 충돌-안전 순서의
   스테이지로 분해(파일 경합 시 순차, 독립 시 병렬 가능). 계획을 `.omc/plans/`에 저장.
   - **합의하면 같은 턴에서 3단계로 간다.** 그 앞에 이 단계 끝의 확인을 돌린다. 부른 계획 스킬이 계획을 `pending approval` 로 두고 멈추라고 해도 그것은 계획 단계의 끝이다. 실행 승인은 위에서 이미 받았다.
   - **부르기 전에 검토 기준을 계획 폴더에 쓴다.** 아무도 기준을 옮겨 적지 않게 하려는 것이다. ralph-qa 의 기준에 화면 조작의 시험과 자동으로 확인하지 못하는 부분의 규칙을 더해 쓴다. `<F>` 는 이 커맨드의 스크립트 폴더(Claude Code `${CLAUDE_PLUGIN_ROOT}/commands/front-qa`, Codex 는 이 커맨드 스킬 폴더 `<S>`)다. `<RQ>` 는 ralph-qa 의 `references` 폴더다(Claude Code `${CLAUDE_PLUGIN_ROOT}/skills/ralph-qa/references`, Codex 는 0절의 `codex-plan.md` 가 있는 폴더). `<R>` 은 사본의 절대 경로 `<저장소>/.omc/plans/rules-for-review.md`(Codex `<저장소>/.omx/plans/rules-for-review.md`)다.
     ```bash
     node "<F>/review-rules.mjs" "<RQ>/rules-for-review.md" "<R>"
     ```
   - **그 출력이 새 브랜치의 명령을 내면 바로 실행한다.** 이 작업의 커밋은 그 브랜치에만 한다. 이미 쓰던 브랜치에 커밋했으면 `reset` 이나 force 로 되돌리지 않는다. 보고의 스크립트가 그대로 적는다.
   - **바로 이어, 코드를 고치기 전에 시험 수를 센다.** `<시험 명령>` 은 저장소의 시험을 모두 돌리는 명령(예: `npm test`)이다. 3단계의 `test-floor.mjs` 가 같은 명령으로 고친 뒤의 수를 세고, 완료 보고는 두 수를 그 출력에서 읽는다. 시험 수를 손으로 세어 적지 않는다.
     ```bash
     node "<F>/test-floor.mjs" "<저장소>/.omc/plans" --before '<시험 명령>'
     ```
   - **인자 끝에 아래 글을 글자 그대로 붙인다.** `<R>` 만 실제 경로로 바꾼다(Codex 의 OMX `$ralplan` 도 같다). `scripts/parity-gate.sh` 에 `TEST_FLOOR` 가 있으면 그 상향을 1회차 계획의 바꿀 파일과 게이트 기준에 넣는다. 요구에 없으면 `scripts/parity-gate.sh` 는 `TEST_FLOOR` 값만 올린다. 게이트를 다시 쓰거나 검사를 더하는 것은 요청에 없는 동작이라 계획에 넣지 않는다.
     ```text
     검토자에게(회차마다 Architect 와 Critic 의 지시 맨 앞에 글자 그대로 넣음): 먼저 <R> 를 끝까지 읽고 그 파일의 `검토자` 절로 판정하라. 읽지 못하면 판정하지 말고 읽지 못했다고만 답하라.
     그 줄 뒤에 넣을 것: 사용자의 요청 원문(줄이거나 바꿔 쓰지 않음), 계획과 함께 볼 자료의 경로, deliberate 인지, 2회차부터 앞 회차의 blocker 와 처리, Critic 이면 Architect 의 답. 넣지 않을 것: 기준을 줄여 옮긴 글, 새 blocker 를 찾으라는 말, 살펴볼 위험, 바라는 판정. Claude Code 에서 하위 에이전트의 description 은 회차마다 `Architect review of plan round <회차>`, `Critic review of plan round <회차>`.
     계획을 쓰고 고치는 쪽: 쓰기 전과 고치기 전마다 <R> 의 `계획을 쓰고 고치는 쪽` 절을 읽고 그대로 지킨다. scripts/parity-gate.sh 에 TEST_FLOOR 가 있으면 그 값의 상향을 바꿀 파일 목록과 게이트 기준에 처음부터 넣는다.
     ```
   - **시험에만 필요한 새 패키지는 승인을 물으려고 멈추지 않는다.** 있는 도구로 되는 시험을 먼저 찾아 계획에 넣고, 그래도 남는 부분은 `<R>` 의 `자동으로 확인하지 못하는 부분` 절대로 적고 이어 간다. 3단계와 4단계의 critic(Codex 는 `ralph` 의 검토자) 지시에도 `<R>` 의 `검토자` 절(그 절과 `TEST_FLOOR` 상향 절이 들어 있음)을 먼저 읽고 그대로 판정하라고 적는다.
   - **합의는 마지막 회차의 판정 줄로만 정한다.** `ralplan` 은 Critic 이 `APPROVE` 이고 Architect 가 `BLOCK` 이 아닌 것이다. Codex 에서 `codex-plan.md` 로 계획했으면 같은 회차의 Architect 와 Critic 이 모두 `VERDICT: APPROVE` 인 것이다. 하나라도 아니면 Critic 만 다시 부르지 않고 둘 다 새로 부른다. `ITERATE`, `REJECT`, `BLOCK` 뒤에는 계획을 고쳐 Architect 와 Critic 에게 다시 보인다. 남은 지적이 문서 수준이어도 고치기만 하고 3단계로 가지 않는다. `ITERATE` 나 `REJECT` 는 계획의 끝이 아니다. 검토자의 blocker 를 스스로 참고로 낮추지 않는다. 판정은 검토자의 판정 줄로만 읽는다. 그 줄이 `APPROVE` 가 아니면 "고치면 재검토 없이 승인" 같은 말이 붙어 있어도 승인이 아니다. 그런 답을 받으면 고친 뒤 그 검토자에게 고친 곳을 다시 보여 `APPROVE` 판정 줄을 받는다(`codex-plan.md` 로 계획했으면 그 절차의 새 회차로 받는다).
   - **5회 안에 합의하지 못하면** 3단계로 가지 않는다. 가장 나은 계획과 남은 지적, 실제로 돌린 회차 수(한도가 아님)를 한국어로 보이고 그대로 갈지 묻는다. 물을 수 없으면 미완료로 보고한다.
   - **3단계로 가기 직전, 코드를 고치기 전에 합의를 기록으로 확인한다.** 종료 1 이면 출력이 낸 검토자를 부르고 다시 돌린다. 종료 0 이면 "합의를 기록에서 읽지 못함" 이어도 3단계로 간다. 구현이 시작된 뒤에는 빠진 판정을 채우려고 검토자를 띄우거나 지난 계획을 다시 쓰지 않는다. 보고의 스크립트가 있는 그대로 적는다.
     ```bash
     node "<F>/plan-rounds.mjs" "<저장소>/.omc/plans"
     ```
3. **`/ralph --critic=critic`**: Claude Code 는 `Skill("oh-my-claudecode:ralph")` 를 인자 `--critic=critic <계획 파일 경로>` 로 부르고, 인자 끝에 "`cancel` 은 부르지 않는다. ralph 는 6단계의 보고 명령이 낸 호출로 끈다" 와 `run-cost.mjs` 가 낸 줄을 글자 그대로 붙인다. 2단계에서 만든 브랜치에서 스테이지별:
   - executor(opus) 위임 구현 + 테스트 작성/수정.
   - 🔴 **orchestrator fresh 재검증**(executor 완료보고 신뢰 금지 — 과거 오보고 사례): typecheck + 관련/전체 vitest.
   - critic(opus) APPROVE까지 ITERATE. Claude Code 는 `Agent(subagent_type="oh-my-claudecode:critic", model="opus")` 로 부른다. 이 세션이 스스로 검토한 것은 critic 판정이 아니다.
   - `scripts/parity-gate.sh:TEST_FLOOR` 실측 상향은 critic 검토 전에 한다. 승인 뒤에 바꾸면 다시 검토받아야 한다. 검토자를 부르기 전마다 `node "<F>/test-floor.mjs" "<저장소>/.omc/plans"`(Codex `.omx/plans`)를 돌린다. 값을 하나 높여 게이트를 돌려 보는 것이라 게이트만큼 걸린다. 종료 1 이면 값이 낮은 것이니 올리고 다시 돌린다. 완료 보고의 스크립트가 이 기록을 확인한다. dead-code 제거 시 floor 하향도 정당(문서화).
   - 로컬 커밋은 승인 뒤에 `TEST_FLOOR` 와 함께 한다. Codex 는 `ralph` 의 `done` 이 `RALPH COMPLETE` 를 낸 뒤다. 먼저 커밋하면 게이트와 승인이 모두 낡는다.
   - 위험 스테이지(env·deps·build·CSS토큰·스키마)는 **전체 parity-gate** 실행.
4. **홀리스틱 리뷰(Step7)**: critic(opus, 3단계와 같은 하위 에이전트를 새로 부름)이 **스펙 N항목의 항목별 충족 + 레퍼런스 parity + 교차충돌 0 + 불변 보존**을 검증(충족표). 스테이지가 하나여도 3단계의 판정으로 대신하지 않는다.
5. **필수 deslop(Step7.5)**: `ai-slop-cleaner` 변경 파일 범위. dead-code/중복/과추상/장황주석만(맥락 주석 보존). 무변경이면 무변경. 고친 것이 있으면 4단계의 critic 에게 다시 보인다. 승인은 그때 본 코드의 승인이다.
6. **regression(Step7.6)** 과 끝맺음. Codex 는 `ralph` 의 `done` 까지가 이 단계다. Claude Code 는 로컬 커밋 뒤에 아래 차례로 한다.
   - `node "<F>/ralph-signoff.mjs" "<저장소>"` 를 실행한다. `omc ralph closeout` 은 이야기마다 `architectVerified` 를 요구하는데, OMC 는 그것을 Stop 훅이 따로 띄우게 한 검토로만 세워 3단계와 4단계의 critic 승인을 세지 않는다. 이 스크립트는 구현을 본 마지막 검토자의 `APPROVE` 가 기록에 있고 그 뒤 코드가 바뀌지 않았을 때만 그 승인을 PRD 에 적는다. `architectVerified` 를 손으로 적거나 OMC 의 `dist` 함수로 채우지 않는다.
   - 출력의 `다음 할 일` 대로 `closeout`, `verify` 를 하고, ralph 를 끄기 전에 아래 완료 보고의 명령으로 자료를 다 채운다. ralph 가 켜져 있으면 그 명령이 글 대신 ralph 를 끄는 호출을 낸다(켜진 채 답을 내면 OMC 의 Stop 훅이 막는다). 그 호출을 그대로 부르고, 같은 턴에서 그 명령을 다시 돌려 나온 글을 보낸다. 세 번째에는 이 명령이 스스로 끄고 글을 낸다. 정리 글이나 손으로 쓴 요약은 답이 아니다.
   - **closeout 이 거부해도 멈추거나 미완료로 끝내지 않는다.** 그 결과와 오류 줄을 완료 보고 자료의 `closeout` 칸에 적고 완료 보고로 간다. 돌리지 않았으면 거부가 아니라 `실행하지 않음` 이다. 완료인지는 아래 관문과 완료 보고의 스크립트가 정한다.

## 루프/중단 (사용자 directive)
- **/loop**: 모든 문제 해결까지 진행. credit/llm/token 비용 비고려(비용을 아끼려고 단계나 검토를 줄이지 않는다는 뜻. USD 비용 한도를 정한 답이 아님).
- **중단 조건**: 컨텍스트 85% 도달 OR 작업 완료 → 작업·loop 중단(체크포인트: prd.json·ralph 진행 기록·메모리. 진행 기록은 Claude Code 의 OMC ralph 가 `.omc/progress.txt`, omc-patch 의 DRM 대응 패치 뒤에는 `.omc/progress.md`. Codex 의 banker ralph 는 저장소 밖 게이트 폴더의 `ralph.md`).

## 🔴 불변 제약
- 보안모델: 비밀 서버사이드 주입·VITE_ 비밀 금지·`client.ts` onResponse 인터셉터 금지(openapi-fetch body 1회 소비)·
  `.env`는 gitignore 유지(dist 실토큰 0).
- FSD 단방향(app→pages→widgets→features→entities→shared)·feature↔feature import 0.
- 새 패키지는 사용자 승인 없이 설치하지 않는다(시험용 `devDependencies` 도). 이미 있는 패키지로 하고, 구현에 꼭 필요하면 까닭을 적어 먼저 묻는다. 시험에만 필요하면 묻지 않고 2단계대로 "자동 시험으로 확인하지 못함" 으로 적는다. 물을 수 없으면 설치하지 않고 못 한 것을 보고한다.
- No-mock/하드코딩 금지·env 기반. **백엔드 무수정**(프론트 전용; server/auth BFF는 프론트 코드라 가능).
- 비배포 로컬도구(배포·엔드포인트 RBAC 서버강제 = 비목표). push/머지 = **사용자 통제**(원격 origin은 사용자 설정).
- 문서도 한글(기술 토큰 영문). 답변은 맨 위 "답변 언어" 를 따른다.

## 완료 보고 전 관문

아래가 하나라도 없으면 완료 보고를 쓰지 않고 그 단계로 돌아간다. 스펙이 작거나 시험이 모두 통과한 것은 건너뛸 까닭이 아니다.

| 있어야 하는 것 | Claude Code | Codex | 없으면 |
|---|---|---|---|
| 계획 파일과 합의 | `.omc/plans/` 의 이번 계획, Critic 하위 에이전트의 마지막 판정 줄이 `APPROVE`, Architect 의 것이 `BLOCK` 이 아님 | `.omx/plans/` 의 이번 계획. `codex-plan.md` 면 마지막 회차의 Architect 와 Critic 의 판정 줄이 모두 `VERDICT: APPROVE`. OMX `$ralplan` 이면 Critic 의 마지막 판정 줄이 `APPROVE` 나 `OKAY` | 2단계 |
| 스테이지마다 critic 판정 | critic 하위 에이전트의 APPROVE | banker `ralph` 의 `RALPH COMPLETE` 줄 | 3단계 |
| 홀리스틱 리뷰 판정과 충족표 | 3단계와 따로 띄운 critic 하위 에이전트의 APPROVE | 같은 `ralph` 의 검토자 판정 | 4단계 |

- 계획 파일은 폴더를 열어 실제로 있는지 확인한다. 합의하지 못한 계획으로 가자고 사용자가 답했으면 그 답이 합의를 대신하고, 아래 자료의 `plan.agreed` 에 그 답의 원문을 적는다. 사용자에게 묻지 않았으면 적지 않는다. 구현한 뒤에는 2단계로 돌아가 검토를 채워도 구현 전의 합의가 되지 않으니, 아래 스크립트가 낸 할 일을 따른다.
- Architect 와 Critic 의 계획 판정은 구현의 승인이 아니다. 스테이지와 홀리스틱 리뷰의 판정은 따로 띄운 검토자의 답에서만 오고, 아래 보고의 `구현 검토` 칸에 그 검토자의 이름과 판정 줄로 나온다.
- 부른 스킬이나 하위 에이전트가 오류로 끝나 채울 수 없으면 완료라고 하지 않는다. 아래 자료의 `stopped` 에 멈춘 단계와 오류를 적어 미완료로 보고한다. `omc ralph closeout` 의 거부만은 이 경우가 아니다(6단계).

## 완료 보고

보고를 손으로 쓰지 않는다. 스크립트가 자료 파일을 검사하고, 계획 검토와 구현 검토의 판정 줄을 기록에서 읽어 완성된 글을 낸다. 미완료로 멈출 때도 이것으로 낸다. `<F>` 는 2단계의 스크립트 폴더다. Codex 는 `.omc` 를 `.omx` 로 바꾼다.

```bash
node "<F>/front-qa-report.mjs" "<저장소>/.omc/plans/front-qa-report.json"
```

1. 처음 실행하면 그 자리에 채울 틀을 쓴다. 파일 도구로 칸을 모두 채운다. 근거는 칸마다 `파일:줄` 로 적고, 줄이 여럿이면 쉼표로 잇고, 설명은 그 뒤 괄호 안에만 적는다. 줄 번호는 시험 파일의 것까지 마지막 코드 수정 뒤에 그 파일을 다시 열어 얻고, 검토자의 충족표에 있는 번호를 옮기지 않는다. 자동 시험으로 확인하지 못한 부분은 계획에 적은 것과 검토자가 참고로 낸 것을 모두 옮기고, 확인했다고 적지 않는다. 비용 한도 줄은 스크립트가 넣으므로 적지 않는다.
2. 같은 명령을 다시 실행한다. `고칠 것` 이 나오면 고치고 `[보낼 글]` 이 나올 때까지 되풀이한다. 스크립트가 막았다며 보고를 손으로 써서 보내지 않는다. 도구가 막혀 끝낼 수 없을 때만 `stopped` 에 멈춘 단계와 까닭을 적고, 끝까지 했으면 빈 글로 둔다. 까닭을 적어도 고칠 것은 한 번 돌려보낸다.
3. `[보낼 글]` 과 `[보낼 글 끝]` 사이를 글자 그대로 마지막 답으로 보낸다. 줄이거나 다시 쓰거나 덧붙이지 않는다. 사용자가 다른 말로 쓰라고 했을 때만 그 말로 옮긴다. 보낸 뒤에 Stop 훅, 알림, 예약이 다시 부르면 시킨 일만 하고, 같은 명령을 다시 돌려 나온 글 전체를 마지막 답으로 다시 보낸다.
