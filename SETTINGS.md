# 설정 변경 지점 (Claude Code · Codex)

[README](README.md) 의 "설정 변경 지점" 을 자세히 적은 글입니다.

이 플러그인이 두 런타임의 설정·설치 상태를 건드리는 지점을 한눈에 정리했습니다.\
아래 파일 패치는 모두 기존 키를 병합·래핑·백업만 하며 덮어쓰지 않습니다.

**설치·제거 — `banker` CLI (결정론적)**

| 런타임 | 대상 | 동작 |
|---|---|---|
| Claude Code | 플러그인 레지스트리 | `claude plugin marketplace add` + 설치 → `/banker:*` (`settings.json` 직접수정 없음) |
| Codex CLI | `~/.codex/skills/banker-*/`, `~/.codex/prompts/banker-*.md` | banker 가 설치한 `banker-*` 정리 후 복사(멱등). `AGENTS.md`·`config.toml` 미변경 |
| Codex CLI | `~/.codex/hooks.json`, `~/.codex/hooks-custom/banker/` | 업데이트 알림(`SessionStart`), 사용량 카운팅(`Stop`), banker `ralph` 계속(`Stop`, 실행을 시작한 세션이 그 실행을 끝내기 전에는 턴을 이어 감, `BANKER_NO_RALPH_CONTINUE` 로 끔) 훅. 이 훅은 `ultra-chain` 이 끝난 턴의 마지막 답을 그 실행의 `final.md` 와 견주어 다르면 다시 보내게도 함(`BANKER_NO_CHAIN_CONTINUE` 로 끔). 사본은 작업 폴더 밖에 두고, 이벤트마다 맨 뒤에 묶음 1개를 더하며, 쓰기 전 `hooks.json.banker.bak` 백업. `banker hooks status`, `banker hooks enable <이름>`, `banker hooks disable <이름>` 으로 확인하고 켜고 끔. Codex 를 다시 열 때 Hooks need review 창이나 `/hooks` 에서 신뢰해야 돎. Codex 홈(`CODEX_HOME`)이 지금 폴더나 그 저장소 안이면 샌드박스가 고칠 수 있어 훅을 설치하지 않음 |

**플러그인 자체 훅 — `hooks/hooks.json` (설치 시 Claude Code에서 자동 발화)**

사용자 `settings.json` 을 고치는 게 아니라 플러그인이 자기 훅을 선언한 것입니다.

