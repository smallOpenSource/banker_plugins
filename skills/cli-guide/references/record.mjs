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

export function addRun(dir, block, where) {
  const all = readRuns(dir);
  all[block.key] = { place: block.place, step: block.step, shell: block.shell, where: where ?? `이 PC(${os.type()} ${os.release()})`, at: new Date().toISOString() };
  writeWhole(fileOf(dir), `${JSON.stringify(all, null, 2)}\n`);
  return fileOf(dir);
}
