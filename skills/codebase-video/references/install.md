# 설치 안내

이 스킬은 스스로 내려받지 않음. 아래를 사용자에게 보여 주고, 설치 뒤 `doctor --smoke` 로 확인.

| 프로그램 | 필요한 판 | 크기 |
|---|---|---|
| 블렌더 | 4.5 이상 6.0 미만. 돌려 본 판은 4.5, 5.2, 5.3. Intel Mac 은 4.5 LTS 만, Apple Silicon Mac 은 5.3 이상을 권함 | 풀면 약 1.3GB |
| ffmpeg | 4.4 이상이고 libx264 가 든 것. 배포마다 판 글이 달라, 되는지는 `doctor --smoke` 의 굽기로 정함 | 약 100~200MB |

공식 내려받기 주소: 블렌더는 `blender.org/download` 와 `download.blender.org/release`(지난 판), ffmpeg 는 `ffmpeg.org/download.html`

## Windows

관리자 권한 없이 됨.

1. 블렌더의 `windows-x64.zip` 과, ffmpeg 내려받기 화면의 Windows 절이 잇는 Windows 용 빌드의 zip 을 받아 풂
2. 아래 표의 환경 변수를 사용자 변수로 더해 `blender.exe` 와 `ffmpeg.exe` 를 가리키고, 새 터미널을 엶

- 블렌더의 설치 프로그램(`.msi`)으로 깔아도 됨. 관리자 승인이 필요하고, `Program Files\Blender Foundation` 에서 저절로 찾음

## macOS

칩마다 받는 것이 다름. 블렌더 5.0 부터는 Intel Mac 용이 나오지 않으므로 Intel Mac 은 4.5 LTS 를 받음.

1. Intel Mac 은 `blender-4.5.18-macos-x64.dmg`, Apple Silicon Mac 은 `blender-5.3.1-macos-arm64.dmg` 를 열어 `Blender.app` 을 응용 프로그램 폴더로 옮김. `/Applications/Blender.app` 에서 저절로 찾음
2. Apple Silicon Mac 의 ffmpeg 는 `brew install ffmpeg`. 저절로 찾으므로 아래 3번과 4번은 하지 않음
3. Intel Mac 의 ffmpeg 는 내려받기 화면의 macOS 절이 잇는 정적 빌드(evermeet.cx)를 받아 풀고, 아래 표의 환경 변수로 가리킴
4. 브라우저로 받았으면 `xattr -d com.apple.quarantine <푼 ffmpeg 의 경로>` 를 한 번 돌림. 이 빌드에는 서명이 없어, 그대로 두면 macOS 가 실행을 막음

- 실제 Mac 에서는 아직 시험하지 않음. 시험한 Mac 은 [limits.md](limits.md) "돌려 본 PC"

## Linux

x64 만. 화면 없는 서버도 됨. 빈 Rocky Linux 8 과 Debian 13 에서 아래 줄을 그대로 돌려 `doctor --smoke` 까지 확인함.

1. 배포판에 맞는 줄로 라이브러리와 ffmpeg 를 설치

Rocky Linux 8. ffmpeg 는 RPM Fusion 의 4.4

```text
sudo dnf install -y tar xz libX11 libXi libXfixes libXrender libSM libICE libxkbcommon mesa-libGL
sudo dnf install -y epel-release dnf-plugins-core https://mirrors.rpmfusion.org/free/el/rpmfusion-free-release-8.noarch.rpm
sudo dnf config-manager --set-enabled powertools
sudo dnf install -y ffmpeg
```

Debian 13

```text
sudo apt-get update
sudo apt-get install -y ffmpeg xz-utils libx11-6 libxi6 libxfixes3 libxrender1 libsm6 libice6 libxkbcommon0 libgl1
```

2. 블렌더의 `linux-x64.tar.xz` 를 받아 홈의 `blender` 폴더에 풂. `~/blender/blender-<판>-linux-x64/blender` 를 저절로 찾음. `/opt` 에 풀어도 됨

```text
mkdir -p ~/blender
tar -xf blender-5.3.1-linux-x64.tar.xz -C ~/blender
```

- 다른 배포판에서 라이브러리가 없다는 오류가 나면 `ldd ~/blender/blender-5.3.1-linux-x64/blender` 의 `not found` 줄이 빠진 것 모두. 그 배포판에서 이 파일들이 든 패키지를 설치

## 파일을 옮겨 설치(인터넷 없는 PC)

1. 인터넷이 되는 PC 에서 같은 운영체제용 압축 파일을 받음. 블렌더는 Windows `.zip`, Linux `.tar.xz`, macOS `.dmg`(칩에 맞는 것)
2. ffmpeg 는 정적 빌드(파일 하나로 도는 것)를 받음
3. 두 파일을 옮겨 풂. 관리자 권한은 필요 없음
4. 환경 변수로 실행 파일을 가리킴

- Linux 는 위의 라이브러리도 있어야 함. 화면이 있는 PC 에는 대개 들어 있음. 없으면 그 배포판의 패키지 파일도 옮김

| 환경 변수 | 값 |
|---|---|
| `CODEBASE_VIDEO_BLENDER` | 블렌더 실행 파일의 절대 경로. Windows 는 `blender.exe` |
| `BANKER_BLENDER` | 같음. `editable-motion-graphic` 과 함께 쓸 블렌더 하나를 정할 때 |
| `CODEBASE_VIDEO_FFMPEG` | ffmpeg 실행 파일의 절대 경로 |

## 찾는 순서

1. 위 환경 변수. 블렌더는 `CODEBASE_VIDEO_BLENDER` 가 먼저. 값이 틀리거나 판이 맞지 않으면 다른 곳을 찾지 않고 끝 코드 3
2. `PATH`
3. 운영체제마다 흔한 설치 자리

- ffmpeg 는 처음 찾은 것을 씀
- 블렌더는 찾은 것 가운데 돌려 본 가장 새 판을 씀. `PATH` 의 것을 지나치면 알림. 돌려 보지 않은 5.x 만 있으면 알리고 그것을 씀

## 블렌더가 죽을 때

| 모양 | 까닭 | 할 일 |
|---|---|---|
| macOS 의 끝 코드 139(SIGSEGV) | 기본 Metal 장치를 얻지 못했을 수 있음. 샌드박스가 그래픽 장치를 가리거나 그래픽 장치가 없는 가상 Mac 이어도 남 | 샌드박스 밖에서 다시 부름. Codex 는 승인을 청함. Apple Silicon 은 블렌더 5.3 이상이면 장치가 없어도 뜸 |
| `Illegal instruction`, 끝 코드 132, Windows 의 `EXCEPTION_ILLEGAL_INSTRUCTION` | 이 CPU 에 없는 명령. 옛 CPU 이거나 CPU 기능을 가린 가상 머신 | 가상 머신이면 CPU 종류를 호스트와 같게 바꿈. 블렌더 5.x 이면 4.5 LTS 로 바꿔 봄 |
