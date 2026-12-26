// run.mjs 의 기록이 기대와 같은지 따로 판정함. 빠진 단계, 잘린 기록, 허용하지 않은 건너뜀이 통과로 보이지 않게 함
// 쓰기: node judge.mjs <결과 폴더> <작업 이름(expect.json 의 jobs)> <arm64|x64> [깐 블렌더의 판]
// 끝 줄 JUDGE PASS <단계 수> 또는 JUDGE FAIL <문제 수>. 표는 $GITHUB_STEP_SUMMARY 가 있으면 거기에도 적음
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), [out, job, arch, blender] = process.argv.slice(2);
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const EXPECT = JSON.parse(read(path.join(HERE, 'expect.json')));
const ALLOW = read(path.join(HERE, 'skip-allow.txt')).split('\n').filter((l) => l && !l.startsWith('#')).map((l) => { const [step, kind, name, why] = l.split('\t'); return { step, kind, name, why }; });
const COUNTS = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'];

/** TAP 을 읽음. 끝의 요약과 계획이 없으면 그 값이 null 이라 잘린 것이 드러남 */
function readTap(text) {
  const last = (re) => [...text.matchAll(re)].at(-1)?.[1], num = (v) => (v === undefined ? null : Number(v));
  const row = (m) => ({ top: !m[1], ok: !m[2], name: m[3].replace(/\\([\\#])/g, '$1'), mark: m[4] ?? '', why: m[5] ?? '' });
  const rows = [...text.matchAll(/^( *)(not )?ok \d+ - (.*?)(?: # (SKIP|TODO)(?: (.*))?)?$/gm)].map(row);
  return { rows, plan: num(last(/^1\.\.(\d+)$/gm)), ...Object.fromEntries(COUNTS.map((k) => [k, num(last(new RegExp(`^# ${k} (\\d+)$`, 'gm')))])) };
}
const tapOf = (step) => { const text = read(path.join(out, `${step}.tap`)); return text === null ? null : readTap(text); };

function countFaults(t, want) {
  const bad = [], top = t.rows.filter((r) => r.top).length;
  if (t.plan === null || t.tests === null || t.pass === null) return ['기록이 잘림: 계획이나 요약이 없음'];
  if (t.plan !== top) bad.push(`기록이 잘림: 계획 ${t.plan}, 적힌 줄 ${top}`);
  if (!t.tests || !t.pass) bad.push('돈 시험이 없음');
  if (t.fail || t.cancelled || t.todo) bad.push(`실패 ${t.fail}, 취소 ${t.cancelled}, 할 일 ${t.todo}`);
  if (t.pass + t.fail + t.cancelled + t.skipped + t.todo !== t.tests) bad.push(`요약의 합이 시험 ${t.tests} 가 아님`);
  for (const k of ['tests', 'skipped']) if (want[k] !== undefined && t[k] !== want[k]) bad.push(`${k === 'tests' ? '시험' : '건너뜀'} ${t[k]}, 기대 ${want[k]}`);
  return bad;
}

function skipFaults(step, t) {
  const allow = ALLOW.filter((a) => a.step === step), skips = t.rows.filter((r) => r.mark === 'SKIP'), bad = [];
  if (skips.length !== (t.skipped ?? 0)) bad.push(`건너뜀 줄 ${skips.length}, 요약 ${t.skipped}`);
  for (const s of skips) if (!allow.some((a) => a.name === s.name)) bad.push(`허용하지 않은 건너뜀: ${s.name}: ${s.why}`);
  for (const a of allow) {
    const seen = t.rows.filter((r) => r.name === a.name), skipped = seen.some((r) => r.mark === 'SKIP');
    if (!seen.length) bad.push(`허용 목록의 시험이 기록에 없음: ${a.name}`);
    else if (a.kind === 'os' && !skipped) bad.push(`허용 목록에 있는데 돌았음. 목록에서 뺌: ${a.name}`);
    else if (a.kind.startsWith('again:') && skipped && !tapOf(a.kind.slice(6))?.rows.some((r) => r.name === a.name && r.ok && !r.mark)) bad.push(`${a.kind.slice(6)} 에서도 돌지 않음: ${a.name}`);
  }
  return bad;
}

/** 목록의 파일이 모두 시작하고 끝났는지 */
function fileFaults(step, files) {
  if (!files?.length) return ['돌릴 파일의 목록이 없음'];
  const lines = (read(path.join(out, `${step}.files.jsonl`)) ?? '').split('\n').slice(0, -1).map((l) => JSON.parse(l));
  const ended = lines.filter((l) => l.end).map((l) => l.end), lost = files.filter((f) => !ended.some((e) => e === f || e.endsWith(`/${f}`)));
  return lost.length ? [`끝나지 않은 시험 파일 ${lost.length}개: ${lost.slice(0, 10).join(', ')}`] : [];
}

function tapFaults(row, want) {
  const t = tapOf(row.step);
  if (!t) return { note: '', bad: ['TAP 이 없음'] };
  const cannot = ALLOW.filter((a) => a.step === row.step && a.kind === 'cannot' && t.rows.some((r) => r.name === a.name && r.mark === 'SKIP')).length;
  const note = `시험 ${t.tests}, 통과 ${t.pass}, 건너뜀 ${t.skipped}${cannot ? `. **이 러너로 시험하지 않음 ${cannot}**` : ''}${want.files ? `, 파일 ${row.files?.length}` : ''}`;
  const fails = t.rows.filter((r) => !r.ok).map((r) => `실패: ${r.name}`);
  return { note, bad: [...countFaults(t, want), ...skipFaults(row.step, t), ...(want.files ? fileFaults(row.step, row.files) : []), ...fails.slice(0, 30)] };
}

function lineFaults(row, want) {
  const lines = (read(path.join(out, `${row.step}.log`)) ?? '').split('\n').map((l) => l.trimEnd()), n = (re) => lines.filter((l) => re.test(l)).length, bad = [];
  const ok = n(/^OK /), ends = lines.filter((l) => l === want.end).length;
  if (ends !== 1) bad.push(`끝 표지 ${want.end} 가 ${ends}번`);
  if (want.ok !== null && ok !== want.ok) bad.push(`확인 ${ok}, 기대 ${want.ok}`);
  return { note: want.ok ? `확인 ${ok}` : want.end, bad: [...bad, ...lines.filter((l) => /^(BAD |FAIL: |SAFARI-UNAVAILABLE|\S+-FAIL)/.test(l)).slice(0, 30)] };
}

function judgeStep(name, rows) {
  const want = EXPECT.steps[name], mine = rows.filter((r) => r.step === name);
  if (mine.length !== 1) return { name, note: '', bad: [mine.length ? `기록이 ${mine.length}번` : '돌지 않음'] };
  const [row] = mine, { note, bad } = (want.end ? lineFaults : tapFaults)(row, want);
  if (row.code !== 0 || row.timedOut) bad.unshift(`끝 코드 ${row.code}${row.signal ? `, 신호 ${row.signal}` : ''}${row.timedOut ? ', 상한을 넘겨 끝냄' : ''}${row.error ? `, ${row.error}` : ''}`);
  return { name, note, secs: row.secs, bad };
}

function setupFaults(head) {
  const bad = [], tools = (read(path.join(out, 'tools.tsv')) ?? '').split('\n').filter(Boolean).map((l) => l.split('\t'));
  if (head.arch !== arch) bad.push(`러너의 칩 ${head.arch}, 기대 ${arch}`);
  if (!tools.length) bad.push('깐 도구의 기록(tools.tsv)이 없음');
  const said = tools.find((t) => t[0] === 'blender')?.[1];
  if (job === 'blender' && (!blender || !new RegExp(`^Blender ${blender.replaceAll('.', '\\.')}( |$)`).test(said ?? ''))) bad.push(`블렌더의 판: ${said}, 기대 ${blender}`);
  return { name: '러너와 도구', note: `${head.arch}, node ${head.node}${blender ? `, ${said}` : ''}`, bad };
}

function main() {
  const names = EXPECT.jobs[job];
  if (!names || !['arm64', 'x64'].includes(arch)) { console.error('쓰기: node judge.mjs <결과 폴더> <작업 이름> <arm64|x64> [블렌더의 판]'); return 2; }
  const [head = {}, ...rows] = (read(path.join(out, 'results.jsonl')) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const extra = rows.filter((r) => !names.includes(r.step)).map((r) => ({ name: r.step, note: '', bad: ['기대표에 없는 단계'] }));
  const all = [setupFaults(head), ...names.map((n) => judgeStep(n, rows)), ...extra], faults = all.reduce((n, s) => n + s.bad.length, 0);
  const cell = (s) => String(s).replace(/[|\n]/g, ' ').slice(0, 400);
  const table = [`### ${job} ${arch}${blender ? ` 블렌더 ${blender}` : ''}`, '', '| 단계 | 판정 | 초 | 내용 |', '|---|---|---|---|', ...all.map((s) => `| ${s.name} | ${s.bad.length ? '실패' : '통과'} | ${s.secs ?? ''} | ${cell(s.note)} |`), '',
    ...all.flatMap((s) => s.bad.map((b) => `- ${s.name}: ${cell(b)}`)), ''].join('\n');
  const end = faults ? `JUDGE FAIL ${faults}` : `JUDGE PASS ${names.length}`;
  fs.writeFileSync(path.join(out, 'judge.md'), `${table}\n${end}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n${end}\n`);
  console.log(`${table}\n${end}`);
  return faults ? 1 : 0;
}
process.exitCode = main();
