#!/usr/bin/env bash
# docs-setup 의 설치를 Linux, macOS 에서 함: python 환경, python-pptx, pymupdf, java, graphviz, plantuml.jar, 래퍼, PATH.
# 쓰기: bash unix-setup.sh [--python <인터프리터>]
# - 없는 것만 하고, 다시 돌리면 남은 것만 함. 친 설치 명령마다 종료 코드와, 실패하면 오류의 마지막 줄을 적어 끝에 보고할 줄로 냄
# - 비밀번호를 묻지 않음. 권한이 없으면 사용자가 칠 명령을 냄
# 종료 코드: 0 다 됨(graphviz 는 없어도 됨), 1 끝의 확인에서 안 되는 것이 있음, 2 인자가 틀렸거나 Windows
HERE=$(cd "$(dirname "$0")" && pwd)
VENV=$HOME/.venvs/banker-docs
JAR=$HOME/bin/plantuml.jar
WRAP=$HOME/bin/plantuml
JAR_URL=https://github.com/plantuml/plantuml/releases/latest/download/plantuml.jar
REPORT= NET= WHY= OUT= BAD=0 DOT_HOW= JAVA_HOW= APT_READY=no
export PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_NO_INPUT=1 DEBIAN_FRONTEND=noninteractive

say() { printf '%s\n' "$*"; }
note() { REPORT="${REPORT}- $1: $2
"; }
has() { command -v "$1" >/dev/null 2>&1; }

# 친 그대로의 명령. 빈칸이 든 인자는 따옴표로 묶음
shown() {
  local a s=
  for a in "$@"; do
    case $a in *[[:space:]]*) a="\"$a\"" ;; esac
    s="$s $a"
  done
  printf %s "${s# }"
}

# OUT 에서 오류라고 적힌 마지막 줄. 없으면 그냥 마지막 줄
error_line() {
  local l
  l=$(printf '%s\n' "$OUT" | LC_ALL=C grep -aiE '(^|[^a-z])(error|fatal)( ?:|\])|^E: |^curl: ' | tail -n 1)
  [ -n "$l" ] || l=$(printf '%s\n' "$OUT" | LC_ALL=C grep -a '[^[:space:]]' | tail -n 1)
  printf %s "${l:-출력 없음}" | tr -d '\r'
}

# 설치 명령 하나를 돌리고 종료 코드를 적음. 표준 입력을 닫아 물음에 멈추지 않게 함
step() {
  local cmd code
  cmd=$(shown "$@")
  say "명령: ${cmd}"
  OUT=$("$@" </dev/null 2>&1)
  code=$?
  say "종료: ${code}"
  if [ "$code" = 0 ]; then note 변경 "${cmd} (종료 0)"; return 0; fi
  say "출력의 끝:"
  printf '%s\n' "$OUT" | tail -n 15
  note 실패 "${cmd} (종료 ${code}, 오류의 마지막 줄: $(error_line))"
  return "$code"
}

# 내려받는 원천에 닿는지. $1 은 net-check.sh 가 내는 줄의 앞머리, 닿지 않으면 그 줄이 WHY
reach() {
  if [ -z "$NET" ]; then
    has curl || [ "$MAC" = yes ] || pkg curl "사용자가 할 것" curl "curl ca-certificates"   # 최소 설치의 Linux 에는 없음
    NET=$(bash "$HERE/net-check.sh" 2>&1)
  fi
  WHY=$(printf '%s\n' "$NET" | grep "^$1")
  case $WHY in *': 닿음') return 0 ;; esac
  [ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && WHY="${WHY}, Codex sandbox 가 네트워크를 막음"
  return 1
}

# Linux 의 OS 꾸러미. pkg <이름> <권한이 없을 때의 갈래> <dnf 꾸러미> <apt 꾸러미>. 사용자가 칠 명령은 HOW
pkg() {
  local what=$1 kind=$2 tool names as=
  if has dnf; then tool=dnf names=$3; elif has apt-get; then tool=apt-get names=$4; else
    HOW="이 OS 의 꾸러미 관리자로 ${what} 설치"
    note "$kind" "dnf 와 apt-get 이 없어 설치하지 않음: ${what}. 할 일: ${HOW}"
    return 1
  fi
  HOW="sudo ${tool} install -y ${names}"
  [ "$tool" = dnf ] || HOW="sudo apt-get update && ${HOW}"
  if [ "$(id -u)" != 0 ]; then
    if ! sudo -n true >/dev/null 2>&1; then
      note "$kind" "관리자 권한이 없어 설치하지 않음: ${what}. 칠 명령: ${HOW}"
      return 1
    fi
    as="sudo -n"
  fi
  if [ "$tool" = apt-get ] && [ "$APT_READY" = no ]; then APT_READY=yes; step $as apt-get update; fi
  step $as "$tool" install -y $names
}

