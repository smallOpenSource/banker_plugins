# 서비스 규격

규격은 `services/` 의 JSON 파일이다. `init` 이 영상 폴더의 `spec/` 으로 복사하고, 도구는 `spec/` 의 것을 쓴다. 서비스의 화면과 다르면 화면이 맞다. `spec/` 의 값을 고치고, 그 칸의 `proof` 를 `{"basis": "seen", "checked": "오늘 날짜"}` 로 바꾼다. 날짜는 `2026-01-31` 꼴로 적는다.

## 만들기 전에 확인할 것

1. `check` 를 돌리고, 알림에 나온 주소와 규격의 `recheck` 에 적힌 주소를 연다. 기준일은 `check` 의 알림에 나온다.
   - 그 값의 문장을 출력에서 읽은 칸만 `checked` 를 오늘로 바꾼다.
   - 주소를 열지 않았거나, 열 수 없거나, 출력이 잘려 그 문장을 읽지 못했으면 확인했다고 말하지 않고 `checked` 도 바꾸지 않는다. 사용자에게 "규격 기준일의 값이고 다시 확인하지 못함" 이라고 말한다.
2. 사용자의 요금제에서 되는 모델과 길이인지 묻는다. `plan` 이 적힌 행은 그 요금제가 있어야 한다. 요금제 이름이 아니라 요금 조건이 적혀 있으면, 지금 쓸 수 있는지 서비스 화면에서 본다.
3. 사용자의 나라에서 되는 기능인지, 보이는 표시가 붙는지 본다. Flow 의 표시는 https://support.google.com/flow/answer/16353333?hl=en 에 있다.
4. 약관에서 올리려는 곳에 써도 되는지 본다. Muse 의 약관은 https://muse.ai/terms 에 있다. 다른 서비스는 그 서비스의 약관을 연다.
5. `check` 가 "앱에서 확인하지 못한 값" 으로 알린 칸은 개발자 문서의 값이다. 사용자가 서비스 화면에서 같은지 본다.

## 규격 파일의 필드

| 필드 | 뜻 |
|---|---|
| `name` | 서비스 이름 |
| `rows` | 종류, 모델, 입력 방식마다 한 줄 |
| `tag` | 글에서 그림을 부르는 꼴. `{n}` 은 붙인 차례, `{id}` 는 그림의 `id` |
| `tagless` | 화면의 칸에 놓아 이름표를 쓰지 않는 역할 |
| `language` | 글을 쓸 때 권하는 언어 |
| `speech`, `text` | 완전히 지원한다고 밝힌 말소리와 화면 글자의 언어 |
| `phrases` | 음악(`noMusic`), 말소리(`noSpeech`), 장면 나누기(`oneShot`)를 막는 말 |
| `words` | 피하라고 안내한 낱말 |
| `recheck` | 값의 근거가 아닌, 다시 볼 주소. 값의 근거는 `proof` 에 있음. 약관은 `plan` 의 근거여도 따로 볼 것이 있으면 둠 |

| `rows` 의 필드 | 뜻 |
|---|---|
| `kind`, `model`, `input` | 종류, 모델, 입력 방식(`text`, `start`, `start-end`, `reference`) |
| `roles` | 받는 그림의 역할 |
| `seconds`, `only`, `best` | 되는 길이의 최소와 최대(최소를 모르면 `[null, 300]`), 정해진 길이만 될 때 그 목록, 권하는 길이 |
| `ratios`, `pictures` | 되는 비율, 붙일 수 있는 그림 수 |
| `sound`, `plan`, `how` | 함께 나오는 소리, 필요한 요금제(조건이 없으면 `null`, 요금제를 밝히지 않은 서비스면 알려진 요금 조건), 화면에서 하는 차례 |
| `proof`, `note` | 칸마다 붙는 근거, 덧붙일 말. `note` 는 `check` 의 알림과 페이지에 보임 |

- 모르는 값은 `null` 로 둔다. `phrases` 의 세 문구도 모르는 것만 `null` 로 둔다. 짐작해 채우지 않는다. `null` 이거나 칸이 빠지면 `check` 가 알림으로 남긴다.
- `kind`, `model`, `input` 과 `tag` 의 값은 비울 수 없다. `plan` 은 `null` 이라도 칸을 적는다.

### 근거의 필드

행의 `proof` 는 `{"seconds": {...}, "pictures": {...}}` 처럼 칸 이름마다 하나씩 둔다. `kind` 와 `input` 은 `model` 의 근거가 함께 보인다. 행 밖의 값은 `value` 옆에 `proof` 하나를 두고, `phrases` 만 세 문구가 따로다.

| 필드 | 뜻 |
|---|---|
| `basis` | 근거의 종류. 아래 표 |
| `source` | 공식 주소 |
| `quote` | 그 주소에 있는 원문. 떨어진 문장은 ` / ` 로, 목록 안의 목록은 ` > ` 로 이음 |
| `checked` | 확인한 날 |

### 근거의 종류

| `basis` 의 값 | 뜻 | 함께 적는 것 |
|---|---|---|
| `app` | 앱의 공식 도움말 | `source`, `quote`, `checked` |
| `api` | 개발자 문서. 앱에서는 다를 수 있어 `check` 가 알림 | `source`, `quote`, `checked` |
| `seen` | 사람이 서비스 화면에서 봄 | `checked` |
| `ours` | 공식 문구가 아닌 이 스킬의 제안. `phrases` 에서만 씀 | 없음 |

- `null` 이 아닌 값에는 근거를 적는다. `plan` 의 `null` 은 조건이 없다는 값이므로 근거가 있어야 한다.
- 근거가 없는 값은 막지 않고 `check` 가 알린다. 확인한 지 30일이 지난 값은 그 칸의 주소와 함께 알린다.

