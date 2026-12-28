---
name: setup-java
description: "JDK 21 을 설치하고 `JAVA_HOME` 을 설정. `alternatives` 로 `java` 와 `javac` 의 버전 비대칭을 막고, Debian 은 Adoptium 만 씀. jdtls 같은 Java LSP 의 전제. 'setup-java'/'JDK 설치'/'Java 21 설치' 또는 `/banker:setup` 시 사용."
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'echo \" >/dev/null; set -f; IFS=; exec sh $CLAUDE_PLUGIN_ROOT/hooks/with-node.sh reply-check.mjs setup-check. #\" | Out-Null; if (!(gcm node -ea 0)) { $env:Path += ";$env:ProgramFiles\nodejs;C:\nvm4w\nodejs" }; if (gcm node -ea 0) { node "$env:CLAUDE_PLUGIN_ROOT/hooks/run.cjs" "$env:CLAUDE_PLUGIN_ROOT/hooks/reply-check.mjs" setup-check. }'
          timeout: 10
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# setup-java: JDK 21 + JAVA_HOME 설치

Java LSP(`jdtls`) 등 Java 도구가 요구하는 JDK 21과 `JAVA_HOME`을 설치·구성한다.
21 이상의 `java` 와 `javac` 가 이미 함께 돌면, 다른 배포본이나 25 여도 JDK 를 깔지 않는다(0절의 판정). 답변은 한글(명령·경로는 영문).

## 런타임 배선
- **Claude Code**: `docs-setup`의 PlantUML 렌더(`java -jar plantuml.jar`)가 java 존재를 전제로 동작.
- **Codex/OMX**: `jdtls`(Java LSP)와 Spring Boot Language Server(`java -jar ...`)가 JDK 21을 요구한다. 이를 실제로 내려받아 구동하는 별도 LSP 설치 스킬(예: setup-lsp)의 전제조건이 이 스킬이다.
- 이 스킬은 JDK 설치·`JAVA_HOME` 확정까지만 담당하고, jdtls 자체 배포·`JDTLS_JVM_ARGS` 같은 힙 튜닝은 LSP 설치 스킬의 영역이다.

