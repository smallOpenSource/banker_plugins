---
name: append_wiki
description: "새로 알게 된 비자명한 지식을 OMX 의 `omx wiki` CLI(없으면 banker 의 wiki.mjs)로 `omx_wiki/` 에 구조화해 넣고 기존 페이지와 병합. 'append_wiki'/'위키 기록'/'wiki에 정리'/'알게 된 내용 기록' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# append_wiki — 작업 지식을 wiki에 적재

이번 작업에서 **새로 배운 비자명한 지식**을 위키에 구조화해 남기는 워크플로우.
Claude Code 는 OMC `wiki` 스킬의 MCP 도구로 `.omc/wiki/` 에, Codex 는 OMX 의 `omx wiki` CLI 로 `omx_wiki/` 에 쓴다. 도구가 없으면 둘 다 이 스킬 폴더의 `wiki.mjs` 가 대신한다.
답변·설명은 한글로 작성한다(도구명·경로·식별자 등 기술 토큰은 영문 유지).

## 언제 쓰나
- 기능 구현/디버깅/리팩터링 등 한 덩어리 작업이 끝났을 때.
- 사용자가 "append_wiki", "위키 기록", "wiki에 정리해", "알게 된 내용 기록해" 등으로 요청할 때.
- 다음 세션/다른 사람이 알면 시간을 아낄 비자명한 결정·함정·근본원인이 생겼을 때. 이 프로젝트에 적용되는 규칙과 결정을 사용자가 이번 대화에서 정했으면, 메모리에 적었어도 위키에 적는다.

## 쓰지 않을 때
- 코드/테스트/깃 히스토리/CLAUDE.md가 그대로 담는 사실(중복).
- 이번 대화에서만 의미 있는 일회성 잡담.
- 광범위한 문서 재작성(이건 기록이 아니라 별도 작업).

## 워크플로우

### 0) wiki 도구 준비 (런타임마다 다름 — 반드시 먼저)
**Claude Code:** `wiki_*` 는 deferred MCP 도구다. 호출 전에 ToolSearch로 스키마를 로드한다:
```
ToolSearch(query="select:mcp__plugin_oh-my-claudecode_t__wiki_ingest,mcp__plugin_oh-my-claudecode_t__wiki_query,mcp__plugin_oh-my-claudecode_t__wiki_list,mcp__plugin_oh-my-claudecode_t__wiki_lint")
```

그다음 어느 경로로 쓸지 고른다. OMC 판에 따라 MCP 서버가 뜨지 않는다(5.8.6 은 `bridge/mcp-server.cjs` 가 없다).
- 스키마 4개가 모두 돌아오면 OMC MCP 도구를 쓴다. 지금까지와 같고, obsidizer 훅도 그대로 돈다.
- 아래 중 하나면 banker 대체 경로를 쓴다.
  - 스키마가 하나라도 돌아오지 않음
  - 세션에 `plugin:oh-my-claudecode:t` 연결 실패 안내가 있음
  - 첫 호출 `wiki_list()` 가 연결 오류로 끝남
