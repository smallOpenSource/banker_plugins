#!/usr/bin/env bash
# 새로 연 터미널에서 vertical-pptx 가 쓰는 것들이 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: bash setup-check.sh   (Windows 는 setup-check.ps1). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. "$(dirname "$0")/new-shell.sh"
HERE=$(cd "$(dirname "$0")" && pwd)
DECK="$NS_DIR/a.pptx"

check_node() {
  ask 30 node 'node -v'
  if [ "$CODE" = 0 ]; then works "node $(pick 'v[0-9]+[0-9.]*')" 'node -v'
  else fails 'node(필수. verify_a4p.mjs 가 씀)' 'node -v' "$(if [ "$(uname -s)" = Darwin ]; then echo "\`bash \"$HERE/brew-bottle.sh\" node\` (종료 3 이면 깔지 않은 것이니 setup-node 스킬을 부름)"; else echo '없음(배포판마다 다름). setup-node 스킬을 부름'; fi)"; fi
}

# 전역, 없으면 이 폴더의 pptxgenjs 로 표본 덱을 만듦. 되면 BUILDER 를 채우고, 안 되면 까닭을 NODE_WHY 에 둠
check_pptxgenjs() {
  local root
  ask 30 npm 'npm root -g'
  root=$(pick '^/.*')
  if [ "$CODE" != 0 ] && [ "$MODE" != none ]; then say no "전역 폴더 확인: \`npm root -g\` $(code), 오류: $(why). 전역의 pptxgenjs 는 확인하지 못함. 다시 볼 명령: \`npm root -g\`"; fi
  [ -n "$root" ] || NODE_WHY=", 전역은 확인하지 못함"
  for root in ${root:+"$root"} "$PWD/node_modules"; do
    ask 60 node "node '$HERE/sample-deck.cjs' '$DECK' '$root'"
    if [ "$CODE" = 0 ] && [ -s "$DECK" ]; then
      BUILDER=$(pick 'pptxgenjs [0-9][^ ]*')
      if [ "$root" = "$PWD/node_modules" ]; then works "$BUILDER, $PWD 에만 깔려 그 폴더에서 만들 때만 씀. 표본 덱을 만듦" 'node sample-deck.cjs'
      else works "$BUILDER, 전역. 표본 덱을 만듦" 'node sample-deck.cjs'; fi
      return
    fi
    case "$MODE $CODE" in
      none*) NODE_WHY=", node 명령을 찾지 못함"; return ;;
      *" 3") NODE_WHY="$NODE_WHY, $root 에 없음" ;;
      *) fails "pptxgenjs($root)" 'node sample-deck.cjs' '`npm i -g pptxgenjs@4`'; NODE_WHY="$NODE_WHY, $root 의 것은 표본 덱을 만들지 못함" ;;
    esac
  done
}

# check_python 이 본 python 마다 python-pptx 를 쓰지 못하는 까닭을 PY_WHY 에 둠. @py 줄은 sample-deck.py 가 냄
python_why() {
  local tag a b c p="" last="" high="" bad="" low=""
  while read -r tag a b c; do
    case "$tag $a" in
      @try*) p=$a last="" ;;
      "@py low") low="$low, $p(Python $b)의 판이 3.9 미만"; p="" ;;
      "@py none") high="$high, $p(Python $b)에 pptx 모듈이 없음"; p="" ;;
      @py*) high="$high, $p(Python $b)에 pptx 모듈은 있으나 표본 덱을 만들지 못함(오류: $c)"; p="" ;;
      @end*) [ -z "$p" ] || bad="$bad, $p 이름의 명령은 있으나 Python 이 돌지 않아 판을 모름(종료 $a${last:+, 오류: $last})"; p="" ;;
      " ") ;;
      *) last="$tag $a $b $c" last="${last:0:200}" ;;
    esac
  done < <(printf '%s\n' "$OUT")
  case "$CODE" in *[!0-9]*) bad="$bad, ${p:+$p 부터는 }재지 못함($CODE)" ;; esac
  [ -z "$high" ] || low=""
  PY_WHY="$high$bad$low"
  PY_WHY=${PY_WHY:-", python3 과 python3.9~3.13 명령을 찾지 못함"}
}

# python-pptx. 배포판의 python3 은 낮을 수 있어 판 붙은 이름부터 봄
check_python() {
  local mode v deck="$NS_DIR/py.pptx"
  for mode in new now; do
    ns_run 60 "$mode" "P=''; for p in python3.13 python3.12 python3.11 python3.10 python3.9 python3; do command -v \$p > /dev/null || continue; echo \"@try \$p\"; \$p '$HERE/sample-deck.py' '$deck' && P=\$p && break; echo \"@end \$?\"; done; [ -n \"\$P\" ] && echo \"by \$P\" && command -v \$P"
    [ "$CODE" = 0 ] && [ -s "$deck" ] && break
  done
  v=$(pick 'python-pptx [0-9][^ ]*')
  if [ "$CODE" = 0 ] && [ -s "$deck" ]; then
    MODE=$mode; AT=$(printf '%s\n' "$OUT" | tail -n 1)
    works "$v, 표본 덱을 만듦" "$(pick '^by .*' | cut -c4-) sample-deck.py"
    [ -s "$DECK" ] || cp "$deck" "$DECK"
    BUILDER=${BUILDER:-$v}
    return
  fi
  python_why
  if [ -n "$BUILDER" ]; then say note "python-pptx 는 쓸 수 없음. 까닭: ${PY_WHY#, }. 빌더는 둘 중 하나면 충분해 pptxgenjs 로 만들면 됨. 칠 명령은 없음(깔 필요가 없음)"
  else say no "덱을 만드는 꾸러미: 되는 것을 찾지 못함. pptxgenjs: ${NODE_WHY#, }. python-pptx: ${PY_WHY#, }. 하나면 충분함. 칠 명령: \`npm i -g pptxgenjs@4\`"; fi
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
  else say no "$say_v: 판만 확인, PDF 변환 미확인. PDF 가 나오지 않음($(code), 오류: $(why)). 새 격리 프로필로 바꿔 본 결과임. 직접 볼 명령: \`$LIB$OFFICE --headless --convert-to pdf <덱.pptx>\`"; TRIED=1; fi
}

# 글을 받아 두고 임시 폴더를 지운 뒤, 지워졌는지 본 대로 "알아 둘 것" 의 끝에 넣음. 지우지 않은 폴더를 지웠다고 답한 일이 있음
send_result() {
  local all line gone="지움(지운 뒤 없는 것을 봄)"
  all=$(finish)
  for line in 1 2 3 4 5; do rm -rf "$NS_DIR" 2> /dev/null; [ -e "$NS_DIR" ] || break; sleep 0.2; done   # 막 끈 프로세스가 아직 쓰고 있을 수 있음
  [ ! -e "$NS_DIR" ] || gone="지우지 못함. 남은 경로: $NS_DIR. 칠 명령: \`rm -rf \"$NS_DIR\"\`"
  printf '%s\n' "$all" | while IFS= read -r line; do
    [ "$line" != "[보낼 글 끝]" ] || echo "- 이 확인이 쓴 임시 폴더(표본 덱, 격리 프로필): $gone"
    printf '%s\n' "$line"
  done
}

BUILDER="" NODE_WHY="" PY_WHY="" OFFICE="" LIB="" TRIED=""
check_node
check_pptxgenjs
check_python
check_office
say note "LibreOffice 는 선택이다. 없어도 덱을 만들고 verify_a4p.mjs 로 검증할 수 있고, PDF 와 그림으로 보는 확인만 못 한다."
while IFS= read -r line; do say note "$line"; done < <(bash "$(dirname "$0")/brew-bottle.sh" --why node)   # setup-node 로 깔았어도 까닭을 남김
send_result
# 이 스킬만의 마지막 줄. 변환이 안 되자 명령을 짜서 두 번 더 해 보고, 그때 만든 폴더를 지우지 않고 지웠다고 적은 일이 있어, 지시를 출력의 맨 끝에 둠
[ -z "$TRIED" ] || echo "[적을 때] PDF 변환은 위에 적은 대로 이미 새 격리 프로필로 해 봤음. 덱을 만들거나 변환 명령을 짜서 다시 해 보지 않고 위의 글로 보고함"
echo "[적을 때] 지웠다는 말은 그 경로를 지운 명령이 종료 0 인 것만 적고, 따로 만든 임시 폴더가 남았으면 그 경로를 적음"
