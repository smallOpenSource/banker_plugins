---
name: play-qa
description: "웹 기반 동작 컨텐츠(예: HTML5 웹 게임)를 실제 브라우저에서 Playwright 로 직접 플레이하며 렌더, 입력, 시작 결함을 찾음. 'play-qa'/'게임 직접 qa'/'네가 직접 플레이해봐'/'in-browser 플레이테스트' 시 사용."
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/run.cjs" "${CLAUDE_PLUGIN_ROOT}/hooks/reply-check.mjs" play-qa.mjs'
          timeout: 10
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# play-qa: 에이전트가 직접 브라우저에서 게임을 플레이·QA

헤드리스 CI(GREEN)와 "CLICK to start" 라벨이 **구조적으로 못 잡는** 결함 — 입력 손맛이 아니라 *렌더·HUD·입력 반영·시작·소프트락* — 을 **에이전트가 실제 브라우저에서 게임을 직접 플레이**하며 객관적으로 잡는다. (실증: 이 스킬이 '탭/클릭으로 8게임 중 7개가 시작조차 안 되는' 터치기기 쇼스토퍼를 잡았다. 헤드리스는 못 봤다.)

**시작:** 이 파일을 끝까지 읽는다. 게임을 여는 일, 조작, 화면 찍기, 앞뒤 견주기, 보고 글은 `scripts/play-qa.mjs` 가 한다. 브라우저를 다루는 스크립트를 따로 짜서 대신하지 않는다. 할 일은 화면의 안내를 옮겨 적고, 스크립트가 낸 그림을 열어 판정을 적는 것이다. 고친 뒤 다시 점검할 때와 다음 게임을 볼 때도 `open` 부터 같은 순서다.

## 0. 전제조건: 브라우저
- Node 18 이상과 Chrome, Edge, Chromium 가운데 하나. playwright 가 받아 둔 Chromium 도 스스로 찾는다. 꾸러미는 필요 없고 아무것도 내려받지 않는다. 다른 실행 파일을 쓰려면 환경 변수 `CHROME` 에 적는다.
- 종료 3 이면 브라우저를 찾거나 띄우지 못한 것이다. Codex 샌드박스에서는 게임 서버 접속과 브라우저 실행이 막힐 수 있으니 같은 명령을 `sandbox_permissions: "require_escalated"` 로 다시 청한다. 그래도 안 되면 깔린 것을 확인한다(bash, zsh, PowerShell 에서 같은 줄):
  ```bash
  node -e "const o=require('os'),p=require('path'),e=process.env,h=o.homedir(),c={win32:e.LOCALAPPDATA||p.join(h,'AppData','Local'),darwin:p.join(h,'Library','Caches')}[process.platform]||e.XDG_CACHE_HOME||p.join(h,'.cache'),d=e.PLAYWRIGHT_BROWSERS_PATH||p.join(c,'ms-playwright');let f=[];try{f=require('fs').readdirSync(d).filter(n=>n.startsWith('chromium'))}catch(x){}console.log(d+': '+(f.join(' ')||'NONE'))"
  ```
- `NONE` 이면 `setup-playwright` 스킬로 설치(Claude Code: `/banker:setup` → setup-playwright / Codex: `banker-setup-playwright`, 플러그인 설치면 `banker:setup-playwright`)한 뒤 이 스킬을 이어서 진행한다.

## 언제
- 오너가 "네가 직접 플레이/qa해봐", "게임 테스트해봐" 류로 위임.
- **실기기 손맛 플레이테스트 직전** 객관 점검(시작조차 안 되는 결함부터 거른다).
- 게임 코드 수정 후 end-to-end 검증.

## 객관(잡는다) vs 주관(오너 몫) — 정직하게 구분
- **잡는다:** 부팅·렌더·HUD 겹침/글리프 tofu·깨진 에셋/이미지·콘솔 `SCRIPT ERROR`/`pageerror`·입력 반영·코어루프 진행(점수/조각 등 프록시)·소프트락·**타이틀 시작 실패**·글리치.
- **못 잡는다(=오너 실기기):** 손맛/타이밍 체감·오디오 음색(디바이스 없음). **합성입력이 못 한 진행 = 자동화 한계지 결함 아님** — '결함'으로 단정 금지, 한계 표기는 절차 4 대로. 받기, 피하기, 줍기처럼 자리를 맞추는 조작도 해 보기 전에 한계로 넘기지 않는다. `score` 줄의 `{"play": true}` 로 스크립트가 놀아 본다.

