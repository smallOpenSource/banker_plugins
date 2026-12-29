/*
 * 규격의 값마다 붙은 근거(proof)를 봄. 항목이 실제로 쓴 값만 골라, 앱에서 확인하지 못한 값과 오래된 값을 알림으로 냄.
 */
export const PROOF = ['basis', 'source', 'quote', 'checked'];
/** 근거의 종류마다 함께 있어야 하는 것. */
export const BASES = { app: ['source', 'quote', 'checked'], api: ['source', 'quote', 'checked'], seen: ['checked'], ours: [] };
/** 근거가 따로 있어야 하는 행의 칸. kind 와 input 은 model 의 근거가 함께 보임. */
export const PROVEN = ['model', 'roles', 'seconds', 'only', 'best', 'ratios', 'pictures', 'sound', 'plan', 'how'];
/** 사용자에게 말할 때 쓰는 칸의 이름. */
const LABELS = {
  model: '모델', roles: '그림의 역할', seconds: '길이', only: '정해진 길이', best: '권하는 길이', ratios: '비율', pictures: '그림 수', sound: '소리', plan: '요금 조건', how: '화면에서 하는 차례',
  tag: '그림 이름표', tagless: '이름표를 쓰지 않는 역할', language: '글의 언어', speech: '말소리의 언어', text: '화면 글자의 언어', words: '피할 낱말', phrases: '막는 문구',
};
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
const isDated = (c, now) => dayOf(c.proof.checked) <= now + DAY; // 하루는 시간대가 앞선 곳의 오늘일 수 있음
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
  const bad = [...new Set(dated.filter((c) => !isDated(c, now)).map((c) => `${c.key}(${c.proof.checked})`))];
  return [
    missing.length ? `근거(proof)가 없거나 모자란 값: ${names(missing)}. 서비스 화면이나 공식 안내를 보고 근거와 함께 적음` : null,
    bad.length ? `확인한 날(checked)이 날짜가 아니거나 앞날임: ${bad.join(', ')}. 2026-01-31 처럼 적음` : null,
    ageNote(spec, dated.filter((c) => isDated(c, now)), now),
  ].filter(Boolean).map((what) => `${spec.name}: ${what}`);
}

const labels = (cells) => [...new Set(cells.map((c) => LABELS[c.key.split('.')[0]]))].join(', ');
/** 규격 하나에서 오늘 확인하지 않은 값을 사용자에게 말할 문장. */
function unsure(spec, cells, now) {
  const at = new Date(now);
  const today = Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()); // checked 는 이 PC 의 날짜로 적음
  const facts = cells.filter((c) => !isTold(c) || c.proof.basis !== 'ours');
  const known = facts.filter((c) => isTold(c) && isDated(c, now));
  const unknown = facts.filter((c) => !known.includes(c));
  const old = known.filter((c) => dayOf(c.proof.checked) < today);
  const first = old.map((c) => c.proof.checked).sort()[0];
  return [
    old.length ? `${spec.name} 규격${old.length < facts.length ? `의 ${labels(old)} 값` : ''}은 규격 기준일의 값이고 다시 확인하지 못함(기준일 ${first}).` : null,
    unknown.length ? `${spec.name} 규격의 ${labels(unknown)} 값은 확인한 날을 알 수 없음.` : null,
  ].filter(Boolean);
}
/** 페이지를 만든 뒤 사용자에게 보낼 글. used 는 항목들이 쓴 값 [{ key, value, proof, spec }]. */
export function pageLines(file, used, now = Date.now()) {
  const specs = [...new Set(used.map((c) => c.spec))];
  return [
    '서비스에 글을 넣기 전에 볼 것',
    `작업 페이지: ${file}`,
    ...specs.flatMap((s) => unsure(s, used.filter((c) => c.spec === s), now)),
    '첫 조각을 보내기 전에 서비스 화면에서 길이, 비율, 그림 수 상한을 봐 주십시오. 규격과 다르면 화면이 맞으니 알려 주십시오.',
    '조각을 다 받으면 작업 페이지에 올리거나, 받은 파일이 있는 곳을 말씀해 주십시오.',
  ];
}
