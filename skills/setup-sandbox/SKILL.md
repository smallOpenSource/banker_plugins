---
name: setup-sandbox
description: "OS 를 감지해 에이전트 샌드박스의 공통 기반을 설치. Linux 는 bubblewrap, socat, userns 설정, macOS 는 Seatbelt, Windows 는 AppContainer. rust 와 cargo 도 설치하고 git 의 `safe.directory` 를 설정. 'setup-sandbox'/'샌드박스 설치'/'bubblewrap 설치' 또는 `/banker:setup` 시 사용."
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'echo \" >/dev/null; set -f; IFS=; exec sh $CLAUDE_PLUGIN_ROOT/hooks/with-node.sh reply-check.mjs setup-check. #\" | Out-Null; if (!(gcm node -ea 0)) { $env:Path += ";$env:ProgramFiles\nodejs;C:\nvm4w\nodejs" }; if (gcm node -ea 0) { node "$env:CLAUDE_PLUGIN_ROOT/hooks/run.cjs" "$env:CLAUDE_PLUGIN_ROOT/hooks/reply-check.mjs" setup-check. }'
          timeout: 10
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# setup-sandbox: 에이전트 샌드박스 설치

Claude Code 의 sandboxed Bash 도구(`~/.claude/settings.json` 의 `sandbox` 설정)와 Codex/OMX 의 bwrap 기반 샌드박스는 **리눅스에서
동일한 하부 조건**(bubblewrap·socat·unprivileged user namespace)에 의존한다. 이 스킬이 그 공통 기반을
OS별로 설치·검증하고, 두 런타임 각각의 설정 계층(Claude=`settings.json`, Codex=`config.toml`)을 배선한다.
부수적으로 자주 같이 필요한 **rust/cargo**, **git safe.directory**(`$team`/worktree dubious-ownership
회피)도 폴드인한다. 설치는 **멱등**(이미 있으면 skip·검증만). 답변은 한글(기술 토큰 영문).

## 런타임 배선
- **Claude Code**: Bash 도구 샌드박스를 `$CLAUDE_CONFIG_DIR/settings.json`(기본 `~/.claude/settings.json`)의 `sandbox` 객체로 제어한다(정확한 키
  구성은 현재 Claude Code settings 문서로 확인). **네이티브 Windows 미지원**(WSL2 안에서 실행해야 함).
- **Codex/OMX**: `$CODEX_HOME/config.toml`(기본 `~/.codex/config.toml`)의 `sandbox_mode`/`[sandbox_workspace_write]`(Python
  replace-or-append + TOML 검증). Windows 는 네이티브 AppContainer 로 이미 지원.
- 리눅스 bwrap+socat 설치는 **1회로 두 런타임 모두** 혜택 - Claude·Codex 각자 따로 설치할 필요 없다.

## 0. 감지 (먼저, 추정 금지)
```bash
echo "OS=$(uname -s)"
[ -f /etc/os-release ] && . /etc/os-release && echo "distro=$ID ${VERSION_ID}"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ;; *) A="암호가 필요함(sudo 줄은 사용자가 직접 돌려야 함)"; command -v sudo >/dev/null || A="sudo 없음"; sudo -n true 2>/dev/null && A="암호 없이 됨"; [ "$(id -u)" != 0 ] || A="이미 root(sudo 가 없으면 떼고 돌림)"
  echo "관리자 권한: $A" ;; esac   # sudo 줄에만 필요함(brew 는 아님). sudo -n -v 는 NOPASSWD 여도 실패할 수 있어 쓰지 않음
set -- cargo rustc codex; [ "$(uname -s)" = Linux ] && set -- bwrap socat "$@"
Y=""; X=""; for t in "$@"; do if command -v "$t" >/dev/null; then Y="$Y $t"; else X="$X $t"; fi; done
echo "답에 그대로 옮길 줄: 설치 전에 PATH 에 있던 것:${Y:- 없음}. 없던 것:${X:- 없음}"
sysctl user.max_user_namespaces 2>/dev/null
sysctl kernel.unprivileged_userns_clone 2>/dev/null
sysctl kernel.apparmor_restrict_unprivileged_userns 2>/dev/null
git config --global --get-all safe.directory 2>/dev/null
C="${CODEX_HOME:-$HOME/.codex}/config.toml"; [ -f "$C" ] && grep -n 'sandbox_mode\|network_access' "$C"
S="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"; [ -f "$S" ] && grep -A3 '"sandbox"' "$S"
```
Windows PowerShell 은 이것으로 본다:
```powershell
$y, $x = ('cargo', 'rustc', 'codex').Where({ Get-Command $_ -ErrorAction SilentlyContinue }, 'Split')
"답에 그대로 옮길 줄: 설치 전에 PATH 에 있던 것: $(if ($y) { $y } else { '없음' }). 없던 것: $(if ($x) { $x } else { '없음' })"
```
macOS 에는 `timeout` 명령이 없다(종료 127). 명령 앞에 붙이지 않고, 오래 걸리는 설치는 도구의 시간 제한을 600초로 준다.

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 10초 안에 닿는지 먼저 본다. 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://sh.rustup.rs   # rust, cargo(4단계)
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

