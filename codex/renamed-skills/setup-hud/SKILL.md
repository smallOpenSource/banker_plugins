---
name: setup-hud
description: "Codex TUI 상태표시줄(`[tui] status_line`)을 OMX 프리셋으로 켜고 끔. OMX 의 `$hud` 는 HUD 를 보이거나 설정을 안내하고, 이 스킬은 줄이 비었을 때만 banker 표시와 함께 넣고 그 줄만 뺌. 같은 머신의 Claude Code 상태표시줄 래퍼를 고르면 내려받지 않고 설치. 'setup-hud'/'상태표시줄 설치' 또는 banker `setup` 명령 시 사용. 옛 이름 'setup-omx-hud' 로 불러도 사용."
argument-hint: "[off|status]"
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# setup-hud: omc_hud 상태표시줄 설치 (오프라인)

이 스킬 폴더의 `assets/` 에 든 파일로 상태표시줄 래퍼 v4 를 설치한다. 답변은 한글.
0.35.0 까지의 이름은 `setup-omc-hud`(Codex 는 `setup-omx-hud`)다. 이름만 바뀌었고, 옛 이름으로 깐 상태표시줄도 이 스킬로 다시 설치하거나 끈다.

- 내려받는 것이 없다. 네트워크가 없어도 끝까지 된다.
- Windows, Linux, macOS 모두 `node` 명령 하나로 같은 절차를 밟는다.
- 설치 파일: `apply-hud.mjs`(설치 스크립트), `omc-hud-custom.mjs`(래퍼 v4), `hud-config.json`(HUD 설정), `LICENSE-omc_hud`(원본 omc_hud 의 MIT 라이선스)

**런타임:** Claude Code 상태표시줄(`<설정 폴더>/settings.json` 의 `statusLine`)이 대상이다.
Codex 에서 실행했고 요청이 대상을 말하지 않으면, 다른 명령보다 먼저 아래를 돌려 나온 물음을 그대로 보내고 멈춘다. 인자가 `off`, `status` 여도 같다(`ask off`, `ask status`).

```bash
node "<이 스킬 디렉터리 절대경로>/assets/codex-status-line.mjs" ask
```

| 대상 | 바뀌는 파일(물을 때 함께 적음) | 할 일 |
|---|---|---|
| Codex 자신의 상태표시줄 | `~/.codex/config.toml` | 아래 "Codex 상태표시줄" 절을 한다 |
| 같은 머신의 Claude Code 상태표시줄 | `~/.claude/settings.json`, `~/.claude/hud/` | 아래 0~3단계를 그대로 한다 |

- 물을 수 없는 실행(`codex exec` 등)이어도 같은 글을 보내고 아무것도 설치하지 않는다. 시험한 두 모델이 대상 없는 요청에 서로 다른 쪽을 설치했다.
- Claude Code 쪽 설치는 `~/.claude` 에 쓴다. Codex 의 `workspace-write` 샌드박스가 이 쓰기를 막으므로, `apply-hud.mjs` 와 `payload-mon on` 은 샌드박스 밖 실행으로 승인을 요청해 돌린다. 승인한 실행은 Codex 0.144.5 에서 확인했다. 승인을 요청할 수 없거나(승인 정책 `never`) 거부되면, 같은 명령을 Codex 입력창에서 `!` 를 붙여 사용자가 직접 실행하게 안내한다(예: `!node "<이 스킬 디렉터리 절대경로>/assets/apply-hud.mjs"`). 사용자가 친 `!` 명령은 샌드박스 밖에서 돈다(Codex 0.144.5, `-a never` 에서 실측). `codex exec` 처럼 사람이 없는 실행이면 그 명령을 보고하고 멈춘다. `--add-dir ~/.claude` 처럼 설정 폴더를 통째로 여는 방법은 쓰지 않는다. 그 세션이 훅과 설정을 고칠 수 있게 되어 샌드박스가 무력해진다.
- OMX 의 `omx hud --tmux` 는 지금 tmux 창을 나눠 HUD 칸을 새로 띄운다. 사용자가 그 칸을 원한다고 했을 때만 실행한다.

