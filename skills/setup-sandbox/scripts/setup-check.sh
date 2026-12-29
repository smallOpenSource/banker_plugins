#!/usr/bin/env bash
# 새로 연 터미널에서 샌드박스의 기반과 rust, git, Codex 가 되는지 재고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않고 설정도 바꾸지 않음.
# 쓰기: bash setup-check.sh   (Windows 는 setup-check.ps1). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. "$(dirname "$0")/new-shell.sh"
. "$(dirname "$0")/rc-lines.sh"
NS_MORE="$HOME/.cargo/bin"
OS=$(uname -s)
export BK_TOML="${CODEX_HOME:-$HOME/.codex}/config.toml" BK_JSON="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"
case "$BK_TOML" in /*) ;; *) BK_TOML="$PWD/$BK_TOML" ;; esac
case "$BK_JSON" in /*) ;; *) BK_JSON="$PWD/$BK_JSON" ;; esac

# see <초> <도구> <명령> <이름> <판의 꼴> <칠 명령>. 끝까지 돌지 못한 것은 안 된다고 하지 않고 미확인으로 적음
see() {
  ask "$1" "$2" "$3"
  case "$CODE" in
    0) works "$4$([ -n "$5" ] && printf ' %s' "$(pick "$5")")" "$3" ;;
    *[!0-9]*) unsure "$4" "$3" ;;
    *) fails "$4" "$3" "$6" ;;
  esac
}
unsure() { local line; line=$(why); say no "$(printf '%s: 미확인. `%s` %s%s. 다시 볼 명령: `%s`' "$1" "$2" "$(code)" "${line:+, 오류: $line}" "$2")"; }
# 다른 샌드박스 안이라 샌드박스를 겹쳐 띄우지 못한 것. 깔리지 않았다는 뜻이 아님
nested() { case "$OUT" in *"sandbox_apply: Operation not permitted"*) return 0 ;; esac; [ "$OS" = Linux ] && boxed; }
# Linux 의 샌드박스 안인지. bubblewrap 은 no_new_privs 를 켜고(자손이 끄지 못함) 권한 없는 userns 에 사용자 하나만 옮긴다.
# 보통 컨테이너는 둘을 함께 갖지 않는다. root 로 띄운 Claude Code 의 샌드박스는 userns 가 없을 수 있어 SANDBOX_RUNTIME=1 도 본다
boxed() {
  local seen
  seen=$(awk '$1 == "NoNewPrivs:" { nnp = $2 } FILENAME ~ /uid_map$/ { lines++; size = $3 } END { print nnp + 0, (lines == 1 && size == 1) + 0 }' /proc/self/status /proc/self/uid_map 2> /dev/null)
  case "$seen" in "1 1") return 0 ;; "1 0") [ "${SANDBOX_RUNTIME:-}" = 1 ] && return 0 ;; esac
  return 1
}
# apart <이름> <명령>: 겹쳐 띄우지 못한 것은 안 되는 것이 아니라 알아 둘 것에 미확인으로 적음
apart() { say note "$(printf '%s: 미확인(이 세션이 이미 다른 샌드박스 안이라 겹쳐 띄우지 못함. 여기서는 `%s` 가 %s). 새 터미널에서 칠 명령: `%s`' "$1" "$2" "$(code)" "$2")"; }

linux_fix() {
  if command -v apt-get > /dev/null 2>&1; then printf '`sudo apt-get install -y %s`' "$1"
  else printf '`sudo dnf -y install epel-release && sudo dnf -y install %s`' "$1"; fi
}
value() { cat "/proc/sys/$1" 2> /dev/null; }
check_userns() {
  local max clone armor fix try='bwrap --unshare-user --ro-bind / / true'
  max=$(value user/max_user_namespaces) clone=$(value kernel/unprivileged_userns_clone) armor=$(value kernel/apparmor_restrict_unprivileged_userns)
  fix="없음(커널 값은 막고 있지 않음. 컨테이너나 바깥 샌드박스 안인지 관리자에게 물음)"
  [ "$armor" = 1 ] && fix="없음(한 줄로 안 됨. 이 스킬 1절의 AppArmor 프로필, root 필요)"
  [ "$clone" = 0 ] && fix="\`echo 'kernel.unprivileged_userns_clone=1' | sudo tee /etc/sysctl.d/99-userns.conf && sudo sysctl -p /etc/sysctl.d/99-userns.conf\`"
  [ "$max" = 0 ] && fix="\`echo 'user.max_user_namespaces=15000' | sudo tee /etc/sysctl.d/99-userns.conf && sudo sysctl -p /etc/sysctl.d/99-userns.conf\`"
  ask 20 bwrap "$try"
  if [ "$CODE" != 0 ] && [ "$MODE" != none ] && nested; then apart 'bwrap 의 userns 격리' "$try"; return; fi
  see 20 bwrap "$try" "bwrap 의 userns 격리(user.max_user_namespaces=${max:-없음}, unprivileged_userns_clone=${clone:-없음}, apparmor_restrict_unprivileged_userns=${armor:-없음})" '' "$fix"
}
check_linux() {
  see 20 bwrap 'bwrap --version' bubblewrap '[0-9]+(\.[0-9]+)+' "$(linux_fix bubblewrap)"
  [ "$MODE" = none ] || check_userns
  see 20 socat 'socat -V' 'socat(Claude Code 샌드박스의 네트워크 프록시가 씀)' 'version [0-9]+(\.[0-9]+)+' "$(linux_fix socat)"
}
check_macos() {
  local try="sandbox-exec -p '(version 1)(allow default)' /usr/bin/true"
  say note "Codex 와 Claude Code 의 샌드박스(Seatbelt)는 macOS 에 내장돼 있어 따로 깔 것이 없음"
  ask 20 sandbox-exec "$try"
  if [ "$CODE" != 0 ] && nested; then
    apart "sandbox-exec(Seatbelt) 는 있음($AT). 격리 실행" "$try"
    say note "이 세션은 이미 다른 macOS 샌드박스 안에서 돎. 여기서 Claude Code 의 sandbox 를 켜면 이 세션의 Bash 가 모두 종료 71 로 막힘"
  else see 20 sandbox-exec "$try" 'sandbox-exec(Seatbelt), 격리 실행' '' '없음(macOS 의 기본 명령). `/usr/bin/sandbox-exec` 가 있는지 봄'; fi
}

check_rust() {
  local tool
  for tool in cargo rustc; do
    see 60 $tool "$tool --version" "$tool" '[0-9]+(\.[0-9]+)+' "\`curl --proto '=https' --tlsv1.2 -sSf -o ~/rustup-init.sh https://sh.rustup.rs && sh ~/rustup-init.sh -y\`"
  done
}
check_git() {
  ask 20 git 'git config --global --get-all safe.directory'
  if [ "$MODE" != none ] && [ "$CODE" = 1 ] && [ -z "$OUT" ]; then say no "git safe.directory: 등록된 것이 없음(\`git config --global --get-all safe.directory\`, 종료 1). 모든 폴더를 등록하는 명령: \`git config --global --add safe.directory '*'\`"
  else see 20 git 'git config --global --get-all safe.directory' "git safe.directory${OUT:+ $(printf '%s' "$OUT" | tr '\n' ' ')}" '' '없음(git 을 먼저 깖)'; fi
}

# 최상위의 sandbox_mode 와 [sandbox_workspace_write] 의 network_access 줄
toml_rows() {
  { sed -n '/^[[:space:]]*\[/q; /^sandbox_mode[[:space:]]*=/p' "$BK_TOML"
    sed -n '/^\[sandbox_workspace_write\]/,/^\[/ { /^network_access[[:space:]]*=/p; }' "$BK_TOML"; } | tr '\n' ',' | sed -e 's/,$//' -e 's/,/, /g'
}
# Python 3.11 이상이 없을 때 config.toml 을 Codex 가 읽는지 봄
toml_by_codex() {
  local try='codex mcp list'
  ask 60 codex "$try"
  if [ "$MODE" = none ]; then say note "Codex 설정 파일의 TOML: 미확인($BK_TOML). 읽어 볼 Python 3.11 이상도 codex 도 찾지 못함"
  elif [ "$CODE" = 0 ]; then works "Codex 가 설정 파일을 읽음: $BK_TOML ($(toml_rows))" "$try"
  else unsure "Codex 설정 파일의 TOML($BK_TOML)" "$try"; fi
}
# config.toml 을 Python 3.11 이상의 tomllib 로 읽음
check_toml() {
  local mode
  if [ ! -f "$BK_TOML" ]; then say note "Codex 설정 파일이 이 확인 때 없음: $BK_TOML"; return; fi
  for mode in new now; do
    ns_run 30 $mode "for p in python3.14 python3.13 python3.12 python3.11 python3; do command -v \$p > /dev/null && \$p -c 'import tomllib' 2> /dev/null && { \$p -c 'import os, tomllib; d = tomllib.load(open(os.environ[\"BK_TOML\"], \"rb\")); print(\"sandbox_mode=%s, network_access=%s\" % (d.get(\"sandbox_mode\"), d.get(\"sandbox_workspace_write\", {}).get(\"network_access\")))'; break; }; done"
    [ -n "$OUT" ] && break
  done
  if [ -n "$(pick '^sandbox_mode=.*')" ]; then say ok "Codex 설정 파일의 TOML 이 맞음: $BK_TOML ($(pick '^sandbox_mode=.*'))"
  elif [ -z "$OUT" ]; then toml_by_codex
  else say no "Codex 설정 파일의 TOML 이 틀림: $BK_TOML, 오류: $(printf '%s\n' "$OUT" | tail -n 1). 칠 명령: 없음(그 줄을 고침)"; fi
}
check_codex() {
  local try='codex sandbox -- echo sandbox-ok'
  ask 30 codex 'codex --version'
  if [ "$MODE" = none ]; then say note "codex 명령을 새 셸과 이 세션의 PATH 에서 찾지 못함. Codex 샌드박스는 돌려 보지 않음"; return; fi
  see 30 codex 'codex --version' codex '[0-9]+(\.[0-9]+)+' '`npm i -g @openai/codex`'
  ask 30 codex "$try"
  if [ "$CODE" != 0 ] && nested; then apart 'Codex 샌드박스' "$try"
  else see 30 codex "$try" 'Codex 샌드박스 안에서 명령을 돌려 봄' '' "\`$try\`(위의 오류를 고친 뒤)"; fi
}
# settings.json 을 읽을 Python 은 3.6 이상이면 됨. python3 이 없는 Rocky 8 에는 dnf 가 쓰는 platform-python 이 있음
# code.claude.com/docs/en/sandbox-setup 의 "Check that sandboxing works"
PROBE='Claude Code 샌드박스의 격리를 확인하는 법: 홈이 아닌 프로젝트 폴더에서 Claude Code 를 새로 띄워 수동 승인 모드로 두고, `touch ~/sandbox-probe` 를 돌려 달라고 함. 샌드박스 밖(unsandboxed)에서 다시 돌리겠다는 물음은 거절함. `Read-only file system`(macOS 는 `Operation not permitted`) 오류로 실패하면 격리된 것이고, 파일이 생기면 격리되지 않은 것이니 그 파일을 지움. 터미널에서 치는 `bwrap` 이나 `codex sandbox` 로는 알 수 없음'
check_claude() {
  if [ ! -f "$BK_JSON" ]; then say note "Claude Code 의 sandbox 설정은 이 확인 때 없음: $BK_JSON"; return; fi
  ns_run 20 now "NS_R=; for p in python3 python3.13 python3.12 python3.11 /usr/libexec/platform-python; do \$p -c 'import json' > /dev/null 2>&1 && { \$p -c 'import json, os; print(\"sandbox=\" + json.dumps(json.load(open(os.environ[\"BK_JSON\"], encoding=\"utf-8-sig\")).get(\"sandbox\")))'; NS_R=\$?; break; }; done; [ -n \"\$NS_R\" ] || { echo no-python; NS_R=1; }; (exit \$NS_R)"
  if [ "$CODE" = 0 ]; then say note "Claude Code 의 sandbox 설정은 이 확인 때 $(pick '^sandbox=.*' | cut -c9-) (null 은 없음): $BK_JSON. 실제로 격리되는지는 미확인"
    case "$OUT" in *'"enabled": true'*) say note "$PROBE" ;; esac
  elif [ "$OUT" = no-python ]; then say note "Claude Code 의 sandbox 설정: 미확인. 파일은 있으나 읽을 Python 을 찾지 못함: $BK_JSON"
  elif [ -n "$(pick 'JSONDecodeError|AttributeError')" ]; then say no "Claude Code 의 sandbox 설정: $BK_JSON 의 글이 틀려 읽지 못함(오류: $(printf '%s\n' "$OUT" | tail -n 1)). 칠 명령: 없음(그 줄을 고침)"
  else say note "Claude Code 의 sandbox 설정: 미확인. $BK_JSON 을 읽지 못함($(code), 오류: $(why))"; fi
}

case "$OS" in Linux) check_linux ;; Darwin) check_macos ;; esac
check_rust
RC=$(rc_like '^(\.|source) "[^"=;&|]*cargo/env(\.fish)?"$')
[ -z "$RC" ] || say note "cargo 를 PATH 에 넣는 셸 설정 파일의 줄: $RC. rustup 의 설치가 더했을 수 있음. 되돌리려면 이것을 모두 지움"
check_git
check_toml
check_codex
check_claude
finish > "$NS_DIR/all"
cat "$NS_DIR/all"
# 이 스킬만의 마지막 두 줄. 재지 않은 python3, pipx, uv 를 새 셸에서 확인했다고 적은 일과, 보낼 글 대신 영어 요약을 보낸 일이 있어, 지시를 출력의 맨 끝에 둠
echo "[적을 때] [보낼 글] 에 없는 것은 새 셸에서 확인했다고 적지 않음"
sed -n '/^\[보낼 글\]$/,/^\[보낼 글 끝\]$/p' "$NS_DIR/all" | sed '1d;$d' > "$NS_DIR/sent"
echo "[마지막 답] 한국어로 답하고, \"$(head -n 1 "$NS_DIR/sent" | cut -d, -f1)\" 로 시작하는 줄부터 \"$(tail -n 1 "$NS_DIR/sent")\" 까지 $(grep -c '' "$NS_DIR/sent")줄(빈 줄 포함)을 글자 그대로 넣음. 덧붙일 것은 그 아래에 둠. 요약이나 표로 바꾼 글은 마지막 답이 아님"
