/*
 * 서비스 규격 파일을 읽고, 항목에 맞는 행을 고름.
 * 서비스와 모델의 이름은 규격 파일에만 있음. 이 파일은 꼴만 앎.
 */
import fs from 'node:fs';
import path from 'node:path';
import { HERE, ID, isObject, readJson, wrong } from './common.mjs';
import { BASES } from './proof.mjs';

const SERVICES = path.join(HERE, 'services');
export const serviceNames = () => fs.readdirSync(SERVICES).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();

const text = (v) => typeof v === 'string' && v.trim() !== '';
const texts = (v) => Array.isArray(v) && v.every(text);
const amount = (v) => typeof v === 'number' && v >= 0;
const span = [(v) => Array.isArray(v) && v.length === 2 && (v[0] === null || amount(v[0])) && amount(v[1]), '[최소, 최대] 초. 최소를 모르면 [null, 최대]'];
const words = [text, '글'];
const oneOf = (list) => (v) => list.includes(v);
const [KINDS, INPUTS] = [['image', 'video', 'music', 'voice'], ['text', 'start', 'start-end', 'reference']];
const RATIO = '\\d+(?:\\.\\d+)?:\\d+(?:\\.\\d+)?';
// 행의 칸마다 [맞는지, 어떤 값인지]. null 이면 모르는 값이고, NEEDED 만 비울 수 없음
const ROW = {
  kind: [oneOf(KINDS), KINDS.join(', ')], model: words, input: [(v) => Array.isArray(v) && v.length > 0 && v.every(oneOf(INPUTS)), `${INPUTS.join(', ')} 의 목록`], roles: [texts, '글의 목록'],
  seconds: span, only: [(v) => Array.isArray(v) && v.length > 0 && v.every(amount), '초의 목록'], best: span,
  ratios: [(v) => texts(v) && v.every((r) => new RegExp(`^${RATIO}(?:~${RATIO})?$`).test(r)), '"9:16" 이나 "1:4~4:1" 의 목록'], pictures: [Number.isInteger, '그림의 수'],
  sound: words, plan: words, how: words, note: words,
};
const NEEDED = ['kind', 'model', 'input'];
const TEXTS = [texts, '글의 목록'];
// 행 밖의 값 { value }. 꼴은 위와 같음
const FACTS = { tag: words, tagless: TEXTS, language: words, speech: TEXTS, text: TEXTS, phrases: [(v) => isObject(v) && Object.values(v).every((p) => p === null || texts(p)), '글의 목록을 담은 { }'], words: TEXTS };

/** 규격의 모양을 보며 bad(고쳐야 함)와 lacks(빠져서 null 로 봄)를 모음. */
function checkCell(where, value, [ok, shape], out) {
  if (value === undefined) out.lacks.push(where);
  if (value !== undefined && value !== null && !ok(value)) out.bad.push(`${where} 는 ${shape}: ${JSON.stringify(value)}`);
  return value ?? null;
}
/** 값 하나의 근거 { basis, source, quote, checked }. 비운 것은 막지 않고 check 가 알림. */
function wholeProof(where, proof, out) {
  const bases = Object.keys(BASES);
  if (proof === undefined || proof === null) return null;
  if (!isObject(proof)) out.bad.push(`${where} 는 { "basis": ${bases.join(', ')} 가운데 하나, ... } 이어야 함`);
  else if (proof.basis !== undefined && proof.basis !== null && !bases.includes(proof.basis)) out.bad.push(`${where}.basis 는 ${bases.join(', ')} 가운데 하나: ${JSON.stringify(proof.basis)}`);
  return proof;
}
/** 칸 이름마다 근거를 담은 { }. */
function wholeProofs(where, proofs, out) {
  if (proofs === undefined || proofs === null) return {};
  if (!isObject(proofs)) { out.bad.push(`${where} 는 칸마다 근거를 담은 { } 이어야 함`); return {}; }
  return Object.fromEntries(Object.entries(proofs).map(([k, p]) => [k, wholeProof(`${where}.${k}`, p, out)]));
}
function wholeRow(row, i, out) {
  const where = `rows[${i}]`;
  if (!isObject(row)) { out.bad.push(`${where} 는 { } 이어야 함`); return row; }
  for (const k of NEEDED) if (row[k] === undefined || row[k] === null) out.bad.push(`${where}.${k} 가 없음. ${ROW[k][1]}`);
  if (row.plan === undefined) out.bad.push(`${where}.plan 이 없음. 필요한 요금제를 적고, 조건이 없으면 null`);
  if (row.proof === undefined) out.lacks.push(`${where}.proof`);
  return { ...row, proof: wholeProofs(`${where}.proof`, row.proof, out), ...Object.fromEntries(Object.entries(ROW).filter(([k]) => row[k] !== undefined || ![...NEEDED, 'plan'].includes(k)).map(([k, cell]) => [k, checkCell(`${where}.${k}`, row[k], cell, out)])) };
}
function wholeFact(key, fact, out) {
  if (fact === undefined && key !== 'tag') { out.lacks.push(key); return { value: null, proof: null }; }
  if (!isObject(fact)) { out.bad.push(`${key} 는 { "value": ... } 이어야 함`); return fact; }
  if (key === 'tag' && !text(fact.value)) { out.bad.push('tag.value 가 없음. 글에서 그림을 부르는 꼴을 적음'); return fact; }
  const proof = (key === 'phrases' ? wholeProofs : wholeProof)(`${key}.proof`, fact.proof, out);
  return { ...fact, proof, value: checkCell(`${key}.value`, fact.value, FACTS[key], out) };
}
const isLinks = (v) => Array.isArray(v) && v.every((r) => text(r?.url));

