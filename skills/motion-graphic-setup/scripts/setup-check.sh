#!/usr/bin/env bash
# 새로 연 터미널에서 모션 그래픽 도구가 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: bash setup-check.sh   (Windows 는 setup-check.ps1). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. "$(dirname "$0")/new-shell.sh"

# 이 OS 에서 <도구>를 까는 명령(SKILL.md 1~3절과 같음)
how() {
  local el
  if [ "$(uname -s)" = Darwin ]; then
    # 묶음이 없는 Intel Mac 에서 소스로 빌드하지 않게 함
    if [ "$1" = git ]; then echo '`xcode-select --install`'; else echo "\`bash \"$(cd "$(dirname "$0")" && pwd)/brew-bottle.sh\" $1\`"; fi
    return
  fi
  if command -v apt-get > /dev/null 2>&1; then
    if [ "$1" = node ]; then echo "없음(배포판의 판이 낮아 한 줄로 안 됨). setup-node 스킬을 부름"; else echo "\`sudo apt-get install -y $1\`"; fi
    return
  fi
  el=$(. /etc/os-release 2> /dev/null; echo "${VERSION_ID%%.*}")
  case "$1" in
    node) echo '`sudo dnf module reset -y nodejs && sudo dnf module enable -y nodejs:22 && sudo dnf install -y nodejs && { command -v npm >/dev/null || sudo dnf install -y npm; }`' ;;
    ffmpeg) echo "\`sudo dnf install -y https://download1.rpmfusion.org/free/el/rpmfusion-free-release-${el:-8}.noarch.rpm && sudo dnf config-manager --set-enabled $([ "${el:-8}" -ge 9 ] && echo crb || echo powertools) && sudo dnf install -y ffmpeg\`" ;;
    *) echo "\`sudo dnf install -y $1\`" ;;
  esac
}

