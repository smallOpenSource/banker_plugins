---
name: update-banker
description: "설치된 banker 를 최신 배포본으로 갱신. 세 채널(Claude Code 플러그인, npm 전역 CLI, Codex)은 따로 드리프트함. npm 전역 CLI 를 먼저 올려 최신 버전과 같을 때만 나머지 채널을 갱신하고, 채널마다 검증. 'update-banker'/'banker 업데이트'/'banker 최신화'/'banker 드리프트' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# update-banker: 설치된 banker 3채널 갱신 (Claude 플러그인·npm 전역 CLI·Codex)

banker 는 서로 다른 메커니즘의 채널 3개로 설치되고, 그 채널들은 **독립적으로 드리프트한다.**
이 스킬은 각 채널을 그 채널의 공식 경로로 끌어올리고, 갱신 여부를 exit code 가 아니라 **관측**으로 판정한다.
여기서 오작동의 대가는 나쁜 조언이 아니라 **설치본 손실**이다(Codex 경로가 sweep-then-copy 다).
그래서 아래의 순서 게이트와 금지 목록은 편의보다 우선한다. 답변은 한글(기술 토큰·경로·명령은 영문).

**런타임:** 축은 OS 가 아니라 **채널**이다. banker 는 dependencies 0 이고 설치가 파일 복사라 OS 분기가 사실상 없다.

- **Claude Code**: 플러그인 채널이 있다. 갱신 동사는 `claude plugin update`, 관측 지점은 `~/.claude/plugins/installed_plugins.json`(`CLAUDE_CONFIG_DIR` 이 있으면 그 폴더의 `plugins/installed_plugins.json`).
- **Codex CLI**: 설치 길이 둘이다. 갱신 방법이 다르다.
  - npm 길(`banker setup --codex`, 스킬 `$banker-<이름>`): npm 갱신 후 `banker setup --codex` 를 다시 돌린다. 이건 파괴적이다.
  - 플러그인 길(`codex plugin add banker@banker-plugins`, 스킬 `$banker:<이름>`): `codex plugin` 에 update 동사는 없지만 `codex plugin marketplace upgrade banker-plugins` 가 GitHub 의 새 판을 받아 설치된 플러그인도 바꾼다. Codex 는 세션을 시작할 때도 스스로 올린다(0.144.5 실측). 파괴적이지 않고 npm 과 무관하다.
- **양쪽 공통**: npm 전역 CLI 채널. 이게 Codex npm 길의 **상류**라 언제나 먼저다. Codex 플러그인 길의 상류는 GitHub 저장소라 npm 게이트를 받지 않는다.
- 이 스킬은 `target: both` 다. Codex 런타임에 `claude` 가 없거나 Claude 런타임에 `codex` 가 없는 것은 **정상 경로**다. 채널 부재는 스킵이지 에러가 아니다.
- **"채널 부재" 는 두 가지다.** (a) 런타임이 없다(`command -v claude` 실패), (b) 런타임은 있는데 **banker 플러그인이 설치돼 있지 않다.** `command -v` 는 (a) 만 잡는다. Codex 주력 + Claude Code 설치됨 + banker 플러그인 미설치인 머신이 실재하고, 거기서 (b) 를 스킵으로 처리하지 않으면 프로브가 예외로 죽는다. 둘 다 스킵이다.

## When to use
- 새 배포본이 나와 설치본을 끌어올릴 때.
- 최신 배포본에 있어야 할 banker 스킬이 런타임에 안 보일 때(드리프트 의심).
- 채널 간 상태가 갈렸는지 확인하고 정렬할 때.
- 사용자가 `update-banker`/`banker 업데이트`/`banker 최신화`/`banker 드리프트` 라고 할 때.

## When NOT to use
- **최초 설치**. 그건 `banker setup` 또는 `/banker:setup` 소관이다.
- **OMC/OMX 갱신**. `setup-omc`(Codex 는 `setup-omx`) 소관이다. banker 는 그 버전을 대신 고정하지 않는다.
- **깨진 설치 되살리기**. 갱신이 아니다. 아래 "복구" 절을 보고, 확인을 받고 진행한다.
- 스킬 하나만 고치고 싶을 때. 갱신 단위는 채널 전체다.
- 3채널이 아닌 경로(로컬 clone 을 직접 가리키는 개발 설치 등). 그건 이 스킬의 모델 밖이다.

## 채널 3개 (진짜 축)

| 채널 | 메커니즘 | 갱신 경로 | 관측 지점 |
|---|---|---|---|
| Claude 플러그인 | 마켓플레이스 등록 후 플러그인 설치 | `claude plugin update banker@banker-plugins` | `~/.claude/plugins/installed_plugins.json`. `CLAUDE_CONFIG_DIR` 이 있으면 그 폴더의 것 |
| npm 전역 CLI | npm 레지스트리에서 전역 prefix 로 설치 | `npm i -g @kaydash9999/banker-plugins@latest` | `banker --version` |
| Codex (npm 길) | npm 패키지에서 `~/.codex/skills` **와 `~/.codex/prompts`** 로 복사 | `banker setup --codex` | `ls ~/.codex/skills` **와** `ls ~/.codex/prompts` |
| Codex (플러그인 길) | GitHub 마켓플레이스 스냅샷을 `~/.codex/plugins/cache/banker-plugins/banker/<판>/` 에 둠 | `codex plugin marketplace upgrade banker-plugins` | `ls ~/.codex/plugins/cache/banker-plugins/banker/` |

