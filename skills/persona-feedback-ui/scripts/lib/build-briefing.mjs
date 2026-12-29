// build-briefing.mjs: out/presentational.html, the opinions and the improvements slide by slide in one file. pf.mjs
// briefing build makes it from briefing/, shots/briefing/, the records of the run and the two reports; the page itself is
// assets/viewer/briefing.html and .js. What the reports say is cut out of them, or made by their own functions.
//   briefingProblems(runDir, html)   what the page lacks or says in another way than the two reports of out/; verify-run
//                                    uses it. It reads the finished files and the slides, and counts the results again by itself. That
//                                    the pictures fit the slides of now and what a window says is seen to by briefing build
// The data of the page
//   title, testAnswer ('' or TEST_ANSWER), observations [{ id, text }], groups [{ name, screens: ['S01'] }]
//   screens   { S01: { title, wide, note } }   note: HTML of the observed and the limits, or ''
//   slides    [{ screen, state, caption, width, height, mobile, opinion, who, when, now, head, body, items, result, reasons,
//             cur, aft, route, windowNote }]   opinion: null or { id, text, object, age, unplaced }; cur and aft:
//             { shot, boxes: [[x, y, w, h]], why }, shot null and why said when there is no picture
//   shots     { name: { src, top, height } }
//   details   { items: { id: HTML }, opinions: { id: HTML } }   an item that was not made is in record and with its opinions
//   record    [{ title, html }]
//   pages     { mock, modify }, both with the shim
//   source    { file: sha256 } of the four files of out/
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { removeFile } from '../remove-tree.mjs';
import { itemsOf, readBriefing, resultOf, shotOf, shotsOf, slidesTold } from './briefing.mjs';
import { dataOf, viewerHash, viewerPage } from './build-mirror.mjs';
import { DOCUMENTS, FILES, TEST_ANSWER, noticeOf, objectOf, readMaterial, whyNoPicture, whyUnplaced } from './build-reports.mjs';
import { documentText } from './change-set.mjs';
import { requireApproval } from './checkpoint.mjs';
import { injectShim, stripShim } from './html-inject.mjs';
import { judged, slidesLeft, slidesWrong } from './look.mjs';
import { exposures } from './names.mjs';
import { dataUrl, groupsOf, partsOf, pieceOf, tellProblems } from './report-kit.mjs';
import { PfError, assertInputUnchanged, beginPhase, canSkip, finishPhase, hashInputs, hashPath, readJson, readRun, recordMetrics, resolveRun, sha256, writeFileAtomic } from './run-state.mjs';
import { validate } from './schema.mjs';
import { openWording } from './wording.mjs';

const OUT = 'out/presentational.html', INDEX = 'shots/briefing/index.json', PAGES = DOCUMENTS.filter((d) => ['modify', 'mock'].includes(d.id)), SOURCES = [...Object.values(FILES), ...PAGES.map((d) => d.file)];

// ---------- the two reports ----------

