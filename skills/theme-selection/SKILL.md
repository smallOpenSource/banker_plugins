---
name: theme-selection
description: "프로젝트에 테마 74종을 라이트와 다크 한 쌍씩(148 조합) CSS 사용자 지정 속성으로 입힘. 대비 보정을 거친 값을 내고, 테마 고르개(HTML과 스크립트)와 대비 감사(check)도 냄. widget 은 테마를 실제 화면 견본으로 비교하는 갤러리를 로컬 서버(127.0.0.1)로 띄우고, 사용자가 정한 테마를 받아 CSS 로 이음. 프로젝트의 DESIGN.md 도 읽어 테마로 더함. 명령(list, css 등) 없이 부르면 색 값에서 계산한 설명과 색 미리보기를 붙인 선택지로 테마를 고르게 함. Node 로 돌고(Python 3.7 이상이 있으면 갤러리 묶음을 푸는 데 씀) 인터넷을 쓰지 않음. 'theme-selection'/'테마 선택'/'테마 추가'/'테마 입히기'/'다크모드 추가' 시 사용. 일반 UI 작업에서는 자동 실행 금지."
argument-hint: "[list | css | json | widget [--snippet] | check] [--design-md PATH] [--only SLUGS] [--default SLUG] [--prefix STR] [--dark-via attr|media|class] [--out FILE] [--json] [--minutes N] [--no-open]"
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# theme-selection - 테마 74종, 라이트와 다크, 대비 보정

테마 74종, 라이트와 다크 148 조합, 대비 보정 포함, 인터넷 없음. 엔진은 Node 하나(`scripts/themes.mjs`)이고 의존성이 없다.
갤러리는 `scripts/gallery.mjs` 가 띄운다. 화면과 글꼴은 `assets/gallery/` 에 압축해 두고 실행할 때 푼다.
붙이는 방법은 `references/integrate.md`, 보정이 이 모양인 이유는 `references/contrast.md` 에 있다.
번들 팔레트의 출처와 라이선스는 `assets/NOTICE.md` 에 있다.

인자: `$ARGUMENTS`
- 명령과 옵션이 있으면 그것으로 아래 절차를 따른다. 명령이 없으면(비었거나 자유 글, 옵션만 있으면) 3단계에서 선택지로 테마를 고르게 한 뒤 절차를 잇는다.
- Codex: 사용자 메시지에서 읽는다.
- 사용자 입력을 셸 명령에 그대로 붙이지 않는다. 명령과 옵션은 아래 표에 있는 것만 쓴다.
- 🔴 경로는 작은따옴표로 감싼다(bash, zsh, PowerShell 모두). 큰따옴표 안의 `$(...)` 와 백틱은 셸이 엔진보다 먼저 실행한다.
- 경로에 작은따옴표(`'`, 그리고 PowerShell 이 같게 읽는 `‘` `’` `‚` `‛`), `$`, 백틱, 줄바꿈이 있으면 실행하지 않고 사용자에게 알린다.

## 절차

1. 스킬 디렉터리의 절대경로를 정한다. 경로를 추측하지 않는다. 아래 `<스킬>` 은 그 경로다.

   | 런타임 | 스킬 디렉터리 |
   |---|---|
   | Claude Code | 이 파일 맨 위에 넣어 준 "Base directory for this skill:" 줄의 경로 |
   | Codex | Codex 스킬 목록이 보이는 이 SKILL.md 경로(file)의 폴더. npm 설치는 `~/.codex/skills/banker-theme-selection/`(프로젝트 범위 설치면 `./.codex/skills/banker-theme-selection/`), 플러그인 설치(`codex plugin add`)는 `~/.codex/plugins/cache/<마켓플레이스>/banker/<판>/skills/theme-selection/`. 절대경로로 씀 |

   - `~` 는 따옴표 안에서 펼쳐지지 않으니 절대경로를 쓴다.