**인자가 `off` 또는 `status` 일 때:** 대상이 Claude Code 면 0~3단계를 건너뛰고 "인자 off, status" 절만 실행한다. `status` 면 "지금 상태를 물을 때" 절도 함께 한다. 상태표시줄 자체를 끄려는 요청이면 "쓰던 상태표시줄로 되돌릴 때" 절을 한다. 대상이 Codex 면 아래 "Codex 상태표시줄" 절의 `off`, `status` 만 실행하고 그 밖의 절(`claude-update-last` 포함)은 하지 않는다.

### Codex 상태표시줄

Codex TUI 의 상태표시줄은 `$CODEX_HOME/config.toml`(기본 `~/.codex/config.toml`)의 `[tui]` `status_line` 이다. OMX 는 `omx setup` 에서 이 줄을 `# omx:managed-status-line` 표시와 함께 관리한다.

```bash
node "<이 스킬 디렉터리 절대경로>/assets/codex-status-line.mjs" on [--preset focused|minimal] --said '<대상이 Codex 라고 한 사용자의 말 그대로>'
node "<이 스킬 디렉터리 절대경로>/assets/codex-status-line.mjs" off --said '<대상이 Codex 라고 한 사용자의 말 그대로>'
node "<이 스킬 디렉터리 절대경로>/assets/codex-status-line.mjs" status
```

- `--said` 의 말은 이 대화의 앞 턴 것이어도 된다(예: `Codex 쪽으로 켜 줘`, 번호로 답했으면 `1`). 없거나 사용자가 하지 않은 말이면 `on` 과 `off` 는 아무것도 바꾸지 않고 물음을 내며 종료 1 이다.
- `on` 은 `status_line` 이 없을 때만 OMX 프리셋 항목(기본 `focused`: 모델과 추론 강도, git 브랜치, 남은 컨텍스트, 입력과 출력 토큰, 5시간과 주간 한도)으로 넣고 `# banker:status-line` 표시를 붙인다. OMX 나 사용자가 둔 줄은 바꾸지 않고 누가 둔 것인지 알린다.
- `off` 는 banker 표시가 붙은 줄만 뺀다. 쓰기 전 원본은 `config.toml.banker-hud.bak` 에 있다.
- 종료 코드: 0 완료 또는 이미 그 상태, 1 거부(대상의 근거 없음, 설정 파일이 링크이거나 일반 파일이 아님, 설정 폴더 없음, 모르는 프리셋), 2 예기치 못한 오류, 3 이 계정이 쓸 수 없음.
- `~/.codex` 쓰기라 Codex 의 `workspace-write` 샌드박스에서는 종료 3 이 된다. 그 명령만 샌드박스 밖 실행 승인을 요청한다. 승인을 요청할 수 없거나 거부되면 사용자가 입력창에서 `!` 를 붙여 직접 실행하게 안내한다. `--add-dir ~/.codex` 는 쓰지 않는다.
- 결과를 보고하고 Codex 를 다시 열어야 보인다고 알린다. 이 경로에서는 위 0~3단계를 하지 않는다.
- OMX 의 별도 HUD 칸(`omx hud --tmux`)은 지금 tmux 창을 나눈다. 사용자가 그 칸을 원한다고 했을 때만 실행한다.
- `omx setup` 은 `[tui]` 를 다시 쓰며 주석을 버릴 수 있다. 그러면 banker 표시가 사라져 그 줄은 사용자의 줄로 보이고, `off` 는 건드리지 않는다. `omx setup --force` 는 OMX 프리셋으로 바꿔 넣는다. 둘 다 설정은 깨지지 않는다.
- Codex 의 `/statusline` 으로 항목을 바꾸면, 표시가 사라졌거나 값이 프리셋과 다를 때 `off` 는 그 줄을 사용자의 것으로 보고 남긴다.
- `off` 뒤 `[tui]` 표에 키도 주석도 남지 않으면 그 머리도 뺀다.

## 표시 형식

```
<model>/<effort>/U|5h:<pct>/<reset>|wk:<pct>/<reset>|<mm>:<pct>/<reset>|think|PL:<mb>M|se:<hours>h|ctx:<pct>%|🤖<agents>|🔧<tools>|⚡<skills>|<cwd>|<account>|<branch>
<에이전트 목록, 경고 같은 상세 줄>
```

