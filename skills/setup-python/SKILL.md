---
name: setup-python
description: "Python 3.11 이상과 pipx, uv 를 설치. OS별 PEP 668 제약과 RHEL8 의 기본 3.6 을 피해 감. 라이브러리(python-pptx, pymupdf)는 `docs-setup` 이 맡고 이 스킬은 런타임만 설치. 'setup-python'/'Python 설치'/'pipx 설치'/'uv 설치' 또는 `/banker:setup` 시 사용."
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'echo \" >/dev/null; set -f; IFS=; exec sh $CLAUDE_PLUGIN_ROOT/hooks/with-node.sh reply-check.mjs setup-check. #\" | Out-Null; if (!(gcm node -ea 0)) { $env:Path += ";$env:ProgramFiles\nodejs;C:\nvm4w\nodejs" }; if (gcm node -ea 0) { node "$env:CLAUDE_PLUGIN_ROOT/hooks/run.cjs" "$env:CLAUDE_PLUGIN_ROOT/hooks/reply-check.mjs" setup-check. }'
          timeout: 10
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# setup-python: Python 3.11+ 런타임 + pipx·uv 설치

Claude Code·Codex 양쪽의 python 기반 도구가 딛고 서는 **인터프리터 런타임**과 `pipx`·`uv`를 설치한다.
**경계**: 이 스킬은 런타임 자체만 다룬다. python-pptx·pymupdf 같은 문서 라이브러리는 `docs-setup`이 이 런타임 위에서 담당(별도 venv). 3.11 이상의 Python, `pipx`, `uv` 가운데 이미 도는 것은 다시 깔지 않고 모자란 것만 깐다(0절의 판정). 답변은 한글(명령·경로는 영문).

## 런타임 배선
- **Claude Code**: `docs-setup`(python-pptx·pymupdf) 및 `serena`·`mcp-server-git`·`mcp-server-fetch` 등 `uvx` 기반 MCP가 이 위에서 동작. 전부 python 3.8+ 요구.
- **Codex/OMX**: `basedpyright`·`ruff`(pipx 격리 설치), `lsp-mcp`(`pipx install --editable`)가 python 3.8+ 요구.
- 즉 이 스킬이 먼저 실행되어야 `docs-setup`이나 LSP 설치 스킬이 "어떤 python을 쓸지" 고민 없이 최신 버전을 찾을 수 있다.

