// 시험 도구: 파이썬 모듈이 있어야 도는 배포 스크립트의 시험이 쓸 파이썬을 찾는다.
// 순서: A4P_PYTHON, PYTHON, 부르는 쪽이 준 경로, PATH 의 python3, python. 모듈은 PYTHONPATH 로 줄 수 있다.
// 없으면 이유와 함께 건너뛴다. 박스 게이트는 A4P_REQUIRE_BUILDERS=1 을 주므로 거기서는 실패한다.
import assert from "node:assert";
import { spawnSync } from "node:child_process";

const NAMES = ["python3", "python", "python3.12", "python3.11", "python3.10"];

/** probe 가 종료 0 인 첫 파이썬 { bin }, 없으면 이유를 담은 { skip }. */
export function findPython(probe, what, extra = []) {
  const bins = [process.env.A4P_PYTHON, process.env.PYTHON, ...extra, ...NAMES].filter(Boolean);
  const bin = bins.find((b) => spawnSync(b, ["-B", "-c", probe], { timeout: 60000, windowsHide: true }).status === 0);
  return bin ? { bin } : { skip: `${what} 가 되는 파이썬이 없음(${bins.join(", ")}). A4P_PYTHON 이나 PYTHONPATH 로 줌` };
}

/** 시험 t 를 이어 가도 되는지. */
export function needPython(t, found) {
  if (!found.skip) return true;
  if (process.env.A4P_REQUIRE_BUILDERS === "1") assert.fail(`${found.skip} (A4P_REQUIRE_BUILDERS=1)`);
  t.skip(found.skip);
  return false;
}
