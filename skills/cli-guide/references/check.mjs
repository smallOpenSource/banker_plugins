// 원고 검사. error 는 html 을 만들 수 없거나 따라 하면 틀리는 것, warn 은 사람이 보고 정할 것
import { resolveFlow } from './flow.mjs';
import { nodes, textsOf } from './parse.mjs';
import { linksIn, proseFaults } from './prose.mjs';
import { quoteStates, withoutHere } from './quotes.mjs';
import { hasSecret } from './secrets.mjs';
import { asWritten, defaults, expand, isBlank, REF, refAt, shownKeys } from './values.mjs';

// 한 줄씩 봄. 줄 잇기는 먼저 이음
const DANGER = [
  /\brm\s+(?:-\S+\s+)*(?:-\w*[rR]|--recursive\b)/, /\bgit\s+(?:\S+\s+)*?(?:reset\s+--hard|clean\s+-\w*f|push\s+(?:\S+\s+)*(?:--force|-f\b)|branch\s+-D|checkout\s+--\s)/, /\b(?:rmdir|rd)\s+(?:\/\w\s+)*\/s/i, /\bdel\s+(?:\/\w\s+)*\/[sq]/i,
  /\bRemove-Item\b.*-Recurse/i, /\b(?:DROP|TRUNCATE)\s+(?:TABLE|DATABASE|SCHEMA)\b/i, /\bDELETE\s+FROM\b/i, /\bmkfs/, /\bdd\s+.*\bof=/, /\b(?:FLUSHALL|FLUSHDB)\b/i,
  /\bdocker\s+(?:system|volume)\s+(?:prune|rm)/, /\bdocker[ -]compose\b.*\sdown\b.*\s(?:-v|--volumes)\b/, /\bkubectl\b[^;|&]*\sdelete\b/, /\bhelm\s+(?:uninstall|delete)\b/, /\bterraform\s+destroy\b/,
  /\b(?:shutdown|reboot)\b/, /\bchmod\s+(?:-\w+\s+)*777\b/, /\bfind\b.*\s-delete\b/, /\brsync\b.*\s--delete/, /\brobocopy\b.*\/(?:MIR|PURGE)\b/i,
];
const VAGUE = /(?:첫|두|세|네|다섯) ?번째 명령|(?:^|\s)(?:위|앞|아래|다음)의? 명령/;
const DECO = /[\u2192\u21d2\u00b7\u2026\u2014\u2013\u203b\u2605\u2713\u2717\u25cf\u25a0]|\p{Extended_Pictographic}/u;
const live = (n) => n.t === 'cmd' && n.shell !== 'output';

