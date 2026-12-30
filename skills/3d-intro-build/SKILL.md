---
name: 3d-intro-build
description: "스크롤 위치에 맞춰 3D 플라이스루 영상이 움직이는 브랜드 인트로를 만듦. Azure gpt-image 로 스틸을, WAN 키 풀(소진되면 Sora-2)로 영상을 만들며 비용 승인과 단계별 검토 페이지 판정 뒤에만 유료 생성을 진행. 결과는 엄격한 CSP 에서도 도는 페이지이고, 장면 단위 이동은 기본(끌 수 있음), 기존 사이트 통합은 선택. '3d-intro-build'/'3D 인트로'/'스크롤 fly-through'/'인트로 영상 사이트' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# 3d-intro-build - 스크롤-스크럽 3D 인트로 제작 (Azure 이미지 + WAN/Sora 영상)

스크롤에 맞춰 카메라가 장면 사이를 날아가는 브랜드 인트로를 만든다.
씬 스틸은 Azure 의 gpt-image 배포(`AZURE_GPT_IMAGE_DEPLOYMENT`, 예: `gpt-image-2.5-sunburst`)로 만든다.
영상은 Alibaba Model Studio 의 WAN(기본 `wan3.0-video-prime`)을 API 키 풀로 돌려 만들고, 풀의 키가 모두 소진되면 Azure `Sora-2` 로 폴백한다.
결과는 scroll-world 엔진으로 배선한 인트로 페이지다. 단독 페이지로 쓰거나 기존 사이트 위에 붙인다.

이 스킬은 **오케스트레이션**만 소유한다. 아래 파일은 재구현하지 말고 그대로 부른다.

| 파일 | 맡은 일 |
|---|---|
| `references/azure-adapter.mjs` | Azure 호출, ffmpeg 처리(`stillToClip` 포함), 비용 추정 |
| `references/clip-post.mjs` | 클립 후처리(역재생, 판 착지, 디지털 줌)와 측정(이음매 SSIM, 회전과 줌, `seamReport`). 출력은 모두 같은 인코딩 인자(`ENCODE`)와 원본의 색 표시(없으면 bt709) |
| `references/dive-mode.mjs` | dive 모드의 leg 계획과 실행, 첫 쌍 게이트, `intro.json` 작성 |
| `references/video-pool.mjs` | 영상 provider 선택, WAN 키 풀, 폴백 |
| `references/curate.mjs` | 검토 페이지(스틸, 클립)와 판정 기록 |
| `references/serve.mjs`, `references/preview-lib.mjs` | 미리보기 서버(빈 포트, 상태 파일, 종료, CSP 헤더) |
| `references/assemble.mjs` | 인트로 페이지 조립(인라인 script, style 없음) |
| `references/intro-fixes.css`, `panel-glass.css`, `step-nav.js`, `step-nav.css` | 엔진 덧씌움(수정 파일과 장면 단위 이동은 기본, 유리 패널은 선택) |
| `references/verify-intro.mjs`, `references/verify.md` | 실제 브라우저 측정과 검증 목록 |

엔진(`references/scrub-engine.js`)과 템플릿(`references/index-template.html`)은 벤더링본이라 **수정하지 않는다**(출처는 `references/NOTICE.md`). 엔진의 결함은 사이트 CSS 와 JS 로 덧씌운다.
예외는 엔진의 선택 설정 `connectorStills` 한 줄뿐이다(사용자 승인, 변경 기록은 `NOTICE.md`). 설정이 없으면 상류와 같다.
답변은 한글(기술 토큰, 경로, 명령은 영문).

만든 페이지를 볼 수 있는 환경

| 환경 | 지원 |
|---|---|
| 데스크톱 Chromium 계열(Chrome, Edge) | 지원. 기본 측정 브라우저 |
| 데스크톱 Safari | 지원. 같은 엔진인 Playwright 의 WebKit 으로 잼(macOS 에서 `verify-intro.mjs --browser webkit`) |
| 데스크톱 Firefox | 지원. `verify-intro.mjs --browser firefox` 로 잼 |
| 좁은 창과 낮은 창 | 배치만 맞춤(Chromium 의 화면 크기 에뮬레이션으로 잼) |
| 휴대폰(iPhone, Android) 재생 | 지원하지 않음. 휴대폰용 세로 클립도 만들지 않음 |

- 휴대폰용 영상을 요청받으면 지원하지 않는다고 알리고 데스크톱용으로만 만든다
- 매니페스트에 `clipMobile`, `stillMobile`, `connectorsMobile` 이 있으면 `assemble.mjs` 가 안내를 내고 아무것도 만들지 않고 끝난다(종료 1)

## 원칙

- 유료 생성은 사용자 승인 뒤에만 시작한다.
- 모든 산출물은 그것을 만든 프롬프트 정보와 나란히 보여 준다. 결과만 보여 주지 않는다.
- 단계마다 멈추고 판정을 받는다. 판정 없이 다음 단계로 가지 않는다.
- 미리보기 서버는 쓰지 않는 포트를 그때그때 받아 띄우고, 끝나면 종료한다. 기본 바인드는 `127.0.0.1` 이다. 원격 머신이면 SSH 포트 포워딩으로 보게 한다.
- 키와 토큰은 화면, 로그, 검토 페이지 어디에도 표시하지 않는다.
- 커밋, push, 배포는 사용자가 요청할 때만 한다.

**유료 호출은 일곱 개다:** `generateImage`, `generateImageFlux`, `editImage`, `generateClip`(영상의 기본 진입점), `wanCreateTask`, `createVideo`, `createVideoTwoImage`.
`resumeClip` 은 새로 제출하지 않고 이미 만든 task 를 마저 받기만 한다.
이 중 **어느 것도 Step 2 의 명시적 승인 이전에는 실행하지 않는다.**
`resolveCreds`, `resolveFfmpeg`, `detectTwoImageSupport`, `estimateCost`, `poolSummary`, `probeWanPool`, `probeSoraDeployment`, `stillToClip`, 그리고 `clip-post.mjs` 의 후처리와 측정은 과금이 없다. `dive-mode.mjs` 의 `runDiveLegs` 는 `generateClip` 을 부르므로 유료다.
가장 비싼 영상 호출은 **Step 3 에서 모든 장면의 스틸이 승인되기 전에는 실행하지 않는다**.

---

## Step 0 - 프리플라이트 (무료)

크리덴셜과 ffmpeg 가 준비됐는지 먼저 확인한다.
문제가 있으면 **설치부터 안내**하고 멈춘다(추정, 임의 재설치 금지).

```js
import { resolveCreds, resolveFfmpeg } from './references/azure-adapter.mjs';
const creds = resolveCreds({ projectDir });     // _source === null 이면 미설정
// ffmpeg 경로는 resolveFfmpeg 가 셸의 FFMPEG_PATH 와 홈의 설정 파일, 키 파일에서만 찾는다. 프로젝트 키 파일의 값은 쓰지 않는다.
if (creds._ignored) console.log('프로젝트 키 파일에서 쓰지 않는 값:', Object.keys(creds._ignored).join(', '));   // 값은 출력하지 않는다
if (creds._tracked) throw new Error(`프로젝트 키 파일을 git 이 추적한다: ${creds._source}`);   // 아래 첫 항목. generateClip 도 거부한다
```

- `creds._source` 가 `null` 이면 크리덴셜이 없다. `3d-intro-setup` 으로 보낸다.
- `creds._tracked` 가 참이면 프로젝트 키 파일을 git 이 추적한다. 멈추고 사람에게 알린다. 그 값은 저장소에서 왔을 수 있고(endpoint 가 프롬프트와 프레임을 받는 곳이다), 키를 적으면 다음 커밋에 실린다. 그래서 `resolveCreds` 는 이때 endpoint, key, 배포명 같은 값을 하나도 내주지 않고 `_source`, `_tracked`, `_names`(적힌 이름 목록)만 준다. 이 creds 로 이미지나 영상 호출을 해도 아무것도 보내지 않고 오류로 멈춘다. `git rm --cached .env.3d-intro.local` 로 추적을 풀거나 홈 키 파일을 쓴다.
- `creds._ignored` 가 있으면 프로젝트 키 파일의 `FFMPEG_PATH` 를 쓰지 않은 것이다. 저장소와 함께 온 파일이 실행할 프로그램을 정하지 못하게 막은 것이다. 값은 출력하지 않으니 사람이 파일을 열어 확인하고, 그 경로가 필요하면 `3d-intro-setup` §2 로 홈 설정 파일에 남긴다.
  Claude Code: `/banker:setup` 에서 3d-intro-setup / Codex: `banker-3d-intro-setup`.
