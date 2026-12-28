# 새로 연 터미널에서 되는지를 명령 하나씩 재고 [보낼 글] 을 짜는 공통 부분. setup-check.ps1 이 읽어 씀(Windows PowerShell 5.1 부터).
# 정본은 motion-graphic-setup/scripts 다. 다른 스킬의 사본은 scripts/sync-adapter.js 가 맞춘다. 5.1 이 한글을 읽도록 UTF-8 BOM 을 둔다.
# 새 터미널의 환경은 레지스트리(시스템과 사용자)에서 다시 읽는다. 명령마다 cmd 를 따로 띄우고 시간 제한을 두므로, 하나가 죽거나 멈춰도 나머지를 끝까지 잰다.

$script:NsDir = Join-Path ([IO.Path]::GetTempPath()) ('banker-check-' + [guid]::NewGuid())
[void][IO.Directory]::CreateDirectory($script:NsDir)
$script:NsSep = [string][IO.Path]::PathSeparator
$script:NsMore = @()      # 까는 도구가 쓰는 폴더. setup-check.ps1 이 더함
$script:NsNames = 'NODE_PATH', 'HYPERFRAMES_FFMPEG_PATH', 'HYPERFRAMES_FFPROBE_PATH'
$script:NsPlaces = @()    # 새 터미널에서 찾은 도구와 그 폴더
$script:NsLists = @{ ok = @(); 'if' = @(); no = @(); note = @() }
try { $script:NsOldEncoding = [Console]::OutputEncoding; [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }

# 레지스트리의 환경 변수 하나. Scope 는 Machine(시스템) 이나 User(사용자)
function Get-RegistryEnv([string]$Name, [string]$Scope) { return [Environment]::GetEnvironmentVariable($Name, $Scope) }

# 새로 연 터미널이 받을 환경 변수 하나
function Get-NewEnv([string]$Name) {
  $machine = Get-RegistryEnv $Name 'Machine'
  $user = Get-RegistryEnv $Name 'User'
  if ($Name -eq 'Path') { return (@($machine, $user) | Where-Object { $_ }) -join $script:NsSep }
  if ($user) { return $user }
  return $machine
}

# PATH 글에서 도구의 실행 파일을 찾음
function Find-Tool([string]$Tool, [string]$PathText) {
  $ends = if ($env:PATHEXT) { $env:PATHEXT -split ';' } else { '' }
  foreach ($dir in ($PathText -split [regex]::Escape($script:NsSep))) {
    $dir = [Environment]::ExpandEnvironmentVariables($dir.Trim().Trim('"'))
    if (-not $dir) { continue }
    foreach ($end in $ends) {
      try { $file = [IO.Path]::Combine($dir, $Tool + $end.ToLower()) } catch { continue }
      if ([IO.File]::Exists($file)) { return $file }
    }
  }
}

# 출력 파일을 글로. node 는 UTF-8 로, cmd 는 한국어 Windows 에서 CP949 로 씀
function Read-Out([string]$File) {
  try { $bytes = [IO.File]::ReadAllBytes($File) } catch { return '' }
  try { $text = (New-Object Text.UTF8Encoding $false, $true).GetString($bytes) }
  catch { $text = [Text.Encoding]::GetEncoding([Globalization.CultureInfo]::CurrentCulture.TextInfo.OEMCodePage).GetString($bytes) }
  return ($text -replace "$([char]27)\[[0-9;]*m", '' -replace '://[^/@ \r\n]*@', '://' -replace "`r", '')
}

# 새 환경에서 명령 하나를 돌려 Out 과 Code 를 채움. Code 는 수이거나, 재지 못한 까닭
function Invoke-New([int]$Limit, [string]$Mode, [string]$Command) {
  $file = Join-Path $script:NsDir ([guid]::NewGuid())
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $env:ComSpec
  $info.Arguments = "/d /s /c `"($Command) > `"$file`" 2>&1`""
  $info.UseShellExecute = $false; $info.RedirectStandardInput = $true; $info.CreateNoWindow = $true
  $info.WorkingDirectory = $HOME
  if ($Mode -eq 'new') {
    $info.EnvironmentVariables['Path'] = Get-NewEnv 'Path'
    foreach ($name in $script:NsNames) {
      $info.EnvironmentVariables.Remove($name)
      $value = Get-NewEnv $name
      if ($value) { $info.EnvironmentVariables[$name] = $value }
    }
  } else { $info.EnvironmentVariables['Path'] = (@($env:Path) + $script:NsMore) -join $script:NsSep }
  try {
    $child = [Diagnostics.Process]::Start($info)
    $child.StandardInput.Close()
    if ($child.WaitForExit($Limit * 1000)) { $script:Code = $child.ExitCode }
    else {
      $script:Code = "${Limit}초 안에 끝나지 않아 멈춤"
      try { & "$env:SystemRoot\System32\taskkill.exe" /T /F /PID $child.Id 2>&1 | Out-Null } catch { }
      try { if (-not $child.HasExited) { $child.Kill() }; [void]$child.WaitForExit(3000) } catch { }
    }
  } catch { $script:Code = "띄우지 못함($($_.Exception.Message))" }
  $script:Out = Read-Out $file
}

# Out, Code 와 함께 도구의 자리(At)와 Mode 를 채움
#   new: 새 터미널에서 찾음, now: 이 세션의 PATH 에서만 찾음, path: 깔려 있으나 어느 PATH 에도 없음, none: 없음
function Test-Tool([int]$Limit, [string]$Tool, [string]$Command) {
  $script:Out = ''; $script:Code = 1; $script:Mode = 'none'
  $script:At = Find-Tool $Tool (Get-NewEnv 'Path')
  if ($script:At) { $script:Mode = 'new'; $script:NsPlaces += @{ Tool = $Tool; Dir = [IO.Path]::GetDirectoryName($script:At) } }
  elseif ($script:At = Find-Tool $Tool $env:Path) { $script:Mode = 'now' }
  elseif ($script:At = Find-Tool $Tool ($script:NsMore -join $script:NsSep)) { $script:Mode = 'path' }
  else { return }
  Invoke-New $Limit $script:Mode $Command
}

function Get-Match([string]$Pattern) { $m = [regex]::Match($script:Out, $Pattern, 'Multiline'); if ($m.Success) { return $m.Value.Trim() } }
# 실패한 명령의 오류 한 줄
function Get-Why {
  $lines = @($script:Out -split "`n" | Where-Object { $_.Trim() })
  $line = @($lines | Where-Object { $_ -match 'error|fatal|not found|not recognized|cannot|no such|denied|failed|heap' })[0]
  if (-not $line -and $lines.Count) { $line = $lines[-1] }
  if ($line) { $line = $line.Trim(); return $line.Substring(0, [Math]::Min(200, $line.Length)) }
}
function Get-CodeText { if ($script:Code -is [string]) { return $script:Code }; return "종료 $($script:Code)" }
# 있던 사용자 PATH 를 두고 폴더 하나만 더하는 한 줄. %이름% 이 든 값을 풀지 않고, 두 번 쳐도 한 번만 더함
function Get-AddPath {
  $dir = [IO.Path]::GetDirectoryName($script:At) -replace "'", "''"
  return "(PowerShell 에서) ``" + "`$d='$dir'; " + '$k=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey(''Environment'',$true); $o=[string]$k.GetValue(''Path'','''',''DoNotExpandEnvironmentNames''); if (($o -split '';'') -notcontains $d) { $k.SetValue(''Path'',((@($o.TrimEnd('';''),$d) -ne '''') -join '';''),''ExpandString'') }; $k.Close(); [Environment]::SetEnvironmentVariable(''BANKER_NONE'',$null,''User'')`'
}

function Say([string]$List, [string]$Text) { $script:NsLists[$List] += "- $Text" }
# 종료 0 인 것을 Mode 에 맞는 목록에 적음
function Add-Works([string]$What, [string]$Ran) {
  $text = "$What (``$Ran``, 종료 0)"
  if ($script:Mode -eq 'new') { Say ok $text }
  elseif ($script:Mode -eq 'now') { Say 'if' "$text. 새 터미널에서 명령을 찾지 못하면 칠 명령: $(Get-AddPath)" }
  else { Say no "${text}: 깔려 있으나 PATH 에 없어 전체 경로 $($script:At) 로만 됨. 칠 명령: $(Get-AddPath)" }
}
function Add-Fails([string]$What, [string]$Ran, [string]$Fix) {
  if ($script:Mode -eq 'none') { Say no "${What}: 명령을 찾지 못함. 칠 명령: $Fix"; return }
  $why = Get-Why
  if ($why) { $why = ", 오류: $why" }
  Say no "${What}: ``$Ran`` $(Get-CodeText)$why. 칠 명령: $Fix"
}

# 새 PowerShell 이 .ps1 을 막는지. npm 이 까는 명령(npm, npx, hyperframes)은 PowerShell 에서 .ps1 로 불려 함께 막힘
function Test-ScriptBlocked {
  try {
    foreach ($scope in 'MachinePolicy', 'UserPolicy', 'CurrentUser', 'LocalMachine') {
      $policy = [string](Get-ExecutionPolicy -Scope $scope -ErrorAction Stop)
      if ($policy -ne 'Undefined') { return $policy -in 'Restricted', 'AllSigned' }
    }
    return [Environment]::OSVersion.Platform -eq 'Win32NT'
  } catch { return $false }
}

# 찾은 도구의 폴더가 사용자 PATH 에 적혀 있으면 알림. winget 으로 ffmpeg 을 깔고 "사용자의 PATH 는 건드리지 않았다" 고 답한 일이 있음
function Add-PathNote {
  $dirs = @((Get-RegistryEnv 'Path' 'User') -split [regex]::Escape($script:NsSep) | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_.Trim().Trim('"')).TrimEnd('\', '/') } | Where-Object { $_ -and $_ -notmatch '\\WindowsApps$' })   # 스토어 스텁의 폴더는 Windows 가 적음
  $seen = @(foreach ($dir in @($script:NsPlaces | ForEach-Object { $_.Dir } | Select-Object -Unique)) {
    if ($dirs -contains $dir.TrimEnd('\', '/')) { "$dir ($(@($script:NsPlaces | Where-Object { $_.Dir -eq $dir } | ForEach-Object { $_.Tool } | Select-Object -Unique) -join ', '))" }
  })
  if ($seen.Count) { Say note "사용자 PATH 에 적혀 있는 자리: $($seen -join ', '). winget 같은 설치 도구가 적는 자리라, 이번에 깔았으면 사용자 PATH 도 이번에 바뀐 것임" }
}

# 보낼 글을 내고, 맨 끝에 뒤의 물음에 다시 돌릴 명령을 적음(앞의 글을 기억으로 옮기다 틀린 일이 있음). Rest 는 setup-check.ps1 이 받은 인자
function Write-Result([string]$Rest) {
  if ($Rest) { $Rest = " $Rest" }
  $self = Join-Path $PSScriptRoot 'setup-check.ps1'
  Add-PathNote
  Say note '이미 열려 있던 터미널은 옛 PATH 를 씀. 새로 연 터미널에서 씀'
  $lines = @('[보낼 글]', "새 터미널 확인: $([DateTime]::Now.ToString('yyyy-MM-dd HH:mm')), 레지스트리의 PATH 로 명령마다 cmd 를 새로 띄워 잼")
  $heads = @(('ok', '새 터미널에서 되는 것'), ('if', '이 세션의 PATH 에는 있으나 레지스트리의 PATH 에는 없는 것(이 세션과 같은 환경에서 연 터미널에서만 됨)'), ('no', '안 되는 것'), ('note', '알아 둘 것'))
  foreach ($head in $heads) { if ($script:NsLists[$head[0]].Count) { $lines += '', $head[1] + $script:NsLists[$head[0]] } }
  $lines += '[보낼 글 끝]', "[다음 물음] 위의 글은 지금 잰 것임. `"새 터미널에서 되나`" 같은 뒤의 물음에는 이 글을 기억으로 옮기지 말고 같은 명령을 그때 다시 돌려 새 글을 보냄: ``powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$self`"$Rest``"
  $lines | ForEach-Object { [Console]::Out.WriteLine($_) }
  # 막 끈 프로세스가 파일을 잠깐 쥐고 있을 수 있어 몇 번 다시 지움
  foreach ($i in 1..10) { try { [IO.Directory]::Delete($script:NsDir, $true); break } catch { [Threading.Thread]::Sleep(200) } }
  try { [Console]::OutputEncoding = $script:NsOldEncoding } catch { }
}
