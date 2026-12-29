# 경고와 보고 항목

- 쓰는 곳: [SKILL.md](../SKILL.md) 3, 4, 5단계
- 빌드 보고는 `build.json`, 검사 보고는 `check.json` 과 `compare.json`. 아래 `browser.` 은 검사 보고의 항목

## 1. 빌드 경고

경고는 종료 코드를 바꾸지 않음. 보고의 `warnings[]` 와 표준 오류에 나옴.

| 경고 | 뜻 | 할 일 |
|---|---|---|
| `encoding-replaced` | 정한 인코딩(`charset`)으로 풀지 못한 바이트가 있음. 페이지와 디자인 CSS 는 브라우저처럼 대체 글자로 넣고, 그 밖의 JS 와 CSS 는 원래 바이트 그대로 둠. `count` 는 바이트 수 | 원본 화면에도 깨진 글자가 있으면 그대로 둠. 없으면 사본의 파일을 UTF-8 로 바꿔 다시 빌드 |
| `css-import-condition` | `@import` 의 조건(media, supports, layer)을 블록 하나로 감쌀 수 없어 조건 없이 넣음. 부르는 자리마다 조건이 다르거나 `@namespace` 가 있음 | 사본에서 그 CSS 를 조건마다 다른 파일로 나눠 다시 빌드. 5단계 화면 비교로 확인 |
| `css-import-ignored` | 다른 규칙 뒤에 있거나 주소를 읽을 수 없어 브라우저도 버리는 `@import` 를 지움 | 원본 화면에 그 CSS 가 적용되는지 봄. 적용되면 사본에서 `@import` 를 파일 맨 앞으로 옮겨 다시 빌드 |
| `css-onload` | 디자인 CSS 를 부르는 link 의 `onload` 에 빌드가 읽지 못한 코드가 있음. 디자인 블록에서는 `onload` 가 실행되지 않음. 자기 `media` 나 `rel` 에 글을 넣는 코드만 읽어 켜진 뒤의 상태로 넣음. `rel="preload"` 를 함수로 켜면(`onload="on(this)"` 꼴) link 로 남아 화면은 원본과 같음. 어느 페이지도 보통 link 로 부르지 않는 CSS 면 디자인 블록이 없음 | 사본에서 `onload` 를 지우고 `rel="stylesheet"` 와 켜진 뒤의 `media` 로 고쳐 다시 빌드. 앱이 기다리는 다른 일을 하면 그 코드를 script 로 옮김 |
| `css-missing-url` | CSS `url()`, `image-set()`, `@import` 의 대상 파일이 없음 | `missing-file` 과 같음 |
| `missing-file` | 참조한 파일이 사이트 폴더에 없음 | 원본에서도 실패하면 사본에서 참조를 지우고 다시 빌드. 원본에는 있으면 사이트 폴더에 넣음 |
| `exclude-no-match` | `--exclude` 글롭에 맞는 파일이 없음. 빼려던 파일이 들어갔을 수 있음 | 글롭의 경로를 사이트 폴더 기준으로 고쳐 다시 빌드 |
| `clock-missing` | 응답 표에 녹화 시각이 없거나 응답 표가 없어 시계를 넣지 않음 | 시각을 고정하려면 `--clock <ISO>`, 실제 시계를 고른 것이면 `--clock off` |
| `mock-empty` | 응답 표의 경로가 0개 | `--mock` 파일과 2단계 `--api` 를 확인 |
| `unlisted-page-link` | `--pages` 에 없는 페이지로 가는 링크 | 그 페이지를 `--pages` 에 더함 |
| `dynamic-import-expr` | 식 인자 `import()` | 그 경로가 실제로 불리는지 4단계 놓친 파일로 확인 |
| `inline-style-before-link` | 원본에서 인라인 style 이 디자인 link 보다 앞 | 단일 파일은 디자인 블록이 맨 앞이라 캐스케이드 순서가 바뀜. 5단계 화면 비교로 확인 |
| `doctype-mismatch` | 페이지 doctype 이 html5 꼴(`DOCTYPE html`)이 아님 | 쿼크 모드 화면 차이 가능. 5단계 화면 비교로 확인 |
| `design-small` | 디자인 블록 합계가 2KB 미만이거나 style 전체의 10% 미만 | CSS-in-JS 앱일 가능성. 튜닝할 곳이 적다고 사용자에게 보고. `bytes` 가 0 이면 디자인 CSS 파일이 없는 사이트라 고칠 곳이 없음. 단일 파일은 그대로 동작함 |
| `unreferenced-files` | 어느 페이지도 참조하지 않는 파일. 목록은 `unreferenced` | 앱이 스크립트로 부르는 파일이면 둠. 아니면 `--exclude` |
| `size-over` | 결과가 `--max-mb`(기본 60) 초과 | 쓰지 않는 폴더를 `--exclude` 로 뺌 |

