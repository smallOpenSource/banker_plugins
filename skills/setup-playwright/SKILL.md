---
name: setup-playwright
description: "Playwright 와 헤드리스 브라우저를 OS, 권한, conda 유무에 맞춰 설치. RHEL8, Rocky8, root 권한이 없는 환경도 지원하고 필요하면 xvfb 를 씀. 'setup-playwright'/'playwright 설치' 또는 `/banker:setup` 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# setup-playwright — Playwright + headless 브라우저 설치 (OS·권한 적응형)

Playwright 브라우저와 headless 실행 환경을 설치한다. **OS·distro·root여부·conda여부를 먼저 감지**해
알맞은 경로를 고른다. macOS/Windows는 단순, Linux(특히 RHEL8/Rocky8 = Playwright 공식 미지원)는 분기·폴백이 핵심.
설치는 **멱등**(이미 있으면 skip·검증만). 답변은 한글(기술 토큰 영문).

## 0. 감지 (먼저 — 추정 금지)
```bash
echo "OS=$(uname -s)"
echo "root=$([ "$(id -u)" = 0 ] && echo yes || echo no)"
command -v sudo >/dev/null && sudo -n true 2>/dev/null && echo "sudo=yes" || echo "sudo=no"
[ -f /etc/os-release ] && . /etc/os-release && echo "distro=$ID ${VERSION_ID}"
for t in conda node npx python3 Xvfb xvfb-run; do command -v $t >/dev/null && echo "$t=yes" || echo "$t=no"; done
```
**이미 설치 확인** (bash, zsh, PowerShell 에서 같은 줄. `PLAYWRIGHT_BROWSERS_PATH`, 없으면 OS 마다 다른 기본 폴더를 봄). 다른 명령으로 옮겨 쓰지 않는다:
```bash
node -e "const o=require('os'),p=require('path'),e=process.env,h=o.homedir(),c={win32:e.LOCALAPPDATA||p.join(h,'AppData','Local'),darwin:p.join(h,'Library','Caches')}[process.platform]||e.XDG_CACHE_HOME||p.join(h,'.cache'),d=e.PLAYWRIGHT_BROWSERS_PATH||p.join(c,'ms-playwright');let f=[];try{f=require('fs').readdirSync(d).filter(n=>n.startsWith('chromium'))}catch(x){}console.log(d+': '+(f.join(' ')||'NONE'))"
```
`chromium` 폴더가 나오면 받기 전에 §4 로 실제로 띄워 본다. 뜨면 아무것도 설치하지 않고 검증 결과만 보고한다. `NONE` 이거나 뜨지 않을 때만 아래로 간다.

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 닿는지 먼저 본다(curl 은 10초, npm 은 15초 안). 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
in15() { "$@" & p=$!; ( sleep 15 && kill "$p" ) > /dev/null 2>&1 & k=$!; wait "$p" 2>/dev/null; r=$?; kill "$k" 2>/dev/null; wait "$k" 2>/dev/null; [ "$r" = 143 ] && echo "15초 안에 끝나지 않아 멈춤(패킷을 버리는 망일 수 있음)"; return "$r"; }
in15 sh -c 'cd ~ && exec npm ping --fetch-retries=0 --fetch-timeout=10000 --no-update-notifier'   # npx playwright
# pip 이 읽는 설정 전부(PIP_CONFIG_FILE 포함)를 홈 폴더에서 읽는다. install 절이 global 절보다 앞선다
L=$( (cd ~ && { pip config list || pip3 config list || python3.13 -m pip config list || python3.12 -m pip config list || python3.11 -m pip config list || python3 -m pip config list; }) 2>/dev/null) || echo "pip 설정을 읽지 못함(pip 이 없거나 10 미만). 사내 미러를 쓰면 확인 주소를 그 미러로 바꿔 본다"
I="${PIP_INDEX_URL:-$(printf '%s\n' "$L" | sed -n "s/^install\.index-url='\(.*\)'$/\1/p")}"
I="${I:-$(printf '%s\n' "$L" | sed -n "s/^global\.index-url='\(.*\)'$/\1/p")}"
I=$(printf %s "${I:-https://pypi.org/simple}" | sed -E 's#^([A-Za-z][A-Za-z0-9+.-]*://)[^/]*@#\1#; s#/$##')   # 주소의 사용자 정보는 뗌
printf 'url = "%s"\n' "$I/pip/" | curl --ssl-no-revoke -K - -sSI -o /dev/null --connect-timeout 5 --max-time 10   # Python playwright
H="${PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST:-${PLAYWRIGHT_DOWNLOAD_HOST:-https://cdn.playwright.dev}}"   # chromium 내려받기 서버(설치본 playwright-core 1.58.2~1.64 의 기본값)
F="${PLAYWRIGHT_DOWNLOAD_HOST:-https://cdn.playwright.dev}"   # ffmpeg 내려받기 서버(chromium 미러 변수를 따르지 않음)
H=$(printf %s "$H" | sed -E 's#^([A-Za-z][A-Za-z0-9+.-]*://)[^/]*@#\1#; s#/$##'); F=$(printf %s "$F" | sed -E 's#^([A-Za-z][A-Za-z0-9+.-]*://)[^/]*@#\1#; s#/$##')   # 사용자 정보는 뗌
printf 'url = "%s/"\n' "$H" | curl --ssl-no-revoke -K - -sSI -o /dev/null --connect-timeout 5 --max-time 10   # 브라우저(chromium, headless shell)
[ "$F" = "$H" ] || printf 'url = "%s/"\n' "$F" | curl --ssl-no-revoke -K - -sSI -o /dev/null --connect-timeout 5 --max-time 10   # ffmpeg
```

- `npm ping` 은 홈 폴더에서 부른다. 지금 폴더에 있는 프로젝트의 `.npmrc` 가 정한 레지스트리와 토큰을 따르지 않게 하려는 것이다.
- `npm ping` 은 15초 감시(`in15`) 안에서 부른다. 패킷을 버리는 망에서 npm 은 연결에 시간 제한을 두지 않아(`--fetch-timeout` 은 받는 중의 쉼만 잰다) OS 의 연결 재시도가 끝날 때까지 기다린다(Rocky 8.10 실측 130초). 15초 안에 끝나지 않으면 `15초 안에 끝나지 않아 멈춤(패킷을 버리는 망일 수 있음)` 과 종료 143 이다. `--no-update-notifier` 는 npm 이 제 판을 묻는 요청을 하나 더 내지 않게 한다.
- `npm ping` 이 실패하면 ping 에 답하지 않는 사내 미러일 수 있다. `(cd ~ && T=$(mktemp -d) && echo "임시 폴더: $T" && npm view playwright version --fetch-retries=0 --fetch-timeout=10000 --cache "$T" --no-update-notifier)` 도 실패해야 오프라인으로 본다. 이 스킬이 설치할 패키지(`playwright`)를 빈 캐시로 물으므로 옛 값이 나올 수 없다. ping 이 15초 감시에 걸려 멈췄으면(종료 143) 이 확인은 하지 않는다. 같은 레지스트리라 같은 시간을 또 기다린다. 찍힌 임시 폴더는 따로 지운다(`rm -rf "<찍힌 경로>"`). 거절되면 그 경로만 보고한다.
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
- 브라우저(chromium, chromium headless shell, ffmpeg)는 Playwright 의 내려받기 서버에서 받는다(이 PC 의 설치본 playwright-core 1.58.2 에서 1.64 까지 기본값 `https://cdn.playwright.dev`). 막힌 망에서는 `PLAYWRIGHT_DOWNLOAD_HOST` 로 사내 미러를 준다. chromium 만 사내 미러(`PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST`)로 바꾸면 ffmpeg 는 기본 서버에서 받는다. 그래서 확인도 두 서버를 본다(같으면 한 번). 둘 다 바꾸려면 `PLAYWRIGHT_DOWNLOAD_HOST` 를 준다. 확인 없이 받으면 패킷을 버리는 망에서 약 11분(실측 658초) 뒤에 실패한다. Windows 에서도 같은 두 주소(사용자 정보를 뗀 것)를 본다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 블록의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.
- curl 은 닿는데 npm 만 인증서 오류(`UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `SELF_SIGNED_CERT_IN_CHAIN`, `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`)로 실패하면 망은 열려 있고 npm 이 사내 인증서를 믿지 않는 것이다(npm 은 OS 인증서 저장소를 쓰지 않는다). '인증서 문제로 설치하지 않음' 으로 보고하고 `NODE_EXTRA_CA_CERTS=<사내 CA 파일>` 을 안내한다. Node 24 는 `NODE_OPTIONS=--use-system-ca` 도 된다.

## 1. 공유 브라우저 경로 + 환경 (모든 OS 공통)
브라우저를 한 곳에 두고 MCP·스크립트가 `PLAYWRIGHT_BROWSERS_PATH` 로 공유한다.
- **root/sudo 가능**: 공용 경로 `/opt/playwright-browsers` + `/etc/profile.d/playwright.sh`. 그 파일이 이미 다른 자리를 정했고 쓸 수 있으면 그 자리를 그대로 쓴다.
- **macOS, Windows**: 기본 폴더(`~/Library/Caches/ms-playwright`, `%LOCALAPPDATA%\ms-playwright`)를 그대로 쓴다. 변수가 필요 없다.
- **Linux non-root**: 사용자 경로 `~/.cache/ms-playwright`(기본) 또는 `~/playwright-browsers`, env 는 `~/.bashrc`/`~/.zshrc` 에 export.
```bash
# Linux non-root 예
export PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright"
case "${SHELL:-}" in */zsh) RC_FILE="${ZDOTDIR:-$HOME}/.zshrc" ;; *) RC_FILE="$HOME/.bashrc" ;; esac
O=$(sed -nE "s/^[^#]*PLAYWRIGHT_BROWSERS_PATH=(\"([^\"]*)\"|'([^']*)'|([^ ;]*)).*/\2\3\4/p" "$RC_FILE" 2>/dev/null | tail -1)   # 전부터 적힌 자리
case "$O" in
  "") if echo 'export PLAYWRIGHT_BROWSERS_PATH=$HOME/.cache/ms-playwright' >> "$RC_FILE"; then L="이번에 PLAYWRIGHT_BROWSERS_PATH 줄을 더함. 되돌리려면 그 줄을 지움"; else L="쓰지 못함(오류는 이 명령 출력의 앞줄)"; fi ;;
  '$HOME/.cache/ms-playwright' | '${HOME}/.cache/ms-playwright' | '~/.cache/ms-playwright' | "$PLAYWRIGHT_BROWSERS_PATH") L="이 명령 전에 이미 같은 자리($O)가 적혀 있어 바꾸지 않음" ;;
  *) L="이 명령 전에 이미 다른 자리($O)가 적혀 있어 바꾸지 않음. 새 터미널은 그 자리를 보고, 이번에 받는 자리는 $PLAYWRIGHT_BROWSERS_PATH" ;;
