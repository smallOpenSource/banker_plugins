---
name: audit-web-page
description: "가동 중인 웹 페이지를 Playwright 로 열어 버튼, DOM, 콘솔을 라이브 점검하고, WebGL 과 Canvas 는 스크린샷으로 판정. 'audit-web-page'/'라이브 웹 검증'/'playwright로 페이지 점검'/'캔버스 렌더 확인'/'WebGL 렌더 확인' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# audit-web-page — 라이브 웹 페이지 점검 (playwright)

가동 중인 웹앱을 **실제 브라우저로** 점검한다: 버튼·내비·폼 동작, DOM 바인딩, 콘솔 에러,
그리고 jsdom이 못 보는 **WebGL/Canvas 비주얼**(Phaser 맵·스프라이트·글로우·애니메이션)을
스크린샷으로 캡처해 **직접 Read로 육안 판정**한다. unit/build 게이트로 대체 불가능한
"진짜 화면이 동작/렌더하는가"를 확증하는 마지막 검증 레인.

## 0. 전제조건: playwright (없으면 설치부터)

이 스킬은 playwright 브라우저가 있어야 동작한다. **진행 전 설치 여부를 먼저 확인**하고, 없으면 **설치부터 안내**한다(추정·임의 재설치 금지):
- 확인: `(cd ~ && <python> -c "from playwright.sync_api import sync_playwright as s; p = s().start(); p.chromium.launch().close(); p.stop(); print('ok')")`
  - PowerShell: `Push-Location ~; & "<python>" -c "from playwright.sync_api import sync_playwright as s; p = s().start(); p.chromium.launch().close(); p.stop(); print('ok')"; Pop-Location`
  - `<python>` 은 하니스를 돌릴 파이썬(`setup-playwright` 가 만드는 것은 `~/.venvs/playwright/bin/python`, Windows 는 `$HOME\.venvs\playwright\Scripts\python.exe`). 폴더에 chromium 이 있어도 파이썬 playwright 의 판과 다르면 뜨지 않으므로 실제로 띄워 봄.
- 미설치면 먼저 `setup-playwright` 스킬로 설치(Claude Code: `/banker:setup` → setup-playwright / Codex: `banker-setup-playwright`, 플러그인 설치면 `banker:setup-playwright`). 설치·검증 후 이 스킬을 이어서 진행한다.

## 언제

- 사용자가 `audit-web-page` 또는 "라이브로 점검/검증", "playwright로 화면 확인" 요청.
- ralph/all-in-one 등 구현 후 **라이브 검증 단계**(빌드·unit 통과 ≠ 시각 완성).
- 캔버스/WebGL(Phaser·three.js·pixi) 렌더·애니메이션처럼 DOM 단언으로 못 잡는 비주얼 확인.

## 언제 쓰지 말 것

- 순수 로직/DOM은 unit(vitest/RTL)이 더 빠르고 결정론적 — 그걸 먼저.
- 앱이 가동 중이 아니면(서버 down) 먼저 기동하거나 fresh-context curl 프로브로 대체.

## ★검증된 실행 구성 (예시 — 대상 환경에 맞게 설정)

```
브라우저:   $PLAYWRIGHT_BROWSERS_PATH     (번들 chromium·재설치 금지)
가상디스플레이: DISPLAY=$DISPLAY           (Xvfb 등 가상 디스플레이, 예: 1920x1080x24 +GLX)
python:     playwright sync_api 설치된 python
실행 가드:  하니스가 전체 한도(AUDIT_LIMIT 초)를 스스로 지킴. 직접 쓴 스크립트는 실행 도구의 시간 제한으로 감쌈(macOS, Windows 에는 timeout 명령이 없음)
PowerShell: $env:AUDIT_URL = "http://127.0.0.1:<port>/"; & "$HOME\.venvs\playwright\Scripts\python.exe" harness.py
```

launch 옵션(★중요·시행착오로 확정):
- `headless=True` + `args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--no-sandbox"]`
  → **WebGL 캔버스가 렌더된다.** Xvfb mesa(GLX)만으로 headed 실행하면 Phaser 렌더타깃에서
  `Framebuffer status: Incomplete Attachment`가 떠 **캔버스가 검정**으로 나온다(앱 버그 아님·소프트GL 한계).
  swiftshader(ANGLE)를 강제해야 프레임버퍼가 완성된다.
- context는 `ignore_https_errors=True`(자체서명/호스트 불일치 cert — 예: cert는 `app.example.com`인데
  127.0.0.1로 접속). wss(WebSocket TLS)도 이 옵션이 덮는다.
