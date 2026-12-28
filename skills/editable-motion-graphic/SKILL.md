---
name: editable-motion-graphic
description: "입체 물건과 움직이는 화면을 겹친 웹용 투명 모션 그래픽을 Blender, HTML, 파이썬 소스로 만듦. 글자, 색, 시각, 물건을 고치면 바뀐 층과 장만 다시 렌더. 유료 API 와 생성 모델은 쓰지 않음. 결과는 투명 WebM, 첫 그림, 끝 그림, 의존성 없는 재생 코드. 평면 그래픽은 `motion-graphic-make`, 3차원 장면의 MP4 는 `codebase-video`, 글과 차트의 MP4 는 `video-gen`, 바깥 AI 영상 서비스는 `video-build-guide` 를 씀. 'editable-motion-graphic'/'수정 가능한 모션 그래픽'/'입체 모션 그래픽'/'투명 모션 그래픽' 시 사용."
argument-hint: "[<프로젝트 폴더>]"
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# editable-motion-graphic: 고칠 수 있는 입체 모션 그래픽

웹 페이지의 배경 위에 얹는 투명한 입체 모션 그래픽을 소스로 만든다. 답변은 한글.
소스는 셋이다. 값은 `project.json`, 물건과 움직임은 `scene.py`, 판에 비치는 화면은 HTML 이나 PNG 다.
소스를 고치고 `build` 를 다시 돌리면 바뀐 것만 렌더한다.

장면과 화면을 쓰기 전에 `references/authoring.md` 를 읽는다.

## 언제 쓰나

| 원하는 것 | 쓸 스킬 |
|---|---|
| 웹 페이지에 얹는 투명한 입체 그래픽. 나중에 고칠 것 | `editable-motion-graphic` |
| 평면 글자, 차트, 로고, 지도 | `motion-graphic-make` |
| 3차원 장면을 배경까지 그린 MP4 | `codebase-video` |
| 내장 종류로 만드는 글자, 차트, 사진의 MP4 | `video-gen` |
| 바깥 AI 영상 서비스에 넣을 글과, 받은 조각 합치기 | `video-build-guide` |
| 스크롤로 넘기는 생성 영상 첫 화면 | `3d-intro-build` |
| 클릭으로 진행하는 발표 자료 | `presentation-graphic-gen` |

쓰지 않는 곳
- 소리나 내레이션이 있는 영상
- 10초를 크게 넘는 영상
- 실사 인물과 캐릭터 애니메이션

## 지원 범위

| 항목 | 지원 |
|---|---|
| PC | Windows x64, Intel Mac, Apple Silicon Mac, Linux x64. Intel Mac 은 Blender 4.5 LTS 만, Apple Silicon Mac 은 5.3 이상을 권함 |
| 프로그램의 판 | 아래 "도구" 의 표 |
| 결과를 보는 브라우저 | 데스크톱의 Chromium 계열과 Firefox. 투명 영상을 풀지 못하는 브라우저에서는 그림 둘로 바뀜 |

- 시험한 PC 와 판은 `references/install.md` 의 "돌려 본 PC" 에 있다.
- 지원 목록에 없는 PC 나 브라우저에서 쓰려 하면 먼저 그렇다고 알리고, 보고에도 적는다.

## 원칙

- 결과만 고치지 않는다. 늘 소스를 고치고 다시 렌더한다.
- 색, 시각, 크기처럼 바뀔 값은 `project.json` 의 `params` 에 모은다. `scene.py` 에 숫자를 흩지 않는다.
- 도구, 모델, 텍스처, 글꼴을 말없이 내려받지 않는다. 필요하면 먼저 묻는다.
- 정식 렌더는 사용자가 시안을 보고 승인한 뒤에만 한다.
- 남이 준 프로젝트는 바로 실행하지 않는다. `scene.py` 와 화면 HTML 은 코드로 실행된다. 내용을 읽고 사용자에게 확인받은 뒤에만 돌린다.
- 남의 로고, 캐릭터, 제품 그림을 본뜰 때는 쓸 권리가 있는지 사용자에게 확인한다.

## 런타임

