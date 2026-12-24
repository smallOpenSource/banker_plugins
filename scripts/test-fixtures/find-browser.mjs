// 시험 도구: skills/single-mockup 의 브라우저 시험이 쓸 playwright 와 Chromium 을 check-single.mjs 와 같은 규칙으로 찾는다.
// scripts/ 는 package.json 의 files 에 없어 배포에 들지 않는다.
import assert from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChromium, findPlaywright, launchBrowser } from "../../skills/single-mockup/references/check-single.mjs";

function locate() {
  const pw = findPlaywright({ env: process.env.SINGLE_MOCKUP_PLAYWRIGHT, cwd: process.cwd() });
  if (!pw.mod) return { skip: pw.reason };
  let def = null;
  try { def = pw.mod.chromium.executablePath(); } catch { def = null; }
  const cr = findChromium({ env: process.env.SINGLE_MOCKUP_CHROMIUM, defaultPath: def, browsersPath: process.env.PLAYWRIGHT_BROWSERS_PATH });
  return cr.path ? { pw: pw.path, cr: cr.path } : { skip: cr.reason };
}

// {pw, cr}(모듈과 실행 파일 경로) 또는 이유를 담은 {skip}
export const found = locate();

// 찾은 브라우저를 check-single.mjs 와 같은 방법으로 띄운다. 임시 폴더는 시험 프로세스가 끝날 때 지운다.
export function openBrowser() {
  const tmp = mkdtempSync(join(tmpdir(), "smk-browser-"));
  process.on("exit", () => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return launchBrowser({ pw: { mod: createRequire(import.meta.url)(found.pw) }, cr: { path: found.cr } }, [], tmp);
}

// 시험 t 를 이어 가도 되는지. 브라우저가 없으면 이유와 함께 건너뛰고, SINGLE_MOCKUP_REQUIRE_BROWSER=1 이면 실패한다.
export function needBrowser(t) {
  if (!found.skip) return true;
  if (process.env.SINGLE_MOCKUP_REQUIRE_BROWSER === "1") assert.fail(found.skip + " (SINGLE_MOCKUP_REQUIRE_BROWSER=1)");
  t.skip("브라우저 검사 건너뜀: " + found.skip);
  return false;
}
