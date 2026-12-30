// ~/ 로 시작하는 경로가 명령에서 홈으로 풀리는 자리인지. bash 는 따옴표 밖의 낱말 첫 글자일 때만 풀고, 아니면 ~ 라는 이름의 폴더로 감
import { nodes } from './parse.mjs';
import { reachesInner, scan } from './quotes.mjs';
import { REF, refAt } from './values.mjs';

const STARTS = /(?:^|[\s;&|()<>]|(?:^|\s)\w+=)$/, REMOTE = /(?:^|[\s;&|(])(?:scp|rsync|sftp)\s[^\n;|&]*:$/;

function unfolds(body, seen, at) {
  const before = body.slice(0, at), state = seen.states[at];
  if (state === '#' || REMOTE.test(before)) return true;
  if (!state) return STARTS.test(before);
  // ssh 서버 "cd ~/x" 는 안쪽 셸이 풂
  return /^["']$/.test(state) && reachesInner(body, seen, at) && STARTS.test(before.replace(/["']$/, ' '));
}

// 돌려주는 것: { key, node } 목록. path 입력란이 풀리지 않는 자리에 쓰인 곳
export function flatUses(doc) {
  const out = [];
  for (const { node } of nodes(doc)) {
    if (node.t !== 'cmd' || node.shell === 'output') continue;
    const seen = scan(node.body, node.shell);
    for (const m of node.body.matchAll(REF)) {
      const { key, f } = refAt(doc, m[0]);
      if (!f && doc.inputs[key]?.spec.kind === 'path' && !(node.shell === 'bash' && unfolds(node.body, seen, m.index))) out.push({ key, node });
    }
  }
  return out;
}

export const isHome = (v) => v.startsWith('~/');

// 풀리지 않는 자리에 쓰인 입력란은 화면과 --set 에서도 ~ 를 받지 않음. 기본값이 ~ 면 check 가 알림
export function markFlat(doc) {
  for (const { key } of flatUses(doc)) if (!isHome(doc.inputs[key].value)) doc.inputs[key].spec.flat = true;
}
