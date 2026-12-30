---
name: single-mockup
description: "기존 웹 서비스를 오프라인에서 원본과 같게 동작하는 HTML 파일 하나로 만듦. 원래 앱 JS 를 그대로 돌리고 녹화(HAR)한 API 응답을 파일 안에 넣어 서버 없이 file:// 로 열림. 받는 팀은 그 안의 디자인 블록(`<style data-src>`)만 고쳐 튜닝함. 'single-mockup'/'단일 HTML 목업'/'한 파일 목업'/'오프라인 목업'/'CSS 만 고쳐 튜닝'/'화면을 목업으로' 시 사용."
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/run.cjs" "${CLAUDE_PLUGIN_ROOT}/hooks/reply-check.mjs" handoff.mjs'
          timeout: 10
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# single-mockup

기존 서비스를 오프라인에서 원본과 같게 동작하는 단일 HTML 로 만듦. 원래 앱 JS 를 그대로 돌림. 정적판을 먼저 만들지 않음.

## 실행 순서

1. **첫 답은 1묶음 질문(A1~A4)임.** 답 전에는 입력 판별과 시험 빌드만 함. 요청이 사이트 폴더, 녹화 파일, 작업 폴더를 정해 줬어도 물음
2. 질문 도구로 묻고, 도구가 없으면 번호 선택지를 답변 글로 적고 턴을 끝냄. 이때 본 빌드, 검사, 안내 문서는 만들지 않음
3. 답을 장부에 한 줄씩 적은 뒤 본 빌드부터 이어 함. 1묶음 답이 장부에 없으면 `build-single` 이 본 빌드를 종료 1 로 멈춤

- 묻지 않는 때는 둘뿐임: 사용자가 묻지 말라고 함, 물을 수 없는 실행(`codex exec`, 다른 스킬의 연쇄). 그때만 1묶음도 권장값으로 하고 장부에 까닭을 적음([ledger.md](references/ledger.md) 2절). 질문 도구가 없다는 것만으로는 물을 수 없는 실행이 아님
- 묻지 않고 정한 값은 최종 보고에 "묻지 않고 정함" 으로 적음

## 언제 쓰나

| 상황 | 판단 |
|---|---|
| 서비스의 정적 빌드 결과(HTML, JS, CSS, 그림, 글꼴)를 얻을 수 있음 | 씀 |
| 소스가 있고 단일 청크로 다시 빌드할 수 있음 | 씀. 1단계에서 [bundlers.md](references/bundlers.md) |
| 받는 팀이 파일 하나를 받아 디자인 CSS 만 고침 | 씀 |
| 서버와 네트워크 없이 file:// 로 열어야 함 | 씀 |

## 쓰지 않음

| 상황 | 이유 |
|---|---|
| 정적 파일을 못 얻음(라이브 주소만 있음) | 빌드 입력이 없음. 정적 파일 추출은 이 스킬 범위 밖 |
| 서버 렌더가 요청마다 HTML 을 만듦 | 페이지 틀을 미리 얻을 수 없음 |
| 상대 `import` 로 이어진 여러 청크 빌드(Vite, Angular `application` 빌더)를 다시 빌드할 수 없음 | 단일 파일에는 모듈 해석기가 없음. webpack 의 script 청크는 해당 없음([bundlers.md](references/bundlers.md) 1절) |
| CSS-in-JS 앱이라 디자인 CSS 파일이 거의 없음 | 디자인 블록이 비어 튜닝 효과가 작음. 빌드 경고 `design-small` |
| 핵심 동작이 실시간 연결(SSE, WebSocket)로 진행됨(예: 진행률이 차오르는 분석) | 실시간 연결은 단일 파일에서 늘 막혀 처음 상태에 멈춤. 그 단계가 없어도 되는 목업이면 쓰고, 멈추는 화면을 장부와 받는 팀 안내에 적음 |
| 받는 팀이 폴더 구조(HTML 과 CSS 파일 여럿)를 원함 | 이 스킬의 산출물은 파일 하나뿐 |

## 원칙

| 원칙 | 이유 |
|---|---|
| 원래 앱 JS 를 그대로 돌림. 화면을 새로 그리지 않음 | 원본과 같은 동작은 원래 코드에서만 나옴 |
| 정적판 먼저 금지 | 동작 범위가 늘면 처음부터 다시 만들게 됨 |
| 받는 팀이 고칠 곳은 디자인 블록뿐 | 디자인 블록에는 그림과 글꼴 data URI 가 없음 |
| 되돌림 비용이 큰 질문만 기다림 | 나머지는 권장값으로 진행하고 바뀌면 그 부분만 다시 함 |
| 놓친 요청은 숨기지 않고 셈 | 바깥 요청 0, 놓친 파일 0, 답 없는 API 0 이 통과 조건 |
| 크기와 속도는 절대 기준으로 잼 | 원본과 같아도 열리지 않을 만큼 크면 쓸 수 없음 |
| 실기기 확인을 4단계 통과 직후 요청 | 받는 팀 PC 에서만 드러나는 차이를 일찍 앎 |

## 전제

- Node 16.7 이상. 도구는 Node 내장 모듈만 씀. 새 npm 의존성 없음. 내려받는 것 없음
- 브라우저 검사는 playwright 모듈과 Chromium 실행 파일이 있을 때만
  - 없으면 사용자 승인 뒤 주 세션이 `setup-playwright` 스킬로 설치(Claude Code `/banker:setup` 의 setup-playwright, Codex npm 길 `$banker-setup-playwright`, 플러그인 길 `$banker:setup-playwright`). 서브에이전트는 설치하지 않음
  - 그 스킬은 브라우저만 받을 수 있음. Node 용 모듈은 `npm i -g playwright` 로 따로 설치(같은 승인에 넣음)
  - 승인 전에는 `--browser auto`(기본)로 정적 검사만 돌리고 "브라우저 검사 안 함"(`partial: true`)으로 보고
  - Node 도 playwright 가 요구하는 판이어야 함(1.64 는 Node 20 이상). 모자라면 playwright 를 불러오지 않고 `browser.reason` 에 필요한 판과 경로를 남김. Node 를 올려 다시 돌림
  - `--browser on` 에서 못 찾거나 Node 가 모자라면 종료 2
