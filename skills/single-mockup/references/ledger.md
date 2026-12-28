# 장부와 재개 파일 형식

세션이 바뀌거나 압축된 뒤에는 장부 `ledger.jsonl` 과 재개 파일 `RESUME.md` 두 개만 읽고 이어 받음.

| 파일 | 위치 | 쓰는 때 |
|---|---|---|
| `ledger.jsonl` | `<작업 폴더>/ledger.jsonl` | 항목 하나의 상태가 바뀔 때마다 한 줄 |
| `RESUME.md` | `<작업 폴더>/RESUME.md` | 단계 경계마다, 압축 전, 백그라운드 실행을 띄운 직후 |

- 이유: 압축 뒤에는 끝난 항목과 띄운 PID 가 대화에 남아 있지 않음

## 1. `ledger.jsonl` 한 줄 형식

한 줄은 JSON 객체 하나. 덧붙이기만 함. 지난 줄은 고치거나 지우지 않음.

| 필드 | 형 | 필수 | 뜻 |
|---|---|---|---|
| `step` | 정수 | 필수 | [SKILL.md](../SKILL.md) 흐름 단계 번호(0~7) |
| `item` | 문자열 | 필수 | 항목 이름. 질문 번호, 작업 묶음 번호, 검사 대상, 관문 번호와 짧은 뜻 |
| `status` | 문자열 | 필수 | 아래 상태 값 가운데 하나 |
| `evidence` | 문자열 | 필수 | 판정 근거. 보고 JSON 경로나 명령과 종료 코드 |
| `before`, `after`, `reason`, `at` | 문자열 | 기준 개정 줄만 | 이전 기준, 바꾼 기준, 사유, 시각. 규칙은 [gates.md](gates.md) 2절 |

| `status` 값 | 뜻 | 이어 받을 때 |
|---|---|---|
| `done` | 끝남. 기계 판정이나 단계 검토자([gates.md](gates.md) 머리 정의) 판정을 통과 | 건너뜀 |
| `fail` | 실행했으나 판정을 통과하지 못함 | 다시 돌림 |
| `provisional` | 사용자 답 없이 권장값으로 진행한 결정, 또는 그 결정에 따라 끝낸 항목 | 건너뜀. 결정이 바뀌면 `redo` 줄을 더함 |
| `redo` | 결정이 바뀌어 다시 해야 함 | 다시 돌림 |

규칙
- 같은 `step` 과 `item` 이 여러 줄이면 마지막 줄이 현재 상태. 고쳐서 통과한 항목은 실패한 줄과 같은 `step`, `item` 으로 적음. 이름이 다르면 실패가 남음
- `evidence` 에 비밀값, 토큰, 내부 비밀번호를 넣지 않음
- `evidence` 의 경로는 작업 폴더 기준 상대 경로나 절대 경로
- 한 줄은 한 번에 덧붙임(쓰는 법은 3절). 여러 에이전트가 같은 장부에 동시에 써도 줄이 섞이지 않게 함
- 검사 대상별 세부 결과는 도구의 보고 JSON 에 둠. 장부에는 묶음 하나의 결과만 한 줄
- 첫 줄은 시작 시각: `{"step":0,"item":"작업 시작","status":"done","evidence":"<YYYY-MM-DD HH:MM>"}`. 시점 관문은 이 시각부터 셈

## 2. 예시 5줄

```jsonl
{"step":0,"item":"A1 동작 범위","status":"done","evidence":"1회차 답: 모든 동작(권장)"}
{"step":0,"item":"B2 화면 시계","status":"provisional","evidence":"2회차 답 없음. 권장값 --clock recorded 로 진행"}
{"step":3,"item":"빌드","status":"done","evidence":"out/build.json, 종료 0, 경고 dynamic-import-expr 1건"}
{"step":4,"item":"관문 2(놓친 파일 0)","status":"fail","evidence":"out/check.json browser.missedFiles 3"}
{"step":4,"item":"면제 api GET /api/ads","status":"done","evidence":"광고 자리라 받는 팀이 보지 않음. allow.list, out/check.json browser.allowed"}
```

1묶음 답은 질문마다 한 줄씩. `build-single` 이 이 네 줄을 보고 본 빌드를 시작함

```jsonl
{"step":0,"item":"A1 동작 범위","status":"done","evidence":"답: 원래 서비스의 모든 동작"}
{"step":0,"item":"A2 입력 형태","status":"done","evidence":"답: 빌드된 정적 폴더"}
{"step":0,"item":"A3 API 응답 출처","status":"done","evidence":"답: 브라우저 녹화(HAR)"}
{"step":0,"item":"A4 페이지 범위","status":"done","evidence":"답: 진입과 링크로 가는 페이지"}
```

