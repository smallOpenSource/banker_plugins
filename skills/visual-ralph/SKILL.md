---
name: visual-ralph
description: "프론트엔드 UI 를 레퍼런스(생성 이미지, 정적 이미지, 라이브 URL)에 맞춰 측정하며 구현. `ralph` 가 구현하고 Visual Verdict 점수가 90 이상이 될 때까지 픽셀 비교와 수정을 반복한 뒤, 재사용 디자인 시스템으로 정리. 'visual-ralph'/'비주얼 랄프'/'UI 클론'/'레퍼런스대로 구현' 시 사용."
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/run.cjs" "${CLAUDE_PLUGIN_ROOT}/hooks/reply-check.mjs" visual-loop.mjs'
          timeout: 10
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# visual-ralph — 측정 기반 비주얼 빌드 루프

사용자가 프론트엔드 UI를 **주관적 서술이 아니라 측정된 반복**으로 구현/리스타일하려 할 때 쓴다:
승인된 레퍼런스(생성 이미지 / 정적 이미지 / 라이브 URL 파생)를 타깃으로 삼아 `ralph` 가 구현하고,
**Visual Verdict** 점수가 이터레이션을 이끈다. (OMX `visual-ralph` 를 banker 로 이식 — 양 런타임 제공.)
답변은 한글(기술 토큰, 경로, 명령은 영문).

이건 **오케스트레이션 스킬**이다. 기존 스킬을 조합할 뿐, 자체 런타임 명령·의존·앱 가정을 더하지 않는다.
첫 동작은 워크플로 1(repo 증거 읽기)이다. 작은 수정이어도 차례로 밟고, 3단계 승인 전에는 제품 코드를 고치지 않는다.

**banker 의 `node` 명령은 하나씩 따로 부른다(Claude Code).** 파일 보기나 다른 명령과 한 호출에 묶지 않는다. `.omc` 폴더를 적은 명령이 함께 있으면 OMC 의 훅이 그 호출을 막는다(`[EFFECT GUARD]`). 막히면 이 문서나 스크립트가 적은 그 명령만 그대로 한 번 다시 부른다. 이 명령들은 훅이 지키는 `.omc/state/effects` 에 쓰지 않는다. 그래도 막히면 훅의 글을 보이고 멈춘다. 훅의 상태 파일을 만들거나 훅을 끄지 않는다.

## 마침 관문

승인을 받은 뒤에는 아래 셋의 실제 출력이 이 대화에 다 있을 때만 끝내고 보고한다. 하나라도 없으면 보고를 쓰지 말고 그 자리에서 부른다.

1. **구현**: `ralph` 를 부름(4단계)
2. **판정**: `visual-loop.mjs next` 가 종료 0(5단계). 번호 붙은 스샷마다 판정 에이전트가 낸 JSON 이 `verdict-<n>.json` 에 있고 마지막 `score` 가 90 이상이라는 뜻이다. 그림을 보고 JSON 없이 어림한 점수나 픽셀 diff 는 판정이 아니다
3. **ralph 의 마무리**: ralph 가 시키는 검토자의 승인과 슬롭 정리. 작은 수정이라고 빼지 않는다. 그 뒤는 완료 체크리스트 아래의 `끝의 차례` 대로 한다

안쪽 스킬(`ralph`, 슬롭 정리 등)의 끝은 이 스킬의 끝이 아니다. 그 스킬이 결과를 답으로 내라거나 멈추라고 해도 그 글로 턴을 끝내지 않고, 같은 턴에서 남은 관문을 이어 간다.
부를 수 있는데 부르지 않은 것을 "빠진 것" 이나 "다음 단계" 로 적고 끝내지 않는다.
미완료로 끝낼 수 있는 때는 부른 것이 오류로 끝났거나, ralph 가 멈춤 조건에 걸렸거나, 사용자가 멈추라고 했을 때뿐이다. 그때도 보고를 손으로 쓰지 않고 완료 체크리스트 아래의 `report` 를 돌려, 나온 `미완료` 글을 보낸다. 부른 것과 오류 원문은 `report` 의 `--stopped` 에 적는다.

