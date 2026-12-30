---
name: motion-graphic-make
description: "사용자가 모션 그래픽이나 hyperframes 라고 말한 때만 씀. 그 말 없이 영상을 만들어 달라고 하면 짧은 영상이어도 `video-gen` 을 씀. 내레이션 없는 10초 안팎의 모션 그래픽(키네틱 타이포, 차트, 로고, 지도 등)을 hyperframes 로 유료 API 없이 만듦. 계획 승인, 스냅숏과 렌더의 검토 페이지 판정, 독립 검증을 거치며 사이트 배치는 선택. 웹에 얹는 투명한 입체 그래픽은 `editable-motion-graphic`, 3차원 장면의 MP4 는 `codebase-video`, 바깥 AI 영상 서비스는 `video-build-guide` 로 넘김. 'motion-graphic-make'/'모션 그래픽 만들어줘'/'모션 그래픽 제작'/'motion graphics' 시 사용."
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/run.cjs" "${CLAUDE_PLUGIN_ROOT}/skills/motion-graphic-make/references/review-stop.mjs"'
          timeout: 20
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# motion-graphic-make - 무료 모션 그래픽 제작 (hyperframes 위임)

짧고(약 10초 내외, 최대 ~30초) 내레이션 없는 디자인 주도 모션 그래픽을 만든다.
이 스킬은 **얇은 래퍼(thin wrapper)** 다. 창작 규칙과 렌더링 로직을 소유하지 않고, hyperframes(Apache-2.0, HeyGen 오픈소스)의 `/hyperframes` 스킬과 CLI 에 맡긴다.
전제조건(Node>=22, ffmpeg) 설치는 `motion-graphic-setup` 스킬이 담당한다.
답변은 한글(기술 토큰 영문).

**먼저 부탁을 본다.** 사용자가 모션 그래픽이나 hyperframes 를 말하지 않고 영상을 부탁했으면, 확인이나 설치를 시작하기 전에 `video-gen` 을 열고 이 스킬은 끝낸다(Claude Code `Skill("banker:video-gen")`, Codex `$banker-video-gen`, 플러그인 설치면 `$banker:video-gen`). 사용자가 이 스킬을 이름으로 불렀거나 `video-gen` 의 목록에서 모션 그래픽을 골랐으면 여기서 계속한다.

## 쓰지 않을 때
| 원하는 것 | 쓸 스킬 |
|---|---|
| 모션 그래픽이라는 말 없이 부탁한 영상(소개, 짧은 영상 등). 설치 없이 바로 만드는 글, 차트, 숫자, 사진, 슬라이드의 MP4 | `video-gen` |
| 물건이나 사람이 나오는 3차원 장면의 MP4 | `codebase-video` |
| 웹 페이지에 얹는 투명한 입체 그래픽. 나중에 고칠 것 | `editable-motion-graphic` |
| 바깥 AI 영상 서비스에 넣을 글과, 받은 조각 합치기 | `video-build-guide` |

