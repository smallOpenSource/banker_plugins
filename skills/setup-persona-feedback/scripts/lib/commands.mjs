// The commands of persona-source.mjs. That file is the entry and describes them; it loads this one on a Node that can run it.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { hasHangulFont, loadDriver } from './browser.mjs';
import { ATTACHED_DIR, bundleFiles, readBundle, removeBundle, saveBundle } from './bundle.mjs';
import { editionFor, EXPORT_HELP, goesOn, hubInfo, sample, tellCautions, useEdition, verify } from './editions.mjs';
import { exportBundle } from './export.mjs';
import { createClient, HUB, SourceError } from './hf-parquet.mjs';
import { CERTIFICATE_HELP, certificatePlan, openGate, proxiesOf, runAgain, trySystemCertificates } from './net-env.mjs';
import { nodeProblem } from './node-version.mjs';
import { getEdition, isCommit, isNonWorker, isObject, isOrigin, licenseUrlOf, loadRegistry, readJson, readSource, removeFile, sameOrigin, savedEdition, settingsFiles, urlOf, withSplit, writeFile, writeJson } from './registry.mjs';
import { canonicalJson, checkRule, isPartial, readRules, ruleSha256, shortageText, uuidListSha256, withDefaults } from './sampler.mjs';
import { changesText, creditLines, nameOf, openSource, usesNetwork, withBundle } from './source.mjs';
import { FILE_LIMIT, megabytes } from './source-network.mjs';
import { isUnattended } from './unattended.mjs';
import { vendorIntact } from './vendor-hash.mjs';

const ENTRY = fileURLToPath(new URL('../persona-source.mjs', import.meta.url));
const EXIT = { usage: 2, file: 2, unchecked: 2, vendor: 3, network: 3, http: 3, 'rate-limited': 3, certificate: 3, budget: 3 }; // others: 1
// panel.mjs of persona-feedback-ui reads this line.
const transferText = ({ requests, bytes, retries, limited }) => `전송: 요청 ${requests}회, ${megabytes(bytes)} MB, 재시도 ${retries}회, 429 응답 ${limited}회`;

/* ---------- commands ---------- */

const FILE_HOST = '파일 이동 주소';
// Each network source by itself: [name, what is wrong or null, its kind]. A certificate failure ends the command (see main).
async function sourceProblems(ctx) {
  const { hub, rows } = ctx.hosts;
  const edition = getEdition(ctx.registry, 'Korea');
  const file = `${hub}/datasets/${edition.dataset}/resolve/${edition.sha}/data/train-00000-of-00009.parquet`;
  const checks = [
    [new URL(hub).host, async () => (await hubInfo(ctx, edition, edition.sha)).sha === edition.sha],
    [FILE_HOST, async () => Buffer.from((await ctx.client.get(file, { range: 'bytes=0-3' })).body).toString('latin1') === 'PAR1'],
    ...(rows ? [[new URL(rows).host, async () => Boolean((await ctx.client.json(`${rows}/rows?dataset=${edition.dataset}&config=default&split=train&offset=0&length=1`)).data.rows?.length)]] : []),
  ];
  return Promise.all(checks.map(async ([name, check]) => {
    try {
      return (await check()) ? [name, null] : [name, '다른 내용을 돌려줌(프록시나 로그인 화면일 수 있음)', 'content'];
    } catch (e) {
      if (!(e instanceof SourceError) || e.code === 'certificate') throw e;
      return [name, e.message, kindOf(e)];
    }
  }));
}

const PROXY_KINDS = { account: 'proxy-account', refused: 'proxy-refused', unreachable: 'proxy' };
function kindOf({ code, status, proxy }) {
  if (proxy) return PROXY_KINDS[proxy];
  if (code === 'rate-limited') return 'limited';
  if (status >= 500) return 'server';
  if (status >= 400) return 'refused';
  return code === 'network' ? 'unreachable' : 'content';
}

