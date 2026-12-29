# 파일의 형식

세션과 에이전트가 쓰는 JSON 의 형식이다. 필요한 절만 읽는다. 예는 모두 한 강좌 신청 mock 에서 이어지는 값이다. 형식만 따르고 대상, 직업, 나이 구간, 번호는 검토할 mock 에 맞게 정한다.

## 모든 파일의 규칙

- UTF-8 의 올바른 JSON 이다. `schemaVersion` 은 1이다(`panel-rules.json`, 답 파일, `seats.json` 에는 없음).
- 표에 없는 키를 더하면 검사가 실패한다. 빈 값도 키를 적는다(`""`, `[]`, `null`).
- 번호의 형식

| 대상 | 형식 | 대상 | 형식 |
|---|---|---|---|
| 화면 | `S01` | 의견 | `O01` |
| 상태 | `S01:a` | 실제 사용자 관찰 | `U01` |
| 항목 | `S01-1`(화면 번호와 순번) | 결정 | `D01` |
| 확인 조작 | `S01-1-P1` | 새 문구 | `C01` |
| 교차 조작 | `X01` | 사람 | `P01` |

- 선택자는 `explore snapshot`, `elements.json`, `agents/screens/` 에 나온 것을 그대로 옮긴다.
- 문장은 짧은 개조식으로 쓴다. 장식 기호, 이모지, em dash 를 쓰지 않는다. 사람 이름을 적지 않는다.

**동작(`steps`)**

| `do` | `selector` | `value` |
|---|---|---|
| `click`, `tap`, `hover` | 필요 | 안 씀 |
| `fill` | 필요 | 넣을 글 |
| `press` | 있으면 그 요소에서 누름 | 키 이름(예: `Tab`, `Enter`) |
| `goto` | 안 씀 | mock 안의 주소(예: `#/list`) |
| `scroll` | 그 요소까지 | 또는 내릴 픽셀. 둘을 함께 주면 그 요소 안을 내림 |
| `wait` | 나타날 때까지 기다릴 요소 | 또는 기다릴 밀리초 |

- `ready` 는 동작이 끝난 뒤 보여야 하는 요소다. 없으면 `null`.

**기대 결과(`expect`)**: `check` 는 `text`(보이는 요소 하나의 글자가 `value` 와 같음), `exists`(보임), `absent`(보이지 않음) 가운데 하나다.

## 프로그램이 쓰는 파일

아래는 읽기만 한다. 고치면 해시 검사가 실패한다.

- `run.json`, `turn.json`, `look-made.json`, `to-send.json`, `status.json`, `preflight.json`, `base.html`, `elements.json`, `agents/screens/`, `agents/writers.json`, `agents/brief-*.md`, `shots/`(`shots/look.json` 은 제외), `spec/`
- `panel-candidates.json`, `approval-1.json`, `approval-2.json`
- `previews.json`, `previews/img/`, `previews/elements/`, `checkpoint-2/`
- `modify/approved-*`, `out/`, `diff-catalog.json`, `preview-compare.json`, `recheck.json`, `report.json`

`panel.json` 은 `summary` 와 `assumptions` 만, `after-plan.json` 은 `reason` 만 채운다. `status.json` 은 승인했지만 만들지 못한 항목을 `unresolved` 로 적을 때만 고친다(`modify.md` 의 "만들지 못한 항목").

`elements.json` 은 몇 MB 가 될 수 있다. 통째로 읽지 말고 필요한 화면만 찾는다. 에이전트에게는 화면마다 줄인 `agents/screens/<화면>.json` 을 준다.

| 파일 | 담긴 것 |
|---|---|
| `elements.json` | `items` 에 상태마다의 요소. `screen`, `state`, `selector`, `role`, `text`, `attrs`(`placeholder` 같은 속성), `rect`(CSS 픽셀), `visible`, `contrast`, `style`(`styles` 목록의 순번). `unstable` 에 저절로 바뀌는 자리 |
| `agents/screens/S01.json` | `summary`(제목, 화면 크기, 과업), `states`(이름, 설명, 진입 동작), `elements` 에 보이는 요소 한 줄씩. `"box": true` 는 자기 글 없이 칸이나 카드로 보이는 요소이고, 선택자는 칸 전체를 가리킴 |

## 1단계: screen-plan.json

```json
{ "schemaVersion": 1,
  "groups": [{ "id": "apply", "name": "강좌 신청", "screens": ["S01", "S02"] }],
  "screens": [
    { "id": "S01", "title": "강좌 목록", "route": "/", "scope": "screen", "viewport": "desktop", "priority": 1,
      "tasks": ["들을 강좌 고르기"],
      "states": [{ "key": "a", "caption": "처음 화면", "steps": [], "ready": { "selector": "h1" }, "clip": null }],
      "observed": ["남은 자리가 없는 강좌도 상세 단추가 같은 모양"], "cautions": [] },
    { "id": "S02", "title": "신청 정보 입력", "route": "/", "scope": "screen", "viewport": "desktop", "priority": 2,
      "tasks": ["이름과 생년월일 넣기"],
      "states": [
        { "key": "a", "caption": "빈 입력란",
          "steps": [{ "do": "click", "selector": "[data-course=\"c1\"]" }, { "do": "click", "selector": "[data-page=\"info\"]" }],
          "ready": { "selector": "#birth" }, "clip": null },
        { "key": "error", "caption": "생년월일을 비우고 다음을 누름",
          "steps": [{ "do": "click", "selector": "[data-course=\"c1\"]" }, { "do": "click", "selector": "[data-page=\"info\"]" },
            { "do": "fill", "selector": "#name", "value": "가나다" }, { "do": "click", "selector": "[data-do=\"info\"]" }],
          "ready": { "selector": "#birth" }, "clip": null }],
      "observed": [], "cautions": [] }] }
```

