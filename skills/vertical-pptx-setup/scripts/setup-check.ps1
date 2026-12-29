# 새로 연 터미널에서 vertical-pptx 가 쓰는 것들이 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-check.ps1   (bash, zsh 는 setup-check.sh). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. (Join-Path $PSScriptRoot 'new-shell.ps1')

$env:PYTHON_MANAGER_AUTOMATIC_INSTALL = 'false'   # py 가 없는 판을 내려받지 않게
$script:Builder = ''
$script:NodeWhy = @()
$script:Tried = $false
$deck = Join-Path $script:NsDir 'a.pptx'
$pyDeck = Join-Path $script:NsDir 'py.pptx'
function Test-Made([string]$File) { return [IO.File]::Exists($File) -and (New-Object IO.FileInfo $File).Length -gt 0 }

function Test-Node {
  Test-Tool 30 'node' 'node -v'
  if ($script:Code -eq 0) { Add-Works "node $(Get-Match '^v\d+[\d.]*')" 'node -v' }
  else { Add-Fails 'node(필수. verify_a4p.mjs 가 씀)' 'node -v' '`winget install --id OpenJS.NodeJS.LTS -e`' }
}

# 전역, 없으면 이 폴더의 pptxgenjs 로 표본 덱을 만듦. 되면 Builder 를, 안 되면 까닭을 NodeWhy 에 채움
function Test-Pptxgenjs {
  $sample = Join-Path $PSScriptRoot 'sample-deck.cjs'
  $local = Join-Path (Get-Location).ProviderPath 'node_modules'
  Test-Tool 30 'npm' 'npm root -g'
  $root = Get-Match '^(?:[A-Za-z]:\\|/).*'
  if ($script:Code -ne 0 -and $script:Mode -ne 'none') { Say no "전역 폴더 확인: ``npm root -g`` $(Get-CodeText), 오류: $(Get-Why). 전역의 pptxgenjs 는 확인하지 못함. 다시 볼 명령: ``npm.cmd root -g``"; $root = '' }
  if (-not $root) { $script:NodeWhy += '전역은 확인하지 못함' }
  foreach ($at in @($root, $local | Where-Object { $_ })) {
    Test-Tool 60 'node' "node `"$sample`" `"$deck`" `"$at`""
    if ($script:Code -eq 0 -and (Test-Made $deck)) {
      $script:Builder = Get-Match 'pptxgenjs \d\S*'
      if ($at -eq $local) { Add-Works "$($script:Builder), $(Split-Path $local) 에만 깔려 그 폴더에서 만들 때만 씀. 표본 덱을 만듦" 'node sample-deck.cjs' }
      else { Add-Works "$($script:Builder), 전역. 표본 덱을 만듦" 'node sample-deck.cjs' }
      return
    }
    if ($script:Mode -eq 'none') { $script:NodeWhy = @('node 명령을 찾지 못함'); return }
    if ($script:Code -eq 3) { $script:NodeWhy += "$at 에 없음" }
    else { Add-Fails "pptxgenjs($at)" 'node sample-deck.cjs' '`npm.cmd i -g pptxgenjs@4`'; $script:NodeWhy += "$at 의 것은 표본 덱을 만들지 못함" }
  }
}

# 방금 부른 이름으로 python-pptx 를 쓰지 못하는 까닭을 PyWhy 에 더함. @py 줄은 sample-deck.py 가 냄. low 는 3.9 이상이 없을 때만 적음
function Add-PyWhy([string]$Name) {
  if ($script:Mode -eq 'none') { return }
  $said = [regex]::Match($script:Out, '(?m)^@py (\w+) (\S+) ?(.*)$')
  $who = "$Name(Python $($said.Groups[2].Value))"
  if ($said.Success) {
    switch ($said.Groups[1].Value) {
      'low' { $script:PyWhy.low += "${who}의 판이 3.9 미만" }
      'none' { $script:PyWhy.high += "${who}에 pptx 모듈이 없음" }
      default { $script:PyWhy.high += "${who}에 pptx 모듈은 있으나 표본 덱을 만들지 못함(오류: $($said.Groups[3].Value))" }
    }
  }
  elseif ($script:Code -is [string]) { $script:PyWhy.bad += "$Name 이름의 Python 은 재지 못함($(Get-CodeText))" }
  elseif ($script:At -match '[\\/]WindowsApps[\\/]') { $script:PyWhy.low += "$Name 이름은 Microsoft Store 의 스텁뿐임($($script:At))" }
  else { $script:PyWhy.bad += "$Name 이름의 명령은 있으나 Python 이 돌지 않아 판을 모름($(Get-CodeText), 오류: $(Get-Why))" }
}

# python-pptx. Microsoft Store 의 빈 python 은 실패로 끝나므로 다음 이름을 봄
function Test-Python {
  $script:PyWhy = @{ high = @(); bad = @(); low = @() }
  $sample = Join-Path $PSScriptRoot 'sample-deck.py'
  foreach ($name in 'python', 'python3', 'py') {
    Test-Tool 60 $name "$name `"$sample`" `"$pyDeck`""
    if ($script:Code -eq 0 -and (Test-Made $pyDeck)) {
      $v = Get-Match 'python-pptx \d\S*'
      Add-Works "$v, 표본 덱을 만듦" "$name sample-deck.py"
      if (-not (Test-Made $deck)) { [IO.File]::Copy($pyDeck, $deck, $true) }
      if (-not $script:Builder) { $script:Builder = $v }
      return
    }
    Add-PyWhy $name
  }
  $why = $script:PyWhy.high + $script:PyWhy.bad
  if (-not $script:PyWhy.high) { $why += $script:PyWhy.low }
  $why = if ($why) { $why -join ', ' } else { 'python, python3, py 명령을 찾지 못함' }
  if ($script:Builder) { Say note "python-pptx 는 쓸 수 없음. 까닭: $why. 빌더는 둘 중 하나면 충분해 pptxgenjs 로 만들면 됨. 칠 명령은 없음(깔 필요가 없음)" }
  else { Say no "덱을 만드는 꾸러미: 되는 것을 찾지 못함. pptxgenjs: $($script:NodeWhy -join ', '). python-pptx: $why. 하나면 충분함. 칠 명령: ``npm.cmd i -g pptxgenjs@4``" }
}

