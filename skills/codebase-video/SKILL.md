---
name: codebase-video
description: "사용자에게 주제를 받아 3차원 장면을 코드(블렌더 파이썬)로 짓고 렌더해 영상 파일만 만듦. 이름은 코드로 만드는 영상이라는 뜻이고, 저장소나 소스 코드를 분석해 설명하는 스킬이 아님. 유료 생성 API 를 쓰지 않고 웹 페이지도 만들지 않음. 스크롤 인트로 페이지는 `3d-intro-build`, 글자와 차트 영상은 `video-gen`, 평면 모션 그래픽은 `motion-graphic-make` 로 넘김. 웹에 얹는 투명한 입체 그래픽은 `editable-motion-graphic`, 바깥 AI 영상 서비스는 `video-build-guide` 로 넘김. 'codebase-video'/'코드로 3D 영상'/'블렌더 영상'/'3D 영상 만들어'/'모형 영상' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# codebase-video

코드베이스, 저장소, 소스 코드를 소개하거나 설명하는 영상이면 이 스킬이 아님. 여기서 멈추고 `video-gen` 을 엶. 이름은 코드로 만드는 영상이라는 뜻. 그 밖에 넘길 요청은 아래 "쓰지 않음".

주제 하나를 받아 3차원 모형 장면을 파이썬 코드로 짓고, 블렌더로 렌더해 mp4 를 만듦. 산출물은 영상과 대표 그림. 확인용 모음 그림과 굽기 기록도 남음.

## 언제 쓰나

| 요청 | 판단 |
|---|---|
| "씨앗이 자라는 모습을 3D 영상으로" 처럼 물건이나 동작이 있는 주제 | 씀 |
| 비용 없이 내 PC 에서만 만들어야 함 | 씀. 바깥 통신 없음 |
| 같은 장면을 고쳐 가며 다시 뽑아야 함 | 씀. 장면이 코드라 고친 곳만 바뀜 |

## 쓰지 않음

| 요청 | 갈 곳 |
|---|---|
| 코드베이스, 저장소, 소스 코드를 소개하거나 설명하는 영상 | `video-gen` |
| 스크롤하면 움직이는 3D 인트로 웹 페이지 | `3d-intro-build` |
| 10초 안팎의 평면 모션 그래픽. 로고, 지도, 글자 | `motion-graphic-make` |
| 웹 페이지에 얹는 투명한 입체 그래픽 | `editable-motion-graphic` |
| 바깥 AI 영상 서비스에 넣을 글과, 받은 조각 합치기 | `video-build-guide` |
| 글자, 차트, 사진, 슬라이드로 만드는 영상 | `video-gen` |

## 하지 않는 일

- 실사. 화풍은 밝은 모형 하나
- 실제 인물과 닮은 얼굴
- 표정 연기. 눈 깜박임과 고개까지만
- 정교한 손동작. 쥐기, 건네기, 가리키기까지만
- 소리, 자막, 화면 글자

나머지 한계는 [limits.md](references/limits.md)

## 약속 범위

시험한 만큼만 약속함. 넘는 요청은 먼저 알리고, 장면 하나를 시안까지 만들어 본 뒤 정함.

| 항목 | 시험한 범위 |
|---|---|
| 크기 | 1280x720까지 |
| 길이 | 8초까지 |
| 장면 수 | 2개까지 |
| 등장하는 것 | 물건, 쏟아지는 알갱이 120개, 사람 2명 |

렌더 시간은 장면, 크기, 표본, PC 에 따라 크게 다름. 앞의 다섯은 스레드 8개로 잰 값. 넷은 16코어 PC 에서 다른 작업 없이, 다섯째는 가상 CPU 16개(Ryzen 9 9900X3D)인 Rocky Linux 8 서버에서 다른 렌더와 함께 돌림. 마지막은 가상 CPU 4개(같은 CPU)인 Windows 10 에서 스레드 2개로 다른 작업 없이 돌림.

| 시험한 영상 | 크기, 길이 | 표본 | 렌더 시간 |
|---|---|---|---|
| 컵에 쏟아지는 원두 120개 | 960x540, 3초 | 16 | 약 5분 |
| 토스터에서 튀어 오르는 식빵 | 960x540, 4초 | 16 | 약 6분 |
| 병원 창구에서 서류를 주고받는 두 사람 | 960x540, 4초 | 32 | 약 13분 |
| 터널을 나와 역에 멈추는 기차, 장면 2개 | 1280x720, 8초 | 16 | 약 22분 |
| 컵에 쏟아지는 원두 120개, 창구에서 상자를 건네는 두 사람. 장면 2개 | 1280x720, 8초 | 16 | 약 17분. `time` 의 어림은 16분 |
| 화분에서 싹이 자라는 예시 장면(`init` 이 만드는 것) | 960x540, 4초 | 16 | 블렌더 5.3.1 약 11분, 4.5.18 약 13분. `time` 의 어림도 같음 |