## 0. 전제조건: hyperframes (없으면 설치부터)
이 스킬은 hyperframes CLI 가 설치, 정상 동작해야 한다.
**진행 전 가용성을 먼저 확인**하고, 문제가 있으면 **설치부터 안내**한다(추정, 임의 재설치 금지):
- 확인: `npx hyperframes doctor`(오프라인에서는 전역 설치한 `hyperframes doctor`. 깔린 것이 없으면 `npx` 가 패키지를 받으려 해 네트워크가 없으면 약 70초 뒤 실패한다)
- 실패/미설치면 먼저 `motion-graphic-setup` 스킬로 설치(Claude Code: `/banker:setup` 에서 motion-graphic-setup / Codex: `banker-motion-graphic-setup`, 플러그인 설치면 `banker:motion-graphic-setup`). 설치, 검증 후 이 스킬을 이어서 진행한다.
- `/hyperframes` 스킬(Codex 는 `hyperframes`)이 이 세션에 있는지 본다. `doctor` 는 스킬을 보지 않는다. 없으면 `motion-graphic-setup` 3절로 설치한다. 오프라인이면 CLI 패키지 안의 `dist/skills/hyperframes/SKILL.md` 를 읽는다(0.8.216 에 들어 있음).
- Windows 는 스냅숏 전에 `hyperframes browser path` 의 끝이 `chrome-headless-shell.exe` 인지 본다. 아니면 `hyperframes browser ensure` 로 마련한다(`motion-graphic-setup` 3절). 없으면 `snapshot`, `check` 가 설치된 전체판 Chrome 을 띄우고, 전체판은 새 프로필마다 Windows 로그온 실패를 1건 남겨 쌓이면 계정이 잠길 수 있다(hyperframes 0.8.216 실측: 스냅숏 1회에 3건). `HYPERFRAMES_BROWSER_PATH` 로 전체판 Chrome 을 주지 않는다.
- 독립 검증에서 배치한 페이지를 잴 때는 Node 용 playwright 패키지와 Chromium 이 필요하다(`npm i -g playwright && npx playwright install chromium`). Linux 는 먼저 `setup-playwright` 3절의 라이브러리와 글꼴을 설치한다.

## hyperframes 란 (요약)
hyperframes 는 HTML/CSS + 시크(seek) 가능한 애니메이션(GSAP, CSS, Lottie, Three.js 등)을 결정론적 MP4/투명 오버레이 비디오로 렌더링하는 오픈소스 프레임워크다.
진입점은 `/hyperframes` 스킬이다. 컴포지션 규약과 작업 순서가 있고, 요청의 종류마다 읽을 문서(`references/`)를 가리킨다.
이 스킬이 다루는 대상은 짧고 내레이션 없는 디자인 주도 모션 그래픽 하나로 한정된다.
더 길거나 내레이션이 있는 영상은 이 스킬의 범위가 아니다. 사용자에게 알리고 `/hyperframes` 를 바로 쓴다.
0.8.216 에는 전용 워크플로 `/motion-graphics` 가 없다(내용이 `/hyperframes` 로 옮겨짐). 그것이 아직 있는 옛 판에서는 써도 된다. 판을 올린 뒤에 남은 사본은 쓰지 않는다(`skills update` 는 옛 스킬을 지우지 않음).

## 무료 폼 카테고리 (검색 불필요, 유료 API 없음)
사용자가 콘텐츠를 직접 제공하는 6개 카테고리다. 전부 무료로 동작한다. 카테고리 이름은 이 스킬의 분류이고 hyperframes 의 명령이 아니다.

| 카테고리 | 내용 | 읽을 문서(`/hyperframes` 스킬 폴더 기준, 0.8.216) |
|---|---|---|
| `kinetic-type` | 문구/제목의 모션 타이포그래피 | `references/film.md` 의 Short motion pieces |
| `stat` | 히어로 숫자 카운트업 + 링 | `references/types/data.md` |
| `charts` | 막대/선/원형/레이스 차트 | `references/types/data.md` |
| `logo-reveal` | 로고 스팅 / 브랜드 락업 | `references/motion.md`. 로고는 사용자가 준 파일을 씀 |
| `lower-thirds` | 이름/직함 바, 콜아웃, 소셜 오버레이 | `references/overlays.md` |
| `maps` | 지역 하이라이트, 지점 연결, 위치 줌 | `references/film.md` 의 Maps and real places(실제 지도 타일은 네트워크 필요) |

움직임은 `references/motion.md`, 규약은 `references/format.md` 를 함께 본다.
계정이나 키를 쓰는 기능은 부르지 않는다: `/media-use` 의 HeyGen, `snapshot --describe`(Gemini), `cloud`, `lambda`, `cloudrun` 렌더. 소재가 필요하면 사용자에게 받거나 계정이 필요 없는 도구를 쓴다.