- `resolveFfmpeg()` 가 throw 하면 ffmpeg 가 없다. 같은 `3d-intro-setup` 으로 보낸다.
  - 오류가 `FFMPEG_PATH from the shell is not usable` 이면 셸에서 지정한 `FFMPEG_PATH` 가 상대 경로이거나 없는 파일이다. 다른 ffmpeg 로 넘어가지 않는다. 그 값을 고치거나 지우게 한다.
- 둘 다 통과해야 다음 단계로 간다.
- 영상 provider 상태를 무료로 확인해 둔다.
  `poolSummary({ creds })` 는 WAN 키별 상태(`ok`, `cooldown`, `exhausted`, `invalid`, `malformed`)와 마지막 줄의 Sora 상태(`label: 'AZURE_SORA'`, `ok`, `retired`, `unset`, `malformed`)를 키 원문 없이 돌려준다. WAN 줄은 `provider: 'wan'`, Sora 줄은 `provider: 'sora'` 다.
  쉬는 키를 바로 다시 쓰려면 `resetPoolState({ creds, labels: ['WAN_2'] })` 로 그 키의 기록을 지운다(`labels` 를 빼면 전체). 서버의 `Retry-After` 는 1초에서 10분 사이로만 받는다.
  Sora 배포는 `probeSoraDeployment` 의 GET 두 번으로 확인한다(과금 없음, 아래 코드). 배포 GET 이 있음과 없음(404)을 가르고, 리소스의 모델 목록이 퇴역일을 알려 준다. Sora 는 프롬프트 없는 POST 로는 배포를 가르지 못한다(2026-10-29 실측, 없는 배포명에도 같은 400).

  ```js
  import { probeSoraDeployment } from './references/azure-adapter.mjs';
  const dep = await probeSoraDeployment({ endpoint: creds.AZURE_SORA_ENDPOINT, key: creds.AZURE_SORA_API_KEY, deployment: creds.AZURE_SORA_DEPLOYMENT || 'sora-2' });
  // dep.state: deployed | no_deployment | retired | auth | unreachable | unknown, dep.retiresAt(ms), dep.daysLeft, dep.soon(14일 안)
  ```

  - `dep.state` 가 `retired` 이거나 `poolSummary` 의 Sora 줄이 `retired` 인데 WAN 항목이 없으면, 유료 스틸을 만들기 전에 멈춘다. 영상을 만들 provider 가 없다. 사용자에게 알리고 WAN 키를 넣거나(`3d-intro-setup`) 새 Sora 모델을 배포하게 한다.
  - `dep.soon` 이면 퇴역일(`dep.retiresAt`)과 남은 날 수를 사용자에게 알린다. 그날 뒤로 Sora 는 410 을 준다(Foundry 모델 수명 문서: 서비스에서 빠진 모델은 410 Gone). 퇴역일은 리소스마다 다르니 이 프로브 값만 쓴다.
  - `dep.state` 가 `no_deployment` 면 `AZURE_SORA_DEPLOYMENT` 이름이 틀렸거나 퇴역 뒤 배포가 지워진 것이다. `3d-intro-setup` §4 로 보낸다.
  `malformed` 는 endpoint 가 https URL 이 아니거나(http 는 이 기기의 localhost 만 허용) 모델이 한 id 가 아닌 항목이다(`reason` 이 `endpoint` 또는 `model`). 영상 단계는 이 항목을 건너뛰고, 모두 `malformed` 면 영상 단계에서 멈춘다. 그러니 유료 스틸을 만들기 전에 사용자에게 알리고 `3d-intro-setup` 으로 고친다.
  Azure 호출도 같다. 키는 https 로만 보내고, `http://` endpoint 는 보내기 전에 막는다(Sora 영상 단계는 `invalid_request`, 이미지 생성 같은 그 밖의 호출은 `HTTP 0 (EINSECURE)` 오류).
  이 기기의 `http://` 로 키를 보낼 때도 Node 가 env 프록시(`NODE_USE_ENV_PROXY=1`, `--use-env-proxy`)로 http 를 보내면 보내기 전에 막는다(`EPROXYKEY`). `NO_PROXY` 에 그 호스트나 `호스트:포트` 를 그대로 적으면(`no_proxy` 도 있으면 그쪽에도) 직접 보낸다. 영상 단계는 그런 WAN 항목을 보내기 전에 건너뛰고, 모든 항목이 그렇거나 Sora endpoint 가 그렇다면 Sora 로 넘어가지 않고 `invalid_request` 로 멈춘다.
  WAN 항목(`WAN_<n>_ENDPOINT`, `WAN_<n>_API_KEY`)이 하나도 없으면 영상은 처음부터 Sora 로 만든다. 이때 정지와 비행 모드(Step 4B)는 쓸 수 없다.
- 독립 검증(Step 6)에는 Node 용 playwright 패키지와 Chromium 이 필요하다. `npx playwright install chromium`(`setup-playwright`)은 브라우저만 받으므로, 패키지도 `npm i -g playwright` 로 설치해 둔다(1.64 는 Node 20 이상). Linux 는 먼저 `setup-playwright` 3절의 라이브러리와 글꼴을 설치한다. 사용자가 자기 프로젝트에 `npm i -D playwright` 로 설치했다고 확인해 준 때만 Step 6 에 `--playwright-from-project` 를 준다. 프로젝트에 `node_modules/playwright` 가 있다는 이유만으로는 주지 않는다. 이 옵션이 없으면 프로젝트의 `node_modules` 는 읽지 않는다(저장소가 함께 가져온 코드가 실행되지 않게).

---

## Step 1 - 인터뷰 (무료)

`references/prompts.md` 의 인테이크 체크리스트를 따른다. 아래는 **반드시** 묻는다.

- **SUBJECT** - 대상 비즈니스/제품 + 한 줄 소개.
- **BRAND** - 화면에 표시할 브랜드명.
- **SCENES[] (순서 있는 씬 목록)** - 권장 5~7개. 이야기 순서는 여기서 정한다(예: 문제 제기, 해법, 결론. 식당이나 여행지라면 도착, 경험, 초대처럼 브랜드에 맞게). CTA 는 마지막 장면에만 둔다. 각 씬의 `id`, `label`, `subject`, `eyebrow`, `title`, `body`, `tags[]`.
- **ORIENTATION** - `720x1280`(세로) 또는 `1280x720`(가로). 스틸과 영상 크기가 이 값으로 통일된다.
- **BUDGET** - 상한 USD.
- **CLIP_MODE** - 셋을 보이고 고르게 한다. 기본은 b 다. holdFlight(WAN 필요, 미검증)는 따로 묻지 않고 사용자가 원할 때만 쓴다. 차이는 Step 4 에 있다.

  | 선택 | 모드 | 모습 | 6장면 Sora 추정 |
  |---|---|---|---|
  | a | `chain` | 앞 클립 마지막 프레임에서 이어지는 한 줄 활공 | $2.4 |
  | b (기본) | `dive`, 나가기 없음 | 장면마다 그 스틸에서 들어감, 장면 사이는 배경 판 착지와 엔진 디졸브 | $4.8 |
  | c | `dive`, 나가기 있음 | b 에 장면 사이 물러나는 클립을 더함 | $6.8 |

  ```js
  import { defaultClipMode } from './references/video-pool.mjs';
  const { mode, exit, provider, measured, reason } = defaultClipMode(creds);   // mode 'dive' + exit false (b), or null
  ```

  - 기본 b 의 까닭: sora-2(2025-12-08) 비교 페이지에서 사용자가 셋 가운데 b 를 가장 자연스럽다고 골랐다. provider 와 관계없이 b 가 기본이다.
  - `measured` 가 거짓(영상이 WAN 으로 돎)이면 고를 때 "WAN 에서 dive 는 미측정" 을 알린다. chain 은 WAN 에서도 쓰던 길이다.
  - `mode` 가 `null` 이면 영상을 만들 provider 가 없다(모든 WAN 항목 형식 오류, http Sora endpoint, 설정 없음, 퇴역 기록). `reason` 을 알리고 유료 스틸 전에 멈춘다.
  - CLIP_MODE 와 카메라 느낌은 한 질문으로 묻는다(아래 `CAMERA_FEEL`). 질문에 표의 비용 차이를 함께 보인다.
  - dive 면 장면마다 **MOVE** 도 받는다: `push-in`(기본, 밀고 내려감), `crane`(위에서 곧게 내려감, 넓은 공간), `arc`(대상 둘레를 돌며 내려감, 제품과 랜드마크). arc 는 회전 지시 순응이 낮다(실측 3개 가운데 눈으로 돈 것 1개, roll 근사 10도 이상 0개). arc 를 고르면 첫 쌍 게이트에서 회전을 눈으로 확인한다. 문구는 `references/prompts.md` 8절.
