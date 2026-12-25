# RELEASING — banker 릴리스 절차 (유지보수자 전용)

banker 는 3채널(npm · GitHub · Claude 마켓플레이스)로 배포된다.

> **용어 정의 — "채널"은 호스팅 위치가 아니라 릴리스마다 따로 갱신해야 하는 지점이다.** 실제 배포처는 **GitHub·npm 2곳**뿐이고, Claude 마켓플레이스는 업로드할 별도 레지스트리가 없다(GitHub 저장소 안의 `.claude-plugin/marketplace.json` 을 Claude Code 가 읽는다). 그런데도 독립 항목으로 세는 이유는, `npm publish` 와 `git push` 를 둘 다 해도 `marketplace.json` 의 `metadata.version` 을 안 올리면 **코드만 새것이고 마켓플레이스 메타는 옛 버전으로 남는** 별개 실패가 나기 때문이다.

버전의 단일 출처(single source of truth)는 `.claude-plugin/plugin.json` 의 `version` 이다.

이 문서는 릴리스마다 밟는 순서다.
특히 **4번(`gen-skill-changes.js`)은 잊기 쉽다.** 빠뜨리면 그 릴리스의 개인화 업데이트 알림에 넣을 "바뀐 스킬" 데이터가 비어, 자주 쓰는 스킬이 바뀐 사용자에게도 일반 알림으로만 나간다(고장은 아니지만 기능이 조용히 덜 동작한다).

## 순서

1. **변경사항 반영** — 기능/수정 작업을 끝낸다.

2. **버전 올리기** — `.claude-plugin/plugin.json` 의 `version` 을 새 semver 로 바꾼다(단일 출처).

3. **버전 동기화** — `npm run sync-version` 으로 `package.json`, `marketplace.json`, Codex 플러그인의 `.codex-plugin/plugin.json` 을 `plugin.json` 에 맞춘다. `commands/` 나 Codex 플러그인 훅(`scripts/sync-codex-plugin.js` 의 `HOOKS`, `shCommand`, `psCommand`), 또는 훅이 실행하는 파일(`hooks/`, `bin/lib/` 중 `hookFiles()` 가 찾는 것)을 바꿨으면 `node scripts/sync-codex-plugin.js` 로 `codex/command-skills/` 와 `codex/hooks.json` 을 다시 만든다(스모크가 `--check` 로 확인). 스킬을 더하거나 빼거나 `codex/manifest.json` 을 바꿨을 때, 또 Codex 이름이나 설명이 다른 스킬(`codexName`, `codexDescription`)의 정본을 바꿨을 때도 같은 명령이 Codex 플러그인 스킬 목록, `codex/renamed-skills/` 사본, `bin/lib/codex-names.mjs` 를 다시 만든다. 순서는 `node scripts/sync-adapter.js` 먼저, `sync-codex-plugin.js` 나중이다. 훅 명령 앞의 `banker-hooks-rev` 해시가 바뀌므로 Codex 플러그인 사용자는 다음 세션에서 `/hooks` 신뢰를 다시 묻는 화면을 본다. 바뀐 훅 코드는 사용자가 신뢰한 뒤에만 돈다.

4. **바뀐 스킬 매니페스트 갱신 (← 잊기 쉬운 단계).** `node scripts/gen-skill-changes.js` 를 **버전 bump 후·릴리스 커밋 전**에 실행한다.
   - 이 타이밍이 핵심이다. 이때 `from` = 직전 릴리스 커밋(plugin.json 을 마지막으로 바꾼 커밋), `to` = 작업트리(방금 올린 새 버전)로 잡혀 diff 가 정확하다. 커밋 뒤에 실행하면 `from` 이 방금 만든 릴리스 커밋이 되어 diff 가 비어버린다.
   - `skills/` 에 바뀐 게 있으면 `skill-changes.json` 에 `{"<새 버전>": ["banker:<스킬>", …]}` 가 추가된다.
   - 바뀐 스킬이 0건이면 항목을 추가하지 않는다(정상 — 빈 항목은 개인화에 무의미). 예: 0.10.0 은 `bin/` 과 README 만 바꿔 skills/ 변경이 0건이었고, 그래서 `skill-changes.json` 에 항목이 없는 게 맞다.
   - 확인만 하려면: `node scripts/gen-skill-changes.js --print` (파일 미변경).

