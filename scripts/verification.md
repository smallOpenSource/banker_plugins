# 구성요소 검증 근거

- `node scripts/verification.mjs` 가 이 표를 읽고, 근거가 없는 구성요소가 있으면 실패하고 이름을 보인다. 박스 게이트(RELEASING.md 7번)가 부른다. 배포 묶음에는 들어가지 않는다.
- 실제로 돌려 본 것만 적는다. 돌리지 않은 것은 빈 칸으로 둔다. 빈 칸은 실패가 맞다. 짐작으로 채우지 않는다. `미확인`, `미실측`, `?` 라고 적은 칸도 실패다.
- 커밋 칸은 돌려 본 그 커밋이다. 돌린 뒤에 고쳐 쓴 커밋(amend)의 번호를 적지 않는다. 그 커밋 뒤에 구성요소의 배포되는 파일이 바뀌면(커밋 전 변경도) 근거가 없는 것으로 본다. 훅은 import 로 불러 쓰는 파일도 같이 본다. 다시 돌리고 줄을 고친다. `SKILL.md` 에 모든 스킬이 함께 갖는 PowerShell 안내 줄(`PS_NOTE`, 옛 줄은 `PS_UTF8_NOTE`)만 들어가거나 바뀐 것은 바뀐 것으로 보지 않는다. 단 OS 칸에 `Windows` 가, 런타임 칸에 `Codex` 가 함께 있는 줄은 바뀐 것으로 본다.
- OS 칸은 `macOS`, `Windows`, `Rocky 8` 만 쓴다. 지원하는 OS 가 모두 있어야 한다.
- 런타임 칸은 `Claude Code`, `Codex`, `Node`, `Python`, `PowerShell` 에 판 번호를 붙인다(예: `Codex 0.179.0`). 세션에서 불러 본 것만(매니페스트는 그 CLI 로 설치해 본 것만) `Claude Code` 나 `Codex` 로 적고, 스크립트 시험은 `Node` 나 `Python` 으로 적는다.
- 시험 파일이 없는 스킬, 명령, 매니페스트는 스크립트로 잴 수 없으니 지원하는 런타임마다 세션에서 불러 본 근거가 있어야 한다. 시험 파일이 있는 것은 시험 기록으로 되고, 세션 근거가 없으면 검사가 이름만 알린다.
- 기록 칸에는 있는 파일이나 폴더의 경로를 적는다. 박스 도구가 남긴 폴더(`~/.cache/banker-release/logs/<날짜>-<이름>/`)면 그 안의 `what.txt` 에 커밋 칸의 번호가 있어야 한다.
- 한 구성요소에 줄을 여럿 둘 수 있다(OS 나 런타임마다). 그러면 모든 줄이 유효해야 한다.

