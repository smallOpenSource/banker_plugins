---
name: omc-patch
description: "Claude Code 의 OMC 를 다룸(Codex 에서 실행해도 같음). OMC 플러그인이 자동 업데이트된 뒤 사라진 훅 패치를 활성 버전에 다시 적용하고 OMC 마켓플레이스 자동 업데이트를 막음. 옛 킷이 남긴 헬퍼 자리 결함(project-memory 꺼짐)도 찾아 고침. 망분리 DRM 이 .txt 를 암호화하면 OMC ralph 진행 기록을 .md 로 만드는 패치도 동의를 받고 적용. OMC HUD 의 payload 추정 계산과 ctx 사용률로 compact 를 요구하는 훅 경고도 각각 동의를 받고 끔. 진단, 적용, 검증, 되돌리기. 'omc-patch'/'OMC 패치'/'OMC 업데이트 뒤 패치'/'훅 timed out'/'훅 프로세스 누적'/'PC 느려짐'/'project-memory 안 됨'/'DRM progress'/'payload est'/'compact 경고' 시 사용."
argument-hint: "[check | revert]"
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# omc-patch — OMC 훅 패치 재적용과 자동 업데이트 고정

OMC(oh-my-claudecode)가 새 버전으로 자동 업데이트되면 로컬 훅 패치가 사라진다. 그러면 도구 호출마다 훅 프로세스가 많이 생기고, Windows 에서는 커널 풀(paged pool)이 계속 늘어 PC 가 느려진다.
이 스킬은 같은 폴더의 `scripts/omc-patch.mjs` 로 패치를 다시 적용하고, `scripts/probe-pm.mjs` 로 훅이 실제로 일하는지 확인한다. 답변은 한글.

패치 내용은 두 가지다.
- 훅 스크립트 최상위의 `await import(...)` 에 10초 시간 제한을 건다. 로드가 멈춰도 훅이 끝까지 가고 프로세스가 남지 않는다.
  - OMC 의 `scripts/run.cjs` 도 훅마다 제한(그 훅의 `timeout` 보다 0.5초 짧음. OMC 5.29.1 의 Windows 는 `timeout` 이 3초를 넘으면 1.5초 짧음)을 두고, 넘으면 그 프로세스를 끝낸다. 제한이 10초 이하인 훅은 이 제한이 먼저 걸린다. 그래서 이 패치가 실제로 일하는 것은 제한이 더 긴 훅과 `run.cjs` 를 거치지 않고 도는 훅이다(OMC 5.8.10 은 Linux, 5.29.1 은 Linux, macOS, Windows 에서 확인)
  - 새 OMC 는 SessionStart 훅 일부를 `hooks.json` 에서 빼고 `scripts/lib/session-advisory.mjs` 가 부른다. 그 훅도 함께 패치한다
  - 시간 제한에 걸리면 훅의 stderr 에 `[OMC local patch] import 가 10초 안에 끝나지 않아 빈 모듈로 진행합니다` 한 줄을 남긴다. 종료 코드는 그대로다. stderr 를 읽는 쪽이 닫혀 그 줄을 쓰지 못해도 같다.
  - 이 줄이 없는 옛 헬퍼로 패치한 훅도 `적용됨` 으로 보이고 되돌리기도 그대로 된다. 새 헬퍼는 되돌린 뒤 다시 적용하거나 새 OMC 판에 적용할 때 들어간다.
- `hooks.json` 의 `PostToolUse` 훅을 제거한다. `post-tool-verifier` 하나만 Skill 호출에 남긴다(`matcher: "Skill"`).
  - Skill 로 부른 OMC `ralph` 의 루프 상태를 이 훅이 만든다. 없으면 ralph 가 오류 없이 한 번만 돌고 끝난다.
  - 0.34.0 이하의 이 도구는 이 훅까지 지웠다. `--check` 가 `ralph 시작 훅 없음` 으로 알리고, 다시 적용하면 `.omcbak` 백업에서 되살린다. 백업이 없으면 그렇다고 알리고 아무것도 쓰지 않는다. 그때는 OMC 플러그인을 지우고 다시 설치한 뒤 다시 적용한다.
  - 함께 없어지는 기능: 도구 호출마다의 project-memory 갱신, 파일을 읽고 쓸 때의 규칙 파일(폴더별 `AGENTS.md` 등) 주입, Task 결과의 `<remember>` 기록

추가로 OMC 마켓플레이스 저장소의 `origin` 을 `omc-pinned://<원래 URL>` 로 바꿔 자동 업데이트를 막는다.

동의를 받을 때만 하는 패치가 셋 더 있다. 각각 따로 묻고 따로 판정한다.
- DRM 대응 패치(`scripts/drm-progress.mjs`): ralph 진행 기록을 `.md` 로
- HUD payload 추정 끄기(`scripts/hud-payload.mjs`): 상태표시줄마다 세션 기록을 읽는 `payload est` 계산을 멈춤
- ctx 경고 훅 끄기(`scripts/ctx-guard.mjs`): context 사용률로 `/compact` 를 요구하거나 경고하는 훅 세 곳을 끔

## 헬퍼 자리 결함

- 패치는 시간 제한 헬퍼(`__omcRaceImport`)를 훅 파일에 넣는다. 이 도구는 헬퍼를 모듈 맨 앞에 넣는다.
- 이 스킬 밖에서 쓰던 이전 판의 패치 도구(아래 옛 킷)는 헬퍼를 첫 사용 지점 앞에 넣었다. 그 자리가 최상위 `try { }` 안이면 헬퍼도 그 블록에 갇힌다.
- 그러면 다른 블록의 import 가 ReferenceError 로 실패하고, 훅의 `catch` 가 그 오류를 삼킨다. 예: `project-memory-session` 은 종료 코드 0 으로 끝나지만 project-memory 를 만들지 않는다.
- banker 0.16.x 의 도구는 새로 패치할 때 맨 앞에 넣었지만, 옛 킷이 남긴 이 결함은 진단하지 못하고 `결과: 모두 적용된 상태입니다.` 를 냈다.
- 지금 도구의 `--check` 는 이 결함을 `헬퍼 자리 결함` 으로 알린다. 이미 감싼 파일이라 다시 적용만으로는 고쳐지지 않는다. 활성 폴더를 되돌린 뒤 다시 적용한다.
- 헬퍼 선언을 찾지 못하거나 선언이 첫 사용보다 뒤에 있는 파일도 같은 결함으로 센다. 뒤에 있으면 첫 사용이 먼저 돌아 ReferenceError 가 난다.

## DRM 대응 패치 (동의할 때만)

- 망분리 PC 의 DRM 은 `.txt` 파일을 암호화할 수 있다. 그러면 OMC ralph 가 만드는 진행 기록 `.omc/progress.txt` 를 훅도 에이전트도 다시 읽지 못한다.
- `scripts/drm-progress.mjs` 가 활성 OMC 판의 세 파일에서 그 이름을 `progress.md` 로 바꾼다. 기록의 내용은 원래 마크다운이다.

  | 파일 | 바꾸는 것 |
  |---|---|
  | `dist/hooks/ralph/progress.js` | 훅이 쓰는 상수 `PROGRESS_FILENAME` |
  | `bridge/cli.cjs` | omc CLI 번들의 같은 상수 |
  | `skills/ralph/SKILL.md` | 에이전트에게 주는 지시의 파일 이름 |

- 셋을 함께 바꾸거나 하나도 바꾸지 않는다. 하나라도 없거나, 바꿀 자리가 정확히 하나가 아니거나, 쓸 수 없으면 아무것도 고치지 않는다. 고친 코드가 `node --check` 를 통과하지 못하면 고친 파일을 모두 원본으로 되돌린다.
- 원본은 같은 자리에 `.omcbak` 로 남는다. 위 훅 패치와 같은 이름이고 파일이 달라 겹치지 않는다.
- 옛 `progress.txt` 는 이어 읽지 않는다. DRM 이 암호화한 파일은 읽을 수 없고, 그 파일로 돌아가면 계속 그 파일에 쓴다. 이미 있는 옛 파일은 지우지 않는다.
- Codex 는 해당 없다. banker 의 Codex ralph 는 저장소 밖 게이트 폴더에 `ralph.md` 로 쓴다. OMX 0.20.2 의 ralph 도 `.txt` 를 만들지 않는다. `.omx/state/<범위>/` 에 JSON 으로 쓰고, `.omx/progress.txt` 는 있으면 한 번 옮겨 읽기만 한다.
- OMC 가 새 판으로 바뀌면 새 판에는 이 패치가 없다. 이 스킬을 다시 돌리면 1단계가 알린다.
- 플러그인 폴더 밖에 남는 것. 보고에 적는다.
  - PATH 의 전역 `omc`(npm `oh-my-claude-sisyphus`)는 그 패키지의 `bridge/cli.cjs` 를 쓴다. ralph 는 PATH 에 `omc` 가 있으면 그것을 쓴다. 그 패키지 폴더(`npm root -g` 아래 `oh-my-claude-sisyphus`)도 `--root` 로 패치할 수 있다고 알리고, 사용자가 고를 때만 한다. 확인한 판에서 전역 CLI 는 진행 기록을 읽기만 했다.
  - `omc ralph afk` 가 프로젝트에 복사한 `.claude/skills/ralph/SKILL.md` 는 복사할 때의 문구 그대로다. 그 사본은 고치지 않는다.

언제 묻나
- 1단계의 `drm-progress.mjs --check` 출력에 `anti-drm: .txt 금지함` 줄이 있을 때(`anti-drm: .txt 허용` 이나 `설정 없음` 이면 이 조건은 아님)
- 사용자가 DRM 이나 `progress.txt` 를 말했을 때
- 활성 판은 `패치 필요` 인데 다른 판의 줄이 `적용됨` 일 때. 전에 동의했던 PC 에서 OMC 판이 바뀐 경우다
- 위 셋이 아니면 묻지 않는다. `결과: 적용된 상태입니다.` 면 묻지 않는다.

