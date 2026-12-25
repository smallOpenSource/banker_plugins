# vendor

setup-persona-feedback 이 패키지 설치 없이 parquet 파일을 읽으려고 넣은 코드다. 고치지 않은 원본이다.

| 폴더 | 원본 | 판 | 라이선스 | 넣은 파일 |
|---|---|---|---|---|
| `hyparquet/` | npm `hyparquet` (github.com/hyparam/hyparquet) | 1.35.3 | MIT, `hyparquet/LICENSE` | `src/` 전체, `package.json`, `LICENSE` |

- 배포본: `hyparquet-1.35.3.tgz`, npm integrity `sha512-iBBq9l7g5oVRDO7y9x0/Sst8/hcH3NSNuJ2lsIiDDasi3eRFsKK89pjv6gDjZSShWsHjdH7MW0HjtqvXZyRWRQ==`
- 넣지 않은 것: `types/`, `README.md`. 실행에 쓰지 않는다.
- 모든 파일을 묶은 sha256: `2763a00e75578a74c8bd0f0c225baacfbaa582e28586f6d46e6ff8c30bd93ea3`
  - `scripts/lib/vendor-hash.mjs` 의 `VENDOR_SHA256` 과 같다. 실행할 때마다 대조하고, 다르면 종료 코드 3으로 끝낸다.
  - 줄바꿈을 LF 로 바꾼 뒤 구하므로 `core.autocrlf=true` 로 받은 사본도 같은 값이 나온다.
- `hyparquet/src/snappy.js` 에는 snappyjs(Zhipeng Jia, MIT)에서 온 코드가 있다. 고지는 그 파일 머리에 있다.
- ZSTD 압축은 이 코드가 풀지 않는다. Node 의 `zlib.zstdDecompressSync`(22.15 이상)를 연결해 쓴다.
- 판을 올릴 때는 폴더를 배포본의 파일로 바꾸고, 이 표와 `VENDOR_SHA256` 을 고친 뒤 `scripts/*.test.mjs` 를 돌린다.
