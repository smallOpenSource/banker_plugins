---
name: compact-wiki
description: "`omx_wiki/` 페이지를 OMX 의 `omx wiki` CLI(없으면 banker 의 wiki.mjs)로 무손실 정리. 중복은 지우고, 낡은 내용은 새 내용으로 대체하고, 겹치는 페이지는 병합. 'compact-wiki'/'위키 정리'/'위키 압축'/'wiki 중복 제거'/'위키 병합' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# compact-wiki — wiki 정리·압축 (무손실)

**답의 언어:** 사용자에게 하는 답은 한글로 쓴다(도구명, 슬러그, 경로는 원문 그대로). 명령만 받았을 때도 한글이고, 사용자가 다른 언어로 말했으면 그 언어로 쓴다. 위키 본문의 언어를 바꾸라는 뜻이 아니다.

`append-wiki` 가 `.omc/wiki/` 에 누적한 지식을 **중복 제거·supersede·병합**으로 압축한다.
append-wiki 가 "쌓기"라면 이 스킬은 "정리"다. 두 스킬 모두 Claude Code 는 OMC `wiki_*` MCP 도구로 `.omc/wiki/` 를,
Codex 는 OMX 의 `omx wiki` CLI 로 `omx_wiki/` 를 다룬다.
아래의 `.omc/wiki` 는 Codex 에서 `omx_wiki` 로 읽는다.

> ★**불변식 — 지식 무손실**: 이 스킬의 모든 destructive 동작(병합 후 삭제·supersede)은
> **스냅샷 → 병합본 작성 → 병합본이 원본의 모든 고유 사실을 담았는지 검증 → 그 다음에만 삭제**
> 순서를 따른다. 검증 전 삭제 금지. 애매하면 보존(삭제하지 않음).
> 예외는 남길 페이지의 본문을 바꿔 쓸 때뿐이다. 5단계의 "본문 바꿔 쓰기" 순서로만 한다.

## 먼저 지킬 관문 (도우미 `compact.mjs`)

`<S>` 는 이 스킬 폴더다. Codex 는 두 명령 모두에 `--profile=omx` 를 붙인다. 프로젝트 폴더에서 돌린다. 인자는 PowerShell 이 쉼표에서 나누지 않게 통째로 따옴표로 감싼다.

| 때 | 명령 | 지킬 것 |
|---|---|---|
| 맨 처음 | `node "<S>/compact.mjs" snapshot` | 도구 준비와 `wiki_lint` 보다 먼저(lint 도 `log.md` 에 씀). 나온 스냅샷 경로와 "두 쪽 이상에 있는 문장" 을 적어 둠 |
| 흡수한 페이지를 지우기 전 | `node "<S>/compact.mjs" check "--snapshot=<경로>" "--without=<지울 슬러그,...>"` | 종료 코드 0 이 아니면 `wiki_delete` 하지 않음. 0 이면 함께 나온 본문을 끝까지 읽음 |
| 맨 끝 | `node "<S>/compact.mjs" check "--snapshot=<경로>"` | 종료 코드 0 이 아니면 "끝났다", "모두 보존했다" 고 하지 않음 |

- **옛 정보를 새 정보로 바꾸는 항목(supersede)이 하나라도 있으면, 첫 `wiki_ingest` 나 `wiki_delete` 전에 4단계 표를 보이고 답을 받는다.** 질문 도구가 없다는 것만으로 물을 수 없는 실행으로 보지 않는다. 그때는 표를 보이고 `계획만(승인 대기)` 로 끝낸다.
  - 사용자가 이미 묻지 말고 끝까지 하라고 했거나 다른 스킬이 이어서 부른 실행이면 묻지 않고 진행한다. 옛 문장은 "과거 경위" 에 원문 그대로 남기고, 묻지 않고 옮긴 항목을 보고의 `확인할 것` 에 적는다.
