# rust 를 깔고(rust 단계만 내려받음), git safe.directory 와 Codex 의 샌드박스 설정을 적음. 단계마다 한 일이나 하지 못한 까닭을 `답에 그대로 옮길 줄:` 하나로 냄(rust 는 바뀐 사용자 PATH 한 줄 더).
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File configure.ps1 <rust|git|codex|claude>...   (bash, zsh 는 configure.sh). 종료 0 은 했거나 할 것이 없음(git 이 없어 건너뛴 것도), 1 은 하지 못한 단계가 있음
$env:PYTHON_MANAGER_AUTOMATIC_INSTALL = 'false'   # py 가 없는 판을 내려받지 않게
$script:Failed = 0
$script:Self = Join-Path $PSScriptRoot 'configure.ps1'

function Say([string]$Text) { [Console]::Out.WriteLine("답에 그대로 옮길 줄: $Text") }
# 명령을 돌려 Out(줄들)과 Code 를 채움
function Invoke-Tool([string]$Tool, [string[]]$Rest) {
  $script:Out = @(& $Tool @Rest 2>&1 | ForEach-Object { "$_" } | Where-Object { $_.Trim() })
  $script:Code = $LASTEXITCODE
}
# 이 스킬이 바꾼 것의 기록. configure.sh 의 record, recall 과 같은 파일이고, 남기지 못해도 실패로 보지 않음
$script:Record = Join-Path $(if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $HOME '.config' }) 'banker/setup-sandbox.tsv'
function Add-Record([string]$Step, [string]$Target, [string]$What, [string]$Undo) {
  try {
    [void][IO.Directory]::CreateDirectory((Split-Path $script:Record))
    [IO.File]::AppendAllText($script:Record, (($Step, $Target, (Get-Date).ToString('yyyy-MM-dd HH:mm', [Globalization.CultureInfo]::InvariantCulture), $What, $Undo) -join "`t") + "`n", (New-Object Text.UTF8Encoding $false))
  } catch { }
}
function Get-Record([string]$Step, [string]$Target) {
  try { $lines = [IO.File]::ReadAllLines($script:Record) } catch { return }
  foreach ($line in $lines) { $row = $line -split "`t"; if ($row.Count -eq 5 -and $row[0] -ceq $Step -and $row[1] -ceq $Target) { $found = $row } }
  return $found
}
function Get-Last { if ($script:Out.Count) { return $script:Out[-1].Trim() } }
function Test-Here([string]$Tool) { return [bool](Get-Command $Tool -CommandType Application -ErrorAction SilentlyContinue) }

# 시간 제한을 두고 돌려 Out 과 Code 를 채움. Code 는 수이거나, 끝을 보지 못한 까닭. 표준 입력을 닫아 묻는 명령이 멈추지 않게 함
function Invoke-Timed([int]$Limit, [string]$Tool, [string]$Arguments) {
  $script:Out = @()
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = (Get-Command $Tool -CommandType Application)[0].Source
  $info.Arguments = $Arguments
  $info.UseShellExecute = $false; $info.CreateNoWindow = $true
  $info.RedirectStandardInput = $true; $info.RedirectStandardOutput = $true; $info.RedirectStandardError = $true
  $info.StandardOutputEncoding = New-Object Text.UTF8Encoding $false
  try { $child = [Diagnostics.Process]::Start($info) } catch { $script:Code = "띄우지 못함($($_.Exception.Message))"; return }
  $child.StandardInput.Close()
  $reads = $child.StandardError.ReadToEndAsync(), $child.StandardOutput.ReadToEndAsync()
  if ($child.WaitForExit($Limit * 1000)) { $script:Code = $child.ExitCode }
  else {
    $script:Code = "${Limit}초 안에 끝나지 않아 멈춤"
    try { & "$env:SystemRoot\System32\taskkill.exe" /T /F /PID $child.Id 2>&1 | Out-Null } catch { }
    try { if (-not $child.HasExited) { $child.Kill() } } catch { }
  }
  foreach ($read in $reads) { try { if ($read.Wait(3000)) { $script:Out += @($read.Result -split '[\r\n]+' | Where-Object { $_.Trim() }) } } catch { } }
}

function Find-Cargo([string]$Dir) {
  $found = @(Get-Command cargo -CommandType Application -ErrorAction SilentlyContinue)[0]
  if ($found) { return $found.Source }
  return @('cargo.exe', 'cargo' | ForEach-Object { Join-Path $Dir $_ } | Where-Object { Test-Path $_ })[0]
}