| 칸 | 뜻 |
|---|---|
| `route` | `explore` 가 `주소` 로 알린 그 화면의 주소(예: `/`, `/#/list`, `/list`). 보고서에 경로로 보이고, `#/list` 처럼 적으면 그 화면을 여는 링크가 됨. 이동에는 쓰지 않음. 진입은 `steps` 로 적음 |
| `scope` | `screen`, 또는 화면 전반의 예시면 `wide` |
| `viewport` | `run.json` 의 `viewports` 에 있는 번호 |
| `priority` | 중요도. 1이 가장 중요 |
| `tasks` | 그 화면에서 사용자가 하려는 일. 의견을 이 글로 배정함 |
| `states[].key` | 파일 이름으로 쓸 수 있는 짧은 이름. 빈칸과 쌍점 금지. 대소문자만 다른 이름 금지 |
| `clip` | 화면의 일부만 찍을 때 `{x, y, w, h}`(CSS 픽셀) |

## 1단계: coverage.json

```json
{ "schemaVersion": 1,
  "unpressed": [{ "screen": "S01", "selector": "button[data-kind=\"음악\"]", "name": "음악", "reason": "다른 종류 단추와 같은 동작" }],
  "notReached": [{ "what": "결제 실패 화면", "reason": "mock 에 그 화면이 없음" }] }
```

## 3단계: panel-rules.json

칸의 뜻은 `<P>/references/panel-contract.md` 의 "규칙 파일" 에 있다. 이 스킬에서는 권고안 하나와 대안 1~2개, 인원 25~50이다.

```json
{ "candidates": [
  { "id": "A", "recommended": true, "seed": "seed-1",
    "rule": { "country": "Korea", "split": "train", "audience": "강좌를 찾는 성인", "workforce": false,
      "occupations": [], "excludedOccupations": [], "bands": [[20, 39], [40, 59], [60, 79]], "size": 30,
      "quota": "equal", "shortageFallback": "none", "assumptionFields": ["digital_literacy", "device"] } },
  { "id": "B", "recommended": false, "seed": "seed-1",
    "rule": { "country": "Korea", "split": "train", "audience": "강좌를 찾는 사무직 직장인", "workforce": true,
      "occupations": [{ "value": "경리 사무원", "tier": 1 }, { "value": "회계 사무원", "tier": 1 }, { "value": "총무 사무원", "tier": 1 }, { "value": "사무 보조원", "tier": 2 }],
      "excludedOccupations": [], "bands": [[20, 34], [35, 49], [50, 64]], "size": 30,
      "quota": "equal", "shortageFallback": "tier2-then-tier3", "assumptionFields": ["digital_literacy", "device"] } }] }
```

- `assumptionFields` 는 아래에서 고른다.

| 값 | 뜻 |
|---|---|
| `career` | 경력. 그 일을 한 기간과 익숙한 정도 |
| `digital_literacy` | 디지털 숙련 |
| `device` | 주로 쓰는 기기 |
| `task_condition` | 과업 조건. 그 일을 할 때의 상황(예: 이동 중, 한 손, 급함) |
| `disability` | 장애. 보기, 듣기, 손 쓰기의 어려움 |
| `trade_context` | 업무 맥락. 하는 일에서 이 화면을 쓰는 까닭 |

- 직업 값은 `checkpoints.md` 의 3단계에서 받아 둔 `<실행 폴더>/occupations.md` 에서 그대로 옮긴다.

## 3단계: decisions-1.json

```json
{ "schemaVersion": 1, "checkpoint": 1, "decisions": [
  { "id": "D01", "targets": [],
    "options": [
      { "id": "A", "text": "강좌를 찾는 성인", "previewIds": [], "incompatibleWith": [] },
      { "id": "B", "text": "강좌를 찾는 사무직 직장인", "previewIds": [], "incompatibleWith": [] }],
    "pick": "A", "why": "신청 자격과 가격 안내가 직업을 가리지 않음",
    "confidence": 0.84, "confidenceWhy": "올린 요인: 화면에 직업 조건이 없음. 낮춘 요인: 대상을 직접 적은 글이 없음",
    "askCandidate": true, "ask": true, "research": [], "belowThreshold": false, "openQuestion": null }] }
```

- 확인 1의 결정에는 항목이 없으므로 `targets` 는 `[]` 다.
- 확신, 조사, 질문의 칸은 아래 `decisions-2.json` 과 같다.

## 확인 1, 2: 답 파일

`checkpoint answer <번호> --answer <파일>` 로 넘긴다. 이름은 `answer-1.json`, `answer-2.json` 으로 한다. 번호와 값은 그 실행에 있는 것만 쓴다.

권고대로 승인한 답:

```json
{ "answer": "approved", "answeredBy": "user", "userText": "권고대로 승인", "changes": [] }
```

확인 1에서 일부를 바꾼 답:

```json
{ "answer": "changed", "answeredBy": "user", "userText": "D01 은 사무직 직장인으로", "candidate": "B",
  "changes": [{ "target": "D01", "to": "강좌를 찾는 사무직 직장인" }] }
```

확인 2에서 일부를 바꾼 답:

```json
{ "answer": "changed", "answeredBy": "user", "userText": "S02-2 거절, D03 은 1번, S02-1 은 예시를 입력란 위에, 나머지는 권고대로",
  "changes": [
    { "target": "S02-2", "action": "reject" },
    { "target": "D03", "choice": 1, "confidence": 0.9, "confidenceWhy": "막던 변수를 사용자가 답함" },
    { "target": "S02-1", "instruction": "예시 문구를 입력란 위에 둠" }] }
```