- **`wiki_delete` 를 읽기나 `check` 와 한 명령에 묶지 않는다.** 묶으면 결과를 보기 전에 지워진다. 읽은 내용과 종료 코드 0 을 본 뒤, 따로 부르는 다음 명령에서만 지운다. 함께 불러도 되는 것은 "본문 바꿔 쓰기" 3 의 `wiki_delete` 와 `wiki_ingest` 뿐이다. 새 본문 파일을 쓰는 일은 거기에도 묶지 않는다.
- `check` 는 스냅샷의 문장, 태그, 출처를 하나씩 새 위키에서 찾는다. 종료 코드 1 은 남은 것이 있다는 뜻이다.
  - 빠진 것: 원래 문장을 정본에 **그대로** 넣는다. 새 값과 부딪치는 옛 값만 "과거 경위" 절에 넣는다.
  - 없어질 쪽을 가리키는 링크: 정본 슬러그로 바꾼다.
  - 두 쪽 이상에 남은 문장: 주제에 맞는 한 쪽에만 남긴다. `--without` 을 준 `check` 는 보이기만 하고, 맨 끝의 `check` 는 종료 코드 1 로 센다.
  - 말이 바뀐 문장: 종료 코드에 들지 않는다. 두 줄을 읽고 뜻이 달라졌으면 원래 문장으로 되돌린다.
  - 없어진 제목: 종료 코드에 들지 않는다. 제목에만 있던 날짜, 판 번호, 결정이 있으면 정본에 넣는다.
- `--without` 을 준 `check` 는 종료 코드 0 일 때 스냅샷과 본문이 달라진 쪽의 본문을 함께 보인다. 쪽마다 `==== <파일> 끝 ====` 줄이 보여야 다 읽은 것이다. 그 줄이 없거나 `본문을 보이지 않은 쪽` 에 든 쪽은 지우기 전에 `wiki_read` 로 끝까지 읽는다.
- `"--approved=<id,...>"` 는 사용자가 버리거나 그대로 두라고 한 항목만 넘긴다. 넘긴 항목은 보고에 적는다.
- **스냅샷은 이 스킬이 지우지 않는다.** 계획이나 결과를 승인하는 말은 스냅샷을 지우라는 말이 아니다. 사용자가 스냅샷을 지우라고 말할 때만 지운다.
- `node` 가 없으면 위키 폴더를 통째로 복사하고(Claude Code `.omc/wiki.bak-<시각>`, Codex `.omx/wiki.bak-<시각>`) 문장마다 직접 대조한다. 보고에 도우미 없이 대조했다고 적는다.

## 언제 쓰나
- wiki 페이지가 늘어 **같은 주제가 여러 페이지로 흩어졌거나**, 과거 결정과 갱신된 결정이 **공존**해 혼란스러울 때.
- 사용자가 "compact-wiki", "위키 정리/압축", "wiki 중복 제거/병합", "오래된 위키 최신으로" 요청할 때.
- `wiki_lint` 가 stale/oversized/중복 신호를 낼 때.

## 쓰지 않을 때
- wiki 가 작고 중복이 없을 때(불필요).
- 새 지식 "기록"이 목적 → `append-wiki`.
- 단일 페이지 오타 수정 → `wiki_ingest` 직접.

## 워크플로우

### 0) wiki 도구 준비 (런타임마다 다름 — 먼저)
**Claude Code:** `wiki_*` 는 deferred MCP 도구다. 호출 전 ToolSearch로 스키마 로드:
```
ToolSearch(query="select:mcp__plugin_oh-my-claudecode_t__wiki_list,mcp__plugin_oh-my-claudecode_t__wiki_query,mcp__plugin_oh-my-claudecode_t__wiki_read,mcp__plugin_oh-my-claudecode_t__wiki_ingest,mcp__plugin_oh-my-claudecode_t__wiki_delete,mcp__plugin_oh-my-claudecode_t__wiki_lint")
```

그다음 어느 경로로 쓸지 고른다. 규칙은 append_wiki 0단계와 같다.
- 스키마 6개가 모두 돌아오면 OMC MCP 도구를 쓴다.
- 아래 중 하나면 banker 대체 경로를 쓴다.
  - 스키마가 하나라도 돌아오지 않음
  - 세션에 `plugin:oh-my-claudecode:t` 연결 실패 안내가 있음
  - 첫 호출 `wiki_list()` 가 연결 오류로 끝남