| `drm-progress.mjs --check` 의 결과 줄 | 다음 |
|---|---|
| `결과: 적용되지 않았습니다.` | 위 조건이면 2단계에서 함께 묻는다 |
| `결과: 적용된 상태입니다.` | 할 일 없음 |
| `결과: 이 판에는 ralph 진행 기록 코드가 없어 할 일이 없습니다.` | 할 일 없음 |
| `결과: 세 파일 중 일부가 없어 고치지 않습니다. ...` | 묻지 않고 그 줄과 `없음` 줄을 보고. OMC 설치가 온전하지 않을 수 있다 |
| `결과: 고칠 수 없는 파일이 있습니다. ...` | 묻지 않고 위의 줄을 그대로 보고 |
| `결과:` 줄 없이 `[!] 활성 OMC 판을 installed_plugins.json 에서 찾지 못함` | 묻지 않는다. 훅 패치 1단계의 `활성 버전을 확인하지 못했습니다.` 와 같이 다룬다 |

- 훅 패치의 1단계가 멈추는 결과(적용하지 않고 보고하는 행)여도 DRM 대응 패치는 따로 판정한다. 두 패치는 서로 다른 파일을 고친다.

- Codex 에서 적용과 되돌리기는 훅 패치와 같이 샌드박스 밖 실행 승인이 필요하다(`규칙` 절).

## 자리 패치 공통 규칙 (HUD payload, ctx 경고)

아래 두 패치는 `scripts/site-patch.mjs` 엔진을 함께 쓴다. 규칙은 DRM 대응 패치와 같다.
- 바꿀 자리가 파일마다 정확히 하나일 때만 고친다. 0개나 2개 이상이면 고치지 않고 `처음 보는 모양 (바꿀 자리 N개, ...)` 으로 알린다.
- 파일이 여럿이면 모두 바꾸거나 하나도 바꾸지 않는다. 고친 코드가 `node --check` 를 통과하지 못하면 이번에 고친 파일을 모두 원본으로 되돌리고, 이번에 만든 백업도 지운다.
- 다시 실행해도 결과가 같다. 이미 바뀐 자리는 `이미 적용됨` 으로 건너뛴다.
- 링크로 플러그인 폴더 밖을 가리키거나 일반 파일이 아닌 대상, 링크인 백업 자리에는 쓰지 않는다(`쓰지 않음 (...)`).
- 바꿀 코드 둘레도 본다(`모양 확인 자리`). 바꾼 값을 받는 코드가 아는 모양이 아니면 `모양 확인 실패` 로 고치지 않는다.
- 되돌리기는 백업을 덮어쓰지 않는다. 바꾼 글만 원래 글로 되바꾸고 백업을 지운다. 같은 파일을 훅 패치가 함께 고쳤어도 훅 패치는 남는다.
- 처음 보는 판
  - 도구에 적힌 확인한 판(5.6.1, 5.7.0, 5.7.1, 5.7.4, 5.7.5, 5.7.21, 5.7.31, 5.8.4, 5.8.6, 5.8.8, 5.8.9, 5.8.10, 5.27.0, 5.29.1, 5.30.0) 밖이면 `--check` 가 `처음 보는 판` 과 바꿀 자리, 모양 확인 자리의 줄 번호와 글을 보인다. 결과 줄은 `결과: 처음 보는 판이라 적용 전에 위의 자리 줄을 확인해야 합니다.` 다.
  - 그 줄을 읽고 확인한다. 바꿀 자리가 이 절의 표에 적힌 호출이고, 모양 확인 자리가 표의 글이면 맞다.
  - 맞으면 사용자에게 그 줄을 보이고 적용 동의를 받은 뒤 `--accept-version <그 판>` 으로 적용한다. 그 판 이름이 아니면 도구가 거부한다.
  - 줄이 다르면 적용하지 않고 그 줄을 그대로 보고한다.
- 판이 바뀌면 새 판에는 패치가 없다.
  - 활성 판에 적용하면 `~/.claude/omc-local-patches/<hud-payload|ctx-guard>.json` 에 판과 시각을 남긴다. 다른 폴더를 `--root` 로 준 적용은 남기지 않는다.
  - `--check` 는 기록의 판이 지금 판과 다르고 지금 판에 패치가 없으면 `[!] 다른 판(X)에 적용한 이력이 있음. 지금 판(Y)에는 없음.` 을 낸다.
  - 기록의 판이 지금 판과 같은데 패치가 없으면 `[!] 이 판(X)에 적용한 기록이 있는데 지금은 패치가 없음.` 을 낸다. 다른 도구(훅 패치 되돌리기 등)가 파일을 원본으로 되돌린 경우다.
  - 인자 없는 `--revert` 는 이 기록을 지운다.
  - `--check --root <폴더>` 는 그 폴더를 `(지정)` 으로 적고 기록과 비교하지 않는다.

| `--check` 의 결과 줄 | 다음 |
|---|---|
| `결과: 적용되지 않았습니다.` | 아래 언제 묻나 조건이면 2단계에서 묻는다 |
| `결과: 처음 보는 판이라 적용 전에 위의 자리 줄을 확인해야 합니다.` | 위의 처음 보는 판 절차 |
| `결과: 적용된 상태입니다.` | 할 일 없음 |
| `결과: 이 판에는 바꿀 코드가 없어 할 일이 없습니다.` | 할 일 없음 |
| `결과: 파일 중 일부가 없어 고치지 않습니다. ...` | 묻지 않고 그 줄과 `없음` 줄을 보고 |
| `결과: 고칠 수 없는 파일이 있습니다. ...` | 묻지 않고 위의 `[!]` 줄과 `처음 보는 모양` 줄을 그대로 보고 |
| `결과:` 줄 없이 `[!] 활성 OMC 판을 installed_plugins.json 에서 찾지 못함` | 훅 패치 1단계의 `활성 버전을 확인하지 못했습니다.` 와 같이 다룬다 |

- 두 패치는 훅 패치와 DRM 대응 패치와 따로 판정한다. 훅 패치가 멈추는 결과여도 따로 묻는다.
- Codex 에서 적용과 되돌리기는 훅 패치와 같이 샌드박스 밖 실행 승인이 필요하다.

## HUD payload 추정 끄기 (동의할 때만)

- OMC 5.x HUD 는 상태표시줄을 그릴 때마다 `dist/hud/index.js` 에서 `estimatePayloadFromTranscriptPath(resolvedTranscriptPath)` 로 세션 기록 파일을 읽는다. 22MB 를 넘으면 `[!] payload est ~N MB / 32 MB` 경고를 그린다.
- 이 값은 기록 파일 바이트를 센 것이라 실제 요청의 2.5~3배로 나온다(실측: OMC 26MB 일 때 payload-mon PL 11.4MB).
- 설정으로는 끌 수 없다. `hud-config.json` 의 `layout.detail` 에서 `payloadWarning` 을 빼거나 `setup-hud` 래퍼가 그 줄을 지워도 표시만 숨고, 기록 파일 읽기는 계속된다.
- `scripts/hud-payload.mjs` 가 그 호출을 `null /* omc-patch: hud-payload off */` 로 바꿔 계산 자체를 멈춘다. 원본은 `dist/hud/index.js.omcbak` 다.
- 고치는 판은 상태표시줄이 HUD 를 실제로 불러오는 판이다. 상태표시줄 로더(`~/.claude/hud/omc-hud.mjs`)는 `installed_plugins.json` 을 보지 않고 `OMC_PLUGIN_ROOT`, 플러그인 캐시에서 `dist/hud/index.js` 가 있는 가장 높은 판, 마켓플레이스 사본 순서로 고른다. 도구도 같은 규칙을 쓴다.
  - `--check` 와 적용은 `상태표시줄이 HUD 를 불러오는 판: <폴더>` 줄을 낸다. 그 판의 줄은 `(상태표시줄)` 로 표시된다.
  - 활성 판과 다르면 `[!] 활성 판(...)과 다름. 상태표시줄이 쓰는 판을 고침` 이 함께 나온다. 활성 판에 HUD 빌드가 없거나, 캐시에 더 높은 판이 남은 경우다. 보고에 적는다.
  - `OMC_PLUGIN_ROOT` 를 따랐으면 `[!] OMC_PLUGIN_ROOT(...) 를 따름` 이 나온다. 도구를 실행한 셸의 값이라 상태표시줄을 띄운 Claude Code 의 값과 다를 수 있다. 보고에 적는다.
  - 대상이 마켓플레이스 git 사본(`~/.claude/plugins/marketplaces/omc`)이면 적용하지 않는다(`[!] 상태표시줄이 마켓플레이스 git 사본(...)에서 HUD 를 불러옴 ...`, 종료 1). 고치면 그 사본의 작업 트리가 바뀌어 마켓플레이스 갱신을 막을 수 있다. 플러그인 캐시에 빌드된 판이 생긴 뒤 다시 실행한다.

  | 파일 | 바꾸는 것 | 모양 확인 자리 |
  |---|---|---|
  | `dist/hud/index.js` | `estimatePayloadFromTranscriptPath(resolvedTranscriptPath)` 를 `null` 로 | `dist/hud/elements/context-warning.js` 의 `if (!payloadEstimate` (null 이면 경고 줄을 그리지 않음) |

- HUD 의 다른 줄(ctx, 모델, 사용량, 에이전트 등)은 그대로다.
- `setup-hud` 래퍼와 함께 쓸 때
  - 래퍼(`omc-hud-custom.mjs`)는 PL 을 알면 OMC 의 `payload est` 줄을 지우고, payload-mon 모듈이 잰 PL 값으로 자기 경고를 낸다. PL 이 32 MiB 의 70% 이상이면 `[!] payload ~N MB / 32 MB`, 85% 이상이면 `[!!] ...` 줄을 그린다.
  - 이 패치는 OMC 의 추정만 끈다. 래퍼의 PL 칸과 PL 기준 경고는 payload-mon 모듈을 쓰므로 그대로 동작한다.
  - 래퍼가 PL 을 모르면(payload-mon 모듈을 찾지 못함) OMC 의 줄을 그대로 두던 자리라, 패치 뒤에는 payload 경고가 없다. 래퍼 없이 OMC HUD 만 쓰는 PC 도 같다. PL 기준 경고가 필요하면 `setup-hud` 를 안내한다.
