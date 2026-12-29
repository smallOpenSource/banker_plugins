#!/usr/bin/env bash
# 깔린 언어 서버를 하나씩 띄워 LSP initialize 에 답하는지 봄. 내려받지 않고, 서버마다 시간 제한이 있으며, 띄운 것은 모두 끝냄
# 쓰기: bash server-check.sh [서버 이름...]   (Windows 는 server-check.ps1). 이름을 주면 그것만 보고, 안 주면 아래 다섯 가운데 깔린 것만 봄
# 종료: 0 본 서버가 모두 답함, 1 답하지 않은 서버가 있거나 본 서버가 없음
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) exec powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$(dirname "$0")/server-check.ps1")" "$@" ;;
esac
ALL="vtsls bash-language-server basedpyright-langserver ruff jdtls"
D=$(mktemp -d) || exit 1
G= SEEN=0 BAD=0 ABSENT=

# 서버와 그 자식은 따로 만든 프로세스 그룹 하나에 듦. 1초 안에 끝나지 않으면 KILL 을 보내고, 사라질 때까지 3초까지 기다림
gone() {
  local n
  for ((n = 0; n < $1; n++)); do kill -0 -- "-$G" 2>/dev/null || return 0; sleep 0.1; done
  return 1
}
stop() {
  [ -n "$G" ] || return 0
  kill -TERM -- "-$G" 2>/dev/null
  gone 10 || { kill -KILL -- "-$G" 2>/dev/null; gone 30; }
  G=
}
trap 'stop; rm -rf "$D"' EXIT
trap 'exit 130' HUP INT TERM

request() {
  local b='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"processId":null,"rootUri":null,"capabilities":{}}}'
  printf 'Content-Length: %d\r\n\r\n%s' "${#b}" "$b"
}
answered() { grep -qa '"result"' "$D/out" && grep -qa '"capabilities"' "$D/out"; }
why() {
  local l
  l=$(grep -aiE 'error|exception' "$D/err" | tail -n 1)
  [ -n "$l" ] || l=$(grep -a '[^[:space:]]' "$D/err" | tail -n 1)
  printf '%s' "${l:-오류 출력 없음}" | tr -d '\r' | cut -c1-300
}

# check <이름> <시간 제한(초)> <인자...>
check() {
  local name=$1 limit=${LSP_CHECK_LIMIT:-$2} at end='' ok='' start
  shift 2
  at=$(command -v "$name") || { ABSENT="$ABSENT $name"; return; }
  SEEN=$((SEEN + 1))
  rm -f "$D/end"; : > "$D/out"; : > "$D/err"
  set -m
  # 표준 입력이 먼저 닫히면 답하기 전에 끝나는 서버가 있어 sleep 으로 열어 둠
  ( set +m; { request; sleep "$limit"; } | { cd "$D" && "$at" "$@" > out 2> err; echo $? > end; } ) < /dev/null > /dev/null 2>&1 &
  G=$!
  set +m
  disown "$G" 2>/dev/null
  start=$SECONDS
  while :; do
    [ -s "$D/end" ] && end=$(cat "$D/end")
    answered && { ok=1; break; }
    [ -n "$end" ] || [ $((SECONDS - start)) -ge "$limit" ] && break
    sleep 0.2
  done
  stop
  if [ -n "$ok" ]; then echo "✓ $name: initialize 에 답함($at)"; return; fi
  BAD=$((BAD + 1))
  if [ -n "$end" ]; then echo "✗ $name: 답하기 전에 끝남(종료 $end, $(why)). 자리 $at"
  else echo "✗ $name: ${limit}초 안에 답하지 않아 끝냄. 자리 $at"; fi
}

for n in ${*:-$ALL}; do
  case $n in
    vtsls | basedpyright-langserver) check "$n" 30 --stdio ;;
    bash-language-server) check "$n" 30 start ;;
    ruff) check "$n" 30 server ;;
    jdtls) check "$n" 120 -data "$D/jdtls" ;;
    *) echo "✗ $n: 모르는 이름. 볼 수 있는 것: $ALL"; BAD=$((BAD + 1)) ;;
  esac
done
[ -z "$ABSENT" ] || echo "PATH 에 없어 보지 않음:$ABSENT"
[ "$SEEN" -gt 0 ] && [ "$BAD" = 0 ] && { [ $# = 0 ] || [ -z "$ABSENT" ]; }