## 1. Linux - bubblewrap + socat + userns sysctl
`<S>` 는 이 스킬 폴더의 절대 경로다.
### Rocky Linux 8 / RHEL8
```bash
for p in epel-release bubblewrap socat; do   # socat 등은 EPEL 필요(bubblewrap 은 보통 AppStream 에 존재)
  if rpm -q "$p" >/dev/null 2>&1; then A="이미 있었음"; elif sudo dnf -y install "$p"; then A="이번에 깖"; else A="못 깖"; fi
  echo "답에 그대로 옮길 줄: $p: $A"
done
bash "<S>/scripts/configure.sh" userns   # 커널 값이 모자랄 때만 올림
```
### Ubuntu 22.04/24.04
```bash
for p in bubblewrap socat; do
  if dpkg -s "$p" 2>/dev/null | grep -q '^Status: install ok installed'; then A="이미 있었음"; elif sudo apt-get install -y "$p"; then A="이번에 깖"; else A="못 깖"; fi
  echo "답에 그대로 옮길 줄: $p: $A"
done
bash "<S>/scripts/configure.sh" userns bwrap-profile   # 커널 값이 모자랄 때만 올리고, AppArmor 가 막을 때만 프로필을 만듦
```
24.04+ 는 AppArmor 가 bwrap 의 userns 생성을 추가로 막을 수 있다. `bwrap-profile` 은 막을 때만(`kernel.apparmor_restrict_unprivileged_userns` 가 1) **범위를 좁힌 공식 방법**으로 `/etc/apparmor.d/bwrap` 을 만들어 bwrap 에만 허용한다. 이미 있는 프로필은 덮지 않고 알리기만 하며, 어느 것을 쓸지는 사용자가 정한다.

또는 **더 넓게(구식 가이드 방식)**: `kernel.apparmor_restrict_unprivileged_userns=0`. 시스템 전역으로 완화되므로 위 프로필을 쓸 수 없을 때만 친다.
```bash
bash "<S>/scripts/configure.sh" apparmor
```

### Debian 12
```bash
for p in bubblewrap socat; do
  if dpkg -s "$p" 2>/dev/null | grep -q '^Status: install ok installed'; then A="이미 있었음"; elif sudo apt-get install -y "$p"; then A="이번에 깖"; else A="못 깖"; fi
  echo "답에 그대로 옮길 줄: $p: $A"
done
bash "<S>/scripts/configure.sh" userns   # 커널 값이 모자랄 때만 올림
```

## 2. macOS - Seatbelt(설치 불필요)
Claude Code·Codex 모두 macOS 내장 `sandbox-exec`(Seatbelt)를 그대로 쓴다. 확인만 한다:
```bash
command -v sandbox-exec >/dev/null && echo "Seatbelt 내장 OK"
```

## 3. Windows - 런타임별 격리 방식이 다르다(둘 다 설치 불필요, 개념 차이만 주의)
- **Codex**: 네이티브 AppContainer(restricted token) 로 이미 격리 지원.
- **Claude Code**: 샌드박스가 **네이티브 Windows 를 지원하지 않는다** - WSL2 안에서 실행해야 한다(공식
  정책). WSL2 안에서는 위 리눅스 절차(bwrap+socat)를 그대로 적용한다. WSL2 안에서도 `cmd.exe`·
  `powershell.exe`·`/mnt/c/` 하위 바이너리는 호출 불가(호스트로 넘어가는 유닉스 소켓을 샌드박스가 차단) -
  꼭 필요하면 `excludedCommands` 에 등록해 샌드박스 밖에서 실행한다.