usable() { "$1" -I -c 'import sys, venv, ensurepip; sys.exit(sys.version_info < (3, 8))' </dev/null >/dev/null 2>&1; }
find_base() {
  local p
  for p in python3.12 python3.11 python3.13 python3.10 python3.9 python3.8 python3; do
    BASE=$(command -v "$p") && usable "$BASE" && return 0
  done
  return 1
}

# 쓸 python 과 두 라이브러리의 판. 하나라도 불러오지 못하면 실패
libs() {
  "$PY" -W ignore -c 'import sys, pptx, fitz; print("python-pptx %s, pymupdf %s, Python %s" % (pptx.__version__, fitz.VersionBind, sys.version.split()[0]))' </dev/null 2>/dev/null
}

need_base() {
  find_base && return 0
  if [ "$MAC" = no ]; then pkg "python" "사용자가 할 것" python3.11 "python3 python3-venv" || return 1; fi
  find_base && return 0
  note "사용자가 할 것" "python 3.8 이상이 없어 venv 를 만들지 못함. setup-python 스킬로 깐 뒤 다시 실행"
  return 1
}

make_venv() {
  "$PY" -c '' </dev/null >/dev/null 2>&1 && return 0
  need_base && step "$BASE" -m venv "$VENV"
}

python_part() {
  local had
  if had=$(libs); then note "그대로 둠" "이미 있음: ${had} (${PY})"; return; fi
  if ! reach "pip 색인"; then
    note 실패 "python-pptx, pymupdf 를 설치하지 않음. ${WHY}"
    # curl 을 깔 권한이 없으면 python 도 사용자가 깖. 칠 명령을 한 번에 모두 냄
    has curl || [ "$PY" != "$VENV/bin/python" ] || need_base
    return
  fi
  if [ "$PY" = "$VENV/bin/python" ]; then
    make_venv || return
    step "$PY" -m pip install -U pip   # 최신 pip 이면 wheel 로 깔려 빌드가 없음
  fi
  step "$PY" -m pip install -U python-pptx pymupdf && return
  case $OUT in *"Failed to build"* | *"Failed building wheel"* | *metadata-generation-failed*) ;; *) return ;; esac
  [ "$MAC" = no ] && pkg "빌드 헤더" "사용자가 할 것" "gcc zlib-devel libjpeg-turbo-devel" "gcc zlib1g-dev libjpeg-dev" \
    && step "$PY" -m pip install -U python-pptx pymupdf
}

# macOS 의 /usr/bin/java 는 JDK 를 찾는 껍데기라 Homebrew 의 openjdk 를 찾지 못함. 래퍼와 같은 차례로 고름
java_cmd() {
  local k
  if [ "$(command -v java)" = /usr/bin/java ] || ! has java; then
    for k in /opt/homebrew/opt/openjdk/bin/java /usr/local/opt/openjdk/bin/java; do
      if [ -x "$k" ]; then printf %s "$k"; return; fi
    done
  fi
  printf java
}
java_version() {
  local j o
  j=$(java_cmd)
  o=$("$j" -version </dev/null 2>&1) || return 1
  printf '%s (%s)' "$(printf '%s\n' "$o" | grep -m 1 version)" "$(command -v "$j")"
}

java_part() {
  local had
  if had=$(java_version); then note "그대로 둠" "이미 있음: java, ${had}"; return; fi
  if [ "$MAC" = no ]; then pkg java "사용자가 할 것" java-21-openjdk default-jre; JAVA_HOW=$HOW; return; fi
  # Intel Mac 은 openjdk 의 묶음도 소스 빌드도 없음(arm64 만 됨, 2026-12-28 실측). temurin 은 sudo 로 깔림
  if [ "$(uname -m)" = x86_64 ]; then JAVA_HOW="brew install --cask temurin"; else JAVA_HOW="brew install openjdk"; fi   # 뒤쪽은 Apple 칩
  if ! has brew; then
    note "사용자가 할 것" "Homebrew 가 없어 java 를 설치하지 않음. https://brew.sh 대로 깐 뒤 칠 명령: ${JAVA_HOW}"
  elif [ "$(uname -m)" = x86_64 ] && ! sudo -k -n true >/dev/null 2>&1; then
    note "사용자가 할 것" "관리자 비밀번호가 있어야 해 java 를 설치하지 않음. 칠 명령: ${JAVA_HOW}"
  else
    step $JAVA_HOW
  fi
}

