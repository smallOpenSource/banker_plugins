// build-reviews.mjs: out/reviews.html, the five documents of out/ in one file that needs nothing beside it. pf.mjs
// reviews builds it; the page itself is assets/viewer/reviews.html and .js.
// A document is cut at its large pictures into pieces. Each different piece is kept once, packed with gzip, so a
// picture that two documents show is stored once, and joining the pieces gives back the document letter by letter.
//   DOCUMENTS                        name, file and order of the five documents
//   reviewsPage(texts, run, routing)  the page; texts maps the file names onto the documents. The screens of a mock that
//                                    moves by path say that they cannot be used here
//   embeddedDocuments(html)          [{ id, name, file, html }] as they were before the shim was put in
//   reviewsProblems(runDir, html)    names, order, contents and links; verify-run uses it
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { dataOf, mirrorProblems, viewerHash, viewerPage } from './build-mirror.mjs';
import { FILES } from './build-reports.mjs';
import { documentText } from './change-set.mjs';
import { injectShim, stripShim } from './html-inject.mjs';
import { attributesOf } from './inline-assets.mjs';
import { scanHtml } from './no-overlay.mjs';
import { partsOf, tellProblems } from './report-kit.mjs';
import { PfError, assertInputUnchanged, beginPhase, canSkip, finishPhase, hashInputs, hashPath, readJson, readRun, resolveRun, sha256, writeFileAtomic } from './run-state.mjs';

export const DOCUMENTS = [
  { id: 'mirror', name: '대조', file: 'mirror.html' },
  { id: 'persona', name: '페르소나 피드백', file: FILES.feedback },
  { id: 'proposal', name: '개선제안', file: FILES.proposals },
  { id: 'modify', name: '개선제안본', file: 'modify.html' },
  { id: 'mock', name: '원본', file: 'mock.html' },
];
const OUT = 'out/reviews.html', SCREENS = ['modify', 'mock'];
const noticeOf = (d) => `주소의 경로로 화면을 옮기는 문서라 여기서는 눌러도 다른 화면으로 가지 않을 수 있습니다. ${d.file} 을 웹 서버에 올려 여십시오. 파일로 바로 열어도 옮겨지지 않습니다.`;

/** The text cut before and after each large picture. One expression for a whole picture overflows the stack at some MB. */
function cutAtPictures(text) {
  const parts = [], stop = /[^A-Za-z0-9+/=]/g;
  let from = 0;
  for (const m of text.matchAll(/data:image\/[a-z]+;base64,/g)) {
    const start = stop.lastIndex = m.index + m[0].length, end = stop.exec(text)?.index ?? text.length;
    if (end - start < 4000) continue;
    parts.push(text.slice(from, m.index), text.slice(m.index, end));
    from = end;
  }
  return [...parts, text.slice(from)];
}

/** The improved and the current screen run with the real clock and random numbers, as their files in out/ do. */
export function reviewsPage(texts, run, routing = 'none') {
  const settings = { file: basename(run.input.path) }, pieces = [], places = new Map();
  const place = (text) => {
    if (!places.has(text)) { places.set(text, pieces.length); pieces.push(gzipSync(text, { level: 9 }).toString('base64')); }
    return places.get(text);
  };
  const documents = DOCUMENTS.map((d) => ({ ...d, ...(routing === 'history-path' && SCREENS.includes(d.id) ? { notice: noticeOf(d) } : {}), pieces: cutAtPictures(SCREENS.includes(d.id) ? injectShim(texts[d.file], settings) : texts[d.file]).map(place) }));
  return viewerPage('reviews', { documents, pieces });
}

export function embeddedDocuments(html) {
  const { documents, pieces } = dataOf(html), text = (n) => gunzipSync(Buffer.from(pieces[n], 'base64')).toString('utf8');
  return documents.map(({ pieces: list, ...d }) => {
    let whole;
    try { whole = list.map(text).join(''); } catch { throw new PfError(`최종 파일에 든 문서를 풀지 못함: ${d.name}`); }
    return { ...d, html: SCREENS.includes(d.id) ? stripShim(whole) : whole };
  });
}

