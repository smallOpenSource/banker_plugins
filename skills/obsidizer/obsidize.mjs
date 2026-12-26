#!/usr/bin/env node
/*
 * obsidizer canonicalizer: markdown -> canonical markdown, zero per-page input.
 *
 * Byte-deterministic and idempotent by construction: a 2nd run is a no-op.
 * Pure filesystem, zero deps, node >=16.7. The LLM makes the semantic edits
 * (which mentions to link, which backlinks are genuine) BEFORE this runs; this
 * file only makes the result canonical. It never calls a wiki_* tool.
 *
 * Write discipline (PM-7), inherited by both entry points (bare run and the
 * --enable hook): an unchanged page is never written at all; a changed one is
 * staged to a temp file, re-read and SKIPPED if it moved under us (CAS), then
 * published by rename. A torn read makes a page vanish from OMC's index.md; a
 * lost update silently eats a concurrent wiki_ingest merge. The rename kills
 * the torn read outright; the CAS only narrows the lost-update window to that
 * one syscall — a residual race remains, and is accepted (see writeIfUnchanged).
 *
 * A run over a whole OMC-managed folder also names what only a reader can settle: brokenLinks ([[x]] with no page x, and
 * the pages x may have meant), linksOnly (an entry of links[] with no page and no link in the body, so nothing says what
 * it stood for) and unlinkedMentions (a page that names another by its title and has no link to it). It fixes none of
 * them. Exit: 0 done, 1 error, 2 usage, 3 written, but a body had broken links (a dry run stays 0, linksOnly too).
 *
 * Usage: node obsidize.mjs <path> [--profile=auto|omc|generic] [--dry-run] [--json] [--page]
 *   --page: <path> must be one plain page (a regular file with one name, judged without following a link), and the
 *   vault model reads only plain pages. The Codex hook passes it, since Codex runs that hook outside its sandbox.
 *   With --page, <path> is a bare page name, the process runs in the vault folder, and --vault=<dev>:<ino> must name
 *   that folder: every read and write then goes by a name relative to a cwd fixed on the checked folder, so a folder
 *   swapped for a link after the check cannot lead outside it.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RESERVED_FILES = new Set(['index.md', 'log.md', 'environment.md']);
const FM_KEYS = ['title', 'tags', 'created', 'updated', 'sources', 'links', 'category', 'confidence', 'schemaVersion'];
const SCHEMA_VERSION = 1;
// Bounds GROWTH, not the footer: how many slugs obsidizer may ADD to one. It never costs a
// footer a link it already carries — see renderFooter.
const FOOTER_CAP = 12;
const FOOTER_PREFIX = '관련: ';
const FOOTER_SEP = ' · ';
// mergePage appends `\n\n---\n\n## Update (<ts>)\n\n...`; everything from here on is preserve-only.
const UPDATE_BOUNDARY = /\n\n---\n\n## Update \(/;
const TMP_SUFFIX = '.obsidizer.tmp';
// Any `[[...]]`, matching OMC's extractWikiLinks regex (ingest.ts:132-139) exactly.
const WIKILINK = /\[\[([^\]]+)\]\]/g;
// D8's positive whitelist, as a form test rather than "whatever names a file on disk".
// titleToSlug can only ever emit this shape, so it costs an OMC tree nothing.
const BARE_SLUG = /^[a-z0-9][a-z0-9-]*$/;
// Opt-out marker. Obsidian renders `%%...%%` as a comment, so it is invisible in the vault.
const IGNORE_MARKER = '%%obsidizer:ignore%%';

/**
 * Slug-ish normalizer for the alias divergence test. Deliberately WITHOUT
 * titleToSlug's 64-char cap: the cap is an OMC filename artifact, and mirroring
 * it here would suppress the alias that restores a cap-truncated title.
 */