graphviz_part() {
  local list
  if has dot; then note "그대로 둠" "이미 있음: graphviz($(command -v dot))"; return; fi
  if [ "$MAC" = no ]; then pkg "graphviz(dot)" "하지 않음" graphviz graphviz; DOT_HOW=$HOW; return; fi
  DOT_HOW="brew install graphviz"
  if ! has brew; then note "하지 않음" "Homebrew 가 없어 graphviz 를 설치하지 않음"; return; fi
  # 묶음이 없으면(Intel Mac) 소스부터 빌드함. 40분을 넘겨도 끝나지 않았음(실측)
  list=$({ brew install --dry-run graphviz 2>&1 | grep -A 99 'would build from source'; } </dev/null)
  if [ -z "$list" ]; then step $DOT_HOW; return; fi
  DOT_HOW="${DOT_HOW} (소스 빌드라 한 시간을 넘을 수 있음)"
  note "하지 않음" "graphviz 를 깔지 않음. brew install --dry-run graphviz 가 소스 빌드를 예고함(꾸러미 $(printf '%s\n' "$list" | sed 1d | grep -c '[^[:space:]]')개)"
}

jar_part() {
  if [ -f "$JAR" ]; then note "그대로 둠" "이미 있음: ${JAR}"; return; fi
  if ! reach github.com; then note 실패 "plantuml.jar 를 받지 않음. ${WHY}"; return; fi
  # 다 받은 것만 plantuml.jar 이름을 얻음
  if step curl -fsSL --connect-timeout 10 --speed-limit 1000 --speed-time 30 -o "$JAR.part" "$JAR_URL" && mv "$JAR.part" "$JAR"; then
    note 변경 "파일을 받음: ${JAR}"
  else
    rm -f "$JAR.part"
  fi
}

wrapper_text() {
  cat <<'EOF'
#!/bin/bash
java=java
for k in /opt/homebrew/opt/openjdk/bin/java /usr/local/opt/openjdk/bin/java; do   # macOS 의 /usr/bin/java 는 Homebrew 의 것을 찾지 못함
  [ -x "$k" ] && case "$(command -v java)" in /usr/bin/java | "") java=$k; break ;; esac
done
for d in "$GRAPHVIZ_DOT" "$(command -v dot)" /opt/homebrew/bin/dot /opt/local/bin/dot /usr/local/bin/dot /usr/bin/dot; do
  [ -x "$d" ] && exec "$java" -jar "$HOME/bin/plantuml.jar" "$@"
done
exec "$java" -jar "$HOME/bin/plantuml.jar" -Playout=smetana "$@"   # dot 이 없으면 jar 에 든 Smetana 로 배치
EOF
}
wrapper_part() {
  local did=만듦
  if [ -e "$WRAP" ]; then
    if ! grep -qs 'bin/plantuml\.jar' "$WRAP"; then note "그대로 둠" "이 스킬이 만들지 않은 ${WRAP} 이 있어 바꾸지 않음"; return; fi
    if [ -x "$WRAP" ] && [ "$(cat "$WRAP")" = "$(wrapper_text)" ]; then note "그대로 둠" "이미 있음: ${WRAP}"; return; fi
    did=고침
  fi
  if wrapper_text 2>/dev/null >"$WRAP" && chmod +x "$WRAP"; then note 변경 "파일을 ${did}: ${WRAP}"; else note 실패 "파일을 쓰지 못함: ${WRAP}"; fi
}

path_part() {
  local said
  if said=$(bash "$HERE/path-line.sh" 2>/dev/null); then
    case $said in *'새 줄을 붙임'*) note 변경 "$said" ;; *) note "그대로 둠" "$said" ;; esac
  else
    note 실패 "$said"
    BAD=1
  fi
}

