---
name: build-testbox
description: "이 PC 가 스스로 구성하는 범용 시험 환경. 서비스 시험용 브라우저 행렬(Playwright Chromium 과 WebKit, 데스크톱과 모바일 기기 에뮬레이션)과 배포 시험용 컨테이너 OS(Rocky Linux 8, 9)를 병렬로 실행. run 은 내려받지 않고 못 돈 칸은 unverified 와 사유로 끝남. 받기는 확인 뒤 setup --yes 로만. 'build-testbox'/'테스트박스 구성'/'멀티 OS 브라우저 시험'/'컨테이너 OS 시험'/'사파리 크롬 모바일 시험' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# build-testbox: 브라우저 행렬과 컨테이너 OS 를 병렬로 돌리는 시험 환경

이 스킬을 쓰는 PC, 서버, 세션이 자기 자원으로 시험 환경을 꾸린다. 특정 테스트박스를 전제하지 않는다.
스크립트는 순수 Node 18+ 이고 의존성이 없다. 브라우저 칸은 Playwright 가 요구하는 Node 에서만 돈다(1.64 는 Node 20 이상). 모자라면 Playwright 를 불러오지 않고 `needs-playwright` 와 필요한 판을 남긴다. Playwright 는 이 저장소의 의존성이 아니라 설치된 것을 찾아 불러온다. 찾는 순서는 아래와 같고, 앞의 것이 있으면 뒤는 보지 않는다.

1. `--playwright-dir <폴더>`: `node_modules/playwright` 를 담은 폴더
2. 환경 변수 `BUILD_TESTBOX_PLAYWRIGHT_DIR`: 1 과 같은 뜻
3. `--playwright-from-project` 일 때 작업 폴더의 프로젝트 설치(그 프로젝트 코드가 돎)
4. 전역 npm root

1 이나 2 로 준 폴더에 Playwright 가 없으면 3, 4 로 넘어가지 않고 그 폴더를 적어 "없음" 으로 보고한다.
답변은 한글.

| 묶음 | 칸 | 엔진 |
|---|---|---|
| 브라우저(서비스 시험) | 기기 하나가 칸 하나. 기본 `Desktop Chrome`, `Pixel 7`(chromium), `Desktop Safari`, `iPhone 15`(webkit) | 호스트의 Playwright, 또는 `--browser-in-container` 로 Playwright 공식 이미지 |
| 컨테이너 OS(배포 시험) | OS 하나가 칸 하나. 기본 `rocky8`, `rocky9` | docker 또는 podman |

- 두 묶음은 같은 순간에 시작한다. 묶음 안에서도 칸마다 `--jobs` 개까지 동시에 돈다
- Safari 는 WebKit 에뮬레이션, 모바일은 Playwright 기기 에뮬레이션이다. 실제 Safari, iOS 시뮬레이터는 범위 밖이다
- macOS 칸은 없다. `--os`, `--image`, `--images` 에 `macos` 를 주면 아무 칸도 돌리지 않고 안내와 함께 종료 2 로 끝난다. 스킬 자체는 macOS 에서도 돈다(브라우저 칸과 Rocky 칸)

## 언제 쓰나

- 로컬 서비스(127.0.0.1)를 Chrome 과 Safari 계열, PC 와 모바일 화면으로 한 번에 열어 보고 싶을 때
- 배포 스크립트나 설치 명령을 Rocky Linux 8, 9 컨테이너에서 같이 돌려 보고 싶을 때
- airgap 에서도 "무엇이 돌았고 무엇이 왜 못 돌았는지" 를 거짓 통과 없이 남기고 싶을 때

## 쓰지 않을 때

- Playwright 자체의 설치와 OS 라이브러리, Xvfb 준비. setup-playwright 를 쓴다
- 등록된 SSH 테스트박스에서 저장소 시험을 돌릴 때. remains 를 쓴다
- macOS 안에서 명령을 시험할 때. 그 Mac 의 셸에서 직접 돌린다

## setup-playwright 와 역할 나눔

| 일 | 맡는 스킬 |
|---|---|
| Playwright 패키지 설치, OS 라이브러리(dnf, apt), Xvfb, `PLAYWRIGHT_BROWSERS_PATH` | setup-playwright |
| 이미 있는 Playwright 로 브라우저 빌드 받기(`npx --no-install playwright install <이름>`) | build-testbox `setup` |
| 컨테이너 이미지 받기(Rocky, Playwright 공식 이미지) | build-testbox `setup` |
| 브라우저 행렬과 컨테이너 OS 실행, 판정, 결과 기록 | build-testbox `run` |

