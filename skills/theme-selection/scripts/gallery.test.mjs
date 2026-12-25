// 테마 갤러리(gallery.mjs, gallery-pack.mjs)의 시험. 저장소 루트에서:
//
//     node --test skills/theme-selection/scripts/gallery.test.mjs
//
// transfer-string 길을 재는 시험은 Python 3.7 이상이 있어야 합니다(PATH, 보통 설치 폴더, TRANSFER_STRING_PYTHON).
// 없으면 실패로 알립니다. 건너뛰지 않습니다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import { request } from "node:http";
import { createServer } from "node:http";
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync, existsSync, utimesSync, chmodSync, readdirSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

import {
  PACKED, GALLERY_DIR, PackError, packString, parseString, unpackWithZlib, unpackGallery,
  transferStringCandidates, findTransferString, unpackWithTransferString, crc32,
} from "./gallery-pack.mjs";
import {
  galleryData, renderGallery, scriptJson, makeHandler, parseGalleryArgs, GalleryError, EXIT, stateDir, sandboxReason, userTag, browserCommand, openBrowser, browserFromEnv,
} from "./gallery.mjs";
import { parseArgs, resolveThemes, renderJson, OUT_NAMES, GROUPS, groupOf } from "./themes.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const GALLERY = join(HERE, "gallery.mjs");
const REPO_TEMPLATE = join(HERE, "..", "..", "..", "scripts", "theme-gallery", "gallery.html");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const TS = await findTransferString();
const needPython = () => assert.ok(TS.exe, `Python 3.7 이상이 없음(${TS.why}): 설치하거나 TRANSFER_STRING_PYTHON 에 절대 경로를 지정`);
const tmp = () => mkdtempSync(join(tmpdir(), "gallery-test-"));
// 서버를 띄운 시험의 폴더 정리. 서버는 포트를 닫은 뒤에 프로세스가 끝나고, Windows 는 그때까지 서버의 작업 폴더를 잠급니다
// (EPERM). rmSync 는 maxRetries 를 줘도 잠긴 폴더에 바로 던지므로 다시 시도하는 비동기 rm 을 씁니다.
const removeRoot = (root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

/* ------------------------------------------------------------ 묶음 형식 */

test("packString 과 unpackWithZlib 는 빈 것, 글, 바이너리를 그대로 되돌린다", () => {
  for (const data of [Buffer.alloc(0), Buffer.from("가나다 abc\n".repeat(500)), randomBytes(70000)]) {
    const text = packString(data, "x.bin");
    assert.match(text, /^TSTR/, "transfer-string 문자열은 TSTR 로 시작");
    assert.ok(unpackWithZlib(text).equals(data));
    assert.equal(parseString(text).method, 1, "방식은 deflate 고정");
  }
});

test("crc32 는 zlib 의 표준 값과 같다", () => {
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
});

test("깨진 문자열은 풀기 전에 PackError 로 멈춘다", () => {
  const good = Buffer.from(packString(Buffer.from("hello world ".repeat(50)), "a.txt"), "base64");
  const bad = (mutate, why) => {
    const blob = Buffer.from(good);
    mutate(blob);
    assert.throws(() => unpackWithZlib(blob.toString("base64")), PackError, why);
  };
  bad((b) => { b[20] ^= 0xff; }, "데이터 한 바이트");
  bad((b) => { b[0] = 0; }, "머리 표지");
  bad((b) => { b[3] = 2; }, "판");
  bad((b) => { b.writeUInt32BE(b.length + 1, 4); }, "길이 칸");
  assert.throws(() => unpackWithZlib("@@@@"), PackError, "Base64 가 아님");
  assert.throws(() => unpackWithZlib(good.subarray(0, 30).toString("base64")), PackError, "잘림");
});

// 🔴 검사합이 맞아도 머리의 원본 길이보다 크게 풀리는 데이터는 maxOutputLength 에서 멈춥니다.
test("머리의 원본 길이보다 크게 풀리는 데이터는 끝까지 풀지 않는다", () => {
  const data = Buffer.alloc(4 * 1024 * 1024);
  const packed = deflateRawSync(data, { level: 9 });
  const name = Buffer.from("bomb");
  const body = Buffer.concat([Buffer.from([0x10, 10, name.length]), name, Buffer.alloc(8), packed]);
  const head = Buffer.concat([Buffer.from([0x4d, 0x24, 0xd1, 1]), Buffer.alloc(4), body]);
  head.writeUInt32BE(head.length + 4, 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(head));
  assert.throws(() => unpackWithZlib(Buffer.concat([head, crc]).toString("base64")), /압축 해제 실패/);
});

test("Node 길은 deflate 와 stored 만 받는다(LZMA2 는 transfer-string 길만)", () => {
  // LZMA2 는 방식 칸 뒤에 사전 크기 바이트가 하나 더 있습니다.
  const name = Buffer.from("x");
  const body = Buffer.concat([Buffer.from([(3 << 4) | 1, 20, 1, name.length]), name, Buffer.alloc(8), Buffer.from([1, 2, 3])]);
  const head = Buffer.concat([Buffer.from([0x4d, 0x24, 0xd1, 1]), Buffer.alloc(4), body]);
  head.writeUInt32BE(head.length + 4, 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(head));
  const text = Buffer.concat([head, crc]).toString("base64");
  assert.equal(parseString(text).method, 3);
  assert.throws(() => unpackWithZlib(text), /Node 로 풀 수 없는 방식 3/);
});

test("묶은 문자열은 transfer_string.py 가 풀고, transfer_string.py 가 만든 문자열은 parseString 이 읽는다", () => {
  needPython();
  const data = Buffer.from(`${"테마 갤러리 ".repeat(300)}${randomBytes(64).toString("hex")}`);
  assert.ok(unpackWithTransferString(packString(data, "t.txt"), "t.txt", TS).equals(data));
  const dir = tmp();
  try {
    writeFileSync(join(dir, "src.txt"), data);
    const r = spawnSync(TS.exe, ["-I", TS.script, "compress", join(dir, "src.txt"), "--no-clipboard"], { encoding: "utf8", cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    const text = readFileSync(join(dir, "src.txt.b64"), "utf8");
    const frame = parseString(text);
    assert.equal(frame.orig, data.length);
    assert.equal(frame.name, "src.txt");
    if (frame.method <= 1) assert.ok(unpackWithZlib(text).equals(data));
    else assert.throws(() => unpackWithZlib(text), /Node 로 풀 수 없는 방식/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------ 배포 묶음 */

test("배포 묶음은 고정한 sha256 과 같고, 풀면 원본 sha256 과 길이가 맞다", () => {
  for (const key of ["html", "font"]) {
    const entry = PACKED[key];
    const text = readFileSync(join(GALLERY_DIR, entry.file), "utf8");
    assert.equal(sha256(Buffer.from(text, "utf8")), entry.packedSha256, `${entry.file} 의 묶음 sha256`);
    const data = unpackWithZlib(text);
    assert.equal(data.length, entry.size);
    assert.equal(sha256(data), entry.sha256);
    assert.equal(parseString(text).name, entry.name);
  }
});

test("갤러리 틀 묶음은 저장소의 원본(scripts/theme-gallery/gallery.html)과 같다", () => {
  assert.ok(existsSync(REPO_TEMPLATE), "저장소 원본이 없음: 저장소에서 시험을 돌린다");
  const packed = unpackWithZlib(readFileSync(join(GALLERY_DIR, PACKED.html.file), "utf8"));
  assert.ok(packed.equals(readFileSync(REPO_TEMPLATE)), "원본을 고친 뒤 node scripts/pack-theme-gallery.mjs 를 돌리지 않음");
});

test("글꼴 묶음 옆에 SIL OFL 1.1 고지가 있다", () => {
  const ofl = readFileSync(join(GALLERY_DIR, "OFL-NotoSansKR.md"), "utf8");
  assert.match(ofl, /SIL OPEN FONT LICENSE Version 1\.1/i);
});

test("unpackGallery: Python 이 있으면 transfer-string, 없으면 zlib 으로 풀고 결과가 같다", async () => {
  needPython();
  const viaTs = await unpackGallery();
  assert.equal(viaTs.via, "transfer-string");
  assert.equal(viaTs.python, TS.exe);
  const viaZlib = await unpackGallery({ noPython: true });
  assert.equal(viaZlib.via, "zlib");
  assert.equal(viaZlib.html, viaTs.html);
  assert.ok(viaZlib.font.equals(viaTs.font));
  const none = await unpackGallery({ env: { ...process.env, TRANSFER_STRING_PYTHON: join(tmpdir(), "no-such-python") } });
  assert.equal(none.via, "zlib");
  assert.match(none.notes.join("\n"), /Python 3\.7 이상 없음/);
});

test("바뀐 묶음 파일은 디코더에 넣지 않고 멈춘다", async () => {
  const dir = tmp();
  try {
    for (const key of ["html", "font"]) copyFileSync(join(GALLERY_DIR, PACKED[key].file), join(dir, PACKED[key].file));
    const text = readFileSync(join(dir, PACKED.html.file), "utf8");
    writeFileSync(join(dir, PACKED.html.file), `${text.slice(0, -8)}AAAAAAAA`);
    await assert.rejects(unpackGallery({ dir, noPython: true }), /배포한 묶음과 다릅니다/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("transfer-string 은 두 설치 길의 이웃 폴더에서 찾는다", async () => {
  const [plugin, codexNpm] = transferStringCandidates(join("/x", "skills", "theme-selection"));
  assert.equal(plugin, join("/x", "skills", "transfer-string", "scripts", "transfer-string.mjs"));
  assert.equal(codexNpm, join("/x", "skills", "banker-transfer-string", "scripts", "transfer-string.mjs"));
  needPython();
  // Codex npm 길처럼 banker-<이름> 폴더로 옮긴 사본에서도 찾는다.
  const root = tmp();
  try {
    const ts = join(root, "banker-transfer-string", "scripts");
    mkdirSync(ts, { recursive: true });
    for (const f of ["transfer-string.mjs", "transfer_string.py"]) {
      copyFileSync(join(HERE, "..", "..", "transfer-string", "scripts", f), join(ts, f));
    }
    const found = await findTransferString(process.env, join(root, "banker-theme-selection"));
    assert.equal(found.launcher, join(ts, "transfer-string.mjs"));
    assert.ok(found.exe);
    const missing = await findTransferString(process.env, join(root, "nowhere", "theme-selection"));
    assert.match(missing.why, /transfer-string 스킬을 찾지 못함/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------ 갤러리 글 */

const template = () => unpackWithZlib(readFileSync(join(GALLERY_DIR, PACKED.html.file), "utf8")).toString("utf8");

test("갤러리 JSON 의 팔레트는 엔진 json 출력과 같고, 무리는 groupOf 이다", () => {
  const opts = parseArgs(["json"]);
  const resolved = resolveThemes(opts);
  const data = galleryData(resolved, opts);
  const json = JSON.parse(renderJson(resolved, opts));
  assert.equal(data.themes.length, 74);
  assert.equal(data.default, resolved.default);
  assert.deepEqual(data.groups.map((g) => g.id), GROUPS.map((g) => g.id));
  for (const theme of data.themes) {
    assert.deepEqual(theme.light, json.themes[theme.slug].light);
    assert.deepEqual(theme.dark, json.themes[theme.slug].dark);
    assert.equal(theme.group, groupOf(resolved.themes.get(theme.slug).light));
    assert.deepEqual(Object.keys(theme.light), OUT_NAMES);
  }
  const only = galleryData(resolveThemes(parseArgs(["json", "--only", "stripe,airbnb", "--default", "stripe"])), opts);
  assert.deepEqual(only.themes.map((t) => t.slug), ["airbnb", "stripe"]);
  assert.equal(only.default, "stripe");
});

// 🔴 고치기 전 갤러리는 팔레트 이름 하나(label-on-page-accent)를 읽지 않아 버튼 글자가 바탕에 묻혔습니다.
// 틀이 쓰는 --demo-* 는 모두 DEMO_VARS 에 있고, DEMO_VARS 와 CHROME_VARS 의 팔레트 이름은 모두 엔진이 냅니다.
test("틀이 쓰는 색 이름은 모두 엔진의 팔레트 이름에서 온다", () => {
  const html = template();
  const demoVars = JSON.parse(html.match(/var DEMO_VARS = (\{[^}]*\});/)[1]);
  const chromeVars = JSON.parse(html.match(/var CHROME_VARS = (\[[^\]]*\]);/)[1]);
  for (const name of [...Object.values(demoVars), ...chromeVars]) assert.ok(OUT_NAMES.includes(name), `${name} 은 엔진이 내지 않음`);
  const used = new Set([...html.matchAll(/var\((--demo-[a-z-]+)\)/g)].map((m) => m[1]));
  for (const name of used) assert.ok(name in demoVars || name === "--demo-shadow", `${name} 을 스크립트가 넣지 않음`);
  const chromeUsed = new Set([...html.matchAll(/var\(--((?!demo-)[a-z-]+)\)/g)].map((m) => m[1]));
  for (const name of chromeUsed) assert.ok(chromeVars.includes(name) || name === "shadow", `--${name} 을 스크립트가 넣지 않음`);
});

test("틀은 인터넷 주소를 쓰지 않고, CSP 로 같은 서버 밖을 막는다", () => {
  const html = template();
  const urls = [...html.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((m) => m[0]);
  assert.deepEqual([...new Set(urls)], ["http://www.w3.org/2000/svg"], "SVG 이름공간만 허용");
  assert.match(html, /Content-Security-Policy" content="default-src 'none';[^"]*connect-src 'self'/);
  assert.equal(html.split("__GALLERY_DATA__").length, 2, "자리 표시는 하나");
});

test("테마 JSON 은 스크립트 블록을 닫을 수 없게 넣는다", () => {
  const evil = { themes: [{ label: "</script><img src=x onerror=alert(1)>\u2028" }] };
  const out = scriptJson(evil);
  assert.ok(!out.includes("<") && !out.includes(">") && !out.includes("\u2028"));
  assert.deepEqual(JSON.parse(out), evil);
  const html = renderGallery("<script>__GALLERY_DATA__</script>", evil);
  assert.equal(html.match(/<\/script>/g).length, 1);
  assert.throws(() => renderGallery("no placeholder", evil), PackError);
});

/* ------------------------------------------------------------ 서버 처리기 */

function call(port, { method = "GET", path, host = `127.0.0.1:${port}`, headers = {}, body = "" }) {
  return new Promise((ok, fail) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { Host: host, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", fail);
    req.end(body);
  });
}

test("서버는 Host, 토큰, Origin, Content-Type, 목록 밖 slug 를 거절하고 맞는 것만 받는다", async () => {
  const picks = [];
  let server;
  const token = "a".repeat(32);
  server = createServer(makeHandler({
    token, html: "<p>hi</p>", font: Buffer.from("FONT"), slugs: new Set(["stripe", "airbnb", "boom"]), labels: new Map([["stripe", "Stripe"], ["airbnb", "Airbnb"]]),
    port: () => server.address().port,
    onPick: (slug) => {
      if (slug === "boom") throw new Error("disk full");
      if (!picks.length) picks.push(slug);
      return picks[0];
    },
  }));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  const json = { "Content-Type": "application/json" };
  try {
    assert.equal((await call(port, { path: `/${token}/`, host: "evil.example:80" })).status, 421);
    assert.equal((await call(port, { path: `/${"b".repeat(32)}/` })).status, 404);
    const page = await call(port, { path: `/${token}/` });
    assert.equal(page.status, 200);
    assert.equal(page.body.toString(), "<p>hi</p>");
    assert.equal(page.headers["cache-control"], "no-store");
    assert.equal((await call(port, { path: `/${token}/`, host: `localhost:${port}` })).status, 200);
    assert.equal((await call(port, { path: `/${token}/font.ttf` })).body.toString(), "FONT");
    assert.equal((await call(port, { method: "POST", path: `/${token}/pick`, body: '{"slug":"stripe"}' })).status, 415);
    assert.equal((await call(port, { method: "POST", path: `/${token}/pick`, headers: { ...json, Origin: "http://evil.example" }, body: '{"slug":"stripe"}' })).status, 403);
    assert.equal((await call(port, { method: "POST", path: `/${token}/pick`, headers: json, body: '{"slug":"nope"}' })).status, 400);
    assert.equal((await call(port, { method: "POST", path: `/${token}/pick`, headers: json, body: "{" })).status, 400);
    assert.deepEqual(picks, []);
    const ok = await call(port, { method: "POST", path: `/${token}/pick`, headers: { ...json, Origin: `http://127.0.0.1:${port}` }, body: '{"slug":"stripe"}' });
    assert.equal(ok.status, 200);
    assert.deepEqual(JSON.parse(ok.body), { ok: true, slug: "stripe", label: "Stripe" });
    assert.deepEqual(picks, ["stripe"]);
    // 첫 고르기만 받습니다. 같은 것은 200, 다른 것은 409 와 이미 정한 테마.
    assert.equal((await call(port, { method: "POST", path: `/${token}/pick`, headers: json, body: '{"slug":"stripe"}' })).status, 200);
    const other = await call(port, { method: "POST", path: `/${token}/pick`, headers: json, body: '{"slug":"airbnb"}' });
    assert.equal(other.status, 409);
    assert.deepEqual(JSON.parse(other.body), { ok: false, slug: "stripe", label: "Stripe" });
    assert.deepEqual(picks, ["stripe"]);
    // 기록이 실패해도 서버는 죽지 않고 500 으로 답합니다.
    assert.equal((await call(port, { method: "POST", path: `/${token}/pick`, headers: json, body: '{"slug":"boom"}' })).status, 500);
    assert.equal((await call(port, { path: `/${token}/` })).status, 200);
    assert.equal((await call(port, { method: "DELETE", path: `/${token}/pick` })).status, 405);
    // 끝내기는 HTTP 가 아니라 상태 폴더의 stop.json 으로 합니다.
    assert.equal((await call(port, { method: "POST", path: `/${token}/stop`, headers: json, body: "{}" })).status, 405);
  } finally {
    server.close();
  }
});

/* ------------------------------------------------------------ CLI */

test("인자: 엔진 옵션 셋과 갤러리 옵션만 받는다", () => {
  assert.deepEqual(parseGalleryArgs(["--only", "a,b", "--minutes", "5"]).engine, ["--only", "a,b"]);
  assert.equal(parseGalleryArgs(["--wait", "0123456789abcdef", "--seconds", "9"]).seconds, 9);
  assert.equal(parseGalleryArgs([]).open, true);
  assert.equal(parseGalleryArgs(["--no-open"]).open, false);
  for (const bad of [["--out", "x"], ["--wait", "../x"], ["--minutes", "0"], ["--seconds", "x"], ["--only"]]) {
    assert.throws(() => parseGalleryArgs(bad), GalleryError, bad.join(" "));
  }
});

// 🔴 띄우기 시험은 --no-open 으로 실제 브라우저를 열지 않습니다(화면이 있는 개발 PC 에서도).
function cli(args, env) {
  const starts = !args.some((a) => ["--wait", "--stop", "--serve", "-h", "--help"].includes(a));
  return spawnSync(process.execPath, [GALLERY, ...args, ...(starts ? ["--no-open"] : [])], { encoding: "utf8", env, timeout: 90000 });
}

test("CLI: 띄우기, 페이지와 글꼴 받기, 테마 정하기, --wait 로 받기, 서버가 스스로 끝남", async () => {
  const root = tmp();
  const env = { ...process.env, TMPDIR: root, TEMP: root, TMP: root, SSH_CONNECTION: "" };
  let id = null;
  try {
    assert.equal(cli(["--only", "nope"], env).status, EXIT.usage, "남은 테마 없음");
    const typo = cli(["--only", "airbnb,linear", "--default", "airbnb"], env);
    assert.equal(typo.status, EXIT.usage, "없는 슬러그가 섞임");
    assert.match(typo.stderr, /no such theme: "linear"/);
    assert.equal(cli(["--out", "x.html"], env).status, EXIT.usage);
    const r = cli(["--only", "airbnb,stripe", "--default", "stripe"], env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^브라우저: 열지 않았습니다\(--no-open\)/m);
    const result = r.stdout.match(/GALLERY_RESULT id=([0-9a-f]{16}) port=(\d+) via=(\S+) themes=(\d+) url=(\S+)/);
    assert.ok(result, r.stdout);
    [, id] = result;
    assert.equal(result[4], "2");
    assert.equal(result[3], TS.exe ? "transfer-string" : "zlib");
    const url = new URL(result[5]);
    const port = Number(url.port);
    const page = await call(port, { path: url.pathname });
    assert.equal(page.status, 200);
    const data = JSON.parse(page.body.toString().match(/<script id="gallery-data" type="application\/json">(.*?)<\/script>/s)[1]);
    assert.deepEqual(data.themes.map((t) => t.slug), ["airbnb", "stripe"]);
    assert.equal(data.default, "stripe");
    const font = await call(port, { path: `${url.pathname}font.ttf` });
    assert.equal(sha256(font.body), PACKED.font.sha256);
    const notYet = cli(["--wait", id, "--seconds", "1"], env);
    assert.equal(notYet.status, EXIT.notYet);
    assert.match(notYet.stdout, /GALLERY_WAITING/);
    const pick = await call(port, { method: "POST", path: `${url.pathname}pick`, headers: { "Content-Type": "application/json" }, body: '{"slug":"airbnb"}' });
    assert.equal(pick.status, 200);
    const got = cli(["--wait", id, "--seconds", "10"], env);
    assert.equal(got.status, 0, got.stderr);
    assert.match(got.stdout, /GALLERY_PICK slug=airbnb/);
    const again = cli(["--wait", id, "--seconds", "2"], env);
    assert.equal(again.status, 0, "겹쳐 돈 --wait 도 같은 slug 를 받아야 함");
    assert.match(again.stdout, /GALLERY_PICK slug=airbnb/);
    assert.match(r.stdout, /고른 테마 받기: node '[^']+gallery\.mjs' --wait [0-9a-f]{16}/);
    // 테마를 정하면 서버는 곧 끝납니다.
    let closed = false;
    for (let i = 0; i < 40 && !closed; i += 1) {
      await new Promise((ok) => { setTimeout(ok, 100); });
      closed = await call(port, { path: url.pathname }).then(() => false, () => true);
    }
    assert.ok(closed, "테마를 정한 뒤에도 서버가 남음");
    id = null;
  } finally {
    if (id) cli(["--stop", id], env);
    await removeRoot(root);
  }
});

test("CLI: 테마를 정한 뒤 --wait 없이 --stop 해도 그 결정을 알린다", async () => {
  const root = tmp();
  const env = { ...process.env, TMPDIR: root, TEMP: root, TMP: root, SSH_CONNECTION: "" };
  let id = null;
  try {
    const r = cli(["--only", "airbnb,stripe"], env);
    assert.equal(r.status, 0, r.stderr);
    const result = r.stdout.match(/GALLERY_RESULT id=([0-9a-f]{16}) port=\d+ via=\S+ themes=\d+ url=(\S+)/);
    [, id] = result;
    const url = new URL(result[2]);
    const pick = await call(Number(url.port), { method: "POST", path: `${url.pathname}pick`, headers: { "Content-Type": "application/json" }, body: '{"slug":"stripe"}' });
    assert.equal(pick.status, 200);
    const st = cli(["--stop", id], env);
    assert.equal(st.status, 0, st.stderr);
    assert.match(st.stdout, /(이미 끝난 갤러리입니다|갤러리 서버를 끝냈습니다)\./);
    assert.match(st.stdout, /GALLERY_PICK slug=stripe/, "받지 않은 결정이 폴더와 함께 사라짐");
    assert.equal(existsSync(stateDir(id, root)), false, "--stop 뒤에는 폴더가 없어야 함");
    id = null;
  } finally {
    if (id) cli(["--stop", id], env);
    await removeRoot(root);
  }
});

test("CLI: --stop 은 서버를 끝내고, 끝난 갤러리의 --wait 는 4 로 끝난다", async () => {
  const root = tmp();
  const env = { ...process.env, TMPDIR: root, TEMP: root, TMP: root };
  try {
    const r = cli(["--only", "stripe"], env);
    assert.equal(r.status, 0, r.stderr);
    const [, id, port] = r.stdout.match(/GALLERY_RESULT id=([0-9a-f]{16}) port=(\d+)/);
    const stopped = cli(["--stop", id], env);
    assert.equal(stopped.status, 0);
    assert.match(stopped.stdout, /끝냈습니다/);
    let closed = false;
    for (let i = 0; i < 40 && !closed; i += 1) {
      await new Promise((ok) => { setTimeout(ok, 100); });
      closed = await call(Number(port), { path: "/" }).then(() => false, () => true);
    }
    assert.ok(closed, "--stop 뒤에도 서버가 남음");
    assert.equal(cli(["--wait", id, "--seconds", "1"], env).status, EXIT.ended);
  } finally {
    await removeRoot(root);
  }
});

async function closedSoon(port, path) {
  for (let i = 0; i < 40; i += 1) {
    await new Promise((ok) => { setTimeout(ok, 100); });
    if (await call(port, { path }).then(() => false, () => true)) return true;
  }
  return false;
}

test("CLI: 상태 폴더가 지워지면 서버도 닫는다", async () => {
  const root = tmp();
  const env = { ...process.env, TMPDIR: root, TEMP: root, TMP: root };
  let id = null;
  try {
    const r = cli(["--only", "stripe"], env);
    assert.equal(r.status, 0, r.stderr);
    let port;
    [, id, port] = r.stdout.match(/GALLERY_RESULT id=([0-9a-f]{16}) port=(\d+)/);
    rmSync(stateDir(id, root), { recursive: true, force: true });
    assert.ok(await closedSoon(Number(port), "/"), "상태 폴더를 지운 뒤에도 서버가 남음");
    id = null;
  } finally {
    await removeRoot(root);
  }
});

test("CLI: --stop 은 서버가 닫히지 않으면 끝냈다고 하지 않고 5 로 끝난다", () => {
  const root = tmp();
  const env = { ...process.env, TMPDIR: root, TEMP: root, TMP: root };
  try {
    const id = "0123456789abcdef";
    const dir = stateDir(id, root);
    mkdirSync(dir, { recursive: true });
    // 살아 있지만 stop.json 을 보지 않는 프로세스(이 시험 프로세스)를 서버로 꾸밉니다.
    writeFileSync(join(dir, "state.json"), JSON.stringify({ ok: true, pid: process.pid, port: 9, token: "x", minutes: 30, startedAt: new Date().toISOString() }));
    // beat 가 살아 있는 서버처럼 보이게 시각을 앞으로 둡니다.
    const beat = join(dir, "beat");
    writeFileSync(beat, "");
    const later = new Date(Date.now() + 120000);
    utimesSync(beat, later, later);
    const r = cli(["--stop", id], env);
    assert.equal(r.status, EXIT.notStopped, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /끝냈습니다/);
    assert.match(r.stderr, /닫히지 않았습니다/);
    assert.match(r.stderr, /길어야 30분 뒤/);
    assert.ok(existsSync(join(dir, "stop.json")), "끝냄 요청이 남아 있어야 함");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI: 서버가 끝냄 표지 없이 죽으면 --wait 는 4, --stop 은 이미 꺼졌다고 알린다", async () => {
  const root = tmp();
  const env = { ...process.env, TMPDIR: root, TEMP: root, TMP: root };
  try {
    for (const then of ["wait", "stop"]) {
      const r = cli(["--only", "stripe"], env);
      assert.equal(r.status, 0, r.stderr);
      const [, id] = r.stdout.match(/GALLERY_RESULT id=([0-9a-f]{16})/);
      const state = JSON.parse(readFileSync(join(stateDir(id, root), "state.json"), "utf8"));
      process.kill(state.pid, "SIGKILL");
      // 죽은 서버의 beat 를 오래된 것으로 만듭니다(BEAT_STALE_MS 를 기다리지 않음).
      const old = new Date(Date.now() - 60000);
      utimesSync(join(stateDir(id, root), "beat"), old, old);
      if (then === "wait") {
        const w = cli(["--wait", id, "--seconds", "30"], env);
        assert.equal(w.status, EXIT.ended, w.stdout + w.stderr);
        assert.match(w.stderr, /응답 없이 꺼짐/);
        assert.doesNotMatch(w.stdout, /아직 고르지 않았습니다/);
      } else {
        const st = cli(["--stop", id], env);
        assert.equal(st.status, 0, st.stderr);
        assert.match(st.stdout, /이미 꺼져 있었습니다/);
        assert.doesNotMatch(st.stdout, /끝냈습니다/);
      }
    }
  } finally {
    await removeRoot(root);
  }
});

test("CLI: 없는 id 는 --wait, --stop 모두 4 이고, 임시 폴더를 쓰지 못하면 4 로 알린다", () => {
  const root = tmp();
  const env = { ...process.env, TMPDIR: root, TEMP: root, TMP: root };
  try {
    assert.equal(cli(["--wait", "0123456789abcdef", "--seconds", "1"], env).status, EXIT.ended);
    assert.equal(cli(["--stop", "0123456789abcdef"], env).status, EXIT.ended);
    assert.deepEqual(readdirSync(root), [], "--wait, --stop 은 바탕 폴더를 만들지 않음");
    // 폴더 권한으로 쓰기를 막는 것은 POSIX 의 일반 사용자에서만 됩니다(Windows 와 root 는 막히지 않음).
    if (typeof process.getuid === "function" && process.getuid() !== 0) {
      chmodSync(root, 0o500);
      const r = cli(["--only", "stripe"], env);
      assert.equal(r.status, EXIT.ended, r.stderr);
      assert.match(r.stderr, /임시 폴더를 다루지 못했습니다/);
    }
  } finally {
    if (process.platform !== "win32") chmodSync(root, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI: 살아 있는 서버는 beat 를 새로 써서 10초가 지나도 꺼진 것으로 보이지 않는다", async () => {
  const root = tmp();
  const env = { ...process.env, TMPDIR: root, TEMP: root, TMP: root };
  let id = null;
  try {
    const r = cli(["--only", "stripe"], env);
    assert.equal(r.status, 0, r.stderr);
    [, id] = r.stdout.match(/GALLERY_RESULT id=([0-9a-f]{16})/);
    await new Promise((ok) => { setTimeout(ok, 12000); });
    const w = cli(["--wait", id, "--seconds", "1"], env);
    assert.equal(w.status, EXIT.notYet, w.stdout + w.stderr);
    assert.match(w.stdout, /GALLERY_WAITING/);
  } finally {
    if (id) cli(["--stop", id], env);
    await removeRoot(root);
  }
});

test("Codex Linux 샌드박스 안에서는 띄우지 않고 까닭을 알린다(서버가 명령과 함께 죽음)", () => {
  const init = (text) => () => text;
  assert.match(sandboxReason(init("codex-linux-sandbox\0--sandbox-policy-cwd\0/tmp\0"), "linux"), /codex-linux-sandbox 샌드박스 안/);
  assert.match(sandboxReason(init("/usr/bin/bwrap\0--die-with-parent\0"), "linux"), /bwrap 샌드박스 안/);
  assert.equal(sandboxReason(init("/usr/lib/systemd/systemd\0--switched-root\0"), "linux"), null);
  assert.equal(sandboxReason(init("/sbin/init\0"), "linux"), null);
  assert.equal(sandboxReason(() => { throw new Error("EACCES"); }, "linux"), null);
  assert.equal(sandboxReason(init("codex-linux-sandbox\0"), "darwin"), null);
});

test("사용자 표지: POSIX 는 uid, Windows 는 USERNAME 을 먼저 쓰고 userInfo 예외에도 죽지 않는다", () => {
  const throws = () => { const e = new Error("uv_os_get_passwd returned ENOMEM"); e.code = "ERR_SYSTEM_ERROR"; throw e; };
  assert.equal(userTag(() => 501, {}, throws), "501");
  // Codex Windows elevated 샌드박스: 계정은 CodexSandboxOffline, USERNAME 은 바깥 사용자, userInfo 는 ENOMEM(2026-12-08 실측).
  assert.equal(userTag(null, { USERNAME: "kaydash" }, throws), "kaydash");
  assert.equal(userTag(null, { USERNAME: "kay dash.Kim" }, () => ({ username: "x" })), "kay_dash_Kim");
  assert.equal(userTag(null, {}, () => ({ username: "tester" })), "tester");
  assert.equal(userTag(null, {}, throws), "user");
  assert.equal(userTag(null, { USERNAME: "" }, () => ({ username: "" })), "user");
});

test("브라우저: OS 마다 여는 명령, SSH 와 화면 없는 Linux 는 열지 않음", () => {
  const url = "http://127.0.0.1:5000/abc/";
  assert.deepEqual(browserCommand(url, "darwin", {}), { cmd: "/usr/bin/open", args: [url] });
  assert.deepEqual(browserCommand(url, "win32", { SystemRoot: "D:\\Win" }), { cmd: "D:\\Win\\System32\\rundll32.exe", args: ["url.dll,FileProtocolHandler", url] });
  assert.equal(browserCommand(url, "win32", {}).cmd, "C:\\Windows\\System32\\rundll32.exe");
  assert.deepEqual(browserCommand(url, "linux", { DISPLAY: ":0" }), { cmd: "xdg-open", args: [url] });
  assert.deepEqual(browserCommand(url, "linux", { WAYLAND_DISPLAY: "wayland-0" }), { cmd: "xdg-open", args: [url] });
  assert.match(browserCommand(url, "linux", {}).skip, /화면이 없습니다/);
  for (const platform of ["linux", "darwin", "win32"]) {
    assert.match(browserCommand(url, platform, { SSH_CONNECTION: "1.2.3.4 5 6.7.8.9 22", DISPLAY: ":0" }).skip, /SSH/, platform);
    assert.match(browserCommand(url, platform, { SSH_TTY: "/dev/pts/1" }).skip, /SSH/, platform);
  }
});

test("브라우저: 열면 분리 실행하고, 실행 파일이 없거나 던져도 갤러리는 까닭만 알린다", async () => {
  const url = "http://127.0.0.1:5000/abc/";
  const plan = { cmd: "/x/opener", args: [url] };
  const fake = (event, payload) => (cmd, args, options) => {
    const child = new EventEmitter();
    child.unref = () => { child.unrefed = true; };
    child.seen = { cmd, args, options };
    fake.last = child;
    setImmediate(() => child.emit(event, payload));
    return child;
  };
  assert.match(await openBrowser(url, fake("spawn"), plan), /기본 브라우저로 열었습니다\(opener\)/);
  assert.deepEqual(fake.last.seen.args, [url]);
  assert.equal(fake.last.seen.options.detached, true);
  assert.equal(fake.last.seen.options.stdio, "ignore");
  assert.equal(fake.last.unrefed, true);
  const missing = Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
  assert.match(await openBrowser(url, fake("error", missing), plan), /열지 못했습니다\(ENOENT\)\. 주소를 직접 여십시오/);
  assert.match(await openBrowser(url, () => { throw Object.assign(new Error("x"), { code: "EACCES" }); }, plan), /열지 못했습니다\(EACCES\)/);
  assert.match(await openBrowser(url, fake("spawn"), { skip: "화면이 없습니다" }), /브라우저: 화면이 없습니다\. 주소를 직접 여십시오/);
});

test("브라우저: BROWSER 가 절대 경로 하나면 SSH 여도 그것으로 연다(VS Code 원격의 도우미)", () => {
  const url = "http://127.0.0.1:5000/abc/";
  const helper = "/home/u/.vscode-server/cli/servers/Stable-x/server/bin/helpers/browser.sh";
  assert.deepEqual(browserCommand(url, "linux", { BROWSER: helper, SSH_CONNECTION: "1 2 3 4" }), { cmd: helper, args: [url] });
  assert.equal(browserFromEnv(`${helper}:/usr/bin/firefox`, "linux"), helper);
  assert.equal(browserFromEnv("C:\\Tools\\open.exe;D:\\x.exe", "win32"), "C:\\Tools\\open.exe");
  for (const ignored of ["", "firefox", "firefox %s", "/opt/my browser/run", "/usr/bin/w3m %s", "relative/browser.sh"]) {
    assert.equal(browserFromEnv(ignored, "linux"), null, ignored);
  }
  assert.match(browserCommand(url, "linux", { BROWSER: "firefox", SSH_CONNECTION: "1 2 3 4" }).skip, /SSH/);
});
