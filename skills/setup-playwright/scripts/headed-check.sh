#!/usr/bin/env bash
# headed(화면을 띄우는) Chromium 이 뜨는지 실제로 띄웠다 닫아 한 줄로 낸다. playwright screenshot 은 DISPLAY 가 있어도 늘 headless 라
# headed 의 근거가 되지 않는다. 내려받지 않는다.
#   bash headed-check.sh <Playwright 를 부르는 명령>    예: npx --no playwright, ~/.venvs/playwright/bin/playwright, conda run -n playwright playwright
# 종료: 0 뜸, 1 뜨지 않음, 3 재지 않음
skip() { echo "headed: 재지 않음($1)"; exit 3; }

# npx 가 PATH 앞에 넣은 node_modules/.bin 의 playwright 에서 그 꾸러미를 찾음
JS='const f=require("fs"),p=require("path");
const bin=process.env.PATH.split(":").map((d)=>p.join(d,"playwright")).find((x)=>f.existsSync(x));
let pw; for (const at of [bin&&p.dirname(f.realpathSync(bin)), p.join(process.cwd(),"node_modules/playwright")]) { try { pw=pw||require(at); } catch {} }
if (!pw||!pw.chromium) process.exit(3);
pw.chromium.launch({headless:false,timeout:60000}).then(async (b)=>{ await b.newPage(); console.log("PW_HEADED_UP "+b.version()); await b.close(); })
  .catch((e)=>{ console.log(String(e.message||e)); process.exit(1); });'
PY='from playwright.sync_api import sync_playwright as s; p = s().start(); b = p.chromium.launch(headless=False, timeout=60000); b.new_page(); print("PW_HEADED_UP " + b.version); b.close(); p.stop()'

[ "$(uname -s)" = Linux ] || skip "이 확인은 Linux 에서만 함"
[ -n "${DISPLAY:-}" ] || skip "이 셸에 DISPLAY 가 없음"
case "${1:-}" in
  npx) npx --no -- playwright --version > /dev/null 2>&1 < /dev/null || skip "npx --no playwright 가 돌지 않음"
    OUT=$(JS="$JS" npx --no -p playwright -c 'node -e "$JS"' 2>&1 < /dev/null); R=$? ;;
  */playwright) PYTHON="$(cd "${1%/*}" 2>/dev/null && pwd)/python"; [ -x "$PYTHON" ] || skip "$PYTHON 이 없음"
    OUT=$(cd ~ && "$PYTHON" -c "$PY" 2>&1 < /dev/null); R=$? ;;   # 홈에서: -c 는 지금 폴더의 모듈을 먼저 불러온다
  conda) CONDA=$(command -v conda || printf %s "${CONDA_EXE:-}"); [ -x "$CONDA" ] || skip "conda 의 자리를 찾지 못함"   # 대화형 셸의 conda 는 함수라 여기 없음
    shift; "$CONDA" "${@:1:$#-1}" python -c "import playwright" > /dev/null 2>&1 < /dev/null || skip "그 conda 환경에 Python Playwright 가 없음"
    OUT=$(cd ~ && "$CONDA" "${@:1:$#-1}" python -c "$PY" 2>&1 < /dev/null); R=$? ;;
  *) skip "이 확인이 다루지 않는 실행 방법: ${1:-없음}" ;;
esac
UP=$(printf '%s\n' "$OUT" | sed -n 's/^PW_HEADED_UP //p')
[ "$R" != 3 ] || skip "부른 Playwright 의 꾸러미를 찾지 못함"
if [ "$R" = 0 ] && [ -n "$UP" ]; then echo "headed launch OK: Chromium $UP, DISPLAY=$DISPLAY"; exit 0; fi
WHY=$(printf '%s\n' "$OUT" | grep -m 1 -E 'Error|launch:|rror:' || printf '%s\n' "$OUT" | grep -m 1 .)
X=$(printf '%s\n' "$OUT" | grep -m 1 -iE 'missing x server|cannot open display|error while loading shared libraries' | sed 's/^.*ERROR:[^]]*\] //')
echo "headed launch 실패, 종료 $R, DISPLAY=$DISPLAY: $(printf '%s' "$WHY${X:+ / $X}" | cut -c1-400)"
exit 1