const SUMMARY = {
  offline: ['오프라인이라', '프록시나 방화벽도 원인일 수 있음'],
  sandbox: ['sandbox 가 네트워크를 막아', '승인을 받아 sandbox 밖에서 다시 실행'],
  unreachable: ['닿지 못해', '이 주소만 방화벽이나 프록시가 막는지 확인'],
  proxy: ['프록시에 닿지 못해', '프록시 변수의 주소와 포트를 확인'],
  'proxy-account': ['프록시 인증이 안 되어', '프록시 변수의 계정을 확인'],
  'proxy-refused': ['프록시가 막아', '프록시 관리자에게 이 주소의 허용을 확인'],
  limited: ['요청 제한 때문에', '몇 분 뒤 다시 실행'],
  server: ['서버 오류 때문에', '잠시 뒤 다시 실행'],
  refused: ['서버가 요청을 거절해', '차단이나 없는 주소일 수 있음'],
  content: ['다른 내용을 돌려받아', '로그인 화면이나 차단 화면일 수 있음'],
};
// One line for each kind of failure. "Offline" only when nothing at all was reached.
function summaryLines(ctx, problems, bundles) {
  const down = problems.filter(([, problem]) => problem);
  const none = down.length === problems.length && down.every(([, , kind]) => kind === 'unreachable');
  const everywhere = ctx.env.CODEX_SANDBOX_NETWORK_DISABLED === '1' ? 'sandbox' : 'offline';
  const kinds = new Map();
  for (const [name, , kind] of down) {
    const key = none ? everywhere : kind;
    kinds.set(key, [...(kinds.get(key) ?? []), name]);
  }
  const effect = bundles ? '네트워크를 쓰지 않음' : '설치하지 않음';
  return [...kinds].map(([key, names]) => `${SUMMARY[key][0]} ${effect}(필요한 것: ${names.join(', ')}). ${SUMMARY[key][1]}`);
}

// 읽을 수 있는 묶음의 수. 읽지 못하는 묶음은 까닭을 알리고 세지 않는다.
function checkBundles(ctx, say) {
  let usable = 0;
  for (const f of bundleFiles(ctx)) {
    try {
      say(true, bundleText(readBundle(ctx, f.file, f.kind)));
      usable++;
    } catch (e) {
      ctx.out(`알림: ${e.message}${f.kind === 'attached' ? '. 스킬을 다시 설치할 것' : ''}`);
    }
  }
  return usable;
}

// null when the network cannot even be asked and there is a bundle to go on with.
async function askNetwork(ctx, bundles) {
  try {
    openGate(ctx);
    return await sourceProblems(ctx);
  } catch (e) {
    trySystemCertificates(ctx, e);
    if (!bundles || !['network', 'certificate', 'unchecked'].includes(e.code)) throw e;
    ctx.out(`알림: 네트워크를 쓰지 않음. ${e.message}${e.code === 'certificate' ? `. ${CERTIFICATE_HELP}` : ''}`);
    return null;
  }
}

const GO_ON = '네트워크 없이 계속할 수 있음. use 가 묶음을 고름';

// What `use` and `fetch` cannot do without the network, and what can be done instead.
function tellWayOut(ctx, problems, bundles) {
  if (bundles) ctx.out(GO_ON);
  else ctx.out(`${EXPORT_HELP}하면 네트워크 없이 쓸 수 있음`);
  for (const line of summaryLines(ctx, problems, bundles)) ctx.out(line);
}

/** With a bundle at hand a network that fails is a notice; without one it ends the preparation. */
async function checkSources(ctx, say, bundles) {
  if (ctx.env.CODEX_SANDBOX_NETWORK_DISABLED === '1') ctx.out('Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)');
  const problems = await askNetwork(ctx, bundles);
  if (!problems) return ctx.out(GO_ON);
  const needed = problems.slice(0, 2); // `use` does not need the row service, and `fetch` reads the files when it is down
  for (const p of problems) {
    const [what, problem] = p;
    if (!problem) say(true, what);
    else if (bundles) ctx.out(`알림: ${what}: ${problem}`);
    else say(false, `${what}: ${problem}`, needed.includes(p) ? 3 : 0);
  }
  tellNext(ctx, problems, needed.some(([, problem]) => problem), bundles);
}

function tellNext(ctx, problems, isBlocked, bundles) {
  if (!ctx.hosts.rows) ctx.out('확인 안 함: 행 조회. HF_ENDPOINT 만 있어 본문은 파일에서 읽음');
  if (isBlocked) tellWayOut(ctx, problems, bundles);
  else if (problems[2]?.[1]) ctx.out(`${problems[2][0]} 없이도 use 는 계속할 수 있음. 본문은 고정한 커밋의 파일에서 읽음. 한 번에 ${ctx.fileLimit / 1e6} MB 까지 받고, 남으면 fetch 를 다시 실행해 이어받음`);
}