- **SITE** - 단독 인트로 페이지인지, 기존 사이트 위에 붙이는지. 붙인다면 그 사이트의 CSP, 본문 시작 요소의 선택자(`#main` 같은 것), 고정 헤더의 선택자, 지원 언어.

부수 항목(없으면 기본값)

| 항목 | 기본 | 뜻 |
|---|---|---|
| `PALETTE` | 배경색 하나, accent 하나 | 엔진 테마 색 |
| `TONE`, `STYLE` | clay diorama | 화풍(prompts.md 2절) |
| `CAMERA_FEEL` | CLIP_MODE 를 따름. dive 면 "장면마다 바깥에서 들어감"(장면별 MOVE, b 는 나가기 없음, c 는 있음), chain 과 holdFlight 면 잔잔한 전진 활공(fly-through, walkthrough, locked-iso 중 고름) | 카메라 움직임 |
| `STILLS_SOURCE` | gpt-image-2 | 코히전 강화가 필요하면 FLUX 옵트인 |
| `STEP_NAV` | yes | 장면 단위 이동(`step-nav.js`). 멈춤 자리는 장면마다 시작점(dive 첫 프레임, 나가기는 다음 장면으로 잇는 구간), 마지막 장면 끝, 본문 시작. 휠 1칸과 방향키(위아래, 좌우) 1번은 다음 멈춤 자리까지 절반, 2번이면 한 장면. 장면 안 버튼이나 링크에 포커스가 있으면 좌우 키는 그 요소에 맡기고 장면을 옮기지 않는다(장면 점과 상단 메뉴는 예외로 좌우 키로 옮긴다). PageUp/PageDown, Space, 스와이프는 한 장면, Home 은 첫 장면 시작, End 는 마지막 장면 끝으로 애니메이션 없이 바로 가고, 장면 점(클릭, 또는 점에 포커스를 두고 Enter 나 Space)도 그 장면 시작점으로 바로 간다(포스터 디코드 뒤, 문구도 바로). 포스터 디코드를 기다리는 시간이 150ms(`loadingDelayMs`)를 넘으면 화면 가운데에 작은 불러오는 중 표시(`loadingLabel`, 화면 읽기 프로그램에 알림, 포커스와 입력은 막지 않음, 움직임 줄이기에서는 돌지 않음)를 보이고 이동하면 바로 숨긴다. 애니메이션 이동의 대기(최대 300ms)에도 같은 규칙이다. 멈춤 자리나 절반 지점이 아닌 곳에 멈추면 잠시 뒤 가까운 장면 시작점으로 붙는다. 멈춘 자리에서는 그 장면 문구를 보인다. 스크롤 동작을 가로채므로 원하지 않으면 매니페스트 `"stepNav": false` 로 끈다 |
| `PANEL` | 없음 | `glass` 면 흐린 유리 문구 패널(`panel-glass.css`) |

---

## Step 2 - 계획과 비용 승인 (무료, 필수, 유료 호출 차단선)

유료 생성 **이전에** 계획 전체와 총액을 보여 주고 명시적 승인을 받는다.

- 계획: 장면 목록, 장면별 프롬프트(스타일 서문 + subject), 모델, 생성 횟수(변형 수, 클립 수), 예상 비용.
- two-image 커넥터를 검토 중이면 여기서 무료 probe 로 지원 여부만 확인해 추정에 반영한다.

```js
import { estimateCost, detectTwoImageSupport } from './references/azure-adapter.mjs';
const twoImage = wantConnectors && await detectTwoImageSupport({ endpoint, key }); // 무료 GET probe
const cost = CLIP_MODE === 'holdFlight'
  ? estimateCost({ nScenes, mode: 'holdFlight', flightSeconds: 5 })   // 비행 클립 길이(초)
  : CLIP_MODE === 'dive'
    ? estimateCost({ nScenes, mode: 'dive', diveSeconds: 8, exitSeconds: 4, exit })   // 6장면: 나가기 있음 $6.8, 없음 $4.8
    : estimateCost({ nScenes, seconds, twoImage });
```

- dive 는 장면마다 8초(dive, 마지막 장면은 finale)와, 나가기를 쓰면(c) 장면 사이마다 4초다. 기본 b 는 나가기 없음이라 승인 추정도 나가기 없음 기준이다. 첫 쌍 게이트는 b 면 장면 1 의 dive 8초(약 $0.8)만, c 면 dive 8초와 나가기 4초(약 $1.2)를 만들고, 둘 다 고른 모드의 추정 안에 들어간다. b 의 게이트에서 c 로 바꾸려면 게이트 결과의 `switchToExitUsd`(나가기 전부의 추가 비용, 6장면 $2.0)를 알리고 승인받은 뒤 `exit: true` 로 다시 부른다.
- 6장면 기준 Sora 추정: b(dive 나가기 없음) $4.8, c(나가기 있음) $6.8, a(chain 4초) $2.4. 참고 실측: sora-2(2025-12-08) 시험에서 나가기를 쓰면 원본 이음매 SSIM 이 0.43~0.60 에서 0.59~0.81 로 올랐지만, 화면으로 본 자연스러움은 사용자가 b 를 골랐다.
- Sora 로 도는 실행이면 Step 0 프로브의 퇴역일(`dep.retiresAt`, `dep.daysLeft`)을 함께 보인다. 그날 뒤로 Sora 실행은 `retired` 로 멈춘다. 날짜는 프로브 값만 쓴다.

- 사용자에게 `cost.images` / `cost.videos` / `cost.usd` 와 BUDGET 대비를 보여준다.
- `cost.videos` 는 **Sora 단가($0.10/초) 기준**이다.
  WAN 단가와 계정별 무료 할당량은 API 로 조회할 수 없다(Model Studio 에 할당량 조회 API 가 문서화돼 있지 않음).
  그러니 "WAN 이 먼저 쓰이고, 실제 WAN 비용은 Model Studio 콘솔에서 확인, 쓸 수 있는 WAN 키가 없으면(소진, 2분 넘는 쿨다운, 시도 한도) 이 Sora 추정이 적용된다" 고 그대로 알린다.
- `holdFlight` 는 장면 사이 비행 클립만 과금한다(기본 5초 x 장면 수-1). 정지 클립은 스틸을 인코딩해 무료다.
- WAN 클립 길이는 정수 2~30초(기본 5초), Sora 는 4, 8, 12초뿐이다. 폴백되면 길이가 가장 가까운 Sora 값으로 바뀐다(5초에서 4초).
- **명시적 승인이 없으면 여기서 멈춘다.**
- BUDGET 을 초과하면 씬 수, `seconds`, 품질을 줄이는 선택지를 제시하고 다시 추정한다.
- 승인된 예산은 이후 단계의 상한이다. 재생성으로 넘게 되면 그때 다시 승인을 받는다.

---

## Step 3 - 스틸과 검토 (유료, 승인 이후에만)

기본은 `AZURE_GPT_IMAGE_DEPLOYMENT` 배포(`generateImage`). gpt-image-2 계열은 16의 배수 크기(예: `720x1280`)를 그대로 받는다.
씬마다 `references/prompts.md` 의 스타일 서문 + 씬 subject 로 프롬프트를 만들되, **스타일 서문은 모든 씬에 글자 그대로 동일**하게 넣어 코히전을 만든다.

```js
import { generateImage, generateImageFlux, probeDims } from './references/azure-adapter.mjs';
const png = await generateImage({ endpoint, key, deployment, prompt, size: ORIENTATION, quality });
```