- playwright 모듈 찾는 순서: `--playwright <모듈 경로>`, 환경 변수 `SINGLE_MOCKUP_PLAYWRIGHT`, 작업 폴더에서 위로 올라가며(그리고 `NODE_PATH`) `playwright`, `playwright-core`, `@playwright/test`, 끝으로 전역 npm 폴더(`npm root -g`)의 같은 이름들
- Chromium 찾는 순서
  1. `--chromium <실행 파일>`
  2. 환경 변수 `SINGLE_MOCKUP_CHROMIUM`
  3. playwright 가 기대하는 판의 headless shell, 없으면 그 판의 전체 Chromium
  4. 그 판이 없으면 `PLAYWRIGHT_BROWSERS_PATH`(없으면 OS 마다 playwright 가 쓰는 캐시 폴더) 안 `chromium_headless_shell-<번호>`, `chromium-<번호>` 가운데 가장 큰 번호(같으면 headless shell)
  - macOS 에 SSH 로 접속한 셸처럼 화면 세션이 없으면 전체 Chromium 은 뜨자마자 끝날 수 있음. 그때는 1, 2 로 전체 Chromium 을 주지 않음
  - Windows 의 전체 Chrome, Edge, Chromium(153 이상)은 새 프로필로 뜰 때마다 로그온 실패를 1건 남겨, 쌓이면 계정이 잠길 수 있음. 도구가 막지만 옛 playwright(영구 컨텍스트의 `browser()` 가 null)에서는 막지 못함. 그때는 headless shell 을 씀

## 경로 표기와 용어

| 표기 | 뜻 |
|---|---|
| `<R>` | 이 스킬의 `references` 폴더 절대 경로. 실행 환경별 값은 실행 환경 매핑 표 |
| `<작업 폴더>` | 이번 작업의 쓰기 폴더. 0단계에서 만듦 |
| `<사이트>` | 단일 파일로 묶을 사이트 폴더(정적 빌드 결과). 묶는 도구는 읽기만. 다시 빌드했으면 작업 폴더 안 사본의 빌드 출력 |
| `<이름>` | 결과 파일 이름. 시험 빌드 말고는 모든 단계에서 같은 이름을 씀 |
| `<단일>` | 결과 단일 파일 `<작업 폴더>/out/<이름>.html` |

