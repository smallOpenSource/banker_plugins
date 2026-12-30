---
name: audit-security
description: "의존성 CVE(SCA), 코드 정적 분석(SAST), 시크릿 노출을 여러 도구로 교차 검증해 보안을 진단. 코드는 읽기만 함. 'audit-security'/'보안 진단'/'CVE 스캔'/'SCA 스캔'/'SAST 스캔'/'secret 스캔' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# audit-security — CVE / SAST / Secrets read-only 보안 진단 (no-root)

프로젝트 전체(서브앱: backend/frontend/service 등)의 **보안 취약점**을 **코드·빌드 무변경(읽기 전용)**·**no-root(sudo 없음, root 아님)** user-space 도구로 진단.
3축 — **SCA**(의존성 CVE 매칭) + **SAST**(소스 정적 분석) + **Secrets**(자격증명 노출). 멀티툴 **교차검증**으로
consensus는 고신뢰, 단일툴은 needs-review. 산출물은 방안·권고 리포트 + 실 findings 리포트 + 멱등 러너.
`audit-mock`(하드코딩/stub 정적감사)의 **자매 스킬** — audit-mock이 명시 제외한 **자격증명·CVE 영역**을 담당.
답변과 리포트는 한글(기술 토큰·경로·명령은 영문).

## When to use
- "audit-security", "보안 진단", "CVE/취약점 스캔", "SCA·SAST·secret 스캔", "dependency CVE 찾기", "노출된 비밀키 찾기"
- 서브앱들의 의존성·소스·시크릿을 **전수 점검**하고 리포트로 박제할 때
- 의존성 bump 후 **CVE 해소 수를 재스캔으로 확정**할 때
- 이전 세션/에이전트의 "취약점 없음" 주장을 **직접 재검증**할 때

## 불변 원칙
1. **read-only**: 소스·`pom.xml`/`package.json`/`requirements.txt`/CI **일절 무변경**. 도구·러너·결과는 감사 대상 저장소 밖의 작업 폴더(`$RESEARCH_DIR`, 없으면 `mktemp -d` 로 만든 개인 폴더)에 격리. 저장소 안의 폴더(예: `.audit/`)는 쓰지 않는다. 저장소가 그 자리에 링크를 심어 두면 결과 쓰기가 링크 너머 파일을 덮는다. 만든 폴더의 경로는 리포트 Evidence 에 적는다. 다시 돌릴 러너와 결과를 오래 두려면 `RESEARCH_DIR` 로 저장소 밖 폴더를 준다(`/tmp` 는 OS 가 비울 수 있다). 도구는 advisory DB만 조회(소스 미수정).
2. **시크릿 값 비노출**: 리포트·로그에 **secret value 절대 미기입**. `RuleID + file:LINE`만. 값 확인이 필요하면 사용자에게 "해당 file:LINE 직접 확인" 안내(cat/grep로 값 출력 금지). 프로젝트를 훑을 때도 같다. 먼저 파일 이름만 보고, 본문은 Secrets 축을 돌린 뒤 걸리지 않은 파일만 읽는다(Secrets 축이 미커버면 소스 파일만).
3. **local-first + 온라인 교차검증**: advisory DB는 로컬/공개(OSV·deps.dev·trivy-db)를 1차로, 온라인은 recall 보강용 교차검증만. **active-verify 금지** — 시크릿을 **실 엔드포인트에 인증 시도**하는 egress는 금지(도구가 기본으로 하는 검증도 끈다. detect-secrets 는 `--no-verify`. 특히 규제·민감 환경에선 절대 불가).
4. **verify-before-claim**: 모든 finding은 `CVE-ID`/`RuleID` + `file:LINE` 동반. `LINE` 은 도구의 JSON 이나 `-n` 출력에 찍힌 번호를 옮긴다(`cat` 출력에서 눈으로 세지 않는다). "0건 = 안전 보증" **금지**(semgrep CE는 intraprocedural — 함수 경계 taint 미추적; parse 실패 파일 = 미커버). 완료 전 4-field(① 변경 ② Evidence ③ 검증 ④ Unknown), ⏳=0일 때만 "완료".
5. **remediation은 사용자 게이트**: 의존성 version bump(`pom.xml`/`package.json`/`requirements.txt` 편집)·secret rotate는 **기능 리스크 있는 실변경 → 자율 X, 사용자 confirm**. 스캔·재빌드-검증은 자율 OK이나 **버전 편집 자체는 게이트**.