/** A report as its parts: `head`, what stands above the first heading, `names`, the headings by their ids, and the text below each heading by its id. */
function reportOf(runDir, file) {
  const { markup } = partsOf(readFileSync(join(runDir, 'out', file), 'utf8')), [body] = markup.slice(markup.indexOf('</h1>') + 5).split('<p class="note"><a href="#top">'), [above, ...rest] = body.split('<h2 id="');
  return { test: above.includes(TEST_ANSWER), head: above.replace(/<nav[^]*?<\/nav>|<div class="legend"[^]*?<\/div>/g, '').replace(`<p class="warn"><b>${TEST_ANSWER}</b></p>`, ''), // the page has the mark of a test, and no numbers in its pictures
    names: Object.fromEntries(rest.map((s) => [s.slice(0, s.indexOf('"')), textOf(s.slice(s.indexOf('>') + 1, s.indexOf('</h2>')))])),
    ...Object.fromEntries(rest.map((s) => [s.slice(0, s.indexOf('"')), s.slice(s.indexOf('</h2>') + 5)])) };
}
const reportsOf = (runDir) => [FILES.proposals, FILES.feedback].map((f) => reportOf(runDir, f));
/** A piece of a report without the pictures of a state and the links to it, which the slides have instead. */
const withoutState = (html) => html.replace(/<h4>화면 비교: [^]*?<\/h4>|<p class="note">(?:이 변경이 보이는 상태|화면 열기): [^]*?<\/p>|<table class="cmp">[^]*?<\/table>/g, '');
const cellsOf = (row) => [...row.matchAll(/<td[^>]*>([^]*?)<\/td>/g)].map((c) => c[1]);
const articleOf = (improve, id) => pieceOf(improve.items, `<article class="item" id="item-${id}">`, '</article>');
/** The row of an item that was not made, or ''. */
const openRowOf = (improve, id) => pieceOf(improve.open ?? '', `<tr id="item-${id}">`, '</tr>');
/** Why 01 says that an opinion became no item, or ''. */
const droppedOf = (improve, id) => cellsOf((improve.excluded ?? '').split('</tr>').find((row) => row.includes(`#syn-${id}"`)) ?? '')[1] ?? '';
/** What 02 says of an opinion: the cells of its row, and the note beside its words. */
function toldOf(feedback, id) {
  const [person, seen, object, text, , evidence] = cellsOf(pieceOf(feedback.all, `<tr id="syn-${id}">`, '</tr>')), own = `<li data-opinion="${id}">`, at = ['screens', 'wide', 'unplaced'].find((k) => feedback[k]?.includes(own));
  return { person, seen, object, text, evidence, note: /<span class="note">([^]*?)<\/span>/.exec(pieceOf(feedback[at], own, '</li>'))[1], heading: at === 'screens' ? '' : feedback[at].slice(0, feedback[at].indexOf(own)).split('<p class="note">').at(-1).split('</p>')[0] };
}
const PLACED = [['facts', 'list', 'items', 'open', 'excluded', 'document', 'limits'], ['observations', 'summary', 'screens', 'wide', 'unplaced', 'all', 'limits']];
/** The parts of the reports that belong to no slide: [{ title, html }]. A part that this file does not know is one of them. */
const recordOf = (improve, feedback) => [['두 문서의 표시', `${improve.head}${feedback.head}<p>${pieceOf(feedback.all, '<caption>', '</caption>').slice(9)}</p>`], ['핵심 사실', improve.facts], ['실제 사용자 관찰', feedback.observations], ['구현하지 않은 항목', improve.open], ['항목으로 만들지 않은 지적', improve.excluded],
  ['문서 전체에 적용한 변경', improve.document], ['개선제안의 한계', improve.limits], ['페르소나 피드백의 한계', feedback.limits],
  ...[improve, feedback].flatMap((report, i) => Object.entries(report.names).filter(([id]) => !PLACED[i].includes(id)).map(([id, title]) => [title, report[id]]))].filter(([, html]) => html).map(([title, html]) => ({ title, html }));

/** The address of a screen that a window can open: the fragment, when there is nothing else. static-server.mjs puts folders before the address of a single-mockup file, whose other pages have no fragment of their own. */
const placeIn = (route) => route.replace(/^\/(?:_pf\/)*/, '');
const routeOf = (route) => (placeIn(route).startsWith('#') ? placeIn(route) : '');

/** Why the open items of a slide are open. Only where there are several does each line name its item. */
const reasonsOf = (open) => open.map(({ name, why }) => (open.length > 1 ? `${name}: ${why}` : why));

// ---------- the page ----------