# 있거나 방금 깐 cargo 와 rustc 의 판
function Say-Rust([string]$What, [string]$Cargo) {
  Invoke-Tool $Cargo @('--version')
  if ($script:Code -ne 0) { $script:Failed = 1; Say "rust: $What. 그러나 ``$Cargo --version`` 이 종료 $($script:Code), 오류: $(Get-Last). rustup 으로 깐 것이면 칠 명령: ``rustup default stable``"; return }
  $version = Get-Last
  $dir = Split-Path $Cargo
  $rustc = Join-Path $dir ((Split-Path $Cargo -Leaf) -replace '^cargo', 'rustc')
  $script:Code = 1
  if (Test-Path $rustc) { Invoke-Tool $rustc @('--version') }
  $second = if ($script:Code -eq 0) { Get-Last } else { 'rustc 는 같은 폴더에서 돌지 않음' }
  Say "rust: $What. $version, $second (폴더: $dir)"
}

function Get-UserPath { return "$([Environment]::GetEnvironmentVariable('Path', 'User'))" -split ';' | Where-Object { $_ } }

function Set-Rust {
  $run = 'winget install --id Rustlang.Rustup -e'
  $base = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $HOME '.cargo' }
  $dir = Join-Path $base 'bin'
  $limit = if ($env:CONFIGURE_RUST_LIMIT) { [int]$env:CONFIGURE_RUST_LIMIT } else { 540 }
  $cargo = Find-Cargo $dir   # winget install 은 이미 있는 것을 업그레이드하므로 없을 때만 부름
  if ($cargo) { Say-Rust '이미 있어 깔지 않음' $cargo; return }
  $script:Failed = 1
  if (-not (Test-Here 'winget')) { Say 'rust: 깔지 않음(winget 이 PATH 에 없음). https://rustup.rs 의 rustup-init.exe 를 받아 실행해야 함'; return }
  $before = @(Get-UserPath)
  Invoke-Timed $limit 'winget' $run.Substring(7)
  $added = @(Get-UserPath | Where-Object { $_ -notin $before })   # rustup 이 스스로 더함
  if ($added) { Say "사용자 PATH: 이번에 더해진 자리: $($added -join ', '). 되돌리려면 이 자리를 지움" }
  $code = if ($script:Code -is [string]) { $script:Code } else { "종료 $($script:Code)" }
  $net = if ($env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1') { '. 오프라인이 아니라 Codex sandbox 가 네트워크를 막음' }
  if ($script:Code -ne 0) { Say "rust: 깔지 못함(``$run``, $code, 마지막 출력: $(Get-Last))$net. 다시 칠 명령: ``$run``"; return }
  $cargo = Find-Cargo $dir
  if (-not $cargo) { Say "rust: ``$run`` 은 종료 0 이나 $dir 에 cargo 가 없어 깔렸는지 미확인"; return }
  $script:Failed = $script:Before
  Say-Rust "깖(``$run``, 종료 0)" $cargo
}

function Set-Git {
  $run = "``git config --global --add safe.directory '*'``"
  if (-not (Test-Here 'git')) { Say "git safe.directory: 적지 않음(git 이 PATH 에 없음). git 을 깐 뒤 칠 명령: ``powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$($script:Self)`" git``"; return }
  Invoke-Tool 'git' @('config', '--global', '--get-all', 'safe.directory')
  if ($script:Out -contains '*') {
    $old = Get-Record 'git' 'safe.directory'
    if ($old) { Say "git safe.directory: 앞서 이 스킬이 $($old[3])(등록한 때: $($old[2])). 이번에는 바꾸지 않음. 되돌리는 명령: ``$($old[4])``" }
    else { Say 'git safe.directory: 이미 모든 폴더(*)가 등록돼 있어 바꾸지 않음(이 스킬이 바꾼 기록은 없음)' }
    return
  }
  Invoke-Tool 'git' @('config', '--global', '--add', 'safe.directory', '*')
  if ($script:Code -eq 0) {
    $undo = "git config --global --unset-all safe.directory '^[*]`$'"
    Say "git safe.directory: 모든 폴더(*)를 등록함($run, 종료 0). 되돌리는 명령: ``$undo``"
    Add-Record 'git' 'safe.directory' '모든 폴더(*)를 등록함' $undo
    return
  }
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
if (-not $steps.Count -or @($steps | Where-Object { $_ -notin 'rust', 'git', 'codex', 'claude' }).Count) { [Console]::Error.WriteLine('쓰기: configure.ps1 <rust|git|codex|claude>...'); exit 2 }
$old = [Console]::OutputEncoding
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Push-Location $HOME   # python -c 는 지금 폴더의 모듈을 먼저 불러옴
try {
  foreach ($step in $steps) {
    $script:Before = $script:Failed
    if ($step -eq 'rust') { Set-Rust } elseif ($step -eq 'git') { Set-Git } elseif ($step -eq 'codex') { Set-Codex }
    else { Say 'Claude Code sandbox 설정: 쓰지 않음(네이티브 Windows 를 지원하지 않음. WSL2 안에서 설정함)' }
  }
} finally { Pop-Location; [Console]::OutputEncoding = $old }
exit $script:Failed
