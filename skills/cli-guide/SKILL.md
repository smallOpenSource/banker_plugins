---
name: cli-guide
description: "명령어를 따라 하는 작업 안내서(배포, 설치, 이관, 장애 대응 절차)를 오프라인 단일 HTML 로 만듦. 순서도를 누르면 그 단계로 가고, 명령마다 복사 단추가 있고, 서버 주소나 폴더 같은 값을 입력란에서 고치면 관계된 명령이 모두 바뀜. 원고와 설정을 쓰고, 명령을 실제로 실행해 확인하고, 검사하고 브라우저로 눌러 봄. API 호출 문서는 `make-notion-guide`, README 갱신은 `refresh-readme`, 화면 목업은 `single-mockup` 으로 넘김. 'cli-guide'/'명령어 가이드'/'CLI 가이드'/'배포 가이드 html'/'설치 매뉴얼 html'/'따라 하는 절차 문서'/'런북 html' 시 사용."
argument-hint: "[<작업>] [--dir <문서 폴더>]"
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# cli-guide: 명령어를 따라 하는 안내서

읽는 사람이 위에서 아래로 명령을 복사해 실행하면 일이 끝나는 문서를 만든다. 결과는 HTML 파일 하나와 같은 내용의 md 하나. 답변은 한글.

## 원칙

- 실행해 보지 않은 명령을 확인한 것처럼 쓰지 않는다. 못 해 본 단계는 문서의 "확인 범위" 와 보고에 그렇다고 적는다.
- 정상일 때와 실패할 때의 출력을 짐작으로 적지 않는다. 본 글자를 옮긴다.
- 확인하느라 사용자의 서버나 데이터를 바꾸지 않는다. 바꾸는 명령은 시험용 폴더나 시험용 서버에서 하고, 그럴 곳이 없으면 묻는다. 문서의 git 명령은 이 PC 에서 `run` 밖에서 돌리지 않는다.
- 토큰, 암호, 개인 키를 원고, 설정, 화면 그림에 넣지 않는다. 읽는 사람이 직접 넣는 방법을 적는다.
- 지우거나 되돌리기 어려운 명령은 경고를 명령보다 먼저 쓴다.
- 사용자가 준 글에 없는 주소, 계정, 버전을 지어내지 않는다. 모르면 `<서버 주소>` 처럼 빈 입력란으로 둔다.

## 런타임

| 항목 | Claude Code | Codex |
|---|---|---|
| 스킬 디렉터리 `<S>` | 스킬 맨 위 "Base directory for this skill:" 경로 | 이 SKILL.md 의 폴더. 절대 경로로 씀 |
| 부르기 | `/banker:cli-guide` | `$banker-cli-guide`, 플러그인 `$banker:cli-guide` |
| 질문 | `AskUserQuestion` | `request_user_input`. 없으면 번호 붙인 평문 선택지 |
| 화면 그림 보기 | `Read` 로 엶 | 그림 보기 도구(`view_image`)로 엶 |
| 처음 보는 사람 역할의 검토 | `Agent` 도구, `general-purpose`, `model` 없이 | `spawn_agent` 를 `agent_type` 과 `model` 없이. 대화를 넘기지 않음(multi-agent v2 `fork_turns="none"`, 기본값이 `all` 이라 꼭 줌. v1 은 `fork_context` 를 주지 않음). 결과를 받으면 `close_agent` |
| 샌드박스 | 없음 | `verify` 는 처음부터 `sandbox_permissions: "require_escalated"` 로 승인을 청함(기본 샌드박스는 브라우저와 127.0.0.1 포트를 막음). `run` 이 권한이나 네트워크로 막혀도 같음. 승인할 수 없는 실행이면 확인 전으로 적음 |

- 필요한 것: Node 18 이상. `run` 에는 명령이 쓰는 셸과 git. `verify` 에는 이미 깔린 playwright 와 크로미움. 도구는 아무것도 내려받지 않는다.
- Windows 의 Git Bash 는 `--set root=/srv/app` 을 `C:/Program Files/Git/srv/app` 으로 바꿔 넘긴다. `/` 로 시작하는 값을 줄 때와, `how` 의 `cmd /d` 줄을 Git Bash 에서 돌릴 때는 명령 앞에 `MSYS_NO_PATHCONV=1` 을 붙인다.

물을 수 없는 실행(`claude -p`, `codex exec`, 다른 스킬의 연쇄)에서는 답을 기다리지 않는다.

- 모르는 값은 빈 입력란(`<서버 주소>`)으로 두고 진행한다. 절차 자체를 모르면 무엇이 모자란지 적고 멈춘다.
- 사용자의 서버나 데이터를 바꾸는 명령은 돌리지 않고 "정상(예상, 확인 전)" 으로 적는다.
- 사용자에게 부탁할 일(새 세션 검토, 손으로 보는 화면)은 하지 못한 것으로 보고에 적는다.

## 명령

`node "<S>/references/cg.mjs" <명령> --dir "<문서 폴더>"`

