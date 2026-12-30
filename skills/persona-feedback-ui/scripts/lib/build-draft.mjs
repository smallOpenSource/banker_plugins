// build-draft.mjs: checkpoint-2/draft.html, what the user looks at before answering checkpoint 2.
//   pf.mjs draft build   copies the pictures to checkpoint-2/img/, writes draft.html and manifest.json, ends `proposal`
//   pf.mjs draft open    opens it in the default browser and records whether that worked
//   draftProblems(runDir, html)   the checks of the page; verify-run uses them too
// Everything comes from the JSON files and the pictures of previews.json. The folder can be moved as a whole.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises'; // rmSync ends Node 24 on Windows without a message when the path is not ASCII
import { basename, join, win32 } from 'node:path';
import { changedHere, leftOutLine, partialHere } from './changed-values.mjs';
import { otherChange, otherLine } from './other-change.mjs';
import { PREVIEWS, lookAt, toLook } from './look.mjs';
import { exposures } from './names.mjs';
import { badge, captionOf, compare, esc, frame, groupsOf, imagesIn, legendOf, list, newPage, opinionLine, pageProblems, pairProblems, partsOf, pieceOf, pngSize, row, table, tellProblems, textsIn, wordingTable } from './report-kit.mjs';
import { APART, PARTIAL, exampleAnswer, presentedHash, requireApproval, unsettled } from './checkpoint.mjs';
import { COUNTED, HELD, NOT_COUNTED, picksOf, recommendedOf, targetsOf } from './picks.mjs';
import { PfError, assertInputUnchanged, beginPhase, finishPhase, goOn, hashInputs, hashPath, readJson, readRun, resolveRun, sha256, toCheckpointTwo, writeFileAtomic, writeJson } from './run-state.mjs';
import { DOC_ITEM, NO_PREVIEW, checkRun, loadRun } from './schema.mjs';

const NOTICE = '시안은 승인용 미리보기이며 최종 화면은 승인 뒤 새로 캡처';
const COMBINED = '시안: 권고대로 승인했을 때의 모습';
const TITLES = [['현재 화면'], ['시안', COMBINED]];
const FIXED = ['시안 없음(대안)', '시안 없음', '현재 화면', '화면 변화 없음']; // what preview build writes when an option has no reason of its own
const OMITTED = { limit: '상한', 'not-replayed': '재생하지 못함' };
const NEEDED = ['screen-plan.json', 'items.json', 'decisions-2.json', 'copy.json', 'previews.json', 'opinions.json'];

/** The documents of the page and the questions it asks them. */
function readMaterial(runDir) {
  const docs = loadRun(runDir), of = (f) => docs.get(f)?.value, absent = NEEDED.filter((f) => !of(f));
  if (absent.length) throw new PfError(`제시본에 필요한 파일이 없음: ${absent.join(', ')}`, 2);
  const items = of('items.json').items, { decisions } = of('decisions-2.json'), previews = of('previews.json');
  if (!previews.combination) throw new PfError('권고 조합을 점검하지 않음. preview combine --set recommended 를 먼저 실행');
  const targets = targetsOf(decisions);
  const entryOf = (id, option) => previews.entries.find((e) => e.kind !== 'combined' && e.items[0] === id && e.option === option);
  const recommended = (id) => entryOf(id, targets.get(id).decision.pick);
  return { run: readRun(runDir), plan: of('screen-plan.json'), docOf: of, items, decisions, previews, targets, entryOf, recommended, changed: changedHere(runDir, docs), partial: partialHere(runDir, docs), apart: otherChange(docs), copy: of('copy.json').entries,
    opinions: new Map(of('opinions.json').opinions.map((o) => [o.id, o])), observations: new Map(of('opinions.json').userObservations.map((o) => [o.id, o])),
    // a visual item that is to be changed and has no picture of it
    missing: items.filter((x) => x.display.final === 'visual' && targets.get(x.id).defaultAction !== 'none' && (recommended(x.id)?.status ?? 'missing') === 'missing') };
}
const missingReason = (m, id) => NO_PREVIEW[m.recommended(id)?.missingReason] ?? '사유 없음';
const actionOf = (t) => ({ implement: '권고: 구현', none: '권고: 현재 화면 유지', hold: `권고: 보류(${HELD[t.holdReason]})` })[t.defaultAction];
const openWords = (d) => `${esc(d.openQuestion.question)}${list(d.openQuestion.choices.map((c) => `${esc(c.text)}: ${c.leadsTo === 'hold' ? '보류' : `안 ${esc(c.leadsTo)}`}`), 'ol')}`;

