#!/usr/bin/env node
// render-pptx.mjs: LibreOffice 를 찾아 PPTX 를 PNG 로 바꾸고, 보고에 적을 줄을 낸다. 아무것도 깔거나 내려받지 않는다.
//   node render-pptx.mjs <파일.pptx>
//   종료 코드: 0 그림을 만듦, 1 LibreOffice 는 있으나 바꾸지 못함, 2 인자나 파일 오류, 3 LibreOffice 를 찾지 못함
// 그림은 새 임시 폴더에 둔다. LibreOffice 는 같은 이름의 파일을 묻지 않고 덮어써서, 옆에 두면 PlantUML 의 PNG 를 지운다.
import { spawn, spawnSync } from "node:child_process";
import { accessSync, closeSync, constants, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const WAIT_MS = 180_000; // 처음 띄우면 프로파일을 만드느라 오래 걸린다

/** 찾아볼 자리의 모두. PATH 먼저, 그다음 OS 의 기본 설치 자리와 vertical-pptx-setup 이 홈에 까는 자리. */
export function placesToLook({ platform = process.platform, env = process.env, home = homedir(), list = readdirSync } = {}) {
  const win = platform === "win32", p = win ? path.win32 : path.posix, names = win ? ["soffice.com", "soffice.exe"] : ["soffice", "libreoffice"];
  const inside = (dir) => { try { return list(dir).filter((n) => /^libreoffice/i.test(n)).sort().reverse().map((n) => p.join(dir, n, "program", "soffice")); } catch { return []; } };
  const onPath = (env.PATH ?? env.Path ?? "").split(p.delimiter).map((d) => d.replace(/^"|"$/g, "")).filter((d) => p.isAbsolute(d)).flatMap((d) => names.map((n) => p.join(d, n)));
  const usual = win ? [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA && p.join(env.LOCALAPPDATA, "Programs")].filter(Boolean).map((d) => p.join(d, "LibreOffice", "program", "soffice.com"))
    : platform === "darwin" ? ["/Applications", p.join(home, "Applications")].map((d) => p.join(d, "LibreOffice.app/Contents/MacOS/soffice"))
      : ["/usr/lib64/libreoffice/program/soffice", "/usr/lib/libreoffice/program/soffice", ...inside("/opt"), p.join(home, ".local/lo-distro/usr/lib64/libreoffice/program/soffice"), ...inside(p.join(home, ".local/lo-upstream/opt"))];
  return { onPath, usual };
}
const runnable = (file) => { try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; } };
/** 있는 것만. 같은 것을 가리키는 링크는 하나로 */
function findOffice(places) {
  const real = (f) => { try { return realpathSync(f); } catch { return f; } }, found = [...places.onPath, ...places.usual].filter(runnable);
  return found.filter((f, i) => found.findIndex((o) => real(o) === real(f)) === i);
}