그 밖의 빌드 보고 항목

| 항목 | 뜻 |
|---|---|
| `outSha256` | 결과 파일의 sha256. 검사 보고의 `fileSha256` 과 같으면 같은 파일 |
| `excluded` | `--exclude` 글롭마다 뺀 수. 뺀 폴더는 하나로 셈 |
| `defaultExcluded` | 기본 제외로 뺀 수 |
| `designBlocks[].src` | 디자인 블록 이름. 받는 팀 안내의 디자인 블록 목록 |
| `pages[].path` | 넣은 페이지 |
| `rewrites.externalLinksKept` | `--external keep-links` 로 남긴 바깥 링크 수 |

## 2. 실패 이름

종료 1 이면 `browser.failed` 에 이름이 있음. 정적 검사의 실패는 `static.checks[]` 가운데 `ok` 가 `false` 인 것.

- `single-file`: 마크업이나 디자인 블록이 파일 밖의 주소를 부름. `items[]` 의 주소를 사본에서 고침. `--external keep-links` 로 남긴 바깥 링크는 실패로 보지 않고 `links` 에 수만 적음
- `design-blocks`: 디자인 블록이 없거나 자리가 틀림. 빌드 설정에도 디자인 블록이 없는 파일(디자인 CSS 파일이 없는 사이트)은 `ok` 이고 `warning` 과 표준 오류의 경고만 남음. 설정에는 있는데 파일에 없으면 실패

| 이름 | 까닭 | 볼 항목과 할 일 |
|---|---|---|
| `pages` | 열지 못했거나 그려지지 않은 대상 | `pagesFailed[]`. 3절. `target.stored` 가 있으면 7절 |
| `outward` | 단일 파일이 바깥 주소를 부름 | `lists.outward`. 사본에서 지우거나 사이트에 넣음 |
| `missedFiles` | 내장 파일에 없는 파일을 부름. 원본 폴더판도 실패한 파일은 비교가 있을 때 빠짐(`missedFilesExcluded`) | `lists.missedFiles`. 사이트에 넣음. 원본에서도 없는 파일이면 사본에서 참조를 지우고 다시 빌드. 이미 사이트에 있는 파일이나 녹화한 API 면 런타임이 바꾸지 못하는 요청이므로 [limits.md](limits.md) 3절을 봄 |
| `apiMisses` | 응답 표가 답하지 못한 조회 | `apiMissesNotAllowed`(면제를 뺀 수), `lists.apiMissesNotAllowed`. 녹화를 보충하거나 면제 |
| `storageMisses` | `--storage` 의 값을 브라우저 저장소에 넣지 못함 | `storageMissesNotAllowed`(면제를 뺀 수), `lists.storageMisses`. 값의 크기를 줄이거나 면제 |
| `consoleErrors` | 놓친 요청으로 설명되지 않는 콘솔 오류. 비교가 있으면 그 대상의 원본에 없는 것만, 없으면 모두 | `lists.unexplained`(`inOriginal` 이 `false` 인 것). 비교 없는 4단계에서 원본에도 있는 오류로 실패하면 면제 |
| `diff` | 원본 폴더판과 화면이 다름 | `diffOverOwnLimit`. `--shots` 스크린샷으로 다른 곳을 찾음. `stored` 가 있으면 7절 |
| `apiMissesExtra` | `--compare-serve` 없는 비교에서 원본은 답을 받은 조회 | `lists.apiMissesExtra` |
| `editProbe` | 디자인 블록을 고쳐도 화면이 안 바뀜, 또는 시험을 못 함 | `editProbe`, `editDetail`. 6절 |
| `nav` | 이동 시험 실패 | `nav`, `navDetail`. 4절 |
| `navOutward` | 이동 시험 중 바깥 요청 | `lists.navOutward` |
| `navConsoleErrors` | 이동 시험 중 콘솔 오류. 비교가 있으면 오류가 난 페이지의 원본에 없는 것만 | `lists.navUnexplained` |
| `historySecurityErrors` | history 방식 라우터가 file:// 에서 막힘 | 해시 방식으로 다시 빌드. [bundlers.md](bundlers.md) 8절 |
| `readyMissing` | `--ready` 선택자가 끝내 없음 | `detail[].readyMissing`. 원본에도 없으면 `origReadyMissing` 도 `true` 이고 선택자가 틀린 것. `storedDetail[]` 은 원본에만 있을 때만 실패 |

