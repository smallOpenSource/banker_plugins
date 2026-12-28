#!/usr/bin/env bash
# 새 터미널에서 ~/bin 의 명령이 잡히게, 로그인 셸이 읽는 설정 파일에 PATH 줄을 한 번만 붙임. 쓰기: bash path-line.sh
# 보고에 옮길 `PATH:` 한 줄을 냄. 종료 코드: 0 됨(이미 있음 포함), 1 파일에 쓰지 못함
LINE='export PATH="$HOME/bin:$PATH"'
MAC=no; [ "$(uname -s)" = Darwin ] && MAC=yes

KIND=${SHELL##*/}
[ -n "$KIND" ] || [ "$MAC" = no ] || KIND=zsh
if [ "$KIND" = zsh ]; then
  RC=${ZDOTDIR:-$HOME}/.zshrc
elif [ "$MAC" = yes ]; then
  # macOS 의 터미널은 bash 를 로그인 셸로 띄움. 셋 가운데 처음 있는 것만 읽으므로, 없는 .bash_profile 을 새로 만들어 .profile 을 가리지 않음
  RC=$HOME/.bash_profile
  for F in .bash_profile .bash_login .profile; do
    if [ -r "$HOME/$F" ]; then RC=$HOME/$F; break; fi
  done
else
  RC=$HOME/.bashrc
fi

case ":$PATH:" in
  *":$HOME/bin:"*) echo "PATH: ~/bin 이 이미 PATH 에 있어 설정 파일을 바꾸지 않음"; exit 0 ;;
esac
if grep -qsxF "$LINE" "$RC"; then echo "PATH: $RC 에 이미 있던 줄이라 바꾸지 않음"; exit 0; fi
# 끝에 줄바꿈이 없는 파일이면 마지막 줄에 이어 붙지 않게 먼저 줄을 바꿈
if [ -n "$(tail -c 1 "$RC" 2>/dev/null)" ]; then LINE=$(printf '\n%s' "$LINE"); fi
if printf '%s\n' "$LINE" 2>/dev/null >> "$RC"; then echo "PATH: $RC 에 새 줄을 붙임(새 터미널부터 적용)"; exit 0; fi
echo "PATH: $RC 에 붙이지 못함"
exit 1
