---
name: ultra-chain
description: "조사부터 결과 공유까지 한 명령으로 잇는 개발 연쇄. 9단계를 차례로 진행: 자료 조사, 모호성 제거, 검토자 3명 이상의 합의 계획, 목업 승인, 비판 검증 구현. 이어서 실제 OS 테스트박스 시험과 합의 검증, 시각 검토, 과정 시각화, 결과 공유. 사람이 볼 곳은 인터뷰의 취향 질문과 목업 승인으로 줄임. 'ultra-chain'/'울트라 체인'/'조사부터 공유까지'/'전 과정 연쇄' 시 사용. 부르기 전에 고름: 작은 수정은 `ralph`. 불렸으면 작업이 작아 보여도 단계를 모두 밟음."
argument-hint: "[--agents=N] [--codex[=<model>]] [--gemini[=<model>]] [--opencode[=<provider/model>]] [--boxes=all|none|<이름,...>] [--skip=<단계,...>] [--run=<실행 폴더> --from=<단계>] [--auto] [--max=N] <작업 설명>"
hooks:
  Stop:
    - hooks:
        - type: command
          command: node
          args: ["${CLAUDE_PLUGIN_ROOT}/skills/ultra-chain/references/chain-stop.mjs"]
          timeout: 30
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# ultra-chain: 조사부터 결과 공유까지 9단계 연쇄

## 시작

저장소의 파일을 읽거나 고치기 전에, 이 명령을 그대로 단독으로 돌린다. `<S>` 는 이 스킬의 폴더다. 저장소 확인, 실행 폴더, 첫 기록을 이 명령이 한다. 다른 명령(파일 목록, 소스 읽기, 시험)과 묶지 않는다.

```bash
node "<S>/references/chain-ledger.mjs" init --base .omc/ultra-chain --runtime claude --exclude
```

- Codex 는 `--base .omx/ultra-chain --runtime codex` 다.
- **banker 의 `node` 명령은 하나씩 따로 부른다(Claude Code).** 파일 보기나 다른 명령과 한 호출에 묶지 않는다. `.omc` 폴더를 적은 명령이 함께 있으면 OMC 의 훅이 그 호출을 막는다(`[EFFECT GUARD]`). 막히면 이 문서나 스크립트가 적은 그 명령만 그대로 한 번 다시 부른다. 이 명령들은 훅이 지키는 `.omc/state/effects` 에 쓰지 않는다. 그래도 막히면 훅의 글을 보이고 멈춘다. 훅의 상태 파일을 만들거나 훅을 끄지 않는다.
- 받은 플래그는 모두 이 줄 끝에 그대로 붙인다(작업 설명은 붙이지 않음). 사용자가 주지 않은 플래그나 단계는 더하지 않는다. 더하면 이 명령이 세션 기록의 사용자 말과 대조해 돌려보내고, 맞는 호출을 낸다. 뒤 단계의 플래그(`--boxes`, `--max`, 외부 좌석)도 실행 기록에 남아 그 단계의 `now` 에 다시 나온다. 인자에 `--run` 이 있으면 이 명령 대신 "이어 하기" 절부터 한다.
- 출력은 `now` 로 시작한다. 지금 할 일 하나다. 맨 끝의 `nowAgain` 은 같은 일을 줄인 글이다. 그것을 하고 기록하면, 그 기록의 출력이 다음 `now` 를 준다. 이 연쇄는 `now` 를 끝까지 따라가는 것이다.

이 스킬이 불렸으면 작업이 작아 보여도 0단계부터 차례로 밟는다. 다른 스킬로 바꾸거나 코드를 바로 고치지 않는다. 작아 보이는 작업을 계속할지는 0단계 8에서 정한다.
비용은 사용자가 이 명령을 고르며 이미 받아들였다(0단계 8의 USD 한도 물음에 답한 것은 아니다). "작은 작업이라 합의와 검토가 더 비싸다" 는 건너뛸 까닭이 아니다. 계획을 직접 쓰거나, `ralph` 없이 구현하거나, 검토자 한 명으로 대신해도 그 단계를 건너뛴 것이다.

1. `init` 이 종료 2 로 거부하면 출력의 `[지금 할 일]` 을 하고 이어 간다. 그 줄이 없는 거부(저장소의 루트가 아님, 사용자가 준 값이 틀림)와 세 번 이어진 거부만 까닭을 알리고 멈춘다. 직접 구현으로 바꾸지 않는다.
2. `init` 출력의 `todo` 열 줄을 할 일 목록(Claude Code `TaskCreate`, 없으면 `TodoWrite`. Codex `update_plan`)에 한 줄씩 그대로 올린다. 줄마다 부를 스킬과 남길 증거가 적혀 있다. 이 도구가 하나도 없는 세션이면 같은 열 줄을 진행 글(마지막 글이 아닌 중간 메시지)에 적고 그대로 진행한다. 멈출 까닭도, 건너뛴 단계도, 보고할 결함도 아니다. 목록은 순서를 지키려는 것이고, 증거는 줄에 적힌 파일과 명령 출력이다.
3. 단계마다 시작과 끝을 그때그때 기록한다. 기록 스크립트는 앞 단계가 끝나지 않았거나 남길 증거가 없으면 종료 2 로 거부한다. 거부되면 없다고 한 것을 그 단계의 스킬로 만든다. 다음 할 일은 출력의 `now` 다(`next` 는 그 단계에 아직 없는 것). 그러니 기록 출력을 `/dev/null` 로 버리거나 자르지 않는다.
   - 안쪽 스킬을 부를 때마다 인자 맨 끝에 그 단계 `started` 출력의 `handoff` 를 글자 그대로 붙인다. 안쪽 스킬의 긴 글 뒤에 연쇄로 돌아올 길이다. 그 스킬이 띄우는 검토자의 지시에는 넣지 않는다. `handoff` 가 보이지 않으면 `show` 가 다시 낸다.
4. 제품 코드는 5단계 전에 고치지 않는다. `build` 의 `started` 가 기록된 뒤에 `ralph` 를 불러 고친다. 기록 스크립트는 `init` 뒤에 바뀐 제품 파일을 작업 트리에서 찾아 `now` 로 알리고, 그대로면 `build` 의 `started` 를 거부한다. 이 세션이 고친 것만 되돌린다. 사용자나 승인받은 설치가 바꾼 것은 되돌리지 않고, `now` 가 적은 `checklist` 꼴로 까닭을 기록한다.
5. 사용자가 빼라고 한 단계와 웹이 막혀 못 한 조사(`skipped`)를 빼고 한 단계라도 하지 않고 끝내면 그 단계를 `stopped` 로 기록하고, 끝말 첫 줄을 `STOPPED(<단계> 건너뜀)` 로 쓴다. 완성으로 적지 않는다.

## 하는 일

한 작업을 아홉 단계로 끝까지 데려간다. 각 단계의 반복과 검증은 그 단계 스킬이 맡는다.
ultra-chain 이 직접 하는 일은 여섯 가지다.
- 단계 순서와 게이트
- 실행 기록
- 목업
- OS 박스 시험 연결
- 시각 검토
- 과정 시각화와 공유

답변은 한글.

## 언제 쓰나

- 되돌리기 비싼 기능 추가나 변경. 구현 전에 결과를 미리 보고 싶을 때.
- Windows, Linux, macOS 에서 모두 돌아야 하는 변경.
- 조사, 계획, 구현, 검증을 사람이 단계마다 붙잡지 않고 한 번에 돌리고 싶을 때.

## 쓰지 않을 때

부르기 전에 고르는 기준이다. 이미 불렸으면 "시작" 절을 따른다.

- 한 줄 수정이나 작은 버그. `ralph` 나 직접 수정이 낫다.
- 아이디어만 있는 단계. `ultra-interview` 로 요구부터 정한다.
- 계획만, 검증만 필요할 때. `ralplan`, `ralph-qa` 를 따로 쓴다.
- 규모 주의: 조사, 합의, 검증마다 에이전트를 여럿 띄워 전체로 수십 개, 몇 시간이 든다.

## 원칙

- 단계는 순서대로 한다. 앞 단계의 게이트를 넘어야 다음 단계로 간다. 두 단계의 루프를 동시에 돌리지 않는다.
- 다음 단계의 산출물(계획, 목업, 코드, 실제 출력과 그 생성 스크립트)은 앞 단계의 `done`(또는 `skipped`)과 그 단계의 `started` 를 기록한 뒤에 쓴다. 앞 단계의 산출물 쓰기나 끝 기록과 한 명령에 묶지 않는다(예: `02-spec.md` 를 쓰는 명령에서 계획 파일을 함께 쓰지 않는다).
- **안쪽 스킬의 끝은 연쇄의 끝이 아니다.** deep-research, lfm, ultra-interview, ralplan, ralph, ralph-qa 가 보고를 답으로 내라거나 거기서 멈추라고 해도 그 글로 턴을 끝내지 않는다. 같은 턴에서 `show` 의 `now` 를 보고, 결과를 그 단계의 파일로 쓰고, 끝을 기록하고, 다음 단계를 시작한다. 턴은 사용자의 답을 기다릴 때, `stopped` 를 기록했을 때, 9단계를 마쳤을 때만 끝낸다.
  - Claude Code 에서는 이 스킬의 Stop 훅(`chain-stop.mjs`)이 그 밖의 끝을 막고 `now` 를 다시 낸다. 물음을 글로 보내고 턴을 끝낼 때는 먼저 `node "<S>/references/chain-ledger.mjs" wait "<run>" --ask "<물은 것>"` 을 돌린다. 사용자가 이 훅을 끄려면 환경 변수 `BANKER_NO_CHAIN_CONTINUE=1` 을 주고 Claude Code 를 연다.
- 자기 채점하지 않는다. 계획과 결과는 독립 검토자가 판정하고, 시각 판정도 만든 맥락이 아닌 에이전트가 한다.
- 돌려 보지 않은 것은 통과로 적지 않는다. 미검증으로 적는다.
- OS 시험은 등록된 테스트박스에서만 한다. 박스가 없거나 접속되지 않으면 그 OS 는 미검증이다. GitHub 러너나 CI 를 돌리려는 push 로 대신하지 않는다.
- 커밋, push, PR 생성, 외부 게시, 릴리스는 사용자가 명시적으로 요청할 때만 한다.
- 미리보기는 로컬 파일과 로컬 서버로만 보인다. 외부 호스팅(claude.ai 아티팩트 등)에 올리지 않는다.
- 비밀값(키, 토큰, 비밀번호)을 실행 기록, 보고서, 공유물에 싣지 않는다. 요청 원문에 있으면 `[REDACTED]` 로 가려 적는다.
- 사용자의 실제 데이터와 설정에 쓰는 명령을 시험 삼아 돌리지 않는다. 시험은 임시 폴더나 임시 HOME 에서 한다.

## 인자

- 플래그는 작업 설명 앞에만 온다. 값은 `=` 로만 받는다(`--max=3`, `--gemini=<모델>`).
- 플래그가 아닌 첫 낱말부터 끝까지가 작업 설명이다. 작업 설명 안의 `--json` 같은 낱말은 플래그가 아니다.
- 맨 아래 `ARGUMENTS:` 줄은 형식 안내다. 사용자 입력이 아니다.
- `--from` 의 값은 단계 이름(`research`, `interview`, `plan`, `mock`, `build`, `qa`, `visual`, `trace`, `share`)이다.
- `--agents=N` 은 모든 독립 판정의 검토자 수다. 3단계 ralph-qa 좌석, 5단계 critic 좌석, 6단계 ralph-qa 좌석, 7단계 시각 판정자에 같은 수를 쓴다.
  - 미지정 시 3이다. 실행 기록 `run.json` 에 `agents: 3` 과 `agentsSource: "default"` 로 남는다. 준 값은 `agentsSource: "flag"` 다.
  - 3 미만은 ralph-qa 와 같이 3으로 올리고 보고한다(`agentsSource: "raised"`, 준 값은 `agentsAsked`). 17 초과는 거부한다(좌석 기록 상한 20 에서 외부 좌석 3 을 뺀 값). 정수가 아니어도 거부한다.
  - 이어 하기(`--run --from`)는 `run.json` 의 `agents` 를 쓴다. 다른 `--agents` 를 받으면 무시하고 그 사실을 `checklist` 에 남긴다.

## 런타임 대응

| 항목 | Claude Code (OMC) | Codex (OMX) |
|---|---|---|
| 1 자료 조사 | `Skill("banker:deep-research")` | `$banker-deep-research` |
| 1 전문가 작업 방식 | `Skill("banker:lfm")` | `$banker-lfm` |
| 2 모호성 제거 | `Skill("banker:ultra-interview")` | `$banker-ultra-interview` |
| 3 합의 계획 | `Skill("oh-my-claudecode:ralplan")` `--deliberate`, 이어서 `Skill("banker:ralph-qa")` | `$ralplan --deliberate`(`spawn_agent` 에 `agent_type` 이 없거나 판정 전에 실행 오류로 끝나면 `<rq>/codex-plan.md`), 이어서 `$banker-ralph-qa`(플러그인 길 `$banker:ralph-qa`) |
| 5 구현 | `Skill("oh-my-claudecode:ralph")` `--critic=critic`, 이어서 이 스킬의 critic 좌석 `<agents>` 개 루프 | banker `$banker-ralph`(플러그인 길 `$banker:ralph`), 이어서 이 스킬의 critic 좌석 `<agents>` 개 루프(banker `ralph` 에는 `--critic` 이 없다. OMX 0.21 이 `$ralph` 를 없앰) |
| 5 critic 좌석 에이전트 | `Agent` 의 `Plan` 유형, `model` 없이 | `spawn_agent`, 역할 규칙은 아래 |
| 6 합의 검증 | `Skill("banker:ralph-qa")` | `$banker-ralph-qa`(플러그인 길 `$banker:ralph-qa`) |
| 7 시각 판정 에이전트 | 판정자 `<agents>` 명. `Plan` 유형, `model` 없이 | 판정자 `<agents>` 명. `spawn_agent`, 역할과 `model` 없이 |
| 질문 | `AskUserQuestion` | `request_user_input`. 없으면 번호 붙인 평문 선택지 |
| 하위 에이전트 기다리기 | 한 메시지에서 모두 `run_in_background: false` 로 띄움(그 인자가 없으면 뺌). 답이 도구 결과로 와서 턴이 끝나지 않음. 백그라운드로 떴을 때만 끝났다는 알림을 받아 이어 감 | 띄운 턴에서 `wait_agent` 로 기다림. `wait_agent` 는 답(FINAL_ANSWER)을 아직 받지 못한 에이전트가 있을 때만 부름. 모두 받았으면 부르지 않음. `timeout_ms` 는 600000. 하나만 소식이 와도, 시간이 다 돼도 돌아오며, 답이 남은 에이전트가 있을 때만 다시 부름. 끝난 에이전트에 더 시킬 때는 `followup_task`. `send_message` 는 끝난 에이전트를 다시 움직이지 않음. `followup_task` 가 없는 판이면 새로 띄움. 끝나도 세션을 다시 부르지 않으므로 답을 모두 받기 전에 턴을 끝내지 않음 |
| 오래 도는 명령 | Bash `run_in_background`(끝나면 알림이 옴), 멈출 때 `TaskStop` | `exec_command` 를 `tty: true` 로 띄우고 같은 턴에서 끝날 때까지 `write_stdin` 으로 출력을 받음(끝나도 알림이 오지 않음). 멈출 때 그 세션에 `write_stdin` 으로 Ctrl-C(`\u0003`). `tty` 없이 띄운 작업은 PID 로 멈춤 |
| 켜진 모드 확인과 끄기 | `state_list_active`, `/oh-my-claudecode:cancel`. 상태 도구의 `session_id` 는 `$CLAUDE_CODE_SESSION_ID` 의 값(실행 번호가 아님) | `omx state list-active --json`, `$cancel` |
| 이어 하기 메모 | OMC 작업 노트에 덧붙이기(`notepad_write_working`). 우선 노트는 통째로 바뀌므로 쓰지 않음 | `.omx/notepad.md` 에 한 줄 덧붙이기 |
| 실행 기록 기본 폴더 | `.omc/ultra-chain/` | `.omx/ultra-chain/` |