| 이벤트 | 훅 | 역할 |
|---|---|---|
| PostToolUse | `obsidize-hook` · `telemetry-count-skill` | 위키 정규화 · 스킬 사용 카운트 |
| UserPromptExpansion | `telemetry-count` | `/banker:*` 직접호출 카운트 |
| UserPromptExpansion | `progress-fallback` | mod 를 지원하지 않는 Claude Code 에서 `/banker:progress` 를 막고 한 줄 안내 |
| SessionStart | `update-notify` | 업데이트 알림 |
| SessionStart | `retired-notify` | banker 가 지우기로 한 다른 플러그인(`humanize-korean@im-not-ai`)이 있으면 지우는 명령을 한 번 알림 |
| SessionStart | `gptaku-pypatch` | 설치된 gptaku-core 판의 `hooks/py.sh` 가 Python 3.6 을 고르면 3.8 이상을 고르게 고치고 검증(3.5초 안, `BANKER_NO_GPTAKU_PATCH=1` 로 끔, 되돌리기 `banker gptaku-patch --revert`) |
| Stop | `chain-stop` | `ultra-chain` 을 부른 세션에서만 돎(그 스킬의 앞머리에 선언). 이 세션의 실행이 진행 중인데 턴이 끝나려 하면 막고 다음 할 일을 냄. 사용자의 답을 기다리거나 백그라운드 작업이 돌면 막지 않음. `BANKER_NO_CHAIN_CONTINUE=1` 로 끔 |
| Stop | `run-stop` | `persona-feedback-ui` 를 부른 세션에서만 돎(그 스킬의 앞머리에 선언). 확인 1에 답한 뒤 확인 2까지, 그 뒤 마감까지 턴이 끝나려 하면 막고 다음 단계를 냄. 확인의 답을 기다리거나, 멈춤을 적었거나, 백그라운드 작업이 돌면 막지 않음. 확인을 묻는 답과 마지막 보고에 프로그램이 낸 글이 그대로 없으면 한 번 막고 그 글을 돌려줌. `BANKER_NO_PERSONA_CONTINUE=1` 로 끔 |
| Stop | `reply-check` | `lfm`, `deep-research`, `rfp-author`, `video-build-guide`, `ultra-interview`, `visual-ralph`, `play-qa`, `single-mockup`, `cinetic-studio` 와 설치 스킬 8개(`docs-setup`, `motion-graphic-setup`, `setup-java`, `setup-node`, `setup-python`, `setup-sandbox`, `setup-tmux`, `vertical-pptx-setup`)를 부른 세션에서만 돎(그 스킬의 앞머리에 선언). 이번 턴에 스크립트가 낸 보낼 글이 마지막 답에 없으면 막고 그 글을 돌려줌. 다시 쓴 답에도 빠졌으면 설치 스킬, `rfp-author`, `video-build-guide`, `single-mockup`, `cinetic-studio` 는 한 번 더 막음. 글 없이 끝내려는 턴도 막음: `ultra-interview` 는 질문 글, `lfm` 은 검사를 지난 결과 글, `deep-research` 는 검증을 거친 보고서, `play-qa` 는 돌린 게임의 보고 글이 나오지 않은 때(한 턴에 세 번까지), 설치 스킬은 확인 스크립트를 돌리지 않은 때(한 번). `lfm` 이나 `deep-research` 만 부른 턴과, `ultra-chain` 이나 `all-in-one` 없이 `visual-ralph` 나 `rfp-author` 를 부른 턴은 스크립트가 낸 글 말고 다른 글이 더 있어도 한 번 막음. `rfp-author`, `video-build-guide`, `single-mockup`, `cinetic-studio` 는 스크립트가 내지 않은 글을 보낼 글처럼 만들어 보내도 한 번 막고 다시 돌리게 함 |
| Stop | `review-stop` | `motion-graphic-make` 를 부른 세션에서만 돎(그 스킬의 앞머리에 선언). 계획 승인 없이 만들었거나 계획에 전할 메시지나 `승인 뒤` 행의 명령이 없으면 한 번 막음. 정지 화면이나 렌더를 검토 페이지에 올리지 않았거나, 승인 기록이 없거나, 검토 서버가 켜진 채 턴이 끝나려 하면 막고 다음 할 일 하나를 냄. 한 턴에 세 번, 같은 할 일로 모두 세 번까지. 사용자의 판정을 기다리거나, 검토 페이지를 원하지 않는다고 적었거나, 백그라운드 작업이 돌면 막지 않음. `BANKER_NO_REVIEW_CONTINUE=1` 로 끔 |
| Stop | `stage-check` | `ultra-init`, `all-in-one` 을 부른 세션에서만 돎(그 스킬의 앞머리에 선언). `ralplan`, 기준선, `ralph`, `ralph-qa` 중 남은 단계가 있는데 턴이 끝나려 하면 막고 다음 할 일 하나를 냄. `ralph-qa` 의 보고가 나온 뒤에는 마지막 답을 보고, 첫 줄이 정해진 말이 아니거나 보고 블록 밖의 시험 수가 블록과 어긋나면 고칠 곳을 알림. 한 턴에 같은 단계로 세 번, 모두 열 번까지. 사용자의 답이나 승인을 기다리거나, 정당한 까닭으로 멈췄거나, 백그라운드 작업이 돌면 막지 않음. `BANKER_NO_STAGE_CONTINUE=1` 로 끔 |

**setup 스킬이 사용자 설정 파일을 패치 (해당 스킬 실행 시)**