- **429 처리** - 낮은 티어(S0) 이미지 배포는 연속 호출에 `429 RateLimitReached` 를 낸다.
  `generateImage` 는 서버의 `Retry-After` 만큼 기다렸다가 같은 경로로 다시 시도한다(기본 3회, `retry429`). 그래도 실패하면 씬 사이에 간격을 두고 다시 부른다.
- **변형(권장)** - 씬마다 테이크를 2개 만들면 사용자가 비교해 고를 수 있다. 스틸 비용이 대략 씬당 2배이니 Step 2 추정에 미리 넣는다.
- **FLUX 옵트인** - 씬 간 톤, 질감 일관성을 더 원하면 `generateImageFlux({ width, height })`(ORIENTATION 을 나눠 전달).
  `endpoint` 는 `AZURE_IMAGE_SERVICES_ENDPOINT`, `key` 는 `AZURE_IMAGE_SERVICES_API_KEY` 이고 이 줄이 없으면 `AZURE_IMAGE_API_KEY` 다.
  FLUX 크리덴셜을 요청했는데 미수집이면 조용히 실패하지 말고 `gpt-image-2` 로 **정직하게 폴백**한다("FLUX 미수집, gpt-image-2 로 진행").
- **N3 주의(씨앗 스틸 크기)** - `generateImage` 의 classic 폴백이 뜨면 반환 크기가 `1024x1536`(2:3)라 `720x1280` 이 아니다.
  체인 씨앗이 되는 스틸은 `probeDims` 로 확인해 ORIENTATION 과 다르면 영상 전에 리사이즈(ffmpeg `scale`)하거나 재생성한다.

**검토 페이지**(스틸 단계). 프로젝트 dir 에 `curate-input.json` 을 적는다. 테이크마다 만든 조건을 함께 적는다.

```json
{ "title": "Acme", "stage": "stills", "budgetUsd": 12, "spentUsd": 0.28,
  "scenes": [
    { "id": "s1", "label": "문제 제기", "takes": [
      { "file": "stills/s1-t1.png", "take": 1, "prompt": "…", "negativePrompt": "…", "model": "gpt-image-2",
        "size": "1280x720", "createdAt": "2026-10-10T09:00:00Z", "costUsd": 0.02 } ] } ] }
```

```bash
node references/curate.mjs <projectDir>                # CURATE http://localhost:<port>/ 를 내고 바로 끝남. 서버는 따로 돎, 상태 <projectDir>/curate.server.json
node references/curate.mjs --status <projectDir>       # 답을 받은 턴에: 지금까지의 판정(모두 승인, 일부, 판정 없음)
node references/curate.mjs --approve-all <projectDir>  # 사용자가 대화로 "모두 승인" 이라고 했을 때만
node references/curate.mjs --stop <projectDir>         # 끝나면 종료
```

- 페이지를 띄운 뒤에는 주소를 알리고 판정을 청하며 턴을 끝낸다. 기다리는 명령은 돌리지 않는다. 서버는 마지막 요청 뒤 12시간에 스스로 꺼진다(`--minutes <분>` 으로 바꿈). 꺼졌으면 같은 명령으로 다시 띄운다. 저장한 판정은 남는다.
- Codex 는 페이지를 띄우는 명령을 처음부터 승인 요청(`sandbox_permissions: "require_escalated"`)으로 돌린다. 샌드박스 안에서는 포트가 막히거나 서버가 명령과 함께 꺼진다.

- 페이지는 산출물마다 카드 하나다. 미리보기, 장면과 테이크 번호, 프롬프트 전문, 제외 프롬프트, 모델, 크기, 생성 시각, 비용, 파일 경로, sha256 이 함께 보인다. 같은 장면의 테이크는 가로로 나란히 놓인다.
- 맨 위에 단계 이름, 승인된 장면 수와 전체 수, 누적 비용과 승인 예산이 보인다.
- 사용자는 페이지에서 테이크를 골라 승인하거나, 재생성 메모를 쓰거나, 테이크를 탈락시킨 뒤 "판정 저장" 을 누른다. 결과는 `decisions.json` 의 `stills` 에 남는다.
- 판정을 대화로 받으면 장면 번호와 테이크 번호로 기록한다. `--approve-all` 은 고르지 않은 테이크가 여럿인 장면이나 재생성 요청이 남은 장면이 있으면 아무것도 적지 않고 그 장면을 낸다.

  ```bash
  node references/curate.mjs --record <projectDir> --scene 2 --verdict approve --take 1
  node references/curate.mjs --record <projectDir> --scene 3 --verdict regenerate --note "글자가 깨짐"
  node references/curate.mjs --record <projectDir> --scene 3 --verdict reject --take 2
  ```

- `regenerate` 인 장면만 다시 만든다. 메모를 스타일 서문 뒤 subject 에 반영하고, 새 테이크를 `curate-input.json` 에 더한다. 그 장면은 `--record --scene <n> --verdict pending` 으로 판정을 되돌린 뒤 페이지를 다시 보여 준다(되돌리지 않으면 예전 메모가 남아 다시 재생성으로 저장될 수 있다).
- 탈락한 테이크는 지우지 않고 날짜 폴더로 옮긴다: `node references/curate.mjs --archive <projectDir>`(`rejected-YYYYMMDD/`).
- **모든 장면이 `approve` 일 때만** Step 4 로 간다. 각 장면의 영상 씨앗은 그 장면의 `chosen` 이다. 승인되지 않은 테이크에는 영상비를 쓰지 않는다.

---

## Step 4 - 영상과 클립 검토 (유료)

모드는 Step 1 의 CLIP_MODE 다. 어느 모드든 모든 leg 는 `generateClip` 한 함수로 만든다. provider 순서(`VIDEO_PROVIDER_ORDER`, 기본 `wan,sora`)와 키 풀은 이 함수가 처리한다.

### 4A. chain (선택 a)

연속성은 **forward-chaining** 으로 만든다. 직전 클립의 **실제 마지막 프레임을 톤 변형 없이 그대로** 다음 클립의 첫 프레임으로 넣는다.
(시드 프레임에 histeq 톤 정합을 걸면 시작 톤이 바뀌어 연속성이 **오히려 나빠진다**. e2e 실측 raw-시드 SSIM ~0.59 대 histeq-시드 0.46.)
톤 정합은 하지 않는다. sora-2 실측 10곳에서 시드와 새 클립 첫 프레임의 채널 평균 차이가 최대 2.6/255 라 고칠 톤이 없었고, 보정은 재인코딩 손실만 남겼다. WAN 은 재지 않았다.
이음매 디졸브는 엔진의 `crossfade`(매니페스트 `crossfade`, 기본 0.12 vh)가 하고, dive 모드의 배경 이음매는 `landOnStill` 이 한다(4C).

```js
import { extractLastFrame, extractFirstFrame } from './references/azure-adapter.mjs';
import { generateClip, poolSummary } from './references/video-pool.mjs';
const log = (e) => console.log(JSON.stringify(e));   // submit / fail / wait / fallback / done 이벤트 (키 없음)

// Leg 0 - 씬 1 스틸에서 dive-in
let r = await generateClip({ creds, prompt: leg0, size: ORIENTATION, seconds, firstFramePng: scene1Still, onEvent: log });
fs.writeFileSync('dive-1.mp4', r.mp4);              // r.provider = 'wan' | 'sora', r.label = 'WAN_2' 등

// Leg i (i >= 1) - 직전 클립의 RAW 마지막 프레임을 그대로 다음 첫 프레임으로 (톤 변형 금지)
await extractLastFrame('dive-i.mp4', 'last-i.png');
r = await generateClip({ creds, prompt: legi, size: ORIENTATION, seconds, firstFramePng: fs.readFileSync('last-i.png'), onEvent: log });
```

- 각 leg 렌더 직후, 다음 leg 전에 마지막 프레임을 확인한다. 잔잔한 전진 활공 컷이 아니면 그 leg 를 재생성한다(나쁜 핸드오프 프레임이 뒤 leg 를 오염시킨다).
- 포스터: 씬 1 = 씬 1 스틸, 씬 i>=2 = `extractFirstFrame(clip_i)`(로딩 시 플래시 없음).
- `intro.json` 의 `connectors` 를 전부 `null` 로 두면 엔진이 인접 dive 를 직접 crossfade 한다.

### 4B. holdFlight (선택, 이 스킬에서 미검증)