## 1단계 — preflight (설치여부 검사 → 누락분만 설치, 멱등)
**스킬 진입 시 항상 먼저 실행. 무조건 재설치 절대 금지 — 있으면 skip, 없는 것만 설치:**
- 각 도구 `command -v` 검사(semgrep은 아래 블록이 스스로 검사) → **누락분만** 설치: Go 도구는 GitHub release asset 다운로드(`~/.local/bin`), pip 도구는 `pip install --user`, semgrep은 아래 블록(격리 venv).
- 멱등 setup 러너로 감싸면 재진입이 빠름(전부 있으면 network 0). exit 0=준비됨, exit 1=누락 잔존.

#### 네트워크 확인 (내려받기 전)

누락분을 받기 전에 그 원천에 10초 안에 닿는지 본다. 닿지 않으면 받지 않고 "오프라인이라 설치하지 않음(필요한 것: <도구>)" 으로 적는다. 그 도구가 맡은 축은 2단계의 "결과로 읽는 조건" 대로 미커버다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://github.com   # Go 도구(release asset)
# pip 이 읽는 설정 전부(PIP_CONFIG_FILE 포함)를 홈 폴더에서 읽는다. install 절이 global 절보다 앞선다
L=$( (cd ~ && { pip config list || pip3 config list || python3.13 -m pip config list || python3.12 -m pip config list || python3.11 -m pip config list || python3 -m pip config list; }) 2>/dev/null) || echo "pip 설정을 읽지 못함(pip 이 없거나 10 미만). 사내 미러를 쓰면 확인 주소를 그 미러로 바꿔 본다"
I="${PIP_INDEX_URL:-$(printf '%s\n' "$L" | sed -n "s/^install\.index-url='\(.*\)'$/\1/p")}"
I="${I:-$(printf '%s\n' "$L" | sed -n "s/^global\.index-url='\(.*\)'$/\1/p")}"
I=$(printf %s "${I:-https://pypi.org/simple}" | sed -E 's#^([A-Za-z][A-Za-z0-9+.-]*://)[^/]*@#\1#; s#/$##')   # 주소의 사용자 정보는 뗌
printf 'url = "%s"\n' "$I/pip/" | curl --ssl-no-revoke -K - -sSI -o /dev/null --connect-timeout 5 --max-time 10   # pip 도구(pip-audit, detect-secrets), semgrep venv
```

- `curl -sSI` 는 머리만 받는다(본문을 받지 않음). 닿지 못하면 종료 코드가 0 이 아니다(HTTP 상태와 관계없음). 종료 127 은 `curl` 이 없는 것이라 오프라인이 아니다. OS 꾸러미 관리자로 깔고 다시 보거나, 깔 수 없으면 "curl 이 없어 확인하지 못함" 으로 적는다. `curl` 은 `HTTPS_PROXY` 를 따른다. 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 Git Bash curl 도 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 폐지 확인이 실패하면 종료 60 이다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS curl 8.7.1, Rocky 8.10 curl 7.61.1 실측).
- PyPI 는 pip 이 쓰는 색인(`PIP_INDEX_URL`, `pip config list` 의 `install.index-url` 이나 `global.index-url`, 없으면 pypi.org)의 작은 쪽(`<색인>/pip/`)을 본다.
- `pip config get` 은 `PIP_CONFIG_FILE` 로 준 파일을 읽지 않아(pip 25.0 실측) `pip config list` 를 읽는다.
- Rocky 8 의 기본 pip(9.0.3, `pip3`)은 `config` 명령이 없고 `pip` 이름은 없다(Rocky 8.10 실측). 그래서 판 붙은 python(3.13, 3.12, 3.11)의 pip 도 차례로 본다.
- 홈 폴더에서 읽는다. `python3 -m pip` 는 지금 폴더를 import 경로 맨 앞에 두어, 지금 폴더에 있는 남의 저장소의 `pip/` 가 실행될 수 있다.
- bash 블록은 주소를 명령 인자가 아니라 표준 입력의 curl 설정(`-K -`)으로 넘긴다. 명령 인자는 같은 PC 의 다른 사용자가 `ps` 로 볼 수 있어, 경로나 질의에 든 토큰도 거기 싣지 않는다. 사용자 정보(`사용자:토큰@`)는 떼고 묻는다. 닿는지만 보므로 인증은 필요 없다(401 도 닿은 것이다). Windows 에서도 뗀 주소를 쓴다.
- 사내 미러만 열린 망이면 확인 주소를 그 미러로 바꿔 본다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 블록의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.

Go 도구의 release asset 은 새 임시 폴더에 받아 풀고, 정리는 따로 한다(받다 끊긴 파일이 실행 파일 이름으로 남지 않는다). 받는 속도가 초당 1000바이트 밑으로 30초 이어지면 끊는다. https 만 받는다(되돌림 주소도 https 만). 받은 파일의 체크섬은 그 release 의 체크섬 파일과 사람이 견준다(이 블록은 견주지 않는다).

```bash
T=$(mktemp -d) && echo "임시 폴더: $T" && curl -fL --proto '=https' --proto-redir '=https' --connect-timeout 10 --speed-limit 1000 --speed-time 30 -o "$T/<asset>" "https://github.com/<저장소>/releases/download/<판>/<asset>" \
  && tar -xzf "$T/<asset>" -C "$T" && mkdir -p ~/.local/bin && install -m 755 "$T/<실행 파일>" ~/.local/bin/
