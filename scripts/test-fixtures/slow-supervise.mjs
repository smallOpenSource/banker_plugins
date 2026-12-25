// 시험 도구: NODE_OPTIONS 의 `--import=<이 파일의 file URL>` 로 넘기면 init-dir 틀 service.mjs 의 감독(`__supervise`)만
// 늦게 뜬다. 부하가 큰 PC 에서 node 하나가 뜨는 데 몇 초 걸리는 것을 흉내 낸다. 감독은 PID 파일을 쓰기 전에
// env SLOW_SUPERVISE_MS 만큼 멈췄다가 이어서 돈다. SLOW_SUPERVISE_DIE=1 이면 이어서 돌지 않고 종료 1 로 끝난다.
// env SLOW_SUPERVISE_MARK 가 있으면 멈추기 전에 그 파일에 자기 PID 를 쓴다. 다른 node 프로세스는 그대로 둔다.
// scripts/ 는 package.json 의 files 에 없어 배포에 들지 않는다.
import fs from 'node:fs';

if (process.argv[2] === '__supervise') {
  if (process.env.SLOW_SUPERVISE_MARK) fs.writeFileSync(process.env.SLOW_SUPERVISE_MARK, String(process.pid));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.SLOW_SUPERVISE_MS) || 0);
  if (process.env.SLOW_SUPERVISE_DIE === '1') process.exit(1);
}