- Playwright 패키지가 없거나 지금 Node 가 그 Playwright 가 요구하는 판보다 낮으면 브라우저 칸은 `unverified(needs-playwright)` 이다. 없으면 setup-playwright 를, Node 가 낮으면 사유에 적힌 판의 Node 를 안내한다

## 자리 표시

| 자리 | 뜻 |
|---|---|
| `<S>` | 이 스킬 디렉터리 절대경로(아래 런타임 표) |
| `<out>` | 결과 폴더. 기본 `./.testbox/<UTC 시각>` |

- 명령은 `node "<S>/scripts/testbox.mjs" <detect|run|setup> [인자]` 꼴로 실행한다
- 셸 변수는 도구 호출 사이에 남지 않는다. 명령마다 실제 경로를 적는다

## 런타임 표

| 항목 | Claude Code | Codex |
|---|---|---|
| 스킬 디렉터리 | 스킬 맨 위 "Base directory for this skill:" 경로 | Codex 스킬 목록이 보이는 이 SKILL.md 경로의 폴더. npm 설치는 `~/.codex/skills/banker-build-testbox/`, 플러그인 설치는 `~/.codex/plugins/cache/<마켓플레이스>/banker/<판>/skills/build-testbox/`. 절대경로로 씀 |
| `detect` | 바로 실행 | 엔진 소켓과 브라우저 실행 때문에 승인 요청(아래 승인 표) |
| `run` | 바로 실행 | 승인 요청 |
| `setup` 확인 | `AskUserQuestion` | `request_user_input`. 없으면 번호 붙인 평문 선택지로 묻고 답을 기다림 |
| `setup --yes` | 확인 뒤 실행 | 확인 뒤 네트워크 승인 요청 |

## 순서

1. `detect` 로 준비된 것을 본다. 없는 것이 있어도 2에서 칸을 빼지 않는다
2. 사용자가 요청한 칸을 모두 `run` 한 번에 넣는다
   - 이미지, 브라우저, 엔진이 없는 칸도 넣는다. 그 칸은 `unverified` 와 사유로 `results.json` 에 남는다. 빼면 요청한 칸이 결과에서 사라진다
   - `--os none` 은 사용자가 컨테이너를 청하지 않았을 때만 준다
   - 예(브라우저와 Rocky 8, 9 를 함께 청함): `run --url http://127.0.0.1:3000 --os rocky8,rocky9 --cmd "sh install.sh"`
3. 결과를 보고한다. 보고의 첫 줄은 `run` 요약의 첫 줄(`pass <n>, fail <n>, unverified <n>`)을 그대로 옮긴 것이다. 그 아래에 못 돈 칸을 하나씩 사유와 함께 적는다
4. 받으면 돌 수 있는 칸이 있으면(`needs-image`, `needs-browser`) 같은 보고에 `setup` 계획을 보이고 확인을 받는다(아래 "setup 확인 절차")
   - Rocky 8, RHEL 8 계열(EL8) 호스트의 webkit 칸은 `needs-browser` 여도 webkit 을 받으면 돈다고 말하지 않는다. Playwright 공식 이미지(약 2GB, `setup --playwright-image`)와 `run --browser-in-container` 가 필요하다고 알리고, 그 크기를 합계에 넣는다. 호스트 판은 `detect` 첫 줄에 나온다
   - `timeout`, `launch-failed` 칸에는 내려받기를 권하지 않는다. 받으면 돈다는 근거가 없다. 아래 "칸 상태와 사유" 의 안내를 적는다
   - 받았으면 2와 같은 인자로(EL8 의 webkit 칸은 `--browser-in-container` 를 더해) `run` 을 다시 돌리고 3부터 다시 한다
   - 사용자가 받지 않기로 하면 그 칸은 `unverified` 로 끝난다. 마지막 보고의 첫 줄도 3과 같다

## 하위 명령

| 명령 | 내용 |
|---|---|
| `detect [--json] [--engine ...] [--os ...] [--image <os>=<이미지>] [--playwright-from-project] [--playwright-dir <폴더>]` | 호스트 OS(Linux 는 배포판과 판도), 아키텍처, Playwright 위치와 판, 브라우저별 실제 headless 실행 결과(chromium 은 headless shell 과 전체 chromium 을 따로), 엔진(docker 가 podman 에뮬레이션인지), 로컬 이미지 유무(`image inspect`). 내려받지 않음 |
| `run [옵션]` | 브라우저 묶음과 컨테이너 묶음을 병렬 실행. 내려받지 않음 |
| `setup [--images <os,...>] [--browsers <이름,...>] [--playwright-image] [--yes]` | `--yes` 가 없으면 받을 것과 대략 크기만 보이고 종료 0. 이름을 주지 않으면 로컬에 없는 기본 이미지와 빌드가 없는 브라우저가 대상 |