- HUD 의 ctx 경고 줄(`[!] ctx N% >= M% threshold - run /compact`)은 훅이 아니라 HUD 요소라 이 패치 밖이다. 숨기려면 `hud-config.json` 의 `contextLimitWarning.threshold` 를 고친다.
- `hud-config.json` 에서 숨긴 경우
  - `--check` 끝의 `hud-config:` 줄이 상태를 알린다. `hud-config: 설정 없음`, `hud-config: 숨김 없음` 이면 할 일 없음.
  - `hud-config: payloadWarning 숨김 (...)` 이면 전에 `layout.detail` 에서 `payloadWarning` 을 빼 표시만 숨긴 상태다. 그 아래 `되돌릴 백업: <경로>` 줄은 숨기지 않은 백업(`hud-config.json.bak-*`, `setup-hud` 가 만든 `hud-config.json.backup.<시각>`)이고 새것부터 나온다.
  - 2단계에서 원래대로 되돌릴지 함께 묻는다. 패치를 적용하면 계산이 멈추므로 숨김은 그대로 두어도 된다.
  - 되돌리기를 고르면 `--restore-config '<백업 경로>'` 를 실행한다. `layout` 만 그 백업대로 바꾸고 다른 키는 지금 값 그대로다. 바꾸기 전 파일은 `hud-config.json.bak-omc-patch-<시각>` 으로 남기고 `바꾸기 전 파일을 남김` 줄로 알린다.
  - `hud-config: settings.json 의 omcHud.layout.detail 이 payloadWarning 을 숨김` 줄이 있으면 OMC 가 `hud-config.json` 보다 먼저 보는 `settings.json` 의 `omcHud` 에서 숨긴 상태다. 이 도구는 `settings.json` 을 고치지 않는다. 되돌리려면 사용자가 그 배열에 `payloadWarning` 을 넣게 안내한다.
  - `되돌릴 백업 없음` 이면 그 사실만 알리고, 원하면 사용자가 `layout.detail` 에 `payloadWarning` 을 직접 넣게 안내한다.
  - `hud-config: 읽지 못함 (...)` 이면 그 줄을 그대로 보고한다.

언제 묻나
- 사용자가 `payload est` 경고, HUD payload, 이 패치를 말했을 때
- 1단계의 `hud-config:` 줄이 `payloadWarning 숨김` 일 때
- 고칠 판은 `패치 필요` 인데 `다른 판(...)에 적용한 이력이 있음`, `이 판(...)에 적용한 기록이 있는데` 줄이나 다른 판의 `적용됨` 줄이 있을 때
- 위가 아니면 묻지 않는다. 처음 보는 판의 절차도 이 조건일 때만 한다.

## ctx 경고 훅 끄기 (동의할 때만)

- OMC 훅 세 곳이 context 사용률을 재서 `/compact` 를 요구하거나 경고한다. `scripts/ctx-guard.mjs` 가 세 곳의 사용률을 0 으로 읽게 바꿔 경고와 차단만 멈춘다.

  | 파일 | 훅 | 끄는 것 | 바꾸는 것 |
  |---|---|---|---|
  | `scripts/context-guard-stop.mjs` | Stop | 75% 이상이면 정지를 막고 `Run /compact immediately` | `(await resolveContextPercent(data, transcriptPath, data.cwd)) ?? 0` 의 호출을 `0` 으로 |
  | `scripts/post-tool-verifier.mjs` | PostToolUse | 70%, 90% 에서 `Plan a /compact soon`, `Run /compact now` | `await maybeBuildPreemptiveCompactionMessage(toolName, data, directory)`(5.30.0 은 `(toolName, maskedData, directory, data, secretLiterals)`) 를 `''` 로 |
  | `scripts/lib/pre-tool-enforcer-preflight.mjs` | PreToolUse(Task) | 72% 이상이면 에이전트 띄우기를 막고 `run /compact now` | `estimateContextPercent(transcriptPath)` 를 `0` 으로 |

- 셋째 파일은 새 OMC(확인한 판은 5.27.0, 5.29.1, 5.30.0)에 없다. 그 차단이 없어진 것이라 `이 판에는 해당 없음 (OMC 가 없앤 파일)` 으로 적고 나머지 둘만 고친다.
  - `scripts/pre-tool-enforcer.mjs` 가 그 파일을 부르지 않을 때만 그렇게 본다. 부르는데 파일이 없으면 설치가 온전하지 않은 것이라 `없음` 으로 적고 하나도 고치지 않는다.
- 모양 확인 자리는 각 파일의 `if (pct >= THRESHOLD)`, `messages.filter(Boolean)`, `if (contextPercent < threshold) return null;` 다.
- 훅의 다른 일(정지 처리와 모드 이어가기, 도구 뒤 안내, 에이전트 규칙)은 그대로다. Claude Code 자신의 자동 compaction 과 context 한도 정지도 그대로다.
- 원본은 `<파일>.omcbak-ctx` 다. `post-tool-verifier.mjs` 는 훅 패치도 고치는 파일이라 훅 패치의 `.omcbak` 과 이름을 나눴다.
- 훅 패치가 적용된 동안 `post-tool-verifier.mjs` 는 Skill 호출에만 돈다. 훅 패치를 되돌리면 모든 도구 호출에 다시 돈다.
- 훅 스크립트는 호출마다 새로 읽으므로 적용은 바로 반영된다.

언제 묻나
- 사용자가 ctx 경고, compact 요구, 이 패치를 말했을 때
- 활성 판은 `패치 필요` 인데 `다른 판(...)에 적용한 이력이 있음`, `이 판(...)에 적용한 기록이 있는데` 줄이나 다른 판의 `적용됨` 줄이 있을 때
- 위가 아니면 묻지 않는다. 처음 보는 판의 절차도 이 조건일 때만 한다.

## 인자

| 인자 | 동작 |
|---|---|
| 없음 | 진단, 사용자 확인, 적용, 검증 |
| `check` | 진단만. 아무것도 바꾸지 않음 |
| `revert` | 패치와 고정을 되돌림. 사용자가 명시했을 때만 |

## 규칙

- 이 작업은 사용자 설정 폴더(`~/.claude`)의 플러그인 캐시를 고치는 설정 변경이다. 서브에이전트에 맡기지 않고 메인 세션에서 직접 실행하고 직접 검증한다.
- 적용은 `--no-update` 로만 실행한다. 인자 없는 apply 는 쓰지 않는다. 활성 OMC 를 도구의 `TARGET_VERSION`(5.7.0)으로 바꾸고, `revert` 로도 버전이 돌아오지 않는다.
- 진단도 늘 `--no-update` 와 함께 한다. 그것 없이 진단하면 도구가 `인자 없이 다시 실행하십시오.` 라고 안내하는데, 인자 없는 apply 를 뜻하므로 따르지 않는다.
- 인자 없는 `--revert` 는 설치된 모든 버전을 되돌리고 고정까지 푼다. 헬퍼 자리 결함에는 도구가 안내하는 대로 활성 폴더만 `--revert --root` 로 되돌린다(3단계 1).
- `--root` 는 폴더의 이름표가 OMC 가 아니면 `OMC 플러그인 폴더가 아님` 으로 멈춘다. `.claude-plugin/plugin.json` 의 name 이 있으면 그것으로, 없으면 `package.json` 의 name 으로 정한다. 다른 폴더를 잘못 준 실수를 막는 확인이고, 이름표가 없는 폴더는 통과한다.
- 쓸 파일이 링크로 플러그인 폴더 밖을 가리키거나 백업 자리(`.omcbak`)가 링크, 또는 일반 파일이 아닌 것(FIFO, 폴더)이면 도구는 쓰지 않고 실패로 센다. 문구는 적용 때 `쓰지 않음`, 되돌리기 때 `되돌리지 않음`, hooks.json 은 `hooks.json 을 건드리지 않음` 이다. 인자 없는 apply 의 판 바꾸기도 `installed_plugins.json.omcbak` 자리가 그렇다면 판을 바꾸지 않고 `installed_plugins.json 을 바꾸지 않음` 으로 멈춘다(종료 1).
- 같은 판 폴더에 새 원본이 깔렸는데 옛 `.omcbak` 이 남은 경우
  - 되돌리기는 지금 파일에 패치가 없고 백업과 글이 다르면 덮지 않는다. `되돌리지 않음: <이름> (지금 파일에 패치가 없고 백업과 글이 다름. 백업이 옛 원본일 수 있음)` 으로 알리고 실패로 센다. hooks.json 은 `hooks.json 을 되돌리지 않음 (...)` 이다.
  - 그 훅은 이미 원본이다. 남은 백업은 옛 원본이다. 지울지 사용자에게 묻고, 고른 경우에만 그 백업을 지운다.
  - 적용은 백업이 지금 원본과 다르면 백업을 지금 원본으로 바꾸고 `ok  옛 백업을 지금 원본으로 바꿈: <이름>` 으로 알린다.
- 패치 규칙은 OMC 훅 코드의 모양에 맞춰져 있다. 처음 보는 OMC 버전이면 반드시 `check` 를 먼저 실행한다.
- `실패 N건` 이 1건 이상이면 멈추고 출력을 그대로 보고한다. 예외는 2단계에서 남기기로 한 `PINNED` 줄 하나뿐이다(3단계 2). 문법 오류가 난 파일은 도구가 원본으로 자동 롤백한다. 고친 hooks.json 이 다시 읽어 JSON 이 아니어도 원본으로 되돌리고(`hooks.json 손상으로 롤백`) 실패로 센다.
- 판정은 출력 문구로 한다. 종료 코드 0 만으로 완료라고 보고하지 않는다.
- 캐시에는 정션이나 심볼릭 링크로 이어진 버전 폴더가 있을 수 있다(예: 옛 버전 폴더가 새 버전을 가리킴). 이때 한 번의 변경이 두 버전 폴더에 함께 보인다. 정상이다.
- 도구는 `os.homedir()/.claude` 를 쓴다. `CLAUDE_CONFIG_DIR` 로 설정 폴더를 옮겼다면 이 도구는 그 폴더를 보지 않는다.
- Codex 에서 실행하면 `workspace-write` 샌드박스가 `~/.claude` 쓰기를 막는다.
  - 진단(`--check --no-update`)과 `probe-pm.mjs` 는 승인 없이 된다(probe 는 임시 폴더에만 쓴다). 진단의 `쓸 수 없음 (쓸 권한이 없음)` 은 샌드박스 때문이며, 패치가 필요한지의 판정은 그대로 맞다.
  - 적용과 되돌리기는 그 명령을 샌드박스 밖 실행으로 승인을 요청해 돌린다. 승인 없이 돌리면 `실패 N건` 으로 끝나고 아무것도 바뀌지 않는다.
  - 승인한 실행은 Codex 0.144.5 에서 적용, 고정, `PROBE GREEN` 까지 확인했다.
  - 승인을 요청할 수 없거나(승인 정책 `never`) 거부되면, 같은 명령을 Codex 입력창에서 `!` 를 붙여 사용자가 직접 실행하게 안내한다(예: `!node "<경로>" --no-update`). 사용자가 친 `!` 명령은 샌드박스 밖에서 돈다(Codex 0.144.5, `-a never` 에서 실측). `codex exec` 처럼 사람이 없는 실행이면 그 명령을 보고하고 멈춘다.
  - `--add-dir ~/.claude` 처럼 설정 폴더를 통째로 여는 방법은 쓰지 않는다. 그 세션이 훅과 설정을 고칠 수 있게 되어 샌드박스가 무력해진다.