## 4. 폴드인 - rust/cargo
이 한 줄로 깐다. 받기, 설치, 임시 폴더 지우기를 스크립트가 모두 하므로 `curl`, `rustup`, `rm` 을 따로 치지 않는다. `<S>` 는 이 스킬 폴더의 절대 경로다. 몇 분 걸리므로 도구의 시간 제한을 600초로 준다. `--skip-cargo` 면 건너뛴다.
```bash
bash "<S>/scripts/configure.sh" rust
```
Windows PowerShell 은 이 줄이다. winget 으로 깐다(`winget install --id Rustlang.Rustup -e`).
```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/configure.ps1" rust
```
- cargo 가 이미 있으면 깔지도 올리지도 않는다.
- 깐 판이나 하지 못한 까닭(종료 코드, 오류, 다시 칠 명령)과, rustup 이 고친 셸 설정 파일(Windows 는 사용자 PATH)을 `답에 그대로 옮길 줄:` 로 낸다. 보고에 그 뒤의 글을 모두 그대로 옮긴다.

## 5. 폴드인 - git safe.directory ($team/worktree)
공유 워크트리·컨테이너 등 소유자가 다른 repo 에서 git 이 "dubious ownership" 로 명령을 거부하는 문제를
미리 막는다(OMC/OMX `$team` 병렬 워커가 특히 걸린다). 6단계의 명령이 `safe.directory` 에 `'*'` 를 함께 적는다.
`'*'` 는 범위가 넓다 - 통제된 팀/컨테이너 환경을 전제한다(불특정 다중 사용자 공유 서버라면 특정 경로만
등록하는 편을 고려).

## 6. Codex 배선
5단계의 git 설정과 Codex 설정을 이 한 줄로 적는다. git 설정, 쓸 Python 고르기, `config.toml` 고치기를 명령으로 따로 짓지 않는다. `<S>` 는 이 스킬 폴더의 절대 경로다. `--skip-git-safe` 면 `git` 을 뺀다.
```bash
bash "<S>/scripts/configure.sh" git codex
```
Windows PowerShell 은 이 줄이다.
```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/configure.ps1" git codex
```
- 단계마다 한 일이나 하지 못한 까닭(종료 코드, 오류)을 `답에 그대로 옮길 줄:` 하나로 낸다. 보고에 그 뒤의 글을 그대로 옮긴다. git 이 없으면 까닭을 적고 넘어간다.
- **있는 Python 을 쓰고 새로 깔지 않는다.** 3.11 이상이면 `tomllib` 로, 그보다 낮으면(macOS 기본 3.9, Rocky 8 의 `/usr/libexec/platform-python` 3.6) `codex mcp list` 가 읽는지로 확인한다. Python 3.6 이상이 하나도 없다고 나왔을 때만 setup-python 스킬로 깐 뒤 다시 돌린다.
- `sandbox_mode` 는 첫 `[` 테이블 앞(최상위)만 고친다. `[profiles.*]` 의 같은 이름과 이미 있는 `[sandbox_workspace_write]` 는 그대로 둔다. 두 번 돌려도 같다.
- 커널 설정, 프로필, git, Codex, Claude Code 단계는 바꾼 것을 `~/.config/banker/setup-sandbox.tsv` 에 적어 둔다. 다시 돌려 "앞서 이 스킬이" 가 나온 것은 이미 있던 설정이 아니라 이 스킬이 바꾼 것이다.

