# 선택 기능: 값 가리기와 금지어 검사

이 스킬의 목적은 오프라인에서 원본과 같게 동작하는 단일 HTML. 이 문서의 기능은 사용자가 요청할 때만 쓰고, 기본 단계와 관문에는 넣지 않음.

- 표기는 [SKILL.md](../SKILL.md) 경로 표기와 용어 절을 따름

## 1. 응답 값 가리기

2단계 명령 대신 아래를 씀.

```bash
node "<R>/har-to-mock.mjs" "<작업 폴더>/rec.har" --out "<작업 폴더>/mock.json" --api "<API 접두사>" --redact-keys "accessToken,refreshToken,password"
```

- JSON 키 이름과 query 이름이 목록의 낱말과 전체가 같을 때만 값을 `***` 로 바꿈. 대소문자는 무시. 부분 일치 없음(`token` 은 `accessToken` 을 가리지 않음)
- 키가 많으면 줄마다 하나씩 적은 파일을 `--redact-file "<파일>"` 로 줌
- 키 이름은 `mock.json` 의 `routes[].seq[].body` 에서 고름
- 가리지 못하는 것: base64 본문, JSON 이 아닌 글 본문, 글 안에 든 JSON 과 URL
- 결과 JSON 의 `redacted.keys` 는 가린 횟수(같은 키가 100행에 있으면 100). 장부에 적음
- 화면이 원본과 달라짐
  - 화면 글에 쓰는 키(`name`, `title`)를 가리면 그 글이 모두 `***` 가 됨
  - query 키를 가리면 조회 키가 녹화와 달라져 근사 답(`nearestHits`)이 늘어남
  - 토큰을 해석하는 앱은 가린 토큰으로 깨짐. SKILL.md 2단계 인증 가드 길 2 를 씀

## 2. 같은 길이의 가짜 값

1. 가릴 키를 먼저 정함. 사본을 만든 뒤 `har-to-mock` 을 다시 돌리면 사본 편집이 사라짐
2. `mock.json` 을 `mock-edit.json` 으로 복사하고 `routes[].seq[].body` 의 값을 같은 길이 가짜 값으로 바꿈. `enc` 가 `base64` 인 본문은 바꾸지 않음
3. 바꾼 값 수를 장부에 적음
4. 3단계 빌드와 5단계 비교에 모두 `--mock "<작업 폴더>/mock-edit.json"` 을 씀. 한쪽만 바꾸면 화면 비교가 실패함

## 3. 금지어 검사

받는 팀이 모르는 내부 말(서비스 버전 이름, 작업 경로)이 결과에 남았는지 봄.

1. `<작업 폴더>/forbid.list`(UTF-8)에 줄마다 낱말 하나
2. 4단계 명령에 `--forbid "<작업 폴더>/forbid.list"` 를 더함. 정적 검사 `forbidden-terms` 가 봄. 주지 않으면 건너뜀
3. 안내 문서는 에이전트의 검색 도구로 낱말마다 찾음

- 훑는 범위: 디자인 블록, 그림과 글꼴 자료 블록, 페이지 틀, 앱 JS, 응답 표. base64 본문은 뺌
- 못 찾는 것: JSON 이스케이프(`\u` 꼴, `\/`)로 적힌 글과 base64 로 넣은 파일. 줄바꿈이 CRLF 인 JS 와 JSON 이 여기에 듦
- 걸린 곳은 `items[].where`

| `where` | 자리 | 할 일 |
|---|---|---|
| `design`, `assets`, `page`, `vfs-other` | 디자인 블록, 그림과 글꼴 자료 블록, 페이지 틀, 그 밖의 내장 파일 | 사본에서 지우고 다시 빌드 |
| `vfs-script`, `mock` | 앱 JS, 응답 표 | 사본에서 지우거나 `--forbid-allow` 로 면제 |
| `config` | 설정 블록의 페이지 목록, 시계, 브라우저 저장소 값 | `--storage` 값이나 빌드 인자를 바꿈 |
| `other` | 블록 밖 HTML(파일 틀, 런타임) | 도구 결함 후보로 보고 |

- 면제 파일은 줄마다 낱말, 탭, 사유. `--forbid-allow "<작업 폴더>/forbid-allow.list"`. 그 낱말이 `vfs-script`, `mock` 에서만 걸릴 때만 면제되고 `allowed[]` 에 남음

## 4. 받는 팀 안내에 더하는 문장

[handoff-template.md](handoff-template.md) 의 2절에 해당하는 것만 넣음.

- 값을 가렸으면: "값 {가린 횟수}건은 `***` 로 가렸습니다"
- 가짜 값으로 바꿨으면: "값 {바꾼 값 수}건은 같은 길이의 가짜 값으로 바꿨습니다"
