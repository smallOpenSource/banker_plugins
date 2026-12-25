// inline-assets.mjs: puts the files that a mock really loads into the HTML, so that it runs without them.
//   inlineAssets(html, { url, files, root })  { html, transforms, used, left }
//     url     the address the mock was opened at; every reference is resolved against it
//     files   Map of address to { kind, data }: what the browser received while the mock was replayed. kind is css, js,
//             img or font; `sprite` marks a picture file whose parts were shown by <use>
//     root    the folder of the mock. Files that HTML or CSS names are read from it even when no replay asked for them,
//             for example a picture shown on hover. Fonts are taken only when a replay loaded them
//     used    the addresses that are in the page now; left: [{ kind, ref }] references that could not be put in
// CSS and scripts stay readable text, because later steps change the source. One that a script loads becomes a data:
// address in which its words still stand. Pictures and fonts become data: addresses in base64.
// The browser takes no data: address in <use>, so such a drawing goes into the page itself, with ids and classes of its own.
// Modules go into one import map under the names pf/..., which also works when two modules import each other.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { jsonText, scriptText, styleText } from './html-inject.mjs';
import { isCode, scanHtml } from './no-overlay.mjs';
import { sha256 } from './run-state.mjs';

const HINTS = /^(preload|modulepreload|prefetch|preconnect|dns-prefetch|prerender)$/i;
const KINDS = [['css', /\.css$/i], ['js', /\.[cm]?jsx?$/i], ['img', /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|mp4|webm|mp3)$/i]];
const FORMATS = [['image/png', /^\x89PNG/], ['image/jpeg', /^\xff\xd8/], ['image/gif', /^GIF8/], ['image/webp', /^RIFF[^]{4}WEBP/], ['image/avif', /^[^]{4}ftypavif/],
  ['image/x-icon', /^\0\0\x01\0/], ['font/woff2', /^wOF2/], ['font/woff', /^wOFF/], ['font/otf', /^OTTO/], ['font/ttf', /^(?:\0\x01\0\0|true)/],
  ['video/mp4', /^[^]{4}ftyp/], ['video/webm', /^\x1a\x45\xdf\xa3/], ['image/svg+xml', /^(?:\xef\xbb\xbf)?\s*<(?:\?xml|!--|!doctype|svg)/i]];