장면마다 짧은 정지 클립을 두고, 장면 사이를 비행 클립으로 잇는다. 비행 클립은 첫 프레임과 끝 프레임을 모두 지정해, 앞뒤 장면과 프레임이 맞는다.
다른 프로젝트의 운영 사례에서 온 구성이다. 이 스킬의 WAN 첫, 끝 프레임 경로는 유료 스모크로 아직 확인하지 않았다. 사용자에게 그 사실을 알리고, 첫 비행 클립을 검토 페이지에서 먼저 확인받은 뒤 나머지를 만든다.

```js
import { stillToClip } from './references/azure-adapter.mjs';
import { generateClip } from './references/video-pool.mjs';
// 정지 클립: 승인된 스틸을 1초 영상으로 (무료, 모든 프레임이 그 스틸)
await stillToClip(`stills/${id}.png`, `clips/hold-${i}.mp4`, { size: ORIENTATION });
// 비행 클립: 앞 장면 스틸에서 뒤 장면 스틸로. Sora 는 끝 프레임을 받지 못하므로 WAN 만 쓴다.
const r = await generateClip({ creds, prompt: flight, size: ORIENTATION, seconds: 5, order: ['wan'],
  firstFramePng: fs.readFileSync(stillA), lastFramePng: fs.readFileSync(stillB), onEvent: log });
```

- 쓸 수 있는 WAN 키가 없으면 비행 클립을 만들지 않고 멈춘다. Sora 로 넘기면 끝 프레임이 무시돼 다음 장면과 이어지지 않는다. chain 모드로 바꿀지 사용자에게 묻는다.
- `intro.json`: `sections[i].clip` 은 정지 클립, `connectors[i]` 는 비행 클립이다. 권장 간격은 `diveScroll: 0.6`, `connScroll: 1.4` 다.
- 비행 프롬프트는 `references/prompts.md` 5절을 쓴다.

### 4C. dive (기본 b 는 나가기 없음, c 는 나가기 있음)

장면마다 그 장면의 승인 스틸에서 시작한다. 장면 정체성은 첫 프레임이 지키고, 장면 사이 이음매는 무료 후처리가 맞춘다.
sora-2(2025-12-08) 유료 실측(장면 한 세트)에서 dive 는 장면마다 섬 바깥에서 들어가 목표 근처에 닿았다. 한계도 함께 알린다.
- arc 회전은 지시 순응이 낮다(눈 1/3). 회전은 첫 쌍 게이트의 눈 검토로 판정한다.
- finale 끝이 결론 스틸과 맞는 것은 `landOnStill` 착지 덕이다(역재생만 SSIM 0.91, 착지 뒤 0.985).
- WAN 으로 도는 dive(`VIDEO_PROVIDER_ORDER` 에서 WAN 이 먼저이고 WAN 항목이 있을 때)는 미측정이다.

| 순서 | 클립 | 첫 프레임 | 길이 | 후처리 | 매니페스트 자리 |
|---|---|---|---|---|---|
| 장면 i(마지막 제외) | dive_i | 장면 i 스틸 | 8초 | `zoomBoost`(선택, 장면의 `zoom`). 나가기가 없고 배경 이음매가 켜졌으면 끝 0.6초 배경 판 착지 | `sections[i].clip` |
| 장면 i 와 i+1 사이(선택) | exit_i | dive_i 마지막 프레임 | 4초 | 배경 이음매가 켜졌으면 끝 0.6초 배경 판 착지 | `connectors[i]`, 포스터는 `connectorStills[i]`(그 클립 첫 프레임) |
| 마지막 장면 | finale | 결론 스틸 | 8초 | `reverseClip`, 끝 0.4초 결론 스틸 착지 | `sections[n-1].clip`, 포스터는 finale 첫 프레임 |

- **배경 이음매 판정과 판 색(무료, 이음매마다, 한 프레임)** - 모든 클립을 만든 뒤 이음매 다음 클립의 **실제 첫 프레임**으로 정한다. 그 프레임의 가장자리 4% 띠에서 가장 흔한 색(작은 색 칸으로 묶음) 근처(채널마다 `bgTolerance`, 기본 12 안)의 비율이 `bgShare`(기본 0.85) 이상이면 켜고, 그 근처 픽셀의 평균색으로 판을 만든다(`seam`, `plate` 이벤트). 가장자리에 닿은 지붕이나 연기 같은 작은 물체는 판정을 깨지 않는다. 꺼진 이음매는 엔진 디졸브만 쓰고, 그 사실과 잰 비율, 문턱(`seam`, `note` 이벤트의 `share`, `threshold`)을 Step 4 에서 알린다. 실제 프레임으로 보정이 필요하면 `bgShare`, `bgTolerance` 를 인자로 바꾼다. sora-2 실측 다섯 이음매 가운데 넷이 켜졌다(꺼진 하나는 비율 0.81).
- **첫 쌍 게이트의 판** - 다음 클립이 아직 없으므로 다음 장면 스틸로 같은 판정을 한다(다음 dive 는 그 스틸에서 시작한다).
- **시드 순서** - exit 시드는 dive 의 원본 마지막 프레임이다. `zoomBoost` 를 썼으면 보이는 프레임이 바뀌므로 줌한 클립에서 뽑는다. 판 착지는 시드를 뽑은 뒤에 한다.
- **스틸 크기** - 스틸이 ORIENTATION 과 다르면(classic 폴백 1024x1536) `resizePng` 로 맞춘 뒤 넣는다(`resize` 이벤트).
- **첫 쌍 게이트** - 장면 1 만 먼저 만든다. b(나가기 없음)면 dive 하나만 만들어 판에 착지한 판(`withoutExit`)과 `motion`(roll 근사, 줌), c 로 바꿀 때의 추가 비용 `switchToExitUsd` 를 보인다(`withExit` 는 null). c(나가기 있음)면 나가기도 만들어 나가기 없는 판과 있는 판(dive + 판에 착지하는 나가기)을 검토 페이지에 나란히 올리고 `diveExitSsim`, `exitEnd` 를 함께 보인다. `exitEnd.reached` 가 거짓이면(나가기 끝이 배경에 닿지 않음) 그 사실과 잰 비율(`exitEnd.share`, 문턱 `exitEnd.threshold`)을 보이고 나가기를 다시 만들지 묻는다. arc 를 골랐으면 회전을 눈으로 확인한다. 사람이 MOVE, 나가기 사용, 길이를 정한 뒤 나머지를 만든다. 게이트에서 만든 클립(`*.raw.mp4`)은 만든 입력(프롬프트, 시드, 길이, 크기, MOVE, provider 순서)이 같을 때만 다시 쓰므로 두 번 과금하지 않는다(입력 기록은 옆의 `*.raw.json`). 게이트에서 MOVE 나 길이를 바꾸면 그 leg 는 새로 만들어지고 `stale` 이벤트가 바뀐 항목을 알린다. 같은 입력으로 다시 만들려면(예: 나가기 재생성) 그 `*.raw.mp4` 를 지우거나 `reuse: false` 를 준다. 기록 없는 `*.raw.mp4` 는 맞는지 알 수 없어 `kind: 'reuse_unknown'` 으로 멈춘다(과금 없음).

```js
import { runDiveLegs } from './references/dive-mode.mjs';
const promptFor = (leg, section) => buildPrompt(leg.kind, leg.move, section);   // prompts.md 8절의 dive, exit, finale
const gate = await runDiveLegs({ projectDir, manifest, size: ORIENTATION, creds, promptFor, only: 'first', exit: 고른_값, onEvent: log });   // b: exit false(기본), c: exit true
// gate.withoutExit(c 면 gate.withExit 도)를 검토 페이지에 올리고 판정을 받는다. b 에서 c 로 바꾸려면 gate.switchToExitUsd 를 먼저 승인받는다
const done = await runDiveLegs({ projectDir, manifest, size: ORIENTATION, creds, promptFor, exit: 사람이_고른_값, onEvent: log });
// done.file = <projectDir>/intro.json (sections[i].clip, connectors, connectorStills, finale 포스터)
// 클립을 만드는 동안 intro.json 의 장면 구성이 바뀌었으면 done.file 은 옆의 intro.clips-<시각>.json 이다(note 이벤트로 알림). 그때 intro.json 에는 클립이 없다
```

