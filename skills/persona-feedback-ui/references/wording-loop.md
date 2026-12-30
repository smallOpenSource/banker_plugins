# 8, 11, 14단계: 문안 합의

사용자가 읽을 글을 작은 모델의 독립 좌석이 다듬는다. 제안 3석과 투표 3석의 다수결로만 고친다. 세션이 혼자 고치지 않는다.

| 때 | 대상 | 합의 뒤 |
|---|---|---|
| 8, 9단계 | 항목, 결정, 새 화면 문구 | 원래 파일에 들어감 |
| 11단계 | 승인 뒤에 더한 새 화면 문구(`copy.json`) | 보완 기록에 그 글을 씀 |
| 14단계 | 보완의 설명, 비교, 해소 확인에서 새로 생긴 보고서 문장과 브리핑의 장 | 장의 글은 `briefing/` 에 들어감. 화면 문구와 `out/modify.html` 은 그대로 |

의견의 원문은 어느 때도 대상이 아니다. 해시로 확인한다.

- `research` 의 글과 프로그램이 쓰는 고정 글(예: `시안 없음(대안)`)도 나오지 않는다. 문서 제목 끝의 ` (개선안)` 은 정해진 표시라서 `copy.json` 에 올리지 않는다.
- 사용자가 글자 그대로 정한 새 문구는 `copy.json` 에 적고 다른 문구와 함께 합의에 넣는다. `wording apply` 는 그 문구를 고치지 않고 `사용자가 정한 문구라 고치지 않음` 과 합의한 제안을 알린다. 오류를 고친 제안이면 최종 보고에 적는다. 말투만 다르면 넘어간다.
- 합의가 남아 있으면 `draft build`, `checkpoint open 2`, `modify check`, `report` 가 종료 1로 멈추고 할 일을 알린다.

## 순서

`W` 는 `wording extract` 가 알린 폴더(처음은 `<실행 폴더>/wording`, 다음부터 `<실행 폴더>/wording/after-1`), `R` 은 `W/round-01` 부터다.

1. 문안을 꺼낸다. 14단계에서는 브리핑의 장을 검토한 기록에 빈 칸이 있으면 종료 1이고 할 일을 알린다. `새로 합의할 문안이 없음` 이면 이 단계가 끝난 것이다. 합의할 것이 없어 보여도 이 명령은 실행한다.

```bash
node "<S>/scripts/pf.mjs" wording extract --run "<실행 폴더>"
```

2. 처음이면 `W/seats.json` 을 쓴다. 다음 폴더에는 프로그램이 복사한다.
3. 제안 좌석 셋을 함께 띄운다. 답을 글자 그대로 `R/p1.md`, `R/p2.md`, `R/p3.md` 에 쓴다. 도구가 줄마다 똑같이 붙인 들여쓰기는 빼고, JSON 배열과 마지막 `MODEL:` 줄(있으면)은 그대로 둔다.
4. 후보로 모은다.

```bash
node "<S>/scripts/pf.mjs" wording merge --run "<실행 폴더>"
```

5. 후보가 있으면 제안 좌석과 다른 새 투표 좌석 셋을 띄운다. 답을 `R/v1.md`, `R/v2.md`, `R/v3.md` 에 쓴다. 제안과 투표 모두 좌석마다 받은 답을 글자 그대로 옮긴다. 찬반이 같아도 까닭을 세션이 지어 적거나, 반복문으로 같은 글을 여러 파일에 쓰지 않는다. 후보가 0건이면 투표하지 않는다.
6. 집계한다. 먼저 `--dry-run` 으로 보고, 그것을 뺀 명령을 한 번 실행한다.

```bash
node "<S>/scripts/pf.mjs" wording tally --dry-run --run "<실행 폴더>"
node "<S>/scripts/pf.mjs" wording tally --run "<실행 폴더>"
```

7. 새 합의(`newConsensus`)가 0건이면 끝난다. 아니면 다음 회차를 새 좌석으로 한다. 5회차에도 새 합의가 있으면 회차만 그만두고 8번으로 간다. 실행 전체를 멈추지 않는다.
8. 되돌려 넣고 다음 단계로 간다.

```bash
node "<S>/scripts/pf.mjs" wording apply --run "<실행 폴더>"
```

