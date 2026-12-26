# 단일 청크 빌드 설정

소스를 다시 빌드해 단일 파일 입력(사이트 폴더)을 만들 때 씀. [SKILL.md](../SKILL.md) 1단계. `<소스>` 는 원본 소스 폴더. 그 밖의 표기는 SKILL.md 를 따름.

## 1. 목표

| 목표 | 이유 | 어기면 |
|---|---|---|
| JS 청크 하나 | 단일 파일에는 모듈 해석기가 없음. 지연 화면의 CSS 도 따로 나뉘지 않음 | 상대 `import` 로 이어진 청크(Vite)는 빌드 종료 1. 표준 오류에 `inlineDynamicImports`, `LimitChunkCountPlugin` 안내. webpack 의 script 청크는 멈추지 않음(아래) |
| CSS 파일로 냄(JS 안 CSS 아님) | 디자인 블록은 CSS 파일에서 만들어짐 | 빌드 경고 `design-small`. 튜닝할 블록이 거의 없음 |
| CSS 압축 끔 | 디자인 블록 하나는 원래 CSS 파일 여러 개를 빌드가 합친 것일 수 있음. 압축하면 받는 팀이 규칙을 찾기 어려움 | 한 줄로 붙은 디자인 블록 |
| 상대 base(`./`) | 자원 주소를 사이트 폴더 기준으로 풂 | `/` 로 시작하는 주소는 런타임이 가상 루트 기준으로 고치지만, 상대 base 가 더 안전 |
| 해시 라우터 | history 방식은 주소 경로를 바꿈. file:// 에서는 그 경로가 실제 파일을 가리킴 | 새로 고침이나 링크 복사가 깨질 수 있음. `browser.historySecurityErrors` 가 0이 아니면 검사 실패 |
| 바깥 주소 0 | 오프라인으로 열려야 함 | 빌드 종료 1(`--external fail` 기본) |

- 다시 빌드는 원본 git 저장소가 아니라 작업 폴더 안 사본에서 함. 사본과 의존성은 9절
- webpack 이 script 태그로 부르는 청크는 여럿이어도 런타임이 내장 파일로 답함. 확인한 앱에서는 검사도 통과함
  - 그때 지연 화면의 CSS 는 디자인 블록이 되지 않아 받는 팀이 고칠 수 없음. 그래서 하나로 합치는 것이 기본
- 빌드 뒤 `build-single.mjs` 를 한 번 돌려 멈춤 조건이 없는지 봄. 식 인자 `import()` 는 경고(`dynamic-import-expr`)만 냄

## 2. 확인 상태

