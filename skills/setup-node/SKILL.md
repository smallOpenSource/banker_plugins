---
name: setup-node
description: "nvm 과 현재 Node LTS(22 이상)를 설치(Windows 는 winget 이나 nvm-windows). Claude Code 의 npm 설치, Codex 와 OMX, npx 로 도는 MCP 서버의 전제. 'setup-node'/'Node 설치'/'nvm 설치' 또는 `/banker:setup` 시 사용."
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'echo \" >/dev/null; set -f; IFS=; exec sh $CLAUDE_PLUGIN_ROOT/hooks/with-node.sh reply-check.mjs setup-check. #\" | Out-Null; if (!(gcm node -ea 0)) { $env:Path += ";$env:ProgramFiles\nodejs;C:\nvm4w\nodejs" }; if (gcm node -ea 0) { node "$env:CLAUDE_PLUGIN_ROOT/hooks/run.cjs" "$env:CLAUDE_PLUGIN_ROOT/hooks/reply-check.mjs" setup-check. }'
          timeout: 10
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# setup-node: nvm + 현재 Node LTS(22 이상) 런타임 설치

Claude Code·Codex/OMX 및 다수 npx 기반 MCP 서버가 딛고 서는 Node.js 런타임을 설치한다.
22 이상의 `node` 와 `npm` 이 이미 돌면, nvm 으로 깐 것이 아니어도 아무것도 깔지 않고 확인만 한다(0절의 판정). 설치할 때는 버전 고정 대신 **현재 LTS**를 설치하는 것이 원칙(2026-07 기준 최소 22 이상). 답변은 한글.

## 런타임 배선
- **Claude Code**: 네이티브 인스톨러 자체는 Node가 불필요하지만, npm 설치 경로(v2.1.198+)는 Node 22+를 요구한다. `context7`·`sequential-thinking`·`playwright` 등 다수 MCP 서버가 `npx -y ...`로 구동되어 Node에 의존한다.
- **Codex/OMX**: `npm install -g @openai/codex oh-my-codex` 자체가 npm(Node)을 전제. LSP 스택(`@vtsls/language-server`·`vscode-langservers-extracted`·`bash-language-server`)도 npm 전역 설치로 배포된다.
- 즉 이 스킬은 두 런타임 공통 하위 의존성이며, 다른 setup-* 스킬보다 먼저 실행되는 편이 안전하다.

## 0. 감지 (먼저, 추정 금지)
```bash
[ -f /etc/os-release ] && . /etc/os-release && echo "distro=$ID ${VERSION_ID}"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ;; *) A="암호가 필요함(sudo 줄은 사용자가 직접 돌려야 함)"; command -v sudo >/dev/null || A="sudo 없음"; sudo -n true 2>/dev/null && A="암호 없이 됨"; [ "$(id -u)" != 0 ] || A="이미 root(sudo 가 없으면 떼고 돌림)"
  echo "관리자 권한: $A" ;; esac   # sudo 줄에만 필요함(brew 는 아님). sudo -n -v 는 NOPASSWD 여도 실패할 수 있어 쓰지 않음
uname -s                                                     # Linux / Darwin
N=$(node -v 2>/dev/null); M=$(npm -v 2>/dev/null); OK=
case "$N" in v2[2-9].*|v[3-9][0-9].*|v[1-9][0-9][0-9].*) [ -z "$M" ] || OK=1 ;; esac   # node 22 이상이고 npm 도 돎
if [ -n "$OK" ]; then echo "판정: 이미 있음 - 아무것도 깔지 않음. node $N ($(command -v node)), npm $M ($(command -v npm))"
else
  W=; case "$(uname -s):$(command -v nvm)" in MINGW*:*/*|MSYS*:*/*|CYGWIN*:*/*) W=". nvm-windows 가 있으니 winget 으로 깔지 않고, 네트워크 확인 뒤 5절의 nvm 명령 둘(install lts, use)만 침" ;; esac
  if [ -n "$W" ]; then echo "nvm-windows=설치됨"; elif [ -s "$HOME/.nvm/nvm.sh" ]; then echo "nvm=설치됨"; else echo "nvm=미설치"; fi
  H=; X=; for t in curl git; do if command -v "$t" >/dev/null; then H="$H $t"; else X="$X $t"; fi; done
  echo "답에 그대로 옮길 줄: 설치 전에 PATH 에 있던 것:${H:- 없음}. 없던 것:${X:- 없음}"
  echo "판정: 설치 필요 - node ${N:-없음}, npm ${M:-없음} (node 22 이상과 npm 이 함께 있어야 함)$W"
fi
```
```powershell
$PSVersionTable.PSVersion
winget --version
$n = if (Get-Command node -ErrorAction SilentlyContinue) { node -v 2>$null }
$m = if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { npm.cmd -v 2>$null }   # npm.ps1 은 실행 정책에 막힐 수 있음
if ("$n" -match '^v(\d+)\.' -and [int]$Matches[1] -ge 22 -and $m) {
  "판정: 이미 있음 - 아무것도 깔지 않음. node $n ($((Get-Command node).Source)), npm $m ($((Get-Command npm.cmd).Source))"
} else {
  if (Get-Command nvm -ErrorAction SilentlyContinue) { "nvm-windows: $(nvm version)"; $w = ". nvm-windows 가 있으니 winget 으로 깔지 않고, 네트워크 확인 뒤 5절의 nvm 명령 둘(install lts, use)만 침" } else { 'nvm-windows: 미설치' }
  "판정: 설치 필요 - node $(if ($n) { $n } else { '없음' }), npm $(if ($m) { $m } else { '없음' }) (node 22 이상과 npm 이 함께 있어야 함)$w"
}
```
- **`판정: 이미 있음` 이면 깔지 않고 바로 검증 절의 한 줄을 돌려 그 글을 보낸다.** nvm 이 없어도 nvm 과 Node 를 깔지 않고, 기본 버전과 rc 파일을 바꾸지 않는다. 네트워크 확인도 하지 않는다. 판정 줄의 판과 자리도 적고 변경은 "없음" 으로 적는다.
  - 사용자가 `--version` 을 주었거나 nvm 이나 현재 LTS 를 새로 깔라고 분명히 말한 때만 아래로 간다. `/banker:setup` 의 목록에서 이 항목을 고른 것은 그런 말이 아니다.