function fromOut(runDir) {
  const file = join(runDir, OUT);
  if (!existsSync(file)) throw new PfError(`최종 파일이 없음: ${OUT}. reviews 를 먼저 실행`, 2);
  return readFileSync(file, 'utf8');
}
export function reviewsProblems(runDir, html = fromOut(runDir)) {
  const inside = embeddedDocuments(html), out = [], names = (list) => list.map((d) => `${d.name}(${d.file})`).join(', ');
  if (names(inside) !== names(DOCUMENTS)) return [`최종 파일의 문서나 순서가 다름: ${names(inside)}`];
  const byPath = readJson(join(runDir, 'preflight.json')).routing === 'history-path';
  for (const d of inside) {
    if (byPath && SCREENS.includes(d.id) && d.notice !== noticeOf(d)) out.push(`최종 파일의 ${d.name} 문서에 웹 서버로 열라는 안내가 없음`);
    if (sha256(d.html) !== hashPath(join(runDir, 'out', d.file))) out.push(`최종 파일에 든 ${d.name} 문서가 out/${d.file} 과 다름`);
    if (SCREENS.includes(d.id)) continue; // the links of a mock are its own
    const { markup } = partsOf(d.html), links = scanHtml(markup).tags.filter((t) => t.name === 'a' && !t.closing).map((t) => attributesOf(markup.slice(t.start, t.end)).find((a) => a.name === 'href')?.value ?? '');
    for (const href of new Set(links)) if (!href.startsWith('#') && !DOCUMENTS.some((x) => x.file === href.split('#')[0])) out.push(`${d.name} 문서의 링크가 다섯 문서 밖을 가리킴: ${href}`);
  }
  return out;
}

// ---------- pf.mjs reviews ----------

/** Phases whose page is not the one that their inputs would give now. */
const stale = (runDir, run) => ['reports', 'mirror'].filter((name) => {
  const p = run.phases[name];
  return p.status !== 'done' || Object.entries({ ...p.inputs, ...p.outputs }).some(([f, hash]) => !f.startsWith('value:') && hashPath(join(runDir, f)) !== hash);
});

function build(runDir, { stdout, stderr }) {
  const run = readRun(runDir), files = DOCUMENTS.map((d) => `out/${d.file}`);
  assertInputUnchanged(run);
  const old = stale(runDir, run).map((name) => ({ reports: 'report', mirror: 'mirror' })[name]);
  if (old.length) throw new PfError(`먼저 실행할 명령: ${old.join(', ')}. 만든 뒤에 재료가 바뀌었거나 아직 만들지 않음`);
  const inputs = hashInputs(runDir, [...files, 'preflight.json'], { viewer: viewerHash('reviews') });
  if (canSkip(runDir, 'reviews', inputs).skip) { stdout.write('입력과 출력이 그대로라 최종 파일을 다시 만들지 않음\n'); return 0; }
  beginPhase(runDir, 'reviews', inputs);
  const texts = Object.fromEntries(DOCUMENTS.map((d) => [d.file, documentText(readFileSync(join(runDir, 'out', d.file)))]));
  const html = reviewsPage(texts, run, readJson(join(runDir, 'preflight.json')).routing), problems = [...mirrorProblems(runDir), ...reviewsProblems(runDir, html)];
  if (problems.length) return tellProblems(problems, stderr);
  writeFileAtomic(join(runDir, OUT), html);
  finishPhase(runDir, 'reviews', [OUT]);
  stdout.write(`${join(runDir, OUT)}: ${(Buffer.byteLength(html) / 1048576).toFixed(1)}MB\n`);
  return 0;
}

export const commands = {
  reviews: {
    usage: '[--run <실행 폴더>]',
    options: { run: { type: 'string' } },
    async run({ positionals, options, cwd, stdout, stderr }) {
      if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
      return build(resolveRun({ options, cwd }), { stdout, stderr });
    },
  },
};