이 글의 `~/.claude` 는 `CLAUDE_CONFIG_DIR` 이 있으면 그 폴더고, `~/.codex` 는 `CODEX_HOME` 이 있으면 그 폴더다. Codex 의 두 길을 함께 두면 스킬이 `$banker-<이름>` 과 `$banker:<이름>` 으로 겹치고 훅도 두 번 돈다. 둘 다 보이면 보고에 적고 하나만 두라고 안내한다(npm 길 빼기 `banker uninstall --codex`, 플러그인 빼기 `codex plugin remove banker@banker-plugins`). 이 스킬이 대신 지우지는 않는다.

세 채널은 다른 갱신 동사를 쓰고 각자의 값을 가진다. 한 채널을 갱신해도 나머지는 그대로다. 실제로 세 값이 모두 다른 상태가 관측된다.

**결합 각주:** 저장소까지 항상 독립인 것은 아니다. `banker setup --claude` 는 `claude plugin marketplace add <PKG_ROOT>` 로 **npm 패키지 디렉터리 자신**(전역 설치면 `$(npm root -g)/@kaydash9999/banker-plugins`)을 마켓플레이스로 등록한다(bin/banker.js). 그 경로로 설치한 사용자에게 Claude 채널의 상류는 npm 전역 디렉터리이고, 두 채널은 결합된다. 위험은 아니다. npm 을 먼저 올리면 마켓플레이스 소스도 함께 전진하므로 순서 게이트가 오히려 강화된다. 다만 "완전 독립" 을 전제로 추론하지는 마라.

**OS 각주:** OS 가 실제로 걸리는 지점은 npm 전역 prefix 하나다. `npm i -g` 가 EACCES 로 실패하면 `sudo` 로 넘기지 말고 사용자 소유 prefix 로 옮긴 뒤(`npm config set prefix ~/.local`) `PATH` 에 `<prefix>/bin` 이 있는지 확인한다. 나머지는 OS 무관이다.

## 절대 금지

**1. `claude plugin install` 로 갱신하지 마라.**
- 이미 설치된 플러그인을 업그레이드하지 못한다. `--force`/`--upgrade` 같은 옵션은 없다.
- 정확히 말하면 "설치돼 있으면 항상 no-op" 이 아니라 **"의존성이 온전하면 no-op"** 이다. 의존성이 미충족이면 early return 을 건너뛰고 실제 설치로 진행한다. 즉 동작이 상태에 따라 갈려서, 갱신 수단으로는 신뢰할 수 없다.
- 실질 위험은 사람이 출력을 오독하는 게 아니라 **exit 0 으로 인한 자동화의 silent pass** 다. 성공 표시와 함께 exit 0 을 주므로 CI·스크립트는 갱신이 일어난 것으로 통과시킨다. 통제 실험에서 동일한 stale 상태에 대해 install 은 버전을 그대로 뒀고 update 만 전진했다.

**2. `claude plugin marketplace remove banker-plugins` 를 쓰지 마라.**
- 그 마켓플레이스에서 설치한 플러그인을 **전부 언인스톨한다.** 갱신 수단이 아니라 파괴 수단이다.
- 주의: banker 자신의 `banker uninstall --claude` 가 `plugin uninstall` 에 이어 이 `marketplace remove` 를 **포함한다**(bin/banker.js). 갱신 맥락에서 `banker uninstall` 을 부르지 마라.

**3. 맨 `npm update -g` 를 쓰지 마라. 패키지 스코프로만 간다.**
- 전역에 설치된 무관한 패키지까지 전부 끌어올린다. 그중 네이티브 모듈을 가진 것이 재빌드에 실패하면 banker 와 아무 상관 없는 이유로 전역 설치 상태가 망가진다.
- 반대 방향의 거짓말도 하지 마라: banker 자체는 dependencies 0 이라 컴파일이 없다. **빌드 도구·툴체인 준비를 요구하는 절차를 넣으면 그건 거짓이다.**

**4. `~/.claude/plugins/cache/` 를 `rm -rf` 하지 마라.**
- 캐시에 구버전이 공존하는 것은 **관측 대상이지 조치 대상이 아니다.** 갱신 의미론 밖이다. Claude Code 는 교체된 판 폴더에 `.orphaned_at` 을 쓰고, 14일이 지나고 그 판을 쓰는 세션이 없으면 그 폴더를 스스로 지운다(2.1.299 에서 확인). 링크로 된 판 폴더(OMC 의 옛 판 경로 등)는 표시하지도 지우지도 않는다.
- 발견하면 보고만 한다. 손대지 않는다.

## 워크플로

### 0. 관측 (추정 금지)
여기서 찍은 값이 4단계 검증의 before 다. 먼저 어떤 채널이 이 머신에 실재하는지 판정한다.

```bash
in15() { "$@" & p=$!; ( sleep 15 && kill "$p" ) > /dev/null 2>&1 & k=$!; wait "$p" 2>/dev/null; r=$?; kill "$k" 2>/dev/null; wait "$k" 2>/dev/null; [ "$r" = 143 ] && echo "15초 안에 끝나지 않아 멈춤(패킷을 버리는 망일 수 있음)"; return "$r"; }
in15 sh -c 'cd ~ && exec npm ping --fetch-retries=0 --fetch-timeout=10000 --no-update-notifier'; P=$?   # 레지스트리 도달 확인(이름 풀이가 실패하면 1초 안에, 패킷을 버리는 망이면 15초 감시에서 멈춤)
command -v claude >/dev/null && echo "claude: present" || echo "claude: absent (Claude 채널 스킵)"
# Claude 플러그인의 판. 4단계 프로브 1 과 같은 명령
node -e "const f=(process.env.CLAUDE_CONFIG_DIR||require('os').homedir()+'/.claude')+'/plugins/installed_plugins.json';
let j;try{j=JSON.parse(require('fs').readFileSync(f,'utf8'))}catch{console.log('absent');process.exit(0)}
const e=j.plugins&&j.plugins['banker@banker-plugins'];
console.log(e&&e[0]?e[0].version:'absent (Claude 채널 미설치 -> 스킵)')"
command -v codex  >/dev/null && echo "codex: present"  || echo "codex: absent (Codex 채널 스킵)"
command -v banker >/dev/null && banker --version || echo "banker: absent"
command -v codex  >/dev/null && in15 codex plugin list 2>/dev/null | grep -E '^banker@[^ ]+ +installed, enabled' || echo "codex plugin: absent (플러그인 길 스킵)"   # 켜진 banker@<마켓플레이스>와 판
[ "$P" = 0 ] && (cd ~ && npm view @kaydash9999/banker-plugins version --fetch-retries=0 --fetch-timeout=10000)
```

