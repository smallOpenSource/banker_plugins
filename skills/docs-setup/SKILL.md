---
name: docs-setup
description: "`arch-diagram` 과 `pdf-vision-extract` 의 의존성(python-pptx, pymupdf, plantuml)을 설치. Python 환경을 감지하거나 고른 뒤 그 환경에 설치. 'docs-setup'/'문서 툴 설치'/'pptx 설치'/'pymupdf 설치'/'plantuml 설치' 또는 `/banker:setup` 시 사용."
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
ls -d ~/.venvs/*/bin/python ~/miniconda3/envs/*/bin/python /usr/bin/python3* 2>/dev/null
conda env list 2>/dev/null
```

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 10초 안에 닿는지 먼저 본다. 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
# pip 이 읽는 설정 전부(PIP_CONFIG_FILE 포함)를 홈 폴더에서 읽는다. install 절이 global 절보다 앞선다
L=$( (cd ~ && { pip config list || pip3 config list || python3.13 -m pip config list || python3.12 -m pip config list || python3.11 -m pip config list || python3 -m pip config list; }) 2>/dev/null) || echo "pip 설정을 읽지 못함(pip 이 없거나 10 미만). 사내 미러를 쓰면 확인 주소를 그 미러로 바꿔 본다"
I="${PIP_INDEX_URL:-$(printf '%s\n' "$L" | sed -n "s/^install\.index-url='\(.*\)'$/\1/p")}"
I="${I:-$(printf '%s\n' "$L" | sed -n "s/^global\.index-url='\(.*\)'$/\1/p")}"
I=$(printf %s "${I:-https://pypi.org/simple}" | sed -E 's#^([A-Za-z][A-Za-z0-9+.-]*://)[^/]*@#\1#; s#/$##')   # 주소의 사용자 정보는 뗌
printf 'url = "%s"\n' "$I/pip/" | curl --ssl-no-revoke -K - -sSI -o /dev/null --connect-timeout 5 --max-time 10   # python-pptx, pymupdf
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://github.com   # plantuml.jar
```

- `curl -sSI` 는 머리만 받는다(본문을 받지 않음). 닿지 못하면 종료 코드가 0 이 아니다(HTTP 상태와 관계없음). `curl` 은 `HTTPS_PROXY` 를 따른다. 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 Git Bash curl 도 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 폐지 확인이 실패하면 종료 60 이다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS curl 8.7.1, Rocky 8.10 curl 7.61.1 실측).
- PyPI 는 pip 이 쓰는 색인(`PIP_INDEX_URL`, `pip config list` 의 `install.index-url` 이나 `global.index-url`, 없으면 pypi.org)의 작은 쪽(`<색인>/pip/`)을 본다.
- `pip config get` 은 `PIP_CONFIG_FILE` 로 준 파일을 읽지 않아(pip 25.0 실측) `pip config list` 를 읽는다.
- Rocky 8 의 기본 pip(9.0.3, `pip3`)은 `config` 명령이 없고 `pip` 이름은 없다(Rocky 8.10 실측). 그래서 판 붙은 python(3.13, 3.12, 3.11)의 pip 도 차례로 본다.
- 홈 폴더에서 읽는다. `python3 -m pip` 는 지금 폴더를 import 경로 맨 앞에 두어, 지금 폴더에 있는 남의 저장소의 `pip/` 가 실행될 수 있다.
- bash 블록은 주소를 명령 인자가 아니라 표준 입력의 curl 설정(`-K -`)으로 넘긴다. 명령 인자는 같은 PC 의 다른 사용자가 `ps` 로 볼 수 있어, 경로나 질의에 든 토큰도 거기 싣지 않는다. 사용자 정보(`사용자:토큰@`)는 떼고 묻는다. 닿는지만 보므로 인증은 필요 없다(401 도 닿은 것이다). Windows 에서도 뗀 주소를 쓴다.
- Windows PowerShell 에서는 같은 주소를 `curl.exe --ssl-no-revoke -sSI -o NUL --connect-timeout 5 --max-time 10 <주소>` 로 보고 `$LASTEXITCODE` 가 0 인지 본다(PowerShell 5.1 의 `curl` 은 `Invoke-WebRequest` 별칭이다). `curl.exe` 는 Windows 시스템 프록시를 따르지 않고 `HTTPS_PROXY` 만 따른다. `--ssl-no-revoke` 는 폐지 목록 서버에 닿지 못하는 망에서 Schannel 의 폐지 확인 실패를 오프라인으로 읽지 않게 한다. 닿는지만 보고 받은 내용은 쓰지 않으므로 이 확인에만 준다. `curl.exe` 가 없으면 `$LASTEXITCODE` 에 앞 명령의 값이 남으므로 `Get-Command curl.exe -ErrorAction SilentlyContinue` 로 먼저 보고, 없으면 확인하지 못한 것으로 적는다.
- 사내 미러만 열린 망이면 확인 주소를 그 미러로 바꿔 본다.
- dnf 단계(graphviz, java, Pillow 빌드 헤더)는 자기 설정의 미러를 쓰므로 이 확인과 관계없이 시도하고, 실패하면 그 단계를 실패로 보고한다.
  - 패킷을 버리거나 답하지 않는 망에서 dnf 는 저장소마다 약 2분(SYN 을 버리는 망 실측 121초) 기다린 뒤 실패로 끝난다. 시간 제한은 관리자 설정을 따르므로 이 스킬이 바꾸지 않는다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 블록의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.

