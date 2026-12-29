#!/usr/bin/env bash
# 새로 연 터미널에서 python, pipx, uv 가 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: bash setup-check.sh   (Windows 는 setup-check.ps1). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. "$(dirname "$0")/new-shell.sh"
. "$(dirname "$0")/rc-lines.sh"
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

# 설치 전 연결 확인 때는 pip 이 없어 설정을 읽지 못했을 수 있어, 깔고 난 뒤에 다시 읽음. 주소는 토큰이 들 수 있어 호스트만 적음
check_index() {
  local set
  ns_run 60 new '{ pip config list || pip3 config list || python3.13 -m pip config list || python3.12 -m pip config list || python3.11 -m pip config list || python3 -m pip config list; } 2> /dev/null'
  if [ "$CODE" != 0 ]; then say note "설치 뒤 pip 설정: 읽지 못함($(code)). 사내 미러를 정해 두었는지 알 수 없음"; return; fi
  set=$(printf '%s\n' "$OUT" | sed -nE "/^[^=]*index-url='/{ s#^([^=]*)='[^:']*://([^']*@)?([^/?']*).*#\1(\3)#; s#=.*#()#; p; }" | tr '\n' ' ')
  if [ -n "$set" ]; then say note "설치 뒤 pip 설정: 색인을 따로 정함. ${set}(\`pip config list\`, 종료 0)"
  else say note '설치 뒤 pip 설정: index-url 없음(정해 둔 미러 없음) (`pip config list`, 종료 0)'; fi
}

NS_MORE="$HOME/.local/bin"
check_versioned
check_default
[ -n "$FOUND" ] || say no "Python 3.11 이상: 되는 것을 찾지 못함. 칠 명령: $AGAIN"
check_tool pipx
check_tool uv
check_index
RC=$(rc_like '^export PATH=[^=;&|]*/\.local/bin[^=;&|]*$|^(\.|source) "?[^"=;&|]*/\.local/bin/env(\.fish)?"?$')
[ -z "$RC" ] || say note "~/.local/bin 을 PATH 에 넣는 셸 설정 파일의 줄: $RC. pipx, uv 의 설치나 이 스킬이 더했을 수 있음. 되돌리려면 이것을 모두 지움"
while IFS= read -r line; do say note "$line"; done < <(bash "$(dirname "$0")/brew-bottle.sh" --why python@3.11)   # uv 로 깔았어도 까닭을 남김
finish
