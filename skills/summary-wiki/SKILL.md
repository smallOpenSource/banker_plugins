---
name: summary-wiki
description: "지금까지 쌓인 위키 페이지 전부를 `docs/` 아래 단일 파일로 개조식 요약. 사용자가 아는 지식과 위키 내용의 차이를 찾는 동기화 검토용. 읽기 전용이며, 낡은 목록을 줄 수 있는 `wiki_list` 대신 파일을 직접 열거함. 'summary-wiki'/'위키 요약'/'위키 지식 동기화'/'위키 digest' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# summary-wiki: 위키 전량을 docs/ 단일 파일로 개조식 요약 (sync 검토용)

위키는 세션을 넘어 쌓이지만, 사용자는 그 안의 무엇이 이미 아는 것이고 무엇이 처음 보는 것인지 알 방법이 없다.
이 스킬은 지금까지 쌓인 페이지 전부를 `docs/` 아래 **단일 파일**의 개조식 digest 로 접어, 훑는 것만으로 그 경계를 가를 수 있게 한다.

**목적이 형태를 규정한다.** 이건 위키의 축약본이 아니라 **차이를 식별하기 위한 sync 검토 도구**다. 그래서 항목은 훑을 수 있어야 하고, 항목마다 출처가 붙어 원본으로 갈 수 있어야 한다.

여기서 오작동의 대가는 요약이 조금 거친 것이 아니라 **조용한 누락**이다. 한 페이지가 빠져도 digest 는 멀쩡해 보이고 성공으로 보고된다. 사용자는 훑고 나서 "내가 모르는 게 없구나" 라고 결론짓지만, 놓친 페이지가 바로 그 결론이 틀린 이유다. 그래서 아래의 열거 규칙과 읽기 전용 규칙은 편의보다 우선한다. 답변은 한글(기술 토큰·슬러그·경로는 영문).

**런타임:** 위키의 **위치와 접근 경로가 두 런타임에서 다르다.** 이 스킬에서 가장 자주 잘못 복사되는 사실이다.

| | Claude Code (OMC) | Codex CLI (OMX) |
|---|---|---|
| 위키 위치 | `.omc/wiki/` | `omx_wiki/` (repo 레벨) |
| 접근 | `wiki_*` MCP 도구 | `omx wiki <tool> --input <json> --json` CLI |
| stale 인덱스 대응 | 도구 없음. 파일 직접 열거로 우회 | `wiki_refresh` 있음 |

- **Codex 에 `wiki_*` MCP 는 없다.** 형제 스킬(append_wiki·compact-wiki)의 caveat 문구 "uses wiki_* MCP (OMC/OMX)" 는 **부정확하다. 복사하지 마라.** 정확히는 `Claude = wiki_* MCP on .omc/wiki`, `Codex = omx wiki CLI on omx_wiki/` 다.
- OMX 의 `wiki_refresh` 는 OMC 에 없다. Codex 에서는 stale 인덱스를 도구로 고칠 수 있다. 다만 그건 완화책이지 이 스킬의 전제가 아니다.
- **비대칭이 이 스킬을 거의 건드리지 못한다.** 열거를 파일에서 하고(아래 "최대 함정") 본문을 파일 read 로 읽으면, 런타임 차이는 **디렉터리 경로 하나**로 줄어든다. 도구 계층은 여기서 의존 대상이 아니라 우회 대상이다.

## When to use
- 위키가 여러 세션에 걸쳐 쌓여, 사용자가 그 안에 무엇이 들었는지 더는 파악하지 못할 때.
- 자리를 비운 사이 에이전트가 기록한 지식을 사람이 따라잡아야 할 때.
- 사용자가 아는 것과 위키에 쌓인 것의 **차이**를 확인하려 할 때(이 스킬의 본래 목적).
- 위키 원본은 그대로 두고 훑을 사본만 필요할 때.
- 사용자가 `summary-wiki`/`위키 요약`/`위키 지식 동기화`/`위키 digest` 라고 할 때.

