# pwsh 7 의 프로필에 PATH 블록을 쓰거나 다시 맞춤. Java 21 과 Python 은 스스로 찾아 있는 것만 넣음. 아무것도 깔거나 내려받지 않음
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File profile.ps1 [-Check]   (-Check 는 바꾸지 않고 확인만). 쓰지 못했거나 확인이 안 되면 종료 1
param([switch]$Check)
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }

# 레지스트리의 환경 변수 하나. 이 세션의 값(켜 둔 venv 등)은 보지 않음
function Get-RegistryEnv([string]$Name, [string]$Scope) { return [Environment]::GetEnvironmentVariable($Name, $Scope) }
function Get-PathDirs { return @((Get-RegistryEnv 'Path' 'Machine'), (Get-RegistryEnv 'Path' 'User') | Where-Object { $_ } | ForEach-Object { $_ -split [IO.Path]::PathSeparator }) }

# 폴더들 가운데 그 이름의 명령이 실제로 돌아 그 판을 내는 첫 폴더. 스토어 별칭(WindowsApps)은 뺌
function Find-Dir([string[]]$Dirs, [string]$Name, [string]$Ask, [string]$Want) {
  foreach ($dir in $Dirs) {
    $dir = "$dir".Trim().Trim('"').TrimEnd('\', '/')
    if (-not $dir -or $dir -match '[\\/]WindowsApps([\\/]|$)') { continue }
    $exe = $dir + [IO.Path]::DirectorySeparatorChar + $Name
    if ((Get-Command $exe -ErrorAction SilentlyContinue) -and "$(& $exe $Ask 2>&1)" -match $Want) { return $dir }
  }
}
function Find-Java {
  $homes = @((Get-RegistryEnv 'JAVA_HOME' 'User'), (Get-RegistryEnv 'JAVA_HOME' 'Machine')) + @(foreach ($base in $env:ProgramFiles, "$env:LOCALAPPDATA/Programs") {
    Get-Item "$base/*21*", "$base/*/*21*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { $_.FullName }
  })
  $bins = @($homes | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar + 'bin' })
  return Find-Dir ($bins + (Get-PathDirs)) 'java' '-version' 'version "21\b'
}
function Find-Python {
  $installed = @(Get-ItemProperty 'HKCU:\Software\Python\PythonCore\3*\InstallPath', 'HKLM:\Software\Python\PythonCore\3*\InstallPath' -ErrorAction SilentlyContinue | ForEach-Object { $_.'(default)' })
  return Find-Dir ((Get-PathDirs) + $installed) 'python' '--version' '^Python 3\.'
}

# 방금 깐 pwsh 는 이 셸의 PATH 에 아직 없을 수 있음
function Find-Pwsh {
  if ($PSVersionTable.PSVersion.Major -ge 6) { return (Get-Process -Id $PID).Path }
  foreach ($exe in 'pwsh', "$env:ProgramFiles\PowerShell\7\pwsh.exe") { $found = @(Get-Command $exe -CommandType Application -ErrorAction SilentlyContinue)[0]; if ($found) { return $found.Source } }
}
# pwsh 7 이 읽는 프로필의 자리. 5.1 의 $PROFILE 은 다른 파일(WindowsPowerShell 폴더)이고 비어 있을 때도 있어 pwsh 7 에게 물음
function Get-ProfilePath([string]$Pwsh) {
  if ($PSVersionTable.PSVersion.Major -ge 6) { return "$PROFILE" }
  if ($Pwsh) {
    $told = "$(& $Pwsh -NoProfile -NonInteractive -Command '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$PROFILE))')".Trim()
    if ($LASTEXITCODE -eq 0 -and $told) { try { return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($told)) } catch { } }
  }
  return "$PROFILE" -replace '\\WindowsPowerShell\\(?=[^\\]+$)', '\PowerShell\'
}

# 큰따옴표 안에 넣을 경로. ASCII 가 아닌 글자는 [char] 로 적어, 어떤 인코딩으로 다뤄도 깨지지 않음
function ConvertTo-Literal([string]$Text) {
  return [regex]::Replace(($Text -replace '([`$"])', '`$1'), '[^\x20-\x7e]', { param($m) '$([char]0x{0:X4})' -f [int][char]$m.Value })
}
function Get-Sum([string]$Body) {
  $hash = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes(($Body -replace "`r", '').Trim()))
  return (-join ($hash | ForEach-Object { $_.ToString('x2') })).Substring(0, 16)
}
# 프로필에 쓰는 글은 ASCII 만. BEGIN 줄의 sum 으로 사람이 안을 고쳤는지 앎
function New-Block([string]$Java, [string]$Python) {
  $lines = @('# PATH order: Java 21 first (hides an older Java), then Python, ~/.local/bin, jdtls. Written by banker setup-pwsh; run it again to refresh.')
  if ($Java) { $lines += '$env:PATH = "' + (ConvertTo-Literal $Java) + ';$env:PATH"' }
  if ($Python) { $lines += '$env:PATH = "$env:PATH;' + (ConvertTo-Literal $Python) + '"' }
  $lines += '$env:PATH = "$env:PATH;$HOME\.local\bin"', '$env:PATH = "$env:PATH;$HOME\.local\jdtls\bin"'
  $body = $lines -join "`n"
  return "# BANKER_PWSH_BEGIN sum=$(Get-Sum $body)`n$body`n# BANKER_PWSH_END"
}