function Test-Office {
  $fix = '`winget install --id TheDocumentFoundation.LibreOffice -e --scope user`'
  $onPath = Find-Tool 'soffice' (Get-NewEnv 'Path')
  $where = if (-not $onPath) { '. PATH 에 넣지 않고 이 전체 경로로 부름' }
  $office = @($onPath, "$env:ProgramFiles/LibreOffice/program/soffice.com", "$env:LOCALAPPDATA/Programs/LibreOffice/program/soffice.com" | Where-Object { $_ -and [IO.File]::Exists($_) })[0]
  if (-not $office) { Say no "LibreOffice(선택): 찾지 못함. PDF 와 그림으로 보는 확인만 못 함. 칠 명령: $fix"; return }
  $office = [IO.Path]::GetFullPath($office)
  $script:Mode = 'new'
  Invoke-New 60 'new' "`"$office`" --version"
  if ($script:Code -ne 0) { Add-Fails 'LibreOffice(선택)' "`"$office`" --version" $fix; return }
  $text = "LibreOffice $(Get-Match '\d+(?:\.\d+)+') (``& `"$office`" --version``, 종료 0$where)"
  if (-not (Test-Made $deck)) { Say no "${text}: 판만 확인, PDF 변환 미확인. 바꿔 볼 표본 덱을 만들지 못함. 위의 꾸러미를 깐 뒤 이 확인을 다시 돌림"; return }
  $profileUrl = ([uri](Join-Path $script:NsDir 'profile')).AbsoluteUri
  Invoke-New 120 'new' "`"$office`" `"-env:UserInstallation=$profileUrl`" --headless --convert-to pdf --outdir `"$($script:NsDir)`" `"$deck`""
  if ((Test-Made (Join-Path $script:NsDir 'a.pdf'))) { Say ok "$text. 표본 덱을 PDF 로 바꿈(pdf-ok)" }
  else { Say no "${text}: 판만 확인, PDF 변환 미확인. PDF 가 나오지 않음($(Get-CodeText), 오류: $(Get-Why)). 새 격리 프로필로 바꿔 본 결과임. 직접 볼 명령: (PowerShell 에서) ``& `"$office`" --headless --convert-to pdf <덱.pptx>``"; $script:Tried = $true }
}

# 글을 받아 두고, Write-Result 가 임시 폴더를 지웠는지 본 대로 "알아 둘 것" 의 끝에 넣음. 지우지 않은 폴더를 지웠다고 답한 일이 있음
function Send-Result {
  $console = [Console]::Out
  $all = New-Object IO.StringWriter
  [Console]::SetOut($all)
  try { Write-Result } finally { [Console]::SetOut($console) }
  $gone = if ([IO.Directory]::Exists($script:NsDir)) { "지우지 못함. 남은 경로: $($script:NsDir). 칠 명령: (PowerShell 에서) ``Remove-Item -Recurse -Force -LiteralPath '$($script:NsDir -replace "'", "''")'``" } else { '지움(지운 뒤 없는 것을 봄)' }
  foreach ($line in ($all.ToString().TrimEnd() -split '\r?\n')) {
    if ($line -eq '[보낼 글 끝]') { [Console]::Out.WriteLine("- 이 확인이 쓴 임시 폴더(표본 덱, 격리 프로필): $gone") }
    [Console]::Out.WriteLine($line)
  }
}

Test-Node
Test-Pptxgenjs
Test-Python
Test-Office
if (Test-ScriptBlocked) { Say note '이 PC 의 PowerShell 은 스크립트를 막아 `npm` 이 실행 정책 오류로 끝남. PowerShell 에서는 `npm.cmd` 로 치거나 cmd 에서 침' }
Say note 'LibreOffice 는 선택이다. 없어도 덱을 만들고 verify_a4p.mjs 로 검증할 수 있고, PDF 와 그림으로 보는 확인만 못 한다.'
# Write-Result 가 출력 인코딩을 되돌리므로, 끝줄까지 UTF-8 로 쓰고 여기서 되돌림
$old = $script:NsOldEncoding
$script:NsOldEncoding = New-Object Text.UTF8Encoding $false
Send-Result
# 이 스킬만의 마지막 줄. 변환이 안 되자 명령을 짜서 두 번 더 해 보고, 그때 만든 폴더를 지우지 않고 지웠다고 적은 일이 있어, 지시를 출력의 맨 끝에 둠
if ($script:Tried) { [Console]::Out.WriteLine('[적을 때] PDF 변환은 위에 적은 대로 이미 새 격리 프로필로 해 봤음. 덱을 만들거나 변환 명령을 짜서 다시 해 보지 않고 위의 글로 보고함') }
[Console]::Out.WriteLine('[적을 때] 지웠다는 말은 그 경로를 지운 명령이 종료 0 인 것만 적고, 따로 만든 임시 폴더가 남았으면 그 경로를 적음')
try { [Console]::OutputEncoding = $old } catch { }