function checkSettings(ctx, say) {
  const files = settingsFiles(ctx);
  if (!files.length) return;
  try {
    readSource(ctx);
    say(true, `설정 파일 ${files.join(', ')}`);
  } catch (e) {
    if (e.code !== 'file') throw e;
    say(false, e.message, 2);
  }
}

// Without one the Hangul of a screen is not in its pictures, and the UI skill stops at its first step.
function tellFont(ctx) {
  const has = ctx.hasHangulFont();
  if (has === null) ctx.out('확인 못 함: 한글 글꼴(fc-list 가 없음). persona-feedback-ui 가 화면을 열 때 다시 확인함');
  else if (!has) ctx.out('알림: 한글 글꼴 없음. 화면의 한글이 그림에 나오지 않아 persona-feedback-ui 가 멈춤. 설치: Rocky, RHEL, Fedora 는 sudo dnf install -y google-noto-sans-cjk-ttc-fonts, Ubuntu, Debian 은 sudo apt-get install -y fonts-noto-cjk');
}

async function doctor(ctx) {
  let worst = 0;
  const say = (ok, text, code) => {
    if (!ok) worst = Math.max(worst, code);
    ctx.out(`${ok ? '정상' : '실패'}: ${text}`);
  };
  const node = nodeProblem(ctx.nodeVersion);
  say(!node, node ?? `Node ${ctx.nodeVersion}`, 1);
  say(true, '동봉 hyparquet 1.35.3 해시'); // main() stops before this when it differs
  checkSettings(ctx, say);

  const driver = await ctx.loadDriver();
  const browser = driver?.findBrowser();
  if (!driver) ctx.out('확인 못 함: 브라우저. persona-feedback-ui 스킬을 찾지 못함');
  else say(browser, browser ? `브라우저 ${browser}` : '브라우저 없음. setup-playwright 로 설치하거나 CHROME 에 실행 파일을 지정', 1);
  tellFont(ctx);
  await checkSources(ctx, say, checkBundles(ctx, say));
  return worst;
}

const ruleText = (r) => `${r.audience} ${r.bands.map((b) => b.join('-')).join('/')}세${r.occupations.length ? `, 직업 ${r.occupations.map((o) => o.value).join('/')}` : ''}`;
function bundleText({ kind, id, country, split, people, totalRows, sha, rules }) {
  return `${kind === 'attached' ? '동봉' : '등록한'} 묶음 ${id}: ${country} ${split}, ${people.length}명(전체 ${totalRows}행), 커밋 ${sha.slice(0, 7)}, ${rules.length ? `규칙 묶음(${rules.map(ruleText).join('; ')})` : '국가 묶음'}`;
}

// The last line of `list` while no default is saved, so that whoever is about to ask has read it. It says nothing when a
// person may be there: the skill asks then.
const NOBODY = new Map([
  [true, '물을 수 없는 실행: 답할 사람이 없으니 묻지 않음. 정한 국가가 없으면 use Korea --default 를 실행'],
  [null, '물을 수 있는 실행인지 모름: 정한 국가가 없으면 한 번만 묻고, 답 없이 턴을 끝내게 되면 use Korea --default 를 실행'],
]);

// The last lines of `use` and `list`: the credit of each checked edition, for the source its people come from now.
function tellCredits(ctx, countries) {
  const source = readSource(ctx);
  const checked = countries.filter((c) => savedEdition(source, c));
  for (const country of checked) {
    const { sha, split, origin } = savedEdition(source, country);
    try {
      const edition = withBundle(ctx, { ...withSplit(getEdition(ctx.registry, country), split), sha, origin });
      for (const line of creditLines(ctx.registry, edition)) ctx.out(line);
    } catch (e) {
      if (!(e instanceof SourceError)) throw e;
      ctx.out(`${country} 의 출처 글을 내지 못함: ${e.message}`);
    }
  }
  if (checked.length) ctx.out('[지금 할 일] 출처를 적거나 알릴 때는 쓰는 국가의 "[출처 글" 과 "[출처 글 끝]" 사이를 글자 그대로 옮김. 다른 원천이나 assets/README.md 의 설명을 섞지 않음. 원천을 바꾸면 list 를 다시 실행해 새 글을 씀');
}

