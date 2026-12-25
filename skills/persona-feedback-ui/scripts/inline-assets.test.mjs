// inline-assets.test.mjs: putting the files of a mock into its HTML. No browser is needed here; preflight.test.mjs runs the
// result in one.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { inlineAssets, mimeOf } from './lib/inline-assets.mjs';

const URL_ = 'http://127.0.0.1:5000/', SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>', B64 = Buffer.from(SVG).toString('base64');
const DATA = `data:image/svg+xml;base64,${B64}`;
let top, root;
before(() => {
  top = mkdtempSync(join(tmpdir(), 'pf-inline-'));
  root = join(top, 'mock');
  mkdirSync(join(root, 'img'), { recursive: true });
  writeFileSync(join(root, 'img', 'a.svg'), SVG);
  writeFileSync(join(top, 'secret.svg'), SVG);
});
after(() => rmSync(top, { recursive: true, force: true }));
const filesOf = (map) => new Map(Object.entries(map).map(([ref, [kind, text]]) => [new URL(ref, URL_).href, { kind, data: Buffer.from(text) }]));
const inline = (html, map = {}, options = {}) => inlineAssets(html, { url: URL_, files: filesOf(map), root: null, ...options });
const kinds = (r) => r.transforms.map((t) => `${t.kind} ${t.ref}`);

test('a page without files stays as it is', () => {
  const page = `<!doctype html><link rel="icon" href="data:,"><style>a{background:url(#x)}</style><a href="b.png">b.png</a><script>const s = "</" + "script>", t = 'a.svg';</script>`;
  const r = inline(page);
  assert.equal(r.html, page);
  assert.deepEqual([r.transforms, r.left, r.used.size], [[], [], 0]);
});

test('CSS becomes a style element: imports in place, pictures resolved against the CSS file, </style kept harmless', () => {
  const r = inline('<link rel="stylesheet" media="print" href="css/a.css?v=1&amp;w=2" integrity="x">', {
    'css/a.css?v=1&w=2': ['css', '\uFEFF@import "b.css"; .a{background:url(../img/p.svg)} .b::after{content:"</style>"}'], 'css/b.css': ['css', '@import url(a.css?v=1&w=2);.imported{color:red}'], 'img/p.svg': ['img', SVG] });
  assert.equal(r.html, `<style media="print">\n.imported{color:red} .a{background:url("${DATA}")} .b::after{content:"<\\/style>"}\n</style>`);
  assert.deepEqual(kinds(r), ['inline-css css/a.css', 'inline-css css/b.css', 'data-uri img/p.svg']);
  assert.match(r.transforms[0].sha256, /^[0-9a-f]{64}$/);
  const lost = inline('<link rel="stylesheet" href="gone.css">');
  assert.deepEqual([lost.html, lost.left], ['<link rel="stylesheet" href="gone.css">', [{ kind: 'css', ref: 'gone.css' }]]);
});

test('CSS: comments and strings are no rules, an address may hold spaces and semicolons', () => {
  const css = '/* @import "b.css"; url(b.svg) */ a::after{content:"url(b.svg) @import \'b.css\';"} /* open url(b.svg)', b = { 'b.css': ['css', '/* own */ p{color:red}'], 'b.svg': ['img', SVG] };
  const kept = inline(`<style>${css}</style>`, b);
  assert.deepEqual([kept.html, kept.transforms, kept.left], [`<style>${css}</style>`, [], []]);
  const used = inline('<style>/* x */ @import "b.css"; i{background:url( "b.svg" )} @import url(\'b.css\')</style>', b);
  assert.equal(used.html, `<style>/* x */ /* own */ p{color:red} i{background:url("${DATA}")} /* own */ p{color:red}</style>`);
  const font = 'https://fonts.example/css2?f=A:wght@400;700&display=swap', files = { [font]: ['css', 'p{color:red}'], 'img/내 사진.svg': ['img', SVG] };
  for (const rule of [`@import "${font}";`, `@import '${font}';`, `@import url("${font}");`, `@import url(${font});`]) assert.equal(inline(`<style>${rule}</style>`, files).html, '<style>p{color:red}</style>', rule);
  for (const [rest, made] of [['print', '@media print{p{color:red}\n}'], ['layer', '@layer {p{color:red}\n}'], ['layered', '@media layered{p{color:red}\n}'], ['layer(a.b) supports(not (display:grid)) screen and (min-width:1px)', '@media screen and (min-width:1px){@supports (not (display:grid)){@layer a.b{p{color:red}\n}\n}\n}']]) {
    assert.equal(inline(`<style>@import "${font}" ${rest};</style>`, files).html, `<style>${made}</style>`, rest);
  }
  assert.equal(inline('<style>i{background:url("img/내 사진.svg")}</style>', files).html, `<style>i{background:url("${DATA}")}</style>`);
});

