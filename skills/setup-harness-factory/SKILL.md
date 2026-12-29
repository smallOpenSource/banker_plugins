---
name: setup-harness-factory
description: "도메인 한 줄로 전문 에이전트 팀을 만들어 주는 `revfactory/harness` 플러그인을 설치하고 구성한 뒤 사용법을 안내. Claude Code 는 `harness@harness-marketplace`, Codex 는 `meta-harness`. 'setup-harness-factory'/'harness-factory'/'하네스 팩토리'/'에이전트팀 생성' 또는 `/banker:setup` 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# setup-harness-factory: revfactory/harness 팀 아키텍처 팩토리 설치·구성

`harness`는 도메인을 한 줄로 받아 `.claude/agents/`+`.claude/skills/`(전문 에이전트팀 + 그 에이전트가 쓸
스킬)를 생성하는 **메타 스킬**이다. 이 플러그인의 본체는 설치물이 아니라 **방법론**이다. 따라서 이
스킬은 설치에서 그치지 않고 구성(실행 도구 확인, 원할 때만 Agent Teams)과 사용 안내(모드·패턴·비용
가드)까지 책임진다. 이미 설치돼 있으면 갱신·재확인만 한다(멱등). 답변은 한글.

## 런타임 배선
- **Claude Code** = `revfactory/harness` 플러그인(마켓플레이스 설치). `Workflow`, `Agent`, `SendMessage` 도구로 실행한다.
- **Codex** = `SaehwanPark/meta-harness`(revfactory/harness 를 고쳐 만든 별개 레포·Python 인스톨러). 런타임에
  매이지 않는 스킬 하나를 `.agents/skills/`에 깔고, 필요할 때 `_workspace/` 파일로 넘겨받는다.

## 0. 감지 (먼저, 추정 금지)
```bash
command -v claude >/dev/null && claude --version || echo "claude: 미설치"
command -v claude >/dev/null && claude plugin list  # harness@harness-marketplace 가 이미 있는지
ls -la .claude/agents .claude/skills 2>/dev/null   # 기존 harness 산출물 흔적 감사
```
- 기존 `.claude/agents/`·`.claude/skills/`·`CLAUDE.md`에 harness 흔적이 있으면 신규 생성이 아니라
  확장·유지보수로 다룬다(harness 자신의 0단계 점검 원칙).
- 그 산출물이 `TeamCreate`/`TeamDelete`를 부르면 harness v1 이 만든 것이다. 두 도구는 Claude Code v2.1.178 에서
  없어졌다. 설치 뒤 "하네스 점검해줘. 파일은 바꾸지 말고 수정안을 알려줘" 로 바꿀 곳을 먼저 본다(상류
  `docs/migration-v1-to-v2.md`).

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 10초 안에 닿는지 먼저 본다. 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://github.com   # 마켓플레이스, git clone
```

- `curl -sSI` 는 머리만 받는다(본문을 받지 않음). 닿지 못하면 종료 코드가 0 이 아니다(HTTP 상태와 관계없음). 종료 127 은 `curl` 이 없는 것이라 오프라인이 아니다. OS 꾸러미 관리자로 깔고 다시 보거나, 깔 수 없으면 "curl 이 없어 확인하지 못함" 으로 적는다. `curl` 은 `HTTPS_PROXY` 를 따른다. 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 Git Bash curl 도 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 폐지 확인이 실패하면 종료 60 이다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS curl 8.7.1, Rocky 8.10 curl 7.61.1 실측).
- Windows PowerShell 에서는 같은 주소를 `curl.exe --ssl-no-revoke -sSI -o NUL --connect-timeout 5 --max-time 10 <주소>` 로 보고 `$LASTEXITCODE` 가 0 인지 본다(PowerShell 5.1 의 `curl` 은 `Invoke-WebRequest` 별칭이다). `curl.exe` 는 Windows 시스템 프록시를 따르지 않고 `HTTPS_PROXY` 만 따른다. `--ssl-no-revoke` 는 폐지 목록 서버에 닿지 못하는 망에서 Schannel 의 폐지 확인 실패를 오프라인으로 읽지 않게 한다. 닿는지만 보고 받은 내용은 쓰지 않으므로 이 확인에만 준다. `curl.exe` 가 없으면 `$LASTEXITCODE` 에 앞 명령의 값이 남으므로 `Get-Command curl.exe -ErrorAction SilentlyContinue` 로 먼저 보고, 없으면 확인하지 못한 것으로 적는다.
- 사내 미러만 열린 망이면 확인 주소를 그 미러로 바꿔 본다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 블록의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.

## 1. 설치
### Claude Code
세션 안(슬래시 커맨드):
```
/plugin marketplace add revfactory/harness
/plugin install harness@harness-marketplace
/reload-plugins
```
CLI(비대화형):
```bash
claude plugin marketplace add revfactory/harness
claude plugin install harness@harness-marketplace
# 반영엔 /reload-plugins 또는 새 세션 필요
```
- 슬러그는 `harness@harness-marketplace` 다(플러그인 `harness`, 마켓플레이스 `harness-marketplace`).
- 들어오는 스킬은 `/harness:harness`(구축·점검)와 `/harness:evolve`(회고·피드백 반영) 둘이다. 훅과 MCP 서버는 없다.
- 이미 깔려 있으면 `claude plugin marketplace update harness-marketplace` 뒤
  `claude plugin update harness@harness-marketplace` 로 갱신한다.
- 깔린 판은 `claude plugin list`, 나와 있는 판은 `git ls-remote --tags https://github.com/revfactory/harness` 로 본다.
- 마켓플레이스 없이 개인 스킬로 복사하는 방법은 상류 README 의 "As global skills" 에 있다. 그때 부르는 이름은
  `/harness`, `/harness-evolve` 다.
