#!/usr/bin/env node
/*
 * Tests for wiki.mjs, the OMC-free wiki fallback. Run: `node --test skills/append_wiki/wiki.test.mjs`
 * Zero deps: node:test + node:assert only. Every case runs in a temp folder with its own git project, HOME and temp,
 * never in the real ~/.claude, ~/.omc or this repo's .omc/wiki.
 *
 * Parity with OMC is checked against the fixtures in scripts/test-fixtures/omc-wiki-5.8.4/ (page names up to 5.8) and
 * omc-wiki-5.29.1/ (hashed page names), which scripts/gen-omc-wiki-golden.mjs wrote from OMC's own dist, so these tests
 * need no OMC installed.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  FIXTURE_DIR, LOCATION_CASES, NAMES_FIXTURE_DIR, NAME_SCENARIOS, NAME_TITLES, SCENARIOS, VALIDATION, buildLocationLayout, caseCwd, caseEnv, caseExtraEnv, caseWd,
  digest, makeBase, makeProject, normalizeWhere, runChild,
} from '../../scripts/test-fixtures/omc-wiki-cases.mjs';
import { pageNames, parseFrontmatter, refuseDeviceName, serializePage, titleKeyName, titleToSlug, tokenize, validateInput } from './wiki.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WIKI = path.join(HERE, 'wiki.mjs');
const REPO = path.join(HERE, '..', '..');
const HOOK = path.join(REPO, 'hooks', 'obsidize-hook.mjs');
const OBSIDIZE = path.join(REPO, 'skills', 'obsidizer', 'obsidize.mjs');
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8'));

const bases = [];
after(() => { for (const b of bases) fs.rmSync(b, { recursive: true, force: true }); });
function freshBase() {
  const base = makeBase('banker-wikitest-');
  bases.push(base);
  return base;
}

// A git project with the wiki CLI bound to it.
function project(name = 'p') {
  const base = freshBase();
  const cwd = makeProject(base, name);
  const env = caseEnv(base);
  const cli = (args, opts = {}) => spawnSync(process.execPath, [WIKI, ...args], { cwd, env, encoding: 'utf8', ...opts });
  const wikiDir = path.join(cwd, '.omc', 'wiki');
  return { base, cwd, env, cli, wikiDir, page: (f) => fs.readFileSync(path.join(wikiDir, f), 'utf8') };
}

const ingestArgs = (input) => ['wiki_ingest', '--input', JSON.stringify({ tags: [], category: 'reference', ...input })];

// ============================================================================
// Golden parity with OMC 5.8.4
// ============================================================================

const golden = fixture('golden.json');

for (const [name, steps] of Object.entries(SCENARIOS)) {
  test(`golden ${name}: every answer and every file byte matches OMC 5.8.4 (deliberate stops excepted)`, () => {
    const gold = golden.scenarios[name];
    assert.equal(gold.digest, digest(steps), 'the scenario changed since the fixture was written: rerun scripts/gen-omc-wiki-golden.mjs');
    const base = freshBase();
    const ours = runChild('scenario', 'banker', name, { cwd: makeProject(base, name), env: caseEnv(base) });
    steps.forEach((step, i) => {
      const where = `${name} step ${i} (${step.tool || (step.seed ? `seed ${step.seed}` : 'mkdir')})`;
      if (!step.deliberate) {
        assert.deepEqual(ours.steps[i].result, gold.steps[i].result, `${where}: answer`);
        assert.deepEqual(ours.steps[i].files, gold.steps[i].files, `${where}: files`);
        return;
      }
      assert.equal(gold.steps[i].result.isError, false, `${where}: OMC went on here (the difference is real)`);
      assert.equal(ours.steps[i].result.isError, true, `${where}: wiki.mjs stops`);
      assert.ok(ours.steps[i].result.text.startsWith(step.deliberate), `${where}: ${ours.steps[i].result.text}`);
      assert.deepEqual(ours.steps[i].files, ours.steps[i - 1].files, `${where}: no file changed`);
    });
    if (!steps.some((s) => s.deliberate)) assert.deepEqual(ours.final, gold.final, `${name}: final wiki bytes`);
  });
}

test('golden fixture covers what it claims: reserved names, slugs, merge rules, CRLF and BOM, lint kinds', () => {
  const texts = golden.scenarios.main.steps.map((s) => s.result?.text || '').join('\n');
  const final = golden.scenarios.main.final;
  for (const want of ['Cannot write to reserved wiki file: index.md', 'already exists. Use wiki_ingest', 'no issues found',
    '[WARNING] stale', '[WARNING] oversized', '[ERROR] broken-ref', '[INFO] orphan', '[INFO] low-confidence',
    '[WARNING] structural-contradiction', '[INFO] structural-contradiction', 'No wiki pages match']) {
    assert.ok(texts.includes(want), `golden has ${want}`);
  }
  for (const f of ['wiki/page-0dd0c789.md', 'wiki/claude-code-context-usage-signals-and-compaction-automation-ceil.md',
    'wiki/legacy-crlf.md', 'wiki/quoted-items.md', 'wiki/index.md', 'wiki/log.md', '.gitignore']) assert.ok(f in final, f);
  assert.ok(!texts.includes('Big Page" is 10.0KB') && texts.includes('"Big Page" is 10.1KB'), 'oversized boundary');
  assert.ok(!/Edge Page" is/.test(texts), 'a page of exactly 10,240 bytes is not oversized');
  assert.ok(!final['wiki/legacy-crlf.md'].includes('\r') && !final['wiki/legacy-crlf.md'].startsWith('\uFEFF'), 'merged CRLF page is LF');
});

test('helpers agree with OMC on slugs, tokens and a frontmatter round trip', () => {
  assert.equal(titleToSlug('한글 제목'), 'page-0dd0c789.md');
  assert.equal(titleToSlug('ThreadPool Deadlock: Acquire-Before-Pool!'), 'threadpool-deadlock-acquire-before-pool.md');
  assert.deepEqual(tokenize('Auth 한글'), ['auth', '한', '글', '한글']);
  const page = { filename: 'x.md', frontmatter: { title: 'a "q" \\ b\nc', tags: ['t, u'], created: 'C', updated: 'U', sources: [],
    links: ['y.md'], category: 'pattern', confidence: 'low', schemaVersion: 1 }, content: '\n# x\n' };
  assert.deepEqual(parseFrontmatter(serializePage(page)), { frontmatter: page.frontmatter, content: page.content });
});

// ============================================================================
// Page names: newer OMC (5.27.0, 5.29.1) names pages with a hash; one title must stay one file whoever writes it
// ============================================================================

const namesFixture = (name) => JSON.parse(fs.readFileSync(path.join(NAMES_FIXTURE_DIR, name), 'utf8'));
const newer = namesFixture('golden.json').scenarios;

test('page names: titleKeyName gives the names OMC 5.29.1 gives', () => {
  const { names } = namesFixture('names.json');
  assert.deepEqual(Object.keys(names), NAME_TITLES, 'fixture and titles agree: rerun scripts/gen-omc-wiki-golden.mjs');
  for (const title of NAME_TITLES) assert.equal(titleKeyName(title), names[title], title);
});

for (const [name, steps] of Object.entries(NAME_SCENARIOS)) {
  test(`golden ${name}: where a title has a page or its old name is taken, the same file and bytes as OMC 5.29.1`, () => {
    const gold = newer[name];
    assert.equal(gold.digest, digest(steps), 'the scenario changed since the fixture was written: rerun scripts/gen-omc-wiki-golden.mjs');
    const base = freshBase();
    const ours = runChild('scenario', 'banker', name, { cwd: makeProject(base, name), env: caseEnv(base) });
    steps.forEach((step, i) => assert.deepEqual(ours.steps[i], gold.steps[i], `${name} step ${i}`));
    assert.deepEqual(ours.final, gold.final);
  });
}

test('golden main against OMC 5.29.1: only the names of new pages differ', () => {
  const steps = SCENARIOS.main;
  assert.equal(newer.main.digest, digest(steps));
  const base = freshBase();
  const ours = runChild('scenario', 'banker', 'main', { cwd: makeProject(base, 'main'), env: caseEnv(base) });
  const titles = steps.filter((s) => s.tool === 'wiki_ingest' || s.tool === 'wiki_add').map((s) => s.input.title);
  const oldNames = (text) => titles.reduce((t, title) => t.split(titleKeyName(title)).join(titleToSlug(title)), text);
  const lines = (r) => (r ? { ...r, text: oldNames(r.text).split('\n').sort() } : r); // lists are in file name order
  steps.forEach((s, i) => assert.deepEqual(lines(ours.steps[i].result), lines(newer.main.steps[i].result), `step ${i} (${s.tool || 'seed'})`));
  const pages = (final) => Object.fromEntries(Object.entries(final).filter(([f]) => !/\/(index|log)\.md$/.test(f)).map(([f, v]) => [oldNames(f), oldNames(v)]));
  assert.deepEqual(pages(ours.final), pages(newer.main.final));
});

const EXPIRY = 'JWT 만료 정책';
const RENEWAL = 'JWT 갱신 정책';
const pagesIn = (p) => fs.readdirSync(p.wikiDir).filter((f) => f.endsWith('.md') && !['index.md', 'log.md'].includes(f)).sort();
const ok = (run) => { assert.equal(run.status, 0, run.stdout + run.stderr); return run.stdout; };

test('page names: a new page takes the old name every OMC finds; a title whose old name another title has takes the hashed one', () => {
  const p = project();
  ok(p.cli(ingestArgs({ title: EXPIRY, content: 'a' })));
  assert.deepEqual(pagesIn(p), ['jwt.md']);
  ok(p.cli(ingestArgs({ title: RENEWAL, content: 'b' })));
  ok(p.cli(ingestArgs({ title: 'JWT', content: 'c' })));
  const want = ['jwt-b36fc871973d1728.md', 'jwt-fc93cb07e1ad9289.md', 'jwt.md'];
  assert.deepEqual(pagesIn(p), want);
  assert.equal(pageNames('JWT').hashed, 'jwt-fc93cb07e1ad9289.md');
  for (const title of ['jwt!', RENEWAL, EXPIRY]) ok(p.cli(ingestArgs({ title, content: `more of ${title}` })));
  assert.deepEqual(pagesIn(p), want, 'writing again goes to the same files');
  assert.match(p.page('jwt-fc93cb07e1ad9289.md'), /more of jwt!/);
  assert.match(p.page('jwt.md'), new RegExp(`more of ${EXPIRY}`));
  assert.doesNotMatch(p.page('jwt.md'), new RegExp(`more of (${RENEWAL}|jwt!)`));
});

test('page names: with the short title first, the longer one goes beside it', () => {
  const p = project();
  ok(p.cli(ingestArgs({ title: 'JWT', content: 'a' })));
  ok(p.cli(ingestArgs({ title: EXPIRY, content: 'b' })));
  assert.deepEqual(pagesIn(p), ['jwt-e139ecc177c37cb5.md', 'jwt.md']);
  const add = p.cli(['wiki_add', '--input', JSON.stringify({ title: EXPIRY, content: 'c' })]);
  assert.equal(add.status, 1);
  assert.match(add.stdout + add.stderr, /Page "jwt-e139ecc177c37cb5\.md" already exists/);
});

test('page names: an old-named file that does not parse stops the write, unless the title has its hashed page', () => {
  const p = project();
  fs.mkdirSync(p.wikiDir, { recursive: true });
  fs.writeFileSync(path.join(p.wikiDir, 'jwt.md'), 'no frontmatter\n');
  for (const title of ['JWT', EXPIRY]) {
    const run = p.cli(ingestArgs({ title, content: 'x' }));
    assert.equal(run.status, 1, title);
    assert.match(run.stdout + run.stderr, /jwt\.md has no readable frontmatter/);
  }
  assert.deepEqual(pagesIn(p), ['jwt.md']);
  const other = project('q');
  ok(other.cli(ingestArgs({ title: 'JWT', content: 'x' })));
  ok(other.cli(ingestArgs({ title: EXPIRY, content: 'x' })));
  fs.writeFileSync(path.join(other.wikiDir, 'jwt.md'), 'no frontmatter\n');
  ok(other.cli(ingestArgs({ title: EXPIRY, content: 'second' })));
  assert.match(other.page('jwt-e139ecc177c37cb5.md'), /second/);
  assert.equal(other.page('jwt.md'), 'no frontmatter\n');
});

test('page names: an old-named page without a title is appended to, as OMC does, not doubled', () => {
  const p = project();
  fs.mkdirSync(p.wikiDir, { recursive: true });
  fs.writeFileSync(path.join(p.wikiDir, 'deploy-notes.md'), '---\ntags: ["x"]\ncategory: reference\n---\n\nold body\n');
  ok(p.cli(ingestArgs({ title: 'Deploy Notes', content: 'new body' })));
  assert.deepEqual(pagesIn(p), ['deploy-notes.md']);
  assert.match(p.page('deploy-notes.md'), /old body[\s\S]*new body/);
  // A title whose old name says only a part of it is not taken for that page's.
  fs.writeFileSync(path.join(p.wikiDir, 'jwt.md'), '---\ntags: ["x"]\n---\n\nold body\n');
  ok(p.cli(ingestArgs({ title: EXPIRY, content: 'x' })));
  assert.deepEqual(pagesIn(p), ['deploy-notes.md', 'jwt-e139ecc177c37cb5.md', 'jwt.md']);
});

test('page names: links lead to the file a title has, a file name links to that file, and lint finds none broken', () => {
  const p = project();
  ok(p.cli(ingestArgs({ title: EXPIRY, content: 'a' })));
  ok(p.cli(ingestArgs({ title: 'JWT', content: 'b' })));
  ok(p.cli(ingestArgs({ title: '한글 제목', content: 'c' })));
  ok(p.cli(ingestArgs({ title: 'Reader', content: `[[JWT]] [[${EXPIRY}]] [[page-0dd0c789]] [[한글 제목]]` })));
  assert.match(p.page('reader.md'), /^links: \["jwt-fc93cb07e1ad9289\.md", "jwt\.md", "page-0dd0c789\.md"\]$/m);
  assert.doesNotMatch(ok(p.cli(['wiki_lint'])), /broken-ref/);
  // A link newer OMC stored under the hashed name, before this script made the page under the old one.
  const q = project('q');
  ok(q.cli(ingestArgs({ title: 'Reader', content: `[[${EXPIRY}]]` })));
  const file = path.join(q.wikiDir, 'reader.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('links: ["jwt.md"]', 'links: ["jwt-e139ecc177c37cb5.md"]'));
  assert.match(ok(q.cli(['wiki_lint'])), /broken-ref/);
  ok(q.cli(ingestArgs({ title: EXPIRY, content: 'a' })));
  assert.doesNotMatch(ok(q.cli(['wiki_lint'])), /broken-ref/);
  assert.match(ok(q.cli(['wiki_read', '--input', '{"page":"reader"}'])), /\*\*Links:\*\* jwt\.md/);
});

test('page names: two processes writing titles with one old name at once lose and mix nothing', async () => {
  for (const [a, b] of [[EXPIRY, RENEWAL], [EXPIRY, 'JWT']]) {
    for (let round = 0; round < 4; round++) {
      const p = project();
      const start = (title) => new Promise((resolve) => {
        const c = spawn(process.execPath, [WIKI, ...ingestArgs({ title, content: `body of ${title}.` })], { cwd: p.cwd, env: p.env, stdio: 'ignore' });
        c.on('close', resolve);
      });
      assert.deepEqual(await Promise.all([start(a), start(b)]), [0, 0]);
      const pages = pagesIn(p).map((f) => parseFrontmatter(p.page(f)));
      assert.deepEqual(pages.map((x) => x.frontmatter.title).sort(), [a, b].sort());
      for (const x of pages) assert.equal(x.content.split('body of ').length, 2, 'one body per page, its own');
      for (const x of pages) assert.ok(x.content.includes(`body of ${x.frontmatter.title}.`));
    }
  }
});

// The two processes above meet this only now and then: the other one's page appears between two looks at the same name.
test('page names: a page another session publishes between any two looks is never taken for an unreadable one', () => {
  const preload = path.join(freshBase(), 'publish.cjs');
  fs.writeFileSync(preload, `const fs = require('node:fs'), path = require('node:path');
const real = fs.existsSync; let looks = 0;
fs.existsSync = (p) => {
  if (path.basename(String(p)) === 'jwt.md' && ++looks === Number(process.env.PUBLISH_AT)) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, process.env.PUBLISH_PAGE);
  }
  return real(p);
};
`);
  const other = project();
  ok(other.cli(ingestArgs({ title: RENEWAL, content: 'other body.' })));
  for (let at = 1; at <= 6; at++) {
    const p = project();
    const env = { ...p.env, NODE_OPTIONS: `--require ${JSON.stringify(preload.replace(/\\/g, '/'))}`, PUBLISH_AT: String(at), PUBLISH_PAGE: other.page('jwt.md') };
    const run = p.cli(ingestArgs({ title: EXPIRY, content: 'own body.' }), { env });
    assert.equal(run.status, 0, `look ${at}: ${run.stdout}${run.stderr}`);
  }
});

// ============================================================================
// Storage location
// ============================================================================

test('storage location: each layout resolves to the folder OMC 5.8.4 picks, and the same refusals', () => {
  const want = fixture('locations.json').cases;
  const base = path.join(freshBase(), 'loc');
  fs.mkdirSync(base);
  buildLocationLayout(base);
  assert.equal(want.length, LOCATION_CASES.length, 'fixture and cases agree');
  for (const c of LOCATION_CASES) {
    const wd = caseWd(base, c);
    const answer = runChild('where', 'banker', wd === undefined ? undefined : JSON.stringify(wd),
      { cwd: caseCwd(base, c), env: caseEnv(base, caseExtraEnv(base, c)) });
    const { name, ...expected } = want.find((x) => x.name === c[0]);
    assert.deepEqual(normalizeWhere(base, answer), expected, name);
  }
});

test('a folder outside git writes to $HOME/.omc/wiki, never to a .omc in that folder', () => {
  const base = freshBase();
  const plain = path.join(base, 'plain');
  fs.mkdirSync(plain);
  const env = caseEnv(base);
  fs.mkdirSync(env.HOME, { recursive: true });
  const run = spawnSync(process.execPath, [WIKI, ...ingestArgs({ title: 'Loose', content: 'x' })], { cwd: plain, env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(fs.existsSync(path.join(env.HOME, '.omc', 'wiki', 'loose.md')));
  assert.ok(!fs.existsSync(path.join(plain, '.omc')));
});

// ============================================================================
// Input validation
// ============================================================================

test('input validation accepts and rejects exactly what the tools\' zod schemas do', () => {
  const want = fixture('validation.json');
  assert.equal(want.digest, digest(VALIDATION), 'validation cases changed since the fixture was written');
  VALIDATION.forEach(([tool, input], i) => {
    const why = validateInput(tool, input);
    assert.equal(why === null, want.ok[i], `case ${i} ${tool}: ${why}`);
  });
});

// remains 0.29.0 #9: a slug that is a Windows device name (con.md, nul.md, com1.md) is refused before anything is
// read or written; the slug's shape stays OMC's.
test('a title or page whose file name would be a Windows device name is refused, and nothing is written', () => {
  assert.equal(titleToSlug('Con'), 'con.md', 'the slug keeps the OMC shape');
  assert.throws(() => refuseDeviceName('con.md.md'), /would be a Windows device name/, 'a device name before any extension is one');
  assert.equal(refuseDeviceName('console.md'), 'console.md');
  const p = project();
  for (const title of ['Con', 'NUL', 'com1', 'Lpt9', 'aux', 'PRN']) {
    for (const tool of ['wiki_ingest', 'wiki_add']) {
      const run = p.cli([tool, '--input', JSON.stringify({ tags: [], category: 'reference', title, content: 'c' })]);
      assert.equal(run.status, 1, `${tool} ${title}: ${run.stdout}${run.stderr}`);
      assert.match(run.stdout, /would be a Windows device name/, `${tool} ${title}`);
    }
  }
  assert.ok(!fs.existsSync(path.join(p.cwd, '.omc')), 'nothing written, not even the wiki folder');
  for (const tool of ['wiki_read', 'wiki_delete']) {
    const run = p.cli([tool, '--input', JSON.stringify({ page: 'com1.md' })]);
    assert.equal(run.status, 1, `${tool}: ${run.stdout}${run.stderr}`);
    // Only Windows refuses the name itself; elsewhere a missing com1.md is just not there.
    if (process.platform === 'win32') assert.match(run.stdout, /com1\.md would be a Windows device name/, tool);
    else assert.match(run.stdout, /Wiki page not found: com1\.md/, tool);
  }
  for (const title of ['Console', 'Null Pointer', 'COM10', 'Auxiliary']) assert.equal(p.cli(ingestArgs({ title, content: 'c' })).status, 0, title);
});

// A device name is refused only for a new file on every OS. An existing one (the real OMC on Linux writes con.md for
// the title "Con") is read, updated and deleted where it is an ordinary file; on Windows the name opens the device.
test('an existing device-named page is read, updated and deleted off Windows; only a new one is refused', () => {
  assert.throws(() => refuseDeviceName('con.md', { creating: false, platform: 'win32' }), /would be a Windows device name/);
  assert.equal(refuseDeviceName('con.md', { creating: false, platform: 'linux' }), 'con.md');
  assert.throws(() => refuseDeviceName('con.md', { creating: true, platform: 'linux' }), /would be a Windows device name/);
  if (process.platform === 'win32') return; // con.md cannot be made here; the refusals above and in the test before cover it
  const p = project();
  assert.equal(p.cli(ingestArgs({ title: 'Conx', content: 'first' })).status, 0);
  fs.renameSync(path.join(p.wikiDir, 'conx.md'), path.join(p.wikiDir, 'con.md'));
  fs.writeFileSync(path.join(p.wikiDir, 'con.md'), p.page('con.md').replace('title: "Conx"', 'title: "Con"').replace('title: Conx', 'title: Con'));
  const read = p.cli(['wiki_read', '--input', JSON.stringify({ page: 'con' })]);
  assert.equal(read.status, 0, read.stdout);
  assert.match(read.stdout, /first/);
  const ingest = p.cli(['wiki_ingest', '--input', JSON.stringify({ tags: [], category: 'reference', title: 'Con', content: 'second' }), '--json']);
  assert.equal(ingest.status, 0, ingest.stdout);
  assert.deepEqual(JSON.parse(ingest.stdout).updated, ['con.md']);
  assert.match(p.page('con.md'), /first[\s\S]*second/);
  const add = p.cli(['wiki_add', '--input', JSON.stringify({ title: 'Con', content: 'c' })]);
  assert.equal(add.status, 1);
  assert.match(add.stdout, /already exists/);
  const del = p.cli(['wiki_delete', '--input', JSON.stringify({ page: 'con.md' })]);
  assert.equal(del.status, 0, del.stdout);
  assert.ok(!fs.existsSync(path.join(p.wikiDir, 'con.md')));
  const again = p.cli(['wiki_ingest', '--input', JSON.stringify({ tags: [], category: 'reference', title: 'Con', content: 'c' })]);
  assert.equal(again.status, 1);
  assert.match(again.stdout, /con\.md would be a Windows device name/);
  assert.ok(!fs.existsSync(path.join(p.wikiDir, 'con.md')));
});

test('a rejected input exits 1, says why, and creates nothing', () => {
  const p = project();
  const run = p.cli(ingestArgs({ title: 'x'.repeat(201), content: 'c' }));
  assert.equal(run.status, 1);
  assert.equal(run.stdout, 'Error ingesting into wiki: invalid input: title must be at most 200 characters\n');
  assert.ok(!fs.existsSync(path.join(p.cwd, '.omc')));
  const json = p.cli(['wiki_query', '--input', '{"query":"x","limit":0}', '--json']);
  assert.equal(json.status, 1);
  assert.deepEqual(JSON.parse(json.stdout), { error: 'Error querying wiki: invalid input: limit must be an integer from 1 to 50' });
});

// ============================================================================
// CLI
// ============================================================================

test('CLI: --input-file with a BOM and Korean round-trips; --json gives the OMX shapes; the wiki_ prefix is optional', () => {
  const p = project();
  const file = path.join(p.base, 'in.json');
  fs.writeFileSync(file, `\uFEFF${JSON.stringify({ title: 'Korean Body', content: '한글 "따옴표" \\ 역슬래시\n줄바꿈 %TEMP% & !', tags: ['한글'], category: 'pattern' })}`);
  const ing = p.cli(['ingest', '--input-file', file, '--json']);
  assert.equal(ing.status, 0, ing.stderr);
  assert.deepEqual(JSON.parse(ing.stdout), { created: ['korean-body.md'], updated: [], totalAffected: 1 });
  assert.ok(p.page('korean-body.md').includes('한글 "따옴표" \\ 역슬래시\n줄바꿈 %TEMP% & !'));
  const read = JSON.parse(p.cli(['wiki_read', '--input', '{"page":"korean-body"}', '--json']).stdout);
  assert.equal(read.filename, 'korean-body.md');
  assert.deepEqual(read.frontmatter.tags, ['한글']);
  const list = JSON.parse(p.cli(['list', '--json']).stdout);
  assert.deepEqual(list.pages, ['korean-body.md']);
  assert.ok(list.index.startsWith('# Wiki Index'));
  const lint = JSON.parse(p.cli(['lint', '--json']).stdout);
  assert.equal(lint.stats.totalPages, 1);
  const del = p.cli(['delete', '--input', '{"page":"korean-body"}', '--json']);
  assert.deepEqual(JSON.parse(del.stdout), { deleted: true, page: 'korean-body.md' });
  const miss = p.cli(['wiki_read', '--input', '{"page":"korean-body"}', '--json']);
  assert.equal(miss.status, 1);
  assert.deepEqual(JSON.parse(miss.stdout), { error: 'Wiki page not found: korean-body.md' });
});

test('CLI: --report adds the finished report lines after the answer: the way, the page, git and every lint number', () => {
  const p = project();
  const stale = { title: 'Old Page', content: 'x' };
  ok(p.cli(ingestArgs(stale)));
  const old = path.join(p.wikiDir, 'old-page.md');
  fs.writeFileSync(old, fs.readFileSync(old, 'utf8').replace(/^updated: .*$/m, 'updated: "2020-01-01T00:00:00.000Z"'));
  const args = ingestArgs({ title: 'New Page', content: 'see [[nowhere]]' });
  const plain = ok(project().cli(args));
  const out = ok(p.cli([...args, '--report=wiki.mjs']));
  assert.ok(out.startsWith(plain), 'the answer itself stays as OMC gives it');
  const lines = out.slice(plain.length).trimEnd().split('\n');
  assert.deepEqual([lines[0], lines[1], lines.length], ['답에 그대로 옮길 줄:', '- 쓴 길: banker 대체(`wiki.mjs`)', 4]);
  assert.match(lines[2], /^- 쪽: \.omc\/wiki\/new-page\.md \(git 이 (무시함|추적하지 않는 새 파일)[^)]*\)?\. 이 쪽의 lint 지적: orphan, broken-ref\)$/);
  assert.equal(lines[3], '- lint: 전체 2쪽, 지적 4건(orphan 2, stale 1, broken-ref 1, contradiction 0, oversized 0, low-confidence 0). 깨진 링크: Broken link to "nowhere.md" from "New Page"');
  assert.match(p.page('log.md'), /lint/, 'the lint ran, as the log says');
  const mcp = ok(p.cli(['wiki_lint', '--report=mcp', '--page=new-page.md', '--page=gone']));
  assert.match(mcp, /\n- 쓴 길: OMC MCP 도구\n- 쪽: \.omc\/wiki\/new-page\.md [^\n]*\n- 쪽: gone\.md 위키에 없음\(\.omc\/wiki\)\n- lint: 전체 2쪽/);
  const refused = p.cli(['wiki_ingest', '--input', '{"title":"x"}', '--report=wiki.mjs']);
  assert.deepEqual([refused.status, /답에 그대로/.test(refused.stdout)], [1, false], 'a write that failed has no lines to copy');
});

test('CLI: usage errors exit 2 and touch nothing; --help exits 0', () => {
  const p = project();
  const bad = [[], ['wiki_nope'], ['wiki_list', '--bogus'], ['wiki_list', 'extra'], ['wiki_ingest', '--input', '{oops'],
    ['wiki_ingest', '--input', '[]'], ['wiki_list', '--input', '{}', '--input', '{}'], ['wiki_list', '--input'],
    ['wiki_list', '--profile=bogus'], ['wiki_list', '--report=mcp'], ['wiki_lint', '--report=mcp'], ['wiki_lint', '--page=a.md'], ['wiki_lint', '--report=bogus', '--page=a.md'],
    ['wiki_lint', '--report=omx', '--page=a.md'], ['wiki_list', '--input-file', path.join(p.base, 'missing.json')]];
  for (const args of bad) {
    const run = p.cli(args);
    assert.equal(run.status, 2, `${args.join(' ')}: ${run.stdout}${run.stderr}`);
    assert.ok(run.stderr.length > 0, args.join(' '));
  }
  assert.ok(!fs.existsSync(path.join(p.cwd, '.omc')));
  const help = p.cli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /usage: node wiki\.mjs <tool>/);
});

test('CLI: a workingDirectory in another repository is refused with OMC\'s words and exit 1', () => {
  const p = project();
  const other = makeProject(p.base, 'other');
  const run = p.cli(['wiki_lint', '--input', JSON.stringify({ workingDirectory: other })]);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /^Error linting wiki: workingDirectory '.*' belongs to a different repository than 'proj' and was not used\./);
  assert.ok(!fs.existsSync(path.join(other, '.omc')) && !fs.existsSync(path.join(p.cwd, '.omc')));
});

// ============================================================================
// The lock: two writers, OMC's lock protocol, stale and live locks
// ============================================================================

const WORKER = `
const w = await import(process.argv[1]);
const [id, n] = [process.argv[2], Number(process.argv[3])];
for (let i = 0; i < n; i++) {
  const r = w.runTool('wiki_ingest', { title: 'Shared Page', content: 'marker-' + id + '-' + i, tags: [id], category: 'pattern' });
  if (r.isError) { console.error(r.text); process.exit(1); }
}`;

// A writer that keeps OMC's lock protocol (src/lib/file-lock.ts) and appends to log.md under it, as OMC's query does.
const OMC_STYLE_WRITER = `
const fs = await import('node:fs');
const path = await import('node:path');
const [wiki, n] = [process.argv[1], Number(process.argv[2])];
const lock = path.join(wiki, '.wiki-lock.lock');
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
for (let i = 0; i < n; i++) {
  let fd;
  for (;;) {
    try { fd = fs.openSync(lock, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600); break; }
    catch (e) { if (e.code !== 'EEXIST') throw e; sleep(5); }
  }
  fs.writeSync(fd, JSON.stringify({ pid: process.pid, timestamp: Date.now() }));
  const log = path.join(wiki, 'log.md');
  const old = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '# Wiki Log\\n\\n';
  sleep(4);
  const tmp = path.join(wiki, '.log.md.tmp.omc-' + i);
  fs.writeFileSync(tmp, old + '## [x] omc-style-' + i + '\\n\\n', { mode: 0o600 });
  fs.renameSync(tmp, log);
  fs.closeSync(fd);
  fs.unlinkSync(lock);
  sleep(1);
}`;

function startNode(code, args, opts) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code, ...args], { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('exit', (status) => resolve({ status, err }));
  });
}

function leftovers(wikiDir) {
  return fs.readdirSync(wikiDir).filter((f) => f === '.wiki-lock.lock' || /\.tmp\./.test(f) || /\.rollback\./.test(f));
}

test('two writers at once lose no update: every Update section and log entry is there, no lock or temp file left', async () => {
  const p = project();
  const n = 12;
  const url = pathToFileURL(WIKI).href;
  const runs = await Promise.all(['a', 'b'].map((id) => startNode(WORKER, [url, id, String(n)], { cwd: p.cwd, env: p.env })));
  for (const r of runs) assert.equal(r.status, 0, r.err);
  const page = p.page('shared-page.md');
  for (const id of ['a', 'b']) for (let i = 0; i < n; i++) assert.ok(page.includes(`marker-${id}-${i}\n`), `marker-${id}-${i}`);
  assert.equal((page.match(/^## Update \(/gm) || []).length, 2 * n - 1);
  assert.equal((p.page('log.md').match(/\] ingest\n/g) || []).length, 2 * n);
  assert.deepEqual(parseFrontmatter(page).frontmatter.tags, page.indexOf('marker-a-0') < page.indexOf('marker-b-0') ? ['a', 'b'] : ['b', 'a']);
  assert.deepEqual(leftovers(p.wikiDir), []);
});

test('wiki.mjs and a writer keeping OMC\'s lock interleave on one wiki without losing a log entry', async () => {
  const p = project();
  assert.equal(p.cli(ingestArgs({ title: 'Seed', content: 'seed' })).status, 0);
  const n = 25;
  const [ours, theirs] = await Promise.all([
    startNode(WORKER, [pathToFileURL(WIKI).href, 'w', String(n)], { cwd: p.cwd, env: p.env }),
    startNode(OMC_STYLE_WRITER, [p.wikiDir, String(4 * n)], { cwd: p.cwd, env: p.env }),
  ]);
  assert.equal(ours.status, 0, ours.err);
  assert.equal(theirs.status, 0, theirs.err);
  const log = p.page('log.md');
  for (let i = 0; i < 4 * n; i++) assert.ok(log.includes(`omc-style-${i}\n`), `omc-style-${i}`);
  assert.equal((log.match(/\] ingest\n/g) || []).length, n + 1);
  assert.deepEqual(leftovers(p.wikiDir), []);
});

function holdLock(wikiDir, ms) {
  const code = `
const fs = await import('node:fs');
const lock = process.argv[1];
const fd = fs.openSync(lock, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
fs.writeSync(fd, JSON.stringify({ pid: process.pid, timestamp: Date.now() }));
process.stdout.write('held\\n');
setTimeout(() => { fs.closeSync(fd); fs.unlinkSync(lock); process.stdout.write('released ' + Date.now() + '\\n'); }, Number(process.argv[2]));`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code, path.join(wikiDir, '.wiki-lock.lock'), String(ms)]);
  let out = '';
  const held = new Promise((resolve) => child.stdout.on('data', (d) => { out += d; if (out.includes('held')) resolve(); }));
  const done = new Promise((resolve) => child.on('exit', () => resolve(Number((/released (\d+)/.exec(out) || [])[1]))));
  return { held, done };
}

test('a held lock makes a write wait, then go on once it is released', async () => {
  const p = project();
  assert.equal(p.cli(ingestArgs({ title: 'Seed', content: 'seed' })).status, 0);
  const holder = holdLock(p.wikiDir, 700);
  await holder.held;
  const run = await new Promise((resolve) => {
    const child = spawn(process.execPath, [WIKI, ...ingestArgs({ title: 'After Wait', content: 'x' })], { cwd: p.cwd, env: p.env });
    child.on('exit', (status) => resolve({ status, at: Date.now() }));
  });
  const releasedAt = await holder.done;
  assert.equal(run.status, 0);
  assert.ok(run.at >= releasedAt, 'the write finished after the release');
  assert.ok(p.page('after-wait.md').includes('# After Wait'));
});

function plantLock(wikiDir, pid, ageMs) {
  const lock = path.join(wikiDir, '.wiki-lock.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid, timestamp: Date.now() - ageMs }));
  const t = new Date(Date.now() - ageMs);
  fs.utimesSync(lock, t, t);
  return lock;
}

test('a lock over 30 s old whose pid is dead is reaped; one held by a live pid stops the write after 5 s', () => {
  const p = project();
  assert.equal(p.cli(ingestArgs({ title: 'Seed', content: 'seed' })).status, 0);
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  plantLock(p.wikiDir, Number(dead.stdout), 60000);
  const reaped = p.cli(ingestArgs({ title: 'Reaped', content: 'x' }));
  assert.equal(reaped.status, 0, reaped.stdout);
  assert.deepEqual(leftovers(p.wikiDir), []);
  const lock = plantLock(p.wikiDir, process.pid, 60000);
  const t0 = Date.now();
  const held = p.cli(ingestArgs({ title: 'Blocked', content: 'x' }));
  assert.equal(held.status, 1);
  assert.equal(held.stdout, `Error ingesting into wiki: Failed to acquire file lock: ${lock}\n`);
  assert.ok(Date.now() - t0 >= 4900, 'waited the 5 s OMC waits');
  assert.ok(fs.existsSync(lock) && !fs.existsSync(path.join(p.wikiDir, 'blocked.md')));
});

// ============================================================================
// obsidizer
// ============================================================================

const ISO = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g;
const sansTime = (text) => text.replace(ISO, '<time>');
const twoPages = (p) => {
  assert.equal(p.cli(ingestArgs({ title: 'Target Page', content: 'The target.', category: 'pattern' })).status, 0);
  const run = p.cli(ingestArgs({ title: 'Source Page', content: 'Mentions [[Target Page]] and Target Page again.', category: 'pattern' }));
  assert.equal(run.status, 0, run.stderr);
  return run;
};

test('obsidizer: with <wiki>/.obsidizer the written page is what the hook makes of it; without, it stays as written', () => {
  const armed = project();
  fs.mkdirSync(armed.wikiDir, { recursive: true });
  fs.writeFileSync(path.join(armed.wikiDir, '.obsidizer'), '{"enabled":true}');
  const armedRun = twoPages(armed);
  assert.equal(armedRun.stderr, '');

  const plain = project();
  const plainRun = twoPages(plain);
  const raw = plain.page('source-page.md');
  fs.writeFileSync(path.join(plain.wikiDir, '.obsidizer'), '{"enabled":true}');
  const payload = { tool_name: 'mcp__plugin_oh-my-claudecode_t__wiki_ingest', tool_input: {}, tool_response: plainRun.stdout, cwd: plain.cwd };
  const hook = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), env: plain.env, encoding: 'utf8' });
  assert.equal(hook.status, 0, hook.stderr);
  const hooked = plain.page('source-page.md');

  assert.notEqual(sansTime(hooked), sansTime(raw), 'the canonicalizer changes this page (else the test proves nothing)');
  assert.equal(sansTime(armed.page('source-page.md')), sansTime(hooked));
  const again = spawnSync(process.execPath, [OBSIDIZE, path.join(armed.wikiDir, 'source-page.md'), '--profile=omc', '--json', '--dry-run'], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(again.stdout).changed, [], 'armed page is already canonical');
});

test('obsidizer: a flag with no canonicalizer beside the skill warns on stderr and still writes', () => {
  const p = project();
  const lone = path.join(p.base, 'lone', 'append_wiki');
  fs.mkdirSync(lone, { recursive: true });
  fs.copyFileSync(WIKI, path.join(lone, 'wiki.mjs'));
  fs.mkdirSync(p.wikiDir, { recursive: true });
  fs.writeFileSync(path.join(p.wikiDir, '.obsidizer'), '{}');
  const run = spawnSync(process.execPath, [path.join(lone, 'wiki.mjs'), ...ingestArgs({ title: 'Alone', content: 'x' })], { cwd: p.cwd, env: p.env, encoding: 'utf8' });
  assert.equal(run.status, 0);
  assert.match(run.stderr, /obsidize\.mjs is not beside this skill/);
  assert.ok(fs.existsSync(path.join(p.wikiDir, 'alone.md')));
});

test('CLI: an --input-file that is not UTF-8 stops with exit 2 and writes nothing; UTF-16 with a BOM is read', () => {
  const p = project();
  const input = { title: 'Code Page', content: '한글 본문', tags: ['한글'], category: 'pattern' };
  // "한글" in cp949 (EUC-KR), as Windows PowerShell 5.1's Set-Content writes on Korean Windows.
  const cp949 = Buffer.from(JSON.stringify(input).replace(/한글/g, '@@'), 'utf8');
  const bytes = Buffer.concat(cp949.toString('latin1').split('@@').flatMap((part, i, all) =>
    (i < all.length - 1 ? [Buffer.from(part, 'latin1'), Buffer.from([0xc7, 0xd1, 0xb1, 0xdb])] : [Buffer.from(part, 'latin1')])));
  const bad = path.join(p.base, 'cp949.json');
  fs.writeFileSync(bad, bytes);
  const r = p.cli(['ingest', '--input-file', bad]);
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /is not UTF-8 \(or UTF-16 with a BOM\); write it as UTF-8/);
  assert.ok(!fs.existsSync(p.wikiDir) || !fs.readdirSync(p.wikiDir).some((f) => f.startsWith('code-page')));
  const le = path.join(p.base, 'utf16.json');
  fs.writeFileSync(le, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(input), 'utf16le')]));
  const ok = p.cli(['ingest', '--input-file', le, '--json']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(p.page('code-page.md').includes('한글 본문'));
});

test('a page, log.md or .omc/.gitignore in another encoding (cp949) keeps its bytes', () => {
  const p = project();
  const han = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]); // "한글" in cp949
  fs.mkdirSync(p.wikiDir, { recursive: true });
  const ignore = path.join(p.wikiDir, '..', '.gitignore');
  fs.writeFileSync(ignore, Buffer.concat([Buffer.from('# '), han, Buffer.from('\nlogs/\n\n')]));
  assert.equal(p.cli(ingestArgs({ title: 'Alpha Page', content: 'one' })).status, 0);
  assert.ok(fs.readFileSync(ignore).equals(Buffer.concat([Buffer.from('# '), han, Buffer.from('\nlogs/\nwiki/\n')])));

  const log = path.join(p.wikiDir, 'log.md');
  fs.appendFileSync(log, han);
  const page = path.join(p.wikiDir, 'alpha-page.md');
  const bytes = Buffer.concat([fs.readFileSync(page), han]);
  fs.writeFileSync(page, bytes);
  const r = p.cli(ingestArgs({ title: 'Alpha Page', content: 'two' }));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout + r.stderr, /alpha-page\.md is not UTF-8, so it was not overwritten/);
  assert.ok(fs.readFileSync(page).equals(bytes));
  assert.equal(p.cli(ingestArgs({ title: 'Beta Page', content: 'x' })).status, 0, 'other pages are written');
  assert.ok(fs.readFileSync(log).includes(han), 'the log keeps the bytes it had');
  assert.ok(fs.readFileSync(page).equals(bytes));
});

test('git runs from the home folder: a git.exe in the project folder is never started (Windows looks there first)', { skip: process.platform !== 'win32' && 'only Windows looks up a bare program name in the current folder' }, () => {
  const p = project();
  // A stand-in git.exe: node itself, which rejects git's arguments, so any answer from it would be a refusal.
  fs.copyFileSync(process.execPath, path.join(p.cwd, 'git.exe'));
  const r = p.cli(['ingest', '--input', JSON.stringify({ title: 'Real Git', content: 'x', tags: [], category: 'reference' }), '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(path.join(p.wikiDir, 'real-git.md')));
});