| 항목 | 확인 방법 | 결과 |
|---|---|---|
| Vite 설정 이름과 `mergeConfig` 병합 규칙(객체는 합침, 배열은 이어 붙임, 그 밖은 뒤 값) | Vite 7.3.3 의 타입 정의와 배포 소스 | 확인함 |
| Rollup `output.inlineDynamicImports` 와 여러 입력 제한 | Rollup 4.61.0 의 타입 정의와 오류 문구 | 확인함 |
| 3절 Vite | 6.4.4, 8.1.5, 8.4.1, 8.4.6 으로 작은 앱을 빌드. 6.4.4 는 두 페이지, `root` 가 있는 설정, `splitVendorChunkPlugin` 도. 청크를 나누는 기존 설정은 `manualChunks`(6.4.4, 8.1.5, 8.4.1), `codeSplitting`(8.1.5, 8.4.1) | 확인함 |
| 4절 webpack 5 | 5.114.3(`webpack-cli` 7.3.4, `html-webpack-plugin` 5.6.8, `mini-css-extract-plugin` 2.10.2, `css-minimizer-webpack-plugin` 8.0.0). CSS 하위 폴더, 이름의 `contenthash`, 기존 `splitChunks` 와 `runtimeChunk`, 진입 2개(HTML 2개) | 확인함 |
| 4절 webpack 4 | 4.47.0. CSS 를 출력 폴더 뿌리에 냄 | 확인함 |
| 5절 Create React App | react-scripts 5.0.1(webpack 5.114.3)은 그대로, craco 7.1.0, eject 한 앱. react-scripts 4.0.3(webpack 4.44.2)은 그대로, craco 6.4.5. react-scripts 3.4.3(webpack 4.42.0)은 craco 5.9.0 을 쓰는 앱과 안 쓰는 앱 | 확인함 |
| 6절 Vue CLI | `@vue/cli-service` 5.0.9(webpack 5.114.3, Vue 3.5.48)와 4.5.19(webpack 4.47.0, Vue 2.7.16) | 확인함 |
| 7절 Angular | `application` 빌더는 17.3, 18.2, 19.2, 20.3, 21, 22.3. `browser` 빌더(webpack)는 15.2(`copy` 사본)와 16.2. 그 밖의 주 판과 빌더는 이 문서의 대상이 아님 | 확인함 |
| 8절 React Router | 4.3.1, 5.3.4 의 `HashRouter`, 7.18.4 의 `HashRouter` 와 `createHashRouter`, 7.18.8 의 `HashRouter` | 확인함 |
| 8절 Vue Router | 4.6.5, 5.7.7 의 `createWebHashHistory`, 3.6.5 의 `mode: 'hash'` | 확인함 |
| 8절 Angular Router | 17.3~22.3 의 `withHashLocation`, 15.2 와 16.2 의 `useHash: true` | 확인함 |
| 8절 TanStack Router | `@tanstack/react-router` 1.172.1 의 `createHashHistory` | 확인함 |
| 9절 `copy-src.mjs` | 링크 방식과 `copy` 방식으로 빌드한 뒤 원본의 파일 목록, 크기, 시각이 앞뒤로 같음 | 확인함 |
| 9절 묶은 저장소 | Linux 는 Vite 6.4.4 로 옆 패키지의 링크가 상대 경로인 것, 절대 경로인 것, `npm install` 이 만든 것. Windows 는 Vite 8.2.2 로 절대 경로인 것과 `npm install` 이 만든 것(junction). 모두 두 방식으로 빌드. 사본의 옆 패키지에서 고친 글과 CSS 가 결과에 들어가고 원본은 그대로 | 확인함 |

- "확인함" 은 이 문서의 조각을 그대로 써서 Linux 에서(묶은 저장소는 Windows 에서도) 빌드하고 4, 5단계 검사까지 통과한 것. 앱은 화면 2개짜리(지연 화면, CSS 배경 그림, JS 가 부르는 그림, API 조회)
- 도구 시험 `docs.test.mjs` 는 조각이 번들러에 넘기는 값과 사본의 쓰는 자리를 가짜 패키지로 봄. 진짜 번들러는 부르지 않음
- 표에 없는 판과 도구는 지원 목록이 아님. 쓰려면 그 판의 공식 문서로 이름을 확인하고, 4, 5단계 검사를 통과할 때만 씀

## 3. Vite

기존 설정 파일은 그대로 두고, 아래 설정 파일을 사본 뿌리에 더함. 기존 설정에 이 키만 덮어쓰고 플러그인은 그대로 남김. `rollupOptions` 의 `input` 과 `output` 만 통째로 바꿈.

```js
// vite.single.config.js. 기존 설정 확장자가 .ts 면 import 경로도 .ts
import path from 'node:path';
import { defineConfig, mergeConfig } from 'vite';
import orig from './vite.config.js';

// 입력과 출력 설정은 합치지 않고 바꿈. 기존 설정이나 플러그인의 청크 나누기가 남으면 빌드가 멈추거나 청크가 여럿이 됨
const single = {
  name: 'single-chunk',
  enforce: 'post',
  config(config) {
    config.build.rollupOptions = {
      ...config.build.rollupOptions,
      input: path.resolve(process.env.SINGLE_PAGE || 'index.html'),
      output: { inlineDynamicImports: true },
    };
  },
};

export default defineConfig(async (env) => {
  const base = await (typeof orig === 'function' ? orig(env) : orig);
  return mergeConfig(base, {
    base: './',
    cacheDir: '.vite-single-cache',
    build: {
      outDir: path.resolve('dist-single'),
      emptyOutDir: false,
      cssCodeSplit: false,
      cssMinify: false,
    },
    plugins: [single],
  });
});
```

