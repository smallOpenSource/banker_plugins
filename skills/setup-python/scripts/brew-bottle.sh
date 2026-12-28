#!/usr/bin/env bash
# Homebrew 로 formula 하나를 깖. 소스로 빌드해야 하면(묶음이 없는 Intel Mac) 깔지 않고 종료 3 으로 끝냄.
# 쓰기: bash brew-bottle.sh [--build] [--slow "<이름>..."] <formula>
#         --build 는 소스 빌드를 하기로 정한 때만 줌(예고를 보지 않고 깖)
#         --slow 는 빌드가 오래 걸리는 꾸러미. 빌드할 목록에 그것이 있으면 사용자에게 묻고, 없으면 바로 빌드하라고 냄. 주지 않으면 스킬의 다른 길로 가라고 냄
#       bash brew-bottle.sh --why <formula>...   하루 안에 깔지 않은 까닭을 냄. 그 뒤에 brew 로 깔렸으면 내지 않음(setup-check.sh 가 [보낼 글] 에 넣음). 아무것도 깔지 않음
# 종료: 0 깔림, 2 인자가 틀림, 3 소스 빌드가 필요해 깔지 않음, 127 brew 없음, 그 밖은 brew 의 종료 코드
NOTES=${HOME:+${XDG_CACHE_HOME:-$HOME/.cache}/banker/brew-bottle}   # 이 계정만 쓰는 자리
note_of() { printf '%s/%s' "$NOTES" "$(printf '%s' "$1" | tr / _)"; }
if [ "${1:-}" = --why ]; then
  shift
  P=$(brew --prefix 2> /dev/null)
  for F in "$@"; do [ -z "$NOTES" ] || { [ -n "$P" ] && [ -e "$P/opt/$F" ]; } || find "$(note_of "$F")" -type f -mmin -1440 -exec cat {} \; 2> /dev/null; done
  exit 0
fi
BUILD='' SLOW=''
while [ "$#" -gt 1 ]; do
  case "$1" in --build) BUILD=1; shift ;; --slow) SLOW=$2; shift 2 ;; *) break ;; esac
done
F=${1:-}
case "$#:$F" in
  1:[A-Za-z0-9]*) ;;
  *) echo "쓰기: bash brew-bottle.sh [--build] [--slow \"<이름>...\"] <formula>" >&2; exit 2 ;;
esac
# left <종료 코드> <까닭> [quiet]: 까닭을 답에 옮길 줄로 내고 남긴 뒤 끝냄. 다른 길로 깔고 나면 이 까닭이 답에서 빠진 일이 있음. quiet 는 남기기만 함
left() {
  local line; line="$F 를 brew 로 깔지 않음($(date '+%Y-%m-%d %H:%M')). 까닭: $2"
  [ -n "${3:-}" ] || echo "답에 그대로 옮길 줄: $line"
  [ -z "$NOTES" ] || (umask 077; mkdir -p "$NOTES" && printf '%s\n' "$line" > "$(note_of "$F")") 2> /dev/null
  exit "$1"
}
if ! command -v brew > /dev/null 2>&1; then
  echo "결과: $F 를 깔지 않음. brew 명령이 없음(종료 127)"
  left 127 "brew 명령이 없음(종료 127)"
fi

if [ -z "$BUILD" ]; then
  OUT=$(brew install --dry-run "$F" 2>&1 < /dev/null)
  RC=$?
  # "may build from source" 는 묶음이 있어도 나오는 안내라 보지 않음
  LIST=$(printf '%s\n' "$OUT" | awk '/would build from source/ { on = 1; print; next } /^==>/ { on = 0 } on && NF')
  if [ -n "$LIST" ]; then
    N=$(printf '%s\n' "$LIST" | awk '!/would build from source/' | wc -l | tr -d ' ')
    printf '%s\n' "$LIST"
    echo "결과: $F 를 깔지 않음. 묶음이 없어 위 ${N}개를 소스로 빌드해야 함(종료 3)"
    BY="bash \"$(cd "$(dirname "$0")" && pwd)/brew-bottle.sh\" --build $F"
    QUIET=''
    # 목록에 오래 걸리는 것이 있는지는 여기서 봄. 그 판단을 글로 맡겼을 때, 목록이 아니라 이 Mac 에 깔려 있는지를 보고 멈춘 세션이 있었음
    LONG=$(printf '%s\n' "$LIST" | awk -v slow="$SLOW" 'function bare(s) { sub(/.*\//, "", s); sub(/@.*/, "", s); return s }
      BEGIN { n = split(slow, w, " "); for (i = 1; i <= n; i++) long[bare(w[i])] = 1 }
      !/would build from source/ && (bare($1) in long) { printf "%s%s", sep, $1; sep = ", " }')
    if [ -z "$SLOW" ]; then echo "[지금 할 일] 소스로 빌드하지 않고, 스킬에 적힌 종료 3 의 길로 감"
    elif [ -z "$LONG" ]; then QUIET=quiet; echo "[지금 할 일] 묻지 않고 이 명령으로 빌드함(오래 걸리는 것이 목록에 없음): $BY"
    else echo "[지금 할 일] 빌드하지 않고, 오래 걸리는 것($LONG)을 빌드해야 한다고 알리고 깔지 사용자에게 물음. 물을 수 없으면 깔지 않고 끝냄"; fi
    left 3 "이 Mac 에 맞는 묶음이 없어 ${N}개를 소스로 빌드해야 함(종료 3). 소스로 깔 명령: \`$BY\`" $QUIET
  fi
  if [ "$RC" != 0 ]; then
    printf '%s\n' "$OUT"
    echo "결과: $F 를 깔지 않음. 예고(brew install --dry-run $F)가 실패함(종료 $RC). 오류는 위와 같음"
    WHY=$(printf '%s\n' "$OUT" | grep -i '^error' | head -n 1 | sed 's#://[^/@ ]*@#://#g')
    left "$RC" "예고(brew install --dry-run $F)가 실패함(종료 $RC)${WHY:+, 오류: ${WHY:0:200}}"
  fi
fi

brew install "$F"
RC=$?
if [ "$RC" != 0 ]; then
  echo "결과: $F 를 깔지 못함(brew install $F 종료 $RC). 오류는 위와 같음"
  left "$RC" "설치(brew install $F)가 실패함(종료 $RC)"
fi
echo "결과: $F 를 깖(brew install $F 종료 0)"
[ -z "$NOTES" ] || rm -f "$(note_of "$F")"
