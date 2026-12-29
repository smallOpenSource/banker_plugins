---
name: video-build-guide
description: "Muse, Google Flow 같은 바깥 AI 영상 서비스에 사용자가 넣을 글과 그림을 만들고, 받은 조각을 편집해 영상 하나로 합침. 서비스를 대신 부르지 않음. 시나리오, 그림 글, 영상 글, 음악 글을 쓰고, 복사하고 올리는 작업 페이지를 띄움. 받은 조각의 흠을 재어 찾고, 자르기, 덮기, 글자, 해설, 음악을 ffmpeg 로 처리함. 서비스 없이 만드는 글, 차트 영상은 `video-gen`, 3차원 장면은 `codebase-video`, 투명한 입체 그래픽은 `editable-motion-graphic`, HTML 모션 그래픽은 `motion-graphic-make`, AI 3D 웹 인트로는 `3d-intro-build` 로 넘김. 'video-build-guide'/'AI 영상 서비스 프롬프트'/'Muse 프롬프트'/'Google Flow 프롬프트'/'숏폼 제작 가이드'/'AI 클립 이어 붙이기' 시 사용."
argument-hint: "[<주제>] [--dir <영상 폴더>]"
hooks:
  Stop:
    - hooks:
        - type: command
          command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/run.cjs" "${CLAUDE_PLUGIN_ROOT}/hooks/reply-check.mjs" vbg.mjs'
          timeout: 10
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# video-build-guide: 바깥 AI 서비스로 만드는 영상

사용자가 바깥 AI 서비스 화면에서 직접 그림, 영상, 음악을 만든다. 이 스킬은 거기에 넣을 글과 그림을 쓰고, 받은 조각을 살펴 편집하고 합친다. 답변은 한글.

## 원칙

- 서비스를 대신 부르거나 로그인하지 않는다. 계정, 비용, 약관 동의는 사용자의 것이다.
- 서비스가 화면에 넣은 AI 표시와 워터마크를 지우거나 가리지 않는다. 그런 요청은 거절하고, 표시가 있는 채로 구도를 잡는다. 합치며 다시 압축하면 서비스가 파일 안에 넣은 출처 정보가 사라질 수 있다. 그래서 공개할 때 AI 로 만들었다고 밝히라고 알린다.
- 실존 인물의 얼굴과 목소리, 남의 상표와 캐릭터, 알아볼 수 있는 미성년자는 쓰지 않는다. 본인이 허락한 경우는 [scenario.md](references/scenario.md) 의 "쓰지 않을 것" 을 따른다.
- 사용자가 주지 않은 수치, 이름, 인용을 지어내지 않는다. 모자라면 묻는다.
- 받은 원본은 고치지 않는다. 편집 결과는 늘 새 파일이다.
- 서비스의 길이, 비율, 그림 수는 자주 바뀐다. 만들기 전에 [services.md](references/services.md) 의 "만들기 전에 확인할 것" 대로 다시 확인한다. 주소를 열지 않았거나 그 값을 읽지 못했으면 "규격 기준일의 값이고 다시 확인하지 못함" 이라고 말한다.

## 런타임

| 항목 | Claude Code | Codex |
|---|---|---|
| 스킬 디렉터리 `<S>` | 스킬 맨 위 "Base directory for this skill:" 경로 | 이 SKILL.md 의 폴더. 절대 경로로 씀 |
| 부르기 | `/banker:video-build-guide` | `$banker-video-build-guide`, 플러그인 `$banker:video-build-guide` |
| 질문 | `AskUserQuestion` | `request_user_input`. 없으면 번호 붙인 선택지를 글로 보내고 거기서 턴을 끝냄(sleep 이나 대기 도구로 기다리지 않음) |
| 그림 보기 | `Read` 로 모음 그림을 엶 | 그림 보기 도구(`view_image`)로 엶 |
| 영상 폴더 | 어디든 | 작업 폴더 안. 밖이면 샌드박스가 쓰기를 막음 |
| 페이지 서버 | 앞에서 돌림. 바로 끝남 | 앞에서 돌림. 샌드박스가 포트를 막으므로 띄울 때와 끌 때 처음부터 승인 요청(`sandbox_permissions: "require_escalated"`)으로 돌림 |
| 긴 합치기 | Bash 도구 `timeout` 을 최대(600000)로, 더 길면 `run_in_background` | `timeout_ms` 를 같은 값으로 |

