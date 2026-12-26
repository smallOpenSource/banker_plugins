---
name: visual-ralph
description: "프론트엔드 UI 를 레퍼런스(생성 이미지, 정적 이미지, 라이브 URL)에 맞춰 측정하며 구현. `ralph` 가 구현하고 Visual Verdict 점수가 90 이상이 될 때까지 픽셀 비교와 수정을 반복한 뒤, 재사용 디자인 시스템으로 정리. 'visual-ralph'/'비주얼 랄프'/'UI 클론'/'레퍼런스대로 구현' 시 사용."
---

Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`.

# visual-ralph — 측정 기반 비주얼 빌드 루프

사용자가 프론트엔드 UI를 **주관적 서술이 아니라 측정된 반복**으로 구현/리스타일하려 할 때 쓴다:
승인된 레퍼런스(생성 이미지 / 정적 이미지 / 라이브 URL 파생)를 타깃으로 삼아 `ralph` 가 구현하고,
**Visual Verdict** 점수가 이터레이션을 이끈다. (OMX `visual-ralph` 를 banker 로 이식 — 양 런타임 제공.)

이건 **오케스트레이션 스킬**이다. 기존 스킬을 조합할 뿐, 자체 런타임 명령·의존·앱 가정을 더하지 않는다.
첫 동작은 워크플로 1(repo 증거 읽기)이다. 작은 수정이어도 차례로 밟고, 3단계 승인 전에는 제품 코드를 고치지 않는다.

**런타임 매핑 (Claude Code ↔ Codex).** 흐름은 동일하나 호출 대상이 런타임별로 다르다:

| 단계 | Claude Code (OMC) | Codex (OMX) |
|---|---|---|
| 구현 루프 | `Skill("oh-my-claudecode:ralph")` | banker `$banker-ralph`(플러그인 길 `$banker:ralph`). OMX 0.21 이 `$ralph` 를 없애 OMX 것은 부르지 않음 |
| 비주얼 판정 | `Skill("oh-my-claudecode:visual-verdict")` | 판정 에이전트 1명. OMX 는 `visual-verdict` 를 없앴으니 부르지 않음(5단계) |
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

스샷에 쓸 브라우저는 이미 깔린 것부터 찾는다: `PLAYWRIGHT_BROWSERS_PATH` 의 폴더, 없으면 Playwright 기본 폴더
(Linux `~/.cache/ms-playwright`, macOS `~/Library/Caches/ms-playwright`, Windows `%LOCALAPPDATA%\ms-playwright`),
그다음 시스템의 Chrome, Edge, Chromium. 모두 보기 전에는 없다고 하지 않는다. 내려받는 설치(`playwright install` 등)는
사용자가 허락한 뒤에만 한다.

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
레퍼런스를 생성했든, 캡처했든, 사용자가 파일로 줬든 **멈추고** 한 장의 레퍼런스 이미지/상태를 승인받거나
재생성/조정 요청을 받는다. 이 그림이 목표인지와 viewport 를 함께 묻고, 답을 받기 전에는 턴을 이어 가지 않는다.

사용자가 어느 그림이 목표인지와 viewport 를 이미 둘 다 분명히 정했으면 다시 묻지 않고, 그 말을 승인으로 기록하고 진행한다.
파일을 주기만 했거나 하나가 빠졌으면 빠진 것만 묻는다. 이번에 생성하거나 캡처한 그림은 사용자가 아직 보지 못했으므로 늘 묻는다.

승인을 받은 직후, 구현 전에 한다:
- 승인된 그림을 아티팩트 경로의 `reference.png`(형식이 다르면 그 확장자)로 복사한다. 사용자가 준 파일도 같다.
- 승인한 말의 원문과 viewport 를 같은 폴더의 `approval.md` 에 적는다.

승인 전: 구현 시작 금지·`ralph` 호출 금지·러프 이미지를 최종 취급 금지. 승인 후 그 이미지/URL 파생
베이스라인이 **비주얼 진실원본**이 된다(방향 전환·레퍼런스 교체는 명시 요청 필요).

### 4. `ralph` 에 구현 위임
파일 하나만 고치는 일도 이 세션이 직접 고치지 않고 `ralph` 에 넘긴다.
승인 레퍼런스 경로/URL 베이스라인, (URL 태스크면)소스 URL·viewport·상태·인터랙션 패리티, 사용자 서술,
탐지한 repo/프론트 컨텍스트, 정확한 스샷 명령/viewport, 아래 완료 체크리스트를 넘긴다. ralph 는 승인 후
자율 반복(코드 편집→앱 실행→스샷→개선)한다.

### 5. 매 편집 전 Visual Verdict
이터레이션마다: (1) 현재 스샷을 기록된 viewport/state로 캡처 → (2) 승인 레퍼런스 vs 생성 스샷을
**Visual Verdict**(Claude=`visual-verdict` 스킬, Codex=아래 판정 에이전트)로
비교 → (3) JSON 판정을 권위로 취급 → (4) `score < 90` 이면 `differences[]`·`suggestions[]` 를 다음
편집 계획으로 → (5) 다음 편집 전 재실행. 판정 형태: `score·verdict·category_match·differences[]·suggestions[]·reasoning`.

Codex 의 판정 에이전트
- `spawn_agent` 를 역할과 `model` 없이 띄운다. 저자 대화는 넘기지 않는다(multi-agent v2 는 `fork_turns="none"`)
- 지시 앞머리에 파일 쓰기와 명령 실행 금지를 적는다. 레퍼런스와 스샷은 이미지 파일의 절대 경로로 주고, `view_image` 로 두 장을 직접 보게 한다
- 출력은 위 판정 형태의 JSON 하나만 받는다. `score` 는 0~100 정수, `verdict` 는 `pass`(90 이상), `revise`, `fail` 중 하나다
- 이미지를 열지 못했다고 하거나 JSON 이 아니면 판정이 아니다. 한 번만 다시 띄우고, 그래도 같으면 멈추고 사용자에게 알린다
- 하위 에이전트를 띄울 수 없으면 이 세션이 `view_image` 로 직접 보고 같은 JSON 을 쓴다. 보고에 `독립 판정 아님` 을 적는다

### 6. 픽셀 diff는 2차 증거로만
매치 진단이 어려울 때만 픽셀 diff/오버레이로 핫스팟 국소화. Verdict를 대체하지 않는다. 최종 diff 증거는
레퍼런스/스샷 아티팩트와 함께 감사 가능하게 기록.

### 7. 재사용 디자인 시스템 구축
비주얼 매치를 **repo 네이티브 재사용 아티팩트**(CSS 변수·테마 토큰·Tailwind config·컴포넌트 variant·
Storybook·DESIGN.md 정렬 등)로 인코딩해야 완료다. 최소 캡처: 컬러·간격 스케일·타이포 스케일/웨이트·
radii·shadow/elevation·핵심 컴포넌트 variant/state. 기존 토큰/컴포넌트 패턴 우선(새 디자인 레이어 신설 금지).

## 완료 체크리스트
`ralph` 나 Visual Verdict 를 돌리지 않았으면 완료라고 하지 않고, 돌리지 않은 것과 까닭을 보고한다.

- [ ] 승인 레퍼런스(이미지/URL 파생 아티팩트)와 `approval.md` 가 워크스페이스에 저장됨.
- [ ] 스샷 재현 명령·viewport·route·seed/state·출력 경로 문서화.
- [ ] Visual Verdict 최종 score `≥ 90`(승인 레퍼런스 대비).
- [ ] 픽셀 diff/오버레이 2차 증거 기록.
- [ ] 디자인 시스템 토큰/컴포넌트가 repo 네이티브·재사용 가능.
- [ ] build/lint/test(또는 repo 등가 검증) 통과.
- [ ] 레퍼런스 승인 후 미승인 방향전환 없음.
- [ ] 남은 비주얼 차이는 근거와 함께 명시.

## 핸드오프 템플릿
```text
ralph "승인된 프론트 레퍼런스를 구현하라.
Reference: <워크스페이스 레퍼런스 이미지/URL 파생 아티팩트>
Source URL(URL 파생 시): <url·권한/범위 노트>
Viewport/콘텐츠 상태: <viewport·route/state·seed/login 가정>
인터랙션 패리티: <가시 컨트롤·제외 항목>
Route/표면: <route 또는 컴포넌트>
스샷 명령: <명령·viewport>
매 편집 전 Visual Verdict 사용; pass 임계 score ≥ 90.
픽셀 diff는 2차 디버그 증거로만.
컬러·간격·타이포·radii·shadow·핵심 variant 재사용 토큰/컴포넌트 추출.
완료 전 build/lint/test 실행.
명시 요청 없인 방향전환 금지."
```
(Claude=`Skill("oh-my-claudecode:ralph")`, Codex=banker `$banker-ralph`(플러그인 길 `$banker:ralph`) 에 위 지침 전달.)

## 함정
- **승인 게이트 스킵 금지** — 러프 이미지를 진실원본으로 굳히면 방향이 틀어진다.
- Visual Verdict를 픽셀 diff로 대체하지 말 것(diff는 국소화 보조).
- imagegen 경로 부재를 무시하고 진행 금지 — 정적 레퍼런스/라이브 URL로 폴백하라.

ARGUMENTS: [UI 서술 / 라이브 URL / 레퍼런스 경로]