- `merge` 나 `tally` 의 종료 1은 센 좌석이 모자란 것이다. 알려 준 좌석만 같은 모델과 노력으로 다시 띄운다. `까닭이 글자까지 같음` 은 다르다. 좌석을 다시 띄우지 않고 출력의 할 일을 한다.
- Claude Code 에서 다시 띄운 좌석도 `reply names <다른 모델>` 로 빠지면 이 PC 의 설정이 하위 에이전트의 모델을 정한 것이다(`CLAUDE_CODE_SUBAGENT_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL` 등). 더 띄우지 않는다. `seats.json` 에서 그 모델로 적은 제안, 투표 좌석의 `model` 을 좌석이 밝힌 모델로 고치고 같은 명령을 다시 실행한다. 좌석이 모두 같은 모델이어도 된다. 바꾼 것은 보고에 적는다.
- 틀린 사실에 바탕을 둔 합의만 `--exclude <id>` 로 빼고 까닭을 보고한다. 그 밖의 합의를 뒤집지 않는다.
- `text.md` 를 손으로 고치지 않는다. 번호 줄(예: `` `3 S01-1 제목` ``)은 바꾸지 않는다. 어긋나면 `wording apply` 가 거부한다.
- 합의하는 동안 `items.json`, `decisions-2.json`, `copy.json`, `briefing/` 의 장을 고치지 않는다. 고쳐야 하면 `W` 폴더를 지우고 처음부터 한다.
- 9, 10단계에서 문구가 바뀌면 그 글을 쓰는 변경 묶음의 `text` 도 확정 문구로 고친다. 이어서 `preview build`, `preview combine --set recommended`, `draft build` 를 차례로 실행한다. 옛 문구가 남은 묶음이 있으면 확인 2가 열리지 않는다.
- 11단계에서는 합의한 글을 보완 기록에 쓰고 `modify compose` 부터 이어 간다. `modify check` 를 통과한 뒤에 새 문구를 더했으면 `modify compose` 를 먼저 실행해야 `wording extract` 가 그 문구를 꺼낸다.
- 5회차 상한에서 그만둔 합의가 있으면, 합의마다 끝난 까닭이 한 줄씩 01 의 한계와 `finish` 의 `결과 보고에 그대로 옮길 줄` 에 나온다. 보고에 옮긴다. `wording/` 과 `wording/after-N` 은 따로 센 합의이므로 한쪽의 회차로 다른 쪽을 말하지 않는다.
- 브리핑의 글은 번호 줄에 글자 수의 상한이 있다(예: `S01 3번째 장 제목, 42자까지`). 합의한 글이 상한을 넘거나 쓰지 않는 글자가 있으면 `wording apply` 가 그 글만 원래대로 두고 알린다. 나머지는 들어간다. 회차를 더 하지 않는다.

## 좌석

| 좌석 | Claude Code | Codex |
|---|---|---|
| p1, v1 | `sonnet`, `medium` | luna, `medium` |
| p2, v2 | `haiku`, `medium` | luna, `low` |
| p3, v3 | `sonnet`, `low` | luna, `low` |

- Claude Code: `Agent`, `subagent_type: "Plan"`, `model` 과 `effort` 는 표대로. 셋을 한 메시지에서 띄운다.
  - `Agent` 에 `effort` 칸이 없으면 좌석은 세션의 노력으로 돈다. `seats.json` 의 `effort` 에 표의 값이 아니라 `session` 을 적고 보고에 적는다.
- Codex: `spawn_agent` 를 `agent_type` 없이, `model` 에 luna id, `reasoning_effort` 에 노력을 준다. v2 는 `fork_turns: "none"`, v1 은 `fork_context` 를 주지 않는다. `wait_agent` 로 받고 `close_agent` 로 닫는다.
- Codex 의 luna id: `spawn_agent` 가 받는 모델 목록(도구 설명의 모델 카탈로그)에서 이름에 `luna` 가 든 것 가운데 판이 가장 높은 것(예: `gpt-6-luna`). 목록 맨 앞의 큰 모델(astra, sol 등)을 고르지 않는다. 가장 비싼 모델이 쓰인다.
  - luna 가 하나도 없을 때만 세션 모델에 노력 `low` 로 하고 보고에 적는다.
  - 세션과 같은 모델이면 `model` 인자를 주지 않고, 이름을 짐작하지 않는다. `seats.json` 의 `model` 에는 `session` 을 적는다. `wording merge` 가 세션 기록에 있는 이름으로 바꾼다.
- Codex 의 하위 에이전트는 자기 모델을 모른다. 답에 적은 모델 이름은 서로 달라도 실제 모델이 아니다. 그 이름으로 `seats.json` 을 고치거나 좌석을 다시 띄우지 않는다. 띄운 적 없는 큰 모델이 쓰인다. `seats.json` 맨 앞에 `"modelCheck": "none"` 을 넣는다.
- 좌석은 서로의 답과 이 대화를 보지 않는다. 경로와 지시만 받는다.

`W/seats.json`(Claude Code):

```json
{ "scope": "full",
  "proposers": [{ "seat": "p1", "model": "sonnet", "effort": "medium" }, { "seat": "p2", "model": "haiku", "effort": "medium" }, { "seat": "p3", "model": "sonnet", "effort": "low" }],
  "voters": [{ "seat": "v1", "model": "sonnet", "effort": "medium" }, { "seat": "v2", "model": "haiku", "effort": "medium" }, { "seat": "v3", "model": "sonnet", "effort": "low" }] }
```

