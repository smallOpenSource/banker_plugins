# 새로 연 터미널에서 docs-setup 이 깐 것이 되는지 재고 [보낼 글] 을 냄. windows-setup.mjs 가 남긴 줄(변경, 실패, 사용자가 할 것)도 넣음. 아무것도 깔거나 내려받지 않음.
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-check.ps1 [python 의 전체 경로. 거기에 라이브러리가 없으면 banker-docs venv 를 봄]   (bash, zsh 는 setup-check.sh). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
# plantuml 은 종료 코드로 판정하지 않음. dot 이 없으면 -version 은 그림이 되어도 16 이고, 그림은 오류 글만 들어도 0 임(1.2026.6 실측). 그린 그림에 넣은 이름이 있는지 봄
$rest = @($args | Where-Object { $_ -ne '--python' })
$python = if ($rest.Count) { [string]$rest[0] } else { '' }
. (Join-Path $PSScriptRoot 'new-shell.ps1')

$env:PYTHON_MANAGER_AUTOMATIC_INSTALL = 'false'   # python 이 없는 판을 내려받지 않게
$script:Venv = [IO.Path]::GetFullPath("$env:USERPROFILE/.venvs/banker-docs")
$script:Own = [IO.Path]::GetFullPath("$($script:Venv)/Scripts/python.exe")
$script:Py = if ($python) { [IO.Path]::GetFullPath($python) } else { $script:Own }
$script:NsMore = @([IO.Path]::GetFullPath("$env:USERPROFILE/bin"))
$script:NsNames += 'GRAPHVIZ_DOT', 'JAVA_HOME'
$script:Setup = "(관리자 PowerShell 에서) ``node `"$(Join-Path $PSScriptRoot 'windows-setup.mjs')`"``"
$script:Dot = ''
$script:Drawn = ''
function Read-Made([string]$File) { try { return [IO.File]::ReadAllText($File) } catch { return '' } }

# 소비 스킬이 쓸 python 과 두 라이브러리. 받은 것에 없으면 banker-docs venv 를 봄. 칠 명령은 venv 에 까는 것만 줌
function Test-Python {
  $tried = ''
  $base = 'python'
  if ($script:Py -ne $script:Own -and [IO.File]::Exists($script:Py)) { $base = "& `"$($script:Py)`"" }
  $script:Mode = 'new'
  foreach ($py in @($script:Py, $script:Own | Select-Object -Unique)) {
    if (-not [IO.File]::Exists($py)) { continue }
    $tried = $py
    Invoke-New 60 'new' "`"$py`" -W ignore -c `"import sys, pptx, fitz; print('python-pptx ' + pptx.__version__ + ', pymupdf ' + fitz.VersionBind + ', Python ' + sys.version.split()[0])`""
    if ($script:Code -eq 0) {
      $script:Py = $py
      Add-Works "$(Get-Match 'python-pptx \d.*'). arch-diagram 과 pdf-vision-extract 가 쓸 python: $py" 'import pptx, fitz'
      return
    }
  }
  $script:Py = $script:Own
  $fix = "``& `"$($script:Own)`" -m pip install -U python-pptx pymupdf``"
  if (-not [IO.File]::Exists($script:Own)) { $fix = "``$base -m venv `"$($script:Venv)`"``, 그다음 $fix" }
  if ($tried) { Add-Fails "python-pptx, pymupdf($tried)" 'import pptx, fitz' "(PowerShell 에서) $fix" }
  else { Say no "python-pptx, pymupdf($($script:Own)): 이 python 이 없음. 칠 명령: (PowerShell 에서) $fix" }
}

function Test-Java {
  Test-Tool 60 'java' 'java -version'
  $v = [regex]::Match($script:Out, 'version "([^"]*)').Groups[1].Value
  if ($script:Code -eq 0) { Add-Works "java $v" 'java -version' }
  else { Add-Fails 'java' 'java -version' $script:Setup }
}

function Test-Dot {
  Test-Tool 30 'dot' 'dot -V'
  $v = [regex]::Match($script:Out, 'version (\d\S*)').Groups[1].Value
  if ($script:Code -eq 0) { Add-Works "Graphviz $v" 'dot -V' }
  elseif ($script:Mode -eq 'none') { $script:Dot = 'none' }
  else { $script:Dot = 'bad'; Add-Fails 'Graphviz(dot)' 'dot -V' '(관리자 PowerShell 에서) `winget install --id Graphviz.Graphviz -e --source winget --force`' }
}