- Codex 에는 Skill 도구가 없다. 위 표의 `$이름` 은 그 스킬의 `SKILL.md` 를 읽고 그대로 따른다는 뜻이다. banker 스킬은 npm 설치면 `<S>/../banker-<이름>/SKILL.md`, Codex 플러그인 설치(`<S>` 가 `plugins/cache/` 아래, 스킬 이름 `banker:<이름>`)면 `<S>/../<이름>/SKILL.md` 다. 표의 `$banker-<이름>` 은 플러그인 설치에서 `$banker:<이름>` 이다. Codex 전용인 banker `ralph` 만 플러그인 설치에서 `<S>/../../codex/skills/ralph/SKILL.md` 다(npm 설치는 `<S>/../banker-ralph/SKILL.md`). OMX 스킬은 `~/.codex/skills/<이름>/SKILL.md` 이고, 그 자리에 없으면(OMX 를 `omx setup --plugin` 으로 설치) `~/.codex/plugins/cache/oh-my-codex-local/oh-my-codex/<판>/skills/<이름>/SKILL.md` 다(`<판>` 은 그 폴더에 있는 가장 새 것). 그 스킬이 상태 기록을 요구하면 그 지시대로 직접 기록한다. 큰 `SKILL.md`(ralph-qa 는 약 71KB)는 셸 출력 한도에서 잘리니 나눠 읽는다.
- Codex 의 하위 에이전트(critic 좌석, 시각 판정자)는 저자 대화를 넘기지 않는다. multi-agent v2 는 `fork_turns="none"` 을 주고, v1 은 `fork_context` 를 주지 않는다. 판정을 받으면 `close_agent` 로 닫는다.
- Codex 의 동시 하위 에이전트 한도보다 `<agents>` 가 크면 나눠 띄우고, 모두 받은 뒤 합친다.
- Codex 환경 지시가 역할(`agent_type`)을 요구하면, 고정 모델이 세션 모델과 같은 역할을 쓰고 지시 앞머리에 파일 쓰기 금지를 적는다. 그런 역할이 없으면 역할 없이 띄운다. 쓴 역할과 모델, 강도를 판정 기록의 `note` 에 적는다.
- **Codex 의 계획 단계 고르기.** 계획을 시작하기 전에 이 세션의 `spawn_agent` 도구 정의를 본다(판 번호로 짐작하지 않음). 인자에 `agent_type` 이 있으면 OMX `ralplan` 을 부른다. 없으면(Codex 0.179.0 등) OMX `ralplan` 을 부르지도, 그 `SKILL.md` 를 따르지도 않는다. OMX `ralplan` 은 역할을 지정할 수 없으면 멈추기 때문이다. 대신 `<rq>/codex-plan.md` 를 읽고 그 대체 절차로 계획을 세운 뒤 다음 단계로 이어 간다. `agent_type` 이 있어 부른 OMX `ralplan` 이 검토자 판정이 하나도 나오기 전에 실행 오류로 끝나도 멈추지 않고 `<rq>/codex-plan.md` 의 대체 절차로 이어 간다. 합의 실패나 사용자의 결정이 필요한 멈춤은 해당하지 않는다(그 문서의 "고르기"). 아래 tmux 밖 실행 규칙은 OMX `ralplan` 을 부를 때만 계획 단계에 쓰고, 판정 전의 실행 오류에는 그 규칙의 `STOPPED` 보다 이 규칙을 먼저 쓴다.
- **Codex 의 tmux 밖 실행.** banker `ralph` 는 tmux 가 필요 없다. OMX 의 런타임 워크플로(`team` 등)는 OMX tmux 런타임을 요구한다. OMX 의 `AGENTS.md` 는 tmux 밖(Codex App, 일반 `codex`, `codex exec`)이면 그 사실을 알리고 가장 가까운 대체 경로로 계속하라고 정한다(oh-my-codex 0.20.2 `templates/AGENTS.md`). 그래서 tmux 밖이라는 사실만으로는 멈추지 않는다. 그 단계는 이 세션이 그 스킬의 `SKILL.md` 절차를 네이티브 하위 에이전트로 그대로 따르고, 보고에 `<단계>: tmux 밖 대체 실행(OMX 런타임 없음)` 한 줄을 적는다. 종결 낱말은 다른 멈춤 조건과 마지막 ralph-qa 판정으로만 정한다. 대체 실행도 할 수 없으면(하위 에이전트 기능이 꺼짐 등) `STOPPED(omx-runtime-unavailable)` 로 멈추고 tmux 안의 OMX 에서 다시 실행하라고 안내한다.
- Codex 의 오래 도는 명령은 기다리는 시간을 박스 `--timeout` 보다 길게 둔다. 기다리다 끊기면 박스 정리와 결과 JSON 이 남지 않는다.
- Codex 세션을 닫으면 그 세션에서 띄운 서버도 끝날 수 있다. 오래 볼 미리보기는 사용자 터미널에서 띄우게 안내한다(9단계).

### Codex 샌드박스 (`workspace-write`)

다음은 승인이 필요할 수 있다. 승인은 `sandbox_permissions: "require_escalated"` 로 요청한다.

| 동작 | 이유 |
|---|---|
| `init --exclude`, `git add`, `git worktree`, 브랜치 만들기 | `.git` 쓰기 |
| 박스 시험(`boxes.mjs run`) | ssh, scp 네트워크와 지금 트리 커밋을 만드는 `.git` 쓰기(index 사본으로 `add -u`, `write-tree`, `commit-tree`) |
| `npm ci` 같은 의존성 설치, 웹 조사, 외부 좌석 | 네트워크 |
| 미리보기 서버, Chromium | 포트와 브라우저 실행 |
| ralph-qa 좌석 폴더(`seat-run.mjs` 의 init, prepare, verdicts, report, cleanup), 게이트 기록 폴더 `<g>`(`gate-evidence.mjs` 의 init, run, cleanup) | 작업 폴더 밖 쓰기 |

- 모든 박스가 같은 권한 오류로 실패하면 접속 실패로 판정하지 않는다. 승인을 받아 다시 돌린 뒤 판정한다.
- 스테이징을 못 하면 새 시험 파일은 박스로 가지 않는다. 그 시험은 박스에서 미검증으로 적는다.
- 승인은 명령 하나씩 요청한다. 넓은 접두 규칙(`node`, `git`, `npm` 전체)은 요청하지 않는다. `&&` 로 묶은 명령도 나눠 요청하되, 하위 스킬이 실패하면 멈추는 장치로 쓰는 사슬은 나누지 않고 그대로 요청한다. ralph-qa 의 외부 좌석 전송은 실행기 명령 하나씩(`seat-run.mjs` 의 init, prepare, send 등)이라 사슬이 없다. 나눠 돌린 명령은 단계마다 종료 코드를 보고, 실패하면 멈춘다.

## 자리 표시

셸 변수는 도구 호출 사이에 남지 않는다. 명령마다 실제 값을 적는다.

| 자리 | 뜻 |
|---|---|
| `<S>` | 이 스킬 디렉터리 절대경로 |
| `<boxes>` | Claude Code `<S>/../remains/scripts/boxes.mjs`, Codex `<S>/../banker-remains/scripts/boxes.mjs` |
| `<scan>` | Claude Code `<S>/../ralph-qa/references/payload-scan.mjs`, Codex `<S>/../banker-ralph-qa/references/payload-scan.mjs` |
| `<rq>` | ralph-qa 의 `references` 폴더. Claude Code `<S>/../ralph-qa/references`, Codex npm 설치 `<S>/../banker-ralph-qa/references`, Codex 플러그인 설치 `<S>/../ralph-qa/references`. 게이트 실행기 `gate-evidence.mjs` 와 실행 폴더 도구 `seat-run.mjs` 가 여기 있다 |
| `<g>` | 게이트 기록 폴더. 5단계 1에서 `node "<rq>/gate-evidence.mjs" init` 이 낸 `dir`(`ralph-qa-gates.<영숫자>`)다. 경로는 `05-baseline.md` 첫 줄에 있다. 9단계까지 남고, 어느 cleanup 의 하루 규칙도 지우지 않는다 |
| `<run>` | 0단계에서 만든 실행 폴더 절대경로 |
| `<base>` | 0단계에서 기록한 기준 커밋. 깨끗한 트리면 `HEAD`, 기존 변경을 두고 진행하면 `node "<boxes>" snapshot` 이 낸 `sha`. ralph-qa 와 critic 이 만드는 diff 의 기준이다 |
| `<agents>` | 0단계 init 뒤 `run.json` 의 `agents`(사용자가 준 `--agents`, 미지정 시 3). init 명령에는 쓰지 않는다. 3단계와 6단계 ralph-qa `--agents`, 5단계 critic 좌석 수, 7단계 판정자 수 |
| `<max>` | `--max` 값(기본 5) |
| `<k>` | 6단계 회차. 회차를 시작할 때(6단계 1) 한 번 정하고, 그 회차의 시험, 박스, 판정 기록에 모두 같은 값을 쓴다. 값은 그때 `show` 의 `qa.maxRound` 다음 번호다. 실행 전체에서 이어 센다 |
| `<view>` | 목업 보기 이름. 영문 소문자, 숫자, `-` 만 쓴다(캡처 파일 이름이 된다) |

## 사람이 보는 곳

| 때 | 무엇 | `--auto` 일 때 |
|---|---|---|
| 0단계 | `omc` 점검 실패. `setup-omc` 로 맞출지 | 멈춰 보고 |
| 0단계 | 커밋 안 한 변경이 있음 | 묻지 않고 멈춰 보고 |
| 0단계 | 기본 브랜치에서 시작함 | 그 브랜치에서 진행하고 `checklist` 에 적음(커밋하지 않음) |
| 0단계 | 프로젝트 의존성이 설치돼 있지 않음. 설치 명령을 보이고 묻고, 승인하면 그 명령을 돌림 | 멈춰 보고 |
| 0단계 | 요청이 작은 수정으로 보임 | 진행하고 `checklist` 에 적음 |
| 0단계 | Claude Code 에서 ralph 의 비용 한도(금액이나 없음). 다른 물음과 함께 한 번만 | 묻지 않음. 한도 없이 진행하고 최종 보고의 `비용 한도` 줄에 나옴 |
| 2단계 | 취향 질문(P 항목)과 가정 훑기 | 보수적 가정으로 두고 `checklist` 에 넣음. 보수적인 쪽이 없는 핵심 P 가 남으면 멈춤 |
| 3단계 | 외부 좌석 모델 고르기(ralph-qa 가 물을 때, 한 번만) | ralph-qa 의 fallback 으로 앉음 |
| 3단계, 6단계 | 외부 좌석에 보낼 페이로드가 512 KiB 를 넘을 때 ralph-qa 가 묻는 확인 | 보내지 않음(ralph-qa 규칙) |
| 3단계 | 검토가 드러낸 명세 공백(명세에 없어 새로 정해야 하는 동작) | 보수적 가정으로 정하고 `checklist` 에 넣음 |
| 3단계 | 합의 실패 뒤 다시 판정받을지 멈출지 | 멈춰 보고 |
| 4단계 끝 | 목업과 수용 기준 승인. 연쇄 중간의 유일한 승인 지점 | 묻지 않음. 자동 승인으로 기록하고 `checklist` 에 넣음 |
| 9단계 | 외부 공유. 최종 보고 마지막 줄의 선택지에서 사용자가 고를 때만 | 로컬만 |

- 보수적 가정: 기존 기본값을 바꾸지 않고, 범위가 가장 좁고, 되돌리기 쉬운 쪽이다. 요청에 없는 것을 정할 때만 쓴다. 가장 좁다는 것은 요청이 말하지 않은 동작을 바꾸지 않는다는 뜻이지, 요청한 것을 덜 받는다는 뜻이 아니다. 요청한 옵션이 앞, 가운데, 뒤 어디에 와도 뜻이 하나면 모두 받는다. 거절은 뜻이 둘로 갈리거나 값이 틀린 때만 한다. 사용자가 요청한 기능과 그 기능이 받는 입력의 꼴은 가정으로 좁히지 않는다.
- 받지 않는 입력은 오류로 거부한다. 거부하지 않고 다른 뜻의 값으로 저장하거나 처리하지 않는다. 그 거부를 수용 기준에 적는다.
- 구현 실행의 승인은 4단계 승인이다. `--auto` 나 `--skip=mock` 이면 그 플래그가 승인이다. 사용자 규칙이 구현 전 승인을 요구하면 4단계 승인이 그 승인이다. 근거를 4단계 끝 기록의 `summary` 에 적는다.

## 실행 기록

모든 단계는 실행 폴더 하나에 산출물과 기록을 남긴다. 시각은 스크립트가 찍고, 모델이 적지 않는다.

사용자가 `--agents N` 을 줬을 때:

```bash
node "<S>/references/chain-ledger.mjs" init --base .omc/ultra-chain --runtime claude --agents N --exclude
```

주지 않았으면 "시작" 절의 명령 그대로다(`--agents` 를 넘기지 않음).

- `N` 은 사용자가 준 값 그대로다. 주지 않았으면 3 을 직접 넘기지 않는다. 스크립트가 `agents: 3`, `agentsSource: "default"` 를 쓴다(3 을 넘기면 `agentsSource` 가 `flag` 로 남는다). init 뒤 `run.json` 의 `agents` 가 이후 모든 단계의 `<agents>` 다.
- `--auto` 를 받았으면 두 명령 모두 `--auto` 를 붙인다. `run.json` 의 `auto` 로 남고, 그래야 `handoff` 가 묻지 말고 멈춤을 기록하라고 적는다. 이 칸이 없는 옛 실행은 `--auto` 가 아닌 것으로 본다.
- `--skip` 을 받았으면 두 명령 모두 같은 값을 붙인다. `run.json` 의 `skip` 으로 남고, 그 단계의 `now` 가 `skipped` 기록이 된다.
- 출력 JSON 의 `dir` 가 `<run>` 이다. `mock/expected`, `actual`, `visual`, `qa`, `boxes` 폴더가 함께 생긴다.
- `ignored` 가 false 면 `--exclude` 가 기준 폴더(`/.omc/ultra-chain/`)를 저장소의 로컬 제외 파일(`.git/info/exclude`)에 넣는다. 추적되는 파일은 바꾸지 않는다. `excludeError` 가 있으면 넣지 못한 것이니 사용자에게 알린다.
- `<run>/task.md` 를 파일 도구로 쓴다. 첫 줄은 받은 인자 줄 그대로, 다음 줄부터 작업 설명이다. 쓴 뒤 `node "<scan>" "<run>/task.md"` 로 비밀처럼 보이는 문자열을 찾는다. 걸린 값은 `[REDACTED]` 로 가리고 0건이 될 때까지 다시 검사한다. `02-spec.md` 의 사용자 답변 원문도 같다.
- 단계를 시작할 때와 끝낼 때 기록한다. 끝 기록의 내용은 파일 도구로 `<run>/.event.json` 에 쓰고 `--file` 로 넘긴다. 기록할 때마다 새로 쓴다(성공하면 스크립트가 지움). 명령줄에 긴 글을 넣지 않는다.

```bash
node "<S>/references/chain-ledger.mjs" event "<run>" --stage research --status started
node "<S>/references/chain-ledger.mjs" event "<run>" --stage research --status done --file "<run>/.event.json"
```

