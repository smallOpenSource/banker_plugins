// The machine comparison of the visual stage: every file of mock/expected against the file of the same name in actual/.
// One run's own script wrote `same` for every file into the record, whatever its comparison had said. So the record is
// written here, and the ledger takes no other. Pure Node, no dependencies.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const EXPECTED = "mock/expected/";
/** Whether a file of mock/expected is an output to compare, not the list of fields one leaves out. */
export const isOutput = (path) => !/\.ignore\.json$/i.test(path);
const json = (buf) => JSON.parse(buf.toString("utf8").replace(/^\uFEFF/, ""));
const caseOf = (name) => name.replace(/\.[^./]+$/, "");

// The fields left out of a JSON comparison: `<name>.ignore.json` holds an array of names. One with a dot is a path from
// the top, one without is left out wherever it stands.
function ignoredOf(dir, name) {
  const file = [caseOf(name), name].map((n) => join(dir, "mock", "expected", `${n}.ignore.json`)).find((f) => existsSync(f));
  if (!file) return [];
  const list = json(readFileSync(file));
  if (!Array.isArray(list) || list.some((x) => typeof x !== "string")) throw new Error("ignore.json 은 칸 이름의 배열이어야 함");
  return list;
}

function without(value, fields, at = "") {
  if (Array.isArray(value)) return value.map((v) => without(v, fields, at));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, v, at ? `${at}.${k}` : k])
    .filter(([k, , path]) => !fields.includes(k) && !fields.includes(path)).map(([k, v, path]) => [k, without(v, fields, path)]));
}

function differs(dir, name) {
  const got = join(dir, "actual", name);
  if (!existsSync(got)) return "actual 에 없음";
  const [want, is] = [readFileSync(join(dir, EXPECTED, name)), readFileSync(got)];
  if (!/\.json$/i.test(name)) return want.equals(is) ? "" : `바이트가 다름: 기대 ${want.length}, 실제 ${is.length}바이트`;
  const fields = ignoredOf(dir, name);
  return isDeepStrictEqual(without(json(want), fields), without(json(is), fields)) ? "" : "JSON 의 값이 다름";
}

/** `files`: the paths of mock/expected from the run folder. { lines, cases: [{ name, files, same }] } */
export function compareExpected(dir, files) {
  const names = files.filter(isOutput).map((f) => f.slice(EXPECTED.length)).sort();
  const rows = names.map((name) => {
    try {
      return { name, why: differs(dir, name) };
    } catch (e) {
      return { name, why: `대조하지 못함: ${e.message.replace(/\s+/g, " ").slice(0, 200)}` };
    }
  });
  const cases = [...new Set(names.map(caseOf))].map((name) => {
    const mine = rows.filter((r) => caseOf(r.name) === name);
    return { name, files: mine.length, same: mine.filter((r) => !r.why).length };
  });
  return { lines: rows.map((r) => (r.why ? `DIFF ${r.name} (${r.why})` : `same ${r.name}`)), cases };
}