레지스트리에 닿지 못하면(`npm ping` 의 종료 코드가 0 이 아님) "레지스트리에 닿지 못함. 최신 판을 알 수 없어 어느 채널도 바꾸지 않음" 으로 보고하고, 어느 채널도 바꾸지 않고 멈춘다. 단 2b(효과 없는 다른 플러그인 지우기)는 로컬 파일만 보므로 멈추기 전에 한다. `--check` 도 드리프트를 판정하지 않고 같은 보고로 끝낸다.

- `npm` 이 없으면(명령 없음, 종료 코드 127) 레지스트리 문제가 아니다. "npm 없음. 최신 판을 알 수 없어 어느 채널도 바꾸지 않음" 으로 보고하고 같은 이유로 멈춘다.
- `npm ping` 과 `npm view` 는 홈 폴더에서 부른다. 지금 폴더에 있는 프로젝트의 `.npmrc` 가 정한 레지스트리와 토큰을 따르지 않게 하려는 것이다. Windows PowerShell 에서는 `Push-Location ~` 뒤에 부르고 `Pop-Location` 으로 돌아온다.
- `npm ping` 은 15초 감시(`in15`) 안에서 부르고, `npm view` 는 ping 이 0 으로 끝났을 때만 부른다. 패킷을 버리는 망에서 npm 은 연결에 시간 제한을 두지 않아(`--fetch-timeout` 은 받는 중의 쉼만 잰다) OS 의 연결 재시도가 끝날 때까지 기다린다(Rocky 8.10 실측 130초). 15초 안에 끝나지 않으면 `15초 안에 끝나지 않아 멈춤(패킷을 버리는 망일 수 있음)` 과 종료 143 이다. PowerShell 에는 감시를 두지 않는다(Windows 의 연결 시간 제한은 약 21초로 알려져 있다. 미실측).

- **`npm view` 는 이 확인을 대신하지 못한다.** npm 캐시에 옛 값이 있으면 레지스트리에 닿지 못해도 그 값을 종료 0 으로, 경고 없이 낸다(`--prefer-online`, `--offline` 도 같다). `--fetch-retries=0` 은 실패까지의 약 70초 대기만 없앤다.
- 사내 미러가 `npm ping` 에 답하지 않으면, 빈 임시 캐시로 한 번 더 묻고 그 값으로 판정한다. 캐시가 비어 있어 옛 값이 나올 수 없다. 이것도 실패하면 위처럼 멈춘다. ping 이 15초 감시에 걸려 멈췄으면(종료 143) 이 확인은 하지 않는다. 같은 레지스트리라 같은 시간을 또 기다린다.

```bash
(cd ~ && T=$(mktemp -d) && echo "임시 폴더: $T" && npm view @kaydash9999/banker-plugins version --fetch-retries=0 --fetch-timeout=10000 --cache "$T" --no-update-notifier)
```

찍힌 임시 폴더는 판정한 뒤 따로 지운다(`rm -rf "<찍힌 경로>"`). 한 명령에 묶으면 `codex exec` 가 전체를 거절한다. 지우기가 거절되면 그 경로만 보고하고 이어 간다.

Claude 플러그인이 있는지는 위 `node -e` 명령이 찍은 값으로만 말한다. `~/.claude` 를 직접 열어 보고 없다고 하지 않는다(설정 폴더를 `CLAUDE_CONFIG_DIR` 로 옮긴 PC 가 있다). PowerShell 에서도 이 명령을 그대로 돌린다.

부재한 채널은 그 자리에서 "스킵" 으로 확정한다. 없는 채널을 되살리려 들지 마라(그건 설치지 갱신이 아니다).

### 1. npm 먼저 (순서 게이트)
이 스킬의 핵심 안전장치다. **순서를 바꾸지 마라.**

```bash
npm i -g @kaydash9999/banker-plugins@latest
banker --version
(cd ~ && npm view @kaydash9999/banker-plugins version --fetch-retries=0 --fetch-timeout=10000)
```

두 값이 **일치할 때만** 다음 단계로 간다. 불일치면 **즉시 중단**하고 보고한다. 우회하지 마라.

**이유:** `banker setup --codex` 는 copy 전에 `sweepCodexArtifacts()` 로 `~/.codex/skills` **와 `~/.codex/prompts`** 에서 banker 가 설치한 것을 **먼저 지운다**(`skills` 와 `prompts` 두 디렉터리를 돈다. 0.34.0 까지는 이름이 `banker-` 로 시작하면 모두 지웠다). 구버전 bin 으로 실행하면 sweep 은 현재 설치분을 지우고, 복원은 **그 구버전 매니페스트에 있는 개수만큼만** 한다. 차액은 조용히 사라지고 종료 코드는 성공이다.