function list(ctx) {
  const source = readSource(ctx);
  for (const [country, e] of Object.entries(ctx.registry.editions)) {
    const saved = savedEdition(source, country);
    const marks = [source.defaultCountry === country && '기본', e.optional && '선택 데이터', saved ? `확인함 ${saved.sha.slice(0, 7)} ${saved.verifiedAt}, 원천 ${nameOf(saved.origin, e)}` : '확인 전'].filter(Boolean);
    ctx.out(`${country} (${e.name}, ${e.language}): ${marks.join(', ')}; ${e.license}; 비근로자 값 ${e.nonWorker ? '확인' : '미확인'}`);
    for (const c of [...e.notices, ...e.caveats]) ctx.out(`  - ${c}`);
  }
  checkBundles(ctx, (_, line) => ctx.out(line));
  tellCredits(ctx, Object.keys(ctx.registry.editions));
  const nobody = source.defaultCountry ? null : NOBODY.get(isUnattended(ctx.env));
  if (nobody) ctx.out(nobody);
  return 0;
}

async function occupations(ctx, country, { find = '', out }) {
  const edition = await editionFor(ctx, country);
  const source = await openSource(ctx, edition);
  const values = await source.occupations();
  const { totalRows } = source.scope;
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const shown = [...counts].filter(([v]) => String(v).includes(find)).sort((a, b) => b[1] - a[1]);
  const lines = [`${edition.country}: ${values.length}/${totalRows}행 조회, 직업 값 ${counts.size}종${find ? `, "${find}" 포함 ${shown.length}종` : ''}. 비근로자 값 ${edition.nonWorker ? '확인' : '미확인'}`,
    ...shown.map(([value, n]) => `${n}\t${value}${isNonWorker(edition, value) ? '\t비근로자' : ''}`)];
  if (values.length < totalRows) lines.unshift(`일부 행만 조회한 목록(원천: ${nameOf(source.scope, edition)}). 인원은 전체의 수가 아니고, 드문 직업은 데이터에 있어도 빠질 수 있음`);
  if (out) writeFile(out, `${lines.join('\n')}\n`); // not by `>` of the shell: PowerShell 5.1 would write UTF-16
  for (const line of out ? [...lines.slice(0, lines.length - shown.length), `저장: ${out}`] : lines) ctx.out(line);
  return 0;
}

const isPeople = (list) => Array.isArray(list) && list.every((m) => typeof m?.uuid === 'string' && Number.isInteger(m.globalRow));
const isShortage = (list) => Array.isArray(list) && list.every((s) => isObject(s) && Number.isInteger(s.scannedRows) && Number.isInteger(s.sourceRows));
function readCandidates(file) {
  const list = readJson(file)?.candidates;
  const ok = Array.isArray(list) && list.every((c) => isObject(c?.rule) && isCommit(c.sha) && isOrigin(c.origin) && isShortage(c.shortage) && isPeople(c.members));
  if (!ok) throw new SourceError('file', `후보안 파일의 형식이 다름: ${file}`);
  return list;
}

// Every rule is checked before the first long reading, also whether a bundle made for other rules may serve it.
async function jobsOf(ctx, wanted, before) {
  const jobs = [];
  for (const c of wanted) {
    const edition = await editionFor(ctx, c.rule.country, c.rule.split);
    const rule = withDefaults(c.rule, edition);
    checkRule(rule, edition);
    const source = usesNetwork(edition) ? null : await openSource(ctx, edition, rule);
    const same = before.find((b) => isSamePlan(b, { rule, seed: c.seed, sha: edition.sha, origin: edition.origin }));
    jobs.push({ ...c, rule, edition, source, same });
  }
  if (jobs.some((j) => !j.source && !j.same)) openGate(ctx); // a second start must not repeat what is told below
  return jobs;
}

function tellStopped(ctx, id, shortage, out) {
  ctx.out(`후보안 ${id}: ${shortage.map(shortageText).join('; ')}`);
  ctx.out(`일부만 조회하고 멈춤. 끝난 후보안은 ${out} 에 있고, 같은 명령을 다시 실행하면 이어서 함`);
}

async function plan(ctx, { rules, out }) {
  const jobs = await jobsOf(ctx, readRules(readJson(rules)), existsSync(out) ? readCandidates(out) : []);
  const opened = new Map();
  const openOnce = async ({ edition, rule, source }) => {
    const key = `${edition.country} ${edition.split}`;
    if (!source && !opened.has(key)) opened.set(key, await openSource(ctx, edition, rule));
    return source ?? opened.get(key);
  };
  const done = [];
  for (const job of jobs) {
    const { id, recommended, seed, rule, edition, same } = job;
    const source = same ? null : await openOnce(job);
    const got = same ?? await sample(source, edition, rule, seed);
    done.push({ id, recommended: Boolean(recommended), rule, seed, sha: edition.sha, origin: same?.origin ?? source.scope, uuidListSha256: got.members.length ? uuidListSha256(got.members) : '', shortage: got.shortage, members: got.members });
    writeJson(out, { schemaVersion: 1, candidates: done });
    if (got.stopped) {
      tellStopped(ctx, id, got.shortage, out);
      throw got.stopped;
    }
    tellCandidate(ctx, edition, done.at(-1), got);
    if (source) ctx.out(`  본문: ${source.textPlan(got.members)}`);
  }
  for (const edition of new Map(jobs.map((j) => [j.edition.country, j.edition])).values()) tellCautions(ctx, edition);
  return 0;
}

