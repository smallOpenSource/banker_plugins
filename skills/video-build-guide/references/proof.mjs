/*
 * 규격의 값마다 붙은 근거(proof)를 봄. 항목이 실제로 쓴 값만 골라, 앱에서 확인하지 못한 값과 오래된 값을 알림으로 냄.
 */
export const PROOF = ['basis', 'source', 'quote', 'checked'];
/** 근거의 종류마다 함께 있어야 하는 것. */
export const BASES = { app: ['source', 'quote', 'checked'], api: ['source', 'quote', 'checked'], seen: ['checked'], ours: [] };
/** 근거가 따로 있어야 하는 행의 칸. kind 와 input 은 model 의 근거가 함께 보임. */
export const PROVEN = ['model', 'roles', 'seconds', 'only', 'best', 'ratios', 'pictures', 'sound', 'plan', 'how'];
const DAY = 86400e3;
const STALE_DAYS = 30;
const LENGTHS = ['seconds', 'only', 'best'];
// 글에 적는 말은 앱의 화면에서 막히는 값이 아님
const IN_TEXT = /^(words|phrases\.)/;

const names = (cells) => [...new Set(cells.map((c) => c.key))].join(', ');
const factCell = (spec, key) => ({ key, value: spec[key].value, proof: spec[key].proof });
const phraseCell = (spec, key) => ({ key: `phrases.${key}`, value: spec.phrases.value?.[key], proof: spec.phrases.proof?.[key] });
const rowCell = (row, key) => ({ key, value: row[key], proof: row.proof[key] });

function rowKeys({ kind, seconds }, seen, attached) {
  const on = { model: true, roles: attached && kind === 'video', ratios: seen, pictures: attached, plan: true, how: true, ...Object.fromEntries(LENGTHS.map((k) => [k, seconds != null])) };
  return PROVEN.filter((k) => on[k]);
}
function factKeys({ kind, say, voice, text, pictures, fixed }, seen) {
  const on = { tag: pictures.length + fixed.length > 0, tagless: pictures.length + fixed.length > 0, language: seen, speech: kind === 'video' && say && !voice, text: (text ?? []).length > 0, words: seen };
  return Object.keys(on).filter((k) => on[k]);
}
/** 항목이 실제로 쓴 값 [{ key, value, proof }]. null 인 값은 근거를 물을 것이 없으나, plan 의 null 은 조건이 없다는 값임. */
export function usedCells(spec, { found, row }, x) {
  const seen = x.kind === 'image' || x.kind === 'video';
  const capped = x.seconds != null && Number.isFinite(found.cap) ? found.frames.flatMap((r) => ['seconds', 'only'].map((k) => rowCell(r, k))) : [];
  const cells = [...rowKeys(x, seen, x.pictures.length > 0).map((k) => rowCell(row, k)), ...capped, ...factKeys(x, seen).map((k) => factCell(spec, k)), ...x.phrases.map((k) => phraseCell(spec, k))];
  return cells.filter((c) => c.key === 'plan' || (c.value ?? null) !== null);
}

/** 앱의 도움말이 아니라 개발자 문서에만 있는 값의 이름. 없으면 빈 글. */
export const apiOnly = (cells) => names(cells.filter((c) => c.proof?.basis === 'api' && !IN_TEXT.test(c.key)));

const isTold = ({ key, proof }) => Boolean(BASES[proof?.basis]?.every((k) => proof[k])) && (proof.basis !== 'ours' || key.startsWith('phrases.'));
/** 날짜로 읽은 값. 2026-02-30 처럼 없는 날은 NaN. */
function dayOf(text) {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(text) : NaN;
  return at && new Date(at).toISOString().startsWith(text) ? at : NaN;
}
const placesOf = (cells) => [...new Set(cells.map((c) => (c.proof.basis === 'seen' ? '서비스 화면' : c.proof.source)))].join(' ');

/** 쓴 값 가운데 가장 오래된 기준일. 오래됐으면 그 칸과 다시 볼 주소를 함께 냄. */
function ageNote(spec, dated, now) {
  if (!dated.length) return '규격을 확인한 날이 없음. 서비스 화면이나 공식 안내를 보고 채움';
  const at = (c) => dayOf(c.proof.checked);
  const first = Math.min(...dated.map(at));
  const day = new Date(first).toISOString().slice(0, 10);
  const old = dated.filter((c) => now - at(c) >= (STALE_DAYS + 1) * DAY);
  const oldest = dated.filter((c) => at(c) === first);
  if (!old.length) return `규격 기준일 ${day}${oldest.length < dated.length ? `(${names(oldest)})` : ''}`;
  const more = spec.recheck.map((r) => `${r.what ?? ''} ${r.url}`.trim()).join(', ');
  return `규격을 확인한 지 ${Math.floor((now - first) / DAY)}일 지남(기준일 ${day}): ${names(old)}. ${placesOf(old)} 에서 다시 확인함${more ? `. 함께 볼 것: ${more}` : ''}`;
}

/** 규격 하나에서 항목들이 쓴 값 모두의 근거를 보고 알릴 말. */
export function proofNotes(spec, cells, now) {
  const missing = cells.filter((c) => !isTold(c));
  const dated = cells.filter((c) => isTold(c) && c.proof.basis !== 'ours');
  const isBad = (c) => !(dayOf(c.proof.checked) <= now + DAY); // 하루는 시간대가 앞선 곳의 오늘일 수 있음
  const bad = [...new Set(dated.filter(isBad).map((c) => `${c.key}(${c.proof.checked})`))];
  return [
    missing.length ? `근거(proof)가 없거나 모자란 값: ${names(missing)}. 서비스 화면이나 공식 안내를 보고 근거와 함께 적음` : null,
    bad.length ? `확인한 날(checked)이 날짜가 아니거나 앞날임: ${bad.join(', ')}. 2026-01-31 처럼 적음` : null,
    ageNote(spec, dated.filter((c) => !isBad(c)), now),
  ].filter(Boolean).map((what) => `${spec.name}: ${what}`);
}
