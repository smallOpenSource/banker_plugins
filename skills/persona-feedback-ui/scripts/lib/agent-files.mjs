// agent-files.mjs: what the sub-agents wrote, held against what the session made of it.
//   notWritten(runDir, docs)      { texts, verdicts }: opinions whose words or verdict no file in agents/ has, before the freeze
//   unmerged(runDir, docs, ids)   opinions of these that an agent wrote again and the session has not taken over yet
//   rechecksOf(runDir, id, items) the answers of agents/recheck-<id>*.json, and whether an agent or the session wrote them
//   slidesBy(runDir)              whether an agent or the session looked at the slides of the briefing, '' when no record tells
//   noteWriters(runDir, docs)     keeps in agents/writers.json who wrote the opinions and the names, as far as a record tells
//   madeLines(runDir)             how the opinions, names, items and previews came about, counted for the user
// A session wrote an opinion that did not fit the screen again by itself, gave it the verdict "confirmed", and told the
// user it had been made again. It also told of five agents where one had written everything. So the words and verdicts
// have to be in a file of an agent, and the numbers in the report are counted here.
// Claude Code keeps a record of every sub-agent. Without one (Codex, a removed record) nobody can tell who wrote a file:
// then nothing is refused for that and the lines say so.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { changedHere, droppedHere, droppedLine } from './changed-values.mjs';
import { fixesOf, slidesSeen } from './look.mjs';
import { readJson, readRun, writeJson } from './run-state.mjs';
import { claudeRecord } from './said-since.mjs';
import { sourcesIn } from './schema.mjs';
import { sessionsOf } from './turn.mjs';

const WRITERS = 'agents/writers.json', OURS = ['asked-again.json', 'writers.json'];
/** How many people one agent writes for at most (references/opinions.md says 5, or up to 6 when they do not divide). */
const PEOPLE_MAX = 6;

// ---------- the files in agents/ ----------

const objectsIn = (v) => (v && typeof v === 'object' ? [...(Array.isArray(v) ? [] : [v]), ...Object.values(v).flatMap(objectsIn)] : []);
/** Every object of the JSON files right in agents/, whatever stands around it: agents write a list, { opinions: [...] } or one alone. */
function rowsOf(runDir) {
  const dir = join(runDir, 'agents'), files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json') && !OURS.includes(f)).sort() : [];
  return files.flatMap((file) => {
    try { return objectsIn(readJson(join(dir, file))).map((row) => ({ file, row })); } catch { return []; } // half written: its rows are not there
  });
}

const plain = (s) => (typeof s === 'string' ? s.replace(/\r\n?/g, '\n').trim() : null);
/** A redone opinion may come without the fields that did not change, so only those that are there are compared. */
const isOpinion = (row, o) => plain(row.text) === plain(o.text) && ['personaId', 'screen', 'stance'].every((k) => row[k] === undefined || row[k] === o[k]);
const isVerdict = (row, o) => row.id === o.id && row.verdict === o.verdict;

// ---------- the record of Claude Code ----------

const TOOL = Buffer.from('"tool_use"');
/** What a record wrote or ran: { path, text } of its file and shell tools. Pictures make a record large, so other lines are not parsed. */
function writesIn(file) {
  const bytes = readFileSync(file), out = [];
  for (let at = 0; at < bytes.length;) {
    const end = bytes.indexOf(10, at), line = bytes.subarray(at, end < 0 ? bytes.length : end);
    at += line.length + 1;
    if (!line.includes(TOOL)) continue;
    let content;
    try { content = JSON.parse(line.toString('utf8')).message?.content; } catch { continue; }
    for (const { type, name, input } of Array.isArray(content) ? content : []) {
      if (type !== 'tool_use' || !['Write', 'Edit', 'Bash', 'PowerShell'].includes(name)) continue;
      out.push({ path: input.file_path?.replaceAll('\\', '/') ?? '', text: [input.content, input.new_string, input.command].filter((s) => typeof s === 'string').join('\n') });
    }
  }
  return out;
}

/** { session, agents }: the writes of the sessions of this run and of each of their agents, or null when a record is missing. */
function recordOf(runDir, env) {
  const files = sessionsOf(runDir, env).map((id) => claudeRecord(id, env)[0]);
  if (!files.length || files.includes(undefined)) return null;
  try {
    const agents = files.flatMap((f) => {
      const dir = join(f.replace(/\.jsonl$/, ''), 'subagents');
      return existsSync(dir) ? readdirSync(dir).filter((n) => /^agent-.*\.jsonl$/.test(n)).map((n) => join(dir, n)) : [];
    });
    return { session: files.flatMap(writesIn), agents: agents.map(writesIn) };
  } catch { return null; }
}

