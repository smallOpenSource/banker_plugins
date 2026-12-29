---
name: vertical-pptx-setup
description: "`vertical-pptx` 의 의존성(pptxgenjs, python-pptx)과 시각 검증용 LibreOffice 를 OS 와 권한에 맞춰 설치. root 권한이 없으면 홈 프리픽스에 풀어 설치. 'vertical-pptx-setup'/'LibreOffice 설치'/'pptx 렌더 검증 준비' 또는 `/banker:setup` 시 사용."
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'echo \" >/dev/null; set -f; IFS=; exec sh $CLAUDE_PLUGIN_ROOT/hooks/with-node.sh reply-check.mjs setup-check. #\" | Out-Null; if (!(gcm node -ea 0)) { $env:Path += ";$env:ProgramFiles\nodejs;C:\nvm4w\nodejs" }; if (gcm node -ea 0) { node "$env:CLAUDE_PLUGIN_ROOT/hooks/run.cjs" "$env:CLAUDE_PLUGIN_ROOT/hooks/reply-check.mjs" setup-check. }'
          timeout: 10
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# vertical-pptx-setup — vertical-pptx 실행·검증 환경 설치

`vertical-pptx` 가 쓰는 것들을 OS 와 권한을 **먼저 재고** 설치한다.
추정으로 설치 명령을 고르지 않는다. root 유무·아키텍처·기존 설치 여부가 전부 분기 조건이다.

## 무엇을 왜 설치하는가 (세 층은 성격이 다르다)

| 층 | 대상 | 없으면 | 필수인가 |
|---|---|---|---|
| 검증 | **node** | `verify_a4p.mjs` 가 아예 못 돈다 | **필수** |
| 생성 | **pptxgenjs**(node) 또는 **python-pptx** | 덱을 못 만든다. 둘 중 하나면 된다 | 둘 중 하나 |
| 시각 | **LibreOffice** | PDF·이미지 렌더 확인만 못 한다 | **선택** |

**LibreOffice 는 선택이다.** `vertical-pptx` 의 생성·검증 경로는 LibreOffice 없이 완결된다.
그럼에도 설치할 이유는 하나뿐이고 그게 크다.
구조 검증(sldSz·좌표·CRC·폰트 메트릭)은 "규격에 맞는가" 만 답한다.
**"열었을 때 실제로 그렇게 보이는가" 는 렌더해야만 답이 나온다.**
그 한 구멍을 메우는 것이 LibreOffice 의 역할이고, 그 외의 목적은 없다.

## 0. 감지 (먼저 — 추정 금지)

```bash
uname -sm                                             # OS + 아키텍처
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ;; *) sudo -n true 2>/dev/null && echo "sudo=yes" || echo "sudo=no";; esac   # Windows 에서는 재지 않음
command -v node >/dev/null && node -v || echo "node=없음"
# PATH, 없으면 이 스킬이 까는 자리(2절)와 macOS, Windows(Git Bash)의 기본 자리
SOFFICE=$(command -v soffice || command -v libreoffice || find "$HOME/.local/lo-distro/usr/lib64/libreoffice/program" "$HOME/.local/lo-upstream/opt" \
  /Applications/LibreOffice.app/Contents/MacOS "/c/Program Files/LibreOffice/program" "$HOME/AppData/Local/Programs/LibreOffice/program" \
  \( -name soffice -o -name soffice.com \) 2>/dev/null | head -1)
echo "soffice=${SOFFICE:-없음}"
command -v dnf apt-get brew winget 2>/dev/null | tr '\n' ' '
for p in python3.13 python3.12 python3.11 python3.10 python3.9 python3 python py; do command -v $p >/dev/null && echo "$p: $(PYTHON_MANAGER_AUTOMATIC_INSTALL=false $p -V 2>&1 | head -1)"; done
# 이미 깔린 빌더(전역, 이 폴더, python 3.9 이상). 하나라도 있으면 1절을 건너뜀
B=$( { (cd ~ && npm ls -g pptxgenjs --depth=0) | grep -o 'pptxgenjs@[0-9][^ ]*' | sed 's/$/(전역)/'
  sed -n 's/^ *"version": *"\([^"]*\)".*/pptxgenjs@\1(이 폴더)/p' node_modules/pptxgenjs/package.json
  for p in python3.13 python3.12 python3.11 python3.10 python3.9 python3 python py; do (cd ~ && PYTHON_MANAGER_AUTOMATIC_INSTALL=false $p -c "import sys, pptx; assert sys.version_info >= (3, 9); print('python-pptx@' + pptx.__version__ + '($p)')") && break; done; } 2>/dev/null | tr '\n' ' ' | sed 's/ $//')
echo "답에 그대로 옮길 줄: 설치 전 빌더: ${B:-없음}"
```