- 대체 경로는 이 스킬 폴더의 `wiki.mjs` 다(`<스킬 폴더>` 는 이 SKILL.md 가 있는 폴더의 절대경로). OMC 의 위키 도구 7개를 node 내장 모듈만으로 다시 구현했다(5.8.4 기준. 파일 이름은 5.29.1 까지의 두 규칙을 모두 찾음).
  같은 도구 이름과 입력을 받고, 같은 `.omc/wiki` 에 같은 저장 위치 규칙, 같은 잠금, 같은 응답 글로 쓴다. 그래서 OMC 가 살아 있는 다른 세션과 같은 위키에 동시에 써도 된다.
  ```bash
  node "<스킬 폴더>/wiki.mjs" wiki_list
  node "<스킬 폴더>/wiki.mjs" wiki_query --input '{"query":"<키워드>","tags":["<태그>"]}'
  node "<스킬 폴더>/wiki.mjs" wiki_ingest --input-file <JSON 파일> --report=wiki.mjs
  ```
  - 아래 단계의 `wiki_xxx({...})` 는 대체 경로에서 `node "<스킬 폴더>/wiki.mjs" wiki_xxx --input-file <같은 JSON 을 쓴 파일>` 이다. 짧은 JSON 은 `--input '<json>'` 도 된다. `wiki_ingest` 에는 늘 `--report=wiki.mjs` 를 더한다. 쓴 뒤 lint 까지 돌려 보고에 옮길 줄을 낸다.
  - 본문이 긴 ingest 는 JSON 을 파일로 써서 `--input-file` 로 넘긴다. 셸 인용이 깨지지 않게 하기 위해서다.
  - 그 파일은 Write 도구로 UTF-8 로 쓴다. Windows PowerShell 5.1 의 `Set-Content` 는 기본이 시스템 코드 페이지(한국어 Windows 는 cp949)라, 스크립트가 UTF-8 이 아니라며 종료 2 로 멈춘다(위키는 바뀌지 않음).
  - 종료 코드는 0 성공, 1 도구 오류(출력 글이 이유), 2 사용법 오류다.
  - 대체 경로는 Bash 의 지금 폴더를 세션 폴더로 본다(OMC 서버는 세션을 시작한 폴더를 본다). 부르기 전에 지금 폴더가 이 세션의 프로젝트 안인지 확인한다.
  - 입력 길이는 도구 스키마대로 검사한다(제목 200자, 본문 50,000자, 태그 20개 각 50자, sources 10개 각 100자). 넘으면 1 로 끝나고 아무것도 쓰지 않는다.
  - ingest 가 OMC 와 다르게 멈추는 곳이 셋 있다. 셋 다 1 로 끝나고 파일을 바꾸지 않는다. 멈추면 위키 파일을 손으로 고치지 말고 보고한다.
    - 위키에 `schemaVersion` 이 1 보다 큰 페이지가 있음(더 새 OMC 형식)
    - 제목이 가리키는 페이지 파일이 있는데 프론트매터를 읽을 수 없음(OMC 는 덮어써서 본문을 잃는다)
    - 제목이 가리키는 페이지가 UTF-8 이 아님(cp949 등). 사용자에게 UTF-8 로 저장해 달라고 한 뒤 다시 실행한다
  - `<위키 폴더>/.obsidizer` 가 있으면 대체 경로가 바뀐 페이지마다 obsidizer 캐노니컬라이저를 직접 부른다. obsidizer 훅은 MCP 호출만 보고 Bash 호출은 보지 않기 때문이다.
- 쓰기(`wiki_ingest`)가 연결 오류로 끝나면 바로 다시 쓰지 않는다.
  - 위키 폴더(보통 `.omc/wiki/`)의 `log.md` 끝을 먼저 본다. 호출한 뒤의 시각으로 그 제목의 `Created new page "<title>"` 또는 `Updated "<title>" with new content` 항목이 있으면 이미 쓰였다.
  - 그런 항목이 없을 때만 대체 경로로 다시 쓴다. ingest 는 덧붙이기라 두 번 쓰면 같은 Update 절이 둘 생기기 때문이다.
- 한 번 대체 경로로 바꾸면 이 실행이 끝날 때까지 대체 경로만 쓴다.
- 위키 파일을 손으로 쓰지 않는다(목차와 이력이 어긋난다). 손으로 쓸 일은 대체 경로가 대신한다.

