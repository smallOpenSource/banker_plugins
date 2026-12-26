---
name: play-qa
description: "웹 기반 동작 컨텐츠(예: HTML5 웹 게임)를 실제 브라우저에서 Playwright 로 직접 플레이하며 렌더, 입력, 시작 결함을 찾음. 'play-qa'/'게임 직접 qa'/'네가 직접 플레이해봐'/'in-browser 플레이테스트' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# play-qa: 에이전트가 직접 브라우저에서 게임을 플레이·QA

헤드리스 CI(GREEN)와 "CLICK to start" 라벨이 **구조적으로 못 잡는** 결함 — 입력 손맛이 아니라 *렌더·HUD·입력 반영·시작·소프트락* — 을 **에이전트가 실제 브라우저에서 게임을 직접 플레이**하며 객관적으로 잡는다. (실증: 이 스킬이 '탭/클릭으로 8게임 중 7개가 시작조차 안 되는' 터치기기 쇼스토퍼를 잡았다. 헤드리스는 못 봤다.)

## 0. 전제조건: playwright (없으면 설치부터)
이 스킬은 playwright 브라우저가 있어야 동작한다. **진행 전 설치 여부를 먼저 확인**하고, 없으면 **설치부터 안내**한다(추정·임의 재설치 금지):
- 확인(bash, zsh, PowerShell 에서 같은 줄. `PLAYWRIGHT_BROWSERS_PATH`, 없으면 OS 마다 다른 기본 폴더를 봄). 다른 명령으로 옮겨 쓰지 않는다:
  ```bash
  node -e "const o=require('os'),p=require('path'),e=process.env,h=o.homedir(),c={win32:e.LOCALAPPDATA||p.join(h,'AppData','Local'),darwin:p.join(h,'Library','Caches')}[process.platform]||e.XDG_CACHE_HOME||p.join(h,'.cache'),d=e.PLAYWRIGHT_BROWSERS_PATH||p.join(c,'ms-playwright');let f=[];try{f=require('fs').readdirSync(d).filter(n=>n.startsWith('chromium'))}catch(x){}console.log(d+': '+(f.join(' ')||'NONE'))"
  ```
- `chromium` 폴더가 나오면 설치된 것이다. 실제로 띄워 보고, 뜨면 아무것도 설치하지 않는다.
- `NONE` 이거나 뜨지 않으면 먼저 `setup-playwright` 스킬로 설치(Claude Code: `/banker:setup` → setup-playwright / Codex: `banker-setup-playwright`, 플러그인 설치면 `banker:setup-playwright`). 설치·검증 후 이 스킬을 이어서 진행한다.

## 언제
- 오너가 "네가 직접 플레이/qa해봐", "게임 테스트해봐" 류로 위임.
- **실기기 손맛 플레이테스트 직전** 객관 점검(시작조차 안 되는 결함부터 거른다).
- 게임 코드 수정 후 end-to-end 검증.

## 객관(잡는다) vs 주관(오너 몫) — 정직하게 구분
- **잡는다:** 부팅·렌더·HUD 겹침/글리프 tofu·깨진 에셋/이미지·콘솔 `SCRIPT ERROR`/`pageerror`·입력 반영·코어루프 진행(점수/조각 등 프록시)·소프트락·**타이틀 시작 실패**·글리치.
- **못 잡는다(=오너 실기기):** 손맛/타이밍 체감·오디오 음색(디바이스 없음)·정밀 조준/타이밍/픽업이 필요한 진행. **합성입력이 못 한 진행 = 자동화 한계지 결함 아님** — '결함'으로 단정 금지, 한계로 표기.

## 환경 (대상 환경에 맞게 설정)
- Playwright (가상 디스플레이 환경 예): `PLAYWRIGHT_BROWSERS_PATH=$BROWSERS_PATH DISPLAY=$DISPLAY python`. chromium은 `launch(args=["--enable-unsafe-swiftshader","--no-sandbox"])`. **chrome/playwright 임의 재설치 금지(기설치 사용).**
- 몽타주용 **PIL은 별도 python3 환경**에 있을 수 있음(playwright env엔 없음 → 몽타주는 별도 python으로).
- 서빙: 로컬 스테이징 빌드 경로 또는 라이브 URL(`$GAME_URL`). 로컬은 in-process `socketserver`로 **COOP/COEP 헤더 + `.wasm`→`application/wasm`** 필수.
- 뷰포트 **720×1280**(세로) · context `has_touch=True` · wasm 부팅 로컬 ~12s / 라이브 ~15s(환경별 조정).