| 칸 | 규칙 |
|---|---|
| `--stage` | 단계 이름(인자 절) 또는 `preflight` |
| `--status` | `started`, `done`, `failed`, `skipped`, `stopped`, `note`(회차와 중간 기록). `failed`, `skipped`, `stopped` 는 `reason` 이 있어야 한다 |
| `artifacts` | `{label, path}`. `path` 는 실행 폴더 안 실제 파일의 상대 경로. 폴더는 넣지 않는다 |
| `verdict` | `by`, `result` 는 필수. `result` 는 `APPROVE`, `ITERATE`, `REJECT`, `INCONCLUSIVE`, `PASS`, `FAIL`, `STOPPED` 중 하나. 5단계 critic 기록(`by: "critic"`)은 `APPROVE`, `ITERATE`, `INCONCLUSIVE`, `STOPPED` 만(그 밖은 종료 2. `run.json` 에 `agents` 가 없는 옛 실행은 검사하지 않음) |
| `verdict.seats` | `{id, lens, model, verdict}`. 좌석 `verdict` 는 `APPROVE`, `ITERATE`, `REJECT`, `ERROR`. 5단계 critic 기록(`by: "critic"`)의 `APPROVE`, `ITERATE` 는 좌석이 정확히 `<agents>` 개이고 id 가 `critic#1`..`critic#N` 이어야 한다. `APPROVE` 는 모든 좌석이 `APPROVE` 일 때만이다. `agent` 는 하위 에이전트의 id 로, 스크립트가 달라고 할 때만 적는다. `seen`, `sha` 는 스크립트가 쓴다 |
| `verdict.blockers` | `<좌석 id>: <내용>` 꼴의 글. 이어 하기에서 누가 낸 반대인지 되찾기 위해서다 |
| `round` | 회차 기록과 그 회차의 판정 기록은 같은 번호를 쓴다(6단계는 `<k>`). ralph-qa 와 critic 의 회차에만 쓴다 |
| `tests` | `{where, os, status, tests, pass, fail, skipped, note, log}`. `status` 는 `pass`, `fail`, `unverified` |
| `visual` | `{name, mock, actual, score, verdict, intended, note, judges}`. `verdict` 는 `pass`, `revise`, `fail`, `unverified`. `mock`, `actual` 은 `visual/` 아래 PNG 경로 |
| `visual.judges` | `{id, score, verdict}` 최대 20. 판정자마다 하나. `verdict` 는 점수 규칙을 적용한 뒤의 판정이다. `pass` 인 보기는 판정자가 정확히 `<agents>` 명(`judge#1`..`judge#N`)이고 모두 `pass` 와 90점 이상이며, 보기의 `score` 는 그 최솟값이어야 한다 |
| `checklist` | `{item, why, ref}`. 사람이 볼 것. 아직 차례가 오지 않은 일(뒤의 검토, 목업, 구현, 시험)은 적지 않는다. 그 일을 마친 뒤에도 최종 보고에 하지 않은 일로 남을 수 있다. `ref` 는 실행 폴더 안 실제 파일의 상대 경로만 쓴다. 절이나 줄 같은 설명은 `why` 에 쓴다 |

- 판정 낱말 옮기기
  - ralph-qa 의 `APPROVE(3축)`, `ITERATE(한도 소진)` 같은 종결어는 괄호 앞 낱말만 `result` 에 쓰고, 종결어 전체와 판정 줄은 `verdict.note` 에 쓴다.
  - OMX critic 의 `OKAY` 는 `APPROVE`, `REJECT` 는 `ITERATE` 로 적는다.
  - 앉지 못한 외부 좌석은 `seats` 에서 빼고 사유를 `note` 에 쓴다.
  - 판정 에이전트의 `differences` 는 500자 안으로 줄여 `note` 에 쓴다.
- 단계의 문: `started` 와 `done` 은 앞 단계가 모두 `done` 이나 `skipped` 여야 받는다. `done` 은 그 단계의 `todo` 줄에 적힌 파일과 `APPROVE` 판정이 있어야 받는다. 판정은 그 단계의 마지막 것으로 본다. 끝난 단계에 `started` 를 다시 기록하면(`--from`, 7단계 4) 그 단계와 뒤 단계의 `done` 은 무효가 되고, 그 전의 판정과 `visual` 기록은 세지 않는다. 뒤 단계도 차례로 다시 한다. `skipped` 는 `research`, `mock`, `visual` 만, 사용자의 `--skip` 에 있거나 `research` 의 까닭이 `웹 조사 불가: <오류>` 일 때 받는다(`--auto` 가 아니면 까닭에 `사용자 말: "<그 말 그대로>"` 가 있어도 받는다). 그 밖은 할 일의 명령과 함께 두 번까지 돌려보내고, 그 뒤에는 받지만 실행은 `완료` 가 아니라 `STOPPED` 로 끝난다. `run.json` 에 `gated` 가 없는 옛 실행은 검사하지 않는다.
- 모르는 칸이나 틀린 값은 거부되고 종료 코드가 2 다. 메시지대로 고쳐 다시 기록한다. 좌석 수와 판정자 수의 검사는 `run.json` 에 `agents` 가 있는 실행에서만 한다. 그 칸이 없는 옛 실행 폴더는 검사 없이 받는다.
- 5단계 critic 좌석의 판정은 스크립트가 하위 에이전트의 답에서 읽어 적는다(5단계 5). 그 밖의 좌석과 판정자는 꼴(수, id, 전원 승인)만 검사하고, 실제로 떴는지는 검사하지 못한다. 띄우지 않은 좌석을 적지 않는다.
- ralph-qa 의 보고는 `event` 의 `--report "<v>/report.md"` 로 넣는다. 스크립트가 원문을 기록해 두고 그 단계의 파일(3단계 `03-ralph-qa.md`, 6단계 `qa/ralph-qa-r<k>.md`)로 복사하며, `verdict.seats` 를 그 보고대로 적는다. 두 파일은 손으로 쓰거나 고치지 않는다.
- 보고서는 없는 파일과 폴더를 링크하지 않고 글로 보인다. 그래도 링크가 되도록 실제 파일만 적는다.
- 기록 명령(`event`, `boxes`)은 출력 JSON 의 `progress` 에 진행 줄을 준다(예: `[ultra-chain] 3/9 합의 계획: ralph-qa ITERATE 2회차`). 기록할 때마다 그 줄을 그대로 대화에 한 줄로 내고, 이어 하기 메모에도 덧붙인다. 진행 줄과 메모를 따로 지어 쓰지 않는다.

## 0. 사전 점검

1. 세션 위치와 실행 폴더: "시작" 절의 `init` 이 세션 폴더가 저장소 루트인지 보고, 맞으면 실행 폴더를 만들고 `preflight` 시작을 기록한다. 루트가 아니면 종료 2 다. 그때는 멈추고, 대상 저장소 폴더에서 새 세션을 열어 달라고 요청한다. OMC 와 OMX 의 상태 폴더, `omc ralph verify` 가 세션 폴더를 기준으로 돈다.
2. 켜진 모드: OMC 키워드 훅이 요청 속 단어(ralplan 등)로 모드를 먼저 켰을 수 있다. 런타임 대응 표의 방법으로 확인하고, 켜져 있으면 끈 뒤 이 연쇄의 순서대로 진행한다.
3. 작업 트리: `git status --short --branch`. `.omc/`, `.omx/` 아래의 추적하지 않는 파일은 변경으로 세지 않는다.
   - `.omc/` 나 `.omx/` 가 git 에 무시되지 않으면 사용자에게 알린다. 나중에 커밋할 때 상태 파일이 섞일 수 있다. 로컬 제외 파일에 넣을지는 사용자가 정한다.
   - 커밋하지 않은 변경이 있으면 진행할지 묻는다(`--auto` 는 멈춤). 진행하면 지금 트리를 기준선으로 쓴다. 저장소 루트에서 `node "<boxes>" snapshot` 을 돌려 나온 JSON 의 `sha` 를 `<base>` 로 기록한다. 지금 트리의 추적하는 파일로 만든 커밋이고, `git add -N` 으로 올린 새 파일도 들어간다(작업 트리, index, stash 목록은 바뀌지 않는다). 깨끗한 트리이거나 기존 변경이 추적하지 않는 새 파일뿐이면 `sha` 는 `HEAD` 의 커밋이다. `git stash create` 는 쓰지 않는다. `git add -N` 파일이 바뀐 트리에서 실패한다. 이렇게 해야 검토 diff 에 사용자의 기존 변경이 실리지 않는다.
   - 기본 브랜치면 작업 브랜치를 만들지 묻는다(`--auto` 는 그대로 진행). 만든 브랜치는 `preflight` 끝을 기록할 때 `run.json` 에 들어간다.
4. `<boxes>`, `<scan>`, `<rq>/gate-evidence.mjs` 가 있는지 본다. banker 스킬은 함께 설치되므로 없으면 banker 설치가 깨진 것이니 멈추고 알린다. `task.md` 를 쓴다. 이어서 실행 폴더 경로, 해석한 플래그, 지금 단계를 이어 하기 메모(런타임 대응 표)에 덧붙인다. 사용자의 다른 메모는 고치지 않는다.
   - 9에서 `preflight` 끝을 기록하기 전에는 1, 2단계의 조사(웹 검색, 웹 문서 받기, `deep-research`, `lfm`)를 시작하지 않는다. 시작 기록과 한 명령에 묶지도 않는다.
5. 의존성
   - Claude Code: `omc ralph verify --help 2>&1 | grep -q 'Usage: omc ralph verify' && echo "omc ok"`. 판정은 출력 문구로 한다. 실패하면 멈추고 알린다. `setup-omc` 로 맞출지 묻고, 승인할 때만 그 스킬을 따른다. 묻지 않고 설치나 갱신(`omc update`, `npm install -g`)을 하지 않는다(`--auto` 는 멈춤).
   - Claude Code: 판 두 개를 기록한다. 플러그인 판은 `~/.claude/plugins/installed_plugins.json`(`CLAUDE_CONFIG_DIR` 가 있으면 그 폴더의 `plugins/installed_plugins.json`)에서 `oh-my-claudecode@` 로 시작하는 항목의 `version` 이다. CLI 판은 `omc --version` 이다. 주 판(첫 숫자)이 다르면 `checklist` 에 넣고, 그 밖의 차이는 `summary` 에만 적는다. 하위 스킬이 기대한 대로 돌지 않아도 OMC 의 내부 모듈(`dist/` 아래)을 직접 불러 쓰지 않는다. 판이 다른 내부 API 를 부르게 된다.
   - Codex: `omx --version`.
   - 프로젝트 의존성: 시험에 필요한 의존성이 이 머신에 설치돼 있는지 본다(예: `package.json` 의 의존성이 있는데 `node_modules` 가 없음). 없으면 설치 명령을 보이고 사용자에게 묻는다. 승인하면 그 명령을 돌리고, 묻지 않고 설치하지는 않는다(`--auto` 는 멈춤).
6. 테스트박스(`--boxes=none` 이면 건너뛰고 기록)
   - `node "<boxes>" list` 로 등록을 본다. 등록 파일은 `~/.config/banker/test-boxes.json` 이다(형식은 `remains` 스킬). 없으면 알리고, 사용자가 등록을 원하면 그 형식으로 내용을 보여 확인받은 뒤 사용자가 만든다.
   - `node "<boxes>" probe` 로 접속과 `node`, `git`, `tar` 를 본다. 6단계에 쓸 박스는 접속된 박스다. `--boxes=<이름,...>` 이면 그중 그 이름만 쓴다.
   - 접속되지 않는 박스의 OS 는 미검증으로 예약한다.
   - 접속된 박스가 0대면 6단계의 박스 시험을 하지 않는다. `--box` 없이 돌리면 등록된 모든 박스로 가기 때문이다. 이 머신 밖의 대상 OS 는 모두 미검증으로 예약한다.
7. 브라우저: `node "<S>/references/capture.mjs" --check`. 종료 코드 0 이면 있다. 3 이면 stderr 의 문구로 원인(패키지 없음, playwright 가 요구하는 것보다 낮은 Node, Chromium 실행 실패)을 나눠 사용자에게 알린다. 묻지는 않는다. 설치는 사용자가 고른다: `npm i -g playwright && npx playwright install chromium`(1.64 는 Node 20 이상). Linux 는 먼저 `setup-playwright` 3절의 라이브러리와 글꼴을 설치한다. 글꼴이 없으면 오류 없이 글자만 빠진 그림이 나온다. `setup-playwright` 만으로는 브라우저만 받고 Node 용 패키지가 전역에 없을 수 있다. 없으면 7단계는 기계 대조만 하고 시각 판정을 미검증으로 남긴다.
8. 요청이 한 줄 수정처럼 작으면 그렇게 말하고 계속할지 묻는다(`--auto` 는 진행).
   - Claude Code 의 비용 한도: OMC 5.30 의 ralph 는 시작할 때 USD 비용 한도를 묻고 턴을 끝낸다. 그 물음을 여기서 한 번만 받는다: `node "<S>/references/run-cost.mjs" start "<저장소>" --question-tool <yes|no>`(`--auto` 를 받았으면 `--auto` 도 붙임). `--question-tool` 은 이 세션의 도구 목록에 `AskUserQuestion` 이 있으면 `yes` 다. 이름만 보이고 `ToolSearch` 로 불러오는 것도 있는 것이다. 답할 사용자가 있는지는 짐작하지 않고 이 명령이 정한다. 종료 1 이면 출력의 `[물을 글]` 을 0단계의 다른 물음과 함께 묻는다. 요청에 처음부터 금액이나 한도 없음이 있으면 `--answer <금액|없음> --said '<그 말 원문>'` 을 더한다.
   - `정해짐` 줄은 `preflight` 끝의 `summary` 에 `ralph 비용 한도: <그 줄>` 로 옮긴다. 최종 보고의 `비용 한도` 줄은 `chain-final.mjs` 가 넣는다.
9. `preflight` 끝을 기록한다. `summary` 에는 해석한 플래그 전부, 런타임, OMC 판(플러그인과 CLI) 또는 OMX 판, `<base>`, 박스별 접속 결과, Playwright 유무, 제외 파일 결과를 적는다. `init` 뒤에 멈추면 `stopped` 와 `reason` 을 기록한다.

`init` 이 거부해 멈추면 기록할 곳이 없으니 대화로만 보고한다.

## 1. 자료 조사

- deep-research 를 부른다. 넘기는 질문은 미리 좁히고, 인자에 "추가 질문 금지" 와 "전문가 작업 방식은 lfm 이 맡음" 을 적는다. 범위 질문은 2단계가 맡는다. 질문은 공개 웹 검색어가 되므로 저장소 코드, 내부 이름, 비밀값을 넣지 않는다.
- 저장소 사실(구조, 시험 명령과 시험 도구, 빌드 방법, 관련 코드 위치, CI)은 읽기 전용 탐색으로 모은다.
- 둘을 `<run>/01-research.md` 하나로 저장한다. 조사 보고, 그다음 `## 저장소 사실` 절이다. 조사 스킬은 보고를 대화에만 내므로 연쇄가 파일로 남긴다. 수동 경로였다면 충실도 한계를 그대로 옮긴다.
- 같은 단계에서 `lfm` 을 요청의 분야로 부른다. 인자는 `show` 의 `now` 에 적힌 그대로다(`--no-questions --out <run>/01-masters.md --next "<lfm 뒤에 할 일>"`). `lfm` 의 스크립트가 끝에 그 할 일을 알리면 답을 보내지 않고 그 일을 한다. 그 분야 최고 전문가 그룹이 이 일을 어떻게 하는지와 계획 적용 항목(`M-1` …)이 남는다. 검색어 규칙은 deep-research 와 같다(저장소 코드, 내부 이름, 비밀값을 넣지 않는다).
- `lfm` 이 "웹 조사 불가" 로 끝나거나 정한 만큼(분야마다 그룹 6곳) 열고도 결과를 내지 못하면 `01-masters.md` 에 "전문가 작업 방식 조사 못 함: <까닭>" 과 `lfm` 이 연 주소마다의 결과만 적고 진행한다. 연 것만 적는다. `lfm` 을 부르지 않은 것은 까닭이 아니고, 연 주소가 3곳보다 적은 파일도 장부가 돌려보낸다. 두 번 돌려보낸 뒤에도 모자라면 장부가 `done` 을 받고, 그 사실을 최종 보고의 "사람이 볼 것" 에 넣는다. 3단계는 "전문가 작업 방식 없음" 으로 계획한다.
- 게이트: 살아남은 주장마다 출처가 있고, 폐기된 주장과 한계가 적혀 있다. 주장이 0개면 게이트를 지나지 않은 것이다.
- deep-research 가 "웹 조사 불가" 로 끝나면 이 단계를 `skipped` 와 그 이유(`웹 조사 불가: <오류>` 줄 그대로)로 기록하고, 저장소 사실만 `01-research.md` 에 남긴 채 2단계로 간다. 사용자에게는 웹 조사를 하지 못했다고 알린다.
- `--skip=research` 면 이 단계를 `skipped` 로 기록한다. 2단계의 ultra-interview 가 자기 조사를 한다. 거기서 웹을 열지 않았어도 멈추지 않는다. `interview.mjs` 가 그 사실을 적은 글을 내고, 그것으로 2단계를 마친다.

## 2. 모호성 제거

