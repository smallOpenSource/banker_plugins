# 새로 연 터미널에서 되는지를 명령 하나씩 재고 [보낼 글] 을 짜는 공통 부분. setup-check.sh 가 읽어 씀(bash 3.2 부터).
# 정본은 motion-graphic-setup/scripts 다. 다른 스킬의 사본은 scripts/sync-adapter.js 가 맞춘다.
# 명령마다 로그인 셸을 따로 띄우고 시간 제한을 두므로, 하나가 죽거나 멈춰도 나머지를 끝까지 잰다.

case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) exec powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$(dirname "$0")/setup-check.ps1")" ;;
esac
NS_DIR=$(mktemp -d "${TMPDIR:-/tmp}/banker-check.XXXXXX") || exit 2
trap 'rm -rf "$NS_DIR"' EXIT
trap 'exit 130' INT TERM
NS_CLEAN=/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin   # 나머지는 새 셸의 설정 파일이 더함
NS_MORE=""                                                              # 까는 도구가 쓰는 폴더. setup-check.sh 가 더함

case "${SHELL:-}" in
  */zsh) NS_SHELL=$SHELL ;;
  */bash) NS_SHELL=$SHELL ;;
  *) if [ "$(uname -s)" = Darwin ]; then NS_SHELL=/bin/zsh; else NS_SHELL=bash; fi ;;
esac
command -v "$NS_SHELL" > /dev/null 2>&1 || NS_SHELL=bash
case "$NS_SHELL" in
  *zsh) NS_RC="~/.zshrc" ;;
  *) if [ "$(uname -s)" = Darwin ]; then NS_RC="~/.bash_profile"; else NS_RC="~/.bashrc"; fi ;;
esac

# 터미널에서 떼어 돌림. 대화형 셸이 뒤에서 터미널을 기다리며 멈추지 않고, 한 번에 끌 수 있음
ns_detach() {
  if command -v setsid > /dev/null 2>&1; then exec setsid "$@"; fi
  if command -v perl > /dev/null 2>&1; then exec perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or exit 127' "$@"; fi
  exec "$@"
}

# ns_run <초> <new|now> <명령>: 새 셸에서 돌려 OUT 과 CODE 를 채움. new 는 설정 파일이 만든 PATH, now 는 이 세션의 PATH 도 앞에 둠
ns_run() {
  local limit=$1 mode=$2 file="$NS_DIR/out" pid end text
  text="set +m 2>/dev/null; [ -n \"\${NS_PATH:-}\" ] && PATH=\"\$NS_PATH:\$PATH\"; echo '@@banker begin'
{ $3
}
printf '\n@@banker end %s\n' \$?"
  if [ "$mode" = new ]; then
    set -- env -u NS_PATH -u NODE_PATH -u LD_LIBRARY_PATH -u HYPERFRAMES_FFMPEG_PATH -u HYPERFRAMES_FFPROBE_PATH "PATH=$NS_CLEAN"
  else
    set -- env "NS_PATH=$PATH:${NS_MORE:+$NS_MORE:}/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"
  fi
  ( cd "$HOME" 2> /dev/null || cd /; ns_detach "$@" "$NS_SHELL" -lic "$text" ) < /dev/null > "$file" 2>&1 &
  pid=$!; end=$((SECONDS + limit)); CODE=""
  while kill -0 "$pid" 2> /dev/null; do
    if [ "$SECONDS" -ge "$end" ]; then
      kill -9 -- "-$pid" 2> /dev/null || kill -9 "$pid" 2> /dev/null
      CODE="${limit}초 안에 끝나지 않아 멈춤"
    fi
    sleep 0.1
  done
  { wait "$pid"; } 2> /dev/null; end=$?
  OUT=$(LC_ALL=C sed -n '/^@@banker begin/,/^@@banker end/p' "$file" | LC_ALL=C sed -e '/^@@banker /d' -e "s/$(printf '\033')\[[0-9;]*m//g" -e 's#://[^/@ ]*@#://#g' | LC_ALL=C tr -d '\r')
  [ -n "$CODE" ] || CODE=$(LC_ALL=C sed -n 's/^@@banker end \([0-9]*\)$/\1/p' "$file" | tail -n 1)
  [ -n "$CODE" ] || CODE="셸이 끝까지 돌지 못함, 종료 $end"
}