export function norm(x) {
  return String(x).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** Escape a string for use inside YAML double quotes (mirrors OMC escapeYaml). */
function escapeYaml(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
}

function unescapeYaml(s) {
  return s.replace(/\\(\\|"|n|r)/g, (_, ch) => (ch === 'n' ? '\n' : ch === 'r' ? '\r' : ch));
}

// A quoted scalar as OMC 5.8.4 reads it (src/utils/frontmatter.ts): only a double-quoted value has backslash
// escapes; a single-quoted one turns '' into '; a bare value, or one with an unmatched quote, stays as it is.
function readScalar(v) {
  if (v.startsWith('"') && v.endsWith('"')) return unescapeYaml(v.slice(1, -1));
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

/** Line-based `key: value` parse, mirroring OMC parseSimpleYaml (a line with no `:` is skipped). */
function parseSimpleYaml(yaml) {
  const map = {};
  const order = [];
  for (const line of yaml.split('\n')) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    if (!key) continue;
    let value = line.slice(colonIdx + 1).trim();
    value = readScalar(value);
    if (!(key in map)) order.push(key);
    map[key] = value;
  }
  return { map, order };
}

// One character inside a quoted item; returns how many more characters it took (an escape or a doubled quote).
function quotedChar(st, inner, i) {
  const ch = inner[i];
  st.current += ch;
  const escaped = st.quote === '"' && ch === '\\' && i + 1 < inner.length;
  const doubled = st.quote === "'" && ch === "'" && inner[i + 1] === "'";
  if (escaped || doubled) {
    st.current += inner[i + 1];
    return 1;
  }
  if (ch === st.quote) st.quote = null;
  return 0;
}

// The inside of `[a, "b, c"]` split on commas outside quotes, as OMC 5.8.4's splitFlowSequenceItems does (a quote
// opens only at the start of an item). A plain split(',') cut a quoted source such as "hooks/a.mjs (x, y)" in two,
// and the canonical rewrite then wrote the pieces back as separate items.
function splitFlowItems(inner) {
  const st = { items: [], current: '', quote: null };
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (st.quote) i += quotedChar(st, inner, i);
    else if ((ch === '"' || ch === "'") && st.current.trim() === '') { st.quote = ch; st.current += ch; }
    else if (ch === ',') { st.items.push(st.current); st.current = ''; }
    else st.current += ch;
  }
  st.items.push(st.current);
  return st.items;
}

/** Parse a FLOW YAML array `[a, b]` (mirrors OMC parseYamlArray — flow form only). */
function parseYamlArray(value) {
  if (!value) return [];
  const trimmed = value.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return splitFlowItems(trimmed.slice(1, -1))
      .map((s) => readScalar(s.trim()))
      .filter(Boolean);
  }
  return trimmed ? [trimmed] : [];
}

/**
 * Split a `---\n...\n---\n` frontmatter block off the body.
 * Returns null when the note has no frontmatter block (we never create one).
 */
export function parseFrontmatter(raw) {
  const normalized = String(raw).replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) return null;
  const { map, order } = parseSimpleYaml(match[1]);
  return { lines: match[1].split('\n'), map, order, body: match[2] };
}

/** The 9 OMC keys, parsed. Returns null unless every key is present — we never fabricate one. */
export function parseOmcFrontmatter(map) {
  if (!FM_KEYS.every((k) => k in map)) return null;
  return {
    title: String(map.title || ''),
    tags: parseYamlArray(map.tags),
    created: String(map.created || ''),
    updated: String(map.updated || ''),
    sources: parseYamlArray(map.sources),
    links: parseYamlArray(map.links),
    category: String(map.category || 'reference'),
    confidence: String(map.confidence || 'medium'),
    schemaVersion: Number(map.schemaVersion) || SCHEMA_VERSION,
  };
}

/** Emit EXACTLY the 9 keys in OMC's order (mirrors serializePage). Never add, drop, or reorder. */
export function serializeFrontmatter(fm) {
  return [
    `title: "${escapeYaml(fm.title)}"`,
    `tags: [${fm.tags.map((t) => `"${escapeYaml(t)}"`).join(', ')}]`,
    `created: ${fm.created}`,
    `updated: ${fm.updated}`,
    `sources: [${fm.sources.map((s) => `"${escapeYaml(s)}"`).join(', ')}]`,
    `links: [${fm.links.map((l) => `"${escapeYaml(l)}"`).join(', ')}]`,
    `category: ${fm.category}`,
    `confidence: ${fm.confidence}`,
    `schemaVersion: ${fm.schemaVersion}`,
  ].join('\n');
}

/** Walk lines tracking fenced-code state, so ``` blocks are never mistaken for prose. */
function walkOutsideFences(text, visit) {
  let fence = null;
  for (const line of text.split('\n')) {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (m) {
      const ch = m[1][0];
      if (!fence) fence = ch;
      else if (fence === ch) fence = null;
      visit(line, true);
      continue;
    }
    visit(line, fence !== null);
  }
}