- ultra-interview 를 부른다. `01-research.md` 와 `01-masters.md` 를 근거로 넘기고, 거기서 답하지 못한 항목만 더 조사하게 한다. `01-masters.md` 가 있으면 `lfm` 을 다시 부르지 말라고 적는다.
- `--auto` 면 인자에 "사람에게 묻지 않는다. P 항목은 보수적 가정으로 답하고 가정임을 표시한다" 를 넣는다. 이 지시는 ultra-interview 의 "가정을 사람이 훑기 전에는 판정하지 않는다" 규칙보다 앞선다. 사용자가 `--auto` 로 묻지 말라고 명시했기 때문이다. 그래서 이 결과는 통과가 아니라 "사람 확인 없음" 으로 기록한다. 보수적인 쪽이 없는 핵심 P(기능의 뜻 자체를 정하는 항목)가 남으면 멈추고 보고한다.
- 마지막 글(`final`)은 `--nested` 로 받게 인자에 적는다(`--auto` 면 `--auto --nested`). 그 글은 ultra-interview 의 끝이지 연쇄의 끝이 아니다. 답으로 보내지 않고, 같은 턴에서 `02-spec.md` 를 쓰고 `interview` 의 끝을 기록한 뒤 3단계를 시작한다.
- 결과를 `<run>/02-spec.md` 로 저장한다.
  - 절은 `handoff` 에 적힌 틀의 여섯 절(`## `)로만 나눈다. 틀에 없는 절을 만들지 않는다. 틀과 다르면 장부가 두 번까지 돌려보낸다
  - `항목과 가정`: 번호 붙은 항목과 E, I, P 분류, 근거(URL, 파일 경로), 답, 가정
  - `요청 밖에서 정한 것`: 요청에도 저장소 문서에도 없는데 정한 것을 한 줄에 하나씩 적는다. 거부와 범위 밖도 든다. `붙여 쓴 값(--옵션=값)`, `되풀이`, `자리`, `모르는 옵션` 네 줄은 비우지 않고, 받을지 오류로 거절할지와 그 `AC` 번호를 적는다. `자리` 는 모두 받음이 기본이다. 예: 요청이 `add --due <날짜>` 를 받으라고만 했으면 `add 우유 --due <날짜>` 도 `add --due <날짜> 우유` 도 받는다. 자리 하나를 거절하려면 그 줄에 `두 뜻: <그 자리에서 갈리는 두 뜻>` 이나, 요청이 자리를 정했으면 `요청: "<자리를 말한 문장 그대로>"` 를 더한다. 없으면 장부가 두 번까지 돌려보낸다. 이 절의 줄은 장부가 모두 "사람이 볼 것" 에 넣으니 `checklist` 에 다시 적지 않는다
  - 사용자가 직접 답한 문장 원문(6단계 출처-독립 검토자가 쓴다)
  - 수용 기준 목록(`AC-1`, `AC-2` 처럼 번호). 연쇄가 항목에서 이끌어 낸다. 받지 않는 입력의 꼴마다 그 거부도 기준 하나로 적는다. 요청이 정하지 않은 입력의 모양(값의 꼴, 붙여 쓴 값 등)을 좁혀 정했으면 그 밖의 모양도 받을지, 오류로 거절할지 기준으로 적는다. 말없이 다른 뜻으로 저장하거나 버리는 것은 답이 아니다. 좁힌 것마다 `요청 밖에서 정한 것` 에 한 줄로도 적는다(최종 보고의 `checklist` 로 감). 이후 모든 단계가 이 번호로 판정한다. 사람은 4단계에서 목업과 함께 확인한다
  - 모호도 셈 줄(전체 항목 수와 미해결 수)
- 게이트: ultra-interview 의 셈이 임계값 이하이고, 사용자가 가정을 한 번 훑었다(`--auto` 는 위 규칙). 진전 없이 2회 돌면 멈추고 남은 항목을 보고한다.

## 3. 합의 계획 (검토자 3명 이상)

ralplan 은 계획 작성자 외에 Architect 와 Critic 두 검토자로 합의하고, 검토자를 늘리는 옵션이 없다. 그래서 ralplan 합의 뒤 ralph-qa 의 독립 검토자 3명 이상이 같은 계획을 다시 판정한다. Architect 와 Critic 은 이 3명에 세지 않는다.

1. 먼저 검토 기준을 실행 폴더에 복사한다. 아무도 기준을 옮겨 적지 않게 하려는 것이다. `<R>` 은 `<run>/rules-for-review.md` 다.
   ```bash
   node -e "const f=require('fs'),p=require('path'),[,a,b]=process.argv;f.mkdirSync(p.dirname(b),{recursive:true});f.copyFileSync(a,b)" "<rq>/rules-for-review.md" "<R>"
   ```
   그다음 ralplan 을 `--deliberate` 로 부른다. `--interactive` 는 주지 않는다. 인자에 아래를 함께 넘긴다. Codex 에서 대체 절차(`<rq>/codex-plan.md`)로 계획할 때는 아래를 계획의 입력과 검토자 지시의 "함께 볼 자료" 로 쓴다.
   - 요청 원문(`<run>/task.md` 의 절대 경로. 검토자에게도 이 경로를 준다), `02-spec.md` 경로와 수용 기준, `01-research.md` 와 `01-masters.md` 경로
   - 아래 글 그대로. `<R>` 만 실제 경로로 바꾼다(대체 절차에는 이미 들어 있다)
     ```text
     검토자에게(회차마다 Architect 와 Critic 의 지시 맨 앞에 글자 그대로 넣음): 먼저 <R> 를 끝까지 읽고 그 파일의 `검토자` 절로 판정하라. 읽지 못하면 판정하지 말고 읽지 못했다고만 답하라.
     그 줄 뒤에 넣을 것: 사용자의 요청 원문(줄이거나 바꿔 쓰지 않음), 계획과 함께 볼 자료의 경로, deliberate 인지, 2회차부터 앞 회차의 blocker 와 처리, Codex 의 Critic 이면 Architect 의 답. 넣지 않을 것: Claude Code 의 Critic 에게 Architect 의 답, 기준을 줄여 옮긴 글, 새 blocker 를 찾으라는 말, 살펴볼 위험, 바라는 판정.
     계획을 쓰고 고치는 쪽: 쓰기 전과 고치기 전마다 <R> 의 `계획을 쓰고 고치는 쪽` 절을 읽고 그대로 지킨다.
     ```
   - 계획에 `## 전문가 작업 방식 적용` 절을 두라는 지시. `01-masters.md` 의 `M-n` 마다 판정(적용, 조정, 제외)과 계획의 어느 단계에 넣었는지, 조정과 제외는 그 이유를 적는다. 판정을 바꾸면(예: `lfm` 이 적용인데 계획은 제외) 이유를 적는다
   - 계획 저장 경로: Claude Code 는 `.omc/plans/ultra-chain-<run id>.md`. Codex 는 OMX 규칙대로 `.omx/plans/` 에 쓴다
   - 인자 맨 끝에 `plan` 의 `started` 출력의 `handoff` 그대로
   - Codex: 인터뷰가 끝났으니 `$deep-interview` 를 돌리지 말라는 말
   - Codex: 계획만 쓰고 멈추라는 말. OMX 0.21 의 `$ralplan` 은 끝에 스스로 `$ultragoal` 로 넘어간다. `$ultragoal`, `$ralph`, `$team`, 구현으로 넘어가지 않게 한다
   - 계획에 넣을 것
     - 대상 OS 와 OS 별 시험 명령. 비대화형으로 돌게 한다(`CI=true`, 감시 모드 끔. Windows 는 `cmd` 기준으로 `set CI=true&&`)
     - 시험 출력 꼴. node:test 면 TAP(`--test-reporter=tap`)로 내게 한다. 박스 결과가 시험 수를 셀 수 있다
     - 이 머신의 로컬 게이트: `tests`, `build`, `lint`, `typecheck` 가운데 이 작업에 맞는 것, 게이트마다 명령 하나(`&&` 나 `;` 로 묶지 않음)와 시간 제한(초). 5단계 기준선과 6단계 ralph-qa `--gates` 가 이 목록을 쓴다
     - 4단계 목업의 보기 목록과 형태, 수용 기준과 단계의 대응
     - 7단계 기계 대조를 위해 실제 출력을 `<run>/actual/` 에 쓰는 방법(임시 데이터 폴더나 임시 HOME 에서)
   - 뒤 단계의 계약. Planner 와 검토자가 파일 시스템을 뒤져 찾지 않게 요약을 함께 넘긴다
     - 4단계 파일 규칙: 보기 하나에 `<run>/mock/<view>.html` 하나(외부 자원 없음), 보기와 수용 기준을 잇는 `mock/index.html`, 기대 출력은 `mock/expected/`(CLI 는 케이스마다 `<케이스>.stdout`, `.stderr`, `.code`. 웹은 상태별 DOM 사실 JSON)
     - 7단계: 실제 출력은 `<run>/actual/` 에 기대 출력과 같은 이름으로 만들어 바이트로 대조한다. CLI 와 라이브러리는 실제 출력을 목업과 같은 HTML 틀에 담아 찍는다
     - 6단계 박스 실행기(`<boxes>`): git 이 추적하는 파일만 보낸다(새 파일은 6단계에서 스테이징). `--node-test` 는 그 커밋의 `*.test.mjs` 전부를 `node --test --test-reporter=tap` 으로 돌리고, 그 밖은 `--cmd "<명령>"` 이다. 박스는 의존성을 설치하지 않는다. Windows 박스의 명령은 `.cmd` 안에서 돈다. 결과는 박스마다 접속 여부, 종료 코드, TAP 수, 로그 경로다
     - 더 볼 것이 있으면 이 `SKILL.md` 의 해당 절과 `<boxes>` 파일만 읽게 경로를 준다
2. ralplan 은 계획을 승인 대기(`pending approval`)로 두고 멈춘다. 이것은 ralplan 의 끝이지 연쇄의 끝이 아니다. 사용자가 이 스킬을 부른 것이 실행까지 가겠다는 명시적 선택이다. 같은 턴에서 합의를 기록하고 3으로 이어 간다.
   - **`ITERATE` 나 `REJECT` 는 계획의 끝이 아니다.** 고친 계획을 Architect 와 Critic 에게 다시 보인다. 같은 회차에서 둘 다 승인하거나 5회를 다 쓸 때까지 하고, Critic 만 다시 부르지 않는다. ralplan 은 Critic 의 `APPROVE` 와 Architect 의 `BLOCK` 아님이 합의다. 그 전에는 사용자의 결정이 필요한 blocker 일 때만 멈춘다(`--auto` 는 승인, 비밀값, 되돌릴 수 없는 동작이 걸린 것만 멈추고 나머지는 4의 명세 공백처럼 정한다). 고치기만 하고 새 판정이 없는 계획은 합의한 것이 아니다. 검토자의 blocker 를 스스로 참고로 낮추지 않는다. 판정은 검토자의 판정 줄로만 읽는다. 그 줄이 `APPROVE` 가 아니면 "고치면 재검토 없이 승인" 같은 말이 붙어 있어도 승인이 아니다. 그런 답을 받으면 고친 뒤 그 검토자에게 고친 곳을 다시 보여 `APPROVE` 판정 줄을 받는다(`codex-plan.md` 로 계획했으면 그 절차의 새 회차로 받는다). 이때도 다른 검토자에게 함께 보인다.
   - 합의는 따로 띄운 Architect 와 Critic 하위 에이전트가 낸 판정이다. 띄우지 않았으면 합의가 없는 것이니 `APPROVE` 로 기록하지 않는다.
   - Codex 의 OMX `ralplan` 은 합의 기록(`ralplan_consensus_gate`)이 완료인지 확인한다. OMX 가 권하는 후속 스킬 대신 이 연쇄를 잇는다.
   - Codex 에서 대체 절차를 썼으면 OMX 의 합의 기록은 없고, 만들지도 않는다. 대신 마지막 회차의 Architect 와 Critic 답이 둘 다 `VERDICT: APPROVE` 이고 막는 지적이 없는지 확인한다.
   - 합의 결과는 `round` 없이 `note` 하나로 기록한다. `verdict.by` 는 `ralplan`(대체 절차면 `banker-plan`), `verdict.result` 는 합의했으면 `APPROVE`, `verdict.note` 에 합의까지 걸린 회차와 Architect, Critic 의 판정만 적는다(뒤에 할 ralph-qa 검토는 적지 않음). 대체 절차면 `codex-plan.md` 가 정한 보고 한 줄도 적는다. `round` 는 4의 ralph-qa 회차가 쓴다.
3. 합의된 계획을 `<run>/03-plan.md` 로 복사한다.
   - Claude Code: 1 에서 지정한 경로, 또는 ralplan 이 보고한 계획 경로다. 둘 다 없으면 이 단계가 시작된 뒤 `.omc/plans/` 에 쓰였고 `pending approval` 표지가 있는 파일을 고른다. 검토 문서(이름이 `-critic.md`, `-architect.md`, `-review.md` 로 끝남)와 `open-questions.md` 는 고르지 않는다. 원본 경로는 `summary` 에 적는다.
   - Codex: 이번에 쓰인 `.omx/plans/prd-*.md` 와 `test-spec-*.md` 를 차례로 붙이고, 원본 경로를 맨 위에 적는다.
4. ralph-qa 를 `--lens=plan --agents=<agents> --max=<max>` 로 부른다(인자 맨 끝에 `handoff`). 외부 좌석 플래그(`--codex`, `--gemini`, `--opencode`)는 사용자가 준 것만 넘긴다.
   - `--gates` 는 주지 않는다. 구현 전이라 돌릴 대상이 없는 계획 검토이고, 까닭은 `계획 검토` 로 넘긴다(`prepare` 와 `report` 의 `--no-gates '계획 검토'`). ralph-qa 보고의 `게이트: 선언 없음(계획 검토)` 줄은 판정 기록의 `verdict.note` 에도 판정 줄과 함께 적는다. 보고에 그 줄이 없으면 기록하기 전에 ralph-qa 에 그 줄을 다시 받는다.
   - 검증 대상: `03-plan.md`. 구현 전이라 `<base>` 대비 diff 가 없으니 `<d>/spec.md` 에 `review <run>/03-plan.md` 줄로 넣는다. 아래 `chain-plan.mjs` 가 이 줄을 쓴다. 이 회차에서는 계획이 검토 대상 자체라 저자가 썼어도 이 줄로 넣고, `author-text` 로 멈추지 않는다. `02-spec.md` 는 저자의 기준이라 `spec.md` 에 적지 않고 `--author-file` 로만 준다. `prepare` 의 `no-diff` 는 이 줄이 빠졌다는 뜻이지 멈출 까닭이 아니다. 수용 기준: `02-spec.md` 의 AC 와 deliberate 필수 항목(사전 부검, 확장 시험 계획), 그리고 `01-masters.md` 의 `M-n` 이 모두 `## 전문가 작업 방식 적용` 절에 판정과 함께 있는지(조정과 제외에 이유가 있는지).
   - `<d>/short.md` 는 회차마다 `node "<S>/references/chain-plan.mjs" "<run>" --out "<d>/short.md"` 로 만든다. 같은 폴더의 `spec.md` 에 계획의 `review` 줄도 쓰고(이미 있는 내용은 지우지 않음), 이어서 돌릴 `prepare` 명령을 `[지금 할 일]` 에 낸다. 그 명령을 그대로 돌린다. `short.md` 에는 요청과 답변의 원문, 위의 수용 기준이 그대로 들어가고, 명세를 개정했으면 회차마다 달라진 기준과 `--why` 로 준 까닭이 뒤에 붙어, 다음 좌석이 앞에서 정한 것을 안다. 새로 더한 기준에도 `--why "AC-n=<까닭>"` 을 준다. 손으로 쓰거나 고치지 않는다. 회차마다 기준의 글이 달라지면 앞에서 지난 자리가 다시 막힌다.
   - 모든 회차의 `prepare` 에 `--adversarial` 을 준다. 실행기가 모든 좌석의 지시에 "저자의 주장이 틀렸다는 증거를 먼저 찾는 적대적 검토자로 판정한다" 를 넣는다. 렌즈 배정은 ralph-qa 그대로다. ralph-qa 의 기본 배정에서는 적대적 반증 렌즈가 한 좌석뿐이라, 이 문장이 있어야 검토자 모두가 적대적이다.
   - 출처-독립 검토자에게 줄 "사용자 원 요청" 은 `task.md` 와 `02-spec.md` 의 `사용자 답변 원문` 절이다. 위 명령이 `short.md` 의 `사용자 요청:` 아래에 넣는다.
   - ralph-qa 가 외부 모델을 물으면 여기서 한 번만 고르게 하고, 고른 모델을 기록한다. 6단계에는 `--gemini=<그 모델>` 처럼 값을 박아 넘긴다.
   - 회차마다 `note` 로 기록한다: `round`, `verdict.by`(`ralph-qa`), `verdict.result`, `verdict.seats`, `verdict.blockers`, `verdict.note`(종결어와 판정 줄).
   - 좌석 구성이 틀려 다시 짠 회차도 버리지 않는다. 받은 판정대로(`ITERATE`, 판정이 없으면 `INCONCLUSIVE`) 한 회차로 기록하고 반복 수에 넣는다. 다시 짠 까닭과 앞 좌석의 판정, 지적은 `verdict.note` 와 최종 보고에 적는다. 6단계도 같다.
   - 지적이 수용 기준과 반대를 요구하면 기준부터 뒤집지 않는다. 요청과 저장소 문서에서 그 기준을 받치는 문장을 찾아, 있으면 계획의 그 규칙 옆에 그대로 적고 다시 판정받는다. 출처-독립 좌석은 수용 기준을 받지 않고 계획과 저장소 문서로만 판정한다. `chain-plan.mjs` 는 기준의 글이 바뀌면 까닭(`--why`)을, 같은 기준을 두 번째로 바꾸면 요청이나 저장소 문서의 문장(`--basis`)을 받아야 `short.md` 를 쓴다. 고친 뒤 옛 문장이 남은 줄도 보이니, 읽고 맞춘 뒤 `--read` 로 다시 돌린다.
   - `ITERATE` 면 지적대로 `03-plan.md` 를 고치고 같은 실행에서 다시 판정받는다. 고친 계획이 ralplan 의 합의와 크게 달라졌으면 그 사실을 기록한다.
   - 검토가 명세 공백을 드러내면(명세에 없어 새로 정해야 하는 동작) 사용자에게 묻는다. `--auto` 는 묻지 않고 요청을 어기지 않는 가장 좁은 안(요청한 것을 덜 받는 안이 아님)으로 정해 `02-spec.md` 의 `요청 밖에서 정한 것` 에 한 줄로 적는다(장부가 사람이 볼 것에 넣음). 검토자끼리, 또는 앞 회차와 의견이 반대인 것도 이렇게 정하고 다음 회차를 돈다. 답을 `02-spec.md` 에 새 항목과 새 수용 기준 번호로 덧붙이고, `interview` 에 `note` 로 기록한다. `summary` 는 그 단계의 요약으로 보이므로 "명세 개정: 항목 <번호>, <AC 번호>. 처음 요약: <끝 기록의 summary>" 처럼 처음 요약을 이어 적는다. 이후 단계는 개정된 명세로 판정한다. 검토의 지적을 풀려고 받는 입력의 꼴을 좁힌 것도 명세 공백이다. 이제 받지 않는 꼴의 거부를 새 수용 기준으로 더한다.
   - 끝나면 ralph-qa 의 `cleanup --dir '<v>'` 앞에 보고 원문을 넣는다: `node "<S>/references/chain-ledger.mjs" event "<run>" --stage plan --status note --report "<v>/report.md"`. 마지막 회차의 판정을 아직 기록하지 않았으면 그 기록에 `--report` 를 붙인다. `<v>` 가 지워져 없을 때만 보고를 다시 짓지 않고 `--no-report "<까닭>"` 을 준다.