// A list edited by hand is not the same: it is chosen again.
const isSamePlan = (b, { rule, seed, sha, origin }) => b.sha === sha && sameOrigin(b.origin, origin) && b.seed === seed && ruleSha256(b.rule) === ruleSha256(rule)
  && b.members.length > 0 && uuidListSha256(b.members) === b.uuidListSha256;

function tellCandidate(ctx, edition, { id, rule, origin, members, shortage, uuidListSha256: hash }, { unseen, notExcluded }) {
  const tiers = [1, 2, 3].map((t) => `${t}단계 ${members.filter((m) => m.tier === t).length}명`).join(', ');
  const idle = edition.nonWorker ? `${members.filter((m) => isNonWorker(edition, m.occupation)).length}명` : '값 미확인';
  ctx.out(`후보안 ${id}: ${edition.country} ${members.length}/${rule.size}명, ${tiers}, 비근로자 ${idle}, 명단 해시 ${hash}`);
  ctx.out(`  원천: ${nameOf(origin, edition)}, ${origin.sourceRows}/${origin.totalRows}행`);
  for (const s of shortage) ctx.out(`  부족 ${shortageText(s)}`);
  if (unseen?.length) ctx.out(`  조회한 행에서 규칙에 맞는 사람이 없던 직업 값: ${unseen.join(', ')}`);
  if (notExcluded?.length) ctx.out(`  조회한 행에 없어 아무도 빼지 못한 excludedOccupations 값: ${notExcluded.join(', ')}. occupations 명령으로 철자를 확인할 것`);
}

const pick = (row, columns) => Object.fromEntries(columns.map((c) => [c, typeof row[c] === 'bigint' ? Number(row[c]) : row[c]]));

function readCandidate(file, id) {
  const all = readCandidates(file);
  const c = all.find((x) => x.id === id);
  if (!c) throw new SourceError('usage', `후보안 ${id} 가 없음(있는 것: ${all.map((x) => x.id).join(', ')})`);
  if (!c.members.length || isPartial(c.shortage)) throw new SourceError('mismatch', `후보안 ${id} 는 일부만 조회한 상태. plan 을 다시 실행할 것`);
  if (uuidListSha256(c.members) !== c.uuidListSha256) throw new SourceError('mismatch', `후보안 ${id} 의 명단이 기록된 해시와 다름`);
  return c;
}

// What the panel's user has filled in, by position, when the panel in this folder is the same one.
function filledBefore(file, { revision, origin, ruleHash, uuids }) {
  const panel = existsSync(file) ? readJson(file) : null;
  const same = panel?.source?.revision === revision && isOrigin(panel.source.origin) && sameOrigin(panel.source.origin, origin) && panel.ruleSha256 === ruleHash
    && Array.isArray(panel.personas) && canonicalJson(panel.personas.map((p) => p?.uuid ?? null)) === canonicalJson(uuids);
  return same ? panel.personas : [];
}

function removeOld(file) {
  try {
    removeFile(file);
  } catch (e) {
    throw new SourceError('file', `이전 패널의 파일을 지울 수 없음: ${file} (${e.code})`);
  }
}

function removeOthers(folder, keep) {
  for (const name of readdirSync(folder).filter((n) => /^P\d+\.json$/.test(n) && !keep.has(n))) removeOld(join(folder, name));
}

// What an earlier, stopped run has saved: person's number -> text.
function savedBodies(people, sha) {
  const bodies = new Map();
  for (const p of people) {
    const saved = existsSync(p.file) ? readJson(p.file) : null;
    if (saved?.uuid === p.member.uuid && saved.revision === sha && isObject(saved.row)) bodies.set(p.pid, saved.row);
  }
  return bodies;
}