/** H1 texts, ignoring `#` lines inside code fences. */
export function findH1s(body) {
  const out = [];
  walkOutsideFences(body, (line, inFence) => {
    if (inFence) return;
    const m = line.match(/^# (.+)$/);
    if (m) out.push(m[1].trim());
  });
  return out;
}

/** Collapse runs of 3+ blank lines to 2, outside fences only. */
function collapseBlankLines(text) {
  const out = [];
  let blanks = 0;
  walkOutsideFences(text, (line, inFence) => {
    if (!inFence && line.trim() === '') {
      blanks += 1;
      if (blanks > 2) return;
    } else {
      blanks = 0;
    }
    out.push(line);
  });
  return out.join('\n');
}

/** A trailing `관련: [[a]] · [[b]]` line — the vault's existing footer convention. */
function isFooterLine(line) {
  return /^관련:\s*\[\[/.test(line);
}

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Obsidian's link target: everything before the first `#` (heading/block anchor) or `|`
 * (display text). `[[a#S]]`, `[[a|A]]` and `[[a.md]]` carry the same graph edge as `[[a]]`.
 */
const linkTarget = (inner) => inner.split(/[#|]/)[0].trim().replace(/\.md$/, '');

/**
 * The file names wiki_ingest may have stored in links[] for one `[[inner]]`. It slugs the whole inner text, so
 * `[[a|Hours]]` becomes "a-hours.md": as OMC did before 5.27, as it does since (with a hash of the words), and as OMX does.
 */
function ingestNames(inner) {
  const ascii = norm(inner);
  const words = inner.replace(/(?:[^\p{L}\p{M}\p{N}]\p{M}*)+/gu, '-').replace(/^-|-$/g, '').toLowerCase().normalize('NFC');
  const key = /(?![a-z0-9])[\p{L}\p{N}]/u.test(words) ? words : ascii;
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  const omx = inner.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  return [ascii.slice(0, 64), `${norm(key).slice(0, 47).replace(/-$/, '') || 'page'}-${hash}`, omx.slice(0, 64)].map((n) => `${n}.md`);
}

/**
 * links[] with the page of every body wikilink that resolves on disk, in place of what wiki_ingest stored for that link.
 *
 * Read liberally, write strictly: every form Obsidian resolves is recognized here, so no
 * edge is missed; renderFooter still emits bare form only. Fenced code is skipped —
 * Obsidian renders `[[x]]` inside a fence literally and puts no edge in the graph, so
 * absorbing it would mint an edge the vault does not have. Inner text that resolves to
 * nothing on disk is dropped rather than slugified into a phantom (PM-4).
 *
 * The stored name goes now, while the link that explains it is still in the body: the footer is rewritten
 * to `[[a]]`, and "a-hours.md" would then stay behind as a broken ref nobody can trace.
 */
function settleLinks(links, body, basenames) {
  const found = new Set();
  const stored = new Set();
  walkOutsideFences(body, (line, inFence) => {
    if (inFence) return;
    for (const [, inner] of line.matchAll(WIKILINK)) {
      const file = `${linkTarget(inner)}.md`;
      if (!basenames.has(file)) continue;
      found.add(file);
      for (const name of ingestNames(inner)) stored.add(name);
    }
  });
  return [...new Set([...links.filter((l) => basenames.has(l) || !stored.has(l)), ...found])].sort(byCodeUnit);
}

/** The link targets the head's current footer already carries; empty when it has no footer. */
function existingFooterSlugs(head) {
  const lines = head.split('\n');
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  const last = lines.length ? lines[lines.length - 1] : '';
  if (!isFooterLine(last)) return new Set();
  return new Set([...last.matchAll(WIKILINK)].map(([, inner]) => linkTarget(inner)));
}

/**
 * Render the Related footer from the resolvable subset of links[] — bare [[slug]]
 * form only (D8: OMC's extractWikiLinks slugifies any inner text, so a piped or
 * heading form mints a phantom slug into links[]).
 *
 * BARE_SLUG makes D8 a test of the form itself rather than "whatever happens to name a
 * file on disk". Nothing an OMC tree can hold is rejected by it (titleToSlug emits only
 * this shape), and an entry it does reject keeps its OMC edge in links[] rather than being
 * emitted in a form that mints a phantom on next ingest. Precisely: OMC's graph keeps that
 * edge, Obsidian's loses it — `links: ["Weird Name.md"]` is a quoted YAML string, not a
 * `[[…]]` Obsidian reads as an edge. Two graphs, and only one of them survives here.
 *
 * `present` (what the footer already shows) is kept whole however far past FOOTER_CAP it
 * runs; the cap only limits what gets ADDED to it. Truncating instead would delete a
 * resolvable bare [[link]] out of the body — a third way for a link to leave the footer,
 * which "never delete a resolvable bare-form link" has no room for (its only two exceptions
 * are a broken ref and the D8 rejection above, and both are enumerated). The two rules never
 * actually compete: only a hand-written footer arrives over the cap, obsidizer's never does.
 *
 * Idempotent either way: run 2 reads run 1's output as `present`, which leaves no room
 * under the cap, so it adds nothing and re-renders that same sorted set.
 */
function renderFooter(links, basenames, present = new Set()) {
  const resolvable = [...new Set(
    links.filter((l) => basenames.has(l))
      .map((l) => l.replace(/\.md$/, ''))
      .filter((slug) => BARE_SLUG.test(slug)),
  )].sort(byCodeUnit);
  const kept = resolvable.filter((slug) => present.has(slug));
  const room = Math.max(0, FOOTER_CAP - kept.length);
  const added = resolvable.filter((slug) => !present.has(slug)).slice(0, room);
  const slugs = [...kept, ...added].sort(byCodeUnit);
  return slugs.length ? FOOTER_PREFIX + slugs.map((s) => `[[${s}]]`).join(FOOTER_SEP) : null;
}

/** Replace/append the footer at the end of the head region (never inside a `## Update` section). */
function applyFooter(head, footer) {
  const lines = head.split('\n');
  const dropTrailingBlanks = () => { while (lines.length && lines[lines.length - 1].trim() === '') lines.pop(); };
  dropTrailingBlanks();
  if (lines.length && isFooterLine(lines[lines.length - 1])) {
    lines.pop();
    dropTrailingBlanks();
  }
  if (footer) lines.push('', footer);
  return lines.join('\n');
}

/** tags: strip a leading `#`, dedupe, keep authorial order (plan §3.6: "tags deduped + stable"). */
function normalizeTags(tags) {
  const seen = new Set();
  const out = [];
  for (const t of tags) {
    const tag = String(t).replace(/^#/, '').trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

/**
 * A dir is OMC-managed when it has index.md AND log.md AND at least one
 * non-reserved page carrying the full 9-key frontmatter signature.
 */
export function detectProfile(target) {
  const dir = fs.statSync(target).isDirectory() ? target : path.dirname(target);
  if (!fs.existsSync(path.join(dir, 'index.md')) || !fs.existsSync(path.join(dir, 'log.md'))) return 'generic';
  for (const f of listMarkdown(dir)) {
    if (RESERVED_FILES.has(f)) continue;
    const raw = read(path.join(dir, f));
    if (raw === null) continue;
    const fm = parseFrontmatter(raw);
    if (fm && FM_KEYS.every((k) => k in fm.map)) return 'omc';
  }
  return 'generic';
}

// A page as text, or null when its bytes are not UTF-8: a cp949 page (Windows PowerShell 5.1) or a DRM-encrypted one,
// read as UTF-8 and written back, would lose its bytes to U+FFFD for good. A BOM stays a character, as before.
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const NOT_UTF8 = 'not UTF-8';
const read = (p) => {
  const bytes = fs.readFileSync(p);
  try {
    return UTF8.decode(bytes);
  } catch {
    return null;
  }
};

/** Sorted explicitly — readdir order is not deterministic across filesystems. */
// Why a --page run may not go on: the page must be a bare name and the cwd the vault folder the caller checked.
export function pageRunRefusal(name, vault) {
  if (!name || /[\\/]/.test(name) || name === '.' || name === '..') return `--page takes a bare page name: ${name}`;
  const here = fs.statSync('.', { bigint: true });
  return vault === `${here.dev}:${here.ino}` ? '' : '--page runs in the vault folder named by --vault=<dev>:<ino>';
}

// A regular file with one name: not a link, a hard link or a pipe.
function plain(file) {
  try {
    const st = fs.lstatSync(file);
    return st.isFile() && st.nlink === 1;
  } catch {
    return false;
  }
}

function listMarkdown(dir, plainOnly = false) {
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.md') && !f.endsWith('.excalidraw.md') && (!plainOnly || plain(path.join(dir, f))))
    .sort(byCodeUnit);
}

/** Slug index + H1 index for the whole vault: alias uniqueness and footer resolvability need both. */
export function buildVaultModel(dir, plainOnly = false) {
  const files = listMarkdown(dir, plainOnly);
  const basenames = new Set(files);
  const pages = new Map();
  const h1Counts = new Map();
  for (const file of files) {
    const raw = read(path.join(dir, file));
    // Not UTF-8: its name still resolves links, but it has no frontmatter or H1 to read.
    const fm = raw === null ? null : parseFrontmatter(raw);
    const h1s = raw === null ? [] : findH1s(fm ? fm.body : raw);
    pages.set(file, { file, base: file.replace(/\.md$/, ''), raw, fm, h1s });
    for (const h1 of h1s) h1Counts.set(h1, (h1Counts.get(h1) || 0) + 1);
  }
  return { dir, files, basenames, pages, h1Counts };
}

/**
 * Which notes get `aliases: ["<H1>"]` — generic profile only, all six conditions.
 * The value is the note's own H1, byte for byte; it is never invented.
 */
export function computeAliases(model, profile) {
  const out = new Map();
  if (profile !== 'generic') return out; // (a)
  for (const page of model.pages.values()) {
    if (!page.fm || page.h1s.length !== 1) continue; // (b)
    const h1 = page.h1s[0];
    if (norm(h1) === norm(page.base)) continue; // (c)
    const others = [...model.pages.values()].filter((p) => p.file !== page.file);
    if (others.some((p) => p.base === norm(h1))) continue; // (d)
    if ((model.h1Counts.get(h1) || 0) > 1) continue; // (e)
    if (page.fm.order.some((k) => k.toLowerCase() === 'aliases')) continue; // (f)
    out.set(page.file, h1);
  }
  return out;
}

/**
 * markdown -> canonical markdown. Pure: no clock unless `now` is passed, and
 * `now` is only consumed when the content actually changed (§3.6).
 */
export function canonicalizeText(raw, { profile, model, alias = null, now = null } = {}) {
  const source = String(raw).replace(/\r\n/g, '\n');
  const fm = parseFrontmatter(source);
  if (!fm) return { text: source, changed: source !== String(raw), skipped: 'no-frontmatter' };

  const basenames = model && model.basenames ? model.basenames : new Set();
  let out;

  if (profile === 'omc') {
    const omc = parseOmcFrontmatter(fm.map);
    if (!omc) return { text: source, changed: source !== String(raw), skipped: 'not-9-key' };
    omc.tags = normalizeTags(omc.tags);
    // Absorb the body's resolvable wikilinks into links[] BEFORE the footer is rebuilt.
    // The footer is rendered from links[] alone, so without this a footer link that never
    // entered links[] — a hand-added one; OMC-written footers always satisfy
    // links[] ⊇ footer because OMC derives links[] via extractWikiLinks(content) — would
    // be silently dropped and the graph edge lost. Same monotonic shape as OMC's own
    // mergePage (`[...existing, ...extractWikiLinks(new)]`): links[] loses only a name with no
    // page that such a body link put there, so this stays idempotent (run 2 finds them
    // present ⇒ no-op) and invents nothing — the edge is already in the body, and only
    // resolvable targets are absorbed.
    omc.links = settleLinks(omc.links, fm.body, basenames);
    const footer = renderFooter(omc.links, basenames, existingFooterSlugs(splitUpdate(fm.body).head));
    const body = canonicalizeBody(fm.body, footer);
    out = `---\n${serializeFrontmatter(omc)}\n---\n${body}`;
    if (now && out !== source) {
      omc.updated = now;
      out = `---\n${serializeFrontmatter(omc)}\n---\n${body}`;
    }
  } else {
    // Generic: existing keys and their order are preserved verbatim; `aliases` is
    // the only permitted addition, appended last, always double-quoted, FLOW form.
    const lines = fm.lines.slice();
    if (alias) lines.push(`aliases: ["${escapeYaml(alias)}"]`);
    const body = canonicalizeBody(fm.body, null);
    out = `---\n${lines.join('\n')}\n---\n${body}`;
  }

  return { text: out, changed: out !== String(raw), skipped: null };
}

/** Split off the head: everything from a `## Update (<ts>)` heading on is preserve-only. */
function splitUpdate(body) {
  const m = body.match(UPDATE_BOUNDARY);
  return m ? { head: body.slice(0, m.index), tail: body.slice(m.index) } : { head: body, tail: '' };
}

/** Head region is canonicalized; a `## Update (<ts>)` section is copied through byte for byte. */
function canonicalizeBody(body, footer) {
  const { head, tail } = splitUpdate(body);
  let out = collapseBlankLines(head);
  if (footer !== null) out = applyFooter(out, footer);
  return `${out}${tail}`.replace(/\s+$/, '') + '\n';
}

/** Remove a temp file. A no-op once it has been renamed into place. */
function discardTemp(tmp) {
  try { fs.unlinkSync(tmp); } catch { /* renamed away, or never created */ }
}

// fsync where the file system does it. One that does not (EINVAL, ENOTSUP) still gets the whole page by the rename;
// only its safety across a crash is less. The same codes as the 3d-intro and motion-graphic key files' syncIfAble.
const NO_FSYNC = new Set(['EINVAL', 'ENOTSUP']);
function syncIfAble(fd) {
  try { fs.fsyncSync(fd); } catch (e) { if (!NO_FSYNC.has(e.code)) throw e; }
}

/**
 * Write `text` into a fresh temp file beside `file` and fsync it; the caller renames it
 * into place. Never a partial in-place write (PM-7).
 *
 * Mirrors the shape of OMC's atomicWriteFileSync (atomic-write.ts:166-206) — the bar the
 * plan holds obsidizer's own writes to — reimplemented rather than borrowed (§6.2):
 * randomUUID so two concurrent obsidizer processes can never collide on one temp path,
 * `wx` so the open fails instead of truncating a temp file somebody else created, fsync
 * so a rename cannot publish a short write (NFS).
 */
function writeTemp(file, text) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}${TMP_SUFFIX}.${crypto.randomUUID()}`);
  // A failed `wx` open either found somebody else's file or created nothing, so there is
  // deliberately no cleanup on this line — only past it do we own `tmp`.
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, text, 'utf8');
    syncIfAble(fd);
  } catch (err) {
    fs.closeSync(fd);
    discardTemp(tmp);
    throw err;
  }
  fs.closeSync(fd);
  return tmp;
}

/**
 * Stage the write, then read-back CAS, then rename (PM-7). `baseline` is the exact bytes
 * the canonical text was computed from; if the file no longer matches, another writer
 * (a concurrent wiki_ingest merging a `## Update` section) touched it since we read it,
 * so writing would silently clobber that merge. Skip instead — the next run converges the
 * page to identical bytes (one canonicalizer, one fixed point).
 *
 * The temp file is written BEFORE the CAS re-read on purpose: it moves the whole staging
 * write out of the race window, leaving a single `rename` syscall between the check and
 * the publish.
 *
 * That window is narrowed, NOT closed. A writer landing between the re-read and the
 * rename is still clobbered. The residue is accepted rather than solved: closing it needs
 * a lock the other writer honors, and depending on OMC's internal `.wiki-lock` is refused
 * (§6.2 / ADR-c) — borrowing another plugin's private file breaks silently the day it is
 * renamed. So this is a real reduction, not an elimination; do not read it as one.
 *
 * Returns false when the write was skipped.
 */
function writeIfUnchanged(file, baseline, text) {
  const tmp = writeTemp(file, text);
  try {
    let current;
    try {
      current = read(file); // null (no longer UTF-8) is no baseline either
    } catch {
      return false; // deleted mid-run; nothing of ours to preserve
    }
    if (current !== baseline) return false;
    fs.renameSync(tmp, file);
    return true;
  } finally {
    discardTemp(tmp); // a no-op once the rename above consumed it
  }
}

/** Levenshtein distance, given up (3) once two names cannot be within 2 of each other. */
function distance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** The body's prose without code, and the code alone: a `[[x]]` in code is an example, not a link. */
function splitCode(body) {
  const prose = [];
  const code = [];
  walkOutsideFences(body, (line, inFence) => {
    if (inFence) { code.push(line); return; }
    prose.push(line.replace(/(`+)(?!`).*?[^`]\1(?!`)/g, (span) => { code.push(span); return ' '; }));
  });
  return { prose: prose.join('\n'), code: code.join('\n') };
}

/** Pages a broken target may have meant: the same name written another way, one that starts with it, or a near spelling. */
function nearPages(target, bases) {
  const want = norm(target);
  if (!want) return [];
  return bases.filter((b) => b === want || distance(b, want) <= Math.min(2, Math.floor(want.length / 4))
    || (Math.min(b.length, want.length) > 4 && (b.startsWith(want) || want.startsWith(b)))).slice(0, 5);
}

/** Every file under the folder that is not a page, as Obsidian finds it: by its path from the folder or its bare name. */
function attachmentNames(dir, prefix = '', found = new Set()) {
  let entries;
  // The pages are already written by now: a subfolder that cannot be read must not turn the run into a failure.
  try { entries = fs.readdirSync(path.join(dir, prefix), { withFileTypes: true }); } catch { return found; }
  for (const entry of entries) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) { if (!entry.name.startsWith('.')) attachmentNames(dir, name, found); continue; }
    if (entry.name.endsWith('.md') && !entry.name.endsWith('.excalidraw.md')) continue;
    for (const n of [name, entry.name]) found.add(fileKey(n.replace(/\.md$/, '')));
  }
  return found;
}
// macOS may store a Hangul name decomposed, and Obsidian matches names in any case.
const fileKey = (name) => name.normalize('NFC').toLowerCase();

/** What the canonicalizer cannot settle, for the model to judge page by page (see the header). Reads only. */
export function findLinkWork(model) {
  const pages = [...model.pages.values()].filter((p) => p.fm && !RESERVED_FILES.has(p.file));
  const bases = pages.map((p) => p.base);
  const titles = pages.map((p) => ({ base: p.base, title: String(p.fm.map.title || '').trim() })).filter((t) => t.title.length > 3)
    .map((t) => ({ ...t, seen: new RegExp(`(?<![\\p{L}\\p{N}])${t.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'iu') }));
  const attachments = attachmentNames(model.dir);
  const attached = (target) => path.extname(target) !== '' && attachments.has(fileKey(target));
  const brokenLinks = [];
  const linksOnly = [];
  const unlinkedMentions = [];
  for (const page of pages) {
    if (page.raw.includes(IGNORE_MARKER)) continue;
    const { prose, code } = splitCode(page.fm.body);
    const inners = [...prose.matchAll(WIKILINK)].map(([, inner]) => inner);
    const targets = new Set(inners.map(linkTarget).filter((t) => t && !attached(t)));
    const missing = (target) => !model.basenames.has(`${target}.md`);
    const work = (target) => ({ file: page.file, target, near: nearPages(target, bases) });
    brokenLinks.push(...[...targets].filter(missing).map(work));
    // An entry wiki_ingest made from a link the body has is that link, settled or named above.
    const stored = new Set(inners.flatMap(ingestNames));
    const listed = new Set(parseYamlArray(page.fm.map.links).filter((l) => !stored.has(l)).map((l) => l.replace(/\.md$/, '')));
    linksOnly.push(...[...listed].filter((l) => missing(l) && !attached(l) && !code.includes(`[[${l}`)).map(work));
    const text = prose.replace(WIKILINK, ' ');
    for (const t of titles) {
      if (t.base !== page.base && !targets.has(t.base) && !listed.has(t.base) && t.seen.test(text)) unlinkedMentions.push({ file: page.file, page: t.base, title: t.title });
    }
  }
  return { brokenLinks, linksOnly, unlinkedMentions };
}

export function run(target, { profile = 'auto', dryRun = false, now = null, page = false } = {}) {
  if (!fs.existsSync(target) && !page) throw new Error(`path not found: ${target}`);
  // --page judges with one lstat, so a page swapped for a link after the caller looked is refused, not followed.
  if (page && !plain(target)) throw new Error(`not a plain page: ${target}`);
  const isFile = page || fs.statSync(target).isFile();
  const dir = isFile ? path.dirname(target) : target;
  const resolved = profile === 'auto' ? detectProfile(target) : profile;
  const model = buildVaultModel(dir, page);
  const aliases = computeAliases(model, resolved);
  const stamp = now || new Date().toISOString();

  const targets = isFile ? [path.basename(target)] : model.files;
  const report = { profile: resolved, root: dir, dryRun, scanned: 0, changed: [], unchanged: 0, skipped: [], aliasesAdded: 0 };

  for (const file of targets) {
    const page = model.pages.get(file);
    if (!page) throw new Error(`not a markdown file in ${dir}: ${file}`);
    if (resolved === 'omc' && RESERVED_FILES.has(file)) {
      report.skipped.push({ file, reason: 'reserved' });
      continue;
    }
    report.scanned += 1;
    if (page.raw === null) {
      report.skipped.push({ file, reason: NOT_UTF8 });
      continue;
    }
    // Opt-out: the marker anywhere in the file means hands off — no canonicalize, no
    // write. The page still counts in the vault model (its slug resolves links, its H1
    // still gates an alias elsewhere): "do not modify" is not "does not exist".
    if (page.raw.includes(IGNORE_MARKER)) {
      report.skipped.push({ file, reason: 'ignored' });
      continue;
    }
    const alias = aliases.get(file) || null;
    const res = canonicalizeText(page.raw, { profile: resolved, model, alias, now: stamp });
    if (res.skipped) {
      report.skipped.push({ file, reason: res.skipped });
      continue;
    }
    if (!res.changed) {
      report.unchanged += 1;
      continue;
    }
    if (!dryRun && !writeIfUnchanged(path.join(dir, file), page.raw, res.text)) {
      report.skipped.push({ file, reason: 'changed concurrently' });
      continue;
    }
    report.changed.push(file);
    if (alias) report.aliasesAdded += 1;
  }
  // The pages as they were read: the write drops a broken link from a Related line, and this is the run that must name it.
  if (resolved === 'omc' && !isFile) Object.assign(report, findLinkWork(model));
  return report;
}

function main(argv) {
  const args = argv.filter((a) => !a.startsWith('--'));
  const flag = (name) => argv.includes(`--${name}`);
  const opt = (name, def) => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : def;
  };
  if (args.length !== 1) {
    console.error('usage: obsidize.mjs <path> [--profile=auto|omc|generic] [--dry-run] [--json] [--page]');
    return 2;
  }
  const profile = opt('profile', 'auto');
  if (!['auto', 'omc', 'generic'].includes(profile)) {
    console.error(`unknown profile: ${profile}`);
    return 2;
  }
  if (flag('page')) {
    const why = pageRunRefusal(args[0], opt('vault', ''));
    if (why) {
      console.error(why);
      return 2;
    }
  }
  const report = run(flag('page') ? args[0] : path.resolve(args[0]), { profile, dryRun: flag('dry-run'), page: flag('page') });
  for (const s of report.skipped) {
    if (s.reason === NOT_UTF8) console.error(`obsidize: warning: ${path.join(report.root, s.file)} is not UTF-8 (cp949 or an encrypted file?); left as it is. Save it as UTF-8 to canonicalize it`);
  }
  if (flag('json')) {
    console.log(JSON.stringify(report));
  } else {
    const tag = report.dryRun ? ' (dry-run)' : '';
    console.log(`profile: ${report.profile}${tag}`);
    console.log(`scanned: ${report.scanned} · changed: ${report.changed.length} · unchanged: ${report.unchanged} · aliases: ${report.aliasesAdded} · skipped: ${report.skipped.length}`);
    for (const f of report.changed) console.log(`  changed  ${f}`);
    for (const s of report.skipped) console.log(`  skipped  ${s.file} (${s.reason})`);
    for (const b of report.brokenLinks || []) console.log(`  broken   ${b.file}: [[${b.target}]] (near: ${b.near.join(', ') || 'none'})`);
    for (const b of report.linksOnly || []) console.log(`  linksonly ${b.file}: links[] has ${b.target}.md, the body does not (near: ${b.near.join(', ') || 'none'})`);
    for (const m of report.unlinkedMentions || []) console.log(`  mention  ${m.file}: "${m.title}" is [[${m.page}]], not linked`);
  }
  return !report.dryRun && report.brokenLinks?.length ? 3 : 0;
}

// Node resolves links for import.meta.url but not for process.argv[1], so both go through realpath:
// compared as given, a run through a linked folder would exit 0 without doing anything.
// fileURLToPath, not URL.pathname: the latter yields "/C:/..." on Windows and never matches argv[1].
const invoked = () => {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};
if (invoked()) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (err) {
    console.error(`obsidize: ${err.message}`);
    process.exit(1);
  }
}