```
semgrep 은 아래 블록으로 깐다. 도는 semgrep 이 이미 있으면 깔지 않는다. `--only-binary semgrep` 을 빼지 않는다. 맞는 wheel 이 없는 새 판에서 pip 이 sdist 를 골라, 핵심 실행 파일(semgrep-core) 없이 종료 0 으로 끝난다(Rocky 8, Intel macOS 실측).

```bash
V="$HOME/.local/share/banker-semgrep"; T=$(mktemp -d) && echo "임시 폴더: $T"; export SEMGREP_ENABLE_VERSION_CHECK=0
printf '\neval(x)\n' > "$T/probe.py"
echo 'rules: [{id: probe, languages: [python], severity: INFO, message: probe, pattern: "eval(...)"}]' > "$T/probe.yml"
# 핵심 실행 파일까지 도는 semgrep 을 찾음: 네트워크 없이 로컬 규칙으로 2행을 짚어야 함
core() { for S in "$(command -v semgrep)" "$V/bin/semgrep" "$V/Scripts/semgrep.exe"; do
  [ -x "$S" ] && (cd "$T" && "$S" scan --metrics off --json --config probe.yml probe.py 2>err.log | grep -q '"line": *2[,}]') && return 0
done; return 1; }
P=; core || for p in python3.13 python3.12 python3.11 python3.10 python3 python py python3.9; do
  (cd ~ && "$p" -c 'import sys, venv, ensurepip; sys.exit(sys.version_info < (3, 9))') >/dev/null 2>&1 && P=$p && break
done
if core; then echo "판정: semgrep 은 $S ($("$S" --version 2>/dev/null | head -n 1))"
elif [ -z "$P" ]; then echo "판정: SAST 미커버 - venv 를 만들 수 있는 Python 3.9 이상이 없음. setup-python 스킬을 권함"
elif ! (cd ~ && "$P" -m venv --clear "$V" && PY=$(ls "$V/bin/python" "$V/Scripts/python.exe" 2>/dev/null | head -n 1) \
  && "$PY" -m pip install -q --disable-pip-version-check --only-binary semgrep 'semgrep>=1.76'); then
  echo "판정: SAST 미커버 - semgrep 을 깔지 못함. 위의 오류가 No matching distribution found 면 이 기기와 $P 에 맞는 wheel 이 없음"
elif core; then echo "판정: semgrep 은 $S ($("$S" --version 2>/dev/null | head -n 1))"
else echo "판정: SAST 미커버 - semgrep 이 깔렸으나 핵심 실행 파일이 돌지 않음: $(head -n 2 "$T/err.log")"; fi
```

Windows PowerShell(Git Bash 에서는 위 블록):

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8; $env:SEMGREP_ENABLE_VERSION_CHECK = '0'
$V = "$HOME/.local/share/banker-semgrep"; $T = Join-Path ([IO.Path]::GetTempPath()) "semgrep-$([guid]::NewGuid())"
$null = New-Item -ItemType Directory $T; "임시 폴더: $T"; Push-Location $T   # 지금 폴더의 모듈을 불러오지 않게
Set-Content -Encoding ascii "$T/probe.py" '', 'eval(x)'
Set-Content -Encoding ascii "$T/probe.yml" 'rules: [{id: probe, languages: [python], severity: INFO, message: probe, pattern: "eval(...)"}]'
function Find-Semgrep {
  foreach ($s in @((Get-Command semgrep -CommandType Application -ErrorAction SilentlyContinue).Source) + "$V/Scripts/semgrep.exe") {
    if ($s -and (Test-Path $s) -and "$(& $s scan --metrics off --json --config probe.yml probe.py 2>err.log)" -match '"line": *2[,}]') { $s; break }
  }
}
$S = Find-Semgrep; $why = ''
if (-not $S) {
  $P = 'py', 'python', 'python3' | Where-Object { (Get-Command $_ -ErrorAction SilentlyContinue) -and $(
    $null = & $_ -c 'import sys, venv, ensurepip; sys.exit(sys.version_info < (3, 9))' 2>&1; $LASTEXITCODE -eq 0) } | Select-Object -First 1
  if (-not $P) { $why = 'venv 를 만들 수 있는 Python 3.9 이상이 없음. setup-python 스킬을 권함' }
  else {
    & $P -m venv --clear $V
    if ($LASTEXITCODE -eq 0) { & "$V/Scripts/python.exe" -m pip install -q --disable-pip-version-check --only-binary semgrep 'semgrep>=1.76' }
    if ($LASTEXITCODE -ne 0) { $why = "semgrep 을 깔지 못함. 위의 오류가 No matching distribution found 면 이 기기와 $P 에 맞는 wheel 이 없음" }
    elseif (-not ($S = Find-Semgrep)) { $why = "semgrep 이 깔렸으나 핵심 실행 파일이 돌지 않음: $(Get-Content "$T/err.log" -TotalCount 2)" }
  }
}
Pop-Location
if ($S) { "판정: semgrep 은 $S ($(& $S --version 2>$null | Select-Object -First 1))" } else { "판정: SAST 미커버 - $why" }
```

