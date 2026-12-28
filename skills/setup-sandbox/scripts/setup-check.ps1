# 새로 연 터미널에서 rust, git, Codex 샌드박스가 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않고 설정도 바꾸지 않음.
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-check.ps1   (Linux, macOS, WSL2 는 setup-check.sh). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. (Join-Path $PSScriptRoot 'new-shell.ps1')
$script:NsMore = @((Join-Path $HOME '.cargo\bin'))

# 끝까지 돌지 못한 것은 안 된다고 하지 않고 미확인으로 적음
function Test-One([int]$Limit, [string]$Tool, [string]$Command, [string]$What, [string]$Pattern, [string]$Fix) {
  Test-Tool $Limit $Tool $Command
  if ($script:Code -is [string]) { Say no "${What}: 미확인. ``$Command`` $(Get-CodeText). 다시 볼 명령: ``$Command``" }
  elseif ($script:Code -eq 0) {
    if ($Pattern) { $What = "$What $(Get-Match $Pattern)" }
    Add-Works $What $Command
  } else { Add-Fails $What $Command $Fix }
}

function Test-Git {
  $list = 'git config --global --get-all safe.directory'
  Test-Tool 20 'git' $list
  $found = @($script:Out -split "`n" | Where-Object { $_ }) -join ' '
  if ($script:Mode -ne 'none' -and $script:Code -eq 1 -and -not $found) { Say no "git safe.directory: 등록된 것이 없음(``$list``, 종료 1). 모든 폴더를 등록하는 명령: ``git config --global --add safe.directory '*'``" }
  else { Test-One 20 'git' $list "git safe.directory $found".Trim() '' '없음(git 을 먼저 깖)' }
}

function Test-Codex {
  $try = 'codex sandbox -- cmd /c echo sandbox-ok'
  Test-Tool 30 'codex' 'codex --version'
  if ($script:Mode -eq 'none') { Say note 'codex 명령을 레지스트리와 이 세션의 PATH 에서 찾지 못함. Codex 샌드박스는 돌려 보지 않음'; return }
  Test-One 30 'codex' 'codex --version' 'codex' '\d+(?:\.\d+)+' '`npm.cmd i -g @openai/codex`'
  Test-One 60 'codex' $try 'Codex 샌드박스 안에서 명령을 돌려 봄' '' "``$try``(위의 오류를 고친 뒤)"
}

$rustup = '`winget install --id Rustlang.Rustup -e`'
foreach ($tool in 'cargo', 'rustc') { Test-One 60 $tool "$tool --version" $tool '\d+(?:\.\d+)+' $rustup }
Test-Git
Test-Codex
Say note 'Codex 샌드박스(AppContainer)는 Windows 에 내장돼 있어 따로 깔 것이 없음'
Say note 'Claude Code 샌드박스는 네이티브 Windows 를 지원하지 않아 WSL2 안에서 설정해야 함'
# Write-Result 가 출력 인코딩을 되돌리므로, 아래 두 줄까지 UTF-8 로 쓰고 여기서 되돌림
$old = $script:NsOldEncoding
$script:NsOldEncoding = New-Object Text.UTF8Encoding $false
$console = [Console]::Out
$all = New-Object IO.StringWriter
[Console]::SetOut($all)
try { Write-Result } finally { [Console]::SetOut($console) }
[Console]::Out.Write($all.ToString())
# 이 스킬만의 마지막 두 줄. 재지 않은 것을 새 셸에서 확인했다고 적은 일과, 보낼 글 대신 영어 요약을 보낸 일이 있어, 지시를 출력의 맨 끝에 둠
[Console]::Out.WriteLine('[적을 때] [보낼 글] 에 없는 것은 새 셸에서 확인했다고 적지 않음')
$lines = $all.ToString() -split '\r?\n'
$sent = $lines[1..([Array]::IndexOf($lines, '[보낼 글 끝]') - 1)]
[Console]::Out.WriteLine("[마지막 답] 한국어로 답하고, `"$(($sent[0] -split ',')[0])`" 로 시작하는 줄부터 `"$($sent[-1])`" 까지 $($sent.Count)줄(빈 줄 포함)을 글자 그대로 넣음. 덧붙일 것은 그 아래에 둠. 요약이나 표로 바꾼 글은 마지막 답이 아님")
try { [Console]::OutputEncoding = $old } catch { }
