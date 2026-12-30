// 문서와 코드가 서로 맞는지 봄. 실행: node --test docs.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { HERE, readText } from './common.mjs';
import { SHAPES } from './flow.mjs';
import { COLORS } from './guide.mjs';
import { SHELLS } from './parse.mjs';
import { FILTERS, fault, KINDS, readInputs } from './values.mjs';

const doc = (n) => readText(path.join(HERE, n));
const skill = readText(path.join(HERE, '..', 'SKILL.md'));
const DOCS = fs.readdirSync(HERE).filter((n) => n.endsWith('.md'));

test('format.md 에 종류, 색, 칸 모양, 바꾸기가 모두 있음', () => {
  const s = doc('format.md');
  for (const n of [...Object.keys(KINDS), ...Object.keys(COLORS), ...Object.keys(SHELLS), ...SHAPES, ...FILTERS]) assert.ok(s.includes(`\`${n}\``), n);
});

test('format.md 의 inputs 예는 그대로 쓸 수 있음', () => {
  const json = JSON.parse(`{${/```json\n("inputs"[\s\S]*?)\n```/.exec(doc('format.md'))[1]}}`), bad = [];
  readInputs(json.inputs, (...a) => bad.push(a.join(' ')));
  assert.deepEqual(bad, []);
  JSON.parse(`{${/```json\n("flow"[\s\S]*?)\n```/.exec(doc('format.md'))[1]}}`);
});

test('SKILL.md 의 명령과 종료 코드가 도움말과 같음', () => {
  const help = doc('cg.mjs'), names = [...help.matchAll(/^ {2}(\w+) +--dir/gm)].map((m) => m[1]);
  assert.equal(names.length, 5);
  for (const n of names) assert.match(skill, new RegExp(`\\| \`${n}[ \`]`), n);
  assert.match(skill, /종료 코드: 0 됨, 1 고칠 것이 나옴, 2 인자나 자료가 틀림, 3 playwright 나 브라우저가 없음, 5 도구 오류\./);
  assert.match(help, /종료 코드: 0 됨, 1 고칠 것이 나옴, 2 인자나 자료가 틀림, 3 playwright 나 브라우저가 없음, 5 도구 오류`/);
});

test('문서가 가리키는 파일과 절이 있고, 안 읽히는 문서가 없음', () => {
  const all = [skill, ...DOCS.map(doc)].join('\n');
  for (const [, f] of all.matchAll(/\]\((?:references\/)?([\w-]+\.md)\)/g)) assert.ok(DOCS.includes(f), f);
  for (const f of DOCS) assert.ok(skill.includes(f) || doc('review.md').includes(f) || doc('verify.mjs').includes(f), `아무도 안 가리킴: ${f}`);
  for (const h of ['검토자에게 주는 글', '그림에서 볼 것', '손으로 보는 화면']) { assert.ok(all.includes(`"${h}"`), h); assert.match(doc('review.md'), new RegExp(`^## ${h}$`, 'm')); }
});

test('모든 종류의 pattern 은 옛 브라우저도 아는 정규식', () => {
  for (const k of Object.values(KINDS)) assert.doesNotMatch(k.re, /\(\?<|\\p\{/);
  assert.equal(fault({ re: 'v\\d+', hint: 'x' }, 'v12'), '');
});
