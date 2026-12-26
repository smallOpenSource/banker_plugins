# 설치 안내

이 스킬은 스스로 내려받지 않는다. 아래를 사용자에게 보이고, 묻고 설치한 뒤 `doctor --smoke` 가 종료 0 인지 본다.

| 프로그램 | 필요한 판 | 쓰는 곳 |
|---|---|---|
| Blender | 4.5 이상 6.0 미만. 돌려 본 판은 4.5, 5.2, 5.3. Intel Mac 은 4.5 LTS 만, Apple Silicon Mac 은 5.3 이상을 권함 | 입체 층. 풀면 약 1.3GB |
| Python 3.11 부터 3.15, Pillow, numpy | `doctor` 가 말하는 설치 명령대로 | 명령과 합성 |
| ffmpeg, ffprobe | 4.4 이상이고 `libvpx-vp9` 가 든 것 | 영상. ffprobe 는 HTML 화면에만 |
| Node | SKILL.md 의 표 | HTML 화면에만 |
| HyperFrames 0.8.216, chrome-headless-shell | HyperFrames 가 받는 chrome-headless-shell | HTML 화면에만 |

화면이 모두 PNG 면 Blender, Python, ffmpeg 만 있으면 된다. `doctor` 의 `node`, `hyperframes`, `browser`, `ffprobe` 줄과 `doctor --smoke` 의 "HyperFrames 점검" 이 "쓸 수 없음" 이라 종료 3 이어도, 나머지 줄이 모두 되면 이어 간다.
ffmpeg 4.4 의 영상은 같은 화질에서 새 판의 두 배 가까이 크다. 용량 상한을 넘으면 새 판을 쓰거나 `project.json` 의 `maxBytes` 를 올린다.
공식 내려받기 주소: Blender 는 `blender.org/download` 와 `download.blender.org/release`(지난 판), ffmpeg 는 `ffmpeg.org/download.html`.

## 돌려 본 PC

| PC | Blender | Python | ffmpeg | Node |
|---|---|---|---|---|
| Linux x64(Rocky Linux 8) | 4.5.18, 5.2.6, 5.3.1 | 3.11, 3.12, 3.13, 3.14, 3.15 | 4.4.9, 8.1.3 | 22.21.0, 24.5.0, 26.13.0 |
| Windows x64(Windows 10) | 4.5.18, 5.2.6, 5.3.1 | 3.11, 3.15 | 6.1.1, 9.1 | 24.19.0, 26.13.0 |
| macOS x64(가상 Intel Mac) | 4.5.18 | 3.11, 3.15 | 6.1.1, 9.1 | 22.23.3, 26.13.0 |
| macOS arm64(가상 Apple Silicon Mac, M1) | 4.5.18, 5.2.6, 5.3.1 | 3.11, 3.15 | 9.1 | 22.23.3, 26.13.0 |

- Windows 와 macOS 의 ffmpeg 6.1.1 과 Node 26.13.0 은 Blender 와 브라우저를 뺀 시험으로 봤다. 합성과 투명 영상 만들기는 들어 있다.
- 결과의 재생은 네 PC 모두 Playwright 의 Chromium 과 Firefox 로 봤다. Windows 의 Edge 와 macOS 의 Safari 에서는 아직 시험하지 않았다.
- 가상 Mac 은 GitHub Actions 의 macOS 15.8.3 이고, 그래픽은 Metal 이 되는 가상 장치(Apple Paravirtual device)다. Intel 은 그래픽 장치가 없는 가상 Mac 에서도, Blender 가 장치를 찾지 않게 한 시험용 설정으로 돌렸다.
- 사람이 쓰는 실제 Mac 에서는 아직 시험하지 않았고 렌더 시간도 재지 않았다. 실제 Mac 에서는 `doctor --smoke` 가 종료 0 인지 먼저 본다.

## Windows

관리자 권한 없이 된다.