`판정: SAST 미커버` 면 그 줄을 리포트 Unknown 에 그대로 옮긴다. 다른 판이나 sdist 로 다시 깔지 않는다.

찍힌 임시 폴더는 결과를 본 뒤(실패했어도) 따로 지운다: `rm -rf "<찍힌 경로>"`(PowerShell 은 `Remove-Item -Recurse -Force "<찍힌 경로>"`). 설치와 한 명령에 묶으면 `codex exec` 가 전체를 거절한다. 지우기가 거절되면 설치는 그대로 두고 그 경로만 보고한다. 남긴 폴더는 화면에 찍힌 경로만 적고, 찍히지 않았으면 자리를 짐작하지 않고 모른다고 적는다.

### 도구 (예시 조합 — 검증된 stack, 대상 박스에 맞게)
| 도구 | 위치 | 설치 방식 |
|---|---|---|
| **osv-scanner** | `~/.local/bin` | release `…_linux_amd64`(Go static) |
| **trivy** | `~/.local/bin` | release `…tar.gz`(Go static) |
| **grype** | `~/.local/bin` | release `…tar.gz`(Go static) |
| **gitleaks** | `~/.local/bin` | release `…tar.gz`(Go static) |
| **pip-audit** | pip --user | `pip install --user`(→ `~/.local/bin`) |
| **detect-secrets** | pip --user | `pip install --user` |
| **semgrep** | 위 블록의 `판정:` 줄에 찍힌 경로 | 위 블록 |

- ⚠️ **오래된 glibc 환경**(예: RHEL8 glibc 2.28): Go 정적 바이너리(osv/trivy/grype/gitleaks)는 glibc 무관해 `~/.local/bin`에 두면 그대로 동작. ast-grep CLI는 glibc 2.29+ 요구로 실패할 수 있음. semgrep 의 새 wheel 은 더 새 glibc 를 요구하므로, 위 블록처럼 pip 이 그 기기에서 도는 가장 새 판을 고르게 한다.
- ⚠️ **`set -u` 주의**: 일부 쉘 init이 `$ZSH_VERSION` 등 unbound 변수를 참조해 `set -u`가 command-substitution 서브셸을 깨뜨릴 수 있음(다운로드 URL이 빈 문자열이 됨). 러너는 `set -o pipefail`만 권장.
- ⚠️ **exit code 1 = 정상**(스캔 한정): osv/grype/gitleaks/npm audit는 "findings present"를 rc=1로 반환 — 에러 아님. (단 setup 러너의 exit 1은 "도구 미설치 잔존"으로 다름.) 그래도 결과로 읽기 전에 아래 "결과로 읽는 조건" 을 먼저 본다. 네트워크가 없으면 npm audit 도 rc 1 이지만 본문은 오류뿐이다.

## 2단계 — 스캔 (멱등, 전 서브앱)
도구는 소스/`pom.xml`/`package.json`/CI 무변경. 3 카테고리:

⚠️ 도구는 작업 폴더에서(`cd "$OUT"`) 돌리고 저장소는 절대 경로로 준다. npm audit 만 예외다. 저장소 안에서 돌리면 저장소의 코드가 실행된다. pip-audit 는 저장소의 `pip/` 를 불러 실행한다(2.10.1 실측). macOS 와 Windows 의 detect-secrets 는 저장소의 `multiprocessing.py` 를 불러 실행한다(두 OS 의 프로세스 띄우기 방식을 Linux 에서 켜고 실측). trivy 는 저장소의 `trivy.yaml` 이 가리키는 WASM 모듈을 불러온다.