5. 게이트: ralph-qa 판정이 `APPROVE`. ralplan(또는 대체 절차)이 5회 안에 합의하지 못하거나 ralph-qa 가 `INCONCLUSIVE` 나 한도 소진으로 끝나면 멈춘다. 가장 나은 안과 남은 지적, 실제로 돌린 회차 수(한도가 아님)를 보이고 둘 중 하나를 고르게 한다: 계획을 고쳐 새로 판정받기(ralplan 이 합의하지 못했으면 ralplan 부터, 아니면 새 ralph-qa), 멈춤. `APPROVE` 없이 다음 단계로 가는 선택지는 없다(`--auto` 는 `stopped` 로 기록하고 보고).

- Codex 의 OMX `ralplan` 은 Critic 이 Architect 의 검토를 받는다. Architect 역할의 모델이 세션 모델과 다를 수 있다. 그 사실을 `note` 에 적는다.

## 4. 목업 (사람 승인)

구현 전에 기대 결과물을 보여 주고 승인받는다. 승인된 목업은 5단계의 수용 기준이고 7단계의 비교 기준이다.

| 결과물 | 목업 | 기대 출력(`mock/expected/`) |
|---|---|---|
| 웹 화면 | 화면 상태마다 실제 앱과 같은 크기의 정적 HTML | 상태별 DOM 사실 JSON(보이는 글, 속성, 개수) |
| CLI | 명령과 출력을 담은 터미널 모양 HTML | 명령별 표준 출력, 표준 오류, 종료 코드 |
| 라이브러리, API | 호출 예, 시그니처, 오류 사례 | 호출별 기대 반환값 JSON |
| 문서 | 목차와 한 절의 견본 | 없음(시각 판정만) |
| 구조, 흐름 | 인라인 SVG 그림 | 없음(시각 판정만) |

- 파일 규칙
  - `<run>/mock/<view>.html`: 보기 하나에 파일 하나. 외부 자원(CDN, 웹 글꼴, 원격 이미지) 없이 자체 완결
  - `<run>/mock/index.html`: 보기 목록, 각 보기가 다루는 계획 단계와 수용 기준 번호
  - 웹 화면의 상태(펼침, 오류, 토글 켬)는 실제 앱에서 URL(쿼리, 해시)이나 시험용 경로로 바로 열 수 있게 계획한다. 캡처 도구는 클릭하지 못한다. 열 수 없는 상태는 7단계에서 `checklist` 에 넣는다
  - CLI 목업의 출력 자리에는 `mock/expected/` 의 표준 출력과 표준 오류만 파일의 글 그대로 넣고, 비지 않은 `.stdout`, `.stderr` 는 모두 보인다. 출력이 없으면 비워 둔다. "(저장됨)" 같은 설명은 `<p>` 에 쓴다
  - 기대 출력에서 실행마다 바뀌는 값(id, 시각, 임시 경로)은 빼거나 `<이름>.ignore.json` 에 칸 이름의 배열을 적어 대조에서 제외한다
  - 빈 기대 파일(출력이 없는 `.stderr` 등)은 0바이트여야 한다. 편집 도구로 만들면 줄바꿈 1바이트가 남으니 셸로 만든다: `: > "<파일>"`, PowerShell 은 `New-Item -ItemType File "<파일>"`. 승인을 묻기 전에 크기를 확인한다
- 미리보기 서버: 실행 폴더 전체를 서빙한다. 명령은 주소를 내고 바로 끝나고 서버는 따로 돈다(마지막 요청 뒤 12시간에 스스로 꺼짐, `--minutes <분>` 으로 바꿈). 기다리는 명령은 돌리지 않는다. Codex 는 처음부터 승인 요청으로 띄운다. 샌드박스 안에서는 포트가 막히거나 서버가 명령과 함께 꺼진다. `--auto` 면 9단계에서 처음 띄운다.

  ```bash
  node "<S>/references/serve.mjs" "<run>"
  ```

  - 출력의 `PREVIEW http://localhost:<port>/` 뒤에 `mock/index.html` 을 붙여 안내한다. 폴더 주소(`mock/`)는 404 다.
  - 사용자의 브라우저가 다른 머신이면(`SSH_CONNECTION` 이 있으면 그렇다고 본다) ssh 포트 포워딩(`ssh -L <port>:localhost:<port> <서버>`)을 먼저 안내한다.
  - 사용자가 같은 망에서 바로 열기를 고르면, 목업 폴더만 4단계 답을 받을 때까지만 연다. 실행 폴더 서버는 계속 loopback 으로만 둔다.
    - `mock/` 아래 텍스트 파일을 하나씩 `<scan>` 으로 검사한다. 모두 종료 코드 0, `count` 0 일 때만 연다. 아니면 열지 않고 걸린 파일과 줄을 보인다.
    - `0.0.0.0` 대신 사설 주소 하나에 바인드한다: `PREVIEW_HOST=<사설 IP> node "<S>/references/serve.mjs" "<run>/mock"`. 서버의 경고를 사용자에게 옮긴다. 주소는 출력된 `http://<사설 IP>:<port>/` 다(서버는 도메인 이름으로 온 요청을 거절한다).
    - 답을 받으면 바로 `node "<S>/references/serve.mjs" --stop "<run>/mock"` 으로 닫는다.
  - 실행 폴더 서버는 늘 `PREVIEW_HOST` 없이(loopback) 부른다. 꺼졌으면 같은 명령으로 다시 띄운다. 설정이 다르면 서버가 종료 코드 1 로 거절한다.
  - 서버가 `PREVIEW` 줄을 내지 않고 끝나면 `<S>` 를 실제 경로(`realpath`)로 바꿔 다시 부른다. 링크를 거친 경로로 부르면 아무것도 하지 않고 끝난다.
  - 명령 출력을 목업이나 실제 HTML 에 넣을 때는 `&`, `<`, `>` 를 escape 한다.
- 질문: 목업 URL, 계획 요약(단계), 수용 기준 목록, 요청 밖에서 정한 것, 목업이 다루지 못한 것을 보이고 `승인`, `고쳐 줘`, `멈춤` 중 하나를 받는다.
  - `고쳐 줘` 면 목업이나 수용 기준을 고치고 다시 묻는다. 계획이 바뀌는 수정이면 `03-plan.md` 를 고치고, 새 ralph-qa 실행(`--lens=plan`)으로 바뀐 부분을 판정받는다. 3단계 판정 기록을 입력에 넣고, 새 실행이라는 사실과 판정을 `plan` 의 `note` 로 기록한다.
  - 세 번 고쳐도 승인되지 않으면 계속할지 묻는다.
- 게이트: 사용자의 승인. `summary` 에 승인 근거를 적는다. `--auto` 면 `summary` 에 "자동 승인(--auto)" 을, `checklist` 에 "목업과 수용 기준을 사람이 승인하지 않음" 을 남긴다.
- `mock` 의 `done` 은 `mock/expected/` 의 파일과 `mock/*.html` 의 sha256 을 함께 기록한다. 그 뒤에는 둘 다 고치지 않는다. 실제 결과와 다르면 7단계 4의 결함이나 의도한 차이로 처리한다. 기대 파일 자체가 틀려 고쳤으면 파일마다 `checklist` 에 `{"item": "승인 뒤 기대 파일 고침", "why": "<무엇을 왜 고쳤는지>", "ref": "mock/expected/<파일>"}` 로 적는다. 목업 자체가 틀려 고쳤으면 `item` 을 "승인 뒤 목업 고침", `ref` 를 `mock/<view>.html` 로 해 같은 꼴로 적는다. 적지 않으면 스크립트가 `visual` 의 `done` 을 거부한다. `item` 은 이 글자 그대로 쓴다. `mock` 의 `done` 을 다시 기록하면 기준이 새로 잡히니, 사용자가 다시 승인했을 때만 하고, 그때 `started` 는 기록하지 않는다(기록하면 구현부터 모두 다시 해야 한다).

## 5. 구현

1. 기준선: 바꾸기 전에 계획의 로컬 게이트마다 명령을 실행기로 한 번 돌린다. 0단계에서 기존 변경을 두고 진행했으면 지금 트리를 기준선으로 쓴다.
   - `node "<rq>/gate-evidence.mjs" init --cwd "<저장소>"` 로 게이트 기록 폴더를 만든다. 출력의 `dir` 가 `<g>` 다. 이어 하기 메모에 `<g>` 를 덧붙인다.
   - `init` 이나 `run` 이 `not-a-git-tree`(종료 3)로 멈추면 멈춤의 경로(JSON 의 `checked`)가 대상 저장소인지 먼저 확인하고, 아니면 `--cwd "<저장소>"` 로 다시 부른다. 대상이 맞으면 git 저장소가 아니다(0단계 1의 확인 뒤에 저장소가 사라진 경우). 작업 트리 지문이 변경을 보지 못해 게이트 증거가 설 수 없으니 순환을 쓰지 말고 그 자리에서 멈추고 알린다. 스스로 `git init` 하지 않는다. Claude Code 와 Codex(npm 길, 플러그인 길)가 같다.
   - 게이트마다 `node "<rq>/gate-evidence.mjs" run --dir "<g>" --id <게이트> --cmd "<명령>" --timeout <초> --iter 0 --cwd "<저장소>"` 를 돌린다. 반복 0 이 기준선이다. 6단계 ralph-qa 는 같은 명령, 같은 실패 서명의 실패를 이번 변경의 실패가 아닌 것으로 가른다.
   - 프로세스는 이 실행이 띄웠고 그 PID 를 아는 것만 끈다. `pgrep`, `pkill` 처럼 명령줄로 찾아 끄지 않는다(다른 작업의 것이 걸린다). 시간 초과한 게이트의 프로세스는 실행기가 이미 끝냈고, 미리보기 서버는 `serve.mjs --stop` 이 상태 파일의 PID 로 끈다. 시간 초과의 까닭은 출력 파일에서 본 것만 적고, 거기 없으면 `까닭을 확인하지 못함` 으로 적는다.
   - `<run>/05-baseline.md` 첫 줄에 `<g>` 경로를 쓴다. 그 아래에 게이트마다 출력 JSON 의 `verdict`, `signature`, `output` 과 이미 실패하는 항목을 옮긴다.
   - 깨끗한 사본이 필요하면 저장소 밖 임시 폴더에 `git worktree add --detach <임시> HEAD` 로 만들고 `--cwd` 를 그 폴더로 준다. 의존성을 링크하거나 설치한 뒤 돌리고, 명령이 실제로 돌았는지 확인한다. "명령 없음" 오류뿐인 기록은 기준선이 아니다. 끝나면 `git worktree remove --force <임시>` 로 지운다. 실행기는 명령을 돌린 폴더를 실패 서명에서 `<repo>` 로 바꾼다. 그래서 사본의 실패와 저장소의 같은 실패가 같은 서명이 된다.
   - `git stash`, `git reset` 은 쓰지 않는다.