- ★**`wait_until="networkidle"` / `wait_for_load_state("networkidle")` 금지**: SSE(`/events/stream`)·
  WebSocket(`/ws`) 영속 연결 앱은 네트워크가 영원히 idle이 안 돼 타임아웃난다. `domcontentloaded`
  + 명시 `wait_for_selector`/`wait_for_timeout`로 안정화하라.

## 절차

0. **발견**: 대상 URL·가동 포트(`ss -ltnp`)·서빙 번들이 최신인지(curl로 index 해시 == 로컬 빌드)
   ·HTTPS/cert·이벤트 구동에 백엔드(worker 등)가 필요한지. "서버 진실" 프로브:
   `curl -ks "<url>/"` 의 `<script src>` 에 적힌 번들 주소를 `curl -ks "<번들 주소>" | grep -F "<신규 기능 마커>"` 로 받아 배포가 변경을 담았는지 확인(브라우저 불요).
1. **★목록부터**: `harness.py`(이 스킬 디렉터리)를 고치지 않고 `AUDIT_URL` 만 주어 한 번 돌린다. 누를 것, 링크, 입력, 그림(canvas, 영상, 배경 그림 포함)의
   목록이 나오고, 그림은 하나씩 `AUDIT_OUT`(기본은 임시 폴더의 `audit_shots`)에 찍힌다. 한 가지 색뿐인 그림은 "비어 보임" 으로 알린다.
   - 직접 쓴 스크립트로 점검해도 같은 목록을 먼저 뽑는다. 닫힌 대화 상자 안의 것도 넣는다. `page.png` 에 보이는데 목록에 없는 것은 `add` 로 더한다.
   - 다른 화면이나 다른 주소를 이어서 점검할 때도 목록부터 다시 뽑는다. 앞 화면과 같아 보여도 앞의 결과를 옮겨 적지 않는다.
