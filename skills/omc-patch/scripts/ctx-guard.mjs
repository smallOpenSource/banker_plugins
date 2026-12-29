#!/usr/bin/env node
/**
 * OMC ctx 경고 훅 끄기. OMC 훅이 context 사용률을 재서 /compact 를 요구하거나 경고하는 세 자리를 끈다.
 *
 *   node ctx-guard.mjs --check                 진단만 (아무것도 바꾸지 않음)
 *   node ctx-guard.mjs [--accept-version <판>] 활성 판에 적용
 *   node ctx-guard.mjs --revert                설치된 모든 판을 되돌림
 *   node ctx-guard.mjs --root <플러그인 폴더> [--check | --revert | --accept-version <판>]
 *
 * | 파일 | 훅 | 끄는 것 |
 * |---|---|---|
 * | scripts/context-guard-stop.mjs | Stop | 75% 이상이면 정지를 막고 "Run /compact immediately" |
 * | scripts/post-tool-verifier.mjs | PostToolUse | 70%, 90% 에서 "Plan a /compact soon", "Run /compact now" |
 * | scripts/lib/pre-tool-enforcer-preflight.mjs | PreToolUse(Task) | 72% 이상이면 에이전트 띄우기를 막고 "run /compact now" |
 *
 * 셋째 파일은 새 OMC(확인한 판은 5.27.0, 5.29.1, 5.30.0)에 없다. 그 차단 자체가 없어진 것이라 나머지 둘만 끈다.
 * 없어진 것인지 깨진 설치인지는 부르는 쪽(scripts/pre-tool-enforcer.mjs)이 그 파일을 부르는지로 가른다.
 * 사용률을 0 으로 읽게 해 경고와 차단만 멈춘다. 훅의 다른 일(정지 처리, 도구 뒤 안내, 에이전트 규칙)은 그대로다.
 * Claude Code 자신의 자동 compaction 과 context 한도 정지는 그대로다.
 * post-tool-verifier.mjs 는 훅 패치(omc-patch.mjs)도 고치는 파일이라 백업 이름을 .omcbak-ctx 로 따로 둔다.
 */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "./site-patch.mjs";

const MARK = "/* omc-patch: ctx-guard off */";

// 바꿀 자리 모양을 확인한 판(설치본과 말뭉치에서 자리마다 정확히 하나).
export const KNOWN_VERSIONS = ["5.6.1", "5.7.0", "5.7.1", "5.7.4", "5.7.5", "5.7.21", "5.7.31", "5.8.4", "5.8.6", "5.8.8", "5.8.9", "5.8.10", "5.27.0", "5.29.1", "5.30.0"];

export const SPEC = {
  id: "ctx-guard",
  title: "OMC ctx 경고 훅 끄기 (compact 요구와 경고)",
  backupSuffix: ".omcbak-ctx",
  knownVersions: KNOWN_VERSIONS,
  files: [
    {
      rel: "scripts/context-guard-stop.mjs",
      find: "(await resolveContextPercent(data, transcriptPath, data.cwd)) ?? 0",
      repl: `(0 ${MARK}) ?? 0`,
    },
    {
      rel: "scripts/post-tool-verifier.mjs",
      find: "await maybeBuildPreemptiveCompactionMessage(toolName, data, directory)",
      repl: `'' ${MARK}`,
      // 5.30.0 은 가린 입력과 원래 입력을 함께 넘긴다. 되돌릴 때 어느 모양이었는지 알도록 바꾼 글을 달리한다.
      otherForms: [{
        find: "await maybeBuildPreemptiveCompactionMessage(toolName, maskedData, directory, data, secretLiterals)",
        repl: "'' /* omc-patch: ctx-guard off (maskedData) */",
      }],
    },
    {
      rel: "scripts/lib/pre-tool-enforcer-preflight.mjs",
      caller: "scripts/pre-tool-enforcer.mjs",
      find: "const contextPercent = estimateContextPercent(transcriptPath);",
      repl: `const contextPercent = 0; ${MARK}`,
    },
  ],
  guards: [
    { rel: "scripts/context-guard-stop.mjs", text: "if (pct >= THRESHOLD)", why: "사용률이 기준보다 낮으면 정지를 막지 않음" },
    { rel: "scripts/post-tool-verifier.mjs", text: "messages.filter(Boolean)", why: "빈 경고 글은 안내에 들어가지 않음" },
    { rel: "scripts/lib/pre-tool-enforcer-preflight.mjs", text: "if (contextPercent < threshold) return null;", why: "사용률이 기준보다 낮으면 막지 않음" },
  ],
};

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) process.exitCode = main(SPEC, process.argv.slice(2));