- 멈추는 경우는 4A 와 같다(아래 표). `runDiveLegs` 는 `generateClip` 의 오류를 그대로 던진다. 이미 만든 leg 는 `clips/<이름>.raw.mp4` 로 남으니 원인을 고친 뒤 다시 부르면 남은 leg 만 만든다.

### 클립 공통

- **클립 검토**: `curate-input.json` 을 `"stage": "clips"` 로 다시 쓴다. 테이크마다 클립 파일, 프롬프트, 모델, 길이(`seconds`), 비행이면 `firstFrame`, `lastFrame`, 비용을 적고 같은 검토 페이지로 판정받는다(클립은 무음 반복 재생된다). 재생성은 지적받은 클립만 한다.
- **키 풀 동작** - WAN 키는 가장 오래전에 쓴 것부터 고른다. 할당량 소진(`AllocationQuota.*`, `Arrearage`, `BudgetLimitExceeded` 등)과 모델 권한 없음(`*AccessDenied`)은 그 키를 24시간 쉬게 하고 다음 키로 다시 제출한다.
  요청 속도 429(`Throttling.RateQuota` 등)는 `Retry-After` 만큼 그 키만 쉬게 할 뿐 퇴출하지 않는다. `Throttling.AllocationQuota` 만 연속 3회면 1시간 쉬게 한다. `InvalidApiKey` 키는 키를 바꿀 때까지 제외한다. 코드 없는 401 은 403 처럼 24시간(`WAN_EXHAUSTED_TTL_HOURS`) 쉬게 한다. 게이트웨이나 일시 오류의 401 하나로 쓸 수 있는 키를 영구히 빼지 않기 위해서다.
  상태는 `~/.config/banker/3d-intro/video-pool-state.json` 에 지문(엔드포인트, 키, 모델)으로만 남는다.
- **같은 leg 를 두 번 과금하지 않는다** - 다른 키로 다시 제출하는 것은 첫 제출이 과금되지 않았다고 볼 때뿐이다(서버가 거절, 요청을 보내기 전 연결 실패, task 가 키 할당량이나 알려진 일시 오류로 FAILED/CANCELED). FAILED/CANCELED task 가 과금되지 않는다는 것은 전제이고 공식 문서에서 확인하지 못했다. 그 전제가 틀리면 한 leg 가 최대 (키 수 x 4 + 2)번 제출된다.
- **폴백(chain 모드)** - 쓸 수 있는 WAN 키가 없으면 그 leg 부터 Sora 로 만든다. 체인 도중에 provider 가 바뀌면 화풍이 달라질 수 있으니 leg 마다 `r.provider` 를 기록하고 바뀐 지점을 알린다.
- **멈추는 경우(재제출, 폴백 안 함)** - 아래 오류에서 같은 leg 를 `generateClip` 으로 다시 부르지 않는다.

  | 오류 | 뜻 | 다음 행동 |
  |---|---|---|
  | `ContentRejectedError` | 검열(`DataInspectionFailed` 등) | 프롬프트나 프레임을 고쳐 다시 부름 |
  | `kind: 'invalid_request'` | 요청 형식 오류, `ModelNotFound`, 모든 WAN 항목의 형식 오류, Sora 크레덴셜 없이 Sora resume, env 프록시가 키를 막는 http endpoint(`EPROXYKEY`), Sora 제출 404(배포명이 틀렸거나 퇴역 뒤 배포가 지워짐. 기록은 남기지 않음) | 설정을 고침(task 는 생기지 않음. resume 이면 고친 뒤 다시 resume) |
  | `kind: 'timeout'` / `'download'` | task 는 있음(과금됐을 수 있음) | `resumeClip({ creds, provider: err.provider, label: err.label, taskId: err.taskId, seconds: err.seconds })` |
  | `kind: 'submit_unknown'` / `'task_lost'` / `'no_video'` / `'failed'` | 결과를 알 수 없음 | Model Studio 콘솔(또는 Azure)에서 task 를 확인한 뒤 사용자와 정함. `task_lost` 인데 콘솔에 task 가 있으면 `resumeClip` 으로 마저 받음(새 제출 없음) |
  | `kind: 'unreachable'` | Sora 연결 거부(아무것도 보내지 않음) | 네트워크를 확인한 뒤 다시 부름 |
  | `kind: 'retired'` | Sora 배포가 410 으로 답함(제출 410 은 바로, 폴링과 내려받기 410 은 무료 배포 확인이 퇴역이라고 할 때만). 그 배포는 24시간 기록되고, 그동안 Sora 에 보내지 않음. WAN 키가 있으면 다음 leg 는 WAN 으로 감. 폴링이나 내려받기에서 났으면 job 이 과금됐을 수 있음(`err.taskId`) | 유료 생성을 멈추고 사용자에게 알림. WAN 키를 넣거나 새 Sora 모델을 배포한 뒤 `resetPoolState({ labels: ['AZURE_SORA'] })` 로 기록을 지움 |
  | `kind: 'rate'` | Sora 가 다섯 번 제출 모두 429 로 거절함, 또는 다음 기다림이 `maxRateWaitMs`(기본 120초)보다 김(서버의 `Retry-After`, 없으면 30초부터 두 배로 늘린 값. 만든 job 없음, 과금 없음) | 잠시(`err.retryAfterMs` 가 있으면 그만큼) 기다린 뒤 다시 부름 |
  | `kind` 가 없는 오류 | 예상하지 못한 실패 | 원인을 확인하기 전에는 다시 부르지 않음 |

- 클립 해상도는 WAN 과 Sora 가 조금 다를 수 있다. `concatClips` 와 엔진이 크기를 맞춘다.

---

## Step 5 - 조립과 미리보기 (무료)

씬, 커넥터, 테마를 `intro.json` 매니페스트로 적고(`assemble.mjs` 헤더에 형식), 조립한 뒤 서빙한다.
카피(`eyebrow`, `title`, `body`, `tags`)와 `theme`, 그리고 선택 항목을 채운다.
dive 모드의 `done.file` 이 `intro.clips-<시각>.json` 이면 클립은 그 파일에만 있으니 `intro.json` 을 그대로 조립하지 않는다. 사용자에게 알리고, 어느 장면 구성을 쓸지 정해 두 파일을 `intro.json` 하나로 합친 뒤 조립한다.
클립을 만든 장면 구성을 그대로 쓰기로 했으면 합치지 않고 `assemble.mjs` 에 `--manifest <done.file>` 을, 아래의 `seamReport` 에 `seamReport(projectDir, { manifest: '<파일 이름>' })` 을 주어도 된다.

| 매니페스트 항목 | 쓰임 |
|---|---|
| `lang` | `<html lang>` |
| `panel: "glass"` | 흐린 유리 문구 패널(흰 글자). 알파는 조립이 정한다: 패널 글자색과 accent 로 만든 라벨색이 흰 픽셀 위에서도 대비 4.5 를 넘는 최소값(accent 가 없으면 0.64). 조립이 그 값을 알린다 |
| `panelAlpha: 0.7` | 사람이 정한 유리 패널 알파(0~1). 계산값보다 이긴다. Step 6 의 대비 실패 줄은 그 줄에 필요한 최소 알파(`needs --intro-panel-alpha >= …`)를 함께 알린다 |
| `stepNav: { "end": "#main" }` | 장면 단위 이동(기본 켬, `false` 면 끔). `end` 는 기존 사이트의 본문 시작(단독 페이지면 생략). 나머지 옵션은 `step-nav.js` 머리말 |
| `connectorStills: ["clips/exit-1-first.png", ...]` | 커넥터마다 포스터로 쓸 그 클립의 실제 첫 프레임(dive 모드의 나가기, `runDiveLegs` 가 채움). 없으면 엔진이 다음 장면 스틸을 포스터로 둔다 |

```bash
node references/assemble.mjs <projectDir>                    # <projectDir>/site 에 페이지를 만들고 styleHash 를 알린다
node references/serve.mjs <projectDir>/site                  # PREVIEW http://localhost:<port>/ 를 내고 바로 끝남. 서버는 따로 돎
node references/serve.mjs --stop <projectDir>/site           # 끝나면 종료
```

