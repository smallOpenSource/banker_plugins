// The panel choice, without any network: the same rule, seed and commit always give the same people.
import { createHash } from 'node:crypto';

import { SourceError } from './hf-parquet.mjs';
import { isNonWorker } from './registry.mjs';

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');
export const rank = (seed, key) => sha256(`${seed}|${key}`);
export const byRank = (seed, items, keyOf) => items.map((item) => ({ item, r: rank(seed, keyOf(item)) }))
  .sort((a, b) => (a.r < b.r ? -1 : 1)).map((x) => x.item);

/** JSON with sorted keys, so a rule's hash does not depend on the order it was written in. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
export const ruleSha256 = (rule) => sha256(canonicalJson(rule));
export const uuidListSha256 = (members) => sha256(members.map((m) => m.uuid).join('\n'));

const RULE_KEYS = ['country', 'split', 'audience', 'workforce', 'occupations', 'excludedOccupations', 'bands', 'size', 'quota', 'shortageFallback', 'assumptionFields'];
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const RULE_DEFAULTS = { occupations: [], excludedOccupations: [], size: 30, quota: 'equal', shortageFallback: 'tier2-then-tier3', assumptionFields: [] };
export const withDefaults = (rule, edition) => ({ ...RULE_DEFAULTS, ...rule, country: edition.country, split: edition.split });

function occupationProblems(rule, edition) {
  const out = [];
  if (typeof rule.workforce !== 'boolean') out.push('workforce 는 true 또는 false');
  if (!Array.isArray(rule.occupations) || !rule.occupations.every((o) => isText(o?.value) && [1, 2, 3].includes(o.tier))) {
    return [...out, 'occupations 는 {value, tier 1~3} 목록'];
  }
  if (!Array.isArray(rule.excludedOccupations) || !rule.excludedOccupations.every(isText)) return [...out, 'excludedOccupations 는 문자열 목록'];
  if (rule.workforce && !edition.nonWorker && !rule.occupations.length && !rule.excludedOccupations.length) {
    out.push(`${edition.country} 는 비근로자 값이 확인되지 않음. occupations 명령의 목록에서 뺄 값을 excludedOccupations 에 넣을 것`);
  }
  return out;
}

function bandProblems(bands, minAge) {
  if (!Array.isArray(bands) || !bands.length || !bands.every((b) => Array.isArray(b) && b.length === 2 && b.every(Number.isInteger) && b[0] <= b[1])) {
    return ['bands 는 [시작, 끝] 나이 구간 목록'];
  }
  const out = [];
  if (bands.some((b, i) => i && b[0] <= bands[i - 1][1])) out.push('bands 는 겹치지 않는 오름차순');
  if (bands[0][0] < minAge) out.push(`${minAge}세 미만은 뽑지 않음`);
  return out;
}

/** Throws with every problem of the rule. */
export function checkRule(rule, edition) {
  const out = [...occupationProblems(rule, edition), ...bandProblems(rule.bands, edition.minAge)];
  const unknown = Object.keys(rule).filter((k) => !RULE_KEYS.includes(k));
  if (unknown.length) out.push(`모르는 칸 ${unknown.join(', ')} (가능: ${RULE_KEYS.join(', ')})`);
  if (!isText(rule.audience)) out.push('audience 는 대상 설명');
  if (!Number.isInteger(rule.size) || rule.size < 1 || rule.size > 100) out.push('size 는 1~100');
  if (rule.quota !== 'equal') out.push('quota 는 equal');
  if (!['tier2-then-tier3', 'none'].includes(rule.shortageFallback)) out.push('shortageFallback 은 tier2-then-tier3 또는 none');
  if (out.length) throw new SourceError('usage', `추출 규칙 오류: ${out.join('; ')}`);
}

const hasOwnIds = (ids) => ids.length > 0 && ids.every((id) => typeof id === 'string' && id) && new Set(ids).size === ids.length;

/** The candidates of a rules file (panel-rules.json). */
export function readRules(data) {
  const candidates = data?.candidates;
  const ids = Array.isArray(candidates) ? candidates.map((c) => c?.id) : [];
  if (!hasOwnIds(ids)) {
    throw new SourceError('usage', '규칙 파일에는 서로 다른 id 를 가진 candidates 목록이 필요함');
  }
  for (const c of candidates) if (typeof c.seed !== 'string' || !c.seed || !c.rule?.country) throw new SourceError('usage', `후보안 ${c.id}: seed 와 rule.country 가 필요함`);
  return candidates;
}