| 칸 | 값 |
|---|---|
| `answer` | `approved`(권고대로), `changed`(일부 변경), `stopped`(중단) |
| `answeredBy` | 꼭 적음. 사용자가 직접 답했으면 `user`, 시험 실행의 답은 `test`. 기본값 없음 |
| `userText` | 꼭 적음. 사용자가 한 말 그대로. 선택지를 눌렀으면 그 글. 승인 기록에 남고 승인 해시에 들어감 |
| `changes` | `changed` 일 때만. 바꿀 대상마다 하나 |
| `recommended` | 확인 2의 `changed` 에만. 할 권고 번호의 목록(예: `[1, 2]`). 순서나 개수로 고른 답에 씀. 나머지 권고는 거절로 기록 |

| 확인 | 대상 하나를 바꾸는 방법(하나만 적음) |
|---|---|
| 1 | `to` 새 값 / `unclear` 모호한 까닭(권고값을 유지) |
| 2 | `action` `approve`, `reject` / `option` 다른 선택지 / `choice` 남은 질문의 답 번호 / `instruction` 사용자가 말로 한 수정 요청 / `unclear` 모호한 까닭(그 항목을 보류) |

- 확인 1에서 `to` 가 있으면 `candidate`(준비한 후보안) 또는 `rule`(새 추출 규칙 전체) 가운데 하나를 함께 적는다. 새 규칙은 프로그램이 검증하고 권고안과 같은 원천에서 다시 추출한다. 프로그램이 쓰는 `approval-1.json` 의 `approvedPanel` 에는 승인한 `rule`, `seed`, `sha`, `origin`(원천)이 있고, 넷 가운데 하나라도 후보안과 달라지면 `panel fetch` 가 거부한다. 권고와 같은 답은 `changes` 에 적지 않고 `userText` 에만 남긴다.
- `choice` 는 1부터 센다. `target` 은 결정 번호이고, 다시 산정한 `confidence` 와 `confidenceWhy` 를 함께 적는다. 기준은 `checkpoints.md` 의 "답을 옮기는 방법".
- `instruction` 에는 사용자가 정한 문구를 글자 그대로 옮긴다. 문안 합의가 이 글을 보고 그 문구를 고치지 않는다. `option` 을 함께 적을 수 있다. 화면을 바꾸지 않는 선택지와는 함께 쓰지 않는다.

## 4단계: private/names.json

```json
{ "schemaVersion": 1, "people": [
  { "id": "P01", "names": ["홍가람"], "recheck": "", "ordinary": [{ "text": "가람", "why": "mock 의 강의실 이름" }] },
  { "id": "P02", "names": [], "recheck": "본문 열을 다시 읽음. 이름 없이 직업으로만 부름", "ordinary": [] }] }
```

- `people` 에는 패널의 모든 사람이 한 번씩 있다.
- `names` 는 원문에 글자 그대로 있는 두 글자 이상의 이름이다. 드문 직함이 붙은 호칭은 직함까지 적는다. 비어 있으면 `recheck` 에 다시 확인한 결과를 적는다.
- `ordinary` 는 이름의 일부가 보통 낱말일 때, 또는 mock 이 이미 보이는 이름일 때만 까닭과 함께 적는다. 결과물의 이름 검사에서만 쓴다. `과장`, `주무관` 같은 흔한 직함은 적지 않아도 되고, 적어도 된다.

## 4단계: panel.json 에 채울 칸

사람마다 `summary` 와 `assumptions` 만 채운다. 나머지는 `panel fetch` 가 쓴다.

```json
{ "summary": "소매업체에서 장부를 맡음. 숫자 오차를 꼼꼼히 확인하고 점심시간에 짧게 휴대전화를 씀",
  "assumptions": [{ "field": "device", "value": "휴대전화 위주", "reason": "짧은 틈에 확인하는 생활", "label": "가정" },
    { "field": "digital_literacy", "value": "보통", "reason": "업무에서 표 계산 프로그램을 씀", "label": "가정" }] }
```

- 승인한 규칙의 `assumptionFields` 마다 하나씩, 모든 사람에게 적는다. 빠지면 `panel fetch` 가 사람과 항목을 알리고 단계를 끝내지 않는다.
- 원문에 있는 사실은 가정으로 적지 않는다. `label` 은 늘 `가정` 이다.
- 같은 뜻은 같은 값으로 적는다. `digital_literacy` 는 `낮음`, `보통`, `높음`, `device` 는 `휴대전화 위주`, `컴퓨터 위주`, `둘 다`, `disability` 는 `없음` 또는 어려운 점이다. 나머지는 20자 안팎의 말로 적는다.
- 원문에 단서가 없으면 `reason` 에 `원문에 단서 없음` 이라고 적는다. 모든 사람을 같은 값으로 채우지 않는다.

## 5단계: assignments.json

```json
{ "schemaVersion": 1,
  "rows": [
    { "personaId": "P01", "screen": "S01", "task": "들을 강좌 고르기" },
    { "personaId": "P02", "screen": "S02", "task": "이름과 생년월일 넣기" }],
  "uncoveredScreens": [] }
```

- `opinions assign` 이 쓴다. `task` 는 `screen-plan.json` 의 그 화면 `tasks` 와 글자가 같다.
- 사람이 모자라 과업을 다 배정하지 못한 화면은 `uncoveredScreens` 에 `{ "screen", "reason" }` 으로 적는다.

## 5, 6단계: opinions.json

