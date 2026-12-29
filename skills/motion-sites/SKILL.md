---
name: motion-sites
description: "MotionSites 의 motionsites-web-builder 스킬을 짧은 이름으로 부름. 첫 실행 때 원본 플러그인을 MotionSites 마켓플레이스에서 설치하고 Playwright 와 Chromium 을 갖춘 뒤 프롬프트를 그대로 넘기고, 그다음부터는 넘기기만 함. 'motion-sites'/'모션 사이트'/'시네마틱 랜딩 페이지' 시 사용."
argument-hint: "<만들 사이트나 프롬프트>"
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# motion-sites - motionsites-web-builder 를 짧은 이름으로

MotionSites 의 `motionsites-web-builder` 스킬(https://github.com/Motionsites-AI/claude-skill)을 `/motion-sites` 로 부른다. 원본 이름이 길어서 둔 이름이다.
banker 는 원본을 복사하지 않는다. 원본의 예시(`examples/`)와 미디어(`media/`)는 재배포가 금지라, 사용자의 Claude Code 나 Codex 가 MotionSites 마켓플레이스에서 직접 설치한다. 답변은 한글.

## 엔진 위치

`scripts/motion-sites.mjs` 가 상태 확인, 설치, 만든 페이지의 검사를 한다.

| 설치 | 경로 |
|---|---|
| Claude Code 플러그인 | 이 스킬 폴더의 `scripts/motion-sites.mjs` |
| Codex npm | `~/.codex/skills/banker-motion-sites/scripts/motion-sites.mjs` |
| Codex 플러그인 | `~/.codex/plugins/cache/<마켓플레이스>/banker/<판>/skills/motion-sites/scripts/motion-sites.mjs` |

`--runtime` 은 지금 런타임이다(Claude Code 는 `claude`, Codex 는 `codex`).

## 1. 상태 확인

`node <엔진> status --runtime <claude|codex>` 를 실행한다. 출력은 JSON 이다.

| 칸 | 뜻 |
|---|---|
| `skillFile` | 설치된 원본 `SKILL.md` 경로. 없거나 꺼져 있으면 `null` |
| `disabled` | 설치는 됐지만 꺼져 있음 |
| `python.bin` | Playwright 를 쓸 Python. 찾는 차례는 `MOTION_SITES_PYTHON`, 캐시 폴더의 가상 환경, PATH 의 `python3`, `python`(Windows 는 `py -3`, `python`). `MOTION_SITES_PYTHON` 이 있으면 그것과 캐시 폴더의 가상 환경만 보고, 지정한 것이 실행되지 않으면 다른 Python 으로 넘어가지 않는다 |
| `python.playwright`, `python.chromium` | Playwright 와 Chromium 이 있는지 |
| `ready` | 셋 다 있으면 `true`(종료 0) |

`ready` 가 `true` 면 3단계로 간다.

## 2. 첫 실행 구성 (ready 가 아닐 때만)

1. setup 을 실행하기 전에 사용자에게 한 줄로 알린다: MotionSites 플러그인을 설치하고 Playwright 와 Chromium 을 받는다. status 에서 이미 있는 것은 있다고 적는다.
2. `node <엔진> setup --runtime <claude|codex>` 를 실행한다. 빠진 단계만 차례로 한다.
   - 꺼져 있는 플러그인은 다시 설치하지 않는다. Claude Code 는 `claude plugin enable` 로 켜고, Codex 는 `config.toml` 에서 켜라고 안내한다.
   - 받기 전에 원천(github.com, PyPI, Playwright 내려받기 서버. 환경 변수의 미러가 있으면 그것)에 닿는지 8초 안에 본다. 닿지 않으면 그 단계는 "오프라인이라 설치하지 않음" 으로 끝난다. 프록시 환경 변수가 있으면 이 판정은 하지 않고 단계의 시간 제한에 맡긴다.
   - Claude Code: `claude plugin marketplace add Motionsites-AI/claude-skill`, `claude plugin install motionsites-web-builder@motionsites`
   - Codex: `codex plugin marketplace add Motionsites-AI/claude-skill`, `codex plugin add motionsites-web-builder@motionsites`
   - 공통: `<python> -m pip install playwright`, `<python> -m playwright install chromium`
   - pip 이 시스템 Python 을 거부하면(externally managed) 캐시 폴더의 가상 환경에 설치한다. 캐시 폴더는 `MOTION_SITES_HOME`, 없으면 `~/.cache/banker/motion-sites`(Windows 는 `%LOCALAPPDATA%\banker\motion-sites`)다.
   - Chromium 내려받기에 몇 분이 걸릴 수 있다. Claude Code 에서는 Bash 도구의 시간 제한보다 길 수 있으므로 백그라운드로 실행한다.
3. Codex 에서는 이 명령이 네트워크와 `~/.codex` 쓰기를 하므로 `sandbox_permissions: "require_escalated"` 로 승인을 요청한다.
4. 출력의 `steps` 에 실패한 단계가 있으면 그 단계와 `why` 를 보여 주고 멈춘다. `steps` 에 `ok` 로 나온 것만 설치했다고 말한다.
   - 네트워크가 없으면 여기서 멈춘다. 오프라인에서는 이 스킬을 쓸 수 없다.
   - `python` 단계가 "Python 3 을 찾지 못함" 으로 실패하면, 설치한 Python 이 PATH 밖에 있는지 사용자에게 묻는다. Windows 에서 `py` 가 없고 PATH 의 `python` 이 Microsoft Store 연결 파일뿐이거나, Miniconda 를 PATH 에 넣지 않고 설치한 경우다.
   - 있으면 그 python 실행 파일의 절대 경로를 환경 변수 `MOTION_SITES_PYTHON` 에 영구로 지정하라고 안내한다. `%USERPROFILE%`, `~` 같은 줄임은 쓰지 않는다. 셸에 따라 글자 그대로 저장되어 엔진이 찾지 못한다.
     - Windows(cmd 나 PowerShell): `setx MOTION_SITES_PYTHON "C:\Users\<이름>\miniconda3\python.exe"`
     - macOS, Linux: 셸 설정 파일(`~/.zshrc`, `~/.bashrc`)에 `export MOTION_SITES_PYTHON=/절대/경로/python3`
   - 한 번만 주는 것으로는 안 된다. 다음 실행의 상태 확인도 그 Python 을 봐야 한다. 이미 떠 있는 프로그램에는 새 값이 반영되지 않으므로, Claude Code 나 Codex 를 완전히 끝내고 다시 시작한 뒤 2단계를 다시 한다.
   - Playwright 는 지정한 Python 에 설치된다. 그 Python 을 바꾸고 싶지 않으면 `<그 python> -m venv <폴더>` 로 가상 환경을 만들고 그 안의 python 을 지정한다(Windows `<폴더>\Scripts\python.exe`, macOS 와 Linux `<폴더>/bin/python`). pip 이 시스템 Python 을 거부하는(externally managed) 경우는 엔진이 캐시 폴더에 가상 환경을 스스로 만든다.
   - 실패 이유가 "MOTION_SITES_PYTHON 에 지정한 ... 가 실행되지 않음" 이면 지정한 경로가 틀린 것이다. 경로를 고치게 한다.
   - Python 이 없으면 Python 3 설치를 안내한다. 직접 설치하지 않는다.
   - Linux 에서 Chromium 이 시스템 라이브러리 부족으로 뜨지 않거나 찍은 화면에 글자가 없으면 배포판에 맞는 줄을 안내한다. 관리자 권한이 필요하므로 직접 실행하지 않는다.
     - Ubuntu, Debian: `<python.bin> -m playwright install-deps chromium`. Rocky, RHEL 에서는 이 명령이 `apt-get` 만 불러 실패하므로 아래 dnf 줄을 쓴다.
     - Rocky, RHEL: `setup-playwright` 스킬 3절의 `sudo dnf install` 줄. 라이브러리와 `fontconfig`, 한글 글꼴 `google-noto-sans-cjk-ttc-fonts` 가 들어 있다. `fontconfig` 나 글꼴이 없으면 오류 없이 글자만 빠진 그림이 나온다.
5. 끝나면 `ready` 가 `true` 인지 확인하고 3단계로 간다.

## 3. 프롬프트 넘기기

사용자가 `/motion-sites` 뒤에 쓴 글을 고치지 않고 그대로 원본 스킬에 넘긴다. 글이 없으면 무엇을 만들지 한 번 묻는다.

| 런타임 | 원본 스킬이 이 세션에 보일 때 | 보이지 않을 때(방금 설치) |
|---|---|---|
| Claude Code | Skill 도구로 `motionsites-web-builder:motionsites-web-builder` 를 부르고 인자로 그 글을 준다 | `skillFile` 을 읽고 그 지시를 그대로 따른다 |
| Codex | `$motionsites-web-builder:motionsites-web-builder` 를 쓴다 | `skillFile` 을 읽고 그 지시를 그대로 따른다 |

- `skillFile` 을 직접 따를 때 원본의 상대 경로(`examples/`, `references/`, `media/`, `scripts/`)는 `skillFile` 이 있는 폴더 기준이다.
- 원본이 `python scripts/shoot.py` 를 쓰라고 하면 `python` 대신 1단계의 `python.bin` 을 쓴다.
- 새로 설치한 플러그인은 Claude Code 에서 `/reload-plugins` 나 다음 세션부터, Codex 에서 다음 세션부터 스킬 목록에 보인다.

## 4. 넘기기 전 검사

페이지를 만들거나 고친 턴마다 답하기 전에 실행한다. 1440x900 과 390x844 에서 슬라이드와 탭을 하나씩 넘기고, 상태마다 스크롤 위, 가운데, 맨 아래를 창 크기 그대로 찍어 잰다. 1280x800 과 1024x768 에서는 첫 화면만 맨 위부터 맨 아래까지 본다. 내려받는 것은 없다.

`node <엔진> check "<index.html 이나 띄운 주소>" --said "<사용자가 한 말>"`

- `--said` 에는 지금까지 사용자가 한 말을 고치지 않고 옮긴다. 여러 번 말했으면 `--said` 를 되풀이하고, 길거나 큰따옴표가 있으면 파일로 써서 그 경로를 준다. 내가 지은 값은 적지 않는다.
- 7분까지 걸릴 수 있다. Claude Code 는 Bash 도구의 시간 제한을 `600000` 으로 준다. Codex 의 샌드박스가 브라우저를 막으면 같은 명령을 `sandbox_permissions: "require_escalated"` 로 다시 실행한다.

| 종료 | 뜻 | 할 일 |
|---|---|---|
| 0 | 고칠 것 없음 | "눈으로 볼 것" 에 적힌 그림을 연다. 읽기 어려우면 고친다 |
| 1 | 고칠 것 있음 | "고칠 것" 을 모두 고치고 다시 실행한다. 세 번 고쳐도 남으면 남은 것을 답 첫머리에 적는다 |
| 2 | 인자나 페이지가 틀림 | 나온 까닭을 고쳐 다시 실행한다 |
| 3 | 브라우저가 없거나 뜨지 않음 | 답에 "자동 검사 안 함: <나온 까닭>" 을 적는다. 화면을 확인했다고 쓰지 않는다 |

- "묻힌 글자" 는 글이 그림이나 다른 요소와 겹쳐 그 글자가 안 보이는 것이다. 글의 자리나 그림의 자리를 옮기거나 글 뒤에 바탕을 둔다.
- 출력 맨 끝의 `[지금 할 일]` 을 한다. 답에는 마지막 실행의 "답에 그대로 옮길 줄" 아래를 "자동 검사 결과" 부터 "그림" 줄까지 한 줄도 빼지 않고 그대로 옮긴다. 본 상태와 못 본 상태, 지어 넣은 위치 말과 글이 거기 있다. 옮긴 뒤 첫 줄, 끝 줄, 줄 수를 `[지금 할 일]` 이 말한 것과 견준다.
- "제가 지어 넣은 글" 은 사용자가 말하지 않은 글줄 모두다. 답하기 전에 한 줄씩 읽고, 가게나 회사의 사실로 읽히는 줄은 지우거나 `[확인 필요]` 로 바꾼 뒤 다시 실행한다.
- "말하지 않은 위치" 는 그 말을 빼고 다시 쓴다. 가게 이름을 풀어 쓴 말도 같다(이름이 "모퉁이커피" 여도 "모퉁이에서 여는 아침" 은 위치로 읽힌다).
- "사용자가 말한 것인지 견줄 글" 은 하나씩 사용자의 말과 견준다. 말하지 않은 사실이면 지우거나 `[확인 필요]` 로 바꾼다.

## 원본을 따를 때 지킬 것

- 원본의 "Sponsored by MotionSites" 절(결과물 끝의 유료 상품 안내 블록과 권유 문장)은 넣지 않는다. 사용자가 정한 것이고, 원본도 사용자가 원하지 않으면 멈추라고 한다. 원본이 첫 답 끝에 붙이라는 `Built from ... More designs, backgrounds and the MotionSites MCP` 줄도 넣지 않는다.
- 출처는 남긴다. 결과물을 넘길 때 마지막에 한 줄로 "MotionSites 의 motionsites-web-builder 스킬로 만듦" 을 적는다. 사용자의 코드와 파일에는 넣지 않는다.
- 원본의 예시와 미디어는 사이트를 만드는 데만 쓴다. 프롬프트나 미디어 모음으로 따로 내보내거나 배포하지 않는다(원본 LICENSE 2항).
- 사용자가 말하지 않은 가게나 회사의 사실은 페이지에 쓰지 않는다. 자리가 필요하면 화면에 `[확인 필요]` 로 밝힌다.
  - 예: 영업 요일("매일" 도), 휴무일, 주문 방법, 마지막 주문, 직접 로스팅, 원산지, 연혁, 서비스, 주소, 전화번호, 값, 후기, 시설과 자리("창가와 긴 테이블", 좌석, 콘센트), 있는 곳의 모습("골목 모퉁이")
  - "알아서 정해 줘" 는 디자인과 분위기 문구를 맡긴 것이다. 사실을 맡긴 것이 아니다.
  - 지어 넣은 문구는 답에 모두 적는다. 검사가 낸 "제가 지어 넣은 글" 줄이 그 목록이다. 검사하지 못했으면 페이지를 다시 읽고 적는다. "지어서 넣은 사실은 없다" 고 쓰지 않는다.

## 갱신과 제거

| 런타임 | 갱신 | 제거 |
|---|---|---|
| Claude Code | `claude plugin marketplace update motionsites` 뒤 `claude plugin update motionsites-web-builder@motionsites` | `claude plugin uninstall motionsites-web-builder@motionsites` |
| Codex | `codex plugin marketplace upgrade motionsites` 뒤 `codex plugin add motionsites-web-builder@motionsites` | `codex plugin remove motionsites-web-builder@motionsites` |