- 두 런타임 모두 서버는 `serve --stop` 으로 끈다. 사용자의 파일을 기다리는 명령은 없다. 턴을 끝내면 사용자의 답이 다음 턴을 연다.
- 필요한 것: Node 16.7 이상. macOS 는 22.23 이상. 재기, 편집, 합치기에 쓰는 ffmpeg 는 Linux 4.4 이상, Windows 와 macOS 6.1 이상. 지원하는 기기는 [limits.md](references/limits.md) 의 "지원 범위" 에 있다. 도구는 아무것도 내려받지 않는다.
- ffmpeg 를 못 찾으면 종료 코드 3 과 설치 안내가 나온다. ffmpeg 실행 파일의 절대 경로를 `FFMPEG_PATH` 에 넣어도 된다. 설치할 수 없으면 [merge.md](references/merge.md) 의 "ffmpeg 없이 합치기" 로 간다.

## 명령

`node "<S>/references/vbg.mjs" <명령> --dir "<영상 폴더>"`

| 명령 | 하는 일 |
|---|---|
| `init --dir D [--spec 이름[,이름]]` | 영상 폴더와 틀을 만듦. 규격 이름은 `muse`, `flow`, `blank` |
| `check --dir D` | `kit.json` 이 서비스 규격과 규칙에 맞는지 봄 |
| `page --dir D [--force]` | 작업 페이지 `index.html` 을 만듦. 어긋남이 있으면 만들지 않음 |
| `serve --dir D [--port N] [--host 주소] [--minutes 분] [--foreground] [--stop]` | 작업 페이지를 따로 띄우고 바로 끝남. 올린 파일은 서버가 받음 |
| `add --dir D --slot 칸 --file F` | 페이지 없이 파일을 칸에 넣음 |
| `status --dir D` | 무엇이 왔고 다음에 무엇을 할지 봄. 지난 `status` 뒤에 온 것은 `fresh` 에 나옴 |
| `inspect --dir D [--slot 칸 [--use 판]]`, `inspect --file F` | 흠을 재고 모음 그림을 만듦 |
| `edit --dir D --segment 구간` | `edits.json` 의 구간 하나를 만듦 |
| `merge --dir D [--out F]` | 모든 구간을 잇고 소리를 섞어 완성본을 만듦 |

- 표준 출력의 마지막 줄은 JSON 하나다: `code`, `reason`(까닭), `next`(다음 할 일)와 결과.
- 종료 코드: 0 됨, 1 고칠 것이 나옴, 2 인자나 자료가 틀림, 3 ffmpeg 가 없거나 판이 낮거나 기능이 모자람(영상 작업을 지원하지 않는 기기도 3), 4 아직(다른 영상 작업이 도는 중), 5 ffmpeg 실패나 시간 초과, 파일을 쓰지 못함(권한, 가득 찬 디스크).
- `serve` 는 서버를 따로 띄우고 바로 끝난다. JSON 줄의 `url` 을 사용자에게 준다. 서버는 `--stop` 하거나 마지막 요청 뒤 12시간(`--minutes` 로 바꿈)이 지나면 꺼진다. 뜨지 않으면 `--foreground` 를 붙여 까닭을 본다. `--host` 로 네트워크 주소를 주면 같은 네트워크의 기기가 페이지를 보고 파일을 올릴 수도 있으므로, 사용자가 청할 때만 쓴다.
- `page --force` 는 규격, 길이의 합, 그림 이름표의 어긋남만 넘긴다. 필드의 모양, 크기, 비율, 제목, 겹친 `id` 처럼 페이지가 열리지 않게 하는 것은 넘기지 못한다.

## 흐름

### 1. 묻기

모자란 것만 한 번에 묻는다.

- 주제와 꼭 전할 말
- 볼 사람과 올릴 곳
- 길이와 비율
- 말소리와 화면 글자의 언어, 해설이 있는지
- 그림, 영상, 음악에 쓸 서비스와 요금제
- 이미 있는 자료(로고, 사진, 화면 그림)

`init` 으로 영상 폴더를 만든다. 이미 만들던 폴더면 `init` 대신 `status` 로 어디까지 했는지 본다. 규격이 없는 서비스면 `blank` 를 고르고 [services.md](references/services.md) 의 차례로 규격을 채운다.

### 2. 시나리오

[scenario.md](references/scenario.md) 를 읽고 조각 표를 쓴다. 조각마다 역할, 초, 구도, 카메라 움직임 하나, 동작 하나, 소리, 화면 글자를 적는다. 표를 먼저 영상 폴더의 `scenario.md` 에 저장하고, 저장한 표를 사용자에게 보인다(폴더가 없으면 `init` 부터). 고칠 점이 나오면 파일을 고쳐 다시 보인다. 확인을 받은 뒤에 글을 쓴다.

### 3. 보낼 내용

[prompts.md](references/prompts.md) 를 읽고 `kit.json` 을 채운다. 쓰는 차례는 그림 글, 영상 글, 해설 글, 음악 글이다. 해설을 따로 받으면 영상보다 먼저 받는다. 글자나 자리가 중요한 그림에는 배치 그림(`layout/`)을 그린다.

