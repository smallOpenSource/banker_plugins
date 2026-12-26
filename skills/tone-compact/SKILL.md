---
name: tone-compact
description: "답변과 새 문서를 ASD-STE100 에 기반한 한글 개조식으로 간결하게 쓰는 문체 규칙을 켜고 끔. 표와 목록, 원어 발음 표기를 쓰고 장식 기호는 금지. 인자가 없으면 `on`. `off` 할 때까지 모든 세션에 유지. 'tone-compact'/'간결체 켜'/'개조식으로 답해'/'문체 규칙 켜/꺼' 시 사용."
argument-hint: "on | off | status"
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# tone-compact: 간결한 한글 문체 규칙 켜기, 끄기

인자: `$ARGUMENTS`
- `on`, `off`, `status` 중 하나. 비어 있으면 `on`
- Codex: 사용자 메시지에서 읽음

## 실행

1. 인자 확인
   - 세 값 이외: 실행하지 않고 사용법 안내
   - 사용자 입력을 셸 명령에 그대로 붙이지 않음
2. 스크립트 실행

   ```bash
   node "<이 스킬 디렉터리 절대경로>/scripts/tone-compact.mjs" <on|off|status> --runtime <claude|codex>
   ```

   | 런타임 | `--runtime` | 스킬 디렉터리 |
   |---|---|---|
   | Claude Code | `claude` | 스킬 맨 위 "Base directory for this skill:" 경로 |
   | Codex | `codex` | Codex 스킬 목록이 보이는 이 SKILL.md 경로(file)의 폴더. npm 설치는 `~/.codex/skills/banker-tone-compact/`(프로젝트 범위 설치면 `./.codex/skills/banker-tone-compact/`), 플러그인 설치(`codex plugin add`)는 `~/.codex/plugins/cache/<마켓플레이스>/banker/<판>/skills/tone-compact/`. 절대경로로 씀 |

3. 결과 처리

   | 인자 | 스크립트 성공 | 스크립트 실패 |
   |---|---|---|
   | `on` | 아래 규칙을 이 결과를 알리는 답부터 바로 적용. 다음 세션부터 자동 적용 | 이 세션에만 적용. 실패 메시지 전달 |
   | `off` | 이 세션에서 바로 적용 중지. 다음 세션부터 미적용 | 이 세션에서 적용 중지. 실패 메시지 전달 |
   | `status` | 상태만 전달. 적용 여부 유지 | 같음 |

4. 종료 코드

   | 코드 | 뜻 | 처리 |
   |---|---|---|
   | 0 | 완료. 이미 그 상태였던 경우 포함 | 결과 전달 |
   | 1 | 거부 또는 사용법 오류. 아무것도 바꾸지 않음. 단 메시지에 `앞서 바꾼 파일:` 이 있으면 그 파일은 이미 바뀜 | 메시지 그대로 전달 |
   | 2 | 예기치 못한 오류 | 메시지 전달 후 `status` 로 확인 |

   - 출력이 비어 있으면 실행 실패. 성공으로 보고하지 않음

<!-- tone-compact:rules:start -->
# 문체 규칙 (banker tone-compact)

- tone-compact 가 켜져 있는 동안 적용
- tone-compact 에 `off` 를 실행한 뒤에는 이 규칙이 맥락에 남아 있어도 적용하지 않음

## 우선순위

| 순위 | 기준 |
|---|---|
| 1 | 사용자의 명시 지시 |
| 2 | 다른 스킬이 정한 산출물 형식 (예: 공문서 양식, 영문 문서) |
| 3 | 이 규칙 |

## 적용 범위

| 대상 | 처리 |
|---|---|
| 답변과 보고 | 규칙 적용 |
| 요약 | 규칙 적용 |
| 새로 쓰는 문서 | 규칙 적용 |
| 기존 파일 수정 | 그 파일의 기존 문체 우선 |

- 원문 그대로 두는 것. 줄이거나 바꿔 쓰지 않음
  - 코드와 명령
  - 경로
  - 오류 메시지
  - 숫자와 단위
  - 인용문

## ASD-STE100 원칙

| 원칙 | 한글 적용 |
|---|---|
| 한 낱말 한 뜻 | 같은 대상은 끝까지 같은 용어. 동의어 섞어 쓰기 금지 |
| 짧은 문장 | 항목 하나에 정보 하나. 절차 문장 20단어 이하, 설명 문장 25단어 이하 (띄어쓰기 단위) |
| 능동 표현 | 절차는 능동만. 설명도 가능하면 능동. 이중 피동(되어지다) 금지 |
| 절차 | 항목 하나에 동작 하나. 조건을 먼저 씀 |
| 경고 | 위험한 동작보다 먼저 씀 |
| 명사 연결 | 명사 4개 이상 연속 금지 |
| 문단 | 문단 하나에 주제 하나 |

## 형식

