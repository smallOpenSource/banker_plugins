// Tests for toml-read.mjs. Run: node --test skills/setup-omc/scripts/toml-read.test.mjs
import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { parseToml } from './toml-read.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));

test('reads what a Codex config holds', () => {
  const text = `# top
model = "gpt-5.5" # comment
"quoted key" = 'C:\\new\\[x]'
notify = ["node", "a # b", ]
big = 1_000
when = 2026-12-28T10:00:00Z
on = true

[tui]
notifications = true
status_line = [
  "a", # one
  "b",
]
[projects."/w/a.b"]
trust_level = "trusted"
[mcp_servers.x]
env = { TOKEN = "s", nested.deep = 1 }
[[hooks.Stop]]
matcher = ""
[[hooks.Stop.hooks]]
command = """
one "two" \\
   three"""
[[hooks.Stop]]
matcher = "B"
`;
  assert.deepEqual(plain(parseToml(text.replaceAll('\n', '\r\n').replaceAll('one "two" \\\r\n', 'one "two" \\\n'))), plain(parseToml(text)));
  assert.deepEqual(plain(parseToml(text)), {
    model: 'gpt-5.5', 'quoted key': 'C:\\new\\[x]', notify: ['node', 'a # b'], big: { word: '1_000' }, when: { word: '2026-12-28T10:00:00Z' }, on: true,
    tui: { notifications: true, status_line: ['a', 'b'] },
    projects: { '/w/a.b': { trust_level: 'trusted' } },
    mcp_servers: { x: { env: { TOKEN: 's', nested: { deep: { word: '1' } } } } },
    hooks: { Stop: [{ matcher: '', hooks: [{ command: 'one "two" three' }] }, { matcher: 'B' }] },
  });
  assert.equal(parseToml('a = "\\u00e9\\t\\U0001F600"').a, '\u00e9\t\u{1F600}');
  assert.equal(parseToml('__proto__ = 1').__proto__.word, '1');
});

test('throws on what it cannot read for sure', () => {
  for (const text of ['a', 'a =', 'a = x', 'a = "x', 'a = "x\ny"', 'a = 1 2', 'a = 1\na = 2', '[a', '[a]\nb = [1', 'a = "\\q"', 'a = 1\n[a]\nb = 1', 'a = 1\n[[a]]', 'a = {b = 1', 'a = 1 b = 2', '= 1', 'a = """x']) assert.throws(() => parseToml(text), SyntaxError, text);
});
