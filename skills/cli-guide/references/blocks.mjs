// 문서의 명령을 글자 그대로 뽑음. 실제로 실행해 확인할 때 옮겨 적지 않으려고 씀
import { Fail, has } from './common.mjs';
import { readGuide } from './guide.mjs';
import { nodes } from './parse.mjs';
import { bare } from './prose.mjs';
import { keyOf } from './record.mjs';
import { extOf } from './script.mjs';
import { expand, fault, fill, isBlank, keysIn } from './values.mjs';

function given(doc, sets) {
  const out = {};
  for (const s of sets ?? []) {
    const [, k, v] = /^(\w+)=(.*)$/s.exec(s) ?? [];
    if (!k || !has(doc.inputs, k)) throw new Fail(2, `모르는 입력란: ${s}`, `이름=값. 이름은 ${Object.keys(doc.inputs).join(', ')}`);
    const why = fault(doc.inputs[k].spec, v);
    if (why) throw new Fail(2, `${k} 의 값이 틀림(받은 값 "${v}"): ${why}`);
    // Git Bash 는 / 로 시작하는 값을 C:/.../Git/... 으로 바꿔 넘김
    if (process.env.MSYSTEM && !process.env.MSYS_NO_PATHCONV && doc.inputs[k].value.startsWith('/') && /^[A-Za-z]:\//.test(v)) throw new Fail(2, `${k} 의 값을 Git Bash 가 바꿨을 수 있음(받은 값 "${v}")`, '명령 앞에 MSYS_NO_PATHCONV=1 을 붙여 다시 돌림');
    out[k] = v;
  }
  return out;
}

const nameOf = (doc, x) => expand(doc, bare(x?.name ?? ''));

// 다른 입력란을 따라온 값도 제 종류에 맞는지 봄
function followed(doc, vals) {
  for (const [k, d] of Object.entries(doc.inputs)) {
    const why = isBlank(vals[k]) ? '' : fault(d.spec, vals[k]);
    if (why) throw new Fail(2, `${k} 의 값이 틀림(${d.from ? `${d.from[0]} 을 따라온 값 ` : ''}"${vals[k]}"): ${why}`, `--set ${k}=값 으로 따로 줌`);
  }
}

export function listBlocks(dir, { set, only }) {
  const doc = readGuide(dir), vals = fill(doc, given(doc, set)), out = [];
  if (doc.problems.some((p) => p.level === 'error')) throw new Fail(1, '원고에 고칠 것이 있음', 'check 로 목록을 보고 고침');
  followed(doc, vals);
  const repos = Object.entries(doc.inputs).filter(([k, d]) => d.spec.kind === 'repo' && !isBlank(vals[k])).map(([k]) => vals[k]);
  for (const { place, step, node } of nodes(doc)) {
    if (node.t !== 'cmd' || node.shell === 'output') continue;
    const missing = keysIn(doc, node.body).filter((k) => isBlank(vals[k]));
    out.push({ n: out.length + 1, line: node.line, place: nameOf(doc, place), step: nameOf(doc, step), lang: node.lang, ext: extOf(node.lang), shell: node.label, key: keyOf(doc, node), repos, where: expand(doc, node.where, vals), missing, text: expand(doc, node.body, vals) });
  }
  return only === undefined ? out : [pick(out, only)];
}

function pick(out, only) {
  const one = out.find((b) => String(b.n) === only);
  if (!one) throw new Fail(2, `${only} 번 명령 칸이 없음. 1 부터 ${out.length} 까지`);
  if (one.missing.length) throw new Fail(1, `값이 없는 입력란: ${one.missing.join(', ')}`, '--set 이름=값 을 붙임');
  return one;
}
