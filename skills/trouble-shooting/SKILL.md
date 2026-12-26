---
name: trouble-shooting
description: "문제를 조사해 현상, 문제점, 원인, 해결방법, 조치계획을 세우고 표로 간결히 보고함. `--no-plan` 이면 해결방법까지만 함. 원인은 근거로 확인하고, 고치지 않고 보고만 함. 'trouble-shooting'/'트러블슈팅'/'원인 분석'/'장애 분석'/'문제 해결 보고' 시 사용."
argument-hint: "[--no-plan] [문제 설명]"
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# trouble-shooting - 현상, 문제점, 원인, 해결방법, 조치계획 표

문제를 조사해 현상, 문제점, 원인, 해결방법, 조치계획을 세우고 표 하나로 간결히 보고한다. `--no-plan` 이면 조치계획을 빼고 해결방법까지만 한다.
답변은 한글.

## 원칙

- 보고만 한다. 고치거나 설정을 바꾸거나 커밋하거나 push 하지 않는다. 디버그 출력 추가, 의존성 설치, 서비스 재시작도 하지 않는다. 조치는 사용자가 지시한 뒤에 한다.
- 원인은 근거로 확인한다. 확인하지 못한 원인은 "추정" 이라 쓰고 확신 수준(0.00~1.00)과 확인할 방법을 붙인다.
- 현상 칸에는 관찰한 사실만 쓴다. 영향은 문제점 칸에, 발생 이유는 원인 칸에 쓴다.
- 재현은 읽기 명령과 시험 실행처럼 안전한 것만 바로 한다. 비용이 들거나 되돌리기 어려운 재현(유료 API, 삭제, 배포)과 운영 DB, 운영 서버 접근은 읽기만 하더라도 먼저 묻고, 승인을 받은 뒤에만 한다.
- 보고에 싣는 모든 내용(표, 근거, 오류 원문, 로그, 명령 출력, 인용한 파일 줄)에서 비밀값(키, 토큰, 비밀번호)은 가린다.

## 1. 대상

- 인자로 준 문제 설명, 이번 대화의 오류와 증상, 사용자가 붙여 넣은 로그를 본다.
- 무엇이 문제인지 알 수 없으면 조사 전에 한 번만 묻는다.

## 2. 조사

1. 현상: 언제, 어디서, 무엇이 어떻게 나타나는지 관찰한 사실을 모은다. 오류 메시지 원문과 재현 조건을 적는다.
2. 재현: 안전한 범위에서 같은 현상을 다시 낸다. 재현하지 못하면 현상 칸에 "재현 안 됨" 이라 쓰고, 근거에 시도한 방법을 적는다.
3. 문제점: 그 현상이 왜 문제인지 적는다. 누구에게 어떤 영향이 얼마나 있는지(범위, 심각도)를 쓴다.
4. 원인: 가설을 세우고 증거로 확인하거나 기각한다. 증상이 아니라 근본 원인을 찾는다. 원인에 닿을 때까지 "왜" 를 묻는다.
5. 해결방법: 원인을 없애는 방법을 적는다. 선택지가 여럿이면 권고안을 하나 고르고 이유를 짧게 쓴다. 증상만 가리는 방법은 임시방편이라고 밝힌다.
6. 조치계획: 할 일을 순서대로 적는다. 단계마다 확인 방법을 붙이고, 마지막에 되돌리는 방법을 적는다. 필요하면 담당과 시점을 적는다. `--no-plan` 이면 이 단계를 건너뛴다.

근거는 다시 확인할 수 있게 남긴다(파일과 줄, 로그 줄, 명령과 출력).

## 3. 보고

1. 첫 줄: 결론 한 줄. 무엇이 왜 문제이고 무엇을 하면 되는지 쓴다.
2. 표: 문제마다 한 행이다. 원인이 같은 증상은 한 행으로 묶는다.

| # | 현상 | 문제점 | 원인 | 해결방법 | 조치계획 |
|---|---|---|---|---|---|
| 1 | 관찰한 사실 | 왜 문제인가, 영향 | 근본 원인(확인 또는 추정) | 원인을 없애는 방법 | 1. 할 일 2. 확인 3. 되돌리기 |

- `--no-plan` 이면 조치계획 열을 뺀다.
- 칸은 짧게 쓴다. 한 칸에 한두 문장이다. 조치계획은 번호를 붙인 짧은 단계로 쓰고, 단계가 많으면 표에는 요약만 두고 근거 아래에 자세히 쓴다.
- 추정인 원인은 칸에 "(추정, 확신 0.60)" 처럼 표시한다.

3. 근거: 표 아래에 행 번호별로 근거를 짧게 적는다. 추정인 원인은 확인할 방법도 적는다.
4. 마지막 줄: 사용자가 고를 다음 행동을 쓴다. 예를 들어 조치계획대로 진행할지 묻는다. `--no-plan` 이면 조치계획까지 세울지 묻는다.
