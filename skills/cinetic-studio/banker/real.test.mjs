// 진짜 도구로 하는 시험. 도구를 환경 변수로 받을 때만 돌고, 없으면 까닭을 적고 건너뛴다.
//   CINETIC_TEST_PYTHON   꾸러미 5개(브라우저 시험은 playwright 도)를 설치한 3.11 이상의 python
//   CINETIC_TEST_FFMPEG   ffmpeg 와 ffprobe(5.1 이상, libx264)가 든 폴더
//   CINETIC_TEST_BROWSER  Playwright 의 Chromium 이 든 폴더(PLAYWRIGHT_BROWSERS_PATH 로 씀). 꾸러미의 판과 짝이 맞아야 함
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import dgram from "node:dgram";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = join(HERE, "..", "scripts"), STUDIO = join(HERE, "studio.py");
const { CINETIC_TEST_PYTHON: PY, CINETIC_TEST_FFMPEG: FF, CINETIC_TEST_BROWSER: BROWSER } = process.env;
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
const env = { ...process.env, [pathKey]: [FF, process.env[pathKey]].filter(Boolean).join(delimiter), ...(BROWSER && { PLAYWRIGHT_BROWSERS_PATH: BROWSER }) };

const need = (t, ...names) => {
  const lost = names.filter((n) => !process.env[n]);
  if (lost.length) t.skip(`${lost.join(", ")} 를 주지 않음`);
  return lost.length === 0;
};
const has = (r, code, ...texts) => { assert.equal(r.code, code, r.out); for (const s of texts) assert.ok(r.out.includes(s), `${s}\n${r.out}`); };

function kit(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "cinetic 진짜-")));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* 지우지 못한 임시 폴더는 흠이 아님 */ } });
  const run = (bin, args) => {
    const r = spawnSync(bin, args, { encoding: "utf8", timeout: 600000, windowsHide: true, env, cwd: dir });
    return { code: r.status, out: `${r.stdout}${r.stderr}${r.error || ""}` };
  };
  const python = (...args) => run(PY, ["-B", "-X", "utf8", ...args]);
  const studio = (name, ...args) => python(STUDIO, name, "--dir", dir, ...args);
  const script = (text, ...args) => {
    writeFileSync(join(dir, "scene.py"), `import sys\nsys.path.insert(0, ${JSON.stringify(SCRIPTS)})\n${text}`);
    return python(join(dir, "scene.py"), ...args);
  };
  return { dir, run, python, studio, script };
}

// 4초, 640x360, 초당 30장
function approved(k) {
  writeFileSync(join(k.dir, "edit.json"), JSON.stringify([
    { frame: 0, kind: "product", label: "표가 움직임" }, { frame: 30, kind: "copy", label: "문구", line: "회의가 사라졌다", readable: 34, read_until: 100, carry: "움직이는 표" }]));
  has(k.studio("approve", "--gate", "story", "--size", "640x360", "--fps", "30", "--seconds", "4", "--product", "fictional", "--screens", "none", "--answer", "네"), 0);
}
function answerAll(k, out) {
  const keys = [...out.matchAll(/^까닭이 없음: ([^:]+):/gm)].map((m) => m[1]);
  writeFileSync(join(k.dir, "answers.json"), JSON.stringify(Object.fromEntries(keys.map((q) => [q, "시험 영상이라 일부러 둠"]))));
}
const TAGS = "scale=out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv";
const lavfi = (k, name, source, filter = TAGS) => has(k.run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", source, "-f", "lavfi", "-i", "sine=440:d=4:r=48000", "-ac", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-vf", filter, "-r", "30", "-c:a", "aac", "-t", "4", name]), 0);