- 대체 경로는 append_wiki 스킬 폴더의 `wiki.mjs` 다. OMC 의 위키 도구 7개를 같은 이름, 같은 입력, 같은 `.omc/wiki`, 같은 잠금으로 다시 구현했다(5.8.4 기준. 파일 이름은 5.29.1 까지의 두 규칙을 모두 찾음).
  - 위치: Claude Code 플러그인과 Codex 플러그인 길 `<S>/../append_wiki/wiki.mjs`, Codex npm 길 `<S>/../banker-append_wiki/wiki.mjs`(`<S>` 는 이 스킬 폴더).
  - 아래 단계의 `wiki_xxx({...})` 는 `node "<S>/../append_wiki/wiki.mjs" wiki_xxx --input-file <같은 JSON 을 쓴 파일>` 이다. 짧은 JSON 은 `--input '<json>'` 도 된다. 병합본처럼 긴 본문은 파일로 넘긴다.
  - 종료 코드는 0 성공, 1 도구 오류(출력 글이 이유), 2 사용법 오류다.
  - Bash 의 지금 폴더를 세션 폴더로 본다. 부르기 전에 지금 폴더가 이 세션의 프로젝트 안인지 확인한다.
  - OMC 와 다르게 멈추는 곳이 넷 있다. 넷 다 1 로 끝나고 파일을 바꾸지 않는다. 멈추면 위키 파일을 손으로 고치지 말고 보고한다.
    - 위키에 `schemaVersion` 이 1 보다 큰 페이지가 있음: ingest 와 delete 를 하지 않음
    - 정본 제목이 가리키는 페이지 파일이 있는데 프론트매터를 읽을 수 없음
    - 정본 제목이 가리키는 페이지가 UTF-8 이 아님(cp949 등). 사용자에게 UTF-8 로 저장해 달라고 한 뒤 다시 실행한다
    - `wiki_delete` 로 `index.md`, `log.md`, `environment.md` 를 지우려 함
- 쓰기(`wiki_ingest`, `wiki_delete`)가 연결 오류로 끝나면 바로 다시 하지 않는다. 위키 폴더의 `log.md` 끝에 호출한 뒤의 시각으로 그 항목(`Created new page "<title>"`, `Updated "<title>" with new content`, `Deleted page "<file>"`)이 있는지 먼저 본다. 있으면 이미 된 것이다. ingest 를 두 번 하면 같은 Update 절이 둘 생긴다.
- 한 번 대체 경로로 바꾸면 이 실행이 끝날 때까지 대체 경로만 쓴다. 8단계 보고에 어느 경로로 썼는지(OMC MCP 또는 banker 대체) 적는다.
- Codex 는 아래 `omx wiki` 를 쓰고, `omx` 가 없을 때만 같은 `wiki.mjs` 를 `--profile=omx` 로 쓴다(아래).

