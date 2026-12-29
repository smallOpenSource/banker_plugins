#!/usr/bin/env bash
# 새로 연 터미널에서 docs-setup 이 깐 것이 되는지 재고 [보낼 글] 을 냄. unix-setup.sh 가 남긴 줄(변경, 실패, 하지 않은 것)도 넣음. 아무것도 깔거나 내려받지 않음.
# 쓰기: bash setup-check.sh [python 의 전체 경로. unix-setup.sh 가 쓴 것을 적어 두었으면 그것을 재고 이것은 보지 않음]   (Windows 는 setup-check.ps1). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
# plantuml 은 종료 코드로 판정하지 않음. dot 이 없으면 -version 은 그림이 되어도 16 이고, 그림은 오류 글만 들어도 0 임(1.2026.6 실측). 그린 그림에 넣은 이름이 있는지 봄
. "$(dirname "$0")/new-shell.sh"
HERE=$(cd "$(dirname "$0")" && pwd)
NOTES=${XDG_CACHE_HOME:-$HOME/.cache}/banker/docs-setup.md
NS_MORE=$HOME/bin
unset GRAPHVIZ_DOT JAVA_HOME   # 이 세션의 값이 새 셸로 새지 않게

# how <java|graphviz> [reinstall]: 이 OS 에서 칠 명령
how() {
  local brew name=$1
  if [ "$(uname -s)" = Darwin ]; then
    brew=$(PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"; command -v brew)
    brew=${brew%/bin/brew}/opt/openjdk
    case "$1 $(uname -m)" in
      java*) if [ -x "$brew/bin/java" ]; then echo "\`sudo ln -sfn $brew/libexec/openjdk.jdk /Library/Java/JavaVirtualMachines/openjdk.jdk\`(~/bin/plantuml 은 이 링크 없이도 됨)"
        elif [ "$(uname -m)" = x86_64 ]; then echo '`brew install --cask temurin`'; else echo '`brew install openjdk`'; fi ;;   # 뒤쪽은 Apple 칩
      *x86_64) echo "\`brew ${2:-install} graphviz\`(Intel Mac 은 소스 빌드라 한 시간을 넘을 수 있음)" ;;
      *) echo "\`brew ${2:-install} graphviz\`" ;;
    esac
  elif command -v dnf > /dev/null 2>&1; then
    [ "$1" = graphviz ] || name=java-21-openjdk
    echo "\`sudo dnf ${2:-install} -y $name\`"
  elif command -v apt-get > /dev/null 2>&1; then
    [ "$1" = graphviz ] || name=default-jre
    echo "\`sudo apt-get update && sudo apt-get install${2:+ --reinstall} -y $name\`"
  else echo "없음(배포판마다 다름). 이 OS 의 꾸러미 관리자로 $1 ${2:-install}"; fi
}

# 소비 스킬이 쓸 python 과 두 라이브러리
check_python() {
  local own=$HOME/.venvs/banker-docs/bin/python fix="bash \"$HERE/unix-setup.sh\""
  # unix-setup.sh 는 받은 python 이 아니라 venv 에 깔았을 수 있어, 적어 둔 것이 먼저임
  BANKER_PY=$(sed -n 's/^python=//p' "$NOTES" 2> /dev/null)
  BANKER_PY=${BANKER_PY:-${1:-$own}}
  export BANKER_PY
  [ "$BANKER_PY" = "$own" ] || fix="$fix --python \"$BANKER_PY\""
  MODE=new
  ns_run 60 new '"$BANKER_PY" -W ignore -c "import sys, pptx, fitz; print('"'python-pptx ' + pptx.__version__ + ', pymupdf ' + fitz.VersionBind + ', Python ' + sys.version.split()[0]"')"'
  if [ "$CODE" = 0 ]; then works "$(pick 'python-pptx [0-9].*'). arch-diagram 과 pdf-vision-extract 가 쓸 python: $BANKER_PY" 'import pptx, fitz'
  else fails "python-pptx, pymupdf($BANKER_PY)" 'import pptx, fitz' "\`$fix\`"; fi
}

