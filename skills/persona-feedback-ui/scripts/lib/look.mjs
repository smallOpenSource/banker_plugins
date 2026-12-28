// look.mjs: which pictures were opened and looked at, by what was written down of each.
//   lookAt(runDir, file)    how the record `file` stands now; adds an empty row for every new or changed picture
//   toLook(look)            what is left to look at and where to write it, or ''
//   fixesOf(runDir)         what the look found and nobody mended: a picture made again loses its row
//   unlooked(look)          the sentence for the user when pictures were shown that nobody had looked at, or ''
// A session told the user twice that it had checked the previews itself and had opened none of them. No program sees a
// look, so the record asks for what can be seen in each picture: `saw`. Only an empty one and the same words for several
// pictures are refused; what the words mean is not judged.
//   { "schemaVersion": 1, "pictures": [{ "id": "V001", "file": "previews/img/V001.png", "sha256": "...", "saw": "", "fix": "" }] }
// `fix` is only in the record of the previews: what is wrong in the picture, or "없음".
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, writeJson } from './run-state.mjs';

export const PREVIEWS = 'previews/look.json', SHOTS = 'shots/look.json';
const from = (runDir, file, list) => (existsSync(join(runDir, file)) ? list(readJson(join(runDir, file))) : []);
const PICTURES = {
  [PREVIEWS]: (runDir) => from(runDir, 'previews.json', (p) => p.entries.filter((e) => e.status === 'ready').map((e) => ({ id: e.id, file: e.preview.file, sha256: e.preview.sha256 }))),
  [SHOTS]: (runDir) => from(runDir, 'shots/cur/index.json', (p) => p.states.filter((s) => !s.error).flatMap((s) => s.tiles.map(({ png, ...webp }) => ({ id: `${s.screen}:${s.key}`, file: (png ?? webp).file, sha256: (png ?? webp).sha256 })))),
};

/** The rows as they were left. A file that cannot be read is told and never written over: it may hold what somebody saw. */
function rowsOf(path) {
  if (!existsSync(path)) return { rows: [], broken: '' };
  try {
    const { pictures } = readJson(path);
    return Array.isArray(pictures) ? { rows: pictures, broken: '' } : { rows: [], broken: `${path} 에 pictures 목록이 없음` };
  } catch (e) { return { rows: [], broken: e.message }; }
}
/** The words without the number of the picture, spaces and marks. */
const wordsOf = ({ id, saw }) => saw.replaceAll(id, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

const NONE = '없음';
/** { path, pictures, unseen, repeated, broken, open }: how many pictures there are, and the numbers of those without words of their own. `open`: seen, and nothing said of what to mend. */
export function lookAt(runDir, file) {
  const path = join(runDir, file), { rows, broken } = rowsOf(path);
  const now = PICTURES[file](runDir).map((p) => {
    const { saw, fix } = rows.find((r) => r?.file === p.file && r.sha256 === p.sha256) ?? {}, str = (v) => (typeof v === 'string' ? v : '');
    return { ...p, saw: str(saw), ...(file === PREVIEWS ? { fix: str(fix) } : {}) };
  });
  if (!broken && JSON.stringify(rows) !== JSON.stringify(now)) writeJson(path, { schemaVersion: 1, pictures: now });
  const alike = (a) => wordsOf(a) && now.some((b) => b.sha256 !== a.sha256 && wordsOf(b) === wordsOf(a)), ids = (list) => [...new Set(list.map((p) => p.id))];
  return { path, pictures: now.length, unseen: ids(now.filter((p) => !wordsOf(p))), repeated: ids(now.filter(alike)), left: now.filter((p) => !wordsOf(p) || alike(p)).length, broken, open: ids(now.filter((p) => wordsOf(p) && p.fix?.trim() === '')) };
}

/** { left, untold }: the lines "V003(S01-3) ..." of the previews whose `fix` names something, and the numbers of those seen without a word on that. */
export function fixesOf(runDir) {
  const items = new Map(from(runDir, 'previews.json', (p) => p.entries.map((e) => [e.id, e.items.join(', ')]))), { rows } = rowsOf(join(runDir, PREVIEWS)), said = (p) => (typeof p?.fix === 'string' ? p.fix.replace(/\s+/g, ' ').trim() : '');
  return {
    left: rows.filter((p) => said(p) && said(p).replace(/[^\p{L}\p{N}]/gu, '') !== NONE).map((p) => `${p.id}${items.get(p.id) ? `(${items.get(p.id)})` : ''} ${said(p)}`),
    untold: rows.filter((p) => typeof p?.saw === 'string' && p.saw.trim() && !said(p)).map((p) => p.id),
  };
}
const TO_FIX = `fix 에는 고칠 점을 적고 없으면 ${NONE} 이라고 적음`;
export const toLook = ({ path, pictures, unseen, repeated, left, broken, open }) => (!left && open.length ? `그림 ${pictures}장 가운데 ${open.length}장에 고칠 점을 적지 않음: ${open.join(', ')}\n할 일: ${path} 의 ${TO_FIX}` : left ? [
  broken || `그림 ${pictures}장 가운데 ${left}장에 본 것을 적지 않음${unseen.length ? `. 빈 칸: ${unseen.join(', ')}` : ''}${repeated.length ? `. 다른 그림과 똑같은 글: ${repeated.join(', ')}` : ''}`,
  `할 일: 그림을 하나씩 열어 보고(Claude Code 는 Read, Codex 는 view_image) ${path} 의 saw 에 그 그림에서 보이는 것을 적음. 열지 않은 그림에는 적지 않음${path.endsWith(join(PREVIEWS)) ? `. ${TO_FIX}` : ''}`].join('\n') : '');

/** `look` is what run.json and approval-2.json keep: { pictures, unseen }, both counts. */
export const unlooked = (look) => (look?.unseen ? `시안 그림 ${look.pictures}장${look.unseen === look.pictures ? '을' : ` 가운데 ${look.unseen}장을`} 사용자에게 보이기 전에 아무도 보지 않음. 겹침, 잘림, 어색한 모양이 남아 있을 수 있음` : '');