- 명령의 자리 표시(`<...>`)에 도구 출력이나 `find` 가 낸 값(경로, 판, 이름)을 넣을 때는 bash, PowerShell 모두 작은따옴표로 감싼다. 값에 작은따옴표(PowerShell 은 `‘` `’` `‚` `‛` 도 작은따옴표로 읽는다)나 줄바꿈이 있으면 명령을 만들지 않고 그 값을 사용자에게 보인다.
- 출력의 origin 에 `https://사용자:토큰@...` 처럼 자격증명이 들어 있으면, 보고할 때 `//` 뒤부터 마지막 `@` 까지를 `***` 로 가린다(도구와 같은 범위). 출력을 그대로 보고하라는 단계에서도 이 가림은 지킨다.
- 옛 판의 도구가 만든 `PINNED` 에는 그 URL 이 남아 있을 수 있다.
  - `--check` 는 그 칸을 `[!] 고정 기록(PINNED)에 옛 URL 칸이 남아 있음 (적용하면 지움)` 으로 알리고 모두 적용된 상태로 보지 않는다.
  - 적용(`--check` 가 아닌 실행)은 그 칸을 지우고 권한을 0600 으로 맞춘다(POSIX. Windows 는 chmod 가 쓰기 비트만 다뤄 폴더의 상속 권한을 따른다).
  - 이 도구가 다 지울 수 없으면(칸이 든 기록이 링크, JSON 이 아님, 폴더에 쓰지 못함, 읽지 못함, 같은 파일의 다른 이름이 있음) `[!] 고정 기록(PINNED)의 옛 URL 칸을 ...` 줄로 알리고 적용은 실패로 센다(종료 1).
  - 다른 이름이 있으면 적용은 이 이름에서만 지우고 다른 이름에는 남긴다. 링크는 따라가 쓰지 않으며, 링크 너머에 그 칸이 없으면 알리지 않는다.
  - 되돌리기는 `PINNED` 를 지운다. 링크 너머에 그 칸이 있거나 링크 너머를 읽지 못하거나, 지우지 못하거나, 같은 파일의 다른 이름이 있을 때만 실패로 센다.
  - 링크가 아닌 기록은 JSON 이 아니거나 읽지 못해도 그냥 지운다. `PINNED` 는 기록일 뿐이라 지워도 고정과 되돌리기에 영향이 없다.
  - 알린 줄은 아래 `PINNED` 줄 다루기대로 묻는다. 기록 파일의 내용은 읽어 보이지 않는다(인증 정보가 들 수 있음).
- `PINNED` 줄 다루기. `[!] 고정 기록(PINNED)의 옛 URL 칸을 ...` 줄이 나오면 그 줄의 경로를 사용자에게 보이고 그 기록을 지울지 남길지 묻는다. `--check` 에서 나온 줄은 2단계 승인 질문에서 함께 묻는다. 적용이나 되돌리기에서 처음 나온 줄은 멈추고 보고한 뒤 묻는다. 이때도 기록의 내용은 읽지 않고 경로만 보인다.
  - 폴더 권한이 원인(`쓰지 못함`)이면 권한을 고칠지도 묻는다.
  - 링크면 URL 칸은 링크가 가리키는 파일에 있다. 그 파일의 경로도 보인다. 경로는 `node -e "console.log(require('fs').realpathSync(process.argv[1]))" '<링크 경로>'` 로 구한다(bash, PowerShell 같음). 그 파일이 `PINNED` 기록이 맞는지는 사용자가 직접 열어 확인한 뒤 답하게 한다(링크는 글자만 보고 막으므로 무관한 파일일 수 있다).
  - 같은 파일의 다른 이름이 있다는 줄이면 그 아래 `다른 이름은 ... 로 찾습니다.` 줄의 번호로 다른 이름을 찾아 경로를 보인다. 찾은 이름 중 `PINNED` 가 아닌 것이 다른 이름이다.
    - POSIX 는 먼저 홈 폴더에서 찾는다: `find "$HOME"/ -xdev -inum <번호> 2>/dev/null`(끝의 `/` 는 홈 폴더가 링크여도 그 안을 찾게 한다).
    - 못 찾으면 번호를 사용자에게 알리고, `PINNED` 가 든 파일 시스템 전체에서 찾을지 묻는다. 오래 걸릴 수 있다.
    - 그 파일 시스템의 맨 위 폴더는 Linux 는 `stat -c %m '<PINNED 가 든 폴더>'` 이다. macOS 는 `df -P '<PINNED 가 든 폴더>' | awk 'NR==2{for(i=6;i<=NF;i++) printf "%s%s",$i,(i<NF?" ":"\n")}'` 이다(공백 든 마운트 지점도 읽음). 그 폴더에서 같은 `find` 를 돌린다.
    - 찾은 경로가 같은 파일인지 확인한다. 적용 전이면 `[ '<찾은 경로>' -ef '<PINNED>' ]` 가 참이어야 한다. 적용 뒤에는 `PINNED` 가 새 파일이다. 그래서 찾은 경로의 장치 번호가 `PINNED` 가 든 폴더의 것과 같아야 한다(Linux `stat -c %d`, macOS `stat -f %d`).
    - Windows 는 적용 전이면 `fsutil hardlink list '<PINNED 경로>'` 가 모든 이름을 보인다. 볼륨 루트 기준 경로라 앞에 드라이브를 붙인다. 적용 뒤에는 `fsutil file queryFileNameById <드라이브>\ <번호>` 이다. 둘 다 관리자 셸에서만 확인했다.
    - 찾은 경로마다 번호를 붙여 보이고, 지울 것을 사용자가 고르게 한다.
    - 찾은 경로가 git 작업 트리 안이면(`git -C '<그 폴더>' rev-parse --is-inside-work-tree` 가 `true`) 지워도 git 이력에는 남는다고 알린다.
    - 찾지 못하면(권한으로 못 본 폴더 등) 번호를 그대로 사용자에게 알린다.
  - 사용자가 지우기를 고르면 그것이 승인이다. 고른 경로만 지운다. 링크면 링크와 그것이 가리키는 파일을, 다른 이름이 있으면 `PINNED` 와 고른 다른 이름을 지운다. 하나라도 남기면 그 안에 URL 이 남는다. 링크가 가리키는 파일이 `PINNED` 기록이 아니라고 사용자가 답하면 그 파일은 지우지 않고 링크만 지울지 묻는다.
  - 남기기로 하면 그 줄은 예상된 실패다. 적용에서는 3단계 2 의 예외, 검증에서는 4단계 1 의 예외를 따른다. 다른 이름이 있는 기록을 남기고 적용하면 적용은 `PINNED` 의 칸만 지운다. 그 뒤 `--check` 는 다른 이름을 보지 못하니 5단계 보고에 그 경로를 적는다.

## 절차

스크립트는 `<이 스킬 디렉터리 절대경로>/scripts/` 의 `omc-patch.mjs` 와 `probe-pm.mjs` 다. 동의를 받는 패치는 `drm-progress.mjs`, `hud-payload.mjs`, `ctx-guard.mjs` 이고, 뒤의 둘은 같은 폴더의 `site-patch.mjs` 를 불러 쓴다. Node 18 이상과 `git` 이 필요하다.
활성 플러그인 폴더(아래 `R`, `$r`)는 명령마다 다시 구한다. 명령마다 새 셸일 수 있다.

bash:
```bash
R=$(node -e 'const j=require(require("path").join(require("os").homedir(),".claude/plugins/installed_plugins.json"));console.log(j.plugins["oh-my-claudecode@omc"][0].installPath)')
```

PowerShell(Windows PowerShell 5.1 과 PowerShell 7 에서 같다):
- `installed_plugins.json` 은 `-Encoding UTF8` 로 읽는다. 5.1 은 BOM 없는 파일을 시스템 코드 페이지(예: 949)로 읽어, 경로에 한글이 있으면 `$r` 이 빈 값이 된다.
- 도구 출력을 변수나 파이프로 받아 판정할 때는 먼저 `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8` 을 실행한다. 5.1 은 node 의 UTF-8 출력을 콘솔 코드 페이지로 읽어 한글 문구가 깨진다. 출력을 그대로 흘려 보는 것은 괜찮다.
- Git Bash 가 있으면 bash 블록을 먼저 쓴다.

```powershell
$r = (Get-Content "$env:USERPROFILE\.claude\plugins\installed_plugins.json" -Raw -Encoding UTF8 | ConvertFrom-Json).plugins.'oh-my-claudecode@omc'[0].installPath
```

### 1. 진단

```bash
node "<이 스킬 디렉터리 절대경로>/scripts/omc-patch.mjs" --check --no-update
```

- `활성 버전: X (installed_plugins.json)` 줄로 실제 활성 버전을 확인한다.
- 그 줄이 `(추정: ...)` 로 끝나면 도구가 `installed_plugins.json` 에서 활성 버전을 찾지 못한 것이다. 결과 줄은 `활성 버전을 확인하지 못했습니다.` 이고, 도구의 적용도 쓰기 전에 멈춘다. 적용하지 않고 출력을 그대로 보고하고 끝낸다.
- `적용됨 A건 / 패치 필요 N건 / 대상 아님 M건` 은 설치된 모든 버전 폴더의 훅을 합친 수다. `적용됨` 은 이미 패치된 훅, `대상 아님` 은 감쌀 `await import` 가 없는 훅이다. 판정은 `결과:` 줄로 한다. 그 아래 `참고:` 줄은 아래 항목대로 다룬다.

