---
name: motion-graphic-setup
description: "모션 그래픽을 만드는 hyperframes 의 전제 조건을 갖춤. Node 22 이상, ffmpeg(OS 패키지 먼저, 안 되면 프로젝트 안 ffmpeg-static), git 을 설치. 이어서 `npx hyperframes` 의 `skills update`, `doctor` 를 차례로 실행. 'motion-graphic-setup'/'모션 그래픽 설치'/'hyperframes 설치' 또는 `/banker:setup` 시 사용."
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'echo \" >/dev/null; set -f; IFS=; exec sh $CLAUDE_PLUGIN_ROOT/hooks/with-node.sh reply-check.mjs setup-check. #\" | Out-Null; if (!(gcm node -ea 0)) { $env:Path += ";$env:ProgramFiles\nodejs;C:\nvm4w\nodejs" }; if (gcm node -ea 0) { node "$env:CLAUDE_PLUGIN_ROOT/hooks/run.cjs" "$env:CLAUDE_PLUGIN_ROOT/hooks/reply-check.mjs" setup-check. }'
          timeout: 10
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# motion-graphic-setup — hyperframes(모션 그래픽 CLI) 설치

무료(free) 모션 그래픽 제작 도구 hyperframes 의 실행 전제조건을 설치한다.
hyperframes 는 Node.js CLI 로, HTML/CSS/GSAP 로 만든 애니메이션을 headless Chrome + ffmpeg 로 MP4/투명 오버레이 비디오로 렌더링한다.
실제 모션 그래픽 제작은 `motion-graphic-make` 스킬(`/hyperframes` 스킬에 위임)이 담당하고, 이 스킬은 그 전제조건만 갖춘다.
**OS·arch·기존 설치 여부를 먼저 감지**해 알맞은 경로를 고른다.
이미 도는 것은 다시 깔지 않고 모자란 것만 깐다(0절의 판정). 답변은 한글(기술 토큰 영문).

## 0. 감지 (먼저, 추정 금지)
```bash
echo "OS=$(uname -s)"
echo "ARCH=$(uname -m)"
[ -f /etc/os-release ] && . /etc/os-release && echo "distro=$ID ${VERSION_ID}"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ;; *) A="암호가 필요함(sudo 줄은 사용자가 직접 돌려야 함)"; command -v sudo >/dev/null || A="sudo 없음"; sudo -n true 2>/dev/null && A="암호 없이 됨"; [ "$(id -u)" != 0 ] || A="이미 root(sudo 가 없으면 떼고 돌림)"
  echo "관리자 권한: $A" ;; esac   # sudo 줄에만 필요함(brew 는 아님). sudo -n -v 는 NOPASSWD 여도 실패할 수 있어 쓰지 않음
command -v node   >/dev/null && echo "node=$(node -v)"        || echo "node=미설치"
command -v npx    >/dev/null && echo "npx=yes"                 || echo "npx=미설치"
command -v npm    >/dev/null && echo "npm=$(npm -v)"           || echo "npm=미설치"
command -v ffmpeg >/dev/null && ffmpeg -version 2>&1 | head -1 || echo "ffmpeg=미설치"
git --version 2>/dev/null || echo "git=미설치"
N=$(node -v 2>/dev/null); M=$(npm -v 2>/dev/null); OK=; F=
case "$N" in v2[2-9].*|v[3-9][0-9].*|v[1-9][0-9][0-9].*) [ -z "$M" ] || OK=1 ;; esac   # node 22 이상이고 npm 도 돎
[ -n "$OK" ] && echo "판정: 이미 있음 - Node(1절을 하지 않음). node $N, npm $M" || echo "판정: 설치 필요 - Node(1절). node ${N:-없음}, npm ${M:-없음} (node 22 이상과 npm 이 함께 있어야 함)"
for c in "${HYPERFRAMES_FFMPEG_PATH:-ffmpeg}" "${HYPERFRAMES_FFPROBE_PATH:-ffprobe}"; do "$c" -version >/dev/null 2>&1 || F="$F ${c##*/}"; done
[ -z "$F" ] && echo "판정: 이미 있음 - ffmpeg, ffprobe(2절을 하지 않음)" || echo "판정: 설치 필요 - ffmpeg(2절). 돌지 않는 것:$F"
git --version >/dev/null 2>&1 && echo "판정: 이미 있음 - git" || echo "판정: 설치 필요 - git(3절의 표)"
```
```powershell
$PSVersionTable.PSVersion
winget --version
if (Get-Command node -ErrorAction SilentlyContinue) { node -v } else { "node: 미설치" }
if (Get-Command ffmpeg -ErrorAction SilentlyContinue) { (ffmpeg -version)[0] } else { "ffmpeg: 미설치" }
if (Get-Command git -ErrorAction SilentlyContinue) { git --version } else { "git: 미설치" }
$n = if (Get-Command node -ErrorAction SilentlyContinue) { node -v 2>$null }
$m = if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { npm.cmd -v 2>$null }   # npm.ps1 은 실행 정책에 막힐 수 있음
if ("$n" -match '^v(\d+)\.' -and [int]$Matches[1] -ge 22 -and $m) { "판정: 이미 있음 - Node(1절을 하지 않음). node $n, npm $m" }
else { "판정: 설치 필요 - Node(1절). node $(if ($n) { $n } else { '없음' }), npm $(if ($m) { $m } else { '없음' }) (node 22 이상과 npm 이 함께 있어야 함)" }
$ff = if ($env:HYPERFRAMES_FFMPEG_PATH) { $env:HYPERFRAMES_FFMPEG_PATH } else { 'ffmpeg' }; $fp = if ($env:HYPERFRAMES_FFPROBE_PATH) { $env:HYPERFRAMES_FFPROBE_PATH } else { 'ffprobe' }
$f = @($ff, $fp | Where-Object { -not ((Get-Command $_ -ErrorAction SilentlyContinue) -and "$(& $_ -version 2>$null)") } | ForEach-Object { Split-Path $_ -Leaf })
if ($f) { "판정: 설치 필요 - ffmpeg(2절). 돌지 않는 것: $($f -join ' ')" } else { '판정: 이미 있음 - ffmpeg, ffprobe(2절을 하지 않음)' }
if ((Get-Command git -ErrorAction SilentlyContinue) -and "$(git --version 2>$null)") { '판정: 이미 있음 - git' } else { '판정: 설치 필요 - git(3절의 표)' }
```
**판정은 도구마다 따로다.** `이미 있음` 인 도구의 설치 절은 하지 않고, `설치 필요` 인 것만 그 절로 깐다. ffmpeg 이나 hyperframes 가 없는 것은 Node 를 새로 깔 까닭이 아니다. 새로 깔라고 분명히 말한 것만 예외다. `/banker:setup` 의 목록에서 이 항목을 고른 것은 그런 말이 아니다.