**폭발 반경은 두 축 모두다.** 스킬만 세면 프롬프트 소실이 구조적으로 안 보인다. 프롬프트는 매니페스트의 `type: command` 중 **`target: both` 인 것만** 복원된다. 그러니 세야 할 것은 raw command 엔트리 수가 아니라 **복원 대상 수**다. 구버전 매니페스트의 복원 대상 command 가 0 이면 게이트를 우회한 순간 **프롬프트 손실률은 100%** 다(엔트리가 있어도 `target` 이 `both` 가 아니면 복원되지 않는다).

PATH 의 `banker` 가 구버전인데 레지스트리 latest 가 앞서 있는 상태는 가설이 아니다. 실측 사례:

```
설치분 (~/.codex)          : skills 41, prompts 2
PATH 의 banker             : 0.2.0   (구버전)
레지스트리 latest          : 0.6.0
0.2.0 매니페스트의 복원량  : skills 18, commands 0
```

게이트 없이 그 구버전 bin 으로 `setup --codex` 를 돌리면 sweep 43개(skills 41 + prompts 2) 뒤 복원은 18개뿐이다. **스킬 23개 소실 + 프롬프트 2개 전량 소실**, 종료 코드는 0. 스킬 축만 보는 프로브는 앞의 23 만 보고 프롬프트 100% 소실을 놓친다. 그래서 프로브 3 은 축이 둘이다.

불일치의 흔한 원인은 설치 실패가 아니라 배선이다. 단정하기 전에 확인하라.
- PATH 에 다른 prefix 의 `banker` 가 앞서 있다: `command -v banker`, `npm root -g`.
- 셸이 옛 경로를 캐시했다: `hash -r`.
- `npm i -g` 가 권한 문제로 조용히 실패했다: 위 OS 각주.

### 2. Claude 플러그인 채널
`claude` 가 없으면 스킵이다. 에러가 아니다.

```bash
claude plugin update banker@banker-plugins
```

- Claude Code 2.1.296 의 옵션은 `-s/--scope`(`user`|`project`|`local`|`managed`, 기본 auto-detect), `--json`(사람용 문구 대신 기계용 결과 한 줄), `-y/--yes`, `--accept-command <sha256>`, `-h/--help` 다. help 문구는 "Update a plugin to the latest version (restart required to apply)".
- `-y` 와 `--accept-command` 는 마켓플레이스가 선언한 설치 명령(command 원천이나 headersHelper)을 승인할 때만 쓴다. banker 마켓플레이스는 원천이 저장소 폴더(`"source": "."`)라 선언한 명령이 없어 둘 다 필요 없다.
- **옵션은 문서가 아니라 live `--help` 가 정본이다.** 공식문서의 옵션표는 실제 CLI 보다 뒤처져 있다(`plugin install` 의 `--config` 누락 확인). 옵션을 쓰기 전에 `claude plugin update --help` 로 확인하라.
- `<plugin>` 은 bare name(`banker`) 또는 `plugin@marketplace`(`banker@banker-plugins`) 둘 다 받는다. 마켓플레이스가 여럿이면 후자로 특정한다.
- **반영에는 재시작이 필요하다**(help 가 명시). 재시작 전 관측이 옛 값인 것은 실패가 아니다.
- **마켓플레이스를 따로 갱신할 필요는 대개 없다.** `claude plugin update` 가 마켓플레이스 복제본부터 새로 받는다. 단 그 마켓플레이스를 30초쯤 안에 등록했거나 갱신했으면 다시 받지 않고, 새 판이 있어도 `already at the latest version` 으로 끝난다(Claude Code 2.1.358, git 원천 실측: 25초 전이면 그대로, 45초 전이면 새 판). 4단계 프로브가 전진을 보이지 않으면 `claude plugin marketplace update banker-plugins` 를 돌리고 `claude plugin update banker@banker-plugins` 를 **다시** 돌린 뒤 그 사실을 보고한다. 마켓플레이스 갱신 단독으로는 설치본이 바뀌지 않는다(카탈로그만 새로 받음).

### 2b. 효과 없는 다른 플러그인 지우기 (Claude Code)
banker 는 다른 플러그인 `humanize-korean@im-not-ai`(마켓플레이스 `epoko77-ai/im-not-ai`)의 스킬 `humanize`, `humanize-redo`, `humanize-scan` 을 효과가 없어 지우기로 했다(윤문은 banker 의 `humanizer`). 플러그인에서 스킬만 골라 지울 수 없으므로 플러그인째 지운다. `claude` 가 없거나 그 플러그인이 없으면 아무것도 하지 않는다. 로컬 파일과 `claude plugin uninstall` 만 쓰므로 네트워크가 없어도 된다(0단계가 레지스트리 때문에 멈출 때도 이 단계는 한다).

```bash
node -e "const f=(process.env.CLAUDE_CONFIG_DIR||require('os').homedir()+'/.claude')+'/plugins/installed_plugins.json';
let j;try{j=JSON.parse(require('fs').readFileSync(f,'utf8'))}catch{console.log('absent');process.exit(0)}
const e=(j&&j.plugins&&j.plugins['humanize-korean@im-not-ai'])||[];
console.log(e.length?e.map(x=>x.scope+(x.projectPath?' '+x.projectPath:'')).join('\n'):'absent')"
```

나온 줄마다 그 범위(scope)를 확인하고 처리한다.

| 범위 | 처리 |
|---|---|
| `user` | 홈 폴더에서 `in60 claude plugin uninstall humanize-korean@im-not-ai --scope user` |
| `local` | 그 줄의 프로젝트 폴더에서 `in60 claude plugin uninstall humanize-korean@im-not-ai --scope local`(폴더가 없으면 명령만 보고) |
| `project` | 지우지 않는다. 그 프로젝트의 공유 설정(`.claude/settings.json`, 대개 git 에 있음)을 바꾸기 때문이다. 명령(`<폴더> 에서 ... --scope project`)만 보고한다 |
| `managed` | 지우지 않는다. 관리자 설정이다. 그 사실만 보고한다 |