# 새로 연 터미널처럼 사용자의 셸을 새로 띄워 이름만으로 불러 봄. 줄: BANKER|명령|종료 코드|판
PROBE='q() { o=$(eval "$1" 2>&1 </dev/null); c=$?; l=$(printf "%s\n" "$o" | grep -iE "version|^Python [0-9]" | head -n 1); [ -n "$l" ] || l=$(printf "%s\n" "$o" | head -n 1); printf "BANKER|%s|%s|%s\n" "$1" "$c" "$l"; }
q "python3 --version"; q "java -version"; q "dot -V"; q "plantuml -version"'
new_terminal() {
  local sh=/bin/bash flags=-ic pid i=0
  case ${SHELL##*/} in bash | zsh) sh=$SHELL ;; '') [ "$MAC" = yes ] && sh=/bin/zsh ;; esac
  [ "$MAC" = yes ] && flags=-lic   # macOS 의 터미널은 로그인 셸
  env -i HOME="$HOME" USER="$(id -un)" LOGNAME="$(id -un)" SHELL="$sh" TERM=dumb PATH=/usr/local/bin:/usr/bin:/bin \
    "$sh" "$flags" "$PROBE" </dev/null >"$1" 2>/dev/null &
  pid=$!
  # 셸 설정 파일이 멈춰 있어도 여기서 기다리다 끝나지 않게 60초까지만
  while kill -0 "$pid" 2>/dev/null; do
    i=$((i + 1))
    if [ "$i" -gt 240 ]; then kill -9 "$pid"; break; fi
    sleep 0.25
  done
  wait "$pid" 2>/dev/null
}

check_terminal() {
  local dir cmd code text seen=no
  dir=$(mktemp -d) || return
  new_terminal "$dir/out"
  while IFS='|' read -r _ cmd code text; do
    seen=yes
    if [ "$code" != 0 ]; then
      # plantuml 은 있는데 java 가 없어도 127 이라 나온 글을 그대로 둠
      [ "$code" = 127 ] && [ "$cmd" != "plantuml -version" ] && text="없음"
      case $cmd in
        dot*) text="${text}. 그림은 ~/bin/plantuml 이 Smetana 로 그림${DOT_HOW:+. dot 이 꼭 필요하면 칠 명령: ${DOT_HOW}}" ;;
        java*) text="${text}${JAVA_HOW:+. 칠 명령: ${JAVA_HOW}}" ;;
        plantuml*) BAD=1 ;;
      esac
    fi
    note "새 터미널에서" "${cmd}: 종료 ${code}, ${text}"
  done <<EOF
$(grep '^BANKER|' "$dir/out")
EOF
  rm -rf "$dir"
}

check_part() {
  local got
  if got=$(libs); then note 확인 "${got}. 소비 스킬이 쓸 python: ${PY}"; else
    BAD=1
    note 확인 "안 됨: python-pptx 나 pymupdf 를 불러오지 못함(${PY})"
  fi
  if got=$("$WRAP" -version </dev/null 2>/dev/null); then note 확인 "$(printf '%s\n' "$got" | head -n 1) (${WRAP})"; else
    BAD=1
    note 확인 "안 됨: ${WRAP} -version 이 실패함"
  fi
  # Homebrew 의 안내(caveats): 이 링크가 있어야 이름만으로 친 java 가 잡힘. 래퍼는 링크 없이 됨
  got=$(java_cmd)
  [ "$got" = java ] || JAVA_HOW="sudo ln -sfn ${got%/bin/java}/libexec/openjdk.jdk /Library/Java/JavaVirtualMachines/openjdk.jdk (~/bin/plantuml 은 이 링크 없이도 됨)"
  check_terminal
}

main() {
  ASKED=
  if [ "$1" = --python ] && [ $# = 2 ]; then
    ASKED=$(command -v "$2") || { say "실행할 수 없는 python: $2" >&2; return 2; }
    case $ASKED in /*) ;; *) ASKED=$PWD/$ASKED ;; esac
  elif [ $# != 0 ]; then say "쓰기: bash unix-setup.sh [--python <인터프리터>]" >&2; return 2; fi
  case $(uname -s) in
    Darwin) MAC=yes; has brew || PATH=$PATH:/opt/homebrew/bin:/usr/local/bin ;;
    Linux) MAC=no ;;
    *) say "Linux 와 macOS 에서만 씀. Windows 는 windows-setup.mjs" >&2; return 2 ;;
  esac
  cd "$HOME" || return 2   # python -m 은 지금 폴더의 모듈을 먼저 불러옴
  PY=$VENV/bin/python
  if [ -n "${CONDA_PREFIX:-}" ] && [ -x "$CONDA_PREFIX/bin/python" ]; then PY=$CONDA_PREFIX/bin/python; fi
  PY=${ASKED:-$PY}
  python_part
  java_part
  graphviz_part
  mkdir -p "$HOME/bin"
  jar_part
  wrapper_part
  path_part
  check_part
  say
  say "보고에 그대로 옮길 줄:"
  printf %s "$REPORT"
  return "$BAD"
}
main "$@"