| `결과:` 줄 | 다음 |
|---|---|
| `활성 버전을 확인하지 못했습니다.` | 적용하지 않고 위의 `활성 버전:` 줄을 그대로 보고(`installed_plugins.json` 에서 활성 버전을 찾지 못함). 사용자에게 Claude Code 의 `/plugin` 에서 OMC 플러그인(`oh-my-claudecode@omc`)이 설치되어 켜져 있는지 먼저 확인하라고 알림 |
| `hooks.json 을 확인하지 못했습니다.` | 적용하지 않고 위의 `[!]` 줄을 그대로 보고 |
| `훅 스크립트를 확인하지 못했습니다.` | 적용하지 않고 위의 `[!] 읽지 못함` 줄을 그대로 보고(적용도 같은 훅을 읽지 못해 실패한다) |
| `마켓플레이스 origin 을 확인하지 못했습니다.` | 적용하지 않고 위의 `[!]` 줄을 그대로 보고(git 이 없거나 마켓플레이스 저장소를 읽지 못함) |
| `헬퍼 자리 결함 N건이 있습니다.` | 2단계 확인 뒤 3단계에서 활성 폴더부터 되돌림 |
| `고정 기록(PINNED)의 옛 URL 칸이 이 도구로 지울 수 없는 곳에 있습니다.` | 적용할 항목은 없다. 2단계에서 그 기록을 지울지 남길지만 묻는다(`규칙` 절의 `PINNED` 줄 다루기). 어느 쪽이든 그 뒤 4단계 검증으로 건너뜀 |
| `고정 기록(PINNED)을 확인하지 못했습니다.` | 기록을 읽지 못했거나 JSON 이 아니어서 옛 URL 칸이 남았는지 모른다. 바로 위 행과 같이 다룬다 |
| `훅 패치는 모두 적용됐고 자동 업데이트 차단(마켓플레이스 고정)만 남았습니다.` | 2단계에서 자동 업데이트를 막을지만 묻고 3단계 적용(훅은 바뀌지 않음) |
| `훅 패치는 모두 적용됐고 고정 기록(PINNED)의 옛 URL 칸만 남았습니다.` | 2단계에서 그 칸을 지울지만 묻고 3단계 적용(훅은 바뀌지 않음) |
| `적용되지 않은 항목이 있습니다.` | 2단계 확인 뒤 3단계 적용 |
| `적용할 항목은 없지만 ralph 시작 훅이 없습니다.` | 아래 행과 같이 진행하되, OMC 를 지우고 다시 설치해야 ralph 루프가 돌아온다는 `[!]` 줄을 5단계 보고에 그대로 적음 |
| `모두 적용된 상태입니다.` | 4단계 검증으로 건너뜀. DRM 대응 패치를 물을 조건이면 2단계의 그 질문과 3단계 3 만 먼저 한다 |

- 표는 도구가 고르는 순서다. 위에서부터 처음 맞는 줄 하나가 나온다.
- `참고: 비활성 버전 ...` 은 지금 쓰지 않는 버전이라 판정에 들어가지 않는다.
- `결과:` 줄 아래의 `참고: 고정 기록(PINNED)의 옛 URL 칸이 이 도구로 지울 수 없는 곳에 있습니다.` 는 적용할 항목도 있다는 뜻이다. 적용해도 그곳의 칸은 남고 적용은 `실패 1건` 으로 끝난다. 2단계에서 함께 묻는다. 위 표의 같은 문구 결과 줄은 적용할 항목 없이 이것만 남았을 때 나온다. `참고: 고정 기록(PINNED)을 확인하지 못했습니다.` 도 같다. 다만 칸이 있는지 모르는 것이라, 칸이 남아 있으면 적용도 지우지 못한다는 뜻이다.
- DRM 대응 패치도 진단한다. 읽기만 한다.

  ```bash
  node "<이 스킬 디렉터리 절대경로>/scripts/drm-progress.mjs" --check
  ```

  결과 줄은 `DRM 대응 패치` 절의 표대로 다룬다. 훅 패치의 `결과:` 줄과 따로 판정한다.
- HUD payload 추정 끄기와 ctx 경고 훅 끄기도 진단한다. 읽기만 한다.

  ```bash
  node "<이 스킬 디렉터리 절대경로>/scripts/hud-payload.mjs" --check
  node "<이 스킬 디렉터리 절대경로>/scripts/ctx-guard.mjs" --check
  ```

  결과 줄은 `자리 패치 공통 규칙` 절의 표대로, 각각 따로 판정한다. `hud-payload.mjs` 의 `hud-config:` 줄은 `HUD payload 추정 끄기` 절대로 다룬다. `[!] 다른 판(...)에 적용한 이력이 있음` 줄이 있으면 보고에 적는다.
- 인자가 `check` 이면 여기서 결과만 보고하고 끝낸다.

### 2. 확인 (적용 전 필수)

`--check` 결과를 보여 주고 사용자에게 적용해도 되는지 묻는다. 묻기 전에 아래를 알린다. 1단계 결과가 위 표의 `PINNED` 줄이면 적용할 항목이 없다. 적용은 묻지 않고 아래 `PINNED` 항목만 한다.
- 활성 OMC 버전의 `scripts/*.mjs` 와 `hooks/hooks.json` 을 고친다.
- PostToolUse 훅이 없어져 OMC 의 도구 뒤 기능(project-memory 갱신, 규칙 파일 주입, `<remember>` 기록)이 멈춘다. ralph 루프를 시작하는 훅은 남는다.
- 헬퍼 자리 결함이 있으면 활성 폴더를 `.omcbak` 원본으로 먼저 되돌린 뒤 다시 패치한다.
- OMC 마켓플레이스 `origin` 을 `omc-pinned://` 로 바꾼다(`이미 고정됨` 이면 그대로 둔다). OMC 가 더 이상 자동 업데이트되지 않는다.
- 원본은 `.omcbak` 로 남고, 훅 패치와 고정은 모두 `omc-patch revert` 로 되돌린다.
- 훅 패치를 묻는 문장은 다음과 같다. 1단계에서 적용할 것이 없는 부분만 뺀다. "훅 패치: OMC <판>의 훅 스크립트 N개와 `hooks.json` 을 고치고 자동 업데이트를 막을까요? project-memory 갱신, 규칙 파일 주입, `<remember>` 기록이 멈춥니다. 원본은 `.omcbak` 로 남고, `omc-patch revert` 로 모두 되돌릴 수 있습니다."
- 1단계에 `[!] 고정 기록(PINNED)의 옛 URL 칸을 ...` 줄이 있었으면 그 기록을 어떻게 할지 함께 묻는다(`규칙` 절의 `PINNED` 줄 다루기).
  - 적용할 항목도 있으면 답은 셋이다. 지우고 적용(승인한 파일을 지운 뒤 3단계로, 적용은 실패 0건), 남기고 적용(3단계로, 그 줄 하나가 실패로 남아 `실패 1건`), 적용하지 않음(여기서 끝냄).
  - 1단계 결과가 위 표의 `PINNED` 줄이면 적용할 항목이 없다. 적용은 묻지 않고 지울지 남길지만 묻는다. 어느 쪽이든 그 뒤 4단계로 건너뛴다.
- DRM 대응 패치를 물을 조건이면(`DRM 대응 패치` 절) 따로 묻는다. "DRM 대응: OMC ralph 의 `progress.txt` 를 `progress.md` 로 만들도록 패치할까요?" 훅 패치만 승인하고 이것은 거절할 수 있다. 훅 패치가 모두 적용된 상태여도 이 질문은 한다.
- HUD payload 추정 끄기를 물을 조건이면 따로 묻는다. "HUD payload 추정 끄기: OMC HUD 가 상태표시줄마다 세션 기록을 읽어 `payload est` 를 계산하는 호출을 멈출까요? `setup-hud` 래퍼의 PL 경고는 그대로입니다." `hud-config: payloadWarning 숨김` 이었으면 `되돌릴 백업` 경로를 보이고, `layout` 을 그 백업대로 되돌릴지도 함께 묻는다.
- ctx 경고 훅 끄기를 물을 조건이면 따로 묻는다. "ctx 경고 끄기: OMC 훅이 context 사용률로 `/compact` 를 요구하거나 경고하는 세 곳(Stop 차단, 도구 뒤 경고, 에이전트 띄우기 차단. 새 OMC 는 앞의 둘)을 끌까요? Claude Code 의 자동 compaction 은 그대로입니다."
- 처음 보는 판이면 두 질문에 `--check` 가 보인 자리 줄을 함께 보인다(`자리 패치 공통 규칙` 절).
- 질문마다 따로 승인하거나 거절할 수 있다. 승인이 없으면 적용하지 않는다.

### 3. 적용

1. 1단계가 헬퍼 자리 결함을 냈으면 활성 폴더만 먼저 되돌린다. `--root` 는 그 폴더의 훅과 `hooks.json` 만 다룬다. 마켓플레이스 고정과 다른 버전 폴더는 건드리지 않는다.

   ```bash
   R=$(node -e 'const j=require(require("path").join(require("os").homedir(),".claude/plugins/installed_plugins.json"));console.log(j.plugins["oh-my-claudecode@omc"][0].installPath)')
   node "<이 스킬 디렉터리 절대경로>/scripts/omc-patch.mjs" --revert --root "$R"
   ```

   PowerShell:
   ```powershell
   $r = (Get-Content "$env:USERPROFILE\.claude\plugins\installed_plugins.json" -Raw -Encoding UTF8 | ConvertFrom-Json).plugins.'oh-my-claudecode@omc'[0].installPath
   node "<이 스킬 디렉터리 절대경로>\scripts\omc-patch.mjs" --revert --root $r
   ```

   - `되돌림  <훅 이름>` 줄과 `되돌리기 완료.` 를 확인한다. 끝의 `재시작해야 반영됩니다` 는 이 중간 단계에서는 무시한다. 2 에서 바로 다시 패치한다.
   - `되돌리기를 끝내지 못했습니다.` 가 나오면 멈추고 위의 `[!]` 줄을 그대로 보고한다. 종료 코드는 1 이다. 끝 줄의 `실패 N건` 은 쓰기를 거부한 파일, `되돌리지 못한 것 N건` 은 백업이 없거나 수동 백업 후보를 쓸 수 없어 남은 파일이다. 끝 줄은 링크로 같은 폴더를 가리키는 판이 여럿이어도 파일마다 한 번 센다.
   - `[!]` 줄에 `패치는 있는데 백업이 없어 되돌리지 못했습니다 — <이름>` 이 있으면 그 파일에 `.omcbak` 백업이 없는 것이다. 이 도구로는 되돌릴 원본이 없으니 멈추고 보고한다.
     - 원본은 같은 버전의 OMC 저장소에서 다시 받아야 한다. 이 명령은 사용자 승인 뒤에만 실행한다.
     - 파이프 대신 새 임시 폴더의 파일을 거친다. Windows PowerShell 5.1 의 파이프는 바이너리를 텍스트로 바꿔 파일을 깨뜨린다.
     - bash: `T=$(mktemp -d) && echo "임시 폴더: $T" && git -C '<마켓플레이스 폴더>' archive -o "$T/src.tar" 'v<버전>' 'scripts/<이름>.mjs' && tar -xf "$T/src.tar" -C '<활성 폴더>'` 를 한 줄로 실행한다.
     - PowerShell: `$T = Join-Path ([IO.Path]::GetTempPath()) ([IO.Path]::GetRandomFileName()); if (New-Item -ItemType Directory $T -ErrorAction SilentlyContinue) { "임시 폴더: $T"; git -C '<마켓플레이스 폴더>' archive -o "$T\src.tar" 'v<버전>' 'scripts/<이름>.mjs'; if ($LASTEXITCODE -eq 0) { tar -xf "$T\src.tar" -C '<활성 폴더>' } }` 를 한 줄로 실행한다.
     - 둘 다 임시 폴더를 만들지 못하면 git 도 tar 도 돌리지 않는다.
     - 찍힌 임시 폴더는 결과를 본 뒤(실패했어도) 따로 지운다(bash: `rm -rf "<찍힌 경로>"`, PowerShell: `Remove-Item -Recurse -Force "<찍힌 경로>"`). 한 명령에 묶으면 `codex exec` 가 전체를 거절한다. 지우기가 거절되면 그 경로만 보고한다.

