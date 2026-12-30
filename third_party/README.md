# third_party

npm 패키지에 넣지 않는 원본 소스 묶음이다. 배포하는 실행 파일의 라이선스가 소스를 구할 수 있게 하라고 요구할 때 여기에 둔다.

| 파일 | 무엇 | 라이선스 | 쓰는 곳 |
|---|---|---|---|
| `libmp4v2-d49b4466.tar.gz` | github.com/TrevorSundberg/libmp4v2 커밋 `d49b4466ed76fc23b59e31a5f7f10f34b30ad7c4` 의 소스 | MPL 1.1 | `skills/video-gen/vendor/h264-mp4-encoder/h264-mp4-encoder.node.js`, `skills/presentation-graphic-gen/vendor/h264-mp4-encoder/h264-mp4-encoder.node.js.br`(같은 파일을 brotli 로 묶은 것) 안에 WASM 으로 들어 있음 |

## 스킬 폴더에 원본 소스를 그대로 둔 것

아래는 소스가 스킬 폴더와 npm 패키지에 함께 있어, 여기에는 묶음을 두지 않는다.

| 이름 | 무엇 | 라이선스 | 있는 곳 |
|---|---|---|---|
| `hyparquet` | npm `hyparquet` 1.35.3(github.com/hyparam/hyparquet)의 `src/`. `snappy.js` 에 snappyjs(MIT)에서 온 코드가 있음 | MIT | `skills/setup-persona-feedback/vendor/hyparquet/`. 출처와 sha256 은 `skills/setup-persona-feedback/vendor/README.md` |
| Cinetic Studio 3.1 | github.com/Leonxlnx/cinetic 커밋 `07e41b240ad41e3831732b2257e491882b6c4ef3` 의 `skills/cinetic-studio`. `lettering.py` 한 줄, `canvas_movie.py` 의 Windows 거절 줄, 안내 글의 앞머리만 고침 | MIT | `skills/cinetic-studio/`. 고친 줄은 `skills/cinetic-studio/NOTICE.md`, sha256 은 `skills/cinetic-studio/banker/vendor-sha256.json` |
| Nemotron-Personas-Korea 표본 | NVIDIA 의 합성 인물 데이터셋에서 고른 3,000명 | CC BY 4.0 | `skills/setup-persona-feedback/assets/bundles/Korea.json.gz`. 저작자, 원본 주소, 바꾼 것, 상위 출처는 `skills/setup-persona-feedback/assets/README.md` |