## 0. 감지 (먼저, 추정 금지)
```bash
[ -f /etc/os-release ] && . /etc/os-release && echo "distro=$ID ${VERSION_ID}"
P=$(command -v python3); V=$(python3 --version 2>&1) && V="$V, $P" || V="없음${P:+(자리는 있으나 실행되지 않음: $P. WindowsApps 의 것이면 스토어 스텁)}"
echo "답에 그대로 옮길 줄: 설치 전 python3: $V"
OLD=$PATH; PATH="$PATH:$HOME/.local/bin"; PY=; NO=   # 새 터미널에서만 PATH 에 드는 자리도 봄
for c in python3.11 python3.12 python3.13 python3.14 python3; do
  v=$("$c" --version 2>&1) || continue
  case "$v" in "Python 3."1[1-9]* | "Python 3."[2-9][0-9]*) PY="${PY:+$PY, }${v#Python } ($(command -v "$c"))" ;; esac
done
tool() { v=$("${1}" --version 2>/dev/null) || return; v=${v#"${1} "}; printf %s "${v%% *} ($(command -v "${1}"))"; }
X=$(tool pipx); U=$(tool uv)
[ -n "$PY" ] || NO="$NO Python"; [ -n "$X" ] || NO="$NO pipx"; [ -n "$U" ] || NO="$NO uv"
case "$PY $X $U" in *"($HOME/.local/bin/"*) case ":$OLD:" in *":$HOME/.local/bin:"*) ;; *) NO="$NO PATH" ;; esac ;; esac   # 있으나 이 세션의 PATH 에 없음
S="Python ${PY:-없음}, pipx ${X:-없음}, uv ${U:-없음}"
if [ -z "$NO" ]; then echo "판정: 이미 있음 - 아무것도 깔지 않고 rc 파일도 바꾸지 않음. $S"; else echo "판정: 설치 필요 - 모자란 것만:$NO. $S"; fi
```
```powershell
$PSVersionTable.PSVersion
$p = @(Get-Command python3 -CommandType Application -ErrorAction SilentlyContinue)[0].Source; $v = if ($p) { cmd /c 'python3 --version 2>&1' }
"답에 그대로 옮길 줄: 설치 전 python3: $(if (-not $p) { '없음' } elseif ($LASTEXITCODE -eq 0) { "$v, $p" } elseif ($p -like '*\WindowsApps\*') { "없음(스토어 스텁 $p)" } else { "실행되지 않음(종료 $LASTEXITCODE, $p)" })"
$env:PYTHON_MANAGER_AUTOMATIC_INSTALL = 'false'   # py 가 없는 판을 내려받지 않게
$py = @(foreach ($c in 'py -3.11', 'py -3.12', 'py -3.13', 'py -3.14', 'python', 'python3') {
  $a = @(-split $c); $rest = @($a | Select-Object -Skip 1)
  if ((Get-Command $a[0] -ErrorAction SilentlyContinue) -and "$(& $a[0] @rest --version 2>&1)" -match '^Python (3\.(\d+)\S*)' -and [int]$Matches[2] -ge 11) { "$($Matches[1]) ($c)" }
})
function Find-Tool($n) {
  foreach ($c in $n, "$HOME\.local\bin\$n.exe") {
    if ((Get-Command $c -ErrorAction SilentlyContinue) -and "$(& $c --version 2>$null)" -match '\d+(\.\d+)+') { return "$($Matches[0]) ($((Get-Command $c).Source))" }
  }
}
$x = Find-Tool pipx; $u = Find-Tool uv
$no = @(if (-not $py) { 'Python' }; if (-not $x) { 'pipx' }; if (-not $u) { 'uv' })
$s = "Python $(if ($py) { $py -join ', ' } else { '없음' }), pipx $(if ($x) { $x } else { '없음' }), uv $(if ($u) { $u } else { '없음' })"
if ($no) { "판정: 설치 필요 - 모자란 것만: $($no -join ' '). $s" } else { "판정: 이미 있음 - 아무것도 깔지 않고 rc 파일도 바꾸지 않음. $s" }
```
- **`판정: 이미 있음` 이면 깔지 않고 바로 검증 절의 한 줄을 돌려 그 글을 보낸다.** 3.11 이 없고 3.12 나 3.13 이 있어도 같다. rc 파일과 기본 `python3` 을 바꾸지 않고 네트워크 확인도 하지 않는다. 판정 줄의 판과 자리도 적고 변경은 "없음" 으로 적는다.
  - 사용자가 `--version` 을 주었거나 새로 깔라고 분명히 말한 때만 아래로 간다. `/banker:setup` 의 목록에서 이 항목을 고른 것은 그런 말이 아니다.
