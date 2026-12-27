---
name: setup-sandbox
description: "OS 를 감지해 에이전트 샌드박스의 공통 기반을 설치. Linux 는 bubblewrap, socat, userns 설정, macOS 는 Seatbelt, Windows 는 AppContainer. rust 와 cargo 도 설치하고 git 의 `safe.directory` 를 설정. 'setup-sandbox'/'샌드박스 설치'/'bubblewrap 설치' 또는 `/banker:setup` 시 사용."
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
for t in bwrap socat cargo; do command -v $t >/dev/null && echo "$t=yes" || echo "$t=no"; done
sysctl user.max_user_namespaces 2>/dev/null
sysctl kernel.unprivileged_userns_clone 2>/dev/null
sysctl kernel.apparmor_restrict_unprivileged_userns 2>/dev/null
git config --global --get-all safe.directory 2>/dev/null
C="${CODEX_HOME:-$HOME/.codex}/config.toml"; [ -f "$C" ] && grep -n 'sandbox_mode\|network_access' "$C"
S="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"; [ -f "$S" ] && grep -A3 '"sandbox"' "$S"
```

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 10초 안에 닿는지 먼저 본다. 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://sh.rustup.rs   # rust, cargo(4단계)
```

- `curl -sSI` 는 머리만 받는다(본문을 받지 않음). 닿지 못하면 종료 코드가 0 이 아니다(HTTP 상태와 관계없음). `curl` 은 `HTTPS_PROXY` 를 따른다. 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 Git Bash curl 도 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 폐지 확인이 실패하면 종료 60 이다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS curl 8.7.1, Rocky 8.10 curl 7.61.1 실측).
- Windows PowerShell 에서는 같은 주소를 `curl.exe --ssl-no-revoke -sSI -o NUL --connect-timeout 5 --max-time 10 <주소>` 로 보고 `$LASTEXITCODE` 가 0 인지 본다(PowerShell 5.1 의 `curl` 은 `Invoke-WebRequest` 별칭이다). `curl.exe` 는 Windows 시스템 프록시를 따르지 않고 `HTTPS_PROXY` 만 따른다. `--ssl-no-revoke` 는 폐지 목록 서버에 닿지 못하는 망에서 Schannel 의 폐지 확인 실패를 오프라인으로 읽지 않게 한다. 닿는지만 보고 받은 내용은 쓰지 않으므로 이 확인에만 준다. `curl.exe` 가 없으면 `$LASTEXITCODE` 에 앞 명령의 값이 남으므로 `Get-Command curl.exe -ErrorAction SilentlyContinue` 로 먼저 보고, 없으면 확인하지 못한 것으로 적는다.
- 사내 미러만 열린 망이면 확인 주소를 그 미러로 바꿔 본다.
- OS 패키지 관리자(dnf, apt, brew, winget)의 단계는 자기 설정의 미러를 쓰므로 이 확인과 관계없이 시도하고, 실패하면 그 단계를 실패로 보고한다.
  - 패킷을 버리거나 답하지 않는 망에서 dnf 는 저장소마다 약 2분(SYN 을 버리는 망 실측 121초), apt 는 원천마다 약 4분(답하지 않는 원천 실측 247초) 기다린 뒤 실패로 끝난다. 시간 제한은 관리자 설정을 따르므로 이 스킬이 바꾸지 않는다.
  - `apt-get update` 는 받지 못해도 종료 0 이다. 출력의 `W: Failed to fetch` 가 있으면 그 단계를 실패로 보고한다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 블록의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.

