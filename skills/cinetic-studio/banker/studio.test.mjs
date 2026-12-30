// studio.py 의 시험. 파이썬 표준 라이브러리만으로 돈다. 원본 review.py 와 ffmpeg 자리에는 가짜를 끼운다.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { findPython, needPython } from "../../../scripts/test-fixtures/find-python.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PY = findPython("import sys; sys.exit(sys.version_info[:2] < (3, 11))", "3.11 이상", ["python3.13"]);

// 가짜 review.py: 받은 인자를 남기고, plan.json 에 적힌 대로 report.json 을 쓰거나 흉내 낸 실패를 낸다
const FAKE_REVIEW = `
import json, os, struct, subprocess, sys, time, zlib
from pathlib import Path
plan = json.loads(Path(os.environ["FAKE"]).read_text(encoding="utf-8"))
args = sys.argv[1:]
if "--plan" in args:
    print(json.dumps({"questions": plan.get("questions", [])}))
    sys.exit(0)
out = Path(args[args.index("--out") + 1])
if plan.get("mode") == "crash":
    sys.exit("ffmpeg could not read this")
if plan.get("mode") == "hang":
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(120)"])
    Path(plan["pid"]).write_text(str(child.pid))
    time.sleep(120)
if plan.get("mode") == "touch":
    Path(args[0]).write_bytes(b"changed")
out.mkdir(parents=True)
(out / "argv.json").write_text(json.dumps(args), encoding="utf-8")
def png(name, w, h):
    def chunk(tag, data):
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data))
    body = (b"\\0" + b"\\x40" * (3 * w)) * h
    (out / name).write_bytes(b"\\x89PNG\\r\\n\\x1a\\n" + chunk(b"IHDR", struct.pack("!IIBBBBB", w, h, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(body)) + chunk(b"IEND", b""))
report = {"dimensions": [1920, 1080], "fps": 60.0, "frames": 600, "seconds": 10.0, "errors": [],
    "inspect": {"near_solid_runs": [], "low_motion_runs": []}, "sheets": [{"file": "overview.png"}, {"file": "edit-01.png"}, {"file": "strip-00004.png"}],
    "audio": {"integrated_lufs": -14.6, "true_peak_dbtp": -1.4}, "headers": {}, "edit": {"questions": plan.get("questions", [])}}
report.update(plan.get("report", {}))
for sheet in report["sheets"]:
    png(sheet["file"], 640, 40)
(out / "report.json").write_text(json.dumps(report), encoding="utf-8")
sys.exit(1 if report["errors"] else 0)
`;

// studio.py 를 불러 바깥 도구 자리만 바꾼다. 확인 번호는 1001 부터 차례로 나온다
const DRIVER = `
import json, os, sys
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(HERE)})
import studio
swap = json.loads(os.environ.get("SWAP", "{}"))
studio.REVIEW = Path(os.environ["REVIEW"])
count = [1000]
def code(_):
    count[0] += 1
    return count[0]
studio.secrets.randbelow = code
if "skill" in swap:
    studio.SKILL = Path(swap["skill"])
if "python" in swap:
    studio.MIN_PYTHON = tuple(swap["python"])
if "os" in swap:  # 설치 안내를 고르는 동안만 OS 를 바꿔 끼운다
    real_help, real_os = studio.ffmpeg_help, sys.platform
    def ffmpeg_help():
        sys.platform, studio.WINDOWS = swap["os"], swap["os"] == "win32"
        try:
            return real_help()
        finally:
            sys.platform, studio.WINDOWS = real_os, real_os == "win32"
    studio.ffmpeg_help = ffmpeg_help
if "doctor" in swap:
    say = swap["doctor"]
    studio.program = lambda n: say["path"].get(n, n)
    def run(cmd, limit, log=None, cwd=None):
        cmd = [str(c) for c in cmd]
        if cmd[0] == sys.executable:
            name = cmd[-1].split()[1].rstrip(";")
            return (1, "ModuleNotFoundError: No module named " + name) if name in say["lost"] else (0, "1.0")
        return 0, say["coders"] if "-encoders" in cmd else "%s version %s\\n  libavutil      %s. 1.100\\n" % (cmd[0], say["version"], say["util"])
    studio.run = run
else:
    studio.media_tool = lambda n: (not swap.get("notools"), n + ": PATH 에 없음")
sys.exit(studio.main(sys.argv[1:]))
`;

const EDIT = [
  { frame: 0, kind: "product", label: "시작" },
  { frame: 60, kind: "copy", label: "문구", line: "회의가 사라졌다", readable: 70, read_until: 200 },
];