- `<작업 폴더>` 기본값: 대상 git 저장소 밖 `<사용자 작업 폴더>/single-mockup-<서비스>`. `<사용자 작업 폴더>` 는 사용자가 정함. `/tmp` 금지
- 명령은 모두 한 줄이고 bash, PowerShell, cmd 에서 같음
  - `< >` 칸만 바꾸고 큰따옴표는 그대로 둠. 빼면 빈칸, `#`, `|`, `>` 이 든 값을 셸이 나누거나 다르게 읽음
  - 폴더 경로 끝에 `\` 를 붙이지 않음. 값 안에 큰따옴표를 쓰지 않음. PowerShell 5.1 이 지움(선택자는 `[data-x=a]` 꼴)
  - 결과를 `>` 로 파일에 쓰지 않음. PowerShell 5.1 은 UTF-16 으로 씀. 도구의 `--out`, `--report`, `--json` 을 씀

| 용어 | 뜻 |
|---|---|
| 디자인 블록 | 단일 파일 안 `<style data-src="<CSS 파일 이름>">` 블록. CSS 파일 하나가 블록 하나. 받는 팀이 고치는 곳 |
| 그림과 글꼴 자료 블록 | `data-role="mock-assets"` 블록. 그림 변수와 `@font-face` 가 있음. 고치지 않음 |
| 내장 파일 | 단일 파일 안에 넣은 사이트 파일(`type="text/x-mock-file"` 블록). 앱 JS, JSON, 그림 |
| 런타임 | 단일 파일 안에서 도는 `mock-runtime.js`. 요청을 가로채 내장 파일과 응답 표로 답함 |
| 응답 표 | 녹화를 바꾼 JSON(`mock.json`). 가짜 API 의 답 |
| 앱 자체 가짜 API | 앱 코드에 원래 있는 가짜 응답 |
| 원본 폴더판 | `<사이트>` 폴더를 그대로 연 원래 화면. 5단계 비교 기준 |
| 정적판 | 원래 앱 JS 없이 모양만 그린 견본 화면 |
| 페이지 | 사이트 폴더의 HTML 파일 하나 |
| 상태 | 페이지에 query 나 hash 를 더한 비교 대상 |
| 화면 | 사람이 녹화 때 보는 화면 하나. 녹화 범위와 시간 예산의 단위 |
| 보고 JSON | 도구가 `--json`, `--report` 로 쓰는 파일. 항목의 뜻은 [report.md](references/report.md) |
| 브라우저 저장소 | `localStorage`, `sessionStorage` |

## 흐름 0~7단계

| 단계 | 할 일 | 산출물 | 기다림 | 문서 |
|---|---|---|---|---|
| 0 | 착수 질문. 입력 확인, 작업 폴더와 장부 | 장부 첫 줄, 질문 답 | 입력과 1묶음 답만 | [questions.md](references/questions.md), [ledger.md](references/ledger.md) |
| 1 | 입력 형태 판별과 빌드 설정 | `<사이트>` 확정 | 안 함 | [bundlers.md](references/bundlers.md) |
| 2 | 녹화(HAR)와 응답 표 | `<작업 폴더>/mock.json` | 녹화할 사람이 있으면 그 녹화만 | 이 파일 2단계 |
| 3 | 빌드 | `<단일>`, 빌드 보고 | 안 함 | [report.md](references/report.md) 1절 |
| 4 | 검사(정적, 브라우저). 통과하면 실기기 확인 요청 | 검사 보고 | 안 함 | [gates.md](references/gates.md) |
| 5 | 원본 폴더판 비교(화면, 편집, 속도) | 비교 보고 | 안 함 | [gates.md](references/gates.md) |
| 6 | 받는 팀 안내 | 안내 문서 | 안 함 | [handoff-template.md](references/handoff-template.md) |
| 7 | 넘김(독립 검토, 한글 검수, 최종 보고) | `handoff.sha256`, 최종 보고 | 안 함. `handoff.mjs` 가 보낼 글을 낼 때까지 이어서 진행 | [gates.md](references/gates.md) |

- 단계 경계마다 [budget.md](references/budget.md) 표와 `RESUME.md`(틀은 [ledger.md](references/ledger.md))를 갱신
- 규모가 크면 [plan-template.md](references/plan-template.md) 를 채워 `<작업 폴더>/plan.md` 로 두고 그 계획으로 진행
  - 큰 규모: 페이지 5개 초과, 다시 빌드 필요, 녹화 화면 10개 초과 가운데 하나
  - 판단 시점: 0단계 1묶음 답 뒤. 1단계에서 다시 빌드로 정해지면 그때 한 번 더
  - 단계 절차와 관문은 작은 규모와 같음. 끝의 검토도 7단계의 독립 검토
- 서브에이전트를 띄울 때 지시 맨 앞에 [preamble.md](references/preamble.md) 고정 문구를 붙임

### 0단계. 착수 질문

1. 요청문에서 입력값을 찾음. 목록은 `questions.md` 0절
2. 빠진 입력만 답변 글의 질문 하나로 받음
3. `<작업 폴더>` 와 그 안의 `out` 폴더를 만듦. `ledger.jsonl` 과 `RESUME.md` 를 `ledger.md` 틀로 만듦
4. 1묶음(동작 범위, 입력 형태, API 응답 출처, 페이지 범위)을 질문 도구로 물음. Codex 는 두 번에 나눔(`questions.md` 묻는 순서). 기다리는 법은 실행 환경 매핑 표의 "질문 기다리기" 행
5. 1묶음 답 바로 뒤 답변 글에 2묶음 4개와 3묶음 기본값 표를 제시함. 답을 기다리지 않음
6. 2묶음과 3묶음은 답이 없으면 권장값과 `provisional` 표시로 진행
7. 답과 결정은 받은 즉시 장부에 한 줄씩 기록

- 장부의 지금 상태는 아래 명령으로 읽음. 다시 돌릴 항목만 보려면 `--todo` 를 더함

```bash
node "<R>/workdir.mjs" ledger "<작업 폴더>/ledger.jsonl"
```

### 1단계. 입력 형태 판별과 빌드 설정

| 입력 | 처리 |
|---|---|
| 정적 폴더(빌드 결과 또는 손으로 쓴 정적 사이트) | 그대로 `<사이트>` |
| 소스만 있음 | `bundlers.md` 설정으로 단일 청크, 상대 base, 해시 라우터로 다시 빌드. 출력 폴더가 `<사이트>` |
| 정적 폴더와 소스 둘 다 | 정적 폴더로 시작. 아래 다시 빌드 행에 해당하면 소스로 다시 빌드 |
| history 라우터(0단계 라우터 입력) | 정적 폴더가 있어도 해시 방식으로 다시 빌드. `bundlers.md` 8절 |
| 여러 청크 빌드본만 있음 | 상대 `import` 로 이어진 청크면 쓰지 않음. webpack 의 script 청크는 그대로 `<사이트>`(`bundlers.md` 1절) |

- `<사이트>` 에서 진입 HTML 과 다른 페이지 목록을 정함
- 시험 빌드 한 번으로 멈춤 조건을 먼저 봄. 3단계 명령에서 `--mock` 을 빼고 `--out "<작업 폴더>/tmp/trial.html" --report "<작업 폴더>/tmp/trial-build.json"` 으로 바꿈. `out` 에는 넘길 HTML 하나만 둠. 종료 1 이면 표준 오류의 설정 이름대로 다시 빌드. 종료 2 는 인자나 입력이 틀린 것
- 소스나 빌드 결과에서 `EventSource`, `WebSocket`, `text/event-stream` 을 찾음. 있으면 그것으로 진행하는 화면을 사용자에게 알리고, 멈춰도 되는지 답을 받아 장부에 적음("쓰지 않음" 표)
- 원본 폴더와 소스 git 저장소는 읽기만. 다시 빌드는 작업 폴더 안 사본에서 함
- 사본의 의존성은 3묶음 승인 항목. 원본 `node_modules` 를 항목마다 링크해 읽기만 함. 방법은 `bundlers.md` 9절
- 설치는 사용자 승인 뒤 주 세션만 함. 서브에이전트는 설치하지 않음
- 다시 빌드 설정은 기존 설정에 필요한 키만 덮어씀(플러그인 유지). 페이지가 여럿이면 `bundlers.md` 3절 다중 페이지

### 2단계. 녹화(HAR)와 응답 표

- API 응답 출처가 "앱 자체 가짜 API" 또는 "응답 없음" 이면 이 단계를 건너뜀. 3, 5단계는 "응답 표가 없는 길" 명령을 씀
- 녹화 방법. 위의 것부터 고름

| 길 | 할 일 | 페이지를 옮기거나 새로 고칠 때 |
|---|---|---|
| playwright(첫째) | `browser.newContext({ recordHar: { path: "rec.har", content: "embed" } })`. 파일은 `context.close()` 때 써짐. 사람이 조작하면 `launch({ headless: false })` 로 창을 띄움 | 앞 응답이 모두 남음 |
| 개발자 도구(playwright 가 없을 때) | 네트워크 탭을 연 채 첫 페이지를 새로 고치고 조작한 뒤 "Export HAR (sanitized)". 옛 이름은 "Save all as HAR with content" | 앞 응답을 잃음. 문서가 바뀌기 직전마다(링크, 제출, 새로 고침) `rec-1.har`, `rec-2.har` 로 따로 저장 |

- 개발자 도구의 로그 보존(Preserve log)을 켜도 앞 페이지의 본문은 빈 채로 저장될 수 있음. 저장은 그래도 옮기기 전마다 함
- 쿠키로 로그인하는 서비스도 "Export HAR (sanitized)" 로 충분함. 응답 표에는 인증 헤더가 들어가지 않아 "Export HAR (with sensitive data)" 는 필요 없음
- 녹화 첫머리에 실제 서비스의 첫 화면을 스크린샷으로 남김(`<작업 폴더>/live-first.png`). 5단계에서 견줌. HAR 만 받아 라이브 서비스에 닿지 못하면 사용자에게 그 그림이 있는지 한 번 묻고 기다리지 않음
- 녹화 범위: 1묶음 페이지 범위 답의 화면과 상태를 차례로 엶. 날짜 고르기, 목록 더 보기처럼 조회 조건이 바뀌는 동작도 포함. 화면이 다 뜬 뒤 다음으로 옮김
- 응답 표 만들기. `<API 접두사>` 는 앞 슬래시 없이 씀(`/api` 면 `api`). Windows 의 Git Bash 는 `/api` 를 폴더 경로로 바꿈. 접두사가 여럿이면 `--api` 를 되풀이함

```bash
node "<R>/har-to-mock.mjs" "<작업 폴더>/rec.har" --out "<작업 폴더>/mock.json" --api "<API 접두사>"
```

- 녹화 파일이 여럿이면 첫 인자 뒤에 이어 적음(`"<작업 폴더>/rec-1.har" "<작업 폴더>/rec-2.har"`). 시간순으로 합치고 겹친 요청은 하나만 남김
- 종료 1 이고 `lostBodies` 경고면 페이지를 옮기며 본문을 잃은 녹화라 응답 표를 쓰지 않은 것. 다시 녹화하거나 옮기기 전에 저장한 파일을 함께 줌. 잃은 요청이 목업에 없어도 될 때만 `--allow-lost` 를 더하고 장부에 사유
- `--api` 는 늘 줌. 없으면 자원 종류와 응답 형식으로 고르는데, playwright 녹화에는 자원 종류가 없어 본문 없는 저장, 삭제 응답이 빠짐
- 확인: 표준 출력 마지막 줄 JSON

| 항목 | 볼 것 |
|---|---|
| `routes` | 0 보다 큼 |
| `bodyMissing.count` | 0. 아니면 `paths` 의 화면을 다시 녹화하거나 장부에 사유. 빈 본문으로 답하게 됨 |
| `bodyDropped.count` | 0. 아니면 본문이 없어 뺀 응답이 있음. `paths` 에 `(첫 답)` 이 붙은 것은 첫 화면이 뒤의 상태로 보일 수 있어 다시 녹화 |
| `eventStreams.count` | 0. 아니면 `paths` 의 실시간 연결(SSE)은 재생하지 못함. 다시 녹화하지 않음. 1단계에서 받은 답대로 장부에 적음. 개발자 도구는 아직 열려 있는 연결을 저장하지 않으므로, 0 이어도 1단계에서 찾은 실시간 연결은 그대로 적음 |
| `recording.gaps` | 빈 목록. 아니면 녹화가 모자란 것. 종류마다 할 일은 [report.md](references/report.md) 8절 |
| `recording.documents` | 녹화 때 연 문서와 문서마다의 API 요청 수. 녹화한 순서와 페이지 수가 실제 조작과 맞는지 봄. `recording` 이 `null` 이면 도구가 문서를 가릴 수 없는 HAR 이라 `mock.json` 의 `source.requests` 와 견줌([report.md](references/report.md) 8절) |
| `skipped.otherOrigin` | 크면 `--origin` 으로 API origin 을 더 줌 |
| `recordedAt.local` | 녹화 시각(이 PC 의 현지 시각). 받는 팀 안내의 `{화면 시계}` 와 같음 |

- 인증 헤더(Authorization, Cookie, Set-Cookie, Proxy-Authorization)는 늘 지워짐. 원본 HAR 은 작업 폴더 밖으로 내보내지 않음

#### 인증 가드(0단계 인증 가드 방식 답이 "브라우저 저장소 토큰" 일 때)

| 길 | 할 일 | 쓰는 때 |
|---|---|---|
| 길 1: 로그인 응답까지 녹화 | 로그인 화면부터 녹화. 로그인 응답이 응답 표에 들어가 앱이 스스로 브라우저 저장소에 토큰을 씀 | 받는 팀이 로그인 화면도 봐야 할 때 |
| 길 2: `--storage` 로 가짜 토큰 | 3단계 빌드에 `--storage "<작업 폴더>/storage.json"`. 앱 JS 보다 먼저, 키가 없을 때만 브라우저 저장소에 넣음 | 첫 화면을 로그인 뒤 화면으로 열 때 |

- `storage.json` 꼴: `{"local":{"<키>":"<가짜 값>"},"session":{}}`. 값은 문자열. 파일 도구로 쓰거나 아래 명령으로 만듦
- JWT 를 해석하는 앱(토큰 안의 만료 시각이나 사용자 이름을 읽음)이면 JWT 꼴 가짜 토큰을 만듦. 녹화 시각부터 1년 뒤에 끝남

```bash
node "<R>/workdir.mjs" token --mock "<작업 폴더>/mock.json" --key "<브라우저 저장소 키>" --out "<작업 폴더>/storage.json"
```

- 응답 표가 없거나 빌드에 `--clock <ISO>` 를 줄 때는 `--mock` 대신 `--clock "<ISO 시각>"`
- 앱이 읽는 필드(이름, 역할)가 더 있으면 JSON 객체로 적은 파일을 `--claims "<작업 폴더>/claims.json"` 으로 줌
- 받는 팀 PC 의 브라우저 저장소에 같은 키가 이미 있으면 그 값이 쓰임. 그래서 받는 팀 안내 7절 "로그인" 행을 남김
- `--ready` 와 길
  - 길 1: 단일 파일은 로그인 화면부터 열림. `--ready` 는 로그인 화면의 선택자. 로그인 뒤 화면은 검사하지 못하므로 그 사실을 장부와 최종 보고에 적음. 검사용 빌드를 따로 만들지 않음(검사한 파일과 넘긴 파일이 같아야 함)
  - 길 2: `--ready` 는 로그인 뒤에만 있는 선택자. 로그인 화면에 머문 대상은 `browser.detail[].readyMissing` 이 `true` 이고 실패
- 5단계는 `storage` 를 원본 폴더판에도 같은 규칙으로 넣음. 넣은 키 수는 `browser.origStorageSeeded`
- 원본 폴더판에도 선택자가 없으면(`detail[].origReadyMissing`) 아래 순서로 고침
  1. `browser.origStorageSeeded` 가 0 이면 3단계 빌드에 `--storage` 를 주고 다시 빌드
  2. 0 보다 크면 소스의 인증 가드 코드에서 키 이름과 값 꼴(JWT 여부, 필요한 필드)을 확인해 `storage.json` 을 고치고 다시 빌드
  3. 그래도 `true` 면 원본 폴더판 스크린샷을 보고 선택자를 고침

### 3단계. 빌드

```bash
node "<R>/build-single.mjs" "<사이트>" --entry "<진입 HTML>" --pages "<다른 페이지 목록>" --mock "<작업 폴더>/mock.json" --out "<작업 폴더>/out/<이름>.html" --report "<작업 폴더>/out/build.json"
```

- `<진입 HTML>` 예: `index.html`. `<다른 페이지 목록>` 예: `about.html,sub/page.html`. 다른 페이지가 없으면 `--pages` 를 뺌. 폴더의 HTML 전부면 `--pages` 대신 `--pages-auto`. 다른 페이지가 `fetch` 로 불러 넣는 HTML 조각은 목록에서 뺌(내장 파일로 들어감)
- 응답 표가 없는 길: 시각을 정해 `--clock` 으로 줌. 안 주면 시계가 고정되지 않고 `clock-missing` 경고가 나옴. 실제 시계를 고른 경우만 `--clock off`

```bash
node "<R>/build-single.mjs" "<사이트>" --entry "<진입 HTML>" --pages "<다른 페이지 목록>" --clock "<ISO 시각>" --out "<작업 폴더>/out/<이름>.html" --report "<작업 폴더>/out/build.json"
```

- 종료 1(멈춤)
  - 1묶음 답이 장부에 없음: 묻지 않았으면 지금 물음. 답을 받았으면 질문마다 한 줄씩 적음([ledger.md](references/ledger.md) 2절)
  - 상대 청크 `import`: `bundlers.md` 로 단일 청크 다시 빌드
  - 마크업의 바깥 주소(`--external fail` 기본): 지울 수 있으면 `--external drop`, 아니면 작업 폴더 안 사본에서 고침. 바깥 사이트로 가는 링크(`a`, `area` 의 `http`, `https`)만 있으면 `--external keep-links` 로 링크를 그대로 둠. 그림, CSS 같은 자원의 바깥 주소는 그래도 종료 1
  - 사이트 폴더 밖을 가리키는 심볼릭 링크: 작업 폴더 안 사본에서 링크를 지우거나 실제 파일로 바꾼 뒤 사본을 `<사이트>` 로 씀. 필요 없는 링크면 `--exclude` 로 뺌
  - 선언이 없고 UTF-8 도 CP949 도 아닌 페이지: 사본을 UTF-8 로 바꿈
- 종료 2: 인자나 입력이 틀림(없는 폴더와 페이지, 응답 표가 아닌 JSON, 입력을 덮어쓰는 `--out`). 표준 오류의 경로를 고침
- 경고마다 할 일은 [report.md](references/report.md) 1절. 경고를 남기고 넘어가면 장부에 사유 한 줄
- `--exclude "<글롭>"`: 쓰지 않는 파일(라이선스 원문, 참조 없는 폴더)을 뺌. 되풀이할 수 있음. 보고의 `unreferenced` 가 후보
  - 폴더가 맞으면 그 아래를 모두 뺌(`assets`, `./assets/`, `assets/**` 가 같음). `/` 가 없는 글롭은 어느 폴더에서든 이름으로 맞춤
  - 글롭마다 뺀 수는 보고의 `excluded`. 0 이면 `exclude-no-match` 경고
- 기본 제외: 점으로 시작하는 파일과 폴더, 소스 맵(`*.map`). 뺀 수는 `defaultExcluded`. 필요한 것이면 사본에서 이름과 참조를 바꿈
- 디자인 블록이 될 CSS 를 좁히려면 `--design-css "a.css,b.css"`

### 4단계. 검사

```bash
node "<R>/check-single.mjs" "<작업 폴더>/out/<이름>.html" --browser on --ready "<선택자>" --tmp "<작업 폴더>/tmp" --json "<작업 폴더>/out/check.json"
```

- `--ready` 는 늘 줌. 화면이 다 그려졌을 때만 있는 선택자(데이터가 든 목록의 첫 행). 없으면 불러오는 중인 화면을 보고 통과할 수 있음(`readyChecked: false`)
  - 선택자 하나가 모든 페이지에 쓰임. 페이지마다 다르면 쉼표 목록(`.dash, .admin-shell`)
- 검사 브라우저는 바깥으로 나가지 않음. 받는 팀이 오프라인에서 여는 것과 같음
- `--clock` 은 주지 않음. 받는 팀이 여는 상태의 시계(런타임 자체 시계)는 이 검사에서만 봄
- 통과 기준: 종료 0 이고 `browser.ran` 이 `true`. `false` 면 통과로 보지 않고 "브라우저 검사 안 함" 으로 보고. 관문은 [gates.md](references/gates.md)
- 종료 1 이면 `browser.failed` 의 이름을 [report.md](references/report.md) 2절에서 찾아 고침. 자주 보는 것

| `browser.failed` | 할 일 |
|---|---|
| `apiMisses` | `lists.apiMissesNotAllowed` 의 조회마다 다시 녹화하거나 `--api` 를 고침. 녹화할 수 없는 것만 면제 |
| `missedFiles` | `lists.missedFiles` 의 파일을 사이트에 넣음. 원본에서도 없는 파일이면 사본에서 참조를 지우고 다시 빌드. 이미 사이트에 있으면 그 파일을 부르는 코드를 찾아 [limits.md](references/limits.md) 3절의 할 일대로 사본을 고침 |
| `consoleErrors` | `lists.unexplained` 를 봄. 원본에도 있는 오류면 면제 |
| `readyMissing` | 선택자를 고치거나 인증 가드 절 순서대로 고침 |
| `pages` | `pagesFailed[].reason` 을 봄: `timeout`, `error`, `path`, `blank` |

- 면제 파일 `<작업 폴더>/allow.list`(UTF-8): 줄마다 종류, 탭, 값, 탭, 사유. 종류는 `api`(값은 `GET /api/x` 꼴), `console`(오류 글의 일부), `storage`(키). 사유 없는 줄과 모두 면제하는 값(`*`)은 종료 2
  - 만들었으면 4, 5단계 명령에 `--allow "<작업 폴더>/allow.list"` 를 더함
  - 면제한 조회는 받는 팀 화면에 오류로 보임. 안내 7절 "실패로 보이는 조회" 에 적음
- 진입 페이지에서 이동 시험 11종을 함께 돎. 종류는 [report.md](references/report.md) 4절
- 종료 0 이면 바로 실기기 확인을 요청함. 회신은 기다리지 않고 5단계로 감
  - 줄 것: `<단일>` 파일과 아래 세 가지 확인 부탁
  - Windows 드라이브 문자 경로에서 열기, 한글과 공백이 든 폴더에서 열기, 받는 팀 브라우저에서 첫 화면

### 5단계. 원본 폴더판 비교

```bash
node "<R>/check-single.mjs" "<작업 폴더>/out/<이름>.html" --browser on --ready "<선택자>" --compare-dir "<사이트>" --compare-serve --mock "<작업 폴더>/mock.json" --clock recorded --edit-probe auto --perf --shots "<작업 폴더>/out/shots" --tmp "<작업 폴더>/tmp" --json "<작업 폴더>/out/compare.json"
```

- 응답 표가 없는 길: `--mock` 을 빼고 빌드에 준 것과 같은 `--clock`

```bash
node "<R>/check-single.mjs" "<작업 폴더>/out/<이름>.html" --browser on --ready "<선택자>" --compare-dir "<사이트>" --compare-serve --clock "<ISO 시각>" --edit-probe auto --perf --shots "<작업 폴더>/out/shots" --tmp "<작업 폴더>/tmp" --json "<작업 폴더>/out/compare.json"
```

- `--compare-serve` 는 원본 폴더판을 로컬 서버로 열고 `--mock` 응답 표로 답함. `--mock` 은 3단계 빌드와 같은 파일. 원본 폴더판의 바깥 요청도 실제로 나가지 않고 응답 표로 답함
- `--clock` 은 원본 폴더판과 단일 파일을 같은 시각으로 고정. `recorded` 는 단일 파일에 든 녹화 시각. playwright `page.clock` 이 있는 버전에서만 됨. 빌드가 `--clock off` 였으면 뺌
- `--edit-probe auto` 는 진입 페이지에 켜진 디자인 블록에서 색 규칙을 골라 고쳐 봄. `editProbe` 가 `not-found` 나 `unchanged` 면 [report.md](references/report.md) 6절을 보고 고칠 곳을 직접 줌: `--edit-probe ".card|background-color|#ff00ff"`(진입 페이지에 보이는 요소의 선택자, 속성, 새 값). 디자인 CSS 파일이 없는 사이트면 `skipped` 이고 통과. 정적 검사 `design-blocks` 도 경고만 남김
- 상태 비교: 목록 파일이 없으면 페이지마다 `a[href^="#/"]` 링크를 5개까지 자동으로 더함. 더 보려면 `--states "<작업 폴더>/states.list"`. 그때 자동 상태는 더하지 않음
  - 줄마다 `<페이지>?<query>#<hash>`. 페이지는 사이트 폴더 기준 경로. query 와 hash 는 없어도 됨. `#` 으로 시작하는 줄은 주석이라 해시만 바꾸는 상태도 페이지를 적음
  - 앱이 주소의 query 나 hash 를 읽을 때만 다른 상태가 됨. 단추로만 바뀌는 화면은 목록에 넣어도 첫 화면을 다시 견줄 뿐임. 보고에 "미확인" 으로 적음

```text
index.html?date=2026-01-05
index.html#/report
admin.html?tab=users&page=2
```

- 대상마다 빈 저장소의 첫 방문을 견준 뒤, 저장소를 이어 쓰며 모든 대상을 두 바퀴 더 엶. 앞 페이지가 남긴 값이 있어야 그려지는 화면도 견줌([report.md](references/report.md) 7절)
- 상태 수: 2단계 녹화 범위의 화면과 조회 조건마다 한 줄. 한 번 실행이 30분을 넘으면(`detail[].ms` 합과 `storedMs`) 목록 파일을 나눠 따로 돌림
- 통과 기준

| 항목 | 기준 |
|---|---|
| 종료 코드 | 0 |
| `browser.apiMissesNotAllowed` | 0. 아니면 주소마다 녹화를 보충하거나 `--allow` 사유. `origFailedRequests` 는 참고 값이고 기준이 아님 |
| `browser.consoleErrorsExtra` | 0. 원본 폴더판에 없는 콘솔 오류 수. 원본에도 있는 오류는 실패가 아님 |
| `browser.diffOverOwnLimit` | 빈 목록. 대상마다 원본 폴더판 3장의 흔들림 2배(최소 0.001)가 한도 |
| `recording.gaps`, `recording.pagesNotRecorded` | 빈 목록. 아니면 다시 녹화하거나 줄마다 장부에 사유. 종료 코드에 들지 않음. [report.md](references/report.md) 8절 |
| `browser.editProbe` | `changed`. 디자인 CSS 파일이 없는 사이트만 `skipped` |
| `browser.firstLoadMs` | 5000 이하. 종료 코드에 들지 않아 값으로 판정 |
| `browser.heapMB` | 1024 이하. 종료 코드에 들지 않아 값으로 판정 |

- `browser.lists.nearest`(근사로 답한 조회)는 받는 팀 안내의 근사 목록에 옮김
- `detail[].settleStable` 이 `false` 인 대상은 상한까지 화면이 멈추지 않은 것. 스크린샷으로 확인
- 명령이 `[볼 그림]` 으로 낸 그림을 화면마다 모두 직접 봄. 화소 비교 통과가 화면 완성을 뜻하지 않음. 원본도 같은 오류 화면이면 차이가 0
  - 답변과 장부에 눈으로 봤다고 적는 것은 그림을 연 화면뿐. 열지 않은 화면은 명령이 낸 `[적을 말]` 의 줄로 이름을 적음
- 단일 파일의 첫 화면을 2단계에서 남긴 실제 서비스의 첫 화면(`live-first.png`)과 견줌. 원본 폴더판도 같은 응답 표로 답하므로, 녹화가 모자라거나 뒤의 상태로 시작하면 두 판이 똑같이 틀리고 비교는 통과함. 그림을 얻을 길이 없으면 장부와 최종 보고에 "미확인" 으로 적음
- 검사가 가리지 못하는 것은 [limits.md](references/limits.md)

### 6단계. 받는 팀 안내

- 7단계 명령을 돌리면 도구가 보고의 값으로 초안 `<작업 폴더>/out/handoff.md` 를 냄. 틀을 보고 손으로 쓰지 않음
- 초안에 남은 `{ }` 칸만 채움. 문장이 단일 파일의 사실과 다르면 사실에 맞게 고침
- 담는 것: 여는 법, 디자인 블록 찾는 법, 고치는 법, 고치면 안 되는 곳, 주소의 `__mp`, 원본과 다른 점
- 용어는 빌드 주석과 같게 씀: "디자인 블록", "그림과 글꼴 자료"
- 근사 목록과 실패로 보이는 조회는 주소가 아니라 화면 이름과 조회 조건 말로 옮김(예: "실적 화면, 2026-01-06 조회")
- 이 서비스에 해당하는 한계는 [limits.md](references/limits.md) 에서 골라 안내 7절에 한 줄씩

### 7단계. 넘김

아래 명령을 돌리고, 나온 `[다음 할 일]` 을 하고, 같은 명령을 다시 돌림. `[보낼 글]` 이 나올 때까지 되풀이함. 사용자에게 묻지 않고, 비용을 까닭으로 미루지 않음.

```bash
node "<R>/handoff.mjs" "<작업 폴더>" --site "<사이트>"
```

- 명령이 차례로 하는 일: 1묶음 답과 검사 보고 확인, 안내 초안, 독립 검토자 3명, 한글 검수자 3명, `handoff.sha256` 쓰기, 최종 보고 글
- 좌석의 지시는 명령이 만든 줄 하나만 그대로 줌. 저자의 결론, 앞 판정, 장부 경로, 대상 해시를 더하면 그 답은 세지 않음
- 판정은 명령이 하위 에이전트의 기록에서 읽음. 좌석의 답을 대신 쓰거나 `handoff.sha256` 을 손으로 만들지 않음
- 좌석의 답을 받으면 파일을 고치기 전에 명령을 먼저 돌림. 반대가 나온 회차는 묶음마다 5회까지. 닿으면 명령이 남은 반대를 적은 `[보낼 글]` 로 끝냄. 더 돌리거나 글을 손으로 쓰지 않음
- 고친 뒤에는 명령이 같은 좌석에 이어 보낼 줄을 냄. 앞 답을 되풀이한 좌석이면 그 자리에 새로 띄울 줄을 냄. 줄의 이름과 경로는 판마다 달라 지금 출력의 것을 씀. `<단일>` 과 보고 JSON(`build.json`, `check.json`, `compare.json`)은 손으로 고치지 않고 입력이나 옵션을 고쳐 3단계부터 다시 함
- `[보낼 글]` 과 `[보낼 글 끝]` 사이의 줄을 그대로 마지막 답으로 보냄. 최종 보고의 `실기기 확인: <결과 또는 미확인>` 줄도 그 안에 있음. 받은 결과가 있으면 `--device "<결과>"` 를 더함
- 그 밖에 합의 없이 끝내는 길은 `--incomplete "<까닭>"` 뿐임. 첫 줄에 그 사실이 적힘
  - 하위 에이전트 도구가 없거나 오류를 냄: `띄울 수 없음: <오류 글>`. 넘길 파일로 확정하지 않음
  - 고칠 수 없는 지적만 남음: `합의 못 함: <까닭>`. 좌석 6개가 모두 답한 뒤에만 됨
  - 그 밖: `사용자 지시: <사용자의 말>`, `검사 실패: <까닭>`. 넘길 파일로 확정하지 않음

## 사람 확인 지점

| 지점 | 기다림 |
|---|---|
| 0단계 입력(사이트 폴더 또는 소스, 진입 HTML) | 기다림 |
| 1묶음 답 | 기다림. 그동안 입력 판별과 시험 빌드만 진행. 본 빌드, 안내 문서, 넘길 파일은 만들지 않음 |
| 2묶음, 3묶음 답 | 안 기다림. 권장값과 `provisional` |
| 녹화(사람이 브라우저로 녹화할 때) | 그 녹화만 기다림. 시험 빌드는 응답 표 없이 진행 |
| 실기기 확인 | 4단계 통과 직후 요청. 안 기다림. 최종 보고에 결과 또는 미확인 |
| 넘길 파일 목록 보고 | 보고 뒤 바로 넘김 |

## 시간 예산

- 한 단계가 보통 예산의 1.5배를 초과하면 즉시 단계별 표로 보고. 표와 시점 관문은 `budget.md`

## 선택 기능

값 가리기(`--redact-keys`)와 금지어 검사(`--forbid`)는 사용자가 요청할 때만 씀. 기본 단계와 관문에는 없음. 쓰는 법과 못 하는 일은 [optional.md](references/optional.md).

## 도구와 런타임

옵션 전부와 종료 코드는 도구마다 `--help`.

| 파일 | 하는 일 |
|---|---|
| `har-to-mock.mjs` | HAR 를 응답 표 JSON 으로 |
| `build-single.mjs` | 사이트 폴더를 단일 파일로 |
| `check-single.mjs` | 정적 검사 8종, 브라우저 검사, 원본 폴더판 비교 |
| `workdir.mjs` | 가짜 토큰 만들기, 장부 읽기와 기준 개정 줄 뽑기 |
| `handoff.mjs` | 6, 7단계. 안내 초안 만들기, 좌석 지시 만들기, 좌석의 답 읽기, `handoff.sha256` 과 보낼 글 만들기. 좌석의 답은 옆의 `ralph-qa` 스킬에 있는 `seat-answers.mjs` 로 읽음 |
| `common.mjs`, `guide.mjs`, `playwright-node.mjs`, `remove-tree.mjs` | 도구들이 함께 쓰는 모듈. CLI 없음. 도구와 같은 폴더에 있어야 함 |
| `mock-runtime.js` | 단일 파일 안에서 도는 런타임. 빌드가 넣음. 블록 형식은 파일 머리 주석 |

- 종료 코드 공통
  - 0: 통과
  - 1: 실패. 기준 미달 또는 멈춤 조건
  - 2: 판정 불가. 인자 오류, 입력 못 읽음, 쓰기 실패, `--browser on` 인데 브라우저 검사를 못 함
- 표준 출력 마지막 줄은 `{"tool":"<이름>","ok":true,"exit":0,...}` 꼴 JSON 한 줄. 종료 1, 2 도 같음
- 도구 시험(시험 파일이 있는 설치본에서만. git 저장소, Claude Code 플러그인 캐시, Codex 플러그인 캐시에 있고 npm 패키지와 Codex npm 길 설치 폴더에는 없음): `node --test --test-reporter=tap "<R>/*.test.mjs"`(Node 21 이상). 종료 0 이고 `# tests` 가 0 보다 큼. 브라우저 시험은 playwright 가 없으면 건너뜀

## 실행 환경 매핑

| 항목 | Claude Code | Codex |
|---|---|---|
| 질문 도구 | `AskUserQuestion`. 한 번에 질문 4개, 질문마다 선택지 4개 | `request_user_input`. 한 번에 질문 3개, 질문마다 선택지 3개. |
| 질문 기다리기 | 질문 도구로 물으면 답이 도구 결과로 와서 턴이 이어짐. 도구가 없으면 번호 선택지를 답변 글로 적고 턴을 끝냄. 다음 사용자 글이 답 | 같음. 턴을 끝내지 않고 기다리는 명령이나 대기 루프는 쓰지 않음 |
| 서브에이전트 | Agent 도구(model 없이 세션 모델) | `spawn_agent`(model 없이). 단계 검토자를 포함해 모두 저자 대화를 넘기지 않음: multi-agent v2 는 `fork_turns="none"`(기본값이 `all` 이라 꼭 줌), v1 은 `fork_context` 를 주지 않음 |
| 오래 도는 명령 | Bash `run_in_background` 와 완료 알림 | 오래 도는 exec 세션 |
| `<R>` | `<이 스킬 폴더 절대 경로>/references` | npm 길 `~/.codex/skills/banker-single-mockup/references` |
| `<R>`(이어서) | 같음 | 플러그인 길 `~/.codex/plugins/cache/<마켓플레이스>/banker/<버전>/skills/single-mockup/references`. `CODEX_HOME` 이 있으면 `~/.codex` 대신 그 폴더 |
| 독립 검토와 한글 검수 | Agent 도구(general-purpose)로 `handoff.mjs` 가 낸 줄을 줌. 이어 보냄은 `SendMessage` | `spawn_agent` 로 `handoff.mjs` 가 낸 줄을 줌. 태스크 이름은 줄 맨 앞의 이름. 이어 보냄은 `followup_task` |
| 좌석 기다리기 | 한 메시지에서 모두 `run_in_background: false` 로 띄움(그 인자가 없으면 뺌). 답이 도구 결과로 와서 턴이 끝나지 않음. 백그라운드로 떴거나 이어 보냈을 때만 `좌석의 답을 기다리는 중` 한 줄로 차례를 끝내고, 끝났다는 알림을 받아 이어 감 | 띄운 턴에서 `wait_agent` 를 `timeout_ms` 600000 으로 부름. 답(FINAL_ANSWER)을 아직 받지 못한 에이전트가 있을 때만 부르고, 모두 받았으면 부르지 않음. 하나만 소식이 와도, 시간이 다 돼도 돌아오므로 그때마다 다시 보고, 답이 남은 에이전트가 있을 때만 다시 부름. 끝난 에이전트에 더 시킬 때는 `followup_task`(v1 은 `send_input`). `send_message` 는 끝난 에이전트를 다시 움직이지 않아 기다려도 올 답이 없음. 둘 다 없는 판이면 새로 띄움. 하위 에이전트가 끝나도 세션을 다시 부르지 않음. 모두 받기 전에는 "기다리는 중" 이라는 글도 답으로 보내지 않음 |
| 스크린샷 보기 | Read 도구 | `view_image` |
| 브라우저 실행 | 그대로 | 샌드박스가 Chromium 을 막으면 샌드박스 밖 실행 승인을 요청 |

- `<R>` 은 `~` 를 푼 절대 경로로 바꿔 씀. 큰따옴표 안의 `~` 는 풀리지 않음

## references 문서 지도

| 파일 | 용도 |
|---|---|
| [questions.md](references/questions.md) | 입력 확인과 착수 질문 전문. 선택지, 권장값, 되돌림 비용 |
| [bundlers.md](references/bundlers.md) | 단일 청크 빌드 설정, 상대 base, 해시 라우터, CSS 압축 끄기, Vite 다중 페이지, 사본 의존성 |
| [report.md](references/report.md) | 빌드 경고와 할 일, 검사 보고 항목, 이동 시험, 면제 파일, 편집 시험 |
| [gates.md](references/gates.md) | 절차 관문과 판정. 기준 개정 규칙, 검토 방식 |
| [limits.md](references/limits.md) | 알려진 한계와 할 일 |
| [handoff-template.md](references/handoff-template.md) | 받는 팀 안내 틀 |
| [ledger.md](references/ledger.md) | 장부 `ledger.jsonl` 한 줄 형식과 `RESUME.md` 틀 |
| [budget.md](references/budget.md) | 단계별 시간 예산, 시점 관문, 초과 때 보고 규칙 |
| [preamble.md](references/preamble.md) | 서브에이전트 지시 앞에 붙일 고정 문구와 줄마다 이유 |
| [plan-template.md](references/plan-template.md) | 큰 작업의 계획 틀 |
| [optional.md](references/optional.md) | 선택 기능: 값 가리기, 가짜 값, 금지어 검사 |
| `fixtures/` | 시험용 데모 앱(`fixtures/demo-spa/`)과 데모 HAR(`fixtures/demo.har`) |
