// Tests for test-spans.mjs: which tests are read from a test file, and which of them some lines hold.
// Run: node --test commands/front-qa/test-spans.test.mjs
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isTestFile, testsAt, testsIn } from "./test-spans.mjs";

const read = (...lines) => testsIn(lines.join("\n")).map((t) => `${t.from}-${t.to} ${t.name}`);

test("선언의 꼴: describe 안, 여러 줄 이름, 템플릿 문자열, it, 하위 시험, each, 반복문", () => {
  assert.deepEqual(read('describe("묶음", () => {', '  it("하나", () => {', "    run();", "  });", "  test.only('둘', async () => {});", "});"), ["2-4 하나", "5-5 둘"]);
  assert.deepEqual(read("test(", '  "긴 이름",', "  { timeout: 5 },", "  () => {},", ");"), ["1-5 긴 이름"]);
  assert.deepEqual(read("test(`첫 줄", "  둘째 줄`, () => {", "});"), ["1-3 첫 줄 둘째 줄"]);
  assert.deepEqual(read("for (const q of all) {", '  test(`검색 "${q.map((x) => `<${x}>`)}" )`, () => {', "  });", "}"), ['2-3 검색 "${q.map((x) => `<${x}>`)}" )']);
  assert.deepEqual(read('test("밖", async (t) => {', '  await t.test("안", () => {', "  });", "});"), ["1-4 밖", "2-3 안"]);
  assert.deepEqual(read("it.each([[1, 2], [3, 4]])('%i 의 합', (a) => {", "});", "test.each`", "  a | b", "  ${1} | ${2}", "`('$a 의 합', () => {", "});", 'test.runIf(on)("켠 때", () => {});'), ["1-2 %i 의 합", "3-7 $a 의 합", "8-8 켠 때"]);
  assert.deepEqual(read("for (const [name, run] of all) test(name, run);", 'test("a" + b, () => {});', "test('it\\'s', () => {});"), ["1-1 name", '2-2 "a" + b', "3-3 it's"]);
});

test("CRLF 도 줄을 같게 셈", () => {
  const text = ['test("하나", () => {', "  run();", "});", "", "test(`둘", "  줄`, () => {", "});"];
  assert.deepEqual(testsIn(text.join("\r\n")), testsIn(text.join("\n")));
  assert.equal(testsIn(text.join("\r\n")).length, 2);
});

test("글, 정규식, 주석 안의 괄호와 test( 는 세지 않음", () => {
  const text = ['// test("주석", () => {', "/* it('주석') */", 'test("진짜 (1", () => {', "  assert.match(html, /<p>(합계[^/)]*)\\/`'\"/);", '  const s = "test(\'글\', () => {";', "  const half = (a + b) / 2, tail = [.../(\\()/.exec(s)];", "  return `)${{ a: '}' }.a}(`;", "});", 'test("다음", () => {});'];
  assert.deepEqual(read(...text), ["3-8 진짜 (1", "9-9 다음"]);
  assert.deepEqual(read("const view = <p>Don't</p>;", 'test("그림", () => {', "  render(<Page a={1} />);", "});"), ["2-4 그림"]);
});

test("시험이 아닌 것: 정규식의 test, 그 파일의 함수, 시험 안의 건너뜀", () => {
  assert.deepEqual(read('/a/.test("b", 1);', "function test(name, run) {", "}", "const run = { it(a, b) {", "} };", 'assert.equal(fit("글", 8), "글");', "test.describe('묶음', () => {});", 'test.skip(isWindows, "까닭");', "test(value);"), []);
});

test("끝을 읽지 못하는 파일에서는 아무것도 말하지 않음", () => {
  assert.deepEqual(read('test("하나", () => {', "});", 'test("둘", () => {', "  run("), []);
  assert.deepEqual(read("def test_one():", "    pass"), []);
  for (const path of ["test/a.test.mjs", "a/b.spec.tsx", "src/__tests__/Page.jsx", "tests/page.ts", "page_test.js"]) assert.ok(isTestFile(path), path);
  for (const path of ["src/latest.ts", "src/contest/a.ts", "test/page.py", "test/plan.md", "src/Page.ts"]) assert.ok(!isTestFile(path), path);
});

test("이 저장소의 시험 파일을 모두 읽음", () => {
  const text = readFileSync(fileURLToPath(new URL("./front-qa-report.test.mjs", import.meta.url)), "utf8");
  assert.equal(testsIn(text).length, text.match(/^test\(/gm).length);
});

const TESTS = [{ name: "a", from: 10, to: 15 }, { name: "b", from: 17, to: 25 }, { name: "b1", from: 19, to: 21 }, { name: "c", from: 27, to: 27 }];
const held = (...spans) => testsAt(TESTS, spans).map((t) => t.name + (t.cut ? "*" : "")).join(" ");

test("시험 하나의 줄, 앞의 주석까지, 여럿을 온전히, 선언 줄에서 시작한 것은 자른 것이 아님", () => {
  for (const [span, is] of [[[10, 15], "a"], [[8, 16], "a"], [[10, 14], "a"], [[10, 10], "a"], [[10, 12], "a"], [[10, 25], "a b"], [[10, 24], "a b"], [[27, 27], "c"], [[19, 21], "b1"], [[1, 9], ""], [[16, 16], ""]]) assert.equal(held(span), is, String(span));
});

test("선언 줄을 빼거나 다음 시험에 걸치면 자른 것임", () => {
  for (const [span, is] of [[[12, 13], "a*"], [[15, 15], "a*"], [[9, 12], "a*"], [[13, 18], "a* b*"], [[10, 18], "a b*"], [[20, 21], "b1*"], [[22, 27], "b* c"]]) assert.equal(held(span), is, String(span));
  assert.equal(held([10, 15], [12, 13], [27, 27]), "a c", "같은 시험은 한 번만 적음");
});