### SCA (의존성 CVE) — 도구 역할 분담
| 도구 | 명령(예) | 커버 | 비고 |
|---|---|---|---|
| **osv-scanner** | `scan source -r $ROOT --no-call-analysis=go --format json` | 전 서브앱(.gitignore 존중) | **주력** — OSV(`api.osv.dev`) 조회, max recall. `pom.xml` 의 전이 의존성은 deps.dev 에서 푼다. Go 호출 분석은 `go` 로 저장소를 컴파일하므로 끔 |
| **trivy** | `fs --scanners vuln --skip-dirs node_modules,target,.git --disable-telemetry --skip-version-check` | lockfile/manifest | osv와 **교차합의** |
| **grype** | `dir:$ROOT --exclude …` | (설치패키지/컨테이너용) | ⚠️ **소스 dir scan은 0건 가능** — lockfile 부적합. osv+trivy로 대체 |
| **npm audit** | `(cd <frontend> && npm audit --json)` | `package-lock.json` | npm registry advisory. 지적은 `vulnerabilities.<이름>.via[].url` 의 GHSA 로 읽음. 먼저 아래 `.npmrc` 확인 |
| **pip-audit** | `--no-deps --disable-pip -f json -r $ROOT/<requirements>.txt` | PyPI(`-s osv` 면 OSV) | 판이 `==` 로 고정된 파일만 → 나머지 Python은 osv로 커버 |

#### 저장소의 코드와 설정
사용자가 그 저장소를 믿는다고 직접 말했을 때만 아래 두 도구의 막음을 푼다. 믿는지 먼저 묻지는 않는다.
- pip-audit: 두 플래그를 함께 주어야 pip 로 의존성을 풀지 않는다. `--no-deps` 만 주면 `pip install -r` 처럼 꾸러미의 `setup.py` 가 실행된다(2.10.1 실측).
  - 판이 고정되지 않은 줄이 있으면 본문 없이 종료 1 이다. 플래그를 빼고 다시 돌리지 않는다. "미커버: pip-audit(판이 고정되지 않음)" 으로 적고 osv-scanner 결과로 간다.
  - 파일 안의 `-r <다른 파일>` 은 알리지 않고 건너뛴다. 그 파일도 `-r` 로 함께 준다.
  - 돌렸어도 전이 의존성은 보지 않았다고 Unknown 에 적는다.
- npm audit: `.npmrc` 의 `${이름}` 은 사용자의 환경 변수 값으로 바뀌어, 그 파일이 정한 registry 로 나간다(npm 11.8.0 실측). 아래 명령이 파일을 찍으면 npm audit 를 돌리지 않고 미커버로 적는다(저장소가 아니면 `--untracked --no-exclude-standard` 대신 `--no-index`).
```
git -C "$ROOT" grep --untracked --no-exclude-standard -lF '${' -- '*.npmrc'
```
- 결과를 줄이는 저장소 설정(`.gitleaks.toml`, `.gitleaksignore`, `osv-scanner.toml`, `.semgrepignore`, 소스의 `gitleaks:allow`, `nosem`, `pragma: allowlist secret`)이 있으면 무시하지 말고 한계에 적는다. `.trivyignore` 와 `.grype.yaml` 은 작업 폴더에서 돌리면 적용되지 않는다.

#### 바깥으로 나가는 것 (공식 문서와 소스로 확인)
사내 꾸러미 이름이나 경로도 나가면 안 되는 곳이면 아래 "오프라인에서 돌리는 길" 로 돌린다.
- osv-scanner: 꾸러미 이름과 판, 커밋 해시. `vendor`, `libs` 같은 폴더에 C/C++ 소스가 있으면 그 폴더 이름과 파일의 경로, MD5 도 나간다. `pom.xml` 의 의존성은 deps.dev 에 묻는다.
- npm audit 는 npm 레지스트리(저장소의 `.npmrc` 가 정했으면 그곳)에, pip-audit 는 PyPI 에 꾸러미 이름과 판을 보낸다.
- trivy: `pom.xml` 이 있으면 Maven Central 과 그 파일이 적은 저장소에 묻는다. 사용 통계와 판 확인은 위 표의 두 플래그로 끈다(0.63 부터 있음).
- grype: 켤 때 새 판을 확인한다. `GRYPE_CHECK_FOR_APP_UPDATE=false` 로 끈다.
- semgrep: `p/` 규칙 묶음의 이름을 요청한다. 사용 통계와 판 확인은 아래 명령의 두 플래그로 끈다.