## 규격이 없는 서비스

1. `init --spec blank` 로 만들거나, 영상 폴더의 `spec/blank.json` 을 `spec/<이름>.json` 으로 복사한다.
2. 그 서비스의 공식 도움말에서 값을 찾아 적는다. 남의 요약 글은 주소를 찾는 데만 쓴다.
3. 값마다 `proof` 를 적는다. 공식 도움말이면 주소와 원문을, 서비스 화면에서 본 값이면 `seen` 과 날짜를 적는다.
4. `kit.json` 의 `use` 에 그 이름과 모델을 적고 `check` 를 돌린다.

## Muse

확인한 날 2026-12-26. 길이, 비율, 그림 수는 개발자 문서의 값이다.

| 항목 | 내용 | 주소 |
|---|---|---|
| 이어짐 | 이어지는 동작이면 앞 영상을 붙여 이어 만듦. 인물 시트는 조각마다 다시 붙임 | https://dev.meta.ai/docs/skills/muse-video-2-guide.md |
| 화면 글자 | 정확한 문구를 글에 적음. 철자를 보장하지 않음 | https://dev.meta.ai/docs/skills/muse-video-2-guide.md |
| 음악 | 조각을 이으면 가락과 빠르기가 이어지지 않을 수 있음. 합친 뒤 한 곡으로 바꿈 | https://dev.meta.ai/docs/muse-video |
| 음악만 만들기 | 앱 화면에 음악 만들기가 없으면 음악 글을 검은 화면 영상의 글로 씀 | [prompts.md](prompts.md) 의 "해설 글과 음악 글" |
| 막히는 것 | 유명인, 정치인, 영화사의 캐릭터 | https://dev.meta.ai/docs/muse-video |
| 표시 | 보이지 않는 Content Seal 이 들어감 | https://about.fb.com/news/2026/12/introducing-muse-image-2-muse-video-2-new-ai-features/ |
| 표시 지우기 | 표시와 메타데이터를 지우거나 바꾸는 것은 약관이 금지 | https://muse.ai/terms |

## Google Flow

확인한 날 2026-12-26. 비율의 이름과 `Omni Flash 1.2` 의 참고 그림 수는 개발자 문서의 값이다.

| 항목 | 내용 | 주소 |
|---|---|---|
| 글의 언어 | 영어를 권함 | https://support.google.com/flow/answer/16353544?hl=en |
| 말소리, 화면 글자 | 말소리는 영어만 완전 지원. 화면 글자는 바르게 그린다고 하지만 어느 언어인지는 밝히지 않음 | https://aistudio.google.com/docs/omni |
| 그림 이름표 | `@` 뒤에 그 그림의 이름을 쳐서 고름. 글을 붙여 넣은 뒤 `@이름` 이 그림으로 바뀌었는지 확인하고, 아니면 다시 고름 | https://support.google.com/flow/answer/16353334?hl=en |
| 소리 없는 영상 | 프로젝트 설정의 Return silent videos 를 켜면 모든 영상이 소리 없이 나옴 | https://support.google.com/flow/answer/16935308?hl=en |
| 처음과 끝 그림의 길이 | 앱 도움말의 Frames to Video 는 3~10초, 구독이면 3~15초. 개발자 문서의 API 값은 3~10초 | https://support.google.com/flow/answer/16352836?hl=en 과 https://aistudio.google.com/docs/omni |
| Veo 3.1 Lite | 앱에서 고를 수 있는지 화면에서 먼저 봄. 도움말은 안내하지만, 개발자 문서는 이 모델의 API 가 2026-10-22 에 끝났다고 적음. 참고 그림도 도움말에는 되고 개발자 문서의 표에는 n/a | https://support.google.com/flow/answer/16352836?hl=en 과 https://aistudio.google.com/docs/veo |
| 이어 만들기 | Extend. 구독 요금제의 `Omni Flash 1.2` 에서만 됨. 웹에서만 되고 한 번에 3~10초 | https://support.google.com/flow/answer/16935718?hl=en 과 https://support.google.com/flow/answer/16352836?hl=en |
| 이어 붙이기 | Scenebuilder. 조각의 순서 바꾸기, 앞뒤 자르기, 장면 내려받기 | https://support.google.com/flow/answer/16935718?hl=en |
| 음악 | 따로 있는 Google Flow Music. 5분까지 | https://support.google.com/flow/answer/17084348?hl=en |
| 막히는 것 | 유명인. 알아볼 수 있는 미성년자가 나오는 영상의 편집 | https://support.google.com/flow/answer/16353544?hl=en |
| 표시 | 보이지 않는 SynthID. 한국, 인도, 베트남에서는 Ultra 20x 요금제가 아니면 보이는 워터마크도 붙음 | https://support.google.com/flow/answer/16353333?hl=en |

## 그 밖의 서비스

규격 파일은 없다. 쓰려면 아래 공식 주소에서 값을 찾아 `spec/` 에 적는다. 확인한 날 2026-12-26.

| 서비스 | 공식 안내 | 미리 알 것 |
|---|---|---|
| Kling | https://kling.ai/quickstart/kling-4-model-user-guide | 여러 장면 나누기가 켜져 있고, 자막과 음악을 스스로 넣을 수 있음 |
| Luma | https://lumalabs.ai/ray | 만든 영상에 소리가 없어 말소리, 음악, 효과음을 따로 넣음 |
| Hailuo | https://hailuoai.video/tools/minimax-h3 | 소리가 함께 나옴 |
| Dreamina | https://dreamina.capcut.com/seedance/seedance-2-6 | 쓸 수 있는 때와 조건이 계정마다 다름 |

Sora 는 서비스가 끝났다(https://help.openai.com/en/articles/20001152-what-to-know-about-the-sora-discontinuation).