## 1. python 환경 선택 (질문 또는 자동)
- **`--python <path>`**: 주어진 인터프리터 사용.
- **`--ask`**: 위 스캔 후보를 제시하고 사용자가 택함(Claude=`AskUserQuestion`, Codex=목록 제시).
- **자동(기본)**: **python 3.8+** 인터프리터로 전용 venv 를 만든다. ⚠️ **system `python3` 가 3.6/3.7 이면 pymupdf/playwright 휠이 없어 실패**(실측: RHEL8 기본 `python3`=3.6 → `No matching distribution`/sdist 빌드 실패) → 위 스캔의 `python3.12`/`python3.11` 등 최신을 우선. 우선순위 = 활성 conda 환경 > 기존 `~/.venvs/banker-docs` > **최신 python3.x 신규 venv**:
  ```bash
  PY_BASE="$(command -v python3.12 || command -v python3.11 || command -v python3)"   # 3.8+ 우선
  (cd ~ && "$PY_BASE" -m venv ~/.venvs/banker-docs)
  ~/.venvs/banker-docs/bin/pip install -U pip        # 최신 pip = wheel 우선(빌드 회피)
  PY=~/.venvs/banker-docs/bin/python
  ```
  Windows 는 venv 의 python 이 `~/.venvs/banker-docs/Scripts/python.exe` 다. 쓸 python 이 없으면 `setup-python` 의 설치 명령을 먼저 그대로 친다.
  conda 선호 시: `conda create -y -n banker-docs python=3.11 && PY=$(conda run -n banker-docs which python)`.

## 2. python 라이브러리 설치
```bash
(cd ~ && "$PY" -m pip install -U python-pptx pymupdf)     # 최신 pip 면 wheel 로 설치(빌드 없음)
```
- 그래도 빌드 실패(휠 부재·헤더 부재)면 **정직 보고**: root 면 `dnf install -y gcc zlib-devel libjpeg-turbo-devel`(Pillow 빌드용) 후 재시도, 아니면 conda 경로 권장(가짜 성공 금지).