```json
{ "schemaVersion": 1, "frozenSha256": "",
  "opinions": [
    { "id": "O01", "personaId": "P01", "synthetic": true, "stance": "no-issue", "screen": "S01", "state": "a",
      "selector": "", "objectLabel": "", "shotRef": "S01:a", "text": "점심시간에 잠깐 보는데 시간이랑 가격이 한 줄이라 고르기 쉬워요",
      "evidence": { "kind": "text", "value": "" }, "verdict": "screen-wide", "verdictReason": "화면 전체에 대한 의견", "attempt": 1 },
    { "id": "O02", "personaId": "P02", "synthetic": true, "stance": "issue", "screen": "S02", "state": "error",
      "selector": "#page > p", "objectLabel": "오류 안내", "shotRef": "S02:error", "text": "손주 것을 넣는데 뭐가 틀렸다는 건지 몰라 이름부터 다시 봤어요",
      "evidence": { "kind": "text", "value": "형식이 올바르지 않습니다" }, "verdict": "confirmed", "verdictReason": "", "attempt": 1 }],
  "discarded": [],
  "userObservations": [{ "id": "U01", "text": "생년월일을 어떻게 쓰는지 묻는 전화가 많음", "source": "" }] }
```

| 칸 | 값 |
|---|---|
| `text` | 55자 이하 |
| `stance` | `issue`(지적), `no-issue`(지적 없음) |
| `shotRef` | `화면:상태`. `screen`, `state` 와 같음 |
| `evidence.kind`, `evidence.value` | `text` 는 화면에 있는 글자 그대로. `element` 는 그 요소의 선택자를 글자 그대로(예: `"value": "#birth"`). `measurement` 는 크기나 대비 같은 측정값 |
| `verdict` | 6단계에서 적음. 5단계에는 `""` |
| `attempt` | 다시 만든 의견은 2. 버린 원문은 `discarded` 에 같은 `id` 로 `{ "id", "text", "reason" }` |
| `userObservations` | `run.json` 의 `request.observations` 를 그대로 옮김 |

- `element` 의 `value` 에 설명을 적으면 `opinions check` 가 실패한다. 모양이나 자리의 설명은 `text` 에 적는다. `no-issue` 의견도 같다.
- `frozenSha256` 은 `opinions check --freeze` 가 채운다.

## 7단계: items.json

```json
{ "schemaVersion": 1, "items": [
  { "id": "S02-1", "screen": "S02", "state": "a", "title": "생년월일 쓰는 방법 안내", "opinions": [], "userObservations": ["U01"],
    "selectors": ["#birth"], "problem": ["입력란의 안내가 YYYYMMDD 뿐이고 글자를 넣으면 사라짐"], "fix": ["입력란 아래에 예시를 늘 보이게 둠"],
    "decisionId": "D01", "irreversible": false, "dependsOn": [],
    "display": { "declared": "visual", "final": null, "reason": "", "promoted": false }, "wording": [] },
  { "id": "S02-2", "screen": "S02", "state": "error", "title": "오류 안내에 고칠 방법 적기", "opinions": ["O02"], "userObservations": ["U01"],
    "selectors": ["#page > p"], "problem": ["안내 문구에 틀린 칸과 고칠 방법이 없음"], "fix": ["틀린 칸과 쓰는 방법을 적음"],
    "decisionId": "D02", "irreversible": false, "dependsOn": [],
    "display": { "declared": "wording", "final": null, "reason": "", "promoted": false },
    "wording": [{ "selector": "#page > p", "objectLabel": "오류 안내", "kind": "text", "before": "형식이 올바르지 않습니다", "after": "생년월일을 숫자 8자리로 입력" }] },
  { "id": "S02-3", "screen": "S02", "state": "a", "title": "이름과 생년월일의 순서", "opinions": ["O02"], "userObservations": [],
    "selectors": ["#name", "#birth"], "problem": ["틀린 칸이 아래에 있는데 이름부터 다시 봄"], "fix": ["생년월일을 먼저 받음"],
    "decisionId": "D03", "irreversible": false, "dependsOn": [],
    "display": { "declared": "visual", "final": null, "reason": "", "promoted": false }, "wording": [] }],
  "excluded": [{ "sources": ["S01:observed1"], "why": "남은 자리가 없는 강좌도 상세 화면은 볼 수 있어야 하므로 그대로 둠", "coveredBy": "" }] }
```

- `excluded` 에는 항목으로 만들지 않은 지적의 번호와 까닭을 적는다. 까닭이 같으면 번호를 한 줄에 모은다. 없으면 `[]` 다. `coveredBy` 에는 그 지적을 함께 고치는 항목의 번호를, 없으면 `""` 을 적는다. 번호를 적으면 `items check` 가 그 항목에 넣으라고 돌려보낸다.
- `observed` 의 번호는 화면과 순서다. `S01:observed1` 은 `screen-plan.json` 의 S01 에 적은 첫 번째 글이다. 항목에 넣을 때는 그 항목에 `"observed": ["S01:observed1"]` 을 더한다.
- `display.declared` 만 적는다. `final`, `reason`, `promoted` 는 `preview build` 가 채운다.
- `wording` 의 `kind`: `text`, `placeholder`, `aria-label`, `title`, `alt`.
- `before` 는 `elements.json` 의 값 그대로다. 없던 속성은 `null` 이다. `text` 에는 `null` 을 쓰지 못한다.
- 한 항목이 다른 화면이나 다른 상태의 문구도 바꾸면 그 문구에 `at` 을 더한다(예: `"at": "S03:a"`). 없으면 항목의 화면과 상태다. `before` 는 그 상태의 값이다. 시안 검사, 제시본, 01 이 그 화면의 문구로 확인하고 보인다.
- `after` 는 권고안의 문구다. 권고가 지금 그대로면 바꾸는 안 가운데 첫 번째의 문구를 적는다. `before` 와 같으면 `items check` 가 거부한다. 다른 안의 문구가 다르면 그 안의 `options` 의 `text` 에 새 문구를 적고, 화면에 넣는 글은 `copy.json` 에 `option` 을 붙여 적는다.

## 7단계: decisions-2.json

