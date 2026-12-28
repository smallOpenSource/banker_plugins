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
  elseif ($script:At -match '[\\/]WindowsApps[\\/]') { Say note "${Label}: 없음(스토어 스텁 $($script:At), $(Get-CodeText)). ``py -3.11`` 로 부름. 스텁은 설정 > 앱 > 고급 앱 설정 > 앱 실행 별칭에서 끔" }
  else { Say no "${Label}: 실행되지 않음($($script:At), $(Get-CodeText), 오류: $(Get-Why))" }
}

function Test-Simple([string]$Name) {
  Test-Tool 60 $Name "$Name --version"
  if ($script:Code -eq 0) { Add-Works "$Name $(Get-Match '\d+(?:\.\d+)+')" "$Name --version" } else { Add-Fails $Name "$Name --version" $again }
}

$script:NsMore = @("$HOME\.local\bin")
Test-Versioned
Test-Default 'python' 'python'
Test-Default 'python3' '설치 뒤 python3'
if (-not $script:Found) { Say no "Python 3.11 이상: 되는 것을 찾지 못함. 칠 명령: $python" }
Test-Simple 'pipx'
Test-Simple 'uv'
# 공통 부분이 내지 않는 마지막 줄. 뒤의 물음에 다시 돌리지 않고 앞의 글을 옮긴 일이 있어, 지시를 출력의 맨 끝에 둠. 콘솔 인코딩은 그 뒤에 되돌림
$old = $script:NsOldEncoding
$script:NsOldEncoding = New-Object Text.UTF8Encoding $false
Write-Result
[Console]::Out.WriteLine("[다음 물음] 위의 글은 지금 잰 것임. `"새 터미널에서 되나`" 같은 뒤의 물음에는 이 글을 기억으로 옮기지 말고 같은 명령을 그때 다시 돌려 새 글을 보냄: ``powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`"``")
try { [Console]::OutputEncoding = $old } catch { }