## 원칙

| 원칙 | 이유 |
|---|---|
| 사용자가 장면표, 시안, 렌더 시간을 보고 답하기 전에는 본 렌더를 부르지 않음 | 본 렌더는 몇 분에서 몇십 분. 되돌리면 그만큼 버림 |
| 모든 판정은 그림을 직접 열어 보고 함 | 코드가 맞아도 그림은 틀릴 수 있음 |
| `check` 0건과 눈 확인을 둘 다 통과 | 수치는 숨은 흠을, 눈은 어색함을 잡음 |
| `pose(t)` 는 시간만의 함수 | 어느 장부터 그려도 같은 그림. 나눠 그리고 이어 그릴 수 있음 |
| 스스로 내려받거나 설치하지 않음 | 블렌더와 ffmpeg 설치는 사용자가 정함 |

## 전제

- Windows x64, Intel Mac, Apple Silicon Mac, Linux x64. 시험한 PC 와 판은 [limits.md](references/limits.md) "돌려 본 PC"
- Node 16.7 이상, 블렌더 4.5 이상 6.0 미만(돌려 본 판은 4.5, 5.2, 5.3), libx264 가 든 ffmpeg. GPU 는 필요 없음
- `<R>` 은 이 스킬 폴더의 `references` 절대 경로. `<V>` 는 영상 폴더 절대 경로. 명령은 늘 한 줄이고 셸을 가리지 않음

## 절차

### 1단계. 준비 확인

```bash
node "<R>/cbv.mjs" doctor --smoke
```

- 끝 코드 3 이면 [install.md](references/install.md) 의 자기 운영체제 절을 사용자에게 보여 주고 멈춤. 오류 글에 `EACCES` 나 `EPERM` 이 있으면 설치보다 실행 권한이나 샌드박스를 먼저 봄
- 끝 코드 2 이면 파일이나 권한 문제. 임시 폴더에 쓸 수 있는지, 샌드박스가 막는지 보고 다시. Codex 의 읽기 전용 샌드박스에서도 남
- 끝 코드 1 이면 오류 글을 그대로 보고하고 멈춤. 이 블렌더나 ffmpeg 판에서 그리기, 굽기, 검사 가운데 하나가 되지 않는다는 뜻

### 2단계. 주제 받기

- 인자에 주제가 없으면 물음: 무엇이, 무엇을 하는 영상인지
- 언제 묻는가: 뜻이 둘 이상이고 **그림이 달라질 때만** 한 번 물음. 예: "커피 영상"은 원두 볶기와 잔에 따르기가 다른 그림
- 그 밖의 것(색, 각도, 소품)은 스스로 정해 장면표에 적음. 3단계 끝에서 사용자가 봄
- 길이와 크기를 말하지 않으면 4초, 960x540
- 영상 폴더 이름은 주제로. 기존 저장소 안이면 `.gitignore` 에 넣을지 알림

### 3단계. 장면표와 시안

```bash
node "<R>/cbv.mjs" init --dir "<V>"
```

1. `plan.md` 를 채움. 먼저 **알아볼 특징** 3개 이상: 그 주제를 모르는 사람이 그림만 보고 맞히게 하는 모양, 색, 동작. 표의 둘째 칸은 시안을 그린 뒤 그림을 보고 채움
2. 장면을 나눔. 기준은 [motion.md](references/motion.md) "장면 나누기"
3. `kit/parts.py` 의 함수 설명을 읽고 `shots/01-main.py` 를 주제에 맞게 새로 씀. 빛, 색, 카메라의 출발 값은 [look.md](references/look.md), 사람이 나오면 [people.md](references/people.md)
4. 시안을 그려 그림을 직접 열어 봄

```bash
node "<R>/cbv.mjs" still --dir "<V>"
```

```bash
node "<R>/cbv.mjs" check --dir "<V>"
```

5. [review.md](references/review.md) 순서로 흠을 적고 고침. **3회 이상** 되풀이하고, 마지막 회차에서 눈으로 본 흠 0 과 `check` 0건이면 다음으로

### 4단계. 사용자 확인

```bash
node "<R>/cbv.mjs" time --dir "<V>"
```

- 세 가지를 함께 보이고 물음: 장면표, 시안 모음 그림(경로), 어림한 렌더 시간
- 시안의 모양을 말할 때는 `plan.md` 에 `있음` 으로 적은 것만 말함
- 어림은 지금 부하로 잰 값. 다른 무거운 작업이 함께 돌면 그 사실도 알림
- **답을 받기 전에는 `render` 를 부르지 않음**
- 고칠 점이 나오면 3단계로. 장면이 바뀌면 `time` 에 `--fresh`
- 물을 수 없는 실행(비대화)이면 건너뛰고, 확인을 받지 않았다고 보고에 적음

