---
name: docs-setup
description: "`arch-diagram` 과 `pdf-vision-extract` 의 의존성(python-pptx, pymupdf, plantuml)을 설치. Python 환경을 감지하거나 고른 뒤 그 환경에 설치. 'docs-setup'/'문서 툴 설치'/'pptx 설치'/'pymupdf 설치'/'plantuml 설치' 또는 `/banker:setup` 시 사용."
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'echo \" >/dev/null; set -f; IFS=; exec sh $CLAUDE_PLUGIN_ROOT/hooks/with-node.sh reply-check.mjs setup-check. #\" | Out-Null; if (!(gcm node -ea 0)) { $env:Path += ";$env:ProgramFiles\nodejs;C:\nvm4w\nodejs" }; if (gcm node -ea 0) { node "$env:CLAUDE_PLUGIN_ROOT/hooks/run.cjs" "$env:CLAUDE_PLUGIN_ROOT/hooks/reply-check.mjs" setup-check. }'
          timeout: 10
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# docs-setup — 문서 생성 툴 설치 (python-pptx·pymupdf·plantuml)

arch-diagram(편집 가능 PPTX + PlantUML 렌더)과 pdf-vision-extract(PDF→PNG)가 쓰는 python/java 툴을
설치한다. **python 환경을 먼저 감지·선택**(질문 또는 자동)하고, system pip 의 sdist 빌드 실패(RHEL8
헤더 갭 등)를 피하려 **venv/conda 를 우선**한다. 설치는 **멱등**(이미 있으면 skip·검증만). 답변은 한글(기술 토큰 영문).

**런타임:** OS-레벨 설치라 **런타임 무관**(Claude Code·Codex 동일 동작). 선택 UI만 다르다 —
Claude=`AskUserQuestion`, Codex=후보 목록 제시 후 사용자 응답.