- `판정: 설치 필요` 면 `모자란 것만:` 뒤에 적힌 것만 한다. 있는 것은 다시 받지 않는다.
  - `Python`: 1~5절. 이것이 없으면 1~5절을 건너뛴다.
  - `pipx`, `uv`: "pipx·uv 공통 설치". 둘 다 없으면 그 절도 건너뛴다.
  - `PATH` 만: 깐 것이 `~/.local/bin` 에 있으나 이 세션의 PATH 에 없다. 검증 절을 먼저 돌려 새 터미널에서 되면 바꾸지 않고 끝낸다. 안 되면 공통 설치의 bash 블록을 돌린다(있는 것은 받지 않고 rc 에 PATH 만 적음).

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 10초 안에 닿는지 먼저 본다. 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
# pip 이 읽는 설정 전부(PIP_CONFIG_FILE 포함)를 홈 폴더에서 읽는다. install 절이 global 절보다 앞선다
L=$( (cd ~ && { pip config list || pip3 config list || python3.13 -m pip config list || python3.12 -m pip config list || python3.11 -m pip config list || python3 -m pip config list; }) 2>/dev/null) || echo "pip 설정을 읽지 못함(pip 이 없거나 10 미만). 사내 미러를 쓰면 확인 주소를 그 미러로 바꿔 본다"
I="${PIP_INDEX_URL:-$(printf '%s\n' "$L" | sed -n "s/^install\.index-url='\(.*\)'$/\1/p")}"
I="${I:-$(printf '%s\n' "$L" | sed -n "s/^global\.index-url='\(.*\)'$/\1/p")}"
I=$(printf %s "${I:-https://pypi.org/simple}" | sed -E 's#^([A-Za-z][A-Za-z0-9+.-]*://)[^/]*@#\1#; s#/$##')   # 주소의 사용자 정보는 뗌
printf 'url = "%s"\n' "$I/pip/" | curl --ssl-no-revoke -K - -sSI -o /dev/null --connect-timeout 5 --max-time 10   # pipx, uv 패키지(PyPI)
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://astral.sh   # uv 설치 스크립트
```

- `curl -sSI` 는 머리만 받는다(본문을 받지 않음). 닿지 못하면 종료 코드가 0 이 아니다(HTTP 상태와 관계없음). 종료 127 은 `curl` 이 없는 것이라 오프라인이 아니다. OS 꾸러미 관리자로 깔고 다시 보거나, 깔 수 없으면 "curl 이 없어 확인하지 못함" 으로 적는다. `curl` 은 `HTTPS_PROXY` 를 따른다. 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 Git Bash curl 도 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 폐지 확인이 실패하면 종료 60 이다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS curl 8.7.1, Rocky 8.10 curl 7.61.1 실측).
- PyPI 는 pip 이 쓰는 색인(`PIP_INDEX_URL`, `pip config list` 의 `install.index-url` 이나 `global.index-url`, 없으면 pypi.org)의 작은 쪽(`<색인>/pip/`)을 본다.
- `pip config get` 은 `PIP_CONFIG_FILE` 로 준 파일을 읽지 않아(pip 25.0 실측) `pip config list` 를 읽는다.
- Rocky 8 의 기본 pip(9.0.3, `pip3`)은 `config` 명령이 없고 `pip` 이름은 없다(Rocky 8.10 실측). 그래서 판 붙은 python(3.13, 3.12, 3.11)의 pip 도 차례로 본다.
- 홈 폴더에서 읽는다. `python3 -m pip` 는 지금 폴더를 import 경로 맨 앞에 두어, 지금 폴더에 있는 남의 저장소의 `pip/` 가 실행될 수 있다.
- bash 블록은 주소를 명령 인자가 아니라 표준 입력의 curl 설정(`-K -`)으로 넘긴다. 명령 인자는 같은 PC 의 다른 사용자가 `ps` 로 볼 수 있어, 경로나 질의에 든 토큰도 거기 싣지 않는다. 사용자 정보(`사용자:토큰@`)는 떼고 묻는다. 닿는지만 보므로 인증은 필요 없다(401 도 닿은 것이다). Windows 에서도 뗀 주소를 쓴다.
- Windows PowerShell 에서는 같은 주소를 `curl.exe --ssl-no-revoke -sSI -o NUL --connect-timeout 5 --max-time 10 <주소>` 로 보고 `$LASTEXITCODE` 가 0 인지 본다(PowerShell 5.1 의 `curl` 은 `Invoke-WebRequest` 별칭이다). `curl.exe` 는 Windows 시스템 프록시를 따르지 않고 `HTTPS_PROXY` 만 따른다. `--ssl-no-revoke` 는 폐지 목록 서버에 닿지 못하는 망에서 Schannel 의 폐지 확인 실패를 오프라인으로 읽지 않게 한다. 닿는지만 보고 받은 내용은 쓰지 않으므로 이 확인에만 준다. `curl.exe` 가 없으면 `$LASTEXITCODE` 에 앞 명령의 값이 남으므로 `Get-Command curl.exe -ErrorAction SilentlyContinue` 로 먼저 보고, 없으면 확인하지 못한 것으로 적는다.
- 사내 미러만 열린 망이면 확인 주소를 그 미러로 바꿔 본다.
- OS 패키지 관리자(dnf, apt, brew, winget)의 단계는 자기 설정의 미러를 쓰므로 이 확인과 관계없이 시도하고, 실패하면 그 단계를 실패로 보고한다.
  - 패킷을 버리거나 답하지 않는 망에서 dnf 는 저장소마다 약 2분(SYN 을 버리는 망 실측 121초), apt 는 원천마다 약 4분(답하지 않는 원천 실측 247초) 기다린 뒤 실패로 끝난다. 시간 제한은 관리자 설정을 따르므로 이 스킬이 바꾸지 않는다.
  - `apt-get update` 는 받지 못해도 종료 0 이다. 출력의 `W: Failed to fetch` 가 있으면 그 단계를 실패로 보고한다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 블록의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.

## sudo 를 쓸 수 없을 때 (Linux)

`sudo -n true` 가 실패하면 에이전트는 암호를 넣을 수 없다. 아래 1~3절의 `sudo` 줄과 공통 설치의 pipx 줄 대신 uv 로 사용자 폴더에 설치한다.
```bash
. "<S>/scripts/rc-lines.sh"; rc_save   # 아래 설치가 스스로 고치는 셸 설정 파일을 앞뒤로 견줌
export PATH="$HOME/.local/bin:$PATH"
command -v uv >/dev/null || {
  T=$(mktemp -d); echo "임시 폴더: $T"
  curl -LsSf --connect-timeout 10 --max-time 120 -o "$T/uv-install.sh" https://astral.sh/uv/install.sh && sh "$T/uv-install.sh"
}
(cd ~ && uv python install 3.11)                      # 0절이 `Python` 을 모자란 것으로 적었을 때만
(cd ~ && uv tool install pipx --python '>=3.11')      # 0절이 `pipx` 를 모자란 것으로 적었을 때만
(cd ~ && uv python find '>=3.11')                     # 쓸 python 의 경로
rc_added
```
- 찍힌 임시 폴더는 결과를 본 뒤(실패했어도) 따로 지운다: `rm -rf "<찍힌 경로>"`. 설치와 한 명령에 묶으면 `codex exec` 가 전체를 거절한다. 지우기가 거절되면 설치는 그대로 두고 그 경로만 보고한다.
- PATH 는 공통 설치의 rc 블록으로 남긴다.
- 시스템에 설치하려면 사용자가 해당 절의 `sudo` 명령을 직접 실행해야 한다고 보고에 적는다.

## 1. Rocky Linux 8
```bash
sudo dnf install -y python3.11 python3.11-pip
python3.11 --version
(cd ~ && python3.11 -m pip --version)
command -v python3 >/dev/null && echo "python3(default)=$(python3 --version 2>&1)" || echo "python3=미설치"   # 꾸러미가 python3 를 새로 등록했을 수 있음
```
- `python311` 이라는 dnf 모듈은 없다(모듈은 3.9 까지). `python3.11` 만 깔면 pip 이 없어 아래 pipx 줄이 `No module named pip` 로 멈춘다(빈 Rocky 8 컨테이너 실측).
- ⚠️ **`python36` 이 깔린 RHEL8 의 `python3` 는 3.6.** `pymupdf`/`playwright` 등은 3.8+ 휠만 배포하므로 3.6/3.7에선 설치 자체가 실패한다(sdist 빌드 시도 → 헤더 부재로 재실패).
- 0단계가 `설치 전 python3: 없음` 이었으면 3.6 은 없다(빈 컨테이너 등). `python3.11` 꾸러미가 `python3` 이름을 alternatives 에 스스로 등록하므로, 그때는 설치 뒤 `python3` 가 3.11 이다.
- `python36` 이 있을 때 시스템 기본 `python3`를 3.11로 바꾸는 것은 **선택**이며 위험을 감수할 때만:
  ```bash
  # sudo alternatives --set python3 /usr/bin/python3.11
  ```
  실행하지 않아도 무방하다. `docs-setup` 등 소비 스킬은 `python3.11`처럼 버전 명시 커맨드를 직접 탐지해 쓰므로 시스템 기본을 바꿀 필요가 없다.

## 2. Ubuntu 20.04~24.04
```bash
. /etc/os-release
if [ "${VERSION_ID}" = "20.04" ] || [ "${VERSION_ID}" = "22.04" ]; then
  sudo add-apt-repository -y ppa:deadsnakes/ppa
  sudo apt update
  sudo apt install -y python3.11 python3.11-venv python3.11-dev
