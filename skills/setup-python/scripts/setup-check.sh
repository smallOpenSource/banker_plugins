#!/usr/bin/env bash
# 새로 연 터미널에서 python, pipx, uv 가 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: bash setup-check.sh   (Windows 는 setup-check.ps1). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. "$(dirname "$0")/new-shell.sh"
AGAIN='없음(OS 마다 다름). setup-python 스킬의 설치 절을 다시 함'

# 판을 붙여 부르는 python. 깔리지 않은 판은 적지 않고, 하나도 되지 않으면 안 되는 것으로 적음
check_versioned() {
  local p found=""
  for p in python3.11 python3.12 python3.13; do
    ask 30 "$p" "$p --version"
    [ "$MODE" = none ] && continue
    if [ "$CODE" = 0 ]; then works "$(pick 'Python [0-9][^ ]*')" "$p --version"; found=yes
    else fails "$p" "$p --version" "$AGAIN"; fi
  done
  FOUND=$found
}

# 이름만으로 부르는 python3. 꾸러미가 새로 등록하거나 바꿀 수 있어, 없을 때도 없다고 적음
check_default() {
  local v real
  ask 30 python3 'python3 --version'
  v=$(pick 'Python [0-9][^ ]*')
  real=$(readlink -f "$AT" 2> /dev/null)
  if [ "$MODE" = none ]; then say note "설치 뒤 python3: 없음"
  elif [ "$CODE" != 0 ] || [ -z "$v" ]; then say no "설치 뒤 python3: 실행되지 않음($AT, $(code), 오류: $(why))"
  elif [ "$MODE" = new ]; then
    [ "$real" = "$AT" ] && real=""
    say ok "설치 뒤 python3: $v, 자리 $AT${real:+, 실제 파일 $real} (\`python3 --version\`, 종료 0)"
    case "$v" in 'Python 3.'[0-9] | 'Python 3.'[0-9].* | 'Python 3.10'*) ;; 'Python 3.'*) FOUND=yes ;; esac
  else say note "설치 뒤 python3: 새 터미널에는 없음. $v 는 이 세션에서만 찾음($AT)"; fi
}

check_tool() {
  ask 60 "$1" "$1 --version"
  if [ "$CODE" = 0 ]; then works "$1 $(pick '[0-9]+(\.[0-9]+)+')" "$1 --version"; else fails "$1" "$1 --version" "$AGAIN"; fi
}

NS_MORE="$HOME/.local/bin"
check_versioned
check_default
[ -n "$FOUND" ] || say no "Python 3.11 이상: 되는 것을 찾지 못함. 칠 명령: $AGAIN"
check_tool pipx
check_tool uv
finish
# 공통 부분이 내지 않는 마지막 줄. 뒤의 물음에 다시 돌리지 않고 앞의 글을 옮긴 일이 있어, 지시를 출력의 맨 끝에 둠
echo "[다음 물음] 위의 글은 지금 잰 것임. \"새 터미널에서 되나\" 같은 뒤의 물음에는 이 글을 기억으로 옮기지 말고 같은 명령을 그때 다시 돌려 새 글을 보냄: \`bash \"$0\"\`"