`run` 옵션

| 옵션 | 뜻 | 기본 |
|---|---|---|
| `--url <loopback URL\|파일>` | 브라우저 묶음 대상. 없으면 브라우저 묶음은 요청 안 됨 | 없음 |
| `--browsers chromium,webkit` | 브라우저 거름 | 둘 다 |
| `--devices "<이름>,..."` | Playwright 기기 이름. 기기의 `defaultBrowserType` 으로 돎 | 위 4개 |
| `--browser-in-container` | 브라우저 칸을 `mcr.microsoft.com/playwright:v<호스트 Playwright 판>-noble` 안에서 돌림. http, https URL 만 | 꺼짐 |
| `--os rocky8,rocky9` | 컨테이너 대상. `none` 이면 컨테이너 묶음을 빼고, 다른 이름은 `--image` 와 함께 | `rocky8,rocky9` |
| `--image <os>=<이미지>` | 이미지 바꾸기. `playwright=<이미지>` 는 `--browser-in-container` 이미지 | rocky8 `docker.io/rockylinux/rockylinux:8`, rocky9 `:9` |
| `--cmd "<명령>"` | 컨테이너 안 `/src` 에서 `sh -c` 로 실행 | `cat /etc/os-release` |
| `--src <dir>` | 컨테이너로 넣을 소스 | 작업 폴더 |
| `--engine auto\|docker\|podman` | `auto` 는 실제 docker, podman, podman 에뮬레이션 docker 순 | `auto` |
| `--network bridge\|none\|host` | 컨테이너 네트워크 | 엔진 기본 |
| `--jobs N` | 묶음마다 동시 칸 수 | `min(4, CPU 수)` |
| `--timeout <초>` | 칸마다 시간 제한. 브라우저를 띄우는 제한도 이 값이 됨 | 300, 띄우기는 60 |
| `--out <dir>` | 결과 폴더 | `./.testbox/<시각>` |
| `--playwright-from-project` | 프로젝트 `node_modules` 의 Playwright(그 프로젝트 코드가 돎) | 꺼짐 |
| `--playwright-dir <폴더>` | 이 폴더의 `node_modules/playwright` 를 씀. `detect`, `setup` 에도 씀. 환경 변수 `BUILD_TESTBOX_PLAYWRIGHT_DIR` 보다 앞 | 없음 |
| `--allow-remote` | loopback 이 아닌 URL 도 엶 | 꺼짐 |
| `--json` | 결과 JSON 한 줄 출력 | 꺼짐 |

- 배포 시험 명령은 사용자가 준다. Rocky 기본 이미지에는 node, npm 이 없다
  - 온라인 예: `--cmd "dnf -y install nodejs && node -v"`(bridge 네트워크와 저장소 미러 필요)
  - 오프라인 예: `--cmd "cat /etc/os-release && rpm -q bash"`
- 컨테이너 칸: `image inspect`(받지 않음), `create`, 소스 사본을 `cp` 로 `/src` 에, `start -a`, 끝나면 `rm -f`. 바인드 마운트는 쓰지 않는다(SELinux 재라벨, Windows 경로 문제)
  - 소스 사본: git 저장소면 추적 파일과 무시되지 않은 새 파일(작업 트리 내용), 아니면 `node_modules`, `.git`, `.testbox` 를 뺀 전부. 결과 폴더는 뺀다
  - 이름은 `banker-testbox-<난수>-<os>`. 시간 초과, SIGINT, SIGTERM, SIGHUP 에서도 지운다
- 브라우저 칸: 브라우저 종류마다 한 번 띄우고 기기마다 새 컨텍스트. 응답 상태, 페이지 오류 수, 콘솔 오류 수, 제목, 스크린숏(`<out>/browser-<기기>.png`). 통과는 응답 2xx 나 3xx(파일 URL 은 응답 없음)이고 페이지 오류 0

## 칸 상태와 사유