```json
{ "schemaVersion": 1, "checkpoint": 2, "decisions": [
  { "id": "D01", "targets": [{ "item": "S02-1", "defaultAction": "implement" }],
    "options": [
      { "id": "A", "text": "입력란 아래에 예시를 늘 보임", "previewIds": [], "incompatibleWith": [] },
      { "id": "B", "text": "지금 그대로 둠", "previewIds": [], "incompatibleWith": [], "keep": true }],
    "pick": "A", "why": "글자를 넣는 동안에도 쓰는 방법을 볼 수 있음", "confidence": 0.9, "confidenceWhy": "올린 요인: 화면에서 안내가 사라지는 것을 확인",
    "askCandidate": false, "ask": false, "research": [], "belowThreshold": false, "openQuestion": null },
  { "id": "D02", "targets": [{ "item": "S02-2", "defaultAction": "implement" }],
    "options": [
      { "id": "A", "text": "틀린 칸과 쓰는 방법을 적음", "previewIds": [], "incompatibleWith": [] },
      { "id": "B", "text": "지금 그대로 둠", "previewIds": [], "incompatibleWith": [], "keep": true }],
    "pick": "A", "why": "지금 문구로는 어느 칸이 틀렸는지 알 수 없음", "confidence": 0.93, "confidenceWhy": "올린 요인: 같은 문구가 이름이 빈 때에도 나옴",
    "askCandidate": false, "ask": false, "research": [], "belowThreshold": false, "openQuestion": null },
  { "id": "D03", "targets": [{ "item": "S02-3", "defaultAction": "hold", "holdReason": "below-threshold" }],
    "options": [
      { "id": "A", "text": "생년월일을 먼저 받음", "previewIds": [], "incompatibleWith": [] },
      { "id": "B", "text": "지금 순서를 지킴", "previewIds": [], "incompatibleWith": [], "keep": true }],
    "pick": "A", "why": "자주 틀리는 칸을 먼저 끝냄", "confidence": 0.7, "confidenceWhy": "낮춘 요인: 신청서의 접수 순서를 화면에서 알 수 없음",
    "askCandidate": true, "ask": true,
    "research": [{ "round": 1, "checked": "모든 상태의 입력 순서", "result": "순서를 정한 까닭이 화면에 없음", "from": 0.65, "to": 0.7 }],
    "belowThreshold": true,
    "openQuestion": { "variable": "종이 신청서의 순서", "question": "종이 신청서도 이름을 먼저 받습니까",
      "choices": [{ "text": "아니요", "leadsTo": "A" }, { "text": "예", "leadsTo": "hold" }] } }] }
```

| 칸 | 규칙 |
|---|---|
| `targets` | 이 결정에 든 항목. 한 항목은 결정 하나에만 듦 |
| `defaultAction` | `implement`(구현), `hold`(보류), `none`(권고안이 지금 그대로) |
| `holdReason` | `hold` 일 때만. `no-preview`, `below-threshold`, `dependency`, `conflict` |
| `options` | 둘 이상. 지금 그대로 두는 안에는 `"keep": true` |
| `previewIds` | `[]` 로 둠. 프로그램이 채움 |
| `incompatibleWith` | 함께 쓸 수 없는 `{ "item", "option" }`. 없으면 `[]` |
| `belowThreshold` | 확신이 0.80 이하이면 `true`. 이때 `research`, `openQuestion` 이 있어야 하고 `implement` 는 못 씀 |
| `research` | 회차 1~3마다 확인한 것, 결과, 확신의 변화. 문안 합의를 거치지 않고 제시본에 `조사 이력` 으로 그대로 보이므로, 처음부터 사용자가 읽을 짧은 글로 적음. 선택자나 파일 이름을 넣지 않음 |
| `openQuestion.choices` | 답마다 정해지는 선택지 번호 또는 `hold` |
| `askCandidate` | 9단계에서 대안 시안을 만들 질문 후보. 3개까지 |
| `ask` | 확인 2에서 실제로 물을 결정. 3개까지. 10단계에서 확정 |

## 8, 9단계: copy.json

화면에 새로 넣는 글이다. 이미 있던 글을 바꾸는 것은 `items.json` 의 `wording` 에 적는다. 새 문구가 없어도 파일은 필요하다. 그때는 `entries` 를 `[]` 로 둔다.

```json
{ "schemaVersion": 1, "entries": [{ "id": "C01", "item": "S02-1", "option": "A", "text": "예: 1958년 3월 5일은 19580305" }] }
```

- `item` 은 항목 번호, 또는 문서 전체면 `DOC` 다. `option` 이 `null` 이면 그 항목의 모든 선택지에 쓴다.
- 값이 끼는 글은 값 앞뒤의 조각마다 한 줄이다. 방법은 `previews.md` 의 "새 문구".
- 화면을 채우려고 지어낸 값(예: 이름, 전화번호)에는 `"example": true` 를 더한다. 제시본과 01 이 예시 값이라고 밝힌다.

## 9단계: 변경 묶음

`previews/changes/<묶음>/<항목>-<선택지>.json`. 작성 규칙은 `previews.md` 에 있다.

```json
{ "schemaVersion": 1, "items": [{ "item": "S02-1", "option": "A" }], "requires": [],
  "baseSha256": "0000000000000000000000000000000000000000000000000000000000000000",
  "edits": [{ "op": "insert-after", "find": "placeholder=\"YYYYMMDD\" value=\"${now.birth}\">",
    "text": "<span class=\"hint\" data-mx=\"add\" data-mx-item=\"S02-1\">예: 1958년 3월 5일은 19580305</span>", "layer": "template", "copyIds": ["C01"] }],
  "stateSteps": [],
  "probes": [{ "id": "S02-1-P1", "from": { "screen": "S01", "state": "a" },
    "steps": [{ "do": "click", "selector": "[data-course=\"c2\"]" }, { "do": "click", "selector": "[data-page=\"info\"]" }],
    "ready": { "selector": "#birth" }, "expect": [{ "selector": "[data-mx-item=\"S02-1\"]", "check": "exists" }], "why": "시안에 쓰지 않은 강좌" }],
  "probeSkipReason": "", "why": "같은 템플릿을 쓰는 모든 강좌에 예시를 보임" }
```

