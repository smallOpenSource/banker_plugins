#!/usr/bin/env bash
# 런타임, 선행 런타임, 이미 깔린 언어 서버, 프로젝트 언어(지금 폴더)를 보고 이 세션이 할 일을 냄. 아무것도 깔거나 바꾸지 않음
# 쓰기: bash detect.sh   (Windows 는 detect.ps1)
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) exec powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$(dirname "$0")/detect.ps1")" ;;
esac
have() { command -v "$1" >/dev/null 2>&1; }
first() { local v; v=$("$@" 2>/dev/null | head -n 1); echo "${v:-판을 내지 않음(깨졌을 수 있음)}"; }
found() { [ -n "$(find "$@" 2>/dev/null)" ]; }

[ -f /etc/os-release ] && (. /etc/os-release && echo "distro=$ID $VERSION_ID")
uname -m
CLAUDE= CODEX=
if have claude; then CLAUDE=1; echo "runtime: claude(OMC)"; else echo "claude 없음"; fi
if have codex; then CODEX=1; echo "runtime: codex(OMX)"; else echo "codex 없음"; fi

if have npm; then echo "npm=$(first npm -v)"; else echo "npm 없음. vtsls, vscode-langservers-extracted, bash-language-server 를 깔 때만 먼저 setup-node"; fi
if have pipx; then echo "pipx=$(first pipx --version)"; else echo "pipx 없음. ruff, basedpyright, 브리지를 깔 때만 먼저 setup-python"; fi
if have java; then java -version 2>&1 | head -n 1; else echo "java 없음. jdtls, Spring Boot LS 를 깔 때만 먼저 setup-java"; fi

found tsconfig.json package.json -maxdepth 0 && echo "lang: ts"
{ found pyproject.toml setup.py -maxdepth 0 || found . -maxdepth 1 -name '*.py'; } && echo "lang: py"
found . -maxdepth 1 -name '*.sh' && echo "lang: bash"
found pom.xml build.gradle build.gradle.kts -maxdepth 0 && echo "lang: java"
found src/main/resources -maxdepth 1 -name 'application.*' && echo "lang: spring"

Y= N=
add() { if [ "$1" = 0 ]; then Y="$Y${Y:+, }$2"; else N="$N${N:+, }$2"; fi; }
for c in vtsls bash-language-server basedpyright-langserver ruff jdtls codex-lsp-bridge; do have "$c"; add $? "$c"; done
found "$HOME/.local/spring-boot-ls/" -name spring-boot-language-server.jar; add $? "Spring Boot LS"
echo "답에 그대로 옮길 줄: 설치 전에 PATH 에 있던 것: ${Y:-없음}. PATH 에 없던 것: ${N:-없음}(Spring Boot LS 는 ~/.local/spring-boot-ls 를 봄)"

if [ -n "$CLAUDE$CODEX" ]; then
  echo "할 일: 1~5절(2절에서 고른 서버와 거기 필요한 것만)${CODEX:+, 6절과 7-Codex(브리지를 깔고 등록)}${CLAUDE:+, 7-Claude}, 검증까지 이 차례로 모두"
  [ -z "$CODEX" ] || echo "브리지도 이 스킬의 일이라 할지 답에서 묻지 않고 함(도구의 승인 창은 그대로 따름). 사용자가 브리지를 빼라고 직접 말했을 때만 뺌"
else echo "할 일: claude 와 codex 를 PATH 에서 찾지 못함. 지금 이 스킬을 돌리는 런타임의 절을 함"; fi
