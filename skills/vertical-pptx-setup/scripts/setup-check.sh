#!/usr/bin/env bash
# 새로 연 터미널에서 vertical-pptx 가 쓰는 것들이 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: bash setup-check.sh   (Windows 는 setup-check.ps1). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. "$(dirname "$0")/new-shell.sh"
HERE=$(cd "$(dirname "$0")" && pwd)
DECK="$NS_DIR/a.pptx"

check_node() {
  ask 30 node 'node -v'
  if [ "$CODE" = 0 ]; then works "node $(pick 'v[0-9]+[0-9.]*')" 'node -v'
  else fails 'node(필수. verify_a4p.mjs 가 씀)' 'node -v' "$(if [ "$(uname -s)" = Darwin ]; then echo "\`brew install --dry-run node 2>&1 | grep -A 99 'would build from source' || brew install node\`"; else echo '없음(배포판마다 다름). setup-node 스킬을 부름'; fi)"; fi
}

# 전역, 없으면 이 폴더의 pptxgenjs 로 표본 덱을 만듦. 되면 BUILDER 를 채우고, 안 되면 까닭을 NODE_WHY 에 둠
check_pptxgenjs() {
  local root
  ask 30 npm 'npm root -g'
  root=$(pick '^/.*')
  if [ "$CODE" != 0 ] && [ "$MODE" != none ]; then say no "전역 폴더 확인: \`npm root -g\` $(code), 오류: $(why). 전역의 pptxgenjs 는 확인하지 못함. 다시 볼 명령: \`npm root -g\`"; fi
  for root in ${root:+"$root"} "$PWD/node_modules"; do
    ask 60 node "node '$HERE/sample-deck.cjs' '$DECK' '$root'"
    if [ "$CODE" = 0 ] && [ -s "$DECK" ]; then
      BUILDER=$(pick 'pptxgenjs [0-9][^ ]*')
      if [ "$root" = "$PWD/node_modules" ]; then works "$BUILDER, $PWD 에만 깔려 그 폴더에서 만들 때만 씀. 표본 덱을 만듦" 'node sample-deck.cjs'
      else works "$BUILDER, 전역. 표본 덱을 만듦" 'node sample-deck.cjs'; fi
      return
    fi
    case "$CODE" in 3) ;; *) [ "$MODE" = none ] || fails "pptxgenjs($root)" 'node sample-deck.cjs' '`npm i -g pptxgenjs@4`' ;; esac
  done
}

# python-pptx. 배포판의 python3 은 낮을 수 있어 판 붙은 이름부터 봄
check_python() {
  local mode v deck="$NS_DIR/py.pptx"
  for mode in new now; do
    ns_run 60 "$mode" "P=''; for p in python3.13 python3.12 python3.11 python3.10 python3.9 python3; do command -v \$p > /dev/null && \$p '$HERE/sample-deck.py' '$deck' && P=\$p && break; done; [ -n \"\$P\" ] && echo \"by \$P\" && command -v \$P"
    [ "$CODE" = 0 ] && [ -s "$deck" ] && break
  done
  v=$(pick 'python-pptx [0-9][^ ]*')
  if [ "$CODE" = 0 ] && [ -s "$deck" ]; then
    MODE=$mode; AT=$(printf '%s\n' "$OUT" | tail -n 1)
    works "$v, 표본 덱을 만듦" "$(pick '^by .*' | cut -c4-) sample-deck.py"
    [ -s "$DECK" ] || cp "$deck" "$DECK"
    BUILDER=${BUILDER:-$v}
  elif [ -n "$BUILDER" ]; then say note "python-pptx 는 쓸 수 없음. 빌더는 둘 중 하나면 충분해 pptxgenjs 로 만들면 됨. 칠 명령은 없음(깔 필요가 없음)"
  else say no "덱을 만드는 꾸러미: 되는 것을 찾지 못함(pptxgenjs, python-pptx). 하나면 충분함. 칠 명령: \`npm i -g pptxgenjs@4\`"; fi
}

office_fix() {
  if [ "$(uname -s)" = Darwin ]; then echo '`brew install --cask libreoffice`'
  elif command -v apt-get > /dev/null 2>&1; then echo '`sudo apt-get install -y libreoffice-impress libreoffice-writer`'
  else echo '`sudo dnf install -y libreoffice-impress libreoffice-writer`(sudo 가 없으면 이 스킬의 2-b)'; fi
}

# PATH, 없으면 이 스킬이 까는 자리와 macOS 의 기본 자리. OFFICE(부를 이름이나 경로)와 LIB 을 채움
find_office() {
  local name lo="$HOME/.local/lo-distro/usr/lib64"
  for name in soffice libreoffice; do ask 30 "$name" true; [ "$MODE" = new ] && { OFFICE=$name; return; }; done
  OFFICE=$(find "$lo/libreoffice/program" "$HOME/.local/lo-upstream/opt" /Applications/LibreOffice.app/Contents/MacOS -name soffice 2> /dev/null | head -n 1)
  case "$OFFICE" in "$lo"*) LIB="LD_LIBRARY_PATH='$lo:$lo/libreoffice/program' " ;; esac
  [ -n "$OFFICE" ] || [ -z "$AT" ] || OFFICE=$AT
}

check_office() {
  local v say_v
  find_office
  if [ -z "$OFFICE" ]; then say no "LibreOffice(선택): 찾지 못함. PDF 와 그림으로 보는 확인만 못 함. 칠 명령: $(office_fix)"; return; fi
  MODE=new
  ns_run 60 new "$LIB'$OFFICE' --version"
  v=$(pick '[0-9]+(\.[0-9]+)+')
  if [ "$CODE" != 0 ]; then fails 'LibreOffice(선택)' "$LIB$OFFICE --version" "$(office_fix)"; return; fi
  case "$OFFICE" in /*) say_v="LibreOffice $v (\`$LIB$OFFICE --version\`, 종료 0. PATH 에 넣지 않고 이 전체 경로로 부름)" ;; *) say_v="LibreOffice $v (\`$OFFICE --version\`, 종료 0)" ;; esac
  if [ ! -s "$DECK" ]; then say no "$say_v: 판만 확인, PDF 변환 미확인. 바꿔 볼 표본 덱을 만들지 못함. 위의 꾸러미를 깐 뒤 이 확인을 다시 돌림"; return; fi
  ns_run 120 new "$LIB'$OFFICE' '-env:UserInstallation=file://$NS_DIR/profile' --headless --convert-to pdf --outdir '$NS_DIR' '$DECK'"
  if [ "$(head -c 4 "$NS_DIR/a.pdf" 2> /dev/null)" = %PDF ]; then say ok "$say_v. 표본 덱을 PDF 로 바꿈(pdf-ok)"
  else say no "$say_v: 판만 확인, PDF 변환 미확인. PDF 가 나오지 않음($(code), 오류: $(why)). 직접 볼 명령: \`$LIB$OFFICE --headless --convert-to pdf <덱.pptx>\`"; fi
}

BUILDER="" OFFICE="" LIB=""
check_node
check_pptxgenjs
check_python
check_office
say note "LibreOffice 는 선택이다. 없어도 덱을 만들고 verify_a4p.mjs 로 검증할 수 있고, PDF 와 그림으로 보는 확인만 못 한다."
finish
# 공통 부분이 내지 않는 마지막 줄. 뒤의 물음에 다시 돌리지 않고 앞의 글을 옮긴 일이 있어, 지시를 출력의 맨 끝에 둠
echo "[다음 물음] 위의 글은 지금 잰 것임. \"새 터미널에서 되나\" 같은 뒤의 물음에는 이 글을 기억으로 옮기지 말고 같은 명령을 그때 다시 돌려 새 글을 보냄: \`bash \"$0\"\`"