| 변수 | 뜻 | 예 | 나오는 조건 |
|---|---|---|---|
| `<model>` | 모델 이름 앞 2글자와 버전 | `Op5.5` | 항상 |
| `<effort>` | 추론 강도 | `high` | Claude Code 가 넘기거나 OMC 가 effort 칸을 낼 때 |
| `/U` | ultracode 켜짐 | `Op5.5/high/U`, 강도를 모르면 `Op5.5/U` | ultracode 가 켜져 있을 때. 꺼졌거나 알 수 없으면 없음 |
| `<pct>`, `<reset>` | 사용률과 초기화까지 남은 시간 | `96%`, `1h5m` | 사용량 정보가 있을 때 |
| `<mm>` | 모델별 사용량의 모델 이름 앞 2글자 | `Fa` | OMC 가 모델별 사용량을 낼 때 |
| `think` | 확장 사고 표시 | `think` | 확장 사고가 켜져 있을 때 |
| `<mb>` | 다음 API 요청의 크기 추정치(MB, 소수 1자리). 세션 기록 파일의 크기가 아님 | `0.5` | payload-mon 모듈이 있을 때 |
| `<hours>` | 세션 시간(시간, 소수 1자리) | `0.7` | 항상 |
| `ctx:<pct>%` | 대화 맥락 사용률 | `ctx:12%` | OMC 가 ctx 를 낼 때 |
| `<agents>` | 이 세션의 에이전트 호출 수 | `1` | 1 이상일 때 |
| `<tools>` | 도구 호출 수 | `14` | 1 이상일 때 |
| `<skills>` | 스킬 호출 수 | `3` | 1 이상일 때 |
| `<cwd>` | 작업 폴더 | `/home/user/project` | 항상 |
| `<account>` | 지금 로그인한 계정 이메일의 `@` 앞부분 | `user` | `.claude.json` 의 `oauthAccount` 에 이메일이 있을 때. 예전 계정(`knownAccounts`)은 보이지 않음 |
| `<branch>` | git 브랜치 | `main` | git 저장소 안일 때 |

- 조건이 맞지 않는 칸은 구분자 `|` 와 함께 빠진다.
- 색
  - `%` 는 70% 미만 초록, 85% 미만 노랑, 그 이상 분홍(256색 213)
  - `<mb>` 는 32MB 대비 같은 기준
  - `/U` 의 `U` 는 Claude Code 의 ultracode 색. 256색 141, 밝은 테마(`settings.json` 의 `theme` 이 `light` 로 시작)는 93. 앞의 `/` 는 모델과 강도 사이의 `/` 와 같은 흐린 색
- `/U` 는 대화 기록에 남은 켬, 끔 표지로 정한다. Claude Code 가 상태표시줄에 ultracode 를 넘기지 않기 때문이다(2.1.358 실측). 한계는 다음과 같다.
  - 켜고 끈 것은 상태표시줄이 다음에 그려질 때 반영된다.
  - 답하는 도중에 `/effort` 로 켜거나 끈 것과 단축키로 모델을 바꾼 것은 기록에 남지 않는다. 다음 메시지까지 옛 값이 보인다.
  - `claude --effort ultracode` 나 설정 `"ultracode": true` 로 켠 것은 첫 메시지 뒤에 보인다.
  - `/clear` 뒤에는 켜져 있어도 다음 메시지까지 보이지 않는다.
  - 세션을 이어 열면 ultracode 는 꺼진 채 시작하고 `/U` 도 없다. `--effort ultracode` 로 이어 열거나 켜진 채 `/resume` 으로 옮기면 켜져 있지만, `/U` 는 다음 메시지에 답이 온 뒤에 보인다.
  - 켜진 채 `/branch` 로 세션을 가르면 켜져 있어도 다음 메시지에 답이 올 때까지 `/U` 가 없다.
  - Claude Code 가 강제로 끝났으면(SIGKILL, 정전) 기록에 끝낸 표지가 없다. 이어 연 뒤 첫 입력이 명령(`/effort` 등)이면 다음 메시지까지 옛 값이 보일 수 있다.
  - ultracode 를 지원하지 않는 모델(`claude-sonnet-4-5` 등)로 바꾸면 `/U` 가 빠진다. 지원하는 모델로 되돌리면 ultracode 는 바로 다시 켜지지만, `/U` 는 그 모델이 다음 메시지에 답한 뒤에 보인다.
  - 상태표시줄 입력에 `prompt_id` 를 내지 않는 옛 Claude Code 에서는 늘 보이지 않는다.
  - 기록이 크면 처음 몇 번은 비어 있을 수 있다. 한 번에 0.3초까지만 읽고 다음에 이어 읽는다(켜져 있는 100MB 기록에서 두세 번째에 나옴). 임시 폴더의 캐시를 쓸 수 없으면 이어 읽지 못해 큰 기록에서 계속 비어 있을 수 있다.
  - 큰 기록에서 아주 멀리 되감으면 되감은 자리를 찾다가 0.3초를 넘길 수 있다. 그러면 켜져 있어도 다음 켬 표지가 기록에 남을 때까지 `/U` 가 보이지 않는다.
  - 읽은 자리는 임시 폴더의 `omc-hud-ultracode-<uid>/`(Windows 는 `omc-hud-ultracode/`)에 둔다. 지워도 된다.