// ---------- the parts ----------

const pickNumber = (m, x) => { const at = recommendedOf(m).findIndex((y) => y.id === x.id) + 1; return at ? badge(`권고 ${at}번`, 'new') : ''; };
/** The numbered recommendations, as the question of the checkpoint lists them, and what is not among them. */
function picksPart(m) {
  const { chosen, rest, example } = picksOf(m), lines = (part) => part.map((x) => `<a href="#item-${x.id}">${x.id}</a> ${esc(x.text)}`);
  return `<div class="lead" data-picks><b>권고(구현) ${chosen.length}건</b>${chosen.length ? `<p class="note">${COUNTED}. 그림 위의 번호는 항목 번호의 뒷자리라 이 번호와 다름${example && `<br>번호로 고르는 예: ${example}`}</p>${list(lines(chosen), 'ol')}` : ''}${rest.length ? `<b>권고에 들지 않음 ${rest.length}건</b><p class="note">${NOT_COUNTED}</p>${list(lines(rest))}` : ''}</div>`;
}

/** What the user has to know first: [title, why there is a list, lines]. The missing previews come before all others. */
function warningsOf(m) {
  const c = m.previews.combination, link = (id) => `<a href="#item-${id}">${id}</a>`;
  return [
    ['시안 없음', '권고대로 승인해도 구현하지 않음. 항목 번호를 말하면 시안 없이 구현', m.missing.map((x) => `${link(x.id)} ${esc(x.title)}: ${missingReason(m, x.id)}`)],
    [PARTIAL, '권고대로 승인해도 아래 글자는 개선본에 없음', m.partial.map((p) => `${link(p.item)} ${esc(m.items.find((x) => x.id === p.item).title)}: ${esc(leftOutLine(p.words))}`)],
    [APART, '어느 쪽이 그려졌는지 시안에서 확인한 뒤 답함', m.apart.map((x) => `${esc(x.id)} 안 ${esc(x.option)}(${x.items.map(link).join(', ')}): ${esc(otherLine(x))}`)],
    ['남은 충돌', '함께 적용하면 어긋난 곳이 남음', m.previews.conflicts.filter((x) => x.resolution === 'remaining').map((x) => `${x.items.map((id) => (id === DOC_ITEM ? '문서' : link(id))).join(', ')}: ${esc(x.why)}`)],
    ['조합 미점검', '모두 함께 적용한 모습을 확인하지 못한 곳', [...c.statesSkipped.map((s) => `상태 ${s.screen}:${esc(s.state)}`), ...c.probesSkipped.map((p) => `확인 조작 ${esc(p.id)}(${esc(p.reason)})`)]],
    ['모음 시안 없음', '함께 적용한 그림이 없어 항목별 시안만 보임', c.combinedOmitted.map((s) => `${s.screen}:${esc(s.state)}(${OMITTED[s.reason]})`)],
    ['확신 미달', '기본 권고는 보류. 질문에 답하면 정해짐', m.decisions.filter((d) => d.belowThreshold).map((d) => `${esc(d.id)}(${d.targets.map((t) => link(t.item)).join(', ')}) ${openWords(d)}`)],
    ['되돌리기 어려운 변경', '', m.items.filter((x) => x.irreversible).map((x) => `${link(x.id)} ${esc(x.title)}`)],
  ].filter(([, , lines], i) => !i || lines.length);
}

/** The line of an item whose pictures show another state than its own, or ''. */
const otherState = (m, x, e) => (`${e.screen}:${e.state}` === `${x.screen}:${x.state}` ? '' : `<p class="note">이 변경이 보이는 상태: ${esc(captionOf(m.plan, e.screen, e.state))}</p>`);
const NO_PLACE = '이 그림에는 이 항목의 자리가 보이지 않음';