| 명령 | 하는 일 |
|---|---|
| `init --id 이름` | 틀 `guide.md`, `guide.json` 을 둠. 있는 파일은 덮지 않음 |
| `check [--strict]` | 원고 검사. "고칠 것" 과 "볼 것" 을 줄 번호와 함께 냄 |
| `build [--out 폴더]` | `out/<id>.html`, `out/<id>.md` 를 만듦. 고칠 것이 있으면 만들지 않음 |
| `blocks [--n 번호 [--to 파일]] [--set 이름=값]` | 문서의 명령을 글자 그대로 뽑음. `--to` 는 명령만 파일로 씀 |
| `run --n 번호 [--set 이름=값] [--repo "주소=폴더"]` | 명령 하나를 그 칸의 셸로 돌리고, 되면 `runs.json` 에 적음. git 은 시험용 bare 저장소로만 감 |
| `note --n 번호 --where "돌린 곳" [--seen 파일]` | 다른 PC 나 서버에서 그대로 돌린 명령을 `runs.json` 에 적음. `--seen` 은 그때 화면에 나온 글을 담은 파일 |
| `review` | 검토자에게 줄 글을 md 의 경로까지 채워 냄. `build` 에 `--out` 을 줬으면 같은 `--out` 을 줌 |
| `verify [--shots 폴더]` | 만든 HTML 을 네 가지 화면 폭에서 실제로 눌러 봄. `build` 에 `--out` 을 줬으면 같은 `--out` 을 줌 |

- 표준 출력의 마지막 줄은 JSON 하나다: `code`, `reason`(까닭), `next`(다음 할 일)와 결과.
- `verify` 가 playwright 나 브라우저를 못 찾으면 있는 곳을 인자로 지정한다: `--playwright <패키지 폴더>`, `--chromium <실행 파일>`. 환경 변수 `CLI_GUIDE_PLAYWRIGHT`, `CLI_GUIDE_CHROMIUM` 도 된다.
- 종료 코드: 0 됨, 1 고칠 것이 나옴, 2 인자나 자료가 틀림, 3 돌릴 환경이 안 됨(playwright, 브라우저, 셸, git, 샌드박스), 5 도구 오류.

## 흐름

### 1. 묻기

모자란 것만 한 번에 묻는다.

- 무슨 일을 하는 절차인지, 끝나면 무엇이 되어 있어야 하는지
- 누가 따라 하는지. OS 와 터미널(cmd, PowerShell, bash), 이미 깔려 있는 것
- 명령을 실행하는 자리들(내 PC, 빌드 서버, 운영 서버 등)과 각 자리에서 되는 일, 안 되는 일
- 이미 있는 글(README, 스크립트, 옛 절차, 채팅 기록)
- 시험해 볼 수 있는 곳
- 문서 폴더. 말이 없으면 묻지 않고 지금 폴더 아래 `<문서 이름>`

이미 있는 글을 받으면 그 글의 명령도 믿지 않고 3단계에서 확인한다. 이미 `guide.md` 와 `guide.json` 이 있는 폴더면 `init` 하지 않고 이어서 고친다. `guide.md` 만 있으면 `init` 이 빈 `guide.json` 만 둔다.

### 2. 원고

`init --dir "<문서 폴더>" --id <문서 이름>` 뒤 [writing.md](references/writing.md) 를 읽고 `guide.md` 를 쓴다. `guide.json` 과 쓸 수 있는 꼴은 [format.md](references/format.md), 도구가 못 하는 것은 [limits.md](references/limits.md).

- `##` 제목은 자리(명령을 실행하는 곳), `###` 제목은 단계(한 번에 하는 일)
- 문서 이름(`id`)은 문서마다 다르게 정한다. 같으면 한 문서에 넣은 서버 주소가 다른 문서의 명령에 들어간다.
- 사람마다 다른 값은 모두 입력란(`{{이름}}`)
- `check` 를 돌려 고칠 것을 없앤다. 볼 것은 하나씩 읽고 고치거나, 그대로 두는 까닭을 정한다.

### 3. 명령 확인

