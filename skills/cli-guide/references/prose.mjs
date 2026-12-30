// 문단, 목록, 표 칸의 글: `코드`, **굵게**, [글](주소), {{이름}}. 못 쓰는 꼴도 여기서 가려냄
import { esc } from './common.mjs';
import { expand, isBlank, REF, refAt, spans } from './values.mjs';

const H = '\ufdd0', HELD = new RegExp(`${H}(\\d+)${H}`, 'g'), CODE = /`([^`]+)`/g, BOLD = /\*\*([^*]+)\*\*/g;
const LINK = /\[([^\]]+)\]\((#(?:[^()]|\([^()]*\))+|(?:https?:\/\/|[\ue000-\uf8ff])(?:[^()\s]|\([^()\s]*\))*)\)/g;
const TAG = /<\/?(?:a|b|br|center|code|details|div|em|font|h[1-6]|hr|i|img|kbd|li|ol|p|pre|script|span|strong|style|sub|summary|sup|table|td|th|tr|u|ul)(?:\s[^<>]*)?\/?>/i;

export const bare = (s) => s.replace(/`|\*\*/g, '');
export const titleOf = (doc) => expand(doc, bare(doc.title)).replace(/\s+/g, ' ').trim();
const noCode = (t) => t.replace(CODE, H);

export function linksIn(t) {
  const codes = [], s = t.replace(CODE, (all) => `${H}${codes.push(all) - 1}${H}`);
  return [...s.matchAll(LINK)].map((m) => m[2].replace(HELD, (_, n) => codes[n]));
}

// [글](#단계) 나 [글](#자리/단계) 가 가리키는 곳. 없으면 까닭
export function stepOf(doc, target) {
  const want = bare(target), all = doc.places.flatMap((p) => p.steps.map((s) => ({ id: s.id, name: bare(s.name), full: bare(`${p.name}/${s.name}`) })));
  const full = all.find((s) => s.full === want), same = all.filter((s) => s.name === want);
  if (full) return full;
  if (same.length === 1) return same[0];
  return same.length ? `"${want}" 단계가 여럿. #자리/단계 로 적음` : `없는 단계: ${want}`;
}

// 주소에 입력란이 있으면 화면이 값을 따라 고칠 수 있게 조각(data-u)을 함께 둠. 빈 값이면 갈 곳이 없음
function hrefOf(doc, to) {
  if (to.startsWith('#')) return ` href="#${stepOf(doc, to.slice(1)).id}"`;
  const out = ' target="_blank" rel="noopener noreferrer"', refs = (to.match(REF) ?? []).map((c) => refAt(doc, c));
  if (!refs.length) return ` href="${esc(to)}"${out}`;
  const parts = to.split(/([\ue000-\uf8ff])/).filter(Boolean).map((x) => { const r = x.length === 1 && refAt(doc, x); return r ? [r.key, r.f] : x; });
  const href = refs.some((r) => isBlank(doc.inputs[r.key].value)) ? '' : ` href="${esc(expand(doc, to))}"`;
  return `${href} data-u="${esc(JSON.stringify(parts))}"${out}`;
}

export function inline(doc, t) {
  const kept = [], src = [], keep = (html, raw) => { src.push(raw); return `${H}${kept.push(html) - 1}${H}`; };
  const bold = (s) => esc(s).replace(BOLD, '<strong>$1</strong>');
  let s = t.replace(CODE, (all, c) => keep(`<code>${esc(c)}</code>`, all));
  s = s.replace(LINK, (all, label, to) => keep(`<a${hrefOf(doc, to.replace(HELD, (_, n) => src[n]))}>${bold(label)}</a>`, all));
  s = bold(s);
  while (s.includes(H)) s = s.replace(HELD, (_, n) => kept[n]);
  return spans(doc, s);
}

function linkFault(doc, to) {
  if (to.startsWith('#')) { const s = stepOf(doc, to.slice(1)); return typeof s === 'string' ? s : ''; }
  const r = refAt(doc, to[0]), kind = r && doc.inputs[r.key]?.spec.kind;
  return !r || ['url', 'origin'].includes(kind) ? '' : `입력란으로 시작하는 링크는 kind 가 url 이나 origin 이어야 함: {{${r.key}}}`;
}

// html 은 글자 그대로 보이는데 보통의 md 보기는 다르게 보이는 꼴: 문장 부호 앞의 역슬래시, __낱말__, 태그로 읽히는 영문 빈 값
function mdDiffers(doc, rest) {
  if (/\\[!-/:-@[-`{-~]/.test(rest) || /(?<!\w)__(?=\S)[^_]+__(?!\w)/.test(rest)) return true;
  return (rest.match(REF) ?? []).some((c) => /^<[a-z/!?]/i.test(doc.inputs[refAt(doc, c)?.key]?.value ?? ''));
}

// 글 하나에서 못 쓰는 꼴. 돌려주는 것: [level, 까닭] 목록
export function proseFaults(doc, t) {
  const out = [], s = noCode(t), rest = s.replace(LINK, '');
  if (s.includes('`')) out.push(['error', `닫지 않은 \`: ${t}`]);
  if (/!\[[^\]]*\]\(/.test(s)) out.push(['error', `그림은 못 씀: ${t}`]);
  else if (rest.includes('](')) out.push(['error', `링크가 안 됨. http 로 시작하는 주소나 #단계 이름만: ${t}`]);
  for (const to of linksIn(t)) { const why = linkFault(doc, to); if (why) out.push(['error', why]); }
  if (TAG.test(s)) out.push(['warn', `HTML 은 글자 그대로 보임. 글자를 보일 것이면 \` 로 감쌈: ${t}`]);
  if (mdDiffers(doc, rest)) out.push(['warn', `md 에서 다르게 보임. 경로나 이름을 \` 로 감쌈: ${t}`]);
  if (s.replace(BOLD, '').includes('**')) out.push(['warn', `** 가 짝이 안 맞아 글자 그대로 보임: ${t}`]);
  return out;
}