- `판정: 설치 필요` 면 아래로 간다. 22 미만의 Node 가 앞서거나(nvm 으로 깐 것도) `npm` 이 없는 때도 여기 든다.

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 10초 안에 닿는지 먼저 본다. 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://api.github.com              # nvm 최신 판 조회(GitHub API)
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://raw.githubusercontent.com   # nvm 설치 스크립트(GitHub)
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://github.com                 # nvm 의 install.sh 는 git 이 있으면 github.com 에서 clone 한다
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://nodejs.org/dist/            # nvm 이 받는 Node
```

- `curl -sSI` 는 머리만 받는다(본문을 받지 않음). 닿지 못하면 종료 코드가 0 이 아니다(HTTP 상태와 관계없음). 종료 127 은 `curl` 이 없는 것이라 오프라인이 아니다. OS 꾸러미 관리자로 깔고 다시 보거나, 깔 수 없으면 "curl 이 없어 확인하지 못함" 으로 적는다. `curl` 은 `HTTPS_PROXY` 를 따른다. 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 Git Bash curl 도 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 폐지 확인이 실패하면 종료 60 이다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS curl 8.7.1, Rocky 8.10 curl 7.61.1 실측).
- Windows PowerShell 에서는 같은 주소를 `curl.exe --ssl-no-revoke -sSI -o NUL --connect-timeout 5 --max-time 10 <주소>` 로 보고 `$LASTEXITCODE` 가 0 인지 본다(PowerShell 5.1 의 `curl` 은 `Invoke-WebRequest` 별칭이다). `curl.exe` 는 Windows 시스템 프록시를 따르지 않고 `HTTPS_PROXY` 만 따른다. `--ssl-no-revoke` 는 폐지 목록 서버에 닿지 못하는 망에서 Schannel 의 폐지 확인 실패를 오프라인으로 읽지 않게 한다. 닿는지만 보고 받은 내용은 쓰지 않으므로 이 확인에만 준다. `curl.exe` 가 없으면 `$LASTEXITCODE` 에 앞 명령의 값이 남으므로 `Get-Command curl.exe -ErrorAction SilentlyContinue` 로 먼저 보고, 없으면 확인하지 못한 것으로 적는다.
- 사내 미러만 열린 망이면 확인 주소를 그 미러로 바꿔 본다.
- OS 패키지 관리자(dnf, apt, brew, winget)의 단계는 자기 설정의 미러를 쓰므로 이 확인과 관계없이 시도하고, 실패하면 그 단계를 실패로 보고한다.
  - 패킷을 버리거나 답하지 않는 망에서 dnf 는 저장소마다 약 2분(SYN 을 버리는 망 실측 121초), apt 는 원천마다 약 4분(답하지 않는 원천 실측 247초) 기다린 뒤 실패로 끝난다. 시간 제한은 관리자 설정을 따르므로 이 스킬이 바꾸지 않는다.
  - `apt-get update` 는 받지 못해도 종료 0 이다. 출력의 `W: Failed to fetch` 가 있으면 그 단계를 실패로 보고한다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 블록의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.

## 1. Rocky Linux 8
```bash
for p in curl git libatomic; do   # libatomic: nvm 이 까는 Node 26 은 libatomic.so.1 이 없으면 뜨지 않음(빈 Rocky 8 컨테이너 실측)
  has() { case "$p" in libatomic*) /sbin/ldconfig -p | grep -q 'libatomic\.so\.1' ;; *) command -v "$p" >/dev/null ;; esac; }
  if has; then A="이미 있었음"; elif sudo dnf install -y "$p" && has; then A="이번에 깖"; else A="못 깖"; fi
  echo "답에 그대로 옮길 줄: $p: $A"
