// The body text of chosen people, one row each, from the dataset viewer's /rows service. That service always answers
// for the newest commit, so every answer is held against the pinned commit, the row number and the person's facts.
import { SourceError } from './hf-parquet.mjs';

export const ROWS = 'https://datasets-server.huggingface.co';

/** Throws unless this row is the chosen person. */
export function matchPerson(edition, member, row) {
  const { uuid, sex, age, occupation, region } = edition.columns;
  const want = { [uuid]: member.uuid, [sex]: member.sex, [age]: member.age, [occupation]: member.occupation, [region]: member.region };
  const wrong = Object.keys(want).filter((k) => String(row[k] ?? '') !== String(want[k] ?? ''));
  if (wrong.length) throw new SourceError('mismatch', `행 ${member.globalRow} 의 값이 명단과 다름: ${wrong.join(', ')}`);
}

/** Code "rows" means the service cannot serve this row at this commit (read the file instead); "mismatch" means it served another person. */
export async function fetchRow(client, { edition, sha, rows = ROWS }, member) {
  const query = new URLSearchParams({ dataset: edition.dataset, config: edition.config, split: edition.split, offset: member.globalRow, length: 1 });
  let answer;
  try {
    answer = await client.json(`${rows}/rows?${query}`);
  } catch (e) {
    if (['http', 'network'].includes(e.code)) throw new SourceError('rows', `행 조회 불가: ${e.message}`);
    throw e;
  }
  const revision = answer.headers.get('x-revision');
  if (revision !== sha) throw new SourceError('rows', `행 조회가 다른 커밋을 돌려줌(x-revision ${revision}, 고정 ${sha})`);
  const got = answer.data.rows?.[0];
  if (!got?.row) throw new SourceError('rows', `행 ${member.globalRow} 이 응답에 없음`);
  if (got.truncated_cells?.length) throw new SourceError('rows', `행 ${member.globalRow} 의 본문이 잘려서 옴`);
  if (got.row_idx !== member.globalRow) throw new SourceError('mismatch', `행 번호가 다름(요청 ${member.globalRow}, 응답 ${got.row_idx})`);
  matchPerson(edition, member, got.row);
  return got.row;
}