const holds = (text, words) => text.includes(words) || text.includes(JSON.stringify(words).slice(1, -1));
const wroteFile = (writes, file) => writes.some((w) => w.path.endsWith(`/${file}`));
const wroteWords = (writes, file, words) => writes.some((w) => (w.path ? w.path.endsWith(`/${file}`) : w.text.includes(file)) && holds(w.text, words));

/** Whether the session itself put these words into the file: it did, and no agent wrote that file or, for an opinion, those words. */
const bySession = (record, file, words, unique) => wroteWords(record.session, `agents/${file}`, words)
  && !record.agents.some((a) => wroteFile(a, `agents/${file}`) || a.some((w) => w.text.includes(file) || (unique && holds(w.text, words))));

// ---------- before the freeze ----------

const taskOf = (rows, o) => rows.find((r) => r.personaId === o.personaId && r.screen === o.screen)?.task ?? '';
/** The files of an opinion or a verdict that count. With a record of agents, a file that the session wrote does not. */
const filesOf = (all, record, fits, words, unique) => [...new Set(all.filter(({ row }) => fits(row)).map((r) => r.file))].filter((f) => !record?.agents.length || !bySession(record, f, words, unique));

/** The opinions whose words no file of an agent has, those whose verdict none has, and what to do about each kind. */
export function notWritten(runDir, docs, env = process.env) {
  const { opinions } = docs.get('opinions.json').value, { rows } = docs.get('assignments.json').value, all = rowsOf(runDir), record = recordOf(runDir, env), out = [];
  const texts = opinions.filter((o) => !filesOf(all, record, (row) => isOpinion(row, o), o.text.trim(), true).length);
  const verdicts = opinions.filter((o) => o.verdict && !filesOf(all, record, (row) => isVerdict(row, o), o.verdict, false).length);
  if (texts.length) out.push(`의견 에이전트가 쓴 파일(agents/)에 없는 의견 ${texts.length}건: ${texts.map((o) => `${o.id}(${o.personaId}, ${o.screen} ${taskOf(rows, o)})`).join(', ')}. 세션이 쓴 의견은 동결하지 않음. 의견 에이전트가 다시 쓴 글을 그대로 옮김`);
  if (verdicts.length) out.push(`검토 에이전트가 쓴 파일(agents/)에 없는 판정 ${verdicts.length}건: ${verdicts.map((o) => `${o.id} ${o.verdict}`).join(', ')}. 세션이 내린 판정은 동결하지 않음. 의견을 쓰지 않은 검토 에이전트에 그 의견을 맡겨 새 파일(예: agents/verdicts-redo-${verdicts[0].id}.json)에 id, verdict, verdictReason 을 쓰게 하고 그 판정을 그대로 옮김`);
  return { texts, verdicts, problems: out };
}

/** The opinions among `ids` that a file agents/opinions-redo-*.json answers with words that are not in opinions.json yet. */
export function unmerged(runDir, docs, ids) {
  const { opinions, discarded } = docs.get('opinions.json').value, again = rowsOf(runDir).filter(({ file, row }) => file.startsWith('opinions-redo-') && plain(row.text));
  return opinions.filter((o) => ids.includes(o.id)).flatMap((o) => {
    const old = [o, ...discarded.filter((d) => d.id === o.id)].map((x) => plain(x.text)), found = again.filter(({ row }) => row.personaId === o.personaId && !old.includes(plain(row.text))).at(-1);
    return found ? [{ id: o.id, file: found.file }] : [];
  });
}

// ---------- is the first problem solved ----------

/** { checks, by }: the last answer to each item in the files for this page. `by` is 'agent', 'session' or '' when no record tells. */
export function rechecksOf(runDir, id, items, env = process.env) {
  const record = recordOf(runDir, env), all = rowsOf(runDir).filter(({ file }) => file.startsWith(`recheck-${id}`));
  const own = (x) => Boolean(record) && bySession(record, x.file, x.row.item, false), found = items.flatMap((x) => all.filter(({ row }) => row.item === x.item && row.order === x.order && row.result).slice(-1));
  const wrote = (file) => record?.agents.some((a) => a.some((w) => w.path.endsWith(`/agents/${file}`) || w.text.includes(file)));
  const refused = record?.agents.length ? found.filter(own) : [];
  return { checks: found.filter((x) => !refused.includes(x)).map((x) => x.row), refused: refused.map((x) => x.row.item), by: found.some(own) ? 'session' : found.length && found.every((x) => wrote(x.file)) ? 'agent' : '' };
}