**이미 설치 확인**: `node -v` 가 22 이상 **이고** `ffmpeg` 가 존재 **이고** hyperframes 진단과 스킬셋 확인이 통과하면, 아래 §1~§3 은 건너뛰고 §4 검증만 수행한다.
- 진단은 전역 설치가 있으면 `hyperframes doctor` 다. 없으면 아래 네트워크 확인이 통과한 뒤에만 `npx hyperframes doctor` 를 부른다. 깔린 것이 없는 `npx` 는 패키지를 받으려 해, 오프라인이면 약 70초 뒤 실패하고 그 실패가 "미설치" 로 읽힌다.
- 스킬셋 확인은 같은 방법으로 부르는 `skills check` 다(종료 0 이면 깔려 있고 최신). `doctor` 는 스킬셋이 없어도 통과한다(0.8.216 실측).
- 전역 설치가 없고 네트워크 확인이 실패하면 진단하지 않는다. hyperframes 는 "오프라인이라 확인하지 못함" 으로 둔다.

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 닿는지 먼저 본다(curl 은 10초, npm 은 15초 안). 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
in15() { "$@" & p=$!; ( sleep 15 && kill "$p" ) > /dev/null 2>&1 & k=$!; wait "$p" 2>/dev/null; r=$?; kill "$k" 2>/dev/null; wait "$k" 2>/dev/null; [ "$r" = 143 ] && echo "15초 안에 끝나지 않아 멈춤(패킷을 버리는 망일 수 있음)"; return "$r"; }
in15 sh -c 'cd ~ && exec npm ping --fetch-retries=0 --fetch-timeout=10000 --no-update-notifier'                            # hyperframes(npx), ffmpeg-static
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://deb.nodesource.com   # Ubuntu, Debian 의 NodeSource 저장소
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://rpm.nodesource.com   # RHEL, Rocky 의 NodeSource 저장소
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://download1.rpmfusion.org   # RHEL, Rocky 의 ffmpeg(RPM Fusion 저장소 rpm)
```

- `npm ping` 은 홈 폴더에서 부른다. 지금 폴더에 있는 프로젝트의 `.npmrc` 가 정한 레지스트리와 토큰을 따르지 않게 하려는 것이다.
- `npm ping` 은 15초 감시(`in15`) 안에서 부른다. 패킷을 버리는 망에서 npm 은 연결에 시간 제한을 두지 않아(`--fetch-timeout` 은 받는 중의 쉼만 잰다) OS 의 연결 재시도가 끝날 때까지 기다린다(Rocky 8.10 실측 130초). 15초 안에 끝나지 않으면 `15초 안에 끝나지 않아 멈춤(패킷을 버리는 망일 수 있음)` 과 종료 143 이다. `--no-update-notifier` 는 npm 이 제 판을 묻는 요청을 하나 더 내지 않게 한다.
- `npm ping` 이 실패하면 ping 에 답하지 않는 사내 미러일 수 있다. `(cd ~ && T=$(mktemp -d) && echo "임시 폴더: $T" && npm view hyperframes version --fetch-retries=0 --fetch-timeout=10000 --cache "$T" --no-update-notifier)` 도 실패해야 오프라인으로 본다. 이 스킬이 설치할 패키지(`hyperframes`)를 빈 캐시로 물으므로 옛 값이 나올 수 없다. ping 이 15초 감시에 걸려 멈췄으면(종료 143) 이 확인은 하지 않는다. 같은 레지스트리라 같은 시간을 또 기다린다. 찍힌 임시 폴더는 따로 지운다(`rm -rf "<찍힌 경로>"`). 거절되면 그 경로만 보고한다.
- `npm` 이 없으면(명령 없음) 오프라인이 아니라 확인하지 못한 것이다. Node 를 먼저 갖춘다(`setup-node`).
- `npm ping` 은 npm 의 프록시 설정(`proxy`, `https-proxy`)을 따른다. 사내 미러만 열린 망이면 그 미러가 쓰이는지 npm 설정을 본다.
- `curl -sSI` 는 머리만 받는다(본문을 받지 않음). 닿지 못하면 종료 코드가 0 이 아니다(HTTP 상태와 관계없음). 종료 127 은 `curl` 이 없는 것이라 오프라인이 아니다. OS 꾸러미 관리자로 깔고 다시 보거나, 깔 수 없으면 "curl 이 없어 확인하지 못함" 으로 적는다. `curl` 은 `HTTPS_PROXY` 를 따른다. 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 Git Bash curl 도 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 폐지 확인이 실패하면 종료 60 이다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS curl 8.7.1, Rocky 8.10 curl 7.61.1 실측).
- Windows PowerShell 에서는 같은 주소를 `curl.exe --ssl-no-revoke -sSI -o NUL --connect-timeout 5 --max-time 10 <주소>` 로 보고 `$LASTEXITCODE` 가 0 인지 본다(PowerShell 5.1 의 `curl` 은 `Invoke-WebRequest` 별칭이다). `curl.exe` 는 Windows 시스템 프록시를 따르지 않고 `HTTPS_PROXY` 만 따른다. `--ssl-no-revoke` 는 폐지 목록 서버에 닿지 못하는 망에서 Schannel 의 폐지 확인 실패를 오프라인으로 읽지 않게 한다. 닿는지만 보고 받은 내용은 쓰지 않으므로 이 확인에만 준다. `curl.exe` 가 없으면 `$LASTEXITCODE` 에 앞 명령의 값이 남으므로 `Get-Command curl.exe -ErrorAction SilentlyContinue` 로 먼저 보고, 없으면 확인하지 못한 것으로 적는다. `npm ping` 은 `Push-Location ~; npm ping --fetch-retries=0 --fetch-timeout=10000 --no-update-notifier; Pop-Location` 처럼 홈에서 부르고 돌아온다(돌아오지 않으면 뒤 단계가 프로젝트가 아니라 홈에서 돈다). PowerShell 에는 15초 감시를 두지 않는다(Windows 의 연결 시간 제한은 약 21초로 알려져 있다. 미실측).
- 사내 미러만 열린 망이면 확인 주소를 그 미러로 바꿔 본다.
- OS 패키지 관리자(dnf, apt, brew, winget)의 단계는 자기 설정의 미러를 쓰므로 이 확인과 관계없이 시도하고, 실패하면 그 단계를 실패로 보고한다.
  - 패킷을 버리거나 답하지 않는 망에서 dnf 는 저장소마다 약 2분(SYN 을 버리는 망 실측 121초), apt 는 원천마다 약 4분(답하지 않는 원천 실측 247초) 기다린 뒤 실패로 끝난다. 시간 제한은 관리자 설정을 따르므로 이 스킬이 바꾸지 않는다.
  - `apt-get update` 는 받지 못해도 종료 0 이다. 출력의 `W: Failed to fetch` 가 있으면 그 단계를 실패로 보고한다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 블록의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.
- curl 은 닿는데 npm 만 인증서 오류(`UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `SELF_SIGNED_CERT_IN_CHAIN`, `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`)로 실패하면 망은 열려 있고 npm 이 사내 인증서를 믿지 않는 것이다(npm 은 OS 인증서 저장소를 쓰지 않는다). '인증서 문제로 설치하지 않음' 으로 보고하고 `NODE_EXTRA_CA_CERTS=<사내 CA 파일>` 을 안내한다. Node 24 는 `NODE_OPTIONS=--use-system-ca` 도 된다.