else
  echo "24.04+: 기본 python3(3.12)가 이미 3.11+ 충족. 별도 설치 불요"
fi
python3.11 --version 2>/dev/null || python3 --version
```

## 3. Debian 12 (bookworm)
```bash
python3 --version   # 기본 3.11.2(이미 충족)·별도 설치 불요(검증만)
```

## 4. macOS (Apple Silicon / Intel)
```zsh
bash "<S>/scripts/brew-bottle.sh" python@3.11
```
- `<S>` 는 이 스킬 폴더의 절대 경로다. 이 명령이 묶음이 있는지 보고 깔기까지 하므로 `brew install` 을 따로 치지 않는다. 소스로 빌드해야 하면(묶음이 없는 Intel Mac) 깔지 않고 종료 3 으로 끝난다.
- 종료 3 이면 소스 빌드(약 13분 실측) 대신 위 "sudo 를 쓸 수 없을 때" 의 uv 블록으로 깐다. python 과 pipx 를 빌드 없이 받는다.
- **keg-only라 PATH 자동 미등록.** `brew --prefix python@3.11`로 실제 경로를 확인해 아래 공통 rc 블록에 추가해야 `python3.11` 커맨드가 잡힌다.

## 5. Windows 10/11
```powershell
winget install --id Python.Python.3.11 -e
py -3.11 --version
```
> ⚠️ **MS Store 실행 별칭**: PATH에 winget 설치본보다 `WindowsApps` 스텁이 먼저 걸리면 `python`/`python3`가 스토어로 튄다 → 설정 > 앱 > 고급 앱 설정 > 앱 실행 별칭에서 `python.exe`/`python3.exe` 끄기. python.org 설치본(winget 포함)에는 `python3.exe` 가 없어, 별칭을 꺼도 `python3` 명령은 생기지 않는다. `py -3.11` 로 부른다.

## pipx·uv 공통 설치 (런타임 확보 후)
```bash
. "<S>/scripts/rc-lines.sh"; rc_save   # 아래 설치가 스스로 고치는 셸 설정 파일을 앞뒤로 견줌
has() { "${1}" --version || "$HOME/.local/bin/${1}" --version; } >/dev/null 2>&1   # 이미 도는 것은 다시 받지 않음
PY=$(command -v python3.11 || command -v python3.12 || command -v python3.13 || command -v python3.14 || command -v python3)
# pipx: Debian/Ubuntu 는 apt 가 1순위. 신선 Debian12·deadsnakes python3.11·Ubuntu24.04 는 인터프리터에
#   pip 가 미번들이라 `$PY -m pip` 가 "No module named pip" 로 실패하고 --break-system-packages 로도 안 된다.
[ -f /etc/os-release ] && . /etc/os-release
if has pipx; then L="이미 있었음"; else
case "${ID:-}${ID_LIKE:-}" in
  *debian*|*ubuntu*) sudo apt-get install -y pipx ;;                                  # python3-pip 동반, PEP668 무충돌
  *)                 (cd ~ && "$PY" -m pip install --user pipx) \
                       || (cd ~ && "$PY" -m pip install --user pipx --break-system-packages) ;; # RHEL8 은 1절의 python3.11-pip, macOS 는 인터프리터에 든 pip. 홈에서: -m 은 지금 폴더의 모듈을 먼저 불러온다