| 칸 | 규칙 |
|---|---|
| `items` | 항목 하나와 선택지 하나. 조합 묶음은 둘 이상 |
| `requires` | 이 항목의 `dependsOn` |
| `baseSha256` | `run.json` 의 `base.sha256`. 예의 0을 그 값으로 바꿈 |
| `op` | `replace`, `insert-before`, `insert-after` |
| `find` | 기준 문서에 정확히 한 번 나오는 글 |
| `layer` | `css`, `html`, `template`, `logic`, `text` |
| `copyIds` | 이 편집이 넣는 새 문구의 번호 |
| `stateSteps` | 이 변경 때문에 진입 동작이 달라지는 상태마다 `{ "screen", "state", "steps", "ready" }` |
| `probes` | 항목마다 3개까지. 없으면 `probeSkipReason` 에 까닭 |
| `removes` | 이 변경으로 화면에서 사라지는데 항목의 `fix` 와 `wording` 에 없는 글자마다 `{ "text", "why" }`. 없으면 적지 않음 |

## 10, 11단계: cross-probes.json

`previews/cross-probes.json`. 11단계에 새로 나온 것은 `modify/cross-probes.json` 에 같은 형식으로 쓴다.

```json
{ "schemaVersion": 1,
  "candidates": [{ "token": "hint", "writer": "S02-1", "reader": "base", "where": "기준 문서 412행", "verdict": "unrelated", "why": "글자 모양만 함께 쓰고 찾는 코드가 없음", "probeIds": [] }],
  "probes": [] }
```

- `token`, `writer`, `reader`, `where` 는 `candidates.json` 의 값을 그대로 옮긴다. 글자가 다르면 판정하지 않은 후보로 본다.
- `verdict` 가 `probe-added` 면 `probes` 에 조작을 더하고 그 번호를 `probeIds` 에 적는다. `probes` 의 형식은 변경 묶음과 같고 `items`(관련 항목 번호 목록)가 더 있다.
- `expect` 는 관련 항목 하나만 적용한 화면에서도 맞아야 한다. 프로그램이 항목마다 따로 적용해 보고, 어느 것에서도 맞지 않으면 거부한다. 두 변경이 함께 있어야 나오는 모습은 `expect` 에 적지 않는다.

예: 신청 화면의 안내(S02-1)와 오류 글(S02-2)이 만나는 자리. 오류 글은 원래 있던 요소이므로 한 항목만 적용한 화면에서도 보인다.

```json
{ "schemaVersion": 1,
  "candidates": [{ "token": "birth", "writer": "S02-1", "reader": "S02-2", "where": "S02-2 편집 1", "verdict": "probe-added", "why": "오류 글이 새 안내 바로 밑에 나옴", "probeIds": ["X01"] }],
  "probes": [{ "id": "X01", "items": ["S02-1", "S02-2"], "from": { "screen": "S02", "state": "a" },
    "steps": [{ "do": "click", "selector": "[data-do=\"info\"]" }], "ready": { "selector": "#birth" },
    "expect": [{ "selector": "#page > p", "check": "exists" }], "why": "안내와 오류 글이 함께 보이는 때" }] }
```

- 재생한 교차 조작의 그림은 `previews/combination/probe-X01.png`, 11단계에서는 `modify/approved-shots/probe-X01.png` 다. 여러 변경이 만난 모습은 이 그림으로 본다.

## 10, 11단계: review.json 에 채울 칸

`previews/review.json` 과 `modify/review.json` 의 후보마다 아래 세 칸만 채운다.

| 칸 | 값 |
|---|---|
| `verdict` | `intended`(의도한 변화), `conflict`(충돌) |
| `why` | 판정의 근거. 제시본과 보고서에 그대로 나오므로 화면의 말로 적음 |
| `resolution` | 충돌일 때만. 고쳤으면 비워 두고 다시 실행하면 프로그램이 채움. 더 고치지 못하면 `remaining` |

- 채울 칸만 고친다. 파일을 다시 쓰다 `key` 를 빠뜨리면 나머지 칸으로 차이를 찾는다. 어느 차이인지 하나로 정해지지 않거나 차이가 바뀌었으면 그 답을 비우고 까닭을 한 번 알린다. 사용자에게 묻지 않고 다시 답한다.
- `like` 의 값이 같은 후보는 모양이 같은 요소의 같은 차이다. 하나에만 적으면 비어 있는 나머지에 같은 판정이 들어간다.
- `why` 에 선택자, CSS 속성 이름(예: `color`, `font-size`), 확인 조작 번호, `fix`, `pixels` 를 적으면 `preview combine` 과 `modify compose` 가 거부한다. "글자색", "글자 크기", "제안" 처럼 풀어 쓴다. 화면에 있는 낱말은 따옴표로 묶으면 적을 수 있다.

## 2, 9, 10, 14단계: 그림을 본 기록에 채울 칸

`shots/look.json`(현재 화면 캡처)과 `previews/look.json`(시안)에는 그림마다 한 줄이 있다. 프로그램이 줄을 만들고, 그림을 본 쪽은 `saw` 를 채우고, 시안이면 `fix` 도 채운다.

```json
{ "id": "V001", "file": "previews/img/V001.png", "sha256": "...", "saw": "신청 단추가 파란 바탕에 흰 글자. 박스가 단추를 가리킴. 아래 안내 글이 오른쪽에서 잘림", "fix": "안내 글이 잘리지 않게 칸을 넓힘" }
```