| 구성요소 | 무엇을 | 커밋 | OS | 런타임 | 기록 |
|---|---|---|---|---|---|
| .claude-plugin |  |  |  |  |  |
| .codex-plugin |  |  |  |  |  |
| bin |  |  |  |  |  |
| codex/command-skills/front-qa |  |  |  |  |  |
| codex/command-skills/setup |  |  |  |  |  |
| codex/hooks.json |  |  |  |  |  |
| codex/manifest.json |  |  |  |  |  |
| codex/renamed-skills/append_wiki |  |  |  |  |  |
| codex/renamed-skills/compact-wiki |  |  |  |  |  |
| codex/renamed-skills/omx-reference |  |  |  |  |  |
| codex/renamed-skills/setup-hud |  |  |  |  |  |
| codex/renamed-skills/setup-omx |  |  |  |  |  |
| codex/renamed-skills/setup-tmux |  |  |  |  |  |
| codex/skills/graceful-pause |  |  |  |  |  |
| codex/skills/progress |  |  |  |  |  |
| codex/skills/ralph |  |  |  |  |  |
| codex/skills/teamwork |  |  |  |  |  |
| commands/front-qa.md |  |  |  |  |  |
| commands/progress.md |  |  |  |  |  |
| commands/setup.md |  |  |  |  |  |
| hooks/codex-hook.cjs |  |  |  |  |  |
| hooks/gptaku-pypatch.mjs |  |  |  |  |  |
| hooks/graceful-pause.mjs |  |  |  |  |  |
| hooks/hooks.json |  |  |  |  |  |
| hooks/obsidize-hook.mjs | 켠 위키의 쪽 정규화, 끈 위키는 그대로(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| hooks/progress-fallback.mjs |  |  |  |  |  |
| hooks/progress-plan.mjs |  |  |  |  |  |
| hooks/progress.mjs |  |  |  |  |  |
| hooks/ralph-continue-codex.mjs |  |  |  |  |  |
| hooks/register.mjs | 명령 등록(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| hooks/reply-check.mjs |  |  |  |  |  |
| hooks/retired-notify.mjs | 없앤 플러그인 알림(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| hooks/run.cjs |  |  |  |  |  |
| hooks/stage-check.mjs |  |  |  |  |  |
| hooks/stop-codex.mjs |  |  |  |  |  |
| hooks/telemetry-count-codex.mjs | Codex 기록에서 부른 스킬 세기(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| hooks/telemetry-count-skill.mjs | 부른 스킬 세기, 꺼짐이면 쓰지 않음(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| hooks/telemetry-count.mjs | 부른 스킬 세기, 꺼짐이면 쓰지 않음(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| hooks/update-checkin.mjs | 가짜 서버로 보내기와 실패(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| hooks/update-fetch.mjs | 가짜 서버에서 새 판 읽기와 실패(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| hooks/update-notify.mjs | 새 판 알림과 끔(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| hooks/with-node.sh |  |  |  |  |  |
| skills/3d-intro-build |  |  |  |  |  |
| skills/3d-intro-setup |  |  |  |  |  |
| skills/all-in-one |  |  |  |  |  |
| skills/anti-drm |  |  |  |  |  |
| skills/append_wiki | `wiki.mjs` 로 쪽 쓰기, 찾기, 점검(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| skills/arch-diagram |  |  |  |  |  |
| skills/audit-mock |  |  |  |  |  |
| skills/audit-security |  |  |  |  |  |
| skills/audit-web-page |  |  |  |  |  |
| skills/build-testbox |  |  |  |  |  |
| skills/cinetic-studio |  |  |  |  |  |
| skills/cleansing-memory |  |  |  |  |  |
| skills/cli-guide |  |  |  |  |  |
| skills/codebase-video |  |  |  |  |  |
| skills/compact-copy |  |  |  |  |  |
| skills/compact-wiki |  |  |  |  |  |
| skills/curation |  |  |  |  |  |
| skills/deep-init |  |  |  |  |  |
| skills/deep-research |  |  |  |  |  |
| skills/docs-setup |  |  |  |  |  |
| skills/editable-motion-graphic |  |  |  |  |  |
| skills/git-init |  |  |  |  |  |
| skills/humanizer |  |  |  |  |  |
| skills/in-korean |  |  |  |  |  |
| skills/init-dir |  |  |  |  |  |
| skills/interval-report |  |  |  |  |  |
| skills/lfm |  |  |  |  |  |
| skills/lineage |  |  |  |  |  |
| skills/make-evidence |  |  |  |  |  |
| skills/make-notion-guide |  |  |  |  |  |
| skills/motion-graphic-make |  |  |  |  |  |
| skills/motion-graphic-setup |  |  |  |  |  |
| skills/motion-sites |  |  |  |  |  |
| skills/never-public |  |  |  |  |  |
| skills/nothing-design |  |  |  |  |  |
| skills/obsidizer | `obsidize.mjs` 로 위키 정규화(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| skills/omc-patch |  |  |  |  |  |
| skills/omc-reference |  |  |  |  |  |
| skills/payload-mon | 측정 모듈 켜기, 끄기, 계산(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| skills/pdf-vision-extract |  |  |  |  |  |
| skills/persona-feedback-ui |  |  |  |  |  |
| skills/play-qa |  |  |  |  |  |
| skills/presentation-graphic-gen |  |  |  |  |  |
| skills/progress-mon | 자료 만들기, 서버, 스냅숏, 브라우저 화면(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| skills/ralph-qa |  |  |  |  |  |
| skills/ready-compact |  |  |  |  |  |
| skills/refresh-git-ignore |  |  |  |  |  |
| skills/refresh-readme |  |  |  |  |  |
| skills/remains | `boxes.mjs` 로 박스 등록과 목록(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| skills/rfp-author |  |  |  |  |  |
| skills/setup-bypass-permissions | 두 런타임 설정 켜기, 상태, 끄기(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| skills/setup-harness-factory |  |  |  |  |  |
| skills/setup-hud |  |  |  |  |  |
| skills/setup-insane-search |  |  |  |  |  |
| skills/setup-java |  |  |  |  |  |
| skills/setup-lsp |  |  |  |  |  |
| skills/setup-mcp |  |  |  |  |  |
| skills/setup-node |  |  |  |  |  |
| skills/setup-omc |  |  |  |  |  |
| skills/setup-persona-feedback |  |  |  |  |  |
| skills/setup-playwright |  |  |  |  |  |
| skills/setup-pwsh |  |  |  |  |  |
| skills/setup-python |  |  |  |  |  |
| skills/setup-sandbox |  |  |  |  |  |
| skills/setup-stitch |  |  |  |  |  |
| skills/setup-tmux |  |  |  |  |  |
| skills/single-mockup |  |  |  |  |  |
| skills/smart-compact |  |  |  |  |  |
| skills/summary-wiki |  |  |  |  |  |
| skills/theme-selection |  |  |  |  |  |
| skills/tone-compact | 두 런타임 규칙 켜기, 상태, 끄기(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| skills/transfer-string | 압축과 복원 왕복, Python 과 클립보드 갈래(시험 실행기로 돌림) | 0d54ea1 | macOS, Windows, Rocky 8 | Node 22.23, Node 24.19 | `~/.cache/banker-release/logs/2026-12-24-gate-0.35.0/` |
| skills/trouble-shooting |  |  |  |  |  |
| skills/tune-tmux |  |  |  |  |  |
| skills/ultra-chain |  |  |  |  |  |
| skills/ultra-init |  |  |  |  |  |
| skills/ultra-interview |  |  |  |  |  |
| skills/ultra-ui-qa |  |  |  |  |  |
| skills/ultraqa |  |  |  |  |  |
| skills/update-banker |  |  |  |  |  |
| skills/vertical-pptx |  |  |  |  |  |
| skills/vertical-pptx-setup |  |  |  |  |  |
| skills/video-build-guide |  |  |  |  |  |
| skills/video-gen |  |  |  |  |  |
| skills/visual-ralph |  |  |  |  |  |
| skills/wbs-gen |  |  |  |  |  |
| skills/wide-pptx |  |  |  |  |  |

- `0d54ea1` 은 0.35.0 의 박스 게이트가 돌린 커밋이다. 게이트 뒤에 고쳐 써서 `8477e70`(0.35.0)이 되었고, 둘의 차이는 `CHANGELOG.md`, `LIST.md`, `skill-changes.json`, `skills/single-mockup/references/limits.md` 뿐이다. Node 는 macOS 와 Rocky 8 이 22.23, Windows 가 24.19 다.

## 일부만 지원하는 구성요소

- 지원하는 OS 나 런타임이 일부인 구성요소를 까닭과 함께 적는다. 검사는 적은 만큼만 근거를 요구한다. 까닭은 SKILL.md 가 밝힌 것이어야 한다.
- 한 런타임 전용은 `codex/manifest.json` 의 target 이 정하므로 여기에 적지 않아도 된다.

| 구성요소 | 지원 OS | 지원 런타임 | 까닭 |
|---|---|---|---|
| codex/skills/teamwork | macOS, Rocky 8 | Codex | SKILL.md: Windows 는 `on` 이 까닭을 밝히고 종료 6. 승인 규칙이 PowerShell 로 부르는 꼴에 맞지 않음 |
| skills/setup-pwsh | Windows | Claude Code, Codex | SKILL.md: Windows 전용. 다른 OS 에서는 해당 없음이라고 알리고 아무것도 바꾸지 않음 |