esac
command -v pipx >/dev/null && pipx ensurepath || (cd ~ && "$PY" -m pipx ensurepath)
has pipx && L="이번에 깖" || L="못 깖"
fi
echo "답에 그대로 옮길 줄: pipx: $L"
# macOS 대안(Apple 칩만. Intel 은 rust, llvm 까지 소스로 빌드): brew install pipx && pipx ensurepath

if has uv; then L="이미 있었음"; else
T=$(mktemp -d); echo "임시 폴더: $T"               # uv: macOS/Linux 공통, 항상 최신 fetch(버전 고정 불필요). 받았을 때만 실행(셸에 바로 넘기면 받기 실패도 종료 0)
curl -LsSf --connect-timeout 10 --max-time 120 -o "$T/uv-install.sh" https://astral.sh/uv/install.sh && sh "$T/uv-install.sh"
has uv && L="이번에 깖" || L="못 깖"
fi
echo "답에 그대로 옮길 줄: uv: $L"

RC_FILE="$HOME/.bashrc"   # 새 터미널이 읽는 파일. macOS 의 bash 는 셋 가운데 처음 있는 것만 읽으므로 있는 것에 적음
case "${SHELL:-}:$(uname -s)" in
  */zsh:* | :Darwin) RC_FILE="${ZDOTDIR:-$HOME}/.zshrc" ;;
  *:Darwin) RC_FILE="$HOME/.bash_profile"; for F in .profile .bash_login .bash_profile; do [ ! -r "$HOME/$F" ] || RC_FILE="$HOME/$F"; done ;;
