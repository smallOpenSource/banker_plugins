// "재현됨" 처럼 직접 돌려 보았다는 말을 찾고, 이 대화에 그런 실행이 있었는지 본다. 의존성 없음, Node 16.7 이상.
// 2026-12-30 Windows 세션(270w)은 검증자의 "재현 수치는 맞지만"(쪽의 수치와 맞는다는 뜻)을 "이슈의 1~30ms 관찰은 재현됨" 으로 옮겼다. 돌려 본 명령은 하나도 없었다.
import { toolOutputs } from './web-log.mjs';

// 돌려 보았다는 말. "재현했다고 적음", "재현됐는지" 처럼 남의 말이나 물음을 옮긴 것은 들지 않는다
const RAN = /(?:재현|실측)(?:됨|됐|되었|했|하였|함|해 ?(?:봄|보니|봤|보았|확인))(?!다?(?:고 (?:적|하|보고|주장|밝|말|함)|는|며|면|던)|이라|으로 적)|(?:실행|시험|테스트)(?:해|하여) ?(?:확인|봄|보니|봤|보았|본 결과)|돌려 ?(?:확인|봄|보니|봤|보았|본 결과)|직접 (?:실행|시험|측정)(?:함|했|하였|해|하니|한 결과)(?!다?(?:고 (?:적|하|보고|주장|밝|말|함)|는))|\b(?:we|I) (?:ran|reproduced|tested)\b|\b(?:reproduced|verified|confirmed) (?:locally|by running)\b/gi;
const NOT = /^[^.,;(\n]{0,25}(?:못|않|안 |없|아님|아니|\bnot\b)/i;
// 다른 사람이 한 일이라고 밝힌 말. "이슈의 관찰은 재현됨" 처럼 누가 했는지 알 수 없는 것은 들지 않는다
const THEIRS = /(?:보고자|작성자|제보자|글쓴이|저자|필자|사용자|유지보수자|메인테이너|개발자|리뷰어|연구진|논문|이슈|PR|블로그|본문|댓글|보고|글)(?: ?#?\d+ ?)?(?:이|가|은|는|도|에서는?|에는?|에 ?따르면|에 ?의하면)(?=[\s,])|#\d+ ?(?:이|가|은|는|에서는?|에는?)(?=\s)|\b(?:reporter|author|issue|user)s?\b/i;
const OURS = /이 (?:세션|조사|보고서)(?:이|가|은|는|에서)/;

// 이 세션이 돌려 보았다고 읽히는 말. 없으면 빈 글
export function saysRan(said) {
  for (const s of said.replace(/https?:\/\/\S+/g, ' ').split(/(?<!\d)\.|\.(?!\d)|[;\n]/)) {
    for (const m of s.matchAll(RAN)) if (!NOT.test(s.slice(m.index + m[0].length)) && (OURS.test(s) || !THEIRS.test(s.slice(0, m.index)))) return m[0];
  }
  return '';
}

const RUNS = /(?:^|[\s;&|("'`/\\])(?:node|bun|deno|python|py|ruby|perl|php|java|javac|cargo|rustc|dotnet|npm|npx|pnpm|yarn|tsx|pytest|gcc|g\+\+|clang|docker|sqlite3|psql|mysql|redis-cli|Rscript)[\d.]*(?:\.exe)?["'`]?\s+[^\s|&;]|\bgo (?:run|test)\b/;
// 이 플러그인의 스크립트를 부르거나, 쪽을 받거나, 받은 글을 다루는 명령
const PAGES = /research-report\.mjs|banker-research-|vote-\d\.md|https?:\/\/|\.(?:json|html?|md)\b/i;
// 이 대화에서 무엇을 돌려 본 명령이 있는가. 기록을 읽지 못하면 null
export function hasRun(env) {
  const all = toolOutputs(env);
  return all && all.some((o) => /bash|shell|exec/i.test(o.tool) && RUNS.test(o.input) && !PAGES.test(o.input));
}
