# 새로 연 터미널에서 tmux(psmux, 임시 세션까지)와 omc, omx 를 실제로 돌려 보고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-check.ps1   (bash, zsh 는 setup-check.sh). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. (Join-Path $PSScriptRoot 'new-shell.ps1')
# winget 이 psmux 를 푸는 자리. PATH 에 적히지 않은 때 전체 경로를 알려 줌
$winget = "$env:LOCALAPPDATA/Microsoft/WinGet"
$script:NsMore = @([IO.Path]::GetFullPath("$winget/Links")) + @(Get-ChildItem "$winget/Packages" -Filter 'marlocarlo.psmux*' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
$script:Fix = '`winget install --id marlocarlo.psmux -e`'
$script:Found = $false   # npm 이 까는 omc, omx 가 하나라도 있는지

# psmux 도 첫 줄에 "tmux <판>" 을 냄
function Test-Tmux {
  Test-Tool 30 'tmux' 'tmux -V'
  $v = "$(Get-Match '^tmux (?:next-)?\d+\.\d+[\da-z.]*')" -replace '^tmux ', ''
  if ($script:Code -ne 0 -or -not $v) { Add-Fails 'tmux' 'tmux -V' $script:Fix; return }
  $null = $v -match '^(?:next-)?(\d+)\.(\d+)'
  if ([int]$Matches[1] * 1000 + [int]$Matches[2] -lt 3002) { Say no "tmux ${v}: 3.2 미만이 먼저 잡힘(자리 $($script:At), ``tmux -V``, 종료 0). 칠 명령: $($script:Fix)"; return }
  Add-Works "tmux $v, 자리 $($script:At)" 'tmux -V'
  $at = $script:At
  Test-Session
  if ($script:Mode -eq 'new') { Test-Open $at }
}

# 이 스크립트를 부른 환경의 PATH 로는 어느 tmux 가 잡히는지. 재지 않고 "열려 있던 터미널에서는 못 씀" 이라고 답한 일이 있음
function Test-Open([string]$At) {
  $who = 'PATH 가 이 세션과 같은, 이미 열려 있던 터미널'
  $here = Find-Tool 'tmux' $env:Path
  if (-not $here) { Say note "tmux 는 옛 PATH 로는 안 됨: 이 세션의 PATH 에서 찾지 못함. ${who}은 새로 열어야 tmux 를 씀"; return }
  if ($here -eq $At) { Say note "tmux 는 옛 PATH 로도 됨: 이 세션의 PATH 에도 그 폴더($([IO.Path]::GetDirectoryName($here)))가 있음. ${who}에서는 새로 열지 않아도 같은 tmux 를 씀"; return }
  Invoke-New 30 'now' 'tmux -V'
  $v = Get-Match '^tmux (?:next-)?\d+\.\d+[\da-z.]*'
  if (-not $v) { $v = '판을 읽지 못함' }
  Say note "옛 PATH 로는 다른 자리의 tmux 가 잡힘: 이 세션의 PATH 에서는 $here($v)가 먼저임. ${who}은 새로 열어야 새 셸의 tmux($At)를 씀"
}

# 판을 읽은 그 tmux 로 임시 세션을 만들고 끔. Mode 는 Test-Tmux 가 채운 것
function Test-Session {
  $name = "banker-check-$PID"
  $list = if ($script:Mode -eq 'new') { 'ok' } else { 'if' }
  Invoke-New 30 $script:Mode "tmux new-session -d -s $name && tmux kill-session -t $name"
  if ($script:Code -eq 0) { Say $list 'tmux 세션을 만들고 끔 (`tmux new-session -d`, `tmux kill-session`, 종료 0)'; return }
  $why = Get-Why
  if ($why) { $why = ", 오류: $why" }
  Say no "tmux 세션 만들고 끄기: ``tmux new-session -d`` $(Get-CodeText)$why. 칠 명령: 없음(오류에 따라 다름)"
}

# 파일이 있는 것만으로 된다고 적지 않고 판을 물어봄
function Test-Cli([string]$Name, [string]$Fix) {
  Test-Tool 30 $Name "$Name --version"
  if ($script:Mode -eq 'none') { Say note "${Name}: 없음. 이 스킬은 깔지 않음. 칠 명령: $Fix"; return }
  $script:Found = $true
  $v = Get-Match '\d+\.\d+\.\d[\dA-Za-z.-]*'
  if ($script:Code -eq 0 -and $v) { Add-Works "$Name $v" "$Name --version" } else { Add-Fails $Name "$Name --version" $Fix }
}

function Test-Safe {
  Test-Tool 30 'git' 'git config --global --get-all safe.directory'
  $lines = @($script:Out -split "`n" | Where-Object { $_.Trim() })
  if ($script:Mode -eq 'none') { Say note 'git safe.directory: git 이 없어 보지 못함' }
  elseif ($lines -contains '*') { Say note "git safe.directory: 지금 '*'(모든 폴더)가 전역 설정에 있음" }
  elseif ($script:Code -eq 0 -or ($script:Code -eq 1 -and -not $lines.Count)) { Say note "git safe.directory: '*' 없음. 소유자가 다른 폴더에서는 worktree 를 만들지 못할 수 있음" }
  else {
    $why = Get-Why
    if ($why) { $why = ", 오류: $why" }
    Say note "git safe.directory: 확인하지 못함($(Get-CodeText)$why)"
  }
}

Test-Tmux
Test-Cli 'omc' 'Claude Code 에서 `/banker:setup-omc`'
Test-Cli 'omx' 'Codex 에서 `$banker-setup-omx`(플러그인은 `$banker:setup-omx`)'
Test-Safe
Say note '`team`, `$team`, HUD, `omx --madmax`: 미확인. 여기서 실행하지 않음. psmux 세션 안에서 실행해 봐야 앎'
if ($script:Found -and (Test-ScriptBlocked)) { Say note '이 PC 의 PowerShell 은 스크립트를 막아 `omc`, `omx` 가 실행 정책 오류로 끝남. PowerShell 에서는 `omc.cmd`, `omx.cmd` 로 치거나 cmd 에서 침' }
Write-Result
