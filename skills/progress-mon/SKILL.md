---
name: progress-mon
description: "프로젝트 진척도를 6탭 웹 화면(진척도, 구현요건, workflow, 구성도, ADR, WBS)으로 로컬 서버(기본 127.0.0.1:30000)에 띄움. ADR 탭은 결정마다 최적화 로직, 확장 대응, 포기와 얻은 것과 프로젝트의 검증, 흐름, 증거를 확인 가능한 참조와 함께 보임. WBS 탭은 wbs-gen 과 같은 간트 차트(기간 2일 이내면 시간 열). 인자 없이 부르면 자료 폴더가 없을 때 init(코드를 읽어 6탭 자료를 쓰고 갱신 규칙 등록), 서버가 꺼져 있으면 start, 켜져 있으면 URL 보고. ADR, WBS 자료가 없는 옛 자료 폴더는 확인 뒤 그 단계를 먼저 함. `--static [<파일>]` 은 서버 대신 요청 시각 기준 스냅샷을 오프라인 단일 HTML(기본 자료 폴더의 `snapshots/`)로 만듦. 하위 명령 init, start, stop, status, export, static, item, note, stage, story, check. 'progress-mon'/'진척도 화면'/'진척도 서버'/'진행 현황 웹 화면' 시 사용. 세션 작업 목록 패널은 이 스킬 대신 progress(Claude Code `/banker:progress`, Codex `$banker-progress`)."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# progress-mon: 프로젝트 진척도 웹 화면

프로젝트의 진척도를 6탭 웹 화면으로 보인다. 서버는 Node 내장 모듈만 쓰고 기본으로 127.0.0.1 에만 바인드한다.
답변은 한글.

progress-mon skill body marker v1

| 탭 | 보이는 것 | 자료 |
|---|---|---|
| 진척도 | 단계, 스토리, 진행 중 에이전트, 기타 항목. 완료, 진행 중, 예정 순 | ultra-chain 실행 기록(`events.jsonl`), git log, 워크플로 journal, `items.json` |
| 구현요건 | 요구 원문, 기능 명세, 근거 AC, 담당 스토리, 구현 여부 | `req-spec.json`, `reqs.json` |
| workflow | 실행 흐름 그림, 분기, 외부 구성요소, 장면 대본 | `flow.json` |
| 구성도 | 영역, 구성요소, 연결, 범례, 장면 대본 | `arch.json` |
| ADR | 프로젝트 요약(검증, 흐름, 증거)과 결정마다 맥락, 선택지, 결론, 최적화 로직, 확장 대응, 포기와 얻은 것. 참조는 위치 글만 | `adr.json` |
| WBS | WBS 간트 차트(wbs-gen 의 HTML 과 같은 격자). 영업일 열과 주 머리글, 기간이 2일 이내면 모든 시간의 시간 열(`11:00`)과 날짜 머리글 | `wbs.json`(wbs-gen 의 계획 형식) |

- 없는 출처는 건너뛴다. 자료가 없는 탭은 "자료 없음" 과 스키마 문서 경로를 보인다
- 진척도, 구현요건 탭은 30초마다 자동 갱신(meta refresh). 다른 갱신 연결은 없다
- 스냅샷(`--static`, `export`)은 자동 갱신, 서버 요청, 외부 자원이 없는 단일 HTML 이다. 윗부분에 `스냅샷 <시각> 기준`
- ADR 탭은 서버가 `adr.json` 만 읽는다. 프로젝트의 `docs/adr/`, `docs/evidence/` 는 에이전트가 init 과 갱신 때 근거 출처로 읽고 참조로 가리킨다
- WBS 탭은 서버가 `wbs.json` 만 읽는다. 날짜는 에이전트가 계획, 기록, 커밋에서 옮겨 적는다(`references/wbs.md`). 자동 갱신하지 않는다

## 언제 쓰나

- 다른 프로젝트에서도 같은 6탭 진척도 화면을 띄우고 싶을 때
- 결정의 근거와 검증 증거를 타인이 확인할 수 있게 한 화면에 모으고 싶을 때(ADR 탭)
- 일정과 진척을 한 화면에서 간트 차트로 함께 보고 싶을 때(WBS 탭). XLSX 파일이 필요하면 wbs-gen 을 쓴다
- 단계, 스토리, 그 밖 작업의 진행을 에이전트가 세션마다 기록하게 하고 싶을 때
- 화면을 서버 없이 한 파일로 넘기거나 그 시점의 상태를 남겨야 할 때(`--static`)

## 쓰지 않을 때

- 지금 세션의 작업 목록만 보고 싶을 때. progress 를 쓴다(Claude Code `/banker:progress` 의 Claude Mods 패널, Codex `$banker-progress`)
- 공인 주소나 `0.0.0.0` 으로 화면을 열어야 할 때. 이 스킬은 거부한다

## 자리 표시

| 자리 | 뜻 |
|---|---|
| `<S>` | 이 스킬 디렉터리 절대경로(아래 런타임 표의 "스킬 디렉터리") |
| `<rt>` | `claude` 또는 `codex`(런타임 표의 `--runtime`) |
| `<data>` | 자료 폴더. Claude Code `.omc/progress-mon/`, Codex `.omx/progress-mon/` |

- 명령은 `node "<S>/scripts/progress-mon.mjs" <명령> --runtime <rt> [인자]` 꼴로 실행한다
- 프로젝트 루트는 작업 폴더의 `git rev-parse --show-toplevel`, 저장소가 아니면 작업 폴더. 다르면 `--project <dir>` 를 붙인다
- 셸 변수는 도구 호출 사이에 남지 않는다. 명령마다 실제 경로를 적는다
- `<S>` 는 프로젝트 스킬(`.claude/skills/progress-mon/`)이든 플러그인 안(`skills/progress-mon/`)이든 스킬을 불러온 위치다. 스크립트가 호출마다 자기 위치를 `<data>/state.json` 의 `skillDir` 에 맞춰 둔다

## 런타임 표

