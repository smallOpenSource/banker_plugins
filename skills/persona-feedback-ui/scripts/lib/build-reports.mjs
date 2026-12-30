// build-reports.mjs: out/01-uiux-improvement.html (improvement proposals) and out/02-persona-feedback.html (what the
// personas said). pf.mjs report writes both as single files, from the JSON files of the run and the pictures of
// shots/cur and shots/aft that spec/*.json names. No picture of a preview is ever read here.
// Texts that agents wrote pass through plain(), which puts words in place of selectors, property names and numbers of
// probes that this run has. What is in quotation marks, the texts of the user and the opinions stay letter by letter.
//   reportProblems(runDir, pages)   the checks of both pages; verify-run uses them too and reads the files of out/
import { existsSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises'; // rmSync ends Node 24 on Windows without a message when the path is not ASCII
import { join } from 'node:path';
import { missingSlides } from './briefing.mjs';
import { boxesOf } from './capture.mjs';
import { choiceNames, unchosen } from './choices.mjs';
import { PATH_ONLY, calledOf, requireApproval, unseenSet, wordedOption } from './checkpoint.mjs';
import { otherVerdicts } from './compare.mjs';
import { unlooked } from './look.mjs';
import { exposures } from './names.mjs';
import { ASSUMPTION, WORDING_KIND, badge, compare, dataUrl, esc, frame, groupsOf, iconFile, idsOf, imagesIn, legendOf, list, newPage, occupationName, opinionLine, pageProblems, pairProblems, partsOf, pieceOf, row, sourceLines, syntheticNo, table, tellProblems, textsIn } from './report-kit.mjs';
import { markKinds } from './no-overlay.mjs';
import { itemElements, readPages } from './preview-compare.mjs';
import { PfError, assertInputUnchanged, beginPhase, canSkip, finishPhase, hashInputs, hashJson, hashPath, readJson, readRun, resolveRun, sha256, titleOf, writeFileAtomic } from './run-state.mjs';
import { DOC_ITEM, QUALITY_REASONS, checkRun, groupBy, loadRun, sourcesOf } from './schema.mjs';
import { cappedLines, openWording } from './wording.mjs';

export const FILES = { proposals: '01-uiux-improvement.html', feedback: '02-persona-feedback.html' };
const { proposals: F01, feedback: F02 } = FILES;
/** The documents of out/ in the order of the menu of reviews.html. The reports call them by these names, not by their files. */
export const DOCUMENTS = [
  { id: 'mirror', name: '대조', file: 'mirror.html' },
  { id: 'persona', name: '페르소나 피드백', file: F02 },
  { id: 'proposal', name: '개선제안', file: F01 },
  { id: 'modify', name: '개선제안본', file: 'modify.html' },
  { id: 'mock', name: '원본', file: 'mock.html' },
  { id: 'present', name: '브리핑', file: 'presentational.html' },
];
/** What a document says that shows a mock which moves by path. `d` is its line in DOCUMENTS. */
export const noticeOf = (d) => `주소의 경로로 화면을 옮기는 문서라 여기서는 눌러도 다른 화면으로 가지 않을 수 있습니다. ${d.file} 을 웹 서버에 올려 여십시오. 파일로 바로 열어도 옮겨지지 않습니다.`;
const TITLES = [['현재 화면'], ['개선 화면']];
const EVIDENCE = '가상 시나리오. 실제 발언, 관찰, 표본 아님';
const COLUMNS = ['번호', '페르소나와 가상 설정', '화면과 경로', '대상 객체', '의견', '관련 캡처', '근거'];
const captionOf = (n) => `${n}개 합성 검토 시나리오 - 실제 사용자 자료가 아님`;
export const TEST_ANSWER = '시험용 응답으로 진행한 실행. 사용자가 승인한 결과가 아님';
const ALWAYS = ['career', 'digital_literacy', 'device', 'task_condition'];
const STATUS = { proposed: '제안', approved: '승인', deferred: '보류', rejected: '하지 않음', implemented: '구현', unresolved: '미해소' };
const SOLVED = { resolved: '해소', partly: '일부 해소', unresolved: '해소하지 못함' };
const VERDICTS = { match: '시안과 같음', expected: '의도한 차이', mismatch: '시안과 다름', 'not-comparable': '시안이 없어 비교하지 않음' };
const PAINT = '그림만 다름'; // the pixels differ although no measured value of an element does
const WEAK_SHARE = 0.5; // when more of a picture than this is left out, the check of the remaining pixels says little
const STANDS = '원래 글은 없음. 같은 자리에 다른 글이 있음'; // an old text without a certain new one, whose element has other words now
const HELD = { 'no-preview': '시안 없음', 'below-threshold': '확신 미달', dependency: '의존 항목 보류', conflict: '남은 충돌' };
const PROPERTIES = { color: '글자색', fontSize: '글자 크기', fontWeight: '글자 굵기', fontFamily: '글꼴', lineHeight: '줄 높이', letterSpacing: '글자 사이', textDecoration: '밑줄', backgroundColor: '배경색', backgroundImage: '배경 그림',
  borderColor: '테두리색', borderWidth: '테두리 굵기', borderStyle: '테두리 모양', borderRadius: '모서리 둥글기', padding: '안쪽 여백', boxShadow: '그림자', outline: '외곽선', outlineOffset: '외곽선 간격', opacity: '투명도', filter: '그림 효과', transform: '변형',
  fill: '채움색', stroke: '선색', margin: '바깥 여백', gap: '사이 간격', display: '배치 방식', position: '배치 방식', inset: '떨어진 거리', flex: '배치 방식', order: '순서', justifyContent: '정렬', alignItems: '정렬', alignSelf: '정렬', textAlign: '글 정렬',
  exists: '유무', text: '글자', graphic: '그림', x: '가로 자리', y: '세로 자리', w: '폭', h: '높이', pixels: '그림', content: '붙인 글' };
const NO_VALUES = ['graphic', 'pixels', 'order', 'exists']; // their recorded values say nothing to a reader

// ---------- plain words ----------

const byLength = (a, b) => b.length - a.length, literal = (s) => s.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
const QUOTED = /(\[[^\]\n]*\])|"[^"\n]*"|\u201c[^\u201d\n]*\u201d|\u2018[^\u2019\n]*\u2019|(?<!\w)'[^'\n]*'(?!\w)/g; // the quotation marks of a selector such as [title="x"] are no quotation
const namesIn = (selector) => [...selector.replace(/"[^"]*"|'[^']*'/g, '').matchAll(/[.#]([A-Za-z_][\w-]*)/g)].map((x) => x[1]);
/** The ids and classes of this run: of the measured elements, and those that change sets, probes and records name. */
function namesOf(elements, docs) {
  const out = new Set([elements.cur, elements.aft].flatMap((d) => d.items.flatMap((e) => [e.dom.id, ...e.dom.classes])).filter(Boolean)), add = (list) => { for (const n of list) out.add(n); };
  for (const { kind, value } of docs) {
    if (!['change-set', 'cross-probes', 'supplement'].includes(kind)) continue;
    JSON.stringify(value, (key, v) => { if (key === 'selector' && typeof v === 'string') add(namesIn(v)); return v; });
    for (const text of (value.edits ?? []).flatMap((e) => [e.find, e.text]).filter(Boolean)) {
      add([...text.matchAll(/\b(?:class|id)=\\?["']([\w\s-]+)/g)].flatMap((x) => x[1].split(/\s+/)).filter(Boolean));
      add((text.replace(/"[^"\n]*"|'[^'\n]*'/g, '').match(/[^{};]*(?=\{)/g) ?? []).flatMap(namesIn));
    }
  }
  return out;
}
/**
 * How the pages call elements and places: labelOf(screen, selector) is the name that a person gave, or ''; nameOf always
 * says something; placeOf names a state by its caption; plain(text, screen) rewrites a text that an agent or the program wrote.
 * Only names and numbers that this run has are replaced: a text may speak of .pdf, of #news or of a model V1024.
 */
function wordsOf({ items, opinions, screens, elements, probes, entries, docs }) {
  const labels = new Map(), texts = new Map(), put = (map, screen, selector, label) => { if (selector && label) for (const k of [`${screen} ${selector}`, selector]) if (!map.has(k)) map.set(k, label); };
  for (const x of items) for (const w of x.wording) put(labels, w.at?.split(':')[0] ?? x.screen, w.selector, w.objectLabel);
  for (const o of opinions) put(labels, o.screen, o.selector, o.objectLabel);
  for (const doc of [elements.cur, elements.aft]) for (const e of doc.items) put(texts, e.screen, e.selector, [e.text, e.attrs['aria-label'], e.attrs.placeholder].filter(Boolean).map((t) => `"${t.length > 40 ? `${t.slice(0, 40)}...` : t}"`)[0]);
  const labelOf = (screen, selector) => labels.get(`${screen} ${selector}`) ?? '';
  const nameOf = (screen, selector) => labelOf(screen, selector) || (selector === 'title' ? '문서 제목' : texts.get(`${screen} ${selector}`) ?? labels.get(selector) ?? texts.get(selector) ?? '이름 없는 요소');
  const captionOf = (screen, key) => screens.find((s) => s.id === screen)?.states.find((s) => s.key === key)?.caption;
  const placeOf = (d) => `${d.screen} ${captionOf(d.screen, d.state) ?? d.state}${d.probe ? `, 확인 조작을 한 뒤(${plain(probes.get(d.probe) ?? '')})` : ''}`;

  const routes = new Set(screens.map((s) => s.route)); // #memo in a text is the address of a screen, also when an element has that id
  const selectors = [...new Set([...elements.cur.items, ...elements.aft.items].map((e) => e.selector).concat(items.flatMap((x) => x.selectors)))].filter((s) => /[#.[>:]/.test(s) && !routes.has(s)).sort(byLength);
  const oneOf = (list) => [...list].sort(byLength).map(literal).join('|') || '(?!)', tags = `(?:${oneOf(new Set([elements.cur, elements.aft].flatMap((d) => d.items.map((e) => e.dom.tag))))})`;
  const own = [...namesOf(elements, docs)], name = `(?:(?:\\.(?:${oneOf(own)})|#(?:${oneOf(own.filter((n) => !routes.has(`#${n}`)))}))(?![\\w-]))`, compound = `(?:${tags})?${name}+`;
  const rules = new RegExp(`(?<![\\w가-힣.#/-])${compound}(?:(?: > | )(?:${compound}|${tags}(?![\\w가-힣-])))*`, 'g');
  const previews = new Set(entries.map((e) => e.id)), known = new Set(items.map((x) => x.id));
  const camel = Object.keys(PROPERTIES).filter((p) => /[A-Z]/.test(p)), kebab = (p) => p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), named = new Map(camel.flatMap((p) => [[p, PROPERTIES[p]], [kebab(p), PROPERTIES[p]]]));
  const distinct = new RegExp(`(?<![\\w-])(${[...named.keys()].join('|')})(?![\\w-])`, 'g'), after = new RegExp(` 의 (?:::(?:before|after)\\.)?(${Object.keys(PROPERTIES).sort(byLength).join('|')})(?![\\w-])`, 'g');
  const keys = [...new Set(screens.flatMap((s) => s.states.map((x) => x.key)))].sort(byLength).map((k) => k.replace(/[^\w가-힣]/g, '\\$&'));
  const states = new RegExp(`\\b(S\\d{2,})[: ](${keys.join('|')})(?![\\w가-힣-])`, 'g'), JOSA = { 가: '이', 를: '을', 는: '은', 로: '으로', 와: '과' };
  function plain(text, screen = '') {
    const kept = [], keep = (s) => `\u0000${kept.push(s) - 1}\u0000`, put = (s) => s.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[i]);
    let t = text.replace(QUOTED, (all, bracket) => (bracket ? all : keep(all)));
    if (/[#.[>]/.test(t)) for (const s of selectors) if (t.includes(s)) t = t.replace(new RegExp(`(?<![\\w.#/-])${literal(s)}(?![\\w-])${name}*`, 'g'), () => keep(nameOf(screen, s)));
    return put(t.replace(/(^|[\s:(])title(?= 의 )/g, '$1문서 제목').replace(after, (_, p) => `의 ${PROPERTIES[p]}`).replace(distinct, (_, p) => named.get(p)).replace(rules, '화면의 모양 규칙')
      .replace(/(?:(?:(?:교차|확인) )?조작 )?\b((S\d{2,}-\d+)-P\d+|X\d{2,})\b/g, (all, id, x) => (probes.has(id) || known.has(x) ? '확인 조작' : all)).replace(/(?:시안 )?\b(V\d{3,})\b/g, (all, id) => (previews.has(id) ? '시안' : all)).replace(/\b(S\d{2,}-\d+)-([A-Z])\b/g, (all, x, option) => (known.has(x) ? `${x} 안 ${option}` : all))
      .replace(states, (all, s, key) => (captionOf(s, key) ? `${s} ${captionOf(s, key)}` : all))
      .replace(/`?\b(fix|why)\b`?(?: ?(가|를|는|로|와)(?![가-힣])|(?= ?[가-힣])|(?<=`))/g, (_, word, josa) => (word === 'why' ? `까닭${JOSA[josa] ?? ''}` : `제안${JOSA[josa] ?? ''}`)));
  }
  return { labelOf, nameOf, captionOf, placeOf, plain };
}

// ---------- what the pages are made from ----------

const NEEDED = ['screen-plan.json', 'elements.json', 'panel.json', 'opinions.json', 'assignments.json', 'items.json', 'decisions-2.json', 'approval-1.json', 'approval-2.json', 'status.json', 'after-plan.json', 'diff-catalog.json',
  'preview-compare.json', 'recheck.json', 'coverage.json', 'previews.json', 'modify/approved-check.json', 'shots/aft/elements.json'];
/**
 * Where 01 shows an item: in the state that after-plan.json added for it, else in the one of the preview that the user
 * approved, else in its own. spec/*.json has its boxes in its own state only, so elsewhere they are looked up.
 */
function shownOf(x, { approved, entries, after, screens, elements, pages }) {
  const entry = entries.find((e) => e.id === approved?.previewId), seen = entries.find((e) => e.id === entry?.linkedPreviewId) ?? entry ?? { screen: x.screen, state: x.state };
  const own = after.filter((s) => s.origin === 'new' && s.item === x.id), added = own.find((s) => s.screen === seen.screen) ?? (seen.probe ? own[0] : undefined);
  const screen = screens.find((s) => s.id === (added ?? seen).screen), key = added?.key ?? seen.state, state = screen.states.find((s) => s.key === key), marked = screen.id === x.screen && (added || key === x.state);
  if (!state) throw new PfError(`${x.id} 의 새 상태를 캡처하지 않음: ${screen.id}:${key}. shoot aft 를 다시 실행`);
  const boxed = (shot, page, at) => shot && { ...shot, boxes: marked ? shot.boxes.filter((b) => b.item === x.id) : boxesOf(page, [page === pages.unmarked ? pages.asFinal(x, `${screen.id}:${at}`, `${screen.id}:${added ? screen.states[0].key : at}`) : x], { screen: screen.id, key: at, ...shot }) };
  // a new state has no picture of its own on the current side; on another screen it is the one of the first state
  return { screen, state: { ...state, cur: boxed(state.cur, elements.cur, added ? screen.states[0].key : key), aft: boxed(state.aft, pages.unmarked, key) }, elsewhere: screen.id !== x.screen || key !== x.state, uncaptured: added ? '' : seen.probe ?? '' };
}
/** The elements of both pages by state. boxesOf() reads `unmarked`, because asFinal() has followed the marks. */
function pagesOf(elements) {
  const cur = readPages(elements.cur), aft = readPages(elements.aft);
  /** An item or opinion with the selectors of all its elements in the improved page: a new id changes a selector, and what was added has only a mark. `from` is the state of the current page beside it. */
  const asFinal = (x, at, from = at) => ({ ...x, selectors: itemElements(x, aft.get(at) ?? [], cur.get(from) ?? null).map((n) => n.e.selector) });
  return { cur, aft, asFinal, unmarked: { ...elements.aft, items: elements.aft.items.map((e) => ({ ...e, item: null })) } };
}
/** Adds the boxes that spec/*.json may lack: of an item in another state of its screen where opinions speak of it, and of an element that got another selector or that was marked beside the named ones, which a spec of an older run does not follow. A new state has no page before it here, so its spec stays as it is. */
function addBoxes({ screens, items, opinions, elements, pages }) {
  for (const s of screens) for (const state of s.states) {
    const at = `${s.id}:${state.key}`, spoken = new Set(opinions.filter((o) => o.verdict === 'confirmed' && `${o.screen}:${o.state}` === at).map((o) => o.id));
    const boxed = (shot, page, x) => boxesOf(page, [x], { screen: s.id, key: state.key, ...shot }), has = (shot, x) => shot.boxes.some((b) => b.item === x.id);
    for (const x of items.filter((y) => y.screen === s.id)) {
      const final = pages.asFinal(x, at), other = !has(state.cur, x) && x.opinions.some((id) => spoken.has(id)), renamed = final.selectors.join() !== x.selectors.join();
      if (other) state.cur = { ...state.cur, boxes: [...state.cur.boxes, ...boxed(state.cur, elements.cur, x)] };
      if (state.aft && x.approved && ((other && has(state.cur, x) && !has(state.aft, x)) || (renamed && pages.cur.has(at) && has(state.cur, x)))) state.aft = { ...state.aft, boxes: [...state.aft.boxes.filter((b) => b.item !== x.id), ...boxed(state.aft, pages.unmarked, final)] };
    }
  }
}
export function readMaterial(runDir) {
  const docs = loadRun(runDir), of = (f) => docs.get(f)?.value, plan = of('screen-plan.json');
  const absent = [...NEEDED, ...(plan?.screens ?? []).map((s) => `spec/${s.id}.json`)].filter((f) => !of(f));
  if (absent.length) throw new PfError(`보고서에 필요한 파일이 없음: ${absent.join(', ')}`, 2);
  const { decisions } = of('decisions-2.json'), approval = of('approval-2.json'), after = of('after-plan.json').states, { entries } = of('previews.json');
  const screens = plan.screens.map((s) => ({ ...s, states: of(`spec/${s.id}.json`).states.map((x) => ({ ...x, steps: s.states.find((y) => y.key === x.key)?.steps ?? [], caption: s.states.find((y) => y.key === x.key)?.caption ?? (after.find((a) => a.screen === s.id && a.key === x.key)?.reason || '이름 없는 상태') })) }));
  const elements = { cur: of('elements.json'), aft: of('shots/aft/elements.json') }, pages = pagesOf(elements), { opinions, userObservations: observations } = of('opinions.json');
  const chosen = of('items.json').items.map((x) => ({ ...x, approved: approval.approvedItems.find((a) => a.item === x.id) }));
  addBoxes({ screens, items: chosen, opinions, elements, pages });
  const items = chosen.map((x) => {
    const { approved } = x, other = Boolean(approved) && approved.option !== wordedOption(decisions, x.id); // title, fix and wording speak of another option than the approved one
    return { ...x, other, name: calledOf(decisions, x, approved), status: of('status.json').items[x.id] ?? { status: 'proposed', reason: '' }, decision: decisions.find((d) => d.id === x.decisionId), shown: shownOf(x, { approved, entries, after, screens, elements, pages }),
      compared: of('preview-compare.json').entries.find((e) => e.item === x.id), checks: of('recheck.json').checks.filter((c) => c.item === x.id),
      still: entries.some((e) => e.kind !== 'combined' && e.items[0] === x.id && e.option === approved?.option && e.status === 'no-visible-change') };
  });
  const m = { runDir, run: readRun(runDir), plan: { ...plan, screens }, screens, items, approval, approval1: of('approval-1.json'), after, elements, pages, entries, panel: of('panel.json'), assignments: of('assignments.json'),
    preflight: of('preflight.json'), opinions, observations, compared: of('preview-compare.json'), checked: of('modify/approved-check.json'), coverage: of('coverage.json'), changes: of('diff-catalog.json').entries, copy: of('copy.json')?.entries ?? [],
    records: [...docs.values()].filter((d) => d.kind === 'supplement' && d.value.active && QUALITY_REASONS.includes(d.value.reason)).map((d) => d.value).sort((a, b) => a.seq - b.seq) };
  const probes = new Map([...docs.values()].flatMap(({ kind, value }) => (['change-set', 'cross-probes'].includes(kind) ? value.probes.map((p) => [p.id, p.why]) : [])));
  Object.assign(m, wordsOf({ items, opinions, screens, elements, probes, entries, docs: [...docs.values()] }), { probeWhy: (id) => m.plain(probes.get(id) ?? '확인 조작') });
  for (const x of items) if (x.other) x.name = m.plain(x.name, x.screen); // an option may be worded with a selector, a title is not
  const sources = sourcesOf(plan, of('opinions.json'));
  m.excluded = (of('items.json').excluded ?? []).map((x) => ({ ...x, sources: x.sources.map((id) => ({ id, ...sources.get(id) })) }));
  m.unseen = unseenSet(approval, of('previews.json'));
  m.capped = cappedLines(runDir);
  m.unchosen = existsSync(join(runDir, 'explore.json')) ? unchosen(readJson(join(runDir, 'explore.json')), { steps: plan.screens.flatMap((s) => s.states.flatMap((x) => x.steps)) }) : [];
  m.texts = changedTexts(m);
  m.test = [m.approval, m.approval1].some((a) => a.answeredBy === 'test');
  return m;
}

// ---------- every text that changed ----------
// Per state, over the visible texts of both pages, and never by a guess. compareTexts() says when old words became new
// ones for certain. Everything else is a text that was taken away and a text that was added.

const ATTRIBUTES = ['placeholder', 'aria-label', 'title', 'alt'], KINDS = { ...WORDING_KIND, value: '입력란에 채워진 값' }, PERSONAL = /\d{2,4}[-.) ]\d{3,4}(?!\d)|\S@\S/;
const upTo = (n, test) => { for (let x = n; x; x = x.parent) if (test(x)) return x; return null; };
const markOf = (n) => upTo(n, (x) => x.e.item)?.e.item ?? null;
/** Whether a selector is an id or an attribute of the element itself. A path or a number says only where an element stands. */
const isOwn = (selector) => !/ > |:nth/.test(selector.replace(/"(?:\\.|[^"\\])*"/g, ''));
const squeeze = (s) => s.replace(/\s+/g, '');
/** The words of ::before or ::after, without the text for a screen reader behind the slash, a picture or a counter. A sign with a private code is a picture of an icon font. */
const addedWords = (p) => [...(p?.content ?? '').replace(/ \/ "(?:\\.|[^"\\])*"$/, '').matchAll(/[\w-]+\((?:"(?:\\.|[^"\\])*"|[^")])*\)|"((?:\\.|[^"\\])*)"/g)].map((x) => (x[1] ?? '').replace(/\\(.)/g, '$1')).join('').replace(/\p{Co}/gu, '');
/** What a field shows although no step typed it: its value, or the name of the chosen option. The page may write what was typed in another way, so a field that a step filled has none. */
function filledIn(n, fills) {
  const { dom: { tag }, attrs } = n.e, chosen = (x) => x.children.flatMap((c) => (c.e.dom.tag === 'option' ? (c.e.attrs.selected && !c.e.visible ? [c.e.text] : []) : chosen(c)));
  const text = tag === 'select' ? chosen(n).join(', ') : tag === 'textarea' || (tag === 'input' && !/^(?:button|submit|reset|checkbox|radio|password|hidden|range|color|file|image)$/.test(attrs.type)) ? attrs.value : '';
  return !text || fills.some((v) => v.selector === n.e.selector || [text, attrs.value].some((x) => x?.trim() === v.value.trim())) || /^sha256:/.test(text) ? '' : text;
}
/** Whether an element whose texts are `parts` says `text`. Its own text is recorded without the places of the elements inside it. */
function inParts(parts, n, text) {
  let rest = '', at = 0;
  for (const { t } of parts.filter((u) => u.n !== n || u.slot !== 'text')) {
    const i = text.indexOf(t, at);
    if (i < 0) return false;
    rest += text.slice(at, i);
    at = i + t.length;
  }
  return squeeze(rest + text.slice(at)) === squeeze(parts.find((u) => u.n === n && u.slot === 'text')?.t ?? '');
}
/** The visible texts of a page: { nodes, texts: [{ n, slot, kind, t }], parts, sizes }. parts has the texts in and inside each element, in the order of the page, and sizes the elements with several by the number of their letters. */
function readTexts(nodes, fills) {
  const texts = [], parts = new Map(), put = (n, slot, kind, t) => { if (!n.e.visible || !t?.trim()) return []; texts.push({ n, slot, kind, t: t.trim() }); return texts.slice(-1); };
  const read = (n) => {
    const { attrs } = n.e, first = [...put(n, 'before', 'text', addedWords(n.before)), ...put(n, 'text', 'text', n.e.text || (/^(?:button|submit|reset)$/.test(attrs.type) ? attrs.value : ''))]; // the label of an <input> button is its value
    for (const kind of ATTRIBUTES) put(n, kind, kind, attrs[kind]);
    put(n, 'value', 'value', filledIn(n, fills));
    parts.set(n, [...first, ...n.children.flatMap(read), ...put(n, 'after', 'text', addedWords(n.after))]);
    return parts.get(n);
  };
  for (const n of nodes) if (!n.parent) read(n);
  return { nodes, texts, parts, sizes: groupBy(nodes.filter((n) => parts.get(n).length > 1), (n) => squeeze(parts.get(n).map((u) => u.t).join('')).length) };
}
/** The elements that say `text` only with several parts together: [{ n, parts }], each without the elements around it that add nothing. */
function sayers(page, text) {
  const out = new Map();
  for (const n of page.sizes.get(squeeze(text).length) ?? []) if (inParts(page.parts.get(n), n, text)) out.set(page.parts.get(n)[0], { n, parts: page.parts.get(n) }); // the innermost one comes last
  return [...out.values()];
}
const timesIn = (texts, kind, t) => texts.filter((u) => u.kind === kind && u.t === t).length;
/**
 * Makes one text of the parts of an element where the other page has the same words in one piece, or where they are
 * agreed words that came: a reader does not see that words have an element of their own. Elements that say the same with
 * their parts in both pages keep them, so a part that changed is told by itself.
 */
function joinParts(page, other, known, agreed) {
  const gone = new Set(), whole = [];
  for (const t of known) {
    const here = sayers(page, t), there = sayers(other, t), stays = (v) => there.some((x) => x.n.e.selector === v.n.e.selector);
    const more = Math.min(here.length - there.length, agreed.has(t) ? here.length : timesIn(other.texts, 'text', t) - timesIn(page.texts, 'text', t));
    for (const { n, parts } of here.filter((v) => !v.parts.some((u) => gone.has(u))).sort((a, b) => stays(a) - stays(b)).slice(0, Math.max(0, more))) {
      for (const u of parts) gone.add(u);
      whole.push({ n, slot: 'text', kind: 'text', t, parts });
    }
  }
  return { ...page, raw: page.texts, texts: [...page.texts.filter((u) => !gone.has(u)), ...whole] };
}
/** Whether `after` is `before` with the agreed `words` in the place of a part of it, or of all of it. */
function holds(before, after, words) {
  for (let i = after.indexOf(words); i >= 0; i = after.indexOf(words, i + 1)) {
    const [head, tail] = [after.slice(0, i).trim(), after.slice(i + words.length).trim()];
    if (before.startsWith(head) && before.endsWith(tail) && before.length >= head.length + tail.length) return true;
  }
  return false;
}
/**
 * The items that were approved with their agreed texts: { done, wordings, told, copy }. `wordings` are those of the items
 * and `told` the ones that were built. They differ for an item that was approved with another option than its wording is
 * of. The words of that option are read from both pages: the element of the wording had the old words, has no mark of a
 * new element, and now says the same with the agreed words of the option in it. When all its text moved into elements
 * inside it that no other item added, what they say together counts.
 */
function agreedOf(m) {
  if (m.agreed) return m.agreed;
  const done = m.items.filter((x) => x.approved), wordings = done.flatMap((x) => x.wording.map((w) => ({ ...w, before: w.before?.trim() || null, after: w.after.trim(), x, on: w.at?.split(':')[0] ?? x.screen })));
  const copy = m.copy.filter((c) => c.item === DOC_ITEM || done.some((x) => x.id === c.item && (!c.option || c.option === x.approved.option)));
  const find = (page, at, w) => (page.get(at) ?? []).find((v) => v.e.selector === w.selector && v.e.visible && !markOf(v)), own = (n, w) => (w.kind === 'text' ? n?.e.text : n?.e.attrs[w.kind])?.trim();
  const says = (at, w) => {
    const [a, b] = [m.pages.cur, m.pages.aft].map((page) => find(page, at, w)), text = own(b, w);
    if (text || !b || w.kind !== 'text') return text;
    const [was, is] = [[m.pages.cur, a], [m.pages.aft, b]].map(([page, n]) => readTexts(page.get(at), []).parts.get(n));
    return was.length === 1 && is.every((u) => [null, w.x.id].includes(markOf(u.n))) ? is.map((u) => u.t).join(' ') : '';
  };
  const built = (w) => {
    const words = copy.filter((c) => c.item === w.x.id && c.option).map((c) => c.text.trim()), now = [...m.pages.cur.keys()].filter((at) => w.before && own(find(m.pages.cur, at, w), w) === w.before).map((at) => says(at, w));
    return [...new Set(now)].filter((t) => t && t !== w.before && words.some((c) => holds(w.before, t, c))).map((after) => ({ ...w, after }));
  };
  return (m.agreed = { done, wordings, told: wordings.flatMap((w) => (w.x.other ? built(w) : [w])), copy });
}
const stepsOf = (m, s, state) => [...state.steps, ...m.after.filter((a) => a.screen === s.id && a.key === state.key).flatMap((a) => a.aftSteps)];
const fillsIn = (steps) => steps.filter((v) => v.do === 'fill');
/** The texts of both pages in one state. What a step of the run typed in is not a text of the page. */
function textsAt(m, s, state) {
  const at = `${s.id}:${state.key}`, read = (m.read ??= new Map());
  if (read.has(at)) return read.get(at);
  const fills = fillsIn(stepsOf(m, s, state)), [was, is] = [m.pages.cur, m.pages.aft].map((p) => readTexts(p.get(at) ?? [], fills)), { told, copy } = agreedOf(m);
  const agreed = new Set([...told.map((w) => w.after), ...copy.map((c) => c.text.trim())]), known = [...new Set([...[was, is].flatMap((p) => p.texts.filter((u) => u.kind === 'text').map((u) => u.t)), ...agreed])].sort(byLength);
  const cur = joinParts(was, is, known, new Set()), aft = joinParts(is, was, known, agreed);
  return read.set(at, { cur, aft }).get(at);
}
/**
 * What became of the texts of one state: [{ was, now, kind, before, after, by, stands }]. Old and new words are in one entry only
 *   1. in the same element, known by an id or an attribute of its own that one element of each page has
 *   2. when they are an agreed wording, the old words are gone and the new ones have come. `by` is that wording. Not for
 *      an item that the user changed in words, whose agreed words are no longer meant
 * Words that both pages have are untouched or moved, and not in the list. So is a part of a joined text that the other page has by itself.
 * `stands` says of old words alone that their element, or one inside it, has other new words: they are no pair, but nothing was taken away for certain.
 */
function compareTexts({ cur, aft }, wordings, screen) {
  const old = new Set(cur.texts), now = new Set(aft.texts), out = [], find = (set, ...tests) => { for (const test of tests) for (const u of set) if (test(u)) return u; return null; };
  const pair = (was, is, by = null, stands = false) => {
    for (const u of was) old.delete(u);
    for (const u of is) now.delete(u);
    const [before, after] = [was, is].map((list) => list.map((u) => u.t).join(' ') || null);
    if (before !== after) out.push({ was: was[0]?.n ?? null, now: is[0]?.n ?? null, kind: (was[0] ?? is[0]).kind, before, after, by, stands });
  };
  const single = ({ nodes }) => { const found = new Map(); for (const n of nodes) if (isOwn(n.e.selector)) found.set(n.e.selector, found.has(n.e.selector) ? null : n); return found; };
  const there = single(aft), same = [...single(cur)].map(([selector, n]) => [n, there.get(selector)]).filter(([a, b]) => a && b), sits = (u) => (v) => v.kind === u.kind && v.t === u.t && v.slot === u.slot && v.n.e.selector === u.n.e.selector;
  for (const [a, b] of same) for (const u of cur.texts.filter((v) => v.n === a)) { const v = find(now, (y) => y.n === b && y.slot === u.slot); if (v) pair([u], [v]); }
  for (const only of [sits, (u) => (v) => v.kind === u.kind && v.t === u.t]) for (const u of [...old]) { const v = find(now, only(u)); if (v) pair([u], [v]); }
  for (const [a, b] of same) { // the whole text of the element moved into or out of elements inside it, and nothing in it is a thing of its own
    const [was, is] = [cur.parts.get(a), aft.parts.get(b)], alone = (parts, n) => parts.length === 1 && parts[0].n === n, sure = (parts, n) => alone(parts, n) || !parts.some((u) => u.n === n && u.slot === 'text');
    if (was.length && is.length && (alone(was, a) || alone(is, b)) && sure(was, a) && sure(is, b) && was.every((u) => old.has(u)) && is.every((u) => now.has(u) && markOf(u.n) === markOf(b))) pair(was, is);
  }
  const meant = wordings.filter((w) => w.before && !w.x.approved.requiredReasons.includes('user-instruction'));
  for (const fits of [(w, u) => w.on === screen && u.n.e.selector === w.selector, (w) => w.on === screen, () => true]) for (const w of meant) for (;;) {
    const u = find(old, (v) => v.kind === w.kind && v.t === w.before && fits(w, v)), come = (v) => v.kind === w.kind && v.t === w.after, v = u && find(now, (y) => come(y) && y.n.e.selector === w.selector, come);
    if (!v) break;
    pair([u], [v], w);
  }
  for (const [left, page] of [[old, aft], [now, cur]]) {
    const inside = new Set(page.texts.flatMap((v) => v.parts ?? []));
    for (const u of left) { const v = find(inside, (y) => y.kind === u.kind && y.t === u.t); if (v) { inside.delete(v); left.delete(u); } }
  }
  const others = [...now, ...aft.texts.flatMap((v) => v.parts ?? [])], isAt = (u) => (n) => n.e.selector === u.n.e.selector;
  for (const u of old) pair([u], [], null, others.some((v) => v.kind === u.kind && (isAt(u)(v.n) ? v.slot === u.slot : u.kind === 'text' && upTo(v.n, isAt(u)))));
  for (const u of now) pair([], [u]);
  const place = ({ was, now: n }) => (n ? aft.nodes.indexOf(n) : cur.nodes.indexOf(was));
  return out.sort((a, b) => place(a) - place(b));
}
const documentOf = (m, f) => (existsSync(join(m.runDir, 'out', f)) ? readFileSync(join(m.runDir, 'out', f), 'utf8') : '');
const plainText = (s) => s.replace(/\\(.)|&\w+;/g, '$1').replace(/[^\p{L}\p{N}]+/gu, '');
/** A test for the texts that out/modify.html has more often than out/mock.html. */
function gainedBy(m) {
  const [was, now] = ['mock.html', 'modify.html'].map((f) => plainText(documentOf(m, f)));
  return (text) => { const t = plainText(text); return Boolean(t) && now.split(t).length > was.split(t).length; };
}
/**
 * The texts that differ between the two pages in the states that both have, and the agreed texts that only another state
 * or no picture shows: [{ item, screen, states, objects, kind, before, after, stands, example }]. objects maps the selectors of
 * the elements onto { name, states }, the states in which the element has the row. item is null when no item says so,
 * and states is empty for a text in no picture.
 */
function changedTexts(m) {
  const rows = new Map(), { done, wordings, told, copy } = agreedOf(m), source = plainText(documentOf(m, 'modify.html')), gained = gainedBy(m), typed = new Set(m.screens.flatMap((s) => s.states.flatMap((x) => fillsIn(stepsOf(m, s, x)).map((v) => v.value.trim()))));
  const example = (item, text) => copy.some((c) => c.example && [item, DOC_ITEM].includes(c.item) && text.includes(c.text)) || PERSONAL.test(text);
  const isAgreed = (text) => told.some((w) => w.after === text) || copy.some((c) => c.text === text);
  const add = ({ item, screen, kind, before = null, after, stands = false }, n, state) => {
    const key = JSON.stringify([item, screen, kind, before, after, stands]), had = rows.get(key) ?? { item, screen, kind, before, after, stands, states: [], objects: new Map(), example: after !== null && (example(item, after) || (!isAgreed(after) && (typed.has(after) || !source.includes(plainText(after))))) };
    if (state && !had.states.includes(state)) had.states.push(state);
    if (n) had.objects.set(n.e.selector, { name: had.objects.get(n.e.selector)?.name || (before !== null || isOwn(n.e.selector) ? m.labelOf(screen, n.e.selector) : ''), states: [...new Set([...had.objects.get(n.e.selector)?.states ?? [], state])] }); // the name of an old element does not fit a new one in its place
    rows.set(key, had);
  };
  const ownerOf = (screen, { was, now, kind, before, after, by }) => {
    const agreed = [...told.filter((w) => w.kind === kind && w.before === before && w.after === after).map((w) => ({ id: w.x.id, on: w.on })), ...copy.filter((c) => c.item !== DOC_ITEM && c.text === after).map((c) => ({ id: c.item, on: itemOf(m, c.item).screen }))];
    const mark = markOf(now), named = [was, now].filter(Boolean).map((n) => n.e.selector);
    return by?.x.id ?? agreed.find((v) => v.on === screen)?.id ?? done.find((x) => x.id === mark)?.id ?? agreed[0]?.id
      ?? wordings.find((w) => w.on === screen && w.kind === kind && w.selector === was?.e.selector)?.x.id ?? done.find((x) => x.screen === screen && x.selectors.some((v) => named.includes(v)))?.id ?? null;
  };
  for (const s of m.screens) for (const state of s.states.filter((x) => x.aft && m.pages.cur.has(`${s.id}:${x.key}`))) {
    for (const c of compareTexts(textsAt(m, s, state), told, s.id)) add({ ...c, item: ownerOf(s.id, c), screen: s.id }, c.was ?? c.now, state.key);
  }
  for (const a of [...copy.filter((c) => c.item !== DOC_ITEM).map((c) => ({ item: c.item, screen: itemOf(m, c.item).screen, kind: 'text', after: c.text.trim(), copied: true })), ...told.map((w) => ({ item: w.x.id, screen: w.on, kind: w.kind, after: w.after }))]) {
    if ([...rows.values()].some((r) => r.after?.includes(a.after))) continue;
    const s = m.screens.find((v) => v.id === a.screen), says = (side, state) => textsAt(m, s, state)[side].texts.find((u) => u.kind === a.kind && u.t === a.after)?.n, isNew = (x) => x.aft && !m.pages.cur.has(`${s.id}:${x.key}`), fresh = s.states.find((x) => isNew(x) && says('aft', x));
    if (fresh && !s.states.some((x) => says('cur', x))) add(a, says('aft', fresh), fresh.key);
    else if (a.copied && gained(a.after)) add(a, null, null);
  }
  return [...rows.values()].sort((a, b) => (a.screen < b.screen ? -1 : a.screen > b.screen ? 1 : 0));
}
/**
 * What the table of changed texts says that the pages do not say, and what it leaves out. The texts of each page are
 * counted here, each part by itself and all parts of an element together, and nothing is known of how changedTexts()
 * finds a pair.
 */
function textProblems(m) {
  const out = [], gained = gainedBy(m), raw = (page, kind, t) => timesIn(page.raw, kind, t), count = (page, kind, t) => raw(page, kind, t) + (kind === 'text' ? sayers(page, t).length : 0);
  for (const s of m.screens) for (const state of s.states.filter((x) => x.aft)) {
    const both = m.pages.cur.has(`${s.id}:${state.key}`), whatSays = ({ texts }, kind, selector) => texts.find((u) => u.slot === kind && u.n.e.selector === selector)?.t, pages = textsAt(m, s, state), rows = m.texts.filter((r) => r.screen === s.id && r.states.includes(state.key)), tell = (why, t) => out.push(`01 ${about(s, state)}: ${why}: ${t}`);
    for (const [side, here, there, name] of [['before', pages.cur, pages.aft, '바꾸기 전'], ['after', pages.aft, pages.cur, '바꾼 뒤']]) {
      for (const r of rows.filter((v) => v[side] !== null)) {
        const n = count(here, r.kind, r[side]);
        if (!n) tell(`${name}의 글이 화면에 보이지 않음`, r[side]);
        else if (rows.filter((v) => v.kind === r.kind && v[side] === r[side]).length > n) tell(`${name}의 글이 화면보다 표에 더 많음`, r[side]);
        else if (r.before === null || r.after === null ? n <= count(there, r.kind, r[side]) && raw(here, r.kind, r[side]) <= raw(there, r.kind, r[side]) && !rows.some((v) => v.before !== null && v.after !== null && [v.before, v.after].includes(r[side])) : r.before === r.after) tell('바뀌지 않은 글이 바뀐 글의 표에 있음', r[side]);
      }
      const told = (u) => rows.some((r) => r.kind === u.kind && r[side] !== null && (r[side] === u.t || (r[side].includes(u.t) && !here.texts.some((v) => v.kind === r.kind && v.t === r[side]))));
      if (both) for (const u of here.texts) if (timesIn(here.texts, u.kind, u.t) > count(there, u.kind, u.t) && !told(u)) tell('바뀐 글의 표에 없는 글', u.t);
    }
    for (const r of rows.filter((v) => v.before !== null && v.after !== null)) for (const [selector] of [...r.objects].filter(([v, o]) => isOwn(v) && o.states.includes(state.key))) { // an element with an id or an attribute of its own is the same one in both pages
      const now = whatSays(pages.aft, r.kind, selector);
      if (now && now !== r.after && whatSays(pages.cur, r.kind, selector) === r.before) tell('바꾼 뒤의 글이 그 요소의 글이 아님', r.after);
    }
  }
  for (const r of m.texts.filter((v) => !v.states.length && !gained(v.after))) out.push(`01 그림에 없는 때의 글이 out/modify.html 에 없음: ${r.after}`);
  return [...new Set(out)];
}
/** The states of a row in words. */
const statesText = (m, { screen, states: [first, ...more] }) => (first ? `${m.captionOf(screen, first)}${more.length ? ` 외 상태 ${more.length}개` : ''}` : '그림에 없는 때');
function textPlace(m, r) {
  const s = m.screens.find((x) => x.id === r.screen), names = [...new Set([...r.objects.values()].map((o) => o.name))].filter(Boolean), { size } = r.objects;
  return [`${s.id} ${esc(s.title)}(${esc(statesText(m, r))})`, ...names.map(esc), size > Math.max(1, names.length) && `같은 변경이 있는 요소 ${size}개`, r.before === null ? `더한 ${KINDS[r.kind]}` : KINDS[r.kind]].filter(Boolean).join(', ');
}
/** The table of the texts of an item, or of those that no item claims. '' when no text changed. */
function textTable(m, id) {
  const rows = m.texts.filter((r) => r.item === id);
  return rows.length ? table(['위치', '바꾸기 전', '바꾼 뒤'], rows.map((r) => row([textPlace(m, r), r.before === null ? '없음' : esc(r.before), r.after === null ? (r.stands ? STANDS : '없앰') : `${esc(r.after)}${r.example ? ` ${badge('예시 값')}` : ''}`])))
    + (rows.some((r) => r.example) ? '<p class="note">예시 값에 든 이름, 번호, 시각, 입력은 화면을 보이려고 넣은 것. 실제 자료가 아님</p>' : '') : '';
}
const itemOf = (m, id) => m.items.find((x) => x.id === id);
const personaOf = (m, o) => m.panel.personas.find((p) => p.id === o.personaId);
const shotsOf = (m) => m.screens.flatMap((s) => s.states.flatMap((x) => [['cur', x.cur], ['aft', x.aft]].filter(([, shot]) => shot).map(([side, shot]) => ({ at: `${s.id}:${x.key}`, side, shot }))));

/** Whether the pictures are the recorded ones and were taken from the pages that are in out/ now. */
function sourceProblems(m) {
  const out = [], page = { cur: hashPath(join(m.runDir, 'out', 'mock.html')), aft: hashPath(join(m.runDir, 'out', 'modify.html')) };
  for (const { at, side, shot } of shotsOf(m)) {
    if (shot.source.sha256 !== page[side]) out.push(`${side === 'cur' ? '현재 화면' : '개선 화면'} ${at} 이 지금의 ${shot.source.file} 에서 찍은 그림이 아님`);
    for (const t of shot.tiles) if (hashPath(join(m.runDir, t.file)) !== t.sha256) out.push(`그림이 없거나 찍은 뒤 바뀜: ${t.file}`);
  }
  if (m.compared.modifySha256 !== page.aft) out.push('시안과 비교한 개선본이 지금의 out/modify.html 이 아님');
  for (const x of m.items.filter((y) => y.shown.uncaptured)) out.push(`${x.id} 은 확인 조작 ${x.shown.uncaptured} 뒤의 시안으로 승인함. after-plan.json 에 그 모습의 새 상태를 적고 shoot aft 를 다시 실행`);
  return out;
}

/** Whether two boxes share more than half a pixel both ways: rounding lets the boxes of neighbours touch. */
const meet = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5;
/** The numbered boxes of the opinions of one state that no box of their items touches, continued after the numbers of the items: { cur, aft }. */
function numberOwn(m) {
  const own = new Map();
  for (const s of m.screens) {
    let n = Math.max(0, ...m.items.filter((x) => x.screen === s.id).map((x) => Number(x.id.split('-')[1])));
    for (const state of s.states) {
      const covers = (o) => m.items.filter((x) => x.opinions.includes(o.id)).flatMap((x) => state.cur.boxes.filter((b) => b.item === x.id));
      for (const o of m.opinions) {
        if (o.verdict !== 'confirmed' || !o.selector || `${o.screen}:${o.state}` !== `${s.id}:${state.key}`) continue;
        const boxes = boxesOf(m.elements.cur, [{ id: `own-${n + 1}`, selectors: [o.selector] }], { screen: s.id, key: state.key, ...state.cur });
        if (!boxes.length || covers(o).some((b) => meet(b, boxes[0]))) continue;
        n += 1;
        // the item of the opinion lies elsewhere, so what became of the element is shown with the number of the opinion
        const changed = state.aft && m.items.some((x) => x.approved && x.opinions.includes(o.id));
        own.set(o.id, { cur: boxes, aft: changed ? boxesOf(m.pages.unmarked, [m.pages.asFinal({ id: `own-${n}`, selectors: [o.selector] }, `${s.id}:${state.key}`)], { screen: s.id, key: state.key, ...state.aft }) : [] });
      }
    }
  }
  return own;
}
/** The boxes of the current screen that an opinion speaks of. */
const boxesFor = (m, own, o) => {
  const state = m.screens.find((s) => s.id === o.screen).states.find((x) => x.key === o.state), of = m.items.filter((x) => x.opinions.includes(o.id)).map((x) => x.id);
  if (!['confirmed', ''].includes(o.verdict ?? '')) return [];
  return own.get(o.id)?.cur ?? state.cur.boxes.filter((b) => of.includes(b.item));
};

// ---------- pieces of both pages ----------

const nav = (here) => `<nav aria-label="문서 목록">${DOCUMENTS.map(({ name, file }) => (file === here ? `<b>${name}</b>` : `<a href="${file}">${name}</a>`)).join('')}</nav>`;
const contents = (sections) => `<nav aria-label="목차">${sections.filter(([, , html]) => html).map(([id, title]) => `<a href="#${id}">${title}</a>`).join('')}</nav>`;
const put = (sections) => sections.filter(([, , html]) => html).map(([id, title, html]) => `<h2 id="${id}">${title}</h2>${html}`).join('');
const itemLink = (x, page = '') => `<a class="idb" href="${page}#item-${x.id}">${x.id}</a>`;
const openLinks = (s) => (/^#[^\s"<>]+$/.test(s.route) ? `<p class="note">화면 열기: ${DOCUMENTS.filter((d) => ['mirror', 'modify', 'mock'].includes(d.id)).map(({ name, file }) => `<a href="${file}${esc(s.route)}">${name}</a>`).join(' ')}</p>` : '');
const testMark = (m) => (m.test ? `<p class="warn"><b>${TEST_ANSWER}</b></p>` : '');
const about = (s, state) => `${s.id} ${state.caption}`;
const whoOf = (p) => `${p.facts.age}세, ${esc(occupationName(p.facts.occupation))}`;

/** What stands in place of the improved picture of a state that the improved page cannot enter. */
export const whyNoPicture = (state) => `개선 화면 없음: ${state.aftReason ?? ''}`;
/** The current and the improved screen of one state. `item` is the one that all boxes belong to. */
function pair(m, page, s, state, { item = null, extra = [], zoom = false }) {
  // a state that only the improved page has stands beside the state of its item
  const added = itemOf(m, m.after.find((a) => a.origin === 'new' && a.screen === s.id && a.key === state.key)?.item), before = added ? (added.screen === s.id ? added.state : s.states[0].key) : state.key;
  const picture = (shot, words, more = []) => shot && { w: shot.w / shot.dpr, h: shot.h / shot.dpr, boxes: [...shot.boxes, ...more], texts: textsIn(words, { screen: s.id, state: words === m.elements.cur ? before : state.key }, shot.clipCss),
    tiles: shot.tiles.map((t) => ({ cls: page.imageClass(t.sha256, () => dataUrl(readFileSync(join(m.runDir, t.file)))), y: t.yCss, h: t.hCss })) };
  const owner = (n) => extra.find((x) => x.cur[0].n === n);
  const x = (n) => item ?? itemOf(m, `${s.id}-${n}`);
  return compare(page, { about: about(s, state), zoom, label: (n) => owner(n)?.name ?? x(n)?.name ?? '',
    absent: (n, side) => (owner(n) ? owner(n).absent : x(n)?.approved ? `${side === 'cur' ? '현재' : '개선'} 화면에 이 요소가 보이지 않음` : '구현하지 않은 항목'),
    sides: [{ title: '현재 화면', picture: picture(state.cur, m.elements.cur, extra.flatMap((e) => e.cur)) }, { title: '개선 화면', picture: picture(state.aft, m.elements.aft, extra.flatMap((e) => e.aft)), reason: whyNoPicture(state) }] });
}

// ---------- differences from the previews ----------

const roots = (differences) => differences.filter((d) => !d.derivedFrom);
const placeText = (m, d) => esc(m.placeOf(d));
const thingText = (m, d) => `${esc(m.nameOf(d.screen, d.selector))}의 ${PROPERTIES[d.property.replace(/^::(?:before|after)\./, '')]}`;
/** How far a difference has pushed other elements, over all states. */
function pushed(m, differences) {
  const caused = m.compared.derivedShifts.filter((s) => roots(differences).some((d) => m.placeOf(d) === m.placeOf(s) && d.selector === s.cause.selector && d.property === s.cause.property));
  return caused.map((s) => `${thingText(m, { ...s, ...s.cause })} 때문에 밀린 요소의 최대 이동 ${s.maxPx}px(${placeText(m, s)})`);
}
const failedProbes = (m, e) => e.probes.filter((p) => !p.passed).map((p) => `기대와 다른 확인 조작: ${esc(m.probeWhy(p.id))}`);
/** What to call the verdict of a difference or of an item. Pixels alone do not make an element differ from the preview. */
const onlyPaint = (d) => d.verdict === 'mismatch' && d.property === 'pixels';
const verdictOf = (v) => {
  const wrong = v.differences ? roots(v.differences).filter((d) => d.verdict === 'mismatch') : [v];
  return v.verdict === 'mismatch' && wrong.length && wrong.every(onlyPaint) && !v.probes?.some((p) => !p.passed) ? PAINT : VERDICTS[v.verdict];
};
/** The line of an item about the preview, or '' when the final screen is what the user saw. */
function previewLine(m, x) {
  const e = x.compared;
  if (!e || !['expected', 'mismatch'].includes(e.verdict)) return '';
  return `<h4>시안과 다른 점</h4><p>${badge(verdictOf(e), e.verdict === 'mismatch' ? 'bad' : '')}${esc(m.plain(e.reportText, x.screen))}</p>${list([...pushed(m, e.differences), ...failedProbes(m, e)])}`;
}

// ---------- 01 ----------

/** The sides that cannot show an item: [side, ...]. */
const hiddenSides = ({ shown: { state } }) => (state.aft ? ['cur', 'aft'].filter((side) => !state[side].boxes.length) : []);
const placeLines = ({ shown: { state, elsewhere } }) => `<h4>화면 비교: ${esc(state.caption)}</h4>${elsewhere ? `<p class="note">이 변경이 보이는 상태: ${esc(state.caption)}</p>` : ''}`;
/** What was decided in another way than recommended, or ''. */
function otherwise(m, x) {
  const t = x.decision.targets.find((v) => v.item === x.id), option = (id) => { const o = x.decision.options.find((v) => v.id === id); return `안 ${esc(o.id)}(${esc(m.plain(o.text, x.screen))})`; };
  const told = x.approved?.requiredReasons.includes('user-instruction'), { status } = x.status;
  if (t.defaultAction === 'implement' ? x.approved?.option === x.decision.pick && !told : t.defaultAction === 'none' ? !x.approved || x.approved.option === x.decision.pick : !x.approved && status === 'deferred') return '';
  const instead = t.defaultAction === 'implement' && x.approved && x.approved.option !== x.decision.pick; // only one of the two options was built
  const from = { implement: `${option(x.decision.pick)}${instead ? '' : ' 구현'}`, hold: `보류(${HELD[t.holdReason]})`, none: '현재 화면 유지' }[t.defaultAction];
  const why = m.approval.heldByDependency.some((h) => h.item === x.id) ? '다른 항목의 답에 따라' : '확인 2의 답에 따라';
  return `권고는 ${from}. ${why} ${x.approved ? `${instead ? `안 ${esc(x.decision.pick)} 대신 ` : ''}${option(x.approved.option)} 구현${told ? '. 사용자 지시를 더함' : ''}` : STATUS[status]}`;
}
/** That the answer to the open question led to the deferral, in place of the recorded reason, or ''. */
function heldByAnswer(m, x) {
  const { openQuestion: q } = x.decision;
  if (x.status.status !== 'deferred' || !q || !m.approval.changes.some((c) => c.target === x.decisionId && c.to === 'hold' && c.confidence !== undefined)) return '';
  const answers = q.choices.filter((c) => c.leadsTo === 'hold'); // the number of the answer is not recorded
  return `확인 2의 답에 따라 보류함. 질문: ${esc(m.plain(q.question).replace(/[.?]\s*$/, ''))}${answers.length === 1 ? `. 답: ${esc(m.plain(answers[0].text))}` : ''}`;
}
/** What is not known about an item that was held, or ''. */
const unknownOf = (m, x) => (x.status.status === 'deferred' && x.decision.openQuestion ? `. 정하지 못한 것: ${esc(m.plain(x.decision.openQuestion.variable))}. 남은 질문: ${esc(m.plain(x.decision.openQuestion.question))}` : '');
const whyNot = (m, x) => `${STATUS[x.status.status]}. ${heldByAnswer(m, x) || `${esc(m.plain(x.status.reason, x.screen))}${unknownOf(m, x)}`}`;
const partlyDone = (x) => x.status.status === 'implemented' && x.checks.some((c) => c.result !== 'resolved');
/** The additions after the approval, each in the words of the list of changes. */
const additions = (m, x) => m.records.filter((r) => r.item === x.id).map((r) => ({ r, entry: additionEntry(m, r) })).map(({ r, entry }) => { const text = m.plain(entry?.text ?? r.why, x.screen); return esc(r.intendedDiffs.length || /모습[^.]*그대로/.test(text) ? text : `${text}. 화면의 모습은 그대로`); });
const additionEntry = (m, r) => m.changes.find((c) => c.item === r.item && c.sel === [...new Set(r.intendedDiffs.map((d) => d.selector))].join(', ') && (c.text === r.why || c.where === '구현하며 더한 보완'));
/** Where an item changed something and what. The words of a screen come from the rows of the table. A line that only repeats the title of the item says the kind of the change instead. */
function changeLines(m, x) {
  const added = m.records.map((r) => additionEntry(m, r)), what = { add: '요소를 더함', change: '있던 요소를 바꿈', global: '화면 전체를 바꿈' }, { wordings } = agreedOf(m);
  const told = (c) => {
    const w = wordings.find((v) => v.x === x && v.selector === c.sel && c.text === `${v.objectLabel}: ${v.after}` && (!v.at || c.where.endsWith(`(${m.captionOf(...v.at.split(':'))})`)));
    if (!w) return [[c.where, c.text === x.title ? what[c.kind] : m.plain(c.text, x.screen)]];
    const s = m.screens.find((v) => v.id === w.on), rows = m.texts.filter((r) => r.screen === w.on && r.kind === w.kind), fits = (list) => list.map((r) => [`${s.title}(${statesText(m, { ...r, states: r.objects.get(w.selector)?.states ?? r.states })})`, `${w.objectLabel}: ${r.after ?? (r.stands ? STANDS : '원래 글을 없앰')}`]);
    const own = rows.filter((r) => r.before === w.before && (r.objects.has(w.selector) || (w.before === null && r.after === w.after))), stands = s.states.some((state) => textsAt(m, s, state).cur.texts.some((u) => u.kind === w.kind && u.t === w.before && u.n.e.selector === w.selector));
    if (own.length || stands) return own.length ? fits(own) : [[c.where, `${w.objectLabel}: 바꾸지 않음`]];
    const come = rows.filter((r) => r.before === null && r.after === w.after && r.item === x.id); // the old words were in no picture
    return come.length ? fits(come) : [[c.where, `${w.objectLabel}: 그림에 보이지 않음`]];
  };
  return [...new Set(m.changes.filter((c) => c.item === x.id && !added.includes(c)).flatMap(told).map((line) => line.filter(Boolean).map(esc).join(': ')).filter(Boolean))];
}
const UNSEEN = '보지 못한 조합: 권고와 다르게 정해, 승인한 항목을 모두 함께 적용한 모습은 확인 2에서 보인 적이 없음. 이 문서의 개선 화면에서 처음 보임';
/** The boxes of the approved preview that the improved screen does not have: a sentence, or ''. */
function lostBoxes(m, x) {
  const e = m.entries.find((v) => v.id === x.approved?.previewId), { state, screen } = x.shown, count = (boxes) => new Set(boxes.filter((b) => b.item === x.id).map((b) => b.selector)).size;
  if (!e?.boxes.length || !state.aft || e.screen !== screen.id || (e.state !== state.key && !e.probe)) return '';
  const lost = count(e.boxes.filter((b) => b.side === 'preview')) - count(state.aft.boxes);
  return lost > 0 ? `${x.id}: 시안의 상자 ${lost}개가 개선 화면의 그림에 없음` : '';
}
/** The lines of the first section. */
function factsOf(m) {
  const other = m.items.map((x) => [x, otherwise(m, x)]).filter(([, text]) => text), done = m.items.filter((x) => x.approved), added = done.filter((x) => additions(m, x).length), partly = m.items.filter(partlyDone), ids = (xs) => xs.map((x) => `<a href="#item-${x.id}">${x.id}</a>`).join(', ');
  return [`화면 ${m.screens.length}개, 개선 항목 ${m.items.length}건`, countsOf(m).facts, ...(partly.length ? [`일부 해소 ${partly.length}건: ${ids(partly)}. 덜 풀렸거나, 풀렸는지 그림으로 확인하지 못한 점이 있음. 까닭은 항목에 적음`] : []),
    ...(other.length ? [`권고와 다르게 정한 항목 ${other.length}건${list(other.map(([x, text]) => `${ids([x])}: ${text}`))}`] : []), ...(added.length ? [`승인 뒤에 더한 보완 ${added.reduce((n, x) => n + additions(m, x).length, 0)}건: ${ids(added)}. 시안에는 없던 변경`] : []),
    ...(m.unseen ? [UNSEEN] : []), `합성 의견 ${m.opinions.length}건은 실제 사용자의 말이 아님`, ...(m.observations.length ? [`실제 사용자 관찰 ${m.observations.length}건은 합성 의견과 따로 표시`] : [])];
}
const countsOf = (m) => {
  const count = (s) => m.items.filter((x) => x.status.status === s).length, approved = m.items.filter((x) => x.approved).length, open = count('unresolved'), partly = m.items.filter(partlyDone).length;
  return { lead: `개선 항목 ${m.items.length}건 가운데 ${open ? `승인 ${approved}건. 구현 ${count('implemented')}건, 미해소 ${open}건` : `${count('implemented')}건을 구현`}`, facts: `구현 ${count('implemented')}건${partly ? `(일부 해소 ${partly}건)` : ''}, 보류 ${count('deferred')}건, 하지 않음 ${count('rejected')}건, 미해소 ${open}건` };
};

/** The option that was built. `fix` stands above it only when it was written for that option. */
const approvedLine = (m, x) => { const o = x.decision.options.find((v) => v.id === x.approved.option); return `<p>승인한 안 ${esc(o.id)}: ${esc(m.plain(o.text, x.screen))}</p>`; };
function itemCard(m, page, x) {
  const s = m.screens.find((y) => y.id === x.screen), { screen, state } = x.shown;
  const asked = m.approval.changes.filter((c) => [x.id, x.decisionId].includes(c.target) && c.userText).map((c) => c.userText), told = otherwise(m, x), words = (t) => esc(m.plain(t, x.screen));
  const marks = [x.status.status === 'unresolved' ? badge('미해소', 'bad') : badge(STATUS[x.status.status], 'new'), partlyDone(x) ? badge('일부 해소', 'bad') : '', told ? badge('권고와 다름') : '', m.approval.approvedWithoutPreview.includes(x.id) ? badge('시안 없이 승인') : '', s.scope === 'wide' ? badge('화면 전체에 걸친 항목. 대표 상태의 그림') : ''];
  const parts = [
    ['문제', list(x.problem.map(words))],
    ['페르소나 의견', list(x.opinions.map((id) => m.opinions.find((o) => o.id === id)).map((o) => `${opinionLine(o, `${F02}#syn-${o.id}`)}<span class="note">${whoOf(personaOf(m, o))}</span>`))],
    ['실제 사용자 관찰', x.userObservations.length ? `<div class="obs">${list(x.userObservations.map((id) => `<a href="${F02}#obs-${id}">${id}</a> ${esc(m.observations.find((o) => o.id === id).text)}`))}</div>` : ''],
    ['개선 내용', `${x.other ? '' : list(x.fix.map(words))}${approvedLine(m, x)}${told && `<p>${told}</p>`}${x.approved.requiredReasons.includes('user-instruction') ? list(asked.map((t) => `사용자 지시: ${esc(t)}`)) : ''}`],
    ['바뀐 글', textTable(m, x.id)],
    ['바뀐 곳', list(changeLines(m, x))],
    ['승인 뒤에 더한 보완', additions(m, x).length ? `<p class="note">시안에는 없던 변경. 구현하면서 더함</p>${list(additions(m, x))}` : ''],
    ['', `${placeLines(x)}${x.still ? '<p class="note">화면 변화 없음. 정지 화면에 보이지 않는 변경</p>' : ''}${pair(m, page, screen, state, { item: x, zoom: true })}`],
    ['해소 확인', list([...x.checks.map((c) => `${SOLVED[c.result]}. ${words(c.evidence)}`), ...(x.status.status === 'unresolved' ? [`미해소. ${words(x.status.reason)}`] : [])])],
  ];
  return `<article class="item" id="item-${x.id}"><h3><span class="idb">${x.id}</span>${esc(x.name)}</h3><p data-shown="${screen.id}:${esc(state.key)}">${marks.join('')}<span class="note">화면 <a href="${F02}#ps-${s.id}">${s.id} ${esc(s.title)}</a>${s.route ? `, 경로 ${esc(s.route)}` : ''}</span></p>${openLinks(s)}${parts.filter(([, html]) => html).map(([title, html]) => `${title && `<h4>${title}</h4>`}${html}`).join('')}${previewLine(m, x)}</article>`;
}

/** The name of an element that was not pressed. Where several have it on one screen, its place among them says which one it is.
 *  Those that no picture shows are counted among themselves. */
function unpressedName(m, x) {
  const nameOf = (u) => u.name || m.nameOf(u.screen, u.selector), name = nameOf(x), same = m.coverage.unpressed.filter((u) => u.screen === x.screen && nameOf(u) === name);
  if (same.length < 2) return name;
  const s = m.screens.find((v) => v.id === x.screen), own = (n) => same.some((u) => u.selector === n.e.selector), stands = (n) => n.e.selector === x.selector;
  const stateOf = (u) => s.states.find((v) => m.pages.cur.get(`${s.id}:${v.key}`)?.some((n) => n.e.selector === u.selector)), state = stateOf(x), unseen = same.filter((u) => !stateOf(u));
  if (!state) return `${name}(그림에 없는 요소${unseen.length > 1 ? ` ${unseen.length}개 가운데 ${unseen.indexOf(x) + 1}번째` : ''})`;
  const nodes = m.pages.cur.get(`${s.id}:${state.key}`), { tag } = nodes.find(stands).e.dom, all = nodes.filter((n) => own(n) || (n.e.visible && n.e.dom.tag === tag && [n.e.text, n.e.attrs['aria-label']].includes(name)));
  return `${name}(${state.caption}, 같은 이름 ${all.length}개 가운데 ${all.findIndex(stands) + 1}번째)`;
}
const SERVE = '파일로 바로 열면 눌러도 화면이 바뀌지 않으므로 웹 서버에 올려 열어야 함';
const byPath = (m) => m.preflight?.routing === 'history-path';
/** What was not looked at when the approved items were put together. */
function uncheckedLines(m, words) {
  const { statesSkipped, probesSkipped } = m.checked.combination ?? { statesSkipped: [], probesSkipped: [] };
  return [...new Set([...statesSkipped.map((s) => `상태 ${placeText(m, s)}`), ...probesSkipped.map((p) => `확인 조작(${esc(m.probeWhy(p.id))}): ${words(p.reason)}`), ...m.compared.skipped.map((s) => `${placeText(m, s)}: ${words(s.reason)}`)])];
}
/** The limits of 01. Whatever was left open, taken out or not looked at has to be here. */
function limitsOf(m) {
  const c = m.compared, shots = shotsOf(m), current = shots.filter((s) => s.side === 'cur'), shaky = new Set(m.elements.cur.unstable.map((u) => `${u.screen}:${u.state}`)), out = [], outside = roots(c.sideEffects), words = (t) => esc(m.plain(t));
  const verdicts = [...Object.values(VERDICTS), PAINT].map((name) => [name, c.entries.filter((e) => verdictOf(e) === name).length]);
  const values = (d) => (NO_VALUES.includes(d.property) ? ' 달라짐' : `: ${words(d.before ?? '없음')} 에서 ${words(d.after ?? '없음')}`);
  const outsideLine = (d) => `${onlyPaint(d) ? '' : `${VERDICTS[d.verdict]}. `}${placeText(m, d)}, ${onlyPaint(d) ? esc(m.nameOf(d.screen, d.selector)) : `${thingText(m, d)}${values(d)}`}${d.review.evidence ? `. ${words(d.review.evidence)}` : ''}${pushed(m, [d]).map((p) => `. ${p}`).join('')}`;
  /** One line for the same difference in several places. */
  const outsideLines = (list) => [...groupBy(list, (d) => hashJson([d.pair, d.selector, d.property, d.before, d.after, d.verdict, d.review.evidence])).values()].map((same) => `${outsideLine(same[0])}${same.length > 1 ? `. 같은 차이가 다른 ${same.length - 1}곳에도 있음` : ''}`);
  const say = (title, lines) => { if (lines.length) out.push(`${title}${list(lines)}`); };
  out.push('근거는 화면 캡처와 요소 측정. 실제 사용자 시험은 하지 않음', '측정값은 측정값일 뿐이며 접근성 적합 여부를 뜻하지 않음',
    `현재 화면 그림 ${current.length}장은 새 브라우저에서 두 번씩 찍어 비교. 두 번이 같은 그림 ${current.filter((s) => !shaky.has(s.at)).length}장`, `개선 화면 그림 ${shots.length - current.length}장은 완성한 개선제안본에서 새로 찍음`,
    `확인한 화면 폭: ${m.run.viewports.map((v) => `${v.w}px`).join(', ')}. 다른 폭의 모습은 비교하지 않음`);
  const probes = new Map(c.entries.flatMap((e) => e.probes.map((p) => [p.id, p.passed])));
  if (probes.size) out.push(`확인 조작 ${probes.size}개 가운데 ${[...probes.values()].filter(Boolean).length}개가 기대와 같음`);
  out.push(`시안과 비교한 결과: 항목마다 ${verdicts.filter(([name, n]) => n || name !== PAINT).map(([name, n]) => `${name} ${n}건`).join(', ')}. 항목의 대상 밖에서 달라진 곳 ${outside.length}건${outside.some(onlyPaint) ? `(${PAINT} ${outside.filter(onlyPaint).length}건)` : ''}`);
  if (m.unseen) out.push(UNSEEN);
  if (m.approval.opened === 'path-only') out.push(PATH_ONLY);
  if (m.approval.look?.unseen) out.push(unlooked(m.approval.look));
  out.push(...m.capped);
  if (byPath(m)) out.push(`mock.html 과 modify.html 은 주소의 경로로 화면을 옮김. ${SERVE}. 원본도 같음`);
  say('문서 전체에 적용한 변경의 차이', c.entries.filter((e) => !itemOf(m, e.item) && e.reportText).map((e) => `${verdictOf(e)}: ${words(e.reportText)}`));
  say('항목의 대상 밖에서 달라진 곳', outsideLines(outside.filter((d) => !onlyPaint(d))));
  say('그림만 다른 곳. 요소의 글자, 크기, 자리, 색을 잰 값은 같고 그 자리의 픽셀만 다름', outside.filter(onlyPaint).map(outsideLine));
  say('최종 화면에서 뺀 보완', c.removedRecords.map((r) => `${esc(r.item)}: ${words(r.why)}`));
  say('남은 픽셀 점검이 약한 상태', c.pixelChecks.filter((p) => p.excludedShare > WEAK_SHARE).map((p) => `${placeText(m, p)}. 바뀐 요소 때문에 비교에서 뺀 면적 ${Math.round(p.excludedShare * 100)}%`));
  say('조합 미점검', uncheckedLines(m, words));
  say('남은 충돌', m.checked.conflicts.filter((x) => x.resolution === 'remaining').map((x) => `${x.items.map((id) => (id === DOC_ITEM ? '문서' : id)).join(', ')}: ${words(x.why)}`));
  say('승인한 항목을 함께 적용한 모습에서 의도한 차이로 판정한 것', otherVerdicts(c, m.checked).map((x) => `${x.items.map((id) => (id === DOC_ITEM ? '문서' : id)).join(', ')}: ${words(x.evidence)}. ${words(x.why)}`));
  say('새로 더한 요소인지 있던 요소인지 확인 못 함', markKinds(documentOf(m, 'mock.html'), documentOf(m, 'modify.html')).unsure.map((u) => `${u.item || '항목 번호 없음'}: ${esc(u.what)}`));
  say('들어가는 동작이 달라진 상태', m.after.filter((s) => s.originalReplay === 'intended-change').map((s) => `${placeText(m, { screen: s.screen, state: s.key })}: ${words(s.reason)}`));
  say('한쪽 그림에만 박스가 있는 항목', m.items.filter((x) => x.approved).flatMap((x) => hiddenSides(x).map((side) => `${x.id}: ${side === 'cur' ? '현재' : '개선'} 화면에 이 요소가 보이지 않음`)));
  say('시안에 있던 상자가 없는 항목', m.items.map((x) => lostBoxes(m, x)).filter(Boolean));
  say('도달하지 못한 화면', m.coverage.notReached.map((x) => `${words(x.what)}: ${words(x.reason)}`));
  const left = (x) => m.unchosen.filter((c) => c.selector === x.selector).map((c) => `. 골라 보지 않은 값: ${esc(choiceNames(c))}`).join('');
  say('누르지 않은 요소', m.coverage.unpressed.map((x) => `${x.screen} ${esc(unpressedName(m, x))}: ${words(x.reason)}${left(x)}`));
  say('원본 문서의 제한', (m.preflight?.limits ?? []).map((l) => (l.code === 'srcdoc-state' ? `대조 화면에서 다르게 보이거나 열리지 않는 상태: ${m.preflight.srcdocParity.mismatchedStates.map((at) => { const [screen, state] = at.split(':'); return placeText(m, { screen, state }); }).join(', ')}` : words(l.message))));
  if (m.run.base?.transforms.length) out.push('원본은 자산 포함본. 입력 파일이 부르던 외부 자산을 문서 안에 넣음');
  return list(out);
}

/** The title of the document, and the texts that changed and belong to no item for certain. */
function documentTable(m) {
  const [was, now] = ['mock.html', 'modify.html'].map((f) => titleOf(documentOf(m, f))), other = textTable(m, null);
  return `${was === now ? '' : table(['위치', '바꾸기 전', '바꾼 뒤'], [row(['문서 제목', esc(was) || '없음', now ? `${esc(now)}${m.copy.some((c) => c.example && c.item === DOC_ITEM && now.includes(c.text)) ? ` ${badge('예시 값')}` : ''}` : '없앰'])])}${other && `<h3>어느 항목의 변경인지 정하지 못한 글</h3>${other}`}`;
}

/** The findings that became no item, each beside the reason. */
function excludedTable(m) {
  const sourceLine = (s) => (s.opinion ? opinionLine(s.opinion, `${F02}#syn-${s.id}`) : `${s.screen ? `${s.screen} 조사 기록` : `실제 사용자 관찰 ${s.id}`}: ${esc(s.screen ? m.plain(s.text, s.screen) : s.text)}`);
  return m.excluded.length ? table(['지적', '항목으로 만들지 않은 이유'], m.excluded.map((x) => row([list(x.sources.map(sourceLine)), esc(m.plain(x.why, x.sources[0].screen))]))) : '';
}

function proposals(m) {
  const page = newPage(), done = m.items.filter((x) => x.approved), open = m.items.filter((x) => !x.approved), counts = countsOf(m);
  const cards = groupsOf(m.plan).map((g) => [g.name, done.filter((x) => g.screens.some((s) => s.id === x.screen))]).filter(([, list]) => list.length);
  const sections = [
    ['facts', '핵심 사실', list(factsOf(m))],
    ['list', '항목 목록', table(['항목', '항목명', '화면', '상태', '관련 의견'], m.items.map((x) => row([itemLink(x), esc(x.name), `<a href="${F02}#ps-${x.screen}">${x.screen}</a>`, `${STATUS[x.status.status]}${partlyDone(x) ? '. 일부 해소' : ''}`, x.opinions.map((id) => `<a class="syn" href="${F02}#syn-${id}">${syntheticNo(id)}</a>`).join(' ') || '없음'])))],
    ['items', '개선 항목', done.length ? cards.map(([name, xs]) => `<h3>${esc(name)}</h3>${xs.map((x) => itemCard(m, page, x)).join('')}`).join('') : '<p>승인한 항목이 없음</p>'],
    ['open', '구현하지 않은 항목', open.length ? table(['항목', '항목명', '문제', '제안', '상태와 이유'], open.map((x) => `<tr id="item-${x.id}">${[`<span class="idb">${x.id}</span>`, esc(x.title), ...[x.problem, x.fix].map((texts) => list(texts.map((t) => esc(m.plain(t, x.screen))))), `${whyNot(m, x)}${otherwise(m, x) && `<br>${otherwise(m, x)}`}`].map((c) => `<td>${c}</td>`).join('')}</tr>`)) : ''],
    ['excluded', '항목으로 만들지 않은 지적', excludedTable(m)],
    ['document', '문서 전체에 적용한 변경', documentTable(m)],
    ['limits', '한계', limitsOf(m)],
  ];
  const lead = `<div class="lead"><b>${counts.lead}</b><br>항목마다 문제, 페르소나 의견, 개선 내용, 두 화면의 비교를 보임. 개선 화면은 완성한 <a href="modify.html">개선제안본</a>을 찍은 그림</div>`;
  return frame(page, { title: '01 UI/UX 개선 제안', icon: 'proposal', body: nav(F01) + contents(sections) + testMark(m) + lead + legendOf('개선 화면') + put(sections) });
}

// ---------- 02 ----------

/** Age, then the settings that were made up, each marked as an assumption. */
function settingsOf(p) {
  const given = new Map(p.assumptions.map((a) => [a.field, a]));
  const lines = [...new Set([...ALWAYS, ...given.keys()])].map((f) => `${ASSUMPTION[f]} ${given.has(f) ? `${esc(given.get(f).value)} (가정)` : '정하지 않음'}`);
  return `<b>${esc(occupationName(p.facts.occupation))}</b><br>${esc(p.summary)}${list([`연령 ${p.facts.age}세`, ...lines])}`;
}
export const objectOf = (o) => (o.verdict === 'screen-wide' ? o.objectLabel || '화면 전반' : o.objectLabel || '정하지 않음');
const stateId = (ref) => `st-${ref.replace(':', '-')}`;
/** A state for readers: the number of its screen and its caption, never its key. */
const stateName = (m, ref) => { const [screen, key] = ref.split(':'); return `${screen} ${m.captionOf(screen, key) ?? '이름 없는 상태'}`; };

function opinionRow(m, own, o) {
  const s = m.screens.find((x) => x.id === o.screen), numbers = [...new Set(boxesFor(m, own, o).map((b) => b.n))];
  const cells = [settingsOf(personaOf(m, o)), `${s.id} ${esc(s.title)}${s.route ? `<br>경로 ${esc(s.route)}` : ''}`, esc(objectOf(o))];
  return `<tr id="syn-${o.id}"><th scope="row">${syntheticNo(o.id)}</th>${cells.map((c) => `<td>${c}</td>`).join('')}<td class="pq">${esc(o.text)}</td><td><a href="#${esc(stateId(o.shotRef))}">${esc(stateName(m, o.shotRef))}</a>, ${numbers.length ? `박스 ${numbers.join(', ')}` : '박스 없음'}</td><td>${EVIDENCE}</td></tr>`;
}
/** Why an opinion has no place on its screen, or undefined. */
export const whyUnplaced = (o) => ({ 'route-mismatch': '적은 위치와 실제 위치가 다름', 'not-found': '화면에서 찾지 못함', 'screen-wide': '화면 전체에 대한 의견' })[o.verdict];

function opinionBlock(m, own, o) {
  const items = m.items.filter((x) => x.opinions.includes(o.id)), boxes = boxesFor(m, own, o);
  const target = boxes.length ? [...new Set(boxes.map((b) => b.n))].map((n) => `<span class="nb">${n}</span>`).join('') : '';
  return `<li data-opinion="${o.id}">${target}${opinionLine(o, `#syn-${o.id}`)}<span class="note">${whoOf(personaOf(m, o))}. 대상: ${esc(objectOf(o))}${o.stance === 'no-issue' ? '. 지적 없음' : ''}${o.verdictReason ? `. ${esc(m.plain(o.verdictReason, o.screen))}` : ''}${!boxes.length && o.verdict === 'confirmed' ? '. 그림에 표시할 자리 없음' : ''}</span><br>개선 항목: ${items.map((x) => itemLink(x, F01)).join('') || '없음'}</li>`;
}
const opinionList = (m, own, opinions) => (opinions.length ? `<ol class="ops">${opinions.map((o) => opinionBlock(m, own, o)).join('')}</ol>` : '');

/** Why the improved screen has no box for an opinion with a number of its own. */
function absentOf(m, o) {
  const items = m.items.filter((x) => x.opinions.includes(o.id));
  if (!items.length) return '개선 항목이 없는 의견';
  return items.some((x) => x.approved) ? '개선 화면에 이 요소가 보이지 않음' : `구현하지 않은 항목(${items.map((x) => x.id).join(', ')})`;
}

function screenBlock(m, page, own, s) {
  const items = m.items.filter((x) => x.screen === s.id);
  const states = s.states.map((state) => {
    const here = m.opinions.filter((o) => o.verdict === 'confirmed' && o.screen === s.id && o.state === state.key);
    const extra = here.filter((o) => own.has(o.id)).map((o) => ({ name: `${syntheticNo(o.id)}, ${objectOf(o)}`, ...own.get(o.id), absent: absentOf(m, o) }));
    return `<section data-state="${s.id}:${esc(state.key)}"><h4 id="${esc(stateId(`${s.id}:${state.key}`))}">${esc(state.caption)}</h4>${pair(m, page, s, state, { extra })}${opinionList(m, own, here)}</section>`;
  });
  const notes = [...s.observed.map((x) => `관찰: ${esc(m.plain(x, s.id))}`), ...s.cautions.map((x) => `확인 한계: ${esc(m.plain(x, s.id))}`)];
  return `<h3 id="ps-${s.id}">${s.id} ${esc(s.title)}</h3><p>${s.scope === 'wide' ? badge('화면 전반의 예시') : ''}${s.route ? `경로 ${esc(s.route)}. ` : ''}개선 항목: ${items.map((x) => itemLink(x, F01)).join('') || '없음'}</p>${openLinks(s)}${states.join('')}${notes.length ? `<div class="warn">${list(notes)}</div>` : ''}`;
}

function feedback(m) {
  const page = newPage(), own = numberOwn(m), by = (...v) => m.opinions.filter((o) => v.includes(o.verdict)), { source, shortage, excludedGroups } = m.panel;
  const placed = m.opinions.filter((o) => boxesFor(m, own, o).length).length;
  const unplaced = (title, list) => (list.length ? `<p class="note">${title}</p>${opinionList(m, own, list)}` : '');
  const sections = [
    ['observations', '실제 사용자 관찰', m.observations.length ? `<p class="note">사용자가 전한 관찰. 합성 의견이 아니며 번호를 따로 매김. 참여자 수와 맥락은 알 수 없음</p><div class="obs">${m.observations.map((o) => `<p id="obs-${o.id}"><b>${o.id}</b> ${esc(o.text)}${o.source ? ` <span class="note">출처 ${esc(o.source)}</span>` : ''}</p>`).join('')}</div>` : ''],
    ['summary', '화면별 요약', table(['화면', '상태 수', '의견', '개선 항목'], m.screens.map((s) => row([`<a href="#ps-${s.id}">${s.id}</a> ${esc(s.title)}`, s.states.length, m.opinions.filter((o) => o.screen === s.id).map((o) => `<a class="syn" href="#syn-${o.id}">${syntheticNo(o.id)}</a>`).join(' ') || '없음', m.items.filter((x) => x.screen === s.id).map((x) => itemLink(x, F01)).join('') || '없음'])))],
    ['screens', '화면별 의견', groupsOf(m.plan).map((g) => `<h3>${esc(g.name)}</h3>${g.screens.map((s) => screenBlock(m, page, own, s)).join('')}`).join('')],
    ['wide', '화면 전반 의견', unplaced(whyUnplaced({ verdict: 'screen-wide' }), by('screen-wide'))],
    ['unplaced', '위치 미확정 의견', ['route-mismatch', 'not-found'].map((v) => unplaced(whyUnplaced({ verdict: v }), by(v))).join('')],
    ['all', '합성 의견 전체', `<div class="scroll">${table(COLUMNS, m.opinions.map((o) => opinionRow(m, own, o)), { caption: captionOf(m.opinions.length), id: 'opinions' })}</div>`],
    ['limits', '한계', list(['합성 의견은 가상의 점검 의견. 사람의 반응을 예측하는 근거가 아니며 통계 표본이 아님', '경력, 숙련, 기기 같은 설정은 구분을 위해 정한 가정', '연령과 성별의 구성은 설계에서 정한 비율이며 인구 비율이 아님', '박스 좌표는 화면에서 잰 값',
      ...(m.assignments.uncoveredScreens.length ? [`의견을 배정하지 않은 화면: ${m.assignments.uncoveredScreens.map((u) => `${u.screen}(${esc(u.reason)})`).join(', ')}`] : []), ...(shortage.length ? [`모자란 칸: ${shortage.map((s) => `${esc(s.band)} ${esc(s.sex)} ${s.got}/${s.want}명`).join(', ')}`] : []),
      ...(excludedGroups.length ? [`제외한 집단: ${excludedGroups.map(esc).join(', ')}`] : []), ...sourceLines(source).map(esc)])],
  ];
  const lead = `<div class="lead"><b>합성 의견 ${m.opinions.length}건 가운데 ${placed}건의 자리를 화면에 표시</b><br>화면마다 현재 화면과 개선 화면을 나란히 놓고 의견이 가리키는 부분을 번호로 표시</div>`;
  const warn = `<p class="warn">${badge('합성')}실제 사용자의 말이 아닌 가상의 점검 의견 ${m.opinions.length}건. ${EVIDENCE}</p>`;
  return frame(page, { title: '02 페르소나 피드백', icon: 'persona', body: nav(F02) + contents(sections) + testMark(m) + lead + warn + legendOf('개선 화면') + put(sections) });
}

// ---------- checks ----------

const rowsOf = (piece) => piece.split('<tr').slice(1).map((s) => s.slice(0, s.indexOf('</tr>')));
function feedbackProblems(m, { css, markup }) {
  const out = [], own = numberOwn(m), body = pieceOf(markup, '<table id="opinions">', '</table>'), [heads = '', ...rows] = rowsOf(body);
  const need = (piece, text, why) => { if (!piece.includes(text)) out.push(`02 ${why}`); };
  need(body, `<caption>${captionOf(m.opinions.length)}</caption>`, '합성 의견 표의 제목이 다름');
  const columns = [...heads.matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((x) => x[1]);
  if (columns.join('|') !== COLUMNS.join('|')) out.push(`02 합성 의견 표의 열이 다름. 필요한 열: ${COLUMNS.join(', ')}`);
  if (rows.length !== m.opinions.length) out.push(`02 합성 의견 표의 행이 ${rows.length}개. 의견은 ${m.opinions.length}건`);
  if (!/(?:^|})\s*\.pq\{font-weight:700;color:#c92a2a\}/.test(css)) out.push('02 의견을 굵은 붉은색으로 보이는 규칙이 없음');
  const wanted = m.approval1.approvedPanel?.rule.assumptionFields ?? [];
  for (const o of m.opinions) {
    const r = rows.find((x) => x.startsWith(` id="syn-${o.id}">`)) ?? '', cells = r.split(/<t[dh][^>]*>/).slice(1), p = personaOf(m, o), given = p.assumptions.map((a) => a.field);
    if (cells.length !== COLUMNS.length) { out.push(`02 ${o.id} 의 행이 없거나 칸이 모자람`); continue; }
    need(cells[0], syntheticNo(o.id), `${o.id} 의 번호가 합성 번호 형식이 아님`);
    for (const f of ALWAYS) need(cells[1], ASSUMPTION[f], `${o.id} 에 빠진 가상 설정: ${ASSUMPTION[f]}`);
    need(cells[1], `연령 ${p.facts.age}세`, `${o.id} 의 연령이 없음`);
    for (const a of p.assumptions) need(cells[1], `${esc(a.value)} (가정)`, `${o.id} 에 가정 표시가 없는 설정: ${ASSUMPTION[a.field]}`);
    for (const f of wanted.filter((x) => !given.includes(x))) out.push(`02 ${o.personaId} 에 승인한 가정이 없음: ${ASSUMPTION[f]}`);
    need(cells[2], `${o.screen} ${esc(m.screens.find((s) => s.id === o.screen).title)}`, `${o.id} 의 화면이 화면 목록과 다름`);
    if (!cells[3].replace(/<[^>]*>/g, '').trim()) out.push(`02 ${o.id} 의 대상 객체가 비어 있음`);
    need(r, `<td class="pq">${esc(o.text)}</td>`, `${o.id} 의 의견이 확정한 글과 다름`);
    need(cells[5], `href="#${esc(stateId(o.shotRef))}"`, `${o.id} 의 관련 캡처가 없음`);
    need(cells[6], EVIDENCE, `${o.id} 의 근거 문구가 없음`);
    const block = pieceOf(markup, `<li data-opinion="${o.id}">`, '</li>');
    need(block, `<span class="pq">${esc(o.text)}</span>`, `화면별 의견에 ${o.id} 이 없음`);
    const section = pieceOf(markup, `<section data-state="${o.screen}:${esc(o.state)}">`, '</section>'), numbers = [...block.matchAll(/<span class="nb">(\d+)<\/span>/g)].map((x) => x[1]);
    if (boxesFor(m, own, o).length && !numbers.length) out.push(`02 ${o.id} 의 박스 번호가 없음`);
    for (const n of numbers) need(section, `data-box="cur-${n}"`, `${o.id} 의 번호 ${n} 이 그림에 없음`);
  }
  const observations = pieceOf(markup, '<h2 id="observations">', '<h2 id="summary">');
  for (const o of m.observations) need(observations, esc(o.text), `실제 사용자 관찰이 따로 있지 않음: ${o.id}`);
  if (/class="(?:syn|pq)"/.test(observations)) out.push('02 실제 사용자 관찰에 합성 의견이 섞임');
  return out;
}

function proposalProblems(m, { markup }) {
  const out = [], need = (piece, text, why) => { if (!piece.includes(text)) out.push(`01 ${why}`); };
  const limits = pieceOf(markup, '<h2 id="limits">', '</main>'), counts = countsOf(m);
  for (const [name, text] of [['머리글', `<b>${counts.lead}</b>`], ['핵심 사실', `<li>${counts.facts}</li>`]]) need(markup, text, `${name}의 건수가 항목의 상태와 다름`);
  need(markup, list(factsOf(m)), '핵심 사실에 빠지거나 바뀐 내용이 있음');
  need(markup, documentTable(m), '문서 전체의 바뀐 글이 없음');
  need(markup, excludedTable(m), '항목으로 만들지 않은 지적이나 그 이유가 없음');
  for (const x of m.items) {
    if (!x.approved) {
      const r = pieceOf(markup, `<tr id="item-${x.id}">`, '</tr>');
      need(r, whyNot(m, x), `구현하지 않은 항목의 상태와 이유가 없음: ${x.id}`);
      need(r, otherwise(m, x), `${x.id} 에 권고와 다르게 정했다는 말이 없음`);
      continue;
    }
    const piece = pieceOf(markup, `<article class="item" id="item-${x.id}">`, '</article>');
    if (!piece) { out.push(`01 구현한 항목이 없음: ${x.id}`); continue; }
    for (const [name, title, texts] of [['문제', '문제', x.problem], ['제안', '개선 내용', x.other ? [] : x.fix], ['의견', '페르소나 의견', x.opinions.map((id) => m.opinions.find((o) => o.id === id).text)]]) {
      const part = pieceOf(piece, `<h4>${title}</h4>`, '<h4>');
      for (const text of texts) need(part, name === '의견' ? `<span class="pq">${esc(text)}</span>` : esc(m.plain(text, x.screen)), `${x.id} 에 빠진 ${name}: ${text}`);
    }
    const rest = [approvedLine(m, x), `<p>${otherwise(m, x)}</p>`].reduce((s, line) => s.replace(line, ''), pieceOf(piece, '<h4>개선 내용</h4>', '<h4>')).replace(/<li>사용자 지시: [^<]*<\/li>/g, '');
    if (x.other && x.fix.some((t) => rest.includes(esc(m.plain(t, x.screen))))) out.push(`01 ${x.id} 에 구현하지 않은 안의 제안이 개선 내용으로 있음`);
    for (const [text, why] of [[approvedLine(m, x), '승인한 안이 없음'], [otherwise(m, x), '권고와 다르게 정했다는 말이 없음'], [textTable(m, x.id), '바뀐 글의 전후가 빠짐'], [list(changeLines(m, x)), '바뀐 곳이 빠짐'], [list(additions(m, x)), '승인 뒤에 더한 보완이 빠짐'], [partlyDone(x) ? badge('일부 해소', 'bad') : '', '일부 해소 표시가 없음']]) need(piece, text, `${x.id} 에 ${why}`);
    need(piece, '<table class="cmp">', `${x.id} 의 화면 비교가 없음`);
    need(piece, placeLines(x), `${x.id} 의 그림이 어느 상태인지 알리지 않음`);
    const visual = x.display.final === 'visual' && !x.still && m.screens.find((s) => s.id === x.screen).scope === 'screen';
    if (visual && !/data-box="/.test(piece)) out.push(`01 ${x.id} 의 자리를 표시한 박스가 없음`);
    const e = x.compared;
    if (['expected', 'mismatch'].includes(e?.verdict)) need(pieceOf(piece, '<h4>시안과 다른 점</h4>', '</article>'), `${verdictOf(e)}</span>${esc(m.plain(e.reportText, x.screen))}`, `${x.id} 의 시안과 다른 점이 없음`);
    for (const line of e ? [...pushed(m, e.differences), ...failedProbes(m, e)] : []) need(piece, line, `${x.id} 의 차이 가운데 알리지 않은 것이 있음`);
    if (m.approval.approvedWithoutPreview.includes(x.id)) need(piece, '시안 없이 승인', `${x.id} 에 시안 없이 승인했다는 표시가 없음`);
    if (x.status.status === 'unresolved') need(piece, '미해소', `${x.id} 에 미해소 표시가 없음`);
  }
  if (!limits.includes(limitsOf(m))) out.push('01 한계 항목에 빠지거나 바뀐 내용이 있음');
  return out;
}

const fromOut = (runDir) => Object.fromEntries(Object.values(FILES).map((f) => {
  const file = join(runDir, 'out', f);
  if (!existsSync(file)) throw new PfError(`보고서가 없음: out/${f}. report 를 먼저 실행`, 2);
  return [f, readFileSync(file, 'utf8')];
}));

/** What is wrong with the two reports of a run. `pages` maps their names onto their html. */
export function reportProblems(runDir, pages = fromOut(runDir), m = readMaterial(runDir)) {
  const out = [...sourceProblems(m), ...textProblems(m)], known = new Set(shotsOf(m).flatMap(({ shot }) => shot.tiles.map((t) => t.sha256)));
  const siblings = new Map([...DOCUMENTS.map((d) => [d.file, null]), ...Object.values(FILES).map((f) => [f, idsOf(pages[f])])]);
  for (const [f, check] of [[F01, proposalProblems], [F02, feedbackProblems]]) {
    const parts = partsOf(pages[f]), no = f.slice(0, 2);
    out.push(...[...pageProblems(pages[f], { siblings }), ...pairProblems(parts.markup, TITLES)].map((p) => `${no} ${p}`));
    const foreign = imagesIn(parts.css).filter((url) => url.startsWith('data:') && !known.has(sha256(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))));
    if (foreign.length) out.push(`${no} 현재 화면과 개선 화면의 캡처가 아닌 그림 ${foreign.length}장`);
    if (m.test && !parts.markup.includes(TEST_ANSWER)) out.push(`${no} 시험용 응답이라는 표시가 없음`);
    out.push(...check(m, parts));
  }
  return out;
}

// ---------- pf.mjs report ----------

/** A page without its pictures. The search for names reads text and cannot take a picture of several megabytes. */
const withoutPictures = (html) => imagesIn(partsOf(html).css).reduce((s, url) => s.replace(url, ''), html);

async function build(runDir, { stdout, stderr }) {
  assertInputUnchanged(readRun(runDir));
  requireApproval(runDir, 2);
  const m = readMaterial(runDir), wrong = [...checkRun(runDir), ...sourceProblems(m), ...openWording(runDir), ...missingSlides(runDir)];
  if (wrong.length) return tellProblems(wrong, stderr);
  const outputs = Object.values(FILES).map((f) => `out/${f}`), icons = Object.fromEntries(['proposal', 'persona'].map((n) => [n, hashPath(iconFile(n))]));
  const inputs = hashInputs(runDir, [...NEEDED, ...['copy.json', 'preflight.json', 'modify/supplements'].filter((f) => existsSync(join(runDir, f))), 'spec', 'shots/cur', 'shots/aft', 'out/mock.html', 'out/modify.html'], { icons, base: m.run.base, viewports: m.run.viewports });
  if (canSkip(runDir, 'reports', inputs).skip) { stdout.write('입력과 출력이 그대로라 보고서를 다시 만들지 않음\n'); return 0; }
  beginPhase(runDir, 'reports', inputs);

  const pages = { [F01]: proposals(m), [F02]: feedback(m) };
  let problems = reportProblems(runDir, pages);
  if (!problems.length) {
    problems = null; // until the names are checked
    try {
      for (const [f, html] of Object.entries(pages)) writeFileAtomic(join(runDir, 'out', f), withoutPictures(html));
      problems = exposures(runDir, outputs, { originals: true });
      if (!problems.length) for (const [f, html] of Object.entries(pages)) writeFileAtomic(join(runDir, 'out', f), html);
    } finally {
      if (problems?.length !== 0) for (const f of outputs) await rm(join(runDir, f), { force: true }); // a page with a name in it may not stay
    }
  }
  if (problems.length) return tellProblems(problems, stderr);
  finishPhase(runDir, 'reports', outputs);
  for (const [f, html] of Object.entries(pages)) stdout.write(`${join(runDir, 'out', f)}: ${(Buffer.byteLength(html) / 1048576).toFixed(1)}MB\n`);
  const absent = Object.entries(icons).filter(([, hash]) => !hash).map(([n]) => `${n}.svg`), hidden = m.items.filter((x) => x.approved && hiddenSides(x).length).map((x) => x.id);
  const lost = m.items.map((x) => lostBoxes(m, x)).filter(Boolean);
  if (lost.length) stdout.write(`${lost.join('\n')}. 박스 자리를 눈으로 확인\n`);
  if (absent.length) stdout.write(`탭 아이콘 파일이 없어 넣지 않음: ${absent.join(', ')}\n`);
  if (hidden.length) stdout.write(`한쪽 그림에만 박스가 있는 항목: ${hidden.join(', ')}. 박스 자리를 눈으로 확인\n`);
  return 0;
}

export const commands = {
  report: {
    usage: '[--run <실행 폴더>]',
    options: { run: { type: 'string' } },
    async run({ positionals, options, cwd, stdout, stderr }) {
      if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
      return build(resolveRun({ options, cwd }), { stdout, stderr });
    },
  },
};