- 사용자가 볼 때는 주소를 알리고 턴을 끝낸다. 기다리는 명령은 돌리지 않는다. 서버는 마지막 요청 뒤 12시간에 스스로 꺼진다(`--minutes <분>` 으로 바꿈). 꺼졌으면 같은 명령으로 다시 띄운다. Codex 는 처음부터 승인 요청으로 띄운다(Step 3 의 검토 페이지와 같음).
- 사이트에 CSP 가 있으면 처음부터 `--csp "<운영 정책>"`(정책을 모르면 `--csp strict`)을 붙여 띄운다. 같은 폴더에 설정이 다른 서버가 떠 있으면 시작이 실패한다(exit 1). 그때는 `--stop` 뒤 다시 띄운다. 같은 설정이면 떠 있는 서버의 주소만 알려 준다.

- 페이지에는 인라인 script, style 이 없다. 설정은 `intro.js`, 테마는 `theme.css`, 엔진 CSS 는 `scrub-engine.css` 다. 엔진은 포스터를 늦게 불러오므로(`loading=lazy`) 조립이 처음 세 구간의 포스터를 `<link rel="preload" as="image">` 로 미리 받는다. 엔진은 포스터를 비동기로 디코드해, 점프(앵커, 움직임 줄이기의 장면 점, 스크롤 막대)로 새로 보이게 된 장면이 0.1~0.35초 빈 배경으로 보였다. 그래서 `intro.js` 가 모든 포스터를 적재 때와 스크롤이 멈춘 뒤 미리 디코드하고, 장면 단위 이동(`step-nav.js`)은 이동 전에 포스터 디코드를 기다린다(최대 `decodeCapMs` 300ms).
  엔진은 여전히 `<style>` 하나를 주입하려 한다. CSP 가 있는 사이트는 조립이 알려 준 `styleHash` 를 `style-src` 에 더하면 콘솔 오류가 남지 않는다(더하지 않아도 같은 규칙이 `scrub-engine.css` 로 적용된다).
- 엔진은 클립을 `fetch` 로 받아 `blob:` 으로 재생한다. CSP 에 `connect-src 'self'`(클립을 다른 출처에서 받으면 그 출처)와 `media-src 'self' blob:` 이 필요하다.
- `intro-fixes.css` 는 항상 붙는다. 클립이 준비되기 전 포스터에 엔진이 주는 확대와 이동을 끄는 규칙(클립이 나타날 때 화면이 튀지 않게), 클립이 나타난 뒤 0.15초 동안 포스터를 아래에 두는 규칙(클립 프레임이 그려지기 전의 빈 프레임 방지), 엔진의 인라인 transform 이 덮는 패널 세로 가운데 맞춤(`translate`), 860px 이하에서 장면 점과 겹치지 않는 오른쪽 여백과 아래 안내 위로 올린 문구, 높이 500px 이하 가로 화면의 두 단 배치, 어두운 테마에서도 읽히는 주 버튼과 상단 CTA 글자, 고정 헤더를 깨는 `overflow-x: hidden` 대신 `clip` 을 담는다.
- 기존 사이트에 붙이는 미리보기는 반드시 운영과 같은 CSP 헤더로 서빙한다. 일반 정적 서버에서는 CSP 오류가 보이지 않는다.
- 상태 파일은 `serve.mjs` 가 서빙 폴더 밖(`<site>.server.json`)에, `curate.mjs` 가 프로젝트 폴더(`curate.server.json`)에 둔다. 검토 서버는 입력에 적힌 테이크와 프레임 가운데 이미지와 영상만, 링크를 따라가도 프로젝트 안의 이미지나 영상일 때만 내준다. 그래서 이 파일과 `.env` 키 파일은 입력에 잘못 적혀도 내려가지 않는다. 읽을 수 없는 파일은 403 으로 답하고 서버는 계속 돈다. 두 서버 모두 Host 가 localhost 나 IP 주소가 아니면 거절한다(DNS 재바인딩 방지). 종료는 `--stop` 으로 한다. 상태 파일의 PID 가 1보다 큰 정수가 아니면 끄지 않는다. 명령줄 패턴으로 `pkill -f` 하지 않는다. 이미 떠 있는 서버를 같은 설정으로 다시 띄우면 그 주소만 알려 준다. CSP, 바인드 주소, 포트가 다르면 `--stop` 으로 먼저 끄라며 멈춘다(exit 1). 검토 페이지의 sha256 은 파일을 나눠 읽어 크기 제한이 없고, 서버를 띄울 때 미리 계산한다.
- 상태 파일의 PID 가 1보다 큰 정수가 아니거나 기록된 주소가 이 기기가 아니면 그 서버를 끄지 않는다(`--stop` 은 종료 1, 파일은 사람이 보도록 남긴다). 상태 파일은 남의 저장소 안에 있을 수 있기 때문이다.
- 검토 페이지는 테이크의 sha256 을 5초까지 기다린다. 그 안에 읽기가 끝나지 않은 테이크는 sha256 자리에 `읽는 중(새로 고치면 보임)` 이 보이고, 다음 화면에 그 값이 나온다. 방금 바뀐 파일(3초 안)은 화면마다 다시 읽는다.
- 같은 네트워크의 다른 PC 에서 볼 때만 `PREVIEW_HOST=0.0.0.0` 을 쓴다. 같은 네트워크에 미공개 산출물이 보인다는 경고가 나온다.
- 프로젝트 관례상 **claude.ai 아티팩트를 만들지 않는다** - 로컬 페이지를 포트로 서빙해 사용자가 브라우저로 확인한다.
- 사용자 검토를 받는다. 지적이 있으면 카피, 매니페스트, 해당 클립만 고치고 다시 조립한다.
- 이음매와 움직임을 무료로 잰다: `seamReport(projectDir)`(`clip-post.mjs`)가 `intro.json` 순서대로 이음매 SSIM 과 클립별 `cameraMotion`(roll 근사의 누적 회전각, 누적 줌)을 JSON 으로 준다. 평행 이동은 재지 않는다. 수치는 Step 8 보고에 그대로 쓴다.

---

## Step 6 - 독립 검증 (무료, 필수)

작성자와 다른 주체가 측정해 판정한다. Claude Code 는 쓰기 도구 없는 별도 에이전트, Codex 는 `spawn_agent` 를 `agent_type` 과 `model` 없이 띄운 검증자가 맡는다. 이 대화는 넘기지 않는다: Codex multi-agent v2 는 `fork_turns="none"`(기본값이 `all` 이라 꼭 줌), v1 은 `fork_context` 를 주지 않는다.
검증자는 맡기는 글에 없는 것을 모른다. 아래를 모두 넣는다.

- 이 스킬 폴더와 `<projectDir>` 의 절대 경로, 아래 명령, 먼저 `references/verify.md` 를 읽으라는 말
- 미리보기 주소(지원 언어마다), 지원하는 화면 크기, 사이트 헤더의 선택자
- 계획: 이야기 순서, 장면마다의 뜻과 문구, 톤, CLIP_MODE. dive 면 나가기가 있는지와 장면마다의 MOVE 도
- `seamReport` 가 낸 값. 작성자가 잰, 넘겨받은 값이라고 적는다
- Codex 면 측정 명령을 처음부터 승인 요청(`sandbox_permissions: "require_escalated"`)으로 돌리라는 말

```bash
node references/verify-intro.mjs http://localhost:<port>/ --out <projectDir>/verify.json [--header "<사이트 헤더 선택자>"]
```

