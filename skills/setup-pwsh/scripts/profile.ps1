# pwsh 7 의 프로필에 PATH 블록을 쓰거나 다시 맞춤. Java 21 과 Python 은 스스로 찾아 있는 것만 넣음. 아무것도 깔거나 내려받지 않음
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File profile.ps1 [-Check]   (-Check 는 바꾸지 않고 확인만). 쓰지 못했거나 확인이 안 되면 종료 1
param([switch]$Check)
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }
$script:Each = 10    # java, python 후보 하나를 기다리는 초
$script:All = 30     # 한 도구의 후보를 모두 보는 초. 답하지 않는 후보가 많아도 여기서 끝남
$script:Slow = 60    # pwsh 를 기다리는 초
$script:Skipped = @{ java = @(); python = @() }   # 제한 시간 안에 답하지 않아 있는지 없는지 모르는 후보

# 프로그램 하나를 시간 제한을 두고 돌림. Code 가 $null 이면 띄우지 못했거나 답하지 않은 것이고, 답하지 않은 것은 Late. 넘기면 자식까지 끔
function Invoke-Limited([double]$Seconds, [string]$Exe, [string]$Arguments) {
  $info = New-Object Diagnostics.ProcessStartInfo $Exe, $Arguments
  $info.UseShellExecute = $false; $info.CreateNoWindow = $true
  $info.RedirectStandardInput = $true; $info.RedirectStandardOutput = $true; $info.RedirectStandardError = $true
  $info.StandardOutputEncoding = $info.StandardErrorEncoding = New-Object Text.UTF8Encoding $false
  try { $child = [Diagnostics.Process]::Start($info) } catch { return @{ Code = $null; Out = ''; Late = $false } }
  $read = $child.StandardOutput.ReadToEndAsync(), $child.StandardError.ReadToEndAsync()
  try { $child.StandardInput.Close() } catch { }
  if (-not $child.WaitForExit([int]($Seconds * 1000))) {
    try { $child.Kill($true) } catch { try { & "$env:SystemRoot\System32\taskkill.exe" /T /F /PID $child.Id 2>&1 | Out-Null } catch { } }   # 5.1 에는 자식까지 끄는 Kill 이 없음
    try { if (-not $child.HasExited) { $child.Kill() }; [void]$child.WaitForExit(3000) } catch { }
    return @{ Code = $null; Out = ''; Late = $true }
  }
  $out = @($read | ForEach-Object { try { if ($_.Wait(3000)) { $_.Result } } catch { } }) -join "`n"
  return @{ Code = $child.ExitCode; Out = $out; Late = $false }
}

# 레지스트리의 환경 변수 하나. 이 세션의 값(켜 둔 venv 등)은 보지 않음
function Get-RegistryEnv([string]$Name, [string]$Scope) { return [Environment]::GetEnvironmentVariable($Name, $Scope) }
function Get-PathDirs { return @((Get-RegistryEnv 'Path' 'Machine'), (Get-RegistryEnv 'Path' 'User') | Where-Object { $_ } | ForEach-Object { $_ -split [IO.Path]::PathSeparator }) }

