#!/usr/bin/env bash
# Linux 의 커널 설정(userns, apparmor)과 AppArmor 프로필(bwrap-profile)을 필요할 때만 바꾸고, rust 를 깔고(rust 단계만 내려받음), git safe.directory 와 Codex, Claude Code 의 샌드박스 설정을 적음. 단계마다 한 일이나 하지 못한 까닭을 `답에 그대로 옮길 줄:` 하나로 냄(rust 는 rustup 이 고친 셸 설정 파일마다 한 줄 더).
# 쓰기: bash configure.sh <userns|bwrap-profile|apparmor|rust|git|codex|claude>...   (PowerShell 은 configure.ps1, 앞의 셋은 없음). 종료 0 은 했거나 할 것이 없음(git 이 없어 건너뛴 것도), 1 은 하지 못한 단계가 있음
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/rc-lines.sh"
export PYTHON_MANAGER_AUTOMATIC_INSTALL=false   # Windows 의 py 가 없는 판을 내려받지 않게

say() { printf '답에 그대로 옮길 줄: %s\n' "$1"; }
# 이 스킬이 바꾼 것의 기록(단계, 대상, 때, 한 일, 되돌리는 법을 탭으로 나눈 줄). 다시 돌렸을 때 앞서 이 스킬이 바꾼 것인지 아는 근거. 두 파이썬도 같은 파일을 씀(sandbox_record.py)
RECORD="${XDG_CONFIG_HOME:-$HOME/.config}/banker/setup-sandbox.tsv"
NEW="이 스킬이 바꾼 기록은 없음"
# 남기지 못해도 이미 바꾼 뒤이므로 실패로 보지 않음
record() { { mkdir -p "${RECORD%/*}" && printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$(date '+%Y-%m-%d %H:%M')" "$3" "$4" >> "$RECORD"; } 2> /dev/null || :; }
# recall <단계> <대상>: 마지막 기록을 WHEN, WHAT, BACK 에 둠. 없으면 1
recall() {
  local step target when what back
  WHEN=""
  [ -r "$RECORD" ] || return 1
  while IFS=$'\t' read -r step target when what back; do
    if [ "$step" = "$1" ] && [ "$target" = "$2" ] && [ -n "$back" ]; then WHEN=$when WHAT=$what BACK=$back; fi
  done < "$RECORD"
  [ -n "$WHEN" ]
}
last() { printf '%s\n' "$1" | sed '/^[[:space:]]*$/d' | tail -n 1; }

# 샌드박스가 쓸 커널 설정. 지금 값이 모자랄 때만 올리고, 바꾼 것은 되돌리는 명령까지 찍음
CONF="/etc/sysctl.d/99-userns.conf"
NL='
'
# 관리자 명령의 머리말. sudo 가 없는 root 면 비움
admin() { ADMIN="sudo "; if ! command -v sudo > /dev/null 2>&1 && [ "$(id -u)" = 0 ]; then ADMIN=""; fi; }
# enough <키> <바라는 값> <값>. 사용자 네임스페이스 수는 더 커도 됨
enough() {
  case "$3" in '' | *[!0-9]*) return 1 ;; esac
  case "$1" in user.max_user_namespaces) [ "$3" -ge "$2" ] ;; *) [ "$3" = "$2" ] ;; esac
}
read_conf() { [ ! -e "$CONF" ] || cat "$CONF" 2> /dev/null || $ADMIN cat "$CONF" 2> /dev/null; }
# 그 파일에 적힌 값. 같은 키가 여럿이면 뒤의 것이 이김
conf_value() { read_conf | sed -n "s/^[[:space:]]*-\{0,1\}${1//./\\.}[[:space:]]*=[[:space:]]*\([^[:space:]]*\)[[:space:]]*\$/\1/p" | tail -n 1; }

# 충분한 키의 지금 값이 앞서 이 스킬이 올린 값이면 그때의 되돌리는 명령을 AGAIN 에 더함
kernel_again() {
  local how
  recall kernel "$1" || return 0
  case "$WHAT" in *" 에서 $2 "*) ;; *) return 0 ;; esac
  how="그것을 되돌리는 명령: \`$BACK\`"
  case "$AGAIN" in *"$how"*) how="바로 앞의 명령이 이것도 되돌림" ;; esac
  AGAIN="$AGAIN. 앞서 이 스킬이 바꾼 것: $WHAT(바꾼 때: $WHEN). $how"
}