/** The texts of all these people. A run that stops keeps what it has got, and the next one goes on from there. */
async function readBodies(ctx, { source, people, edition, forget }) {
  const columns = [...Object.values(edition.columns), ...edition.text];
  const bodies = savedBodies(people, edition.sha);
  const save = ({ pid, member, file }, row) => {
    const kept = pick(row, columns);
    forget();
    writeJson(file, { schemaVersion: 1, id: pid, uuid: member.uuid, revision: edition.sha, globalRow: member.globalRow, row: kept }, 0o600);
    bodies.set(pid, kept);
  };
  try {
    await source.readTexts(people.filter((p) => !bodies.has(p.pid)), save);
  } catch (e) {
    ctx.out(`본문 ${bodies.size}/${people.length}명을 저장하고 멈춤${goesOn(e) ? '. 같은 명령을 다시 실행하면 이어서 함' : ''}`);
    throw e;
  }
  return bodies;
}

/** What a result has to say about the data: who made it, under which terms, and what was changed. */
function sourceRecord(ctx, edition, { seed, files, origin, people }) {
  const { dataset, sha, license, attribution, split, notices, caveats } = edition;
  return { dataset, revision: sha, url: urlOf(edition), license, licenseUrl: licenseUrlOf(ctx.registry, edition), attribution, notices, caveats,
    changes: changesText(withBundle(ctx, edition), people), split, seed, files, origin };
}

async function fetchPanel(ctx, { candidates, id, out }) {
  const { rule, seed, sha, origin, shortage, members } = readCandidate(candidates, id);
  const edition = { ...withSplit(getEdition(ctx.registry, rule.country), rule.split), sha, origin };
  checkRule(rule, edition);
  const source = await openSource(ctx, edition, rule);
  const panelFile = join(out, 'panel.json');
  const filled = filledBefore(panelFile, { revision: sha, origin, ruleHash: ruleSha256(rule), uuids: members.map((m) => m.uuid) });
  const people = members.map((member, i) => {
    const pid = `P${String(i + 1).padStart(2, '0')}`;
    return { pid, member, file: join(out, 'private', `${pid}.json`) };
  });
  const forget = () => { if (!filled.length) removeOld(panelFile); }; // another panel's list must not point at this panel's people
  const bodies = await readBodies(ctx, { source, people, edition, forget });
  const personas = people.map(({ pid, member }, i) => {
    const { age, sex, occupation, region } = member;
    return {
      id: pid, uuid: member.uuid, ...source.place(member.globalRow), globalRow: member.globalRow, tier: member.tier,
      facts: { age, sex, occupation, education: bodies.get(pid)[edition.columns.education] ?? '', region },
      summary: filled[i]?.summary ?? '', rawRef: `private/${pid}.json`, nameCheck: filled[i]?.nameCheck ?? null, assumptions: filled[i]?.assumptions ?? [],
    };
  });
  writeJson(panelFile, {
    schemaVersion: 1,
    source: sourceRecord(ctx, edition, { seed, origin, files: [...new Set(personas.map((p) => p.file))].sort(), people: personas.length }),
    ruleSha256: ruleSha256(rule),
    excludedGroups: [...(rule.workforce && edition.nonWorker ? [edition.nonWorker.label] : []), ...rule.excludedOccupations],
    shortage, personas,
  });
  removeOthers(join(out, 'private'), new Set(people.map((p) => `${p.pid}.json`)));
  ctx.out(`패널 ${personas.length}명 저장: ${panelFile}. 명단의 uuid, 행 번호, 인구 열이 모두 일치`);
  return 0;
}

function importBundle(ctx, [file], { remove }) {
  if (Boolean(file) === Boolean(remove)) throw new SourceError('usage', 'import: <파일> 이나 --remove <묶음 번호> 가운데 하나가 필요함');
  if (remove) {
    removeBundle(ctx, remove);
    ctx.out(`등록을 지움: ${remove}. 이 묶음을 쓰던 국가는 use <국가> 로 원천을 다시 정함`);
    return 0;
  }
  const { bundle, target } = saveBundle(ctx, file);
  ctx.out(`등록함: ${bundleText(bundle)}`);
  ctx.out(`저장: ${target}`);
  const known = getEdition(ctx.registry, bundle.country);
  if (known.sha !== bundle.sha) ctx.out(`묶음의 커밋 ${bundle.sha} 가 등록표의 커밋 ${known.sha} 와 다름. 이후 단계는 묶음의 커밋을 씀`);
  ctx.out(`쓰려면 use ${bundle.country} --source ${bundle.id}${bundle.rules.length ? ' --run <실행 폴더>. 정한 대상만 담은 묶음이라 실행 하나에만 씀' : ''}`);
  tellCautions(ctx, bundle.edition);
  return 0;
}