#### 결과로 읽는 조건 (네트워크 없음과 0건을 가른다)
SCA 도구는 advisory DB 나 레지스트리를 네트워크에서 받는다. 네트워크가 없으면 결과 JSON 을 그대로 셀 때 0건이 된다.
실측(osv-scanner 2.4.0, 네트워크 없음):
- 오프라인 `npm audit --json` 은 rc 1 이고, 본문은 `message` 와 `error` 뿐이다.
- `osv-scanner scan source` 는 20초 뒤 rc 127 이고, stdout 이 빈다.
- `--offline-vulnerabilities` 에 로컬 DB 가 없으면 rc 127 과 `{"results": []}` 이다.
- 로컬 DB 가 비어 있으면 rc 0 과 `{"results": []}` 다. 문제없음과 모양이 같다.
- 패키지 소스가 없으면 rc 128 이다. 네트워크가 아니라 대상이 없는 것이다.

도구마다 stdout 은 `$OUT/<도구>.json`, stderr 는 `$OUT/<도구>.err` 로 따로 남기고, 바로 뒤에 종료 코드를 `$OUT/<도구>.rc` 로 남긴다(bash `echo $? > "$OUT/<도구>.rc"`, PowerShell `$LASTEXITCODE | Set-Content "$OUT/<도구>.rc"`). `OUT` 은 1번 규칙의 작업 폴더다(`OUT="${RESEARCH_DIR:-$(mktemp -d)}"; mkdir -p "$OUT"`). 비어 있으면 `/<도구>.json` 에 쓰게 되므로 먼저 정한다. 아래 조건은 이 셋으로 본다. 조건을 모두 채워야 결과로 읽는다.

| 도구 | 결과로 읽는 조건 | 실측 |
|---|---|---|
| npm audit | 종료 코드 0 이나 1. 본문이 JSON 이고 `error` 키가 없음. `metadata.dependencies.total` 이 0 보다 큼 | 실측 |
| osv-scanner | 종료 코드 0 이나 1. 본문이 JSON. stderr 의 `Scanned <파일> file and found <N> package` 의 N 합이 0 보다 큼 | 실측 |
| osv-scanner 오프라인 DB | 위 조건에 더해, stderr 의 `Loaded <생태계> local db from <경로>` 가 가리키는 파일이 항목을 1개 이상 가짐 | 실측 |
| trivy | 종료 코드 0. 본문이 JSON 이고 `Results` 가 1개 이상 | 미실측 |
| grype | 종료 코드 0 이나 1. 본문이 JSON 이고 `matches` 키가 있음. stderr 에 DB 오류가 없음 | 미실측 |
| semgrep | 종료 코드 0 이나 1. 본문이 JSON 이고 `paths.scanned` 가 1개 이상. `errors` 에 규칙 내려받기 실패가 없음 | 미실측 |
| pip-audit | 종료 코드 0 이나 1. 본문이 JSON 이고 `dependencies` 에 `skip_reason` 이 없는 항목이 1개 이상. `skip_reason` 이 있는 항목은 미커버로 적음 | 실측 |

- 조건을 하나라도 못 채운 도구는 0건으로 세지 않는다. 리포트 Unknown 에 "미커버(네트워크 없음 또는 대상 없음): <도구>, 종료 <코드>, <stderr 첫 줄>" 로 적는다.
- 이유를 짐작해 하나로 정하지 않는다. osv-scanner 의 128 은 패키지 소스 없음이고, npm audit 의 `ENOLOCK` 은 잠금 파일 없음이다.
- 미실측 행은 이 머신에 도구가 없어 출력 모양을 재지 못한 조건이다. 실제 출력이 조건과 달라 판단이 서지 않으면 미커버로 적는다.
- 오프라인 DB 로 돌렸으면 DB 의 기준일(파일 수정 시각)을 Evidence 에 적는다. 그 뒤에 나온 advisory 는 Unknown 에 미커버로 적는다.
- 한 축의 도구가 모두 미커버면 그 축 전체를 미커버로 적는다.
- Secrets 축은 아래 명령대로 돌리면 로컬이라 네트워크와 관계없다.
- 오프라인에서 돌리는 길: osv-scanner `--offline-vulnerabilities`(미리 받은 DB), trivy `--skip-db-update --offline-scan`(DB 사본), grype `GRYPE_DB_AUTO_UPDATE=false`(가져온 DB), semgrep 은 로컬 규칙 파일(`--config <파일>`). 판마다 이름이 다를 수 있어 `--help` 로 확인한다.

