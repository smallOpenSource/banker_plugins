#!/bin/sh
# 설치 스킬의 Stop 훅이 쓸 node 를 찾아 run.cjs 를 부른다. node 를 방금 깐 세션의 PATH 에는 그 node 가 없어, 이름만으로 부르면
# 훅이 "node: command not found" 로 죽었다. PATH 의 것이 없거나 16 미만이면 nvm, brew, Windows 의 기본 자리에서 찾고, 끝내 없으면 조용히 끝낸다.
#   sh with-node.sh <이 폴더의 훅.mjs> [인자...]
# 부르는 한 줄은 SKILL.md 의 앞머리에 있다. Claude Code 는 그 줄을 sh(Windows 는 Git Bash)로, Git Bash 가 없는 Windows 에서는 PowerShell 로
# 돌린다. 막을 때 모델이 그 줄을 함께 읽으므로 짧게 둔다. 그 줄의 \" 는 sh 에서는 글자이고 PowerShell 에서는 글의 시작이라, sh 는 여기로 오고 PowerShell 은 #\" 뒤의 것만 돌린다.
# 줄마다 # 로 끝낸다: Windows 의 git 은 줄 끝을 CRLF 로 바꿔 받을 수 있고, sh 는 줄 끝의 CR 을 명령의 글자로 읽는다.
here=${0%/*} #
try() { #
  node=$1; hook=$2; shift 2 #
  case $("$node" -v 2>/dev/null </dev/null) in #
    v1[6-9].* | v[2-9][0-9].* | v[1-9][0-9][0-9].*) exec "$node" "$here/run.cjs" "$here/$hook" "$@" ;; #
  esac #
} #
try node "$@" #
for nvm in "${NVM_DIR:-$HOME/.nvm}" "$HOME/.nvm" "${XDG_CONFIG_HOME:-$HOME/.config}/nvm"; do #
  for v in $(ls "$nvm/versions/node" 2>/dev/null | sed 's/^v//' | sort -t . -k 1,1nr -k 2,2nr -k 3,3nr); do #
    try "$nvm/versions/node/v$v/bin/node" "$@" #
  done #
done #
for n in /opt/homebrew/bin/node /usr/local/bin/node /home/linuxbrew/.linuxbrew/bin/node "${PROGRAMFILES:-/c/Program Files}/nodejs/node.exe" /c/nvm4w/nodejs/node.exe; do #
  try "$n" "$@" #
done #
exit 0 #