## 1. Node ≥22 확보
목적은 Node>=22 확보이지 특정 설치 경로 강제가 아니다.
0절의 판정이 `설치 필요 - Node` 일 때만 이 절을 한다. 22 이상의 Node 가 이미 돌면 새 판을 깔거나 기본 버전을 바꾸지 않는다.
22 미만이나 npm 없는 Node 를 nvm 등 버전 매니저로 관리 중이면 `nvm install --lts && nvm alias default 'lts/*'` 로 충분하다(Linux 는 `setup-node` 1~3절의 libatomic 줄을 먼저. 멀티버전 관리·RHEL8 glibc 사전확인 등 상세 절차는 `setup-node` 스킬 참조).

### macOS (Apple Silicon / Intel)
```bash
bash "<S>/scripts/brew-bottle.sh" node && node -v
```
`<S>` 는 이 스킬 폴더의 절대 경로다. 이 명령이 묶음이 있는지 보고 깔기까지 하므로 `brew install` 을 따로 치지 않는다. 소스로 빌드해야 하면(묶음이 없는 Intel Mac) 깔지 않고 종료 3 으로 끝난다.
종료 3 이면 llvm, rust 까지 소스로 빌드하게 되므로 `setup-node` 로 위임한다.
Apple Silicon(`/opt/homebrew`)·Intel(`/usr/local`) 차이는 `brew` 가 자동 흡수 — 스크립트는 두 아키텍처에 동일 적용.