| 설정 | 값 | 뜻 |
|---|---|---|
| `base` | `'./'` | 자원 주소를 상대 경로로. 기본값 `'/'` |
| `build.cssCodeSplit` | `false` | 비동기 청크의 CSS 를 JS 안 글로 넣지 않고 CSS 파일 하나로 냄. 기본값 `true` |
| `build.cssMinify` | `false` | CSS 압축을 끔. 기본값은 `build.minify` 를 따름(`'esbuild'`) |
| `build.rollupOptions.output.inlineDynamicImports` | `true` | 동적 `import()` 를 같은 청크에 넣음 |
| `build.rollupOptions.input` | 페이지 HTML 하나 | 기존 값을 바꿈. 합치면 여러 입력이 되기 때문 |
| `build.outDir` | 사본 뿌리의 `dist-single` | 절대 경로로 줌. 기존 설정에 `root` 가 있어도 자리가 같음 |
| `build.emptyOutDir` | `false` | 다중 페이지 빌드에서 앞 페이지 결과를 지우지 않음 |
| `cacheDir` | `'.vite-single-cache'` | 캐시를 `node_modules` 밖에 씀. 기본값은 `node_modules/.vite` |
| `build.assetsInlineLimit` | 큰 값(권장. build-single 멈춤 안내와 같음) | 이 바이트보다 작은 자원은 base64 로 넣음. 기본값 4096. `0` 이면 끔 |

- Vite 8 은 `inlineDynamicImports` 가 폐기 예정이라는 경고(`please use codeSplitting: false instead`)를 냄. 결과는 청크 하나로 같음
- `cssMinify: false` 면 소스 CSS 주석이 디자인 블록에 남음. 받는 팀이 규칙을 찾는 데 씀
- `assetsInlineLimit` 은 기본값이어도 결과는 열림. build-single 멈춤 안내가 "큰 값" 을 권하므로 문서도 큰 값을 권장으로 둠
  - 남은 그림 파일은 `build-single` 이 내장 파일로 넣음
  - CSS 안 data URI 는 `build-single` 이 그림과 글꼴 자료 블록 변수로 옮김. 디자인 블록에는 남지 않음
- `single` 플러그인은 기존 설정과 다른 플러그인의 설정이 모두 합쳐진 뒤에 돎. `output` 을 합치지 않고 바꾸는 까닭
  - `manualChunks` 나 `splitVendorChunkPlugin` 이 남으면 `inlineDynamicImports` 와 부딪혀 빌드가 멈춤
  - Vite 8 의 `codeSplitting` 이 남으면 `inlineDynamicImports` 가 무시되어 청크가 여럿이 됨. Vite 8 에서 `rollupOptions` 는 `rolldownOptions` 와 같은 값이라 어느 이름으로 적은 설정이든 바뀜
  - `output` 이 배열이면 출력이 하나 더 붙고, `output.dir` 이 있으면 `outDir` 대신 그 폴더에 씀
- 기존 `output` 에 앱이 쓰는 값(`banner`, `intro` 로 넣는 코드)이 있으면 `output` 에 그 키만 옮겨 적음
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
await fs.promises.rm('dist-single', { recursive: true, force: true });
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

- 기존 설정에 `root` 가 있으면 페이지 경로에 그 폴더도 적음(`client/index.html`). 출력은 `dist-single/index.html`
- 한 페이지라도 빌드가 실패하면 그 자리에서 멈추고 종료 1
- `emptyOutDir: false` 라 앞 페이지 결과가 남음. 사본의 `node_modules` 에 있는 Vite 를 바로 부름
- 같은 모듈이 페이지마다 따로 들어가 크기가 늚
- 경고: 공통 CSS 가 페이지마다 CSS 파일에 따로 들어가 두 디자인 블록에 같은 규칙이 중복될 수 있음
  - 받는 팀 안내에 "같은 규칙이 두 블록에 있으면 둘 다 고치세요" 를 적음([handoff-template.md](handoff-template.md) 4절)
- Vite 출력은 `<script type="module">` 꼴. `build-single` 은 이 script 도 내장 파일로 바꿔 file:// 에서 돎

## 4. webpack 5

사본의 `webpack.config.js` 에서 아래 키를 고침. 있던 플러그인은 그대로 두고 `plugins` 에 더함. 확인한 범위는 2절.