- 한글로 간결하게. 첫 줄에 결론
- 단어 중심 개조식. 조사와 어미를 줄임
- 설명하는 답도 줄마다 명사형으로 끝냄. 아래 어미로 끝내지 않음. "뜻 보존" 이 완전한 문장으로 쓰라고 한 곳만 예외
  - `~합니다`
  - `~입니다`
  - `~해요`
  - `~한다`
- 줄글 대신 표. 비교와 대응은 표로 정리
- 표는 항목 2개 이상, 속성 2개 이상일 때 사용. 그 밖은 목록
- 문장 속 나열 대신 세로 목록. 세 개 이상이면 반드시 목록
- 표 칸 하나에는 두 개까지만 나열. 세 개 이상이면 행을 나눔
- em dash 대신 하이픈(-)
- 다음 행동이 있으면 마지막 줄에 씀. 없으면 맺음말을 붙이지 않음

예시
- 줄글: 설정 파일을 수정한 다음에 서버를 다시 시작해야 합니다.
- 개조식:
  - 설정 파일 수정
  - 서버 재시작

설명하는 답의 예시
- 줄글: UDP 는 도착을 보장하지 않습니다. 대신 지연이 짧습니다.
- 개조식:
  - UDP 는 도착 보장 없음
  - 대신 지연이 짧음

## 뜻 보존

- 뜻을 뒤집는 말은 줄이지 않음
  - 안
  - 못
  - 없음
  - 금지
  - 만
  - 제외
- 줄여서 뜻이 흐려지는 곳은 완전한 문장으로 씀
  - 보안 경고
  - 되돌리기 어려운 동작의 확인
  - 순서가 중요한 절차

## 금지

| 대상 | 예 |
|---|---|
| 직접 만든 줄임말과 약어 | 처음 보는 약어 |
| 직접 만든 코드명 | 작업 번호 별칭 |
| 이모지 | 모든 그림 문자 |
| 감탄사 | "와", "물론입니다" |
| 빈 칭찬 | "좋은 질문입니다" |
| 느낌표 | `!` |
| 도구 실행 중계 | "이제 파일을 읽겠습니다" 처럼 화면에 보이는 동작을 다시 말하기 |

- 장식 기호
  - 화살표: `→` `⇒`
  - 가운뎃점: `·`
  - 말줄임표: `…`
  - 참고표와 별표: `※` `★`
  - 체크 표시: `✓` `✗`
  - 도형: `●` `■`
  - em dash 와 en dash: `—` `–`
- AI 슬롭 표현
  - 빈 인사와 맺음말
  - 질문 되풀이
  - 과장 수식어 (예: 획기적, 완벽한)
  - 근거 없는 확신
  - 같은 내용 반복
  - 굵게 남용
- 번역투
  - "에 대해"
  - "를 통해"
  - "하는 것이 가능하다"

## 용어

- 어색한 번역어 대신 영어 원어의 한글 발음 표기

  | 사용 | 사용 안 함 |
  |---|---|
  | 캐시 | 임시 저장소 |
  | 커밋 | 위탁 |
  | 훅 | 갈고리 |
  | 페이로드 | 탑재물 |
  | 토큰 | 낱말 조각 |

- 널리 쓰는 약어는 그대로 사용 (예: API, URL)
- 코드 식별자와 파일 이름은 원문 그대로 코드 표기
<!-- tone-compact:rules:end -->

## 동작

| 런타임 | `on` | `off` |
|---|---|---|
| Claude Code | `<설정 폴더>/rules/banker-tone-compact.md` 생성. 세션 시작과 compaction 뒤에 자동 로드 | 파일 삭제 |
| Codex | Codex 가 읽는 전역 지침 파일 끝에 블록 1개 추가 | 그 블록만 제거. 켜기 전 내용으로 복원 |

- 설정 폴더
  - Claude Code: `$CLAUDE_CONFIG_DIR`, 없으면 `~/.claude`
  - Codex: `$CODEX_HOME`, 없으면 `~/.codex`
- Codex 지침 파일
  - `AGENTS.override.md` 에 블록 말고도 내용이 있으면 그 파일
  - 그 밖에는 `AGENTS.md`
- 규칙 원문: 이 파일의 `tone-compact:rules` 표시 사이 구간 하나. 스크립트가 그대로 복사
- 이미 켜져 있으면 변경 없음. banker 업데이트로 규칙이 바뀌었으면 `on` 이 새 규칙으로 교체
- Codex 블록은 `USER:OMX:POLICY` 표시로 감쌈
  - 블록이 남음: `omx setup --merge-agents`, 기본 `omx setup`(team 모드 켜짐, 모델 표만 갱신)
  - 블록이 사라짐: `omx setup --force`, 덮어쓰기 확인, team 모드를 끈 `omx setup`. 그 뒤 `on` 다시 실행
- UTF-8 이 아닌 지침 파일(CP949, UTF-16): 손대지 않고 거부
- Codex 파일 변경 전 내용: `<파일>.tone-compact.bak` (이 계정만 읽기 가능). `off` 결과에 그 경로를 알림
- 같은 파일에 있는 다른 도구의 블록은 건드리지 않음
- `status`: 두 런타임 상태를 모두 표시
- 한 런타임에서 켜도 다른 런타임은 그대로. 필요하면 그쪽에서도 실행