### Linux — Ubuntu / Debian
```bash
T=$(mktemp -d); echo "임시 폴더: $T"
curl -fsSL --connect-timeout 10 --max-time 120 -o "$T/nodesource.sh" https://deb.nodesource.com/setup_22.x \
  && sudo -E bash "$T/nodesource.sh" && sudo apt-get install -y nodejs
node -v
```
찍힌 임시 폴더는 결과를 본 뒤(실패했어도) 따로 지운다: `rm -rf "<찍힌 경로>"`. 설치와 한 명령에 묶으면 `codex exec` 가 전체를 거절한다. 지우기가 거절되면 설치는 그대로 두고 그 경로만 보고한다.
설치 스크립트는 파일로 받고, 받았을 때만 실행한다. 받기에 실패하면 그 뒤 단계는 돌지 않는다(셸에 바로 넘기면 받기가 실패해도 종료 0 이 된다).
배포 기본 apt 저장소의 `nodejs` 는 버전이 낮은 경우가 많아 NodeSource 22.x 저장소를 사용한다.

### Linux — RHEL8 / Rocky8
⚠️ dnf AppStream 모듈의 `nodejs` 스트림은 미러 구성에 따라 22 미만일 수 있다 — 사전 확인: `dnf module list nodejs`.
```bash
sudo dnf module reset -y nodejs
ok=
if sudo dnf module enable -y nodejs:22 2>/dev/null; then ok=1
else
  T=$(mktemp -d); echo "임시 폴더: $T"
  curl -fsSL --connect-timeout 10 --max-time 120 -o "$T/nodesource.sh" https://rpm.nodesource.com/setup_22.x \
    && sudo -E bash "$T/nodesource.sh" && ok=1
fi
if [ "$ok" = 1 ]; then sudo dnf install -y nodejs && if command -v npm >/dev/null; then L="nodejs 에 딸려 옴"; elif sudo dnf install -y npm; then L="이번에 깖"; else L="못 깖"; fi && echo "답에 그대로 옮길 줄: npm: $L"; else echo "Node 22 저장소(AppStream 22 스트림, NodeSource)를 갖추지 못해 nodejs 를 설치하지 않음. setup-node 로 위임"; fi
node -v; npm -v
```
찍힌 임시 폴더는 위와 같이 따로 지운다(`rm -rf "<찍힌 경로>"`).
AppStream 22 스트림의 `nodejs` 에는 npm 이 없어 따로 깐다. NodeSource 의 `nodejs` 에는 npm 이 들어 있다. 그때 한 명령에 `nodejs npm` 을 함께 적으면 배포판의 옛 npm 과 부딪혀 아무것도 깔리지 않는다(빈 Rocky 8 컨테이너 실측).
두 원천이 다 실패하면 배포판 기본 스트림(RHEL8 은 22 미만)을 깔지 않는다.
22 스트림이 없거나 sudo 가 불가하면 **`setup-node` 스킬로 위임**(nvm 경로, RHEL8 glibc 2.28 사전확인 포함) — 이쪽이 더 안전하다.