/** HTML of a report for this page: links would lead to another file, and ids would be there twice. */
const plain = (html) => html.replace(/<\/?a\b[^>]*>/g, '').replace(/ (?:id|scope|style|data-[\w-]+)="[^"]*"/g, '');
function detailsOf({ items, opinions }, improve, feedback) {
  const left = (o) => items.filter((x) => x.opinions.includes(o.id)).map((x) => [x.id, cellsOf(openRowOf(improve, x.id))]).filter(([, cells]) => cells.length).map(([id, cells]) => `<li>${id} ${cells[1]}. ${cells[4]}</li>`).join('');
  const dropped = (o) => droppedOf(improve, o.id);
  const opinion = (o) => { const { person, seen, evidence, note } = toldOf(feedback, o.id); return `<div class="person">${person}</div><p>${note}</p><p class="note">본 화면: ${seen.replaceAll('<br>', ', ')}</p><p class="note">${evidence}</p>${left(o) && `<h4>구현하지 않은 항목</h4><ul>${left(o)}</ul>`}${dropped(o) && `<h4>항목으로 만들지 않은 이유</h4><p>${dropped(o)}</p>`}`; };
  return { items: Object.fromEntries(items.filter((x) => x.approved).map((x) => [x.id, plain(withoutState(articleOf(improve, x.id))).replace(/^<article[^>]*>/, '')])), opinions: Object.fromEntries(opinions.map((o) => [o.id, plain(opinion(o))])) };
}
/** What the window says above the screen of a slide, or ''. */
function windowNoteOf({ routing, srcdocParity }, { route }, place) {
  if (routing === 'history-path') return noticeOf({ file: 'mock.html, modify.html' });
  if (srcdocParity.mismatchedStates.includes(place)) return '이 화면은 이 창에서 원래와 다르게 보일 수 있습니다.';
  return placeIn(route) && !routeOf(route) ? '첫 화면부터 열립니다. 보던 화면까지 눌러서 옮기십시오.' : '';
}
/** One box around several. */
function around(boxes) {
  const from = [0, 1].map((i) => Math.min(...boxes.map((b) => b[i]))), to = [0, 1].map((i) => Math.max(...boxes.map((b) => b[i] + b[i + 2])));
  return [...from, to[0] - from[0], to[1] - from[1]].map((n) => Math.round(n * 10) / 10);
}
function slideOf(m, data, shots, s) {
  const screen = m.screens.find((x) => x.id === s.screen), state = screen.states.find((x) => x.key === s.state), o = m.opinions.find((x) => x.id === s.opinion), items = itemsOf(data, s), { w: width, h: height, mobile } = shotOf(data, s, 'cur').viewport;
  const side = (name) => { const shot = shotOf(data, s, name); return shot ? { shot: shot.name, boxes: s[name].map((group) => around(group.map((q) => shots.get(shot.name).boxes[q]))), why: '' } : { shot: null, boxes: [], why: whyNoPicture(state) }; };
  return { screen: s.screen, state: s.state, caption: state.caption, width, height, mobile,
    opinion: o ? { id: o.id, text: o.text, object: objectOf(o), age: m.panel.personas.find((p) => p.id === o.personaId).facts.age, unplaced: whyUnplaced(o) ? [whyUnplaced(o), m.plain(o.verdictReason ?? '', o.screen)].filter(Boolean).join('. ') : '' } : null,
    who: s.who, when: s.when, now: s.now, head: s.head, body: s.body, items, result: resultOf(data, s), reasons: reasonsOf(m.items.filter((x) => items.includes(x.id) && x.status.status === 'unresolved').map((x) => ({ name: x.name, why: m.plain(x.status.reason, x.screen) }))),
    cur: side('cur'), aft: side('aft'), route: routeOf(screen.route), windowNote: windowNoteOf(m.preflight, screen, `${s.screen}:${s.state}`) };
}
function briefingPage(runDir, data, shots) {
  const m = readMaterial(runDir), [improve, feedback] = reportsOf(runDir), { run } = m, text = (f) => documentText(readFileSync(join(runDir, 'out', f)));
  const noteOf = (id) => plain(pieceOf(screenBlock(feedback, id), '<div class="warn">', '</div>')).replace('<div class="warn">', '');
  return viewerPage('briefing', {
    title: run.title, testAnswer: m.test ? TEST_ANSWER : '', observations: m.observations.map(({ id, text: said }) => ({ id, text: said })), groups: groupsOf(m.plan).map((g) => ({ name: g.name, screens: g.screens.map((s) => s.id) })),
    screens: Object.fromEntries(m.screens.map((s) => [s.id, { title: s.title, wide: s.scope === 'wide', note: noteOf(s.id) }])), slides: data.slides.map((s) => slideOf(m, data, shots, s)),
    shots: Object.fromEntries([...shots].map(([name, { file, top, height }]) => [name, { src: dataUrl(readFileSync(join(runDir, file))), top, height }])), details: detailsOf(m, improve, feedback), record: recordOf(improve, feedback).map((r) => ({ ...r, html: plain(r.html) })),
    pages: Object.fromEntries(PAGES.map((d) => [d.id, injectShim(text(d.file), { file: basename(run.input.path) })])), source: Object.fromEntries(SOURCES.map((f) => [f, hashPath(join(runDir, 'out', f))])),
  });
}

