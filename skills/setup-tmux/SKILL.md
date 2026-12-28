---
name: setup-tmux
description: "OMC 의 `team` 과 worktree 세션, OMX 의 `$team` 과 HUD 에 필요한 tmux 를 OS 에 맞춰 설치(Windows 는 psmux). Rocky8 은 3.6a 를 소스에서 빌드. 'setup-tmux'/'tmux 설치'/'psmux 설치' 또는 `/banker:setup` 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# setup-tmux: tmux(Windows는 psmux) 설치

Claude Code 의 OMC `team`/worktree 병렬 세션과 Codex 의 OMX `$team`/HUD 는 전부 tmux(Windows 는
psmux) 세션 **안에서 실행되는 것을 전제**한다. 이 스킬은 OS 를 감지해 알맞은 경로로 tmux 를
설치·검증한다. 3.2 이상의 tmux 가 이미 PATH 에 있으면 어디에 어떻게 깔렸든 다시 깔지 않는다(§0 의 판정). 답변은 한글(기술 토큰 영문).

## 런타임 배선
- **Claude Code**: OMC 의 `team`/worktree 세션(패널 분할·병렬 워커)은 tmux 안에서 실행된다.
- **Codex**: OMX 의 `$team`/HUD 는 tmux(또는 psmux) 세션 **안에서 실행이 필수**다. 세션 밖에서
  실행하면 `outside-tmux` surface 로 표시되고 `$team`/HUD 가 동작하지 않는다 - 에러가 두드러지지
  않아 조용히 실패한 것처럼 보일 수 있다.
- **공통**: worker 의 작업 디렉터리가 dubious-ownership 으로 잡히면 worktree 생성 자체가 막힌다 →
  `git config --global --add safe.directory '*'` 를 함께 설정한다(§2).

## 0. 감지 (먼저 - 추정 금지)
```bash
[ -f /etc/os-release ] && . /etc/os-release && echo "distro=$ID ${VERSION_ID}"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ;; *) A="암호가 필요함(sudo 줄은 사용자가 직접 돌려야 함)"; command -v sudo >/dev/null || A="sudo 없음"; sudo -n true 2>/dev/null && A="암호 없이 됨"; [ "$(id -u)" != 0 ] || A="이미 root(sudo 가 없으면 떼고 돌림)"
  echo "관리자 권한: $A" ;; esac   # sudo 줄에만 필요함(brew 는 아님). sudo -n -v 는 NOPASSWD 여도 실패할 수 있어 쓰지 않음
type -a tmux 2>/dev/null   # Rocky8: PATH 상 여러 tmux 가 있을 수 있음 - 순서 확인
V=$(tmux -V 2>/dev/null); V=${V#tmux }; V=${V%%[[:space:]]*}   # 첫 줄의 판만(예: 3.6a, next-3.7)
case "${V#next-}" in
  3.[2-9]* | 3.[1-9][0-9]* | [4-9].* | [1-9][0-9].*) echo "판정: 이미 있음 - tmux 를 깔지 않음. tmux $V ($(command -v tmux))" ;;
  *) echo "판정: 설치 필요 - tmux ${V:-없음}${V:+ ($(command -v tmux))} (3.2 이상이어야 함)" ;;
esac
```
Windows(PowerShell):
```powershell
$t = if (Get-Command tmux -ErrorAction SilentlyContinue) { @(tmux -V 2>$null)[0] -replace '^tmux ', '' }   # psmux 도 첫 줄에 "tmux <판>" 을 냄
if ("$t" -match '^(?:next-)?(\d+)\.(\d+)' -and [int]$Matches[1] * 1000 + [int]$Matches[2] -ge 3002) { "판정: 이미 있음 - tmux 를 깔지 않음. tmux $t ($((Get-Command tmux).Source))" }
else { "판정: 설치 필요 - tmux $(if ($t) { "$t ($((Get-Command tmux).Source))" } else { '없음' }) (3.2 이상이어야 함)" }
```
- **`판정: 이미 있음` 이면 네트워크 확인과 §1 을 건너뛰고 §2 와 검증만 한다.** Rocky8 에서 `/usr/local/bin` 이 아닌 자리의 tmux 여도 같다. 3.6a 로 올리려고 빌드하지 않는다. 판정 줄의 판과 자리를 보고하고 tmux 의 변경은 "없음" 으로 적는다.
  - 사용자가 최신 판이나 새로 깔라고 분명히 말한 때만 아래로 간다. `/banker:setup` 의 목록에서 이 항목을 고른 것은 그런 말이 아니다.
- `판정: 설치 필요` 면 아래로 간다. 3.2 미만의 tmux(Rocky8 기본 2.7)가 먼저 잡히는 때도 여기 든다.

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 10초 안에 닿는지 먼저 본다. 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://github.com   # tmux 소스(Rocky8 빌드)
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

