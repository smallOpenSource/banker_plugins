// 입력란 값: guide.json 의 inputs 를 읽고, 원고의 {{이름|바꾸기}} 를 자리 글자로 바꾸고, 값으로 풂
import path from 'node:path';
import vm from 'node:vm';
import { esc, HERE, readText } from './common.mjs';

export const KINDS_FILE = path.join(HERE, 'page', 'kinds.js');
const box = vm.createContext({});
vm.runInContext(readText(KINDS_FILE), box);
export const { CG_KINDS: KINDS, cgFault: fault, cgFilter: filter } = box;
export const FILTERS = ['short', 'base', 'url'];

const FIRST = 0xe000;
export const REF = /[\ue000-\uf8ff]/g;
export const refAt = (doc, c) => doc.refs[c.charCodeAt(0) - FIRST];
export const isBlank = (v) => v.startsWith('<');

const NAME = /^[A-Za-z]\w*$/, NAME_HINT = '영문으로 시작하는 영문, 숫자, _ 만';

// {{!이름}} 은 글자 그대로의 {{이름}}. {{이름}} 은 글자 하나(사용자 영역)로 바꿔 둠. 명령을 나누고 색칠할 때 값의 글자가 끼어들지 않음
export function markRefs(src, report) {
  const refs = [], seen = new Map();
  const lineOf = (at) => src.slice(0, at).split('\n').length;
  const lost = src.search(/[\ue000-\uf8ff\ufdd0]/);
  if (lost >= 0) report('error', lineOf(lost), '쓸 수 없는 글자(유니코드 사용자 영역)가 있음');
  const text = src.replace(/\{\{(!)?([\w가-힣-]+)(?:\|(\w+))?\}\}/g, (all, skip, key, f = '', at) => {
    if (skip) return all.replace('!', '');
    if (!NAME.test(key)) {
      if (/[A-Za-z가-힣]/.test(key)) report('warn', lineOf(at), `입력란으로 안 봄: ${all}. 이름은 ${NAME_HINT}. 글자 그대로 쓰려면 {{!${key}}}`);
      return all;
    }
    if (f && !FILTERS.includes(f)) report('error', lineOf(at), `모르는 바꾸기 ${all}. ${FILTERS.join(', ')} 만`);
    const id = `${key}|${f}`;
    if (!seen.has(id)) { seen.set(id, refs.length); refs.push({ key, f, line: lineOf(at) }); }
    return String.fromCharCode(FIRST + seen.get(id));
  });
  return { text, refs };
}

const FIELDS = ['label', 'value', 'kind', 'pattern', 'hint', 'sample', 'from', 'pair', 'pairNote'];

const isInput = (all, k) => Object.hasOwn(all, k) && all[k] !== null && typeof all[k] === 'object';

function readFrom(key, d, all) {
  const [, of, f = ''] = /^(\w+)(?:\|(\w+))?$/.exec(d.from) ?? [];
  if (!of || !isInput(all, of) || of === key) return `from 이 가리키는 입력란이 없음: ${d.from}`;
  if (all[of].from) return `from 은 한 번만 이어짐: ${d.from}`;
  return f && !FILTERS.includes(f) ? `모르는 바꾸기: ${d.from}` : '';
}

function specOf(d) {
  if (d.pattern === undefined) return { kind: d.kind };
  return { re: d.pattern, hint: d.hint ?? '형식이 맞지 않음' };
}

function specFault(d) {
  if (d.pattern === undefined) return Object.hasOwn(KINDS, d.kind) ? '' : `모르는 kind: ${d.kind}. ${Object.keys(KINDS).join(', ')} 만`;
  if (d.kind !== undefined) return 'kind 와 pattern 은 하나만';
  try { new RegExp(d.pattern); } catch { return `pattern 이 정규식이 아님: ${d.pattern}`; }
  if (typeof d.sample !== 'string') return 'pattern 을 쓰면 sample(맞는 값의 예) 필요';
  return fault(specOf(d), d.sample) ? 'sample 이 pattern 에 안 맞거나 명령에 못 쓰는 글자가 있음' : '';
}

