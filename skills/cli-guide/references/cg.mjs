#!/usr/bin/env node
// cli-guide 의 명령 하나. 쓰는 법은 help
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blockRun, buildRun, checkRun, initRun, noteRun, reviewRun, runRun, verifyRun } from './commands.mjs';
import { Fail, has, real, VERSION } from './common.mjs';

const HELP = `cli-guide ${VERSION}
  init   --dir D --id 이름                    새 폴더에 틀 guide.md, guide.json 을 둠
  check  --dir D [--strict]                   원고 검사. --strict 는 볼 것도 고칠 것으로 침
  build  --dir D [--out 폴더]                 <id>.html 과 <id>.md 를 만듦(기본 D/out)
  blocks --dir D [--n 번호 [--to 파일]] [--set 이름=값]
                                              명령을 글자 그대로 뽑음. --to 는 명령만 파일로
  run    --dir D --n 번호 [--set 이름=값] [--repo 주소=폴더]
                                              명령을 그 칸의 셸로 돌림. git 은 시험용 bare 저장소로만 감
  note   --dir D --n 번호 --where 글 [--seen 파일]
                                              다른 곳에서 돌린 명령을 기록에 적음. --seen 은 화면에 나온 글을 담은 파일
  review --dir D [--out 폴더]                 검토자에게 줄 글을 경로까지 채워 냄
  verify --dir D [--out 폴더] [--shots 폴더] [--playwright 경로] [--chromium 경로]
                                              실제 브라우저로 네 폭에서 눌러 봄
종료 코드: 0 됨, 1 고칠 것이 나옴, 2 인자나 자료가 틀림, 3 돌릴 환경이 안 됨(playwright, 브라우저, 셸, git, 샌드박스), 5 도구 오류`;
const RUN = { init: initRun, check: checkRun, build: buildRun, blocks: blockRun, run: runRun, note: noteRun, review: reviewRun, verify: verifyRun };

const finish = (code, reason, next, data) => {
  process.stdout.write(`${JSON.stringify({ code, reason, next, ...data })}\n`);
  process.exitCode = code;
};

export async function main([name, ...rest]) {
  try {
    if (!name || name === 'help' || name === '--help') { console.log(HELP); finish(0, '쓰는 법', ''); return; }
    if (!has(RUN, name)) throw new Fail(2, `모르는 명령: ${name}`, 'help 로 쓰는 법을 봄');
    const { reason, next = '', code = 0, ...data } = await RUN[name](rest);
    finish(code, reason, next, data);
  } catch (e) {
    if (e instanceof Fail) finish(e.code, e.message, e.next, e.data);
    else { console.error(e); finish(5, `도구 오류: ${e.message}`, `${path.basename(process.argv[1])} 의 오류. 위 기록을 봄`); }
  }
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) await main(process.argv.slice(2));