- 그림마다 그 그림에서만 보이는 것을 적는다. 빈 칸과 여러 그림에 똑같이 적은 글(예: `이상 없음`)은 보지 않은 것으로 센다.
- `fix` 에는 고칠 점을 적고, 없으면 `없음` 이라고 적는다. 확인 2의 글과 결과 보고에 고치지 않은 점으로 나온다.
- 채울 칸만 고친다. 파일을 통째로 다시 쓰다 `sha256` 같은 칸을 빠뜨려도, 그림이 그대로면 프로그램이 되살린다.
- 그림이 바뀌면 그 줄의 `saw` 와 `fix` 가 비워지고, 까닭이 그 줄의 `cleared` 와 다음 명령들의 출력에 나온다. 사용자에게 묻지 않고 그 그림만 다시 본다. 전 그림에 적은 글을 똑같이 옮기면 보지 않은 것으로 센다.
- 브리핑은 `agents/briefing-look-<화면>.json` 에 장마다 한 줄이 있다. `saw`, `fits`, `fix` 를 채운다. `slide` 는 프로그램이 적은 장의 글, 결과 표시, 바뀐 값이다. `fits` 는 그것이 그림과 맞으면 `맞음`, 아니면 `다름: <까닭>` 이다. 장이나 그림이 바뀌면 비워진다. 문안 합의로 바뀐 글은 비우지 않는다. 장마다 어떤 모습에서 `다름` 이었는지는 프로그램이 `agents/briefing-wrong.json` 에 센다.

## 11단계: 보완 기록

`modify/supplements/<순번>-<항목>.json`(예: `1-DOC.json`, `2-S02-1.json`). 앞에 0을 붙여도 되지만 `seq` 와 같은 수여야 한다. 적용 순서는 `seq` 를 따른다. 규칙은 `modify.md` 에 있다.

승인 내용 기록(문서 제목):

```json
{ "schemaVersion": 1, "seq": 1, "item": "DOC", "active": true, "reason": "document", "author": "writer-1",
  "edits": [{ "op": "replace", "find": "<title>느루 강좌</title>", "text": "<title>느루 강좌 (개선안)</title>", "layer": "html", "copyIds": [] }],
  "stateSteps": [], "probeChanges": [], "intendedDiffs": [], "why": "개선본임을 제목에 표시" }
```

품질 보완 기록:

```json
{ "schemaVersion": 1, "seq": 2, "item": "S02-1", "active": true, "reason": "accessibility", "author": "writer-1",
  "edits": [{ "op": "insert-before", "find": "dialog { border: 0;", "text": ".hint[data-mx-item] { color: #6d5f68; }\n", "layer": "css", "copyIds": [] }],
  "stateSteps": [], "probeChanges": [],
  "intendedDiffs": [{ "selector": "#page > label:nth-of-type(2) > span", "states": ["*"], "property": "color", "from": "rgb(148, 133, 143)", "to": "rgb(109, 95, 104)", "why": "대비 3.5에서 6.0" }],
  "why": "작은 글자의 대비를 올림" }
```

- `beforeSha256`, `afterSha256` 은 적지 않는다. `modify compose` 가 채운다.
- `active` 는 `true` 로 쓴다. 기록을 빼는 일은 `compare` 가 한다. 승인했지만 만들지 못한 항목만 예외로, 그 기록 파일을 지운다(`modify.md` 의 "만들지 못한 항목").
- `states` 는 `S02:a` 같은 상태, 확인 조작 번호, 또는 모든 곳을 뜻하는 `*` 다.
- `intendedDiffs` 의 `selector`, `from` 은 `modify/approved-elements.json` 의 값을 글자 그대로 옮긴다. 다르게 적은 선택자는 같은 요소를 가리켜도 선언으로 세지 않는다. `to` 는 계산된 값(예: `rgb(109, 95, 104)`)이다.
- `x`, `y`, `w`, `h`, `order`, `graphic`, `pixels` 만 `null` 을 쓸 수 있다.
- `property` 의 값

| 부류 | 값 |
|---|---|
| 있음과 내용 | `exists`, `text`, `graphic`, `pixels` |
| 자리와 크기 | `x`, `y`, `w`, `h`, `order` |
| 글자 | `color`, `fontSize`, `fontWeight`, `fontFamily`, `lineHeight`, `letterSpacing`, `textDecoration` |
| 모양 | `backgroundColor`, `backgroundImage`, `borderColor`, `borderWidth`, `borderStyle`, `borderRadius`, `padding`, `boxShadow`, `outline`, `outlineOffset`, `opacity`, `filter`, `transform`, `fill`, `stroke` |
| 배치 | `margin`, `gap`, `display`, `position`, `inset`, `flex`, `order`, `justifyContent`, `alignItems`, `alignSelf`, `textAlign` |
| 앞뒤 가상 요소 | `::before.` 나 `::after.` 뒤에 `content`, `w`, `h` 또는 위의 글자, 모양, 배치 값 |

- 표에 없는 CSS 속성(예: `white-space`)은 그 이름으로 선언하지 못한다. 대신 달라지는 값(글이 여러 줄이 되면 `h`, 폭이 바뀌면 `w`)을 선언하고, 잴 수 있는 값이 그대로면 `pixels` 를 선언한다.
- 화면의 모습이 바뀌지 않는 기록은 `intendedDiffs` 를 `[]` 로 둔다.
- `probeChanges`: 이 기록 때문에 기대 결과가 달라지는 확인 조작마다 `{ "id", "expect", "why" }`.

## 13단계: compare-review.json 에 채울 칸

`modify/compare-review.json` 의 후보마다 아래 세 칸만 채운다.