## 3. 보고 항목

실패한 대상 `pagesFailed[]`

| 항목 | 뜻 |
|---|---|
| `target` | 페이지, query, hash. 저장소를 이어 쓰는 방문이면 바퀴 번호 `stored` |
| `side` | `single`(단일 파일)이나 `original`(원본 폴더판. 단일 파일은 열렸는데 원본이 멈춤) |
| `reason` `timeout` | 기다림 하나가 `--timeout-ms`(기본 30000)를 넘음. 끝나지 않는 스크립트를 찾거나, 느린 화면이면 값을 늘림 |
| `reason` `error` | 페이지를 열지 못함. `error` 의 글을 봄 |
| `reason` `path` | 다른 페이지가 열림. 앱이 주소를 바꾸는지 봄 |
| `reason` `blank` | 보이는 글이나 그림이 없음, 또는 화면 전체가 한 색. 스크린샷을 봄. 잘못 판정하는 화면은 [limits.md](limits.md) 1절 |

종료 코드에 들지 않는 항목

| 항목 | 뜻과 할 일 |
|---|---|
| `readyChecked` | `--ready` 를 줬는지. `false` 면 불러오는 중인 화면을 봤을 수 있음. 선택자를 주고 다시 돌림 |
| `clock` | 검사 브라우저에 고정한 시각. `null` 이면 고정하지 않음(4단계) |
| `serverErrors` | 비교용 로컬 서버가 오류로 500 을 답한 요청 수. 0 이 아니면 `lists.serverErrors` 를 봄. 그 대상의 비교는 믿지 않음 |
| `seqWraps` | 녹화한 수보다 많이 부른 조회 수. 마지막 녹화를 되풀이해 답함. 앞 답 뒤 0.9초 안에 다시 부르는 일이 세 번 이어지면 그때부터 1초 늦춰 답함 |
| `nearestHits`, `lists.nearest` | 정확히 맞는 녹화가 없어 같은 method 와 경로의 가장 가까운 녹화로 답한 조회. 받는 팀 안내의 근사 목록에 적음 |
| `apiMisses`, `storageMisses` | 면제한 것까지 센 수 |
| `allowed`, `allowUnused` | 쓰인 면제 줄과 쓰이지 않은 면제 줄. 쓰이지 않은 줄은 지움 |
| `blockedConnections` | 막은 WebSocket, EventSource, `sendBeacon`. 오프라인 파일에서 늘 막힘. 화면에 영향이 있으면 안내 7절에 적음 |
| `origOutward` | 원본 폴더판이 부른 바깥 주소 수. 실제로 나가지 않고 응답 표나 404 로 답함 |
| `origFailedRequests` | 원본 폴더판에서 실패한 요청 수. 참고 값. 기준으로 쓰지 않음 |
| `origStorageSeeded` | 원본 폴더판에 넣은 저장소 키 수 |
| `firstLoadMs`, `heapMB`, `switchMs` | 첫 로드, heap(`--perf`), 페이지 전환. 앞의 둘은 관문 7 의 값으로 판정 |
| `navSkipped` | 건너뛴 이동 시험. 진입 페이지에 이 창에서 다른 페이지로 가는 링크가 없으면 `link`(나머지는 스크립트로 이동), 페이지가 하나면 모두 |
| `detail[].ms` | 그 대상의 첫 방문에 걸린 시간 |
| `storedDetail[]`, `storedMs` | 저장소를 이어 쓰는 방문의 대상별 결과와 걸린 시간. 7절 |
| `detail[].shots` | `--shots` 폴더에 남긴 그 화면의 그림 이름. 눈으로 견줄 것은 `-single` 과 `-original-1` |
| `detail[].settleStable` | `false` 면 `--settle-max-ms`(기본 8000)까지 화면이 멈추지 않음 |

