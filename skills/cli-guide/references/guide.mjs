// 문서 폴더(guide.md, guide.json)를 읽어 하나로. 어긋남은 problems 에 모음
import fs from 'node:fs';
import path from 'node:path';
import { Fail, readText } from './common.mjs';
import { nodes, parse } from './parse.mjs';
import { markRefs, readInputs } from './values.mjs';

export const COLORS = { blue: '#1257B8', green: '#1B7043', orange: '#B23A0E', purple: '#6A3AA6', teal: '#0B6B78', navy: '#14213A', magenta: '#9C1F5C', brown: '#7A4A00' };
const TOP = ['id', 'icon', 'font', 'places', 'inputs', 'flow'];

function readJson(file) {
  let j;
  try { j = JSON.parse(readText(file)); } catch (e) {
    if (e instanceof Fail) throw e;
    throw new Fail(2, `guide.json 이 JSON 이 아님: ${e.message}`);
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Fail(2, 'guide.json 은 { } 하나여야 함');
  return j;
}

function idFault(json, report) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(json.id ?? '')) report('error', 'id', '영문 소문자, 숫자, - 만으로 64 글자까지. 결과 파일 이름이 됨');
  for (const k of Object.keys(json)) if (!TOP.includes(k)) report('error', k, `모르는 항목. ${TOP.join(', ')} 만`);
}

function fileOf(dir, name, key, ext, report) {
  if (name === undefined) return null;
  const file = path.resolve(dir, String(name));
  if (!file.endsWith(ext) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) { report('error', key, `${ext} 파일이 없음: ${name}`); return null; }
  return file;
}

// 순서도가 [단계, 번호] 로 가리키는 항목. 명령을 사이에 두고 번호가 이어지는 목록까지 한 줄기로 봄
function markItems(step) {
  let next = null;
  for (const n of step.nodes) {
    if (n.t !== 'ol' || (next !== null && n.start !== next)) continue;
    n.listId = step.id;
    next = n.start + n.items.length;
  }
}

function colorPlaces(doc, given, report) {
  const names = Object.keys(COLORS);
  for (const k of Object.keys(given)) if (!doc.places.some((p) => p.name === k)) report('error', `places.${k}`, 'guide.md 에 없는 자리');
  doc.places.forEach((p, i) => {
    const c = Object.hasOwn(given, p.name) ? given[p.name] : names[i % names.length];
    if (!Object.hasOwn(COLORS, c)) report('error', `places.${p.name}`, `모르는 색: ${c}. ${names.join(', ')} 만`);
    Object.assign(p, { id: `p${i + 1}`, color: COLORS[c] ?? COLORS.navy });
    p.steps.forEach((s, n) => { s.id = `p${i + 1}-${n + 1}`; markItems(s); });
  });
}

function checkRefs(doc, report, js) {
  const used = new Set(doc.refs.map((r) => r.key));
  for (const r of doc.refs) if (!Object.hasOwn(doc.inputs, r.key)) report('error', r.line, `guide.json 의 inputs 에 없는 이름: {{${r.key}}}. 글자 그대로 쓰려면 {{!${r.key}}}`);
  for (const { node } of nodes(doc)) {
    for (const k of node.more ?? []) {
      if (!Object.hasOwn(doc.inputs, k)) report('error', node.line, `guide.json 의 inputs 에 없는 이름: +${k}`);
    }
  }
  for (const [k, d] of Object.entries(doc.inputs)) if (!used.has(k)) js('error', `inputs.${k}`, `원고와 순서도에서 안 쓰는 입력란: ${d.label}`);
}

const isText = (t) => typeof t === 'string' && t !== '' && !t.includes('\n');
const maybe = (t) => t === undefined || isText(t);
const list = (a, ok) => Array.isArray(a) && a.length > 0 && a.every((x) => x && ok(x));

function flowShape(flow, report) {
  if (flow === undefined) return undefined;
  const node = (n) => list(n.text, isText) && maybe(n.no), row = (r) => isText(r.place) && list(r.nodes, node);
  if (flow && maybe(flow.label) && maybe(flow.note) && list(flow.rows, row)) return flow;
  report('error', 'flow', '{ "label", "note", "rows": [{ "place", "nodes": [{ "text": ["글"], "to": "단계" }] }] } 꼴이 아님');
  return undefined;
}

function placesShape(places, report) {
  if (places === undefined || (places && typeof places === 'object' && !Array.isArray(places))) return places ?? {};
  report('error', 'places', '{ "자리": "색" } 꼴이 아님');
  return {};
}

// 순서도와 자리 색에도 {{이름}} 을 쓰므로 원고 뒤에 한 줄로 이어 붙여 한 번에 바꿈
export function readGuide(dir) {
  const problems = [], add = (file) => (level, at, text) => problems.push({ level, at: typeof at === 'number' ? `${file}:${at}` : `${file} ${at}`, text });
  const md = add('guide.md'), js = add('guide.json');
  const src = readText(path.join(dir, 'guide.md')), json = readJson(path.join(dir, 'guide.json'));
  idFault(json, js);
  const total = src.split('\n').length, at = (lv, line, t) => (line > total ? js(lv, 'flow', t) : md(lv, line, t));
  const { text, refs } = markRefs(`${src}\n${JSON.stringify({ flow: flowShape(json.flow, js), places: placesShape(json.places, js) })}`, at);
  const lines = text.split('\n'), side = JSON.parse(lines[total]);
  const doc = { dir, id: json.id, problems, refs, ...parse(lines.slice(0, total).join('\n'), md), flow: side.flow ?? null };
  doc.inputs = readInputs(json.inputs ?? {}, js);
  doc.icon = fileOf(dir, json.icon, 'icon', '.svg', js);
  doc.font = fileOf(dir, json.font, 'font', '.woff2', js);
  colorPlaces(doc, side.places, js);
  checkRefs(doc, at, js);
  doc.report = js;
  return doc;
}
