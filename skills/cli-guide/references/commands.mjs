// 명령마다 인자를 읽고 사람이 볼 글을 찍음
import path from 'node:path';
import { listBlocks } from './blocks.mjs';
import { build } from './build.mjs';
import { checkGuide } from './check.mjs';
import { needDir, parseArgs } from './common.mjs';
import { readGuide } from './guide.mjs';
import { init } from './init.mjs';
import { nodes } from './parse.mjs';
import { verify } from './verify.mjs';

const print = (list) => list.forEach((p) => console.log(`${p.level === 'error' ? '고칠 것' : '볼 것  '} ${p.at}  ${p.text}`));

export function initRun(argv) {
  const a = parseArgs(argv, ['dir', 'id']), files = init(needDir(a), a.id);
  return { reason: '틀을 둠', next: 'guide.md 와 guide.json 을 고치고 check', files };
}

export function checkRun(argv) {
  const a = parseArgs(argv, ['dir'], ['strict']), doc = readGuide(needDir(a)), { errors, warns } = checkGuide(doc);
  print([...errors, ...warns]);
  const bad = errors.length || (a.strict && warns.length), count = [...nodes(doc)].filter((x) => x.node.t === 'cmd').length;
  const data = { errors: errors.length, warns: warns.length, commands: count, inputs: Object.keys(doc.inputs).length };
  if (bad) return { code: 1, reason: `고칠 것 ${errors.length}개, 볼 것 ${warns.length}개`, next: '줄 번호의 글을 고치고 다시 check', ...data };
  return { reason: warns.length ? `만들 수 있음. 볼 것 ${warns.length}개` : '어긋남 없음', next: warns.length ? '볼 것을 고치거나 그대로 두는 까닭을 정하고 build' : 'build', ...data };
}

export function buildRun(argv) {
  const a = parseArgs(argv, ['dir', 'out']);
  try {
    const r = build(needDir(a), a.out && path.resolve(a.out));
    return { reason: '만듦', next: 'verify 로 화면을 확인', ...r };
  } catch (e) {
    if (e.data?.list) { print(e.data.list); delete e.data.list; }
    throw e;
  }
}

export function blockRun(argv) {
  const a = parseArgs(argv, ['dir', 'n', 'set']), list = listBlocks(needDir(a), { set: a.set, only: a.n });
  if (a.n) { const { text, ...b } = list[0]; console.log(text); return { reason: `${b.place} / ${b.step}`, ...b }; }
  for (const b of list) console.log(`${b.n}. [${b.place} / ${b.step}] ${b.shell} ${b.where} (guide.md:${b.line})${b.missing.length ? ` 값 필요: ${b.missing.join(', ')}` : ''}\n${b.text}\n`);
  return { reason: `명령 칸 ${list.length}개`, next: '--n 번호 로 하나만 뽑아 실행', commands: list.length };
}

export async function verifyRun(argv) {
  const a = parseArgs(argv, ['dir', 'out', 'shots', 'playwright', 'chromium']);
  return verify(needDir(a), a);
}