```js
// webpack.config.js 의 일부
const webpack = require('webpack');
module.exports = {
  output: { publicPath: 'auto' },
  optimization: { splitChunks: false, runtimeChunk: false },
  plugins: [new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
};
```

| 설정 | 값 | 뜻 |
|---|---|---|
| `optimize.LimitChunkCountPlugin` | `{ maxChunks: 1 }` | 지연 청크를 진입 청크에 합침 |
| `optimization.splitChunks`, `optimization.runtimeChunk` | `false` | 진입 청크를 나누는 기존 설정을 끔. 남기면 JS 파일이 여럿 |
| `output.publicPath` | `'auto'` | 자원 주소를 부르는 파일 자리에서 풂. `'./'` 는 CSS 를 하위 폴더에 두면 CSS 안 그림 주소가 틀려 `missedFiles` 가 됨 |
| `output.path` | 사본 안 폴더 | 절대 경로로 원본을 가리키면 사본 안으로 바꿈 |
| CSS 추출 | CSS 추출 플러그인을 씀 | JS 안 style 주입이 아닌 CSS 파일로 냄 |
| `optimization.minimizer` | CSS 압축 플러그인을 뺌 | CSS 압축을 끔 |

- 진입이 여럿이면 진입끼리는 합쳐지지 않고 함께 쓰는 지연 청크도 남음. 그대로 `<사이트>` 로 써도 됨(1절)
- webpack 4 는 두 가지가 다름
  - `'auto'` 가 없음. `publicPath: './'` 로 두고 CSS 를 출력 폴더 뿌리에 냄. 하위 폴더에 내면 CSS 추출 플러그인 로더의 `publicPath` 를 `'../'` 꼴로 줌
  - `output.chunkFilename` 에 `[contenthash]` 가 있으면 합친 뒤 빌드가 `Cannot convert undefined or null to object` 로 멈춤. 이름에서 `[contenthash]` 를 뺌

## 5. Create React App

설정을 꺼내거나(eject) `package.json` 을 고치지 않음. 새로 설치하는 것도 없음. 확인한 범위는 2절.

1. 아래 스크립트를 사본 뿌리 `<작업 폴더>/src/build-cra.mjs` 로 둠

```js
// build-cra.mjs. 앱의 빌드 도구(react-scripts, craco, eject 한 scripts/build.js)를 그대로 부르고, webpack 에 넘어가는 설정만 바꿈
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

process.chdir(path.dirname(fileURLToPath(import.meta.url)));
Object.assign(process.env, { PUBLIC_URL: '.', BUILD_PATH: 'build', SKIP_PREFLIGHT_CHECK: 'true' });
const need = createRequire(import.meta.url);
const ejected = fs.existsSync('scripts/build.js') && fs.existsSync('config/webpack.config.js');
const inScripts = ejected ? need : createRequire(need.resolve('react-scripts/package.json'));
const file = inScripts.resolve('webpack');
const webpack = inScripts('webpack');

// webpack 4 는 md4 를 씀. Node 17 이상에는 md4 가 없음
const { createHash } = crypto;
crypto.createHash = (name, options) => createHash(name === 'md4' ? 'sha256' : name, options);

function single(config) {
  Object.assign(config.output, { publicPath: './', filename: 'static/js/[name].js', chunkFilename: 'static/js/[name].chunk.js' });
  Object.assign(config.optimization, { splitChunks: false, runtimeChunk: false });
  config.optimization.minimizer = config.optimization.minimizer.filter((m) => !/css/i.test(m.constructor.name));
  config.plugins.push(new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }));
  return config;
}
need.cache[file].exports = new Proxy(webpack, { apply: (fn, self, [config, ...rest]) => fn(single(config), ...rest) });

function buildScript() {
  if (ejected) return path.resolve('scripts/build.js');
  if (!/\bcraco\b/.test(JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts.build)) return 'react-scripts/scripts/build.js';
  const pkg = need.resolve('@craco/craco/package.json');
  return path.resolve(path.dirname(pkg), path.dirname(need(pkg).bin.craco), '../scripts/build.js');
}
need(buildScript());
```

2. 한 번 돌림. 출력은 `<작업 폴더>/src/build` 이고 `<사이트>` 로 씀

```bash
node "<작업 폴더>/src/build-cra.mjs"
```