## 0. 감지 (먼저, 추정 금지)
```bash
[ -f /etc/os-release ] && . /etc/os-release && echo "distro=$ID ${VERSION_ID}"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ;; *) A="암호가 필요함(sudo 줄은 사용자가 직접 돌려야 함)"; command -v sudo >/dev/null || A="sudo 없음"; sudo -n true 2>/dev/null && A="암호 없이 됨"; [ "$(id -u)" != 0 ] || A="이미 root(sudo 가 없으면 떼고 돌림)"
  echo "관리자 권한: $A" ;; esac   # sudo 줄에만 필요함(brew 는 아님). sudo -n -v 는 NOPASSWD 여도 실패할 수 있어 쓰지 않음
ver() { V=$("${1}" -version 2>&1) || V=; V=${V##*javac }; V=${V#*version ?}; printf %s "${V%%[!0-9._]*}"; }   # 뜨지 않으면 빈 값(macOS 의 /usr/bin/java 스텁도)
J=$(ver java); C=$(ver javac); H=; [ -z "${JAVA_HOME:-}" ] || H=$(ver "$JAVA_HOME/bin/javac")
S="java ${J:-없음}${J:+ ($(command -v java))}, javac ${C:-없음}${C:+ ($(command -v javac))}, JAVA_HOME ${JAVA_HOME:-미설정} (그 안의 javac ${H:-없음})"
if [ "${J%%.*}" != "${C%%.*}" ] || ! [ "${J%%.*}" -ge 21 ] 2>/dev/null; then echo "판정: 설치 필요 - $S. 21 이상의 java 와 javac 가 같은 메이저로 함께 돌아야 함"
elif [ "${H%%.*}" -ge 21 ] 2>/dev/null && case "$JAVA_HOME" in */java-*-openjdk-[0-9]*) false ;; esac; then echo "판정: 이미 있음 - 아무것도 깔지 않음. $S"
else echo "판정: 이미 있음 - JDK 는 깔지 않고 JAVA_HOME 만 맞춤(바꾸는 것은 셸 설정 파일의 BANKER_JAVA 블록 하나). $S"
fi
```
```powershell
$PSVersionTable.PSVersion
$j = if ((Get-Command java -ErrorAction SilentlyContinue) -and "$(java -version 2>&1)" -match 'version "([\d.]+)') { $Matches[1] }
$c = if ((Get-Command javac -ErrorAction SilentlyContinue) -and "$(javac -version 2>&1)" -match 'javac ([\d.]+)') { $Matches[1] }
$jh = [Environment]::GetEnvironmentVariable('JAVA_HOME', 'User'); if (-not $jh) { $jh = [Environment]::GetEnvironmentVariable('JAVA_HOME', 'Machine') }   # 새 터미널이 받을 값
$h = if ($jh -and (Get-Command "$jh\bin\javac" -ErrorAction SilentlyContinue) -and "$(& "$jh\bin\javac" -version 2>&1)" -match 'javac ([\d.]+)') { $Matches[1] }
$jm, $cm, $hm = $j, $c, $h | ForEach-Object { [int]("$_" -split '\.')[0] }
$s = "java $(if ($j) { "$j ($((Get-Command java).Source))" } else { '없음' }), javac $(if ($c) { "$c ($((Get-Command javac).Source))" } else { '없음' }), JAVA_HOME $(if ($jh) { $jh } else { '미설정' }) (그 안의 javac $(if ($h) { $h } else { '없음' }))"
if ($jm -lt 21 -or $jm -ne $cm) { "판정: 설치 필요 - $s. 21 이상의 java 와 javac 가 같은 메이저로 함께 돌아야 함" }
elseif ($hm -ge 21) { "판정: 이미 있음 - 아무것도 깔지 않음. $s" }
else { "판정: 이미 있음 - JDK 는 깔지 않고 JAVA_HOME 만 맞춤(바꾸는 것은 사용자 환경 변수 JAVA_HOME 하나). $s" }
```
- **`판정: 이미 있음 - 아무것도 깔지 않음` 이면 깔지 않고 바로 검증 절의 한 줄을 돌려 그 글을 보낸다.** 네트워크 확인도 하지 않는다. 판정 줄의 판과 자리도 적고 변경은 "없음" 으로 적는다.
- **`판정: 이미 있음 - JDK 는 깔지 않고 JAVA_HOME 만 맞춤` 이면** 1~5절을 하지 않고 아래 "JAVA_HOME 만 맞추기" 로 간다. 네트워크 확인도 하지 않는다.
- `판정: 설치 필요` 면 아래로 간다. `javac` 가 없거나(JRE 만 있음) `java` 와 메이저가 다른 때도 여기 든다.
- `이미 있음` 이어도 사용자가 `--version` 을 주었거나 새로 깔라고 분명히 말한 때만 아래로 간다. `/banker:setup` 의 목록에서 이 항목을 고른 것은 그런 말이 아니다.

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 10초 안에 닿는지 먼저 본다. 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://packages.adoptium.net   # Debian 12 의 Adoptium 저장소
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
sudo dnf install -y java-21-openjdk-devel
JAVA21_HOME=$(readlink -f /usr/lib/jvm/java-21-openjdk)   # 링크 하나만. `*` 를 붙이면 판 폴더에도 맞아 두 줄이 됨
sudo alternatives --set java "$JAVA21_HOME/bin/java"
sudo alternatives --set javac "$JAVA21_HOME/bin/javac"
for c in java javac keytool; do [ "$(readlink -f /usr/bin/$c)" = "$JAVA21_HOME/bin/$c" ] && echo "$c=21" || echo "$c: 21 이 아니거나 없음($(readlink -f /usr/bin/$c))"; done
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk   # 판이 바뀌어도 남는 링크. 아래 "rc 마커 공통"이 참조
```
- 꾸러미는 `java`(`keytool`, `jcmd` 등이 딸림)와 `javac`(`jar`, `javadoc` 등이 딸림) 두 그룹을 스스로 등록한다. 버전을 바꿀 때는 늘 둘을 함께 `--set` 한다. `java` 만 바꾸면 컴파일은 옛 버전으로 돈다(비대칭).
- `alternatives --install` 로 `java` 를 다시 등록하지 않는다. 꾸러미의 등록을 덮어써 딸린 `/usr/bin/keytool` 과 `jcmd` 가 사라진다(Rocky 8, 9 실측).
- `JAVA_HOME` 이 판 번호가 든 폴더(`/usr/lib/jvm/java-21-openjdk-21.0...`)면 0절이 `JAVA_HOME 만 맞춤` 으로 판정한다. 그 폴더는 `dnf update` 뒤에 없어진다.
- JDK 8 과 함께 있던 PC 는 21 로 바꾼 뒤 `jcmd` 가 PATH 에 없을 수 있다. `$JAVA_HOME/bin/jcmd` 로 부른다.
- **이미 `keytool` 이 사라진 PC 되살리기.** 위 블록이 `keytool` 을 없다고 찍고, `LANG=C alternatives --display java` 의 21 줄에 `family` 가 없을 때만 한다. 등록을 지우고 두 꾸러미를 다시 설치하며 그동안 `java` 가 PATH 에서 빠질 수 있다고 알리고, 사용자의 확인을 받은 뒤 돌린다. 물을 수 없으면 하지 않고 명령만 보고한다.
```bash
dnf -q repoquery $(rpm -q java-21-openjdk-headless java-21-openjdk-devel)   # 깔린 판이 저장소에 있는지. 두 줄이 아니면 아래를 하지 않음(지운 뒤 다시 깔지 못함)
```
```bash
sudo alternatives --remove java "$(readlink -f /usr/lib/jvm/java-21-openjdk)/bin/java" && sudo dnf reinstall -y java-21-openjdk-headless java-21-openjdk-devel
```
- 그 뒤 위 블록을 다시 돌려 셋이 모두 21 인지 본다(Rocky 8, 9 실측). `java-21-openjdk-headless` 만 다시 설치하면 `keytool` 은 돌아오지만 `/usr/bin/javac` 와 `jar` 가 사라지므로 하지 않는다.

## 2. Ubuntu 20.04~24.04
```bash
sudo apt update
sudo apt install -y openjdk-21-jdk || echo "openjdk-21-jdk 미제공. 아래 3. Debian의 Adoptium 블록을 그대로 적용"
export JAVA_HOME="/usr/lib/jvm/java-21-openjdk-$(dpkg --print-architecture)"   # 아래 "rc 마커 공통"이 참조
for c in java javac keytool; do sudo update-alternatives --set $c "$JAVA_HOME/bin/$c"; done   # 셋은 따로 된 그룹이라 함께 고름
```

## 3. Debian 12 (bookworm): Adoptium Temurin 전용
⚠️ **default·backports 저장소 모두 JDK 21을 제공하지 않는다.** Adoptium 레포 추가가 유일한 경로(재확인: 배포판이 이후 21을 backport하면 이 단계는 생략 가능).
```bash
for p in wget gnupg; do
  if dpkg -s "$p" 2>/dev/null | grep -q '^Status: install ok installed'; then A="이미 있었음"; elif sudo apt-get install -y "$p"; then A="이번에 깖"; else A="못 깖"; fi
  echo "답에 그대로 옮길 줄: $p: $A"