5. **마켓플레이스 버전 올리기** — `.claude-plugin/marketplace.json` 의 `metadata.version` 을 새 버전으로 바꾼다.

6. **CHANGELOG 와 LIST.md 갱신** — `CHANGELOG.md` 최상단에 새 버전 섹션을 추가한다. 이어서 `LIST.md` 의 구성요소 표를 갱신한다(방법은 `LIST.md` 의 '갱신 방법' 절).
   - README 의 스킬 수와 스킬 표, 서드파티 절도 갱신한다. 스킬 수는 `codex/manifest.json` 의 `target` 집계가 정본이다(Claude Code 는 `both` 와 `claude-only`, Codex 는 `both` 와 `codex-only`). 첫 머리의 구성요소 수와 '설치 상세' 절의 Codex 스킬 수 두 곳을 함께 본다. 새 스킬은 스킬 표에 행을 넣고(설명은 그 `SKILL.md` 의 description 과 맞춤), `vendor/` 처럼 남의 코드나 글꼴을 넣었으면 서드파티 절과 `third_party/README.md` 의 '쓰는 곳' 에도 적는다.
   - 4번처럼 릴리스 커밋 전에 한다. 커밋 뒤에는 직전 릴리스 커밋이 방금 만든 커밋으로 잡혀 이번 릴리스의 변경이 보이지 않는다.

push 전 스모크(`node scripts/smoke-test.js`)는 필수다. Codex 플러그인 스킬 목록에서 빠진 스킬은 Codex 가 경고 없이 건너뛰므로, 스모크의 목록 집합 단언과 `sync-codex-plugin.js --check` 를 넘긴 판만 올린다.