**Codex:** `wiki_*` MCP 도 ToolSearch 도 없다. OMX 의 `omx wiki` CLI 가 같은 도구 이름과 입력을 받는다. 위키 폴더는 `.omc/wiki/` 가 아니라 프로젝트 루트의 `omx_wiki/` 다.
```bash
omx wiki wiki_list --json
omx wiki wiki_query --input '{"query":"<키워드>","tags":["<태그>"]}' --json
omx wiki wiki_ingest --input "$(cat <JSON 파일>)" --json
```
- 아래 단계의 `wiki_xxx({...})` 는 Codex 에서 `omx wiki wiki_xxx --input '<같은 JSON>' --json` 이다.
- 본문에 작은따옴표나 줄바꿈이 많으면 JSON 을 파일로 쓰고 `--input "$(cat <파일>)"` 로 넘긴다. 셸 인용이 깨지지 않게 하기 위해서다(bash).
- Windows 에서 PowerShell 로 `omx` 를 부를 때: Windows PowerShell 5.1 은 `omx.cmd` 에 넘기는 인자에서 큰따옴표를 지우고,
  공백에서 인자를 나누고, 한글을 깨뜨린다(Windows 박스 실측). 그래서 JSON 을 아래 `Arg` 로 바꿔 넘긴다.
  본문 속 큰따옴표와 공백, ASCII 밖 글자, cmd 가 읽는 `% & | < > ^ !` 는 `\uXXXX` 로, JSON 구조의 큰따옴표는 `\"` 로 바꾼다.
  따옴표(홀수 개 포함), 역슬래시, `%TEMP%`, `&`, 한글, 줄바꿈이 든 본문도 그대로 왕복하고 명령으로 읽히지 않는다(박스 실측).
  본문은 작은따옴표 here-string 에 넣는다. 여는 `@'` 는 줄 끝에, 닫는 `'@` 는 줄 맨 앞에 둔다. 큰따옴표 문자열은 PowerShell 이 백틱과 `$` 를 풀어 본문이 깨진 채 저장된다.
  ```powershell
  function Arg([string]$s) {
    $a = [regex]::Replace($s, '(?<!\\)((?:\\\\)*)\\"', '${1}\u0022')
    $a = [regex]::Replace($a, '[^\x21-\x7E]|[%&|<>^!]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
    $a -replace '(\\*)"', '${1}${1}\"'
  }
  $body = @'
  <본문>
  '@
  $j = @{ title = '<영문 제목>'; content = $body; tags = @('<태그>'); category = 'pattern' } | ConvertTo-Json -Compress
  omx wiki wiki_ingest --input (Arg $j) --json
  omx wiki wiki_query --input (Arg '{"query":"<키워드>"}') --json
  ```
