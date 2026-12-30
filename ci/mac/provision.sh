#!/bin/bash
# GitHub 의 Mac 러너에 영상 스킬의 도구를 문서가 안내하는 길로 설치하고, 실제로 깔린 판을 $MAC_OUT/tools.tsv 에 적음(이름, 판, 출처)
# 쓰기: provision.sh <machine | blender 판 | ffmpeg | hyperframes | emg-python | pages | fast> ...
#   받음: MAC_OUT(결과 폴더), MAC_TOOLS(도구 폴더), PY311, PY315(파이썬 실행 파일). 다음 단계에 넘길 값은 $GITHUB_ENV 에 적음
# macOS 의 bash 3.2 에서 돎. 받은 파일은 sha256 을 견줌. Homebrew 는 판을 고를 수 없어 깔린 판만 적음
set -euo pipefail
: "${MAC_OUT:?}" "${MAC_TOOLS:?}"
mkdir -p "$MAC_OUT" "$MAC_TOOLS"
ARCH=$(uname -m)
APP=/Applications/Blender.app
BROWSERS="$MAC_TOOLS/pw-browsers"
PW=1.64.1; HF=0.8.216

die() { echo "PROVISION-FAIL $*" >&2; exit 1; }
note() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" | tee -a "$MAC_OUT/tools.tsv"; }
give() { echo "$1=$2" >> "${GITHUB_ENV:?}"; }
fetch() { # 주소 sha256 파일. 429 의 Retry-After 가 길면 45분을 다 쓰므로 다시 하기는 10분까지만
  curl --fail --location --silent --show-error --retry 3 --retry-all-errors --retry-max-time 600 --max-time 1500 --output "$3" "$1"
  echo "$2  $3" | shasum -a 256 -c -
}
limited() { local s=$1; shift; perl -e 'alarm shift; exec @ARGV or die' "$s" "$@"; }

machine() {
  # 화면 세션과 Metal 은 기록만 함. 여기서 못 읽어도 멈추지 않고, 그 까닭이 그대로 남음
  {
    sw_vers; uname -mrs; echo "이미지: ${ImageOS:-?} ${ImageVersion:-?}"
    sysctl -n machdep.cpu.brand_string hw.ncpu hw.memsize
    echo "launchctl managername: $(launchctl managername 2>&1)"
    echo "화면의 사용자: $(stat -f %Su /dev/console 2>&1), 지금 사용자: $(id -un)"
    cat > "$MAC_TOOLS/metal.swift" <<'SWIFT'
import Metal
let one = MTLCreateSystemDefaultDevice()
print("Metal 기본 장치: \(one?.name ?? "없음"), 모두 \(MTLCopyAllDevices().map { $0.name })")
SWIFT
    limited 300 xcrun swift "$MAC_TOOLS/metal.swift" 2>&1 || echo "Metal 을 묻지 못함: 끝 코드 $?"
    limited 120 system_profiler SPDisplaysDataType 2>&1 || echo "화면 정보를 읽지 못함"
    echo "미리 있던 것: ffmpeg $(command -v ffmpeg || echo 없음), blender $(command -v blender || echo 없음), $APP $([ -e "$APP" ] && echo 있음 || echo 없음)"
    df -h /
  } 2>&1 | tee "$MAC_OUT/machine.txt"
}

blender() { # install.md 의 macOS 절: dmg 를 열어 Blender.app 을 응용 프로그램 폴더로 옮김
  local v=$1 cpu=x64 sum dmg at="$MAC_TOOLS/blender-dmg" i
  [ "$ARCH" = arm64 ] && cpu=arm64
  case $v-$cpu in
    5.3.1-arm64) sum=06033f8b57a87dc29cd93ad0046cb9b8aabfdcc7f03414bf31d652670da7288f;;
    5.2.6-arm64) sum=443a85db32d012141f7420a656f6eea6199a93e29fa32d306de087bb4b48abde;;
    4.5.18-arm64) sum=b3d17097e7ae8550183897d4a7455cabb96cfb4dfe9c377d7a9085d23c6cf507;;
    4.5.18-x64) sum=3a63826aa6611f00cfbd1dd6d5861af3c59559a45a7c233c53777b10924dee35;;
    *) die "이 기기에 맞는 블렌더가 아님: $v-$cpu";;
  esac
  [ ! -e "$APP" ] || die "$APP 가 이미 있음. 받은 것인지 가릴 수 없음"
  local name="blender-$v-macos-$cpu.dmg" url
  url="https://download.blender.org/release/Blender${v%.*}/$name"; dmg="$MAC_TOOLS/$name"
  fetch "$url" "$sum" "$dmg"
  # 위 값이 공식 목록의 값과도 같은지 봄
  curl --fail --silent --show-error --location --retry 3 "https://download.blender.org/release/Blender${v%.*}/blender-$v.sha256" | grep -Fx "$sum  $name" > /dev/null || die "공식 sha256 목록과 다름: $name"
  mkdir -p "$at"
  for i in 1 2 3; do hdiutil attach -nobrowse -readonly -mountpoint "$at" "$dmg" < /dev/null && break; [ $i = 3 ] && die "dmg 를 열지 못함"; sleep 10; done
  ditto "$at/Blender.app" "$APP"
  hdiutil detach "$at" || hdiutil detach -force "$at"
  rm "$dmg"
  # 판을 말하지 못하는 것도 결과임. 설치는 이어 가고, 시험 단계가 그 오류로 실패함
  local said; said=$("$APP/Contents/MacOS/Blender" --version 2>&1 | head -1) || true
  note blender "${said:-말하지 않음}" "$url (공식 sha256 $sum), $APP 로 옮김"
}

