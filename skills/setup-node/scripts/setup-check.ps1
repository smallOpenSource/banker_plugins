# 새로 연 터미널에서 node, npm, nvm-windows 가 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-check.ps1   (bash, zsh 는 setup-check.sh). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. (Join-Path $PSScriptRoot 'new-shell.ps1')
# nvm-windows 는 PATH 에 %NVM_HOME% 과 %NVM_SYMLINK% 를 적음. 이번에 깔았으면 이 세션에 그 이름이 없어, 레지스트리의 값을 먼저 넣음
foreach ($name in 'NVM_HOME', 'NVM_SYMLINK') { $value = Get-NewEnv $name; if ($value) { Set-Item "env:$name" $value } }
$script:Fix = '`winget install --id OpenJS.NodeJS.LTS -e`'

# 뒤의 node 와 npm 이 안 될 때 칠 명령도 여기서 정함(winget 의 Node 와 nvm-windows 를 함께 깔지 않음)
function Test-Nvm {
  Test-Tool 30 'nvm' 'nvm version'
  if ($script:Mode -eq 'none') { Say note 'nvm-windows: 없음'; return }
  $script:Fix = '`nvm install lts` 를 치고, 이어서 `nvm use <설치된 버전>`'
  $v = Get-Match '^v?\d+\.\d[\d.]*'
  if ($script:Code -eq 0 -and $v) { Add-Works "nvm-windows $v" 'nvm version' } else { Add-Fails 'nvm-windows' 'nvm version' '없음(하나가 아님). setup-node 스킬의 5절을 다시 함' }
}

function Test-Node {
  Test-Tool 30 'node' 'node -v'
  $v = Get-Match '^v\d+[\d.]*'
  if ($script:Code -ne 0 -or -not $v) { Add-Fails 'node' 'node -v' $script:Fix; return }
  if ([int]($v.TrimStart('v') -split '\.')[0] -lt 22) { Say no "node ${v}: 22 미만이 먼저 잡힘(자리 $($script:At), ``node -v``, 종료 0). 칠 명령: $($script:Fix)"; return }
  Add-Works "node $v, 자리 $($script:At)" 'node -v'
  if ($script:Mode -eq 'new') { Say note '새 터미널에서 띄운 스크립트와 프로그램은 같은 PATH 를 물려받음' }
}

function Test-Npm {
  Test-Tool 60 'npm' 'npm -v'
  $v = Get-Match '^\d+\.\d[\d.]*'
  if ($script:Code -eq 0 -and $v) { Add-Works "npm $v" 'npm -v' } else { Add-Fails 'npm' 'npm -v' $script:Fix }
}

Test-Nvm
Test-Node
Test-Npm
if (Test-ScriptBlocked) { Say note '이 PC 의 PowerShell 은 스크립트를 막아 `npm`, `npx` 가 실행 정책 오류로 끝남. PowerShell 에서는 `npm.cmd`, `npx.cmd` 로 치거나 cmd 에서 침' }
Write-Result