# 그림이 되지 않은 까닭과 칠 명령을 적음. PlantUML 은 종료 0 으로 오류 글이 든 그림을 냄
function Add-NotDrawn([string]$Version, [string]$Svg) {
  $said = [regex]::Match($Svg, '>([^<>]*(?:not exist|rror)[^<>]*)</text>').Groups[1].Value
  $fix = $script:Setup
  if ($said -and $script:Dot -eq 'none') { $fix += '. 깔지 않으려면 `plantuml -Playout=smetana` 로 부름' }
  elseif ($said) { $fix = '(관리자 PowerShell 에서) `winget install --id Graphviz.Graphviz -e --source winget --force`' }
  if ($said.Length -gt 200) { $said = $said.Substring(0, 200) }
  $why = if ($said) { "그림에 든 글: $said" } else { "오류: $(Get-Why)" }
  Say no "PlantUML ${Version}: ``plantuml -tsvg a.puml`` 이 컴포넌트 그림을 그리지 못함($(Get-CodeText), $why). 칠 명령: $fix"
}

# 이름으로 부른 plantuml 이 컴포넌트 그림을 정말 그리는지
function Test-Plantuml {
  Test-Tool 60 'plantuml' 'plantuml -version'
  $v = [regex]::Match($script:Out, 'PlantUML version (\d\S*)').Groups[1].Value
  if (-not $v) { Add-Fails 'PlantUML' 'plantuml -version' $script:Setup; return }
  $how = if ($script:Code -eq 0) { '' }
    elseif ($script:Out -match 'Dot executable does not exist') { ". Graphviz 가 없어 Smetana 로 그림(그래서 ``plantuml -version`` 은 판을 낸 뒤 $(Get-CodeText))" }
    else { ". ``plantuml -version`` 은 판을 낸 뒤 $(Get-CodeText), 오류: $(Get-Why)" }
  $puml = Join-Path $script:NsDir 'a.puml'
  [IO.File]::WriteAllText($puml, "@startuml`ncomponent banker_a`ncomponent banker_b`nbanker_a --> banker_b`n@enduml`n")
  Invoke-New 120 $script:Mode "plantuml -tsvg `"$puml`""
  $svg = Read-Made (Join-Path $script:NsDir 'a.svg')
  # 오류 그림에도 소스의 줄이 통째로 들어 있어, 이름만 든 글을 찾음
  if (-not ($svg.Contains('>banker_a</text>') -and $svg.Contains('>banker_b</text>'))) { Add-NotDrawn $v $svg; return }
  Invoke-New 120 $script:Mode "plantuml -tpng `"$puml`""
  if (-not (Read-Made (Join-Path $script:NsDir 'a.png')).Contains('IDAT')) {
    Say no "PlantUML ${v}: SVG 는 그리나 PNG 를 만들지 못함(``plantuml -tpng a.puml``, $(Get-CodeText), 오류: $(Get-Why)). 다시 볼 명령: ``plantuml -tpng <파일.puml>``"
    return
  }
  Add-Works "PlantUML $v, 컴포넌트 그림을 SVG 와 PNG 로 그려 봄$how" 'plantuml -tpng a.puml'
  $script:Drawn = '없어도 그림은 위처럼 됨. '
}

Test-Python
Test-Java
Test-Dot
Test-Plantuml
foreach ($line in (Read-Made "$env:LOCALAPPDATA/banker/docs-setup.md") -split '\r?\n') { if ($line.StartsWith('- ')) { Say note $line.Substring(2) } }
if ($script:Dot -eq 'none') { Say note "Graphviz(dot, 선택): 새 터미널에서 찾지 못함. $($script:Drawn)dot 이 꼭 필요하면 칠 명령: $($script:Setup)" }
Test-Tool 30 'python' 'python --version'
if ($script:Code -eq 0) { Say note "PATH 의 python: $(Get-Match 'Python \d.*'), 자리 $($script:At). 소비 스킬은 이것이 아니라 $($script:Py) 를 씀" }
else { Say note "PATH 의 python: 새 터미널에서 되지 않음. 소비 스킬은 $($script:Py) 를 쓰므로 없어도 됨" }
Write-Result $(if ($python -match ' ') { "`"$python`"" } else { $python })