- `package.json` 의 `build` 가 `craco` 를 부르면 기존 craco 설정이 먼저 적용되고 그 결과를 `single` 이 바꿈
- `PUBLIC_URL` 은 `"homepage": "."` 과 같은 뜻. 자원 주소가 상대 경로가 됨
- 파일 이름의 `[contenthash]` 를 뺌. react-scripts 3, 4 의 webpack 4 는 청크를 합친 뒤 이것을 풀지 못함
- `BUILD_PATH` 는 `.env` 에 적힌 출력 폴더 대신 사본의 `build` 에 쓰게 함
- eject 한 앱은 `scripts/build.js` 를 부름. 고친 `config/webpack.config.js` 가 먼저 적용되고 그 결과를 `single` 이 바꿈
- 다른 설정 덮어쓰기 도구를 쓰면 그 도구의 빌드 스크립트 경로를 `buildScript` 가 돌려주게 고침
- 그래도 청크를 합칠 수 없으면 사본의 `package.json` 에 `"homepage": "."` 만 두고 원래 빌드로 만든 여러 청크 빌드를 시험함(1절)

## 6. Vue CLI

`vue.config.js` 는 고치지 않음. 새로 설치하는 것도 없음. 확인한 범위는 2절.

1. 아래 스크립트를 사본 뿌리 `<작업 폴더>/src/build-vue.mjs` 로 둠

```js
// build-vue.mjs. vue-cli-service 의 build 를 그대로 부르고, 읽은 설정(vue.config.js 등)에 아래 키만 덮어씀
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

process.chdir(path.dirname(fileURLToPath(import.meta.url)));
const need = createRequire(import.meta.url);
const Service = need('@vue/cli-service');
const webpack = createRequire(need.resolve('@vue/cli-service/package.json'))('webpack');

// Vue CLI 4 의 webpack 4 는 md4 를 씀. Node 17 이상에는 md4 가 없음
const { createHash } = crypto;
crypto.createHash = (name, options) => createHash(name === 'md4' ? 'sha256' : name, options);

// chainWebpack 과 configureWebpack 이 모두 적용된 뒤의 설정을 바꿈
const single = {
  apply(compiler) {
    const { optimization } = compiler.options;
    const minimizer = (optimization.minimizer || []).filter((m) => !/css/i.test(m.constructor.name));
    Object.assign(optimization, { splitChunks: false, runtimeChunk: false, minimizer });
    new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }).apply(compiler);
  },
};
function change(base) {
  return {
    ...base,
    publicPath: './',
    outputDir: 'dist-single',
    filenameHashing: false,
    css: { ...base.css, extract: true },
    chainWebpack(config) {
      if (base.chainWebpack) base.chainWebpack(config);
      config.plugins.delete('optimize-css');
      config.plugin('single').use(single);
    },
  };
}
class Single extends Service {
  loadUserOptions() {
    const base = super.loadUserOptions();
    return base && base.then ? base.then(change) : change(base || {});
  }
}
await new Single(process.cwd()).run('build', { _: [], module: false });
```

2. 한 번 돌림. 출력은 `<작업 폴더>/src/dist-single` 이고 `<사이트>` 로 씀

```bash
node "<작업 폴더>/src/build-vue.mjs"
```

- 읽은 설정의 플러그인과 로더는 그대로 남음. `vue.config.js`, `package.json` 의 `vue` 어느 쪽이든 됨
- `optimize-css` 는 Vue CLI 4 의 CSS 압축 플러그인. Vue CLI 5 는 `minimizer` 에 있어 `single` 이 뺌
- `module: false` 는 옛 브라우저용 묶음을 따로 만들지 않게 함
- 기존 빌드 명령이 모드를 정하면 `run` 의 둘째 인자에 `mode` 로 적음(`{ _: [], module: false, mode: 'staging' }`)

## 7. Angular

새로 설치하는 것 없음. 확인한 범위는 2절.

1. 아래 스크립트를 사본 뿌리 `<작업 폴더>/src/build-ng.mjs` 로 둠