function shapeFault(key, d) {
  if (!NAME.test(key)) return `이름은 ${NAME_HINT}`;
  if (!d || typeof d !== 'object') return '{ label, value, kind } 꼴이 아님';
  const odd = Object.keys(d).filter((k) => !FIELDS.includes(k) || typeof d[k] !== 'string');
  if (odd.length) return `모르는 항목이거나 글자가 아님: ${odd.join(', ')}`;
  if (!d.label) return 'label 이 없음';
  return (d.from === undefined) === (d.value === undefined) ? 'value 나 from 중 하나가 필요' : '';
}

function pairFault(key, d, all) {
  if (d.pair === undefined) return d.pairNote === undefined ? '' : 'pair 없이 pairNote 만 있음';
  return isInput(all, d.pair) && d.pair !== key ? '' : `pair 가 가리키는 입력란이 없음: ${d.pair}`;
}

function valueFault(spec, value) {
  if (isBlank(value)) return /^<[^<>]+>$/.test(value) ? '' : '빈 값은 "<이름>" 꼴로 적음';
  const why = fault(spec, value);
  return why && `기본값 "${value}" 이 틀림: ${why}`;
}

const inputFault = (key, d, all) => shapeFault(key, d) || specFault(d) || (d.from === undefined ? '' : readFrom(key, d, all)) || pairFault(key, d, all);

function oneInput(d, raw) {
  const o = { label: d.label, spec: specOf(d), sample: d.sample ?? KINDS[d.kind].sample };
  if (d.pair) o.pair = [d.pair, d.pairNote ?? `${raw[d.pair].label} 값이 바뀜. 짝이 맞는지 확인`];
  if (d.from) o.from = d.from.split('|');
  else o.value = d.value;
  return o;
}

// 돌려주는 것: { 이름: { label, value, spec, from, pair } }. 값은 기본값
export function readInputs(raw, report) {
  const out = Object.create(null); // {{constructor}} 같은 상속된 이름이 잡히지 않게
  for (const [key, d] of Object.entries(raw)) {
    const why = inputFault(key, d, raw);
    if (why) report('error', `inputs.${key}`, why);
    else out[key] = oneInput(d, raw);
  }
  for (const [key, d] of Object.entries(out)) {
    if (d.from) d.value = filter(out[d.from[0]]?.value ?? '<값>', d.from[1]);
    const why = valueFault(d.spec, d.value);
    if (why) report('error', `inputs.${key}`, why);
  }
  return out;
}

export const defaults = (doc) => Object.fromEntries(Object.entries(doc.inputs).map(([k, d]) => [k, d.value]));

// 몇 개만 준 값에 나머지 기본값을 채움. from 은 준 값을 따라감
export function fill(doc, given) {
  const v = { ...defaults(doc), ...given };
  for (const [k, d] of Object.entries(doc.inputs)) if (d.from && !Object.hasOwn(given, k)) v[k] = filter(v[d.from[0]], d.from[1]);
  return v;
}

export function expand(doc, text, vals = defaults(doc)) {
  return text.replace(REF, (c) => { const r = refAt(doc, c); return Object.hasOwn(vals, r.key) ? filter(vals[r.key], r.f) : nameOf(r); });
}

const nameOf = (r) => `{{${r.key}${r.f && `|${r.f}`}}}`;
// 까닭을 보일 때. 자리 글자를 원고에 적은 {{이름}} 으로 되돌림
export const asWritten = (doc, t) => t.replace(REF, (c) => (refAt(doc, c) ? nameOf(refAt(doc, c)) : c));

// 이미 바꾼 html 속의 자리 글자를, 값이 바뀌면 화면이 고칠 수 있는 칸으로
export const spans = (doc, html) => html.replace(REF, (c) => {
  const r = refAt(doc, c);
  return `<span class="x" data-k="${r.key}" data-f="${r.f}">${esc(expand(doc, c))}</span>`;
});

export const keysIn = (doc, text) => [...new Set((text.match(REF) ?? []).map((c) => refAt(doc, c).key))];

// 화면에 입력란으로 나오는 이름. 명령 칸에 있거나 칸 머리의 [+이름]
export function shownKeys(doc, all) {
  const out = new Set();
  for (const { node: n } of all) if (n.t === 'cmd' && n.shell !== 'output') [...keysIn(doc, n.body), ...n.more].forEach((k) => out.add(k));
  return out;
}