| 항목 | Claude Code | Codex |
|---|---|---|
| 스킬 디렉터리 | 스킬 맨 위 "Base directory for this skill:" 경로 | Codex 스킬 목록이 보이는 이 SKILL.md 경로(file)의 폴더. npm 설치는 `~/.codex/skills/banker-progress-mon/`(프로젝트 범위 설치면 `./.codex/skills/banker-progress-mon/`), 플러그인 설치(`codex plugin add`)는 `~/.codex/plugins/cache/<마켓플레이스>/banker/<판>/skills/progress-mon/`. 절대경로로 씀 |
| `--runtime` | `claude` | `codex` |
| 자료 폴더 | `.omc/progress-mon/` | `.omx/progress-mon/` |
| `--memory` | 자동 메모리 폴더를 알면 `auto-memory`, 아니면 `claude-md` | `agents-md` |
| `start`, `stop`, `status` | 바로 실행 | 명령 하나씩 `sandbox_permissions: "require_escalated"` 로 승인 요청 |
| `init` | 바로 실행 | git 제외 목록(`.git` 안) 쓰기 때문에 처음부터 승인 요청. 승인 없이 돌아 `알림: git 제외 목록에 추가하지 못함(EROFS)` 가 나오면 승인 요청으로 같은 `init` 을 한 번 더 실행(자료 파일은 그대로 두고 제외 줄만 더함). 승인을 못 받으면 절차는 이어 가고, 보고 끝에 `!` 를 붙인 같은 `init` 명령 줄을 보인다(제외 줄이 없으면 자료 폴더가 `git status` 에 보임) |
| `static` | 바로 실행 | 자료 폴더와 `<파일>` 이 작업 폴더 안이면 바로 실행. 어느 쪽이든 작업 폴더 밖이면 `sandbox_permissions: "require_escalated"` 로 승인 요청 |
| 서버 수명 | 세션과 무관하게 분리 실행 | 세션을 닫으면 서버가 꺼질 수 있음. 사용자 터미널 명령 안내(banker `ultra-chain` SKILL.md 의 "런타임 대응" 절 방식) |

- 사용자 터미널 안내 견본: `node "<스킬 디렉터리>/scripts/progress-mon.mjs" serve --runtime codex --project "<프로젝트>"`
- Codex 는 승인을 명령 하나씩 요청한다. `&&` 로 묶지 않는다
- Codex 샌드박스(workspace-write)의 쓰기 범위는 작업 폴더다. `.git` 은 작업 폴더 안이어도 읽기 전용이다. 작업 폴더가 프로젝트 루트 아래 하위 폴더면 `<data>` 가 그 밖이라 `<data>` 에 쓰는 명령(`init`, `check`, `item`, `note`, `stage`, `story`, `static`)이 `EROFS` 로 실패한다
  - 작업 폴더가 프로젝트 루트가 아니면 먼저 사용자에게 알리고, 그 명령들을 처음부터 하나씩 승인 요청으로 실행한다
  - 출력에 `알림: 쓰기가 막힘` 이 나오면 같은 명령 하나를 승인 요청으로 다시 실행한다
  - 승인이 거절되거나 승인 요청을 쓸 수 없으면(예: `codex exec`) 멈추고, 사용자가 Codex 입력란에서 `!` 를 붙여 그 명령을 직접 실행하도록 명령 줄을 그대로 보인다. 쓰기 범위를 넓히려고 `--add-dir` 에 설정 폴더를 넣으라고 안내하지 않는다
- Claude Code 의 자동 메모리 폴더: 세션 맥락에 자동 메모리 `MEMORY.md` 경로가 보이면 그 폴더. 보이지 않으면 모르는 것으로 보고 `claude-md` 를 쓴다

## 인자

| 인자 | 할 일 |
|---|---|
| 없음 | 아래 "인자 없는 호출" |
| `--static [<파일>]` | 아래 "스냅샷(`--static`)". 서버를 띄우지 않는다 |
| `--auto` | 인자 없는 호출과 같고 묻는 단계를 건너뜀(각 단계의 `--auto` 규칙). 스크립트에는 넘기지 않음 |
| 하위 명령 이름(`status` 등) | 그 하위 명령을 `--runtime <rt>` 와 함께 그대로 실행하고 출력을 보고. `init` 만은 아래 "init 절차" |

## 인자 없는 호출

1. `status` 를 실행한다
2. 첫 줄로 나눈다. 첫 줄이 표의 글과 맞으면 종료 코드가 달라 보여도 그 행을 따른다

   | 결과 | 할 일 |
   |---|---|
   | 종료 3, `꺼짐(자료 폴더 없음: ...)` | 아래 "init 절차" 를 끝까지. 마지막 단계가 `start` 와 URL 보고 |
   | 종료 3, `꺼짐(자료 폴더: ...)` | `start` 를 실행하고 출력의 URL 을 보고 |
   | 종료 0, `실행 중: <URL> (PID n)` | URL 과 `탭 자료:` 줄을 보고 |
   | 자료 폴더가 있고 `탭 자료:` 줄이 `ADR 없음` | 위 행의 일을 하기 전에 아래 "기존 프로젝트의 ADR 단계" 를 한다. `ADR 깨짐` 이면 하지 않고 깨짐을 보고(`check` 로 위치 확인) |
   | 자료 폴더가 있고 `탭 자료:` 줄이 `WBS 없음` 으로 끝남 | 위 행의 일을 하기 전에 아래 "기존 프로젝트의 WBS 단계" 를 한다. `WBS 없음(묻지 않음)` 이면 하지 않는다(`config.json` 의 `wbsAsk` 가 `false`). `WBS 없음(wbsAsk 값 오류)` 이면 WBS 단계를 묻지 않고, `config.json` 의 `wbsAsk` 를 `true` 나 `false`(따옴표 없는 JSON 참거짓)로 고치거나 지우라고 보고. `WBS 깨짐` 이면 하지 않고 깨짐을 보고(`check` 로 위치 확인) |
   | 자료 폴더가 있고 `갱신 규칙: 미등록(묻기)` 줄이 있음 | 위 행의 일을 하기 전에 아래 "스냅샷으로 만든 자료 폴더의 규칙 등록" 을 한다. `미등록(묻지 않음)` 이면 하지 않는다(`config.json` 의 `ruleAsk` 가 `false`). `미등록(ruleAsk 값 오류)` 이면 묻지 않고, `ruleAsk` 를 `true` 나 `false` 로 고치거나 지우라고 보고 |
   | 종료 1 또는 2 이고 첫 줄이 `꺼짐` 도 `실행 중` 도 아님 | 오류 줄을 그대로 보고하고 멈춤 |

