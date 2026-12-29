#!/usr/bin/env node
// check-hangul.mjs: PlantUML 이 이 PC 에서 .puml 의 글꼴로 한글을 그리는지 본다.
//   node check-hangul.mjs <plantuml.jar> <파일.puml>
//   종료 코드: 0 그림, 1 한글이 네모로 나옴, 2 확인하지 못함
// "가가가" 와 "나나나" 를 따로 그려 견준다. 글꼴에 한글이 없으면 둘 다 같은 네모라 그림이 같다.
// Java 는 없는 글꼴 이름을 말없이 다른 글꼴로 바꾸고 fc-list 와 다른 이름을 쓰기도 해서, 이름이 아니라 그린 결과를 본다. JRE 만 있어도 된다.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** 글꼴을 정하지 않은 글이 쓰는 PlantUML 의 기본 글꼴. */
const DEFAULT = "";
/** 지정한 글꼴로 그리지 못할 때 대신 권할 글꼴. 없는 이름은 똑같이 네모가 되므로 있는 것만 남는다. */
const OTHERS = ["Noto Sans CJK KR", "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", "NanumGothic", "NanumBarunGothic", "UnDotum", "Droid Sans Fallback"];

/** .puml 이 글에 쓰는 글꼴 이름. 전체 기본 글꼴을 정하지 않았으면 PlantUML 의 기본 글꼴도 든다. */
export function fontsOf(puml) {
  const found = [...puml.matchAll(/(\w*FontName)(?:<<[^>]*>>)?[ \t]+"?([^"\r\n;}]+)|<font:([^>]+)>/gi)].map(([, key, name, tag]) => ({ key: key?.toLowerCase(), name: (name ?? tag).trim() }));
  const names = found.map((f) => f.name);
  return [...new Set(found.some((f) => f.key === "defaultfontname") ? names : [DEFAULT, ...names])];
}

/** PNG 의 그림 부분(IDAT)만의 해시. PlantUML 이 소스를 적는 글 부분은 뺀다. 그림이 없으면 null. */
function pictureOf(png) {
  const hash = createHash("sha1");
  let drawn = 0;
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") { hash.update(png.subarray(at + 8, at + 8 + size)); drawn += size; }
    at += 12 + size;
  }
  return drawn ? hash.digest("hex") : null;
}

const probe = (font, text) => `@startuml\n${font ? `skinparam defaultFontName "${font}"\n` : ""}title ${text}\nA -> A : ${text}\n@enduml\n`;

/** 글꼴마다 한글을 그리는지: Map(이름 -> true/false). 그리지 못하면 던진다. */
export function drawsHangul(jar, fonts, java = ["java"]) {
  const dir = mkdtempSync(join(tmpdir(), "check-hangul-")), errors = join(dir, "stderr");
  try {
    const names = fonts.flatMap((font, i) => [["a", "가가가"], ["b", "나나나"]].map(([k, text]) => {
      writeFileSync(join(dir, `f${i}${k}.puml`), probe(font, text));
      return `f${i}${k}`;
    }));
    // 임시 폴더를 이 폴더로 준다. 쓸 수 없는 임시 폴더면 PlantUML 은 "Can't create cache file!" 을 내고도 종료 0 에 빈 PNG 를 남긴다
    // stdin 은 비우고 오류 글은 파일로 받는다. Codex 의 Linux 샌드박스에서는 Node 가 만든 파이프가 막혀, 잘 끝난 실행도 EPERM 이 된다
    const log = openSync(errors, "w");
    let r;
    try {
      r = spawnSync(java[0], [...java.slice(1), "-Djava.awt.headless=true", "-Djava.io.tmpdir=.", "-jar", jar, "-charset", "UTF-8", "-tpng", ...names.map((n) => `${n}.puml`)], { cwd: dir, stdio: ["ignore", "ignore", log], windowsHide: true });
    } finally { closeSync(log); }
    const said = readFileSync(errors, "utf8").trim();
    if (r.error || r.status !== 0) throw new Error(r.error?.message ?? `PlantUML 종료 코드 ${r.status}. ${said}`);
    const picture = (name) => {
      const found = pictureOf(readFileSync(join(dir, `${name}.png`)));
      if (!found) throw new Error(`PlantUML 이 종료 0 인데 그림이 빈 PNG 를 냄. ${said.split(/\r?\n/).find((l) => /Exception|Error/.test(l)) ?? ""}`.trim());
      return found;
    };
    return new Map(fonts.map((font, i) => [font, picture(`f${i}a`) !== picture(`f${i}b`)]));
  } finally {
    for (const name of readdirSync(dir)) unlinkSync(join(dir, name)); // rmSync 는 한글이 든 Windows 경로에서 일부 Node 를 죽인다
    rmdirSync(dir);
  }
}

export function main([jar, file], { java, say = console.log } = {}) {
  if (!jar || !file) { say("사용법: node check-hangul.mjs <plantuml.jar> <파일.puml>"); return 2; }
  const called = (font) => (font === DEFAULT ? "PlantUML 기본 글꼴" : `"${font}"`);
  try {
    const fonts = fontsOf(readFileSync(file, "utf8")), draws = drawsHangul(resolve(jar), [...new Set([...fonts, ...OTHERS])], java);
    const broken = fonts.filter((f) => !draws.get(f)), usable = OTHERS.filter((f) => draws.get(f));
    if (!broken.length) { say(`한글을 그림: ${fonts.map(called).join(", ")}`); return 0; }
    say(`한글이 네모로 나옴: ${broken.map(called).join(", ")}`);
    say(usable.length ? `이 PC 에서 한글을 그리는 글꼴: ${usable.map(called).join(", ")}. skinparam defaultFontName 과 다른 글꼴 지정을 이것으로 바꾼 뒤 다시 확인` : "이 PC 에서 한글을 그리는 글꼴을 찾지 못함. 설치는 사용자에게 먼저 물음. 설치하지 않으면 PNG 의 한글이 깨진다고 보고");
    return 1;
  } catch (e) {
    say(`확인하지 못함: ${e.message}`);
    return 2;
  }
}

// realpath 가 못 읽는 경로에서도 말없이 종료 0 으로 끝나지 않게 resolve 로 견준다.
const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