check_node() {
  ask 30 node 'node -v'
  local v; v=$(pick 'v[0-9]+[0-9.]*')
  if [ "$CODE" != 0 ] || [ -z "$v" ]; then fails node 'node -v' "$(how node)"; return; fi
  if [ "$(echo "${v#v}" | cut -d. -f1)" -lt 22 ]; then say no "node $v: 22 미만이라 hyperframes 가 돌지 않음. 칠 명령: $(how node)"; return; fi
  works "node $v" 'node -v'
}

# ffmpeg 나 ffprobe 하나. 명령이 없으면 hyperframes 가 읽는 환경 변수와 이 폴더의 npm 폴백을 봄
check_ff() {
  local tool=$1 name=$2 v file
  ask 30 "$tool" "$tool -version"
  v=$(pick "$tool version [^ ]+")
  if [ "$CODE" = 0 ]; then works "${v:-$tool}" "$tool -version"; return; fi
  if [ "$MODE" != none ]; then fails "$tool" "$tool -version" "$(how ffmpeg)"; return; fi
  ns_run 30 new "\"\${$name:-/nonexistent}\" -version"
  v=$(pick "$tool version [^ ]+")
  if [ "$CODE" = 0 ]; then say ok "$v (\`\"\$$name\" -version\`, 종료 0). $tool 명령은 없고 hyperframes 만 이 환경 변수로 찾아 씀"; return; fi
  file=$(ls -d "${!name:-/nonexistent}" "$PWD"/node_modules/ffmpeg-static/"$tool" "$PWD"/node_modules/@ffprobe-installer/*/"$tool" 2> /dev/null | head -n 1)
  if [ -n "$file" ] && v=$("$file" -version 2> /dev/null | head -n 1) && [ -n "$v" ]; then
    say no "$tool: 명령이 없음. $file 은 있음(${v%% Copyright*}). hyperframes 가 새 터미널에서 찾게 칠 명령: \`echo 'export $name=\"$file\"' >> $NS_RC\`"
    return
  fi
  say no "$tool: 명령을 찾지 못함. 칠 명령: $(how ffmpeg)"
}

# 전역 명령이 있으면 그것을, 없으면 npx 가 받아 둔 것을 씀. RUN 과 TOOL 을 채움(없으면 RUN 이 빔)
check_hyperframes() {
  local v
  ask 30 npm 'npm prefix -g'
  NS_MORE=$(pick '^/.*'); NS_MORE=${NS_MORE:+$NS_MORE/bin}
  TOOL=hyperframes RUN=hyperframes
  ask 40 hyperframes 'hyperframes --version'
  if [ "$MODE" = none ]; then
    find_npx
  fi
  v=$(pick '^[0-9]+\.[0-9]+\.[0-9][0-9A-Za-z.-]*')
  if [ "$CODE" = 0 ] && [ -n "$v" ]; then
    works "hyperframes $v" "$RUN --version"
    [ "$TOOL" = hyperframes ] || npx_note "$v"
    return
  fi
  if [ "$TOOL" = npx ]; then npx_fails
  else fails hyperframes 'hyperframes --version' '`npm i -g hyperframes`'; fi
  RUN=""
}

# npx 가 이미 받아 둔 것을 찾음. npx 는 적은 글(hyperframes, hyperframes@latest)마다 자리를 따로 두어 하나만 되는 일이 있음
# 받아 둔 것이 없다고 답한 글(MISSING)은 다시 재지 않음
find_npx() {
  local try end=$((SECONDS + 40))   # 이 뒤로는 새로 재지 않으므로 모두 80초 안에 끝남
  TOOL=npx MISSING=" "
  for try in "npx --offline --no-install hyperframes" "npx --no-install --fetch-retries=0 --fetch-timeout=10000 hyperframes" \
    "npx --offline --no-install hyperframes@latest" "npx --no-install --fetch-retries=0 --fetch-timeout=10000 hyperframes@latest"; do
    case "$MISSING" in *" ${try##* } "*) continue ;; esac
    RUN=$try
    ask 40 npx "$RUN --version"
    case "$MODE $CODE" in none* | *" 0" | *" "*[!0-9]*) break ;; esac   # npx 가 없음, 됨, 멈춤
    [ -z "$(pick 'npx canceled due to missing packages')" ] || MISSING="$MISSING${try##* } "
    [ "$SECONDS" -lt "$end" ] || break
  done
}
npx_note() {   # npx_note <판>
  local how='npx hyperframes 로 씀. npx 캐시가 없거나 오프라인이면 되지 않을 수 있음'
  case "$RUN $MISSING" in
    *"@latest  hyperframes "*) how='npx hyperframes@latest 로는 됨. `npx hyperframes` 는 npx 가 자리를 따로 두어 처음 부를 때 다시 깖(네트워크 필요)' ;;
    *@latest*) how='npx hyperframes@latest 로는 됨. `npx hyperframes` 로는 되지 않음' ;;
  esac
  say note "전역 설치 없이 $how. 전역 설치: \`npm i -g hyperframes@$1\`"
}
npx_fails() {
  local rest='. `npx hyperframes@latest` 는 시간이 모자라 재지 못함'
  case "$MODE $RUN" in none* | *@latest) rest="" ;; esac
  say no "hyperframes: 전역 설치가 없고 npx 캐시로도 되지 않음($(code))$rest. 칠 명령(네트워크 필요): \`npm i -g hyperframes\`"
}

# note_docker <✗ 줄들>: 로컬 렌더에는 Docker 가 필요 없어, ✗ 여도 알아 둘 것에 한 줄로 적음
note_docker() {
  local state
  case "$(printf '%s\n' "$1" | grep '^Docker ')" in "") return ;; "Docker running "*) state="깔려 있으나 꺼져 있음" ;; *) state="없음" ;; esac
  say note "Docker: $state(진단이 ✗ 로 표시함). \`hyperframes render --docker\` 를 쓸 때만 필요함"
}

# doctor 는 빠진 것이 있어도 종료 0 이라, 필요한 것의 ✗ 가 없을 때만 되는 것에 적음. 새 판 안내, 선택 항목, Docker 의 ✗ 는 세지 않음
check_doctor() {
  local bad names line marks
  if [ -z "$RUN" ]; then say no "hyperframes 진단(doctor)과 스킬셋: hyperframes 가 없어 확인하지 못함. 위의 명령 뒤에 칠 명령: \`hyperframes skills update && hyperframes doctor\`"; return; fi
  ask 120 "$TOOL" "$RUN doctor"
  marks=$(printf '%s\n' "$OUT" | grep '✗' | sed -E 's/^[[:space:]]*✗[[:space:]]*//' | grep -vE '^Version |[Oo]ptional')
  bad=$(printf '%s\n' "$marks" | grep -v '^Docker ')
  # 이름은 16칸에 맞춰 나오고, 더 긴 이름 뒤에는 공백이 하나뿐임
  names=$(printf '%s\n' "$bad" | sed -E 's/[[:space:]]{2,}.*//; s/^(.{16}[^ ]?) .*/\1/' | tr '\n' ',' | sed 's/,$//; s/,/, /g')
  if [ "$CODE" != 0 ]; then fails "hyperframes 진단" "$RUN doctor" "\`$RUN doctor\`"
  elif [ -n "$bad" ]; then say no "hyperframes 진단: \`$RUN doctor\` 종료 0 이지만 ✗ 표시가 있음: $names. 고친 뒤 다시 칠 명령: \`$RUN doctor\`"
  else works "hyperframes 진단" "$RUN doctor"; fi
  printf '%s\n' "$bad" | grep . | sed -E 's/[[:space:]]+/ /g' > "$NS_DIR/bad"
  while IFS= read -r line; do
    case "$line" in Chrome*) line="$line. 칠 명령: \`$RUN browser ensure\`" ;; *) line="$line. 자세히 볼 명령: \`$RUN doctor\`" ;; esac
    say no "진단이 ✗ 로 표시한 것: $line"
  done < "$NS_DIR/bad"
  note_docker "$marks"
  line=$(printf '%s\n' "$OUT" | grep '✓ Chrome' | sed -E 's/^.*Chrome[[:space:]]+//')
  [ -z "$line" ] || say note "hyperframes 가 찾은 브라우저: $line (띄워 보지는 않음)"
}

check_skills() {
  [ -n "$RUN" ] || return 0
  ask 60 "$TOOL" "$RUN skills check"
  if [ "$CODE" = 0 ]; then works "hyperframes 스킬셋" "$RUN skills check"
  elif printf '%s\n' "$OUT" | grep -qiE 'fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN'; then say no "hyperframes 스킬셋: GitHub 에 닿지 못해 있는지 확인하지 못함(\`$RUN skills check\` $(code)). 네트워크가 될 때 칠 명령: \`$RUN skills check\`"
  else fails "hyperframes 스킬셋" "$RUN skills check" "\`$RUN skills update\`"; fi
}

# 첫 실행만 보내지 않는다는 hyperframes 의 안내를 "아무것도 보내지 않았다" 로 옮긴 일이 있음. telemetry 명령은 스스로는 보내지 않음
note_usage() {
  local state="지금 상태는 읽지 못함"
  [ -n "$RUN" ] || return 0
  ask 40 "$TOOL" "$RUN telemetry status"
  case "$CODE $(pick 'Status:.*(enabled|disabled)')" in
    "0 "*disabled) say note "hyperframes 의 사용 데이터 보내기: 꺼져 있음(\`$RUN telemetry status\`)"; return ;;
    "0 "*enabled) state="지금 켜져 있음" ;;
  esac
  say note "hyperframes 의 사용 데이터 보내기: $state. 첫 실행은 보내지 않는다는 안내가 나와도 그 뒤의 명령은 보낼 수 있어, 이번 설치와 확인에서 돌린 명령도 보냈을 수 있음. 끄는 명령: \`$RUN telemetry disable\`(환경 변수 \`HYPERFRAMES_NO_TELEMETRY=1\` 로도 꺼짐)"
}