function checkText(doc, line, t, add) {
  for (const [level, why] of proseFaults(doc, t)) add(level, line, why);
  if (VAGUE.test(t)) add('warn', line, `무엇을 가리키는지 흐림. 단계 이름으로 적음: ${t}`);
  if (DECO.test(t.replace(/`[^`]*`/g, ''))) add('warn', line, `장식 기호나 그림 문자: ${t}`);
}

function checkNames(doc, add) {
  const all = [{ name: doc.title, line: 1 }, ...doc.places.flatMap((p) => [p, ...p.steps])];
  for (const { name, line } of all) {
    checkText(doc, line, name, add);
    if (linksIn(name).length) add('error', line, `제목에는 링크를 못 씀. 본문으로 옮김: ${name}`);
  }
}

function checkSecret(doc, node, add) {
  if (textsOf(node).some((t) => hasSecret(expand(doc, t), true)) || [node.body ?? '', node.where ?? ''].some((t) => hasSecret(expand(doc, t)))) add('error', node.line, '토큰이나 암호로 보이는 글자. 값 대신 입력하는 방법을 적음');
}

const INNER = /^\s*(?:(?:sudo|nohup|time)\s+(?:-\S+\s+)*|\w+=\S*\s+)*(?:ssh|(?:ba|z)?sh\s+-\w*c|cmd(?:\.exe)?\s+\/c|(?:powershell|pwsh)\b.*\s-c\w*)\s/i;

// 바깥 큰따옴표의 글이 안쪽 셸로 넘어가는데, 값을 안에서 \" 로 한 번 더 감싸지 않음
function reachesInner(body, states, at) {
  const outside = [...body.slice(0, at)].map((c, i) => (states[i] === '' ? c : '')).join(''), open = states.lastIndexOf('', at);
  const command = outside.split(/;|&&|\|\|?|(?<!\\)\n/).at(-1);
  return INNER.test(command) && (body.slice(open, at).match(/\\"/g) ?? []).length % 2 === 0;
}

// text 종류의 값에는 빈칸이 들어가므로 큰따옴표 안에만 둠. 그 따옴표가 안쪽 셸로 넘어가면 ; 와 & 가 살아남
function checkQuotes(doc, node, add) {
  const states = quoteStates(node.body, node.shell);
  for (const m of node.body.matchAll(REF)) {
    const { key } = refAt(doc, m[0]), state = states[m.index];
    if (doc.inputs[key]?.spec.kind !== 'text' || state === 'here' || state === "'\"") continue;
    if (state !== '"') add('error', node.line, `{{${key}}} 는 빈칸이 들어가는 값. 큰따옴표 안에 적음`);
    else if (reachesInner(node.body, states, m.index)) add('warn', node.line, `{{${key}}} 가 안쪽 셸의 명령으로 넘어감. 값의 ; 나 & 가 명령을 끊음. 안에서 \\" 로 한 번 더 감쌈`);
  }
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fixed = (doc) => Object.entries(doc.inputs).filter(([, d]) => !isBlank(d.value) && d.value.length >= 4)
  .map(([key, d]) => ({ key, d, re: new RegExp(`(?<![\\w가-힣./\\\\-])${escRe(d.value)}(?![\\w가-힣-]|[./\\\\][\\w가-힣])`) }));

const MARKUP = /^(?:a|b|body|br|code|div|form|h[1-6]|head|html|i|img|input|li|link|meta|ol|p|pre|script|span|style|table|td|th|title|tr|ul|xml)$/i;

// 한글이 들어 있어도 자리가 아닌 것: 주석, 속성이 있는 태그, 크기 비교
const NOT_SPOT = /^<(?:!--|\d|[a-z][\w:.-]*\s+[\w:.-]+\s*=)/i;

// 사용자가 바꿔야 하는데 입력란이 아닌 <자리>. html 과 xml 태그, 입출력 방향 기호는 뺌. 돌려주는 것: [level, 글자]
function looseSpot(node, raw) {
  const korean = [...raw.matchAll(/<(?=\S)[^<>|&\n]*[가-힣][^<>|&\n]*(?<=\S)>/g)].map((m) => m[0]).find((t) => !NOT_SPOT.test(t));
  if (korean) return ['error', korean];
  if (node.shell === 'text') return null;
  const s = withoutHere(raw, node.shell);
  const m = [...s.matchAll(/(?<![<\w])<([a-z][\w-]*)>(?!\S*>)/gi)].find(([, name]) => !MARKUP.test(name) && !raw.includes(`</${name}>`));
  return m ? [/^["']<[^>]+>["']/.test(s.slice(m.index - 1)) ? 'warn' : 'error', m[0]] : null;
}

function checkCommand(doc, node, add, literals) {
  if (!node.where && live(node)) add('warn', node.line, '어디서 실행하는지(폴더나 창)가 없음. 예: ```bash /srv/app');
  const raw = node.body.replace(REF, '\ue000'), loose = live(node) && looseSpot(node, raw);
  if (loose) add(loose[0], node.line, `사용자가 바꿔야 하는 ${loose[1]} 가 입력란이 아님. guide.json 의 inputs 에 넣고 {{이름}} 으로 씀`);
  for (const { key, d, re } of literals) if (re.test(raw)) add('warn', node.line, `입력란 "${d.label}" 의 기본값(${d.value})을 글자로 적음. 함께 바뀌어야 하면 {{${key}}}`);
  if (live(node)) checkQuotes(doc, node, add);
}

const DANGER_NOTE = '지우거나 되돌리기 어려운 명령. 같은 단계에서 명령보다 앞에 "경고" 로 시작하는 문단이 없음';
const dangerous = (t) => t.replace(/[\\^`][ \t]*\n\s*/g, ' ').split('\n').some((row) => DANGER.some((re) => re.test(row)));

function checkDanger(doc, list, early, add) {
  let warned = early;
  for (const n of list) {
    warned ||= n.warn;
    if (live(n) && !warned && dangerous(expand(doc, n.body))) add('warn', n.line, DANGER_NOTE);
  }
}

function checkSteps(doc, add) {
  const silent = [];
  for (const p of doc.places) {
    if (!p.lead.length && !p.steps.length) add('warn', p.line, `빈 자리: ${p.name}`);
    checkDanger(doc, p.lead, false, add);
    for (const s of p.steps) {
      if (!s.nodes.length) add('warn', s.line, `빈 단계: ${s.name}`);
      checkDanger(doc, s.nodes, p.lead.some((n) => n.warn), add);
      if (s.nodes.length && live(s.nodes.at(-1))) silent.push(`${p.name}/${s.name}`);
    }
  }
  if (silent.length) add('warn', '', `명령 뒤에 정상과 실패를 가르는 글이 없는 단계 ${silent.length}개: ${silent.join(', ')}`);
}

function checkInputs(doc) {
  const shown = shownKeys(doc, nodes(doc));
  for (const [k, d] of Object.entries(doc.inputs)) {
    if (!shown.has(k) && !(d.from && shown.has(d.from[0])) && doc.refs.some((r) => r.key === k)) doc.report('warn', `inputs.${k}`, `글에만 쓰여 고칠 곳이 화면에 없음: ${d.label}. 쓰기 전의 명령 칸 머리에 [+${k}]`);
  }
  if (Object.values(defaults(doc)).some((v) => hasSecret(v))) doc.report('error', 'inputs', '기본값에 토큰이나 암호로 보이는 글자가 있음');
}

// 돌려주는 것: { flow, errors, warns }
export function checkGuide(doc) {
  const add = (level, line, text) => doc.problems.push({ level, at: line ? `guide.md:${line}` : 'guide.md', text });
  const literals = fixed(doc);
  checkNames(doc, add);
  for (const { node } of nodes(doc)) {
    for (const t of textsOf(node)) checkText(doc, node.line, t, add);
    checkSecret(doc, node, add);
    if (node.t === 'cmd') checkCommand(doc, node, add, literals);
  }
  checkSteps(doc, add);
  checkInputs(doc);
  if (/^예시:/.test(doc.title)) add('warn', 1, '틀의 예시 그대로임. 제목과 내용을 바꿈');
  const flow = resolveFlow(doc);
  for (const p of doc.problems) p.text = asWritten(doc, p.text);
  const of = (lv) => doc.problems.filter((p) => p.level === lv);
  return { flow, errors: of('error'), warns: of('warn') };
}