3. `status` 의 표준 오류에 경고 줄(규칙 로드 한도, override 가려짐, `workflowDirs`)이 있으면 그대로 전한다
   - `WARN workflowDirs auto: 찾은 폴더 0` 은 이 프로젝트에서 Claude Code 워크플로를 돌린 적이 없으면 정상이다. 끄려면 `config.json` 의 `sources.workflowDirs` 를 `[]`(`references/config.md`)

### 기존 프로젝트의 ADR 단계

ADR 탭이 생기기 전 판으로 init 한 프로젝트는 `adr.json` 이 없고 메모리의 규칙 줄도 옛 판이다. 다음 인자 없는 호출에서 한 번 채운다.

1. 진행 전에 한 번 묻는다: "ADR 탭 자료가 없습니다. 코드와 문서를 읽어 `adr.json` 을 쓰고 메모리의 progress-mon 규칙 줄을 새 판으로 바꿀까요?"
   - Claude Code 는 AskUserQuestion, Codex 는 request_user_input 으로 묻는다. 질문 도구가 없으면 번호 붙인 평문 선택지로 묻고 답을 기다린다(선택지: 진행, 이번에는 건너뜀)
   - 사용자가 `--auto` 를 붙여 불렀거나(예 `/progress-mon --auto`, 스크립트에는 넘기지 않음) 다른 스킬이 자동 진행으로 불렀으면 묻지 않는다
   - 건너뜀이면 원래 표의 일만 한다
2. `<data>/state.json` 의 `memory`(`{kind, path}`)를 읽어 `init` 을 다시 실행한다. 다른 자료 파일은 이미 있으면 그대로 둔다
   - `auto-memory`: `init --runtime <rt> --memory auto-memory --memory-dir "<path 의 폴더>"`(`--memory-dir` 필수. `path` 는 `MEMORY.md` 경로라 그 폴더를 넘긴다)
   - `claude-md`, `agents-md`, `none`, `later`: `init --runtime <rt> --memory <kind>`
   - Codex 는 init 처럼 `sandbox_permissions: "require_escalated"` 로 승인 요청
3. 출력의 `규칙 줄 교체(백업 <경로>): <파일>` 줄을 사용자에게 알린다. 표식 줄(우리가 쓴 규칙 줄과 색인 줄)만 새 판으로 바꾸고 첫 원본을 그 백업에 남긴다. 사용자가 손으로 고친 표식 줄도 덮으므로 백업 경로를 함께 알린다
4. 아래 "init 절차" 의 8(ADR 단계), 10~12(check 반복과 정리 단계)만 한다
5. 원래 표의 일(`start` 와 URL 보고, 또는 URL 과 `탭 자료:` 보고)로 돌아간다

- `--memory none`, `--memory later` 로 init 한 프로젝트는 바꿀 규칙 줄이 없어 1, 4, 5 만 한다

### 기존 프로젝트의 WBS 단계

WBS 탭이 생기기 전 판으로 init 한 프로젝트는 `wbs.json` 이 없고 메모리의 규칙 줄도 옛 판이다. 다음 인자 없는 호출에서 한 번 채운다. 방법은 ADR 단계와 같다.

1. 진행 전에 한 번 묻는다: "WBS 탭 자료가 없습니다. 계획과 기록을 읽어 `wbs.json` 을 쓰고 메모리의 progress-mon 규칙 줄을 새 판으로 바꿀까요?"
   - Claude Code 는 AskUserQuestion, Codex 는 request_user_input 으로 묻는다. 질문 도구가 없으면 번호 붙인 평문 선택지로 묻고 답을 기다린다(선택지: 진행, 이번에는 건너뜀, 다시 묻지 않음)
   - `--auto` 로 불렀거나 다른 스킬이 자동 진행으로 불렀으면 묻지 않고 진행한다
   - `ADR 없음` 도 함께 보이면 두 단계를 한 질문으로 묻고, `init` 다시 실행은 한 번만 한다
   - 건너뜀이면 원래 표의 일만 한다. 다음 인자 없는 호출에서 다시 묻는다
   - 다시 묻지 않음이면 `<data>/config.json` 에 `"wbsAsk": false` 를 적고(`references/config.md`) 원래 표의 일만 한다. 그 뒤 `탭 자료:` 줄은 `WBS 없음(묻지 않음)` 이다. 다시 켜려면 그 키를 지우거나 `true`
2. ADR 단계의 2, 3 과 같이 `state.json` 의 `memory` 로 `init` 을 다시 실행하고 `규칙 줄 교체(백업 <경로>): <파일>` 줄과 백업 경로를 알린다
3. 아래 "init 절차" 의 9(WBS 단계), 10~12(check 반복과 정리 단계)만 한다. 이 단계에서는 `wbs.json` 줄만 고친다. 다른 탭의 FAIL 은 보고만 한다
4. 원래 표의 일로 돌아간다

- `--memory none`, `--memory later` 로 init 한 프로젝트는 2 를 하지 않는다
- 근거가 되는 날짜가 하나도 없으면 `wbs.json` 을 쓰지 않는다. 묻지 않고 `config.json` 에 `"wbsAsk": false` 를 적어 다음 호출부터 이 단계를 건너뛰게 하고, 화면은 "자료 없음" 으로 두며 그 까닭과 다시 켜는 법을 보고한다

### 스냅샷으로 만든 자료 폴더의 규칙 등록