**Codex:** `wiki_*` MCP 도 ToolSearch 도 없다. `omx wiki` CLI 가 같은 도구 이름과 입력을 받는다(`wiki_list`, `wiki_query`, `wiki_read`, `wiki_ingest`, `wiki_delete`, `wiki_lint`).
```bash
omx wiki wiki_list --json
omx wiki wiki_read --input '{"page":"<slug>"}' --json
omx wiki wiki_ingest --input "$(cat <JSON 파일>)" --json
omx wiki wiki_delete --input '{"page":"<slug>"}' --json
```
- 아래 단계의 `wiki_xxx({...})` 는 Codex 에서 `omx wiki wiki_xxx --input '<같은 JSON>' --json` 이다. `page` 는 슬러그나 파일 이름(`<slug>.md`)을 받는다.
- 병합본처럼 긴 본문은 JSON 을 파일로 쓰고 `--input "$(cat <파일>)"` 로 넘긴다. 셸 인용이 깨지지 않게 하기 위해서다(bash).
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
- `omx wiki` 와 스냅샷은 작업 폴더에만 쓰므로 샌드박스 승인이 필요 없다(Codex 0.144.5, OMX 0.20.2 에서 확인).
- 먼저 `omx` 가 있는지 본다(bash `command -v omx`, PowerShell `Get-Command omx -ErrorAction SilentlyContinue`). 있으면 위의 `omx wiki` 를 쓴다.
- `omx` 가 없으면 banker 대체 경로를 쓴다. append_wiki 스킬 폴더의 `wiki.mjs` 를 `--profile=omx` 로 부른다. OMX 0.20.2 의 위키 도구 7개를 같은 이름, 같은 입력, 같은 `omx_wiki/`, 같은 잠금 폴더, 같은 JSON 답으로 다시 구현했다.
  - 위치: Codex 플러그인 길 `<S>/../append_wiki/wiki.mjs`, Codex npm 길 `<S>/../banker-append_wiki/wiki.mjs`(`<S>` 는 이 스킬 폴더).
  - 아래 단계의 `wiki_xxx({...})` 는 `node "<S>/../append_wiki/wiki.mjs" wiki_xxx --profile=omx --input-file <같은 JSON 을 쓴 파일> --json` 이다(Codex npm 길은 `<S>/../banker-append_wiki/wiki.mjs`).
  - 종료 코드는 0 성공, 1 도구 오류(출력 `{"error":"..."}` 가 이유), 2 사용법 오류다.
  - 지금 폴더(또는 입력의 `workingDirectory`)의 `omx_wiki/` 에 쓴다. `omx wiki` 와 같고, git 은 보지 않는다. 부르기 전에 지금 폴더가 프로젝트 루트인지 확인한다.
  - JSON 파일은 편집 도구로 UTF-8 로 쓴다. 인자가 아니라 파일로 넘기므로 PowerShell 에서도 위의 `Arg` 변환이 필요 없다.
  - 입력 길이는 도구 스키마대로 검사한다(OMX 는 검사하지 않는다). 넘으면 1 로 끝나고 아무것도 쓰지 않는다.
  - OMX 와 다르게 멈추는 곳이 셋 있다. 셋 다 1 로 끝나고 파일을 바꾸지 않는다. 멈추면 위키 파일을 손으로 고치지 말고 보고한다.
    - 위키에 `schemaVersion` 이 1 보다 큰 페이지가 있음: ingest 와 delete 를 하지 않음
    - 정본 제목이 가리키는 페이지 파일이 있는데 프론트매터를 읽을 수 없음(BOM 으로 시작하는 파일 포함)
    - 정본 제목이 가리키는 페이지가 UTF-8 이 아님(cp949 등). 사용자에게 UTF-8 로 저장해 달라고 한 뒤 다시 실행한다
- `omx wiki` 쓰기(`wiki_ingest`, `wiki_delete`)가 JSON 답 없이 오류로 끝나면 바로 대체 경로로 다시 하지 않는다. `omx_wiki/log.md` 끝에 호출한 뒤의 시각으로 그 항목(`Created new page "<title>"`, `Updated "<title>" with new content`, `Deleted wiki page <file>`)이 있는지 먼저 본다. 있으면 이미 된 것이다.
- 한 번 대체 경로로 바꾸면 이 실행이 끝날 때까지 대체 경로만 쓴다. 위키 파일을 손으로 지우거나 쓰지 않는다(목차와 이력이 어긋난다). `node` 도 없으면 멈추고 OMX 설치를 안내한다.

### 1) 스냅샷 (★안전망 — 0단계보다 먼저)
위 관문의 `snapshot` 을 돌린다. 원본과 바이트까지 같은지 스크립트가 확인하고 경로를 알려 준다.
Codex 의 스냅샷은 `.omx/` 아래에 둔다. OMX 가 `omx_wiki/` 를 커밋 대상으로 보아 옆의 백업 폴더가 커밋에 섞일 수 있기 때문이다.
종료 코드 2 는 위키가 없거나 비었다는 뜻이다. `wiki_list` 가 다른 폴더의 위키를 보이면 `--wiki=<그 폴더>` 로 다시 돌리고, 아니면 정리할 것이 없다고 알리고 멈춘다.

### 2) 인벤토리 + 현재 상태 채증
- `wiki_list()` 로 전 페이지·슬러그·태그·크기 목록.
- `wiki_lint()` 로 broken link/orphan/stale/oversized 베이스라인 기록.
- 전 페이지를 `wiki_read` 로 읽는다. 겹치는 사실은 제목과 태그로는 보이지 않는다.