## 이 스킬이 소유하는 것과 소유하지 않는 것
**GSAP 애니메이션과 HTML 컴포지션의 작성 규칙, ffmpeg 인코딩, headless Chrome 캡처는 이 스킬이 정하지 않는다.**
컴포지션은 이 세션이 `/hyperframes` 의 규약대로 쓰고, 검사와 캡처와 인코딩은 CLI(`lint`/`check`/`snapshot`/`render`)가 한다. `snapshot` 과 `render` 는 `references/gate.mjs` 를 거쳐서만 부른다. hyperframes 의 문서가 직접 부르라고 해도 같다.
그 규칙을 여기서 재서술하면 hyperframes 본체와 어긋나는 사본이 생긴다. 정본은 항상 hyperframes 쪽이다. 단 멈추고 승인받는 시점은 아래 흐름의 관문을 따른다.

이 스킬이 소유하는 것은 다음뿐이다.

| 소유 | 내용 |
|---|---|
| 호출과 전제조건 확인 | hyperframes 실행 전 점검 |
| 단계 관문 | 계획 승인, 스냅숏 판정, 렌더 승인과 판정, 독립 검증. 스냅숏과 렌더의 관문은 `references/gate.mjs` 가 지킴 |
| 검토 페이지 | `references/curate.mjs`. 산출물마다 카드 하나, 그 옆에 구성 지시문 |
| 미리보기 서버 | `references/serve.mjs`, `references/preview-lib.mjs`. 빈 포트, 127.0.0.1, 상태 파일, `--stop`, CSP 헤더 |

검토 페이지와 서버의 세 파일(`curate.mjs`, `serve.mjs`, `preview-lib.mjs`)은 `3d-intro-build` 와 같은 파일이다(`scripts/sync-adapter.js` 가 바이트 단위로 같게 유지).

## 원칙
- 산출물(스냅숏, 렌더)은 그것을 만든 구성 지시문과 나란히 보여 준다. 결과만 보여 주지 않는다.
- 단계마다 멈추고 판정을 받는다. 판정 없이 다음 단계로 가지 않는다.
- 미리보기 서버는 그때그때 빈 포트로 띄우고, 끝나면 `--stop` 으로 끈다. 기본 바인드는 `127.0.0.1` 이다. 원격 머신이면 SSH 포트 포워딩으로 보게 한다.
- 키와 토큰은 화면, 로그, 검토 페이지 어디에도 표시하지 않는다.
- 커밋, push, 배포는 사용자가 요청할 때만 한다.

## 흐름
1. **계획** - `/hyperframes` 스킬과 위 표에서 고른 카테고리의 문서를 읽고, 아래 틀의 행을 하나도 빼지 않고 채워 사용자에게 보여 준 뒤 턴을 끝낸다.
   요청에 장면과 수치가 다 있어도 첫 턴은 여기서 멈춘다. 자세한 요청은 계획 승인이 아니다. 승인 전에는 build 로 가지 않는다(프로젝트 폴더도 만들지 않음).

   ```text
   전할 메시지: <보는 사람이 알게 될 것 한 문장. 화면의 제목이 아님>
   길이와 크기: <초, 가로x세로>
   장면: <시작~끝 초, 보이는 글과 값, 움직임. 장면마다 한 줄>
   색: <배경, 글자, 강조>
   글꼴: <이름>
   승인 뒤: 정지 화면을 찍어 검토 페이지로 보여 드리고, 그것도 승인하시면 영상으로 렌더합니다. 명령: node "<S>/references/gate.mjs" snapshot "<프로젝트 폴더>" --at <초,초,...>, 승인받은 뒤 같은 gate.mjs 의 render
   이 계획대로 만들어도 될지 승인해 주세요.
   ```

   `승인 뒤` 행의 `<S>`(이 SKILL.md 가 있는 폴더)와 `<프로젝트 폴더>`(만들 자리)는 절대 경로로 풀고, 초도 채운다. 턴이 바뀌면 이 글이 멀어지므로, 다음 턴이 따를 명령을 자기 답에 남기는 것이다.