esac
if grep -q '### BANKER_PYTHON_BEGIN ###' "$RC_FILE" 2>/dev/null; then L="이 명령 전에 이미 ~/.local/bin 을 PATH 에 넣는 블록이 있어 바꾸지 않음"
elif cat >> "$RC_FILE" <<'EOF'

### BANKER_PYTHON_BEGIN ###
export PATH="$HOME/.local/bin:$PATH"
### BANKER_PYTHON_END ###
EOF
then L="이번에 ~/.local/bin 을 PATH 에 넣는 블록을 더함"
else L="블록을 쓰지 못함(오류는 이 명령 출력의 앞줄)"; fi
printf '%s\n' "답에 그대로 옮길 줄: $RC_FILE: $L"
rc_added
source "$RC_FILE"
command -v python3 >/dev/null && echo "python3(default)=$(python3 --version 2>&1)" || echo "python3=미설치"
```
찍힌 임시 폴더는 위와 같이 따로 지운다(`rm -rf "<찍힌 경로>"`).
이미 있던 Python 에 pip 이 없어 `No module named pip` 로 멈추면 그 판의 pip 꾸러미(Rocky 의 3.12 는 `python3.12-pip`)를 깔고 다시 돌린다.

Windows 는 두 블록을 따로 돌린다. 먼저 0절이 `pipx` 를 모자란 것으로 적었을 때만. 0절이 3.11 이 아닌 판만 찾았으면 `-3.11` 을 그 판으로 바꾼다.
```powershell
$U = "$([Environment]::GetEnvironmentVariable('Path', 'User'))" -split ';'   # 설치가 스스로 고치는 사용자 PATH 를 앞뒤로 견줌
Push-Location ~; py -3.11 -m pip install --user pipx; py -3.11 -m pipx ensurepath; Pop-Location   # 홈에서(지금 폴더의 pip/ 를 실행하지 않게). winget 직후의 python 은 스토어 스텁일 수 있어 py 로 부름
$N = @("$([Environment]::GetEnvironmentVariable('Path', 'User'))" -split ';' | Where-Object { $_ -and $_ -notin $U })
if ($N) { "답에 그대로 옮길 줄: 사용자 PATH: 이번에 더해진 자리: $($N -join ', '). 되돌리려면 이 자리를 지움" }
```
0절이 `uv` 를 모자란 것으로 적었을 때만.
```powershell
$U = "$([Environment]::GetEnvironmentVariable('Path', 'User'))" -split ';'   # 설치가 스스로 고치는 사용자 PATH 를 앞뒤로 견줌
$D = Join-Path $env:TEMP ([guid]::NewGuid())     # 예측할 수 없는 새 폴더(공용 TEMP 에서 남이 미리 둔 파일을 실행하지 않게)
"임시 폴더: $D"
try {
  New-Item -ItemType Directory -ErrorAction Stop $D | Out-Null
  $T = Join-Path $D "uv-install.ps1"
  Invoke-RestMethod -TimeoutSec 60 -OutFile $T -ErrorAction Stop https://astral.sh/uv/install.ps1
  powershell -ExecutionPolicy ByPass -File $T
  if ($LASTEXITCODE -ne 0) { "uv 설치 스크립트가 실패했습니다(종료 $LASTEXITCODE)" }
} catch { "uv 설치 스크립트를 받지 못했습니다: $($_.Exception.Message)" }
$N = @("$([Environment]::GetEnvironmentVariable('Path', 'User'))" -split ';' | Where-Object { $_ -and $_ -notin $U })
if ($N) { "답에 그대로 옮길 줄: 사용자 PATH: 이번에 더해진 자리: $($N -join ', '). 되돌리려면 이 자리를 지움" }
```
PowerShell 의 임시 폴더도 따로 지운다(`Remove-Item -Recurse -Force "<찍힌 경로>"`). 한 명령에 묶으면 여기서도 `codex exec` 가 전체를 거절한다.

## 검증 (보고 의무)

설치가 끝난 뒤 아래 한 줄을 돌린다. 다른 스킬의 명령과 한 덩어리로 묶어 설치했어도 이 줄은 풀어 쓰지 않고 따로 돌린다. "새 터미널에서 되나" 같은 뒤의 물음에도 그때 다시 돌린다. `<S>` 는 이 스킬 폴더의 절대 경로다. 아무것도 내려받지 않는다. 도구의 시간 제한을 600초로 준다.

```bash
bash "<S>/scripts/setup-check.sh"
```

Windows 는 이 줄이다(Git Bash 에서는 `powershell.exe` 부터).

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/setup-check.ps1"
```