**런타임 매핑 (Claude Code ↔ Codex).** 흐름은 동일하나 호출 대상이 런타임별로 다르다:

| 단계 | Claude Code (OMC) | Codex (OMX) |
|---|---|---|
| 구현 루프 | `Skill("oh-my-claudecode:ralph")` | banker `$banker-ralph`(플러그인 길 `$banker:ralph`). OMX 0.21 이 `$ralph` 를 없애 OMX 것은 부르지 않음 |
| 비주얼 판정(5단계) | 판정 에이전트 1명. `Agent` 의 `Plan` 유형. OMC 의 `visual-verdict` 스킬은 부르지 않음 | 판정 에이전트 1명. `spawn_agent`. OMX 는 `visual-verdict` 를 없앰 |
| 이미지 이해 | **Read 툴 네이티브**(이미지 직접 판독) | `vision` 에이전트 |
| UI 레퍼런스 생성 | **Stitch**(`/banker:setup-stitch` MCP UI-gen); 없으면 **정적/라이브 URL 레퍼런스**로 폴백(생성 불요) | `$imagegen` + `omx imagegen continuation`(Stop-hook 큐) |
| 아티팩트/상태 경로 | `.omc/artifacts/visual-ralph/<slug>/` | `.omx/artifacts/visual-ralph/<slug>/` |

Codex 의 banker `ralph` 는 `SKILL.md` 를 읽고 따른다. npm 길 `<S>/../banker-ralph/SKILL.md`, 플러그인 길 `<S>/../../codex/skills/ralph/SKILL.md`(`<S>` 는 이 스킬 폴더).
- 그 ralph 는 게이트 기록, 검토, 슬롭 점검이 지금 작업 트리와 맞아야 끝난다. 저장소 안에 새로 쓰는 스샷과 판정 파일도 작업 트리를 바꾼다
- 그래서 반복마다 스샷과 Visual Verdict 를 ralph 의 슬롭 점검 기록 전에 끝낸다. 그 뒤에 새 스샷을 찍었으면 슬롭 점검 기록, 게이트, 검토를 다시 한다
- Visual Verdict 점수 `>= 90` 은 ralph 검토자에게 수용 기준으로 넘긴다

생성 레퍼런스 경로가 양쪽 다 없으면(imagegen 부재) → **정적 레퍼런스 이미지나 라이브 URL을 요구**한다
(생성 없이도 루프는 성립한다). 라이브 URL 클론은 이 스킬이 흡수한다(구 `$web-clone` 미사용).

## Purpose

`사용자 서술 / 라이브 URL → 승인된 비주얼 레퍼런스 → ralph 구현 → Visual Verdict + 픽셀 diff → 재사용 디자인 시스템`.

## 언제 쓰나
- 원하는 web/app UI를 서술하고 **조언이 아니라 구현**을 원할 때.
- 라이브 URL을 주고 측정된 Visual Verdict 반복으로 구현/클론하려 할 때.
- 픽셀 수준 반복 + pass/fail 임계(≥90)가 필요할 때.
- 결과가 일회성 스샷 매치가 아니라 **재사용 토큰/컴포넌트**를 남겨야 할 때.

## 쓰지 않을 때
- repo 전반 디자인 가이드/`DESIGN.md` 소스만 원할 때 → designer 레인.
- UI 레퍼런스 타깃이 없는 비주얼-무관 백엔드/API.

## 워크플로

### 1. 대상 repo 그라운딩
스택 선택 전 로컬 증거 확인: 패키지 매니저·스크립트, 프론트 프레임워크·라우팅, 스타일 시스템·디자인
토큰 규약, 스샷/테스트 툴링, 재사용할 기존 컴포넌트. **React/Vue/Tailwind/Playwright 등을 repo 증거
없이 하드코딩 금지.**

스샷은 repo 에 스크린샷 도구(Playwright 시험 등)가 있으면 그것으로 찍고, 없으면 이 명령으로 찍는다. 찍는 스크립트를 새로 쓰지 않는다.