2. Claude Code: ralph 를 `--critic=critic` 으로 부른다. `build` 의 `started` 출력에서 받은 `handoff` 가 없으면 아직 부를 때가 아니다. 인자에 아래를 넘긴다.
   - 인자 맨 끝에 그 `handoff` 그대로
   - `03-plan.md` 경로. 계획은 합의가 끝났으니 다시 계획하지 말고 PRD 이야기로 나눠 구현하라는 말
   - 승인된 목업 경로와 `mock/expected/`. 기대 출력은 수용 시험의 기준이다
   - `02-spec.md` 의 수용 기준
   - 0단계의 `run-cost.mjs` 가 낸 `비용 한도:` 줄을 글자 그대로(없다고 했으면 뺌). ralph 는 그 줄대로 다시 묻지 않고 한도를 건다. `omc budget usd` 를 직접 부르지 않는다. 그 명령이 없는 판은 Claude 를 새로 띄운다. 0단계와 다른 세션이면 `summary` 에 적은 답을 `--answer`, `--said` 로 주어 `start` 를 다시 돌리고 새 줄을 쓴다. 금액을 걸지 못하면 구현을 시작하기 전에 사용자에게 알린다
   - PRD 의 `repoQualityClass`(`prototype`, `production`, `library`)를 저장소 신호(CI, 시험 깊이, 배포 메타데이터)로 정해 넘긴다. ralph 가 사용자에게 묻지 않게 한다
   - 피드백 명령은 기준선을 기록하기 전에 정하고, 성공 때 출력이 일정하며 실패만 이름을 대는 꼴로 쓰게 한다. 판정은 종료 코드로 한다. 시험을 grep 으로 바로 넘기거나 `|| true` 를 붙이지 않는다(떨어진 시험이 0 으로 끝나 통과가 된다). 떨어졌을 때는 출력의 줄이 지문이 된다
     - node:test: `o=$(FORCE_COLOR=0 NODE_NO_WARNINGS=1 node --test --test-reporter=dot 2>&1) || { printf '%s\n' "$o" | grep -Ev '^[.X]+$'; exit 1; }`. 성공하면 출력이 없어 시험 수가 남지 않으니 6단계 시험과 박스 명령에는 쓰지 않는다
     - 시각이나 소요 시간을 찍는 러너는 같은 꼴로 감싸 그 줄을 뺀다. 예: vitest 는 `o=$(FORCE_COLOR=0 npx vitest run 2>&1) || { printf '%s\n' "$o" | grep -Ev '^ *(Start at|Duration) '; exit 1; }`
     - 빌드와 린트도 성공 때 조용한 꼴을 쓴다. 예: `vite build --logLevel error`(파일 크기 줄이 나오지 않는다)
     - 이 머신이 Windows 면 cmd 로 돌아 POSIX 꼴이 돌지 않는다. 거르지 않고 `node --test --test-reporter=dot`, `npx vitest run` 을 그대로 쓴다
   - ralph 를 부른 직후 `state_read` 로 ralph 상태를 읽고, 이 세션의 `prd.json`(`.omc/state/sessions/<id>/prd.json`, `OMC_STATE_DIR` 이 있으면 그 아래)이 있는지 본다. ralph 상태를 만드는 것은 프롬프트의 `ralph` 키워드 훅과, Skill(ralph) 호출 뒤의 PostToolUse 훅 `post-tool-verifier.mjs` 다(OMC 5.8.4~5.29.1 에서 확인). 둘 다 이 세션의 `prd.json` 은 만들지 않으니 늘 이 연쇄가 쓴다. 변경이 작아도 코드를 고치기 전에 쓴다. 저장소의 `.omc/prd.json` 에 `stories` 칸만 있으면 OMC 가 만든 처음 틀이고 PRD 가 아니다. 0.34.0 이하의 banker `omc-patch` 가 적용된 OMC 는 그 PostToolUse 훅이 빠져 있어, Skill 로만 불렀으면 상태도 없다. `--critic=critic` 은 훅에는 읽히지 않는다(ralph 스킬 본문은 읽는다).
     - 지금 세션 id 는 `handoff` 에 적힌 `session_id`(Bash 의 `$CLAUDE_CODE_SESSION_ID`)다. 실행 폴더의 번호는 세션 id 가 아니다.
     - `state_write` 는 상태 파일을 통째로 바꾼다. 고칠 때는 읽은 상태의 칸을 모두 두고 한 칸만 바꿔 통째로 쓴다. `session_id` 는 도구 인자와 `state` 안에 둘 다 넣는다. 본문의 `session_id` 가 다르면 Stop 훅이 루프를 잇지 않는다.
     - 상태가 있는데 `critic_mode` 가 `critic` 이 아니면 그 칸만 `critic` 으로 바꿔 쓴다. 5.7.1 의 Stop 훅은 이 칸을 읽지 않으니 기록용이다. 실제 검토자는 아래 3 에서 ralph 보고로 확인한다.
     - 상태가 없으면 OMC 의 `RalphLoopState` 칸으로 쓴다: `active: true`, `iteration: 1`, `max_iterations: 10`, `started_at`(지금 ISO 시각), `prompt`(ralph 에 넘긴 인자를 500자 안으로), `session_id`, `project_path`(저장소 루트), `prd_mode: true`, `critic_mode: "critic"`. OMC 판이 바뀌었으면 그 판의 `src/hooks/ralph/loop.ts` 를 따른다.
     - `prd.json` 이 없으면 OMC 의 `PRD` 꼴(`src/hooks/ralph/prd.ts`)로 쓴다. 최상위 `project`(저장소 이름), `branchName`(지금 브랜치), `description`(작업 요약), `userStories` 는 빠지면 OMC 가 PRD 전체를 무효로 읽는다. 이야기마다 `id`, `title`, `description`, `acceptanceCriteria`(배열), `priority`(수), `passes: false` 를 넣는다. 위에서 정한 피드백 명령은 `feedbackCommands`, 품질 등급은 `repoQualityClass` 로 같은 파일에 넣는다. 빠지면 `omc ralph verify` 가 package.json 의 스크립트로 대신 돈다.
     - OMC 의 내부 모듈(`dist/` 아래)을 불러 PRD 나 상태를 만들지 않는다. 판이 다른 내부 API 를 부르게 된다. 이 확인과 고친 것을 `build` 의 `note` 에 적는다.
3. ralph 가 끝까지 가게 둔다(검토자 승인, deslop, 회귀 확인). Claude Code 의 끝맺음은 이 차례다.
   - **승인 기록**: 검토자가 승인하면 `node "<S>/references/ralph-signoff.mjs" "<저장소>"`. 검토자의 승인이 기록에 있고 그 뒤 코드가 바뀌지 않았을 때만 ralph 의 PRD 에 적는다. `architectVerified` 를 손으로 적거나 OMC 의 `dist` 함수로 채우지 않는다.
   - **closeout, verify, cancel**: 그 출력대로 `omc ralph closeout`, `omc ralph verify`, `/oh-my-claudecode:cancel` 을 한다. cancel 이 부르는 상태 도구에도 `handoff` 의 `session_id` 를 준다. 승인 기록이나 closeout 이 거부하고 풀 수 없으면 거부한 줄을 `build` 의 `note` 에 `checklist` 의 `{"item": "ralph closeout 거부", "why": "<거부한 줄>"}` 로 적고 다음으로 간다. 승인 뒤 남은 슬롭 정리, closeout, verify, cancel 을 아직 하지 않았다는 것은 멈출 까닭이 아니다. 무엇이 남았는지 모르면 `show` 를 돌려 `now` 가 내는 명령 하나를 한다.
   - cancel 은 구현 단계의 끝이지 연쇄의 끝이 아니다. cancel 의 정리 글은 답으로 내지 않고 같은 턴에서 이어 간다. ralph 가 아직 도는 동안 6단계를 시작하지 않는다.

   끝나면 `.omc/state/sessions/<id>/prd.json`(`OMC_STATE_DIR` 이 있으면 그 아래)을 `<run>/05-prd.json` 으로 복사한다. ralph 의 반복 한도는 ralph 자신의 것이다. ralph 보고에서 실제로 승인한 검토자가 critic 인지 확인해 기록한다. Skill 경로로 켠 ralph 는 검토자 설정이 architect 로 남을 수 있다. ralph 의 승인은 `build` 에 `note` 하나로 `verdict.by: "ralph-reviewer"` 로 기록한다(좌석 수 검사 대상이 아니다). 이어서 5의 critic 좌석 루프를 돈다.
4. Codex: banker `$banker-ralph`(플러그인 길 `$banker:ralph`)를 따른다. OMX 의 `$ralph` 는 부르지 않는다(OMX 0.21 이 없앰).
   - 2의 입력 가운데 계획, 목업, 기대 출력, 수용 기준, `handoff` 를 넘긴다. `repoQualityClass`, `prd.json`, `state_read` 는 Claude Code 의 OMC 것이라 넘기지 않는다
   - 게이트: 계획의 로컬 게이트 목록(게이트마다 명령 하나와 시간 제한)을 넘긴다. 2의 피드백 명령 꼴(출력을 거른 꼴)이 아니라 출력이 다 남는 보통 명령을 쓴다
   - 인터뷰가 끝났으니 `$deep-interview` 를 돌리지 말라고 적는다. 연쇄 전체의 목표(goal)를 완료로 바꾸지 말라고도 적는다. 질문하지 말고 가정을 적으라고 적는다
   - ralph 가 `RALPH COMPLETE` 줄을 낸 뒤에만 다음으로 간다. `RALPH STOPPED` 면 그 까닭으로 `stopped` 를 기록하고 멈춘다
   - ralph 의 게이트 폴더는 이 연쇄의 `<g>` 와 따로다. ralph 가 끝나며 지운다. ralph 의 `RALPH COMPLETE` 줄을 `build` 의 `note` 에 적는다
   - ralph 의 승인은 3과 같이 `verdict.by: "ralph-reviewer"` 로 기록한다. 이어서 5의 critic 좌석 루프를 돈다
5. critic 좌석 루프(두 런타임 공통). ralph 의 critic 은 1명 고정이고 ralph 가 끝나면 다시 판정할 수 없어서, ralph 가 끝난 뒤 이 스킬의 좌석 `<agents>` 개로 다시 판정한다.
   - 좌석 `critic#1`..`critic#<agents>` 를 런타임 대응 표의 5 critic 좌석 에이전트로 띄운다. Claude Code 는 `Agent` 의 `Plan` 유형을 `model` 없이(읽기 전용 도구, 세션 모델) 쓴다. Codex 는 `spawn_agent` 이고, 역할 `critic` 의 고정 모델이 세션 모델과 같으면 그 역할을 쓰고, 아니면 런타임 대응 절의 역할 규칙을 따른다. 기록 스크립트가 답을 찾도록 좌석과 회차마다 이름을 하나씩 준다: Claude Code 는 지시의 첫 줄 `critic#<i> <k>회차`, Codex 는 `task_name` `critic_<i>_r<k>`. 지시 앞머리에 파일 쓰기 금지를 적는다.
   - Agent 도구나 `Plan` 유형을 띄울 수 없으면(Codex 는 하위 에이전트 기능이 꺼짐) 한 맥락이 좌석을 연기하지 않는다. 그 회차를 `INCONCLUSIVE` 로 기록하고 멈춘다(ralph-qa 의 "띄울 수 없으면 흉내 내지 않는다" 와 같은 규칙).
   - 입력: 새 파일을 포함한 diff, `03-plan.md`, 수용 기준, 시험 출력 원문, 그리고 `now` 가 따옴표로 준 판정 기준의 말 그대로(회차마다 모든 좌석에 같은 말. 다른 판정 기준을 지어 더하지 않는다). diff 는 ralph-qa 의 외부 좌석 전송 4단계(`prepare` 의 `raw.md`)로, `<base>` 를 기준으로 만든다. `prepare` 는 `raw.md` 를 만드는 데만 쓴다. critic 좌석의 판정은 이 연쇄의 장부에 적으므로 ralph-qa 의 `verdicts` 와 `report` 는 부르지 않고, `prepare` 와 `cleanup` 이 내는 `next` 도 따르지 않는다. 회차의 판정을 기록한 뒤 `<d>` 를 `cleanup` 으로 지운다.
   - 출력 꼴을 고정한다: 단독 줄 `VERDICT: APPROVE` 나 `VERDICT: ITERATE`, 그 아래 번호 붙은 고칠 목록(번호 뒤에 `now` 의 말이 정한 표지 `[AC-<번호>]`, `[요청]`, `[동작]`, `[밖]` 하나). 꼴이 어긋나면 판정 줄만 한 번 다시 묻고, 그래도 어긋나면 그 좌석은 `ERROR` 다.
   - **한 회차에서 처음 반대한 답이 그 좌석의 그 회차 판정이다.** 같은 회차에 반박하거나 다시 확인하라고 보내지 않는다. 고친 뒤 다음 회차의 재판정으로만 풀린다.
   - 회차마다 고치기 전에 `build` 에 `note` 하나를 남긴다: `round`, `verdict.by: "critic"`, `verdict.seats` 는 좌석 `<agents>` 개, `verdict.blockers` 는 `critic#<i>: <내용>`. 합치기는 전원 승인이다. 모든 좌석이 `APPROVE` 면 `APPROVE`, 하나라도 `ITERATE` 면 `ITERATE` 다. 기록 스크립트가 좌석 수, id, 전원 승인을 검사하고 어긋나면 종료 2 로 거부한다. 좌석의 판정은 하위 에이전트의 답에서 읽어, 적은 값과 다르면 바꿔 적고 출력의 `seatNotes` 로 알린다. 답을 찾지 못해 거부하면 출력 끝의 `[지금 할 일]` 을 한다. 그 거부는 `build` 를 `stopped` 로 적을 까닭이 아니다. 답을 지어 파일로 만들지 않는다.
   - 답을 받으면 고치거나 이어 묻기 전에 그 회차를 먼저 기록한다. 그 뒤에는 새로 띄우지 않고 같은 에이전트에 이어 물어도 된다(Claude Code `SendMessage`, 첫 줄은 `critic#<i> <k>회차`. Codex `followup_task`). Codex 에서 기록하기 전에 이어 물어 받은 답은 앞 회차의 답으로 세어 다음 회차에 쓰지 못한다.
   - `ITERATE` 면 고친 뒤 같은 좌석 id 로 다시 띄운다. 명세가 정하지 않은 모양을 정했으면 고치기 전에 `now` 의 정하는 규칙대로 `02-spec.md` 에 먼저 적는다. `[밖]`(요청과 수용 기준 밖)은 고치지 않는다. 장부가 사람이 볼 것에 넣는다. `<max>` 회차를 다 쓰면 스크립트가 다음 회차를 받지 않고 `now` 로 할 일 하나를 낸다(남은 반대가 모두 `[밖]` 이면 `done`, 아니면 `stopped`). 2회차부터는 그 좌석이 낸 앞 회차 목록을 주고 항목마다 해소 여부를 판정하게 한다. 사실과 다른 지적은 고치지 않고, 확인한 명령과 그 출력을 목록과 함께 준다. 해소됐는지는 그 좌석이 정한다.
   - 다시 띄울 수 없는 좌석(좌석 상실)은 좌석 `verdict: "ERROR"` 로 남기고 그 회차 판정은 `INCONCLUSIVE` 다.
6. 게이트
   - 마지막 critic 회차의 좌석 `<agents>` 개가 모두 `APPROVE`, 또는 `<max>` 회차째에 남은 반대가 모두 `[밖]`(두 런타임).
   - Claude Code 는 모든 PRD 이야기 통과도 함께 본다. Codex 는 계획의 모든 단계와 수용 기준이 시험 출력으로 확인되는지도 함께 본다.
   - critic 좌석 루프가 `INCONCLUSIVE` 이거나 `<max>` 회 안에 전원 승인하지 않으면 멈추고 보고한다(남은 반대가 모두 `[밖]` 이면 멈추지 않음).
   - 같은 문제가 3회 되풀이되거나 자격 증명, 외부 의존이 막으면 멈추고 보고한다. 부서진 구현으로 6단계를 돌리지 않는다.

## 6. OS 시험과 합의 검증

ralph-qa 의 검토자는 시험을 직접 돌리지 않는다. 이 머신의 게이트는 실행기(`gate-evidence.mjs run`)가 돌려 `observed` 기록으로 남기고, 박스 시험은 박스 실행기가 돌린다. 검토자는 그 기록과 출력을 대조한다. 회차 `<k>` 는 1을 시작할 때 `show` 의 `qa.maxRound` 다음 번호로 한 번 정하고, 그 회차가 끝날 때까지 바꾸지 않는다.

1. 이번 변경의 새 파일을 스테이징한다(`git add -- <파일>...`, 커밋은 하지 않음). 박스로 보내는 트리는 추적 파일만 담는다. 스테이징할 목록을 먼저 보인다.
   - `.omc/`, `.omx/` 아래, `.env` 류, 키와 자격 증명 파일은 넣지 않는다.
   - 넣을 텍스트 파일은 `<scan>` 으로 검사한다. 걸린 파일은 넣지 않고 사용자에게 알린다. 그 파일이 필요한 시험은 박스에서 미검증이다.
2. 이 머신의 로컬 게이트를 실행기로 돌린다. 게이트마다 `node "<rq>/gate-evidence.mjs" run --dir "<g>" --id <게이트> --cmd "<명령>" --timeout <초> --iter <k> --cwd "<저장소>"` 를 하나씩 돌린다(게이트 하나에 명령 하나). 반복 번호는 회차 `<k>` 다.
   - 이어서 `node "<S>/references/chain-ledger.mjs" gates "<run>" --file "<g>/evidence.md" --round <k>` 로 기록한다. 고친 뒤 다시 돌린 반복도 그 번호로 기록한다. 반복 `<k>` 의 `observed` 기록만 `tests`(`where: "local:<게이트>"`)로 옮기고, 보기 `<run>/qa/local-r<k>.md` 를 만든다.
   - `status` 는 기록의 판정에서 온다. `pass` 는 통과, `fail` 과 `timeout` 은 실패, `misleading` 과 출력 파일 sha256 불일치는 미검증이다. 기준선과 같은 실패는 실패로 두고 `note` 에 적힌다.
   - `reported`(모델이 적은 결과)는 받지 않는다. 시험 결과를 손으로 `tests` 에 적지 않는다.
   - `<g>` 가 없으면(로그아웃이나 재부팅으로 `$XDG_RUNTIME_DIR` 가 비워짐, 지워짐, 이 판보다 먼저 `seat-run.mjs init` 으로 만든 `ralph-qa.*` 폴더가 하루 규칙으로 정리됨) `gate-evidence.mjs init` 으로 새로 만들고 반복 0 없이 돈다. 그러면 기존 실패도 이번 변경의 실패로 셈해진다. 그 사실을 `checklist` 에 넣고 `05-baseline.md` 를 검토 입력에 넣는다.