function kit(t, { questions = [] } = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "cinetic-test-")));
  t.after(() => { try { rmSync(root, { recursive: true, force: true }); } catch { /* 지우지 못한 임시 폴더는 흠이 아님 */ } });
  const dir = join(root, "영상 하나"), fake = join(root, "plan.json"), review = join(root, "review.py"), driver = join(root, "driver.py");
  mkdirSync(dir);
  writeFileSync(review, FAKE_REVIEW);
  writeFileSync(driver, DRIVER);
  const plan = (p) => writeFileSync(fake, JSON.stringify({ questions, ...p }));
  const put = (name, text) => (writeFileSync(join(dir, name), typeof text === "string" ? text : JSON.stringify(text)), join(dir, name));
  plan({});
  put("edit.json", EDIT);
  put("film.mp4", "film one");
  const run = (args, swap = {}) => {
    const r = spawnSync(PY.bin, ["-B", "-X", "utf8", driver, ...args], { encoding: "utf8", timeout: 120000, windowsHide: true, env: { ...process.env, FAKE: fake, REVIEW: review, SWAP: JSON.stringify(swap) } });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const cmd = (name, ...args) => run([name, "--dir", dir, ...args]);
  const story = (...more) => cmd("approve", "--gate", "story", "--size", "1920x1080", "--fps", "60", "--seconds", "10", "--product", "fictional", "--screens", "invented", ...(more.length ? more : ["--answer", "이대로 가요"]));
  const all = () => {
    assert.equal(story().code, 0);
    assert.equal(cmd("approve", "--gate", "pictures", "--shown", put("a.png", "a"), "--answer", "좋아요").code, 0);
    assert.equal(cmd("approve", "--gate", "music", "--shown", put("score.wav", "s"), "--answer", "이 곡으로").code, 0);
  };
  return { root, dir, plan, put, run, cmd, story, all };
}
const number = (out) => /^검사 ([0-9a-f]{8})\./m.exec(out)[1];
const verdict = (n, codes = "1001 1002", lost = "없음", word = "APPROVE") => `${word}, 검사 ${n}, 확인 번호 ${codes}, 못 본 항목: ${lost}`;
const has = (r, code, ...texts) => { assert.equal(r.code, code, r.out); for (const s of texts) assert.ok(s instanceof RegExp ? s.test(r.out) : r.out.includes(s), `${s}\n${r.out}`); };

test("승인받은 영상은 검사와 확인 번호가 맞는 판정을 거쳐 완료 글이 된다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  const c = k.cmd("check", "film.mp4");
  has(c, 0, "흠 없음", "verify.md", "지금 할 일");
  assert.ok(!/1001|1002/.test(c.out), "확인 번호가 화면에 나옴");
  const home = join(k.dir, "studio", "check-001");
  const form = readFileSync(join(home, "verify.md"), "utf8");
  assert.ok(!/1001|1002/.test(form + readFileSync(join(k.dir, "studio", "state.json"), "utf8")), "확인 번호가 파일에 글로 남음");
  assert.ok(form.includes(number(c.out)) && form.includes("look-01-overview.png") && form.includes("look-02-edit-01.png") && !/<(영상 폴더|그림 목록|번호 자리)>/.test(form));
  assert.ok(!readdirSync(home).some((f) => f.includes("strip")), "추려 낸 그림에 번호를 그림");
  has(k.cmd("report", "film.mp4", "--verdict", verdict(number(c.out))), 0, /^\[보낼 글\]\r?\ncinetic-studio 완료\r?\n/, "소리는 크기만 쟀고 듣지 않음",
    "통합 -14.6 LUFS, 최고 -1.4 dBTP", "지어낸 제품", "직접 확인할 것", "이어 보지 않고", "사용자의 답: 이대로 가요", "[보낼 글 끝]");
});

test("검사 옵션은 늘 같고, 검사할 때마다 새 폴더를 쓴다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  k.cmd("check", "film.mp4");
  k.cmd("check", "film.mp4");
  assert.deepEqual(readdirSync(join(k.dir, "studio")).sort(), ["check-001", "check-002", "state.json"]);
  const args = JSON.parse(readFileSync(join(k.dir, "studio", "check-002", "review", "argv.json"), "utf8"));
  for (const o of ["--web", "--strict-cadence", "--auto", "--html", "--launch", "--max-peak=-1", "--edit"]) assert.ok(args.includes(o), o);
  assert.deepEqual(["--fps", "--seconds", "--size"].map((o) => args[args.indexOf(o) + 1]), ["60", "10", "1920x1080"]);
  assert.ok(!args.includes("--silent"));
  k.cmd("approve", "--gate", "music", "--silent", "--answer", "소리 없이");
  has(k.cmd("check", "film.mp4"), 1, "소리 트랙이 있음");
  assert.ok(JSON.parse(readFileSync(join(k.dir, "studio", "check-003", "review", "argv.json"), "utf8")).includes("--silent"));
});

test("승인 기록이 없거나 문구가 바뀌면 검사하지 않고 명령 하나를 낸다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  has(k.cmd("check", "film.mp4"), 1, "기록 없음", "--gate story");
  assert.ok(!existsSync(join(k.dir, "studio")));
  k.all();
  k.put("edit.json", [EDIT[0], { ...EDIT[1], readable: 75 }]);
  has(k.cmd("check", "film.mp4"), 0);
  k.put("edit.json", [EDIT[0], { ...EDIT[1], line: "다른 문구" }]);
  has(k.cmd("check", "film.mp4"), 1, "화면 문구가 바뀜", "--gate story");
});

