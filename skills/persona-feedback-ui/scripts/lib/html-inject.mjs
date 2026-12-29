// html-inject.mjs: puts code into a page at the right place without touching anything else.
//   headTags(html)               the real <head> tags; the same letters in a script, a comment or an attribute do not count
//   injectHead(html, code)       code right after <head>, else after <html>, else after the doctype
//   withoutSpelling(html)        the page without the red line under words; one without an <html> tag stays as it is
//   injectShim(html, settings)   the shared viewer shim; settings: { clock, seed, file } with the clock and the seed of
//                                run.json and the file name of the mock, which its own links may use; or nothing
//   stripShim(html)              the page as it was before injectShim
//   scriptText, styleText        source that can stand inside <script> or <style>; jsonText for values
import { readFileSync } from 'node:fs';
import { scanHtml } from './no-overlay.mjs';
import { PfError, sha256 } from './run-state.mjs';

/** Script source for a <script> element. In strings and regular expressions \x3c means the same as <. */
export function scriptText(js) {
  const safe = js.replace(/<(?=\/script)/gi, '\\x3c');
  // after <!-- a browser takes a second <script for the start of a nested one
  return safe.includes('<!--') ? safe.replace(/<(?=script)/gi, '\\x3c') : safe;
}
export const styleText = (css) => css.replace(/<\/(?=style)/gi, '<\\/');
export const jsonText = (value) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const openTags = (html, name) => scanHtml(html).tags.filter((t) => t.name === name && !t.closing);
export const headTags = (html) => openTags(html, 'head');

export function injectHead(html, code) {
  const heads = headTags(html);
  if (heads.length > 1) throw new PfError(`<head> 태그가 ${heads.length}개라 코드를 넣을 자리를 정할 수 없음`);
  const at = (heads[0] ?? openTags(html, 'html')[0])?.end ?? /^(?:\s|<!--[^]*?-->)*(?:<!doctype[^>]*>)?/i.exec(html)[0].length;
  return html.slice(0, at) + code + html.slice(at);
}

export function withoutSpelling(html) {
  const at = openTags(html, 'html')[0]?.start;
  return at === undefined ? html : `${html.slice(0, at + 5)} spellcheck="false"${html.slice(at + 5)}`;
}

const SHIM = new URL('../../assets/viewer/shim.js', import.meta.url), OPEN = '<script data-pf-shim>', CLOSE = '</script>';

/** The number that starts the random numbers of a run, the same one that the captures use. */
const seedNumber = (seed) => parseInt(sha256(seed).slice(0, 8), 16);

export function injectShim(html, { clock = null, seed = null, file = null } = {}) {
  const settings = { startAt: clock?.startAt ?? null, seed: seed === null ? null : seedNumber(seed), file };
  return injectHead(html, OPEN + scriptText(readFileSync(SHIM, 'utf8').replace("'@@SETTINGS@@'", () => jsonText(settings))) + CLOSE);
}
export function stripShim(html) {
  const from = html.indexOf(OPEN);
  return from < 0 ? html : html.slice(0, from) + html.slice(html.indexOf(CLOSE, from) + CLOSE.length);
}
