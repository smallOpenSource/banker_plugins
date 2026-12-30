// 돌린 명령의 기록(문서 폴더의 runs.json). 명령의 해시만 두고 넣은 값은 두지 않음. 원고의 명령이 바뀌면 해시가 달라져 check 가 알림
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Fail, readText, writeWhole } from './common.mjs';
import { asWritten } from './values.mjs';

const fileOf = (dir) => path.join(dir, 'runs.json');

// 값이 아니라 원고에 적은 글({{이름}})로 셈. --set 으로 다른 값을 넣어 돌려도 같은 명령
export const keyOf = (doc, node) => createHash('sha256').update(`${node.shell}\n${asWritten(doc, node.body)}`).digest('hex').slice(0, 24);

export function readRuns(dir) {
  if (!fs.existsSync(fileOf(dir))) return {};
  let all;
  try { all = JSON.parse(readText(fileOf(dir))); } catch (e) { if (e instanceof Fail) throw e; }
  if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Fail(2, `돌린 기록을 못 읽음: ${fileOf(dir)}`, '이 파일을 지우고 명령을 다시 돌림');
  return all;
}

// 출력은 넣은 값이나 이 PC 의 이름이 들어 있을 수 있어 runs.json 이 아니라 시험용 폴더에 둠. git 에 안 올라가게 함
const seenDir = (dir) => path.join(dir, 'run', 'seen'), HALF = 500000;
export function addSeen(dir, key, text) {
  const kept = text.length > 2 * HALF ? `${text.slice(0, HALF)}\n${text.slice(-HALF)}` : text, hash = createHash('sha256').update(kept).digest('hex').slice(0, 12);
  writeWhole(path.join(seenDir(dir), `${key}-${hash}.log`), kept);
  if (!fs.existsSync(path.join(dir, 'run', '.gitignore'))) writeWhole(path.join(dir, 'run', '.gitignore'), '*\n');
}

// 돌려주는 것: { lines: 모든 출력의 줄, keys: 출력이 남은 명령 }
export function readSeen(dir, linesOf) {
  const names = fs.existsSync(seenDir(dir)) ? fs.readdirSync(seenDir(dir)).filter((n) => /^[0-9a-f]{24}-[0-9a-f]{12}\.log$/.test(n)) : [];
  return { lines: [...new Set(names.flatMap((n) => linesOf(readText(path.join(seenDir(dir), n)))))], keys: new Set(names.map((n) => n.slice(0, 24))) };
}

// seen: 출력을 함께 남겼는지
export function addRun(dir, block, { where, seen }) {
  const all = readRuns(dir);
  all[block.key] = { place: block.place, step: block.step, shell: block.shell, where: where ?? `이 PC(${os.type()} ${os.release()})`, at: new Date().toISOString(), ...(seen ? { seen } : {}) };
  writeWhole(fileOf(dir), `${JSON.stringify(all, null, 2)}\n`);
  return fileOf(dir);
}