## When NOT to use
- **위키를 정리·압축하려 할 때.** 그건 `compact-wiki` 다. 아래 표를 보라.
- **새 지식을 기록할 때.** `append_wiki` 소관이다.
- **위키를 Obsidian 그래프로 정규화할 때.** `obsidizer` 소관이다.
- **사실 하나를 찾을 때.** `wiki_query` 나 grep 이 훨씬 싸다. digest 는 전수 훑기용이지 검색 인덱스가 아니다.
- **위키가 몇 장 안 될 때.** 원본을 직접 읽는 게 싸다. digest 관리 비용이 본전을 넘는다.

| | summary-wiki | compact-wiki |
|---|---|---|
| 위키에 대한 동작 | **읽기 전용** | **제자리 파괴적 변형**(스냅샷 → 병합 ingest → 검증 → 삭제) |
| 산출물 | `docs/` 아래 별도 digest | 위키 자신 |
| 페이지 수 | 그대로 | 줄어든다 |
| 목적 | 사람이 차이를 식별 | 위키의 중복 제거 |
| 되돌리기 | 파일 지우면 끝 | 백업에서 복원 |

둘을 섞지 마라. digest 를 만들다 "이왕 읽는 김에" 중복을 합치기 시작하면 그건 compact-wiki 이고, 이 스킬의 읽기 전용 보장이 그 자리에서 깨진다.

## 최대 함정: `wiki_list` 를 쓰지 마라

`wiki_list` 는 위키를 열거하지 않는다. **stale 한 `index.md` 를 읽는다.** 도구 설명이 그렇게 자백한다("Reads the auto-maintained index").

- 실측: 같은 시점 `wiki_list` = 16, `wiki_lint` = 17. 한 페이지가 목록에 없었다.
- `index.md` 는 **구조적으로 stale 하다.** 인덱스 갱신이 특정 경로에서만 일어나고, SessionStart 재생성은 파일이 **물리적으로 없을 때만** 걸린다. 즉 아무도 staleness 를 검사하지 않는다. 낡은 인덱스는 존재한다는 이유만으로 살아남는다.
- **이 누락은 조용히 성공을 보고하며 이 스킬의 목적을 정확히 배반한다.** digest 는 완전해 보이고, 사용자는 그걸 근거로 모르는 게 없다고 결론짓는다.

→ **파일을 직접 열거한다.** 예약파일 3종(`index.md`·`log.md`·`environment.md`)은 지식 페이지가 아니므로 제외한다.

```bash
W=.omc/wiki    # Codex(OMX) 면 omx_wiki
ls "$W"/*.md | grep -vE '/(index|log|environment)\.md$'
```

`wiki_lint` 는 열거가 아니라 **대조**에 쓴다(4단계). `wiki_list` 와는 대조조차 하지 마라. stale 한 쪽이라 맞으면 헛된 안심을, 틀리면 혼란만 준다.

**Claude Code 에서 OMC MCP 가 뜨지 않을 때의 `wiki_lint`.** 경로 고르기는 append_wiki 0단계와 같다. ToolSearch 로 `mcp__plugin_oh-my-claudecode_t__wiki_lint` 를 고르고, 스키마가 돌아오지 않거나, 세션에 `plugin:oh-my-claudecode:t` 연결 실패 안내가 있거나, 호출이 연결 오류로 끝나면 append_wiki 의 `wiki.mjs` 를 쓴다.

```bash
node "<S>/../append_wiki/wiki.mjs" wiki_lint      # <S> 는 이 스킬 폴더
```

- 위치: Claude Code 플러그인과 Codex 플러그인 길 `<S>/../append_wiki/wiki.mjs`, Codex npm 길 `<S>/../banker-append_wiki/wiki.mjs`.
- OMC 의 `wiki_lint` 와 같은 보고를 같은 글로 낸다(5.8.4 와 5.29.1 로 대조).
- `wiki_lint` 는 어느 경로든 `log.md` 에 한 항목을 덧붙인다. 0단계 지문은 예약파일 3종을 빼고 재므로 어긋나지 않는다.
- 보고에 어느 경로로 대조했는지(OMC MCP, `omx wiki`, banker 대체 중 하나) 적는다.

**Codex 의 `wiki_lint`.** `omx wiki wiki_lint --input '{}' --json` 을 쓴다. `omx` 가 없으면(bash `command -v omx`, PowerShell `Get-Command omx -ErrorAction SilentlyContinue`) 같은 `wiki.mjs` 를 `--profile=omx` 로 쓴다.