- OMC 는 ctx 가 80% 를 넘으면 뒤에 `COMPRESS?`, `CRITICAL` 을 붙인다. 래퍼는 이 글자를 빼고 색으로만 보인다.
- OMC 5.8.x 의 payload 경고 줄(`[!] payload est ~28 MB / 32 MB - ...`)은 세션 기록 파일의 바이트를 센다. 줄 메타데이터, 도구 결과 원본 사본, 훅 기록까지 세므로 실제 요청보다 2.5~3배 크다. `PL:` 이 있으면 래퍼가 그 줄을 빼고, PL 이 32MB 의 70% 이상일 때만 같은 자리에 PL 기준 경고를 낸다.
  - 70% 이상: 노랑 `[!] payload ~23.1 MB / 32 MB - consider /compact soon`
  - 85% 이상: 분홍 `[!!] payload ~28.0 MB / 32 MB - compact may fail; consider new session`
  - OMC 가 그 줄을 내지 않았으면(설정으로 뺐거나 줄 수 한도로 잘림) PL 기준 경고는 상세 줄 맨 끝에 붙는다.
  - 크기는 PL 과 같은 MiB 값이다(OMC 의 줄은 10진 MB).
  - 래퍼가 화면 폭을 알고 경고 줄이 그 폭을 넘으면 ` - ` 자리에서 두 줄로 나눈다(두 줄 모두 같은 색). 그래도 넘는 줄은 단어 사이에서 더 나눈다. 폭을 모르면 한 줄이다.
  - `PL:` 이 없으면(payload-mon 꺼짐, 기록 경로가 없거나 읽지 못함) OMC 의 줄을 그대로 둔다.
- ralph, autopilot, `agents:<n>`(실행 중인 에이전트) 같은 OMC 상태 칸은 활성일 때만 `⚡<skills>` 와 `<cwd>` 사이에 흐리게 나온다.
- 화면 폭을 넘으면 칸 사이에서 다음 줄로 넘어간다.
- 둘째 줄부터는 OMC 의 상세 줄(에이전트 목록, todo, 경고)이다. OMC 와 Claude Code 의 갱신 안내는 어디에도 보이지 않는다.
- 첨부 HUD 설정은 OMC 출력을 8줄까지 둔다. 넘으면 OMC 가 상세 줄을 `... (+N lines)` 한 줄로 접는다.

## 0. 감지

- `node -v` 로 Node 18 이상인지 본다. OMC 5.7.4 는 Node 20 이상을 적는다.
- 설정 폴더는 `$CLAUDE_CONFIG_DIR`, 없으면 `~/.claude` 다.
- OMC 가 설치돼 있어야 한다. 없으면 1단계가 멈추고 알린다.

## 1. 적용

모든 OS 에서 같은 명령이다.

bash, zsh:
```bash
node "<이 스킬 디렉터리 절대경로>/assets/apply-hud.mjs"
```

PowerShell:
```powershell
node "<이 스킬 디렉터리 절대경로>\assets\apply-hud.mjs"
```