`node '<S>/references/shot.mjs' '<주소나 html 파일>' '<나올 그림.png>' --viewport <가로>x<세로>`

- 이미 깔린 브라우저를 스스로 찾는다. 차례는 환경 변수 `CHROME`, Playwright 폴더의 chrome-headless-shell, 시스템의 Chrome, Edge, Chromium, Playwright 폴더의 Chromium
- 화면 상태는 `--do "<JS>"`(누르기 등, 여러 번), `--reload`, `--dark`, `--wait <ms>` 로 만든다. JS 안은 작은따옴표를 쓰고, 큰따옴표가 있으면 `.js` 파일에 적어 그 경로를 준다
- 종료 3 이면 브라우저가 없거나 뜨지 않은 것이다. Codex 샌드박스에서는 같은 명령을 `sandbox_permissions: "require_escalated"` 로 다시 청한다. 내려받는 설치(`playwright install` 등)는 사용자가 허락한 뒤에만 한다
- Windows 에서는 `chrome.exe`, `msedge.exe` 를 직접 띄우지 않는다. 전체판 Chrome, Edge 는 새 프로필로 뜰 때마다 빈 암호 로그온을 시도해, 스샷을 되풀이하면 사용자의 계정이 잠긴다. repo 의 도구가 시스템의 Chrome, Edge 를 띄우게 돼 있어도 이 명령으로 찍는다

### 2. 비주얼 레퍼런스 확립
- **라이브 URL**: URL 파생 레퍼런스를 아티팩트에 기록 + viewport·콘텐츠 상태·인터랙션 제약 반영.
  포함: 소스 URL·권한/범위 노트, viewport·route/state·seed/login 가정, 캡처 스샷 경로/명령,
  가시 컨트롤 인터랙션 패리티, 알려진 제외(백엔드/auth·개인화 데이터·멀티페이지 크롤·서드파티 위젯).
- **생성 레퍼런스**: 위 런타임 매핑의 imagegen 경로로 UI 서술에서 생성. 프롬프트 요건: `ui-mockup`
  분류, viewport/종횡비·대상 표면, 레이아웃·계층·타이포·컬러 무드·정확한 텍스트, 로고/워터마크 금지,
  불가능한 UI 디테일·판독불가 텍스트 회피.
  - Codex 런타임에서 OMX 루프(OMX 0.20.x 의 ralph 모드 등)가 켜져 있을 때만, 내장 이미지 툴 호출 전에 continuation 체크포인트를 큐잉(banker `ralph` 는 OMX Stop 체크포인트를 쓰지 않으므로 이 단계가 없음. 이미지 생성은 구현 위임 전에 끝냄):
    `omx imagegen continuation <session> --artifact <slug> --generated-dir "$CODEX_HOME/generated_images/<session>" --work-dir ".omx/artifacts/visual-ralph/<slug>"`
    (내장 이미지 생성이 턴을 즉시 종료할 수 있어, 다음 Stop 체크포인트가 아티팩트 회수·QA를 재개.)
- 생성하거나 캡처한 후보는 만든 즉시 **위 표의 아티팩트 경로**에 저장한다. 생성 디렉터리에만 두지 말 것.

### 3. 명시적 사용자 승인 (필수 게이트)
레퍼런스를 생성했든, 캡처했든, 사용자가 파일로 줬든 어느 그림이 목표인지와 viewport 를 **사용자가** 정한다. 그림 크기에서 읽은 viewport 는 승인이 아니다.
승인을 묻는 글도 승인 기록도 이 명령이 낸다. 묻기 전에 처음 받은 말을 `--said` 로 주어 먼저 돌린다. 손으로 지어 묻거나 `approval.md` 를 손으로 쓰지 않는다.

`node '<S>/references/visual-loop.mjs' approve '<아티팩트 경로>' --reference '<그림>' --said '<사용자 말 원문>'`

