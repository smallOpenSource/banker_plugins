// "웹 조사 불가" 의 글에 적은 오류가 정말 도구가 낸 것인지 세션 기록에서 가린다. 의존성 없음, Node 16.7 이상.
// 2026-12-28 Rocky 8 세션(255r)은 "No matching deferred tools found (query: web search fetch)" 라고 보냈다. 그 질의의 답은 RemoteTrigger 였고, 그 오류는 다른 질의의 답이었다.
import { untimed } from './web-log.mjs';

export const WEB_TOOLS = ['WebSearch', 'WebFetch'];
const LINE_MIN = 15; // 도구가 낸 줄이 적은 오류에 통째로 들었는지 볼 때, 이보다 짧은 줄("Exit code 1")은 보지 않는다
// 출력이 기록에 다 있지 않은 것. 여기서 찾지 못했다고 지어냈다고 하지 않는다
const CUT = /<persisted-output>|…\d+ (?:tokens|chars) truncated…|running with (?:cell|session) ID/i;
const ELSEWHERE = /^(?:web_search|spawn_agent|wait_agent)$/; // 결과가 기록에 없거나 다른 기록에 있는 Codex 의 도구
const ABSENT = /No such tool available|is disabled for this session|denied|rejected|not allowed/i;
// 쪽을 정말 여는 명령. 글에 적은 도구 이름("tool": "curl")은 아니다
const OPENS = /\bcurl(?:\.exe)?\s+(?:-|[\\"']*https?:)|research-report\.mjs[\\"']*\s+fetch\s+[\\"']/;

const squeeze = (s) => untimed(s).replace(/<\/?tool_use_error>/g, '').replace(/[\s\\"'`]+/g, '').toLowerCase();
const short = (s) => { const one = s.replace(/<\/?tool_use_error>/g, '').replace(/\s+/g, ' ').trim(); return one.length > 90 ? `${one.slice(0, 90)}...` : one; };
const wordsOf = (query) => query.toLowerCase().split(/[\s,:+]+/).filter((w) => w && w !== 'select');
function askedQuery(call) { try { return String(JSON.parse(call.asked).query ?? ''); } catch { return ''; } }

// 조각들이 그 차례로 모두 있는가
function inOrder(parts, out) {
  let at = 0;
  return parts.every((p) => { const from = out.indexOf(p, at); at = from + p.length; return from >= 0; });
}
// ToolSearch 의 오류에 질의를 함께 적었으면 그 호출의 질의여야 한다
function sameQuery(error, call) {
  const said = /(?:query|질의|검색어)\s*[:=]\s*([^)\]}]+)/i.exec(error)?.[1] ?? /select:[\w,-]+/i.exec(error)?.[0];
  if (call.tool !== 'ToolSearch' || !said) return true;
  const own = wordsOf(askedQuery(call));
  return wordsOf(said.replace(/["'`]/g, '')).every((w) => own.includes(w));
}
// 적은 오류가 그 호출의 출력에 있는가. "..." 로 줄인 것은 낱말이 차례대로 있는지로, 앞뒤에 말을 붙인 것은 출력의 한 줄이 통째로 들었는지로 본다
function isFrom(error, call) {
  if (!call.text || !sameQuery(error, call)) return false;
  const parts = (/\.{3}|…/.test(error) ? untimed(error).split(/\s+|\.{3,}|…/) : [error]).map(squeeze).filter(Boolean), whole = squeeze(error);
  if (parts.length && inOrder(parts, squeeze(call.text))) return true;
  if (call.text.split(/\r?\n/).map(squeeze).some((l) => l.length >= LINE_MIN && whole.includes(l))) return true;
  const code = /(?:HTTP|error|status|code)[^\d\n]{0,10}([45]\d\d)\b/i.exec(error)?.[1];
  return Boolean(code) && new RegExp(`(?<!\\d)${code}(?!\\d)`).test(call.text);
}

// 이 글을 다룬 명령의 출력은 적은 말을 되풀이한 것이라 뺀다. 같은 명령에서 쪽도 열었으면 가릴 수 없는 것으로 둔다
const outsideOf = (calls) => calls.filter((c) => !/offline\.json/.test(c.asked) || OPENS.test(c.asked)).map((c) => (/offline\.json/.test(c.asked) ? { ...c, text: null } : c));

function hintOf(tool, own) {
  const seen = own.filter((c) => c.text).slice(-4).map((c) => `${tool === 'ToolSearch' ? `질의 "${short(askedQuery(c))}" 의 답은 ` : ''}"${short(c.text)}"`);
  return seen.length ? `. 기록에 있는 ${tool} 의 출력: ${[...new Set(seen)].join(', ')}` : '';
}

// tried 의 오류마다 기록과 견준다. { wrong: 기록에 없는 것 [{ at: 몇째, say: 알릴 말 }], known: 모두 기록에서 찾았는가 }. calls 는 toolsSaid 의 것
export function checkErrors(tried, calls) {
  if (!calls) return { wrong: [], known: false };
  const all = outsideOf(calls), wrong = [];
  let known = true;
  tried.forEach((t, i) => {
    const error = String(t.error ?? '').trim(), own = all.filter((c) => c.tool === t.tool);
    if (!error) return;
    const pool = own.length ? [...own, ...all.filter((c) => c.tool !== t.tool && error.includes(c.tool))] : all;
    if (pool.some((c) => isFrom(error, c))) return;
    if (pool.some((c) => c.text === null || CUT.test(c.text)) || all.some((c) => ELSEWHERE.test(c.tool))) known = false;
    else wrong.push({ at: i, say: `tried ${i + 1}번째: 세션 기록에 없는 오류임: "${short(error)}"${hintOf(t.tool, own)}. 도구가 낸 글을 글자 그대로 옮김. 도구가 없어 받은 오류가 없으면 "error" 를 뺌` });
  });
  return { wrong, known };
}

// 이 세션에 있는 웹 도구. 부른 기록이 있거나(없다는 답과 거절은 뺌) ToolSearch 가 찾아 준 것
export function webToolsIn(calls) {
  const has = (name) => calls.some((c) => c.text && ((c.tool === name && !ABSENT.test(c.text)) || (c.tool === 'ToolSearch' && c.text.split(/\s+/).includes(name))));
  return WEB_TOOLS.filter(has);
}