/** One entry of previews.json as two pictures. `only` keeps the boxes of one item. `about` follows the state in the alternative text. */
function pair(m, page, e, { title = '시안', only = null, about = '' }) {
  const dpr = m.previews.settings.dpr, clip = (!e.probe && m.plan.screens.find((s) => s.id === e.screen).states.find((s) => s.key === e.state).clip) || { x: 0, y: 0 };
  // the current page after a probe is not measured, so its words are taken to be where the preview has them
  const words = (side) => { const doc = m.docOf(side === 'current' && !e.probe ? 'elements.json' : e.elements?.file); return doc ? textsIn(doc, e, { x: Math.floor(clip.x), y: Math.floor(clip.y) + (e.yCss ?? 0) }) : []; };
  const of = (side, file) => {
    const shown = page.files.get(file.file), boxes = e.boxes.filter((b) => b.side === side && (!only || b.item === only));
    return { w: shown.w / dpr, h: shown.h / dpr, tiles: [{ cls: page.imageClass(file.file, () => encodeURI(`img/${shown.name}`)), y: 0, h: shown.h / dpr }], boxes, texts: words(side) };
  };
  const item = (n) => m.items.find((x) => x.id === e.boxes.find((b) => b.n === n)?.item);
  return compare(page, { about: `${captionOf(m.plan, e.screen, e.state)}${about}${e.probe ? `, 확인 조작 ${e.probe} 뒤` : ''}`, zoom: !!only, label: (n) => item(n)?.title ?? '', absent: (n, side) => (side === 'cur' ? '현재 화면에 이 요소가 보이지 않음' : '시안에 이 요소가 보이지 않음'),
    sides: [{ title: '현재 화면', picture: of('current', e.current) }, { title, picture: of('preview', e.preview) }] });
}

/** The pictures of the recommended option of an item, or the reason why there are none. */
function shownFor(m, page, x, about) {
  if (x.display.final !== 'visual') return '';
  const e = m.recommended(x.id), linked = e?.linkedPreviewId && m.previews.entries.find((y) => y.id === e.linkedPreviewId);
  if (m.targets.get(x.id).defaultAction === 'none') return '<p class="note">권고안이 현재 화면 유지라 시안을 만들지 않음</p>';
  if (e?.status === 'no-visible-change') return `<p class="note">화면 변화 없음. 정지 화면에 보이지 않는 변경이라 시안 대신 글로 설명</p>${table(['바꾸기 전 동작', '바꾼 뒤 동작'], [row([list(x.problem.map(esc)), list(x.fix.map(esc))])])}`;
  if (linked) return `<p class="note">개별 시안 없음. ${linked.boxes.some((b) => b.item === x.id) ? '권고 항목을 모두 적용한 그림에서 이 항목의 자리를 표시' : `권고 항목을 모두 적용한 그림. ${NO_PLACE}`}</p>${pair(m, page, linked, { title: COMBINED, only: x.id, about })}`;
  if (!e || e.status === 'missing') return `<p class="warn">시안 없음: ${missingReason(m, x.id)}</p>`;
  const together = e.withDependencies.length ? `<p class="note">함께 적용한 항목: ${e.withDependencies.join(', ')}</p>` : '';
  return otherState(m, x, e) + pair(m, page, e, { only: x.id, about }) + together;
}

const labelOf = (m, x) => {
  if (x.display.final !== 'visual') return badge('문구 변경');
  const status = m.targets.get(x.id).defaultAction === 'none' ? 'keep' : m.recommended(x.id)?.status ?? 'missing';
  return { ready: badge('시안', 'new'), 'combined-only': badge('시안(모음)', 'new'), 'no-visible-change': badge('화면 변화 없음'), missing: badge('시안 없음', 'bad'), keep: '' }[status] + (x.display.promoted ? badge('문구 변경에서 화면 변경으로 바뀜') : '');
};

/** What of an option can be seen on this page. */
function previewWord(m, x, o) {
  if (o.keep) return '현재 화면';
  const e = m.entryOf(x.id, o.id);
  if (e && e.status !== 'missing') return { ready: '있음', 'combined-only': '모음 시안', 'no-visible-change': '화면 변화 없음' }[e.status];
  const d = m.targets.get(x.id).decision;
  if (o.id === d.pick) return x.display.final === 'wording' ? '문구 표' : '시안 없음';
  // Only the alternatives of a decision that is asked get previews.
  return `${d.ask || d.askCandidate ? '시안 없음(대안)' : '시안을 만들지 않은 대안'}${o.noPreviewReason && !FIXED.includes(o.noPreviewReason) ? `. ${esc(o.noPreviewReason)}` : ''}`;
}