- `evidence` 는 사용자가 한 답. 묻지 않은 질문을 `done` 으로 적지 않음
- 묻지 않고 권장값으로 정할 수 있는 때는 둘뿐임. `status` 는 `provisional`, `evidence` 는 `물을 수 없는 실행: <까닭>` 이나 `묻지 말라는 요청: <사용자의 말>` 로 시작함

## 3. 읽고 쓰는 법

현재 상태 목록. 같은 `step` 과 `item` 은 마지막 줄만 나옴

```bash
node "<R>/workdir.mjs" ledger "<작업 폴더>/ledger.jsonl"
```

다시 돌릴 항목(`fail`, `redo`)만

```bash
node "<R>/workdir.mjs" ledger "<작업 폴더>/ledger.jsonl" --todo
```

검토자에게 줄 기준 개정 줄만. 검토자는 장부를 읽지 않음([gates.md](gates.md) 3절)

```bash
node "<R>/workdir.mjs" ledger "<작업 폴더>/ledger.jsonl" --amendments --out "<작업 폴더>/amendments.json"
```

- 쓰는 중에 끊긴 줄처럼 JSON 객체가 아닌 줄은 건너뛰고 줄 번호를 표준 오류와 마지막 줄의 `broken` 에 냄. 그 항목은 다시 적음
- 줄 더하기: bash 는 `>>`, PowerShell 은 `Add-Content -Encoding utf8`, 그 밖은 파일 도구. PowerShell 5.1 의 `>>` 는 UTF-16 이라 쓰지 않음
- 결정이 바뀌면 `provisional` 줄을 찾아 그 결정에 따라 달라지는 항목마다 `redo` 줄을 더함

## 4. `RESUME.md` 틀

아래 틀을 `<작업 폴더>/RESUME.md` 로 복사해 채움. 덮어써서 늘 최신본 하나만 둠.

```markdown
# RESUME: <서비스 이름> 단일 파일 목업

갱신: <YYYY-MM-DD HH:MM>
작업 폴더: <작업 폴더 절대 경로>
장부: <작업 폴더 절대 경로>/ledger.jsonl

## 현재 단계
- 흐름 <번호>단계(<짧은 뜻>)
- 지난 관문: 시점 관문 <번호>(<짧은 뜻>) <통과 시각 또는 미통과>
- 다음 관문: 시점 관문 <번호>(<짧은 뜻>) 예산 <시각>
- 예산 대비: <실제 경과> / <예산> (1.5배를 초과하면 즉시 단계별 표로 보고)

## 입력과 결과
| 항목 | 경로 |
|---|---|
| 사이트 폴더 | <절대 경로> |
| 응답 표 | <작업 폴더>/mock.json 또는 없음 |
| 고정한 시각 | <녹화 시각 / `--clock` 값 / 실제 시계> |
| `--ready` 선택자 | <선택자> |
| 단일 파일 | <작업 폴더>/out/<이름>.html |
| 마지막 빌드 보고 | <작업 폴더>/out/build.json |
| 마지막 검사 보고 | <작업 폴더>/out/check.json, compare.json |

## 열린 결정
| 질문 | 지금 쓰는 값 | 상태 | 바뀌면 다시 할 항목 |
|---|---|---|---|
| <A1 동작 범위 같은 번호와 짧은 이름> | <값> | <답 받음 / provisional> | <단계와 짧은 뜻> |

## 다음 명령
1. <조건이 있으면 조건 먼저. 이어서 명령 한 줄>
2. <다음 명령>

## 띄운 PID
| PID | 하는 일 | 완료 파일 | 띄운 시각 |
|---|---|---|---|
| <PID> | <짧은 뜻> | <절대 경로> | <HH:MM> |

- 살아 있는지는 PID 로만 봄: bash `ps -p <PID>`, PowerShell `Get-Process -Id <PID>`. `pgrep -f` 는 쓰지 않음
- 완료 파일이 있으면 그 행을 지우고 장부에 한 줄 더함

## 메모
- <다음 작업자가 알아야 할 것. 없으면 지움>
```

## 5. 이어 받는 순서

순서가 중요한 절차. 아래 순서를 바꾸지 않습니다.

1. `RESUME.md` 를 읽음
2. 띄운 PID 마다 살아 있는지와 완료 파일로 상태를 봄
3. 장부를 3절의 `--todo` 명령으로 읽어 `fail`, `redo` 항목을 고름
4. `RESUME.md` 의 다음 명령부터 이어 감
5. 끝나면 `RESUME.md` 를 새로 쓰고 장부에 한 줄 더함