- 제거: `claude plugin uninstall harness@harness-marketplace`, `claude plugin marketplace remove harness-marketplace`.
  이미 만든 `.claude/agents/`·`.claude/skills/` 는 남는다.

### Codex CLI
Codex 용인 meta-harness 를 그 저장소의 Python 인스톨러로 깐다. Python 3.8 이상이 필요하다.

> 경고: 사용자 범위 설치는 옛 판의 잔재로 보이는 폴더를 **묻지 않고 지운다**. `~/.claude/skills/harness`,
> `~/.codex/skills/harness`, `~/.gemini/skills/harness`, `~/.meta-harness` 등이 대상이다. 판정은 스킬 이름이 `harness` 인지와
> 참조 파일 이름만 보므로, 개인 스킬로 복사한 revfactory/harness 도 지운다. 아래처럼 계획을 먼저 보고 `--keep-stale` 로 깐다.

받아서 계획만 본다(아무것도 바꾸지 않음):
```bash
T=$(mktemp -d); echo "임시 폴더: $T"
git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30 clone --depth 1 https://github.com/SaehwanPark/meta-harness "$T/meta-harness"
python3 --version    # 3.8 미만이면 판이 붙은 이름(예: python3.11)으로 바꿔 실행
python3 "$T/meta-harness/scripts/install_harness.py" install --scope user --agent codex --non-interactive --dry-run
```
Windows PowerShell:
```powershell
$T = Join-Path $env:TEMP ([guid]::NewGuid()); New-Item -ItemType Directory $T | Out-Null; "임시 폴더: $T"
git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30 clone --depth 1 https://github.com/SaehwanPark/meta-harness "$T\meta-harness"
python --version
python "$T\meta-harness\scripts\install_harness.py" install --scope user --agent codex --non-interactive --dry-run
```
계획을 확인한 뒤 찍힌 경로로 설치한다(Windows 는 `python`).
**이 명령만 따로 실행한다.** 다른 명령과 묶었다가 거절되면 이 명령만 다시 승인을 청한다.
```bash
python3 "<찍힌 경로>/meta-harness/scripts/install_harness.py" install --scope user --agent codex --non-interactive --keep-stale
```
- 받은 임시 폴더는 설치가 실패했어도 지우지 않는다. 지우는 명령이 들어 있으면 `codex exec` 가 명령 전체를 거절한다.
  사용자가 지워 달라고 할 때만 지우고, 거절되면 그 경로만 알린다.
- 계획에 `REMOVE` 줄이 있으면 그 경로를 사용자에게 보인다. 지워도 된다고 한 때만 `--keep-stale` 을 뺀다.
  `~/.codex/skills/harness` 는 옛 `--layout codex` 가 만든 사본이다. 남기면 Codex 에 `harness` 가 두 번 보일 수 있다.
- `CONFLICT` 는 meta-harness 가 깔지 않은 것이 그 자리에 있다는 뜻이다. 설치는 종료 1 로 멈추고 `--force` 로도
  덮지 않는다. 그 폴더가 무엇인지 사용자에게 확인한다.
- 설치 자리는 `~/.agents/skills/harness/` 다. 프로젝트 범위는 `--scope user` 대신 `--scope project --target <repo>` 를
  주고, `<repo>/.agents/skills/harness/` 에 깔린다. 프로젝트 범위는 옛 사본을 지우지 않고 알리기만 한다.