### Windows
```powershell
winget install --id OpenJS.NodeJS.LTS -e
node -v
```
여러 Node 버전을 넘나들어야 하면 nvm-windows: `winget install --id CoreyButler.NVMforWindows -e` 후 `nvm install lts && nvm use <설치된 버전>`.
> ⚠️ winget Node 와 nvm-windows 를 동시에 설치하지 않는다(PATH 충돌 — 상세는 `setup-node` 함정 참조).

**위 경로가 모두 막히면(권한 없음·미러 문제 등) → `setup-node` 스킬로 위임한다.**

## 2. ffmpeg 확보
hyperframes 렌더러(headless Chrome 캡처 + ffmpeg 인코딩)가 요구하는 `ffmpeg` 와 `ffprobe` 실행 파일을 확보한다. 시스템 패키지에는 둘 다 들어 있다.
1순위는 시스템 패키지, 2순위(권한 없음, 저장소 미제공)는 프로젝트-로컬 npm 폴백(`ffmpeg-static` 과 `@ffprobe-installer/ffprobe`)이다.
오프라인이면 `ffmpeg-static` 도 받을 수 없다(npm 설치에 네트워크가 필요하다). 미리 받아 둔 ffmpeg 실행 파일의 절대 경로를 `export HYPERFRAMES_FFMPEG_PATH=<절대 경로>` 로, ffprobe 는 `export HYPERFRAMES_FFPROBE_PATH=<절대 경로>` 로 준다.

**★ banker 플러그인 자체(스킬 파일·npm 패키지 배포물)에는 ffmpeg 바이너리를 절대 번들하지 않는다.** 아래 폴백은 사용자 프로젝트의 `node_modules` 에만 설치된다.

### macOS
```bash
bash "<S>/scripts/brew-bottle.sh" ffmpeg && ffmpeg -version | head -1
```
종료 3 이면 깔지 않은 것이다. 소스로 빌드하지 않고 아래 폴백(`ffmpeg-static`)을 쓴다.

### Linux — Ubuntu / Debian
```bash
sudo apt-get install -y ffmpeg
ffmpeg -version | head -1
```

### Linux — RHEL8 / Rocky8
⚠️ 기본 BaseOS/AppStream 저장소에는 `ffmpeg` 가 없다(라이선스 문제로 RPM Fusion 필요).
```bash
sudo dnf install -y https://download1.rpmfusion.org/free/el/rpmfusion-free-release-8.noarch.rpm
sudo dnf config-manager --set-enabled powertools   # ffmpeg 가 쓰는 SDL2 가 이 저장소에 있음
sudo dnf install -y ffmpeg
ffmpeg -version | head -1
```
- `powertools` 를 켜지 않으면 마지막 설치가 `nothing provides libSDL2-2.0.so.0()(64bit)` 로 실패한다(빈 Rocky 8 컨테이너 실측).
- Rocky 9 는 첫 줄 주소의 `8` 을 `9` 로, `powertools` 를 `crb` 로 바꾼다(빈 Rocky 9 컨테이너 실측).
- RHEL 에는 `powertools` 저장소가 없다. EPEL 과 CodeReady Builder(`codeready-builder-for-rhel-8-x86_64-rpms`)를 먼저 켠다(RHEL 에서는 확인하지 않음).

사내망/에어갭 등으로 RPM Fusion 접근이 막히면 dnf 를 포기하고 바로 아래 폴백으로 진행한다.

### Windows
```powershell
winget install --id Gyan.FFmpeg -e
ffmpeg -version
```

