#!/usr/bin/env bash
# docs-setup 이 내려받는 두 곳에 10초 안에 닿는지 봄. 아무것도 깔거나 내려받지 않음. 쓰기: bash net-check.sh
# 종료 코드: 0 둘 다 닿음, 1 닿지 않았거나 확인하지 못한 곳이 있음(어느 곳인지는 출력)
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"

# pip 이 읽는 설정 전부(PIP_CONFIG_FILE 포함)를 홈 폴더에서 읽음. 지금 폴더에 있는 남의 pip/ 를 실행하지 않음
FOUND=no
for P in pip pip3 "python3.13 -m pip" "python3.12 -m pip" "python3.11 -m pip" "python3 -m pip"; do
  L=$(cd ~ && $P config list 2>/dev/null) && FOUND=yes && break
done
[ "$FOUND" = yes ] || { L=; echo "pip 설정을 읽지 못함(pip 이 없거나 10 미만). 사내 미러를 쓰면 확인 주소를 그 미러로 바꿔 본다"; }
pick() { printf '%s\n' "$L" | sed -n "s/^$1\.index-url='\(.*\)'\$/\1/p"; }

# 환경 변수, install 절, global 절, pypi.org 차례
I=${PIP_INDEX_URL:-}
[ -n "$I" ] || I=$(pick install)
[ -n "$I" ] || I=$(pick global)
[ -n "$I" ] || I=https://pypi.org/simple
I=$(printf %s "$I" | sed -E 's#^([A-Za-z][A-Za-z0-9+.-]*://)[^/]*@#\1#; s#/$##')   # 주소의 사용자 정보는 뗌

BAD=0
said() {
  case $2 in
    0) echo "$1: 닿음"; return ;;
    127) echo "$1: 확인하지 못함(curl 없음)" ;;   # 명령이 없는 것이지 망이 막힌 것이 아님
    *) echo "$1: 닿지 않음(curl 종료 $2)" ;;
  esac
  BAD=1
}
printf 'url = "%s"\n' "$I/pip/" | curl --ssl-no-revoke -K - -sSI -o /dev/null --connect-timeout 5 --max-time 10
said "pip 색인(python-pptx, pymupdf)" $?
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://github.com
said "github.com(plantuml.jar)" $?
exit $BAD