- 옛 `--layout codex` 는 폐기 예정이라 쓰지 않는다. `--agent` 와 함께 줄 수도 없다.
- Codex 의 `workspace-write` sandbox 는 홈 폴더에 쓰지 못하고, 이미 있는 `<repo>/.agents` 도 읽기 전용으로 둔다.
  설치 명령은 승인을 받아 실행한다.
- 갱신은 새로 받아 같은 순서로 다시 한다. 제거 명령은 없다. `~/.agents/skills/harness` 폴더를 지운다(`prune` 은 옛 사본만 지운다).
- Codex 에도 마켓플레이스가 있고 `revfactory/harness` 를 받는다. Codex 0.179.0 에서 `codex plugin marketplace add
  revfactory/harness` 와 `codex plugin add harness@harness-marketplace` 뒤 스킬 `harness:harness`, `harness:evolve` 가
  목록에 보이는 것까지 실측했다. 하지만 그 스킬은 Claude Code 의 `Workflow`, `Agent`, `SendMessage` 도구에 맞춰 쓴 것이고
  Codex 에서 팀을 만드는 것은 돌려 보지 않았다. 그래서 Codex 에는 meta-harness 를 안내한다.

## 2. 구성 (Claude Code)
**기본은 설정할 것이 없다.** 지금의 harness 는 experimental flag 없이 동작한다. 세션에 있는 도구를 보고 모드를
고르며, 끝난 서브에이전트를 `SendMessage` 로 다시 부르는 데도 flag 가 필요 없다.
- `Workflow` 가 없으면 메인 세션이 순서를 관리한다. Pro 요금제는 `/config` 의 Dynamic workflows 에서 켠다.
  `"disableWorkflows": true` 나 `CLAUDE_CODE_DISABLE_WORKFLOWS=1` 이 있으면 꺼진 것이다.
- **Agent Teams 는 선택이다.** 서로 대화하는 별도 세션의 팀을 사용자가 원할 때만 `$CLAUDE_CONFIG_DIR/settings.json`(없으면 `~/.claude/settings.json`, Windows 는
  `%USERPROFILE%\.claude\settings.json`)의 `env` 에 이 키만 더하고 고친 절대 경로를 적는다. 있던 키는 그대로 두고, JSON 이 깨져 있으면
  고치지 않고 알린다. `%APPDATA%\Claude` 와 `~/Library/Application Support/Claude` 는 Claude Desktop 의 폴더라 Claude Code 가 읽지 않는다:
```json
{ "env": { "CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS": "1" } }
```
- 켜기 전에 알린다: 아직 실험 기능이고, 켜면 Claude 가 이름을 붙인 서브에이전트가 확인 없이 팀원 세션으로 뜬다.
  팀원마다 별도 세션이라 토큰을 더 쓴다. `claude -p` 에서는 켜도 팀원이 뜨지 않는다.
- 이미 켜져 있으면 끄지 않는다(이 스킬의 옛 판이 넣었을 수 있다). harness 에는 필요 없다고 알리고 사용자가 정한다.

## 3. 사용 안내 (요약; 심층은 설치된 플러그인 references/ 위임)
> 깊이는 설치된 플러그인의 `skills/harness/references/`(실행 모드·팀 패턴·오케스트레이터 템플릿·모델 선택·스킬
> 작성과 시험·QA)를 읽게 위임한다(상류 문서를 verbatim 복사하지 않는다).

부르는 말: "하네스 구성해줘", "하네스 점검해줘"(점검만 하면 파일을 바꾸지 않음), 써 본 뒤 "하네스 회고해줘".

**(a) 모드 결정트리** (단계마다 고르고 섞을 수 있음):
- 대상·단계·반복 조건을 미리 정할 수 있으면 → **워크플로**(`Workflow` 스크립트).
- 같은 전문가와 여러 번 피드백을 주고받으면 → **지속형 에이전트**(에이전트 ID + `SendMessage`).
- 독립된 일의 결과만 한 번 받으면 → **서브에이전트**(`Agent` 한 번).
- 순차·동일 파일 편집·의존성 많은 작업은 Agent Teams 보다 단일 세션이나 서브에이전트가 낫다(공식 문서).

**(b) 6개 아키텍처 패턴**(1줄):
- **Pipeline** (순차 의존): n 출력이 n+1 입력. 워크플로.
- **Fan-out/Fan-in** (병렬+집계): 워크플로 먼저. 조사 중 발견을 나눠야 하면 지속형.
- **Expert Pool** (라우팅 택1): 라우터가 입력 분류 후 필요한 전문가만 호출. 서브에이전트.
- **Producer-Reviewer** (생성·검증): 재시도 캡 2-3(무한루프 방지). 워크플로 또는 지속형 한 쌍.
- **Supervisor** (동적 분배): 중앙이 진행 상황을 보고 다시 배정. 지속형.
- **Hierarchical** (재귀 위임): 깊이 ≤ 2(3+는 지연·컨텍스트 손실). 워크플로 중첩은 한 단계만.