2. **★항목마다 증거, 그다음 판정**: 하니스를 임시 폴더에 복사해 `checks()` 에 `act` 를 채워 돌리고, 나온 증거를 읽은 뒤 끝에 `mark` 를 더해 다시 돌린다.
   ```python
   act(page, items, pick(items, "버튼", "새로 고침"))
   act(page, items, pick(items, "입력", "수량"), lambda el: el.fill("2"))
   act(page, items, pick(items, "입력", "창고"), lambda el: el.select_option("대전"))  # 목록에 "선택 칸" 으로 나온 것. fill 은 안 됨
   act(page, items, pick(items, "버튼", "저장", nth=-1))  # 이름이 겹치면 nth. -1 은 가장 나중에 목록에 든 것
   act(page, items, pick(items, "버튼", "로그인"), expect=[401])  # 틀린 비밀번호. 401 이 나와야 맞음
   shoot(page, pick(items, "그림", "매출"))
   mark(pick(items, "버튼", "새로 고침"), DONE, "불러온 시각이 바뀌고 GET /api 200")
   ```
   - `act` 는 증거(바뀐 글, 요청, 콘솔, 이동)만 모은다. 분명한 실패만 스스로 적고, 나머지는 "판정 안 함" 으로 남는다. 실패로 적힌 항목은 `mark` 로 덮이지 않는다.
   - 나와야 맞는 실패 상태는 미리 적는다: 동작은 `expect=[401]`, 첫 화면이 스스로 부르는 요청은 하니스 위쪽의 `FIRST = [("/session", 401)]`. 적지 않은 것과, 적었는데 나오지 않은 것은 실패다.
     앱이 그 실패를 스스로 `console.error` 로 찍은 줄은 빠지지 않는다. 글을 읽고 맞으면 복사본의 `benign()` 에 그 글을 좁게 더하고 보고에 적는다.
   - 누른 뒤 다시 그려졌거나 이름, 주소가 바뀐 것은 새 항목으로 나온다. 다시 그려진 같은 단추는 앞의 증거를 까닭에 적고 `DONE` 으로 적어도 된다. 하는 일이 달라졌으면 다시 누른다.
   - 행마다 있는 같은 이름의 단추는 순서로 찾으면 다른 행을 누를 수 있다. `add(items, "버튼", "둘째 행 지우기", "#row-2 button")` 처럼 selector 를 준다.
   - canvas 는 누른 뒤 다시 그려져도 새 항목으로 나오지 않는다. 누른 뒤 `shoot` 로 다시 찍어 본다.
   - 바뀐 것이 그 동작에 맞는 결과일 때만 `DONE` 으로 적는다. "누르지 않아도 바뀐 것" 과 같으면 증거가 아니다. 바뀐 것이 없으면 코드나 그림으로 결함인지 가린다.
   - 내려받기는 이벤트와 파일 이름(하니스의 증거 `내려받기 <이름>`)이 나오면 `DONE` 이다. 파일 내용을 열어 보지 않았으면 그 사실만 적는다.
     직접 쓴 스크립트에서 `save_as` 나 `failure()` 가 `canceled` 같은 실패를 내면, 같은 브라우저의 새 화면에 `set_content('<a download="t.bin" href="data:,1">t</a>')` 를 넣고 눌러 견준다.
     화면의 요청 실패나 콘솔 오류가 없고 이것도 실패하면 점검 환경이 저장을 막은 것이다. `DONE` 으로 적고, 결함이나 "통과 아님" 의 까닭으로 삼지 않는다. 이것은 되는데 화면의 것만 실패하면 화면의 결함이다(`FAILED`).
   - 그림은 찍은 파일을 열어 본 뒤에만 `DONE` 으로 적는다. 못 찍었거나 나중에 보인 그림은 `shoot` 로 다시 찍는다.
   - 지우기, 결제, 보내기, 저장처럼 되돌릴 수 없거나 자료를 바꾸는 것은 누르지 않고 `SKIPPED` 와 까닭을 적는다. 사용자가 시켰거나 시험용 자료이면 누른다.
     누르지 않기로 한 동작은 `curl` 이나 `ctx.request` 로 같은 API 를 직접 부르는 것으로도 하지 않는다.
     ★하니스를 다시 돌릴 때마다 `act` 도 다시 실행된다. 저장이나 보내기가 두 번 되면 안 되면, 나머지를 다 확인한 뒤 마지막 실행에만 그 `act` 를 넣고 그 증거로 판정한다.
     그 앞 단계(대화 상자 열기, 값 넣기, 닫기)는 해 본다. 확인 창은 취소되며, 눌러도 되는 것만 `act(..., accept=True)` 로 받아들인다.
   - 종료 코드: 0 통과, 1 실패 있음, 2 실패는 없지만 확인함이 아닌 항목이 남았거나 목록이 비었음.
   - 전체 한도는 `AUDIT_LIMIT`(기본 300초)이다. 넘으면 남은 항목을 적고 끝난다. `act` 하나에 6~11초가 걸리니 항목 수에 맞춰 늘린다(50개면 600). 실행 도구의 시간 제한은 이보다 길게 준다.
   - ★더하는 `wait_*` 에는 timeout, 루프에는 deadline 을 둔다(hang 가드).
3. **콘솔/네트워크 수집**: 따로 짜지 않는다. 하니스가 돌 때마다 끝에 `== 이 화면의 요청 ==`, `== 이 화면의 콘솔 오류 ==` 로 모두 찍는다(SSE 처럼 끝나지 않는 응답의 상태도). playwright 가 요청으로 알리지 않는 `favicon.ico` 와 WebSocket 은 요청 목록에 없다.
   - 직접 쓴 스크립트에는 화면을 열기 전에 `page.on("response", lambda r: print(r.status, r.request.method, r.url.split("?")[0]))` 와
     `page.on("console", ...)`, `page.on("pageerror", ...)` 를 달고, 주소로 거르거나 중간에 비우지 않는다.
   - **favicon.ico 404는 무해**(앱 미동봉 자동요청). `Framebuffer Incomplete`는 위 swiftshader로 해소.
4. **DOM 점검**: testid/role/text로 버튼 클릭→상태 전환·바인딩 단언(playwright 동기 API).
5. **★캔버스 비주얼 점검**(WebGL): `canvas` 요소 스크린샷(`locator("canvas").screenshot`)으로 고해상 캡처.
   - 색/글로우/애니메이션은 **PIL로 정량 분석**(PIL 설치된 별도 python 환경 —
     playwright env엔 PIL 없을 수 있음). `Image.get_flattened_data()`(이 메서드가 없는 옛 Pillow 는 `getdata()`)로 픽셀 스캔.
   - **틴트 글로우 검출**: Phaser `setTint(0xRRGGBB)`는 곱연산(텍스처색×틴트)이라 순수색이 아니라
     "해당 채널 우세"(예 green 틴트=g가 r·b보다 우세). idle vs 활성 프레임의 해당-색-우세 픽셀 수 비교.
   - **줌/배경 혼입 주의**: 줌 레벨이 다르면 비교 무효(배경 화분 등 자연색 혼입). **동일 줌 프레임 간
     `ImageChops.difference`로 변화영역(bbox)을 격리** → 그 영역만 크롭(NEAREST ×4~5 확대)해서 Read로 육안 확인.