2. 프로젝트에 `DESIGN.md` 가 있으면 `--design-md` 로 함께 먹인다. 없으면 번들 74종만 쓴다.
   - 파일, `DESIGN.md` 를 담은 폴더, `<이름>/DESIGN.md` 를 담은 폴더를 모두 받는다.
   - `<이름>/DESIGN.md` 가 여럿이면 그 부모 폴더 하나를 넘긴다. 하위 경로를 하나씩 셸에 적지 않는다. 폴더 이름은 엔진이 검사한다.
   - 여러 번 줄 수 있고 뒤가 이긴다. 슬러그가 같으면 번들을 덮는다.
   - 표준오류에 `notice:` 줄이 나오면 사용자에게 그대로 알린다(색이 없어 테마가 되지 않은 DESIGN.md 등).
   - 슬러그(폴더 이름이나 확장자를 뗀 파일 이름)는 글자(한글 포함), 숫자, `.`, `-`, `_` 만 받는다. 빈칸, 다른 기호, 보이지 않는 글자가 있으면 종료 코드 2 로 멈춘다. 이름을 바꾸자고 사용자에게 알린다.
   - 한글 이름은 NFC 로 맞춰 읽는다. macOS 의 분해형 폴더 이름도 `--only 쇼핑몰` 과 맞는다.
3. 쓸 테마를 정한다.
   - 명령이 `widget` 이고 `--snippet`, `--out` 이 없으면 갤러리 절을 따른다. 갤러리에서 정한 테마로 4단계를 잇는다.
   - `$ARGUMENTS` 에 명령(`list`, `css`, `json`, `widget`, `check`)이 없을 때만 테마 고르기 절대로 선택지로 묻는다. 비었을 때, 자유 글이나 옵션만 있을 때가 모두 그렇다.
   - 고른 슬러그를 `--only` 로 주고, `전부` 를 골랐으면 `--only` 없이 낸다.
   - 자유 글은 셸에 넣지 않는다. 테마 이름이면 맞춰 보기를 거친 `slug` 로 쓰고 묻지 않는다. 분위기를 말한 글(예: 따뜻한 느낌)은 첫 질문에서 먼저 권할 무리의 참고로만 쓴다.
   - 옵션은 명령 절의 표에 있는 것만 받아 뒤 단계에 같게 준다. `--design-md` 가 있으면 그 테마를 포함해 묻는다(`list --json` 에도 준다). `--only` 가 있으면 묻지 않고 그 테마를 쓴다.
   - 명령이 있으면 선택지로 묻지 않고 아래 규칙대로 한다. 사용자가 고르면 `--only` 로 줄인다. `--only` 가 없으면 전부다.
   - 74종 전부를 내면 테마 규칙만 148 개다. 쓸 것만 `--only` 로 고르는 쪽을 먼저 권한다.
   - 모르면 `node <스킬>/scripts/themes.mjs list` 로 목록을 보고 사용자에게 묻는다. 2단계에서 `--design-md` 를 정했으면 `list` 에도 준다.
4. CSS 를 낸다.
   - `node <스킬>/scripts/themes.mjs css --only a,b,c --out <프로젝트 CSS 경로>`
   - `--out` 은 이미 있는 파일을 묻지 않고 덮어쓴다. 그 경로에 파일이 있으면 먼저 사용자에게 묻는다.
   - 프로젝트가 다크를 `class` 나 `@media` 로 다루면 `--dark-via class` 나 `--dark-via media` 를 준다.
5. 테마를 고르는 사람이 있는 화면이면 고르개를 붙인다. 프로젝트 화면에 붙이는 고르개이고, 갤러리와 다르다.
   - `node <스킬>/scripts/themes.mjs widget --snippet --only a,b,c` 가 세 덩이를 낸다. CSS 를 낼 때와 같은 `--only`, `--default`, `--dark-via` 를 준다. `--default` 가 다르면 첫 방문의 고르개 테마와 `:root` 테마가 갈린다.
   - 모드 버튼은 `data-mode` 속성과 `.dark` 클래스를 함께 바꾼다. 그래서 `attr`, `class` 둘 다 맞는다. `media` 면 모드 버튼 없이 낸다(다크는 OS 설정을 따름).
   - 어디에 두는지는 `references/integrate.md` 의 고르개 절을 따른다.
   - 모드만 쓰는 화면은 고르개 없이 `--dark-via media` 로 끝낸다. `:root` 가 기본 테마의 다크도 들고 있어 `<html>` 에 속성이 없어도 OS 가 다크면 다크가 된다.
6. 프로젝트 CSS 가 변수를 읽게 한다. 순서는 `references/integrate.md` 에 있다.
7. `check` 로 확인한다. CSS 를 낼 때 준 `--only`, `--design-md`, `--target`, `--label-target` 을 같게 준다.
   - 🔴 `--out` 은 주지 않는다. 주면 그 파일이 감사 결과로 덮인다.
   - 종료 코드 0 이 되고, 실제 화면까지 본 뒤에 끝났다고 말한다. 확인 절을 따른다.