Windows PowerShell 은 빌더를 이것으로 본다:

```powershell
$env:PYTHON_MANAGER_AUTOMATIC_INSTALL = 'false'   # py 가 없는 판을 내려받지 않게
foreach ($p in 'python', 'python3', 'py') { if (Get-Command $p -ErrorAction SilentlyContinue) { "${p}: $(cmd /c "$p -V 2>&1")" } }
$g = if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { npm.cmd root -g }
$b = @(
  foreach ($r in @("$g", '전역'), @("$((Get-Location).ProviderPath)/node_modules", '이 폴더')) {
    $f = "$($r[0])/pptxgenjs/package.json"
    if ($r[0] -and (Test-Path -LiteralPath $f)) { "pptxgenjs@$((Get-Content -Raw -Encoding UTF8 -LiteralPath $f | ConvertFrom-Json).version)($($r[1]))" }
  }
  Push-Location $HOME
  foreach ($p in 'python', 'python3', 'py') {
    if (-not (Get-Command $p -ErrorAction SilentlyContinue)) { continue }
    $v = cmd /c "$p -c `"import sys, pptx; assert sys.version_info >= (3, 9); print(pptx.__version__)`" 2>nul"
    if ($LASTEXITCODE -eq 0 -and $v) { "python-pptx@$v($p)"; break }
  }
  Pop-Location
)
"답에 그대로 옮길 줄: 설치 전 빌더: $(if ($b) { $b -join ' ' } else { '없음' })"
```

Windows 에서는 권한을 재지 않는다. 관리자 권한이 있다거나 없다고 적지 않는다.

`soffice` 가 `~/.local/lo-distro` 아래에서 나오면 2-b 의 `LD_LIBRARY_PATH` 도 걸어야 돈다(없으면 `libgpgmepp.so.6: cannot open shared object file` 로 종료 127).

**python 버전 주의.** `python3` 이 3.6 이나 3.7 인 배포판이 있다(RHEL8/Rocky8 계열의 기본이 3.6.8 이다).
python-pptx 는 그보다 높은 버전을 요구하므로 `python3` 을 그대로 쓰지 말고 위 스캔에서 고른 인터프리터를 쓴다.

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 닿는지 먼저 본다(curl 은 10초, npm 은 15초 안). 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
in15() { "$@" & p=$!; ( sleep 15 && kill "$p" ) > /dev/null 2>&1 & k=$!; wait "$p" 2>/dev/null; r=$?; kill "$k" 2>/dev/null; wait "$k" 2>/dev/null; [ "$r" = 143 ] && echo "15초 안에 끝나지 않아 멈춤(패킷을 버리는 망일 수 있음)"; return "$r"; }
in15 sh -c 'cd ~ && exec npm ping --fetch-retries=0 --fetch-timeout=10000 --no-update-notifier'                                         # pptxgenjs
# pip 이 읽는 설정 전부(PIP_CONFIG_FILE 포함)를 홈 폴더에서 읽는다. install 절이 global 절보다 앞선다
L=$( (cd ~ && { pip config list || pip3 config list || python3.13 -m pip config list || python3.12 -m pip config list || python3.11 -m pip config list || python3 -m pip config list; }) 2>/dev/null) || echo "pip 설정을 읽지 못함(pip 이 없거나 10 미만). 사내 미러를 쓰면 확인 주소를 그 미러로 바꿔 본다"
I="${PIP_INDEX_URL:-$(printf '%s\n' "$L" | sed -n "s/^install\.index-url='\(.*\)'$/\1/p")}"
I="${I:-$(printf '%s\n' "$L" | sed -n "s/^global\.index-url='\(.*\)'$/\1/p")}"
I=$(printf %s "${I:-https://pypi.org/simple}" | sed -E 's#^([A-Za-z][A-Za-z0-9+.-]*://)[^/]*@#\1#; s#/$##')   # 주소의 사용자 정보는 뗌
printf 'url = "%s"\n' "$I/pip/" | curl --ssl-no-revoke -K - -sSI -o /dev/null --connect-timeout 5 --max-time 10   # python-pptx
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://download.documentfoundation.org   # LibreOffice
```

