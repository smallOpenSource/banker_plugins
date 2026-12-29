# 런타임, 선행 런타임, 이미 깔린 언어 서버, 프로젝트 언어(지금 폴더)를 보고 이 세션이 할 일을 냄. 아무것도 깔거나 바꾸지 않음
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File detect.ps1
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$unix = $PSVersionTable.PSEdition -eq 'Core' -and -not $IsWindows   # Windows 밖의 pwsh 는 시험에서만 씀

# npm 은 확장자 없는 sh 파일도 함께 두므로 바로 띄울 수 있는 것만 고름
function Find-Tool([string]$Name) {
  Get-Command $Name -All -CommandType Application -ErrorAction SilentlyContinue |
    Where-Object { $unix -or $_.Extension -in '.exe', '.cmd', '.bat' } | Select-Object -First 1 -ExpandProperty Source
}
function Get-First([string]$At, [string]$Ask) { $v = "$(& $At $Ask 2>$null | Select-Object -First 1)".Trim(); if ($v) { $v } else { '판을 내지 않음(깨졌을 수 있음)' } }

"os=$([Environment]::OSVersion.VersionString) $env:PROCESSOR_ARCHITECTURE"
$claude = Find-Tool 'claude'; $codex = Find-Tool 'codex'
if ($claude) { 'runtime: claude(OMC)' } else { 'claude 없음' }
if ($codex) { 'runtime: codex(OMX)' } else { 'codex 없음' }

$npm = Find-Tool 'npm'; $pipx = Find-Tool 'pipx'; $java = Find-Tool 'java'
if ($npm) { "npm=$(Get-First $npm '-v')" } else { 'npm 없음. vtsls, vscode-langservers-extracted, bash-language-server 를 깔 때만 먼저 setup-node' }
if ($pipx) { "pipx=$(Get-First $pipx '--version')" } else { 'pipx 없음. ruff, basedpyright, 브리지를 깔 때만 먼저 setup-python' }
if ($java) { "$(& $java -version 2>&1 | Select-Object -First 1)" } else { 'java 없음. jdtls, Spring Boot LS 를 깔 때만 먼저 setup-java' }

# Test-Path a, b 는 참과 거짓의 목록이라 if 에 그대로 넣으면 늘 참임
if ((Test-Path tsconfig.json, package.json) -contains $true) { 'lang: ts' }
if ((Test-Path pyproject.toml, setup.py, *.py) -contains $true) { 'lang: py' }
if (Test-Path *.sh) { 'lang: bash' }
if ((Test-Path pom.xml, build.gradle, build.gradle.kts) -contains $true) { 'lang: java' }
if (Test-Path src/main/resources/application.*) { 'lang: spring' }

$yes = @(); $no = @()
foreach ($c in 'vtsls', 'bash-language-server', 'basedpyright-langserver', 'ruff', 'jdtls', 'codex-lsp-bridge') { if (Find-Tool $c) { $yes += $c } else { $no += $c } }
if (Get-ChildItem -LiteralPath "$HOME/.local/spring-boot-ls" -Recurse -Filter spring-boot-language-server.jar -ErrorAction SilentlyContinue) { $yes += 'Spring Boot LS' } else { $no += 'Spring Boot LS' }
"답에 그대로 옮길 줄: 설치 전에 PATH 에 있던 것: $(if ($yes) { $yes -join ', ' } else { '없음' }). PATH 에 없던 것: $(if ($no) { $no -join ', ' } else { '없음' })(Spring Boot LS 는 ~/.local/spring-boot-ls 를 봄)"

if ($claude -or $codex) {
  "할 일: 1~5절(2절에서 고른 서버와 거기 필요한 것만)$(if ($codex) { ', 6절과 7-Codex(브리지를 깔고 등록)' })$(if ($claude) { ', 7-Claude' }), 검증까지 이 차례로 모두"
  if ($codex) { '브리지도 이 스킬의 일이라 할지 답에서 묻지 않고 함(도구의 승인 창은 그대로 따름). 사용자가 브리지를 빼라고 직접 말했을 때만 뺌' }
} else { '할 일: claude 와 codex 를 PATH 에서 찾지 못함. 지금 이 스킬을 돌리는 런타임의 절을 함' }