done
wget -qO - --timeout=10 --tries=2 https://packages.adoptium.net/artifactory/api/gpg/key/public | \
  sudo gpg --dearmor -o /usr/share/keyrings/adoptium.gpg
echo "deb [signed-by=/usr/share/keyrings/adoptium.gpg] https://packages.adoptium.net/artifactory/deb bookworm main" | \
  sudo tee /etc/apt/sources.list.d/adoptium.list
sudo apt-get update
sudo apt-get install -y temurin-21-jdk
export JAVA_HOME="/usr/lib/jvm/temurin-21-jdk-$(dpkg --print-architecture)"   # amd64/arm64 자동
for c in java javac keytool; do sudo update-alternatives --set $c "$JAVA_HOME/bin/$c"; done
```
(Ubuntu에서 `openjdk-21-jdk`가 없을 때도 이 블록을 그대로 재사용한다.)

## 4. macOS (Apple Silicon / Intel)
```zsh
bash "<S>/scripts/brew-bottle.sh" openjdk@21
```
`<S>` 는 이 스킬 폴더의 절대 경로다. 이 명령이 묶음이 있는지 보고 깔기까지 하므로 `brew install` 을 따로 치지 않는다. 소스로 빌드해야 하면(묶음이 없는 Intel Mac) 깔지 않고 종료 3 으로 끝난다.

종료 0 이면 연결한다(sudo 는 `ln` 한 번뿐. `JAVA_HOME` 은 아래 공통 rc 블록이 참조):
```zsh
sudo ln -sfn "$(brew --prefix openjdk@21)/libexec/openjdk.jdk" \
  /Library/Java/JavaVirtualMachines/openjdk-21.jdk
