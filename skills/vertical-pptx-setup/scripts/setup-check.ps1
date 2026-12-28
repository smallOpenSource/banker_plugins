# 새로 연 터미널에서 vertical-pptx 가 쓰는 것들이 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-check.ps1   (bash, zsh 는 setup-check.sh). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. (Join-Path $PSScriptRoot 'new-shell.ps1')

$script:Builder = ''
$deck = Join-Path $script:NsDir 'a.pptx'
$pyDeck = Join-Path $script:NsDir 'py.pptx'
function Test-Made([string]$File) { return [IO.File]::Exists($File) -and (New-Object IO.FileInfo $File).Length -gt 0 }

function Test-Node {
  Test-Tool 30 'node' 'node -v'
  if ($script:Code -eq 0) { Add-Works "node $(Get-Match '^v\d+[\d.]*')" 'node -v' }
  else { Add-Fails 'node(필수. verify_a4p.mjs 가 씀)' 'node -v' '`winget install --id OpenJS.NodeJS.LTS -e`' }
}

# 전역, 없으면 이 폴더의 pptxgenjs 로 표본 덱을 만듦. 되면 Builder 를 채움
function Test-Pptxgenjs {
  $sample = Join-Path $PSScriptRoot 'sample-deck.cjs'
  $local = Join-Path (Get-Location).ProviderPath 'node_modules'
  Test-Tool 30 'npm' 'npm root -g'
  $root = Get-Match '^(?:[A-Za-z]:\\|/).*'
  if ($script:Code -ne 0 -and $script:Mode -ne 'none') { Say no "전역 폴더 확인: ``npm root -g`` $(Get-CodeText), 오류: $(Get-Why). 전역의 pptxgenjs 는 확인하지 못함. 다시 볼 명령: ``npm.cmd root -g``"; $root = '' }
  foreach ($at in @($root, $local | Where-Object { $_ })) {
    Test-Tool 60 'node' "node `"$sample`" `"$deck`" `"$at`""
    if ($script:Code -eq 0 -and (Test-Made $deck)) {
      $script:Builder = Get-Match 'pptxgenjs \d\S*'
      if ($at -eq $local) { Add-Works "$($script:Builder), $(Split-Path $local) 에만 깔려 그 폴더에서 만들 때만 씀. 표본 덱을 만듦" 'node sample-deck.cjs' }
      else { Add-Works "$($script:Builder), 전역. 표본 덱을 만듦" 'node sample-deck.cjs' }
      return
    }
    if ($script:Code -ne 3 -and $script:Mode -ne 'none') { Add-Fails "pptxgenjs($at)" 'node sample-deck.cjs' '`npm.cmd i -g pptxgenjs@4`' }
  }
}

# python-pptx. Microsoft Store 의 빈 python 은 실패로 끝나므로 다음 이름을 봄
function Test-Python {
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
  }
  if ($script:Builder) { Say note 'python-pptx 는 쓸 수 없음. 빌더는 둘 중 하나면 충분해 pptxgenjs 로 만들면 됨. 칠 명령은 없음(깔 필요가 없음)' }
  else { Say no '덱을 만드는 꾸러미: 되는 것을 찾지 못함(pptxgenjs, python-pptx). 하나면 충분함. 칠 명령: `npm.cmd i -g pptxgenjs@4`' }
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
  else { Say no "${text}: 판만 확인, PDF 변환 미확인. PDF 가 나오지 않음($(Get-CodeText), 오류: $(Get-Why)). 직접 볼 명령: (PowerShell 에서) ``& `"$office`" --headless --convert-to pdf <덱.pptx>``" }
}

Test-Node
Test-Pptxgenjs
Test-Python
Test-Office
if (Test-ScriptBlocked) { Say note '이 PC 의 PowerShell 은 스크립트를 막아 `npm` 이 실행 정책 오류로 끝남. PowerShell 에서는 `npm.cmd` 로 치거나 cmd 에서 침' }
Say note 'LibreOffice 는 선택이다. 없어도 덱을 만들고 verify_a4p.mjs 로 검증할 수 있고, PDF 와 그림으로 보는 확인만 못 한다.'
# 공통 부분이 내지 않는 마지막 줄. 뒤의 물음에 다시 돌리지 않고 앞의 글을 옮긴 일이 있어, 지시를 출력의 맨 끝에 둠. 콘솔 인코딩은 그 뒤에 되돌림
$old = $script:NsOldEncoding
$script:NsOldEncoding = New-Object Text.UTF8Encoding $false
Write-Result
[Console]::Out.WriteLine("[다음 물음] 위의 글은 지금 잰 것임. `"새 터미널에서 되나`" 같은 뒤의 물음에는 이 글을 기억으로 옮기지 말고 같은 명령을 그때 다시 돌려 새 글을 보냄: ``powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`"``")
try { [Console]::OutputEncoding = $old } catch { }