`--static` 이 처음 만든 자료 폴더는 계속 갱신하지 않으므로 `init --memory later` 로 만들어 갱신 규칙이 없다. `status` 가 `갱신 규칙: 미등록(묻기)` 줄을 낸다. 다음 인자 없는 호출에서 한 번 묻는다.

1. 묻는다: "진척도 화면 자료는 스냅샷용으로 만들어져 갱신 규칙이 없습니다. 메모리에 progress-mon 갱신 규칙을 등록하고 계속 갱신할까요?"
   - Claude Code 는 AskUserQuestion, Codex 는 request_user_input 으로 묻는다. 질문 도구가 없으면 번호 붙인 평문 선택지로 묻고 답을 기다린다(선택지: 등록, 등록하지 않음(다시 묻지 않음))
   - `--auto` 로 불렀거나 다른 스킬이 자동 진행으로 불렀으면 묻지 않고 등록하지 않는다. 다음 인자 없는 호출에서 다시 묻는다
2. 등록이면 `init --runtime <rt> --memory <종류> [--memory-dir <자동 메모리 폴더>]` 를 실행한다(종류는 런타임 표의 `--memory`, Codex 는 승인 요청). 자료 파일은 그대로 두고 규칙만 등록하며 `state.json` 의 `memory` 가 그 종류로 바뀌어 갱신 규칙 줄이 사라진다. 출력은 "init 절차" 3 처럼 알린다. 출력 끝 `다음 할 일` 은 따르지 않는다
3. 등록하지 않음이면 `<data>/config.json` 에 `"ruleAsk": false` 를 적는다(`references/config.md`). 그 뒤 줄은 `갱신 규칙: 미등록(묻지 않음)` 이다. 다시 켜려면 그 키를 지우거나 `true`
4. 원래 표의 일로 돌아간다

- `ADR 없음` 이나 `WBS 없음` 행도 함께 해당하면 그 단계의 질문에 규칙 등록을 묶어 한 번에 묻는다. `init` 다시 실행은 한 번만: 등록이면 고른 종류(`--memory <종류>`)로, 등록하지 않음이면 `--memory later` 로 실행하고 `"ruleAsk": false` 를 적는다
- 이 줄은 `init --memory later` 로 만든 자료 폴더에만 나온다. 다른 종류(`claude-md`, `agents-md`, `auto-memory`, `none`)로 init 한 자료 폴더는 줄이 없고 묻지 않는다

## 스냅샷(`--static`)

`/progress-mon --static [<파일>]` 은 서버를 띄워 계속 갱신하는 대신 요청 시각 기준 스냅샷을 오프라인 단일 HTML 로 만든다. 사용자가 `--static` 을 준 것이 `static` 하위 명령을 만들라는 지시다.

1. `status` 를 실행한다. 서버 상태는 보기만 한다. 종료 1 또는 2 면 오류 줄을 그대로 보고하고 멈춤. 단 첫 줄이 `꺼짐` 이나 `실행 중` 이면 종료 코드가 달라 보여도 그 글을 따른다
2. 종료 3 과 `꺼짐(자료 폴더 없음: ...)`(자료 폴더 없음)
   1. `init --runtime <rt> --memory later [--title "<제목>"]` 를 실행하고 쓴 파일을 알린다(Codex 는 처음부터 승인 요청. 런타임 표의 `init` 행). 계속 갱신하지 않으므로 메모리 규칙을 등록하지 않는다. 나중에 인자 없이 부르면 그때 묻는다(위 "스냅샷으로 만든 자료 폴더의 규칙 등록")
   2. 아래 "init 절차" 의 4~14 를 한다(6탭 자료, check 반복과 정리, 진척도 기록). 15(`start`)는 하지 않는다
3. 자료 폴더가 있음(종료 0 이나 종료 3 과 `꺼짐(자료 폴더: ...)`)
   1. `check` 를 실행한다. FAIL 이 있으면 "init 절차" 10 처럼 FAIL 줄이 가리키는 자료 파일 칸만 고친다(최대 3회). 그래도 남으면 12 의 정리 단계를 한다
   2. 코드를 다시 읽어 자료를 갱신하지 않는다. git 기록, 세션 기록 같은 실시간 자료는 `static` 이 요청 시각에 새로 읽는다
   3. ADR, WBS 단계와 규칙 등록은 묻지 않는다. 자료가 없는 탭은 스냅샷에서 "자료 없음" 이다
4. `node "<S>/scripts/progress-mon.mjs" static --runtime <rt> [<파일>]` 을 실행한다(Codex 는 자료 폴더나 `<파일>` 이 작업 폴더 밖이면 승인 요청. 런타임 표 아래 샌드박스 규칙)
   - 기본 자리: `<data>/snapshots/progress-mon-<YYYYMMDD-HHmm>.html`. 시각은 프로젝트 현지 시간대(화면이 시각을 보이는 시간대)의 벽시계. 같은 분에 또 만들면 덮어쓰지 않고 `-2`, `-3` 을 붙인다. `snapshots/` 는 없으면 만든다
   - 사용자가 `<파일>` 을 주면 그 파일에 쓴다. 이름은 `.html` 이나 `.htm` 으로 끝나야 한다. 이미 있으면 덮어쓰지 않고 확장자 앞에 `-2`, `-3` 을 붙인 새 이름에 쓴다. 링크(끊어진 것 포함)는 따라가지 않는다
   - 자료 폴더가 없으면 종료 1(`init 먼저`). 2 를 먼저 한다
   - 쓰는 폴더는 처음 본 그 폴더로 고정하고 내용을 쓰기 전에 다시 대조한다. 그 사이 폴더나 위 폴더가 링크로 바뀌면 내용을 쓰지 않고 종료 1(`폴더가 바뀌어 쓰지 않음`). `snapshots` 의 실제 경로가 자료 폴더 밖이어도 종료 1
   - Windows 네트워크 경로(SMB 공유, 매핑 드라이브)는 폴더 고정을 확인할 수 없어 쓴 직후 대조로 대신한다. 그 사이 바꿔치기되면 내용이 잠깐 밖의 파일에 있다가 0 바이트로 잘리고 종료 1. 파일 ID 를 0 으로 주는 NAS 는 파일 정체(dev, ino) 대조를 건너뛰고 실제 경로와 링크 수만 본다
   - 모든 길에서 쓴 직후 한 번 더 대조한다. 쓰는 사이 하드 링크가 생기면 그 파일을 0 바이트로 자르고 종료 1
   - 종료 1 또는 2(예: `config.json 형식 오류`, `파일 이름은 .html 이나 .htm 으로 끝나야 함`, `snapshots 자리에 폴더가 아닌 것`, `폴더가 바뀌어 쓰지 않음`)면 오류 줄을 그대로 보고하고 멈춤. 이름 오류면 `.html` 로 끝나는 다른 이름을 묻는다