- `--said` 는 사용자의 말을 고치거나 보태지 않고 말마다 하나씩 준다. 이 세션이 잰 크기나 메모는 사용자의 말이 아니다. 따옴표나 줄바꿈이 있으면 저장소 밖 `.md` 파일에 적어 그 경로를 준다
- 명령은 말에 두 수가 있는지, 물은 뒤에 새 말이 왔는지만 본다. 뜻은 이 세션이 읽고, 그 그림과 그 크기로 하자는 말일 때만 돌린다. 거절("800x600 은 아니야"), 미룸("나중에", "보류"), 되물음("맞나요?")은 승인이 아니니 답하고 다시 묻는다
- 사용자가 그림과 다른 크기를 정했으면 `--viewport <가로>x<세로>`, 이번에 생성하거나 캡처한 그림이면 `--made` 를 더한다(사용자가 아직 보지 못해 늘 묻는다)
- 종료 1 은 아직 승인이 아니다. 출력이 낸 물을 글을 그림 경로와 함께 답으로 보내고 **멈춘다**. 답이 승낙이면 처음 말과 답을 각각 `--said` 로 주고 다시 돌린다. 다른 크기를 말했으면 `--viewport` 도 그 크기로 준다
- 종료 0 이면 그림의 사본(`reference.png`)과 `approval.md` 가 생겼다. PNG 가 아닌 그림은 출력대로 `reference.png` 를 더 찍는다

**비용 한도도 이때 함께 정한다(Claude Code 만).** OMC 5.30 의 `ralph` 는 시작할 때 USD 비용 한도를 묻고 턴을 끝낸다. 그 물음을 여기서 한 번만 받는다. 승인을 묻는 턴에서도 묻기 전에 이 명령을 먼저 돌리고, 한도는 그 출력의 `[물을 글]` 로만 묻는다. 그 글이 없으면 한도를 묻지 않는다.

`node '<S>/references/run-cost.mjs' start '<저장소>' --question-tool <yes|no>`

- `--question-tool` 은 이 세션의 도구 목록에 `AskUserQuestion` 이 있으면 `yes` 다. 이름만 보이고 `ToolSearch` 로 불러오는 것도 있는 것이다. 답할 사용자가 있는지는 짐작하지 않고 이 명령이 정한다
- 종료 1 이면 출력의 `[물을 글]` 을 승인을 묻는 글에 붙여 한 번에 묻는다. 승인이 이미 끝났으면 이것만 묻고 답을 기다린다
- 사용자의 말에 처음부터 금액이나 한도 없음이 있으면 `--answer <금액|없음> --said '<그 말 원문>'` 을 더한다. 작업을 맡긴 말은 그 답이 아니다

승인 전: 구현 시작 금지·`ralph` 호출 금지·러프 이미지를 최종 취급 금지. 승인 후 그 이미지/URL 파생
베이스라인이 **비주얼 진실원본**이 된다(방향 전환·레퍼런스 교체는 명시 요청 필요).

### 4. `ralph` 에 구현 위임
`ralph` 를 부르거나 하위 에이전트에 구현을 맡기기 직전에 `node '<S>/references/visual-loop.mjs' next '<아티팩트 경로>'` 를 돌린다. 첫 줄이 `승인 확인:` 일 때만 맡긴다. 종료 3(승인 없음)이면 3단계로 돌아간다.
파일 하나만 고치는 일도 이 세션이 직접 고치지 않고 `ralph` 에 넘긴다.
승인 레퍼런스 경로/URL 베이스라인, (URL 태스크면)소스 URL·viewport·상태·인터랙션 패리티, 사용자 서술,
탐지한 repo/프론트 컨텍스트, 정확한 스샷 명령/viewport, 아래 완료 체크리스트를 핸드오프 템플릿에 채워 넘긴다.
템플릿 끝에는 3단계의 `run-cost.mjs` 가 낸 줄을 글자 그대로 붙인다.
ralph 는 5단계의 순서로 자율 반복한다. PRD 나 게이트에는 마침 관문 2를 수용 기준으로 넣는다.