| 항목 | Claude Code | Codex |
|---|---|---|
| 스킬 폴더 `<S>` | 스킬 맨 위 "Base directory for this skill:" 경로 | 이 SKILL.md 의 폴더. 절대경로로 씀 |
| 부르기 | `/banker:editable-motion-graphic` | `$banker-editable-motion-graphic`, 플러그인 `$banker:editable-motion-graphic` |
| 관문의 질문 | `AskUserQuestion` | `request_user_input`. 없으면 번호 붙인 선택지를 글로 보내고 거기서 턴을 끝냄(sleep 이나 대기 도구로 기다리지 않음) |
| 긴 렌더 | Bash 도구의 `run_in_background` | 백그라운드 명령 |
| 샌드박스 | 기본은 없음 | `doctor` 는 됨. HTML 화면이 있는 `draft`, `build`, `doctor --smoke` 와 확인용 서버는 막힘. 처음부터 샌드박스 밖 실행을 승인받아 돌림. 프로젝트 폴더는 작업 폴더 안에 둠 |
| 확인하는 에이전트 | `Agent` 의 `general-purpose` 유형. 임시 폴더에 쓰고 서버를 띄워야 하므로 `Plan`, `Explore` 처럼 읽기만 하는 유형은 쓰지 않음 | `spawn_agent` 를 역할 없이 |

환경변수는 명령마다 같은 줄에 준다. 앞 명령에서 준 값은 다음 명령에 남지 않는다. 셸마다의 꼴은 `references/install.md` 의 "환경변수" 에 있다.

## 명령

`<파이썬> -B "<S>/scripts/emg.py" <명령>`. `<파이썬>` 은 아래에서 고른 것이다.

### 파이썬 고르기

Python 3.11 부터 3.15 까지만 받는다. 아래 차례로 `<후보>` 를 넣어 돌리고, 처음으로 종료 0 이 나온 것을 끝까지 쓴다.
`<후보> -c "import sys, PIL, numpy; sys.exit(not (3, 11) <= sys.version_info[:2] <= (3, 15))"`

1. `python3`, `python`. Windows 는 `py -3` 도
2. `python3.15`, `python3.14`, `python3.13`, `python3.12`, `python3.11`. Windows 는 `py -3.15`, `py -3.14`, `py -3.13`, `py -3.12`, `py -3.11`
3. 모두 0 이 아니면 `PIL, numpy` 를 뺀 같은 명령으로 다시 본다.
   - 0 이 나오는 후보가 있으면 판은 맞고 Pillow 나 numpy 가 없는 것이다. 그 후보로 `doctor` 를 돌려 나온 설치 명령을 사용자에게 묻고 돌린다.
   - 없으면 Linux 는 `references/install.md` 의 줄로, Windows 와 macOS 는 `setup-python` 스킬로 설치한다. Rocky 8 과 RHEL 8 은 설치한 뒤에도 `python3` 이 3.6 이므로 `python3.11` 로 부른다.

### 명령 목록

| 명령 | 하는 일 |
|---|---|
| `doctor [--json]` | 도구마다 찾은 자리와 판, 빠진 것이 막는 일을 보임 |
| `doctor --smoke` | 위에 더해 작은 장면을 만들어 봄. Blender 와 HyperFrames 를 따로 점검하고, 둘 다 되면 처음부터 끝까지 만듦. 떨어지면 종료 3 |
| `init <폴더>` | 예제 프로젝트를 복사. 비어 있지 않은 폴더면 거부 |
| `draft <폴더> [--at 0,1.2,4.5]` | 작은 시안 `out/draft.png`, 기준 그림과의 견줌 `out/match.png`, 정식 렌더의 예상 시간. `--at` 이 없으면 처음, 가운데, 끝 |
| `build <폴더>` | 바뀐 층과 화면만 렌더하고 합성해 `out/` 을 냄 |
| `build <폴더> --plan` | 렌더하지 않고 새로 그릴 장 수와 예상 시간만 보임 |
| `build <폴더> --force` | 캐시를 비우고 모두 다시 렌더 |
| `report <폴더> --verdict '<확인 에이전트의 마지막 줄>'` | 마지막 답에 적을 글을 완성함. 지금 결과의 `APPROVE` 가 아니면 `미완료` 와 까닭을 내고 종료 1 |

