# 단일 청크 빌드 설정

소스를 다시 빌드해 단일 파일 입력(사이트 폴더)을 만들 때 씀. [SKILL.md](../SKILL.md) 1단계. `<소스>` 는 원본 소스 폴더. 그 밖의 표기는 SKILL.md 를 따름.

## 1. 목표

| 목표 | 이유 | 어기면 |
|---|---|---|
| JS 청크 하나 | 단일 파일에는 모듈 해석기가 없음 | 빌드 종료 1. 표준 오류에 `inlineDynamicImports`, `LimitChunkCountPlugin` 안내 |
| CSS 파일로 냄(JS 안 CSS 아님) | 디자인 블록은 CSS 파일에서 만들어짐 | 빌드 경고 `design-small`. 튜닝할 블록이 거의 없음 |
| CSS 압축 끔 | 디자인 블록 하나는 원래 CSS 파일 여러 개를 빌드가 합친 것일 수 있음. 압축하면 받는 팀이 규칙을 찾기 어려움 | 한 줄로 붙은 디자인 블록 |
| 상대 base(`./`) | 자원 주소를 사이트 폴더 기준으로 풂 | `/` 로 시작하는 주소는 런타임이 가상 루트 기준으로 고치지만, 상대 base 가 더 안전 |
| 해시 라우터 | history 방식은 주소 경로를 바꿈. file:// 에서는 그 경로가 실제 파일을 가리킴 | 새로 고침이나 링크 복사가 깨질 수 있음. `browser.historySecurityErrors` 가 0이 아니면 검사 실패 |
| 바깥 주소 0 | 오프라인으로 열려야 함 | 빌드 종료 1(`--external fail` 기본) |

- 다시 빌드는 원본 git 저장소가 아니라 작업 폴더 안 사본에서 함. 사본과 의존성은 9절
- 빌드 뒤 `build-single.mjs` 를 한 번 돌려 멈춤 조건이 없는지 봄. 식 인자 `import()` 는 경고(`dynamic-import-expr`)만 냄

## 2. 확인 상태

| 항목 | 확인 방법 | 결과 |
|---|---|---|
| Vite 설정 이름과 `mergeConfig` 병합 규칙(객체는 합침, 배열은 이어 붙임, 그 밖은 뒤 값) | Vite 7.3.3 의 타입 정의와 배포 소스 | 확인함 |
| Rollup `output.inlineDynamicImports` 와 여러 입력 제한 | Rollup 4.61.0 의 타입 정의와 오류 문구 | 확인함 |
| 3절 설정과 다중 페이지, 9절 사본 | Vite 6.4.4, 8.1.5, 8.4.1 로 두 페이지를 빌드해 단일 파일로 묶고 4, 5단계 검사 통과 | 확인함. Linux 에서만 |
| 9절 `copy-src.mjs` | Windows 와 Linux 에서 그대로 돌림. 한글과 공백이 든 경로, 스코프 패키지, 이미 링크된 패키지, `.bin` | 확인함. Windows 에서는 관리자 권한 없이 junction 으로 만들어지고, 사본을 지워도 원본은 그대로 |
| webpack, Create React App, Vue CLI, Angular 설정 이름 | 시험하지 않음 | 확인 못 함. 쓰기 전에 그 버전의 공식 문서로 확인 |
| 라우터 라이브러리의 해시 방식 이름 | 시험하지 않음 | 확인 못 함 |

- 다른 버전을 쓰면 그 버전 문서로 이름을 다시 확인함

## 3. Vite

기존 설정 파일은 그대로 두고, 아래 설정 파일을 사본 뿌리에 더함. 기존 설정에 이 키만 덮어씀. 플러그인은 그대로 남음.

```js
// vite.single.config.js. 기존 설정 확장자가 .ts 면 import 경로도 .ts
import { defineConfig, mergeConfig } from 'vite';
import orig from './vite.config.js';

export default defineConfig(async (env) => {
  const base = typeof orig === 'function' ? await orig(env) : orig;
  const merged = mergeConfig(base, {
    base: './',
    cacheDir: '.vite-single-cache',
    build: {
      outDir: 'dist-single',
      emptyOutDir: false,
      cssCodeSplit: false,
      cssMinify: false,
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  merged.build.rollupOptions.input = process.env.SINGLE_PAGE || 'index.html';
  return merged;
});
```