1. Blender 의 `windows-x64.zip` 과, ffmpeg 내려받기 화면의 Windows 절이 잇는 Windows 용 빌드의 zip 을 받아 푼다.
2. 아래 "환경변수" 표대로 `blender.exe` 와 `ffmpeg.exe` 를 사용자 변수로 가리키고 새 터미널을 연다.
3. Python 은 `setup-python` 스킬, Node 는 `motion-graphic-setup` 스킬의 1절로 설치한다. Node 24 는 24.13.1 이상이어야 한다.
4. "HyperFrames" 절로 간다.

- Blender 의 설치 프로그램(`.msi`)으로 깔아도 된다. 관리자 승인이 필요하고, `Program Files\Blender Foundation` 에서 저절로 찾는다.

## macOS

칩마다 받는 것이 다르다. Blender 5.0 부터는 Intel Mac 용이 나오지 않으므로 Intel Mac 은 4.5 LTS 를 받는다.

1. Intel Mac 은 `blender-4.5.18-macos-x64.dmg`, Apple Silicon Mac 은 `blender-5.3.1-macos-arm64.dmg` 를 열어 `Blender.app` 을 응용 프로그램 폴더로 옮긴다. `/Applications/Blender.app` 에서 저절로 찾는다.
2. Apple Silicon Mac 의 ffmpeg 와 ffprobe 는 `brew install ffmpeg` 로 설치한다. Intel Mac 의 ffmpeg 는 내려받기 화면의 macOS 절이 잇는 정적 빌드(evermeet.cx)를 받는다. ffprobe 는 거기서 따로 받는다. 같은 폴더에 풀고 `EMG_FFMPEG` 로 ffmpeg 를 가리킨다. 브라우저로 받았으면 `xattr -d com.apple.quarantine <ffmpeg 의 경로> <ffprobe 의 경로>` 를 한 번 돌린다. 이 빌드에는 서명이 없어, 그대로 두면 macOS 가 실행을 막는다.
3. Python 은 `setup-python` 스킬, Node 는 `motion-graphic-setup` 스킬의 1절로 설치한다.
4. "HyperFrames" 절로 간다.

- 실제 Mac 에서는 아직 시험하지 않았다. 시험한 Mac 은 위의 "돌려 본 PC" 에 있다.

## Linux

x64 만 된다. 화면이 없는 서버도 된다. 빈 Rocky Linux 8 과 Debian 13 에서 1번과 2번의 줄을 그대로 돌리고, 미리 깐 Node 와 HyperFrames 를 붙여 `doctor --smoke` 와 `draft` 까지 확인했다.

1. 배포판에 맞는 줄로 라이브러리, ffmpeg, Python 을 설치한다. 둘째 줄의 라이브러리는 chrome-headless-shell 이 쓴다.

Rocky Linux 8. ffmpeg 는 RPM Fusion 의 4.4

```text
sudo dnf install -y tar xz libX11 libXi libXfixes libXrender libSM libICE libxkbcommon mesa-libGL
sudo dnf install -y nspr nss atk at-spi2-atk libXcomposite libXdamage libXrandr mesa-libgbm alsa-lib dejavu-sans-fonts
sudo dnf install -y epel-release dnf-plugins-core https://mirrors.rpmfusion.org/free/el/rpmfusion-free-release-8.noarch.rpm
sudo dnf config-manager --set-enabled powertools
sudo dnf install -y ffmpeg
sudo dnf install -y python3.11 python3.11-pip
```

Debian 13

```text
sudo apt-get update
sudo apt-get install -y ffmpeg xz-utils libx11-6 libxi6 libxfixes3 libxrender1 libsm6 libice6 libxkbcommon0 libgl1
sudo apt-get install -y libnspr4 libnss3 libatk1.0-0t64 libatk-bridge2.0-0t64 libxcomposite1 libxdamage1 libxrandr2 libgbm1 libasound2t64 fonts-dejavu-core
sudo apt-get install -y python3 python3-venv
```

2. Blender 의 `linux-x64.tar.xz` 를 받아 홈의 `blender` 폴더에 푼다. `~/blender/blender-<판>-linux-x64/blender` 를 저절로 찾는다. `/opt` 에 풀어도 된다.