```bash
node "<S>/../append_wiki/wiki.mjs" wiki_lint --profile=omx --json
```

- OMX 0.20.2 의 `wiki_lint` 와 같은 JSON 을 내고, `omx_wiki/log.md` 에 같은 한 항목을 덧붙인다.

## 읽기 전용 (협상 대상 아님)

이 스킬은 **위키에 쓰지 않는다.** 예의가 아니라 쓰기가 손실을 내기 때문이다.

- OMC 위키의 프론트매터는 **READ 시점에 9-key 로 절단된다.** 페이지를 읽어 되쓰는 순간 그 9개 밖의 필드는 사라진다. 읽고 쓰는 왕복 자체가 파괴적이다.
- 그러므로 digest 를 만들려고 위키를 손대는 모든 동작이 금지다. 태그 정리도, 링크 보수도, 오타 수정도 여기서는 하지 않는다. 눈에 띄면 **보고만 한다.**
- **digest 를 위키 안에 두지 마라.** 위키의 일부가 되는 순간 다음 digest 의 입력이 되어 자기를 요약하기 시작한다. 산출물은 언제나 위키 밖(`docs/`)이다.

## 제목은 파일명에서 복원되지 않는다

슬러그는 64자에서 잘린다. **잘린 자리는 표시되지 않는다.**

- 실례: `claude-code-context-usage-signals-and-compaction-automation-ceil.md` 의 실제 제목은 `Claude Code Context Usage Signals And Compaction Automation Ceiling` 이다. 파일명만 보면 `ceil` 이 원래 단어인지 잘린 조각인지 알 수 없다.
- 파일명을 되돌려 제목을 짓지 마라. 하이픈을 공백으로 바꾸고 첫 글자를 올리는 복원은 **틀린 제목을 자신 있게 만들어낸다.**
- **제목은 프론트매터 `title:` 에서 읽는다.** 없으면 본문 H1. 둘 다 없을 때만 슬러그를 쓰고, **추정임을 표시한다.**

## 출처 표기

digest 의 모든 항목에는 원본으로 돌아갈 경로가 붙는다. 출처 없는 항목은 검증할 수 없어 sync 검토에 쓸모가 없다.

**`[[slug|제목]]` piped 형식을 쓰지 마라.** OMC 는 링크의 inner text 전체를 슬러그화해 존재하지 않는 슬러그를 주조한다. digest 가 `.omc/wiki/` 밖에 있으면 이 주조 자체는 발화하지 않지만, 그 대신 링크가 클릭되지 않거나 404 가 된다. 어느 쪽이든 이득이 없다.

→ **슬러그 텍스트 + 파일 경로 문자열**로 둔다.

- 좋음: `omc-wiki-storage-internals-and-their-traps` / `.omc/wiki/omc-wiki-storage-internals-and-their-traps.md`
- 나쁨: `[[omc-wiki-storage-internals-and-their-traps|OMC Wiki Storage Internals]]`

출처는 **페이지 절 헤더 아래 한 줄**이면 충분하다. 그 절의 항목들은 페이지 단위로 이미 출처가 붙은 것이다. 항목마다 반복하지 마라.

## 개조식 (관행이지 규정이 아니다)

먼저 정직하게. **`개조식` 은 어문규범이나 행정업무운영 편람에 명명된 문체로 규정되어 있지 않다.** 규범화된 것은 둘뿐이다.

- 마침표 규정: 명사·명사형으로 끝나는 문장 뒤의 마침표는 **원칙이되 생략을 허용**한다. 찍어도 안 찍어도 적법하다. 한 문서 안에서 **일관되기만** 하면 된다.
- 편람의 항목 구분 체계: 항목 기호와 들여쓰기의 층위.

그러므로 이 절은 **"규정 준수" 가 아니라 "관행 준수"** 다. 규정이라고 말하지 마라. 없는 권위를 빌리는 것이다.

### 형태 규칙

관행으로서의 개조식이 요구하는 것은 불릿이 아니라 **압축**이다.