// ---------- the comparison with the reports ----------

const SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"' };
const textOf = (html) => html.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot);/g, (_, name) => SIGNS[name]);
const tight = (s) => s.replace(/\s+/g, '');
const linesOf = (html) => html.split(/<\/?(?:p|li|ul|ol|td|th|tr|table|thead|tbody|caption|h\d|div|section|article|br)\b[^>]*>/).map((s) => textOf(s).trim()).filter(Boolean);
const same = (a, b) => tight(textOf(a)) === tight(textOf(b ?? ''));
const screenBlock = (feedback, id) => pieceOf(feedback.screens, `<h3 id="ps-${id}">`, '<h3 id="ps-');
// What 01 and 02 say where no line is looked for: the names of columns and numbers, the line under the name of a screen
// (see `screens`), the opinions beside the pictures and the link to a picture (see `opinions`), and that no item was made.
const SEEN_ELSEWHERE = /<th [^]*?<\/th>|(?<=<h3 id="ps-[^<]*<\/h3>)<p>[^]*?<\/p>|<ol class="ops">[^]*?<\/ol>|<td><a href="#st-[^]*?<\/td>|<p>승인한 항목이 없음<\/p>/g;

/** What the two reports say, read from their pages: { screens, states, opinions, items }. */
function saidIn(improve, feedback) {
  const screens = [...feedback.screens.matchAll(/<h3 id="ps-(S\d+)">([^]*?)<\/h3>(<p>[^]*?<\/p>)/g)].map(([, id, title, line]) => ({ id, title: textOf(title).slice(id.length + 1), wide: line.includes('화면 전반의 예시</span>'), route: routeOf(textOf(/경로 ([^]*?)\. 개선 항목: /.exec(line)?.[1] ?? '')), note: pieceOf(screenBlock(feedback, id), '<div class="warn">', '</div>') }));
  const states = [...feedback.screens.matchAll(/<section data-state="(S\d+):([^"]*)"><h4[^>]*>([^]*?)<\/h4>([^]*?)<\/section>/g)].map(([, screen, key, caption, html]) => ({ screen, key: textOf(key), caption: textOf(caption), why: textOf(/data-reason="aft">([^]*?)<\/p>/.exec(html)?.[1] ?? '') }));
  const opinions = [...feedback.all.matchAll(/<tr id="syn-(O\d+)">([^]*?)<\/tr>/g)].map(([, id, row]) => {
    const told = toldOf(feedback, id), object = textOf(told.object), age = Number(/<li>연령 (\d+)세/.exec(told.person)[1]), [, screen, key] = /href="#st-(S\d+)-([^"]*)"/.exec(row), [, occupation] = /^<b>([^]*?)<\/b>/.exec(told.person);
    const [good, rest] = ((s) => (/^\. 지적 없음(?=\. |$)/.test(s) ? [true, s.slice(7)] : [false, s]))(textOf(told.note).slice(`${age}세, ${textOf(occupation)}. 대상: ${object}`.length));
    return { id, object, age, good, screen, key: textOf(key), text: textOf(told.text), unplaced: told.heading && textOf(told.heading) + rest, lines: [told.person, told.seen, told.object, told.evidence, told.note].flatMap(linesOf) };
  });
  const items = [...improve.list.matchAll(/<tr><td>([^]*?)<\/tr>/g)].map(([row]) => {
    const [id, name, , state, linked] = cellsOf(row).map((c, i) => (i === 4 ? c : textOf(c))), html = articleOf(improve, id) || openRowOf(improve, id), [, screen, key] = /<p data-shown="(S\d+):([^"]*)">/.exec(html) ?? [];
    return { id, name, state, html, made: html.startsWith('<article'), opinions: [...linked.matchAll(/#syn-(O\d+)/g)].map((x) => x[1]), shown: states.find((s) => s.screen === screen && s.key === textOf(key)), why: textOf([...html.matchAll(/<(?:li|td)>미해소\. ([^<]*)/g)].at(-1)?.[1] ?? '') };
  });
  return { screens, states, opinions, items };
}
/** The result of a slide, counted from the words of the reports. */
function resultIn(own, opinion) {
  if (!opinion && !own.length) return null;
  if (opinion?.good) return 'kept';
  if (!own.some((x) => x.state.startsWith('구현'))) return own.some((x) => x.state === '미해소') ? 'open' : 'left';
  return own.every((x) => x.state === '구현') ? 'fixed' : 'partly';
}