| 설정 | 값 | 뜻 |
|---|---|---|
| `base` | `'./'` | 자원 주소를 상대 경로로. 기본값 `'/'` |
| `build.cssCodeSplit` | `false` | 비동기 청크의 CSS 를 JS 안 글로 넣지 않고 CSS 파일 하나로 냄. 기본값 `true` |
| `build.cssMinify` | `false` | CSS 압축을 끔. 기본값은 `build.minify` 를 따름(`'esbuild'`) |
| `build.rollupOptions.output.inlineDynamicImports` | `true` | 동적 `import()` 를 같은 청크에 넣음 |
| `build.rollupOptions.input` | 페이지 HTML 하나 | 합친 뒤 직접 넣음. 기존 값이 배열이면 `mergeConfig` 가 이어 붙여 여러 입력이 되기 때문 |
| `build.outDir`, `build.emptyOutDir` | `'dist-single'`, `false` | 다중 페이지 빌드에서 앞 페이지 결과를 지우지 않음 |
| `cacheDir` | `'.vite-single-cache'` | 캐시를 사본 안에 씀. 기본값은 `node_modules/.vite` 라 링크한 원본 `node_modules` 에 쓰게 됨 |
| `build.assetsInlineLimit` | 큰 값(권장. build-single 멈춤 안내와 같음) | 이 바이트보다 작은 자원은 base64 로 넣음. 기본값 4096. `0` 이면 끔 |

- Vite 8 은 `inlineDynamicImports` 가 폐기 예정이라는 경고(`please use codeSplitting: false instead`)를 냄. 결과는 청크 하나로 같음
- `cssMinify: false` 면 소스 CSS 주석이 디자인 블록에 남음. 받는 팀이 규칙을 찾는 데 씀
- `assetsInlineLimit` 은 기본값이어도 결과는 열림. build-single 멈춤 안내가 "큰 값" 을 권하므로 문서도 큰 값을 권장으로 둠
  - 남은 그림 파일은 `build-single` 이 내장 파일로 넣음
  - CSS 안 data URI 는 `build-single` 이 그림과 글꼴 자료 블록 변수로 옮김. 디자인 블록에는 남지 않음
- 기존 `rollupOptions.output` 이 배열이면 `mergeConfig` 가 출력을 하나 더 붙임. 그때는 합친 뒤 `merged.build.rollupOptions.output` 을 `{ inlineDynamicImports: true }` 하나로 바꿈
- 여러 HTML 입력(`build.rollupOptions.input` 에 페이지 여럿)과 `inlineDynamicImports` 는 함께 못 씀. Rollup 이 "multiple inputs are not supported" 오류를 냄. 다음 절의 다중 페이지 순서를 씀

### 다중 페이지

페이지마다 따로 빌드해 한 출력 폴더로 모음. 페이지가 하나여도 같은 스크립트를 씀.

1. 아래 스크립트를 사본 뿌리 `<작업 폴더>/src/build-pages.mjs` 로 둠. 출력 폴더를 비운 뒤 페이지마다 한 번씩 빌드함

```js
// build-pages.mjs. 인자는 페이지 HTML 경로(사본 뿌리 기준)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

process.chdir(path.dirname(fileURLToPath(import.meta.url)));
fs.rmSync('dist-single', { recursive: true, force: true });
for (const page of process.argv.slice(2)) {
  process.env.SINGLE_PAGE = page;
  await build({ configFile: 'vite.single.config.js' });
}
```

2. 페이지를 모두 적어 한 번 돌림

```bash
node "<작업 폴더>/src/build-pages.mjs" "index.html" "admin.html"
```

3. `<작업 폴더>/src/dist-single` 을 `<사이트>` 로 씀. 3단계 `--pages` 에 진입 밖 페이지를 적음

- 한 페이지라도 빌드가 실패하면 그 자리에서 멈추고 종료 1
- `emptyOutDir: false` 라 앞 페이지 결과가 남음. 사본의 `node_modules` 에 있는 Vite 를 바로 부름
- 같은 모듈이 페이지마다 따로 들어가 크기가 늚
- 경고: 공통 CSS 가 페이지마다 CSS 파일에 따로 들어가 두 디자인 블록에 같은 규칙이 중복될 수 있음
  - 받는 팀 안내에 "같은 규칙이 두 블록에 있으면 둘 다 고치세요" 를 적음([handoff-template.md](handoff-template.md) 4절)
- Vite 출력은 `<script type="module">` 꼴. `build-single` 은 이 script 도 내장 파일로 바꿔 file:// 에서 돎

## 4. webpack 5

확인 못 함. 쓰기 전에 공식 문서로 확인.

```js
// webpack.config.js 의 일부
const webpack = require('webpack');
module.exports = {
  output: { publicPath: './' },
  plugins: [new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
};
```

| 설정 | 값 | 뜻 |
|---|---|---|
| `optimize.LimitChunkCountPlugin` | `{ maxChunks: 1 }` | 청크를 하나로 합침 |
| `output.publicPath` | `'./'` 또는 `'auto'` | 자원 주소 기준 |
| CSS 추출 | CSS 추출 플러그인을 씀 | JS 안 style 주입이 아닌 CSS 파일로 냄 |

## 5. Create React App