5. 보고: 출력의 `스냅샷: <절대 경로>`(번호가 붙었으면 그 실제 경로), `기준 시각: <시각>` 과 서버 없이 여는 오프라인 단일 파일(외부 자원, 자동 갱신 없음)이라는 것. 경로만 알리고 브라우저를 대신 열지 않는다

- `--static` 은 서버를 띄우지도 끄지도 않는다. 서버가 떠 있으면 그대로 두고, 화면 URL 은 보고하지 않는다
- `check` 의 남은 FAIL, WARN 과 정리 결과(`정리:` 줄)는 스냅샷 경로와 함께 보고한다

- `start` 출력: `시작함: <URL>`, 이미 떠 있으면 `이미 실행 중(재사용): <URL>`. 포트가 차 있으면 다음 빈 포트를 쓰고 알림 줄을 낸다
- `--port 0`(OS 선택)은 받지 않는다. 특정 포트를 피해야 하면 OS 가 고른 빈 포트를 먼저 얻어 `--port` 로 넘긴다(`references/config.md` 의 "포트와 주소")
- 인자가 있는 호출(`/progress-mon status` 등)은 그 하위 명령을 `--runtime <rt>` 와 함께 그대로 실행하고 출력을 보고한다. `init` 만은 아래 절차를, `--static` 은 위 "스냅샷(`--static`)" 을 따른다

## 하위 명령

| 명령 | 인자 | 동작 |
|---|---|---|
| `init` | `--memory claude-md\|agents-md\|auto-memory\|none\|later` `[--memory-dir <dir>] [--title <t>]` | 자료 폴더, `config.json`(있으면 그대로), 빈 `items.json`, `state.json` 생성. git 제외 목록에 자료 폴더 한 줄. 메모리 규칙 등록. `auto-memory` 는 `--memory-dir` 필수. `later` 는 등록하지 않고 `state.json` 에 남겨 다음 인자 없는 호출이 묻게 함(`--static` 의 첫 자료 폴더) |
| `start` | `[--port <n>] [--port-strict] [--host <사설 IPv4>]` | 서버를 분리 실행하고 URL 출력. 같은 프로젝트 서버가 떠 있으면 재사용. 동시에 부른 start 는 차례로 돌아 서버 하나를 같이 씀. `<n>` 은 1024~65535 |
| `stop` | 없음 | 상태 파일 PID 가 이 서버일 때만 끔 |
| `status` | 없음 | 실행 여부, URL, PID, 자료 폴더, 탭별 자료 유무(`탭 자료:` 줄, 꺼져 있어도 자료 폴더가 있으면 보임. 깨진 JSON 은 깨짐), `init --memory later` 자료 폴더면 다음 줄 `갱신 규칙: 미등록(묻기\|묻지 않음\|ruleAsk 값 오류)`, 시작 시각, 요청 수, 마지막 오류 시각. 서버를 띄운 뒤 `config.json` 의 `port`, `portStrict`, `hosts` 가 바뀌었으면 경고(그 셋만 `stop` 뒤 `start` 해야 적용, 나머지는 다음 응답에 반영) |
| `export` | `<file> [--now <ISO>]` | 6탭을 한 HTML 파일로. 외부 자원, 자동 갱신 없음, `file://` 에서 탭 전환. 윗부분에 `스냅샷 <시각> 기준`. `<file>` 은 `.html` 이나 `.htm` 으로 끝나야 함(아니면 종료 1). 있는 파일은 덮어쓰지 않고 확장자 앞에 `-2`, `-3`(상한 999)을 붙인 새 이름에 쓰며 링크(끊어진 것 포함)는 따라가지 않음. 예전 판은 덮어썼다. 출력 `내보냄: <실제 경로>`. 사용자가 지시할 때만 만든다 |
| `static` | `[<file>] [--now <ISO>]` | `export` 와 같은 단일 HTML 을 `<data>/snapshots/progress-mon-<YYYYMMDD-HHmm>.html`(현지 시각, 같은 분이면 `-2`, `-3`, 덮어쓰지 않음)에. `<file>` 을 주면 그 파일(`export` 와 같은 규칙: `.html`, `.htm` 만, 있으면 번호, 링크 안 따라감). 번호는 999 까지(넘으면 종료 1). 출력 `스냅샷: <실제 절대 경로>`, `기준 시각: <시각>`. 서버는 건드리지 않음. 사용자가 지시할 때만 만든다(`--static` 이 그 지시) |
| `item` | `--key <k> --status todo\|doing\|done --text <t> [--note <t>] [--issue <t>] [--at <ISO>] [--commit <hash>]` | 기타 항목. 같은 key 는 대체하고 시작 시각 유지(시작 시각은 `doing` 으로 기록할 때만). `--at` 은 지금 대신 그 시각으로 기록(시간대 필수). `--commit` 은 4~40자 16진 해시(commit Hash 칸에 앞 7자리). 빼면 있던 해시 유지 |
| `note` | `--key <k> [--note <t>] [--issue <t>]` | 단계(`stage:<id>`)나 스토리 행의 비고, 문제점. 빈 값은 그 칸을 지움 |
| `stage` | `--id <id> --status started\|done\|skipped\|failed\|stopped [--label <t>]` | 단계 상태 기록. 설정에 없는 id 는 새 단계 행 |
| `story` | `--id <id> (--status todo\|doing\|done \| --commit <hash>) [--name <t>]` | 스토리 상태나 완료 커밋 기록. 설정에 없는 id 는 새 스토리 행 |
| `check` | `[--adr-cleanup]` | 자료 파일 검사. `FAIL <파일> <json 경로> <이유>`, `WARN ...` 한 줄씩, `wbs.json` 은 wbs-gen 과 같은 계획 검사(`FAIL wbs.json <json 경로> <이유>`, 경고는 WARN). 끝에 `check: FAIL n, WARN m` 과 밀도 요약 `density <탭> ok\|low`, 마지막 줄 `adr 근거 없음 n칸, 미검증 n, 구현 못 함 n, 참조 없는 서술 n`(늘. 참조 없는 서술은 `refs` 에 확인된 참조가 0개인 `optimization`, `scaling` 칸 수로 규칙은 WARN 이지만 0 이 아니면 화면 배지가 빨강). 밀도 미달 줄 `WARN density <탭> <항목> <값>/<하한>[: <못 채운 대상>]`. `--adr-cleanup` 은 먼저 init 정리 단계를 `adr.json` 에 적용(참조 FAIL 은 `gap`, 스키마 FAIL 이 남으면 같은 폴더의 `adr.json.rejected-<YYYYMMDD-HHMMSS>` 로 옮김. 이름이 있으면 `-2` 부터 번호)하고 `정리:` 줄(옮긴 경로 포함)을 낸 뒤 검사. 끝에 화면 대조용 `adr-check.json`(check 집계와 `adr.json` sha256)을 쓴다(`references/adr.md`) |