ralph 의 검토자를 비롯한 하위 에이전트가 끝나면 알림이 온다(Codex 는 `wait_agent` 로 받는다). 기다리려고 깨우기(`ScheduleWakeup`)나 되풀이 예약(`CronCreate`)을 걸지 않는다. 보고 뒤에 울려 그 답이 보고를 덮는다.

### 5. 스샷마다 Visual Verdict
화면 코드를 고칠 때마다 이 순서로 한 바퀴를 돈다. 스샷을 보고 바로 다음 편집으로 넘어가지 않는다.

1. 기록된 viewport/state 로 1단계의 명령으로 스샷을 찍어 아티팩트 경로의 `shot-<n>.png` 에 둔다. `<n>` 은 1부터 하나씩 올리고, 번호가 붙은 스샷은 모두 판정을 받는다. 고치기 전 화면은 번호 없이 `before.png` 로 둔다. 판정은 그 스샷과 레퍼런스에만 맞으므로, 판정받은 번호를 덮어쓰면 판정이 없어진다. 찍은 뒤 4단계의 `next` 를 돌린다. `diff-<n>.md`(6단계)를 쓰고 다음 할 일을 낸다. 출력을 버리거나 앞줄만 잘라 읽지 않는다. 앞 스샷의 판정이 없으면 뒤 스샷은 재지 않는다
2. 아래 판정 에이전트를 띄워 `next` 가 낸 지시를 그대로 준다. `visual-verdict` 스킬을 부르거나 이 세션이 판정 JSON 을 답으로 쓰지 않는다. 그 답에서 턴이 끝나 작업이 멈춘다
3. 받은 JSON 을 고치지 않고 `verdict-<n>.json` 에 저장하고, 같은 턴에서 `next` 를 다시 돌린다
4. 종료 1 이면 `next` 가 낸 측정값대로 고치고 1로 돌아간다. 판정자의 말보다 측정값이 먼저다. 종료 0(90 이상)이면 ralph 의 검토와 정리로 넘어가고, 검토자 지시에 `next` 가 낸 `[검토자에게 줄 글]` 을 그대로 넣는다
5. 검토나 정리가 화면 코드를 바꿨으면 1~4 를 한 번 더 한다. 화소가 판정받은 스샷과 똑같으면 `next` 가 그 판정을 근거와 함께 이어 적으므로 새로 받지 않는다

판정 에이전트
- Claude Code: `Agent` 의 `Plan` 유형을 `model` 없이, `run_in_background: false` 로 띄운다(그 인자가 없으면 빼고). 판정이 도구 결과로 와서 턴이 끝나지 않는다. 백그라운드로 떴으면 끝났다는 알림을 받아 이어 간다
- Codex: `spawn_agent` 를 역할과 `model` 없이 띄운다. 저자 대화는 넘기지 않는다(multi-agent v2 는 `fork_turns="none"`)
- `next` 가 낸 지시에 이 세션이 본 차이나 바라는 점수를 보태지 않는다
- JSON 앞뒤에 다른 글이 붙었으면 JSON 만 저장한다. 이미지를 열지 못했다고 하거나 JSON 이 없으면 판정이 아니다. 한 번만 다시 띄우고, 그래도 같으면 멈추고 사용자에게 알린다
- 하위 에이전트를 띄울 수 없으면 이 세션이 두 장을 직접 열어 보고 같은 JSON 에 `"independent": false` 를 더해 답이 아니라 `verdict-<n>.json` 에 바로 쓴다. 보고에 `독립 판정 아님` 이 적힌다

### 6. 픽셀 비교는 스샷마다, 2차 증거로
`next` 가 `png-diff.mjs`(Node 만 씀, 설치 없음)로 같은 자리의 두 색, 면의 크기와 선 두께와 모서리 반지름, 글자 크기에 곱할 값과 옮길 px, 획의 양이 크게 다른 글자를 `diff-<n>.md` 에 적는다. 색, 크기, 끝 모양은 눈이 아니라 이 값으로 말한다. 굵기는 이 값에 말이 없어도 판정자가 눈으로 견준다.
Verdict 를 대체하지 않는다. 글꼴이 달라 생긴 차이인지는 이 비교가 가르지 못하므로, 글꼴 탓이라고 단정하지 않는다.