`draft` 와 `build` 에 `--threads 8` 처럼 CPU 스레드 수(1 에서 1024)를 줄 수 있다.

| 종료 코드 | 뜻 | 다음 행동 |
|---|---|---|
| 0 | 끝남 | 다음 단계 |
| 1 | 렌더나 합성 실패, 용량 상한 초과, 윤곽이 기준 그림과 다름, 다른 실행이 진행 중, 정한 시간 안에 끝나지 않음, 멈춤 신호를 받음, 브라우저가 화면을 살피지 못함, `report` 에 지금 결과의 승인이 없음 | 메시지가 말하는 값을 고침. 화면을 살피지 못했으면 샌드박스 안일 때는 샌드박스 밖에서 다시 부르고(Codex 는 승인을 청함), 아니면 한 번 더 돌리고, 같으면 화면을 고침 |
| 2 | 설정, 장면, 화면의 잘못 | 메시지가 말하는 칸, 줄, 파일, 글자를 고침 |
| 3 | 필요한 도구가 없음 | 아래 "도구" 대로 사용자에게 물음 |

`build` 가 실패하면 앞서 만든 `out/` 은 그대로 남는다. 다른 프로그램이 `out/` 의 파일을 열고 있어 멈췄으면 일부만 바뀌었을 수 있으니, 닫고 다시 `build` 한다. 섞인 결과는 다음 `build` 가 알아보고 다시 만든다.

## 도구

| 도구 | 쓰는 곳 | 없을 때 |
|---|---|---|
| Blender 4.5 이상 6.0 미만. 돌려 본 판은 4.5, 5.2, 5.3 | 입체 층 | `build` 는 층이 최신이면 화면 수정과 합성을 계속. 그 밖은 종료 3 |
| HyperFrames 0.8.216 | HTML 화면 | 화면이 모두 PNG 면 필요 없음. `build` 는 렌더한 그림이 최신이면 계속. 그 밖은 Blender 를 부르기 전에 종료 3 |
| Node | 확인용 서버(`scripts/serve.mjs`)와 재생 확인(`scripts/watch.mjs`). HyperFrames 도 씀 | 확인하는 에이전트가 재생을 보지 못함. HTML 화면은 HyperFrames 와 같음 |
| chrome-headless-shell, ffprobe | HyperFrames 가 HTML 화면을 그릴 때 씀. 재생 확인도 chrome-headless-shell 로 함 | HyperFrames 와 같음 |
| ffmpeg 4.4 이상(`libvpx-vp9`) | 투명 영상. HTML 화면을 그릴 때도 | 렌더 전에 종료 3. 불투명 영상으로 바꾸지 않음 |
| Python 3.11 부터 3.15, Pillow, numpy | 명령과 합성 | 종료 3. 위의 "파이썬 고르기" 로 다른 파이썬을 찾음 |

빠진 도구의 설치는 `references/install.md` 를 읽고 안내한다. 설치한 뒤 `doctor` 가 종료 0 인지 다시 본다.
화면이 모두 PNG 면 `node`, `hyperframes`, `browser`, `ffprobe` 줄은 "쓸 수 없음" 이어도 된다. 그때는 종료 3 이어도 나머지 줄이 모두 되면 이어 간다.

받아 주는 Node. 표에 없는 계열은 종료 3 이다.

| 계열 | macOS, Linux | Windows |
|---|---|---|
| 22 | 22.21.0 이상 | 22.21.0 이상 |
| 24 | 24.5.0 이상 | 24.13.1 이상 |
| 26 | 26.13.0 이상 | 26.13.0 이상 |

Blender 의 판

| 판 | 하는 일 |
|---|---|
| 4.5, 5.2, 5.3 | 돌려 본 판. 그대로 씀 |
| 그 밖의 5.x | 처음 쓸 때 Blender 점검을 먼저 돌림. 통과하면 알리고 쓰며, 다음부터는 점검하지 않음. 떨어지면 종료 3 |
| 4.5 미만, 6.0 이상 | 종료 3 |