- 인자 하나는 Linux 에서 128KB 를 넘지 못한다. 본문이 그보다 크면 페이지를 나눈다.
- `omx wiki` 는 작업 폴더에만 쓰므로 샌드박스 승인이 필요 없다(Codex 0.144.5, OMX 0.20.2 에서 확인).
- 먼저 `omx` 가 있는지 본다(bash `command -v omx`, PowerShell `Get-Command omx -ErrorAction SilentlyContinue`). 있으면 위의 `omx wiki` 를 쓴다.
- `omx` 가 없으면 banker 대체 경로를 쓴다. 이 스킬 폴더의 `wiki.mjs` 를 `--profile=omx` 로 부른다(`<스킬 폴더>` 는 이 SKILL.md 가 있는 폴더의 절대경로).
  OMX 0.20.2 의 위키 도구 7개를 node 내장 모듈만으로 다시 구현했다. 같은 도구 이름과 입력을 받고, 같은 `omx_wiki/` 에 같은 형식, 같은 한글 슬러그, 같은 잠금 폴더로 쓰며, `omx wiki ... --json` 과 같은 JSON 을 낸다.
  ```bash
  node "<스킬 폴더>/wiki.mjs" wiki_list --profile=omx --json
  node "<스킬 폴더>/wiki.mjs" wiki_ingest --profile=omx --input-file <JSON 파일> --json --report=wiki.mjs
  ```
  - 아래 단계의 `wiki_xxx({...})` 는 대체 경로에서 `node "<스킬 폴더>/wiki.mjs" wiki_xxx --profile=omx --input-file <같은 JSON 을 쓴 파일> --json` 이다. `wiki_ingest` 에는 늘 `--report=wiki.mjs` 를 더한다. JSON 줄 뒤에 lint 까지 돌려 보고에 옮길 줄을 낸다.
  - 종료 코드는 0 성공, 1 도구 오류(출력 `{"error":"..."}` 가 이유), 2 사용법 오류다.
  - 지금 폴더(또는 입력의 `workingDirectory`)의 `omx_wiki/` 에 쓴다. `omx wiki` 와 같고, git 은 보지 않는다. 부르기 전에 지금 폴더가 프로젝트 루트인지 확인한다.
  - JSON 파일은 편집 도구로 UTF-8 로 쓴다. 인자가 아니라 파일로 넘기므로 PowerShell 에서도 위의 `Arg` 변환이 필요 없다.
  - 입력 길이는 도구 스키마대로 검사한다(OMX 는 검사하지 않는다). 넘으면 1 로 끝나고 아무것도 쓰지 않는다.
  - OMX 와 다르게 멈추는 곳이 셋 있다. 셋 다 1 로 끝나고 파일을 바꾸지 않는다. 멈추면 위키 파일을 손으로 고치지 말고 보고한다.
    - 위키에 `schemaVersion` 이 1 보다 큰 페이지가 있음
    - 제목이 가리키는 페이지 파일이 있는데 프론트매터를 읽을 수 없음(BOM 으로 시작하는 파일 포함. OMX 는 덮어써서 본문을 잃는다)
    - 제목이 가리키는 페이지가 UTF-8 이 아님(cp949 등). 사용자에게 UTF-8 로 저장해 달라고 한 뒤 다시 실행한다
  - `omx_wiki/.obsidizer` 가 있으면 대체 경로가 바뀐 페이지를 obsidizer 캐노니컬라이저에 직접 넘긴다. Codex 의 obsidizer 훅은 `omx wiki` 명령만 보기 때문이다.
- `omx wiki` 쓰기(`wiki_ingest`, `wiki_add`)가 JSON 답 없이 오류로 끝나면 바로 대체 경로로 다시 쓰지 않는다.
  - `omx_wiki/log.md` 끝을 먼저 본다. 호출한 뒤의 시각으로 그 제목의 `Created new page "<title>"` 또는 `Updated "<title>" with new content` 항목이 있으면 이미 쓰였다.
  - 그런 항목이 없을 때만 대체 경로로 다시 쓴다. ingest 는 덧붙이기라 두 번 쓰면 같은 Update 절이 둘 생긴다.
- 한 번 대체 경로로 바꾸면 이 실행이 끝날 때까지 대체 경로만 쓴다.
- 위키 파일을 손으로 쓰지 않는다(목차와 이력이 어긋난다). `node` 도 없으면 멈추고 OMX 설치를 안내한다.

### 1) 무엇을 남길지 식별
이번 작업의 산출에서 다음을 추린다:
- **아키텍처/설계 결정**과 그 이유(대안 포함) → `architecture` / `decision`.
- **디버깅 근본원인 + 증상 + 재현 + 수정 + 교훈** → `debugging`.
- **재사용 가능한 패턴/불변식** → `pattern`.
- **환경·운영 함정**(빌드/재기동/인증/포트/로그 등) → `environment`.
- **명명·구조 규칙** → `convention`. 외부 링크/티켓 → `reference`.
- **범위 외 finding**(이번엔 안 고쳤지만 알아야 할 것)도 명시적으로.
"왜/어떻게 적용"이 핵심 — 코드만 봐선 모르는 맥락을 남긴다.

### 2) 기존 페이지 확인 (중복 방지)
`wiki_list()` 로 목차를 보고, 주제 키워드로 `wiki_query({query, tags})` 한다.
관련 페이지가 있으면 **같은 title로 ingest** 해 병합(`wiki_ingest`는 append 전략 — 같은
title이면 교체가 아니라 추가).