### 3) 클러스터링 (무엇을 합칠지)
페이지를 다음 4종 후보로 분류한다(`wiki_query` 로 주제·태그 겹침 확인):
- **중복(duplicate)**: 같은 주제를 다룬 2+ 페이지 → 한 정본으로 병합.
- **supersede(과거↔최신)**: 같은 대상의 옛 정보와 갱신 정보 공존 → 최신을 정본으로 하고, 옛 페이지의 문장은 6단계대로 본문과 "과거 경위" 로 나눠 흡수.
- **관련(related)**: 쪼개졌지만 한 주제로 묶는 게 나은 페이지들 → 통합(단 페이지가 50KB 넘게 비대해지면 쪼갠 채 `[[link]]`만 강화).
- **겹치는 사실(overlap)**: 주제가 다른 페이지들이 같은 사실을 적음 → 페이지는 합치지 않는다. 그 사실의 주제에 맞는 페이지 하나에만 남기고, 다른 페이지에서는 그 문장을 빼고 `[[link]]` 를 둔다. `snapshot` 이 보인 문장은 모두 여기에 넣고, 말이 다른 겹침은 읽어서 더한다.

### 4) 병합 계획 제시
클러스터별로 **정본 title/slug + 흡수 대상 + supersede 판정**을, 겹치는 사실은 문장마다 **남길 페이지 + 뺄 페이지**를 표로 사용자에게 보고. supersede 가 하나라도 있으면 관문대로 답을 받은 뒤에만 5단계로 간다. broad/위험 결정도 사용자 승인.

### 5) 병합 실행 (★무손실 순서 — 클러스터마다)
**본문 바꿔 쓰기.** 같은 title 의 `wiki_ingest` 는 본문을 바꾸지 않고 끝에 `## Update` 절을 덧붙인다. 정본에 병합본을 넣거나, 문장을 빼거나, 링크를 바꿀 때는 이 순서로 한다.
1. 새 본문을 다 쓰고, 그 페이지의 고유 사실이 모두 있는지 원본과 대조한다. 첫 줄에 `# 제목` 을 넣지 않는다(도구가 붙임). 본문을 파일로 넘기는 길이면 여기서 그 파일을 쓴다.
2. 스냅샷에 그 페이지가 있는지 확인한다.
3. 그 페이지를 `wiki_delete` 하고 바로 `wiki_ingest` 한다. 본문 파일은 쓰기가 성공한 결과를 본 다음 명령에서만 `wiki_delete` 한다. 파일 쓰기와 `wiki_delete` 를 한꺼번에 부르지 않는다. title, category, confidence 는 원본 값, tags 와 sources 는 합집합이다.
4. `wiki_read` 로 읽어 스냅샷의 원본과 대조한다. ingest 가 실패했거나 빠진 것이 있으면 다른 일보다 먼저 스냅샷을 보고 다시 넣는다.
- 응답의 파일 이름이 전과 다르면 그 페이지를 가리키던 링크도 바꾼다. `created` 는 오늘로 바뀌므로 보고에 적는다.

클러스터마다:
1. **원본 전량 read**: 흡수 대상 모든 페이지를 `wiki_read` 로 끝까지 읽는다(요약본 신뢰 금지).
2. **병합본 작성(합집합)**: 모든 고유 사실·결정·함정·코드·`path:line`·출처·태그·`[[link]]`를 **빠짐없이** 한 정본에 모은다. 문장은 다듬지 말고 원래 글 그대로 옮긴다. 충돌(옛↔새)은 **최신을 본문, 부딪치는 옛 값은 "과거 경위" 노트로 보존**(무근거 폐기 금지, 6단계). 단순 중복 문장만 1회로 축약.
3. **정본 ingest**: `wiki_ingest({title: <정본 영문 title>, …, sources: <원본들의 sources 합집합>, tags: <합집합>})`. 정본 title 의 페이지가 이미 있으면 위의 "본문 바꿔 쓰기" 로 넣는다.
4. **검증(삭제 전 필수)**: 관문의 `check` 를 `--without` 과 함께 돌린다. 0 이 나올 때까지 고치고 다시 돌린다. 0 이면 함께 나온 병합본의 본문을 끝까지 읽어, 흡수한 사실이 맞는 자리에 있는지 본다. 그 전에는 **삭제 안 함**.
5. **cross-link 리포인트**(4 의 `check` 가 보인 링크): 삭제될 슬러그를 가리키는 `[[old-slug]]` 를 다른 페이지에서 찾아 정본 슬러그로 바꿔 쓴다(`wiki_query`/grep `.omc/wiki`). 정본 슬러그는 title 로 짐작하지 말고 저장 응답의 `Created:`, `Updated:` 뒤 파일 이름에서 읽는다(OMC 5.27 이상은 긴 제목과 ASCII 아닌 제목에 해시를 붙임).
6. **그 다음에만 삭제**: 4 의 종료 코드 0 을 읽은 다음 명령에서, 흡수된 잉여 페이지를 `wiki_delete`. (정본은 유지.)