/** The values of the page that an item replaces, or ''. */
function replacedBy(m, id) {
  const own = m.changed.filter((c) => c.items.includes(id));
  return own.length ? `<p class="note" data-changed>승인하면 바뀌는 기존 값: ${own.map((c) => esc(c.line)).join('. ')}</p>` : '';
}

/** Says beside the pictures of an item what they leave out, or ''. */
function partOnly(m, id) {
  const own = m.partial.find((p) => p.item === id);
  return own ? `<p class="warn" data-partial>${PARTIAL}. ${esc(leftOutLine(own.words))}</p>` : '';
}

/** Names the made-up values of an item or of the whole document, or ''. */
function examplesOf(m, id) {
  const shown = m.copy.filter((c) => c.example && c.item === id);
  return shown.length ? `<p class="note" data-example>${id === DOC_ITEM ? '문서 전체의 예시 값' : '예시 값'}: ${shown.map((c) => `${esc(c.text)}${c.option ? `(안 ${esc(c.option)})` : ''}`).join(', ')}. 실제 자료가 아님</p>` : '';
}

function details(m, x) {
  const t = m.targets.get(x.id), d = t.decision, e = m.recommended(x.id), skipped = m.previews.combination.statesSkipped.filter((s) => s.screen === x.screen);
  const differs = [...skipped.map((s) => `함께 적용한 모습을 확인하지 않은 상태: ${s.screen}:${esc(s.state)}`), `확인한 화면 폭: ${m.run.viewports.map((v) => `${v.w}px`).join(', ')}. 다른 폭의 모습은 승인 뒤 확인`,
    ...(e?.withDependencies.length ? [`${e.withDependencies.join(', ')} 을 거절하면 이 항목도 보류`] : []), '다른 항목을 거절하거나 바꾸면 위치와 모습이 달라질 수 있음'];
  const parts = [
    ['문제', list(x.problem.map(esc))],
    ['관련 의견', list(x.opinions.map((id) => opinionLine(m.opinions.get(id))))],
    ['실제 사용자 관찰', list(x.userObservations.map((id) => esc(m.observations.get(id).text)))],
    ['선택지', table(['안', '내용', '시안', '함께 쓸 수 없는 항목'], d.options.map((o) => row([`${esc(o.id)}${o.id === d.pick ? '(권고)' : ''}`, esc(o.text), previewWord(m, x, o), o.incompatibleWith.map((y) => `${y.item} 안 ${esc(y.option)}`).join(', ') || '없음'])))],
    ['권고안과 근거', `<p>안 ${esc(d.pick)}. ${esc(d.why)}</p>`],
    ['확신과 근거', `<p>${d.confidence.toFixed(2)}. ${esc(d.confidenceWhy)}</p>`],
    ['조사 이력', list(d.research.map((r) => `${r.round}회차: ${esc(r.checked)}. ${esc(r.result)}. 확신 ${r.from.toFixed(2)} 에서 ${r.to.toFixed(2)}`))],
    ['최종과 달라질 수 있는 점', list(differs)],
  ];
  return `<details><summary>문제, 의견, 선택지, 근거 보기</summary>${parts.filter(([, html]) => html).map(([title, html]) => `<h4>${title}</h4>${html}`).join('')}</details>`;
}