ffmpeg_() {
  if [ "$ARCH" = arm64 ]; then # video-build-guide 가 Apple Silicon 에 안내하는 명령 둘. 앞의 것에는 drawtext 가 없음
    brew install ffmpeg
    brew install ffmpeg-full
    brew --version; brew list --versions ffmpeg ffmpeg-full
    give MAC_FFMPEG "$(brew --prefix)/bin/ffmpeg"
    give MAC_FFMPEG_TEXT "$(brew --prefix ffmpeg-full)/bin/ffmpeg"
    note ffmpeg "$("$(brew --prefix)/bin/ffmpeg" -version | head -1)" "brew install ffmpeg"
    note ffmpeg-full "$("$(brew --prefix ffmpeg-full)/bin/ffmpeg" -version | head -1)" "brew install ffmpeg-full"
    return
  fi
  # install.md 의 macOS 절(Intel): evermeet.cx 의 정적 빌드 둘을 같은 폴더에 풂. 공식 sha256 은 없음. 아래는 서명(.sig)을 확인한 zip 의 값
  local d="$MAC_TOOLS/ffmpeg-9.1" n sum
  mkdir -p "$d"
  for n in ffmpeg ffprobe; do
    sum=9962f7b3c01af9ac89673c91df9ef998343a280ac0857c295e2d2a301820598a
    [ $n = ffprobe ] && sum=fe81b028c213d6387a5c6b315692b3ceddcd31eb6dae55bbcae257a862573918
    fetch "https://evermeet.cx/ffmpeg/$n-9.1.zip" "$sum" "$MAC_TOOLS/$n.zip"
    unzip -q -o "$MAC_TOOLS/$n.zip" "$n" -d "$d"
    note $n "$("$d/$n" -version | head -1)" "https://evermeet.cx/ffmpeg/$n-9.1.zip (sha256 $sum)"
  done
  give MAC_FFMPEG "$d/ffmpeg"
  give MAC_FFMPEG_TEXT "$d/ffmpeg"
}

hyperframes_() { # install.md 의 HyperFrames 절 그대로
  npm i -g --no-audit --no-fund "hyperframes@$HF"
  hyperframes browser ensure
  note node "$(node --version)" "actions/setup-node"
  note hyperframes "$(hyperframes --version | tail -1)" "npm i -g hyperframes@$HF"
  note chrome-headless-shell "$(hyperframes browser path | tail -1)" "hyperframes browser ensure"
}

emg_python() {
  "$PY311" -m pip install --quiet --disable-pip-version-check numpy==2.4.6 Pillow==13.0.0 "playwright==$PW"
  "$PY315" -m pip install --quiet --disable-pip-version-check numpy==2.5.5 Pillow==13.0.0
  PLAYWRIGHT_BROWSERS_PATH="$BROWSERS" "$PY311" -m playwright install chromium firefox
  give PLAYWRIGHT_BROWSERS_PATH "$BROWSERS"
  local p; for p in "$PY311" "$PY315"; do note python "$("$p" -c 'import sys, platform, numpy, PIL; print(sys.version.split()[0], platform.machine(), "numpy", numpy.__version__, "Pillow", PIL.__version__)')" "actions/setup-python, pip"; done
  note "playwright(python)" "$PW" "pip. 브라우저: $(ls "$BROWSERS" | tr '\n' ' ')"
}