7. **검증** — 유닛·스모크가 초록인지 확인한다.
   - 구성요소마다 실제로 돌려 본 근거가 `scripts/verification.md` 에 있어야 한다. `node scripts/verification.mjs` 가 근거가 없거나 근거의 커밋 뒤에 바뀐 구성요소의 이름을 보이고 실패하며, 박스 게이트도 이것을 돌린다. 돌려 본 것만 적고, 근거는 구성요소를 커밋한 뒤에 그 커밋 번호로 적는다.
   ```bash
   # 셸 글롭이 아니라 scripts/test-files.mjs 가 git ls-files 로 얻은 전량을 넘긴다. 글롭(`skills/*/*.test.mjs`)은 한 단계만 훑어서
   # `skills/*/references/` 안의 테스트를 놓친다 — 0.12.0 까지 azure-adapter.test.mjs 가,
   # 0.13.0 에서는 verifier-probe.test.mjs 가 그 구멍에 빠졌다(로컬 전량 241 vs 글롭 201).
   # git 의 패턴 '*.test.mjs' 는 폴더 경계를 넘어 모든 깊이에서 찾고, 따옴표로 감싸 셸이 펼치지 않는다.
   # 예전의 `find .` 는 git 이 무시하는 사본(work/, .omc/, node_modules/)의 시험까지 돌렸다(추적 112 vs find 314).
   # --others --exclude-standard 는 아직 add 하지 않은 새 시험 파일도 넣는다.
   # 시험은 두 묶음이다. scripts/slow-tests.txt 에 적힌 느린 시험(두 persona 스킬의 브라우저 시험)과
   # 나머지 전부인 빠른 시험. 둘 다 Node 22 이상으로 돌린다. 새 시험 파일은 저절로 빠른 묶음에 들어간다. 목록이 틀리면 명령이 종료 2 로 끝나
   # 시험을 시작하지 않는다. $(...) 를 node --test 에 바로 넣지 않는 까닭도 이것이다(빈 답이면 다른 파일을 돌린다).
   # 느린 시험은 동시 2개까지만. 제한 없이 돌리면 Windows 에서 chrome.exe 가 1,200개까지 늘었다.
   fast=$(node scripts/test-files.mjs fast) && node --test $fast
   slow=$(node scripts/test-files.mjs slow) && PERSONA_FEEDBACK_REQUIRE_BROWSER=1 node --test --test-concurrency=2 $slow
   # function hooks 의 *.test.ts 는 엔진 자체 키트(claude plugin test)에서 돈다. 엔진은 --plugin-dir 로
   # 불러온 플러그인 폴더에 타입 파일(.claude-plugin/types/, 루트 tsconfig.json)을 쓴다. 키트가 쓰는 것은
   # 보지 못했지만 같은 엔진이라 사본에서 돌린다. 사본에는 git 이 추적하거나 추적할 파일만 담아
   # 무시된 파일(.env.*.local, .remember/)이 저장소 밖으로 나가지 않게 한다. 마지막 줄은 키트의
   # 종료 코드를 그대로 남긴다.
   S=$(mktemp -d)
   git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf - | tar -xf - -C "$S"
   claude plugin test "$S"; rc=$?; rm -rf "$S"; test $rc -eq 0
   node scripts/smoke-test.js

   # vertical-pptx 의 빌더 의존 테스트는 기본이 skip 이다. 릴리스 때는 skip 을 실패로 바꿔 강제한다.
   # 의존성은 저장소 밖(스크래치패드)에만 깐다. package.json 은 건드리지 않는다.
   #   npm i --no-save --no-audit --no-fund pptxgenjs@4
   #   python -m pip install --target <스크래치패드>/pylibs python-pptx fonttools
   NODE_PATH=<스크래치패드>/node_modules PYTHONPATH=<스크래치패드>/pylibs A4P_PYTHON=<python3.9+ 경로> \
     A4P_REQUIRE_BUILDERS=1 node --test skills/vertical-pptx/a4p.test.mjs
   ```

   OMC 없는 위키 대체(`skills/append_wiki/wiki.mjs`)가 OMC 의 위키 형식과 아직 같은지 대조한다. 이 스크립트는 OMC 의 위키 도구를 다시 구현한 것이라, OMC 가 형식을 바꾸면 말없이 옛 형식으로 쓰게 된다. 정답 폴더는 둘이다: `omc-wiki-5.8.4/`(5.8 까지의 파일 이름)와 `omc-wiki-5.29.1/`(5.27 부터의 해시가 붙는 파일 이름). 대조하는 판의 이름 규칙에 맞는 쪽을 스크립트가 고른다.
   ```bash
   # 캐시에서 빌드가 있는(dist/) 가장 새 OMC 판으로 시험의 정답 파일과 같은 답을 내는지 본다. 아무것도 쓰지 않는다.
   node scripts/gen-omc-wiki-golden.mjs --check
   ```
   - 종료 0: 같다. 대조한 OMC 판을 릴리스 보고에 적는다. `note: newer version folders are not intact` 줄이 나오면 가장 새 판과 대조한 것이 아니므로 그 줄도 적는다.
   - 종료 1: OMC 가 다르게 답한다. 출력이 다른 항목을 적는다. 그 OMC 의 `src/hooks/wiki`, `src/tools/wiki-tools.ts` 를 보고 `wiki.mjs` 를 맞춘다. 그다음 새 정답 폴더 이름(`scripts/test-fixtures/omc-wiki-<판>/`)과 그것을 가리키는 `NAMES_FIXTURE_DIR`(`scripts/test-fixtures/omc-wiki-cases.mjs`)을 그 판으로 바꾸고, `node scripts/gen-omc-wiki-golden.mjs <그 판 폴더>` 로 다시 만든다. 맞추기 전에는 릴리스하지 않는다. 스크립트가 오류로 죽어도 종료 1 이니, 출력에 다른 항목 목록이 없으면 오류부터 본다.
   - 종료 2: 빌드가 있는 OMC 판이 없거나, 빌려 쓸 `zod` 를 이 PC 에서 찾지 못했다(5.8.6 부터의 판 폴더에는 `node_modules/` 가 없음). 대조하지 못한 것이다. 5.27 의 파일 이름 변경은 이 종료 2 를 적기만 하고 넘어가 놓쳤다. 전역 npm 의 OMC 나 `zod` 를 갖춘 PC 에서 다시 돌려 0 을 얻은 뒤 진행한다.

   Codex 쪽 대체(`wiki.mjs --profile=omx`)도 OMX 의 형식과 아직 같은지 같은 방식으로 대조한다. 기준은 전역 npm 의 `oh-my-codex`(또는 `BANKER_OMX_DIR`)다.
   ```bash
   node scripts/gen-omx-wiki-golden.mjs --check
   ```
   - 종료 0: 같다. 대조한 OMX 판을 릴리스 보고에 적는다.
   - 종료 1: 다르다(또는 스크립트 오류). OMX 의 `dist/wiki` 를 보고 `--profile=omx` 를 맞춘 뒤, 정답 폴더 이름(`scripts/test-fixtures/omx-wiki-<판>/`)과 `FIXTURE_DIR`(`scripts/test-fixtures/omx-wiki-cases.mjs`)을 그 판으로 바꾸고 `node scripts/gen-omx-wiki-golden.mjs` 로 다시 만든다. 맞추기 전에는 릴리스하지 않는다.
   - 종료 2: OMX 가 깔려 있지 않다. 대조하지 못했다고 릴리스 보고에 적고 진행한다.
   - 종료 3(두 스크립트 공통): 명령의 인자가 틀렸다. `usage:` 줄을 보고 명령을 고쳐 다시 돌린다.