function card(m, page, x) {
  const t = m.targets.get(x.id), d = t.decision, about = `, 항목 ${x.id}`, wide = m.plan.screens.find((s) => s.id === x.screen).scope === 'wide';
  const others = d.options.filter((o) => o.id !== d.pick).map((o) => [o, m.entryOf(x.id, o.id)]).filter(([, e]) => e?.status === 'ready');
  return `<article class="item" id="item-${x.id}"><h3><span class="idb">${x.id}</span>${esc(x.title)}</h3><p>${labelOf(m, x)}${badge(actionOf(t), t.defaultAction === 'hold' ? 'bad' : '')}${pickNumber(m, x)}${x.irreversible ? badge('되돌리기 어려움', 'bad') : ''}${wide ? badge('화면 전체에 걸친 항목. 대표 상태의 그림') : ''}<span class="note">결정 ${esc(d.id)}${x.dependsOn.length ? `, 먼저 필요한 항목 ${x.dependsOn.join(', ')}` : ''}</span></p>${list(x.fix.map(esc))}${replacedBy(m, x.id)}`
    + `${x.wording.length ? wordingTable(x, m.plan) : ''}${examplesOf(m, x.id)}${partOnly(m, x.id)}${shownFor(m, page, x, about)}${d.openQuestion ? `<div class="ask"><b>남은 질문</b> ${openWords(d)}</div>` : ''}`
    + others.map(([o, e]) => `<h4>다른 안 ${esc(o.id)}: ${esc(o.text)} ${badge('시안', 'new')}</h4>${otherState(m, x, e)}${pair(m, page, e, { only: x.id, about: `${about}, 다른 안 ${o.id}` })}`).join('')
    + `${details(m, x)}</article>`;
}

function stateBlock(m, page, screen, state) {
  const here = m.items.filter((x) => x.screen === screen.id && x.state === state.key), at = (e) => e.screen === screen.id && e.state === state.key;
  const combined = m.previews.entries.filter((e) => e.kind === 'combined' && e.status === 'ready' && at(e)), omitted = m.previews.combination.combinedOmitted.find(at);
  if (!here.length && !combined.length && !omitted) return '';
  const held = here.filter((x) => m.targets.get(x.id).defaultAction !== 'implement');
  const together = combined.map((e) => `<h4>${COMBINED}</h4><p>${badge('시안', 'new')}<span class="note">일부를 거절하면 최종 모습이 달라짐</span></p>${pair(m, page, e, { title: COMBINED })}`).join('')
    + (combined.length && held.length ? `<p>이 그림에 없는 항목: ${held.map((x) => `${x.id}(${actionOf(m.targets.get(x.id)).replace('권고: ', '')})`).join(', ')}</p>` : '')
    + (omitted ? `<p class="warn">모음 시안 없음(${OMITTED[omitted.reason]})</p>` : '');
  return `<section data-state="${screen.id}:${esc(state.key)}"><h3>${screen.id} ${esc(screen.title)}: ${esc(state.caption)}</h3>${together}${here.map((x) => card(m, page, x)).join('')}</section>`;
}

/** The html of the page. `files` maps a picture of the run onto { name, w, h } of its copy beside the page. */
function render(m, files) {
  const page = Object.assign(newPage(), { files }), count = (type) => m.items.filter((x) => x.display.final === type).length;
  const body = [`<p class="lead"><b>${NOTICE}</b></p>`, `<p>${esc(m.run.title)}. 전체 ${m.items.length}건, 화면 변경 항목 ${count('visual')}건, 문구 변경 항목 ${count('wording')}건, 권고대로 승인하면 구현 ${[...m.targets.values()].filter((t) => t.defaultAction === 'implement').length}건</p>`,
    `<p class="note">답은 대화에서 함. 권고대로 승인, 일부 변경, 중단 가운데 하나. 일부 변경의 예: ${esc(exampleAnswer(m.decisions, 2))}</p>`,
    picksPart(m),
    '<h2 id="first">먼저 볼 것</h2>', ...warningsOf(m).map(([title, why, lines]) => `<div class="warn" data-list="${title}"><b>${title} ${lines.length}건</b>${lines.length && why ? `<p class="note">${why}</p>` : ''}${list(lines)}</div>`),
    examplesOf(m, DOC_ITEM), legendOf('시안'),
    ...groupsOf(m.plan).map((g) => { const blocks = g.screens.flatMap((s) => s.states.map((x) => stateBlock(m, page, s, x))).join(''); return blocks && `<h2>${esc(g.name)}</h2>${blocks}`; })];
  return frame(page, { title: '확인 2 개선 항목 제시본', body: body.join('') });
}

// ---------- checks ----------