# 폴더들 가운데 그 이름의 명령이 실제로 돌아 그 판을 내는 첫 폴더. 스토어 별칭(WindowsApps)은 뺌
function Find-Dir([string[]]$Dirs, [string]$Name, [string]$Ask, [string]$Want) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $clean = $Dirs | ForEach-Object { "$_".Trim().Trim('"').TrimEnd('\', '/') } | Where-Object { $_ -and $_ -notmatch '[\\/]WindowsApps([\\/]|$)' } | Select-Object -Unique
  foreach ($dir in $clean) {
    $left = $script:All - $clock.Elapsed.TotalSeconds
    if ($left -lt 1) { $script:Skipped[$Name] += "그 뒤의 자리(모두 $($script:All)초까지만 봄)"; return }
    $exe = @(Get-Command ($dir + [IO.Path]::DirectorySeparatorChar + $Name) -CommandType Application -ErrorAction SilentlyContinue)[0]
    if (-not $exe) { continue }
    $ran = Invoke-Limited ([Math]::Min($script:Each, $left)) $exe.Source $Ask
    if ($ran.Late) { $script:Skipped[$Name] += $exe.Source } elseif ($ran.Out -match $Want) { return $dir }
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
  return Find-Dir ((Get-PathDirs) + $installed) 'python' '--version' '(?m)^Python 3\.'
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
    $ran = Invoke-Limited $script:Slow $Pwsh '-NoProfile -NonInteractive -Command "[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$PROFILE))"'
    if ($ran.Late) { $script:NoPlace = "pwsh 7 이 $($script:Slow)초 안에 답하지 않음" }
    $told = $ran.Out.Trim()
    if ($ran.Code -eq 0 -and $told) { try { return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($told)) } catch { } }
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

# 지금 프로필의 글과 새 블록을 견줌. Text 는 쓸 글(쓰지 않으면 $null), Said 는 무엇을 했는지. Unsure 면 있던 줄을 빼지 않음
function Merge-Profile([string]$Old, [string]$Block, [bool]$Unsure) {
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
  $lost = @(($found[0].Groups[2].Value -replace "`r", '').Trim() -split "`n" | Where-Object { ($Block -split "`n") -notcontains $_ })
  if ($Unsure -and $lost.Count) { return @{ Text = $null; Said = '답하지 않은 후보가 있어, 있던 BANKER_PWSH 블록의 줄을 빼지 않고 그대로 둠. 덮지 않음' } }
  return @{ Text = $Old.Remove($found[0].Index, $found[0].Length).Insert($found[0].Index, $Block); Said = "있던 BANKER_PWSH 블록을 지금 깔린 것에 맞춰 다시 씀. $undo" }
}

# Java 21 과 Python 을 찾아 넣을 것(In), 없는 것(Out), 답하지 않아 모르는 것(Unsure)으로 나눔
function Find-Tools {
  $tools = @{ java = Find-Java; python = Find-Python; In = @(); Out = @(); Unsure = @() }
  foreach ($one in @(('java', 'Java 21', '까는 스킬: setup-java'), ('python', 'Python', '스토어 별칭은 세지 않음. 까는 스킬: setup-python'))) {
    $key, $label, $hint = $one
    if ($tools[$key]) { $tools.In += "$label($($tools[$key]))" }
    elseif ($script:Skipped[$key].Count) { $tools.Unsure += $label }
    else { $tools.Out += "$label($hint)" }
  }
  $tools.In += '~/.local/bin', '~/.local/jdtls/bin'
  return $tools
}

function Write-Profile([string]$File) {
  if (-not $File) { '답에 그대로 옮길 줄: pwsh 7 의 프로필: 쓰지 못함. 자리를 알 수 없음(' + $script:NoPlace + '). pwsh 7 이 도는 것을 본 뒤 이 명령만 다시 돌림'; $script:Failed = $true; return }
  $tools = Find-Tools
  $utf8 = New-Object Text.UTF8Encoding $false, $true
  try {
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($File))   # 프로필 폴더는 처음에 없음
    $old = if ([IO.File]::Exists($File)) { [IO.File]::ReadAllText($File, $utf8) } else { '' }
    $new = Merge-Profile $old (New-Block $tools.java $tools.python) ($tools.Unsure.Count -gt 0)
    if ($null -ne $new.Text) { [IO.File]::WriteAllText($File, $new.Text, $utf8) }
    $said = $new.Said
    $label = if ($said -match '덮지 않음') { '새로 쓰면 넣을 것' } else { '넣은 것' }
  } catch {
    $script:Failed = $true
    $why = if ($_.Exception.InnerException -is [Text.DecoderFallbackException]) { '있던 글이 UTF-8 이 아님(CP949 등). 다시 쓰면 깨지므로 그대로 둠. UTF-8 로 저장한 뒤 다시 돌림' } else { "오류: $(($_.Exception.Message -replace '\s+', ' ').Trim())" }   # 5.1 의 오류 글은 줄바꿈으로 끝나기도 함
    "답에 그대로 옮길 줄: ${File}: 블록을 쓰지 못함. $why"; return
  }
  "답에 그대로 옮길 줄: ${File}: $said"
  "답에 그대로 옮길 줄: 프로필 블록에 ${label}: $($tools.In -join ', '). 없어서 뺀 것: $(if ($tools.Out) { ($tools.Out -join ', ') + '. 깐 뒤 setup-pwsh 의 2절을 다시 하면 블록이 맞춰짐' } else { '없음' })"
  $late = $script:Skipped.java + $script:Skipped.python
  if ($late) { "답에 그대로 옮길 줄: 제한 시간 안에 답하지 않아 건너뛴 후보: $($late -join ', ')$(if ($tools.Unsure) { ". 그래서 $($tools.Unsure -join ', ') 은 있는지 없는지 확인하지 못함" })" }
}

# 새 pwsh 가 제 프로필을 읽은 뒤, 거기에 블록이 있고 오류가 없었는지 봄
function Test-Profile([string]$File, [string]$Pwsh) {
  if (-not $File -or -not [IO.File]::Exists($File)) { "프로필 없음: $(if ($File) { $File } else { "자리를 알 수 없음($script:NoPlace)" })"; $script:Failed = $true; return }
  $head = @([IO.File]::ReadAllBytes($File) | Select-Object -First 3) -join ' '
  if ($head -eq '239 187 191') { "BOM 있음 - 재작성 필요: $File"; $script:Failed = $true } else { "무BOM 확인: $File" }
  if (-not $Pwsh) { 'pwsh 7 을 찾지 못해 프로필이 읽히는지 확인하지 못함'; $script:Failed = $true; return }
  $ran = Invoke-Limited $script:Slow $Pwsh '-NoLogo -NonInteractive -Command "if (-not $Error.Count -and (Select-String -LiteralPath $PROFILE -SimpleMatch BANKER_PWSH_BEGIN -Quiet -ErrorAction SilentlyContinue)) { ''profile-load-ok'' } else { ''프로필이 읽히지 않음''; $PROFILE; $Error }"'
  if ($ran.Late) { "프로필이 읽히는지 확인하지 못함: pwsh 7 이 $($script:Slow)초 안에 끝나지 않음"; $script:Failed = $true; return }
  $load = @($ran.Out -split '\r?\n' | Where-Object { $_.Trim() })
  $load
  if ($load -notcontains 'profile-load-ok') { $script:Failed = $true }
}

$script:Failed = $false
$script:NoPlace = 'pwsh 7 을 찾지 못함'
$pwsh = Find-Pwsh
$file = Get-ProfilePath $pwsh
if ($Check) { Test-Profile $file $pwsh } else { Write-Profile $file }
if ($script:Failed) { exit 1 }