/* ---------- entry ---------- */

const text = { type: 'string' };
const flag = { type: 'boolean' };
const SOURCE = /^(network|[0-9a-f]{12}|[0-9a-f]{64})$/;
async function use(ctx, [country], { split, update, default: makeDefault, source }) {
  if (source && !SOURCE.test(source)) throw new SourceError('usage', 'use: --source 는 network 또는 list 에 나온 묶음 번호 12자리');
  if (update && source && source !== 'network') throw new SourceError('usage', 'use: --update 는 네트워크에서만 됨. 묶음의 커밋은 바꿀 수 없음');
  await useEdition(ctx, country, { split, update, makeDefault, source });
  return 0;
}

const COMMANDS = {
  doctor: { usage: '', does: 'Node, 동봉 코드, 설정 파일, 브라우저, 원천 세 곳을 확인', options: {}, run: doctor },
  list: { usage: '', does: '국가판과 이 PC 에서 확인한 내용을 보임', options: {}, run: list, offline: true },
  use: { usage: '<국가> [--split <분할>] [--update] [--default] [--source network|<묶음 번호>]', does: '국가판을 확인하고 원천과 함께 source.json 에 저장. --source 가 없으면 저장한 원천, 등록한 묶음, 네트워크, 동봉 묶음 순. --update 는 새 커밋으로 바꿈', args: 1, needs: '<국가>', options: { split: text, update: flag, default: flag, source: text }, run: use, last: (ctx, [country]) => tellCredits(ctx, [getEdition(ctx.registry, country).country]) },
  occupations: { usage: '<국가> [--find <글>] [--out <파일>]', does: '실제로 있는 직업 값과 인원을 보임. 일부 행만 조회함. --out 은 UTF-8 파일로 씀', args: 1, needs: '<국가>', options: { find: text, out: text }, run: (ctx, [c], o) => occupations(ctx, c, o) },
  plan: { usage: '--rules <파일> --out <파일>', does: '규칙마다 사람을 뽑아 후보안을 씀. 본문은 받지 않음', options: { rules: text, out: text }, required: ['rules', 'out'], run: (ctx, _, o) => plan(ctx, o) },
  fetch: { usage: '--candidates <파일> --id <후보안> --out <폴더>', does: '고른 후보안의 본문을 받아 panel.json 과 private/ 를 씀', options: { candidates: text, id: text, out: text }, required: ['candidates', 'id', 'out'], run: (ctx, _, o) => fetchPanel(ctx, o) },
  export: { usage: '<국가> [--split <분할>]|--rule <규칙 파일> [--people <인원>] --out <파일>', does: '네트워크 되는 PC 에서 고른 사람만 담은 묶음을 만듦. --rule 은 그 파일의 대상에 맞는 사람만 담음(인원은 규칙마다)', args: 1, options: { rule: text, split: text, people: text, out: text }, required: ['out'], run: exportBundle },
  import: { usage: '<파일>|--remove <묶음 번호>', does: 'export 로 만든 묶음을 대조하고 이 PC 에 등록하거나, 등록을 지움', args: 1, options: { remove: text }, run: importBundle, offline: true },
  verify: { usage: '[<국가>]', does: '같은 시드는 같은 명단, 다른 시드는 다른 명단인지 확인', args: 1, options: {}, run: (ctx, [c]) => verify(ctx, c) },
};

const usageOf = (name) => `사용법: node persona-source.mjs ${name} ${COMMANDS[name].usage}`.trimEnd();
const HELP = `사용법: node persona-source.mjs <명령> [인자]

명령
${Object.entries(COMMANDS).map(([name, { does }]) => `  ${name}: ${does}`).join('\n')}

모든 명령에 --run <실행 폴더> 를 줄 수 있음. 그 폴더의 source.json 도 읽고, 설정 폴더에 쓸 수 없으면 거기에 저장함
명령별 인자: node persona-source.mjs <명령> --help
종료 코드: 0 완료, 1 확인 실패, 2 사용법 또는 파일 오류, 3 동봉 코드 또는 네트워크 오류`;

