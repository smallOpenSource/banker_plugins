---
name: compact-copy
description: "코드펜스로 감싼 resume 프롬프트에서 본문만 뽑아 최종 메시지로 출력. `/copy` 한 번으로 클립보드에 담김. 지금의 `ready-compact` 는 처음부터 프롬프트만 출력하므로 보통은 필요 없음. 'compact-copy'/'프롬프트만 복사'/'resume 프롬프트만' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# compact-copy — resume 프롬프트만 추출 복사

`/ready-compact` 는 0.14.0 부터 **프롬프트 본문만** 출력하므로(`[RESUME]`/`[HANDOFF]`), 바로 `/copy` 하면 된다.
이 스킬은 그 밖의 경우, 곧 「설명 + 코드펜스(resume 프롬프트) + 설명」 형태의 출력(0.13.0 이전 ready-compact,
다른 도구가 낸 resume 프롬프트)에서 프롬프트만 뽑을 때 쓴다. `/copy` 는 **직전 어시스턴트 메시지 전체**를
클립보드와 `/tmp/claude-<uid>/response.md` 에 복사하므로 설명까지 함께 담긴다. 이 스킬은 **코드펜스 안
프롬프트 본문만** 남겨, 파일과(이어지는 `/copy` 로) 클립보드에 프롬프트-only 가 담기게 한다.

## 언제 쓰나
- 설명과 코드펜스가 섞인 resume 프롬프트 출력에서 그 **프롬프트만** 복사하고 싶을 때(지금의 `/ready-compact` 출력은 이미 프롬프트만이라 해당 없음).
- `/copy` 로 전체를 저장한 뒤(response.md), 프롬프트만 남기고 싶을 때.

## 쓰지 않을 때
- 이어갈 작업이 없을 때(복사할 resume 프롬프트 자체가 없음).

## 환경 / 전제
- response.md 경로는 **`id -u` 로 동적 계산**한다: `/tmp/claude-$(id -u)/response.md`.
  **사용자마다 uid 가 다르므로 경로에 uid 숫자를 하드코딩하지 말 것**(항상 `id -u` 로 계산).
- **런타임 (Claude Code / Codex):** `/copy` 는 **양 런타임에 내장**이다. 이 스킬의 핵심 불변식 — 최종 메시지를 외곽 펜스·전후 설명 없이 **프롬프트 본문만**으로 만들어 `/copy` 가 프롬프트-only 를 담게 하는 것 — 은 양 런타임 공통이다. 파일 기록(`/tmp/claude-<uid>/response.md`)은 **Claude Code 규약**이므로, **Codex에선 그 경로를 가정하지 말고 `/copy` 클립보드 결과에 의존**한다(Codex가 자체 output 파일 규약을 두면 그때 감지해 사용). resume 프롬프트 생성은 `ready-compact`(both)가 담당한다.
- 클립보드 CLI(xclip·xsel·wl-copy·pbcopy 등)는 없을 수 있다. 시스템 클립보드는 Claude Code
  내장 **`/copy`** 로만 확실히 닿는다. → 이 스킬은 클립보드를 직접 쓰려 하지 않고, **최종
  메시지를 프롬프트 본문만으로 만들어** 그 `/copy` 가 프롬프트-only 를 담게 한다.
  (OSC52/캡처된 PTY 는 사용자 터미널에 도달하지 않으니 시도하지 말 것.)

## 워크플로우

### 1) 프롬프트 본문 확보 (우선순위)
1. **1순위 — 직전 컨텍스트**: 방금 이 대화에서 resume 프롬프트(`[RESUME]…` 또는 `[HANDOFF]…`, 코드펜스
   유무 무관)를 만들었다면 **그 본문을 그대로** 쓴다(가장 신선·정확).
2. **폴백 — response.md(신선할 때만)**: 1순위가 없으면 `/tmp/claude-$(id -u)/response.md`
   를 읽어 **첫 코드펜스 블록의 본문**을 추출한다. 블록이 여럿이면 `[RESUME]`·`[HANDOFF]` 로 시작하는 블록
   우선, 없으면 가장 큰 블록. ⚠️ `/ready-compact` 와 이 스킬 사이에 `/copy` 가 없었다면
   response.md 는 **stale**(과거 내용)일 수 있다 → 본문이 resume 프롬프트가 맞는지 확인하고,
   아니면 사용자에게 알리고 멈춘다.

### 2) 파일 기록 (프롬프트-only)
- 확보한 **프롬프트 본문만**(외곽 펜스·앞뒤 설명 제외)을 `/tmp/claude-$(id -u)/response.md`
  에 덮어쓴다.

### 3) 클립보드 — 메시지 셰이핑 (★ 핵심 불변식)
- 이 스킬의 **최종 어시스턴트 메시지는 프롬프트 본문 그 자체만** 출력한다.
- **외곽 코드펜스로 감싸지 말 것** — 펜스째 복사되면 붙여넣기가 오염된다(지금의 ready-compact 도
  같은 이유로 펜스 없이 출력한다).
- **앞뒤 설명·보고를 같은 메시지에 넣지 말 것** — `/copy` 가 그 설명까지 통째로 복사한다.
  파일 기록·상태 확인은 **프롬프트를 내보내기 전**(도구 호출 단계)에 끝내고, 메시지에 마지막으로
  남는 것은 프롬프트뿐이게 한다.
- 이후 사용자는 **`/copy` 한 번**으로 클립보드에 프롬프트-only 를 담는다(response.md 는 이미
  프롬프트-only). 흐름: 설명이 섞인 출력이면 `/compact-copy` → `/copy`. 지금의 `/ready-compact` 출력이면 `/copy` 만으로 충분하다.

## 검증 (셀프체크)
- response.md 가 **프롬프트 본문만** 담는가(설명·표·외곽 펜스 없음)?
- 최종 메시지가 프롬프트와 동일하고 **외곽 펜스/전후 설명이 없는가**?
- 프롬프트가 `[RESUME]` 또는 `[HANDOFF]` 로 시작하며 원문과 **내용 동일**한가(추출 변형 없음)?
- 경로를 `id -u` 로 계산했는가(**uid 숫자 하드코딩 금지**)?

## 함정
- **외곽 펜스 금지**가 본질 — 펜스로 감싸면 `/copy` 가 펜스 줄까지 복사한다.
- response.md 폴백은 stale 위험 → 항상 **1순위는 직전 컨텍스트**.
- 직접 클립보드 쓰기 시도 금지(도구 부재·캡처 PTY).
- 경로 uid 하드코딩 금지(`id -u` 사용).

ARGUMENTS: $ARGUMENTS (선택: 없으면 직전 ready-compact 출력 / response.md 에서 자동 추출.)