### 7. 재사용 디자인 시스템 구축
비주얼 매치를 **repo 네이티브 재사용 아티팩트**(CSS 변수·테마 토큰·Tailwind config·컴포넌트 variant·
Storybook·DESIGN.md 정렬 등)로 인코딩해야 완료다. 최소 캡처: 컬러·간격 스케일·타이포 스케일/웨이트·
radii·shadow/elevation·핵심 컴포넌트 variant/state. 기존 토큰/컴포넌트 패턴 우선(새 디자인 레이어 신설 금지).
첫 편집부터 이렇게 쓴다. 90점이 나오면 `next` 가 이 작업이 더한 줄에서 색과 간격을 세어, 셋 이상이 값 그대로이고 이름(CSS 변수, Sass 변수, Tailwind 눈금, 테마 값)이 하나도 없으면 종료 1 로 할 일을 낸다. 값 그대로가 맞는 저장소면 근거를 `next ... --tokens '<까닭>'` 으로 적는다. 보고에 그대로 실린다.

## 완료 체크리스트
- [ ] 승인 레퍼런스(이미지/URL 파생 아티팩트)와 `approval.md` 가 워크스페이스에 저장됨.
- [ ] 스샷 재현 명령·viewport·route·seed/state·출력 경로 문서화.
- [ ] 마침 관문 1~3 이 다 맞음.
- [ ] 디자인 시스템 토큰/컴포넌트가 repo 네이티브·재사용 가능.
- [ ] build/lint/test(또는 repo 등가 검증) 통과.
- [ ] 레퍼런스 승인 후 미승인 방향전환 없음.
- [ ] 남은 비주얼 차이는 근거와 함께 명시.

### 끝의 차례

`next` 가 종료 0 이고 검토자가 승인한 뒤의 차례는 하나다. 답은 끝에 한 번만 낸다. Codex 는 1~3 대신 banker `ralph` 의 끝맺음을 따른다.

1. **승인 기록**: `node '<S>/references/ralph-signoff.mjs' '<저장소>'`. 검토자의 승인이 기록에 있고 그 뒤 코드가 바뀌지 않았을 때만 ralph 의 PRD 에 적는다. `architectVerified` 를 손으로 적거나 OMC 의 `dist` 함수를 불러 채우지 않는다
2. **closeout**: 그 출력대로 `omc ralph closeout`, `omc ralph verify`(둘 다 `--session <세션 번호>` 까지). 거부되면 거부한 줄을 아래 `report` 의 `--closeout` 에 적고 다음으로 간다
3. **보고 명령**: ralph 를 끄기 전에 아래 `report` 를 돌린다. ralph 가 켜져 있으면 글 대신 ralph 를 끄는 호출을 낸다. 켜진 채 답을 내면 OMC 의 Stop 훅이 막는다
4. **ralph 끄기**: 3 이 낸 호출을 그대로 부르고, 같은 턴에서 3 의 명령을 다시 돌려 나온 글이 마지막 답이다. 세 번째에는 그 명령이 스스로 끄고 글을 낸다. 정리 글은 답으로 내지 않는다

이 실행이 건 예약이 있으면 보고 전에 거둔다(`ScheduleWakeup` 의 `stop: true`, `CronDelete`). 그래도 보고 뒤에 Stop 훅, 알림, 예약이 다시 부르면 시킨 일만 하고, 요약하지 않고 마지막 보고의 글 전체를 그대로 다시 낸다(`report` 를 다시 돌리면 나옴).

보고는 이 명령이 낸 `[보낼 글]` 과 `[보낼 글 끝]` 사이의 글을 모두 그대로, 언어도 그대로 보낸다. 점수가 모자라 멈출 때도 같다. 첫 줄의 `완료` 나 `미완료` 를 고치지 않고, 요약이나 바꾼 것의 목록으로 바꿔 쓰지 않는다. 그 앞이나 뒤에 아무것도 덧붙이지 않는다. 멈춘 까닭과 사용자가 정할 것은 `--stopped '<그 말>'` 을 더해 이 명령을 다시 돌려 글 안에 넣는다. 같은 글이 아티팩트 경로의 `report.md` 에 남는다.

