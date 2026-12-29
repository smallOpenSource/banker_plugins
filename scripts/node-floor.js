'use strict';
/**
 * node-floor: what a shipped file uses that Node 16.7, the engines floor of package.json, does not have.
 * smoke-test.js (S25-d) runs it over every shipped script; node-floor.test.mjs holds its own checks.
 *
 *   problems(root)   one line per finding, empty when all is well
 *
 * It reads text, not a syntax tree: a call made under another name (`const { hasOwn } = Object`) is not seen.
 */
const fs = require('fs');
const path = require('path');

const SHIPPED = ['bin', 'hooks', 'commands', 'skills', 'codex'];
const isScript = (f) => /\.[mc]?js$/.test(f) && !/\.test\.[mc]?js$/.test(f);

// Dies when the line runs, or (readdir's `recursive`) is ignored without a word.
const CALLS = [
  [/\bObject\.hasOwn\(/, 'Object.hasOwn'], [/\b(?:Object|Map)\.groupBy\(/, 'groupBy'], [/\bArray\.fromAsync\(/, 'Array.fromAsync'],
  [/\bstructuredClone\(/, 'structuredClone'], [/\.findLast(?:Index)?\(/, 'findLast'], [/\.to(?:Sorted|Reversed|Spliced)\(|\.with\(/, 'change-array-by-copy'],
  [/\.(?:to|is)WellFormed\(/, 'toWellFormed'], [/\bAbortSignal\.(?:timeout|any)\(/, 'AbortSignal.timeout'], [/\bPromise\.(?:withResolvers|try)\(/, 'Promise.withResolvers'],
  [/(?:^|[^.\w$])fetch\(|\b(?:globalThis|window)\.fetch\b/, 'fetch'],
  [/\bnew (?:FormData|Blob|File|Headers|Request|Response|WebSocket|EventSource|(?:Dec|C)ompressionStream)\(/, 'a web class'],
  [/\bimport\.meta\.(?:dirname|filename|main)\b/, 'import.meta.dirname'], [/\bURL\.(?:canParse|parse)\(/, 'URL.canParse'],
  [/\breaddir(?:Sync)?\(.*\brecursive\b/, 'readdir recursive'], [/\bstatfs(?:Sync)?\(/, 'statfs'], [/\bavailableParallelism\(/, 'availableParallelism'],
  [/\.close(?:All|Idle)Connections\(/, 'closeAllConnections'], [/\bfh\.createReadStream\(/, 'FileHandle.createReadStream'],
  [/\b(?:util|zlib|buffer)\.(?:parseArgs|styleText|zstd(?:Dec|C)ompressSync|crc32|isUtf8)\(/, 'a new function of a node: module'], [/\bprocess\.(?:getBuiltinModule|loadEnvFile)\(/, 'a new function of process'],
  [/(?<!\b(?:Object|Array))\.(?:values|keys|entries|matchAll)\([^()]*\)\.(?:map|filter|some|every|find|reduce|forEach|flatMap|toArray)\(/, 'an iterator helper'],
  [/\bError\(.*\{ ?cause\b/, 'Error cause'],
];
// Dies while the file is read, before any check in it can speak.
const LOADS = [
  [/^import [^;]*\b(?:parseArgs|styleText|crc32|isUtf8|zstdDecompressSync|statfsSync|availableParallelism|openAsBlob|globSync)\b[^;]*from ['"]node:/m, 'a static import of a new name'],
  [/^import [^;]*from ['"]node:(?:test|sqlite|sea|readline\/promises)['"]/m, 'a static import of a new module'],
  [/^\s*static \{/m, 'a static block'], [/\bfrom ['"][^'"]+['"] (?:with|assert) ?\{/, 'an import attribute'], [/\/[dgimsuy]*v[dgimsuy]*\.(?:test|exec)\(/, 'the regex flag v'],
];

const PAGE = 'runs in the browser, not in Node';
const PRES = 'skills/presentation-graphic-gen/scripts/', PERSONA = 'skills/persona-feedback-ui/', PEOPLE = 'skills/setup-persona-feedback/', SELF = 'skills/init-dir/templates/scripts/';
const NEEDS = {
  pres: [[`${PRES}node-version.mjs`, />= 22 \? null/], ...['build', 'check', 'make', 'pptx', 'pptx-anim-probe', 'pptx-edit', 'pptx-video', 'record'].map((f) => [`${PRES}${f}.mjs`, `needNode('${f}');`])],
  persona: [[`${PERSONA}scripts/pf.mjs`, /const old = Number\(process\.versions\.node\.split\('\.'\)\[0\]\) < 22;[^]*old \? 1 : await main/]],
  people: [[`${PEOPLE}scripts/lib/node-version.mjs`, />= 22 \? null/], [`${PEOPLE}scripts/persona-source.mjs`, /const problem = nodeProblem\(process\.versions\.node\);\s*if \(problem\) \{/]],
  azure: (dir) => [[`skills/${dir}/references/azure-adapter.mjs`, /function needFetch\(\) \{\s*if \(typeof globalThis\.fetch !== 'function'\) throw/],
    [`skills/${dir}/references/azure-adapter.mjs`, /function azFetch\(url, opts = \{\}\) \{\s*needFetch\(\);/], [`skills/${dir}/references/video-pool.mjs`, /function wanFetch\(url, opts = \{\}\) \{\s*needFetch\(\);/]],
  intro: [['skills/3d-intro-setup/SKILL.md', '## 1. Node ≥18 확보']],
  motion: [['skills/motion-graphic-make/SKILL.md', '전제조건(Node>=22']],
  playQa: [['skills/play-qa/SKILL.md', '- Node 18 이상과 Chrome']],
  initDir: ['start', 'stop', 'restart', 'status'].flatMap((f) => [`${SELF}${f}.sh`, `${SELF}${f}.cmd`]).map((f) => [f, />= 18 \? 0 : 1/]),
};

/**
 * The only files that may use a newer API: [path or folder, why, { only, gates, late }]. `gates` are the places that stop
 * an older Node, or the text that asks for a newer one: a row whose gate is gone is itself a finding, and so is a row
 * nothing needs any more. `only` narrows a row to one name of the lists above. `late`: the file is read after its gate
 * has spoken, so it may also be one an older Node cannot load.
 */
const ALLOWED = [
  [`${PRES}runtime/`, PAGE],
  [PRES, 'every command stops below Node 22 first', { gates: NEEDS.pres }],
  [`${PERSONA}assets/`, PAGE],
  [`${PERSONA}scripts/`, 'pf.mjs stops below Node 22 and reads the rest after that', { gates: NEEDS.persona, late: true }],
  [PEOPLE, 'persona-source.mjs stops below Node 22 and reads the rest after that', { gates: NEEDS.people, late: true }],
  ['skills/3d-intro-build/references/scrub-engine.js', PAGE],
  ['skills/3d-intro-build/references/step-nav.js', PAGE],
  ['skills/3d-intro-build/references/azure-adapter.mjs', 'every request stops without fetch (Node 18)', { gates: NEEDS.azure('3d-intro-build') }],
  ['skills/3d-intro-build/references/video-pool.mjs', 'every request stops without fetch (Node 18)', { gates: NEEDS.azure('3d-intro-build') }],
  ['skills/3d-intro-setup/references/', 'every request stops without fetch (Node 18)', { gates: NEEDS.azure('3d-intro-setup') }],
  ['skills/3d-intro-build/references/curate.mjs', 'its setup asks for Node 18', { gates: NEEDS.intro }],
  ['skills/3d-intro-build/references/verify-intro.mjs', 'its setup asks for Node 18', { gates: NEEDS.intro }],
  ['skills/motion-graphic-make/references/', 'the skill asks for Node 22', { gates: NEEDS.motion }],
  ['skills/play-qa/scripts/lens.mjs', PAGE],
  ['skills/play-qa/scripts/', 'the skill asks for Node 18', { gates: NEEDS.playQa }],
  [`${SELF}lib/service.mjs`, 'the wrappers stop below Node 18', { gates: NEEDS.initDir }],
  ['skills/build-testbox/scripts/setup.mjs', 'testbox.mjs stops `setup --yes` without fetch (Node 18)', { gates: [['skills/build-testbox/scripts/testbox.mjs', /if \(o\.yes && typeof fetch !== "function"\) throw/]] }],
  ['skills/editable-motion-graphic/scripts/watch.mjs', 'stops below Node 18.17 first', { gates: [['skills/editable-motion-graphic/scripts/watch.mjs', /async function main\([^)]*\) \{\s*const low = nodeProblem\(\);\s*if \(low\)/]] }],
  ['skills/codebase-video/references/cbv.mjs', 'goes on without the free space', { only: 'statfs', gates: [['skills/codebase-video/references/cbv.mjs', /try \{ const s = fs\.statfsSync\(/]] }],
  ['skills/single-mockup/references/check-single.mjs', 'called only where it exists', { only: 'closeAllConnections', gates: [['skills/single-mockup/references/check-single.mjs', /if \(server\.closeAllConnections\) server/]] }],
  ['skills/video-build-guide/references/page/', PAGE],
  ['skills/single-mockup/references/mock-runtime.js', PAGE],
  ['skills/single-mockup/references/fixtures/', PAGE],
  ['skills/video-gen/vendor/', 'the library asks what it runs in and calls these in a browser only'],
  ['skills/wide-pptx/vendor/', 'the library asks what it runs in and calls these in a browser only'],
];

const isComment = (line) => /^\s*(?:\/\/|\/?\*)/.test(line);

/** The newer names in one file's text, each with its line: { what, line, loads }. */
function newer(text) {
  const calls = text.split('\n').flatMap((line, i) => (isComment(line) ? [] : CALLS.filter(([re]) => re.test(line)).map(([, what]) => ({ what, line: i + 1 }))));
  const loads = LOADS.filter(([re]) => re.test(text)).map(([re, what]) => ({ what, line: text.slice(0, text.search(re)).split('\n').length, loads: true }));
  return [...calls, ...loads];
}

function scripts(root, dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : scripts(root, `${dir}/${e.name}`);
    return isScript(e.name) ? [`${dir}/${e.name}`] : [];
  });
}

const allows = ([where, , { only, late } = {}], file, hit) => (where.endsWith('/') ? file.startsWith(where) : file === where)
  && (!only || only === hit.what) && (!hit.loads || Boolean(late));

function lostGates(root, [where, , { gates = [] } = {}]) {
  const holds = ([file, mark]) => {
    const text = fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8') : '';
    return typeof mark === 'string' ? text.includes(mark) : mark.test(text);
  };
  return gates.filter((g) => !holds(g)).map(([file]) => `${where}: its Node check is gone from ${file}`);
}

function problems(root, allowed = ALLOWED) {
  const used = new Set();
  const found = SHIPPED.flatMap((d) => scripts(root, d)).flatMap((file) => newer(fs.readFileSync(path.join(root, file), 'utf8')).flatMap((hit) => {
    const row = allowed.find((r) => allows(r, file, hit));
    if (row) used.add(row);
    return row ? [] : [`${file}:${hit.line}: ${hit.what}`];
  }));
  return [...found, ...allowed.filter((r) => !used.has(r)).map(([where]) => `${where}: nothing here needs a row any more`), ...allowed.flatMap((r) => lostGates(root, r))];
}

module.exports = { problems, newer, ALLOWED };