## 1. OS별 설치

### Rocky Linux 8 / RHEL8 - 소스빌드 필수
시스템 기본 `tmux` 는 2.7 이며 OMX `--madmax` 모드에서 **hang** 한다(실측). EPEL 도 3.x 를 제공하지
않는다 → **3.6a 를 소스에서 빌드**한다.
```bash
# 3.2 이상이 여기 있는데 0절이 옛 판을 찾았으면 PATH 순서 문제라 빌드하지 않음
/usr/local/bin/tmux -V 2>/dev/null | grep -qE '^tmux (next-)?(3\.([2-9]|[1-9][0-9])|[4-9]\.|[1-9][0-9]+\.)' && echo "/usr/local/bin/tmux 가 이미 3.2 이상 - 빌드하지 않음. PATH 에서 /usr/local/bin 을 앞에 둠" || {
  sudo dnf install -y libevent-devel ncurses-devel gcc make byacc
  T=$(mktemp -d) && echo "임시 폴더: $T" && cd "$T" \
    && curl -fL --connect-timeout 10 --max-time 300 -o tmux-3.6a.tar.gz https://github.com/tmux/tmux/releases/download/3.6a/tmux-3.6a.tar.gz \
    && tar xzf tmux-3.6a.tar.gz && cd tmux-3.6a \
    && ./configure && make && sudo make install     # /usr/local/bin/tmux 로 설치됨
  cd ~
}
```
찍힌 임시 폴더는 결과를 본 뒤(실패했어도) 따로 지운다: `rm -rf "<찍힌 경로>"`. 설치와 한 명령에 묶으면 `codex exec` 가 전체를 거절한다. 지우기가 거절되면 설치는 그대로 두고 그 경로만 보고한다.

> **`/usr/bin/tmux`(2.7)를 지우지 않는다** - PATH 상 `/usr/local/bin` 이 먼저 오는지만 확인해
> 우회한다(`type -a tmux` 첫 줄이 `/usr/local/bin/tmux` 인지 확인).
> ⚠️ 3.6a 는 이 시점의 버전 고정값이다. 최신 안정판은 https://github.com/tmux/tmux/releases 에서
> 재확인 후 필요하면 `TMUX_VER` 를 바꿔 교체한다.

### Ubuntu / Debian - apt 기본으로 충분
```bash
sudo apt-get update && sudo apt-get install -y tmux
tmux -V
```
Ubuntu 22.04(3.2a)·24.04(3.4)·Debian 12(3.3a) 모두 OMX 요구 버전을 충족한다 - 소스빌드 불필요.

### macOS
```bash
bash "<S>/scripts/brew-bottle.sh" tmux
```
- `<S>` 는 이 스킬 폴더의 절대 경로다. 이 명령이 묶음이 있는지 보고 깔기까지 하므로 `brew install` 을 따로 치지 않는다. 소스로 빌드해야 하면(묶음이 없는 Intel Mac) 깔지 않고 종료 3 으로 끝난다.
- 종료 3 이고 찍힌 목록에 `cmake` 와 `openssl` 이 없으면 1~2분이라 `bash "<S>/scripts/brew-bottle.sh" --build tmux` 로 깐다.
- 둘 가운데 하나라도 있으면 약 15분(4코어 실측) 걸린다고 알리고 사용자가 고르게 한다. 고르면 `--build` 를 붙인 명령을 백그라운드로 돌리고, 끝나기 전에 답을 마치게 되면 어디까지 됐는지 적는다. 물을 수 없으면 깔지 않고, 까닭과 `--build` 를 붙인 명령을 보고에 적는다.

### Windows - psmux
Windows 에는 tmux 가 없어 호환 레이어인 psmux 를 쓴다.
```powershell
winget install --id marlocarlo.psmux -e
tmux -V      # psmux 가 tmux 커맨드 alias 를 자동 등록
```
- psmux 는 tmux 명령을 상당 부분 흉내내지만 **100% 호환은 아니다** - 이상 동작 시 psmux 자체
  버전과 재현 여부를 먼저 의심한다.
- `$team`/HUD 를 쓰려면 psmux 세션 **안에서** `omx` 를 실행해야 한다: `tmux new-session -s codex`
  로 세션을 연 뒤 그 안에서 `omx --madmax --xhigh`.