## 테마 고르기

`node <스킬>/scripts/themes.mjs list --json` 을 한 번 돌려 그 출력으로 묻는다. 2단계에서 `--design-md` 를 정했으면 여기에도 준다.
- `groups` 는 무리 목록이고 `themes` 는 테마마다 `slug`, `label`, `group`, `description`, `preview` 를 든다. 필드는 명령 절의 표에 있다.
- 설명과 미리보기는 엔진이 색 값에서 계산한 글이다. 그대로 쓰고 고쳐 쓰거나 덧붙이지 않는다.
- 무리가 하나뿐이면 첫 질문을 건너뛴다. 무리에 테마가 하나뿐이면 둘째 질문 없이 그 테마를 쓴다.
- 물을 수 없는 실행(헤드리스, 다른 스킬의 연쇄)이고 명령이 없으면 CSS 를 내지 않는다. `--only` 로 테마를 달라고 알리고 끝낸다. 명령이 있는 호출은 3단계의 규칙대로 진행한다.

| 런타임 | 질문 도구 | 한 번에 싣는 선택지 |
|---|---|---|
| Claude Code | `AskUserQuestion`. 둘째 질문은 선택지마다 `preview` 칸에 `preview` 를 그대로 넣는다 | 4 |
| Codex | `request_user_input`. 미리보기 칸이 없어 질문 전에 `preview` 블록을 평문으로 먼저 보인다 | 3 |
| Codex, 질문 도구 없음 | 번호를 붙인 선택지를 짧은 평문으로 묻고 답을 기다린다. 선택지마다 설명과 `preview` 블록을 적는다 | 4 |

- 질문 도구가 없다는 것만으로 물을 수 없는 실행이 되지 않는다. 대화형 세션이면 평문으로 묻는다.
- 두 질문 모두 하나만 고르는 질문이다. `AskUserQuestion` 의 `preview` 는 여럿 고르기(`multiSelect`)에서 보이지 않는다.

1. 첫 질문: 무리를 고른다.
   - 머리말은 `분위기` 다. 선택지는 `groups` 순서대로 싣는다.
   - 선택지 이름은 `label` 이다. 설명에는 `summary`, `count`, 앞 테마 셋의 표시명을 적는다.
   - Codex 질문 도구는 선택지가 3개까지다. 무리가 넷이면 넷째는 질문 글에 이름을 적고 기타로 받는다.
2. 둘째 질문: 그 무리의 테마를 고른다.
   - 머리말은 `테마` 다. `groups[].slugs` 순서대로 한 번에 싣는 수만큼 싣는다.
   - 선택지 이름은 `label`, 설명은 `description` 이다. `label` 은 엔진이 겹치지 않게 낸 것이라 선택지끼리 이름이 같지 않다.
   - 남은 테마가 하나뿐이면 앞 테마 하나를 함께 싣는다. 질문 도구는 선택지가 둘 이상이어야 한다.
3. 기타에 적은 답을 처리한다. 질문 글에 이 넷을 짧게 적는다.
   - `더 보기`: 같은 무리의 다음 테마를 둘째 질문으로 다시 묻는다. 끝에 닿으면 처음부터 싣는다.
   - `다른 무리`: 고른 것을 둔 채 첫 질문으로 돌아간다.
   - `전부`: 테마 전부를 쓴다. 고른 것과 상관없이 `--only` 와 `--default` 를 주지 않는다(`:root` 는 번들 기본 테마).
   - 기타 낱말이 먼저다. 앞뒤 빈칸을 떼고 NFC 로 맞춘 글 전체가 위 낱말 하나와 같으면 테마 이름으로 맞춰 보지 않는다.
   - 기타 낱말과 이름이 같은 테마(DESIGN.md 폴더 `전부` 등)는 엔진이 `label` 에 ` (슬러그)` 를 붙여 낸다. 선택지로 고르거나 그 `label` 을 적어 고른다.
   - 슬러그나 표시명: 쉼표로 여럿 적을 수 있다. 아래 맞춰 보기를 거친다.