- `[ok] statusLine -> node "<설정 폴더>/hud/omc-hud-custom.mjs"` 줄을 확인한다.
- `Render check` 줄을 확인한다. `[ok]` 면 정상이다. `[!!]` 나 `[..]` 면 그 줄을 그대로 보고한다. 이때도 설치는 끝났다(종료 0).
- 기존 statusLine 이 다른 명령이었으면 `[..] statusLine ran ...` 줄이 나온다. 보고에 그대로 넣는다. 그 명령은 첫 낱말(프로그램. 앞의 `이름=값` 대입은 건너뜀)과 길이만 나온다(예: `"node …" (42 characters)`). 첫 낱말이 설정이나 주소 꼴(`=`, `@`, `://` 가 듦)이면 `"(program hidden)"`, 대입뿐이면 `"(no program)"` 이 나온다. 명령 속 토큰과 비밀번호가 보고에 실리지 않게 하려는 것이다. 원문은 백업에만 있다.
- `settings.json` 은 새 파일로 바꿔 넣으므로, 손으로 준 ACL, 확장 속성(Windows 는 대체 데이터 스트림), SELinux 라벨은 새 파일에도 백업에도 따라오지 않는다(macOS, Windows, Rocky8 실측). 그런 속성이 필요하면 설치 뒤 다시 준다.
- `settings.json` 이 하드 링크면 `[..] settings.json has N other name(s) (a hard link)` 줄이 나온다. 제자리에 써서 다른 이름(스냅샷 등)도 새 내용이 됐다는 뜻이다. 보고에 넣는다.
- 설치할 자리(`settings.json`, `hud/` 의 파일, `.omc/hud-config.json`)에 일반 파일이 아닌 것(폴더, FIFO, 장치)이 있거나, 써 넣을 폴더 자리에 폴더가 아닌 것이 있으면 `[x] ... nothing changed` 와 종료 1 로 멈춘다. 그 자리를 비운 뒤 다시 실행한다.
- 종료 코드 1 이면 출력의 `[x]` 줄을 그대로 보고하고 멈춘다. 이때 바뀐 파일은 없다.
  - `settings.json` 이 JSON 문법에 맞지 않거나(주석, 끝 쉼표 포함) 객체가 아니면 사용자가 고친 뒤 다시 실행한다. 빈 파일은 Claude Code 처럼 `{}` 로 읽는다.
  - OMC 가 없으면 OMC 를 먼저 설치한다(`setup-omc` 스킬). 이 스킬은 OMC 를 설치하지 않는다.
  - 설정 폴더 경로에 셸이 해석하는 글자가 있으면 그 글자가 없는 폴더를 쓰게 안내한다.
  - 쓸 수 없는 파일이나 폴더가 있으면 권한을 고친 뒤 다시 실행한다.
- 종료 코드 2 면 예기치 못한 오류로 중간에 멈춘 것이다. 출력을 그대로 보고하고, 바꾼 파일의 이전 판은 `<파일>.backup.<시각>` 에 있다고 알린다. 로더와, 도구가 쓴 그대로의 블록은 백업하지 않는다(블록 안을 손으로 고쳤으면 그 래퍼를 백업한다).

## 2. payload-mon 켜기

이전 상태와 상관없이 늘 실행한다.

```bash
node "<이 스킬 디렉터리 절대경로>/../payload-mon/scripts/payload-mon.mjs" on
```

- Codex npm 사본(`banker-setup-hud`)에서 실행할 때 경로는 `<이 스킬 디렉터리 절대경로>/../banker-payload-mon/scripts/payload-mon.mjs` 다.
- Codex 플러그인 사본(`codex/renamed-skills/setup-hud`)에서 실행할 때 경로는 `<이 스킬 디렉터리 절대경로>/../../../skills/payload-mon/scripts/payload-mon.mjs` 다.
- 이유: `PL:` 칸은 payload-mon 이 래퍼 옆(`hud/payload-mon/`)에 두는 크기 계산 모듈을 쓴다. 모듈이 없으면 `PL:` 이 나오지 않는다. 래퍼 파일이 링크면 링크가 가리키는 파일 옆에 둔다. 래퍼는 이 모듈을 링크가 가리키는 파일 옆에서, 로더(`omc-hud.mjs`)는 statusLine 명령의 경로 옆에서 먼저 찾는다.
- 출력 `켰습니다. 다음 statusline 갱신부터 PL 칸에 요청 크기가 늘 표시됩니다.` 를 확인한다. `이미 켜져 있습니다`, `모듈 사본을 이 버전으로 맞췄습니다` 도 정상이다.