## 7. 검증 (보고 의무)
설치 뒤의 첫 보고에도, "새 터미널에서 되나" 같은 뒤의 물음에도 아래 한 줄을 그때 다시 돌린다. 확인 명령을 따로 짓지 않는다. `<S>` 는 이 스킬 폴더의 절대 경로다. 아무것도 내려받거나 바꾸지 않으므로 오프라인에서도 돌린다. 몇 분 걸릴 수 있어 도구의 시간 제한을 600초로 준다.
```bash
bash "<S>/scripts/setup-check.sh"
```
Windows 는 이 줄이다(Git Bash 에서는 `powershell.exe` 부터).
```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/setup-check.ps1"
```
- 명령마다 셸을 새로 띄워 bwrap(userns 격리까지), socat, Seatbelt, cargo, rustc, git, `config.toml`, `codex sandbox` 를 잰다. 하나가 죽거나 멈춰도 끝까지 가고, 안 되는 것이 있어도 종료 0 이다.
- **`[보낼 글]` 과 `[보낼 글 끝]` 사이를 글자 그대로 답에 넣는다.** 판, 종료 코드, 까닭, 칠 명령을 줄이거나 고치지 않는다. 그 뒤의 `[다음 물음]`, `[적을 때]`, `[마지막 답]` 줄은 에이전트가 따를 지시이니 답에 넣지 않는다. "안 되는 것" 의 명령을 이번에 쳤으면 위의 줄을 다시 돌려 새 글을 보낸다.
- 그 아래에 덧붙인다: 0단계(설치 전의 상태), 1단계(패키지, 커널 설정, AppArmor 프로필), 4단계, 6단계, 8단계가 낸 `답에 그대로 옮길 줄:` 뒤의 글, 거절된 명령, 확인하지 않은 것. 물음에 답할 때는 물은 것만 덧붙인다.
- 글에 없는 것을 된다고 적지 않는다. `[보낼 글]` 에 없는 명령(python3, pipx, uv 등)은 새 셸에서 확인했다고 적지 않는다. 설치 뒤에 본 판을 설치 전에 있던 것처럼 적지 않는다.
- **도구가 거절한 명령은 스크립트의 줄에 없으므로 스스로 적는다.** 보내기 전에 0단계부터의 도구 결과를 훑어, 거절된 명령과 거절 글의 첫 줄을 적는다. 나눠 치거나 다른 방법으로 성공했어도 적는다. 1단계에서 실패한 설치도 종료 코드, 오류와 함께 여기에 적는다. 훑어서 없으면 이 항목을 뺀다. "실패한 명령: 없음" 이라고 쓰지 않는다. 뒤에서 아직 도는 설치는 실패가 아니라 "끝나지 않음" 이다.
- **"없다", "설치되어 있지 않다" 는 확인이 실제로 돌아 없다고 낸 것에만 적는다.** 확인 명령이 막혀 돌지 않았으면 "미확인" 이다. 8단계 뒤에는 이 세션이 샌드박스 안이라 `bwrap` 과 `codex sandbox` 가 겹쳐 뜨지 못한다. 글이 "미확인" 이라고 한 것을 "안 되는 것" 으로 옮기지 않는다. 스크립트가 `[보낼 글 끝]` 을 내지 못했을 때도 같고, 그 오류와 종료 코드를 그대로 적는다.

## 8. Claude Code 배선 (맨 마지막)
**1단계부터 7단계까지 모두 끝나고, 뒤에서 도는 설치도 없을 때만 한다.** 켜면 그 뒤의 Bash 가 샌드박스 안에서 돌아 설치와 확인이 막힐 수 있다.