`W/seats.json`(Codex):

```json
{ "modelCheck": "none", "scope": "full",
  "proposers": [{ "seat": "p1", "model": "<luna id>", "effort": "medium" }, { "seat": "p2", "model": "<luna id>", "effort": "low" }, { "seat": "p3", "model": "<luna id>", "effort": "low" }],
  "voters": [{ "seat": "v1", "model": "<luna id>", "effort": "medium" }, { "seat": "v2", "model": "<luna id>", "effort": "low" }, { "seat": "v3", "model": "<luna id>", "effort": "low" }] }
```

## 기준

좌석 지시의 `<기준>` 에 아래 글을 넣는다.

```text
- 한눈에 읽히는 짧은 말. 화면 문구는 그 화면의 기존 말투와 용어를 따른다.
- 번역투("에 대해", "를 통해", "하는 것이 가능하다"), 이중 피동, 명사 넷 이상 나열, 빈 수식어를 고친다.
- 보고서 문장은 개조식 그대로 둔다. 장식 기호, 이모지, em dash 를 쓰지 않는다.
- 같은 대상은 같은 낱말로 부른다.
- 화면 문구는 길어지면 잘릴 수 있다. 원문보다 길게 만들지 않는다.
- 화면 문구는 값의 앞뒤에 붙는 조각일 수 있다(예: "시작", "20분 안에 앉기"). 문장이 끝나지 않은 것은 고칠 까닭이 아니다.
- 번호 줄에 적힌 글자 수를 넘기지 않는다.
- 숫자, 단위, 코드, 따옴표 안의 화면 글자는 그대로 둔다. 따옴표를 붙이거나 떼지 않는다.
- 화면이나 상태의 이름, 이미 승인한 화면 문구를 부르는 말은 바꾸지 않는다.
```

## 좌석 지시

- 보고서 문장은 한국어이고, 번호 줄이 `화면 문구` 로 끝나는 글은 mock 의 언어다. mock 의 언어가 한국어가 아니면 `<언어 안내>` 에 "번호 줄이 '화면 문구' 로 끝나는 글은 영어다. 그 글은 영어 원어민 편집자로서 본다." 처럼 적는다. 한국어면 그 줄을 뺀다.
- 두 번째 폴더부터는 `<앞 문안>` 에 "<실행 폴더>/wording/text.md 는 앞에서 합의한 글이다. 고치지 말고, 같은 대상은 거기 쓴 낱말로 불러라." 를 적는다. `after-1` 처럼 앞에 끝난 폴더의 `text.md` 도 함께 적는다. 처음 폴더에서는 그 줄을 뺀다.
- Codex 면 두 지시의 마지막에 있는 `MODEL:` 문장을 뺀다.

제안 좌석:

```text
너는 한국어 원어민 편집자다. 이 파일을 직접 읽어라: <W>/text.md. 기준: <기준>
<언어 안내>
<앞 문안>
어색한 문장만 고쳐라. 자연스러운 문장은 그대로 둬라. 뜻, 사실, 수치를 바꾸지 마라. 내용을 더하거나 빼지 마라.
인라인 코드로 된 번호 줄은 제목이다. 고치지 마라.
<W>/decided.json 이 있으면 읽어라. 거기 있는 from 은 다시 내지 마라.
파일을 고치지 마라. 결과는 JSON 배열 하나만: [{"file":"text.md","from":"...","to":"...","kind":"...","reason":"한 줄"}].
from 은 원문에서 정확히 한 번 나오는 부분이다. 고칠 것이 없으면 []. 맨 끝 줄에 MODEL: <너의 모델 id> 를 써라.
```

투표 좌석:

```text
너는 한국어 원어민 교열 심사 위원이다. 원문 <W>/text.md 와 후보 <R>/candidates.json 을 직접 읽어라. 기준: <기준>
<언어 안내>
<앞 문안>
후보마다 원문의 앞뒤를 보고 판단하라. 뜻이 바뀌거나, 내용이 더해지거나 빠지거나, 원문보다 어색하면 reject.
더 자연스럽고 뜻이 같으면 accept. 안이 여럿이면 preferredTo 에 고른 안을 글자 그대로 옮겨라.
파일을 고치지 마라. 결과는 JSON 배열 하나만, 후보마다 하나: [{"id":1,"vote":"accept","preferredTo":"...","reason":"한 줄"}].
맨 끝 줄에 MODEL: <너의 모델 id> 를 써라.
```

회차마다의 `round.json` 은 지우지 않는다. 합의한 증거다.
