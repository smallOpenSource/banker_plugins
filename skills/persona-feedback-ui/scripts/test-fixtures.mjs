// Mocks that the tests build in a temp folder instead of shipping them: a minified framework bundle, a page packed as
// base64, and a page whose JSX is turned into JavaScript in the browser. Each page renders without a network.
//   const dir = fixtureDir();  const html = writeBundledMock(dir);  ...  rmSync(dir, { recursive: true, force: true });
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A new empty folder; the caller removes it. */
export const fixtureDir = () => mkdtempSync(join(tmpdir(), 'pf-fixture-'));

function put(dir, name, text) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, text, { flag: 'wx' });
  return file;
}

const page = (title, body) => `<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body>
${body}
</body>
</html>
`;

/** One minified line of a framework runtime, its modules and the screen, as a bundler writes it. */
export function writeBundledMock(dir) {
  const modules = Array.from({ length: 400 }, (_, i) => `${1000 + i}:(e,t,n)=>{"use strict";Object.defineProperty(t,"__esModule",{value:!0}),t.a${i}=void 0;const r=n(${i ? 999 + i : 9000});t.a${i}=(e,t)=>r.h?r.h("i",{key:e,className:"c${i}"},t):null}`).join(',');
  const runtime = '9000:(e,t)=>{"use strict";const n=Symbol.for("react.element");t.h=(e,t,...r)=>({$$typeof:n,type:e,props:{...t,children:r.flat()}});const r=e=>{if(null==e||!1===e)return document.createTextNode("");if("object"!=typeof e)return document.createTextNode(e);if("function"==typeof e.type)return r(e.type(e.props));const t=document.createElement(e.type);for(const[n,r]of Object.entries(e.props))"children"===n||"key"===n||("onClick"===n?t.addEventListener("click",r):"className"===n?t.className=r:t.setAttribute(n,r));return t.append(...e.props.children.map(r)),t};t.m=(e,t)=>e.replaceChildren(r(t))}';
  const app = '1:(e,t,n)=>{"use strict";const r=n(9000);n(1399);let o=0;const i=document.getElementById("root"),c=()=>r.m(i,r.h("main",null,r.h("h1",null,"물품 목록"),r.h("ul",null,["연필","공책","가위"].map(e=>r.h("li",null,e))),r.h("button",{onClick:()=>{o++,c()}},`담기 ${o}`)));c()}';
  const bundle = `(()=>{var e={${modules},${runtime},${app}},t={};function n(r){var o=t[r];if(void 0!==o)return o.exports;var i=t[r]={exports:{}};return e[r](i,i.exports,n),i.exports}n(1)})();`;
  return put(dir, 'bundled.html', page('물품 목록', `<div id="root"></div>\n<script>/*! For license information please see main.js.LICENSE */\n${bundle}</script>`));
}

/** A design tool export: the whole page sits in the file as base64 and a loader writes it out. */
export function writeBase64Mock(dir) {
  const inner = page('물품 목록', `<main><h1>물품 목록</h1><ul>${'<li>연필</li><li>공책</li><li>가위</li>'.repeat(20)}</ul><button>담기 0</button></main>
<script>let n = 0; document.querySelector('button').onclick = (e) => { e.target.textContent = '담기 ' + (++n); };</script>`);
  return put(dir, 'packed.html', page('불러오는 중', `<script type="application/octet-stream" id="packed">${Buffer.from(inner).toString('base64')}</script>
<script>
const bytes = Uint8Array.from(atob(document.getElementById('packed').textContent), (c) => c.charCodeAt(0));
document.open(); document.write(new TextDecoder().decode(bytes)); document.close();
</script>`));
}