## 절차 (cycle)

`<S>` 는 이 스킬 폴더의 절대 경로다(Claude Code: 스킬 맨 위 "Base directory for this skill:", Codex: 이 SKILL.md 가 있는 폴더. npm 설치는 `~/.codex/skills/banker-play-qa`).

```
node "<S>/scripts/play-qa.mjs" open <주소>       # 처음 화면을 찍고 작업 폴더와 plan.json 을 만듦
node "<S>/scripts/play-qa.mjs" run "<폴더>"      # 조작표의 남은 줄을 해 봄. 여러 번 이어서 실행함
node "<S>/scripts/play-qa.mjs" report "<폴더>"   # 판정을 확인하고 보고 글을 냄
```

**`report` 가 `[보낼 글]` 을 냈을 때만 답한다.** 그 전에는 명령 끝의 `[다음 차례]` 를 같은 턴에서 이어서 한다. 종료 1 은 실패가 아니라 더 할 일이 있다는 뜻이다.

1. **`open`.** 주소 대신 게임 폴더나 HTML 파일을 주면 스스로 서빙한다(COOP, COEP, wasm 형식 포함). 휴대폰과 PC 를 모두 본다. 사용자가 한 기기만 말했을 때만 `--device phone --because "<사용자의 말 원문>"`(PC 는 `pc`). 불러오는 화면이 찍혔으면 `--boot 15000`.
2. **안내 옮기기.** 처음 화면 그림을 열고, 적힌 안내를 `plan.json` 의 `guide` 에 한 줄씩 그대로 옮긴다. 사용자나 문서(README)가 말한 조작과 규칙(점수, 목숨, 이기고 지는 조건)도 더한다. 그 뒤 `run` 을 실행하면 빠진 줄을 JSON 으로 알려 준다. `rows` 에 더하고 다시 실행한다. 시작 줄을 먼저 하고, 게임 화면 그림이 나오면 나머지 줄을 채운다.
3. **`run` 되풀이.** 한 번에 90초쯤 하고 멈춘다. "아직 남은 일이 있음" 이면 같은 명령을 다시 실행한다. 줄마다 새 페이지에서 그 조작 하나만 두 번 하고, 그대로 둔 판과 견준다(떨어지는 것이 판마다 다른 게임은 다섯 번까지). 점수, 목숨, 이기고 지는 규칙은 `skip` 으로 넘길 수 없다. 스크립트가 알려 준 `{"play": true}` 줄을 그대로 두면 확인한 조작(키, 끌기, 탭)을 20초 동안 되풀이하며 이어 찍고, 숫자가 그대로면 세 판까지 논다.
4. **판정.** 줄마다 `그림:` 에 적힌 한두 장을 `Read`(Codex `view_image`)로 열고 `code` 와 `verdict` 를 적는다. `before` 와 `after` 는 그 줄에 `앞뒤:` 가 없을 때만 적는다(있으면 스크립트가 잰 값으로 채운 것이다). 열지 않은 그림의 값을 짐작해 적지 않는다. 다시 찍은 줄은 `code` 만 고치지 않고 지금 그림을 보고 모두 다시 적는다.
   - `됨`: 안내가 말한 대로 바뀜. `결함`: 두 번 다 안내대로 되지 않음. 시작 방법 하나가 안 되면 그것도 결함이다. 다른 방법으로 들어가 나머지 줄을 이어서 하는 일은 스크립트가 한다. 조작 뒤 "게임이 멈춰" 라고 잰 것도 결함이다(소프트락. 새로 연 페이지에서 되풀이해도 멈추고 그대로 두면 멈추지 않는 것을 스크립트가 가른다). "아무것도 넣지 않아도 게임이 멈춰" 라고 잰 것도 결함이고, 줄이 여럿이어도 스크립트가 한 건으로 센다. "끝내지 못함" 으로 재지 못한 줄과 조작 뒤 게임의 주소를 떠난 줄은 결함이 아니라 `확인하지 못함` 이다. 안내에 있는 단추가 없는 페이지로 간 것만 `because` 에 그 화면에서 본 것을 적어 `결함` 으로 한다. 잰 것에 "저절로 움직이는 것이 가렸을 수 있음" 이 있으면 그대로라고 쟀어도 믿지 않고, 앞뒤 그림에서 조작한 것의 자리를 견줘 `됨` 이나 `결함` 을 정하고 본 자리를 `because` 에 적는다.
   - `확인하지 못함`: 방법 셋을 해 봤는데 그 행동 자체가 일어나지 않음. `more` 에 다른 자리나 시간을 더해 셋을 채운다. `score` 는 `{"play": true}` 로 놀아 본 뒤에만 받는다. 끝내 한 번도 받거나 닿지 못했으면 결함이 아니라 여기이고, 몇 판을 얼마나 놀았는지는 스크립트가 보고에 적으므로 `because` 에 쓰지 않는다. 잰 것에 "가르지 못함" 이 있으면(같은 조작을 다시 했더니 판마다 갈림) 방법이 셋이 안 돼도 여기에 두고 `because` 에 갈린 것을 적는다. "잰 것은 결함을 가리킴" 이라고 한 줄은 그림에서 움직인 듯 보여도 여기가 아니라 `결함` 이다.
   - 점수나 목숨(`score`)은 이어 찍은 장에서 대상이 닿거나, 번쩍이거나, 화면 끝에 닿기 전에 사라진 장을 찾아 그 앞뒤의 숫자를 견준다. 그런 장이 있는데 숫자가 그대로면 결함이고 그 장 번호를 `frame` 에 적는다. `before` 와 `after` 에는 그림 위쪽 띠에서 직접 읽은 숫자를 적는다. 띠에 숫자가 없으면 결함이 아니라 `at` 을 잘못 짚은 것이다. 스크립트가 닿은 때에 바뀐 다른 자리(`OTHER PLACE` 칸)를 알려 주면 그 앞뒤를 보고, 점수나 목숨이면 `at` 을 그 자리로 고쳐 `run` 을 다시 실행하고, 아니면 `other` 에 거기 있는 것을 적는다. 스크립트가 그 장의 번호와 확대 그림 한 장을 준다. 사라진 것은 분홍 표시 자리의 것이고, 위쪽 띠에 함께 잘려 보이는 같은 꼴은 다른 것이다. 움직이던 것이 다른 것에 닿는 자리에서 사라진 장을 짚어 주면, 결함이 아니라고 볼 때는 장마다 본 것을 `"saw": {"36": "<본 것>"}` 에 적어야 `확인하지 못함` 을 받는다.
   - 조작과 상관없이 화면에서 본 것은 `"looks": [{"device": "phone", "screen": "title", "kind": "겹침", "at": [x, y, 너비, 높이], "saw": "<본 것>"}]` 에 적는다. `screen` 은 `"title"`, `"play"`, 줄 번호(그 조작 뒤의 화면) 가운데 하나다. `kind` 는 `깨짐`(네모, 물음표, `undefined`), `겹침`, `잘림`, `빈 그림`, `그 밖`, `글자 내용`(오타, 맞춤법, 철자) 가운데 하나다. 적은 뒤 `run` 을 실행해 나온 확대 그림을 열고 `code` 와 `again`(다시 본 것)을 더한다. 다시 보니 멀쩡하면 지운다. `글자 내용` 은 그림의 작은 글자를 잘못 읽었을 수 있어 스크립트가 결함으로 세지 않고 "확인할 것" 으로 적는다.