- `blocks` 로 번호를 보고 `run --n 번호 --set 이름=값` 으로 하나씩 돌린다. 손으로 옮겨 적은 명령으로 확인하지 않는다.
- 저장소 주소가 든 명령은 고치지 않고 시험용 저장소로 돌린다: 임시 폴더에 `git clone --bare` 나 `git init --bare` 로 저장소를 만들고 `--repo "<문서의 주소>=<그 폴더>"` 를 준다. 한 번 주면 다음 `run` 에도 쓰인다.
- `run` 은 설정, 갈 주소 확인, 실행을 한 번에 한다. 시험용이 아닌 주소가 있으면 돌리지 않고 멈춘다. 환경 변수로 따로 돌리는 방법은 쓰지 않는다. 다음 도구 호출에서 풀려 진짜 저장소로 `push` 된다.
- `run` 이 막는 것은 git 이 가는 곳과, 시험용이 아닌 자리를 지우는 명령뿐이다. 파일을 만들고 고치는 명령은 이 PC 에서 정말 실행된다. 그런 명령은 `--set` 으로 값을 시험용 폴더로 바꿔 돌린다.
- 지우는 명령(`rm`, `rmdir`, `del`, `Remove-Item` 등)은 지울 자리가 임시 폴더 안이나 `--set` 으로 준 폴더 안의 절대 경로일 때만 돈다. `--set` 에는 지워도 되는 시험용 폴더만 준다. 멈추면 시험용 자리에서 직접 돌리고 `note` 로 적는다.
- `ssh`, `scp`, `curl`, `docker`, 배포 도구가 든 명령은 어디에 닿는지 먼저 보고, 시험용이 아니면 돌리지 않는다.
- 다른 PC 나 서버에서 확인할 명령은 `blocks --n 번호 --to <파일>` 로 뽑아 결과의 `how` 줄로 돌리고 `note` 로 적는다. 실패가 정상인 명령도 결과를 본 뒤 `note` 로 적는다. 돌리지 않은 명령에 `note` 를 쓰지 않는다.
- 앞 단계가 만든 상태에서 다음 단계를 이어서 한다. 처음부터 끝까지 한 번, 그리고 곧바로 한 번 더 한다. 두 번째에 막히는 곳(이미 있는 폴더, 이미 있는 브랜치)이 문서에 있어야 한다.
- 실패 한 가지 이상을 일부러 내 보고, 문서의 실패 안내가 실제 출력과 맞는지 본다. 이때도 `run` 만 쓴다. 시험용 저장소를 손으로 받거나 commit, push 하지 않는다. 이미 있는 이름의 거절은, 한 번 올린 뒤 `--set` 의 작업 폴더만 새 시험용 폴더로 바꿔 같은 값으로 1번부터 다시 돌리면 나온다. `run` 으로 낼 수 없는 실패는 그 줄을 `실패(예상, 확인 전): ...` 으로 적는다.
- 읽는 사람의 터미널 언어를 모르면, 견줄 글자가 나오는 명령은 `LC_ALL=C` 로 시작하거나 영문과 한글 글자를 모두 적는다.
- 결과를 문서의 "확인 범위" 표에 적는다. `check` 는 `runs.json` 과 견주어, 돌리지 않았거나 돌린 뒤 바뀐 명령을 알린다. 못 돌린 단계는 명령 아래의 정상 줄을 `정상(예상, 확인 전): ...` 으로 적는다. `check` 는 정상 줄과 실패 줄의 백틱 글도 `run` 의 출력과 견주어, 나온 적이 없는 글을 "고칠 것" 으로 낸다.

### 4. 만들기와 화면 확인

`build` 뒤 `verify --shots <폴더>`. 그림을 열어 [review.md](references/review.md) 의 "그림에서 볼 것" 을 본다. 종료 코드 3 이면 `next` 를 먼저 하고(Codex 는 승인을 받아 같은 명령을 샌드박스 밖에서), 그래도 3 이면 같은 문서의 "손으로 보는 화면" 을 따르고, 확인하지 못한 것을 보고에 적는다.

### 5. 검토

`review` 를 돌려, 나온 글만 원고를 쓴 과정을 모르는 검토자에게 준다. 한 글자도 더하지 않는다. 까닭, 배경, "막히지 않는 것은 적지 마세요" 같은 말도 안 된다. 다시 검토할 때도 같은 글이다. 글은 [review.md](references/review.md) 의 "검토자에게 주는 글" 에 있다. 막히는 곳이 나오면 원고를 고친다. 운영에 나가는 절차면 검토자를 둘 이상 둔다.

- 명령이 바뀌면 그 단계와, 그 결과에 기대는 뒤 단계를 3단계대로 다시 돌리고 "확인 범위" 를 고친다. `check`, `build`, `verify` 는 명령을 돌리지 않는다.
- 그 뒤 `check`, `build`, `verify` 를 다시 한다.
- REVISE 를 받았으면 고친 뒤 `review` 를 다시 돌려 나온 글을 새 검토자에게 준다. 같은 곳에서 세 번 막히면 멈추고 남은 지적을 보고한다.

하위 에이전트를 띄울 수 없으면 같은 글로 새 세션에서 읽히게 사용자에게 부탁한다. 그것도 안 되면 md 를 처음부터 다시 읽으며 "검토자에게 주는 글" 의 확인할 것 일곱 가지를 직접 보고, 다른 검토자가 보지 않았다고 보고에 적는다.

### 6. 전달

마지막 보고는 한글로 쓴다. 도구의 출력이나 검토 결과가 영어여도 같다. 적는 것

- HTML 과 md 의 전체 경로
- 실제로 실행해 확인한 단계와 못 한 단계
- 검토를 누가 했는지(하위 에이전트, 새 세션, 직접)와 마지막 판정(APPROVE, REVISE)
- 읽는 사람이 채워야 하는 값
- 그대로 둔 "볼 것" 과 그 까닭

`guide.md`, `guide.json`, `runs.json` 은 지우지 않는다. 다음에 고칠 때 HTML 이 아니라 원고를 고친다. `run` 폴더는 시험용이고 돌린 명령의 출력이 들어 있다. 문서를 넘긴 뒤에는 지워도 된다.
