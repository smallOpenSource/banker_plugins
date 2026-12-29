# java, javac, 새 터미널이 받을 JAVA_HOME 을 보고 깔 것이 있는지 판정함. 아무것도 깔거나 바꾸지 않음
# 쓰기: powershell.exe -NoProfile -ExecutionPolicy Bypass -File detect.ps1
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$j = if ((Get-Command java -ErrorAction SilentlyContinue) -and "$(java -version 2>&1)" -match 'version "([\d.]+)') { $Matches[1] }
$c = if ((Get-Command javac -ErrorAction SilentlyContinue) -and "$(javac -version 2>&1)" -match 'javac ([\d.]+)') { $Matches[1] }
$jh = [Environment]::GetEnvironmentVariable('JAVA_HOME', 'User'); if (-not $jh) { $jh = [Environment]::GetEnvironmentVariable('JAVA_HOME', 'Machine') }   # 새 터미널이 받을 값
$h = if ($jh -and (Get-Command "$jh\bin\javac" -ErrorAction SilentlyContinue) -and "$(& "$jh\bin\javac" -version 2>&1)" -match 'javac ([\d.]+)') { $Matches[1] }
$jm, $cm, $hm = $j, $c, $h | ForEach-Object { [int]("$_" -split '\.')[0] }
$s = "java $(if ($j) { "$j ($((Get-Command java).Source))" } else { '없음' }), javac $(if ($c) { "$c ($((Get-Command javac).Source))" } else { '없음' }), JAVA_HOME $(if ($jh) { $jh } else { '미설정' }) (그 안의 javac $(if ($h) { $h } else { '없음' }))"
if ($jm -lt 21 -or $jm -ne $cm) { "판정: 설치 필요 - $s. 21 이상의 java 와 javac 가 같은 메이저로 함께 돌아야 함" }
elseif ($hm -ge 21) { "판정: 이미 있음 - 아무것도 깔지 않음. $s" }
else { "판정: 이미 있음 - JDK 는 깔지 않고 JAVA_HOME 만 맞춤(바꾸는 것은 사용자 환경 변수 JAVA_HOME 하나). $s" }