2. 적용한다.

   ```bash
   node "<이 스킬 디렉터리 절대경로>/scripts/omc-patch.mjs" --no-update
   ```

   - `패치 N건 / 실패 0건`, `[3/4]` 의 PostToolUse 제거, `[4/4]` 의 고정 결과를 확인한다.
   - 끝 줄 `완료. 실패 N건.` 의 N 이 1 이상이면 멈추고 출력 그대로 보고한다. 예외는 하나다. `완료. 실패 1건.` 이고 그 1건이 2단계에서 남기기로 한 `PINNED` 의 `[!]` 줄이면 멈추지 않고 4단계로 간다. 끝의 `[!] PostToolUse 훅 제거는 ...` 줄은 재시작 안내라 실패가 아니다.
   - `완료. 실패 1건.` 이고 그 1건이 1단계에 없던 `[!] 고정 기록(PINNED)` 줄이면 멈추고 보고한 뒤 `PINNED` 줄 다루기대로 묻는다. 훅 패치는 이미 적용돼 있다. 지우기로 하면 지운 뒤, 남기기로 하면 그대로 4단계로 간다.
   - `[!] 헬퍼 자리 결함 N건은 고치지 않았습니다.` 가 나오면 1 을 건너뛰었거나 1 이 그 파일을 되돌리지 못한 것이다. 1 과 2 를 한 번만 다시 한다. 다시 해도 같으면 멈추고 보고한다.

3. DRM 대응 패치를 승인받았으면 적용한다.

   ```bash
   node "<이 스킬 디렉터리 절대경로>/scripts/drm-progress.mjs"
   ```

   - `완료. 실패 0건.` 을 확인한다. 실패가 있으면 멈추고 출력을 그대로 보고한다. 이때 세 파일은 바뀌지 않았거나 원본으로 되돌아가 있다.

4. HUD payload 추정 끄기를 승인받았으면 적용한다. 처음 보는 판이면 끝에 `--accept-version '<판>'` 을 붙인다.

   ```bash
   node "<이 스킬 디렉터리 절대경로>/scripts/hud-payload.mjs"
   ```

   - `완료. 실패 0건.` 을 확인한다. 실패가 있으면 멈추고 출력을 그대로 보고한다. 파일은 바뀌지 않았거나 원본으로 되돌아가 있다.
   - `hud-config.json` 되돌리기도 승인받았으면 `node "<이 스킬 디렉터리 절대경로>/scripts/hud-payload.mjs" --restore-config '<백업 경로>'` 를 실행하고 `결과: hud-config.json 의 layout 을 백업대로 되돌렸습니다.` 를 확인한다.

5. ctx 경고 훅 끄기를 승인받았으면 적용한다. 처음 보는 판이면 끝에 `--accept-version '<판>'` 을 붙인다.

   ```bash
   node "<이 스킬 디렉터리 절대경로>/scripts/ctx-guard.mjs"
   ```

   - `완료. 실패 0건.` 을 확인한다. 실패가 있으면 멈추고 출력을 그대로 보고한다. 고칠 파일은 바뀌지 않았거나 원본으로 되돌아가 있다.

### 4. 검증 (다섯 가지 모두. 동의받은 패치마다 하나씩 더)

1. 다시 진단한다. `결과: 모두 적용된 상태입니다.`(1단계에서 ralph 시작 훅이 없다고 나왔으면 그 줄)가 나와야 하고, 활성 버전에 `헬퍼 자리 결함` 줄이 없어야 한다. 사용자가 `PINNED` 를 남기기로 했으면 `결과: 고정 기록(PINNED)의 옛 URL 칸이 이 도구로 지울 수 없는 곳에 있습니다.` 나 `결과: 고정 기록(PINNED)을 확인하지 못했습니다.` 와 그 `[!]` 줄이 나오는 것은 정상이다. 나머지 검증을 계속한다.

   ```bash
   node "<이 스킬 디렉터리 절대경로>/scripts/omc-patch.mjs" --check --no-update
   ```

2. 패치된 훅의 문법과 헬퍼 자리를 확인한다. `*.omcbak` 와 짝인 파일마다 `node --check` 의 종료 코드가 0 이고, `--scan` 이 낸 헬퍼 깊이가 모두 0 이면 정상이다.

   bash:
   ```bash
   R=$(node -e 'const j=require(require("path").join(require("os").homedir(),".claude/plugins/installed_plugins.json"));console.log(j.plugins["oh-my-claudecode@omc"][0].installPath)')
   set --; [ -z "$(find "$R/scripts" -maxdepth 1 -name '*.omcbak')" ] || for b in "$R"/scripts/*.omcbak; do f="${b%.omcbak}"; node --check "$f"; rc=$?; echo "$(basename "$f") syntax=$rc"; set -- "$@" "$f"; done
   node "<이 스킬 디렉터리 절대경로>/scripts/omc-patch.mjs" --scan "$@" | node -e 'let s="";process.stdin.on("data",(d)=>{s+=d}).on("end",()=>{for(const x of JSON.parse(s))console.log(require("path").basename(x.file),"depth="+x.helperDecls.map((d)=>d.depth).join(","))})'
   ```

   PowerShell:
   ```powershell
   $r = (Get-Content "$env:USERPROFILE\.claude\plugins\installed_plugins.json" -Raw -Encoding UTF8 | ConvertFrom-Json).plugins.'oh-my-claudecode@omc'[0].installPath
   [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
   $f = @(Get-ChildItem "$r\scripts\*.omcbak" | % { $_.FullName -replace '\.omcbak$','' })
   $f | % { node --check $_; "{0} syntax={1}" -f (Split-Path $_ -Leaf), $LASTEXITCODE }
   (node "<이 스킬 디렉터리 절대경로>\scripts\omc-patch.mjs" --scan @f | ConvertFrom-Json) | % { "{0} depth={1}" -f (Split-Path $_.file -Leaf), (@($_.helperDecls | % depth) -join ',') }
   ```

3. 패치된 훅 하나를 플러그인의 `scripts/run.cjs` 로 실제 실행한다.
   `OMC_NOTIFY=0` 은 이 시험 실행이 사용자의 알림 채널로 `session-idle` 알림을 보내지 않게 한다.

   bash:
   ```bash
   R=$(node -e 'const j=require(require("path").join(require("os").homedir(),".claude/plugins/installed_plugins.json"));console.log(j.plugins["oh-my-claudecode@omc"][0].installPath)')
   echo '{"session_id":"smoke-test","cwd":"/nonexistent","hook_event_name":"Stop"}' | CLAUDE_PLUGIN_ROOT="$R" OMC_NOTIFY=0 node "$R/scripts/run.cjs" "$R/scripts/persistent-mode.mjs"; echo "exit=$?"
   ```

   PowerShell:
   ```powershell
   $r = (Get-Content "$env:USERPROFILE\.claude\plugins\installed_plugins.json" -Raw -Encoding UTF8 | ConvertFrom-Json).plugins.'oh-my-claudecode@omc'[0].installPath
   $env:CLAUDE_PLUGIN_ROOT = $r; $env:OMC_NOTIFY = '0'
   '{"session_id":"smoke-test","cwd":"C:\\nonexistent","hook_event_name":"Stop"}' | node "$r\scripts\run.cjs" "$r\scripts\persistent-mode.mjs"; "exit=$LASTEXITCODE"
   Remove-Item Env:CLAUDE_PLUGIN_ROOT, Env:OMC_NOTIFY
   ```

   `{"continue":true,...}` 형태의 출력과 종료 코드 0 이면 정상. 훅 이름이 없으면 `*.omcbak` 와 짝인 다른 훅으로 바꾼다.

4. project-memory 훅이 실제로 일하는지 확인한다. 이 확인은 임시 폴더의 스크래치 프로젝트에서 훅을 돌린다. 홈, 설정 폴더, 상태 폴더도 그 안을 가리키게 하고 끝나면 지운다. 사용자의 `~/.claude` 와 작업 폴더의 `.omc` 는 건드리지 않는다.

   ```bash
   R=$(node -e 'const j=require(require("path").join(require("os").homedir(),".claude/plugins/installed_plugins.json"));console.log(j.plugins["oh-my-claudecode@omc"][0].installPath)')
   node "<이 스킬 디렉터리 절대경로>/scripts/probe-pm.mjs" --plugin "$R"
   ```

   PowerShell:
   ```powershell
   $r = (Get-Content "$env:USERPROFILE\.claude\plugins\installed_plugins.json" -Raw -Encoding UTF8 | ConvertFrom-Json).plugins.'oh-my-claudecode@omc'[0].installPath
   node "<이 스킬 디렉터리 절대경로>\scripts\probe-pm.mjs" --plugin $r
   ```

   | 결과 | 뜻과 다음 |
   |---|---|
   | `PROBE GREEN` | 정상 |
   | `PROBE RED: project-memory 파일이 없음` | 훅이 돌았지만 아무 일도 안 했다. 1단계나 4.1, 4.2 가 헬퍼 자리 결함을 보였고 2단계 승인이 있으면 3단계를 한 번만 다시 한다. 결함이 보이지 않거나 다시 해도 RED 면 출력을 그대로 보고하고 멈춘다. 느린 PC 에서 import 가 10초 제한에 걸린 경우처럼 원인이 다를 수 있다 |
   | 그 밖의 `PROBE RED` | 출력을 그대로 보고하고 멈춘다 |
   | 종료 코드 2 와 `훅 스크립트가 없습니다` 줄 | 그 버전에 project-memory 훅이 없다. 해당 없음으로 적는다 |
   | 그 밖의 `probe-pm:` 줄(종료 코드 2) | 명령 오류다. 경로를 다시 구해 한 번만 다시 실행한다. 같으면 출력을 보고하고 멈춘다 |
   | 판정 줄 뒤의 `probe-pm: 임시 폴더를 지우지 못함` | 판정은 그대로 쓴다. 남은 임시 폴더 경로를 보고에 적어 사용자가 지우게 한다 |