- 공통 인자: `--runtime claude|codex`, `--project <dir>`, `--data <dir>`(자료 폴더 직접 지정)
- 종료 코드: 0 성공(이미 그 상태 포함), 1 거부나 사용법 오류나 `check` FAIL, 2 예기치 못한 오류, 3 `status` 꺼짐
- 자료 폴더가 없으면 `start`, `item`, `note`, `stage`, `story`, `static` 은 종료 1("init 먼저"). `status`, `check`, `export` 는 폴더를 만들지 않는다
- 내부용 `serve`: `start` 와 같은 인자로 서버를 앞에서 실행. Codex 사용자 터미널 안내와 디버그에만 쓴다
- 스키마와 규칙: `references/config.md`, `references/items.md`, `references/adr.md`, `references/wbs.md`

## init 절차

1. `--memory` 를 런타임 표대로 고른다
2. 실행: `node "<S>/scripts/progress-mon.mjs" init --runtime <rt> --memory <종류> [--memory-dir <자동 메모리 폴더>] [--title "<제목>"]`
3. 출력을 사용자에게 알린다
   - 쓴 파일과 줄 수: 자동 메모리는 파일 2개(`progress-mon.md`, `MEMORY.md` 색인 1줄), `CLAUDE.md` 는 1줄, Codex 는 3줄 블록
   - `--memory claude-md` 는 프로젝트 루트 `CLAUDE.md` 를 만들거나 고친다. 새로 만들었으면 `git status` 에 추적하지 않는 파일로 보인다. 커밋할지는 사용자가 정한다고 알린다
   - 출력에 `경고:` 줄(규칙 로드 한도, override 가려짐)이 있으면 그대로 전한다. Claude 면 `--memory claude-md` 로 다시 등록할지 묻고, Codex 면 프로젝트 지시 파일 정리(banker `cleansing-memory`)나 `config.toml` 의 `project_doc_max_bytes` 확인을 제안한다
   - 출력 끝 `다음 할 일` 3줄은 요약이다. 그 목록이 아니라 이 절차 4~15 를 모두 따른다(`inventory.json`, `config.json` 의 `title`, `shortName`, `stories`, 진척도 기록은 요약에 없어도 한다)
4. `<S>/references/authoring.md` 를 읽는다. 밀도 기준 표, 읽기 예산, 좋은 예가 거기 있다
5. 읽기 예산 안에서 코드를 읽고 `<data>/inventory.json` 을 쓴다(`references/inventory.md`)
6. `<data>/config.json` 의 `title`, `shortName`, `stories` 를 채운다. `shortName` 은 브라우저 탭 제목과 구성도 그림 이름에 쓰는 짧은 이름(기본은 폴더 이름). 스토리가 없으면 빈 목록(`references/config.md`)
7. `<data>/req-spec.json`, `reqs.json`, `flow.json`, `arch.json` 을 쓴다. 구조만 쓰고 좌표는 쓰지 않는다(자동 배치). 스토리가 없으면 명세마다 `state` 와 `note`(`references/req-spec.md`, `reqs.md`, `flow.md`, `arch.md`)
8. ADR 단계: `<data>/adr.json` 을 쓴다(`references/adr.md`). 두 층(프로젝트의 검증, 흐름, 증거와 결정마다 최적화 로직, 확장 대응, 포기와 얻은 것). 근거 출처를 이 순서로 읽는다
   1. 프로젝트의 `docs/adr/`(init-dir 규칙), `docs/evidence/`
   2. `.omc/plans/*.md`(Codex `.omx/plans/`)의 ADR 절과 RALPLAN-DR
   3. ultra-chain 실행 기록(`events.jsonl` 의 판정과 시험 기록)
   4. 커밋 기록(`git log`)과 시험 파일

   - 시험 결과는 실제로 돌린 명령의 출력만 참조한다. 출력 파일이 없으면 `cmd` 참조에 `output` 없이 두어 WARN 으로 드러낸다
   - 근거가 없는 항목은 지어내지 않는다. 결정의 3칸과 흐름은 `{ "gap": "<사유>" }`, 증거 없는 모듈은 `status: "unverified"` 와 `why`, 증명 없는 기능은 `notImplemented`(구현됨, 검증됨 주장에 증거가 없으면 FAIL)
   - `docs/adr/*.md` 가 있으면 결정마다 그 문서를 `sources` 로 가리킨다(가리키지 않는 문서는 WARN)