### 5단계. 본 렌더와 굽기

```bash
node "<R>/cbv.mjs" render --dir "<V>"
```

- 진행 줄의 장 수는 이번에 그릴 장만 셈. `time` 이 먼저 그린 장은 빠지므로 모자란 것이 아님. 전체는 끝의 "다 그림. 모두 N장"
- 540초마다 끝 코드 4 로 멈춤. 0 이 나올 때까지 이 명령을 다시 부름. 그린 장은 남음. `--fresh` 는 처음 한 번만 붙임. 다시 붙이면 그린 장을 또 지움
- 끝 코드 4 이고 "멈춤 신호를 받음"(JSON 의 `halted`)이면 누군가 멈춘 것. 사용자가 멈췄으면 다시 부르지 않음. 실행 도구의 제한 시간에 걸린 것이면 다시 부름
- 백그라운드로 돌리면 `--limit 0` 으로 한 번에 끝냄. 같은 폴더를 그리는 명령이 이미 돌고 있으면 끝 코드 2
- 강제로 끊긴 뒤에 다시 부르면 20초를 지켜본 뒤 이어 그림. 그 사이 다른 실행이 그리고 있으면 끝 코드 2
- 그린 뒤 장면이 바뀐 때도 끝 코드 2. 다시 그리려면 `--fresh`, 색 한 곳처럼 작게 고쳐 이미 그린 장을 그대로 쓸 때만 `--keep`. 크기나 초당 장 수를 바꿨으면 `--fresh` 만 됨

```bash
node "<R>/cbv.mjs" bake --dir "<V>" --out "<V>/<이름>.mp4"
```

- 나온 `<이름>-sheet.png` 를 열어 완성본을 끝까지 봄. 든 장은 고르게 뽑은 12장과 "한 장만 다른 곳" 으로 걸린 장뿐. 흠이 있으면 그 장면만 고쳐 다시
- 끝 코드 1 이면 적힌 흠을 고치고 다시. 판정 기준은 [review.md](references/review.md) "완성 영상"
- 오류가 `ffmpeg 오류` 로 시작하면 장면의 흠이 아님. 뒤에 적힌 까닭(디스크가 참 따위)을 먼저 풂

### 6단계. 보고

- 영상과 대표 그림의 경로, 길이, 크기, 파일 크기
- 실제 렌더 시간: `render` 가 찍은 "이번 실행에 걸린 시간" 을 옮김. 여러 번 불렀으면 더함. 진행 줄의 "남은 시간" 은 어림이라 쓰지 않음
- 스스로 정한 것과 확인하지 못한 것. 모음 그림에 없는 장은 보지 못한 것이므로 본 장 수를 적고, 검사를 통과한 것만으로 영상이 온전하다고 쓰지 않음
- 같은 폴더에서 고쳐 다시 뽑는 법 한 줄

## 명령

| 명령 | 하는 일 | 끝 코드 |
|---|---|---|
| `doctor [--smoke]` | 블렌더, ffmpeg, 스레드 확인. `--smoke` 는 모든 부품을 쓴 작은 장면을 그리고, 굽고, 검사함 | 0, 1, 2, 3 |
| `init --dir <V>` | 영상 폴더의 틀. 있는 파일은 덮지 않음 | 0, 2 |
| `still --dir <V> [--shot 번호] [--count 6] [--at 0,1.5] [--zoom x,y,배율]` | 시안 모음 그림. `--at` 은 초, `--zoom` 의 x 와 y 는 0~1(왼쪽 위가 0,0) | 0, 1 |
| `check --dir <V> [--shot 번호]` | 겹친 면, 파고듦, 닿지 않음, 튐, 화면 밖, 밖으로 나감, 그려지지 않는 짝과 주인공 | 0, 1 |
| `time --dir <V> [--fresh] [--keep]` | 장면마다 3장을 본 품질로 그려 시간을 어림. 그 장은 본 렌더에서 다시 그리지 않음. `plan.md` 의 특징을 시안에서 찾았다고 적기 전에는 끝 코드 1 | 0, 1, 2 |
| `render --dir <V> [--shot 번호] [--frames a-b] [--limit 540] [--fresh] [--keep]` | 빠졌거나 깨진 장만 그림. `--frames` 는 `--shot` 과 함께, 그 장면 안의 번호(0부터)이고 있는 장도 다시 그림 | 0, 1, 2, 4 |
| `bake --dir <V> --out <파일.mp4> [--poster 초]` | 영상, 대표 그림, 모음 그림, 굽기 기록을 만들고 검사. 전에 구운 그대로인 것만 덮음. 구운 뒤에 고친 영상이나 그림, 남의 파일이 같은 이름이면 끝 코드 2. 굽다가 실패하면 옛 완성본이 그대로 남음 | 0, 1, 2, 4 |
| `verify <파일.mp4>` | 완성 영상 검사. 잘린 영상은 끝 코드 1. 구운 뒤에 바뀐 영상이면 JSON 의 `changedAfterBake` 가 `true`. 이때와 다시 굽다가 바꾸지 못하고 남은 옛 영상에서는 장 수와 컷을 판정하지 않음 | 0, 1, 2 |