4. 여러 테마가 필요하면 더 고른다.
   - 사용자가 고르개나 여러 테마를 말했거나 `widget --snippet` 을 부를 일이면, 하나를 고를 때마다 `더 고르기` 와 `이대로 진행` 을 묻는다. `더 고르기` 면 첫 질문부터 다시 묻는다.
   - 그 밖에는 하나를 고르면 끝낸다. 기타에 슬러그를 쉼표로 여럿 적은 경우만 여럿이다.
   - 처음 고른 테마를 `--default` 로 준다.
5. 고른 슬러그를 `--only` 로 4단계부터 잇는다. `전부` 면 `--only` 없이 잇는다.

🔴 맞춰 보기. 사용자가 적은 글을 셸 명령에 붙이지 않는다.
- 쉼표로 가르고, 앞뒤 빈칸을 떼고, NFC 로 맞춘다.
- 항목마다 `themes[].slug` 가 글자 그대로 같거나 `themes[].label` 이 대소문자만 다른 테마를 모은다.
- 정확히 한 테마와 맞을 때만 받는다. 두 테마 이상과 맞으면 받지 않는다. 맞은 테마들의 `slug` 를 보이고 slug 로 다시 묻는다.
- 선택지로 고른 답은 그 선택지에 실은 테마의 `slug` 를 쓴다.
- 명령에는 사용자가 적은 글이 아니라 맞은 테마의 `slug` 를 쓴다. 엔진의 허용 목록과 이름 규칙을 지난 글자만 셸에 간다.
- 맞지 않는 항목이 하나라도 있으면 실행하지 않는다. 그 항목을 사용자에게 알리고 다시 묻는다.

## 갤러리

`widget` 명령(`--snippet`, `--out` 없음)이 띄운다. 테마마다 같은 견본 화면(카드, 표, 차트, 버튼, 상태 칩)을 라이트와 다크로 그려 비교한다.
사용자가 `이 테마로 결정` 을 누르면 서버가 그 slug 를 기록하고 스스로 끝난다.

1. 띄운다. `node <스킬>/scripts/gallery.mjs` 에 2단계의 `--design-md` 와 `--only`, `--default` 를 같게 준다.
   - 이 셋 말고 `--minutes N`(서버 수명, 기본 30, 최대 240)과 `--no-open` 만 받는다. 다른 옵션은 종료 코드 2.
   - `$ARGUMENTS` 의 다른 옵션(`--dark-via`, `--prefix`, `--target`, `--label-target`, `--out` 을 뺀 css 옵션)은 갤러리에 주지 않고 4단계 css 에 준다.
   - 곧 끝나고 `갤러리:` 줄의 주소, `브라우저:` 줄, `GALLERY_RESULT id=<id> ...` 줄을 낸다. 서버는 백그라운드에 남는다.
   - 서버가 뜨면 주소를 기본 브라우저로 연다(Linux `xdg-open`, macOS `open`, Windows `rundll32 url.dll,FileProtocolHandler`). `--no-open` 이면 열지 않는다.
   - SSH 접속이거나 Linux 에 화면(`DISPLAY`, `WAYLAND_DISPLAY`)이 없으면 열지 않는다. 열지 못해도 갤러리는 그대로이고 `브라우저:` 줄이 까닭을 말한다.
   - 묶음 풀기는 Python 3.7 이상이 있으면 transfer-string(`transfer_string.py`), 없으면 Node zlib 이다. 둘 다 묶음과 원본의 sha256 을 확인한다. 출력의 `묶음 풀기:` 줄이 어느 쪽인지 말한다.
2. 사용자에게 `갤러리:` 줄의 주소와 `브라우저:` 줄을 그대로 알린다. 브라우저가 열렸으면 그 창에서 고르라고 하고, 열리지 않았으면 주소를 직접 열라고 한다.
   - `원격 접속이면` 줄이 있으면 그 `ssh -L` 안내도 함께 알린다.
   - 브라우저를 볼 사람이 없는 실행(헤드리스, 다른 스킬의 연쇄)이면 갤러리를 띄우지 않는다. `--only` 로 테마를 달라고 알리고 끝낸다.
   - 브라우저 창을 직접 띄우는 대신 사용자가 주소를 따로 열겠다고 하면 `--no-open` 을 준다.
