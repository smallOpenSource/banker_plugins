# 새로 연 터미널에서 모션 그래픽 도구가 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-check.ps1   (bash, zsh 는 setup-check.sh). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. (Join-Path $PSScriptRoot 'new-shell.ps1')

$script:Runner = 'hyperframes'
$script:RunnerTool = 'hyperframes'
$wingetFfmpeg = '`winget install --id Gyan.FFmpeg -e`'

function Test-Node {
  $fix = '`winget install --id OpenJS.NodeJS.LTS -e`'
  Test-Tool 30 'node' 'node -v'
  $v = Get-Match '^v\d+[\d.]*'
  if ($script:Code -ne 0 -or -not $v) { Add-Fails 'node' 'node -v' $fix; return }
  if ([int]($v.TrimStart('v') -split '\.')[0] -lt 22) { Say no "node ${v}: 22 미만이라 hyperframes 가 돌지 않음. 칠 명령: $fix"; return }
  Add-Works "node $v" 'node -v'
}

# ffmpeg 나 ffprobe 하나. 명령이 없으면 hyperframes 가 읽는 환경 변수와 이 폴더의 npm 폴백을 봄
function Test-Ff([string]$Tool, [string]$Name) {
  Test-Tool 30 $Tool "$Tool -version"
  if ($script:Code -eq 0) { $v = Get-Match "$Tool version \S+"; if (-not $v) { $v = $Tool }; Add-Works $v "$Tool -version"; return }
  if ($script:Mode -ne 'none') { Add-Fails $Tool "$Tool -version" $wingetFfmpeg; return }
  $file = Get-NewEnv $Name
  if ($file -and [IO.File]::Exists($file)) {
    Invoke-New 30 'new' "`"$file`" -version"
    if ($script:Code -eq 0) { Say ok "$(Get-Match "$Tool version \S+") (``$file -version``, 종료 0). $Tool 명령은 없고 hyperframes 만 환경 변수 $Name 으로 찾아 씀"; return }
  }
  $here = (Get-Location).ProviderPath
  $found = @([Environment]::GetEnvironmentVariable($Name), "$here/node_modules/ffmpeg-static/$Tool.exe") + @(Get-ChildItem "$here/node_modules/@ffprobe-installer/*/$Tool.exe" -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
  $found = @($found | Where-Object { $_ -and [IO.File]::Exists($_) })
  if ($found.Count) {
    $file = [IO.Path]::GetFullPath($found[0])
    Invoke-New 30 'now' "`"$file`" -version"
    if ($script:Code -eq 0) { Say no "${Tool}: 명령이 없음. $file 은 있음($(Get-Match "$Tool version \S+")). hyperframes 가 새 터미널에서 찾게 칠 명령: (PowerShell 에서) ``[Environment]::SetEnvironmentVariable('$Name','$($file -replace "'", "''")','User')``"; return }
  }
  Say no "${Tool}: 명령을 찾지 못함. 칠 명령: $wingetFfmpeg"
}

# 전역 명령이 있으면 그것을, 없으면 npx 가 이미 받아 둔 것을 씀. 없으면 Runner 가 빔
function Test-Hyperframes {
  Test-Tool 30 'npm' 'npm prefix -g'
  if ($script:Code -eq 0) { $script:NsMore += Get-Match '^(?:[A-Za-z]:\\|/).*' }
  Test-Tool 40 'hyperframes' 'hyperframes --version'
  if ($script:Mode -eq 'none') {
    $script:RunnerTool = 'npx'
    foreach ($try in 'npx --offline --no-install hyperframes', 'npx --no-install --fetch-retries=0 --fetch-timeout=10000 hyperframes') {
      $script:Runner = $try
      Test-Tool 40 'npx' "$try --version"
      if ($script:Code -eq 0) { break }
    }
  }
  $v = Get-Match '^\d+\.\d+\.\d[\w.-]*'
  if ($script:Code -eq 0 -and $v) {
    Add-Works "hyperframes $v" "$($script:Runner) --version"
    if ($script:RunnerTool -eq 'npx') { Say note "전역 설치 없이 npx hyperframes 로 씀. npx 캐시가 없거나 오프라인이면 되지 않을 수 있음. 전역 설치: ``npm.cmd i -g hyperframes@$v``" }
    return
  }
  if ($script:RunnerTool -eq 'npx') { Say no "hyperframes: 전역 설치가 없고 npx 캐시로도 되지 않음($(Get-CodeText)). 칠 명령(네트워크 필요): ``npm.cmd i -g hyperframes``" }
  else { Add-Fails 'hyperframes' 'hyperframes --version' '`npm.cmd i -g hyperframes`' }
  $script:Runner = ''
}

# 로컬 렌더에는 Docker 가 필요 없어, ✗ 여도 알아 둘 것에 한 줄로 적음
function Add-DockerNote([string[]]$Marks) {
  $docker = @($Marks | Where-Object { $_ -match '^Docker ' })
  if (-not $docker.Count) { return }
  $state = if ($docker[0] -match '^Docker running ') { '깔려 있으나 꺼져 있음' } else { '없음' }
  Say note "Docker: ${state}(진단이 ✗ 로 표시함). ``hyperframes render --docker`` 를 쓸 때만 필요함"
}