`node '<S>/references/visual-loop.mjs' report '<아티팩트 경로>' --ralph '<슬롭 정리에서 한 것>' --reviewer <approved|rejected|none> --checks '<명령과 결과>' --checks-exit <종료 코드>`

모두 실제 출력이 있을 때만 준다. 없으면 빼고, 그러면 `미완료` 와 까닭이 적힌다. `--ralph` 에 검토의 회차나 판정을 적지 않는다. 검토자마다의 판정 줄은 `report` 가 런타임 기록에서 옮기고, `--reviewer` 에는 마지막 검토자의 판정을 준다. 명령이 여럿이면 0 이 아닌 코드를 준다. 저장소에 돌릴 빌드와 시험이 없으면 `--checks` 에 그렇게 적고 `--checks-exit none` 을 준다. closeout 이 거부했으면 `--closeout '<거부한 줄>'` 을 더한다. 그러면 첫 줄이 `미완료(ralph 의 마무리 기록이 거부됨)` 이 된다.

## 핸드오프 템플릿
```text
ralph "승인된 프론트 레퍼런스를 구현하라.
고치기 전에 node <S>/references/visual-loop.mjs next <아티팩트 경로> 를 돌린다. 첫 줄이 '승인 확인:' 이 아니면 아무것도 고치지 말고 그 출력을 돌려준다. approve 를 대신 돌리거나 approval.md 를 쓰지 않는다.
Reference: <워크스페이스 레퍼런스 이미지/URL 파생 아티팩트>
Source URL(URL 파생 시): <url·권한/범위 노트>
Viewport/콘텐츠 상태: <viewport·route/state·seed/login 가정>
인터랙션 패리티: <가시 컨트롤·제외 항목>
Route/표면: <route 또는 컴포넌트>
스샷 명령: <1단계의 명령·viewport. 다른 방법으로 브라우저를 띄우지 않는다>
스샷마다 다음 편집 전에 Visual Verdict 를 받는다: 5단계의 판정 에이전트(Claude=Agent 의 Plan 유형, Codex=spawn_agent). visual-verdict 스킬은 부르지 않는다.
스샷은 <아티팩트 경로>/shot-<n>.png, 판정 JSON 은 verdict-<n>.json. 둘 중 하나를 남길 때마다 같은 next 를 돌리고, 그 출력의 판정 지시와 측정값대로 한다.
수용 기준: next 가 종료 0(마지막 shot 의 verdict 가 score ≥ 90). JSON 없이 어림한 점수와 픽셀 diff 는 판정이 아니다.
검토자 지시에는 next 가 종료 0 일 때 낸 [검토자에게 줄 글] 을 그대로 넣는다. 검토자 승인과 슬롭 정리 뒤에는 ralph-signoff.mjs, closeout, visual-loop.mjs report 를 차례로 한다. ralph 는 report 가 낸 호출로 끄고, 같은 턴에서 report 를 다시 돌려 나온 글을 마지막 답으로 보낸다. 정리 글로 끝내지 않는다.
컬러·간격·타이포·radii·shadow·핵심 variant 재사용 토큰/컴포넌트 추출.
완료 전 build/lint/test 실행.
명시 요청 없인 방향전환 금지.
<run-cost.mjs 가 낸 비용 한도 줄 그대로. 붙일 줄이 없다고 했거나 Codex 면 뺌>"
```
(Claude=`Skill("oh-my-claudecode:ralph")`, Codex=banker `$banker-ralph`(플러그인 길 `$banker:ralph`) 에 위 지침 전달.)

## 함정
- **승인 게이트 스킵 금지** — 러프 이미지를 진실원본으로 굳히면 방향이 틀어진다.
- imagegen 경로 부재를 무시하고 진행 금지 — 정적 레퍼런스/라이브 URL로 폴백하라.

ARGUMENTS: [UI 서술 / 라이브 URL / 레퍼런스 경로]