| 상태 | 사유 | 뜻과 안내 |
|---|---|---|
| `pass` | | 통과 |
| `fail` | `exit-<n>` | 컨테이너 안 명령이 0 이 아닌 값으로 끝남 |
| `fail` | `http-<n>` | 응답이 2xx, 3xx 가 아님 |
| `fail` | `page-error` | 페이지가 예외를 던짐, 또는 페이지를 열지 못함 |
| `unverified` | `needs-playwright` | Playwright 패키지 없음(setup-playwright). 또는 그 Playwright 가 요구하는 것보다 낮은 Node(사유에 필요한 판) |
| `unverified` | `needs-browser` | 브라우저 빌드 없음. `setup --browsers <이름>`. EL8 호스트의 webkit 은 `setup --playwright-image` 뒤 `--browser-in-container` |
| `unverified` | `needs-image` | 로컬 이미지 없음. `setup --images <os>` 또는 `setup --playwright-image` |
| `unverified` | `needs-engine` | docker, podman 없음이나 엔진에 연결 못 함 |
| `unverified` | `needs-network` | `setup` 의 원천에 닿지 못함 |
| `unverified` | `needs-tool` | 컨테이너 안 명령 종료 127(명령 없음). 이미지에 도구를 넣거나 `--cmd` 를 바꿈 |
| `unverified` | `host-deps` | 브라우저 실행에 필요한 OS 라이브러리 없음(Rocky 8 의 WebKit 등). `--browser-in-container` |
| `unverified` | `launch-failed` | 그 밖의 실행 실패. 로그 확인 |
| `unverified` | `unknown-device` | 이 Playwright 판에 없는 기기 이름 |
| `unverified` | `timeout` | 시간 초과. 빌드나 이미지가 없는 것이 아니므로 받아도 풀리지 않음. `--timeout` 을 늘려 다시 돌리고 로그 확인 |
| `unverified` | `sandbox` | 엔진이나 브라우저의 권한 오류(Codex 샌드박스, 소켓 권한). 승인 뒤 다시 |

- `--url` 이 없으면 브라우저 칸은 만들지 않고 요약에 "브라우저 묶음 요청 안 됨" 한 줄을 쓴다(판정에 넣지 않음). `--os none` 도 같은 꼴
- Firefox 기기(`Desktop Firefox`)와 `macos` 칸은 사용 오류다(범위 밖)

## 종료 코드

| 명령 | 코드 |
|---|---|
| `run` | 0 요청한 모든 칸 `pass`, 1 `fail` 1칸 이상, 4 `fail` 없이 `unverified` 1칸 이상, 2 사용 오류, 3 내부 오류나 결과 폴더 쓰기 실패, 129, 130, 143 SIGHUP, SIGINT, SIGTERM(만든 컨테이너를 지운 뒤) |
| `setup` | 0 받고 확인됨(또는 계획만 보임), 1 일부 실패, 4 실패 없이 닿지 못한 원천이 있음("네트워크 필요"), 2 사용 오류 |
| `detect` | 0, 사용 오류 2 |

- 요약 첫 줄: `pass <n>, fail <n>, unverified <n>`
- 결과: `<out>/results.json`(칸마다 상태, 사유, 시작과 끝 시각, 로그 경로, 컨테이너 칸은 네트워크 모드), `<out>/summary.md`. 화면에도 같은 표를 낸다

## setup 확인 절차

1. `node "<S>/scripts/testbox.mjs" setup [이름들]` 로 계획을 본다(아무것도 받지 않음)
2. 계획(무엇을, 대략 크기)을 사용자에게 보이고 확인을 받는다(질문 도구는 런타임 표)
3. 확인을 받으면 같은 인자에 `--yes` 를 붙여 실행한다. Codex 는 네트워크 승인을 요청한다
4. 출력의 `needs-network` 줄과 실패 줄을 그대로 보고한다

| 대상 | 대략 크기 |
|---|---|
| rocky8, rocky9 이미지 | 약 200MB, 약 180MB |
| chromium(headless shell 포함) | 약 280MB |
| webkit | 약 100MB(EL8 호스트는 이것으로 돌지 않음. 아래 공식 이미지) |
| Playwright 공식 이미지(`--playwright-image`) | 약 2GB |

- `--yes` 는 받기 전에 원천마다 15초 안의 확인을 한다. 레지스트리는 `https://<호스트>/v2/`(docker.io 는 `registry-1.docker.io`, loopback 레지스트리는 http), 브라우저는 `PLAYWRIGHT_DOWNLOAD_HOST`(chromium 은 `PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST` 도) 또는 `https://cdn.playwright.dev`. 주소의 사용자 정보는 뗀다. HTTP 답이면 401, 404 도 닿은 것이다
- 닿지 못한 원천의 항목은 받지 않고 `needs-network` 로 남긴다. `CODEX_SANDBOX_NETWORK_DISABLED=1` 이면 "Codex 샌드박스가 네트워크를 막음" 으로 구분한다
- 받는 순서: 이미지(준 순서), 그다음 브라우저. 하나씩 받고, 받을 때마다 `image inspect` 나 실제 headless 실행으로 확인한다
- 브라우저 설치는 `npx --no-install playwright install <이름>` 을 홈 폴더에서 실행한다(`--playwright-dir` 이나 `BUILD_TESTBOX_PLAYWRIGHT_DIR` 이면 그 폴더, `--playwright-from-project` 면 작업 폴더)
- Playwright 패키지를 찾지 못하면 브라우저 항목은 받지 않고 `failed` 로 남기며(종료 1) 찾아본 곳을 적는다

