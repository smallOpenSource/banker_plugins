// 읽은 문서를 html 하나로. 글꼴, 그림, 스크립트가 모두 파일 안에 들어감
import fs from 'node:fs';
import path from 'node:path';
import { esc, HERE, MARK, readText } from './common.mjs';
import { flowHtml } from './flow.mjs';
import { highlight } from './hl.mjs';
import { nodes } from './parse.mjs';
import { bare, inline, titleOf } from './prose.mjs';
import { expand, isBlank, keysIn, KINDS_FILE, shownKeys, spans } from './values.mjs';

const page = (f) => readText(path.join(HERE, 'page', f));
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#14213A"/><path d="M7 9l7 7-7 7" fill="none" stroke="#FFC23D" stroke-width="4"/><path d="M17 22h9v3h-9z" fill="#fff"/></svg>';
const DOWN = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 4l4 4 4-4"/></svg>';
const UP = '<button type="button" id="top"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M8 14V3M3 8l5-5 5 5"/></svg>맨 위로</button>';

function field(doc, key) {
  const { label, value } = doc.inputs[key], size = value.length <= 12 ? 's' : value.length <= 30 ? 'm' : 'l';
  const given = isBlank(value) ? `placeholder="${esc(value)}"` : `value="${esc(value)}"`;
  return `<label class="${size}"><span>${esc(label)}</span><input data-i="${key}" ${given} spellcheck="false" autocomplete="off" autocapitalize="off"><em role="status"></em></label>`;
}

function command(doc, n) {
  const keys = [...new Set([...keysIn(doc, n.body), ...n.more])], shown = n.shell === 'output';
  const form = keys.length && !shown ? `<div class="in">${keys.map((k) => field(doc, k)).join('')}<button type="button" class="rs" hidden>기본값으로</button></div>` : '';
  const code = spans(doc, highlight(n.body, n.shell, (t) => expand(doc, t)));
  return `<figure class="cmd${shown ? ' out' : ''}"><figcaption><b>${n.label}</b><span class="at">${spans(doc, esc(n.where))}</span>${shown ? '' : '<button type="button" class="cp">복사</button>'}</figcaption>${form}<pre tabindex="0"><code>${code}</code></pre></figure>`;
}

function table(doc, n) {
  const head = n.head.map((c) => `<th scope="col">${inline(doc, c)}</th>`).join('');
  const rows = n.rows.map(([a, ...r]) => `<tr><th scope="row">${inline(doc, a)}</th>${r.map((c) => `<td>${inline(doc, c)}</td>`).join('')}</tr>`).join('');
  return `<div class="tbl" tabindex="0" role="group" aria-label="표"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

// 번호 항목의 id 는 순서도에서 가리킬 수 있는 목록(listId)에만 붙음
function block(doc, n) {
  if (n.t === 'cmd') return command(doc, n);
  if (n.t === 'table') return table(doc, n);
  if (n.t === 'p') return `<p${n.warn ? ' class="warn"' : ''}>${inline(doc, n.text)}</p>`;
  const from = n.start ?? 1, items = n.items.map((x, i) => `<li${n.listId ? ` id="${n.listId}-${from + i}"` : ''}>${inline(doc, x)}</li>`).join('');
  return `<${n.t}${from === 1 ? '' : ` start="${from}"`}>${items}</${n.t}>`;
}

const stepHtml = (doc, s) => `<section class="step" id="${s.id}"><h3>${inline(doc, s.name)}</h3>${s.nodes.map((n) => block(doc, n)).join('')}</section>`;

const placeHtml = (doc, p, last) => `<section class="pl ${p.id}${last ? ' last' : ''}"><h2 id="${p.id}">${inline(doc, p.name)}</h2>${p.lead.map((n) => block(doc, n)).join('')}${p.steps.map((s) => stepHtml(doc, s)).join('')}</section>`;

function group(doc, p) {
  const fold = p.steps.length ? `<button type="button" aria-expanded="true" aria-controls="toc-${p.id}" aria-label="${esc(expand(doc, bare(p.name)))} 목차 접기, 펼치기">${DOWN}</button>` : '';
  const list = p.steps.length ? `<ul id="toc-${p.id}">${p.steps.map((s) => `<li><a href="#${s.id}">${inline(doc, s.name)}</a></li>`).join('')}</ul>` : '';
  return `<div class="g ${p.id}"><div class="gh"><a href="#${p.id}">${inline(doc, p.name)}</a>${fold}</div>${list}</div>`;
}

const nav = (doc, flow) => `<button type="button" id="open" aria-expanded="false" aria-controls="toc">목차</button><div id="shade"></div><nav class="toc" id="toc" aria-label="목차"><div class="toch"><span>목차</span><button type="button" id="close">접기</button></div>${flow ? '<div class="g"><div class="gh"><a href="#flow">순서도</a></div></div>' : ''}${doc.places.map((p) => group(doc, p)).join('')}</nav>`;

const tint = (hex) => `#${hex.match(/\w\w/g).map((h) => Math.round(255 - (255 - parseInt(h, 16)) * 0.055).toString(16).padStart(2, '0')).join('')}`;

function style(doc) {
  const font = doc.font ? `@font-face{font-family:"Guide";font-weight:100 900;font-display:swap;src:url(data:font/woff2;base64,${fs.readFileSync(doc.font).toString('base64')}) format("woff2")}` : '';
  return `${font}${page('page.css')}${doc.places.map((p) => `.${p.id}{--c:${p.color};--t:${tint(p.color)}}`).join('')}`;
}

function script(doc) {
  const vars = Object.fromEntries(Object.entries(doc.inputs).map(([k, d]) => [k, { value: d.value, spec: d.spec, from: d.from, pair: d.pair }]));
  const json = JSON.stringify({ id: doc.id, vars }).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '');
  return `var GUIDE=${json};\n${readText(KINDS_FILE)}${page('nav.js')}${page('values.js')}`;
}

const HOW = '<p class="key">명령 위의 입력란: 고치면 같은 값을 쓰는 명령과 확인 값이 함께 바뀜. 비우면 기본값. 고친 값은 이 브라우저에만 저장. 다른 PC 에서는 다시 입력</p>';
const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

export function toHtml(doc, flow) {
  const icon = encodeURIComponent(doc.icon ? readText(doc.icon) : ICON);
  const lead = doc.lead.map((n) => block(doc, n)).join(''), how = shownKeys(doc, nodes(doc)).size ? HOW : '';
  const body = doc.places.map((p, i) => placeHtml(doc, p, i === doc.places.length - 1)).join('');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="generator" content="${MARK}"><title>${esc(titleOf(doc))}</title><link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${icon}"><style>${style(doc)}</style></head><body>${nav(doc, flow)}<main><h1>${inline(doc, doc.title)}</h1>${flow ? flowHtml(doc, flow) : ''}${lead}${how}${body}</main><div id="band"></div>${UP}<script>${script(doc)}</script></body></html>\n`;
}