test('CSS: a picture or font of many megabytes in quotes does not stop the reading, and what follows it is still read', () => {
  const big = 'A'.repeat(16e6), b = { 'b.svg': ['img', SVG] };
  for (const q of ['"', "'"]) {
    const css = (ref) => `@font-face{font-family:f;src:url(${q}data:font/ttf;base64,${big}${q})} a{background:url(${q}data:image/png;base64,${big}${q})} a::after{content:${q}\\${q} url(b.svg)${q}} i{background:url(${ref})}`;
    assert.ok(inline(`<style>${css('b.svg')}</style>`, b).html === `<style>${css(`"${DATA}"`)}</style>`, `style element, ${q}`);
  }
  const attribute = (ref) => `<p style="background:url('data:image/png;base64,${big}'),url(${ref})">x</p>`;
  assert.ok(inline(attribute('b.svg'), b).html === attribute(`'${DATA}'`), 'style attribute');
});

test('a sheet that is switched off stays a link that can be switched on, with its rules readable', () => {
  const r = inline('<link rel="stylesheet" href="d.css" disabled integrity="x"><link rel="alternate stylesheet" title="d" href="d.css"><link rel="stylesheet" href="d.css">', { 'd.css': ['css', 'p{color:red}\na::after{content:"&"}'] });
  const address = 'data:text/css;charset=utf-8,p{color:red}%0Aa::after{content:%22&amp;%22}';
  assert.equal(r.html, `<link rel="stylesheet" href="${address}" disabled><link rel="alternate stylesheet" title="d" href="${address}"><style>\np{color:red}\na::after{content:"&"}\n</style>`);
});