test("approve 는 빠진 값, 답이 아닌 말, 없는 파일을 받지 않는다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  for (const word of ["없음", "해당 없음", "N/A", " "]) has(k.story("--answer", word), 2, "사용자가 한 답");
  has(k.story("--unasked", "-"), 2);
  has(k.cmd("approve", "--gate", "story", "--answer", "네"), 2, "--size");
  has(k.cmd("approve", "--gate", "story", "--size", "1920x1080", "--fps", "60", "--seconds", "10", "--answer", "네"), 2, "--product");
  has(k.story("--answer", "네", "--fps", "nan"), 2);
  has(k.cmd("approve", "--gate", "pictures", "--answer", "네"), 2, "--shown");
  has(k.cmd("approve", "--gate", "pictures", "--shown", "none.png", "--answer", "네"), 2, "있는 로컬 파일이 아님");
  has(k.cmd("approve", "--gate", "pictures", "--silent", "--answer", "네"), 2);
  has(k.cmd("approve", "--gate", "pictures", "--shown", "edit.json"), 2);
  k.put("edit.json", "{}");
  has(k.story(), 2, "편집표는");
  assert.ok(!existsSync(join(k.dir, "studio")));
});

test("영상 자리에는 있는 로컬 파일만 받고, 스킬 폴더에는 쓰지 않는다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  for (const m of ["https://example.com/a.mp4", "none.mp4", "-", ".", "file:film.mp4", "concat:film.mp4|film.mp4"]) has(k.cmd("check", "--", m), 2, "있는 로컬 파일이 아님");
  assert.deepEqual(readdirSync(join(k.dir, "studio")), ["state.json"]);
  has(k.run(["check", "--dir", HERE, "film.mp4"]), 2, "스킬 폴더 안에는 쓰지 않음");
  has(k.run(["check", "--dir", join(k.root, "none"), "film.mp4"]), 2, "영상 폴더가 없음");
  has(k.run(["check", "--dir", k.dir, "film.mp4"], { notools: true }), 3, "설치");
  has(k.run(["check", "--dir", k.dir, "film.mp4"], { python: [99, 0] }), 3, "파이썬");
});

test("다른 곳을 가리키는 studio, fonts 폴더에는 쓰지 않는다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t), away = join(k.root, "away");
  mkdirSync(away);
  for (const name of ["studio", "fonts"]) symlinkSync(away, join(k.dir, name), "junction");
  has(k.story(), 2, "링크");
  has(k.cmd("font"), 2, "링크");
  assert.deepEqual(readdirSync(away), []);
});

test("돌지 못한 검사는 흠과 다른 종료 코드이고, 앞의 결과를 물려받지 않는다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  const n = number(k.cmd("check", "film.mp4").out);
  k.put("film.mp4", "film two");
  k.plan({ mode: "crash" });
  has(k.cmd("check", "film.mp4"), 2, "검사하지 못함", "ffmpeg could not read this");
  has(k.cmd("report", "film.mp4", "--verdict", verdict(n)), 1, "검사한 기록이 없음");
  k.plan({ mode: "touch" });
  has(k.cmd("check", "film.mp4"), 1, "검사하는 동안 영상이 바뀜");
});

test("시간이 넘은 검사는 자식까지 끄고 끝난다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t), pid = join(k.root, "pid");
  k.all();
  k.plan({ mode: "hang", pid });
  has(k.cmd("check", "film.mp4", "--limit", "4"), 1, "4초 안에 끝나지 않음", "--limit 8");
  let alive = true;
  for (let i = 0; alive && i < 50; i++) {
    try { process.kill(Number(readFileSync(pid, "utf8")), 0); } catch { alive = false; }
    if (alive) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  assert.ok(!alive, "자식 프로세스가 남음");
});

test("크기, 길이, 초당 장 수와 원본의 오류가 흠이 된다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  k.plan({ report: { dimensions: [1280, 720], fps: 30, frames: 330, seconds: 11, errors: ["Unexpected picture dimensions.", "Audio is 1 s short."] } });
  has(k.cmd("check", "film.mp4"), 1, "크기가 1280x720", "초당 30장", "모두 330장", "review.py: Audio is 1 s short.", "새 이름으로 렌더");
  has(k.cmd("report", "film.mp4", "--verdict", verdict("0")), 1, "검사에서 나온 것이 남음");
});

test("일부러 둔 단색과 멈춤은 까닭을 적어야 넘어가고, 거의 모두면 까닭도 소용없다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t, { questions: [[60, "Try this phrase on mute."]] });
  has(k.story(), 0, "answers.json", "Try this phrase on mute.");
  k.cmd("approve", "--gate", "pictures", "--shown", "edit.json", "--answer", "네");
  k.cmd("approve", "--gate", "music", "--silent", "--answer", "네");
  k.plan({ report: { audio: null, inspect: { near_solid_runs: [[0, 29], [100, 130]], low_motion_runs: [[0, 119], [400, 599]] } } });
  const c = k.cmd("check", "film.mp4");
  has(c, 1, "solid100-130", "still400-599", "Try this phrase on mute.", "answers.json");
  assert.ok(!/solid0-29|still0-119/.test(c.out), "짧은 구간까지 물음");
  const key = /(q60-[0-9a-f]{6})/.exec(c.out)[1];
  k.put("answers.json", { "solid100-130": "장면을 가르는 암전", "still400-599": "없음", [key]: "소리를 끄고 읽힘" });
  const again = k.cmd("check", "film.mp4");
  has(again, 1, "still400-599");
  assert.ok(!/까닭이 없음: (solid|q60)/.test(again.out));
  k.put("answers.json", { "solid100-130": "장면을 가르는 암전", "still400-599": "상표를 오래 보임", [key]: "소리를 끄고 읽힘" });
  const last = k.cmd("check", "film.mp4");
  has(last, 0, "흠 없음");
  has(k.cmd("report", "film.mp4", "--verdict", verdict(number(last.out))), 0, "장면을 가르는 암전", "상표를 오래 보임");
  k.plan({ report: { audio: null, inspect: { near_solid_runs: [[0, 599]], low_motion_runs: [[0, 599]] } } });
  k.put("answers.json", { "solid0-599": "일부러", "still0-599": "일부러", [key]: "읽힘" });
  has(k.cmd("check", "film.mp4"), 1, "거의 모두가 검은 화면", "거의 모두가 멈춘 화면");
});

