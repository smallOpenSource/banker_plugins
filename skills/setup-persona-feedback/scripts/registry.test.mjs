// Run from the repo root: node --test skills/setup-persona-feedback/scripts/registry.test.mjs
import { strict as assert } from 'node:assert';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { KNOWN_CODECS } from './lib/hf-parquet.mjs';
import { configFile, getEdition, isNonWorker, loadRegistry, missingColumns, readJson, readSource, savedEdition, saveRunEdition, saveSource, withSplit, writeJson } from './lib/registry.mjs';

const root = mkdtempSync(join(tmpdir(), 'registry-test-'));
after(() => rmSync(root, { recursive: true, force: true }));
const registry = loadRegistry();
const editions = Object.entries(registry.editions);
// root 는 권한을 지나치고, Windows 의 chmod 는 폴더에 쓰는 것을 막지 않음
const NO_LOCK = (process.platform === 'win32' || process.getuid() === 0) && '쓰기 금지 폴더를 만들 수 없음(Windows 또는 root)';
const fileError = (file) => (e) => e.code === 'file' && e.message.includes(file) && /\([A-Z]{4,}\)/.test(e.message);

test('등록표는 기본 국가판 13개와 선택 2개이고, 모두 커밋을 고정하고 빠진 칸이 없음', () => {
  assert.equal(editions.filter(([, e]) => !e.optional).length, 13);
  assert.deepEqual(editions.filter(([, e]) => e.optional).map(([k]) => k), ['Mexico', 'Spain']);
  for (const [k, e] of editions) {
    assert.match(e.sha, /^[0-9a-f]{40}$/, k);
    assert.ok(e.splits.includes(e.split) && KNOWN_CODECS.includes(e.codec) && e.minAge >= 18, k);
    assert.ok(e.license && e.attribution && e.dataset && e.config && e.text.length && e.sexes.length === 2, k);
    assert.deepEqual(Object.keys(e.columns), ['uuid', 'sex', 'age', 'occupation', 'education', 'region'], k);
    new RegExp(e.files.replaceAll('{split}', e.split));
    for (const s of e.splits.filter((x) => x !== e.split)) assert.equal(new Set(e.sexesBySplit?.[s]).size, 2, `${k} ${s} 의 성별 값`);
  }
});

test('국가 이름은 대소문자를 가리지 않고, 없는 국가와 분할은 거부', () => {
  const india = getEdition(registry, 'india');
  assert.equal(india.country, 'India');
  assert.equal(withSplit(india).split, 'en_IN');
  assert.deepEqual(withSplit(india).sexes, ['Female', 'Male']);
  assert.equal(withSplit(india, 'hi_Latn_IN').split, 'hi_Latn_IN');
  assert.deepEqual(withSplit(india, 'hi_Latn_IN').sexes, ['Mahila', 'Purush']);
  assert.throws(() => withSplit(india, 'train'), { code: 'usage' });
  assert.throws(() => getEdition(registry, 'Atlantis'), { code: 'usage' });
});

test('비근로자 값: 확인한 세 나라는 가려내고, 나머지는 모른다고 답함', () => {
  const cases = {
    Korea: [['무직', '전직 경리 사무원, 현재 구직중'], ['경리 사무원', '약사']],
    USA: [['not_in_workforce', 'no_occupation'], ['cashier', 'software_developer']],
    Japan: [['小売業 中小 (現在は引退)', '農業 (現在は離職)', '学生'], ['小売業 中小', '農業']],
  };
  for (const [k, [idle, working]] of Object.entries(cases)) {
    for (const v of idle) assert.equal(isNonWorker(registry.editions[k], v), true, v);
    for (const v of working) assert.equal(isNonWorker(registry.editions[k], v), false, v);
  }
  assert.equal(isNonWorker(registry.editions.Germany, 'Nicht zutreffend'), null);
});

test('필수 열이 모두 있으면 빈 목록, 빠지면 그 이름', () => {
  const { Korea } = registry.editions;
  const all = [...Object.values(Korea.columns), ...Korea.text];
  assert.deepEqual(missingColumns(Korea, all), []);
  assert.deepEqual(missingColumns(Korea, all.filter((c) => c !== 'province')), ['province']);
});

test('설정 파일은 임시 이름을 남기지 않고 쓰며, 깨진 JSON 은 파일 오류', () => {
  const file = join(root, 'deep', 'source.json');
  writeJson(file, { a: 1 });
  writeJson(file, { a: 2 });
  assert.deepEqual(readJson(file), { a: 2 });
  assert.deepEqual(readdirSync(join(root, 'deep')), ['source.json']);
  assert.equal(readFileSync(file, 'utf8').at(-1), '\n');
  writeFileSync(file, '{');
  assert.throws(() => readJson(file), { code: 'file' });
  assert.throws(() => readJson(join(root, 'none.json')), { code: 'file' });
  for (const under of [join(file, 'under-a-file.json'), join(file, 'deep', 'under-a-file.json')]) assert.throws(() => writeJson(under, {}), fileError(under));
  mkdirSync(join(root, 'deep', 'folder.json', 'child'), { recursive: true });
  assert.throws(() => writeJson(join(root, 'deep', 'folder.json'), {}), fileError(join(root, 'deep', 'folder.json')));
  assert.deepEqual(readdirSync(join(root, 'deep')).sort(), ['folder.json', 'source.json']);
});