pages() { # 작업 페이지를 열 브라우저
  npm i --prefix "$MAC_TOOLS/pw" --no-audit --no-fund "playwright@$PW" ${@+"$@"}
  PLAYWRIGHT_BROWSERS_PATH="$BROWSERS" "$MAC_TOOLS/pw/node_modules/.bin/playwright" install chromium firefox ${WITH_WEBKIT:+webkit}
  give PLAYWRIGHT_BROWSERS_PATH "$BROWSERS"
  give PLAYWRIGHT_AT "$MAC_TOOLS/pw/node_modules/playwright"
  note node "$(node --version)" "actions/setup-node"
  note playwright "$PW" "npm. 브라우저: $(ls "$BROWSERS" | tr '\n' ' ')"
}

office() { # vertical-pptx-setup 의 macOS 절 그대로
  brew install --cask libreoffice || die libreoffice
  zsh -lic 'npm i -g pptxgenjs@4' || die pptxgenjs # 새 터미널의 npm 에 깖. 확인 스크립트가 새 터미널에서 찾음
  note libreoffice "$(/Applications/LibreOffice.app/Contents/MacOS/soffice --version)" "brew --cask"
}

fast() { # 저장소의 빠른 묶음이 도구가 없어 건너뛰지 않게 함. 판은 박스 시험과 같음
  WITH_WEBKIT=1 pages pptxgenjs@4.0.1
  npm i --prefix "$MAC_TOOLS/omx" --ignore-scripts --no-audit --no-fund oh-my-codex@0.22.11
  brew install ffmpeg graphviz tmux
  "$PY311" -m pip install --quiet --disable-pip-version-check python-pptx==1.0.2 python-docx==1.2.0 fonttools numpy==2.4.6 Pillow==13.0.0 "playwright==$PW"
  # cinetic-studio 의 진짜 시험. 미리 만든 파일로만 깔리는지도 봄
  "$PY311" -m pip install --quiet --disable-pip-version-check --only-binary :all: scipy==1.17.1 skia-python==144.1 uharfbuzz==0.57.0 opencv-python-headless==5.1.0.95
  note cinetic "$("$PY311" -c 'import skia, uharfbuzz, scipy, cv2; print("skia", skia.__version__, "uharfbuzz", uharfbuzz.__version__, "scipy", scipy.__version__, "cv2", cv2.__version__)')" "pip --only-binary"
  "$PY311" -m venv --system-site-packages "$HOME/.venvs/playwright" # motion-sites 와 setup-playwright 가 찾는 자리
  brew install --cask libreoffice
  local jar=1.2026.6
  fetch "https://github.com/plantuml/plantuml/releases/download/v$jar/plantuml-$jar.jar" 89948f14c93756c7a3fb7b69078ff37e8489fd79dd430c582b931e2f65358690 "$MAC_TOOLS/plantuml.jar"
  # 배포할 저장소만 봄: 저장소 전체를 훑는 시험이 이 가지의 시험 도구를 배포할 코드로 여기지 않게, 도구를 뺀 사본에서 돌림
  local copy="$MAC_TOOLS/repo/banker"
  git clone --quiet "$GITHUB_WORKSPACE" "$copy"
  git -C "$copy" rm -r --quiet ci .github/workflows/mac-video.yml
  git -C "$copy" -c user.name=ci -c user.email=ci@localhost commit --quiet -m "시험 도구를 뺌"
  note banker "$(git -C "$copy" rev-parse --short 'HEAD^{tree}')" "이 가지에서 시험 도구를 뺀 나무의 번호"
  # 저장소 밖의 위 폴더에 두어, 저장소를 더럽히지 않고 node 가 찾게 함
  ln -s "$MAC_TOOLS/pw/node_modules" "$MAC_TOOLS/repo/node_modules"
  note ffmpeg "$(ffmpeg -version | head -1)" "brew install ffmpeg"
  note graphviz "$(dot -V 2>&1)" "brew install graphviz"
  note tmux "$(tmux -V)" "brew install tmux"
  note java "$(java -version 2>&1 | head -1)" "러너에 있는 것"
  note pwsh "$(pwsh --version 2>&1 || echo 없음)" "러너에 있는 것"
  note libreoffice "$(/Applications/LibreOffice.app/Contents/MacOS/soffice --version)" "brew --cask"
  note python "$("$PY311" --version)" "actions/setup-python"
}

case ${1:-} in
  machine) machine;;
  blender) blender "${2:?판}";;
  ffmpeg) ffmpeg_;;
  hyperframes) hyperframes_;;
  emg-python) emg_python;;
  pages) pages;;
  office) office;;
  fast) fast;;
  *) die "모르는 이름: ${1:-}";;
esac