## 3. plantuml (arch-diagram 의 PlantUML 렌더)
java 필요(`java -version`). plantuml.jar + 래퍼:
```bash
mkdir -p ~/bin
[ -f ~/bin/plantuml.jar ] || { curl -fsSL --connect-timeout 10 --speed-limit 1000 --speed-time 30 -o ~/bin/plantuml.jar.part \
  https://github.com/plantuml/plantuml/releases/latest/download/plantuml.jar && mv ~/bin/plantuml.jar.part ~/bin/plantuml.jar; }
cat > ~/bin/plantuml <<'EOF'
#!/bin/bash
for d in "$GRAPHVIZ_DOT" "$(command -v dot)" /opt/homebrew/bin/dot /opt/local/bin/dot /usr/local/bin/dot /usr/bin/dot; do
  [ -x "$d" ] && exec java -jar "$HOME/bin/plantuml.jar" "$@"
done
exec java -jar "$HOME/bin/plantuml.jar" -Playout=smetana "$@"   # dot 이 없으면 jar 에 든 Smetana 로 배치
EOF
chmod +x ~/bin/plantuml
case ":$PATH:" in *":$HOME/bin:"*) ;; *) grep -qsxF 'export PATH="$HOME/bin:$PATH"' ~/.bashrc || echo 'export PATH="$HOME/bin:$PATH"' >> ~/.bashrc ;; esac   # 다시 돌려도 한 줄
```
- 완성본만 `plantuml.jar` 이름을 얻는다. 받다가 끊겨 조각이 남았으면 따로 지운다: `rm -f ~/bin/plantuml.jar.part`. 위 블록에 묶으면 `codex exec` 가 전체를 거절한다. 지우기가 거절되면 그 경로만 보고한다.
- **graphviz(dot)**: PlantUML 의 컴포넌트류(component, class, state, usecase)가 요구. `dnf install -y graphviz`(root) / mac 은 아래 블록, Windows 는 그 아래 스크립트. 없으면 위 래퍼가 `-Playout=smetana` 로 그림(받을 것 없음. component, class, state, usecase 1.2026.6 실측). jar 를 이 옵션 없이 직접 부르면 종료 0 인데 그림 대신 `Dot executable does not exist` 글만 든 파일이 나옴(정직 안내).
```bash
# mac: 소스부터 빌드해야 하면 그 목록만 찍고 깔지 않음
brew install --dry-run graphviz 2>&1 | grep -A 99 'would build from source' || brew install graphviz
```
- 목록이 찍히면(Homebrew 가 묶음을 만들지 않는 Intel Mac) graphviz 를 깔지 않고 Smetana 로 쓴다. 빌드는 40분을 넘겨도 끝나지 않았다(실측). "dot 을 깔지 않음, 그림은 Smetana 로 나옴, dot 이 꼭 필요하면 직접 `brew install graphviz`(소스 빌드, 한 시간 넘을 수 있음)" 로 보고한다.
- **Windows** 는 위 두 블록 대신 이 한 줄을 그대로 친다(PowerShell, Git Bash 같음). `<S>` 는 이 SKILL.md 가 있는 폴더의 절대 경로다(Claude Code 는 맨 위 "Base directory for this skill:" 줄).
```powershell
node "<S>/scripts/windows-setup.mjs"
```
  - 없는 것만 한다: java(winget `Microsoft.OpenJDK.21`), graphviz(winget `Graphviz.Graphviz`), `~/bin/plantuml.jar`, 래퍼 `~/bin/plantuml.cmd`(dot 이 없으면 Smetana), 사용자 PATH. 다시 돌리면 남은 것만 한다.
  - 명령마다 종료 코드를, 실패하면 오류의 마지막 줄까지 찍고, 끝에 `보고에 그대로 옮길 줄:` 을 낸다. 종료 1 은 실패했거나 사용자가 할 것이 남았다는 뜻이다.
  - 두 winget 패키지는 Program Files 에 깔려 관리자 권한이 필요하다. `Graphviz.Graphviz` 에 `--scope user` 를 붙이면 "적용 가능한 설치 관리자를 찾을 수 없습니다" 로 실패한다(2026-12-28 실측). 권한이 없으면 스크립트가 사용자가 칠 명령을 낸다. 다른 깃발을 붙여 직접 치거나 JRE 압축본을 받아 풀어 대신하지 않는다.
  - Program Files 와 레지스트리에 쓰므로 Codex 는 승인을 받아 sandbox 밖에서 돌린다. 설치가 끝날 때까지 몇 분 동안 새 줄이 없을 수 있다.
- java 부재(Linux, macOS): `dnf install -y java-21-openjdk`(root) / `brew install openjdk`(Intel Mac 은 `brew install --cask temurin`) / 관리자 요청.