- Blender 는 `EMG_BLENDER`, `BANKER_BLENDER` 차례로 보고, 둘 다 없으면 PATH 와 표준 설치 위치에서 돌려 본 가장 새 판을 고른다. 이 프로젝트를 렌더한 판이 PC 에 있으면 그것이 먼저다. 환경변수로 준 것이 맞지 않으면 다른 것으로 바꾸지 않고 종료 3 이다. `BANKER_BLENDER` 는 `codebase-video` 도 쓴다.
- 쓸 수 있는 Blender 나 HyperFrames 의 판이 바뀌면 앞서 그린 층이나 화면은 최신이 아니다. 새 판이 점검에 떨어지면 색만 고친 `build` 도 종료 3 이다. 앞의 판을 다시 깔거나 환경변수로 가리킨다.
- 나머지 도구는 환경변수(`EMG_HYPERFRAMES`, `EMG_FFMPEG`, `EMG_FFPROBE`), PATH 차례로 찾는다. ffprobe 는 PATH 보다 ffmpeg 의 폴더를 먼저 본다.
- HyperFrames 는 전역 설치가 있어야 한다. `npx` 로만 쓰던 PC 에서는 찾지 못한다. 다른 판이면 처음 쓸 때 HyperFrames 점검을 먼저 돌리고, 통과하면 알리고 쓴다. 떨어지면 종료 3 이다.
- 화면은 chrome-headless-shell 로만 그린다. 없으면 사용자에게 묻고 `hyperframes browser ensure` 로 받는다. 인터넷이 없으면 다른 PC 에서 받은 chrome-headless-shell 의 경로를 `HYPERFRAMES_BROWSER_PATH` 로 준다. 전체판 Chrome 은 주지 않는다. Windows 에서 로그온 실패가 쌓여 계정이 잠길 수 있다.
- Node 는 PATH 의 것이 아니라 HyperFrames 를 실제로 돌리는 것을 본다.
- `motion-graphic-setup` 스킬이 `ffmpeg-static` 으로 받은 ffmpeg 를 쓰려면 그 실행 파일의 경로를 `EMG_FFMPEG` 에도 준다. `ffmpeg-static` 에는 ffprobe 가 없으므로 HTML 화면을 쓰면 ffprobe 의 경로를 `EMG_FFPROBE` 로 준다.
- Pillow 와 numpy 는 `doctor` 가 보이는 명령 그대로 설치한다. 지금 도는 파이썬에 넣는 명령이다. pip 를 막은 파이썬이면 venv 를 만드는 명령이 나온다. 인터넷이 없으면 다른 PC 에서 받은 wheel 의 폴더를 `--no-index --find-links <폴더>` 로 준다.
- Blender 는 사용자가 설치한다. 설치 방법을 알리고 턴을 끝낸다.

## 절차

1. **도구 확인**. `doctor` 를 돌린다. 빠진 도구가 있으면 내려받기 전에 묻는다.
2. **계획**. 아래를 표로 보이고 승인받는다(관문 1).
   - 전할 말 한 줄
   - 물건과 본뜰 기준 그림
   - 판에 비칠 화면
   - 색, 그림 크기, 길이
   - 시각표: 몇 초에 무엇이 움직이는지
3. **소스 쓰기**. `init` 으로 예제를 복사하고 세 소스를 고친다.
4. **시안**. `draft` 를 돌리고 `out/draft.png` 를 직접 본다.
   - 화면의 스크립트 오류, 없는 파일과 글꼴, 글꼴에 없는 글자는 Blender 를 부르기 전에 종료 2 로 알린다. 고치고 다시 돌린다.
   - 움직임마다 한가운데의 시각을 `--at` 으로 준다. 처음, 가운데, 끝만으로는 짧은 움직임이 보이지 않는다.
   - 겹침, 서로 파고들거나 뜬 물건, 잘림, 읽히지 않는 글자, 가장자리에 닿은 그림자를 찾는다. 얹은 물건은 아래 모서리까지 보이는지 본다.
   - 기준 그림이 있으면 `out/match.png` 에서 윤곽을 견준다.
   - 고칠 것이 없을 때까지 되풀이한다.
   - 시안, 견줌 그림, 예상 시간을 사용자에게 보이고 정식 렌더를 승인받는다(관문 2). 예상 시간은 `draft` 가 찍은 줄을 그대로 옮긴다. "정식 렌더 예상" 의 초는 시안에 걸린 시간이 아니다. "모름" 인 줄은 그 이름을 적는다.