- 화면 크기마다 새 브라우저 컨텍스트로 잰다(재빌드 뒤 재사용 컨텍스트는 예전 CSS 를 캐시에서 준다). 기본 화면은 1280x800, 1920x1080, 860x900, 390x844 터치, 375x667 터치, 844x390 터치(낮은 가로 화면)다. 터치 화면은 좁은 화면의 배치를 보는 것이고 휴대폰 재생 확인이 아니다. 다른 크기를 지원하면 `--viewports` 에 더한다. 지원 언어마다 그 언어 페이지 주소로 다시 돌린다.
- 장면마다 패널이 화면 안, 헤더 아래에 있는지, 안내, 건너뛰기, 버튼, 장면 점과 겹치지 않는지, 가로 넘침, 콘솔 오류, 글자 줄 단위 대비(CTA 버튼 글자 포함, 글자를 숨긴 채 가장 나쁜 배경 픽셀 기준, 4.5 이상)를 잰다. 상단 CTA 는 제 바탕색과의 대비를 잰다. 바탕이 단색이 아니면 잴 수 없어 실패로 남고, 검증자가 눈으로 보고 판정에 적는다. 두 번째 장면부터는 클립이 있는데 5초 안에 그려지지 않으면 실패다(첫 장면은 첫 이동 전까지 스틸, 움직임 줄이기는 클립 없음).
- 장면 단위 이동이면 입력도 잰다: 직전 장면에서 휠 1칸과 관성 1회(한 동작)가 한 장면만 가서 마지막 장면 시작에 멈추는지, 마지막 장면 끝에서 입력 방식별 본문 도착과 위 입력 복귀(휠과 방향키는 2번), 메인화면 버튼과 건너뛰기 링크. 움직임 줄이기 설정은 `--viewports 1280x800r` 로 따로 잰다.
- 이음매 탐침: `--seams` 를 더하면 첫 화면 크기에서 클립 사이 경계마다 앞뒤를 스크롤하며 잰다. 빈 화면(색과 관계없이 거의 한 색) 길이가 한도를 넘거나, 느린 망(`--slow-clips 4000`)에서 포스터가 클립과 크게 다르면 실패다. dive 모드면 반드시 돌린다. 도착할 때 클립이 이미 있던 경계는 포스터를 재지 못한다(`posterUnmeasured`, 통과로 세지 않음: 실패가 없어도 종료 코드 3). `--seam-reload` 를 더하면 경계마다 페이지를 새로 불러 모든 경계를 잰다.

  ```bash
  node references/verify-intro.mjs http://localhost:<port>/ --viewports 1280x800 --no-input --seams --slow-clips 4000 --seam-reload --out <projectDir>/verify-seams.json
  ```

- 기본은 Chromium 으로 잰다. Safari 와 Firefox 방문자가 있는 페이지는 `--browser webkit`, `--browser firefox` 로 한 번씩 더 잰다(기본 화면은 터치가 아닌 셋, 터치 화면을 주면 종료 2). 브라우저가 없으면 `npx playwright install webkit firefox` 로 받는다. Firefox 는 macOS 와 Windows 에서, WebKit 은 macOS 에서 잰다. macOS 의 WebKit 은 로그인한 화면이 있어야 뜬다(SSH 로만 붙으면 실행 시간 초과). Rocky 8 은 시스템 라이브러리가 낮아 둘 다 뜨지 않는다.

- 눈으로 볼 항목은 `references/verify.md` 에 있다(dive 는 회전, 배경 이음매, 결론 착지).
- 실패가 0 이고 검증자가 APPROVE 해야 Step 7 이나 완료 보고로 간다. 실패가 있으면 고친 뒤 같은 검증자로 다시 잰다.

---

## Step 7 - 통합과 배포 (요청 시에만)

사용자가 기존 사이트 통합이나 배포를 요청했을 때만 한다.

- 백업을 먼저 한다. 백업은 프로젝트의 `backup/` 아래에 둔다. `/tmp` 는 쓰지 않는다.
- `site/` 의 파일을 사이트의 정적 폴더로 옮긴다. `#world` 를 본문 위에 두고, `stepNav.end` 는 본문 시작 요소를 가리킨다.
- 사이트 CSP 에 `connect-src 'self'`, `media-src 'self' blob:`, `style-src` 의 `styleHash` 를 더한다. 인라인을 허용하지 않아도 된다. `scrub-engine.LICENSE.md`(엔진의 MIT 고지)도 함께 옮긴다.
- 배포 뒤 운영 주소에 `verify-intro.mjs` 를 다시 돌려 결과를 대조해 보고한다.

---

## Step 8 - 정리와 완료 보고

- 서버를 모두 끈다: `curate.mjs --stop <projectDir>`, `serve.mjs --stop <projectDir>/site`. 상태 파일이 남지 않았는지, 포트가 닫혔는지 확인한다.
- 검토 페이지 입력, 임시 캡처처럼 산출물이 아닌 파일은 사용자에게 목록을 보이고 지운다. `decisions.json` 과 탈락 폴더는 기록이라 남긴다.

보고 항목

- 산출물 경로(`site/index.html`)와 프리뷰 URL(포트, 이미 종료했으면 그 사실).
- 씬 수, CLIP_MODE, `seconds`, ORIENTATION, 사용 모델(이미지 배포명 / FLUX, 커넥터 경로).
- leg 별 영상 provider 와 키 라벨(`WAN_2`, `AZURE_SORA` 등), 폴백이 일어난 leg, 끝난 뒤의 `poolSummary`.
- **실제 소요 비용**(추정 대비, 승인 예산 대비).
- 독립 검증 결과(화면 크기별 실패 수, 판정).
- 이음매 품질은 경로에 따라 **정직하게** 쓴다. 과장하지 않는다. "near-seamless", "이음매 없음" 같은 표현은 쓰지 않고, 이 실행의 수치를 아래 실측 범위(sora-2 2025-12-08, 장면 한 세트)와 나란히 쓴다.
  - chain: 실측 원본 이음매 SSIM 0.63~0.95. 후반이 높았던 것은 같은 흐린 근접 화면이 이어졌기 때문이라, 수치와 함께 장면이 실제로 바뀌었는지 눈 검토 결과를 쓴다.
  - holdFlight: 비행 클립의 첫과 끝 프레임이 장면 스틸과 맞으면 이음매가 없다. 이 스킬에서는 미검증 경로이므로 실제로 확인한 결과만 쓴다.
  - dive: 배경 이음매가 켜진 곳은 판 착지로 맞춘다. 꺼진 곳(테두리가 한 색이 아님)은 엔진 디졸브다. `seamReport` 의 이음매 SSIM, 클립별 roll 근사와 줌, `--seams` 결과를 그대로 쓴다. 실측 범위: 빈 화면 0건, 원본 이음매 SSIM 나가기 없음 0.43~0.60, 나가기 있음 0.59~0.81, 판 착지 뒤 0.89, finale 착지 뒤 결론 스틸 SSIM 0.985. 움직임과 회전이 chain 보다 나아졌다는 말은 같은 스틸의 chain 대조군 수치가 있을 때만 한다.
  - 수용 기준은 조립, 서빙된 페이지의 실제 스크럽 경험이다.
- 재생성한 스틸이나 클립이 있으면 그 사유.

## 흔한 함정

- 엄격한 CSP: 엔진이 `<style>` 을 주입하고 클립을 `fetch` 해 `blob:` 으로 재생한다. 조립 결과와 `styleHash`, `connect-src 'self'`, `media-src 'self' blob:` 로 해결한다. 해시는 줄바꿈을 LF 로 맞춰 계산하므로 Windows 의 CRLF 체크아웃에서도 같다.
- 로컬 검증은 운영과 같은 CSP 헤더를 붙인 서버로 한다.
- 재빌드 뒤 브라우저 자동화는 새 컨텍스트로 한다.
- 엔진의 `html,body{overflow-x:hidden}` 이 고정 헤더를 깬다. `intro-fixes.css` 가 `clip` 으로 바꾼다.
- 위치 비교는 소수점이 어긋난다(81.3 대 81). 1px 여유를 둔다.
- 움직임 줄이기 설정에서는 엔진이 클립을 받지 않는다. 클립 재생 완료에 기대는 표시(메인화면 버튼 등)는 이때도 나타나야 한다.
- 엔진은 높이가 낮은 화면을 고려하지 않는다. 가로로 든 휴대폰에서는 문구가 헤더 아래로 들어가고 마지막 장면은 화면 위로 넘친다. 작은 세로 휴대폰(375x667)에서는 문구가 아래 안내와 겹친다. `intro-fixes.css` 가 860px 이하에서 문구를 아래 안내와 버튼 위로 올리고, 높이 500px 이하의 가로 화면에서는 문구를 두 단으로 나눈다(장면 번호는 숨김, 장면 점이 같은 정보). 그래도 문구가 길면(본문 한 줄이 375px 에 들어가는 36자 안팎을 넘거나 제목이 여러 줄) 가장 작은 화면에서 헤더 아래로 들어갈 수 있고, 측정이 실패로 알린다.
- 엔진의 주 버튼과 상단 CTA 는 글자가 흰색이고 배경이 테마의 글자색이다. 어두운 테마에서는 흰 글자가 밝은 배경 위에 놓인다. `intro-fixes.css` 가 글자를 테마 배경색으로 바꾼다. 유리 패널 위의 보조(ghost) 버튼은 `panel-glass.css` 가 패널 글자색으로 칠한다.