| 칸 | 값 |
|---|---|
| `accepted` | 필요한 변화면 `true`, 아니면 `false` |
| `evidence` | 근거. 측정값이 있으면 값으로(예: `대비 3.1에서 4.6`). 보고서에 그대로 나오므로 사용자가 읽을 글로 적음. `review.json` 의 `why` 처럼 내부 말을 적으면 `compare` 가 거부함 |
| `reviewer` | 검토자의 이름. 그 기록의 `author` 와 달라야 함 |

`key` 를 빠뜨린 답은 위의 `review.json` 과 같이 다룬다.

## 13단계: recheck.json

검토 에이전트가 이 꼴로 `agents/recheck-<번호>.json` 에 항목마다 하나씩 답하고, 프로그램이 `recheck.json` 을 만든다.

```json
{ "schemaVersion": 1, "checks": [
  { "item": "S02-1", "order": "before-first", "result": "resolved", "withinApprovedFix": true, "evidence": "입력란에 글자가 있어도 예시가 보임" }] }
```

- `order` 는 `recheck-input.json` 의 값 그대로다.
- `result`: `resolved`(해소), `partly`(일부), `unresolved`(미해소).
- `withinApprovedFix`: 바뀐 내용이 `recheck-input.json` 의 `fix`(승인한 내용) 안에 있으면 `true`.

## 14단계: briefing/S01.json

화면마다 파일 하나. 장을 고르고 글을 쓰는 규칙은 `briefing.md`.

```json
{ "schemaVersion": 1,
  "slides": [
    { "state": "a", "opinion": "", "items": ["S01-1"], "who": "", "when": "",
      "now": "남은 자리가 없는 강좌도 상세 단추가 같은 모양",
      "head": "신청할 수 없는 강좌에 마감 표시를 붙임", "body": "신청할 수 있는 강좌의 모양은 그대로 둠",
      "cur": [], "aft": [], "aftBy": "", "curSteps": [], "aftSteps": [] },
    { "state": "a", "opinion": "O01", "items": [], "who": "돌봄 종사자", "when": "이동 중에 한 손으로 봄",
      "now": "", "head": "시간과 가격을 한 줄에 그대로 둠", "body": "마감 표시는 단추 자리에만 붙임",
      "cur": [], "aft": [], "aftBy": "", "curSteps": [], "aftSteps": [] }] }
```

| 칸 | 값 |
|---|---|
| `state` | 그 화면의 상태. `after-plan.json` 에서 `origin` 이 `new` 인 상태도 씀 |
| `opinion` | 의견 번호 또는 `""`. 의견의 화면과 상태가 이 장과 같아야 함 |
| `items` | 장에 더 이을 항목 번호. 의견이 이어진 항목은 저절로 들어가므로 적지 않아도 됨 |
| `who`, `when` | 의견이 있는 장에는 꼭 적음. 없는 장에는 비움. 16자, 30자 이하 |
| `now` | 의견이 없는 장에는 꼭 적음. 있는 장에는 비움. 60자 이하 |
| `head`, `body` | 모든 장에 꼭 적음. 42자, 110자 이하 |
| `cur`, `aft` | 현재 화면과 개선 화면에서 짚을 상자. 상자 하나는 선택자의 배열이고, 여럿이면 모두를 감쌈. 예: `[["#list"], ["#sort", "#clear"]]` 는 상자 둘. `cur` 의 마지막 상자에는 의견이 가리킨 것을 둠. `cur` 의 선택자는 `agents/screens/<화면>.json`, `aft` 의 선택자는 `shots/aft/elements.json` 의 그 화면과 상태에서 찾음 |
| `aftBy` | `"review"` 면 `after-plan.json` 의 `aftSteps` 로 만든 개선 화면을 찍음. `origin` 이 `existing` 이고 `aftSteps` 가 있는 상태에만. 그 밖은 `""` |
| `curSteps`, `aftSteps` | 상태를 만든 뒤 더 하는 동작. 모양은 `steps` 와 같음 |

짚는 자리

| 장 | `cur` | `aft` |
|---|---|---|
| 판정이 `confirmed` 이고 `selector` 가 있는 의견 | 필수 | 필수 |
| 자리를 정하지 못한 의견(`screen-wide`, `route-mismatch`, `not-found`) | 비움 | 비움 |
| 의견이 없는 장 | 둘 다 적거나 둘 다 비움 | 왼쪽과 같음 |
| 개선 화면에서 만들 수 없는 상태 | 위와 같음 | 비움 |
| 개선 화면에만 있는 상태(`origin` 이 `new`) | 현재 화면에 없으면 비워도 됨 | 위와 같음 |

- 그 화면의 의견은 한 번씩, 상태는 한 번 이상 나와야 한다. 화살표, 가운뎃점, 줄임표, 느낌표, 긴 줄표, 그림 문자는 거부한다.
- `origin` 이 `existing` 이고 `aftSteps` 가 있는 상태에는 `aftBy` 가 `"review"` 인 장이 있어야 한다. `originalReplay` 가 `intended-change` 면 그 상태의 모든 장이 그래야 한다.

## 이어질 스킬을 위한 접점

이 스킬은 화면 검토만 한다. 기능 요구를 모으는 `persona-feedback-function` 이 생기면 아래만 함께 쓴다.

| 접점 | 약속 |
|---|---|
| 패널 | setup 스킬의 `panel.json`. 이 스킬 없이도 만들 수 있음 |
| 실행 | `run.json` 의 `kind`. 지금은 `ui` 하나 |
| 의견의 근거 | `evidence.kind`. 값의 종류를 늘릴 수 있음 |
| 확인 | 결정, 답, 승인 기록의 형식. 화면에 기대지 않음 |
| 화면 검토 전용 | 표시 유형, 시안, 비교 기록 |
| 코드 | `run-state.mjs`, `schema.mjs`, `find-setup.mjs`. 화면 코드에 기대지 않음 |
