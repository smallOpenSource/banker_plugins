// node:test 의 보고기: 시험 파일이 시작하고 끝난 것을 한 줄씩 적음. 판정이 빠진 파일을 가리는 데 씀
import path from 'node:path';

export default async function* files(source) {
  for await (const { type, data } of source) {
    if (type !== 'test:dequeue' && type !== 'test:complete') continue; // test:plan, test:diagnostic 에는 이름이 없음
    if (!data?.file || !data.name || data.nesting !== 0 || path.resolve(data.name) !== path.resolve(data.file)) continue;
    if (type === 'test:dequeue') yield `${JSON.stringify({ start: data.file })}\n`;
    if (type === 'test:complete') yield `${JSON.stringify({ end: data.file, ms: Math.round(data.details.duration_ms) })}\n`;
  }
}
