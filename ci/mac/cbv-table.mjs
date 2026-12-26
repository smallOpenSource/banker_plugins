// codebase-video 의 실사용 확인 50개(cbv-e2e.mjs 의 표). run.mjs 가 부름
// 쓰기: node cbv-table.mjs <codebase-video 폴더> <빈 작업 폴더> <out.tap> [이름표]
import { table } from './cbv-e2e.mjs';

process.exitCode = await table(process.argv.slice(2));