5. 마켓플레이스 고정을 확인한다. 명령은 origin 이 `omc-pinned://` 로 시작하는지만 보고 `pinned` 나 `not-pinned` 한 단어를 낸다. origin 의 자격 증명과 쿼리 값은 출력에 나오지 않는다. `pinned` 면 고정된 것이다.

   ```bash
   case "$(git -C "$HOME/.claude/plugins/marketplaces/omc" config --get remote.origin.url)" in omc-pinned://*) echo pinned;; *) echo not-pinned;; esac
   ```

   PowerShell:

   ```powershell
   if ((git -C "$env:USERPROFILE/.claude/plugins/marketplaces/omc" config --get remote.origin.url) -like 'omc-pinned://*') { 'pinned' } else { 'not-pinned' }
   ```

6. DRM 대응 패치를 적용했으면 `drm-progress.mjs --check` 가 `결과: 적용된 상태입니다.` 를 내야 한다.

7. HUD payload 추정 끄기를 적용했으면 두 가지를 확인한다.
   - `hud-payload.mjs --check` 가 `결과: 적용된 상태입니다.` 를 낸다.
   - 패치한 판의 HUD 를 실제 세션 기록으로 한 번 그린다. 기록을 주지 않으면 `~/.claude/projects` 에서 가장 최근 세션 기록을 쓴다. 지금 세션의 기록 경로를 알면 그것을 준다.

     ```bash
     node "<이 스킬 디렉터리 절대경로>/scripts/hud-payload.mjs" --render
     ```

     - 도구가 세 번 그린다: OMC HUD 를 실제 기록으로, `settings.json` 의 상태표시줄 명령을 실제 기록으로, OMC HUD 를 23MB 가짜 기록(OMC 경고 기준 22MB 를 넘음)으로.
     - OMC HUD 는 상태표시줄 로더(`~/.claude/hud/omc-hud.mjs`)로 그린다(`OMC HUD (로더)` 줄). 로더가 실제로 불러오는 판을 타므로, 패치가 다른 판에 들어갔으면 가짜 기록 줄에 `payload est` 가 나와 실패한다. 로더가 없으면 고친 판의 `dist/hud/index.js` 를 그린다.
     - 가짜 기록은 패치 전이면 `payload est` 줄이 나오는 크기라 실제 기록이 작아도 패치를 확인한다. 다만 `settings.json` 이나 `hud-config.json` 이 `payloadWarning` 을 숨기면 패치 전에도 줄이 나오지 않는다. 그때 도구가 `참고:` 줄로 알리며, 패치는 `--check` 의 결과 줄로 판정한다.
     - 줄마다 `종료 0, payload est 줄 0, ctx 있음` 이어야 한다. 상태표시줄 명령이 `setup-hud` 래퍼(`omc-hud-custom`)이고 그 래퍼가 payload-mon 모듈 사본(`payload-mon/payload-size.mjs`, 래퍼 곁이나 `~/.claude/hud/`)을 가졌으면 `PL 있음` 도 있어야 한다. 사본이 없으면 래퍼가 PL 칸을 그리지 않으므로 `참고:` 줄로만 알리고 판정에 넣지 않는다. `결과: payload est 줄이 없고 HUD 가 그려집니다.` 와 종료 코드 0 이면 통과다.
     - 그리는 동안 OMC 가 남기는 상태는 임시 폴더(`OMC_STATE_DIR`)에 두고 끝나면 지운다.
     - `결과: payload est 줄이 남았거나 ...` 면 위 줄을 그대로 보고하고 멈춘다. HUD 는 상태표시줄 명령이 돌 때마다 파일을 새로 읽으므로 재시작 없이 반영된다.
8. ctx 경고 훅 끄기를 적용했으면 `ctx-guard.mjs --check` 가 `결과: 적용된 상태입니다.` 를 내야 한다.

### 5. 보고

- 활성 버전, 패치 건수, 헬퍼 자리 결함 처리 여부, PostToolUse 제거 목록, 고정 상태, project-memory 확인 결과
- `PINNED` 줄이 있었으면 어떻게 했는지(지운 경로, 또는 남긴 기록과 그 경로. 다른 이름이 있던 기록은 다른 이름의 경로)
- DRM 대응 패치를 했으면 그 결과. 이미 있는 `.omc/progress.txt` 는 그대로 남고 새 진행 기록은 `.omc/progress.md` 에 생긴다는 점
- HUD payload 추정 끄기를 했으면 `--render` 의 세 줄과 결과, `hud-config.json` 을 되돌렸는지
- ctx 경고 훅 끄기를 했으면 그 결과. Claude Code 의 자동 compaction 은 그대로라는 점
- 두 패치는 OMC 판이 바뀌면 사라진다. 판이 바뀐 뒤 이 스킬을 다시 돌리면 1단계가 `다른 판(...)에 적용한 이력이 있음` 으로 알린다는 점
- 훅 스크립트 패치는 바로 적용된다. 훅이 호출될 때마다 파일을 새로 읽기 때문이다.
- PostToolUse 제거는 `hooks.json` 변경이라 각 세션을 다시 시작해야 적용된다.
- Windows 에서 이미 쌓인 커널 풀은 재부팅으로만 회수된다. 재부팅은 사용자가 직접 한다.
- Windows 에서 효과를 재려면 부하가 비슷한 24시간끼리 커널 풀 증가량을 비교한다. 유휴 시간에 늘지 않은 것은 증거가 아니다.

## 되돌리기 (인자 `revert`)

```bash
node "<이 스킬 디렉터리 절대경로>/scripts/omc-patch.mjs" --revert
```

- `.omcbak` 백업으로 설치된 모든 버전의 훅 스크립트와 `hooks.json` 을 되돌리고 마켓플레이스 `origin` 을 원래 URL 로 복구한다.
- DRM 대응 패치가 적용돼 있으면(`drm-progress.mjs --check` 에 `적용됨` 줄) 그것도 되돌릴지 먼저 묻는다. DRM PC 에서 되돌리면 OMC ralph 가 다시 `progress.txt` 를 만든다. 고른 경우에만 아래를 실행한다.
- 판 하나의 세 파일을 함께 되돌리거나 하나도 되돌리지 않는다. 이 도구가 만든 글일 때만 되돌리고, 그 뒤 고쳐진 파일이나 백업이 없는 패치본이 있으면 그 판은 하나도 되돌리지 않고 `되돌리지 않음` 으로 알린다. 쓰다가 실패하면 이번에 되돌린 파일을 패치본으로 다시 쓴다.
- 지금 파일이 이미 원본인데 옛 백업이 남은 경우(같은 판 폴더에 새 원본이 깔림)는 실패가 아니다. `이미 원본. 옛 백업이 남음` 으로 알리고, 다음 적용이 그 백업을 지금 원본으로 바꾼다.

  ```bash
  node "<이 스킬 디렉터리 절대경로>/scripts/drm-progress.mjs" --revert
  ```

  `되돌리기 완료.` 를 확인한다. `되돌리기를 끝내지 못했습니다.` 면 위의 `[!]` 줄을 그대로 보고한다.
- HUD payload 추정 끄기나 ctx 경고 훅 끄기가 적용돼 있으면(`--check` 에 `적용됨` 줄) 그것도 되돌릴지 따로 묻는다. 고른 것만 실행한다.

  ```bash
  node "<이 스킬 디렉터리 절대경로>/scripts/hud-payload.mjs" --revert
  node "<이 스킬 디렉터리 절대경로>/scripts/ctx-guard.mjs" --revert
  ```

  - `되돌리기 완료.` 를 확인한다. 판 하나의 파일을 모두 되돌리거나 하나도 되돌리지 않는다. 바꾼 뒤 손으로 고쳐 모양이 달라진 파일이 있으면 `되돌리지 않음: <파일> (처음 보는 모양이라 되돌리지 않음. 원본 백업: <경로>)` 로 알린다. 그 줄을 그대로 보고하고, 백업으로 덮어쓸지는 사용자가 정한다.
  - `hud-config.json` 은 되돌리지 않는다.
- 되돌린 뒤 Claude Code 를 다시 시작해야 반영된다.
- `되돌리기를 끝내지 못했습니다.` 가 나오면 위의 `[!]` 줄을 그대로 보고한다. 종료 코드는 1 이다. 백업이 없어 남은 파일과 hooks.json 도 이 끝 줄로 끝난다.
- 고정 기록(`PINNED`)을 지우지 못하면(읽기 전용 폴더, 폴더인 `PINNED`) `[!] 고정 기록(PINNED)을 지우지 못함` 으로 알리고 실패로 센다. 링크인 `PINNED` 너머에 옛 URL 칸이 있으면 링크를 두고 `[!]` 로 알린다. 옛 URL 칸이 든 기록에 같은 파일의 다른 이름이 있으면 이 이름만 지우고 `[!]` 로 알린다. 셋 다 origin 은 그대로 되돌린다. 위 `규칙` 절의 `PINNED` 줄 다루기대로 사용자에게 묻는다.
- `이 도구가 만들지 않은 수정이 남아 있습니다` 가 나오면 백업이 없는 손 수정이다. 출력에 적힌 복구 명령을 그대로 보고하고, 사용자 승인 없이 실행하지 않는다.

## 함정

