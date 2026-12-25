#!/usr/bin/env node
/*
 * persona-source: picks synthetic people from public country editions, at a pinned commit, without a package install
 * or a token. The people come from the network, or from a bundle: one file that export made on another PC.
 *
 *   node persona-source.mjs doctor                              Node, attached code, settings, browser, each network source
 *   node persona-source.mjs list                                the editions and what was checked on this PC
 *   node persona-source.mjs use <country> [--split <name>] [--update] [--default] [--source network|<bundle>]
 *                                                               checks an edition, picks where its people come from,
 *                                                               and saves both in source.json
 *   node persona-source.mjs occupations <country> [--find <text>] [--out <file>]
 *                                                               the occupation values that exist, with counts
 *   node persona-source.mjs plan --rules <file> --out <file>    people for each rule (panel-candidates.json), no text
 *   node persona-source.mjs fetch --candidates <file> --id <A> --out <folder>
 *                                                               the chosen people's text: panel.json, private/P01.json
 *   node persona-source.mjs verify [<country>]                  same seed same people, another seed other people
 *   node persona-source.mjs export <country> | --rule <file> [--split <name>] [--people <n>] --out <file>
 *                                                               a bundle of chosen people, for a PC without a network
 *   node persona-source.mjs import <file> | --remove <bundle>   registers or removes a bundle, no network
 *
 * Every command takes --help. Common: --run <run folder> also reads source.json there, and saves it there when the config folder cannot be written.
 * Environment: HF_ENDPOINT (a mirror of huggingface.co), PERSONA_SOURCE_ROWS_ENDPOINT (its row service), see references/sources.md
 * Rules file: {"candidates":[{"id":"A","recommended":true,"seed":"...","rule":{...}}]}, see references/panel-contract.md
 * Exit: 0 done, 1 a check failed or a Node below 22, 2 usage or file error, 3 attached code or network.
 *
 * The commands are in lib/commands.mjs. This file has to load on an old Node to say which one is needed, so it imports
 * nothing else before that check and uses nothing that Node 16.7 lacks.
 */
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { nodeProblem } from './lib/node-version.mjs';

/** Runs one command and gives its exit code (see main of lib/commands.mjs). */
export const main = async (...args) => (await import('./lib/commands.mjs')).main(...args);

// `list | head`: a reader that has gone is no error, and the work goes on with its own exit code.
const readerGone = (e) => { if (e.code !== 'EPIPE') throw e; };
const written = (stream) => new Promise((done) => { stream.write('', () => done()); });

async function run() {
  const problem = nodeProblem(process.versions.node);
  if (problem) {
    process.stderr.write(`persona-source: ${problem}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.on('error', readerGone);
  process.stderr.on('error', readerGone);
  process.exitCode = await main(process.argv.slice(2));
  // A proxy that took the connection and never answers holds it open for minutes. Without one the process ends by
  // itself before this timer: process.exit right after a fetch can crash Node on Windows.
  await Promise.all([process.stdout, process.stderr].map(written));
  setTimeout(() => process.exit(), 1000).unref();
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) await run();
