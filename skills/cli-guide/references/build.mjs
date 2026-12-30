// html 하나와, 입력란을 기본값으로 푼 md 하나를 만듦
import fs from 'node:fs';
import path from 'node:path';
import { checkGuide } from './check.mjs';
import { Fail, MARK, readText, writeWhole } from './common.mjs';
import { readGuide } from './guide.mjs';
import { toHtml } from './html.mjs';
import { nodes, textsOf } from './parse.mjs';
import { bare, stepOf } from './prose.mjs';
import { expand, keysIn, markRefs } from './values.mjs';

const MINE = /<meta name="generator" content="cli-guide |<!-- cli-guide /;
const SEEN = 4096;

// 우리가 만든 것이 아닌 파일은 덮지 않음
function guardFile(file) {
  if (!fs.existsSync(file)) return;
  const t = readText(file);
  if (!MINE.test(t.slice(0, SEEN)) && !MINE.test(t.slice(-SEEN))) throw new Fail(2, `이 도구가 만들지 않은 파일이 있음: ${file}`, '--out 으로 다른 폴더를 주거나 guide.json 의 id 를 바꿈. 파일을 지우지 않음');
}

// 보통의 md 보기가 제목에 붙이는 이름(깃 저장소 화면의 방식). 단계 id 마다 하나
function anchors(doc) {
  const seen = new Map(), out = new Map();
  const add = (name, id) => {
    const s = expand(doc, bare(name)).trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-'), n = seen.get(s) ?? 0;
    seen.set(s, n + 1);
    out.set(id, n ? `${s}-${n}` : s);
  };
  add(doc.title, '');
  for (const p of doc.places) { add(p.name, p.id); p.steps.forEach((s) => add(s.name, s.id)); }
  return out;
}

const HEAD = /^(`{3,})\S+.*?((?:\s*\[(?:\s*\+\w+)+\s*\])+)\s*$/;
const INNER = /(\[[^\]]+\]\()#((?:[^()]|\([^()]*\))+)\)/g;

const cell = (s) => s.replace(/\|/g, '\\|');
const usedIn = (doc, k, { node }) => (node.more ?? []).includes(k) || keysIn(doc, [node.body ?? '', node.where ?? '', ...textsOf(node)].join('\n')).includes(k);

function alongside(doc, d) {
  const of = (x) => `"${doc.inputs[x[0]].label}"`;
  return [d.from && `${of(d.from)} 에서 따라옴`, d.pair && `${of(d.pair)} 에 맞춰 바꿈`].filter(Boolean).join('. ');
}

// md 에는 입력란이 없어 어느 글자가 바꿀 값인지 안 보임. 무엇을 어느 단계에서 바꾸는지 표로 적음
function valueRows(doc) {
  const names = doc.places.flatMap((p) => p.steps.map((s) => s.name)), all = [...nodes(doc)];
  const at = ({ place, step }) => (step ? (names.filter((n) => n === step.name).length > 1 ? `${place.name}/${step.name}` : step.name) : place?.name ?? '맨 앞');
  const rows = Object.entries(doc.inputs).map(([k, d]) => [d.label, `\`${d.value}\``, [...new Set(all.filter((x) => usedIn(doc, k, x)).map((x) => expand(doc, bare(at(x)))))].join(', '), alongside(doc, d)]);
  if (!rows.length) return [];
  const table = [['바꿀 값', '지금 값', '값이 든 단계', '함께 볼 것'], ['---', '---', '---', '---'], ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`);
  return ['', '이 파일에서는 값이 저절로 바뀌지 않음. 다른 값을 쓰려면 적힌 단계의 명령과 정상 글을 읽는 사람이 직접 모두 고침. `<이름>` 은 채워야 하는 값. HTML 판에서는 입력란 한 곳만 고치면 됨', '', ...table];
}

export function plainText(doc) {
  const { text } = markRefs(readText(path.join(doc.dir, 'guide.md')), () => {}), names = anchors(doc);
  let shut = '';
  const lines = text.split('\n').map((s) => {
    const ticks = /^`{3,}/.exec(s)?.[0] ?? '';
    if (shut) { if (ticks.length >= shut.length && s.trim() === ticks) shut = ''; return s; }
    if (ticks) { shut = ticks; const m = HEAD.exec(s); return m ? s.trimEnd().slice(0, -m[2].length) : s; }
    return s.replace(INNER, (all, head, to) => { const step = stepOf(doc, to); return typeof step === 'string' ? all : `${head}#${names.get(step.id)})`; });
  });
  lines.splice(lines.findIndex((s) => s.startsWith('# ')) + 1, 0, ...valueRows(doc));
  return `${expand(doc, lines.join('\n')).replace(/\n+$/, '')}\n\n<!-- ${MARK} -->\n`;
}

// 검토자에게 줄 md. 고친 뒤 다시 만들지 않은 것을 읽히지 않게 함
export function freshMd(dir, out) {
  const doc = readGuide(dir), { errors } = checkGuide(doc), file = path.join(out ?? path.join(dir, 'out'), `${doc.id}.md`);
  if (errors.length) throw new Fail(1, `원고에 고칠 것 ${errors.length}개`, 'check 로 목록을 보고 고침');
  if (!fs.existsSync(file) || readText(file) !== plainText(doc)) throw new Fail(1, `md 가 없거나 지금 원고로 만든 것과 다름: ${file}`, 'build 를 다시 하고 review. build 에 --out 을 줬으면 같은 --out 을 줌');
  return file;
}

export function build(dir, out) {
  const doc = readGuide(dir), { flow, errors, warns } = checkGuide(doc);
  if (errors.length) throw new Fail(1, `고칠 것 ${errors.length}개. 만들지 않음`, 'check 로 목록을 보고 고침', { errors: errors.length, warns: warns.length, list: errors });
  const files = ['html', 'md'].map((x) => path.join(out ?? path.join(dir, 'out'), `${doc.id}.${x}`));
  files.forEach(guardFile);
  writeWhole(files[0], toHtml(doc, flow));
  writeWhole(files[1], plainText(doc));
  return { html: files[0], md: files[1], bytes: fs.statSync(files[0]).size, warns: warns.length };
}
