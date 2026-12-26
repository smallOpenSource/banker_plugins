/*
 * 화면에 얹을 글자의 글꼴을 찾고, 글꼴에 없는 글자를 가려냄. 없는 글자는 빈 네모로 그려지기 때문임.
 */
import fs from 'node:fs';
import path from 'node:path';
import { wrong } from './common.mjs';

const WANT = [/^malgunbd\.ttf$/i, /^malgun\.ttf$/i, /^AppleSDGothicNeo.*\.ttc$/i, /^Pretendard-(Bold|SemiBold)\.(ttf|otf)$/i, /^NotoSans(CJK|KR|CJKkr)-Bold\.(ttc|otf|ttf)$/i, /^NanumGothicBold\.ttf$/i, /^(NotoSans(CJK|KR|CJKkr).*|NanumGothic.*|UnDotum.*)\.(ttc|otf|ttf)$/i];

export function fontDirs(platform = process.platform, env = process.env) {
  if (platform === 'win32') return [`${env.SystemRoot ?? 'C:\\Windows'}\\Fonts`, env.LOCALAPPDATA && `${env.LOCALAPPDATA}\\Microsoft\\Windows\\Fonts`];
  if (platform === 'darwin') return ['/System/Library/Fonts', '/Library/Fonts', env.HOME && `${env.HOME}/Library/Fonts`];
  return ['/usr/share/fonts', '/usr/local/share/fonts', env.HOME && `${env.HOME}/.local/share/fonts`, env.HOME && `${env.HOME}/.fonts`];
}

/** 폴더 안의 파일 모두. 폴더마다 따로 읽어 못 읽는 폴더만 빠짐. 링크는 따라가지 않음(위를 가리키면 끝나지 않음). */
function filesIn(dir) {
  let list;
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return list.flatMap((e) => { const at = path.join(dir, e.name); return e.isDirectory() ? filesIn(at) : e.isFile() ? [at] : []; });
}

const draws = (file, words) => { try { return missingGlyphs(file, words).length === 0; } catch { return false; } };

/** 운영체제의 글꼴 가운데 글을 모두 그릴 수 있는 것. 이름을 아는 한글 글꼴을 먼저 봄. */
function systemFont(words, dirs) {
  const all = dirs.filter(Boolean).flatMap(filesIn).filter((f) => /\.(ttf|otf|ttc)$/i.test(f));
  const known = WANT.map((re) => all.find((f) => re.test(path.basename(f)))).filter(Boolean);
  return [...known, ...all].find((f) => draws(f, words));
}

/** 구간에 적은 글꼴, 없으면 운영체제에서 찾은 글꼴. 못 찾으면 2. */
export function findFont(dir, asked, words, dirs = fontDirs()) {
  if (asked) {
    const file = path.resolve(dir, asked);
    if (!fs.existsSync(file)) throw wrong(`글꼴 파일이 없음: ${asked}`, 'font 에 TTF, OTF, TTC 파일의 경로를 적음(영상 폴더 기준이나 절대 경로)');
    return file;
  }
  const found = systemFont(words, dirs);
  if (!found) throw wrong('이 글을 모두 그릴 수 있는 글꼴을 찾지 못함', 'edits.json 의 text 에 font 로 TTF, OTF, TTC 파일을 줌. 쓸 권리가 있는 글꼴인지 사용자에게 확인함');
  return found;
}

function tables(buf) {
  const at = buf.toString('latin1', 0, 4) === 'ttcf' ? buf.readUInt32BE(12) : 0;
  const kind = buf.readUInt32BE(at);
  if (![0x00010000, 0x4f54544f, 0x74727565].includes(kind)) throw wrong('TTF, OTF, TTC 글꼴만 씀(웹 글꼴 WOFF 는 못 씀)', '다른 글꼴 파일을 font 로 줌');
  return Object.fromEntries(Array.from({ length: buf.readUInt16BE(at + 4) }, (_, i) => { const r = at + 12 + i * 16; return [buf.toString('latin1', r, r + 4), buf.readUInt32BE(r + 8)]; }));
}

/** 형식 4: 앞쪽 65536 자의 구간 표. 글꼴 안의 번호를 돌려줌. 없으면 0. */
function inRanges(buf, at, cp) {
  const count = buf.readUInt16BE(at + 6) / 2;
  const [ends, starts, deltas, offsets] = [at + 14, at + 16 + count * 2, at + 16 + count * 4, at + 16 + count * 6];
  for (let i = 0; i < count; i += 1) {
    if (cp > buf.readUInt16BE(ends + i * 2)) continue;
    const start = buf.readUInt16BE(starts + i * 2);
    if (cp < start) return 0;
    const skip = buf.readUInt16BE(offsets + i * 2);
    const [delta, listed] = [buf.readUInt16BE(deltas + i * 2), skip ? buf.readUInt16BE(offsets + i * 2 + skip + (cp - start) * 2) : cp];
    return skip && !listed ? 0 : (listed + delta) & 0xffff;
  }
  return 0;
}

/** 형식 12: 모든 글자의 구간 표. 없으면 0. */
function inGroups(buf, at, cp) {
  const count = buf.readUInt32BE(at + 12);
  for (let i = 0; i < count; i += 1) {
    const g = at + 16 + i * 12;
    if (cp >= buf.readUInt32BE(g) && cp <= buf.readUInt32BE(g + 4)) return buf.readUInt32BE(g + 8) + cp - buf.readUInt32BE(g);
  }
  return 0;
}

/** 글자의 글꼴 안 번호를 찾는 함수. 없는 글자는 0. */
function finder(buf, cmap) {
  const maps = Array.from({ length: buf.readUInt16BE(cmap + 2) }, (_, i) => cmap + buf.readUInt32BE(cmap + 8 + i * 8))
    .map((at) => ({ at, format: buf.readUInt16BE(at) })).filter((m) => m.format === 4 || m.format === 12);
  const seek = ({ at, format }, cp) => (format === 12 ? inGroups(buf, at, cp) : cp <= 0xffff ? inRanges(buf, at, cp) : 0);
  return (ch) => maps.reduce((id, m) => id || seek(m, ch.codePointAt(0)), 0);
}

/** 글꼴에 없는 글자들. */
export function missingGlyphs(file, words) {
  const buf = fs.readFileSync(file);
  const idOf = finder(buf, tables(buf).cmap);
  return [...new Set(words)].filter((ch) => !/\s/.test(ch) && !idOf(ch));
}

/** 줄마다 너비. 글자 크기를 1 로 본 값임. 두 글자 사이를 좁히는 글꼴에서는 그린 것보다 조금 넓게 나옴. */
export function widthsOf(file, lines) {
  const buf = fs.readFileSync(file);
  const { cmap, head, hhea, hmtx } = tables(buf);
  const [idOf, em, last] = [finder(buf, cmap), buf.readUInt16BE(head + 18), buf.readUInt16BE(hhea + 34) - 1]; // 표에 없는 뒤쪽 번호는 마지막 너비를 씀
  return lines.map((line) => [...line].reduce((sum, ch) => sum + buf.readUInt16BE(hmtx + 4 * Math.min(last, idOf(ch))), 0) / em);
}
