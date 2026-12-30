# Claude Code 의 settings.json 에 Git Bash 경로(env.CLAUDE_CODE_GIT_BASH_PATH)가 없을 때만 더함. 아무것도 깔거나 내려받지 않음
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File git-bash-path.ps1   쓰지 못했거나 고칠 수 없는 파일이면 종료 1
# ConvertTo-Json 으로 다시 쓰지 않음: 5.1 은 깊은 값을 글로 뭉개고, 글자(<, &, ')와 들여쓰기를 바꾸며, 대소문자만 다른 키에서 멈춤.
# Node 는 아직 없을 수 있음. 그래서 끼워 넣을 자리만 찾아 그 키만 더하고 나머지 글은 한 글자도 바꾸지 않음
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }
$script:Name = 'CLAUDE_CODE_GIT_BASH_PATH'
$script:Utf8 = New-Object Text.UTF8Encoding $false, $true
$script:Token = [regex]'\G[ \t\r\n]*([{}\[\]:,]|"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null)'

function Stop-Json([int]$Place) { throw [FormatException]"올바른 JSON 이 아님($(($script:Text.Substring(0, $Place) -split '\n').Count)번째 줄. 주석과 끝 쉼표도 안 됨)" }
function Get-Mark([int]$At) { if ($At -lt $script:Marks.Count) { return $script:Marks[$At].Value }; return '' }
function Stop-Mark([int]$At) { if ($At -lt $script:Marks.Count) { Stop-Json $script:Marks[$At].Index }; Stop-Json $script:Text.Length }

# $At 번째 값의 문법을 보고 그 다음 자리를 냄. 객체와 배열은 든 것의 자리를 Inside 에 적음
function Step-Value([int]$At) {
  $open = Get-Mark $At
  if ($open -notin '{', '[') { if ($open -in '}', ']', ',', ':', '') { Stop-Mark $At }; return $At + 1 }
  $shut = @{ '{' = '}'; '[' = ']' }[$open]
  $members = New-Object Collections.Generic.List[object]
  $script:Inside[$At] = $members
  $next = $At + 1
  if ((Get-Mark $next) -eq $shut) { return $next + 1 }
  while ($true) {
    $key = $next
    if ($open -eq '{') {
      if (-not (Get-Mark $key).StartsWith('"')) { Stop-Mark $key }
      if ((Get-Mark ($key + 1)) -ne ':') { Stop-Mark ($key + 1) }
      $next = $key + 2
    }
    $value = $next
    $next = Step-Value $value
    $members.Add(@{ Key = $key; Value = $value; End = $next - 1 })
    $then = Get-Mark $next
    if ($then -eq $shut) { return $next + 1 }
    if ($then -ne ',') { Stop-Mark $next }
    $next++
  }
}
function Read-Json([string]$Text) {
  $script:Text = $Text; $script:Inside = @{}; $end = 0
  $script:Marks = New-Object Collections.Generic.List[object]
  for ($m = $script:Token.Match($Text); $m.Success; $m = $m.NextMatch()) { $script:Marks.Add($m.Groups[1]); $end = $m.Index + $m.Length }
  $rest = $Text.Substring($end)
  if ($rest.Trim(" `t`r`n".ToCharArray())) { Stop-Json ($end + $rest.Length - $rest.TrimStart(" `t`r`n".ToCharArray()).Length) }
  $after = Step-Value 0
  if ($after -lt $script:Marks.Count) { Stop-Mark $after }
  if ((Get-Mark 0) -ne '{') { throw [FormatException]'맨 위가 JSON 객체가 아님' }
}
function ConvertFrom-Mark([int]$At) { $raw = Get-Mark $At; return [regex]::Unescape($raw.Substring(1, $raw.Length - 2)) }
# 같은 키가 둘이면 Claude Code 처럼 뒤의 것
function Find-Member([int]$Object, [string]$Name) { return $script:Inside[$Object] | Where-Object { (ConvertFrom-Mark $_.Key) -ceq $Name } | Select-Object -Last 1 }
function Find-Env {
  $found = Find-Member 0 'env'
  if ($found -and (Get-Mark $found.Value) -ne '{') { throw [FormatException]'env 가 객체가 아님' }
  return $found
}