5. **렌더**. `build` 를 백그라운드로 돌린다. 예제(4.5초, 기본 크기)는 16코어의 Rocky Linux 8 에서 시안 12초, 정식 렌더 2분 40초에서 3분 52초가 걸렸다. 가상 CPU 4개인 Windows 10 에서는 시안 약 20초, 정식 렌더 4분 41초에서 5분 5초가 걸렸다.
6. **확인**. `build` 가 끝나면 같은 턴에서 묻지 않고 확인하는 에이전트를 띄워 판정받는다(관문 3. Claude Code 는 `Agent`, Codex 는 `spawn_agent`). 사용자의 승인을 받는 관문이 아니다. 작성자가 본 것으로 대신하지 않고, `APPROVE` 뒤에만 완료로 보고한다. 앞의 `REJECT` 를 아직 풀지 못해 같은 답이 나올 것 같아도 미루지 않는다. 글자나 색만 고쳐 다시 렌더한 때도 새로 판정받는다.
   - Claude Code 는 `Agent` 의 `general-purpose` 유형을 `run_in_background: false` 로 띄운다(그 인자가 없으면 빼고). 판정이 도구 결과로 와서 턴이 끝나지 않는다. 백그라운드로 떴으면 끝났다는 알림을 받아 이어 간다.
   - 아래 틀을 그대로 넘긴다. `< >` 만 채운다.

     ```text
     파일을 고치지 않고 판정만 한다. 계획: <전할 말, 물건, 화면, 시각표>
     임시 폴더: <프로젝트 밖의 새 폴더>. 없으면 먼저 만든다. 복사본과 찍은 그림은 여기에만 둔다.
     먼저 <폴더>/out/report.json 의 check 를 읽는다. build 가 영상과 그림을 풀어 잰 값이다. 그림 크기는 거기 적힌 것이 계획이다.
     투명도는 그 알파 값과 3에서 바탕에 겹쳐 본 그림으로 판정한다. ffprobe 의 픽셀 형식(yuv420p)만으로 판정하지 않는다.
     check 가 없거나, 알파 최솟값이 8 을 넘거나, ALPHA_MODE 가 1 이 아니거나, 바탕색이 비치지 않으면 REJECT 다.
     항목마다 "봄: <본 것>" 이나 "못 봄: <까닭>" 을 적는다. 열어 보지 않은 것은 못 봄이다.
     1. 첫 그림과 끝 그림(<폴더>/out/first.webp, last.webp): 계획과 같은가. 얹은 물건이 받침에 파고들거나 뜨지 않았는가
     2. 영상 가운데 장(<폴더>/cache/middle.png): 1과 같은 것을 본다
     3. 재생: 아래 명령으로 서버를 띄운다. 주소를 `PREVIEW` 줄에 내고 바로 끝나며 서버는 따로 돈다. 턴을 끝내지 말고 그 주소를 둘째 명령에 준다.
        둘째 명령은 페이지 바탕을 진한 색으로 바꿔 끝까지 재생하고, 다시 보기 단추를 눌러 한 번 더 재생한 뒤, 찍은 그림의 자리와 잰 사실을 낸다. 그 그림을 모두 연다.
        ended 까지 갔는가. 다시 보기로도 그런가. 배경에 네모난 자국이 없는가. 재생하는 동안의 그림에서도 물건 둘레로 그 바탕색이 비치는가
        node "<S>/scripts/serve.mjs" "<폴더>/out" --state "<임시 폴더>/play.json"
        node "<S>/scripts/watch.mjs" "<PREVIEW 의 주소>" --shots "<임시 폴더>/play"
        브라우저를 직접 띄우거나 띄우는 코드를 짜지 않는다. Windows 의 Chrome 과 Edge 는 새 프로필로 뜰 때마다 빈 암호로 로그온해 봐서 사용자의 계정이 잠길 수 있다. 둘째 명령이 실패하면 한 번만 더 돌리고, 또 실패하면 재생은 못 봄이다.
        Codex 면 띄우기, 보기, 끄기를 처음부터 승인 요청(sandbox_permissions: "require_escalated")으로 돌린다
     4. 영상을 막았을 때: out/ 에서 film.webm 만 빼고 임시 폴더로 복사해, 3의 명령에서 폴더를 그 복사본으로, play.json 을 still.json 으로 바꿔 띄우고, 둘째 명령에 그 주소와 --shots "<임시 폴더>/still" 을 준다. fallback 으로 끝나고, 보인 차례가 first 에서 last 로 가고, 끝난 뒤의 그림이 끝 그림인가
     5. 서버 끄기: 판정을 내기 전에 띄운 서버마다 그 --state 파일로 끈다. `STOP stopped` 가 나온 것만 끔으로 센다.
        node "<S>/scripts/serve.mjs" --stop --state "<임시 폴더>/play.json"
     마지막 줄은 이 꼴로 쓴다. APPROVE 와 REJECT 가운데 하나만 쓴다.
     APPROVE, 결과 <build 가 낸 결과의 번호>, 못 본 항목: <이름. 없으면 없음>, 서버: 띄움 <수> 끔 <수>
     ```

   - 받은 마지막 줄을 고치지 않고 `report --verdict` 에 준다. 판정을 내지 않았거나 쓰기가 막혀 못 봤다고 하면 위 유형으로 한 번 다시 띄운다. 다른 세션에서 받으라고 하고 끝내지 않는다.
   - Safari 에서는 시험하지 않았으므로 Safari 의 재생을 이것으로 판정하지 않는다.
   - `REJECT` 의 까닭이 `check` 의 값과 어긋나면 사용자에게 흠으로 옮기지 않는다. 어긋나는 까닭과 그 값을 적어 새 에이전트에게 다시 판정받는다. 스스로 승인으로 바꾸지 않는다.
   - 답에 빠진 항목은 못 본 것이다. 못 본 항목이 있어도 나머지는 에이전트의 판정을 받는다. 못 본 항목은 이름을 적어 따로 보고하고, 완료라 하지 않는다. 에이전트 도구가 없어 띄울 수 없을 때도 같다.