## 1. Linux - bubblewrap + socat + userns sysctl
### Rocky Linux 8 / RHEL8
```bash
sudo dnf -y install epel-release      # socat 등은 EPEL 필요(bubblewrap 은 보통 AppStream 에 존재)
sudo dnf -y install bubblewrap socat
echo 'user.max_user_namespaces=15000' | sudo tee /etc/sysctl.d/99-userns.conf
sudo sysctl -p /etc/sysctl.d/99-userns.conf
```
### Ubuntu 22.04/24.04
```bash
sudo apt-get install -y bubblewrap socat
echo 'kernel.unprivileged_userns_clone=1' | sudo tee /etc/sysctl.d/99-userns.conf
sudo sysctl -p /etc/sysctl.d/99-userns.conf
```
24.04+ 는 AppArmor 가 bwrap 의 userns 생성을 추가로 막을 수 있다 - 먼저 확인:
```bash
sysctl kernel.apparmor_restrict_unprivileged_userns   # 1 이면 아래 필요, 0/키없음이면 스킵
```
1 이면 **범위를 좁힌 공식 방법**(권장 - bwrap 에만 허용):
```bash
sudo tee /etc/apparmor.d/bwrap >/dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
EOF
sudo systemctl reload apparmor
```
또는 **더 넓게(구식 가이드 방식)**: `kernel.apparmor_restrict_unprivileged_userns=0` 을 같은 sysctl 파일에
추가 - 시스템 전역으로 완화되므로 가능하면 위 프로필 방식을 우선한다.

