// 자료 원천을 여는 한 곳. 명령은 원천의 종류를 모르고 아래 모양만 쓴다. 원천의 종류에 따른 분기는 이 파일에만 둔다.
//
//   scope       { kind, bundleSha256, sourceRows, totalRows }
//               원천의 종류(network, import, attached), 묶음의 해시, 여기서 읽을 수 있는 행 수, 데이터셋 전체 행 수
//   check()                                      자료가 등록표와 다르면 던짐
//   people(seed)                                 사람 목록을 단계별로 냄: [{ globalRow, age, sex, occupation, region }]
//   occupations()                                직업 값의 목록. 원천의 일부만 읽을 수 있음(읽은 행 수는 목록의 길이)
//   addUuids(members)                            뽑은 사람에게 uuid 를 붙임
//   textPlan(members)                            본문을 읽는 데 드는 양을 알리는 글
//   readTexts(waiting, save)                     본문을 읽어 명단과 대조한 뒤 save({ member, ... }, row). 읽은 것은 멈춰도 남음
//   place(globalRow)                             { file, row }: 전역 행 번호가 든 파일과 파일 안 행 번호. 부르는 쪽이 계산하지 않음
import { findBundle, idOf, openBundle } from './bundle.mjs';
import { SourceError } from './hf-parquet.mjs';
import { openGate } from './net-env.mjs';
import { openNetwork } from './source-network.mjs';

export const usesNetwork = (edition) => edition.origin.kind === 'network';

/** 원천의 이름. 예: 네트워크, 동봉 한국판 묶음 0123456789ab */
export function nameOf({ kind, bundleSha256 }, edition) {
  if (kind === 'network') return '네트워크';
  return `${kind === 'attached' ? `동봉 ${edition.name}판` : '등록한'} 묶음 ${idOf(bundleSha256)}`;
}

/** 저장하거나 승인한 원천이 묶음이면 그 묶음을 붙인다. 묶음이 없어졌으면 다른 것으로 바꾸지 않고 멈춘다. */
export function withBundle(ctx, edition) {
  if (usesNetwork(edition) || edition.bundle) return edition;
  const bundle = findBundle(ctx, edition.origin.bundleSha256);
  if (!bundle) throw new SourceError('bundle', `${nameOf(edition.origin, edition)} 이 없음. use ${edition.country} 를 다시 실행해 원천을 정할 것`);
  if (bundle.split !== edition.split) throw new SourceError('usage', `묶음 ${bundle.id} 의 분할은 ${bundle.split}. 다른 분할은 use ${edition.country} --split ${edition.split} --source network 로 원천을 바꿀 것`);
  return { ...edition, origin: bundle.edition.origin, bundle };
}

/** edition.origin 이 정한 원천. rule 은 규칙 묶음에서만 본다(lib/bundle.mjs). */
export async function openSource(ctx, edition, rule) {
  if (!usesNetwork(edition)) return openBundle(withBundle(ctx, edition), rule);
  openGate(ctx);
  return openNetwork({ client: ctx.client, hosts: ctx.hosts, out: ctx.out, limit: ctx.fileLimit }, edition);
}