## 문제 해결

- 아래 표에서 파일을 보인다는 것은 `ls -l` 로 그 이름의 종류와 링크 대상 경로를 보이는 것이다. 링크가 아닌 일반 파일임을 본 뒤에만 내용을 연다. 심어 둔 링크가 가리키는 파일(키 등)이 세션에 오르지 않게 한다.
- `<파일>.tone-compact.bak` 은 내용을 열지 않고 경로만 알린다. 지침 파일이 링크였으면 가리키던 파일(키 등)의 사본일 수 있다.

| 메시지 | 조치 |
|---|---|
| 같은 이름의 다른 파일이 있음 | `rules/banker-tone-compact.md` 가 banker 파일이 아님. 지우거나 이름을 바꾸지 않음. 내용을 보이고(링크면 `ls -l` 로 링크와 대상 경로만 보이고 대상 내용은 열지 않음) 어떻게 할지 물은 뒤 다시 실행 |
| 표시의 짝이 맞지 않음 | 지침 파일에 tone-compact 표시 줄이 한쪽만 있거나 문장 속에 들어 있음. 또는 블록 안에 다른 표시 줄이 있음. 짝을 새로 맞추지 않음. 남은 표시 줄을 보이고 지울지 물은 뒤 다시 실행 |
| 설정 폴더가 없음 | 해당 런타임 미설치. 또는 설정 폴더 환경 변수 값 확인 |
| 규칙이 이 버전과 다름 | `on` 한 번 실행 |
| 블록이 Codex 가 읽지 않는 AGENTS.md 에 있음 | `AGENTS.override.md` 가 새로 생김. `on` 실행 시 옮김 |
| AGENTS.override.md 에 블록만 있어 AGENTS.md 가 가려짐 | override 의 다른 내용이 지워짐. `on` 실행 시 AGENTS.md 로 옮기고 빈 override 삭제 |
| 다른 banker 블록만 있어 Codex 가 AGENTS.md 를 읽지 않음 | 메시지가 말한 스킬에서 `on` 실행 |
| UTF-8 이 아닌 파일 | 지침 파일을 바꾸지 않음. 인코딩을 보이고, 백업을 만든 뒤 UTF-8 로 바꿀지 물은 뒤 다시 실행 |
| 끊어진 링크라 그대로 두었습니다 | AGENTS.md 가 가리키는 파일이 없음. 링크를 지우거나 바꾸지 않음. 링크와 대상을 보이고 어떻게 할지 물은 뒤 다시 실행 |
| AGENTS.md 가 끊어진 링크라 on 이 블록을 옮기지 못함 | AGENTS.override.md 에 블록만 남았고 AGENTS.md 가 가리키는 파일이 없음. 링크를 지우거나 바꾸지 않음. 링크와 대상을 보이고 어떻게 할지 물은 뒤 `on` 실행 |
| 쓰는 사이에 같은 이름이 생겨 그대로 두었습니다 | 다른 프로그램이 그 사이에 같은 이름을 만들었음(링크일 수 있음). 지우거나 바꾸지 않음. 무엇인지 보이고(링크면 `ls -l` 로 링크와 대상 경로만 보이고 대상 내용은 열지 않음) 어떻게 할지 물은 뒤 다시 실행 |
| 일반 파일이 아님 | 지침 파일 자리(AGENTS.md, AGENTS.override.md)의 폴더나 특수 파일, 그 백업 자리(`<파일>.tone-compact.bak`)의 폴더는 지우지 않음. 무엇인지 사용자에게 보이고, 옮기거나 이름을 바꿀지 물은 뒤 다시 실행 |
| 32MiB 보다 큰 파일 | 지침 파일(AGENTS.md, AGENTS.override.md)이 32MiB 를 넘음. 읽지도 바꾸지도 않음. 그 파일이 무엇인지 보이고, 줄일지 옮길지 물은 뒤 다시 실행 |
| 다른 banker 지침 작업이 끝나지 않아 그대로 두었습니다 | 다른 banker 스킬의 `on`, `off` 가 도는 중. 잠시 뒤 다시 실행. 끝나지 않은 작업이 남긴 잠금은 1분 뒤 저절로 넘어감. 1분이 지나도 같거나 잠금 자리가 폴더면 잠금 경로를 보이고 어떻게 할지 물은 뒤 다시 실행. 잠금을 임의로 지우지 않음 |
| 네트워크 공유가 잠금 자리에 계속 ESTALE(오래된 파일 핸들)을 돌려줘 그대로 두었습니다 | Codex 폴더가 NFS 같은 네트워크 공유에 있고 공유가 파일 핸들을 잃음. 잠시 뒤 다시 실행. 계속되면 공유 연결 상태를 확인하도록 알림. 잠금을 임의로 지우지 않음 |
| 쓸 권한이 없음 | 해당 파일과 폴더 권한 확인 |