### 폴백 — project-local `ffmpeg-static` (시스템 패키지 설치가 불가할 때만)
```bash
npm install --no-save ffmpeg-static @ffprobe-installer/ffprobe
export HYPERFRAMES_FFMPEG_PATH="$(node -e "console.log(require('ffmpeg-static'))")"
export HYPERFRAMES_FFPROBE_PATH="$(node -e "console.log(require('@ffprobe-installer/ffprobe').path)")"
"$HYPERFRAMES_FFMPEG_PATH" -version | head -1
"$HYPERFRAMES_FFPROBE_PATH" -version | head -1
```
- `--no-save`: 전역이 아니라 **현재 프로젝트의 `node_modules`** 에만 받는다 — 사용자 워크스페이스 소관이며 banker 플러그인 소관이 아니다.
- hyperframes 0.8.216 은 `FFMPEG_PATH` 를 읽지 않고, ffprobe 가 없으면 `render` 가 `FFprobe not found` 로 종료 1 이다(Windows 실측 2026-12-25). `ffmpeg-static` 에는 ffprobe 가 없어 둘을 함께 받는다.
- hyperframes 가 이 바이너리를 인식하는지는 §3 의 `doctor` 로 확인한다.
- 재강조: 이 폴백은 사용자 프로젝트에 설치되는 npm 의존성일 뿐, banker 플러그인 저장소(`skills/`)나 배포 아티팩트에는 어떤 ffmpeg 바이너리도 포함되지 않는다.

## 3. hyperframes 설치 · 최신화
스킬셋은 git 으로 받는다. `git --version` 이 되지 않으면 먼저 설치한다.

| OS | git 설치 |
|---|---|
| macOS | `xcode-select --install` (뜨는 창에서 설치. git 이 명령줄 도구에 들어 있어 소스 빌드가 없음) |
| Ubuntu, Debian | `sudo apt-get install -y git` |
| RHEL, Rocky | `sudo dnf install -y git` |
| Windows | `winget install --id Git.Git -e` (새 셸부터 잡힘) |

git 을 설치할 수 없으면 `skills update` 를 부르지 않고 "git 이 없어 스킬셋을 설치하지 않음" 으로 보고한다.

전역 설치가 없으면 어느 단계에서나 `npx hyperframes <명령>` 으로만 부르고 `@latest` 나 판을 붙이지 않는다. npx 는 적은 글마다 따로 깔아 두어, `hyperframes@latest` 로 받은 것은 `npx hyperframes` 가 쓰지 못하고 다시 깐다(`motion-graphic-make` 도 판 없이 부른다).
```bash
hf() { if command -v hyperframes >/dev/null; then hyperframes "$@"; else npx hyperframes "$@"; fi; }   # 전역 설치가 있으면 그것을 부른다
hf skills update
hf doctor
```
- `skills update`: 전역 스킬셋(진입점 `/hyperframes` 와 `hyperframes-cli`, `hyperframes-registry`, `media-use`. 판에 따라 더 있음)을 GitHub 에서 설치하고, 이미 깔린 것은 최신화한다 — 이미 최신이면 no-op.
  - 자리는 `~/.claude/skills`(`CLAUDE_CONFIG_DIR` 이 있으면 그 아래 `skills`)와 `~/.agents/skills`(Codex 가 읽는 곳)다. 현재 폴더에는 아무것도 만들지 않는다. 새로 깔린 스킬은 새 세션부터 잡힌다.
  - 실패하면 종료 1 이다. 뒤의 `doctor` 가 통과해도 스킬셋은 설치되지 않은 것으로 보고한다.
- `init` 은 부르지 않는다. 현재 폴더에 영상 프로젝트(`my-video/`)를 만드는 명령이고, 스킬셋은 `skills update` 만으로 깔린다(빈 Rocky 8 컨테이너 실측).
- `doctor`: Node·ffmpeg 등 실행 환경을 진단한다. 스킬셋은 보지 않는다.
- Windows PowerShell 에서는 `hf` 없이 같은 명령을 `hyperframes ...`(전역 설치가 없으면 `npx hyperframes ...`)로 부른다.
- 오프라인에서 쓰려면: 전역이나 프로젝트에 깔린 것이 없으면 `npx hyperframes` 는 패키지를 받으려 해, 네트워크가 없으면 약 70초 뒤 실패한다. 네트워크가 되는 곳에서 `npm i -g hyperframes@<판>` 으로 깔아 두고 `hyperframes <명령>` 을 직접 부른다. 0단계 확인이 오프라인이면 `npx` 를 쓰지 않고, 네트워크가 필요한 `skills update` 는 "오프라인이라 설치하지 않음" 으로 보고한다.