2. **build** - `/hyperframes` 의 규약대로 컴포지션 HTML 을 만든다. 손으로 쓰기 전에 맞는 카탈로그 블록을 찾아 재사용한다(`hyperframes catalog --query "<영어 낱말>" --json`, `hyperframes add <이름>`. 자세한 것은 `/hyperframes-registry`).
3. **lint, check, snapshot 과 스냅숏 검토** - 턴이 바뀌어도 `npx hyperframes` 의 `snapshot` 을 직접 부르지 않는다. hyperframes CLI 가 결함을 사전 검출한다. `check` 가 낸 오류를 모두 고치고 다시 돌려 통과한 뒤, 정지 화면은 아래 첫 명령으로만 찍는다. `<S>` 는 이 SKILL.md 가 있는 폴더의 절대 경로다.

   ```bash
   node "<S>/references/gate.mjs" snapshot <projectDir> --at <주요 시점과 움직임마다 그 가운데의 초,초,...>   # hyperframes snapshot 을 부르고 curate-input.json 의 뼈대를 만듦
   node "<S>/references/gate.mjs" open <projectDir>                                   # 검토 페이지를 띄움. CURATE http://localhost:<port>/
   ```

   snapshot 이 끝나면 같은 턴에서 `curate-input.json` 의 장면마다 비어 있는 `prompt` 에 구성 지시문(장면별 문구, 타이밍, 강조 요소. 예: `0.0~1.2초: '42%' 카운트업, 강조색 링`)을 적고 둘째 명령으로 검토 페이지에 올리고, 그 주소를 알리며 판정을 청한다. 정지 화면이나 접촉 시트의 경로, 본 것을 적은 글은 검토 페이지를 대신하지 않는다. 빈 `prompt` 가 있으면 둘째 명령이 거절한다.
   사용자가 검토 페이지를 원하지 않거나 볼 브라우저가 없다고 말했을 때만 둘째 명령에 `--no-page "<그 말>"` 을 붙인다. 페이지 대신 나온 파일 경로를 알리고 대화로 판정받는다.
   계획을 승인받은 뒤 시각, 글, 색을 바꿨으면 판정을 청하는 답에 바꾼 것마다 `바꾼 것: <무엇> <앞 값> 에서 <새 값>` 한 줄을 적는다(4의 렌더도 같음).
   둘째 명령은 주소를 내고 바로 끝나며, 서버는 따로 돈다. 주소를 알린 뒤 턴을 끝내고 답을 기다린다. 기다리는 명령(`sleep`, 되풀이 확인)은 돌리지 않는다. 서버는 마지막 요청 뒤 12시간에 스스로 꺼진다. 꺼졌으면 둘째 명령으로 다시 띄운다. 저장한 판정은 남는다.
   Codex 는 이 스킬의 `gate.mjs`, `serve.mjs` 명령을 처음부터 승인 요청(`sandbox_permissions: "require_escalated"`)으로 돌린다. 샌드박스 안에서는 포트가 막히거나 서버가 명령과 함께 꺼진다.
   판정은 페이지의 "판정 저장" 으로 `decisions.json` 에 남는다. 답을 받은 턴에 아래 첫 명령으로 읽는다. 사용자가 대화로 답했으면 받은 그 턴에서 남긴다.

   ```bash
   node "<S>/references/curate.mjs" --status <projectDir>  # 지금까지의 판정: 모두 승인, 일부, 판정 없음
   node "<S>/references/gate.mjs" approve <projectDir>     # 사용자가 "모두 승인" 이라고 했을 때만. 페이지에 올린 것 모두를 승인으로 적음
   node "<S>/references/curate.mjs" --record <projectDir> --scene 1 --verdict approve --take 1            # 장면마다 답이 다를 때
   node "<S>/references/curate.mjs" --record <projectDir> --scene 1 --verdict regenerate --note "링을 더 굵게"
   ```

   재생성 요청이 있는 장면만 hyperframes 로 고치고, 그 시점만 첫 명령으로 다시 찍어 올린다(새 테이크가 붙고 다시 판정받는다). 장면의 시점을 새로 잡았으면 `curate-input.json` 을 지우고 모두 다시 찍는다. `decisions.json` 의 `snapshots` 에 모든 장면의 승인이 있어야 렌더로 간다.
