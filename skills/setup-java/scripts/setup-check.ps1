# 새로 연 터미널에서 java, javac, keytool, JAVA_HOME 이 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-check.ps1 [판, 기본 21]   (bash, zsh 는 setup-check.sh). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
$want = if ($args.Count) { [string]$args[0] } else { '21' }
. (Join-Path $PSScriptRoot 'new-shell.ps1')
$script:NsNames += 'JAVA_HOME'   # 이 세션의 값이 아니라 레지스트리의 값으로 잼
$again = '없음(하나가 아님). setup-java 스킬의 5절을 다시 함'

# 판 글의 메이저. 8 까지는 1.8.0 처럼 적음
function Get-Major([string]$Version) { return ($Version -replace '^1\.', '') -replace '\D.*$', '' }

function Test-Java([string]$Name, [string]$Before) {
  Test-Tool 60 $Name "$Name -version"
  $v = [string](Get-Match ($Before + '"?\d[^\s"]*')) -replace '^\D*', ''
  if ($script:Code -ne 0) { Add-Fails $Name "$Name -version" $again }
  elseif ((Get-Major $v) -eq $want) { Add-Works "$Name $v, 자리 $($script:At)" "$Name -version" }
  else {
    if (-not $v) { $v = '판을 알 수 없는 것' }
    Say no "${Name}: $want 이 아니라 $v 이 먼저 잡힘(자리 $($script:At), ``$Name -version``, 종료 0). 새 터미널의 PATH 는 시스템 것이 사용자 것보다 앞임. 칠 명령: setup-java 스킬 5절의 관리자 PowerShell 블록"
  }
}

function Test-JavaHome {
  $java = Get-NewEnv 'JAVA_HOME'
  if (-not $java) {
    $here = if ($env:JAVA_HOME) { "(이 세션에만 $env:JAVA_HOME 로 있음)" }
    Say no "새 터미널의 JAVA_HOME: 비어 있음$here. 칠 명령: $again"; return
  }
  $javac = Join-Path (Join-Path $java 'bin') 'javac'
  Invoke-New 60 'new' "`"$javac`" -version"
  $v = Get-Match 'javac \d\S*'
  if ($script:Code -eq 0 -and (Get-Major ($v -replace '^javac ', '')) -eq $want) {
    Say ok "새 터미널의 JAVA_HOME: $java (``%JAVA_HOME%\bin\javac -version``, 종료 0, $v)"
    Say note '새 터미널에서 띄운 스크립트와 프로그램은 이 JAVA_HOME 을 그대로 물려받음'
  } else {
    if (-not $v) { $v = '오류: ' + (Get-Why) }
    Say no "새 터미널의 JAVA_HOME: $java 이나 JDK $want 이 아님(``%JAVA_HOME%\bin\javac -version``, $(Get-CodeText), $v). 칠 명령: $again"
  }
}

Test-Java 'java' 'version '
Test-Java 'javac' 'javac '
Test-Java 'keytool' 'keytool '
Test-JavaHome
Say note '이미 떠 있던 프로그램과 서비스는 옛 JAVA_HOME 을 씀. 다시 띄워야 하고, 다른 계정으로 도는 서비스는 사용자 변수를 받지 않음'
# 공통 부분이 내지 않는 마지막 줄. 뒤의 물음에 다시 돌리지 않고 앞의 글을 옮긴 일이 있어, 지시를 출력의 맨 끝에 둠. 콘솔 인코딩은 그 뒤에 되돌림
$old = $script:NsOldEncoding
$script:NsOldEncoding = New-Object Text.UTF8Encoding $false
Write-Result
[Console]::Out.WriteLine("[다음 물음] 위의 글은 지금 잰 것임. `"새 터미널에서 되나`" 같은 뒤의 물음에는 이 글을 기억으로 옮기지 말고 같은 명령을 그때 다시 돌려 새 글을 보냄: ``powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`"$(if ($args.Count) { " $want" })``")
try { [Console]::OutputEncoding = $old } catch { }