## 2. 공통 - dubious-ownership 가드
```bash
if ! command -v git >/dev/null; then L="적지 않음(git 이 PATH 에 없음). git 을 깐 뒤 이 블록만 다시 돌림"
elif git config --global --get-all safe.directory | grep -qxF '*'; then L="이 명령 전에 이미 '*'(모든 폴더)가 있어 바꾸지 않음"
elif E=$(git config --global --add safe.directory '*' 2>&1); then L="이번에 '*'(모든 폴더를 믿음)를 전역 설정에 더함. 되돌리는 명령: git config --global --unset-all safe.directory '^[*]\$'"
else L="'*' 를 더하지 못함. 오류: $E"; fi
printf '%s\n' "답에 그대로 옮길 줄: git safe.directory: $L"
```
```powershell
$L = if (-not (Get-Command git -ErrorAction SilentlyContinue)) { '적지 않음(git 이 PATH 에 없음). git 을 깐 뒤 이 블록만 다시 돌림' }
elseif (@(git config --global --get-all safe.directory) -contains '*') { "이 명령 전에 이미 '*'(모든 폴더)가 있어 바꾸지 않음" }
else {
  $E = git config --global --add safe.directory '*' 2>&1
  if ($LASTEXITCODE -eq 0) { "이번에 '*'(모든 폴더를 믿음)를 전역 설정에 더함. 되돌리는 명령: git config --global --unset-all safe.directory '^[*]`$'" } else { "'*' 를 더하지 못함. 오류: $E" }
}
"답에 그대로 옮길 줄: git safe.directory: $L"
```
worker 가 `/tmp` 등 소유권이 모호한 경로에서 실행되면 이 설정 없이는 worktree 생성이 막힌다.

## 검증 (보고 의무)
```bash
tmux -V                                             # 존재 확인 (>=3.2)
type -a tmux 2>/dev/null | head -1                   # Rocky8 에서 이번에 빌드했으면 첫 줄이 /usr/local/bin/tmux 여야 함
tmux new-session -d -s _t && tmux kill-session -t _t && echo "tmux 실동작 OK"
command -v git >/dev/null && git config --global --get safe.directory || echo "safe.directory: git 이 없거나 적힌 것이 없음"
for c in omc omx; do command -v $c >/dev/null && echo "$c: $($c --version 2>&1 | head -1)" || echo "$c: 없음"; done   # Claude Code 는 omc, Codex 는 omx 줄을 봄
```
Windows: `tmux -V`(psmux 버전) + `Get-Command tmux` + `Get-Command omx -ErrorAction SilentlyContinue`(Claude Code 는 `omc`. 있으면 `omx --version`).

4-field 보고: 변경(설치 방법·버전·2절이 낸 `답에 그대로 옮길 줄:` 뒤의 글) / Evidence(위 출력) / 검증(new-session→
kill-session 성공) / Unknown(sudo 권한 없어 소스빌드 불가 등).

되는 것과 안 되는 것을 말할 때(뒤이은 물음에 답할 때도 같음):
- 되는 것에는 이 세션에서 실행해 확인한 것만 판과 함께 적는다(tmux 는 `tmux -V` 값).
- 이 스킬은 omc, omx 를 깔지 않는다. 위 확인이 `없음` 이면 "없음" 과 칠 명령(Claude Code `/banker:setup-omc`, Codex `$banker-setup-omx`, 플러그인 `$banker:setup-omx`)을 적는다. 확인하지 않았으면 "미확인" 으로 적는다.
- `team`, `$team`, HUD, `omx --madmax` 는 omc, omx 가 있어도 tmux 세션 안에서 실행해 보지 않았으면 "미확인" 으로 적는다.

## 함정
- **Rocky8 빌드 의존성 누락**: `libevent-devel`/`ncurses-devel`/`byacc` 없이 `./configure` 하면
  실패 → 위 dnf 목록을 먼저 설치.
- **PATH 우선순위**: `/usr/local/bin/tmux`(3.6a)가 `/usr/bin/tmux`(2.7)보다 먼저 잡히지 않으면
  여전히 구버전이 실행된다 → `type -a tmux` 로 순서 확인, 필요하면 `~/.bashrc` PATH 앞쪽에 추가.
- **psmux 비호환**: 일부 tmux 전용 스크립트·키바인딩이 psmux 에서 다르게 동작할 수 있다 - 완전한
  대체품이 아니라는 전제로 접근.
- **세션 밖 실행**: tmux/psmux 세션 밖에서 `omx --madmax`/`$team`/HUD 를 실행하면 `outside-tmux`
  로 표시되고 기능이 동작하지 않는다 - 실패가 눈에 띄지 않을 수 있으므로 항상 세션 안에서
  실행했는지 먼저 확인한다.
- **dubious-ownership 누락**: `safe.directory` 미설정 시 worker 가 조용히 worktree 를 못 만들고
  idle 상태로만 보일 수 있다.

ARGUMENTS: 없음 (3.2 이상이 없을 때만 OS 자동감지 후 설치 - Rocky8 은 소스빌드, 그 외는 패키지매니저)