### Linux: 브라우저 라이브러리와 글꼴을 먼저 설치
Linux 에서는 첫 스냅숏보다 먼저 한다. hyperframes 가 받는 `chrome-headless-shell` 이 쓰는 라이브러리와 `fontconfig`, 한글 글꼴이다.
```bash
# RHEL8, Rocky8, Rocky9
sudo dnf install -y alsa-lib at-spi2-atk at-spi2-core atk libX11 libXcomposite libXdamage libXext libXfixes \
  libXrandr libxcb libxkbcommon mesa-libgbm nspr nss nss-util fontconfig google-noto-sans-cjk-ttc-fonts
```
```bash
# Ubuntu 24.04, Debian 13. 더 낮은 판에는 libasound2t64 가 없으므로 libasound2 로 바꿈(그 판에서는 확인하지 않음)
sudo apt-get update
sudo apt-get install -y libasound2t64 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libdbus-1-3 libgbm1 libglib2.0-0 \
  libnspr4 libnss3 libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 \
  fontconfig fonts-noto-cjk
```
- 라이브러리가 없으면 브라우저가 `error while loading shared libraries` 로 뜨지 않는다.
- `fontconfig` 와 글꼴이 없으면 글자가 하나도 그려지지 않는데 오류 없이 종료 0 으로 끝난다. 글자를 넣은 스냅숏이 빈 쪽과 바이트까지 같았다(빈 Rocky 8, Debian 13 컨테이너 실측).
- `sudo` 를 쓸 수 없으면 관리자에게 위 줄을 요청하고, 보고의 Unknown 에 적는다.

### Windows: chrome-headless-shell 을 먼저 마련
Windows 에서는 `doctor` 와 첫 스냅숏보다 먼저 한다(전역 설치가 없으면 `npx hyperframes ...`).
```powershell
hyperframes browser ensure   # 없으면 chrome-headless-shell 을 받음
hyperframes browser path     # 끝이 chrome-headless-shell.exe 여야 함
```
- 까닭: 전체판 Chrome(153 이상)은 새 프로필로 뜰 때마다 빈 암호로 Windows 로그온을 해 봐서 실패(보안 로그 4625)를 1건 남긴다. 잠금 정책이 있는 PC 는 스냅숏을 되풀이하다 계정이 잠길 수 있다. `chrome-headless-shell` 은 남기지 않는다.
- `HYPERFRAMES_BROWSER_PATH`(다른 이름 `PRODUCER_HEADLESS_SHELL_PATH`)에 전체판 `chrome.exe` 를 주지 않는다. hyperframes 의 오류 안내가 그렇게 하라고 하면 바로 따르지 말고, 사용자에게 위 까닭을 알려 정하게 한다.
- hyperframes 가 브라우저를 찾는 순서(0.8.216 코드로 확인)

  | 명령 | 순서 |
  |---|---|
  | `snapshot`, `check` | 위 환경 변수, `~/.cache/hyperframes/chrome` 의 headless shell, `~/.cache/puppeteer/chrome-headless-shell`, **설치된 전체판 Chrome**, 내려받기 |
  | `render`, `browser ensure` | 위 환경 변수, `~/.cache/hyperframes/chrome` 의 headless shell, 내려받기 |

- 오프라인이면 `browser ensure` 는 `Failed to install chrome-headless-shell` 과 종료 1 로 바로 끝난다(Windows 에서 연결을 막고 실측). 그 뒤 `browser path` 는 종료 0 으로 전체판 `chrome.exe` 를 내므로 종료 코드만 보지 않는다. 내려받기는 `HTTPS_PROXY` 를 따르지 않는다(Linux 실측). 미리 받아 둔 `chrome-headless-shell.exe` 의 절대 경로를 `HYPERFRAMES_BROWSER_PATH` 로 준다. 그것도 없으면 "오프라인이라 chrome-headless-shell 을 마련하지 못함" 으로 보고하고 스냅숏으로 넘어가지 않는다.
- Windows 실측(2026-12-24, hyperframes 0.8.216, Chrome 154, headless shell 없음, SSH 세션): `snapshot` 1회에 4625 가 3건 늘었다. hyperframes 가 그 한 번에 전체판 Chrome 을 세 번(GPU 확인, 캡처, 시작 진단) 새 프로필로 띄운다.
  - 잠금 한도가 10회면 이런 스냅숏 네 번으로 계정이 잠긴다. 실패한 스냅숏을 바로 되풀이하지 않는다.
  - 그 스냅숏은 `The browser did not finish starting within 30000 ms.` 로 159초 뒤 종료 1 이었다. 세 번 모두 브라우저가 답하지 않아 상한을 다 쓴 시간이다: GPU 확인 120초, 캡처 30초, 시작 진단 8초(0.8.216 코드. 답하지 않는 가짜 브라우저로 Linux 에서 같은 글과 158초를 재현). 전체판 Chrome 이 SSH 세션에서 답하지 않은 까닭은 모른다.
- Windows 실측(2026-12-25, 같은 PC 와 SSH 세션, hyperframes 가 받은 `chrome-headless-shell`): `snapshot` 은 2초에서 4초 만에 종료 0 으로 PNG 3장을 냈고 4625 는 늘지 않았다.