```js
// build-ng.mjs. 인자는 angular.json 의 프로젝트 이름. 없으면 첫 프로젝트
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

process.chdir(path.dirname(fileURLToPath(import.meta.url)));
const need = createRequire(import.meta.url);
const file = JSON.parse(fs.readFileSync('angular.json', 'utf8'));
const name = process.argv[2] || Object.keys(file.projects)[0];
const { architect, targets } = file.projects[name];
const target = (architect || targets).build;
const modules = /:application$/.test(target.builder);
const usual = target.defaultConfiguration || 'production';

// 사본의 angular.json 에 설정 single 을 더함. 기존 설정 뒤에 겹쳐 적용됨
target.configurations = {
  ...target.configurations,
  single: {
    outputPath: modules ? { base: 'dist-single', browser: '' } : 'dist-single',
    baseHref: './',
    outputHashing: 'none',
    budgets: [],
    optimization: { scripts: true, styles: { minify: false, inlineCritical: false }, fonts: false },
  },
};
fs.writeFileSync('angular.json', JSON.stringify(file, null, 2));
const ng = path.join(path.dirname(need.resolve('@angular/cli/package.json')), 'bin/ng.js');
const env = { ...process.env, NG_CLI_ANALYTICS: 'false', CI: 'true' };
const built = spawnSync(process.execPath, [ng, 'build', name, '--configuration', usual + ',single'], { stdio: 'inherit', env });
if (built.status !== 0) process.exit(1);

// application 빌더는 지연 경로를 상대 import 청크로 냄. 빌더 안의 esbuild 로 진입 script 와 청크를 하나로 합침
if (modules) {
  const esbuild = createRequire(need.resolve(target.builder.split(':')[0] + '/package.json'))('esbuild');
  const out = path.resolve('dist-single');
  const page = path.join(out, 'index.html');
  const html = fs.readFileSync(page, 'utf8').replace(/<link rel="modulepreload"[^>]*>/g, '');
  const tags = [...html.matchAll(/<script src="([^"]+)" type="module"[^>]*><\/script>/g)];
  const { metafile } = esbuild.buildSync({
    stdin: { contents: tags.map((t) => `import ${JSON.stringify('./' + t[1])};`).join('\n'), resolveDir: out },
    bundle: true, format: 'esm', minifyWhitespace: true, ignoreAnnotations: true, metafile: true, outfile: path.join(out, 'single.js'),
  });
  Object.keys(metafile.inputs).filter((f) => f !== '<stdin>').forEach((f) => fs.unlinkSync(f));
  const last = tags.length - 1;
  fs.writeFileSync(page, tags.reduce((text, t, i) => text.replace(t[0], i === last ? '<script src="single.js" type="module"></script>' : ''), html));
}
```

2. 한 번 돌림. 출력은 `<작업 폴더>/src/dist-single` 이고 `<사이트>` 로 씀

```bash
node "<작업 폴더>/src/build-ng.mjs"
```

- 프로젝트가 여럿이면 명령 끝에 프로젝트 이름을 적음
- `inlineCritical` 을 켜 두면 CSS link 를 `media="print"` 로 넣고 나중에 켬. 그래서 끔
- `fonts: false` 는 빌드가 바깥 글꼴 CSS 를 받지 않게 함. 켜 두면 네트워크가 없을 때 빌드가 멈춤
- 컴포넌트의 CSS(`styleUrls`, `styles`)는 Angular 가 JS 안에 넣어 디자인 블록이 되지 않음. 디자인 블록은 `angular.json` 의 `styles` 에 적은 전역 CSS 뿐
  - 모양이 대부분 컴포넌트 CSS 에 있으면 [SKILL.md](../SKILL.md) "쓰지 않음" 의 디자인 블록이 빈 앱과 같음. 받는 팀이 고칠 CSS 를 사본에서 전역 CSS 로 옮기고 다시 빌드
- `browser` 빌더(webpack)는 지연 경로가 script 청크로 남음. 합치지 않고 그대로 씀(1절)
- 서버 렌더(`ssr`, `prerender`, `outputMode`)를 켠 프로젝트는 이 스크립트의 대상이 아님. 사본의 `angular.json` 에서 그 키와 `server` 를 지우고 돌림
- 경고: Angular 15 이하의 빌드는 `node_modules` 안 패키지를 고쳐 씀(`ngcc`). 링크한 사본으로 빌드하면 원본이 바뀜. 사본을 9절의 `copy` 로 만듦

