# 깔린 언어 서버를 하나씩 띄워 LSP initialize 에 답하는지 봄. 내려받지 않고, 서버마다 시간 제한이 있으며, 띄운 것은 모두 끝냄
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File server-check.ps1 [서버 이름...]   이름을 주면 그것만 보고, 안 주면 아래 다섯 가운데 깔린 것만 봄
# 종료: 0 본 서버가 모두 답함, 1 답하지 않은 서버가 있거나 본 서버가 없음
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Names)
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$unix = $PSVersionTable.PSEdition -eq 'Core' -and -not $IsWindows   # Windows 밖의 pwsh 는 시험에서만 씀
$D = Join-Path ([IO.Path]::GetTempPath()) "banker-lsp-$([guid]::NewGuid().ToString('N'))"
$servers = [ordered]@{
  'vtsls' = @(30, '--stdio'); 'bash-language-server' = @(30, 'start'); 'basedpyright-langserver' = @(30, '--stdio')
  'ruff' = @(30, 'server'); 'jdtls' = @(120, "-data `"$(Join-Path $D 'jdtls')`"")
}

# npm 은 확장자 없는 sh 파일과 .ps1 도 함께 두므로 바로 띄울 수 있는 것만 고름
function Find-Server([string]$Name) {
  Get-Command $Name -All -CommandType Application -ErrorAction SilentlyContinue |
    Where-Object { $unix -or $_.Extension -in '.exe', '.cmd', '.bat' } | Select-Object -First 1 -ExpandProperty Source
}

function Start-Server([string]$At, [string]$Arguments) {
  $i = New-Object Diagnostics.ProcessStartInfo
  if ($At -match '\.(cmd|bat)$') { $i.FileName = $env:ComSpec; $i.Arguments = "/d /s /c `"`"$At`" $Arguments`"" }
  else { $i.FileName = $At; $i.Arguments = $Arguments }
  $i.WorkingDirectory = $D
  $i.UseShellExecute = $false
  $i.CreateNoWindow = $true
  $i.RedirectStandardInput = $i.RedirectStandardOutput = $i.RedirectStandardError = $true
  [Diagnostics.Process]::Start($i)
}

function Stop-Server($Process) {
  if ($unix) { try { $Process.Kill($true) } catch { } }
  else { try { & "$env:SystemRoot\System32\taskkill.exe" /T /F /PID $Process.Id 2>&1 | Out-Null } catch { } }
  try { [void]$Process.WaitForExit(5000) } catch { }
}

# 답했으면 빈 글, 아니면 까닭
function Test-Server([string]$At, [int]$Limit, [string]$Arguments) {
  try { $p = Start-Server $At $Arguments } catch { return "뜨지 않음($($_.Exception.Message))" }
  try {
    $errors = $p.StandardError.ReadToEndAsync()
    $body = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"processId":null,"rootUri":null,"capabilities":{}}}'
    $bytes = [Text.Encoding]::ASCII.GetBytes("Content-Length: $($body.Length)`r`n`r`n$body")
    try { $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length); $p.StandardInput.BaseStream.Flush() } catch { }   # 이미 끝난 서버는 아래에서 앎
    $buffer = New-Object byte[] 65536; $text = New-Object Text.StringBuilder; $read = $null; $ended = $false
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while (-not $ended -and $clock.Elapsed.TotalSeconds -lt $Limit) {
      if (-not $read) { $read = $p.StandardOutput.BaseStream.ReadAsync($buffer, 0, $buffer.Length) }
      if (-not $read.Wait(200)) { continue }
      if ($read.Result -eq 0) { $ended = $true; continue }
      [void]$text.Append([Text.Encoding]::ASCII.GetString($buffer, 0, $read.Result)); $read = $null
      $all = $text.ToString()
      if ($all.Contains('"result"') -and $all.Contains('"capabilities"')) { return '' }
    }
    if (-not $ended) { return "${Limit}초 안에 답하지 않아 끝냄" }
    $code = if ($p.WaitForExit(3000)) { "종료 $($p.ExitCode)" } else { '표준 출력만 닫음' }
    $lines = @(if ($errors.Wait(3000)) { $errors.Result -split '\r?\n' | Where-Object { $_.Trim() } })
    $line = @($lines -match 'error|exception') + '' | Where-Object { $_ } | Select-Object -Last 1
    if (-not $line) { $line = if ($lines) { $lines[-1] } else { '오류 출력 없음' } }
    "답하기 전에 끝남($code, $($line.Trim().Substring(0, [Math]::Min(300, $line.Trim().Length))))"
  } finally { Stop-Server $p }
}

$seen = 0; $bad = 0; $absent = @(); $was = $null
# 콘솔 입력이 UTF-8 이면 .NET Framework 가 서버의 표준 입력 앞에 BOM 을 붙임. 콘솔이 없으면 정할 수 없고 붙지도 않음
try { $was = [Console]::InputEncoding; [Console]::InputEncoding = New-Object Text.UTF8Encoding $false } catch { }
[void](New-Item -ItemType Directory $D)
try {
  foreach ($n in $(if ($Names) { $Names } else { $servers.Keys })) {
    if (-not $servers.Contains($n)) { "✗ ${n}: 모르는 이름. 볼 수 있는 것: $($servers.Keys -join ' ')"; $bad++; continue }
    $at = Find-Server $n
    if (-not $at) { $absent += $n; continue }
    $limit = if ($env:LSP_CHECK_LIMIT) { $env:LSP_CHECK_LIMIT } else { $servers[$n][0] }
    $seen++
    $why = Test-Server $at $limit $servers[$n][1]
    if ($why) { $bad++; "✗ ${n}: $why. 자리 $at" } else { "✓ ${n}: initialize 에 답함($at)" }
  }
} finally {
  if ($was) { try { [Console]::InputEncoding = $was } catch { } }
  foreach ($try in 1..10) {   # 방금 끝낸 서버가 파일을 잠깐 쥐고 있을 수 있음
    Remove-Item -Recurse -Force $D -ErrorAction SilentlyContinue
    if (-not (Test-Path $D)) { break }
    Start-Sleep -Milliseconds 300
  }
  if (Test-Path $D) { "지우지 못한 임시 폴더: $D" }
}
if ($absent) { "PATH 에 없어 보지 않음: $($absent -join ' ')" }
exit [int](-not ($seen -and -not $bad -and (-not $Names -or -not $absent)))