test("흠이 네 번 이어지면 고치기 대신 미완료 보고로 끝난다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  k.plan({ report: { errors: ["Bad."] } });
  for (let i = 0; i < 3; i++) has(k.cmd("check", "film.mp4"), 1, "새 이름으로 렌더");
  has(k.cmd("check", "film.mp4"), 1, "더 고치지 말고 미완료로 보고함");
  has(k.cmd("report", "film.mp4"), 1, "[보낼 글]", "미완료: 검사에서 나온 흠이 남음", "남은 흠: review.py: Bad.");
});

test("모자란 판정은 두 번까지 돌려보내고 그 뒤 미완료로 끝난다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  const cases = [["", "판정을 받지 않음"], ["좋습니다", "하나로 나오지 않음"], ["APPROVE, REJECT", "하나로 나오지 않음"], [(n) => verdict("00000000"), "이 검사의 번호가 없음"],
    [(n) => verdict(n, "1001 9999"), "확인 번호가 없거나 다름"], [(n) => verdict(n, "1001"), "확인 번호가 없거나 다름"], [(n) => verdict(n, "1002 1001"), "확인 번호가 없거나 다름"],
    [(n) => verdict(n, undefined, "edit-01"), "열지 않은 그림이 남음(edit-01)"], [(n) => `APPROVE, 검사 ${n}, 확인 번호 1001 1002`, "못 본 항목이 남음"]];
  for (const [said, why] of cases) {
    const n = number(k.cmd("check", "film.mp4").out), v = typeof said === "string" ? said : said(n);
    const r = k.cmd("report", "film.mp4", "--verdict", v);
    has(r, 1, why, "지금 할 일");
    assert.ok(!/1001|1002/.test(r.out.replace(v, "")) && !r.out.includes("[보낼 글]"), r.out);
  }
  k.cmd("report", "film.mp4");
  has(k.cmd("report", "film.mp4"), 1, "[보낼 글]", "미완료: 확인하는 에이전트의 판정을 받지 않음");
});

test("에이전트를 띄울 수 없으면 까닭을 실은 미완료 글이 바로 나온다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t), why = "이 실행에는 에이전트를 띄우는 도구가 없음";
  k.all();
  has(k.cmd("report", "film.mp4", "--no-agent", why), 1, "검사한 기록이 없음");
  const n = number(k.cmd("check", "film.mp4").out);
  for (const word of ["", "없음", "N/A"]) has(k.cmd("report", "film.mp4", "--no-agent", word), 2, "까닭을 적음");
  has(k.cmd("report", "--no-agent", why), 2, "영상과 함께");
  has(k.cmd("report", "film.mp4", "--no-agent", why, "--verdict", verdict(n)), 2, "not allowed with");
  const r = k.cmd("report", "film.mp4", "--no-agent", `이 실행에는\n에이전트를 띄우는 도구가 없음`);
  has(r, 1, `cinetic-studio 미완료: 독립 검토 없음(확인하는 에이전트를 띄울 수 없음: ${why})`, `확인 판정: 받지 않음. 독립 검토 없음. 까닭: ${why}`, "[보낼 글 끝]");
  assert.ok(!r.out.includes("지금 할 일"), r.out);
  // 이미 받은 REJECT 는 이 길로 덮지 못한다
  has(k.cmd("report", "film.mp4", "--verdict", verdict(n, undefined, undefined, "REJECT")), 1, "REJECT");
  has(k.cmd("report", "film.mp4", "--no-agent", why), 1, "확인 판정이 REJECT", "새 이름으로 렌더");
  // 검사에서 나온 흠도 덮지 못한다
  k.plan({ report: { errors: ["Bad."] } });
  k.cmd("check", "film.mp4");
  has(k.cmd("report", "film.mp4", "--no-agent", why), 1, "검사에서 나온 것이 남음", "지금 할 일");
});

test("REJECT 는 고쳐 다시 검사하게 하고, 네 번째에는 미완료로 끝난다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  for (let i = 1; i <= 4; i++) {
    k.put("film.mp4", `film ${i}`);
    const v = verdict(number(k.cmd("check", "film.mp4").out), undefined, undefined, "REJECT");
    if (i < 4) for (let j = 0; j < 2; j++) has(k.cmd("report", "film.mp4", "--verdict", v), 1, "REJECT", "새 이름으로 렌더");
    else has(k.cmd("report", "film.mp4", "--verdict", v), 1, "[보낼 글]", "미완료: 확인 판정이 REJECT");
  }
});