확인 못 함.

- `package.json` 에 `"homepage": "."` 를 두면 자원 주소가 상대 경로가 됨
- 청크 하나로 합치는 설정은 기본 설정에 없음. 설정을 꺼내거나(eject) 설정 덮어쓰기 도구로 이 문서 4절(webpack 5) 설정을 넣어야 함
- 그렇게 못 하면 [SKILL.md](../SKILL.md) "쓰지 않음" 표의 "여러 청크 빌드를 다시 빌드할 수 없음" 에 해당

## 6. Vue CLI

확인 못 함.

- `vue.config.js` 에 `publicPath: './'`
- `configureWebpack` 에 이 문서 4절(webpack 5)의 `LimitChunkCountPlugin`
- `css.extract: true` 로 CSS 파일을 냄
- 미리 읽기(prefetch, preload) 링크 플러그인은 끔

## 7. Angular

확인 못 함.

- `ng build --base-href ./`
- `angular.json` 의 `optimization.styles.inlineCritical` 을 `false` 로 둠. 켜 두면 CSS link 를 `media="print"` 로 넣고 나중에 켬
  - `onload="this.media='all'"` 꼴은 `build-single` 이 켜진 상태로 넣음. 스크립트로 켜는 꼴은 못 읽음([limits.md](limits.md) 5절)
- 지연 적재 경로(lazy route)는 청크를 따로 만듦. 하나로 합치는 공식 설정을 찾지 못하면 지연 적재를 즉시 적재로 바꾼 사본으로 빌드
- 그것도 못 하면 "쓰지 않음" 에 해당

## 8. 해시 라우터

확인 못 함. 버전마다 이름이 다를 수 있음.

| 라이브러리 | 해시 방식 |
|---|---|
| React Router | `HashRouter` 또는 `createHashRouter` |
| Vue Router | `createWebHashHistory()` |
| Angular Router | `withHashLocation()` 또는 `RouterModule.forRoot(routes, { useHash: true })` |
| TanStack Router | `createHashHistory()` |

- 이미 해시 방식이면 그대로 둠. `__mp` 는 query 에 붙어 해시와 부딪히지 않음
- 앱이 `history.replaceState` 로 query 를 지워도 같은 탭의 새로 고침은 됨. 그 주소를 새 탭에 붙이면 첫 페이지가 열림([limits.md](limits.md) 2절)

## 9. 사본과 의존성

- 다시 빌드는 작업 폴더 안 사본에서 함. 원본 git 저장소는 읽기만
- 사본 의존성은 [questions.md](questions.md) 3묶음 "다시 빌드 의존성" 승인 항목. 사본에 새로 설치하는 일은 사용자 승인 뒤만
- 기본: 사본에 진짜 `node_modules` 폴더를 만들고, 그 안에 원본 `node_modules` 의 항목마다 링크를 둠. 원본은 읽기만 함

1. 아래 스크립트를 `<작업 폴더>/copy-src.mjs` 로 둠

```js
// copy-src.mjs <소스> <사본>. 사본은 없는 폴더
import fs from 'node:fs';
import path from 'node:path';

const [from, to] = process.argv.slice(2).map((p) => path.resolve(p));
const skip = [path.join(from, 'node_modules'), path.join(from, '.git')];
fs.cpSync(from, to, { recursive: true, filter: (p) => !skip.includes(p) });
fs.mkdirSync(path.join(to, 'node_modules'));
for (const name of fs.readdirSync(skip[0])) {
  if (name.startsWith('.vite')) continue;
  const src = path.join(skip[0], name);
  const dst = path.join(to, 'node_modules', name);
  if (fs.statSync(src).isDirectory()) fs.symlinkSync(src, dst, 'junction');
  else fs.copyFileSync(src, dst);
}
```

2. 한 번 돌림. 다시 만들 때는 사본 폴더 `<작업 폴더>/src` 를 먼저 지움

```bash
node "<작업 폴더>/copy-src.mjs" "<소스>" "<작업 폴더>/src"
```

- 링크는 Windows 에서 관리자 권한이 필요 없는 junction 으로 만듦. 다른 OS 에서는 심볼릭 링크
- `node_modules` 폴더를 통째로 링크하지 않음. Vite 는 설정 파일을 읽을 때 가장 가까운 `node_modules/.vite-temp` 에 임시 파일을 씀. 통째 링크면 그 쓰기가 원본으로 감
- `.vite` 로 시작하는 항목(캐시, 임시 폴더)은 링크하지 않음. 캐시는 3절 `cacheDir` 로 사본 안에 둠
- 원본에 `node_modules` 가 없거나 링크로 빌드가 실패하면 멈추고 사용자에게 설치 승인을 물음
- 설치는 사용자 승인 뒤 주 세션만 함. 서브에이전트는 설치하지 않음