# kernel_key <키> <바라는 값>: 결과를 KEPT, GONE, UNREAD, DID, FAILED 에 더함
kernel_key() {
  local key=$1 want=$2 at="/proc/sys/${1//.//}" old listed out code
  if [ ! -e "$at" ]; then GONE="$GONE, \`$key\`"; return; fi
  old=$(cat "$at" 2> /dev/null)
  case "$old" in '' | *[!0-9]*) UNREAD="$UNREAD, \`$key\`"; return ;; esac
  if enough "$key" "$want" "$old"; then KEPT="$KEPT, \`$key\` 는 $old"; kernel_again "$key" "$old"; return; fi
  listed=$(conf_value "$key")
  if enough "$key" "$want" "$listed"; then want=$listed; else ADD="$ADD$key=$want$NL"; fi
  out=$($ADMIN sysctl -w "$key=$want" 2>&1); code=$?
  if [ "$(cat "$at" 2> /dev/null)" = "$want" ]; then
    case "$want" in 1) want="1 로" ;; *) want="$want 으로" ;; esac
    want="\`$key\` 를 $old 에서 $want"
    DID="$DID, $want" UNDO="$UNDO $key=$old" KEYS="$KEYS$key $want$NL"
  else
    ADD=${ADD%"$key=$want$NL"}
    FAILED="$FAILED, \`$key\` 는 그대로 $old(\`${ADMIN}sysctl -w $key=$want\`, 종료 $code, 오류: $(last "$out"))"
  fi
}

# 올린 값을 파일 끝에 더함. 있던 줄은 덮지 않음. 적은 결과는 NOTE, 파일을 되돌리는 명령은 UNDO_FILE
kernel_save() {
  local lead="" made="" out code line lines="" cut=""
  if [ -z "$ADD" ]; then NOTE="$CONF(이미 적혀 있어 바꾸지 않음)"; return 0; fi
  [ -e "$CONF" ] || made=1
  [ -z "$(read_conf | tail -c 1)" ] || lead=$NL
  while IFS= read -r line; do
    lines="$lines && echo '$line' | ${ADMIN}tee -a $CONF" cut="$cut -e '/^${line//./\\.}\$/d'"
  done <<< "${ADD%"$NL"}"
  [ -z "$lead" ] || lines=" && echo | ${ADMIN}tee -a $CONF$lines"
  out=$(printf '%s%s' "$lead" "$ADD" | $ADMIN tee -a "$CONF" 2>&1 > /dev/null); code=$?
  if [ "$code" != 0 ]; then
    NOTE="$CONF 에 적지 못함(종료 $code, 오류: $(last "$out")). 다시 시작하면 사라짐. 적을 명령: \`${lines# && }\`"
    return 1
  fi
  NOTE="$CONF(이번에 줄을 더함. 있던 줄은 그대로임)" UNDO_FILE="${ADMIN}sed -i$cut $CONF; "
  # 만든 파일도 뒤에 다른 줄이 더해졌을 수 있어, 비었을 때만 지움
  [ -z "$made" ] || NOTE="$CONF(이번에 만듦)" UNDO_FILE="$UNDO_FILE[ -s $CONF ] || ${ADMIN}rm $CONF; "
}