- `in60` 은 0단계의 `in15` 와 같고 60초를 기다린다(`banker setup --claude` 와 같은 제한). 끝나지 않으면 멈췄다고 보고하고 다음 단계로 간다. 실측(가짜 HOME, 네트워크 없음)은 0.5초였다.

```bash
in60() { "$@" & p=$!; ( sleep 60 && kill "$p" ) > /dev/null 2>&1 & k=$!; wait "$p" 2>/dev/null; r=$?; kill "$k" 2>/dev/null; wait "$k" 2>/dev/null; [ "$r" = 143 ] && echo "60초 안에 끝나지 않아 멈춤"; return "$r"; }
```

- `claude plugin marketplace remove im-not-ai` 는 하지 않는다. 마켓플레이스 등록은 그대로 둔다.
- 지운 뒤 위 명령을 다시 돌려 그 범위가 사라졌는지 본다(관측으로 판정). 종료 코드로 판정하지 않는다.
- `banker setup --claude` 도 같은 일을 하고, 이 단계 없이 자동 업데이트로 새 판을 받은 사용자에게는 Claude Code 의 SessionStart 훅(`hooks/retired-notify.mjs`)이 이 플러그인이 있을 때 한 번 지우는 명령을 알린다(훅은 지우지 않는다).
- Codex 에는 해당이 없다. 그 저장소의 Codex 설치(`install.sh --codex-only`)는 `~/.codex/skills/humanize-korean` 하나뿐이고 세 스킬이 없다.

### 2c. gptaku-core 의 py.sh 를 Python 3.8 이상으로 (Claude Code, Codex)
gptaku-core 0.2.2 부터 훅은 `sh hooks/py.sh <스크립트>` 로 돈다. `py.sh` 는 `python3`, `python`, `py -3` 순서로 major 버전이 3 이상인지만 본다. RHEL8, Rocky8 은 `/usr/bin/python3` 가 3.6 이라 먼저 잡히고, `hooks/routes.py` 의 `:=` 때문에 SessionStart, UserPromptSubmit 훅이 `SyntaxError: invalid syntax` 로 실패한다. banker 가 그 검사를 `sys.version_info < (3, 8)` 로 고친다. 1단계 게이트를 통과한 `banker` 로 실행한다. gptaku-core 가 없으면 아무것도 찍지 않는다.

```bash
banker gptaku-patch
```

- 대상은 Claude Code 의 설치 폴더(`installed_plugins.json` 의 `gptaku-core@*`)와 같은 `gptaku-core` 폴더 아래의 다른 판, Codex 의 `<CODEX_HOME>/plugins/cache/<마켓>/gptaku-core/<판>` 이다. gptaku-core 0.3.0 부터 같은 `hooks.json` 과 `py.sh` 로 Codex 에도 설치된다. 훅 명령 글은 바뀌지 않아 Codex `/hooks` 신뢰도 그대로다. Codex 쪽 줄은 `Codex gptaku-core ...` 로 나온다.
- 새 글을 `py.sh.banker-new` 에 써서 그것으로 `session_rule.py`, `router.py` 를 돌려 본 뒤 통과할 때만 `py.sh` 로 바꾼다. 도중에 끊겨도 `py.sh` 는 원본이거나 검증된 글이다.

| 줄 | 뜻 |
|---|---|
| `ok  gptaku-core <판> py.sh 패치 적용` | 고쳤고 두 훅이 종료 0, `SyntaxError` 없음. 원본은 `py.sh.bankerbak` |
| `skip  gptaku-core <판> py.sh 적용됨` | 이미 3.8 이상을 검사함 |
| `skip  gptaku-core <판> py.sh 모양 다름` | 바꿀 글이 정확히 한 번 있지 않음(업스트림이 바뀜). 고치지 않음. 새 규칙이 필요한지 사람이 판단 |
| `skip  gptaku-core <판> py.sh 없음` | 그 판에는 `py.sh` 가 없음(0.2.1 이하는 `python3` 를 바로 부름) |
| `skip  ... Python 3.8 이상 없음 ...` | `python3`, `python`, `py -3` 가운데 3.8 이상이 없어 고치지 않음. `setup-python` 으로 설치한 뒤 다시 실행 |
| `skip  ... sh 가 PATH 에 없어 검증할 수 없음` | 검증할 수 없어 고치지 않음(Windows 의 cmd, PowerShell). Git Bash 의 `sh` 가 PATH 에 있는 셸에서 다시 실행 |
| `skip  ... 검증할 훅 스크립트 없음` | 고치지 않음. 그 줄을 보고 |
| `skip  ... py.sh 시간 안에 확인하지 못해 고치지 않음 (...)` | 이 명령에서는 Python 이 5초 안에 답하지 않았거나 검증이 15초 안에 끝나지 않음(훅에서는 1.5초, 3초). 고치지 않음. 그 Python 이 정상인지 확인하고 그 줄을 보고 |
| `skip  ... py.sh 쓰지 않음 (링크임)` 등 | `py.sh`, 백업, 임시 파일 자리가 링크이거나 일반 파일이 아님. 고치지 않음 |
| `fail  gptaku-core <판> 검증 실패, py.sh 는 원본 그대로 (...)`, `fail  ... 고치지 못함 (...)` | `py.sh` 는 원본 그대로. 그 줄을 그대로 보고 |