3. 정한 테마를 받는다. `node <스킬>/scripts/gallery.mjs --wait <id>`
   - 정했으면 종료 코드 0 과 `GALLERY_PICK slug=<slug>` 줄을 낸다. 같은 id 로 다시 돌려도 같은 slug 를 낸다.
   - 3 이면 아직 고르지 않았다. 4 면 서버가 테마를 받지 못하고 끝났다(시간 초과, 끝내기, 응답 없이 꺼짐). 4 는 사용자에게 알리고 다시 띄울지 묻는다.
   - 서버는 첫 고르기만 받는다. 다른 창에서 다른 테마를 누르면 그 창은 이미 정한 테마를 보인다.
4. 받은 slug 를 `--only <slug> --default <slug>` 로 4단계부터 잇는다.
   - 프로젝트 CSS 경로를 모르면 사용자에게 묻는다. 사용자가 보기만 원했으면 slug 와 4단계 명령을 알리고 끝낸다.
5. 테마를 받지 않고 그만두면 `node <스킬>/scripts/gallery.mjs --stop <id>` 로 서버를 끝낸다. 출력에 `GALLERY_PICK slug=<slug>` 줄이 있으면 사용자가 끝내기 전에 이미 정한 것이다. 그 테마를 쓸지 사용자에게 묻는다.
   - 상태 폴더에 끝냄 요청을 쓰고 서버가 닫힌 것을 확인한다. 네트워크를 쓰지 않는다.
   - 이미 끝났거나 꺼져 있었으면 그렇다고 알리고 종료 0 이다. 없는 id 는 4 다.
   - 5 면 서버가 8초 안에 닫히지 않았다. 끝냈다고 말하지 않는다. 출력의 pid 와 남은 수명을 알린다.

| 런타임 | 띄우기 | 기다리기 |
|---|---|---|
| Claude Code | 바로 실행 | `--wait <id>` 를 백그라운드(`run_in_background`)로 돌린다. 기본 600초 기다린다. 3 으로 끝나면 다시 돌린다 |
| Codex | 처음부터 `sandbox_permissions: "require_escalated"` 로 승인 요청. 샌드박스 안에서 돌리면 OS 마다 다르다(아래 표). 종료 4 와 승인 요청 안내가 나오면 승인 요청으로 다시 돌린다. 승인을 못 받으면 `!` 를 붙인 같은 명령 줄을 사용자에게 보인다 | 사용자가 정했다고 말한 뒤 `--wait <id> --seconds 5` 를 돌린다. 3 이면 아직 고르지 않았다고 알린다 |

| OS | Codex 샌드박스 안에서 띄우면(0.165.0 실측) |
|---|---|
| Linux | 명령이 끝날 때 서버도 함께 꺼진다. 띄우지 않고 종료 4 |
| macOS | 포트 열기가 막힌다(EPERM). 종료 4 |
| Windows | 서버가 뜨고 명령이 끝나도 산다. elevated 방식이면 서버가 샌드박스 계정으로 돈다 |

- Codex 의 `--wait`, `--stop` 은 임시 폴더만 쓰므로 샌드박스 안에서 돈다. 임시 폴더 쓰기가 막혀 실패하면 승인 요청으로 다시 돌린다.
- Codex 는 세션을 닫으면 서버가 꺼질 수 있다. 다시 띄운다.
- 서버는 127.0.0.1 의 남는 포트에만 붙고, 주소에 무작위 토큰을 넣는다. Host, Origin, Content-Type 을 확인하고 목록에 있는 slug 만 받는다.
- 상태 폴더는 임시 폴더의 `banker-theme-gallery-<사용자>/<id>/` 다. 서버는 0.5초마다 그 안의 `beat` 파일을 새로 쓴다. 10초 넘게 멈추면 꺼진 것으로 본다.
- 하루 지난 상태 폴더는 다음 띄우기가 지운다.

| 종료 코드 | 뜻 |
|---|---|
| 0 | 됨 |
| 2 | 인자가 틀림(남은 테마 없음 포함) |
| 3 | `--wait` 가 기다린 시간 안에 고르지 않음 |
| 4 | 서버가 끝났거나 시작하지 못함(묶음 확인 실패 포함). 없는 id. 임시 폴더를 쓰지 못함 |
| 5 | `--stop` 뒤에도 서버가 닫히지 않음 |

## 경고