test("진짜 ffmpeg: 움직이는 영상은 통과하고 검은 영상과 멈춘 영상은 떨어진다", (t) => {
  if (!need(t, "CINETIC_TEST_PYTHON", "CINETIC_TEST_FFMPEG")) return;
  const k = kit(t);
  approved(k);
  lavfi(k, "good.mp4", "testsrc2=s=640x360:r=30:d=4");
  answerAll(k, k.studio("check", "good.mp4").out);
  has(k.studio("check", "good.mp4"), 0, "흠 없음");
  const form = readFileSync(join(k.dir, "studio", "check-002", "verify.md"), "utf8"); // 까닭을 적은 장이 모두 그림에 있음
  assert.match(form, /번 장: [^\n]* 까닭: 시험 영상이라 일부러 둠\n  - 볼 곳: look-/);
  assert.ok(!form.includes("그 장을 뽑지 못함"), form);
  lavfi(k, "black.mp4", "color=black:s=640x360:r=30:d=4");
  has(k.studio("check", "black.mp4"), 1, "거의 모두가 검은 화면", "거의 모두가 멈춘 화면");
  lavfi(k, "still.mp4", "testsrc2=s=640x360:r=30:d=4", `select=eq(n\\,0),loop=119:1,setpts=N/30/TB,${TAGS}`);
  has(k.studio("check", "still.mp4"), 1, "거의 모두가 멈춘 화면");
  writeFileSync(join(k.dir, "broken.mp4"), "not a movie");
  has(k.studio("check", "broken.mp4"), 2, "검사하지 못함");
});

test("진짜 꾸러미: 빈칸 뒤의 한글이 제자리에 놓인다", (t) => {
  if (!need(t, "CINETIC_TEST_PYTHON")) return;
  const k = kit(t);
  has(k.studio("font"), 0);
  // 빈칸이 든 줄의 글자마다, 그 글자만 짠 것과 모양의 크기가 같은지 본다. 고치기 전에는 빈칸 뒤가 한 자리씩 밀렸다
  has(k.script(`
import lettering
font, text = "fonts/NotoSansKR-Regular.otf", "회의가 모두 사라졌다 end"
line = lettering.shape(font, text, features={"kern": False}).place(100, 0, 0)
seen = {c.start: c.path.computeTightBounds() for c in line.clusters}
want = [i for i, c in enumerate(text) if c != " "]
assert sorted(seen) == want, (sorted(seen), want)
for i in want:
    alone = lettering.shape(font, text[i]).place(100, 0, 0).path.computeTightBounds()
    b = seen[i]
    assert abs(b.width() - alone.width()) < .01 and abs(b.top() - alone.top()) < .01 and abs(b.height() - alone.height()) < .01, (i, text[i])
print("same", len(want))
`), 0, "same 12");
});

test("진짜 도구: 한글 문구와 소리를 렌더하고 합친 영상이 완료까지 간다", (t) => {
  if (!need(t, "CINETIC_TEST_PYTHON", "CINETIC_TEST_FFMPEG")) return;
  const k = kit(t);
  has(k.studio("doctor"), 0, "모두 됨");
  has(k.studio("font"), 0);
  approved(k);
  has(k.script(`
import numpy as np, skia, graphic, lettering, stage
line = lettering.shape("fonts/NotoSansKR-Regular.otf", "회의가 사라졌다")
def scene(t, frame):
    surface = skia.Surface(640, 360)
    c = surface.getCanvas()
    c.clear(skia.Color(245, 245, 240))
    c.drawRect(skia.Rect.MakeXYWH(40 + 120 * t, 250, 80, 60), skia.Paint(AntiAlias=True, Color=skia.Color(20, 90, 200)))
    c.drawPath(line.place(48, 320, 120 + 6 * t, align=.5, center_ink=True).path, skia.Paint(AntiAlias=True))
    return graphic.rgb(surface.makeImageSnapshot())
stage.render(scene, "picture.mp4", 4, width=640, height=360, fps=30, cache="parts", chunk=60, inputs=[__file__])
n = np.arange(4 * 48000) / 48000
bed = np.repeat((.2 * np.sin(2 * np.pi * 220 * n) * (1 + np.sin(2 * np.pi * 2 * n)))[:, None], 2, axis=1).astype(np.float32)
print(stage.finish("picture.mp4", "film.mp4", 4, 30, bed=bed))
`), 0);
  has(k.studio("approve", "--gate", "pictures", "--shown", "picture.mp4", "--answer", "네"), 0);
  has(k.studio("approve", "--gate", "music", "--shown", "film.mp4", "--answer", "네"), 0);
  answerAll(k, k.studio("check", "film.mp4").out);
  const c = k.studio("check", "film.mp4");
  has(c, 0, "흠 없음");
  const n = /^검사 ([0-9a-f]{8})/m.exec(c.out)[1];
  has(k.studio("report", "film.mp4", "--verdict", `REJECT, 검사 ${n}, 확인 번호 0000, 못 본 항목: 없음`), 1, "REJECT");
});