- **한 항목 한 사실.** 두 사실이면 두 항목으로 쪼갠다.
- **명사·명사형으로 종결한다.** 서술형 종결(`-다`·`-습니다`)은 쓰지 않는다.
- **마침표는 문서 전체에서 한 방식으로.** 찍든 안 찍든 섞지 않는다.
- **중첩은 2단까지.** 3단 이상은 공문서 관행을 벗어나고, 훑기라는 목적도 함께 깨진다.
- 수식·완충 표현을 걷어낸다. 남는 것은 사실과 출처다.

### 실패 모드: 불릿만 다는 것

"개조식으로 써" 라는 지시를 받으면 문장 앞에 `- ` 를 붙이고 끝내는 쪽으로 수렴하기 쉽다. **그건 개조식이 아니라 줄바꿈이다.**

나쁨:

```
- 위키 인덱스는 자동으로 유지되는 것처럼 보이지만 실제로는 특정 경로에서만 갱신되기 때문에 오래된 상태로 남아 있을 수 있습니다.
```

좋음:

```
- wiki_list 는 위키가 아니라 index.md 를 읽음
- index.md 갱신 경로가 제한적이라 구조적으로 stale
- 실측: wiki_list 16 vs wiki_lint 17
```

나쁨 쪽이 무엇을 하는지 보라. 서술형 종결, 한 항목에 세 사실, 완충 표현("것처럼 보이지만", "수 있습니다"). 훑을 수 없고, 어느 부분이 새 정보인지 가릴 수 없다. 좋음 쪽은 세 항목이 각각 독립적으로 참·거짓을 가릴 수 있고, 사용자가 셋 중 아는 것만 건너뛸 수 있다. **그 건너뛰기가 이 스킬의 값어치 전부다.**

## 워크플로

### 0. 열거 (추정 금지)
어떤 런타임의 위키인지 먼저 판정하고, 파일을 직접 열거한다. 여기서 찍은 값이 4단계 검증의 before 다.

```bash
W=.omc/wiki; [ -d "$W" ] || W=omx_wiki; echo "wiki: $W"
PAGES=$(ls "$W"/*.md | grep -vE '/(index|log|environment)\.md$')
echo "$PAGES" | wc -l                    # 페이지 수
echo "$PAGES" | xargs cksum | cksum      # 위키 지문. 4단계에서 이 값과 대조한다.
```

- 두 디렉터리가 다 없으면 위키가 없는 것이다. 만들지 마라. 요약할 게 없다고 보고하고 끝낸다.
- 지문(`cksum`)은 읽기 전용을 **주장이 아니라 관측**으로 만들기 위한 것이다. 나중에 같은 값이 나와야 한다.

### 1. 읽기
제목은 프론트매터 `title:` 에서, 항목은 본문에서 읽는다. 파일명에서 추론하지 마라.

**비용 함정:** 페이지 전량 full read 는 컨텍스트를 크게 먹는다. 위키가 커진 뒤에는 digest 를 만드는 행위가 **정작 compaction 을 유발할 수 있다.** 요약하려다 요약당하는 것이다.

- 페이지 수와 총 크기를 먼저 재고, 큰 경우 사용자에게 알린 뒤 진행한다.
  ```bash
  echo "$PAGES" | xargs du -ch | tail -1
  ```
- 크면 `--pages` 로 범위를 좁힌다. 다만 **좁혔다는 사실을 digest 헤더에 적는다.** 부분 digest 를 전수 digest 로 보이게 두면 이 스킬의 실패 모드(조용한 누락)를 인자로 재현하는 것이다.
- **읽지 않은 페이지는 digest 에 넣지 않는다.** 제목만 보고 항목을 지어내는 것이 여기서 가장 나쁜 실패다. 지어낸 항목도 그럴듯해 보이고, 사용자는 그걸 "아는 것" 으로 분류해 넘긴다.

### 2. 자리 잡기 (docs/ 와 .gitignore)
산출물은 타깃 repo 의 `docs/wiki-digest.md` 단일 파일이다. `docs/` 가 없으면 만든다.

**왜 `.gitignore` 인가:** 위키는 `.omc/`(Codex 면 `omx_wiki/`) 아래에 있다. 로컬 전용이고 보안 감사 대상 밖이다. 즉 위키 내용은 **공개를 전제로 쓰이지 않았고 시크릿 스캔을 거친 적도 없다.** digest 를 tracked 파일로 올리는 순간 그 내용이 공개 repo 로 승격된다. 승격은 조용하고, 히스토리에 남아 되돌리기 어렵다.