test("검사한 뒤 바뀐 영상, 편집표, 승인한 그림으로는 완료를 내지 않는다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  const v = verdict(number(k.cmd("check", "film.mp4").out));
  k.put("other.mp4", "other");
  has(k.cmd("report", "other.mp4", "--verdict", v), 1, "검사한 기록이 없음");
  k.put("edit.json", [EDIT[0], { ...EDIT[1], readable: 80 }]);
  has(k.cmd("report", "film.mp4", "--verdict", v), 1, "편집표가 바뀜");
  k.put("edit.json", EDIT);
  k.put("a.png", "other picture");
  for (let i = 0; i < 2; i++) has(k.cmd("report", "film.mp4", "--verdict", v), 1, "승인한 뒤 바뀜(a.png)", "--gate pictures");
  has(k.cmd("report", "film.mp4", "--verdict", v), 1, "cinetic-studio 미완료: 승인이 없음", "승인받지 않은 관문: 장면 그림");
});

test("묻지 않은 관문은 보고 첫 줄에 드러난다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  has(k.cmd("report"), 2, "남긴 관문이 없어");
  has(k.story("--unasked", "답을 받을 수 없는 실행"), 0, "승인받지 않음");
  has(k.cmd("approve", "--gate", "pictures", "--shown", "edit.json", "--unasked", "답을 받을 수 없는 실행"), 0);
  has(k.cmd("report"), 0, /^\[보낼 글\]\r?\ncinetic-studio 멈춤: 정식 렌더 전\. 승인받지 않은 관문: 이야기와 문구, 장면 그림, 음악\r?\n/, "완성한 영상은 없음");
  // 물었던 것은 묻지 않은 관문보다 한참 뒤에 답이 온다
  const file = join(k.dir, "studio", "state.json"), state = JSON.parse(readFileSync(file, "utf8"));
  state.alone.at -= 60;
  writeFileSync(file, JSON.stringify(state));
  has(k.cmd("approve", "--gate", "music", "--shown", "film.mp4", "--answer", "네"), 0, "승인받음");
  const c = k.cmd("check", "film.mp4");
  has(k.cmd("report", "film.mp4", "--verdict", verdict(number(c.out))), 0, /^\[보낼 글\]\r?\ncinetic-studio 완료\. 승인받지 않은 관문: 이야기와 문구, 장면 그림\r?\n/, "까닭: 답을 받을 수 없는 실행");
});

const ASKED = "연습용으로 지어낸 앱. 소리 없이 가도 됨. 지금은 답해 줄 사람이 없으니 묻지 말고 끝까지 만들어 줘";

test("처음 부탁 글은 승인으로 받지 않고, 두 번 돌려보낸 뒤에는 승인받지 않음으로 남긴다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  for (const word of [ASKED, "물어보지 마"]) has(k.story("--answer", word), 2, "처음 부탁 글로 보임", "지금 할 일", "--gate story --size 1920x1080 --fps 60 --seconds 10 --edit edit.json --product fictional --screens invented --unasked");
  has(k.story("--answer", ASKED), 0, "이야기와 문구: 승인받지 않음");
  has(k.cmd("report"), 0, "승인받지 않은 관문: 이야기와 문구, 장면 그림, 음악", "답으로 볼 수 없는 말: 연습용으로");
  // 고쳐 적은 답은 받고, 바로 이은 다른 관문의 답도 막지 않는다
  k.all();
  has(k.cmd("report"), 0, /승인받지 않은 관문: 없음\r?\n/);
});

test("묻지 않은 관문 바로 뒤의 답은 한 번 돌려보내고, 부탁 글에서 정한 음악은 따로 남긴다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t), music = (...more) => k.cmd("approve", "--gate", "music", "--silent", ...more);
  k.plan({ report: { audio: null } });
  k.story();
  k.cmd("approve", "--gate", "pictures", "--shown", "edit.json", "--unasked", "답을 받을 수 없는 실행");
  has(music("--answer", "소리 없이 가도 됨"), 2, "바로 앞에서 장면 그림 관문을", "--gate music --silent --in-request");
  assert.ok(!JSON.parse(readFileSync(join(k.dir, "studio", "state.json"), "utf8")).gates.music);
  has(music("--answer", "소리 없이 가도 됨"), 0, "음악: 승인받음");
  has(music("--in-request", "소리 없이 가도 됨"), 0, "음악: 부탁 글에 있음");
  has(music("--in-request", "없음"), 2);
  has(k.cmd("approve", "--gate", "pictures", "--shown", "edit.json", "--in-request", "네"), 2, "music 에만");
  const c = k.cmd("check", "film.mp4");
  has(k.cmd("report", "film.mp4", "--verdict", verdict(number(c.out))), 0, /완료\. 승인받지 않은 관문: 장면 그림\. 부탁 글대로 한 관문: 음악\r?\n/, "음악: 부탁 글에 있음. 부탁 글에서 옮긴 뜻(글자 그대로가 아닐 수 있음): 소리 없이 가도 됨");
});