### 3) 페이지 단위로 응축
- **한 페이지 = 한 주제.** 크면 여러 페이지로 쪼개고 `[[slug]]` 로 상호 링크.
- **title은 영문**으로(슬러그가 title에서 생성되므로 한글 title은 슬러그가 불안정 →
  cross-link 깨짐 위험). 본문은 한글로 충실히.
- 슬러그 규칙: 소문자 + 하이픈(예: title "ThreadPool Deadlock Acquire-Before-Pool"
  → slug `threadpool-deadlock-acquire-before-pool`). 콜론/특수문자는 제거됨.
  - title 은 ASCII 만으로 짧게 짓는다. slug 가 64자를 넘거나 title 에 ASCII 아닌 글자가 있으면 OMC 5.27 이상은 이름 끝에 16자 해시를 붙이고, 그 전 판은 잘라 낸다. 어느 쪽인지 짐작하지 말고 저장 응답의 `Created:`, `Updated:` 뒤 파일 이름을 slug 로 쓴다.
- 표·코드블록·파일경로(`path:line`)로 증거 밀도 높게. 추측 금지, 검증된 사실만.
- 증상과 재현에 드는 예(시각, 날짜, 입력, 결과)는 실제 실패 출력에서 옮긴다. 머리로 만들지 않는다. 적재하기 전에 예마다 그 출력과 대조한다.

### 4) 적재
```
wiki_ingest({
  title: "<영문 제목>",
  content: "<한글 본문 (max 50KB)>",
  tags: ["<검색 태그>", ...],      // 최대 20개
  category: "architecture|decision|pattern|debugging|environment|convention|reference",
  sources: ["path/to/file.py", ".omc/plans/...", "URL"],   // 출처
  confidence: "high|medium|low"
})
```
관련 페이지는 본문에 `[[related-slug]]` 로 연결한다. 페이지가 여러 개면 순차 ingest 하되,
앞 페이지의 cross-link 슬러그가 뒤 페이지 슬러그와 일치하도록 영문 title을 먼저 확정한다.
저장 응답의 파일 이름이 미리 쓴 slug 와 다르면, 그 slug 를 쓴 페이지의 링크를 응답의 이름으로 고친다.

### 5) 검증
쓴 페이지마다 저장된 파일을 읽어(Windows PowerShell 은 `Get-Content -Encoding UTF8`) 백틱, `$`, 한글이 든 줄이 보낸 본문과 같은지 본다. `wiki_lint` 는 깨진 본문을 잡지 못한다.
깨졌으면 응답의 `Created`(Codex 는 `created`)에 든 새 페이지만 `wiki_delete` 로 지우고 다시 적재한다. 기존 페이지에 더한 것이면 지우지 않고, 바른 본문을 다시 적재한 뒤 깨진 절이 남은 페이지를 보고에 적는다.

쓴 길과 상관없이 마지막에 lint 를 돌려 `답에 그대로 옮길 줄:` 을 받는다. 쓴 쪽마다 `--page` 를 하나씩 준다. 대체 경로로 한 쪽만 썼으면 `wiki_ingest --report` 가 이미 냈다.
```bash
node "<스킬 폴더>/wiki.mjs" wiki_lint --report=mcp --page=<쪽 파일 이름>                       # OMC MCP 도구로 썼을 때. 대체 경로면 --report=wiki.mjs
node "<스킬 폴더>/wiki.mjs" wiki_lint --profile=omx --json --report=omx --page=<쪽 파일 이름>    # omx wiki 로 썼을 때. 대체 경로면 --report=wiki.mjs
```
깨진 링크(`broken-ref`)가 있으면 슬러그를 맞춰 다시 ingest 하고 이 명령을 다시 돌린다.