- 🔴 배선 스크립트를 `ready` 래퍼 없이 넣으면 고르개가 영원히 안 움직인다.
  - 이 스크립트는 자기가 배선할 마크업보다 먼저 돌 수 있다. `getElementById` 가 빈손이 된다.
  - `widget` 이 낸 배선 스크립트는 `readyState` 를 보고 즉시 또는 `DOMContentLoaded` 에서 부르는 래퍼로 감싸져 있다. 래퍼를 떼지 않는다.
  - head 스크립트는 DOM 을 안 보므로 `<head>` 에서 즉시 돈다. 배선 스크립트와 합치지 않는다.
- 🔴 `-on-surface` 가 붙은 변수는 `--bg` 위 규칙에 쓰지 않는다. 본문이 흐려진다.
- 🔴 `--target` 을 4.5 로 올리지 않는다. 74 테마의 색이 전부 평평해져 테마가 테마가 아니게 된다.
- 🔴 `--rule` 은 대비가 보장되지 않는다. 경계선만으로 정보를 전달하지 않는다.
  - 148 조합 중 122 조합이 `--bg` 대비 3.0 아래이고, 35 조합은 1.5 아래다.
  - `lamborghini/light` 은 `--rule` 과 `--bg` 가 같은 색이라 대비가 1.00 이다. 경계선이 안 보인다.
  - 누를 수 있는 것, 고른 것, 틀린 칸은 경계선 말고 글자색이나 배경색으로도 표시한다.
- `--no-correct` 는 대조군 전용이다. 프로젝트에 나가는 CSS 에 쓰지 않는다.

## 명령

실행 형식: `node <스킬>/scripts/themes.mjs <명령> [옵션]`

| 명령 | 내는 것 |
|---|---|
| `list` | `슬러그<탭>표시명` 한 줄에 하나. `--json` 이면 무리, 설명, 미리보기 |
| `css` | CSS 사용자 지정 속성. 라이트와 다크 |
| `json` | 보정된 팔레트를 JSON 으로 |
| `widget` | 엔진에서는 테마 고르개 HTML 과 스크립트 둘. 스킬 인자 `widget` 은 갤러리(갤러리 절), `widget --snippet` 이나 `widget --out` 만 이 출력 |
| `check` | 대비 감사. 하나라도 어긋나면 종료 코드 1 |

| 옵션 | 뜻 |
|---|---|
| `--design-md PATH` | DESIGN.md 를 읽어 테마를 더하거나 덮는다. 여러 번 줄 수 있고 뒤가 이김. DESIGN.md 가 없거나 색이 없으면 테마로 넣지 않고 표준오류에 `notice:` 줄로 알림(종료 0) |
| `--only SLUGS` | 쉼표로 가른 허용 목록. 기본은 전부. 없는 이름이 하나라도 있으면 그 이름을 대고 종료 2 |
| `--default SLUG` | `:root` 가 들 테마. 기본 `superhuman`. 없는 이름이면 종료 2. `--only` 에 걸러져 없으면 첫 슬러그를 쓰고 표준오류에 `notice:` 줄로 알림 |
| `--prefix STR` | 변수 13개와 `--shadow` 앞에 붙는 문자열. 영문, 숫자, `-`, `_` 만. 기본은 빈 문자열 |
| `--dark-via MODE` | `attr`(기본), `media`, `class`. `css` 와 `widget` 에 같은 값을 준다 |
| `--target N` | `-on-surface` 와 `accent` 의 목표 대비. 기본 3.0 |
| `--label-target N` | 버튼 글자 목표 대비. 기본 4.5. 4.58 을 넘기면 답 없는 조합이 생기고 `check` 가 그 자리를 보고함 |
| `--no-correct` | 보정 없이 원본 값을 냄. 대조군 전용 |
| `--out FILE` | 표준출력 대신 파일로. 있는 파일은 덮어씀. 그 파일 자체가 심볼릭 링크면 쓰지 않음(종료 2). 상위 폴더의 링크는 따라감 |
| `--json` | `check` 와 `list` 에서만. 기계가 읽는 감사 결과, 무리와 설명 |
| `--snippet` | `widget` 에서만. 출력은 `widget` 그대로. 스킬 인자에서 갤러리 대신 세 덩이를 고르는 표시 |
| `--no-open` | 갤러리에서만. 기본 브라우저를 열지 않고 주소만 낸다 |

