#!/usr/bin/env bash
# Homebrew 로 formula 하나를 깖. 소스로 빌드해야 하면(묶음이 없는 Intel Mac) 깔지 않고 종료 3 으로 끝냄.
# 쓰기: bash brew-bottle.sh [--build] <formula>   --build 는 소스 빌드를 하기로 정한 때만 줌(예고를 보지 않고 깖)
# 종료: 0 깔림, 2 인자가 틀림, 3 소스 빌드가 필요해 깔지 않음, 127 brew 없음, 그 밖은 brew 의 종료 코드
BUILD=
if [ "${1:-}" = --build ]; then BUILD=1; shift; fi
F=${1:-}
case "$#:$F" in
  1:[A-Za-z0-9]*) ;;
  *) echo "쓰기: bash brew-bottle.sh [--build] <formula>" >&2; exit 2 ;;
esac
if ! command -v brew > /dev/null 2>&1; then
  echo "결과: $F 를 깔지 않음. brew 명령이 없음(종료 127)"
  exit 127
fi

if [ -z "$BUILD" ]; then
  OUT=$(brew install --dry-run "$F" 2>&1 < /dev/null)
  RC=$?
  # "may build from source" 는 묶음이 있어도 나오는 안내라 보지 않음
  LIST=$(printf '%s\n' "$OUT" | awk '/would build from source/ { on = 1; print; next } /^==>/ { on = 0 } on && NF')
  if [ -n "$LIST" ]; then
    printf '%s\n' "$LIST"
    echo "결과: $F 를 깔지 않음. 묶음이 없어 위 $(printf '%s\n' "$LIST" | awk '!/would build from source/' | wc -l | tr -d ' ')개를 소스로 빌드해야 함(종료 3)"
    echo "다음 할 일: brew 로 다시 깔지 않고, 스킬에 적힌 종료 3 의 길로 감. 소스 빌드를 하기로 정한 때만 칠 명령: bash \"$(cd "$(dirname "$0")" && pwd)/brew-bottle.sh\" --build $F"
    exit 3
  fi
  if [ "$RC" != 0 ]; then
    printf '%s\n' "$OUT"
    echo "결과: $F 를 깔지 않음. 예고(brew install --dry-run $F)가 실패함(종료 $RC). 오류는 위와 같음"
    exit "$RC"
  fi
fi

brew install "$F"
RC=$?
if [ "$RC" = 0 ]; then echo "결과: $F 를 깖(brew install $F 종료 0)"
else echo "결과: $F 를 깔지 못함(brew install $F 종료 $RC). 오류는 위와 같음"; fi
exit "$RC"
