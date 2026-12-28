# 규칙, 후보안, 패널의 형식

`persona-source.mjs` 의 `plan` 과 `fetch` 가 읽고 쓰는 파일이다. 다른 스킬은 `panel.json` 만 보고 패널을 쓸 수 있다.
JSON 은 모두 `schemaVersion: 1` 이다.

## 규칙 파일(`plan --rules`)

```json
{ "candidates": [
  { "id": "A", "recommended": true, "seed": "<아무 문자열>",
    "rule": {
      "country": "Korea", "split": "train", "audience": "<대상 설명>",
      "workforce": true,
      "occupations": [{ "value": "<occupations 명령에 나온 값 그대로>", "tier": 1 }],
      "excludedOccupations": [],
      "bands": [[20, 34], [35, 49], [50, 64]],
      "size": 30, "quota": "equal", "shortageFallback": "tier2-then-tier3",
      "assumptionFields": ["digital_literacy"]
    } } ] }
```

| 칸 | 뜻 | 없으면 |
|---|---|---|
| `country` | 등록표의 국가 | 오류 |
| `split` | 언어가 나뉜 국가의 분할 | 확인한 분할 |
| `audience` | 대상 설명 | 오류 |
| `workforce` | `true` 면 비근로자를 뺌 | 오류 |
| `occupations` | 뽑을 직업. `tier` 1은 정확한 직업, 2는 가까운 직업, 3은 같은 업종. `occupations` 명령은 일부 행만 조회하므로 드문 직업은 그 목록에 없을 수 있음 | 모든 직업 |
| `excludedOccupations` | 뺄 직업 값 | 없음 |
| `bands` | 나이 구간. 겹치지 않는 오름차순. 한국은 19세, 그 밖은 18세부터 | 오류 |
| `size` | 인원 1~100 | 30 |
| `quota` | `equal` 만 있음. 나이 구간과 성별 칸마다 같은 수. 인구 비율이 아님 | `equal` |
| `shortageFallback` | `tier2-then-tier3` 는 1단계가 모자란 칸을 2, 3단계로 채움. `none` 은 1단계만 씀 | `tier2-then-tier3` |

## 뽑는 순서

1. 시드로 파일의 row group 순서를 정하고 다섯 개씩 인구 열을 읽는다.
2. 1단계 직업만으로, 3번의 한도를 지키면서 모든 칸이 차면 멈춘다. 규칙에 적은 직업 수가 적어 그럴 수 없으면 적은 직업이 그 한도까지 모였을 때 멈춘다. 아니면 끝까지 읽는다.
3. 칸마다 시드 순서로 뽑는다. 그대로는 칸이 모자랄 때만 한도를 넘겨 더 뽑는다.
   - 한 직업은 칸의 3분의 1까지
   - 비근로자(`무직` 등)는 직업이 아니므로 이 한도에 걸리지 않고, 조회한 그 칸의 후보에서 차지하는 비율만큼. `workforce` 가 `true` 면 후보에 없음
   - 비근로자 값이 `미확인` 인 국가는 가려낼 수 없어 모든 값에 직업의 한도를 적용
4. 남은 자리는 `shortageFallback` 에 따라 다음 단계로 채운다.

같은 원천, 커밋, 규칙, 시드는 늘 같은 명단을 만든다. 묶음은 일부만 담으므로 네트워크와 명단이 다르다.

- 맞는 사람이 0명이면 `plan` 이 종료 1 로 끝나고 파일을 쓰지 않는다. 묶음이면 `export --rule` 을 안내한다.
- `plan` 은 후보안마다 뽑힌 비근로자의 인원을 알린다.
- 표에 없는 칸이 규칙에 있으면 `plan` 이 거부한다.
- `excludedOccupations` 의 값이 조회한 행에 하나도 없으면 `plan` 이 그 값을 알린다. 철자가 틀렸으면 고쳐서 다시 실행한다.

## panel-candidates.json(`plan --out`)

```json
{ "schemaVersion": 1, "candidates": [
  { "id": "A", "recommended": true, "rule": {}, "seed": "", "sha": "<커밋>",
    "origin": { "kind": "network", "bundleSha256": null, "sourceRows": 1000000, "totalRows": 1000000 }, "uuidListSha256": "",
    "shortage": [{ "band": "20-34", "sex": "여자", "want": 5, "got": 3, "pool": 3, "scannedRows": 1000000, "sourceRows": 1000000, "totalRows": 1000000 }],
    "members": [{ "uuid": "", "globalRow": 0, "age": 0, "sex": "", "occupation": "", "region": "", "tier": 1 }] } ] }
```