### SAST (소스 정적) — semgrep CE
```
<찍힌 semgrep 경로> scan --config p/security-audit --config p/owasp-top-ten \
  --config p/java --config p/python --config p/typescript --config p/javascript \
  --metrics off --disable-version-check --json  <소스 경로들>
```
⚠️ CE = **intraprocedural**(함수 간 taint 미추적), parse 실패 파일은 미커버 → "1건만 나옴 = 안전" 결론 금지.

semgrep 이 미커버라 소스를 직접 읽을 때도 줄 번호가 찍히는 명령으로 읽는다(저장소가 아니면 `--untracked` 대신 `--no-index`. 시크릿이 걸린 파일은 경로에서 뺀다):
```
git -C "$ROOT" grep --untracked -nE -C 3 '(exec|execSync|spawn|eval|system|popen|query|execute|loads|readObject)\(|ProcessBuilder|innerHTML|dangerouslySetInnerHTML|shell=True' -- <소스 경로들>
git -C "$ROOT" grep --untracked -n '^' -- <더 읽을 파일>
```

### Secrets — 완전 로컬, egress 0
- regex + Shannon 엔트로피. 전체 히스토리와 작업 트리를 따로 돌린다.
  - `gitleaks git "$ROOT" --redact --report-format json --report-path "$OUT/gitleaks-git.json"`
  - `gitleaks dir "$ROOT" --redact --report-format json --report-path "$OUT/gitleaks-dir.json"` (경로는 하나만 준다. 둘을 주면 둘 다 무시하고 지금 폴더를 본다. 8.30.1 실측)
  - ⚠️ `--redact` 를 빼면 결과의 `Secret` 과 `Match` 에 키가 평문으로 남는다(8.30.1 실측). 다시 돌리는 러너에도 넣는다. 넣어도 커밋 글(`Message`)에 든 키는 남는다.
- `(cd "$OUT" && detect-secrets -C $ROOT scan --no-verify)` (git-tracked, 플러그인 기반) — 교차검증용
  - ⚠️ `--no-verify` 를 빼면 찾은 키를 그 서비스(예: `api.stripe.com`)에 보내 인증해 보고, 실패한 키는 결과에서 지운다(1.5.0 실측). 다시 돌리는 러너에도 넣는다.
  - 이 플래그를 모르는 옛 판은 검사하지 않고 종료 2 로 끝난다. 플래그를 빼고 다시 돌리지 않는다. 리포트 Unknown 에 "미커버: detect-secrets(이 판에 `--no-verify` 없음)" 로 적는다.

### 결과 폴더에 키가 남았는지 확인
`git log -p` 나 소스를 직접 읽은 출력은 파일로 남기지 않는다. 러너, 리포트 차례로 다 쓴 뒤, 마지막 답 바로 앞에 돌린다(값은 찍지 않음. `<스킬 폴더>` 는 이 SKILL.md 가 있는 폴더의 절대 경로. 리포트를 만들지 않는 요청이면 리포트 파일 대신 `--no-report`):
```
node "<스킬 폴더>/scripts/key-leftovers.mjs" "$ROOT" "$OUT" "<리포트 파일>"
```
- "마지막 답에 아래 줄을 그대로 옮김" 밑의 줄을 `판정` 까지 모두 마지막 답에 글자 그대로 옮긴다. "통과", "키를 기록하지 않았다" 류로 바꿔 쓰지 않는다. 리포트에는 적지 않는다(리포트까지 본 뒤에 나오는 줄이다).
- `아직 끝나지 않음` 이 나오면(종료 3) 판정이 아니다. 찍힌 명령을 리포트를 쓴 뒤 돌린다.
- `키가 남은 파일` 이 있으면 `--redact` 를 빠뜨린 결과는 다시 돌려 덮고 한 번 더 확인한다. 그래도 남으면 파일 이름과 함께 "키가 평문으로 있으니 공유하지 말 것" 이라고 마지막 답에 적는다.
- node 가 없으면 "키가 남았는지 재지 못함" 으로 적는다.

## 교차검증 매트릭스 (consensus logic)
- 심각도와 따로, 지적마다 **찾은 도구**를 센다. 같은 지적(같은 CVE 와 패키지, 같은 `file:LINE`)을 결과 JSON 에 낸 도구만 세고, 소스를 직접 읽어 확인한 것과 그 도구의 JSON 에서 ID 를 읽지 않은 것은 세지 않는다.
- **2+ 도구 합의** → 고신뢰(`confirmed`).
- **단일 도구** → 심각도가 HIGH 여도 `needs-review`(예: pip-audit 실패 시 Python은 osv 단독 → needs-review 명시).
- 집계는 transcript trust 금지 — 결과 `*.json`을 **jq로 직접** 카운트(CVE-ID·패키지·심각도). semgrep `lines`가 "requires login"으로 가려지면 file 직접 read 보강(시크릿 지적은 제외).
- CVE 와 GHSA 의 짝은 도구 JSON 의 같은 항목에서만 읽는다(osv-scanner 는 `results[].packages[].vulnerabilities[]` 한 항목의 `id` 와 `aliases`). 나열 순서나 기억으로 짝짓지 않는다. 짝을 읽지 못했으면 한쪽만 적는다.