# do_kernel <단계> <키=값>...
do_kernel() {
  local step=$1 kv kept="" bad=0 ADMIN KEPT="" GONE="" UNREAD="" DID="" FAILED="" ADD="" UNDO="" UNDO_FILE="" NOTE="" AGAIN="" KEYS=""
  shift
  if [ "$(uname -s)" != Linux ]; then say "커널 설정: 바꾸지 않음(Linux 가 아님)"; return 0; fi
  admin
  for kv in "$@"; do kernel_key "${kv%%=*}" "${kv#*=}"; done
  [ -z "$KEPT" ] || kept=". 지금 값으로 됨: ${KEPT#, }"
  [ -z "$GONE" ] || kept="$kept. 이 커널에 없는 키: ${GONE#, }"
  [ -z "$UNREAD" ] || { kept="$kept. 지금 값을 읽지 못한 키: ${UNREAD#, }"; bad=1; }
  # 나머지 키는 바꾼 줄이나 바꾸지 못한 줄에 이어 적음. 따로 "바꾸지 않음" 이라고 내면 서로 어긋나 보임
  if [ -z "$DID$FAILED" ]; then say "커널 설정: ${AGAIN:+이번에는 }바꾸지 않음$kept$AGAIN"; return $bad; fi
  if [ -n "$DID" ]; then
    kernel_save || bad=1
    UNDO="$UNDO_FILE${ADMIN}sysctl -w$UNDO"
    say "커널 설정: 바꿈: ${DID#, }. 파일: $NOTE$kept. 되돌리는 명령: \`$UNDO\`$AGAIN"
    while read -r kv kept; do record kernel "$kv" "$kept" "$UNDO"; done <<< "${KEYS%"$NL"}"
    kept="" AGAIN=""
  fi
  [ -z "$FAILED" ] || { say "커널 설정: 바꾸지 못함: ${FAILED#, }. 관리자 권한이 필요함$kept$AGAIN. 다시 칠 명령: \`bash \"$HERE/configure.sh\" $step\`"; bad=1; }
  return $bad
}

# bwrap 에만 userns 를 허용하는 AppArmor 프로필. 막고 있을 때만 만들고, 있던 프로필은 덮거나 겹치지 않음
PROFILES="/etc/apparmor.d"
PROFILE_TEXT='abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}'
read_any() { cat "$1" 2> /dev/null || $ADMIN cat "$1" 2> /dev/null; }
# /usr/bin/bwrap 에 붙는 다른 프로필을 OTHERS 에 모음. AppArmor 가 읽지 않는 하위 폴더, disable 에 든 것, 꾸러미가 남긴 사본은 뺌
other_profiles() {
  local f name
  for f in "$PROFILES"/*; do
    name=${f##*/}
    case "$name" in bwrap | *~ | *.dpkg-* | *.rpmnew | *.rpmsave) continue ;; esac
    if [ ! -f "$f" ] || [ -L "$PROFILES/disable/$name" ] || [ -e "$PROFILES/disable/$name" ]; then continue; fi
    read_any "$f" | grep -E '^[[:space:]]*(profile[[:space:]]+([^[:space:]]+[[:space:]]+)?)?"?[/@][^[:space:]]*bwrap([],})*"][^[:space:]]*)?([[:space:]].*)?\{[[:space:]]*(#.*)?$|^[[:space:]]*@\{[A-Za-z_]+\}[[:space:]]*\+?=.*/bwrap([[:space:]]|$)' \
      | grep -qvE '[[:space:]"]/(usr/local|opt|snap|home)/|^/(usr/local|opt|snap|home)/' && OTHERS="$OTHERS, $f"
  done
}

# profile_make <파일>: 만들어 커널에 올림. 올리지 못하면 만든 파일을 지움
profile_make() {
  local out code undo what="만들지 못함(\`${ADMIN}tee $1\`"
  out=$(printf '%s\n' "$PROFILE_TEXT" | $ADMIN tee "$1" 2>&1 > /dev/null); code=$?
  if [ "$code" = 0 ]; then
    what="커널에 올리지 못함(\`${ADMIN}apparmor_parser -r $1\`"
    out=$($ADMIN apparmor_parser -r "$1" 2>&1); code=$?
  fi
  if [ "$code" = 0 ]; then
    undo="${ADMIN}apparmor_parser -R $1; ${ADMIN}rm $1"
    say "AppArmor 프로필: 만들어 커널에 올림: $1(bwrap 에만 userns 를 허용함). 되돌리는 명령: \`$undo\`"
    record profile "$1" "만들어 커널에 올림" "$undo"
    return 0
  fi
  what="$what, 종료 $code, 오류: $(last "$out"))"
  [ ! -e "$1" ] || $ADMIN rm "$1" 2> /dev/null
  if [ -e "$1" ]; then what="$what. 만든 파일이 남음. 지울 명령: \`${ADMIN}rm $1\`"; else what="$what. 남은 파일 없음"; fi
  say "AppArmor 프로필: $what. 다시 칠 명령: \`bash \"$HERE/configure.sh\" bwrap-profile\`"
  return 1
}