test('of a web font only the parts that a screen loaded stay', () => {
  const face = (ref, range) => `@font-face{font-family:F;src:url(${ref}) format('woff2');unicode-range:${range}}`;
  const r = inline('<link rel="preconnect" href="https://fonts.example/"><link href="https://fonts.example/f.css" rel="stylesheet">', {
    'https://fonts.example/f.css': ['css', `${face('/1.woff2', 'U+0-FF')}${face('/2.woff2', 'U+AC00-D7A3')}`], 'https://fonts.example/1.woff2': ['font', 'wOF2data'] });
  assert.match(r.html, /url\("data:font\/woff2;base64,[^"]+"\) format\('woff2'\);unicode-range:U\+0-FF/);
  assert.doesNotMatch(r.html, /U\+AC00|fonts\.example/);
  assert.deepEqual(kinds(r).filter((k) => /^drop/.test(k)), ['drop-link https://fonts.example/', 'drop-font /2.woff2']);
  const local = inline(`<style>${face('/2.woff2', 'U+0')}@font-face{font-family:G;src:local("G"),url(/3.woff2)}</style>`).html;
  assert.equal(local, '<style>@font-face{font-family:G;src:local("G")}</style>');
});

test('scripts: attributes stay, deferred ones move to the end in order, </script and <head> in strings survive', () => {
  const js = 'const x = "</script><head>";';
  const r = inline('<head><script defer src="one.js"></script><script id="k" src="two.js" crossorigin></script></head><body><p>a</p><script async src="three.js"></script></body>',
    { 'one.js': ['js', '1'], 'two.js': ['js', js], 'three.js': ['js', '3'] });
  assert.equal(r.html, '<head><script id="k">\nconst x = "\\x3c/script><head>";\n</script></head><body><p>a</p><script>\n1\n</script>\n<script>\n3\n</script>\n</body>');
  const lost = inline('<script src="https://cdn.example/x.js"></script>');
  assert.deepEqual(lost.left, [{ kind: 'js', ref: 'https://cdn.example/x.js' }]);
  assert.match(lost.html, /src=/);
});

test('a deferred script behind a module keeps its place and waits for it; one before a module, or behind an async one, moves as usual', () => {
  const files = { 'm.js': ['js', '1'], 'two.js': ['js', 'say("둘 & 셋");\n'] }, two = '<script id="k" defer src="two.js" crossorigin></script>', module = '<script type="module" src="m.js"></script>', inlined = '<script type="module">\n1\n</script>';
  const moved = '<script id="k">\nsay("둘 & 셋");\n\n</script>\n';
  assert.equal(inline(`<body>${module}${two}</body>`, files).html, `<body>${inlined}<script id="k" defer src="data:text/javascript;charset=utf-8,say(%22둘 &amp; 셋%22);%0A"></script></body>`);
  assert.equal(inline(`<body>${two}${module}</body>`, files).html, `<body>${inlined}${moved}</body>`);
  assert.equal(inline(`<body>${module.replace(' src', ' async src')}${two}</body>`, files).html, `<body>${inlined}${moved}</body>`);
});

test('an address that counts from a module is read beside the module; a text with the same letters is not', () => {
  const js = "const a = new URL('./logo.svg', import.meta.url), b = new URL( \"none.svg\", import.meta.url), c = './logo.svg', d = new URL('./logo.svg', base);";
  const r = inline('<script type="module" src="js/app.js"></script>', { 'js/app.js': ['js', js], 'js/logo.svg': ['img', SVG] });
  assert.equal(r.html, `<script type="module">\n${js.replace("'./logo.svg'", `'${DATA}'`)}\n</script>`);
  assert.deepEqual([[...r.used].map((u) => u.slice(URL_.length)), r.left], [['js/app.js', 'js/logo.svg'], []]);
});

test('a background attribute is a picture where browsers read it so', () => {
  const r = inline('<body background="img/a.svg"><table><tr><td background="img/a.svg"></td></tr></table><x-a background="img/a.svg"></x-a></body>', {}, { root });
  assert.equal(r.html, `<body background="${DATA}"><table><tr><td background="${DATA}"></td></tr></table><x-a background="img/a.svg"></x-a></body>`);
});

test('a loaded picture is exchanged in script text, the same word elsewhere is not', () => {
  const page = `<script>const card = \`<img src="logo.svg">\`; const s = '<i style="background:url(logo.svg)">', q = "<img src=\\"logo.svg\\">"; const name = 'other.svg'; // logo.svg stays</script>`;
  const r = inline(page, { 'logo.svg': ['img', SVG] });
  assert.equal(r.html, page.replace('src="logo.svg"', `src="${DATA}"`).replace('url(logo.svg)', `url(${DATA})`).replace('\\"logo.svg\\"', `\\"${DATA}\\"`));
  assert.equal(inline(page).html, page);
});

test('a script that a script loads stays readable, runs the same in every kind of string, and may name itself', () => {
  const js = 'const a = \'첫째 화면\', b = `${a} 100%`, c = "\\n#";\n// one.js \'one.js\'\nreturn a + b + c;';
  const r = inline('<script>x("one.js", \'one.js\', `one.js`)</script>', { 'one.js': ['js', js] }), found = [...r.html.matchAll(/(["'`])(data:text\/javascript;charset=utf-8,.*?)\1/g)].map((m) => m[2]);
  assert.equal(found.length, 3);
  for (const address of found) {
    assert.match(address, /첫째 화면/);
    assert.doesNotMatch(address, /["'`$\\<\n]/);
    assert.equal(decodeURIComponent(address.slice(address.indexOf(',') + 1)), js);
  }
});

test('addresses with spaces, in data attributes, in handlers and in a srcset without spaces are exchanged when a replay loaded the file', () => {
  const files = { 'img/my photo.svg': ['img', SVG], 'a.svg': ['img', SVG], 'b.svg': ['img', SVG] };
  const cases = [
    [`<script>m.innerHTML = '<img src="img/my photo.svg">';</script>`, `<script>m.innerHTML = '<img src="${DATA}">';</script>`],
    ['<img data-src="img/my photo.svg">', `<img data-src="${DATA}">`],
    [`<i data-all='{"one":"a.svg","n":1}'>`, `<i data-all="{&quot;one&quot;:&quot;${DATA}&quot;,&quot;n&quot;:1}">`],
    [`<b onclick="if (a &amp;&amp; b) i.src='a.svg'">`, `<b onclick="if (a &amp;&amp; b) i.src='${DATA}'">`],
    [`<a href="javascript:show('a.svg')">`, `<a href="javascript:show('${DATA}')">`],
    ['<img srcset="a.svg 1x,b.svg 2x">', `<img srcset="${DATA} 1x,${DATA} 2x">`],
    ['<img srcset="a.svg, b.svg 2x">', `<img srcset="${DATA}, ${DATA} 2x">`],
    ['<img data-srcset="a.svg 1x,b.svg 2x">', `<img data-srcset="${DATA} 1x,${DATA} 2x">`]];
  for (const [page, made] of cases) {
    assert.equal(inline(page, files).html, made);
    if (!/ srcset/.test(page)) assert.deepEqual([inline(page).html, inline(page).left], [page, []], 'not loaded, so it may be a plain text');
  }
  assert.equal(inline('<img srcset="a.svg 1x,gone.svg 2x">', files).html, `<img srcset="${DATA} 1x,gone.svg 2x">`);
});

test('a drawing that <use> shows goes into the page once, with ids of its own', () => {
  const drawing = '<?xml version="1.0"?><!-- set --><svg xmlns="http://www.w3.org/2000/svg"><style><![CDATA[/* x{} */.a, .a .b{fill:url(#g);width:.5px}]]></style><linearGradient id="g" class="a b"/><symbol id="home"><use xlink:href="#dot"/><path fill="#abc"/></symbol><circle id="dot"/></svg>';
  const files = { 'icons.svg': ['img', drawing] }, set = filesOf(files);
  set.get(`${URL_}icons.svg`).sprite = true;
  const page = `<body><p id="home"><svg><use href="icons.svg#home"/><use xlink:href="icons.svg#dot"></use><use href="#own"/></svg></p><i data-i="icons.svg#home"></i><script>const a = \`<use href="icons.svg#\${n}">\`, b = 'icons.svg#' + n, c = "<use href=icons.svg#home>";</script></body>`;
  const r = inline(page, {}, { files: set });
  assert.equal(r.html, `<body><p id="home"><svg><use href="#pf-sprite1-home"/><use xlink:href="#pf-sprite1-dot"></use><use href="#own"/></svg></p><i data-i="#pf-sprite1-home"></i><script>const a = \`<use href="#pf-sprite1-\${n}">\`, b = '#pf-sprite1-' + n, c = "<use href=#pf-sprite1-home>";</script><svg data-pf-sprite aria-hidden="true" width="0" height="0" style="position:absolute;width:0;height:0;margin:0;padding:0;border:0"><svg xmlns="http://www.w3.org/2000/svg"><style>.pf-sprite1-a, .pf-sprite1-a .pf-sprite1-b{fill:url(#pf-sprite1-g);width:.5px}</style><linearGradient id="pf-sprite1-g" class="pf-sprite1-a pf-sprite1-b"/><symbol id="pf-sprite1-home"><use xlink:href="#pf-sprite1-dot"/><path fill="#abc"/></symbol><circle id="pf-sprite1-dot"/></svg></svg>\n</body>`);
  assert.deepEqual([kinds(r), r.left], [['inline-sprite icons.svg'], []]);
  // an address in parts, a drawing that is only an image, one that runs code or colors other elements, one that is not there
  const parts = "<script>const S = 'icons.svg'; x = `${S}#home`;</script>", image = `<img src="icons.svg#home"><script>i.src = 'icons.svg#home'</script>`;
  assert.equal(inline(parts, {}, { files: set }).html, parts);
  assert.doesNotMatch(inline(image, files).html, /pf-sprite|"icons/);
  const use = '<svg><use href="icons.svg#home"/></svg>', lost = [{ kind: 'img', ref: 'icons.svg' }];
  for (const none of [{}, { 'icons.svg': ['img', '<svg><script>x()</script></svg>'] }, { 'icons.svg': ['img', '<svg><style>.a{} path{fill:red}</style><path class="a"/></svg>'] }]) { const kept = inline(use, none); assert.deepEqual([kept.html, kept.left], [use, lost]); }
});

test('a picture in a frame is put in, another page is not', () => {
  assert.equal(inline('<iframe src="img/a.svg"></iframe>', {}, { root }).html, `<iframe src="${DATA}"></iframe>`);
  const page = '<iframe src="https://example.com/map"></iframe><iframe src="view"></iframe>', r = inline(page, {}, { root });
  assert.deepEqual([r.html, r.left], [page, []]);
});

test('files named in HTML or CSS are read from the folder of the mock, never from outside of it', () => {
  const page = '<img srcset="img/a.svg 1x, /img/a.svg 2x" src="img/a.svg"><div style="background:url(&quot;img/a.svg&quot;)"></div><style>a:hover{background:url(img/a.svg)}</style><img src="img/none.svg">';
  const r = inline(page, {}, { root });
  assert.equal(r.html, `<img srcset="${DATA} 1x, ${DATA} 2x" src="${DATA}"><div style="background:url('${DATA}')"></div><style>a:hover{background:url("${DATA}")}</style><img src="img/none.svg">`);
  assert.deepEqual(r.left, [{ kind: 'img', ref: 'img/none.svg' }]);
  const outside = inline('<img src="..%2fsecret.svg"><img src="../secret.svg">', {}, { root });
  assert.equal(outside.used.size, 0);
  assert.doesNotMatch(outside.html, /data:/);
});

test('modules get one import map, also when they import each other or come from the map of the page', () => {
  const r = inline('<head><script type="importmap">{"imports":{"lib":"https://cdn.example/lib.js","more/":"https://cdn.example/more/","other":"./x"}}</script></head><script type="module" src="main.js"></script>', {
    'main.js': ['js', "import { a } from './a.js'; import lib from 'lib'; import 'more/z.js'; import('./a.js');"],
    'a.js': ['js', "import { b } from './b.js'; export const a = '글\\n';"], 'b.js': ['js', "export * from './a.js';"],
    'https://cdn.example/lib.js': ['js', "export default 'l' // 100%\n"], 'https://cdn.example/more/z.js': ['js', "import '/lib.js';"] });
  const map = JSON.parse(/importmap">([^<]*)</.exec(r.html)[1]).imports, code = (name) => decodeURIComponent(map[name].slice(map[name].indexOf(',') + 1));
  assert.match(r.html, /<script type="module">\nimport \{ a \} from 'pf\/a\.js'; import lib from 'lib'; import 'more\/z\.js'; import\('pf\/a\.js'\);\n<\/script>/);
  assert.match(code('pf/a.js'), /from 'pf\/b\.js'; export const a = '글\\n'/);
  assert.match(map['pf/a.js'], /글/, 'the text can still be found in the source');
  assert.equal(code('pf/b.js'), "export * from 'pf/a.js';");
  assert.equal(code('lib'), "export default 'l' // 100%\n");
  assert.equal(code('more/z.js'), "import 'pf/cdn.example/lib.js';");
  assert.equal(map.lib, map['pf/cdn.example/lib.js']);
  assert.equal(map.other, './x');
  assert.equal(map['more/'], undefined);
  const alone = inline('<p></p><script type="module">import "./gone.js"</script>');
  assert.match(alone.html, /import "\.\/gone\.js"/);
});

test('the kind of a file is read from its first bytes', () => {
  const of = (s) => mimeOf(Buffer.from(s, 'latin1'));
  assert.deepEqual([of('\x89PNG\r\n'), of('\xff\xd8\xff'), of('GIF89a'), of('RIFF1234WEBP'), of('<?xml version="1.0"?><svg>'), of('OTTO'), of('text')],
    ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'font/otf', 'application/octet-stream']);
});