`partial` 이 `true` 면 브라우저 검사를 하지 않은 것. 까닭은 `browser.reason`.

## 4. 페이지 이동 시험

진입 페이지에서 다른 페이지 하나로 가는 길 11종. 결과는 `nav`, 실패한 까닭은 `navDetail`.

| 이름 | 보는 것 |
|---|---|
| `link` | 이 창에서 다른 페이지로 가는 첫 링크를 눌러 이동. 진입 페이지로 가는 링크, 새 창(`target`)과 내려받기(`download`) 링크는 고르지 않음 |
| `windowOpen` | `window.open(주소)` |
| `windowOpenBlank` | 빈 창을 연 뒤 이동 |
| `sameWindow` | `location` 으로 같은 창 이동. 브라우저가 이동을 바꿔 주지 못하면 `recorded-miss`(실패 아님, `navMisses` 에 기록) |
| `reload` | 이동한 페이지에서 새로 고침 |
| `backForward` | 뒤로, 앞으로 |
| `renamedCopy` | 파일 이름을 바꾼 사본에서 이동 |
| `reopenSameTab` | 이동한 주소를 같은 탭에서 다시 엶 |
| `replaceState` | 다른 페이지에서 `history.replaceState` 로 query 를 바꾼 뒤 새로 고침 |
| `queryChange` | 다른 페이지에서 `location.search` 를 바꿈 |
| `formSubmit` | 다른 페이지에서 GET form 제출 |

## 5. 면제 파일

`--allow <파일>`. 줄마다 종류, 탭, 값, 탭, 사유. `#` 으로 시작하는 줄은 주석.

```text
api	GET /api/ads	광고 자리. 받는 팀이 보지 않음
console	ResizeObserver loop	원본에도 있는 브라우저 경고
storage	big-cache	크기 한도를 넘는 캐시. 화면은 다시 만듦
```

| 종류 | 값 |
|---|---|
| `api` | method 와 경로(`GET /api/x`). query 를 적으면 그 query 만, 안 적으면 모두 |
| `console` | 오류 글의 일부 |
| `storage` | 브라우저 저장소 키 |

- 사유가 없는 줄, 모두 면제하는 값(`*`, 빈 값), 모르는 종류는 종료 2
- 바깥 요청, 놓친 파일, 그려지지 않은 화면은 면제할 수 없음

## 6. 편집 시험

`--edit-probe`. 디자인 블록만 고친 사본을 열어 계산 값과 화면이 함께 바뀌는지 봄. 열 때마다 빈 저장소로 엶(첫 방문). 화면 전체의 차이(`diffRatio`)가 한도(`noiseLimit`)에 못 미치면 고친 요소의 자리만 다시 봄(`elementDiffRatio`, `elementNoiseLimit`). 작은 제목 하나만 바뀌어도 `changed`.

| `editProbe` | 뜻 | 할 일 |
|---|---|---|
| `changed` | 고친 값이 화면에 나옴 | 통과 |
| `unchanged` | 고쳐도 화면이 안 바뀜 | `editDetail` 의 `before` 와 `after` 가 같으면 다른 규칙이나 인라인 style 이 이기는지 확인. 다르면 그 요소가 다른 요소에 덮였거나 첫 화면 밖에 있는 것이라, 첫 화면에 보이는 요소의 `background-color` 를 직접 줌 |
| `not-found` | 진입 페이지에 켜진 디자인 블록 어디에도 화면에 드러나는 색 규칙이 없음. 고칠 곳을 직접 줬는데 켜진 블록이 하나도 없어도 같음. 안내는 `editDetail.reason` | 고칠 곳을 직접 줌. 켜진 블록이 없으면 [limits.md](limits.md) 1절 |
| `skipped` | `auto` 이고 디자인 CSS 파일이 없는 사이트라 고칠 블록이 없음. 사유는 `editDetail.reason` | 통과. 받는 팀이 고칠 블록이 없다고 보고 |
| `timeout` | 페이지가 상한 안에 답하지 않음. 사유는 `editDetail.reason`, 글은 `editDetail.error` | `pagesFailed` 의 까닭을 먼저 고침 |