/** 빠진 칸을 null 로 채운 규격. 모양이 틀리거나 꼭 있어야 하는 칸이 없으면 2. */
function wholeSpec(raw, name, file) {
  const out = { bad: [], lacks: [] };
  if (!Array.isArray(raw?.rows)) throw wrong(`규격에 rows 가 없음: ${file}`, 'services.md 의 표를 보고 행의 목록을 적음');
  const spec = { ...raw, name: checkCell('name', raw.name, words, out) ?? name, rows: raw.rows.map((r, i) => wholeRow(r, i, out)) };
  for (const key of Object.keys(FACTS)) spec[key] = wholeFact(key, raw[key], out);
  spec.recheck = checkCell('recheck', raw.recheck, [isLinks, '{ "url": 주소 } 의 목록'], out) ?? [];
  if (out.bad.length) throw wrong(`규격 파일을 고쳐야 함: ${out.bad.join(' / ')}`, `고칠 파일: ${file}`, { errors: out.bad });
  return { ...spec, lacks: out.lacks, file };
}

/** 영상 폴더의 spec/ 이 먼저이고, 없으면 스킬에 든 것. */
export function loadSpec(dir, name) {
  if (!ID.test(String(name))) throw wrong(`규격 이름이 맞지 않음: ${name}`, `쓸 수 있는 이름: ${serviceNames().join(', ')}`);
  const file = [path.join(dir, 'spec', `${name}.json`), path.join(SERVICES, `${name}.json`)].find((f) => fs.existsSync(f));
  if (!file) throw wrong(`규격 파일이 없음: ${name}`, `쓸 수 있는 이름: ${serviceNames().join(', ')}. 다른 서비스면 blank 를 복사해 spec/${name}.json 을 씀`);
  return wholeSpec(readJson(file), name, file);
}

/** kit.use 의 한 칸: { spec, model }. 규격과 모델을 정하지 않았으면 null. */
export function useOf(kit, kind) {
  const u = kit.use[kind];
  return u && u.spec ? { spec: u.spec, model: u.model ?? null } : null;
}

export function loadSpecs(dir, kit) {
  const names = ['image', 'video', 'music', 'voice'].map((k) => useOf(kit, k)?.spec).filter(Boolean);
  return Object.fromEntries([...new Set(names)].map((n) => [n, loadSpec(dir, n)]));
}

/** 붙일 그림의 역할로 입력 방식을 정함. */
export function inputOf(roles) {
  const has = (r) => roles.includes(r);
  if (!roles.length) return 'text';
  if (roles.some((r) => r !== 'start' && r !== 'end') || !has('start')) return 'reference';
  return has('end') ? 'start-end' : 'start';
}

const shortest = (rows) => Math.min(...rows.map((r) => (r.seconds ? r.seconds[1] : r.only ? Math.max(...r.only) : Infinity)));

/**
 * 항목에 맞는 행: { model, input, rows, cap, frames }.
 * 시작이나 끝 그림이 다른 역할과 섞이면 reference 행을 쓰되, 시작과 끝 행(frames)의 가장 짧은 상한(cap)을 함께 지킴.
 */
export function rowsFor(spec, kind, model, roles) {
  const all = spec.rows.filter((r) => r.kind === kind);
  const name = model ?? all[0]?.model ?? null;
  const mine = all.filter((r) => r.model === name);
  const input = kind === 'image' ? (roles.length ? 'reference' : 'text') : inputOf(roles);
  const rows = mine.filter((r) => r.input.includes(input));
  const edge = input === 'reference' && kind === 'video' ? ['start', 'end'].filter((r) => roles.includes(r)) : [];
  const framed = mine.filter((r) => edge.length && (r.input.includes('start') || r.input.includes('start-end')));
  const free = framed.filter((r) => r.plan === null);
  const frames = free.length ? free : framed;
  return { model: name, known: mine.length > 0, input, rows, frames, cap: frames.length ? shortest(frames) : Infinity, mixed: edge.some((r) => !rows.some((x) => (x.roles ?? []).includes(r))) };
}

/** 되는 길이인가. 모르면 null. */
export function fits(row, seconds, cap) {
  if (row.only) return row.only.includes(seconds);
  if (!row.seconds) return seconds <= cap ? null : false;
  return seconds >= (row.seconds[0] ?? 0) && seconds <= Math.min(row.seconds[1], cap);
}
/** 항목이 쓰는 행 하나. 요금제 조건이 없는 행이 먼저이고, 길이가 맞지 않는 행은 건너뜀. 다 맞지 않으면 첫 행. */
export function rowFor({ rows, cap }, seconds) {
  const ranked = [...rows.filter((r) => r.plan === null), ...rows.filter((r) => r.plan !== null)];
  return ranked.find((r) => seconds == null || fits(r, seconds, cap) !== false) ?? ranked[0];
}

/** 글에서 그림을 부르는 이름표. n 은 1부터. */
export const tagFor = (spec, picture, n) => spec.tag.value.replace('{n}', n).replace('{id}', picture.id);
export const isTagged = (spec, picture) => !(spec.tagless.value ?? []).includes(picture.role) && picture.from !== 'clip';

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 글에 든 이름표 모두. */
export function tagsIn(spec, text) {
  const shape = escape(spec.tag.value).replace('\\{n\\}', '\\d+').replace('\\{id\\}', '[A-Za-z0-9][A-Za-z0-9_-]*');
  return [...new Set(text.match(new RegExp(shape, 'g')) ?? [])];
}
