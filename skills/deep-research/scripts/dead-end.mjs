// 되돌려 보내기를 끝낼 때를 가리고, 조사를 마치지 못했다는 글을 만든다. 의존성 없음, Node 16.7 이상.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const WAIT_ASKS = 6, IDLE = 10 * 60 * 1000; // 답 파일이 없는 검증자를 다시 묻는 횟수의 끝과, 검증자가 아직 도는 것으로 볼 시간(밀리초)
const REWRITES = 5; // 꼴이 틀린 답을 고쳐 받는 횟수의 끝

// JSON 이 깨진 자리의 줄. 오류 글에 자리(position)나 둘레의 글이 있을 때만 안다. 없으면 빈 글
export function brokenAt(raw, message) {
  const said = /position (\d+)/.exec(message)?.[1], near = /\.\.\."([^]+?)"(?:\.\.\.)? is not valid JSON$/.exec(message)?.[1];
  const at = said ? Number(said) : near ? raw.indexOf(near) : /end of JSON input/.test(message) ? raw.trimEnd().length : -1;
  if (at < 0) return '';
  const n = raw.slice(0, at).split('\n').length, line = raw.split('\n')[n - 1].trim();
  return `. ${n}번째 줄 둘레: ${line.length > 120 ? `${line.slice(0, 120)}...` : line || '(빈 줄. 여는 괄호나 따옴표가 닫히지 않음)'}`;
}

// 웹을 열지도, 주장을 검증하지도 못하고 끝내는 글. 이 세션이 적은 말은 싣지 않고, 연 기록 [{ host, result }] 만 싣는다
export function sorryText(why, opened) {
  const rows = [...new Set(opened.map((o) => `  - ${o.host}: ${o.result}`))];
  return [`조사하지 못함: ${why}`, ...(rows.length ? ['- 이 조사에서 연 곳:', ...rows.slice(0, 10), ...(rows.length > 10 ? [`  - 그 밖에 ${rows.length - 10}줄`] : [])] : ['- 해 본 것: 쪽을 연 기록이 없음']), '- 다시 하려면: 새 대화에서 같은 요청을 다시 보냄', '- 검증한 주장이 없어 질문에는 답하지 않음'].join('\n');
}

// 표의 폴더에서 마지막으로 무엇이 바뀐 뒤로 지난 시간. 검증자가 fetch 로 쪽을 받거나 답을 쓰면 바뀐다
function idleOf(dir) {
  const raw = path.join(dir, 'raw'), inside = [dir, raw].filter((d) => fs.existsSync(d)).flatMap((d) => [d, ...fs.readdirSync(d).map((n) => path.join(d, n))]);
  return Date.now() - Math.max(...inside.map((p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } }));
}

// 표를 더 기다릴지. had 는 앞의 셈 { n: 물은 횟수, tries: 꼴이 틀린 답을 받은 횟수, print, done }. told 는 이 세션이 모자란 검증자를 모두 absent 에 적었는가
// 물은 횟수만으로 끝내지 않는다. 아직 도는 검증자를 기다리며 자주 부르는 세션이 있다
export function countWait(had = { n: 0, tries: 0, print: '' }, { dir, bad, told }) {
  const print = bad.length ? crypto.createHash('sha256').update(bad.map((f) => fs.readFileSync(f)).join('\n')).digest('hex') : '';
  const now = { n: had.n + 1, tries: had.tries + (print && print !== had.print ? 1 : 0), print };
  return { ...now, done: Boolean(had.done) || now.tries > REWRITES || (told && now.n > 2) || (now.n > WAIT_ASKS && idleOf(dir) >= IDLE) };
}