**(c) 비용 가드**: 에이전트마다 컨텍스트를 따로 써서 단일 세션보다 토큰을 많이 쓴다. 그러므로:
- 실행 전에 대상, 반복 횟수, 호출 수의 상한을 정하고 작은 규모로 먼저 돌린다.
- 모델은 일마다 고른다. 전부 가장 비싼 모델로 지정하지 않는다.
- Agent Teams 를 켰으면 3-5명으로 시작하고 팀원 모델은 **Sonnet** 으로 한다. 공식 문서는 팀원이 plan mode 로
  돌 때 표준 세션의 약 7배 토큰을 쓴다고 적는다.

## 4. 부작용 고지
- **read-only 가 아니다**: 구축을 요청하면 사용자 프로젝트에 파일을 직접 만든다. 자리는 아래 보고의 "알릴 것" 에 있다.
  Claude Code 는 `CLAUDE.md` 에도 호출 조건과 변경 이력을 적는다.
- `_workspace/` 가 Git 에서 빠지는지 확인한다. 중간 산출물이 커밋될 수 있다.
- Codex 의 meta-harness 인스톨러는 `AGENTS.md` 와 README 를 바꾸지 않는다.

## 검증 (보고 의무)
1. **Claude Code**: `claude plugin list` 에 `harness@harness-marketplace` 가 켜져 있고, `claude plugin details harness` 에 스킬
   `harness`, `evolve` 가 보이는지.
2. **Codex**: `~/.agents/skills/harness/SKILL.md`(프로젝트 범위는 `<repo>/.agents/skills/harness/SKILL.md`)가 있는지. 목록에
   안 보이면 Codex 를 다시 시작한다.
3. **산출물**: 사용자가 하네스 구축까지 시켰을 때만 `ls -la .claude/agents .claude/skills` 로 파일이 실제 생성됐는지.
   시키지 않았으면 "설치만 확인, 하네스 생성 미확인" 으로 적는다.
4. **Agent Teams**: 켰을 때만 위의 자리에서 고친 `settings.json` 을 다시 읽어 값을 확인한다. 팀원이 실제로 떴는지는 새 대화형 세션에서만 볼 수 있다.

보고는 5필드로 한다: **감지(버전·기존흔적) · 설치(플러그인 or meta-harness) · 구성(Agent Teams 를 켰는지) ·
검증(본 것과 못 본 것) · 알릴 것**. 실패·불명확은 정직 보고(가짜 성공 금지).
설치했거나 갱신했으면 설치 필드에 쓰려면 필요한 것을 적는다: Claude Code 는 `/reload-plugins` 나 새 세션, Codex 는 목록에 안 보이면 Codex 다시 시작.
Codex 에서 meta-harness 를 받았으면, 설치하지 못했어도 설치 필드에 남긴 임시 폴더의 경로도 적는다.
설치했거나 갱신했으면 알릴 것 필드에는 아래 둘을 반드시 적는다(자리는 지금 런타임의 것만):
- 하네스 구축을 시키면 프로젝트에 파일을 직접 만든다: Claude Code 는 `.claude/agents/`, `.claude/skills/`, `_workspace/`, Codex 는 `.agents/skills/`, `docs/harness/`, `_workspace/`, 역할 프로필을 만들면 `.codex/agents/`.
- 에이전트마다 컨텍스트를 따로 써서 단일 세션보다 토큰을 많이 쓴다.

## 함정
- **meta-harness 의 자동 정리**: 사용자 범위 설치가 `~/.claude/skills/harness` 같은 다른 런타임의 폴더도 지운다. `--dry-run` 없이 바로 깔지 않는다.
- **낮은 Python**: 3.6 이면 인스톨러가 `future feature annotations is not defined` 로 끝난다.
- **harness v1 의 글**: `TeamCreate` 를 부르는 예시와 flag 가 꼭 필요하다는 설명은 v1 의 것이다. 깔린 플러그인의 문서를 따른다.
- **라이선스 Apache-2.0**(둘 다): 연동·참조이지 banker 재배포가 아니다. 상류 references/를 verbatim 복사하지
  않고 설치된 플러그인 자체를 가리킨다.

ARGUMENTS: `[--scope user|project]` (Codex meta-harness 설치 범위; 기본 user)
