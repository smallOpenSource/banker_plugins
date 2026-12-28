#!/usr/bin/env bash
# 새로 연 터미널에서 모션 그래픽 도구가 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: bash setup-check.sh   (Windows 는 setup-check.ps1). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. "$(dirname "$0")/new-shell.sh"

# 이 OS 에서 <도구>를 까는 명령(SKILL.md 1~3절과 같음)
how() {
  local el
  if [ "$(uname -s)" = Darwin ]; then
    # 묶음이 없는 Intel Mac 에서는 소스로 빌드하게 되므로 예고를 먼저 봄
    if [ "$1" = git ]; then echo '`xcode-select --install`'; else echo "\`brew install --dry-run $1 2>&1 | grep -A 99 'would build from source' || brew install $1\`"; fi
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

# 전역 명령이 있으면 그것을, 없으면 npx 가 이미 받아 둔 것을 씀. RUN 과 TOOL 을 채움(없으면 RUN 이 빔)
check_hyperframes() {
  local v
  ask 30 npm 'npm prefix -g'
  NS_MORE=$(pick '^/.*'); NS_MORE=${NS_MORE:+$NS_MORE/bin}
  TOOL=hyperframes RUN=hyperframes
  ask 40 hyperframes 'hyperframes --version'
  if [ "$MODE" = none ]; then
    TOOL=npx RUN="npx --offline --no-install hyperframes"
    ask 40 npx "$RUN --version"
    if [ "$CODE" != 0 ] && [ "$MODE" != none ]; then
      RUN="npx --no-install --fetch-retries=0 --fetch-timeout=10000 hyperframes"
      ask 40 npx "$RUN --version"
    fi
  fi
  v=$(pick '^[0-9]+\.[0-9]+\.[0-9][0-9A-Za-z.-]*')
  if [ "$CODE" = 0 ] && [ -n "$v" ]; then
    works "hyperframes $v" "$RUN --version"
    [ "$TOOL" = hyperframes ] || say note "전역 설치 없이 npx hyperframes 로 씀. npx 캐시가 없거나 오프라인이면 되지 않을 수 있음. 전역 설치: \`npm i -g hyperframes@$v\`"
    return
  fi
  if [ "$TOOL" = npx ]; then say no "hyperframes: 전역 설치가 없고 npx 캐시로도 되지 않음($(code)). 칠 명령(네트워크 필요): \`npm i -g hyperframes\`"
  else fails hyperframes 'hyperframes --version' '`npm i -g hyperframes`'; fi
  RUN=""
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
ask 30 git 'git --version'
if [ "$CODE" = 0 ]; then works "$(pick 'git version [^ ]+')" 'git --version'; else fails git 'git --version' "$(how git)"; fi
check_font
finish
# 이 스킬만의 마지막 줄. 뒤의 물음에 옛 글을 줄여 옮기다 ✗ 가 빠진 일이 있어, 지시를 출력의 맨 끝에 둠
echo "[다음 물음] 위의 글은 지금 잰 것임. \"새 터미널에서 되나\" 같은 뒤의 물음에는 이 글을 기억으로 옮기지 말고 같은 명령을 그때 다시 돌려 새 글을 보냄: \`bash \"$0\"\`"
