# assets

| 파일 | 무엇 |
|---|---|
| `registry.json` | 국가판 15개의 데이터셋 이름, 고정한 커밋, 라이선스, 열 이름, 고지 |
| `bundles/Korea.json.gz` | 네트워크가 없을 때 쓰는 동봉 한국판. `persona-source.mjs export Korea` 로 만든 인물 3,000명 |

## 동봉 한국판의 출처와 권리

아래 자료를 옮겨 담았다. 자료를 만든 쪽이 banker 를 보증하거나 후원한다는 뜻이 아니다.

| 항목 | 값 |
|---|---|
| 저작자 | NVIDIA, Nemotron-Personas-Korea, CC BY 4.0 |
| 원본 주소 | https://huggingface.co/datasets/nvidia/Nemotron-Personas-Korea/tree/ada0f5b53a38bb5a30cce09358adde883c1ab63a |
| 라이선스 | Creative Commons Attribution 4.0 International(CC BY 4.0) |
| 라이선스 주소 | https://creativecommons.org/licenses/by/4.0/ |
| 바꾼 것 | 전체 1000000행의 일부를 읽어 시드로 고르게 3000명을 고르고, 열 10개만 담음. 값은 고치지 않음 |
| 담은 열 | `uuid`, `sex`, `age`, `occupation`, `education_level`, `province`, `persona`, `professional_persona`, `skills_and_expertise_list`, `career_goals_and_ambitions` |
| 묶음의 sha256(내용) | `0c2dc17663ea6f550212a565f4f2704f72945f1ee155691674e121fb5a1330ce` |
| 파일의 sha256 | `c58e0048f5429b347cee294ea7f5b407c0fefeccb03bdd09eb9e23a5b8859f11` |

- 인물은 모두 합성된 사람이며 실제 사람이 아님
- 표본은 시드로 고르게 뽑은 것이고, 드문 직업은 모자라거나 없음

## 데이터 카드에서 확인한 것

2026-12-24 에 위 커밋의 `README.md` 원문을 테스트박스에서 읽었다. 아래 글은 원문에서 링크 표시만 뺐다.

| 확인한 것 | 데이터 카드의 글 |
|---|---|
| 라이선스 | "이 데이터셋은 크리에이티브 커먼즈 저작자표시 4.0 국제 라이선스 (CC BY 4.0)에 따라 제공됩니다." |
| 쓰임 | "이 데이터셋은 상업적 및 비상업적 용도로 모두 자유롭게 사용할 수 있습니다." |
| 인물 | "모든 데이터는 실제 분포를 반영하되 완전히 인공적으로 합성되었습니다. 이름이나 페르소나 설명이 실존 인물(생존 여부와 관계없이)과 유사한 경우 이는 전적으로 우연에 의한 것입니다." |

상위 출처는 다음과 같이 적혀 있다.

- 데이터 카드에 적힌 상위 출처: 국가데이터처 KOSIS, 대법원, 국민건강보험공단 '국민건강보험공단_건강검진정보_20241231'(공공누리 제0유형), 한국농촌경제연구원 '2024년 식품소비행태조사 결과발표대회논문 자료집'(공공누리 제4유형), NAVER Cloud
- 공공누리 제4유형은 출처 표시, 상업적 이용 금지, 변경 금지를 조건으로 하는 유형이다. 데이터 카드는 그 자료집을 합성의 기반 데이터로 썼다고 적고, 만든 데이터셋은 CC BY 4.0 으로 제공한다고 적는다. 동봉 묶음에는 그 자료집의 글이나 표가 들어 있지 않다

이 묶음이나 묶음으로 만든 보고서를 남에게 줄 때 저작자, 원본 주소, 라이선스 주소, 바꾼 것을 함께 적는다. 보고서 02 의 한계 절과 마무리 글에는 이 내용이 들어 있다.

## 다시 만드는 방법

네트워크 되는 PC 에서 실행한다. 같은 커밋이면 묶음의 sha256(내용)은 banker 의 판을 적은 줄이 바뀔 때만 달라진다.

```bash
node scripts/persona-source.mjs export Korea --out Korea.json.gz
```

만든 파일로 바꾼 뒤 위 표의 두 sha256 과 `scripts/bundle.test.mjs` 의 부족한 칸 수를 고친다. 3 MB 를 넘기지 않는다.