## 절차 (cycle)
1. **서빙** (로컬 staged 또는 라이브 URL).
2. 게임마다: load → 부팅 대기 → **시작**(아래 함정!) → **코어루프 구동**(게임별 제스처) → 스크린샷(타이틀 + 플레이 후반) → 콘솔 에러 수집.
   - HELD click, 탭, 키 가운데 하나로 시작되지 않으면 그것을 결함으로 적고, 되는 방법으로 들어가 계속한다. 시작 화면을 찍은 것으로 끝내지 않는다.
   - 들어간 뒤 화면이 안내한 조작(키, 끌기, 탭)을 하나씩 따로 해 앞뒤 화면을 견주고(왼쪽 키와 오른쪽 키도 따로, 키를 마우스로 대신하지 않음) 조작별 결과를 보고에 적는다. 점수가 오를 때까지 진행한다. 점수를 얻는 행동이 된 것을 화면에서 봤는데도 오르지 않으면 결함으로 적는다. 합성입력으로 그 행동을 하지 못했으면 한계로 적는다.
3. **그림 열기**: 찍은 타이틀과 플레이 후반 스크린샷을 `Read`(Codex `view_image`)로 연다. 게임이 하나여도, 고친 뒤 다시 점검하는 판도 같다. 게임이 여럿이면 **몽타주**(PIL 있는 python)로 N게임 후반상태를 1장으로 → 일괄 판독 → 이상한 것만 개별 풀해상도 확대.
   - 화면이 정상이라는 말은 연 그림에만 쓴다. 전역 변수, DOM, 소스에서 읽은 값은 그림을 대신하지 않는다. 열지 않은 화면은 "보지 않음" 으로 적는다.
4. **진단**: 실제결함 / 합성입력한계 / 주관(오너) 3분류. 보고에 `실제 결함: <n>건` 을 적는다(없으면 `실제 결함: 0건`).
5. **수정 루프**(실제결함만): 코드수정 → 독립리뷰(author≠reviewer) → **재export(웹빌드 스크립트)** → in-browser 재검증 → 배포(사람승인 게이트) → 라이브 재검증.
6. 주관 항목 → 플레이테스트 체크리스트로 오너에게.

## ★입력 함정 (하드-원 교훈 — 모르면 멀쩡한 게임을 '고장'으로 오판)
- **시작은 HELD click**: `mouse.move(x,y); mouse.down(); wait(~250ms); mouse.up()`. **instant `click()` 금지** — ①폴링형 입력(예: onebutton의 `Input.is_mouse_button_pressed`)은 instant down+up을 프레임 사이에서 놓침 ②캔버스 포커스(예: Godot 웹 빌드).
- **드롭/드로우/조준은 DRAG**(down+move+up), bare click 아님(머지 '드롭'=상단 드래그). 드래그는 인게임에서 잘 먹지만 bare click은 안 먹을 수 있다.
- **시작 후 맹목 Space 금지**: Space가 일부 게임을 **PAUSE**시킨다(타이틀=시작, 인게임=일시정지일 수 있음 — 화면 우상단 `❚❚` 확인).
- **헤드리스 맹점**: env-게이트 오토데모는 `_start_game()`를 *직접 호출* → 입력-시작 경로 우회 → 헤드리스는 시작/입력 버그를 **구조적으로 못 봄**. in-browser만이 잡는다.
- 캔버스는 DOM이 아니라 canvas 렌더 → 점수/HUD는 DOM 스크랩 불가, **스크린샷 판독**으로만 평가.

### 엔진별 예시: Godot 웹 빌드
- **타이틀 `mouse_filter=STOP` 버그류 (실제 적발된 결함):** 타이틀 풀스크린 `ColorRect`/`Label`은 Godot 기본 `mouse_filter=STOP`이라 클릭/탭을 *삼켜* `_unhandled_input` 시작핸들러에 도달 못 함 → **키보드 Space만 시작**(터치기기엔 Space 없음 = 데드엔드). **증상: click/tap엔 시작 안 되고 Space엔 시작되면 이 버그.** 수정 = `_show_title()` 끝에 타이틀 Control(단 `Button` 제외)을 `MOUSE_FILTER_IGNORE`로.
- **헤드리스 desktop Godot AUTOSHOTS는 일부 env서 GL 크래시**(rc139/segfault) → 웹빌드 in-browser로 대체.

## 게임별 구동 제스처 (장르별 예시)
bullet-heaven=드래그 이동(자동사격)·merge=상단 DRAG 드롭·onebutton=held click/Space 패리(타이밍 정밀=합성한계)·driver=←/→ 키·stacker=탭/Space 드롭·slingshot=당겨 DRAG-릴리즈(정밀조준=합성한계)·gridfit=트레이→격자 DRAG(픽업=합성한계)·ward=가로 DRAG 잉크배리어.

## 하드 제약
- 비밀값 출력/커밋 금지 · 배포=사람승인 · 게임플레이 바이트 변경 시 author≠reviewer 독립리뷰 · 웹<20MB.
- 합성입력 미진행을 결함으로 단정 금지(한계 표기) · 주관 손맛/음색/난이도는 오너 실기기 몫임을 명시.
- 참조: 프로젝트의 게임 빌드 노트(in-browser 플레이테스트 방법론) · 플레이테스트 체크리스트(손맛 루브릭).