- 직접 주는 꼴: `--edit-probe "<선택자>|<속성>|<새 값>"`. 예: `--edit-probe ":root|--brand|#ff00ff"`. 선택자는 진입 페이지에 보이는 요소의 것. 진입 페이지에 켜진 블록에서만 고침
  - 그 규칙에 없는 속성이면 켜진 블록 가운데 마지막 것의 끝에 규칙을 덧붙임(`editDetail.method` 가 `appended`)
  - 같은 선택자와 속성이 켜진 블록 여럿에 있으면 앞 블록을 고침. 고친 블록은 `editDetail.block`
- `auto` 는 진입 페이지에 켜진 블록만 봄. 스크립트가 link 로 불러 적용한 디자인 CSS 의 블록도 켜진 것으로 봄. 다른 페이지에만 쓰는 블록, 꺼진 블록, 지금 맞지 않는 `@media` 안의 규칙은 고르지 않음

## 7. 첫 방문과 저장소를 이어 쓰는 방문

페이지와 상태마다 화면을 두 가지로 봄. 브라우저 저장소에 값이 있는지에 따라 화면이 달라지기 때문.

| 방문 | 여는 법 | 보고 |
|---|---|---|
| 첫 방문 | 대상마다 빈 저장소. 원본 폴더판은 3번 | `detail[]` |
| 저장소를 이어 쓰는 방문 | 첫 방문이 모두 끝난 뒤, 빈 저장소의 탭 하나에서 모든 대상을 차례로 두 바퀴 엶. 원본 폴더판도 새 탭에서 같은 순서로 엶. 걸음마다 두 판을 견줌 | `storedDetail[]`. `stored` 는 바퀴 번호(1, 2) |

- 앞 페이지가 저장소에 남긴 값이 있어야 그려지는 화면은 첫째 바퀴에, 뒤의 페이지가 남긴 값을 읽는 화면은 둘째 바퀴에 나옴
- 두 판이 거쳐 온 방문이 같음. 첫 방문 안내창이나 방문 횟수처럼 올 때마다 달라지는 화면은 차이로 세지 않음
- 한도는 첫 방문과 같은 규칙. 원본 폴더판과의 차이가 0.001 을 넘거나 원본에 없는 콘솔 오류가 나올 때만 원본 폴더판을 두 번 더 돌려 흔들림을 잼
- 놓친 파일, 녹화 밖 API, 바깥 요청, 콘솔 오류도 셈. 비교가 없는 4단계에서도 단일 파일만 이렇게 엶
- `target.stored` 나 `diffOverOwnLimit[].stored` 가 있는 실패는 첫 방문에서는 걸리지 않은 것. 첫 방문에서 이미 걸린 대상은 또 적지 않음
- 앞 화면에서 다음 대상으로 바로 옮김. 앞 화면과 주소가 같거나 조각만 다르면 새로 고침으로 엶. Chromium 이 `file://` 의 다음 문서에 저장소를 덜 주는 일([limits.md](limits.md) 2절)은 런타임이 막고, 그래도 덜 온 `sessionStorage` 는 되돌리므로 PC 가 바빠도 `diff` 가 되지 않게 함. 단일 파일은 다시 돌려 고르지 않음. 걸음마다 한 번만 엶
- 스크린샷은 `--shots` 폴더의 `stored<바퀴>-<순서>-single.png`, `stored<바퀴>-<순서>-original-1.png`
- 앱이 다른 페이지로 옮겨 가도 `path` 로 실패하지 않음. 화면이 원본과 같은지만 봄
- 걸리는 시간: 비교에서는 대상마다 두 판을 함께 두 번 더 엶. 비교가 없으면 단일 파일만 두 번 더 엶. 그림 없는 8쪽 사이트의 5단계 비교가 72초에서 112초로 늘어남(첫 방문 비교 66초, 이어 쓰는 방문 41초). 원본을 두 번 더 돌리면 이어 쓰는 방문이 110초
- 한계는 [limits.md](limits.md) 1절