check_java() {
  ask 60 java 'java -version'
  if [ "$CODE" = 0 ]; then works "java $(pick 'version "[^"]*' | cut -c10-)" 'java -version'
  else JAVA=bad; fails java 'java -version' "$(how java)"; fi
}

check_dot() {
  ask 30 dot 'dot -V'
  if [ "$CODE" = 0 ]; then works "Graphviz $(pick 'version [0-9][^ ]*' | cut -c9-)" 'dot -V'
  elif [ "$MODE" = none ]; then DOT=none
  else DOT=bad; fails 'Graphviz(dot)' 'dot -V' "$(how graphviz reinstall)"; fi
}

# 그림이 되지 않은 까닭과 칠 명령을 적음. PlantUML 은 종료 0 으로 오류 글이 든 그림을 냄
not_drawn() {
  local said fix="\`bash \"$HERE/unix-setup.sh\"\`"
  said=$(LC_ALL=C grep -oE '>[^<>]*(not exist|rror)[^<>]*</text>' "$NS_DIR/a.svg" 2> /dev/null | head -n 1 | sed -e 's/^>//' -e 's#</text>$##')
  if [ -n "$said" ] && [ "$DOT" = none ]; then fix="$(how graphviz). 깔지 않으려면 \`plantuml -Playout=smetana\` 로 부름"
  elif [ -n "$said" ]; then fix=$(how graphviz reinstall); fi
  if [ -n "$said" ]; then said="그림에 든 글: ${said:0:200}"; else said="오류: $(why)"; fi
  say no "PlantUML $1: \`plantuml -tsvg a.puml\` 이 컴포넌트 그림을 그리지 못함($(code), $said). 칠 명령: $fix"
}

# 이름으로 부른 plantuml 이 컴포넌트 그림을 정말 그리는지
check_plantuml() {
  local v how="" mode fix="\`bash \"$HERE/unix-setup.sh\"\`"
  ask 60 plantuml 'plantuml -version'
  v=$(pick 'PlantUML version [0-9][^ ]*' | cut -c18-)
  if [ -z "$v" ]; then
    [ "$MODE" = none ] || [ -z "$JAVA" ] || fix=$(how java)
    fails PlantUML 'plantuml -version' "$fix"
    return
  fi
  case "$CODE $OUT" in
    "0 "*) ;;
    *"Dot executable does not exist"*) how=". Graphviz 가 없어 Smetana 로 그림(그래서 \`plantuml -version\` 은 판을 낸 뒤 $(code))" ;;
    *) how=". \`plantuml -version\` 은 판을 낸 뒤 $(code), 오류: $(why)" ;;
  esac
  mode=now
  [ "$MODE" = new ] && mode=new
  printf '@startuml\ncomponent banker_a\ncomponent banker_b\nbanker_a --> banker_b\n@enduml\n' > "$NS_DIR/a.puml"
  ns_run 120 "$mode" "plantuml -tsvg '$NS_DIR/a.puml'"
  # 오류 그림에도 소스의 줄이 통째로 들어 있어, 이름만 든 글을 찾음
  if ! grep -q '>banker_a</text>' "$NS_DIR/a.svg" 2> /dev/null || ! grep -q '>banker_b</text>' "$NS_DIR/a.svg"; then not_drawn "$v"; return; fi
  ns_run 120 "$mode" "plantuml -tpng '$NS_DIR/a.puml'"
  if ! LC_ALL=C grep -q IDAT "$NS_DIR/a.png" 2> /dev/null; then
    say no "PlantUML $v: SVG 는 그리나 PNG 를 만들지 못함(\`plantuml -tpng a.puml\`, $(code), 오류: $(why)). 다시 볼 명령: \`plantuml -tpng <파일.puml>\`"
    return
  fi
  works "PlantUML $v, 컴포넌트 그림을 SVG 와 PNG 로 그려 봄$how" 'plantuml -tpng a.puml'
  DRAWN="없어도 그림은 위처럼 됨. "
}

[ "$1" != --python ] || shift
JAVA="" DOT="" DRAWN=""
check_python "$1"
check_java
check_dot
check_plantuml
while IFS= read -r line; do say note "$line"; done < <(sed -n 's/^- //p' "$NOTES" 2> /dev/null)
[ "$DOT" != none ] || say note "Graphviz(dot, 선택): 새 터미널에서 찾지 못함. ${DRAWN}dot 이 꼭 필요하면 칠 명령: $(how graphviz)"
ask 30 python3 'python3 --version'
if [ "$CODE" = 0 ]; then say note "시스템의 python3: $(pick 'Python [0-9].*'), 자리 $AT. 소비 스킬은 이것이 아니라 $BANKER_PY 를 씀"
else say note "시스템의 python3: 새 터미널에서 되지 않음. 소비 스킬은 $BANKER_PY 를 쓰므로 없어도 됨"; fi
case "$1" in *" "*) finish "\"$1\"" ;; *) finish "$@" ;; esac
