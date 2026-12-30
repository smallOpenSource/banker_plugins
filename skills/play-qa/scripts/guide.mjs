// guide.mjs - 화면의 안내 한 줄을 조작마다 나눠 읽음
// 줄을 입력(키, 누르기, 끌기)과 그 사이의 글로 나누고, 글을 구분자, 쌍점, 조사, 줄 전체의 차례로 어느 입력의 것인지 가름.
// 가르지 못한 것은 짐작하지 않고 unread 로 냄

const START = /시작|이어\s*하기|계속\s*하|\bstart|\bbegin|(?<!how\s)\bto\s+play\b|^\W*play\W*$|\bplay\s+(?:now|game)|\bcontinue/i;
const AGAIN = /(?:다시|새로)\s*(?:시작|하기)|처음부터|재시작|재개|일시\s*(?:정지|중지)|멈춤|\bre-?start\w*|\bresum\w*|\b(?:un)?paus\w*|\bretry|\b(?:start|play)\s+(?:over|again)/gi; // 처음 시작이 아니라 놀이 도중의 조작
const WHEN = /시작\s*(?:되면|하면|(?:한|된|하기)?\s*(?:뒤|후|전)(?:에|부터)?(?!\S)|\s화면에서)|\b(?:after|when|once|before)\b[^,.;]*?\bstart\w*\b/gi; // 때를 말할 뿐임
// 이기고 지는 조건. "보이기", "사라집니다" 같은 낱말 속의 글자는 아님
const ENDS = /(?<![가-힣])(?:이기(?:다|면|고|는|기|려)|이긴|이깁|이겨|이김|진다|집니다|지면|짐(?![가-힣]))|승리|패배|탈락|실패|클리어|(?:게임\s*)오버|끝나|끝난|끝납|끝남|죽는|죽음|죽습|죽어|\bgame\s*over\b|\bwins?\b|\blos(?:e|es|t)\b|\bdies?\b|\bvictory\b|\b(?:stage|level)\s+clear/i;
const DIR = '(?:왼쪽|오른쪽|좌측|우측|위쪽|아래쪽|좌우|상하|위|아래|좌|우|상|하)', EN = '(?:left|right|up|down)', GLYPH = '[←→↑↓]';
// 앞의 것이 먼저임. 겹치면 앞의 것만 남음
const INPUTS = [
  ['tap', /[←→↑↓◀▶◁▷▲▼](?:[\s,/·]*[←→↑↓◀▶◁▷▲▼])*\s*(?:단추|버튼|buttons?\b)/gi],
  ['any', /아무\s*키|\bany\s*key\b|(?<=\bpress\s+)a\s+key\b/gi],
  ['mod', /\b(?:shift|ctrl|control|alt|tab)(?=\s*(?:키|keys?\b|[+:=]))|시프트|컨트롤\s*키|탭\s*키/gi],
  ['Space', /\bspace(?:\s*bar)?\b|스페이스(?:\s*바)?/gi],
  ['Enter', /\benter\b(?!\s+(?:the|a|an|your)\b)|엔터/gi],
  ['Escape', /\besc(?:ape)?\b(?!\s+(?:the|from)\b)/gi],
  ['dir', new RegExp('(?<![가-힣])' + DIR + '(?:\\s*(?:[,/·]|와|과|및|또는)?\\s*' + DIR + ')*\\s*(?:방향\\s*키|방향|화살표(?:\\s*키)?|키)', 'g')],
  ['dir', new RegExp('\\b' + EN + '(?:\\s*(?:[,/&]|and|or)?\\s*' + EN + ')*\\s+(?:arrows?(?:\\s*keys?)?|keys?)\\b', 'gi')],
  ['dir', /방향\s*키|화살표(?:\s*키)?|\barrows?(?:\s*keys?)?\b|\bwasd\b/gi],
  ['dir', new RegExp(GLYPH + '(?:[\\s,/·]*' + GLYPH + ')*', 'g')],
  ['letter', /(?<![A-Za-z])[A-Zb-z](?:\s*[,/]\s*[A-Zb-z])*(?=\s*(?:키|keys?\b))/g],
  ['letter', /(?<=\b(?:[Pp]ress|PRESS|[Hh]it|HIT|[Hh]old|HOLD)\s+)[A-Zb-z](?![A-Za-z])/g],
  ['letter', /(?<![A-Za-z'’])[A-Z](?:\s*[,/]\s*[A-Z])*(?=\s*[:=]|\s+[-–—→]\s|\s+(?:to|TO)\s+[A-Za-z]{2}|\s*(?:으?로|은|는|을|를)\s)/g],
  ['letter', /(?<=[:=]\s*)[A-Z](?=\s*(?:$|[,/|;)]|\s\S))/g],
  ['letter', /(?<=[[(<]\s*)[A-Z](?=\s*[\])>])|(?<=^\s*|\s{2,})[A-Z](?=\s{2,}|\s*$)/g],
  ['drag', /끌[가-힣]*|드래그|스와이프|밀어|\bdrag\w*|\bswip\w*|\bslid\w*/gi],
  ['tap', /(?:화면|단추|버튼|(?:아무|빈)\s*(?:곳|데))(?:이?나|어디든|을|를|의|\s)*(?:누르|눌러|누름)[가-힣]*|\bpress\s+(?:the\s+)?(?:screen|button|anywhere)\b/gi],
  ['tap', /마우스(?:\s*(?:왼쪽|오른쪽))?(?:\s*(?:버튼|단추))?|\b(?:left\s+|right\s+)?mouse(?:\s*button)?\b|탭|클릭|터치|\btap\w*|\bclick\w*|\btouch\w*/gi]
];
const BARE = /(?<=^\s*|[|·•,;/]\s*|\s{2,})[A-Z](?=\s+[가-힣])/g; // "P 일시정지". 다른 입력이 있는 줄에서만 키로 봄
const PRESS = /누르[가-힣]*|눌러[가-힣]*|누름|\bpress\w*/i;
const BREAK = /[,;|()[\]<>\n·•!…]|\s{2,}|\/|\.(?=\s|$)|\s[-–—]\s|(?<!\S)(?:and|then|그리고|(?:한\s*)?(?:뒤|후|다음)에?)(?!\S)|(?<=[가-힣](?<!최|경|창|광|재|보|사|참|신)(?:고|며|면서))\s+/gi;
const THEN = /(?<!\S)(?:then|after|(?:한\s*)?(?:뒤|후|다음)에?)(?!\S)/i;
const OWNS = /^\s*(?:키|바|key|bar)?\s*(?:[:=→]|[-–—]\s|으?로(?!\S)|을(?!\S)|를(?!\S)|to\b|하면|하여|해서|해(?!\S))/i; // 앞 입력의 말임이 뚜렷한 머리
const AWAITS = /(?:[:=→]|[-–—]|은|는|\bwith|\busing|\bby)\s*$/i;                                   // 뒤 입력을 부르는 꼬리
// 조작의 뜻이 없는 낱말. 이것만 있는 글은 빈 것으로 봄
const FILLER = /^(?:(?:키|바|버튼|단추|화면|마우스|아무|곳|게임|거|것)?(?:을|를|은|는|이|가|로|으로|나|이나|거나|와|과|만|의|에서|에|도)?|누르\S*|눌러\S*|누름|하거나|하여|하면|해서|해|하기|하세요|합니다|하고|한|함|있으면|있기|사용\S*|이용\S*|또는|및|혹은|길게|짧게|the|a|an|to|use|using|with|by|or|and|on|your|you|it|press\w*|hit|hold|keys?|bar|buttons?|screen|anywhere|game|for|then|pc\S*|피씨\S*|휴대폰\S*|모바일\S*|폰\S*|mobile|phone|desktop|컴퓨터\S*|데스크톱\S*)$/i;
const PHONE = /휴대폰|모바일|스마트폰|폰(?![가-힣]{2})|\bmobile\b|\bphone\b/i, PC = /\bpc\b|피씨|컴퓨터|데스크톱|\bdesktop\b/i;
const DIRECTIONS = [['왼쪽', 'ArrowLeft', 'KeyA', /왼|좌|\bleft\b|←/i], ['오른쪽', 'ArrowRight', 'KeyD', /오른|우측|좌우|(?<![가-힣])우(?![가-힣])|\bright\b|→/i],
  ['위', 'ArrowUp', 'KeyW', /위쪽|위로|위(?=\s*(?:[,/·와]|키|방향|화살표))|상하|\bup\b|↑/i], ['아래', 'ArrowDown', 'KeyS', /아래|상하|\bdown\b|↓/i]];

const words = (text) => text.replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter((w) => w && !FILLER.test(w));
/** 놀이 도중에 멈추거나 처음으로 돌아가는 말 */
export const isAgain = (text) => text.search(AGAIN) >= 0;
/** 이기고 지는 조건을 말한 안내. "게임 오버 뒤 R 로 다시 시작" 처럼 다시 하는 법만 적은 부분은 뺌 */
export const saysEnd = (text) => text.split(/[,;.!|()\/·\n]|\s{2,}/).some((part) => ENDS.test(part) && !isAgain(part));
/** 글이 말하는 것: start, again(놀이 도중), other, 없으면 빈 글 */
function meaning(text) {
  if (!words(text).length) return '';
  return START.test(text.replace(AGAIN, ' ')) ? 'start' : text.search(AGAIN) >= 0 ? 'again' : 'other';
}
/** 줄 안의 입력. 앞 차례의 것과 겹치거나, 다른 키를 가리키는 화살표("Space → 점프")와 "Enter 버튼을 눌러" 의 버튼은 뺌 */
function inputsIn(text) {
  const found = [];
  for (const [kind, re] of [...INPUTS, ['letter', BARE]]) {
    if (re === BARE && !found.length) break;
    for (const m of text.matchAll(re)) { const at = m.index, end = at + m[0].length; if (!found.some((f) => at < f.end && f.at < end)) found.push({ kind, at, end, text: m[0] }); }
  }
  found.sort((a, b) => a.at - b.at);
  const out = found.filter((f, i) => {
    const before = found[i - 1], close = before && ['tap', 'drag'].indexOf(before.kind) < 0 && !text.slice(before.end, f.at).trim();
    return !(close && ((f.kind === 'tap' && PRESS.test(f.text)) || (/^[←→↑↓]$/.test(f.text) && !/^\s*(?:[:=]|키)/.test(text.slice(f.end)))));
  });
  const m = out.length ? null : PRESS.exec(text);
  return m ? [{ kind: 'tap', at: m.index, end: m.index + m[0].length, text: m[0] }] : out;
}
/** 사이의 글을 구분자로 나눈 것. left, right 는 구분자 없이 앞뒤 입력에 붙어 있는지 */
function phrasesIn(text, from, to) {
  const gap = text.slice(from, to), cuts = [...gap.matchAll(BREAK)].map((m) => [m.index, m.index + m[0].length]), parts = [];
  let at = 0;
  for (const [a, b] of [...cuts, [gap.length, gap.length]]) { parts.push([at, a]); at = b; }
  return parts.map(([a, b], i) => ({ at: from + a, end: from + b, text: gap.slice(a, b), left: i === 0, right: i === parts.length - 1 })).filter((p) => meaning(p.text));
}
/** 뜻 있는 글 없이 이어진 입력은 한 묶음("Space 또는 Enter", "A, D") */
function groupsIn(text) {
  const groups = [];
  for (const one of inputsIn(text)) {
    const last = groups[groups.length - 1], gap = last && text.slice(last.end, one.at);
    if (last && !phrasesIn(text, last.end, one.at).length && !THEN.test(gap)) { last.inputs.push(one); last.end = one.end; last.combo ||= /\+/.test(gap); } else groups.push({ inputs: [one], at: one.at, end: one.end, before: [], after: [], combo: false, vague: false });
  }
  return groups;
}
/** 글마다 임자 묶음을 정함. 가르지 못하면 두 묶음을 모두 vague 로 둠. 남은 글을 돌려줌 */
function share(text, groups) {
  const gaps = Array.from({ length: groups.length + 1 }, (_, i) => phrasesIn(text, i ? groups[i - 1].end : 0, i < groups.length ? groups[i].at : text.length));
  const head = gaps[0].length > 0, tail = gaps[groups.length].length > 0, order = head === tail ? '' : tail ? 'before' : 'after'; // 입력이 글의 앞에 오는 줄인지
  const rest = [];
  gaps.forEach((list, i) => {
    const prev = groups[i - 1], next = groups[i], gap = text.slice(prev ? prev.end : 0, next ? next.at : text.length);
    for (const p of list) {
      const left = Boolean(prev) && p.left, right = Boolean(next) && p.right, owns = OWNS.test(gap), awaits = AWAITS.test(gap);
      const side = left !== right ? (left ? prev : next) : list.length > 1 ? null : left && owns !== awaits ? (owns ? prev : next) : order === 'before' ? prev : order === 'after' ? next : null;
      if (side) (side === prev ? prev.after : next.before).push(p);
      else { rest.push(p); if (prev && next && list.length === 1) prev.vague = next.vague = true; }
    }
  });
  return rest;
}
/** 앞뒤 글이 서로 다른 말을 하면(시작과 일시정지) 짐작하지 않음 */
function settle(g) {
  const say = (list) => list.map((p) => meaning(p.text)).sort((a, b) => (a === 'other') - (b === 'other'))[0] || '', [b, a] = [say(g.before), say(g.after)];
  const clash = b && a && b !== a && b !== 'other';
  return { act: clash ? b : a && a !== 'other' ? a : b || a, sure: !(g.vague || g.combo || clash || g.inputs.some((i) => i.kind === 'mod')) };
}
/** 그 묶음이 말하는 방향키. 입력에 적힌 쪽, 딸린 글에 적힌 쪽, 둘 다 없으면 넷 */
function directions(g, said) {
  const own = g.inputs.filter((i) => i.kind === 'dir'), text = own.map((i) => i.text).join(' ');
  if (!own.length) return [];
  const named = [text, said].map((t) => DIRECTIONS.filter((d) => d[3].test(t))).find((l) => l.length) || DIRECTIONS, wasd = own.filter((i) => /wasd/i.test(i.text)).length;
  return named.map(([name, arrow, letter]) => ({ name, key: wasd === own.length ? letter : arrow, keys: [...(wasd < own.length ? [arrow] : []), ...(wasd ? [letter] : [])] }));
}
function keysOf(g) {
  return [...new Set(g.inputs.flatMap((i) => (i.kind === 'letter' ? i.text.toUpperCase().split(/[^A-Z]+/).map((c) => 'Key' + c) : /^[A-Z]/.test(i.kind) ? [i.kind] : [])))];
}
/** 안내 한 줄. { clauses: [{ text, act, sure, keys, any, tap, drag, dirs: [{ name, key, keys }], phoneOnly }], rest: [임자 없는 글], act: 입력이 없는 줄의 뜻 } */
export function readGuide(line) {
  const text = line.replace(WHEN, (m) => ' '.repeat(m.length)), groups = groupsIn(text), rest = share(text, groups);
  const clauses = groups.map((g, i) => {
    const parts = [...g.before, ...g.after, g], from = Math.min(...parts.map((p) => p.at)), to = Math.max(...parts.map((p) => p.end)), near = text.slice(i ? groups[i - 1].end : 0, g.end), has = (kind) => g.inputs.some((x) => x.kind === kind);
    const said = [...g.before, ...g.after].map((p) => p.text).join(' ') + ' ' + rest.filter((p) => p.at >= g.end && (!groups[i + 1] || p.at < groups[i + 1].at)).map((p) => p.text).join(' ');
    return { ...settle(g), text: line.slice(from, to).replace(/[[\]()]/g, '').trim(), keys: keysOf(g), any: has('any'), tap: has('tap'), drag: has('drag'), dirs: directions(g, said), phoneOnly: PHONE.test(near) && !PC.test(near) };
  });
  const loose = rest.filter((p) => !clauses.some((c) => !c.sure && c.text.includes(p.text.trim()))).map((p) => line.slice(p.at, p.end).trim()).filter((t) => !words(t).every((w) => /^(?:left|right|up|down|왼쪽\S*|오른쪽\S*|위\S?|아래\S*)$/i.test(w)));
  return { clauses, rest: loose, act: groups.length ? '' : meaning(text) };
}

const READABLE = /^(?:Space|Enter|Escape|Arrow\w+|Key[A-Z])$/;                                     // INPUTS 가 이름을 읽는 키
const FOREIGN = /[^\p{Script=Hangul}\p{ASCII}\p{P}←→↑↓]/u;                                          // 그림 글자와 다른 언어의 글자
const KEYISH = /키(?![가-힣]{2})|\bkeys?\b/i;
/** 그 글자가 홀로("a", "A D") 있거나 이어 적은 키("AD 키", "WSAD") 안에 있음. 키로 읽지 못했어도 키일 수 있음 */
const lettered = (line, letter) => new RegExp('(?<![A-Za-z])' + letter + '(?![A-Za-z])', 'i').test(line) || (line.match(/(?<![A-Za-z])(?:[WASD]{2,4}(?![A-Za-z])|[A-Z]{2,4}(?=\s*(?:키|keys?\b)))/g) || []).some((t) => t.includes(letter));
/** 안내 한 줄이 그 키를 말하는지. true, false, 줄에서 키를 읽지 못해 가를 수 없으면 null. 키 이름 없이 "왼쪽으로 움직임" 이라고만 한 줄은 화살표 키를 말한 것으로 봄 */
export function saysKey(line, key) {
  const { clauses } = readGuide(line), dirs = clauses.flatMap((c) => c.dirs), way = DIRECTIONS.find((d) => d.includes(key)), arrow = Boolean(way) && way[1] === key;
  if (clauses.some((c) => c.any || c.keys.includes(key)) || dirs.some((d) => d.keys.includes(key)) || (!clauses.length && arrow && way[3].test(line))) return true;
  if (!READABLE.test(key) || FOREIGN.test(line) || (/^Key/.test(key) && lettered(line, key.slice(3)))) return null;
  if (way && dirs.some((d) => d.keys.some((k) => /^Arrow/.test(k) === arrow)) && /방향\s*키|화살표|\barrow|\bwasd\b/i.test(line)) return null; // "방향키로 좌우 이동" 의 위 키
  if (!clauses.length && way && way[3].test(line)) return false; // 방향 말은 화살표 키이지 글자 키가 아님
  return clauses.some((c) => c.keys.length || c.dirs.length) || (clauses.length && !PRESS.test(line) && !KEYISH.test(line)) ? false : null;
}