# 막고 있으면 0. 아니면 까닭을 적고 1(필요 없음)이나 2(모름)
profile_needed() {
  local key=kernel.apparmor_restrict_unprivileged_userns at old
  at="/proc/sys/${key//.//}"
  if [ "$(uname -s)" != Linux ]; then say "AppArmor 프로필: 만들지 않음(Linux 가 아님)"; return 1; fi
  if [ ! -e "$at" ]; then say "AppArmor 프로필: 필요 없어 만들지 않음(\`$key\` 가 이 커널에 없음)"; return 1; fi
  old=$(cat "$at" 2> /dev/null)
  case "$old" in
    0) say "AppArmor 프로필: 필요 없어 만들지 않음(\`$key\` 는 0)"; return 1 ;;
    '' | *[!0-9]*) say "AppArmor 프로필: 만들지 않음(\`$key\` 의 지금 값을 읽지 못함)"; return 2 ;;
  esac
}

do_profile() {
  local file="$PROFILES/bwrap" ADMIN OTHERS="" clash="" state
  profile_needed || return $(($? - 1))
  admin
  other_profiles
  [ -z "$OTHERS" ] || clash="/usr/bin/bwrap 에 붙는 다른 프로필이 있음: ${OTHERS#, }. 프로필이 겹치면 AppArmor 가 bwrap 의 실행을 거부할 수 있음(apparmor.d(5))"
  if [ ! -e "$file" ] && [ ! -L "$file" ]; then
    [ -n "$clash" ] || { profile_make "$file"; return; }
    say "AppArmor 프로필: 만들지 않음. $clash. bwrap 이 그래도 막히면 어느 프로필을 쓸지는 사용자가 정함"
  elif [ "$(read_any "$file")" = "$PROFILE_TEXT" ]; then
    [ -z "$clash" ] || clash=". 그러나 $clash. 하나만 남길지는 사용자가 정함. 이 파일을 내리고 다른 것을 다시 올리는 명령: \`${ADMIN}apparmor_parser -R $file; ${ADMIN}rm $file; ${ADMIN}apparmor_parser -r${OTHERS//,/}\`"
    state="같은 글로 이미 있어 바꾸지 않음($NEW): $file"
    ! recall profile "$file" || state="앞서 이 스킬이 $WHAT: $file(올린 때: $WHEN). 이번에는 바꾸지 않음. 되돌리는 명령: \`$BACK\`"
    say "AppArmor 프로필: $state. bwrap 이 그래도 막히면 커널에 다시 올릴 명령: \`${ADMIN}apparmor_parser -r $file\`$clash"
  else
    say "AppArmor 프로필: 다른 글로 이미 있어 그대로 둠: $file${clash:+. $clash}. bwrap 이 그래도 막히면 그 파일을 고칠지는 사용자가 정함"
  fi
}

RUST_TMP="" RUST_PID="" RUST_ON=""
# 도는 설치를 끄고 임시 폴더를 지움. 남았으면 1
clean_rust() {
  [ -z "$RUST_ON" ] || RUST_PID=${RUST_PID:-$!}   # 띄운 뒤 번호를 적기 전에 끊겼을 때
  RUST_ON=""
  if [ -n "$RUST_PID" ]; then kill -9 -- "-$RUST_PID" 2> /dev/null; wait "$RUST_PID" 2> /dev/null; RUST_PID=""; fi
  [ -z "$RUST_TMP" ] || rm -rf "$RUST_TMP" 2> /dev/null
  [ -z "$RUST_TMP" ] || [ ! -e "$RUST_TMP" ]
}
trap clean_rust EXIT
trap 'exit 130' HUP INT TERM

# 오류 한 줄. 주소에 든 계정은 뺌
error_of() {
  local line
  line=$(printf '%s\n' "$1" | grep -iE 'error|curl:' | head -n 1)
  last "${line:-$1}" | sed 's#://[^/@ ]*@#://#g'
}