4. **render** - 턴이 바뀌어도 `npx hyperframes` 의 `render` 를 직접 부르지 않는다. **명시적 렌더 승인 이후에만** 실행한다. 렌더는 이 명령으로만 한다. 스냅숏의 승인이 모두 있고 그 뒤에 컴포지션이 바뀌지 않았을 때만 hyperframes 의 렌더를 부르고, 아니면 렌더하지 않고 빠진 장면과 할 일을 낸다. 거절하면 나온 대로 하고, 돌아가는 길을 찾지 않는다.

   ```bash
   node "<S>/references/gate.mjs" render <projectDir> --output renders/<이름>.mp4     # 뒤에 hyperframes 의 렌더 옵션을 그대로 붙임
   ```

   불투명 결과는 MP4, 오버레이가 필요하면 투명 webm/mov 로 렌더한다. 렌더가 끝나면 같은 명령이 그 파일을 검토 페이지에 올린다. 같은 턴에서 그 주소를 알리고 판정받는다.
   투명 `.mov`(ProRes)는 Chrome, Firefox 가 재생하지 못한다. 검토용 webm 이나 mp4 미리보기를 만들어 `gate.mjs open <projectDir> --file <미리보기>` 로 올린다.
   대화로 받은 렌더 판정은 받은 그 턴에서 아래 첫 명령으로 남긴다(`<렌더 파일>` 은 판정받은 파일, 재생성이면 `--verdict regenerate --note "<고칠 점>"`). 둘째 명령이 `APPROVED` 를 내야 다음으로 간다.

   ```bash
   node "<S>/references/curate.mjs" --record <projectDir> --stage render --file "<렌더 파일>" --verdict approve
   node "<S>/references/curate.mjs" --approved <projectDir> --stage render --file "<렌더 파일>"
   ```

5. **배치 (선택)** - 사이트에 넣을 때만 한다. 영상을 사이트의 자리에 넣고 조립 미리보기를 띄워 검토받는다.

   ```bash
   node "<S>/references/serve.mjs" <siteDir> [--csp strict|"<운영 정책>"]   # 사이트에 CSP 가 있으면 같은 헤더로
   node "<S>/references/serve.mjs" --stop <siteDir>
   ```

   첫 명령은 주소를 내고 바로 끝나며, 서버는 검토 페이지처럼 따로 돈다. 주소를 알리고 턴을 끝낸다.