// ---------- who looked at the slides ----------

export function slidesBy(runDir, env = process.env) {
  const record = recordOf(runDir, env), { rows } = slidesSeen(runDir);
  if (!record || !rows.length) return '';
  const byAgent = (r) => record.agents.some((a) => wroteWords(a, r.record, r.saw));
  return rows.every(byAgent) ? 'agent' : rows.some((r) => !byAgent(r) && wroteWords(record.session, r.record, r.saw)) ? 'session' : '';
}

// ---------- who wrote ----------

/** Who wrote the names: 'agent', 'session', or '' when the record does not tell. */
function namesBy({ session, agents }) {
  const wrote = (writes) => writes.some((w) => /names[\w-]*\.json/.test(w.path || w.text));
  return agents.some(wrote) ? 'agent' : wrote(session) ? 'session' : '';
}

/** Writes and returns { files, agents, most, unknown, names }: how many opinion files and writers there are, and the most people of one. */
export function noteWriters(runDir, docs, env = process.env) {
  const { opinions } = docs.get('opinions.json').value, all = rowsOf(runDir), record = recordOf(runDir, env), people = new Map(), files = new Set(), unknown = [];
  for (const o of opinions) {
    const from = [...new Set(all.filter(({ row }) => isOpinion(row, o)).map((r) => r.file))];
    from.forEach((f) => files.add(f));
    const who = record ? record.agents.findIndex((a) => a.some((w) => holds(w.text, o.text.trim()) || from.some((f) => w.path.endsWith(`/agents/${f}`)))) : -1;
    if (who < 0) unknown.push(o.id); else people.set(who, (people.get(who) ?? new Set()).add(o.personaId));
  }
  const now = { schemaVersion: 1, files: files.size, agents: record ? people.size : null, most: Math.max(0, ...[...people.values()].map((p) => p.size)), unknown: record ? unknown : [], names: record ? namesBy(record) : '' };
  writeJson(join(runDir, WRITERS), now);
  return now;
}

const writersLine = (w, count) => {
  if (!w) return `의견 ${count}건. 누가 몇 개의 파일에 썼는지는 기록에 없음`;
  const known = w.agents === null ? '에이전트가 몇이었는지는 기록에 없음' : `쓴 하위 에이전트 ${w.agents}개${w.most > PEOPLE_MAX ? `. 한 에이전트가 ${w.most}명의 의견을 씀(정한 것은 5명씩)` : ''}`;
  return `의견 ${count}건, 의견 파일 ${w.files}개, ${known}${w.unknown.length ? `. 하위 에이전트의 기록에서 쓴 에이전트를 찾지 못한 의견 ${w.unknown.length}건: ${w.unknown.join(', ')}` : ''}`;
};
/** The notice of `opinions check` when one agent wrote for too many people. */
export const crowdedAgent = (w) => (w.most > PEOPLE_MAX ? [`${writersLine(w, w.most)}. 말투와 지적이 비슷해지기 쉬움. 확인 2의 글과 결과 보고에 나옴`] : []);

// ---------- the lines for the user ----------

const VERDICT = { confirmed: '화면에서 확인한 의견', 'screen-wide': '화면 전체에 대한 의견', 'route-mismatch': '다른 화면이나 상태의 의견', 'not-found': '화면에서 찾지 못한 의견' };
/** Who looked whether the first problems are solved. No line before `compare` asked. */
function recheckLine(runDir) {
  const { recheckByAgent: agent, recheckBySession: own } = readRun(runDir).phases.compare.metrics ?? {};
  return agent === undefined ? [] : [`처음 문제가 풀렸는지의 확인: ${agent ? '하위 에이전트가 봄' : own ? '하위 에이전트 없이 구현한 세션이 직접 봄' : '누가 봤는지 기록에 없음'}`];
}
/** Who looked at the slides and what is left of it. No line before there are slides. */
function slideLines(runDir) {
  const { slides, unseen, left, wrong, unsaid, rows } = slidesSeen(runDir), { slidesByAgent: agent, slidesBySession: own } = readRun(runDir).phases['after-wording'].metrics ?? {};
  return [...(rows.length ? [`브리핑의 장 ${rows.length}개의 검토: ${agent ? '하위 에이전트가 봄' : own ? '하위 에이전트 없이 세션이 직접 본 장이 있음' : '누가 봤는지 기록에 없음'}`] : []),
    ...(unseen ? [`브리핑의 장 ${slides}개 가운데 ${unseen}개는 아무도 검토하지 않음. 상자가 엉뚱한 곳을 가리킬 수 있음`] : []),
    ...(wrong.length ? [`검토자가 그림과 다르다고 한 채 남은 장 ${wrong.length}개`, ...wrong.map((x) => `  ${x}`)] : []),
    ...(unsaid.length ? [`상자 안 글자가 달라졌는데 장의 글이 말하지 않은 채 남은 장 ${unsaid.length}개`, ...unsaid.map((x) => `  ${x}`)] : []),
    ...(left.length ? [`브리핑의 검토에서 나왔으나 고치지 않은 점 ${left.length}건`, ...left.map((x) => `  ${x}`)] : [])];
}
const NAMES = { agent: '하위 에이전트가 찾음', session: '하위 에이전트 없이 세션이 찾음' };