- `npm ping` 은 홈 폴더에서 부른다. 지금 폴더에 있는 프로젝트의 `.npmrc` 가 정한 레지스트리와 토큰을 따르지 않게 하려는 것이다.
- `npm ping` 은 15초 감시(`in15`) 안에서 부른다. 패킷을 버리는 망에서 npm 은 연결에 시간 제한을 두지 않아(`--fetch-timeout` 은 받는 중의 쉼만 잰다) OS 의 연결 재시도가 끝날 때까지 기다린다(Rocky 8.10 실측 130초). 15초 안에 끝나지 않으면 `15초 안에 끝나지 않아 멈춤(패킷을 버리는 망일 수 있음)` 과 종료 143 이다. `--no-update-notifier` 는 npm 이 제 판을 묻는 요청을 하나 더 내지 않게 한다.
- `npm ping` 이 실패하면 ping 에 답하지 않는 사내 미러일 수 있다. `(cd ~ && T=$(mktemp -d) && echo "임시 폴더: $T" && npm view pptxgenjs version --fetch-retries=0 --fetch-timeout=10000 --cache "$T" --no-update-notifier)` 도 실패해야 오프라인으로 본다. 이 스킬이 설치할 패키지(`pptxgenjs`)를 빈 캐시로 물으므로 옛 값이 나올 수 없다. ping 이 15초 감시에 걸려 멈췄으면(종료 143) 이 확인은 하지 않는다. 같은 레지스트리라 같은 시간을 또 기다린다. 찍힌 임시 폴더는 따로 지운다(`rm -rf "<찍힌 경로>"`). 거절되면 그 경로만 보고한다.
- `npm` 이 없으면(명령 없음) 오프라인이 아니라 확인하지 못한 것이다. Node 를 먼저 갖춘다(`setup-node`).
- `npm ping` 은 npm 의 프록시 설정(`proxy`, `https-proxy`)을 따른다. 사내 미러만 열린 망이면 그 미러가 쓰이는지 npm 설정을 본다.
- `curl -sSI` 는 머리만 받는다(본문을 받지 않음). 닿지 못하면 종료 코드가 0 이 아니다(HTTP 상태와 관계없음). 종료 127 은 `curl` 이 없는 것이라 오프라인이 아니다. OS 꾸러미 관리자로 깔고 다시 보거나, 깔 수 없으면 "curl 이 없어 확인하지 못함" 으로 적는다. `curl` 은 `HTTPS_PROXY` 를 따른다. 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 Git Bash curl 도 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 폐지 확인이 실패하면 종료 60 이다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS curl 8.7.1, Rocky 8.10 curl 7.61.1 실측).
- PyPI 는 pip 이 쓰는 색인(`PIP_INDEX_URL`, `pip config list` 의 `install.index-url` 이나 `global.index-url`, 없으면 pypi.org)의 작은 쪽(`<색인>/pip/`)을 본다.
- `pip config get` 은 `PIP_CONFIG_FILE` 로 준 파일을 읽지 않아(pip 25.0 실측) `pip config list` 를 읽는다.
- Rocky 8 의 기본 pip(9.0.3, `pip3`)은 `config` 명령이 없고 `pip` 이름은 없다(Rocky 8.10 실측). 그래서 판 붙은 python(3.13, 3.12, 3.11)의 pip 도 차례로 본다.
- 홈 폴더에서 읽는다. `python3 -m pip` 는 지금 폴더를 import 경로 맨 앞에 두어, 지금 폴더에 있는 남의 저장소의 `pip/` 가 실행될 수 있다.
- bash 블록은 주소를 명령 인자가 아니라 표준 입력의 curl 설정(`-K -`)으로 넘긴다. 명령 인자는 같은 PC 의 다른 사용자가 `ps` 로 볼 수 있어, 경로나 질의에 든 토큰도 거기 싣지 않는다. 사용자 정보(`사용자:토큰@`)는 떼고 묻는다. 닿는지만 보므로 인증은 필요 없다(401 도 닿은 것이다). Windows 에서도 뗀 주소를 쓴다.
- Windows PowerShell 에서는 같은 주소를 `curl.exe --ssl-no-revoke -sSI -o NUL --connect-timeout 5 --max-time 10 <주소>` 로 보고 `$LASTEXITCODE` 가 0 인지 본다(PowerShell 5.1 의 `curl` 은 `Invoke-WebRequest` 별칭이다). `curl.exe` 는 Windows 시스템 프록시를 따르지 않고 `HTTPS_PROXY` 만 따른다. `--ssl-no-revoke` 는 폐지 목록 서버에 닿지 못하는 망에서 Schannel 의 폐지 확인 실패를 오프라인으로 읽지 않게 한다. 닿는지만 보고 받은 내용은 쓰지 않으므로 이 확인에만 준다. `curl.exe` 가 없으면 `$LASTEXITCODE` 에 앞 명령의 값이 남으므로 `Get-Command curl.exe -ErrorAction SilentlyContinue` 로 먼저 보고, 없으면 확인하지 못한 것으로 적는다. `npm ping` 은 `Push-Location ~; npm ping --fetch-retries=0 --fetch-timeout=10000 --no-update-notifier; Pop-Location` 처럼 홈에서 부르고 돌아온다(돌아오지 않으면 뒤 단계가 프로젝트가 아니라 홈에서 돈다). PowerShell 에는 15초 감시를 두지 않는다(Windows 의 연결 시간 제한은 약 21초로 알려져 있다. 미실측).
- 사내 미러만 열린 망이면 확인 주소를 그 미러로 바꿔 본다.
- OS 패키지 관리자(dnf, apt, brew, winget)의 단계는 자기 설정의 미러를 쓰므로 이 확인과 관계없이 시도하고, 실패하면 그 단계를 실패로 보고한다.
  - 패킷을 버리거나 답하지 않는 망에서 dnf 는 저장소마다 약 2분(SYN 을 버리는 망 실측 121초), apt 는 원천마다 약 4분(답하지 않는 원천 실측 247초) 기다린 뒤 실패로 끝난다. 시간 제한은 관리자 설정을 따르므로 이 스킬이 바꾸지 않는다.
  - `apt-get update` 는 받지 못해도 종료 0 이다. 출력의 `W: Failed to fetch` 가 있으면 그 단계를 실패로 보고한다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 블록의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.