// Just enough of a view library and of a JSX compiler for the page below: elements, attributes, {expressions} and text.
const VIEW = `const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) });
let redraw = () => {}, slots = [], slot = 0;
function useState(first) {
  const i = slot++;
  if (!(i in slots)) slots[i] = first;
  return [slots[i], (value) => { slots[i] = value; redraw(); }];
}
function toNode(v) {
  if (v === null || v === undefined || v === false) return document.createTextNode('');
  if (typeof v !== 'object') return document.createTextNode(v);
  if (typeof v.type === 'function') return toNode(v.type({ ...v.props, children: v.children }));
  const el = document.createElement(v.type);
  for (const [name, value] of Object.entries(v.props)) {
    if (name.startsWith('on')) el.addEventListener(name.slice(2).toLowerCase(), value);
    else if (name !== 'key') el.setAttribute(name === 'className' ? 'class' : name, value);
  }
  el.append(...v.children.map(toNode));
  return el;
}
function mount(App, root) { redraw = () => { slot = 0; root.replaceChildren(toNode(h(App))); }; redraw(); }
`;
const COMPILER = `function compileJsx(src) {
  let i = 0;
  const word = () => { const m = /^[\\w-]+/.exec(src.slice(i)); i += m[0].length; return m[0]; };
  const space = () => { while (/\\s/.test(src[i])) i++; };
  function braces() {
    let out = '';
    i++;
    while (src[i] !== '}') out += src[i] === '{' ? '{' + braces() + '}' : /^<[A-Za-z]/.test(src.slice(i, i + 2)) ? element() : src[i++];
    i++;
    return out;
  }
  function element() {
    i++;
    const tag = word(), props = [], children = [];
    for (space(); src[i] !== '>' && src[i] !== '/'; space()) {
      const name = word();
      i++;
      if (src[i] === '{') props.push(JSON.stringify(name) + ': ' + braces());
      else { const end = src.indexOf('"', i + 1); props.push(JSON.stringify(name) + ': ' + src.slice(i, end + 1)); i = end + 1; }
    }
    const type = /^[A-Z]/.test(tag) ? tag : JSON.stringify(tag);
    if (src[i] === '/') { i += 2; return 'h(' + type + ', {' + props + '})'; }
    i++;
    while (!src.startsWith('</', i)) {
      if (src[i] === '{') children.push(braces());
      else if (src[i] === '<') children.push(element());
      else { let text = ''; while (src[i] !== '<' && src[i] !== '{') text += src[i++]; if (text.trim()) children.push(JSON.stringify(text.replace(/\\s*\\n\\s*/g, ''))); }
    }
    i = src.indexOf('>', i) + 1;
    return 'h(' + [type, '{' + props + '}', ...children].join(', ') + ')';
  }
  let out = '';
  while (i < src.length) out += /^<[A-Za-z]/.test(src.slice(i, i + 2)) ? element() : src[i++];
  return out;
}
addEventListener('DOMContentLoaded', () => {
  for (const s of document.querySelectorAll('script[type="text/babel"]')) {
    const js = document.createElement('script');
    js.textContent = compileJsx(s.textContent);
    document.body.append(js);
  }
});
`;

/** Readable JSX in the page, compiled in the browser. The two libraries stand beside it as files. */
export function writeJsxMock(dir) {
  put(dir, 'view.js', VIEW);
  put(dir, 'jsx.js', COMPILER);
  return put(dir, 'jsx.html', page('물품 목록', `<div id="root"></div>
<script src="view.js"></script>
<script src="jsx.js"></script>
<script type="text/babel">
const ITEMS = ['연필', '공책', '가위'];

function Row({ name, onPick }) {
  return <li className="row"><span>{name}</span> <button onClick={onPick}>담기</button></li>;
}

function App() {
  const [picked, setPicked] = useState([]);
  return (
    <main>
      <h1>물품 목록</h1>
      <ul>{ITEMS.map((name) => <Row name={name} onPick={() => setPicked([...picked, name])} />)}</ul>
      <p id="picked">담은 물품 {picked.length}개</p>
      {picked.length > 0 && <button id="reset" onClick={() => setPicked([])}>비우기</button>}
    </main>
  );
}

mount(App, document.getElementById('root'));
</script>`));
}