## 8. 해시 라우터

확인한 판은 2절.

| 라이브러리 | 해시 방식 |
|---|---|
| React Router | `HashRouter` 또는 `createHashRouter` |
| Vue Router | `createWebHashHistory()`. 3 은 `mode: 'hash'` |
| Angular Router | `withHashLocation()` 또는 `RouterModule.forRoot(routes, { useHash: true })` |
| TanStack Router | `createHashHistory()` |

- 이미 해시 방식이면 그대로 둠. `__mp` 는 query 에 붙어 해시와 부딪히지 않음
- 앱이 `history.replaceState` 로 query 를 지워도 같은 탭의 새로 고침은 됨. 그 주소를 새 탭에 붙이면 첫 페이지가 열림([limits.md](limits.md) 2절)

## 9. 사본과 의존성

- 다시 빌드는 작업 폴더 안 사본에서 함. 원본 git 저장소는 읽기만
- 사본 의존성은 [questions.md](questions.md) 3묶음 "다시 빌드 의존성" 승인 항목. 사본에 새로 설치하는 일은 사용자 승인 뒤만
- 기본: 사본에 진짜 `node_modules` 폴더를 만들고, 그 안에 원본 `node_modules` 의 패키지마다 링크를 둠. 빌드 캐시와 출력은 사본에 써짐

1. 아래 스크립트를 `<작업 폴더>/copy-src.mjs` 로 둠

```js
// copy-src.mjs <소스> <사본> [copy]. 사본은 없는 폴더. copy 를 주면 node_modules 도 링크하지 않고 복사
import fs from 'node:fs';
import path from 'node:path';

const [from, to] = process.argv.slice(2, 4).map((p) => path.resolve(p));
const whole = process.argv[4] === 'copy';
const root = fs.realpathSync(from);

// p 가 dir 이거나 그 아래인지
function inside(dir, p) {
  const rel = path.relative(dir, p);
  return !path.isAbsolute(rel) && !/^\.\.([\\/]|$)/.test(rel);
}
// 끊긴 링크, 파일도 폴더도 아닌 것(파이프, 소켓)이면 null
function target(p) {
  try {
    const real = fs.realpathSync(p);
    const st = fs.statSync(real);
    return st.isDirectory() || st.isFile() ? { real, dir: st.isDirectory() } : null;
  } catch (e) {
    if (e.code !== 'ENOENT' && e.code !== 'ELOOP') throw e;
    return null;
  }
}
// node_modules 안의 링크 link 를 이을 자리. 사본에 있는 것(묶은 저장소의 옆 패키지, copy 면 모두)은 사본, 없는 것은 원본
function place(link, real, [src, dst]) {
  const rel = path.relative(root, real);
  if (!whole && /(^|[\\/])node_modules([\\/]|$)/.test(rel)) return real;
  if (inside(root, real)) return path.join(to, rel);
  if (whole && inside(src, real)) return path.join(dst, path.relative(src, real));
  console.log('소스 밖을 가리킴: ' + link);
  return real;
}
// top 은 node_modules 의 [원본, 사본]
function linkModules(src, dst, top = [src, dst]) {
  fs.mkdirSync(dst);
  // .cache, .vite, .tmp 는 도구가 쓰는 폴더. 점으로 시작하는 항목은 copy 가 아니면 .bin 만 씀
  for (const e of fs.readdirSync(src, { withFileTypes: true }).filter((f) => whole || !/^\.(?!bin$)/.test(f.name))) {
    const [a, b] = [path.join(src, e.name), path.join(dst, e.name)];
    if (e.isSymbolicLink()) {
      const t = target(a);
      if (t) fs.symlinkSync(place(a, t.real, top), b, t.dir ? 'junction' : 'file');
    } else if (e.isDirectory() && (whole || /^(@|\.bin$)/.test(e.name))) linkModules(a, b, top);
    else if (e.isDirectory()) fs.symlinkSync(a, b, 'junction');
    else if (e.isFile()) fs.copyFileSync(a, b);
  }
}
// 소스 안의 링크는 가리키는 내용을 복사. 링크째 두면 사본에 쓴 것이 원본에 써짐
function copyDir(src, dst, parents) {
  fs.mkdirSync(dst);
  for (const name of fs.readdirSync(src).filter((n) => n !== '.git')) {
    const [a, b] = [path.join(src, name), path.join(dst, name)];
    const t = target(a);
    if (!t || t.real === fs.realpathSync(to) || parents.some((p) => inside(t.real, p))) console.log('복사 안 함: ' + a);
    else if (t.dir && name === 'node_modules') linkModules(t.real, b);
    else if (t.dir) copyDir(a, b, parents.concat(t.real));
    else fs.copyFileSync(a, b);
  }
}

if (!whole && !fs.existsSync(path.join(from, 'node_modules'))) throw new Error('원본에 node_modules 가 없음: ' + from);
fs.mkdirSync(path.dirname(to), { recursive: true });
copyDir(from, to, [root]);
```