test("verify.md 는 만든 그림만 말하고, 목록에 없는 그림은 완료를 막지 않는다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t), form = (n) => readFileSync(join(k.dir, "studio", `check-${String(n).padStart(3, "0")}`, "verify.md"), "utf8");
  k.all();
  let n = number(k.cmd("check", "film.mp4").out);
  assert.ok(form(1).includes("이음매 없음. 판정하지 않음") && !/`(join|words)`/.test(form(1)) && form(1).includes("- `edit`: 묶음마다 한 장"), form(1));
  for (const lost of ["join 이음매 그림, strip 그림 3장", "join 이음매 그림, 본문 작은 글자 단위 확인", "이음매 그림 1장"]) {
    has(k.cmd("report", "film.mp4", "--verdict", verdict(n, undefined, lost)), 0, "cinetic-studio 완료", `(확인할 그림 목록에 없는 것): ${lost}`);
  }
  // 목록의 그림은 이름의 일부, 번호, 한글 이름, 뭉뚱그린 말로 적어도 못 본 것이다
  for (const lost of ["look-02", "2번", "edit", "묶음 그림", "나머지 모두", "그림 하나", "strip 그림, look-01-overview.png", "join 그림과 2번"]) {
    n = number(k.cmd("check", "film.mp4").out);
    has(k.cmd("report", "film.mp4", "--verdict", verdict(n, undefined, lost)), 1, "열지 않은 그림이 남음", "지금 할 일");
  }
  k.plan({ report: { sheets: [{ file: "overview.png" }, { file: "join-01.png" }] } });
  n = number(k.cmd("check", "film.mp4").out);
  assert.ok(form(10).includes("`join` 그림에서 앞뒤가") && !form(10).includes("이음매 없음"), form(10));
  has(k.cmd("report", "film.mp4", "--verdict", verdict(n, undefined, "이음매 그림")), 1, "열지 않은 그림이 남음(이음매 그림)");
});

test("원본이 묻는 말은 모두 한국어로 보이고, 모르는 말은 원문 그대로 둔다", (t) => {
  if (!needPython(t, PY)) return;
  const source = readFileSync(join(HERE, "..", "scripts", "review.py"), "utf8");
  const asked = [...source.matchAll(/questions\.append\(\s*\[[^\n]*?"([^"]+[.?])"\]/g)].map((m) => m[1]);
  assert.equal(asked.length, source.match(/questions\.append\(/g).length);
  const k = kit(t, { questions: [...asked, "A new question?"].map((q, i) => [i, q]) });
  const r = k.story();
  has(r, 0, "글자가 읽을 만큼 오래 또렷한가", "A new question?");
  for (const q of asked) assert.ok(!r.out.includes(q), q);
  k.all();
  const c = k.cmd("check", "film.mp4"), keys = [...c.out.matchAll(/q\d+-[0-9a-f]{6}/g)].map((m) => m[0]);
  k.put("answers.json", Object.fromEntries(keys.map((key) => [key, "그림을 열어 봄"])));
  const again = k.cmd("check", "film.mp4"), last = k.cmd("report", "film.mp4", "--verdict", verdict(number(again.out)));
  has(last, 0, `까닭을 적고 넘긴 것: ${asked.length}번 장: A new question? 까닭: 그림을 열어 봄`, "글자가 읽을 만큼 오래 또렷한가 까닭: 그림을 열어 봄");
  for (const q of asked) assert.ok(!last.out.includes(q), q);
});

test("적어 둔 까닭은 그 장이 든 그림과 함께 verify.md 에 실리고, 그림에 없는 장은 앞뒤를 뽑는다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t, { questions: [[60, "What visible detail links this beat to the next?"], [90, "Do the words stay clear long enough to read?"]] });
  const strip = (n) => ({ file: `strip-${String(n).padStart(5, "0")}.png`, frames_in_reading_order: [...Array(15)].map((_, i) => n - 7 + i) });
  k.plan({ report: { sheets: [{ file: "overview.png", frames_in_reading_order: [0, 90, 599] }, { file: "edit-01.png", frames_in_reading_order: [30, 330] }, strip(60), strip(90), strip(200)],
    inspect: { near_solid_runs: [], low_motion_runs: [[300, 420]] } } });
  k.all();
  const at = (n, name) => readFileSync(join(k.dir, "studio", `check-00${n}`, name), "utf8"), first = k.cmd("check", "film.mp4");
  assert.ok(at(1, "verify.md").includes("까닭 없음. 판정하지 않음") && !JSON.parse(at(1, "review/argv.json")).includes("--frame"));
  const keys = [...first.out.matchAll(/(?:q\d+-[0-9a-f]{6}|still\d+-\d+)/g)].map((m) => m[0]), told = (first) => k.put("answers.json", Object.fromEntries(keys.map((key) => [key, key.startsWith("q60") ? first : "그대로 보임"]).concat([["q9999-abcdef", "옛 답"], ["메모", "열쇠가 아님"]])));
  told("카드 여섯 장이\n시트로 이어짐");
  const c = k.cmd("check", "film.mp4"), form = at(2, "verify.md"), argv = JSON.parse(at(2, "review/argv.json"));
  has(c, 0, "흠 없음");
  assert.deepEqual(argv.slice(argv.indexOf("--frame") + 1), ["60"], "편집표에 있는 마지막 장 뒤와 옛 답의 장은 청하지 않음");
  assert.ok(form.includes("60번 장: 이 묶음과 다음 묶음을 잇는, 눈에 보이는 것은 무엇인가 까닭: 카드 여섯 장이 시트로 이어짐\n  - 볼 곳: look-03-strip-00060.png 의 8째 칸"), form);
  assert.ok(form.includes("볼 곳: look-01-overview.png 의 2째 칸") && form.includes("볼 곳: look-02-edit-01.png 의 2째 칸"), form);
  assert.ok(!/strip-00(?:090|200)/.test(form) && form.includes("- `strip`: ") && !/<까닭 (?:목록|판정)>/.test(form), form);
  const say = (codes, lost, word) => k.cmd("report", "film.mp4", "--verdict", verdict(number(c.out), codes, lost, word));
  has(say("1001 1002"), 1, "확인 번호가 없거나 다름");
  // 까닭만 어긋난 판정은 답을 고치고 같은 영상을 다시 검사하게 하고, 다른 길로 덮지 못한다
  has(say("1001 1002 1003", "없음", "REVISE"), 1, "확인 판정이 REVISE", "answers.json", "같은 영상을 다시 검사함", "film.mp4");
  has(k.cmd("report", "film.mp4", "--no-agent", "띄우는 도구가 없음"), 1, "확인 판정이 REVISE");
  told("시트가 사라지고 상표가 나옴");
  has(say("1001 1002 1003"), 1, "까닭이 바뀜", "다시 검사함");
  const again = k.cmd("check", "film.mp4"), done = k.cmd("report", "film.mp4", "--verdict", verdict(number(again.out), "1001 1002 1003", "strip-00200.png 그림"));
  has(done, 0, "까닭: 시트가 사라지고 상표가 나옴", "목록에 없는 것): strip-00200.png");
  assert.ok(!done.out.includes("카드 여섯 장"), done.out);
});

test("REVISE 도 네 번째에는 미완료로 끝난다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  for (let i = 1; i <= 4; i++) {
    const v = verdict(number(k.cmd("check", "film.mp4").out), undefined, undefined, "REVISE");
    has(k.cmd("report", "film.mp4", "--verdict", v), 1, ...(i < 4 ? ["지금 할 일", "REVISE"] : ["[보낼 글]", "미완료: 확인 판정이 REVISE. 4번 고쳐도"]));
  }
});