### 6) supersede 처리
같은 페이지 내 과거/최신 공존이면: 최신을 본문 상단, 과거는 **"### 과거 경위(superseded)"** 절로 원래 문장 그대로 옮긴다. 줄이거나 버리는 것은 사용자가 허락한 항목만 하고, 그 id 를 `--approved` 로 넘긴다.
**새 값과 부딪치지 않는 사실은 옛 페이지에만 있었어도 본문에 둔다.** "과거 경위" 에 넣으면 이제 틀린 값으로 읽힌다. 지금도 맞는지 모르면 본문에 두고 보고에 적는다.

### 7) 최종 검증 (보고 의무)
- `wiki_lint()` 재실행 → broken link 0(특히 삭제 슬러그 잔존 0), orphan/stale 감소 확인.
- **무손실, 겹침 대조**: 관문의 마지막 `check` 를 돌려 종료 코드 0 을 확인한다. 빠진 것은 스냅샷을 보고 되살린다.
- 정본 슬러그로 모든 `[[link]]` 가 정상 해소되는지.

### 8) 보고 (한글)
**마지막 답은 한글로 쓴다(사용자가 다른 언어로 말했으면 그 언어).** 4단계에서 승인을 기다리며 끝내는 답도 같다. 아래 틀의 첫 줄로 시작하고 항목 이름을 그대로 쓴다(다른 언어로 답할 때는 틀도 그 언어로 옮긴다). `계획만` 이면 첫 줄 아래에 4단계의 표, 스냅샷 경로, 물을 것만 적는다.

```text
위키 정리: <완료 | 계획만(승인 대기) | 정리할 것 없음 | 미완료(까닭)>

- 합친 쪽: <흡수한 쪽과 정본. 없으면 없음>
- 겹친 문장: <남긴 쪽과 뺀 쪽. 없으면 없음>
- 과거 경위로 옮긴 옛 값: <옛 값과 새 값. 없으면 없음>
- 지운 쪽: <슬러그. 없으면 없음>
- 바꾼 링크: <쪽과 새 슬러그. 없으면 없음>
- 크기: <전>쪽 <전>바이트, 정리 뒤 <후>쪽 <후>바이트
- lint: <전>, 정리 뒤 <후>
- 마지막 check: 종료 코드 <0 | 1>. --approved 로 넘긴 항목 <없음 | id 와 문장>
- created 가 오늘로 바뀐 쪽: <없음 | 슬러그>
- 쓴 경로: <아래에서 고름>
- 확인할 것: <묻지 않고 과거 경위로 옮긴 항목, 지금도 맞는지 모르는 사실, 도우미 없이 대조한 것. 없으면 없음>
- 백업: <실제로 만든 경로>. 그대로 두었습니다. 지우려면 말씀해 주세요.
```

- 크기는 마지막 `check` 가 출력한 값이다(`index.md`, `log.md` 를 뺀 페이지의 합).
- 쓴 경로: OMC MCP 도구인지 banker 대체(`wiki.mjs`)인지. Codex 는 `omx wiki` 인지 banker 대체(`wiki.mjs --profile=omx`)인지.

## 작성 원칙 (append-wiki 와 정합)
- **보존 > 압축.** 압축은 중복·잡음 제거지 지식 삭제가 아니다. 고유 사실은 1건도 잃지 않는다.
- **삭제는 마지막.** 스냅샷 → 병합본 → 검증 → 삭제. 역순 금지.
- **충돌은 최신 우선, 옛 고유맥락 보존.** 단순 중복만 축약.
- **증거·링크 보존.** `path:line`·sources·`[[slug]]` cross-link 를 병합본에 모은다.
- **애매하면 멈춤.** 폐기 판단이 서지 않으면 보존하고 사용자에게 surface.