## 3. 보고

- 1단계 출력의 statusLine 줄과 백업 경로
- 1단계의 `Render check` 줄
- 2단계 결과
- statusLine 이 바뀌었으면 Claude Code 재시작 안내

## 지금 상태를 물을 때

앞 턴의 설치 결과나 기억으로 답하지 않고, 물을 때마다 아래를 다시 실행한 뒤 답한다(경로는 2단계와 같다).

```bash
node "<이 스킬 디렉터리 절대경로>/../payload-mon/scripts/payload-mon.mjs" status
```

- PL 칸이 켜졌는지, 모듈이 이 판과 같은지, 이 세션의 크기가 나온다. 칸이 어떻게 보이는지는 `화면 칸:` 줄 그대로 말한다.
- `주의: statusLine 명령에 ... 보이지 않습니다` 가 없고 래퍼가 있으면 이 래퍼를 쓴다. 그 줄이 있으면 `settings.json` 의 `statusLine.command` 를 본다.
  - `banker-smart-compact/gate.mjs` 를 부르면 smart-compact 가 원래 명령을 감싼 것이다. 설정 폴더의 `banker-smart-compact/config.json` 에서 `previous.command` 가 `omc-hud-custom.mjs` 를 부르면 이 래퍼가 그 안에서 돌아 화면에 나온다. 켜짐으로 답하고, 다시 설치하지 않는다(설치하면 smart-compact 의 래퍼가 빠진다).
  - 그 밖의 명령이면 이 래퍼는 화면에 나오지 않는다.
- 아래 `claude-update-last.mjs status` 는 옛 갱신 안내 블록만 본다. 상태표시줄이 켜졌는지는 말하지 않는다.

## 쓰던 상태표시줄로 되돌릴 때

1. 지금 `settings.json` 을 새 이름으로 복사해 둔다.
2. smart-compact 가 켜져 있으면 먼저 끈다. 켜진 채로 `statusLine` 만 바꾸면 사용률을 재는 래퍼가 빠지고 훅만 남는다.
   - `node "<이 스킬 디렉터리 절대경로>/../smart-compact/scripts/claude-gate.mjs" status` 로 확인한다(Codex npm 사본은 `../banker-smart-compact/scripts/`, Codex 플러그인 사본은 `../../../skills/smart-compact/scripts/`). `꺼짐` 이면 3으로 간다.
   - 설정 폴더의 `banker-smart-compact/config.json` 과 `.smart-compact-prev.json` 중 있는 것을 새 이름으로 복사해 둔다. 끄면 둘 다 지워질 수 있는데, 감싸기 전의 `statusLine` 이 여기에만 있을 수 있다.
   - 같은 스크립트를 `off` 로 실행한다. 종료 코드가 0 이 아니면 출력을 보고하고 멈춘다.
   - 끈 뒤 `statusLine` 이 이 래퍼가 아닌 다른 명령이면 이미 돌아간 것이다. 5로 간다. 이 래퍼이거나 비었으면 3으로 간다.
3. 설정 폴더의 `settings.json.backup.<시각>` 중 `statusLine` 이 이 래퍼(`omc-hud-custom.mjs`)도 `banker-smart-compact/gate.mjs` 도 아닌 가장 새 백업을 고른다. 없으면 2에서 복사한 `config.json` 의 `previous`, `.smart-compact-prev.json` 의 `statusLine` 을 같은 기준으로 본다. 그래도 없으면 멈추고 알린다.
4. 고른 백업의 `statusLine` 값만 지금 `settings.json` 에 옮긴다. 백업에 `statusLine` 이 없으면 지금 파일에서 그 키를 뺀다. 백업 파일로 통째로 덮지 않는다. 설치 뒤에 바뀐 다른 설정을 잃는다.
5. `settings.json` 을 다시 읽어 JSON 이 맞는지 본다.
6. 돌아간 명령의 첫 낱말(원문에는 토큰이 들 수 있음), 1과 2의 사본 경로, smart-compact 를 껐으면 그 사실과 다시 켜는 법(smart-compact 스킬의 `on`), 남은 파일(`hud/`, `.omc/hud-config.json`, payload-mon 모듈)을 보고한다. 남은 파일은 설정이 가리키지 않으면 하는 일이 없다. 지우는 것은 사용자가 고를 때만 한다.

