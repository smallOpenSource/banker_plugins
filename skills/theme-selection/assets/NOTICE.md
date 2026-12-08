# NOTICE - 서드파티 출처 (theme-selection)

이 스킬의 번들 팔레트 `palettes.json` 은 서드파티 문서에서 색 값을 읽어 만든 것이다.
아래는 그 출처와 라이선스를 실제로 쓴 범위에 한정해 밝힌 것이다.

## 색 값을 읽어 만든 것

대상: `palettes.json` 의 테마 74종

| 항목 | 내용 |
|---|---|
| 출처 | awesome-design-md (https://github.com/VoltAgent/awesome-design-md) 의 `design-md/<슬러그>/DESIGN.md` |
| 라이선스 | MIT, Copyright (c) 2026 VoltAgent. 전문은 이 폴더의 `LICENSE` |
| 쓴 범위 | DESIGN.md 의 색 값. 테마마다 라이트와 다크 7색으로 다시 계산함 |
| 슬러그 | 원본의 폴더 이름 |

- 문서 본문은 옮기지 않았다.
- MIT 조건에 따라 원본의 저작권 고지와 허가 고지를 `LICENSE` 로 함께 배포한다.
- `LICENSE` 는 2026-10-15 에 원본 저장소의 `LICENSE`(GitHub blob `5cea5d78a41df83eafe1fb9fc0710675a5b7acf6`)를 글자 그대로 옮긴 것이다.

## 갤러리 글꼴

대상: `gallery/NotoSansKR-VF.ttf.b64`

| 항목 | 내용 |
|---|---|
| 출처 | Google Fonts 의 Noto Sans KR 가변 글꼴(wght 100~900), 판 2.04 |
| 라이선스 | SIL Open Font License 1.1, © 2014-2021 Adobe. 전문은 `gallery/OFL-NotoSansKR.md` |
| 원본 sha256 | `018174e8cdd366aff67c8d366c7dc806a7babbe7f2819fc23b00d59f7b8353d0`(10,415,532 바이트) |
| 묶은 꼴 | transfer-string 문자열(deflate, Base64). 풀면 원본과 바이트까지 같다 |

- 글꼴은 고치지 않았다. 갤러리 서버가 풀어 그대로 낸다.
- 예약 글꼴 이름(RFN)은 "Source" 다. banker 는 이 이름을 쓰지 않는다.

## 상표

- 테마 이름(예: Airbnb, Apple)은 그 디자인이 참고한 사이트를 가리킬 뿐이다.
- 각 이름과 상표는 그 소유자의 것이다.
- banker 는 그 회사들과 관계가 없고, 그 회사들의 보증을 받지 않았다.

## 이 스킬의 자작 파일

- `SKILL.md`, `scripts/`, `references/`, `gallery/gallery.html.b64`(갤러리 화면) 는 banker 의 파일이다.
- banker 의 MIT 라이선스(저장소 루트 `LICENSE`)를 따른다.