export JAVA_HOME="$(brew --prefix openjdk@21)"
/usr/libexec/java_home -v 21
```
Apple Silicon(`/opt/homebrew`)·Intel(`/usr/local`) 차이는 `brew --prefix`가 자동 흡수하므로 이 스크립트는 두 아키텍처에 동일 적용.

종료 3 이거나 Xcode.app 이 필요하다며 실패하면 소스로 빌드하지 않는다. 위 연결 대신 Adoptium 의 Temurin 21 pkg 를 깐다(관리자 암호 필요):
```zsh
brew install --cask temurin@21 && export JAVA_HOME="$(/usr/libexec/java_home -v 21)"
```

## 5. Windows 10/11
```powershell
winget install --id Microsoft.OpenJDK.21 -e
& {
  $ErrorActionPreference = 'Stop'
  trap { "답에 그대로 옮길 줄: 사용자 PATH 와 JAVA_HOME: 끝까지 하지 못함. 오류: $_"; break }
  $jdk = (Get-ChildItem "$env:ProgramFiles\Microsoft\jdk-21*" -Directory | Select-Object -First 1).FullName
  if (-not $jdk) { throw "jdk-21 폴더가 없음: $env:ProgramFiles\Microsoft" }
  $dir = "$jdk\bin"
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
  $old = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')   # %...% 를 풀지 않은 값. 그대로 두고 더하기만 함
  $now = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::ExpandEnvironmentVariables($old)
  if (($now -split ';' | ForEach-Object { $_.Trim('"').TrimEnd('\') }) -contains $dir) { "답에 그대로 옮길 줄: 이 명령 전에 이미 PATH 에 있음: $dir" } else {
    $key.SetValue('Path', (($dir, $old.TrimEnd(';') | Where-Object { $_ }) -join ';'), 'ExpandString')
    "답에 그대로 옮길 줄: 이번에 사용자 PATH 에 더함: $dir"
  }
  $key.Close()
  $had = [Environment]::GetEnvironmentVariable('JAVA_HOME', 'User')
  [Environment]::SetEnvironmentVariable('JAVA_HOME', $jdk, 'User')   # 떠 있는 탐색기도 이때 PATH 를 다시 읽음
  "답에 그대로 옮길 줄: 사용자 JAVA_HOME: " + $(if ($had -eq $jdk) { "이 명령 전에 이미 $had 이라 그대로 둠" } elseif ($had) { "$had 에서 $jdk 로 바꿈. 되돌리는 명령: [Environment]::SetEnvironmentVariable('JAVA_HOME', '$had', 'User')" } else { "이번에 $jdk 로 정함(전에는 없음). 되돌리는 명령: [Environment]::SetEnvironmentVariable('JAVA_HOME', [NullString]::Value, 'User')" })
}
```
- 새 터미널의 PATH 는 Machine 이 앞이고 User 가 뒤다. Machine 에 구버전(Java 8 등)이 있으면 User 에 더해도 구버전이 먼저 잡힌다.
- 검증 절의 글이 21 이 아닌 판이 먼저 잡힌다고 하면 그 판과 자리를 그대로 보고하고, 아래를 관리자 PowerShell 에서 칠 명령으로 준다. 직접 돌리지 않는다. 구버전 `java` 를 PATH 로 찾던 다른 프로그램도 21 을 쓰게 된다고 함께 알린다. `JAVA_HOME` 을 읽는 도구는 이 명령 없이도 21 을 쓴다.
- "새 터미널에서 된다" 는 검증 절의 글에서 종료 0 으로 21 이 나온 것에만 적는다.
```powershell
& {   # 관리자 PowerShell. 시스템 PATH 의 맨 앞에 JDK 21 을 둠
  $ErrorActionPreference = 'Stop'
  $jdk = (Get-ChildItem "$env:ProgramFiles\Microsoft\jdk-21*" -Directory | Select-Object -First 1).FullName
  if (-not $jdk) { throw "jdk-21 폴더가 없음: $env:ProgramFiles\Microsoft" }
  $dir = "$jdk\bin"
  $key = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\CurrentControlSet\Control\Session Manager\Environment', $true)
  $old = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
  "바꾸기 전 시스템 PATH(되돌릴 때 씀): $old"
  $rest = $old -split ';' | Where-Object { $_ -and $_.Trim('"').TrimEnd('\') -ne $dir }
  $key.SetValue('Path', ((@($dir) + @($rest)) -join ';'), 'ExpandString')
  $key.Close()
  "시스템 PATH 맨 앞에 둠: $dir (로그아웃했다 다시 로그인하면 모든 새 터미널에 적용)"
}
```

## JAVA_HOME 만 맞추기 (JDK 는 이미 있음)
먼저 검증 절의 한 줄을 돌린다. 새 터미널의 `JAVA_HOME` 이 되는 것으로 나오고 판 번호가 든 폴더가 아니면, 이 세션만 옛 값을 가진 것이니 아무것도 바꾸지 않고 끝낸다. 아니면 지금 도는 `java` 의 JDK 로 맞춘다. Linux 와 macOS 는 이 블록에 아래 "rc 마커 공통" 을 한 명령으로 이어서 돌린다.
```bash
S=$(java -XshowSettings:properties -version 2>&1); M=$(printf '%s\n' "$S" | sed -n 's/^ *java\.specification\.version = //p')
JAVA_HOME=$(printf '%s\n' "$S" | sed -n 's/^ *java\.home = //p'); IN=libexec/openjdk.jdk/Contents/Home
for L in "/usr/lib/jvm/java-$M-openjdk" "$HOME/.sdkman/candidates/java/current" "/opt/homebrew/opt/openjdk@$M/$IN" "/opt/homebrew/opt/openjdk/$IN" "/usr/local/opt/openjdk@$M/$IN" "/usr/local/opt/openjdk/$IN"; do
  [ ! "$L" -ef "$JAVA_HOME" ] || JAVA_HOME=$L   # 같은 JDK 를 가리키고 판이 바뀌어도 남는 링크
done
export JAVA_HOME; echo "맞출 JAVA_HOME: $JAVA_HOME"
```
```powershell
$jh = java -XshowSettings:properties -version 2>&1 | ForEach-Object { if ("$_" -match '^\s*java\.home = (.+?)\s*$') { $Matches[1] } }
$L = if (-not ($jh -and (Get-Command "$jh\bin\javac" -ErrorAction SilentlyContinue))) { "JDK 가 아니라 적지 않음: $jh" } else {
  try {
    $had = [Environment]::GetEnvironmentVariable('JAVA_HOME', 'User')
    [Environment]::SetEnvironmentVariable('JAVA_HOME', $jh, 'User')
    $(if ($had -eq $jh) { "이 명령 전에 이미 $had 이라 그대로 둠" } elseif ($had) { "$had 에서 $jh 로 바꿈. 되돌리는 명령: [Environment]::SetEnvironmentVariable('JAVA_HOME', '$had', 'User')" } else { "이번에 $jh 로 정함(전에는 없음). 되돌리는 명령: [Environment]::SetEnvironmentVariable('JAVA_HOME', [NullString]::Value, 'User')" })
  } catch { "$jh 를 적지 못함. 오류: $_" }
}
"답에 그대로 옮길 줄: 사용자 JAVA_HOME: $L"
```
그 뒤 검증 절로 간다. `java` 의 메이저가 21 이 아니면 그 수를 끝에 준다.

## rc 마커 공통 (Linux/macOS, Windows 제외)
위 절의 `export JAVA_HOME=...` 줄과 한 명령으로 이어서 돌린다. 따로 돌리면 옛 `JAVA_HOME` 을 적을 수 있다.
```bash
RC_FILE="$HOME/.bashrc"   # 새 터미널이 읽는 파일. macOS 의 bash 는 셋 가운데 처음 있는 것만 읽으므로 있는 것에 적음
case "${SHELL:-}:$(uname -s)" in
  */zsh:* | :Darwin) RC_FILE="${ZDOTDIR:-$HOME}/.zshrc" ;;
  *:Darwin) RC_FILE="$HOME/.bash_profile"; for F in .profile .bash_login .bash_profile; do [ ! -r "$HOME/$F" ] || RC_FILE="$HOME/$F"; done ;;
esac
if [ ! -x "$JAVA_HOME/bin/javac" ]; then L="적지 않음(JAVA_HOME 이 JDK 가 아님: '$JAVA_HOME')"
elif grep -q '### BANKER_JAVA_BEGIN ###' "$RC_FILE" 2>/dev/null; then   # 있던 블록은 JAVA_HOME 값만 고침
  OLD=$(sed -n '/### BANKER_JAVA_BEGIN ###/,/### BANKER_JAVA_END ###/s/^export JAVA_HOME=//p' "$RC_FILE")
  if [ "$OLD" = "\"$JAVA_HOME\"" ]; then L="이 명령 전에 이미 JAVA_HOME=$OLD 블록이 있어 바꾸지 않음"
  elif [ -n "$OLD" ] && NEW=$(sed "/### BANKER_JAVA_BEGIN ###/,/### BANKER_JAVA_END ###/s|^export JAVA_HOME=.*|export JAVA_HOME=\"$JAVA_HOME\"|" "$RC_FILE") && [ -n "$NEW" ] && printf '%s\n' "$NEW" > "$RC_FILE"; then L="전부터 있던 블록의 JAVA_HOME 값만 \"$JAVA_HOME\" 로 고침. 앞의 값: $OLD"
  else L="전부터 있던 블록의 JAVA_HOME 을 고치지 못함(앞의 값: ${OLD:-없음})"; fi
elif cat >> "$RC_FILE" <<EOF

### BANKER_JAVA_BEGIN ###
export JAVA_HOME="$JAVA_HOME"
export PATH="\$JAVA_HOME/bin:\$PATH"
### BANKER_JAVA_END ###
EOF
then L="이번에 JAVA_HOME=$JAVA_HOME 블록을 더함. 되돌리려면 그 파일에서 BANKER_JAVA_BEGIN 줄부터 BANKER_JAVA_END 줄까지 지움"
else L="블록을 쓰지 못함(오류는 이 명령 출력의 앞줄)"; fi
printf '%s\n' "답에 그대로 옮길 줄: $RC_FILE: $L"
source "$RC_FILE"
```

## 검증 (보고 의무)
설치 뒤의 첫 보고에도, "새 터미널에서 되나" 같은 뒤의 물음에도 아래 한 줄을 그때 다시 돌린다. 확인 명령을 따로 짓지 않는다. `<S>` 는 이 스킬 폴더의 절대 경로다. 아무것도 내려받지 않는다. 21 이 아닌 판을 깔았거나 그 판이 이미 있으면 끝에 그 판을 준다(예: `25`). 도구의 시간 제한을 600초로 준다.
```bash
bash "<S>/scripts/setup-check.sh"
```
Windows 는 이 줄이다(Git Bash 에서는 `powershell.exe` 부터).
```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/setup-check.ps1"
```
- 명령마다 셸을 새로 띄워 java, javac, keytool 의 판과 자리, `JAVA_HOME` 을 잰다. Linux 와 macOS 는 그 셸이 띄운 `bash -c` 에서도 잰다. 안 되는 것이 있어도 끝까지 가고 종료 0 이다.
- **`[보낼 글]` 과 `[보낼 글 끝]` 사이를 글자 그대로 답에 넣는다.** 판, 자리, 종료 코드를 줄이거나 고치지 않는다. 그 뒤의 `[다음 물음]` 줄은 에이전트가 따를 지시이니 답에 넣지 않는다. 글에 없는 것은 새 터미널에서 된다거나 안 된다고 적지 않는다.
- 새 터미널에서 띄운 스크립트와 `bash -c` 는 export 한 `JAVA_HOME` 을 물려받는다. 환경을 비운 `env -i ... bash -c` 의 결과를 새 터미널에서 안 되는 것으로 적지 않는다.
- systemd 서비스에는 `/etc/environment` 가 아니라 유닛의 `Environment=JAVA_HOME=...` 를 안내한다.
- 스크립트가 `[보낼 글 끝]` 을 내지 못했으면 새 터미널에서 되는지는 "확인하지 못함" 이다. 그 오류와 종료 코드를 그대로 적는다.

4-field 보고: 변경(설치 패키지·alternatives 전환·JAVA_HOME 값) / Evidence(위의 글) / 검증(java·javac·keytool 버전 일치) / Unknown(관리자 권한 부재로 alternatives 미실행 등, 가짜 성공 금지).

## 함정
- **java/javac 비대칭**: `alternatives`(RHEL 계열)·`update-alternatives`(Debian 계열)에서 `java`만 바꾸면 "실행은 21, 컴파일은 8" 같은 사고 발생. RHEL 계열은 `java`(`keytool` 딸림)와 `javac` 두 그룹, Ubuntu 는 `java`, `javac`, `keytool` 이 모두 따로 된 그룹(24.04 실측) → 함께 바꾸고 전환 직후 세 버전 대조.
- **Debian 12 저장소 공백**: default·backports 모두 21 없음 → Adoptium 필수(버전 상황은 실행 전 재확인).
- **Adoptium GPG/네트워크 차단**: 사내 프록시 환경이면 `packages.adoptium.net` 접근이 막힐 수 있음 → 정직 보고, 프록시 예외 요청.
- **macOS symlink**: 1회성 sudo. `brew upgrade`로 21 내 패치 버전이 올라가도 재실행 불요하나, 메이저가 바뀌면(예: 21→25) 재실행 필요.
- **Windows JAVA_HOME 누락**: 설정 안 하면 jdtls 등이 엉뚱한(또는 없는) JRE를 찾아 조용히 실패 → User-scope로 명시 설정 후 새 터미널에서 확인.
- **버전 기준 재확인**: JDK 21 고정은 jdtls 호환 기준(2026-07 시점). 이후 jdtls·Spring Boot LS가 더 최신 LTS(예: 25)를 요구하게 되면 이 스킬의 버전 인자를 올려 재실행.

ARGUMENTS: [--version <n>] (없으면 21 이상이 없을 때만 21 을 설치)