| 종료 코드 | 뜻 |
|---|---|
| 0 | 정상 |
| 1 | `check` 가 어긋난 자리를 찾음 |
| 2 | 인자가 틀림(없는 슬러그와 허용 밖 접두사 포함). 파일을 읽거나 쓰지 못함(`--out` 이 심볼릭 링크 포함) |

`list --json` 은 아래 필드를 낸다. 설명과 미리보기는 CSS 로 나가는 값(보정 뒤)을 말하고, `--target`, `--no-correct` 를 따른다.

| 필드 | 뜻 |
|---|---|
| `groups` | 무리 목록. 빈 무리는 없음. 무리마다 `id`, `label`, `summary`, `count`, `slugs`(`list` 순서) |
| `themes` | 테마 목록. `list` 와 같은 순서 |
| `themes[].label` | 표시명. 다른 테마나 기타 낱말(`전부`, `더 보기`, `다른 무리`)과 겹치면(NFC 로 맞춘 소문자가 같으면) 겹치는 것마다 ` (슬러그)` 를 붙임. `--json` 없는 `list` 의 표시명은 그대로 |
| `themes[].group` | 그 테마의 무리 `id` |
| `themes[].description` | 라이트의 바탕 밝기, 강조색 이름, 본문 대비, 그리고 다크의 같은 셋 |
| `themes[].preview` | 라이트와 다크의 `bg`, `surface`, `ink`, `accent` 를 hex 로 적은 고정폭 블록. 코드 펜스로 감싸져 있음 |

무리는 기본 보정을 거친 라이트 강조색과 바탕으로 정한다. `--target`, `--no-correct` 를 주어도 무리는 그대로다.

| `id` | `label` | 기준 | 번들 개수 |
|---|---|---|---|
| `minimal` | 밝은 미니멀 | 강조색이 무채색(채널 차이 0.15 아래), 바탕 휘도 0.93 이상 | 18 |
| `mono` | 회색 모노톤 | 강조색이 무채색, 바탕 휘도 0.93 아래 | 14 |
| `warm` | 따뜻한 강조색 | 강조색 색조 75도 아래 또는 330도 이상 | 19 |
| `cool` | 차가운 강조색 | 강조색 색조 75도 이상 330도 아래 | 23 |

`check --json` 은 아래 필드를 낸다. 사람이 읽는 출력 대신 쓸 수 있다.

| 필드 | 뜻 |
|---|---|
| `themes` | 잰 테마 수 |
| `combos` | 잰 조합 수. 테마당 둘 |
| `checks` | 단언 수 |
| `corrected` | 보정을 켰는지 |
| `violations` | 어긋난 자리 수 |
| `bad` | 어긋난 자리 목록 |
| `detail` | 조합마다 `slug`, `mode`, `body`(본문 대비), `violations` |

선택자는 `--dark-via` 에 따라 갈린다. `:root` 는 언제나 먼저 나오고 기본 테마의 라이트와 다크를 든다.
JS 가 꺼졌거나, 저장된 이름이 목록 밖이거나, `<html>` 에 `data-theme` 이 없어도 화면이 읽히는 이유다.
테마 규칙은 같은 모드의 `:root` 규칙보다 특정성이 높아 이긴다.

| `--dark-via` | 라이트 | 다크 | `:root` 의 다크 |
|---|---|---|---|
| `attr` | `html[data-theme="<슬러그>"]` | `html[data-theme="<슬러그>"][data-mode="dark"]` | `:root[data-mode="dark"]` |
| `class` | `html[data-theme="<슬러그>"]` | `html[data-theme="<슬러그>"].dark` | `:root.dark` |
| `media` | `html[data-theme="<슬러그>"]` | `@media (prefers-color-scheme: dark){html[data-theme="<슬러그>"]{...}}` | `@media (prefers-color-scheme: dark){:root{...}}` |

## 변수

조합 하나가 13개를 낸다. 순서도 이대로다.

🔴 `-on-surface` 가 붙은 넷은 배경이 `--surface` 인 규칙에서만 쓴다. `--bg` 위 규칙이 이것을 쓰면 본문이 흐려진다.