/** 파일로 받은 출력과 종료 코드. 시간이 다 되면 띄운 것을 모두 끝냄(soffice 는 다른 프로세스를 띄우고 기다림) */
function runOffice([cmd, ...args], env, log, wait) {
  // stdin 은 비우고 글은 파일로 받는다. Codex 의 Linux 샌드박스에서는 Node 가 만든 파이프가 막힌다
  const out = openSync(log, "w"), win = process.platform === "win32";
  return new Promise((done) => {
    const child = spawn(cmd, args, { stdio: ["ignore", out, out], windowsHide: true, detached: !win, env });
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      if (win) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true });
      else try { process.kill(-child.pid, "SIGKILL"); } catch { /* 이미 끝남 */ }
    }, wait);
    const end = (why) => { clearTimeout(timer); closeSync(out); done(late ? `${Math.round(wait / 1000)}초 안에 끝나지 않음` : why); };
    child.on("error", (e) => end(`실행하지 못함(${e.message})`));
    child.on("exit", (code, signal) => end(code === 0 ? "" : `종료 코드 ${code ?? signal}`));
  });
}
const isPng = (file) => readFileSync(file).subarray(0, 8).toString("latin1") === "\x89PNG\r\n\x1a\n";
const clear = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); // 아직 쥐고 있는 파일이 있어도 결과는 그대로다
/** 한 LibreOffice 로 바꿔 봄. { png } 또는 { why } */
async function convert(office, file, wait) {
  const dir = mkdtempSync(path.join(tmpdir(), "pptx-png-")), own = mkdtempSync(path.join(tmpdir(), "pptx-lo-"));
  const got = await convertIn(dir, own, office, file, wait);
  await clear(own);
  if (!got.png) await clear(dir);
  return got;
}
async function convertIn(dir, own, office, file, wait) {
  const log = path.join(own, "said.log"), cmd = office[0];
  // 떠 있는 LibreOffice 와 프로파일을 나누면 아무것도 하지 않고 종료 0 이 된다. 그래서 새 프로파일을 준다
  const args = [...office, "--norestore", `-env:UserInstallation=${pathToFileURL(path.join(own, "profile")).href}`, "--convert-to", "png", "--outdir", dir, file];
  const lib = /^(.*\/lo-distro\/usr\/lib64)\//.exec(cmd)?.[1]; // 홈에 푼 배포판 꾸러미는 제 라이브러리 자리를 모른다
  const why = await runOffice(args, lib ? { ...process.env, LD_LIBRARY_PATH: [lib, `${lib}/libreoffice/program`, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } : process.env, log, wait);
  const made = readdirSync(dir).filter((n) => /\.png$/i.test(n)).map((n) => path.join(dir, n)).find((f) => statSync(f).size > 0 && isPng(f));
  if (made && !why) return { png: made };
  const said = readFileSync(log, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^convert .* using filter/.test(l));
  return { why: `${why || "종료 0 인데 PNG 가 없음"}${said.length ? `. 출력: ${(said.find((l) => /error|fail|could not|cannot/i.test(l)) ?? said[said.length - 1]).slice(0, 300)}` : ""}` };
}
/** 슬라이드 수. zip 의 파일 이름은 압축되지 않아 그대로 찾는다 */
const slidesIn = (bytes) => new Set(bytes.toString("latin1").match(/ppt\/slides\/slide\d+\.xml/g)).size;

/** offices 를 주면 찾지 않고 그것을 쓴다([[명령, 인자…]…]). */
export async function main([name], { offices, places = placesToLook(), say = console.log, wait = WAIT_MS } = {}) {
  if (!name) { say("사용법: node render-pptx.mjs <파일.pptx>"); return 2; }
  const file = path.resolve(name);
  let slides;
  try { slides = slidesIn(readFileSync(file)); } catch (e) { say(`파일을 읽지 못함: ${e.message}`); return 2; }
  if (!slides) { say(`슬라이드가 든 PPTX 가 아님: ${file}`); return 2; }
  const found = offices ?? findOffice(places).map((f) => [f]), failed = [];
  if (!found.length) {
    say(`찾아본 자리: PATH 의 soffice 와 libreoffice, ${places.usual.join(", ")}`);
    say("보고할 줄: LibreOffice 를 PATH 와 기본 설치 자리에서 찾지 못해 PPTX 를 그림으로 보지 못함(구조만 확인)");
    return 3;
  }
  for (const office of found) {
    const { png, why } = await convert(office, file, wait);
    if (!png) { failed.push(`${office[0]}: ${why}`); continue; }
    say(`그림: ${png}`);
    say("이 그림을 열어(Read, Codex 는 view_image) 글자, 화살표, 겹침, 잘림을 본 뒤에만 아래 줄을 씀");
    say(`보고할 줄: PPTX 를 LibreOffice(${office[0]})로 PNG 로 바꿔 눈으로 확인함${slides > 1 ? `. 슬라이드 ${slides}장 가운데 첫 장만 봄` : ""}. PowerPoint 에서는 다르게 보일 수 있음`);
    return 0;
  }
  say(`보고할 줄: LibreOffice 는 있으나 PPTX 를 PNG 로 바꾸지 못해 그림으로 보지 못함(구조만 확인). 까닭: ${failed.join(" / ")}`);
  return 1;
}

// realpath 가 못 읽는 경로에서도 말없이 종료 0 으로 끝나지 않게 resolve 로 견준다.
const ranAs = (p) => { try { return realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