## 8. 모자란 녹화

`har-to-mock` 의 요약과 5단계 보고의 `recording`. `null` 인 까닭은 셋: `--mock` 을 주지 않음, 옛 응답 표, 녹화 파일의 요청에 자원 종류(`_resourceType`)와 `Accept` 머리가 없어 도구가 연 문서를 가리지 못함. 셋째는 명령을 다시 돌려도 같고 결함이 아님. 그때 `har-to-mock` 이 HTML 응답과 API 요청을 시각 순으로 `mock.json` 의 `source.requests` 에 남기고 `handoff.mjs` 가 검토자에게 줌. 장부의 `녹화 틈` 줄에는 이 목록을 봤다는 것만 적고 빠진 것이 있는지의 판단은 적지 않음. `lostBodies` 만 `har-to-mock` 의 종료 1 이 될 수 있고, 나머지는 종료 코드를 바꾸지 않음.

| `gaps[].kind` | 뜻 | 할 일 |
|---|---|---|
| `lostBodies` | 개발자 도구가 페이지를 옮기거나 새로 고친 뒤 앞 문서의 본문을 잃음. 다른 녹화로 메울 수 없으면(`fatal`) 종료 1 이고 응답 표를 쓰지 않음. 주기적으로 되풀이하는 조회 하나를 저장과 이동 사이에 잃은 것은, 같은 문서에서 받은 본문과 다음에 받은 본문 사이에 저장 요청이 없으면 경고만 | playwright 로 다시 녹화하거나 옮기기 전에 저장한 파일을 함께 줌. 필요 없는 화면이면 `--allow-lost` 와 장부 사유 |
| `clearedLog` | 개발자 도구를 붙인 뒤 연 문서 가운데 기록이 지워진 것(`page_1` 은 첫 문서). Chromium 의 개발자 도구에서만 앎 | 그 문서에서 화면을 봤거나 저장 같은 조작을 했으면 다시 녹화. 녹화를 새로 시작하려고 새로 고친 것뿐이면 장부에 사유 |
| `startsLater` | 첫 문서가 녹화에 없는 페이지에서 옮겨 온 것. `paths` 가 그 페이지 | 필요한 화면이면 그 페이지부터 다시 녹화 |
| `noDocument` | 첫 문서보다 앞에 API 요청이 있음. 화면이 뜬 뒤에 녹화를 시작한 것 | 첫 페이지의 새로 고침부터 다시 녹화 |
| `emptyPages` | 페이지 기록은 있는데 요청이 없음 | 그 페이지를 다시 녹화 |
| `firstDropped` | 첫 답의 본문이 없어 뒤의 답이 첫 답이 됨 | 그 화면이 다 뜬 뒤 옮기도록 다시 녹화하거나, 첫 화면을 실제 서비스와 견줌 |

- `pagesNotRecorded`: 단일 파일의 페이지 가운데 녹화 때 열지 않은 것. API 를 부르지 않는 페이지면 장부에 그 사유만 적음
- `startedByReload`: 녹화가 새로 고침으로 시작함. 개발자 도구로는 정상. 새로 고치기 전에 저장 같은 조작을 했는지는 도구가 알 수 없으므로 첫 화면을 실제 서비스와 견줌
- `skipped.serviceWorker`: 서비스 워커가 스스로 서버에 보낸 요청의 수. 워커를 거친 조회는 화면이 받은 답과 워커가 받은 답이 둘 다 녹화되므로 워커의 것을 뺌. 할 일 없음. 뺀 것이 없으면 칸이 없음
- 도구가 알 수 없는 것: 화면을 보기 전에 이미 바뀐 서버의 상태, 누르지 않은 단추의 조회, 로그인한 사람에 따라 다른 답