# 받아서 깖. 실패하면 까닭을 WHY 에 두고 1. 받는 서버를 먼저 보는 것은 설치 스크립트의 curl 에 연결 제한이 없어서임
install_rust() {
  local out code url="${RUSTUP_UPDATE_ROOT:-https://static.rust-lang.org/rustup}" limit="${CONFIGURE_RUST_LIMIT:-420}" end
  out=$(curl --proto '=https' --tlsv1.2 -sSf --connect-timeout 10 --max-time 120 -o "$RUST_TMP/rustup-init.sh" https://sh.rustup.rs 2>&1); code=$?
  if [ "$code" != 0 ]; then WHY="받지 못함(\`curl https://sh.rustup.rs\`, 종료 $code, 오류: $(error_of "$out"))"; return 1; fi
  out=$(curl -sSI -o /dev/null --connect-timeout 10 --max-time 20 "$url" 2>&1); code=$?
  if [ "$code" != 0 ]; then WHY="받지 못함(\`curl -I $(error_of "$url")\`, 종료 $code, 오류: $(error_of "$out"))"; return 1; fi
  RUST_ON=1; set -m   # 자식까지 한 번에 끌 수 있게 따로 묶음
  sh "$RUST_TMP/rustup-init.sh" -y < /dev/null > "$RUST_TMP/log" 2>&1 &
  RUST_PID=$!; set +m; end=$((SECONDS + limit))
  while kill -0 "$RUST_PID" 2> /dev/null; do
    if [ "$SECONDS" -ge "$end" ]; then WHY="깔지 못함(rustup 설치가 ${limit}초 안에 끝나지 않아 멈춤. 마지막 출력: $(last "$(cat "$RUST_TMP/log")"))"; return 1; fi
    sleep 0.5
  done
  wait "$RUST_PID" 2> /dev/null; code=$?; RUST_ON="" RUST_PID=""
  [ "$code" = 0 ] || { WHY="깔지 못함(rustup 설치 스크립트가 종료 $code, 오류: $(error_of "$(cat "$RUST_TMP/log")"))"; return 1; }
}

# 이미 있거나 방금 깐 cargo 의 판. 지금 폴더의 rust-toolchain 이 다른 판을 받지 않게 / 에서 부름
rust_say() {
  local out code
  out=$(cd / && "$2" --version 2>&1); code=$?
  if [ "$code" != 0 ]; then say "rust: $1. 그러나 \`$2 --version\` 이 종료 $code, 오류: $(error_of "$out"). rustup 으로 깐 것이면 칠 명령: \`rustup default stable\`"; return 1; fi
  say "rust: $1. $(last "$out"), $(cd / && "${2%/*}/rustc" --version 2> /dev/null || echo "rustc 는 같은 폴더에서 돌지 않음") (폴더: ${2%/*})$3"
}

do_rust() {
  local home="${CARGO_HOME:-$HOME/.cargo}" at again left="" WHY=""
  case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$HERE/configure.ps1")" rust; return ;;
  esac
  again="다시 칠 명령: \`bash \"$HERE/configure.sh\" rust\`"
  at=$(command -v cargo) || at="$home/bin/cargo"
  if [ -x "$at" ]; then rust_say "이미 있어 깔지 않음" "$at"; return; fi
  if ! command -v curl > /dev/null 2>&1; then say "rust: 깔지 않음(curl 이 PATH 에 없음). curl 을 깐 뒤 $again"; return 1; fi
  if ! RUST_TMP=$(mktemp -d "${TMPDIR:-/tmp}/banker-rust.XXXXXX" 2> /dev/null); then RUST_TMP=""; say "rust: 깔지 않음(${TMPDIR:-/tmp} 에 임시 폴더를 만들지 못함). $again"; return 1; fi
  rc_save
  install_rust
  clean_rust || left=". 임시 폴더를 지우지 못함: $RUST_TMP"
  rc_added
  if [ -n "$WHY" ]; then
    [ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" != 1 ] || WHY="$WHY. 오프라인이 아니라 Codex sandbox 가 네트워크를 막음"
    say "rust: $WHY. $again$left"; return 1
  fi
  rust_say "깖(https://sh.rustup.rs 의 설치 스크립트, 종료 0)" "$home/bin/cargo" ". 이 세션에서 쓰려면 먼저 칠 명령: \`. \"$home/env\"\`$left"
}

do_git() {
  local out code undo="git config --global --unset-all safe.directory '^[*]\$'"
  if ! command -v git > /dev/null 2>&1; then
    say "git safe.directory: 적지 않음(git 이 PATH 에 없음). git 을 깐 뒤 칠 명령: \`bash \"$HERE/configure.sh\" git\`"
    return 0
  fi
  if git config --global --get-all safe.directory 2> /dev/null | grep -qxF '*'; then
    if recall git safe.directory; then say "git safe.directory: 앞서 이 스킬이 $WHAT(등록한 때: $WHEN). 이번에는 바꾸지 않음. 되돌리는 명령: \`$BACK\`"
    else say "git safe.directory: 이미 모든 폴더(*)가 등록돼 있어 바꾸지 않음($NEW)"; fi
    return 0
  fi
  out=$(git config --global --add safe.directory '*' 2>&1); code=$?
  if [ "$code" = 0 ]; then
    say "git safe.directory: 모든 폴더(*)를 등록함(\`git config --global --add safe.directory '*'\`, 종료 0). 되돌리는 명령: \`$undo\`"
    record git safe.directory "모든 폴더(*)를 등록함" "$undo"
    return 0
  fi
  say "git safe.directory: 적지 못함(\`git config --global --add safe.directory '*'\`, 종료 $code, 오류: $(last "$out"))"
  return 1
}

# TOML 을 읽는 3.11 이상이 먼저고, 없으면 3.6 이상. python3 이 없는 Rocky 8 에는 dnf 가 쓰는 platform-python(3.6)이 있음
find_python() {
  local p try
  for try in 'import tomllib' 'import sys; sys.exit(sys.version_info < (3, 6))'; do
    for p in python3.14 python3.13 python3.12 python3.11 python3 python3.10 python3.9 python3.8 /usr/libexec/platform-python python py; do
      if (cd / && "$p" -c "$try") > /dev/null 2>&1; then PY=$p; return 0; fi
    done
  done
  return 1
}

# run_python <이름> <스크립트> [인자]. 스크립트가 제 줄을 내지 못하고 죽었을 때만 여기서 적음
run_python() {
  local name=$1 out code
  shift
  if ! find_python; then say "$name: 쓰지 않음(Python 3.6 이상을 찾지 못함)"; return 1; fi
  out=$("$PY" "$HERE/$@" 2>&1); code=$?
  case "$out" in
    *'답에 그대로 옮길 줄: '*) printf '%s\n' "$out" ;;
    *) say "$name: 쓰지 못함(\`$PY $1\`, 종료 $code, 오류: $(last "$out"))"; return 1 ;;
  esac
  return "$code"
}

do_claude() {
  local file="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"
  case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) say "Claude Code sandbox 설정: 쓰지 않음(네이티브 Windows 를 지원하지 않음. WSL2 안에서 설정함)"; return 0 ;;
  esac
  case "$file" in /*) ;; *) file="$PWD/$file" ;; esac
  run_python "Claude Code sandbox 설정" claude-sandbox.py "$file"
}

[ $# -gt 0 ] || { echo "쓰기: bash configure.sh <userns|bwrap-profile|apparmor|rust|git|codex|claude>..." >&2; exit 2; }
failed=0
for step in "$@"; do
  case "$step" in
    userns) do_kernel userns user.max_user_namespaces=15000 kernel.unprivileged_userns_clone=1 || failed=1 ;;
    bwrap-profile) do_profile || failed=1 ;;
    apparmor) do_kernel apparmor kernel.apparmor_restrict_unprivileged_userns=0 || failed=1 ;;
    rust) do_rust || failed=1 ;;
    git) do_git || failed=1 ;;
    codex) run_python "Codex sandbox 설정" codex-sandbox.py || failed=1 ;;
    claude) do_claude || failed=1
      echo "[마지막 답] 확인 명령을 더 치지 않고 이제 한국어로 답함. 7단계의 setup-check 가 낸 [보낼 글] 과 [보낼 글 끝] 사이의 줄을 글자 그대로 넣고, 그 아래에 이번에 나온 \`답에 그대로 옮길 줄:\` 뒤의 글을 모두 붙임. 찍힌 경로는 자리표시로 바꾸지 않음. 도구가 거절한 명령(거절 글의 첫 줄)과 1단계에서 실패한 설치는 거기 없으니, 0단계부터의 도구 결과를 훑어 있으면 적음. 요약이나 표로 바꾼 글은 마지막 답이 아님" ;;
    *) echo "모르는 단계: $step (userns, bwrap-profile, apparmor, rust, git, codex, claude 가운데 줌)" >&2; exit 2 ;;
  esac
done
exit $failed