esac
printf '%s\n' "답에 그대로 옮길 줄: $RC_FILE: $L"
```

## 2. 브라우저 설치 (Node vs Python · conda 없으면 venv)
- **Node 경로(권장·간단)**: `npx playwright install chromium` (Ubuntu, Debian 에서 root면 `--with-deps` 로 OS 라이브러리까지. Rocky, RHEL 에서는 `--with-deps` 가 `apt-get` 만 불러 실패하므로 §3 의 dnf 줄을 먼저). playwright 1.64 는 Node 20 이상에서만 돌므로 `node -v` 가 그보다 낮으면 Node 를 먼저 올린다(`setup-node`). Node 없으면 `setup-node` 먼저(Linux 의 libatomic 확인 포함).
- **Python venv(conda 없을 때)**:
  ```bash
  (cd ~ && python3 -m venv ~/.venvs/playwright)   # 홈에서: -c, -m, 표준 입력 스크립트는 지금 폴더의 모듈을 먼저 불러온다
  ~/.venvs/playwright/bin/pip install -U pip playwright
  ~/.venvs/playwright/bin/playwright install chromium
  ```
- **conda 있으면(원 레시피)**:
  ```bash
  conda create -y -n playwright python=3.11
  conda run -n playwright pip install playwright
  conda run -n playwright playwright install chromium
  ```

## 3. OS별 분기

### macOS (Darwin)
GUI 라이브러리·headless 모두 OS 내장 → `npx playwright install chromium` 만으로 동작(Xvfb 불필요).

### Windows
native: `npx playwright install chromium` (headless Chromium 동작, Xvfb 불필요). 가상 디스플레이를 가정하는 일부 스킬은 **WSL2** 권장. `wget` 부재 시 `curl`/`git clone` 사용.

### Debian / Ubuntu
- root/sudo: `npx playwright install --with-deps chromium` (apt 의존성 자동) — 가장 쉬움.
- non-root: 시스템 라이브러리 설치 불가 → 라이브러리가 이미 있으면 브라우저만 설치(§2). 없으면 `xvfb-run` + libs 가 깔린 환경/컨테이너 필요(정직 안내).

### RHEL8 / Rocky8 / CentOS8 (Playwright 공식 미지원)
`npx playwright install` 은 ubuntu24.04 폴백 빌드 + 경고가 뜬다 → **라이브러리는 dnf로, 브라우저는 §2(conda/venv)로** 분리.
- **root/sudo (검증된 레시피)**:
  ```bash
  F=/etc/profile.d/playwright.sh
  # 일반 사용자로 쓸 수 있는지. 폴더가 777 이어도 상위 폴더가 막혀 있으면 들어가지 못함
  can() { if [ "$(id -u)" = 0 ]; then runuser -u nobody -- test -w "${1}"; else test -w "${1}"; fi; }
  B=$(unset PLAYWRIGHT_BROWSERS_PATH; [ -r "$F" ] && . "$F" >/dev/null 2>&1; echo "${PLAYWRIGHT_BROWSERS_PATH:-}")   # 전에 정한 자리(예: /app/playwright-browsers)
  [ -n "$B" ] && can "$B" || { B=/opt/playwright-browsers; A="폴더가 없었음"; [ ! -e "$B" ] || A=$(stat -c %a "$B" 2>/dev/null) || A="재지 못함"
    sudo mkdir -p "$B" && sudo chmod -R 777 "$B" && echo "답에 그대로 옮길 줄: $B: 안의 것까지 권한을 777 로 바꿈(누구나 쓸 수 있음. 전: $A). 되돌리는 명령: \`sudo chmod -R go-w $B\`"; }
  if can "$B"; then
    echo "브라우저 자리: $B"
    sudo tee "$F" >/dev/null <<PW
