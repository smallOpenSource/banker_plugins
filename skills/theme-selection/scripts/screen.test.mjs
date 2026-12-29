// SKILL.md 의 "실제 화면" 절에 적은 JS 를 그대로 읽어, 엔진이 낸 CSS 와 고르개를 붙인 페이지에서 돌립니다.
// 저장소 루트에서: node --test skills/theme-selection/scripts/screen.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { browserPath } from "./shot.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const NONE = !browserPath() && "Chrome, Edge, Chromium 이 없음";
const DOC = readFileSync(join(HERE, "..", "SKILL.md"), "utf8");
const inDoc = (name) => new RegExp(`^ {5}- ${name}: \`([^\`]+)\`$`, "m").exec(DOC)[1];
const PICK = inDoc("고르기").replace("<슬러그>", "airbnb"), MODE = inDoc("모드 버튼");

function run(script, args) {
  const r = spawnSync(process.execPath, [join(HERE, script), ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
function pageOf(t, more = []) {
  const dir = mkdtempSync(join(tmpdir(), "ts 화면-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const args = ["--only", "superhuman,airbnb", ...more];
  const [markup, head, wire] = run("themes.mjs", ["widget", "--snippet", ...args]).split(/\n\n(?=<!-- [23]\. )/);
  const page = join(dir, "화면.html");
  writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8"><style>${run("themes.mjs", ["css", ...args])}\nbody{background:var(--bg)}</style>${head}</head><body>${markup}${wire}</body></html>`);
  return (...steps) => run("shot.mjs", [page, join(dir, "그림.png"), "--viewport", "400x300", ...steps]);
}
const SEEN = "[document.documentElement.dataset.theme, document.documentElement.dataset.mode, getComputedStyle(document.body).backgroundColor].join(' ')";

test("고르기, 모드 버튼, 새로고침이 문서에 적은 줄 그대로 돈다", { skip: NONE }, (t) => {
  const shot = pageOf(t);
  const lines = shot("--do", SEEN, "--do", PICK, "--do", MODE, "--do", SEEN, "--reload", "--do", SEEN).split("\n");
  assert.match(lines[0], /^1: superhuman light rgb/);
  assert.deepEqual(lines.slice(1, 3), ["2: airbnb", "3: dark"]);
  assert.match(lines[3], /^4: airbnb dark rgb/);
  assert.equal(lines[5].slice(3), lines[3].slice(3), "새로고침한 뒤에도 같은 테마와 배경");
  assert.notEqual(lines[3].split(" rgb")[1], lines[0].split(" rgb")[1]);
});

test("--dark-via media 의 다크는 --dark 로 보인다", { skip: NONE }, (t) => {
  const shot = pageOf(t, ["--dark-via", "media"]);
  const back = (out) => /^1: (.*)$/m.exec(out)[1];
  const js = "getComputedStyle(document.body).backgroundColor";
  assert.notEqual(back(shot("--do", js)), back(shot("--dark", "--do", js)));
});
