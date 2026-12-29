#!/usr/bin/env bash
# 새로 연 터미널과 거기서 띄운 bash -c 에서 java, javac, keytool, JAVA_HOME 이 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: bash setup-check.sh [판, 기본 21]   (Windows 는 setup-check.ps1). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. "$(dirname "$0")/new-shell.sh"
. "$(dirname "$0")/rc-lines.sh"
WANT=${1:-21}
HERE_HOME=${JAVA_HOME:-}
unset JAVA_HOME   # 이 세션의 값이 새 셸로 새면 설정 파일에 없는 값을 있다고 적게 됨
AGAIN='없음(OS 마다 다름). setup-java 스킬의 설치 절을 다시 함'
RC_AGAIN='없음(한 줄이 아님). setup-java 스킬에서 그 OS 의 `export JAVA_HOME=` 줄과 "rc 마커 공통" 블록을 이어서 다시 돌림'

# 판 글의 메이저. 8 까지는 1.8.0 처럼 적음
major() { local v=${1#1.}; printf '%s' "${v%%[!0-9]*}"; }

# check_tool <이름> <판을 뺀 앞 글>
check_tool() {
  local v
  ask 60 "$1" "$1 -version"
  v=$(pick "$2\"?[0-9][^ \"]*" | sed 's/^[^0-9]*//')
  if [ "$CODE" != 0 ]; then fails "$1" "$1 -version" "$AGAIN"
  elif [ "$(major "$v")" = "$WANT" ]; then works "$1 $v, 자리 $AT" "$1 -version"
  else say no "$1: $WANT 이 아니라 ${v:-판을 알 수 없는 것} 이 먼저 잡힘(자리 $AT, \`$1 -version\`, 종료 0). 칠 명령: $AGAIN"; fi
}

row() { printf '%s\n' "$OUT" | sed -n "s/^$1=//p" | head -n 1; }
# 새 셸의 JAVA_HOME 과, 그 셸이 띄운 bash -c 가 물려받은 것을 한 번에 잼
check_home() {
  local home child v
  ns_run 60 new 'echo "home=$JAVA_HOME"; /bin/bash -c '\''echo "child=$JAVA_HOME"; "$JAVA_HOME/bin/javac" -version; echo "home_javac=$?"; for c in java javac; do $c -version > /dev/null 2>&1; echo "$c=$?"; done'\'
  home=$(row home) child=$(row child) v=$(pick 'javac [0-9][^ ]*')
  if [ "$CODE" != 0 ]; then say no "새 터미널의 JAVA_HOME: 확인하지 못함($(code), 오류: $(why)). 칠 명령: $RC_AGAIN"
  elif [ -z "$home" ]; then say no "새 터미널의 JAVA_HOME: 비어 있음${HERE_HOME:+(이 세션에만 $HERE_HOME 로 있음)}. 칠 명령: $RC_AGAIN"
  elif [ -z "$child" ]; then say no "새 터미널의 JAVA_HOME: $home 이지만 export 되지 않아 거기서 띄운 스크립트와 \`bash -c\` 는 받지 못함. 칠 명령: $RC_AGAIN"
  elif [ "$(row home_javac)" != 0 ] || [ "$(major "${v#javac }")" != "$WANT" ]; then say no "새 터미널의 JAVA_HOME: $home 이나 JDK $WANT 이 아님(\`\$JAVA_HOME/bin/javac -version\`, 종료 $(row home_javac)${v:+, $v}). 칠 명령: $RC_AGAIN"
  else
    say ok "새 터미널의 JAVA_HOME: $home (\`\$JAVA_HOME/bin/javac -version\`, 종료 0, $v)"
    say ok "새 터미널에서 띄운 스크립트와 \`bash -c\`: JAVA_HOME 을 그대로 물려받음(\`bash -c 'echo \$JAVA_HOME'\` 가 $child). 거기서 \`java -version\` 종료 $(row java), \`javac -version\` 종료 $(row javac)"
  fi
}

check_tool java 'version '
check_tool javac 'javac '
check_tool keytool 'keytool '
check_home
RC=$(rc_like '^export JAVA_HOME=[^=;&|]*$')
[ -z "$RC" ] || say note "JAVA_HOME 을 정하는 셸 설정 파일의 줄: $RC. 이 스킬이 더했을 수 있음. 되돌리려면 이것을 모두 지움"
say note "cron 이나 서비스처럼 터미널에서 띄우지 않는 프로그램은 $NS_RC 를 읽지 않음. 여기서 재지 않음"
[ "$(uname -s)" = Linux ] && say note 'systemd 서비스에는 유닛의 [Service] 에 `Environment=JAVA_HOME=<위의 JAVA_HOME>` 을 적음. systemd 는 /etc/environment 를 서비스에 넣지 않음'
while IFS= read -r line; do say note "$line"; done < <(bash "$(dirname "$0")/brew-bottle.sh" --why "openjdk@$WANT")   # Temurin 으로 깔았어도 까닭을 남김
finish "$@"