- curl 은 닿는데 npm 만 인증서 오류(`UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `SELF_SIGNED_CERT_IN_CHAIN`, `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`)로 실패하면 망은 열려 있고 npm 이 사내 인증서를 믿지 않는 것이다(npm 은 OS 인증서 저장소를 쓰지 않는다). '인증서 문제로 설치하지 않음' 으로 보고하고 `NODE_EXTRA_CA_CERTS=<사내 CA 파일>` 을 안내한다. Node 24 는 `NODE_OPTIONS=--use-system-ca` 도 된다.

## 1. 빌더 설치 (둘 중 하나면 충분하다)

**0절의 `설치 전 빌더:` 줄에 하나라도 있으면 아무 빌더도 깔지 않고 4절의 검증으로 간다.** 깔거나 올리지 않는다. 4절이 그 빌더로 표본 덱을 만들지 못했을 때만 이 절로 돌아온다. LibreOffice 는 따로 본다(2절).

**node 경로(권장).** `fontFace` 하나로 한글 3슬롯(`a:latin`·`a:ea`·`a:cs`)이 전부 채워져 한글 깨짐 위험이 구조적으로 낮다.

```bash
npm i -g pptxgenjs@4
node -e "require(process.argv[1] + '/pptxgenjs'); console.log('pptxgenjs ok')" "$(npm root -g)"
npm ls -g pptxgenjs --depth=0   # 깔린 정확한 판
```

세 줄은 bash 와 PowerShell 에서 같다.
Node 는 전역 폴더를 찾지 않으므로, 이름만 준 `require('pptxgenjs')` 는 잘 깔려 있어도 `Cannot find module` 로 실패한다. 그래서 `npm root -g` 의 경로로 확인한다.

**`NODE_PATH` 를 걸지 않는다.** `vertical-pptx` 의 빌더가 전역 폴더를 스스로 찾아 새 터미널에서도 된다. `~/.bashrc` 나 Windows 환경 변수를 바꾸지 않고, 사용자에게 `export` 를 시키지도 않는다.
직접 짠 pptxgenjs 스크립트만 그 실행에 준다: `NODE_PATH="$(npm root -g)" node <스크립트>`, PowerShell 은 `$env:NODE_PATH = npm root -g; node <스크립트>`.

전역이 막히면(`EACCES`) 덱을 만들 프로젝트 폴더에 깐다. 그 폴더에서 부른 빌더가 찾는다.

```bash
npm i pptxgenjs@4
node -e "require('pptxgenjs'); console.log('pptxgenjs ok')"
npm ls pptxgenjs --depth=0
```

`require('pptxgenjs/package.json')` 은 패키지의 `exports` 필드가 서브경로를 막아 `ERR_PACKAGE_PATH_NOT_EXPORTED` 로 실패한다.
설치가 멀쩡한데 확인 명령만 틀려서 "설치 실패" 로 오판하기 쉬운 자리다.

**python 경로.** npm 이 막힌 환경이나 python-pptx 가 이미 있는 환경을 위한 것이다.

```bash
PY=<위 스캔에서 고른 3.9+ 인터프리터>
(cd ~ && $PY -m pip install --user python-pptx)   # 홈에서: -c, -m, 표준 입력 스크립트는 지금 폴더의 모듈을 먼저 불러온다
(cd ~ && $PY -c "import pptx; print('python-pptx', pptx.__version__)")
```

`fonttools` 는 필수가 아니다.
폭 예측 정확도를 직접 대조하고 싶을 때만 넣는다(`(cd ~ && $PY -m pip install --user fonttools)`).

## 2. LibreOffice 설치 — OS x 권한 분기

### 2-a. Linux, root 있음

```bash
if command -v dnf >/dev/null; then sudo dnf install -y libreoffice-impress libreoffice-writer
else sudo apt-get install -y libreoffice-impress libreoffice-writer; fi
```

### 2-b. Linux, root 없음 (홈 프리픽스로 추출)

**먼저 glibc 를 재라. 이 한 줄이 어느 경로를 쓸지 정한다.**

```bash
ldd --version | head -1
```

업스트림 최신판(26.x)은 **glibc 2.29 이상**을 요구한다.
RHEL8/Rocky8 계열은 **2.28** 이라 업스트림 tarball 을 받아 풀면 추출은 되지만 실행이 이렇게 죽는다:

```
oosplash: /lib64/libm.so.6: version `GLIBC_2.29' not found
oosplash: /lib64/libc.so.6: version `GLIBC_2.33' not found
```

이건 설치 실패가 아니라 **호환 실패**라서 재시도해도 같다. 경로를 바꿔야 한다.

**glibc 2.28 (RHEL8/Rocky8): 배포판 RPM 을 받아 푼다.**
배포판 빌드는 그 배포판의 glibc 에 맞춰져 있으므로 이게 정답이다. `dnf download` 는 root 가 필요 없다.

```bash
SP=$(mktemp -d); echo "임시 폴더: $SP"; PREFIX=$HOME/.local/lo-distro     # SP: 받은 RPM 을 둘 개인 임시 폴더
mkdir -p $PREFIX
dnf -q -y --disablerepo='*' --enablerepo='appstream,baseos,powertools' \
  download --resolve --alldeps --destdir=$SP libreoffice-impress libreoffice-writer
cd $PREFIX
find "$SP" -name '*.rpm' -type f | while read -r r; do   # 글롭 없이(zsh 는 맞는 것이 없으면 멈춤)
  rpm2cpio "$r" | cpio -idmu --quiet 2>/dev/null
  chmod -R u+rwX "$PREFIX/usr" 2>/dev/null    # ★ 이 줄이 없으면 중간부터 전부 실패한다
done
export LD_LIBRARY_PATH=$PREFIX/usr/lib64:$PREFIX/usr/lib64/libreoffice/program:$LD_LIBRARY_PATH
SOFFICE=$PREFIX/usr/lib64/libreoffice/program/soffice
$SOFFICE --version          # 6.4.7.2 처럼 배포판 버전이 찍히면 성공이다
cd ~
```

찍힌 임시 폴더는 결과를 본 뒤(실패했어도) 따로 지운다: `rm -rf "<찍힌 경로>"`. 설치와 한 명령에 묶으면 `codex exec` 가 전체를 거절한다. 지우기가 거절되면 설치는 그대로 두고 그 경로만 보고한다.

★ **`LD_LIBRARY_PATH` 를 반드시 걸어라.** 추출본은 시스템 경로에 없으므로 링커가 자기 라이브러리를 못 찾는다.
증상이 `libgpgmepp.so.6: cannot open shared object file` 처럼 **특정 라이브러리 이름**으로 나와서
"그 패키지가 안 받아졌다" 로 오진하기 쉽다. 파일은 `$PREFIX/usr/lib64/` 에 이미 있다.
`ldd $PREFIX/usr/lib64/libreoffice/program/soffice.bin | grep 'not found'` 가 비면 경로 문제이지 누락이 아니다.

★ **`chmod -R u+rwX` 를 RPM 마다 돌려야 한다.** 일부 RPM 이 `usr/lib64` 를 쓰기 불가 모드로 만들고,
그 뒤 RPM 의 `cpio` 가 `cannot make directory: Permission denied` 로 조용히 실패한다.
`2>/dev/null` 로 에러를 가려 두면 **추출이 수백 MB 진행돼도 정작 바이너리가 하나도 안 나온다.**
증상이 "용량은 늘었는데 `soffice` 가 없다" 이므로 디스크만 보고 성공으로 오판하기 쉽다.

**glibc 2.29 이상: 업스트림 tarball 도 쓸 수 있다.** 자체 라이브러리를 번들해 배포판과 안 싸운다.

```bash
V=$(curl -fsS --connect-timeout 10 --max-time 30 https://download.documentfoundation.org/libreoffice/stable/ \
    | grep -oE '[0-9]+\.[0-9]+\.[0-9]+/' | sort -V | tail -1 | tr -d '/')
A=$(uname -m)          # x86_64 또는 aarch64. 업스트림이 둘 다 제공한다
PREFIX=$HOME/.local/lo-upstream; T=$(mktemp -d); echo "임시 폴더: $T"   # T: 받은 tarball 과 푼 RPM
if [ -n "$V" ] && curl -fsSL --connect-timeout 10 --speed-limit 1000 --speed-time 30 -o "$T/lo.tar.gz" \
     "https://download.documentfoundation.org/libreoffice/stable/$V/rpm/$A/LibreOffice_${V}_Linux_${A/x86_64/x86-64}_rpm.tar.gz" \
   && tar -xzf "$T/lo.tar.gz" -C "$T" && mkdir -p "$PREFIX" && cd "$PREFIX"; then
  find "$T" -path '*/RPMS/*.rpm' -type f | while read -r r; do   # 글롭 없이(zsh 는 맞는 것이 없으면 멈춤)
    rpm2cpio "$r" | cpio -idmu --quiet 2>/dev/null
    chmod -R u+rwX "$PREFIX" 2>/dev/null    # RPM 마다(위 배포판 경로와 같은 까닭)
  done
  cd ~; S=$(find "$PREFIX/opt" -path '*/program/soffice' -type f 2>/dev/null | head -1)
  [ -n "$S" ] && echo "SOFFICE=$S" || echo "soffice 를 찾지 못함(tarball 의 꼴이 바뀌었을 수 있음)"
else
  cd ~; echo "받지 못했거나 풀지 못함(판: ${V:-알 수 없음})"
fi
```

찍힌 임시 폴더는 위와 같이 따로 지운다(`rm -rf "<찍힌 경로>"`).

블록 하나로 받기, 풀기, 추출까지 끝낸다. 업스트림 RPM 은 `opt/libreoffice<판>/` 아래에 깔린다. 찾지 못하면 그렇다고 알린다(미실측: 내려받기 없이 꼴을 확인하지 못했다).
판을 알 수 없으면(목록 페이지에 닿지 못함, 페이지 모양이 바뀜) 받지 않고 그렇게 보고한다.
deb 계열은 `rpm/` 대신 `deb/` 를 받아 `dpkg-deb -x` 로 편다.
`rpm2cpio` 와 `cpio` 가 없으면 이 경로는 못 쓴다. 그때는 root 를 얻거나 시각 검증을 건너뛴다.

다운로드가 250~320MB 다. 느린 회선에서는 백그라운드로 돌린다. 총 시간 제한 대신 정체 감지(`--speed-limit 1000 --speed-time 30`: 30초 동안 초당 1000바이트 미만이면 끊음)를 쓰므로 느려도 받는 중이면 끊지 않는다.

### 2-c. macOS

```bash
brew install --cask libreoffice        # brew 가 있으면 이게 가장 단순하다
```

brew 가 없으면 업스트림 dmg 를 받는다. 아키텍처 이름이 `aarch64` 다(`arm64` 는 404 다).

```bash
V=<위와 동일하게 조회>
T=$(mktemp -d); echo "임시 폴더: $T"
if [ -n "$V" ] && curl -fsSL --connect-timeout 10 --speed-limit 1000 --speed-time 30 -o "$T/lo.dmg" "https://download.documentfoundation.org/libreoffice/stable/$V/mac/aarch64/LibreOffice_${V}_MacOS_aarch64.dmg"; then
  hdiutil attach "$T/lo.dmg" -nobrowse -quiet
  cp -R "/Volumes/LibreOffice/LibreOffice.app" /Applications/     # root 또는 쓰기 권한 필요
  hdiutil detach "/Volumes/LibreOffice" -quiet
fi
/Applications/LibreOffice.app/Contents/MacOS/soffice --version
```

찍힌 임시 폴더는 위와 같이 따로 지운다(`rm -rf "<찍힌 경로>"`).

macOS 의 `soffice` 는 `PATH` 에 없다. 위 전체 경로를 그대로 쓴다.

### 2-d. Windows

```cmd
winget install --id TheDocumentFoundation.LibreOffice -e --scope user
```

`--scope user` 가 요점이다.
기본(machine) 스코프는 관리자를 요구하므로 비관리자 계정에서 실패한다.
설치 후 `soffice.com` 은 보통 `%LOCALAPPDATA%\Programs\LibreOffice\program\` 아래에 있다.
**cmd 에서 `;` 는 구분자가 아니다.** 여러 명령을 이을 때는 `&&` 를 쓴다.

## 3. PDF 렌더 확인 (이 설치의 존재 이유)

이 절은 사용자가 준 덱을 PDF 로 볼 때만 쓴다. 설치가 되는지는 4절의 스크립트가 표본 덱으로 보므로 여기 명령으로 따로 보지 않는다.

```bash
SOFFICE=<위에서 확인한 경로>
$SOFFICE --headless --convert-to pdf --outdir <출력디렉터리> <입력.pptx>
```

**렌더 결과의 페이지 크기를 반드시 재라.** 변환이 성공했다는 것과 A4 로 나왔다는 것은 다른 말이다.

```bash
(cd ~ && python -c "
import re,zlib,sys
d=open(sys.argv[1],'rb').read()
m=re.search(rb'/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)', d)
if m:
    w=float(m.group(3))-float(m.group(1)); h=float(m.group(4))-float(m.group(2))
    print('MediaBox %.1f x %.1f pt = %.1f x %.1f mm' % (w,h,w*25.4/72,h*25.4/72))
    print('A4 세로 판정:', abs(w*25.4/72-210)<1 and abs(h*25.4/72-297)<1)
" <출력.pdf 의 절대 경로>)
```

A4 세로는 **210 x 297 mm = 595 x 842 pt** 다.
1mm 안쪽이면 통과로 본다(PDF 포인트 반올림 때문이다).

`soffice` 가 이미 떠 있으면 두 번째 호출이 조용히 아무것도 안 하고 끝날 수 있다.
자동화에서는 프로파일을 분리한다: `P=$(mktemp -d)` 로 만든 개인 폴더를 `-env:UserInstallation=file://$P` 로 주고, 끝나면 그 경로를 따로 지운다(`rm -rf "<그 경로>"`).
`/tmp/lo-profile-$$` 처럼 짐작할 수 있는 이름은 쓰지 않는다. 다른 사용자가 먼저 만들어 둔 프로파일(매크로 설정 포함)로 `soffice` 가 돌 수 있다.

## 4. 검증 (보고 의무)

설치 뒤의 첫 보고에도(이미 있어 깔지 않았어도), "새 터미널에서 되나" 같은 뒤의 물음에도 아래 한 줄을 그때 다시 돌린다. 확인 명령을 따로 짓지 않는다. PDF 변환이 안 됐어도 덱을 만들어 다시 바꿔 보지 않는다(스크립트가 이미 새 격리 프로필로 해 본 것이다). `<S>` 는 이 스킬 폴더의 절대 경로다. pptxgenjs 를 프로젝트에 깔았으면 그 폴더에서 돌린다. 아무것도 내려받지 않으므로 오프라인에서도 돌린다. 몇 분 걸릴 수 있어 도구의 시간 제한을 600초로 준다.

```bash
bash "<S>/scripts/setup-check.sh"
```

Windows 는 이 줄이다(Git Bash 에서는 `powershell.exe` 부터).

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/setup-check.ps1"
```

- 명령마다 셸을 새로 띄워 node, pptxgenjs, python-pptx, LibreOffice 를 잰다. 빌더로 표본 덱을 만들고 그것을 PDF 로 바꿔 본다. 하나가 죽거나 멈춰도 끝까지 가고, 안 되는 것이 있어도 종료 0 이다. 임시 폴더를 지우고 그 결과를 글에 적는다.
- **`[보낼 글]` 과 `[보낼 글 끝]` 사이를 글자 그대로 답에 넣는다.** 판, 종료 코드, 까닭, 칠 명령을 줄이거나 고치지 않는다. 그 뒤의 `[다음 물음]`, `[적을 때]` 줄은 에이전트가 따를 지시이니 답에 넣지 않는다. LibreOffice 가 선택이라는 줄도 그대로 둔다. "안 되는 것" 의 명령을 이번에 쳤으면 위의 줄을 다시 돌려 새 글을 보낸다.
- 그 아래에 덧붙인다: 이번에 깐 것과 **고른 설치 경로, 그 이유**(예: root 가 없어 홈 프리픽스로 감), 실패한 설치, 확인하지 않은 것. 물음에 답할 때는 물은 것만 덧붙인다. 지웠다는 말은 그 경로를 지운 명령이 종료 0 일 때만 적고, 남은 것은 경로를 적는다.
- 실패한 설치에는 이번에 실제로 돌린 설치 명령 가운데 0 이 아닌 코드로 끝난 것만 적고, 그 종료 코드와 오류를 붙인다. 설치 전 확인의 오류(예: `npm ls -g pptxgenjs` 의 `ENOENT`)는 설치 실패가 아니다. 그런 설치 명령이 없으면 "실패한 설치 없음" 이라고 적는다.
- 글에 없는 것을 된다고 적지 않는다. `판만 확인, PDF 변환 미확인` 이면 LibreOffice 를 된다고 적지 않는다. 하나라도 안 되면 "모두 통과" 라고 적지 않는다.
- PATH 를 고치는 명령은 글에 나온 줄만 준다. `setx PATH` 는 주지 않는다. 사용자의 PATH 를 덮거나 1024자에서 자른다. LibreOffice 는 PATH 에 넣을 필요가 없다.
- 스크립트가 `[보낼 글 끝]` 을 내지 못했으면(예: 정책이 `.ps1` 을 막음) 새 터미널에서 되는지는 "확인하지 못함" 이다. 그 오류와 종료 코드를 그대로 적는다.

## 함정

- **`python3` 이 3.6 인 배포판이 있다.** RHEL8/Rocky8 기본이 3.6.8 이다. python-pptx 가 안 들어간다. 버전 스캔에서 고른 인터프리터를 쓴다.
- **`require('pptxgenjs/package.json')` 로 설치를 확인하지 마라.** `exports` 필드에 막혀 실패한다. 패키지는 멀쩡한데 확인 명령이 틀린 것이다.
- **macOS 업스트림 경로는 `aarch64` 다.** `arm64` 로 요청하면 404 다.
- **macOS 의 soffice 는 PATH 에 없다.** `/Applications/LibreOffice.app/Contents/MacOS/soffice` 를 그대로 쓴다.
- **Windows 는 `--scope user` 를 붙여야 비관리자에서 설치된다.** 그리고 cmd 에서 `;` 는 구분자가 아니다.
- **변환 성공 != A4.** MediaBox 를 반드시 재라. 슬라이드 크기가 틀린 채로도 PDF 는 잘 나온다.
- **soffice 중복 실행.** 이미 떠 있으면 두 번째 호출이 조용히 종료된다. `-env:UserInstallation` 으로 프로파일을 분리한다.
- **LibreOffice 는 참조 렌더러이지 PowerPoint 가 아니다.** 여기서 통과해도 PowerPoint 에서 다르게 보일 수 있다. 이 설치가 메우는 구멍은 "규격은 맞는데 렌더가 깨지는" 부류이지 "PowerPoint 호환성 전부" 가 아니다.
- **렌더의 한글 자간을 산출물 결함으로 오해하지 마라.** LibreOffice 는 한글과 라틴·숫자·문장부호 사이에 자간을 자동으로 넣는다. 그래서 `갱신이었다. 특히 2분기` 가 화면에서 `갱신이었다 . 특히 2 분기` 처럼 보인다. **실측으로 확인한 렌더러 동작이다.** 의심되면 `unzip -p out.pptx ppt/slides/slide1.xml | grep -o '<a:t>[^<]*'` 로 실제 텍스트를 보라. 거기에 공백이 없으면 산출물은 멀쩡하고 화면만 그렇게 그려진 것이다.
- **디스크.** 추출 설치가 약 1.5GB 를 쓴다. 홈 디렉터리 할당량이 빠듯하면 먼저 확인한다.

## 관련

- `vertical-pptx` — 이 설치가 지원하는 대상 스킬
- `docs-setup` — `arch-diagram`·`pdf-vision-extract` 용 python 툴(python-pptx 가 겹친다)
- `setup-node` / `setup-python` — 런타임 자체가 없을 때 먼저