- 판정은 줄과 끝의 `결과: 실패 N건` 으로 한다. 진단만 하려면 `--check`(`need ...` 줄), 되돌리려면 `--revert`(바꾼 글을 되바꾸고 백업과 같으면 백업을 지움. 패치가 없고 백업과 글이 다르면 덮지 않음).
- gptaku-core 는 banker 와 따로 업데이트된다. Claude Code 의 SessionStart 훅(`hooks/gptaku-pypatch.mjs`)이 세션마다 설치된 판을 보고 고친다(3.5초 안, 옛 판과 Codex 설치본은 이 명령이 다룸). 고쳤을 때, 실패했거나 시간 안에 확인하지 못했을 때(같은 글은 한 번 알리고 하루 뒤 다시 시도), Python 3.8 이상이 없을 때(한 번 알리고 다음 세션에도 다시 찾음)만 한 줄 알린다. 앞 판이 시간을 써서 시작하지 못한 판은 알리지 않고 다음 세션에 바로 한다. `BANKER_NO_GPTAKU_PATCH=1` 이면 훅은 아무것도 하지 않는다.
- `banker` 는 root 로 돌지 않는다. root 로 Claude Code 를 쓰는 서버에서는 이 명령이 거부되고, 훅이 고친다.
- Codex 에서 돌리면 `~/.claude` 와 `~/.codex` 쓰기라 샌드박스 밖 실행 승인이 필요하다(`--check` 는 승인 없이 된다).

### 3. Codex 채널
`codex` 가 없으면 스킵이다. 에러가 아니다. **1단계 게이트를 통과하지 않았다면 이 단계에 진입하지 마라.**

`banker setup --codex` 는 sweep-then-copy 라 파괴적이다. 반드시 아래 순서로 간다.

1. 계획만 낸다. 아무것도 바꾸지 않는다.

```bash
banker setup --codex --dry-run
```

2. 지울 것과 복사할 것의 수, 사라질 이름, 그대로 남을 이름을 사용자에게 보이고 실행할지 묻는다. **답을 받기 전에는 3을 하지 않는다. 물을 도구가 없으면 여기서 턴을 끝낸다.** dry-run 에 손실이 없어도 묻는다. 갱신해 달라는 요청만으로는 확인이 아니다. 사용자가 이 실행을 이미 확인했거나 확인 없이 하라고 했으면, 묻지 않고 계획을 보인 뒤 3으로 간다.
3. 실행한다.

```bash
banker setup --codex
```