- 끝 코드: 0 됨, 1 흠이나 장면 오류, 2 인자나 입력이 틀림, 3 프로그램 없음, 4 그릴 장이 남음. 파일을 읽거나 쓰지 못하면 어느 명령이든 2. ffmpeg 가 쓰다가 디스크가 차면 1. 멈춤 신호를 받으면 `render` 와 `time` 은 4, 나머지는 1
- 표준 출력 마지막 줄은 JSON 한 줄. 전체 사용법은 `--help`
- 블렌더를 부르는 명령은 `--threads 수` 를 받음. 기본은 코어의 절반. 환경 변수 `CODEBASE_VIDEO_THREADS` 는 넘지 못하는 상한. 우선순위는 늘 낮춤

## 장면 파일

`shots/<번호-이름>.py` 하나가 장면 하나. 번호 순서대로 컷으로 이어짐. 이름에는 글자, 숫자, `-`, `_` 만. `video.json` 에 크기, 초당 장 수, 표본(`samples`), 색.

| 이름 | 필수 | 뜻 |
|---|---|---|
| `SECONDS` | 예 | 장면 길이(초) |
| `build()` | 예 | 물체, 빛, 카메라를 만듦. 한 번만 불림 |
| `pose(t)` | 예 | 그 장면이 시작된 뒤 `t` 초(소수)의 자세. 앞 장의 값을 쓰지 않음 |
| `HERO` | 예 | 늘 화면 안에 있어야 하는 물체 목록. 묶음의 빈 물체를 적으면 딸린 것을 모두 봄. 비면 `check` 의 끝 코드가 1 |
| `SOLID` | 접촉이 있으면 | `(움직이는 물체, 막는 물체, 허용 깊이 m)` 목록. 딸린 물체까지 봄 |
| `JUMP` | 아니오 | 한 장 사이에 움직여도 되는 거리(화면 높이의 비율, 기본 0.12) |
| `BLUR` | 아니오 | 움직임 번짐 길이(장 간격의 비율). 사람이 나오면 0 |

## 실행 환경 매핑

| 항목 | Claude Code | Codex |
|---|---|---|
| `<R>` | `<이 스킬 폴더 절대 경로>/references` | npm 으로 설치하면 `~/.codex/skills/banker-codebase-video/references`, 플러그인으로 설치하면 그 플러그인 폴더의 `skills/codebase-video/references` |
| `<V>` | 어디든 | 작업 폴더 안. 밖이면 샌드박스가 쓰기를 막으므로 승인을 요청 |
| 질문 도구 | `AskUserQuestion` | `request_user_input`. 없으면 번호 선택지를 평문으로 보이고 답을 기다림 |
| 긴 명령 | Bash `run_in_background` 와 완료 알림. 앞에서 돌리면 제한 시간 600초 | 오래 도는 exec 세션 |
| 그림 보기 | Read 도구 | `view_image` |
| 블렌더 실행 | 그대로 | 샌드박스가 막으면 샌드박스 밖 실행 승인을 요청 |

- `<R>` 은 `~` 를 푼 절대 경로로 바꿔 씀

## 라이선스

- 블렌더 안에서 도는 파이썬 파일(`references/blender`, `references/kit`, `references/starter`)은 GPL-3.0-or-later. 전문은 이 폴더의 `COPYING-GPL-3.0.md`. 나머지는 banker 와 같은 MIT
- 만든 영상과 그림에는 걸리지 않음. 예시 장면을 고쳐 만든 장면 파일이나 `kit` 을 남에게 나눠 줄 때만 GPL 로 나눠 줌

## 문서 지도

| 파일 | 언제 |
|---|---|
| [install.md](references/install.md) | 블렌더나 ffmpeg 가 없을 때. 인터넷 없는 PC 포함 |
| [look.md](references/look.md) | 화풍, 무대, 빛, 색, 재질, 카메라를 정할 때. 렌더가 느릴 때 |
| [motion.md](references/motion.md) | 장면을 나누고 움직임을 줄 때. 접촉, 쏟아짐, 숨기기 |
| [people.md](references/people.md) | 사람이 나올 때 |
| [review.md](references/review.md) | 시안과 완성 영상을 볼 때 |
| [limits.md](references/limits.md) | 요청이 범위를 넘는지 볼 때 |