- 도구의 `TARGET_VERSION`(5.7.0)은 소스에 고정돼 있다. 인자 없는 apply 만 이 값을 쓰고, 이 스킬은 그 apply 를 쓰지 않는다.
- OMC 가 훅 코드 구조를 바꾸면 패치 대상이 0건으로 나오거나 변환이 실패할 수 있다. 이때 `실패 N건` 과 `변환 실패` 를 그대로 보고한다.
- 헬퍼 자리 결함이 남은 채 `revert` 없이 적용을 다시 돌려도 바뀌는 것이 없다. 이미 감싼 파일은 건너뛰기 때문이다.
- `--root` 와 `--revert --root` 는 그 폴더만 다룬다. 고정 해제까지 하려면 인자 없는 `--revert` 를 쓴다.
- 고정을 풀지 않고 OMC 를 올리려면 먼저 `revert` 한다. 그렇지 않으면 마켓플레이스 fetch 가 계속 실패한다.
- 고정 기록(`PINNED`)은 `~/.claude/omc-local-patches/PINNED` 에 생긴다.
  - 고정한 시각, 패치한 판, 기기 이름만 담고 URL 은 담지 않는다.
  - 옛 판의 기록에 URL 칸이 있으면 `--check` 가 알리고 다음 적용 때 지운다. 지우지 못하면 `[!]` 로 알리고 실패로 센다(링크는 따라가 쓰지 않음).
  - 하드 링크로 이어진 다른 이름에는 그 칸이 남는다. 기록을 읽지 못했거나 JSON 이 아니면 남았을 수 있다고 알린다. 도구는 그 이름을 찾을 번호를 알린다.
  - POSIX 에서는 이 계정만 읽을 수 있다(0600). 기록 폴더는 처음 만들 때 이 계정만 쓰게(0700) 만든다. Windows 에서는 폴더의 상속 권한을 따른다.
  - 기록일 뿐이라 지워도 고정은 풀리지 않고, 이미 고정된 상태에서는 다시 만들어지지 않는다.
  - `revert` 는 origin 값에서만 원래 URL 을 되찾는다. 다른 기기의 기록이면 알리기만 한다.
- `--check` 와 `--revert` 를 함께 주면 도구는 아무것도 하지 않고 종료 코드 1 로 멈춘다. 진단만 하려면 `--check` 만 준다.
- 도구는 git 을 부를 때 저장소를 고르는 변수(`GIT_DIR`, `GIT_WORK_TREE` 등 `git rev-parse --local-env-vars` 목록)를 지운다. git 훅 안에서 불러도 마켓플레이스 저장소만 다룬다.
- 마켓플레이스의 `.git` 이 깨졌으면(중단된 clone 등) git 이 위쪽 저장소로 올라가지 못하게 막는다. 그때 `[4/4]` 는 `origin remote 없음` 으로 끝나고 고정하지 않는다.
- `--scan` 은 읽기만 한다. 플러그인 캐시도 `installed_plugins.json` 도 읽지 않고 준 파일만 본다.
- 도구는 모르는 인자를 받지 않는다. `--check`, `--revert`, `--no-update`, `--root <폴더>`, `--scan <파일>...`, `--help` 밖의 인자나 `--root=<폴더>` 꼴을 주면 아무것도 하지 않고 사용법과 함께 종료 1 로 멈춘다.
- 도구는 출력의 URL 을 `//` 뒤부터 마지막 `@` 까지 `***` 로 가린다. 비밀번호에 `/` `?` `#` 가 들어도 새지 않고, 경로에 `@` 가 든 URL 은 호스트까지 가려진다. 도구는 origin 을 설정 값 그대로 읽어 고정하고 되돌린다(전역 `insteadOf` 를 펼치지 않음).
- 인자 없는 apply 의 태그 받기는 시간 제한(120초)이 다 되거나 Ctrl+C 를 받으면 git 이 띄운 보조 프로세스까지 함께 끝낸다.
- 인자 없는 apply 가 태그를 받지 못하면 그 까닭을 한 줄로 알린다. 그 줄과 `--check` 의 origin 줄, `고정 실패`, `고정 해제 실패`, `origin 을 읽지 못함` 줄의 주소는 기본 상류(`https://github.com/Yeachan-Heo/oh-my-claudecode.git`)면 가린 꼴 그대로(쿼리는 이름 없는 토큰까지 통째로 `?***`), 그 밖이면 scheme 과 host 까지만 싣는다. 미러의 경로, 조각, `;` 매개변수에는 토큰이 들 수 있기 때문이다. 기본 상류인지는 호스트 앞의 사용자 정보만 빼고 본다. 경로의 `@` 뒤에 기본 상류를 적은 다른 호스트의 주소와 scheme 이 없는 주소(git 은 `user:<토큰>@github.com/...` 을 host `user` 의 scp 꼴로 읽는다)는 기본 상류가 아니다. git 의 줄에 든 주소는 git 이 찍은 그대로 읽어 꼴을 정하고, 줄의 나머지는 사용자 정보와 쿼리 값을 가린다. 다음 중 하나면 git 의 문구는 싣지 않고 종료 코드만 알린다. 그런 주소에서는 curl 이나 git 의 문구에 사용자 이름과 비밀번호 조각이 따옴표 밖에도 실릴 수 있기 때문이다.
  - origin 에 사용자 정보가 있음
  - git 의 오류 줄에 사용자 정보가 든 주소가 남음(전역 `insteadOf` 가 더한 것. 바른 꼴이면 git 이 줄에서 떼므로 그 줄은 그대로 싣는다)
  - 프록시 주소(`http_proxy` 같은 환경 변수, `http.proxy` 설정)의 사용자 정보에 날 `/` `?` `#` `\` 가 있음
- origin 을 바꾸지 못하면(`.git` 쓰기 권한 등) `[!] 고정 실패` 나 `[!] 고정 해제 실패` 와 종료 1 로 끝난다. 그 줄을 그대로 보고한다. 고정 해제에 실패하면 도구가 원래 URL 을 호스트까지만 보인다. 원문은 origin 의 `omc-pinned://` 뒤에 그대로 남는다.
- `--check` 는 쓸 수 없는 파일을 `패치 필요, 쓸 수 없음` 으로 미리 알린다. 폴더 밖 링크 때문에 되돌리지 못한 파일은 손 복구 방법을 함께 낸다. 링크 대상 파일이 지금 이 도구가 만드는 패치본과 같지 않거나(옛 헬퍼로 패치한 파일도) 읽어 확인할 수 없으면 덮어쓰라고 하지 않고, 링크가 가리키는 곳이 맞는지 먼저 확인하라고 한다. 사용자 승인 없이 그 방법을 실행하지 않는다.
- 파일은 새 임시 파일을 디스크까지 내린 뒤 rename 으로 바꾼다. 디스크로 내리기를 받지 않는 파일 시스템(fsync 가 `EINVAL`, `ENOTSUP`)에서는 내리지 않고 바꾼다. 하드 링크로 이어진 폴더 밖 파일은 바뀌지 않는다. 쓰지 못한 파일은 `쓰지 못함` 으로 이름을 대고 실패로 센다.
- 읽을 수 없는 훅과 쓸 수 없는 훅
  - 읽을 수 없는 훅(권한, 폴더, FIFO)은 `읽지 못함: <이름> (<코드>)` 으로 알리고 실패로 센다.
  - 이미 있는 백업(`.omcbak`)을 읽지 못하면 적용은 그 훅을 패치하지 않고 `읽지 못함: <이름> 의 백업 (<코드>)` 으로 알리고 실패로 센다. hooks.json 은 `hooks.json 의 백업을 읽지 못함 (<코드>)` 이다.
  - 쓸 권한이 없거나 일반 파일이 아닌 훅은 `쓰지 않음: <이름> (쓸 권한이 없음 또는 일반 파일이 아님)` 으로 알리고 실패로 센다.
  - `--check` 는 활성 버전의 훅을 읽지 못하면 `결과: 훅 스크립트를 확인하지 못했습니다.` 와 종료 1 로 끝난다. 다시 실행하라고 하지 않는다.
  - 비활성 버전의 훅이나 `hooks.json` 을 읽지 못하면 결과 줄은 바꾸지 않고 `참고:` 줄로 알린다. 종료 코드는 그래도 1 이다.
- 설정 파일도 일반 파일만 읽는다.
  - `installed_plugins.json` 이 FIFO 처럼 일반 파일이 아니면 활성 버전이 `(추정: ...)` 으로 나온다.
  - `settings.json` 이 그렇다면 `DISABLE_AUTOUPDATER` 줄을 생략한다.
- 도구가 처리하지 못한 오류는 경로를 정화한 한 줄과 종료 1 로 끝난다.
- 도구의 주석과 출력 문구는 한글이다.
- 훅 패치와 ctx 경고 훅 끄기는 `scripts/post-tool-verifier.mjs` 를 함께 고친다.
  - ctx 패치를 되돌려도 훅 패치는 남는다(바꾼 글만 되바꿈).
  - 훅 패치를 되돌리면 그 파일은 훅 패치의 `.omcbak` 으로 돌아간다. ctx 패치를 훅 패치 뒤에 했으면 그 파일의 ctx 패치도 함께 사라진다. 그 뒤 `ctx-guard.mjs --check` 가 `결과: 적용되지 않았습니다.` 를 내면 다시 적용한다.
  - ctx 패치를 훅 패치보다 먼저 했으면 훅 패치의 `.omcbak` 에 ctx 패치가 든다. 그 뒤 ctx 만 되돌리고 나중에 훅 패치를 되돌리면 `post-tool-verifier.mjs` 만 ctx 패치된 채 돌아온다. 그때 `ctx-guard.mjs --check` 는 `적용됨` 과 `패치 필요` 가 섞인 채 `결과: 적용되지 않았습니다.` 를 낸다. 끄려면 다시 적용하고, 켜려면 다시 되돌린다.
  - 4단계 2 의 `*.omcbak` 목록에 ctx 백업(`.omcbak-ctx`)은 들지 않는다.
- `hud-payload.mjs`, `ctx-guard.mjs` 는 `--check`, `--revert`, `--root <폴더>`, `--accept-version <판>`, `--help` 만 받는다. `hud-payload.mjs` 는 `--render [<기록>]`, `--restore-config <백업>` 도 받는다. 그 밖의 인자는 사용법과 함께 종료 1 로 멈춘다.
- `--render` 는 사용자의 상태표시줄 명령을 실제로 한 번 실행한다. Claude Code 가 상태표시줄을 그릴 때 하는 일과 같다. 그리는 동안 작업 폴더는 임시 폴더이고 끝나면 지운다.