- 본문은 없다.
- `uuidListSha256` 은 `members` 의 uuid 를 순서대로 줄바꿈(LF)으로 이은 글의 sha256 이다. 다르면 `fetch` 가 거부하고, `plan` 을 다시 실행하면 새로 뽑는다.
- `sha` 는 40자리 커밋이다. 브랜치 이름이면 파일을 읽지 않는다.
- `origin` 은 사람을 뽑은 원천이다. `kind` 는 `network`, `import`(등록한 묶음), `attached`(동봉 묶음)이고, 묶음이면 `bundleSha256` 이 있다. `sourceRows` 는 그 원천에서 읽을 수 있는 사람 수, `totalRows` 는 데이터셋 전체의 행 수다. `fetch` 는 여기 적힌 원천만 쓰고, 그 묶음이 없으면 멈춘다.
- `scannedRows` 가 `sourceRows` 와 같은 부족은 원천을 모두 읽고도 모자란 것이다. 묶음이면 데이터셋에는 더 있을 수 있다. 이 패널은 부족을 적은 채 `fetch` 할 수 있다.
- `scannedRows` 가 `sourceRows` 보다 작은 부족은 `일부만 조회` 이다. 데이터에 사람이 없다는 뜻이 아니다. 이때 `members` 는 비어 있고 `fetch` 가 거부한다. `plan` 을 다시 실행하면 이어서 한다.

## panel.json(`fetch --out <폴더>`)

```json
{ "schemaVersion": 1,
  "source": { "dataset": "", "revision": "<커밋>", "url": "", "license": "", "licenseUrl": "", "attribution": "",
    "notices": [""], "caveats": [""], "changes": "", "split": "", "seed": "", "files": [""], "origin": {} },
  "ruleSha256": "", "excludedGroups": [""], "shortage": [],
  "personas": [
    { "id": "P01", "uuid": "", "file": "", "row": 0, "globalRow": 0, "tier": 1,
      "facts": { "age": 0, "sex": "", "occupation": "", "education": "", "region": "" },
      "summary": "", "rawRef": "private/P01.json", "nameCheck": null, "assumptions": [] } ] }
```

| 칸 | 누가 채우나 |
|---|---|
| `source.changes` | `fetch`. 네트워크면 전체에서 고른 인원, 묶음이면 묶음을 만들 때 바꾼 것과 그 묶음에서 고른 인원 |
| `facts` | `fetch`. 데이터의 값 그대로 |
| `summary` | 패널을 쓰는 스킬. 이름을 바꾼 뒤의 요약 |
| `nameCheck` | 패널을 쓰는 스킬. `replaced` 또는 `none-confirmed`. `null` 은 아직 확인하지 않음 |
| `assumptions` | 패널을 쓰는 스킬. `{field, value, reason, label: "가정"}`. 사실과 섞지 않음 |

- `ruleSha256` 은 규칙의 키를 정렬하고 공백 없이 쓴 JSON 의 sha256 이다.
- 같은 폴더에 `fetch` 를 다시 실행하면 원천, 커밋, 규칙, 명단이 같을 때만 이미 채운 `summary`, `nameCheck`, `assumptions` 를 지킨다. 다른 패널이면 빈 값으로 새로 쓰고, 새 명단에 없는 `private/` 의 본문 파일을 지운다.
- 다른 패널의 본문을 저장하기 시작하면 이전 `panel.json` 을 먼저 지운다. 중간에 멈추면 `panel.json` 이 없으므로 같은 명령을 다시 실행한다.
- `row` 는 파일 안의 행 번호, `globalRow` 는 분할 전체의 행 번호다. 둘 다 0부터 센다.

## private/P01.json

`{ schemaVersion, id, uuid, revision, globalRow, row }`. `row` 에 본문 열이 있다.

- 본문에는 합성 인물의 이름이 들어 있다. `private/` 는 결과물에 넣지 않는다.
- `fetch` 는 응답마다 커밋(`x-revision`), 행 번호, uuid, 인구 열을 명단과 대조한다. 행 번호나 값이 다르면 종료 코드 1로 끝내고 `panel.json` 을 쓰지 않는다.
- 행 조회가 다른 커밋을 돌려주거나 응답하지 않으면 고정한 커밋의 파일에서 읽고, row group 하나를 읽을 때마다 저장한다. 한 번에 100MB 까지 받는다. 남으면 종료 코드 3 으로 끝나고, 같은 명령을 다시 실행하면 남은 사람만 받는다.