check_font() {
  [ "$(uname -s)" = Linux ] || return 0
  ns_run 30 new "fc-list ':charset=ac00' file"
  if [ "$CODE" = 0 ] && [ -n "$(pick '/.*')" ]; then say ok "한글 글꼴 $(printf '%s\n' "$OUT" | grep -c /)개 (\`fc-list ':charset=ac00' file\`, 종료 0)"; return; fi
  if command -v apt-get > /dev/null 2>&1; then set -- "sudo apt-get install -y fontconfig fonts-noto-cjk"; else set -- "sudo dnf install -y fontconfig google-noto-sans-cjk-ttc-fonts"; fi
  say no "한글 글꼴: 찾지 못함($(code)). 글자가 오류 없이 빈칸으로 렌더됨. 칠 명령: \`$1\`"
}

check_node
check_ff ffmpeg HYPERFRAMES_FFMPEG_PATH
check_ff ffprobe HYPERFRAMES_FFPROBE_PATH
check_hyperframes
check_doctor
check_skills
note_usage
ask 30 git 'git --version'
if [ "$CODE" = 0 ]; then works "$(pick 'git version [^ ]+')" 'git --version'; else fails git 'git --version' "$(how git)"; fi
check_font
while IFS= read -r line; do say note "$line"; done < <(bash "$(dirname "$0")/brew-bottle.sh" --why node ffmpeg)   # 폴백으로 깔았어도 까닭을 남김
finish