| 스킬 | Claude Code (`~/.claude/settings.json` 등) | Codex CLI (`~/.codex/config.toml` 등) |
|---|---|---|
| `setup-sandbox` | `sandbox` 객체 | `sandbox_mode` · `[sandbox_workspace_write]` |
| `setup-mcp` | `claude mcp add` (context7·seq-thinking·filesystem·git·fetch) | `[mcp_servers.*]` |
| `setup-lsp` | LSP MCP 등록 | `[mcp_servers.lsp_bridge]` |
| `setup-stitch` | `claude mcp add stitch` | `codex mcp add stitch` |
| `setup-hud` | `statusLine`(바뀔 때 `settings.json` 백업) + `hud/omc-hud-custom.mjs`, `hud/omc-hud.mjs`, `.omc/hud-config.json`(바뀐 파일은 `.backup.<시각>` 백업) + payload-mon 켜기. 옛 판이 넣은 갱신 안내 블록은 `off` 로 원복 | 대상이 Codex 면 `~/.codex/config.toml` 의 `[tui] status_line` 이 없을 때만 OMX 프리셋으로 넣고 `# banker:status-line` 표시(`config.toml.banker-hud.bak` 백업). OMX 나 사용자가 둔 줄은 그대로, `off` 는 banker 줄만 뺌. Claude Code 쪽을 고르면 왼쪽과 같음 |
| `setup-pwsh` | `env.CLAUDE_CODE_GIT_BASH_PATH` (병합) | — (네이티브 셸, 배선 불필요) |
| `setup-harness-factory` | 기본은 미변경. 사용자가 Agent Teams 를 원할 때만 `env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` = `"1"` (병합) | — |
| `smart-compact` | `statusLine.command` 래핑 + `UserPromptSubmit` 맨 뒤에 훅 묶음 1개 + `banker-smart-compact/`(래퍼와 훅의 사본, 임계값, 세션 상태). 처음 `on` 직전의 `settings.json` 은 `.smart-compact-prev.json` 에 백업, 멱등. `off` 는 이 훅과 래핑만 되돌리고 둘 다 지움(그 뒤 사용자가 바꾼 설정은 그대로) | `hooks.json` 의 `UserPromptSubmit` 맨 뒤에 훅 묶음 1개 + `smart-compact.json`(임계값), `smart-compact-state.json`(세션 상태). 훅 사본 `hooks-custom/banker-smart-compact-gate.mjs`. `hooks.json` 을 바꿀 때마다 직전 내용을 `hooks.json.smart-compact.bak` 에 백업, 멱등. `off` 는 이 훅과 사본, 설정만 지움. 새 훅은 `/hooks` 에서 신뢰해야 돎 |
| `payload-mon` | `hud/omc-hud-custom.mjs` 에 표시 블록 1개 삽입(`.payload-mon.bak` 백업·멱등·`node --check` 검증) + 래퍼 옆 `hud/payload-mon/` 에 모듈 사본 (`off` 로 원복) | — (Codex에서 실행해도 Claude Code HUD 만 다룸) |
| `tone-compact` | `rules/banker-tone-compact.md` 생성 (`off` 로 삭제) | `AGENTS.md`(내용이 있는 `AGENTS.override.md` 우선) 끝에 `USER:OMX:POLICY` 로 감싼 블록 1개(`.tone-compact.bak` 백업·멱등, `off` 로 원복) |
| `anti-drm` | `rules/banker-anti-drm.md` 생성 (`off` 로 삭제) + 설정 `~/.config/banker/anti-drm.json`(두 런타임 공용, `off` 뒤에도 남음, anti-drm 이 쓰지 않은 파일이 있었으면 `.bak`) | `AGENTS.md`(내용이 있는 `AGENTS.override.md` 우선) 끝에 `USER:OMX:POLICY` 로 감싼 블록 1개(`.anti-drm.bak` 백업·멱등, `off` 로 원복) |
| `never-public` | `settings.json` 값 13개(원격 제어, 세션 올리기, 커밋과 PR 표기, 피드백 설문과 초안, 아티팩트, claude.ai 플러그인과 스킬 동기화, `env` 의 `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`. `env` 의 다른 키는 그대로) + banker 설정 `config.json` 의 `telemetry`, `updateCheck`, `promptedStarV1`. 켜기 전 값은 `<파일>.never-public.json`, 처음 `on` 의 원래 바이트는 `<파일>.never-public.bak`, `off` 로 원복하고 둘 다 지움(원래 없던 키는 지움, `on` 뒤에 사용자가 바꾼 키는 그대로) | `config.toml` 의 `check_for_update_on_startup`, `[analytics] enabled`, `[feedback] enabled`, `[otel]` 의 `exporter`, `trace_exporter`, `metrics_exporter` 줄만 고침(주석과 다른 키 보존, `config.toml.never-public.bak` 백업, `off` 로 원복). Codex 에서 실행해도 Claude Code 와 banker 설정을 함께 바꿈 |
| `in-korean` | `hooks.SessionStart`, `hooks.UserPromptSubmit`, `hooks.PreToolUse`, `hooks.Stop` 맨 뒤에 `# banker:in-korean` 표지 훅 묶음 1개씩 + 검사 사본 `banker-in-korean-check.mjs` + `language` 가 없으면 `"korean"`(`.in-korean.bak` 백업, 기록 `.in-korean.json`, `off` 로 그 훅, 사본, 넣은 `language` 만 뺌) | `hooks.json` 의 같은 네 이벤트 맨 뒤에 훅 묶음 1개씩(`command` 와 `commandWindows`)과 검사 사본 `banker-in-korean-check.mjs`(`hooks.json.in-korean.bak` 백업, `off` 로 뺌). 새 훅은 `/hooks` 에서 신뢰해야 돎 |
| `omc-patch` | 활성 OMC 버전의 `scripts/*.mjs` 와 `hooks/hooks.json` 수정(`.omcbak` 백업, `PostToolUse` 훅은 ralph 를 시작하는 `post-tool-verifier` 하나만 Skill 호출에 남기고 제거) + OMC 마켓플레이스 `origin` 을 `omc-pinned://` 로 고정(기록 `~/.claude/omc-local-patches/PINNED`, `revert` 로 원복). 헬퍼 자리 결함은 활성 폴더만 되돌린 뒤 다시 패치. project-memory 확인은 임시 폴더에서만 하고 끝나면 지움. 동의를 받은 패치만: DRM progress(`dist/hooks/ralph/progress.js`, `bridge/cli.cjs`, `skills/ralph/SKILL.md`, `.omcbak`), HUD payload 추정 끄기(상태표시줄이 불러오는 판의 `dist/hud/index.js`, `.omcbak`, 마켓플레이스 git 사본이면 고치지 않음), ctx 경고 훅 끄기(`scripts/context-guard-stop.mjs`, `scripts/post-tool-verifier.mjs`, 그 판에 있으면 `scripts/lib/pre-tool-enforcer-preflight.mjs`, `.omcbak-ctx`). 셋 다 `--revert` 로 되돌리고, 뒤의 둘은 적용한 판을 `~/.claude/omc-local-patches/<이름>.json` 에 기록 | — (Codex에서 실행해도 Claude Code 의 OMC 캐시만 다룸) |
| `remains` | 설정 파일 미변경. `~/.config/banker/test-boxes.json` 은 읽기만 함(사용자가 만들거나, 사용자가 준 정보로 확인받고 만듦). 처음 접속하는 박스의 호스트 키가 `~/.ssh/known_hosts` 에 더해짐. 테스트박스에는 임시 폴더를 만들고 끝나면 지움(시간 초과나 중단 때는 시작한 프로세스를 먼저 끝냄, 못 지우면 결과에 표시) | 동일 |
| `tune-tmux` | tmux, psmux 설정 파일(`~/.tmux.conf` 등)에 `# banker:tune-tmux:start` 표지 블록 1개(바이트가 바뀔 때만 첫 원본을 `<파일>.tune-tmux.bak` 에 백업·멱등, `off` 로 블록만 뺌). `--reload` 는 떠 있는 서버에 반영 | 동일. 설정 파일이 작업 폴더 밖이라 `on`, `off`, `--reload` 는 승인 요청 |
| `motion-graphic-setup` | 설정 파일 미패치 (Node/ffmpeg/git 확보 + `npx hyperframes` 설치만). hyperframes 스킬셋은 `~/.claude/skills` 와 `~/.agents/skills` 에 설치. 시스템에 ffmpeg 를 설치할 수 없으면 현재 프로젝트의 `node_modules` 에 `ffmpeg-static` 과 `@ffprobe-installer/ffprobe` 를 받음(`--no-save` 라 `package.json` 은 그대로) | 동일 (`config.toml` 미변경) |
| `3d-intro-setup` | `settings.json` 미패치 — 크레덴셜을 untracked env 파일에 기록(`.env.3d-intro.local` 또는 `~/.config/banker/3d-intro/env`) | 동일 (`config.toml` 미변경) |
| `setup-persona-feedback` | `settings.json` 미패치. `~/.config/banker/persona-feedback/source.json`(`XDG_CONFIG_HOME` 이 있으면 그 폴더)에 기본 국가판, 커밋, 원천을 저장하고, `import` 한 묶음은 옆의 `bundles/` 에 둠. `persona-feedback-ui` 도 처음 쓰는 국가를 여기에 더함 | 동일 (`config.toml` 미변경). 작업 폴더 밖 쓰기라 승인 요청, 거부되면 `persona-feedback-ui` 는 실행 폴더에 저장 |
| `setup-bypass-permissions` | `permissions.defaultMode` = `bypassPermissions` (켜기 전 내용은 `settings.json.bypass-permissions.bak`, 되돌리기 기록은 `settings.json.bypass-permissions.json`, `off` 로 원복. 관리 정책, 설정 파일의 금지 키, root 계정이면 거부) | 대상 `codex` 면 `~/.codex/config.toml` 최상위의 `approval_policy` = `"never"`, `sandbox_mode` = `"danger-full-access"` (켜기 전 원본 `config.toml.bypass-permissions.bak`, 되돌리기 기록 `config.toml.bypass-permissions.json`, `off` 로 원복. 조직 정책이 막으면 거부). 대상 `claude` 면 Codex 에서 실행해도 Claude Code 설정을 바꿈 |

`obsidizer` 는 `settings.json` 대신 `<위키디렉터리>/.obsidizer` 플래그 파일로만 켜고 끕니다. Codex 는 `omx_wiki/.obsidizer` 플래그에 더해 `~/.codex/hooks.json` 에 훅 묶음 1개를 더합니다.