export PLAYWRIGHT_BROWSERS_PATH=$B
export DISPLAY=:99
PW
    sudo chmod 644 "$F"
  else echo "$B 에 일반 사용자로 쓸 수 없음. 멈추고 상위 폴더의 권한을 봄(namei -l $B)"; fi

  # X11/GTK 런타임 라이브러리
  sudo dnf install -y alsa-lib atk at-spi2-atk at-spi2-core cairo cups-libs \
    dbus-glib fontconfig freetype gdk-pixbuf2 glib2 gtk3 libdrm libX11 \
    libXcomposite libXcursor libXdamage libXext libXfixes libXi libXrandr \
    libXrender libXScrnSaver libXtst libxkbcommon mesa-libgbm pango nss nspr \
    xorg-x11-server-Xvfb liberation-fonts dejavu-sans-fonts \
    google-noto-sans-cjk-ttc-fonts   # 한글 글꼴. 없으면 캡처한 화면에 한글이 나오지 않음
  ```
  Xvfb 가상 디스플레이 = **systemd 서비스**:
  ```bash
  id xvfb &>/dev/null || sudo useradd -r -s /sbin/nologin -c "Xvfb service" xvfb
  sudo tee /etc/systemd/system/xvfb.service >/dev/null <<'XVFB'
[Unit]
Description=X Virtual Framebuffer Service
After=network.target
[Service]
Type=simple
User=xvfb
Group=xvfb
ExecStart=/usr/bin/Xvfb :99 -screen 0 1920x1080x24 -ac +extension GLX +render -noreset
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
XVFB
  sudo systemctl daemon-reload && sudo systemctl enable --now xvfb.service
  systemctl is-active xvfb.service   # active
  ```
  그다음 `. /etc/profile.d/playwright.sh` 를 한 셸에서 §2(venv 또는 conda)로 브라우저를 설치하고 `ls "$PLAYWRIGHT_BROWSERS_PATH" | grep -i chromium`.
- **non-root 폴백 (sudo 불가)**:
  - 라이브러리: 시스템에 이미 있으면 OK. 없으면 dnf 불가 → **관리자에게 위 dnf 목록 요청**(정직 보고; 가짜 성공 금지). conda/venv 가 일부 libs 를 가져오기도 함.
  - Xvfb: systemd 대신 **`xvfb-run` / 백그라운드 Xvfb / `systemctl --user`**:
    ```bash
    # (a) 명령을 가상 디스플레이로 감싸기
    command -v xvfb-run >/dev/null && xvfb-run -a -s "-screen 0 1920x1080x24" <명령>
    # (b) 백그라운드 Xvfb + DISPLAY
    (command -v Xvfb >/dev/null && Xvfb :99 -screen 0 1920x1080x24 -ac +extension GLX +render -noreset >/dev/null 2>&1 &) ; export DISPLAY=:99
    # (c) user systemd: ~/.config/systemd/user/xvfb.service 에 동일 ExecStart 후
    #     systemctl --user daemon-reload && systemctl --user enable --now xvfb
    ```
  - env: `/etc/profile.d` 대신 `~/.bashrc` 에 `PLAYWRIGHT_BROWSERS_PATH`·`DISPLAY=:99` export.

## 4. 검증 (보고 의무)
```bash
[ "$(uname -s)" = Linux ] && { ps -C Xvfb -o args= 2>/dev/null | grep -q ":99" && { export DISPLAY="${DISPLAY:-:99}"; echo "Xvfb :99 up"; } || echo "Xvfb down (화면을 띄우는 headed 실행에만 필요, §3)"; }
[ "$(uname -s)" = Linux ] && { fc-list ':charset=ac00' file 2>/dev/null | grep -q . && echo "한글 글꼴 있음" || echo "fontconfig 나 한글 글꼴 없음(3절의 Linux 줄로 설치). 글자가 안 그려져도 오류가 나지 않음"; }
grep -qs 'platform:el8' /etc/os-release && echo "지원: RHEL 8 계열은 Playwright 의 공식 지원 밖(ubuntu24.04 용 빌드로 돎). Playwright 를 올리면 뜨지 않을 수 있음"
# headed: 화면을 띄우는 Chromium 을 실제로 띄웠다 닫는다. "headed launch OK", "headed launch 실패", "headed: 재지 않음" 가운데 한 줄이 나온다
bash "<S>/scripts/headed-check.sh" npx --no playwright   # venv: ~/.venvs/playwright/bin/playwright, conda: conda run -n playwright playwright
# headless: 실제로 띄워 빈 화면을 찍는다. §2 에서 깐 길의 줄 하나만 돌린다(--version 은 브라우저를 띄우지 않는다)
S=$(mktemp -d); echo "임시 폴더: $S"
npx playwright screenshot about:blank "$S/a.png" && echo "headless launch OK"                                 # Node
(cd ~ && ~/.venvs/playwright/bin/playwright screenshot about:blank "$S/a.png") && echo "headless launch OK"   # venv
conda run -n playwright playwright screenshot about:blank "$S/a.png" && echo "headless launch OK"             # conda
```
`<S>` 는 이 스킬 폴더의 절대 경로다. **`playwright screenshot` 은 `DISPLAY` 가 있어도 늘 headless 로 뜬다.** headed 가 된다는 말은 `headed launch OK` 줄이 나왔을 때만 적고, 확인 명령에 다른 이름표를 붙이지 않는다. `xvfb-run` 을 쓰는 PC 는 그 줄 앞에 `xvfb-run -a` 를 붙인다.

Windows PowerShell 에서는 `npx playwright screenshot about:blank "$env:TEMP\pw-check.png"; $LASTEXITCODE` 가 0 이면 headless 로 뜬 것이다. headed 는 재지 않는다. 판은 `npx --no playwright install --dry-run chromium` 이 낸다(내려받지 않음).

새 터미널에 관한 말은 아래 줄이 새 셸에서 잰 것만 적는다. 뒤의 "새 터미널에서 되나" 에도 그때 다시 돌린다. 재지 않은 셸은 말하지 않는다.
```bash
P='npx --no playwright'   # venv: ~/.venvs/playwright/bin/playwright, conda: conda run -n playwright playwright
H="<S>/scripts/headed-check.sh"; S=$(mktemp -d); echo "임시 폴더: $S"; case "${SHELL:-}" in */bash | */zsh) Z=$SHELL ;; *) Z=bash ;; esac
for o in -lic $([ "$(uname -s)" = Darwin ] || echo -ic); do   # 로그인 셸과, Linux 는 로그인이 아닌 셸도
  echo "새 셸(${Z##*/} $o)"
  env -u PLAYWRIGHT_BROWSERS_PATH -u DISPLAY PATH=/usr/local/bin:/usr/bin:/bin P="$P" S="$S" H="$H" "$Z" "$o" 'cd ~; echo "PLAYWRIGHT_BROWSERS_PATH=${PLAYWRIGHT_BROWSERS_PATH:-설정 안 함}"
    if eval "$P screenshot about:blank \"$S/a.png\""; then echo "headless launch OK"; else echo "headless launch 실패, 종료 $?"; fi
    eval "bash \"$H\" $P"   # headed. 이 셸의 설정이 DISPLAY 를 정하지 않으면 "재지 않음"
    eval "$P install --dry-run chromium" | grep -iE "^[^ ].*chrom|location:.*chrom"' < /dev/null   # 이 Playwright 가 쓰는 판과 자리. 내려받지 않음