done
```
- 찍힌 세 줄을 보고에 글자 그대로 넣는다. `못 깖` 이면(sudo 가 없거나 거절된 때도) 오류와 `sudo dnf install -y <이름>` 을 함께 보고한다. 2, 3절도 같다.

이후 아래 "nvm 공통 설치"를 그대로 실행.
> ⚠️ Rocky8/RHEL8 glibc는 정확히 2.28. Node 최신 메이저의 prebuilt 바이너리 glibc 최저요구치가 이보다 올라가면(예: 2.31+) 설치 실패 가능 → `ldd --version`으로 사전 확인, 실패 시 nvm이 소스빌드로 폴백하거나 에러를 낸다(정직 보고).

## 2. Ubuntu 20.04~24.04
```bash
for p in curl git libatomic1; do   # libatomic1: nvm 이 까는 Node 26 은 libatomic.so.1 이 없으면 뜨지 않음(빈 Rocky 8 컨테이너 실측)
  has() { case "$p" in libatomic*) /sbin/ldconfig -p | grep -q 'libatomic\.so\.1' ;; *) command -v "$p" >/dev/null ;; esac; }
  if has; then A="이미 있었음"; elif sudo apt install -y "$p" && has; then A="이번에 깖"; else A="못 깖"; fi
  echo "답에 그대로 옮길 줄: $p: $A"
done
```
이후 "nvm 공통 설치" 그대로. 최소 서버 이미지가 아니면 대개 이미 충족.

## 3. Debian 12
```bash
for p in curl git libatomic1; do   # libatomic1: nvm 이 까는 Node 26 은 libatomic.so.1 이 없으면 뜨지 않음(빈 Rocky 8 컨테이너 실측)
  has() { case "$p" in libatomic*) /sbin/ldconfig -p | grep -q 'libatomic\.so\.1' ;; *) command -v "$p" >/dev/null ;; esac; }
  if has; then A="이미 있었음"; elif sudo apt install -y "$p" && has; then A="이번에 깖"; else A="못 깖"; fi
  echo "답에 그대로 옮길 줄: $p: $A"
done
```
이후 "nvm 공통 설치" 그대로.

## nvm 공통 설치 (Rocky8·Ubuntu·Debian·macOS)
```bash
. "<S>/scripts/rc-lines.sh"; rc_save   # 아래 설치가 스스로 고치는 셸 설정 파일을 앞뒤로 견줌
# 최신 nvm 릴리스 태그 자동확인(하드코딩 회피). 실패 시 수동 확인 안내
NVM_LATEST=$(curl -fsSL --connect-timeout 10 --max-time 30 https://api.github.com/repos/nvm-sh/nvm/releases/latest \
  | grep -m1 '"tag_name":' | sed -E 's/.*"tag_name": *"([^"]+)".*/\1/')
if [ -z "$NVM_LATEST" ]; then
  echo "nvm 최신 태그를 받지 못했습니다. 설치하지 않습니다(https://github.com/nvm-sh/nvm/releases 에서 태그를 확인해 다시 실행)."
else
  T=$(mktemp -d); echo "임시 폴더: $T"
  curl -fsSL --connect-timeout 10 --max-time 120 -o "$T/install.sh" \
    "https://raw.githubusercontent.com/nvm-sh/nvm/${NVM_LATEST}/install.sh" && bash "$T/install.sh"
fi

# 설치 스크립트가 rc 파일을 자동 갱신하나, 컨테이너 등 미반영 환경 대비 idempotent 마커도 병행(nvm 이 깔렸을 때만)
RC_FILE="$HOME/.bashrc"   # 새 터미널이 읽는 파일. macOS 의 bash 는 셋 가운데 처음 있는 것만 읽으므로 있는 것에 적음
case "${SHELL:-}:$(uname -s)" in
  */zsh:* | :Darwin) RC_FILE="${ZDOTDIR:-$HOME}/.zshrc" ;;
  *:Darwin) RC_FILE="$HOME/.bash_profile"; for F in .profile .bash_login .bash_profile; do [ ! -r "$HOME/$F" ] || RC_FILE="$HOME/$F"; done ;;