3. 박스에서 같은 시험을 돌린다. 고른 박스마다 `--box <이름>` 을 붙인다. 오래 도는 명령으로 돌리고, 끝난 뒤에 기록한다.

   ```bash
   node "<boxes>" run --ref worktree --out "<run>/boxes/r<k>" --box <이름> --box <이름> --node-test > "<run>/boxes/r<k>.json"
   node "<S>/references/chain-ledger.mjs" boxes "<run>" --file "<run>/boxes/r<k>.json" --round <k>
   ```

   - `--node-test` 는 시험 파일이 모두 `*.test.mjs` 인 node:test 프로젝트에만 쓴다. 그 밖은 `--cmd "<시험 명령>"` 이고, node:test 면 `--test-reporter=tap` 을 붙인다. TAP 이 아니면 시험 수와 "시험 0건" 이 남지 않는다. 그때는 기록하기 전에 로그(`<run>/boxes/r<k>/<이름>.log`)로 시험이 실제로 돌았는지 확인한다. 확인하지 못한 박스는 기록 명령에 `--unverified <이름,...> --why "<이유>"` 를 붙여 처음부터 미검증으로 기록한다.
   - OS 마다 명령이 다르면 `--box` 로 나눠 돌리고 `r<k>-<이름>.json` 으로 받는다. 파일마다 `boxes` 기록을 남긴다. Windows 박스는 `.cmd` 안에서 돈다.
   - 박스 실행의 종료 코드가 0, 1, 130, 143 이면 기록한다. 2 면 stdout 이 비어 있으니 stderr 를 보고 명령을 고쳐 다시 돌린다.
   - 결과의 `untracked` 가 0 이 아니고 그 파일이 시험에 필요하면 1부터 다시 한다.
   - 기록 스크립트가 박스 결과를 통과, 실패, 미검증으로 바꾼다. 명령 없음(127, 9009), 트리 진입 실패(97), 시험 0건, 접속 실패, 중단은 미검증이다.
   - 박스는 의존성을 설치하지 않는다. 필요하면 계획이 정한 설치 명령을 `--cmd` 앞에 넣는다(`npm ci && ...`). 그래도 못 돌면 미검증이다.
   - `--cmd` 에 비밀값을 넣지 않는다. 명령은 결과 JSON 과 검토 입력에 그대로 남는다.
   - 0단계에서 접속된 박스가 0대였으면 이 3을 하지 않는다.
   - 한 OS 에서만 실패하면 원인을 나눈다. 제품 결함은 고치고, 시험이 실행 환경을 잘못 가정한 것도 고친다.
   - `--boxes=none` 이면 이 3을 건너뛴다.
4. ralph-qa 를 `--lens=both --gates=<계획의 로컬 게이트> --agents=<agents> --max=<max>` 로 부른다. 외부 좌석은 3단계에서 고른 모델을 값으로 넘긴다.
   - 입력: 요청 원문, `02-spec.md` 의 수용 기준과 사용자 답변 원문, `03-plan.md`, 승인된 목업과 기대 출력, 3의 박스 JSON 과 실패한 박스의 로그 발췌, `05-baseline.md`. diff 의 기준은 `<base>` 다
   - 저자가 쓴 글(`02-spec.md` 의 가정과 수용 기준, `03-plan.md`, `05-baseline.md`)은 ralph-qa 의 `spec.md` 에 `file`, `review`, `gate` 줄로 넣지 않는다. 이 규칙은 구현한 diff 를 검토하는 6단계의 것이다(3단계에서는 `03-plan.md` 가 검토 대상이라 `review` 줄로 넣음). 넣으면 `raw.md` 에 실려 출처-독립 좌석이 읽는다. 이 글의 경로는 `prepare` 의 `--author-file '<경로>'` 로만 주고, 판정에 필요한 항목은 `short.md` 의 `수용 기준:` 에 적는다
   - 출처-독립 좌석에는 요청 원문과 `02-spec.md` 의 사용자 답변을 문장 그대로 `short.md` 의 `사용자 요청:` 아래에 옮겨 주고, 그 파일의 경로는 주지 않는다. 저장소의 기준 파일과 실행기의 게이트 출력은 그대로 준다
   - `raw.md` 에 저자가 쓴 글이 들어간 회차는 독립성 축의 프레이밍을 `✅` 로 적지 않는다(`report` 에 `--framing-broken '<까닭>'`). 그 까닭을 회차 보고, `verdict.note`, 최종 보고에 적는다
   - 게이트 증거: 게이트 기록 폴더 `<g>`(반복 0 기준선과 반복 `<k>` 의 `observed` 기록), 게이트마다 명령과 시간 제한, 반복 번호는 회차 `<k>` 라는 말. `<k>` 는 게이트 기록의 번호다. `verdicts --iter` 는 그 ralph-qa 실행에서 1부터 센다. `report` 에는 `--gates '<g>' --cleaned '게이트 기록 폴더는 호출자가 지움(<g>)'` 을 준다. `<g>` 는 게이트 기록 전용이라 ralph-qa 가 지우지 않는다(9단계에서 지움). 외부 좌석 페이로드는 ralph-qa 가 따로 만든 폴더로 보낸다
   - `short.md` 의 `수용 기준:` 에 "사용자가 요청의 글대로 칠 만한 다른 모양 두세 가지를 실제로 돌려 보면(임시 데이터 폴더나 임시 HOME) 받거나 오류로 거절하고, 말없이 다른 뜻으로 저장하거나 버리지 않음. 기준의 차례는 사용자 요청, 수용 기준, 계획의 원칙이고, 요청과 수용 기준이 정하지 않은 모양과 고치면 수용 기준을 어기게 되는 지적은 참고. 02-spec.md 의 수용 기준과 요청 밖에서 정한 것 절이 정한 모양은 정한 대로 되면 충족이고, 이 변경의 옵션이나 인자를 쓰려던 것으로 보이지 않는 입력은 전과 같으면 충족" 을 한 줄 넣는다. 이것은 좌석이 직접 돌린다
   - 박스 JSON 은 기존대로 입력이다(박스 실행기가 만든 기록). 게이트 연언항에는 넣지 않는다
   - 3단계와 같이 `prepare` 에 `--adversarial` 을 준다
   - 회차마다 `note` 로 기록하고, 끝나면 3단계와 같이 `<v>` 를 지우기 전에 `--stage qa --round <k> --report "<v>/report.md"` 로 보고 원문을 넣는다. `verdict.note` 에는 종결어 전체와 판정 줄, 게이트 블록의 `연언항` 줄을 쓴다. 종결어가 `ITERATE(한도 소진, 원인 gate)` 면 `result` 는 `ITERATE` 이고 `원인 gate` 는 `note` 에 남는다.
   - `ITERATE` 면 고친 뒤 1부터 3까지 다시 하고(새 `<k>`), 같은 실행에서 다시 판정받는다. 끈끈한 반대는 그 검토자의 재판정으로만 풀린다.
5. 게이트: ralph-qa 판정이 `APPROVE`. `INCONCLUSIVE` 나 한도 소진이면 멈추고 보고한다. 계획의 대상 OS 가운데 확인하지 못한 OS 는 `checklist` 에 하나씩 넣는다.

## 7. 시각 검토

사람이 볼 곳을 줄이는 단계다. 기계로 판정할 수 있는 것을 먼저 판정하고, 그다음 독립 에이전트가 화면을 판정한다. 둘 다 못 한 것만 사람에게 남긴다.

1. 기계 대조: 계획이 정한 방법으로 실제 출력을 `<run>/actual/<이름>.<확장자>` 에 만든다.
   - 임시 데이터 폴더나 임시 HOME 에서 만든다. 사용자의 실제 데이터에 쓰지 않는다.
   - 색을 끈다(`NO_COLOR=1`). 종료 코드도 대조 대상이다.
   - 이름은 `mock/expected/` 의 파일과 같게 한다. 대조와 기록은 아래 명령이 한다. JSON 은 파싱해 깊게 비교하고, 텍스트는 바이트로 비교하며(줄 끝 포함), `.ignore.json`(칸 이름의 배열)에 적힌 칸은 뺀다. 기대 파일이 없으면(문서, 그림) 돌리지 않는다. 맞추려고 기대 파일을 바꾸지 않는다(4단계 끝의 규칙).
   - 결과는 `visual/compare-r<k>.md`(파일마다 `same <이름>` 이나 `DIFF <이름> (까닭)`)와 `compare:<케이스>` 시험 기록으로 남는다. 손으로 쓰거나 다른 스크립트로 만든 대조 결과는 기록하지 않는다. `DIFF` 가 나오면 아래 4의 결함으로 다룬다

     ```bash
     node "<S>/references/chain-ledger.mjs" compare "<run>"
     ```
2. 캡처: 목업 보기와 실제 결과를 같은 크기로 찍는다. CLI 와 라이브러리는 먼저 `node "<S>/references/chain-ledger.mjs" frame "<run>"` 을 돌린다. 목업 쪽에서 기대 출력의 글을 1에서 `<run>/actual/` 에 저장한 실제 출력으로 바꿔 `<run>/actual/<view>.html` 을 만든다. 손으로 만들지 않는다. `now` 가 목업을 고치라고 하지 않으면 `notShown` 은 어느 쪽에도 보이지 않는 출력이라 1의 대조로만 본다. 앱 서버가 필요하면 시험 데이터와 임시 HOME 으로(실제 `.env`, 실제 DB 없이) 오래 도는 명령으로 띄우고, 캡처가 끝나면 그 작업을 멈춘다.

   ```bash
   node "<S>/references/capture.mjs" --out "<run>/visual" --viewport 1280x800 --full mock-<view>="<run>/mock/<view>.html" actual-<view>="<실제 URL 또는 파일>"
   ```

   - `--full` 은 창 높이가 아니라 페이지 전체를 찍는다. CLI 출력, 문서, 창보다 긴 보기는 늘 `--full` 로 찍는다. 화면 크기가 판정 대상인 웹 보기만 `--full` 없이 찍는다. 목업과 실제는 같은 옵션으로 찍는다. 옵션은 `capture.mjs --help` 로 본다.

   - 종료 코드 3 은 Playwright 나 브라우저가 없다는 뜻이다. 기계 대조만 남기고, 보기마다 `visual` 에 `verdict: "unverified"` 와 사유를 적는다.
   - 프로젝트 자신의 Playwright 를 쓰려면 `--playwright-from-project` 를 준다. 그 프로젝트의 코드를 실행하므로 사용자 저장소일 때만 쓴다.
   - URL 은 loopback(`localhost`, `127.0.0.1`, `[::1]`)만 찍는다. 다른 주소는 사용자가 그 주소를 지정했을 때만 `--allow-remote` 로 찍는다.
   - `--skip=mock` 이면 비교할 목업이 없다. 실제 화면만 찍어 보고서에 싣고, 보기마다 `visual` 에 `verdict: "unverified"` 와 "목업 없음" 을 적어 `checklist` 에 넣는다.
3. 시각 판정: 구현에 관여하지 않은 새 판정자 `judge#1`..`judge#<agents>` 에게 맡긴다(런타임 대응 표, 5단계 5와 같은 방법). 지시 앞머리에 파일 쓰기 금지를 적는다. Codex 는 PNG 를 `view_image` 로 연다.
   - 비용 완화: 판정자 한 명에게 그 회차의 모든 보기를 한 번에 준다. 회차마다 에이전트는 `<agents>` 개이고, 보기 수만큼 늘지 않는다.
   - 입력: 보기마다 목업 PNG 와 실제 PNG, 그 보기의 수용 기준
   - 출력: 판정자마다, 보기마다 JSON 한 줄. `{"name": "<보기 이름>", "score": 0~100, "verdict": "pass|revise|fail", "differences": [...]}`. 지시에 `name` 은 판정자 번호가 아니라 보기 이름이라고 적고, 보기 이름을 그대로 넣어 준다
   - 판정은 점수로 한다. 90점 이상이 통과다. `verdict` 와 점수가 어긋나면 점수를 따른다. 다만 아래의 잘림 때문에 낸 `revise` 는 점수와 관계없이 `revise` 다.
   - 합치기는 전원 승인이다. 모든 판정자가 90점 이상이면 그 보기는 `pass` 이고, `score` 는 판정자 점수의 최솟값이다. 잘림 `revise` 가 하나라도 있으면 아래 잘림 규칙을 따른다. `name` 만 틀리고 점수와 판정이 온전한 답은 어느 보기의 것인지 분명하면(보기가 하나이거나, 이름이 맞는 줄을 빼고 줄과 보기가 하나씩 남음) 다시 시키지 않고 그 보기의 답으로 받는다. 점수나 판정은 지어 채우지 않는다. 그 밖에 응답 꼴이 어긋난 판정자는 `unverified` 이고 그 보기는 통과가 아니다.
   - 판정자마다 `visual` 의 `judges` 에 `{id, score, verdict}` 를 남긴다. `verdict` 는 점수 규칙을 적용한 뒤의 판정이다. 기록 스크립트가 `pass` 인 보기의 판정자 수, id, 점수, 최솟값을 검사한다.
   - 판정자를 띄울 수 없으면 보기마다 `verdict: "unverified"` 와 사유를 적고 `checklist` 에 넣는다. 통과로 적지 않는다.
   - 판정자 지시에 "잘려서 보이지 않는 수용 기준이 있으면 점수와 관계없이 `revise` 로 하고 `differences` 에 무엇이 잘렸는지 적는다" 를 넣는다. 그런 보기는 `--full` 로 한 번 다시 찍어 다시 판정받는다. 이미 `--full` 로 찍었으면 다시 찍지 않고 바로 아래처럼 미검증으로 적는다. 다시 찍어도 잘리면 `visual` 에 `verdict: "unverified"` 로 적고 `checklist` 에 넣는다. 보이지 않는 것을 통과로 적지 않는다. 잘림만으로 낸 `revise` 는 아래 4의 결함 순환에 넣지 않고, 보이는 부분에 결함이 따로 있으면 그 몫은 4로 보낸다.
   - `visual` 에 기록한다: `mock` 은 `visual/mock-<view>.png`, `actual` 은 `visual/actual-<view>.png`.
4. 90점 미만이면(잘림만으로 낸 경우는 빼고) 연쇄가 차이를 나눈다.
   - 결함: 고친 뒤 `qa` 에 `started` 를 다시 기록하고 6단계의 1부터 4를 바뀐 부분에 대해 다시 한다(새 `<k>`). 6단계의 ralph-qa 실행은 끝났으니 새 실행을 열고, 앞 판정 기록과 바뀐 부분을 입력에 넣는다. `APPROVE` 면 `qa` 에 `done` 을 기록하고 7단계로 돌아와 다시 찍고 다시 판정한다. 압축되더라도 `show` 의 `current` 가 `qa` 라 끝나지 않은 재검증이 보인다. 이 순환은 3회까지다.
   - 의도한 차이(목업 뒤에 합의한 변경): `intended: true` 로 적고 `checklist` 에 "의도한 차이 확인" 을 넣는다. `intended` 는 연쇄가 정한다.
   - 3회 뒤에도 남으면 `checklist` 에 넣고 다음 단계로 간다. 통과로 적지 않는다.
5. 찍지 못한 화면 상태는 `checklist` 에 넣는다.
6. `visual` 의 `done` 출력에 있는 `expectedChanged` 는 승인 뒤 바뀐 기대 파일, `mocksChanged` 는 승인 뒤 바뀐 목업이다. 비어 있지 않으면 파일과 까닭을 `checklist` 로 기록한다. 보고서와 최종 보고의 "사람이 볼 것" 에는 스크립트가 올린다.
7. 게이트: 기계 대조와 시각 판정이 모두 끝났다. 사람이 볼 것은 취향, 의도한 차이, 미검증뿐이다.

## 8. 과정 시각화

```bash
node "<S>/references/chain-report.mjs" "<run>"
```

- `<run>/index.html` 을 만든다. 외부 자원 없는 단일 파일이고, 모든 글을 escape 하며 실행 폴더 밖으로 링크하지 않는다.
- 내용: 사람이 볼 것(맨 위), 단계별 상태와 걸린 시간, 검토 판정과 검토자별 판정, 이 머신과 박스의 시험 표, 목업과 실제를 나란히 놓은 시각 검토, 산출물, 전체 기록.
- 단계 하나가 끝날 때마다 다시 만들어도 된다. 9단계 전에는 반드시 다시 만든다.

## 9. 결과 공유