export const mimeOf = (data) => { const head = data.toString('latin1', 0, 400); return FORMATS.find(([, re]) => re.test(head))?.[0] ?? 'application/octet-stream'; };
const textOf = (data) => data.toString('utf8').replace(/^\uFEFF/, '');
const base64 = (mime, data) => `data:${mime};base64,${Buffer.from(data).toString('base64')}`;
const encode = (text, chars) => text.replace(chars, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
/** Code as an address that still reads as text. Line breaks have to be encoded, an address cannot hold them. */
const textUrl = (mime, code) => `data:${mime};charset=utf-8,${encode(code, /[%#"\\<\r\n\t]/g)}`;

// Comments and strings of CSS, and addresses without quotes, may hold text that looks like a rule.
// A string may be a picture of many megabytes: a choice repeated for each letter would overflow the call stack.
const CSS_SKIP = /\/\*[^]*?(?:\*\/|$)|"[^"\\\n]*(?:\\[^][^"\\\n]*)*"|'[^'\\\n]*(?:\\[^][^'\\\n]*)*'|url\(\s*[^"'\s)][^)]*\)/.source;
const cssRule = (source) => new RegExp(`${source}|${CSS_SKIP}`, 'gi');
const REF = `(?<ref>"[^"]*"|'[^']*'|[^"'()\\s]+)`;
const IMPORT = cssRule(`@import\\s+(?:url\\(\\s*)?${REF}\\s*\\)?(?<rest>[^;{}]*)(?:;|$)`), FACE = cssRule('(?<face>@font-face\\s*\\{[^}]*\\})'), ADDRESS = cssRule(`url\\(\\s*${REF}\\s*\\)`);
/** The rules of an imported sheet under the conditions of its @import. Left as an @import it would be void behind the rules of an earlier one. */
function conditioned(css, rest) {
  const [, layer, supports, media] = /^\s*(layer(?:\([^)]*\))?(?![\w-]))?\s*(?:supports(\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)))?\s*([^]*?)\s*$/i.exec(rest);
  let out = css;
  if (layer) out = `@layer ${layer.slice(5).replace(/[()]/g, '').trim()}{${out}\n}`;
  if (supports) out = `@supports ${supports}{${out}\n}`;
  return media ? `@media ${media}{${out}\n}` : out;
}
/** Replaces the parts of CSS that a rule finds. `change(groups, text)` gets the address without its quotes. */
const changeCss = (css, rule, change) => css.replace(rule, (...args) => {
  const [text] = args, { ref, ...more } = args.at(-1);
  return ref ?? more.face ? change({ ...more, ref: ref?.replace(/^(["'])(.*)\1$/s, '$2') }, text) : text;
});

/** Attributes of a tag: [{ name, value, start, end }], positions of `name="value"` inside the text of the tag. */
export function attributesOf(tag) {
  const from = /^<[^\s/>]+/.exec(tag)?.[0].length ?? 0;
  return [...tag.slice(from).matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)]
    .map((m) => ({ name: m[1].toLowerCase(), value: (m[2] ?? m[3] ?? m[4] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'), start: from + m.index, end: from + m.index + m[0].length }));
}
/** The start tag with other attributes. `change(attribute)` returns the new text, null to drop it, undefined to keep it. */
function rebuildTag(tag, change, name = null) {
  let out = '', at = 0;
  for (const a of attributesOf(tag)) {
    const now = change(a);
    if (now === undefined) continue;
    out += (now === null ? tag.slice(at, a.start).trimEnd() : tag.slice(at, a.start) + now);
    at = a.end;
  }
  out += tag.slice(at);
  return name ? out.replace(/^<[^\s/>]+/, `<${name}`).replace(/\s*\/>$/, '>') : out;
}

/** A drawing with `start` before its ids and classes, or null when it holds code or a rule that would reach other elements. */
function ownNames(svg, start) {
  const namesIn = (attribute) => new Set([...svg.matchAll(new RegExp(`\\s${attribute}\\s*=\\s*["']([^"']+)`, 'g'))].flatMap((m) => m[1].trim().split(/\s+/))), ids = namesIn('id'), classes = namesIn('class');
  let closed = !/<script/i.test(svg);
  const drawing = svg.replace(/(\sid\s*=\s*["'])/g, `$1${start}`).replace(/(\sclass\s*=\s*["'])([^"']*)/g, (all, before, list) => before + list.replace(/[^\s]+/g, (name) => start + name))
    .replace(/#([^\s"'()<>{}.,:;&]+)/g, (all, id) => (ids.has(id) ? `#${start}${id}` : all))
    .replace(/(<style[^>]*>)(?:\s*<!\[CDATA\[)?([^]*?)(?:\]\]>\s*)?(<\/style>)/gi, (all, tag, css, end) => {
      const own = css.replace(/\/\*[^]*?\*\//g, '').replace(/\.([\p{L}_-][\p{L}\p{N}_-]*)/gu, (text, name) => (classes.has(name) ? `.${start}${name}` : text));
      for (const [, rule] of own.matchAll(/([^{};]+)\{/g)) if (!rule.trim().startsWith('@') && !rule.split(',').every((s) => s.includes(start))) closed = false;
      return tag + own + end;
    });
  return closed ? drawing : null;
}
/** The path of the file at an address of the mock's own server, or null. Nothing outside of the folder is found. */
export function fileBeside(root, url) {
  try {
    const top = realpathSync(root), file = realpathSync(join(top, decodeURIComponent(new URL(url).pathname))), rel = relative(top, file);
    return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) || !statSync(file).isFile() ? null : file;
  } catch { return null; }
}

export function inlineAssets(html, { url: pageUrl, files, root = null }) {
  const transforms = new Map(), used = new Set(), left = new Map(), modules = new Map(), later = [], open = new Set(), sprites = new Map();
  const note = (kind, ref, data) => { if (!transforms.has(`${kind} ${ref}`)) transforms.set(`${kind} ${ref}`, { kind, ref, sha256: sha256(data) }); };
  const resolve = (ref, base) => { try { const u = new URL(ref, base); const hash = u.hash; u.hash = ''; return /^https?:$/.test(u.protocol) ? { url: u.href, hash } : null; } catch { return null; } };
  /** An address for the record: relative for a file beside the mock. */
  const nameOf = (url) => { try { return url.startsWith(new URL('/', pageUrl).href) ? decodeURI(new URL(url).pathname.slice(1)) : url; } catch { return url; } };

  /** What stands at an address: from the replays, or with `beside` from the folder of the mock. */
  function find(url, beside) {
    if (files.has(url)) return files.get(url);
    const u = new URL(url);
    if (!beside || !root || u.origin !== new URL(pageUrl).origin) return null;
    const kind = KINDS.find(([, re]) => re.test(u.pathname))?.[0];
    if (!kind) return null;
    const file = fileBeside(root, url);
    return file && { kind, data: readFileSync(file) };
  }
  /** The data: address of a reference, or null when it cannot be put in. */
  function dataOf(ref, base, { beside = false, kind = 'img', silent = false } = {}) {
    if (!ref || /^(data|blob|about|javascript|mailto|tel):|^#/i.test(ref)) return null;
    const at = resolve(ref, base), file = at && find(at.url, beside);
    if (at && open.has(at.url)) return null; // a file that names itself
    if (!file) { if (at && !silent) left.set(at.url, { kind, ref: nameOf(at.url) }); return null; }
    used.add(at.url);
    note('data-uri', nameOf(at.url), file.data);
    if (file.kind !== 'css' && file.kind !== 'js') return base64(mimeOf(file.data), file.data) + at.hash;
    open.add(at.url);
    const code = textOf(file.data), address = file.kind === 'css' ? textUrl('text/css', cssText(code, at.url)) : textUrl('text/javascript', jsText(code));
    open.delete(at.url);
    return encode(address, /['`$]/g); // it may stand in any kind of string
  }

  /** `#` and the start of the names that the drawing at an address gets inside the page, or null when it cannot be put there. */
  function spriteAt(at) {
    const file = at && find(at.url, true), svg = file && /<svg[\s>][^]*<\/svg>/i.exec(textOf(file.data))?.[0];
    if (!svg) return null;
    if (!sprites.has(at.url)) {
      const start = `pf-sprite${sprites.size + 1}-`, own = ownNames(svg, start);
      if (!own) return null;
      sprites.set(at.url, { start, svg: `<svg data-pf-sprite aria-hidden="true" width="0" height="0" style="position:absolute;width:0;height:0;margin:0;padding:0;border:0">${own}</svg>` });
      used.add(at.url);
      note('inline-sprite', nameOf(at.url), file.data);
    }
    return `#${sprites.get(at.url).start}`;
  }

  // ---------- CSS ----------

  function cssText(css, base, parents = []) {
    const imported = changeCss(css, IMPORT, ({ ref, rest }, all) => {
      const at = resolve(ref, base), file = at && find(at.url, true);
      if (!file) { if (at) left.set(at.url, { kind: 'css', ref: nameOf(at.url) }); return all; }
      if (parents.includes(at.url)) return '';
      used.add(at.url);
      note('inline-css', nameOf(at.url), file.data);
      const inner = cssText(textOf(file.data), at.url, [...parents, at.url]);
      return rest.trim() ? conditioned(inner, rest) : inner;
    });
    const faces = changeCss(imported, FACE, ({ face }) => {
      const now = face.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (all, quote, ref) => { const data = dataOf(ref, base, { kind: 'font', silent: true }); return data ? `url("${data}")` : all; });
      if (!/url\((?!\s*["']?data:)/i.test(now)) return now;
      // a part of the font that no screen used: without its address the browser cannot ask for it later
      if (!/data:|\blocal\(/.test(now)) { note('drop-font', (/url\(\s*["']?([^"')]+)/i.exec(face)[1]), face); return ''; }
      return now.replace(/url\((?!\s*["']?data:)[^)]*\)(?:\s*(?:format|tech)\([^)]*\))*\s*,?\s*/gi, '').replace(/,\s*(?=[;}])/g, '');
    });
    return changeCss(faces, ADDRESS, ({ ref }, all) => { const data = dataOf(ref, base, { beside: true }); return data ? `url("${data}")` : all; });
  }

  // ---------- scripts ----------

  /** Script text whose addresses are exchanged. Only what a replay loaded: a file name may also be a plain text. */
  function jsText(js, base = pageUrl) {
    const isSprite = (at) => at && files.get(at.url)?.sprite;
    const swap = (all, before, ref, after) => { const data = !isSprite(resolve(ref, pageUrl)) && dataOf(ref, pageUrl, { silent: true }); return data ? before + data + after : all; };
    // only the part before # has to be complete: the name of an icon is often put behind it by code
    // an address beside a module counts from the module, and nothing else is written this way
    const besideModule = js.replace(/(\bnew\s+URL\(\s*(["'`]))([^"'`\s$\\]+)(\2\s*,\s*import\.meta\.url\b)/g, (all, before, quote, ref, after) => { const data = dataOf(ref, base, { beside: true, silent: true }); return data ? before + data + after : all; });
    const parts = moduleNames(besideModule, base).replace(/(^|\\?["'`]|=)([^"'`\r\n\t<>{}$\\=#]{3,1000})#/g, (all, before, ref) => { const at = resolve(ref, pageUrl), start = isSprite(at) && spriteAt(at); return start ? before + start : all; });
    return parts.replace(/(\\?["'`])([^"'`\r\n\t<>{}$\\]{3,1000})(?=\1)()/g, swap).replace(/(url\(\s*\\?["']?)([^"'()\s\\]+)(\\?["']?\s*\))/gi, swap);
  }
  const moduleNames = (js, base) => js.replace(/(\b(?:from|import)\s*\(?\s*)(["'])((?:\.{0,2}\/|https?:)[^"'\s]*)\2/g, (all, before, quote, ref) => {
    const name = moduleName(resolve(ref, base)?.url);
    return name ? before + quote + name + quote : all;
  });
  /** The import map name of a module, which is read when it is met for the first time. */
  function moduleName(url) {
    const file = url && find(url, true);
    if (!file || file.kind !== 'js') return null;
    const name = `pf/${nameOf(url).replace(/^https?:\/\//, '')}`;
    if (!modules.has(name)) {
      modules.set(name, '');
      used.add(url);
      note('inline-module', nameOf(url), file.data);
      modules.set(name, textUrl('text/javascript', jsText(textOf(file.data), url)));
    }
    return name;
  }
  /** The addresses of a srcset. A comma ends one only before a space or behind its size. */
  const srcsetText = (value, base, options) => value.replace(/([^\s,]\S*?)(,+(?=\s)|,*$|\s+[^,]*)/g, (all, ref, rest) => (dataOf(ref, base, options) ?? ref) + rest);
  const aliases = new Map(); // names of the page's own import map
  function importMap(text) {
    const map = JSON.parse(text);
    for (const [key, ref] of Object.entries(map.imports ?? {})) {
      const at = resolve(ref, pageUrl);
      if (!at) continue;
      if (!key.endsWith('/')) { const name = moduleName(at.url); if (name) aliases.set(key, name); continue; }
      for (const url of files.keys()) if (url.startsWith(at.url)) { const name = moduleName(url); if (name) aliases.set(key + url.slice(at.url.length), name); }
      delete map.imports[key];
    }
    return map;
  }

  // ---------- the page ----------

  const { tags, raw } = scanHtml(html), edits = [];
  const baseTag = tags.find((t) => t.name === 'base' && !t.closing);
  const base = resolve(attributesOf(html.slice(baseTag?.start ?? 0, baseTag?.end ?? 0)).find((a) => a.name === 'href')?.value ?? '', pageUrl)?.url ?? pageUrl;
  const edit = (start, end, text) => edits.push({ start, end, text });
  let mapAt = null, maps = { imports: {} }, afterModule = false;

  for (const t of tags) {
    if (t.closing) continue;
    const tag = html.slice(t.start, t.end), attrs = attributesOf(tag), get = (name) => attrs.find((a) => a.name === name)?.value;
    const part = raw.find((r) => r.start === t.end), type = (get('type') ?? '').trim().toLowerCase();
    if (t.name === 'link') {
      const rel = (get('rel') ?? '').trim().toLowerCase(), at = resolve(get('href') ?? '', base), asStyle = /\bstylesheet\b/.test(rel) || (rel === 'preload' && /stylesheet/.test(get('onload') ?? ''));
      if (asStyle && at) {
        const file = find(at.url, true);
        if (!file) { left.set(at.url, { kind: 'css', ref: nameOf(at.url) }); continue; }
        used.add(at.url);
        note('inline-css', nameOf(at.url), file.data);
        const css = cssText(textOf(file.data), at.url, [at.url]);
        // a sheet that is switched off stays a link: a <style> would apply, and scripts switch it on by `disabled`
        if (/\balternate\b/.test(rel) || get('disabled') !== undefined) edit(t.start, t.end, rebuildTag(tag, (a) => (a.name === 'href' ? `href="${textUrl('text/css', css).replace(/&/g, '&amp;')}"` : ['integrity', 'crossorigin'].includes(a.name) ? null : undefined)));
        else edit(t.start, t.end, `${rebuildTag(tag, (a) => (['rel', 'href', 'integrity', 'crossorigin', 'type', 'as', 'referrerpolicy'].includes(a.name) ? null : undefined), 'style')}\n${styleText(css)}\n</style>`);
      } else if (rel.split(/\s+/).some((r) => HINTS.test(r)) || (/\bicon\b/.test(rel) && at && !find(at.url, true) && new URL(at.url).origin !== new URL(pageUrl).origin)) {
        note('drop-link', get('href') ?? '', tag);
        edit(t.start, t.end, '');
      } else if (/\bicon\b/.test(rel)) {
        const data = dataOf(get('href'), base, { beside: true, silent: true });
        if (data) edit(t.start, t.end, rebuildTag(tag, (a) => (a.name === 'href' ? `href="${data}"` : undefined)));
      }
      continue;
    }
    if (t.name === 'script' && part) {
      const close = html.indexOf('>', part.end) + 1 || html.length, at = get('src') && resolve(get('src'), base);
      if (type === 'module' && get('async') === undefined) afterModule = true;
      if (type === 'importmap') { try { maps = importMap(html.slice(part.start, part.end)); mapAt = [part.start, part.end]; } catch { /* the browser refuses it as well */ } continue; }
      if (!at) {
        const js = html.slice(part.start, part.end), now = scriptText(jsText(js, base));
        if (now !== scriptText(js)) edit(part.start, part.end, now);
        continue;
      }
      const file = find(at.url, true);
      if (!file) {
        if (attrs.some((a) => a.name === 'nomodule')) { note('drop-script', get('src'), tag); edit(t.start, close, ''); } else left.set(at.url, { kind: type === 'module' ? 'module' : 'js', ref: nameOf(at.url) });
        continue;
      }
      used.add(at.url);
      note(type === 'module' ? 'inline-module' : 'inline-js', nameOf(at.url), file.data);
      if (afterModule && type !== 'module' && isCode(part) && get('defer') !== undefined && get('async') === undefined) {
        // a module before it runs first. An inline script would not wait for that, one with an address does
        const address = textUrl('text/javascript', jsText(textOf(file.data), base)).replace(/&/g, '&amp;');
        edit(t.start, close, `${rebuildTag(tag, (a) => (a.name === 'src' ? `src="${address}"` : ['integrity', 'crossorigin', 'referrerpolicy', 'charset'].includes(a.name) ? null : undefined))}</script>`);
        continue;
      }
      const open = rebuildTag(tag, (a) => (['src', 'integrity', 'crossorigin', 'defer', 'async', 'referrerpolicy', 'charset'].includes(a.name) ? null : undefined));
      const text = `${open}\n${scriptText(jsText(textOf(file.data), type === 'module' ? at.url : base))}\n</script>`;
      // an inline script runs where it stands, so one that waited for the page moves to the end of the page
      const waits = isCode(part) && type !== 'module' && attrs.some((a) => a.name === 'defer' || a.name === 'async');
      if (waits) later.push(text);
      edit(t.start, close, waits ? '' : text);
      continue;
    }
    if (t.name === 'style' && part) {
      const css = html.slice(part.start, part.end), now = cssText(css, base);
      if (now !== css) edit(part.start, part.end, styleText(now));
      continue;
    }
    const now = rebuildTag(tag, (a) => {
      if (a.name === 'style') {
        const css = cssText(a.value, base).replace(/"/g, "'");
        return css === a.value.replace(/"/g, "'") ? undefined : `style="${css}"`;
      }
      if (a.name === 'srcset') { const list = srcsetText(a.value, base, { beside: true }); return list === a.value ? undefined : `srcset="${list.replace(/&/g, '&amp;')}"`; }
      // what a script reads or runs later: only files that a replay loaded, as in script text
      if (/^(on|data-)/.test(a.name) || /^\s*javascript:/i.test(a.value)) {
        const silent = { silent: true }, one = /srcset$/.test(a.name) ? srcsetText(a.value, base, silent) : a.name.startsWith('data-') && !files.get(resolve(a.value, base)?.url)?.sprite && dataOf(a.value, base, silent), text = one || jsText(a.value);
        return text === a.value ? undefined : `${a.name}="${text.replace(/&(?!#?\w+;)/g, '&amp;').replace(/"/g, '&quot;')}"`;
      }
      const link = /^(xlink:)?href$/.test(a.name), at = link && t.name === 'use' && !/^#/.test(a.value) ? resolve(a.value, base) : null;
      if (at?.hash) {
        const start = spriteAt(at);
        if (!start) left.set(at.url, { kind: 'img', ref: nameOf(at.url) });
        return start ? `${a.name}="${start}${at.hash.slice(1)}"` : undefined;
      }
      const loads = a.name === 'src' || a.name === 'poster' || (link && /^(image|feimage)$/.test(t.name)) || (a.name === 'data' && t.name === 'object') || (a.name === 'background' && /^(body|table|thead|tbody|tfoot|tr|td|th)$/.test(t.name));
      const data = loads && dataOf(a.value, base, { beside: true, silent: /^i?frame$/.test(t.name) }); // a frame may also show a page
      return data ? `${a.name}="${data}"` : undefined;
    });
    if (now !== tag) edit(t.start, t.end, now);
  }

  if (modules.size) {
    maps.imports = { ...maps.imports, ...Object.fromEntries(modules), ...Object.fromEntries([...aliases].map(([key, name]) => [key, modules.get(name)])) };
    if (mapAt) edit(...mapAt, jsonText(maps));
    else { const first = tags.find((t) => t.name === 'script' && !t.closing).start; edit(first, first, `<script type="importmap">${jsonText(maps)}</script>\n`); }
  }
  const last = [...[...sprites.values()].map((s) => s.svg), ...later];
  if (last.length) { const end = tags.findLast((t) => t.name === 'body' && t.closing)?.start ?? html.length; edit(end, end, `${last.join('\n')}\n`); }

  let out = html;
  // from the end to the start; at one position the text put in first stays in front
  for (const e of edits.map((e, i) => ({ ...e, i })).sort((a, b) => b.start - a.start || b.end - a.end || b.i - a.i)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return { html: out, transforms: [...transforms.values()], used, left: [...left.values()] };
}
