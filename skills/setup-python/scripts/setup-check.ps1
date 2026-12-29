# 새로 연 터미널에서 python, pipx, uv 가 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-check.ps1   (bash, zsh 는 setup-check.sh). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. (Join-Path $PSScriptRoot 'new-shell.ps1')
$env:PYTHON_MANAGER_AUTOMATIC_INSTALL = 'false'   # Python install manager 의 py 가 없는 판을 내려받지 않게
$script:Found = $false
$python = '`winget install --id Python.Python.3.11 -e`'
$again = '없음(하나가 아님). setup-python 스킬의 공통 설치를 다시 함'

# py 로 부르는 판. 깔리지 않은 판은 적지 않음
function Test-Versioned {
  foreach ($v in '3.11', '3.12', '3.13') {
    Test-Tool 30 'py' "py -$v --version"
    $got = Get-Match 'Python \d\S*'
    if ($script:Code -eq 0 -and $got) { Add-Works $got "py -$v --version"; $script:Found = $true }
  }
}

# 이름만으로 부르는 python 과 python3. Microsoft Store 의 스텁은 자리만 있고 판을 내지 않음
function Test-Default([string]$Name, [string]$Label) {
  Test-Tool 30 $Name "$Name --version"
  $got = Get-Match 'Python \d\S*'
  if ($script:Mode -eq 'none') { Say note "${Label}: 없음" }
  elseif ($script:Code -eq 0 -and $got) {
    if ($script:Mode -ne 'new') { Say note "${Label}: 새 터미널에는 없음. $got 는 이 세션에서만 찾음($($script:At))"; return }
    Say ok "${Label}: $got, 자리 $($script:At) (``$Name --version``, 종료 0)"
    if ($got -match '^Python 3\.(\d+)' -and [int]$Matches[1] -ge 11) { $script:Found = $true }
  }
  elseif ($script:At -match '[\\/]WindowsApps[\\/]') {
    $off = if ($Name -eq 'python3') { '별칭을 꺼도 python.org 설치본에는 python3.exe 가 없어 `python3` 명령은 생기지 않음' } else { '스텁은 설정 > 앱 > 고급 앱 설정 > 앱 실행 별칭에서 끔' }
    Say note "${Label}: 없음(스토어 스텁 $($script:At), $(Get-CodeText)). ``py -3.11`` 로 부름. $off"
  }
  else { Say no "${Label}: 실행되지 않음($($script:At), $(Get-CodeText), 오류: $(Get-Why))" }
}

function Test-Simple([string]$Name) {
  Test-Tool 60 $Name "$Name --version"
  if ($script:Code -eq 0) { Add-Works "$Name $(Get-Match '\d+(?:\.\d+)+')" "$Name --version" } else { Add-Fails $Name "$Name --version" $again }
}

# 설치 전 연결 확인 때는 pip 이 없어 설정을 읽지 못했을 수 있어, 깔고 난 뒤에 다시 읽음. 주소는 토큰이 들 수 있어 호스트만 적음
function Test-Index {
  Invoke-New 60 'new' 'pip config list || py -3.11 -m pip config list || py -3.12 -m pip config list || py -3.13 -m pip config list || python -m pip config list'
  if ($script:Code -isnot [int] -or $script:Code -ne 0) { Say note "설치 뒤 pip 설정: 읽지 못함($(Get-CodeText)). 사내 미러를 정해 두었는지 알 수 없음"; return }
  $set = @([regex]::Matches($script:Out, "(?m)^([^=\n]*index-url)='(?:[^:'\n]*://(?:[^'\n]*@)?([^/?'\n]*))?") | ForEach-Object { "$($_.Groups[1].Value)($($_.Groups[2].Value))" })
  if ($set) { Say note "설치 뒤 pip 설정: 색인을 따로 정함. $($set -join ', ') (``pip config list``, 종료 0)" }
  else { Say note '설치 뒤 pip 설정: index-url 없음(정해 둔 미러 없음) (`pip config list`, 종료 0)' }
}

$script:NsMore = @("$HOME\.local\bin")
Test-Versioned
Test-Default 'python' 'python'
Test-Default 'python3' '설치 뒤 python3'
if (-not $script:Found) { Say no "Python 3.11 이상: 되는 것을 찾지 못함. 칠 명령: $python" }
Test-Simple 'pipx'
Test-Simple 'uv'
Test-Index
Write-Result
