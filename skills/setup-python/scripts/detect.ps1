# 설치 전 python3 과, Python, pipx, uv 가운데 모자란 것을 판정함. 아무것도 깔거나 바꾸지 않음
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File detect.ps1
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$p = @(Get-Command python3 -CommandType Application -ErrorAction SilentlyContinue)[0].Source; $v = if ($p) { cmd /c 'python3 --version 2>&1' }
"답에 그대로 옮길 줄: 설치 전 python3: $(if (-not $p) { '없음' } elseif ($LASTEXITCODE -eq 0) { "$v, $p" } elseif ($p -like '*\WindowsApps\*') { "없음(스토어 스텁 $p)" } else { "실행되지 않음(종료 $LASTEXITCODE, $p)" })"
$env:PYTHON_MANAGER_AUTOMATIC_INSTALL = 'false'   # py 가 없는 판을 내려받지 않게
$py = @(foreach ($c in 'py -3.11', 'py -3.12', 'py -3.13', 'py -3.14', 'python', 'python3') {
  $a = @(-split $c); $rest = @($a | Select-Object -Skip 1)
  if ((Get-Command $a[0] -ErrorAction SilentlyContinue) -and "$(& $a[0] @rest --version 2>&1)" -match '^Python (3\.(\d+)\S*)' -and [int]$Matches[2] -ge 11) { "$($Matches[1]) ($c)" }
})
function Find-Tool($n) {
  foreach ($c in $n, "$HOME\.local\bin\$n.exe") {
    if ((Get-Command $c -ErrorAction SilentlyContinue) -and "$(& $c --version 2>$null)" -match '\d+(\.\d+)+') { return "$($Matches[0]) ($((Get-Command $c).Source))" }
  }
}
$x = Find-Tool pipx; $u = Find-Tool uv
$no = @(if (-not $py) { 'Python' }; if (-not $x) { 'pipx' }; if (-not $u) { 'uv' })
$s = "Python $(if ($py) { $py -join ', ' } else { '없음' }), pipx $(if ($x) { $x } else { '없음' }), uv $(if ($u) { $u } else { '없음' })"
if ($no) { "판정: 설치 필요 - 모자란 것만: $($no -join ' '). $s" } else { "판정: 이미 있음 - 아무것도 깔지 않고 rc 파일도 바꾸지 않음. $s" }