/** Which tier a person belongs to under this rule, or 0 for nobody the panel wants. */
export function tierOf(person, rule, edition) {
  if (!rule.bands.some(([from, to]) => person.age >= from && person.age <= to)) return 0;
  if (rule.excludedOccupations.includes(person.occupation)) return 0;
  if (rule.workforce && isNonWorker(edition, person.occupation)) return 0;
  if (!rule.occupations.length) return 1;
  return rule.occupations.find((o) => o.value === person.occupation)?.tier ?? 0;
}

export function cellsOf(rule, sexes) {
  const cells = rule.bands.flatMap((band) => sexes.map((sex) => ({ band, sex })));
  const base = Math.floor(rule.size / cells.length);
  const extra = rule.size % cells.length;
  return cells.map((c, i) => ({ ...c, want: base + (i < extra ? 1 : 0) }));
}

export const inCell = (c) => (p) => p.sex === c.sex && p.age >= c.band[0] && p.age <= c.band[1];

const capOf = (want) => Math.max(1, Math.floor(want / 3));
// People who do not work have no occupation, so its limit is not theirs: they take their share of the candidates.
const idleShare = (candidates, want, edition) => Math.round((want * candidates.filter((p) => isNonWorker(edition, p.occupation)).length) / (candidates.length || 1));

/** True when the first tier alone fills every cell with these limits kept, as far as the rule's own list allows. */
export function isFilled(people, rule, edition, cells = cellsOf(rule, edition.sexes)) {
  const first = people.filter((p) => p.tier === 1);
  const listed = rule.occupations.length ? rule.occupations.filter((o) => o.tier === 1 && !isNonWorker(edition, o.value)).length : Infinity;
  return cells.every((c) => {
    const here = first.filter(inCell(c));
    const workers = c.want - idleShare(here, c.want, edition);
    const counts = new Map();
    for (const { occupation } of here) if (!isNonWorker(edition, occupation)) counts.set(occupation, (counts.get(occupation) ?? 0) + 1);
    const kept = [...counts.values()].reduce((sum, n) => sum + Math.min(n, capOf(c.want)), 0);
    return here.length >= c.want && kept >= Math.min(workers, listed * capOf(c.want));
  });
}

// Within the limits, tier by tier; they are lifted within a tier only when the cell would stay short.
function fillCell(candidates, want, tiers, edition) {
  const counts = new Map();
  const got = new Set();
  for (const tier of tiers) {
    const inTier = candidates.filter((p) => p.tier === tier);
    let idle = idleShare(inTier, want - got.size, edition);
    let workers = want - got.size - idle;
    for (const lifted of [false, true]) {
      for (const p of inTier) {
        if (got.size >= want) break;
        const off = isNonWorker(edition, p.occupation);
        const n = counts.get(p.occupation) ?? 0;
        const hasRoom = off ? idle > 0 : workers > 0 && n < capOf(want);
        if (got.has(p) || !(lifted || hasRoom)) continue;
        got.add(p);
        counts.set(p.occupation, n + 1);
        if (off) idle--;
        else workers--;
      }
    }
  }
  return [...got];
}

/**
 * The panel from the people read so far: {members, shortage}. people carry globalRow, age, sex, occupation, tier.
 * sourceRows: the rows this source has, fewer than totalRows of the dataset when it is a bundle.
 */
export function choose(people, { rule, edition, seed, scannedRows, totalRows, sourceRows = totalRows }) {
  const tiers = rule.shortageFallback === 'none' ? [1] : [1, 2, 3];
  const ordered = byRank(seed, people, (p) => p.globalRow);
  const members = [];
  const shortage = [];
  for (const cell of cellsOf(rule, edition.sexes)) {
    const candidates = ordered.filter(inCell(cell)).filter((p) => tiers.includes(p.tier));
    const got = fillCell(candidates, cell.want, tiers, edition);
    members.push(...got);
    if (got.length < cell.want) {
      shortage.push({ band: cell.band.join('-'), sex: cell.sex, want: cell.want, got: got.length, pool: candidates.length, scannedRows, sourceRows, totalRows });
    }
  }
  return { members, shortage };
}

/** A shortage found before all rows of the source were read says nothing about the data. */
export const isPartial = (shortage) => shortage.some((s) => s.scannedRows < s.sourceRows);
function readText({ scannedRows, sourceRows, totalRows }) {
  if (scannedRows < sourceRows) return `일부만 조회 ${scannedRows}/${sourceRows}행`;
  return sourceRows < totalRows ? `묶음 ${sourceRows}명을 모두 읽은 뒤 부족, 전체 ${totalRows}행` : `전체 ${totalRows}행 조회 뒤 부족`;
}
export const shortageText = (s) => `${s.band}세 ${s.sex}: ${s.got}/${s.want}명 (후보 ${s.pool}명, ${readText(s)})`;
