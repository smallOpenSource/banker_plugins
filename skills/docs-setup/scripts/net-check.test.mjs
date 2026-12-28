// Run: node --test skills/docs-setup/scripts/net-check.test.mjs
// pip and curl are stand-ins of this file, so nothing leaves the PC.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./net-check.sh", import.meta.url));
const skip = process.platform === "win32" && "가짜 pip 과 curl 이 셸 스크립트";

/** 가짜 pip(이름마다 내는 설정)과 curl(인자와 표준 입력을 적고 정한 코드로 끝남)만 있는 PC. */
function pc(t, pips, codes = {}) {
  const root = mkdtempSync(join(tmpdir(), "banker-net-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin"), home = join(root, "home"), log = join(root, "log");
  for (const d of [bin, home]) mkdirSync(d);
  const put = (name, text) => { writeFileSync(join(bin, name), `#!/bin/bash\n${text}\n`); chmodSync(join(bin, name), 0o755); };
  for (const [name, out] of Object.entries({ pip: null, pip3: null, python3: null, "python3.11": null, "python3.12": null, "python3.13": null, ...pips })) {
    put(name, out === null ? "exit 1" : `pwd > "${root}/cwd"; printf '%s\\n' "${out}"`);
  }
  put("curl", `echo "ARGS $*" >> "${log}"\ncase "$*" in *github.com*) exit ${codes.github ?? 0} ;; esac\necho "IN $(cat)" >> "${log}"; exit ${codes.pypi ?? 0}`);
  return (env = {}) => {
    if (existsSync(log)) rmSync(log);
    const r = spawnSync("/bin/bash", [SCRIPT], { encoding: "utf8", cwd: root, env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, ...env } });
    const seen = readFileSync(log, "utf8");
    return { code: r.status, out: r.stdout, err: r.stderr, url: /IN url = "(.*)"/.exec(seen)?.[1], args: seen.split("\n").filter((l) => l.startsWith("ARGS")).join("\n"), cwd: () => readFileSync(join(root, "cwd"), "utf8").trim(), home };
  };
}

test("색인은 PIP_INDEX_URL, install 절, global 절, pypi.org 차례로 고르고 홈 폴더에서 읽음", { skip }, (t) => {
  const both = "global.index-url='https://g.example/simple/'\ninstall.index-url='https://i.example/simple'";
  assert.equal(pc(t, { pip: both })({ PIP_INDEX_URL: "https://e.example/simple/" }).url, "https://e.example/simple/pip/");
  const r = pc(t, { pip: both })();
  assert.deepEqual([r.url, r.cwd(), r.code, r.err], ["https://i.example/simple/pip/", r.home, 0, ""]);
  assert.equal(r.out, "pip 색인(python-pptx, pymupdf): 닿음\ngithub.com(plantuml.jar): 닿음\n");
  assert.equal(pc(t, { "python3.11": "global.index-url='https://g.example/simple/'" })().url, "https://g.example/simple/pip/");
  const empty = pc(t, { pip: "" })();
  assert.equal(empty.url, "https://pypi.org/simple/pip/");
  assert.doesNotMatch(empty.out, /읽지 못함/, "설정이 빈 것은 읽지 못한 것이 아님");
});

test("pip 이 없으면 그렇다고 하고 pypi.org 를 보며, 주소의 사용자 정보는 떼고 인자에 싣지 않음", { skip }, (t) => {
  const none = pc(t, {})();
  assert.match(none.out, /^pip 설정을 읽지 못함/);
  assert.equal(none.url, "https://pypi.org/simple/pip/");
  const secret = pc(t, { pip: "global.index-url='https://me:t0ken@g.example/simple'" })();
  assert.equal(secret.url, "https://g.example/simple/pip/");
  assert.doesNotMatch(secret.args + secret.out + secret.err, /t0ken|g\.example/);
});

test("curl 이 없으면 닿지 않았다고 하지 않고 확인하지 못했다고 하며 1 로 끝남", { skip }, (t) => {
  const r = pc(t, { pip: "" }, { pypi: 127, github: 127 })();   // 셸이 없는 명령에 내는 코드
  assert.deepEqual([r.code, r.out], [1, "pip 색인(python-pptx, pymupdf): 확인하지 못함(curl 없음)\ngithub.com(plantuml.jar): 확인하지 못함(curl 없음)\n"]);
});

test("닿지 않은 곳과 curl 의 종료 코드를 내고 1 로 끝나며, Codex sandbox 는 첫 줄에 알림", { skip }, (t) => {
  const r = pc(t, { pip: "" }, { pypi: 60 })();
  assert.deepEqual([r.code, r.out], [1, "pip 색인(python-pptx, pymupdf): 닿지 않음(curl 종료 60)\ngithub.com(plantuml.jar): 닿음\n"]);
  const shut = pc(t, { pip: "" }, { pypi: 7, github: 28 })({ CODEX_SANDBOX_NETWORK_DISABLED: "1" });
  assert.equal(shut.code, 1);
  assert.match(shut.out, /^Codex sandbox 가 네트워크를 막음\(아래 실패는 오프라인이 아님\)\n[^\n]*curl 종료 7\)\n[^\n]*curl 종료 28\)\n$/);
});