9. WBS 단계: `<data>/wbs.json` 을 쓴다(`references/wbs.md`). 형식은 wbs-gen 의 계획(`plan.json`)과 같다. 날짜를 이 순서로 찾는다
   1. `config.json` 의 `stories`, `stages` 와 진척도 기록(`items.json` 의 시작, 완료 시각)
   2. `.omc/plans/*.md`(Codex `.omx/plans/`)의 일정과 마감
   3. ultra-chain 실행 기록(`events.jsonl` 의 단계 시작, 끝 시각)
   4. 커밋 기록(`git log` 의 커밋 시각)

   - 날짜를 지어내지 않는다. 근거가 없는 작업은 `pending` 칸에 기다리는 것을 적고, 가정한 날짜는 `notes` 의 `[가정·변경]` 에 적는다
   - 공휴일은 내려받지 않는다. 계획과 문서에 있거나 사용자가 알려 준 것만 `holidays` 에 적고, 없으면 `"없음"` 으로 두고 보고에 `공휴일 미확인` 을 적는다
   - 기간이 2일 이내(시작일과 종료일이 하루 이내)면 시간 단위다. 시각은 `YYYY-MM-DD HH:MM` 이나 `M/D HH:MM` 으로 적는다
   - 시각은 프로젝트 현지 시간대(사용자의 시간대. 진척도 화면이 시각을 보이는 시간대)의 벽시계 값 `YYYY-MM-DD HH:MM` 으로 적는다. `items.json` 의 `Z`(UTC)와 커밋 `%cI` 의 시차(`+09:00`)는 그 시간대로 환산한 뒤 초와 시간대를 뗀다. `Z` 나 시차를 떼기만 하지 않는다. 예: KST 프로젝트에서 `2026-11-25T01:00:00Z` 는 `2026-11-25 10:00`
   - 영업일 단위에서 실제 날짜가 주말이나 공휴일이면 날짜를 몰래 옮기지 않는다. 시작은 다음 영업일, 종료는 앞 영업일(그 작업이 걸친 영업일)로 적고 실제 날짜를 `notes` 의 `[가정·변경]` 에 적는다. 영업일에 하나도 걸치지 않는 작업은 행 대신 `notes` 에 실제 날짜와 함께 적는다(`references/wbs.md` 의 "주말과 공휴일")
   - 근거가 되는 날짜가 하나도 없으면 `wbs.json` 을 쓰지 않고 `config.json` 에 `"wbsAsk": false` 를 적는다
10. `check` 를 실행한다. FAIL 이 있으면 고쳐 7, 8, 9 와 10 을 다시. 10 의 `check` 는 FAIL 0 이 될 때까지 최대 3회
11. FAIL 0 이 된 뒤 `WARN density ...` 가 남으면 읽기 예산 안에서 한 번 보충하고 `check` 를 한 번 더 실행한다
   - 이 보충과 `check` 는 10 의 3회에 세지 않는다. 보충은 한 번만
   - 보충 뒤 새 FAIL 이 나오면 그 보충 부분을 고치거나 되돌려 FAIL 0 으로 둔다
   - 그래도 남은 `WARN density` 줄은 그대로 사용자에게 보고한다(실패 아님). 줄 끝의 대상 이름이 고칠 곳이다(`references/authoring.md`)
   - `WARN density wbs` 줄은 근거가 있는 것만 보충한다(담당 등). 날짜를 만들어 넣지 않는다. 날짜 근거가 없는 작업은 `pending`, `notes` 에 둔다. `wbs.json` 이 없으면 WBS 밀도 줄은 나오지 않는다
   - 자동 배치 WARN(`이름표 덮음`, `이름표가 그림 밖`)은 배치 조언이다. 자동 배치 선은 상자와 영역 제목을 돌아가므로 `선이 상자 지남` 은 보통 없다. 연결을 하한 아래로 지우지 않는다(`references/arch.md` 의 "자동 배치 WARN 줄이기")
   - `자기 연결` WARN 은 그 연결의 `from` 이나 `to` 를 실제 상대로 고친다. `그려지지 않는 선`, `우선순위의 근거가 없음` WARN 은 줄에 적힌 대로 고친다
12. 정리 단계. 10 의 3회 뒤에도 FAIL 이 남으면
    - 탭 파일(`req-spec.json`, `reqs.json`, `flow.json`, `arch.json`, `wbs.json`)은 FAIL 이 난 그 파일만 지워 "자료 없음" 으로 둔다
    - 예외: `wbs.json` 의 `주말이나 공휴일` FAIL 은 지우지 않는다. 9 의 주말과 공휴일 규칙으로 고친다. 지웠으면 `config.json` 에 `"wbsAsk": false` 를 적어 다음 호출이 다시 묻지 않게 한다
    - `adr.json` 은 `check --adr-cleanup` 을 실행한다. 스키마 FAIL 이 남으면 지우지 않고 `adr.json.rejected-<YYYYMMDD-HHMMSS>` 로 옮겨 "자료 없음" 으로 두고(옮긴 경로를 보고), 참조 FAIL(`참조:` 가 붙은 줄)만 있으면 그 참조를 `{ "gap": "참조 확인 실패: <이유>" }` 로 바꾸고 다시 검사한다
    - 정리 뒤 `증거 없음` FAIL(`정리: 증거가 남지 않은 주장 n건` 줄)이 남으면 스크립트는 옮기지 않는다. 증거를 지어내지 말고 그 모듈을 `status: "unverified"` 와 `why` 로, 그 기능을 `notImplemented` 로 옮긴 뒤 `check` 를 다시 돌린다(`references/adr.md` 의 "주장에는 증거")
    - 남은 FAIL 과 정리 결과(`정리:` 줄)를 보고한다