| 변수 | 쓰는 자리 |
|---|---|
| `--bg` | 페이지 배경 |
| `--surface` | 카드, 상자, 패널 배경 |
| `--ink` | `--bg` 위 본문 글자 |
| `--dim` | `--bg` 위 보조 글자 |
| `--rule` | 구분선, 경계선 |
| `--accent` | `--bg` 위 링크, 강조, 버튼 경계 |
| `--warn` | `--bg` 위 경고, 위험 표시 |
| `--ink-on-surface` | `--surface` 위 본문 글자 |
| `--dim-on-surface` | `--surface` 위 보조 글자 |
| `--accent-on-surface` | `--surface` 위 강조, 버튼 배경 |
| `--warn-on-surface` | `--surface` 위 경고, 위험 버튼 |
| `--label-on-accent` | `--accent-on-surface` 를 배경으로 한 버튼 글자 |
| `--label-on-page-accent` | `--accent` 를 배경으로 한 버튼 글자 |

`--shadow` 는 테마가 아니라 모드의 성질이라 테마마다 넣지 않고 한 번만 낸다.

    html{--shadow:rgba(0,0,0,.08)}
    html[data-mode="dark"]{--shadow:rgba(0,0,0,.45)}

148 조합 중 `ink` 와 `dim` 값이 `-on-surface` 쪽과 실제로 갈라지는 것은 3 조합(값 넷)뿐이다. 나머지 145 조합은 두 변수가 같은 값이라 화면이 안 바뀐다.

## 확인

끝났다고 말하기 전에 둘 다 한다.

1. `check` 종료 코드.
   - `node <스킬>/scripts/themes.mjs check` 에 CSS 를 낼 때 준 `--only`, `--design-md`, `--target`, `--label-target` 을 같게 준다. `--out` 은 주지 않는다.
   - 0 이면 통과다. 1 이면 출력의 어긋난 자리를 사용자에게 보여 준다.
   - 2 이면 인자를 고쳐 다시 돌린다.
2. 실제 화면.
   - 브라우저로 페이지를 열고 테마를 바꿔 본다. 라이트와 다크를 둘 다 본다.
   - 이 세션에 브라우저 도구가 있거나 프로젝트에 브라우저 시험이 있으면 그것으로 본다. 없으면 이 명령을 쓴다. 이미 깔린 브라우저를 스스로 찾고 아무것도 내려받지 않는다.
     `node <스킬>/scripts/shot.mjs <주소나 html 파일> <나올 그림.png> --viewport 1280x800 --do "<JS>" --reload --do "<JS>"`
     - `--do` 와 `--reload` 는 준 차례로 한 브라우저에서 돌고, 값과 그림을 낸다. 그림은 열어서 본다. JS 안은 작은따옴표를 쓴다.
     - 고르기: `var p = document.getElementById('theme-pick'); p.value = '<슬러그>'; p.dispatchEvent(new Event('change')); document.documentElement.dataset.theme`
     - 모드 버튼: `document.getElementById('theme-mode').click(); document.documentElement.dataset.mode`
     - `--dark-via media` 의 다크는 `--dark` 를 준다.
     - 종료 3 이면 브라우저가 없거나 뜨지 않은 것이다. Codex 샌드박스에서는 같은 명령을 `sandbox_permissions: "require_escalated"` 로 다시 청한다.
   - 🔴 Windows 에서 `chrome.exe`, `msedge.exe` 를 직접 띄우지 않는다. 전체판 Chrome, Edge 는 새 프로필로 뜰 때마다 빈 암호 로그온을 시도해, 되풀이하면 사용자의 계정이 잠긴다.
   - 🔴 마크업에 속성이 있다는 것과 그 속성을 읽는 코드가 돌았다는 것은 다른 사실이다. JS 가 하는 일은 JS 를 돌려서 잰다.
   - 고르개로 테마를 고른 뒤 `document.documentElement.dataset.theme` 이 바뀌었는지 읽는다.
   - 다크는 고르개의 모드 버튼으로 본다. 고르개가 없으면 OS 다크 설정이나 브라우저 개발 도구의 색 구성 흉내로 본다.
   - 새로고침한 뒤 같은 테마가 첫 그림부터 나오는지 본다.
   - "브라우저가 없음" 은 `shot.mjs` 가 종료 3 을 냈을 때만 적는다. 첫 보고에도 뒤의 답에도 "`shot.mjs` 를 돌렸지만 종료 3: <그 오류 줄>. 실제 화면은 확인하지 못함" 으로 적는다. 돌려 본 것을 시도하지 못했다고 적지 않고, 통과로도 적지 않는다.

`check` 는 본문 대비(`--ink` 대 `--bg`)를 보고만 하고 판정하지 않는다.