test('쓰기 금지 폴더에서는 경로와 까닭이 든 파일 오류이고, 실행 폴더가 있으면 그쪽에 저장', { skip: NO_LOCK }, (t) => {
  const [locked, run] = [join(root, 'locked'), join(root, 'locked-run')], env = { XDG_CONFIG_HOME: locked };
  mkdirSync(locked);
  chmodSync(locked, 0o555);
  t.after(() => chmodSync(locked, 0o755));
  assert.throws(() => saveSource({ editions: {} }, { env }), fileError(configFile(env)));
  assert.deepEqual(readdirSync(locked), []);
  assert.deepEqual(saveSource({ editions: {} }, { env, run }), { file: join(run, 'source.json'), moved: true });
});

test('설정 위치는 홈의 .config 아래, XDG_CONFIG_HOME 이 있으면 그 아래', () => {
  assert.equal(configFile({ HOME: root }), join(root, '.config', 'banker', 'persona-feedback', 'source.json'));
  assert.equal(configFile({ HOME: 'x', XDG_CONFIG_HOME: root }), join(root, 'banker', 'persona-feedback', 'source.json'));
});

const NETWORK = { kind: 'network', bundleSha256: null, sourceRows: 10, totalRows: 10 };

test('두 설정 파일에 같은 국가가 있으면 폴더와 상관없이 나중에 확인한 쪽을 씀', () => {
  const [home, folder] = [join(root, 'home'), join(root, 'run')];
  const env = { XDG_CONFIG_HOME: home };
  const [config, run] = ['a'.repeat(40), 'b'.repeat(40)];
  const save = (file, day, sha) => writeJson(file, { defaultCountry: sha, editions: { Korea: { sha, origin: NETWORK, verifiedAt: `2026-01-0${day}T00:00:00.000Z` } } });
  const inRun = join(folder, 'source.json');
  for (const [configDay, runDay, want] of [[2, 1, config], [1, 2, run]]) {
    save(configFile(env), configDay, config);
    save(inRun, runDay, run);
    const got = readSource({ env, run: folder });
    assert.deepEqual([got.editions.Korea.sha, got.defaultCountry], [want, want]);
  }
  // the config folder is the newer file here, but its Korea is the older check
  writeJson(configFile(env), { editions: { Korea: { sha: config, origin: NETWORK, verifiedAt: '2026-01-01T00:00:00.000Z' }, Japan: { sha: config, origin: NETWORK, verifiedAt: '2026-01-03T00:00:00.000Z' } } });
  const { Korea, Japan } = readSource({ env, run: folder }).editions;
  assert.deepEqual([Korea.sha, Japan.sha], [run, config]);
});

test('이 실행의 원천은 확인 시각과 상관없이 그 실행에서 먼저 쓰고, 다른 실행과 설정 폴더에는 나가지 않음', () => {
  const [env, run, other] = [{ XDG_CONFIG_HOME: join(root, 'own') }, join(root, 'run-a'), join(root, 'run-b')];
  const of = (sha, day, origin = NETWORK) => ({ sha: sha.repeat(40), origin, verifiedAt: `2026-01-0${day}T00:00:00.000Z` });
  const rules = { kind: 'import', bundleSha256: 'c'.repeat(64), sourceRows: 5, totalRows: 10 };
  saveRunEdition(run, 'Korea', of('b', 1, rules));
  saveSource({ editions: { Korea: of('a', 9) } }, { env, run });
  const shaIn = (folder) => savedEdition(readSource({ env, run: folder }), 'Korea').sha[0];
  assert.deepEqual([shaIn(run), shaIn(other), shaIn(undefined)], ['b', 'a', 'a']);
  assert.doesNotMatch(readFileSync(configFile(env), 'utf8'), /runEditions/);
  saveRunEdition(run, 'Korea', null);
  assert.equal(shaIn(run), 'a');
  assert.doesNotMatch(readFileSync(join(run, 'source.json'), 'utf8'), /runEditions/);
  saveRunEdition(other, 'Korea', null); // 적은 것이 없으면 파일도 만들지 않음
  assert.equal(readdirSync(root).includes('run-b'), false);
});

test('모양이 다른 설정 파일은 파일 오류', () => {
  const env = { XDG_CONFIG_HOME: join(root, 'odd') };
  mkdirSync(join(root, 'odd', 'banker', 'persona-feedback'), { recursive: true });
  for (const text of ['{ bad', 'null', '[]', '{}', '{"editions":{"Korea":null}}', '{"editions":{"Korea":{}}}', '{"editions":{"Korea":{"sha":"main"}}}', `{"editions":{"Korea":{"sha":["${'a'.repeat(40)}"]}}}`,
    `{"editions":{"Korea":{"sha":"${'a'.repeat(40)}"}}}`, `{"editions":{},"runEditions":{"Korea":{"sha":"${'a'.repeat(40)}","origin":{"kind":"import","bundleSha256":null,"sourceRows":1,"totalRows":1}}}}`]) {
    writeFileSync(configFile(env), text);
    assert.throws(() => readSource({ env }), (e) => e.code === 'file' && e.message.includes(configFile(env)) && /옮기거나 지운 뒤 use <국가> --default/.test(e.message), text);
  }
  writeFileSync(configFile(env), '{"editions":{}}');
  assert.deepEqual(readSource({ env }).editions, {});
});