- 명령마다 셸을 새로 띄워 python, `python3`, pipx, uv 와 pip 의 색인 설정을 잰다. 사내 미러가 있는지는 이 글의 `설치 뒤 pip 설정:` 줄대로만 적는다. 안 되는 것이 있어도 끝까지 가고 종료 0 이다.
- **`[보낼 글]` 과 `[보낼 글 끝]` 사이를 글자 그대로 답에 넣는다.** 판, 자리, 종료 코드를 줄이거나 고치지 않는다. 그 뒤의 `[다음 물음]` 줄은 에이전트가 따를 지시이니 답에 넣지 않는다.
- 0절이 낸 `설치 전 python3:` 줄을 글의 `설치 뒤 python3:` 줄 옆에 옮긴다. 기본 `python3` 을 바꾸지 않았다는 말은 두 줄의 판과 자리가 같을 때만 적는다. 다르면 이번 설치로 생겼거나 바뀐 것이다.
- Windows 에서 `python` 이 판을 내지 않으면(스토어 스텁) `python` 대신 `py -3.11` 을 쓰라고 보고한다. 3.11 이 없으면 0절이 찾은 판을 적는다.
- 스크립트가 `[보낼 글 끝]` 을 내지 못했으면 설치 뒤의 상태는 "확인하지 못함" 이다. 그 오류와 종료 코드를 그대로 적는다.

4-field 보고: 변경(설치한 python 버전·pipx/uv, 위 명령이 낸 `답에 그대로 옮길 줄:` 뒤의 글 모두(설치가 고친 셸 설정 파일과 사용자 PATH 가 여기 있음)) / Evidence(위의 글) / 검증(안 되는 것이 없는지) / Unknown(PEP668·권한 문제로 일부 미설치 등, 가짜 성공 금지).

## 함정
- **PEP668 externally-managed-environment**(Ubuntu 24.04·Debian 12): 직접 `pip install`이 거부됨 → apt `pipx` 패키지 또는 `--break-system-packages`.
- **macOS PATH 자동 미등록**: `python@3.11`은 keg-only → `brew --prefix`로 경로 확인 후 수동 추가하지 않으면 "command not found".
- **Windows MS Store 스텁**: 앱 실행 별칭을 꺼두지 않으면 `python`이 스토어 설치 페이지로 리다이렉트.
- **RHEL8 python3.6 잔존**(`python36` 이 있던 때만): 시스템 기본을 바꾸지 않아도 소비 스킬들이 버전 명시 커맨드로 우회하므로 문제 없음.
- **pipx vs uv 역할 혼동**: pipx=CLI 도구 격리 설치(`basedpyright`·`ruff` 등), uv=venv/패키지 고속 관리. 상호 대체가 아니라 병행 사용.

ARGUMENTS: [--version <x.y>] (없으면 3.11 이상이 없을 때만 3.11 을 설치)