## 4. 소비 스킬 연결
- **arch-diagram**: `build_pptx_template.py` 를 위 `$PY`(python-pptx)로 실행. PlantUML 은 `~/bin/plantuml`.
- **pdf-vision-extract**: pymupdf(`import fitz`)를 `$PY` 로 실행.
- 선택한 인터프리터 경로를 **보고**하고, 소비 스킬 실행 시 그 python 을 쓰도록 안내(예: `~/.venvs/banker-docs/bin/python`). 설치 python 과 소비 python 이 달라지면 `ModuleNotFoundError`.

## 5. 검증 (보고 의무)
```bash
(cd ~ && "$PY" -c "import pptx, fitz; print('pptx', pptx.__version__, '| pymupdf OK')")
{ ~/bin/plantuml -version || java -jar ~/bin/plantuml.jar -version; } 2>/dev/null | head -1   # 아무것도 안 나오면 둘 다 실패
command -v dot >/dev/null && dot -V 2>&1 | head -1 || echo "graphviz(dot) 없음(~/bin/plantuml 은 Smetana 로 그림)"
```
Windows 는 새 터미널에서도 되는지 따로 본다:
```powershell
& {   # 레지스트리에서 다시 읽은 PATH 로만 실행해 봄(새 터미널과 같음). 끝나면 지금 셸의 PATH 로 되돌림
  $keep = $env:Path; Push-Location $HOME
  try {
    $env:Path = ('Machine', 'User' | ForEach-Object { [Environment]::GetEnvironmentVariable('Path', $_) }) -join ';'
    foreach ($c in 'python --version', 'java -version', 'dot -V', 'plantuml -version') { $o = @(cmd /c "$c 2>&1"); "새 터미널에서 ${c}: 종료 $LASTEXITCODE, $($o[0])" }
  } finally { $env:Path = $keep; Pop-Location }
}
```
"새 터미널에서 된다" 는 이 블록에서 종료 0 으로 판이 나온 것에만 적는다. 환경 스크립트를 읽거나 전체 경로를 써야만 되는 것은 그 명령과 함께 그렇다고 적는다.

보고에 빠뜨리지 않을 것:
- Windows 는 `보고에 그대로 옮길 줄:` 아래의 줄을 모두 그대로 옮긴다. 줄이거나 합치지 않는다.
- 그 밖에 친 설치 명령(python, venv, pip 등)은 하나씩 명령과 종료 코드를 적고, 실패했으면 오류의 마지막 줄도 적는다. 다른 방법으로 성공했어도 실패한 명령을 뺀 채 적지 않는다.
- 만들거나 바꾼 것(파일, 폴더, PATH, `~/.bashrc`)은 모두 경로와 함께 변경에 적는다.
- 시스템 `python3` 의 유무와 판은 설치가 끝난 뒤 `command -v python3 && python3 --version` 으로 다시 본 것만 적는다. dnf 의 `python3.11` 은 `python3` 이름도 등록할 수 있어 0절의 값과 달라진다.

4-field 보고: 변경(설치 항목·venv 경로·env 파일) / Evidence(위 출력) / 검증(import·-version OK) / Unknown(관리자 권한 라이브러리 미설치 등).

## 함정
- **system pip 빌드 벽**: RHEL8 등에서 Pillow sdist 빌드 실패 → 최신 pip + venv 로 **wheel** 설치가 안전. 안 되면 dnf dev 헤더 or conda(정직 보고).
- **python 경로 혼선**: 설치 python 과 소비 스킬 python 이 다르면 `ModuleNotFoundError` → 선택한 `$PY` 명시·재사용.
- **plantuml java/dot 의존**: java 없으면 렌더 불가, dot 없이 jar 를 직접 부르면 컴포넌트류는 종료 0 인데 오류 글만 든 그림이 나옴(래퍼나 `-Playout=smetana` 로 부르면 됨) → 정직 안내. 종료 코드로 판정하지 않음.
- **PATH 미적용**: `~/.bashrc` 는 새 셸에만 → 현재 셸엔 `source ~/.bashrc` 또는 절대경로.

ARGUMENTS: [--python <path>] [--ask] (없으면 자동 감지 — 전용 venv 우선)