6. **★육안 판정**: 핵심 스크린샷(전체·크롭)을 **Read 도구로 직접 본다**. headless PASS는 픽셀 완성을 보장
   안 함 — 레이아웃/색/감성은 사람(또는 이 단계의 모델 Read) 판정. 변화 격리 크롭이 가장 확실.
7. **라이브 이벤트 비주얼**(글로우/실시간): 이벤트 구동 UI는 백엔드가 실제로 일을 해야 보인다.
   - 워커/잡이 멈춰 있으면(승인 인터럽트 등) **풀어준다**: 외부발작용 없는 방향으로(예 이메일 승인은
     **reject**=발송0). `ctx.request.post(.../reject)`로 큐를 돌려 연속 캡처.
   - ★swiftshader는 `display:none`→재표시 시 프레임버퍼가 다시 incomplete해진다 → **캡처 중 캔버스를
     숨기는 섹션 전환 금지**(맵이 계속 보이는 화면에 머문 채 캡처).

## 하드 제약 (안전)

- 무거운/장시간 실행은 timeout/메모리 가드 경유. 모든 wait timeout·모든 루프 deadline 바운드.
- **`pkill -f` 금지**(자기매칭 자해)·타 프로세스 불침해. 브라우저는 스크립트 끝에서 `browser.close()`.
- 브라우저/패키지 **재설치 금지**(이미 설치된 playwright env·브라우저 사용). `playwright install` 호출 금지.
- 비밀값(.env·cert 키) READ만·출력 금지. 검증용 스크립트와 스크린샷은 임시 폴더에 두고 커밋하지 않음(임시 폴더에 쓸 수 없으면 작업 폴더 아래에 두고, 그 자리를 보고에 적음). 보고에 적는 스크린샷은 지우지 않음.
- 라이브 상태를 바꾸는 액션(잡 트리거·인터럽트 resolve)은 **되돌릴 수 있고 외부발작용 없는 방향**으로만.

## 산출/보고

- **★목록의 항목을 모두 적는다**: 항목마다 한 일, 바뀐 것(DOM, 요청, 콘솔), 결과(확인함, 실패, 확인하지 못함, 누르지 않음)와 까닭. "판정 안 함" 으로 남은 것은 "확인하지 못함" 으로 적는다.
  해 보지 않은 것이나 방법을 잘못 쓴 것을 도구가 못 한다고 적지 않는다. 한 것과 나온 오류를 그대로 적는다.
- **★전체 판정**: 하니스가 끝에 낸 `답의 첫 줄:` 뒤의 문장("실패 k개, 확인하지 못한 항목 n개, 누르지 않은 항목 m개. ...")을 화면마다 첫 줄로 그대로 옮긴다. 0개도 적는다. 직접 보고 판정을 바꾼 항목은 개수를 고친다.
  확인하지 못했거나 누르지 않은 항목이 하나라도 있으면 제목과 첫 줄에 "통과", "실패 없음" 이라 적지 않고, 그 항목을 바로 아래에 적는다. 저장을 일부러 누르지 않은 것도 센다.
- **★요청의 상태와 콘솔 오류는 그 화면의 출력에 찍힌 것만 적는다.** 찍히지 않은 요청의 상태는 적지 않는다.
- **★그림에 적힌 글자와 단위는 하니스가 낸 `그림마다 답에 옮길 줄` 을 그대로 옮긴다.** 그 줄에 없는 단위나 기간("1일" 을 "1월" 로)은 `mark` 의 까닭에도 적지 않는다.
- **★결함마다 스크린샷 파일의 경로를 적는다.** 그 결함이 보이는 그림이 없으면 보고하기 전에 찍는다.
- AC별 PASS/FAIL + 증거(셀렉터 단언·콘솔·스크린샷 경로). 캔버스 비주얼은 정량(픽셀) + 육안(Read) 둘 다.
- 시각/감성은 사용자 실기기 확인 몫임을 명시(단 fresh-context·diff 격리는 "서버/렌더 진실"엔 신뢰 가능).

참고 하니스: 이 디렉터리의 `harness.py`(파라미터: 환경변수 `AUDIT_URL`·`AUDIT_OUT`·`AUDIT_LIMIT`).