**environment.md 위생 (이식 가능 셀프힐 — Claude Code 만. Codex 의 `omx_wiki/` 에는 이 파일이 생기지 않으므로 건너뛴다).**
`.omc/wiki/environment.md` 는 append_wiki 가 아니라 OMC **SessionStart hook**
(`hooks/wiki/session-hooks`)이 `project-memory.json` 에서 자동생성한다. OMC 5.8.4, 5.27.0, 5.29.1 의 이 hook 에는(5.8.9, 5.8.10 은 해당 없음) **알려진 버그**가
하나 남아 있다. `## Build Commands` 반복문이 `if (val)` 만 보고 객체형 `build` 값(예: `scripts`)을 그대로 문자열화해
`[object Object]` 로 남긴다(`session-hooks.ts:320-325`). `techStack.frameworks`(객체 `{name,version}` 배열)는 5.8.4 에서
`languages` 와 같은 `.map(name)` 으로 고쳐졌다(`session-hooks.ts:308-313`). 그보다 옛 판에서는 `**Frameworks:**` 줄에도
`[object Object]` 가 남는다. append_wiki 실행 시 이 파일에 `[object Object]` 가 보이면 정화한다:
- `## Build Commands` 의 객체형 값 줄(예: `- **scripts:** ` 뒤 `[object Object]`) → 삭제(문자열 command 만 남긴다).
- (옛 판만) `**Frameworks:**` 줄 → `project-memory.json` 의 `techStack.frameworks[].name` 들을 `, ` 로 조인한 값으로 교체.
project-memory 가 안 바뀌면 hook 은 재생성을 건너뛰므로(`existing.updated >= pm.lastScanned`) 정화가 유지된다.

- **근본 해결(선택·권장 — 그 시스템에서 1회 영구).**
  `find ~/.claude/plugins -path '*hooks/wiki/session-hooks*'` 로 소스(`.ts`)와 **dist 실행본(`.js`)** 을 찾아,
  build 루프의 `if (val)` 가드를 `if (typeof val === 'string' && val)` 로 바꾼다.
  옛 판에서 `ts.frameworks.join(` 이 보이면 그것도 `languages` 와 같은
  `.map(f => typeof f === 'string' ? f : f?.name).filter(Boolean).join(', ')` 패턴으로 바꾼다.
  🔴 **dist(.js)까지 고쳐야 실제 반영**(hook 은 dist 를 실행). 패턴이 없으면(이미 수정/버전 변경) 건너뛴다.
  단 플러그인 업데이트 시 덮어써지므로, 영구·전파를 원하면 upstream(oh-my-claudecode)에 동일 패치를 리포트한다.

### 6) 보고 (한글)
- 마지막 `답에 그대로 옮길 줄:` 아래의 줄 전부. 쪽, 쓴 경로, lint 의 숫자가 들어 있다. 숫자를 빼거나 다시 세지 않는다.
- 쓴 경로: OMC MCP 도구인지 banker 대체(`wiki.mjs`)인지. Codex 는 `omx wiki` 인지 banker 대체(`wiki.mjs --profile=omx`)인지. 대체 경로였으면 고른 까닭(스키마 없음, 연결 실패 안내, 연결 오류, `omx` 없음)도 적는다.
- environment.md 위생: `[object Object]` 정화 여부(및 hook 소스 근본패치 시 그 사실).
- 저장 위치는 실제로 쓴 곳을 적는다. Claude Code 는 `.omc/wiki/*.md`, Codex 는 `omx_wiki/*.md` 다. git 이 무시하는지는 그 줄의 `git status` 결과대로 적고 짐작하지 않는다. 목차 `index.md`, 이력 `log.md`.

## 작성 원칙
- **삭제보다 보존, 중복보다 병합.** 같은 주제는 새 페이지 대신 기존 페이지에 append.
- **비자명성 우선.** "왜 이렇게 했나 / 어떤 함정이 있었나 / 어떻게 재현·검증했나".
- **증거 기반.** 파일:라인, 명령, 측정값, 테스트명으로 뒷받침.
- **상호 링크 적극.** 아키텍처 ↔ 디버깅 ↔ 환경 페이지를 `[[slug]]`로 엮는다.
- wiki는 키워드+태그 검색(벡터 임베딩 없음)이므로 **검색 가능한 tags**를 충분히 단다.