### Debian 12
```bash
sudo apt-get install -y bubblewrap socat
echo 'kernel.unprivileged_userns_clone=1' | sudo tee /etc/sysctl.d/99-userns.conf
sudo sysctl -p /etc/sysctl.d/99-userns.conf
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
```bash
command -v cargo >/dev/null || {
  T=$(mktemp -d); echo "임시 폴더: $T"
  curl --proto '=https' --tlsv1.2 -sSf --connect-timeout 10 --max-time 120 -o "$T/rustup-init.sh" https://sh.rustup.rs \
    && sh "$T/rustup-init.sh" -y                    # 받았을 때만 실행
}
source "$HOME/.cargo/env" 2>/dev/null
cargo --version
```
Windows PowerShell 에서는 winget 으로 설치한다. `winget install` 은 이미 있는 패키지도 새 판이 있으면 업그레이드하므로 없을 때만 부른다.
```powershell
if ((Get-Command cargo -ErrorAction SilentlyContinue) -or (Test-Path "$HOME\.cargo\bin\cargo.exe")) { 'cargo 가 이미 있음' } else { winget install --id Rustlang.Rustup -e }
```
찍힌 임시 폴더나 직접 받은 설치 파일은 결과를 본 뒤(실패했어도) 따로 지운다: `rm -rf "<찍힌 경로>"`, PowerShell 은 `Remove-Item`. 설치와 한 명령에 묶으면 `codex exec` 가 전체를 거절한다. 지우기가 거절되면 설치는 그대로 두고 그 경로만 보고한다.

## 5. 폴드인 - git safe.directory ($team/worktree)
공유 워크트리·컨테이너 등 소유자가 다른 repo 에서 git 이 "dubious ownership" 로 명령을 거부하는 문제를
미리 막는다(OMC/OMX `$team` 병렬 워커가 특히 걸린다):
```bash
git config --global --add safe.directory '*'
git config --global --get-all safe.directory
```
`'*'` 는 범위가 넓다 - 통제된 팀/컨테이너 환경을 전제한다(불특정 다중 사용자 공유 서버라면 특정 경로만
등록하는 편을 고려).

## 6. Claude Code 배선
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
이 블록으로 쓴다. `sandbox` 의 두 키만 합치고 다른 설정은 그대로 둔다. 이미 있는 `failIfUnavailable` 은 바꾸지 않는다. 네이티브 Windows 에서는 돌리지 않고 WSL2 안에서 돌린다.
```bash
S="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"; case "$S" in /*) ;; *) S="$PWD/$S" ;; esac
(cd ~ && python3 - "$S" <<'EOF'   # 홈에서: 표준 입력 스크립트는 지금 폴더의 모듈을 먼저 불러온다
import json, os, shutil, sys, tempfile

def end(line, code=0):   # 셸의 로캘이 C 여도 한글을 낸다
    sys.stdout.buffer.write(("답에 그대로 옮길 줄: " + line + "\n").encode("utf-8", "surrogateescape"))
    sys.exit(code)

path = os.path.realpath(sys.argv[1])   # 링크면 가리키는 파일에 씀
try:
    data = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8-sig") as f:
            data = json.load(f)
    box = data.setdefault("sandbox", {}) if isinstance(data, dict) else None
    if not isinstance(box, dict):
        end("Claude Code sandbox 설정을 쓰지 않음: " + path + " 이나 그 안의 sandbox 가 객체가 아님", 1)
    before = dict(box)
    box["enabled"] = True
    box.setdefault("failIfUnavailable", False)
    if box != before:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".settings-")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
            if os.path.exists(path):
                shutil.copymode(path, tmp)
            os.replace(tmp, path)
        except BaseException:
            os.unlink(tmp)
            raise
except (OSError, ValueError) as e:
    end("Claude Code sandbox 설정을 쓰지 못함: " + path + " (" + str(e) + ")", 1)
state = "이미 켜져 있어 바꾸지 않음" if box == before else "켬"
end("Claude Code sandbox 설정: " + state + ". 파일: " + path + " (enabled=true, failIfUnavailable=" + json.dumps(box["failIfUnavailable"]) + "). 실제로 격리되는지는 이 블록이 확인하지 않음")
EOF
)
```
- 보고에는 이 블록이 낸 `답에 그대로 옮길 줄:` 뒤의 글을 그대로 옮긴다. 설정 파일은 거기 찍힌 절대 경로로만 적는다.
- `python3` 이 없으면 파일 도구로 같은 경로의 두 키만 고치고, 고친 절대 경로를 적는다.
- `enabled`/`failIfUnavailable` 은 확인된 키다. `sandbox` 객체는 이 외에도 `network`·`excludedCommands`·
  `autoAllowBashIfSandboxed` 등 하위 키를 가진다 - **정확한 스키마·기본값은 반드시 현재 Claude Code
  settings 문서(`code.claude.com/docs`)로 확인**한 뒤 적용한다(버전에 따라 키가 바뀔 수 있어 추정 금지).
- `failIfUnavailable: true` 로 두면 의존성 누락 시 자동 폴백 없이 바로 실패한다 - 관리형 배포에만 권장.

## 7. Codex 배선
`tomllib` 는 Python **3.11+** 표준 라이브러리다 - RHEL8/Rocky8 등은 기본 `python3` 가 3.6 인 경우가
흔하므로(예: `docs-setup` 이 다루는 것과 같은 함정) 먼저 3.11+ 인터프리터를 고른다:
```bash
PY="$(command -v python3.12 || command -v python3.11 || command -v python3)"
(cd ~ && "$PY" -c "import tomllib") 2>/dev/null || echo "⚠ tomllib 없음 - Python 3.11+ 설치 후 재시도(setup-python 참고)"   # 홈에서: -c, -m, 표준 입력 스크립트는 지금 폴더의 모듈을 먼저 불러온다
```
그 `$PY` 로 패치한다. `sandbox_mode` 치환은 **첫 `[` 테이블 헤더 이전(root 영역)만** 대상으로 삼아
`[profiles.*]` 하위의 같은 이름 override(예: 프로필별 `read-only` 강제)를 절대 건드리지 않는다(멱등):
```bash
(cd ~ && "$PY" <<'EOF'   # 홈에서: 표준 입력 스크립트는 지금 폴더의 모듈을 먼저 불러온다
import os, re
from pathlib import Path
import tomllib

CFG = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "config.toml"
CFG.parent.mkdir(parents=True, exist_ok=True)
text = CFG.read_text(encoding="utf-8") if CFG.exists() else ""
if text:
    tomllib.loads(text)  # 사전 검증

# root 영역 = 첫 '[' 테이블 헤더 이전까지만 - [profiles.*] 하위 동명 키는 손대지 않는다
m = re.search(r'(?m)^\[', text)
cut = m.start() if m else len(text)
head, tail = text[:cut], text[cut:]

if re.search(r'(?m)^sandbox_mode\s*=', head):
    head = re.sub(r'(?m)^sandbox_mode\s*=.*$', 'sandbox_mode = "workspace-write"', head, count=1)
else:
    head = 'sandbox_mode = "workspace-write"\n' + head

text = head + tail
if "[sandbox_workspace_write]" not in text:
    text += '\n[sandbox_workspace_write]\nnetwork_access = true\n'

tomllib.loads(text)  # 패치 후 재검증
CFG.write_text(text, encoding="utf-8")
print("✓ sandbox_mode=workspace-write, network_access=true:", CFG)
EOF
)
```

## 검증 (보고 의무)
이 블록은 고치거나 나누지 않고 그대로 돌린다. 명령마다 종료 코드를 내고, 끝줄이 실패한 것을 모은다.
```bash
F=""; N=""; run() { L="$1"; shift; "$@" 2>&1; R=$?; echo "종료 $R: $L"; [ "$R" = 0 ] || F="$F [$L: 종료 $R]"; }
case "$(uname -s)" in
  Linux)
    run "bwrap --version" bwrap --version
    run "socat 있음(없으면 Claude sandbox 의 네트워크 프록시가 실패할 수 있음)" command -v socat
    run "bwrap userns 실제 동작(실패면 sysctl 재확인)" bwrap --unshare-user --ro-bind / / true ;;
  Darwin)
    N="Codex 와 Claude Code 의 샌드박스(Seatbelt)는 macOS 에 내장돼 있어 따로 깔 것이 없음. "
    run "sandbox-exec 있음" command -v sandbox-exec ;;
  MINGW*|MSYS*) N="Codex 샌드박스(AppContainer)는 Windows 에 내장돼 있어 따로 깔 것이 없음. Claude Code 샌드박스는 네이티브 Windows 를 지원하지 않아 WSL2 안에서 설정해야 함. " ;;
esac
run "cargo --version" cargo --version
run "rustc --version" rustc --version
run "git safe.directory" git config --global --get-all safe.directory

if command -v codex >/dev/null; then
  C="${CODEX_HOME:-$HOME/.codex}/config.toml"
  run "config.toml 의 sandbox 설정: $C" grep -nE 'sandbox_mode|network_access' "$C"
  PY="$(command -v python3.12 || command -v python3.11 || command -v python3)"   # tomllib=3.11+
  toml() { (cd ~ && "$PY" -c "import sys, tomllib; tomllib.load(open(sys.argv[1], 'rb'))" "$C"); }
  run "TOML 유효" toml
  limit() { if command -v timeout >/dev/null; then timeout 30 "$@"; else "$@"; fi; }   # macOS 에는 timeout 이 없음
  run "codex sandbox -- echo sandbox-ok" limit codex sandbox -- echo sandbox-ok    # Codex 자체 샌드박스 러너로 실제 실행 확인
fi

S="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"
show() { (cd ~ && python3 -c "import json, sys; print('sandbox =', json.load(open(sys.argv[1], encoding='utf-8-sig')).get('sandbox'))" "$S"); }
run "settings.json 의 sandbox 설정: $S" show   # 실제 동작은 세션에서 Bash 도구 실행으로 관찰
echo "답에 그대로 옮길 줄: ${N}확인에서 실패한 명령:${F:- 없음}. 설치하다 실패한 명령도 종료 코드와 오류를 함께 적음"
```
Windows PowerShell 에서는 이 블록을 고치거나 나누지 않고 그대로 돌린다:
```powershell
& {   # 레지스트리에서 다시 읽은 PATH 로만 실행해 봄(새 터미널과 같음). 끝나면 지금 셸의 PATH 로 되돌림
  $keep = $env:Path; $bad = @(); $run = @('cargo --version', 'rustc --version')
  if (Get-Command codex -ErrorAction SilentlyContinue) { $run += 'codex sandbox -- cmd /c echo sandbox-ok' }
  Push-Location $HOME
  try {
    $env:Path = ('Machine', 'User' | ForEach-Object { [Environment]::GetEnvironmentVariable('Path', $_) }) -join ';'
    foreach ($c in $run) {
      $o = @(cmd /c "$c 2>&1"); $r = "종료 $LASTEXITCODE, $($o[0])"; "새 터미널에서 ${c}: $r"
      if ($LASTEXITCODE -ne 0) { $bad += "[${c}: $r]" }
    }
  } finally { $env:Path = $keep; Pop-Location }
  if (-not $bad) { $bad = @('없음') }
  "답에 그대로 옮길 줄: Codex 샌드박스(AppContainer)는 Windows 에 내장돼 있어 따로 깔 것이 없음. Claude Code 샌드박스는 네이티브 Windows 를 지원하지 않아 WSL2 안에서 설정해야 함. 새 터미널 확인에서 실패한 명령: $($bad -join ' '). 설치하다 실패한 명령도 종료 코드와 오류를 함께 적음"
}
```

4-field 보고: 변경(설치 패키지·sysctl 파일·config.toml/settings.json 변경분) / Evidence(위 출력) /
검증(bwrap 실제 동작·`codex sandbox` 성공) / Unknown(root 권한 없어 sysctl 미적용, Claude settings.json
`sandbox` 스키마는 문서 재확인 필요 등).

되는 것과 안 되는 것을 말할 때(뒤이은 물음에 답할 때도 같음):
- 되는 것에는 이 세션에서 실행해 확인한 것만 그 명령과 출력에 나온 판을 함께 적는다. 실행하지 않은 것은 "미확인" 으로 적는다.
- 거절되거나 실패한 명령은 다른 방법으로 성공했어도 그 종료 코드, 오류와 함께 적는다. 검증 블록(bash, PowerShell) 끝의 `답에 그대로 옮길 줄:` 뒤의 글도 그대로 옮긴다.
- Windows 에서 "새 터미널에서 된다" 는 위 블록에서 종료 0 으로 판이 나온 것에만 적는다.

## 함정
- **sysctl 은 root 필요**: sudo 불가 환경이면 현재 값 보고 후 관리자에게 요청한다(가짜 성공 금지).
- **EL8 커널이 오래됨**(4.18): 기본 `user.max_user_namespaces` 가 낮거나 0 인 경우가 흔하다 - 감지 없이
  이미 충분하다고 가정하지 않는다.
- **Ubuntu 24.04+ AppArmor**: bwrap 프로필(좁음) 또는 sysctl 전역 해제(넓음) 중 하나가 필요하다 - 프로필
  방식을 우선한다.
- **Windows 비대칭**: Codex 는 네이티브 AppContainer 로 되지만 **Claude Code 샌드박스는 WSL2 없이 안
  된다** - 둘을 같은 것으로 안내하지 않는다.
- **socat 누락**: bwrap 만 있고 socat 이 없으면 Claude 샌드박스의 네트워크 프록시 릴레이가 동작하지
  않을 수 있다(socat 이 그 릴레이를 담당).
- **tomllib 는 Python 3.11+ 전용**: RHEL8/Rocky8 기본 `python3`(3.6)로 그대로 돌리면
  `ModuleNotFoundError` - 위 `$PY` 선택 스니펫을 반드시 거친다.
- **config.toml 패치 범위**: `sandbox_mode` 치환은 첫 `[` 헤더 이전(root)만 대상이라 `[profiles.*]`
  하위 override 는 건드리지 않는다 - 그래도 패치 후 `grep -n sandbox_mode "${CODEX_HOME:-$HOME/.codex}/config.toml"` 로
  한 번 눈으로 확인하는 습관을 권장한다.
- **git safe.directory `'*'` 범위**: 통제된 팀/컨테이너 환경을 전제한다 - 불특정 다중 사용자 공유 서버엔
  과하다.
- **rustup 은 셸 rc 를 건드린다**: 새 셸을 열거나 `source ~/.cargo/env` 해야 `cargo` 가 바로 잡힌다.

ARGUMENTS: [--skip-cargo] [--skip-git-safe] (없으면 OS 감지 기반 bwrap/socat+sysctl 설치부터 Codex config 패치까지 전부 수행)