esac
if [ ! -s "$HOME/.nvm/nvm.sh" ]; then L="적지 않음(nvm 이 깔리지 않음)"
elif grep -q '### BANKER_NODE_BEGIN ###' "$RC_FILE" 2>/dev/null; then L="이 명령 전에 이미 nvm 을 읽는 블록이 있어 바꾸지 않음"
elif cat >> "$RC_FILE" <<'EOF'

### BANKER_NODE_BEGIN ###
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
[ -s "$NVM_DIR/bash_completion" ] && \. "$NVM_DIR/bash_completion"
### BANKER_NODE_END ###
EOF
then L="이번에 nvm 을 읽는 블록을 더함"
else L="블록을 쓰지 못함(오류는 이 명령 출력의 앞줄)"; fi
printf '%s\n' "답에 그대로 옮길 줄: $RC_FILE: $L"
rc_added
[ ! -s "$HOME/.nvm/nvm.sh" ] || . "$HOME/.nvm/nvm.sh"   # rc 파일을 읽지 않음. Ubuntu 의 .bashrc 는 대화형 셸이 아니면 앞에서 끝나 nvm 이 잡히지 않음

nvm install --lts          # 2026-07 기준 22 이상의 현재 LTS 자동 설치. `incompatible with nvm` 경고와 종료 11 은 실패가 아님(함정 절). `--delete-prefix` 를 치지 않고 다음 줄로 감
nvm alias default 'lts/*'
node -v && npm -v || { echo "node 나 npm 이 뜨지 않음. 설치된 것으로 보지 않는다(오류에 libatomic.so.1 이 있으면 1~3절의 libatomic 줄부터)"; false; }
```
찍힌 임시 폴더는 결과를 본 뒤(실패했어도) 따로 지운다: `rm -rf "<찍힌 경로>"`. 설치와 한 명령에 묶으면 `codex exec` 가 전체를 거절한다. 지우기가 거절되면 설치는 그대로 두고 그 경로만 보고한다.

## 4. macOS (Apple Silicon / Intel)
curl은 기본 내장. Apple Silicon/Intel 차이는 Homebrew prefix 정도로 nvm 자체엔 영향 없음. 0절이 `설치 필요` 일 때 위 "nvm 공통 설치"를 그대로 적용. rc 파일은 블록이 고른다.
- Homebrew의 `nvm` formula도 존재하나 `NVM_DIR` 캐비어트가 있어 **공식 curl 스크립트를 우선** 권장(공식 문서 기준).

## 5. Windows 10/11
nvm-windows 가 이미 있으면(0절의 판정 줄에 나옴) winget 줄은 치지 않고 아래의 `nvm install lts` 와 `nvm use` 만 친다. 없고 멀티버전 전환이 불필요하면 winget 단일 설치가 가장 단순:
```powershell
winget install --id OpenJS.NodeJS.LTS -e
node -v; npm -v
```
여러 Node 버전을 넘나들어야 하면 nvm-windows(별개 프로젝트, POSIX nvm과 무관):
```powershell
winget install --id CoreyButler.NVMforWindows -e
# 새 터미널에서
nvm install lts
nvm use <설치된 버전>
```
> ⚠️ **winget Node와 nvm-windows를 동시에 설치하지 않는다.** 두 경로가 PATH에 동시 등록되면 `node.exe`가 어느 쪽을 가리키는지 꼬인다. 하나만 선택.

## 선택: corepack (사용자가 pnpm 이나 yarn 이 필요하다고 한 때만)
켰으면 보고의 변경에 적는다. nvm 을 읽지 않은 셸에서는 시스템 Node 가 바뀐다.
```bash
. "$HOME/.nvm/nvm.sh"; case "$(command -v node)" in "$HOME"/.nvm/*) { command -v corepack >/dev/null || npm install -g corepack; } && corepack enable && corepack --version ;; *) echo "nvm 의 Node 가 아니어서 켜지 않음"; false ;; esac   # Node 판에 따라 corepack 이 들어 있지 않음
```

## 검증 (보고 의무)
설치 뒤의 첫 보고에도, "새 터미널에서 되나" 같은 뒤의 물음에도 아래 한 줄을 그때 다시 돌린다. 확인 명령을 따로 짓지 않는다(이 세션이 띄운 셸은 세션의 PATH 를 물려받아 새 터미널과 다르다). `<S>` 는 이 스킬 폴더의 절대 경로다. 아무것도 내려받지 않는다. 도구의 시간 제한을 600초로 준다.
```bash
bash "<S>/scripts/setup-check.sh"
```
Windows 는 이 줄이다(Git Bash 에서는 `powershell.exe` 부터).
```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/setup-check.ps1"
```
- **`[보낼 글]` 과 `[보낼 글 끝]` 사이를 글자 그대로 답에 넣는다.** 판, 자리, 종료 코드를 줄이거나 고치지 않는다. 그 뒤의 `[다음 물음]` 줄은 에이전트가 따를 지시이니 답에 넣지 않는다. 글에 없는 것은 새 터미널에서 된다거나 안 된다고 적지 않는다.
- 글의 `node` 줄이 되는 것에 있어야 설치된 것이다. 파일이 있거나 `nvm install` 이 끝난 것만으로는 됐다고 하지 않는다.
- 스크립트가 `[보낼 글 끝]` 을 내지 못했으면 새 터미널에서 되는지는 "확인하지 못함" 이다. 그 오류와 종료 코드를 그대로 적는다.

`Checksums matched!` 는 nvm 이 받은 Node 압축 파일을 검증한 출력이다. nvm 의 `install.sh` 는 이 절차에서 체크섬을 검증하지 않으므로, 설치 스크립트를 검증했다고 적지 않는다.
4-field 보고: 변경(nvm 설치 경로·설치된 Node 버전, 위 명령이 낸 `답에 그대로 옮길 줄:` 뒤의 글 모두(설치가 고친 셸 설정 파일이 여기 있음)) / Evidence(위의 글) / 검증(안 되는 것이 없는지) / Unknown(관리자 권한 부재로 시스템 전역 설치 불가 등).

## 함정
- **새 셸에만 반영**: nvm은 현재 셸에 `source ~/.bashrc`(또는 `~/.zshrc`) 하지 않으면 안 보임.
- **`~/.npmrc` 의 `prefix`**: nvm 은 `prefix` 나 `globalconfig` 줄을 보면 `incompatible with nvm` 경고를 내고 종료 11 로 끝나지만, Node 는 이미 바뀌어 있다(nvm 0.40.3 실측). 실패로 보지 않는다.
  - **경고가 권하는 `nvm use --delete-prefix` 를 치지 않는다.** 사용자의 `~/.npmrc` 에서 그 줄과 주석을 영구히 지우고, 전에 깐 전역 명령을 PATH 에서 잃게 한다. 이 셸만의 일이 아니다.
  - `. "$HOME/.nvm/nvm.sh"` 와 `nvm install` 뒤는 `&&` 가 아니라 `;` 나 새 줄로 잇는다. `nvm alias default 'lts/*'` 까지 하면 새 터미널도 nvm 의 Node 를 쓰고, `npm install -g` 는 사용자의 `prefix` 에 그대로 깐다. 터미널을 열 때마다 그 경고가 나온다고 보고에 적는다.
  - 경고가 `NPM_CONFIG_PREFIX` 나 `PREFIX` 환경 변수를 말하면 nvm 이 Node 를 되돌려 놓는다. 그 셸에서 `PATH="$(dirname "$(nvm which default 2>/dev/null)"):$PATH"` 를 친다. 새 터미널에도 쓰려면 셸 설정 파일의 nvm 줄 아래에 같은 줄이 있어야 한다. 더했으면 보고에 적는다.
  - 사용자가 지우라고 한 때만 지운다. 먼저 `grep -E '^(prefix|globalconfig)' ~/.npmrc` 로 그 줄만 보고(파일 전체는 토큰이 있을 수 있어 출력하지 않음), 그 줄과 되돌리는 명령 `npm config set prefix '<전의 값>' --location=user` 를 보고에 적는다.
- **Windows PATH 충돌**: winget Node와 nvm-windows 동시 설치 금지(위 참조).
- **EL8 glibc 2.28**: 향후 Node 메이저가 최저 glibc 요구치를 올리면 prebuilt 설치 실패 가능(사전 `ldd --version` 확인).
- **버전 기준 재확인**: "22 이상"은 2026-07 시점 기준선. `nvm install --lts`는 항상 그 시점 현재 LTS를 설치하므로 자연히 충족되지만, 특정 메이저 고정이 필요하면 `--version` 인자 사용.

ARGUMENTS: [--version <major>] (없으면 `nvm install --lts`로 현재 LTS 자동 설치)