- **dry-run 은 `swept N ...` 요약줄을 출력하지 않는다.** 그 줄은 실제 삭제를 세는 카운터에 걸려 있어 dry-run 경로에서는 발화하지 않는다. 개별 `[dry-run] sweep <경로>` 줄만 나온다. `grep -c 'swept'` 로 세려 하지 마라. 0 이 나온다.
- **축을 섞지 마라.** raw sweep 줄은 skills 와 prompts 가 **혼합**이고 copy 요약줄은 `→ N skills ..., M prompts` 로 **분리** 출력이라, 그대로 비교하면 사과 대 오렌지다. 축을 맞춰 센다. 경로 구분자는 Windows 에서 `\` 라 둘 다 받는다:

```bash
banker setup --codex --dry-run | grep '\[dry-run\] sweep' | grep -c '[\\/]skills[\\/]'    # sweep 대상 skills
banker setup --codex --dry-run | grep '\[dry-run\] sweep' | grep -c '[\\/]prompts[\\/]'   # sweep 대상 prompts
banker setup --codex --dry-run | grep -E '→ [0-9]+ skills'                        # copy 대상 skills·prompts
```

- **축별로** copy 수가 sweep 수보다 작으면 그 차액은 이번 갱신으로 사라진다. 1단계 게이트를 통과하지 않은 상태라면 그건 소실이다. 실행하지 말고 1단계로 돌아가라.
- 게이트를 통과한 상태의 차액이라도 **이름을 확인한다.** 0.34.1 부터 sweep 은 banker 가 설치했던 이름만 지운다(지금 배포본의 이름과 `codex/manifest.json` 의 `retired`).
  - `skills this version no longer has, removed: ...` 줄의 이름은 새 판에 없는 옛 스킬이다. 보고에 그대로 적는다.
  - `left as it is (banker did not install it): ...` 줄은 사용자가 손수 만든 `banker-*` 라 그대로 남은 것이다. 지우지 않고 보고에 적는다.
  - PATH 의 `banker` 가 0.34.0 이하면 손수 만든 `banker-*` 도 지운다. 1단계 게이트를 먼저 통과한다.
- `--scope project` 는 `./.codex` 를 대상으로 한다. 기본은 `user`(`~/.codex`).
- 스킬은 `~/.codex/skills/banker-<name>/` 으로, 커맨드는 `~/.codex/prompts/banker-<name>.md` 로 설치된다. 스킬은 프론트매터 name 이 디렉터리명과 일치하도록 재작성된다. `~/.codex/AGENTS.md` 는 건드리지 않는다.

### 3b. Codex 플러그인 길
`codex plugin: absent` 면 스킵이다. 0단계가 보인 `banker@<마켓플레이스>` 의 마켓플레이스 이름을 아래 `banker-plugins` 자리에 쓴다. 이 길은 npm 게이트를 받지 않는다(상류가 GitHub 다). 지우고 다시 복사하지 않으므로 dry-run 단계가 없다.

```bash
codex plugin marketplace upgrade banker-plugins
ls "${CODEX_HOME:-$HOME/.codex}/plugins/cache/banker-plugins/banker/"
```

- 설치된 플러그인 폴더가 새 판 이름으로 바뀌면 전진이다(옛 판 폴더는 Codex 가 지운다). 반영은 Codex 를 다시 연 뒤다.
- 마켓플레이스 이름이 다르면(`codex plugin marketplace list` 로 확인) 그 이름을 쓴다.
- 훅 신뢰는 명령 글에 묶여 있어 판이 바뀌어도 대개 그대로다. `/hooks` 에 banker 훅이 신뢰 필요로 보이면 그 사실만 보고한다.

### 4. 검증 (보고 의무)
**exit code 로 판정하지 마라.** `claude plugin install` 이 아무것도 안 하고 exit 0 을 주는 것이 정확히 그 이유다.
판정은 0단계와 **동일한 3-프로브를 재실행**해 before/after 를 비교하는 것으로만 한다.

**"단일 banker 버전" 이라는 개념을 쓰지 마라.** 채널 3개는 각자의 값을 가지며, 정상적으로 서로 다를 수 있다. 보고는 채널별로 한다.

프로브 1, Claude(`jq` 에 의존하지 않는다. 없을 수 있다. Node 는 banker 가 이미 요구한다).
**부재 내성이 필수다.** `command -v claude` 는 런타임만 보므로, 런타임이 있어도 플러그인 키가 없을 수 있다. 아래는 파일 부재·키 부재를 모두 스킵으로 보고하고 정상 종료한다:
```bash
node -e "const f=(process.env.CLAUDE_CONFIG_DIR||require('os').homedir()+'/.claude')+'/plugins/installed_plugins.json';
let j;try{j=JSON.parse(require('fs').readFileSync(f,'utf8'))}catch{console.log('absent');process.exit(0)}
const e=j.plugins&&j.plugins['banker@banker-plugins'];
console.log(e&&e[0]?e[0].version:'absent (Claude 채널 미설치 -> 스킵)')"
```
`absent` 이 나오면 Claude 채널은 스킵이다. 실패가 아니다.

프로브 2, npm(두 값이 같아야 한다):
```bash
banker --version
(cd ~ && npm view @kaydash9999/banker-plugins version --fetch-retries=0 --fetch-timeout=10000)
```

프로브 3, Codex. **축이 둘이다**(skills, prompts). 각각 설치분과 매니페스트를 대조한다. 스킬만 세면 프롬프트 소실을 못 본다. skills 에는 Codex 전용 스킬과, 스킬로도 깔리는 커맨드가 함께 들어간다. 수만 보지 말고 이름을 대조한다:
```bash
C="${CODEX_HOME:-$HOME/.codex}"
M="$(npm root -g)/@kaydash9999/banker-plugins/codex/manifest.json"
node -e "const [,m,c]=process.argv,s=require(m).surfaces.filter(x=>x.target!=='claude-only');
const names=a=>a.length?a.join(', '):'없음';
const show=(d,want)=>{let have=[];try{have=require('fs').readdirSync(c+'/'+d).filter(n=>n.startsWith('banker-'))}catch{}
console.log(d+': 설치 '+have.length+', 매니페스트 '+want.length);
console.log('  매니페스트에 없는 설치 이름: '+names(have.filter(n=>want.includes(n)===false)));
console.log('  빠진 이름: '+names(want.filter(n=>have.includes(n)===false)))};
show('skills',s.map(x=>'banker-'+(x.codexName||x.name)));
show('prompts',s.filter(x=>x.type==='command'&&x.target==='both').map(x=>'banker-'+x.name+'.md'))" "$M" "$C"
```

- `매니페스트에 없는 설치 이름`: 갱신 뒤에도 남으면 사용자가 손수 만든 `banker-*` 다. 지우지 않고 이름을 보고한다.
- `빠진 이름`: 갱신 뒤에도 있으면 그 축은 전진이 아니다. 이름을 그대로 보고한다.

보조로 `banker doctor` 가 디스크 카운트와 매니페스트 카운트를 나란히 찍어준다. **다만 프롬프트 카운트가 없어 프로브 3 을 대체하지 못한다.** 스킬 축의 교차 확인용으로만 쓴다.

프로브 4, Codex 플러그인 길(판 폴더 이름이 설치된 판이다):
```bash
ls "${CODEX_HOME:-$HOME/.codex}/plugins/cache/banker-plugins/banker/" 2>/dev/null || echo "absent (플러그인 길 미설치 -> 스킵)"
```

보조 프로브(디스크 상태가 아니라 런타임이 실제로 발견한 표면을 본다. 인증 불필요):
```bash
codex debug prompt-input </dev/null | grep -oE 'banker-[a-z0-9_-]+' | sort -u | wc -l   # npm 길
codex debug prompt-input </dev/null | grep -oE 'banker:[a-z0-9_-]+' | sort -u | wc -l   # 플러그인 길
```

보고 형식(채널별 before 에서 after 로. 아래는 예시):
```
Claude 플러그인 : 0.6.0 -> 0.7.0             전진
npm 전역 CLI    : 0.2.0 -> 0.7.0             전진
Codex skills    : 41 -> 48 (매니페스트 48)   전진
Codex prompts   : 2 -> 2   (매니페스트 2)    유지
Codex 플러그인  : 0.6.0 -> 0.7.0             전진
humanize-korean : user, local -> 없음        지움 (project 1곳은 명령만 안내)
```

- **Codex 는 skills 와 prompts 를 반드시 두 줄로 적는다.** 한 줄로 뭉개면 프롬프트 소실이 보고에서 사라진다. 수는 갱신 전후에 프로브 3 이 찍은 값을 그대로 옮기고, 빼거나 더해 다시 계산하지 않는다. 매니페스트에 없는 설치 이름은 괄호에 적는다(예: `90 -> 91 (매니페스트 90, 그 밖 banker-mine)`).
- 스킵한 채널은 "스킵(런타임 없음)" 또는 "스킵(플러그인 미설치)" 으로 적는다. 성공으로도 실패로도 적지 마라.
- 전진하지 않은 채널이 있으면 그대로 적는다. 가짜 성공 금지.
- Claude 채널이 재시작 전이면 "재시작 대기" 로 적는다.
- 캐시에서 구버전을 봤으면 관측 사실로만 적는다(조치하지 않는다).
- `humanize-korean` 줄은 2b 의 전후 범위를 적는다. 설치돼 있지 않았으면 "없음(할 일 없음)", 남긴 범위는 그 까닭과 명령을 적는다.

## 복구 (갱신이 아니다)
여기는 **깨진 설치를 되살리는** 영역이다. 갱신이 목적이면 오지 마라. 갱신 절차가 복구 절차로 미끄러지는 것이 이 스킬의 대표적 사고 경로다.

- 3채널이 모두 전진했는데도 런타임이 옛 표면을 보이면: **먼저 재시작한다**(help 가 명시한 조건). 그것으로 대부분 끝난다.
- 재시작 후에도 남으면 그건 갱신 실패가 아니라 설치 손상이다. 이 스킬의 범위 밖이다. 채널별 공식 설치 경로(`banker setup` / `/banker:setup`)로 **재설치**를 제안하되, 재설치는 갱신이 아니므로 **실행 전에 확인을 받는다.**
- 복구라 해도 위 "절대 금지" 는 그대로 적용된다. 특히 `marketplace remove` 와 캐시 삭제는 복구 수단으로도 제안하지 마라.

## 함정
- **3채널을 하나로 뭉개는 것.** "banker 버전" 이라는 단일 값은 없다.
- **exit 0 을 성공으로 읽는 것.** 이 도메인에서 종료 코드는 신호가 아니다. 관측만이 신호다.
- **낡은 npm 캐시 값을 최신으로 읽는 것.** 레지스트리에 닿지 못해도 `npm view` 는 캐시의 옛 값을 종료 0 으로 낸다. 0단계의 `npm ping` 이 실패하면 멈춘다.
- **순서를 바꾸는 것.** Codex 를 npm 보다 먼저 돌리면 sweep 이 현재 설치분을 지우고 구버전 개수만 복원한다. `~/.codex/skills` 와 `~/.codex/prompts` **둘 다** 다. 이것이 이 스킬에서 데이터가 사라지는 유일하고 실재하는 경로다.
- **스킬만 세는 것.** 프롬프트 축을 빼면 구버전 매니페스트의 **복원 대상 command 가 0** 일 때 생기는 **프롬프트 100% 소실**을 구조적으로 볼 수 없다. `banker doctor` 도 프롬프트를 세지 않으므로 대체가 안 된다.
- **sweep 차액을 "배포본에서 빠진 것" 으로 단정하는 것.** 0.34.0 이하의 sweep 은 `banker-` 접두사만 봐서 사용자가 손수 만든 것도 지운다. 0.34.1 부터는 banker 가 설치했던 이름만 지우고 나머지는 `left as it is` 로 알린다. 출력의 이름을 그대로 제시하라.
- **dry-run 에서 `swept` 요약줄을 찾는 것.** 그 줄은 dry-run 에 없다. 개별 `[dry-run] sweep` 줄을 축별로 세라.
- **채널 부재를 실패로 처리하는 것.** `target: both` 라 한쪽 런타임에 다른 쪽 CLI 가 없는 게 정상이다. 런타임은 있는데 플러그인만 미설치인 경우도 부재다.
- **`banker --version` 이 옛 값인 것을 곧장 설치 실패로 단정하는 것.** PATH·셸 해시 캐시를 먼저 본다.
- **툴체인 준비를 요구하는 것.** banker 는 dependencies 0 이라 컴파일이 없다.
- **재시작 전 관측으로 실패를 선언하는 것.**
- **마켓플레이스 갱신을 설치본 갱신으로 착각하는 것.** `marketplace update` 는 카탈로그·리스팅만 건드린다.
- **DISPUTED 를 확정으로 승격하는 것.** 미결은 미결로 적는다.

## 원칙
- 순서 게이트가 최우선이다. npm 먼저, 일치 확인, 그다음 나머지. 불일치면 중단.
- 파괴적 단계는 dry-run 먼저, 확인 후 실행.
- 판정은 관측으로 한다. exit code 금지.
- 보고는 채널별로 한다. 하나의 값으로 뭉개지 않는다.
- 부재는 스킵이다. 에러가 아니다.
- 옵션의 정본은 live `--help` 다. 문서는 뒤처질 수 있다.
- 모르는 것은 DISPUTED 로 표기하고 관측 결과를 함께 보고한다. 확정처럼 쓰지 않는다.
- 갱신 의미론 밖(캐시 삭제·마켓플레이스 제거·재설치)은 하지 않는다. 필요하면 "복구" 로 분리해 확인을 받는다.

ARGUMENTS: [--check] [--claude|--npm|--codex] (없으면 3채널 전부: 관측 → npm 게이트 → 나머지 채널 → 3-프로브 검증)
- `--check`: 아무것도 변경하지 않는다. 0단계 관측 + 4단계 프로브만 돌려 채널별 드리프트를 보고한다. 2b 는 확인 명령만 돌려 설치 여부를 보고하고 지우지 않는다.
- `--claude` 는 2b 를 함께 한다. `--npm`, `--codex` 만이면 2b 를 하지 않는다.
- `--claude` / `--npm` / `--codex`: 해당 채널만 갱신한다. `--codex` 는 Codex 의 두 길 중 설치된 것을 모두 갱신한다.
- 단 `--codex` 단독이어도 npm 길을 갱신하기 전에는 1단계 게이트(`banker --version` == `npm view ...`)를 **반드시** 확인한다. 불일치면 npm 갱신을 먼저 제안하고 확인받는다. 게이트 없는 npm 길 갱신은 없다. 플러그인 길만 설치돼 있으면 게이트 없이 3b 만 한다.
