// default-values.mjs: 받은 쪽에 적힌 옵션의 기본값 가운데 주장에 빠진 것만 찾음
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { defaultIn, matters, namesIn, untold } from "./default-values.mjs";

const DOC = "https://docs.example/fs", NEWS = "https://news.example/1";
const FS = "fs.rmSync(path[, options])\n\nmaxRetries <integer> If an EBUSY or\nEPERM error is encountered, Node.js will retry with a linear\nbackoff wait of retryDelay milliseconds. This option is ignored if the recursive\noption is not true. Default: 0.\n\nrecursive <boolean> If true, perform a recursive removal. Default: false.\n\nretryDelay <integer> The time in milliseconds to wait between retries. Default: 100.\n";
const claims = (...texts) => texts.map((claim, i) => ({ id: `C-${i + 1}`, claim, answer: i === 0, urls: [DOC] }));
const lost = (text, ...said) => untold(claims(...said), [{ url: DOC, text }]).map((m) => `${m.name}=${m.value}`).join(" ");

test("기본값이나 옵션 없이 부른 때의 동작을 말한 주장은 막지 않음. 저장된 합격 세션의 글", () => {
  for (const said of [
    "fs.rmSync 는 기본 설정(maxRetries 기본값 0)에서는 재시도하지 않고, maxRetries 를 0 보다 크게 주면 재시도한다.",
    "`fs.rmSync`는 기본 설정으로 잠긴 파일 삭제를 재시도하지 않는다. `recursive: true`로 호출하고 `maxRetries`를 양수로 설정한 경우에만 재시도한다.",
    "Node.js 의 fs.rmSync 는 기본 설정으로는 다시 시도하지 않는다. recursive 가 true 이고 maxRetries 를 0 보다 크게 줄 때만 일어난다.",
    "fs.rmSync 의 maxRetries 는 재시도 횟수를 뜻하고 기본값은 0 이며, recursive 가 true 일 때만 적용된다.",
    "fs.rmSync 는 maxRetries 를 지정하지 않으면 재시도하지 않는다.",
    "By default fs.rmSync does not retry; set maxRetries to enable it.",
  ]) assert.equal(lost(FS, said), "", said);
  assert.equal(lost(FS, "옵션을 주지 않으면 다시 시도하지 않는다.", "maxRetries 만큼 다시 시도한다."), "", "이름 없이 동작만 말함");
});

test("다른 이름의 기본값만 말하거나 값을 조건으로만 쓴 주장은 말한 것이 아님", () => {
  assert.equal(lost(FS, "fs.rmSync 는 recursive 가 true 일 때 maxRetries 횟수만큼 재시도하며, retryDelay(기본 100ms) 만큼 더 기다린다."), "maxRetries=0");
  assert.equal(lost(FS, "maxRetries 를 0 보다 크게 주면 재시도한다."), "maxRetries=0");
  assert.equal(lost(FS, "옵션을 주지 않으면 100ms 간격으로 기다린다.", "maxRetries 만큼 재시도한다."), "maxRetries=0");
});

test("돌려보내는 것: 0 이나 false 인 기본값이 빠졌거나 기본값을 하나도 말하지 않은 때", () => {
  const ask = (...said) => { const c = claims(...said); return matters(untold(c, [{ url: DOC, text: FS }]), c); };
  assert.equal(ask("maxRetries 만큼 다시 시도한다."), true);
  assert.equal(ask("retryDelay 만큼 기다린다."), true);
  assert.equal(ask("maxRetries 의 기본값은 0 이고 retryDelay 만큼 기다린다."), false);
  assert.equal(ask("Windows 에서 실패한 보고가 있다."), false);
});

test("기본값과 상관없는 조사(역사, 비교, 뉴스)는 막지 않음", () => {
  const page = "By default, the server listens on all interfaces. Default: 8080.\nswitch (x) {\n  default: 0\n}\n\"default\": false,\nport <integer> Port to use. Default: 8080.\n";
  for (const said of [
    "Node.js 는 2009년에 Ryan Dahl 이 처음 발표했다.",
    "rimraf 는 fs.rmSync() 보다 먼저 나왔고, fs.rmSync 는 v14.14.0 에 들어갔다.",
    "PostgreSQL 은 MVCC 로 읽기와 쓰기가 서로 막지 않고, MySQL 은 InnoDB 에서 같은 방식을 쓴다.",
    "회사는 2026년 3분기 매출이 12% 늘었다고 밝혔다.",
    "`listen` 은 v20 에서 바뀌었다.",
  ]) assert.equal(lost(page, said), "", said);
  assert.equal(untold([{ id: "C-1", claim: "maxRetries 가 v12 에 들어갔다", answer: false, urls: [NEWS] }], [{ url: NEWS, text: "maxRetries was added" }, { url: DOC, text: FS }]).length, 0, "직접 답이 아니면 그 주장의 출처만 봄");
});

test("쪽에서 찾기: 문서마다 다른 꼴을 읽고, 문장에 언급만 된 이름과 갈리는 값은 뺌", () => {
  const value = (text, name, ...said) => defaultIn(text, name, said)?.value;
  for (const [text, name, want] of [
    [FS, "maxRetries", "0"], [FS, "recursive", "false"], [FS, "retryDelay", "100"],
    ["  * `maxRetries` {integer} If an error, wait `retryDelay`. **Default:** `0`.\n  * `retryDelay` {integer} Wait. **Default:** `100`.", "maxRetries", "0"],
    ["retryDelay: Native only. Time to wait. Default 100.", "retryDelay", "100"],
    ["--retry-delay=<n>  Time to wait, default 100", "--retry-delay", "100"],
    ["The default value of maxRetries is 3.", "maxRetries", "3"], ["`max_retries` defaults to `5` in v2.", "max_retries", "5"],
    ["maxRetries 의 기본값은 0 이다.", "maxRetries", "0"],
    ["The timeout is ignored unless keepAlive is set. Default: 30.", "keepAlive", undefined],
    ["maxRetries is used with retryDelay, whose default is 100", "maxRetries", undefined],
  ]) assert.equal(value(text, name), want, `${name}: ${text}`);
  const two = "fs.rm(path[, options])\n\nforce <boolean> Skip. Default: false.\n\ncp.sync(a[, b])\n\nforce <boolean> Overwrite. Default: true.\n";
  assert.equal(value(two, "force", "`force` 를 준다"), undefined);
  assert.equal(value(two, "force", "fs.rm 에 `force` 를 준다"), "false");
});

test("주장의 이름: 옵션과 인자만이고 함수는 아님", () => {
  assert.deepEqual(namesIn("fs.rmSync 와 binding.rmSync, rmSync() 는 options.maxRetries, `force`, --retry-delay, max_retries, timeout 옵션을 받는다"), ["maxRetries", "--retry-delay", "max_retries", "force", "timeout"]);
});