```
# summary-wiki: local wiki digest (wiki is local-only and never audited for publication)
docs/wiki-digest.md
```

- **`.gitignore` 는 그 프로젝트의 파일이지 우리가 만든 게 아니다.** 무엇을 왜 추가하는지 사용자에게 한 줄로 알리고 진행한다.
- **멱등하게.** 이미 무시되고 있으면(상위 규칙·`docs/` 통째 무시 등) 추가하지 않는다.
  ```bash
  git check-ignore -q docs/wiki-digest.md && echo "이미 무시됨: 추가 불필요"
  ```
- git repo 가 아니면(`git rev-parse --git-dir` 실패) 이 단계를 건너뛴다. 에러가 아니다.
- 사용자가 digest 를 커밋 대상으로 원한다고 **명시하면** 그건 사용자의 repo 다. 추가하지 않는다. 대신 4단계 시크릿 스캔을 그때 더더욱 건너뛰지 마라.

### 3. digest 렌더
단일 파일. 페이지당 한 절. 절마다 개조식 항목.

```markdown
# wiki digest

- 대상: `.omc/wiki/` (Claude/OMC)
- 페이지: 17 (예약파일 3종 제외)
- 열거: 파일 직접 열거 (`wiki_list` 미사용)
- 생성: 2026-07-16

## OMC Wiki Storage Internals And Their Traps
`omc-wiki-storage-internals-and-their-traps` / `.omc/wiki/omc-wiki-storage-internals-and-their-traps.md`

- 프론트매터는 READ 시점에 9-key 로 절단됨
- 슬러그 cap 64자. 파일명에서 제목 복원 불가
- index.md 는 갱신 경로가 제한적이라 구조적으로 stale
- 실측: wiki_list 16 vs wiki_lint 17
```

- **절 헤더의 제목은 프론트매터 `title:` 값 그대로.** 번역하거나 다듬지 마라. 원본과 문자열이 같아야 사용자가 대조할 수 있다.
- 헤더 바로 아래 한 줄에 **슬러그와 파일 경로.** 그 절의 출처는 이걸로 끝이다.
- 항목은 **그 페이지에서 실제로 알 수 있는 것**만. 다른 페이지에서 안 사실은 섞지 않고, 관련 페이지는 풀이 없이 슬러그만 적는다. 목차를 옮기는 게 아니다. "설정 방법을 설명함" 은 항목이 아니다. 그런 항목만 늘어놓은 digest 는 훑어도 아는 것과 모르는 것이 갈리지 않아 목적을 달성하지 못한다.
- 나쁜 예: 옛 판 페이지의 절에 `운영 DB PostgreSQL 12.4 (구 기록, db-version 으로 대체)`. 그 페이지에 없는 "대체됨", "낡음", "최신" 같은 판단은 붙이지 않는다. 낡아 보이는 페이지는 digest 가 아니라 답에 적는다.
- 페이지 순서는 열거 순서(사전순) 그대로. **중요도로 재정렬하지 마라.** 재정렬은 판단이고, 판단은 사용자 몫이다.
- 헤더의 메타(대상·페이지 수·열거 방식·생성일)를 **지우지 마라.** 이 digest 가 무엇을 근거로 완전하다고 주장하는지가 거기 있다.
- 생성일은 `date +%F` 로 찍는다. 추측 금지.

### 4. 검증 (보고 의무)
**digest 를 썼다는 사실로 성공을 선언하지 마라.** 파일은 언제나 써진다. 한 페이지가 빠진 digest 도 똑같이 잘 써지고 똑같이 완전해 보인다.

**시크릿 스캔이 먼저다(게이트).** 통과 전에는 경로를 사용자에게 알리지도, 파일을 다른 곳으로 옮기지도 마라.
- digest 에 키·토큰·자격증명·내부 호스트·개인정보가 실렸는지 본다. 위키는 감사받은 적이 없으므로 **깨끗하다고 가정할 근거가 없다.**
- 나오면 **그 값이 든 부분만** 지우고 그 항목에 원본 경로를 남긴다. 같은 페이지의 다른 사실(포트 등)은 그대로 적는다. 페이지 전체를 빼지 않는다.
- 찾은 값은 **답과 보고에도 적지 않는다.** 페이지 경로와 종류(예: 관리자 비밀번호)만 알린다.

