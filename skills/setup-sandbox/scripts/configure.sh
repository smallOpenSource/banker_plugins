#!/usr/bin/env bash
# rust 를 깔고(rust 단계만 내려받음), git safe.directory 와 Codex, Claude Code 의 샌드박스 설정을 적음. 단계마다 한 일이나 하지 못한 까닭을 `답에 그대로 옮길 줄:` 하나로 냄(rust 는 rustup 이 고친 셸 설정 파일마다 한 줄 더).
# 쓰기: bash configure.sh <rust|git|codex|claude>...   (PowerShell 은 configure.ps1). 종료 0 은 했거나 할 것이 없음(git 이 없어 건너뛴 것도), 1 은 하지 못한 단계가 있음
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/rc-lines.sh"
export PYTHON_MANAGER_AUTOMATIC_INSTALL=false   # Windows 의 py 가 없는 판을 내려받지 않게

say() { printf '답에 그대로 옮길 줄: %s\n' "$1"; }
last() { printf '%s\n' "$1" | sed '/^[[:space:]]*$/d' | tail -n 1; }

RUST_TMP="" RUST_PID="" RUST_ON=""
# 도는 설치를 끄고 임시 폴더를 지움. 남았으면 1
clean_rust() {
  [ -z "$RUST_ON" ] || RUST_PID=${RUST_PID:-$!}   # 띄운 뒤 번호를 적기 전에 끊겼을 때
  RUST_ON=""
  if [ -n "$RUST_PID" ]; then kill -9 -- "-$RUST_PID" 2> /dev/null; wait "$RUST_PID" 2> /dev/null; RUST_PID=""; fi
  [ -z "$RUST_TMP" ] || rm -rf "$RUST_TMP" 2> /dev/null
  [ -z "$RUST_TMP" ] || [ ! -e "$RUST_TMP" ]
}
trap clean_rust EXIT
trap 'exit 130' HUP INT TERM

# 오류 한 줄. 주소에 든 계정은 뺌
error_of() {
  local line
  line=$(printf '%s\n' "$1" | grep -iE 'error|curl:' | head -n 1)
  last "${line:-$1}" | sed 's#://[^/@ ]*@#://#g'
}