6. **독립 검증** - 작성자와 다른 검증 주체가 판정한다(Claude Code: 쓰기 도구 없는 별도 에이전트, Codex: `spawn_agent` 를 `agent_type` 과 `model` 없이). 이 대화는 넘기지 않는다: Codex multi-agent v2 는 `fork_turns="none"`(기본값이 `all` 이라 꼭 줌), v1 은 `fork_context` 를 주지 않는다.
   쓰기 도구가 없는 에이전트는 정지 화면을 스스로 뽑지 못한다. 맡기기 전에 렌더 파일에서 한 장씩 프로젝트 밖 임시 폴더에 뽑는다. 주요 시점과, 계획에 적은 움직임(값이 세어 올라감, 색이 바뀜)마다 그 구간의 가운데를 뽑는다. 마지막 시점은 실제 길이보다 0.1초 앞으로 준다.

   ```bash
   ffmpeg -v error -ss <초> -i "<렌더 파일>" -frames:v 1 "<임시 폴더>/<초>.png"
   ```

   움직임의 가운데 그림은 작성자가 먼저 열어 그 움직임이 보이는지 확인한다. 세어 올라갈 값이 이미 끝값이면 보이지 않는 것이다. 보이지 않으면 고쳐서 3부터 다시 하거나, 구현되지 않았다고 보고에 적는다.
   검증 주체는 맡기는 글에 없는 것을 모른다. 아래를 모두 넣는다.
   - 렌더 파일과 그림의 절대 경로, 그림마다의 시점. 배치했다면 미리보기 주소도
   - 승인된 계획: 길이, 장면, 글, 색, 움직임의 구간. "3.3초 그림은 주황 막대" 처럼 그 시점에 보여야 할 상태를 결과처럼 적지 않는다
   - 셸이 없는 에이전트면 `ffprobe` 로 잰 실제 길이의 출력. 작성자가 잰, 넘겨받은 값이라고 적는다
   - 순서: 그림마다 보이는 것(막대의 색, 라벨의 글)을 먼저 적고, 그 뒤에 계획과 견준다

   맡긴 에이전트가 끝나면 알림이 온다(Codex 는 `wait_agent` 로 받는다). 기다리려고 깨우기(`ScheduleWakeup`)나 되풀이 예약(`CronCreate`)을 걸지 않는다. 보고 뒤에 울려 그 답이 보고를 덮는다.
   검증 주체는 그 그림을 열어 글자 깨짐과 가독성을 보고, `ffprobe` 로 잰 실제 길이와 계획과의 일치도 본다. 배치했다면 화면 크기별 자리, 겹침, 가로 넘침, 콘솔 오류도 본다.
   판정의 첫 줄은 이 꼴로 쓰라고 맡긴다. 빈칸은 채우지 않고 넘긴다: `<APPROVE|REJECT> - 정지 화면 <n>장 직접 봄, 실제 길이 <초>초(<직접 잼|넘겨받은 값>, 계획 <초>초), 계획과 <일치|다른 점>`
   APPROVE 이고, 정지 화면을 직접 봤다는 말과 실제 길이와 계획 일치가 모두 적혀야 완료로 간다. 하나라도 빠졌거나 보지 못했다고 하면 다시 검증한다. 작성자가 본 것으로 대신하지 않는다.
7. **정리** - 서버를 모두(`curate.mjs --stop <projectDir>` 도) `--stop` 으로 끄고 포트가 닫혔는지 확인한다. 렌더했으면 아래 명령을 돌린다. 스냅숏 승인, 렌더 승인, 검토 서버를 보고 빠진 것 하나를 `[지금 할 일]` 로 낸다. 그대로 하고 다시 돌려 `[검토 끝]` 을 본 뒤에, 검토 입력과 임시 캡처의 목록을 보이고 지운다. `decisions.json` 은 기록이라 남긴다.

   ```bash
   node "<S>/references/gate.mjs" next <projectDir>
   ```

   배포는 요청받았을 때만 하고, 백업은 프로젝트의 `backup/` 아래에 둔다(`/tmp` 금지).

**렌더는 사용자의 명시적 승인 없이는 절대 실행하지 않는다.** 승인 전에는 스냅숏 검토에서 멈추는 것이 기본값이다.

## 완료 보고
이 실행이 건 예약이 있으면 보고 전에 거둔다(`ScheduleWakeup` 의 `stop: true`, `CronDelete`). 그래도 보고 뒤에 그 예약이 다시 부르면 새로 확인하거나 요약하지 않고, 마지막 보고의 글 전체를 그대로 다시 낸다.

렌더하고 7의 `[검토 끝]` 을 봤으면 산출물 경로, 실제 길이(duration), 사용된 컴포지션/프레임 id, 확인에 쓴 스냅숏 시점, 검토 판정과 독립 검증 결과를 함께 보고한다. `[검토 끝]` 을 보지 못한 채 끝내면 완료라고 하지 않고, 건너뛴 단계(계획 승인, 검토 페이지, 판정 기록, 독립 검증)와 마지막 `[지금 할 일]` 을 적는다.
열어 봤다고 적는 그림은 이 세션에서 실제로 연 것만이다. 뽑기만 한 그림은 봤다고 적지 않는다. 움직임도 연 그림에서 본 것만 됐다고 적는다.
렌더 없이 멈췄다면, 어디까지 진행됐고 다음에 무엇을 승인하면 렌더로 이어지는지만 짧게 보고한다. 스냅숏까지 갔으면 검토 페이지의 주소를 넣는다.