## Codex 샌드박스 승인

| 동작 | 이유 | 요청 |
|---|---|---|
| 컨테이너 실행(`detect`, `run`) | 엔진 소켓, rootless podman 의 사용자 네임스페이스 | `sandbox_permissions: "require_escalated"` |
| 브라우저 실행(`detect`, `run`) | 브라우저 프로세스와 네임스페이스 | 같음 |
| 포트 | 시험 대상 서버는 사용자가 띄운 127.0.0.1 포트. 이 스킬은 포트를 열지 않음 | 서버 실행 쪽 승인 |
| 네트워크(`setup --yes`, `--network bridge` 의 명령) | 레지스트리, 브라우저 서버, 컨테이너 안 `dnf` | 같음 |
| 작업 폴더 밖 쓰기 | 소스 사본과 실행기 사본을 OS 임시 폴더에 만듦 | 같음 |
| `--network host` | 그 칸의 네트워크 격리가 풀림. `--browser-in-container` 는 Linux 에서 호스트 loopback 에 닿으려고 이것을 씀 | 같음, 사용자에게 알림 |

- Codex 는 명령 하나씩 승인을 요청한다. `&&` 로 묶지 않는다
- 권한 오류로 끝난 칸은 `unverified(sandbox)` 다. 승인 뒤 다시 실행한다

## 오프라인 동작

- `run`, `detect` 는 내려받지 않는다. 없는 이미지, 브라우저, 엔진은 `unverified` 와 "무엇을 setup 하면 되는지" 로 끝난다
- `setup --yes` 는 원천마다 15초 안에 확인하고, 닿지 못하면 받지 않고 종료 4 와 "네트워크 필요" 로 끝난다

## 함정

- Rocky 8, RHEL 8 은 Playwright 공식 지원 OS 가 아니다. WebKit 은 받아도 OS 라이브러리(glibc 2.28)가 모자라 돌지 않는다. `--browser-in-container`(공식 이미지 약 2GB, `setup --playwright-image`)로 돌린다
- `--browser-in-container` 는 호스트 Playwright 패키지와 그것이 의존하는 `playwright-core` 를 `cp` 로 넣는다. 공식 이미지 판은 호스트 Playwright 판과 같아야 한다. Linux 밖에서는 loopback URL 을 `host.containers.internal`(podman)이나 `host.docker.internal`(docker)로 바꿔 연다. 이 경로는 Linux 밖에서 실측하지 않았다
- `--network host` 는 칸의 네트워크 격리를 푼다. `results.json` 의 칸에 네트워크 모드가 남는다
- rootless podman 의 엔진 기본 네트워크는 `bridge` 가 아니라 `slirp4netns` 나 `pasta` 일 수 있다. `results.json` 에는 엔진이 실제로 쓴 모드를 적는다
- docker 명령이 podman 에뮬레이션이면 엔진 이름은 docker 여도 지우기는 `rm -f -t 0`(즉시 종료)를 쓴다
- Node 의 fetch 는 `HTTPS_PROXY` 를 따르지 않는다(Node 24 는 `NODE_USE_ENV_PROXY=1` 일 때만). 프록시만 열린 망에서 `setup` 의 확인이 실패하면 `needs-network` 로 보인다
- `run` 의 기본 결과 폴더 `./.testbox/` 는 작업 폴더 안에 생긴다. git 저장소면 `.gitignore` 에 넣는다

## 출처

- Playwright 브라우저 위치와 `PLAYWRIGHT_BROWSERS_PATH`: https://playwright.dev/docs/browsers
- Playwright 기기 에뮬레이션과 `devices`: https://playwright.dev/docs/emulation
- Playwright 지원 OS: https://playwright.dev/docs/intro , Rocky 8 의 WebKit 라이브러리 부족 보고: https://github.com/microsoft/playwright/issues/11122
- Playwright 공식 이미지: https://playwright.dev/docs/docker
- Rocky Linux 이미지(`docker.io/rockylinux/rockylinux`): https://hub.docker.com/r/rockylinux/rockylinux