function fromOut(runDir) {
  const file = join(runDir, OUT);
  if (!existsSync(file)) throw new PfError(`브리핑이 없음: ${OUT}. briefing build 를 먼저 실행`, 2);
  return readFileSync(file, 'utf8');
}
export function briefingProblems(runDir, html = fromOut(runDir)) {
  const data = dataOf(html), reports = reportsOf(runDir), [improve, feedback] = reports, { screens, states, opinions, items } = saidIn(improve, feedback), run = readRun(runDir), { shots: taken } = readJson(join(runDir, INDEX)), out = [];
  const { slides, details, record } = data, need = (ok, problem) => { if (!ok) out.push(problem); }, nameOf = (s) => `${slides.indexOf(s) + 1}번째 장(${s.screen} ${s.caption})`, listed = (list) => JSON.stringify(list);
  if (!states.length || !opinions.length || !items.length) return ['두 보고서에서 상태, 의견, 항목을 읽지 못함. report 를 다시 실행'];
  const lost = [...['observations', 'groups', 'screens', 'slides', 'shots', 'record', 'pages', 'source'].filter((k) => !data[k]), ...['items', 'opinions'].filter((k) => !details?.[k]).map((k) => `details.${k}`)];
  if (lost.length) return [`브리핑에 빠진 자료: ${lost.join(', ')}. briefing build 를 다시 실행`];

  // one file that holds the pages of now and calls no other
  for (const f of SOURCES) need(data.source[f] === hashPath(join(runDir, 'out', f)), `out/${f} 이 브리핑을 만든 뒤 바뀜. briefing build 를 다시 실행`);
  for (const d of PAGES) need(sha256(stripShim(data.pages[d.id] ?? '')) === hashPath(join(runDir, 'out', d.file)), `브리핑에 든 ${d.name} 문서가 out/${d.file} 과 다름`);
  const written = [...Object.values(details.items), ...Object.values(details.opinions), ...Object.values(data.screens).map((s) => s.note), ...record.map((r) => r.html)].join('\n');
  const calls = [...html.replace(pieceOf(html, '<script type="application/json" id="data">', '</script>'), '').matchAll(/(?:src|href)=["'](?!data:|#)[^"']*|["'][^"'\s]+\.html\b|url\((?!["']?(?:data:|#))[^)]*/g), ...written.matchAll(/<[^>]* (?:src|href|style)=[^>]*/g)];
  for (const call of new Set(calls.map(([c]) => c.slice(0, 80)))) out.push(`다른 파일을 부름: ${call}`);

  // the run and its screens
  need(data.title === run.title, `문서의 이름이 다름: ${data.title}`);
  need(data.testAnswer === (improve.test ? TEST_ANSWER : ''), '시험용 응답 표시가 보고서와 다름');
  const observed = [...(feedback.observations ?? '').matchAll(/<p id="obs-(U\d+)"><b>U\d+<\/b> ([^]*?)(?: <span class="note">[^]*?<\/span>)?<\/p>/g)].map(([, id, text]) => ({ id, text: textOf(text) }));
  need(listed(data.observations) === listed(observed), `실제 사용자 관찰이 보고서와 다름: ${observed.map((o) => o.id).join(', ')}`);
  const groups = [];
  for (const [, id, name] of feedback.screens.matchAll(/<h3(?: id="ps-(S\d+)")?>([^]*?)<\/h3>/g)) if (id) groups.at(-1).screens.push(id); else groups.push({ name: textOf(name), screens: [] });
  need(listed(data.groups) === listed(groups), `화면의 묶음이 보고서와 다름. 보고서: ${groups.map((g) => `${g.name}(${g.screens.join(', ')})`).join(', ')}`);
  for (const s of screens) {
    const { title, wide, note } = data.screens[s.id] ?? {};
    need(title === s.title, `화면 ${s.id}: 이름이 보고서와 다름`);
    need(wide === s.wide, `화면 ${s.id}: 화면 전반의 예시라는 표시가 보고서와 다름`);
    need(same(s.note, note), `화면 ${s.id}: 관찰과 확인 한계의 글이 보고서와 다름`);
  }

  // the slides
  const pictures = new Set(taken.filter((t) => { const p = data.shots[t.name]; return p && p.top === t.top && p.height === t.height && sha256(Buffer.from(p.src.slice(p.src.indexOf(',') + 1), 'base64')) === t.sha256; }).map((t) => t.name));
  const drawn = (s, side) => pictures.has(s[side].shot) && `${s[side].shot}:`.startsWith(`${side}-${s.screen}-${s.state}:`);
  for (const s of slides) {
    const state = states.find((x) => x.screen === s.screen && x.key === s.state), view = run.viewports.find((v) => v.id === taken.find((t) => t.name === s.cur.shot)?.viewport), own = items.filter((x) => s.items.includes(x.id)), at = nameOf(s);
    if (!state) { out.push(`${at}: 보고서에 없는 상태`); continue; }
    need(s.caption === state.caption, `${`${slides.indexOf(s) + 1}번째 장(${s.screen} ${state.caption})`}: 상태의 이름이 보고서와 다름`);
    need(drawn(s, 'cur'), `${at}: 지금 화면의 그림이 없거나 찍은 것과 다름`);
    need(state.why ? s.aft.shot === null : drawn(s, 'aft'), `${at}: 개선안 화면의 그림이 없거나 찍은 것과 다름`);
    need(s.aft.why === state.why, `${at}: 개선 화면이 없는 까닭이 보고서와 다름`);
    need(!view || (s.width === view.w && s.height === view.h && s.mobile === view.mobile), `${at}: 화면의 크기가 찍은 것과 다름`);
    need(s.route === screens.find((x) => x.id === s.screen).route, `${at}: 창이 여는 화면이 보고서의 경로와 다름`);
    const result = resultIn(own, opinions.find((o) => o.id === s.opinion?.id));
    need(s.result === result, `${at}: 결과 표시가 ${s.result} 임. 보고서로는 ${result}`);
    need(listed(s.reasons) === listed(reasonsOf(own.filter((x) => x.state === '미해소'))), `${at}: 미해소의 까닭이 보고서와 다름`);
  }
  for (const s of states) need(slides.some((x) => x.screen === s.screen && x.state === s.key), `${s.screen} ${s.caption}: 장이 없음`);
  const linkedTo = (id) => items.filter((x) => id && x.opinions.includes(id)).map((x) => x.id);
  const placed = (s, cur, aft) => [s.state, [...new Set([...linkedTo(s.opinion?.id ?? s.opinion), ...s.items])].sort(), s.who, s.when, s.now, s.head, s.body, cur.length, s.aft.shot === null ? 0 : aft.length];
  for (const { id } of screens) {
    const wrote = readJson(join(runDir, `briefing/${id}.json`)).slides, own = slides.filter((s) => s.screen === id);
    need(wrote.length === own.length, `화면 ${id}: 장이 ${own.length}개임. briefing/${id}.json 에는 ${wrote.length}개`);
    for (const [i, s] of own.entries()) need(!wrote[i] || listed(placed(s, s.cur.boxes, s.aft.boxes)) === listed(placed({ ...wrote[i], aft: s.aft }, wrote[i].cur, wrote[i].aft)), `${nameOf(s)}: 글이나 항목, 상자의 수가 briefing/${id}.json 의 ${i + 1}번째 장과 다름`);
  }
  for (const { screen, key } of readJson(join(runDir, 'after-plan.json')).states.filter((s) => s.origin === 'existing' && s.aftSteps.length)) {
    const { why, caption } = states.find((s) => s.screen === screen && s.key === key);
    need(why || slides.some((s) => s.screen === screen && s.state === key && `${s.aft.shot}:`.startsWith(`aft-${screen}-${key}:review:`)), `${screen} ${caption}: 개선 화면만의 동작 뒤의 그림을 보이는 장이 없음`);
  }

  // opinions and items
  for (const o of opinions) {
    const own = slides.filter((s) => s.opinion?.id === o.id), [s] = own, say = (ok, why) => need(ok, `의견 ${o.id}: ${why}`), told = tight(linesOf(details.opinions[o.id] ?? '').join('\n'));
    if (own.length !== 1) { out.push(`의견 ${o.id}: 장이 ${own.length}개임. 하나여야 함`); continue; }
    say(s.opinion.text === o.text, '의견의 말이 보고서와 다름');
    say(s.opinion.age === o.age, '나이가 보고서와 다름');
    say(s.opinion.object === o.object, '대상이 보고서와 다름');
    say(s.opinion.unplaced === o.unplaced, '자리를 정하지 못한 까닭이 보고서와 다름');
    say(s.screen === o.screen && s.state === o.key, '화면이나 상태가 보고서와 다름');
    for (const line of [...o.lines, ...items.filter((x) => !x.made && x.opinions.includes(o.id)).flatMap((x) => linesOf(cellsOf(x.html)[4])), ...linesOf(droppedOf(improve, o.id))]) say(told.includes(tight(line)), `자세히에 없는 글: ${line.slice(0, 80)}`);
  }
  const notMade = tight(textOf(record.find((r) => r.title === '구현하지 않은 항목')?.html ?? ''));
  for (const x of items) {
    const own = slides.filter((s) => s.items.includes(x.id)), say = (ok, why) => need(ok, `항목 ${x.id}: ${why}`);
    for (const id of x.opinions) say(own.some((s) => s.opinion?.id === id), `의견 ${id} 의 장에 이어지지 않음`);
    if (!x.made) { say(notMade.includes(tight(textOf(x.html))), '검토 기록에 없음'); continue; }
    say(x.shown && own.some((s) => s.screen === x.shown.screen && s.state === x.shown.key), x.shown ? `개선제안이 그림을 보이는 상태(${x.shown.screen} ${x.shown.caption})의 장에 없음. briefing/${x.shown.screen}.json 에서 state 가 ${x.shown.key} 인 장의 items 에 적음` : '개선제안이 어느 상태의 그림을 보이는지 읽지 못함. report 를 다시 실행');
    say(same(withoutState(x.html), details.items[x.id]), '자세히의 글이 보고서와 다름');
  }

  // everything else that the reports say
  for (const { title, html: said } of recordOf(improve, feedback)) need(record.some((r) => r.title === title && same(said, r.html)), `검토 기록의 ${title}: 글이 보고서와 다름`);
  const have = tight([...linesOf(written), ...groups.map((g) => g.name), ...screens.map((s) => `${s.id} ${data.screens[s.id]?.title}`), ...slides.flatMap((s) => [s.caption, s.opinion?.text ?? '', s.opinion?.unplaced ?? ''])].join('\n'));
  for (const [i, { test, names, head, list, summary, ...sections }] of reports.entries())
    for (const line of new Set(linesOf(withoutState([head, ...Object.values(sections)].join('')).replace(SEEN_ELSEWHERE, '')))) need(have.includes(tight(line)), `0${i + 1} 의 글이 없음: ${line.slice(0, 120)}`);
  return out;
}

// ---------- pf.mjs briefing build ----------

const FILES_READ = ['briefing', 'shots/briefing', 'spec', 'screen-plan.json', 'after-plan.json', 'opinions.json', 'panel.json', 'items.json', 'recheck.json', 'status.json', 'approval-1.json', 'approval-2.json', 'preflight.json', ...SOURCES.map((f) => `out/${f}`)];

/** Pictures that were not taken for the slides of now, or changed since. `taken` maps their names onto the record. */
function pictureProblems(runDir, wanted, taken) {
  const old = wanted.filter((s) => taken.get(s.name)?.input !== s.input).map((s) => s.name);
  if (old.length) return [`찍지 않았거나 낡은 그림: ${old.join(', ')}. briefing shoot 를 다시 실행`];
  return wanted.map((s) => taken.get(s.name)).filter((t) => hashPath(join(runDir, t.file)) !== t.sha256).map((t) => `그림이 없거나 찍은 뒤 바뀜: ${t.file}. briefing shoot 를 다시 실행`);
}

/** What to do when the page just made says other things than the reports. No slide can mend that. */
const MISREAD = '보고서와 다르거나 보고서에서 읽지 못한 글은 장을 고쳐서 풀리지 않음. report 와 mirror 를 다시 실행하고 briefing build 를 다시 실행해도 같으면 이 스킬의 결함이니 그 글을 사용자에게 그대로 알림';

/** Stops while a slide says something else than its pictures, or nobody has said whether it fits. Without pictures nobody could: `wording extract --no-look` noted that. */
function assertJudged(runDir, data, taken) {
  const { screens, stale } = judged(runDir, slidesTold(data, taken)), skipped = data.run.phases['after-wording'].metrics?.slidesSkipped;
  const left = stale || [slidesWrong(runDir, screens), skipped ? '' : slidesLeft(runDir, screens)].filter(Boolean).join('\n');
  if (left) throw new PfError(`${left}\n장의 글을 고쳤으면 wording extract 로 다시 합의하고 report, mirror 뒤에 briefing build 를 실행. 고치지 않았으면 briefing build 만 다시 실행`);
}

function assemble(runDir, { stdout, stderr }) {
  const open = openWording(runDir);
  if (open.length) return tellProblems(open, stderr);
  const data = readBriefing(runDir), wanted = shotsOf(data), index = data.of(INDEX);
  if (!index) throw new PfError(`찍은 그림의 기록이 없음: ${INDEX}. briefing shoot 를 먼저 실행`, 2);
  const wrong = validate('briefing-shots', index).map((p) => `${INDEX} ${p}`), taken = new Map(index.shots.map((t) => [t.name, t])), stale = wrong.length ? wrong : pictureProblems(runDir, wanted, taken);
  if (stale.length) return tellProblems(stale, stderr);
  assertJudged(runDir, data, taken);
  const { run } = data, inputs = hashInputs(runDir, FILES_READ, { viewports: run.viewports, imageFormat: data.format, viewer: viewerHash('briefing'), shots: wanted.map((s) => s.input) });
  if (canSkip(runDir, 'briefing', inputs).skip) { stdout.write('입력과 출력이 그대로라 브리핑을 다시 만들지 않음\n'); return 0; }
  beginPhase(runDir, 'briefing', inputs);
  const html = briefingPage(runDir, data, new Map(wanted.map((s) => [s.name, taken.get(s.name)]))), problems = briefingProblems(runDir, html);
  if (problems.length) {
    const code = tellProblems(problems, stderr);
    if (problems.some((p) => /보고서(?:와 다름|로는|의 경로와)|0[12] 의 글이 없음|읽지 못함|자세히에 없는 글/.test(p))) stderr.write(`${MISREAD}\n`);
    return code;
  }
  writeFileAtomic(join(runDir, OUT), html);
  const exposed = exposures(runDir, [OUT], { originals: true });
  if (exposed.length) return tellProblems(exposed, stderr);
  finishPhase(runDir, 'briefing', [OUT]);
  const { slides } = data, count = { screens: data.screens.length, states: new Set(slides.map((s) => `${s.screen}:${s.state}`)).size, slides: slides.length, opinions: data.opinions.length, items: data.items.length };
  recordMetrics(runDir, 'briefing', count);
  stdout.write(`${join(runDir, OUT)}: ${(Buffer.byteLength(html) / 1048576).toFixed(1)}MB\n화면 ${count.screens}개, 상태 ${count.states}개, 장 ${count.slides}개, 의견 ${count.opinions}건, 항목 ${count.items}건을 보고서와 견줌\n`);
  return 0;
}
function build(runDir, io) {
  assertInputUnchanged(readRun(runDir));
  requireApproval(runDir, 2);
  let code = 1;
  try { code = assemble(runDir, io); } finally { if (code) removeFile(join(runDir, OUT)); } // a page with a name in it, or of older slides, may not stay
  return code;
}

export const commands = {
  'briefing build': {
    usage: '[--run <실행 폴더>]',
    options: { run: { type: 'string' } },
    async run({ positionals, options, cwd, stdout, stderr }) {
      if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
      return build(resolveRun({ options, cwd }), { stdout, stderr });
    },
  },
};