```text
mkdir -p ~/blender
tar -xf blender-5.3.1-linux-x64.tar.xz -C ~/blender
```

3. Node 는 `motion-graphic-setup` 스킬의 1절로 설치한다. Debian 의 기본 `nodejs` 는 판이 낮아 쓰지 않는다.
4. "HyperFrames" 절로 간다.

- 글꼴이 하나도 없는 PC 에서는 브라우저가 화면에 실은 글꼴도 읽지 못한다. 위의 줄에 글꼴 하나가 들어 있다.
- 다른 배포판에서 라이브러리가 없다는 오류가 나면 `ldd <실행 파일>` 의 `not found` 줄이 빠진 것 모두다. Blender 와 chrome-headless-shell 을 둘 다 본다. 그 배포판에서 이 파일들이 든 꾸러미를 설치한다.

## HyperFrames

HTML 화면을 쓸 때만 필요하다.

1. `npm i -g hyperframes@0.8.216`
2. `hyperframes browser ensure`. chrome-headless-shell 을 받는다.

- 전역 설치는 PC 에 하나다. 다른 판이 이미 있으면 바꾼 뒤에는 `motion-graphic-make` 도 이 판을 쓴다고 알리고, 물은 뒤에만 바꾼다.
- 전역 설치를 건드리지 않으려면 `npm i --prefix <폴더> --ignore-scripts hyperframes@0.8.216` 으로 따로 깔고, `EMG_HYPERFRAMES` 로 `<폴더>/node_modules/.bin/hyperframes`(Windows 는 `hyperframes.cmd`)를 가리킨다. 2번의 `browser ensure` 도 이 경로의 hyperframes 로 부른다.

## 파일을 옮겨 설치(인터넷 없는 PC)

1. 인터넷이 되는 PC 에서 같은 운영체제용으로 받는다.
   - Blender 의 압축 파일. Windows `.zip`, Linux `.tar.xz`, macOS `.dmg`(칩에 맞는 것)
   - ffmpeg 와 ffprobe 의 정적 빌드
   - Pillow 와 numpy 의 wheel. 쓸 파이썬과 같은 판용
   - Node 의 압축 파일, 위의 `npm i --prefix` 로 깐 HyperFrames 폴더, chrome-headless-shell 이 든 폴더
2. 옮겨 풀고 아래 환경변수로 가리킨다. 관리자 권한은 필요 없다. 폴더는 통째로 옮긴다.
3. wheel 은 `doctor` 가 말하는 설치 명령 끝에 `--no-index --find-links <폴더>` 를 붙여 설치한다.

- Linux 는 위의 라이브러리도 있어야 한다. 없으면 그 배포판의 꾸러미 파일도 옮긴다.

## 환경변수

| 이름 | 값 |
|---|---|
| `EMG_BLENDER` | Blender 실행 파일. Windows 는 `blender.exe`, macOS 는 `Blender.app/Contents/MacOS/Blender` |
| `BANKER_BLENDER` | 같음. `codebase-video` 와 함께 쓸 Blender 하나를 정할 때 |
| `EMG_FFMPEG` | ffmpeg 실행 파일 |
| `EMG_FFPROBE` | ffprobe 실행 파일. ffmpeg 와 같은 폴더에 있으면 필요 없음 |
| `EMG_HYPERFRAMES` | hyperframes 실행 파일 |
| `HYPERFRAMES_BROWSER_PATH` | chrome-headless-shell 실행 파일 |

값은 절대 경로로 준다. 사용자 변수로 두지 않았으면 명령마다 같은 줄에 준다. 앞 명령에서 준 값은 다음 명령에 남지 않는다.

- macOS, Linux, Git Bash: `EMG_BLENDER=<경로> <파이썬> -B "<S>/scripts/emg.py" build <폴더>`
- PowerShell: `$env:EMG_BLENDER = "<경로>"; & <파이썬> -B "<S>/scripts/emg.py" build <폴더>`
