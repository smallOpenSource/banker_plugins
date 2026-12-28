#!/usr/bin/env bash
# git safe.directory 와 Codex, Claude Code 의 샌드박스 설정을 적음. 단계마다 한 일이나 하지 못한 까닭을 `답에 그대로 옮길 줄:` 하나로 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: bash configure.sh <git|codex|claude>...   (PowerShell 은 configure.ps1). 종료 0 은 했거나 할 것이 없음(git 이 없어 건너뛴 것도), 1 은 하지 못한 단계가 있음
HERE=$(cd "$(dirname "$0")" && pwd)
export PYTHON_MANAGER_AUTOMATIC_INSTALL=false   # Windows 의 py 가 없는 판을 내려받지 않게

say() { printf '답에 그대로 옮길 줄: %s\n' "$1"; }
last() { printf '%s\n' "$1" | sed '/^[[:space:]]*$/d' | tail -n 1; }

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

[ $# -gt 0 ] || { echo "쓰기: bash configure.sh <git|codex|claude>..." >&2; exit 2; }
failed=0
for step in "$@"; do
  case "$step" in
    git) do_git || failed=1 ;;
    codex) run_python "Codex sandbox 설정" codex-sandbox.py || failed=1 ;;
    claude) do_claude || failed=1
      echo "[마지막 답] 이제 한국어로 답함. 7단계의 setup-check 가 낸 [보낼 글] 과 [보낼 글 끝] 사이의 줄을 글자 그대로 넣고, 그 아래에 이번에 나온 \`답에 그대로 옮길 줄:\` 뒤의 글과 실패한 명령(종료 코드, 오류)을 붙임. 요약이나 표로 바꾼 글은 마지막 답이 아님" ;;
    *) echo "모르는 단계: $step (git, codex, claude 가운데 줌)" >&2; exit 2 ;;
  esac
done
exit $failed