`check` 의 어긋남을 0 으로 만들고, 알림을 하나씩 판단한다. `page` 와 `serve` 를 돌린다.

`page` 가 낸 `[보낼 글]` 과 `[보낼 글 끝]` 사이를 글자 그대로 그 턴의 마지막 답으로 보낸다. `serve` 를 띄우지 않았어도 보낸다. `serve` 의 주소와 서비스에 넣을 글은 그 아래에 적는다. 첫 조각을 보내기 전에 서비스 화면의 길이, 비율, 그림 수 상한을 봐 달라는 말이 들어 있다. 답을 쓰고 턴을 끝낸다. 규격과 다르면 화면이 맞다. `spec/` 의 값을 [services.md](references/services.md) 대로 고치고 `check` 와 `page` 를 다시 돌린다.

### 4. 받기와 살피기

사용자가 서비스에서 만들어 페이지에 올린다. 그동안 기다리거나 되풀이해 보지 않는다. 올렸다는 답을 받은 턴에 `status` 를 돌리고, 새로 온 것을 [review.md](references/review.md) 대로 살핀다. 그림은 직접 열어 보고, 영상은 `inspect` 의 값과 모음 그림을 본다.

고칠 길은 셋이다. 흠의 원인과 크기에 맞는 길을 고른다.

1. 그림의 흠이면 그림부터 다시. 앞 그림의 흠은 뒤의 영상으로 이어진다.
2. 그림은 맞고 영상이 많이 틀리면 같은 그림으로 영상을 다시. 고치는 글은 `fix` 에 적고 `page` 를 다시 돌린다.
3. 짧은 한 부분만 틀리면 편집으로.

### 5. 편집

[edit.md](references/edit.md) 를 읽고 `edits.json` 에 구간을 적는다. 자르거나 덮기 전에 서비스가 넣은 표시의 자리를 먼저 본다. `edit` 로 한 구간씩 만들어 모음 그림을 본다.

### 6. 합치기

[merge.md](references/merge.md) 를 읽고 `merge` 를 돌린다. 끝나면 도구가 완성본을 다시 잰다. 걸림이 있으면 고치고 다시 합친다. 완성본은 작업 페이지의 완성본 칸에 저절로 보인다.

### 7. 전달

1. 완성본의 모음 그림을 본다. 서비스가 넣은 표시가 잘리거나 가려졌으면 고쳐 다시 만든다.
2. `serve --dir D --stop` 으로 서버를 끈다.
3. 마지막 `merge` 가 낸 `[보낼 글]` 과 `[보낼 글 끝]` 사이를 글자 그대로 마지막 답으로 보낸다. 사용자는 도구의 출력을 보지 못한다. 더할 말은 그 아래에 짧게 쓴다. 다시 합칠 때도 출력을 `head`, `tail` 로 자르지 않고, 앞에 나온 글을 고쳐 쓰지 않는다.

- 완성본의 시각(구간이 바뀌는 때, 잘라 낸 곳, 길이), 소리 크기, 동작이 어디서 끝나는지는 이 글에 적힌 것만 말한다. 뒤의 물음에도 이 글에서 옮긴다. `edits.json` 의 `start` 와 `end` 는 받은 조각의 시각이라 완성본의 시각이 아니다.
- 도구는 소리의 크기만 잰다. 소리가 무엇인지, 무엇이 없는지 말하지 않는다. 물으면 이 글의 `완성본의 소리` 줄을 그대로 옮긴다.
- 하지 못한 일과 [limits.md](references/limits.md) 의 지원 범위 밖에서 한 일은 빠짐없이 사실대로 말한다.

## 참조 문서

| 문서 | 읽을 때 |
|---|---|
| [scenario.md](references/scenario.md) | 조각을 나누고 순서를 정할 때 |
| [prompts.md](references/prompts.md) | `kit.json` 과 글, 배치 그림을 쓸 때 |
| [services.md](references/services.md) | 서비스의 규격을 확인하거나 새로 적을 때 |
| [review.md](references/review.md) | 받은 것을 살필 때 |
| [edit.md](references/edit.md) | `edits.json` 을 쓸 때 |
| [merge.md](references/merge.md) | 합칠 때, ffmpeg 가 없을 때 |
| [limits.md](references/limits.md) | 되지 않는 것과 지원 범위를 볼 때 |

## 쓰지 않을 때

- 서비스 없이 바로 만드는 글, 차트, 슬라이드 영상: `video-gen`
- 서비스 없이 만드는 3차원 장면의 영상: `codebase-video`
- 웹 페이지에 얹는 투명한 입체 그래픽: `editable-motion-graphic`
- HTML 과 CSS 로 만드는 모션 그래픽: `motion-graphic-make`
- 웹사이트에 넣는 AI 3D 인트로: `3d-intro-build`
