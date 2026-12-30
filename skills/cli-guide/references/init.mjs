// 틀(guide.md, guide.json)을 새 폴더에 둠. 있는 파일은 덮지 않음
import fs from 'node:fs';
import path from 'node:path';
import { Fail, HERE, readText } from './common.mjs';

const there = (file) => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;

// 원고만 있으면 설정만 둠. 틀의 설정은 그 원고와 맞지 않으므로 빈 것
function wanted(dir, id) {
  const [md, js] = ['guide.md', 'guide.json'].map((n) => path.join(dir, n));
  if (there(js)) throw new Fail(2, `이미 있음: ${js}`, '그 문서를 이어서 고치거나 다른 --dir 을 줌');
  if (there(md)) return [[js, `${JSON.stringify({ id: id ?? 'my-guide', inputs: {} }, null, 2)}\n`]];
  const [a, b] = ['guide.md', 'guide.json'].map((n) => readText(path.join(HERE, 'starter', n)));
  return [[md, a], [js, id ? b.replace(/"id": "[^"]+"/, `"id": "${id}"`) : b]];
}

export function init(dir, id) {
  if (id !== undefined && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) throw new Fail(2, `--id 가 틀림: ${id}`, '영문 소문자, 숫자, - 만');
  const done = [];
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const [file, text] of wanted(dir, id)) { fs.writeFileSync(file, text, { flag: 'wx' }); done.push(file); }
  } catch (e) {
    done.forEach((f) => fs.rmSync(f));
    throw e instanceof Fail ? e : new Fail(2, `쓰지 못함: ${dir} (${e.code})`);
  }
  return done;
}