**개수 대조.** 열거 수와 digest 의 절 개수가 같아야 한다.
```bash
echo "$PAGES" | wc -l                    # 열거 수
grep -c '^## ' docs/wiki-digest.md       # digest 절 수
```
다르면 digest 는 미완성이다. 차액을 찾아 채우기 전까지 보고하지 마라.

이어서 `wiki_lint` 를 돌려(경로는 위 "최대 함정" 절) 그 페이지 수를 열거 수와 견준다. `--pages` 나 `--dir` 를 줬으면 하지 않는다.
- 열거보다 많으면 열거에서 빠진 페이지가 있다. 0단계부터 다시 한다.
- 열거보다 적으면 `wiki_lint` 가 프론트매터를 읽지 못해 세지 않은 페이지가 있다. digest 에는 그대로 두고 그 수를 보고한다.

**사실 대조.** 절마다 항목의 숫자(판, 날짜, 값)를 그 절의 출처 파일에서 찾아, 없는 것을 찍는다. 그대로 복사해 저장소 맨 위에서 돌린다(bash, zsh, PowerShell 같음. `--out` 을 줬으면 끝의 경로만 바꿈).
```bash
node -e 'const fs=require(`fs`);const nums=s=>(s.replace(/(\d),(?=\d{3})/g,`$1`).replace(/:00\b/g,``).match(/\d+(?:\.\d+)*/g)||[]).map(x=>x.replace(/^0+(?=\d)/,``));let n=0,bad=0;for(const s of fs.readFileSync(process.argv[1],`utf8`).split(/^## /m).slice(1)){n++;const p=(s.match(/\x60([^\x60]+\.md)\x60/)||[])[1];const have=new Set(p?nums(fs.readFileSync(p,`utf8`)):[]);const miss=[...new Set(nums(s.split(/\r?\n/).filter(l=>/^\s*[-*] /.test(l)).join(`\n`)))].filter(x=>!have.has(x));if(!p||miss.length){bad++;console.log(p||`no source path: section ${n}`,miss.join(` `))}}console.log(`sections=${n} to-check=${bad}`)' docs/wiki-digest.md
```
- 찍힌 숫자마다 그 출처 파일을 다시 연다. 표기만 다르면(`오후 2시` 와 `14:00` 처럼) 둔다. 다른 페이지에서 온 것이면 그 항목에서 지운다.
- 고쳤으면 다시 돌린다. 마지막 줄 `sections=` 의 수는 절 개수와 같아야 한다.

**위키 무변경 확인.** 0단계 지문과 같아야 한다.
```bash
echo "$PAGES" | xargs cksum | cksum      # 0단계 값과 동일해야 한다
```

체크리스트. 하나라도 아니오면 고치고 다시 본다.
- 절 개수 == 열거 수인가.
- 예약파일 3종이 절로 섞여 들어가지 않았는가.
- 절 헤더 제목이 **원본 `title:` 과 문자열이 같은가.** 파일명에서 복원한 제목이 하나라도 있으면 틀렸다.
- 모든 절에 슬러그와 파일 경로가 붙었는가.
- 사실 대조가 찍은 숫자를 모두 처리했는가. 이름과 말, "대체됨", "낡음" 같은 판단도 **그 절의 원본 파일에 있는가.** 없으면 지운다.
- `[[...|...]]` piped 링크가 0인가.
- 서술형 종결(`-다`·`-습니다`)이 항목에 남지 않았는가. 마침표 방식이 문서 전체에서 일관된가.
- 3단 이상 중첩이 없는가.
- 지문이 0단계와 같은가. **다르면 위키를 건드린 것이다.** 무엇을 바꿨는지 찾아 되돌린다.

사용자에게는 파일 경로와 **한 줄 요약**을 준다. 파일을 열게 하지 마라.