function usageProblem(command, values, positionals) {
  const missing = (command.required ?? []).filter((k) => !values[k]).map((k) => `--${k}`);
  if (command.needs && !positionals.length) missing.push(command.needs);
  if (missing.length) return `${missing.join(', ')} 가 필요함`;
  return positionals.length > (command.args ?? 0) ? `모르는 인자 ${positionals.at(-1)}` : null;
}

function parse(argv) {
  const [name, ...rest] = argv;
  const command = Object.hasOwn(COMMANDS, name ?? '') ? COMMANDS[name] : null;
  if (!command) throw new SourceError('usage', `${name ? `모르는 명령: ${name}` : '명령이 필요함'} (가능: ${Object.keys(COMMANDS).join(', ')})`);
  let parsed;
  try {
    parsed = parseArgs({ args: rest, options: { run: text, help: { ...flag, short: 'h' }, ...command.options }, allowPositionals: true });
  } catch (e) {
    const arg = /'([^']+)'/.exec(e.message)?.[1] ?? '';
    throw new SourceError('usage', `${name}: ${e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? '모르는 인자' : '값이 잘못된 인자'} ${arg}\n${usageOf(name)}`);
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: `${usageOf(name)}\n${command.does}` };
  const wrong = usageProblem(command, values, positionals);
  if (wrong) throw new SourceError('usage', `${name}: ${wrong}`);
  return { command, values, positionals };
}

const again = (planned) => runAgain(planned, ENTRY, process.argv.slice(2));

/** The client of hf-parquet.mjs, which also counts the answers with 429 in its stats. */
export function countingClient({ fetchImpl = fetch, ...options } = {}) {
  const client = createClient({
    ...options,
    fetchImpl: async (...args) => {
      const res = await fetchImpl(...args);
      if (res.status === 429) client.stats.limited++;
      return res;
    },
  });
  client.stats.limited = 0;
  return client;
}
const defaults = () => ({
  env: process.env,
  nodeVersion: process.versions.node,
  client: countingClient({ proxies: proxiesOf(process.env), onRetry: (line) => process.stderr.write(`${line}\n`) }),
  fileLimit: FILE_LIMIT,
  registry: loadRegistry(),
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  vendorOk: vendorIntact,
  attachedDir: ATTACHED_DIR,
  again,
  loadDriver,
  hasHangulFont,
  withSystemCertificates() {
    const planned = certificatePlan({ env: process.env, flags: process.allowedNodeEnvironmentFlags, execArgv: process.execArgv });
    return planned && again(planned);
  },
});

const isFromMirror = (hub, { url, proxy }) => Boolean(hub) && hub !== HUB && Boolean(url?.startsWith(`${hub}/`)) && !proxy;

// A failure as an exit code, with what the user can do.
function report(ctx, e) {
  if (ctx.client.stats.requests) ctx.out(transferText(ctx.client.stats));
  ctx.err(`persona-source: ${e.message}`);
  if (e.code === 'certificate') ctx.err(CERTIFICATE_HELP);
  if (e.help) ctx.err(e.help);
  if (isFromMirror(ctx.hosts?.hub, e)) {
    ctx.err(`HF_ENDPOINT 의 미러가 답하지 않은 주소: ${e.url}. 이 주소에 답하지 않는 미러로는 읽을 수 없음. ${EXPORT_HELP}`);
  }
  return EXIT[e.code] ?? 1;
}

// A certificate failure outside `use` and `doctor`, which look at it themselves, may be solved by a second start too.
function asEnded(ctx, error) {
  try {
    trySystemCertificates(ctx, error);
  } catch (ended) {
    return ended;
  }
  return error;
}

/** Runs one command and gives its exit code. Tests pass their own ctx fields (a client with canned answers, folders). */
export async function main(argv, given = {}) {
  const ctx = { ...defaults(), ...given };
  try {
    if (argv[0] === '--help' || argv[0] === '-h') { ctx.out(HELP); return 0; }
    const { command, values, positionals, help } = parse(argv);
    if (help) { ctx.out(help); return 0; }
    ctx.run = values.run;
    if (command.offline) return await command.run(ctx, positionals, values);
    if (!ctx.vendorOk()) throw new SourceError('vendor', '동봉 hyparquet 의 해시가 다름. 스킬을 다시 설치할 것');
    const code = await command.run(ctx, positionals, values);
    ctx.out(transferText(ctx.client.stats));
    command.last?.(ctx, positionals);
    return code;
  } catch (error) {
    if (!(error instanceof SourceError)) throw error;
    const e = asEnded(ctx, error);
    if (e.code === 'ended') return e.exit;
    return report(ctx, e);
  }
}
