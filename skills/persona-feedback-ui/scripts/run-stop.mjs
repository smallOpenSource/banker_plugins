#!/usr/bin/env node
// run-stop: Claude Code's Stop hook of /banker:persona-feedback-ui (the `hooks:` of its SKILL.md, so it runs only in a
// session that called the skill). Between checkpoint 1 and checkpoint 2, and from there to the end of `finish`, the turn
// does not end. What it lets through is in lib/turn.mjs, which is imported only here: it needs a newer Node than this
// file, and then the turn ends as before. BANKER_NO_PERSONA_CONTINUE turns it off. Any error: exit 0, nothing printed.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

async function main() {
  try {
    const parts = [];
    for await (const part of process.stdin) parts.push(part);
    const { decide } = await import('./lib/turn.mjs');
    const reason = decide(JSON.parse(Buffer.concat(parts).toString('utf8').replace(/^\uFEFF/, '')));
    if (reason) process.stdout.write(`${JSON.stringify({ decision: 'block', reason })}\n`);
  } catch {
    // never in the way
  }
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) await main();
