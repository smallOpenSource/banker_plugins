// pack-theme-gallery.mjs: 확인이 실패하면 아무 파일도 바꾸지 않습니다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts", "pack-theme-gallery.mjs");
const WATCHED = [
  join(ROOT, "skills", "theme-selection", "assets", "gallery", "gallery.html.b64"),
  join(ROOT, "skills", "theme-selection", "scripts", "gallery-pack.mjs"),
];

test("pack-theme-gallery: 틀을 읽지 못하면 종료 1 이고 묶음과 PACKED 는 그대로다", () => {
  const before = WATCHED.map((f) => readFileSync(f));
  const r = spawnSync(process.execPath, [SCRIPT, "--html", join(ROOT, "no-such-gallery.html")], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /묶지 못함, 파일은 그대로/);
  WATCHED.forEach((f, i) => assert.deepEqual(readFileSync(f), before[i], f));
});

test("pack-theme-gallery: 알 수 없는 인자는 종료 2 이고 아무것도 쓰지 않는다", () => {
  const before = WATCHED.map((f) => readFileSync(f));
  const r = spawnSync(process.execPath, [SCRIPT, "--nope"], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /사용법/);
  WATCHED.forEach((f, i) => assert.deepEqual(readFileSync(f), before[i], f));
});
