# NOTICE - 출처 (cinetic-studio)

이 스킬의 만드는 법, 파이썬 도구, HTML 도구는 공개 저장소 Leonxlnx/cinetic 의 것이다.

| 항목 | 내용 |
|---|---|
| 원본 | `skills/cinetic-studio`(Cinetic Studio 3.1) |
| 저장소 | https://github.com/Leonxlnx/cinetic |
| 커밋 | `07e41b240ad41e3831732b2257e491882b6c4ef3` |
| 라이선스 | MIT, Copyright (c) 2026 Leonxlnx. 전문은 [LICENSE-cinetic.md](LICENSE-cinetic.md) |
| 원본에서 온 것 | `studio-guide.md`, `references/`, `scripts/`, `assets/`, `LICENSE-cinetic.md` |
| banker 가 쓴 것 | `SKILL.md`, `NOTICE.md`, `banker/` |
| 파일별 sha256 | [banker/vendor-sha256.json](banker/vendor-sha256.json). 고친 파일은 원본 값(`original`)도 적음 |

## 이름을 바꾼 것

| 원본 | 여기 | 까닭 |
|---|---|---|
| `SKILL.md` | `studio-guide.md` | banker 의 `SKILL.md` 가 절차를 맡음. 같은 폴더에 둬 안의 링크가 그대로 살아 있음 |
| `LICENSE.txt` | `LICENSE-cinetic.md` | `.txt` 를 암호화하는 DRM 이 있는 PC 에서도 읽히게 함 |

## 고친 것

| 파일 | 바꾼 것 | 까닭 |
|---|---|---|
| `scripts/lettering.py` 505행 | `vector.getPaths(ids)` 를 `[vector.getPath(i) for i in ids]` 로 | skia-python 의 `getPaths` 는 모양이 없는 글자(빈칸)를 빼고 돌려줘, 빈칸 뒤의 글자가 한 자리씩 밀림 |
| `scripts/canvas_movie.py` `export()` | 페이지의 WebSocket 을 서버에 잇지 않고, WebRTC 와 WebTransport 를 지움 | 원본은 네트워크를 막는다고 적었으나 WebRTC 의 TCP 연결이 밖으로 나감(재어 봄) |
| `scripts/canvas_movie.py` 브라우저 인자 | `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`, `--host-resolver-rules=MAP * ~NOTFOUND` 를 더함 | Worker 안에서 여는 연결은 위의 방법이 막지 못함 |
| `scripts/canvas_movie.py` `main()` | Windows 에서 `--channel` 을 거절. 이 때문에 `import sys` 를 더함 | 설치된 Chrome 은 새 프로필마다 빈 암호로 로그온해 봐, 여러 번 띄우면 사용자의 계정이 잠길 수 있음 |
| `studio-guide.md` | 앞머리 6줄을 뺌 | 스킬 이름과 설명이 두 벌이 되지 않게 함 |

## 넣지 않은 것

- `skills/cinetic`(옛 Remotion 판): Remotion 은 4명 이상인 회사가 쓰려면 유료 라이선스가 필요하고, 첫 렌더에 브라우저를 내려받으며, 예제에 실제 회사의 로고가 들어 있다.
- `agents/openai.yaml`: 부르는 이름이 banker 의 Codex 이름과 다르다.
- 저장소의 `evals`, `docs`: 스킬을 쓰는 데 필요하지 않다.

## 음원

`references/catalog.json` 에는 음원 파일이 없다. 제목, 저작자, 주소, 적힌 이용 조건만 있다. 음원의 권리는 각 저작자에게 있고, 이용 조건은 쓰는 사람이 그 주소에서 확인한다.