done
```
찍힌 임시 폴더는 결과를 본 뒤(실패했어도) 따로 지운다: `rm -rf "<찍힌 경로>"`. 확인과 한 명령에 묶으면 `codex exec` 가 전체를 거절한다. 지우기가 거절되면 그 경로만 보고한다.

마지막 보고는 이 틀로 쓴다. 이미 있어서 설치하지 않았을 때도 같다.
```
변경: <설치 항목, env 파일, 위 명령이 낸 `답에 그대로 옮길 줄:` 뒤의 글 모두. 없으면 "없음">
브라우저 자리: <폴더>, PLAYWRIGHT_BROWSERS_PATH=<값. 기본 폴더라 정하지 않았으면 "설정 안 함">
지원: <위 확인이 찍은 "지원:" 줄 그대로. 찍히지 않았으면 이 줄을 뺌>
Evidence: <위 출력>
검증 headless: <headless launch OK, 또는 오류와 종료 코드>
검증 headed: <위 확인이 찍은 headed 줄 그대로. 찍히지 않았으면 "재지 않음">
새 터미널: <새 셸마다 찍힌 값, headless 결과, headed 줄 그대로, 판>
Unknown: <빠진 라이브러리, 관리자에게 요청할 것 등>
```

## 함정
- **RHEL8 `npx playwright install` 경고**: ubuntu24.04 폴백 빌드라 라이브러리 불일치 가능 → dnf 라이브러리(§3) + 별도 브라우저(§2)가 안전.
- **non-root 라이브러리 벽**: 시스템 `.so` 부재는 user-space로 못 넘기도 함 → 정직히 "관리자 dnf 필요" 보고(가짜 성공 금지).
- **DISPLAY 미설정**: headless 는 `DISPLAY` 도 Xvfb 도 필요 없다(Rocky 8.10 실측). Linux 에서 화면을 띄우는 headed 실행만 `DISPLAY` 가 없거나 Xvfb 가 죽으면 launch 가 실패한다. 그때 §3 을 본다.
- **env 미적용**: `/etc/profile.d`·`~/.bashrc` 는 새 셸에만 적용(RHEL 계열의 기본 `~/.bashrc` 는 `/etc/bashrc` 를 거쳐 `/etc/profile.d` 도 읽으므로 로그인 셸이 아니어도 됨) → 현재 셸엔 `source` 하거나 명령에 인라인 `DISPLAY=:99 PLAYWRIGHT_BROWSERS_PATH=… ` export.
- **MCP 공유**: `@playwright/mcp` 등은 같은 `PLAYWRIGHT_BROWSERS_PATH` env 면 동일 브라우저를 공유 → 중복 설치 불필요.