# doctor 는 빠진 것이 있어도 종료 0 이라, 필요한 것의 ✗ 가 없을 때만 되는 것에 적음. 새 판 안내, 선택 항목, Docker 의 ✗ 는 세지 않음
function Test-Doctor {
  $run = $script:Runner
  Test-Tool 120 $script:RunnerTool "$run doctor"
  $marks = @($script:Out -split "`n" | Where-Object { $_ -match '^\s*\u2717' } | ForEach-Object { ($_ -replace '^\s*\u2717\s*', '').Trim() } | Where-Object { $_ -notmatch '^Version |optional' })
  $bad = @($marks | Where-Object { $_ -notmatch '^Docker ' })
  # 이름은 16칸에 맞춰 나오고, 더 긴 이름 뒤에는 공백이 하나뿐임
  $names = @($bad | ForEach-Object { $_ -replace '\s{2,}.*', '' -replace '^(.{16}[^ ]?) .*', '$1' }) -join ', '
  if ($script:Code -ne 0) { Add-Fails 'hyperframes 진단' "$run doctor" "``$run doctor``" }
  elseif ($bad.Count) { Say no "hyperframes 진단: ``$run doctor`` 종료 0 이지만 ✗ 표시가 있음: $names. 고친 뒤 다시 칠 명령: ``$run doctor``" }
  else { Add-Works 'hyperframes 진단' "$run doctor" }
  foreach ($line in $bad) { if ($line -notmatch '^Chrome ') { Say no "진단이 ✗ 로 표시한 것: $($line -replace '\s+', ' '). 자세히 볼 명령: ``$run doctor``" } }
  Add-DockerNote $marks
  $chrome = ''
  foreach ($line in $script:Out -split "`n") {
    $text = ($line -replace '^\s*\S\s*', '' -replace '\s+', ' ').Trim()
    if ($text -match '^Chrome ') { $chrome = $text.Substring(7) }
  }
  if ($chrome -match 'chrome-headless-shell') { Say note "hyperframes 가 찾은 브라우저: $chrome (띄워 보지는 않음)" }
  else { Say no "브라우저: chrome-headless-shell 이 없음(진단의 Chrome 줄: $(if ($chrome) { $chrome } else { '없음' })). 스냅숏 전에 칠 명령(네트워크 필요): ``$run browser ensure``" }
}

function Test-Skills {
  $run = $script:Runner
  Test-Tool 60 $script:RunnerTool "$run skills check"
  if ($script:Code -eq 0) { Add-Works 'hyperframes 스킬셋' "$run skills check" }
  elseif ($script:Out -match 'fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN') { Say no "hyperframes 스킬셋: GitHub 에 닿지 못해 있는지 확인하지 못함(``$run skills check`` $(Get-CodeText)). 네트워크가 될 때 칠 명령: ``$run skills check``" }
  else { Add-Fails 'hyperframes 스킬셋' "$run skills check" "``$run skills update``" }
}

Test-Node
Test-Ff 'ffmpeg' 'HYPERFRAMES_FFMPEG_PATH'
Test-Ff 'ffprobe' 'HYPERFRAMES_FFPROBE_PATH'
Test-Hyperframes
if ($script:Runner) { Test-Doctor; Test-Skills }
else { Say no 'hyperframes 진단(doctor)과 스킬셋: hyperframes 가 없어 확인하지 못함. 위의 명령 뒤에 칠 명령: `hyperframes skills update`, 이어서 `hyperframes doctor`' }
Test-Tool 30 'git' 'git --version'
if ($script:Code -eq 0) { Add-Works (Get-Match 'git version \S+') 'git --version' } else { Add-Fails 'git' 'git --version' '`winget install --id Git.Git -e`' }
if (Test-ScriptBlocked) { Say note '이 PC 의 PowerShell 은 스크립트를 막아 `npm`, `npx`, `hyperframes` 가 실행 정책 오류로 끝남. PowerShell 에서는 `npm.cmd`, `npx.cmd`, `hyperframes.cmd` 로 치거나 cmd 에서 침' }
# 이 스킬만의 마지막 줄. 뒤의 물음에 옛 글을 줄여 옮기다 ✗ 가 빠진 일이 있어, 지시를 출력의 맨 끝에 둠. 콘솔 인코딩은 그 뒤에 되돌림
$old = $script:NsOldEncoding
$script:NsOldEncoding = New-Object Text.UTF8Encoding $false
Write-Result
[Console]::Out.WriteLine("[다음 물음] 위의 글은 지금 잰 것임. `"새 터미널에서 되나`" 같은 뒤의 물음에는 이 글을 기억으로 옮기지 말고 같은 명령을 그때 다시 돌려 새 글을 보냄: ``powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`"``")
try { [Console]::OutputEncoding = $old } catch { }