/** What is wrong with the page of a run: something that the user has to see is not there, or a picture is not the recorded one. */
export function draftProblems(runDir, html = readFileSync(join(runDir, 'checkpoint-2', 'draft.html'), 'utf8')) {
  const m = readMaterial(runDir), { css, markup } = partsOf(html), out = [...pageProblems(html, { folder: 'img' }), ...pairProblems(markup, TITLES)];
  const need = (piece, text, why) => { if (!piece.includes(text)) out.push(why); };
  need(markup, NOTICE, '시안이 승인용이라는 안내가 없음');
  const { images } = readJson(join(runDir, 'checkpoint-2', 'manifest.json'));
  for (const url of new Set(imagesIn(css).map(decodeURI))) {
    const known = images.find((i) => i.file === url);
    if (!known || hashPath(join(runDir, 'checkpoint-2', url)) !== known.sha256) out.push(`그림이 없거나 기록과 다름: ${url}`);
  }
  const numbered = markup.includes('data-picks'); // pages from before the numbers have none
  if (numbered) need(markup, picksPart(m), '권고 번호의 목록이 항목과 다름');
  for (const [title, , lines] of warningsOf(m)) {
    const piece = pieceOf(markup, `data-list="${title}"`, '</div>');
    for (const line of [`${title} ${lines.length}건`, ...lines]) need(piece, line, `맨 앞에 알리지 않은 내용: ${title}`);
    if (markup.indexOf(`data-list="${title}"`) > markup.indexOf('<section')) out.push(`화면보다 뒤에 있는 목록: ${title}`);
  }
  if (markup.indexOf('data-list="') !== markup.indexOf('data-list="시안 없음"')) out.push('시안 없음 목록이 맨 앞에 있지 않음');
  need(markup, examplesOf(m, DOC_ITEM), '문서 전체의 예시 값에 예시라는 표시가 없음');
  for (const x of m.items) {
    const piece = pieceOf(markup, `<article class="item" id="item-${x.id}">`, '</article>'), t = m.targets.get(x.id), status = m.recommended(x.id)?.status ?? 'missing';
    if (!piece) { out.push(`제시본에 없는 항목: ${x.id}`); continue; }
    need(piece, actionOf(t), `${x.id} 의 기본 처리가 없음`);
    if (numbered) need(piece, pickNumber(m, x), `${x.id} 의 권고 번호가 없음`);
    for (const [name, texts] of [['문제', x.problem], ['제안', x.fix], ['의견', x.opinions.map((id) => m.opinions.get(id).text)], ['관찰', x.userObservations.map((id) => m.observations.get(id).text)], ['선택지', t.decision.options.map((o) => o.text)]]) {
      for (const text of texts) need(piece, esc(text), `${x.id} 에 빠진 ${name}: ${text}`);
    }
    if (x.wording.length) need(piece, wordingTable(x, m.plan), `${x.id} 의 전후 문구가 없음`);
    need(piece, examplesOf(m, x.id), `${x.id} 의 예시 값에 예시라는 표시가 없음`);
    need(piece, partOnly(m, x.id), `${x.id} 의 시안이 일부만 담았다는 표시가 없음`);
    if (t.decision.openQuestion) need(piece, `<div class="ask"><b>남은 질문</b> ${openWords(t.decision)}`, `${x.id} 의 남은 질문이나 답별 결과가 없음`);
    if (x.display.final !== 'visual' || t.defaultAction === 'none') continue;
    if (status === 'missing') need(piece, `시안 없음: ${missingReason(m, x.id)}`, `${x.id} 의 시안도 없는 사유도 없음`);
    else if (status === 'no-visible-change') need(piece, '화면 변화 없음', `${x.id} 에 화면 변화 없음 표시가 없음`);
    else {
      const own = piece.split('<h4>다른 안 ')[0]; // the pictures of another alternative do not count for this one
      need(own, '<table class="cmp">', `${x.id} 의 시안도 없는 사유도 없음`);
      need(own, '<span class="badge new">시안', `${x.id} 의 배지에 시안 표시가 없음`);
      need(own, otherState(m, x, status === 'ready' ? m.recommended(x.id) : x), `${x.id} 의 시안이 다른 상태라는 표시가 없음`);
      // one side may have no box: an element that the change takes away or brings in. pairProblems asks for the reason
      if (/data-box="/.test(own)) for (const side of ['cur', 'aft']) need(own, `data-crop="${side}"`, `${x.id} 의 바뀐 부분 확대가 없음`);
      else if (status === 'ready') out.push(`${x.id} 의 두 그림 어디에도 박스가 없음`);
      else need(own, NO_PLACE, `${x.id} 의 자리가 모음 시안에 없다는 표시가 없음`);
      if (status === 'combined-only') need(own, '개별 시안 없음', `${x.id} 에 개별 시안 없음 표시가 없음`);
    }
  }
  for (const s of m.plan.screens) for (const state of s.states) {
    const piece = pieceOf(markup, `<section data-state="${s.id}:${esc(state.key)}">`, '</section>'), top = piece.split('<article')[0], here = m.items.filter((x) => x.screen === s.id && x.state === state.key);
    const together = here.filter((x) => x.display.final === 'visual' && m.targets.get(x.id).defaultAction === 'implement');
    const shown = top.includes('<table class="cmp">');
    if (together.length > 1 && !shown && !top.includes('모음 시안 없음(')) out.push(`모음 시안도 없다는 표시도 없는 상태: ${s.id}:${state.key}`);
    if (shown) for (const x of here.filter((y) => m.targets.get(y.id).defaultAction !== 'implement')) need(top, `${x.id}(`, `모음 시안에 없다는 표시가 없는 항목: ${x.id}`);
  }
  return out;
}

// ---------- pf.mjs draft build ----------

const FOLDER = 'checkpoint-2';
/** Copies the pictures of the page into checkpoint-2/img/. Returns the map for `render` and the list for the manifest. */
async function copyPictures(runDir, previews) {
  const files = new Map(), images = [];
  await rm(join(runDir, FOLDER, 'img'), { recursive: true, force: true });
  for (const e of previews.entries.filter((x) => x.status === 'ready')) {
    for (const [label, p] of [['현재 화면', e.current], ['시안', e.preview]]) {
      if (files.has(p.file)) continue;
      const path = join(runDir, p.file);
      if (!existsSync(path)) throw new PfError(`시안 기록에 있는 그림이 없음: ${p.file}`);
      const bytes = readFileSync(path);
      if (sha256(bytes) !== p.sha256) throw new PfError(`그림이 시안을 만든 뒤 바뀜: ${p.file}. preview build 를 다시 실행`);
      const name = label === '시안' ? `${e.id}.png` : p.file.startsWith('shots/cur/') ? `cur-${basename(p.file)}` : `${e.id}-cur.png`;
      files.set(p.file, { name, ...pngSize(bytes) });
      images.push({ file: `img/${name}`, sha256: p.sha256, label });
      writeFileAtomic(join(runDir, FOLDER, 'img', name), bytes);
    }
  }
  return { files, images };
}

function notAnswered(runDir) {
  const run = readRun(runDir);
  assertInputUnchanged(run);
  requireApproval(runDir, 1);
  if (run.checkpoints.find((c) => c.n === 2)?.closedAt) throw new PfError('확인 2의 답을 받은 뒤에는 제시본을 다시 만들지 않음');
}

async function build(runDir, { stdout, stderr }) {
  notAnswered(runDir);
  const m = readMaterial(runDir), manifestFile = join(runDir, FOLDER, 'manifest.json'), draft = join(runDir, FOLDER, 'draft.html');
  await rm(manifestFile, { force: true }); // the old one speaks of the old page
  const wrong = [...checkRun(runDir), ...unsettled(runDir)];
  if (wrong.length) return tellProblems(wrong, stderr);
  // `preview combine` starts this phase; the page is its last output
  const inputs = hashInputs(runDir, [...NEEDED, 'shots/cur']);
  if (readRun(runDir).phases.proposal.status !== 'running') beginPhase(runDir, 'proposal', inputs);

  const { files, images } = await copyPictures(runDir, m.previews), html = render(m, files);
  writeFileAtomic(draft, html);
  const manifest = { schemaVersion: 1, presentedSha256: '', draftSha256: sha256(html), images, opened: { method: 'not-tried', ok: false } };
  let problems;
  try {
    writeJson(manifestFile, manifest);
    problems = [...draftProblems(runDir, html), ...exposures(runDir, [FOLDER], { originals: true })];
    if (!problems.length) writeJson(manifestFile, { ...manifest, presentedSha256: presentedHash(runDir, 2) });
  } finally {
    if (problems?.length !== 0) for (const f of [draft, manifestFile]) await rm(f, { force: true }); // nobody opens a page that failed
  }
  if (problems.length) return tellProblems(problems, stderr);
  const written = ['items.json', 'decisions-2.json', 'copy.json', 'previews.json', 'previews/cross-probes.json', `${FOLDER}/draft.html`];
  finishPhase(runDir, 'proposal', [...written, ...(readdirSync(join(runDir, FOLDER)).includes('img') ? [`${FOLDER}/img`] : [])].filter((f) => existsSync(join(runDir, f))));
  const left = toLook(lookAt(runDir, PREVIEWS));
  stdout.write(`제시본: ${draft}\n그림 ${images.length}장, 항목 ${m.items.length}건, 시안 없음 ${m.missing.length}건\n${left ? `시안 ${left}. 그 뒤 고칠 점이 없으면 draft open. 적기 전에는 checkpoint open 2 가 열리지 않음` : '다음: draft open'}\n`);
  return 0;
}

// ---------- pf.mjs draft open ----------

/** The program that opens a file for the user, or why there is no screen to open it on. */
export function openerFor(file, { platform = process.platform, env = process.env } = {}) {
  if (env.SSH_CONNECTION || env.SSH_TTY) return { skip: 'SSH 접속이라 사용자의 화면이 아님' };
  if (platform === 'win32') return { cmd: win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe'), args: ['url.dll,FileProtocolHandler', file] };
  if (platform === 'darwin') return { cmd: '/usr/bin/open', args: [file] };
  return env.DISPLAY || env.WAYLAND_DISPLAY ? { cmd: 'xdg-open', args: [file] } : { skip: '화면이 없는 환경' };
}
const OPEN_MS = 1500;
/** '' when the program started and did not fail at once, else the reason. */
function openFile(file) {
  const plan = openerFor(file);
  if (plan.skip) return Promise.resolve(plan.skip);
  return new Promise((done) => {
    const child = spawn(plan.cmd, plan.args, { detached: true, stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => done(''), OPEN_MS);
    const end = (reason) => { clearTimeout(timer); done(reason); };
    child.once('error', (e) => end(`${plan.cmd} 실행 실패(${e.code})`));
    child.once('exit', (code) => end(code ? `${plan.cmd} 종료 코드 ${code}` : ''));
    child.unref();
  });
}

async function show(runDir, { stdout, open }) {
  const file = join(runDir, FOLDER, 'draft.html'), manifestFile = join(runDir, FOLDER, 'manifest.json');
  if (!existsSync(file) || !existsSync(manifestFile)) throw new PfError('제시본이 없음. draft build 를 먼저 실행', 2);
  const manifest = readJson(manifestFile);
  if (hashPath(file) !== manifest.draftSha256) throw new PfError('제시본이 만든 뒤 바뀜. draft build 를 다시 실행');
  const reason = await open(file);
  // the first time counts: an answer that came after it stays one when the same page is opened again
  writeJson(manifestFile, { ...manifest, opened: { method: reason ? 'path-only' : 'browser', ok: !reason, at: manifest.opened.at ?? new Date().toISOString() } });
  // The words for the user are in the output of `checkpoint open 2`. They stood here, and a session sent them and ended its turn.
  stdout.write(`${reason ? `브라우저로 열지 못함(${reason}). 멈출 까닭이 아님` : '기본 브라우저로 열었음'}\n`);
  stdout.write(readRun(runDir).checkpoints.find((c) => c.n === 2)?.closedAt ? goOn(runDir) : `지금 할 일: ${toCheckpointTwo(runDir)}\n`);
  return 0;
}

const command = (work) => ({
  usage: '[--run <실행 폴더>]',
  options: { run: { type: 'string' } },
  // open is replaced only by tests
  async run({ positionals, options, cwd, stdout, stderr, open = openFile }) {
    if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
    return work(resolveRun({ options, cwd }), { stdout, stderr, open });
  },
});
export const commands = { 'draft build': command(build), 'draft open': command(show) };