5. **`report`.** 근거와 맞지 않는 판정과 빠진 줄은 돌려보낸다. 고쳐서 다시 실행한다. 통과하면 `[보낼 글]` 과 `[보낼 글 끝]` 사이를 그대로 답으로 보낸다. 줄이거나 다시 쓰거나 덧붙이지 않는다. 출력의 마지막 줄을 따른다.
6. **수정 루프**(실제결함만. 고치지 말라는 요청이면 5 에서 끝낸다): 코드수정 → 독립리뷰(author≠reviewer) → **재export(웹빌드 스크립트)** → in-browser 재검증 → 배포(사람승인 게이트) → 라이브 재검증.
7. 주관 항목(손맛/음색/난이도) → 플레이테스트 체크리스트로 오너에게. 오너 실기기 몫임을 명시.

### 조작표의 줄

```json
{"n": 4, "device": "pc", "kind": "move", "guide": 2, "do": {"key": "ArrowLeft", "ms": 800}, "expect": "<안내가 말한 변화>"}
```

| 칸 | 적는 것 |
|---|---|
| `device` | `phone`(720x1280, 터치)이나 `pc`(1280x800, 마우스와 키보드) |
| `kind` | `start`(시작), `move`(그 밖의 조작), `score`(점수나 목숨이 바뀌는 행동. `at` 에 숫자 자리 `[x, y, 너비, 높이]`, `secs` 에 찍을 초. 이기고 지는 조건만 말한 안내는 `at` 없이 적고 그림에서 끝난 화면을 찾음) |
| `do` | 조작 하나: `{"tap": [x, y]}`, `{"key": "Space"}`(KeyboardEvent.code), `{"drag": [[x, y], [x, y]]}`, 기다리기만 `{"wait": true}`. `ms` 는 누른 시간. `score` 는 조작의 목록도 되고, `{"play": true}` 면 그 기기의 `move` 줄 조작으로 스크립트가 놀아 봄 |
| `more` | 같은 조작의 다른 자리(게임 화면 안)나 시간의 목록. `do` 와 같은 꼴. 안내에 있는 다른 키와 다른 입력은 저마다 줄이다(`score` 는 다른 조작도 됨). 안내에 없는 키는 여기에도 새 줄에도 적지 않는다(안내가 "왼쪽, 오른쪽 키" 면 `ArrowLeft` 와 `ArrowRight` 만, `KeyA` 는 안내가 WASD 나 A 를 적은 때만) |
| `prep` | 그 조작을 하려면 먼저 있어야 할 일의 목록(예: 이어 하기 전에 게임이 끝나기를 기다림) |