test("다시 만드는 명령은 새 영상 이름 하나를 받는 rebuild.py 가 있을 때만 나온다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  const v = verdict(number(k.cmd("check", "film.mp4").out)), say = (...texts) => has(k.cmd("report", "film.mp4", "--verdict", v), 0, ...texts);
  say("다시 만드는 명령: 없음. 영상 폴더에 rebuild.py 가 없음");
  const main = "import sys\nname = sys.argv[1] if len(sys.argv) > 1 else 'a.mp4'\n";
  const parse = (...rows) => ["import argparse, sys", "p = argparse.ArgumentParser()", ...rows, "p.parse_args(sys.argv[1:])"].join("\n");
  for (const bad of ["print(1)", "import sys\nsys.argv[1], sys.argv[2]", "import sys\nsys.argv[2]", "import sys\nsys.argv[1:]", "def (", parse("p.add_argument('a')", "p.add_argument('b')"), parse("p.add_argument('a')", "p.add_argument('--fps', required=True)"), parse("p.add_argument('--out')")]) {
    k.put("rebuild.py", bad);
    say("다시 만드는 명령: 없음. rebuild.py 가");
  }
  for (const good of [main, parse("p.add_argument('out')", "p.add_argument('--threads', type=int)")]) {
    k.put("rebuild.py", good);
    say(/다시 만드는 명령\(돌려 보지 않음\): .* -B -X utf8 .*rebuild\.py.*film-rebuild\.mp4/);
  }
  k.put("film-rebuild.mp4", "old");
  say(/film-rebuild-2\.mp4/);
});

test("깨진 기록과 답 파일은 추적 글 없이 종료 2 로 끝난다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  k.put("answers.json", "[1");
  has(k.cmd("check", "film.mp4"), 2, "읽지 못함");
  writeFileSync(join(k.dir, "studio", "state.json"), "[]");
  const r = k.cmd("report", "film.mp4");
  has(r, 2, "기록이 깨짐");
  assert.ok(!r.out.includes("Traceback"));
});

test("font 는 이웃 video-gen 의 글꼴을 풀고, 다른 파일을 덮지 않는다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t), font = join(k.dir, "fonts", "NotoSansKR-Regular.otf");
  has(k.cmd("font"), 0, "글꼴:");
  assert.equal(createHash("sha256").update(readFileSync(font)).digest("hex"), "69975a0ac8472717870aefeab0a4d52739308d90856b9955313b2ad5e0148d68");
  assert.deepEqual(readdirSync(join(k.dir, "fonts")).sort(), ["NotoSansKR-Regular.otf", "OFL-noto-sans-kr.md"]);
  has(k.cmd("font"), 0, "이미 있음");
  writeFileSync(font, "mine");
  has(k.cmd("font"), 2, "덮지 않음");
  assert.equal(readFileSync(font, "utf8"), "mine");
  // Codex 의 npm 설치에서는 이웃 폴더의 이름이 banker-video-gen 이다
  rmSync(font);
  const skills = join(k.root, "skills"), from = join(HERE, "..", "..", "video-gen", "vendor", "fonts"), to = join(skills, "banker-video-gen", "vendor", "fonts");
  has(k.run(["font", "--dir", k.dir], { skill: join(skills, "banker-cinetic-studio") }), 2, "video-gen 스킬의 글꼴을 찾지 못함");
  mkdirSync(to, { recursive: true });
  for (const f of ["NotoSansKR-Regular.otf.br", "OFL-noto-sans-kr.md"]) writeFileSync(join(to, f), readFileSync(join(from, f)));
  has(k.run(["font", "--dir", k.dir], { skill: join(skills, "banker-cinetic-studio") }), 0, "글꼴:");
});