# 받아서 깖. 실패하면 까닭을 WHY 에 두고 1. 받는 서버를 먼저 보는 것은 설치 스크립트의 curl 에 연결 제한이 없어서임
install_rust() {
  local out code url="${RUSTUP_UPDATE_ROOT:-https://static.rust-lang.org/rustup}" limit="${CONFIGURE_RUST_LIMIT:-420}" end
  out=$(curl --proto '=https' --tlsv1.2 -sSf --connect-timeout 10 --max-time 120 -o "$RUST_TMP/rustup-init.sh" https://sh.rustup.rs 2>&1); code=$?
  if [ "$code" != 0 ]; then WHY="받지 못함(\`curl https://sh.rustup.rs\`, 종료 $code, 오류: $(error_of "$out"))"; return 1; fi
  out=$(curl -sSI -o /dev/null --connect-timeout 10 --max-time 20 "$url" 2>&1); code=$?
  if [ "$code" != 0 ]; then WHY="받지 못함(\`curl -I $(error_of "$url")\`, 종료 $code, 오류: $(error_of "$out"))"; return 1; fi
  RUST_ON=1; set -m   # 자식까지 한 번에 끌 수 있게 따로 묶음
  sh "$RUST_TMP/rustup-init.sh" -y < /dev/null > "$RUST_TMP/log" 2>&1 &
  RUST_PID=$!; set +m; end=$((SECONDS + limit))
  while kill -0 "$RUST_PID" 2> /dev/null; do
    if [ "$SECONDS" -ge "$end" ]; then WHY="깔지 못함(rustup 설치가 ${limit}초 안에 끝나지 않아 멈춤. 마지막 출력: $(last "$(cat "$RUST_TMP/log")"))"; return 1; fi
    sleep 0.5
  done
  wait "$RUST_PID" 2> /dev/null; code=$?; RUST_ON="" RUST_PID=""
  [ "$code" = 0 ] || { WHY="깔지 못함(rustup 설치 스크립트가 종료 $code, 오류: $(error_of "$(cat "$RUST_TMP/log")"))"; return 1; }
}

# 이미 있거나 방금 깐 cargo 의 판. 지금 폴더의 rust-toolchain 이 다른 판을 받지 않게 / 에서 부름
rust_say() {
  local out code
  out=$(cd / && "$2" --version 2>&1); code=$?
  if [ "$code" != 0 ]; then say "rust: $1. 그러나 \`$2 --version\` 이 종료 $code, 오류: $(error_of "$out"). rustup 으로 깐 것이면 칠 명령: \`rustup default stable\`"; return 1; fi
  say "rust: $1. $(last "$out"), $(cd / && "${2%/*}/rustc" --version 2> /dev/null || echo "rustc 는 같은 폴더에서 돌지 않음") (폴더: ${2%/*})$3"
}

do_rust() {
  local home="${CARGO_HOME:-$HOME/.cargo}" at again left="" WHY=""
  case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$HERE/configure.ps1")" rust; return ;;
  esac
  again="다시 칠 명령: \`bash \"$HERE/configure.sh\" rust\`"
  at=$(command -v cargo) || at="$home/bin/cargo"
  if [ -x "$at" ]; then rust_say "이미 있어 깔지 않음" "$at"; return; fi
  if ! command -v curl > /dev/null 2>&1; then say "rust: 깔지 않음(curl 이 PATH 에 없음). curl 을 깐 뒤 $again"; return 1; fi
  if ! RUST_TMP=$(mktemp -d "${TMPDIR:-/tmp}/banker-rust.XXXXXX" 2> /dev/null); then RUST_TMP=""; say "rust: 깔지 않음(${TMPDIR:-/tmp} 에 임시 폴더를 만들지 못함). $again"; return 1; fi
  rc_save
  install_rust
  clean_rust || left=". 임시 폴더를 지우지 못함: $RUST_TMP"
  rc_added
  if [ -n "$WHY" ]; then
    [ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" != 1 ] || WHY="$WHY. 오프라인이 아니라 Codex sandbox 가 네트워크를 막음"
    say "rust: $WHY. $again$left"; return 1
  fi
  rust_say "깖(https://sh.rustup.rs 의 설치 스크립트, 종료 0)" "$home/bin/cargo" ". 이 세션에서 쓰려면 먼저 칠 명령: \`. \"$home/env\"\`$left"
}

do_git() {
  local out code
  if ! command -v git > /dev/null 2>&1; then
    say "git safe.directory: 적지 않음(git 이 PATH 에 없음). git 을 깐 뒤 칠 명령: \`bash \"$HERE/configure.sh\" git\`"
    return 0
  fi
  if git config --global --get-all safe.directory 2> /dev/null | grep -qxF '*'; then
    say "git safe.directory: 이미 모든 폴더(*)가 등록돼 있어 바꾸지 않음"
    return 0
  fi
  out=$(git config --global --add safe.directory '*' 2>&1); code=$?
  if [ "$code" = 0 ]; then say "git safe.directory: 모든 폴더(*)를 등록함(\`git config --global --add safe.directory '*'\`, 종료 0)"; return 0; fi
  say "git safe.directory: 적지 못함(\`git config --global --add safe.directory '*'\`, 종료 $code, 오류: $(last "$out"))"
  return 1
}

# TOML 을 읽는 3.11 이상이 먼저고, 없으면 3.6 이상. python3 이 없는 Rocky 8 에는 dnf 가 쓰는 platform-python(3.6)이 있음
find_python() {
  local p try
  for try in 'import tomllib' 'import sys; sys.exit(sys.version_info < (3, 6))'; do
    for p in python3.14 python3.13 python3.12 python3.11 python3 python3.10 python3.9 python3.8 /usr/libexec/platform-python python py; do
      if (cd / && "$p" -c "$try") > /dev/null 2>&1; then PY=$p; return 0; fi
    done
  done
  return 1
}

# run_python <이름> <스크립트> [인자]. 스크립트가 제 줄을 내지 못하고 죽었을 때만 여기서 적음
run_python() {
  local name=$1 out code
  shift
  if ! find_python; then say "$name: 쓰지 않음(Python 3.6 이상을 찾지 못함)"; return 1; fi
  out=$("$PY" "$HERE/$@" 2>&1); code=$?
  case "$out" in
    *'답에 그대로 옮길 줄: '*) printf '%s\n' "$out" ;;
    *) say "$name: 쓰지 못함(\`$PY $1\`, 종료 $code, 오류: $(last "$out"))"; return 1 ;;
  esac
  return "$code"
}

do_claude() {
  local file="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"
  case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) say "Claude Code sandbox 설정: 쓰지 않음(네이티브 Windows 를 지원하지 않음. WSL2 안에서 설정함)"; return 0 ;;
  esac
  case "$file" in /*) ;; *) file="$PWD/$file" ;; esac
  run_python "Claude Code sandbox 설정" claude-sandbox.py "$file"
}

[ $# -gt 0 ] || { echo "쓰기: bash configure.sh <rust|git|codex|claude>..." >&2; exit 2; }
failed=0
for step in "$@"; do
  case "$step" in
    rust) do_rust || failed=1 ;;
    git) do_git || failed=1 ;;
    codex) run_python "Codex sandbox 설정" codex-sandbox.py || failed=1 ;;
    claude) do_claude || failed=1
      echo "[마지막 답] 확인 명령을 더 치지 않고 이제 한국어로 답함. 7단계의 setup-check 가 낸 [보낼 글] 과 [보낼 글 끝] 사이의 줄을 글자 그대로 넣고, 그 아래에 이번에 나온 \`답에 그대로 옮길 줄:\` 뒤의 글을 모두 붙임. 찍힌 경로는 자리표시로 바꾸지 않음. 도구가 거절한 명령(거절 글의 첫 줄)과 1단계에서 실패한 설치는 거기 없으니, 0단계부터의 도구 결과를 훑어 있으면 적음. 요약이나 표로 바꾼 글은 마지막 답이 아님" ;;
    *) echo "모르는 단계: $step (rust, git, codex, claude 가운데 줌)" >&2; exit 2 ;;
  esac
done
exit $failed