```
docs/wiki-digest.md: 17 페이지 요약(예약 3종 제외, 파일 직접 열거). 위키 무변경(지문 일치). 시크릿 스캔 통과.
```

## 함정
- **`wiki_list` 로 열거하는 것.** 이 스킬에서 지식이 조용히 사라지는 유일하고 실재하는 경로다. `index.md` 는 구조적으로 stale 하고 아무도 그 사실을 검사하지 않는다.
- **예약파일을 지식 페이지로 세는 것.** `index.md`·`log.md`·`environment.md` 를 세면 개수 대조가 통과하면서 실제로는 틀린다.
- **파일명에서 제목을 복원하는 것.** 64자에서 잘린 슬러그는 자기가 잘렸다고 말하지 않는다.
- **digest 를 만들며 위키를 손보는 것.** 프론트매터가 READ 왕복만으로 9-key 로 절단된다. 눈에 띈 문제는 보고만 한다.
- **digest 를 위키 안에 두는 것.** 다음 digest 의 입력이 되어 자기를 요약하기 시작한다.
- **`[[slug|제목]]` 을 쓰는 것.** 유령 슬러그를 주조하거나(위키 안) 404 를 만든다(위키 밖).
- **개조식을 불릿으로 오해하는 것.** 문장 앞에 `- ` 를 붙이는 건 줄바꿈이지 압축이 아니다.
- **개조식을 규정이라고 말하는 것.** 규범화된 것은 마침표 규정과 편람의 항목 체계뿐이다.
- **마침표 유무를 문서 안에서 섞는 것.** 둘 다 적법하지만 섞는 것은 아니다.
- **페이지를 안 읽고 제목만으로 항목을 쓰는 것.** 지어낸 항목도 그럴듯해 보인다.
- **부분 digest 를 전수 digest 처럼 두는 것.** 범위를 좁혔으면 헤더에 적는다.
- **digest 를 tracked 로 올리는 것.** 감사받은 적 없는 로컬 전용 내용이 공개 repo 로 승격된다.
- **caveat 를 형제 스킬에서 복사하는 것.** Codex 에 `wiki_*` MCP 는 없다.
- **전량 read 의 비용을 무시하는 것.** 요약하려다 compaction 을 유발할 수 있다.
- **compact-wiki 로 미끄러지는 것.** 읽는 김에 합치기 시작하면 읽기 전용 보장이 깨진다.

## 원칙
- 열거는 파일에서 한다. 인덱스는 위키가 아니다.
- 위키에 쓰지 않는다. 산출물은 위키 밖 단일 파일이다.
- 제목은 프론트매터에서, 항목은 본문에서. 파일명은 경로일 뿐 근거가 아니다.
- 모든 항목은 원본으로 돌아갈 수 있어야 한다. 출처 없는 항목은 sync 검토에 쓸모가 없다.
- 개조식은 관행이지 규정이 아니다. 관행으로서 지키고, 규정이라 말하지 않는다.
- 형태의 근거는 목적이다. 훑어서 아는 것과 모르는 것이 갈려야 한다. 안 갈리면 형식이 틀린 것이다.
- 판정은 관측으로 한다. 개수와 지문을 대조하기 전에는 완료가 아니다.
- 감사받지 않은 내용을 공개 경로로 승격하지 않는다.
- 읽지 않은 것은 쓰지 않는다.

ARGUMENTS: [--out <파일>] [--pages <slug,...>] [--dir <위키경로>] (없으면 `.omc/wiki/`(Codex 면 `omx_wiki/`) 전량을 `docs/wiki-digest.md` 로 요약)
- `--out <파일>`: 산출 경로를 바꾼다. `.gitignore` 게이트와 시크릿 스캔은 그 경로에 그대로 적용한다.
- `--pages <slug,...>`: 지정한 페이지만 요약한다. **범위를 좁혔다는 사실을 digest 헤더에 적는다.** 적지 않으면 부분 digest 가 전수 digest 로 읽힌다.
- `--dir <위키경로>`: 위키 위치를 직접 지정한다. 자동 판정은 `.omc/wiki/` → `omx_wiki/` 순으로 존재하는 쪽이다.
- 어느 경우에도 `wiki_list` 는 쓰지 않는다. 열거는 언제나 파일 직접 열거다.