## 0. 감지 (먼저 — 추정 금지)
```bash
for t in python3 pip conda java dot; do command -v $t >/dev/null && echo "$t=yes" || echo "$t=no"; done
[ -f ~/bin/plantuml.jar ] && echo "plantuml.jar=yes" || echo "plantuml.jar=no"
[ -f /etc/os-release ] && . /etc/os-release && echo "distro=$ID ${VERSION_ID}"
(cd ~ && python3 -c "import pptx") 2>/dev/null && echo "python-pptx=yes" || echo "python-pptx=no"   # 홈에서: -c, -m, 표준 입력 스크립트는 지금 폴더의 모듈을 먼저 불러온다
(cd ~ && python3 -c "import fitz") 2>/dev/null && echo "pymupdf=yes" || echo "pymupdf=no"
# 후보 python 스캔 (⚠️ pymupdf/playwright 는 python 3.8+ 필요 — 3.6/3.7 은 휠 없음)
for v in 3.13 3.12 3.11 3.10 3.9 3.8; do command -v python$v >/dev/null && echo "python$v=$(python$v --version 2>&1)"; done
# Windows 의 Git Bash 에는 python3 이라는 이름이 없을 수 있어, 위의 no 대신 이 줄들로 봄
w() { v=$(cd ~ && PYTHON_MANAGER_AUTOMATIC_INSTALL=false "$@" -c "import sys; print(sys.version.split()[0]); import pptx, fitz; print('python-pptx, pymupdf 있음')" 2>/dev/null | tr '\r\n' '  '); [ -z "$v" ] || echo "$*: $v"; }
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) w ~/.venvs/banker-docs/Scripts/python.exe; w python; w py -3 ;; esac
find ~/.venvs ~/miniconda3/envs -maxdepth 3 -path '*/bin/python' 2>/dev/null
find /usr/bin -maxdepth 1 -name 'python3*' 2>/dev/null
conda env list 2>/dev/null
```

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 10초 안에 닿는지 먼저 본다. 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
bash "<S>/scripts/net-check.sh"
```

- `<S>` 는 이 SKILL.md 가 있는 폴더의 절대 경로다. 스크립트의 줄을 풀어서 직접 치지 않는다(겹친 `$(...)` 를 Claude Code 가 macOS 의 bash 3.2 에서 거절한다).
- `curl -sSI` 는 머리만 받는다(본문을 받지 않음). 닿지 못하면 종료 코드가 0 이 아니다(HTTP 상태와 관계없음). `확인하지 못함(curl 없음)` 은 오프라인이 아니다. Linux 에서는 2절의 스크립트가 curl 을 먼저 깔고 다시 본다. `curl` 은 `HTTPS_PROXY` 를 따른다. 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 Git Bash curl 도 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 폐지 확인이 실패하면 종료 60 이다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS curl 8.7.1, Rocky 8.10 curl 7.61.1 실측).
- PyPI 는 pip 이 쓰는 색인(`PIP_INDEX_URL`, `pip config list` 의 `install.index-url` 이나 `global.index-url`, 없으면 pypi.org)의 작은 쪽(`<색인>/pip/`)을 본다.
- `pip config get` 은 `PIP_CONFIG_FILE` 로 준 파일을 읽지 않아(pip 25.0 실측) `pip config list` 를 읽는다.
- Rocky 8 의 기본 pip(9.0.3, `pip3`)은 `config` 명령이 없고 `pip` 이름은 없다(Rocky 8.10 실측). 그래서 판 붙은 python(3.13, 3.12, 3.11)의 pip 도 차례로 본다.
- 홈 폴더에서 읽는다. `python3 -m pip` 는 지금 폴더를 import 경로 맨 앞에 두어, 지금 폴더에 있는 남의 저장소의 `pip/` 가 실행될 수 있다.
- 스크립트는 주소를 명령 인자가 아니라 표준 입력의 curl 설정(`-K -`)으로 넘긴다. 명령 인자는 같은 PC 의 다른 사용자가 `ps` 로 볼 수 있어, 경로나 질의에 든 토큰도 거기 싣지 않는다. 사용자 정보(`사용자:토큰@`)는 떼고 묻는다. 닿는지만 보므로 인증은 필요 없다(401 도 닿은 것이다). Windows 에서도 뗀 주소를 쓴다.
- Windows PowerShell 에서는 같은 주소를 `curl.exe --ssl-no-revoke -sSI -o NUL --connect-timeout 5 --max-time 10 <주소>` 로 보고 `$LASTEXITCODE` 가 0 인지 본다(PowerShell 5.1 의 `curl` 은 `Invoke-WebRequest` 별칭이다). `curl.exe` 는 Windows 시스템 프록시를 따르지 않고 `HTTPS_PROXY` 만 따른다. `--ssl-no-revoke` 는 폐지 목록 서버에 닿지 못하는 망에서 Schannel 의 폐지 확인 실패를 오프라인으로 읽지 않게 한다. 닿는지만 보고 받은 내용은 쓰지 않으므로 이 확인에만 준다. `curl.exe` 가 없으면 `$LASTEXITCODE` 에 앞 명령의 값이 남으므로 `Get-Command curl.exe -ErrorAction SilentlyContinue` 로 먼저 보고, 없으면 확인하지 못한 것으로 적는다.
- 사내 미러만 열린 망이면 확인 주소를 그 미러로 바꿔 본다.
- dnf 단계(graphviz, java, Pillow 빌드 헤더)는 자기 설정의 미러를 쓰므로 이 확인과 관계없이 시도하고, 실패하면 그 단계를 실패로 보고한다.
  - 패킷을 버리거나 답하지 않는 망에서 dnf 는 저장소마다 약 2분(SYN 을 버리는 망 실측 121초) 기다린 뒤 실패로 끝난다. 시간 제한은 관리자 설정을 따르므로 이 스킬이 바꾸지 않는다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 스크립트의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.

## 1. python 환경 선택 (질문 또는 자동)
- **자동(기본)**: 사용자가 python 을 고르지 않았으면 `--python` 을 붙이지 않고 2절을 그대로 부른다. 스크립트가 활성 conda 환경 > 기존 `~/.venvs/banker-docs` > 3.8 이상으로 만든 새 venv 차례로 고르고, python 이 없으면 깐다. 따로 깔지 않는다.
- **`--python <path>`**: 사용자가 준 인터프리터. venv 도 conda 환경도 아니면 거기에 깔지 않고, 그것으로 `~/.venvs/banker-docs` 를 만들어 거기에 깐다.
- **`--ask`**: 위 스캔 후보를 제시하고 사용자가 택함(Claude=`AskUserQuestion`, Codex=목록 제시). 고른 것을 `--python` 으로 준다.
- ⚠️ **system `python3` 가 3.6/3.7 이면 pymupdf/playwright 휠이 없어 실패**(실측: RHEL8 기본 `python3`=3.6 → `No matching distribution`/sdist 빌드 실패).

## 2. 설치 (Linux, macOS)
```bash
bash "<S>/scripts/unix-setup.sh"   # 사용자가 고른 python 이 있을 때만 끝에 --python <path>
```
- 없는 것만 한다: venv 와 최신 pip, python-pptx 와 pymupdf, java, graphviz, `~/bin/plantuml.jar`, 래퍼 `~/bin/plantuml`(dot 이 없으면 Smetana), PATH 줄(`path-line.sh`). 다시 돌리면 남은 것만 한다. 여기 든 것을 따로 치지 않는다.
- 명령마다 종료 코드를, 실패하면 오류의 마지막 줄까지 찍고, 한 일을 남긴다. 5절의 확인이 그것까지 넣어 보고할 글을 낸다. 종료 1 은 실패했거나 사용자가 할 것이 남았다는 뜻이다. 그때도 5절로 간다.
- 몇 분 동안 새 줄이 없을 수 있다. 도구의 제한 시간을 10분으로 두고 부른다. 앞에 `timeout` 을 붙이지 않는다(macOS 에 없는 명령).
- 홈 폴더와 시스템에 쓰므로 Codex 는 승인을 받아 sandbox 밖에서 돌린다.
- 비밀번호를 묻지 않는다. 권한이 없으면 사용자가 칠 명령을 내므로 그대로 전한다.
- Intel Mac 은 Homebrew 가 graphviz 묶음을 만들지 않아 깔지 않고 Smetana 로 쓴다. 소스 빌드는 40분을 넘겨도 끝나지 않았다(실측).
- Pillow 빌드가 헤더까지 깔고도 실패하면 conda 경로를 권한다: `conda create -y -n banker-docs python=3.11` 뒤 그 환경의 python 을 `--python` 으로 준다(가짜 성공 금지).

## 3. 설치 (Windows)
쓸 python 이 없으면 `setup-python` 의 설치 명령을 먼저 그대로 친다. venv 와 라이브러리를 깐 다음 스크립트를 돌린다. venv 의 python 은 `~/.venvs/banker-docs/Scripts/python.exe` 다. 사용자가 고른 python 이 있으면 첫 줄의 `python` 자리에 그 경로를 쓴다. 그것이 이미 venv 나 conda 환경일 때만 첫 줄을 빼고 `PY` 를 그 경로로 둔다. 그 밖의 python 에는 pip 으로 깔지 않는다.
```bash
(cd ~ && python -m venv ~/.venvs/banker-docs)
PY=~/.venvs/banker-docs/Scripts/python.exe
(cd ~ && "$PY" -m pip install -U pip)     # 최신 pip = wheel 우선(빌드 회피)
(cd ~ && "$PY" -m pip install -U python-pptx pymupdf)
```
- java, graphviz, plantuml 은 이 한 줄을 그대로 친다(PowerShell, Git Bash 같음). `<S>` 는 이 SKILL.md 가 있는 폴더의 절대 경로다(Claude Code 는 맨 위 "Base directory for this skill:" 줄).
```powershell
node "<S>/scripts/windows-setup.mjs"
```
  - 없는 것만 한다: java(winget `Microsoft.OpenJDK.21`), graphviz(winget `Graphviz.Graphviz`), `~/bin/plantuml.jar`, 래퍼 `~/bin/plantuml.cmd`(dot 이 없으면 Smetana), 사용자 PATH. 다시 돌리면 남은 것만 한다.
  - 명령마다 종료 코드를, 실패하면 오류의 마지막 줄까지 찍고, 한 일을 남긴다. 5절의 확인이 그것까지 넣어 보고할 글을 낸다. 종료 1 은 실패했거나 사용자가 할 것이 남았다는 뜻이다. 그때도 5절로 간다.
  - 두 winget 패키지는 Program Files 에 깔려 관리자 권한이 필요하다. `Graphviz.Graphviz` 에 `--scope user` 를 붙이면 "적용 가능한 설치 관리자를 찾을 수 없습니다" 로 실패한다(2026-12-28 실측). 권한이 없으면 스크립트가 사용자가 칠 명령을 낸다. 다른 깃발을 붙여 직접 치거나 JRE 압축본을 받아 풀어 대신하지 않는다.
  - Program Files 와 레지스트리에 쓰므로 Codex 는 승인을 받아 sandbox 밖에서 돌린다. 설치가 끝날 때까지 몇 분 동안 새 줄이 없을 수 있다.

## 4. 소비 스킬 연결
- **arch-diagram**: `build_pptx_template.py` 를 위 `$PY`(python-pptx)로 실행. PlantUML 은 `~/bin/plantuml`.
- **pdf-vision-extract**: pymupdf(`import fitz`)를 `$PY` 로 실행.
- 5절의 글에 나온 python 경로를 소비 스킬에 쓴다. 설치 python 과 소비 python 이 달라지면 `ModuleNotFoundError`.

## 5. 검증 (보고 의무)
설치 뒤의 첫 보고에도(이미 있어 깔지 않았어도, 설치가 실패했어도), "새 터미널에서 되나" 같은 뒤의 물음에도 아래 한 줄을 그때 다시 돌린다. 확인 명령을 따로 짓지 않는다. 아무것도 내려받지 않으므로 오프라인에서도 돌린다. 도구의 시간 제한을 600초로 준다.
```bash
bash "<S>/scripts/setup-check.sh"
```
Windows 는 이 줄이다(Git Bash 에서는 `powershell.exe` 부터). banker-docs 가 아닌 venv 나 conda 환경에 깔았을 때만 끝에 그 python 의 전체 경로를 붙인다.
```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/setup-check.ps1"
```
- 명령마다 셸을 새로 띄워 python 의 두 라이브러리, java, dot, plantuml 을 잰다. plantuml 은 종료 코드가 아니라 작은 컴포넌트 그림을 그려 보고 판정한다. 안 되는 것이 있어도 종료 0 이다. 만든 파일은 스스로 지운다.
- **`[보낼 글]` 과 `[보낼 글 끝]` 사이를 글자 그대로 답에 넣는다.** 판, 종료 코드, 까닭, 칠 명령, 설치 스크립트가 한 일을 줄이거나 고치지 않는다. 그 뒤의 `[다음 물음]` 줄은 에이전트가 따를 지시이니 답에 넣지 않는다. "안 되는 것" 의 명령을 이번에 쳤으면 위의 줄을 다시 돌려 새 글을 보낸다.
- 그 아래에 덧붙인다: 글에 없는 설치 명령(Windows 의 python, venv, pip 등)을 하나씩 명령, 종료 코드, 만든 폴더와 함께. 실패했으면 오류의 마지막 줄도 적는다. 다른 방법으로 성공했어도 실패한 명령을 뺀 채 적지 않는다. 물음에 답할 때는 물은 것만 덧붙인다.
- 덧붙이는 말도 첫 보고부터 한글로 쓴다(사용자가 다른 언어로 말했으면 그 언어). 글에 없는 것을 된다고 적지 않는다.
- PATH 를 고치는 명령은 글에 나온 줄만 준다. `setx PATH` 는 주지 않는다. 사용자의 PATH 를 덮거나 1024자에서 자른다.
- 스크립트가 `[보낼 글 끝]` 을 내지 못했으면(예: 정책이 `.ps1` 을 막음) 새 터미널에서 되는지는 "확인하지 못함" 이다. 그 오류와 종료 코드를 그대로 적는다.

## 함정
- **system pip 빌드 벽**: RHEL8 등에서 Pillow sdist 빌드 실패 → 최신 pip + venv 로 **wheel** 설치가 안전. 안 되면 dnf dev 헤더 or conda(정직 보고).
- **python 경로 혼선**: 설치 python 과 소비 스킬 python 이 다르면 `ModuleNotFoundError` → 선택한 `$PY` 명시·재사용.
- **plantuml java/dot 의존**: java 없으면 렌더 불가, dot 없이 jar 를 직접 부르면 컴포넌트류는 종료 0 인데 오류 글만 든 그림이 나옴(래퍼나 `-Playout=smetana` 로 부르면 됨) → 정직 안내. 종료 코드로 판정하지 않음.
- **PATH 미적용**: 붙인 줄은 새 셸에만 → 현재 셸엔 `PATH:` 줄에 나온 파일을 `source` 하거나 절대경로.

ARGUMENTS: [--python <path>] [--ask] (없으면 자동 감지 — 전용 venv 우선)
