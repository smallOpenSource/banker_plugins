/* mock-runtime.js - 단일 HTML 목업 런타임(ES2017 고전 스크립트)

   build-single 이 단일 HTML 의 런타임 블록에 그대로 넣음. script 태그와 주석 여는 글자(인라인 안전), ES2018 이후 문법을 쓰지 않음.

   ==== 단일 HTML 블록 형식(빌드가 따를 명세) ====
   표기: 꺾쇠 태그를 [태그 속성] 내용 [/태그] 로 적음.
   파일은 [!DOCTYPE html][html][head] 로 시작. head 닫기와 body 태그를 쓰지 않음. 모든 블록은 head 안, 아래 순서.
   1. [meta charset="utf-8"] 와 안내 주석. title 은 부트가 넣음
   2. 디자인 블록: [style data-src="원본 CSS 경로"]. 원본 CSS 파일마다 하나, 페이지들에서 처음 나온 link 순서.
      런타임은 이 블록의 글을 바꾸지 않음. 고른 페이지의 css 목록에 든 블록만 켜고 그 순서로 옮김. 나머지는 disabled.
      켜는 블록의 media 속성은 css 항목의 media 로 맞춤(없으면 지움). alternate 항목은 옮기되 disabled 로 둠
   3. 정적 자원 블록: [style data-role="mock-assets" data-src="원본 CSS 경로"]. 디자인 블록과 짝(같은 data-src).
      글꼴 @font-face 와 :root{--mock-asset-이름:url(data:...)}. 켜기와 순서는 2 와 같음
   4. 런타임: [script data-role="mock-runtime"] 이 파일 [/script]
   5. 설정: [script type="application/json" id="mock-config"] 이스케이프한 JSON [/script]
        {"version":1,
         "entry":"진입 페이지 경로",
         "pages":{"페이지 경로":{"base":"경로","css":["디자인 블록 data-src", ...]}},   css 는 그 페이지의 link 순서
          base 는 base 요소의 href 를 푼 경로(루트는 빈 글). 그 요소가 있을 때만
          css 항목은 경로 글 또는 {"src":"경로","media":"print","alternate":true}(link 의 media,
          rel="alternate stylesheet"). media 와 alternate 는 있을 때만 씀
         "cssImports":{"블록 경로":["가져온 블록 경로", ...]},   @import 로 가져온 블록이 있는 블록만. 적용 순서
         "pageEdits":{"페이지 경로":[[자리, 길이, "원래 태그"], ...]},   틀에서 빌드가 바꾼 태그. 자리는 이스케이프를 푼 틀의 글자 번호.
          앱이 fetch 로 읽는 페이지의 원래 글을 되살림. 바꾼 태그가 있는 페이지만. --external drop 으로 지운 주소는 뺀 글
         "mock":{"apiPrefixes":["/api"],"routes":[...],"missStatus":404} 또는 null,
          routes 와 apiPrefixes 는 har-to-mock 출력 그대로. missStatus 는 없으면 404.
          origin 이 둘 이상인 녹화는 pageOrigin 과 routes[].origin 이 있음
         "clock":"ISO 시각" 또는 null,   그 시각에서 흐름. recorded 는 빌드가 풀어 넣음. null 은 끔
         "options":{"bfcache":"keep"|"reload"},   없으면 keep
         "storage":{"local":{"키":"값"},"session":{"키":"값"}}}   빌드 --storage. 없으면 키를 쓰지 않음.
          값은 문자열. 부트가 앱 스크립트보다 먼저, 그 키가 없을 때만 넣음
   6. 내장 파일(VFS): [script type="text/x-mock-file" data-path="경로" data-enc="text|base64"] 내용 [/script]
        data-path 는 사이트 폴더 기준 상대 경로. 앞 / 없음, 구분자 /, 퍼센트 인코딩 안 함.
        속성 값의 & 와 " 는 HTML 이스케이프. text 는 아래 이스케이프, base64 는 줄바꿈(--wrap) 허용.
        data-charset="인코딩" 은 JS 와 CSS 에만, 원본이 BOM 없는 UTF-8 이 아닐 때만 있음. blob 형식에 붙여 요소의 charset 보다 먼저 쓰임
   7. 페이지 틀: [script type="text/x-mock-page" data-path="페이지 경로"] 이스케이프한 HTML [/script]
        원본 HTML 에서 디자인 블록이 된 link stylesheet 는 지우고 그 순서를 설정 pages[].css 에 적음.
        내장 파일을 가리키는 주소는 자리표로 바꿈(값은 VFS 경로, 조각 #... 은 붙여도 됨, query 는 뗌)
          script src                    -> data-mock-src="경로"(src 속성은 지움. defer, async, type 은 그대로)
          그 밖 src, href, poster, data -> data-mock-res-속성="경로"(원래 속성은 지움)
          srcset                        -> data-mock-res-srcset="경로 1x, 경로 2x"
          원래 글이 바꾼 값과 다르면 data-mock-raw-속성="원래 글" 을 함께 남김(없으면 부트가 그 값으로 채움)
        base 의 href 는 data-mock-raw-href 로 옮김(남기면 링크가 단일 파일 밖으로 풀림).
        다른 페이지 링크는 query 상대 주소 ?원래query&__mp=퍼센트 인코딩한 페이지 경로#조각. 조각만 있는 링크는 그대로.
        자리표로 못 바꾼 상대 주소, 인라인 style 과 style 속성의 url() 은 부트가 쓰기 전에 페이지 기준으로 고침.
        template 요소 안도 같음. noscript 안은 부트가 건너뜀
   8. 부트 호출: [script] __mock.boot() [/script]. 파일 맨 끝
   이스케이프(5, 6 의 text, 7): U+E000 을 U+E000 U+E001 로, 꺾쇠 여는 글자를 U+E000 U+E002 로

   ==== 가상 주소 ====
   가상 루트 = <단일 파일 폴더>/.mock-vroot/ (실제로 없음). 가상 페이지 주소 = 가상 루트 + 페이지 경로.
   document.baseURI 와, 주소를 바꾼 요소의 src, href, poster, data 는 가상 주소를 돌려줌. getAttribute, srcset 은 원래 글.
   페이지 링크(?__mp=)는 바꾼 글 그대로 읽힘. 복제로 원래 글을 잃은 요소는 페이지 기준 상대 글.
   / 로 시작하는 주소는 가상 루트 기준. .. 은 가상 루트 위로 나가지 않음.
   같은 host 의 file: 절대 주소(상대 주소를 실제 문서 기준으로 푼 값 포함)는 후보 둘을 차례로 봄.
     후보 1: 단일 파일 폴더에서 그 주소까지의 상대 글(.. 포함)을 지금 페이지 기준으로 다시 풂(가상 루트에서 멈춤)
     후보 2: 드라이브 글자(/C:)를 뗀 경로를 루트 주소로 봄
   VFS, 페이지 표, 응답 표에 먼저 맞는 후보를 고름. 둘 다 없으면 후보 1 로 놓침 기록.
     후보 2 가 / 이면 먼저 봄(얕은 폴더에서는 / 와 ../ 가 같은 주소가 됨)
   다른 페이지의 srcdoc 안(about:srcdoc)에서는 부모 문서의 주소를 단일 파일의 주소로 보고, 이동만 about:srcdoc 에 query(__mp)를 붙여 함.
   단일 파일 자신의 주소는 __mp 가 있거나 진입 페이지에서면 가상 아님. 그 밖의 페이지에서 __mp 가 없으면 지금 페이지의 주소.

   ==== 지금 페이지 ====
   주소의 __mp, 없으면 sessionStorage 의 "__mp:기록 열쇠"(navigation.currentEntry.key), 그것도 없으면 진입 페이지.
   file: 에서는 떠날 때 sessionStorage 의 사본을 window.name 에 남기고, 다음 문서에 덜 왔으면 되돌림(carrySession).
   진입이 아닌 페이지에서 query 를 바꾸는 이동, form 제출, pushState, replaceState 의 주소에 __mp 를 붙임.

   ==== 공개 window.__mock ====
   version, config, page{path, virtualUrl}, vroot, fileUrl, clock{start, installed, reason},
   misses[]       {kind:"api"|"file"|"nav"|"ws"|"beacon"|"storage", method, url, page, t}. 런타임이 답하지 못하고 막거나 바꾼 건.
       storage 는 저장소 미리 채우기가 예외로 실패한 키(method "SET", url 은 키, area, reason). 부트는 계속함
       file 은 VFS 에 없는 가상 경로(같은 url 은 한 번만)
   nativeMisses[] 같은 모양. VFS 와 응답 표에 없어 원래 함수로 넘긴 file: 요청(url 은 넘긴 주소)
   stats{apiHits, nearestHits, vfsHits, seqWraps, nativeMisses, lateFixes, bfcacheRestores}
   nearest[]      {asked, answered} 근사 답 목록
   asset(path)    VFS 나 디자인 블록 경로의 blob 주소. 없으면 가상 루트 주소를 돌려주고 misses 에 file 로 기록.
       빌드 치환 결과 new URL(__mock.asset("<VFS 경로>")) 와 맞물림
   fileText(path) 글 VFS 내용(검사용)
   designCopies() 디자인 블록이 된 CSS 를 또 부른 link 가운데 지금 적용되는 것(검사용). [{sheet, blocks:[경로, ...]}]
   boot()         부트. 두 번째 호출은 무시

   ==== 조회 순서(fetch, XHR) ====
   1 VFS 정확 일치(GET, HEAD)  2 응답 표(정확 일치, 없으면 같은 method 와 경로의 가장 가까운 녹화)
   3 페이지의 원래 글(GET, HEAD. 폴더 주소는 그 폴더의 index.html)
   4 그 밖: file: 이면 원래 함수로 넘김(nativeMisses), http(s): 이면 missStatus 로 답함(misses)
   origin 이 적힌 경로는 그 origin 의 요청에만 답함. 상대 주소와 file: 은 pageOrigin 의 요청.

   ==== 판단 ====
   앱이 보는 차이와 할 일은 limits.md 2~4절
   - CSS 속성 대입(style.backgroundImage 등): 접근자가 원형에 있는 브라우저만 직접 감쌈. Chromium 은
     style 속성 변경을 MutationObserver 가 스타일 계산 전에 고침(stats.lateFixes)
   - 글로 넣는 HTML(innerHTML, document.write 등): 그림은 붙기 전에도 요청되므로 쓰기 전에 주소를 바꿈
   - 그 밖에 파서가 만든 요소: 부트 쓰기 전에 켠 MutationObserver 가 고침
*/
(function (root, mod) {
  'use strict';

  // 런타임 블록 형식의 판. 스킬 판과 따로 셈
  var VERSION = '1.0.0';
  var LT = String.fromCharCode(60);
  var LT_RE = new RegExp(LT, 'g');
  var E0 = '\uE000';
  var E1 = '\uE001';
  var E2 = '\uE002';
  var VBASE = 'http://v/';
  var PAGE_PARAM = '__mp';
  var CARRY = PAGE_PARAM + ':session';
  var REREADS = 5;
  var REAL_CLOCK = PAGE_PARAM + ':clock';
  var SKIP_URL = /^\s*(#|blob:|data:|javascript:|mailto:|tel:|about:)/i;
  var PASS_REQ = /^\s*(blob:|data:|about:)/i;
  var MIME = {
    js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', css: 'text/css',
    html: 'text/html', htm: 'text/html', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', xml: 'application/xml',
    svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', ico: 'image/x-icon', avif: 'image/avif', pdf: 'application/pdf',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
    mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', wasm: 'application/wasm'
  };
  var URL_ATTRS = {
    img: ['src', 'srcset'], iframe: ['src', 'srcdoc'], source: ['src', 'srcset'], video: ['src', 'poster'],
    audio: ['src'], link: ['href'], a: ['href'], object: ['data'], embed: ['src'], track: ['src']
  };
  var SVG_HREF = { image: 1, use: 1, feImage: 1, feimage: 1 }; // 글로 넣는 HTML 의 태그 이름은 소문자로 봄
  var XHTML = 'http://www.w3.org/1999/xhtml';
  var SVG = 'http://www.w3.org/2000/svg';
  var XLINK = 'http://www.w3.org/1999/xlink';
  var URL_PROPS = [
    ['HTMLImageElement', 'src'], ['HTMLImageElement', 'srcset'], ['HTMLIFrameElement', 'src'],
    ['HTMLIFrameElement', 'srcdoc'],
    ['HTMLSourceElement', 'src'], ['HTMLSourceElement', 'srcset'], ['HTMLMediaElement', 'src'],
    ['HTMLVideoElement', 'poster'], ['HTMLLinkElement', 'href'], ['HTMLAnchorElement', 'href'],
    ['HTMLObjectElement', 'data'], ['HTMLEmbedElement', 'src'], ['HTMLTrackElement', 'src']
  ];
  // 원래 글을 돌려줄 수 있는 속성
  var REF_ATTRS = { src: 1, href: 1, srcset: 1, srcdoc: 1, poster: 1, data: 1, style: 1, 'xlink:href': 1 };
  var CSS_PROPS = ['background', 'backgroundImage', 'borderImage', 'borderImageSource', 'listStyle',
    'listStyleImage', 'content', 'cursor', 'mask', 'maskImage', 'webkitMaskImage'];
  var PH_ATTRS = ['src', 'href', 'srcset', 'poster', 'data'];
  var PH_SEL = '[data-mock-src],[data-mock-res-src],[data-mock-res-href],[data-mock-res-srcset],' +
    '[data-mock-res-poster],[data-mock-res-data]';
  var FIX_SEL = '[src],[*|href],[srcset],[srcdoc],[poster],[data],[style],style,' + PH_SEL;
  var OBSERVED_ATTRS = ['src', 'href', 'srcset', 'srcdoc', 'poster', 'data', 'style'];
  // 녹화를 다 쓴 조회의 되풀이(긴 폴링)를 늦춤: 앞 답 뒤 QUICK_MS 안에 이어진 재호출이 QUICK_MAX 번째면 그때부터 SLOW_MS
  var QUICK_MS = 900;
  var QUICK_MAX = 3;
  var SLOW_MS = 1000;
  var XHR_PROPS = ['readyState', 'status', 'statusText', 'responseText', 'response', 'responseURL', 'responseXML'];

  // ---------- 순수 함수 ----------

  function hasOwn(o, k) { return o !== null && o !== undefined && Object.prototype.hasOwnProperty.call(o, k); }
  function upper(m) { return String(m || 'GET').toUpperCase(); }
  function safeDecode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
  function encPath(p) { return encodeURIComponent(String(p)).replace(/%2F/g, '/'); }
  function tryUrl(s, base) { try { return base === undefined ? new URL(s) : new URL(s, base); } catch (e) { return null; } }
  function extOf(p) {
    var s = String(p).split(/[?#]/)[0];
    var i = s.lastIndexOf('.');
    return i < 0 || s.lastIndexOf('/') > i ? '' : s.slice(i + 1).toLowerCase();
  }
  function mimeOf(p) { return MIME[extOf(p)] || 'application/octet-stream'; }
  function baseName(p) { return safeDecode(String(p).split(/[?#]/)[0].split('/').pop()); }

  // 블록 이스케이프. 되돌릴 수 있고, 결과 안에 < 가 없음
  function escapeText(s) {
    return String(s).replace(/\uE000/g, E0 + E1).replace(LT_RE, E0 + E2);
  }
  function unescapeText(s) {
    return String(s).replace(/\uE000([\uE001\uE002])/g, function (m, c) { return c === E1 ? E0 : LT; });
  }

  function queryParts(q) { return String(q || '').replace(/^\?/, '').split('&'); }
  function splitQuery(q) { return queryParts(q).filter(Boolean); }
  function notPageParam(kv) { return kv.indexOf(PAGE_PARAM + '=') !== 0 && kv !== PAGE_PARAM; }
  // har-to-mock 과 같은 정렬(키=값 글 전체를 코드 단위 순서로)
  function sortQuery(q) { return splitQuery(q).sort().join('&'); }
  function keyOf(method, path, query) { return upper(method) + ' ' + path + (query ? '?' + query : ''); }

  function queryMap(q) {
    var m = Object.create(null);
    splitQuery(q).forEach(function (kv) {
      var i = kv.indexOf('=');
      var k = safeDecode((i < 0 ? kv : kv.slice(0, i)).replace(/\+/g, ' '));
      if (!(k in m)) m[k] = i < 0 ? '' : safeDecode(kv.slice(i + 1).replace(/\+/g, ' '));
    });
    return m;
  }
  var NUM_RE = /^-?\d+(\.\d+)?$/;
  var DATE_RE = /^\d{4}-\d{2}-\d{2}/;
  // 값 거리. 숫자는 차, 날짜는 날 수 차. 비교할 수 없으면 null
  function valueDistance(a, b) {
    if (a === b) return 0;
    if (NUM_RE.test(a) && NUM_RE.test(b)) return Math.abs(Number(a) - Number(b));
    if (DATE_RE.test(a) && DATE_RE.test(b)) {
      var d = Math.abs(Date.parse(a) - Date.parse(b));
      return isFinite(d) ? d / 86400000 : null;
    }
    return null;
  }
  // [다른 키 수, 비교 못 하는 다른 값 수, 숫자와 날짜 거리 합]
  function queryDistance(asked, rec) {
    var a = queryMap(asked);
    var b = queryMap(rec);
    var d = [0, 0, 0];
    Object.keys(a).forEach(function (k) { if (!(k in b)) d[0]++; });
    Object.keys(b).forEach(function (k) {
      if (!(k in a)) { d[0]++; return; }
      var v = valueDistance(a[k], b[k]);
      if (v === null) d[1]++; else d[2] += v;
    });
    return d;
  }
  function lessDistance(x, y) {
    for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i];
    return false;
  }
  // 같은 method, 경로의 녹화 가운데 query 가 가장 가까운 것
  function pickNearest(routes, method, path, query) {
    var m = upper(method);
    var best = null;
    var bestD = null;
    for (var i = 0; i < routes.length; i++) {
      var r = routes[i];
      if (upper(r.method) !== m || r.path !== path) continue;
      var d = queryDistance(query, r.query);
      if (!best || lessDistance(d, bestD)) { best = r; bestD = d; }
    }
    return best;
  }

  // 폴더에서 대상까지의 상대 글. 그 폴더 자신은 ./(빈 글이면 지금 페이지가 됨). host 가 다르면 null
  function relFromDir(abs, dir) {
    var d = tryUrl(dir);
    if (!d || d.protocol !== abs.protocol || d.host !== abs.host) return null;
    var ds = d.pathname.split('/').slice(1, -1);
    var ts = abs.pathname.split('/').slice(1);
    var k = 0;
    while (k < ds.length && k < ts.length - 1 && ds[k] === ts[k]) k++;
    var up = '';
    for (var i = k; i < ds.length; i++) up += '../';
    return (up + ts.slice(k).join('/') || './') + tailOf(abs);
  }
  function stripHash(u) { return String(u).split('#')[0]; }
  function stripQuery(u) { return stripHash(u).split('?')[0]; }
  // query 와 조각. URL 의 hash 는 끝의 빈 # 을 버림
  function tailOf(u) { return u.href.slice(stripQuery(u).length); }
  function hasPageParam(search) { return !splitQuery(search).every(notPageParam); }
  // 단일 파일 자신의 주소(머리 주석)
  function ownPage(abs, ctx) {
    if (hasPageParam(abs.search)) return appendedPage(abs, ctx.pages);
    return ctx.page === ctx.entry ? null : { s: encPath(ctx.page) + tailOf(abs), root: true };
  }
  // 앱이 페이지 링크 뒤에 붙인 글. ?id=&__mp=a.html5 를 a.html?id=5 로 풂. 붙인 글이 없으면 null.
  // 폴더 링크(sub/)는 sub/index.html 이 되어 있으므로, 붙인 파일 이름은 그 폴더에 이음
  function appendedPage(abs, pages) {
    var m = /^\?(|.*?&)__mp=(.*)/.exec(tailOf(abs));
    if (!m || pageFromLocation(abs.search, { pages: pages })) return null;
    var name = Object.keys(pages || {}).map(function (p) { return encPath(p).replace(/'/g, '%27'); })
      .filter(function (p) { return m[2].indexOf(p) === 0; }).sort().pop();
    if (!name) return null;
    var text = m[2].slice(name.length);
    // index.html? 링크도 같은 꼴이 되므로, = 가 있으면 값(user.name=kim)으로 봄
    if (!m[1] && /(^|\/)index\.html$/.test(name) && /^[^?#&=]*[.\/][^?#=]*(?:[?#]|$)/.test(text)) return { s: name.slice(0, -10) + text, root: true };
    return { s: name + '?' + (m[1] ? m[1].slice(0, -1) + text : text.replace(/^\?/, '')), root: true };
  }
  // 페이지 링크와, 앱이 location.pathname 으로 만든 단일 파일 자신의 주소를 절대 주소로. 그 밖은 그대로
  function absoluteSelf(s, ctx) {
    var self = ctx.self ? tryUrl(ctx.self) : null;
    if (ctx.framed && /^srcdoc(?=[?#]|$)/.test(s)) return ctx.self + s.slice(6); // srcdoc 틀 안의 location.pathname
    return self && (isBuiltPageLink(s) || s.split(/[?#]/)[0] === self.pathname) ? tryUrl(s, ctx.self).href : s;
  }
  // 절대 주소를 가상 루트 기준(root) 또는 페이지 기준 상대 글로. {s, root, alt} 또는 null.
  // 같은 host 의 file: 은 머리 주석의 후보 1 과 후보 2(alt)
  function absToRelative(s, ctx) {
    if (ctx.vroot && s.indexOf(ctx.vroot) === 0) return { s: s.slice(ctx.vroot.length), root: true };
    var abs = tryUrl(s);
    if (!abs) return null;
    if (ctx.vroot && abs.href.indexOf(ctx.vroot) === 0) return { s: abs.href.slice(ctx.vroot.length), root: true };
    return stripQuery(abs.href) === ctx.self ? ownPage(abs, ctx) : fileRelative(abs, ctx);
  }
  function fileRelative(abs, ctx) {
    if (!ctx.dir || (abs.protocol !== 'file:' && !ctx.framed)) return null;
    var rel = relFromDir(abs, ctx.dir);
    if (rel === null) return null;
    return { s: rel, root: false, alt: abs.pathname.replace(/^\/[A-Za-z]:(?=\/)/, '') + tailOf(abs) };
  }
  function parseVirtual(s, base) {
    var u = tryUrl(s, base);
    if (!u || u.origin !== 'http://v') return null;
    var raw = u.pathname.slice(1);
    return { path: safeDecode(raw), rawPath: raw, query: u.search.slice(1), hash: u.href.slice(stripHash(u).length) };
  }
  // 주소를 가상 경로로. ctx: {vroot, page, base, entry, pages, dir, self, framed}. 가상이 아니면 null. 다른 후보가 있으면 alt 에 둠
  function normalizeVirtual(ref, ctx) {
    var s = absoluteSelf(String(ref), ctx);
    var base = VBASE + encPath(ctx.base === undefined ? ctx.page || '' : ctx.base);
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) return parseVirtual(s, base);
    var rel = absToRelative(s, ctx);
    if (!rel) return null;
    return withAlt(parseVirtual(rel.s, rel.root ? VBASE : base), rel.alt ? parseVirtual(rel.alt, VBASE) : null);
  }
  // 후보 1(v)과 후보 2(a). 드라이브 맨 위(a 의 경로가 빈 글)는 앱이 / 로 적은 것으로 보고 앞에 둠.
  // 단일 파일이 얕은 폴더에 있으면 / 와 ../ 가 같은 주소가 됨
  function withAlt(v, a) {
    if (!v || !a || a.path === v.path) return v;
    if (a.path === '') { a.alt = v; return a; }
    v.alt = a;
    return v;
  }

  // 끝의 & 는 남김(앱이 그 뒤에 글을 붙임)
  function stripPageParam(search) { return queryParts(search).filter(notPageParam).join('&'); }
  function pageFromLocation(search, config) {
    var want = new URLSearchParams(String(search || '')).get(PAGE_PARAM);
    return want !== null && hasOwn(config.pages, want) ? want : config.entry;
  }
  // 같은 파일을 다시 여는 query 상대 주소
  function pageLink(page, query, hash) {
    var q = stripPageParam(query);
    return '?' + (q ? q + '&' : '') + PAGE_PARAM + '=' + encPath(page) + (hash || '');
  }
  function virtualPageUrl(vroot, page, search, hash) {
    var q = stripPageParam(search);
    return vroot + encPath(page) + (q ? '?' + q : '') + (hash || '');
  }
  function isBuiltPageLink(s) {
    return s.charAt(0) === '?' && hasPageParam(s);
  }

  function originOf(s) { var u = s ? tryUrl(s) : null; return u ? u.origin : null; }
  function routeId(method, origin, path, query) { return keyOf(method, (origin || '') + path, query); }
  // 응답 표의 경로와 색인. origin 은 녹화한 origin 이 둘 이상일 때만 있음. 검사 도구의 원본 서버도 함께 씀
  function routeTable(mock) {
    var t = { routes: [], index: Object.create(null), pageOrigin: originOf(mock && mock.pageOrigin) };
    ((mock && mock.routes) || []).forEach(function (r) {
      var c = { method: upper(r.method), origin: originOf(r.origin), path: canonPath(r.path), query: sortQuery(r.query), seq: r.seq || [] };
      c.id = routeId(c.method, c.origin, c.path, c.query);
      t.routes.push(c);
      if (!t.index[c.id]) t.index[c.id] = c;
    });
    return t;
  }
  // 답할 경로 {route, near}. 요청의 origin 을 모르면(null) 가리지 않음
  function lookupRoute(t, method, path, query, origin) {
    var p = canonPath(path);
    var q = sortQuery(query);
    var r = t.index[routeId(method, origin, p, q)] || t.index[routeId(method, null, p, q)];
    if (r) return { route: r, near: false };
    r = pickNearest(t.routes.filter(function (x) { return !x.origin || !origin || x.origin === origin; }), method, p, q);
    return r ? { route: r, near: true, asked: keyOf(method, p, q) } : null;
  }

  function apiPrefixesOf(mock) {
    var out = [];
    function add(p) { if (p && p !== '/' && out.indexOf(p) < 0) out.push(p); }
    ((mock && mock.apiPrefixes) || []).forEach(function (p) { add(String(p).replace(/\/+$/, '')); });
    ((mock && mock.routes) || []).forEach(function (r) {
      var seg = String(r.path || '').split('/')[1];
      if (seg) add('/' + seg);
    });
    return out;
  }
  function classifyMiss(path, prefixes) {
    var p = String(path || '');
    for (var i = 0; i < prefixes.length; i++) {
      var x = String(prefixes[i]).replace(/\/+$/, '');
      if (x && (p === x || p.indexOf(x + '/') === 0)) return 'api';
    }
    return 'file';
  }

  // 시작 시각에서 흐르는 Date. 인자 있는 생성과 정적 함수는 원래대로
  function makeClock(NativeDate, startMs, nowFn) {
    var realNow = nowFn || function () { return NativeDate.now(); };
    var offset = startMs - realNow();
    function now() { return realNow() + offset; }
    function MockDate() {
      if (!new.target) return new NativeDate(now()).toString();
      var a = Array.from(arguments);
      return Reflect.construct(NativeDate, a.length ? a : [now()], new.target);
    }
    MockDate.prototype = NativeDate.prototype;
    MockDate.now = now;
    MockDate.parse = NativeDate.parse;
    MockDate.UTC = NativeDate.UTC;
    return MockDate;
  }
  function isNative(f) {
    try { return /\{\s*\[native code\]\s*\}/.test(Function.prototype.toString.call(f)); } catch (e) { return false; }
  }

  // CSS 토큰. 큰 data URI 에서 스택이 넘치지 않게 글자 묶음을 한 번에 읽음
  var CSS_TOKEN_RE = new RegExp([
    /\/\*[\s\S]*?(?:\*\/|$)/, // 주석
    /\\[\s\S]/, // 문자열 밖의 역슬래시 글자(.a\'b)
    /"[^"\\\n]*(?:\\[\s\S][^"\\\n]*)*"?/,
    /'[^'\\\n]*(?:\\[\s\S][^'\\\n]*)*'?/,
    /url\(\s*"([^"\\\n]*(?:\\[\s\S][^"\\\n]*)*)"\s*\)/,
    /url\(\s*'([^'\\\n]*(?:\\[\s\S][^'\\\n]*)*)'\s*\)/,
    /url\(\s*([^"'()\\\s]*(?:\\(?:[0-9a-f]{1,6}\s?|[\s\S])[^"'()\\\s]*)*)\s*\)/,
    /url\([^)\\]*(?:\\[\s\S][^)\\]*)*\)?/ // 브라우저가 버리는 틀린 url()
  ].map(function (r) { return r.source; }).join('|'), 'gi');
  function cssUnescape(s) {
    return s.replace(/\\(?:([0-9a-f]{1,6})\s?|\r?\n|([\s\S]))/gi, function (m, hex, c) {
      var n = parseInt(hex, 16);
      return hex ? String.fromCodePoint(n > 0 && n < 0xD800 || n > 0xDFFF && n < 0x110000 ? n : 0xFFFD) : c || '';
    });
  }
  // 토큰 사이의 글을 차례로 주면, 거기까지 열린 괄호 가운데 맨 안쪽이 image-set( 인지 돌려줌.
  // @ 부터 { 나 ; 까지(@supports 의 조건 등)는 묻기만 하고 파일을 부르지 않으므로 아님
  function imageSetScanner() {
    var open = [];
    var asks = false;
    return function (gap) {
      gap.replace(/([\w-]{0,20})\(|[);{}@]/g, function (m, name) {
        if (m === ')') open.pop();
        else if (name === undefined) { open = []; asks = m === '@'; }
        else open.push(/^(-webkit-)?image-set$/i.test(name));
      });
      return !asks && !!open[open.length - 1];
    };
  }
  // CSS 글의 토큰마다 fn(글, 주소, 자리). 주소는 url() 과 image-set 바로 안의 따옴표 글에만 있고 역슬래시를 푼 값. fn 이 null 이면 그대로
  function mapCssTokens(text, fn) {
    var s = String(text);
    var inSet = /image-set\(/i.test(s) ? imageSetScanner() : null;
    var pos = 0;
    return s.replace(CSS_TOKEN_RE, function (m, dq, sq, bare, at) {
      var set = inSet && inSet(s.slice(pos, at)) ? /^(["'])([\s\S]*)\1$/.exec(m) : null;
      pos = at + m.length;
      var ref = [dq, sq, bare, set ? set[2] : undefined].find(function (v) { return v !== undefined; });
      var n = fn(m, ref === undefined ? ref : cssUnescape(ref), at);
      return n === null || n === undefined ? m : n;
    });
  }
  // CSS 글 안 url() 과 image-set 의 따옴표 주소를 fn 결과로(url() 로 적음). fn 이 null 이면 그대로. 주석과 문자열 안은 건너뜀
  function mapCssUrls(text, fn) {
    return mapCssTokens(text, function (m, ref) {
      var n = ref === undefined ? null : fn(ref);
      if (n === null || n === undefined) return null;
      var q = /^(?:url\(\s*)?(['"]?)/i.exec(m)[1];
      if (/['()\s]/.test(n)) q = '"';
      return 'url(' + q + String(n).replace(/["\\\n]/g, encodeURIComponent) + q + ')';
    });
  }
  // s 의 i 부터 후보 하나. {url, desc, next}
  function srcsetCandidate(s, i) {
    var j = i;
    while (j < s.length && !/\s/.test(s.charAt(j))) j++;
    var url = s.slice(i, j);
    if (/,$/.test(url)) return { url: url.replace(/,+$/, ''), desc: '', next: j };
    var k = s.indexOf(',', j);
    if (k < 0) k = s.length;
    return { url: url, desc: s.slice(j, k).trim(), next: k };
  }
  // srcset 후보마다 주소를 fn 결과로. 주소 안 쉼표는 주소의 일부(명세 규칙). data: 항목은 그대로
  function mapSrcset(value, fn) {
    var s = String(value);
    var out = [];
    var i = 0;
    while (i < s.length) {
      while (i < s.length && /[\s,]/.test(s.charAt(i))) i++;
      if (i >= s.length) break;
      var c = srcsetCandidate(s, i);
      out.push((/^data:/i.test(c.url) ? c.url : fn(c.url)) + (c.desc ? ' ' + c.desc : ''));
      i = c.next;
    }
    return out.join(', ');
  }

  // ---------- 상태 ----------

  function captureNatives(win) {
    var n = {};
    var E = win.Element && win.Element.prototype;
    if (E) { n.setAttribute = E.setAttribute; n.getAttribute = E.getAttribute; n.removeAttribute = E.removeAttribute; n.html = Object.getOwnPropertyDescriptor(E, 'innerHTML'); }
    var S = win.HTMLScriptElement && win.HTMLScriptElement.prototype;
    if (S) n.scriptSrc = Object.getOwnPropertyDescriptor(S, 'src');
    return n;
  }
  function createState(win, config, files, href) {
    var fileUrl = stripQuery(href);
    var dir = fileUrl.slice(0, fileUrl.lastIndexOf('/') + 1);
    var mock = config.mock || {};
    var st = {
      win: win, cfg: config, files: files || Object.create(null), tpls: Object.create(null), design: Object.create(null), blobs: Object.create(null),
      fileUrl: fileUrl, home: fileUrl, dir: dir, vroot: dir + '.mock-vroot/', pagePath: config.entry,
      blobPaths: Object.create(null), refs: new win.WeakMap(), docs: new win.WeakMap(), filled: new win.WeakMap(),
      table: routeTable(mock), seqCount: Object.create(null), recalls: Object.create(null),
      prefixes: apiPrefixesOf(mock), missStatus: mock.missStatus || 404,
      misses: [], nativeMisses: [], nearest: [], missSeen: Object.create(null),
      stats: { apiHits: 0, nearestHits: 0, vfsHits: 0, seqWraps: 0, nativeMisses: 0, lateFixes: 0, bfcacheRestores: 0 },
      NativeDate: win.Date, native: captureNatives(win), clock: { start: null, installed: false, reason: 'not-installed' }
    };
    st.t0 = st.NativeDate.now();
    return st;
  }
  function canonPath(p) { var u = tryUrl(String(p || '/'), VBASE); return u ? u.pathname : String(p); }
  function ctxOf(st, base) {
    return { vroot: st.vroot, page: base === undefined ? st.pagePath : base, base: base === undefined ? st.base : base, entry: st.cfg.entry, pages: st.cfg.pages, dir: st.dir, self: st.fileUrl, framed: isFramed(st) };
  }
  // 다른 페이지의 srcdoc 안인지(머리 주석)
  function isFramed(st) { return st.home !== st.fileUrl; }
  function pageUrl(st) { return virtualPageUrl(st.vroot, st.pagePath, st.win.location.search, st.win.location.hash); }
  // 상대 주소의 기준 경로. 페이지에 base 요소가 있었으면 그 경로
  function baseUrl(st) { return st.vroot + encPath(st.base === undefined ? st.pagePath : st.base); }
  // 페이지 경로. 폴더 주소(/, sub/)는 그 폴더의 index.html. 페이지가 아니면 null
  function pageOf(st, v) {
    var p = v.path.replace(/(^|\/)$/, '$1index.html');
    return hasOwn(st.cfg.pages, p) ? p : null;
  }
  function virtualAbs(st, v) { return st.vroot + v.rawPath + (v.query ? '?' + v.query : ''); }
  // 가상 경로가 VFS, 페이지 표, 응답 표 가운데 하나에 있는지
  function knownVirtual(st, v, method) {
    return hasAsset(st, v.path) || pageOf(st, v) !== null || !!lookupRoute(st.table, method, '/' + v.rawPath, v.query, st.table.pageOrigin);
  }
  // 주소를 가상 경로로. 아는 후보를 고르고, 둘 다 모르면 후보 1
  function toVirtual(st, ref, method, base) {
    var v = normalizeVirtual(ref, ctxOf(st, base));
    if (!v || !v.alt || knownVirtual(st, v, method)) return v;
    return knownVirtual(st, v.alt, method) ? v.alt : v;
  }

  function record(st, list, kind, method, url, extra) {
    var m = { kind: kind, method: method, url: String(url), page: st.pagePath, t: st.NativeDate.now() - st.t0 };
    if (extra) Object.keys(extra).forEach(function (k) { m[k] = extra[k]; });
    list.push(m);
  }
  // 같은 kind, method, url 은 한 번만 기록
  function recordOnce(st, kind, method, url) {
    var k = kind + ' ' + method + ' ' + url;
    if (st.missSeen[k]) return;
    st.missSeen[k] = 1;
    record(st, st.misses, kind, method, url);
  }
  function recordFileMiss(st, url, method) { recordOnce(st, 'file', method || 'GET', url); }

  // ---------- 내장 파일 ----------

  function hasFile(st, p) { return hasOwn(st.files, p); }
  function hasAsset(st, p) { return hasFile(st, p) || hasOwn(st.design, p); }
  function readFile(st, p) {
    if (!hasFile(st, p)) return null;
    var f = st.files[p];
    if (typeof f.getAttribute === 'function') return { enc: f.getAttribute('data-enc') || 'text', charset: f.getAttribute('data-charset'), text: f.textContent };
    return f;
  }
  function b64bytes(win, t) {
    var bin = win.atob(String(t).replace(/\s+/g, ''));
    var u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  // 글은 문자열, 바이너리는 Uint8Array. 없으면 null
  function fileBody(st, p) {
    var f = readFile(st, p);
    if (!f) return null;
    return f.enc === 'base64' ? b64bytes(st.win, f.text) : unescapeText(f.text);
  }
  // 앱이 읽는 페이지의 원래 글. 페이지 틀에서 빌드가 바꾼 태그를 되돌림
  function pageSource(st, p) {
    var t = unescapeText(st.tpls[p].textContent);
    var at = 0;
    return ((st.cfg.pageEdits || {})[p] || []).map(function (e) {
      var head = t.slice(at, e[0]);
      at = e[0] + e[1];
      return head + e[2];
    }).join('') + t.slice(at);
  }
  function blobUrl(st, body, type) { return st.win.URL.createObjectURL(new st.win.Blob([body], { type: type })); }
  function cssImportsOf(st, p) { return (st.cfg.cssImports || {})[p] || []; }
  // 디자인 블록이 된 CSS 의 글. 자료 블록과 @import 로 가져온 블록은 꺼져 있을 수 있어 앞에서 함께 부름
  function designText(st, p) {
    var urls = [blobUrl(st, st.design[p].assets.textContent, 'text/css;charset=utf-8')]
      .concat(cssImportsOf(st, p).map(function (n) { return asset(st, n); }));
    return urls.map(function (u) { return '@import "' + u + '";\n'; }).join('') + st.design[p].css.textContent;
  }
  // blob 에 넣을 내용. CSS 는 안의 주소를 바꾸고, JS 는 오류에 보일 이름을 붙임
  function blobBody(st, p) {
    var ext = extOf(p);
    var body = hasFile(st, p) ? fileBody(st, p) : designText(st, p);
    if (typeof body !== 'string') return body;
    if (ext === 'css') return mapCss(st, body, p);
    return ext === 'js' || ext === 'mjs' ? body + '\n//# sourceURL=' + p : body;
  }
  function asset(st, p) {
    p = String(p);
    if (st.blobs[p]) return st.blobs[p];
    if (!hasAsset(st, p)) {
      var miss = st.vroot + encPath(p);
      recordFileMiss(st, miss);
      return miss;
    }
    if (extOf(p) === 'css') st.blobs[p] = 'data:text/css,'; // 서로 부르는 @import 가 끝없이 돌지 않게 함
    var charset = hasFile(st, p) ? readFile(st, p).charset : 'utf-8';
    st.blobs[p] = blobUrl(st, blobBody(st, p), mimeOf(p) + (charset ? ';charset=' + charset : ''));
    st.blobPaths[st.blobs[p]] = p;
    st.stats.vfsHits++;
    return st.blobs[p];
  }
  function assetWithHash(st, p) {
    var file = stripHash(p);
    return asset(st, file) + p.slice(file.length);
  }

  // ---------- 요소 주소 바꾸기 ----------

  // 요소 주소 하나. 페이지는 query 상대 주소, VFS 는 blob, 없는 가상 경로는 가상 루트 주소(기록)
  function mapUrl(st, tag, raw, base) {
    var s = String(raw);
    if (!s || SKIP_URL.test(s)) return raw;
    var v = toVirtual(st, s, 'GET', base);
    if (!v) return raw;
    var page = tag === 'a' || tag === 'iframe' ? pageOf(st, v) : null;
    if (page !== null) return pageLink(page, v.query, v.hash);
    if (hasAsset(st, v.path)) return asset(st, v.path) + v.hash;
    return st.quiet ? raw : missedUrl(st, tag, v);
  }
  function missedUrl(st, tag, v) {
    var abs = virtualAbs(st, v) + v.hash;
    if (tag !== 'a') recordFileMiss(st, abs);
    return withBraces(st, abs);
  }
  // 없는 주소의 틀 자리({n}, {{이름}})는 글 그대로 둠. 앱이 innerHTML 로 읽어 채움
  function withBraces(st, abs) {
    var text = st.vroot + abs.slice(st.vroot.length).replace(/(?:%7B)+[^\/]*?(?:%7D)+/gi, safeDecode);
    var u = text === abs ? null : tryUrl(text);
    return u && u.href === abs ? text : abs;
  }
  // 틀 자리({{주소}})에 앱이 https:, data:, / 로 시작하는 주소를 채웠으면 앞에 붙인 가상 폴더를 뗌
  function filledRef(st, s) {
    var dir = baseUrl(st).replace(/[^\/]*$/, '');
    var rest = s.indexOf(dir) === 0 ? s.slice(dir.length) : '';
    return /^(\/|[a-z][a-z0-9+.-]*:)/i.test(rest) ? rest : s;
  }
  // @import 뒤의 따옴표 글도 주소임(@import "a.css")
  function mapImports(st, text, base) {
    return mapCssTokens(text, function (m, ref, at) {
      var q = /^(["'])([\s\S]*)\1$/.exec(m);
      if (!q || !/@import\s*$/i.test(text.slice(Math.max(0, at - 40), at))) return null;
      var raw = cssUnescape(q[2]);
      var n = mapUrl(st, 'css', raw, base);
      return n === raw ? null : '"' + n + '"';
    });
  }
  function mapCss(st, text, base) {
    var t = String(text);
    if (/@import/i.test(t)) t = mapImports(st, t, base);
    if (!/url\(|image-set\(/i.test(t)) return t;
    return mapCssUrls(t, function (ref) {
      var n = mapUrl(st, 'css', ref, base);
      return n === ref ? null : n;
    });
  }
  function mapAttr(st, tag, attr, value) {
    if (value === null || value === undefined) return value;
    if (attr === 'srcset') return mapSrcset(String(value), function (u) { return mapUrl(st, tag, u); });
    if (attr === 'srcdoc') return mapWritten(st, String(value), true);
    if (attr === 'style') return mapCss(st, value);
    return mapUrl(st, tag, value);
  }
  function isUrlAttr(tag, name) { return hasOwn(URL_ATTRS, tag) && URL_ATTRS[tag].indexOf(name) >= 0; }

  // 바꾼 속성의 원래 글 raw 를 적어 둠. 페이지 링크는 적지 않음(바꾼 글 그대로 읽힘)
  function remember(st, el, attr, raw, val) {
    if (String(raw) === String(val) || isBuiltPageLink(String(val))) return;
    var all = st.refs.get(el);
    if (!all) st.refs.set(el, all = {});
    all[attr] = { raw: String(raw), val: String(val) };
  }
  function placeholderValue(st, attr, p) {
    return attr === 'srcset' ? mapSrcset(p, function (x) { return assetWithHash(st, x); }) : assetWithHash(st, p);
  }
  // 빌드가 남긴 자리표나 mapWritten 이 남긴 원래 글. 앱이 그 뒤에 속성을 바꿨으면 null
  function builtRef(st, el, attr, cur) {
    var g = st.native.getAttribute;
    var p = attr === 'src' ? g.call(el, 'data-mock-src') : null;
    if (p === null) p = g.call(el, 'data-mock-res-' + attr);
    var raw = g.call(el, 'data-mock-raw-' + attr);
    if (p === null) return raw !== null && mapAttr(st, el.localName, attr, raw) === cur ? raw : null;
    if (placeholderValue(st, attr, p) !== cur) return null;
    return raw === null ? p : raw;
  }
  // 바꾼 주소 하나를 페이지 기준 상대 글로. 바꾼 주소가 아니면 그대로
  function unmapUrl(st, u) {
    var h = u.indexOf('#');
    var p = st.blobPaths[h < 0 ? u : u.slice(0, h)];
    var abs = p === undefined ? u : st.vroot + encPath(p) + (h < 0 ? '' : u.slice(h));
    return abs.indexOf(st.vroot) === 0 ? relFromDir(tryUrl(abs), baseUrl(st)) : u;
  }
  function unmapAttr(st, attr, cur) {
    return attr === 'srcset' ? mapSrcset(cur, function (u) { return unmapUrl(st, u); }) : unmapUrl(st, cur);
  }
  // 속성의 원래 글. 바꾸지 않은 속성이면 null. 복제나 innerHTML 로 생긴 요소는 바꾼 주소에서 되돌림
  function originalRef(st, el, attr) {
    var cur = st.native.getAttribute.call(el, attr);
    // 빌드가 base 의 href 를 떼고 남긴 원래 글
    if (cur === null) return el.localName === 'base' ? st.native.getAttribute.call(el, 'data-mock-raw-' + attr) : null;
    var r = (st.refs.get(el) || {})[attr];
    if (r && r.val === cur) return r.raw;
    var raw = builtRef(st, el, attr, cur);
    if (raw !== null) return raw;
    raw = unmapAttr(st, attr, cur);
    return raw === cur ? null : raw;
  }
  // 요소 속성(el.src 등)으로 읽는 값. 바꾸지 않은 속성이면 null
  function originalProp(st, el, attr) {
    var raw = originalRef(st, el, attr);
    if (raw === null || attr === 'srcset' || attr === 'srcdoc') return raw;
    var v = toVirtual(st, raw);
    return v ? virtualAbs(st, v) + v.hash : null;
  }

  function setScriptSrc(st, el, val) {
    assignScriptSrc(st, el, val);
    remember(st, el, 'src', val, st.native.getAttribute.call(el, 'src'));
  }
  function assignScriptSrc(st, el, val) {
    var d = st.native.scriptSrc;
    var s = String(val);
    var v = SKIP_URL.test(s) ? null : toVirtual(st, s);
    st.native.removeAttribute.call(el, 'data-mock-raw-src');
    if (v && hasFile(st, v.path)) {
      st.native.setAttribute.call(el, 'data-mock-src', v.path);
      d.set.call(el, asset(st, v.path));
      return;
    }
    st.native.removeAttribute.call(el, 'data-mock-src');
    if (!v) { d.set.call(el, val); return; }
    var abs = virtualAbs(st, v);
    recordFileMiss(st, abs);
    d.set.call(el, abs);
  }
  function fixAttr(st, el, tag, attr, late) {
    var raw = st.native.getAttribute.call(el, attr);
    if (raw === null) return;
    var val = mapAttr(st, tag, attr, raw);
    if (val === raw) return;
    st.native.setAttribute.call(el, attr, val);
    remember(st, el, attr, raw, val);
    if (late) st.stats.lateFixes++;
  }
  // blob 주소에서는 받는 파일의 이름을 알 수 없으므로 채움
  function nameDownload(st, el) {
    var p = st.blobPaths[stripHash(st.native.getAttribute.call(el, 'href'))];
    if (p && el.hasAttribute('download') && !el.getAttribute('download')) st.native.setAttribute.call(el, 'download', baseName(p));
  }
  function fixStyleText(st, el, late) {
    var t = el.textContent;
    if (!/url\(|image-set\(|@import/i.test(t)) return;
    var n = mapCss(st, t);
    if (n === t) return;
    el.textContent = n;
    if (late) st.stats.lateFixes++;
  }
  function fixScript(st, el) {
    var src = st.native.getAttribute.call(el, 'src');
    if (src === null || st.native.getAttribute.call(el, 'data-mock-src') !== null || SKIP_URL.test(src)) return;
    var v = toVirtual(st, src);
    // 이미 바꾼 값을 다시 쓰면 그 변경을 observer 가 또 받아 끝없이 돎
    if (v && (hasFile(st, v.path) || virtualAbs(st, v) !== src)) setScriptSrc(st, el, src);
  }
  // SVG image, use, feImage 의 href 와 xlink:href
  function fixSvg(st, el, late) {
    if (!SVG_HREF[el.localName]) return;
    fixAttr(st, el, 'svg', 'href', late);
    var raw = el.getAttributeNS(XLINK, 'href');
    if (raw === null) return;
    var val = mapUrl(st, 'svg', raw);
    if (val === raw) return;
    el.setAttributeNS(XLINK, 'xlink:href', val);
    if (late) st.stats.lateFixes++;
  }
  function fixElement(st, el, late) {
    // 빈 창과 iframe 의 요소는 이 창의 HTMLElement 가 아니므로 이름공간으로 가림
    var svg = el.namespaceURI === SVG;
    if (!svg && el.namespaceURI !== XHTML) return;
    fillOne(st, el);
    if (svg) { fixSvg(st, el, late); return; }
    var tag = el.localName;
    if (tag === 'script') { fixScript(st, el); return; }
    if (tag === 'style') fixStyleText(st, el, late);
    var attrs = (URL_ATTRS[tag] || []).concat('style');
    for (var i = 0; i < attrs.length; i++) fixAttr(st, el, tag, attrs[i], late);
    if (tag === 'a') nameDownload(st, el);
  }
  // node 와 그 하위. 글자 노드와 글은 그대로. skip(WeakSet) 에 든 요소는 건너뜀
  function fixTree(st, node, late, skip) {
    if (!node || (skip && skip.has(node))) return;
    if (node.nodeType === 1) fixElement(st, node, late);
    if (!node.querySelectorAll) return;
    var list = node.querySelectorAll(FIX_SEL);
    for (var i = 0; i < list.length; i++) if (!skip || !skip.has(list[i])) fixElement(st, list[i], late);
  }

  // ---------- fetch, XHR ----------

  var PASS = { type: 'pass' };
  function resolveRequest(st, method, url) {
    var s = String(url);
    var m = upper(method);
    if (PASS_REQ.test(s)) return PASS;
    var v = toVirtual(st, s, m) || ownVirtual(st, s);
    return v ? resolveVirtualReq(st, m, v) : resolveOtherReq(st, m, s);
  }
  // 앱이 읽는 a.href(?__mp=)와 location.href 를 그 페이지의 가상 경로로
  function ownVirtual(st, s) {
    var u = tryUrl(s, st.fileUrl);
    return u && isOwnUrl(st, u.href) ? parseVirtual(encPath(pageFromLocation(u.search, st.cfg)) + '?' + stripPageParam(u.search), VBASE) : null;
  }
  function resolveVirtualReq(st, m, v) {
    var url = virtualAbs(st, v);
    if ((m === 'GET' || m === 'HEAD') && hasFile(st, v.path)) return { type: 'vfs', path: v.path, url: url };
    var r = lookupRoute(st.table, m, '/' + v.rawPath, v.query, st.table.pageOrigin);
    if (r) return routeAnswer(r, url);
    var page = m === 'GET' || m === 'HEAD' ? pageOf(st, v) : null;
    if (page !== null && hasOwn(st.tpls, page)) return { type: 'vfs', path: page, url: url };
    return { type: 'native', url: url, kind: classifyMiss('/' + v.rawPath, st.prefixes) };
  }
  // 가상이 아닌 주소(다른 host 의 file:, http(s):). 단일 파일과 같은 origin 이면 페이지의 것으로 봄.
  function resolveOtherReq(st, m, s) {
    var u = tryUrl(s, st.fileUrl);
    if (!u || !/^(https?|file):$/.test(u.protocol)) return PASS;
    var hit = lookupRoute(st.table, m, u.pathname, u.search.slice(1), u.origin === tryUrl(st.fileUrl).origin ? st.table.pageOrigin : u.origin);
    if (hit) return routeAnswer(hit, u.href);
    var kind = classifyMiss(u.pathname, st.prefixes);
    return { type: u.protocol === 'file:' ? 'native' : 'miss', url: u.href, kind: kind };
  }
  function routeAnswer(hit, url) { return { type: 'route', route: hit.route, near: hit.near, asked: hit.asked, url: url }; }
  // 답 하나를 꺼냄(셈과 폴링 순서가 여기서 움직임). {status, headers, body}
  function takeAnswer(st, ans, method) {
    if (ans.type === 'vfs') {
      st.stats.vfsHits++;
      return { status: 200, statusText: 'OK', headers: { 'content-type': mimeOf(ans.path) }, body: hasFile(st, ans.path) ? fileBody(st, ans.path) : pageSource(st, ans.path) };
    }
    if (ans.type === 'route') return takeRoute(st, ans);
    if (ans.kind === 'file') recordFileMiss(st, ans.url, method);
    else record(st, st.misses, ans.kind, method, ans.url);
    return { status: st.missStatus, statusText: st.missStatus === 404 ? 'Not Found' : '', headers: {}, body: '' };
  }
  // 응답 머리의 값을 브라우저가 받는 글로. latin1 밖 글자는 UTF-8 바이트를 한 글자씩, 제어 글자는 빈칸
  function wireHeader(value) {
    var s = String(value).replace(/[\x00-\x08\x0a-\x1f\x7f]/g, ' ');
    if (!/[^\x00-\xff]/.test(s)) return s;
    return Array.prototype.map.call(new TextEncoder().encode(s), function (b) { return String.fromCharCode(b); }).join('');
  }
  // 녹화한 상태 글. 그 칸이 없는 옛 응답 표면 200 만 OK. 검사 도구의 원본 서버도 함께 씀
  function statusTextOf(e) { return e.statusText === undefined ? (e.status === undefined || e.status === 200 ? 'OK' : '') : wireHeader(e.statusText); }
  function wireHeaders(headers) {
    var out = {};
    Object.keys(headers || {}).forEach(function (h) { out[h] = wireHeader(headers[h]); });
    return out;
  }
  function takeRoute(st, ans) {
    var r = ans.route;
    var k = r.id;
    if (ans.near) { st.stats.nearestHits++; st.nearest.push({ asked: ans.asked, answered: k }); } else st.stats.apiHits++;
    var n = st.seqCount[k] || 0;
    st.seqCount[k] = n + 1;
    var over = n >= r.seq.length;
    if (over) st.stats.seqWraps++;
    var e = r.seq[Math.min(n, r.seq.length - 1)] || {};
    var body = e.enc === 'base64' ? b64bytes(st.win, e.body || '') : (e.body || '');
    return { status: e.status === undefined ? 200 : e.status, statusText: statusTextOf(e), headers: wireHeaders(e.headers), body: body, pace: paceOf(st, k, over) };
  }
  // 답의 때 {delay, calls}. 앞 답이 끝난 뒤의 첫 호출만 재호출로 셈. 함께 나간 병렬 호출은 세지 않음
  function paceOf(st, k, over) {
    var c = st.recalls[k] || (st.recalls[k] = { answeredAt: null, quick: 0 });
    if (c.answeredAt !== null) c.quick = over && st.NativeDate.now() - c.answeredAt < QUICK_MS ? c.quick + 1 : 0;
    c.answeredAt = null;
    return { delay: c.quick >= QUICK_MAX ? SLOW_MS : 0, calls: c };
  }
  // 답을 다음 작업(매크로태스크)에서 냄. 바로 내면 답을 받자마자 다시 부르는 앱이 화면과 클릭을 막음. 타이머를 돌려줌
  function answerLater(st, spec, fn) {
    return st.win.setTimeout(function () {
      if (spec.pace) spec.pace.calls.answeredAt = st.NativeDate.now();
      fn();
    }, spec.pace ? spec.pace.delay : 0);
  }
  function recordNative(st, ans, method) {
    st.stats.nativeMisses++;
    record(st, st.nativeMisses, ans.kind, method, ans.url);
  }
  function abortReason(win, signal) {
    return signal.reason === undefined ? new win.DOMException('The operation was aborted.', 'AbortError') : signal.reason;
  }
  function signalOf(req, init) { return init && init.signal !== undefined ? init.signal : req && req.signal; }
  // 표의 답을 fetch 처럼 냄. 기다리는 동안 signal 이 abort 되면 그 사유로 거절
  function answerFetch(st, ans, method, signal) {
    var win = st.win;
    return new win.Promise(function (resolve, reject) {
      if (signal && signal.aborted) { reject(abortReason(win, signal)); return; }
      var spec = takeAnswer(st, ans, method);
      var timer = answerLater(st, spec, function () {
        if (signal) signal.removeEventListener('abort', stop);
        if (spec.status === 0) reject(new TypeError('Failed to fetch'));
        else resolve(makeResponse(win, spec, ans.url));
      });
      function stop() { win.clearTimeout(timer); reject(abortReason(win, signal)); }
      if (signal) signal.addEventListener('abort', stop);
    });
  }
  function makeResponse(win, spec, url) {
    var s = spec.status;
    var nullBody = s === 101 || s === 204 || s === 205 || s === 304;
    var res = new win.Response(nullBody ? null : spec.body, { status: s < 200 || s > 599 ? 200 : s, statusText: spec.statusText, headers: spec.headers });
    return withUrl(win, res, stripHash(url));
  }
  // 만든 Response 의 url 은 빈 글이라 복제본에도 줌. 고정하면 Response 를 Proxy 로 감싸는 앱이 던짐
  function withUrl(win, res, url) {
    Object.defineProperty(res, 'url', { configurable: true, value: url });
    Object.defineProperty(res, 'clone', {
      configurable: true, writable: true,
      value: function () { return withUrl(win, win.Response.prototype.clone.call(res), url); }
    });
    return res;
  }
  function patchFetch(st) {
    var win = st.win;
    var nativeFetch = win.fetch;
    if (typeof nativeFetch !== 'function') return;
    win.fetch = function fetch(input, init) {
      var isReq = !!win.Request && input instanceof win.Request;
      var url = isReq ? input.url : String(input);
      var method = upper((init && init.method) || (isReq ? input.method : 'GET'));
      var ans = resolveRequest(st, method, url);
      if (ans.type === 'pass') return nativeFetch.call(win, input, init);
      if (ans.type === 'native') {
        recordNative(st, ans, method);
        return nativeFetch.call(win, ans.url, isReq ? { method: method } : init);
      }
      return answerFetch(st, ans, method, signalOf(isReq ? input : null, init));
    };
  }

  function bodyText(win, body) {
    if (typeof body === 'string') return body;
    return new win.TextDecoder().decode(body);
  }
  function xhrMeta(f, name) {
    var ready = f.state >= 2;
    var status = f.spec ? f.spec.status : 0;
    if (name === 'readyState') return f.state;
    if (name === 'status') return ready ? status : 0;
    if (name === 'statusText') return ready && f.spec ? f.spec.statusText : '';
    return ready ? stripHash(f.ans.url) : '';
  }
  // response 는 responseType 에 맞춰. 끝나기 전에는 빈 값
  function typedBody(st, spec, rt, text) {
    var body = spec.body;
    if (rt === 'json') { try { return JSON.parse(text); } catch (e) { return null; } }
    if (rt === 'arraybuffer') return typeof body === 'string' ? new st.win.TextEncoder().encode(body).buffer : body.slice().buffer;
    return rt === 'blob' ? new st.win.Blob([body], { type: spec.headers['content-type'] || '' }) : text;
  }
  // 문서로 읽을 글. 바이트의 인코딩은 응답 형식, XML 선언, meta 차례로 봄
  function documentText(win, body, type) {
    if (typeof body === 'string') return body.replace(/^\uFEFF/, '');
    var head = String.fromCharCode.apply(null, body.subarray(0, 1024));
    var m = /charset\s*=\s*["']?([\w-]+)/i.exec(type) || /^<\?xml[^>]*?encoding\s*=\s*["']([\w-]+)/i.exec(head) || /<meta[^>]*?charset\s*=\s*["']?([\w-]+)/i.exec(head);
    try { return new win.TextDecoder(m ? m[1] : 'utf-8').decode(body); } catch (e) { return bodyText(win, body); }
  }
  // 답의 문서. 형식이 없으면 XML 로 읽음. HTML 은 responseType 이 document 일 때만. XML 과 HTML 이 아니거나 깨진 XML 이면 null
  function parseDocument(st, f, rt) {
    var type = f.mime || headerOf(f, 'content-type') || 'text/xml';
    var mime = type.split(';')[0].trim().toLowerCase();
    var html = mime === 'text/html';
    if (html ? rt !== 'document' : !/^(text|application)\/xml$|\+xml$/.test(mime)) return null;
    var as = /^(text\/html|text\/xml|application\/xhtml\+xml|image\/svg\+xml)$/.test(mime) ? mime : 'application/xml';
    var doc = new st.win.DOMParser().parseFromString(documentText(st.win, f.spec.body, type), as);
    if (as !== mime) Object.defineProperty(doc, 'contentType', { configurable: true, value: mime });
    return !html && doc.getElementsByTagNameNS('*', 'parsererror').length ? null : doc;
  }
  // 같은 답은 같은 문서. responseType 이 문서나 빈 글이 아니면 responseXML 은 브라우저처럼 던짐
  function xhrDocument(st, xhr, f, name) {
    var rt = xhr.responseType;
    if (name === 'responseXML' && rt !== '' && rt !== 'document') throw new st.win.DOMException('responseType 이 문서가 아님', 'InvalidStateError');
    if (f.state !== 4 || !f.spec || f.aborted || f.spec.status === 0) return null;
    if (f.doc === undefined) f.doc = parseDocument(st, f, rt);
    return f.doc;
  }
  function xhrBody(st, xhr, f, name) {
    var done = f.state === 4 && !!f.spec;
    var text = done ? bodyText(st.win, f.spec.body) : '';
    var rt = xhr.responseType;
    if (name === 'responseText' || rt === '' || rt === 'text') return text;
    return done ? typedBody(st, f.spec, rt, text) : null;
  }
  function xhrValue(st, xhr, f, name) {
    if (name === 'responseXML' || (name === 'response' && xhr.responseType === 'document')) return xhrDocument(st, xhr, f, name);
    return name === 'responseText' || name === 'response' ? xhrBody(st, xhr, f, name) : xhrMeta(f, name);
  }
  function fireXhr(st, xhr, type) {
    var E = st.win.ProgressEvent || st.win.Event;
    xhr.dispatchEvent(new E(type));
  }
  function finishFake(st, xhr, f) {
    if (f.aborted) return;
    if (f.spec.status === 0) { f.state = 4; fireXhr(st, xhr, 'readystatechange'); fireXhr(st, xhr, 'error'); fireXhr(st, xhr, 'loadend'); return; }
    for (var s = 2; s <= 4; s++) { f.state = s; fireXhr(st, xhr, 'readystatechange'); }
    fireXhr(st, xhr, 'load');
    fireXhr(st, xhr, 'loadend');
  }
  function headerOf(f, name) {
    if (!f.spec || f.state < 2) return null;
    var h = f.spec.headers;
    var k = String(name).toLowerCase();
    var keys = Object.keys(h);
    for (var i = 0; i < keys.length; i++) if (keys[i].toLowerCase() === k) return String(h[keys[i]]);
    return null;
  }
  function allHeaders(f) {
    if (!f.spec || f.state < 2) return '';
    var h = f.spec.headers;
    return Object.keys(h).map(function (k) { return k.toLowerCase() + ': ' + h[k] + '\r\n'; }).join('');
  }
  function patchXhrProps(st, P, fakes) {
    XHR_PROPS.forEach(function (name) {
      var d = Object.getOwnPropertyDescriptor(P, name);
      if (d && !d.configurable) return;
      Object.defineProperty(P, name, {
        configurable: true, enumerable: d ? d.enumerable : true,
        get: function () {
          var f = fakes.get(this);
          if (f) return xhrValue(st, this, f, name);
          return d && d.get ? d.get.call(this) : undefined;
        }
      });
    });
  }
  function xhrOpen(st, o, fakes) {
    return function (method, url) {
      var m = upper(method);
      var ans = resolveRequest(st, m, url);
      var before = fakes.get(this);
      if (before) before.aborted = true; // 다시 열면 앞 요청의 답은 오지 않음
      fakes.delete(this);
      if (ans.type === 'pass') return o.open.apply(this, arguments);
      if (ans.type === 'native') {
        recordNative(st, ans, m);
        var a = Array.from(arguments);
        a[1] = ans.url;
        return o.open.apply(this, a);
      }
      var f = { ans: ans, method: m, state: 1, spec: null, aborted: false, async: arguments.length < 3 || !!arguments[2] };
      fakes.set(this, f);
      fireXhr(st, this, 'readystatechange');
    };
  }
  function xhrSend(st, o, fakes, mimes) {
    return function () {
      var f = fakes.get(this);
      if (!f) return o.send.apply(this, arguments);
      var xhr = this;
      f.spec = takeAnswer(st, f.ans, f.method);
      f.mime = mimes.get(this);
      fireXhr(st, xhr, 'loadstart');
      if (!f.async) { finishFake(st, xhr, f); return; }
      answerLater(st, f.spec, function () { finishFake(st, xhr, f); });
    };
  }
  function patchXhr(st) {
    var X = st.win.XMLHttpRequest;
    if (!X) return;
    var P = X.prototype;
    var fakes = new st.win.WeakMap();
    var mimes = new st.win.WeakMap(); // overrideMimeType 의 값. open 보다 먼저 부를 수 있음
    var o = {};
    ['open', 'send', 'setRequestHeader', 'abort', 'getResponseHeader', 'getAllResponseHeaders', 'overrideMimeType']
      .forEach(function (n) { o[n] = P[n]; });
    P.open = xhrOpen(st, o, fakes);
    P.send = xhrSend(st, o, fakes, mimes);
    P.setRequestHeader = function () { if (!fakes.get(this)) return o.setRequestHeader.apply(this, arguments); };
    P.overrideMimeType = function (mime) {
      mimes.set(this, String(mime));
      if (!fakes.get(this)) return o.overrideMimeType.apply(this, arguments);
    };
    P.getResponseHeader = function (n) { var f = fakes.get(this); return f ? headerOf(f, n) : o.getResponseHeader.apply(this, arguments); };
    P.getAllResponseHeaders = function () { var f = fakes.get(this); return f ? allHeaders(f) : o.getAllResponseHeaders.apply(this, arguments); };
    P.abort = function () {
      var f = fakes.get(this);
      if (!f) return o.abort.apply(this, arguments);
      if (f.aborted || f.state === 4) return;
      f.aborted = true;
      f.state = 4;
      fireXhr(st, this, 'readystatechange');
      fireXhr(st, this, 'abort');
      fireXhr(st, this, 'loadend');
    };
    patchXhrProps(st, P, fakes);
  }

  // ---------- 소켓, 비콘, 시계 ----------

  function fireOn(win, target, ev) {
    target.dispatchEvent(ev);
    var h = target['on' + ev.type];
    if (typeof h === 'function') h.call(target, ev);
  }
  function blockedClass(st, label, closed) {
    var win = st.win;
    var C = class extends win.EventTarget {
      constructor(url) {
        super();
        var self = this;
        self.url = String(url);
        self.readyState = 0;
        record(st, st.misses, 'ws', label, self.url);
        win.setTimeout(function () {
          self.readyState = closed;
          fireOn(win, self, new win.Event('error'));
          if (label !== 'WebSocket') return;
          var CE = win.CloseEvent;
          fireOn(win, self, CE ? new CE('close', { code: 1006, wasClean: false }) : new win.Event('close'));
        }, 0);
      }
      send() { /* 막힌 연결. 보내지 않음 */ }
      close() { this.readyState = closed; }
    };
    var names = label === 'WebSocket' ? ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'] : ['CONNECTING', 'OPEN', 'CLOSED'];
    names.forEach(function (n, i) { C[n] = i; C.prototype[n] = i; });
    return C;
  }
  function patchSockets(st) {
    var win = st.win;
    if (!win.EventTarget) return;
    if (win.WebSocket) win.WebSocket = blockedClass(st, 'WebSocket', 3);
    if (win.EventSource) win.EventSource = blockedClass(st, 'EventSource', 2);
    var nav = win.navigator;
    if (nav && typeof nav.sendBeacon === 'function') {
      nav.sendBeacon = function (url) { record(st, st.misses, 'beacon', 'POST', String(url)); return true; };
    }
  }
  // 인자 없는 Intl.DateTimeFormat 은 Date 를 거치지 않고 실제 시각을 씀
  function patchIntl(win) {
    var P = win.Intl && win.Intl.DateTimeFormat.prototype;
    if (!P) return;
    var d = Object.getOwnPropertyDescriptor(P, 'format');
    var parts = P.formatToParts;
    var at = function (date) { return date === undefined ? win.Date.now() : date; };
    Object.defineProperty(P, 'format', {
      configurable: true, enumerable: d.enumerable,
      get: function () { var f = d.get.call(this); return function (date) { return f(at(date)); }; }
    });
    P.formatToParts = function (date) { return parts.call(this, at(date)); };
  }
  function installClock(st) {
    var c = st.cfg.clock;
    var win = st.win;
    if (!c) { st.clock = { start: null, installed: false, reason: 'off' }; return; }
    var ms = st.NativeDate.parse(c);
    if (!isFinite(ms)) { st.clock = { start: c, installed: false, reason: 'invalid' }; return; }
    if (!isNative(win.Date)) { st.clock = { start: c, installed: false, reason: 'date-already-replaced' }; return; }
    win.Date = makeClock(win.Date, ms);
    patchIntl(win);
    st.clock = { start: c, installed: true, reason: 'installed' };
  }
  function installNet(st) {
    installClock(st);
    patchFetch(st);
    patchXhr(st);
    patchSockets(st);
  }

  // ---------- DOM 가로채기 ----------

  // 부르기 전에 fn 으로 인자를 고침
  function wrapArgs(P, name, fn) {
    var orig = P && P[name];
    if (typeof orig !== 'function') return;
    P[name] = function () {
      var a = Array.from(arguments);
      fn(a, this);
      return orig.apply(this, a);
    };
  }
  // read 가 null 이 아닌 값을 주면 원래 값 대신 돌려줌
  function wrapSetter(P, name, fn, read) {
    var d = Object.getOwnPropertyDescriptor(P, name);
    if (!d || !d.set || !d.configurable) return;
    Object.defineProperty(P, name, {
      configurable: true, enumerable: d.enumerable,
      get: read ? function () { var v = read(this); return v === null ? d.get.call(this) : v; } : d.get,
      set: function (v) { d.set.call(this, fn(v, this)); }
    });
  }
  function patchScriptSrc(st) {
    var P = st.win.HTMLScriptElement.prototype;
    var d = st.native.scriptSrc;
    Object.defineProperty(P, 'src', {
      configurable: true, enumerable: d.enumerable,
      get: function () {
        var v = originalProp(st, this, 'src');
        return v === null ? d.get.call(this) : v;
      },
      set: function (val) { setScriptSrc(st, this, val); }
    });
  }
  function patchUrlProps(st) {
    URL_PROPS.forEach(function (pair) {
      var C = st.win[pair[0]];
      if (!C) return;
      wrapSetter(C.prototype, pair[1], function (v, el) { return mapElementAttr(st, el, pair[1], v); },
        function (el) { return originalProp(st, el, pair[1]); });
    });
  }
  function mapElementAttr(st, el, attr, raw) {
    var val = mapAttr(st, el.localName, attr, raw);
    remember(st, el, attr, raw, val);
    return val;
  }
  function patchGetAttribute(st) {
    var getA = st.native.getAttribute;
    st.win.Element.prototype.getAttribute = function (name) {
      var n = String(name).toLowerCase();
      var raw = hasOwn(REF_ATTRS, n) ? originalRef(st, this, n) : null;
      return raw === null ? getA.apply(this, arguments) : raw;
    };
  }
  // 읽은 src 가 가상 주소이므로 주소를 받는 생성자도 바꿔 줌
  function patchCtors(st) {
    var win = st.win;
    var A = win.Audio;
    var W = win.Worker;
    if (A) {
      win.Audio = function Audio(url) {
        var el = Reflect.construct(A, [], new.target);
        if (url !== undefined) el.src = url;
        return el;
      };
      win.Audio.prototype = A.prototype;
    }
    if (!W) return;
    win.Worker = function Worker(url) {
      var a = Array.from(arguments);
      if (a.length) a[0] = mapUrl(st, 'worker', String(url));
      return Reflect.construct(W, a, new.target);
    };
    win.Worker.prototype = W.prototype;
  }
  function patchSetAttribute(st) {
    var win = st.win;
    var setA = st.native.setAttribute;
    win.Element.prototype.setAttribute = function (name, val) {
      var n = String(name).toLowerCase();
      if (win.SVGElement && this instanceof win.SVGElement && SVG_HREF[this.localName] && /^(xlink:)?href$/.test(n)) {
        return setA.call(this, name, mapUrl(st, 'svg', val));
      }
      if (!(this instanceof win.HTMLElement)) return setA.call(this, name, val);
      var tag = this.localName;
      if (tag === 'script' && n === 'src') { setScriptSrc(st, this, val); return; }
      if (n === 'style' || isUrlAttr(tag, n)) val = mapElementAttr(st, this, n, val);
      return setA.call(this, name, val);
    };
  }
  function patchSetAttributeNS(st) {
    var P = st.win.Element.prototype;
    var orig = P.setAttributeNS;
    P.setAttributeNS = function (ns, name, val) {
      if (this.namespaceURI !== SVG || !SVG_HREF[this.localName] || !/^(\w+:)?href$/.test(name)) return orig.apply(this, arguments);
      return orig.call(this, ns, name, mapUrl(st, 'svg', val));
    };
  }
  // 앱이 지운 주소는 자리표도 지움. 남기면 그 요소의 복제본이 다시 채워짐
  function patchRemoveAttribute(st) {
    var remA = st.native.removeAttribute;
    st.win.Element.prototype.removeAttribute = function (name) {
      var n = String(name).toLowerCase();
      if (n === 'src') remA.call(this, 'data-mock-src');
      if (PH_ATTRS.indexOf(n) >= 0) remA.call(this, 'data-mock-res-' + n);
      return remA.apply(this, arguments);
    };
  }
  function wrapInsert(st, P, names, all) {
    names.forEach(function (n) {
      var orig = P[n];
      if (typeof orig !== 'function') return;
      P[n] = function () {
        var k = all ? arguments.length : Math.min(1, arguments.length);
        // 가져온 뒤 앱이 주소를 채울 수 있어, 모르는 주소는 화면에 넣을 때 놓친 파일로 셈
        st.quiet = n === 'importNode' || n === 'adoptNode';
        var a = n === 'importNode' ? copyFirst(arguments) : arguments;
        for (var i = 0; i < k; i++) fixTree(st, a[i], false);
        st.quiet = false;
        var out = orig.apply(this, a);
        adoptFrames(st);
        return out;
      };
    });
  }
  // importNode 의 원본(template 등)은 앱이 다시 읽으므로 사본을 고쳐 가져옴. 화면이 있는 문서의 요소는 이미 고쳐져 있음
  function copyFirst(args) {
    var a = Array.from(args);
    if (a[0] && a[0].ownerDocument && !a[0].ownerDocument.defaultView) a[0] = a[0].cloneNode(!!a[1]);
    return a;
  }
  function patchInsert(st) {
    var win = st.win;
    var around = ['replaceWith', 'before', 'after'];
    var into = ['append', 'prepend', 'replaceChildren'];
    wrapInsert(st, win.Node.prototype, ['appendChild', 'insertBefore', 'replaceChild'], false);
    wrapInsert(st, win.Element.prototype, around.concat(into, 'insertAdjacentElement'), true);
    wrapInsert(st, win.DocumentFragment.prototype, into, true);
    wrapInsert(st, win.CharacterData.prototype, around, true);
    wrapInsert(st, win.Range.prototype, ['insertNode'], false);
    // 화면이 없는 문서(DOMParser, template)의 요소는 이 문서로 가져올 때부터 그림을 부름
    wrapInsert(st, win.Document.prototype, ['importNode', 'adoptNode'], false);
  }
  // 요소에 넣는 HTML 글. 화면이 없는 문서와 template 의 글(안 쓸 수도 있음), 글로만 읽는 요소의 내용은 그대로 둠
  function mapHtml(st, v, el, inside) {
    if (v === null || v === undefined) return v;
    var s = `${v}`;
    if (!URL_HINT.test(s) || !(el.ownerDocument || el).defaultView) return s;
    return inside && (el.localName === 'template' || RAW_TEXT_RE.test(el.localName)) ? s : mapWritten(st, s, true, true);
  }
  // 창마다 원형이 따로라 빈 창과 iframe 에도 부름
  function patchHtml(st, w) {
    var E = w.Element.prototype;
    if (st.docs.has(E)) return;
    st.docs.set(E, true);
    var first = function (a, el) { if (a.length) a[0] = mapHtml(st, a[0], el.startContainer || el, true); };
    [E, w.ShadowRoot.prototype].forEach(function (P) {
      wrapSetter(P, 'innerHTML', function (v, el) { return mapHtml(st, v, el, true); });
      wrapArgs(P, 'setHTMLUnsafe', first);
      wrapArgs(P, 'setHTML', first);
    });
    wrapSetter(E, 'outerHTML', function (v, el) { return mapHtml(st, v, el); });
    wrapArgs(E, 'insertAdjacentHTML', function (a, el) {
      if (a.length > 1) a[1] = mapHtml(st, a[1], el, !/^(beforebegin|afterend)$/i.test(a[0]));
    });
    wrapArgs(w.Range.prototype, 'createContextualFragment', first);
  }
  function dashed(n) { return n.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); }).replace(/^webkit-/, '-webkit-'); }
  function patchCss(st) {
    var win = st.win;
    var mapper = function (v) { return v === null || v === undefined ? v : mapCss(st, String(v)); };
    var D = win.CSSStyleDeclaration && win.CSSStyleDeclaration.prototype;
    if (D) {
      var setProp = D.setProperty;
      D.setProperty = function (n, v, p) { return setProp.call(this, n, mapper(v), p === undefined ? '' : p); };
      wrapSetter(D, 'cssText', mapper);
    }
    // 속성 접근자는 CSSStyleProperties 또는 CSSStyleDeclaration 에 있음. 가진 쪽을 감쌈
    [win.CSSStyleProperties, win.CSSStyleDeclaration].forEach(function (C) {
      if (!C) return;
      CSS_PROPS.forEach(function (n) { wrapSetter(C.prototype, n, mapper); wrapSetter(C.prototype, dashed(n), mapper); });
    });
    var S = win.CSSStyleSheet && win.CSSStyleSheet.prototype;
    ['insertRule', 'replace', 'replaceSync'].forEach(function (n) { wrapArgs(S, n, function (a) { a[0] = mapper(a[0]); }); });
  }
  function patchBase(st) {
    Object.defineProperty(st.win.document, 'baseURI', { configurable: true, get: function () { return st.base === undefined ? pageUrl(st) : baseUrl(st); } });
  }

  // 이동 대상. 페이지는 query 주소, VFS 파일은 blob, 없으면 실패할 가상 루트 주소(miss). 가상이 아니면 null
  function navInfo(st, u) {
    var s = String(u);
    if (SKIP_URL.test(s)) return null;
    var v = toVirtual(st, s);
    if (!v) return null;
    var page = pageOf(st, v);
    if (page !== null) return { url: st.home + pageLink(page, v.query, v.hash), miss: false };
    if (hasFile(st, v.path)) return { url: asset(st, v.path) + v.hash, miss: false };
    return { url: virtualAbs(st, v) + v.hash, miss: true };
  }
  function mapNav(st, u) { var i = navInfo(st, u); return i ? i.url : null; }
  // 이동 주소를 바꾸고, 없는 대상이면 nav 로 한 번 기록. 가상이 아니면 그대로
  function navUrl(st, how, x) {
    var i = navInfo(st, x);
    if (!i) return x;
    if (i.miss) recordOnce(st, 'nav', how, i.url);
    return i.url;
  }
  function navTo(st, how, target, x) { target.location[how](navUrl(st, upper(how), x)); }
  function wrapLocation(st, w) {
    return {
      replace: function (x) { navTo(st, 'replace', w, x); },
      assign: function (x) { navTo(st, 'assign', w, x); },
      reload: function () { w.location.reload(); },
      get href() { return w.location.href; },
      set href(x) { navTo(st, 'assign', w, x); },
      get hash() { return w.location.hash; },
      set hash(x) { w.location.hash = x; },
      toString: function () { return w.location.href; }
    };
  }
  // 바꿀 수 없는 고정 값 속성(Proxy 불변 조건 때문에 그대로 돌려줌)
  function fixedValue(t, k) {
    var d = Object.getOwnPropertyDescriptor(t, k);
    return !!d && !d.configurable && !d.writable && 'value' in d;
  }
  // location 만 바꾸고 나머지는 실제 창으로. 함수는 실제 창에 묶음
  function wrapWindow(st, real) {
    var wl = wrapLocation(st, real);
    return new Proxy(real, {
      get: function (t, k) {
        if (k === 'location') return wl;
        if (k === 'document') adoptDoc(st, t);
        var v = t[k];
        return typeof v === 'function' && !fixedValue(t, k) ? v.bind(t) : v;
      },
      set: function (t, k, v) {
        if (k === 'location') wl.href = v; else t[k] = v;
        return true;
      }
    });
  }
  // 실제 창을 바로 엶(팝업 차단 규칙은 원본과 같음). 돌려주는 것은 이동을 바꿔 주는 감싼 객체
  function patchOpen(st) {
    var win = st.win;
    var orig = win.open;
    if (typeof orig !== 'function') return;
    win.open = function (u, n, f) {
      var target = u === undefined || u === null || u === '' ? u : navUrl(st, 'OPEN', u);
      var real = orig.call(win, target, n, f);
      return real ? wrapWindow(st, real) : real;
    };
  }
  // 볼 이동인지. 뒤로/앞으로, 다시 읽기, 문서 안 이동(조각, pushState), 내려받기는 그대로 둠
  function leavesPage(e) {
    var t = e.navigationType;
    return t !== 'traverse' && t !== 'reload' && !e.hashChange && !e.destination.sameDocument && typeof e.downloadRequest !== 'string';
  }
  // srcdoc 틀 안의 이동 주소를 단일 파일의 주소로. # 만 적은 링크는 바깥 페이지의 주소에 # 을 붙인 것으로 옴
  function inFile(st, x) {
    if (!isFramed(st)) return x;
    var s = String(x);
    if (stripHash(s) === st.frameBase) s = stripHash(st.win.location.href) + s.slice(stripHash(s).length);
    // 뒤의 것은 location.pathname(srcdoc)을 바깥 페이지의 폴더에서 푼 주소
    var own = [st.home, st.dir + 'srcdoc'].filter(function (h) { return stripQuery(s) === h; })[0];
    return own ? st.fileUrl + s.slice(own.length) : s;
  }
  // 빈 query 가 붙은 주소인지. a.html?#x 는 a.html#x 와 다른 주소. __mp 가 있으면 ?&__mp= 꼴로 적어 둠
  function isBareQuery(tail) { return /^\?(&|#|$)/.test(tail); }
  // 단일 파일 안 이동의 실제 주소. 지금 페이지의 조각만 다르면 지금 주소에 조각만 바꿈(__mp 가 붙고 빠진 차이로 새로 읽지 않음).
  // bare 는 앱이 간 주소의 query 가 빈 것(보낼 칸이 없는 GET form 등). 원본처럼 새로 읽음
  function ownMove(st, x, bare) {
    var u = tryUrl(inFile(st, x));
    if (!u || !isOwnUrl(st, u.href)) return x;
    var here = st.win.location;
    var tail = bare && hasPageParam(u.search) ? '?&' + tailOf(u).slice(1) : tailOf(u);
    var same = pageFromLocation(u.search, st.cfg) === st.pagePath && stripPageParam(u.search) === stripPageParam(here.search);
    if (tail.indexOf('#') < 0 || !same || isBareQuery(tail) !== isBareQuery(tailOf(here))) return st.home + tail;
    return stripHash(here.href) + tail.slice(tail.indexOf('#'));
  }
  // POST form 은 조각만 다른 주소로 보내도 원본처럼 새로 읽음
  function moveTo(here, how, x, post) {
    var again = post && x.indexOf('#') >= 0 && stripHash(x) === stripHash(here.href);
    if (how === 'REPLACE') here.replace(x); else here.assign(x);
    if (again) here.reload();
  }
  function patchNavigate(st) {
    var nav = st.win.navigation;
    if (!nav) { record(st, st.misses, 'nav', 'NAVIGATE', '', { reason: 'no-navigation-api' }); return; }
    var letGo = false;
    nav.addEventListener('currententrychange', function () { notePage(st); });
    nav.addEventListener('navigate', function (e) {
      var pass = letGo;
      letGo = false;
      if (pass || !leavesPage(e)) return;
      var url = inFile(st, e.destination.url);
      var how = upper(e.navigationType);
      var n = navUrl(st, how, url);
      var m = ownMove(st, n, /^[^#]*\?#/.test(url));
      if (m === e.destination.url) return;
      if (!e.cancelable) { record(st, st.misses, 'nav', how, url, { cancelable: false }); return; }
      e.preventDefault();
      if (n === st.win.location.href && isOwnUrl(st, url) && !hasPageParam(tryUrl(url).search)) {
        // __mp 를 붙인 주소에서 같은 query 로 다시 가려는 것. 또 붙이면 주소를 자기 상태에 맞추는 앱이 끝없이 돎
        letGo = true;
        notePage(st, true);
        st.win.location.replace(st.home + url.slice(st.fileUrl.length));
        return;
      }
      moveTo(st.win.location, how, m, !!e.formData);
    });
  }
  // form 의 target 이 이 창인지
  function staysHere(win, target) {
    return !target || /^_self$/i.test(target) || target === win.name || (win.parent === win && /^_(parent|top)$/i.test(target));
  }
  // form 의 action 이 여는 페이지. 빈 action 은 base 가 아니라 지금 페이지. 페이지가 아니면 null
  function formPage(st, action) {
    if (!action) return st.pagePath;
    var v = toVirtual(st, action);
    return v ? pageOf(st, v) : linkPage(st, action);
  }
  // 링크에서 읽은 페이지 주소(?__mp=)의 페이지. 그 꼴이 아니면 null
  function linkPage(st, action) {
    var u = tryUrl(action, st.fileUrl);
    return u && isOwnUrl(st, u.href) && hasPageParam(u.search) ? pageFromLocation(u.search, st.cfg) : null;
  }
  // GET form 은 action 의 query 를 버림. 다른 창으로 보내면 navigate 가 오지 않고, 이 창이면 action 의 __mp 만 없어지므로
  // 제출하는 동안만 주소와 __mp(값으로 보냄)를 맞춤. 되돌리는 함수를 돌려줌
  function aimForm(st, form, button) {
    var g = st.native.getAttribute;
    var from = function (n) { return button && g.call(button, 'form' + n) !== null ? [button, 'form' + n] : [form, n]; };
    var read = function (n) { var f = from(n); return g.call(f[0], f[1]) || ''; };
    var action = read('action');
    var page = needsAim(st, read('method'), read('target'), action) ? formPage(st, action) : null;
    if (!page) return function () {};
    var at = from('action');
    var add = function (e) { e.formData.append(PAGE_PARAM, page); };
    form.addEventListener('formdata', add, { once: true });
    if (action) st.native.setAttribute.call(at[0], at[1], st.fileUrl);
    return function () {
      form.removeEventListener('formdata', add);
      if (action) st.native.setAttribute.call(at[0], at[1], action);
    };
  }
  function needsAim(st, method, target, action) {
    if (upper(method) !== 'GET') return false;
    if (staysHere(st.win, target)) return /[?&]__mp=/.test(action);
    return !!action || st.pagePath !== st.cfg.entry;
  }
  function patchForms(st) {
    var win = st.win;
    var P = win.HTMLFormElement.prototype;
    var orig = P.submit;
    P.submit = function () {
      var undo = aimForm(st, this, null);
      try { return orig.apply(this, arguments); } finally { undo(); }
    };
    // 코드가 만든 submit 은 form 을 보내지 않고, 대상이 form 이 아닐 수도 있음
    var aim = function (e) { if (e.isTrusted && !e.defaultPrevented) win.setTimeout(aimForm(st, e.target, e.submitter), 0); };
    // 앱의 처리기가 바꾼 값을 보지 않도록 submit 마다 맨 끝 순서로 다시 붙임
    win.addEventListener('submit', function () {
      win.removeEventListener('submit', aim);
      win.addEventListener('submit', aim);
    }, true);
  }
  function isOwnUrl(st, u) { return stripQuery(u) === st.fileUrl; }
  // pushState, replaceState 의 주소에도 지금 페이지를 붙임. 방금 준 주소를 또 요구하면 앱이 쓴 그대로 둠
  function keepPage(st, url) {
    var u = tryUrl(url, inFile(st, st.win.location.href));
    if (!u || !isOwnUrl(st, inFile(st, u.href))) return url;
    if (isFramed(st)) return stripHash(st.win.location.href) + u.hash; // 브라우저가 about:srcdoc 의 query 를 못 바꾸게 함
    var m = mapNav(st, u.href);
    if (m === null || (m === st.kept && m === st.win.location.href)) return url;
    st.kept = m;
    return m;
  }
  function patchHistory(st) {
    ['pushState', 'replaceState'].forEach(function (n) {
      wrapArgs(st.win.history, n, function (a) { if (a[2] !== undefined && a[2] !== null) a[2] = keepPage(st, a[2]); });
    });
  }
  // 이 기록 자리의 열쇠. location.replace 와 새로고침 뒤에도 같음
  function entryKey(win) {
    var e = win.navigation && win.navigation.currentEntry;
    return e ? PAGE_PARAM + ':' + e.key : null;
  }
  // 주소에 __mp 가 없는 기록 자리에 지금 페이지를 적음. 진입 페이지면 적은 것을 지움
  function notePage(st, force) {
    var k = entryKey(st.win);
    if (!k || (!force && hasPageParam(st.win.location.search))) return;
    try {
      if (st.pagePath === st.cfg.entry) st.win.sessionStorage.removeItem(k);
      else st.win.sessionStorage.setItem(k, st.pagePath);
    } catch (e) { /* 저장소가 막히면 새로고침이 진입 페이지로 감 */ }
  }
  function bootPage(win, cfg) {
    var k = entryKey(win);
    var p = null;
    if (k) try {
      // 주소에 __mp 가 있으면 적은 것은 앞서 있던 페이지의 것. 남기면 __mp 없는 주소가 그 페이지로 열림
      if (hasPageParam(win.location.search)) win.sessionStorage.removeItem(k); else p = win.sessionStorage.getItem(k);
    } catch (e) { p = null; }
    return p !== null && hasOwn(cfg.pages, p) ? p : pageFromLocation(win.location.search, cfg);
  }
  // file:// 로 연 Chromium 은 앱이 값을 적고 바로 옮기면 다음 문서에 sessionStorage 를 가끔 빈 채로나 옛 값으로 엶(http 원본에서는 안 남).
  // 떠날 때 둘을 남기고 다음 문서가 앱보다 먼저 걷음. 모두 떠난 때를 적어, 바로 앞 문서가 남긴 것만 씀.
  // 검사의 --clock 은 문서마다 시계를 되돌리므로 바꾸기 전의 시계를 REAL_CLOCK 에 [연 때, 지금] 으로 남겨 줌
  // - sessionStorage 에 표시: 있으면 앱이 떠나며(pagehide, visibilitychange, unload) 적거나 비운 것까지 다 온 것
  // - window.name 에 사본: beforeunload 때의 값. 앱이 옮긴 때는 늘 닿음. Chromium 156 은 pagehide 에서 적은 이름을 한 문서 늦게 줌
  // localStorage 는 다른 탭과 함께 쓰므로 여기서 열지 않음(storage 처리기를 붙이는 것도 엶). 열면 그때의 값이 굳어, 앱이 시작할 때까지
  // (큰 파일은 0.3초쯤) 다른 탭이 적은 값을 앱의 첫 읽기가 못 봄. 되돌리면 다른 탭의 새 값을 덮음
  function takeName(win) {
    if (win.name.indexOf(CARRY) !== 0) return null;
    var kept = JSON.parse(win.name.slice(CARRY.length));
    win.name = kept.name;
    return kept;
  }
  function takeKey(store) {
    var v = store.getItem(CARRY);
    if (v !== null) store.removeItem(CARRY);
    return JSON.parse(v);
  }
  // 이 문서를 연 이동의 종류. 검사의 --clock 은 performance 의 기록을 비우므로 뒤에 봄
  function openedBy(win) {
    var act = win.navigation && win.navigation.activation;
    return act ? act.navigationType : (win.performance.getEntriesByType('navigation')[0] || {}).type;
  }
  // 바로 앞 문서가 이 파일의 것인지. 새로 고침은 늘 그러함. activation 이 없는 Chromium 102, 109 는 기록에 이 파일의 다른 문서가 있는지로 가림
  function followsOwn(win) {
    var here = stripQuery(win.location.href);
    var nav = win.navigation;
    var before = !nav ? [] : nav.activation ? [nav.activation.from] : nav.entries().filter(function (e) { return e.key !== nav.currentEntry.key; });
    return openedBy(win) === 'reload' || before.some(function (e) { return !!e && stripQuery(e.url || '') === here; });
  }
  // 다시 읽은 수와 사본(pass)은 history.state 에 둠. 다시 읽은 문서에 늘 돌아오고, window.name 은 안 주는 브라우저가 있음
  function reread(win, pass) {
    var state = { app: win.history.state };
    state[CARRY] = pass;
    try { win.history.replaceState(state, ''); } catch (e) { return false; }
    win.location.reload();
    return true;
  }
  // 다시 읽은 문서면 남긴 pass. 앱의 history.state 를 되돌림
  function takeReread(win, now) {
    var state = win.history.state;
    if (!state || !hasOwn(state, CARRY)) return null;
    win.history.replaceState(state.app, '');
    // 다시 읽는 도중에 떠났다가 돌아온 문서의 사본은 옛것
    return openedBy(win) === 'reload' ? state[CARRY] : { since: now(), tries: REREADS };
  }
  // 앞 문서가 남긴 것을 걷음. came 은 sessionStorage 가 다 왔는지, items 는 되돌릴 사본
  function takeCarried(win, opened, now) {
    var named = takeName(win);
    var again = takeReread(win, now) || { since: opened - 15, tries: 0 }; // beforeunload 는 이동을 시작한 때보다 조금 앞섬
    var since = again.since;
    var fresh = function (kept) { return !!kept && kept.at >= since; };
    // 바로 앞 문서의 beforeunload 보다 먼저 남긴 표시는 두 문서 앞의 것. 연달아 옮기면 그것도 15ms 안에 듦
    if (fresh(named)) since = named.at;
    var items = again.items || (fresh(named) ? named.items : null);
    return { since: since, tries: again.tries + 1, came: fresh(takeKey(win.sessionStorage)), items: items };
  }
  // 안 온 sessionStorage 를 사본으로 되돌림. 먼저 다시 읽고 true 를 줌. 사본이 왔으면 한 번,
  // 안 왔으면(바쁠 때 주소 창이나 새로 고침으로 옮기면 가끔) REREADS 번까지
  function restoreSession(win, opened, now) {
    var pass = takeCarried(win, opened, now);
    if (pass.came) return false;
    if (pass.tries <= (pass.items ? 1 : REREADS) && followsOwn(win) && reread(win, pass)) return true;
    if (!pass.items) return false;
    var store = win.sessionStorage;
    Object.keys(store).forEach(function (k) { if (!hasOwn(pass.items, k)) store.removeItem(k); });
    Object.keys(pass.items).forEach(function (k) { store.setItem(k, pass.items[k]); });
    return false;
  }
  function tryIt(fn) {
    return function (e) { try { fn(e); } catch (x) { /* 저장소가 막히거나 가득 찬 문서 */ } };
  }
  function carrySession(win) {
    // Chromium 에서만 남
    if (win.location.protocol !== 'file:' || !/Chrome\//.test(win.navigator.userAgent)) return;
    // 브라우저가 문서 전환을 다 처리하기 전에 저장소를 열면 그 문서는 끝까지 빈 저장소를 받고, 적은 값은 다른 탭과 다음 문서에 안 감.
    // 이 호출은 브라우저의 답을 기다리므로 그 뒤에는 처리가 끝나 있음. 시간만 기다려서는 바쁠 때 모자람
    win.URL.revokeObjectURL(win.URL.createObjectURL(new win.Blob([])));
    if (win.parent !== win) return;
    var clock = win[REAL_CLOCK] || [win.performance.timeOrigin, win.Date.now];
    delete win[REAL_CLOCK];
    try { if (restoreSession(win, clock[0], clock[1])) return true; } catch (e) { /* 저장소가 막힌 문서 */ }
    watchLeaving(win, clock[1]);
  }
  function watchLeaving(win, now) {
    var takeBack = tryIt(function () { takeName(win); });
    var nameIt = tryIt(function () {
      takeName(win);
      win.name = CARRY + JSON.stringify({ at: now(), items: Object.assign({}, win.sessionStorage), name: win.name });
      win.setTimeout(takeBack, 5000); // 앱이나 사용자가 떠나기를 그만둔 때
    });
    var markIt = tryIt(function () { win.sessionStorage.setItem(CARRY, JSON.stringify({ at: now() })); });
    win.addEventListener('beforeunload', nameIt);
    // 앱이 beforeunload 에서 적은 것까지 담도록, 앱이 옮길 때마다 그 처리기들의 뒤로 다시 붙임
    if (win.navigation) win.navigation.addEventListener('navigate', function () {
      win.removeEventListener('beforeunload', nameIt);
      win.addEventListener('beforeunload', nameIt);
    });
    // 떠날 때는 pagehide, visibilitychange, unload 의 차례로 옴. 앱의 처리기가 적거나 비운 뒤에 다시 남기도록 뒤의 둘은 pagehide 에서 붙임.
    // 되살아나면 뗌(unload 처리기는 뒤로 가기 캐시를 막음)
    var ends = ['visibilitychange', 'unload'];
    win.addEventListener('pagehide', function () {
      markIt();
      ends.forEach(function (n) { win.addEventListener(n, markIt); });
    });
    win.addEventListener('pageshow', tryIt(function () {
      ends.forEach(function (n) { win.removeEventListener(n, markIt); });
      takeName(win);
      takeKey(win.sessionStorage);
    }));
  }
  // 뒤로 가기 캐시 복원. 기본은 그대로 둠(원본 MPA 와 같은 복원). options.bfcache=reload 면 다시 읽음
  function watchPageshow(st) {
    st.win.addEventListener('pageshow', function (e) {
      if (!e.persisted) return;
      st.stats.bfcacheRestores++;
      if (st.cfg.options && st.cfg.options.bfcache === 'reload') st.win.location.reload();
    });
  }
  function coveredBy(done, n) {
    for (var p = n; p; p = p.parentNode) if (done.has(p)) return true;
    return false;
  }
  // 한 콜백 안 기록들. 이미 훑은 요소의 하위는 다시 훑지 않음
  function onMutations(st, list) {
    var done = new st.win.WeakSet();
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (r.type === 'attributes') { if (!coveredBy(done, r.target)) fixElement(st, r.target, true); continue; }
      for (var j = 0; j < r.addedNodes.length; j++) {
        var n = r.addedNodes[j];
        if (n.nodeType === 3 && r.target.localName === 'style') fixStyleText(st, r.target, true);
        if (n.nodeType !== 1 || coveredBy(done, n)) continue;
        fixTree(st, n, true);
        done.add(n);
      }
    }
    adoptFrames(st);
  }
  function watchTree(st, root) {
    if (st.observer) st.observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: OBSERVED_ATTRS });
  }
  function observe(st) {
    var win = st.win;
    if (!win.MutationObserver) return;
    st.observer = new win.MutationObserver(function (list) { onMutations(st, list); });
    // 쓰기 전에 켬. 쓰는 도중 도는 인라인 script 의 innerHTML 도 잡음
    watchTree(st, win.document.documentElement);
  }
  // 문서를 지켜보는 것은 섀도 나무 안을 보지 않음
  function patchShadow(st) {
    var P = st.win.Element.prototype;
    var orig = P.attachShadow;
    if (typeof orig !== 'function') return;
    P.attachShadow = function () {
      var root = orig.apply(this, arguments);
      watchTree(st, root);
      return root;
    };
  }

  // ---------- 런타임이 없는 문서 ----------

  // 앱이 연 빈 창과 빈 iframe(srcdoc 포함). 원본에서는 거기 쓴 주소가 이 페이지 기준으로 풀리므로 여기서 바꿔 줌
  function adoptDoc(st, w) {
    var doc = null;
    try { doc = w.document; } catch (e) { return; }
    if (!doc || st.docs.has(doc) || !/^about:(blank|srcdoc)/.test(doc.URL)) return;
    st.docs.set(doc, true);
    patchWrite(st, doc);
    patchHtml(st, w);
    fixTree(st, doc, false);
    watchTree(st, doc);
  }
  // window.frames[이름] 으로 바로 쓰는 앱을 위해 요소를 거치지 않고도 찾아 둠
  function adoptFrames(st) {
    for (var i = 0; i < st.win.length; i++) adoptDoc(st, st.win[i]);
  }
  function patchFrames(st) {
    var P = st.win.HTMLIFrameElement.prototype;
    var frameWindow = Object.getOwnPropertyDescriptor(P, 'contentWindow').get;
    ['contentWindow', 'contentDocument'].forEach(function (n) {
      var d = Object.getOwnPropertyDescriptor(P, n);
      Object.defineProperty(P, n, {
        configurable: true, enumerable: d.enumerable,
        get: function () { adoptDoc(st, frameWindow.call(this)); return d.get.call(this); }
      });
    });
  }
  var URL_HINT = /(?:src(?:set|doc)?|href|poster|data)\s*=|url\(|image-set\(|@import/i;
  // 안이 글인 요소. 그 내용은 태그로 보지 않음
  var RAW_TAGS = '(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript|plaintext)';
  var RAW_TEXT_RE = new RegExp('^' + RAW_TAGS + '$', 'i');
  // 주석 또는 태그. 묶음: 이름, 안이 글인 요소의 이름과 내용, 속성부터 > 까지. \3 은 그 내용만큼 나아감(없으면 0글자).
  // 되돌아가는 자리가 없어 긴 글에서 멎지 않음. plaintext 는 닫는 태그가 없어 끝까지 글
  var REST = '(?:[^>=]+|=\\s*(?:"[^"]*(?:"|$)|\'[^\']*(?:\'|$))?)*(?:>|$)';
  var TAG_RE = new RegExp(LT + '(?:!--[\\s\\S]*?(?:-->|$)|(' + RAW_TAGS + '(?=(?=[\\s/>])' + REST + '([\\s\\S]*?)(?:' + LT + '/(?!plaintext)\\2|$))|/?[a-z][^\\s/>]*)(' + REST + ')\\3)', 'gi');
  // 속성 하나. 값이 없는 것도 한 번에 읽음
  var ATTR_RE = /([^\s\/>=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>][^\s>]*))?/g;
  // 속성 값의 문자 참조. 요소 내용과 규칙이 달라(&copy=1) 속성으로 읽음. 감싼 innerHTML 을 다시 부르지 않음
  function decodeAttr(st, value) {
    if (value.indexOf('&') < 0) return value.replace(/^(["'])([\s\S]*)\1$/, '$2');
    var t = st.win.document.createElement('div');
    st.native.html.set.call(t, LT + 'i title=' + value + '>');
    return st.native.getAttribute.call(t.firstChild, 'title');
  }
  function escapeAttr(s) { return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;'); }
  function holdsUrl(tag, n) {
    return n === 'style' || isUrlAttr(tag, n) || (tag === 'script' && n === 'src') || (hasOwn(SVG_HREF, tag) && /^(xlink:)?href$/.test(n));
  }
  // 원래 글을 따로 남기지 않아도 되는지. 앱이 innerHTML 로 읽은 글에는 남긴 글이 이미 있음
  function keepsRaw(st, attrs, n, raw, val) {
    return isBuiltPageLink(val) || attrs.indexOf('data-mock-raw-' + n + '=') >= 0 || unmapAttr(st, n, val) === raw;
  }
  // live 면 바꾼 주소에서 되돌릴 수 없는 원래 글(./a.png, /a.png, style)을 자리표로 남김
  function mapWrittenAttrs(st, tag, attrs, live) {
    var seen = {}; // 같은 속성이 또 있으면 브라우저는 앞의 것만 씀
    return attrs.replace(ATTR_RE, function (m, name, value) {
      var n = name.toLowerCase();
      if (!value || seen[n] || !holdsUrl(tag, n)) return m;
      seen[n] = 1;
      var text = decodeAttr(st, value);
      var raw = filledRef(st, text);
      var val = mapAttr(st, tag, n, raw);
      if (val === text) return m;
      var out = name + '="' + escapeAttr(val) + '"';
      return !live || keepsRaw(st, attrs, n, raw, val) ? out : out + ' data-mock-raw-' + n + '="' + escapeAttr(raw) + '"';
    });
  }
  // template 을 여는 태그면 1, 닫는 태그면 -1. 섀도 나무가 되는 것은 바로 쓰이므로 세지 않음
  function templateStep(tag, rest) {
    if (/shadowrootmode/i.test(rest)) return 0;
    return tag === 'template' ? 1 : tag === '/template' ? -1 : 0;
  }
  // 글의 태그마다 주소를 바꿈. css 면 style 의 내용도(srcdoc 과, 요소에 바로 넣는 글).
  // live 는 요소에 바로 넣는 글: 원래 글을 남기고, 안 쓸 수도 있는 template 안은 그대로 둠
  function mapWritten(st, html, css, live) {
    var end = html.lastIndexOf('>') + 1;
    var depth = 0;
    return html.slice(0, end).replace(TAG_RE, function (m, name, raw, text, rest) {
      var tag = (name || '').toLowerCase();
      if (live) depth = Math.max(0, depth + templateStep(tag, rest));
      if (!tag || depth) return m;
      if (css && tag === 'style') text = mapCss(st, text);
      return LT + name + mapWrittenAttrs(st, tag, rest, live) + (text || '');
    }) + html.slice(end);
  }
  function patchWrite(st, doc) {
    ['write', 'writeln'].forEach(function (n) {
      var orig = doc[n];
      doc[n] = function () { return orig.call(doc, mapWritten(st, Array.from(arguments).join(''))); };
    });
  }
  function installDom(st) {
    patchScriptSrc(st);
    patchUrlProps(st);
    patchSetAttribute(st);
    patchSetAttributeNS(st);
    patchGetAttribute(st);
    patchRemoveAttribute(st);
    patchCtors(st);
    patchInsert(st);
    patchHtml(st, st.win);
    patchShadow(st);
    patchFrames(st);
    patchCss(st);
    patchBase(st);
    patchOpen(st);
    patchNavigate(st);
    patchForms(st);
    patchHistory(st);
    watchPageshow(st);
  }

  // ---------- 부트 ----------

  function cssItem(n) { return typeof n === 'string' ? { src: n } : (n || {}); }
  function placeBlock(mark, el, c) {
    mark.parentNode.insertBefore(el, mark);
    if (c.media) el.setAttribute('media', String(c.media));
    else el.removeAttribute('media');
  }
  function arrangeBlocks(doc, sel, want) {
    var all = doc.querySelectorAll(sel);
    if (!all.length) return;
    var byName = Object.create(null);
    for (var i = 0; i < all.length; i++) byName[all[i].getAttribute('data-src')] = all[i];
    var mark = doc.createTextNode('');
    all[0].parentNode.insertBefore(mark, all[0]);
    var on = [];
    var alt = [];
    (want || []).forEach(function (n) {
      var c = cssItem(n);
      var el = byName[c.src];
      if (!el || on.indexOf(el) >= 0) return;
      placeBlock(mark, el, c);
      on.push(el);
      if (c.alternate) alt.push(el);
    });
    mark.parentNode.removeChild(mark);
    for (var k = 0; k < all.length; k++) all[k].disabled = on.indexOf(all[k]) < 0 || alt.indexOf(all[k]) >= 0;
  }
  function hasPlaceholder(el) {
    var at = el.attributes;
    for (var i = 0; i < at.length; i++) if (at[i].name.indexOf('data-mock-') === 0) return true;
    return false;
  }
  // 자리표 채우기. 원래 속성이 이미 있으면 건드리지 않음(되풀이 안전). 한 번 본 요소는 앱이 속성을 지워도 다시 채우지 않음
  function fillOne(st, el) {
    if (st.filled.has(el) || !hasPlaceholder(el)) return;
    st.filled.set(el, true);
    var g = st.native.getAttribute;
    var s = st.native.setAttribute;
    var sp = g.call(el, 'data-mock-src');
    // 원래 글을 늘 남김. 속성을 옮기기만 하는 앱에서 옛 요소의 원래 글이 남아 읽히는 일을 막음
    var keepRaw = function (a, p) { if (g.call(el, 'data-mock-raw-' + a) === null) s.call(el, 'data-mock-raw-' + a, p); };
    if (sp !== null && g.call(el, 'src') === null) {
      s.call(el, 'src', asset(st, sp));
      keepRaw('src', sp);
    }
    PH_ATTRS.forEach(function (a) {
      var p = g.call(el, 'data-mock-res-' + a);
      if (p === null || g.call(el, a) !== null) return;
      s.call(el, a, placeholderValue(st, a, p));
      keepRaw(a, p);
      if (a === 'href' && el.hasAttribute('download') && !g.call(el, 'download')) s.call(el, 'download', baseName(p));
    });
  }
  // querySelectorAll 은 template 안을 보지 않음. 안 쓸 수도 있는 요소라 자리표만 채우고 놓친 파일은 세지 않음
  function fillTemplates(st, root) {
    var list = root.querySelectorAll('template');
    for (var i = 0; i < list.length; i++) {
      var inside = list[i].content;
      if (!inside) continue; // SVG 안의 template
      var els = inside.querySelectorAll(FIX_SEL);
      for (var k = 0; k < els.length; k++) fillOne(st, els[k]);
      fillTemplates(st, inside);
    }
  }
  function attrString(el) {
    var s = '';
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i];
      s += ' ' + a.name + '="' + escapeAttr(a.value) + '"';
    }
    return s;
  }
  function headHtml(d) {
    var out = '';
    var n = d.head.childNodes;
    for (var i = 0; i < n.length; i++) {
      var c = n[i];
      if (c.nodeType === 3) { out += c.data; continue; }
      if (c.nodeType !== 1) continue;
      var tag = c.localName;
      if (tag === 'title' || (tag === 'meta' && c.hasAttribute('charset'))) continue;
      out += c.outerHTML;
    }
    return out;
  }
  // 블록 정리와 페이지 틀 풀기. 쓸 HTML 을 돌려줌
  function prepareDocument(st) {
    var doc = st.win.document;
    var page = st.cfg.pages[st.pagePath] || {};
    arrangeBlocks(doc, 'style[data-src]:not([data-role])', page.css);
    arrangeBlocks(doc, 'style[data-role="mock-assets"][data-src]', page.css);
    if (!hasOwn(st.tpls, st.pagePath)) throw new Error('mock-runtime: 페이지 틀 없음 ' + st.pagePath);
    var d = new st.win.DOMParser().parseFromString(unescapeText(st.tpls[st.pagePath].textContent), 'text/html');
    var ha = d.documentElement.attributes;
    for (var i = 0; i < ha.length; i++) st.native.setAttribute.call(doc.documentElement, ha[i].name, ha[i].value);
    doc.title = d.title;
    // 실제 문서에서 noscript 안은 글이라 요소가 아님. 거짓 놓침이 없도록 건너뜀
    var skip = new st.win.WeakSet();
    var nos = d.querySelectorAll('noscript *');
    for (var k = 0; k < nos.length; k++) skip.add(nos[k]);
    fixTree(st, d, false, skip);
    fillTemplates(st, d);
    return headHtml(d) + LT + 'body' + attrString(d.body) + '>' + d.body.innerHTML;
  }
  // 디자인 블록과 짝인 자료 블록의 요소. 경로 -> {css, assets}
  function designOf(doc) {
    var out = Object.create(null);
    var list = doc.querySelectorAll('style[data-src]');
    for (var i = 0; i < list.length; i++) {
      var p = list[i].getAttribute('data-src');
      if (!out[p]) out[p] = {};
      out[p][list[i].hasAttribute('data-role') ? 'assets' : 'css'] = list[i];
    }
    return out;
  }
  function designCopies(st) {
    var win = st.win;
    return Array.prototype.filter.call(win.document.styleSheets, function (s) {
      return hasOwn(st.design, st.blobPaths[s.href]) && !s.disabled && (!s.media.mediaText || win.matchMedia(s.media.mediaText).matches);
    }).map(function (s) { var p = st.blobPaths[s.href]; return { sheet: s, blocks: cssImportsOf(st, p).concat(p) }; });
  }
  // 주소를 푸는 기준. srcdoc 과 빈 창에 쓴 문서의 기준은 부모 문서의 주소
  function baseHref(win) {
    var h = win.location.href;
    if (!/^about:/.test(h)) return h;
    return /^(file|https?):/.test(win.document.baseURI) ? win.document.baseURI : 'file:///mock.html';
  }
  // 내장 파일(file)이나 페이지 틀(page) 블록의 요소. 경로 -> 요소
  function blocksOf(doc, kind) {
    var out = Object.create(null);
    var list = doc.querySelectorAll('script[type="text/x-mock-' + kind + '"]');
    for (var i = 0; i < list.length; i++) out[list[i].getAttribute('data-path')] = list[i];
    return out;
  }
  function stateFromDocument(win) {
    var doc = win.document;
    var cfgEl = doc.getElementById('mock-config');
    if (!cfgEl) throw new Error('mock-runtime: 설정 블록 없음');
    var cfg = JSON.parse(unescapeText(cfgEl.textContent));
    var st = createState(win, cfg, blocksOf(doc, 'file'), baseHref(win));
    st.tpls = blocksOf(doc, 'page');
    if (/^about:srcdoc/.test(win.location.href)) {
      st.home = stripQuery(win.location.href);
      st.frameBase = stripHash(doc.baseURI);
    }
    st.design = designOf(doc);
    st.pagePath = bootPage(win, cfg);
    st.base = (cfg.pages[st.pagePath] || {}).base;
    return st;
  }
  function publish(st, pub) {
    pub.config = st.cfg;
    pub.page = { path: st.pagePath, virtualUrl: pageUrl(st) };
    pub.vroot = st.vroot;
    pub.fileUrl = st.fileUrl;
    pub.misses = st.misses;
    pub.nativeMisses = st.nativeMisses;
    pub.stats = st.stats;
    pub.nearest = st.nearest;
    pub.clock = st.clock;
    pub.asset = function (p) { return asset(st, p); };
    pub.designCopies = function () { return designCopies(st); };
    pub.fileText = function (p) { var b = fileBody(st, p); return typeof b === 'string' ? b : null; };
  }
  // 설정 storage 를 저장소에 미리 채움
  function seedOne(st, area, key, value) {
    try {
      var s = st.win[area + 'Storage'];
      if (s.getItem(key) === null) s.setItem(key, value);
    } catch (e) {
      record(st, st.misses, 'storage', 'SET', key, { area: area, reason: String((e && e.name) || e) });
    }
  }
  function seedStorage(st) {
    var cfg = st.cfg.storage;
    if (!cfg) return;
    ['local', 'session'].forEach(function (area) {
      var list = cfg[area] || {};
      Object.keys(list).forEach(function (k) { seedOne(st, area, k, String(list[k])); });
    });
  }
  function boot(win, pub) {
    if (carrySession(win)) return;
    var st = stateFromDocument(win);
    seedStorage(st);
    var html = prepareDocument(st);
    installNet(st);
    installDom(st);
    publish(st, pub);
    observe(st);
    var write = win.document.write;
    patchWrite(st, win.document);
    write.call(win.document, html);
  }
  function makePublic(win) {
    var pub = {
      version: VERSION, config: null, page: null, vroot: null, fileUrl: null, clock: null,
      misses: [], nativeMisses: [], stats: {}, nearest: [],
      asset: function () { throw new Error('mock-runtime: boot 전'); },
      designCopies: function () { return []; },
      fileText: function () { return null; }
    };
    pub.boot = function () { if (!pub.config) boot(win, pub); };
    return pub;
  }

  var api = {
    VERSION: VERSION, keyOf: keyOf, sortQuery: sortQuery, pickNearest: pickNearest, queryDistance: queryDistance,
    escapeText: escapeText, unescapeText: unescapeText, normalizeVirtual: normalizeVirtual,
    pageFromLocation: pageFromLocation, pageLink: pageLink, virtualPageUrl: virtualPageUrl,
    classifyMiss: classifyMiss, apiPrefixesOf: apiPrefixesOf, makeClock: makeClock,
    routeTable: routeTable, lookupRoute: lookupRoute, mapWritten: mapWritten,
    wireHeader: wireHeader, statusTextOf: statusTextOf, mapCssTokens: mapCssTokens, mapCssUrls: mapCssUrls, mapSrcset: mapSrcset, arrangeBlocks: arrangeBlocks,
    createState: createState, seedStorage: seedStorage, installNet: installNet,
    mapUrl: mapUrl, mapCss: mapCss, asset: asset, mapNav: mapNav, patchOpen: patchOpen, patchNavigate: patchNavigate
  };
  if (mod && mod.exports) { mod.exports = api; return; }
  if (root) root.__mock = makePublic(root);
})(typeof window !== 'undefined' ? window : null, typeof module !== 'undefined' ? module : null);