8. **커밋** — 위 변경(`plugin.json` · `package.json` · `skill-changes.json` · `marketplace.json` · `CHANGELOG.md` · `LIST.md` · 코드)을 **한 릴리스 커밋**으로 묶는다.

9. **push** — `git push` 로 main 에 올린다. GitHub 채널이 전진하고, `skill-changes.json` 의 GitHub raw 도 이때 반영된다(개인화 알림이 읽는 소스).
   - **main push 는 곧 배포다.** Codex 는 세션을 시작할 때 git 마켓플레이스를 스스로 올리므로, main 에 올린 커밋은 다음 Codex 세션에서 플러그인 사용자에게 바로 간다(Claude Code 마켓플레이스도 갱신 때 main 을 읽는다). 작업 중인 커밋은 브랜치에 두고, main 에는 1~8번을 마친 릴리스만 올린다.
   - 훅 코드가 바뀐 릴리스는 3번의 해시 덕분에 Codex 가 신뢰를 다시 묻는다. 훅이 아닌 스킬 파일은 신뢰 확인 없이 바로 바뀐다.

10. **npm 게시** — `./scripts/publish_npm.sh` 를 **대화형 터미널**에서 실행한다(웹 패스키 인증. 백그라운드/비대화 실행은 EOTP 로 실패한다). npm 은 같은 버전 재게시가 불가하니 앞 단계를 먼저 끝낸다.

11. **3채널 검증**
    ```bash
    npm view @kaydash9999/banker-plugins version dist-tags   # npm = 새 버전 / latest
    git log --oneline -1 origin/main                         # GitHub = 릴리스 커밋
    ```
    설치된 클라이언트의 Claude 마켓플레이스 채널은 `claude plugin update` 로 각자 끌어올린다(→ `skills/update-banker/SKILL.md`).

## 개인화 알림 부트스트랩 각주

`skill-changes.json` 의 `"<X>"` 항목은 설치 버전이 `X` 미만인 클라이언트만 읽는다(알림은 `installed < v <= latest` 구간만 계산한다).
그래서 과거(설치 버전 이하) 항목 백필은 불필요하고, `gen-skill-changes.js` 는 매 릴리스에 새 버전 항목을 "앞으로" 채우는 용도다.
계약 상세는 `bin/lib/telemetry-config.mjs` 의 `SKILL_CHANGES_URL` 주석과 `scripts/gen-skill-changes.js` 헤더를 참조한다.

개인화는 첫 지원 버전(0.9.0) 이후 릴리스부터 실제로 발화한다.
0.9.0 클라이언트가 이후 릴리스로 올라올 때, 그 릴리스에서 바뀐 스킬 중 사용자가 써 본 것이 있으면 알림에 표시된다 — 단 그 릴리스에서 4번을 밟아 항목을 채워 두었을 때만.