// WebSocket(페이지와 Worker)과 WebRTC 의 STUN 으로 밖에 닿아 보는 페이지.
// WebRTC 의 TURN(TCP)은 원본의 격리가 막지 못해 여기서 재지 않는다. SKILL.md 의 "함정" 에 적어 둠
const page = (tcp, udp) => `<!doctype html><meta charset="utf-8"><canvas id="c" width="64" height="36"></canvas><script>
try { new WebSocket("ws://127.0.0.1:${tcp}/p") } catch {}
try { new Worker(URL.createObjectURL(new Blob(['new WebSocket("ws://127.0.0.1:${tcp}/w")']))) } catch {}
try {
  const pc = new RTCPeerConnection({iceServers: [{urls: "stun:127.0.0.1:${udp}"}]})
  pc.createDataChannel("d"); pc.createOffer().then((o) => pc.setLocalDescription(o))
} catch {}
const canvas = document.getElementById("c"), g = canvas.getContext("2d")
window.cinetic = {canvas, fps: 30, frames: 2, cuts: [], ready: new Promise((r) => setTimeout(r, 3000)), draw(t, f) { g.fillStyle = "#28c"; g.fillRect(0, 0, 64, 36) }}
</script>`;
const PLAIN = `
import sys, time
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
    b = pw.chromium.launch()
    p = b.new_page()
    p.goto(sys.argv[1])
    time.sleep(4)
    b.close()
`;

test("진짜 브라우저: 격리하지 않은 페이지는 127.0.0.1 에 닿고, 캔버스 뽑기로 연 페이지는 닿지 않는다", async (t) => {
  if (!need(t, "CINETIC_TEST_PYTHON", "CINETIC_TEST_BROWSER")) return;
  const k = kit(t), got = { tcp: 0, udp: 0 };
  const server = net.createServer((s) => { got.tcp++; s.on("error", () => {}); s.destroy(); }), udp = dgram.createSocket("udp4", () => { got.udp++; });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  await new Promise((r) => udp.bind(0, "127.0.0.1", r));
  t.after(() => { server.close(); udp.close(); });
  const site = join(k.dir, "site"), film = join(site, "film.html");
  mkdirSync(site);
  writeFileSync(film, page(server.address().port, udp.address().port));
  writeFileSync(join(k.dir, "plain.py"), PLAIN);
  const wait = (...args) => new Promise((done) => {
    const p = spawn(PY, ["-B", "-X", "utf8", ...args], { env, cwd: k.dir, windowsHide: true, timeout: 180000 });
    let out = "";
    for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { out += d; });
    p.on("error", (e) => done({ code: -1, out: String(e) }));
    p.on("close", (code) => done({ code, out }));
  });
  // 먼저 격리하지 않고 열어, 이 페이지와 수신기로 잴 수 있는지 본다
  has(await wait(join(k.dir, "plain.py"), pathToFileURL(film).href), 0);
  assert.ok(got.tcp > 0 && got.udp > 0, JSON.stringify(got));
  Object.assign(got, { tcp: 0, udp: 0 });
  has(await wait(join(SCRIPTS, "canvas_movie.py"), film, "--still", join(k.dir, "still.png")), 0);
  assert.equal(readFileSync(join(k.dir, "still.png")).toString("latin1", 1, 4), "PNG");
  assert.deepEqual(got, { tcp: 0, udp: 0 });
});