7. **넣기**. 요청이 있을 때만 `out/` 의 결과를 사이트로 옮긴다. 배포는 하지 않는다.

이미 있는 프로젝트의 수정이면 3단계부터 한다. 관문 2 는 `build --plan` 의 예상 시간으로 대신한다.
화면의 글자를 바꾸면 `project.json` 의 대체 글 `alt` 에 옛 글자가 남는지 보고, `build` 전에 함께 고친다.
물건, 자리, 움직임을 고쳤으면 시안을 다시 본다. 글자나 색만 고쳤으면 시안 없이 넘어간다. 6단계의 확인은 어느 쪽이든 한다.
예상이 1분을 넘거나 "모름" 이면 묻고, 아니면 바로 렌더한다.

물을 수 없는 실행이면 새 프로젝트는 4단계의 시안에서, 수정은 `build --plan` 에서 멈추고 결과를 보고한다.

## 무엇을 고치면 무엇이 다시 되나

| 고친 것 | 다시 렌더하는 것 |
|---|---|
| 화면의 글자나 색 | 그 화면의 그림 전부. 입체 층은 그대로 |
| 화면의 시작 시각, 그림자의 색과 투명도 | 없음. 합성과 영상만 |
| 물건이나 판의 색 | 물건 층과 판 층. 그림자 층은 그대로 |
| 움직임의 시각 | 자세가 새로운 장만 |
| 물건의 이름 | 물건 층과 판 층. 재질이 이름을 읽을 수 있음. 그림자 층은 그대로 |
| 물건의 모양, 추가, 삭제 | 그 물건이나 그 그림자가 보이는 층의 장 |
| 카메라, 그림 크기, 표본 수, Blender 판 | 입체 층 전부 |
| HyperFrames 판 | HTML 화면의 그림 전부 |
| ffmpeg, Pillow, numpy 의 판 | 없음. 합성과 영상만 |
| 화면을 그리는 브라우저 | 알아채지 못함. `build --force` 로 모두 다시 렌더 |
| 이 스킬의 갱신 | `scripts/emg_blend.py` 가 바뀌었으면 입체 층 전부. 다른 파일이면 합성과 영상만 |
| 대체 글 `alt` | 없음. `index.html` 만 |

