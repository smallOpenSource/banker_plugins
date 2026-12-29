#!/usr/bin/env bash
# 새로 연 터미널에서 tmux(임시 세션까지)와 omc, omx 를 실제로 돌려 보고 [보낼 글] 을 냄. 아무것도 깔거나 내려받지 않음.
# 쓰기: bash setup-check.sh   (Windows 는 setup-check.ps1). 끝까지 쟀으면 안 되는 것이 있어도 종료 0
. "$(dirname "$0")/new-shell.sh"
FIX='없음(OS 마다 다름). setup-tmux 스킬의 1절을 다시 함'

check_tmux() {
  local v
  ask 30 tmux 'tmux -V'
  v=$(pick '^tmux (next-)?[0-9]+\.[0-9]+[0-9a-z.]*'); v=${v#tmux }
  if [ "$CODE" != 0 ] || [ -z "$v" ]; then fails tmux 'tmux -V' "$FIX"; return; fi
  case "${v#next-}" in
    3.[2-9]* | 3.[1-9][0-9]* | [4-9].* | [1-9][0-9].*) works "tmux $v, 자리 $AT" 'tmux -V'; check_session ;;
    *) say no "tmux $v: 3.2 미만이 먼저 잡힘(자리 $AT, \`tmux -V\`, 종료 0). 칠 명령: $FIX" ;;
  esac
}

# 판을 읽은 그 tmux 로 임시 세션을 만들고 끔. AT 과 MODE 는 check_tmux 가 채운 것
check_session() {
  local name="banker-check-$$" mode=now list=if line
  if [ "$MODE" = new ]; then mode=new; list=ok; fi
  ns_run 30 "$mode" "tmux new-session -d -s $name && tmux kill-session -t $name"
  if [ "$CODE" = 0 ]; then say "$list" 'tmux 세션을 만들고 끔 (`tmux new-session -d`, `tmux kill-session`, 종료 0)'; return; fi
  line=$(why)
  say no "tmux 세션 만들고 끄기: \`tmux new-session -d\` $(code)${line:+, 오류: $line}. 칠 명령: 없음(오류에 따라 다름)"
}

# check_cli <omc|omx> <칠 명령>: 파일이 있는 것만으로 된다고 적지 않고 판을 물어봄
check_cli() {
  local v
  ask 30 "$1" "$1 --version"
  if [ "$MODE" = none ]; then say note "$1: 없음. 이 스킬은 깔지 않음. 칠 명령: $2"; return; fi
  v=$(pick '[0-9]+\.[0-9]+\.[0-9][0-9A-Za-z.-]*')
  if [ "$CODE" = 0 ] && [ -n "$v" ]; then works "$1 $v" "$1 --version"; else fails "$1" "$1 --version" "$2"; fi
}

check_safe() {
  local line
  ask 30 git 'git config --global --get-all safe.directory'
  if [ "$MODE" = none ]; then say note "git safe.directory: git 이 없어 보지 못함"
  elif printf '%s\n' "$OUT" | grep -qxF '*'; then say note "git safe.directory: 지금 '*'(모든 폴더)가 전역 설정에 있음"
  elif [ "$CODE" = 0 ] || [ "$CODE:$OUT" = 1: ]; then say note "git safe.directory: '*' 없음. 소유자가 다른 폴더에서는 worktree 를 만들지 못할 수 있음"
  else line=$(why); say note "git safe.directory: 확인하지 못함($(code)${line:+, 오류: $line})"; fi
}

check_tmux
check_cli omc 'Claude Code 에서 `/banker:setup-omc`'
check_cli omx 'Codex 에서 `$banker-setup-omx`(플러그인은 `$banker:setup-omx`)'
check_safe
say note '`team`, `$team`, HUD, `omx --madmax`: 미확인. 여기서 실행하지 않음. tmux 세션 안에서 실행해 봐야 앎'
finish