Claude Code 의 Bash 도구 샌드박스는 `$CLAUDE_CONFIG_DIR/settings.json`(기본 `~/.claude/settings.json`)의 `sandbox` 객체로 설정한다(대화형 슬래시
커맨드가 아니라 설정·CLI 플래그 기반). 위 §1 에서 설치한 bubblewrap/socat 이 그 하부 조건이다:
```json
{
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": false
  }
}
```
아래로 쓴다. `sandbox` 의 두 키만 합치고 다른 설정은 그대로 둔다. 이미 있는 `failIfUnavailable` 은 바꾸지 않는다. 이 세션이 이미 다른 macOS 샌드박스 안이면 쓰지 않고 까닭과 칠 명령을 낸다. 네이티브 Windows 에서는 돌리지 않고 WSL2 안에서 돌린다.
```bash
bash "<S>/scripts/configure.sh" claude
```
- 보고에는 이 명령이 낸 `답에 그대로 옮길 줄:` 뒤의 글을 그대로 옮긴다. 설정 파일은 거기 찍힌 절대 경로로만 적는다. 칠 명령의 경로도 찍힌 그대로 두고 `<S>` 같은 자리표시로 바꾸지 않는다.
- 이 명령이 쓴 파일을 다시 읽어 JSON 과 두 값을 확인하므로, 확인 명령(`python3 -c`, `grep` 등)을 따로 짓지 않는다.
- 쓴 뒤 Bash 가 `sandbox_apply: Operation not permitted`(종료 71)로 막히면 방금 켠 `sandbox.enabled` 가 방아쇠다. 그렇다는 것과 되돌리는 법(그 파일의 `sandbox.enabled` 를 `false` 로)을 적는다. 막힌 뒤에 부른 명령은 돌지 않은 것이므로 거기서 아무것도 읽어 내지 않는다. 되는 것은 7단계에서 이미 받은 글로 답하고, 언제 잰 것인지 적는다.
- Python 을 찾지 못했다고 나오면(macOS 는 7단계의 글에 "이미 다른 macOS 샌드박스 안" 이 없을 때만) 파일 도구로 같은 경로의 두 키만 고치고, 고친 절대 경로를 적는다.
- `enabled`/`failIfUnavailable` 은 확인된 키다. `sandbox` 객체는 이 외에도 `network`·`excludedCommands`·
  `autoAllowBashIfSandboxed` 등 하위 키를 가진다 - **정확한 스키마·기본값은 반드시 현재 Claude Code
  settings 문서(`code.claude.com/docs`)로 확인**한 뒤 적용한다(버전에 따라 키가 바뀔 수 있어 추정 금지).
- `failIfUnavailable: true` 로 두면 의존성 누락 시 자동 폴백 없이 바로 실패한다 - 관리형 배포에만 권장.

## 함정
- **sysctl 은 root 필요**: sudo 불가 환경이면 현재 값 보고 후 관리자에게 요청한다(가짜 성공 금지).
- **커널 설정을 되돌리는 법은 1단계가 찍은 명령만 적는다**: `sysctl --system` 은 파일에 있는 키만 다시 적용해, 파일을 지운 뒤에 쳐도 앞 값으로 되돌리지 못한다.
- **`user.max_user_namespaces` 의 기본값은 기기마다 다르다**: 0 인 기기도 10만이 넘는 기기도 있다. 15000 을 직접 쓰면 큰 값이 낮아지니 1단계의 명령으로만 바꾼다.
- **Ubuntu 24.04+ AppArmor**: bwrap 프로필(좁음) 또는 sysctl 전역 해제(넓음) 중 하나가 필요하다 - 프로필
  방식을 우선한다. `/usr/bin/bwrap` 프로필을 둘 두지 않는다. 겹치면 실행이 거부될 수 있다(`apparmor.d(5)`).
- **Windows 비대칭**: Codex 는 네이티브 AppContainer 로 되지만 **Claude Code 샌드박스는 WSL2 없이 안
  된다** - 둘을 같은 것으로 안내하지 않는다.
- **socat 누락**: bwrap 만 있고 socat 이 없으면 Claude 샌드박스의 네트워크 프록시 릴레이가 동작하지
  않을 수 있다(socat 이 그 릴레이를 담당).
- **`tomllib` 때문에 Python 을 깔지 않는다**: 묶음이 없는 Intel Mac 에서 Homebrew 의 `python@3.12` 는
  소스 빌드라 20분 넘게 돌며 PC 를 멈추게 했다(2026-12-28 실측). 6단계는 있는 Python 으로 된다.
- **config.toml 패치 범위**: `sandbox_mode` 치환은 첫 `[` 헤더 이전(root)만 대상이라 `[profiles.*]`
  하위 override 는 건드리지 않는다.
- **git safe.directory `'*'` 범위**: 통제된 팀/컨테이너 환경을 전제한다 - 불특정 다중 사용자 공유 서버엔
  과하다.
- **rustup 은 셸 rc 를 건드린다**: 새 셸을 열거나 `source ~/.cargo/env` 해야 `cargo` 가 바로 잡힌다.

ARGUMENTS: [--skip-cargo] [--skip-git-safe] (없으면 OS 감지 기반 bwrap/socat+sysctl 설치부터 검증, Claude Code 배선까지 전부 수행)