## 인자 off, status

옛 래퍼(v3)에 넣었던 Claude 갱신 안내 블록(`claude-update-last`)을 다룬다. v4 래퍼에는 이 블록이 필요 없다. 지금 래퍼는 갱신 안내를 보이지 않으므로 블록이 남아 있어도 하는 일이 없다.

```bash
node "<이 스킬 디렉터리 절대경로>/scripts/claude-update-last.mjs" off
```

- `off` 는 블록을 뺀다. `status` 는 상태만 본다.
- 출력을 그대로 보고한다. 종료 코드 1(거부)이면 래퍼는 바뀌지 않았으니 이유만 보고한다.
- 종료 코드 2(예기치 못한 오류로 중간에 멈춤)면 `status` 결과를 함께 보고한다.

## 함정

- 망분리 DRM 이 OMC 의 로더 템플릿(`scripts/lib/hud-wrapper-template.txt`)을 암호화했으면 그대로 복사하지 않는다.
  - 읽을 수 있는 글(UTF-8, 탭과 줄바꿈과 ESC 밖의 제어 문자 없음)이 아니면, OMC 마켓플레이스 git 저장소에서 같은 파일을 읽는다. `installed_plugins.json` 에 적힌 설치 커밋을 본다. 판의 태그(`v<판>`)도 보지만, Claude Code 의 마켓플레이스 복제본에는 보통 태그가 없다. 그때 `[!] ... using the same file from the OMC marketplace git repository at <커밋>` 이 나온다.
  - 그것도 없으면 기존 로더가 있을 때는 `[!] ...; keeping existing hud/omc-hud.mjs` 로 두고, 나머지를 설치한다.
  - 기존 로더도 없으면 `[x] ...; nothing changed.` 와 종료 1 로 멈춘다. 그 줄을 그대로 보고하고, 평문 OMC 사본이나 DRM 이 걸리지 않는 곳에서의 재설치를 안내한다.
  - 템플릿을 무작위 바이트로 바꿔 암호화를 흉내 내고 망을 막은 Linux 와 macOS 에서 이 대체 경로로 설치되는 것을 쟀다. 실제 DRM 제품으로는 재지 않았고, git 객체가 DRM 대상이 아니라는 것은 가정이다.
- 다시 설치하면 래퍼와 `hud-config.json` 을 첨부 파일로 덮어쓴다. 손으로 고친 내용은 `.backup.<시각>` 에만 남는다.
- 도구가 쓴 그대로의 payload-mon, claude-update-last 블록만 다른 래퍼와 바뀌는 내용이 없는 `settings.json` 은 백업하지 않는다. 블록 안을 손으로 고쳤으면 그 래퍼를 백업한다.
- `settings.json` 의 `omcHud` 값은 `hud-config.json` 의 같은 키를 덮어쓴다. 래퍼가 기대는 아래 키를 바꾸면 칸이 달라지거나 OMC 원문이 그대로 나온다.
  - `omcLabel`, `useBars`
  - `maxWidth`, `maxOutputLines`
  - `showCallCounts`, `callCountsFormat`
  - `contextBar`, `gitBranch`