## Secret triage — **git-tracked vs gitignored가 심각도를 가른다** (핵심)
gitleaks/detect-secrets raw finding은 **노출 여부 미판정**. 각 경로에 대해:
```bash
git ls-files --error-unmatch <path>   # exit 0 = 커밋됨(repo 노출, 위험 높음)
git check-ignore <path>               # exit 0 = gitignored(로컬 전용, repo 노출 아님)
```
- **커밋됨(tracked)** = repo 히스토리 노출 → 실 키면 rotate 대상(위험 높음).
- **gitignored 로컬** = privkey.pem/.env 등 dev box 파일 — **repo 노출 아님**, 파일권한 이슈만(위험 낮음). "secret 누출"로 과대경보 금지.

## 제약 보존 — 재경보 / 과대경보 금지
- **알려진·의도적 설정**(예: 의도적 CORS `*` / allow-hosts `0.0.0.0`)은 프로젝트의 수용 결정 — 결함으로 flag 금지.
- **기인지·수용된 노출**(예: 개인+비공개 repo의 인지된 PAT) = finding 목록엔 두되 "신규 위협"으로 재경보 X.
- **테스트 픽스처 secret**(JWT 샘플 등) = 실 키 여부 사용자 판단. placeholder(`default="dummy"` 등)는 위험 낮음.

## 산출물 / 리포트 컨벤션
- **방안·권고** 리포트: no-root 스택, 현 갭, 설치/실행 플랜, local-first 정책.
- **실 findings** 리포트(point-in-time): TL;DR 지적 표 → 🔴 CRITICAL/HIGH(CVE-ID+pkg+버전) → 🟡 MEDIUM 이하 → 🟢 정상/수용 → 🔑 secret 트리아지(커밋/로컬/FP) → 교차검증 매트릭스 → remediation 우선순위 → 한계/Unknown.
- 지적 표는 리포트와 마지막 답에 같은 칸으로 쓴다. `needs-review` 행이 하나라도 있으면 "모두 합의" 류의 문장을 쓰지 않는다.

  | 심각도 | 지적(CVE-ID/RuleID) | 위치 | 찾은 도구 | 판정 |
  |---|---|---|---|---|
  | HIGH | <RuleID> | `file:LINE` | semgrep | `needs-review` |
- 축(SCA, SAST, Secrets)마다 본 범위를 적는다(예: semgrep `src/`, 파일 <N>개). 일부만 봤으면 "전체를 점검" 이라고 쓰지 않는다.
- 마지막 답에는 위 확인이 찍은 `판정` 줄을 넣는다.
- 도구의 판은 이 세션에서 `--version` 으로 찍은 값만 적는다.

## 함정 (학습됨 — 반드시 확인)
- **pip-audit ephemeral venv 실패**(pip 로 푸는 꼴에서만): 특정 패키지 "from versions: none"(env 한정) → Python SCA는 **osv-scanner가 requirements.txt 직접 파싱**으로 커버. pip-audit 결과 없음 ≠ Python 무취약.
- **grype 0건**: node_modules/target 제외하면 카탈로그 0(grype는 설치패키지/컨테이너용, 소스 lockfile 부적합). osv+trivy로 충분 — grype 0을 "취약점 없음"으로 오독 금지.
- **mvn 은 돌리지 않음**: `dependency:tree` 도 저장소의 `.mvn/extensions.xml` 과 `pom.xml` 이 정한 코드를 실행한다. 전이의존성은 osv가 해소.
- **semgrep CE 한계**: intraprocedural + parse 실패 파일 미커버. "1 finding = 안전" 아님.
- **Go vs Python 바이너리**: Go 정적(osv/trivy/grype/gitleaks)은 오래된 glibc OK. ast-grep CLI는 `GLIBC_2.29 not found`로 불가할 수 있음 → 그 경우 ast-grep MCP만.
- **exit 1 ≠ error**, **`set -u` 깨짐**(위 preflight ⚠️).

## 원칙
verify-before-claim · Unknown 정직 표기 · remediation은 사용자 게이트.