- 자리는 그림의 눈금(`x`, `y`)으로 읽는다. 눈금은 그림의 아래와 오른쪽에 있고, 그림의 왼쪽 위 구석이 (0, 0) 이다.
- 들어가는 방법을 스크립트가 못 찾으면 맨 위에 `"enter": {"pc": [<조작>, ...]}`. 들어간 뒤 장면이 늦게 바뀌면 `"settle": <ms>`.

## ★입력 함정 (하드-원 교훈 — 모르면 멀쩡한 게임을 '고장'으로 오판)
- **시작은 HELD click**: 스크립트의 누르기는 250ms 다. instant click 은 ①폴링형 입력(예: onebutton의 `Input.is_mouse_button_pressed`)이 프레임 사이에서 놓침 ②캔버스 포커스(예: Godot 웹 빌드). `ms` 를 줄이지 않는다.
- **드롭/드로우/조준은 DRAG**, bare click 아님(머지 '드롭'=상단 드래그). 드래그는 인게임에서 잘 먹지만 bare click은 안 먹을 수 있다.
- **시작 후 맹목 Space 금지**: Space가 일부 게임을 **PAUSE**시킨다(타이틀=시작, 인게임=일시정지일 수 있음 — 화면 우상단 `❚❚` 확인).
- **헤드리스 맹점**: env-게이트 오토데모는 `_start_game()`를 *직접 호출* → 입력-시작 경로 우회 → 헤드리스는 시작/입력 버그를 **구조적으로 못 봄**. in-browser만이 잡는다.

### 엔진별 예시: Godot 웹 빌드
- **타이틀 `mouse_filter=STOP` 버그류 (실제 적발된 결함):** 타이틀 풀스크린 `ColorRect`/`Label`은 Godot 기본 `mouse_filter=STOP`이라 클릭/탭을 *삼켜* `_unhandled_input` 시작핸들러에 도달 못 함 → **키보드 Space만 시작**(터치기기엔 Space 없음 = 데드엔드). **증상: click/tap엔 시작 안 되고 Space엔 시작되면 이 버그.** 수정 = `_show_title()` 끝에 타이틀 Control(단 `Button` 제외)을 `MOUSE_FILTER_IGNORE`로.
- **헤드리스 desktop Godot AUTOSHOTS는 일부 env서 GL 크래시**(rc139/segfault) → 웹빌드 in-browser로 대체.

## 게임별 구동 제스처 (장르별 예시)
bullet-heaven=드래그 이동(자동사격)·merge=상단 DRAG 드롭·onebutton=held click/Space 패리·driver=←/→ 키·stacker=탭/Space 드롭·slingshot=당겨 DRAG-릴리즈·gridfit=트레이→격자 DRAG·ward=가로 DRAG 잉크배리어.

## 하드 제약
- 비밀값 출력/커밋 금지 · 배포=사람승인 · 게임플레이 바이트 변경 시 author≠reviewer 독립리뷰 · 웹<20MB.
- 참조: 프로젝트의 게임 빌드 노트(in-browser 플레이테스트 방법론) · 플레이테스트 체크리스트(손맛 루브릭).
