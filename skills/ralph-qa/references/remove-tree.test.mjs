// Tests for remove-tree.mjs. Run: node --test skills/ralph-qa/references/remove-tree.test.mjs
// Every folder here has a Korean name and an emoji in its path: on Windows with Node 23, 24.0 to 24.13.0 or 25.0 to 25.3
// a call that goes through fs.rmSync ends this file's whole process, so nothing here (the clean-up too) uses it.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after, test } from "node:test";
import { removeFile, removeTree } from "./remove-tree.mjs";

const WIN = process.platform === "win32";
const ROOT = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), "remove-tree-")));
after(() => fs.promises.rm(ROOT, { recursive: true, force: true }));
let made = 0;
const space = () => {
  const dir = join(ROOT, String((made += 1)), "홍길동 😀");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const put = (file, text = "x") => {
  fs.mkdirSync(dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const there = (p) => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;
const linkTo = (target, at) => fs.symlinkSync(target, at, "junction"); // a junction needs no rights on Windows
// Runs fn while fs.<name> is `fake(real)`.
function withFs(name, fake, fn) {
  const real = fs[name];
  fs[name] = fake(real);
  syncBuiltinESMExports();
  try {
    return fn();
  } finally {
    fs[name] = real;
    syncBuiltinESMExports();
  }
}

test("a folder goes with the files and folders it holds, and what stands beside it stays", () => {
  const dir = space();
  const tree = join(dir, "지울 폴더");
  for (const f of ["a.txt", ".숨김", "한글 파일.txt", "🗑️.md", join("안쪽 폴더", "b.txt"), join("안쪽 폴더", "더 안쪽", "c.txt")]) put(join(tree, f));
  fs.mkdirSync(join(tree, "빈 폴더 📁"));
  const beside = put(join(dir, "지울 폴더 아님", "d.txt"));
  removeTree(tree);
  assert.deepEqual(fs.readdirSync(dir), [basename(dirname(beside))]);
  assert.ok(there(beside));
});

test("a deep folder, past the 260 characters of a plain Windows path, goes whole", () => {
  const dir = space();
  const tree = join(dir, "깊은");
  put(join(tree, ...Array.from({ length: 30 }, (_, i) => `깊은 폴더의 이름 ${i}`), "끝.txt"));
  removeTree(tree);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("a link to a folder goes and the folder it leads to stays whole: alone, inside a tree, broken, ending in a slash", () => {
  const dir = space();
  const kept = put(join(dir, "남을 폴더", "안.txt"));
  for (const name of ["링크", "링크/"]) {
    linkTo(dirname(kept), join(dir, "링크"));
    removeTree(join(dir, name));
    assert.ok(!there(join(dir, "링크")), name);
  }
  put(join(dir, "나무", "a.txt"));
  linkTo(dirname(kept), join(dir, "나무", "링크"));
  linkTo(join(dir, "없음"), join(dir, "나무", "끊긴 링크"));
  removeTree(join(dir, "나무"));
  linkTo(join(dir, "없음"), join(dir, "끊긴 링크"));
  removeTree(join(dir, "끊긴 링크"));
  linkTo(dirname(kept), join(dir, "링크"));
  removeFile(join(dir, "링크"));
  assert.deepEqual(fs.readdirSync(dir), ["남을 폴더"]);
  assert.equal(fs.readFileSync(kept, "utf8"), "x");
});

test("read-only files go, and on Windows a read-only folder too", () => {
  const dir = space();
  const tree = join(dir, "읽기 전용");
  for (const f of [join(tree, "안", "a.txt"), join(tree, "b.txt"), join(dir, "c.txt")]) fs.chmodSync(put(f), 0o444);
  if (WIN) for (const d of [join(tree, "안"), tree]) assert.equal(spawnSync("attrib.exe", ["+r", d, "/d"]).status, 0);
  removeTree(tree);
  removeFile(join(dir, "c.txt"));
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("nothing there is no error, and an empty path takes nothing away", () => {
  const dir = space();
  for (const p of [join(dir, "없음"), join(dir, "없는 폴더", "없음")]) {
    removeTree(p);
    removeFile(p);
  }
  put(join(dir, "a.txt"));
  const code = `import { removeTree } from ${JSON.stringify(new URL("./remove-tree.mjs", import.meta.url).href)}; removeTree("");`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(dir), ["a.txt"]);
  assert.throws(() => removeTree(undefined), TypeError);
});

test("removeTree takes one file, and removeFile refuses a folder and leaves it", () => {
  const dir = space();
  removeTree(put(join(dir, "파일.txt")));
  const kept = put(join(dir, "폴더", "a.txt"));
  assert.throws(() => removeFile(dirname(kept)), (e) => ["EISDIR", "EPERM"].includes(e.code));
  assert.deepEqual(fs.readdirSync(dir), ["폴더"]);
  assert.ok(there(kept));
});

test("a slash after a file's name is no name of the file: it stays, as with rmSync (Windows reads the name without the slash)", () => {
  const dir = space();
  const file = put(join(dir, "파일.txt"));
  if (WIN) {
    removeTree(`${file}\\`);
    return assert.deepEqual(fs.readdirSync(dir), []);
  }
  for (const p of [`${file}/`, `${file}//`]) assert.throws(() => removeTree(p), { code: "ENOTDIR" }, p);
  // A link to the file: Linux and macOS 26 answer ENOTDIR here too. macOS 15 takes the name, and then the link alone goes.
  const link = `${join(dir, "링크")}/`;
  fs.symlinkSync(file, join(dir, "링크"));
  let refused = "";
  try {
    fs.lstatSync(link);
  } catch (e) {
    refused = e.code;
  }
  if (refused) {
    assert.equal(refused, "ENOTDIR");
    assert.throws(() => removeTree(link), { code: "ENOTDIR" });
  } else removeTree(link);
  assert.deepEqual(fs.readdirSync(dir).sort(), refused ? ["링크", "파일.txt"] : ["파일.txt"]);
  return assert.equal(fs.readFileSync(file, "utf8"), "x");
});

test("a folder that may not be read goes when it is empty; one that is not stays, and the refusal to read comes through", () => {
  const dir = space();
  fs.mkdirSync(join(dir, "나무", "잠긴 빈 폴더"), { recursive: true });
  const kept = put(join(dir, "잠긴 폴더", "a.txt"));
  let calls = 0;
  const locked = (real) => (p, ...rest) => {
    if (!String(p).includes("잠긴")) return real(p, ...rest);
    calls += 1;
    throw Object.assign(new Error("EACCES"), { code: "EACCES", syscall: "scandir" });
  };
  withFs("readdirSync", locked, () => removeTree(join(dir, "나무")));
  assert.throws(() => withFs("readdirSync", locked, () => removeTree(dirname(kept), { maxRetries: 3, retryDelay: 1 })), { code: "EACCES", syscall: "scandir" });
  assert.equal(calls, 2);
  assert.deepEqual(fs.readdirSync(dir), ["잠긴 폴더"]);
  assert.ok(there(kept));
});

test("a file name that is no UTF-8 goes too (only Linux takes such a name)", () => {
  const dir = space();
  const tree = join(dir, "나무");
  put(join(tree, "a.txt"));
  if (process.platform === "linux") fs.writeFileSync(Buffer.concat([Buffer.from(`${tree}/`), Buffer.from([0x62, 0xff, 0xfe])]), "x");
  removeTree(tree);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("an entry the system holds is tried again as often as maxRetries says; other errors, and the last one, come through", () => {
  const dir = space();
  const file = put(join(dir, "나무", "a.txt"));
  let calls = 0;
  const held = (times, code) => (real) => (p) => {
    if ((calls += 1) <= times) throw Object.assign(new Error(code), { code });
    return real(p);
  };
  const run = (times, code, options) => {
    calls = 0;
    return withFs("unlinkSync", held(times, code), () => removeTree(dirname(file), options));
  };
  assert.throws(() => run(1, "EBUSY"), { code: "EBUSY" });
  assert.equal(calls, 1, "no maxRetries: no second try");
  assert.throws(() => run(9, "EACCES", { maxRetries: 3, retryDelay: 1 }), { code: "EACCES" });
  assert.equal(calls, 1, "not an error of a held entry");
  assert.throws(() => run(9, "EPERM", { maxRetries: 2, retryDelay: 1 }), { code: "EPERM" });
  assert.equal(calls, 3);
  assert.ok(there(file));
  run(2, "EBUSY", { maxRetries: 2, retryDelay: 1 });
  assert.equal(calls, 3);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("an entry another process takes away meanwhile is no error", () => {
  const dir = space();
  const tree = join(dir, "나무");
  for (const f of ["a.txt", "b.txt", join("안", "c.txt")]) put(join(tree, f));
  const goneFirst = (real) => (p) => { real(p); return real(p); }; // the second call finds nothing (ENOENT)
  withFs("unlinkSync", goneFirst, () => withFs("rmdirSync", goneFirst, () => removeTree(tree)));
  put(join(dir, "d.txt"));
  withFs("unlinkSync", goneFirst, () => removeFile(join(dir, "d.txt")));
  assert.deepEqual(fs.readdirSync(dir), []);
});