2. 한 번 돌림. 다시 만들 때는 사본 폴더 `<작업 폴더>/src` 를 먼저 지움

```bash
node "<작업 폴더>/copy-src.mjs" "<소스>" "<작업 폴더>/src"
```

- 링크는 Windows 에서 관리자 권한이 필요 없는 junction 으로 만듦. 다른 OS 에서는 심볼릭 링크
- `node_modules` 폴더를 통째로 링크하지 않음. 빌드 도구가 `node_modules` 안 점 폴더에 쓰는 것이 원본으로 가기 때문
  - `.vite`, `.vite-temp`: Vite 의 캐시와 임시 파일. 캐시는 3절 `cacheDir` 로도 옮김
  - `.cache`: babel-loader, eslint-loader, terser, webpack 의 캐시
  - `.tmp`: TypeScript 의 증분 빌드 정보
- 그래서 점으로 시작하는 항목은 `.bin` 만 둠. `.bin` 과 `@` 로 시작하는 폴더는 사본에 진짜 폴더로 만들고 그 안의 항목을 링크함
- 소스 안의 링크는 가리키는 내용을 복사함. 링크째 두면 빌드가 만든 파일이 원본에 써짐. 끊긴 링크와 위쪽 폴더를 가리키는 링크는 빼고 `복사 안 함` 으로 알림
  - 링크가 가리키던 폴더도 소스 안에 있으면 사본에는 따로 된 두 벌이 생김. 사본에서 고칠 때는 둘 다 고침
- 소스가 여러 패키지를 묶은 저장소(workspaces)의 패키지 하나면 `<소스>` 는 저장소 뿌리. 3~7절의 파일은 사본 안 그 패키지 폴더에 두고, 명령과 출력의 `<작업 폴더>/src` 도 그 폴더로 바꿈
  - 저장소 안의 옆 패키지를 가리키는 `node_modules` 의 링크는 사본의 같은 자리로 이음. 사본에서 옆 패키지를 고치면 빌드에 들어감
  - `소스 밖을 가리킴` 이 나오면 그 패키지는 원본을 읽음. 옆 패키지면 `<소스>` 를 저장소 뿌리로 바꿔 다시 만듦
  - 받아 온 패키지가 옆 패키지를 부르면(예: 옆 패키지를 읽는 플러그인) 링크 방식은 원본을 읽음. 사본을 `copy` 로 만듦
- `.git` 은 사본에 없음. 빌드 설정이 `git` 명령을 부르면 사본에서 그 자리를 고정 값으로 바꿈
- 링크로 빌드가 실패하거나, 빌드가 패키지 폴더 안에 쓰면 사본을 지우고 `copy` 를 붙여 다시 만듦. `node_modules` 를 통째로 복사함. 내려받는 것 없음

```bash
node "<작업 폴더>/copy-src.mjs" "<소스>" "<작업 폴더>/src" copy
```

- 원본에 `node_modules` 가 없거나 `copy` 로도 실패하면 멈추고 사용자에게 설치 승인을 물음
- 설치는 사용자 승인 뒤 주 세션만 함. 서브에이전트는 설치하지 않음. `copy` 로 만든 사본에 설치함(원본에 `node_modules` 가 없으면 없는 채로 만들어짐)
- 경고: 링크로 만든 사본에는 설치하지 않습니다. 패키지 폴더의 링크를 지나서 쓴 것은 원본에 써집니다.
