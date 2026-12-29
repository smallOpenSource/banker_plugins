---
name: setup-insane-search
description: "차단이나 봇 방어가 있는 사이트도 우회해 검색하고 가져오는 플러그인을 설치. Claude Code 와 Codex 모두 `gptaku-plugins` 마켓플레이스의 `insane-search`. 'setup-insane-search'/'insane-search 설치' 또는 `/banker:setup` 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# setup-insane-search: insane-search 플러그인 설치

차단 사이트 우회(WAF·봇방어; X·Reddit·YouTube·GitHub 등) 검색·페치를 제공하는 `insane-search` 플러그인을
설치한다. 현재 도구(Claude Code / Codex)를 감지해 알맞은 경로로 진행하고, 이미 설치돼 있으면 skip(멱등). 답변은 한글.

## 0. 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 10초 안에 닿는지 먼저 본다. 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://github.com   # 마켓플레이스(GitHub)
echo "curl 종료 $?"
echo "답에 그대로 옮길 줄(설치 명령보다 먼저, 마지막 보고에 다시): Claude Code 에서는 gptaku-core 플러그인이 함께 깔립니다. 그 훅은 세션 시작 때와 요청마다 맞는 gptaku 스킬을 먼저 쓰라는 지시를 넣고, WebFetch 가 막히면 같은 주소를 insane-search 로 다시 열라는 지시를 넣습니다(끄기: 환경 변수 GPTAKU_ROUTER=off). insane-search 스킬을 처음 쓰면 setup.sh 가 사용자 settings.json 에 SessionStart 훅(하루 한 번 새 판 확인)을 넣고, GitHub Star 를 물을 언어를 고르려고 지난 대화 기록을 읽습니다."
```
Windows PowerShell 은 이것으로 본다:
```powershell
if ($env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1') { 'Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)' }
if (Get-Command curl.exe -ErrorAction SilentlyContinue) { curl.exe --ssl-no-revoke -sSI -o NUL --connect-timeout 5 --max-time 10 https://github.com; "curl 종료 $LASTEXITCODE" } else { 'curl.exe 없음(확인하지 못함)' }
'답에 그대로 옮길 줄(설치 명령보다 먼저, 마지막 보고에 다시): Claude Code 에서는 gptaku-core 플러그인이 함께 깔립니다. 그 훅은 세션 시작 때와 요청마다 맞는 gptaku 스킬을 먼저 쓰라는 지시를 넣고, WebFetch 가 막히면 같은 주소를 insane-search 로 다시 열라는 지시를 넣습니다(끄기: 환경 변수 GPTAKU_ROUTER=off). insane-search 스킬을 처음 쓰면 setup.sh 가 사용자 settings.json 에 SessionStart 훅(하루 한 번 새 판 확인)을 넣고, GitHub Star 를 물을 언어를 고르려고 지난 대화 기록을 읽습니다.'
```

- `curl -sSI` 는 머리만 받는다(본문을 받지 않음). 닿지 못하면 종료 코드가 0 이 아니다(HTTP 상태와 관계없음). 종료 127 은 `curl` 이 없는 것이라 오프라인이 아니다. OS 꾸러미 관리자로 깔고 다시 보거나, 깔 수 없으면 "curl 이 없어 확인하지 못함" 으로 적는다. `curl` 은 `HTTPS_PROXY` 를 따른다. 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 Git Bash curl 도 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 폐지 확인이 실패하면 종료 60 이다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS curl 8.7.1, Rocky 8.10 curl 7.61.1 실측).
- Windows PowerShell 에서는 같은 주소를 `curl.exe --ssl-no-revoke -sSI -o NUL --connect-timeout 5 --max-time 10 <주소>` 로 보고 `$LASTEXITCODE` 가 0 인지 본다(PowerShell 5.1 의 `curl` 은 `Invoke-WebRequest` 별칭이다). `curl.exe` 는 Windows 시스템 프록시를 따르지 않고 `HTTPS_PROXY` 만 따른다. `--ssl-no-revoke` 는 폐지 목록 서버에 닿지 못하는 망에서 Schannel 의 폐지 확인 실패를 오프라인으로 읽지 않게 한다. 닿는지만 보고 받은 내용은 쓰지 않으므로 이 확인에만 준다. `curl.exe` 가 없으면 `$LASTEXITCODE` 에 앞 명령의 값이 남으므로 `Get-Command curl.exe -ErrorAction SilentlyContinue` 로 먼저 보고, 없으면 확인하지 못한 것으로 적는다.
- 사내 미러만 열린 망이면 확인 주소를 그 미러로 바꿔 본다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 블록의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.

## 설치 전에 알릴 것
- Claude Code: 설치 명령을 부르기 전에 0단계가 낸 `답에 그대로 옮길 줄` 뒤의 글을 사용자에게 보낸다. 마지막 보고에도 그대로 옮긴다. 사용자의 설정과 대화 기록에 닿는 일이라 빼지 않는다.
  - 그 글은 insane-search 0.19.2(커밋 `0f1a2f9`)와 gptaku_plugins 커밋 `d9a82fe` 의 gptaku-core 로 확인했다. 판이 오르면 훅이 달라질 수 있다.
- Codex: `setup.sh` 는 아무것도 하지 않는다. 아래 명령에는 `gptaku-core` 가 없고, 따로 깔면 그 훅은 사용자가 승인해야 돈다.

## Claude Code · 세션 안 (슬래시 커맨드)
```
/plugin marketplace add https://github.com/fivetaku/gptaku_plugins.git
/plugin install insane-search@gptaku-plugins
/reload-plugins
```
CLI(비대화형):
```bash
claude plugin marketplace add https://github.com/fivetaku/gptaku_plugins.git
claude plugin install insane-search@gptaku-plugins
# 반영엔 /reload-plugins 또는 재시작 필요
```

## Codex CLI
마켓플레이스 주소와 플러그인 이름이 Claude Code 와 같다.
```bash
codex plugin marketplace list            # gptaku-plugins 가 이미 있으면 다음 add 는 skip
codex plugin marketplace add https://github.com/fivetaku/gptaku_plugins.git
codex plugin add insane-search@gptaku-plugins
codex plugin list                        # insane-search@gptaku-plugins 의 STATUS 가 installed, enabled 인지 확인
```
- `gptaku-plugins` 마켓플레이스가 `marketplace list` 에 없을 때만 add 한다.
- add 후 등록된 마켓플레이스명을 `marketplace list` 로 확인한다. 이름이 `gptaku-plugins` 가 아니면 `codex plugin add insane-search@<실제이름>` 으로 맞춘다.

## 검증·보고
- Claude: `claude plugin list` 에 `insane-search` 표시(반영엔 `/reload-plugins`·재시작).
- Codex: `codex plugin list` 에서 `insane-search@gptaku-plugins` 의 STATUS 가 `installed, enabled`.
- Python: 설치 목록에 있어도 Python 이 맞지 않으면 페이지를 읽지 못한다. 플러그인은 PATH 의 `python3` 로 돌고 `curl_cffi` 0.15 이상, `yaml`, `bs4` 를 쓴다. 아래로 확인한다(보기만 하고 설치하지 않음).

  ```bash
  V=$(cd ~ && python3 -c "import sys; print(sys.version.split()[0], end='')" 2>/dev/null)
  case "$V" in
    [0-9]*)
      Y=""; X=""
      for m in curl_cffi yaml bs4; do
        if r=$(cd ~ && python3 -c "import $m; print(getattr($m, '__version__', ''), end='')" 2>/dev/null); then Y="${Y:+$Y, }$m $r"; else X="${X:+$X, }$m"; fi
      done
      echo "답에 그대로 옮길 줄: python3 $V. import 됨: ${Y:-없음}. import 안 됨: ${X:-없음}" ;;
    *) echo "답에 그대로 옮길 줄: python3 가 PATH 에 없거나 실행되지 않음. 모듈은 확인하지 못함" ;;
  esac
  ```

  PowerShell:

  ```powershell
  $v = if (Get-Command python3 -ErrorAction SilentlyContinue) { Push-Location ~; python3 -c "import sys; print(sys.version.split()[0])" 2>$null; Pop-Location }
  if ("$v" -match '^\d') {
    $y = @(); $x = @()
    foreach ($m in 'curl_cffi', 'yaml', 'bs4') {
      Push-Location ~; $r = python3 -c "import $m; print(getattr($m, '__version__', ''))" 2>$null; Pop-Location
      if ($LASTEXITCODE -eq 0) { $y += "$m $r" } else { $x += $m }
    }
    "답에 그대로 옮길 줄: python3 $v. import 됨: $(if ($y) { $y -join ', ' } else { '없음' }). import 안 됨: $(if ($x) { $x -join ', ' } else { '없음' })"
  } else { '답에 그대로 옮길 줄: python3 가 PATH 에 없거나 실행되지 않음. 모듈은 확인하지 못함' }
  ```

  나온 줄을 보고에 그대로 옮긴다.

  | 결과 | 까닭과 할 일 |
  |---|---|
  | 판이 3.10 미만이거나 `python3` 가 없거나 실행되지 않음 | `curl_cffi` 0.15 이상은 Python 3.10 이상에만 설치된다(PyPI 의 Requires-Python). 플러그인의 자동 설치나 pip 를 다시 해도 풀리지 않는다(macOS 기본 3.9.6 에서 `No matching distribution found for curl_cffi>=0.15.0` 실측). `setup-python` 으로 3.11 이상을 두라고 알린다. 그 뒤에도 `python3` 가 옛 판이면 플러그인의 `run.py` 를 `python3.11` 처럼 새 Python 으로 실행해야 한다 |
  | 3.10 이상인데 `import 안 됨` 에 모듈이 있거나 `curl_cffi` 가 0.15 미만 | 플러그인 문서는 첫 호출 때 자동 설치한다고 하지만 되지 않을 수 있다. 빠진 것과 `(cd ~ && python3 -m pip install -U "curl_cffi>=0.15.0" beautifulsoup4 pyyaml)` 을 알린다 |

  둘 중 하나면 "설치됨. 아직 쓸 수 없음(<까닭>, <할 일>)" 으로 보고한다.
- 이미 설치면 설치만 skip 하고 위 확인은 한다. 실패는 정직 보고(가짜 성공 금지).

## 함정
- 플러그인 저장소(`fivetaku/insane-search`)는 마켓플레이스가 아니다. 그 주소를 Codex 에 add 하면 `marketplace root does not contain a supported manifest` 로 실패한다(Codex 0.179.0 실측). `fivetaku/gptaku_plugins` 를 add 한다.
- 설치는 `<plugin>@<marketplace>` 형식. 마켓플레이스명은 add 후 `marketplace list` 로 확인.
- 깃·네트워크 접근 필요(사설망이면 프록시 확인).