/** Which findings became items, and which did not and why. Every opinion is in one of the counts. */
function itemLines(opinions, { items, excluded = [] }) {
  const used = new Set(items.flatMap(sourcesIn)), left = opinions.filter((o) => !used.has(o.id)), silent = new Set(left.filter((o) => o.stance === 'no-issue').map((o) => o.id)), told = new Set(excluded.flatMap((x) => x.sources));
  const named = (id) => (/^U/.test(id) ? `${id}(받은 관찰)` : /:/.test(id) ? `${id.split(':')[0]} 화면 조사에서 본 것` : `${id}(${VERDICT[opinions.find((o) => o.id === id)?.verdict] ?? '판정 없음'})`);
  const reasons = [...excluded.map((x) => ({ ids: x.sources.filter((id) => !silent.has(id)), why: x.why })), ...left.filter((o) => !silent.has(o.id) && !told.has(o.id)).map((o) => ({ ids: [o.id], why: o.verdictReason || '까닭을 적지 않음' }))];
  return [`항목의 근거가 된 의견 ${opinions.length - left.length}건, 지적했으나 항목으로 만들지 않은 의견 ${left.length - silent.size}건, 지적 없음 ${silent.size}건`,
    ...reasons.filter((x) => x.ids.length).map((x) => `  항목으로 만들지 않음: ${[...new Set(x.ids.map(named))].join(', ')}. ${x.why}`)];
}

/** The values of the page that the changes replace, read from the change sets. An item may name none of them. */
function changedLines(runDir) {
  const approved = existsSync(join(runDir, 'approval-2.json')), list = (what, unit, rows, on) => (rows.length ? [`${what} ${rows.length}${unit}`, ...rows.map((c) => `  ${c.items.join(', ')} ${c.line}${c.held ? `(보류한 항목. 따로 승인하면 ${on})` : ''}`)] : []);
  return [...list(approved ? '구현한 변경이 바꾼 기존 값' : '승인하면 바뀌는 기존 값', '곳', changedHere(runDir), '바뀜'),
    ...list(approved ? '구현한 변경으로 화면에서 사라진 글자' : '승인하면 화면에서 사라지는 글자', '개', droppedHere(runDir).map((d) => ({ ...d, line: droppedLine(d) })), '사라짐')];
}

/** What the session did and did not do, from the files of the run. For checkpoint 2 and the last message, to be copied as they are. */
export function madeLines(runDir) {
  const read = (f) => (existsSync(join(runDir, f)) ? readJson(join(runDir, f)) : null), { opinions, discarded } = read('opinions.json'), { personas } = read('panel.json'), writers = read(WRITERS);
  const rows = rowsOf(runDir), summed = personas.filter((p) => rows.some(({ row }) => plain(row.summary) === plain(p.summary))).length, { left, untold } = fixesOf(runDir);
  return [
    writersLine(writers, opinions.length),
    ...(discarded.length ? [`다시 만든 의견 ${discarded.length}건`, ...discarded.map((d) => `  ${d.id} 첫 의견을 버린 까닭: ${d.reason}`)] : []),
    ...itemLines(opinions, read('items.json')),
    ...changedLines(runDir),
    `합성 인물의 이름: ${NAMES[writers?.names] ?? '누가 찾았는지 기록에 없음'}. 요약: ${summed === personas.length ? `${summed}명 모두 하위 에이전트가 쓴 글` : `${personas.length}명 가운데 ${personas.length - summed}명의 글은 누가 썼는지 확인하지 못함(agents/ 의 파일에 같은 글이 없음)`}`,
    ...recheckLine(runDir),
    ...slideLines(runDir),
    ...(left.length ? [`시안의 그림 검토에서 나왔으나 고치지 않은 점 ${left.length}건`, ...left.map((x) => `  ${x}`)] : []),
    ...(untold.length ? [`본 것만 적고 고칠 점이 있는지는 적지 않은 시안 그림 ${untold.length}장: ${untold.join(', ')}`] : []),
  ];
}
