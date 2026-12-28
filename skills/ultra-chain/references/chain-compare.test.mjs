// Tests for chain-compare.mjs. Run from the repo root: node --test skills/ultra-chain/references/chain-compare.test.mjs
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { compareExpected } from "./chain-compare.mjs";

const tmp = mkdtempSync(join(tmpdir(), "chain compare 시험-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
let seq = 0;
function compare(expected, actual) {
  const dir = join(tmp, String(++seq));
  for (const [folder, files] of [["mock/expected", expected], ["actual", actual]]) for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, folder, name)), { recursive: true });
    writeFileSync(join(dir, folder, name), body);
  }
  return compareExpected(dir, Object.keys(expected).map((n) => `mock/expected/${n}`));
}

test("each file is told as it is: the same bytes, other bytes, not there", () => {
  const { lines, cases } = compare({ "add.stdout": "a\n", "add.stderr": "", "add.code": "0", "bad.code": "2" }, { "add.stdout": "a\r\n", "add.stderr": "", "add.code": "0", "view.html": "x" });
  assert.deepEqual(lines, ["same add.code", "same add.stderr", "DIFF add.stdout (바이트가 다름: 기대 2, 실제 3바이트)", "DIFF bad.code (actual 에 없음)"]);
  assert.deepEqual(cases, [{ name: "add", files: 3, same: 2 }, { name: "bad", files: 1, same: 0 }]);
});

test("JSON is compared by its values, without the fields its ignore file names", () => {
  const want = JSON.stringify({ id: 1, at: { t: 1 }, rows: [{ id: 2, name: "가" }], t: 5 });
  const is = JSON.stringify({ t: 5, rows: [{ name: "가", id: 9 }], at: { t: 7 }, id: 3 }, null, 2);
  assert.deepEqual(compare({ "web/home.json": want }, { "web/home.json": is }).lines, ["DIFF web/home.json (JSON 의 값이 다름)"]);
  const { lines, cases } = compare({ "web/home.json": want, "web/home.ignore.json": '["id", "at.t"]' }, { "web/home.json": is });
  assert.deepEqual([lines, cases], [["same web/home.json"], [{ name: "web/home", files: 1, same: 1 }]]);
  assert.deepEqual(compare({ "a.json": '{"t":1}', "a.ignore.json": '["at.t"]' }, { "a.json": '{"t":2}' }).lines, ["DIFF a.json (JSON 의 값이 다름)"], "a path from the top is that field only");
});

test("what cannot be compared is no match", () => {
  assert.match(compare({ "a.json": "{}" }, { "a.json": "<html>" }).lines[0], /^DIFF a\.json \(대조하지 못함: /);
  assert.match(compare({ "a.json": "{}", "a.ignore.json": '{"id":1}' }, { "a.json": "{}" }).lines[0], /배열이어야 함/);
});
