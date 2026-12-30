// briefs.mjs: what an agent is told, written by the program as a file in agents/.
//   opinionBriefs(runDir)                  one file for each opinion agent, from the table of `opinions assign`
//   againBriefs(runDir, docs, again)       one file for the people whose opinion is asked for again, with what is taken
//   recheckBrief(runDir, id)               one file for the agent that looks whether the first problems are solved
//   slideBrief(runDir, screen, look)       one file for the agent that holds the slides of a screen against their pictures
//   slideLines(slide)                      what a slide says, its result and the values that were replaced, as lines
//   handOver(files)                        the lines for the session: what to say to each agent, and nothing else
// A session told its agents in its own words what to do and left out that an element somebody named already is not named
// again. Ten of 25 opinions said the same two things. The rules are cut from the reference files at the moment the brief
// is written, so they stand in one place, and the session hands over a path.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { quoted } from './changed-values.mjs';
import { ASSUMPTION } from './report-kit.mjs';
import { PfError, readJson, writeFileAtomic } from './run-state.mjs';

const REFERENCES = join(dirname(dirname(dirname(fileURLToPath(import.meta.url)))), 'references');
const PEOPLE = 5, PEOPLE_MAX = 6;

/** The text below a heading of a reference file, up to the next heading of its level or above, from the line that starts with `from` on. */
function sectionOf(name, heading, from = '') {
  const lines = readFileSync(join(REFERENCES, name), 'utf8').split(/\r?\n/), level = heading.indexOf(' '), start = lines.indexOf(heading);
  const end = lines.findIndex((l, i) => i > start && /^#+ /.test(l) && l.indexOf(' ') <= level), all = lines.slice(start + 1, end < 0 ? undefined : end), at = from ? all.findIndex((l) => l.startsWith(from)) : 0;
  if (start < 0 || at < 0) throw new PfError(`${name} 에 에이전트에 줄 글이 없음: ${heading} ${from}`);
  return all.slice(at).join('\n').trim();
}

const read = (runDir, f) => readJson(join(runDir, f));
const nameOf = (n) => String(n).padStart(2, '0');
const said = (text) => `"${text.replace(/\s+/g, ' ').trim()}"`;

// ---------- the people and their screens ----------

/** Where each person of a screen begins to look, so that agents who work side by side do not all name the first thing they see. */
const FIRST = ['글자와 이름의 뜻', '다음 일을 하려면 알아야 하는데 화면에 없는 정보', '누르거나 고른 뒤에 보이는 결과', '크기, 색, 자리와 읽는 차례', '상태가 바뀔 때 함께 달라지거나 그대로 남는 것'];

/** Every row of the table with the state and the matter to look at first. No two people of a screen get the same pair before all are used. */
function placed(runDir) {
  const { rows } = read(runDir, 'assignments.json'), { screens } = read(runDir, 'screen-plan.json'), nth = new Map();
  return rows.map((row) => {
    const { states } = screens.find((s) => s.id === row.screen), k = nth.get(row.screen) ?? 0;
    nth.set(row.screen, k + 1);
    return { ...row, state: states[k % states.length], first: FIRST[(k + Math.floor(k / states.length)) % FIRST.length] };
  });
}

function personLines(runDir, row, more) {
  const p = read(runDir, 'panel.json').personas.find((x) => x.id === row.personaId), { age, ...facts } = p.facts;
  return [`### ${p.id}`, '', `- 화면: ${row.screen}`, `- 과업: ${row.task}`, `- 먼저 볼 상태: \`${row.state.key}\`(${row.state.caption})`, `- 먼저 볼 것: ${row.first}`,
    `- 사람: ${[`${age}세`, ...Object.values(facts)].filter(Boolean).join(', ')}`, `- 요약: ${p.summary}`,
    ...(p.assumptions.length ? [`- 가정: ${p.assumptions.map((a) => `${ASSUMPTION[a.field]} ${a.value}(${a.reason})`).join(', ')}`] : []),
    `- 원문: ${join(runDir, 'private/replaced', `${p.id}.json`)}`, ...more, ''];
}

function screenLines(runDir, id) {
  const s = read(runDir, 'screen-plan.json').screens.find((x) => x.id === id), index = join(runDir, 'shots/cur/index.json'), shots = existsSync(index) ? readJson(index).states : [];
  const pictures = (key) => shots.find((x) => x.screen === id && x.key === key)?.tiles?.map((t) => join(runDir, t.file)).join(', ') || '그림 없음';
  return [`### ${id} ${s.title}`, '', `- 화면 파일: ${join(runDir, 'agents/screens', `${id}.json`)}`, ...s.states.map((x) => `- 상태 \`${x.key}\`(${x.caption}): ${pictures(x.key)}`), ''];
}

/** The brief of one opinion agent: `people` are rows of placed(), `out` is the file it writes, `extra` what stands before the people. */
function opinionBrief(runDir, { people, out, extra = [], more = () => [] }) {
  return ['# 의견 에이전트가 할 일', '', `아래 ${people.length}명의 의견을 한 사람에 하나씩 써서 ${join(runDir, out)} 에 \`{ "opinions": [...] }\` 로 저장한다. 다른 파일은 쓰거나 고치지 않는다. 읽을 것은 여기 경로를 적은 파일뿐이다.`, '',
    '## 규칙', '', sectionOf('opinions.md', '### 의견 에이전트', '- 할 일'), '', ...extra,
    '## 사람', '', ...people.flatMap((row) => personLines(runDir, row, more(row))), '## 화면', '', ...[...new Set(people.map((r) => r.screen))].flatMap((id) => screenLines(runDir, id)),
    '## 형식', '', '`id` 는 적지 않고, `verdict` 와 `verdictReason` 은 `""`, `attempt` 는 1 로 적는다.', '', sectionOf('contracts.md', '## 5, 6단계: opinions.json'), ''].join('\n');
}

/** `list` in parts of 5, or 4 to 6 when they do not divide. */
function parts(list) {
  const n = Math.max(1, Math.ceil(list.length / PEOPLE_MAX), Math.round(list.length / PEOPLE)), at = (i) => Math.round((i * list.length) / n);
  return Array.from({ length: n }, (_, i) => list.slice(at(i), at(i + 1)));
}

const briefOf = (what) => `agents/brief-${what}.md`;
/** Writes the briefs of a new table and returns those whose opinions are not there yet. The briefs of a table in use stay. */
export function opinionBriefs(runDir, { fresh }) {
  if (fresh) for (const [i, people] of parts(placed(runDir)).entries()) writeFileAtomic(join(runDir, briefOf(`opinions-${nameOf(i + 1)}`)), opinionBrief(runDir, { people, out: `agents/opinions-${nameOf(i + 1)}.json` }));
  const written = readdirSync(join(runDir, 'agents'));
  return written.filter((f) => /^brief-opinions-\d+\.md$/.test(f) && !written.includes(f.replace(/^brief-(.*)\.md$/, '$1.json'))).sort().map((f) => join(runDir, 'agents', f));
}

// ---------- asked again ----------

/** What was said of a screen already: the elements with the words. The person who is asked again is left out. */
const takenLines = (opinions, screen, ids) => opinions.filter((o) => o.screen === screen && o.stance === 'issue' && !ids.includes(o.id)).map((o) => `- ${screen} \`${o.selector || '화면 전체'}\`${o.objectLabel ? `(${o.objectLabel})` : ''}: ${said(o.text)}`);

/** `again` is [{ id, why }] of opinions. The same number is used until its opinions are there. */
export function againBriefs(runDir, docs, again) {
  if (!again.length) return [];
  const { opinions } = docs.get('opinions.json').value, rows = placed(runDir), ids = again.map((a) => a.id), of = (id) => opinions.find((o) => o.id === id);
  const wanted = again.map(({ id, why }) => ({ ...rows.find((r) => r.personaId === of(id).personaId && r.screen === of(id).screen), id, why })).filter((r) => r.personaId), screens = [...new Set(wanted.map((r) => r.screen))];
  const extra = ['## 이미 나온 말', '', '아래 요소를 같은 까닭으로 다시 고르지 않는다. 말만 바꿔 같은 뜻을 적지도 않는다. 그 사람의 상황에서 그 화면의 다른 곳이나 빠진 정보를 보고, 새로 볼 것이 없으면 `no-issue` 로 적는다.', '', ...screens.flatMap((s) => takenLines(opinions, s, ids)), ''];
  const free = Array.from({ length: 99 }, (_, i) => `opinions-redo-${nameOf(i + 1)}`).filter((name) => !existsSync(join(runDir, `agents/${name}.json`)));
  return parts(wanted).map((people, i) => {
    const file = join(runDir, briefOf(free[i])), more = (row) => [`- 다시 받는 까닭: ${row.why}`, `- 먼저 낸 의견: ${said(of(row.id).text)}`];
    writeFileAtomic(file, opinionBrief(runDir, { people, out: `agents/${free[i]}.json`, extra, more }));
    return file;
  });
}

// ---------- is the first problem solved ----------

/** The brief of the agent that writes agents/recheck-<id>.json. The run has its question in modify/recheck-input.json. */
export function recheckBrief(runDir, id) {
  const { items } = read(runDir, 'modify/recheck-input.json'), file = join(runDir, briefOf(`recheck-${id}`));
  const pictures = (x) => x.pictures.map((list, i) => `- ${i + 1}번째로 볼 그림: ${list.map((f) => join(runDir, f)).join(', ') || '없음'}`);
  writeFileAtomic(file, ['# 해소 확인 에이전트가 할 일', '', `아래 항목마다 두 그림을 열어 보고 결과를 ${join(runDir, `agents/recheck-${id}.json`)} 에 저장한다. 다른 파일은 쓰거나 고치지 않는다.`, '',
    '## 규칙', '', sectionOf('modify.md', '### 해소 확인 에이전트', '- 할 일'), '', '## 항목', '',
    ...items.flatMap((x) => [`### ${x.item}`, '', `- \`order\`: \`${x.order}\``, `- 화면과 상태: ${x.screen}, \`${x.state}\``, `- 처음 문제(\`problem\`): ${x.problem.join(' / ')}`, `- 승인한 내용(\`fix\`): ${x.fix.join(' / ')}`, ...pictures(x), '']),
    '## 형식', '', sectionOf('contracts.md', '## 13단계: recheck.json'), ''].join('\n'));
  return file;
}

// ---------- do the slides fit their pictures ----------

/** `slide` is what look.mjs keeps of a slide: { now, head, body, result, changed }. */
export const slideLines = ({ now, head, body, result, changed, texts }) => [`장의 글: ${Object.entries({ now, head, body }).filter(([, text]) => text).map(([k, text]) => `${k} ${said(text)}`).join(', ')}`,
  `결과 표시: ${result || '없음'}`, ...(changed.length ? changed.map((c) => `바뀐 값: ${c}`) : ['바뀐 값: 변경 묶음에서 찾은 것이 없음']),
  ...(texts ? [`상자 안 글자: ${[['현재 화면', texts.cur], ['개선 화면', texts.aft]].map(([name, list]) => `${name}에만 ${list.length ? quoted(list) : '있는 것은 없음'}`).join('. ')}`] : [])];

/** What the slide has to answer. A title spoke of the field beside the button that the opinion was about, and nobody saw it. */
const aboutOf = (o) => (o ? [`- 의견: ${said(o.text)}`, ...(o.selector ? [`- 의견이 가리킨 요소: ${o.objectLabel ? `${o.objectLabel}(\`${o.selector}\`)` : `\`${o.selector}\``}`] : [])] : []);
/** `file` is the record of the screen and `rows` its rows that wait for an answer. */
export function slideBrief(runDir, screen, { file, rows }) {
  const { slides } = read(runDir, `briefing/${screen}.json`), { opinions } = read(runDir, 'opinions.json'), out = join(runDir, briefOf(`slides-${screen}`));
  const opinionOf = (r) => opinions.find((o) => o.id === slides[Number(/(\d+)번째/.exec(r.id)[1]) - 1].opinion), picture = (name, p) => `- ${name}: ${p ? join(runDir, p.file) : '없음'}`;
  writeFileAtomic(out, ['# 장 검토 에이전트가 할 일', '', `아래 장마다 그림을 열어 보고 ${join(runDir, file)} 의 같은 \`id\` 줄에 \`saw\`, \`fits\`, \`fix\` 를 적는다. 다른 칸과 다른 파일은 고치지 않는다.`, '',
    '## 규칙', '', sectionOf('briefing.md', '## 검토 에이전트', '- 할 일'), '', '## 장', '',
    ...rows.flatMap((r) => [`### ${r.id}`, '', picture('현재 화면', r.cur), picture('개선 화면', r.aft), ...aboutOf(opinionOf(r)), ...(r.slide ? slideLines(r.slide).map((l) => `- ${l}`) : []), ''])].join('\n'));
  return out;
}

// ---------- for the session ----------

/** One line for each agent. */
export const handOver = (what, files) => (files.length ? [`${what} ${files.length}개에 아래 한 줄씩을 그대로 맡김${files.length > 1 ? '(함께 띄움)' : ''}. 할 일을 세션의 말로 옮기거나 줄이거나 더하지 않음`, ...files.map((f) => `  다음 파일을 읽고 적힌 대로 함: ${f}`)] : []);
