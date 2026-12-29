#!/usr/bin/env bash
# 새로 연 터미널과 거기서 띄운 bash -c 에서 node, npm, nvm 이 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: bash setup-check.sh   (Windows 는 setup-check.ps1). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. "$(dirname "$0")/new-shell.sh"
. "$(dirname "$0")/rc-lines.sh"
NVM=${NVM_DIR:-$HOME/.nvm}
unset NVM_DIR NVM_BIN NVM_INC   # 이 세션의 값이 새 셸로 새지 않게
FIX='없음(OS 마다 다름). setup-node 스킬의 설치 절을 다시 함'

# nvm 은 설정 파일이 읽는 셸 함수. 뒤의 node 와 npm 이 안 될 때 칠 명령도 여기서 정함
check_nvm() {
  local v
  ns_run 30 new 'nvm --version'
  v=$(pick '^[0-9]+\.[0-9][0-9.]*')
  if [ "$CODE" = 0 ] && [ -n "$v" ]; then
    say ok "nvm $v (\`nvm --version\`, 종료 0)"
    FIX="\`nvm install --lts && nvm alias default 'lts/*'\` (Linux 는 그 전에 setup-node 스킬의 1~3절로 libatomic 을 봄)"
  elif [ -s "$NVM/nvm.sh" ]; then
    FIX="\`echo '. \"$NVM/nvm.sh\"' >> $NS_RC\`"
    say no "nvm: $NVM 에 있으나 새 터미널이 읽지 않음(\`nvm --version\` $(code)). 칠 명령: $FIX"
  else say note "nvm: 없음"; fi
}

# seen <이름과 판> <돌린 명령>: nvm 이 깐 것이 이 세션에만 있으면, 판이 든 폴더를 PATH 에 넣는 대신 nvm 을 읽게 함
seen() {
  case "$MODE:$AT" in
    now:"$NVM"/*) say if "$1 (\`$2\`, 종료 0). 새 터미널에서 명령을 찾지 못하면 칠 명령: $FIX" ;;
    *) works "$1" "$2" ;;
  esac
}

check_node() {
  local v major
  ask 30 node 'node -v'
  v=$(pick '^v[0-9][0-9.]*'); major=${v#v}; major=${major%%.*}
  if [ "$CODE" != 0 ] || [ -z "$v" ]; then fails node 'node -v' "$FIX"; return; fi
  if [ "$major" -lt 22 ]; then say no "node $v: 22 미만이 먼저 잡힘(자리 $AT, \`node -v\`, 종료 0). 칠 명령: $FIX"; return; fi
  seen "node $v, 자리 $AT" 'node -v'
  case "$AT" in "$NVM"/*) say note "cron 이나 서비스처럼 터미널에서 띄우지 않는 프로그램은 $NS_RC 를 읽지 않아 nvm 의 node 를 이름으로 찾지 못함. 거기서는 전체 경로 $AT 를 씀. 여기서 재지 않음" ;; esac
  [ "$MODE" = new ] || return 0
  ns_run 30 new "/bin/bash -c 'node -v'"
  if [ "$CODE" = 0 ]; then say ok "새 터미널에서 띄운 스크립트와 \`bash -c\`: node $(pick '^v[0-9][0-9.]*') (\`bash -c 'node -v'\`, 종료 0)"
  else say no "새 터미널에서 띄운 스크립트와 \`bash -c\`: \`bash -c 'node -v'\` $(code), 오류: $(why). 칠 명령: $FIX"; fi
}

check_npm() {
  local v
  ask 60 npm 'npm -v'
  v=$(pick '^[0-9]+\.[0-9][0-9.]*')
  if [ "$CODE" = 0 ] && [ -n "$v" ]; then seen "npm $v" 'npm -v'; else fails npm 'npm -v' "$FIX"; fi
}

check_nvm
check_node
check_npm
RC=$(rc_like '^export NVM_DIR=[^=;&|]*$|^(\[[^]]*\] && )?(\\?\.|source) "[^"=;&|]*/(nvm\.sh|bash_completion)"')
[ -z "$RC" ] || say note "nvm 을 읽는 셸 설정 파일의 줄: $RC. nvm 의 설치나 이 스킬이 더했을 수 있음. 되돌리려면 이것을 모두 지움"
finish