- `payload-mon off` 를 실행하면 크기 계산 모듈이 지워져 `PL:` 칸도 사라진다. 다시 보려면 `payload-mon on`. 사본 폴더(`hud/payload-mon/`)가 링크면 그 안을 지우지 않으므로 `PL:` 칸이 남는다.
- v4 에서 payload-mon 블록은 모듈을 깔기 위해서만 남는다. 갱신마다 크기 추정이 두 번 돌지만 두 번째는 캐시를 쓴다.
- 래퍼를 손으로 고칠 때 `if (f.ctx) colored.push(colorCtx(f.ctx));` 줄을 지우지 않는다. 실행상 비어 있지만 `payload-mon on` 이 이 줄 바로 뒤에 블록을 넣는다.
- 래퍼는 statusLine 프로세스가 받은 터미널 폭(stderr, stdout 의 `columns`, 그다음 `COLUMNS`)으로 줄을 접는다. 폭을 받지 못하면 한 줄로 나오고 Claude Code 가 끝을 자른다.
- Claude Code 는 자기 화면이 터미널이면 그 폭과 높이를 `COLUMNS`, `LINES` 로 넘긴다(2.1.303 에서 확인). 그래서 보통은 접힌다.
- 분홍은 256색 코드다. 256색을 못 쓰는 터미널에서는 기본 색으로 보인다.
- statusLine 은 PATH 의 `node` 를 쓴다. macOS 에서 GUI 로 띄운 앱(Dock, VS Code 확장)은 launchd 의 PATH `/usr/bin:/bin:/usr/sbin:/sbin` 을 받아 `/usr/local/bin` 과 `/opt/homebrew/bin` 이 빠진다(macOS 26 의 LaunchAgent 로 잼. 그 PATH 에서 `sh -c 'node -v'` 는 종료 127, `zsh -lc` 는 node 를 찾음). 상태표시줄이 안 나오면 터미널에서 띄우거나 PATH 를 확인한다.
- 설정 폴더 경로에 `"`, 백틱, `$`, `%`, `\`, 줄바꿈이 있으면 설치 스크립트가 거부한다. statusLine 명령의 큰따옴표 안에서도 셸이 이 글자를 해석해, 명령이 깨지거나 경로 속 명령이 실행되기 때문이다.
- 기존 statusLine 의 다른 필드(`padding`, `refreshInterval` 등)는 그대로 둔다. 다른 래퍼(smart-compact 등)가 감싼 명령은 이 래퍼의 명령으로 바뀐다. 이전 값은 `settings.json` 백업에 있다.
- 갱신 안내는 OMC 의 문구 `[Claude#<cur>] -> <new> claude update` 로 찾는다. OMC 가 문구를 바꾸면 빼지 못하고 원문이 경로 앞 칸에 나온다. 상태표시줄은 깨지지 않는다.
- `[!] omc <ver> - paste: ` 와 `[!] claude <new> - paste: ` 로 시작하는 갱신 안내 줄은 뺀다. OMC 가 이 문구를 바꾸면 다시 보인다.
- 설치는 네트워크를 쓰지 않는다. 다만 OMC 가 렌더할 때 네트워크로 얻는 정보(새 Claude Code 판 같은)는 오프라인에서 빠질 수 있다.
- 래퍼, HUD 설정, 모듈 사본은 플러그인 밖(`<설정 폴더>/hud/`, `<설정 폴더>/.omc/`)에 있다. 플러그인을 지워도 상태표시줄은 남는다.
- OMC 를 지울 때는 statusLine 도 지운다. OMC 로더는 플러그인을 못 찾으면 작업 폴더의 `node_modules` 에서 OMC HUD 를 찾아 불러오기 때문이다.
- 설치 끝의 렌더 확인은 래퍼를 입력 없이 한 번 돌려, OMC 진단의 첫 줄(`[OMC] HUD v<판> | preset: <이름>`)로 OMC 를 불러왔는지와 그린 판을 본다. 네트워크는 쓰지 않는다.
- 렌더 확인이 `[!!]` 로 OMC 를 불러오지 못한다거나 옛 판이 그린다고 하면 OMC 쪽 문제다. `[..]` 는 이 확인으로 알 수 없었다는 뜻이다(OMC 가 입력 없이 아무것도 내지 않음, 판만 다르고 이유를 못 찾음, Windows 에 `node.cmd` 만 있음). `/oh-my-claudecode:omc-setup` 은 고치면서 statusLine 을 OMC 명령으로 되돌리므로, 쓴 뒤에는 이 스킬을 다시 실행한다. omc-patch 를 쓰는 PC 는 omc-patch 도 다시 적용한다.