# 그 키 앞의 줄바꿈과 들여쓰기. 한 줄짜리면 빈칸 하나
function Get-Gap([int]$Key) {
  $before = $script:Marks[$Key - 1]
  $between = $script:Text.Substring($before.Index + $before.Length, $script:Marks[$Key].Index - $before.Index - $before.Length)
  if ($between -match '\r?\n[ \t]*\z') { return $Matches[0] }
  return ' '
}
function New-Env([string]$Gap, [string]$Pair) {
  if (-not $Gap.Contains("`n")) { return "{ $Pair }" }
  return '{' + $Gap + ($Gap -split '\n')[-1] + $Pair + $Gap + '}'
}
# 읽어 둔 글에 그 키를 더한 글
function Add-Path([string]$Bash) {
  $pair = '"' + $script:Name + '": "' + $Bash.Replace('\', '\\').Replace('"', '\"') + '"'
  $line = if ($script:Text.Contains("`r`n")) { "`r`n" } else { "`n" }
  $top = $script:Inside[0]; $found = Find-Env
  if (-not $top.Count) { $from = $script:Marks[0]; $to = $script:Marks[1]; $new = "{$line  ""env"": $(New-Env "$line  " $pair)$line}" }
  elseif (-not $found) { $from = $null; $to = $script:Marks[$top[$top.Count - 1].End]; $gap = Get-Gap $top[$top.Count - 1].Key; $new = ",$gap""env"": $(New-Env $gap $pair)" }
  else {
    $in = $script:Inside[$found.Value]
    if ($in.Count) { $from = $null; $to = $script:Marks[$in[$in.Count - 1].End]; $new = ",$(Get-Gap $in[$in.Count - 1].Key)$pair" }
    else { $from = $script:Marks[$found.Value]; $to = $script:Marks[$found.End]; $new = New-Env (Get-Gap $found.Key) $pair }
  }
  $end = $to.Index + $to.Length
  $start = if ($from) { $from.Index } else { $end }
  return $script:Text.Substring(0, $start) + $new + $script:Text.Substring($end)
}

# 지금 파일의 글과 그 값. 없는 파일과 빈 파일은 {} 로 봄(Claude Code 도 그렇게 읽음)
function Read-Settings([string]$File) {
  $all = if ([IO.File]::Exists($File)) { $script:Utf8.GetString([IO.File]::ReadAllBytes($File)) } else { '' }
  $bom = if ($all.Length -and $all[0] -eq [char]0xFEFF) { "$([char]0xFEFF)" } else { '' }
  $text = $all.Substring($bom.Length)
  if (-not $text.Trim()) { $text = "{}`n" }
  Read-Json $text
  $found = Find-Env
  $one = if ($found) { Find-Member $found.Value $script:Name }
  $value = if (-not $one) { $null } elseif ((Get-Mark $one.Value).StartsWith('"')) { ConvertFrom-Mark $one.Value } else { '글이 아닌 값' }
  return @{ Bom = $bom; Has = [bool]$one; Value = $value }
}
# 쓰다 멈춰도 반쯤 쓴 설정이 남지 않게 옆에 쓴 뒤 바꿔 넣음. 링크는 그 너머 파일에 바로 씀
function Save-Settings([string]$File, [string]$Text) {
  $bytes = $script:Utf8.GetBytes($Text)
  $exists = [IO.File]::Exists($File)
  if ($exists -and ([IO.File]::GetAttributes($File) -band [IO.FileAttributes]::ReparsePoint)) { [IO.File]::WriteAllBytes($File, $bytes); return }
  $new = "$File.$([guid]::NewGuid().ToString('N')).tmp"
  try {
    [IO.File]::WriteAllBytes($new, $bytes)
    if ($exists) { [IO.File]::Replace($new, $File, [NullString]::Value) } else { [IO.File]::Move($new, $File) }
  } finally { if ([IO.File]::Exists($new)) { [IO.File]::Delete($new) } }
}

# Git for Windows 의 bash.exe. System32 의 bash.exe 는 WSL 이라 PATH 의 bash 를 쓰지 않음
function Find-Bash {
  $roots = @()
  $git = @(Get-Command git -CommandType Application -ErrorAction SilentlyContinue)[0]
  $at = if ($git) { "$(& $git.Source --exec-path)".Trim() }   # C:/Program Files/Git/mingw64/libexec/git-core
  foreach ($up in 1..3) { if ($at) { $at = [IO.Path]::GetDirectoryName($at); $roots += $at } }
  $roots += Get-ItemProperty 'HKLM:\Software\GitForWindows', 'HKCU:\Software\GitForWindows' -ErrorAction SilentlyContinue | ForEach-Object { $_.InstallPath }
  $roots += "$env:ProgramFiles\Git", "$env:LOCALAPPDATA\Programs\Git"
  foreach ($root in $roots) {
    if (-not $root) { continue }
    $exe = [IO.Path]::Combine($root, 'bin', 'bash.exe')
    if ([IO.File]::Exists($exe)) { return [IO.Path]::GetFullPath($exe) }
  }
}

# 한 일의 글을 냄. 더하지 못했으면 Failed
function Set-Path([string]$File, [string]$Bash) {
  $now = Read-Settings $File
  if ($now.Has) {
    if ($Bash -and $now.Value.Replace('/', '\') -eq $Bash.Replace('/', '\')) { return "이 명령 전에 이미 같은 값($Bash)이 있어 바꾸지 않음" }
    $there = if ([IO.File]::Exists($now.Value)) { '있는 파일' } else { '그 파일은 없음' }
    return "이 명령 전에 이미 다른 값($($now.Value), $there)이 있어 덮지 않음. 이 PC 에서 찾은 Git Bash: $(if ($Bash) { $Bash } else { '없음' }). 바꿀지는 사용자가 정함"
  }
  if (-not $Bash) { $script:Failed = $true; return '설정하지 못함. Git for Windows 의 bash.exe 를 찾지 못함. Git 을 깐 뒤 이 명령만 다시 돌림' }
  $made = -not [IO.File]::Exists($File)
  $new = $now.Bom + (Add-Path $Bash)
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($File))
  Save-Settings $File $new
  if ((Read-Settings $File).Value -cne $Bash) { $script:Failed = $true; return '썼지만 다시 읽은 값이 다름. 그 파일을 사용자가 봐야 함' }
  return "$(if ($made) { '파일이 없어 새로 만들고 ' })env.$($script:Name) = $Bash 를 이번에 더함. 다시 읽어 값을 확인함. 새로 여는 Claude Code 세션부터 쓰며, Bash 도구가 이 bash 로 도는지는 확인하지 않음. 되돌리려면 $(if ($made) { '그 파일을' } else { '그 키를' }) 지움"
}

$script:Failed = $false
$dir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { [IO.Path]::Combine($env:USERPROFILE, '.claude') }
$file = [IO.Path]::Combine($dir, 'settings.json')
if (-not [IO.Directory]::Exists($dir) -and -not (Get-Command claude -CommandType Application -ErrorAction SilentlyContinue)) {
  $said = '설정하지 않음(이 폴더도 claude 명령도 없어 Claude Code 를 쓰지 않는 PC 로 봄). 깐 뒤 이 명령만 다시 돌림'
} else {
  try { $said = Set-Path $file (Find-Bash) } catch {
    $script:Failed = $true
    $why = $_.Exception
    while ($why.InnerException) { $why = $why.InnerException }
    $said = if ($why -is [Text.DecoderFallbackException]) { '고치지 않고 그대로 둠. UTF-8 이 아님. 사용자가 UTF-8 로 저장한 뒤 이 명령만 다시 돌림' }
      elseif ($why -is [FormatException]) { "고치지 않고 그대로 둠. $($why.Message). 사용자가 고친 뒤 이 명령만 다시 돌림" }
      else { "쓰지 못함. 오류: $(($why.Message -replace '\s+', ' ').Trim())" }   # 5.1 의 오류 글은 줄바꿈으로 끝나기도 함
  }
}
"답에 그대로 옮길 줄: Claude Code 의 Git Bash 경로(${file}): $said"
if ($script:Failed) { exit 1 }