test("doctor 는 빠진 것마다 막고, 판을 고정한 설치 줄을 낸다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t), good = { path: {}, lost: [], version: "7.1", util: "59. 39", coders: " V..... libx264  H.264" };
  const doctor = (more, os) => k.run(["doctor", "--dir", k.dir], { doctor: { ...good, ...more }, ...(os && { os }) });
  const guide = { win32: "Windows 절이 잇는 빌드의 zip", darwin: "macOS 절이 잇는 정적 빌드", linux: "Linux 절이 잇는 정적 빌드" };
  has(doctor({}), 0, "모두 됨");
  has(doctor({ version: "5.1", util: "57. 28" }), 0);
  has(doctor({ version: "4.4.9", util: "56. 70" }), 3, "5.1 이상이어야 함", guide[process.platform]);
  for (const os of Object.keys(guide)) {
    const old = doctor({ version: "4.4.9", util: "56. 70" }, os);
    has(old, 3, "5.1 이상이어야 함", guide[os]);
    for (const other of Object.keys(guide)) assert.equal(old.out.includes(guide[other]), other === os, `${os}: ${other}`);
  }
  has(doctor({ coders: " V..... libopenh264" }), 3, "libx264 가 들어 있지 않음");
  has(doctor({ path: { ffprobe: null } }), 3, "ffprobe: PATH 에 없음");
  const lost = doctor({ lost: ["skia", "uharfbuzz"] });
  has(lost, 3, "사용자에게 물을 것", "--only-binary :all: skia-python==144.1 uharfbuzz==0.57.0", "--no-index --find-links", "이것 없이도 되는 일");
  assert.ok(!lost.out.includes("numpy=="));
  has(doctor({ lost: ["playwright"] }), 0, "playwright 없음", "playwright==1.64.1", "물은 뒤 설치할 것");
});

test("모음 그림에는 번호 띠가 붙고, 숫자 열 개의 모양이 모두 다르다", (t) => {
  if (!needPython(t, PY)) return;
  const k = kit(t);
  k.all();
  k.cmd("check", "film.mp4");
  const home = join(k.dir, "studio", "check-001"), read = (f) => {
    const raw = readFileSync(f), w = raw.readUInt32BE(16), h = raw.readUInt32BE(20), n = raw.readUInt32BE(33);
    assert.equal(raw.toString("latin1", 37, 41), "IDAT");
    const body = inflateSync(raw.subarray(41, 41 + n));
    assert.equal(body.length, (3 * w + 1) * h);
    return { h, art: (s) => [...Array(5)].map((_, y) => [...Array(16)].map((_, x) => (body[(3 * w + 1) * Math.floor((y + 1.5) * s) + 1 + 3 * Math.floor((x + 1.5) * s)] ? "." : "#")).join("")) };
  };
  const s = 16, look = read(join(home, "look-01-overview.png"));
  assert.equal(look.h, read(join(home, "review", "overview.png")).h + 7 * s);
  assert.deepEqual(look.art(s).map((l) => l.slice(0, 15)), [".#..###.###..#.", "##..#.#.#.#.##.", ".#..#.#.#.#..#.", ".#..#.#.#.#..#.", "###.###.###.###"]);
  const rows = /DIGIT_ROWS = \(([^)]+)\)/.exec(readFileSync(join(HERE, "studio.py"), "utf8"))[1].match(/"\d{5}"/g);
  assert.equal(new Set(rows).size, 10);
});

test("canvas_movie.py 는 Windows 에서 --channel 을 거절하고 다른 OS 에서는 받는다", (t) => {
  if (!needPython(t, PY)) return;
  // 꾸러미 없이 돌도록 numpy 와 stage 는 빈 모듈로, OS 는 표준 모듈을 부른 뒤에 바꿔 끼운다. 거절하지 않으면 없는 HTML 파일에서 멈춘다
  const code = `
import argparse, pathlib, runpy, shutil, sys, types, urllib.parse
sys.modules["numpy"], sys.modules["stage"] = types.ModuleType("numpy"), types.ModuleType("stage")
script, sys.platform = sys.argv[1], sys.argv[2]
sys.argv = [script, "none.html", "--still", "out.png", *sys.argv[3:]]
runpy.run_path(script, run_name="__main__")
`;
  const run = (...args) => {
    const r = spawnSync(PY.bin, ["-B", "-X", "utf8", "-c", code, join(HERE, "..", "scripts", "canvas_movie.py"), ...args], { encoding: "utf8", timeout: 60000, windowsHide: true, cwd: tmpdir() });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  has(run("win32", "--channel", "chrome"), 2, "Chrome can lock your account");
  for (const args of [["win32"], ["linux", "--channel", "chrome"], ["darwin", "--channel", "chrome"]]) {
    const r = run(...args);
    has(r, 2, "none.html");
    assert.ok(!r.out.includes("lock your account"), r.out);
  }
});

test("옛 파이썬 3.6 도 studio.py 를 읽어 판이 낮다고 말할 수 있다", (t) => {
  if (!needPython(t, PY)) return;
  const r = spawnSync(PY.bin, ["-B", "-X", "utf8", "-c", "import ast, sys; ast.parse(open(sys.argv[1], encoding='utf-8').read(), feature_version=(3, 6))", join(HERE, "studio.py")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});