# ask <초> <도구> <명령>: OUT, CODE 와 함께 도구의 자리(AT)와 MODE 를 채움
#   new: 새 셸에서 찾음, now: 이 세션의 PATH 에서만 찾음, path: 깔려 있으나 어느 PATH 에도 없음, none: 없음
ask() {
  local mode
  for mode in new now; do
    ns_run "$1" "$mode" "if NS_AT=\$(command -v $2); then echo \"\$NS_AT\"; $3
else echo; false; fi"
    AT=$(printf '%s\n' "$OUT" | sed -n 1p); OUT=$(printf '%s\n' "$OUT" | sed 1d); MODE=$mode
    case "$CODE" in *[!0-9]*) return ;; esac
    [ -n "$AT" ] && break
  done
  if [ -z "$AT" ]; then MODE=none; return; fi
  [ "$MODE" = new ] && return
  case ":$PATH:" in *":${AT%/*}:"*) ;; *) MODE=path ;; esac
}

pick() { printf '%s\n' "$OUT" | LC_ALL=C grep -oE -- "$1" | head -n 1; }
# 실패한 명령의 오류 한 줄
why() {
  local line
  line=$(printf '%s\n' "$OUT" | LC_ALL=C grep -iE 'error|fatal|not found|cannot|no such|denied|failed|heap' | head -n 1)
  [ -n "$line" ] || line=$(printf '%s\n' "$OUT" | LC_ALL=C grep '[^[:space:]]' | tail -n 1)
  line="${line#"${line%%[![:space:]]*}"}"
  printf '%s' "${line:0:200}"
}
code() { case "$CODE" in *[!0-9]*) printf '%s' "$CODE" ;; *) printf '종료 %s' "$CODE" ;; esac; }
# 있던 PATH 를 두고 폴더 하나만 앞에 더하는 줄
add_path() { printf "\`echo 'export PATH=\"%s:\$PATH\"' >> %s\`" "${AT%/*}" "$NS_RC"; }

# say <ok|if|no|note> <글>
say() { printf -- '- %s\n' "$2" >> "$NS_DIR/$1"; }
# works <이름과 판> <돌린 명령>: 종료 0 인 것을 MODE 에 맞는 목록에 적음
works() {
  local ran; ran=$(printf '%s (`%s`, 종료 0)' "$1" "$2")
  case "$MODE" in
    new) say ok "$ran" ;;
    now) say if "$ran. 새 터미널에서 명령을 찾지 못하면 칠 명령: $(add_path)" ;;
    *) say no "$ran: 깔려 있으나 PATH 에 없어 전체 경로 $AT 로만 됨. 칠 명령: $(add_path)" ;;
  esac
}
# fails <이름> <돌린 명령> <칠 명령>
fails() {
  if [ "$MODE" = none ]; then say no "$1: 명령을 찾지 못함. 칠 명령: $3"; return; fi
  local line; line=$(why)
  say no "$(printf '%s: `%s` %s%s. 칠 명령: %s' "$1" "$2" "$(code)" "${line:+, 오류: $line}" "$3")"
}

part() { [ -s "$NS_DIR/$1" ] && { printf '\n%s\n' "$2"; cat "$NS_DIR/$1"; }; return 0; }
# finish [setup-check.sh 가 받은 인자]: 보낼 글을 내고, 맨 끝에 뒤의 물음에 다시 돌릴 명령을 적음(앞의 글을 기억으로 옮기다 틀린 일이 있음)
finish() {
  echo "[보낼 글]"
  echo "새 터미널 확인: $(date '+%Y-%m-%d %H:%M'), 명령마다 \`${NS_SHELL##*/} -lic\` 셸을 새로 띄워 잼"
  part ok "새 터미널에서 되는 것"
  part if "이 세션의 PATH 에는 있으나 새 셸의 설정 파일에는 없는 것(이 세션과 같은 환경에서 연 터미널에서만 됨)"
  part no "안 되는 것"
  say note "이미 열려 있던 터미널은 옛 PATH 를 씀. 새로 연 터미널에서 씀"
  part note "알아 둘 것"
  echo "[보낼 글 끝]"
  echo "[다음 물음] 위의 글은 지금 잰 것임. \"새 터미널에서 되나\" 같은 뒤의 물음에는 이 글을 기억으로 옮기지 말고 같은 명령을 그때 다시 돌려 새 글을 보냄: \`bash \"$0\"${1:+ $1}\`"
}