## 4. 검증 (보고 의무)
설치 뒤의 첫 보고에도, "새 터미널에서 되나" 같은 뒤의 물음에도 아래 한 줄을 그때 다시 돌린다. 앞의 글을 기억으로 옮기지 않는다. 확인 명령을 따로 짓지 않는다. `<S>` 는 이 스킬 폴더의 절대 경로다. 아무것도 내려받지 않으므로 오프라인에서도 돌린다. 몇 분 걸릴 수 있어 도구의 시간 제한을 600초로 준다.
```bash
bash "<S>/scripts/setup-check.sh"
```
Windows 는 이 줄이다(Git Bash 에서는 `powershell.exe` 부터).
```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/setup-check.ps1"
```
- 명령마다 셸을 새로 띄워 node, ffmpeg, ffprobe, hyperframes, `doctor`, `skills check`, git, 한글 글꼴(Linux)을 잰다. 하나가 죽거나 멈춰도 끝까지 가고, 안 되는 것이 있어도 종료 0 이다.
- **`[보낼 글]` 과 `[보낼 글 끝]` 사이를 글자 그대로 답에 넣는다.** 판, 종료 코드, 까닭, 칠 명령을 줄이거나 고치지 않는다. 그 뒤의 `[다음 물음]` 줄은 에이전트가 따를 지시이니 답에 넣지 않는다. "안 되는 것" 의 명령을 이번에 쳤으면 위의 줄을 다시 돌려 새 글을 보낸다.
- 그 아래에 덧붙인다: 이번에 바꾼 것(winget 이 고친 사용자 PATH 도 바꾼 것)과 고른 설치 경로, 실패한 설치, 확인하지 않은 것(예: 실제 렌더). 물음에 답할 때는 물은 것만 덧붙인다.
- 실패한 설치에는 이번에 실제로 돌린 설치 명령 가운데 0 이 아닌 코드로 끝난 것만 적고, 그 종료 코드와 오류를 붙인다. 설치 전 확인의 오류(예: `npm ls -g hyperframes` 의 `ENOENT`)는 설치 실패가 아니다. 그런 설치 명령이 없으면 "실패한 설치 없음" 이라고 적는다.
- 글에 없는 것을 된다고 적지 않는다. 전역 명령이 없다고 나오면 hyperframes 를 "설치했다" 고 적지 않는다. 사용 데이터는 글의 그 줄로만 알리고, 보내지 않았다고 덧붙이지 않는다.
- PATH 를 고치는 명령은 글에 나온 줄만 준다. `setx PATH` 는 주지 않는다. 사용자의 PATH 를 덮거나 1024자에서 자른다.
- 스크립트가 `[보낼 글 끝]` 을 내지 못했으면(예: 정책이 `.ps1` 을 막음) 새 터미널에서 되는지는 "확인하지 못함" 이다. 그 오류와 종료 코드를 그대로 적는다.

## 함정
- **RHEL8/Rocky8 dnf 모듈 nodejs 버전**: AppStream 스트림이 22 미만일 수 있음(사전 `dnf module list nodejs` 확인) → NodeSource 저장소 또는 `setup-node`(nvm) 로 위임.
- **RHEL8/Rocky8 ffmpeg 미제공**: BaseOS/AppStream 에 없음(라이선스) → RPM Fusion 과 `powertools` 필요, 저장소에만 닿지 못하면 `ffmpeg-static` 폴백(오프라인이면 미리 받은 실행 파일을 `HYPERFRAMES_FFMPEG_PATH`, `HYPERFRAMES_FFPROBE_PATH` 로).
- **ffmpeg 바이너리 미번들 원칙**: `ffmpeg-static` 폴백은 사용자 프로젝트 `node_modules` 한정 — banker 플러그인 배포물에는 절대 포함하지 않는다(라이선스·배포 크기·플랫폼별 바이너리 불일치 회피).
- **API 키 불필요**: 이 스킬은 어떤 API 키도 요구하지 않는다. `motion-graphic-make` 의 카테고리(kinetic-type·stat·charts·logo-reveal·lower-thirds·maps)는 키 없이 전부 동작한다.
- **Windows PATH 충돌**: winget Node 와 nvm-windows 동시 설치 금지(상세는 `setup-node` 함정 참조).
- **새 셸에만 반영**: NodeSource/dnf 모듈 설치 직후 PATH 갱신은 새 터미널이 필요할 수 있다.
- **hyperframes 스킬 갱신은 네트워크와 git 필요**: `hyperframes skills update` 는 GitHub 에서 최신 스킬을 당겨온다 — 오프라인/에어갭 환경이면 실패를 정직히 보고(가짜 성공 금지).