1. 미리보기 서버를 4단계와 같은 방법으로 loopback 으로 띄운다(이미 떠 있으면 주소만 나온다). 안내할 주소는 `PREVIEW` 주소 그대로다. 루트가 보고서(`index.html`)다. 같은 망 공개를 다시 원하면 5의 검사(텍스트 0건, PNG 사용자 확인)를 거친 뒤 4단계 규칙대로 연다(사설 IP 하나, 다 보면 `--stop`).
2. 서버는 사용자가 볼 수 있게 남겨 둔다. 끄는 명령과 다시 띄우는 명령은 최종 보고에 들어간다(서버는 마지막 요청 뒤 12시간에 스스로 꺼지고, Codex 는 세션을 닫으면 끝날 수 있음). 앱 서버처럼 연쇄가 띄운 다른 작업은 모두 멈춘다. 게이트 기록 폴더는 `node "<rq>/gate-evidence.mjs" cleanup --dir "<g>"` 로 지운다(이 판보다 먼저 만든 `ralph-qa.*` 이름의 `<g>` 는 `node "<rq>/seat-run.mjs" cleanup --dir "<g>"`). 기록의 보기는 `qa/local-r<k>.md` 에 남아 있다.
3. 폴더를 지운 뒤 `share` 의 끝을 기록한다.
4. 아래 최종 보고의 명령을 돌려(보고서도 이때 마지막으로 다시 만들어짐) 그 글을 마지막 답으로 보낸다. 글의 마지막 줄이 공유 선택지다. 기본은 로컬만이고, 사용자가 고를 때만 실행한다.
   - 대화 기록 HTML: Claude Code 에서만 `banker:lineage`(Codex 기록은 읽지 못함). 비용이 크다
   - 커밋 메시지와 PR 본문 초안 파일을 실행 폴더에 만들기
   - 커밋, push, PR 생성, 외부 게시: 사용자가 명시적으로 요청할 때만
5. 밖으로 나가는 파일은 보내기 전에 하나씩 `node "<scan>" "<파일>"` 로 비밀처럼 보이는 문자열을 찾는다. 출력 JSON 의 `count` 가 0 이고 종료 코드가 0 일 때만 내보낸다. 이미지(캡처 PNG)는 이 검사로 볼 수 없으니, 화면에 비밀이 찍히지 않았는지 사용자에게 확인받는다.

## 최종 보고

```bash
node "<S>/references/chain-final.mjs" "<run>"
```

- 이 명령이 기록에서 최종 보고를 완성해 낸다: `headline` 과 사람이 볼 것의 수, 단계 표, 3단계와 6단계의 ralph-qa 선언 블록(마지막 회차의 좌석, 게이트 블록, 판정 줄, 반복 수. 앞 회차의 좌석과 전문은 그 옆에 적힌 파일에 있음), 시험 표, 사람이 볼 것, 미검증과 남은 일, 바꾼 것, 보고서 주소와 서버를 끄는 명령, 다음 선택지. 기록에 없는 것은 "기록 없음" 으로 적는다.
- **`[보낼 글]` 과 `[보낼 글 끝]` 사이를 글자 그대로 마지막 답으로 보낸다.** 줄이거나 다시 쓰거나 덧붙이지 않는다. 손으로 쓴 요약은 이 스킬의 최종 보고가 아니다. 출력이 잘렸으면 `<run>/final.md` 를 끝까지 읽는다. 값(해시, 경로, 좌석 판정)을 기억으로 적지 않는다. 두 런타임 모두 Stop 훅이 답을 `final.md` 와 줄마다 견주어, 다른 줄이 있으면 그 줄을 보이고 한 번 돌려보낸다. 그때는 글 전체를 다시 보낸다.
- 출력이 `[다음 차례]` 로 시작하면 끝나지 않은 단계가 있다. 그 일을 먼저 한다.
- 종료 1 로 `아직 보내지 않음` 이 나오면 ralph 나 ralplan 이 켜져 있거나(그대로 답을 내면 OMC 의 Stop 훅이 막는다) 게이트 기록 폴더가 남아 있다. 출력에 적힌 호출을 그대로 부르고, 같은 턴에서 이 명령을 다시 돌린다. 세 번째에는 이 명령이 모드를 스스로 끄고 글을 낸다(폴더는 "남아 있음" 으로 적음).
- 보낸 뒤에 Stop 훅, 알림, 예약이 다시 부르면 시킨 일만 하고, 같은 명령을 다시 돌려 나온 글 전체를 마지막 답으로 다시 보낸다.
- 스크립트는 기록에 있는 것만 안다. 기록만 한 비차단 지적처럼 사용자가 알아야 하는데 아직 기록에 없는 것은 `share` 의 끝을 기록할 때 `checklist` 로 넣는다. 보내기 전에 빠진 것을 알았으면 글에 덧붙이지 않고 `note` 의 `checklist` 로 넣은 뒤 다시 돌린다.
- 선언 블록은 `--report` 로 넣은 원문에서 옮겨진다. 긴 해시는 앞 12자만 나온다. 원문의 `게이트(관측)` 부터 `연언항` 까지는 마지막 `gate` 가 낸 글(`<g>/gate-block.md`)이라 줄이거나 다시 쓰지 않는다. 반복 수는 `반복: <돈 횟수>/<--max, 주지 않았으면 5>` 다.

## 이어 하기

압축(compaction)이나 중단 뒤에는 다음 순서로 잇는다.

1. 이 스킬을 다시 부른다: `--run=<실행 폴더> --from=<단계>`(Claude Code `Skill("banker:ultra-chain")`, Codex `$banker-ultra-chain`, 플러그인 설치면 `$banker:ultra-chain`). 지시와 `<S>` 를 되찾기 위해서다. 실행 폴더는 이어 하기 메모나 압축 요약에서 찾는다.
2. `node "<S>/references/chain-ledger.mjs" show "<run>"` 로 `current`(다시 시작할 단계), `next`(그 단계에 남은 일), 단계별 `lastVerdict`(마지막 판정과 blocker), `maxRound` 를 본다. 맨 앞의 `now` 가 지금 할 일이다. 멈추거나 실패한 실행은 그 단계가 `current` 다. 원래 플래그는 `task.md` 첫 줄과 `preflight` 기록에 있다.
3. 끊길 때 돌던 작업(박스 시험, 검토 좌석, 서버)이 끝났는지 확인한다. 끝나지 않았으면 런타임 대응 표의 "하위 에이전트 기다리기" 와 "오래 도는 명령" 대로 끝날 때까지 기다리거나 멈춘다. 끊기기 전 실행의 늦은 판정은 쓰지 않는다.
4. 돌던 ralph-qa 실행은 되살리지 않는다. 좌석과 끈끈한 반대는 한 실행 안에서만 유지되기 때문이다.
   - 끊긴 실행을 `note` 로 `INCONCLUSIVE`(압축으로 좌석 상실)로 기록한다. 이 기록의 `verdict.blockers` 에 앞 판정의 blocker 를 좌석 id 와 함께 그대로 옮겨 적는다. 그래야 다시 압축돼도 `show` 의 `lastVerdict` 에서 되찾는다.
   - 새 실행을 한 번만 연다. 앞 실행의 `blockers` 는 낸 좌석과 함께 `AC-carry-1`, `AC-carry-2` 처럼 수용 기준에 넣는다. 저자의 "고쳤다" 는 그 수용 기준을 풀지 못한다. 새 실행의 판정으로만 풀린다.
   - 새 실행도 `INCONCLUSIVE` 면 멈추고, 새로 판정받을지 여기서 멈출지 묻는다.
   - 끊긴 5단계 critic 좌석 루프와 7단계 판정도 되살리지 않는다. 같은 방법으로 앞 실행을 `INCONCLUSIVE`(압축으로 좌석 상실)로 기록하고, 앞 회차 blocker 를 좌석 id 와 함께 `AC-carry-n` 으로 이월해 새 좌석 루프나 새 판정을 연다.
   - 검토자 수는 `show` 의 `agents` 다. 이어 하기에서 받은 다른 `--agents` 는 쓰지 않고 그 사실을 `checklist` 에 남긴다. 옛 실행 폴더(`agents` 가 `null`)는 3으로 이어 간다.
5. 회차는 `maxRound` 다음 번호로 이어 센다. 앞 회차 파일을 덮어쓰지 않는다. `--max` 는 남은 횟수만 쓴다.
6. 판정이 없는 회차(그 번호의 시험이나 박스 기록은 있는데 같은 번호의 판정 기록이 없음)는 새 번호로, 지금 트리로 시험부터 다시 한다.
7. 5단계에서 이을 때
   - `05-baseline.md` 는 다시 쓰지 않는다. 이미 바뀐 트리로 쓰면 이번 변경이 만든 실패가 기존 실패로 바뀐다. 반복 0 게이트 기록도 다시 돌리지 않는다. `<g>` 는 `05-baseline.md` 첫 줄에서 되찾는다.
   - 이 판보다 먼저 시작한 실행 폴더에는 기준선이 `05-baseline.txt` 로 있다. `05-baseline.md` 가 없으면 그 파일을 기준선으로 쓴다.
   - 같은 세션에서 ralph 가 아직 켜져 있으면 다시 부르지 않고 끝나기를 기다린다.
   - 새 세션에서 ralph 를 다시 부르거나 ralph 를 부르기 전에 코드를 고쳤으면 ralph 는 지금 트리로 기준선을 기록한다. 멈출 까닭이 아니다. 이 사실을 `build` 의 `note` 에 적고, 새 실패의 판정은 `05-baseline.md` 기준으로 한다.

## 플래그

| 플래그 | 효과 | 기본 |
|---|---|---|
| `--agents=N` | 모든 독립 판정의 검토자 수: 3단계와 6단계 ralph-qa 의 내부 좌석, 5단계 critic 좌석, 7단계 시각 판정자. 3 미만은 3으로 올리고 17 초과는 거부한다. 미지정 시 3이고 `run.json` 에 `agents: 3`, `agentsSource: "default"` 로 남는다. 비용: 5단계와 7단계는 회차마다 에이전트 N개를 띄우므로 `--agents=17` 이면 크게 는다 | 3 |
| `--codex`, `--gemini`, `--opencode` | ralph-qa 의 외부 좌석. 값이 있으면 그 모델 | 없음 |
| `--boxes=all\|none\|<이름,...>` | 6단계에 쓸 박스. 이름은 쉼표로 잇고, 명령에는 `--box <이름>` 으로 하나씩 붙인다 | all(등록되고 접속되는 것) |
| `--skip=<단계,...>` | `research`, `mock`, `visual` 만 건너뛸 수 있다. `skipped` 와 이유를 기록한다. `mock` 을 건너뛰면 사람 승인 없이 구현하고 `checklist` 에 남긴다. `visual` 을 건너뛰면 기계 대조도 하지 않고 `checklist` 에 남긴다 | 없음 |
| `--run=<폴더> --from=<단계>` | 그 실행 폴더에서 그 단계부터 이어 함 | 새 실행 |
| `--auto` | 사람에게 묻지 않는다. 사람이 보는 곳 표의 `--auto` 열대로 하고, 묻지 않고 지나간 것은 모두 `checklist` 에 남긴다 | 꺼짐 |
| `--max=N` | 3단계와 6단계 ralph-qa, 5단계 critic 좌석 루프(두 런타임)의 최대 회차 | 5 |

## 멈추는 조건

- 0단계: 세션 폴더가 저장소 루트가 아님, OMC 또는 OMX 점검 실패, 사용자가 진행을 거부, `--auto` 에서 커밋 안 한 변경이나 의존성 없음.
- 2단계: 진전 없이 2회, `--auto` 에서 보수적인 쪽이 없는 핵심 P.
- 3단계: ralplan 또는 대체 절차의 5회 무합의, ralph-qa `INCONCLUSIVE` 나 한도 소진.
- 4단계: 사용자가 `멈춤` 을 고름.
- 5단계: ralph 근본 차단, critic 좌석 루프가 `INCONCLUSIVE` 이거나 `<max>` 회 안에 5단계 6의 승인에 이르지 않음(두 런타임).
- 6단계: ralph-qa `INCONCLUSIVE` 나 한도 소진.
- 사용자가 멈추라고 하면 켜진 모드를 끄고(런타임 대응 표) `stopped` 와 이유를 기록한다.

조사 하나가 실패한 것(예: `lfm` 의 검사 미통과)은 여기에 들지 않는다. 못 한 조사로 적고 이어 간다. `--auto` 에서 단계가 남겨야 할 것을 남기지 않고 `stopped` 나 `failed` 를 적으면 기록 스크립트가 돌려보내니 출력의 `[지금 할 일]` 을 한다. 3, 5, 6단계의 검토에 회차가 남았을 때도 돌려보낸다. 이 턴에서 끝내지 못했다는 것은 멈출 까닭이 아니다. 검토자끼리 의견이 다른 것은 멈출 까닭이 아니다. 그래도 위의 조건이면 같은 명령을 다시 돌린다.

멈출 때는 `stopped` 나 `failed` 와 `reason` 을 기록하고, 최종 보고의 명령을 돌려(켜진 ralph 를 끄는 호출은 그 출력이 냄) 그 글을 마지막 답으로 보낸다(8단계 보고서도 이 명령이 만듦). 이때 `trace` 는 기록하지 않는다. 기록하면 멈춘 실행이 다시 진행 중으로 보인다. `--auto` 면 묻는 대신 이렇게 멈춘다. 끝내지 못한 단계는 통과로 적지 않는다.

STOPPED 뒤에는 한 줄 수정을 포함해 어떤 파일도 고치지 않는다. 사용자가 새로 지시할 때까지 보고만 한다. 이 스킬의 어떤 문구("한 줄 수정은 `ralph`" 안내 포함)도 멈춘 뒤의 수정을 허락하지 않는다. 8단계 보고서와 실행 기록 쓰기는 예외다.

## 함정

- ralph 의 자체 승인(`ralph-reviewer`)은 5단계 게이트가 아니다. 게이트는 ralph 뒤 critic 좌석 `<agents>` 개의 전원 승인이다.
- `build` 단계 판정의 `by` 는 `critic`, `ralph-reviewer` 둘뿐이다. 다른 값은 기록이 거부된다(종료 2). `run.json` 에 `agents` 가 없는 옛 실행은 검사하지 않는다.
- ralph-qa 의 검토자는 시험을 돌리지 않는다. 로컬 게이트는 실행기 기록, OS 는 박스 결과가 증거다. 박스 결과 없이 판정받으면 OS 검증이 빠진다.
- 반복 0 기준선을 구현 뒤 트리에서 돌리면 이번 변경이 만든 실패가 기준선 실패로 갈려 게이트가 통과한다. 반복 0 은 5단계 1에서만 돌린다.
- 박스 결과 JSON 은 실행이 끝날 때 한 번 써진다. 끝나기 전에 `chain-ledger.mjs boxes` 를 돌리면 빈 파일이라 실패한다.
- 출력을 거른 피드백 명령을 시험 게이트에 쓰면 성공 때 시험 수가 기록에 남지 않는다. 그 꼴은 ralph 의 피드백 명령에만 쓴다.
- `audit-mock` 은 목업 도구가 아니다. 코드의 가짜 데이터와 하드코딩을 찾는 감사 도구다.
- Codex 의 OMX 에는 `visual-verdict` 가 없다(폐기). 7단계 3의 판정 에이전트를 쓴다.
- `lineage` 는 Claude Code 기록만 읽는다. Codex 세션의 과정은 실행 기록과 8단계 보고서가 전부다.
- 실행 폴더가 git 에 무시되지 않으면 산출물이 커밋에 섞인다. `init` 결과의 `ignored`, `excluded`, `excludeError` 를 확인한다.
- Windows PowerShell 5.1 의 `>` 는 UTF-16 으로 쓴다. 기록 스크립트는 그 파일도 읽지만, 다른 도구로 읽을 파일은 `Out-File -Encoding utf8` 로 쓴다.
- 검토 diff 의 기준을 `HEAD` 로 두면, 기존 변경을 두고 진행한 실행에서 사용자의 무관한 변경이 검토(외부 좌석 포함)로 간다. 늘 `<base>` 를 쓴다.

## 지금

아직 실행 폴더가 없으면 다음 도구 호출은 "시작" 절의 `chain-ledger.mjs init` 한 줄이다. 있으면 마지막 기록 출력의 `now` 다.

ARGUMENTS: [--agents=N] [--codex[=<model>]] [--gemini[=<model>]] [--opencode[=<provider/model>]] [--boxes=all|none|<이름,...>] [--skip=<단계,...>] [--run=<실행 폴더> --from=<단계>] [--auto] [--max=N] <작업 설명>