## 결과

| 파일 | 쓰임 |
|---|---|
| `out/film.webm` | 투명 VP9 영상 |
| `out/first.webp`, `out/last.webp` | 첫 그림과 끝 그림 |
| `out/player.js`, `out/player.css` | 재생 코드. 외부 의존성 없음 |
| `out/index.html` | 옮겨 쓸 마크업이 든 확인용 페이지 |
| `out/report.json` | 층과 화면마다 새로 그린 것, 걸린 시간, 도구의 판 |

`report.json` 읽기
- `check` 는 확인하는 에이전트에게 넘길 잰 값이다: 영상의 알파와 `ALPHA_MODE`, 픽셀 형식의 뜻, 그림 크기. 배경이 막힌 영상이면 `build` 가 종료 1 로 멈추고 앞의 결과를 그대로 둔다.
- `layers` 의 `new` 는 새로 그린 장, `reused` 는 다시 쓴 장, `secs` 는 한 장에 드는 초다. 자세가 같은 장은 그림 하나를 함께 쓰므로 처음 렌더에도 `reused` 가 있다.
- `layers` 의 `still` 은 첫 그림과 끝 그림의 층이다.
- `screens` 의 `new` 는 다시 렌더했는지, `frames` 는 장 수다.
- `film.frames` 는 길이와 초당 장 수의 곱에 끝 장 하나를 더한 수다.

사이트에는 앞의 네 줄 가운데 영상, 그림 둘, 재생 코드 둘과 `index.html` 의 `<figure>` 를 옮긴다.
넣는 방법과 재생 코드의 약속은 `references/authoring.md` 의 "사이트에 넣기" 에 있다.

## 보고

6단계의 판정을 받은 뒤 `report <폴더> --verdict '<확인 에이전트의 마지막 줄>'` 을 돌리고, 나온 글 전부를 마지막 답에 그대로 적는다. 판정을 기다리며 이미 말한 것도 다시 적는다. 첫 줄의 `완료` 나 `미완료` 를 고치지 않는다.

- 그 글에 드는 것: 결과 폴더, 영상 용량, 길이, 그림 크기, 새로 그린 장과 다시 쓴 장, 알림(`report.json` 의 `notes`), 확인 판정
- 한 요청에 `build` 를 여러 번 돌렸으면 새로 그린 장은 `build` 마다 적는다. 대체 글만 고친 `build` 는 0장이고, 영상을 만든 `build` 의 수는 다음 줄에 있다.
- 못 본 항목: 이름과 까닭. 없으면 "없음"
- 지원 범위 밖의 PC 나 브라우저에서 쓰려 하면 그 이름과, 지원 목록에 없다는 것

## 라이선스

- Blender 의 파이썬 기능을 부르는 파일은 GPL-3.0-or-later 다: `scripts/emg_blend.py`, `assets/example/scene.py`, `assets/smoke/scene.py`. 전문은 이 폴더의 `COPYING-GPL-3.0.md`. 나머지는 banker 와 같은 MIT 다.
- 만든 영상, 그림, 재생 코드에는 걸리지 않는다.
- `init` 이 복사한 예제에서 시작한 `scene.py` 를 남에게 나눠 줄 때는 GPL 로 나눠 준다. 사용자가 프로젝트 소스를 나눠 주려 하면 이것을 알린다.

## 함정

- 화면 글꼴을 이름만 적는 것. HyperFrames 는 모르는 글꼴을 인터넷에서 받으며 화면의 글자를 주소에 싣는다. `emg.py` 가 이런 화면을 종료 2 로 막는다. 글꼴 파일을 폴더에 두고 `@font-face` 로 읽는다.
- `pose` 안에서 값을 더해 가는 것. 장을 뒤섞어 그리므로 늘 `t` 로 값을 정한다.
- 정식 렌더로 모양을 확인하는 것. 모양과 자리는 `draft` 로 본다.
- 투명 배경을 어두운 바탕에서만 보는 것. 넣을 페이지의 바탕색에서도 본다.
