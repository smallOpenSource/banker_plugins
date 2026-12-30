// 명령마다 인자를 읽고 사람이 볼 글을 찍음
import fs from 'node:fs';
import path from 'node:path';
import { listBlocks } from './blocks.mjs';
import { build, freshMd } from './build.mjs';
import { checkGuide } from './check.mjs';
import { Fail, HERE, needDir, parseArgs, readText } from './common.mjs';
import { readGuide } from './guide.mjs';
import { init } from './init.mjs';
import { nodes } from './parse.mjs';
import { addRun, addSeen } from './record.mjs';
import { run } from './run.mjs';
import { howTo, nameFault, scriptText } from './script.mjs';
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
    return { reason: '만듦', next: 'verify 로 화면을 확인. 마지막 보고는 한글로', ...r };
  } catch (e) {
    if (e.data?.list) { print(e.data.list); delete e.data.list; }
    throw e;
  }
}

const brief = ({ n, line, place, step, shell, where }) => ({ n, line, place, step, shell, where });

// 있는 파일은 덮지 않음. 앞에 뽑은 명령을 새것으로 알고 다시 돌리는 일이 없게
function saveBlock(b, to) {
  const file = path.resolve(to), why = nameFault(b.lang, path.basename(file));
  if (why) throw new Fail(2, `${why}: ${path.basename(file)}`, '다른 이름을 줌');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, scriptText(b.lang, b.text), { flag: 'wx' });
  } catch (e) { throw new Fail(2, e.code === 'EEXIST' ? `이미 있는 파일: ${file}` : `쓰지 못함: ${file} (${e.code})`, '다른 이름을 줌'); }
  const next = /\bgit\b/.test(b.text) ? 'git 이 든 명령. 이 PC 에서는 이 파일 대신 run 으로 돌림(시험용 저장소로 감)' : '그 파일을 how 의 줄로 돌린 뒤 note 로 적음';
  return { reason: `${b.place} / ${b.step}`, next, ...brief(b), file, how: howTo(b.lang, path.basename(file)) };
}

export function blockRun(argv) {
  const a = parseArgs(argv, ['dir', 'n', 'set', 'to']);
  if (a.to && !a.n) throw new Fail(2, '--to 는 --n 과 함께 씀');
  const list = listBlocks(needDir(a), { set: a.set, only: a.n });
  if (a.to) return saveBlock(list[0], a.to);
  if (a.n) { console.log(list[0].text); return { reason: `${list[0].place} / ${list[0].step}`, ...brief(list[0]) }; }
  for (const b of list) console.log(`${b.n}. [${b.place} / ${b.step}] ${b.shell} ${b.where} (guide.md:${b.line})${b.missing.length ? ` 값 필요: ${b.missing.join(', ')}` : ''}\n${b.text}\n`);
  return { reason: `명령 칸 ${list.length}개`, next: 'run --n 번호 로 하나씩 돌림. 다른 곳에서 돌릴 것은 blocks --n 번호 --to <파일>', commands: list.length };
}

const oneOf = (a) => { if (!a.n) throw new Fail(2, '--n 이 없음', '--n 번호. 번호는 blocks 로 봄'); return a; };

export function runRun(argv) {
  const a = oneOf(parseArgs(argv, ['dir', 'n', 'set', 'repo']));
  return run(needDir(a), a);
}

// 다른 PC 나 서버에서 뽑은 그대로 돌린 명령을 기록에 넣음
export function noteRun(argv) {
  const a = oneOf(parseArgs(argv, ['dir', 'n', 'where', 'set', 'seen']));
  if (!a.where) throw new Fail(2, '--where 가 없음', '--where "<돌린 곳. OS 와 판>"');
  const dir = needDir(a), b = listBlocks(dir, { set: a.set }).find((x) => String(x.n) === a.n);
  if (!b) throw new Fail(2, `${a.n} 번 명령 칸이 없음`, '번호는 blocks 로 봄');
  if (a.seen) addSeen(dir, b.key, readText(path.resolve(a.seen)));
  const next = a.seen ? '' : '정상과 실패의 글을 출력과 견주려면, 화면에 나온 글을 파일에 담아 --seen <파일> 로 함께 줌';
  return { reason: `적음: ${b.place} / ${b.step}`, next, ...brief(b), record: addRun(dir, b, { where: a.where, seen: Boolean(a.seen) }) };
}

// 검토자에게 줄 글을 경로까지 채워 냄. 부르는 쪽이 글을 덧붙여 검토 범위를 좁힌 일이 있었음
export function reviewRun(argv) {
  const a = parseArgs(argv, ['dir', 'out']), md = freshMd(needDir(a), a.out && path.resolve(a.out));
  const [, text] = /^## 검토자에게 주는 글\n[^]*?```text\n([^]*?)\n```/m.exec(readText(path.join(HERE, 'review.md')));
  console.log(text.replace('<경로>', () => md));
  return { reason: '검토자에게 줄 글', next: '이 줄을 뺀 위의 글만 그대로 줌. 한 글자도 더하거나 빼지 않음. 다시 검토할 때도 새 검토자에게 같은 글', md };
}

export async function verifyRun(argv) {
  const a = parseArgs(argv, ['dir', 'out', 'shots', 'playwright', 'chromium']);
  return verify(needDir(a), a);
}