13. 진척도 탭: 아는 단계와 작업을 적는다. 명령마다 `--note`(근거 커밋, 결과)를 쓴다. 문제점이 있으면 `--issue` 도 쓰고, 없으면 `--issue` 를 빼서 칸을 빈칸으로 둔다

    | 프로젝트 | 쓸 명령 |
    |---|---|
    | `config.json` 에 `stories` 가 있음 | `story`(스토리 상태, 완료 커밋), 비고는 `note --key <스토리 id>` |
    | 이름 붙은 단계(`stages` 목록이나 ultra-chain 실행 기록)가 있음 | `stage`, 비고는 `note --key stage:<id>` |
    | 스토리와 단계가 없음 | `item` 만. 아는 작업(최근 커밋 묶음, 진행 중 작업, 남은 일)을 하나씩 |

    - 스토리가 없는 프로젝트에서 `story` 를 쓰지 않는다. 설정에 없는 id 는 새 스토리 행이 되어 진척률이 켜진다. 단계도 같다(`stage` 는 새 단계 행)
    - 지난 커밋은 커밋 시각과 해시로 기록한다. `git log -n <수> --format="%h %cI %s"` 의 `%cI` 를 `--at`, `%h` 를 `--commit` 에 넘긴다(예 `item --key c-1a2b3c4 --status done --text '<제목>' --at 2026-10-20T12:34:56+09:00 --commit 1a2b3c4`). `--at` 이 없으면 모든 항목이 기록한 지금 시각으로 보인다. `--commit` 이 없으면 commit Hash 칸이 빈다
14. `check` 를 다시 실행한다. 13 의 기록으로 `history 비고` 같은 밀도 줄이 바뀐다. 새 FAIL 이 있으면 고친다. 남은 `WARN` 은 보고한다
15. `start` 를 실행하고 URL 을 보고한다
    - `init` 뒤 첫 `start` 가 내는 `답에 그대로 옮길 줄:` 뒤의 글(규칙을 적은 파일, 남은 FAIL 과 WARN)을 보고에 글자 그대로 넣는다. `start` 를 못 했으면 3 의 파일 이름과 14 의 남은 줄을 적는다

- 자료가 없는 탭을 만들 수 없을 때(문서와 코드에 근거 없음)는 그 파일을 쓰지 않는다. 화면은 "자료 없음" 과 만드는 법을 보인다
- 사용자 문서는 덧붙이기만 한다. 표식 `<!-- progress-mon:rule -->` 이 이미 있으면 다시 덧붙이지 않는다
- 예외: 표식이 붙은 우리 줄(줄 앞머리가 `진척도 화면(progress-mon):` 인 규칙 줄과 `- [진척도 화면 갱신 규칙](progress-mon.md)` 인 색인 줄)이 지금 판과 다르면 그 줄만 제자리에서 바꾼다. 규칙 줄의 런타임은 줄에 `--runtime codex` 가 있으면 Codex 판. 줄 끝(CRLF, LF), BOM, 나머지 줄은 그대로이고, 첫 원본은 `<파일>.progress-mon.bak`(이미 있으면 덮지 않음). 앞머리가 다른 표식 줄은 손대지 않는다

## 갱신 규칙(init 뒤 세션)

`init` 이 메모리 파일에 규칙 한 줄을 남긴다. 다음 세션의 에이전트는 그 줄을 따라 갱신한다.

- 세션 시작 때 `status`. 꺼져 있으면 `start`(Codex 는 승인 요청)
- 스크립트 위치: `<data>/state.json` 의 `skillDir` 아래 `scripts/progress-mon.mjs`. 실행이 실패하면 이 스킬을 불러 `<S>` 를 다시 얻는다
- 기록

  | 일 | 명령 |
  |---|---|
  | 단계 시작, 끝 | `stage --id <id> --status started` 뒤 `--status done` |
  | 스토리 진행, 완료 | `story --id <id> --status doing`, 완료 커밋은 `story --id <id> --commit <hash>` |
  | 그 밖 작업 | `item --key <k> --status doing\|done --text '<내용>' --note '<근거>' [--issue '<문제점>']` |
  | 단계, 스토리 행의 비고 | `note --key stage:<id> --note '<근거>'`, `note --key <스토리 id> --issue '<문제점>'` |
  | 결정이 생기거나 스토리가 끝남 | `<data>/adr.json` 을 고치고(`references/adr.md`) `check`. 참조 FAIL 은 FAIL 줄의 json 경로를 고침 |
  | 일정이 바뀌거나 단계, 스토리가 시작하거나 끝남 | `<data>/wbs.json` 을 고치고(`references/wbs.md`) `check`. 실제 시작, 끝 시각은 기록(`stage`, `story`, `item`)에서 옮기되 현지 시간대로 환산(`items.json` 의 `Z` 는 UTC)하고 날짜를 지어내지 않음 |

- 글은 작은따옴표로 넘긴다. 큰따옴표 안의 백틱과 `$` 는 셸이 풀어 글이 바뀐다
- Codex 는 모든 명령에 `--runtime codex` 를 붙인다. 세션을 닫아도 화면을 두려면 사용자 터미널의 `serve` 를 안내한다
- 스토리 상태 우선순위: 커밋(제목 판정 또는 `story --commit`) 있으면 완료, 없으면 `story --status`, 없으면 진행 중 에이전트가 있으면 진행 중, 그 밖 예정

## 보안

- 바인드는 127.0.0.1 만. `--host` 는 사설 IPv4(10/8, 172.16/12, 192.168/16)만 받고 경고 한 줄을 낸다. `0.0.0.0`, `::`, 공인 IP, 링크 로컬, 100.64/10, 호스트 이름은 거부
- Host 헤더는 `127.0.0.1:<port>`, `localhost:<port>`, `[::1]:<port>`, 바인드한 `<ip>:<port>` 만 받는다. 그 밖은 403
- `GET`, `HEAD` 의 `/`, `/index.html` 만 화면을 준다. 자료 폴더 파일(`config.json`, `server.json` 등)은 어떤 경로로도 내보내지 않는다
- 오류 응답은 일반 문구만. 스택과 경로는 `<data>/server.log` 에만
- `stop` 은 상태 파일 PID 와 서버 신원 응답 PID 가 같을 때만 끈다
- 자료와 화면에 비밀값(키, 토큰, 비밀번호)을 적지 않는다. 모든 글은 escape 하고 색은 `#rrggbb` 만 받는다
