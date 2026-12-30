# Changelog

## [0.36.0] - 미출시

### Security
- **`audit-security` 가 찾은 키를 그 키의 서비스에 보내던 것.** 이 스킬이 처음 들어간 판부터 0.35.0 까지, `detect-secrets scan` 을 검증을 끄지 않고 시켰다. detect-secrets 는 기본으로 찾은 키를 그 서비스에 보내 인증해 보고, 실패한 키는 결과에서 지운다. 스킬 글은 바깥으로 보내지 않는다고 적고 있었다. 이제 `--no-verify` 로 돌리고, 이 플래그가 없는 옛 판은 쓰지 않는다.
  - 검증하는 종류(detect-secrets 1.5.0 소스): Stripe, Slack 토큰과 웹훅, Mailchimp, Telegram 봇, IBM Cloud IAM, SoftLayer, Cloudant 는 키를 그대로 보낸다. AWS 와 IBM COS HMAC 은 키 ID 와 비밀 키로 만든 서명을 보낸다. AWS, IBM COS HMAC, SoftLayer, Cloudant 는 짝이 되는 값이 가까운 줄에 있을 때만 보낸다.
  - 할 일: 0.35.0 이하의 `audit-security` 가 detect-secrets 를 돌린 저장소에 위 종류의 키가 있었다면, 이미 노출된 키와 같이 보고 교체하기를 권한다. 그때 결과에서 빠진 키가 있을 수 있으니 다시 검사한다.
- **`audit-security` 가 감사 대상 저장소의 코드를 실행할 수 있던 것.** 코드는 읽기만 한다고 했으나, `pip-audit -r` 이 pip 로 의존성을 풀며 꾸러미의 `setup.py` 를 돌렸다. 이제 pip 를 부르지 않는 꼴(`--no-deps --disable-pip`)로만 돌리고, 판이 고정되지 않은 파일은 osv-scanner 결과로 본다. pip 로 푸는 꼴은 사용자가 그 저장소를 믿는다고 말했을 때만 쓴다.
  - 도구를 저장소 밖에서 돌린다. 저장소 안에서는 pip-audit 와 detect-secrets 가 저장소에 든 같은 이름의 Python 모듈을 불러 실행할 수 있었다. osv-scanner 의 Go 호출 분석을 끄고, `mvn` 은 돌리지 않는다.
  - 저장소의 `.npmrc` 가 환경 변수를 쓰면 `npm audit` 를 돌리지 않는다. 사용자의 환경 변수 값이 그 파일이 정한 주소로 나갈 수 있었다.
- **`audit-security` 의 결과 폴더에 찾은 키가 평문으로 남던 것.** 0.35.0 까지 gitleaks 를 `--redact` 없이 시켜, 결과 JSON 의 `Secret` 과 `Match` 에 키가 그대로 남았다. 이제 가려서 저장한다. 새 스크립트 `key-leftovers.mjs` 가 결과와 리포트에 키가 남았는지 재고, 값 없이 파일 이름만 알린다. 리포트를 보기 전에는 판정을 내지 않고, 다시 돌릴 명령을 낸다.
  - 할 일: 0.35.0 이하의 `audit-security` 가 만든 결과 폴더(`RESEARCH_DIR` 로 준 폴더, `.audit/`, `/tmp` 의 작업 폴더)에 gitleaks 결과가 있으면 키가 들어 있을 수 있다. 지우거나 다른 사람이 읽지 못하는 곳으로 옮긴다. 이미 공유했다면 그 키의 교체를 권한다.
  - 남는 것: 커밋 글에 든 키는 `--redact` 로 가려지지 않는다. detect-secrets 결과에는 값의 SHA-1 이 있어 짧은 비밀번호는 되짚을 수 있다. 스크립트가 그 파일 이름을 알린다.
- `audit-security`: trivy 의 사용 통계와 판 확인, semgrep 의 판 확인을 끈다. 도구마다 바깥으로 나가는 것을 스킬 글에 적었다.

### Added
- README 맨 위에 플러그인 소개 페이지로 가는 버튼. 스킬과 커맨드마다 입력하는 말과 결과 화면을 영어와 한국어로 보여 준다.
- 새 스킬 `persona-feedback-ui`: 단일 HTML mock 의 화면을 합성 페르소나 25~50명의 의견과 화면 증거로 검토하고, 승인한 개선만 소스에 구현한다. 합성 의견은 가설이며 실제 사용자 조사를 대신하지 않는다.
  - 확인은 두 번이다. 패널 구성을 먼저 묻고, 고칠 항목은 시안 그림을 보인 뒤에 묻는다. 승인하기 전에는 개선본을 만들지 않는다.
  - 결과는 보고서 2개(`01-uiux-improvement.html`, `02-persona-feedback.html`), 원본과 개선본(`mock.html`, `modify.html`), 전후 대조 화면(`mirror.html`), 장마다 전후 화면과 의견 하나를 보이는 브리핑(`presentational.html`), 모두를 한 파일로 묶은 `reviews.html` 이다.
  - `single-mockup` 으로 묶은 여러 쪽 파일도 다룬다. 0.35.0 까지의 `single-mockup` 으로 묶은 파일은 새 판으로 다시 묶어야 한다.
  - 압축한 프레임워크 묶음처럼 소스에서 문구를 고칠 수 없는 mock 은 첫 확인 전에 까닭을 알리고 멈춘다.
  - Node 22 이상과 Chromium 계열 브라우저가 필요하다. 한글 글꼴이 없으면 설치 명령을 알리고 멈춘다.
- 새 스킬 `setup-persona-feedback`: `persona-feedback-ui` 가 쓸 합성 페르소나 데이터(NVIDIA Nemotron-Personas 의 국가판 등 공개 데이터셋)와 브라우저를 확인하고 기본 국가판을 저장한다. 설치하는 패키지와 토큰이 없다.
  - 네트워크 없이도 쓴다. 한국판에서 고른 3,000명(CC BY 4.0)이 스킬에 들어 있다. 다른 국가나 대상은 네트워크 되는 PC 에서 `export` 로 묶음을 만들어 `import` 한다.
  - 사내 미러는 `HF_ENDPOINT` 와 `PERSONA_SOURCE_ROWS_ENDPOINT` 로 지정한다. 한 번에 100 MB 까지 받고, 넘으면 같은 명령을 다시 실행해 이어받는다.
  - parquet 를 읽는 코드로 hyparquet 1.35.3(MIT)을 함께 넣었다.
- 새 스킬 `codebase-video`: 주제를 받아 3차원 모형 장면을 Blender 파이썬 코드로 짓고 렌더해 영상 파일만 만든다. 저장소를 설명하는 스킬이 아니다. 유료 API, 웹 페이지, 소리, 화면 글자는 없다.
  - 명령 하나(`references/cbv.mjs`)로 준비 확인, 시안, 검사, 시간 어림, 렌더, 굽기를 한다. Node 내장 모듈만 쓰고 새 의존성과 내려받기가 없다.
  - Blender 4.5 이상 6.0 미만과 libx264 가 든 ffmpeg 4.4 이상이 필요하다. 없으면 종료 코드 3 과 설치 안내를 낸다. GPU 는 쓰지 않는다. 지원하는 PC 는 Windows x64, Intel Mac(Blender 4.5 LTS 만), Apple Silicon Mac, Linux x64 다. 시험한 Mac 은 모두 가상 Mac 이고, 실제 Mac 에서는 아직 시험하지 않았다.
  - 장면표, 시안, 어림한 렌더 시간을 보여 주고 확인받은 뒤에만 본 렌더를 한다. 본 렌더는 540초마다 멈추고, 다시 부르면 빠진 장만 그린다.
- 새 스킬 `editable-motion-graphic`: 웹 페이지에 얹는 투명한 입체 모션 그래픽을 Blender, HTML, 파이썬 소스로 만든다. 글자, 색, 시각, 물건을 고치면 바뀐 층과 장만 다시 렌더한다. 유료 API 와 생성 모델은 쓰지 않는다.
  - 결과는 투명 WebM, 첫 그림, 끝 그림, 의존성 없는 재생 코드다. 투명 영상을 풀지 못하는 브라우저에서는 그림 둘로 바뀐다.
  - Blender 4.5 이상 6.0 미만, ffmpeg 4.4 이상, Python 3.11 부터 3.15 와 Pillow, numpy 가 필요하다. HTML 화면에는 HyperFrames 0.8.216 도 필요하다. 지원하는 PC 는 Windows x64, Intel Mac(Blender 4.5 LTS 만), Apple Silicon Mac, Linux x64 다. 시험한 Mac 은 모두 가상 Mac 이고, 실제 Mac 에서는 아직 시험하지 않았다.
  - 예제 화면의 글꼴로 Noto Sans KR 의 부분 파일 두 개(SIL OFL 1.1)를 함께 넣었다.
  - `BANKER_BLENDER` 로 `codebase-video` 와 함께 쓸 Blender 하나를 정할 수 있다.
  - 물건을 다른 물건 위에 얹을 때는 `stand(o, on=받침)` 을 쓴다. `draft` 가 잰 초로 `build --plan` 도 정식 렌더의 예상 시간을 낸다.
- 새 스킬 `video-build-guide`: Muse, Google Flow 같은 바깥 AI 영상 서비스에 사용자가 넣을 글과 그림을 만들고, 받은 조각을 재고 편집해 MP4 하나로 합친다. 서비스를 대신 부르거나 로그인하지 않고, 서비스가 넣은 AI 표시를 지우지 않는다.
  - 글을 복사하고 받은 파일을 올리는 작업 페이지를 내 PC 에 띄운다. 도구는 Node 내장 모듈만 쓰고 네트워크를 쓰지 않는다.
  - Node 16.7 이상(macOS 는 22.23 이상)이 필요하다. 재기, 편집, 합치기에는 ffmpeg 도 필요하다(Linux 4.4 이상, Windows 와 macOS 6.1 이상). 지원하는 PC 는 Windows x64, Intel Mac, Apple Silicon Mac, Linux x64 다. 시험한 Mac 은 모두 가상 Mac 이고, 실제 Mac 에서는 아직 시험하지 않았다.
  - 서비스 규격은 공식 문서의 값이다. 앱의 상한은 쓰는 사람이 서비스 화면에서 본다.
- 새 스킬 `cli-guide`: 명령어를 따라 하는 절차(배포, 설치, 이관, 장애 대응)를 오프라인 단일 HTML 과 같은 내용의 md 로 만든다. 순서도를 누르면 그 단계로 가고, 명령마다 복사 단추가 있고, 입력란의 값을 고치면 관계된 명령이 모두 바뀐다. 빈 값이 든 명령은 복사를 막는다.
  - 문서의 명령을 글자 그대로 돌려 확인한다(`run`). git 은 시험용 bare 저장소로만 가고, 갈 주소가 다르면 돌리기 전에 멈춘다. `ssh`, `scp`, `curl` 이 닿는 곳은 막지 않는다. 돌린 뒤 고친 명령은 `check` 가 알린다.
  - 도구는 Node 내장 모듈만 쓰고 내려받지 않는다. Node 18 이상이 필요하고, 화면 확인(`verify`)에는 playwright 와 Chromium 이 필요하다. Rocky Linux 8 에서만 시험했다. Windows, macOS, Codex 에서는 아직 시험하지 않았다.
- 새 스킬 `cinetic-studio`: 음악과 효과음의 박자에 글자와 그림의 움직임을 맞춘 출시 영상과 제품 광고를 파이썬 코드로 만든다. 만드는 법과 도구는 Leonxlnx/cinetic(MIT)의 것이고, 고친 줄은 `NOTICE.md` 에 있다.
  - 이야기와 문구, 장면 그림, 음악을 차례로 승인받는다. 실행기가 승인을 보인 파일의 sha256 에 묶고, 완성 영상의 크기, 길이, 소리 크기, 검은 화면, 멈춘 화면을 잰다. 검사한 영상과 지금 영상이 같을 때만 보고 글을 낸다.
  - Python 3.11 이상, 꾸러미 5개(numpy, scipy, skia-python, uharfbuzz, opencv-python-headless), FFmpeg 5.1 이상이 필요하다. 없으면 설치 줄을 알리고, 묻지 않고 설치하지 않는다.
  - 음원은 들어 있지 않다. 목록의 곡은 이용 조건을 사용자가 출처에서 확인한 뒤 받는다. 소리는 크기만 재고 듣지 않는다.
  - 다른 영상 스킬 다섯은 이 스킬로 넘기지 않는다. 출시 영상, 제품 광고, cinetic 이라고 말하거나 직접 부른다.
- `video-gen`: 영상 목록에 `3d-scene`(3차원 장면 영상), `transparent-3d`(투명한 입체 그래픽), `ai-service`(바깥 AI 서비스 영상)를 더하고 각각 `codebase-video`, `editable-motion-graphic`, `video-build-guide` 로 넘긴다.
- `motion-graphic-make`: 맡지 않는 요청을 넘길 스킬을 설명과 본문에 적었다. 영상 스킬 다섯이 나눠 맡는 표는 README 의 미디어 절에 있다.
- 라이선스 표기: `package.json` 과 Codex 플러그인의 `license` 가 `MIT` 에서 `MIT AND GPL-3.0-or-later` 로 바뀐다. Blender 의 파이썬 기능을 부르는 파일만 GPL-3.0-or-later 이고 나머지는 그대로 MIT 다. 파일의 목록은 README 의 라이선스 절에, 전문은 그 스킬 폴더의 `COPYING-GPL-3.0.md` 에 있다. 만든 영상과 그림에는 걸리지 않는다.
- `single-mockup`
  - 만든 파일을 다른 페이지의 iframe `srcdoc` 에 넣어도 열린다. 0.35.0 으로 만든 여러 쪽 파일은 열리지 않을 수 있어 다시 빌드해야 한다. Firefox 는 첫 화면만 된다(아래 알려진 제한).
  - `build-single.mjs --external keep-links`: 바깥 사이트로 가는 링크(`a`, `area` 의 `http`, `https`)를 지우지 않고 남긴다. 그림이나 CSS 의 바깥 주소는 그대로 종료 1 이다.
  - `har-to-mock.mjs` 가 HAR 을 여러 개 받아 시간순으로 합친다. 개발자 도구는 페이지를 옮기면 앞 응답의 본문을 잃으므로, 옮기기 전마다 저장한 파일을 함께 준다.
  - 녹화에서 빠진 것(잃은 본문, 지워진 기록, 열지 않은 페이지, 실시간 연결)을 알린다.
  - 번들러마다 단일 청크로 다시 빌드하는 방법을 실제 빌드로 확인해 적었다: Vite 6, 8, webpack 4, 5, Create React App 3~5, Vue CLI 4, 5, Angular 15~22. 확인한 판은 `references/bundlers.md` 2절에 있다. webpack 의 script 청크는 여럿이어도 묶는다.
- `/banker:setup`: 고르는 목록에 `setup-persona-feedback` 과 빠져 있던 `vertical-pptx-setup` 을 더하고, 의존성 라이브러리 묶음을 둘(브라우저와 문서와 페르소나, 영상)로 나눴다. `setup-persona-feedback` 을 고르면 `setup-playwright` 는 Chrome, Edge, Chromium 이 모두 없을 때만 먼저 실행한다.
- `setup-hud`: ultracode 가 켜져 있으면 상태표시줄의 강도 뒤에 `/U` 를 붙인다(`Op5.6/high/U`). `U` 의 색은 Claude Code 의 ultracode 색이다. 켜짐은 대화 기록에 남은 표지로 정하므로, 한계는 스킬 문서의 "표시 형식" 에 적었다.
- `3d-intro-build`: `verify-intro.mjs` 가 `--browser chromium|firefox|webkit` 을 받는다. Firefox 157.0(macOS, Windows)과 WebKit 27.2(macOS)에서 스크롤 영상, 이음매, 입력을 실제로 쟀다. 터치 화면 크기는 chromium 으로만 잰다.
- `3d-intro-setup`: Windows PowerShell 용 키 파일과 `.gitignore` 블록을 더했다.
- `setup-lsp`: '브리지 고침' 블록을 더했다. lsp-mcp 브리지에서 Spring 서버의 초기화가 실패하던 것, TypeScript 와 Bash 서버가 맞지 않던 것, Windows 에서 `jdtls` 가 뜨지 않던 것을 고친다. Windows PowerShell 용 언어 감지 블록도 더했다.
- `init-dir`: 서비스 `start` 가 감독이 뜨기를 기다리는 시간을 환경 변수 `SERVICE_START_READY_MS`(기본 15000)로 바꿀 수 있다.
- 저장소 도구(npm 패키지에는 들어가지 않음)
  - `scripts/verification.md`, `scripts/verification.mjs`: 구성요소마다 지원 OS 와 런타임에서 돌린 근거를 적는 표와 검사. 근거가 없거나 근거 뒤에 바뀐 구성요소가 있으면 이름을 보이고 실패한다. 모든 `SKILL.md` 에 함께 넣은 PowerShell 안내 줄만 다르면 근거를 그대로 둔다. Windows 의 Codex 에서 돌린 근거는 다시 확인해야 한다.
  - `scripts/test-files.mjs`, `scripts/slow-tests.txt`: 시험을 빠른 묶음과 느린 묶음으로 나눈다. 릴리스 절차와 CI 가 같은 목록을 읽는다.

### Changed
- README: `/plugin install` 뒤에 설치 범위를 고르는 화면이 열린다는 안내를 더했다. 설정 변경 지점의 표는 `SETTINGS.md` 로 옮겼다(npm 화면은 README 를 65,536자까지만 보여 준다).
- 스킬 이름 `setup-omc-hud` 를 `setup-hud` 로 바꿨다. Codex 의 `setup-omx-hud` 도 `setup-hud` 로 합쳤다.
  - 부르는 이름은 Claude Code `/banker:setup-hud`, Codex `$banker-setup-hud`, Codex 플러그인 `$banker:setup-hud` 다. 옛 이름으로는 부를 수 없다.
  - 이미 설치한 상태표시줄은 그대로 동작한다.
  - `banker setup --codex` 는 옛 이름의 폴더를 지우고 `이름 바뀜:` 으로 알린다. Codex 의 `[[skills.config]]` 로 옛 이름을 꺼 두었으면 새 이름으로 다시 적어야 한다.
  - 바뀐 스킬 알림은 옛 이름을 쓰던 사용자에게도 나온다.
- Codex: 훅이 실행하는 파일이 바뀌어 banker 훅의 신뢰를 한 번 다시 묻는다(`/hooks`). 신뢰하기 전에는 훅이 돌지 않는다. `banker-hooks-rev` 는 `8be7adcb8980` 에서 `6958d8084169` 로 바뀌었다.
- `play-qa`: 게임을 열고 조작하고 찍는 일을 `scripts/play-qa.mjs`(`open`, `run`, `report`)가 한다. 조작표의 줄마다 새 페이지에서 조작 하나만 두 번 하고, 그대로 둔 판과 견줘 바뀐 자리와 옮겨 간 쪽을 재고, 점수는 0.2초마다 이어 찍는다. 잰 것과 맞지 않는 판정, 열지 않은 그림, 빠진 줄은 돌려보내고 보고 글까지 낸다. 휴대폰과 PC 를 모두 보며, 하나로 줄이려면 사용자의 말을 함께 줘야 하고 보고 첫머리에 보지 않은 기기를 적는다. 조작 뒤 게임이 멈추는 것도 결함으로 잰다. playwright 꾸러미 없이 Node 와 Chrome, Edge, Chromium 가운데 하나만 있으면 된다.
- `setup-hud`: Claude Code 새 판 안내(`claude2.1.354→2.1.358`)와 OMC 갱신 안내를 상태표시줄에 보이지 않는다. 이미 설치한 래퍼에는 `setup-hud` 를 다시 실행하면 적용된다.
- `single-mockup`
  - `har-to-mock.mjs` 는 페이지를 옮기며 잃은 본문을 다른 녹화로 메울 수 없으면 응답 표를 쓰지 않고 종료 1 로 끝난다. **전에는 종료 0 이었다.** 그 요청이 없어도 되면 `--allow-lost` 를 준다.
  - `--api api` 는 `/api` 와 그 아래 경로에만 맞는다. 전에는 `/apiary.js` 에도 맞았다.
  - 브라우저 검사가 대상마다 빈 저장소의 첫 방문을 본 뒤, 저장된 값을 이어 쓰며 두 바퀴 더 연다. 앞 페이지가 남긴 값이 있어야 그려지는 화면도 원본과 견준다. 그만큼 오래 걸린다(8쪽 사이트의 원본 비교가 72초에서 112초).
  - 확인한 브라우저를 넓혔다. 모든 검사는 Chromium 156 으로 돌렸다. Chromium 102 와 109, Firefox 157, WebKit 27.2, Safari 27.0 에서는 `file://` 로 연 첫 화면, 링크, form 제출, 뒤로 가기, 새로 고침을 봤다. 이보다 옛 판과 휴대 기기는 지원 목록에 없다.
  - 실제 서비스 5개의 HAR 로 확인했다. 4개는 원본과 같은 글이 나왔고, 그 가운데 1개는 실시간 연결(SSE)로 진행하는 단계가 멈춘다. 1개는 여러 청크 빌드라 묶지 못했다.
- `motion-graphic-setup`: 시스템에 ffmpeg 를 설치할 수 없을 때의 npm 폴백이 `@ffprobe-installer/ffprobe` 도 받는다. **새로 받는 꾸러미다.** 지금까지는 `ffmpeg-static` 만 받았는데 거기에는 ffprobe 가 없어 hyperframes 의 `render` 가 `FFprobe not found` 로 끝났다. 둘 다 현재 프로젝트의 `node_modules` 에만 받고, `--no-save` 라 `package.json` 은 바뀌지 않는다.
  - 실행 파일은 hyperframes 가 실제로 읽는 `HYPERFRAMES_FFMPEG_PATH`, `HYPERFRAMES_FFPROBE_PATH` 로 준다. 전에 안내한 `FFMPEG_PATH` 는 hyperframes 가 읽지 않는다.
- `motion-graphic-setup`, `motion-graphic-make`: Windows 에서는 `chrome-headless-shell` 을 먼저 마련하고 전체판 Chrome 을 주지 않게 안내한다. 전체판 Chrome 은 새 프로필로 뜰 때마다 Windows 로그온 실패를 남겨 계정이 잠길 수 있다.
- `setup-lsp`: 받는 판을 Java 21 에서 뜨는 것으로 고정했다(jdtls 1.61.0 은 sha256 확인, Spring Boot Language Server 2.5.0). 최신판은 Java 25 가 있어야 뜬다. 확인 단계는 서버에서 실제로 답을 받는다.
- `setup-playwright`: 확인 명령이 브라우저를 실제로 띄워 화면을 찍고, 한글 글꼴이 있는지 본다. RHEL 8 계열의 설치 명령에 한글 글꼴(`google-noto-sans-cjk-ttc-fonts`)을 더했다.
- `motion-graphic-setup`: Linux 의 브라우저 라이브러리, `fontconfig`, 한글 글꼴을 설치하는 줄과 글꼴 확인을 더했다. 글꼴이 없으면 오류 없이 글자가 빠진 그림이 나온다. `3d-intro-build`, `ultra-chain`, `motion-graphic-make`, `presentation-graphic-gen`, README 의 Chromium 안내에도 이것을 먼저 설치하라고 적었다.
- `presentation-graphic-gen` 문서: 막대그래프의 막대는 높이를 21px 이상으로 하라고 적었다. 글 바로 아래의 더 얇은 막대는 `decorations` 게이트가 밑줄로 읽는다.
- `pdf-vision-extract`: 그림 크기를 긴 변 2400px 하나로 고정하지 않고 쪽 모양과 모델의 한도(긴 변 2576px, 4784 토큰)에 맞춰 정한다. A4 와 4:3 쪽의 그림이 한도를 넘어 다시 줄여지던 것이 없어진다.
- `rfp-author`: 배점표를 발주 방식으로 하나만 고르게 했다. 직발주(기본 모드)는 기술 40, 보안 30, 일정과 관리와 인력 20, 가격 10 이고, 공공 입찰은 기술 80, 가격 20 이다. 전에는 문서마다 다른 배점을 기본으로 적었다.
- `tune-tmux`: Windows psmux 의 안내를 실측에 맞췄다. 드래그 복사, 휠 스크롤, 전체 화면 앱의 PageUp/PageDown 은 psmux 기본값으로 된다(psmux 3.3.8, 콘솔 입력으로 보낸 마우스로 확인). 물리 마우스와 Windows Terminal 에서의 드래그 복사는 확인하지 못했다.
- `omc-reference`(Codex 는 `omx-reference`): 빠진 도구와 하위 명령을 더했다.
- `omc-patch` 문서: OMC 5.29.1 의 Windows 에서 `run.cjs` 가 훅을 제한 시간보다 1.5초 먼저 끝내는 것을 적었다.
- `smart-compact`: Claude Code 쪽 설치, 해제, 상태 보기를 스크립트(`scripts/claude-gate.mjs`)가 맡는다. 전에는 모델이 래퍼와 훅을 손으로 썼다. 파일은 설정 폴더(`CLAUDE_CONFIG_DIR`, 없으면 `~/.claude`)의 `banker-smart-compact/` 에 둔다. 0.35.0 까지의 판으로 켜 둔 사용자는 `smart-compact` 를 한 번 다시 실행해야 새 래퍼와 훅으로 바뀐다.
- `smart-compact`: 켜 둔 채 임계값 없이 다시 켜면 쓰던 임계값을 지킨다(Claude Code, Codex). 전에는 50% 로 돌아갔다.
- `append_wiki`, `smart-compact`: 이 프로젝트에 적용되는 규칙과 결정을 사용자가 이번 대화에서 정했으면, 메모리에 적었어도 위키에 적는다. `CLAUDE.md`(Codex 는 `AGENTS.md`)에 이미 같은 내용이 있으면 뺀다.
- `ralph-qa` 문서: Agent 도구에 `effort` 파라미터가 없다던 설명을 바로잡았다. Claude Code 2.1.358 에는 있다(옛 판에는 없을 수 있다). 백본 검토자가 세션 모델과 세션 강도를 물려받는 것은 그대로이고, 강도를 지정하지 않는 것은 이 스킬의 결정이다.
- `vertical-pptx`: 넘침 판정에 줄간을 넣었다. 줄간 때문에 넘치던 상자가 이제 `TEXT_OVERFLOW` 로 나온다. 기본 2행 상자의 용량 안내도 한글 약 165자로 바로잡았다.

### Removed
아래는 가진 시험 장비로 확인할 수 없는 환경이다. 확인하지 못한 것을 지원한다고 적지 않으려고 지원 목록에서 뺐다.

- `3d-intro-build`: 휴대폰(iPhone, Android) 재생과 휴대폰용 세로 클립. 매니페스트에 `clipMobile`, `stillMobile`, `connectorsMobile` 이 있으면 `assemble.mjs` 가 안내를 내고 종료 1 로 끝난다. 데스크톱의 Chrome, Edge, Safari, Firefox 와 좁은 화면의 배치는 그대로 지원한다. Safari 는 같은 엔진인 Playwright 의 WebKit 으로 쟀고, 실제 Safari 로는 재지 못했다.
- `build-testbox`: Apple 칩 Mac 의 macOS 칸(Tart). `macos` 를 주면 안내를 내고 종료 2 로 끝난다. `--tart-vm` 과 `unsupported` 상태가 없어져 칸의 상태는 통과, 실패, 미검증 셋이고, `results.json` 의 `schema` 는 2 다. macOS 에서 이 스킬을 쓰는 것은 그대로 된다.
- Codex 앱과 IDE 확장에서의 훅. banker 훅은 Codex CLI 에서만 지원한다. 그 환경이 훅을 불러도 node 를 찾지 못하면 아무것도 돌리지 않고 까닭을 알린다.

### Fixed
- Codex `ralph`: 슬롭 점검 기록을 바뀐 내용을 읽기 전에 적을 수 있던 것. 새 `ralph-state.mjs diff` 가 시작 HEAD 뒤의 diff 와 새 파일을 내고 끝에 `seen` 값을 적으며, `deslop` 은 지금 작업 트리와 반복의 그 값(`--seen`)이 있어야 받는다. 두 명령을 한 스크립트로 묶어 값을 넘기는 것까지는 막지 못한다. 앞서 적은 점검 기록은 그대로 센다.
- `setup-hud`: 상태표시줄의 계정이 지금 로그인한 계정이 아니라 `.claude.json` 에 먼저 적힌 예전 계정으로 나오던 것. 이제 `oauthAccount` 의 이메일만 쓰고, 모르면 비운다. 이미 설치한 래퍼에는 `setup-hud` 를 다시 실행하면 적용된다.
- Windows 에서 계정 이름이나 폴더 이름에 한글처럼 영문이 아닌 글자가 있으면 `banker setup --codex`, `banker uninstall` 과 여러 스킬이 오류 글 없이 도중에 끝나던 것. `banker setup --codex` 는 스킬을 하나도 설치하지 못했다. Node 23, 24.0~24.13.0, 25.0~25.3 이 파일을 지울 때 죽는 결함이고, 이제 그 호출을 쓰지 않는다. Node 23.11.1 과 25.2.1 로 한글 홈에서 `banker` 명령과 스킬 명령 일부가 끝까지 도는 것을 확인했다. 22 와 23 의 일부 판은 다른 결함으로 여전히 죽는다(아래 알려진 제한).
  - `single-mockup` 의 `bundlers.md` 에 있는 `build-pages.mjs` 예시도 고쳤다. 이미 복사해 쓴 것은 새 예시로 바꿔야 한다.
  - 이미 설치한 상태표시줄에는 `payload-mon on` 을 다시 실행하면 적용된다. `init-dir` 로 이미 만든 프로젝트는 `scripts/lib/service.mjs` 를 새 틀로 바꿔야 적용된다.
- 계정 이름이 한글인 Windows 의 그 밖의 결함
  - Codex 플러그인 훅: PATH 의 node 가 `.cmd` shim(mise 의 파일 방식 등)이면 세션 시작 알림과 ralph 이어가기 훅이 돌지 않던 것. 훅을 건너뛴 까닭에 적힌 한글 경로가 깨지던 것도 고쳤다.
  - `motion-sites`: 설치된 Chromium 을 없다고 보아 첫 실행 구성이 끝나지 않던 것.
  - `init-dir`: 서비스 명령에 한글이 있으면, 감독 프로세스가 죽은 뒤 `status` 가 자식을 없다고 알리고 `stop` 이 자식을 남기던 것. 이미 만든 프로젝트는 `scripts/lib/service.mjs` 를 새 틀로 바꿔야 적용된다.
- `single-mockup`
  - 다시 빌드할 사본을 만들 때 원본 프로젝트의 `node_modules` 안에 빌드 캐시가 써지고, 소스 안의 링크를 거쳐 원본에 파일이 써질 수 있던 것. 이제 사본에만 쓴다. 패키지 폴더 안에 쓰는 빌드(Angular 15 이하 등)는 사본을 `copy` 로 만든다.
  - `file://` 에서 페이지를 옮기거나 새로 고치면 Chromium 이 저장된 값을 가끔 빈 채로 주어 로그인 등이 풀리던 것.
  - 앱이 `fetch` 로 읽는 HTML 조각, XHR 의 문서 응답(`responseXML`), CSS `image-set()` 의 따옴표 주소, 녹화한 상태 글이 원본과 다르던 것.
  - 검사를 Ctrl-C 나 중지 신호로 끊으면 브라우저와 임시 폴더가 남던 것.
- `setup-hud`: 설치하는 동안 다른 프로그램이 `settings.json` 에 쓴 변경을 잃던 것. 이제 `statusLine` 만 바꾼다. 그사이 파일이 깨졌거나 없어졌거나 비었으면 쓰지 않고 까닭을 알린 뒤 종료 2 로 끝난다.
- `banker setup`: GitHub 별을 누르는 동안 Ctrl-C 를 누르면 텔레메트리 고지와 `done.` 없이 끝나던 것. 이제 `Ctrl-C 로 멈춤` 을 알리고 나머지를 마친다. Windows 에서도 바로 멈춘다.
- Codex 0.179.0 처럼 하위 에이전트에 역할을 지정할 수 없는 Codex 에서 `all-in-one` 이 계획 단계에서 `STOPPED` 로 끝나던 것. 같은 계획 단계를 쓰는 `ultra-chain`, `ultra-init`, `rfp-author`, `/banker:front-qa` 도 함께 고쳤다. 이제 OMX `ralplan` 대신 banker 의 절차로 계획하고 이어 간다. 세션이 초안을 쓰고, 새로 띄운 하위 에이전트 둘(Architect, Critic)이 최대 5회 판정한다.
  - 역할을 지정할 수 있는 Codex 에서는 그대로 OMX `ralplan` 을 부른다. 그 `ralplan` 이 검토자 판정 전에 실행 오류(`canonical mode binding native mutex process error` 등)로 끝나면 멈추지 않고 같은 절차로 이어 간다. 합의 실패나 사용자의 결정이 필요한 멈춤은 그대로 멈춘다.
  - Claude Code 에서는 그대로다. 대체 절차는 하위 에이전트를 아예 띄울 수 없을 때만 멈춘다.
  - 그런 Codex 에서 `ralph-qa` 의 검토자와 `lineage` 품질 게이트의 critic 도 역할 없이 띄운다고 분명히 적었다.
- `ralph-qa`: 검토자가 답한 회차를 적지 않고 지우면 그 반대 판정이 보고에서 빠지고 돈 횟수가 줄어 나오던 것. 이제 `cleanup` 과 다음 `prepare` 가 `round-not-recorded` 로 멈추고 적을 명령을 낸다. 버릴 회차는 `cleanup --drop '<까닭>'` 으로만 버리고, 보고에 버린 회차의 수와 판정이 남는다.
- `humanizer`, `presentation-graphic-gen`, `persona-feedback-ui`: 투표 좌석이 후보 번호를 글자(`"1"`)로 적거나 `Accept`, `approve` 처럼 적으면 말없이 기권으로 세어 채택할 수정을 기각하던 것. 이제 그대로 읽고, 읽을 수 없는 표가 있으면 그 좌석을 두 번까지 다시 띄운다. 그래도 읽지 못한 표에 걸린 후보는 기각하지 않고 보류한다.
- `front-qa`, `visual-ralph`, `ralph-qa`, `ultra-chain`: 검토자가 "남길 것" 을 다음 줄의 목록이나 제목 아래에 적으면 보고에서 빠지고, `front-qa` 는 "남은 것: 없음" 으로 알리던 것. 이제 그 목록을 옮기고, 읽지 못하면 그 답의 기록 파일을 적는다.
- `visual-ralph`: 보고가 `ralph` 검토의 횟수와 판정을 모델의 기억대로 적어, 거절 두 번 뒤의 승인이 "검토 2회, 첫 회만 거절" 로 나오던 것. 이제 `report` 가 검토자마다의 판정 줄을 런타임 기록에서 시간 순으로 옮기고, 읽지 못하면 그렇게 적는다. `--ralph` 는 슬롭 정리에서 한 것만 싣는다. 마지막 판정 줄이 거절인데 `--reviewer approved` 를 주면 `미완료` 로 적는다.
- `visual-ralph`: Codex 에서 하위 에이전트가 `ralph` 를 맡아 검토자를 띄우면, 보고가 그 검토자를 찾지 못해 판정과 "남길 것" 이 빠지던 것. 이제 그 검토자의 판정 줄도 옮긴다. 명령만 받았을 때 영어로 답할 수 있던 것도, 답변은 한글이라고 적어 막았다.
- `rfp-author`: 검수자가 "전달했습니다" 라고만 쓰거나 번호 없이 지적을 적으면 "별도 검수: 지적 0건" 으로 알리던 것. 이제 검수자가 0건이라고 말한 때만 0건으로 적는다. 세지 못한 답은 정한 꼴로 두 번까지 다시 받고, 끝내 못 받으면 지적 수를 읽지 못했다고 적는다.
- `rfp-author`: 구축 규모 표에 "대화 화면 수 1개", "외부 연계 2종" 처럼 입력 자료에 없는 수를 정해진 값으로 적고 알리지 않던 것. 이제 검수를 맡기기 전과 마지막 점검에서 칸마다 〈OPEN〉 으로 바꾼 줄을 내고, 두려면 근거를 받아 마지막 글에 적는다. 입력 자료에 없는 요건의 목록은 저자의 기억 대신 검수자가 찾아 적고, 알리지 말라고 한 것을 풀어 쓴 말과 한 곳만 〈OPEN〉 인 것도 검수에서 본다.
- `make-evidence`: 판정기가 `ORACLE constraint: FAIL c2` 처럼 꼴을 조금 다르게 적은 줄을 말없이 버려, 기준선이 `fail=0` 이 되고 잡은 버그가 `missed` 로 나오던 것. 이제 뜻이 분명한 꼴은 읽는다. 읽지 못한 `ORACLE` 줄이 있으면 그 줄을 보이고, 기준선의 수를 내지 않고 버그는 `undecidable(unread-line)` 로 둔다.
- `ultraqa`: `notes.md` 에 손으로 돌린 명령(`reported`)이나 사용자가 정할 것(`decide`)을 빼먹거나, 고쳤다가 되돌린 것(`fixes`)을 적지 않으면 보고서에 "없음" 으로 나오던 것. 이제 "기록 없음" 으로 나오고 `report` 가 빠진 칸을 한 줄로 알린다. `[]` 로 적은 때만 "없음" 이다.
- `ralph-qa`, `ultraqa`, Codex `ralph`: 게이트 실행기를 Ctrl-C 나 중지 신호로 끊어도 시험 명령이 계속 돌던 것. 이제 그 자식까지 끝내고 종료 130, 143, 129 로 끝난다.
- `update-banker`: `CLAUDE_CONFIG_DIR`, `CODEX_HOME` 을 따르지 않던 것, 정상 설치를 어긋난 것으로 세던 것, Windows 에서 dry-run 의 수가 0 으로 나오던 것.
- `video-gen`, `presentation-graphic-gen`: MP4 의 색이 원래 색과 다르게 보이던 것. 화면 색을 BT.709 로 바꾸고 파일에 그 표시를 넣는다.
- `video-gen`, `presentation-graphic-gen`: MP4 의 가운데로 건너뛰면 다른 프레임이 나올 수 있던 것(113 번을 청하면 120 번). 건너뛸 수 있는 프레임의 목록(`stss`)을 파일에 넣는다. 처음부터 재생한 그림은 그대로다. 이미 만든 영상은 다시 만들어야 적용된다.
- `presentation-graphic-gen`
  - Ctrl-C 나 중지 신호로 끊으면 브라우저와 임시 프로필 폴더가 남던 것.
  - Linux 에서 임시 폴더 경로가 길거나 `~/.config` 에 쓸 수 없으면 Chrome 이 죽던 것.
  - macOS 에서 Chrome 을 닫을 때마다 약 10초 기다리던 것.
  - 색표를 쓰는 PNG(graphviz 등이 만드는 것)를 읽지 못하던 것.
  - `pptx.mjs com --anim` 이 슬라이드 쇼를 건너뛰고도 끝 줄에 재생했고 캡처가 있다고 적던 것. 이제 `PASS with SKIP (com-show)` 로 적고, 한 것만 말한다. `--video` 의 영상만 만들지 못했을 때 파일과 어긋난다고 적던 것도 고쳤다. 종료 코드는 그대로다.
  - 바쁜 PC 에서 브라우저가 30초 안에 답하지 않으면 게이트 전체가 종료 2 로 끝나던 것. 이제 240초까지 기다리고, 더 기다리는 동안 30초마다 어느 명령이 늦는지 stderr 에 `cdp: no reply` 줄로 알린다.
  - 바쁜 PC 에서 덜 그려진 화면이 찍혀 `continuity` 게이트가 멀쩡한 단계를 FAIL 로 내던 것. 이제 두 화면이 다르면 같은 화면이 다섯 장 이어질 때까지 다시 찍어 비교하고, 같아진 단계는 `taken again, painted late: <id>` 로 적는다. CSS `animation`, `transition`, SVG `<animate>` 처럼 제 시계로 움직이는 것이 보이는 장면에 있으면 다시 찍지 않고 FAIL 로 내며 그 이름을 적는다.
  - Node 16 같은 옛 판에서 알 수 없는 오류로 끝나던 것. 이제 문서에 적힌 최저 판인 Node 22 보다 낮으면 필요한 판을 알리고 종료 2 로 끝난다. **지금까지 돌던 Node 20 도 막힌다.**
- `3d-intro-build`: 클립을 만드는 동안 고친 `intro.json` 을 덮어쓰던 것. 이제 클립 항목만 채우고, 장면 구성이 바뀌었으면 옆에 `intro.clips-<시각>.json` 으로 저장하고 알린다.
- `3d-intro-build`: `verify-intro.mjs --seams` 가 멀쩡한 이음매를 빈 화면으로 적을 수 있던 것(느린 Mac 의 WebKit). 클립의 그림이 스크롤을 따라잡지 못하면 앞서 본 한 색의 끝 장면을 그 자리의 화면으로 셌다. 이제 한도를 넘게 비어 보이면 새로 연 페이지에서 그 자리를 다시 재고, 또 비었을 때만 실패로 적는다. 끝내 따라잡지 못한 자리는 통과가 아니라 `not measured` 실패다.
- `3d-intro-setup`: Windows 에서 어댑터를 불러오지 못하던 것과 프리플라이트가 비정상 종료하던 것. 이미지 배포 확인의 설명도 바로잡았다.
- `build-testbox`
  - 이미지가 없으면 요청한 Rocky 칸을 빼고 브라우저만 돌려, 그 칸이 결과에 남지 않을 수 있던 것. 스킬에 순서를 적었다. 요청한 칸은 준비물이 없어도 모두 한 번에 돌리고, 못 돈 칸은 미검증과 사유로 남는다. 보고는 `pass`, `fail`, `unverified` 의 수로 시작한다.
  - 컨테이너를 쓰지 않는 실행(`--os none`)과 브라우저만 받는 `setup` 이 docker, podman 을 기다리던 것.
  - 시간 초과나 중단으로 끝나면 브라우저 프로필 폴더가 남던 것.
  - Rocky 8, RHEL 8 계열 호스트에서 webkit 을 받으면 Safari 칸이 돈다고 안내하던 것. 받아도 OS 라이브러리가 모자라 돌지 않는다. 이제 `setup` 의 계획과 `run` 의 안내가 Playwright 공식 이미지(약 2GB)와 `--browser-in-container` 를 가리키고, `detect` 는 배포판 이름과 판을 보인다.
- `3d-intro-build`, `build-testbox`, `ultra-chain`: Windows 에서 전역 Playwright 를 찾을 때 홈 폴더에 있는 `npm.cmd` 를 먼저 실행하던 것.
- `single-mockup`, `3d-intro-build`, `ultra-chain`, `build-testbox`: playwright 가 요구하는 판보다 낮은 Node 로 돌리면 보고 없이 종료 1 로 끝나던 것(playwright 1.64 는 Node 20 이상). 이제 필요한 판과 playwright 의 자리를 알린다. `single-mockup` 은 정적 검사를, `build-testbox` 는 브라우저를 뺀 나머지 칸을 마치고 보고서를 낸다.
- `ultra-chain`: Chromium 이 시스템 라이브러리가 없어 뜨지 않을 때 없는 라이브러리의 이름을 보이지 않던 것.
- Linux 의 Codex 샌드박스(`workspace-write`) 안에서 `transfer-string` 과 `theme-selection` 이 설치된 Python 을, `git-init`, `append_wiki`, `make-evidence`, `motion-sites` 가 git 을, `tune-tmux` 가 tmux 를, `single-mockup`, `3d-intro-build`, `ultra-chain`, `build-testbox` 가 전역 Playwright 를 없거나 실행하지 못한 것으로 알리던 것. `vertical-pptx` 의 글꼴 찾기와 `omc-patch` 의 확인 명령(`probe-pm.mjs`, `hud-payload.mjs --render`)도 샌드박스 안에서 맞는 답을 낸다. `3d-intro-build` 와 `3d-intro-setup` 의 ffmpeg 실패도 `EPERM` 이 아니라 ffmpeg 가 낸 까닭을 보인다.
- Linux 의 Codex 샌드박스 안에서 node 나 npm 이 낸 출력이 오류 없이 사라지던 것. `make-evidence` 의 `run` 은 빈 로그와 `exit=0` 을 증거로 남겼고, `persona-feedback-ui` 는 setup 의 안내를, `build-testbox` 는 브라우저 시험과 설치의 출력을 보이지 않았다. `init-dir` 틀의 시험 실행기와 서비스 로그도 비었다. 이제 온전히 받고, 받을 길이 없으면(`mkfifo` 나 쓸 수 있는 폴더가 없음) 출력이 빠질 수 있다고 알린다. `make-evidence` 는 그런 실행을 `exit=unverified(output)` 과 종료 1 로 끝내고, `check` 와 `bug` 가 그 로그를 받지 않는다. 출력이 길어 끝이 잘렸을 수 있으면 그것도 한 줄로 알린다. 이미 만든 프로젝트는 `tests/run.mjs` 와 `scripts/lib/service.mjs` 를 새 틀로 바꿔야 적용된다.
- `3d-intro-build`, `3d-intro-setup`, `build-testbox`: Node 18 미만에서 `fetch` 가 없는 것을 네트워크 문제로 알리던 것. 이제 필요한 판을 알린다.
- `init-dir`: 느린 PC 에서 늦게 뜨는 서비스를 `start` 가 "멈춤" 으로 잘못 알리던 것. 이미 만든 프로젝트는 `scripts/lib/service.mjs` 를 새 틀로 바꿔야 적용된다.
- `setup-lsp`: 표시 파일이 하나만 있는 프로젝트의 언어를 놓치던 것과 `jdtls --version` 확인이 끝나지 않던 것.
- Rocky 8 의 설치 명령
  - `setup-python`: 없는 dnf 모듈(`python311`)을 불러 실패하던 것. 이제 `python3.11` 과 `python3.11-pip` 을 설치한다.
  - `setup-java`: Java 21 의 경로를 두 줄로 읽어, 그 값을 `alternatives` 에 넣은 뒤 `java` 명령이 없어지던 것. 이제 경로 하나만 읽는다.
  - `motion-graphic-setup`: Node 22 를 설치해도 npm 이 없던 것.
  - `motion-graphic-setup`, `3d-intro-setup`: ffmpeg 설치가 `libSDL2` 를 찾지 못해 실패하던 것. `powertools` 저장소(Rocky 9 는 `crb`)를 먼저 켠다.
  - `motion-sites`, `setup-playwright`: `apt-get` 만 부르는 `playwright install-deps` 와 `--with-deps` 를 Rocky, RHEL 에도 안내하던 것. 이제 dnf 줄을 안내한다.
- `setup-pwsh`: Windows PowerShell 5.1 에서 돌리면 pwsh 7 이 읽지 않는 프로필에 쓰고, 읽히지 않아도 `profile-load-ok` 라고 하던 것.
- `rfp-author` 의 `md2docx.py`
  - `-` 만 있는 표 행과 빈 첫 칸을 버리고, 칸 안의 `\|` 를 칸 구분으로 자르던 것.
  - 표가 본문 폭을 넘고, 제목이 고른 글꼴을 따르지 않던 것.
  - 제목의 `**` 와 `####`, `---`, `* ` 가 글로 남고, 안쪽 목록이 한 단계로 나오던 것.
  - BOM 이 있는 파일의 첫 제목을 놓치던 것.
- `audit-web-page` 의 점검 도구
  - 한국어 Windows 에서 첫 결과를 찍다 죽던 것과, body 높이가 0 인 화면에서 죽던 것.
  - FAIL 이 있어도 종료 0 이던 것과, HTTP 오류 화면을 로드 통과로 알리던 것.
  - `favicon.ico` 의 404 를 앱 오류로 세던 것. 404 는 이제 주소를 함께 보인다.
  - 눌러 보지 않은 버튼이나 열어 보지 않은 그림이 있어도 화면 전체를 통과로 적던 것. 이제 누를 것, 링크, 입력, 그림의 목록을 먼저 뽑고 항목마다 증거를 모은다. 확인함은 부르는 쪽이 증거를 읽고 적으며, 확인함이 아닌 항목이 남거나 목록이 비면 통과가 아니라 종료 2 로 끝난다.
  - 답하지 않는 주소나 무한 루프인 화면에서 끝나지 않던 것. 전체 한도(`AUDIT_LIMIT`, 기본 300초)를 넘으면 남은 항목을 적고 끝난다.
  - 로그인 전의 401 처럼 나와야 맞는 실패도 앱 오류로 세던 것. 이제 `FIRST` 와 `expect` 에 미리 적은 것은 빼고, 첫 화면의 요청이 되풀이되면 답이 늦게 와도 뺀다. 적지 않은 주소, 다른 상태 코드, 누른 뒤에 새로 나온 실패는 그대로 실패다.
  - canvas 가 둘 이상이면 실패로 알리던 것. 그림은 이제 `canvas.png` 대신 `image-<번호>.png` 로 하나씩 찍는다.
- `arch-diagram`: 안내한 렌더 명령이 PNG 를 `output/architecture/output/architecture/` 에 만들던 것. graphviz 가 없으면 종료 0 인데 오류 글만 든 그림이 나온다는 것도 적었다.
- `docs-setup`, `vertical-pptx-setup`: PlantUML 이나 LibreOffice 가 없어도 없다고 알리지 않던 확인 명령. `vertical-pptx-setup` 은 macOS, Windows 의 기본 자리도 찾는다.
- `vertical-pptx`: pptxgenjs 나 python-pptx 가 없을 때의 안내가 다른 스킬(`docs-setup`)을 가리키던 것. 이제 `vertical-pptx-setup` 을 가리킨다.
- `theme-selection`: `--only`, `--default` 에 없는 이름이 있어도 말없이 넘어가던 것. 이제 그 이름을 알리고 종료 2 로 끝난다.
- `lineage`: 펼침 화살표가 글자와 겹치던 것과 말풍선의 여백이 들쭉날쭉하던 것.
- `progress-mon`, Codex `teamwork`: Node 16.7 에 없는 함수(`Object.hasOwn`, `findLastIndex`)를 불러 오류로 끝나던 것.
- 문서: `setup-harness-factory` 의 Codex 에 마켓플레이스가 없다는 설명, `make-notion-guide` 의 없는 파일 참조, `refresh-readme` 예시의 틀린 수, `audit-security` 와 `/banker:front-qa` 의 한자 약자, README 와 `/banker:setup` 의 `setup-node`, `setup-stitch`, `setup-sandbox`, `ultra-init` 설명과 `visual-ralph` 의 OMC 요구사항.
- `compact-wiki`: 주제가 다른 페이지에 같은 사실이 남던 것과, 정본에 병합본을 넣으면 옛 본문 뒤에 덧붙어 중복이 남던 것. 겹치는 사실은 한 페이지에만 남기고, 본문을 바꿔 쓰는 순서를 적었다. 바꿔 쓴 페이지의 `created` 는 그날로 바뀐다. 쪽을 합치며 사실을 빠뜨린 채 원본을 지우던 것과, 계획을 승인했다고 스냅샷까지 지우던 것도 고쳤다. 이제 함께 든 `compact.mjs` 가 스냅샷을 뜨고, 그 안의 문장, 태그, 출처가 새 위키에 있는지 견준다. 빠진 것이 있으면 페이지를 지우지 않고, 같은 문장이 두 쪽에 남아 있으면 끝났다고 하지 않는다. 스냅샷은 사용자가 지우라고 할 때만 지운다.
- `obsidizer`
  - 끊긴 링크를 알리기만 하고 고치지 않은 채 끝나던 것. 이제 끊긴 링크마다 이름이 비슷한 쪽을 찾고, 제목만 적고 링크하지 않은 곳도 찾아 미리보기에 고칠 방법을 적는다. 적용하라고 하면 그 고침까지 한다.
  - 위키 폴더를 정규화할 때 본문에 끊긴 링크가 있으면 `obsidize.mjs` 가 종료 3 으로 끝난다. **전에는 종료 0 이었다.** 쓰기는 마친 뒤이고, `--dry-run` 과 자동 정규화 훅은 그대로 종료 0 이다.
  - `[[쪽|표시 글]]` 을 정규화한 뒤 `links[]` 에 없는 쪽의 이름이 남던 것과, `[[쪽.md]]` 로 적은 링크가 `links[]` 와 관련 줄에서 빠지던 것. 전에 남은 이름은 `obsidizer` 를 다시 실행하면 지우거나 알린다.
  - Codex 에서 `--enable` 로 켜 둔 훅은 옛 사본으로 돈다. `--enable` 을 다시 실행해야 적용된다.
- `cleansing-memory`: 하면 안 되는 일과 위험한 시간대까지 시작할 때 읽히지 않는 파일로 옮기던 것. 이제 `MEMORY.md` 에 한 줄로 남긴다. 지운 옛 값은 날짜와 함께 표로 보고한다.
- `init-dir`: 폴더의 목적을 일부만 알리던 것. 이제 답에 모든 폴더의 결과와 목적을 표로 보인다.
- `deep-init`: 시험이 없는 저장소의 `AGENTS.md` 에 시험으로 검증한다고 적던 것. 이제 시험 파일이 있는지 보고, 없으면 없다고 적는다.
- `lfm`: 관행 표의 출처가 자료 이름뿐이던 것과, 한 그룹의 관행이 공통 관행에 들어가던 것. 이제 줄마다 URL 을, 공통 관행은 그룹마다 URL 을 단다. 열지 않은 쪽을 출처로 달던 것과, `--out` 을 주면 답에 계획 적용 항목이 빠지던 것도 고쳤다. 이제 이번에 열어 읽은 쪽만 출처로 달고, 파일을 써도 답에 적용 항목 표 전체를 싣는다.
- `deep-research`: 주장을 반증해 보는 단계를 건너뛰거나, 열지 않은 쪽을 출처로 달던 것. 이제 검증자 3명의 표를 받은 뒤에만 보고서를 쓰고, 주장마다 유지와 반증의 표 수를 적는다. 하위 에이전트를 띄울 수 없으면 한 세션이 세 번 보고, 독립 검증이 아니라고 적는다. 웹이 안 되는데 모델의 지식으로 결론을 쓰던 것도 고쳤다. 그때는 "웹 조사 불가" 와 오류만 알리고 끝낸다.
- `make-notion-guide`: 호출 예시가 엔드포인트 하나에만 있던 것. 이제 엔드포인트마다 curl 과 실제 응답을 싣고, 부를 수 없는 것은 "응답 미실측" 과 까닭을 적는다.
- `pdf-vision-extract`: 디자인 폴더가 없는 프로젝트에서 그림을 임시 폴더에 두던 것. 이제 `docs/design/<PDF 이름>/` 에 둔다.
- `humanizer`: Claude Code 에서 좌석에 정한 노력을 주지 않고 띄우던 것. 띄우는 단계에 모델과 노력을 함께 주라고 적었다.
- `humanizer`: 하위 에이전트의 모델을 정한 설정이 있는 PC 에서 윤문이 좌석을 세지 못해 멈추던 것. 좌석이 밝힌 모델로 `seats.json` 을 고쳐 이어 간다.
- `presentation-graphic-gen`: 대본의 연출(`[...]`)이 장면에 빠져도 알리지 않던 것. 이제 연출대로 움직임을 만들고, 연출의 밑줄, 형광, 취소선이 장면에 없으면 빌드가 경고한다. 다듬기 좌석은 모델과 노력을 늘 인자로 주고 띄운다.
- `ralph-qa`: 외부 플래그 없이 돌릴 때 출처-독립 좌석이 저자의 요약을 받거나 보고의 줄이 빠지던 것. 기본 실행의 순서와 좌석마다 주는 것, 외부 0 의 보고 예시를 앞에 적었다. 저자가 아는 결함을 좌석 지시에서 비차단으로 미리 정하지 않는다.
- `nothing-design`: 다크와 라이트를 묻지 않고 고치던 것과, 기존 화면의 글과 동작까지 바꾸던 것. 이제 답을 받은 뒤에 고치고, 기존 화면은 스타일과 배치만 바꾼다. `claude -p`, `codex exec` 처럼 물을 수 없는 실행이고 요청에 모드가 없으면, 파일을 고치지 않고 모드를 적어 다시 보낼 요청을 알린다.
- `refresh-readme`: 고쳐 쓴 문장의 가운뎃점이 쉼표로 바뀌어도 통과하던 것. 구분자를 그대로 쓰고, 줄이 아니라 글자를 센다. 고친 문장은 모두 드리프트 표에 적는다.
- `refresh-readme`: 소개 문장을 고치거나 주장을 지우고도 보고의 드리프트 표에 적지 않던 것. 이제 마지막에 `git diff` 의 지운 줄마다 표의 행을 댄다. 근거를 찾지 못한 문장은 README 에서 지우지 않고 그대로 두고 알린다.
- `single-mockup`: 시험 빌드의 HTML 이 넘길 폴더 `out` 에 남던 것과, 받은 녹화만 있어 라이브 첫 화면을 견줄 수 없으면 검토가 끝나지 않던 것. 시험 빌드는 `tmp` 에 만들고, 견줄 수 없는 것은 "미확인" 으로 보고한다. 최종 보고에 검토자의 판정을 적는다.
- `motion-graphic-make`: 대화로 승인하면 판정 기록(`decisions.json`)을 남기지 않고 렌더로 가던 것. 이제 기록이 있어야 다음 단계로 간다. 예시 명령의 경로를 스킬 폴더의 절대 경로로 적었다.
- `/progress`: Claude Code 2.1.358 에서 할 일을 여럿 시켜도 패널에 요청 한 줄만 보이던 것. 모델이 작업 목록 도구를 따로 찾아야 쓸 수 있게 된 판에서도 banker 의 할 일 도구를 준다.
- `never-public`: claude.ai 동기화를 물을 때 이미 바꾼 키, 재시작, 남는 통신을 보고하지 않던 것. 이제 묻기 전에 먼저 보고한다. `off` 는 되돌린 키를 하나씩 알리고, 모두 되돌렸으면 `되돌리지 못한 키 없음` 줄을 낸다.
- `omc-patch`: 훅 패치의 승인을 물을 때 원본 백업과 되돌리는 방법을 빠뜨리던 것. 질문 문장에 넣었다.
- `omc-patch`: 이미 패치된 훅을 `대상 아님` 으로 세어, 다 적용한 상태가 모르는 판처럼 보이던 것. `적용됨`, `패치 필요`, `대상 아님` 을 따로 센다. 자동 업데이트 차단이나 고정 기록의 옛 URL 칸만 남았으면 결과 줄이 그것만 남았다고 말한다.
- `omc-patch`: ctx 경고 훅 끄기가 OMC 5.30.0 에서 `처음 보는 모양` 으로 끝나던 것. 5.30.0 이 경고 함수를 부르는 글을 바꿨기 때문이다. 네 패치(훅, DRM, HUD payload, ctx 경고)의 적용과 되돌리기를 5.30.0 원본 사본으로 확인하고, 확인한 판에 5.30.0 을 더했다.
- `setup-insane-search`: 함께 깔리는 `gptaku-core` 의 훅과 첫 사용 때의 `settings.json` 변경, 대화 기록 읽기를 알리지 않고 설치하던 것. 0단계 명령이 그 글을 출력하고, 설치 전과 보고에 옮기게 했다. 모듈 하나만 없어도 셋 다 없다고 답하던 Python 확인은 모듈마다 따로 잰다.
- `setup-omc`(Codex 는 `setup-omx`): Codex 에서 OMX 가 없으면 설치 명령을 몰라 멈추던 것. 설치와 갱신 명령, RHEL 8 계열에서 `better-sqlite3` 빌드가 실패할 때 할 일, 구성이 바꾸는 파일을 적었다.
- `setup-stitch`: 키가 아직 없을 때 받는 곳, 넣는 곳, 커밋 금지, 확인 방법을 빠짐없이 알린다. Codex 에서 셸에 export 한 키가 프록시에 닿지 않던 안내를 고쳤다(`env_vars` 설정이 필요).
- `setup-python`, `setup-lsp`: `sudo` 를 쓸 수 없는 Linux 에서 `sudo dnf` 만 안내하던 것. 이제 uv 로 사용자 폴더에 설치한다. `setup-lsp` 는 깐 서버가 `initialize` 에 답하는지 확인하는 명령도 갖는다.
- `setup-node`: 22 이상의 Node 와 npm 이 이미 있는데 nvm 이 없다고 nvm 과 새 LTS 를 깔아 기본 버전과 셸 설정 파일을 바꾸던 것. 이제 감지 명령이 `판정: 이미 있음` 이나 `판정: 설치 필요` 를 찍고, 이미 있으면 판과 자리만 보고하고 끝낸다. `--version` 을 주거나 새로 깔라고 말하면 설치한다.
- `motion-graphic-setup`, `setup-java`, `setup-python`, `setup-tmux`: 쓸 수 있는 것이 이미 있어도 다시 깔 수 있던 것. 이제 같은 판정을 찍고 모자란 것만 깐다.
  - `motion-graphic-setup`: Node, ffmpeg, git 을 따로 판정한다. 22 이상의 Node 가 있으면 새 LTS 를 깔거나 기본 버전을 바꾸지 않는다.
  - `setup-java`: 21 이상의 `java` 와 `javac` 가 있으면(25 도) JDK 를 깔지 않는다. `JAVA_HOME` 만 틀리면 그것만 맞춘다.
  - `setup-python`: 3.11 이상의 Python, `pipx`, `uv` 가운데 없는 것만 깐다. 모두 있으면 셸 설정 파일도 바꾸지 않는다.
  - `setup-tmux`: 3.2 이상이 있으면 자리와 관계없이 깔지 않는다. Rocky 8 에서도 3.6a 로 다시 빌드하지 않는다. `safe.directory` 의 `*` 도 한 번만 적는다.
- `motion-graphic-setup`, `setup-java`, `setup-node`, `setup-sandbox`, `setup-tmux`: 암호 없이 `sudo` 를 쓸 수 있는데도 안 된다고 보고 시스템 패키지를 깔지 않을 수 있던 것. 이제 감지 명령이 `sudo -n true` 로 재어 `관리자 권한:` 줄을 찍는다.
- `setup-sandbox`: 설정을 쓴 뒤 확인 명령을 따로 지어 실패하고도 확인했다고 보고하거나, `bwrap` 시험으로 Claude Code 샌드박스의 격리를 확인할 수 있다고 안내하던 것. 이제 설정 스크립트가 쓴 파일을 다시 읽어 확인하고, 맞지 않으면 실패로 끝난다. `setup-check` 는 샌드박스가 켜져 있으면 격리를 확인하는 바른 방법을 알린다.
- `motion-graphic-setup`, `setup-java`, `setup-python`, `setup-sandbox`, `vertical-pptx-setup`: 글자 그대로 보내라고 적어도 모델이 확인 결과를 새로 써서, 오프라인이면 되지 않을 수 있다는 알림을 빼거나 재지 않은 것을 안 되는 것으로 적던 것. 이제 Claude Code 에서 `setup-check` 가 낸 보낼 글이 마지막 답에 없으면 Stop 훅(`hooks/reply-check.mjs`)이 한 번 막고 그 글을 돌려준다. 스킬을 부른 세션에서만 돌고, `claude --resume` 으로 이으면 스킬을 다시 부른 뒤부터 돈다.
- `motion-graphic-setup`, `setup-python`, `setup-java`, `setup-tmux`, `3d-intro-setup`, `vertical-pptx-setup`: macOS 에서 Homebrew 로 깔지 않은 까닭(묶음이 없어 소스 빌드가 필요함 등)이 답에서 빠지던 것. 이제 `brew-bottle.sh` 가 까닭을 답에 옮길 줄로 내고 `~/.cache/banker/brew-bottle/` 에 남긴다. `setup-check` 는 하루 안의 까닭을 보낼 글에 넣고, 그 뒤에 brew 로 깔렸으면 넣지 않는다. 소스 빌드가 필요했으면 소스로 깔 명령도 함께 낸다.
- `setup-pwsh`: 사용자 환경 변수 `AZURE_OPENAI_API_KEY` 에 있던 값을 말없이 덮거나, 세션에 값이 없으면 지우던 것. 이제 다른 값이 있으면 덮지 않고 알리며, 값과 길이는 찍지 않는다.
- `setup-sandbox`: codex 를 이 세션의 PATH 에서만 찾았는데도 `setup-check` 가 `codex mcp list` 확인을 새 터미널에서 되는 것으로 적던 것. 이제 다른 codex 확인과 같은 목록에 적는다.
- `setup-node`, `setup-python`, `setup-java`, `setup-playwright`, `setup-lsp`, `setup-pwsh`, `3d-intro-setup`: 설정을 바꾸는 명령이 이번에 더함, 전부터 있었음, 값만 고침, 하지 못함을 나눠 찍는다. 전에는 찍지 않아 보고에서 뒤바뀔 수 있었다. `core.autocrlf` 와 Windows 의 사용자 `JAVA_HOME` 은 덮기 전의 값과 되돌리는 명령도 찍는다. `setup-playwright` 는 다른 브라우저 자리가 적혀 있으면 그 자리를 알린다.
- `setup-tmux`: `safe.directory` 의 `*` 를 이번에 더하고도 이미 있던 설정이라 더하지 않았다고 보고하던 것. 이제 명령이 전부터 있었음, 이번에 더함(되돌리는 명령 포함), 더하지 못함을 나눠 찍는다.
- `/banker:setup`: `setup-playwright` 를 Chrome, Edge, Chromium 이 모두 없을 때만 필요하다고 설명하던 것. `ultra-ui-qa`, `audit-web-page`, `ultra-chain` 은 Chrome 이 있어도 이 항목이 필요하다. 마무리 보고는 설치 스킬이 낸 글을 먼저 그대로 붙인다.
- `/banker:setup`: Codex 의 목록이 `setup-bypass-permissions` 를 이름만 말하고 무엇인지와 선택지를 빠뜨리던 것. 이제 그대로 옮길 줄이 있다.
- `/banker:setup`, `setup-node`, `setup-python`, `setup-java`, `vertical-pptx-setup`: 여러 항목을 고르면 이미 있어 깔지 않은 항목의 판과 자리가 마지막 보고에서 빠지던 것. 이제 깔지 않은 항목도 확인 스크립트를 돌려 그 글을 보낸다. 보고를 다시 쓰게 하는 훅은 앞 답에 있던 다른 항목의 결과를 빼지 않게 하고, 한 명령에서 나온 여러 스킬의 글을 모두 본다. 확인 스크립트를 돌리지 않고 끝내거나, 새 터미널을 묻는 말에 다시 재지 않고 답하면 칠 명령을 주고 한 번 돌려보낸다(Claude Code).
- `setup-node`, `setup-python`, `setup-java`, `setup-sandbox`, `motion-graphic-setup`, `vertical-pptx-setup`: 보고를 확인하는 훅이 Node 를 방금 깐 세션에서 `node: command not found` 로 돌지 못하던 것. 이제 PATH 에 없으면 nvm, Homebrew, Windows 의 기본 설치 자리에서 찾고, 끝내 없으면 조용히 끝난다. Git Bash 가 없는 Windows 의 PowerShell 에서도 돈다.
- `setup-node`, `setup-python`, `setup-java`, `setup-sandbox`, `motion-graphic-setup`: 딸린 꾸러미(`libatomic`, `pipx`, `npm` 등)마다 이번에 깖, 이미 있었음, 못 깖을 찍는다. 이번에 깐 것을 이미 있었다고 보고한 일이 있었다.
- 같은 여섯 스킬의 Windows 확인: 찾은 도구의 폴더가 사용자 PATH 에 적혀 있으면 그 자리를 보고에 넣는다. winget 이 PATH 를 고쳤는데 건드리지 않았다고 보고한 일이 있었다.
- Git Bash 가 없는 Windows 에서 banker 의 훅(위키 자동 정규화, 업데이트 알림, 사용 횟수, `/progress` 안내, gptaku-core 패치 등)이 돌지 않고 오류를 내던 것. PowerShell 이 빈 값으로 읽는 플러그인 경로 표기를 바꿨다.
- `setup-python`, `setup-node`, `setup-sandbox`: `pipx ensurepath` 와 uv, nvm, rustup 의 설치 스크립트가 셸 설정 파일에 더한 줄이 보고에서 빠지고, banker 블록만 지우면 되돌려진다고 안내하던 것. 이제 설치 앞뒤의 설정 파일(Windows 의 pipx, uv, rustup 은 사용자 PATH)을 견줘 이번에 더해진 줄만 파일마다 찍는다. 있던 줄은 찍지 않고, 재지 못했으면 그렇다고 적는다. 새 터미널 확인의 글에도 그런 줄과 banker 블록이 든 파일, 되돌리는 법을 적는다(`setup-java` 도 같다).
- `setup-sandbox`: Linux 에서 커널의 지금 값을 보지 않고 `user.max_user_namespaces=15000` 을 써서 더 큰 한도를 낮추고, `/etc/sysctl.d/99-userns.conf` 를 덮어 거기 있던 다른 키를 지우던 것. 되돌리는 법도 듣지 않는 명령(`sysctl --system`)으로 알린 일이 있었다. 이제 값이 모자랄 때만 올리고, 파일에는 줄을 더하기만 하며, 앞 값과 새 값, 되돌리는 명령을 찍는다. `/etc/apparmor.d/bwrap` 도 덮지 않고, `/usr/bin/bwrap` 에 붙는 다른 프로필이 있으면 만들지 않고 알린다. `setup-check` 가 안내하는 명령도 같다.
- `progress-mon`: 구성도의 설명과 "읽는 법" 이 그려지지 않은 주황 굵은 선을 말하던 것. 이제 그려진 선만 설명하고, 없는 선을 말하는 범례 줄은 화면에 내지 않으며 `check` 가 WARN 으로 알린다. 근거나 가정이라는 말이 `notes` 에 없는 WBS 우선순위도 WARN 이다.
- `progress-mon`: 첫 보고가 갱신 규칙을 적은 파일을 폴더로만 말하던 것. 이제 `init` 뒤 첫 `start` 가 규칙 파일의 경로와 남은 FAIL, WARN 을 답에 옮길 줄로 낸다.
- `setup-sandbox`: 다시 돌리면 앞서 이 스킬이 바꾼 설정을 "이미 있던 것" 으로 알리고 되돌리는 법도 내지 않던 것. 이제 커널 설정, AppArmor 프로필, git, Codex, Claude Code 단계가 바꾼 것을 `~/.config/banker/setup-sandbox.tsv` 에 적어 두고, 다시 돌리면 앞서 이 스킬이 바꾼 것, 앞의 값, 되돌리는 법을 낸다. 커널 설정을 되돌리는 명령은 그 파일에 뒤에 더해진 줄을 지우지 않는다.
- `setup-python`, `setup-java`: Claude Code 가 Windows 의 Git Bash 로 감지하면 `py` 로만 부르는 Python 이나 사용자 환경 변수의 `JAVA_HOME` 을 없다고 판정하던 것. 이제 그 자리에서도 PowerShell 의 판정(`scripts/detect.ps1`)을 낸다. `docs-setup` 과 `vertical-pptx-setup` 의 감지도 Git Bash 에서 `py` 로 부르는 Python 을 본다.
- `setup-node`: nvm-windows 만 있고 켜진 Node 가 없는 Windows 에서 `nvm=미설치` 로 찍거나 다음 할 일을 말하지 않아, 함께 깔지 말라는 winget 의 Node 를 깔 수 있던 것. 이제 판정 줄이 winget 대신 `nvm install lts`, `nvm use` 를 치라고 한다.
- `setup-playwright`: 브라우저 폴더의 권한을 777 로 바꾼 것이 보고에서 빠지던 것. 이제 바꾼 폴더, 전의 권한, 되돌리는 명령을 찍는다.
- `setup-playwright`: 늘 headless 로 뜨는 `playwright screenshot` 의 결과를 headed 확인으로 알리던 것. 이제 `scripts/headed-check.sh` 가 화면을 띄우는 Chromium 을 실제로 띄워 보고, 재지 못하면 `headed: 재지 않음` 을 낸다(Linux). 보고도 headless 와 headed 로 나눈다.
- `setup-lsp`: Codex 에서 `ruff` 처럼 lsp-mcp 브리지에 연결되지 않는 서버까지 연결했다고 알리던 것. 이제 `scripts/bridge-check.py` 가 파일 종류마다 브리지로 답함, 답하지 않음, 확인 안 함, 연결되지 않음을 재어 보고할 줄로 낸다.
- `setup-python`, `setup-lsp`, `setup-java`, `setup-playwright`, `append_wiki`, `compact-wiki`, `refresh-git-ignore`: 스킬에 인자를 주면 Claude Code 가 본문 명령의 `$1`, `$2` 를 인자의 낱말로 바꿔, 있는 도구를 없다고 읽거나 엉뚱한 이름을 찍던 것. 이제 바뀌지 않는 `${1}` 과 awk 의 `$(1)` 로 적는다. `/banker:front-qa` 는 `$1` 이 둘째 낱말이라 인자를 둘 이상 주면 스펙 파일을 잘못 읽었다. 이제 인자 전체를 받는다. `3d-intro-setup` 은 과금 없음 문구가 `$0` 때문에 깨지던 것을 고쳤다.
- `setup-python`: Windows 에서 스토어 별칭을 끄면 `python3` 이 된다고 안내하던 것. python.org 설치본에는 `python3.exe` 가 없어 `py -3.11` 을 쓰라고 안내한다. `setup-check` 는 설치 뒤의 pip 색인 설정을 다시 읽어 있음, 없음, 읽지 못함을 적는다(주소는 호스트만).
- `setup-playwright`: 새 터미널에서 되는지를 재지 않고 답하던 것. 이제 새 셸마다 `PLAYWRIGHT_BROWSERS_PATH`, 실행 결과, 브라우저 판을 재는 줄이 있다.
- `setup-node`: 이미 있던 `curl` 을 이번에 깔았다고 적을 수 있던 것과, 이 세션의 PATH 에만 있는 도구를 새 터미널에서 된다고 적던 것. 이제 설치 전에 있던 것과 없던 것을 나눠 찍고 없는 것만 깐다. 새 터미널에서 되는지는 `setup-check` 가 재서 보낼 글을 내고, Stop 훅이 그 글이 답에 있는지 본다.
- `setup-tmux`: 묶음이 없는 Mac 에서 1~2분이면 되는 소스 빌드를 오래 걸린다고 보고 깔지 않던 것. 오래 걸리는 꾸러미가 빌드할 목록에 있는지를 이제 `brew-bottle.sh --slow` 가 보고, 빌드할지 물을지 하나만 낸다. 같은 스크립트를 쓰는 다섯 설치 스킬도 종료 3 뒤에 할 일을 하나만 받는다.
- `setup-node`: 검증 명령이 `corepack enable` 로 Node 의 상태를 바꾸던 것. 이제 pnpm 이나 yarn 이 필요하다고 한 때만 하는 선택 단계다.
- `setup-node`: `libatomic` 이 없는 Linux 에서 설치한 Node 가 뜨지 않던 것(빈 Rocky 8 에서 확인). 이제 설치 전에 `libatomic`(Ubuntu, Debian 은 `libatomic1`)이 있는지 보고, 없으면 설치한다. `sudo` 를 쓸 수 없으면 필요한 명령을 알린다. `node` 와 `npm` 이 실제로 떠야 설치된 것으로 본다.
- `motion-graphic-make`: hyperframes 에서 없어진 워크플로 `/motion-graphics`, `/general-video` 와 서브에이전트(director, builder)에 일을 맡기라고 적던 것. 이제 `/hyperframes` 스킬에 맡기고, 카테고리마다 그 안의 읽을 문서를 적었다(hyperframes 0.8.216 으로 확인). 계정이나 키를 쓰는 기능은 부르지 않는다고 적었다. 단계마다 받는 승인은 그대로다.
- `motion-graphic-setup`: 설치만 부탁해도 현재 폴더에 영상 프로젝트 `my-video/` 를 만들던 것과, git 이 없으면 hyperframes 스킬셋이 깔리지 않는데 미리 확인하지 않던 것. 이제 `hyperframes init` 을 부르지 않고, git 을 먼저 확인하고, 스킬셋이 깔렸는지 `skills check` 로 본다. 전에 만들어진 `my-video/` 는 쓰지 않으면 지워도 된다.
- `vertical-pptx-setup`, `vertical-pptx`: pptxgenjs 를 전역으로 잘 설치해도 확인 명령이 실패해, `~/.bashrc` 에 `NODE_PATH` 를 넣거나 사용자가 매번 export 하게 하던 것(빈 Rocky 8 의 Codex 에서 확인). 이제 전역 폴더의 경로로 확인하고, 빌더가 `npm root -g` 로 스스로 찾아 셸 설정을 바꾸지 않는다. 설치를 마치면 깔린 정확한 판을 보고한다.
- `setup-insane-search`: Codex 에서 안내한 마켓플레이스 주소를 Codex 가 받지 않아 설치가 실패하던 것. 이제 Claude Code 와 같은 `fivetaku/gptaku_plugins` 의 `insane-search@gptaku-plugins` 를 설치한다.
- Codex 0.179.0 의 `codex exec` 가 설치나 확인 명령을 통째로 거절하던 것. 같은 명령 안에 임시 폴더를 지우는 `rm -rf` 나 `Remove-Item -Force` 가 있었기 때문이다. 이제 명령은 임시 폴더의 경로를 찍기만 하고, 정리는 결과를 본 뒤 따로 한다. 정리가 거절되면 남은 경로를 알린다. 고친 스킬은 `3d-intro-setup`, `audit-security`, `docs-setup`, `motion-graphic-setup`, `omc-patch`, `setup-lsp`, `setup-mcp`, `setup-node`, `setup-omc`(Codex 는 `setup-omx`), `setup-playwright`, `setup-python`, `setup-sandbox`, `setup-stitch`, `setup-tmux`, `update-banker`, `vertical-pptx-setup` 이다.
  - `3d-intro-setup`: 키가 든 샘플 파일도 같은 까닭으로 지워지지 않을 수 있었다. 이제 샘플을 읽는 명령이 읽자마자 지운다. 저장에 실패하면 샘플을 다시 붙여야 한다. 전에 `codex exec` 로 샘플을 넣었으면 `~/.config/banker/3d-intro/sample.md` 가 남았는지 보고 지운다.
- Windows 의 Codex 가 PowerShell 5.1 로 스킬과 한글 파일을 읽으면 글자가 깨지던 것. 이제 모든 `SKILL.md` 의 맨 앞에 UTF-8 로 읽고 파일 도구로 쓰라는 영어 안내 한 줄이 있다. 엑셀이 저장한 CSV 처럼 CP949 인 파일은 `-Encoding Default` 로 읽으라고 적었다.
  - `humanizer`: PowerShell 에서 좌석에 넘기는 지시의 한글이 깨지던 것.
  - `setup-lsp`: `default.toml` 을 읽어 다시 쓰는 안내대로 하면 그 파일의 한글이 깨지던 것.
- Windows 의 Codex 에서 명령의 0 아닌 종료 코드가 모두 1 로 보여, 종료 코드로 갈라지는 스킬이 다른 길로 가던 것. `progress-mon` 은 자료 폴더가 없어 종료 3 인 것을 오류로 읽고 멈췄다. 이제 모든 `SKILL.md` 의 PowerShell 안내 줄에, 단계가 종료 코드로 갈라지면 명령 끝에 `; exit $LASTEXITCODE` 를 붙이라는 글이 있다. `progress-mon` 은 `status` 의 첫 줄을 종료 코드보다 먼저 본다.
- `setup-hud`: 지금 상태를 물으면 앞의 설치 결과로 답하던 것과, 쓰던 상태표시줄로 되돌리는 순서가 없던 것. 물을 때마다 다시 확인하고, 되돌릴 때는 백업에서 `statusLine` 값만 옮긴다. PL 칸이 세션 기록 파일의 크기가 아니라는 것도 적었다. `smart-compact` 가 감싼 상태표시줄도 켜진 것으로 답한다. 되돌릴 때 `smart-compact` 가 켜져 있으면 먼저 끄고, 그 사실과 다시 켜는 법을 알린다.
- `/banker:front-qa`: 스펙이 작으면 계획, critic 검토, 브랜치와 커밋을 건너뛰던 것. 작아도 모두 하고, 결과 표의 근거를 항목마다 `파일:줄` 로 적는다. 계획 파일과 critic 의 판정이 실제로 있어야 완료로 보고한다. 스펙에 없지만 레퍼런스와 달랐던 것과 맞춘 방법도 보고한다.
- `smart-compact`: 끌 때 다른 설정 폴더를 보고 "무장된 적 없음" 이라고 답하던 것. 이제 켠 뒤에 바꾼 다른 설정은 지키고, 0.35.0 까지의 판이 손으로 넣은 래퍼와 훅도 뺀다. 원래 상태표시줄을 찾지 못하면 `statusLine` 을 비우고 그 사실을 알린다.
- `smart-compact`: 임계를 넘었을 때 `/copy`, `/compact`, 붙여 넣기를 직접 하라는 안내를 작은 모델이 빠뜨리던 것(Claude Code, Codex). 이제 모델에 맡기지 않고 훅이 화면에 바로 보인다. 켜 둔 사용자는 `smart-compact` 를 한 번 다시 실행해야 새 훅으로 바뀐다. Codex 의 훅 명령은 그대로라 다시 신뢰하지 않아도 된다.
- `smart-compact`: 설정 폴더나 홈 폴더의 이름에 `$&` 같은 글자가 있으면, 예전 판이 손으로 넣은 훅을 알아보지 못해 끌 때 남기던 것.
- `ready-compact`: `--hand-off` 의 프롬프트가 `[RESUME]` 같은 틀린 표지로 시작하던 것과, 사용자가 나중으로 미룬 일을 `제약` 에 하지 말라고 적어 이어받은 세션이 아무 일도 하지 않던 것. 모드마다 첫 글자들을 정해 두고, `다음 할 일` 에 적은 일은 막지 않는다.
- `vertical-pptx`: 덱의 글자가 없는 폰트로 잰 폭을 `measured` 로 적던 것. 이제 `GLYPH_MISSING` 경고와 함께 `estimate` 로 남기고, 이모지나 기호 때문이면 할 일을 알린다. 여러 파일로 나뉜 폰트(Droid Sans 등)는 한글이 있는 파일로 잰다.
- `video-gen`: 마지막 장면의 글자가 끝 페이드와 겹쳐 온전히 보이지 않던 것. 이제 페이드가 시작되기 전에 모두 보인다.
- `ultra-chain`: 작은 모델이 작업을 작은 수정으로 보고 단계를 밟지 않은 채 코드를 바로 고치던 것. 첫 동작과, 불렸으면 작업이 작아 보여도 단계를 밟는다는 것을 맨 앞에 적었다. 사전 점검이 끝나기 전에 조사를 시작하던 것도 막는다. 앞 단계의 끝을 기록하기 전에 다음 단계의 산출물(계획 등)을 쓰던 것도 막고, `chain-ledger.mjs` 가 단계를 시작할 때마다 출력의 `order` 로 다시 알린다. `all-in-one`, `ultra-init`, `rfp-author`, `visual-ralph` 도 첫 동작을 앞에 적었다.
- `all-in-one`, `ultra-init`, `ultra-chain`: 마지막 보고에 `ralph-qa` 의 판정이 문장으로만 남던 것. 이제 게이트 블록, 판정 줄, 반복 수를 글자 그대로 옮긴다. 게이트 기록 폴더를 지우기 전에 지웠다고 적지 않고, 지운 결과를 따로 적는다.
- `ultra-interview`: 읽은 조문이 정한 것을 사용자에게 묻고, 찾아보지 않은 것을 "찾지 못함" 으로 적던 것. 시행령의 "휴가에 관한 서류" 를 3년 보존 대상으로 읽어 적고도 휴가 기록을 몇 년 보관할지 물었고, 근로기준법에 "공휴일" 이라는 낱말이 없다며 공휴일을 연차에서 뺄지 물었다. 이제 받아 둔 조문이 대상과 값을 정하면 그 구절을 근거로 한 가정으로 바꿀 줄을 보이고, 끝까지 고치지 않으면 스크립트가 바꿔 낸다. 공휴일도 보존 기간처럼 시행령까지 따라간다. 받아 둔 글에 있는 것을 "찾지 못함" 이라 적으면 그 문장을 보인다. 함께 물은 다른 것(주말, 삭제 담당자)과 회사가 정하는 휴일, 공휴일 목록의 출처는 그대로 묻는다.
- `ultra-interview`: 확정한 표에서 물음과 답이 다른 번호의 것으로 어긋나던 것("승인 이력의 보관 기간" 에 "팀장 1명이 승인"). 보내기 전에 번호를 다시 매기면 스크립트가 옛 번호의 글로 되돌리라고 안내한 탓이었다. 이제 기억한 말이 바뀐 번호를 따라가고, 기간을 묻는 줄에 다른 번호의 답이 적히면 돌려보낸다. 낱말이 같은 물음이 두 번호로 열려 있으면 하나로 합치고, 추천대로 정하라고 맡긴 뒤에는 앞에서 정한 값으로 닫아 다시 묻지 않는다.
- `ultra-interview`: 전문가 그룹의 쪽을 한 곳도 열지 않고 "3곳 열어 읽지 못함" 이라고 적은 까닭이 그대로 글에 나가던 것. 이제 연 곳의 수를 세션 기록에서 센다. 기록보다 많이 열었다거나, 열지 않은 것을 읽지 못했다고 적으면 여는 명령 하나와 함께 돌려보내고, 끝까지 고치지 않으면 센 사실로 바꿔 싣는다. 조사 표의 결과 칸, 관행의 출처로 적은 주소, 읽은 적 없는 저장소 파일도 같은 기록으로 가린다.
- `ultra-interview`: 법 조문의 인용을 "…" 로 줄이면서 대상을 가르는 괄호나 단서가 빠지던 것(1년 미만 근로자의 휴가 소멸 시점). 이제 받아 둔 글과 견주어 빠진 대목을 알리고, 되살리지 않으면 근거 옆에 그 대목을 함께 싣는다.
- `ultra-interview`: 법이 시행령에 맡긴 것을 "시행령 미확인" 이라고만 적고 사용자에게 묻던 것(휴가 기록의 보관 기간, 공휴일의 연차 차감). 결과에 "시행령" 이라는 낱말만 있으면 읽은 것으로 쳤다. 이제 그 하위 법령을 연 기록이 있어야 사람에게 넘기고, 없으면 여는 명령을 보인다. `fetch` 도 찾은 조문이 하위 법령에 맡겼으면 그 자리에서 다음 명령을 낸다. 공휴일을 빼는지가 두 가지로 읽히는 결정은 한쪽으로 적게 한다.
- `ultra-interview`: 전문가 작업 방식에 "단계적으로 확대" 를 반영했다고 적고 그 번호는 "단계적 출시 없이 일괄 출시" 로 정하던 것. 이제 돌려보내고, 끝까지 고치지 않으면 따르지 않았다고 적는다. 질문을 보낼 때 더 조사한다고 해 놓고 그 뒤로 연 쪽이 없으면 마지막 글이 그 사실을 적는다.
- `ultra-interview`: 한 줄에 든 두 물음을 두 번호로 나누고 번호를 다시 매기면 합친 물음을 새 번호로 또 묻고, 바로 위에 있는 물음을 "어느 줄에도 없음" 이라고 하던 것. 이제 나눠 적은 줄을 번호가 아니라 글로 찾고, 여러 줄이 나눠 묻고 있으면 새로 묻지 않는다. 되살려 물은 것은 없다고 하지 않는다.
- `ultra-interview`: 스크립트의 글 아래에 모델이 덧붙인 말이 그 글과 다르던 것. 표가 쓰지 않는다고 한 보관 기간 3년을 추천으로 정한 값이라 하고, 이 대화의 명령이 고친 항목 파일을 "제가 고친 것이 아니라" 고 했다. 이제 Claude Code 에서는 Stop 훅이 그 줄을 짚어 한 턴에 한 번 돌려보낸다. 맞는 말은 여러 줄이어도 막지 않는다. Codex 에서는 스크립트의 안내로만 알린다.
- `ultra-interview`: 받아 읽은 조문이 공휴일을 유급휴일로 정했는데도 "여기에 들지 않음: 차감 여부는 나오지 않음" 이라고 적으면 공휴일을 연차에서 뺄지를 사용자에게 묻던 것. 이제 그 말로는 지나가지 못하고, 돌려보내는 횟수를 다 쓰면 스크립트가 그 조문의 가정으로 바꾼다. 주말, 회사가 정한 휴무일, 병가처럼 연차가 아닌 휴가, 상시 4명 이하 사업장은 그대로 물을 수 있다.
- `ultra-interview`: 같은 조문의 같은 구절로 같은 사실을 적은 가정이 두 번 실리고 전체 수에도 두 번 들던 것. 이제 하나로 합친다. 물음에 답하는 문장이 이미 가정에 있으면 새 가정을 더하게 하지 않고 그 번호를 가리키게 한다.
- `ultra-interview`: 사용자의 답으로 더한 항목의 물음 칸이 "사용자 답변 항목 #22" 로 나가던 것. 이제 정한 내용에서 물음을 뽑아 싣는다. "요청에 반차 언급 없음" 이라는 근거가 사용자가 반차를 정한 뒤에도 남던 것도 돌려보내고, 고치지 않으면 그 문장 대신 사용자의 말을 싣는다.
- `ultra-interview`: 휴가를 정한 조문만 읽고 "거기에 공휴일이 없어 회사 정책" 이라며 공휴일을 연차에서 뺄지 묻던 것. 이제 공휴일을 휴일로 정하는 조문을 읽지 않았으면 그 조문(모르면 같은 법의 전체)을 받는 명령 하나를 주며 돌려보낸다. 끝내 읽지 않으면 공휴일은 "본문 확인 못 함" 이 적힌 가정으로 내고, 함께 물은 주말만 묻는다.
- `ultra-interview`: 시행령이 옮겨 적은 '"대통령령으로 정하는 휴일" 이란' 을 다른 법령에 맡기는 문장으로 읽어, 공휴일 물음에 무관한 조문(구제명령의 이행기한)을 붙이라고 하던 것. 연차 소멸을 알릴지 묻는 것을 소멸 기한을 묻는 것으로 보던 것도 고쳤다.
- `ultra-interview`: `lfm` 이 받은 법령의 글은 `lfm` 이 폴더와 함께 지워, 읽었다고 적은 조문의 인용과 "없음" 을 견주지 못하던 것. 이제 그 조문을 인터뷰의 폴더로 다시 받는 명령을 준다. 받으려다 못 받은 주소는 다시 청하지 않는다.
- `ultra-interview`: 전문가 작업 방식의 까닭에 적은 곳 수가 연 곳과 다르면 고치라고만 해 같은 안내가 되풀이되던 것. 이제 그대로 붙일 까닭을 주고, "1개 그룹과 법령 1곳" 처럼 나눠 적은 수는 더해 보며, 끝까지 다르면 센 수로 바꿔 낸다. 남은 횟수의 안내를 멈추라는 뜻으로 읽지 않게 문구도 고쳤다.
- `ultra-interview`: 스크립트가 가정에 붙인 번호를 다음 턴에 사용자의 답이 쓰면, 그 답이 가정으로 덮여 사라지던 것.
- `ultra-interview`: 공휴일을 유급휴일로 정한 조문을 받아 두고도, 물음에 "신청 화면에서" 가 있으면 그것을 답으로 말해 주지 않아 연차에서 뺄지를 사용자에게 묻던 것. 이제 그 조문이 답이라고 까닭 한 줄과 함께 알리고 넣을 가정 줄을 낸다. 근거에는 "상시 5명 이상 사업장 기준" 을 함께 적는다.
- `ultra-interview`: 시행령이 맡긴 것을 받은 조를 찾을 때 "법 제N조" 와 "영 제N조" 를 섞어, 번호만 같은 다른 조를 근거로 내던 것.
- `ultra-interview`: 한글과 `%XX` 가 섞인 주소로 받은 조문을, 항목에 다른 꼴로 적은 주소로는 찾지 못하던 것. 이제 받을 때 한 꼴로 맞춘다.
- `ultra-interview`: 사용자가 "증빙 파일은 병가만 받아" 라고 했는데 추천으로 정한 항목은 "병가 등은 넣지 않음" 이어서, 확정한 글이 서로 어긋나던 것. 이제 추천이 사용자가 말한 대상을 빼면 그 말과 함께 한 번 알리고 추천을 고치게 한다. 사용자도 뺀 것은 걸지 않는다.
- `ultra-interview`: 괄호 안에 쉼표로 이은 규칙 여럿("1년 80% 이상 출근 시 15일, ... 총 25일 한도")이 가정 한 줄로 지나가던 것. 이제 나누게 한다. 판 번호, 조항, 날짜를 늘어놓은 것은 그대로 둔다.
- `ultra-interview`: `lfm` 의 검사를 받지 않고 손으로 적은 `M-1`, `M-2` 가 전문가 작업 방식으로 실리던 것. 이제 세션 기록에 `lfm` 이 결과를 낸 자취가 없으면 싣지 않고 "전문가 작업 방식 조사 못 함" 으로 낸다. 기록을 읽지 못하면 전과 같다.
- `ultra-interview`: 표에는 근거 있는 가정으로 둔 번호를 덧붙인 말에서 "추천으로 정한 것" 이라고 하던 것. Claude Code 에서는 Stop 훅이 그 줄도 짚는다.
- `ultra-interview`, `lfm`, `deep-research`: Windows 에서 한글이 든 주소를 받으면 빈 쪽이 오던 것. 이제 주소의 한글을 인코딩해 보낸다. `fetch --find` 는 걸린 줄마다 짧은 문장을 먼저 모두 보여, 뒤의 줄이 잘려 안 보이는 일이 없다.
- `ultra-interview`: 추천대로 정하라고 맡긴 항목을 법이 걸렸다는 까닭으로 미해결에 남겨 통과하지 못하던 것. 이제 추천값으로 해결로 세고 번호를 적는다. 조사할 수 있는 항목은 조사한 뒤에만 질문으로 내리고, 근거 URL 은 항목마다 적는다. 법의 판본이 여럿이면 어느 판을 볼지 묻지 않고, 오늘 시행 중인 판을 열어 쓴다.
- `ultra-interview`: 근거 칸에 "원문" 같은 이름표나 사용자가 볼 수 없는 "lfm 결과 참조" 만 남던 것. 이제 원문 구절이 없는 근거, 이름만 본 파일이 든 조사 줄, 한 항목에 겹쳐 단 관행은 고칠 것으로 돌려보내고, 가정과 원문이 맞는지 보내기 전에 한 번 견주게 한다. 사용자의 답은 문장마다 대응하는 번호를 적어, 묻지 않은 것에 대한 말("통계는 필요 없어")도 빠지지 않는다. 글은 근거와 주소를 한 칸에 두고, 그대로 보내라는 지시를 글 뒤에 둔다.
- `anti-drm`: Codex 에서 금지할 확장자와 대체 확장자를 물을 때 고를 값을 보이지 않던 것. 이제 질문마다 선택지를 권고와 함께 모두 적는다.
- `interval-report`: 상태 칸에 끝난 시각이 섞이고, 예상 잔여를 숫자 하나로 적던 것. 이제 상태 칸에는 상태만 쓰고 `끝난 시각` 칸을 따로 둔다. 예상 잔여와 예상 종료는 둘 다 범위로 적는다.
- `tune-tmux`: 확인용 tmux 서버를 띄우지 못했을 때도 이 tmux 가 조건식을 읽지 못한다고 알리던 것. 이제 확인하지 못했다는 것과 그 까닭만 알린다. 그 까닭을 풀고 `on` 을 다시 실행하면 된다. tmux 를 새로 설치할 일이 아니다.
- `ultra-ui-qa`: 화면을 찍지 않고 DOM 측정만으로 판정하던 것. 이제 화면마다 스크린샷을 열어 본 뒤 판정하고, 첫 줄에 표에서 센 PASS, FAIL, 확인불가 수를 적는다.
- `ultraqa`: 시험끼리 모순처럼 소스로 고칠 수 없는 실패는 `ULTRAQA BLOCKED` 로 끝낸다.
- `visual-ralph`: 사용자가 준 그림이면 승인을 묻지 않고, 작은 수정이면 `ralph` 와 Visual Verdict 를 건너뛰던 것. 이제 둘 다 거친다. 목표 그림과 화면 크기를 이미 분명히 정해 줬으면 다시 묻지 않고 그 말을 승인으로 기록한다. 브라우저는 깔린 것부터 찾고, 내려받기는 허락을 받은 뒤에만 한다. 그림을 보고 어림한 점수로 끝내지 않는다. 마지막 스크린샷의 판정을 `verdict-<n>.json` 으로 남기고 `ralph` 의 검토와 정리까지 마쳐야 완료로 보고한다.
- `summary-wiki`: 다른 페이지에서 안 사실이 옛 페이지의 절에 섞이던 것. 이제 절마다 원본 파일에 없는 숫자(판, 날짜, 값)를 찍는 명령을 돌리고, 다른 페이지에서 온 것이면 지운다. 위키에 든 비밀번호를 답에 그대로 옮기던 것과, 비밀번호가 든 페이지의 다른 사실까지 빼던 것도 고쳤다. 값이 든 부분만 빼고, 답에는 페이지 경로와 종류만 알린다.
- `wbs-gen`: 자료에 없는 우선순위와 선행 조건을 예시 틀을 따라 채우던 것. 이제 없으면 비워 두고, 예시에도 두 칸을 비운 작업을 넣었다.
- `wbs-gen`: 날짜가 없는 작업을 넣을 자리를 말하지 않아 묶음 머리 행으로 들어가던 것. 이제 `[미확정]` 메모에 적고 보고에 알린다.
- `progress`(Codex): 지금 위치를 늘 progress 를 부른 요청으로 말하던 것. 이제 진행 중인 단계나, 끝낸 수와 다음 할 일을 말한다.
- `progress`(Codex): 최근 도구 호출 목록에 늘 이 도구 자신을 부른 줄이 나오던 것. 이제 그 줄을 빼고 다른 호출 5개를 보인다.
- `graceful-pause`(Codex): 남은 단계 가운데 바로 다음 것만 보고하던 것. 이제 남은 단계를 모두 적는다.
- `motion-graphic-make`: 쓰기 도구가 없는 검증 에이전트가 정지 화면을 뽑지 못해, 화면을 보지 않고 승인하던 것. 이제 맡기기 전에 주요 시점의 그림을 뽑아 넘기고, 그림을 봤다고 해야 완료로 간다.
- `setup-python`: Rocky 8 에 없는 `python3` 를 3.6 이 있다고 보고하던 것. 이제 설치 뒤 명령 출력에서 본 판만 적는다. `python3` 를 3.11 로 바꾸는 안내에서, 꾸러미가 이미 하는 alternatives 등록 줄을 뺐다.
- `/banker:setup`: 마지막 보고에서 새로 깐 것과 이미 있던 것이 섞이던 것. 이제 깐 것, 있던 것, 못 깐 것을 나눠 적는다.
- `audit-mock`: 자격증명을 스캔하지 않으면서 보고서에 "하드코딩 없음" 이라고 적던 것. 이제 자격증명의 유무를 적지 않는다. 틀린 규칙 이름(`S105-107`) 때문에 바로 오류로 끝나던 ruff 명령도 고쳤다.
- `motion-sites`: 말해 주지 않은 휴무일이나 마지막 주문 시각 같은 사실을 페이지에 지어 넣던 것. 이제 쓰지 않거나 `[확인 필요]` 로 밝힌다. 이미 있던 Playwright 와 Chromium 을 설치했다고 보고하던 것과, 원본의 홍보 줄이 답에 붙던 것도 고쳤다.
- `refresh-git-ignore`: 다시 실행하면 한 번씩만 있는 규칙을 중복이라며 빼라고 권하던 것. 이제 같은 줄이 둘 이상인 것을 확인했을 때만 중복이라고 한다.
- `tune-tmux`: 상태를 물었을 때 켜면 들어갈 줄을 보이지 않던 것. 이제 그 줄을 그대로 보이고, 지금 쓰는 앱의 동작을 따로 짚는다.
- `interval-report`: 보고서를 셸로 쓰다가 보고서에 적은 명령이 한 번 더 실행되던 것. 이제 파일 도구로만 쓴다. 끝난 시각과 갱신 시각은 그때 잰 값으로 적고, 종료 출력을 받지 못한 명령을 실패로 적지 않는다.
- `rfp-author`: 자료에 없는 규모를 확정 수치로 적던 것, 지식재산권을 "계약서에서 정한다" 로만 남기던 것, 별도 검수를 하지 않고도 알리지 않던 것. 이제 모르는 규모는 〈OPEN〉 으로 두고, 산출물의 권리를 발주자에게 양도한다고 적고, 검수를 하지 못했으면 그렇게 알린다. Codex 에서 검수를 맡기는 방법도 적었다.
- `ralph-qa`: 판정 줄 없이 답한 내부 좌석까지 승인으로 세어 "셋 모두 승인" 이라고 보고하던 것. 이제 모든 좌석에 단독 `VERDICT:` 줄을 시키고, 그 줄이 없으면 한 번 다시 묻고 그래도 없으면 `ERROR` 로 센다. `--gates` 없이 게이트를 돌리라는 줄과 돌리지 말라는 줄이 어긋나던 것은 돌리지 않는 쪽으로 맞췄다.
- `/banker:front-qa`: 저장소의 README 를 읽지 않고, 새로 받지 말라는 패키지를 설치하고도 보고하지 않던 것. 이제 README, `AGENTS.md`, `CLAUDE.md` 를 먼저 읽고, 새 패키지는 승인을 받아 설치하고, 더한 의존성을 보고한다.
- `single-mockup`: 검토자가 받는 팀 안내에서 디자인 블록을 찾는 법과 고치는 법을 지우게 하던 것. 서브에이전트 고정 문구가 안내 틀과 어긋나게 읽혔다. 이제 안내의 줄은 도구가 고르고, 검토자는 산출물의 사실로 판정한다.
- `single-mockup`: 화소 비교만 한 화면을 눈으로 견줬다고 보고하던 것. 이제 비교 명령이 화면마다 볼 그림을 내고, 최종 보고가 검토자가 그림을 연 화면과 열지 않은 화면을 기록에서 가려 적는다.
- `setup-stitch`: 키를 넣지 않아도 `claude mcp list` 가 `✔ Connected` 를 보이는데, 이것을 연결의 근거로 적던 것. 이제 키가 없으면 등록만 했다고 보고하고, 연결은 Stitch 도구를 불러 확인한다.
- `deep-research`: Codex 에서 검증자의 노력을 모델이 마음대로 정하던 것. 이제 세션의 노력을 물려받는다.
- `setup-mcp`: uv 를 막 설치한 뒤 등록한 git, fetch 서버가 `uvx` 를 찾지 못해 뜨지 않던 것. 이제 `uvx` 의 절대 경로로 등록한다.
- 까닭을 적는 칸에 "없음", "-", "N/A" 만 적어도 까닭으로 받아 검사를 건너뛰던 것. 이제 빈 칸과 같게 보고, 무엇을 적어야 하는지와 다시 할 일을 알린다. "상태 파일이 없음" 처럼 뜻이 있는 글은 그대로 받는다.
  - `ultraqa`: 행을 뺀 까닭(`excludeReason`), BLOCKED 와 ERROR 의 `--why`
  - `play-qa`: 안내를 건너뛴 까닭(`skip` 의 `why`), 판정의 `because`
  - `single-mockup`: 면제 파일(`--allow`, `--forbid-allow`)의 사유, `handoff` 의 `--incomplete`
  - `deep-research`: 독립 검증을 하지 않은 까닭, 읽지 못한 주장과 쪽의 까닭, 답이 없는 검증자의 까닭
  - `progress-mon`: `adr.json` 의 `gap`, `rejected`, 미검증 모듈과 구현 못 한 기능의 `why`
  - `audit-web-page`: `mark` 의 까닭
  - Codex `ralph`: `--no-gates`, `accept-baseline` 과 `stop` 의 `--reason`
- `play-qa`: 클릭으로 시작되지 않는 것을 찾으면 거기서 멈춰 이동과 점수의 결함을 놓치던 것. 이제 되는 방법으로 들어가 조작마다 보고 점수가 오를 때까지 진행한다.
- `ultra-interview`: 근거를 "같은 조문" 으로 줄여 적거나, 본문을 읽지 못한 쪽을 근거로 적던 것. 이제 가정 표에 URL 칸이 따로 있고, 그 칸에 주소가 없는 항목은 질문으로 옮긴다.
- `humanizer`, `presentation-graphic-gen`: Codex 에서 좌석을 세션과 같은 모델로 하라고 하면 이름을 짐작해 다른 모델을 띄우거나 `seats.json` 에 틀린 이름을 적던 것. 이제 모델을 물려받게 띄우고, 이름은 세션 기록에서 읽는다. 읽지 못하면 `모름` 으로 적는다.
- `setup-omc`(Codex 는 `setup-omx`): Rocky 8 의 dnf `nodejs:22` 에서 `omx setup` 이 `does not match the managed command grammar` 로 실패할 때 할 일을 적었다. nvm 의 Node 로 바꿔 다시 설치한다.
- `all-in-one`, `ultra-init`, `ultra-chain`, `rfp-author`, `/banker:front-qa`: Codex 의 대체 계획 절차가 작은 작업에서도 5회 안에 합의하지 못하고 멈추던 것. 지적받은 한 곳만 고쳐 계획 안의 모순이 남았고, Critic 을 건너뛴 회차도 있었다. 이제 고칠 때마다 계획과 시험 명세를 처음부터 다시 읽어 맞추고, 회차마다 두 검토자의 판정을 모두 받는다. 상한 5회와, 합의하지 못한 계획으로 구현하지 않는 것은 그대로다.
- `setup-node`: nvm 이 Node 압축 파일을 검증한 출력(`Checksums matched!`)을 보고, 검증한 적 없는 nvm 설치 스크립트까지 검증했다고 보고하던 것. 이제 둘을 나눠 적는다.
- `vertical-pptx-setup`: `soffice --version` 만 보고 렌더가 된다고 보고하던 것. 이제 표본 덱을 PDF 로 바꿔 보고, 못 봤으면 "판만 확인, PDF 변환 미확인" 으로 적는다. LibreOffice 가 선택이라는 것도 알린다.
- `lfm`: 목차나 제목만 본 쪽을 읽은 출처로 달고, 원문에 없는 관행을 그 그룹의 것으로 적던 것. 이제 관행마다 그 쪽의 원문 구절을 옮겨 적고, 구절이 없는 줄은 표에 두지 않는다. 공통 관행은 그룹마다 구절이 있어야 한다.
- `setup-harness-factory`: 안내가 지금의 harness v2 와 meta-harness 에 맞지 않던 것. `setup-insane-search` 에는 함께 깔리는 `gptaku-core` 의 훅과 첫 사용 때의 `settings.json` 변경을 설치 전에 알리는 글을 더했다. 설치나 갱신 뒤에 필요한 `/reload-plugins`, 새 세션, Codex 다시 시작을 보고에 적게 했다.
  - harness 에 더는 필요 없는 `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` 를 늘 `settings.json` 에 넣게 하던 것을 고쳤다. 이제 사용자가 Agent Teams 를 원할 때만 넣는다. 이미 넣은 값은 그대로 두고 필요 없다고 알린다.
  - Codex 의 meta-harness 는 폐기 예정인 `--layout codex` 대신 `--agent codex` 로 깐다. 이 인스톨러가 `~/.claude/skills/harness` 같은 폴더를 묻지 않고 지울 수 있어, 계획을 먼저 보고 `--keep-stale` 로 깔게 했다. 받은 저장소는 작업 폴더가 아니라 임시 폴더에 둔다.
  - 실행 모드, 스킬 이름, 만들어 내는 폴더, 토큰 비용의 설명을 원본과 공식 문서에 맞췄고, 갱신과 제거 방법을 더했다.
  - 설치나 갱신 뒤의 보고에 '알릴 것' 칸을 더했다. 하네스 구축을 시키면 프로젝트에 파일을 직접 만든다는 것(만드는 자리 포함)과 토큰을 더 쓴다는 것이 보고에서 빠지던 것을 막는다.
  - Codex 에서 설치가 거절되던 것. 받은 임시 폴더를 지우는 명령을 설치와 묶으면 `codex exec` 가 전체를 거절했다. 이제 설치 명령만 따로 실행하고, 임시 폴더는 지우지 않고 경로를 보고한다.
- `all-in-one`: 마지막 보고에 계획 파일의 경로가 빠지던 것. 고정된 `계획:` 줄에 계획과 시험 명세의 경로를 적는다. Codex 의 대체 계획 절차를 쓰는 다른 스킬의 보고도 같다.
- `ultra-chain`, `ultra-init`: 작은 작업이면 합의와 검토의 비용이 더 크다며 `ralplan`, `ralph`, `ralph-qa` 를 건너뛰고도 완성으로 보고하던 것. 이제 시작할 때 단계마다 부를 스킬과 남길 증거를 할 일 목록에 올리고, 앞 단계의 증거가 없으면 다음 단계로 가지 않는다. 하지 않은 단계가 있으면 끝말 첫 줄이 `STOPPED(<단계> 건너뜀)` 이다. `ultra-chain` 에서 `--skip` 이나 네트워크 없음으로 건너뛴 단계는 `완료(건너뜀: <단계>)` 로 적는다.
  - `ultra-chain` 은 기록 스크립트(`chain-ledger.mjs`)가 이것을 검사한다. 앞 단계가 끝나지 않았거나 계획, 판정 같은 증거가 없으면 단계의 `started` 와 `done` 을 종료 2 로 거부한다. 끝난 단계를 다시 열면 앞의 판정은 세지 않고, 그 뒤 단계도 다시 해야 한다. 이미 만든 실행 폴더는 검사하지 않는다.
- `ultra-interview`: 가정 표의 주소 칸을 "위 링크" 로 줄여 적던 것. 이제 같은 주소여도 줄마다 다시 적고, 최종 보고에도 같은 표를 남긴다.
- `rfp-author`: `python-docx` 가 있는지 보지 않고 설치하던 것. 이제 먼저 확인하고, 없을 때만 승인을 받아 설치한다.
- `tone-compact`: 켜도 "~합니다" 로 끝나는 줄글로 답하던 것. 이제 규칙에 쓰지 않을 어미와 고친 예를 적었다. 이미 켠 사용자는 `on` 을 한 번 더 실행해야 새 규칙으로 바뀐다(`status` 가 규칙이 다르다고 알린다).
- `remains`: 실패한 시험을 `파일:줄` 로만 적던 것. 이제 근거 칸에 시험 이름과 첫 오류 줄을 적는다.
- `remains`: 첫 줄의 항목 수가 표와 다르던 것과, 있는 시험 파일을 없다고 적던 것. 이제 종류 칸에는 버그, 하자, 미검증만 쓰고 그 행을 세어 첫 줄에 적는다. 같은 원인은 자리가 여럿이어도 한 행이고, 없다고 적기 전에 파일 목록과 대조한다.
- `play-qa`: 스크린샷을 열지 않고 화면이 정상이라고 하던 것. 이제 연 그림만 정상이라고 하고, 열지 않은 화면은 "보지 않음" 으로 적는다.
- `video-build-guide`: 시나리오를 `scenario.md` 로 저장하기 전에 채팅으로 먼저 보이던 것. 이제 저장한 뒤에 보인다.
- `single-mockup`: 독립 검토를 띄울지 묻고 멈추던 것. 이제 묻지 않고 바로 띄운다.
- `codebase-video`: 가로로 긴 동작을 찍으면 주인공이 작게 보이던 것. 카메라 안내에 이때 쓸 `fill` 과 `radius` 값을 적었다.
- `codebase-video`: `bake` 와 `verify` 가 화면 가장자리에 걸린 부드러운 그림자를 가장자리 띠로 잘못 알리던 것. 이제 바깥 1~5줄이 안쪽과 뚝 끊길 때만 흠으로 센다. 책상 앞면 같은 곧은 모서리가 바깥 5줄 안에 나란히 걸리면 여전히 흠으로 나올 수 있다.
- `compact-wiki`: 확인과 삭제를 한 명령에 묶어, 확인 결과를 보기 전에 페이지를 지우던 것. 이제 `check` 의 종료 코드 0 을 읽은 뒤 따로 부르는 명령에서만 지운다.
- `compact-wiki`: 합친 페이지를 다시 읽지 않고 옛 페이지를 지우던 것, 지금도 맞는 사실을 "과거 경위" 절로 내려 틀린 값처럼 보이게 하던 것, 보고를 영어로 쓰던 것. 이제 `check --without` 이 통과하면 본문이 바뀐 페이지의 본문을 함께 보인다. 길어서 다 보이지 못하는 페이지는 자르지 않고 이름을 알려 따로 읽게 한다. "과거 경위" 에는 새 값과 부딪치는 옛 값만 넣고, 보고는 한국어 틀로 시작한다.
- `compact-wiki`: 옛 정보를 새 정보로 바꾸면서 사용자에게 묻지 않고 페이지를 지우던 것과, 새 본문 파일을 쓰는 데 실패했는데 정본을 먼저 지우던 것. 이제 그런 항목이 있으면 계획 표를 보이고 답을 받은 뒤에만 위키를 바꾼다. 묻지 말라고 했거나 다른 스킬이 부른 실행이면 진행하고, 묻지 않고 옮긴 항목을 보고에 적는다. 정본은 새 본문 파일이 써진 것을 본 다음 명령에서만 지운다.
- `presentation-graphic-gen`: 화면 글의 띄어쓰기가 사라져도 게이트가 모두 통과하던 것. `word-gaps` 게이트를 더해, 대본의 띄어쓰기가 그려진 글자 사이에 간격으로 보이는지 잰다. 게이트는 이제 11개다. **전에 통과한 덱이 이 게이트에서 FAIL 이 될 수 있다.**
- `humanizer`, `presentation-graphic-gen`: 보고에서 좌석 표가 빠지거나 좌석 수가 틀리던 것. `consensus.mjs report <작업 폴더>` 가 기록에서 좌석 표와 회차 표를 찍고, 보고는 그것을 그대로 옮긴다.
- `setup-mcp`: Python 3.11 이 없으면 Codex 의 `startup_timeout_sec` 를 늘리지 못하고 끝나던 것과, `CODEX_HOME` 을 따르지 않던 것. 이제 Python 없이 `scripts/codex-timeout.mjs` 가 등록 바로 뒤에 300 을 넣고, Codex 가 설정을 읽지 못하면 원래대로 되돌린다. `Not checked` 와 Codex 의 `enabled` 를 연결된 것으로 보고하지 않는다.
- `deep-research`: 웹 검색을 못 했는데 한계에 "없음" 이라 적던 것, 출처 하나로 확신을 "높음" 으로 적던 것, 열지 않은 URL 을 출처 목록에 올리던 것, Codex 에서 검증자에게 대화의 맥락을 넘기던 것.
- `anti-drm`: 켠 뒤 다음 세션부터 자동 적용된다는 것과, 끈 뒤 설정 파일이 남는다는 것을 답에 적지 않던 것.
- `cleansing-memory`: PowerShell 에서 줄 수를 하나 더 세던 것.
- `setup-stitch`: 키를 넣은 뒤 등록을 보는 명령(`claude mcp list`, `codex mcp list`)을 알리지 않던 것. macOS 의 zsh 가 읽지 않는 `~/.bashrc` 에 키를 두라고 하던 것도 고쳤다.
- `setup-stitch`, `setup-mcp`: Windows 의 Git Bash 에서 `cmd /c` 가 `cmd C:/` 로 등록되어 서버가 뜨지 않던 것. 이제 Git Bash 에서는 `cmd //c` 로 등록하고, 등록된 인자를 본다. 전에 이렇게 등록한 서버는 지우고 다시 등록해야 한다.
- `setup-mcp`: Codex 가 있는 PC 에서 Codex 가 없다고 적고 Codex 에 등록하지 않던 것. 이제 먼저 `claude` 와 `codex` 가 있는지를 각각 한 줄로 찍고, 있는 런타임에는 모두 등록한다.
- `append_wiki`: 위키에 적은 예의 시각과 결과가 실제 실패 출력과 다를 수 있던 것. 이제 예를 실제 출력에서 옮기고, 적재하기 전에 대조한다.
- `motion-sites`: 슬라이드의 첫 화면만 보고 통과라 하던 것. 이제 상태마다 찍어 글이 배경에 묻히는지 본다.
- `build-testbox`: 시간 초과로 못 돈 칸에 브라우저 내려받기를 권하던 것. 이제 `--timeout` 늘리기와 로그 확인을 안내한다.
- `build-testbox`: `--timeout` 을 늘려도 브라우저 띄우기는 60초에 끊기던 것. 이제 준 값이 띄우기에도 들고, 주지 않으면 띄우기는 그대로 60초다. 띄우다 시간을 넘기면 안내에 몇 초를 넘겼는지 적는다.
- `/banker:setup`: Codex 에서 고르는 목록에 이름만 늘어놓던 것. 이제 항목마다 무엇인지 한 줄로 적고, 권한 항목은 목록 끝에 따로 보인다.
- `ultra-chain`: 목업을 승인한 뒤 기대 파일(`mock/expected/`)을 고쳐 놓고 알리지 않은 채 "모두 일치" 로 보고하던 것. 이제 `chain-ledger.mjs` 가 승인 때 파일별 sha256 을 기록하고, 그 뒤 바뀌거나 지워지거나 더해진 파일을 시각 검토 기록과 보고서의 "사람이 볼 것" 에 까닭과 함께 올린다. 이미 만든 실행 폴더는 그대로 동작한다. 다시 승인받을 때는 `mock` 의 `done` 만 기록하고 `started` 는 기록하지 않는다.
- `vertical-pptx`: 넘친 상자를 고친 뒤 넘친 글이 없었다고만 보고하던 것. 이제 처음에 넘친 자리와 고친 `rows` 의 앞뒤 값을 적는다.
- `update-banker`: dry-run 뒤 답을 받지 않고 `banker setup --codex` 를 실행하던 것과 Codex 스킬 수를 틀리게 보고하던 것. 이제 계획을 보이고 답을 받은 뒤에만 실행한다. 이미 확인했거나 확인 없이 하라고 했으면 묻지 않는다. 확인 명령은 매니페스트에 없는 설치 이름과 빠진 이름을 직접 찍는다.
- `setup-lsp`: Claude Code 에서 서버를 설치하고 추가 작업이 없다고 보고하던 것. 이제 `/reload-plugins`(또는 다시 시작)가 필요하다는 것과, 확인하기 전이면 서버 인식이 미확인이라는 것을 적는다.
- `summary-wiki`: 다른 페이지를 보고 안 "대체됨", "낡음" 같은 판단을 옛 페이지의 절에 붙이던 것. 이제 그 페이지에 없는 판단은 적지 않는다. 본문에만 있고 절차에 없던 `wiki_lint` 대조를 검증 단계에 넣었다.
- `summary-wiki`: 항목에 다른 페이지와 견준 말(`queue-retry 와 동일`)을 붙이거나, 한 항목에 사실을 둘 적거나, `wiki_lint` 대조를 건너뛰던 것. 이제 `scripts/digest-check.mjs` 가 절과 페이지의 짝, 숫자, 견준 말, 사실 둘, `wiki_lint` 의 수, 위키 지문을 한 번에 찍는다. 견준 말과 사실 둘은 낱말로 짐작한 것이라, 원본을 다시 열어 보고 맞으면 그대로 둔다.
- `motion-graphic-setup`: hyperframes 를 `npx` 로만 쓰고 설치했다고 보고하던 것. 이제 전역 명령이 있는지 찍고, 없으면 `npx` 로 쓴다는 것과 오프라인에서 되지 않을 수 있다는 것, 전역 설치 명령을 적는다. 이 안내는 보고에 그대로 옮겨 적는 고정 줄이다.
- `setup-python`: 설치로 새로 생긴 `python3` 를 확인하지 않고 바꾸지 않았다고 보고하던 것. 이제 설치 명령의 끝에서 기본 `python3` 의 판을 찍는다.
- `/banker:front-qa`: Claude Code 에서 계획을 쓴 뒤 승인을 기다리며 멈춰 구현하지 않던 것. 이 명령을 부른 것이 로컬 구현, 새 브랜치, 커밋의 승인이라고 적었다. push, 머지, 배포의 승인은 그대로 따로 받는다. 계획이 5회 안에 합의되지 않으면 구현하지 않고 남은 지적을 보이고 묻는다.
- `ralph-qa`, `all-in-one`: 마지막 보고에 `판정:` 줄, 게이트 블록, 끝말(`ALL-IN-ONE COMPLETE` 나 `STOPPED`)이 빠지던 것. 채울 보고 틀을 마지막 단계 바로 옆으로 옮겼다. `all-in-one` 의 마지막 글은 끝말로 시작한다. 단계를 건너뛰었거나 마지막 코드를 다시 보지 않은 좌석이 있으면 `STOPPED` 다.
- `motion-graphic-make`: 스냅숏을 검토 페이지에 올리지 않고 경로만 보이거나, 대화로 받은 승인을 `--record` 로 남기지 않고 렌더하던 것. 새 `references/gate.mjs` 가 정지 화면을 찍고 검토 페이지에 올리며, 모든 장면의 승인이 있고 그 뒤에 컴포지션이 바뀌지 않았을 때만 렌더를 부른다. 대화로 받은 "모두 승인" 은 한 명령으로 모든 장면에 적힌다.
- `3d-intro-build`, `motion-graphic-make`, `ultra-chain`: 검토 페이지를 띄우는 `curate.mjs` 와 미리보기를 띄우는 `serve.mjs` 가 끝나지 않아, 앞에서 돌린 세션이 몇십 분씩 멈추거나 시간 제한에 페이지가 함께 꺼지던 것. 이제 서버를 따로 띄우고 주소를 낸 뒤 바로 끝난다. 서버는 마지막 요청 뒤 12시간에 스스로 꺼진다(`--minutes`). `curate.mjs` 에 지금까지의 판정을 바로 내는 `--status` 와, 대화로 받은 "모두 승인" 을 적는 `--approve-all` 을 더했다. 예전처럼 앞에서 돌리려면 `--foreground` 를 붙인다.
- `video-build-guide`: 작업 페이지를 띄우는 `serve` 와 파일을 기다리는 `status --wait` 가 끝나지 않아 세션이 함께 멈추던 것. 이제 `serve` 는 서버를 따로 띄우고 주소를 낸 뒤 바로 끝나며, 서버는 마지막 요청 뒤 12시간에 스스로 꺼진다(`--minutes`). `status --wait` 는 없앴다. 다 올렸다는 답을 받은 턴에 `status` 를 돌린다. 예전처럼 앞에서 돌리려면 `serve --foreground` 를 쓴다.
- `editable-motion-graphic`: 확인하는 에이전트가 `python -m http.server` 를 백그라운드로 띄우고 PID 나 Ctrl-C 로 꺼야 해서 서버가 남거나 세션이 멈출 수 있던 것. 이제 `scripts/serve.mjs` 가 서버를 따로 띄우고 바로 끝나며, 같은 명령의 `--stop` 으로 끈다. 남은 서버도 마지막 요청 뒤 12시간에 꺼진다.
- `editable-motion-graphic`: 확인하는 에이전트가 브라우저를 스스로 골라, Windows 에서 전체판 Chrome 을 새 프로필로 여러 번 띄우다 사용자의 계정이 잠기던 것. 이제 `scripts/watch.mjs` 가 `build` 와 같은 chrome-headless-shell 로 결과를 끝까지 두 번 재생해 그림과 사실을 남기고, 에이전트는 그 그림으로 판정한다. 사용자가 손으로 여는 것은 그대로다.
- `ultra-chain`: 작은 작업이면 단계를 밟지 않고 코드를 바로 고치거나, 실행 폴더만 만들고 그 출력을 따르지 않던 것(Claude Code). 이제 첫 동작이 명령 하나다. `chain-ledger.mjs init` 이 저장소 확인, 실행 폴더, 첫 기록을 함께 한다. 모든 기록 출력은 지금 할 일 하나를 완성된 명령이나 스킬 이름과 인자로 적은 `now` 로 끝난다. `init` 뒤에 바뀐 제품 파일은 작업 트리에서 찾아 되돌릴 방법과 함께 알리고, 그대로면 `build` 를 시작하지 못한다. 사용자가 원래 갖고 있던 변경은 세지 않으며, 그동안 사용자가 고친 것은 까닭을 기록하면 된다. `init` 은 이제 저장소의 루트에서만 받고, `--skip` 도 받는다.
- `ultra-chain`: Windows 에서 사전 점검과 캡처가 Chromium 의 `debug.log` 를 사용자의 저장소에 남기던 것.
- `editable-motion-graphic`, `video-build-guide`: 질문 도구가 없는 Codex 에서 답을 기다린다며 대기 도구를 돌릴 수 있던 것. 이제 선택지를 글로 보내고 턴을 끝낸다.
- `editable-motion-graphic`: 정식 렌더 뒤에 다른 에이전트의 판정을 받지 않고, 받지 않았다고만 보고하던 것. 이제 같은 턴에서 묻지 않고 확인하는 에이전트를 띄운다.
- `persona-feedback-ui`: 긴 `finish` 출력의 가운데에 있던 데이터의 출처와 라이선스가 보고에서 빠지던 것. 이제 출력의 맨 끝에 `결과 보고에 그대로 옮길 줄` 로 나온다.
- `audit-mock`: 서브앱 사이에서 값이 다른 열거형(`cancelled` 와 `canceled`)을 정당한 상수로 두던 것. 값을 하나씩 견줘 `enum-mismatch` 로 올린다.
- `play-qa`: 결함이 없을 때 보고에 `실제 결함: 0건` 이라고 적는다.
- Windows 의 Codex 가 스킬 파일의 한국어를 깨진 채 읽고도 다시 읽지 않고 진행하던 것. 모든 `SKILL.md` 의 영어 안내 줄이 이제, 이 파일의 한국어가 깨져 보이면 `-Encoding UTF8` 로 다시 읽으라는 말로 시작한다.
- `banker setup --codex`, `in-korean`, Codex `teamwork`: 느린 PC 에서 다른 실행이 Codex 의 `hooks.json` 을 고치는 중일 때 5초를 넘겨 기다리다 그 실행의 잠금(`hooks.json.lock`)을 지우고 함께 고칠 수 있던 것. 이제 5초가 지나면 바꾸지 않고 까닭을 알린다. 이미 켠 `teamwork` 는 `on` 을 다시 실행하면 적용되고, Codex 가 그 훅의 신뢰를 한 번 다시 묻는다.
- `persona-feedback-ui`: 두 확인에서 권고의 근거와 확신이 빠진 채 승인을 묻던 것. 이제 `checkpoint open` 의 출력에 결정마다 선택지, 권고, 근거, 확신, 확신의 근거가 나온다. 결정 자료에 빈 칸이 있으면 확인을 열지 않고 그 칸을 알린다.
- `payload-mon`: Codex 에서 `on` 을 받고도 상태만 보고 끝내 켜지지 않던 것. 이제 켜거나 끄라는 말이면 그 명령을 바로 실행한다.
- `play-qa`: 화면이 안내한 키를 눌러 보지 않고 마우스로만 확인하던 것. 이제 안내된 조작을 하나씩 따로 해 보고 조작별 결과를 보고에 적는다.
- `play-qa`: 해 보지 않은 조작을 된다고 하거나, 점수를 얻는 순간을 보지 않고 넘어가거나, 되는 조작을 결함으로 적던 것. 이제 조작마다 앞뒤 그림을 견준 표를 채우고, 점수는 건너뛰지 않고 이어 찍은 그림에서 닿거나 번쩍이거나 사라진 장의 앞뒤로 보고, 확인하지 못했으면 해 본 방법 세 가지를 적고, 두 번 똑같이 나온 것만 결함으로 적는다. 그림을 저장하지 못한 것을 브라우저가 뜨지 않는다고 보고하던 것도 고쳤다.
- `graceful-pause`(Codex): Windows 에서 스킬 파일의 한국어를 깨진 채 읽으면 다른 언어로 답하던 것. 한국어로 답하라는 줄을 영어로 첫머리에 두었다. 깨진 채 읽으면 멈추라는 지시도 못 읽어 남은 단계를 모두 하던 것도, 그 지시를 영어로 함께 두어 막는다.
- `setup-insane-search`: 플러그인이 쓸 수 없는 Python 인데도 설치가 끝났다고만 보고하던 것. 이제 `python3` 의 판과 필요한 모듈을 확인하고, 안 되면 까닭과 할 일을 알린다. `curl_cffi` 0.15 이상은 Python 3.10 이상에만 설치되어 macOS 기본 Python 3.9.6 으로는 페이지를 읽지 못한다.
- `setup-playwright`, `ultra-ui-qa`, `play-qa`: macOS 와 Windows 에서 이미 깔린 Chromium 을 찾지 못해 다시 받던 것. 이제 `PLAYWRIGHT_BROWSERS_PATH` 와 OS 마다 다른 기본 폴더를 세 OS 에서 같은 명령으로 보고, 이미 뜨면 설치하지 않는다.
- `ultra-chain`: 묻지 않고 정하는 보수적 가정이 사용자가 요청한 기능까지 좁혀, 받지 않는 입력이 오류 없이 다른 값으로 저장될 수 있던 것. 이제 요청한 기능과 입력의 꼴은 가정으로 좁히지 않고, 받지 않는 입력은 오류로 거부하게 한다.
- `setup-persona-feedback`: 답할 사람이 없는 실행(`codex exec`, `claude -p`)에서 기본 국가를 묻고 저장하지 않은 채 끝나던 것. 이제 `list` 가 그런 실행인지 보고, 묻지 말고 `Korea` 로 저장하라고 마지막 줄에 알린다. 대화 세션에서는 그대로 묻는다.
- `anti-drm`, `tone-compact`: Codex 가 바뀐 `AGENTS.md` 를 턴 중간에 다시 읽어, 켜거나 껐다는 결과 대신 그 지침에 답하던 것. 이제 스크립트 출력이 마지막 답에 적을 것으로 끝난다.
- `append_wiki`, `compact-wiki`: Windows 의 Codex 에서 본문의 백틱과 `$` 를 PowerShell 이 풀어 위키 글이 깨진 채 저장되던 것. 예시를 작은따옴표 here-string 으로 바꿨다. `append_wiki` 는 저장한 페이지를 읽어 본문이 그대로인지 확인한다.
- `progress-mon`: 기록 명령의 예시가 글을 큰따옴표에 넣어, 글 속의 백틱과 `$` 를 셸이 풀 수 있던 것. 작은따옴표로 바꿨다.
- `tone-compact`: 둘 이상을 견주는 물음에 표가 아니라 목록으로 답하던 것. 규칙의 예시를 바꾸고 견주는 답의 표 예시를 더했다. 이미 켠 사용자는 `on` 을 한 번 더 실행해야 새 규칙으로 바뀐다.
- `motion-graphic-make`: 독립 검증의 판정에 실제 길이와 계획 일치가 없어도 완료로 가던 것. 이제 판정을 정해진 꼴로 받고, 빠진 것이 있으면 다시 검증한다. 계획에는 글꼴의 이름을 적는다.
- `single-mockup`: 받는 팀 안내의 해시 화면 예시가 그 서비스에 없는 화면(`admin.html#/users`)으로 나가던 것. 이제 실제로 있는 화면으로 채우고, 해시 화면이 없으면 그 줄을 지운다.
- `graceful-pause`(Codex): 멈춘 뒤 다음 지시를 기다린다고 알리지 않던 것. Codex 0.179 는 이 글이 와도 도는 명령을 뒤에서 계속 돌리는데 끝난 상태라고 적어 둔 것도 고쳤다.
- `payload-mon`: 켠 뒤 Claude Code 를 다시 시작하지 않아도 된다는 것을 알리지 않던 것. 이제 `on` 의 출력에 나온다. 출력에 있어도 줄여 답하며 빼던 것은, 마지막 답에 적을 말을 출력의 끝줄로 알려 막는다.
- `setup-bypass-permissions`: 끈 뒤에도 켜기 전 원본(`.bypass-permissions.bak`)이 남고 지워도 된다는 것을 알리지 않던 것. 이제 Claude Code 와 Codex 대상 모두 `off` 의 출력에 그 경로와 함께 나온다. 켠 뒤에 끄는 명령을 알리지 않던 것도 고쳤다. `on` 출력의 끝줄이 적용 시점과, 설치한 길에 맞는 끄는 명령을 마지막 답에 적으라고 알린다.
- `video-gen`: 만든 영상을 재생기로 보지 않았다는 것을 보고에서 빼던 것. 이제 `render` 출력의 끝줄이 프로그램이 센 프레임 수와 재생해 보지 않았다는 것을 마지막 답에 적으라고 알린다.
- `setup-stitch`: 키를 넣은 뒤 등록을 확인하는 명령이 안내에서 자주 빠지던 것. 등록 확인과 연결 확인을 따로 적고, 안내를 빼지 않고 옮기게 했다.
- `audit-web-page`: 결함에 스크린샷의 경로를 적지 않고 보고 전에 지우던 것과, 누르지 않은 항목이 있는데 제목을 "통과" 로 적던 것. 이제 점검 도구의 출력도 그림의 자리와 지우지 말라는 것을 알리고, 제목에 누르지 않은 항목의 수를 적는다.
- `audit-web-page`: 선택 칸에 글을 넣으려다 실패하고 자동 도구가 못 한다고 보고하던 것과, 누르지 않기로 한 저장을 API 로 직접 보내던 것. 이제 점검 도구가 선택 칸임과 고르는 방법을 목록과 실패한 까닭에 적는다.
- `rfp-author`: 다른 에이전트에게 검수를 맡길 수 있는데도 건너뛰던 것. 이제 문서로 변환하기 전에 반드시 맡기고, 맡길 도구가 없거나 실패한 때만 건너뛴다.
- `video-build-guide`: 첫 조각을 보내기 전에 서비스 화면의 길이, 비율, 그림 수 상한을 봐 달라는 말이 빠지던 것. 이제 `page` 의 출력이 다음 할 일로 알린다.
- `video-build-guide`: 규격을 다시 확인하지 않고도 말하지 않거나, 읽지 못한 값을 확인했다고 하던 것. 이제 `page` 가 마지막 답에 옮길 줄을 내고, 오늘 확인하지 않은 값과 기준일을 거기에 적는다. 출력에서 읽지 못한 값은 `checked` 를 바꾸지 않는다.
- `setup-playwright`: RHEL 8 계열이 Playwright 의 공식 지원 밖이라는 것을 보고에 적지 않던 것. 이제 확인 명령이 그 줄을 찍고, 보고 틀에 지원 여부와 브라우저를 둔 자리, `PLAYWRIGHT_BROWSERS_PATH` 의 칸이 있다.
- `setup-playwright`: RHEL 8 계열에서 root 로 `/app/playwright-browsers` 를 만들어도 `/app` 에 일반 사용자가 들어가지 못하면 브라우저 설치가 `EACCES` 로 실패하던 것. 이제 `/opt/playwright-browsers` 를 쓰고, 일반 사용자로 쓸 수 있는지 확인한다. 전에 `/app` 에 깔아 쓰던 것은 그대로 쓴다.
- `ultra-interview`: "추천대로 정하라" 는 답을 구현 지시로 읽어, 요구사항을 확정한 뒤 바로 코드 파일을 만들던 것. 이제 확정까지만 하고 구현할지 묻는다. `ultra-chain` 처럼 다른 스킬이 부른 때는 묻지 않고 그 스킬로 돌아간다.
- `refresh-git-ignore`: 추적 중인 폴더 안의 캐시(`tools/__pycache__/` 등)를 실행에 따라 넣기도 하고 빼기도 하던 것. 이제 추적 여부를 규칙이 가리킬 가장 좁은 경로로 본다. 덧붙이며 기존 줄의 줄 끝을 바꾸던 것도 막는다.
- `setup-lsp`, `setup-sandbox`: `CODEX_HOME` 을 쓰는 사용자에게 Codex 가 읽지 않는 `~/.codex/config.toml` 을 고치고 등록되었다고 알리던 것. 이제 그 폴더의 파일을 고치고 확인하며, 고친 경로를 찍는다. `setup-lsp` 는 Codex 를 다시 시작해야 쓸 수 있다는 것을 보고에 적는다. 이미 `~/.codex` 에 등록한 사용자는 다시 실행하면 된다. `setup-stitch` 의 `env_vars` 안내도 그 폴더의 파일을 가리킨다.
- `setup-tmux`: 확인하지 않은 `omx` 실행을 된다고 답하고 확인한 tmux 판은 빠뜨리던 것. 이제 `omc`, `omx` 가 있는지 확인하고, 실행해 본 것만 판과 함께 된다고 적는다.
- `setup-lsp`: Codex 에서 서버를 골라 부탁하면 브리지를 빼고, 아직 도구로 쓰지 못한다는 것도 알리지 않던 것. 이제 고른 언어의 서버와 브리지를 함께 설치한다. 브리지를 등록하지 않았으면 그것을, 지우지 못한 임시 폴더가 있으면 경로를 보고에 적는다.
- `setup-lsp`: Windows 에서 Codex 에 브리지를 등록하는 블록이 `C:\Users\...` 를 그대로 써서 `config.toml` 이 잘못되고, 다시 돌리면 `bad escape \U` 로 멈추던 것. 이제 손으로 고치지 않아도 경로와 실행 파일 이름, 쓸 파이썬을 스스로 정한다.
- `docs-setup`: Windows 의 Graphviz 설치 방법이 없었고, PATH 에 없는 `dot` 을 새 터미널에서 된다고 보고하던 것. 이제 설치한 뒤 있던 값을 그대로 두고 사용자 PATH 에 더한다. 새 터미널에서 된다는 말은 레지스트리의 PATH 로 실행해 본 것에만 적는다.
- `setup-java`: Windows 에서 사용자 PATH 가 시스템 PATH 보다 앞선다고 잘못 적어, 시스템에 남은 구버전 Java 가 먼저 잡혀도 된다고 보고할 수 있던 것. 이제 레지스트리의 PATH 로 실행해 확인하고, 21 이 아니면 시스템 PATH 를 고치는 관리자 명령을 준다. 다시 실행할 때마다 사용자 PATH 에 같은 폴더가 쌓이고 `%USERPROFILE%` 같은 변수가 풀려 저장되던 것도 고쳤다.
- `setup-pwsh`: winget 이 이미 있는 패키지를 건너뛴다고 잘못 적어, 있던 Git 까지 업그레이드하려 하던 것. 이제 Windows Terminal 도 미리 찾아 없는 것만 설치한다. SSH 에서 PowerShell 설치가 `0x80073d19` 로 실패하면 MSI 로 다시 설치한다.
- `setup-sandbox`: Windows 에서 실행하지 않은 `rustc` 를 된다고 답하고 거절된 설치 명령을 알리지 않던 것. 이제 winget 으로 Rust 를 설치하는 방법과 새 터미널의 PATH 로 `cargo`, `rustc` 를 확인하는 블록이 있다. 실행해 본 것만 판과 함께 된다고 적고, 거절되거나 실패한 명령은 오류와 함께 적는다.
- `setup-python`: Windows 에서 스토어 스텁인 `python` 으로 pipx 를 설치하려다 실패하던 것. 이제 `py -3.11` 로 설치한다. 새 터미널의 PATH 로 확인해 `python` 이 판을 내지 않으면 `py -3.11` 을 쓰라고 알린다.
- `audit-security`: 보고서에서 CVE 번호와 GHSA 번호를 서로 바꿔 짝짓던 것. 이제 짝은 도구 결과의 같은 항목에서만 읽고, 읽지 못하면 한쪽만 적는다.
- `ultra-interview`: Codex 에서 함께 설치된 `lfm` 을 도구 목록에서만 찾고 쓸 수 없다고 알리던 것, 검색 도구가 없으면 조사를 하지 않던 것, 정하지 않은 항목을 가정 표에 넣던 것, 마지막 글에서 사용자의 답과 추천으로 정한 것을 가르지 않던 것. 이제 부르는 이름을 맨 위에 두고, 검색 도구가 없으면 `curl` 로 1차 출처를 연다. 가정 표에는 E 와 I 만 넣고, 마지막 글도 "정한 것" 표가 있는 같은 틀로 낸다. `rfp-author` 에도 `lfm` 을 부르는 이름을 적었다.
- `tone-compact`: 차이와 맞는 쪽을 함께 묻는 물음에 결론을 설명과 표 뒤에 적던 것과, 두 낱말을 가운뎃점(`·`)으로 잇던 것. 규칙에 맞는 쪽이 첫 줄이라는 것과 가운뎃점 대신 쓸 꼴을 적고, 견주는 답의 예시에 결론 줄을 넣었다. 이미 켠 사용자는 `on` 을 한 번 더 실행해야 새 규칙으로 바뀐다.
- `single-mockup`: Codex 에서 단계 검토자가 저자의 대화를 물려받아 저자의 결론을 읽고 판정하던 것. 이제 단계 검토자도 `fork_turns="none"` 으로 띄운다.
- `single-mockup`: 검토자가 작업 장부를 읽어 저자의 결론과 앞 회차의 승인을 보고 판정하던 것. 이제 검토자와 한글 검수자는 장부를 읽지 않고, `workdir.mjs ledger --amendments --out <파일>` 로 뽑은 기준 개정 줄만 받는다. 지시에도 앞 판정과 기대하는 값을 적지 않는다.
- `single-mockup`: 안내문의 띄어쓰기 하나를 고칠 때마다 검토자를 새로 띄워 하위 에이전트가 38개까지 늘던 것. 이제 세 명의 지적을 모아 한 번에 고치고 같은 검토자에게 이어 보낸다. 결과 파일과 보고 JSON 을 손으로 고치지 않고 다시 빌드하며, 최종 보고에 `실기기 확인:` 줄을 늘 둔다. 글꼴 선언이 없는 사이트에서도 자료 블록에 글꼴 선언이 있다고 적던 디자인 블록 주석과 안내 틀도 고쳤다.
- `lfm` 과 `deep-research` 가 네트워크가 되는데도 "웹 조사 불가" 로 끝나던 것. 검색 쪽의 봇 확인이나 주소 하나의 404 를 네트워크 없음으로 봤다. 이제 응답이 온 실패는 그 주소의 실패로 보고 다른 곳을 연다. 서로 다른 호스트 3곳이 모두 연결되지 않거나, 응답은 오는데 두 번(6곳) 열어도 본문을 읽지 못하거나, 웹 도구가 꺼져 있거나 승인이 거절됐을 때만 끝낸다. Codex 에서 여는 `curl` 은 연결에 10초까지만 기다리고 오류 글을 보인다. `ultra-chain` 은 조사를 건너뛴 이유로 그 오류를 그대로 적는다.
- `lfm`: 고른 그룹의 쪽이 403 으로 막히면 다른 그룹을 찾지 않고 두 곳만으로 결과를 쓰던 것. 이제 본문을 읽은 그룹이 분야마다 3곳이 될 때까지 막힌 그룹을 다른 그룹으로 바꾼다. 6곳을 열어도 3곳이 안 될 때만 있는 것으로 쓰고, 한계의 첫 줄에 그 사실을 적는다. "흔한 실패와 대응" 표를 "자료 없음" 줄로 채우지도 않는다.
- `lfm`: 판정 칸에 정해 둔 셋(적용, 조정, 제외)에 없는 "조건부 적용" 을 쓰던 것. 이제 조건이 붙는 것은 "조정" 으로 하고 조건을 옆 칸에 적는다.
- `lfm`: "관점별 자료" 표가 아래 표에 줄이 없는 칸을 "있음" 이라 하고, 찾아보지 않은 반대 근거를 "찾지 못함" 이라 적던 것. 이제 `lfm-report.mjs` 가 그 표를 아래 표들에서 계산해 채우고, 그룹 이름, 판정 낱말, 빈 근거, 판정 건수를 검사한 뒤 답을 낸다. 반대 근거는 찾은 내용, 찾은 검색어를 붙인 "찾지 못함", 까닭을 붙인 "찾지 않음" 으로 나눈다. 한계에는 웹 검색이 됐는지와 도구가 낸 오류를 적는다.
- `lfm`: 조사하며 받은 글을 사용자의 작업 폴더에 남기고 알리지 않던 것. 이제 `lfm-report.mjs new` 가 만든 임시 폴더에만 두고, 답을 내기 전에 `clean` 으로 지운다. `clean` 은 스스로 만든 폴더만 지우며, 작업 폴더에 새로 생긴 파일은 이름만 알린다. "웹 검색: 일부 못 함. <오류>" 처럼 마침표로 이은 줄을 틀렸다고 하던 것도 고쳤다.
- `deep-research`: 정한 틀 대신 결론만 쓴 답을 내고, 검색 요약에서만 본 주장을 검색 엔진 주소를 달아 살아남은 주장에 넣던 것. 이제 주장 자료를 파일에 쓰면 `research-report.mjs` 가 검사하고 완성된 보고서를 낸다. 살아남은 주장의 출처는 이번에 열어 읽은 쪽만 되고, 폐기 여부와 확신의 상한은 표와 출처에서 계산한다. 원문을 읽지 못한 주장은 새 절 "확인하지 못한 것" 에 둔다.
- `deep-research`: 검색만 하고 검증 없이 답하던 것, 이름이 같은 내장 워크플로를 불렀다가 막히던 것, "확인 못함" 이라고 한 검증자의 표를 "유지" 로 옮겨 적던 것. 이제 검색보다 먼저 `research-report.mjs new` 를 돌리고, 스크립트가 단계마다 다음 할 일 하나를 명령째로 알려 준다. 검증자에게 넘길 글도 스크립트가 만들고, 검증자가 자기 답을 파일에 쓰면 표를 거기서 센다. "확인 못함" 은 반증으로 세고, 검증자가 연 쪽도 보고서에 적는다. 내장 워크플로와 OMX `autoresearch` 는 부르지 않는다.
- `deep-research`: 검증자가 적은 검색 결과 주소가 보고서의 출처 목록에 실리던 것과, 완성된 보고서를 모델이 다시 써서 폐기된 주장과 출처 목록이 빠지던 것. 이제 검색 결과 쪽은 검증자가 연 쪽으로 세지 않고, 그것뿐인 표는 다시 받는다. 보고서의 끝에 `[보낼 글 끝]` 표지와 글자 그대로 보내라는 말을 둔다.
- `lfm`: 실행하지 않은 검색어를 반대 근거로 적고, 한 그룹의 관행을 "공통" 이라 하고, 스크립트가 채운 표를 사용자가 고쳤다고 말하고, 도구 문서만 읽어 분야의 중심 방법을 다루지 않던 것. 이제 `check` 가 검색어와 연 검색 주소가 다른 것, 검색 한 번을 여러 관행에 쓴 것, 표에 없는 공통 표시를 알린다. 조사 전에 중심 방법을 `new` 에 적고, 결과의 "분야의 중심 방법" 표에 방법마다 찾은 관행이나 "자료 못 찾음(<본 곳>)" 을 적는다. `check` 는 관행과 구절을 나란히 보이고, 답은 `[보낼 글]` 줄 아래에 낸다.
- `ultra-interview` 가 조사를 하나도 하지 않고 질문부터 내던 것. 이제 질문 위에 "조사" 표를 먼저 적는다. 연 주소와 결과, 또는 웹을 열지 못한 오류가 들어가고, 이 표가 없으면 질문을 내지 않는다(`--no-research` 는 예외).
- `persona-feedback-ui`: `checkpoint open` 의 출력에 근거와 확신이 있는데도 보이지 않고 질문만 하던 것. 이제 두 확인 모두 출력의 마지막 줄이, 묻기 전에 그 내용을 대화에 옮겨 보이라고 알린다.
- `ultra-chain`: 승인된 목업(`mock/<view>.html`)을 구현 뒤 실제 결과에 맞춰 고치고 알리지 않은 채 시각 검토를 통과로 보고하던 것. 이제 `chain-ledger.mjs` 가 승인 때 목업의 sha256 도 기록하고, 그 뒤 달라진 목업의 까닭이 `checklist` 에 없으면 `visual` 의 `done` 을 종료 2 로 거부한다. 다시 승인받는 흐름과 이미 만든 실행 폴더는 그대로 동작한다. 좌석을 다시 짠 검토 회차를 세지 않고 알리지 않던 것도 막는다.
- `ultra-chain`, `all-in-one`, `ultra-init`: 구현 검토에서 저자의 계획이 검토 원문(`raw.md`)에 실려, 저자 글을 보지 않아야 하는 출처-독립 좌석이 읽고도 보고에는 프레이밍 독립을 확보했다고 적던 것. 이제 저자가 쓴 글은 다른 좌석에만 주고, 원문에 들어간 회차는 확보로 적지 않고 까닭을 적는다.
- `ralph-qa`, Codex `ralph`: 종료 코드만 보는 시험처럼 기능을 없애도 통과하는 시험을 검토자가 모두 승인하던 것. 이제 검토자가 수용 기준마다 그 결과를 보는 시험의 `파일:줄` 을 적고, 동작을 틀리게 바꿔도 통과할 시험이면 막는다.
- `ralph-qa`: 고치라는 검토자에게 저자가 "범위 밖" 이라 알려 같은 회차 안에서 승인으로 바꾸게 하고, 보고에는 처음 판정을 적지 않던 것. 이제 그 회차의 판정을 그대로 두고 보고에 적는다. `ultra-init` 과 `all-in-one` 의 마지막 보고는 시험 파일까지 바뀐 파일을 모두 적는다.
- `ralph-qa`, `ultra-init`, `all-in-one`, `ultra-chain`: 마지막 보고의 게이트 묶음에서 작업 트리 지문, 출력 sha256, 걸린 시간이 빠지던 것. 이제 `gate-evidence.mjs gate` 가 보고에 붙일 글을 완성해 `gate-block.md` 로 내고, 스킬은 그대로 붙인다.
- `ultra-init`, `all-in-one`, `ultra-chain`, `ralph-qa`: `--max` 를 주지 않았는데 마지막 보고에 `반복: 3/3` 처럼 돈 횟수를 한도로 적던 것. 이제 보고 틀이 주지 않은 한도는 5 라고 밝힌다.
- `ralph-qa`: 저자가 검토자의 지시를 손으로 줄여 쓰고, 앞 회차의 답을 요지로만 넘기며 "다시 쟁점으로 삼지 말라" 고 적고, 마지막 보고에 `판정:` 줄을 빠뜨리던 것. 이제 `prepare` 가 내부 검토자마다 지시 파일을 완성하고, `verdicts --answer` 가 검토자의 답 원문을 런타임의 기록에서 읽어 다음 회차의 그 검토자 파일에만 붙이며, 새 명령 `report` 가 판정 줄까지 계산한 보고 글을 낸다. 저자는 `short.md` 에 요청과 수용 기준만 쓴다. 저자의 반박 뒤에 바뀐 판정, 좌석과 어긋난 id, 고친 뒤 다시 돌리지 않은 게이트, 한도를 넘긴 회차로는 `APPROVE` 가 나오지 않는다.
- `visual-ralph`: 판정 에이전트가 글자색과 막대 끝 모양의 차이를 다섯 번 모두 놓치고, 보고가 남은 차이를 글자뿐이라고 적던 것. 이제 스샷마다 `png-diff.mjs` 가 같은 자리의 두 색, 모양이 다른 면, 테두리의 두께와 색, 글자의 색과 자리를 재어 판정과 다음 편집에 주고, 보고의 `남은 차이` 에 그대로 옮긴다. Node 만 쓰고 설치가 없다.
- `motion-graphic-setup`: 전역 hyperframes 가 없을 때 "오프라인이면 되지 않을 수 있음" 이 보고에서 빠지던 것. 이제 확인 블록(bash, PowerShell)이 판까지 채운 줄을 낸다. 다른 PC 에서 잰 브라우저 판이 답에 옮겨지던 것도 막는다.
- `motion-graphic-setup`: 확인 블록을 돌리지 않고 보고해 전역 설치가 없다는 말이 빠지고, `skills check` 의 종료 코드로 다른 명령의 것을 적던 것. 이제 `setup-check.sh`(Windows 는 `setup-check.ps1`)가 새 셸에서 명령을 하나씩 돌려, 되는 것과 안 되는 것, 판, 종료 코드, 칠 명령까지 보낼 글로 낸다. 명령 하나가 죽거나 멈춰도 나머지를 끝까지 재고, 내려받지 않는다. Windows 의 PATH 는 있던 값을 지키는 명령만 안내한다.
- `motion-graphic-setup`: `hyperframes doctor` 가 FFmpeg 를 ✗ 로 냈는데 종료 0 이라 "진단 통과" 로 보고하던 것. 이제 ✗ 가 있으면 되는 것에 넣지 않고, 안 되는 것에 "종료 0 이지만 ✗ 표시가 있음" 과 이름을 적는다. 로컬 렌더에 필요 없는 Docker 의 ✗ 는 알아 둘 것에 한 줄로만 적는다. 출력의 맨 끝에는 뒤의 물음에 이 글을 기억으로 옮기지 말고 다시 돌리라는 줄을 둔다.
- `vertical-pptx-setup`: LibreOffice 가 선택이고 없어도 덱을 만들고 검증할 수 있다는 말이 보고에서 빠지던 것. 이제 확인 블록이 그 문장을 낸다.
- `vertical-pptx-setup`: 새 터미널에서 되는지 물으면 다른 명령을 지어 돌리고, 메모리 오류로 죽은 확인을 "모두 통과" 로 적고, Windows 사용자에게 있던 PATH 를 덮는 `setx PATH` 를 치라고 하던 것. 이제 `setup-check.sh`(Windows 는 `setup-check.ps1`)가 새 셸에서 표본 덱을 만들고 PDF 로 바꿔 보고, 되는 것과 안 되는 것, 종료 코드, 칠 명령을 보낼 글로 낸다. PATH 는 있던 값을 지키는 명령만 안내한다.
- `append_wiki`: 위키에 쓴 뒤 lint 를 돌리지 않거나 "1 orphan, 5 stale" 을 orphan 1건이라고 보고하던 것. 이제 `wiki.mjs` 의 `--report` 가 쓴 길, 쪽의 경로와 git 상태, lint 의 숫자 전부를 완성된 줄로 낸다. OMC MCP 도구나 `omx wiki` 로 썼을 때도 같은 줄을 낸다. 위키 폴더를 확인 없이 git 이 무시한다고 적지 않는다.
- `humanizer`: 일곱 곳을 고치고 "여섯 곳" 이라 보고한 채 원본에 쓸지 묻고, 고친 목록을 보이지 않던 것. 이제 `consensus.mjs report` 가 `적용한 수정: N곳` 과 고친 곳마다 앞뒤 글을 내고, 묻기 전에 그대로 보인다. `presentation-graphic-gen` 의 다듬기 보고도 같다.
- `presentation-graphic-gen`: 목표가 1:05 인 발표를 "약 39초" 라고만 보고해, 짧다는 것을 알 수 없던 것. 이제 `make.mjs` 가 끝에 섹션마다 어림, 목표, 차이를 적은 표, 게이트 요약과 건너뛴 게이트, 파일 목록을 보고에 옮길 글로 낸다.
- `video-gen`: `kinetic` 이 늘 강조색으로 그리는 마지막 글자를 "아직 들어오는 중" 이라고 사용자에게 틀리게 말하던 것. 이제 `still` 이 그 글자와 까닭을 한 줄로 알리고, 움직이는 중인지는 시각이 다른 화면 둘을 견줘서만 말한다.
- `setup-sandbox`: `CLAUDE_CONFIG_DIR` 이 있는데 Claude Code 가 읽지 않는 `~/.claude/settings.json` 에 쓰고 "설정됨" 이라 보고하던 것. 이제 쓰는 블록이 있어 읽는 파일에 `sandbox` 의 두 키만 합치고 실제로 쓴 절대 경로를 낸다. macOS 에 `timeout` 이 없어 `codex sandbox` 확인이 돌지 않던 것과, 실패한 명령의 종료 코드가 보고에서 빠지던 것도 검증 블록이 막는다.
- `setup-sandbox`: Windows 에서 Rust 와 설정만 보고하고, 샌드박스는 Windows 에 내장돼 있어 따로 깔 것이 없다는 말이 빠지던 것. 이제 PowerShell 확인 블록이 그 말, Claude Code 샌드박스는 WSL2 안에서 설정한다는 말, 실패한 명령을 완성된 줄로 내고, `codex sandbox` 도 새 터미널의 PATH 로 돌려 본다. macOS 의 Seatbelt 도 내장이라고 알린다.
- Codex `ralph`: 검토자가 게이트 출력 파일을 한 번도 열지 않고 승인하던 것. 이제 파일마다 통과, 실패, 건너뜀 수를 답에 적게 하고, 열지 못한 파일이 있으면 승인하지 않는다.
- `ralph-qa`: 저장소의 규칙이 적힌 README 를 저자도 검토자도 열지 않고 승인하던 것. 이제 `seat-run.mjs prepare` 가 저장소 루트의 README, 매니페스트, `CLAUDE.md`, `AGENTS.md` 가운데 검토 입력에 없는 것을 이름으로 알린다. 저절로 넣지는 않는다.
- `ralph-qa`: 고치라는 검토자의 판정을 보고에는 `APPROVE` 로 잘못 적던 것. 이제 반복마다 답을 받은 직후 `seat-run.mjs verdicts` 로 판정을 적고, 보고의 `반복 <k> = {...}` 줄과 `반복:` 줄은 그 출력을 그대로 붙인다. 빠진 좌석, 앞 반복에 있던 좌석이 없는 것, 다시 적은 다른 값, 한도 초과도 알린다.
- `ralph-qa`: 출처-독립 좌석의 지시에 저자가 쓴 `시험 근거:` 글이 섞일 수 있던 것. 이제 `seat-run.mjs prepare` 가 사용자 요청과 고정 문장만으로 이 좌석의 지시(`si-seat.md`)를 만든다.
- `ralph-qa`: Codex 에서 역할 없이 띄운 검토자를 보고에 `type=Plan` 으로 적던 것, 마지막 답에 판정 줄이 없는 검토자를 `APPROVE` 로 적던 것. 이제 보고 틀이 런타임마다 적을 값을 밝힌다. 검토자는 판정 줄을 마지막 답에 쓰고, 거기에 없으면 한 번 다시 묻는다.
- `ultra-init`, `ultra-chain`: 할 일 목록 도구가 없는 세션에서 모든 단계를 마치고도 `STOPPED` 로 끝내던 것. 이제 같은 줄을 진행 글에 적고 그대로 진행한다.
- `all-in-one --checkpoint`, `build-testbox setup`, `progress-mon`: Codex 에 질문 도구가 없을 때 어떻게 물을지 적지 않던 것. 이제 번호 붙인 평문 선택지로 묻고 답을 기다린다.
- `ultra-interview`: 법령 쪽이 열리기만 하고 조문이 오지 않으면 다른 자리를 열지 않고, 법으로 정해진 것을 사용자에게 묻거나 가정에서 빠뜨리던 것. 이제 찾는 글이 없는 쪽은 실패로 보고 두 곳 이상 더 연다. 끝내 읽지 못한 법은 "그 법이 정하는 값을 따름, 본문 확인 못 함" 으로 가정 표에 남기고 값은 적지 않는다. 공개 사본의 값은 시행일이 지금 시행 중인 판과 같을 때만 옮긴다.
- `editable-motion-graphic`: 확인하는 에이전트가 띄운 서버를 끄지 않고, 영상을 막았을 때의 모습을 보지 않고도 알리지 않으며, 글자를 고쳐 다시 렌더한 결과는 확인 없이 완료라 하던 것. 이제 항목마다 봤는지와 서버를 껐는지를 적는 틀을 그대로 넘기고, 다시 렌더할 때마다 새로 판정받는다. 결과가 바뀐 `build` 는 확인이 남았다는 줄로 끝난다.
- `update-banker`: 설정 폴더를 `CLAUDE_CONFIG_DIR` 로 옮긴 PC 에서 처음 관측이 `~/.claude` 만 보고, 설치된 Claude 플러그인을 설치되어 있지 않다고 말하던 것. 이제 처음 관측도 마지막 검증과 같은 명령을 쓴다.
- `lineage`: `CLAUDE_CONFIG_DIR` 로 설정 폴더를 옮긴 PC 에서 지금 세션을 찾지 못하거나, `~/.claude` 에 남은 옛 기록을 지금 세션으로 고르던 것. 이제 그 폴더에서만 찾고, 없으면 어느 폴더를 봤는지 알린다.
- `setup-sandbox`: `CLAUDE_CONFIG_DIR` 로 설정 폴더를 옮긴 PC 에서 쓰지 않는 `~/.claude/settings.json` 을 보고 샌드박스 설정이 없다거나 유효하다고 하던 것.
- `/progress`, Codex `progress`: `CLAUDE_CONFIG_DIR` 로 옮긴 폴더의 이름이 `.claude` 가 아니면 그 안의 `plans/*.md` 를 계획으로 알아보지 못하던 것. Codex 에서는 띄어쓰기가 든 경로의 계획 파일도 찾는다. Codex 의 `/hooks` 신뢰는 이것으로 다시 묻지 않는다.
- `cleansing-memory`: `CLAUDE_CONFIG_DIR` 로 설정 폴더를 옮긴 PC 에서 로드되지 않는 `~/.claude` 의 지시 파일을 재고 고치게 하던 것. `CODEX_HOME` 과 `~/.codex` 도 같다.
- `lineage`: 접힌 요약에 결과 대신 "...확인하겠습니다" 같은 할 일만 보이던 것. 여러 메시지로 된 답의 규칙 요약이 앞의 할 일 문장을 건너뛰고, Codex 의 마지막 답이 있으면 거기서만 뽑는다. 아직 답이 없고 할 일만 말한 Codex 의 마지막 턴은 페이지에서 뺀다(`--keep-trivia` 로 남김). 요약기 버전이 5 가 되어 규칙 요약은 한 번 새로 만든다. 검토 결정이 모두 `null` 이면 요약을 새로 쓰지 않았다고 알리며, 캐시 경고 탓으로 적지 않는다.
- `persona-feedback-ui`: Codex 의 문안 좌석이 모델 목록 맨 앞의 가장 큰 모델로 뜨던 것. 이제 이름에 luna 가 든 작은 모델을 고르게 적고, `wording extract` 가 좌석을 띄우기 바로 전에 그것을 알린다.
- `persona-feedback-ui`: Codex 의 문안 좌석이 답에 적은 틀린 모델 이름을 믿고, 띄운 적 없는 큰 모델로 좌석을 다시 띄우던 것. 이제 Codex 좌석에는 모델 이름을 묻지 않는다. 새 `wording merge`, `wording tally` 가 세션 모델의 이름을 세션 기록에서 채우고, 띄울 수 없는 이름이 `seats.json` 에 있으면 멈추고 고칠 것을 알린다.
- `persona-feedback-ui`: 까닭을 적는 자리에 "없음", "-", "N/A" 만 적어도 지나가던 것(원래 동작이 달라진 까닭, `--no-look`, 의견을 버린 까닭과 맞지 않는다는 판정의 까닭, 배정하지 않은 화면, 항목에서 뺀 지적, 누르지 않은 요소, 확인 조작을 하지 않은 까닭, 차이와 공유 이름의 판정, `stop --why`). 이제 비어 있는 것으로 보고, 적을 것과 다시 부를 명령을 알린다. 이미 동결했거나 끝낸 단계는 막지 않는다.
- `persona-feedback-ui`: 바쁜 PC 에서 아직 그리는 화면을 다 그려진 것으로 보고, `explore` 가 누른 요소를 "안 누름" 으로 세던 것. 이제 페이지가 CPU 를 받지 못한 시간은 기다린 시간으로 세지 않고, 불러오는 화면을 나중에 보아도 다 그려진 화면을 남긴다.
- `persona-feedback-ui`: 마감의 `rerender` 가 `display` 로 두 화면을 숨기고 보이는 mock, 승인한 문구 변경으로 이름이 바뀐 단추, 거른 목록에서 돌아오는 길을 찾지 못하던 것. 이제 세 경우 모두 다녀와 표시를 확인한다. 개선으로 창이 뜨지 않게 된 상태를 실패로 알리던 것도 고쳤다.
- `persona-feedback-ui`: 목록과 완료 화면을 한 화면 번호로 묶어 `rerender` 가 확인할 곳이 없던 것. 이제 본문 전체가 바뀌는 곳은 새 화면 번호로 적게 하고, 화면이 하나뿐인 계획에 그런 상태가 있으면 `preflight` 가 알린다.
- `persona-feedback-ui`: 고르개의 값 가운데 고르지 않은 것이 있어도 조사가 끝나 빈 화면을 놓치던 것. 이제 `explore snapshot` 이 고르지 않은 값(select, 라디오 단추, 탭)을 알리고, `preflight` 는 골라 보거나 까닭을 `coverage.json` 에 적을 때까지 넘어가지 않는다.
- `persona-feedback-ui`: 브라우저로 열지 못한 제시본을 모델만 보고 사용자에게 보여 주었다고 말하던 것. 이제 `checkpoint open 2` 의 출력에 열지 못했다는 말과 파일을 여는 방법이 나온다.
- `persona-feedback-ui`: 문안 합의가 5회차 상한에 닿으면 실행 전체를 멈추던 것. 이제 회차만 그만두고 다음 단계로 계속하며, 그 사실이 01 의 한계에 나온다.
- `persona-feedback-ui`: 최종 보고에 `평소와 다른 값` 과 문안 합의의 상한이 빠지던 것. 이제 `finish` 의 맨 끝 `결과 보고에 그대로 옮길 줄` 에 함께 나온다.
- `persona-feedback-ui`: 최종 보고에 확인하지 못한 것(보지 못한 조합, 조합 미점검, 좌우가 함께 움직이는지, 다시 그린 뒤의 상태)이 빠지던 것. 이제 `결과 보고에 그대로 옮길 줄` 에 건수와 화면 번호로 나오고, Claude Code 의 `run-stop` 훅이 빠짐을 막는다. 미해소 항목, 도달하지 못한 화면, 누르지 않은 요소, 확인한 화면 폭, 원본 문서의 제한, 시험용 응답도 거기에 나온다.
- `persona-feedback-ui`: 보고서 01 의 한계에 문자열을 이어 붙인 코드가 그대로 나오던 것. 이제 코드가 섞인 글은 요소의 이름으로 적는다. `1+1 행사` 같은 보통 글은 그대로 나온다.
- `ultra-interview`: 규칙이 글에 있는데도 작은 모델이 법으로 정해진 것을 묻고, 가정 한 줄에 사실을 여럿 넣고, 셈을 틀리던 것. 이제 항목을 파일 하나에 적으면 `references/interview.mjs` 가 검사하고, 질문 턴의 글과 마지막 글을 셈까지 채워 낸다. 주소가 없거나 조사 줄이 없는 근거, 답이 없는 가정, 겹치거나 사라진 번호, 까닭 없이 법이 정할 만한 것을 묻는 줄이 있으면 글 대신 고칠 번호를 낸다. 낱말로 짐작한 검사는 까닭을 적으면 지나간다. 조사 표에 적은 자리를 정말 열었는지는 스크립트가 알지 못한다.
- `summary-wiki`, `cleansing-memory`: 명령만 보내면 마지막 답이 영어로 나오던 것. 이제 답을 한글로 쓴다는 규칙을 맨 위와 보고 단계에 한 줄씩 둔다. 사용자가 다른 언어로 말했으면 그 언어로 답한다. digest, 위키, 메모리 파일 본문의 언어는 바꾸지 않는다.
- `cleansing-memory`: 답을 한글로 쓴다는 규칙이 있어도 보고를 영어로 쓰던 것과, 백업을 프로젝트 안에 만들어 저장소에 새 파일이 생기던 것. 이제 보고는 한국어 틀로 시작하고, 백업은 설정 폴더의 `cleansing-memory-backup/<날짜-시각>/` 에 둔다.
- `summary-wiki`: 비밀값을 뺀 페이지의 경로가 마지막 답에서 빠지던 것. 이제 digest 에 `비밀값 뺌: <종류>` 로 적으면 `digest-check.mjs` 가 보고에 옮길 `비밀값 뺌: <경로> (<종류>)` 줄을 페이지마다 낸다. 값은 찍지 않는다. 원본의 비밀값이 digest 에 남아 있으면 틀린 것으로, 표시 없이 뺀 것으로 보이면 다시 볼 항목으로 알린다.
- `summary-wiki`: `digest-check.mjs` 가 항목 끝에 붙은 `; 출처 <경로>` 를 다른 사실로 세어, 맞게 적은 출처를 지우게 하던 것.
- `summary-wiki`: 스크립트가 낸 줄을 줄여 옮기다 비밀값을 뺀 페이지의 경로와 `wiki_lint` 의 수가 답에서 빠지던 것과, `wiki_lint` 가 `log.md` 에 항목을 덧붙였는데 위키를 고치지 않았다고 답하던 것. 이제 `digest-check.mjs` 가 `[보낼 글]` 아래에 답을 완성해 낸다. 0단계의 지문에 `log.md` 의 상태도 들어, 페이지 파일이 그대로인지와 `log.md` 에 무엇이 덧붙었는지를 견준 대로 적는다. `wiki_lint` 를 따로 돌렸으면 `--lint omc:<수>` 나 `--lint omx:<수>` 로 넘긴다.
- `rfp-author`: 요구사항을 나누는 근거로 과업심의위원회 조문(「소프트웨어 진흥법」 제50조)을 〈OPEN〉 없이 적던 것과, 메모에 없는 항목까지 법무팀이 검토 중이라고 답하던 것. 이제 조문은 그 조문이 정하는 내용에만 붙이고, 적용 대상인지 모르면 〈OPEN〉 을 함께 쓰며, 검수에서 조문 제목과 문장을 대조한다.
- `persona-feedback-ui`: 변경 묶음을 쓰지 않아 시안이 없는 항목을 확인 2 와 제시본이 `시간이나 장수 상한` 때문이라고 하던 것. 이제 `변경 묶음을 쓰지 않음` 으로 나누어 적는다. 상한은 정말 닿았을 때만 나온다.
- `ultra-interview`: 사용자가 답한 적 없는 가정이 마지막 글에 "사용자 답변" 으로 적히던 것. 이제 고치지 않은 가정은 가정 표에 남고, 표의 머리에 사용자가 확인했는지와 그 말이 나온다. 가정이던 줄을 정한 것으로 옮기려면 사용자가 그 줄에 한 말이 있어야 한다.
- `ultra-interview`: "이대로 마무리해 줘" 뒤의 마지막 글을 산문으로 다시 써서 정한 방법과 셈이 사라지던 것. 이제 마무리 차례에도 `final` 을 다시 실행해 나온 글을 보내고, 스크립트도 그렇게 알린다.
- `ultra-chain`: 안쪽 스킬이 결과를 답으로 보내며 턴이 끝나 연쇄가 중간 단계에서 멈추던 것. 이제 안쪽 스킬의 결과는 파일로 남기고 같은 턴에서 다음 단계를 시작한다. `ultra-interview` 는 다른 스킬이 부르면 `final --nested` 로 글을 내고, 답으로 보내지 않는다.
- `ralph-qa`: 요구에 없는 동작을 고침에 더하고 다음 회차가 그 동작을 다시 지적해, 5회를 다 쓰고 `INCONCLUSIVE` 로 끝나던 것. 이제 검토자는 어긴 문장, 입력, 결과를 적은 것만 막고 나머지는 참고로 적는다. 데이터 손실, 보안, 크래시, 요청하지 않은 동작 변화, 시험 공백은 전처럼 막는다. 저자는 어긴 문장이 요구하는 데까지만 고친다.
- `ralph-qa`: 검토자를 기다리려고 걸어 둔 깨우기가 보고 뒤에 울려, 마지막 답이 "이미 끝난 작업입니다" 로 바뀌던 것. 이제 깨우기를 걸지 않고, 걸린 것은 보고 전에 거두고, 그래도 다시 불리면 마지막 보고를 그대로 다시 낸다.
- `audit-web-page`: 둘째 화면의 보고에 그 화면의 출력에 없는 요청의 상태를 적던 것. 이제 점검 도구가 돌 때마다 모든 요청의 주소와 상태(끝나지 않는 SSE 도)와 모든 콘솔 오류를 찍고, 보고에는 찍힌 것만 적는다. 이 목록에서는 주소의 물음표 뒤 값을 가린다.
- `audit-web-page`: 점검 환경이 파일 저장을 막아 취소된 내려받기 때문에 멀쩡한 단추를 확인하지 못했다고 적던 것. 이제 내려받기 이벤트와 파일 이름이 나오면 확인한 것으로 보고, 저장이 실패하면 화면과 상관없는 내려받기와 견주어 화면의 결함인지 가린다.
- `all-in-one`: 계획 검토가 `ITERATE` 로 끝난 뒤 다시 검토받지 않고, 기준선을 손으로 재고, `ralph` 와 `ralph-qa` 를 부르지 않은 채 코드를 직접 고쳐 영어로 끝내던 것. 이제 `ITERATE` 나 `REJECT` 뒤에 고친 계획은 `APPROVE` 가 나올 때까지 다시 검토받고(`APPROVE` 와 함께 나온 제안을 합친 계획은 승인된 것으로 봄), 기준선과 `ralph`, `ralph-qa` 를 같은 턴에서 이어 간다. 단계가 끝날 때마다 게이트 기록에 남기고 끝말 전에 읽어, 건너뛴 단계가 있으면 `STOPPED` 로 적는다. 답은 한국어로 쓴다(사용자가 다른 언어로 말했으면 그 언어).
- `motion-graphic-make`, `visual-ralph`, `all-in-one`: 검증 에이전트를 기다리려고 걸어 둔 깨우기가 보고 뒤에 울려, 마지막 답이 "이미 끝난 작업입니다" 로 바뀌던 것. `ralph-qa` 와 같게 고쳤다.
- `ultra-interview`: 법 조문이나 전문가 자료를 충분히 읽지 못하면 질문을 보내지 않고 멈춰, 더 조사할지 사용자에게 고르게 하던 것. 이제 같은 턴에서 더 열어 보고, 그래도 답이 없는 항목은 "본문 확인 못 함" 가정이나 질문으로 내려 인터뷰를 이어 간다. `interview.mjs` 가 항목 파일을 만들 때와 막힌 때에 할 일을 알린다. 안쪽 `lfm` 이 결과를 내지 못하면 `ultra-chain`, `rfp-author` 도 "전문가 작업 방식 조사 못 함" 과 까닭을 적고 이어 간다.
- `/banker:front-qa`: 계획 검토가 `ITERATE` 로 끝났는데 계획만 고치고 다시 판정받지 않은 채 구현하던 것. 이제 고친 계획을 Architect 와 Critic 에게 다시 보이고, 마지막 판정이 `APPROVE` 일 때만 구현한다. 충족표의 근거 칸에 파일 이름 없이 줄 번호만 적던 것도 본보기 줄을 두어 막는다.
- `visual-ralph`: Claude Code 에서 판정 JSON 이 마지막 답이 되어, 점수 저장과 검토, 보고 없이 멈추던 것. 이제 Codex 처럼 판정 에이전트가 두 그림을 보고, 같은 턴에서 이어 간다. 에이전트를 띄울 수 없으면 직접 판정하고 보고에 `독립 판정 아님` 을 적는다.
- `wide-pptx`: 슬라이드 구성을 확인받지 않고 첫 답에서 바로 만들어, 구성에 답하면 파일이 두 벌이 되던 것. 이제 구성과 모자란 정보(청중, 발표 시간 등)를 먼저 묻고, 답을 받은 뒤 한 벌만 만든다. `codex exec` 처럼 물을 수 없는 실행에서는 전처럼 바로 만든다.
- `vertical-pptx`: 이미 있는 pptxgenjs 를 없다고 보고 묻지 않은 채 내려받던 것. 이제 빌더를 먼저 돌려 종료 코드 2 일 때만 없다고 보고, 무엇을 어디에 받는지 확인받은 뒤에만 받는다. 물을 수 없는 실행이면 받지 않고 `vertical-pptx-setup` 을 안내한다.
- `/banker:front-qa`, `rfp-author`: 안에서 부른 스킬의 끝 글이 마지막 답이 되어 바깥 작업이 멈출 수 있던 것. 이제 안쪽 결과를 답으로 보내지 않고 같은 턴에서 다음 단계로 간다고 적었다.
- `video-gen`, `motion-graphic-make`: 스킬 이름 없이 짧은 영상을 부탁하면 HyperFrames 가 있어야 하는 `motion-graphic-make` 가 켜지던 것. 이제 그런 부탁은 설치 없이 만드는 `video-gen` 이 맡고, `motion-graphic-make` 는 모션 그래픽이나 hyperframes 를 말한 때만 켜진다. 잘못 켜졌으면 설치하기 전에 `video-gen` 으로 넘긴다.
- `setup-playwright`: 떠 있지 않은 Xvfb 를 떠 있다고 보고하던 것. 확인 명령이 자기 명령 줄에 든 글을 Xvfb 로 보았다. 이제 프로세스 이름으로 찾는다.
- `lfm`: 자료를 못 찾은 방법이 계획 적용 항목으로 나가고, "조정" 에 바꾼 까닭이 없고, 표에 깨진 행이 남아도 검사를 지나던 것. 이제 셋 모두 고칠 것으로 낸다. 적용 항목의 관행은 근거 표의 이름을 그대로 써야 하고, 못 찾은 것은 한계로 옮긴다. 조사 전에 적은 방법 목록은 새 임시 폴더를 만들어도 바뀌지 않는다. 글의 필자를 사이트 이름으로 정하지 않는다.
- `ultra-interview`: 저장소의 README 에 적힌 로그인 방식을 사용자에게 묻던 것. 이제 지금 폴더에 README 나 설정 파일이 있으면 저장소 파일을 연 뒤에만 질문을 낸다. 확인을 마친 뒤의 글은 머리와 끝 물음까지 채워 마지막 답으로 내, 요약으로 다시 쓰다 셈과 추천 표시가 빠지지 않게 했다. "정한 것" 표에 물음 칸을 두고, 전문가 작업 방식의 반영 번호 옆에 그 항목의 글을 낸다. 법령은 연 곳과 열지 않은 곳을 가려 적는다.
- `ultra-interview`: `lfm` 의 조사가 모자라 스크립트가 질문 글을 내지 않자, 조사 표도 셈도 없는 질문과 요약을 손으로 써서 보내던 것. 이제 조사가 모자라면 한 번만 더 조사하라고 돌려보내고, 다시 실행하면 연 곳과 마치지 못한 사실을 적은 글을 낸다. 마지막 글의 판정에도 그 사실이 남는다. 돌려보낼 때는 할 일을 하나만 알리고, `lfm` 과 `deep-research` 는 하나씩 끝낸다. `masters` 를 배열로 적은 `failed` 도 읽고, 같은 이름을 두 번 적은 파일은 그렇다고 알린다.
- `deep-research`: 가져오기 도구가 풀어 쓴 말이 쪽의 원문인 것처럼 근거에 실리던 것. 이제 스크립트가 원문을 받아 임시 폴더에 두고 대목을 글자로 대조한다. 원문에 없는 대목은 돌려보내고, 받지 못한 대목은 보고서에 "대조하지 못함" 으로 적는다. 긴 문서가 앞에서 잘려 필요한 절을 못 읽던 것도, `fetch` 명령으로 받아 그 절만 찾게 했다. 검증자도 같은 명령을 쓴다.
- `deep-research`: 질문의 직접 답이 "확인 못함" 표로 떨어졌는데 보고서가 알리지 않던 것. 이제 직접 답이 되는 주장을 `answer` 에 적고, 그 주장이 떨어지면 요약의 첫 줄에 나온다. 반증 표 없이 떨어진 주장은 폐기가 아니라 "확인하지 못한 것" 에 싣고, 다른 주장을 가리키는 주장은 돌려보낸다.
- `deep-research`: 공식 문서에서 "Default: 0." 을 받아 놓고 보고서에 기본값을 적지 않아, 옵션 없이 부른 때의 답이 빠지던 것. 이제 받은 쪽에 주장에 나온 옵션의 기본값이 적혀 있는데 주장이 말하지 않으면, 검증 앞에서 그 원문을 보이며 두 번까지 돌려보낸다. 그래도 없으면 보고서의 한계에 원문과 주소를 싣는다.
- `deep-research`: 시작한 뒤 쪽 몇 개만 읽고, 검증자를 띄우지 않은 채 "검증과 보고서 생성 절차를 거치지 않았다" 고 적은 답으로 끝내던 것. 이제 Claude Code 의 Stop 훅(`hooks/reply-check.mjs`)이 보고서가 나오지 않았으면 할 일과 칠 명령을 주며 한 턴에 세 번까지, 나온 글이 답에 없거나 다른 말을 덧붙였으면 한 번 돌려보낸다. 검증자가 뒤에서 도는 때, `check` 를 받기 전에 물음으로 끝난 답, 다른 스킬이 부른 때, 사용자가 그만두라고 한 때는 막지 않는다. Codex 에는 이 훅이 없다.
- `deep-research`: Codex 에서 검증자를 띄운 직후 "검증자의 답을 기다리는 중" 을 답으로 보내고 끝나, 검증자와 조사 결과가 함께 사라지던 것. 이제 스크립트가 런타임에 맞는 기다리기를 알린다. Codex 는 같은 턴에서 `wait_agent` 로 모두 끝날 때까지 기다리고, Claude Code 는 검증자를 앞에서 띄워 답을 도구 결과로 받는다.
- `lfm`: 구절은 원문에 있으나 뜻이 거꾸로인 관행이 실리던 것. 도구가 자기 쓰기를 멈춘다는 말을 서비스의 쓰기를 멈춘다고 읽고, 실패했을 때만 원본을 남긴다는 말을 늘 남기는 근거로 썼다. 이제 `check` 가 원문을 임시 폴더에 받게 해 구절을 글자로 대조하고, 앞뒤 문장을 보인 뒤 줄마다 누가 무엇을 언제 하는지 적어야 답을 낸다. 구절에 조건이 있는데 "늘" 이라 적거나, 원문에 없는 낱말을 적으면 돌려보낸다. 못 한다는 구절에는 같은 쪽의 옵션을 함께 보인다. 원문을 받지 못한 구절은 한계에 "원문과 대조하지 못함" 으로 적는다.
- `ralph-qa`: Codex 에서 외부 좌석의 `send` 가 끝나면 알림이 온다고 적은 것. Codex 는 알리지 않으므로, 같은 턴에서 끝날 때까지 출력을 받으라고 고쳤다.
- `ralph-qa`: 게이트를 저장소와 그 사본에서 나눠 돌리면, 마지막 기록의 폴더만 다시 봐서 저장소가 바뀐 뒤에도 옛 게이트로 승인하던 것. 이제 판정에 쓴 기록의 폴더를 모두 본다. 좌석이 연 파일의 이름이 줄바꿈 뒤에 있으면 자기 파일을 알아보지 못하고 다른 좌석의 파일을 받았다고 하던 것도 고쳤다.
- `all-in-one`, `ultra-init`, `ultra-chain`: 작은 작업의 계획이 합의에 이르지 못하고 멈추던 것. 검토자가 요청에 없는 규칙으로 막고, 그때마다 계획에 그 규칙을 더해 다음 회차의 지적이 늘었다. 이제 `ralph-qa` 와 같은 막음 기준을 검토자에게 넘긴다: 요청이나 수용 기준을 어긴 것, 데이터 손실, 보안, 크래시, 확인할 수 없는 기준, 모순은 막고, 요청에 없는 기능과 취향은 참고로 적는다. 저자는 요청에 없는 동작을 더하지 않는다. 고친 계획은 5회까지 다시 검토받고, 멈출 때는 한도가 아니라 실제로 돌린 회차 수를 적는다. Codex 의 대체 계획 절차도 같다.
- `ultra-interview`, `ultra-chain`, `rfp-author`: 전문가 작업 방식을 조사하는 `lfm` 을 부르지 않고도 "전문가 작업 방식 조사 못 함" 한 줄로 지나가던 것. 이제 웹이 열리면 `lfm` 의 결과나, `lfm` 이 실제로 연 주소와 저마다의 결과가 있어야 한다. `interview.mjs` 는 질문과 마지막 글을 내지 않고 `lfm` 을 부르는 방법을 알리고, `ultra-chain` 의 장부는 조사 단계의 끝을 받지 않는다. 웹이 막혔거나 `--no-research` 면 전처럼 지나간다.
- `docs-setup`: Homebrew 가 묶음(bottle)을 더 만들지 않는 Intel Mac 에서 `brew install graphviz` 가 python, llvm, rust 까지 소스부터 빌드해, 40분이 지나도 끝나지 않고 보고도 남지 않던 것. 이제 먼저 `brew install --dry-run` 의 예고를 보고, 소스 빌드가 있으면 깔지 않는다. dot 이 없으면 `~/bin/plantuml` 이 PlantUML 에 든 Smetana 로 그린다. 묶음이 있는 Mac 에서는 전처럼 바로 깐다.
- `arch-diagram`: dot 이 없을 때 `-Playout=smetana` 로 그리는 방법을 적었다.
- `motion-graphic-setup`, `3d-intro-setup`, `setup-java`, `setup-python`, `setup-tmux`: 같은 까닭으로 Intel Mac 에서 긴 소스 빌드를 시작하던 것. 이제 예고를 먼저 보고, 빌드가 필요하면 다른 길로 간다. Node 는 `setup-node`, ffmpeg 는 `ffmpeg-static`, Java 21 은 Temurin pkg, Python 3.11 은 uv 다. tmux 는 다른 길이 없어, 약 15분 걸리는 빌드면 사용자에게 묻는다.
  - 예고 확인과 설치를 `scripts/brew-bottle.sh` 하나가 한다. 두 명령을 한 줄로 적었을 때는 에이전트가 `||` 를 `;` 로 바꿔 쳐 소스 빌드가 돌았다. 소스 빌드가 필요하면 깔지 않고 종료 코드 3 으로 끝난다. 하기로 정하면 `--build` 를 준다.
- `persona-feedback-ui`: 확인 1과 확인 2 사이에서 진행해도 되는지, 조각 문구를 써도 되는지 물으며 멈추던 것. 이제 문안 합의와 시안 명령이 묻지 않고 이어 가라고 알리고, 값이 끼는 글을 조각으로 적는 방법을 글에 둔다.
- `persona-feedback-ui`: 제시본을 열기 전에 온 말을 확인 2의 승인으로 기록하던 것. 이제 `checkpoint answer 2` 가 세션 기록에서 사용자가 마지막으로 말한 때를 보고, 제시본을 열어 보인 뒤에 온 말이 없으면 답을 기록하지 않는다. 기록을 읽지 못하면 확인하지 못했다고 알린다.
- `persona-feedback-ui`: 결과 보고에 데이터셋의 출처와 라이선스가 빠지던 것. 이제 답을 `finish` 의 `결과 보고에 그대로 옮길 줄` 로 시작한다.
- `persona-feedback-ui`, `humanizer`, `presentation-graphic-gen`: 좌석의 노력을 지정할 수 없는 때에도 `seats.json` 에 `low` 나 `medium` 을 적어야 하던 것. 이제 세션의 노력으로 돌았다는 `session` 을 적을 수 있다.
- `all-in-one`, `ultra-init`, `ultra-chain`: 검토자에게 줄 말을 손으로 더하라고 해 `ralph-qa` 의 새 순서와 어긋나던 것. 저자의 글, 적대적 검토, 게이트 폴더, 깨진 프레이밍의 까닭을 이제 `ralph-qa` 의 `prepare` 와 `report` 에 플래그로 넘긴다.
- `front-qa`, `rfp-author`: 계획 검토가 요청에 없는 규칙으로 막아 5회를 다 쓰고 멈추던 것. `all-in-one` 과 같은 막음 기준을 검토자에게 넘긴다. `front-qa` 는 요구에 없으면 `scripts/parity-gate.sh` 의 `TEST_FLOOR` 값만 올리고 게이트 스크립트를 다시 쓰지 않는다.
- Codex `ralph`: 고친 것 없이 게이트를 다시 돌리거나 검토를 받을 때마다 반복을 하나씩 써서, 끝난 일이 반복 한도로 멈추던 것. 이제 고칠 것이 없으면 `next` 가 반복을 늘리지 않고, `next`, `check`, `verdict`, `done` 이 지금 할 일을 명령까지 알려 준다. 승인을 받으면 `done` 을 먼저, 커밋은 그 뒤에 하라고 알린다. `front-qa` 도 `TEST_FLOOR` 를 검토 전에 올리고 커밋은 승인 뒤에 한다. 게이트와 승인 기준은 그대로다.
- Codex `ralph`: Windows 에서 다시 돌리라고 알려 준 게이트 명령에 큰따옴표가 있으면 다른 명령으로 돌던 것. PowerShell 5.1 이 그 따옴표를 지운다. 이제 명령을 다시 적지 않고 앞 기록의 번호로 돌린다(`gate-evidence.mjs run --again <번호>`).
- `front-qa`: 계획 검토자가 `ITERATE` 로 답했는데 "고치면 재검토 없이 승인" 이라는 덧붙임을 승인으로 읽고, 보고에 합의했다고 적던 것. 이제 판정은 판정 줄로만 읽고, 고친 곳을 다시 보여 `APPROVE` 줄을 받는다. 완료 보고에는 Architect 와 Critic 의 마지막 판정 줄을 글자 그대로 옮기고, 레퍼런스와 달랐던 점을 고정 항목으로 적는다. 판정 줄 규칙은 `all-in-one`, `ultra-init`, `ultra-chain`, `rfp-author` 에도 넣었다.
- `editable-motion-graphic`: 확인하는 에이전트가 `ffprobe` 의 `yuv420p` 만 보고 맞는 투명 영상을 `REJECT` 하고, 일부러 크게 만든 그림도 어긋남으로 세던 것. 이제 `build` 가 영상의 알파와 그림 크기를 재어 `report.json` 의 `check` 에 적고, 확인은 그 값과 진한 바탕에 겹쳐 본 그림으로 한다. 배경이 막힌 영상은 `build` 가 종료 1 로 멈춘다. 앞의 `REJECT` 를 풀지 못했어도 다시 렌더하면 새로 판정받는다.
- `single-mockup`
  - 착수 질문(1묶음)을 묻지 않고 첫 답에서 본 빌드와 안내 문서까지 끝낸 뒤 "권장값으로 진행했다" 고 보고하던 것. 이제 첫 답은 질문이고, 장부에 1묶음 답이 없으면 `build-single` 이 작업 폴더의 `out` 에 만드는 본 빌드를 종료 1 로 멈춘다. `tmp` 에 만드는 시험 빌드는 그대로 된다. 묻지 말라는 요청과 물을 수 없는 실행은 까닭을 장부에 적으면 진행한다.
  - 검토자 셋이 모두 고치라고 했는데 "3명 중 2명" 이라고 보고하던 것. 이제 좌석마다 마지막 판정을 표로 적는다.
  - 단추로만 바뀌는 화면을 상태 목록에 넣고 확인했다고 보고하던 것. 이제 미확인으로 적는다.
- `motion-sites`: 만든 페이지의 첫 화면만 보고 끝났다고 하던 것. 다른 슬라이드에서 글이 배경에 묻히거나, 고정한 배경과 메뉴가 본문과 맨 아래를 덮거나, 사용자가 말하지 않은 값과 영업 요일이 적힌 채로 넘어갔다. 이제 `motion-sites.mjs check` 가 데스크톱과 모바일에서 상태마다 위, 가운데, 맨 아래를 찍어 명암비, 가려진 글, 겹친 글, 가로 넘침, 콘솔 오류, 말하지 않은 값을 찾고, 답에 옮길 "본 상태" 줄을 낸다. 이미 갖춘 Playwright 로 돌고 내려받는 것은 없다.
- `ultraqa`: 고칠 것이 없고 흔들린 게이트를 두 번 더 돌리는 일만 남았는데 5번째 순환에서 `Max cycles` 로 끝나던 것. 이제 `status` 가 같은 순환 번호로 더 돌리라고 알리고, 재실행만 한 순환은 한도에 세지 않는다. 고침이나 새 실패가 있으면 전처럼 5회에서 멈춘다.
- `motion-graphic-make`: 대화로 승인한 렌더가 `decisions.json` 에 남지 않던 것. 기록 명령이 검토 입력 파일의 단계에만 적을 수 있었다. 이제 `curate.mjs --record <dir> --stage render --file <파일> --verdict approve` 가 입력 파일 없이 그 파일의 sha256 과 함께 적고, `--approved` 가 그 파일의 승인이 있고 그 뒤로 바뀌지 않았는지 본다. 정리는 이 확인 뒤에 한다. 같은 `curate.mjs` 를 쓰는 `3d-intro-build` 에도 두 명령이 생긴다.
- `front-qa`: 자동으로 확인하려면 승인받지 않은 새 패키지가 필요한 부분을 계획 검토자가 회차마다 막아, 구현하지 못하고 멈추던 것. 이제 그런 부분은 참고로 두고 계획과 완료 보고에 "자동 시험으로 확인하지 못함" 으로 적는다. 있는 도구로 확인할 수 있는데 빠뜨린 것은 전처럼 막는다. 한국어로 답하라는 규칙을 맨 앞으로 옮겨 멈춤 보고와 완료 보고에도 걸리게 했다.
- `codebase-video`: 첫 장 뒤에 나온 "남은 시간" 을 실제 렌더 시간으로 보고하던 것(실제 약 40초를 80초로). 이제 `render` 가 끝에 이번 실행에 걸린 시간을 찍고, 보고는 그 줄을 옮긴다.
- `codebase-video`: `plan.md` 에 적은 나뭇결이 그림에 없는데 있다고 답하던 것. 이제 `still` 이 찾을 특징을 하나씩 알리고, 특징마다 "있음: 보이는 자리" 를 적기 전에는 `time` 이 끝 코드 1 로 멈춘다.
- `codebase-video`: 다리 없는 판을 "나무 책상" 이라 하고 시안을 한 번만 본 채 넘어가던 것. 이제 `plan.md` 에 물건마다 알아보게 하는 부분을 적기 전에는 `still` 이, 장면마다 서로 다른 시안을 3번 보기 전에는 `time` 이 끝 코드 1 로 멈춘다. 이미 그린 장은 그대로 쓴다.
- `codebase-video`: 보지도 않고 "다른 무거운 작업은 돌고 있지 않습니다" 라고 답하던 것. 이제 `time` 이 다른 작업은 보지 않는다고 찍고, 명령으로 본 것이 아니면 있다거나 없다고 쓰지 않는다.
- `codebase-video`: 완성 영상의 한 장에서 물건의 음영이 깨졌는데 `bake` 가 흠 없음으로 통과시키던 것.
  - Blender 5.3.1 에서 번짐(`BLUR`)을 켠 장면의 물건이 멈춘 뒤 처음 그린 장이 깨졌다. 이제 번짐을 켠 장면은 장 사이에 렌더 자료를 이어 쓰지 않는다. 그리던 영상은 `render` 가 장면이 바뀐 것으로 보므로 `--fresh` 로 다시 그린다.
  - `bake` 와 `verify` 가 앞뒤 장과 한 곳만 크게 다른 장을 `한 장만 다른 곳: <장 번호>` 로 알리고, `bake` 는 그 장을 모음 그림에 넣는다.
  - `render` 가 이미 그린 장과 이번에 그릴 장을 나눠 알린다. `time` 이 먼저 그린 3장 때문에 장 수가 맞지 않는다고 보고하던 것을 막는다.
- `video-build-guide`: 잘라 낸 곳을 묻자 완성본의 시각을 짐작해, 4초에 시작해 끝까지 이어지는 장면이 3초쯤에서 끝난다고 답하던 것. 이제 `merge` 가 구간마다 완성본의 시작과 끝, 잘라 낸 시간, 소리, 계획한 길이와의 차이를 셈해 사용자에게 보낼 글로 내고, 마지막 답과 뒤의 답은 그 글의 값만 옮긴다. 걸림이 있으면 그 글을 내지 않는다.
- `video-build-guide`: 크기를 맞춘 완성본의 소리 값(-16 LUFS)을 받은 조각의 값(-29.5 LUFS)이라 하고, 끝을 잘라 동작이 끊긴 조각을 끝까지 움직인다고 답하던 것. 이제 사용자에게 보낼 글이 받은 조각의 소리와 완성본의 소리를 따로 내고, 조각의 앞이나 뒤를 잘랐으면 동작이 끊길 수 있는 완성본의 시각을 알린다. 음악이나 말소리를 청하지 않았는데 조각의 소리가 남았으면 끌 수 있다고 알린다.
- `video-build-guide`: `merge` 가 낸 보낼 글을 새로 쓰면서 -29.5 LUFS 의 소리를 "거의 없었다" 하고, 정지 그림만 보고 이음매가 자연스럽다고 답하던 것. 이제 보낼 글이 소리를 끈 구간을 잰 값과 함께 적고, 이음매와 움직임은 확인하지 못했다고 알린다. 출력의 맨 끝은 마지막 답의 첫 줄, 끝 줄, 줄 수를 말한다.
- `video-build-guide`: -16 LUFS 로 들리는 완성본을 "소리가 거의 없습니다" 라 하고, 사용자에게 하는 보고를 "인스타그램에 올릴 글" 로 붙이고, 규격을 다시 확인하지 못했다는 말을 빼고 답하던 것. 이제 `merge` 가 낸 보낼 글이 올릴 글이 아니라 보고라는 줄로 시작해 완성본의 소리를 있음이나 없음으로 말하고, 열었는지 모르는 그림을 보았다고 적지 않는다. `page` 도 규격 기준일의 말이 든 보낼 글을 낸다.
- `video-build-guide`: 글자 그대로 보내라고 적어도 모델이 보낼 글을 새로 써서, 정지 그림만 보고 "움직임은 자연스러웠습니다" 라 하고 동작이 끊길 수 있다는 알림을 빼던 것. 이제 Claude Code 에서 도구가 낸 보낼 글이 마지막 답에 없으면 스킬의 Stop 훅(`hooks/reply-check.mjs`)이 한 번 막고 그 글을 돌려준다. 스킬을 부른 세션에서만 돌고, `claude --resume` 으로 이으면 스킬을 다시 부른 뒤부터 돈다. 잘라 낸 곳과 까닭(`edits.json` 의 새 필드 `why`)도 완성된 문장으로 낸다.
- `lfm`
  - 웹 도구가 없는 Codex 세션이 아무 주소도 열지 않고 "웹 조사 불가" 로 끝나던 것. 웹 관문은 바로 끝내라 하고, 셸의 `curl` 로 열라는 말은 한참 아래에 있었다. 이제 관문에서 런타임마다 할 일을 하나로 정한다. Claude Code 는 전처럼 웹 도구가 꺼져 있으면 끝낸다. 같은 어긋남이 있던 `deep-research` 와 `ultra-interview` 도 고쳤다.
  - 여러 그룹이 같은 관행을 말하는데 공통 관행을 0건으로 내던 것. 이제 `check` 가 0건이면 견줄 관행을 관점마다 그룹별로 보인다. 정말 겹치지 않으면 무엇이 다른지 적고 0건으로 지난다.
  - 연 적이 없는 글을 "열지 못했다" 고 한계에 적던 것. 이제 읽지 못했다는 줄에는 연 주소와 받은 응답이 있어야 하고, 열지 않은 자료는 따로 적는다.
  - 서로 다른 두 관행을 한 이름으로 붙여 공통 관행이라 하던 것. 한 그룹은 전환 시점을, 다른 그룹은 짧은 전환을 말하는데 하나로 묶었다. 이제 `check` 가 두 가지 일이 붙은 이름을 돌려보내고, 공통 관행마다 구절들을 나란히 보여 이름이 말하는 일의 낱말을 구절에서 옮기게 한다. 한 구절이라도 그 일을 말하지 않으면 나누거나 "그룹 고유 관행" 으로 옮긴다.
  - "다름" 이라고 적은 줄을 고치지 않고 "같음" 으로 바꿔 지나가던 것. 이제 앞의 판정을 적어 두고, 이름과 구절이 그대로면 돌려보낸다.
  - 검색하지 않은 검색어를 반대 근거로 적고, 이번에 연 주소를 "열지 않은 1차 자료" 에 넣던 것. 이제 `check` 가 세션 기록과 `fetch` 의 기록에 견주어 돌려보낸다. 기록을 읽을 수 없으면 검색어는 가리지 않는다.
  - 중심 방법의 칸을 맞추려고 관행의 이름을 방법의 이름으로 바꾸던 것. 이제 표의 이름은 두고 칸을 그 이름에 맞추라고 알린다.
  - `check` 의 돌려보내기에 끝이 없던 것. 이제 꼴과 구절마다 다섯 번까지 돌려보내고, 그 뒤에는 남은 것을 한계에 적고 그 관행을 쓴 적용 항목에 "(확인 못 함)" 을 붙여 답을 낸다. 고칠 것을 알릴 때는 다음에 실행할 명령을 맨 끝에 둔다.
  - 다른 스킬이 부른 `lfm` 이 검사에 걸리자 그 사정을 답으로 보내고 턴을 끝내던 것과, `clean` 이 나온 적 없는 "[보낼 글]" 을 보내라고 하던 것. 이제 `new` 가 부른 스킬의 다음 할 일을 `--next` 로 받고, `check`, `fetch`, `clean` 이 그것을 마지막 줄에 낸다. 검사를 지나지 못하고 그만두면 `clean` 이 "전문가 작업 방식 조사 못 함: <까닭>" 과 연 주소마다의 결과를 낸다. `ultra-interview`, `ultra-chain`, `rfp-author` 가 이 값을 넘긴다.
  - 임시 폴더의 이름을 비워 넘긴 `check` 가 원문과 견주지 않은 채 지나고, `clean` 은 "이미 없음" 이라 하던 것. 이제 쓰는 법을 알리고 멈춘다.
  - 새 `curl` 이 오류 글에 넣는 걸린 시간 때문에, 같은 까닭으로 받지 못한 주소들이 한계에 한 줄로 묶이지 않던 것. 이제 걸린 시간과 받은 양을 빼고 적는다. `ultra-interview` 가 적는 연 곳의 결과도 같다.
  - 다른 스킬이 부른 `lfm` 이 검사가 처음 묻는 것에 답하지 않고 그만둬, 읽은 관행을 모두 버리던 것. 이제 본문을 받은 쪽이 있으면 `clean` 이 한 번은 폴더를 지우지 않고 남은 검사로 돌려보낸다. 한 쪽의 두 대목을 `"..." / "..."` 로 이은 구절도 대목마다 원문과 견준다.
  - 관행 세 줄 가운데 한 줄이 풀리지 않으면 뜻을 가린 두 줄까지 버리고 "조사 못 함" 으로 끝나던 것. 이제 돌려보내기가 끝나거나 `clean` 으로 그만두면 풀리지 않은 줄만 표와 적용 항목에서 빼고, 한계에 "확인하지 못해 뺀 것" 과 까닭을 적어 나머지로 결과를 낸다. 남은 관행이 없을 때만 "조사 못 함" 이다.
  - 한 줄의 잘못을 한 번에 하나씩만 알리고, 조건이 있는 구절에 "늘" 을 적으라고 안내하던 것. 이제 잘못을 한 번에 모두 알리고, 누가와 언제에 옮겨 적을 원문의 말을 처음부터 줄마다 보인다.
  - 관행의 이름을 바꿀 때마다 같은 구절의 뜻을 처음부터 다시 묻자, 이미 확인한 줄을 지워 검사를 지나고 그 관점을 "자료 없음" 이라고 적던 것. 이제 이름만 바뀌면 이름만 다시 묻고, 확인한 줄이 사라지면 되돌리게 한다. 빼려면 한계에 "뺀 관행" 과 까닭을 적고, 그 관점은 "찾았으나 뺌" 으로 나온다. 공통 관행이 0건이면 늘 겹치지 않는 까닭을 적어야 한다.
  - 겹치지 않는 까닭만 적으면 공통 관행 0건으로 지나, 본 작업 전에 시험을 먼저 하라는 두 그룹의 구절도 "범위가 다름" 이라며 묶지 않던 것. 이제 공통 관행이 0건이나 1건이면 `check` 가 표와 받은 원문에서 다른 그룹이 같은 일을 말할 만한 구절을 짝으로 찾아 보이고, 짝마다 같음이나 다름을 적게 한다. 같으면 옮길 줄을 그대로 보인다. 모두 다르면 전처럼 까닭과 함께 0건으로 지나고, 다섯 번 뒤에는 견주지 못한 짝을 한계에 적는다.
  - 직접 부른 `lfm` 이 고칠 것이 나오자 고치지 않고 `clean` 을 불러, 두 줄만 남은 글이 나가던 것. 이제 본문을 받은 쪽이 있으면 `clean` 이 `check` 를 다시 돌리기 전까지 두 번, 모두 합쳐 네 번까지 폴더를 지우지 않고 고칠 줄과 받는 말을 보인다. 받은 본문이 없으면 전처럼 바로 끝난다. 누가 칸은 괄호 앞이 글에 그대로 있으면 받고 괄호 안은 버린다. 글에 적은 공통 관행의 수가 표의 서로 다른 이름 수와 다르면 돌려보낸다.
  - 그룹마다 관행의 이름을 세부대로 지어, 넓게 보면 같은 일인데도 공통 관행 0건으로 끝나던 것. 짝을 낱말이 겹치는 정도로만 골라 그런 줄끼리는 묻지도 않았다. 이제 `check` 가 관점이 같거나 가까운 다른 그룹의 줄끼리 먼저, 공통 관행이 하나도 없으면 낱말이 겹치지 않아도 짝으로 내고, 둘을 함께 덮는 넓은 이름이 있는지 묻는다. 묶으려면 그 일을 말하는 낱말을 두 구절에서 옮겨 적어야 하고, 분야의 이름만으로는 묶지 못한다. 짝은 한 번에 열 개까지이고, 정말 겹치지 않으면 전처럼 0건으로 끝난다.
  - 받은 글에 있는 방법을 "본문에서 확인 안 됨" 이라고 적던 것(백필이 받은 글 셋에 모두 있었음). 이제 "자료 못 찾음" 에는 그 일을 부르는 다른 영어 말을 3개 이상 적고, `check` 가 받은 글 전부에서 그 말을 찾는다. 걸리면 그 줄을 보여 같은 일인지 적게 하고, 같으면 근거 표로 옮기게 한다. 답에는 찾은 말과 건수만 나온다. 받은 글이 없으면 세지 못했다고 적는다. 돌려보내기는 다섯 번에서 끊기고, 가리지 못한 줄은 한계에 남는다.
  - 답에 사실과 다른 줄이 나가던 것. 검색을 한 번도 하지 않고 "웹 검색: 못 함" 이라고 적었다. 이제 `check` 가 세션 기록에서 검색을 세어 두 번까지 청하고, 끝내 하지 않으면 "하지 않음" 으로 적는다(기록을 볼 수 없으면 그대로 둠). 다른 관점의 줄로 옮긴 구절은 "찾았으나 뺌" 으로 세지 않고, "까닭은 한계" 는 그 줄이 한계에 있을 때만 붙인다. 찾기 전에 바꾼 말도 계속 찾아, 방법을 다른 일에 이은 채 지나지 않게 한다.
  - 이름이 글자까지 같은 관행이 두 그룹의 줄로 "그룹 고유 관행" 에 남아도 지나던 것. 이제 `check` 가 공통 관행 표로 옮길 줄을 보이고 돌려보낸다. 반대 근거를 찾지 않은 까닭으로 "검색을 하지 않음" 을 적은 줄도, 검색한 기록이 있으면 돌려보낸다
  - 검사를 지난 글 대신 모델이 새로 쓴 답이 나가고, 그 답에 표와 다른 말이 들어가던 것. 이제 Claude Code 에서 스크립트의 글이 마지막 답에 없으면 스킬의 Stop 훅이 한 번 막고 그 글을 돌려준다. 다른 스킬이 부른 때는 막지 않는다. 누가 불렀는지는 세션 기록으로 가려, 받지 않은 `--next` 는 쓰지 않고 부른 스킬이 빠뜨린 `--next` 는 채운다.
  - "조정" 의 까닭이 바꾼 내용만 되풀이하던 것. 까닭에 이 작업의 어느 전제 때문인지 번호로 고르게 하고, `check` 가 그 전제의 글로 바꿔 답에 넣는다. 같은 원문 구절이 공통과 고유 두 표에 있거나 적용 항목 둘이 같은 구절을 가리켜도 돌려보낸다. 검색을 했으면 반대 근거의 "찾지 않음" 은 검색 도구가 오류를 냈을 때만 받고, 검색한 말을 보여 고르게 한다. 끝내 고치지 않은 것은 답의 한계에 남긴다.
  - 원문에 있는 구절인데 닫는 따옴표 뒤에 `(항목 7)` 같은 덧말이 있으면 원문에 없다고 되풀이해 걸리던 것. 이제 덧말을 빼고 견준다. 정말 없는 구절에는 원문의 가장 가까운 글을 바꿔 넣을 글로 보이고, 두 번 청한 뒤에는 그 줄만 빼고 이어 간다
  - 조사에서 본 적이 없는 주소를 답에 적던 것(검색 결과의 도메인만 바꿔 적음). 이제 `check` 가 결과 파일의 주소를 세션 기록과 견주어, 본 적 없는 주소를 비슷한 본 주소와 함께 돌려보낸다. 끝내 고치지 않으면 주소를 지우고 그 사실을 한계에 적는다. 검색 주소는 검색어까지 견준다. 한계의 "읽지 못한 1차 자료" 나 "열지 않은 1차 자료" 에 "없음" 과 항목이 함께 있어도 돌려보낸다. 검색 결과가 기록에 남지 않는 런타임에서는 가리지 않는다
  - 남이 기고한 글을 사이트 이름의 사람이 쓴 것으로 적던 것(받은 글에서 필자를 읽어 보이고, 사람 이름으로 세운 그룹이 그 필자와 다르면 답을 내기 전에 돌려보낸다), 반대 근거에 열지 않은 쪽이나 그 쪽에 없는 내용을 적던 것(연 주소와 원문 구절이 있어야 하고, 끝내 고치지 않은 칸은 "확인하지 못함" 으로 적는다)
  - 스킬이 받는다고 적은 `--out`, `--no-questions` 를 `new` 에 붙이면 쓰는 법만 내고 끝나던 것(이제 모두 받고, 틀린 인자에는 까닭과 고친 명령을 낸다)
  - 검색 결과를 파일로 받아 두기만 하고 열지 않은 채 반대 근거를 "찾지 못함" 으로 적던 것(이제 그 파일을 읽은 명령이 뒤에 있을 때만 검색으로 세고, 읽지 않았으면 읽는 명령을 낸다. 끝내 읽지 않은 칸은 "찾지 않음(검색 결과를 파일로만 받고 읽지 않음)" 으로 적는다)
  - 스크립트가 낸 글의 앞뒤에 모델이 "보고" 나 "실행 메모" 를 덧붙여, 같은 답의 표와 어긋나는 말까지 전하던 것(이제 lfm 만 부른 차례의 마지막 답에 다른 글이 더 있으면 Stop 훅이 한 번 돌려보낸다. Codex 에는 이 훅이 없다)
  - 검사가 두 번 돌려보내자 고치지 않고 "검사를 통과하지 못했다" 는 답으로 끝내던 것(이제 lfm 을 직접 부른 차례가 글을 내지 않고 끝나면 Stop 훅이 마지막 검사가 청한 것과 칠 명령을 넣어 한 차례에 세 번까지 돌려보낸다. 웹이 막혀 끝난 때, 사용자가 그만두라고 한 때, 다른 스킬이 부른 때는 그대로 둔다)
  - 검색이 봇 확인 쪽이나 오류만 낸 것을 옳게 적은 "찾지 않음" 을 돌려보내 거짓 "찾지 못함" 으로 바꾸게 하던 것과, 하지 않은 검색어, 첫 자료를 찾은 검색, 여러 관행에 쓴 검색 한 번을 반대 근거의 검색으로 받던 것(이제 쪽을 연 뒤에 결과를 본 검색만 센다)
  - 원문을 받은 그룹을 "검색 결과로만" 보았다고 하거나, 근거 표에 있는 방법을 표에 없다고 한계에 적던 것(이제 돌려보낸다). 근거로 든 이슈가 닫혔으면 고쳐진 날짜와 PR 을 적고, "대응" 칸에는 그 쪽의 대응만 적는다
  - 두 낱말의 말로만 찾아, 받은 글이 말하는 방법을 0건이라고 적던 것("batch backfill" 로 찾아 "backfill missing data" 를 놓침). 이제 한 줄도 걸리지 않은 말은 그 가운데 드문 낱말 하나로도 찾아 그 줄을 보인다. 찾은 말의 괄호 뒤에 붙인 설명은 찾은 말로 세지 않는다.
  - 실패 표에 적은 구절은 짝으로 견주지 않아 공통 관행 0건으로 지나던 것과, 짝의 두 낱말 칸을 "다름" 으로만 채워도 받던 것. 이제 그 구절도 짝에 넣고, "다름" 이어도 두 칸이 그 구절의 낱말이어야 한다.
  - 한계에 적은 검색 횟수가 기록과 다르던 것(이제 그 횟수를 뺀다)
  - Codex 에서 받은 쪽을 저장하지 못하자(`curl: (56) Failure writing output to destination`) "조사 못 함: 연 쪽에서 본문을 받지 못함" 으로 끝내던 것. 이제 쪽은 `fetch` 로 받게 하고, 응답이 왔는데 `fetch` 로 받지 않은 `clean` 은 그 명령과 함께 두 번까지 돌려보낸다. 그래도 안 되면 까닭을 저장 실패로 적는다. 셸이 넘겨쓸 파일을 만들지 못한 것(`zsh:1: operation not permitted: <경로>`, 없는 폴더)도 연결 실패로 보지 않고, 이때는 웹이 열렸다고도 하지 않는다. 망이 끊겼으면 전처럼 바로 끝난다. `ultra-interview` 도 저장 실패를 "웹 조사 불가" 로 받지 않는다.
  - 자료를 찾은 일반 검색어를 반대 근거의 검색어로 바꿔 적고, 하지 않은 실패 사례 검색을 "검색했으나 찾지 못함" 이라 하던 것(이제 실패나 문제를 찾는 말이 든 검색만 받고, 없으면 칠 검색어를 낸다). "자료 못 찾음" 만 적은 줄에는 빈 칸을 채우라고 하지 않고 그 줄을 지우라고 한다
  - `ultra-interview` 의 `ask` 가, `lfm` 이 정말 연 주소인데 인터뷰 항목의 조사에도 썼다는 까닭으로 "연 곳 0곳" 이라 하며 돌려보내던 것. 이제 세션 기록에서 `lfm` 을 하는 동안 연 쪽을 센다. 돌려보내는 글은 몇 번 안에 글이 나오는지와, 사용자에게 묻거나 턴을 끝내지 않는다는 것을 끝에 적는다.
  - `check` 가 낸 글을 보내지 않고 답을 새로 쓰던 것. 이제 그대로 보내라는 지시가 `check` 와 `clean` 의 출력 맨 끝에 나온다.
  - 남이 쓴 글에 고른 그룹의 이름을 달아 근거로 쓰던 것. 제3자의 안내 사이트와 개인 저장소의 PR 을 "GitHub (gh-ost)" 의 것으로 적은 결과가 있었다. 이제 `check` 가 주소의 주인(호스트, 저장소의 주인)과 받은 쪽의 필자, 게시자로 가려, 확인되지 않으면 그 그룹의 글로 바꾸거나 줄을 지우게 한다. 이름을 바꿔 달아도 걸리고, 끝내 고치지 않으면 그 줄을 뺀다.
  - 틀의 안내문 "가정이면 가정이라고 적음" 이 결과에 남던 것. 틀 밖으로 옮겼고, 남으면 걸린다. 사용자가 말했는지 가정인지 적지 않은 전제는 한 번 묻는다.
  - 다른 그룹의 받은 글에도 있는 일을 한 그룹의 고유 관행이나 "자료 못 찾음" 으로 두던 것. 이제 공통 관행이 여럿이어도, 구절과 낱말이 겹치는 다른 그룹의 줄과 단계 목록을 보이고 같은 일인지 가리게 한다.
  - 구절의 바로 앞뒤 문장이 "will not work" 처럼 못 한다고 하면, 같은 쪽에서 그 제한을 푸는 옵션을 설명과 함께 보인다.
  - 그룹이 버린 방식을 그 그룹의 관행으로 올리던 것. "With triggers, ... we pay the necessary price of the additional write ..., but also ..." 에서 앞뒤를 자른 구절로 이중 쓰기를 gh-ost 의 관행이라 한 결과가 있었다. 이제 문장을 여는 조건절이나 뒤집는 뒷말이 잘린 구절은 온전한 문장으로 바꾼 줄을 보이며 돌려보내고, 조건이 있는 문장에 "늘" 을 받지 않는다.
  - 뜻을 가리는 판정에 "버림"(버렸거나 비판하는 방식, 남의 도구)을 더했다. 같은 쪽이 그 방식을 쓰지 않는다고 하면 그 문장을 보이고, 지금 그렇게 한다는 원문의 말을 붙여야 "같음" 으로 받는다. "버림" 인 줄은 관행 표와 방법 칸에서 뺀다.
- `ultra-chain`: `lfm` 이 결과를 내지 못하면 장부가 자료 조사의 `done` 을 끝없이 거부하고 `lfm` 을 다시 부르게 하던 것. 이제 많아야 두 번 돌려보내고, 이어 하기에서도 횟수가 이어진다. 그 뒤에는 단계를 끝내되 모자란 사실을 최종 보고와 과정 보고서의 "사람이 볼 것" 에 넣는다.
- `ultra-chain`: Windows 에서 기록 파일의 시각이 2ms 안팎 이르게 적히면 방금 받은 critic 좌석의 답을 앞 실행의 것으로 보고 버릴 수 있던 것. 이제 2초 여유를 두고, 좌석 루프를 시작할 때 이미 있던 에이전트는 그 여유로 들어오지 않는다.
- `wide-pptx`: 자료에 "아직 정하지 않음" 이라고 적힌 값을 덱에 옮겨 놓고, 채울 것이 남지 않았다고 답하던 것. 이제 `check` 와 `build` 가 `[확인 필요]`, 미정, 추후, TBD 같은 말이 든 자리를 슬라이드 번호, 글, 고칠 덱 파일과 함께 `채울 자리 후보:` 줄로 내고, 보고와 뒤의 답은 그 줄을 그대로 옮긴다. 낱말로 찾으므로 찾은 것이 없어도 빈 자리가 없다는 증명은 아니라고 함께 적는다.
- `docs-setup`: Windows 에서 스킬에 없는 `--scope user` 를 winget 에 붙여 설치에 실패하고, 실패한 명령의 종료 코드와 오류, 만든 `plantuml.cmd`, 바꾼 사용자 PATH, 따로 풀어 둔 JRE 를 보고에서 빠뜨리던 것. 이제 `scripts/windows-setup.mjs` 가 java, graphviz, `plantuml.jar`, 래퍼 `plantuml.cmd`, 사용자 PATH 를 한 번에 갖추고, 명령과 종료 코드와 오류의 마지막 줄, 보고에 그대로 옮길 줄을 낸다. 관리자 권한이 없으면 winget 을 돌리지 않고 사용자가 칠 명령을 낸다.
- `ralph-qa`: 고칠 것이 없고 흔들린 게이트를 더 돌리는 일만 남았는데 `ITERATE(한도 소진, 원인 gate)` 로 끝내거나 새 반복을 돌라고 하던 것. 이제 `report` 가 같은 반복에서 더 돌릴 게이트와 횟수를 알린다. 실패했거나 돌리지 않은 게이트가 있으면 전처럼 한도에서 끝난다.
- `visual-ralph`: 모델에 따라 갈리던 세 가지. 이제 새 도우미 `visual-loop.mjs` 가 판정하고 다음 할 일을 낸다.
  - 그림 크기에서 읽은 화면 크기를 승인으로 적고 묻지 않은 채 구현하던 것. 이제 `approve` 가 사용자 말 원문에 화면 크기의 두 수가 있거나 물은 뒤에 새 답이 왔을 때만 승인을 적고, 아니면 물을 문장을 낸다. 승인한 말은 보고에 그대로 나온다. 구현을 맡기기 직전과 맡은 쪽이 고치기 직전에 `next` 로 승인을 다시 확인한다.
  - 판정이 없는 스샷을 두고 완료하던 것. 이제 `next` 가 빠진 판정을 이름으로 대고, 판정받은 스샷과 화소가 똑같으면 그 판정을 근거와 함께 이어 적는다. 판정은 그때의 스샷과 레퍼런스에만 맞는다. `report` 가 마침 보고를 완성하고, 검토자의 승인과 시험의 종료 코드가 없으면 `미완료` 로 적는다.
  - 판정자가 어림한 크기로 고치느라 점수가 84 에서 멈추던 것. 비교 결과가 차이 난 자리의 크기만 적어, 20px 인 점을 21px 로 읽었다. 이제 `png-diff.mjs` 가 면의 크기, 선 두께, 모서리 반지름과 글자 크기에 곱할 값, 옮길 px 를 재고, 다음 편집은 그 값을 판정자의 말보다 먼저 쓴다.
- `wide-pptx`: 막대와 꺾은선 차트에 눈금만 있고 값이 보이지 않던 것. 이제 PPTX 와 HTML 모두 막대와 점 옆에 값을 소수까지 적는다. 항목이나 계열이 많거나 값이 가까워 겹치면 값 글자를 빼고 경고한다. 원 차트는 그대로다. PPTX 의 진한 눈금선은 HTML 과 같은 옅은 회색으로 바꿨다.
- `docs-setup`: 다시 돌릴 때마다 `~/.bashrc` 에 같은 PATH 줄이 또 붙던 것. 이제 PATH 나 `~/.bashrc` 에 이미 있으면 붙이지 않는다. 시스템 `python3` 의 유무와 판은 설치 전 값이 아니라 설치 뒤에 다시 본 값으로 보고한다.
- `setup-java`: Rocky 8 에서 JDK 21 을 설정하고 나면 인증서 도구 `keytool` 과 `jcmd` 가 `/usr/bin` 에서 사라지던 것. 이제 꾸러미가 등록한 것을 덮어쓰지 않고 `java` 와 `javac` 를 21 로 고르기만 하며, 검증에서 `keytool` 도 확인한다. 이미 사라진 PC 를 되살리는 방법도 적었다.
- `setup-java`: Ubuntu 에서 `java` 만 21 로 바꾸고 `javac` 와 `keytool` 은 옛 버전에 남을 수 있던 것. 이제 Ubuntu 와 Debian 모두 셋을 묻지 않고 함께 바꾼다. Rocky 의 `JAVA_HOME` 은 `dnf update` 뒤에도 남는 경로로 적고, 다시 돌리면 `~/.bashrc` 에 적힌 옛 값도 고친다.
- `ultraqa`: 흔들리는 시험 분류를 "결정적 함수" 라는 까닭으로 빼고도 `ULTRAQA COMPLETE` 로 끝나던 것. 이제 시험처럼 행동을 재는 목표에서는 정상, 잘못된 입력, 오도하는 출력, 흔들림을 뺄 수 없고, 흔들림 행은 같은 작업 트리에서 목표 명령을 3번 돌린 기록이 있어야 한다. 목표가 `--build`, `--lint`, `--typecheck` 뿐이면 전처럼 까닭을 적고 뺄 수 있다.
- `ultraqa`: 보고서를 답에 싣지 않거나 줄여 쓴 채 실행 폴더를 지워, 관측한 명령과 신고의 구분을 볼 길이 없던 것. 이제 스크립트가 기록에서 보고서를 만들어 `~/.cache/ultraqa-reports/` 에 남기고, 답에는 짧은 요약과 그 경로를 싣는다. 실행기 없이 손으로 돌린 명령은 신고에만 적고, 받지 못한 칸은 "기록 없음" 으로 적는다. 보고서를 쓰지 못하면 실행 폴더를 지우지 않는다.
- `ultraqa`: 진단 에이전트를 기다리려고 건 깨우기 예약이 보고 뒤에 울려 엉뚱한 답이 보고를 덮거나, 진단이 오기 전에 고치던 것. 이제 진단의 답을 도구 결과로 바로 받은 뒤 고치고, 예약을 걸지 않는다.
- `ultraqa`: 흔들림을 보려고 세 번 돌릴 때 `--iter` 를 1, 2, 3 으로 올려 순환을 세 번 쓴 것으로 세던 것. 이제 `status` 가 돌릴 명령을 횟수와 함께 완성해 낸다. 같은 명령을 여러 번 돌려 본 같은 실패도 보고에서 1건으로 센다.
- `ultraqa`: Git Bash 가 없는 Windows 에서 `status` 가 다시 돌리라고 낸 명령이 큰따옴표를 잃거나 `'` 가 든 경로에서 깨지던 것. 이제 명령을 다시 적지 않고 기록의 게이트와 번호로 돌리며(`--again tests:3`), 경로를 Git Bash 와 PowerShell 이 모두 읽는 꼴로 적는다.
- `ultraqa`: 저장소를 건드리지 않고 `sleep` 의 시간 제한만 잰 하네스로 멈춘 명령 행을 통과시키던 것. 이제 명령과 하네스에 저장소의 파일도 목표 명령도 없으면 `COMPLETE` 를 막고 까닭을 묻는다. 보고의 찾은 실패에서 하네스가 따로 남긴 기록과, 저장소를 고치지 않고 통과로 바뀐 행을 나누고, 흔들림 확인으로 돌린 횟수와 행 수를 함께 적는다.
- 계획 검토자가 요청에 없는 동시 실행이나 전원 끊김을 막음으로 내 합의가 5회 안에 끝나지 않던 것을 고쳤습니다. 이런 사정은 요청, 저장소 문서, 이미 있는 코드가 다루거나 보통 일어나는 제품일 때만 막음입니다. 기준은 `ralph-qa` 의 `rules-for-review.md` 한 파일에 있고, `all-in-one`, `ultra-init`, `ultra-chain`, `rfp-author`, `front-qa` 가 계획 옆에 사본을 두어 검토자가 직접 읽습니다. `ralph-qa` 의 검토자도 같은 기준을 씁니다. `ultra-init` 은 영어 스킬을 거친 뒤에도 한국어로 답하고, `all-in-one` 과 `ultra-init` 은 안쪽 스킬이 끝난 뒤 할 일을 그 인자에 함께 넘깁니다.
- `ultra-chain` 이 계획 단계의 안쪽 스킬 뒤에 연쇄를 잊고 바로 구현하거나, `--auto` 인데 사용자에게 묻고 끝나던 것을 고쳤습니다. `chain-ledger.mjs` 가 단계를 시작할 때 안쪽 스킬의 인자 끝에 붙일 글(`handoff`)을 내고, `show` 는 지금 단계에 남은 일(`next`)을 함께 냅니다. `init --auto` 는 `run.json` 에 남습니다.
- `rfp-author` 가 OMC 가 없는 세션에서 별도 검수를 빼고 `.docx` 를 만들던 것을 고쳤습니다. OMC 의 에이전트가 없으면 `general-purpose` 로 검수하고, 검수 답을 받은 뒤에 변환합니다.
- `editable-motion-graphic`: 확인 에이전트를 기다리는 동안 말한 영상 용량, 길이, 새로 그린 장 수가 마지막 답에서 빠지고, 화면의 글자를 바꿔도 대체 글에 옛 글자가 남던 것. 이제 `build` 가 보고에 옮길 줄을 내고, 대체 글만 고친 `build` 도 영상을 만들 때 새로 그린 장 수를 함께 낸다. 글자를 바꾼 뒤 확인을 건너뛰던 것도 고쳤다. 새 명령 `report` 는 지금 결과를 본 에이전트의 `APPROVE` 를 받아야 보고를 완성하고, 확인하는 에이전트는 서버를 띄울 수 있는 유형으로 정했다.
- `play-qa`: 시작과 일시정지가 한 줄에 적힌 게임에서 되는 시작 키를 결함으로 적고, 게임에 들어가는 도중 브라우저가 죽으면 나머지 줄을 해 보지 않은 채 보고하고, 한 안내의 단추 둘이 안 되는 것을 1건으로 세던 것. 휴대폰에서 오른쪽으로 끌면 브라우저의 손짓 뒤로 가기로 게임을 떠나고, 이렇게 재지 못한 줄을 결함으로 받고, 별이 받침에 닿은 장을 두고도 점수 결함을 놓치던 것. 이제 안내 한 줄을 조작마다 나눠 읽고 확실히 읽지 못한 부분은 한계에 적으며, 다음 실행이 이어서 해 보고, 결함은 단추마다 센다. 손짓 뒤로 가기를 끄고, 재지 못했거나 다른 주소로 옮겨 간 줄은 결함으로 받지 않으며, 조작 뒤의 멈춤은 되풀이해도 멈추고 그대로 두면 멈추지 않을 때만, 그대로 두어도 멈추는 것은 줄이 여럿이어도 한 건의 결함으로 센다. 게임 화면 밖을 끌어 페이지만 밀린 줄은 안에서도 끌어 보고, 되면 자리를 고치게 한다. 움직이던 것이 닿는 자리에서 사라진 장을 크게 보여 주고, 확인하지 못했다고 하려면 그 장마다 본 것을 적게 한다. 떨어지는 것이 판마다 다른 게임에서 우연히 겹친 자리를 조작의 변화로 세던 것도 고쳐, 다섯 판에서 되풀이된 것만 센다. 떨어지는 것이 조작하는 것의 자리까지 지나가거나 놀이판을 거의 다 덮어 움직인 것을 그대로로 잰 줄은 그림에서 본 자리를 적어야 됨 이나 결함 으로 받는다. 안내의 단추가 없는 페이지로 간 것은 까닭을 적으면 결함으로 받는다. 그림의 작은 글자를 잘못 읽고 오타라며 결함으로 세던 것도 고쳐, 화면에서 본 것은 종류와 자리를 적게 하고 확대한 그림으로 다시 보게 한다. 글자 내용은 결함으로 세지 않고 확인할 것으로 적는다. 게임 화면 밖인지는 캔버스의 실제 자리로 본다.
- `editable-motion-graphic`: 확인 에이전트를 기다리는 동안 말한 영상 용량, 길이, 새로 그린 장 수가 마지막 답에서 빠지고, 화면의 글자를 바꿔도 대체 글에 옛 글자가 남던 것. 이제 `build` 가 보고에 옮길 줄을 완성해 내고, 대체 글만 고친 `build` 도 영상을 만들 때 새로 그린 장 수를 함께 낸다.
- `ultra-chain` 의 마지막 답에서 `headline`, 단계 표, ralph-qa 의 게이트 블록과 판정 줄이 빠지던 것을 고쳤습니다. `chain-final.mjs` 가 기록에서 최종 보고를 완성해 내고 그 글을 그대로 보냅니다. 기록에 없는 것은 "기록 없음" 으로 적습니다. 받지 않는 입력의 거부는 수용 기준으로 적게 했습니다. 거부하지 않은 입력이 다른 뜻의 값으로 저장되던 일을 막습니다.
- `persona-feedback-ui`: Codex 에서 확인의 물음을 보낸 뒤 턴을 끝내지 않고 `sleep` 으로 답을 두 시간 가까이 기다리던 것. 이제 `checkpoint open` 의 마지막 줄이 답을 바로 돌려주는 질문 도구가 아니면 턴을 끝내라고 알린다.
- `arch-diagram`: Java 가 그릴 한글 글꼴이 없어 한글이 모두 네모인 PNG 를 "한글 깨짐 없음" 이라고 보고하던 것. 이제 렌더 전에 `check-hangul.mjs` 가 같은 Java 와 PlantUML 로 그려 보고, 깨지면 이 PC 에서 쓸 수 있는 글꼴을 알리거나 설치할지 묻게 한다.
- `setup-sandbox`: Claude Code 의 샌드박스를 먼저 켠 뒤 Bash 가 모두 막혀(종료 71) 검증을 하지 못하고, 돌지 않은 확인을 근거로 `codex` 가 설치되어 있지 않다고 보고하던 것. 이제 샌드박스 설정은 설치와 검증이 끝난 뒤 마지막에 쓰고, 이미 다른 macOS 샌드박스 안이면 쓰지 않는다. 새 `setup-check` 가 새 터미널에서 잰 글을 완성해 내고, 돌지 못한 확인은 "미확인" 으로 적는다. 되돌리는 법도 알린다. 이미 샌드박스 안인 세션에서 다시 재면, 겹쳐 띄우지 못한 `bwrap` 과 `codex sandbox` 를 "안 되는 것" 이 아니라 "미확인" 과 새 터미널에서 칠 명령으로 적는다.
- `vertical-pptx-setup`, `motion-graphic-setup`: 설치 전 확인의 오류를 설치 실패로 보고하던 것. 이제 실제로 돌린 설치 명령이 실패한 것만 적고, 없으면 "실패한 설치 없음" 이라고 적는다. `vertical-pptx-setup` 은 `sudo` 가 없는 Windows 를 관리자 권한이 없는 것으로 보고하지 않는다.
- `deep-research`: 웹을 열 수 없을 때의 답에 확인하지 않은 구현 위치와 옵션 이름을 "다시 하려면" 뒤에 붙이던 것. 이제 `research-report.mjs offline` 이 해 본 것과 받은 오류만 받아 글을 완성하고, 다시 하는 방법은 고정된 말로 낸다. 보고서의 근거 대목은 표 밖의 목록으로 옮겨, 코드의 `|` 가 바뀌지 않고 글자 그대로 나온다.
- `deep-research`: Codex 에서 받은 쪽을 저장하지 못한 것(`curl: (56) Failure writing output to destination`)을 "웹 조사 불가" 로 답하던 것. 이제 `offline` 이 저장 실패를 연결 실패로 받지 않고, 연결되지 않았다는 주소를 직접 열어 응답이 오면 조사를 이어 가게 한다. 셸로 쪽을 열 때는 저장할 자리를 스크립트가 정하는 `fetch` 를 쓰게 했다.
- `deep-research`: 검색에 정반대의 보고가 있는데 열지 않고, 공식 문서 한 쪽만 읽고 답하던 것. 이제 주장이 모두 한 호스트에만 기대거나 "열지 않음" 이라고 적은 자료가 남으면 `check` 가 열어 보라고 돌려보낸다. 받지 못했으면 그 주소와 받은 오류를 적고 끝낸다. 3번 알려도 열지 않으면 보고서의 한계에 남은 건수를 적는다. 검증자가 열지 않은 자료를 단서로 달고 "유지" 라고 한 표는 받지 않는다. 검색 도구가 없는 Codex 세션과 검증자에게는 GitHub 이슈와 위키백과를 찾는 명령을 완성해 알린다.
- `lfm`: 받은 쪽의 기능 목록에 "Instant rollback ..." 이 있는데 되돌리기를 "자료 못 찾음" 으로 적던 것과, 출처 없이 "이 제어는 gh-ost 류에만 있으므로" 를 적용 항목의 까닭으로 쓰던 것. 이제 못 찾았다는 방법의 이름이 받은 쪽의 절 제목이나 목록에 있으면 그 줄을 보이고, 다른 일이라면 까닭을 적어야 지나간다. 까닭은 구절과 함께 답에 나온다. 도구를 두고 "X 에만 있다", "X 만 지원한다", "X 에는 없다" 고 했는데 받쳐 주는 구절이 없으면 돌려보낸다. 저마다 두 번까지이고, 그 뒤에는 한계에 적는다.
- `lfm`, `deep-research`: Windows 에서 받지 못한 까닭의 끝에 보이지 않는 줄 끝 글자(CR)가 남던 것.
- `rfp-author`: 〈OPEN〉 이 48곳인데 표의 칸을 빼고 세어 22곳이라고 답하고, 검수 지적 17건 가운데 둘이 남았는데 모두 반영했다고 적던 것. 이제 `vendor-check.mjs` 가 〈OPEN〉 을 표의 칸까지 세고, `--findings` 로 지적마다의 처리(반영함, 반영 안 함과 까닭)를 원고와 견준다. 답에는 그 출력의 줄만 옮긴다.
- `rfp-author`: 직발주(기본 모드)의 제안요청서가 공공 입찰의 틀을 따라가 기술 요구사항, 비기능 요구사항, 납품 범위 절 없이 나오던 것. 틀을 기본 모드의 10절로 바꾸고, 공공 입찰의 틀은 `rfp-skeleton-public.md` 로 나눠 배점표와 함께 고르게 했다. `vendor-check.mjs` 가 빠진 절의 이름을 알린다(공공 입찰은 `--public`).
- `rfp-author`: 업체에 보낼 제안요청서에 산출물의 합격 조건이 없고, 요구사항이 "제안한다" 로만 끝나고, "메모의 사업 목적", "사용자 지정 6개월", "(결재 전)", "법무팀 검토 중" 같은 내부 말이 남던 것. 골격에 `산출물 | 검수 방법 | 합격 조건` 표와 요구사항의 확인 방법 열을 두고 출처 열을 뺐다. 새 `vendor-check.mjs` 가 남은 내부 말과 빈 검수 표를 줄 번호로 알린다.
- `ralph-qa` 가 저자가 지어낸 답 파일(판정 줄뿐)을 좌석의 답으로 적고, 바로잡을 길이 없어 멈추던 것을 고쳤습니다. `verdicts --from` 이 하위 에이전트의 기록에서 좌석마다의 답을 스스로 찾고, `prepare` 가 그 명령을 완성해 냅니다. 기록이 있는 세션에서는 파일로 준 답을 받지 않고 대신 부를 명령을 돌려줍니다. 파일로 잘못 준 승인은 다시 주면 바뀌고, 반대는 승인으로 바뀌지 않습니다. `prepare` 와 `verdicts` 는 다음에 칠 명령을 함께 냅니다.
- `ralph-qa` 와 Codex `ralph` 가 바뀌지 않은 자리의 시험 약점을 반복마다 하나씩 새로 내어 한도까지 끝나지 않던 것을 고쳤습니다. 첫 반복에 모두 내고, 다음 반복부터는 앞 지적을 고친 자리와 바뀐 코드나 시험의 약점만 막습니다. 나머지는 참고로 적고 보고에 모읍니다. 요청이나 기준을 실제로 어긴 것과 데이터 손실 등은 어느 반복에서든 막습니다.
- `/banker:front-qa`: 완료 보고의 근거가 `:24` 처럼 파일 이름 없이 나가고, 레퍼런스와 달랐던 차례를 맞춰 놓고도 알리지 않던 것. 이제 `front-qa-report.mjs` 가 채운 자료를 검사해 완성된 보고를 낸다. 근거의 파일과 줄이 실제로 있는지 보고, 레퍼런스와 견줄 항목(목록의 차례 등 5개)을 빠짐없이 묻고, 계획 검토의 회차와 판정 줄은 세션 기록에서 읽는다. 끝내지 못했으면 모자란 것을 적은 미완료 보고를 낸다. Codex 의 npm 설치와 플러그인에도 함께 들어간다.
- `/banker:front-qa`: 계획만 본 Architect 와 Critic 이 구현도 승인했다고 보고하고, 고치기 전 코드의 동작을 틀리게 적던 것. 이제 보고의 `구현 검토` 칸에 실제로 구현을 본 검토자의 이름과 판정 줄만 세션 기록에서 옮기고, 레퍼런스와 견준 것은 고치기 전 커밋, 레퍼런스, 지금 코드의 `파일:줄` 을 따로 받아 검사한다.
- `/banker:front-qa`: 저장소에 있는 도구로 시험할 수 없는 화면 조작 한 줄 때문에 계획이 5회 모두 막혀 구현하지 못하던 것. 이제 `review-rules.mjs` 가 검토 기준 파일에 이런 부분은 막지 않고 확인하지 못했다고 적는다는 규칙과, 새 패키지 없이 입력 처리를 시험하는 방법을 넣는다.
- `/banker:front-qa`: 구현 검토자가 판정을 보류하거나 답 없이 끝나면 완료 보고가 그 검토자를 빼고 "구현을 본 검토자는 아래가 전부임" 이라고 적던 것. 이제 `판정 줄 없음(보류)` 나 `판정 줄 없음(답 없음)` 으로 보인다. 그런 검토자가 마지막이면 완료 보고를 내지 않고 그 단계로 돌아가며, 뒤에 다른 검토자가 승인했으면 통과한다.
- `/banker:front-qa`: 구현과 검토 승인이 모두 끝났는데 `omc ralph closeout` 이 거부하면 충족표도 없이 미완료로 끝나거나, 모델이 `architectVerified` 를 손으로 `true` 로 적던 것. 이제 `ralph-signoff.mjs` 가 구현을 본 마지막 검토자의 승인 기록이 있고 그 뒤 코드가 바뀌지 않았을 때만 적는다. closeout 이 그래도 거부하면 완료 보고에 알림 한 줄로 남기고 보고는 그대로 낸다.
- `ultra-init`: `all-in-one` 과 같은 까닭으로 `ralph` 를 끝맺는 차례를 정했다. 승인 기록, closeout, `cancel`, 요약 차례이고 마지막 답은 요약이다.
- `all-in-one`: `omc ralph closeout` 이 거부하면 승인을 손으로 채우거나 멈추던 것. 이제 `ralph-signoff.mjs` 로 검토자의 승인 기록만 옮기고, 거부된 줄은 마지막 보고에 적는다. `cancel` 의 정리 글로 끝내지 않는다.
- `visual-ralph`: 보고를 낸 뒤 OMC 의 Stop 훅이 막아 `cancel` 의 정리 글이 마지막 답이 되던 것, `omc ralph closeout` 이 거부하자 OMC 의 안쪽 함수를 불러 승인을 스스로 적던 것, 색과 간격이 값 그대로 남아도 완료로 끝나던 것.
  - 끝의 차례를 승인 기록(`ralph-signoff.mjs`), closeout, `cancel`, 보고로 정했다. `ralph` 가 켜져 있으면 `report` 가 보낼 글을 내지 않는다. closeout 이 거부하면 그 줄을 `--closeout` 으로 보고에 싣는다.
  - 90점이 나와도 이 작업이 더한 색이나 간격이 세 가지 이상 값 그대로이고 이름을 쓴 곳이 하나도 없으면 `next` 가 할 일로 낸다. CSS 변수, Sass 변수, Tailwind 눈금, 테마 파일을 이름으로 본다. 값 그대로가 맞는 저장소면 까닭을 `--tokens` 로 적고, 보고에 실린다.
- `/banker:front-qa`: OMC 의 `ralph` 가 켜진 채 완료 보고를 내면 Stop 훅이 막고, 그 뒤 `cancel` 의 정리 글이 마지막 답이 되던 것. 이제 `ralph` 가 켜져 있으면 보고 스크립트가 보낼 글을 내지 않고 `cancel` 부터 하게 한다. `ralph-signoff.mjs` 는 `ralph` 를 시작한 뒤의 검토자를 보고, 저장소의 `.omc/prd.json` 도 찾으며, 끝낸 이야기에 빠진 `completionCriteriaRevision` 을 채운다.
- `/banker:front-qa`: Claude Code 에서 검토자가 승인한 뒤 코드를 고치고도 그 승인으로 완료를 보고하던 것. 이제 승인 뒤에 바뀐 파일이 있으면 다시 검토받게 한다.
- `persona-feedback-ui`: 문안 합의를 마친 뒤 비용이 크다며 계속할지 묻고 턴을 끝내, 제시본도 개선본도 없이 끝나던 것. 이제 비용은 확인 1에서 알리고, 그 뒤의 명령은 출력 끝에 다음 단계와 다음에 묻는 자리(확인 2)를 알린다. 확인 2 뒤에는 마감까지 묻지 않는다.
- `ultra-chain`: 5단계에서 반대한 critic 좌석에 같은 회차에 다시 물어 받은 승인만 기록에 남아, 고치지 않은 반대가 승인으로 바뀌던 것. 이제 `chain-ledger.mjs` 가 좌석의 판정을 하위 에이전트의 실제 답에서 읽고, 한 회차에서 처음 반대한 답을 그 회차의 판정으로 남긴다. 반대는 고친 뒤 다음 회차에서만 풀린다. 하위 에이전트의 기록이 있으면 손으로 적은 판정이나 지어낸 답은 받지 않는다. 이미 만든 실행 폴더는 전처럼 이어 간다.
- `ultra-chain`: 이어 할 때 Codex 에서도 하위 에이전트의 완료 알림을 기다리라고 하던 것. Codex 는 끝나도 세션을 다시 부르지 않으므로, 같은 턴에서 끝날 때까지 기다리라고 런타임별로 적었다.
- `ralph-qa`: 한 세션에서 두 번째로 돌릴 때, 앞 실행의 검토자가 낸 승인을 이번 검토자의 답으로 적으라고 안내하던 것. 이제 이번 회차의 폴더를 받은 검토자만 찾고, 보여 주는 목록에서도 다른 실행의 검토자를 뺀다. Claude Code 가 띄운 `codex exec --ephemeral` 처럼 두 런타임이 겹친 실행에서 바깥 세션의 기록 때문에 끝낼 수 없던 것도 고쳤다. 같은 검토자의 다른 에이전트가 아직 돌면 끝난 쪽의 승인만 적지 않는다.
- `ralph-qa`: `--gates` 없이 고친 뒤 아무도 시험을 돌리지 않아, 떨어지는 시험을 둔 채 끝날 수 있던 것. 이제 고칠 때마다 저장소에 적힌 시험 명령을 돌리고, 그 결과나 돌리지 않은 까닭을 보고의 `저자 시험(신고, 게이트 증거 아님)` 줄(`report --author-tests`)에 적는다.
- `ralph-qa`: 검토자가 결함을 회차마다 하나씩 내어 5회 안에 끝나지 않던 것. 이제 찾은 막음을 첫 답에 모두 내게 하고, 둘째 회차부터 시험의 약점은 변경이 새로 만들었거나 더 약하게 한 것과 새로 더한 기준의 것만 막는다. 함께 지킬 수 없는 두 문장은 한쪽을 지켰으면 참고다. 요청이나 규칙을 어긴 것, 데이터 손실, 크래시는 어느 회차에서든 막는다.
- `ralph-qa`, `all-in-one`: 한도가 남았는데 고칠 수 있는 지적을 "설계 결정" 이라며 사용자에게 넘기고 끝내던 것. 이제 `report` 가 끝나지 않은 회차에는 보고 대신 다음 명령을 낸다. 요청 범위를 넘었다는 지적은 변경을 요청대로 좁혀 풀고, 그것 때문에 계획을 다시 승인받지 않는다. 승인이나 권한처럼 사용자만 줄 수 있는 것이 없을 때만 `report --user-decides` 로 끝내며, 통과가 아니다.
- `ralph-qa`: `CLAUDE_CODE_SUBAGENT_MODEL` 이 세션과 같은 모델인데도 세션 모델 좌석이 아니라며 `APPROVE` 를 `INCONCLUSIVE` 로 바꾸던 것. 이제 `report` 가 좌석과 세션이 실제로 돈 모델을 기록에서 읽어 견주고, 다른 좌석만 정족수에서 뺀다. 결과는 보고의 `백본(선언)` 줄에 적는다.
- `ralph-qa`: 한 답에 같은 반대 판정 줄이 두 번 있으면 판정이 없는 답으로 보고, 같은 회차에 다시 물어 받은 승인만 세던 것. 이제 그 반대를 그 회차의 판정으로 적는다.
- `ralph-qa`, `all-in-one`, `ultra-init`, `ultra-chain`: 프로그램 혼자 쓰는 자료 파일에 드문 값(가장 큰 정수 id, 모르는 키, 줄바꿈)을 손으로 넣은 때를 회차마다 하나씩 막아 5회를 다 쓰고 `INCONCLUSIVE` 로 끝나던 것. 이제 요청, 수용 기준, 저장소 문서가 그런 파일을 말할 때만 막고 그 밖은 참고로 적는다. 보안 문제, 이미 있던 자료를 거의 다 잃는 때, 밖에서 받는 입력은 전처럼 막는다.
- `ralph-qa`: `report --plan-by` 의 글에 계획 파일의 경로가 이미 있으면 `계획:` 줄에 같은 경로가 두 번 나오던 것.
- `ralph-qa`: `spec.md` 에 게이트 기록 `evidence.md` 를 적으면 저자가 적은 앞 검토의 승인까지 출처-독립 좌석이 읽던 것. 이제 `reported` 줄은 이름이 다른 사본에서도 빼고 싣는다. `.omc`, `.omx` 의 계획 파일이 실린 회차는 `prepare` 가 알리고, 보고의 프레이밍 축이 저절로 `⬜` 가 된다.
- `ralph-qa`: 마지막 판정 뒤에 파일을 고치고 게이트를 다시 돌리면, 검토자가 보지 않은 트리를 보고가 "(판정 시점과 같음)" 으로 적던 것. 이제 `report` 가 검토자에게 준 때의 파일과 견주어 `좌석이 보지 않은 변경 있음: <파일>` 줄을 내고 그 말을 바꾼다. `APPROVE` 뒤에 고친 때도 같다. 한도를 다 쓴 뒤에는 고치지 않고 남은 blocker 를 보고에 적게 했다.
- `ralph-qa`: `report` 의 까닭 자리에 "없음" 을 적으면 진짜 까닭으로 받아, 게이트 없이 보고가 나오거나 회차가 남았는데 "사용자 결정 대기" 로 끝나던 것. 이제 "없음", "-", "해당 없음" 같은 값은 주지 않은 것으로 본다. 같은 저장소에 게이트를 돌린 기록이 있는데 `--no-gates` 를 주면 한 번 돌려보내고, `--user-decides` 는 그 반복의 blocker 를 돌려받은 뒤에만 쓰인다.
- `ralph-qa`: 검토를 한 번 돌고도 `report --same-issue` 를 주면 "같은 이슈 3번" 으로 끝나던 것. 이제 판정이 기록된 반복이 3회가 안 되면 받지 않고, 돈 횟수와 다음 반복에서 부를 명령을 낸다.
- `ralph-qa`: Windows PowerShell 5.1 에서 `report` 와 `verdicts` 가 돌려준 명령을 그대로 부르면, 까닭에 든 큰따옴표가 지워져 명령이 깨지던 것. 이제 Windows 에서는 그런 글을 명령에 다시 적지 않고 `<까닭>` 자리로 두며, 따옴표 없이 적으라고 알린다.
- `ralph-qa`: 실패했다가 통과한 게이트를 몇 번 더 돌려야 할 때 `report` 가 횟수만 말해, 명령을 다시 적다가 다른 명령으로 돌 수 있던 것. 이제 앞 기록의 번호로 돌리는 명령(`run --again <번호>`)과 이어 부를 `gate` 명령을 그대로 낸다.
- `ralph-qa`: `--no-gates` 의 까닭에 적은 저자의 시험 결과가 출처-독립 검토자의 지시 파일에 들어가던 것. 이제 그 검토자에게는 까닭 없이 `게이트: 선언 없음` 만 준다. 다른 검토자의 지시와 보고에는 전처럼 까닭이 남는다. 저자의 시험 결과는 `report --author-tests` 로만 준다.
- `ralph-qa`: 저자가 결함을 스스로 고친 뒤 검토자를 띄우지 않고 "원하시면 돌리겠다" 며 끝내던 것. 이제 `init` 이 이어 할 일과 경로를 채운 `prepare` 명령을 내고, 검토자가 판정한 것이 없는 폴더를 `cleanup` 으로 지우면 이 스킬이 그렇게 끝나지 않는다는 말과 이어 할 명령을 낸다. 지우는 일은 막지 않는다.
- `single-mockup`: 독립 검토와 한글 검수를 하지 않고 넘길 파일을 만들거나, 검토자에게 저자의 장부를 주거나, 반대가 남았는데 합의한 것처럼 끝내던 것. 이제 새 `handoff.mjs` 가 좌석 여섯의 지시를 만들고, 하위 에이전트의 기록에서 판정을 읽고, 1묶음 답과 검사와 판정이 다 있을 때만 `handoff.sha256` 과 마지막 글을 낸다. 모자라면 다음에 할 일을 알린다. 하위 에이전트를 띄울 수 없으면 확정하지 않았다고 적은 글을 낸다. 손으로 쓴 목록을 통과시키던 `workdir.mjs sha256` 은 없앴다.
- `single-mockup`: 받는 팀 안내의 고정 문구가 목업의 사실과 달라(그림과 글꼴이 없는 112KB 파일에 "그림, 글꼴이 모두 들어 있습니다", "몇 초 걸릴 수 있습니다") 검토자들이 고친 문장을 틀대로 되돌리라고 하던 것. 이제 `handoff.mjs` 가 빌드, 검사, 비교 보고의 값으로 안내의 초안을 내고, 작성자는 남은 칸만 채운다. 검토자는 틀이 아니라 산출물의 사실로 판정한다. 좌석을 띄울 때 줄 맨 앞의 이름을 빼면 답을 찾지 못해 10회차까지 되풀이하던 것도 고쳤다. 반대가 나온 회차는 5회까지이고, 닿으면 남은 반대를 적은 글로 끝낸다.
- `ultra-interview`: 항목이 모두 확정됐는데 전문가 작업 방식 조사가 모자라다며 마지막 글을 내지 않아, 어느 쪽으로 할지 되묻고 끝나던 것. 이제 `final` 은 막지 않고, 조사를 마치지 못한 사실과 세션 기록에서 센 주소와 받은 결과를 적은 글을 낸다. 더 조사하라고 돌려보내는 자리는 `ask` 이고, 고치지 않고 다시 실행하면 한 번 더 돌려보낸다.
- `ultra-interview`: 가정과 원문의 뜻을 견주라는 안내가 글을 고칠 때마다 다시 나와, 스크립트의 글이 한 번도 나가지 않고 손으로 쓴 글이 나가던 것. 이제 견주기는 글 하나에 한 번이고, 돌려보내기는 모두 합쳐 다섯 번까지다. 그래도 고쳐지지 않은 것은 글의 "확인하지 못한 것" 과 그 줄에 드러내고, 마지막 글의 판정은 통과가 아니라 미달로 낸다. 질문 턴의 글을 낸 적이 없는 `final` 은 막지 않고 그 글을 낸다.
- `ultra-interview`: 한국 법령 쪽을 `curl` 로 열면 조문이 비어 있어, 법을 근거로 한 가정을 내지 못하던 것. 이제 조문이 글로 오는 국가법령정보센터의 주소를 다음 차례와 돌려보내는 글에 알린다. 고시 같은 행정규칙은 이 주소로 오지 않아 전처럼 다른 자리를 연다.
- `ultra-interview`: 셸로 쪽의 머리말만 받고(`head -c 1500`) 조사 표에 "본문을 열어 확인" 이라고 적어도 지나가던 것. 이제 세션 기록에서 받은 글을 보고, 본문이 없으면 본문을 글로 받는 명령 `interview.mjs fetch` 를 알리며 돌려보낸다. 그래도 받지 못한 쪽은 "본문 확인 못 함" 으로 나온다.
- `setup-persona-feedback`: 네트워크로 전체 데이터를 쓰면서 동봉 묶음의 설명(3,000명, 열 10개)을 그대로 쓸 출처 글로 주던 것. 이제 `use` 와 `list` 가 지금 고른 원천(네트워크, 동봉 묶음, 등록한 묶음)에 맞춘 출처 글을 완성해 끝에 내고, 그 글을 그대로 옮기게 한다. 묶음에서 뽑은 패널의 "바꾼 것" 도 전체 데이터에서 바로 고른 것처럼 적지 않고 묶음의 인원을 적는다.
- `visual-ralph`: 스크린샷을 찍는 법이 없어, Windows 에서 시스템의 Chrome 이나 Edge 를 되풀이해 띄우다 사용자의 계정이 잠길 수 있던 것(153 이상은 새 프로필로 뜰 때마다 빈 암호 로그온을 시도한다). 이제 `shot.mjs` 가 이미 깔린 브라우저를 찾아 찍는다. 그 시도를 하지 않는 chrome-headless-shell 을 먼저 쓰고, 전체판은 시도하지 않게 한 프로필로 띄운다. 저장소에 스크린샷 도구가 있으면 그대로 그것을 쓴다.
- `theme-selection`: 실제 화면을 볼 때 브라우저를 띄우는 법이 없어, 위와 같은 까닭으로 Windows 사용자의 계정이 잠길 수 있던 것. 이제 브라우저 도구가 없으면 같은 `shot.mjs` 로 테마 고르기, 모드 버튼, 새로고침을 한 번에 돌리고 화면을 찍는다.
- `visual-ralph`: 보고를 손으로 다시 써서 없는 보고 파일이나 하지 않은 일을 말하던 것. 이제 `report` 가 보낼 글을 표지로 감싸 내고 아티팩트 폴더의 `report.md` 에도 남긴다. 점수가 모자라 멈출 때 쓸 명령은 `next` 가 알린다. 앞 스샷의 판정이 없으면 뒤 스샷은 재지 않고, 판정 전에 다음 스샷을 찍었으면 보고에 적는다.
- `/banker:front-qa`: Codex 의 대체 계획 절차에서 Architect 가 막은 계획을 고친 뒤 Critic 에게만 다시 보이고 "둘 다 승인" 이라며 구현하던 것. 이제 같은 회차의 두 판정이 모두 `APPROVE` 여야 합의이고, 보고 스크립트가 검토자의 기록으로 확인해 막는다. OMC 5.30 의 Architect 가 내는 `architectStatus: CLEAR`, `WATCH`, `BLOCK` 줄도 읽는다. 전에는 보고에 "판정 줄 없음" 이라고 적었다.
- `all-in-one`, `ultra-init`, `rfp-author`: Codex 의 대체 계획 절차는 두 검토자의 승인을 요구하는데, 스킬의 글은 Critic 의 승인만으로 합의라고 하던 것. 이제 같은 회차의 Architect 와 Critic 이 모두 `APPROVE` 여야 하고, `ralplan` 에서도 Architect 가 `BLOCK` 이면 합의가 아니다.
- `/banker:front-qa`: Claude Code 의 OMC 5.30 에서, 계획에 합의한 뒤 `ralph` 가 USD 비용 한도를 묻고 턴을 끝내 구현하지 않던 것. 이제 시작할 때 한 번만 묻고, `claude -p` 처럼 답할 사용자가 없는 실행이면 묻지 않고 한도 없이 진행한다. 금액을 답하면 `omc budget usd` 로 건다. 5.30.0 배포본처럼 그 명령이 없는 `omc` 에서는 부르지 않고(부르면 Claude 가 새로 뜬다) 걸지 못한다고 구현 전에 알린다. 정한 것은 보고의 `비용 한도` 줄에 나온다.
- `visual-ralph`: 승인받은 뒤 OMC 5.30 의 `ralph` 가 USD 비용 한도를 물어 작업 한가운데서 멈출 수 있던 것. 이제 레퍼런스의 승인을 물을 때 한도를 함께 한 번 묻고, 답할 사용자가 없으면 묻지 않는다. 정한 것은 `report` 의 `비용 한도` 줄에 나온다.
- `all-in-one`: 계획에 합의한 뒤 OMC 5.30 의 `ralph` 가 USD 비용 한도를 물어 연쇄 한가운데서 멈출 수 있던 것. 이제 시작할 때(`--checkpoint` 면 계획의 승인을 물을 때) 한 번만 묻고, 답할 사용자가 없으면 묻지 않는다. 최종 보고에 `비용 한도` 줄을 적는다.
- `ultra-init`: 계획에 합의한 뒤 OMC 5.30 의 `ralph` 가 USD 비용 한도를 물어 자율 실행이 멈출 수 있던 것. 이제 시작할 때(`--gated` 면 계획의 승인을 물을 때) 한 번만 묻고, 답할 사용자가 없으면 묻지 않는다. 요약에 `비용 한도` 줄을 적는다.
- `ultra-chain`: OMC 의 ralph 가 켜진 채 최종 보고를 내 Stop 훅에 막히고, 그 뒤의 정리 글이 마지막 답이 되던 것. 이제 승인 기록, closeout, verify, cancel, 보고의 차례를 따른다. ralph 가 켜져 있으면 `chain-final.mjs` 가 보고 대신 cancel 부터 하라고 내고 종료 1 로 끝난다. closeout 이 거부하면 승인을 손으로 채우지 않고 거부한 줄을 기록해 보고에 옮긴다. OMC 5.30.0 의 ralph 가 묻는 비용 한도는 사전 점검에서 한 번만 묻고, 답할 사용자가 없으면 한도 없이 진행하고 보고에 적는다.
- `ultra-chain`: 요청에 없는 입력의 모양을 명세에서 좁혀 정하고, 그 밖의 모양은 말없이 다른 뜻으로 저장하면서 보고에도 적지 않던 것(실제 실행에서 `--due` 를 맨 앞에서만 읽어, 뒤에 붙이면 제목에 들어갔다). 이제 그 밖의 모양을 받을지 거절할지 수용 기준으로 적고 좁힌 것을 보고에 남긴다. 구현과 QA 의 검토 좌석은 요청대로 칠 만한 다른 모양을 실제로 돌려 본다.
- `editable-motion-graphic`: 약 35초 걸린 `build` 를 4분으로 보고하던 것과, 확인 판정의 결과 번호 자리에 `report.json` 의 다른 값을 적거나 번호 없는 판정에 번호를 채워 넣던 것. 이제 `build` 가 걸린 시간을 한 줄로 내고, 결과 번호를 `report.json` 의 `number` 와 확인하는 에이전트가 읽을 `cache/check.md` 에 채운다. 번호가 없는 판정은 `report` 가 받지 않고 새 에이전트에게 다시 받게 한다.
- `codebase-video`: 멈춰 있는 카메라를 장면표와 보고에 돈다고 적던 것. 이제 `check` 가 장면마다 카메라가 움직였는지 재어 한 줄로 내고, 장면표와 보고는 그 줄을 옮긴다. 이미 그린 장은 그대로 쓴다.
- `arch-diagram`: Java 가 임시 폴더에 쓰지 못해 빈 PNG 가 나온 것을 "한글을 그리는 글꼴을 찾지 못함" 으로 판정해 필요 없는 글꼴 설치를 묻던 것. 한글 확인은 쓸 수 있는 임시 폴더를 Java 에 주고, 그래도 그림이 비면 확인하지 못했다고 까닭과 함께 냄.
- `docs-setup`: PATH 줄을 늘 `~/.bashrc` 에 붙여 macOS 의 새 터미널에서 `plantuml` 이 잡히지 않던 것과, 새로 붙이고도 원래 있었다고 보고하던 것. 이제 로그인 셸이 읽는 파일(zsh 는 `~/.zshrc`, macOS 의 bash 는 `~/.bash_profile`)에 붙이고, 고친 파일과 한 일을 한 줄로 내 보고가 그 줄을 옮긴다. 네트워크 확인은 macOS 의 bash 3.2 에서 Claude Code 가 거절하지 않게 스크립트(`net-check.sh`)로 옮겼고, 첫 보고도 한글로 쓰게 했다.
- `theme-selection`: 화면을 찍으려다 브라우저를 찾지 못한 것을 뒤의 답에서 "시도하지 못했다" 고 말하던 것. 이제 브라우저가 없다는 말은 `shot.mjs` 가 종료 3 을 냈을 때만, 돌린 결과와 함께 적는다.
- `editable-motion-graphic`: 확인 에이전트가 영상을 막고 보는 대체 그림을 "해당 없음" 으로 건너뛰거나 재생 그림을 일부만 열고도 "못 본 항목: 없음" 이라 하면 `report` 가 `완료` 를 내던 것. 이제 `watch.mjs` 가 찍은 그림을 `sheet.png` 한 장에 모으고 그 안에만 확인 번호를 그린다. 재생과 대체의 번호가 판정에 없거나 다르면 `report` 가 `미완료` 로 낸다. 거꾸로 네 항목을 다 보고도 "알파를 직접 다시 재지 않음" 을 못 본 항목에 적어 완료되지 않고, 세션이 완료로 볼지 사용자에게 묻고 끝나던 것도 고쳤다. 못 본 항목에는 정해진 네 이름만 적고, 다른 것이 적히거나 정말 못 본 항목이 있으면 `report` 가 판정을 다시 받으라고 횟수를 정해 알린다.
- `codebase-video`: 공이 책상에 파묻힌 채 구르는데도 그 짝을 `SOLID` 에 적지 않았으면 `check` 가 "걸린 것 없음" 을 내던 것. 이제 주인공이 적지 않은 물체에 파고들어도 알린다. 차에 박은 바퀴처럼 늘 붙어 있는 것은 흠으로 세지 않고 이름과 깊이만 낸다. 무엇끼리 보았는지도 장면마다 한 줄로 내고, 보고는 "겹침 0건" 대신 그 줄을 옮긴다.
- `codebase-video`: `check` 가 본 짝을 보고에서 확인하지 않았다고 하고, 첫 답의 장면표를 `plan.md` 링크로 대신하던 것. 이제 `time` 이 장면표, 시안의 경로, 어림한 시간을, `bake` 와 `verify` 가 파일, 렌더에 걸린 시간, 카메라, 파고듦을 본 짝, 눈으로 본 장 수를 그대로 붙일 글로 낸다. 장면표에 빈 장면이 있으면 `time` 이 끝 코드 1 로 멈춘다.
- `play-qa`: 화면이 약속한 점수 규칙("별을 받으면 1점")을 정밀 조작이라며 해 보지 않고 넘겨, 받아도 점수가 오르지 않는 결함을 놓치던 것. 이제 점수, 목숨, 이기고 지는 규칙은 건너뛸 수 없고, 스크립트가 확인한 조작으로 20초씩 세 판까지 놀아 보며 숫자와 닿은 장을 잰다. 끝내 받지 못하면 결함이 아니라 "확인하지 못함" 으로 적고 몇 판을 놀았는지 밝힌다. 받침을 놓치고 놀이판 밖으로 나간 것을 닿은 것으로 짚던 것도 고쳤다
- `editable-motion-graphic`: 판에 글자 한 줄을 넣어 달라는 요청에 예제의 HTML 화면과 글꼴을 지우고 글자를 PNG 로 구워, 나중에 글자를 고칠 원본이 남지 않던 것. 화면이 움직이지 않으면 PNG 로 쓰라던 글이 까닭이었다. 이제 글자가 있는 판은 움직이지 않아도 HTML 로 쓰고, 글자 한 줄짜리 본보기를 `references/authoring.md` 에 싣는다. PNG 화면이 있으면 `draft` 와 `build` 가 글자를 고칠 원본이 없다고 알린다. 받은 사진이나 화면을 비추는 것은 그대로 된다. 화면의 길이가 한 장보다 짧으면 `draft` 가 음수 시각을 찍으려다 멈추던 것도 고쳤다.
- `editable-motion-graphic`: `report` 가 완성한 글을 마지막 답에 그대로 적지 않고 다시 써서 결과 폴더, 새로 그린 장 수, 알림 같은 줄이 빠지던 것. 이제 `report` 의 맨 끝 줄이 위의 글을 그대로 적으라고 말한다. 다시 판정받을 일이 남았을 때는 지금처럼 할 일로 끝난다.
- `editable-motion-graphic`: 확인 에이전트가 임시 폴더를 `/tmp` 에 직접 만들다 macOS 의 샌드박스에 막혀 재생을 보지 못하던 것. 이제 `build` 가 시스템 임시 폴더(`TMPDIR` 을 따름) 안에 확인 폴더와 영상을 뺀 사본을 만들고 명령에 그 경로를 채운다. 다음 `build` 와 `완료` 를 낸 `report` 가 지운다.
- `docs-setup`: Linux 와 macOS 에서 실패한 설치 명령의 종료 코드와 오류를 보고에서 빠뜨리고, 새 터미널의 판을 물어도 판 없이 답하던 것. 이제 `scripts/unix-setup.sh` 가 venv, 라이브러리, java, graphviz, PlantUML, PATH 를 한 번에 하고, 친 명령과 종료 코드, 오류의 마지막 줄, 새로 띄운 셸에서 잰 판을 보고할 줄로 낸다. Intel Mac 에서는 깔리지 않는 `openjdk` 대신 처음부터 `temurin` 을 깔고, 비밀번호가 있어야 하는 것은 묻지 않고 칠 명령을 알린다. Homebrew 의 `openjdk` 만 있는 Apple 칩 Mac 에서도 `~/bin/plantuml` 이 java 를 찾는다. `curl` 이 없는 새 Debian 에서는 `curl` 과 python 을 먼저 깔고, `curl` 이 없는 것을 닿지 않는 망이라고 하지 않는다.
- `play-qa`: 점수가 오르는 멀쩡한 게임에서 점수 자리를 빗나가게 읽어 "점수가 바뀌지 않음" 을 결함으로 내던 것. 눈금 그림의 왼쪽 위 여백만큼 자리가 밀리지 않게 눈금을 아래와 오른쪽으로 옮겼다. 별이 지나갈 뿐인 빈 자리는 글자가 없다고 알리고, 받은 때에 다른 자리의 숫자가 바뀌었으면 그 자리를 보여 주며 거기 있는 것을 한 번 묻는다. 주운 물건과 움직이는 것이 있던 자리는 묻지 않는다. 점수 결함에는 그림에서 읽은 앞뒤 숫자를 적어야 한다
- `arch-diagram`: LibreOffice 를 찾아보지도 않고 "soffice 가 없어 PPTX 를 그림으로 보지 못했다" 고 보고하던 것. 이제 `render-pptx.mjs` 가 PATH 와 OS 의 기본 설치 자리에서 찾아 PNG 로 바꾸고, 보고할 줄까지 낸다. 없다는 말은 찾지 못했을 때만 하고, 바꾸지 못했으면 까닭을 적는다
- `play-qa`: 보고 글을 그대로 보내지 않고, 영어 머리말을 붙이고 조작표의 `잰 것` 칸을 빼고 다시 써서 답하던 것. 그대로 보내라는 지시가 출력의 첫 줄에만 있어 긴 표를 읽는 사이에 멀어졌다. 이제 `report` 가 출력의 마지막 줄에 적는다
- `play-qa`: 살펴볼 그림이 1100x2082 라 그림을 여는 도구가 크기 알림을 사용자의 글처럼 끼우고, 모델이 "보내 주신 두 이미지는 판정에 쓰지 않았습니다" 라고 답하던 것. 이제 모델이 여는 그림의 긴 변은 2000 화소를 넘지 않는다. 뒤 그림의 칸에 "3번 모두" 처럼 스크립트가 해 본 횟수와 다른 횟수를 적으면 `report` 가 돌려보낸다.
- `docs-setup`: Linux 와 macOS 에서 실패한 설치 명령의 종료 코드와 오류를 보고에서 빠뜨리고, 새 터미널의 판을 물어도 판 없이 답하던 것. 이제 `scripts/unix-setup.sh` 가 venv, 라이브러리, java, graphviz, PlantUML, PATH 를 한 번에 하고, 친 명령과 종료 코드, 오류의 마지막 줄, 새로 띄운 셸에서 잰 판을 보고할 줄로 낸다. Intel Mac 에서는 깔리지 않는 `openjdk` 대신 처음부터 `temurin` 을 깔고, 비밀번호가 있어야 하는 것은 묻지 않고 칠 명령을 알린다. Homebrew 의 `openjdk` 만 있는 Apple 칩 Mac 에서도 `~/bin/plantuml` 이 java 를 찾는다.
- `/banker:front-qa`, `visual-ralph`, `ultra-chain`: OMC `cancel` 의 긴 글을 읽은 뒤 보고 명령을 돌리지 않고 손으로 쓴 요약으로 끝내던 것. 이제 보고 자료를 `cancel` 앞에서 다 채우고, ralph 가 켜져 있으면 보고 명령이 글 대신 `cancel` 뒤에 돌릴 명령을 맨 끝에 낸다. `cancel` 은 인자 없이 부르게 한다. 인자를 주면 둘째 낱말이 `cancel` 본문의 `$1` 자리에 들어간다.
- `/banker:front-qa`: 시험을 늘리고 `scripts/parity-gate.sh` 의 `TEST_FLOOR` 를 올리지 않은 채 완료로 보고하던 것. 이제 검토자를 부르기 전에 `test-floor.mjs` 가 값을 하나 높여 게이트를 돌려 보고, 그래도 통과하면 올리게 한다. 완료 보고는 지금 코드로 확인한 기록이 있어야 나온다. 그 줄이 없거나 값과 견주지 않는 게이트는 막지 않는다.
- `all-in-one`, `ultra-init`: 마지막 답에서 계획 경로나 비용 한도 줄이 빠지고, 세션과 같은 모델의 좌석을 더 약할 수 있다고 풀이하고, 시험의 총수를 늘어난 수로 적던 것. 이제 ralph-qa 의 `report` 가 `--plan` 으로 받은 파일을 확인해 `계획:` 줄과 `비용 한도:` 줄까지 내고, 마지막 답은 그 글을 통째로 옮긴다. 시험 수는 "고치기 전 N개, 지금 M개" 로 적는다. `ultra-chain` 의 최종 보고에도 `계획` 줄이 있다.
- `persona-feedback-ui`: 화면에서 확인한 지적 여덟 건이 항목도 되지 않고 까닭도 남지 않던 것, 화면에 없는 "여섯 자리" 를 전제로 한 의견을 확인됨으로 적던 것, 층을 골라 빈 화면을 보고도 상태로 남기지 않던 것. 이제 `items check` 가 항목에도 `excluded` 에도 없는 지적을 번호와 글로 한 번에 알리고, 만들지 않은 까닭은 01 보고서의 "항목으로 만들지 않은 지적" 에 보인다. `preflight` 는 골라 보니 화면이 달라졌는데 어느 상태에도 없는 값을 보이는 요소의 수와 함께 알린다. 옛 판이 항목까지 마친 실행은 그대로 이어진다.
- `/banker:setup` 과 설치 스킬 16개(`3d-intro-setup`, `audit-security`, `motion-graphic-setup`, `setup-harness-factory`, `setup-insane-search`, `setup-java`, `setup-lsp`, `setup-mcp`, `setup-node`, `setup-omc`, `setup-persona-feedback`, `setup-playwright`, `setup-python`, `setup-sandbox`, `setup-tmux`, `vertical-pptx-setup`): `curl` 이 없는 PC(새 Debian 의 최소 설치)를 오프라인으로 읽을 수 있던 것. 이제 네트워크 확인의 종료 127 은 `curl` 이 없는 것이라고 적어, 깔고 다시 보거나 확인하지 못했다고 보고한다.
- `ultra-init`, `all-in-one`, `ultra-chain`, `visual-ralph`, `ralph-qa`, `/banker:front-qa`: `.omc` 폴더를 보는 명령과 banker 의 `node` 명령을 한 호출에 묶었다가 OMC 의 훅(`[EFFECT GUARD]`)에 막혀 첫 단계에서 멈추던 것. 이제 banker 의 `node` 명령을 하나씩 따로 부르고, 막히면 그 명령만 한 번 다시 부른다. 그래도 막히면 멈춘다. 훅을 끄거나 훅의 상태 파일을 만들지 않는다.
- macOS 의 기본 셸(zsh)에서 깨지던 명령을 고쳤다. zsh 는 맞는 파일이 하나도 없는 `*` 가 있으면 그 명령을 돌리지 않는다.
  - `docs-setup`: `~/.venvs` 나 `~/miniconda3/envs` 가 없으면 있는 `/usr/bin/python3` 도 후보에 나오지 않았다.
  - `omc-patch`: 패치된 훅이 없으면 검증 명령이 `no matches found` 로 끝났다.
  - `audit-web-page`: 배포본 확인 명령이 주소에 `*` 를 넣어 어느 셸에서도 파일을 받지 못했다. 페이지에 적힌 번들 주소를 받는다.
  - `setup-java`: Homebrew 의 JDK 를 잇는 `sudo ln` 줄의 뒤 주석을 뺐다. 터미널의 zsh 에 붙여 넣으면 주석이 인자가 됐다.
- `setup-node`, `setup-python`, `setup-java`: 설정 파일을 셸과 OS 를 보고 고른다. 전에는 `macOS는 $HOME/.zshrc` 라는 주석만 있어, Mac 의 zsh 가 읽지 않는 `~/.bashrc` 에 적을 수 있었다. `setup-playwright` 의 Linux 줄도 zsh 면 `.zshrc` 에 적는다.
- `setup-node`: Node 를 깔기 전에 설정 파일 대신 `nvm.sh` 를 직접 읽는다. Ubuntu 의 `.bashrc` 는 대화형 셸이 아니면 앞에서 끝나 `nvm` 이 잡히지 않는다.
- `vertical-pptx-setup`: LibreOffice 를 까는 블록이 `dnf` 줄과 `apt-get` 줄을 모두 돌리지 않고, 있는 쪽만 돌린다.
- `setup-lsp`(jdtls), `audit-security`(Go 도구): OMC 의 효과 기록이 있는 저장소에서 설치 블록이 훅(`[EFFECT GUARD]`)에 막히던 것. 변수에 든 경로를 `mv` 로 옮기지 않는다.
- `setup-sandbox`: Codex 설정을 고치려고 Python 3.11 이상을 깔지 않는다. 있는 `python3` 로 고치고 `codex mcp list` 가 읽는지로 확인하며, 읽지 못하면 되돌린다. Intel Mac 에서 `brew install python@3.12` 가 20분 넘게 소스를 빌드하던 일이 없다.
- `motion-graphic-setup`: macOS 의 git 은 Homebrew 로 빌드하지 않고 `xcode-select --install` 로 설치하도록 안내한다.
- `visual-ralph`, `ralph-qa`, `/banker:front-qa`, `ultra-chain`, `all-in-one`, `ultra-init`: OMC 의 Architect 가 `APPROVED` 라고 답하면서 `architectStatus: WATCH`(막지 않고 지켜볼 것)를 함께 적으면 승인으로 세지 않아 closeout 이 거부되던 것. 이제 승인으로 적고, 지켜볼 것은 보고의 남은 것에 옮긴다. `WATCH` 만 있거나 `BLOCK`, `REJECTED` 이면 전처럼 승인이 아니다.
- `visual-ralph`: ralph 의 closeout 이 거부됐는데 보고의 첫 줄이 `완료` 이던 것. 이제 `미완료(ralph 의 마무리 기록이 거부됨)` 이다. 사용자가 승인한 목표 그림의 색을 까닭으로 검토자가 거절해 끝내지 못하던 것도 막는다. 검토자에게 줄 글을 `next` 가 내고, 그 그림에서 온 접근성 염려는 거절 대신 보고의 남은 것에 적는다. 바꾼 것이 적다며 슬롭 정리를 건너뛰지 않게 했다.
- `remains`: 해시 두 개를 거꾸로 읽어 기준점 뒤의 커밋이 1개인데 0개라고 적던 것. 이제 기준점, HEAD, 커밋 수를 이름과 함께 내는 명령 하나를 돌리고, 그 출력을 확인 범위에 그대로 옮긴다.
- `refresh-git-ignore`: 추적 중인 파일이 새 규칙에 걸리는지 보는 확인이 언제나 "걸리지 않음" 으로 나오던 것. 이제 `git check-ignore` 를 `--no-index` 로 부른다.
- `git-init`: `run` 이 `.gitignore` 의 백업을 만들었는데 만들지 않았다고 보고하던 것. 이제 `run` 이 백업을 만들었는지와 그 경로를 따로 한 줄로 내고, 보고는 그 줄을 그대로 옮긴다.
- `/banker:front-qa`: 완료 보고의 거짓과 빠진 말.
  - 고치기 전 동작에 "같음" 한 낱말만 적어, 레퍼런스와 달랐던 것이 "차이가 없던 것" 으로 나오던 것. 이제 고치기 전 동작을 글로 적어야 하고, 같은지는 스크립트가 정한다. 차이가 없다는 줄에는 그 동작과 고치기 전의 코드 줄이 함께 나온다.
  - 돌리지 않은 closeout 을 "거부됨" 이라고 적던 것. "거부됨" 과 "실행하지 않음" 을 가른다.
  - 스테이지 검토(3단계)와 전체 검토(4단계)를 critic 하나로 끝냈거나 `ralph` 를 부르지 않은 것을 말하지 않던 것(Claude Code). 앞의 것은 검토를 받으라고 돌려보내고, 뒤의 것은 보고에 적는다.
  - 고치기 전과 지금의 시험 수를 모델이 세어 적던 것. 이제 `test-floor.mjs` 가 코드를 고치기 전(`--before`)과 고친 뒤에 같은 시험 명령을 돌려 그 출력에서 읽는다. 출력은 파일로 받아 Codex 의 Linux 샌드박스에서도 읽힌다. 그 샌드박스의 `node --test` 는 시험 수가 아니라 파일 수를 내므로 그 수는 쓰지 않고, 그것으로 세는 게이트의 `TEST_FLOOR` 는 맞다고 하지 않고 확인하지 못했다고 적는다. 읽지 못하면 수 대신 까닭을 적는다.
- `ultra-chain`: critic 좌석의 답을 다 받고도 어느 에이전트가 어느 좌석인지 가르지 못해 구현 단계를 `stopped` 로 끝내던 것. 이제 `chain-ledger.mjs` 가 좌석마다 붙일 이름을 먼저 내고, 이름이 없으면 부른 설명과 지시에 적힌 좌석 번호로 찾는다. 그래도 모르면 에이전트마다 다른 점(설명, 처음 갈라지는 줄, 판정, 끝난 때)과 고친 명령을 보여 많아야 네 번 돌려보낸다.
- `ultra-chain`: 기대 출력 폴더 안에 OMC 의 훅이 만든 `.omc` 폴더를 승인 뒤에 고친 기대 출력으로 세던 것. 이제 `.omc`, `.omx`, `.git` 폴더는 세지 않는다. 다른 폴더 안의 `.omc` 를 구현 전에 바뀐 제품 코드로 세던 것도 고쳤다.
- `ultra-chain`: `chain-final.mjs` 가 낸 글을 두고 손으로 쓴 요약을 마지막 답으로 보내던 것. 이제 출력의 끝에 사용자가 이 출력을 보지 못한다는 것과 답의 첫 줄을 적는다.
- `setup-python`, `/banker:setup`: 설치로 새로 생긴 `python3` 를 재지 않고 설치되어 있지 않다거나 바꾸지 않았다고 답하던 것. 여러 스킬의 명령을 한 덩어리로 다시 쓰면서 확인 줄이 빠졌고, Windows 의 확인에는 `python3` 가 없었다. 이제 설치 전의 `python3` 를 한 줄로 찍고, 설치 뒤에는 `scripts/setup-check.sh`(Windows 는 `.ps1`)가 새 셸에서 `python3` 의 판과 자리, pipx, uv 를 재어 보낼 글을 낸다. Windows 의 스토어 스텁은 없음(스토어 스텁)으로 적는다. `/banker:setup` 은 명령을 묶어 돌려도 각 스킬의 검증 명령을 설치 뒤에 그대로 돌린다.
- `setup-java`: "새 터미널에서 되는 것" 을 물으면 환경을 비운 셸(`env -i`)의 결과로 스크립트와 `bash -c` 에서 `JAVA_HOME` 이 비어 있다고 답하고, systemd 서비스에 `/etc/environment` 를 권하던 것. 새 터미널을 재는 명령이 Windows 에만 있었다. 이제 동봉한 스크립트가 세 OS 에서 새 터미널의 java, javac, keytool, `JAVA_HOME` 을 재고(Linux 와 macOS 는 거기서 띄운 `bash -c` 까지) 보낼 글을 낸다.
- `vertical-pptx-setup`: 빌더(pptxgenjs, python-pptx)가 이미 있는지 보지 않고 설치부터 하던 것. 이제 감지가 있는 빌더의 판과 자리를 한 줄로 내고, 하나라도 있으면 깔지 않고 검증으로 간다.
- `setup-sandbox`: 새 셸에서 재지 않은 python3, pipx, uv 를 새 셸에서 확인했다고 답하던 것. 확인 스크립트의 끝과 검증 절에 글에 없는 것은 그렇게 적지 말라고 적었다. git 이 없는 PC 에서 `safe.directory` 명령이 실패로 끝나던 것도 고쳐, git 이 없으면 그렇다고 알리고 넘어간다.
- `vertical-pptx-setup`, `setup-sandbox`, `setup-python`, `setup-java`: 뒤이어 "새 터미널에서 되나" 를 물으면 다시 재지 않고 앞의 결과를 옮기던 것. 이제 확인 스크립트가 출력의 맨 끝에 같은 명령을 다시 돌리라고 적는다. `vertical-pptx-setup` 은 pptxgenjs 로 충분할 때 없는 python-pptx 를 깔라고 하던 것도 고쳐, 칠 명령이 없다고 적는다. Python 3.9 미만에 깔린 python-pptx 는 빌더가 받지 않으므로 된다고 적지 않는다.
- `setup-tmux`: git 이 없는 PC 에서 `safe.directory` 명령이 실패로 끝나던 것. 이제 git 이 없으면 그렇다고 알리고 넘어간다.
- `deep-research`: 검증자가 보지 않은 요약 문장이 확신 표시를 달고 나가 틀린 말이 답에 들어가던 것. 이제 `finish.json` 의 `summary` 에는 주장의 번호와 차례만 적고, 글은 스크립트가 살아남은 주장 그대로 낸다. 문장이 든 옛 꼴은 돌려보낸다.
- `deep-research`: 한계에 검증 표 수를 틀리게 옮겨 적던 것. 자유 글의 표 수와 검증자 이야기를 돌려보내고, 살아남은 주장에 나온 반증 표와 그 까닭은 스크립트가 싣는다. 검증자가 연 쪽도 마무리 앞에 알린다.
- `refresh-readme`: 값을 손으로 적은 명령을 돌리고 재대조했다고 보고하던 것. 고친 뒤 근거 파일을 다시 읽은 명령만 재대조로 치고, 보고에는 돌린 명령과 출력을 적는다. 다시 읽지 않은 것은 "다시 보지 않음" 으로 적는다.
- `ralph-qa`, `all-in-one`, `ultra-init`: 마지막 답이 작업 도중의 시험 수를 고치기 전의 수로 적고, 계획 파일에 없는 차이를 그 파일에 정리했다고 하고, `<g>` 같은 자리표시를 채우지 않은 채 내보내던 것. 이제 `report` 가 게이트 기록의 `tests` 출력에서 시험 수를 읽어 `시험: 고치기 전 N개, 지금 M개` 줄을 내고, 읽지 못하면 까닭을 적는다. Codex 의 Linux 샌드박스 안에서 돌린 `node --test` 의 수는 파일 수라 쓰지 않고, 건너뛴 시험이 있었는지도 알 수 없다고 적는다. 채우지 않은 자리표시가 있으면 멈추고 다시 부를 명령을 알려 준다. 계획과 달라진 점은 마지막 트리와 견주어 답에 적는다.
- `setup-hud`(Codex 에서 실행): 대상을 말하지 않은 요청에 묻지 않고 Codex 의 상태표시줄을 켜던 것. 이제 `on` 과 `off` 는 대상이 Codex 라고 한 사용자의 말(`--said`)이 없으면 아무것도 바꾸지 않고 두 선택지를 묻는 글을 낸다. 그 말은 Codex 의 세션 기록과 견준다. `ask` 는 그 글만 낸다.
- `setup-omc`(Codex 는 `setup-omx`): 설치 뒤에 "내가 쓰던 설정은 그대로야?" 라고 물으면 확인할 수 없다고 답하던 것. 이제 설치 전에 쓰던 설정의 키 이름과 값의 해시를 임시 폴더에 적어 두고, 설치 뒤에 그대로인 것, 더해진 것, 바뀌거나 없어진 것을 글로 낸다. 값은 적지도 보이지도 않는다. 읽지 못한 파일과 기록이 없는 경우는 그렇다고 적는다.
- `motion-sites`: 중간 폭(1024x768)에서 제목의 글자 몇 개가 같은 색의 그림에 묻혀 안 보이는데 `check` 가 "고칠 것 0건" 을 내던 것. 이제 1280x800 과 1024x768 의 첫 화면도 보고, 글자마다 그 자리 바탕과의 명암비를 재어 2 아래이거나 다른 요소에 덮인 글자를 요소 이름, 폭과 함께 고칠 것으로 낸다.
- `motion-sites`: 말하지 않은 가게의 모습("창가와 긴 테이블")을 페이지에 적고 "지어서 넣은 사실은 없습니다" 라고 답하던 것. 이제 `check` 가 사용자가 말하지 않은 글줄을 모두 "답에 그대로 옮길 줄" 에 넣고, 출력의 맨 끝에 그 줄을 읽어 고칠 것과 빼지 않고 답에 옮길 것을 적는다.
- `visual-ralph`: 단추 글이 목표보다 굵은데 아무 말 없이 끝나던 것. 이제 두 그림에 똑같이 그려진 글자가 있으면 획의 양을 견줘 "굵기가 다를 수 있음" 을 `diff-<n>.md` 와 보고의 글자 목록 맨 앞에 내고, 없으면(글꼴이나 OS 가 다름) 견주지 않았다고 적는다. 판정자는 글자 자리마다 굵기를 눈으로 견준다. 자리와 크기가 맞는 글은 한 줄로 묶고, 출력의 끝 줄이 마지막 답의 첫 줄, 끝 줄, 줄 수를 말한다.
- `visual-ralph`: 굵은 획이 글의 높이를 1px 키우면 굵기의 차이(400 과 600)를 말하지 않던 것. 이제 두 글의 너비가 같으면 높이로 나누지 않는다. 크기만 1px 다른 글을 굵기 차이로 잘못 말하는 일은 늘지 않는다.
- `visual-ralph`: 글자가 1px 작으면서 굵으면(18px 400 과 17px 600) 굵기를 말하지 않고, 보고가 판정자의 눈짐작대로 더 가늘다고 거꾸로 적던 것. 이제 너비가 줄었는데 획이 늘었거나 그 반대면 굵기의 차이로 말한다. 말할 만큼이 아니면 잰 획의 비를 적고, 보고는 눈으로 본 것보다 잰 값이 맞다고 알린다.
- `visual-ralph`: `approve` 가 낸 물음을 바꿔 써서 보냈는데 `approval.md` 에는 낸 문장을 보낸 것으로 적던 것. 이제 실제로 보낸 글이 다르면 함께 적는다.
- `visual-ralph`: 첫 턴에 승인과 비용 한도를 손으로 지어 묻고, 기록에는 물은 글이 없다고, 보고에는 한도를 묻지 않았다고 적던 것. 이제 묻기 전에 두 명령을 먼저 돌려 그 글로만 묻는다. 손으로 물었으면 `approval.md` 가 세션 기록에서 그 글을 찾아 옮기고, 찾지 못하면 단정하지 않는다.
- `visual-ralph`: 판정 에이전트의 답을 줄이거나 바꿔 `verdict-<n>.json` 에 저장해도 그대로 쓰던 것. 이제 Claude Code 에서는 `next` 와 `report` 가 세션 기록의 답과 견줘, 다르면 그 답 그대로 다시 적는다.
- `deep-research`: 출처 목록에 세션이 본 적 없는 제목("Node.js v26.3.0")을 지어 싣던 것. 이제 `fetch` 가 쪽의 `<title>`(없으면 첫 `<h1>`)을 함께 남겨 그대로 싣고, 제목이 없는 쪽은 주소만 적는다. 출력의 끝 줄은 마지막 답의 첫 줄, 끝 줄, 줄 수를 말한다.
- `persona-feedback-ui`: 열어 보지 않은 시안 그림과 캡처를 확인했다고 사용자에게 말하던 것. 이제 그림마다 본 것을 `previews/look.json` 에 적어야 확인 2가 열린다. 그림이 바뀌면 그 칸이 비워진다. 그림을 볼 수 없는 실행은 `checkpoint open 2 --no-look '<까닭>'` 으로 넘어가고, 확인 2의 글, 마무리 글, 01 의 한계에 아무도 보지 않았다고 나온다. 확인 1에는 재생한 뒤 찍은 캡처 가운데 열어 본 장수가 나온다. 옛 실행을 이어 갈 때, 확인 2를 열기 전이면 시안을 보고 적는 일이 더해진다. 이미 연 확인의 답은 그대로 받되 아무도 보지 않은 그림으로 적는다. 답까지 받은 실행은 달라지지 않는다.
- `persona-feedback-ui`: 한 화면을 맡은 다섯이 모두 단추 하나를 같은 뜻으로 말하고, 그 사람의 일과 생활은 드러나지 않던 것. 이제 `opinions assign` 이 배정표를 만들어 요소가 적은 화면에 사람이 몰리지 않고 화면마다 나이가 섞인다. 의견은 그 사람의 상황에서 나오고 화면에 빠진 정보도 본다. 한 화면에서 너무 많은 사람이 같은 요소를 지적하면 `opinions check` 가 한 사람에 한 번만 다시 받게 한다. 하던 실행은 이미 의견을 받은 배정표를 그대로 쓰고, 의견을 아직 동결하지 않았으면 다시 받을 사람이 나올 수 있다. 동결한 의견은 달라지지 않는다.
- `front-qa`: 새 브랜치를 만들지 않고 쓰던 `main` 에 바로 커밋하던 것. 이제 맨 처음 도는 명령이 지금 브랜치를 보고 새 브랜치를 만드는 명령을 내고, 시험 수를 세는 명령과 완료 보고가 아직 그 브랜치면 돌려보낸다(세 번까지). 이미 커밋했으면 되돌리지 않고 보고의 첫머리에 적는다. 사용자의 작업 브랜치에서 시작했거나 새 브랜치를 만들지 말라고 했으면 그대로 둔다.
- `setup-sandbox`: git 이나 `python3` 이 없는 PC(Rocky 8 등)에서 설정 단계가 실패하고 그 오류가 답에서 빠지던 것. 이제 git, Codex, Claude Code 의 설정을 동봉한 스크립트 한 줄로 적는다. git 이 없으면 까닭을 적고 넘어가고, `python3` 이 없으면 있는 Python(`platform-python` 포함)을 쓰며, 한 일과 실패를 그대로 옮길 줄로 낸다. 설정을 읽을 Python 이 없을 때 "안 되는 것" 으로 나오던 것은 미확인으로 바꿨고, 확인한 글 대신 요약을 보내지 않게 출력의 끝에 마지막 답의 첫 줄과 끝 줄을 적는다.
- `payload-mon`, `setup-hud`: 상태를 물으면 `PL:0.1M` 인 칸을 `PL:0.1M/32M` 으로 보인다고 답하던 것. 이제 `payload-mon status` 가 화면에 보이는 칸을 그대로 적은 `화면 칸:` 줄을 낸다.
- `motion-graphic-setup`: 설치하며 hyperframes 명령을 여러 번 돌리고도 첫 실행이라 사용 데이터 전송이 없었다고 답하던 것. 이제 확인 글이 지금 켜져 있는지, 첫 실행 뒤의 명령은 보낼 수 있다는 것, 끄는 명령을 적는다.
- `ultra-chain`: 6단계에서 계획 검토 보고(`03-ralph-qa.md`)를 덮어쓰고 손으로 다시 지은 선언이 마지막 글에 원문처럼 나가던 것. 이제 `chain-ledger.mjs event --report "<v>/report.md"` 가 ralph-qa 의 보고를 직접 그 단계의 파일로 복사하고 원문을 기록해 둔다. 마지막 글은 그 원문을 쓰고, 파일이 뒤에 바뀌었거나 좌석 줄이 기록과 다르면 그렇게 적으며, 같은 판정은 한 번만 적는다.
- `ultra-chain`: `--auto` 인데 계획이 승인된 뒤 "남은 단계는 비용이 크다" 며 선택지를 내고 멈추던 것. 이제 `--auto` 실행에서는 기록 명령이 내는 `now` 와 안쪽 스킬에 넘기는 `handoff` 가 비용을 까닭으로 멈추지 말고 다음 단계를 이어 하라고 매번 말한다.
- `ultra-chain`: 작은 작업인데 계획 검토가 5회 안에 합의하지 못하고 멈추던 것. 저자가 회차마다 수용 기준의 글을 새로 쓰고, 마지막에 말한 좌석을 따라 같은 기준을 세 번 뒤집고, 고칠 때마다 명세와 계획에 옛 문장을 남겼다. 이제 `chain-plan.mjs` 가 회차마다 요청과 수용 기준의 원문으로 검토 지시(`short.md`)를 쓰고, 고친 뒤 옛 문장이 남은 줄을 먼저 보이며, 같은 기준을 다시 뒤집으려면 요청이나 저장소 문서의 문장을 받는다. 명세를 개정하면 앞 회차와 달라진 기준도 검토자에게 보인다. `ralph-qa` 의 `init` 안내도 이런 명령이 있으면 그것으로 만들라고 한다. 검토 회차와 합의 기준은 그대로다.
- `ultra-chain`: 멈춘 실행에서 완성된 마지막 글을 보내지 않고 새로 쓰며, 이미 만든 `index.html` 을 만들지 않았다고 답하던 것. 이제 ralph-qa 의 보고 원문을 넣어야 멈춤이 기록되어 마지막 글에 검토 결과가 들어가고, 출력의 맨 끝이 보낼 글의 첫 줄, 끝 줄, 줄 수를 알린다.
- `rfp-author`: 예산을 "제안받음" 처럼 〈OPEN〉 없이 적으면 마지막 답에 예산을 정하라는 말이 빠지던 것. 이제 `vendor-check.mjs` 가 원고의 예산과 개인정보 처리 위탁 조항을 읽어, 발주자가 정하거나 확인할 것을 답에 옮길 줄로 낸다.
- `motion-sites`: 가게 이름("모퉁이커피")에서 따온 말로 사용자가 말하지 않은 위치("모퉁이에서 여는 아침")를 페이지에 남기던 것. 이제 `check` 가 가게 이름을 걷어 낸 글에서 위치와 시설을 말하는 낱말을 찾아, 사용자가 말하지 않았으면 줄 번호와 함께 고칠 것으로 낸다. 비유처럼 애매한 것은 견줄 글로만 낸다. 같은 말로 두 번까지만 돌려보내고, 그래도 남으면 답에 옮길 줄에 "지어 넣은 위치 말" 로 드러낸다. 답에 옮길 줄을 풀어 쓰며 빠뜨리던 것도, 출력의 맨 끝에 그 글의 첫 줄, 끝 줄, 줄 수를 적어 막는다.
- `front-qa`: 스크립트가 시킨 `TEST_FLOOR` 상향을 검토자가 계획에 없는 변경이라며 막아, 되돌린 뒤 완료 보고가 나오지 않고 멈추던 것. 이제 계획이 처음부터 그 상향을 담고, 검토자는 그 값만 올린 변경을 막지 않는다.
- `front-qa`, `ralph-qa`, `ultra-chain`, `visual-ralph`: 검토자가 승인했는데도 이야기의 `passes` 가 빠져 승인을 적지 못하면 "이야기마다 승인을 받지 못함" 이라고 답하던 것. 이제 승인 기록 명령이 할 일과 보고에 옮길 까닭을 낸다. `판정: APPROVE` 꼴의 판정 줄도 읽는다.
- `ultra-interview`: 사용자가 답한 말과 추천으로 정한 말이 검사를 고치는 동안 마지막 글에서 빠지던 것. 이제 가정이던 줄에 답한 말은 `heard` 에 이어 두기만 해도 인정하고, 법이 정할 만한 말이 걸리면 정한 말은 그 줄에 남긴 채 법이 정하는 사실만 나누라고 알린다. `lfm` 을 하다 항목 때문에 연 법령 쪽은 `lfm` 이 연 곳으로 세지 않고, 조사를 못 마친 글에는 연 곳의 수가 나온다.
- `setup-sandbox`: rustup 설치와 임시 폴더 지우기를 에이전트가 따로 쳐서, 한 명령에 묶으면 거절되고 그 거절이 답에서 "실패한 명령: 없음" 으로 나오던 것. 이제 `configure.sh rust`(Windows 는 `configure.ps1 rust`) 한 줄이 cargo 가 없을 때만 받아 깔고 임시 폴더까지 지우며, 깐 판이나 하지 못한 까닭을 그대로 옮길 줄로 낸다. 답에는 거절된 명령을 찾아 적게 했다.
- `persona-feedback-ui`: 하위 에이전트를 기다리며 건 예약(`ScheduleWakeup`)이 확인 2의 물음 바로 뒤에 울려, 권고와 확신이 없는 짧은 답이 물음을 덮던 것. 이제 확인 1 뒤의 명령이 예약을 걸지 말라고 알리고, `checkpoint open` 이 묻기 전에 예약을 거두게 한다. 그래도 다시 불리면 물음이나 보고의 글 전체를 그대로 다시 낸다.
- `persona-feedback-ui`: 확인 2에서 "맨 앞의 두 개만" 이라고 한 답을 모델이 직접 세어, 보류한 항목을 구현하거나 고른 항목을 거절하던 것. 이제 제시본과 물음이 권고한 항목에만 번호를 붙여 보이고, 답 파일의 `recommended` 번호를 프로그램이 항목으로 바꾼다. 권고에 들지 않은 항목은 사용자의 말이 가리킬 때만 승인하고, 아니면 한 번 돌려보낸 뒤 권고대로 둔다. 기록한 답은 승인, 거절, 보류의 이름까지 보인다. 옛 꼴의 답 파일은 그대로 받는다. 하던 실행은 제시본을 다시 만들지 않아도 되고, 번호는 `checkpoint open 2` 의 출력에 나온다.
- `persona-feedback-ui`: 화면과 맞지 않는 의견을 세션이 직접 다시 쓰고 `confirmed` 로 판정한 것, 확인 1 뒤에 "이어서 진행하려면 말씀해 주세요" 로 턴을 끝낸 것, 한 에이전트가 다 쓴 의견을 다섯이 썼다고 보고한 것. 이제 `opinions check --freeze` 가 에이전트의 파일(`agents/`)에 없는 의견과 판정을 돌려보내고 누구에게 다시 맡길지 알린다. Claude Code 에서는 이 스킬의 Stop 훅(`run-stop`)이 확인 1에 답한 뒤 확인 2까지, 그 뒤 마감까지 턴 끝을 되돌린다. 사용자가 멈추라고 했거나 고칠 수 없는 오류면 새 명령 `stop` 으로 적고 끝낸다. `BANKER_NO_PERSONA_CONTINUE=1` 로 끈다. 의견을 쓴 에이전트 수, 다시 만든 의견, 항목에 든 의견과 뺀 까닭, 이름과 요약을 만든 쪽, 고치지 않은 그림 검토의 점은 프로그램이 세어 확인 2와 결과 보고에 낸다. 그림 검토는 `previews/look.json` 의 `fix` 에 고칠 점이나 `없음` 을 적어야 확인 2가 열린다. 이미 동결한 의견과 이미 연 확인 2는 막지 않는다. Codex 에는 이 훅이 없어 지시로만 이어 간다.
- `persona-feedback-ui`: 의견 25건 가운데 10건이 거의 같은 말이던 것, 항목의 문제와 결정의 까닭에 "의견이 여러 번 나옴" 을 쓴 것, 확인 2의 글과 마지막 보고에서 줄이 빠진 것, 처음 문제가 풀렸는지를 개선본을 만든 세션이 직접 적은 것. 이제 `opinions assign`, `opinions check`, `compare` 가 에이전트에 줄 글을 `agents/brief-*.md` 로 만들고 세션은 그 경로만 전한다. 한 화면의 같은 요소를 지적한 의견은 세 건까지 두고, 나머지는 이미 나온 말의 목록과 함께 한 사람에 한 번만 다시 받는다. `items check` 는 의견이나 사람의 수를 근거로 쓴 글을 돌려보낸다. Claude Code 의 `run-stop` 훅은 확인의 글과 `결과 보고에 그대로 옮길 줄` 이 답에 그대로 없으면 한 번 막고 그 글을 돌려준다. `recheck.json` 은 검토 에이전트의 파일로 프로그램이 만들고, 누가 봤는지 결과 보고에 나온다.
- `rfp-author`: 업체에 보내는 문서에 "부록. 발주 전 확정 항목" 과 "법무 확인" 같은 발주자 내부 사정이 남던 것. 틀에서 부록을 없애고 그 말을 "발주자 확정" 으로 바꿨다. `vendor-check.mjs` 는 이름을 바꾼 부록과 내부 말을 잡고, 정할 것의 목록을 `references/open-items.md` 에 써서 그 경로를 답에 옮길 줄로 내며, 제목만 바꾸고 반영했다고 적은 검수 지적을 돌려보낸다.
- `front-qa`: 완료 보고가 스펙에 있는 규칙을 "명시하지 않는다" 고 옮기거나, 스펙에 없는 차이를 "없음" 으로 적던 것. 이제 스펙의 말로 적은 글이 스펙 파일에 그대로 있는지 확인하고, 고치기 전과 레퍼런스가 다르면 늘 두 동작과 그 글을 함께 보인다.
- `front-qa`, `ralph-qa`, `ultra-chain`, `visual-ralph`(이것을 쓰는 `all-in-one`, `ultra-init` 도): 비용 한도를 물은 뒤 "끝까지 진행해 줘" 라는 답을 "한도 없음" 이라는 답으로 적던 것. 이제 답에 한도가 없다는 말이나 그 금액이 없으면 그 사실을 보고에 적는다.
- `ultra-interview`: 검색 결과에만 나온 주소가 조사 표의 "연 주소" 칸에 실리고, 법을 근거로 한 가정에 관계없는 곳이 "연 곳" 으로 붙던 것. 이제 조사 표의 주소를 세션 기록과 견줘, 연 자취가 없으면 여는 명령과 함께 돌려보낸다. 끝까지 남은 주소는 "열지 않음" 으로 적는다. 기록을 읽을 수 없는 환경에서는 견주지 않는다.
- `front-qa`: 구현, 승인, 게이트까지 끝내고 로컬 커밋을 하지 않은 채 "완료" 로 보고하던 것. 이제 보고 명령이 이번 작업의 파일만 댄 `git add` 와 `git commit` 을 내고 돌려보낸다. 시작 전부터 있던 사용자의 변경은 넣지 않고, 커밋이 두 번 안 되면 커밋하지 않은 파일을 보고의 머리에 적는다.
- `audit-web-page`: 결함이 있는 화면과 없는 화면의 첫 줄이 같은 "통과 아님" 이라 결함이 있는지 알 수 없던 것. 이제 점검 도구가 실패 개수(0개도)와, 확인한 항목에서 결함을 찾았는지를 답의 첫 줄로 쓸 문장으로 낸다.
- `audit-web-page`: 막대의 이름표가 "1일"~"7일" 인 그림을 "1~7월", "월별" 이라고 보고하던 것. 이제 점검 도구가 canvas 와 svg 에 적힌 글자를 모아 그림마다 답에 옮길 줄로 내고, 거기 없는 단위나 기간을 붙이지 않게 한다. 그림 파일, WebGL 처럼 글자를 모으지 못한 그림은 그렇다고 적는다.
- `ultra-interview`: 검사에 걸린 낱말이나 줄을 지우고 다시 내면 그대로 지나가, 정하지 않은 것이 있는데도 "미해결 0" 으로 나오던 것. 이제 지운 말과 되살릴 줄을 알리며 다시 돌려보내고, 끝까지 없으면 열린 물음으로 올려 미해결로 센다. 범위 밖이면 까닭을 적고 지나가며, 그 물음과 까닭이 글에 나온다. 법 낱말이 걸리면 물음을 그대로 두고 지나가는 줄을 완성해 맨 앞에 보인다.
- `ultra-chain`: Claude Code 에서 단계 가운데에 "다음으로 ... 하겠습니다" 라고 쓰고 턴을 끝내던 것. 이제 이 스킬의 Stop 훅이 진행 중인 실행의 턴을 이어 가게 하고 원장이 아는 다음 할 일을 낸다. 사용자의 답을 기다릴 때(`chain-ledger.mjs wait` 로 기록), 백그라운드 작업이 돌 때, 다른 세션의 실행일 때는 막지 않는다. 새 기록 없이 다섯 번 멈추려 하면 놓아준다. `BANKER_NO_CHAIN_CONTINUE=1` 로 끈다. 켜져 있는 `ralph` 는 다시 부르지 않고 PRD 절차부터 이으라고 알린다.
- `ultra-chain`: 앞 단계의 끝을 적은 파일(`.event.json`)을 다음 단계에 그대로 다시 넘겨, 하지 않은 판정과 시험이 그 단계의 것으로 마지막 글에 나가던 것. 이제 기록에 쓴 파일은 스크립트가 지우고, 같은 내용을 다른 단계에 넘기면 거부한다. 판정, 시험, 화면 기록도 그 단계의 것만 받는다(예: `critic` 은 구현 단계만).
- `ultra-interview`: 조사나 `lfm` 이 막히면 그 사정을 답으로 보내고 턴을 끝내 질문이 나오지 않던 것. 이제 Claude Code 에서는 Stop 훅이 그 턴을 세 번까지 막고, 못 한 조사를 적는 꼴과 실행할 명령을 돌려준다. 나온 글이 마지막 답에 없을 때도 한 번 막는다. 사용자가 그만두라고 했거나 뒤에서 도는 일이 있으면 막지 않는다.
- `play-qa`: 줄을 다시 찍은 뒤에도 앞 촬영을 보고 적은 장 번호와 까닭, 앞뒤 그림의 글이 `code` 만 고치면 통과해, 열어 보지 않은 장이 보고에 실리던 것. 이제 스크립트가 칸마다 어느 촬영을 보고 적은 것인지 적어 두고, 촬영이 바뀌었는데 그대로 남은 칸은 지금 그림을 보고 다시 적게 한다(다시 보아도 같으면 `again`). 두 번 돌려보내도 다시 적지 않은 줄은 `확인하지 못함` 으로 보고한다.
- `video-build-guide`, `ultra-interview`: 같은 턴에 다시 합치거나 다시 낸 글을 파일로 돌리거나 잘라서 보면, 답을 확인하는 훅이 앞의 낡은 글을 보내라고 하던 것. 이제 다시 실행하면 앞의 글을 요구하지 않고, 출력을 돌린 파일을 읽었으면 그 새 글을 본다.
- `ultra-chain`: 구현 단계의 검토를 여러 회차 돌린 뒤 한꺼번에 기록하면 첫 회차가 뒤 회차의 답까지 써 버려, 모두 승인했는데도 다음 회차가 거부되고 실행이 멈추던 것. 이제 이름에 적힌 회차대로 답을 나누고, 거부할 때 어느 에이전트의 답이 몇 회차에 쓰였는지와 할 일 하나를 알린다. 기록하지 않은 회차에 반대가 있거나, 승인이 그 좌석의 앞 회차 반대보다 먼저 받은 것이면 승인으로 치지 않는다. `ralph` 의 PRD 를 쓰지 않고 구현한 때는 `ralph-signoff.mjs` 가 마무리 명령 대신 계획의 이야기로 PRD 를 쓰고 검토자에게 승인을 받으라고 알린다(`front-qa`, `visual-ralph`, `ralph-qa` 의 사본도 같음).
- `ultra-chain`: `--auto` 에서 `lfm` 의 검사가 통과하지 못했다는 까닭으로 인터뷰 단계를 멈추고 끝내던 것을 고쳤다. 단계가 남겨야 할 것을 남기지 않고 멈춤을 기록하면 장부가 한 번 돌려보내며 지금 할 일을 알리고, 같은 명령을 다시 돌리면 받는다. 연쇄가 멈추거나 `--auto` 로 도는 동안에는 `ultra-interview` 의 Stop 훅이 인터뷰 글을 마지막 답으로 요구하지 않는다. `lfm` 의 Stop 훅도 연쇄가 부른 조사의 글을 요구하지 않는다.
- `ralph-qa`(이것을 쓰는 `ultra-chain` 등): 계획만 검토할 때 출처-독립 좌석이 "아직 구현되지 않음" 을 blocker 로 되풀이해 내서 구현 전에 멈추던 것. 이제 diff 가 비고 `review` 줄이 있으면 `prepare` 가 모든 좌석에 문서를 판정하라는 고정 문장을 넣는다. 출처-독립 좌석은 받지 않은 저자의 기준과 견주었다고 쓰지 않는다. 보고의 "시험 약점(참고)" 줄에서 코드 표기가 깨지던 것도 고쳤다.
- `play-qa`: 모델이 적은 근거에 놀아 본 판의 수나 시간이 틀리게 적혀도(12초씩 3판을 "3판 36초씩") 그대로 보고에 실리던 것과, `guide` 를 적지 않은 시작 줄이 같은 결함인데 따로 세이던 것. 이제 점수 줄의 근거에 적은 판의 수와 시간은 지우게 하고, 앞뒤 그림의 칸은 잰 값과 다를 때 돌려보내며, `guide` 가 없는 줄은 같은 조작의 줄과 묶는다.
- `play-qa`: 별이 비켜 간 받침 옆을 지나거나 놀이판 아래로 나갔는데 "닿는 자리에서 사라짐" 으로 짚어, 보이는 별이 사라졌다는 거짓 관찰이 보고에 실리던 것. 이제 사라졌는지를 다음 장에서 같은 색의 물건을 찾아 가르고, 번쩍인 장이 있어도 닿은 다른 장을 버리지 않는다. 그림에 없는 점수("점수 3")나 틀린 자리를 모델이 앞뒤 그림의 칸에 적던 것도 고쳤다. 바뀐 점수, 옮겨 간 거리, 그대로인 줄의 앞뒤 칸은 스크립트가 잰 값으로 채운다.
- `play-qa`: 브라우저가 뜬 직후 첫 탭에서 오류가 나면, 오류를 적고도 브라우저를 닫지 않아 명령이 끝나지 않던 것. 이제 브라우저를 닫고 처음 오류를 알린 뒤 종료 코드 3 으로 끝난다.
- `play-qa`: `report` 가 빠진 줄을 돌려보내거나 `run` 만 끝난 상태에서, 모델이 그림을 보고 판정표를 손으로 써서 끝내던 것(한계와 사용자 몫이 빠짐). 이제 Claude Code 의 Stop 훅(`hooks/reply-check.mjs`)이 게임 폴더의 기록을 보고, 보고 글이 나오지 않았으면 다음에 칠 명령을 주며 한 턴에 세 번까지, 나온 글이 답에 없으면 한 번 돌려보낸다. 한 턴에 게임을 둘 보면 둘 다 요구한다. 브라우저나 게임이 열리지 않은 때, 물음으로 끝난 답, 다른 스킬이 부른 때는 막지 않는다. Codex 에는 이 훅이 없다.
- `play-qa`: 멀쩡한 게임에서 `more` 의 탭이 게임 화면 밖을 짚어 반응이 없었는데, 같은 줄의 다른 탭으로 시작됐는데도 탭으로 시작되지 않는다는 결함을 내던 것. 이제 게임 화면 밖을 짚은 방법만으로는 결함을 받지 않는다. 자리마다 정말 다르면 제목, 되풀이할 순서, 앞뒤 그림이 안 되는 자리를 말하고, 바뀐 자리도 함께 적는다. "탭: 해도 시작되지 않음" 처럼 끊기던 결함 제목도 "탭으로는 시작되지 않음" 으로 고쳤다
- `play-qa`: macOS 에서 게임 화면 밖을 끌면 화면 전체가 끌려갔다 돌아오는 동작 때문에, 끌기를 듣지 않는 게임을 "바뀜" 으로 재던 것. 이제 게임을 열 때 그 동작을 끈다. 게임의 스크롤과 터치 처리는 그대로다
- `play-qa`: 느린 기기에서 화면이 고르지 않게 찍히면, 조금 갔다가 다음 장에 멀리 간 상자를 "다른 것에 닿아 사라짐" 으로 짚고 결함이라고 적게 하던 것. 이제 같은 색과 크기의 것이 가던 줄 위의 가까운 곳에 새로 있으면 옮겨 간 것으로 본다. 받침에 받힌 별은 전처럼 짚는다.
- `play-qa`: PC 와 휴대폰의 같은 결함을 한 건으로 묶으면서 되풀이할 순서, 잰 것, 근거를 먼저 적은 기기의 것 하나로 적어, 끌기만 한 휴대폰에 방향키를 누르라고 하던 것. 이제 기기마다 제 것을 적고, 같은 글은 한 번만 적는다. 한 기기만 멈췄거나 자리마다 갈렸으면 제목에, 되는 시작 방법에는 그 방법이 된 기기를 적는다. 휴대폰을 키로 시작했으면 흉내 낸 키이고 실제 휴대폰에는 키보드가 없다고 덧붙인다.
- `play-qa`: 안내는 "왼쪽, 오른쪽 키" 인데 모델이 A 키 줄을 만들어 "안내대로 되지 않음" 결함으로 세던 것과, 잰 줄을 조작표에서 지우면 보고에서 말없이 사라지던 것. 이제 안내에 없는 키의 줄은 받지 않고 지우라고 한다(글자 키는 안내가 WASD 나 그 글자를 적은 때만). 안내의 키를 읽지 못했으면 막지 않되, 그 키가 답하지 않은 것은 결함 수에 넣지 않고 "확인할 것" 에 적는다. 잰 뒤에 지운 줄은 잰 값과 함께 "한계" 에 적는다.
- `play-qa`: 왼쪽 키가 어느 방법에서도 그대로이고 오른쪽 키는 144 화소 갔는데, 모델이 "왼쪽으로 약 40 화소 옮겨 간 것이 그림에서 보임" 이라며 `확인하지 못함` 으로 적어 결함이 보고에서 빠지던 것. 이제 같은 기기에서 짝이 되는 방향 키나 끌기가 움직였으면 잰 값을 들어 결함으로 고치라고 두 번까지 돌려보내고, 그래도 두면 결함으로 싣고 모델의 말은 옮기지 않는다. 움직임이 아닌 다른 까닭이면 결함 수에 넣지 않고 맨 위에 직접 확인할 것으로 적는다. 저절로 움직이는 것이 가렸거나, 아주 작게라도 달라진 화소가 있거나, 벽에 붙어 갈 자리가 없으면 전처럼 `확인하지 못함` 을 받는다. 같은 키를 더 오래 누른 방법이 가림 없이 그대로면 그 줄을 가려진 것으로 보지 않는다. 모두 가려진 줄에 모델이 그림을 보고 지어 적은 좌표와 화소 수(그대로인 막대를 "x≈105, 13 화소 왼쪽으로")는 두 번까지 돌려보내고, 그래도 남으면 그 칸을 "가려져 재지 못함" 으로 바꿔 싣는다.
- `ralph-qa`(이것을 쓰는 `ultra-chain` 등): 보고하기 전에 판정 기록을 지우고 새로 시작해, 일곱 번 돌고도 `반복: 3/5` 로만 보고하던 것. 이제 판정이 적힌 기록은 `report` 가 보고를 낸 뒤에만 지워지고, 그 전에는 `not-reported` 로 멈춰 이어 할 명령을 낸다. 버릴 때는 `cleanup --force` 이고, 버린 횟수를 알린다.
- `ultra-interview`: 모델이 바꿔 쓴 확인하는 말이 사용자의 말로 마지막 글에 실리고, 지우면 스크립트가 되살리라고 하던 것. 이제 `replies`, `confirmed`, `said` 의 문장을 세션 기록과 견줘, 사용자가 한 적 없는 말이면 사용자가 보낸 글을 보이며 돌려보낸다. 끝까지 남은 말은 글에 싣지 않는다. 사용자가 가정을 확인했는데 옮기지 않았으면 기록의 그 말로 확인을 적는다. 기록을 읽을 수 없는 환경에서는 견주지 않는다.
- `ultra-interview`: 법이 정한 것을 "법 근거 없음" 이라 알리던 것. 이제 읽은 조문이 "대통령령으로 정하는" 처럼 하위 법령에 맡겼으면 그것을 여는 명령과 함께 돌려보내고, 열지 못했으면 그 사실이 마지막 글에 남는다. "확인하지 못함" 은 법이 정하지 않는다는 까닭으로 받지 않고, 관계없는 조문의 줄에 번호만 더한 것도 조사로 보지 않는다. 견주는 조문은 `fetch` 로 받은 것이다.
- `ultra-interview`: 머리말만 받은 쪽을 "본문을 받지 못함" 이라고 적으면 지나가던 것, 다른 것을 조사한 줄에도 "조사에서 답 없음" 이 붙던 것, "=" 이 둘인 가정이 한 줄로 지나가던 것, 전문가 작업 방식의 본문을 읽은 곳 수가 연 곳 목록과 어긋나던 것. 이제 앞의 것은 `fetch` 로 받아 본 뒤에만 지나가고, 조사하지 않은 물음은 "조사하지 않음" 으로 적으며, 나머지는 돌려보낸다.
- `setup-java`, `setup-python`, `setup-sandbox`, `motion-graphic-setup`, `vertical-pptx-setup`: 한 턴에 여럿을 이어 설치하면 마지막 스킬의 확인 결과만 답에 있는지 봐, 앞 스킬의 확인 결과를 줄여 쓴 답이 그대로 나가던 것과, 다시 확인하며 출력을 파일로 돌리거나 자르면 앞의 낡은 결과를 보내라고 하던 것. 이제 Stop 훅이 스킬마다 마지막 확인 결과를 모아 답에 빠진 것을 한 번에 돌려주고, 그 뒤에 고친 것이 있으면 다시 확인하라고 한다.
- 설치 스킬, `video-build-guide`: Stop 훅이 돌려준 보낼 글을 모델이 이미 보낸 것으로 여겨, 본문 없이 "이 글 위에 적힌 항목은" 으로 시작한 답이 나가던 것. 이제 돌려주는 말의 끝에 답의 첫 줄과 그 글이 아직 보이지 않았다는 것을 적고, 다시 쓴 답에도 글의 줄이 빠졌으면 한 번 더 돌려준다(한 턴에 두 번까지).
- `ultra-chain`: 받은 플래그를 모두 첫 명령에 붙이면 `--boxes=none` 을 모르는 옵션으로 거부해, 아무 단계도 하지 않고 끝나던 것을 고쳤다. 이제 첫 명령이 이 스킬의 플래그를 모두 받아 실행 기록에 남기고, 그 값을 쓰는 단계의 할 일에 다시 보여 준다. 고쳐 부를 수 있는 거부에는 다시 부를 명령이, `--run` 과 `--from` 에는 이어 하기 명령이 나온다.
- `ultra-chain`: `--auto` 인데 계획 검토 5회 가운데 2회차에서 "검토자의 의견이 앞 회차와 반대라 사용자 결정이 필요하다" 며 구현 없이 멈추던 것. 이제 검토에 회차가 남았으면 멈춤을 받지 않고, 엇갈린 의견을 정하는 규칙과 다음 회차의 명령을 돌려준다. 보고가 없다고 적어 이 검사를 지나갈 수도 없다. 끝내 이어 갈 수 없으면 회차마다 두 번 돌려보낸 뒤 받는다. 앞 회차에서 정한 기준과 그 까닭은 다음 회차의 검토자에게 전해지고, 묻지 않고 새로 정한 기준은 마지막 글의 사람이 볼 것에 나온다.
- `ultra-interview`: 법이 정하는 보관 기간을, 조문을 받지 못했다는 까닭으로 사용자에게 묻거나 추천으로 정하던 것. 이제 조문을 읽지 못한 채로는 돌려보내고, 끝내 읽지 못하면 스크립트가 "법령이 정하는 값을 따름" 이라는 가정으로 옮겨 그 사실을 글에 적는다. 조 번호를 잘못 적어 제목만 온 법령 주소는 `fetch` 와 돌려보내는 글이 그 까닭을 알린다.
- `ultra-interview`: 다른 조문만 열고 "보관 기간이 없음" 이라고 적으면 법이 정한 보관 기간을 사용자에게 묻던 것. 이제 `fetch` 로 받아 둔 조문이 그것을 말할 때만 읽은 것으로 치고, 아니면 연 법의 전체에서 찾는 명령과 함께 돌려보낸다. 가정과 원문을 견준 뒤 조문의 조건("1년 미만")을 지우던 것도 고쳐, 받은 원문에 있는 조건은 원문을 보이며 인용을 넓히게 하고 지우면 한 번 돌려보낸다. 사용자가 하지 않은 말("필수")을 답에 더했는지도 견주고, `curl` 로 연 정상 조문 주소에 "그 조가 없음" 이라고 하지 않는다.
- `ultra-interview`: 퍼센트 인코딩한 긴 근거 주소를 모델이 옮겨 적다 깨뜨려 열리지 않던 것. 이제 사용자에게 보낼 글에서는 주소의 한글을 풀어 짧게 낸다.
- `ultra-interview`: 스킬이 받는 인자(`--threshold`, `--no-research`, `--auto`, `--nested`)를 `new` 와 `ask` 가 거부해 `ultra-chain` 이 부른 인터뷰가 첫 명령에서 막히던 것. 이제 모두 받아 뒤 단계가 이어 쓰고, 틀린 인자는 까닭과 고친 명령을 낸다. `--auto` 와 `--no-research` 를 받아도 검사는 그대로 한다.
- `ultra-interview`: `--no-research` 를 받지 않고도 받았다고 적으면 웹을 한 번도 열지 않은 인터뷰가 지나가던 것. 이제 돌려보내며, 웹을 열거나 열지 못한 오류를 그대로 적게 한다. 사용자가 말로 웹 조사를 하지 말라고 한 때는 그 인자를 붙여 이어 간다.
- `ultra-interview`: 한 줄에 여럿이라고 돌려보낸 사실을 여러 줄로 나눠 모두 남겼는데도 어느 줄에도 없다고 되풀이해 돌려보내던 것. 이제 나눠 적은 줄을 모아 보고, 빠진 낱말이 있으면 그것만 짚는다. 걸릴 때 이미 있던 다른 줄에 같은 낱말이 있는 것은 세지 않는다. "React 19/TypeScript" 처럼 빗금으로 이은 이름과 "상단에 두고, 옆에 둔다" 처럼 이은 문장도 여럿으로 보고, 전문가 관행 둘 이상이 한 가정의 부분을 나눠 가졌다고 적으면 그 가정을 나누게 한다.
- `ultra-interview`: 웹 검색을 한 번도 하지 않고 "웹 검색으로 찾지 못함" 이라고 적은 까닭이 글에 나가던 것. 이제 세션 기록에 검색이 없으면 검색 도구로 한 번 찾으라고 돌려보내고, 그래도 하지 않으면 그 까닭 대신 "웹 검색을 하지 않음" 을 적는다. `lfm` 의 작업 폴더를 `clean` 없이 지운 때도 `lfm` 을 다시 부르라고 돌려보내고, 끝내 하지 않으면 조사를 마치지 못한 것으로 적는다.
- `ultra-interview`: 까닭을 적는 칸(`notLaw`, `removed`, `failed` 등)에 "없음" 이나 "-" 만 적어도 까닭으로 읽혀 검사를 건너뛰거나 항목이 셈에서 빠지던 것. 이제 빈 칸으로 읽는다. 사용자가 "없음" 이라고 답한 것은 그대로 답으로 둔다.
- `ultra-chain`: `--auto` 인데 구현과 시험을 마치고도 검토자를 한 번도 띄우지 않은 채 "이 턴에서 끝내지 못함" 으로 멈추던 것과, 멈춘 뒤 OMC 의 ralph 를 끄지 못해 마지막 글이 끝내 나오지 않던 것. 이제 단계를 끝내지 않고 멈추려 하면 어디까지 했는지 읽어 다음 할 일 하나와 그 명령을 돌려주고, 같은 자리에서 두 번 돌려보낸 뒤 받는다. 마지막 글을 내는 명령은 켜진 상태의 세션 번호와 파일, 끄는 호출을 대고, 두 번 알려도 켜져 있으면 스스로 끄고 글을 낸다. 실행 번호를 세션 번호로 잘못 쓰지 않게 첫 명령과 `show` 가 내는 칸의 이름을 `id` 에서 `run` 으로 바꿨다.
- `ultra-chain`: 요청에 없는데 정한 것(예: `--due` 를 두 번 주면 거부)이 마지막 글의 사람이 볼 것에 빠지던 것과, `--due=2026-12-31` 같은 입력이 말없이 제목으로 저장되던 것. 이제 명세에 "요청 밖에서 정한 것" 절이 있고, 붙여 쓴 값, 되풀이, 자리, 모르는 옵션을 어떻게 다룰지 비워 두면 두 번까지 돌려보낸다. 그 절의 줄은 스크립트가 모두 사람이 볼 것에 넣는다.
- `ultra-chain`: 구현 검토자들이 회차마다 다른 입력 모양을 지적하고 고칠 때마다 앞의 기준이 깨져, 정한 5회를 넘겨 8회차까지 돌고 멈추던 것. 이제 기준의 차례를 요청, 수용 기준, 계획의 원칙으로 못박고, 검토자는 지적마다 그 자리의 표지를 붙인다. 회차를 다 쓰면 다음 회차를 받지 않고, 남은 지적이 모두 요청과 수용 기준 밖이면 사람이 볼 것에 넣고 이어 가며, 아니면 멈춘다. 같은 차례는 `ralph-qa` 의 계획 검토 기준에도 있다. 끝난 실행의 마지막 답이 최종 보고의 글이 아니면(Claude Code) 두 번까지 돌려보낸다.
- `ultra-chain`: 목업의 기대 출력과 실제 출력을 견준 기록에 모델이 만든 스크립트가 결과와 상관없이 `same` 을 적던 것. 이제 `chain-ledger.mjs compare` 가 견주고 기록하며, 손으로 적은 대조 결과는 받지 않는다. Windows 에서 저장소 경로가 없는 옛 실행의 `show` 와 `event` 가 종료 1 로 끝나던 것도 고쳤다.
- `ultra-chain`: 시험을 고쳐 게이트를 다시 돌린 뒤 기록하지 않으면 최종 보고의 시험 표가 고치기 전 회차를 보이고, 통과 수가 늘 비던 것. 이제 합의 검증의 승인과 단계의 끝을 적을 때 장부가 실행기의 기록에서 마지막 회차를 스스로 채우고, 기록이 아예 없으면 돌릴 명령을 두 번까지 돌려준다. 시험 수는 node:test 의 출력에서 읽는다.
- `front-qa`, `visual-ralph`: 완료 보고가 `/oh-my-claudecode:cancel` 을 부르라고만 해, 그것이 ralph 를 끄지 못하면 같은 말을 되풀이하고 보고가 나오지 않던 것. 이제 이 세션의 상태 파일과 그대로 부를 호출을 내고, 두 번 뒤에도 켜져 있으면 이 세션의 것만 스스로 끄고 보고를 낸다.
- `rfp-author`: 검수 지적의 자리 셋 가운데 하나만 고치고 "11건 가운데 10건을 고쳤다" 고 답하고, 스크립트가 낸 줄을 줄여 옮기고, 웹 조사를 빼 달라는 말을 다른 단계까지 건너뛴 까닭으로 적던 것. 이제 `vendor-check.mjs` 의 `review` 가 검수 때의 원고 사본과 요청 파일을 남기고, `findings` 가 검수 답의 원문을 하위 에이전트의 기록에서 읽어 지적마다의 자리를 뽑는다. `final` 은 그 자리의 글이 바뀌었는지만 재어 `[보낼 글]` 로 내고, 그대로인 자리와 그 까닭을 사용자에게 보인다. Claude Code 에서는 이 글을 빼거나 줄인 답을 Stop 훅이 돌려보낸다. 원고보다 오래된 변환본도 알린다. 입력 자료에 없는 "화면 정의" 를 착수 후 줄 자료로 적게 하던 틀의 예시도 뺐다.
- `rfp-author`: 보내기 전에 정할 것의 목록이 줄의 머리말을 이름으로 써서, 6개월로 정한 사업 기간을 정할 것으로 내던 것(빈 것은 착수일). 이제 〈OPEN〉 안의 말이나 바로 앞의 말로 이름을 짓고, 같은 것은 한 번만 적어 목록을 줄였다. 이어진 물음에 목록을 간추려 답하다가 정할 것이 빠지던 것도, `final` 이 앞에 준 `--file`, `--skipped`, `--no-review` 를 기억하고 다시 돌릴 짧은 명령을 내어 막는다. 전문가 작업 방식 조사의 결과도 건너뛴 까닭도 없으면 그 사실을 답에 적는다.
- `front-qa`: 끝까지 마치고 `stopped` 에 "없음" 을 적으면 멈춘 것으로 읽혀, 모든 검사를 건너뛴 "미완료: 없음" 보고가 나오던 것. 이제 그런 말은 빈 것으로 보고, 진짜 까닭이 적혀 있어도 고칠 것을 한 번은 돌려보낸다. 근거 칸의 `파일:줄(설명)` 과 쉼표로 이은 줄 번호를 읽고, 읽지 못한 근거는 "없음" 이 아니라 적은 그대로와 까닭을 보인다.
- `visual-ralph`: 스크립트가 낸 보고 뒤에 모델이 보고와 어긋나는 말을 덧붙이던 것. 이제 Claude Code 의 Stop 훅이 그 글만 보내게 한 번 돌려보내고, 멈춘 까닭은 `report --stopped` 로 보고 안에 넣는다. 검토자에게 주는 글은 "다른 화소 0개" 가 두 스샷끼리 견준 값인지 목표 그림과 견준 값인지 밝힌다.
- `ultra-chain`: 사용자가 빼라고 하지 않은 시각 검토를 "CLI 라서" 건너뛰고 "완료" 로 끝내던 것. 이제 `--skip` 에 없는 건너뜀은 할 일의 명령과 함께 두 번까지 돌려보내고, 그래도 건너뛰면 `STOPPED` 로 끝나며 사람이 볼 것에 적힌다. 단계의 끝을 거절할 때마다 다음 할 일 하나를 그대로 칠 명령으로 낸다. 실제 출력을 목업과 같은 틀에 담는 일은 새 명령 `chain-ledger.mjs frame` 이 한다. 박스를 쓰지 않았다는 말은 사람이 볼 것에 한 번만 남는다.
- `ralph-qa`: `spec.md` 의 `new` 줄이 이미 스테이징한 새 파일이면 `list` 로 멈추던 것. 이제 diff 에 이미 실리는 파일은 받아들이고 알리기만 한다.
- `ultra-chain`: 건너뛰거나 멈춘 까닭, 보고 원문을 넣지 못한 까닭, 수용 기준을 고친 까닭에 "없음" 을 적어도 받던 것. 이제 빈 것으로 본다.
- `all-in-one`, `ultra-chain`, `ultra-init`, `front-qa`, `visual-ralph`: `claude -p` 로 돌린 실행에서 모델이 질문 도구가 있다고 잘못 알리면 비용 한도를 묻고 거기서 끝나던 것. 이제 그 실행은 모델의 말과 상관없이 묻지 않고 이어 간다. 요청에 적은 금액이나 "한도 없음" 은 지금처럼 앞선다.
- `ultra-chain`: 5단계 critic 좌석에 줄 diff 를 `ralph-qa` 의 `prepare` 로 만든 뒤 그 출력을 따라 `ralph-qa` 의 `verdicts` 와 `report` 까지 부르다가 한 번 거절당하던 것. 이제 `prepare` 는 diff 를 만드는 데만 쓰고, 판정은 연쇄의 장부에만 적는다.
- `front-qa`: 검토 뒤에 시험 파일이 바뀌어 밀린 줄 번호가 완료 보고의 근거로 그대로 나가던 것. 이제 `front-qa-report.mjs` 가 그 줄이 어느 시험의 것인지 읽어(`test-spans.mjs`), 시험의 일부만 가리키면 그 파일의 시험 목록과 함께 두 번까지 돌려보내고, 보고에는 줄 옆에 시험 이름을 적는다. Architect 가 `architectStatus: APPROVE` 로 답했는데 보고에 "판정 줄 없음" 으로 적히던 것도 고쳤다.
- `ultra-chain`: 안쪽 스킬을 이미 불렀는데도 Stop 훅과 장부가 다섯 번 모두 같은 스킬을 다시 부르라고 해, 완료도 멈춤도 아닌 채 표제 없이 끝나던 것. 이제 세션 기록과 그 스킬의 작업 폴더를 읽어 이어 할 자리 하나를 실제 경로와 명령으로 낸다(`lfm` 의 검사가 남긴 것, 인터뷰의 항목 파일, `ralph-qa` 의 다음 명령). 새 기록 없이 되풀이해 멈추면 못 한 조사로 적고 넘어가는 길, 끝으로 멈춤을 기록하고 최종 보고를 내는 길로 바꾼다. 그때는 장부도 그 멈춤을 받는다. 훅, `now`, 거절 글은 한 곳에서 만든다.
- `ultra-chain`: `--auto` 에서 인터뷰가 청한 `lfm` 을 한 번도 부르지 않고 멈춤을 세 번 청하면 받아 주던 것. 인터뷰는 못 한 조사를 드러낸 글로 늘 끝낼 수 있으므로, 이제 멈춤을 받지 않고 이어 갈 길을 하나씩 바꿔 가며 실제 호출로 낸다. 사용자의 말, 막힌 웹, 스크립트의 오류, 보수적인 쪽이 없는 물음이 기록에 있으면 전처럼 받는다. 여덟 번을 돌려보내도 멈추기만 하거나 훅이 턴을 다섯 번 이은 뒤에는 받되, 이어 갈 수 있었다는 사실을 마지막 답의 "사람이 볼 것" 에 적는다.
- `ultra-chain`: `--auto` 에서 자료 조사나, 아무것도 부르지 않은 합의 계획, 구현, 합의 검증도 멈춤을 세 번 청하면 받아 주던 것. 이제 인터뷰처럼 돌려보내며 첫 호출을 실제 경로가 든 명령으로 낸다. 조사는 못 한 조사로 적고 다음 단계로 가는 길까지 낸다. 안쪽 스킬이나 하위 에이전트를 불렀거나 산출물이 있으면 전과 같다. 조사하지 않고 끝낸 자료 조사도 마지막 답의 "사람이 볼 것" 에 적는다.
- `ultra-chain`: 검토자의 지적을 고치려고 `ralph` 를 다시 연 채로 구현을 완료로 적을 수 있던 것. 고친 코드를 `ralph` 의 검토자가 보기 전에 다음 단계로 갔고, Codex 에서는 최종 보고 뒤에 Stop 훅이 턴을 이어 `ralph` 를 마쳤다는 글이 보고를 덮었다. 이제 구현과 합의 검증의 완료, 최종 보고는 열린 `ralph` 를 끝낼 때까지 기다리며 남은 일을 그대로 칠 명령으로 낸다(Claude Code 는 많아야 두 번). Codex 의 `ralph` Stop 훅도 이미 보낸 답이 있으면 그 답을 다시 보내라고 알린다.
- `ultra-chain`: 마지막 보고가 뒤에 부른 `ralph` 를 부르지 않았다고 적고, 구현 전에 게이트를 돌렸는데도 전후 비교를 못했다고 적던 것. 이제 구현이 끝날 때 장부가 세션 기록, 파일 시각, 게이트 기록에서 `ralph` 를 부른 때, 그 전에 바뀐 파일, 기준선이 돈 때를 재고, 보고는 어긋난 문장 대신 그 사실을 적는다. 확인하지 못한 것은 고치지 않는다.
- `ultra-init`, `all-in-one`, `ultra-chain`: Claude Code 의 `ralph` 에 넘기던 시험 명령이 거꾸로 판정하던 것. 시험 출력을 `grep` 으로 걸러 시험이 떨어지면 종료 0 이 되었고, `omc ralph verify` 는 종료 0 을 통과로 본다. 이제 시험의 종료 코드가 남는 명령을 권하고, Windows 에서는 거르지 않은 명령을 쓴다. `ralph` 의 승인을 적는 `ralph-signoff.mjs` 는 PRD 의 명령이 종료 코드를 잃으면(`| grep -v`, `| tail`, `|| true` 등) 고친 명령과 함께 한 번 돌려보낸다. `front-qa` 와 `visual-ralph` 에도 적용된다.
- `ralph-qa`: 보고의 `백본` 줄에 모델 이름이 하나뿐이라, 마지막 답이 검토자가 세션과 다른 모델로 돌았다고 잘못 풀어 쓰거나, 자기를 다른 모델로 알고 `APPROVE` 를 부정하던 것. 이제 `세션 모델(<잰 이름>, 전사에서 잼)과 같음` 으로 적고, 재지 못한 이름은 재지 못했다고만 적는다(`--model` 로 준 이름은 쓰지 않음). `report` 의 출력은 이 이름을 고치거나 덧붙이지 말라는 말로 끝난다.
- `ralph-qa`, `all-in-one`: 저자가 이번 세션에 쓴 메모를 `spec.md` 에 넣어 출처-독립 좌석이 읽었는데 보고가 "프레이밍 ✅" 로 적던 것. 이제 `prepare` 가 그런 글과 계획 파일을 처음 한 번 `author-text` 로 돌려보내고, 그래도 실리면 보고가 파일 이름과 함께 `⬜` 로 적는다. 사용자 요청에 이름이 나온 문서, 게이트 기록, diff 가 빈 문서 검토는 전과 같다.
- `motion-graphic-setup`: `npx hyperframes@latest` 로 깔고 진단까지 통과했는데 설치 확인이 "npx 캐시로도 되지 않음" 이라고 적던 것. npx 는 `hyperframes` 와 `hyperframes@latest` 를 서로 다른 자리에 깐다. 이제 두 꼴을 차례로 재어 된 꼴을 그대로 적고, 재는 시간의 상한은 그대로 둔다. 스킬은 판을 붙이지 않은 `npx hyperframes` 로만 부르게 했다.
- `single-mockup`: 마지막 답을 새로 쓰면서 디자인 CSS 가 1039바이트인데 420바이트라고 적던 것. 이제 빌드의 경고 줄과 보고 글이 실제 바이트를 적고, Claude Code 에서 `handoff.mjs` 가 낸 보낼 글이 마지막 답에 없으면 Stop 훅(`hooks/reply-check.mjs`)이 막고 그 글을 돌려준다. 저자가 검토자에게 이어 보낸 글에서 지금 판의 대상 해시를 불러 줘도 그 답을 승인으로 세던 것도 고쳤다. 이제 그 답은 세지 않고 검토자를 새로 띄우게 하며, 저자에게 내는 줄에서 해시를 뺐다. 다시 읽으라고 이어 보내는 것은 그대로 된다.
- `rfp-author`: 도구의 글은 지적대로 고쳐졌는지 재지 않았다고 하는데, 그 아래에 "지적은 모두 반영했고 다시 읽어 확인했다" 고 거짓을 덧붙이던 것. 이제 Claude Code 에서 스킬을 부른 턴의 답에 도구가 낸 글 말고 다른 글이 있으면 Stop 훅이 한 번 막는다. 뒤 턴의 물음에 답하며 붙인 말은 막지 않는다. 보내기 전에 정할 것의 이름에 이미 정한 앞 글이나 닫는 괄호가 딸려 오던 것("근거 표시율 100%, 답변 정확도 목표 몇 %", "%)와 복구 시간")도 고쳤다.
- `video-build-guide`: 다시 합친 출력을 `tail` 로 잘라 새 보고를 보지 못하고는, 앞의 보고를 고쳐 `[보낼 글]` 로 감싸 도구의 보고처럼 보내던 것. 이제 Claude Code 에서 보낼 글이라고 한 것이 도구의 출력에 없으면 Stop 훅이 한 번 막고, 자르지 않고 다시 돌리게 한다. `rfp-author` 와 `single-mockup` 도 같다.
- `video-build-guide`: 소리의 크기만 재고는 "말소리와 음악은 없지만 배경 소리가 있습니다" 라고 단정하던 것. 청하지 않았다는 도구의 글이 없다는 말로 읽혔다. 이제 `merge` 의 보낼 글과 `inspect` 의 할 일이 무슨 소리인지는 도구가 가리지 못하니 직접 들어 달라고 한다.
- `ultra-init`, `all-in-one`: 작업이 작다며 `ralplan`, `ralph`, `ralph-qa` 를 건너뛰고 직접 만든 뒤 끝내거나, 도중에 턴을 끝내던 것. 이제 Claude Code 에서 남은 단계가 있으면 Stop 훅(`hooks/stage-check.mjs`)이 막고 다음 할 일 하나와 그 호출을 낸다. 이미 고친 제품 파일은 되돌리지 않고 초안으로 두고 계획부터 하게 한다. 도구가 없거나, 합의가 없거나, `ralph` 가 막혔거나, `ralph-qa` 가 끝말을 냈거나, 사용자의 답을 기다릴 때는 막지 않는다. `BANKER_NO_STAGE_CONTINUE=1` 로 끈다.
- `ultra-init`, `all-in-one`: 마지막 답이 보고 블록과 다른 시험 수를 적거나(예: 블록은 "고치기 전 1개" 인데 아래에서 기준선도 "시험 5개 통과"), 정해진 첫 줄(`완료`, `ALL-IN-ONE COMPLETE`, `STOPPED(...)`) 대신 다른 말로 시작하던 것. 이제 Claude Code 에서 Stop 훅(`hooks/stage-check.mjs`)이 고칠 문장과 첫 줄을 한 번에 알리고 답을 다시 쓰게 한다.
- 최소 Node 16.7 에서 멈추거나 잘못 돌던 곳: `ultra-chain`, `visual-ralph`, `theme-selection` 의 `shot.mjs`, `setup-omc` 와 Codex `setup-omx` 의 설정 견주기(`Object.hasOwn`)는 돌게 했다. `ultraqa` 는 실행 폴더의 하위 폴더에 있는 하네스도 읽는다. `editable-motion-graphic` 의 재생 확인은 18.17 보다 낮은 Node 를 먼저 알리고 종료 3 으로 멈춘다. smoke 가 배포하는 스크립트를 모두 본다.
- `single-mockup`: 넘김 검토의 회차가 늘자 "수렴하지 않아 멈춘다" 며 `handoff.sha256` 과 보고 없이 어느 쪽으로 할지 묻고 끝내던 것. 이제 Claude Code 에서 `handoff.mjs` 가 할 일을 낸 채 끝내면 그 할 일과 명령을 주며 한 턴에 세 번까지 돌려보내고, 두 런타임 모두 할 일의 앞쪽에 남은 회차와 스스로 끝낸다는 것을 적는다. 안내의 문장만 고쳤으면 한글 검수를 먼저 마치고 독립 검토는 그 글로 한 번만 부르며, 좌석에게 바뀐 줄을 보인다. 넘기는 판을 여섯 명이 모두 본다는 것은 그대로다. 한글 검수가 아직 만들 때가 아닌 `handoff.sha256` 이 없다고 회차마다 반대하던 것도 고쳤다.
- `single-mockup`: 한글 검수가 5회차까지 반대로 끝나고, 보낼 글과 마지막 답에 사실이 아닌 말이 들던 것. 이제 안내의 초안이 디자인 블록의 수와 이름, 글꼴을 정한 규칙, 조회 조건을 그 파일의 사실대로 적는다. 한글 검수는 3회차부터 바뀐 줄과 앞 지적만 판정한다(사실이 틀린 문장, 채우지 않은 칸, 드러난 내부 경로는 늘 지적함). 안내의 글만 고친 판에서는 검토자가 그림을 연 기록과 앞의 판정을 버리지 않고, 뒤에 승인한 지적은 남은 것으로 적지 않는다. 출력을 `head` 로 잘라 보고 "보낼 글도 나오지 않았다" 고 답하면 Stop 훅이 한 번 막고 자르지 않고 다시 돌리게 한다(이 훅을 쓰는 다른 스킬도 같다). 고친 뒤 이어 부른 검토자가 앞 판의 답을 되풀이해도 같은 검토자만 다시 부르게 해 넘김이 끝나지 않던 것도 고쳤다. 이제 지시 파일의 이름이 판마다 다르고, 한 번 되풀이한 자리에는 앞 지적을 넘겨받은 새 검토자를 띄우며, 셋을 새로 띄워도 판정이 없으면 합의하지 못했다고 적어 끝낸다. 받는 팀 안내의 초안은 조사를 앞말에 붙여 쓴다.
- `rfp-author`: 구조와 배점의 합의 검토(2단계)에서 검토자를 띄우지 않고도, 마지막 답의 "건너뛴 단계" 에는 0단계와 4단계만 적던 것. 이제 `vendor-check.mjs` 의 `final` 이 계획을 검토한 하위 에이전트의 기록을 찾아, 없고 까닭도 받지 못했으면 "한 기록이 없음" 이라고 답에 적는다. 기록이 남지 않는 실행이거나 계획 파일만 있으면 했는지 확인하지 못했다고 적는다.
- `rfp-author`: 검수 지적을 고치며 메모에 없는 "2,000건을 24시간 동안 처리" 를 확정으로 적고 알리지 않던 것. 이제 `final` 이 `review` 에 준 입력 자료와 원고의 수치를 견주어, 자료에서 찾지 못한 수와 단위를 자리와 함께 답에 적는다. 저장된 원고 34개로 재니 28개에서는 아무것도 나오지 않고, 나온 11개 가운데 9개가 실제로 자료에 없이 정한 값이었다. 수가 없는 측정 조건은 재지 못해, 지적을 고칠 때 새로 정하지 않고 〈OPEN〉 으로 남기게 했다.
- `lfm`: 받다가 404 를 받은 주소가 있는데 "읽지 못한 1차 자료: 없음" 이라고 답하던 것. 이제 `lfm-report.mjs check` 가 받기 기록을 보고, 끝내 받지 못했고 한계에 적지도 않은 주소를 받은 응답과 함께 그 줄에 직접 적는다. 같은 글을 나중에 받았거나 옮긴 자리에서 받았으면 적지 않는다. 고치라고 돌려보내지 않는다.
- `lfm`: 받은 글에서 찾은 줄이 절 제목인데 그것을 표에 넣을 구절로 내어, 근거 표에 "Part 1: Dual writing" 이 들어가던 것. 이제 `lfm-report.mjs check` 가 그 제목 바로 아래의 본문 문장을 넣을 줄로 낸다. 표에 제목을 구절로 적었으면 아래의 문장을 보여 고치게 하고, 두 번 청한 뒤에도 그대로면 줄은 두고 한계에 적는다.
- `lfm`: 도구가 제 쓰기를 멈춘다는 구절을 `가동 중 쓰기를 잠시 멈출 수 있는 제어` 라는 이름으로 옮기고, 적용 항목에서 서비스의 쓰기를 멈추라는 말로 바꾸던 것. 앞의 검사는 가릴 때 적은 누가가 글에 있는지만 보고, 그것이 이름과 적용 항목에 남았는지는 보지 않았다. 이제 `lfm-report.mjs check` 가 누가가 도구인데 이름에도 적용 항목에도 누구의 쓰기인지 없으면 한 번 적게 하고, 그대로면 멈추는 이를 한계에 적는다.
- `vertical-pptx-setup`: 확인 글이 python-pptx 를 쓸 수 없다고만 적어, 3.9.6 이 있는 Mac 에서 모델이 "Python 3.9 이상을 찾지 못함" 이라고 지어 적던 것. 이제 찾은 Python 의 이름과 판, pptx 모듈이 없는 것인지 덱을 만들지 못한 것인지, 재지 못한 것인지를 적고 pptxgenjs 가 안 되는 까닭도 적는다. 감지는 `python3` 의 판도 낸다. Windows 의 확인이 `py` 로 Python 을 내려받게 할 수 있던 것도 막았다.
- `play-qa`: 별이 받침에 닿아 사라져도 점수가 0 인 결함을, 모델이 그 장에 새로 나온 다른 별을 보고 "떨어진 위치" 라고 적어 보고에서 조용히 빠뜨리던 것. 이제 닿아 사라진 장을 두고 `확인하지 못함` 이라 하거나 `saw` 에 글자까지 같은 글을 적으면, `report` 가 표시 자리를 짚어 그림을 한 번 다시 열게 한다. 그래도 `확인하지 못함` 이고 그런 장이 여럿이면 결함 수에는 넣지 않고, 보고 맨 위에 직접 확인할 것으로 장 번호, 되풀이할 순서와 함께 낸다.
- `play-qa`: 화면을 찍는 도중 링크로 게임을 떠나면, 다 찍은 뒤에 떠난 때와 달리 "끝내지 못함" 으로 적던 것(붐비는 PC). 이제 언제 떠나든 그때까지 찍은 장으로 재고, 옮겨 간 주소를 적는다.
- `deep-research`: 쪽을 받다가 실패했는데 그 주소를 `pages` 에 적지 않으면 보고서가 "열지 못한 자료: 없음. 적은 각도와 연 쪽을 모두 읽음" 이라고 하던 것. 이제 이 세션과 검증자의 받기 기록을 보고 끝내 읽지 못한 주소와 받은 오류를 스크립트가 적는다. 돌려보내지 않고, 받기 기록이 없으면 글은 그대로다.
- `deep-research`, `lfm`: 물음표 뒤의 번호만 다른 쪽이나 법령 이름이 한글인 주소를 같은 글로 보아, 하나를 읽으면 받지 못한 다른 쪽이 "읽지 못한 자료" 에서 빠지던 것. 이제 물음표 뒤와 한글 경로, 판 번호까지 견준다. 물음표 뒤에는 로그인 값이 있을 수 있어 `물음표 뒤는 뺌` 과 몇 곳인지만 적고, 검색 주소는 적지 않는다.
- `setup-omc`(Codex 는 `setup-omx`), `setup-node`: nvm 의 Node 로 옮길 때 nvm 이 권하는 `nvm use --delete-prefix` 를 쳐 사용자의 `~/.npmrc` 에서 `prefix` 줄을 지우고도 "쓰던 설정은 모두 그대로입니다" 라고 답하던 것. 그 경고가 나도 Node 는 이미 바뀌어 있으므로 지우지 않고 이어 가게 했다. `settings-diff.mjs` 는 npm 설정 파일도 견주어, 없어지거나 바뀐 키와 `prefix` 를 되돌리는 줄을 낸다. 토큰은 값을 적지도 보이지도 않는다. 그대로라는 말은 견준 파일의 이름과 함께만 한다.
- `visual-ralph`: 간격 하나에라도 이름을 쓰면, `margin-bottom: 20px` 처럼 값 그대로인 것이 남아도 보고가 "이름 없이 값만 남은 것 없음" 이라고 적던 것. 이제 색과 간격마다 이름이 있는지와 값 그대로인 것의 수와 값을 적고, 어느 줄에서 무엇을 셌는지도 적는다. 돌려보내는 조건은 같다. 판정이 없는데 판정자가 적은 차이를 "없음" 이라고 적던 것도 고쳤다.
- `lfm`, `ultra-interview`: 한 명령으로 한 검색 여럿이 모두 봇 확인 쪽을 받았는데, Codex 가 출력의 가운데를 잘라 쪽이 하나만 보이면 결과를 본 검색으로 세던 것. 그래서 `찾지 않음` 이라고 바르게 적은 반대 근거를 `찾지 못함` 으로 고치게 했다. 이제 잘린 출력에서 보이는 쪽이 모두 확인 쪽이고 결과가 없으면 막힌 검색으로 본다. 확인 쪽을 받은 Codex 의 코드가 "결과 없음" 같은 요약만 내던 때도 같았다. 이제 안에서 돈 명령의 원래 출력으로 가리고, 원래 출력이 없어 가릴 수 없는 검색은 보았다고도 못 보았다고도 단정하지 않는다.
- `lfm`: `공통 관행` 표의 관행에 `계획 적용 항목` 의 줄이 없어도 통과하던 것. 이제 `lfm-report.mjs check` 가 빠진 이름과 넣을 줄을 보여 한 번 더하게 하고, 그대로면 `적용 판정이 없는 관행` 으로 한계에 적는다.
- `play-qa`: 받침 위의 별이 사라진 장을 모델이 "점수 HUD 와 겹친 채 사라짐" 이라고 잘못 적은 글이나 틀린 장 번호, 횟수가 보고의 `근거` 로 나가던 것. 이제 잰 것이 결함을 받치면 잰 값으로 만든 문장만 싣고, 앞뒤가 그대로이거나 게임이 멈춘 줄은 `잰 것` 칸으로 갈음한다. 모델의 글은 잰 것이 받치지 않는 결함에만 싣는다.
- `ralph-qa`: Windows 의 검토 좌석이 PowerShell 로 자료를 읽어 `é` 를 `e` 로 보고 맞는 시험을 blocker 로 내던 것. 좌석의 지시가 파일 읽기 도구를 쓰게 하고, 셸로 읽을 때의 출력 인코딩을 정한다. 글자를 근거로 blocker 를 내기 전에는 파일의 바이트로 확인하게 한다.
- `ralph-qa`: 좌석이 든 사실이 틀린 blocker 를 풀 길이 없어 사용자에게 기각을 묻고 멈추던 것. 저자는 여전히 기각하지 못한다. 다음 반복의 `prepare` 가 그 좌석이 인용한 줄의 지금 글자를 저장소에서 옮겨 그 좌석의 지시에만 넣고, 그 좌석이 다시 판정한다.
- `ultra-init`, `all-in-one`: `ralph-qa` 의 `report` 없이 `STOPPED(ralph-qa ITERATE, 반복 1/5)` 로 끝내도 Stop 훅이 받던 것. 이제 한 번 막고 `ralph-qa` 가 마지막에 낸 다음 명령을 준다. 자격 증명이나 바깥 서비스처럼 사용자만 풀 수 있는 까닭은 전처럼 바로 받는다.
- `vertical-pptx-setup`: LibreOffice 의 PDF 변환이 안 되면 모델이 변환 명령을 따로 짜서 다시 해 보고, 그때 만든 임시 폴더를 지우지 않은 채 지웠다고 답하던 것. 이제 확인 스크립트가 새 격리 프로필로 바꿔 본 결과라는 것과 자기 임시 폴더를 정말 지웠는지(남았으면 그 경로와 지울 명령)를 보낼 글에 적고, 출력의 끝에 다시 해 보지 말라는 줄과 지웠다는 말은 지운 명령이 종료 0 일 때만 적으라는 줄을 낸다. 설치 스킬의 답을 다시 쓰게 하는 Stop 훅도 같은 말을 한다(Claude Code).
- `docs-setup`: Graphviz(dot)가 없으면 그림이 잘 그려지는데도 `plantuml -version` 이 종료 16 이라는 까닭으로 PlantUML 을 안 되는 것으로 적던 것. 이제 새 터미널에서 이름으로 부른 `plantuml` 이 작은 컴포넌트 그림을 정말 그리는지로 판정하고, dot 이 없으면 "Graphviz 가 없어 Smetana 로 그림" 이라고 적는다. 다른 설치 스킬처럼 새 `setup-check` 스크립트가 설치 스크립트가 한 일, 되는 것과 판, 안 되는 것과 칠 명령, 소비 스킬이 쓸 python 을 한 글로 내고, Claude Code 에서는 그 글이 빠진 답을 훅이 돌려보낸다.
- `docs-setup`: `--python` 으로 받은 시스템 Python 에 python-pptx 와 pymupdf 를 바로 깔던 것. 이제 venv 도 conda 환경도 아니면 거기에 깔지 않고, 그 Python 으로 `~/.venvs/banker-docs` 를 만들어 거기에 깔며 그 까닭을 보고에 적는다. venv 를 만들 수 없으면 깔지 않고 까닭과 칠 명령을 낸다. 두 라이브러리가 이미 있는 Python 은 그대로 쓴다.
- `ultra-chain`: 모델이 `--skip=visual` 처럼 사용자가 주지 않은 플래그를 붙여도 장부가 그대로 믿고, 보고에 사용자가 뺀 단계로 적던 것. 이제 `init` 이 플래그(`--skip`, `--auto`, `--agents`, `--boxes`, `--max`, 외부 좌석)를 세션 기록의 사용자 말과 대조해, 없는 것은 돌려보내고 맞는 명령을 낸다. 말로 청한 것은 그 말을 옮겨 받고 보고에 싣는다. `--auto` 는 사용자의 말에 있을 때만 받는다. 기록을 읽지 못하거나 다른 스킬이 부르면 전처럼 받고, 대조하지 못했다고 보고에 적는다.
- `ultra-chain`: `ralph` 를 부르기 전에 받은 critic 승인을 장부만 `ralph` 의 검토로 세어, `ralph-signoff.mjs` 의 거부와 장부의 같은 지시가 되풀이되던 것(Claude Code). 이제 두 스크립트가 같은 함수로 `ralph` 가 시작한 뒤의 검토만 세고, 없으면 장부가 critic 을 새로 띄우라고 알린다.
- `ralph-qa`, `ultra-chain`, `single-mockup`: 검토자가 `**VERDICT: APPROVE**` 처럼 줄 전체를 굵은 글씨, 기울임, 백틱으로 감싸면 판정 줄이 없는 답으로 보던 것. 이제 같은 판정 줄로 읽는다. 일부만 감싼 줄, 코드펜스 안, 인용, 조건이 붙은 줄은 전처럼 세지 않는다. `ralph-qa` 와 `ultra-chain` 은 판정 줄이 없는 내부 좌석에게 다시 물을 호출(`SendMessage`, Codex 는 `followup_task`)을 함께 낸다.
- `ultra-chain`: 첫 변경 뒤에 구현 전 커밋을 다른 폴더에 풀어 돌린 기준선을 보고가 "구현 전 상태가 아님" 으로 적던 것. 이제 다른 폴더에서 돌렸고 그 폴더의 상태는 확인하지 못했다고 적는다.
- `ultra-interview`: 보존 기간을 묻던 질문의 번호나 문장을 바꾸면(예: "제42조의 3년 보존 대상으로 볼지") 법 검사에서 벗어나, 시행령이 정한 것을 "법이 정하지 않음" 으로 적던 것. 이제 앞에서 걸린 보존 물음은 번호와 문장이 바뀌어도 이어 본다. 읽은 조문이 시행령에 맡긴 것이면 시행령을 열 명령을, 이미 받아 둔 시행령이 정하면 그 조문을 출처로 한 가정 줄을 낸다. 끝내 고치지 않으면 묻지 않고 법령을 따르는 가정으로 옮긴다.
- `ultra-interview`: "로그인과 구현 기반 = Google 로그인 및 React 사용" 처럼 이름 둘에 값 둘을 이은 가정이 한 사실로 지나가던 것. 이제 짝지은 두 줄을 보이며 나누게 한다. 이름만 둘이거나 값만 둘인 줄은 그대로 받는다.
- `lfm`: 도구가 저절로 하는 일("the migration needs no step of its own")을 그룹이 하는 관행으로 올리던 것. 이제 못 찾았다는 방법의 말이 든 줄을 앞뒤 문장과 함께 보이고, 사람이 할 일이 없다는 구절을 "같음" 으로 적으면 바꿀 줄을 준다.
- `front-qa`: 1회차에 Critic 을 부르지 않은 것을 커밋한 뒤에 알고, 옛 계획을 다시 써서 띄운 검토자까지 계획 검토의 회차와 마지막 판정으로 세던 것. 구현이 시작된 뒤에 띄운 계획 검토자는 이제 "구현 뒤에 받은 계획 검토" 로 따로 적고, "계획만 봄" 이라는 말은 그런 검토자가 없을 때만 낸다. 한쪽 판정만 있는 회차는 회차 수 옆에 사실대로 적는다.
- `front-qa`: Critic 없는 회차를 구현 전에 잡도록 `plan-rounds.mjs` 를 더함. 합의가 아니면 그때 부를 호출을 낸다. 구현이 시작된 뒤에는 보고 스크립트도 2단계로 돌아가라고 하지 않고 사용자의 답이나 미완료 보고로 보내며, 기록을 채우려고 검토자를 띄우거나 지난 계획을 다시 쓰지 말라고 함께 낸다. 구현의 흔적이 없으면 설명이 무엇이든 Architect 와 Critic 을 모두 계획의 검토로 세고, 새로 승인받아도 기록에서 읽지 못하면 그 사실을 보고에 적고 구현으로 넘어간다.
- `front-qa`, `all-in-one`, `ultra-init`: Architect 가 `architectStatus: OK` 로 답하거나 판정 줄을 남기지 않으면 뒤 회차의 승인을 계획의 검토로 세지 않아, 합의한 계획을 합의 없음으로 보던 것.
- `front-qa`: Critic 없는 회차를 구현 전에 잡도록 `plan-rounds.mjs` 를 더함. 합의가 아니면 그때 부를 호출을 낸다. 구현이 시작된 뒤에는 보고 스크립트도 2단계로 돌아가라고 하지 않고 사용자의 답이나 미완료 보고로 보내며, 기록을 채우려고 검토자를 띄우거나 지난 계획을 다시 쓰지 말라고 함께 낸다.
- `payload-mon`: 켠 뒤의 답에 언제부터 어디에 보이는지가 빠지던 것. 이제 `on` 의 끝줄 `마지막 답에 적을 것:` 이 다음 statusline 갱신부터 보인다는 것과 옛 래퍼의 8MB 조건까지 담는다. 이미 켜져 있을 때도 어디에 보이는지 알린다.
- `setup-pwsh`: PowerShell 의 MSIX 설치가 `0x80073d19` 가 아닌 오류로 실패하면 MSI 를 해 보지 않고, 방금 실패한 명령을 다시 치라고 하던 것. 이제 설치 단계의 실패면 번호와 상관없이 MSI 로 한 번 다시 하고, 그것도 실패하면 두 오류를 모두 적는다. MSIX 뿐인 Windows Terminal 도 실패한 명령을 그대로 다시 치라고 하지 않는다.
- `setup-tmux`: `omx` 가 있는 자리만 보고 돌려 보지 않은 채 된다고 답하던 것. 이제 검증이 산문이 아니라 스크립트 한 줄(`setup-check.sh`, `setup-check.ps1`)이다. 새 터미널에서 `tmux`, `omc`, `omx` 를 시간 제한을 두고 실제로 돌려, 되면 판을, 없으면 없음을, 실패하면 종료 코드와 오류를 보낼 글로 낸다. Claude Code 에서는 그 글이 답에 빠지면 훅이 막는다.
- `setup-lsp`: 검증이 `jdtls` 는 깔린 자리와 파일 이름만 보던 것. Java 가 21 미만이면 아무 말 없이 죽는데도 깔렸다고 답할 수 있었다. 이제 다른 서버처럼 `initialize` 에 답하는지를 재고, 스스로 끝나지 않는 `jdtls` 는 `exit` 알림으로 끝낸다.
- `setup-pwsh`: Java 21 이나 Python 이 없으면 채울 경로가 없다며 프로필을 아예 만들지 않던 것. 이제 `profile.ps1` 이 둘을 스스로 찾아 있는 것만 넣고, 무엇을 넣고 뺐는지 알린다. 나중에 깔고 다시 돌리면 블록이 맞춰지며, 사람이 고친 블록은 덮지 않는다. 답하지 않는 후보는 시간 제한으로 건너뛰고, 없다고 하지 않는다. `$PROFILE` 이 빈 5.1 에서도 pwsh 7 에게 자리를 물어 쓰고, 프로필에는 ASCII 만 적어 한글이 깨지지 않는다. UTF-8 이 아닌 프로필은 깨뜨리지 않고 그대로 둔다. 확인은 프로필이 없으면 오류 대신 "프로필 없음" 을 낸다.
- `audit-security`: Rocky 8 과 Intel macOS 에서 `pip install semgrep` 이 종료 0 으로 끝나고도 핵심 실행 파일이 없어 돌지 않던 것. 이제 그대로 돌리는 설치 블록(bash, PowerShell)이 그 기기에 맞는 wheel 만 받고, 네트워크 없이 작은 스캔을 돌려 도는 것만 있다고 한다. Python 3.9 이상이 없거나 맞는 wheel 이 없으면 까닭과 함께 SAST 미커버로 적는다.
- `audit-security`: semgrep 없이 소스를 직접 읽을 때 줄 번호를 눈으로 세어 한 줄 틀리게 적던 것. 이제 줄 번호가 찍히는 `git grep -n` 으로 읽고 그 번호를 옮긴다.
- `pdf-vision-extract`: Rocky 8 의 `python3`(3.6)에서 `pymupdf` 는 소스 빌드로 실패하고, `pymupdf4llm` 은 종료 0 으로 끝나고도 `import` 가 안 되던 것. 이제 스크립트 하나(`pdf_pages.py`)가 PyMuPDF 로 실제로 그려지는 Python 을 골라 쓰고, 없으면 3.9 이상으로 만든 전용 가상 환경에 wheel 로만 깐 뒤 다시 확인한다. 할 수 없으면 까닭을 내고 `pdftoppm`, ImageMagick(Windows 는 디스크 명령인 `convert` 가 아니라 `magick`)으로 가고, 그때도 파일 번호는 1쪽부터다. Windows PowerShell 에서도 같은 명령이다.
- `audit-security`, `pdf-vision-extract`: 한국어로 물어도 영어로 답할 수 있던 것. 이제 답변은 한글이다. PDF 에서 뽑은 글은 원래 언어 그대로 둔다.
- `single-mockup`: 녹화에서 문서를 가리지 못하면 저자가 장부에 적은 "누락 징후 없음" 같은 결론을 검토 지시와 보낼 글에 그대로 옮기던 것. 이제 `har-to-mock` 이 HTML 응답과 API 요청을 시각 순으로 응답 표에 남기고 `handoff.mjs` 가 그 목록을 준다. 뽑지 못하면 까닭만 적는다. 첫 화면, 화면 시계, 실기기 확인 요청도 장부의 글 대신 파일에서 읽은 사실을 주고, 검토자가 판정할 사유와 기준 개정은 저자의 것이라고 밝힌다.
- `ultra-chain`, `ultra-init`, `all-in-one`: `--auto` 의 계획 단계에서 `ralplan` 을 마친 뒤 `ralph-qa` 를 한 번도 부르지 않고 "비용이 커 사용자가 고른 뒤에 하기로 함" 을 까닭으로 멈추면 두세 번째에 받아 주던 것. 이제 단계에 아직 없는 것이 필요로 하는 스킬이나 스크립트, 검토자를 그 단계에서 불렀는지 세션 기록으로 보고, 부르지 않았으면 그 이름과 첫 호출을 내며 돌려보낸다. 부른 뒤에 막힌 멈춤은 전처럼 받는다. 돌려보내기의 한도에 닿아 끝나면 보고의 첫 줄과 "사람이 볼 것" 에 "부르지 않은 스킬: ralph-qa" 를 사실로 적는다. `ultra-init` 과 `all-in-one` 은 Claude Code 의 Stop 훅이 부르지 않은 스킬 앞의 멈춤을 바깥 까닭일 때만 바로 받는다.
- `ultra-chain`: 목업의 출력 자리에 어느 기대 파일에도 없는 줄이 있으면 그 줄이 "실제" 그림에도 그대로 남아, 없는 출력을 보고 시각 판정을 통과하던 것. 이제 그런 줄과 목업에 보이지 않는 기대 출력을 스크립트가 찾아 목업의 승인을 묻거나 끝낼 때 두 번까지 돌려보내고, 그 뒤에는 받되 마지막 답의 "사람이 볼 것" 에 적는다. 앞 판에서 승인한 목업은 시각 단계에서 한 번만 고치라고 하고 막지 않는다.
- `ultra-chain`: Codex 에서 `codex-plan.md` 로 계획을 시작했는데도 장부가 시작한 것을 알아보지 못해 계획을 처음부터 다시 안내하던 것. 세션 기록을 이름으로 미리 거르지 않고 줄의 종류로 골라, 뒤의 검사가 찾는 호출이 빠지지 않는다.
- `persona-feedback-ui`: 브리핑의 장이 "날짜 값은 그대로 두고" 라고 하는데 개선안은 날짜를 바꾼 것. 이제 검토 기록의 장마다 그 장의 글, 결과 표시, 스크립트가 변경 묶음에서 뽑은 바뀐 값이 나오고, 글이 그림과 맞는지(`fits`)를 적어야 한다. 비었거나 다르면 `wording extract` 와 `briefing build` 가 멈추고 고칠 장과 명령을 알린다. 세 번 고쳐서 다시 보아도 다르면 멈추지 않고, 남은 까닭을 결과 보고에 적는다. 검토 에이전트에 줄 글은 `briefing shoot` 가 파일로 만든다. 옛 실행의 기록에는 요구하지 않는다.
- `persona-feedback-ui`: 개선안이 기존 값(입력값, 글자, 속성)을 바꾼 것을 사용자가 알 수 없던 것. 이제 제시본, 확인 2의 글, 결과 보고에 그대로 옮길 줄에 `입력값 "3/4" 대신 "12/29"` 처럼 나온다. 변경 묶음을 쓰는 규칙에 시키지 않은 값은 두고 오늘 날짜를 소스에 고정하지 않는다고 적었다.
- `persona-feedback-ui`: 개선안이 새 글자를 넣으면서 있던 글자(`2층 자리`)를 말없이 지운 것. 이제 항목의 `fix` 와 `wording` 에 없는 글자가 화면에서 사라지면 `preview check` 가 글자와 자리를 대고 돌려보낸다. 꼭 지워야 하면 변경 묶음의 `removes` 에 까닭을 적고, 확인 2와 결과 보고에 `사라지는 글자` 로 나온다.
- `persona-feedback-ui`: 브리핑의 "그대로 둠" 장인데 두 화면의 상자 안 글자가 다른 것. 이제 `briefing shoot` 가 상자 안 글자를 기록하고, 다른데 장의 글에 새 글자가 없으면 `briefing build` 까지 멈추고 두 글자를 보인다.
- `persona-feedback-ui`: 다른 항목이 함께 고친 의견이 보고서와 브리핑에 "고치지 않음" 으로 나오던 것. 이제 `items.json` 의 `excluded` 에 함께 고치는 항목의 번호(`coveredBy`)를 적게 하고, 번호가 있으면 `items check` 가 그 항목에 의견을 넣으라고 돌려보낸다.
- `persona-feedback-ui`: 에이전트가 `shots/look.json` 을 통째로 다시 쓰며 `sha256` 을 빠뜨리면 다음 명령이 적어 둔 설명을 말없이 지워, 누가 지웠는지 물으며 멈추던 것. 이제 그림이 그대로면 설명을 되살린다. 그림이 바뀌었으면 비우고, 어느 그림이 왜 비었는지 그 줄과 다음 명령들의 출력에 나온다. `previews/look.json` 과 브리핑의 검토 기록도 같다. 같은 화면을 다시 찍어 파일만 조금 달라진 때도 설명이 남는다.
- `persona-feedback-ui`: 검토자가 `review.json` 이나 `compare-review.json` 을 통째로 다시 쓰며 `key` 를 빠뜨리면 판정을 말없이 비우고, 남아 있는 충돌을 고친 것으로 적고, `spots` 가 빠지면 오류로 죽던 것. 이제 나머지 칸이 한 차이와만 맞으면 판정을 살리고, 아니면 비운 답과 까닭을 한 번 알린다. 값이 바뀐 차이의 답은 이어받지 않는다.
- `persona-feedback-ui`: 의견을 화면과 대조한 까닭에 적힌 "empty 상태", "S01", "body" 같은 내부 말이 브리핑과 02 보고서에 그대로 나오던 것. 이제 `opinions check --freeze` 가 그런 이름이 든 까닭을 낱말과 함께 돌려보낸다. 화면에 실제로 적힌 말은 막지 않고, 두 번 고쳐 받은 뒤에는 그대로 둔다.
- `setup-lsp`: Git Bash 없이 PowerShell 만 쓰는 Windows 의 Claude Code 에서, 깐 언어 서버가 답하는지 잴 명령이 없던 것. 이제 `scripts/server-check.sh`, `server-check.ps1` 이 깔린 서버를 하나씩 띄워 재고 까닭을 낸다. 답하지 않는 서버는 제한 시간에 끝내고 프로세스를 남기지 않는다.
- `audit-security`: 한 도구만 찾은 지적이 있는데 보고서가 "모든 finding 이 2개 이상 도구로 합의" 라고 적던 것. 이제 지적 표가 심각도와 찾은 도구를 다른 칸에 두고, 도구가 하나면 그 행에 `needs-review` 를 적는다. 소스를 직접 읽은 것은 도구로 세지 않는다. 프로젝트를 훑다가 키가 든 파일을 출력하지 않도록, 본문은 시크릿 검사 뒤에 걸리지 않은 파일만 읽는다.
- `ralph-qa`: 앞 반복의 blocker 대로 고친 것을 다음 반복의 좌석이 "기존 동작이 깨졌다" 며 되돌리라고 해, 반복 한도를 다 쓰고 판정 없이 끝나던 것. 이제 요청, 수용 기준, 저장소 문서의 문장대로 바뀐 동작은 blocker 가 아니고, 그 문장은 앞 반복의 blocker 보다 앞선다. 앞 반복의 요구를 출처-독립이 아닌 좌석에게 보이고, 부딪친 두 기준은 `report` 가 `알림: 사용자가 정할 것` 줄로 싣는다.
- `setup-pwsh`: Codex 가 Claude Desktop 의 폴더(`%APPDATA%\Claude`)에 `settings.json` 을 만들고 Claude Code 의 Git Bash 경로를 설정했다고 한 것. 이제 `scripts/git-bash-path.ps1` 이 Claude Code 가 읽는 자리에 그 키만 더하고 다시 읽어 확인한다. 이미 있는 다른 값과 깨진 JSON 은 바꾸지 않고 알린다. Windows Terminal 이 깔리지 않았을 때 답에 적을 줄도 정했다.
- `setup-lsp`: Claude Code 와 Codex 가 다 있는 PC 에서 Codex 브리지를 하지 않고 할지 묻던 것과, 보지 않은 서버를 없다고 적던 것. 이제 `scripts/detect.sh`, `detect.ps1` 이 있는 것, 없는 것, 할 일을 모두 낸다.
- `setup-lsp`: "ruff 와 bash 서버만" 처럼 서버 이름으로 말했는데 같은 언어의 다른 서버(basedpyright)까지 깔던 것. 이제 이름으로 말하면 그 서버만, 언어로 말하면 그 언어의 서버를 모두 깐다. `ruff` 만 깔아 `.py` 가 Codex 브리지에 닿지 않으면 더 깔지 않고, 그렇다는 것과 원하면 칠 명령을 알린다.
- `setup-harness-factory`: Agent Teams 를 켤 때 고칠 `settings.json` 의 자리가 적혀 있지 않던 것. 이제 자리를 적는다.
- 설치 확인 훅: 답을 다시 쓰게 한 뒤 앞 답의 사용자가 할 일(`/reload-plugins` 등)과 남은 것이 사라지던 것. 이제 그것도 다시 적게 한다.
- `ultra-chain`: `--auto` 실행이 `ralplan` 을 부른 뒤 계획 검토자를 하나도 띄우지 않고 "끝까지 돌리지 못함" 으로 멈췄는데 장부가 받던 것. 이제 `[지금 할 일]` 이 다음에 부를 하위 에이전트의 인자를 경로까지 채워 내고, 하나도 띄우지 않은 멈춤은 여덟 번까지 돌려보낸다. 띄우는 도구가 없거나 막혔으면 바로 받는다. 보고에는 스크립트가 센 `이 단계에서 띄운 하위 에이전트 0` 과 받은 오류를 까닭 옆에 싣는다.
- `setup-tmux`: 설치 전부터 PATH 에 있던 폴더에 깔렸는데도, 재지 않고 이미 열려 있던 터미널에서는 새 tmux 를 못 쓴다고 답하던 것. 이제 `setup-check` 가 지금 세션의 PATH 로도 같은 tmux 가 잡히는지 재서 적는다.
- `lfm`: 청한 것을 하지 않고 `check` 나 `clean` 만 되풀이하면 같은 글로 계속 돌려보내, 글 없이 "이어 갈지 알려 달라" 는 답으로 끝나던 것. 이제 결과 파일, 판정 파일, 받은 원문이 그대로인 채 다시 부르면 그 청함은 건너뛰고, 또 그러면 풀리지 않은 것을 빼고 한계에 적은 글로 끝낸다. 까닭이 달라도 모두 합쳐 서른 번을 돌려보내면 끝낸다. 출처나 구절이 없는 줄은 이 길에서도 빠진다.
- `lfm`: "찾은 말이 모자람" 이 방법의 이름까지 세는 것처럼 읽혀 두세 번 되풀이되던 것. 이제 줄마다 몇 개를 더할지 먼저 적고, 방법의 이름은 세지 않는다고 밝힌다.
- `deep-research`: 주장 자료, 원문에 없는 대목, 마무리를 고치라는 청함에 끝이 없던 것. 이제 다섯 번 뒤나 바뀐 것 없이 두 번 다시 부른 뒤에는, 근거가 없는 주장을 "확인하지 못한 것" 으로 옮기고, 마무리는 센 표로 정해지는 것만 채운 뒤 그 사실을 한계에 적는다. 검증자를 기다리며 다시 부르는 것은 세지 않는다.
- `ultra-interview`: 고칠 것을 하나도 고치지 않고 다시 부르면 같은 글을 다섯 번까지 되풀이하던 것. 이제 한 번 만에 다음 차례로 가고, 못 고친 것은 글의 "확인하지 못한 것" 에 적는다.
- `ultra-interview`, `lfm`, `deep-research`: `fetch` 가 짧은 조문도 찾은 말의 둘레만 싣고 잘렸다고 알리지 않아, 뒤쪽 항을 못 보고 "그런 조항 없음" 이라고 적던 것. 이제 4,000자까지는 전부 싣고, 긴 글은 싣지 않은 줄과, 없다고 적기 전에 파일을 끝까지 읽으라는 말을 함께 낸다.
- `ultra-interview`: 받아 둔 조문에 있는 것을 "조항 없음" 이라 적고 사용자에게 묻던 것(연차의 소멸). 이제 없다고 한 말을 받아 둔 조문에서 찾아, 있으면 그 문장과 함께 돌려보낸다. 끝까지 고치지 않으면 "확인하지 못한 것" 에 그 문장을 적는다. 받아 둔 조문이 없으면 "답 없음" 대신 확인하지 못했다고 적는다. 연차의 소멸과 사용 기한도 법이 정하는 기간으로 보고 조문을 읽게 한다.
- `deep-research`: 열어 보라고 돌려보낸 자료를 열지 않고 지우면 보고서가 "모두 읽음" 이라고 하던 것. 이제 스크립트가 그 자료를 기억해, 새로 연 기록 없이 빠졌으면 "조사 못 한 각도와 열지 못한 자료" 에 다시 싣고 센다. 새로 연 쪽이 빠진 자료보다 적으면 어느 것을 열었는지 가리지 못한다고 적는다. 확인하지 못했다고 적은 PR 이나 이슈를 검증자가 열었으면 그 줄에 검증자의 말을 붙인다.
- `deep-research`: 소스 코드에서 조건문만 잘라 옮겨 문서와 반대되는 동작을 놓치고도 "높음, 3:0" 으로 내던 것. 이제 검증자의 글에 옮긴 조각을 둘러싼 함수를 싣고, 주장이 말하는 동작이 소스와 다르면 반증으로 센다. 문서와 소스가 다르다는 것을 바로 말한 주장은 떨어지지 않는다. 문서와 소스를 함께 단 주장은 검증자 셋이 모두 주장이 소스와 같다고 적은 때만 "높음" 이다. 그 말을 빠뜨린 검증자에게는 한 번 알린다.
- `deep-research`: 검증자의 답이 끝내 없거나, 자료에 질문이나 읽은 쪽이 없거나, JSON 이 깨진 채면 같은 말로 끝없이 돌려보내던 것. 이제 답이 없는 검증자를 표로 세지 않고, 판정하지 못한 주장을 "확인하지 못한 것" 에 두고, 몇 명이 답하지 않았는지 적고 끝낸다. 나머지는 "조사하지 못함" 과 까닭으로 끝낸다. 깨진 JSON 은 몇 번째 줄인지 알린다.
- `deep-research`: 주장을 한 글자라도 고치면 모든 주장의 검증을 처음부터 다시 띄우고, 그 횟수에 끝이 없던 것. 이제 물음, 글, 근거가 그대로인 주장은 앞의 표를 세고 고친 주장만 다시 묻는다. 표를 세 번 받은 뒤에 고치거나 더한 주장은 "확인하지 못한 것" 으로 옮겨 끝낸다. 검증자가 다섯 번 고쳐도 틀린 줄은 까닭과 함께 "확인 못함" 으로 두고 나머지 줄은 센다.
- `lfm`: 연 글에 있는 일을 "겹치는 관행 없음", "X 에만 있음", "자료 없음" 으로 단정하던 것. 이제 스크립트가 그 말들을 "표에 옮긴 구절끼리만 견줌", "옮긴 구절 없음" 처럼 견준 만큼의 말로 바꿔 적는다. 틀에 있던 시키는 말이 답에 남는 것도 막는다.
- `lfm`: 이름은 맞고 구절만 잘못 옮긴 공통 관행을 줄째 버리던 것. 이제 줄을 빼라고 하기 전에 그 그룹의 받은 글에서 같은 일을 말할 만한 문장을 찾아 보인다. 짝을 견줄 때도 "바꿔치기함", "미룸" 을 말하는 문장을 찾는다.
- `deep-research`: 웹 도구가 없는데 오류를 적으라고 돌려보내, 받지 않은 오류를 지어 "도구가 낸 것" 으로 내보내던 것. 이제 까닭을 "도구 없음" 으로 바꾼 파일을 통째로 보이고, 적은 오류를 세션 기록과 대조해 없으면 받지 않는다. 두 번 뒤에는 그 줄을 빼고, 모자라면 "조사하지 못함" 과 까닭으로 끝낸다. 기록에 있는 웹 도구는 없다고 적지 못한다. 기록을 다 읽지 못하면 "도구가 낸 것" 이라고 하지 않는다. `new` 도 이 길을 알린다. `lfm` 의 "웹 조사 불가" 줄에는 기록에 있는 오류를 채워 준다.
- `ultra-chain`: 구현 전에 기준선을 재 두고도 `ralph` 보다 코드를 먼저 쓰면 "ralph 의 기준선을 구현 뒤에 잡게 됨" 을 까닭으로 멈추던 것. 이제 장부가 구현 전 기준선이 정말 있는지 시각과 작업 트리 지문으로 재고, 있으면 코드를 그대로 두고 이어 갈 차례를, 없으면 시작 커밋의 깨끗한 사본에서 재는 방법을 준다. 장부의 출력은 지금 할 일(`now`)로 시작해 같은 일을 줄인 글(`nowAgain`)로 끝나고, `build` 의 `started` 는 `ralph` 를 부르라는 말을 맨 앞에 낸다. 출력을 잘라 본 세션이 그 말을 못 보고 직접 구현했다.
- `deep-research`: 이미 연 이슈를 "owner/repo#번호" 로 적었거나 앞서 `WebFetch` 로 연 쪽의 원문을 다시 받았는데도, 보고서가 "열어 보라고 알렸으나 열지 않음" 이라고 하던 것. 이제 그 꼴도 이슈와 PR 의 주소로 풀어 연 기록과 견준다. 글에 자료의 주소가 없으면 열지 않았다고 하지 않고, 열었는지 확인하지 못했다고 따로 센다.
- `deep-research`: 받은 문서에 `maxRetries` 의 기본값이 0 이라고 적혀 있는데도, 보고서가 `recursive` 가 true 면 다시 시도한다고만 적던 것. 옵션 이름이 직접 답이 아닌 주장에만 나오면 그 주장의 출처에서만 기본값을 찾아 놓쳤다. 이제 0 이나 false 처럼 옵션 없이는 그 일이 일어나지 않는 기본값은 읽은 쪽 모두에서 찾아 돌려보낸다. 다른 라이브러리의 같은 이름으로 돌려보내지 않게, 질문이나 주장이 말한 함수의 절에 있는 것만 본다.
- `deep-research`: 검증에서 1:2 로 반증된 주장을 지우고 같은 번호에 좁힌 주장을 적어 다시 검증받으면, 보고서가 "반증돼 떨어진 주장이 없음" 이라고 하던 것. 이제 앞 검증에서 반증된 글과 표를 "폐기된 주장" 에 `C-1(고치기 전)` 으로 함께 싣는다. 띄어쓰기나 어미, 근거만 바꿔 다시 물은 같은 주장은 폐기로 세지 않고 앞의 표를 적는다. 앞 검증의 기록이 지워졌으면 "없음" 이라고 하지 않고 세지 못했다고 적는다.
- `deep-research`: 검증자가 잘못 읽은 말을, 이 세션이 그 쪽을 열지 않고 "미해결 불확실성" 에 옮겨 이슈에 없는 주장이 보고서에 실리던 것. 이제 `finish.json` 의 `conflicts` 와 주소를 단 `missed` 는 받은 원문의 대목과 함께 적고, 받은 글에 없는 대목은 돌려보낸다. 글로만 적은 옛 꼴은 번호와 주소를 채운 새 꼴을 보이며 돌려보내고, 끝내 고치지 않은 줄은 빼고 뺐다고 적는다. 이 세션이 연 기록이 없는 쪽을 `pages` 에 읽었다고 적은 것도 돌려보낸다.
- `deep-research`: 보고서의 작은 거짓과 빠진 말을 고친다.
  - 주소에 조사를 붙여 쓰면(`pulls/64017을`) 조사까지 주소로 보아 돌려보내던 것
  - 파일 이름만 적은 자료를 돌려받은 뒤 열었는데 "그 뒤 새로 연 쪽이 없고" 라고 하던 것, 이 세션도 연 쪽을 "검증에서만 연 쪽" 이라고 하던 것
  - 검증자의 까닭에서 곱셈 기호가 사라지던 것(`Sleep(i * retryDelay)` 가 `Sleep(i retryDelay)` 로 나옴)
  - 살아남은 주장에 반증 표나 엇갈리는 자료가 있어도 요약에 표시가 없던 것
- `audit-security`: detect-secrets 결과에 `hashed_secret` 이 없는 항목이 있으면 `key-leftovers.mjs` 가 오류로 죽던 것. 이제 그 항목을 "값을 꺼내지 못한 지적" 으로 세고 "일부만 잼" 으로 끝낸다. 남긴 임시 폴더는 찍힌 경로만 적고 자리를 짐작하지 않게 했다.
- `deep-research`, `single-mockup`: Codex 에서 이미 끝난 하위 에이전트의 답을 1시간씩 기다리며 멈출 수 있던 것. 이제 `wait_agent` 는 답을 받지 못한 에이전트가 있을 때만 10분씩 부르고, 끝난 에이전트에는 `send_message` 대신 `followup_task` 로 다시 시킨다.
- `lfm`: 연 글에 있는 내용을 한계에 "1차 자료는 찾지 못했다" 고 적던 것. 이제 `check` 가 그런 문장을 받은 글에서 가린 기록과 견준다. 기록과 어긋나거나 확인할 수 없으면 바꿀 문장을 주며 돌려보내고, 두 번 뒤에는 그 문장만 빼고 뺐다고 적는다. 정말 아무 글도 말하지 않은 방법을 찾지 못했다고 적은 말은 그대로 둔다.
- `lfm`: 받은 원문과 대조한 구절을 "도구가 요약한 인용이라 원문 대조는 하지 못함" 이라고 적거나, 이번에 연 이슈를 "owner/repo#번호" 로 적고 열지 않았다고 해도 지나가던 것. 이제 둘 다 돌려보낸다.
- `lfm`: 두 그룹이 같은 일을 말한다고 가려 놓고 같은 관점에 "겹치는 관행 없음" 이라고 적던 것. 견주는 칸을 고치느라 돌려보내는 횟수를 다 쓰면 표에 옮길 줄을 한 번도 보이지 않았다. 이제 옮기라는 청함을 따로 두 번까지 세고, 끝내 옮기지 않은 관점에는 "같은 일로 가렸으나 공통 관행 표로 옮기지 못함" 이라고 적는다. 표에 없는 쪽은 한계에 받은 글의 구절도 함께 보인다.
- `lfm`: `check` 를 임시 폴더 없이 부르거나 지워진 폴더로 부르면 돌려보낸 횟수를 적을 곳이 없어 같은 글을 끝없이 내던 것. 이제 그 결과 파일의 폴더를 찾아 쓰고, 없으면 만들어 이어 가며, 다음부터 쓸 명령을 보인다. 폴더를 만들 수 없으면 고치지 못한 것을 한계에 적은 글로 끝낸다.
- `lfm`: `clean` 뒤에 `check` 를 다시 부르면, 이미 대조한 주소를 "원문과 대조하지 못함 (임시 폴더를 받지 않음)" 이라고 결과 파일과 답에 적던 것. 이제 결과 파일이 그대로면 고치지 않고 앞의 글을 다시 내고, 고쳤으면 새 폴더에서 원문과 다시 대조한다. Windows 에서 임시 폴더 안에서 `clean` 을 불러 빈 폴더가 남으면 밖에서 부를 명령을 보인다.
- `lfm`: 받은 다른 그룹의 글에도 있는 일을 "그룹 고유 관행" 으로만 두던 것. 이제 고유 관행마다 받은 글 전체에서 같은 일을 말할 만한 줄을 찾아 견주게 하고, 그 절에 "짝을 찾지 못함. 그 그룹에 없다는 뜻은 아님" 을 적는다.
- `lfm`: 한계에 손으로 풀어 적은 전제의 번호가 전제 줄과 달라도 지나가던 것. 이제 다르면 돌려보내고, 그 줄은 스크립트가 전제 줄에서 만든다.
- `lfm`: 표에서 지운 공통 관행을 두 그룹의 같은 이름 그대로 "그룹 고유 관행" 에 넣으라고 보여, 같은 이름이 두 그룹에 있는데 "겹치는 관행 없음" 이라 답하던 것. 이제 같은 일이면 공통 관행 표의 줄을, 다른 일이면 이름을 구절대로 가르라는 안내를 보인다. 끝내 같은 이름으로 남으면 그 관점에 "이름이 같은 고유 관행이 있음" 이라 적는다.
- `lfm`: 여러 단계를 한 구절로 옮긴 고유 관행은 다른 그룹의 받은 글에 같은 절차가 목록으로 있어도 짝으로 묻지 않던 것. 이제 그 목록도 묻는다. 고유 관행의 절에는 "짝을 찾지 못함" 대신 견준 짝의 수와, 받은 글을 다 견준 것이 아니라는 말을 적는다.
- `lfm`: 한계에 제 기록이나 표와 어긋나는 줄이 남던 것. 검색이 모두 확인 쪽만 냈는데 "웹 검색: 됨", 근거 표에 있는 관행을 "모델 지식(미확인)", 읽은 자료를 "읽지 못한 1차 자료" 로 적으면 돌려보낸다.
- `lfm`: `그룹 고유 관행` 표의 관행에 `계획 적용 항목` 의 줄이 없어도 통과하던 것. 이제 공통 관행의 빠진 줄과 같은 물음에 넣어 한 번 채우게 하고, 그대로면 `적용 판정이 없는 관행` 으로 한계에 적는다. 다른 줄에 합쳐 판정한 관행은 그 줄의 끝 칸에 이름을 적으면 된다.
- `lfm`: `흔한 실패와 대응` 의 표 밖에 "실패 사례: 찾지 못함" 이라 적으면 검사 없이 지나가던 것. 이제 돌려보내고, 끝내 남으면 스크립트가 그 줄을 빼고 뺐다고 한계에 적는다.
- `lfm`: 반대 근거 칸의 "도구 오류 없음, 검색 생략: 시간 제한" 을 도구의 오류로 읽어 지나가게 하던 것. 이제 돌려보내고, 끝내 남으면 검색하지 않았다고 고쳐 적는다.
- `lfm`: `계획 적용 항목` 의 차례가 바뀌면 번호가 틀렸다는 줄이 답에 남던 것. 이제 스크립트가 번호의 차례로 줄을 옮기고, 번호가 비거나 겹쳤으면 다시 매기며 그 번호를 가리키는 말도 바꾼다. 가리키는 항목을 정할 수 없을 때만 고치게 한다.
- `lfm`: "공통 관행 여섯 줄" 처럼 표와 다른 줄 수와, 받은 쪽의 필자와 다른 "참고" 줄의 이름도 돌려보낸다.
- `lfm`: 받기가 HTTP 404 로 끝난 주소를 "읽지 못한 1차 자료" 에 적으면 본문을 받았다며 돌려보내던 것. 이제 본문을 받았거나 가져오기 도구로 읽은 주소만 돌려보낸다.
- `lfm`: "참고" 줄이나 `고른 그룹` 절의 글에 "https://<주소>" 처럼 읽을 수 없는 주소가 있으면 검사 전체가 "Invalid URL" 로 멈추던 것. 이제 그 줄은 필자를 견주지 않고 지나간다.
- `lfm`: 모델이 검사를 더 하지 않겠다며 멈추면 되돌림이 다 쓰여 글 없이 끝나던 것. 이제 두 번째 되돌림부터는 다시 돌려보내지 않는 `finish` 명령 하나만 청하고, 확인하지 못한 줄을 빼고 남은 것을 한계에 적은 글과 `--out` 파일을 낸다.
- `lfm`: 여러 그룹의 구절을 표에 옮기라고 할 때, 같은 일이 아니면 묶지 않고 적는 길을 보기와 함께 보인다. `check` 에 붙인 `--out` 과 `--no-questions` 도 받는다.
- `lfm`: 공통 관행 절에 손으로 쓴 "겹치는 관행이 없다" 는 말이 정한 꼴이 아니면 그대로 나가던 것. 이제 돌려보내지 않고, 두 그룹 이상이 줄을 둔 관점마다 옮긴 구절끼리만 견주었다는 말로 바꾼다.
- `lfm`: 한계의 "모델 지식(미확인)으로만 아는 것: 없음" 을 견준 만큼의 말로 바꾸고, 조정이나 제외의 까닭을 적은 항목의 번호를 함께 적는다. 까닭에 받은 글에 없는 말이 있어도 없음이라 하던 결과가 있었다.
- `lfm`: "누가" 칸에 그 줄의 그룹 이름을 적으면 글에 없는 말이라고 돌려보내던 것. 이제 "적혀 있지 않음" 으로 세고 지나간다. 그룹과 다른 이름은 전처럼 돌려보낸다.
- `lfm`: 검사가 남은 때의 `clean` 은, 한 번이라도 고친 뒤면 처음부터 글을 내는 `finish` 명령을 보이고 임시 폴더를 직접 지우지 말라고 알린다. 그래도 폴더를 직접 지우고 글 없이 끝내면 Stop 훅이 한 턴에 한 번 막고 이어 갈 명령을 낸다.
- `lfm`: 임시 폴더 없이 결과 파일만 검사하면 한계에만 원문과 대조하지 못했다고 적던 것. 이제 그 관행을 쓴 적용 항목에도 "(확인 못 함)" 을 붙인다. 검사를 지난 기록과 맞는 파일은 그때의 글을 그대로 낸다.
- Stop 훅: `ultra-interview` 가 부른 `lfm` 이 조사를 못 하고 끝나면 그 글을 마지막 답으로 요구해, 인터뷰의 조사 표와 물음이 마지막 답에서 사라지던 것. 이제 `ultra-interview`, `deep-research`, `rfp-author` 가 부른 `lfm` 과, `ultra-interview`, `rfp-author` 가 부른 `deep-research` 의 글은 요구하지 않는다. 사용자가 직접 부른 것은 전처럼 요구한다.
- `ultra-interview`: 스크립트가 더해 보낸 물음의 번호가 다음 턴에 말없이 사라지거나 다른 물음에 다시 쓰이던 것. 이제 글에 낸 번호와 그 줄을 모두 기록에 적어 두고, 사라졌으면 되살릴 줄을, 다른 물음에 쓰였으면 옮길 새 번호를 보이며 돌려보낸다. 뺄 때는 "#18 과 같은 물음" 처럼 까닭을 적고 그 처리가 셈에 나온다. 끝까지 고치지 않으면 스크립트가 되살려 내고 셈에 "빠진 것을 되살림" 으로 적는다. 빠진 말을 되살릴 때 같은 물음이 열려 있으면 겹친 물음을 새로 만들지 않는다.
- `ultra-interview`: 사용자가 답한 말이 확정 글에서 빠지던 것. 말과 항목을 견줄 때 이어진 구절 하나만 보여, 다른 구절에서 말한 "병가" 를 하지 않은 말로 보고 지웠다. 이제 사용자가 보낸 글 전체와, 다른 구절에 있어 빼면 안 되는 말, 그 구절을 이을 줄을 함께 보인다. 견준 뒤 정한 내용에서 사용자의 말이 사라지면 한 번 되묻는다. 공휴일을 뺄지 묻는 줄에는 법이 정하면 묻지 않는 것과, "차감함" 이나 "차감하지 않음" 으로 적는 것도 알린다.
- `ultra-interview`: 옮긴 주소만 알려 준 답(HTTP 301)을 "본문을 받음" 으로 세던 것. 이제 받은 쪽으로 세지 않는다. 메뉴만 온 쪽도 있으므로 글에는 "본문을 받음" 대신 "쪽을 받음" 으로 적고, 찾던 글이 있었는지는 세지 않는다고 밝힌다. `lfm` 과 `deep-research` 도 옮긴 주소만 받은 것을 세지 않는다.
- `ultra-chain`, `ultra-interview`: 사용자가 `--skip=research` 를 준 `--auto` 실행이 2단계에서 `STOPPED` 로 끝나던 것. 인터뷰의 조사까지 빼라는 말로 읽고 웹을 열지 않으면, 스크립트가 "미달" 이라고 적은 글만 내 단계를 마칠 수 없었다. 이제 장부가 넘긴 실행 폴더(`--chain`)의 기록에서 그 플래그를 확인하면, 웹을 열지 않은 사실을 글에 적고 이어 간다. 법이나 표준이 정할 수 있는 값은 "확인 못 함" 으로 표시하고 마지막 보고의 "사람이 볼 것" 에 넣는다. 연 자취가 없는 출처는 전처럼 받지 않고, 혼자 부른 인터뷰는 전처럼 웹을 열어야 한다.
- `persona-feedback-ui`: 제시본을 브라우저로 열지 못하면 그 안내만 보내고 턴을 끝내, 권고와 근거와 확신이 든 확인 2 가 다음 턴에야 나오던 것. 이제 `draft open` 은 지금 할 일로 `checkpoint open 2` 의 명령 하나만 내고, 열지 못했다는 말은 그 출력에 한 번 나온다. `checkpoint answer 2` 도 승인 목록을 보이는 일과 다음 단계를 한 줄로 알린다.
- `persona-feedback-ui`: 코드가 이어 붙이는 글을 바꾸면 보고서와 브리핑의 바뀐 값에 `"선택') + '"` 처럼 코드 조각이 글자로 실리던 것. 이제 따옴표와 괄호를 가려 읽고, 화면에서 잰 글이 있으면 `"창가 A1 선택"` 처럼 보이는 글 전체를 적는다.
- `persona-feedback-ui`: 상자 안 글자가 바뀌어 결과가 `고침` 인 브리핑의 장이 "바꾸지 않음" 이라고만 적은 채 나가던 것. 이제 `briefing shoot` 와 `briefing build` 가 두 글자를 보이고 다시 쓰게 한다. 세 번 고쳐도 같으면 더 막지 않고 결과 보고에 적는다.
- `persona-feedback-ui`: 최종 보고의 파일 목록에서 원본(`out/mock.html`)이 빠지던 것. 이제 결과 파일 일곱의 경로가 `결과 보고에 그대로 옮길 줄` 의 맨 앞에 나온다.
- `ultra-chain`: 모든 단계를 마쳤는데도 마지막 답의 "계획:" 줄과 "사람이 볼 것", 과정 보고서가 `ralph-qa` 의 계획 검토나 목업, 구현, 시험을 "미실행" 이라고 하던 것. 계획 단계에서 적은 글을 그대로 옮겼다. 이제 "계획:" 줄의 `ralph-qa` 판정은 기록에서 만들고, 뒤의 기록이 그 일을 마쳤다고 보이는 글만 뺀다. 웹 조사나 OS 시험처럼 정말 하지 않은 것과 확실하지 않은 것은 남긴다. 차례가 오지 않은 일을 하지 않은 일로 적은 기록은 단계마다 두 번까지 돌려보낸다. 과정 보고서의 전체 기록은 적은 그대로 둔다.
- `ultra-chain`: 검토자의 `ITERATE` 뒤에 고친 계획을 Critic 에게만 다시 보이고 합의로 적으면 장부가 받던 것. 이제 하위 에이전트의 기록에서 이것을 찾아 두 번까지 돌려보내며 Architect 를 부를 호출을 낸다. 그 뒤에는 받되 "사람이 볼 것" 에 적는다.
- `ultra-chain`: Codex 에서 하위 에이전트가 모두 끝났는데도 한 시간을 기다리며 멈추던 것. 끝난 시각 판정자에게 `send_message` 로 다시 시키고 `wait_agent` 를 불렀다. 이제 답을 아직 받지 못한 에이전트가 있을 때만 10분씩 기다리고, 끝난 에이전트에는 `followup_task` 를 쓴다. 판정자 지시에는 답의 `name` 에 넣을 보기 이름을 그대로 주고, `name` 만 틀린 온전한 답은 다시 시키지 않고 받는다.
- `ultra-chain`: Codex 에서 banker `ralph` 가 `done` 으로 끝난 직후 "이 세션이 시작한 실행이 없음" 이라며 처음부터 다시 시작하게 하던 것. 이제 `ralph` 의 기록이나 세션 기록에서 끝난 것을 보고, 그 검토자의 승인을 장부에 적을 명령을 낸다. 그 뒤 작업 트리가 바뀌었거나 `done` 의 결과를 확인하지 못하면 두 경우를 나눠 적는다.
- `deep-research`: 검증자가 적은 반증 까닭이 대조 없이 폐기된 주장 표에 실려, 틀린 말과 서로 어긋나는 말이 확인한 사실처럼 읽히던 것. 이제 표 아래에 검증자마다 한 줄로 나눠 싣고, 맞는지 이 보고서가 확인하지 않은 말이라고 밝힌다. 검증자에게 반증의 근거가 된 원문 대목을 붙이게 하고, 그 글자가 받은 쪽에 있는지 대조한다.
- `deep-research`: 쪽을 열기 전에 쓴 "재현한 버전과 로그가 없다" 같은 까닭이, 그 쪽을 받은 뒤에도 "확인하지 못한 것" 에 남던 것. 이제 `check` 가 받은 쪽을 두고 적은 줄을 돌려보내 다시 보게 하고(두 번까지), 없다고 한 것으로 볼 줄이 받은 글에 있으면 그 줄을 보인다. 고치지 않으면 보고서가 그 줄을 함께 싣는다.
- `deep-research`: 기본값과 오류 목록을 묶은 직접 답이 한 부분만 틀려도 통째로 폐기돼, 맞는 기본값까지 "반증됨" 으로 읽히고 물음의 답이 보고서에 남지 않던 것. 이제 직접 답을 나눠 적게 하고, 모두 떨어졌는데 검증을 더 받을 수 있으면 `check` 가 맞는 부분을 새 주장으로 적어 다시 묻게 한다(두 번까지). 끝내 떨어지면 글 전체가 거짓이라는 뜻은 아니라고 알린다.
- `deep-research`: 살아남은 직접 답을 `answer` 와 요약에서 빼, 요약이 물음에 답하지 않던 것. 이제 직접 답이었다가 살아남은 주장이 요약에 없으면 돌려보내고, 끝내 넣지 않으면 스크립트가 넣는다.
- `deep-research`: 둘째 출처가 다른 이야기인데도 확신을 "높음" 으로 적던 것. 이제 출처 둘의 대목이 주장의 같은 이름이나 수를 말하지 않거나 엇갈리는 자료를 적은 주장은 "보통" 까지다. 소스를 main 이나 master 가지에서만 읽은 주장은 요약과 한계에 그렇다고 적는다.
- `persona-feedback-ui`: 최종 보고가 상한에서 멈춘 문안 합의를 "새 합의가 없어 끝났다" 며 도구의 줄이 틀렸다고 하던 것. 다른 문안 합의의 결과와 섞었다. 이제 상한에서 멈춘 합의가 있으면 합의마다 이름(개선 항목의 문안, 구현 뒤 1번째 문안 등)과 끝난 까닭이 한 줄씩 01 의 한계와 `결과 보고에 그대로 옮길 줄` 에 나온다.
- `persona-feedback-ui`: 시안이 항목의 고침 가운데 일부만 담아도 다시 보낸 확인 2의 글에는 그 말이 없던 것. 이제 항목이나 권고안에 따옴표로 적은 글자가 시안에 없으면 `preview check` 가 작성자에게 알리고, 그래도 남으면 확인 2의 글과 제시본에 `고침의 일부만 담은 시안` 으로 빠진 글자가 나온다. 따옴표 없이 적은 고침은 가리지 못한다.
- `persona-feedback-ui`: 골라 보지 않은 층에 "자리가 없어 같은 모습" 이라는 까닭을 적고 넘어가 빈 화면을 놓치던 것. 이제 `preflight` 는 하나도 고르지 않은 고르개와, 고르면 화면이 달라지는 고르개(값 12개까지)의 까닭을 받지 않고 골라 보게 한다. 값이 더 많으면 결과를 짐작한 까닭만 받지 않는다. 가장 적게 보이는 값은 상태로 남기게 한다. 세 번 고쳐도 남으면 넘어가고, 01 의 한계에 골라 보지 않은 값을 적는다.
- Windows 에서 다른 프로세스가 기록 파일을 읽는 순간에는 이름 바꾸기가 거절돼, 업데이트 확인 캐시, 써 본 스킬, 체크인 시각, Codex 의 센 턴 기록이 말없이 사라지던 것. 이제 쉬었다 네 번까지 다시 한다(모두 0.215초). `ultra-chain` 과 Codex `ralph` 의 Stop 훅도 같은 때에 횟수를 적지 못해 끝나지 않은 실행의 턴을 끝내던 것을 고쳤다.
- `ultra-chain`: `--auto` 에서 구현 검토가 승인된 뒤 슬롭 정리, closeout, verify, ralph 끄기만 남았는데 "아직 하지 않음" 을 까닭으로 멈추면 장부가 받던 것. 앞 회차에서 돌려보낸 한 번을 승인 뒤에도 이어 세었다. 이제 남은 것이 지금 부를 수 있는 명령뿐이면 단계마다 돌려보내며 다음 명령 하나를 그대로 칠 호출로 낸다. 산출물이 다 있는데 `done` 만 적지 않은 단계와, 끝난 단계에 "다음 단계를 시작하지 않음" 으로 적은 멈춤도 같다. 그 명령을 돌려 실패했거나(마지막 두 단계는 전처럼 두 번 더 청함), 사용자가 말했거나, 떨어진 시험이 기록에 있으면 바로 받고, 돌려보내기는 한 자리에서 많아야 네 번이다(자료 조사와 인터뷰는 전처럼 여덟 번).
- `ultra-chain`: 검토자의 지적을 고친 뒤 같은 검토자에게 `SendMessage` 로 2회차를 물으면, 그 답을 1회차의 답으로 세어 새 검토자를 모두 다시 띄우게 하던 것. 이제 말의 첫 줄에 적힌 회차로 답을 나눠 그 회차의 판정으로 받는다. 1회차의 반대는 1회차 기록에 그대로 남는다. Codex 는 이어 물은 말을 기록에서 읽을 수 없어, 좌석을 띄우기 전에 회차를 먼저 기록하고 이어 물으라고 알린다.
- `ultra-chain` 이 요청한 옵션을 제목 앞에서만(또는 뒤에서만) 받는 프로그램을 만들던 것. 명세가 정하지 않은 자리를 "가장 좁은 안" 으로 정하라는 말을 거절로 읽었다. 이제 어느 자리에 와도 뜻이 하나면 모두 받는 것이 기본이고, 까닭 없이 자리를 거절하는 명세는 장부가 두 번까지 돌려보낸다.
- `ultra-chain` 의 마지막 답에서 시험 증거의 해시와 검토 좌석의 이름이 기록과 다른 값으로 나가던 것. 최종 보고에 긴 해시를 앞 12자만 싣고 되풀이되는 줄을 줄였다. 두 런타임의 Stop 훅이 마지막 답을 `final.md` 와 줄마다 견주어, 다르면 그 줄을 보이고 한 번 다시 보내게 한다. Codex 는 `/hooks` 에서 banker 훅을 신뢰해야 견준다. npm 으로 설치한 Codex 는 `banker setup --codex` 를 다시 돌려야 훅이 새 판이 된다.
- `deep-research`: 직접 답을 여럿 적었을 때, 물음의 답(기본 동작)은 떨어지고 옵션을 준 때의 답만 살아남으면 그대로 끝나던 것. 이제 직접 답이 하나라도 반증되면 `check` 가 맞는 부분을 나눠 다시 묻게 한다. 같은 사실을 말하는 주장이 살아 있으면 묻지 않고, 횟수의 끝은 그대로다. 검증자는 주장이 말하지 않은 다른 동작을 반증의 근거로 쓰지 않고 `단서:` 로 적으며, 그 단서는 보고서의 한계에 실린다.
- `deep-research`: 돌려 보지 않은 것을 "재현됨" 으로 적은 말이 한계에 그대로 나가던 것. 이제 조사 못 한 각도, 엇갈리는 자료, 가정, 확인하지 못한 것에 "재현됨", "실행해 확인", "실측함" 같은 말이 있는데 세션 기록에 무엇을 돌려 본 명령이 없으면 돌려보낸다. 끝내 고치지 않으면 기록에서 찾지 못했다고 덧붙인다. 기록을 읽지 못하면 묻지 않는다.
- `deep-research`: 검증자가 한 주소 앞에 대목 둘을 이어 적으면(`"<대목>" 와 "<대목>" <주소>`), 받은 쪽에 있는 대목인데도 폐기된 주장의 까닭에 "받은 원문에 없는 대목임" 이 붙던 것. 이제 대목을 나눠 저마다 견주고, 없는 대목이 있으면 그것만 짚는다. 나눌 수 없으면 "원문과 대조하지 못함" 이라고 적는다.
- `deep-research`: 열어 보라고 돌려보낸 "확인하지 못한 것" 의 줄을 열지 않고 지웠는데, 다른 쪽을 새로 열었으면 보고서에 남지 않던 것. 이제 새로 연 쪽의 받은 글에 그 자료의 이름이나 수가 반 넘게 들어 있지 않으면 한계에 그 줄을 그대로 싣는다. 받은 글이 없거나 견줄 이름과 수가 없는 줄은 지금처럼 새로 연 쪽의 수로만 본다.
- `ultra-chain` 이 구현 전 계획의 독립 검토를 한 번도 돌리지 않고 멈추던 것. `ralph-qa` 가 "보낼 diff 가 없다" 로 멈춘 뒤, 계획을 검토 대상으로 넣으라는 안내와 저자의 글은 넣지 말라는 안내가 엇갈려 읽혔다. 이제 멈춤이 `spec.md` 에 쓸 줄과 다시 부를 명령을 낸다. 어느 파일이 검토 대상인지 알 수 없으면 후보를 보이고, 이미 커밋한 작업의 검토에서는 계획을 대신 검토하지 말라고 알린다. `ultra-chain` 은 그 줄을 스크립트가 쓰고, 좌석 없이 멈추려 하면 같은 명령을 다시 보인다.
- `ralph-qa` 가 diff 없는 계획 검토에서 저자의 명세를 출처-독립 좌석에게 보이고도 프레이밍을 `✅` 로 적던 것. 이제 명세를 실으면 한 번 돌려보내고, 그래도 실으면 `⬜` 와 까닭을 적는다. 검토 대상인 계획 자체는 저자가 썼어도 전처럼 `✅` 다.
- `ultra-chain`, `3d-intro-build`, `motion-graphic-make`, `editable-motion-graphic` 의 미리보기 서버(`serve.mjs`)가 `--help` 나 모르는 옵션을 말없이 버리고, 지금 폴더 전체를 `.env` 까지 여는 서버를 720분 동안 띄우던 것. 이제 `--help` 와 `-h` 는 쓰는 법만 내고 끝난다. 모르는 옵션, 값이 없는 옵션, 둘째 폴더는 까닭과 쓰는 법을 내고 종료 코드 2 로 끝난다. 폴더를 주지 않은 시작도 지금 폴더로 대신하지 않고 종료 코드 2 로 끝난다. `--stop` 은 전처럼 폴더 없이도 된다.
- `3d-intro-build` 와 `motion-graphic-make` 의 검토 페이지(`curate.mjs`)도 `--help` 나 모르는 옵션에서 검토 서버를 720분 동안 띄우던 것. 이제 `serve.mjs` 처럼 `--help` 와 `-h` 는 쓰는 법만 내고, 모르는 옵션과 값이 없는 옵션과 폴더 없는 시작은 종료 코드 2 로 끝난다. `--record` 를 빠뜨리고 판정 옵션만 준 부름도 페이지를 띄우지 않고 알린다. `curate-input.json` 이 없는 폴더에서는 페이지를 띄우지 않는다.
- `persona-feedback-ui`: 검사에 걸려 항목의 고침만 바꾸고 결정의 선택지를 그대로 둬, 확인 2 에 서로 다른 두 변경이 나가던 것. 이제 권고 안의 글이 따옴표로 적은 말이 그 항목의 고침과 문구, 지금 화면 어디에도 없으면 `items check` 와 제시본을 만들 때 결정 번호와 고칠 칸을 알리고 돌려보낸다. 세 번 고쳐도 남으면 넘어가고, 제시본과 확인 2 의 글에 그 어긋남을 적는다.
- `persona-feedback-ui`: 하위 에이전트가 `panel.json` 에 직접 쓴 요약을 "세션이 만든 글임" 이라고 보고하던 것. 이제 누가 썼는지 확인하지 못했다고 적고, `panel fetch` 가 요약 에이전트가 쓸 파일과 옮길 곳을 알린다.
- `persona-feedback-ui`: 브리핑 장의 제목이 그 의견과 다른 요소를 말해도 검토를 지나던 것. 이제 검토 에이전트가 의견이 가리킨 요소를 함께 받고, 제목이 그 요소를 말하는지와 제목과 본문이 어긋나지 않는지를 판정한다.
- `ultra-chain` 과 `ralph-qa` 가 시간 초과한 게이트 뒤에 명령줄로 프로세스를 찾아 다른 작업의 시험을 끄려 하고, 출력에 없는 까닭을 지어 적던 것. 이제 게이트 실행기가 시간 초과의 결과에 이 명령의 프로세스는 이미 끝냈으니 찾거나 끄지 말라는 말과, 까닭은 출력 파일에서 본 것만 적으라는 말을 함께 낸다. 두 스킬은 이 실행이 띄웠고 그 PID 를 아는 프로세스만 끈다. 게이트의 판정과 실패 서명은 그대로다.
- `deep-research`: PR 이 병합되지 않고 닫혔다는 말과 지금 소스의 동작을 한 주장에 묶으면, 저마다 출처가 하나인데도 확신이 "높음" 으로 나가던 것. 이제 PR 이나 이슈의 병합, 닫힘을 말하는 주장은 그 상태를 말하는 대목이 서로 다른 출처 둘에 없으면 "보통" 까지다. 상태와 코드의 동작을 나눠 적고, 닫힌 PR 의 변경이 다른 PR 로 들어갔는지 보게 했다.
- `editable-motion-graphic`, `motion-graphic-make`, `3d-intro-build`: Codex 에서 독립 검증을 맡은 에이전트가 작성자의 대화를 통째로 물려받던 것. 이제 대화를 넘기지 않고 띄우며, 검증에 필요한 경로와 계획과 잰 값을 맡기는 글에 넣는다.
- `editable-motion-graphic`: 받침 끝이 세운 판을 뚫고 나와도 확인하는 에이전트가 말하지 않던 것. 이제 물건끼리 맞닿은 자리를 하나씩 보고 적는다.
- `motion-graphic-make`: 검증하는 에이전트가 남색 막대를 계획에 적힌 대로 주황이라 하고, 보이지 않는 카운트업과 열지 않은 그림을 됐다거나 봤다고 보고하던 것. 이제 그림마다 보이는 것을 먼저 적은 뒤 계획과 견주고, 움직임은 그 구간 가운데의 그림을 열어 확인한다.
- `ultra-chain` 의 최종 보고가 이미 지운 게이트 기록 폴더를 "남아 있음" 으로 적고, Stop 훅이 바르게 고친 답을 돌려보내던 것. 이제 끝난 실행에 폴더가 남아 있으면 `chain-final.mjs` 가 글 대신 지우는 명령을 낸다(많아야 2번). 글을 만든 뒤에 지웠으면 훅이 `final.md` 의 그 줄을 바로잡고 견준다.
- `ultra-chain` 의 최종 보고에 `lfm` 과 웹 조사를 하지 않았다는 말이, 2단계에서 그 일을 한 뒤에도 남던 것. 이제 장부가 세션 기록에서 확인한 사실로 바꿔 적는다.
- `ultra-chain` 의 critic 좌석 표에 세션이 적은 모델 이름이 그대로 나오던 것. 이제 하위 에이전트 기록의 모델을 적고, 기록에서 읽지 못하면 "(세션이 적은 값)" 을 붙인다.
- `ultraqa`: 하네스가 볼 것을 보지 못했거나 안쪽 명령이 불러오기에 실패했는데도 종료 0 이라 그 행이 통과로 세어지던 것. 이제 하네스가 잰 값을 정한 한 줄로 찍어야 한다. 그 줄이 없거나 기대와 다르면 행을 통과로 세지 않고 막힘으로 적으며 까닭을 알린다. 두 번 고쳐도 같으면 더 되풀이하지 않는다.
- `deep-research`, `lfm`: 줄바꿈을 글자 `\n`(역슬래시와 n)으로 적은 대목이 받은 쪽에 있는데도 "받은 원문에 없는 대목임" 이라고 하던 것. 이제 적은 그대로 견줘 없으면, 그 글자를 빈칸으로 바꾼 꼴로 한 번 더 견준다.
- `play-qa`: 보고 글이 빠졌을 때 Stop 훅이 "더할 말은 그 아래에 씁니다" 라고 해, 덧붙이지 말라는 스킬의 규칙과 어긋나던 것. 이제 그 글만 보내라고 한다. `lfm`, `deep-research`, `rfp-author` 에도 스킬이 허락한 것만 그 아래에 두게 말한다.
- `editable-motion-graphic`: 화면 글자만 바꿔 달라는데, 확인 에이전트가 앞에서 승인된 물건의 자리까지 REJECT 의 까닭으로 들어 입체 층을 다시 그리던 것. 이제 승인된 뒤 화면이나 대체 글만 바뀐 `build` 는 판정의 범위를 `cache/check.md` 에 적고, 요청 밖의 것은 고치지 않고 끝 보고에 적어 사용자가 정하게 한다. 처음 만든 결과와 장면이 바뀐 결과의 판정은 전과 같다.
- `motion-graphic-make`: 요청이 자세하면 계획 승인을 받지 않고 만들거나, 계획에 전할 메시지를 빠뜨리거나, `gate.mjs` 를 거치지 않고 찍고 렌더한 뒤 검토 페이지 대신 그림의 경로만 말로 보이던 것. 이제 계획은 고정 틀로 보이고, 틀의 `승인 뒤` 행에 다음 턴이 따를 `gate.mjs` 명령을 절대 경로로 남긴다. 새 명령 `gate.mjs next` 가 스냅숏 승인, 렌더 승인, 검토 서버를 보고 빠진 것 하나를 낸다. hyperframes 는 렌더를 마치면 정지 화면 파일을 지우므로, 승인한 뒤에 컴포지션이 바뀌지 않았으면 파일이 없어도 승인으로 본다. Claude Code 에서는 Stop 훅(`references/review-stop.mjs`)이 같은 것을 보고 턴을 되돌린다. `BANKER_NO_REVIEW_CONTINUE=1` 로 끈다. 검토 페이지를 원하지 않으면 `gate.mjs open --no-page "<까닭>"` 으로 대화로만 판정한다. 승인 뒤에 바꾼 시각, 글, 색은 앞 값과 새 값을 알린다.
- `motion-graphic-make`: Windows 에서 파일 시각이 시계보다 조금 앞서면, 방금 검토 페이지에 올린 렌더를 `gate.mjs next` 가 판정받지 않은 렌더로 보고 다시 올리라고 하던 것.
- `deep-research`: 검증에서 폐기된 말이 "확인하지 못한 것" 의 까닭에 사실처럼 남아 나가고, 넣지 않은 검색어를 넣었다고 적던 것. 이제 표를 센 뒤 한 번 고치게 하고, 그래도 남으면 까닭을 "폐기된 주장 C-n 참조" 로 바꾸거나 검색 기록이 없다고 덧붙인다.
- `persona-feedback-ui`: 대화 상자를 화면으로 센 계획에서 `verify-run` 의 `rerender` 가 "이 상태로 돌아오는 동작을 찾지 못함" 으로 끝나던 것. 다녀올 화면 셋이 모두 같은 대화 상자의 상태로 찼다. 이제 화면마다 하나씩 먼저 고르고, 처음 화면으로 나가는 길(대화 상자를 닫는 단추 등)도 찾는다.
- `persona-feedback-ui`: Codex 에서 확인의 질문이 두 호출로 나뉠 때, 사용자가 전체를 권고대로 승인했는데 남은 결정을 또 묻고 멈추던 것. 이제 권고대로거나 중단이면 남은 호출을 부르지 않고, 묻지 않은 결정도 권고대로 기록한다.
- `persona-feedback-ui`: 문안 합의에서 세션이 투표 좌석의 답 대신 같은 글을 여러 파일에 지어 적던 것. 이제 한 회차의 투표 좌석 셋의 까닭이 글자까지 같으면 `wording tally` 가 한 번 돌려보내 받은 답을 그대로 옮기게 한다.

### 알려진 제한
- Windows 에서 계정 이름이나 폴더 이름에 한글이 있으면 일부 Node 는 자기 결함으로 바로 죽는다. 한국어 Windows 에서 잰 판만 적는다.
  - 22.3.0, 22.4.1, 22.5.1, 22.6.0, 22.9.0, 22.10.0, 22.12.0, 22.13.1, 23.6.1: 한글 경로의 `.js` 를 시작하거나 불러올 때 죽는다. `banker` 명령은 아무 글도 없이 끝난다. 훅은 시작된다(22.3.0, 22.9.0, 22.12.0, 22.13.1, 23.6.1 에서 확인).
  - 22.5.1, 22.6.0, 22.9.0: 폴더를 두 단계 이상 한 번에 만들 때도 죽어, 스킬 명령도 도중에 끝날 수 있다. 22.6.0 과 22.9.0 은 폴더를 복사할 때도 죽는다.
  - 20.20.2, 22.2.0, 22.14.0, 24.19.0, 25.9.0 에서는 이 결함이 나오지 않았다. 22 를 쓰면 22.14 이상으로 올린다.
- `persona-feedback-ui`: `single-mockup` 으로 묶은 여러 쪽 파일은 Firefox 로 연 `mirror.html` 과 `reviews.html` 에서 쪽을 옮길 수 없다. 첫 화면만 보이고, 쓸 브라우저(Chrome, Edge, Safari)를 알린다. `mock.html` 과 `modify.html` 을 직접 열면 Firefox 에서도 옮길 수 있다.
- `single-mockup`: 만든 파일을 다른 페이지의 `srcdoc` 에 넣으면 Firefox 에서는 쪽을 옮길 수 없다. 파일을 직접 열거나 iframe 의 `src` 로 부른다. 실시간 연결(SSE, WebSocket)로 진행하는 화면은 처음 상태에 멈춘다.
- `append_wiki`, `make-evidence`: `CLAUDE_CONFIG_DIR` 로 설정 폴더를 옮긴 PC 에서도 `~/.claude` 를 가리킨다. `append_wiki` 의 OMC 훅 고치기는 훅 파일을 찾지 못하고, `make-evidence` 는 전역 지시 파일을 확인에서 빠뜨릴 수 있다. 그 폴더의 경로를 알려 주면 된다.

## [0.35.0] - 2026-12-24

### Added
- 새 스킬 `single-mockup`: 기존 서비스를 오프라인에서 동작하는 단일 HTML 로 만든다. 원래 앱 JS 를 그대로 돌리고 녹화(HAR)한 API 응답을 파일 안에 넣어, 서버와 네트워크 없이 `file://` 로 열린다. 받는 팀은 파일 안의 디자인 블록(`<style data-src>`)만 고쳐 튜닝한다.
  - 도구 4개: `har-to-mock.mjs`(녹화를 응답 표로), `build-single.mjs`(사이트 폴더를 단일 HTML 로), `check-single.mjs`(검사), `workdir.mjs`(가짜 토큰, 장부, sha256 대조). Node 내장 모듈만 쓰고 새 의존성과 내려받기가 없다. 빌드는 Node 만으로 된다.
  - 브라우저 검사에는 Node 용 playwright 패키지와 Chromium 이 필요하다. 없으면 정적 검사 8종만 돌고 "브라우저 검사 안 함" 으로 알린다.
  - 브라우저 검사는 바깥 요청, 놓친 파일, 녹화 밖 API, 빈 화면, 콘솔 오류, 페이지 이동 11종을 본다. 원본 폴더판이 있으면 화면과 콘솔 오류를 대상마다 견주고, 디자인 블록을 고치면 화면이 바뀌는지도 본다. 검사 브라우저는 원본판을 열 때도 바깥으로 나가지 않는다.
  - 여러 페이지는 같은 파일을 `?__mp=<페이지>` 로 다시 연다. 뒤로 가기, 새로 고침, 새 탭도 같은 페이지를 연다.
  - EUC-KR(CP949) 페이지와 CSS 는 UTF-8 로 바꿔 넣는다. 시계는 녹화한 시각에 맞춘다.
  - 여러 청크로 나뉜 빌드는 묶지 못한다. 단일 청크로 다시 빌드하는 설정을 `references/bundlers.md` 에, 알려진 한계를 `references/limits.md` 에 적었다.
  - Windows(Node 24), macOS(Node 22), Rocky Linux 8(Node 22), 개발 PC 의 Linux(Node 20, 24)에서 화면 없이 띄운 Chromium 으로 시험했다. Node 16.7, Firefox, Safari, 실제 서비스의 HAR 은 확인하지 않았다.
  - 시험용 데모 앱과 데모 HAR 을 `references/fixtures/` 에 둔다. 데모 글꼴은 Noto Sans KR 의 부분 파일(SIL OFL 1.1)이다.

### Changed
- `banker setup`: 첫 대화형 실행의 GitHub 별 물음을 `[Y/n]` 에서 `[y/N]` 으로 바꾼다. 지금까지는 엔터만 쳐도 로그인된 `gh` 계정으로 별을 눌렀다. 사용자의 계정으로 하는 일이라, 이제 `y` 나 `yes` 라고 답할 때만 누른다. 묻는 글에도 `y` 를 입력하면 로그인된 `gh` 계정으로 별을 누른다고 적었다.
  - 엔터, `n`, 그 밖의 글은 아니오다. `gh` 를 부르지 않는다.
  - 이미 물은 적이 있으면(`promptedStarV1`) 다시 묻지 않는다.

### Fixed
- `banker setup`: 별 물음에서 Ctrl-C 나 Ctrl-D 를 누르면 `done.` 과 텔레메트리 고지 없이 끝나고, 다음 실행에서 또 묻던 것. 이제 아니오로 보고 나머지를 마친다.
- `banker setup`: 별 물음의 답을 기다리는 동안 다른 프로세스가 바꾼 banker 설정(예: `banker telemetry off`)을 옛 값으로 덮어쓰던 것.
- `build-testbox`: Windows 에서 `detect` 를 부를 때마다 로그온 실패가 1건 남던 것. 전체 Chromium(153 이상)은 새 프로필로 뜨면 빈 암호로 로그온해 보고, 실패가 쌓이면 계정이 잠길 수 있다. 이제 그 확인의 답을 미리 쓴 프로필로 띄운다.

## [0.34.1] - 2026-12-22

### Added
- `in-korean`: 실제로 쓴 글을 보는 검사 훅 2개를 더한다. 지시 훅은 "한국어로 쓰라" 고 넣기만 해서, 영어 자료를 오래 다룬 뒤에는 지시가 있어도 영어 답변이 나왔다(한 세션의 답변 252개 가운데 63개).
  - Stop: 이번 턴의 마지막 답변이 영어면 한 번 막고 한국어로 다시 쓰게 한다. 이미 한 번 막은 뒤(`stop_hook_active`)에는 막지 않는다.
  - PreToolUse: 도구 직전에 보인 진행 설명이 영어면 맥락에 경고를 넣는다. 도구는 막지 않는다.
  - 판정: 코드, 인라인 코드, URL, 경로, 점이 든 식별자를 뺀 글에 영문이 40자 이상이고 한글이 30% 미만이면 영어다. 그 세션 기록에서 영어 답변 63개를 모두 잡았고, 한국어 답변을 잘못 잡은 것은 없었다.
  - `on` 이 검사 스크립트 `korean-check.mjs` 의 사본을 설정 폴더의 `banker-in-korean-check.mjs` 로 둔다. 플러그인 판 폴더는 업데이트 때 지워지기 때문이다. `off` 가 사본도 지운다.
  - Claude Code 는 PATH 의 `node` 로, Codex 는 `on` 을 돌린 node 의 절대 경로로 부른다. 명령 끝의 `rev=` 가 사본의 해시라, 검사 코드가 바뀌면 Codex 가 다시 신뢰를 묻는다.
  - Codex 0.165.0 실측: Stop 의 `block` 이 같은 턴을 이어 가 한국어로 다시 답했다. PreToolUse 의 경고가 모델에 닿아, 마지막 답을 처음부터 한국어로 썼다.
  - 이미 켜 둔 경우 `status` 가 `이 판과 다름` 을 보인다. `on` 을 다시 실행하면 검사 훅이 더해진다. Codex 는 새 훅 2개를 `/hooks` 에서 신뢰해야 돈다.
  - 글 전체가 JSON 이면 막지 않는다. `claude -p`, `codex exec` 의 결과를 다른 프로그램이 읽는 경우다. 서브에이전트의 도구 호출은 보지 않는다.
  - Claude Code 는 도구 직전의 글을 기록하면서 거의 동시에 훅을 띄운다. 이번 도구 호출이 기록에 보일 때까지 0.3초까지 기다린다(2.1.355 실측, 기다리지 않으면 첫 호출의 글을 놓칠 때가 있음).
- Codex: 훅 코드가 바뀌어 banker 훅의 신뢰를 한 번 다시 묻는다(`/hooks`). 신뢰하기 전에는 훅이 돌지 않는다. `banker-hooks-rev` 는 `cc0b4f7d4e17` 에서 `8be7adcb8980` 로 바뀌었다.
  - teamwork 를 켜 두었으면, 스킬로 `on` 을 다시 실행한 뒤 teamwork 훅의 신뢰도 한 번 다시 묻는다.
- `omc-patch`: 확인한 OMC 판에 5.27.0, 5.29.1 을 더했다.

### Changed
- `omc-patch`: `hooks.json` 에서 PostToolUse 훅을 모두 빼지 않고, `post-tool-verifier` 하나를 Skill 호출에만 남긴다. Skill 로 부른 OMC `ralph` 의 루프 상태를 이 훅이 만들기 때문이다. 지금까지는 ralph 가 오류 없이 한 번만 돌고 끝났다.
  - 0.34.0 이하로 패치한 설치는 `--check` 가 `ralph 시작 훅 없음` 으로 알리고, 다시 적용하면 백업에서 되살린다. 백업이 없으면 그렇다고 알린다.
- `append_wiki`: OMC 없이 쓰는 `wiki.mjs` 가 OMC 5.27 부터의 파일 이름(긴 이름과 ASCII 아닌 이름에 해시가 붙음)도 찾는다. 옛 이름의 페이지도 그대로 찾는다.
- `omc-reference`: 목록을 OMC 5.29.1, OMX 0.22.11 에 맞췄다. OMX 에서 없어진 스킬과 대신 쓸 것을 표로 적었다.
- `visual-ralph`: Codex 에서 없어진 OMX `visual-verdict` 대신 판정 에이전트를 띄운다.
- 진척도 패널: OMC, OMX 의 `ultragoal/plans/<id>/goals.json` 도 읽는다.

### Fixed
- `banker setup --codex`, `banker uninstall --codex`: 이름이 `banker-` 로 시작하면 사용자가 직접 만든 스킬까지 지우던 것. 이제 banker 가 설치했던 이름만 지운다. 새 판에 없는 옛 스킬은 지운 이름을 알리고, 나머지는 `left as it is` 로 알리고 그대로 둔다.
- `omc-patch`: ctx 경고 훅 끄기가 OMC 5.27 이상에서 전체를 거부하던 것. OMC 가 없앤 파일은 해당 없음으로 보고 나머지를 고친다. 새 OMC 가 `session-advisory.mjs` 에서 부르는 SessionStart 훅도 훅 패치에 넣는다.
- `setup-omc-hud`: 상태표시줄 래퍼가 새 OMC 의 표기(`model:[Opus 5.6]`, `branch:[main]`)를 읽지 못하던 것. 이미 설치한 래퍼에는 `setup-omc-hud` 를 다시 실행하면 적용된다.
- 사용량 카운팅: Codex 에서 `banker-` 로 시작하는 사용자 스킬의 이름도 세어 보내던 것. banker 의 스킬 이름만 세고 보낸다.
- `banker setup`, `banker uninstall`: `claude` 명령이나 Codex 훅 설치가 실패해도 성공으로 끝나던 것. 되지 않은 단계가 있으면 종료 코드 1 이다. 마켓플레이스가 이미 있던 경우와 지울 것이 없던 경우는 Claude Code 의 기록을 읽어 실패와 구분한다. Windows 에서 npm 으로 깐 `claude.cmd` 도 찾는다.
- UTF-8 이 아닌(cp949 등) 파일을 다시 쓸 때 글자가 깨지던 것. `append_wiki` 의 페이지, `settings.json`, Codex 의 `config.toml` 과 `hooks.json` 은 고치지 않고 까닭을 알린다. 위키의 `log.md` 와 `.gitignore` 는 원래 바이트를 지키고 덧붙인다.
- Windows 의 Codex 조직 정책(`%ProgramData%\OpenAI\Codex`)을 보지 않던 것. `ralph-qa` 는 그 정책이 좌석의 제한을 무르면 좌석을 세우지 않고, `setup-bypass-permissions` 는 정책이 막는 값을 켰다고 하지 않는다.
- `append_wiki`: 두 세션이 같은 이름의 페이지를 동시에 만들 때, 방금 생긴 정상 페이지를 "읽을 수 없는 페이지" 로 보고 저장을 거부할 때가 있던 것.
- `deep-research`: Codex 에서 없어진 OMX `autoresearch-goal` 을 먼저 쓰라고 하던 것.
- 최소 Node 16.7 에서 조용히 멈추던 곳: 사용량 카운팅과 바뀐 스킬 알림(`Object.hasOwn`), `make-evidence` 의 서버 확인(`fetch`).
- 폴더 링크와 `--preserve-symlinks-main` 을 함께 쓰면 스크립트 33개가 아무 출력 없이 끝나던 것.
- Windows 에서 `codex.exe` 로 깐 Codex 의 판을 읽지 못해 낮은 판 경고가 나오지 않던 것.
- `presentation-graphic-gen`: Windows 에서 브라우저를 띄울 때마다 사용자 계정에 로그온 실패가 1건씩 쌓여, 잠금 정책이 있는 PC 에서 계정이 잠기던 것.
  - Chrome, Edge 153 이상은 새 프로필로 뜰 때 OS 계정 암호가 비었는지 빈 암호 로그온으로 확인한다. Windows 는 이를 틀린 암호(이벤트 4625)로 센다(Chromium 이슈 562403601).
  - `cdp.mjs` 가 브라우저를 띄우기 전에 새 프로필의 `Local State` 에 그 답을 미리 쓴다. 바뀌는 것은 저장된 암호를 보이기 전에 OS 암호를 물을 수 있다는 것뿐이다.
  - Windows 박스에서 Chrome 154 를 3번 띄우면 실패가 3건이었다. 고친 뒤에는 Chrome 154 5번, Edge 154 3번에서 0건이다. 전체 시험 중 박스 계정이 잠겨 SSH 가 끊기던 일도 이 때문이었다.
  - 같은 종류가 다시 들어오지 않게 저장소 시험 `scripts/class-guards.test.mjs` 가 막는다. 브라우저를 자기 프로필(`--user-data-dir`, Playwright 영구 컨텍스트)로 띄우는 코드와 시험, 에이전트에게 그렇게 띄우라고 안내하는 스킬 문서는 답을 미리 써야 통과한다. Playwright 의 `launch()` 는 시작 창 없이 별도 컨텍스트로 열어 이 확인을 하지 않는다(박스 실측 0건).
- `progress-mon`: ADR 탭의 글 칸에 든 줄바꿈(`\n`)이 한 줄로 이어 보이던 것.
  - 공통 CSS 에 `.ml{white-space:pre-line}` 하나를 더하고, ADR 탭의 글 칸에만 붙인다. 맥락, 선택지 표, 버린 선택지, 결론, 이유, 최적화 로직, 확장 대응과 한계, 포기와 얻은 것 표, 검증 표의 단위 기능과 결과, 미검증 사유, 흐름 표, 증거 표다. `근거 없음` 의 사유도 같다.
  - 참조 줄(`<br>` 로 잇는 칸)과 다른 탭의 화면은 그대로다. 서버 화면과 export, `--static` 단일 HTML 이 같은 CSS 를 쓴다.

## [0.34.0] - 2026-12-08

### Added
- `theme-selection`: `widget` 이 테마 74종을 같은 견본 화면(카드, 표, 차트, 버튼, 상태 칩)으로 라이트와 다크에서 비교하는 로컬 갤러리를 띄운다(`scripts/gallery.mjs`).
  - 서버는 127.0.0.1 에만 열린다. `이 테마로 결정` 을 누르면 slug 를 기록하고 스스로 끝난다. 첫 결정만 받고, 다른 창은 이미 정한 테마를 보인다.
  - `--wait <id>` 는 정한 테마를 `GALLERY_PICK slug=<slug>` 줄로 받는다(종료 0, 아직이면 3, 받지 못하고 끝났으면 4). `--stop <id>` 는 서버를 끝내고, 그 전에 정한 테마가 있으면 같은 줄로 알린다. `--minutes N`(기본 30, 최대 240)과 `--no-open` 을 받는다.
  - 기본 브라우저로 연다(`BROWSER`, Windows `rundll32`, macOS `open`, Linux `xdg-open`). SSH 접속이거나 Linux 에 화면이 없으면 열지 않고 `ssh -L` 안내를 낸다.
  - 화면 틀과 글꼴 Noto Sans KR 2.04 가변(SIL OFL 1.1)은 transfer-string 묶음으로 두고 실행할 때 푼다. Python 3.7 이상이 있으면 `transfer_string.py`, 없으면 Node zlib 으로 풀고, 둘 다 묶음과 원본의 sha256 을 확인한다. 내려받기는 없다.
  - 갤러리 틀의 글자색은 테마 색을 대비 4.5 이상이 될 때까지 글자색 쪽으로 섞어 쓴다. 148조합 모두 견본 글자 대비 3 이상, 틀 글자 4.5 이상, 글자 11px 이상을 시험으로 확인한다.
  - Codex 샌드박스 안에서는 OS 마다 다르다(Linux, macOS 는 종료 4 와 승인 요청 안내, Windows 는 서버가 산다). SKILL 이 처음부터 승인 요청으로 띄우게 안내한다.
  - 붙여 넣는 고르개 출력은 이제 `widget --snippet` 이다(출력은 그대로).
- `remains`: `boxes.mjs snapshot` 이 지금 작업 트리의 커밋을 만들어 `{sha, head, untracked}` 를 낸다. 바뀐 것이 없으면 HEAD 다. 저장소의 index 는 바꾸지 않는다.
- 저장소 도구 `scripts/pack-theme-gallery.mjs`: 갤러리 틀과 글꼴을 묶고 `gallery-pack.mjs` 의 sha256 을 갱신한다. 두 길로 풀어 원본과 같은지 확인한 뒤에만 쓰고, 확인이 실패하면 아무 파일도 바꾸지 않는다. npm 패키지에는 들어가지 않는다.

### Fixed
- `remains`: `--ref worktree` 가 `git add -N` 으로 올린 새 파일이 바뀐 트리에서 `git stash create` 실패로 시작하지 못하던 것. index 사본에 `add -u`, `write-tree`, `commit-tree` 로 지금 트리의 커밋을 만든다.
- `ultra-chain`: 0단계의 기준 커밋을 `git stash create` 대신 `boxes.mjs snapshot` 으로 만든다. 같은 원인으로 `git add -N` 파일이 있으면 기준 커밋을 만들지 못하던 것.

## [0.33.1] - 2026-12-02

### Changed
- `omc-patch`: HUD payload 추정 끄기와 ctx 경고 훅 끄기의 확인한 판에 5.7.0, 5.7.21, 5.7.31, 5.8.6, 5.8.10 을 더했다. 이 판에서는 `--accept-version` 없이 적용한다.
  - 각 판의 실제 OMC 사본으로 잼. HUD 는 적용 전 23MB 가짜 기록에서 `payload est` 1줄, 적용 뒤 0줄, ctx 칸 그대로. ctx 경고 훅은 적용, `--check` 적용됨. 두 패치 모두 되돌린 뒤 원본과 같음.
  - `ctx-guard`, `hud-payload`, SKILL 의 판 목록이 같은지 보는 시험을 더했다.

### Fixed
- 시험: gptaku-core 훅 시험 둘이 부하 박스에서 흔들리던 것(macOS 박스 전체 시험에서 1건 실패).
  - 앞 판의 확인을 상대 시간 잠 대신 훅의 첫 인터프리터 호출 기준 절대 시각까지 기다리게 했다. 앞 단계가 느리거나 훅 시작이 늦어도 남는 시간이 같다.
  - 훅이 예산 안에 끝나는지 보는 시간 상한을 이 PC 의 훅 시작 비용(훅을 끈 실행 두 번 중 짧은 쪽) 위로 잰다.

## [0.33.0] - 2026-12-01

### Added
- `omc-patch`: OMC HUD payload 추정 끄기(`scripts/hud-payload.mjs`). 동의를 받을 때만 적용한다.
  - OMC 5.x HUD 는 상태표시줄을 그릴 때마다 `dist/hud/index.js` 의 `estimatePayloadFromTranscriptPath(resolvedTranscriptPath)` 로 세션 기록 파일을 읽어 `[!] payload est ~N MB / 32 MB` 를 만든다. 기록 파일 바이트라 실제 요청의 2.5~3배로 나온다(실측: OMC 26MB, payload-mon PL 11.4MB). `hud-config.json` 의 `layout.detail` 에서 빼도 표시만 숨고 계산은 계속된다.
  - 그 호출을 `null` 로 바꿔 계산 자체를 멈춘다. 원본은 `dist/hud/index.js.omcbak`. `setup-omc-hud` 래퍼의 PL 칸과 PL 기준 경고(70%, 85%)는 payload-mon 모듈을 쓰므로 그대로다.
  - 고치는 판은 상태표시줄 로더(`~/.claude/hud/omc-hud.mjs`)와 같은 규칙으로 고른다: `OMC_PLUGIN_ROOT`, 캐시에서 HUD 빌드가 있는 가장 높은 판, 마켓플레이스 사본. 활성 판과 다르거나 `OMC_PLUGIN_ROOT`(도구를 실행한 셸의 값)를 따랐으면 `--check` 가 알린다. 마켓플레이스 git 사본이면 고치지 않는다(작업 트리가 바뀌어 마켓플레이스 갱신을 막을 수 있음). `--root` 로 준 폴더는 고친다.
  - 래퍼 경로의 맨 앞 `~`, `$HOME`, `${HOME}` 은 셸처럼 풀어 PL 칸 여부를 판단한다.
  - `--check` 가 `hud-config.json` 이나 `settings.json` 의 `omcHud` 에서 `payloadWarning` 을 숨긴 상태와 되돌릴 백업(`hud-config.json.bak-*`, `hud-config.json.backup.*`)을 알린다. `--restore-config <백업>` 은 `layout` 만 그 백업대로 되돌리고, 바꾸기 전 파일을 `hud-config.json.bak-omc-patch-<시각>` 으로 남긴다.
  - `--render [<세션 기록>]` 은 상태표시줄 로더로 OMC HUD 를 실제 세션 기록과 23MB 가짜 기록으로, 상태표시줄 명령을 실제 기록으로 그려 `payload est` 줄 0개, 종료 0, ctx 칸(래퍼면 PL 칸도)을 확인한다. OMC 상태는 임시 폴더에 두고 지운다.
- `omc-patch`: ctx 경고 훅 끄기(`scripts/ctx-guard.mjs`). 동의를 받을 때만 적용한다. OMC 훅이 context 사용률로 `/compact` 를 요구하거나 경고하는 세 곳의 사용률을 0 으로 읽게 바꾼다.
  - `context-guard-stop.mjs`(Stop, 75% 에서 정지를 막음), `post-tool-verifier.mjs`(PostToolUse, 70%, 90% 경고), `lib/pre-tool-enforcer-preflight.mjs`(PreToolUse Task, 72% 에서 막음).
  - 훅의 다른 일과 Claude Code 자신의 자동 compaction 은 그대로다. 원본은 `<파일>.omcbak-ctx`(훅 패치의 `.omcbak` 과 겹치지 않게).
- 두 패치의 공통 엔진 `scripts/site-patch.mjs`: 바꿀 자리가 정확히 하나일 때만 고침, 여러 파일은 모두 바꾸거나 하나도 바꾸지 않음, `node --check` 실패 시 롤백(이번에 만든 백업도 지움), 링크와 일반 파일 아닌 대상과 링크인 백업 자리 거부, 다시 실행해도 같은 결과, 판정은 `결과:` 줄.
  - 바꾼 값을 받는 코드도 확인한다(`모양 확인 자리`). 확인한 판(5.6.1, 5.7.1, 5.7.4, 5.7.5, 5.8.4, 5.8.8, 5.8.9) 밖이면 `--check` 가 자리 줄을 보이고, 적용은 `--accept-version <그 판>` 을 줄 때만 한다.
  - 되돌리기는 백업을 덮지 않고 바꾼 글만 원래 글로 되바꾼다. 같은 파일의 훅 패치는 남는다.
  - 활성 판(HUD 는 상태표시줄 판)에 적용하면 `~/.claude/omc-local-patches/<이름>.json` 에 판을 남긴다. OMC 판이 바뀌어 패치가 사라지면 `--check` 가 `다른 판(...)에 적용한 이력이 있음`, 같은 판에서 사라지면 `이 판(...)에 적용한 기록이 있는데` 로 알린다.
  - SKILL 은 1단계에서 둘을 진단하고, 2단계에서 DRM 대응 패치처럼 따로 동의를 받고, 4단계에서 `--render` 와 `--check` 로 검증한다.
- gptaku-core `hooks/py.sh` 의 Python 버전 패치(`bin/lib/gptaku-pypatch.mjs`, `banker gptaku-patch [--check|--revert]`).
  - gptaku-core 0.2.2 부터 훅은 `sh hooks/py.sh <스크립트>` 로 돌고, `py.sh` 는 `python3`, `python`, `py -3` 순서로 major 버전 3 이상만 본다. RHEL8, Rocky8 은 `/usr/bin/python3` 가 3.6 이라 먼저 잡혀 `hooks/routes.py` 의 `:=` 에서 SessionStart, UserPromptSubmit 훅이 `SyntaxError: invalid syntax` 로 실패한다.
  - 그 검사를 `sys.version_info < (3, 8)` 로 바꾼다. 바꿀 글이 정확히 한 번 있고, `py.sh` 가 링크가 아닌 일반 파일이고, 같은 후보 가운데 3.8 이상이 있고, 검증할 `sh` 와 훅 스크립트가 있을 때만 고친다. 원본은 `py.sh.bankerbak`(있으면 덮지 않음), 줄 끝과 실행 권한은 그대로다.
  - 새 글을 `py.sh.banker-new` 에 써서 `session_rule.py`, `router.py` 가 종료 0 이고 `SyntaxError` 가 없을 때만 `py.sh` 로 rename 한다. 끊기거나 실패해도 `py.sh` 는 원본이거나 검증된 글이다(실패 줄 `검증 실패, py.sh 는 원본 그대로`). 신호로 죽은 훅 스크립트는 시간 초과가 아니라 실패다. 쓰는 임시 파일 이름에는 난수를 붙인다. `--revert` 는 끊긴 실행이 남긴 `py.sh.banker-new` 도 지운다. 결과는 `ok`, `skip`(적용됨, 모양 다름, py.sh 없음, Python 3.8 이상 없음 등), `fail` 줄과 `결과: 실패 N건`.
  - 대상은 Claude Code 의 설치 폴더와 같은 `gptaku-core` 폴더 아래의 다른 판, Codex 의 `<CODEX_HOME>/plugins/cache/<마켓>/gptaku-core/<판>`(0.3.0 부터 같은 `py.sh`). `CLAUDE_CONFIG_DIR`, `CODEX_HOME` 을 따른다. gptaku-core 가 없으면 아무것도 찍지 않는다.
  - `update-banker` 2c 단계가 실행하고, gptaku-core 가 따로 업데이트돼 생긴 새 판은 Claude Code 전용 SessionStart 훅(`hooks/gptaku-pypatch.mjs`)이 3.5초 안에 고친다. 훅은 고쳤을 때, 실패했거나 느린 PC 에서 시간 안에 확인하지 못했을 때(같은 글은 한 번 알리고 하루 뒤 다시), Python 3.8 이상이 없을 때(한 번 알리고 세션마다 다시 찾음)만 한 줄 알린다. 3.8 이상이 1.5초 안에 답하지 않으면 없다고 하지 않고 시간 안에 확인하지 못했다고 알린다(명령은 기한이 없어 Python 확인 5초, 검증 15초까지 기다림). 같은 `py.sh` 글이라도 알림 종류(느림, 없음)가 다르면 따로 알린다. 앞 판이 시간을 써서 시작하지 못한 판은 미루지 않고 다음 세션에 바로 한다. `BANKER_NO_GPTAKU_PATCH=1` 이면 아무것도 하지 않는다. Codex 훅에는 넣지 않아 `banker-hooks-rev` 는 그대로다.
  - 업스트림이 `py.sh` 의 검사를 고치면 `모양 다름` 이나 `적용됨` 으로 자연히 멈춘다.

### Fixed
- `remains` 박스 시험의 `--ref worktree`: 저장소 index 의 사본을 지금 시각으로 만들어, 마지막 index 쓰기와 같은 초에 같은 크기로 바뀐 파일을 바뀌지 않은 것으로 보고 옛 내용을 박스로 보낼 수 있었다(git 의 racy-git 확인이 꺼짐). 사본의 수정 시각을 원본과 같게 둔다. Rocky8 박스 시험에서 드러남.
- 시험: 부하가 걸린 박스에서 흔들리던 시험의 대기 시간. init-dir 서비스 시험의 시작 확인은 템플릿 기본값 2초(0.8초에서는 감독이 PID 파일을 쓰기 전에 확인했음), 시간 제한 시험은 3초와 4초, ralph-qa 좌석 시간 제한 시험은 5~6초. gptaku 시험의 가짜 Python 은 node 대신 셸 스크립트(호출마다 node 를 띄워 훅 기한 3.5초를 넘겼음).
- README: 플러그인 훅 표에 `progress-fallback`, `retired-notify`, `gptaku-pypatch` 를 넣고, `omc-patch` 의 동의 패치 셋과 `banker gptaku-patch` 를 적음.

## [0.32.0] - 2026-11-26

### Added
- 새 스킬 `never-public`: 로컬 PC 밖으로 나가는 부가 통신을 끄는 설정을 한 번에 켜고 끈다. 하위 명령 `on`, `off`, `status`(인자가 없으면 `status`).
  - Claude Code `settings.json`: `disableRemoteControl: true`, `autoUploadSessions: false`, `remoteControlAtStartup: false`, `attribution: {commit: "", pr: "", sessionUrl: false}`, `feedbackSurveyRate: 0`, `feedbackDrafts: "off"`, `enableArtifact: false`, `env.DISABLE_TELEMETRY`, `env.DISABLE_ERROR_REPORTING`(`env` 의 다른 키는 그대로).
  - claude.ai 동기화(`syncClaudeAiSkills`, `syncClaudeAiPlugins`)도 끈다. 다만 끄면 claude.ai 에서 받은 스킬과 플러그인이 다음 시작 때 `<설정 폴더>/{skills,plugins}/.trash` 로 옮겨지고 `cleanupPeriodDays` 뒤 지워진다. 받은 것이 있으면 목록과 경고를 보이고, 사람이 고른 확인(`--yes`) 뒤에만 이 두 키를 바꾼다. 되돌리면 되살리지 않고 다시 받는다(네트워크 필요).
  - banker `config.json`: `telemetry: false`, `updateCheck: false`, `promptedStarV1: true`.
  - Codex `config.toml`: `check_for_update_on_startup = false`, `[analytics] enabled = false`, `[feedback] enabled = false`, `[otel]` 의 `exporter`, `trace_exporter`, `metrics_exporter` 를 `"none"`. 바꾸는 키의 줄만 고치고 주석과 다른 키는 그대로 둔다.
  - 끄지 않는 통신은 `on` 출력 끝 줄이 늘 알린다: 모델 API 호출, 자동 업데이트(`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` 은 자동 업데이트와 banker 업데이트까지 막아 넣지 않음), Codex 의 마켓플레이스 동기화, 웹 검색과 MCP, 사용자가 부르는 스킬의 통신.
  - 켜기 전 값은 `<파일>.never-public.json`, 처음 원래 바이트는 `<파일>.never-public.bak` 에 둔다. `off` 는 지금 값이 `on` 이 둔 값인 키만 되돌린다(원래 없던 키는 지움, `on` 뒤에 사용자가 바꾼 키는 그대로).
  - 모든 대상을 먼저 읽고, 하나라도 거부할 파일(깨진 JSON, 깨진 TOML, 링크인 `config.toml` 등)이면 아무것도 바꾸지 않는다. Codex 에서는 설정 폴더가 작업 폴더 밖이라 그 명령 하나만 승인을 요청한다.
- 새 스킬 `in-korean`: 답변 언어를 한국어로 고정하는 사용자 범위 훅을 켜고 끈다(인자가 없으면 `on`). 설정의 `language` 를 `korean` 으로 해도 영어로 답하는 모델을 막는다.
  - Claude Code `settings.json` 과 Codex `hooks.json` 의 `SessionStart`, `UserPromptSubmit` 맨 뒤에 `# banker:in-korean` 표지 훅 묶음을 하나씩 더한다. 훅은 node 를 띄우지 않고 고정 JSON 한 줄(`additionalContext`)을 찍는다.
  - Claude Code 는 `language` 가 없으면 `"korean"` 도 넣는다. `off` 는 그 훅과 넣은 `language` 만 뺀다.
  - Codex 는 다시 열 때 Hooks need review 창이나 `/hooks` 에서 신뢰해야 돈다. 플러그인 훅이 아니라 `banker-hooks-rev` 는 바뀌지 않는다.
- `banker uninstall` 이 `never-public` 으로 바꾼 값이나 `in-korean` 훅이 남아 있으면 한 줄로 알린다. 둘은 플러그인을 지워도 설정 파일에 남는다.

### Changed
- `humanizer`: 영문 패턴 목록으로 하던 윤문을 독립 좌석의 합의 루프로 바꿨다. 어색한 문장 때문에 생기는 AI 티만 고친다.
  - 작은 모델과 낮은 노력의 제안 좌석 3개 이상이 고칠 곳을 내고, 다른 투표 좌석 3개 이상의 과반(3표 중 2표)이 받아들인 수정만 적용한다. 새 합의가 0건인 회차까지 반복한다(기본 상한 5, `--max-rounds`). 좌석 수는 `--seats <N>`(3 이상).
  - 좌석: Claude Code 는 `sonnet`, `haiku` 에 노력 `medium`, `low`. Codex 는 `spawn_agent` 가 받는 luna 모델에 `medium`, `low`, `none`. Codex 의 좌석은 부모 모델 이름을 밝혀 `seats.json` 에 `"modelCheck": "none"` 을 쓴다.
  - 글의 언어를 판정해(`lang.mjs`) 그 언어 기준으로 본다. 한국어는 `criteria-ko.md`(번역투, 피동, 명사 나열 등), 영어는 `patterns-en.md`(blader/humanizer 의 영문 패턴 목록), 그 밖의 언어는 그 언어의 원어민 편집자 기준이다. 섞인 글은 문장마다 그 언어 기준이다.
  - 내용은 더하거나 빼지 않는다. 코드, 명령, URL, 경로, 숫자, 인용은 `consensus.mjs merge` 가 그것을 건드리는 제안을 버린다. 코드와 설정 파일은 받지 않는다.
  - 사본을 다듬고, 원본 파일에 쓸지는 끝에 묻는다.
- `presentation-graphic-gen`: 다듬기 루프의 `consensus.mjs`, `apply-fix.mjs` 가 `humanizer` 의 정본 사본이 됐다(`sync-adapter.js` 짝). Codex 좌석은 `seats.json` 에 `"modelCheck": "none"` 을 쓰고 `spawn_agent` 인자(luna 모델, `reasoning_effort`, `fork_turns: "none"`)를 적었다. 예전 판의 Codex 다듬기 루프는 좌석이 밝힌 부모 모델 이름 때문에 멈췄다.
- `refresh-readme`: `humanizer` 로 넘기는 기준과 마커 목록 자리를 새 humanizer 에 맞췄다.

### Removed
- 다른 플러그인 `humanize-korean@im-not-ai` 의 `humanize`, `humanize-redo`, `humanize-scan` 은 효과가 없어 banker 가 그 플러그인을 지운다(윤문은 `humanizer`). 플러그인에서 스킬만 골라 지울 수 없어 플러그인째 지운다. 마켓플레이스 등록은 그대로 둔다.
  - `banker setup --claude` 와 `update-banker` 가 user, local 범위 설치를 `claude plugin uninstall humanize-korean@im-not-ai --scope <범위>` 로 지운다. project 범위는 공유 설정이라 명령만 안내한다.
  - 자동 업데이트로 새 판을 받은 사용자에게는 Claude Code 의 SessionStart 훅(`hooks/retired-notify.mjs`)이 그 플러그인이 있을 때 한 번 지우는 명령을 알린다. 훅은 지우지 않는다. Codex 에는 그 세 스킬이 없어 해당이 없다.

### Fixed
- `transfer-string`: Python install manager(PyManager)가 관리자 정책 레지스트리 키로 자동 설치를 켜 두면 0.31.0 의 `PYTHON_MANAGER_AUTOMATIC_INSTALL=false` 를 이겨 Python 을 내려받아 설치하던 것. 이제 PyManager 의 실행 파일(`python`, `python3`, `py` 별칭)은 실행하지 않는다.
  - 대신 `pymanager list -f=exe -q`(내려받지 않음)와 `%LOCALAPPDATA%\Python\pythoncore-*` 의 설치된 런타임만 후보로 쓴다. 런타임이 없으면 아무것도 설치하지 않고 종료 9 다.
  - 두 번째 방어로 `PYTHON_MANAGER_CONFIG` 를 묶음 안의 `pymanager-no-install.json`(`automatic_install: false`)으로 준다.
  - Store 판 Python 별칭과 App Installer 스텁은 그대로 후보다. 스텁은 화면 세션에서도 창을 열지 않음을 확인했다.
- `transfer-string`: 한글 사용자 폴더의 Windows 에서 Python 을 찾지 못하고 종료 9 였던 것. probe 출력이 cp949 로 깨졌다. probe 에 `-X utf8` 을 준다.
- `transfer-string`: Windows 의 260자 넘는 경로(깊은 폴더, 뒤에 붙는 `.restored`)에 복원 파일을 쓰지 못하던 것. `\\?\`, `\\?\UNC\` 경로로 쓰고, 이름이 링크(끊어진 링크 포함)면 따라가지 않는다.
- `progress-mon`: 폴더를 본 뒤 쓰기 전에 그 폴더를 링크로 바꿔치면 자료 폴더 밖에 쓸 수 있던 틈. `static` 기본 자리(`snapshots/`), `static <파일>`, `export <파일>`, `adr.json.rejected-<시각>` 옮기기가 모두 같은 쓰기 함수를 지난다.
  - POSIX 는 그 폴더로 `chdir` 해 이름만으로 열고, 열기 전과 쓰기 전에 폴더 정체(dev, ino)와 실제 경로를 대조한다. Windows 는 열린 파일이 든 폴더를 옮길 수 없는 성질로 고정한 뒤 대조한다.
  - 어긋나면 내용을 쓰지 않고 `폴더가 바뀌어 쓰지 않음(링크 바꿔치기로 보임)` 으로 종료 1 이다.
  - Windows 네트워크 경로(SMB 공유, 매핑 드라이브)는 그 고정이 듣지 않아, 쓰기 전과 직후에 파일과 경로의 정체, 링크 수를 대조하고 어긋나면 0 바이트로 자른다. 파일 ID 를 주지 않는 서버는 실제 경로와 링크 수만 본다(SKILL.md 에 약한 보장으로 적음).
- `progress-mon`: Codex 샌드박스에서 `init` 이 승인 없이 돌아 git 제외 줄이 빠지고, 작업 폴더가 프로젝트의 하위 폴더면 자료 폴더 쓰기가 `EROFS` 로 막히던 것. SKILL.md 의 런타임 표가 `init` 은 처음부터, 작업 폴더 밖 쓰기는 그때 승인을 요청하게 한다. 막힌 쓰기 뒤에는 `알림: 쓰기가 막힘` 줄이 런타임별 안내(Codex 는 승인 요청과 `!` 명령, Claude Code 는 권한 확인)를 낸다.
- `progress-mon`: `init` 의 자료 폴더와 첫 파일 쓰기가 읽기 전용으로 막히면 예기치 못한 오류(종료 2)로 끝나던 것. 이제 `만들지 못함(<코드>)` 과 종료 1, 막힘 안내 줄이다.

### Notes
- 훅 코드: `hooks/retired-notify.mjs` 는 Claude Code 전용 훅(`hooks/hooks.json`)이라 Codex 플러그인 사용자에게 `/hooks` 신뢰를 다시 묻지 않는다. `banker-hooks-rev` 는 `cc0b4f7d4e17` 그대로다.
- 크기: git 추적 파일 합계는 639개, 약 29.3MB(29,349,492 바이트)다. 0.31.0 은 614개, 약 29.0MB 였다. npm 묶음은 448개 파일, 압축 18.3MB, 푼 크기 23.8MB 다.

## [0.31.0] - 2026-11-26

### Added
- `progress-mon`: `--static [<파일>]`. 서버를 띄워 계속 갱신하는 대신 요청 시각 기준 스냅샷을 오프라인 단일 HTML 로 만든다. 6탭이 모두 들어 있고, 자동 갱신, 서버 요청, 외부 자원이 없다. 윗부분 문구는 `스냅샷 <시각> 기준` 이다.
  - 기본 자리는 `<자료 폴더>/snapshots/progress-mon-<YYYYMMDD-HHmm>.html`(현지 시각)이다. 같은 분이면 덮어쓰지 않고 `-2`, `-3` 을 붙인 새 이름에 원자적으로 쓴다. `snapshots/` 는 없으면 만들고, 폴더가 아니거나 링크(끊어진 링크 포함)면 거부한다.
  - 서버는 띄우지도 끄지도 않는다. 떠 있으면 그대로 둔다. 코드를 다시 읽어 자료를 갱신하지 않고, git 기록과 세션 기록 같은 실시간 자료만 요청 시각에 새로 읽는다.
  - 자료 폴더가 없으면 `init` 절차로 자료를 쓴 뒤 스냅샷을 만든다. 이때 갱신 규칙은 등록하지 않는다(`init --memory later`, `state.json` 에 남김).
  - 그런 자료 폴더는 `status` 가 `갱신 규칙: 미등록(묻기)` 줄을 내고, 다음 인자 없는 호출이 한 번 묻는다. 거절하면 `config.json` 에 `ruleAsk: false` 를 적는다(`미등록(묻지 않음)`). 값이 참거짓이 아니면 `미등록(ruleAsk 값 오류)` 이고 묻지 않는다.
  - 하위 명령 `static [<file>] [--now <ISO>]`. 출력은 `스냅샷: <실제 절대 경로>`, `기준 시각: <시각>` 이다. 자료 폴더가 없으면 종료 1. Codex 는 작업 폴더 밖 `<파일>` 만 승인을 받는다.

### Changed
- `progress-mon`: `export <file>` 과 `static <file>` 은 있는 파일을 덮어쓰지 않는다. 예전 판의 `export` 는 덮어썼다.
  - 이름이 있으면 확장자 앞에 `-2`, `-3` 을 붙인 새 이름에 쓴다(999 까지, 넘으면 종료 1). 링크(끊어진 것 포함)를 따라가지 않고, 실제로 쓴 경로를 낸다.
  - 이름은 `.html` 이나 `.htm` 으로 끝나야 한다. 아니면 종료 1 이다. `items.json` 같은 자료 파일 이름을 실수로 준 것을 막는다.
  - `init` 정리 단계가 `adr.json` 을 `adr.json.rejected-<시각>` 으로 옮길 때도 번호는 999 까지다. 넘으면 원본을 그대로 두고 오류 줄을 낸다.
- `progress-mon`: `config.json` 의 `wbsAsk` 가 참거짓이 아니면(`"false"` 같은 문자열, `0`, `null`) `status` 의 `탭 자료:` 줄 끝이 `WBS 없음(wbsAsk 값 오류)` 이다. 인자 없는 호출은 WBS 단계를 다시 묻지 않고, 값을 `true` 나 `false`(따옴표 없음)로 고치거나 지우라고 알린다. `check` 의 FAIL 은 그대로다.
- `transfer-string`: 실행되거나 에이전트, 도구가 자동으로 읽는 복원 이름은 뒤에 `.restored` 를 붙여 쓴다(`setup.exe.restored`, `.npmrc.restored`). 대상은 점으로 시작하는 이름, 프로그램, 스크립트, 설치 패키지, 매크로 문서, 폴더에서 읽히는 이름이다.
  - 보고에 `원래 이름:` 줄과, 확인한 뒤 원래 이름으로 바꾸라는 안내가 붙는다. 이름은 사용자가 바꾼다. 모델은 복원 파일을 열거나 실행하거나 이름을 바꾸지 않는다.
  - `decompress` 의 새 옵션 `--keep-name` 은 원래 이름 그대로 쓰고 경고만 한다. 덮어쓰지 않는 번호 규칙은 그대로다(`setup.exe-1.restored`).
  - `TSTR_RESULT` 줄의 `file=` 앞에 `renamed=0|1` 이 붙는다.
  - 위험 이름을 더했다. 이름은 `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `AGENTS.override.md`, `GEMINI.md`, `autorun.inf`(대소문자 무시)다. 확장자는 `.psm1`, `.ps1xml`, `.mjs`, `.cjs`, `.ws`, `.wsh`, `.msp`, `.appx`, `.msix`, `.appxbundle`, `.msixbundle`, `.settingcontent-ms`, `.xlam`, `.dotm`, `.desktop` 이다.
  - 압축 문자열 형식은 그대로다. airgap-harness 의 transfer-string 과 서로 복원할 수 있다. 다만 위험 이름의 복원 파일 이름은 airgap-harness 와 다르다.
- `setup-omc-hud`: 래퍼가 더한 payload 경고 줄이 터미널 폭을 넘으면 나눈다.
  - 래퍼가 폭을 알 때(본줄 줄바꿈과 같은 조건) ` - ` 자리에서 두 줄로 나누고, 그래도 넘는 줄은 단어 사이에서 더 나눈다. 모든 줄이 같은 색이다.
  - 폭을 모르거나 넓은 터미널은 전과 같은 한 줄이다.
  - Codex 사본(`setup-omx-hud`)도 같이 바뀌었다.

### Fixed
- `transfer-string`: Windows 에서 Microsoft Store 판 Python 만 있는 PC 가 종료 9(`E_PYTHON`)로 끝나던 것. `WindowsApps` 의 `python3.exe` 는 App Execution Alias(재분석 지점)라 `stat` 이 접근 오류를 내서 후보에서 빠졌다.
  - 이제 일반 파일, 또는 Windows 에서 `stat` 이 접근 오류(EACCES, EPERM, UNKNOWN)이고 `lstat` 이 폴더가 아닌 파일이나 링크인 항목을 받는다. 끊어진 링크, 폴더로 stat 되는 junction 과 폴더 링크는 받지 않는다.
  - 후보는 PATH 의 모든 일치를 넣고 probe 가 고른다. 일반 파일(PATH 순서, 그다음 설치 폴더)이 먼저이고 실행 별칭은 맨 뒤다. 진짜 설치본이 있으면 별칭은 실행하지 않는다. App Installer 스텁은 probe 가 9009 로 끝나 버려진다.
- `transfer-string`: Python install manager(PyManager)의 `python`, `python3`, `py` 별칭이 런타임이 없을 때 Python 을 내려받아 설치하던 것. probe 와 스크립트 실행 모두 `PYTHON_MANAGER_AUTOMATIC_INSTALL=false` 를 준다(대소문자만 다른 같은 키는 먼저 지움). 런타임이 없으면 바로 끝나고 아무것도 설치하지 않는다.
- `transfer-string`: `compress-string`, `decompress-string` 이 실행 중 예외를 설치 손상(`E_INSTALL`, 종료 9)으로 보고하던 것. 실행기를 불러오지 못하거나 `run` 이 없을 때만 `E_INSTALL` 종료 9 다. 불러온 뒤 `run()` 의 예외는 `[transfer-string] 오류: 내부 오류 (...)` 와 `E_INTERNAL` 종료 4 다.

### Notes
- 훅 코드는 바뀌지 않아 Codex 플러그인 사용자에게 `/hooks` 신뢰를 다시 묻지 않는다. `banker-hooks-rev` 는 `cc0b4f7d4e17` 그대로다.
- 크기: git 추적 파일 합계는 614개, 약 29.0MB(28,964,801 바이트)다. 0.30.0 은 613개, 약 28.9MB 였다. npm 묶음은 430개 파일, 압축 18.3MB, 푼 크기 23.5MB 다.

## [0.30.0] - 2026-11-25

### Added
- 새 스킬 `transfer-string`: 긴 글(또는 아무 파일)을 짧은 한 줄 문자열로 압축하고, 그 문자열을 원래 글로 복원한다. 메신저나 입력 칸처럼 글자 수가 제한된 통로로 글을 옮길 때 쓴다.
  - 네 압축 방식(무압축, deflate, bzip2, LZMA2)을 모두 해 보고 가장 짧은 것을 Base64(기본) 또는 한글 음절(`--hangul`, 한 글자에 13비트)로 적는다. 결과는 메모장으로 열리는 `.b64`, `.hangul` 파일과 클립보드에 둔다.
  - 복원은 문자열을 내용으로 찾는다(앞뒤 글, 공백, 줄바꿈, BOM 무시). crc32, 원본 길이, sha256 이 맞을 때만 원래 이름으로 쓰고, 있는 파일을 덮어쓰지 않는다(`-1`, `-2`).
  - airgap-harness 의 transfer-string 과 문자열 형식이 같다. 한쪽에서 만든 문자열을 다른 쪽에서 풀 수 있다(양방향 확인).
  - 모델은 문자열을 답변에 적거나 명령줄에 넣지 않는다. 문자열은 파일이나 클립보드로만 오가 토큰을 쓰지 않는다.
  - Python 3.7 이상의 표준 라이브러리만 쓰고 네트워크를 쓰지 않는다. Node 실행기(`transfer-string.mjs`)가 PATH 의 절대 폴더와 설치 폴더에서 Python 을 찾아 `-I` 로 실행한다. `TRANSFER_STRING_PYTHON` 은 절대경로만 받는다.
  - 클립보드: Windows 는 System32 의 Windows PowerShell, macOS 는 `pbcopy`, `pbpaste`, Linux 는 `wl-copy`, `xclip`, `xsel` 차례. 없으면 복사를 건너뛰고 알린다.
  - 복원 파일에 인터넷에서 받은 파일 표시(Windows `Zone.Identifier`, macOS `com.apple.quarantine`)를 붙인다. 복원 이름의 폴더 부분, 숨은 문자, Windows 장치 이름은 정화하고, 실행되거나 자동으로 읽힐 수 있는 이름은 경고한다.
  - 종료 코드: 1 문자열 없음, 손상, 잘림. 2 사용법과 입력. 3 쓰기. 4 내부 오류(`E_INTERNAL`, `E_SIGNAL`). 9 Python 없음(`E_PYTHON`), 설치 손상(`E_INSTALL`).
- npm 터미널 명령 `compress-string`, `decompress-string`(`package.json` 의 `bin`). `transfer-string` 스킬과 같은 실행기를 부른다. Linux 의 `compress` 명령과 겹치지 않게 `-string` 을 붙였다.
- `progress-mon`: WBS 탭. ADR 뒤 여섯째 탭이다(주소 `?tab=wbs`, `export` 파일의 `#wbs`).
  - 자료는 자료 폴더(Claude Code `.omc/progress-mon/`, Codex `.omx/progress-mon/`)의 `wbs.json` 이고 `wbs-gen` 의 계획 파일과 같은 형식이다. 같은 파일을 `wbs-gen` 에 넘기면 같은 격자의 XLSX 와 HTML 이 나온다.
  - 날짜, 검사, 격자는 `wbs-gen` 의 `wg-dates.mjs`, `wg-plan.mjs`, `wg-html.mjs` 를 같은 바이트로 복사해 쓴다(`sync-adapter.js` 짝).
  - `status` 에 `WBS 있음|없음|깨짐`, `check` 에 `FAIL wbs.json <경로>` 와 WARN, 밀도 줄에 wbs. 프로젝트 메모리의 규칙 줄에 WBS 안내를 넣는다(ADR 판 줄은 제자리에서 바꿈). 기존 프로젝트에도 WBS 단계를 묻는다.
  - `config.json` 의 `wbsAsk: false` 면 WBS 단계를 다시 묻지 않는다(`status` 는 `WBS 없음(묻지 않음)`).
  - 에이전트는 날짜를 지어내지 않는다. 계획, 기록, 커밋에서 옮기고 현지 시간대로 환산한다. 날짜 근거가 하나도 없으면 `wbs.json` 을 쓰지 않고 `wbsAsk: false` 를 적는다.
  - 영업일 단위에서 실제 날짜가 주말이나 공휴일이면 그 작업이 걸친 영업일로 적고 실제 날짜를 `notes` 의 `[가정·변경]` 에 적는다. 그 FAIL 은 안내를 붙이고, 정리 단계가 `wbs.json` 을 지우지 않는다.
- `wbs-gen`: 기간이 2일 이내(달력 날짜 2일 이하)면 시간 단위로 그린다. HTML 과 XLSX 모두.
  - 기간의 모든 시간이 열이다(주말, 공휴일, 밤 포함, 최대 48열). 둘째 머리글은 주 대신 날짜다. 공휴일은 쓰지 않고 계획에 있으면 경고만 낸다.
  - 날짜 칸은 시각을 붙여도 된다(`YYYY-MM-DDTHH:MM`, `YYYY-MM-DD HH:MM`, `M/D HH:MM`, `24:00`). 시작은 그 시간으로 내리고 끝은 다음 시간으로 올린다. 날짜만 쓴 시작은 00:00, 끝은 24:00 이다.
  - 시각은 프로젝트 현지 시간대의 벽시계 값이다. `Z` 나 시차가 붙은 기록은 현지로 환산해 적는다(예: KST 에서 `2026-11-25T01:00:00Z` 는 `2026-11-25 10:00`). 시간대나 초가 붙은 값은 까닭을 붙인 오류다.
  - 영업일 단위는 시각을 버린다. 영업일 단위의 XLSX 바이트는 전과 같다.

### Changed
- `progress-mon`: favicon 을 체크리스트(3줄 중 2줄 체크) 모양으로 바꿨다. 예전 막대 3개는 신호 세기나 데이터 통신처럼 보였다.
- `wbs-gen`: HTML 의 CSS 를 `.wbsg` 아래로만 걸고 조각 렌더를 내보낸다(`progress-mon` 이 같은 격자를 넣으려고). 제약 마름모의 점선 테두리 클래스는 `.dot` 에서 `.cdot` 으로 바뀌었다.
- `setup-omc-hud`: 래퍼가 OMC 5.8.x 의 payload 경고 줄(`[!] payload est ~N MB / 32 MB`)을 PL 기준 경고로 바꾼다. OMC 의 줄은 세션 기록 파일의 바이트(줄 메타데이터, 도구 결과 원본 사본, 훅 기록)를 세어 실제 요청의 2.5~3배로 나온다.
  - `PL:` 이 있으면 OMC 의 줄을 빼고, PL 이 32 MiB 의 70% 이상이면 같은 자리에 노랑 `[!] payload ~N MB / 32 MB - consider /compact soon`, 85% 이상이면 분홍 `[!!] ... compact may fail; consider new session` 을 낸다. 경계는 PL 색과 같다.
  - OMC 가 그 줄을 내지 않았으면 PL 기준 경고는 상세 줄 맨 끝에 붙는다. `PL:` 이 없으면(payload-mon 꺼짐, 기록을 읽지 못함) OMC 의 줄을 그대로 둔다.
  - Codex 사본(`setup-omx-hud`)도 같이 바뀌었다.

### Notes
- 훅 코드는 바뀌지 않아 Codex 플러그인 사용자에게 `/hooks` 신뢰를 다시 묻지 않는다. `banker-hooks-rev` 는 `cc0b4f7d4e17` 그대로다.
- 크기: git 추적 파일 합계는 613개, 약 28.9MB(28,884,577 바이트)다. 0.29.1 은 598개, 약 28.7MB 였다. npm 묶음은 430개 파일, 압축 18.3MB, 푼 크기 23.5MB 다.

## [0.29.1] - 2026-11-20

### Fixed
- `presentation-graphic-gen`: `pptx.mjs com --anim` 이 PowerPoint 2019 에서 슬라이드 쇼가 돌아도 `com-show` 를 SKIP 으로 보고하던 것. PowerPoint 2019 의 COM 에는 `SlideShowWindow.HWND` 가 없다.
  - 쇼 창은 `screenClass` 창을 찾고, `PrintWindow` 로 그 창만 찍는다. 쇼 위에 다른 창이 있어도 그 창은 찍히지 않는다.
  - 클릭은 `GotoClick` 대신 `View.Next` 로 한다.
- `presentation-graphic-gen`: PowerPoint 2019 슬라이드 쇼 실측 결과를 `references/pptx.md`, `references/traps.md` 에 적었다. 0.29.0 에서 아직 확인하지 못한 것으로 둔 항목이다.
  - `GetClickCount`, `FirstAnimationIsAutomatic` 은 파일대로 나온다.
  - `View.Next` 뒤 캡처는 16/16 단계 모두 HTML `stills/` 의 자기 단계와 가장 가깝다. 48 넘게 다른 화소는 최대 1.67% 다.
  - 재생 중 클릭은 PowerPoint 고유 동작이다. 진행 중인 효과를 끝 상태로 보내고 같은 클릭에 다음 묶음까지 시작한다. HTML 은 끝 상태로 마치기만 한다. 편집 PPTX 는 `nextAc="seek"` 를 그대로 쓴다.
  - `GotoClick(k)` 는 클릭 번호만 바꾸고 화면은 클릭 0 에 남을 수 있다. 그래서 `com --anim` 은 `View.Next` 로 캡처한다.
  - 방법: SYSTEM 예약 작업으로 `tscon <세션> /dest:console` 을 실행해 세션을 콘솔에 연결한 뒤 쟀다.
- `omc-patch`: OMC 5.8.x 의 hooks.json 실행 꼴(`"command": "node"`, `"args": [".../<이름>.mjs"]`)에서 `--check` 가 PostToolUse 훅 이름을 `?` 로 보이던 것. `command` 와 `args` 를 이어 이름을 찾는다. 표시만 바뀌고 판정과 제거는 전과 같다.

### Notes
- 호환 확인. 코드 변경은 없다.
  - OMC 5.8.6: 이 PC 와 테스트박스 3대에서 빌드한 판으로 위키 형식 대조, `omc-patch` 의 진단, 적용, 검증, 되돌리기, 훅 실행 비교, `setup-omc-hud` 가 모두 통과했다.
  - OMX 0.22.11: 위키 형식 대조(`gen-omx-wiki-golden.mjs --check`)가 통과했다.
  - 새 Claude Code 세션(`claude -p`)과 새 `codex exec` 세션에서 banker, OMC, OMX 훅이 오류나 시간 초과 없이 끝났다.
  - 테스트박스의 Codex banker 훅 최대 시간: macOS 0.13초, Windows PowerShell 5.1 1.01초, pwsh 7 1.20초, Rocky Linux 8 0.27초. 제한 10초 안이다.
- 훅 코드는 바뀌지 않아 Codex 플러그인 사용자에게 `/hooks` 신뢰를 다시 묻지 않는다. `banker-hooks-rev` 는 `cc0b4f7d4e17` 그대로다.
- 크기: git 추적 파일 합계는 598개, 약 28.7MB 로 0.29.0 과 같다. npm 묶음은 압축 18.2MB, 푼 크기 23.3MB 다.
- 실측: 테스트박스 3대에서 5a1026c 를 시험했다(통과/실패). macOS 3334/0, Windows 3329/0, Rocky Linux 8 3334/0. pwsh 7 의 훅 명령 시험은 21/0 이다.

## [0.29.0] - 2026-11-19

### Added
- 새 스킬 `presentation-graphic-gen`: 사용자의 화면/말 대본 초안으로 키 한 번에 한 단계씩 움직이는 모션 그래픽 발표 자료를 만든다. 단일 HTML(검토용, 발표용)과, 고르면 PPTX 두 벌(단계별 자동 재생 영상, 편집용 도형). 브라우저 내장 Web Animations API 엔진, 게이트 10개, 한국어 다듬기 합의 루프. 글꼴(서브셋 HarfBuzz WASM), H.264 인코더(WASM), PptxGenJS 를 스킬에 넣어 실행할 때 내려받지 않는다.
  - 편집용 PPTX 는 섹션마다 슬라이드 하나, 단계마다 클릭 하나다. 발표용 HTML 의 움직임을 재어 PowerPoint 고유 애니메이션(Fade, Wipe, 이동, 크기, 회전, 투명도 키프레임)으로 옮긴다. 옮기지 못한 움직임은 근사나 불가로 보고 줄에 적는다.
  - PowerPoint 2019(16.0 build 10353) 실측 규칙을 따른다. 글 도형에 빌드 목록(`p:bldP`)을 쓰지 않고, Fade 와 Wipe 필터에 `fill="hold"` 를 쓰지 않는다. 두 가지 모두 PowerPoint 가 같은 도형의 뒤 효과를 말없이 버리게 했다.
  - 편집 덱 게이트: `anim-xml`, `anim-steps`, `anim-targets`, `anim-match`, `anim-render`, `text-fit`, `anim-powerpoint`(늘 SKIP, 요약은 `PASS with SKIP`). 슬라이드 XML 만 읽는 독립 시뮬레이터(`pptx-anim-sim.mjs`)가 단계마다 페이지와 위치, 투명도, 픽셀을 비교한다.
  - 아직 확인하지 못한 것: 슬라이드 쇼 재생 중 클릭(`nextAc` seek), `GotoClick`, `GetClickCount`. 화면이 연결된 세션이 필요하다.
  - 묶은 파일(Noto 글꼴, `harfbuzz-subset.wasm`, h264-mp4-encoder, PptxGenJS 번들)은 brotli 로 묶어 두고, 실행할 때 메모리에서 푼 뒤 원본 sha256 과 대조한다. 다르거나, 풀리지 않거나, 16 MiB 를 넘게 풀리면 작업 전에 종료 3. vendor 는 8,915,591 바이트에서 6,303,809 바이트로 줄었다.
  - 서드파티: Noto Sans 2.015, Noto Sans KR 2.04(SIL OFL 1.1), harfbuzzjs 1.6.4 의 `harfbuzz-subset.wasm`(MIT, HarfBuzz "Old MIT"), h264-mp4-encoder 1.0.12(MIT, 안의 minih264 는 CC0, libmp4v2 는 MPL 1.1), PptxGenJS 4.0.1(MIT). libmp4v2 소스는 `video-gen` 과 같은 `third_party/libmp4v2-d49b4466.tar.gz` 다.
  - 넣은 뒤 검토로 고친 것: Windows Chrome 에서 영상 연속성 게이트가 가끔 FAIL 하던 것(끝 프레임은 `requestVideoFrameCallback` 이 알린 때만 잡고, 알림이 없으면 5번까지 다시 재생), snap Chromium 의 프로필 폴더(늘 `~/snap/chromium/common`), 긴 단계 영상의 비교가 CDP 명령 30초 제한에 먼저 걸리던 것, DevTools 포트 대신 파이프, 한글과 띄어쓰기 대본 이름, macOS 의 동작 줄이기 설정.
- `append_wiki`: OMC 없이 쓰는 위키 대체 `wiki.mjs`. OMC 5.8.4 의 위키 도구 7개를 node 내장 모듈로 다시 구현했다(같은 `.omc/wiki` 저장 위치, 형식, 병합, 잠금). MCP 스키마가 오지 않거나 연결이 끊기면 `append_wiki`, `compact-wiki`, `summary-wiki` 가 이것으로 쓴다.
  - Codex 에서 omx 가 없으면 `wiki.mjs --profile=omx` 를 쓴다. OMX 0.20.2 와 같은 형식(`omx_wiki/`, 한글이 남는 슬러그)이다.
  - 릴리스마다 OMC 와 OMX 의 위키 형식을 대조한다(`gen-omc-wiki-golden.mjs --check`, `gen-omx-wiki-golden.mjs --check`, `RELEASING.md` 7번). 사용법 오류는 종료 3.
- `omc-patch`: DRM 대응 패치. 동의하면 OMC ralph 의 진행 기록을 `progress.txt` 대신 `progress.md` 로 쓴다. 세 파일(`dist/hooks/ralph/progress.js`, `bridge/cli.cjs`, `skills/ralph/SKILL.md`)을 함께 바꾸거나 하나도 바꾸지 않는다. 되돌리기도 판 단위로 묶는다. `anti-drm` 이 `.txt` 를 막으면 안내한다. Codex 는 해당 없음(banker `ralph` 는 `ralph.md`).
- `theme-selection`: 명령 없이 부르면 선택지로 테마를 고른다. 첫 질문은 분위기 무리 넷(밝은 미니멀, 회색 모노톤, 따뜻한 강조색, 차가운 강조색), 둘째 질문은 그 무리의 테마다.
  - 설명(바탕 밝기, 강조색 이름, 본문 대비)과 색 미리보기는 손으로 쓴 글 없이 색 값에서 계산한다. `list --json` 이 그 재료를 낸다.
  - Codex 는 `request_user_input` 으로 묻고, 없으면 번호 붙인 평문으로 묻는다. 명령을 준 호출은 전과 같다.

### Fixed
- UTF-8 이 아닌 입력(cp949, DRM 이 암호화한 파일)을 U+FFFD 로 바꿔 산출물에 쓰고 종료 0 이던 것. 입력을 엄격한 UTF-8 로 읽고 앞의 BOM 은 뗀다. 아니면 파일 이름과 까닭 한 줄로 사용 오류다.
  - 대상: `wide-pptx`, `wbs-gen`, `video-gen`, `vertical-pptx`, `presentation-graphic-gen`, `3d-intro-build`(curate), `motion-graphic-make`, `ultra-chain`(chain-report), `append_wiki`(`--input-file`)
  - `obsidizer` 는 cp949 페이지를 제자리 덮어써 원래 바이트를 잃었다. 이제 그 페이지를 쓰지 않고 경고와 함께 건너뛴다.
- 링크로 닿은 경로에서 CLI 가 아무것도 하지 않고 종료 0 하던 것. 실행 판정을 실제 경로끼리 비교하고, `realpath` 가 실패하면 `resolve` 비교로 한다. 대상은 스킬 20여 개와 훅 4개의 명령 파일, 그 Codex 사본이다.
- Windows 에서 이름만 준 프로그램을 지금 폴더(사용자 프로젝트)에서 먼저 찾던 것. System32 의 전체 경로로 부르거나, PATH 에서만 찾거나, 홈 폴더와 스크립트 폴더에서 실행한다.
  - 대상: `make-evidence`(powershell.exe), `init-dir`(powershell.exe, taskkill.exe, node), `vertical-pptx`(fc-match), `build-testbox`(runProc), Codex `progress` 의 `--pane`(tmux), `append_wiki` 와 `setup-omc-hud`(git)
- `init-dir`: Windows 에서 동시에 띄운 start 가 잠금 대기 한도를 넘겨 종료 1 하던 것. 기다림은 잠금을 쥔 start 하나 기준으로 센다. `.cmd` 다섯 개는 PATH 에 따옴표 친 항목(`"C:\Program Files\nodejs"`)만 있어도 node 를 찾는다. `build-testbox` 의 `which()` 도 같다.
- `append_wiki`: Windows 장치 이름 슬러그(`con.md`, `nul.md`, `com1.md`)의 페이지는 새로 만들지 않는다. Windows 가 아닌 OS 에서는 이미 있는 그 페이지를 읽고, 갱신하고, 지울 수 있다. omx 프로필의 obsidize 가 한글 슬러그 페이지를 건너뛰던 것. Windows 에서 동시 쓰기의 rename 이 EPERM 으로 실패하던 것(약 1초까지 다시 시도).
- `obsidizer`: YAML 배열과 따옴표 값을 OMC 5.8.4 처럼 읽는다. 따옴표 안 쉼표가 든 `sources` 가 갈라지거나 작은따옴표 값이 바뀌던 것. OMC 위키 도구가 없으면 lint 대조는 `wiki.mjs` 로 한다.
- `setup-omc-hud`: DRM 이 OMC 로더 템플릿(`.txt`)을 암호화했으면 복사하지 않는다. OMC 마켓플레이스 복제본의 git 에서 설치 커밋의 같은 파일을 읽고, 없으면 기존 로더를 두거나 쓰기 전에 멈춘다(종료 1, 바뀐 것 없음).
- `remains`: `boxes.mjs` 가 Windows 장치 이름인 박스 이름을 거부한다. `--cmd` 결과 요약이 Node 23 이상의 기본 spec 형식도 읽는다.
- `/banker:front-qa`: 체크포인트의 진행 기록 위치를 런타임과 패치별로 적었다(OMC ralph 의 `.omc/progress.txt`, DRM 대응 패치 뒤 `.omc/progress.md`, Codex banker `ralph` 의 `ralph.md`).
- 훅 코드가 바뀌어 Codex 가 banker 훅의 신뢰를 한 번 다시 묻는다(`/hooks`). `banker-hooks-rev` 는 `c828964dc68e` 에서 `cc0b4f7d4e17` 로 바뀌었다.
- 크기와 훅 시간: Codex 0.169.0 은 훅을 돌릴 때마다 그 훅의 시간 제한 안에서 플러그인 폴더 전체를 해시한다.
  - 0.29.0 의 git 추적 파일 합계는 598개, 약 28.7MB 다. 0.28.1 은 511개, 약 20.9MB 였다. Codex 는 git 마켓플레이스의 체크아웃을 해시하므로 이 값을 쓴다. npm 묶음은 시험 파일과 `third_party/` 를 빼서 압축 18.2MB, 푼 크기 23.3MB 다.
  - Windows 테스트박스(Windows PowerShell 5.1) 14회 중앙값: 폴더 해시 0.26초에서 0.31초, 세션 시작 훅 0.30초에서 0.29초, 턴 끝 Stop 훅 0.31초에서 0.30초. 처음 한 번은 두 판 모두 약 2초까지 걸렸다. 제한 10초 안이다.

## [0.28.1] - 2026-11-15

### Fixed
- Codex 플러그인 훅이 느린 Windows PC 에서 시간 제한을 넘기던 일(사용자 제보: 답변 끝마다 `hook timed out after 5s` 두 번, 10초로 늘려도 같음).
  - 원인: Codex 0.169.0 은 플러그인 훅을 돌릴 때마다 그 훅의 시간 제한 안에서 플러그인 폴더 전체의 해시를 먼저 구한다. 0.28.0 에서 폴더가 커졌고, Windows 명령은 PowerShell 경로 검사와 두 번째 node 실행에 시간을 썼다.
  - 훅 시간 제한을 10초로 올렸다. Codex 플러그인과 npm 길(`banker setup --codex`) 모두. npm 길은 사용자가 손으로 더 늘린 값을 그대로 둔다.
  - Codex 플러그인의 Stop 훅 두 개(ralph 계속, 사용량 카운팅)를 `hooks/stop-codex.mjs` 하나로 합쳤다. 턴 끝마다 해시와 셸, node 를 한 번만 치른다. ralph 판정을 먼저 낸다. 끄는 환경 변수는 전과 같다.
  - Windows 명령을 줄였다. PowerShell 은 node 와 플러그인 폴더만 실제 경로(링크, junction, subst, 8.3 이름)로 검사한다. node 는 플러그인 폴더에서 .NET 으로 시작하고, `hooks/codex-hook.cjs` 가 경로를 다시 확인하고 PATH 를 정리한 뒤 같은 node 에서 훅을 실행한다. Windows PowerShell 5.1 의 `&` 는 명령이 약 2,040자를 넘으면 프로세스 시작이 약 0.25초 늦어진다(테스트박스 실측). `subst.exe` 는 시스템 드라이브 밖의 경로가 있을 때만 실행한다.
  - 세션 시작 훅은 `codex --version` 결과를 하루 동안 다시 묻지 않는다(알릴 필요가 없는 판일 때만).
  - 테스트박스(Windows 10, PowerShell 5.1) 중앙값: 세션 시작 0.38초에서 0.28초, 턴 끝 Stop 0.74초(훅 두 개)에서 0.29초.
  - 훅 코드가 바뀌어 Codex 가 banker 훅의 신뢰를 한 번 다시 묻는다(`/hooks`).
- `video-gen`: CanvasKit WASM 과 글꼴 네 개를 brotli 로 묶어 두고 실행할 때 메모리에서 푼 뒤 원본 sha256 과 대조한다. 다르면 렌더하지 않는다. 저장소 크기는 30.3MB 에서 20.9MB 로 줄었다(Codex 가 훅마다 해시하는 플러그인 폴더도 같이 줄어듦).

## [0.28.0] - 2026-11-10

### Added
- 새 스킬 `wide-pptx`: 발표용 16:9 슬라이드를 한 JSON 덱에서 PPTX 와 단일 HTML 덱으로 같은 배치로 만든다.
  - 슬라이드 종류 9개(표지, 구역, 글머리, 2단, 표, 차트, 그림, 인용, 끝)와 발표자 노트. `example`, `check`(넘침 어림 경고), `build` 명령.
  - PptxGenJS 4.0.1 번들을 스킬에 넣고(sha256 고정, 라이선스 동봉) Node `vm` 의 별도 컨텍스트에서 불러 쓴다. 호스트의 내장 객체를 바꾸지 않는다.
  - 글꼴은 한글 Noto Sans KR, 그 밖 Noto Sans. 테마, 차트, 표의 글꼴과 언어(ko-KR)를 쓴 뒤에 고친다.
  - HTML 덱은 자체 스크립트와 SVG 차트로 동작하고 16:9 로 인쇄된다. 설치와 내려받기가 없다.
- 새 스킬 `wbs-gen`: WBS 를 간트 차트 XLSX 와 같은 격자의 단일 HTML 표로 만든다.
  - XLSX 는 순수 Node 로 직접 쓴다(자체 ZIP, CRC-32). 막대는 셀 채움, 틀 고정, 인쇄 제목, A3 가로 한 장 너비. 셀 안의 한글과 라틴 글자는 서식 조각으로 글꼴을 나눈다.
  - 영업일과 주차를 계산한다. 공휴일은 온라인이면 Google 공개 캘린더(대한민국)에서 `공휴일` 만 읽어 사용자가 확인하고, 닿지 못하면 종료 코드 3 으로 끝나 사용자가 `월/일, 월/일` 로 입력한다.
  - 기간은 5년까지, 두 해에 걸치는 `월/일` 은 오류로 묻는다. 출력은 모두 만든 뒤 쓰고, `--force` 없이 덮어쓰지 않는다.
- 새 스킬 `video-gen`: 만들 수 있는 영상 목록을 보이고 고르게 한 뒤, 빠진 내용은 인터뷰로 받아 MP4 를 만든다.
  - 내장 종류 9개(제목, 키네틱 타이포, 글머리, 차트, 카운터, 이름 자막, 인용, 사진, 크레디트)와 장면 전환 4개(cut, fade, wipe, stripes). `wide-pptx` 덱을 장면으로 바꾸고, 정지 화면으로 미리 확인한다.
  - 렌더 엔진을 스킬에 넣었다. Skia CanvasKit 0.42.0(WASM)이 프레임을 그리고 h264-mp4-encoder 1.0.12(WASM)가 MP4 를 쓴다. Chrome, ffmpeg, 네이티브 모듈, 설치, 내려받기 없이 모든 OS 에서 같게 렌더한다.
  - 글꼴은 Noto Sans 와 Noto Sans KR 을 넣었고, 글자마다 맞는 글꼴을 고른다. 프레임은 시간만의 함수라 정지 화면과 영상 프레임이 같다. 짧은 장면도 끝 프레임에 모든 내용이 보인다.
  - 동작 도우미 일부는 aimotion(MIT)에서 옮겼다. libmp4v2(MPL 1.1)의 소스 묶음은 GitHub 저장소 `third_party/` 에 둔다(npm 묶음에는 없음).
  - 다른 종류는 `motion-graphic-make`, `3d-intro-build`, `motion-sites` 로 넘긴다.

### Fixed
- README: Codex 훅 신뢰 안내에 신뢰해야 도는 훅으로 banker `ralph` 계속(Stop 훅)을 더했다.

## [0.27.0] - 2026-11-06

### Added
- Codex 전용 새 스킬 `ralph`(npm 길 `$banker-ralph`, 플러그인 길 `$banker:ralph`): oh-my-codex 0.21 이 `$ralph` 를 없애(`$ultragoal` 을 가리키는 스텁) banker 스킬이 Codex 에서 구현 단계를 부르지 못하던 것을 대신한다. OMX 없이 동작한다.
  - 반복마다 구현, 슬롭 점검, 게이트 실행, 새 맥락 검토자 판정을 차례로 한다. 게이트는 ralph-qa 의 실행기(`gate-evidence.mjs`, 바이트 동일 사본)가 돌린다.
  - 끝남은 `scripts/ralph-state.mjs done` 만 정한다. 게이트 기록, 검토자 APPROVE, 슬롭 점검이 모두 지금 작업 트리 지문과 맞아야 한다. 같은 트리에 받은 REJECT 는 다음 반복에서도 남는다. 판정은 검토자가 본 지문으로만 기록한다.
  - 시작 전부터 있던 실패(기준선)는 그대로 두면 끝나지 않는다. 이 작업과 상관없는 실패만 `accept-baseline` 으로 까닭을 적고, 그 뒤에 받은 APPROVE 로만 끝낸다. 반복 0 은 깨끗한 시작 트리에서 돈 것만 기준선이 된다.
  - 기록은 저장소 밖 게이트 폴더에 두고 잠금 안에서 바꾼다. 저장소 안에 추적하지 않는 파일을 만들지 않는다.
- Codex Stop 훅 `ralph-continue-codex`: Claude Code 의 OMC ralph 처럼, 실행을 시작한 세션이 그 실행을 `done` 이나 `stop` 으로 끝내기 전에는 턴을 이어 간다. Codex goal 설정이 없어도 된다.
  - 하위 에이전트와 다른 세션은 막지 않는다. 기록 변화 없이 다섯 번 막은 뒤, 또는 한 실행에서 모두 100번 막은 뒤에는 놓아준다.
  - 새 세션에서 이어 갈 때는 `adopt` 로 옮긴다. `BANKER_NO_RALPH_CONTINUE` 로 끈다.
  - npm 길(`banker setup --codex`)과 Codex 플러그인(`codex/hooks.json` 의 Stop 두 번째 묶음) 모두에 들어간다. 훅 코드가 바뀌어 Codex 가 banker 훅의 신뢰를 한 번 다시 묻는다.

### Changed
- `all-in-one`, `ultra-init`, `ultra-chain`, `visual-ralph`, `/banker:front-qa`: Codex 에서 구현 단계를 OMX `$ralph` 대신 banker `ralph` 로 부른다. Codex 의 `$ralplan` 에는 계획만 쓰고 멈추라고 넘긴다. OMX 0.21 의 ralplan 은 끝에 스스로 `$ultragoal` 로 넘어가기 때문이다. Claude Code 쪽은 바뀌지 않는다.
- `ralph-qa`, `ultraqa`: 공유 실행기 `gate-evidence.mjs`, `run-folder.mjs` 의 머리 주석에 Codex ralph 사본을 적는다(동작 변경 없음).

## [0.26.1] - 2026-11-05

### Changed
- `make-evidence`: 검토 6회와 시험용 서비스에서 세 번 실제로 돌려 본 결과를 반영해 다시 만든다. 절차 글만으로는 거짓 증거를 막지 못하는 자리를 Node 도우미 `scripts/evidence.mjs` 로 기계화한다(의존성 없음, 네트워크 없음).
  - `run`: 명령을 로그로 남긴다. 다시 돌릴 수 있게 인용한 명령 줄, HEAD, 종료 코드를 남기고 그 코드를 그대로 돌려준다. 입력은 닫고, 시간 제한에 걸리면 프로세스 트리를 끝낸다. 출력을 쥔 채 떨어져 나간 자손은 기다리지 않는다. 흔한 비밀값 꼴은 가린다. 시험 통과 수(node --test, pytest, jest)를 METRIC 줄로 찍는다.
  - `check`: 문서의 `` `이름=값` `` 을 그 줄이 가리킨 로그의 `METRIC 이름=값` 줄과 정확히 대조한다. `run` 이 만든 로그만 받고, 상수를 찍는 명령의 로그는 거부한다. 그 밖의 손 숫자는 경고하고, 오류나 경고가 있으면 종료 1. `count` 는 trace 표의 상태 칸을 머리 줄로 찾아 센다.
  - `room`, `collect`: 판정기 작성자(새 맥락 하위 에이전트)에게 저장소 밖 임시 폴더를 주고 요구 문서와 담당자 사실만 넣는다. 방에 다른 파일이 생겼거나 입력이 바뀌었으면 가져오지 않는다.
  - `worktree`, `bug`: 버그 셋을 HEAD 의 별도 작업 트리에서만 넣고, 끝나면 작업 트리를 지운다. 사용자 작업 트리와 링크한 의존 폴더가 그대로인지 확인한다. 판정기의 ERROR 줄, 기준선과 다른 사례, 기준선에 PASS 가 없는 종류, 원래 트리를 가리키는 링크는 `caught` 가 아니라 `undecidable` 이다. 빌드 결과 폴더는 링크하지 않는다.
  - `precheck`: 스테이징된 변경, 커밋하지 않은 변경, 이 컴퓨터 밖 DB 와 서비스 주소를 찾는다. 설정 파일은 네 단계 아래까지 보고, 환경 변수는 저장소가 부르는 것과 프레임워크와 DB 라이브러리가 스스로 읽는 이름을 본다. 비로컬이면 구현을 띄우기 전에 묻는다.
  - `commit`: 증거 경로만 커밋한다. `.env`, 큰 파일, 비밀값 꼴이 남은 파일은 거부하고, 커밋 훅은 우회하지 않는다.
- `make-evidence`: `--oracle-only` 로 구현 전에 판정기를 먼저 커밋한다. 구현 뒤에 쓴 판정기는 `verify.md` 첫 줄에 `요구 미충족` 으로 적는다. 구현 코드를 찾지 못하면 판정기만 쓰고 멈출지 묻는다. 요구 미충족이면 다음 프로젝트에서 할 일을 알린다.
- `make-evidence`: 구현을 고치지 않고, 설치하거나 내려받지 않고, 운영 서버와 운영 DB 에 보내지 않는다는 원칙을 명시한다. 판정 실행의 DB 는 일회용이어야 한다.

## [0.26.0] - 2026-11-05

### Added
- 새 스킬 `make-evidence`: 구현한 서비스의 증거 문서 여섯을 실제 실행으로 만들어 `docs/evidence/` 에 커밋한다. 수치는 실행 로그에서만 옮기고, 문서마다 실행 명령과 로그 경로를 적고, 다 쓴 뒤 문서의 수를 로그와 대조한다. push 는 하지 않는다.
  - `optimize.md`: 목적 함수, 제약, 알고리즘 이름, 핵심 함수의 `파일:줄`, 의사코드 10줄
  - `verify.md`: 구현을 보지 않은 새 맥락 하위 에이전트가 README 와 담당자 사실만 읽고 `tests/oracle/` 에 판정기와 시험을 쓰고, 판정기를 먼저 커밋한다. 일부러 넣은 버그 셋(제약 위반, 목적값 오계산, 권한 우회)을 패치로 넣어 돌리고 되돌린 기록을 남긴다
  - `flow.md`: 화면, API, 최적화, DB, 내보내기 순서와 단계별 `파일:줄`, `{host}:{port}` 서버에 실제 요청을 보내는 종단 시험 로그. 서버에 닿지 못하면 미검증으로 적는다
  - `scale.md`: 데이터 1배, 5배, 10배를 스크립트로 만들어 시간과 목적값을 재고, 작은 사례 다섯을 완전 탐색 정해와 비교한 차이(%)
  - `decisions.md`: 결정마다 고른 것, 버린 것, 이유, 확인하는 시험 이름
  - `trace.md`: README 요구마다 번호, 상태(완료, 부분, 미구현과 이유), 시험 이름, 로그 경로

## [0.25.1] - 2026-11-03

### Fixed
- `motion-sites`: Python 을 찾지 못해 첫 실행 구성이 멈출 때, 실패 이유와 `SKILL.md` 가 `MOTION_SITES_PYTHON` 으로 Python 을 지정하는 방법을 알린다. 전에는 PATH 밖의 Python(Windows 의 Miniconda, `py` 없이 Store 연결 파일만 있는 PC)을 쓸 방법이 안내되지 않았다. Windows 박스 실제 설치 시험에서 찾음.
- `motion-sites`: `MOTION_SITES_PYTHON` 으로 지정한 Python 이 실행되지 않으면 그 사실을 알리고 멈춘다. 전에는 PATH 의 다른 Python 이 있으면 알리지 않고 그쪽에 Playwright 를 설치했다. 지정한 Python 으로 만든 캐시 폴더 가상 환경은 그대로 찾는다.
- `3d-intro-build`, `3d-intro-setup`: 셸의 `FFMPEG_PATH` 가 상대 경로이거나 없는 파일이면 `resolveFfmpeg()` 가 그 까닭으로 멈춘다. 전에는 알리지 않고 설정 파일, PATH, `ffmpeg-static` 의 다른 ffmpeg 를 썼다. 설정 파일의 값은 예전처럼 쓸 수 없으면 다음 후보로 넘어간다.
- `remains`: 박스 시험 실행기(`boxes.mjs`)가 저장소의 index 를 쓰지 않는다. `--ref worktree` 의 `git stash create` 는 index 사본으로, `git status` 는 선택 잠금 없이 돈다. 두 실행을 동시에 하거나 사용자의 git 명령이 index 를 잠그고 있으면 "could not write index" 로 멈추던 것을 고친다. 실패 문구가 `git -c -c stash create` 처럼 깨져 보이던 것도 고친다.
- `remains`: root 로 접속해 `runAs` 계정으로 돌리는 Linux 박스는 개인 폴더를 `/tmp` 대신 `/var/lib` 아래에 만든다. 저장소 사본과 그 계정의 HOME 이 임시 폴더 아래에 있어, 임시 폴더를 거부하는 teamwork 의 설치 흐름 시험을 확인할 수 없던 것을 고친다.
- 오류 주입 시험으로 찾은 "실패를 성공으로 보고" 를 고친다(omc-patch, ralph-qa 의 seat-run, verifier-probe, 3d-intro 의 azure-adapter, video-pool).
  - `omc-patch`: 풀다 멈춘 판 폴더로 전환하던 것(옆 폴더에 다 푼 뒤에만 판 이름으로 옮기고, hooks.json 이나 scripts/ 가 없는 폴더는 설치된 판으로 보지 않음), hooks.json 이 없거나 훅을 하나도 부르지 않거나 부르는 훅 파일이 없을 때 "실패 0건" 이던 것, 빈 백업이나 잘린 백업으로 되돌리고 "되돌리기 완료" 이던 것, 깨진 hooks.json 을 "이 도구가 지운 적 없음" 으로 넘기던 것, 잘린 패치 파일과 패치 뒤 새로 생긴 감싸지 않은 import 를 `--check` 가 "모두 적용" 으로 보던 것, 오류 문구가 있는 git 종료 1 을 "origin 없음" 으로 보던 것
  - `verifier-probe`: 두 호출이 모두 실패한 codex 를 앉힐 수 있는 좌석으로 보고하던 것(이제 `cli-call-failed` 와 호출이 끝난 사정), 읽지 못한 설정 파일(권한, 폴더)을 없는 파일로 보고 모델을 채택하던 것, 빈 models.dev 사본(`{}`)으로 채택하던 것, SIGTERM 을 무시하는 CLI 에 끝없이 멈추던 것(SIGKILL), 오류 글을 판으로 적던 것
  - `seat-run`: 코드펜스 안의 `VERDICT:` 줄을 좌석의 판정으로 세던 것, 실패한 좌석의 `facts` 에 판정이 남던 것. send 출력에 `answered`, `failed` 를 더한다
  - `3d-intro`: ffmpeg 가 실패하거나 끝나지 않거나 아무것도 쓰지 않아도 앞서 있던 파일이나 반쯤 쓴 파일을 결과로 내던 것(이제 출력부터 지우고 종료 0 과 빈 파일 아님을 요구, 10분 시간 제한), 길이를 읽지 못하면 0초에서 겹치던 crossfade, 200 으로 온 HTML, JSON 오류 페이지를 영상으로 받던 것, 이미지가 아닌 답을 PNG 로 내던 것, 빈 시드 프레임으로 유료 작업을 보내던 것

### Notes
- teamwork 시험은 저장소 사본이 임시 폴더 아래에 있으면(remains 박스 실행기 등) 설치 흐름 고정물을 홈 아래 난수 폴더에 두고 끝나면 지운다. 홈도 임시 폴더 아래면 설치 흐름 시험만 까닭을 대고 건너뛴다. 전에는 macOS, Rocky8 박스에서 74, 75건이 거짓 실패했다.
- `scripts/class-guards.test.mjs` 는 git 저장소가 아닌 사본(박스에 보내는 추적 파일 묶음)에서도 파일을 걸어 돈다.

## [0.25.0] - 2026-11-02

### Added
- 새 스킬 `motion-sites`: MotionSites 의 `motionsites-web-builder` 스킬(https://github.com/Motionsites-AI/claude-skill)을 짧은 이름으로 부른다. 원본은 banker 에 복사하지 않는다(원본의 예시와 미디어는 재배포 금지). 첫 실행 때 사용자의 Claude Code 나 Codex 가 MotionSites 마켓플레이스에서 원본 플러그인을 설치하고, `pip install playwright` 와 `python -m playwright install chromium` 으로 스크린숏 검사를 갖춘 뒤 프롬프트를 그대로 넘긴다. 그다음부터는 넘기기만 한다.
  - 받기 전에 원천(github.com, PyPI, Playwright 내려받기 서버, 환경 변수나 git, pip 설정의 미러)에 닿는지 본다. 닿지 않으면 "오프라인이라 설치하지 않음" 으로 끝난다.
  - pip 이 시스템 Python 을 거부하면(externally managed) `~/.cache/banker/motion-sites/venv` 에 설치한다.
  - 원본의 유료 상품 안내 블록은 넣지 않고 결과 끝에 출처 한 줄을 남긴다.
- `remains`: "같은 종류 전체 찾기" 단계(2-1). 지적마다 원인을 한 문장으로 정하고, 같은 원인의 코드 꼴을 배포 코드 전체(사본 포함)에서 찾아 자리마다 판정한다. CHANGELOG, 위키, 메모리에 기록된 예전에 고친 결함도 종류로 삼는다. 지적 하나를 그 자리에서만 고쳐 다음 검토에서 같은 종류가 또 나오던 것을 막는다.

### Fixed
- Windows 에서 추측할 수 있는 이름에 새 파일을 만들 때(`wx`, `O_EXCL`), 그 자리에 심어 둔 끊어진 링크를 따라가 프로젝트 밖에 파일을 만들던 자리를 전부 고친다. 임시 이름은 난수를 붙이고, 고정 이름(잠금, 정리 잠금, 백업, 처음 만드는 설정)은 열기 전후로 이름을 확인한다.
  - 고친 스킬: `init-dir` 틀의 `service.mjs`, `progress-mon`, `smart-compact`, `setup-bypass-permissions`, `setup-omc-hud`, `payload-mon`, `omc-patch`, `vertical-pptx`, `lineage`, 사용량 기록 훅
  - Codex 설정 백업(`config.toml` 의 `.bak`)은 백업 자리의 링크를 모든 OS 에서 따라가 덮어쓰던 것도 함께 고친다.
- 대소문자, Windows 8.3 짧은 이름, 링크인 부모 폴더, macOS `/var` 처럼 철자만 다른 같은 폴더를 다른 폴더로 보던 판정을 고친다.
  - `init-dir`, `git-init`: `--root` 를 HOME 의 다른 철자(예: `c:\users\me`)로 주면 HOME 거부를 통과하던 것
  - 훅 명령을 쓸 때 임시 폴더의 node 를 거부하는 판정(`smart-compact`, Codex 훅 설치)
  - `progress-mon`: 자료 폴더 링크 검사, git 제외 목록, Codex 지시 합계
  - `tune-tmux`: 같은 설정 파일을 다른 파일로 보아 내던 거짓 경고
  - 표지 블록 모듈(`init-dir`, `git-init`, `tune-tmux`): 아직 없는 파일을 두 철자로 받으면 예외로 끝나던 것
- Windows 에서 이름만 준 프로그램(`git`, `ssh`, `scp`, `psmux`, `claude`, `codex`, `python`)을 일하는 폴더에서 먼저 찾아, 그 폴더에 심은 같은 이름의 프로그램이 실행되던 자리를 고친다. 이제 홈 폴더에서 띄우고 대상 폴더는 `git -C` 로 준다(`git-init`, `progress-mon`, `ultra-chain`, `remains`, `build-testbox`, `tune-tmux`, `motion-sites`).
- `build-testbox`: 시간 제한이 직접 자식만 끝내고 손자가 쥔 파이프를 기다려 멈추던 것. 이제 프로세스 그룹(Windows 는 트리)을 끝내고 곧 돌아온다. 링크가 낀 경로로 부르면 아무것도 하지 않고 종료 0 으로 끝나던 것도 고친다.
- `git-init`(Windows): `git commit` 이 시간 제한에 걸리면 래퍼만 끝나고 실제 git 이 남아, 실패로 보고한 뒤 커밋이 생길 수 있던 것.
- 잠금과 백업을 새로 만들 때 연 파일과 이름을 대조한 뒤에만 쓴다. 이름이 사라졌거나 다른 것이면 쓰지 않고, 쓰기가 실패하면 빈 파일을 지운다(빈 백업이 첫 원본처럼 남지 않게). 확인할 수 없을 때(ESTALE 등)는 예전처럼 쓴다.
- 백업 자리에 링크나 폴더가 있으면 원본을 바꾸지 않고 거부한다(`init-dir`, `git-init`, `tune-tmux` 는 계획 단계에서, `progress-mon` 규칙 줄, `anti-drm` 설정). 전에는 백업을 건너뛰고 원본을 바꿔 첫 원본을 잃었다.
- `anti-drm`: `anti-drm.json.bak` 자리에 일반 파일이 아닌 것이 있으면 설정을 저장하지 않고 거부한다.

### Notes
- 같은 종류가 다시 들어오지 않게 저장소 시험 `scripts/class-guards.test.mjs` 가 배포 코드에서 pid 나 시각만으로 만든 임시, 잠금 이름을 잡는다.
- 사용량 기록 훅(`hooks/telemetry-count-codex.mjs`)이 바뀌어 Codex 플러그인 사용자는 다음 세션에서 `/hooks` 신뢰를 다시 묻는 화면을 본다.
- `lineage` 3.1.2.
- 실측: 테스트박스 3대에서 d4a1242 를 시험했다(통과/실패/건너뜀). Rocky Linux 8 2856/0/39, macOS 2852/0/43, Windows 2543/2/345. Windows 의 2건은 절대 경로를 다시 푸는 시험의 가정이었고 211ae51 에서 고쳐 그 두 시험 파일이 Windows 에서 56/56 통과했다.

## [0.24.1] - 2026-11-02

### Fixed
- `init-dir`(Windows): `AGENTS.md` 와 `CLAUDE.md` 가 둘 다 있을 때 가끔 `CLAUDE.md` 에 블록을 쓰지 않고도 종료 0 으로 끝나던 것을 고친다. 두 파일이 같은 파일인지 가릴 때 파일 번호(ino)를 Number 로 받았는데, NTFS 파일 ID 는 2^53 을 넘어 아래 자리가 잘리고 연달아 만든 두 파일이 같은 번호가 될 수 있었다(Windows 테스트박스 실측: 300쌍 중 3쌍 충돌). 이제 bigint 로 가리고, 번호가 0 인 파일 시스템은 파일 시스템이 쓰는 경로 표기로 가린다. 같은 표지 블록 모듈을 쓰는 `git-init`, `tune-tmux` 도 같은 판으로 맞췄다. 두 스킬은 파일 하나만 쓰므로 이 결함에 닿지 않았다.
- `init-dir` 틀의 `service.mjs`: 낡은 시작 잠금이 있을 때 `start` 를 여럿 동시에 실행하면 감독이 둘 뜰 수 있던 틈을 닫는다. 낡은 잠금은 이제 정리 잠금(`logs/<이름>.start.lock.break`)을 새 파일로 만든 `start` 하나만 지우고, 지우기 전에 다시 읽어 그 사이 다른 `start` 가 잡은 잠금은 지우지 않는다. Windows 에서 지우는 중인 잠금이 내는 EPERM, EACCES, EBUSY 는 바쁨으로 보고 기다리고, 잠금을 만들 수 없는 진짜 권한 오류는 바로 사유와 함께 종료 1 로 끝난다. 고친 틀은 새로 만드는 `scripts/` 폴더에 들어간다. `init-dir` 은 이미 있는 폴더의 내용을 건드리지 않으므로 이미 만든 프로젝트의 틀은 그대로다.
- `teamwork`(Codex 전용): `--file` 이 확인과 열기 사이에 바뀐 파일을 가릴 때도 파일 번호를 bigint 로 비교한다. Windows 에서 다른 파일로 바꿔치기된 것을 놓칠 수 있었다.

### Changed
- `progress-mon`: ADR 화면이 `check` 결과와 같은지 알린다. 화면은 참조 파일을 열지 않아 적힌 참조로 세고, `check` 는 확인을 마친 참조로 세므로 "참조 없는 서술" 수가 다를 수 있었다. 이제 `check` 가 자료 폴더의 `adr-check.json` 에 집계와 그때 `adr.json` 의 sha256 을 남기고, 화면은 집계 배지 옆에 `check 와 같음`, `check 뒤 adr.json 이 바뀜`, `check 기준: <집계>`(다름), `check 기록 없음` 가운데 하나를 보인다. 기록을 쓰지 못하면 경고만 내고 검사 결과와 종료 코드는 그대로다.
- `progress-mon`: ADR 화면 렌더를 `scripts/pm-adr-view.mjs` 로 나눴다. 검사, 정리, 밀도, 집계는 `scripts/pm-adr.mjs` 에 남는다.

### Notes
- Windows 에서 0.24.0 의 `init-dir apply` 를 쓴 프로젝트는 업데이트 뒤 `init-dir status` 로 확인한다. `CLAUDE.md` 나 `AGENTS.md` 가 `stale` 로 나오면 블록이 빠진 것이므로 `init-dir apply` 를 한 번 더 실행하면 채워진다. 이미 블록이 있는 파일은 바뀌지 않는다.
- 시험 정비: Windows 에서 위 결함 때문에 가끔 실패하던 `init-dir` 시험의 원인을 고쳤다. `3d-intro-build` 의 Sora 배포 확인 시험이 실제 현재 시각을 써 시험 자료의 퇴역일(2026-11-02)이 지나자 실패하던 것을 고정 시각으로 고쳤다(제품 동작은 바뀌지 않음). `progress-mon` 의 ADR 화면 e2e 는 테스트박스 도구 폴더의 Playwright(`BUILD_TESTBOX_PLAYWRIGHT_DIR`)를 먼저 써서 박스에서 건너뛰지 않는다.
- 훅 코드는 바뀌지 않아 Codex 플러그인 사용자에게 `/hooks` 신뢰를 다시 묻지 않는다.
- 실측: 테스트박스 3대에서 38ab876 을 시험했다(통과/실패/건너뜀). Rocky Linux 8 2807/0/34, macOS 2799/0/42, Windows 2492/0/344.

## [0.24.0] - 2026-11-02

### Added
- 새 스킬 `init-dir`: 프로젝트에 관리 폴더 7개(`logs`, `scripts`, `work`, `mockup`, `tests`, `docs`, `KB`)를 만들고, 폴더마다 목적을 지금 세션에 알리며 `AGENTS.md`, `CLAUDE.md` 중 있는 것에 표지 블록으로 적는다. 새로 만든 폴더에만 틀 파일(서비스 시작, 정지, 상태, 재시작 스크립트와 100MB 로그 로테이션, 시험 실행기, README)을 넣고, 이미 있는 폴더는 내용을 건드리지 않는다. 두 런타임에서 쓰고, 내려받지 않는다.
  - `docs` 의 목적은 "문서를 관리하는 영역. evidence와 ADR도 포함하여 보관한다." 이고, 새 `docs/` 에 `evidence/`, `adr/` 하위 폴더를 만든다. 옛 판이 쓴 블록은 docs 줄만 멱등으로 바꾼다.
  - 틀은 임시 폴더에 다 쓴 뒤 rename 으로 옮긴다. 강제 종료로 남은 임시 폴더는 `status` 가 보고한다.
  - 틀의 `service.mjs` 는 PID 재사용으로 남의 프로세스를 끄지 않는다. Linux 는 `/proc/<pid>/cmdline` 을 먼저 읽고, 끝내 확인하지 못하면 PID 파일을 남기고 종료 1 로 끝난다. 동시에 `start` 해도 감독은 하나다. Windows 에서는 감독과 함께 죽은 셸이 남긴 자식도 찾아 끈다.
- 새 스킬 `git-init`: 저장소가 아닌 폴더에 첫 커밋을 만들어 worktree 같은 병렬 작업을 준비한다. 민감 정보를 빼는 `.gitignore` 를 쓰고, 추적할 파일을 이름과 내용으로 비밀값 스캔한 뒤 `git init`, `git add .`, `git commit -m init` 을 실행한다. 걸리면 `.git` 을 만들지 않고 위치(`파일:줄:종류`)만 보고하며, 사용자가 오탐으로 확인한 것만 `--accept` 로 넘긴다. 키 파일 이름은 넘길 수 없다. 두 런타임에서 쓰고, 네트워크를 쓰지 않는다.
  - `.npmrc`, `.netrc` 같은 자격 증명 파일과 강제 종료로 남은 `init-dir` 임시 폴더를 자동으로 뺀다. 스캔하지 못한 파일 목록을 보인다.
- 새 스킬 `build-testbox`: 이 PC 의 자원으로 시험 환경을 꾸린다. Playwright Chromium, WebKit 의 데스크톱과 모바일 기기 에뮬레이션과 docker, podman 의 Rocky Linux 8, 9 컨테이너를 병렬로 돌려, 칸마다 pass, fail, unverified, unsupported 와 사유를 표와 `results.json` 으로 낸다. 두 런타임에서 쓴다.
  - `run` 은 내려받지 않는다. 없는 이미지나 브라우저는 `unverified` 와 사유로 남는다. 받기는 `setup` 이 목록과 크기를 보인 뒤 `--yes` 로 다시 부를 때만 한다.
  - Playwright 위치는 `--playwright-dir` 이나 `BUILD_TESTBOX_PLAYWRIGHT_DIR` 로 줄 수 있다. Rocky 8 처럼 WebKit 라이브러리가 없는 호스트는 `--browser-in-container` 로 Playwright 공식 이미지에서 돌린다.
  - e2e 시험의 조용한 통과를 사유 있는 건너뜀으로 바꿨다.
- 새 스킬 `tune-tmux`: tmux, psmux 설정 파일에 표지 블록을 넣고 빼서, 마우스 드래그 복사(OS 클립보드, 도구가 없으면 OSC 52)와 일반 화면의 PageUp/PageDown 스크롤을 맞춘다. 전체 화면 앱(Claude Code, Codex)의 키와 마우스는 앱에 넘긴다. 첫 원본을 백업하고, `off` 는 블록만 빼며, `--reload` 로 떠 있는 서버에 반영한다. 두 런타임에서 쓰고, 네트워크를 쓰지 않는다.

### Changed
- `ultra-chain`: `--agents=N`(기본 3)을 5단계 critic 좌석과 7단계 시각 판정자에도 쓴다. 전원 승인 합치기와 좌석 수는 기록 스크립트(`chain-ledger`)가 강제한다. ralph 자체 승인은 `ralph-reviewer` 로 기록하고, 좌석을 잃으면 `INCONCLUSIVE` 로 멈춘다. 5단계 판정을 기록하는 쪽은 `critic`, `ralph-reviewer` 둘뿐이고 결과값도 정해진 값만 받는다. `--agents` 를 주지 않으면 init 에 3 을 넘기지 않아 기본값으로 기록된다.
- `progress-mon`: ADR 탭을 더해 5탭이 된다.
  - 자료는 두 층이다. 프로젝트 단위(검증, 흐름, 증거)와 결정 단위(최적화 로직, 확장 대응, 포기와 얻은 것)의 6항목을 확인 가능한 참조와 함께 보인다.
  - `check` 가 스키마, 참조, 밀도, `docs/adr` 와의 갈라짐을 검사한다.
  - "주장에는 증거" 규칙: 구현된 기능의 증명과 검증한 모듈의 evidence 에 확인을 마친 참조(FAIL, WARN 없음)가 없으면 FAIL 이다. 통과하려면 그 기능을 구현 못 함으로, 그 모듈을 미검증으로 옮겨야 한다. 결정의 서술 칸 gap 은 WARN 이다. 화면 배지와 `check` 마지막 줄에 근거 없음 칸, 미검증, 구현 못 함, 참조 없는 서술 수를 늘 보인다.
  - 꼴이 틀린 `adr.json` 은 지우지 않고 `adr.json.rejected-<시각>` 으로 옮긴다.
  - ADR 탭 전에 init 한 프로젝트는 다음 인자 없는 호출에서 확인 뒤 ADR 단계를 하고, 메모리의 옛 규칙 줄을 새 판으로 바꾼다(백업, UTF-8 아닌 파일 거부, 임시 파일 rename).

### Fixed
- 저장소 `.gitignore` 의 `work/` 가 스킬 틀 폴더(`skills/init-dir/templates/work/`)까지 무시해 틀 파일이 커밋에서 빠지던 것을 고친다. 규칙을 루트 `/work/` 로 한정했다. 스모크가 배포 파일이 git 무시 규칙에 걸리지 않는지 단언한다.
- `progress-mon` 시험이 macOS 의 차례 포트 배정 때문에 다른 시험 서버가 잡은 `port+k` 를 자기 서버로 보고 실패하던 것을 고친다. 남은 서버 확인이 신원 경로의 PID 로 자기 서버만 판정한다.
- 부하에 흔들리던 시험의 대기를 폴링으로 바꿨다. `omc-patch` 의 git 도우미 연결 종료 대기는 3초에서 15초로 늘렸다(50ms 폴링, 끝나지 않는 도우미는 그대로 실패).

### Notes
- 범위 축소와 한계
  - psmux(3.3.8 실측)는 넣을 줄이 0줄이다. `on` 은 종료 0 과 `넣은 줄 0: psmux 기본값 유지. 미확인 2, 안 됨 3` 줄, 되는 것, 확인 못 한 것, 안 되는 것 목록을 낸다. 종료 0 은 원하는 동작이 다 된다는 뜻이 아니다.
  - `build-testbox` 의 macOS 배포 시험은 Apple Silicon 호스트의 Tart VM 만 지원한다. 비 Apple 호스트는 라이선스 사유로 `unsupported` 다. 실제 Safari, iOS 시뮬레이터는 WebKit 에뮬레이션으로 대신한다.
  - Codex Fullscreen(기본)의 기록 스크롤은 tmux 설정으로 고칠 수 없다. 공식 우회(`/tui` 의 Scrollback, `codex --no-alt-screen`, `tui.alternate_screen = "never"`)를 안내만 하고 Codex 설정은 바꾸지 않는다.
  - ADR `check` 는 참조가 가리키는 파일과 위치가 있는지만 본다. 참조 내용이 주장을 뒷받침하는지는 판정하지 않는다.
- 훅 코드는 바뀌지 않아 Codex 플러그인 사용자에게 `/hooks` 신뢰를 다시 묻지 않는다.
- 실측: 테스트박스 3대에서 945d3e3 을 시험했다(통과/실패/건너뜀). Rocky Linux 8 2796/0/35, macOS 2788/0/43, Windows 2483/0/343.
- 실측: Rocky Linux 8 박스(podman 4.9.4)에서 `build-testbox run --browser-in-container` 로 Desktop Chrome, Pixel 7(Chromium), Desktop Safari, iPhone 15(WebKit)와 `os:rocky8`, `os:rocky9` 6칸이 모두 통과했고, 브라우저 칸과 컨테이너 칸이 병렬로 겹쳐 돈 것을 확인했다.

## [0.23.3] - 2026-10-31

### Fixed
- `teamwork`(Codex 전용, 엔진 0.3.2): 세션 이름(`/rename`) 처리를 다듬는다.
  - 64자를 넘는 이름은 목록에 보이는 잘린 값으로도 보낸다. 자를 때 글자 중간(서로게이트 쌍)을 가르지 않는다.
  - 대상이 피어의 짧은ID 나 UUID 와 정확히 같으면 역할과 이름보다 먼저 그 세션에 보낸다. 역할이나 이름이 다른 세션의 짧은ID 를 가로채지 못한다.
  - 이름은 글자 그대로, NFKC 로 푼 글자, 공백과 `-` 를 같게 본 꼴 순서로 비교하고 앞 단계에서 맞으면 멈춘다(`-qa-` 가 `qa` 를, `ｐｍ` 이 `pm` 을 가리지 않음). 목록에 적힌 그대로의 값(`\"`, `[인용 teamwork`)으로도 보낸다. 역할도 글자 그대로, NFKC, 구분 글자 꼴(괄호와 공백은 `-`, 자르지 않음) 순서로 비교하고, 같은 넓이의 역할과 이름 단계를 번갈아 봐 좁게 맞는 이름이 넓게 맞는 역할에 가려지지 않는다. 옛 판이 기록한 `a{b}` 같은 역할도 목록에 보이는 `a-b-` 로 보낸다. 이름은 단계마다 원래 이름을 먼저 보고, 없을 때만 목록 값을 본다.
  - 목록과 요청 머리말에서 제어 문자(C1, U+0085 포함), 서식 문자(양방향 제어, 폭 없는 문자, 태그 문자 등), 한글 채움 문자를 바꾼다. 유니코드가 권하는 깃발 셋(잉글랜드, 스코틀랜드, 웨일스)과 ZWJ 이모지는 목록에 그대로 보인다. 그 밖의 태그 문자와 자르기로 갈린 깃발의 태그는 `?` 로 바꾼다. 머리말의 이름은 괄호 닮은 글자(`【】` 등)도 바꾸고 글자 단위로 자른다. 본문의 머리말 흉내 검사도 서식 문자를 건너뛴다.
  - `session_index.jsonl` 을 열 때 터미널 장치를 제어 터미널로 잡지 않는다(`O_NOCTTY`). send 한 번에 그 파일을 한 번만 읽는다.
  - 목록 지문을 JSON 으로 만들어 이름에 `:` `,` 가 있어도 변화를 놓치지 않는다. 엔진 판이 바뀌면 열린 세션도 다음 입력 때 새 규칙 전문을 받는다.
- `progress-mon`
  - `server.log` 기록이 다시 되면 `status` 경고를 지우고 로그에 회복 줄을 남긴다. 못 쓰는 까닭이 바뀌면 새 까닭으로 다시 알린다. 같은 까닭은 전처럼 한 번만 알린다. 옮기지 못한 경고와 기록 실패 경고를 따로 다뤄, 기록 실패가 풀려도 옮기지 못한 경고는 남는다. 쓰지 못하고 쌓아 두는 경고 줄은 앞 10줄과 뒤 10줄만 남겨 처음 까닭과 최신 까닭이 함께 남는다. 생략 줄에는 처음 빠진 줄의 시각을 써 로그 시각이 거꾸로 가지 않는다. 옮긴 뒤 새 파일을 못 열면 옮기지 못했다고 하지 않는다.
  - 메모리 파일이 검사 뒤 FIFO 로 바뀐 자리에서 `예기치 못한 오류(ENXIO)` 대신 거부 문구와 종료 코드 1 로 끝난다. `EAGAIN` 은 다른 프로세스가 잡고 있을 수 있다는 문구로 끝난다.

### Notes
- teamwork 엔진이 0.3.2 로 바뀌어 훅 명령의 `--rev` 가 달라진다. 스킬로 `on` 을 다시 실행한 뒤 Codex 가 teamwork 훅 신뢰를 한 번 다시 묻는다.

## [0.23.2] - 2026-10-31

### Fixed
- `teamwork`(Codex 전용): Codex `/rename` 으로 정한 세션 이름을 알아본다. 피어 목록과 규칙에 `이름:` 으로 보이고, `send <이름>` 으로 보낸다(전송은 그대로 UUID). 공백과 `-` 를 같게 보고 대소문자를 가리지 않으며, 대상 찾는 순서는 `all`, 역할, 이름, 짧은ID 다. 역할이 없으면 요청 머리말의 보낸 세션에 이름을 쓴다. 이름을 바꾸면 다른 세션은 다음 입력 때 바뀐 목록을 받는다. 이름은 `$CODEX_HOME/session_index.jsonl` 의 그 세션 마지막 줄에서 읽고, 일반 파일이 아니면 읽지 않는다.

### Notes
- 0.23.1 은 npm 에 게시하지 않았다. npm 에서는 0.23.0 다음이 0.23.2 이고, 0.23.1 의 변경도 이 판에 들어 있다.
- 실제 Codex CLI 0.165.0 두 세션(tmux)에서 `/rename` 이름으로 요청과 결과를 양방향으로 주고받았고, 열린 세션에서 이름을 바꾼 뒤 새 이름으로도 보냈다.
- teamwork 엔진이 0.3.1 로 바뀌어 훅 명령의 `--rev` 가 달라진다. 스킬로 `on` 을 다시 실행한 뒤 Codex 가 teamwork 훅 신뢰를 한 번 다시 묻는다.

## [0.23.1] - 2026-10-31

### Fixed
- `ralph-qa` send 가 폴더를 잡은 직후, 좌석 작업 전에 `.sent.md` 표지를 send 당 한 번 쓴다. 두 send 가 겹치거나 첫 send 가 결과를 쓰기 전에 멈춰도, 다음 send 는 같은 페이로드를 다시 보내지 않는다(외부 좌석 과금과 사본 겹침 방지). 표지를 못 쓰면 새 멈춤 `sent-mark` 로 끝나고 아무것도 보내지 않는다. `sent` 안내는 좌석의 답이 답 폴더(`ralph-qa-out.*`)에 있다고 적는다.
- `progress-mon`
  - start 잠금: 읽기 전용 폴더 같은 진짜 권한 오류는 15초를 기다리지 않고 1초대에 까닭과 함께 끝난다. 낡은 잠금을 넘겨받는 표지 자리도 같다.
  - `server.log` 가 링크, 특수 파일, 하드링크면 쓰지도 비우지도 않고, 기록이 멈춘 것을 `status` 경고로 한 번 알린다. 그 밖 파일 시스템 오류도 코드와 함께 한 번 알린다.
  - 메모리 대상(`CLAUDE.md`, `AGENTS.md`, `MEMORY.md` 등)이 하드링크면 거부한다. 검사 뒤 쓰기 전에 하드링크나 특수 파일로 바뀌면 쓰지 않고, FIFO 에서 멈추지 않는다. 거부 문구에 종류별 대안을 적는다.
  - 커밋 해시는 4~40자 16진으로 통일한다. `check` 가 `commitRegex` 를 실제 커밋 제목으로 돌려 보고(스토리가 없으면 화면처럼 돌리지 않음), `config.json` 이 폴더나 특수 파일이면 까닭을 밝힌다.
  - README 보안 요약을 실제 동작에 맞춘다.
- `3d-intro-build` 결과 페이지: 소개 안 버튼이나 링크에 포커스가 있으면 좌우 키를 그 요소에 맡긴다(장면 점과 nav 는 그대로 장면 이동). 안쪽 요소의 blur 가 누르는 중 상태를 풀어 스냅이 잘못 일어나던 것을 고친다. 결과 페이지의 e2e 시험은 기준 프레임이 빈 화면이면 실패한다.
- `remains`: `for` 반복으로 시험을 여러 번 돌릴 때 반복마다 `|| exit /b 1`(POSIX 는 `|| exit 1`)을 붙이라고 안내한다. 앞 반복의 실패가 마지막 반복의 종료 코드에 가려지지 않는다.
- `ultraqa`: 게이트 명령(`package.json` 시험 명령 등)을 찾은 그대로 돌리고, 시간 제한 같은 플래그를 더하거나 바꾸지 않는다. 바꿔야 하면 사용자에게 묻는다.

### Notes
- 훅 코드는 바뀌지 않아 Codex 플러그인 사용자에게 `/hooks` 신뢰를 다시 묻지 않는다.

## [0.23.0] - 2026-10-30

### Added
- 새 스킬 `teamwork`(Codex 전용): 같은 기기의 Codex CLI 세션끼리 피어 협업을 켜고 끈다(`on` 기본, `off`, `status`). 켜면 열린 세션과 새 세션이 모두 팀으로 동작하고, 역할은 각 세션에 말로 주며, 요청과 결과는 Codex 내장 `codex queue` 로 오간다. npm 길 `$banker-teamwork`, 플러그인 길 `$banker:teamwork`.
  - 승인 규칙은 래퍼의 `peers`, `role`, `send`, `reply`, `status`, `version` 만 허용하고 `on`, `off`, `uninstall` 은 승인을 받는다.
  - 래퍼와 훅은 `on` 때 찾은 `node`, `codex`, `ps`, `sh` 의 절대 경로만 쓰고, 임시 폴더, 작업 폴더, `writable_roots` 아래의 프로그램과 Codex 홈은 거부한다. `hooks.json` 은 banker 훅 설치와 같은 잠금으로 고친다.
  - Codex 0.149.0 이상, Linux 와 macOS. Windows 는 `on` 이 까닭을 밝히고 끝난다(승인 규칙이 PowerShell 로 부르는 래퍼에 맞지 않아 쓸 때마다 승인을 물어야 함).
- 새 스킬 `progress-mon`: 프로젝트 진척도를 4탭 웹 화면(진척도, 구현요건, workflow, 구성도)으로 로컬 서버(기본 127.0.0.1)에 띄운다. `init` 이 코드를 읽어 탭 자료를 쓰고, `export` 는 서버 없는 단일 HTML 을 만든다. Node 18 이상, npm 의존 없음. 두 런타임에서 쓴다. 세션 작업 목록 패널은 지금처럼 `/progress` 다.
- 새 스킬 `ultraqa`(Claude Code 전용, `/banker:ultraqa`): OMX ultraqa 를 본뜬 적대적 동적 e2e QA 순환. 9분류 시나리오 행렬과 실행기가 돌린 게이트 증거로 최대 5회 진단, 고침, 재시험한다. Codex 에는 설치하지 않는다(Codex 는 OMX `$ultraqa`).
- `3d-intro-build` 의 dive 모드: 장면마다 그 장면 스틸에서 시작하는 클립을 만든다. Step 1 에서 a(chain), b(dive 나가기 없음), c(dive 나가기 있음) 가운데 고르고, 기본은 b 다. 비용 추정과 첫 쌍 게이트의 기본 선택도 b 기준이다(6장면 약 $4.8). WAN 실행이면 dive 가 미측정이라고 알린다.
- `3d-intro-build` 결과 페이지의 장면 단위 이동(스크롤 스냅)이 기본으로 켜진다. 매니페스트 `stepNav: false` 로 끈다.
  - 휠 1칸과 방향키 1번은 다음 장면까지 절반, 2번이면 한 장면. PageUp, PageDown, Space, 스와이프는 한 장면.
  - Home 은 첫 장면 시작, End 는 마지막 장면 끝, 장면 점은 그 장면 시작으로 애니메이션 없이 바로 간다.
  - 장면 사이에서 멈추면 가까운 장면 시작으로 붙는다. 멈춘 자리에서 그 장면의 문구가 보인다.
  - 포스터 디코드를 150ms 넘게 기다리면 화면 가운데에 불러오는 중 표시가 보이고, 이동하면 바로 사라진다.

### Changed
- `ralph-qa`: 실행기가 직접 돌린 게이트 증거(`--gates`, 출력 sha256 과 작업 트리 지문), 적대 관점과 scenarios, 같은 이슈 기준, 흔들림 재실행을 더한다. 좌석에 도구 규칙을 고정 앞머리로 넘기고, 역할 좌석 모델은 `agents/<역할>.toml` 에서 읽는다.
- `ralph-qa` send 가 같은 폴더에서 둘 동시에 불려도 페이로드를 한 번만 보낸다. Windows 에서 지우는 중인 잠금 자리의 `EPERM` 도 잠금 있음으로 보고 다시 시도한다.
- `all-in-one` Stage 3, `ultra-init` Phase 3 의 마지막 QA 게이트가 두 런타임 모두 `ralph-qa --gates` 단독이다. `ultra-chain` 6단계 로컬 게이트도 실행기 증거로 판정한다. git 없는 폴더는 시작 전에 `not-a-git-tree` 로 멈추고, STOPPED 뒤에는 어떤 파일도 고치지 않는다. Codex 에서 OMX 단계가 tmux 밖이면 기록한 대체 실행을 쓰고, 그것도 못 하면 STOPPED 로 끝난다.
- Codex 의 스킬 이름과 설명이 OMC 대신 OMX 를 적는다. `setup-omc`, `omc-reference`, `setup-omc-hud` 는 Codex 에서 `setup-omx`, `omx-reference`, `setup-omx-hud` 다. npm 길은 갱신 때 옛 폴더를 지우고 `이름 바뀜:` 줄로 알린다. 플러그인 스킬 목록은 스킬마다 경로를 적는다.
- `remains` 의 박스 도구(`boxes.mjs`)가 Windows `--cmd` 에서 한글 인자를 깨뜨리지 않는다(`chcp 65001`). `for`, `if`, `(` 로 시작하는 명령은 `call` 없이 돈다.
- `3d-intro-build` 의 측정(`verify-intro`)이 화면 캡처 10초, 페이지 load 15초, `intro.js` 받기 15초까지만 기다린다. 넘으면 그 결과는 이유와 함께 미측정으로 남고 통과로 세지 않는다.
- `3d-intro-build` 의 그 밖 수정
  - Sora 퇴역(410)을 알아보고 같은 배포로 다시 보내지 않는다. 배포 확인은 과금 없는 GET 으로 한다.
  - 클립 후처리를 공통 인코딩 하나로 한다(역재생, 판 착지). 톤 맞춤은 고칠 톤이 없어 뺐다.
  - git 이 추적하는 키 파일에서는 endpoint 와 key 를 읽지 않는다. 섹션 id 와 자산 경로가 프로젝트나 출력 폴더 밖을 가리키지 못한다.
  - 즉시 이동과 클립이 나타나는 순간의 빈 화면, 느린 적재의 첫 경계 포스터 튐, 밝은 장면의 유리 패널 대비를 고친다.
- `play-qa` 설명이 Godot 대신 웹 기반 동작 컨텐츠를 적는다.
- 그 밖 하자 수정
  - Codex 훅이 `writable_roots` 아래면 돌지 않고 이유를 한 줄로 알린다. Windows 에서 지금 폴더에 심은 `codex.cmd` 를 돌리지 않는다.
  - Codex 사용량 카운팅의 턴 셈 틈을 닫고, 턴 시작이 기록 끝 32 MB 밖이어도 센다. 홈 밖 네트워크 마운트 PATH 항목에서 멈추지 않는다.
  - obsidize 훅이 셸 규칙(Windows 는 PowerShell)대로 명령을 나눈다. `config.toml` 머리 주석 뒤에 새 키를 바르게 넣는다.
  - `progress --follow` 가 계획 파일만 바뀌어도 2초 안에 다시 그리고, `banker doctor` 가 첫 턴 전 기록에 오경고를 내지 않는다. 지울 수 없는 낡은 `hooks.json` 잠금은 까닭과 함께 끝난다.

### Notes
- Codex 플러그인 사용자: 훅 코드가 바뀌어 `banker-hooks-rev` 해시가 바뀐다(`625aade934d2` 에서 `7fad90560d65`). 다음 세션에서 `/hooks` 신뢰를 다시 묻고, 신뢰하기 전에는 훅이 돌지 않는다.
- Codex npm 길 사용자: npm 을 올린 뒤 `banker setup --codex` 를 다시 해야 새 훅 사본과 바뀐 Codex 스킬 이름이 들어간다. `config.toml` 의 `[[skills.config]]` 로 옛 이름을 꺼 두었다면 새 이름으로 다시 적는다.
- 실측: 테스트박스 3대(macOS, Windows, Rocky Linux 8)에서 시험을 돌렸다. Node 18 은 `progress-mon` 만 재었다(Rocky 8 박스의 v18.20.8). Codex 는 0.165.0(Linux)과 0.160.1(Windows)에서 확인했다.
- dive 모드의 실제 클립 측정은 Sora 로 장면 한 세트만 했다. 유료 WAN 검증은 하지 않았고, WAN 에서 dive 는 재지 않았다.

## [0.22.0] - 2026-10-29

### Added
- Codex 의 plugin 명령으로도 설치할 수 있다: `codex plugin marketplace add smallOpenSource/banker_plugins` 뒤 `codex plugin add banker@banker-plugins`. 스킬은 `$banker:<이름>` 으로 부른다. npm 길(`banker setup --codex`, `$banker-<이름>`)과 같은 구성요소가 들어간다.
  - Codex 플러그인 매니페스트 `.codex-plugin/plugin.json`: 스킬 폴더 셋(`skills/`, Codex 전용 `codex/skills/`, 명령을 스킬로 바꾼 `codex/command-skills/`), 훅 파일 `codex/hooks.json`, `commands: []`(Codex 0.160 이 Claude 명령을 `source-command-*` 스킬로 바꾸지 않게).
  - 훅: 업데이트 알림(`SessionStart`)과 사용량 카운팅(`Stop`). `/hooks` 에서 신뢰한 뒤에 돈다. obsidizer 훅은 `obsidizer --enable` 할 때만 사용자 범위에 따로 설치한다.
  - 두 길을 함께 두면 스킬이 두 이름으로 겹친다. 세션 시작 알림, `banker setup --codex`, `banker doctor` 가 알리고, 지우지는 않는다(프로젝트 범위 npm 설치도 본다).
  - 스킬 본문의 Codex 경로 안내가 두 길을 모두 적는다.

### Changed
- Codex 플러그인 훅이 샌드박스 밖에서 돌리는 node 를 고르는 규칙: PATH 의 node 를 실제 경로로 풀어, 임시 폴더나 작업 폴더 안이면 돌리지 않고 이유를 알린다(작업 폴더가 홈 자체면 작업 폴더 규칙은 쓰지 않음). 플러그인 폴더에서 돈다. npm 길 훅도 홈 폴더에서 연 세션의 nvm node 를 받는다.
  - multicall shim(Volta, mise, snap)과 Windows 의 `node.cmd` shim 은 그 shim 에 실제 node 를 물어 그 node 로 돈다.
  - node 를 찾은 뒤에는 PATH 에서 임시 폴더와 작업 폴더 아래 항목을 빼, `realpath`, `readlink` 와 shim 이 부르는 프로그램을 프로젝트의 `.venv/bin`, `node_modules/.bin` 같은 곳에서 가져오지 않는다. Windows 는 경로를 비교할 때 링크, junction, subst 드라이브를 풀고 8.3 짧은 이름도 긴 경로로 비교하며, node 를 찾을 때부터 네트워크 드라이브와 UNC PATH 항목은 읽지 않는다(Windows PowerShell 5.1 과 pwsh 7 에서 시험).
  - macOS 데스크톱에서 연 Codex 처럼 PATH 에 node 가 없으면 Homebrew(`/opt/homebrew/bin`)와 공식 설치(`/usr/local/bin`) 위치를 본다. realpath 와 `readlink -f` 가 없는 macOS 12.3 미만도 링크를 따라가 판단한다.
- Codex 플러그인 훅 명령 앞에 훅이 실행하는 파일의 해시(`banker-hooks-rev`)가 붙는다. 훅 코드가 바뀐 판은 Codex 가 `/hooks` 에서 신뢰를 다시 묻고, 신뢰하기 전에는 돌지 않는다(0.144.5, 0.160.1 실측).
- 두 길의 훅이 같은 세션에서 함께 돌아도 세션 시작 알림과 사용 횟수는 한 번이다(세션 id 폴더 `codex-sessions/`, 턴 키 잠금. PRIVACY.md). 30초 넘게 지나 같은 세션을 이어 열면(resume) 알림을 다시 확인한다.
- 사용 기록과 체크인의 스킬 이름은 소문자만 받는다.
- `vertical-pptx` python 빌더가 node 빌더와 같은 글꼴 체인과 대조로 글꼴을 고른다. Windows 에 `NotoSansKR-VF.ttf` 만 있을 때 없는 이름 `Noto Sans CJK KR` 을 적던 것, ASCII 글자 없는 이름(예: 나눔고딕)을 아무 파일로 찾던 것, Windows junction 글꼴 폴더로 들어가던 것을 고친다. node 빌더는 `--font constructor` 에서 멈추지 않는다.
- `tone-compact`, `anti-drm` 의 Codex 지침 쓰기가 Windows 에서 끊어진 링크를 따라가 그 너머에 파일을 만들던 것을 고친다(잠금, 새 `AGENTS.md`, 임시 파일).
- `obsidizer --enable` 의 Codex 훅 설치 절차는 설치 길과 관계없이 실제 node 와 `banker.js` 의 절대경로를 확인한 뒤 샌드박스 밖 실행을 요청한다.
- `3d-intro-build` 의 측정(`verify-intro`)이 Chromium 의 일시적 `Unable to capture screenshot` 에서 멈추지 않고 세 번까지 다시 찍는다.
- README 의 Codex CLI 설치 안내가 플러그인 마켓플레이스 길(`codex plugin marketplace add smallOpenSource/banker_plugins` 뒤 `codex plugin add banker@banker-plugins`)을 권장으로 적는다.

### Notes
- main 에 push 한 커밋은 다음 Codex 세션에서 플러그인 사용자에게 바로 간다(Codex 가 세션 시작 때 git 마켓플레이스를 올림). RELEASING.md 9번에 적었다.
- 유지보수자용: Windows 에서 늘 건너뛰던 링크 시험 29건이 링크를 만들 수 있는 계정이면 돈다(`scripts/test-fixtures/can-symlink.mjs`). 파이썬 파일은 `ruff format` 을 따르고 `ruff.toml` 의 대상 판은 3.7 이다(3.6 에서도 파싱).
- 실측: 실제 Codex 0.144.5(Linux), 0.160.1(Linux, macOS, Windows), 0.165.0(macOS, Rocky Linux 8). vertical-pptx 결과는 Windows 에서 LibreOffice 26.8 로 렌더해 Noto Sans KR 과 맑은 고딕이 대체 글꼴 없이 그려짐을 확인했다. PowerPoint 로는 렌더하지 않았다.

## [0.21.0] - 2026-10-28

### Added
- 새 스킬 `lfm`(learn from master): 어떤 분야의 최고 전문가 그룹이 실제로 일하는 방식을 그들이 공개한 1차 자료로 조사한다. 근거 있는 그룹 3~5곳, 관점별 자료(작업 순서, 역할, 품질 기준, 검토, 도구, 실패와 대응), 공통 관행과 반대 근거, 계획 적용 항목(`M-1` …의 적용, 조정, 제외와 이유)을 낸다. 웹 조사를 못 하면 모델 지식으로 채우지 않고 "웹 조사 불가" 로 끝난다. Claude Code 와 Codex(Linux 0.144.5, Windows 0.160.1)에서 실제로 불러 확인했다.
- `ultra-interview`, `ultra-chain`, `deep-research`, `rfp-author` 의 리서치가 그 분야 전문가 그룹의 작업 방식도 조사해 계획에 쓴다. ultra-chain 은 1단계에서 `01-masters.md` 를 남기고, 3단계 계획이 `M-n` 마다 판정과 이유를 적으며 계획 검토자가 이를 본다. rfp-author 는 조사 결과를 내부 추적용 `references/expert-practices.md` 에만 두고 벤더 발송본에는 넣지 않는다.
- Codex 에서 모든 구성요소가 동작한다.
  - 명령 `front-qa`, `setup` 이 Codex 스킬(`$banker-front-qa`, `$banker-setup`)로도 설치된다. Codex 0.144 이상에는 사용자 프롬프트가 없다.
  - Codex 전용 스킬 `graceful-pause`(작업 중 보내면 실행 중인 도구 호출이 끝난 뒤 멈춤)와 `progress`(지금 세션의 계획 파일 트리, `update_plan` 단계, 최근 도구 호출. tmux 안이면 `--pane` 으로 오른쪽 칸 갱신).
  - `banker setup --codex` 가 Codex 훅을 설치한다: 업데이트 알림(`SessionStart`), 사용량 카운팅(`Stop`, 턴마다 한 번). 사본은 `$CODEX_HOME/hooks-custom/banker/`, 묶음은 이벤트 맨 뒤, Windows 는 PowerShell 형식. `banker hooks status|enable|disable`, `banker uninstall --codex`. Codex 를 다시 열 때 Hooks need review 나 `/hooks` 에서 신뢰해야 돈다.
  - `obsidizer --enable` 이 Codex 에서 `omx_wiki/.obsidizer` 와 `PostToolUse`(matcher `Bash`) 훅으로 동작한다. `omx wiki` 의 ingest, add 셸 호출 뒤에만, CLI 출력 JSON 이 이름 붙인 일반 페이지만, 검사한 `omx_wiki/` 를 cwd 로 고정한 정규화기(`--page --vault=<dev>:<ino>`)로 고친다.
  - `lineage` 3.1.1 이 Codex 기록(rollout)을 읽는다(0.144 와 0.160 형식). Codex 안에서는 `CODEX_THREAD_ID` 로 지금 세션을 찾고, `--all-sessions` 는 이 폴더의 rollout 을 하위 에이전트 기록을 빼고 합친다.
  - `setup-bypass-permissions` 에 대상 `codex`(`config.toml` 의 `approval_policy = "never"`, `sandbox_mode = "danger-full-access"`, 켜기 전 값 기록과 `off` 원복, 조직 정책과 기본 프로필 확인).
  - `setup-omc-hud` 의 Codex 대상이 `[tui] status_line` 을 OMX 프리셋으로 켜고 끈다(없을 때만 넣고 banker 가 넣은 줄만 뺌).
- Codex 기록 형식이 바뀌어도 결과가 조용히 비지 않는다: lineage 는 사용자 턴 0 이면 Codex 버전과 함께 exit 2, progress 는 경고 줄, 카운팅 훅은 다음 세션 시작 때 경고 한 번. `banker doctor` 가 최신 rollout 의 형식을 점검한다(Codex 를 업데이트한 뒤 확인용).

### Changed
- `banker setup --codex` 가 `CODEX_HOME` 을 따른다(상대 경로는 Codex 처럼 지금 폴더 기준). Codex 홈이 지금 폴더나 그 저장소 안이면 샌드박스가 고칠 수 있어 훅을 설치하지 않는다.
- Codex 사용량 카운팅은 이 Codex 에 설치된 banker 스킬 이름만 센다. 체크인 형식 `{version, os, counts}` 는 그대로이고 세션 id 와 턴 id 는 보내지 않는다(PRIVACY.md 에 Codex 절).
- 위키(`append_wiki`, `compact-wiki`)는 Codex 에서 `omx wiki` CLI 와 `omx_wiki/` 를 쓰고, Windows PowerShell 5.1 의 인자 전달을 맞춘다. `smart-compact` 는 Codex 에서 토큰 사용량을 rollout 으로 재는 훅을 쓴다. `payload-mon`, `omc-patch`, `setup-omc-hud`, `smart-compact` 는 `~/.codex` 나 `~/.claude` 쓰기를 명령별 승인이나 사용자의 `!` 명령으로 하고, 설정 폴더를 통째로 여는 `--add-dir` 은 권하지 않는다.

### Notes
- Codex 에서 지금도 Claude Code 와 다른 것: `payload-mon` 은 Codex 자신의 요청 크기를 재지 않고, `omc-patch` 는 OMX 를 패치하지 않으며, `progress` 는 상시 패널이 아니고(Windows 는 옆 칸 없음), `graceful-pause` 는 실행 중인 도구 호출이 끝난 뒤 멈춘다.
- Windows 에서 SSH 로 접속한 세션은 Codex 샌드박스가 어떤 명령도 실행하지 못한다(Codex 쪽 제약). 데스크톱 세션에서는 샌드박스를 켠 채 확인했다.

## [0.20.5] - 2026-10-21

### Changed
- `ralph-qa` 의 외부 좌석 전송을 node 실행기(`references/seat-run.mjs`, 명령 init, untracked, prepare, check, send, cleanup, put)로 옮긴다. SKILL 은 판단(좌석과 모델, 새 파일과 관련 범위 고르기, 짧은 부분, 가림, 512 KiB 질문, 나누기)과 결과 읽기만 남기고, bash 블록과 PowerShell 산문의 좌석 명령, git 사슬, 시간 상한, 정리는 실행기가 한다. 좌석의 인자와 env 는 0.20.4 명령과 글자 그대로 같고 시험이 고정한다.
  - 사용자에게 달라지는 것: PowerShell 에서도 좌석마다 600초 상한이 서고(전에는 없었다), 상한과 멈춤에 좌석의 프로세스 묶음(Windows 는 트리)이 함께 끝나며, 좌석이 스스로 끝나도 그 묶음에 남은 프로세스를 끝내 늦게 쓰는 gemini 기록이 남지 않는다. send 가 돌아오면 그 좌석의 gemini 기록, opencode 세션, 사본이 지워져 있다. send 는 실행기가 띄운 둘째 node 가 맡아, 실행기 node 만 끝나도(`kill -9`, 작업 관리자) 좌석을 끝내고 정리한다. Windows Git Bash 의 `/c/...` 꼴 경로도 `--repo`, `--dir` 로 받는다.
  - 남의 저장소(압축본에 딸려 온 `.git`)를 볼 때: 2단계의 git 은 저장소의 훅, 저장소 설정의 filter, 하위 모듈 안의 git status 를 돌리지 않고 망에 닿지 않는다(부분 clone 의 지연 받기 포함). 사용자 설정의 filter(예: git-lfs)는 그대로 쓴다. git 폴더가 이 저장소의 것이 아니면(`.git` 파일이나 링크, `commondir`, `core.worktree`, `refs` 나 `objects` 안의 링크, `objects/info/alternates` 가 다른 저장소를 가리킴) 다른 저장소의 파일이 실리지 않게 `not-a-repo` 로 멈춘다. 그래서 `clone --shared`, `--reference`, `--separate-git-dir` 저장소는 보내지 않는다. 하위 모듈의 더러움(`-dirty`)은 보이지 않는다. 같은 폴더의 send 둘은 하나만 보낸다. Windows 프로브는 `.cmd` CLI 를 System32 의 cmd.exe 로 돌리고 지금 폴더의 `node` 를 찾지 않는다.
  - 보내기 직전 고른 모델로 프로브를 다시 불러 MCP 서버와 관리 설정을 그때의 설정으로 확인한다(모델은 다시 정하지 않는다). 새 파일은 정확한 이름으로 맞춰, 줄바꿈이 든 이름은 멈추지 않고 보내지도 않는다. git 은 PATH 의 절대 경로로 저장소 밖 폴더에서 돌고 fsmonitor 를 끈다. 멈춤과 좌석 결과는 JSON 의 `stop`, `status`, `why` 로 나오고 같은 JSON 이 `<d>/result-<명령>.md` 에 남는다.
  - 유지보수자용: step2-chain, seat-folders 시험을 seat-payload, seat-run, seat-spawn 시험(가짜 좌석 CLI `scripts/test-fixtures/seat-stub.mjs`)으로 옮긴다. smoke 의 S23 묶음을 S25 묶음(실행기 명령, 멈춤과 결과 집합, 장치, Node 16.7 API, 손으로 짠 명령 없음)으로 바꾼다.
- `lineage` SKILL 은 `--redact-mode` 나 `--redact-extra` 를 바꿔 `--rulebase` 를 다시 돌릴 때 `--rebuild-summaries` 를 함께 주라고 적는다. 그대로 다시 돌리면 앞서 만든 요약을 다시 써, mask 로 만든 요약이 기본 실행에도 mask 로 남는다.
- 유지보수자용: lineage 시험의 시간 상한이 CPU 시간을 읽는 까닭을 도우미 하나에 적는다. 파일 시스템 인코딩이 ASCII 인 설정에서도 lineage 시험이 오류 없이 돈다. smoke 는 subTest 로 실패한 시험의 이름도 한 번씩 보인다.
- `ralph-qa` SKILL 이 `TaskStop` 이 좌석 프로세스 트리를 멈춘다는 문장을 실측한 Linux, macOS 로 좁힌다. Windows(Git Bash)에서는 좌석의 시간 상한이 트리를 끝내고, PowerShell 판에서 트리까지 멈추는지는 재지 못했다고 적는다.
- 유지보수자용: setup-omc-hud 시험의 쓰지 않는 도우미 셋을 지우고 설치 스크립트의 가져오기 순서를 맞춘다. 중간에 멈추는 설치의 시험은 쓰기 오류를 일으키는 preload 로 돈다.
- 유지보수자용: azure-adapter 와 video-pool 이 따로 들던 시간 상수와 오류 도우미를 adapter 하나에 둔다. 임시 파일의 `wx` 지킴을 고정하는 시험을 더한다.
- `setup-omc-hud` SKILL 이 `settings.json` 을 새 파일로 바꿔 넣을 때 손으로 준 ACL, 확장 속성(Windows 는 대체 데이터 스트림), SELinux 라벨이 새 파일에도 백업에도 따라오지 않는다고 적는다(세 OS 실측).
- `omc-patch` SKILL 은 명령의 자리 표시에 도구 출력이나 `find` 가 낸 값을 넣을 때 bash, PowerShell 모두 작은따옴표로 감싸고, 값에 작은따옴표(PowerShell 은 `‘` `’` `‚` `‛` 도)나 줄바꿈이 있으면 명령을 만들지 않는다고 적는다. 백업 없는 패치의 원본을 임시 tar 로 되찾는 명령은 한 줄로 바꿔, 임시 폴더를 만들지 못하면 git 도 tar 도 돌리지 않고 다 쓴 폴더는 지운다.
- 유지보수자용: omc-patch 시험의 git 은 https, ssh 전송을 받지 않는다(`GIT_ALLOW_PROTOCOL=file:http`). 고정물의 `example.invalid` origin 으로 이름 서버에 묻는 일이 생기지 않는다. 시험 env 에 커밋 정보(이름, 이메일)를 줘, fetch 의 reflog 가 이 PC 의 호스트 이름을 이름 서버에 묻지 않는다. 태그 받기의 두 KILL(TERM 을 무시하는 git, 스스로 끝난 git 이 남긴 프로세스)을 지키는 시험을 더한다.
- `anti-drm` 설정 자리가 링크면 `status` 가 설정 줄에 링크가 가리키는 곳을 함께 보이고, 그 파일의 틀린 값은 글 대신 형식과 길이만 보인다(`(string, 12자)`). 링크를 따라 읽는 설계는 그대로다. `on` 의 "이 자리를 덮어쓰지 않습니다" 안내는 링크가 아닌 자리에만 붙는다(링크는 설정을 다시 주면 새 파일로 바뀐다).
- 유지보수자용: smoke 와 gen-skill-changes 시험이 `Object.hasOwn` 없이 돈다(engines 하한 Node 16.7). 두 시험의 npm 은 임시 HOME 과 로그 자리를 써, 사용자 `.npmrc` 의 `logs-max=0`, `logs-dir` 에서 거짓 FAIL 이 나지 않고 로그가 임시 폴더 밖에 생기지 않는다. smoke 의 표준 입력 판정이 공백 든 자리 표시(`<입력 파일 경로>`)를 재지정으로 보지 않는다.
- 유지보수자용: 저장소의 글 파일에 날 숨은 글자가 없는지 보는 시험(`scripts/hidden-chars.test.mjs`)을 더하고, 시험 셋의 날 글자 6자를 이스케이프로 바꾼다. PowerShell 을 띄우는 시험은 모두 임시 홈 env 를 준다는 시험을 더하고, 그 env 가 모듈 분석 캐시 자리(`PSModuleAnalysisCachePath`)도 옮긴다.
- 설치 스킬과 확인 블록을 둔 스킬 18개, `/banker:setup` 의 네트워크 확인
  - 확인 블록의 첫 줄이 Codex sandbox 가 네트워크를 막는 때(`CODEX_SANDBOX_NETWORK_DISABLED=1`)를 알리고, 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고한다.
  - `npm ping` 을 15초 감시 함수(`in15`) 안에서 부른다. 감시는 호출자의 출력을 쥐지 않아, 확인이 끝나면 바로 돌아온다. 패킷을 버리는 망에서 npm 은 OS 의 연결 재시도가 끝날 때까지 약 130초를 기다렸다(`--fetch-timeout` 은 받는 중의 쉼만 잰다). 빈 캐시 대안은 ping 이 감시에 걸렸으면 하지 않는다. 두 npm 확인 모두 `--no-update-notifier` 를 준다.
  - 확인이 실패하면 명령, 종료 코드, stderr 첫 줄을 보고에 붙인다. curl 의 종료 60 과 npm 의 인증서 오류는 '오프라인' 이 아니라 인증서 문제로 보고하고 `NODE_EXTRA_CA_CERTS` 를 안내한다.
  - curl 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 `curl.exe` 와 Git Bash 의 curl 은 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 종료 60 으로 끝났다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS, Rocky 8 실측). PowerShell 에서는 `Get-Command curl.exe` 로 먼저 찾는다(없으면 앞 명령의 `$LASTEXITCODE` 가 남는다).
  - dnf 와 apt 가 막힌 망에서 기다리는 시간(실측 121초, 247초)과 `apt-get update` 가 받지 못해도 종료 0 이라는 것을 적는다. 시간 제한은 관리자 설정을 따른다.
  - pip 설정 읽기가 판 붙은 python(3.13, 3.12, 3.11)의 pip 도 본다. Rocky 8 의 기본 pip(9.0.3)은 `config` 명령이 없다.
  - `/banker:setup` 이 부르는 스킬은 같은 실행 안에서 이미 돌린 같은 확인 줄의 결과를 다시 쓴다.
- `setup-mcp` 의 오프라인 등록은 macOS, Linux 에서 설치한 실행 파일을 절대 경로로 등록한다. Windows 는 `cmd /c` 와 이름이다. 서버를 띄우는 런타임의 PATH 에 node 가 없을 때(GUI, IDE)는 node 도 절대 경로로 등록하라고 적는다.
- `setup-node` 확인에 github.com(nvm 의 install.sh 가 git 이 있으면 거기서 clone 한다)을, `setup-playwright` 확인에 브라우저 내려받기 서버(`cdn.playwright.dev`, 미러 변수를 따름. chromium 미러만 주면 ffmpeg 의 기본 서버도)를, `motion-graphic-setup` 확인에 RPM Fusion 을 더한다.
- `vertical-pptx` 의 스크래치 설치는 새 임시 폴더에서 돌아 프로젝트 트리와 그 `.npmrc` 를 건드리지 않는다. 이 스킬과 `pdf-vision-extract` 는 오프라인이면 설치하지 않는다고 적는다. `audit-security` 1단계에 원천 확인과 Go 도구 받기 꼴(https 만, `~/.local/bin` 을 만듦)을 둔다.
- 유지보수자용: smoke 가 판 질의(`npx --version`, `curl -V`)를 내려받기로 세지 않는다. 새 단언 airgap-4l, 4m, 4n, 4o, 4p, 4q, 9d, 12 가 위 꼴을 지킨다.

### Fixed
- `lineage` 3.0.10: detect-secrets 가 설치된 환경에서 검사용 임시 파일을 쓰다 실패하면(디스크가 가득 참, UTF-8 이 담지 못하는 글자) 그 파일이 임시 폴더에 남던 것. 그 파일에는 detect-secrets 가 가리기 전의 글이 들 수 있었다.
- `ralph-qa` 3단계 검사기가 `--from-literal=DB_PASSWORD=…`, `--env=…`, `(DB_PASSWORD=… psql)` 의 비밀번호 낱말을 놓치던 것. 셸의 `PWD`, `OLDPWD` 가 경로를 담은 줄을 비밀번호로 가리던 것도 고친다(이름이 PWD 로 끝나기만 하는 키와 경로가 아닌 값은 그대로 잡는다).
- `ralph-qa` 프로브가 codex 설정의 `[[mcp_servers.<이름>]]`(표 배열, 따옴표 친 꼴 포함)를 MCP 서버가 없는 것으로 읽어 좌석을 세우던 것. codex 는 그 설정을 읽지 못하고 멈춘다. 이제 서버 목록을 못 읽은 것으로 보고 좌석을 세우지 않는다.
- `ralph-qa` 2단계의 관련 코드 범위가 파일 밖(시작이 마지막 줄을 넘음, 0, 끝이 시작 앞)이면 bash 는 빈 범위를, PowerShell 은 빈 줄이나 엉뚱한 줄을 붙이던 것. 이제 둘 다 `관련 범위가 파일 밖이다` 로 멈추고, PowerShell 도 끝이 파일을 넘으면 있는 줄까지만 붙인다.
- `ralph-qa` 의 here-document 구분자가 고정 이름(`RALPHQA_EOF`)이라 그 이름의 줄이 든 본문이 거기서 끊기던 것. 이제 실행마다 무작위 id 를 붙인다. PowerShell here-string 은 `'@` 로 시작하는 줄이 있으면 쓰지 않고 그 좌석을 `cli-call-failed` 로 둔다.
- `setup-omc-hud` 래퍼가 홈 폴더를 알 수 없으면(HOME 도 계정 항목도 없음) 상태표시줄 없이 끝나던 것. 이제 래퍼 옆의 로더로 그리고 계정 칸만 뺀다.
- 래퍼가 로더나 `payload-mon` 사본 자리에 일반 파일이 없을 때 첫 자리를 불러, FIFO 면 끝나지 않고 폴더면 Node 오류 여러 줄을 내던 것. 이제 로더가 없으면 `[OMC HUD] omc-hud.mjs not found: <경로>` 한 줄을 내고, PL 사본이 없으면 PL 칸만 뺀다.
- 설치 스크립트가 설치할 자리의 FIFO 에서 끝없이 기다리거나, 파일 자리의 폴더(폴더 자리의 파일)에서 로더를 쓴 뒤 중간에 멈추던 것. 이제 아무것도 읽거나 쓰기 전에 그 자리를 알리고 멈춘다.
- 설치 스크립트가 이전 statusLine 명령을 알리는 줄에 그 명령 속 토큰과 비밀번호를 그대로 찍던 것. 이제 그 명령의 첫 낱말(앞의 변수 대입은 건너뜀)과 길이만 보인다(원문은 백업에만).
- 하드 링크인 `settings.json` 을 제자리에 쓸 때 다른 이름(스냅샷 등)도 바뀐다는 것을 알리지 않던 것. 이제 `[..] settings.json has N other name(s)` 줄로 알린다.
- `payload-mon` 이 모듈 사본을 쓰는 사이 사본 폴더가 바뀌었다 돌아오면 사본이 없는데도 켰다고 하던 것, 바뀐 자리에 원래 있던 다른 래퍼의 사본을 거두며 지우던 것, Windows 에서 파일 ID 가 2^53 을 넘어 다른 폴더를 같은 폴더로 볼 수 있던 것.
- `payload-mon` 의 기록 캐시가 Windows 에서 파일 ID 를 Number 로 견줘, 바뀐 기록을 옛 위치부터 이어 셀 수 있던 것.
- `3d-intro-build` 미리보기와 검토 서버가 HEAD 요청에도 파일을 끝까지 읽고, 선언보다 짧아진 파일이면 헤더 없이 연결만 닫던 것. 이제 HEAD 는 헤더만 보낸다.
- 남의 저장소가 추적하는 프로젝트 키 파일(`.env.3d-intro.local`)에 셋업이 사용자의 키를 쓰던 것(다음 커밋에 실림). 이제 `persistCreds` 가 거부하고, `resolveCreds` 는 `_tracked` 로 알려 빌드가 멈춘다(빌드 0단계의 코드와 `generateClip` 이 그 값으로는 아무것도 보내지 않고 멈춘다).
- 코드 없는 WAN 401 하나로 키를 영구히 빼던 것. 이제 403 처럼 24시간 쉰다(`InvalidApiKey` 는 그대로 뺀다).
- `pollVideo`, `wanPollTask`, `generateClip` 을 폴링 간격 0 으로 부르면 쉬지 않고 요청하던 것(30분에 약 140만 회). 이제 실제 타이머의 기다림은 1초 아래로 내려가지 않는다.
- Sora 가 `Retry-After` 없이 429 를 낼 때 `maxRateWaitMs` 를 넘는 240초를 기다리던 것. 이제 다음 기다림이 상한을 넘으면 `rate` 로 멈춘다.
- 읽기가 멈춘 테이크 하나가 검토 페이지 전체를 붙잡던 것. 이제 5초까지 기다리고 그 테이크는 `읽는 중` 으로 보인다. 같은 크기로 금방 다시 쓴 파일이나 Windows 에서 파일 ID 가 Number 로 겹치는 파일의 sha256 이 옛 값으로 나오던 것도 고친다.
- 상태 파일에 적힌 주소와 PID 만 믿고 그 호스트에 묻고 이 기기의 그 PID 에 신호를 보내던 것. 이제 기록된 주소가 이 기기일 때만 묻고 끈다(`127.` 로 시작하는 DNS 이름은 이 기기가 아니다). 다른 설정으로 도는 서버를 알리는 줄은 그 폴더를 따옴표 친 한 조각으로 보인다.
- 키 파일의 줄 끝이 CR 뿐이면 한 줄로 읽혀 키가 다른 값(endpoint)에 들어가고, 쓸 때 다른 키 줄이 사라지던 것. 이제 CR, LF, CRLF 를 모두 줄 끝으로 읽고 그 파일의 줄 끝을 지킨다.
- 프로젝트가 `decisions.json.tmp`, `curate.server.json` 자리에 심은 링크를 따라 프로젝트 밖 파일을 쓰던 것. 이제 무작위 이름의 새 파일에 쓴 뒤 바꿔 넣는다.
- `omc-patch` 인자 없는 apply 의 태그 받기가 시간 제한(120초)에 git 하나만 끝내, git 이 띄운 보조 프로세스(`git remote-http` 등)가 연결을 http 는 30초, TLS 는 300초까지 더 붙들던 것. 이제 시간 제한이나 Ctrl+C 에 그 보조 프로세스까지 함께 끝낸다.
- 인자 없는 apply 가 `installed_plugins.json.omcbak` 자리가 폴더, FIFO, 링크일 때 백업 없이 판을 바꾸고 `완료. 실패 0건.` 이라 하던 것. 이제 판을 바꾸지 않고 `installed_plugins.json 을 바꾸지 않음` 으로 멈춘다.
- fsync 를 받지 않는 파일 시스템(`EINVAL`, `ENOTSUP`)에서 훅을 하나도 패치하지 못하던 것. 이제 디스크로 내리기만 건너뛰고 rename 으로 바꾼다(azure-adapter 와 같은 규칙).
- 태그를 받지 못한 까닭 줄과 `--check` 의 origin 줄, 고정 실패, 고정 해제 실패, origin 을 읽지 못함 줄이 주소의 경로, 조각, `;` 매개변수를 그대로 싣던 것. 이제 기본 상류(GitHub 의 OMC 저장소, scheme 이 있는 주소)는 가린 꼴 그대로(쿼리는 이름 없는 토큰까지 통째로 `?***`), 그 밖의 주소(미러)는 scheme 과 host 까지만 싣는다. git 의 줄에 든 주소는 가리기 전의 주소로 꼴을 정해, 경로나 쿼리 속 `@` 뒤의 글이 host 로 보이지 않는다.
- Windows 에서 마켓플레이스 폴더(남의 저장소 사본)에 든 `git.exe` 가 git 대신 돌 수 있던 것. Windows 는 이름만 준 프로그램을 일하는 폴더에서 먼저 찾는다. 이제 모든 git 을 홈 폴더에서 `-C <마켓플레이스>` 로 돌린다.
- 쿼리 값 가림이 git 이 주소를 닫는 `'` 와 `:` 까지 먹어 고정 실패 줄과 까닭 줄이 깨져 보이던 것.
- 백업 없는 패치를 되돌리는 안내가 판과 이름을 따옴표 밖에, 폴더 경로를 큰따옴표 안에 넣어 `$` 가 든 홈 폴더(PowerShell)에서 다른 경로가 되던 것. 이제 작은따옴표로 감싸고, 작은따옴표가 든 경로는 큰따옴표로, 둘 다 맞지 않으면 명령 없이 경로만 보인다.
- `/progress` 패널이 늦게 온 계획 읽기의 도착 순서에 따라 다른 계획을 보이던 것(검토 문서 둘을 나란히 쓰면 둘째 것이 보이는 등). 이제 읽기를 손댄 순서의 자리에 끼워, 손댄 순서대로 왔을 때와 같은 계획을 보인다. 끝내 오지 않는 읽기는 16개까지만 기다린다. 같은 닿음 뒤에 시작한 다시 읽기 둘(셸 명령으로 계획 파일을 고친 턴)은 늦게 와도 나중에 시작한 쪽이 남는다.
- `/progress` 패널이 TodoWrite 목록을 하나씩 지워 잘라, 2만 개에 3.7초 걸리던 것. 이제 결과가 같은 한 번 자르기다.
- 작업 id 에 제어 글자가 있거나 1만 자를 넘으면 엔진이 그 줄의 key 를 버리던 것. 이제 그런 id 는 엔진이 받는 key 로 바꾼다(보통 id 는 그대로 `k-<id>`). 작업 설명과 진행 문구는 패널이 읽는 4,096자까지만 상태에 둔다(5MB 설명을 그대로 두던 것).
- 엔진의 다시 그리기가 던지면 session.end, turn.start, turn.complete 아래의 훅이 돌지 않을 수 있던 것.
- `tone-compact`, `anti-drm` 의 잠금이 쓰기 실패 뒤, 그 사이 같은 inode 번호를 받은 다른 실행의 잠금을 지울 수 있던 것. 이제 이 실행의 토큰만 든 잠금만 지운다.
- 경로 표시가 글자 위나 둘레에 그리는 표지(취소선, 빗금, 동그라미)를 그대로 두어 `AGENTS.md` 가 다른 이름처럼 보일 수 있던 것. 분해된 이름에서 기호를 만드는 U+0338 은 그대로 둔다.
- 32MiB 를 넘는 AGENTS.md 를 읽어 같은 크기의 `.bak` 를 만들고, 2GiB 를 넘으면 오류로 멈추던 것. 이제 읽지 않고 `32MiB 보다 큰 파일이라 그대로 두었습니다` 로 거부하고 status 도 그렇게 알린다.
- `anti-drm on` 이 설정 자리가 폴더, FIFO, 64KiB 보다 큰 파일, 읽을 수 없는 파일일 때 설정을 다시 주라고 안내하던 것(다시 주어도 거부됨). 이제 옮기거나 권한을 고친 뒤 다시 실행하라고 한다.
- Windows 에서 `tone-compact`, `anti-drm` 이 규칙 파일이나 설정 파일 자리의 폴더로 가는 링크를 새 파일로 바꾸지 못하던 것(Windows 는 그런 링크 위로 이름을 바꾸지 않음). 이제 그 링크를 지운 뒤 바꿔 넣는다. 링크가 가리키던 폴더는 그대로다.
- `banker telemetry status` 가 시도 시각이 지금보다 뒤일 때, 하루가 안 된 마지막 체크가 확인을 쉬게 하는데도 다음 세션에 다시 시도한다고 하던 것. 이제 훅과 같은 규칙으로 말한다.
- `obsidizer` 가 fsync 를 받지 않는 파일 시스템(`EINVAL`, `ENOTSUP`)에서 실행 전체를 멈추던 것. 이제 그 쪽은 디스크로 내리기를 건너뛰고 rename 으로 통째 바꾼다.
- `motion-graphic-setup` 의 RHEL8 블록이 Node 22 원천(AppStream 22 스트림, NodeSource)을 둘 다 갖추지 못해도 배포판의 옛 `nodejs` 를 sudo 로 깔던 것.
- `setup-python` 의 PowerShell 블록이 uv 설치 스크립트의 실패(0 이 아닌 종료)를 알리지 않던 것.
- `vertical-pptx-setup` 의 업스트림 tarball 블록이 받기만 하고 풀기와 정리는 문장으로 남겨, 수백 MB 의 tarball 이 이름 모를 임시 폴더에 남던 것. 이제 블록 하나가 받기, 풀기, 추출, 정리까지 한다. 배포판 경로의 글롭(`$SP/*.rpm`)은 `find` 로 바꾼다(zsh 는 맞는 것이 없는 글롭에서 멈춘다).
- `setup-lsp` 의 Spring Boot LS 블록이 셸에 `set -euo pipefail` 과 EXIT trap 을 남겨, 같은 셸의 다음 실패가 셸을 끝내거나 셸이 끝날 때 다른 `T` 를 지우던 것. 이제 블록이 서브셸에서 돈다.
- `update-banker` 0단계가 `npm ping` 이 실패해도 이어서 `npm view` 로 또 기다리던 것. 이제 ping 이 0 일 때만 부른다.
- 유지보수자용: update-notify 의 FIFO 캐시 시험이 뒤의 체크인을 기다리지 않아 지연에 따라 실패하고, 이미 지운 임시 폴더를 되살리던 것.

## [0.20.4] - 2026-10-21

### Changed
- 유지보수자용: setup-omc-hud 와 payload-mon 의 링크 시험이 Windows 에서도 돈다(폴더는 정션, 파일 링크는 만들 수 있는 계정에서). 시험 빈틈 6묶음을 메운다.
- 유지보수자용: ralph-qa 3단계 검사기의 선형 시간 시험을 꼴마다 CPU 시간으로 재, 동시에 돌려도 흔들리지 않게 한다. scan 예외의 exit 2, 같은 폴더의 두 번째 시도, 상한의 생존 단언 같은 시험 빈틈을 메운다.
- 유지보수자용: 3d-intro 의 Sora 모의 시험 묶음과 특성 시험을 더하고, 복잡도 10 을 넘던 함수 13개를 동작 그대로 나눈다. 미리보기 확인 시험이 위쪽 폴더의 `node_modules/playwright` 에 걸리지 않게 한다.
- 유지보수자용: smoke 와 gen-skill-changes 시험의 npm 캐시와 로그를 임시 폴더로 둔다(실제 `~/.npm` 에 쓰지 않음). 지침 토글과 a4p 시험의 빈틈(남의 파일로 가는 규칙 링크, 바꿔치기 순서, Windows 의 링크 시험, 파이썬 3.9 바닥)을 메우고 50줄 넘는 시험 함수를 나눈다.
- 유지보수자용: lineage 의 `redact`, `render_markdown`, `render_rows`, `main` 을 동작 그대로 작은 함수로 나눈다(특성 시험 20개, 나누기 전 코드로 구한 골든 해시, 차등 비교). CPU 를 쓰는 lineage 시간 상한 시험 8개는 CPU 시간으로 재 부하에서 흔들리지 않게 하고, smoke 는 실패한 lineage 시험의 이름을 보인다. 캐시 읽기 64KiB 경계, LF 쓰기, 숫자 도구 이름의 시험 빈틈을 메운다.
- README 와 PRIVACY 에 오프라인 절을 둔다. 네트워크가 필요한 스킬과 네트워크 없이 끝나는 모습, 세션 시작 훅이 실패 뒤 하루 쉬는 것, 훅은 `HTTPS_PROXY` 를 따르지 않는다는 것을 적는다.
- 유지보수자용: smoke 에 오프라인 단언을 더한다. 내려받기 전 원천 확인, 파이프로 바로 실행 금지, 시간 제한과 정체 감지, 개인 임시 폴더, 확인 명령의 홈 폴더 실행과 머리만 받기, setup-mcp 오프라인 등록, audit-security 와 deep-research 의 결과 판정이다.
- 유지보수자용: 마지막 정리 묶음의 시험 빈틈을 메운다. setup-omc-hud 설치 스크립트의 갈래 다섯, omc-patch 의 검토자 변이 일곱, ralph-qa 프로브의 지킴 둘, lineage 의 나누기 뒤 지킬 것 다섯, smoke 의 airgap 단언 일곱(줄 이음 파이프, `env` 를 거친 셸, 맨 curl 주소, 원천 호스트마다 확인 등). progress-plan 시험의 날 숨은 글자를 이스케이프 꼴로, verify-intro 와 a4p 시험이 실제 HOME 에 쓰지 않게 한다. pwsh 를 부르는 시험은 임시 HOME 에서 텔레메트리와 업데이트 확인을 끄고 돌고(그 고정물을 지키는 시험 포함), omc-patch 시험은 개발자의 askpass 도우미를 부르지 않는다.

### Fixed
- `setup-omc-hud` 설치 스크립트가 이전 statusLine 명령을 알리는 줄에서 방향 제어 같은 보이지 않는 글자를 그대로 찍던 것. `?` 로 바꾼다.
- 설치 스크립트가 `settings.json` 을 제자리에 덮어써, 중간에 끊기면 반쯤 쓴 파일이 남을 수 있던 것. 이제 새 파일로 바꿔 넣는다(심볼릭 링크면 링크가 가리키는 파일). 새 파일로 바꿀 수 없는 파일, 하드 링크인 파일, 새 파일이면 소유자나 그룹이 바뀌는 파일은 전처럼 제자리에 쓴다. 디스크가 가득 차 새 파일을 쓰지 못하면 원래 파일을 그대로 둔다.
- 래퍼 v4 가 형제 파일 자리에 같은 이름의 폴더가 있으면 그것을 불러오려다 상태표시줄 대신 오류를 내던 것. 이제 일반 파일이 있는 자리를 쓴다.
- 다른 스크립트가 링크 경로로 래퍼 v4 를 불러오면 링크 옆의 로더를 찾지 못하던 것. 이제 설정 폴더의 `hud/` 도 찾는다.
- `CLAUDE_CONFIG_DIR` 가 상대경로면 래퍼의 계정 표시가 지금 작업 폴더 기준이던 것. 이제 Claude Code 를 시작한 폴더(statusline 입력의 `workspace.project_dir`) 기준으로 읽는다.
- `payload-mon` 이 모듈 사본을 쓰는 사이 사본 폴더가 링크로 바뀌면 그 너머에 쓰고도 성공이라 하던 것. 이제 거부하고 쓴 사본을 거둔다.
- `omc-patch` 되돌리기가 `scripts/` 없는 판 폴더나 객체인 고정 기록 `host` 에서 처리하지 못한 오류로 멈추던 것. 쓰기 전용 `hooks.json` 을 "쓰지 못함" 이라 하거나 그 되돌리기를 "완료" 라 하던 것도 고친다.
- `omc-patch` 되돌리기가 낡은 `.omcbak` 으로 새 원본을 덮던 것(같은 판 폴더에 새 원본이 깔린 뒤). 이제 알리고 그 파일을 실패로 세며, 적용은 백업을 지금 원본으로 바꾼다. 적용은 읽을 수 없는 백업이 있으면 그 파일을 패치하지 않고 `읽지 못함: <이름> 의 백업 (<코드>)` 으로 알린다(전에는 "쓰지 못함" 이라 했다).
- `omc-patch` 가 활성 판을 확인하지 못해 추정한 판에 적용하던 것과, 그때 `--check` 가 "모두 적용" 이라 하던 것. 이제 적용은 훅을 건드리기 전에 멈추고 `--check` 는 종료 1 이다.
- `omc-patch --check` 가 못 읽은 훅을 "다시 실행" 으로 안내하고 종료 0 이던 것(이제 종료 1). 못 읽거나 JSON 이 아닌 고정 기록에도 옛 URL 칸이 있다고 단정하던 것.
- `omc-patch` 출력에서 비밀번호에 날 `/` 가 든 URL 이 가려지지 않던 것과, 고정 해제 실패 줄에 사용자 이름이나 비밀번호 조각이 나오던 것. 이제 `//` 뒤 마지막 `@` 까지 가린다. 경로에 `@` 가 든 URL 은 호스트도 가려진다.
- 패치한 훅의 import 가 10초 시간 제한에 걸려도 아무 기록이 없던 것. 이제 훅의 stderr 에 한 줄 남긴다. 패치한 훅의 바이트가 바뀐다. 이미 패치한 훅은 그대로 `적용됨` 으로 보인다. 새 헬퍼는 되돌린 뒤 다시 적용하거나 새 OMC 판에 적용할 때 들어간다. stderr 를 읽는 쪽이 닫혀 그 줄을 쓰지 못해도 훅은 하던 일을 이어 가고 종료 코드는 그대로다.
- 고정 기록의 `version` 이 패치한 판이 아니던 것, 못 읽은 옛 기록의 하드 링크 다른 이름을 알리지 않던 것, 훅과 `hooks.json` 의 백업 자리가 일반 파일이 아닐 때(FIFO, 폴더) 백업 없이 "완료" 라 하던 것, 시험용 `OMC_PATCH_INSTALLED` 를 적용도 받던 것(이제 `--check` 만), 임시 파일과 기록 폴더가 만들 때 기본 권한이던 것.
- 인자 없는 적용의 판 전환 줄이 바꾸기 전 판을 잘못 적던 것, 마켓플레이스 폴더나 git 이 없어도 태그를 찾을 수 없다고 알리던 것, `installed_plugins.json` 의 거짓 값에서 이유 없이 멈추던 것.
- 손 복구 안내가 헬퍼 이름만 보고 무관한 파일에 덮어쓰라 하던 것. 이제 링크 너머 파일이 지금 이 도구가 만드는 패치본과 같을 때만 덮어쓰라 하고, 아니면 같지 않거나 읽어 확인할 수 없다고 알린다.
- `omc-patch` SKILL 의 PowerShell 블록이 Windows PowerShell 5.1 의 한글 사용자 폴더에서 깨지던 것, 다른 이름 찾기 안내가 범위 없이 찾던 것, 임시 tar 이름이 정해지지 않던 것, 홈 폴더가 링크면 다른 이름 찾기가 아무것도 찾지 못하던 것.
- `ralph-qa` 2단계가 목록 밖 자료를 외부 좌석에 싣던 길들. 관련 코드 범위에 출처 확인이 없던 것, 이름에 줄바꿈이 든 새 파일이 목록 비교를 통과하던 것, 사용자의 `diff.context`, `diff.interHunkContext`, `GIT_DIFF_OPTS` 가 문맥을 늘리던 것. 이제 관련 범위는 추적 파일이나 목록의 새 파일에서만 `=== <파일>:<시작>-<끝>` 머리 줄과 함께 떼고, 줄바꿈 든 이름에서 멈추며, 문맥은 3줄이다.
- `ralph-qa` 2단계에서 attributes 의 `diff` 속성이 바이너리 파일을 글로 펼치면 그 바이트가 나가던 것. 이제 diff 에 NUL 바이트가 있으면 붙이기 전에 멈춘다. `-diff`, `binary` 로 가려 둔 파일은 그대로 가려진다.
- `ralph-qa` 2단계가 split index 저장소의 `.git` 에 공유 인덱스 파일을 남기던 것.
- `ralph-qa` 3단계 검사기가 `*_FILE` 키가 앞에 있는 줄이나 `env`, `docker -e` 의 `KEY=값` 낱말 비밀번호를 놓치던 것(0.15.0 은 잡던 꼴 포함), SKILL 이 시키는 가림 `[REDACTED]` 를 다시 잡아 가림과 재검사가 끝나지 않던 것. 값에 붙은 가림은 계속 잡는다.
- `ralph-qa` 프로브가 TOML 따옴표 키의 이스케이프(`"sandbox\u005Fmode"`)를 풀지 않아 관리 파일의 거부와 MCP 끄기를 놓치던 것. 이제 그런 설정이면 codex 좌석을 세우지 않고, 끝까지 못 읽은 설정은 파일과 줄을 알린다. opencode 의 models.dev 사본이 비었을 때 그 까닭도 알린다.
- `ralph-qa` 의 gemini 기록 정리가 두 프로젝트 폴더가 같은 이름을 가진 사용자 기록 폴더를 지우던 것.
- `ralph-qa` 5단계 상한(`timeout -k 10 600`)이 TERM 을 견딘 작업 프로세스를 남기던 것. 이제 `timeout -s KILL 600` 이다. Git Bash 에서 Windows 의 `timeout` 이 잡히면 `/usr/bin/timeout` 을 쓴다. 6단계는 끊긴 실행의 opencode 세션을 링크를 푼 경로(macOS `/private/var`)와 Windows 경로 꼴로도 찾는다.
- `ralph-qa` 의 PowerShell 2단계가 bash 와 달라 보낼 수 없던 것(`unsent.md`, 기준 파일, 닫는 표지, BOM 없는 쓰기, `[ ]` 든 경로의 `2>`, Windows PowerShell 5.1 의 UTF-16 err 파일). "보낼 diff 가 없다" 갈래에 따를 명령이 없던 것, 긴 목록과 따옴표로 찍힌 이름의 안내, 512 KiB 상한의 범위(나누기 전 전체)와 분할 절차, 출처 독립 좌석이 보내지 않은 새 파일 목록을 받지 못하던 것.
- `3d-intro-build` 에서 Sora 가 제출을 계속 429 로 거절하면 "요청 형식 오류(설정을 고침)" 로 알리고 서버의 `Retry-After` 를 무시하던 것. 이제 kind `rate`(만든 job 없음)로 멈추고, 기다림은 `Retry-After`(1초에서 10분)를 따른다. `Retry-After` 가 `maxRateWaitMs`(기본 120초)보다 길면 기다리지 않고 바로 `rate` 로 멈춘다(`err.retryAfterMs`).
- WAN 제출이 풀이 모르는 코드의 5xx 를 받으면 다른 키로 다시 제출하던 것(task 가 생겼다면 두 번 과금). 이제 `submit_unknown` 으로 멈춘다.
- 영상을 받는 도중이나 API 응답을 읽는 도중 연결이 끊기면, 다시 받지 않고 바로 실패하거나 빈 200 으로 보던 것. 이제 연결 오류로 보고 내려받기는 다시 받는다. 이미지 생성의 v1 응답이 끊기면 classic 경로로 다시 호출해 두 번 과금될 수 있던 것도 막는다.
- Azure 요청에 시간 제한이 없어 응답하지 않는 서버에 약 300초씩 매달리고, 폴링이 "30분" 이라면서 몇 시간을 기다릴 수 있던 것. 이제 요청마다 상한(API 120초, 내려받기 600초, 이미지 생성 300초)이 있고, WAN, Sora 폴링은 정한 시간에 끝나며 끝 문구는 실제로 폴링한 시간을 말한다.
- Node 22, 24 에서 `NODE_USE_ENV_PROXY=1` 이나 `--use-env-proxy` 를 켜면 이 기기의 `http://` 로 보내는 키가 env 프록시를 거쳐 평문으로 나가던 것. 이제 보내기 전에 막는다(`EPROXYKEY`). `NO_PROXY` 에 그 호스트나 `호스트:포트` 를 적으면 직접 보낸다. 영상 단계는 그런 WAN 항목을 건너뛰고, 모두 그렇거나 Sora endpoint 가 그렇다면 Sora 로 넘어가지 않고 `invalid_request` 로 멈춘다.
- `persistCreds` 가 키 파일의 주석, `export` 줄을 지우고 제자리에 써서, 중간에 끊기면 잘린 키 파일이 남을 수 있던 것. 이제 바꿀 이름의 줄만 바꾸거나 끝에 더하고(다른 인코딩의 글자와 줄마다의 줄 끝은 바이트 그대로), 새 파일로 통째 바꿔 써서 오류로 끊기면 원래 파일이 남는다. 하드 링크, 소유자가 다른 파일, 새 파일을 만들 수 없는 폴더의 파일은 전처럼 제자리에 쓴다. 홈 키 파일과 설정 파일의 링크는 가리키는 파일에 쓰고, 그 밖의 키 파일이 링크면(저장소가 함께 가져올 수 있는 프로젝트 키 파일) 쓰지 않는다. 폴더, 파이프, 빈 링크는 거부한다. `fsync` 를 못 하는 파일 시스템(EINVAL, ENOTSUP)에서도 새 파일로 바꿔 넣는다.
- 미리보기와 검토 서버가 보내는 사이 줄어든 파일의 연결을 열어 둬 브라우저가 기다리던 것, 검토 서버가 링크 검사와 열기 사이에 바뀐 경로의 파일을 보내던 것.
- 리다이렉트를 거부한 제출을 "연결이 끊겼다" 로 알리던 것, `prompts.md` 가 `createVideo` 를 직접 부르게 안내하던 것, 셋업 SKILL 의 설치 폴더 문장이 앞 절과 다르던 것, 비용 승인 안내가 키 소진만 말하던 것, FAILED task 재제출이 과금되지 않는다는 확인하지 못한 전제를 사실처럼 적던 것.
- 셋업 프리플라이트가 요청 시간 초과를 `(23)` 으로 찍던 것. 이제 `TimeoutError` 다.
- `/progress` 의 검토 문서(약한 계획)를 같은 문서의 늦게 온 옛 읽기나 다시 읽기가 새 글로 덮던 것(0.19.1 에서 생김). 없는 작업 id 를 읽을 때마다 쌓이던 표지는 1,000개까지만 둔다(패널의 작업 표지는 그대로). 작업 id 와 모르는 상태 이름이 정화 없이 그려져, `constructor` 같은 이름이 함수 글로 나오던 것.
- 텔레메트리의 응답 본문 수집이 한도를 1바이트 넘는 응답에서 결과를 두 번 넘기던 것.
- tone-compact, anti-drm 이 Codex 잠금 파일을 만든 뒤 쓰기나 닫기에서 네트워크 공유의 ESTALE 을 받으면 빈 잠금이 남아, 1분 동안 이 실행과 다른 실행, 다른 스킬이 "다른 banker 지침 작업이 끝나지 않아" 로 거부하던 것. 이제 그 잠금을 거두고, 거두지 못하면 ESTALE 을 알린다.
- 백업 자리(`<파일>.tone-compact.bak`, `<파일>.anti-drm.bak`)에 폴더가 있으면 Windows 는 "쓸 권한이 없어", POSIX 는 종료 2 의 "예기치 못한 오류" 로 끝나던 것. 이제 두 OS 모두 종료 1 과 "일반 파일이 아니라 그대로 두었습니다".
- anti-drm `on` 이 설정 파일 오류에 "config 로 다시 만드세요" 라 안내해 켜기를 두 번 하게 하던 것. 이제 금지 확장자와 대체 확장자를 `on` 에 함께 주라고 안내한다.
- `lineage` 3.0.9: `!` 명령 뒤 Claude Code 가 쓴 출력 턴을 "검토자가 뺀 사용자 입력 턴" WARN 에 세던 것. 이제 Claude Code 가 쓰는 두 꼴(`<bash-stdout>` 블록 뒤 `<bash-stderr>` 블록, 실패하면 `<bash-stderr>` 블록 하나)만 가리기 전 글로 보고 빼며, 그 밖의 사용자 글은 그대로 센다.
- `lineage` 가 3.0.8 에서 쪼갠 키를 이어 가리도록 바뀐 뒤에도 그 전에 만든 규칙 요약 캐시와 검토 결정 캐시를 다시 써, 키 조각이 새 페이지(`--rulebase` 페이지와 그 게이트 샘플, 기본 흐름의 검토자 요약)에 실리던 것. 요약기 버전이 4 가 되어 규칙 요약은 한 번 새로 만들고, 쪼갠 키가 든 턴은 한 번 다시 검토한다.
- `lineage` 페이지 제목(`<title>`, `<h1>`)의 방향 제어 글자가 날것으로 들어가던 것. 이제 본문처럼 `[U+202E]` 같은 표지로 넣는다.
- `lineage` SKILL 이 `--rulebase` 를 "2.x 동작" 이라 하고 비밀 없는 턴은 2.x 와 같다고 하던 것(검토자 패턴과 방향 제어 표지로 다를 수 있음), 묶음이 에이전트 이름과 세션 이름을 그대로 둔다고 하던 것(키워드를 가림), 출력 파일명이 비밀 모양 슬러그에서 sid 로 바뀌는 것을 적지 않던 것, 3.0.2 의 `.txt` 요약 캐시를 아직 읽는다고 하던 것.
- 네트워크가 없는 PC 에서 세션을 열 때마다 업데이트 확인과 체크인을 다시 시도하던 것. 이제 실패한 시각을 남기고 24시간 동안 다시 시도하지 않는다. `banker telemetry status` 는 마지막 시도와 실패를 보이고, 확인에 성공한 적이 없으면 "비교 불가 (확인에 성공한 적이 없어 최신 버전 정보 없음)" 라 한다. 캐시 파일이 `null` 이면 `telemetry status` 가 오류로 끝나던 것도 고친다.
- `update-banker` 가 레지스트리에 닿지 못해도 npm 캐시의 옛 판을 최신으로 읽던 것. 이제 먼저 `npm ping` 으로 보고, 닿지 못하면 어느 채널도 바꾸지 않고 멈춘다. `npm view` 는 재시도 대기(약 70초) 없이 끝난다. ping 에 답하지 않는 사내 미러는 빈 캐시로 한 번 더 묻는다. npm 명령은 홈 폴더에서 불러 지금 폴더에 있는 프로젝트의 `.npmrc`(레지스트리, 토큰)를 따르지 않는다.
- 설치 스크립트를 받아 셸로 바로 넘기던 곳(setup-node, setup-python, motion-graphic-setup, setup-sandbox)이 받기에 실패해도 종료 0 으로 성공처럼 보이던 것. 이제 개인 임시 폴더에 받고 받았을 때만 실행한다. setup-node 는 nvm 판을 알 수 없으면 멈추고, nvm 이 깔렸을 때만 셸 설정에 줄을 더한다.
- 내려받는 설치 스킬 17개와 `/banker:setup` 이 네트워크 없는 곳에서 명령마다 기다리던 것(npm 은 약 70초, curl 과 git 은 끝없이). 이제 먼저 원천에 10초 안에 닿는지 보고, 닿지 않으면 그 원천에서 받는 단계는 하지 않고 "오프라인이라 설치하지 않음" 으로 알린다. OS 패키지 관리자 단계는 자기 미러를 쓰므로 그대로 시도한다. npm 이 아직 없는 새 PC 는 오프라인이 아니라 확인하지 못한 것으로 본다. 사내 미러는 그 미러로 본다. npm 은 홈 폴더의 npm 설정(`npm ping` 에 답하지 않으면 그 스킬의 패키지를 빈 캐시로 한 번 더 물음), pip 은 자기 설정의 색인이고, 색인 주소의 사용자 정보(`사용자:토큰@`)는 떼고 묻는다. `/banker:setup` 의 확인은 알림으로만 쓰고, 건너뛸지는 각 스킬의 확인이 정한다. 남은 curl, wget, git clone 에는 시간 제한이 있고, 큰 파일은 총 시간 대신 정체를 감지해 느려도 받는 중이면 끊지 않는다.
- tmux, jdtls, Spring Boot LS, LibreOffice 를 정해진 `/tmp` 이름으로 받아, 다른 사용자가 먼저 둔 파일을 풀거나 root 로 빌드할 수 있던 것. 이제 개인 임시 폴더에 받는다. `plantuml.jar` 는 다 받았을 때만 그 이름을 얻어, 끊긴 조각이 설치된 것으로 보이지 않는다. setup-python 의 PowerShell 은 GUID 이름의 새 폴더에 받는다. vertical-pptx-setup 은 LibreOffice 자동화 프로파일도 개인 임시 폴더로 안내한다(짐작할 수 있는 `/tmp` 이름이면 남이 먼저 만든 프로파일로 돌 수 있음).
- setup-mcp 의 `npx -y` 서버가 네트워크 없는 곳에서 세션마다 약 70초 뒤 실패하던 것. 이제 오프라인 경로를 적는다. 판을 고정해 설치한 실행 파일을 직접 등록하고(같은 이름의 옛 등록은 먼저 지움), 네트워크 서비스인 서버(context7, fetch, tavily)는 등록하지 않는다.
- 3d-intro-setup, motion-graphic-setup 이 `ffmpeg-static` 을 오프라인 폴백으로 안내하던 것(npm 설치라 네트워크가 필요하다). 오프라인이면 미리 받아 둔 ffmpeg 를 `FFMPEG_PATH` 로 준다.
- motion-graphic 이 hyperframes 를 `npx` 로만 불러, 네트워크가 없으면 설치 확인이 약 70초 뒤 "미설치" 로 읽히던 것. 이제 전역 설치가 있으면 그것을 부르고, `npx` 는 네트워크 확인 뒤에만 쓴다. setup-stitch 는 Stitch 가 네트워크 없이 쓸 수 없는 원격 서비스라고 적는다.
- audit-security 가 네트워크 없이 돈 스캔(오류뿐인 JSON, 빈 결과)을 취약점 0건으로 셀 수 있던 것. 이제 출력이 JSON 이고 분석한 대상이 1개 이상일 때만 결과로 읽는다. 아니면 리포트 Unknown 에 "미커버(네트워크 없음 또는 대상 없음)" 와 종료 코드, stderr 첫 줄을 적는다. 오프라인 DB 로 돌리면 DB 의 기준일을 적는다.
- audit-security 가 도구 결과를 감사 대상 저장소 안의 `.audit/` 에 두라고 안내해, 저장소가 그 자리에 심은 링크를 따라 남의 파일을 덮을 수 있던 것. 이제 저장소 밖의 작업 폴더(`RESEARCH_DIR`, 없으면 개인 임시 폴더)에 두고 그 경로를 리포트에 적는다.
- deep-research 가 웹 도구가 모두 실패해도 출처 없는 보고서를 내던 것. 이제 "웹 조사 불가" 로 끝낸다. ultra-chain 은 그 단계를 skipped(네트워크 없음)로 남기고, 주장이 0개면 조사 게이트를 지나지 않는다. ultra-interview 도 검색 호출이 모두 실패하면 조사하지 못했다고 보고한다.
- `omc-patch` 의 인자 없는 적용이 연결만 받고 답하지 않는 origin(연결을 붙잡는 방화벽, TLS 블랙홀)에서 끝없이 멈추던 것. 이제 태그 받기를 120초에 끊고(받는 속도가 초당 1000바이트 밑으로 30초면 git 이 먼저 끊음) 자격 증명을 터미널에서 묻지 않는다. 태그가 없으면 받지 못한 까닭(시간 초과, git 의 오류 줄, 이 도구가 고정한 origin)을 함께 알린다. origin 에 사용자 정보가 있거나, git 의 오류 줄에 사용자 정보가 든 주소가 남거나(전역 `insteadOf` 가 더한 것), 프록시 주소의 사용자 정보에 날 `/` `?` `#` `\` 가 있으면 git 의 오류 문구는 싣지 않고 종료 코드만 알린다(그런 주소에서는 curl 이나 git 의 문구에 사용자 이름과 비밀번호 조각이 실릴 수 있음). 스킬은 `--no-update` 만 써 이 길을 지나지 않는다.
- `ralph-qa` 2단계의 관련 코드 범위가 추적한 링크, 목록에 적은 새 링크, 링크인 폴더 아래의 파일을 따라 저장소 밖 내용을 싣던 것. 이제 그런 파일에서는 떼지 않고 멈춘다. PowerShell 의 목록 확인이 `./` 로 시작하는 줄에서 멈추던 것(bash 는 통과)도 고친다.
- `ralph-qa` 의 gemini 기록 정리가 두 프로젝트 폴더가 같은 이름을 주장해 지우지 않은 기록 폴더를 알리지 않던 것. 이제 JSON 의 `skipped` 와 stderr 한 줄로 알린다.
- `ralph-qa` 프로브의 알림이 이스케이프 따옴표 키를 까닭으로 말하지 않던 것, models.dev 사본이 비었을 때 오프라인에서는 돌아오지 않는다는 것을 말하지 않던 것.
- `3d-intro-setup` 의 `.gitignore` 줄이 강제로 끊긴 쓰기가 남긴 키 사본(`.env.3d-intro.local.<hex>.tmp`)을 무시하지 못하던 것, 줄 끝 없는 마지막 줄에 붙어 그 줄의 규칙(예: `.env`)을 깨던 것. 이제 `.env.3d-intro.local*` 줄을 줄을 바꾼 뒤 더한다. `.gitignore` 나 프로젝트 키 파일이 링크면(저장소가 심은 링크로 그 저장소의 `.git/config` 같은 파일에 줄이 붙지 않게) 쓰지 않고 알린다.
- `pollVideo` 를 `intervalMs: 0` 과 `timeoutMs` 없이 부르면 서버에 묻지 않고 null 을 내던 것. 이제 마감 하한 120초로 묻는다. `pollVideo`, `wanPollTask` 가 보내기 전에 막힌 키(EINSECURE, EPROXYKEY)로 마감까지 헛 폴링하던 것도 이제 바로 끝낸다.
- 미리보기와 검토 서버가 NTFS 의 64비트 파일 ID 를 Number 로 견줘 다른 파일을 같다고 볼 수 있던 것. 이제 BigInt 로 견준다.
- `azFetch` 결과의 `error` 가 원래 오류 그대로라 키를 인용한 메시지(undici 의 머리 값 오류)를 호출자가 찍으면 키가 보이던 것. 이제 `name`, `code`, `cause.code` 만 담는다.
- 시계가 되돌려진 PC 에서 미래 시각의 업데이트 확인 기록이 그 시각까지 확인과 체크인을 멈추던 것. 이제 지금보다 뒤의 시각은 쉼으로 세지 않는다.
- 설치 스킬의 PyPI 확인(bash)이 색인 주소의 경로나 질의에 든 토큰을 curl 인자에 실어 같은 PC 의 다른 사용자가 `ps` 로 볼 수 있던 것. 이제 주소를 curl 의 표준 입력 설정으로 넘긴다. Windows PowerShell 의 확인은 사용자 정보를 뗀 주소를 `curl.exe` 인자로 준다. pip 이 설정을 읽지 못하면(pip 이 없거나 10 미만) 그렇게 알린다.
- 설치 스킬과 문서 스킬의 `python -c`, `python -m`, 표준 입력 스크립트가 지금 폴더를 import 경로 맨 앞에 둬, 남의 저장소 폴더에서 그 저장소의 `pip/`, `json.py`, `pptx.py` 를 사용자 권한으로 실행할 수 있던 것. 이제 홈 폴더에서 실행한다(읽는 파일은 절대 경로).
- audit-mock 이 작업 폴더로 감사 대상 저장소 안의 `.audit/` 를 안내하던 것(audit-security 와 같은 결함). 이제 저장소 밖의 작업 폴더를 쓴다.
- setup-lsp 의 Spring Boot LS 폴더 비우기가 zsh 에서 빈 폴더의 `*` 에 "no matches found" 로 멈추던 것.
- 내려받는 원천인데 설치 스킬의 확인 줄이 없던 넷(nvm 판 조회의 `api.github.com`, Spring Boot LS 의 VSIX 호스트 둘, RHEL 의 NodeSource 저장소)에 확인 줄을 더한다.
- `lineage` SKILL 이 "요약기를 고치면 캐시가 자동 무효화된다" 고 하던 것(요약기 버전을 올릴 때만 맞음). 이제 요약기나 가림을 바꾼 판은 `SUMMARIZER_VERSION` 을 올린다고 적는다.

## [0.20.3] - 2026-10-20

### Changed
- 유지보수자용: 시험 빈틈 9개(CRLF 설치본 재설치, 블록 정규식 동일성, BOM 이 붙은 `settings.json` 의 오류 위치 등)를 메운다.

### Fixed
- `claude-update-last` 의 `on`, `off` 가 BOM 으로 시작하는 래퍼를 "node --check 실패" 로 거부하던 것. 그 래퍼는 node 로 정상 실행된다.
- 래퍼 파일만 다른 폴더로 링크하면(dotfiles 등) 상태표시줄에 Node 오류만 나오던 것. 설치 스크립트는 로더(`omc-hud.mjs`)를 링크 옆에 쓰는데, 래퍼 v4 는 링크가 가리키는 파일 옆에서만 찾았다. 이제 두 자리를 모두 찾는다. `setup-omc-hud` 를 다시 설치하면 적용된다. 0.20.2 의 "링크 래퍼의 PL 칸" 고침은 로더도 링크가 가리키는 폴더에 있을 때만 효과가 있었다.
- `NODE_OPTIONS=--preserve-symlinks-main` 이면 링크한 래퍼에서 `PL:` 칸이 사라지는데 payload-mon `status` 는 켜짐이라 하던 것. 이것도 `setup-omc-hud` 를 다시 설치하면 적용된다.
- `setup-omc-hud` 의 렌더 확인이 상태표시줄 대신 Node 오류가 나올 때 `[..]` 와 Node 내부 머리글(`node:internal/...`)만 보이던 것. 이제 `[!!]` 와 `Error` 줄을 보인다. 상태표시줄 명령이 실패할 때도 `Error` 줄을 먼저 보인다.
- 렌더 확인이 OMC 가 입력 없이 아무것도 내지 않을 때와, 옛 판이 그리는데 설치한 판이 오류 없이 돌 때 "OMC 설치 탓" 으로 단정하던 것. 이제 `[..]` 로 본 것만 알린다.
- 렌더 확인이 PATH 앞쪽의 실행할 수 없는 `node` 파일을 골라 확인을 건너뛰던 것. 이제 셸처럼 다음 것을 쓴다. Windows 에서 `node.cmd` 만 있을 때 "node 없음" 으로 알리던 것도 고친다. 이제 Git Bash 가 그것을 돌리지 못한다고 알린다.
- 렌더 확인이 OMC 출력의 제어 글자(터미널 제어 순서 등)를 그대로 찍던 것. `?` 로 바꾼다.
- 짝 없는 payload-mon 표시 줄이 많이 든 큰 래퍼에서 설치 스크립트와 payload-mon 이 수십 초 걸리던 것(2MB 에 28초).
- 블록 안쪽을 손으로 고친 래퍼를 다시 설치할 때 백업 없이 바꾸던 것. 도구가 쓴 그대로의 블록만 다를 때만 백업을 건너뛴다.
- `payload-mon` 이 링크인 사본 폴더(`payload-mon/`) 너머에 모듈 사본을 쓰고 `off` 때 지우던 것. 이제 `on` 은 거부하고 이유를 알리며, `off` 는 그 안을 지우지 않고 그렇다고 알린다. `status` 도 `on` 을 권하는 대신 이유를 적는다.

## [0.20.2] - 2026-10-19

### Added
- `setup-omc-hud` 설치 스크립트가 끝에 상태표시줄 래퍼를 입력 없이 한 번 돌려, OMC 를 불러오는지와 어느 판이 그리는지 알린다(`Render check`). 새 OMC 판이 불러오기에 실패해 옛 판으로 넘어가면 그 이유와 함께 알린다. 네트워크는 쓰지 않고, 설치 결과(종료 코드)는 바꾸지 않는다.

### Changed
- 유지보수자용: payload-mon `status` 의 모듈 사본 없음 분기와 래퍼 v4 판별 꼴(주석의 `PL:` 글자)을 시험하고, 난수 대체 시험의 주석을 바로잡는다.

### Fixed
- `setup-omc-hud` 를 다시 설치할 때마다 래퍼와 `settings.json` 의 백업이 하나씩 쌓이던 것. payload-mon, claude-update-last 블록만 다른 래퍼와 바뀌는 내용이 없는 `settings.json` 은 이제 백업하지 않는다.
- `setup-omc-hud` 설치 스크립트가 빈 `settings.json` 을 "JSON 객체가 아님" 으로 거부하던 것. Claude Code 처럼 `{}` 로 읽는다.
- `setup-omc-hud` 설치 스크립트가 주석이나 끝 쉼표가 든 `settings.json` 을 거부할 때 이유를 말하지 않던 것. 이제 그 이유와, Claude Code 도 이 파일을 읽지 못한다는 것을 알린다. Node 가 위치를 알려 주면 줄과 칸도 적는다. 파일 내용은 출력에 넣지 않는다.
- `payload-mon` 의 `on`, `off` 가 BOM 으로 시작하는 래퍼를 "node --check 실패" 로 거부하던 것. 그 래퍼는 node 로 정상 실행된다.
- `payload-mon` 블록이 CRLF 래퍼에 LF 줄끝으로 들어가던 것. 이제 래퍼의 줄끝을 따른다. 편집기가 래퍼 전체를 CRLF 로 저장한 뒤 `status` 가 "켜짐이 불완전" 이라 하던 것도 고친다. Windows 에서 Git 기본 설정으로 받은 설치본이 이런 꼴일 수 있다.
- 래퍼 파일만 다른 폴더로 링크하면(dotfiles 등) 래퍼 v4 의 `PL:` 칸이 보이지 않는데 `on` 과 `status` 는 PL 칸을 안내하던 것. 모듈 사본을 링크가 가리키는 파일 옆에 둔다. 0.20.1 로 켠 이런 설치는 `status` 가 불완전으로 알리고, `on` 한 번으로 고쳐진다.

## [0.20.1] - 2026-10-19

### Changed
- 유지보수자용: 암호 모듈이 없을 때의 난수 시험이 정확한 출력을 단언하고, 업데이트 확인과 체크인의 시험이 흉내가 `node:crypto` 를 가로챘는지 스스로 확인한다.

### Fixed
- `payload-mon` 의 `on` 과 `status` 가 래퍼 v4 에서도 "8MB 이상이면 ctx 옆에 표시" 라고 안내하던 것. v4 는 크기를 `PL:` 칸에 늘 보이므로 이제 그렇게 안내한다. `status` 는 켜져 있을 때만 어디에 보이는지 적는다. 옛 래퍼의 `on` 안내는 그대로다. README 의 payload-mon 설명도 고친다.

## [0.20.0] - 2026-10-19

### Changed
- `setup-omc-hud` 가 상태표시줄 파일을 내려받지 않고 스킬에 든 파일(`skills/setup-omc-hud/assets/`)로 설치한다. 모든 OS 에서 `node assets/apply-hud.mjs` 한 명령이고, 네트워크가 없어도 끝까지 된다. 예전에는 GitHub 의 omc_hud 저장소에서 OS 별 스크립트를 받아, 원본이 바뀌면 설치 결과도 말없이 바뀌었다.
- 설치 스크립트는 설정 폴더 경로의 공백과 `settings.json` 앞의 BOM 을 처리하고, 손으로 고친 래퍼와 HUD 설정은 `.backup.<시각>` 으로 남긴다. 백업은 원본의 바이트와 권한을 그대로 두고, statusLine 의 다른 필드(`padding` 등)는 남긴다.
- 설치 스크립트는 `settings.json` 이 JSON 객체가 아니거나, OMC 가 없거나, 설정 폴더 경로에 셸이 해석하는 글자(`"`, `$`, 백틱, `%`, `\`, 줄바꿈)가 있거나, 쓸 수 없는 파일이 있으면 아무 파일도 바꾸지 않고 멈춘다(종료 1). 예기치 못한 오류로 중간에 멈추면 종료 2 로 알린다.
- 첨부 HUD 설정은 OMC 출력을 8줄까지 둔다. 3줄이면 에이전트가 하나만 돌아도 갱신 안내와 함께 상세 줄이 `... (+N lines)` 로 접혔다.
- 상태표시줄 래퍼가 v4 로 바뀐다. 첫 줄은 `<model>/<effort>|5h:<pct>/<reset>|wk:<pct>/<reset>|<mm>:<pct>/<reset>|think|PL:<mb>M|se:<hours>h|ctx:<pct>%|🤖<agents>|🔧<tools>|⚡<skills>|<cwd>|<account>|<branch>|claude<cur>→<new>` 이고, 둘째 줄부터 에이전트 목록 같은 상세 줄이 붙는다. 화면 폭을 넘으면 칸 사이에서 접는다. OMC 와 Claude Code 의 갱신 안내 줄, OMC 판 표시는 보이지 않는다.
- `setup-omc-hud` 는 설치할 때마다 payload-mon 을 켠다. `PL:` 칸이 payload-mon 의 크기 계산 모듈을 쓰기 때문이다. 예전에는 켜져 있던 경우만 다시 켰다.
- `setup-omc-hud` 의 Claude 갱신 안내 블록 단계를 뺀다. 새 래퍼가 안내를 줄여 직접 맨 끝에 둔다. 인자 `off`, `status` 는 옛 래퍼에 넣은 블록을 위해 남는다.
- 유지보수자용: 설치 스크립트, 래퍼 형식, 블록 도구 둘과 래퍼 v4 의 왕복을 시험한다. smoke 는 스킬 설명서에 내려받기 명령이 없는지와 Codex 사본의 설치 스크립트가 도는지를 본다.

### Fixed
- `payload-mon` 과 `setup-omc-hud` 의 블록 도구가 따옴표 안에서 펼쳐지지 않은 `~` 나 끝 공백이 든 `CLAUDE_CONFIG_DIR` 를 그대로 경로로 써서, 설치 스크립트가 만든 래퍼를 찾지 못하던 것. 이제 설치 스크립트와 같이 `~/x` 를 `<홈>/x` 로 읽는다.

## [0.19.5] - 2026-10-17

### Changed
- 유지보수자용: 시험이 링크인 `config.json` 의 `telemetry:false`, 기록 자리를 거절한 뒤의 써 본 스킬 집합, `readRegular` 와 `writeByRename` 을 직접 덮는다.
- 유지보수자용: 암호 모듈 없이 빌드한 Node 를 흉내 내는 시험 도구(`scripts/test-fixtures/no-crypto.mjs`)로 훅을 시험한다. 그런 Node 처럼 `node:crypto` 와 함께 `https`, `tls`, `http2` 도 불러오지 못하게 한다.
- 유지보수자용: 업데이트 확인 체크인 훅의 차지 이름 난수도 같은 도우미(`randomHex`)로 만든다.

### Fixed
- 사용량 기록 훅과 세션 시작 알림은 Node 의 암호 모듈(`node:crypto`)을 시작할 때 불러오지 않고, 임시 파일 이름의 난수가 필요할 때만 불러온다. 0.19.4 부터 시작할 때마다 이 모듈을 불러와, 사용량 기록 훅 한 번이 약 8ms 느려졌다(node 24 에서 70ms 가 79ms). 암호 모듈 없이 빌드한 Node 에서는 이 훅들이 0.19.4 부터 시작하자마자 실패했다. 이제는 난수를 `Math.random` 으로 만들어 그대로 돈다. 업데이트 확인 체크인과 백그라운드 갱신 확인은 https 를 쓰므로, 그런 Node 에서는 전과 같이 시작하지 못한다.

## [0.19.4] - 2026-10-17

### Changed
- 유지보수자용: 체크인 훅 시험이 `last-flush` 임시 이름의 링크, 폴더나 FIFO 인 차지 이름을 덮는다.

### Fixed
- 업데이트 확인 캐시(`update-check.json`), 써 본 스킬 집합(`used-skills.json`), 체크인의 `last-flush` 는 이름을 미리 알 수 없는 새 임시 파일에 써서 옮긴다. 예전에는 캐시와 집합을 `<이름>.<pid>.tmp` 에 그냥 써서, 그 이름에 놓인 링크를 따라 다른 파일을 덮었다. `last-flush` 는 0.19.3 부터 그 이름에 무엇이 있으면 만들지 않았으나, Windows 는 끊어진 링크면 그 너머에 새 파일을 만들었다. 캐시와 집합 자리가 FIFO 여도 읽으며 기다리지 않는다.
- 사용량 기록 훅(`/banker:*` 입력, 모델의 Skill 호출): 사용 기록 자리가 FIFO 면 기다리지 않고, 링크면 그 너머에 쓰지 않으며, 끊어진 링크로 새 파일을 만들지 않는다. 같은 파일에 다른 이름이 있으면(하드 링크) 쓰지 않는다. 예전에는 FIFO 에서 훅 제한(5초)까지 멈췄고, 링크가 가리키는 파일 끝에 기록 줄을 더했다. 링크인 기록 자리는 다음 체크인이 링크를 옮겨 지운 뒤 일반 파일로 다시 쌓인다. Windows 는 링크를 따르지 않고 여는 방법이 없어 열기 전에 본다.
- 설정(`config.json`)과 업데이트 확인 캐시를 읽는 훅과 `banker telemetry status` 는 그 자리가 FIFO 여도 기다리지 않는다. 예전에는 세션 시작 알림과 사용량 기록 훅은 훅 제한(5초)까지 멈췄고, 백그라운드 갱신 확인과 `banker telemetry status` 는 끝나지 않았다.

## [0.19.3] - 2026-10-17

### Fixed
- 업데이트 확인 체크인 훅: 보내기 전에 사용 기록의 이름을 바꿔 차지한다. 예전에는 첫 체크인이 보내는 사이 함께 시작한 세션이 같은 기록을 다시 보내 대시보드 수가 실제보다 커졌다. 보내는 동안 더해진 줄은 다음 체크인이 보낸다(예전에는 지워졌다). 기록 자리가 FIFO 면 기다리지 않는다. 기록이 링크면 링크만 옮겨 지우고 가리키던 파일은 그대로 두며, 다음 기록은 일반 파일로 새로 생긴다. `last-flush` 자리가 링크면 그 너머를 덮지 않는다. 백신 등이 기록을 잠시 쥐어 이름을 못 바꾸면 두 번 더 해 보고, 그래도 안 되면 다음 체크인에 남긴다. 죽은 체크인이 남긴 차지 파일은 차지한 지 한 시간이 지나면 지운다.
- `tone-compact`, `anti-drm`: 잠금을 잡지 못한 회차마다 쉰다. 예전에는 잠금 자리를 볼 때는 없다고 하고 만들 때는 있다고 하는 공유(NFS 의 캐시 등)에서 기다리는 동안 쉬지 않고 돌았다. 잠금을 만들거나 죽은 실행의 잠금을 지울 때 ESTALE 이 나면 쉬고 다시 본다. 만들 때의 ESTALE 이 기다림이 끝나도 계속되면 그 원인을 밝혀 거부한다(종료 1). 예전에는 예기치 못한 오류로 종료 2 였다. 일을 마친 뒤 잠금을 돌려줄 때의 ESTALE 은 세 번까지 다시 한다. 예전에는 잠금이 1분 남아 그동안 다음 작업이 거부됐다.
- `lineage` 3.0.8: 쪼개진 키, 비밀번호, `--redact-extra` 키워드도 통째로 가린다. 쪼개는 글자는 보이지 않는 글자(폭 없는 공백, 소프트 하이픈, 방향 제어 같은 기본 무시 글자와 그 밖의 서식 문자), 공백, 탭, 줄바꿈이 아닌 제어 문자와 특수 공백(줄바꿈 없는 공백 등), 사용자 정의 영역 글자, 점자 빈칸, U+FFFC, U+FFFD 다. 예전에는 쪼개진 조각이 가림 패턴에 걸리지 않아 페이지와 검토자 글에 남을 수 있었다. 다시 이은 결과가 보이는 글자 가운데 3.0.7 의 한 번이 가린 글자는 3.0.7 의 표식으로 다시 가리고, 어떤 종류의 값이든 3.0.7 보다 적게 가리면 3.0.7 한 번의 결과에서 이어 간다. 그래서 3.0.7 이 가리던 글자는 모두 그대로 가린다. 비밀 밖의 글은 그대로이고, 다시 이은 비밀 바로 옆의 그런 글자는 함께 빠질 수 있다.

## [0.19.2] - 2026-10-16

### Changed
- `anti-drm` SKILL: 종료 코드 1 행에 `앞서 바꾼 파일:` 줄이 있으면 그 파일은 이미 바뀌었다고 적는다(tone-compact 와 같게).
- 유지보수자용: SKILL 과 명령 문서의 PowerShell 블록이 Windows PowerShell 5.1 에서 구문 오류 없이 읽히는지 Windows 에서 시험한다. 자리 표시는 괄호 안쪽에 공백이 없는 꼴만 낱말로 바꿔 읽는다(공백 낀 `< in.txt >` 는 5.1 이 거부하는 리디렉션이라 그대로 둠). 알려진 오류 두 줄을 시험이 잡는지 먼저 보고, 파싱하며 코드를 불러오는 블록(`using module`, `using assembly`)은 파싱하지 않고 실패로 알린다. Windows PowerShell 5.1 은 제 경로로 부른다. pwsh 7 은 5.1 보다 넓게 받아 Windows 가 아닌 OS 에서는 건너뛴다.

### Fixed
- `lineage` 3.0.7: 짝 없는 서로게이트(U+D800~U+DFFF 가 짝 없이 든 JSON 이스케이프)가 든 전사 줄은 그 글자를 U+FFFD 로 바꾸고 줄마다 한 번 경고한 뒤 계속한다. 검토 묶음, 검토 결정, 결정 캐시를 읽을 때와 페이지와 묶음을 쓸 때(제목이나 파일 이름에서 온 것)도 경고 없이 같은 글자로 바꾼다. 예전에는 기본 흐름의 검토 묶음(`--emit-review`)과 `--rulebase` 페이지가 트레이스백으로 멈췄다. uuid 가 글이 아닌 줄(목록, 객체, 숫자, 참과 거짓)은 경고 뒤 줄 번호로 id 를 만든다(빈 글과 없는 uuid 는 예전처럼 경고 없이). 예전에는 검토 묶음이 멈췄다. 역할이 user, assistant 가 아닌 줄은 기록 종류로 읽는다. 예전에는 묶음 적용이 `malformed turns` 로 멈췄다.
- `lineage`: 검토자가 쓴 결정 id 와 묶음의 턴 id 는 한 줄로 찍히지 않는 글자가 있으면 이스케이프해 보인다. 예전에는 줄바꿈이나 제어 문자가 든 id 가 `[lineage] PASS:` 같은 가짜 줄을 만들 수 있었다.
- 업데이트 확인 체크인 훅: 사용 기록을 보낸 직후 비운다. 예전에는 바뀐 스킬 목록을 받는 동안(최대 30초) 비우지 않아, 그 사이 시작한 세션이 같은 기록을 다시 보냈다.
- `tone-compact`, `anti-drm`: 잠금 자리가 ESTALE 을 계속 내면 쉬면서 다시 보고, 기다림이 끝나면 거부한다. 예전에는 기다리는 동안 쉬지 않고 lstat 을 되풀이해 코어 하나를 썼다. ESTALE 이 한 번만 나는 죽은 잠금은 예전처럼 정리한다.

## [0.19.1] - 2026-10-16

### Changed
- 유지보수자용: lineage 의 `parse_turns` 를 동작 그대로 기록 판정, 내용 조각, 항목 하나 처리로 나눴다(함수 규칙 50줄, 복잡도 10). 특성 시험 6개가 동작을 고정한다.
- 유지보수자용: lineage 시험(`TestRangeFiltersE2E`)이 만든 임시 폴더를 지운다. 예전에는 한 번 돌릴 때마다 임시 폴더에 6개씩 남았다.
- 유지보수자용: lineage 시험이 실제 `~/.cache/lineage` 에 요약 캐시를 남기지 않는다(모듈을 시작할 때 캐시를 임시 폴더로 돌림). 요약 캐시의 0600 권한을 시험이 고정한다.
- 유지보수자용: gen-skill-changes, obsidize 훅, 업데이트 확인 훅에서 나눈 main 을 특성 시험으로 고정한다. smoke 와 시험의 npm 오프라인 설정은 철자만 다른 같은 변수에 지지 않는다(Windows 는 변수 이름의 대소문자를 가리지 않아 대문자 변수 하나로도 졌다). smoke 의 파이썬 단계도 임시 HOME 에서 돈다. `bin/banker.test.mjs` 는 상속한 `BANKER_NO_TELEMETRY`, `BANKER_NO_UPDATE_CHECK`, `BANKER_TELEMETRY_ENDPOINT` 를 지운다.
- `omc-patch`: 적용할 항목과 이 도구로 지울 수 없는 옛 URL 칸이 함께 있으면 결과 줄은 `적용되지 않은 항목이 있습니다.` 이고, 그 칸은 결과 줄 아래 `참고:` 두 줄로 알린다. 예전에는 막힘 줄이 결과가 되어 스킬이 훅 패치까지 하지 않았다. 막힘 결과 줄과 참고 줄은 `옛 URL 칸이 이 도구로 지울 수 없는 곳에 있습니다.` 로 바꿨다(하드 링크처럼 이 이름에서는 지우고 다른 이름에만 남는 때도 맞게). 시도 전 판단은 `지울 수 없음`, 시도해 실패한 것은 `지우지 못함` 으로 문구를 나눴다.
- `omc-patch` SKILL: 지울 수 없는 옛 기록은 2단계 승인 질문에서 지울지 남길지 함께 묻는다. 남기면 그 줄 하나만 예상된 실패로 보고 검증까지 간다. 기록 설명을 도구 동작에 맞췄다(링크 너머에 그 칸이 없으면 알리지 않음, 되돌리기는 링크가 아닌 기록이면 JSON 이 아니거나 읽지 못해도 그냥 지움).
- 유지보수자용: omc-patch 시험이 특수 파일인 고정 기록(FIFO, 링크 고리, 끊어진 링크, 폴더, 소켓), origin 복구 실패 뒤의 기록 삭제, FIFO 기록의 되돌리기를 덮는다.
- `anti-drm` SKILL: 설정 파일이 올바르지 않을 때의 절차를 `on` 표와 문제 해결 표에서 하나로 맞췄다. 다시 정할지 묻고, 그 파일은 새 파일로 바뀌며(그 자리가 폴더나 특수 파일이거나, 64KiB 보다 크거나, 읽을 수 없는 파일이면 바꾸지 않고 거부. 링크와 하드 링크는 그 이름만 바뀌고 `.bak` 에 남지 않음) anti-drm 형식이 아니면 `anti-drm.json.bak` 에 한 번 남는다. 에이전트는 그 파일을 직접 지우거나 옮기지 않는다.
- `tone-compact`, `anti-drm` SKILL: 문제 해결 표에서 파일을 보일 때는 `ls -l` 로 종류와 링크 대상 경로를 먼저 보이고, 링크가 아닌 일반 파일만 내용을 연다. 링크일 수 있는 행(쓰는 사이에 생긴 이름, 같은 이름의 다른 규칙 파일)에도 적었다. 심어 둔 링크가 가리키는 파일(키 등)이 세션에 오르지 않게 한다.
- `tone-compact`, `anti-drm` SKILL: `.bak` 파일은 내용을 열지 않고 경로만 알린다. 링크가 가리키던 파일(키 등)의 사본일 수 있다.
- 유지보수자용: anti-drm 시험이 비차단 표준 입력의 `EAGAIN` 재시도를 덮는다.
- 유지보수자용: tone-compact 의 링크 고리 시험과 소켓 시험을 나눴다. 소켓을 만들 수 없는 곳(경로가 100바이트 이상, listen 실패)에서는 소켓 시험이 통과가 아니라 건너뜀으로 보인다.
- 유지보수자용: /progress 시험이 도구 호출, 계획 읽기, 턴 끝과 시작, 할 일 목록 뒤의 다시 그리기 요청, 답 없이 끝나는 알림 턴, 진행 중 항목 둘을 덮고, 작업 도구 읽기를 무작위로 겹친 모형(시드 고정)과 대조한다. 시험의 엔진 대역을 함수 규칙(50줄) 안으로 나눴다.

### Fixed
- `lineage` 3.0.6: 다른 런타임이나 손으로 만든 전사에서 자료형이 틀린 줄(숫자인 type, 문자열인 message, 목록인 도구 이름, 글이 아닌 text 항목), 객체가 아닌 줄, 너무 깊게 중첩된 줄, 파서가 읽지 못하는 긴 숫자가 든 줄은 경고 뒤 건너뛴다. 글이 아닌 timestamp 는 없는 것으로 읽고, 이름이 null 인 도구는 `?` 로 센다. 예전에는 줄 하나 때문에 내보내기 전체가 트레이스백으로 멈췄다. 경고 줄은 전사에서 온 이름을 이스케이프해 제어 글자로 줄을 꾸미지 못한다. 너무 깊게 중첩된 검토 묶음과 표본은 메시지와 함께 거부한다.
- `lineage` 3.0.6: 요약 캐시와 결정 캐시는 64KiB 이하의 일반 파일만 읽고 링크를 따르지 않는다(Windows 는 열기 전 확인만 한다). 입력 id 열쇠를 쓰는 임시 이름에 놓인 링크도 따라가지 않는다. 캐시 자리의 FIFO 에서 멈추거나, 링크가 가리키는 다른 파일의 내용을 요약으로 싣거나 그 파일을 덮어쓰던 것을 막는다. 요약 쓰기는 결정 캐시처럼 새 임시 파일과 교체로 한다.
- `lineage` 3.0.6: 검토 모델이 폭 없는 글자만으로 쓴 요약은 규칙 요약으로 바꾼다. 예전에는 페이지의 요약 줄이 빈 줄로 보였다.
- `lineage` 3.0.6: 글자 방향을 바꾸는 제어 문자 9자(U+202A~202E, U+2066~2069)를 페이지(날짜 범위 포함)에 `[U+202E]` 같은 보이는 표지로 넣는다. 예전에는 그대로 들어가 화면의 글자 순서가 실제와 달라 보일 수 있었다(예: `gpj.exe` 가 `exe.jpg` 로 보임).
- `lineage` 3.0.6: Windows 에서도 페이지와 캐시를 LF 줄 끝으로 쓴다. 예전에는 같은 전사에서 Windows 만 CRLF 로 써 바이트가 달랐다.
- 업데이트 확인 훅: 응답 본문은 256KiB 까지만 받고, 요청 하나는 30초 안에 끝낸다(시험용 값으로도 늘지 않는다). 예전에는 조금씩 계속 보내는 서버에서 훅이 끝나지 않아 세션을 시작할 때마다 하나씩 쌓였고, 큰 응답을 모두 메모리에 받았다.
- 업데이트 확인 훅: 체크인에 싣는 스킬 이름을 사용 기록을 쓰는 훅과 같은 규칙(`banker:<이름>`, 이름은 64자까지)으로 거른다. 사용 기록에 다른 꼴의 줄이 섞여도 보내지 않는다.
- obsidize 훅: 로그 줄의 제어 글자를 공백으로 접고 사유를 500자에서 자른다. 로그 자리가 링크면 쓰지 않고(저장소가 실어 올 수 있음. `O_NOFOLLOW` 가 없는 Windows 는 열기 전에 본다), FIFO 여도 멈추지 않는다. 새로 만드는 로그 파일은 이 계정만 읽고 쓴다(0600).
- `omc-patch`: 문법 오류로 되돌리는 쓰기까지 실패하면 스택 트레이스 대신 `롤백도 실패` 와 백업 위치를 알리고 실패로 센다. 도구가 처리하지 못한 오류는 경로를 정화한 한 줄과 종료 1 로 끝난다.
- `omc-patch`: 읽을 수 없는 훅(권한, 폴더, FIFO)은 `읽지 못함` 으로 이름을 대고 실패로 센다. 예전에는 FIFO 로 가는 링크에서 멈췄고 나머지는 스택 트레이스였다. 쓸 권한이 없는 훅과 FIFO 같은 특수 파일을 가리키는 훅은 새 파일로 바꿔 쓰지 않는다(`쓰지 않음`, `되돌리지 않음`, `--check` 가 미리 알림). Windows 는 전부터 거부했고 POSIX 가 말없이 바꾸던 것을 맞췄다. hooks.json 이 폴더나 FIFO 이거나 읽을 수 없으면 `--check` 는 `hooks.json 을 읽지 못함`, 적용은 `hooks.json 을 건드리지 않음` 으로 이름을 대고 센다(예전에는 FIFO 에서 멈추고 폴더는 스택 트레이스였다).
- `omc-patch`: 같은 폴더에서 둘이 동시에 돌아도 거짓 `변환 실패` 와 `되돌리지 않음` 을 내지 않는다. 다른 실행이 백업을 먼저 가져간 경우는 되돌린 것으로 보고, 복구는 됐는데 백업만 못 지우면 그렇게 알린다.
- `omc-patch`: 파일을 쓸 때 임시 파일을 디스크까지 내린 뒤 rename 한다(상류 OMC 와 같은 꼴).
- `omc-patch`: 고정 해제에 실패하면 원래 URL 을 호스트까지만 낸다(사용자 정보, 경로, 쿼리, 조각에는 비밀이 들 수 있음. 호스트 모양이 아니면 그것도 내지 않음). `--check` 의 미고정 줄과 git 오류 줄의 쿼리 값은 이름과 상관없이 가린다. git 이 오류 문구 없이 끝나면 명령 줄(URL 전체가 듦) 대신 어떻게 끝났는지만 낸다. 판이 여럿일 때 hooks.json 의 `[!]` 줄에 판 이름을 붙이고, 비활성 판의 읽기 실패는 결과 줄 밑에 참고로 알린다. 손 복구 안내는 링크 대상이 이 도구 계열로 패치된 파일일 때만 덮어쓰라고 한다. 백업 없음 안내는 임시 tar 파일을 거친다(Windows 의 tar 는 파이프를 받지 않음). installed_plugins.json 을 읽지 못하면 `읽지 못함` 이라 하고 파일 글을 내지 않는다.
- `omc-patch`: 인자 없는 apply 는 대상 판이 캐시에 있어도 활성이 아니면 전환한다. 예전에는 첫 전환이 실패한 PC 에서 다시 돌리면 판을 못 바꾸고도 성공으로 보였다.
- `omc-patch` SKILL: 5단계의 고정 확인 명령은 origin 이 `omc-pinned://` 로 시작하는지만 보고 `pinned` 나 `not-pinned` 를 낸다. 예전 명령은 쿼리의 토큰을 그대로 보였다.
- `omc-patch`: 고정 기록(`PINNED`)이 링크면 첫 고정, 되돌린 뒤 다시 적용, 옛 URL 칸 지우기 모두 링크를 따라가 쓰지 않는다. 확인한 뒤 링크로 바뀐 자리도 같다. 예전에는 첫 고정과 다시 적용이 링크가 가리키는 파일을 덮었다.
- `omc-patch`: 옛 URL 칸이 든 기록에 하드 링크로 이어진 다른 이름이 있으면 적용(첫 고정이 새 기록으로 덮을 때 포함)과 되돌리기는 `이 이름에서만 지움` 으로 알리고 실패로 센다. `--check` 는 `이 이름에서만 지울 수 있음` 으로 미리 알린다(origin 이 아직 고정되지 않은 PC 에서는 적용이 처음 알린다). 다른 이름을 찾을 inode(Windows 는 파일 ID) 번호도 낸다. 예전에는 이 이름만 지우고 성공으로 끝나 다른 이름에 URL 이 남았다.
- `omc-patch`: git 이 마켓플레이스 설정을 읽지 못하면(git 없음, 다른 계정 저장소라 거부, 깨진 설정) `origin 을 읽지 못함` 으로 알리고 실패로 센다. `--check` 의 결과 줄은 `마켓플레이스 origin 을 확인하지 못했습니다.` 다. 예전에는 `origin remote 없음 — 이미 fetch 불가` 로 성공했고, 되돌리기는 고정이 그대로인데 `되돌리기 완료` 라고 했다.
- `omc-patch`: 되돌리기는 마켓플레이스가 없거나, git 저장소가 아니거나, origin 이 없어도 고정 기록을 지운다. 마켓플레이스가 없는 PC 에서도 옛 기록의 URL 칸을 점검하고 지운다.
- `omc-patch`: 옛 URL 칸은 JSON 최상위 칸으로 판정한다. 값 안에 그 글자가 든 기록이나 이스케이프로 쓴 키를 잘못 보지 않는다.
- `omc-patch`: 설정 파일(`installed_plugins.json`, `settings.json`), `--root` 폴더의 이름표, `--scan` 에 준 파일, 고정 기록도 일반 파일만 읽는다. 예전에는 그 자리가 FIFO 면 `--check` 까지 멈췄다. 고정 기록과 손 복구 안내가 들여다보는 링크 대상은 확인과 읽기 사이에 FIFO 로 바뀌어도 멈추지 않는다.
- `omc-patch`: `--check` 는 기록이 든 폴더에 쓸 수 없으면 `(적용하면 지움)` 대신 `지울 수 없음 (쓰지 못함: ...)` 으로 알린다.
- `tone-compact`, `anti-drm`: Codex 에 새 AGENTS.md 를 만들 때 그 사이에 같은 이름이 생기면 따라가 쓰지 않고 거부한다(종료 1). 심어 둔 링크도 거부한다. 단 Windows 는 아무것도 가리키지 않는 링크를 따라가 그 대상 파일을 만든다(`wx` 의 Windows 동작, 링크를 심으려면 관리자 권한이나 개발자 모드가 필요). 예전에는 링크가 가리키는 파일에 썼다.
- `tone-compact`, `anti-drm`: 샌드박스가 권한 확인은 통과시키고 쓰기를 막으면 `예기치 못한 오류`(종료 2) 대신 `쓸 권한이 없어 그대로 두었습니다`(종료 1)로 끝난다. 메시지는 시스템이 거부한 자리(백업 파일 등)를 댄다. Windows 에서 백업 자리에 폴더가 있을 때의 EPERM 도 이 거부로 끝난다. 파일 둘을 바꾸던 중에 거부되면 첫 파일은 이미 바뀌었을 수 있고, 메시지 끝의 `앞서 바꾼 파일:` 줄이 그 파일을 댄다(같은 이름이 생겨 거부할 때도 같다).
- `tone-compact`, `anti-drm`: AGENTS.override.md 에 이 스킬 블록만 있고 AGENTS.md 가 끊어진 링크면 status 가 `on` 이 블록을 옮기지 못한다고 알린다. 예전에는 `on` 으로 옮긴다고 했지만 `on` 은 거부했다.
- `tone-compact`, `anti-drm`: 규칙 파일 자리가 링크(끊어진 링크, 옛 사본으로 가는 링크)였으면 `on` 이 일반 파일로 바꾼 뒤 결과에 알린다. 링크가 가리키던 곳은 건드리지 않는다. 예전에는 말없이 바꿨다.
- `anti-drm`: 설정을 저장하는 `config` 와 설정 값을 준 `on` 도 설정 파일 자리가 링크나 하드 링크였으면 알리고, anti-drm 이 쓰지 않은 원래 파일을 `.bak` 에 남겼는지, 먼저 남긴 파일이나 일반 파일이 아닌 것(링크, 폴더)이 그 자리에 있어 남기지 않았는지 알린다. 알림은 `.bak` 에 쓸지 정한 그 확인에서 나온다.
- `anti-drm`: 설정을 저장할 때 설정 파일 자리가 링크나 하드 링크(이름이 둘 이상인 일반 파일)면 가리키던 파일을 읽거나 `anti-drm.json.bak` 에 복사하지 않는다. 그 이름만 새 파일로 바뀌고 가리키던 파일은 그대로 남는다. 64KiB 를 넘거나 읽을 수 없는 파일을 가리키는 링크와 하드 링크도 이제 거부하지 않고 그 이름만 바꾼다. 저장 전에 기존 파일을 열 때 Linux 와 macOS 는 링크를 따르지 않고(`O_NOFOLLOW`), 이 플래그가 없는 Windows 는 연 뒤 그 이름이 연 파일인지 파일 ID 로 다시 본다. 그 사이에 다른 파일로 바뀌었으면 `확인하는 사이에 바뀐 자리라 설정을 저장하지 않았습니다` 로 거부한다. 예전에는 링크가 가리키는 작은 파일(키 등)의 사본이 `~/.config/banker/` 에 일반 파일로 남아, 일반 파일만 내용을 여는 SKILL 규칙에 걸리지 않았다. 0.19.0 까지 남은 사본은 지우지 않으니, 설정 파일 자리에 링크를 둔 적이 있으면 `anti-drm.json.bak` 을 확인한 뒤 지운다.
- `tone-compact`, `anti-drm`: 남은 잠금을 정리하다 네트워크 공유가 `ESTALE` 을 내면 이미 사라진 잠금으로 본다. 예전에는 종료 2 로 멈췄다.
- `/progress`: `/clear` 를 하면 패널이 바로 빈 목록을 그린다. 예전에는 다음 프롬프트까지 옛 단계가 남아 보였다.
- `/progress`: 계획을 건드린 뒤 검토 문서(약한 계획)를 건드리면, 두 읽기가 거꾸로 끝나도 계획이 그대로다. 세션이 읽기만 한 단계 없는 계획은 체크박스가 있는 검토 문서를 대신한다.
- `/progress`: 작업 도구 읽기(TaskGet, TaskList)가 겹쳐 돌아도 나중에 시작한 읽기가 이긴다. 작업이 없다는 TaskGet 과 작업을 뺀 TaskList(패널에 없던 작업 포함)도 그렇다. 예전에는 늦게 끝난 옛 읽기가 지워진 작업을 되살릴 수 있었다.

## [0.19.0] - 2026-10-15

npm 에는 0.18.1 을 게시하지 않았다. npm 에서는 이 판이 0.18.0 다음이며, 아래 [0.18.1] 의 변경도 함께 담는다.

### Added
- `theme-selection`: 프로젝트에 테마 74종을 라이트와 다크 한 쌍씩(148 조합) CSS 사용자 지정 속성으로 입힌다. 대비 보정을 거친 값을 내고, 테마 고르개(마크업과 스크립트 둘)와 대비 감사(`check`)도 낸다. 프로젝트의 DESIGN.md 를 읽어 테마로 더하거나 같은 이름의 번들 테마를 덮는다. Node 만 쓰고 인터넷을 쓰지 않는다.
- `theme-selection`: 번들 팔레트는 VoltAgent/awesome-design-md(MIT)의 DESIGN.md 에서 색 값을 읽어 만들었다. 원본 라이선스와 출처 고지는 `assets/LICENSE`, `assets/NOTICE.md` 에 있다. 테마 이름의 상표는 각 소유자의 것이다.

### Changed
- README: 첫 부분을 □ 개조식으로 정리했다. Codex 설명은 실제 동작에 맞췄다. 스킬과 커맨드는 Codex CLI 에 모두 설치되고, 도구 의존성이 있는 스킬은 실행할 때 그 도구가 필요하다.
- 유지보수자용: smoke 시험이 스킬 63개와 `theme-selection` 의 Codex 설치본(스크립트, 팔레트, 고지 파일)을 보고, 설치본을 한 번 실행한다. CI 의 manifest 개수 단언을 63 으로 고쳤다. 0.18.0 부터 61 로 남아 있었다.

## [0.18.1] - 2026-10-15

### Fixed
- `omc-patch`: 모르는 인자를 받지 않는다. 예전에는 말없이 넘겨 `--dry-run` 을 줘도 실제로 적용했고, `--root=<폴더>` 꼴은 `--root` 가 무시돼 `--revert` 가 모든 판을 되돌리고 고정까지 풀었다. 이제 아는 인자 밖이면 아무것도 읽거나 쓰지 않고 사용법과 함께 종료 1 로 멈춘다. `--help` 는 사용법을 낸다.
- `omc-patch`: 출력 정화를 유니코드 속성 기준으로 넓혔다. 단어 결합자, 태그 문자(보이지 않는 ASCII), 빈 글자(U+3164 등), 점자 빈칸, ASCII 밖 공백을 `?` 로 바꾼다. `--root` 이름표 출력도 정화한다. 출력하는 경로(`--root` 폴더, 마켓플레이스, 캐시), 판 이름, 문법 오류 줄도 정화한다.
- `omc-patch`: 새 임시 파일과 rename 으로 쓴다. 하드 링크로 이어진 폴더 밖 파일이 바뀌지 않고, 백업은 이미 있으면 실패하는 복사로 만들어 확인과 복사 사이에 바뀌지 않는다. Windows 에서 잠시 거부된 rename 은 다시 한다. 쓰지 못한 파일(installed_plugins.json, PINNED 포함)은 이름을 대고 실패로 센다. 예전에는 예외로 멈췄다.
- `omc-patch`: origin 의 인증 정보를 출력에서 `***` 로 가린다(사용자 정보의 공백, 탭, 비밀번호 안의 `@`, 쿼리의 토큰 포함). PINNED 에 URL 을 남기지 않고 이 계정만 읽게 한다(0600). 옛 판이 남긴 PINNED 의 URL 칸은 `--check` 가 알리고(모두 적용된 상태로 보지 않음) 다음 적용 때 지운다. 지우지 못하면(기록이 링크, JSON 이 아님, 쓰기 실패, 읽지 못함) `[!]` 로 그 경로를 알리고 실패로 센다. 링크는 따라가 쓰지 않는다.
- `omc-patch`: origin 을 설정 값 그대로 읽는다. 전역 `insteadOf` 가 펼친 URL 이 고정되거나 되돌린 뒤 남지 않고, `-` 로 시작하는 origin 도 옵션으로 읽지 않는다.
- `omc-patch`: 실행 폴더를 정하지 않던 git, tar 호출을 홈 폴더에서 실행한다. Windows 에서 현재 폴더(프로젝트 폴더)의 `git.exe` 가 먼저 실행되지 않는다. 마켓플레이스 저장소를 다루는 git 은 그 폴더에서 실행한다.
- `omc-patch`: 고친 hooks.json 이 다시 읽어 JSON 이 아니면 원본으로 되돌리는데, 이 되돌림을 실패로 센다. 예전에는 `완료. 실패 0건.` 과 종료 0 이었다.
- `omc-patch`: 되돌리기가 PINNED 를 지우지 못하면(읽기 전용 폴더, 폴더인 PINNED) `[!]` 로 알리고 실패로 센다. origin 은 그대로 되돌린다. 예전에는 스택 트레이스로 멈춰 origin 이 고정된 채 남았다. 링크인 PINNED 너머에 옛 URL 칸이 있으면 링크를 두고 알리고 실패로 센다. 예전에는 링크만 지우고 `되돌리기 완료.` 로 끝났다.
- `omc-patch`: origin 을 바꾸지 못하면 git 의 원인 줄(`fatal:`, `error:`)과 함께 `[!]` 로 알리고 종료 1 이다. 예전에는 되돌리기가 성공이라고 했고, 고정은 기록만 남기고 예외로 멈췄다.
- `omc-patch`: 손 수정 판정이 실제 손 패치 모양(최상위의 `await Promise.race([import(`)만 본다.
- `tone-compact`, `anti-drm`: 지침 파일 자리(AGENTS.md, AGENTS.override.md, 규칙 파일)에 폴더, FIFO, 소켓, 링크 고리가 있으면 읽지 않는다. 예전에는 FIFO 에서 `status` 와 `off` 가 멈췄고, 폴더와 소켓, 링크 고리에서는 종료 2 로 끝났다. 이제 `on`, `off` 는 거부(종료 1)하고 `status` 는 그 사실과 그 파일의 경로를 보인다.
- `tone-compact`, `anti-drm`: UTF-8 이 아닌 파일이나 표시 짝이 맞지 않는 파일이 있으면 `status` 가 그 파일의 경로를 보인다. 예전에는 블록이 들어갈 파일을 보였다.
- `tone-compact`, `anti-drm`: AGENTS.override.md 가 AGENTS.md 의 링크나 하드 링크면 한 파일로 다룬다. 예전에는 `on` 을 할 때마다 블록이 들어갔다 빠졌다 했다. 같은 파일인지는 실제 경로나 inode 로 보고, inode 번호 0 은 믿지 않는다.
- `tone-compact`, `anti-drm`: AGENTS.md 가 끊어진 링크면 `on` 이 거부한다. 예전에는 링크를 따라 대상 자리에 파일을 만들었다.
- `tone-compact`, `anti-drm`: 두 스킬의 `on`, `off` 가 동시에 돌아도 블록이 사라지지 않는다. Codex 폴더의 잠금 파일(`.banker-agents.lock`)로 차례를 지키고, 1분 넘은 잠금은 넘어간다. 죽은 실행이 남긴 잠금을 두 실행이 같은 순간에 넘기는 드문 경우는 보장하지 못한다.
- `tone-compact`, `anti-drm`: 메시지의 경로에서 빈 글자(U+3164 등), 점자 빈칸, ASCII 밖 공백도 `?` 로 바꾼다.
- `anti-drm`: 설정 파일의 TSV 구분자도 대소문자를 가리지 않는다(`"Tab"`). 채운 규칙에 `{{` 가 남으면 오류로 멈춘다.
- `lineage` 3.0.5: 공백이나 보이지 않는 글자(BOM, 폭 없는 공백, 한글 채움 문자, 점자 빈칸, 제어 문자 등)만 든 요약 캐시는 읽지 못한 것으로 보고 다시 요약한다.
- `scripts/gen-skill-changes.js`(유지보수자용): npm 묶음에 들어가지 않는 파일(시험, `__pycache__`, `.omc`)만 바뀐 스킬은 바뀐 스킬로 세지 않는다.
- `/progress`: 늦게 끝난 TaskList, TaskGet 이 그 결과에만 있는 작업을 버리지 않는다. 겹친 조회와 상태 갱신은 나중에 시작한 것이 남고, 삭제보다 먼저 시작한 조회나 갱신은 지운 작업을 되살리지 않는다.
- `/progress`: 알림 턴이 대답 없이 끝나면(중단, 거절, 오류) 단계 아래에 그 사실을 보인다.
- `/progress`: Claude Code 2.1.289 아래 판에서는 즉시 실행 없이 일반 명령으로 등록한다.
- `/progress`, `/graceful-pause`: 하위 에이전트, 포크, 팀원의 턴 시작을 단계나 주 턴으로 보지 않는다. Claude Code 2.1.300 은 그 턴에도 `turn.start` 를 보내, 예전에는 포크의 지시문이 단계로 생겨 다음 요청 전까지 진행 중으로 남았고 `/graceful-pause` 는 포크를 멈출 턴으로 잘못 기억했다.
- `/progress`: 진행 중인 단계가 바뀌거나 패널을 다시 열면 패널 창을 그 행으로 옮긴다. 예전에는 긴 목록에서 진행 단계가 창 밖에 남았다.

### Changed
- `anti-drm`: 설정 값을 표준 입력(`--stdin`, 줄마다 `deny=`, `alt=`, `tsv=`)으로 받는다. 스킬은 따옴표 친 heredoc 으로 넘겨 사용자가 고른 값이 셸을 거치지 않고, 넘기기 전에 heredoc 줄마다 꼴을 확인한다. 입력은 64KiB 를 넘는 순간 읽기를 멈추고, 설정 줄이 없으면 `on` 과 `config` 모두 거부하며, 값 앞뒤 공백은 지운다. `--deny`, `--alt`, `--tsv` 도 그대로 받는다.
- `tone-compact`, `anti-drm`: 문제 해결 표가 사용자 파일을 치우거나 지우라고 하지 않는다. 무엇인지 보이고 물은 뒤 다시 실행한다.
- `tone-compact`, `anti-drm`: Codex `off` 결과에 지우기 전 파일(`<파일>.<스킬>.bak`)을 알린다. 다른 banker 블록 때문에 Codex 가 AGENTS.md 를 읽지 않으면 `on` 의 첫 문장이 그렇다고 말한다.
- `update-banker`: Claude Code 가 캐시의 옛 판을 지우는 규칙을 확인된 사실로 적었다(`.orphaned_at` 뒤 14일, 그 판을 쓰는 세션 없음, 링크 판 제외).
- `omc-patch`: `--check` 가 쓸 수 없는 훅과 hooks.json 을 미리 알린다. JSON 이 아닌 hooks.json 은 `읽지 못함` 으로 알리고 모두 적용됐다고 하지 않는다. 폴더 밖 링크 때문에 되돌리지 못한 파일은 손 복구 방법을 안내한다.
- `omc-patch`: 파일을 새 임시 파일과 rename 으로 바꾸므로, 폴더는 쓸 수 없고 파일만 쓸 수 있는 곳에서는 `쓰지 못함: EACCES` 로 알리고 실패로 센다. 예전에는 파일 자리에 그대로 썼다.
- `omc-patch`: 지울 git 변수에 이 PC 의 `git rev-parse --local-env-vars` 결과를 더한다. 업데이트 경로의 fetch 는 환경 변수로 준 git 설정 가운데 프록시와 TLS 신뢰 설정(`http.proxy`, `http.sslCAInfo`, `http.sslVerify`, `http.proxyAuthMethod`)만 쓴다. `url.*.insteadOf`, `core.hooksPath` 같은 나머지는 예전처럼 지운다.
- smoke 시험: banker 작업 파일 검사가 대소문자를 가리지 않고 `skills/`, `commands/` 의 모든 글 파일을 본다.
- `/progress`: 위치와 상관없이 `prd.json` 과 `ultragoal/goals.json` 을 PRD 나 목표 모양일 때 계획으로 본다. 검토 문서 이름(`-critic`, `-review` 등)의 파일은 다른 계획이 없을 때만 계획으로 보인다.
- 유지보수자용: npm pack 대조 시험과 smoke 시험의 npm 이 레지스트리에 접속하지 않는다. smoke 의 DRM 이름 검사가 긴 줄에서도 선형 시간이다. `scripts/gen-skill-changes.js`, `hooks/obsidize-hook.mjs`, `hooks/update-checkin.mjs` 의 main 을 함수 규칙(복잡도 10) 안으로 나눴다(동작 그대로).

## [0.18.0] - 2026-10-14

### Added
- `anti-drm` 스킬. 망분리 PC 의 DRM 이 암호화하는 확장자 대신 대체 확장자로 파일을 만들게 하는 규칙을 켜고 끈다. 기본 금지 확장자는 `.txt` `.pdf` `.ppt` `.pptx` `.doc` `.docx` `.hwp` `.hwpx` `.xls` `.xlsx` `.csv`, 대체 확장자는 `.md` `.html` `.tsv` 다.
  - 인자는 `on`(기본), `off`, `status`, `config` 다. 처음 켤 때 금지 확장자, 대체 확장자, TSV 구분자(탭, 쉼표)를 묻고 `~/.config/banker/anti-drm.json` 에 둔다. 두 런타임이 이 설정을 함께 쓴다.
  - 설정 파일은 64KiB 이하의 일반 파일만 읽는다. 소유자는 이 계정이나, root 만 쓸 수 있는 root 여야 한다. 목록은 각각 64개까지 받는다. 그 자리에 anti-drm 이 쓰지 않은 파일이 있으면 `anti-drm.json.bak` 에 한 번 남기고, 폴더, FIFO, 64KiB 를 넘거나 읽을 수 없는 파일은 덮어쓰지 않는다. 메시지의 경로에서 제어 문자와 서식 문자는 `?` 로 바꾼다.
  - 규칙은 `tone-compact` 와 같은 자리에 둔다. Claude Code 는 `rules/banker-anti-drm.md`, Codex 는 AGENTS.md 의 `USER:OMX:POLICY` 블록이다.
  - 금지 확장자 산출물을 요청받으면 암호화되면 다시 읽지 못한다는 것과 함께 둘 대체 확장자 원본은 DRM 이 보호하지 않는다는 것을 알리고, 확인받은 뒤 만든다. 원본은 대체 확장자로 함께 둔다.
  - 이미 DRM 이 걸린 파일을 풀거나 변환하지 않고, 읽을 수 없으면 알리기만 한다(평문 사본을 요청하지 않음). 에이전트가 새로 만드는 파일의 확장자만 정하며 조직의 보안 규정이 우선한다. `.md` 와 `.json` 은 anti-drm 이 쓰는 형식이라 금지할 수 없다.

### Changed
- banker 스킬의 작업 파일이 `.txt` 를 쓰지 않는다. DRM 이 `.txt` 를 암호화하는 PC 에서도 동작하도록 `.md` 로 바꿨다.
  - `ralph-qa`: 임시 폴더의 파일 목록과 오류 출력
  - `ultra-chain`: 기준선 `05-baseline.md`, 시험 출력 `qa/local-r<k>.md`, 대조 출력 `visual/compare-r<k>.md`. 이전에 시작한 실행 폴더의 `05-baseline.txt` 는 그대로 읽는다.
  - `lineage` 3.0.3: 요약 캐시와 detect-secrets 검사용 임시 파일. 3.0.2 까지 쓴 `.txt` 캐시도 읽는다. detect-secrets 는 두 확장자를 같은 형식으로 검사한다.
  - `3d-intro-build`: 결과물의 엔진 MIT 고지 `scrub-engine.LICENSE.md`
  - `3d-intro-setup`: 콘솔 샘플 파일 `sample.md`
  - `front-qa`: 기본 스펙 파일 `docs/note.md`. 없으면 `docs/note.txt` 를 읽는다.
- `tone-compact` 의 규칙 파일과 Codex 블록을 넣고 빼는 코드를 공통 모듈 `instruction-toggle.mjs` 로 옮겼다. `anti-drm` 이 같은 사본을 쓴다. 블록 안에 다른 관리 표시 줄이 있으면(손으로 짝을 다시 맞춘 경우) 넣고 빼기를 거부해 남의 글을 자르지 않는다. 메시지의 경로와 오류 문구에서 제어 문자와 서식 문자를 `?` 로 바꾼다. 출력과 동작은 그대로다. 다만 `AGENTS.override.md` 에 banker 블록만 있으면 내용이 없는 파일로 보고, 다른 banker 블록 때문에 Codex 가 AGENTS.md 를 읽지 않으면 상태와 `on` 결과에서 알린다.

## [0.17.1] - 2026-10-14

### Fixed
- `omc-patch` 의 `--revert` 가 헬퍼는 있는데 백업(`.omcbak`)이 없는 파일을 말없이 건너뛰던 것. 이제 `패치는 있는데 백업이 없어 되돌리지 못했습니다` 로 이름을 대고, 원본을 되찾는 방법을 보인다.
- `omc-patch` 가 헬퍼 이름만 있고 선언을 찾지 못한 파일, 선언이 첫 사용보다 뒤인 파일을 패치됨으로 보던 것. 둘 다 `헬퍼 자리 결함` 으로 센다. 선언이 뒤에 있으면 첫 사용이 먼저 돌아 ReferenceError 가 난다(끌어올려지는 function 선언은 제외).
- `omc-patch` 가 링크를 따라 플러그인 폴더 밖에 쓸 수 있던 것. 모든 모드에서 쓸 파일이 링크로 폴더 밖을 가리키거나 백업 자리가 링크면 쓰지 않고 실패로 센다. 그래서 되돌리기도 종료 코드 1 과 `되돌리기를 끝내지 못했습니다.` 로 끝날 수 있다. 되돌리기는 링크로 심은 hooks.json 수동 백업 후보도 쓰지 않는다.
- `omc-patch` 의 `--root` 가 다른 플러그인 폴더도 받던 것. 이름표(`.claude-plugin/plugin.json` 의 name, 없으면 `package.json` 의 name)가 OMC 가 아니면 멈춘다. 이름표가 없는 폴더는 통과한다.
- `omc-patch` 가 `--check` 와 `--revert` 를 함께 받으면 되돌리기로 파일을 쓰던 것. 이제 아무것도 하지 않고 종료 코드 1 로 멈춘다.
- `omc-patch` 의 git 호출이 셸의 `GIT_DIR` 같은 변수를 물려받던 것. git 훅처럼 그 변수를 내보낸 셸에서 부르면 마켓플레이스가 아니라 그 저장소의 origin 을 고정했다. 이제 git 이 다른 저장소로 옮겨 갈 때 지우는 변수(`git rev-parse --local-env-vars`)를 지우고 부른다.
- `omc-patch` 가 마켓플레이스의 `.git` 이 깨졌을 때(중단된 clone 등) 위쪽 저장소의 origin 을 고정하던 것. git 이 마켓플레이스 밖으로 올라가 dotfiles 로 관리하는 `~/.claude` 같은 저장소를 골랐다. 이제 마켓플레이스 바로 위 폴더를 `GIT_CEILING_DIRECTORIES` 로 막는다.
- `omc-patch` 의 되돌리기가 되돌리지 못한 것이 남아도 `되돌리기 완료.` 와 종료 코드 0 으로 끝나던 것. 백업이 없는 패치 파일, 손 수정, 되돌리지 못한 hooks.json(수동 백업이 여러 개이거나, 후보가 링크뿐일 때)을 세어 `되돌리기를 끝내지 못했습니다. 되돌리지 못한 것 N건.` 과 종료 코드 1 로 끝낸다. 끝 줄의 건수는 `실패 N건` 까지 링크로 같은 폴더를 가리키는 판 폴더가 여럿이어도 파일마다 한 번 센다. 링크라서 쓰지 않은 후보는 이름을 댄다.
- `omc-patch` 의 되돌리기가 hooks.json 에 PostToolUse 가 그대로인데도 수동 백업을 찾던 것. 후보가 하나면 지금 내용을 그 백업으로 덮어썼고, 여럿이면 되돌릴 것이 없는데도 경고를 냈다.
- `omc-patch` 의 되돌리기가 `PINNED` 내용이 `null` 이면 TypeError 로 멈추던 것.
- `omc-patch` 의 되돌리기가 origin 이 고정 상태가 아니면 `PINNED` 의 값으로 origin 을 쓰던 것. 다른 기기의 값은 쓰지 않는다고 알리면서도 썼고, host 가 없는 기록은 그 검사도 지나갔다. 원래 URL 은 고정한 origin(`omc-pinned://` 뒤)에 있으므로, 이제 거기서만 되돌리고 `PINNED` 는 기록으로만 본다.
- `omc-patch` 가 파일에서 읽은 값(`PINNED` 의 host, hooks.json 수동 백업과 훅 스크립트의 파일 이름, `--check` 가 보이는 origin)을 그대로 출력하던 것. 줄바꿈이 든 값이 도구가 낸 것 같은 `[!]` 줄을 만들 수 있었다. 이제 줄바꿈, 제어 문자, 글자 순서를 바꾸는 유니코드 서식 문자를 `?` 로 바꾼다.
- `update-banker` 가 적은 `claude plugin update` 옵션. Claude Code 2.1.296 의 help 에 맞춰 `--json`, `-y/--yes`, `--accept-command` 를 더하고 `--scope` 기본값을 auto-detect 로 고쳤다.

### Changed
- `omc-patch` 의 안내 문구. 헬퍼 자리 결함에는 인자 없는 `--revert`(모든 판, 고정 해제) 대신 `--revert --root "<활성 폴더>"` 를 안내한다. `--no-update` 진단은 `인자 없이` 대신 `--check 없이 --no-update 로` 다시 실행하라고 안내한다. 그래서 스킬의 대체 규칙 두 개를 지웠다.
- `omc-patch` 도구의 함수를 나눠 함수 규칙(50줄, 복잡도 10)을 지킨다. npm 에 올라간 OMC 32개 판(4.14.0~5.7.1)에서 옛 도구와 진단, 패치 결과, 되돌리기, `--scan` 결과가 바이트까지 같다.
- 도구 머리 주석이 `--root` 를 활성 캐시 폴더에도 쓴다고 적고, 런처와 README 는 킷 배포 폴더에만 있다고 적는다.
- 이번 수정 뒤에도 npm 의 OMC 33개 판(4.14.0~5.7.2)에서 깨끗한 폴더의 진단, 적용, 재진단, `--scan`, 되돌리기 출력과 결과 파일이 0.17.0 의 도구와 바이트까지 같다. 패치하지 않은 파일 41,411개의 `--scan` 결과도 같다.
- `omc-patch` 시험이 개발자의 전역, 시스템 git 설정, 템플릿 훅, 셸의 저장소 변수(`GIT_DIR` 등)를 읽지 않는다. git 2.32 미만도 전역 설정을 읽지 않게 `HOME` 을 바꾼다. git 훅에서 시험을 돌려도 개발자의 저장소를 건드리지 않는다.

## [0.17.0] - 2026-10-14

### Fixed
- **`omc-patch` 가 옛 킷이 남긴 헬퍼 자리 결함을 찾아 고친다.** 이 스킬 밖에서 쓰던 이전 판의 패치 도구(옛 킷)는 시간 제한 헬퍼(`__omcRaceImport`)를 첫 사용 지점 앞에 넣었다. 그 자리가 최상위 `try { }` 안이면 다른 블록의 import 가 ReferenceError 로 실패하고, 훅의 `catch` 가 그 오류를 삼켜 project-memory 같은 훅이 조용히 꺼졌다.\
  banker 0.16.x 의 도구는 새로 패치할 때 헬퍼를 맨 앞에 넣었지만, 옛 킷이 남긴 이 결함은 진단하지 못하고 `결과: 모두 적용된 상태입니다.` 를 냈다. 이제 `--check` 가 `헬퍼 자리 결함 N건` 을 알리고, 적용은 그 파일을 건드리지 않은 채 되돌린 뒤 다시 적용하라고 안내한다. 스킬은 활성 폴더만 `--revert --root` 로 되돌린 뒤 다시 패치한다. 백업이 없어 되돌릴 수 없거나 다시 해도 같으면 반복하지 않고 멈춰 보고한다.
- 3d-intro-build 와 motion-graphic-make 의 미리보기 서버가 `.md`, `.txt`, `.log`, `.jsonl` 을 글(`text/plain`)로 보낸다. 지금까지는 `application/octet-stream` 이라 브라우저가 열지 않고 내려받았다. ultra-chain 보고서의 산출물 링크(조사 보고, 계획, 시험 로그)가 같은 서버를 쓴다.
- 요청 제목에 붙여넣기 태그(`<pasted_content id="…">`)가 원문으로 보이던 것. 태그만 지우고 붙여넣은 글은 남긴다.
- 링크 경로로 부르면 아무것도 하지 않고 종료 코드 0 으로 끝나던 스크립트 9개. 3d-intro-build 의 `serve.mjs`, `curate.mjs`, `verify-intro.mjs`, `assemble.mjs`, 그중 `serve.mjs` 와 `curate.mjs` 의 사본 3개(motion-graphic-make 에 둘, ultra-chain 에 `serve.mjs`), vertical-pptx 의 `verify_a4p.mjs`, obsidizer 의 `obsidize.mjs` 다.\
  Node 는 `import.meta.url` 쪽 링크만 풀어, 부른 경로를 그대로 비교하면 직접 실행이 아니라고 판단했다. 이제 두 경로를 모두 실제 경로로 바꿔 비교한다.

### Added
- **`ultra-chain` 스킬을 추가했다.** 자료 조사, 모호성 제거, 합의 계획, 목업 승인, 구현, OS 시험과 합의 검증, 시각 검토, 과정 시각화, 결과 공유의 9단계를 한 명령으로 잇는다. 단계마다 기존 스킬(deep-research, ultra-interview, ralplan, ralph, ralph-qa, remains 의 박스 도구)을 부른다.\
  기존 도구에 없던 다섯 가지를 채운다. ralplan(검토자 2명) 뒤에 검토자 3명 이상의 합의를 더하고, 구현 전 목업을 보여 승인받는다. 박스 시험 원문을 넣어 합의 검증을 받고, 목업 대비 기계 대조와 독립 에이전트의 화면 판정으로 사람이 볼 곳을 줄인다. 실행 기록에서 단일 HTML 과정 보고서를 만든다.\
  사람이 볼 곳을 인터뷰의 취향 질문, 목업 승인, 외부 공유 확인으로 줄였다. 시작 전 점검과 합의 실패 같은 예외의 질문은 따로 있다. `--auto` 면 목업 승인도 묻지 않고 사람 확인 목록에 남긴다. 실행 기록(`chain-ledger.mjs`), 보고서(`chain-report.mjs`), 캡처(`capture.mjs`) 스크립트와 3d-intro-build 의 미리보기 서버 사본을 싣는다. Codex 에서는 OMX `ralph` 에 `--critic` 이 없어 critic 검토 루프를 직접 돈다.
- `omc-patch` 도구의 `--root <플러그인 폴더>` 와 `--scan <파일>...`. `--root` 는 그 폴더 하나만 진단, 적용, 되돌리기 하고 버전과 마켓플레이스 고정은 건드리지 않는다. `--scan` 은 헬퍼 선언의 블록 깊이와 감싼 자리를 JSON 으로 내고 파일을 바꾸지 않는다.
- `omc-patch` 검증의 `scripts/probe-pm.mjs`. OMC 의 project-memory 훅을 임시 폴더의 스크래치 프로젝트(홈, 설정 폴더, 상태 폴더 포함)에서 돌려 `project-memory.json` 이 실제로 생기는지 본다. 결함이 있어도 훅은 종료 코드 0 과 `{"continue":true}` 를 내기 때문이다. 이 세션의 `CLAUDE_*`, `OMC_*`, `GIT_*` 변수는 넘기지 않는다.
- **`/progress` 를 켜면 모델에게 할 일 도구 `mcp__banker__todo` 를 준다.** Claude 5 모델에는 TaskCreate, TodoWrite 가 없어, 계획 파일이 없는 작업은 요청 단위로만 보였다.\
  모델이 여러 단계 작업을 시작할 때 할 일 목록을 보내면 TodoWrite 처럼 그 목록이 단계가 되고, 진행 중 항목 아래에 도구 호출이 붙는다. 도구는 지연 도구(ToolSearch) 뒤가 아니라 앞 목록에 둔다. 내장 작업 목록 도구가 있는 세션에는 더하지 않는다. 잘못된 목록은 이유를 담아 거절한다.

### Changed
- `omc-patch` 도구의 `TARGET_VERSION` 이 5.3.0 에서 5.7.0 으로 바뀌었다. 인자 없는 apply 만 이 값을 쓰고, 스킬은 적용과 진단에 늘 `--no-update` 를 붙여 쓰지 않는다.
- **`/progress` 패널이 계획 파일 전체를 접고 펴는 목록으로 보인다.** 0.16.3 은 계획에서 단계만 골라 보여, 단계 규칙에 맞지 않는 계획은 제목과 "단계 없음" 만 보였다.\
  이제 Notion 토글 목록처럼 제목이 그 아래 내용을, 목록 항목이 하위 항목을, 표가 행을, 코드 블록이 줄을 품는다. 처음에는 큰 제목만 접힌 채 보이고, 화살표나 제목 글자를 누르면 펼친다. 글은 줄을 바꿔 보이고, 1000자를 넘는 부분은 줄임표로, 코드 줄은 200자에서 자른다. 번호와 상태 글자는 따로 두어 둘째 줄을 글 시작에 맞춘다.
- 체크박스 항목은 완료나 대기를, 체크박스가 아닌 제목과 항목은 그 아래 체크 수(`2/5`)를 보인다. 계획 제목 줄의 수(`1/4 완료`, `3단계`)는 지금까지의 단계 규칙으로 세고, 단계가 없으면 수를 보이지 않는다.
- ralph PRD 는 이야기 아래 설명, 수용 기준, 메모를, ultragoal 은 목표 아래 objective, 근거, 실패 이유를 품는다. PRD 의 계획 제목은 project 와 description 이다.
- 펼친 상태는 제목 경로로 기억해, 턴마다 파일을 다시 읽어도 그대로다(표와 코드 블록은 행이나 줄이 늘어도). 다른 계획 파일로 바뀌면 처음 모양으로 돌아간다. 트리는 3000개 노드, 목록 12단계, 코드 블록 200줄까지 읽고(JSON 계획은 512 Ki 자까지), 화면에는 300줄, 4만 자까지 그린다. 그보다 길면 끝에 그렇다고 적는다.
- 세션이 직접 쓴 계획은 단계 규칙에 맞지 않아도 앞 계획을 대신한다. 하위 에이전트가 쓴 문서와 읽기만 한 문서는 단계 있는 계획을 대신하지 않는다.
- 엔진이 그리지 못하는 글자(사설 영역 문자, 양방향 제어 문자)를 지우고, 계획 파일은 일반 파일만 읽는다. 해석은 줄 안의 CR 이나 이름이 겹치는 노드로도 느려지지 않는다.

### Notes
- ultra-chain 은 작은 Node CLI 저장소에서 9단계 전 과정을 실제로 돌려 본 뒤 고쳤다. 고친 것: 3단계 계획 작성자에게 목업, 대조, 박스 실행기 계약을 함께 넘김. 5단계에서 ralph 가 PRD 와 상태를 만들지 않았으면 문서 꼴대로 쓰고 OMC 내부 모듈을 쓰지 않음. 7단계 캡처를 `--full` 로 찍고 잘린 수용 기준은 통과로 적지 않음(`capture.mjs --help` 추가). 3단계 명세 공백의 개정 규칙, ralplan 기록 꼴, 사전 점검 시간, 플러그인 판 확인, 대조 단위, 기록 명령의 진행 줄(`progress`), 보고서가 실제 파일만 링크하고 같은 요청 줄을 한 번만 보임.
- OMC 5.7.1 사본에서 재현했다. 옛 방식으로 패치하면 헬퍼 자리 결함 5건이 생기고 project-memory 확인이 RED 였다. 활성 폴더를 되돌리고 다시 패치하자 결함 0건, 헬퍼 깊이 모두 0, 확인 GREEN 이었다.

## [0.16.3] - 2026-10-12

### Fixed
- **`/progress` 패널에 계획이 보인다.** Claude Code 2.1.296 은 Claude 5 모델에 작업 목록 도구(TaskCreate, TaskUpdate, TodoWrite)를 주지 않아, 패널은 요청 단위 단계만 보였다.\
  이제 세션이 쓰거나 읽은 마지막 계획 파일의 단계를 맨 위에 보인다. 읽는 파일은 `.omc/plans/*.md`, `docs/superpowers/plans/*.md`, `~/.claude/plans/*.md`, ralph `prd.json`, ultragoal `goals.json` 이다. PRD 의 `passes`, goals 의 `status`, 계획의 체크박스가 있으면 완료와 진행 중을 표시한다. 파일은 그 파일을 고친 도구 호출이 끝날 때와 턴의 시작과 끝에 다시 읽는다. 세션이 만지지 않은 파일은 보이지 않는다.
- 계획 문서의 단계는 다음 순서로 고른다. superpowers 의 `### Task N:` 제목, 같은 수준의 `Phase N` 이나 `N단계` 제목 묶음, 맨 위 수준의 체크박스, 이름이 단계인 구역(작업 순서, 구현 단계, Implementation Steps 등)의 번호 목록이나 하위 제목. 코드 블록 안의 줄과 수용 기준 구역의 체크박스는 단계가 아니다.
- 계획 폴더의 검토 문서(이름이 `-critic.md`, `-architect-r2.md`, `-review.md`, `-verdict.md` 처럼 끝나는 파일)와 `open-questions.md` 는 계획으로 보지 않는다. 하위 에이전트가 계획을 읽기만 하면 패널의 계획이 바뀌지 않는다. 단계가 없는 문서는 단계가 있는 계획을 대신하지 않는다.
- 슬래시 명령의 단계 제목이 `<command-message>` 태그 원문이 아니라 `/명령 인자` 로 보인다. 그 밖의 하네스 태그(`<system-reminder>` 등)도 제목과 설명에서 지운다.
- 백그라운드 작업이 끝났다는 알림(`<task-notification>`)과 팀원 메시지가 단계를 새로 만들지 않는다. 직전 요청의 단계 아래에 한 줄로 붙고, 그동안 그 단계를 진행 중으로 보이되 원래 결과와 걸린 시간은 그대로 둔다. 실패한 작업은 실패 행으로 보인다. 다른 세션에서 온 메시지는 `[다른 세션]` 단계가 된다.
- 긴 제목은 패널 폭에 맞춰 자른다(한글과 기본이 이모지인 문자는 2칸). 상태 글자가 다음 줄로 넘어가지 않는다.

## [0.16.2] - 2026-10-11

### Security
- **3d-intro 가 프로젝트 폴더에 든 파일로 실행할 프로그램을 정하지 않는다.** 0.16.1 까지는 남이 만든 저장소에서 3d-intro-build 를 돌리면, 그 저장소가 커밋해 둔 파일이 실행될 수 있었다.\
  프로젝트 키 파일(`.env.3d-intro.local`)의 `FFMPEG_PATH` 를 ffmpeg 로 실행했다. 이제 그 값은 읽지 않고 이름만 알린다. 독립 검증(`verify-intro.mjs`)은 프로젝트의 `node_modules/playwright` 를 먼저 불러왔다. 이제 `--playwright-from-project` 를 줄 때만 읽는다. Windows 에서는 `npm root -g` 를 프로젝트 폴더에서 돌려 그 폴더의 `npm.cmd` 가 먼저 실행될 수 있었다. 이제 홈 폴더에서 돌린다.
- ffmpeg 는 셸의 `FFMPEG_PATH`, 홈 설정 파일 `~/.config/banker/3d-intro/settings.env`, 예전 판이 홈 키 파일에 남긴 값, `PATH` 의 절대 경로 항목, `ffmpeg-static` 순으로 찾는다. 경로는 절대 경로만 받고, `PATH` 의 `.` 같은 상대 항목은 건너뛴다. 설정 파일에는 키를 두지 않는다.
- 키 파일에 줄바꿈이 든 값이나 변수 이름이 아닌 키를 쓰지 않는다. 0.16.1 까지는 콘솔 샘플의 여러 줄 값이 홈 키 파일에 `FFMPEG_PATH` 나 두 번째 endpoint 줄을 심을 수 있었다.
- `3d-intro-setup` 의 `ffmpeg-static` 폴백은 프로젝트가 아니라 홈의 전용 폴더(`~/.config/banker/3d-intro/tools`)에 설치한다. 프로젝트의 `.npmrc` 와 스크립트가 끼어들지 않는다. 새로 만드는 설정 폴더는 0700 이다.

### Notes
- 예전 판이 프로젝트 키 파일에만 ffmpeg 경로를 남겼고 `PATH` 에 ffmpeg 가 없다면, 3d-intro-build 가 "ffmpeg not found" 로 멈춘다. 셸에서 `export FFMPEG_PATH=<절대 경로>` 한 뒤 `3d-intro-setup` §2 를 한 번 다시 돌리면 홈 설정 파일에 남는다.
- 프로젝트에만 playwright 를 설치했다면 독립 검증에 `--playwright-from-project` 를 준다.

## [0.16.1] - 2026-10-11

### Security
- **3d-intro 의 API 키는 https 로만 간다.** 0.16.0 은 Sora 영상 생성, Azure 이미지 생성과 목록, setup 프리플라이트가 `http://` endpoint 에도 키를 평문으로 보냈다(https 확인은 Sora `resumeClip` 에만 있었다).\
  이제 키 헤더가 실린 요청은 https 로만 가고, http 는 이 기기의 localhost 만 허용한다. 그 밖의 http endpoint 는 보내기 전에 막는다. Sora 영상 단계는 `invalid_request` 로 멈추고, 그 밖의 호출은 `HTTP 0 (EINSECURE)` 오류다. WAN endpoint 도 https 만 받는다.
- **리다이렉트로 키, 프롬프트, 유료 제출이 다른 곳에 가지 않는다.** 0.16.0 의 fetch 는 리다이렉트를 따라가며 `api-key` 헤더를 다른 출처에 넘겼고, 307, 308 에서는 프롬프트와 프레임을 다시 보냈다. 이제 리다이렉트를 직접 따라간다(최대 5회).\
  다른 출처로는 키 헤더 없이 본문 없는 GET 만 보낸다. 본문이 있는 요청은 다른 출처로 따라가지 않아, 그곳의 401, 429 를 키의 답으로 읽고 다른 키로 다시 제출하는 일(이중 과금)이 없다. https 를 벗어나는 리다이렉트(예: 다운로드 URL 이 `http://169.254.169.254` 로 보내는 것)도 따라가지 않는다. Location 이 URL 이 아니면 그 제출을 "보내지 않음" 으로 보지 않는다.
- **`3d-intro-setup` 이 키를 채팅이나 명령줄로 받지 않는다.** 키는 사람이 `umask 077` 로 만든 키 파일에 직접 적거나, 콘솔 샘플을 비공개 파일로 저장하면 에이전트가 화면에 내지 않고 합친다.\
  합칠 때는 `resolveCreds` 가 이미 읽는 키 파일(홈 fallback 포함)에 쓰고, 홈 키 파일이 있으면 프로젝트 키 파일을 새로 만들지 않는다(만들면 홈의 키가 가려진다). 파일의 다른 키를 바꾸면 길이로만 알린다. 샘플의 endpoint 가 다른데 샘플에 키가 없으면 저장하지 않는다(기존 키가 새 host 로 가지 않게). SDK 샘플의 `api_key=subscription_key` 같은 변수 이름은 키로 읽지 않는다.\
  키가 대화나 명령에 드러났다면 Azure 포털의 Regenerate, Model Studio 콘솔의 API Key 관리에서 교체한다.
- 화면, 오류, 로그에 키가 실리지 않는다. `redact` 는 길이만 보인다(0.16.0 은 앞뒤 4자를 보였고, `sk-ws-` 키는 앞이 상수라 뒤 4자가 드러났다). URL 이 아닌 endpoint 값(붙여 넣은 키일 수 있음)은 원문 대신 `null` 이다. WAN 다운로드 실패 오류의 서명 URL 은 `err.videoUrl` 로만 읽히고 JSON 과 `console.error` 에는 실리지 않는다.
- WAN 풀 상태 파일은 무작위 이름의 임시 파일을 배타적으로 만들어 써서, 미리 심어 둔 링크를 따라 다른 파일을 덮지 않는다. 폴더는 0700, 파일은 0600 이고, 쓰기나 이름 바꾸기에 실패하면 임시 파일을 지운다.

### Fixed
- 서버의 `Retry-After` 를 1초에서 10분 사이로만 받는다. 0.16.0 은 `999999999` 면 키를 31년 쉬게 했고, `0` 이면 기다리지 않고 다시 시도했다. 쉬는 키의 기록은 `resetPoolState({ creds, labels })` 로 지운다.
- setup 프리플라이트가 status 0 의 이유(`EINSECURE`, `ERR_INVALID_URL` 등)를 보인다. FLUX 가 다른 리소스면 그 키를 `AZURE_IMAGE_SERVICES_API_KEY` 로 키 파일에 적는다.

## [0.16.0] - 2026-10-11

### Added
- **`3d-intro-build` 의 영상을 WAN 키 풀로 만들고, 풀이 소진되면 Sora-2 로 폴백한다.** 새 공유 모듈 `references/video-pool.mjs` 의 `generateClip` 이 모든 leg 의 진입점이다.\
  WAN(Alibaba Cloud Model Studio, 기본 `wan3.0-video-prime`)은 `WAN_<n>_ENDPOINT`·`WAN_<n>_API_KEY` 를 개수 제한 없이 받아, 가장 오래전에 쓴 키부터 고른다. 할당량 소진(`AllocationQuota.*`·`Arrearage` 등)과 모델 권한 없음은 그 키를 24시간 쉬게 한다. 요청 속도 429 는 `Retry-After` 만큼 쉬게 할 뿐 퇴출하지 않고, `Throttling.AllocationQuota` 만 연속 3회면 1시간 쉬게 한다. `InvalidApiKey` 키는 제외한다. 상태는 `~/.config/banker/3d-intro/video-pool-state.json` 에 지문(엔드포인트, 키, 모델)으로만 남는다.\
  같은 leg 는 두 번 과금하지 않는다. 다른 키로 다시 내는 것은 첫 제출이 task 를 만들지 않은 게 확실할 때뿐이다(서버의 거절, 요청을 보내기 전 연결 실패, 키 할당량이나 알려진 일시 오류로 FAILED 나 CANCELED 된 task). 처음 보는 코드나 코드 없이 끝난 task 는 입력 탓이거나 과금됐을 수 있어 다시 내지 않고 `taskId` 를 담아 멈춘다. 폴링 시간 초과와 다운로드 실패도 `taskId` 를 담아 멈추고, 제출 중 연결이 끊기면 task 가 생겼는지 콘솔에서 확인하라며 멈춘다. 끝나지 않은 task 는 `resumeClip` 으로 새 제출 없이 마저 받는다. Sora job 이 사라졌으면(4xx) `resumeClip` 은 첫 폴링에서 멈추고, Sora 크레덴셜이 없거나 endpoint 가 URL 이 아니면 보내기 전에 멈춘다.\
  검열(`DataInspectionFailed`)과 `ModelNotFound` 같은 설정 오류는 다른 키나 Sora 로 넘기지 않는다. endpoint 나 모델이 형식에 맞지 않는 WAN 항목(URL 이 아닌 endpoint, 공백이 든 모델, 모델 칸에 붙인 키 등)은 건너뛰고, 모든 항목이 그렇다면 Sora 로 넘기지 않고 멈춘다. `poolSummary` 는 그 항목을 `malformed` 로 보고해, 유료 스틸을 만들기 전의 무료 점검에서 잡힌다. 형식이 잘못된 값과 네트워크 오류 문구는 출력과 오류 메시지에 싣지 않는다(키가 들어 있을 수 있음).\
  2026-10-09 실측: `wan3.0-video-prime` 480P 2초 클립 1개를 첫 프레임 data URI 로 만들어 97초에 받았고, 클립 첫 프레임과 입력 프레임의 SSIM 은 0.92 였다. WAN 은 첫+끝 프레임(`first_frame`·`last_frame`)도 받아 two-image 커넥터를 만들 수 있다(끝 프레임 경로는 UNVALIDATED).
- **`3d-intro-setup` 이 WAN 풀을 저장하고 무과금으로 검증한다.** 키마다 존재하지 않는 task 를 GET 해 200(유효)과 `401 InvalidApiKey`(무효)를 가른다. 남은 할당량은 조회 API 가 없어 확인하지 못한다. 형식이 잘못된 항목은 원래 값 대신 `BadEndpoint`, `BadModel` 로 보고한다.
- **`omc-patch` 스킬을 추가했다.** OMC 가 자동 업데이트되면 사라지는 로컬 훅 패치(훅 스크립트 최상위 `await import(...)` 의 10초 제한, `hooks.json` 의 `PostToolUse` 훅 제거)를 활성 버전에 다시 적용하고, OMC 마켓플레이스 `origin` 을 `omc-pinned://<원래 URL>` 로 바꿔 자동 업데이트를 막는다.\
  진단(`check`), 사용자 확인, `--no-update` 적용, 검증, 되돌리기(`revert`) 순서로 진행한다. 도구 `scripts/omc-patch.mjs` 는 정본에 두 가지 수정(헬퍼를 모듈 맨 앞에 둠, 마켓플레이스 폴더에 제 `.git` 이 있을 때만 고정)을 더한 사본이고, Node 18 이상과 `git` 이 필요하다. 첫 수정 전에는 최상위 `try { }` 블록이 둘 이상인 훅(OMC 5.6.x `project-memory-session.mjs`)에서 두 번째 import 가 조용히 실패했다. Codex 에서 실행해도 Claude Code 의 OMC 캐시만 다룬다.
- **`remains` 스킬을 추가했다.** 남은 버그, 하자, 미검증 항목을 찾아 표 하나로 보여 준다. 이번 대화에서 미검증이나 보류로 남긴 것, 인계 문서, 코드의 `TODO`, 건너뛴 시험, git 상태를 모으고 프로젝트의 시험을 돌린다. 읽기와 시험 실행만 하고 고치거나 커밋하거나 push 하지 않는다.\
  테스트박스를 `~/.config/banker/test-boxes.json` 에 등록하면(SSH 키 접속만, 비밀번호 칸은 거부) `scripts/boxes.mjs` 가 접속을 확인하고(`probe`) 같은 시험을 모든 박스에서 동시에 돌린다(`run`). 보내는 것은 추적 파일의 커밋된 내용뿐이고(줄 끝 변환 없음), `--ref worktree` 면 커밋하지 않은 변경도 보낸다. Linux, macOS 박스는 `mktemp -d` 로 만든 개인 폴더에서, Windows 박스는 명령을 `.cmd` 파일로 돌리고, root 로 접속하는 Linux 박스는 `runAs` 계정으로 돌린다. 박스에 둔 것은 끝나면 지우고, 시간 초과, 연결 끊김, 중단(SIGINT, SIGTERM) 때는 박스에서 시작한 프로세스를 먼저 끝낸다. 지우지 못하면 결과에 `cleaned: false` 로 알린다.
- **`trouble-shooting` 스킬을 추가했다.** 문제를 조사해 현상, 문제점, 원인, 해결방법, 조치계획을 세우고 표 하나로 간결히 보고한다(문제마다 한 행). `--no-plan` 이면 조치계획 없이 해결방법까지만 한다. 원인은 근거로 확인하고 확인하지 못한 원인은 추정과 확신 수준을 표시하며, 고치지 않고 보고만 한다.
- **`/progress` 명령을 추가했다(Claude Code 의 mod).** 진행 상황 패널을 켜고 끈다. `/progress` 와 `/progress show` 는 켜고 끄기를 번갈아 하고, `on` 과 `off` 는 그대로 켜거나 끈다. 패널이 다른 플러그인의 패널 뒤에 탭으로 가려져 있으면 `show` 와 `on` 은 닫지 않고 앞으로 올린다. 다른 인자에는 사용법을 보여 준다. 즉시 명령으로 등록해 작업 중에 입력해도 바로 실행된다(즉시 실행은 2.1.289 이상에서 확인). 명령이 오류나 시간 초과로 실패하면 이유를 한 줄로 답하고, 마크다운 대체 명령으로 넘어가지 않는다.\
  단계는 Claude 가 쓰는 작업 목록(TaskCreate, TaskUpdate 나 TodoWrite)이다. 이 모듈이 보기 전에 만든 작업(`--continue`, `--resume`)도 TaskList, TaskGet 결과와 TaskUpdate 로 채운다. 항목이 모두 완료된 목록은 다음 요청이 올 때까지 보이고, 그 뒤로는 다시 요청이 단계다. 하위 에이전트의 TodoWrite 는 그 에이전트의 목록이라 넣지 않는다. 작업 목록이 없으면 이 세션의 요청 하나하나가 단계이고, 실행 중인 요청이 진행 중인 단계다. 아직 요청이 없으면 "진행 중인 작업 없음" 단계 하나를 보인다.\
  단계를 누르면 목록 아래에 간결한 설명(요청이나 작업 내용, 상태, 걸린 시간, 도구 호출 수)이 나온다. 작업의 걸린 시간은 진행 중이 된 때부터 잰다. 화살표를 누르면 그 단계가 진행 중일 때 한 도구 호출(하위 에이전트와 백그라운드 에이전트 것 포함)이 한 단계 깊이로 펼쳐지거나 접히고, 최근 30개까지 보인다. 요청이 끝난 뒤에 백그라운드 에이전트가 한 호출은 마지막 단계 아래에 붙는다. 하위 항목을 눌러도 설명이 나온다. 단계는 50개까지 두고 넘치면 오래된 요청이나 끝난 작업부터 뺀다. 단계마다 도구 호출은 최근 200개를 두고, 호출 수는 전부 센다. 단계 이름과 설명의 제어 문자는 지운다(2.1.288 이하는 붙여넣은 이스케이프 문자가 아래 줄을 덮어 그린다).\
  mod 가 없는 Claude Code(2.1.250 에서 확인)에서는 `/progress` 가 `commands/progress.md` 로 가고, UserPromptExpansion 훅(`hooks/progress-fallback.mjs`)이 모델을 부르지 않고 "mod 를 지원하지않는 claude code 버전입니다" 만 보인다. 2.1.286 과 2.1.296 에서 패널, 토글, 마우스 누름을 확인했다. Codex 에는 이 명령이 없다.
- **`3d-intro-build` 가 유료 단계마다 검토 페이지로 판정을 받는다.** `curate.mjs` 가 스틸과 클립 단계를 다루고, 산출물마다 카드 하나에 프롬프트 전문, 제외 프롬프트, 모델, 크기나 길이, 첫과 끝 프레임, 생성 시각, 비용, 경로, sha256 을 함께 보인다. sha256 은 파일을 나눠 읽어 큰 렌더도 재고, 서버를 띄울 때 미리 계산한다. 같은 장면의 테이크는 가로로 비교하고, 맨 위에 승인 수와 누적 비용, 승인 예산이 보인다.\
  판정은 페이지에서 저장하거나 대화로 받아(`--record`) 단계별 `decisions.json` 에 남긴다. 탈락한 테이크는 `--archive` 로 `rejected-YYYYMMDD/` 에 옮긴다. 모든 장면이 승인돼야 영상 단계로 간다.
- **`3d-intro-build` 의 결과 페이지에 인라인 script, style 이 없어 엄격한 CSP 에서 돈다.** 설정은 `intro.js`, 테마는 `theme.css`, 엔진 CSS 는 엔진 파일에서 글자 그대로 뽑은 `scrub-engine.css` 다. 엔진이 여전히 주입하는 `<style>` 하나의 CSP 해시(`styleHash`)를 조립이 알려 준다. 그 해시를 `style-src` 에 더하면 콘솔 오류가 없고, 더하지 않아도 같은 규칙이 적용된다. 실제 Chromium 에서 두 경우를 확인했다. 엔진과 템플릿 파일은 그대로다.
- **장면 단위 이동과 흐린 유리 패널(선택).** `stepNav` 를 켜면 휠 제스처 하나, 방향키, PageDown, Space, 30px 넘는 스와이프가 정확히 한 장면을 이동한다. 이동 중 입력은 최신 하나만 남겼다가 실행한다.\
  마지막 장면 다음은 본문 맨 위이고, 위 입력 한 번으로 돌아온다. 마지막 장면의 아래 입력 보호(`lastGuardMs`, 250ms)는 출처 프로젝트에서도 검증 중인 값이다. 메인화면 버튼은 마지막 클립이 끝까지 재생된 뒤 보이며, 움직임 줄이기 설정에서도 보인다. 건너뛰기 링크(애니메이션 없이 바로 이동, 포커스 이동), 마우스와 터치 안내, 클립 미리 받기(휴대폰과 Save-Data 에서는 처음 3개만)와 같은 주소 요청 합치기를 함께 한다. 본문 요소는 입력 때마다 찾으므로 스크립트 뒤에 그려지는 본문도 되고, 없으면 마지막 장면 뒤 스크롤을 가로채지 않는다. `panel: "glass"` 는 흐린 유리 패널이다. 기본값은 어두운 장면용이고, 본문 대비 4.5 는 독립 검증에서 잰다.
- **정지와 비행 모드(선택, 이 스킬에서 미검증).** 장면마다 스틸을 1초 영상으로 인코딩한 정지 클립(`stillToClip`, 무료)을 두고, 장면 사이를 WAN 의 첫, 끝 프레임 지정 비행 클립으로 잇는다(`order: ['wan']`, Sora 폴백 없음). `estimateCost` 의 `mode: 'holdFlight'` 는 비행 클립만 센다. WAN 첫, 끝 프레임 경로는 유료 스모크로 확인하지 않았다.
- **실제 브라우저 측정 `verify-intro.mjs`(독립 검증용).** 화면 크기마다 새 컨텍스트에서 장면별 패널 위치, 헤더, 안내와 장면 점 겹침, 가로 넘침, 콘솔 오류, 글자를 숨긴 줄 단위 최저 대비(CTA 버튼 글자 포함)와 상단 CTA 의 글자 대비를 잰다. 두 번째 장면부터는 클립이 있는데 그려지지 않으면 실패다. 기본 화면에 가로로 든 휴대폰(844x390)이 있다. 장면 단위 이동이면 휠과 관성, 키, 스와이프, 메인화면 버튼, 건너뛰기 링크도 잰다. 검증 목록은 `verify.md` 다. Node 용 playwright 패키지와 Chromium 이 필요하다(`npx playwright install chromium` 은 브라우저만 받는다).
- **`motion-graphic-make` 에 단계 관문.** 계획 승인, 스냅숏 검토 페이지(구성 지시문과 함께), 렌더 승인과 검토, 사이트 배치(선택), 독립 검증, 정리 순서다. 렌더링은 계속 hyperframes 가 한다. 검토 페이지와 서버는 `3d-intro-build` 와 같은 파일이다.

### Fixed
- `/graceful-pause` 의 로그 줄이 플러그인 이름을 두 번 붙이지 않는다. 엔진이 플러그인 이름을 붙이는데 문구에도 `banker: ` 가 있어 `banker: banker: ...` 로 보였다.
- **`ralph-qa` 시험이 Windows, macOS 에서도 통과한다(시험만 바꿈).** 전에는 Windows 에서 40건, macOS 에서 2건이 실패했다. Windows 에서는 `verifier-probe` 시험의 가짜 세계가 파일과 폴더를 `\` 와 `/` 어느 쪽으로 찾아도 같게 본다(probe 는 실행 OS 의 규칙으로 경로를 붙인다). `gemini-seat` 시험은 임시 폴더의 실제 경로를 쓰고(macOS 의 `/var` 는 `/private/var` 링크), `.env` 시험 동안 계정 홈을 따로 만든 폴더로 두고(Windows 의 임시 폴더는 계정 홈 안) 두 홈(GEMINI_CLI_HOME, 계정 홈)의 `.env` 를 각각 확인한다. 긴 이름 시험의 가짜 경로는 임시 폴더가 있는 드라이브의 뿌리에서 시작한다.
- **스크럽 엔진의 화면 결함을 페이지 쪽에서 고친다(`intro-fixes.css`, 모든 인트로).** 엔진이 문구 블록에 매 프레임 인라인 transform 을 넣어 CSS 의 세로 가운데 맞춤이 사라졌다. `translate` 로 다시 가운데에 둔다. 860px 이하에서는 엔진의 장면 점이 문구 위에 겹쳤다. 오른쪽 여백을 둔다. 고정 헤더를 깨는 `overflow-x: hidden` 은 `clip` 으로 바꾼다.
- **검토 서버가 프로젝트 폴더의 모든 파일을 내주던 문제를 고쳤다(보안).** 전에는 setup 이 키를 저장하는 `.env.3d-intro.local` 도 내려받을 수 있었다. 이제 `curate-input.json` 에 적힌 테이크와 프레임 가운데 이미지와 영상만, 링크를 따라가도 프로젝트 안의 이미지나 영상일 때만 내준다(키 파일이 입력에 잘못 적혀도 내려가지 않는다). 오류 응답에는 절대 경로를 싣지 않는다. 두 서버 모두 Host 가 localhost 나 IP 주소가 아니면 거절해 DNS 재바인딩을 막고, 판정은 같은 출처의 JSON 요청만 받는다. 페이지를 연 뒤 대화로 기록된 판정은 그 페이지가 덮어쓰지 못한다(409).
- 엔진이 높이가 낮은 화면을 고려하지 않아 생기던 겹침을 고쳤다(`intro-fixes.css`). 가로로 든 휴대폰에서는 문구가 헤더 아래로 들어가고 마지막 장면은 화면 위로 넘쳤다. 이제 높이 500px 이하의 가로 화면에서는 문구를 두 단(라벨, 제목, 태그 쪽과 본문, 버튼 쪽)으로 나눠 헤더와 아래 안내 사이에 두고, 글자를 조금 줄이고 장면 번호는 숨긴다(장면 점이 같은 정보). 유리 패널이 없으면 그늘이 문구 위까지 올라온다. 860px 이하에서는 문구가 아래 안내와 메인화면 버튼 위에 선다(전에는 375x667, 360x640 휴대폰에서 겹쳤다).
- 어두운 테마에서 엔진의 주 버튼과 상단 CTA 글자가 보이지 않던 문제를 고쳤다. 엔진은 흰 글자를 테마 글자색 배경에 놓아, 글자색이 밝은 테마에서는 흰 글자가 밝은 배경에 놓였다. 이제 글자를 테마 배경색으로 칠한다. 유리 패널 위의 보조(ghost) 버튼은 패널 글자색으로 칠한다(밝은 테마에서 어두운 글자가 어두운 유리에 놓였다).
- 미리보기 서버가 잘못된 퍼센트 인코딩 URL 하나에 죽던 문제를 고쳤다(이제 400). 서빙 폴더 안에 `port.txt` 를 쓰지 않는다.
- 조립이 엔진 파일과 함께 scroll-world 의 MIT 고지(`scrub-engine.LICENSE.txt`)를 사이트 폴더에 둔다. CSP 해시는 줄바꿈을 LF 로 맞춰 계산해 Windows 의 CRLF 체크아웃에서도 엔진이 주입하는 스타일과 같다.
- `3d-intro-build` 의 `prompts.md` 가 다음 leg 의 시드를 톤 정합한 프레임이라고 적고 있었다. SKILL 과 실측대로 raw 마지막 프레임으로 고쳤다.

### Changed
- **mod 모듈 `hooks/register.mjs` 가 기능들이 함께 쓰는 이벤트를 한 번씩만 건다.** 엔진은 matcher 없는 이벤트를 모듈 전체에서 한 번만 받는다. 그래서 `session.start`, `session.end`, `turn.start`, `turn.complete` 는 `register.mjs` 가 걸고 `/graceful-pause` 와 `/progress` 의 함수를 부르며, 두 명령의 등록도 `register.mjs` 가 한다. `/graceful-pause` 의 동작은 바뀌지 않았다.
- **`generateImage` 가 HTTP 429 에 `Retry-After` 만큼 기다렸다가 같은 경로로 다시 시도한다(기본 3회).** 전에는 429 에도 classic 경로로 넘어가 같은 한도에 다시 걸렸다. `azFetch` 결과에 `retryAfterMs` 를 더했다.
- **`parseEnvFile` 이 따옴표 없는 값에서 공백 뒤의 `#` 부터를 주석으로 지운다(`=` 바로 뒤도 같음).** 전에는 주석이 값에 붙어 endpoint, 키, 모델, `VIDEO_PROVIDER_ORDER` 가 깨졌다. 공백 없이 붙은 `#` 와 따옴표 안은 그대로 두고, `persistCreds` 는 그렇게 바뀔 값(공백 뒤 `#`, 앞뒤 공백이나 따옴표)을 따옴표로 감싸 써서 그대로 돌아오게 한다.
- **`pollVideo` 가 408, 429 를 뺀 4xx 에서 바로 멈춘다(오류에 `status`, `code`).** 전에는 사라진 job 도 `maxTicks` 까지 폴링했다. 폴링 사이에 주입한 `sleep` 을 쓰고, 오류 응답의 본문은 상태로 쓰지 않는다.
- `scripts/sync-adapter.js` 가 `azure-adapter.mjs` 와 `video-pool.mjs` 두 파일을 setup 스킬로 미러링하고 검사한다.
- **`serve.mjs`, `curate.mjs` 의 서버 규칙.** 포트는 시스템이 주는 빈 번호를 쓴다(전에는 고정 후보 8개). 상태 파일(PID, 포트, 폴더)은 `serve.mjs` 가 서빙 폴더 밖에, `curate.mjs` 가 프로젝트 폴더에 둔다(내주지 않음). `--stop` 은 바인드한 주소에서 그 포트가 기록된 PID 로 답할 때만 끄고 포트가 닫혔는지 확인한다. 기록된 서버가 같은 설정으로 살아 있으면 그 주소만 알리고, 설정(`--csp`, `PREVIEW_HOST`, 떠 있는 포트나 처음 요청한 포트와 다른 `--port`)이 다르면 exit 1 로 `--stop` 뒤 다시 띄우라고 알린다(CSP 없는 서버로 검증하는 일을 막음). `serve.mjs --csp` 는 운영과 같은 CSP 헤더를 붙인다. `PREVIEW_HOST=0.0.0.0` 은 경고를 낸다. 읽을 수 없는 파일은 403 으로 답하고 서버는 계속 돌며, 브라우저가 끊은 다운로드는 파일을 닫는다. 상태 파일의 PID 가 1보다 큰 정수가 아니면 끄지 않고(`invalid-state`), `--state` 를 공유한 다른 폴더의 서버는 같은 서버로 보지 않는다.
- `curate.mjs` 의 출력이 `selection.json` 에서 단계별 `decisions.json` 으로 바뀌었다. 입력의 `variants` 는 `takes` 로 읽는다.
- `scripts/sync-adapter.js` 가 `preview-lib.mjs`, `serve.mjs`, `curate.mjs` 를 `motion-graphic-make` 로도 미러링하고 검사한다.

## [0.15.2] - 2026-10-07

### Fixed
- **lineage 3.0.2: 모든 페이지가 검토자 패턴으로 비밀을 가린다.** 0.15.1 까지 HTML 페이지(기본 흐름과 `--rulebase`)는 페이지 패턴만 써서, 파트 파일에서 가린 `curl -u 사용자:비밀번호`, `암호: 값`, Anthropic, OpenAI, Google 키 같은 값이 페이지에 그대로 남았다.\
  이제 페이지의 본문, 요약, 접힌 요약, 에이전트 이름, 세션 이름과 `--rulebase` 게이트 샘플, 기본 흐름 묶음이 검토자 패턴을 먼저 지난다. 검토자 패턴이 찾은 값은 `--redact-mode mask` 여도 전부 가린다. 규칙 요약은 가린 본문에서 잘라, 자른 자리에 비밀 조각이 남지 않는다. 페이지의 도구 이름에서도 `--redact-extra` 키워드를 가리고, 세션 제목에 키 모양(Anthropic, OpenAI 키 같은 것)이 있으면 출력 파일 이름을 세션 id 로 짓는다.\
  렌더 뒤 페이지를 다시 훑어 남은 것이 있으면 `the page still holds secret-like text` WARN 을 내고, 스킬은 이 WARN 을 사용자에게 알린다(마크다운으로 꾸민 `**Password**: 값` 처럼 패턴이 놓친 값). 그 값을 `LINEAGE_REDACT_EXTRA` 에 넣어 다시 만들면 가려진다(`--rulebase` 는 `--rebuild-summaries` 도 준다).\
  `--rulebase` 출력은 검토자 패턴에 걸리지 않는 턴에서 2.x 와 같다. 요약기 버전을 올려 0.15.1 까지 만든 요약 캐시는 쓰지 않는다. 묶음 형식이 바뀌어 0.15.1 이 만든 묶음은 `--emit-review` 부터 다시 한다. 검토자 결정 캐시는 그대로 쓴다.
- **lineage 검토자 패턴이 흔한 글을 덜 가린다.** `$PWD:/workspace`, `OLDPWD=/home/...`, `password=$DB_PASSWORD` 처럼 값이 경로나 변수인 꼴, 값 뒤의 마크다운 `**`, 표의 `|`, 닫는 백틱과 괄호, 공백 없는 JSON 인자 목록(`["docker","run","-u","1000:1000"]`), 인자 목록 안의 `host:/path` 를 가리지 않는다. 이미 가린 표식(`-u [REDACTED:JWT]`, `https://[REDACTED:GitHubPAT]@github.com`)과 값 전체가 마스크 꼴(`abcd****wxyz`)인 password 값도 다시 가리지 않는다.\
  `PGPASSWORD=`, `MYSQL_PWD=` 같은 환경 변수의 비밀번호는 그대로 가린다. 0.15.1 이 놓치던 두 겹 JSON 안의 `--user` 인자 목록도 가린다. `--redact-extra` 키워드가 가림 표식 이름을 깨지 않는다.
- **lineage 가 stdin 기록의 턴 id 로 비밀번호를 맞혀 볼 길을 두지 않는다.** `--from-transcript -` 로 넣은 기록의 턴 id 는 원문의 솔트 없는 해시라, 파트 파일을 읽는 모델이 id 로 약한 비밀번호를 맞혀 볼 수 있었다(3.0.0 부터).\
  이제 캐시 폴더의 무작위 키(`stdin-id.key`, 0600)로 HMAC 한다. stdin 으로 넣은 기록의 캐시는 한 번 다시 만들어진다.

## [0.15.1] - 2026-10-06

### Fixed
- **ralph-qa 외부 좌석에는 저자가 목록으로 고른 새 파일만 보낸다.** 0.15.0 은 추적하지 않는 새 파일을 모두 실어(`add -N .`) 작업과 무관한 파일까지 외부 프로바이더로 보냈다.\
  저자가 `$d/new-files.txt` 에 한 줄에 하나씩 적은 파일만 올리고, 보내지 않은 새 파일은 `unsent.txt` 에 남겨 보고한다. 올라갈 파일을 목록과 하나씩 비교해, 목록에 없는 파일(폴더 줄, `.`)이 있으면 그 경로를 찍고 멈춘다. diff 는 textconv, 외부 diff 드라이버, 색, 하위 저장소 내용 없이 원문으로 싣는다(git-crypt 같은 필터가 푼 평문, `color.ui=always` 의 색 코드, `diff.submodule=diff` 의 하위 저장소 내용이 실리지 않는다).\
  Claude Code 의 grep 함수 대신 시스템 grep 으로 세어, UTF-8 이 아닌 파일이 있어도 사슬이 사유 없이 멈추지 않는다. 사슬이 멈추면 사유를 찍고, 사유마다 다음 행동을 적었다. 512 KiB 를 넘는 페이로드는 묻고 보낸다. 관련 코드는 `sed -n` 범위로 붙인다. 인덱스 사본은 `cp -p` 로 만들어, 인덱스와 같은 초에 크기가 같게 바뀐 파일도 diff 에 담는다.
- **ralph-qa 좌석에 600초 상한을 둔다.** 좌석 명령은 `timeout -k 10 600`(macOS 는 프로세스 그룹을 끝내는 `perl` 명령)으로, 진입점이 띄운 작업 프로세스까지 스스로 끝난다. 그래도 끝나지 않으면 TaskStop 으로 멈춘 뒤 정리한다. 하위 에이전트로 돌면 정리를 마친 뒤 답한다.\
  첫 판정 뒤의 반복에서 페이로드를 만들지 못하면 그 좌석은 `ERROR` 다. 512 KiB 전송을 사용자가 거절하면 `model-declined` 다.
- **ralph-qa 정리가 늦게 쓴 기록과 끊긴 실행의 사본을 찾는다.** gemini 가 정리 뒤 다시 쓴 기록은 `projects.json` 으로 찾아 지운다. opencode 좌석 세션도 지운다. 끊긴 실행이 남긴 하루 지난 폴더는 1단계의 표지 파일(`.ralph-qa`)이 있을 때만 지워, 이름 꼴이 같은 사용자 폴더와 링크는 남는다.\
  0.15.0 이 끊긴 실행에서 남긴 사본에는 표지가 없어 이 규칙이 지우지 않는다. 기준 폴더(`$XDG_RUNTIME_DIR` 또는 `~/.cache`, macOS 는 `$TMPDIR`, PowerShell 은 `TEMP`)의 `ralph-qa.*`, `ralph-qa-out.*` 폴더를 확인해 손으로 지운다.
- **ralph-qa 비밀 검사기가 긴 줄에서 죽지 않고, 흔한 오탐과 미탐을 고쳤다.** 모든 반복에 상한을 둬 수백만 자 한 줄(data URI, 개인 키 머리 뒤의 긴 낱말 줄)도 끝까지 읽는다. 검사 중 예외는 exit 2 로 끝나 보내지 않는다.\
  `date -u +%H:%M`, `$(id -u):$(id -g)`, 값 전체가 uid:gid 인 `-u "1000:1000"`, Docker 비밀 파일 경로(`*_FILE`), go.sum 과 Terraform 의 `h1:` 해시는 비밀로 보지 않는다. `-u "4242:2024!Winter"` 처럼 숫자로 시작하는 비밀번호는 잡는다.
- **ralph-qa 프로브가 codex 설정을 끝까지 바르게 읽는다.** 주석의 U+2028, U+2029 뒤 줄을 놓치지 않는다. 읽지 못한 줄이 있거나 관리 설정 파일을 끝까지 읽지 못하면 좌석을 세우지 않는다. 프로브는 opencode 를 띄우지 않는다(1.3.10 은 시작할 때 캐시를 비울 수 있다).
- **lineage 3.0.1: 검토자에게 가는 비밀을 더 가리고, 품질 게이트 재실행을 바로잡았다.**\
  검토자와 critic 이 읽는 파트 파일과 샘플에서 Basic 인증의 여러 꼴(첨자 대입, `=>`, 헤더 설정 호출, HAR, nginx)과 curl `-u` 의 여러 꼴(`-su`, `-4u` 묶음, 따로 감싼 `"user":"pw"`, 따옴표 친 명령 속의 이스케이프한 따옴표, `${API_USER}:pw`, 인라인 코드와 괄호 안, 인자 목록, 빈 사용자나 빈 비밀번호)을 가린다. `date -u`, `$(id -u):$(id -g)`, uid:gid, 양쪽이 변수인 꼴은 그대로 둔다(공백 없는 인자 목록 안에서는 가린다).\
  게이트를 두 번 돌려도 페이지는 하나다. 판정 경로 없이 다시 돌려 FAIL 을 지나치지 않는다. 기본 흐름은 `--reviewer-timeout` 을 주지 않으면 판정을 기다리지 않는다. 판정 경로의 사용자 파일은 덮지 않고 다시 쓰라고 안내하지도 않는다. `idx` 항목이 없는 판정 배열은 critic 에게 다시 판정시키라고 안내한다.\
  결정 파일은 1,000,000 바이트, 배열 시작 후보 200곳까지만 읽는다. 검토자가 사용자가 입력한 턴을 빼면 WARN 으로 알린다.\
  기본 흐름의 HTML 페이지는 아직 검토자 패턴을 쓰지 않아, 페이지 쪽 가림이 놓친 `curl -u 사용자:비밀번호` 같은 값이 페이지에 남을 수 있다(3.0.0 부터). 다음 릴리스에서 고친다. 공유 전에 페이지를 확인한다.

## [0.15.0] - 2026-10-06

### Added
- **`/graceful-pause` 명령을 추가했다.** Claude Code 2.1.289 이상에서 function hooks(`hooks/register.mjs`)로 등록하는 즉시 명령이라, 작업 중에 입력해도 턴이 끝나기를 기다리지 않고 바로 실행된다. 그보다 오래된 엔진에서는 등록하지 않고 한 줄로 알린다.\
  실행되면 사용자에게 보이지 않는 사용자 메시지 1개를 대화에 추가하고(`$.session.append`), 진행 중인 작업은 실행 중인 도구 호출이 끝난 뒤 다음 모델 요청에서 그 메시지를 읽는다. 메시지에는 정지 절차가 들어 있다: 지금 단계만 마무리, 다음 단계 시작 금지, 정지 보고, `AskUserQuestion` 으로 지시 대기.\
  마지막 답변 도중에 입력해 메모가 읽히지 않은 채 턴이 끝나면 무효 메모를 덧붙여 다음 지시를 가로채지 않게 한다. 쉬는 중이면 진행 중인 작업이 없다고 답한다. 백그라운드 작업이나 예약 실행(`/loop`, ScheduleWakeup)이 남아 있으면, 그 결과가 다음 단계를 시작하지 않도록 메모를 사용자 메시지로 따로 보내 정지 보고를 받는다. 같은 턴에 다시 입력해도 메모는 한 번만 들어간다. `/clear` 하면 진행 중이던 턴의 기록을 비운다.\
  실행 중인 도구 호출을 끊지는 않으며, 바로 끊으려면 지금처럼 Esc 를 쓴다.

- **`setup-bypass-permissions` 스킬을 추가했다.** Claude Code 전역 `settings.json` 의 `permissions.defaultMode` 를 `bypassPermissions` 로 바꿔, 모든 세션에서 도구 실행 확인을 끈다.\
  모델은 이 스킬을 부를 수 없다(Claude Code 는 `disable-model-invocation`, Codex 는 `agents/openai.yaml` 의 `allow_implicit_invocation: false`). 사용자가 직접 입력해야 실행되고, 켜기 전에 위험 경고를 보여 준 뒤 명시적인 확인을 받는다. 무응답, 시간 초과, 다른 에이전트나 도구가 전한 동의는 확인으로 보지 않는다.\
  `off` 는 켜기 전 값으로 되돌리고, 켜기 전에 없던 `skipDangerousModePermissionPrompt` 도 지운다. `status` 는 현재 값과 켜기를 막는 요인을 보여 준다.\
  적용은 노드 스크립트(`scripts/bypass-permissions.mjs`)가 한다. 다른 키와 BOM, 파일 모드, 링크를 그대로 둔 채 파일을 통째로 교체하고, 켜기 전 내용을 이 계정만 읽는 `.bypass-permissions.bak` 에 남긴다. `node` 를 쓸 수 없으면 OS 별 폴백(`scripts/fallback/` 의 python3, PowerShell 스크립트)을 쓴다. 이 계정이 파일에 쓸 수 없거나 도구 실행이 막히면, 사용자가 Claude Code 밖에서 실행할 명령을 준다. 도구 실행이 막혔을 때는 다른 도구나 경로로 다시 시도하지 않는다.\
  관리 정책(`managed-settings.json` 과 `managed-settings.d`)이 막거나 이 계정이 그 정책을 읽을 수 없을 때, 설정 파일 자체의 `disableBypassPermissionsMode`, root 계정(`IS_SANDBOX=1` 도, 참 값의 `CLAUDE_CODE_BUBBLEWRAP` 도 없을 때. Claude Code 2.1.289 와 같은 조건), Claude Code 설정 폴더가 없는 머신에서는 켜지 않는다.\
  `/banker:setup` 목록에서는 따로 묻는 주의 항목이고 기본으로 선택되지 않는다. 고르면 사용자에게 명령을 직접 입력하라고 안내한다. 폴백 스크립트는 테스트가 직접 실행한다(python 3.6, pwsh 7. Windows PowerShell 5.1 은 CI 의 windows 잡에서만 확인).

### Removed
- **`graceful_pause` 스킬을 뺐다.** 스킬과 플러그인 명령은 작업 중에 입력하면 턴이 끝날 때까지 대기열에 머물러, 정작 필요한 순간에 동작하지 않았다. 같은 이름의 스킬이 있으면 엔진이 즉시 명령 등록을 거부하므로 새 명령 이름은 `/graceful-pause`(하이픈)다.\
  플러그인을 업데이트하면 옛 스킬이 사라지고, Codex 는 `banker setup --codex` 때 `banker-graceful_pause` 가 정리된다. Codex 에는 즉시 명령 장치가 없어 대응 기능이 없다.
- **`ralph-qa` 의 GPT, Gemini API 크리덴셜 좌석과 `--external`, `--model` 을 뺐다.** 외부 모델은 좌석 플래그 값(`--codex=<model>` 등)으로 준다.

### Fixed
- **스킬과 명령 설명 앞의 `(banker)` 를 뺐다.** Claude Code 자동완성은 플러그인 스킬 설명 앞에 플러그인 이름을 스스로 붙여서, `/banker:curation  (banker) (banker) 의사결정을...` 처럼 두 번 보였다. Codex 사본은 이름이 `banker-<이름>` 이라 표시가 따로 필요 없다. smoke 가 설명이 `(banker)` 로 시작하지 않는지 확인한다.

### Changed
- **스킬과 명령 설명을 tone-compact 문체 규칙에 맞췄다.** 설명 60개(스킬 57, 명령 2, `/graceful-pause`) 가운데 규칙을 어긴 설명만 고쳤다.\
  가운뎃점, 화살표, em dash 같은 장식 기호는 쉼표나 조사로 바꾸고, 명사 4개 이상 연속과 `A=B`, `+` 같은 약식 표기를 풀어 썼다. 영어 일반 단어는 한글로, 파일 이름과 플래그와 명령은 코드 표기로 바꿨다.\
  트리거 문구, 조건과 한정어, 같은 파일 본문의 용어(드리프트, 노이즈, resume 프롬프트 등)는 그대로 두었고, 가운뎃점으로 묶인 트리거는 빠짐없이 나눴다. 이미 규칙을 지키던 설명과 줄 끝 문자는 바꾸지 않았다.\
  smoke 가 설명마다 장식 기호와 유사 기호, 그림 문자, 느낌표, 번역투(활용형 포함), 25단어 넘는 문장, 여러 줄 YAML 을 검사한다. 코드 구간은 원문이라 기호와 번역투 검사에서 뺀다(25단어 검사는 코드 구간의 단어도 센다).
- **`ralph-qa` 검증자 구성을 바꿨다.** 세션 모델로 띄운 독립 검토 에이전트 3개 이상이 조건 없이 합의 루프를 돈다(`--agents=N`, 3 미만은 3으로 올림). Claude Code 는 `Plan` 을 `model` 없이 띄우고, Codex 는 `spawn_agent` 를 역할 없이, 저자 대화를 넘기지 않고 띄운다. `Explore` 는 정의가 코드 리뷰 용도를 금하고 세션 모델이 Opus 보다 위면 Opus 로 돌아 쓰지 않는다. 검토자는 파일을 고치지 않고, 게이트(테스트, smoke)는 저자가 돌려 원문 출력을 넘긴다.\
  외부 좌석은 `--codex`, `--gemini`, `--opencode` 를 줄 때만 앉고, 그 CLI 에서 쓸 수 있는 가장 뛰어난 모델을 쓴다(codex 는 내장 카탈로그 1위, gemini 는 `pro` 별칭). 모델은 로컬 설정과 CLI 내장 목록으로 정하며, 프로브는 HTTP 요청과 프롬프트를 보내지 않는다. 무엇이 가장 뛰어난지 알 수 없거나 후보가 여럿이면 선택지로 묻고(opencode 는 순위가 없어, 설정 모델 말고는 돌릴 모델이 없을 때만 채택한다), 물을 수 없는 실행이면 CLI 설정의 기본 모델로 앉힌 뒤 그 사실과 다른 후보를 보고한다.\
  저자 계열 모델은 이름 어디에 계열 표시가 있든 외부 좌석에 앉지 않는다(Codex 런타임의 `--codex` 는 자기 자신). 런타임을 모르면 claude 와 gpt 를 모두 빼고, 이름으로 계열을 읽지 못한 모델은 스스로 고르지 않는다.\
  외부 좌석에는 페이로드를 명령줄 대신 파일로 넘기고(원문 부분은 재지정으로 붙인다. diff 는 임시 인덱스로 만들어 추적하지 않는 새 파일도 담는다), 보내기 전에 `references/payload-scan.mjs` 로 비밀처럼 보이는 문자열을 찾아 가린다. 좌석마다 이 계정만 쓰는 폴더 아래 페이로드 사본 하나만 든 폴더에서 띄우고, 답은 다른 폴더로 받는다.\
  codex 는 읽기 전용 샌드박스에 더해 셸 도구(샌드박스는 셸의 읽기를 막지 않는다)와 그 밖에서 도는 사용자 실행 정책 규칙, MCP 서버, 하위 에이전트, 훅, 알림 프로그램(`notify`), 웹 검색, 사용량 지표 전송, OpenTelemetry 내보내기를 끄고 띄운다. 끌 수 없는 MCP 서버가 있거나, 관리 설정(`/etc/codex/managed_config.toml`)이 그 키를 정하거나, 요구 파일(`/etc/codex/requirements.toml`)이 좌석 값을 허용하지 않으면 좌석을 세우지 않는다.\
  gemini 는 모든 도구를 막는 관리자 정책(`references/gemini-read-only.toml`)으로, MCP 서버와 확장, 텔레메트리의 프롬프트 기록 없이 띄운다. 자체 샌드박스(`tools.sandbox`)는 `GEMINI_SANDBOX=false` 로 끈다. 켜 두면 자체 샌드박스 안에서 다시 뜨고(docker, podman 컨테이너. macOS 는 `sandbox-exec`), 컨테이너 안에는 정책 파일이 없어 도구가 열린다. 새 `references/gemini-seat.mjs` 가 보내기 전에 정책 파일과 홈 밖 상위 폴더의 `.env` 를 확인하고, 끝나면 gemini 가 홈 폴더에 남긴 좌석 기록(페이로드 전문)을 지운다. 앞서 끊긴 실행의 기록도 지운다. API 오류 보고(요청 전문)는 `TMPDIR` 을 답 폴더로 두어 그 폴더에 남긴다. 작업 공간을 넓히는 gemini 설정(`context.includeDirectories`, IDE 모드)이 있으면 좌석을 세우지 않는다. opencode 는 실행마다 이름이 다른 전용 검토 에이전트로 모든 도구를 막고 자동 압축을 끈 채, 페이로드를 표준 입력으로 받는다(첨부는 50 KB 에서 잘린다). 셸 문법이 될 수 있는 문자가 든 모델 이름은 버린다.
- **`lineage` 의 기본 흐름을 세션 모델 검토로 바꿨다(스킬 3.0.0).** 규칙 요약은 긴 답변의 앞뒤 문장을 이어 붙여, 결론 대신 도입이나 맺음말을 고르곤 했다.\
  이제 스크립트가 규칙으로 1차 정리한 턴을 검토 묶음으로 내보내고(`--emit-review`), 40턴 이하로 고르게 나눈 파트마다 세션이 검토 에이전트를 띄워 턴마다 남길지와 1줄 요약을 정한다. `--apply-review` 가 그 결정으로 HTML 을 만든다.\
  검토자는 세션 모델로 돈다. Claude Code 는 `Plan` 을 `model` 없이 띄우고(`Explore` 는 검토 용도가 금지되고 세션 모델보다 낮게 돌 수 있어 쓰지 않는다), Codex 는 `spawn_agent` 를 역할 없이 띄운다. 파트가 6개를 넘으면 진행 전에 묻는다. 파트 하나에 검토 에이전트 1개가 돈다(이 저장소 실측: 40턴 파트에 약 11만 토큰, 7분). Codex 검토자에게는 파일 읽기 도구가 없어, 파트 파일을 읽는 셸 명령만 쓰게 한다.\
  규칙이 확실한 노이즈는 묶음 전에 빠지고, 규칙이 판단한 것(에코 교환, 도구만 쓴 턴)은 표시만 해 검토자가 확정하거나 되살린다. 범위 인자(`--last`, `--turns`)는 규칙이 남기는 턴으로 세어 `--rulebase` 와 같은 턴을 고른다.\
  묶음과 파트 파일에는 redact 된 본문만 들어가고 0600 으로 쓴다. 검토자가 읽는 파트 파일은 `--redact-mode mask` 여도 값의 일부를 남기지 않고, 페이지에는 없는 키 패턴(URL 자격 증명, Bearer 토큰, 따옴표 친 꼴을 포함한 Basic 인증 헤더, 붙여 쓴 꼴을 포함한 curl `-u`)도 키를 통째로 가린다. 파트의 규칙 요약은 가린 본문에서 만든다. `--redact-extra` 키워드 목록은 파일에 쓰지 않고, 파트 파일에서는 도구 이름의 키워드까지 가린다. 검토자 요약은 캐시를 거쳐 다음 검토자에게 다시 가므로, `--redact-mode` 와 관계없이 키를 통째로 가린 뒤 120자로 자른다. 렌더가 성공하면 묶음, 파트, 결정 파일을 지운다.\
  품질 게이트 인자(`--skip-reviewer`, `--reviewer-output`, `--reviewer-timeout`)는 `--emit-review` 에 준 값이 `--apply-review` 까지 간다. 기본 흐름의 게이트는 `--reviewer-output` 을 줄 때만 돌고, `--apply-review` 를 전경으로 두 번 실행한다(첫 실행이 샘플을 쓰고 멈추면 critic 판정을 쓴 뒤 다시 실행). 샘플은 같은 턴이면 같은 턴을 뽑고 파트 파일 기준으로 가리며(요약도 가린 본문에서 만든다), 샘플마다 턴 id 와 내용 지문(`key`)이 붙는다. 판정은 샘플마다 하나씩, 그 샘플의 id 와 key 를 담아야 통과한다. 그래서 결정을 고치기 전 샘플에 대한 늦은 판정은 통과하지 못한다. 읽은 판정 파일은 `.used` 로 옮겨 다시 실행할 때 새 판정을 기다리고, 샘플이 바뀌면 그 전에 있던 판정 파일은 읽지 않는다. 판정 경로에 판정 목록이 아닌 것(사용자 파일, 폴더)이 있으면 샘플을 쓰기 전에 멈추고 그 파일을 건드리지 않는다. critic 은 검토자와 같은 세션 모델 하위 에이전트이고, 샘플을 프롬프트 본문으로 받아 도구를 쓰지 않는다. 띄울 수 없으면 세션이 스스로 판정하지 않는다. FAIL 과 판정 범위 오류가 합쳐 두 번 이어지면 세션이 멈추고 사용자에게 묻는다. `--keep-trivia`, `--keep-tool-only` 는 검토자의 `keep: false` 보다 앞선다. 검토자 결정은 캐시되어, 다음 실행에서는 본문, 규칙 결정, keep 플래그가 바뀐 턴만 다시 검토한다(캐시 폴더에 쓸 수 없으면 WARN).\
  2.x 의 한 번 실행(규칙만, 모델 호출 없음)은 `/lineage --rulebase` 다. 스크립트를 리뷰 인자 없이 부르면 출력(HTML, stdout, stderr)이 예전과 같고, 2.0.0 출력과 바이트 단위로 같은지 테스트가 고정한다. 출력 밖의 차이는 셋이다: 게이트 샘플 파일을 0600 으로 쓰고, 캐시 폴더에 쓸 수 없으면 traceback 대신 WARN 을 내고 계속한다. 기록의 턴 id 와 세션 이름으로 캐시 파일 이름을 만들 때 영숫자, `_`, `.`, `-` 밖의 글자는 `_` 로 바꾼다. 조작한 id 로 캐시 밖에 파일을 쓰지 못하고, 그런 이름의 기록은 캐시를 한 번 다시 만든다.
- **`harness-factory` 스킬 이름을 `setup-harness-factory` 로 바꿨다.** 다른 설치 스킬(`setup-*`)과 이름을 맞췄다. 호출은 `/banker:setup-harness-factory`, Codex 는 `banker-setup-harness-factory` 다.\
  플러그인을 업데이트하면 옛 이름은 사라진다. Codex 는 `banker setup --codex` 때 `banker-harness-factory` 를 정리하고 새 이름으로 설치한다. `/banker:setup` 목록의 항목 이름도 바뀌었다.
- **`setup-omc-hud` 가 Claude Code 갱신 안내를 상태표시줄 맨 끝으로 옮긴다.** 새 Claude Code 가 나오면 OMC 5.6.1 HUD 는 `[Claude#2.1.288] -> 2.1.289 claude update` 를 띄우는데, omc_hud 래퍼는 이 안내를 구판에서는 버리고 최신판에서는 경로 앞 줄 중간에 흐리게 둔다.\
  적용 단계 끝에 `scripts/claude-update-last.mjs on` 을 실행해, 래퍼가 세그먼트를 합치기 직전 줄(`let result = colored.join(SEP);`) 앞에 블록 1개를 넣는다. 블록은 안내를 원래 자리에서 빼 OMC 표시 뒤 맨 끝에 흐리게 붙이고, 안내가 없으면 아무것도 하지 않는다. OMC 가 2번째 줄에 따로 띄우는 `[!] claude <버전> - paste: ! claude update` 는 그대로 남는다. OMC `safeMode` 를 꺼 공백이 U+00A0 으로 바뀐 안내도 찾는다.\
  payload-mon 과 같은 규칙을 따른다. 바꾸기 전 내용은 `.claude-update-last.bak` 에 남기고, `node --check` 를 통과하지 못하는 결과는 쓰지 않으며, 개수나 순서가 맞지 않는 표시와 낯선 래퍼는 거부하고, `off` 는 블록만 빼서 바이트 그대로 되돌린다. payload-mon 블록과는 서로 건드리지 않는다.

## [0.14.0] - 2026-10-04

### Added
- **`tone-compact` 스킬을 추가했다.** 답변과 새 문서를 ASD-STE100 기반의 간결한 한글 개조식으로 쓰게 하는 문체 규칙을 켜고 끈다(인자가 없으면 `on`).\
  규칙은 단어 중심 개조식, 줄글 대신 표, 문장 속 나열 대신 세로 목록, em dash 대신 하이픈, 직접 만든 약어·이모지·장식 기호·감탄사 금지, 어색한 번역어 대신 원어의 한글 발음 표기다. 줄여 쓰더라도 부정어는 지우지 않고, 보안 경고·되돌리기 어려운 동작의 확인·순서가 중요한 절차는 완전한 문장으로 쓴다.\
  켜짐 상태는 `off` 할 때까지 모든 세션에 남는다. Claude Code 는 `<설정 폴더>/rules/banker-tone-compact.md`(세션 시작과 compaction 뒤 자동 로드), Codex 는 전역 지침 파일(`AGENTS.override.md` 에 블록 말고도 내용이 있으면 그쪽, 없으면 `AGENTS.md`) 끝의 블록 1개다. 이 블록은 `USER:OMX:POLICY` 표시로 감싸 `omx setup --merge-agents` 와 기본 `omx setup` 이 파일을 다시 써도 남는다(`--force`, 덮어쓰기 확인, team 모드를 끈 `omx setup` 은 파일을 새로 만들므로 그 뒤 `on` 을 다시 실행). `off` 는 켜기 전 바이트 그대로 되돌린다.\
  표시는 한 줄 전체로 시작과 끝이 차례로 와야만 블록으로 인정한다. 문장 속에 인용된 표시가 있으면 `on`·`off` 모두 거부해, 사용자의 다른 지침을 잘라 내지 않는다. UTF-8 이 아닌 지침 파일(CP949, UTF-16)도 손대지 않고 거부한다. 글자로 읽어 다시 쓰면 원래 바이트를 잃기 때문이다.
- **`graceful_pause` 스킬을 추가했다.** 진행 중인 작업을 지금 단계까지만 마무리하고 멈춘 뒤, 상태를 보고하고 중간 지시를 기다린다.\
  `cancel` 과 달리 켜져 있는 모드(ralph·autopilot·ultragoal·team)와 계획을 그대로 두어, 지시를 받은 뒤 같은 흐름으로 이어 간다. 작업 중에 대기 입력으로 넣어 두면 그 입력이 읽히는 시점에 동작하며, 즉시 끊지는 않는다.\
  Claude Code 는 `AskUserQuestion` 으로 묻고, 질문이 열려 있는 동안은 지속 모드가 끼어들지 않는다. Codex 에서 질문 도구 없이 지속 모드가 켜져 있으면 OMX Stop 훅 때문에 응답을 끝내도 멈출 수 없으므로, 그 사실을 알리고 계속할지 `cancel` 할지 묻는다.
- **`payload-mon` 스킬을 추가했다.** OMC HUD 상태표시줄의 ctx 옆에 현재 세션의 API 요청 payload 추정치(32MB 한도 대비, 8MB부터)를 켜고 끈다.\
  블록은 래퍼의 ctx 줄 뒤 하나라 구판과 최신 omc_hud 래퍼 모두에 들어가고, 추정 모듈은 래퍼 옆 사본을 불러와 플러그인 업데이트로 옛 버전 경로가 정리돼도 표시가 유지된다. 추정치 캐시는 계정별 폴더에 소유를 확인한 뒤에만 쓴다. `setup-omc-hud` 는 HUD 를 다시 깔 때 켜져 있던 payload-mon 을 다시 켠다.
- **`curation --deep` 을 추가했다.** `--perf` 처럼 품질을 우선하되, 확신 0.80 이하인 결정은 조사(코드·문서·웹·안전한 실측)와 검토(가장 강한 반대안, 가능하면 독립 검토자)를 더 해 0.80 초과로 올린 뒤 제시한다.\
  결정마다 최대 3회차이고 새 증거가 없으면 멈춘다. 그래도 미달이면 확신을 부풀리지 않고, 판단을 막는 변수를 사용자 질문으로 바꿔 내놓는다. 결과에는 결정별 조사 이력이 붙는다.

### Fixed
- **OMC 5 에서 `all-in-one` 이 멈추던 문제를 고쳤다.** 원인은 두 가지였다.\
  첫째, 3단계가 부르던 `ultraqa` 가 OMC 5.0.0 에서 대체 이름 없이 삭제됐다. 공식 대체인 `verify` 는 증거만 모으고 고치지는 않으므로, 3단계를 독립 verifier → architect 진단 → executor 수정의 순환(최대 5회, 같은 실패 3회면 중단)으로 직접 돌린다. 변경 전부터 있던 실패(`ralph` 가 기록한 기준선)는 보고만 하고 게이트에서 막지 않는다. Codex 는 OMX 가 아직 제공하는 `ultraqa` 를 그대로 쓴다.\
  둘째, OMC 5 의 `ralph` 는 첫 반복에 `omc ralph verify` 를 실행하고 없으면 멈추는데, 플러그인보다 낡은 전역 `omc` CLI(4.x)에는 이 명령이 없다. 4.x 는 모르는 명령에도 도움말을 찍고 종료 코드 0 을 내므로, 사전 점검을 종료 코드가 아니라 출력 문구로 판정하게 바꿨다.
- **`ralph` 인계에 OMC 5.6.1 의 함정 두 가지를 반영했다(`all-in-one`·`ultra-init`).**\
  `omc ralph verify` 는 피드백 명령 출력의 모든 줄을 서명으로 남기고 `<숫자><단위>` 꼴 시간만 지운다. 그래서 node:test 기본 출력의 `ℹ duration_ms 151.4` 와 `ℹ tests 8` 줄 때문에 코드를 바꾸지 않아도 매번 새 실패가 된다. 기준선을 기록하기 전에 실패만 출력하는 명령(node:test 는 `FORCE_COLOR=0 NODE_NO_WARNINGS=1` 과 `--test-reporter=dot`, 점 줄 필터)을 PRD `feedbackCommands` 로 정하게 했다. 색상이 켜진 환경에서는 점 줄에 색상 코드가 섞여 필터를 지나가므로 두 변수가 필요하다. 또 `ralph` 가 작업 설명에 `repoQualityClass` 가 없으면 사용자에게 묻기 때문에, 저장소 신호로 추론해 넘기게 했다.\
  QA 게이트에 들어가기 전에 QA 명령을 변경 전 트리에서 한 번 실행해 사전 실패를 기록한다(Codex 의 OMX `ralph` 에는 기준선이 없어 이것이 유일한 기준선이다). 사전 실패는 이 기록이나 `ralph` 기준선(같은 세션의 `omc ralph verify --json`, `baselinePresent: true` 확인)에 있는 것뿐이고, 나머지는 모두 새 실패다. 변경 전 상태를 만들려고 `git stash`·`git reset` 을 쓰지 않는다.
- **`ultra-init` 에서 ultragoal 원장 단계를 뺐다.** OMC 5.6.1 의 `omc ultragoal checkpoint` 는 `complete-goals` 로 시작한 목표에만, 그 목표가 켜는 Claude Code `/goal` 의 스냅샷과 함께 기록된다. `/goal` 을 켜면 ralph 옆에 Stop 훅 루프가 하나 더 생기므로, 마지막 기록 단계가 반드시 실패하던 구성을 계획 파일과 ralph PRD 로 이어 가는 구성으로 바꿨다. `--plan-id` 는 함께 없어졌다.
- **같은 원인이 있던 곳도 고쳤다.** `ultra-init`(`ultraqa`·`ultrawork` 참조와 CLI 점검), `/banker:front-qa`(CLI 점검), `setup-omc`(의존 설명과 CLI 만 따로 올리는 방법), `omc-reference`(OMC 5.6.1 기준 스킬·에이전트·키워드·삭제 목록, plan/review 의 플러그인 이름, Team 도구 변화, OMX 0.20.2 목록), `rfp-author`(삭제된 `deep-dive` → `research`). CLI 점검은 Claude Code 에만 걸고, Codex 는 `omx --version` 으로 확인한다.

### Changed
- **`ready-compact` 가 resume 프롬프트만 출력한다.** 최종 메시지가 펜스도 앞뒤 설명도 없는 프롬프트 본문뿐이라, `/copy` 한 번이면 프롬프트만 복사된다(이전에는 설명이 섞여 `compact-copy` 를 거쳐야 했다). 메시지에 코드 블록이 있으면 `/copy` 가 선택 창을 띄우므로 프롬프트 안에도 펜스를 쓰지 않는다. 저장에 실패하면 별도 보고 대신 프롬프트 둘째 줄에 경고가 붙는다.\
  지속 모드(ralph 등)의 Stop 훅이 프롬프트 뒤에 계속하라는 메시지를 넣으면, 작업을 다시 시작하지 않고 같은 프롬프트를 다시 낸다. 그래야 마지막 메시지가 프롬프트로 남는다.
- **`ready-compact --hand-off` 를 추가했다.** 같은 세션의 `/compact` 가 아니라 새 세션에서 처음부터 이어 가도록 준비한다.\
  새 세션에는 이번 대화가 없으므로, 노트에 작업 위치(절대경로·브랜치·마지막 커밋), 대화에서 정한 결정과 이유, 켜져 있는 모드와 상태 파일, 그 모드를 새 세션에서 다시 켜는 방법, 실행 중인 백그라운드 작업까지 옮기고, `[HANDOFF]` 프롬프트가 그 노트를 먼저 읽게 한다. 지속 모드가 켜져 있으면 유지할지 cancel 할지 먼저 묻는다. 노트는 Claude Code 에선 자동 메모리 폴더(꺼져 있으면 `.omc/handoffs/`), Codex 에선 작업 폴더의 `.omx/handoffs/` 에 둔다. 같은 머신의 새 세션이 대상이며, 다른 머신으로 넘길 때는 결정과 이유를 프롬프트에 직접 넣는다.
- `compact-copy` 는 이제 설명과 코드펜스가 섞인 이전 형식의 출력에서 프롬프트를 뽑을 때만 필요하다. `[HANDOFF]` 프롬프트도 인식한다.
- `graceful_pause` 는 세션을 끝내려는 사용자에게 `ready-compact --hand-off` 를 안내한다.
- `smart-compact` 는 `compact-copy` 를 더 거치지 않는다. TUI 3단(`/copy` → `/compact` → 붙여넣기) 안내를 `ready-compact` 앞에 한 줄로 하고, 마지막 메시지를 프롬프트로 끝낸다.
- `refresh-readme` 의 개수 점검 예시를 특정 숫자에 묶지 않게 바꿨다.

## [0.13.0] - 2026-08-12

### Changed
- **`ralph-qa` 의 검증자 구성을 "우선순위 사다리"에서 "백본 + 좌석"으로 뒤집었다.**\
  이전에는 Codex CLI → 다른 모델 `curl` → 다중 에이전트 순으로 **사용 가능한 첫 경로 하나**만 썼고, 다중 에이전트는 다른-LLM 경로가 전무할 때만 도는 최종 수단이었다. 이제 **다중 에이전트 백본(`model: opus`, `--agents` 기본 3)이 조건 없이 항상 돌고**, 설치돼 있으면서 실제 유효성이 관측된 외부 LLM(Codex CLI · Gemini CLI · GPT/Gemini API)만 **각 1좌석**으로 합류한다. 외부 좌석의 부재는 실패나 열화가 아니라 "모델 축이 이번 실행에서 안 덮였다"는 커버리지 사실이다.\
  유효성은 **0토큰 HTTP 프리플라이트**(`references/verifier-probe.mjs`, provider `GET /models`)로 판정한다 — 설치 여부(`command -v`)와 유효 여부는 다르고, `codex login status`·`~/.codex/auth.json` 은 **거짓 음성**이라 근거로 쓰지 않는다(둘 다 미로그인이라 답하면서 codex 가 정상 동작하는 경우가 있다). 검증 실호출을 프로브로 쓰면 왕복 1회에 2만 토큰이 넘게 든다.\
  정족수는 좌석 **생애주기 전체**에 단조성을 건다: `내부 좌석 ≥ 1 ∧ 내부 과반 ∧ 실증된 외부 비-APPROVE 0 ∧ 미해소 blocker 0 ∧ ERROR 0 ∧ 좌석 상실 0`. 좌석 식별자를 `(종류, 렌즈)` 로 정의하고 반복 간 `S_k ⊆ S_{k+1}` 을 요구해 **좌석을 새로 굴려 반대를 지우는 경로**를 닫았고, 종결에 `INCONCLUSIVE` 를 더해 좌석이 사라지는 모든 경우를 APPROVE 밖으로 배출한다. `INCONCLUSIVE` 는 통과가 아니며 원인별 다음 행동이 규정된다.
- **`--effort` 를 외부 좌석(api·codex) 전용으로 축소했다.** 이전 표기는 전 경로에 적용되는 것처럼 보였지만 실제로는 아무 데도 전달되지 않았다.\
  백본 쪽 사정은 이렇다: **호출 단위** 지정 경로는 없고(Agent 도구 스키마에 effort 파라미터가 없다), effort 는 **에이전트 정의의 프론트매터**(`effort:`)나 세션 설정에서 온다. banker 는 에이전트를 배포하지 않으므로(`.claude-plugin/plugin.json` 에 `agents` 키 없음) 백본이 띄우는 것은 남의 정의이고, 따라서 이 스킬이 백본 effort 를 정할 수 없다. 백본에 실제로 영향을 주는 손잡이는 호출 전 **세션 effort** 뿐이며 SKILL.md 가 그렇게 안내한다.\
  플래그 표에 `전송 경로`·`확인 수준` 두 열을 두어, 전송 경로 칸을 채울 수 없는 능력은 표에 적지 못하게 했다.
- **백본의 모델을 선호 순서로 고르고, 실제로 쓴 것을 보고하게 했다.** ① Opus 계열 최신 → ② 없으면 가용한 것 중 가장 적합한 추론 모델 → ③ 그마저 없으면 기본값.\
  **추론 강도는 이 사다리에 없다** — Agent 도구 스키마에 effort 파라미터가 없어 호출 단위로 지정할 수 없고, 강도는 세션 설정에서 물려받는다. 최대 강도가 필요하면 호출 전에 세션 강도를 올리는 것이 유일한 손잡이다.\
  보고에 `백본(선언): model=<실제 쓴 모델> — 모델 선호 <1|2|3>순위 · strength=세션 상속` 줄이 강제된다. 목표를 약속으로 적고 실제를 감추지 않기 위한 것이다.
- **외부 좌석끼리도 모델이 겹치지 않게 했다.** 저자의 codex 설정(`~/.codex/config.toml` 의 `model`)은 api 좌석의 선호 모델 출처이기도 해서, 그대로 두면 `external:api:<X>` 와 `external:codex`(같은 `<X>`)가 나란히 앉는다 — 좌석은 2인데 모델 축에서는 하나다. 승인 게이트가 넓어지지는 않지만(좌석이 늘면 APPROVE 는 더 어려워진다) 보고의 "외부 2" 가 두 개의 독립 검사로 읽히므로, 이 스킬이 defect 로 다루는 보고 정직성 문제다.\
  이제 codex 좌석이 서면 api 좌석은 **codex 가 돌릴 모델의 계열을 피해서** 고른다. 사다리는 `다른 계열 → 같은 계열의 다른 모델 → 같은 모델` 이고 내려간 단은 `modelPick` 으로 보고된다. codex 의 모델을 확인하지 못하면 fail-closed 로 codex 런타임 계열을 피한다.\
  대가는 명시한다 — 자동 선택은 카탈로그 순서를 따를 뿐 성능순이 아니라서 회피 결과가 더 작은 모델일 수 있다. 능력이 더 중요하면 `--model` 로 고정하며, 그 값이 회피보다 우선한다. 또한 `GET /models` 200 은 카탈로그 접근만 증명하므로, 고른 모델이 첫 호출에서 거절되면 **좌석 확정 전**이라 다음 후보로 갈아탄다(확정 후의 실패는 `ERROR` 이고 모델을 바꾸면 좌석 상실이다).
- **`--external=auto|off` 를 신설**하고 `--agents` 를 백본 상시 파라미터로 승격했다. 폐기한 플래그는 없다.

### Added
- **gemini 모델 크리덴셜 좌석(`external:gemini-api`)을 CLI 좌석과 분리했다.** 처음 구현은 gemini 좌석을 CLI 존재 여부로 먼저 걸러서, 유효한 키가 있어도 CLI 가 없으면 좌석이 0이 되고 사유가 `cli-absent` 로 나갔다 — 그리고 그 토큰은 "모델 축이 환경 탓에 안 덮였다"로 매핑된다. **환경이 유효한 크리덴셜을 제공했는데 환경 탓으로 보고**하는 것이라, 이 스킬이 막겠다고 선언한 허위 커버리지였다. 이제 두 경로는 별개 좌석이고, 크리덴셜이 있으면 `cli-absent` 를 쓰지 않는다(생존 판정 실패는 `probe-unseated status=<code>`, 전송 수단 부재는 `no-transport`).
- `skills/ralph-qa/references/verifier-probe.mjs` — 의존성 0 · `node:http` 기반 유효성 프로브. provider 해석(`~/.codex/config.toml`), 0토큰 생존 판정, 상수 계열 필터(미분류는 fail-closed 제외), 전송 수단 탐지(`curl` → `python3` urllib ≥3.6 → `none`), 관측값(`observed`)과 선언값(`declared`) 분리 출력.

## [0.12.0] - 2026-08-09

### Added
- **모션 그래픽 스킬 쌍(무료 · hyperframes)을 추가했다.**\
  `motion-graphic-setup` 은 Node≥22 와 ffmpeg 를 OS별로 확보한 뒤 `npx hyperframes` 로 도구를 준비한다.\
  `motion-graphic-make` 는 렌더 파이프라인을 소유하지 않는 얇은 래퍼로, 10초 내외 내레이션 없는 모션 그래픽 제작을 hyperframes 의 `/motion-graphics` 워크플로에 위임한다.
- **3D 인트로 스킬 쌍(유료 · Azure Sora-2 + gpt-image-2)을 추가했다.**\
  `3d-intro-setup` 은 Node/ffmpeg 확보와 Azure 크레덴셜 저장, 무과금 프리플라이트까지만 담당해 과금 없이 연결을 검증한다.\
  `3d-intro-build` 는 gpt-image-2 스틸과 Sora-2 forward-chaining 영상으로 스크롤-스크럽 3D 인트로 사이트를 제작한다.
- **scroll-world 스크럽 엔진(MIT)을 `3d-intro-build/references` 에 번들로 포함했다.**\
  스크롤에 맞춰 3D 씬을 재생하는 이 엔진(`scrub-engine.js`·`index-template.html`)은 [oso95/scroll-world](https://github.com/oso95/scroll-world) 에서 그대로 벤더링했고, 원본 MIT 고지(`LICENSE`·`NOTICE.md`)를 함께 넣었다.
- **ffmpeg · hyperframes · Azure 는 사용자가 직접 공급하는 런타임 의존성이며 banker 가 번들하지 않는다.**\
  hyperframes 는 `npx` 로 설치(Apache-2.0)하고, ffmpeg 는 OS 패키지로 확보하며, Azure(OpenAI · Sora-2 · gpt-image-2 · FLUX.2-pro)는 사용자 크레덴셜로 호출한다(과금은 사용자 부담).
- **A4 세로 PPTX 스킬 쌍 `vertical-pptx` · `vertical-pptx-setup` 을 추가했다.**\
  `vertical-pptx` 는 A4 세로(210×297mm) 규격 PPTX 를 생성·점검·수리하고, 16:9 덱을 A4 세로로 변환한다(인쇄용 세로형 슬라이드).\
  `vertical-pptx-setup` 은 빌더 의존성(pptxgenjs·python-pptx)과 시각 검증용 LibreOffice 를 OS·권한 감지 후 설치한다(root 없으면 홈 프리픽스로 추출).

### Changed
- **🔴 `lineage` 세션 export 스킬을 전면 개편했다(2.0.0 · BREAKING).**\
  실측(6세션·62MB·4,645레코드) 대조에서 산출물의 2/3가 대화가 아니었고 일부는 하네스 주입이 사용자 발언으로 오표시됐다 — 이를 바로잡되 진짜 사용자 발언은 한 건도 잃지 않도록 다시 만들었다.\
  래퍼 없는 하네스 주입(스킬 본문·compaction 요약·에이전트 보고·이미지 노트)을 **위치가 아니라 형태로** 걸러 내고(위치 기반이 지우던 사용자 정정·인용 질문은 보존), 서브에이전트·동료 보고는 별도 회색 버블로 분리한다(발신자명 표시·idle 알림 폐기).\
  Claude 본문을 **무의존 마크다운으로 렌더**한다(헤딩·리스트·표·코드펜스·인용·강조·링크; `html.escape` **후에만** 변환하고 코드/링크를 먼저 도려내 마크업/서식 주입을 차단, 링크는 `https?://` 만).\
  연속된 assistant 레코드를 `--hide-tool-only` 앞에서 병합해 그동안 한 번도 표시되지 않던 `🔧 도구 N건` 을 살리고, 요약을 head+tail 로 뽑아 "무엇을 시작했다"가 아니라 결론을 담게 했다(요약기 버전을 캐시 키에 넣어 알고리즘 변경 시 자동 무효화).\
  여러 세션을 레코드 단위 시간순 한 줄기로 합치는 `--all-sessions` 를 추가했다.\
  단축키를 한글 IME·`Ctrl`/`Cmd`/`Alt` 안전하게 고치고(`e.code` 우선이라 브라우저 기본 동작을 가로채지 않음), 날짜·세션전환·compaction 을 형태가 다른 알약으로 구분(대비 개선·헤더가 스크롤에 따라 갱신), 범례를 우하단 `?` 오버레이로 옮겼다(배경 클릭으로만 닫힘·`aria-modal`).\
  `self_verify` 가 렌더러 출력의 모든 태그를 HTMLParser 스택으로 검사(void 요소 14종 인지)해 개수는 맞지만 어긋난 마크업까지 배포 전에 잡는다.\
  경로 인코딩을 바로잡았다: cwd 의 모든 비영숫자를 `-` 로 매핑(`_` 포함·Windows 경로 포함) — 이전엔 `/` 만 치환해 밑줄이 든 경로에서 자동탐색이 실패했다. 비-UTF8 세션 파일 하나가 전체 export 를 실패시키던 문제도 그 파일만 건너뛰게 고쳤다.\
  **BREAKING — 기본값 반전 3건**: 첫 로드 **접힘**(펼치려면 `--open`), 마크다운 렌더 **기본 ON**(끄려면 `--no-markdown`), 하네스 노이즈 필터 **기본 ON**(남기려면 `--keep-trivia`). 400자 초과 사용자 메시지도 접힌다. 1.x 동작을 원하면 `--open --no-markdown --keep-trivia`.\
  표준 라이브러리만 쓰는 `test_lineage.py`(회귀 143 단언·외부 의존 0)를 추가해 `scripts/smoke-test.js` 가 인터프리터 ≥3.7 을 자동 탐지해 CI 에서 돌리고(EL8 기본 python3=3.6 은 skip), npm 패키지에서는 제외한다.

## [0.11.0] - 2026-08-08

### Changed
- **`ralph-qa` 교차검증 경로를 3단 우선순위로 재설계.** 방금 만든 결과를 다른 모델로 독립 검증할 때(자기승인 방지), 이제 ① 다른-LLM CLI(**Codex CLI 우선**; 저자가 Codex면 Claude/Gemini) → ② 다른 모델 직접 `curl`(크리덴셜이 있고 저자와 다른 계열일 때, 엔드포인트·키·모델을 env 로 파라미터화) → ③ 자체 다중 에이전트 합의(기본 3개·렌즈 분담·정족수, 최후 수단) 순으로 사용 가능한 첫 경로를 택한다. 이전엔 다른-LLM 경로 실패 시 같은-런타임 critic 하나로 곧장 후퇴했으나, 그 앞에 진짜 다른 모델(`curl`) 경로를 끼워 독립성을 실질적으로 강화했다. `--agents=N` 플래그를 추가했다.
- **README 빠른 시작의 Claude Code 설치를 인앱 `/plugin` 우선으로.** 실행 중인 세션에서 `/plugin marketplace add …` + `/plugin install …@…` 로 설치하는 흐름을 앞세우고(설치 후 필요 시 `/reload-plugins` 안내), 터미널 셸 `claude plugin …` 은 대안으로 병기했다.

### Added
- README 에 **설정 변경 지점(Claude Code · Codex)** 섹션을 추가했다. 설치·제거 CLI, 플러그인 자체 훅(`hooks.json`), setup 스킬별 설정 패치(`config.toml`·`settings.json`) 지점을 표로 정리했다.

## [0.10.0] - 2026-07-18

### Changed
- **GitHub 별 프롬프트가 Y 입력 시 실제로 별을 단다**(oh-my-codex 방식과 동일). 이전에는 URL 안내만 했으나, 이제 `gh` CLI 인증으로 `gh api -X PUT /user/starred/smallOpenSource/banker_plugins` 를 호출해 자동으로 별을 누른다. `gh` 미설치·미인증·API 실패 시에는 이유를 알리고 URL 안내로 폴백한다(setup 을 절대 막지 않음·자체 timeout·오류삼킴). `starRepo` 를 `require.main` 가드 뒤로 export 해 주입 spawn 으로 단위테스트(gh 없음·성공·실패)를 커버했다. 실환경 검증: 실제 exported `starRepo()` 호출로 저장소가 404→204(별 눌림) 전이 확인.

## [0.9.0] - 2026-07-18

### Added
- **개인화 업데이트 알림**: 새 버전이 나왔을 때, 그 버전에서 바뀐 스킬 중 이 설치에서 실제로 써 본 스킬이 있으면 알림에 그 스킬 이름을 넣어 보여준다("자주 쓰는 스킬이 이번 업데이트에서 바뀌었습니다: ..."). 교집합이 없으면 기존 일반 알림으로 폴백한다.
  - **로컬 "써 본 스킬" 집합**: 카운팅 훅(PostToolUse Skill / UserPromptExpansion)이 스킬 이름을 config 폴더의 `used-skills.json` 에 union 으로 모은다. 이 집합은 절대 전송하지 않는다 — 체크인 페이로드는 여전히 `{version, os, counts}` 뿐이다. 상한(300)·중복 무기록·원자적 기록.
  - **바뀐 스킬 목록(공개 GitHub raw)**: 버전별 바뀐 스킬을 담은 `skill-changes.json` 을 저장소에서 GET 으로 조회한다(카운팅 활성 경로의 update-checkin 이 best-effort; 개인화 표시가 카운팅에 게이트되므로 카운팅 opt-out 경로의 update-fetch 는 조회하지 않는다). 무페이로드 GET 이라 식별자 전송이 없고, 실패하면 일반 알림으로 폴백한다. 릴리스마다 `scripts/gen-skill-changes.js`(git diff 기반·배포 제외)로 채운다.
  - 두 opt-out(`BANKER_NO_UPDATE_CHECK`·`BANKER_NO_TELEMETRY`) 중 어느 쪽을 켜도 개인화는 동작하지 않는다. Codex CLI는 네트워크 차단으로 배제된다.
  - `PRIVACY.md` 에 개인화 항목을 추가했다(로컬 집합 미전송·매니페스트 GET 수신자=GitHub).

### Fixed
- `PRIVACY.md`·CHANGELOG 의 "0.8.0 아직 게시 안 됨" 상태 문구를 실제(게시됨)에 맞게 정정했다. EU ePrivacy opt-in 전환 여부는 열린 검토 항목으로 표기를 유지한다.

## [0.8.0] - 2026-07-17

### Added
- README 에 npm 월간 다운로드 배지와 GitHub stars 배지를 추가했다.
- `banker setup` 최초 실행 시 GitHub 저장소 별(star)을 요청하는 프롬프트를 추가했다(양 런타임 공통·홍보 목적·카운팅 opt-out 여부와 무관).
- **업데이트-체크 서비스**: 이전 초안(opt-in 익명 텔레메트리 클라이언트, 기본값 미수집)은 동의자가 거의 없어 사용량 가시성이라는 목표를 달성하지 못한다고 판단해 두 기능으로 재구성(피벗)했다.
  - **업데이트 알림**: 공개 npm 레지스트리(`registry.npmjs.org/@kaydash9999/banker-plugins/latest`)를 조회해 세션 시작 시 새 버전이 있으면 알린다. 조회 요청의 수신자는 npm(GitHub/Microsoft)이고, banker 유지보수자는 이 조회를 받지 않는다. 기본값 켜짐, `BANKER_NO_UPDATE_CHECK` 환경변수 또는 `config.updateCheck=false` 로 끌 수 있다.
  - **사용량 카운팅(count-default-on)**: 하루 1회 스킬/커맨드별 호출 수를 시간대(hour-of-day)별로 버킷화해 플러그인 버전·OS 종류와 함께 유지보수자가 운영하는 외부 엔드포인트로 익명 체크인한다. 집계는 사용자가 직접 입력한 `/banker:*` 커맨드와 모델이 자동 호출한 스킬 양쪽을 서로 다른 두 훅으로 겹침 없이 포착한다. 기본값 켜짐, `BANKER_NO_TELEMETRY` 환경변수·`config.telemetry=false`·`banker telemetry off` 로 끌 수 있다.
  - **기본 카운팅 엔드포인트 내장**: 배포에 기본 엔드포인트(`banker.banker-plugins.workers.dev`, 유지보수자의 Cloudflare Worker)를 박아 `endpoint()` 가 env·config 미설정이어도 이를 반환한다. 그 결과 `countingActive()` 가 실제로 default-on 이 되어 opt-out 하지 않은 모든 설치에서 카운팅이 활성이다(이전엔 엔드포인트 미설정이라 사실상 유지보수자 셸만 잡혔다). 자가호스팅/override 는 `BANKER_TELEMETRY_ENDPOINT` 환경변수로 한다.
  - 두 기능 모두 Claude Code 전용이다. Codex CLI는 샌드박스가 네트워크 접근을 차단하므로 알림·카운팅 둘 다 배제된다.
  - `PRIVACY.md` 를 이 설계에 맞게 재작성했다: 알림/카운팅을 분리 기술하고 각각의 수신자를 이름으로 명시했다(알림=npm, 카운팅=유지보수자). 익명성이 페이로드의 속성이지 시스템 전체의 속성은 아니라는 점(카운팅 서버는 소스 IP를 수신하되 기록하지 않도록 설계)을 정직하게 밝혔다. EU ePrivacy Art.5(3)·Planet49 판례는 표준 관행 근거와 반대 근거를 양면으로 제시했고, 미국 CCPA·한국 PIPA는 이 익명 체크인에 재적용하지 않는다는 점(실무 판단 기준인 IP 지속 보유·프로파일링·판매에 해당하지 않음)을 명기했다.

### Notes
- **정직 명시**: 이 릴리스는 npm·GitHub·마켓플레이스에 게시되었다. 초안 당시 계획했던 "EU ePrivacy opt-in 전환 검토 통과 후 게시" 게이트는 게시 결정으로 우회되었고, EU ePrivacy opt-in 전환 여부는 `PRIVACY.md` 의 열린 검토 항목으로 남아 있다.

## [0.7.1] - 2026-07-16

### Changed
- README 정비(문서 전용 — 코드·스킬·배포 표면 무변경). 최상단에 총 구성요소 수(스킬 48 + 커맨드 2)를 명시하고, `라이선스 / 서드파티`의 의존 라이브러리·연동 참조 나열을 표(분류·항목·라이선스·사용 스킬)로 재구성했다. 사실은 코드와 대조해 확인했다 — banker 자체는 MIT, 코드로 재배포하는 서드파티는 `humanizer`(MIT © 2025 Siqi Chen) 단독이며 나머지는 런타임 의존·연동일 뿐이다. 도구별 사용 스킬 매핑은 `/banker:setup` 표와 교차검증했고, 원본에 라이선스가 없던 항목은 지어내지 않고 `각 프로젝트`로 표기했다.
- README 산문 가독성. 여러 문장이 한 줄에 붙던 문단을 Markdown hard break 로 문장마다 개행(뷰어에서 실제 줄바꿈)하고, Codex 설치 안내 문장을 분리했다.

## [0.7.0] - 2026-07-16

### Added
- **신규 스킬 6종** (전부 `target: both`). 배포용이므로 "이 저장소에서 재보니 무동작"류 판정은 설계 근거로 쓰지 않았다. 각 스킬의 사실 주장은 게시 전 적대적 검증에 걸었고, 거기서 반증된 것(검증되지 않은 표준 번호·법령 API 엔드포인트·트래커 이슈 인용·출처 없는 수치)은 그럴듯해도 넣지 않았다. 검증이 실제로 적출한 것들: `update-banker` 가 sweep 대상을 절반만 적은 것(스킬만 적고 command 프롬프트를 빠뜨림), `refresh-readme` 의 드리프트 예시가 디렉터리 카운트(49)를 스킬 수(48)로 오기한 것, `codex/transform-matrix.md` 가 DISPUTED 항목을 확정으로 서술한 것. 셋 다 게시 전에 고쳤다.
  - `ultra-interview`: 리서치를 선행해 공개 정보(공식 문서·규정·법령·시행세칙·기록)가 답할 수 있는 것은 사람에게 묻지 않고, 모호성 3% 이하까지 인터뷰한다. **모호도를 이산 체크리스트(미해결/전체)로 계측**하는 것이 설계 요점이다. 스칼라 자기채점 위에서는 3%가 표현되지 않는다(자기신뢰도 응답이 라운드넘버 소수에 뭉치고, 가중치 합이 1인 공식에서는 전 축 0.95여도 모호도가 정확히 0.05라 통과하려면 어딘가에 완벽을 선언해야 한다). 이산 계측은 셈이라 부풀릴 수 없다. Evidence/Inference/Preference 3분류로 Preference 만 질문한다. OMC/OMX 네이티브 `deep-interview` 를 번들하거나 대체하지 않으며, **자체 루브릭을 소유**한다(OMC 3차원 대 OMX 5차원이라 네이티브 채점을 물려받으면 같은 임계값이 런타임마다 다른 뜻이 된다).
  - `interval-report`: 장기 수행의 중간 보고를 `docs/intermission.md` 로 갱신한다. 측정 범위는 **마지막 사용자 지시로 시작된 현재 수행분**이고 시작 시각은 그 시점이다. **시작 시각을 파일에 영속하고 절대 재스탬프하지 않는다**. compaction/resume 후 now 로 다시 찍으면 elapsed 가 0으로 붕괴해 리포트가 가장 필요한 순간에 가장 낙관 편향된다. 시각은 `date` 로 실측한다(두 런타임 모두 컨텍스트에 시:분이 없다). ultragoal 이 있으면 읽고 없어도 동작하며 상태를 복제하지 않는다. compaction 트리거는 `smart-compact` 소관으로 남긴다.
  - `summary-wiki`: 위키를 `docs/` 하위 단일 파일로 개조식 요약해 **사용자가 아는 지식과 위키에 쌓인 내용의 차이를 식별**하게 한다(sync 검토). **`wiki_list` 를 쓰지 않고 파일을 직접 열거**하는 것이 핵심이다. `wiki_list` 는 구조적으로 stale 한 인덱스를 읽어 페이지를 조용히 누락하며(실측: 직접 열거 17 대 `wiki_list` 16), 그 누락은 성공을 보고하면서 이 스킬의 목적을 정확히 배반한다. 위키에는 쓰지 않는다(`compact-wiki` 는 제자리 파괴적 변형이라 별개). `개조식` 은 어문규범에 명명된 문체가 아니므로 "관행 준수"로 서술한다.
  - `update-banker`: 설치된 banker 를 최신 배포본으로 갱신한다. **축은 OS 가 아니라 채널**이다(banker 는 dependencies 0 에 복사 설치라 OS 분기가 거의 없고, Claude 플러그인·npm 전역 CLI·Codex 스킬 3채널이 서로 다른 메커니즘으로 독립 드리프트한다). **npm 을 먼저 올리고 검증한 뒤에만 `banker setup --codex`** 를 돌린다. setup 은 복사 전에 모든 `banker-*` 를 쓸어내므로 구버전 CLI 로 실행하면 그 구버전 매니페스트 수만큼만 복원된다. 판정은 exit code 가 아니라 채널별 프로브 재실행으로 한다.
  - `refresh-readme`: 코드가 바뀌어 README 가 작성 시점에 머무는 것을 조치한다. README 산문 주장을 매니페스트·`skills/`·`package.json` 과 대조하는 삼각검증이 신규 능력이다. 펜스·인라인 코드·URL·`--flag` 를 인지한다(POSIX end-of-options ` -- ` 는 산문 이중하이픈과 문자적으로 동일해 일괄 치환은 그 자체로 결함이며, 실제로 문서화된 MCP 설치 명령을 깨뜨린다). AI 문체 마커는 `humanizer` 에 위임하고 재서술하지 않는다.
  - `cleansing-memory`: 메모리 파일을 문서화된 threshold 내로 정리한다(중복 최신본화, 무손실 압축, append 대 replace 판별). **문서화된 하드 게이트는 `MEMORY.md` 의 200줄 OR 25KB 하나뿐이고 `CLAUDE.md` 에는 문서화된 크기 한도가 없다**. 바이트 캡을 제시하는 것은 날조다. Codex 의 `project_doc_max_bytes`(32768) 는 프로젝트 스코프 `AGENTS.md` 에만 걸리고 전역 파일에는 적용되지 않으며, raw 바이트를 자른 뒤 lossy UTF-8 디코드를 하므로 정확히 N바이트로 자르면 한글 경계 문자가 손상된다. auto-memory topic 파일이 시작 시 로드되지 않는다는 문서화된 성질이 append→replace 최적화의 근거다. 코드베이스 유도분 트림은 Claude 의 `/doctor` 에 위임한다.

### Changed
- Codex 설치 스킬 수 **42 → 48**(+커맨드 2 유지, claude-only=0). `codex/manifest.json`·`README.md`·`codex/transform-matrix.md`·`scripts/smoke-test.js`·`.github/workflows/harness-setup-ci.yml` 을 동기화했다.
- **`scripts/smoke-test.js` 에 집합 동등성 단언을 추가**했다(실설치 실행 **앞**). `codex/manifest.json` 의 skill 이름 집합과 `skills/` 디스크 집합이 같은지 검사하고 불일치를 `manifest-only` / `disk-only` 로 **이름을 찍어** 보고한다. 기수 단언만으로는 이 결함을 잡을 수 없다. dry-run 카운터는 파일시스템이 아니라 매니페스트를 순회하므로, 디렉터리가 없어도 매니페스트 줄 수만 맞으면 통과하고 실설치는 복사 중 ENOENT 로 죽어 `HARNESS ERROR` 라는 환경 문제처럼 보이는 메시지만 남긴다. 이 단언은 지금까지 아무 장치도 없던 반대 방향(디스크에 있으나 매니페스트에 없어 Claude 에만 실리고 Codex 로는 영영 가지 않는 조용한 claude-only 스킬)도 함께 닫는다. 릴리스마다 하드코딩 이름 배열을 덧붙이던 방식을 이 단언 하나로 대체한다.

## [0.6.0] - 2026-07-15

### Added
- **신규 스킬 `obsidizer`** (`target: both`): AI가 생성한 마크다운 위키를 의미 보존한 채 Obsidian 지식그래프로 정규화·상호링크·백링크한다. in-place 정규화(별도 export 트리 없음)·절대 rename 금지·LLM 의미론적 편집 + 제로-입력 결정적 캐노니컬라이저(`obsidize.mjs`) 2계층 엔진·OMC 트리에서는 bare-form(`[[slug]]`)만 허용하는 위키링크(`extractWikiLinks`가 피이프/헤딩 형태를 통째로 슬러그화해 `links[]`를 깨뜨림)·generic vault 한정 `aliases`(OMC 트리는 READ 시점 silent strip + 유일한 소비처인 피이프 링크가 금지라 destructive 실패 모드로 거부). `--enable`/`--disable`은 banker 최초의 **플러그인 선언 hook**(`hooks/hooks.json`)으로 Claude에서만 구조적으로 동작(위키 쓰기 후 원자적 쓰기 + read-back CAS로 동시쓰기를 skip)하고 Codex(MCP tool hook 없음)에서는 정직한 no-op이다. **hook은 banker가 활성화되어 있으면 항상 등록**되어 위키 쓰기(`wiki_ingest`/`wiki_add`)마다 실행되므로, `--enable`을 켜지 않은 사용자도 쓰기당 약 30ms의 node 프로세스 기동 비용을 치른다(플래그 확인 자체가 그 프로세스 내부에서 일어나기 때문); `--enable` 이전에는 아무 파일도 쓰지 않는 순수 no-op이다.
- **Deferred to 0.7.0 (품질 이유, 효율 이유 아님):** Canvas-MOC sidecar 생성 · inline Dataview `::` 생성 · MOC 허브 페이지 생성. 셋 다 in-place durable 은 이미 코드로 검증됐지만(좌표 결정성·필드 날조 방지·링크 인플레 방지 기준이 아직 없어) **생성만** 보류한다 — 호환성은 v1에서 이미 무료로 확보돼 있다.

### Changed
- Codex 설치 스킬 수 **41 → 42**(+커맨드 2 유지, claude-only=0). `codex/manifest.json`·`README.md`·`codex/transform-matrix.md`·`scripts/smoke-test.js`·`.github/workflows/harness-setup-ci.yml`을 동기화했다.
- `package.json` `files[]`에 `hooks`를 추가해 `hooks/hooks.json`·`hooks/obsidize-hook.mjs`·`hooks/run.cjs`가 npm 패키지에 포함되도록 했다(`npm pack --dry-run`으로 확인).

## [0.5.0] - 2026-07-15

### Added
- **신규 스킬 9종** (전부 `target: both`, 런타임 인식 — Claude=OMC / Codex=OMX): 개발환경 "harness" 구성요소를 OS별·런타임별로 개별 설치/구성하는 스킬 계층. USER_RESOURCES의 과거버전 가이드(5-OS Claude Code + 6-OS Codex/Azure)에서 공통 유용요소를 추출하고 2026 현행 방식으로 현행화했다.
  - `setup-node`: nvm + Node 22 (winget/nvm-windows) per-OS. npx 기반 MCP·CLI의 전제.
  - `setup-python`: Python 3.11 + pipx + uv per-OS (dnf module/deadsnakes/winget/brew, PEP668). `docs-setup`가 이 런타임을 소비.
  - `setup-java`: JDK 21 + JAVA_HOME per-OS (Debian은 Adoptium Temurin 전용). `setup-lsp`의 jdtls가 요구.
  - `setup-lsp`: 언어별 LSP(vtsls·basedpyright·bash·jdtls·spring) + lsp-mcp 브리지. Claude=LSP MCP 도구, Codex=`config.toml [mcp_servers.lsp_bridge]`. `--lang` 선택.
  - `setup-tmux`: tmux per-OS (Rocky8 `3.6a` 소스빌드·apt/brew·Windows psmux). OMC team·worktree / OMX `$team`·HUD 전제.
  - `setup-pwsh`: Windows PowerShell 7 환경(`$PROFILE` UTF-8·Terminal·Git). Claude=`CLAUDE_CODE_GIT_BASH_PATH`, Codex=네이티브 셸. 비-Windows는 no-op 안내.
  - `setup-mcp`: 공통 MCP 서버(context7·sequential-thinking·filesystem·git·fetch). Claude=`claude mcp add`, Codex=`config.toml [mcp_servers.*]` (timeout 300).
  - `setup-sandbox`: OS별 샌드박스(bubblewrap+userns / AppContainer / Seatbelt) + rust/cargo + git `safe.directory`. Codex=`sandbox_mode`.
  - `harness-factory`: revfactory/harness(팀 아키텍처 팩토리) 플러그인 설치+구성+사용안내. Claude=`harness@harness-marketplace`(+`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` 를 settings.json에 영속), Codex=`SaehwanPark/meta-harness`. 설치를 넘어 모드/6패턴 선택·비용가드(~7× 토큰)·experimental 리스크 고지까지 담되, harness references는 이식하지 않고 설치된 플러그인 참조(Apache-2.0 연동/참조, banker 재배포 아님).

### Changed
- Codex 설치 스킬 수 **32 → 41**(+커맨드 2 유지, claude-only=0). **2계층 아키텍처**: 얇은 setup-* 실행 유닛 + `banker:setup`/`harness-factory` 오케스트레이터가 조합·의존성 관리(setup-lsp→node/python/java, setup-mcp→node/python, docs-setup→python).
- `commands/setup.md` 오케스트레이터에 신규 9 스킬(계층·의존성)을 추가하고, `README.md`·`codex/transform-matrix.md`를 동기화했다. `scripts/smoke-test.js`에 `copies===41` + 신규 9 존재 회귀 단언을 추가했다.
- **서드파티 명시(연동/참조, 재배포 아님)**: revfactory/harness·SaehwanPark/meta-harness(Apache-2.0), jdtls(EPL), tmux(ISC), psmux, basedpyright·vtsls·bash-language-server·lsp-mcp 등 각 프로젝트 라이선스 소유.
- **per-OS CI**: `.github/workflows/`에 GitHub-hosted 러너(ubuntu/windows/macos + Rocky8 컨테이너) 기반 설치·동작 검증 워크플로를 추가했다(설치가 실제 실행되는 도구를 만드는지 "존재 vs 동작" 검증).

## [0.4.0] - 2026-07-15

### Added
- **신규 스킬 6종** (전부 `target: both`, 런타임 인식 본문 — Claude=OMC / Codex=OMX):
  - `curation`: 의사결정을 {선택지·권고안·권고 근거·확신수준(0.00~1.00)·확신수준 근거} 형식으로 큐레이션. `--perf` 는 결과물 품질·완성도를 노력/토큰/시간 효율보다 우선하는 채택 기준을 추가. 외부 의존 0(양 런타임 동일 동작).
  - `deep-init`: 코드베이스 전체에 계층형 `AGENTS.md` 문서 생성/갱신(부모 역참조·`<!-- MANUAL -->` 보존·계층 검증). OMC `deepinit` 이식으로 banker `ultra-init`(자율 풀사이클 빌드)과는 별개. 서브에이전트 Claude=OMC explore/architect/writer, Codex=OMX worker/explore, 부재 시 직접 수행.
  - `visual-ralph`: 레퍼런스(생성/정적/라이브 URL) 기준 프론트 UI를 Visual Verdict(≥90)+픽셀 diff로 측정 빌드하고 재사용 디자인 시스템을 남긴다. OMX `visual-ralph` 이식. Claude=`ralph`+`visual-verdict`+Stitch(`setup-stitch-proxy`)/ccg imagegen, Codex=`$ralph`+`$imagegen`.
  - `deep-research`: 다중 소스 팬아웃 → 적대적 다표결 검증(2/3 반증 시 폐기) → 확신순 인용 합성. 번들 워크플로를 prose 로 재저작(구조적 병렬 fan-out 충실도 하락을 명시). Claude=번들 워크플로/`WebSearch`, Codex=OMX `autoresearch`.
  - `ralph-qa`: 작업 결과를 **다른 LLM·별도 세션**으로 `ralplan --deliberate`+`ralph --critic=critic` 로직으로 독립 검증/개선 반복(anti-self-approval). Claude=`omc ask codex`/`ccg`, Codex=OMX `$ask`(Claude/Gemini). 검증 모델은 파라미터화(`--model`·`--effort`; 예시 `gpt-5.6-sol` 은 하드코딩하지 않음).
  - `smart-compact`: 컨텍스트 사용률이 임계(기본 50%)를 넘으면 `append-wiki`→`ready-compact`→`compact-copy` 를 자동 실행하고 `/copy`·`/compact`·paste 를 유저에게 핸드오프하는 게이트. Claude statusLine `context_window.used_percentage` 로 감지(hook은 context% 미노출·슬래시명령 호출 불가 → TUI 3단은 유저 실행), 기존 statusLine 을 감싸는 compose-safe 설치. `--cancel` 해제.

### Changed
- **Codex 이식 확대(claude-only → both)**: 이전 OMC/Claude 결합 표면(스킬 `all-in-one`·`ultra-init`·`omc-reference`·`compact-copy`·`setup-omc-hud`·`setup-stitch-proxy` + 커맨드 `front-qa`·`setup`)을 **런타임 인식 본문**으로 재작성해 `target: both` 로 승격했다(`setup-omc` 는 기존부터 dual). Codex에선 OMC 대신 oh-my-codex(OMX)의 동명 스킬(ralplan/ralph/ultraqa/hud 등)·`codex mcp`·내장 `/copy` 를 사용한다. `codex/manifest.json` 의 claude-only=0.
- **`omc-reference` dualize**: 본문에 실측 OMX(oh-my-codex 0.18.16) 카탈로그(Agent Prompts·Skills Registry·Interfaces + OMC↔OMX 대응)를 병기해 Codex에서도 정확한 레퍼런스가 되도록 격상(기존 disclaimer-only → dual).
- Codex 설치 스킬 수 **25 → 32**(+커맨드 2 유지). `README.md`·`codex/transform-matrix.md` 를 동기화하고, `scripts/smoke-test.js` 에 `copies===32` + 신규 6스킬 존재 + `deep-interview` 부재(이미 OMC·OMX 네이티브라 미번들) 회귀 단언을 추가했다.
- **스킬 설명(description) 정규화**: 전 스킬 + 2 커맨드의 `description` 을 `(banker)` 접두로 통일하고 em/en dash 등 AI slop 표현을 제거·간결화했다(트리거 키워드는 보존). Codex `codex debug prompt-input` 로 banker-* 가 "Available skills" 에 노출됨을 실측 확인.
- **setup 스킬 정비**: `setup-stitch-proxy` → `setup-stitch` 개명(RockyLinux8 `~/bin/stitch-proxy.sh` proxy-script 절차 그대로) + **`docs-setup` 신규**(arch-diagram·pdf-vision-extract 의존성 python-pptx·pymupdf·plantuml 설치, python-env 감지/선택·venv 우선). Codex 스킬 **31→32**, `/banker:setup` 오케스트레이터·`smoke-test` rename-guard 에 반영.

## [0.3.0] - 2026-07-02

### Changed
- **`game-qa` → `play-qa` 개명**: 웹 게임 전용 표기에서 Godot HTML5까지 포함한 웹 환경 직접 플레이 QA로 범위를 넓히고 스킬명을 `play-qa` 로 바꿨다. 스킬 디렉터리·프론트매터 `name:`·트리거·`codex/manifest.json`·README·문서 참조를 일괄 갱신했다. Codex에는 `banker-play-qa` 로 설치되며, 업데이트 시 옛 `banker-game-qa` 는 `banker setup --codex` 의 `banker-*` sweep 으로 자동 제거된다(`scripts/smoke-test.js` 에 회귀 단언 추가). `/banker:game-qa` 는 더 이상 해석되지 않으므로 minor 버전을 올린다.

## [0.2.0] - 2026-07-01

### Fixed
- **Codex 스킬 미표시(#5)**: `banker setup --codex` 가 스킬을 `~/.codex/skills/banker-<name>/` 로 복사할 때 SKILL.md 프론트매터 `name:` 을 `banker-<name>` 로 재작성한다. Codex는 스킬 디렉터리명과 `name:` 일치를 요구하는데, 기존에는 `name: <name>` 그대로라 Codex가 스킬을 인식하지 못했다. `banker doctor` 에 dir==name 검증·경고와 "codex 있는데 banker 스킬 0개" 경고 추가.

### Changed
- **업데이트 시 중복 제거(#6)**: `banker setup --codex` 가 설치 전 기존 `banker-*` 스킬·프롬프트를 먼저 정리(sweep)한 뒤 클린 재설치한다. 매니페스트에서 제거·개명된 스킬의 옛 버전이 잔존하지 않는다.
- **의존성 사전 안내(#2·#4)**: `all-in-one`·`ultra-init`·`front-qa` 에 OMC(Claude)/OMX(Codex) 전제조건 프리플라이트, 브라우저 스킬(`audit-web-page`·`game-qa`·`ultra-ui-qa`)에 playwright 전제조건 프리플라이트를 추가했다. 의존성이 없으면 "설치부터" 안내한 뒤 진행한다.
- **README 재작성(#1)**: 과장·AI 흔적 표현을 덜어내고(과장 태그라인·불필요한 em dash 정리) 간결하고 정중한 문체로 정리했다. 빠른 시작에 Claude Code·Codex 양쪽 설치 경로를 명시하고, 라이선스/서드파티 섹션을 번들 코드(humanizer)·의존 라이브러리·연동 대상 3범주로 확장했다.
- `sync-version` 이 `.claude-plugin/marketplace.json` 의 `metadata.version` 까지 동기화한다(과거 수동 갱신 제거).

### Added
- **`setup-omc` 스킬**: `all-in-one`·`ultra-init`·`front-qa` 가 의존하는 oh-my-claudecode(OMC)를 설치·갱신한다(Codex는 OMX `omx setup`). `/banker:setup` 멀티셀렉트에 옵션으로 추가.
- **`setup-insane-search` Codex 지원(#7)**: `target: both` 로 승격했다. Claude는 `insane-search@gptaku-plugins`, Codex는 `codex plugin add insane-research-codex@gptaku-codex` 경로를 도구 자동 감지로 안내한다.
- `scripts/smoke-test.js` 에 실제 설치 기반 회귀 단언 추가: 스킬 18개, `banker-*` dir==frontmatter `name`, 재설치 시 stale sweep.

## [0.1.3] - 2026-06-29

### Security
- `lineage` 스킬 문서의 `LINEAGE_REDACT_EXTRA` / `--redact-extra` 예시에서 실제 프로젝트 비밀 키워드 예시를 중립 플레이스홀더(`acme-corp,db-pass`)로 교체 — npm tarball·GitHub 노출 제거. 기능·내장 정규식 패턴은 불변.

## [0.1.2] - 2026-06-28

### Added
- `compact-copy` 스킬(개인 `~/.claude/skills/` + banker): `/ready-compact` resume 프롬프트에서 코드펜스 본문만 추출해 `/tmp/claude-<uid>/response.md` + (이어지는 `/copy`) 클립보드에 "프롬프트-only" 로 담는다. `/copy`·response.md 내장 의존이라 Claude Code 전용.

### Changed
- `all-in-one` 스킬을 playwright 3단계 → **ralplan→ralph→ultraqa** 3단계(독립 테스트 게이트)로 재작성(`--short`/`--checkpoint`/`--critic`/`--qa`/`--no-deslop` 플래그 추가). `codex/manifest.json` 의 reason 문자열도 ultraqa로 동기화.

## [0.1.1] - 2026-06-26

### Changed — README + license
- README 전면 재구성: hero(태그라인 + npm·MIT 배지 + 내비) · 빠른 시작(2스텝) · "왜 banker인가" · 요구사항 섹션 추가(스킬 표 보존).
- 루트 `LICENSE`(MIT) 파일 추가 + `package.json` `files[]`에 포함(MIT 배지가 실제 라이선스를 가리키도록).

## [0.1.0] - 2026-06-25

### Added — npm distribution + Codex CLI support
- npm global install: `npm i -g @kaydash9999/banker-plugins` ships a `banker` CLI (`bin/banker.js`, no runtime deps).
- `banker setup [--claude] [--codex] [--scope user|project] [--dry-run]`, `banker doctor`, `banker uninstall`.
- **Codex CLI support**: `banker setup --codex` installs the 17 tool-agnostic skills into `~/.codex/skills/banker-<name>/` (subtree copy) and commands into `~/.codex/prompts/banker-<name>.md` (`/banker-<name>`), per `codex/manifest.json`. It never writes the omx-generated `~/.codex/AGENTS.md` (relies on `~/.codex/skills/` auto-discovery).
- `codex/manifest.json` (per-surface `claude-only | both` target + supporting files) and `codex/transform-matrix.md`.
- Version-sync guard: `.claude-plugin/plugin.json` is the single source of truth; `npm run sync-version` syncs `package.json`, and `prepublishOnly` fails publish on mismatch.

### Unchanged
- The Claude Code marketplace install (`claude plugin install banker@banker-plugins`, skills as `/banker:*`) is byte-for-byte unchanged.

### Notes
- No `postinstall`; `banker setup` is explicit and refuses to run as root (avoids root-owned files in user homes).
- OMC/`claude`-coupled skills (all-in-one, ultra-init, omc-reference, setup-omc-hud, setup-insane-search, setup-stitch-proxy) and the `front-qa`/`setup` commands are Claude-Code-only.