# 지금 프로필의 글과 새 블록을 견줌. Text 는 쓸 글(쓰지 않으면 $null), Said 는 무엇을 했는지
function Merge-Profile([string]$Old, [string]$Block) {
  $undo = '되돌리려면 그 파일에서 BANKER_PWSH_BEGIN 줄부터 BANKER_PWSH_END 줄까지 지움'
  if ($Old -notmatch 'BANKER_PWSH_BEGIN') {
    $gap = if ($Old) { "`n" } else { '' }
    return @{ Text = "$Old$gap$Block`n"; Said = "이번에 PATH 를 정하는 블록을 더함. $undo" }
  }
  $found = [regex]::Matches($Old, '(?ms)^# BANKER_PWSH_BEGIN sum=(\w+)[ \t]*\r?\n(.*?)^# BANKER_PWSH_END(?=\s|\z)')
  if ($found.Count -ne 1 -or [regex]::Matches($Old, 'BANKER_PWSH_BEGIN').Count -ne 1 -or (Get-Sum $found[0].Groups[2].Value) -ne $found[0].Groups[1].Value) {
    return @{ Text = $null; Said = '있던 BANKER_PWSH 블록을 사람이 고쳤거나 옛 판이 쓴 것이라 덮지 않음. 새로 쓰려면 그 파일에서 BANKER_PWSH_BEGIN 줄부터 BANKER_PWSH_END 줄까지 지우고 다시 돌림' }
  }
  if (($found[0].Value -replace "`r", '') -eq $Block) { return @{ Text = $null; Said = '이 명령 전에 이미 같은 BANKER_PWSH 블록이 있어 바꾸지 않음' } }
  return @{ Text = $Old.Remove($found[0].Index, $found[0].Length).Insert($found[0].Index, $Block); Said = "있던 BANKER_PWSH 블록을 지금 깔린 것에 맞춰 다시 씀. $undo" }
}

function Write-Profile([string]$File) {
  if (-not $File) { '답에 그대로 옮길 줄: pwsh 7 의 프로필: 쓰지 못함. 자리를 알 수 없음(pwsh 7 을 찾지 못함). PowerShell 7 을 깐 뒤 이 명령만 다시 돌림'; $script:Failed = $true; return }
  $java = Find-Java; $python = Find-Python
  $in = @(if ($java) { "Java 21($java)" }; if ($python) { "Python($python)" }; '~/.local/bin'; '~/.local/jdtls/bin')
  $out = @(if (-not $java) { 'Java 21(까는 스킬: setup-java)' }; if (-not $python) { 'Python(스토어 별칭은 세지 않음. 까는 스킬: setup-python)' })
  $utf8 = New-Object Text.UTF8Encoding $false, $true
  try {
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($File))   # 프로필 폴더는 처음에 없음
    $old = if ([IO.File]::Exists($File)) { [IO.File]::ReadAllText($File, $utf8) } else { '' }
    $new = Merge-Profile $old (New-Block $java $python)
    if ($null -ne $new.Text) { [IO.File]::WriteAllText($File, $new.Text, $utf8) }
    $said = $new.Said
    $label = if ($said -match '덮지 않음') { '새로 쓰면 넣을 것' } else { '넣은 것' }
  } catch {
    $script:Failed = $true
    $why = if ($_.Exception.InnerException -is [Text.DecoderFallbackException]) { '있던 글이 UTF-8 이 아님(CP949 등). 다시 쓰면 깨지므로 그대로 둠. UTF-8 로 저장한 뒤 다시 돌림' } else { "오류: $($_.Exception.Message)" }
    "답에 그대로 옮길 줄: ${File}: 블록을 쓰지 못함. $why"; return
  }
  "답에 그대로 옮길 줄: ${File}: $said"
  "답에 그대로 옮길 줄: 프로필 블록에 ${label}: $($in -join ', '). 없어서 뺀 것: $(if ($out) { ($out -join ', ') + '. 깐 뒤 setup-pwsh 의 2절을 다시 하면 블록이 맞춰짐' } else { '없음' })"
}

# 새 pwsh 가 제 프로필을 읽은 뒤, 거기에 블록이 있고 오류가 없었는지 봄
function Test-Profile([string]$File, [string]$Pwsh) {
  if (-not $File -or -not [IO.File]::Exists($File)) { "프로필 없음: $(if ($File) { $File } else { '자리를 알 수 없음(pwsh 7 을 찾지 못함)' })"; $script:Failed = $true; return }
  $head = @([IO.File]::ReadAllBytes($File) | Select-Object -First 3) -join ' '
  if ($head -eq '239 187 191') { "BOM 있음 - 재작성 필요: $File"; $script:Failed = $true } else { "무BOM 확인: $File" }
  if (-not $Pwsh) { 'pwsh 7 을 찾지 못해 프로필이 읽히는지 확인하지 못함'; $script:Failed = $true; return }
  $load = & $Pwsh -NoLogo -NonInteractive -Command 'if (-not $Error.Count -and (Select-String -LiteralPath $PROFILE -SimpleMatch BANKER_PWSH_BEGIN -Quiet -ErrorAction SilentlyContinue)) { ''profile-load-ok'' } else { ''프로필이 읽히지 않음''; $PROFILE; $Error }' 2>&1 | ForEach-Object { "$_" }
  $load
  if ($load -notcontains 'profile-load-ok') { $script:Failed = $true }
}

$script:Failed = $false
$pwsh = Find-Pwsh
$file = Get-ProfilePath $pwsh
if ($Check) { Test-Profile $file $pwsh } else { Write-Profile $file }
if ($script:Failed) { exit 1 }
