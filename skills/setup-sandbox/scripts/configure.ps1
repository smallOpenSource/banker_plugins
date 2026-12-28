# git safe.directory 와 Codex 의 샌드박스 설정을 적음. 단계마다 한 일이나 하지 못한 까닭을 `답에 그대로 옮길 줄:` 하나로 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File configure.ps1 <git|codex|claude>...   (bash, zsh 는 configure.sh). 종료 0 은 했거나 할 것이 없음(git 이 없어 건너뛴 것도), 1 은 하지 못한 단계가 있음
$env:PYTHON_MANAGER_AUTOMATIC_INSTALL = 'false'   # py 가 없는 판을 내려받지 않게
$script:Failed = 0
$script:Self = Join-Path $PSScriptRoot 'configure.ps1'

function Say([string]$Text) { [Console]::Out.WriteLine("답에 그대로 옮길 줄: $Text") }
# 명령을 돌려 Out(줄들)과 Code 를 채움
function Invoke-Tool([string]$Tool, [string[]]$Rest) {
  $script:Out = @(& $Tool @Rest 2>&1 | ForEach-Object { "$_" } | Where-Object { $_.Trim() })
  $script:Code = $LASTEXITCODE
}
function Get-Last { if ($script:Out.Count) { return $script:Out[-1].Trim() } }
function Test-Here([string]$Tool) { return [bool](Get-Command $Tool -CommandType Application -ErrorAction SilentlyContinue) }

function Set-Git {
  $run = "``git config --global --add safe.directory '*'``"
  if (-not (Test-Here 'git')) { Say "git safe.directory: 적지 않음(git 이 PATH 에 없음). git 을 깐 뒤 칠 명령: ``powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$($script:Self)`" git``"; return }
  Invoke-Tool 'git' @('config', '--global', '--get-all', 'safe.directory')
  if ($script:Out -contains '*') { Say 'git safe.directory: 이미 모든 폴더(*)가 등록돼 있어 바꾸지 않음'; return }
  Invoke-Tool 'git' @('config', '--global', '--add', 'safe.directory', '*')
  if ($script:Code -eq 0) { Say "git safe.directory: 모든 폴더(*)를 등록함($run, 종료 0)"; return }
  $script:Failed = 1
  Say "git safe.directory: 적지 못함($run, 종료 $($script:Code), 오류: $(Get-Last))"
}

# TOML 을 읽는 3.11 이상이 먼저고, 없으면 3.6 이상. Microsoft Store 의 빈 python 은 실패로 끝나 다음 이름을 봄
function Find-Python {
  foreach ($try in 'import tomllib', 'import sys; sys.exit(sys.version_info < (3, 6))') {
    foreach ($name in 'python', 'python3', 'py') {
      if (-not (Test-Here $name)) { continue }
      Invoke-Tool $name @('-c', $try)
      if ($script:Code -eq 0) { return $name }
    }
  }
}

function Set-Codex {
  $python = Find-Python
  if (-not $python) { $script:Failed = 1; Say 'Codex sandbox 설정: 쓰지 않음(Python 3.6 이상을 찾지 못함)'; return }
  Invoke-Tool $python @((Join-Path $PSScriptRoot 'codex-sandbox.py'))
  if ($script:Code -ne 0) { $script:Failed = 1 }
  $line = @($script:Out | Where-Object { $_.StartsWith('답에 그대로 옮길 줄: ') })[0]
  if ($line) { [Console]::Out.WriteLine($line) }
  else { $script:Failed = 1; Say "Codex sandbox 설정: 쓰지 못함(``$python codex-sandbox.py``, 종료 $($script:Code), 오류: $(Get-Last))" }
}

$steps = @($args)
if (-not $steps.Count -or @($steps | Where-Object { $_ -notin 'git', 'codex', 'claude' }).Count) { [Console]::Error.WriteLine('쓰기: configure.ps1 <git|codex|claude>...'); exit 2 }
$old = [Console]::OutputEncoding
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Push-Location $HOME   # python -c 는 지금 폴더의 모듈을 먼저 불러옴
try {
  foreach ($step in $steps) {
    if ($step -eq 'git') { Set-Git } elseif ($step -eq 'codex') { Set-Codex }
    else { Say 'Claude Code sandbox 설정: 쓰지 않음(네이티브 Windows 를 지원하지 않음. WSL2 안에서 설정함)' }
  }
} finally { Pop-Location; [Console]::OutputEncoding = $old }
exit $script:Failed
