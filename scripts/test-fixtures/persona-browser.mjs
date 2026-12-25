// 시험 도구: 두 persona 스킬의 브라우저 시험을 건너뛸 까닭. 브라우저가 있으면 false.
// PERSONA_FEEDBACK_REQUIRE_BROWSER=1 이면 건너뛰지 않고, 이 파일을 불러온 시험 파일을 실패시킨다.
// 이 파일을 쓰는 시험 파일은 scripts/slow-tests.txt 에 적는다(scripts/test-files.test.mjs 가 확인).
// scripts/ 는 package.json 의 files 에 없어 배포에 들지 않는다.
import { findBrowser } from "../../skills/persona-feedback-ui/scripts/cdp.mjs";

export const SKIP = findBrowser() ? false : "no Chrome, Edge or Chromium found (set CHROME to the browser executable); browser tests not run";
if (SKIP && process.env.PERSONA_FEEDBACK_REQUIRE_BROWSER === "1") throw new Error(`${SKIP} (PERSONA_FEEDBACK_REQUIRE_BROWSER=1)`);
