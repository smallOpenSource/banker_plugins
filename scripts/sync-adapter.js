#!/usr/bin/env node
'use strict';
/*
 * Shared-module sync guard. banker skills are installed (Claude and Codex) as separate folders, so a
 * module two skills use is kept as a byte-identical copy in each. Each pair names its source of truth:
 *   3d-intro-build/references: azure-adapter.mjs, video-pool.mjs     -> 3d-intro-setup      (Azure image + Sora, WAN key pool)
 *   3d-intro-build/references: preview-lib.mjs, serve.mjs, curate.mjs -> motion-graphic-make (local servers, review page)
 *   3d-intro-build/references: preview-lib.mjs, serve.mjs             -> ultra-chain         (local server for the mock and the report)
 *   3d-intro-build/references: preview-lib.mjs                        -> video-build-guide   (local server for the work page)
 *   3d-intro-build/references: preview-lib.mjs, serve.mjs             -> editable-motion-graphic/scripts (local server for the final check)
 *   3d-intro-build/references: playwright-node.mjs                    -> ultra-chain, single-mockup, cli-guide, build-testbox/scripts (the Node a playwright asks for)
 *   tone-compact/scripts: instruction-toggle.mjs                      -> anti-drm            (rules on and off for Claude Code and Codex)
 *   setup-bypass-permissions/scripts: codex-config.mjs                -> setup-hud/assets (Codex config.toml line edits)
 *   hooks: progress-plan.mjs (repo root)                              -> codex/skills/progress/scripts (plan tree for the Codex progress skill)
 *   ralph-qa/references: gate-evidence.mjs, run-folder.mjs           -> ultraqa             (gate evidence, run folders; tests at the source)
 *   ralph-qa/references: gate-evidence.mjs, run-folder.mjs           -> codex/skills/ralph/scripts (gate runs of the Codex ralph)
 *   init-dir/scripts: marker-block.mjs                                -> git-init/scripts    (marked-block editor for AGENTS.md, CLAUDE.md, .gitignore)
 *   ralph-qa/references: payload-scan.mjs                             -> git-init/scripts    (secret scan before the first commit; tests at the source)
 *   motion-graphic-setup/scripts: new-shell.sh, new-shell.ps1         -> vertical-pptx-setup, setup-sandbox, setup-node, setup-python, setup-java, docs-setup, setup-tmux (checks in a new terminal)
 *   setup-python/scripts: rc-lines.sh                                 -> setup-node, setup-sandbox, setup-java (lines an installer added to the shell rc files)
 *   motion-graphic-setup/scripts: brew-bottle.sh                      -> vertical-pptx-setup, setup-python, setup-java, setup-tmux, 3d-intro-setup (brew without a source build)
 *   init-dir/scripts: marker-block.mjs                                -> tune-tmux/scripts   (marked-block editor for tmux and psmux config files)
 *   wbs-gen/scripts: wg-dates.mjs, wg-plan.mjs, wg-html.mjs           -> progress-mon/scripts (WBS plan layout and Gantt grid for the WBS tab)
 *   humanizer/scripts: consensus.mjs, apply-fix.mjs                   -> presentation-graphic-gen/scripts (seat consensus loop; tests at the source)
 *   setup-bypass-permissions/scripts: codex-config.mjs                -> never-public/scripts (Codex config.toml line edits)
 *   setup-bypass-permissions/scripts: codex-config.mjs                -> setup-mcp/scripts   (Codex config.toml line reading and atomic write)
 *   never-public/scripts: settings-json.mjs                           -> in-korean/scripts, smart-compact/scripts (JSON settings read, atomic write, backup)
 *   presentation-graphic-gen/scripts: cdp.mjs, png.mjs                -> persona-feedback-ui/scripts (browser over the pipe, PNG reading)
 *   presentation-graphic-gen/scripts: cdp.mjs                         -> play-qa/scripts, visual-ralph/references, theme-selection/scripts (browser over the pipe)
 *   visual-ralph/references: shot.mjs                                 -> theme-selection/scripts (a picture of one page; tests at the source)
 *   presentation-graphic-gen/scripts: cdp.mjs                         -> editable-motion-graphic/scripts (browser over the pipe)
 *   humanizer/scripts: consensus.mjs, apply-fix.mjs                   -> persona-feedback-ui/scripts (seat consensus loop; tests at the source)
 *   video-gen/scripts: mp4-color.mjs                                  -> presentation-graphic-gen/scripts (how the bundled encoder made the colors)
 *   make-evidence/scripts: spawn-piped.mjs                            -> build-testbox/scripts, persona-feedback-ui/scripts/lib (output read in the Codex sandbox)
 *   deep-research/scripts: page-text.mjs                              -> lfm/scripts         (page fetched with curl, quotes compared with it; tests at the source)
 *   deep-research/scripts: open-log.mjs                               -> lfm/scripts         (pages the fetch command opened, those never read)
 *   deep-research/scripts: page-text.mjs                              -> ultra-interview/references (page fetched with curl as text)
 *   ultra-interview/references: web-log.mjs                           -> lfm/scripts         (pages opened and searches made, read from the session record; tests at the source)
 *   ultra-interview/references: web-log.mjs                           -> deep-research/scripts (address comparison, pages WebFetch opened; tests at the source)
 *   ralph-qa/references: remove-tree.mjs                              -> bin/lib, codex/skills/ralph/scripts, ultraqa, single-mockup, cli-guide, visual-ralph, and scripts/ of the
 *                                                                       REMOVERS below (fs.rmSync without its crash on Windows)
 *   commands/front-qa: ralph-signoff.mjs, review-records.mjs, run-cost.mjs (repo root) -> skills/ralph-qa/references (called by all-in-one and ultra-init), skills/visual-ralph/references,
 *                                                                       skills/ultra-chain/references (a recorded approval into the PRD of OMC's ralph, the cost limit it asks for; tests at the source)
 *   commands/front-qa: test-summary.mjs (repo root)                   -> skills/ralph-qa/references (test counts read from a runner's output; tests at the source)
 * A pair without a root is under skills/; one with `root: true` names repo-root paths.
 * Usage:
 *   node scripts/sync-adapter.js          # copy canonical -> mirror (byte-identical)
 *   node scripts/sync-adapter.js --check  # exit 1 if any pair differs
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const REMOVERS = [
  'build-testbox', 'editable-motion-graphic', 'git-init', 'in-korean', 'init-dir', 'make-evidence', 'never-public', 'omc-patch', 'payload-mon',
  'persona-feedback-ui', 'play-qa', 'presentation-graphic-gen', 'remains', 'setup-hud', 'smart-compact', 'theme-selection',
  'tune-tmux',
];
const MIRRORS = [
  { from: '3d-intro-build/references', to: '3d-intro-setup/references', files: ['azure-adapter.mjs', 'video-pool.mjs'] },
  { from: '3d-intro-build/references', to: 'motion-graphic-make/references', files: ['preview-lib.mjs', 'serve.mjs', 'curate.mjs'] },
  { from: '3d-intro-build/references', to: 'ultra-chain/references', files: ['preview-lib.mjs', 'serve.mjs', 'playwright-node.mjs'] },
  { from: '3d-intro-build/references', to: 'video-build-guide/references', files: ['preview-lib.mjs'] },
  { from: '3d-intro-build/references', to: 'editable-motion-graphic/scripts', files: ['preview-lib.mjs', 'serve.mjs'] },
  { from: '3d-intro-build/references', to: 'single-mockup/references', files: ['playwright-node.mjs'] },
  { from: '3d-intro-build/references', to: 'cli-guide/references', files: ['playwright-node.mjs'] },
  { from: '3d-intro-build/references', to: 'build-testbox/scripts', files: ['playwright-node.mjs'] },
  { from: 'tone-compact/scripts', to: 'anti-drm/scripts', files: ['instruction-toggle.mjs'] },
  { from: 'setup-bypass-permissions/scripts', to: 'setup-hud/assets', files: ['codex-config.mjs'] },
  { from: 'hooks', to: 'codex/skills/progress/scripts', files: ['progress-plan.mjs'], root: true },
  { from: 'ralph-qa/references', to: 'ultraqa/references', files: ['gate-evidence.mjs', 'run-folder.mjs'] },
  { from: 'skills/ralph-qa/references', to: 'codex/skills/ralph/scripts', files: ['gate-evidence.mjs', 'run-folder.mjs'], root: true },
  { from: 'init-dir/scripts', to: 'git-init/scripts', files: ['marker-block.mjs'] },
  { from: 'motion-graphic-setup/scripts', to: 'vertical-pptx-setup/scripts', files: ['new-shell.sh', 'new-shell.ps1', 'brew-bottle.sh'] },
  { from: 'motion-graphic-setup/scripts', to: 'setup-sandbox/scripts', files: ['new-shell.sh', 'new-shell.ps1'] },
  { from: 'motion-graphic-setup/scripts', to: 'setup-node/scripts', files: ['new-shell.sh', 'new-shell.ps1'] },
  { from: 'motion-graphic-setup/scripts', to: 'setup-python/scripts', files: ['new-shell.sh', 'new-shell.ps1', 'brew-bottle.sh'] },
  { from: 'motion-graphic-setup/scripts', to: 'setup-java/scripts', files: ['new-shell.sh', 'new-shell.ps1', 'brew-bottle.sh'] },
  { from: 'motion-graphic-setup/scripts', to: 'docs-setup/scripts', files: ['new-shell.sh', 'new-shell.ps1'] },
  { from: 'setup-python/scripts', to: 'setup-node/scripts', files: ['rc-lines.sh'] },
  { from: 'setup-python/scripts', to: 'setup-sandbox/scripts', files: ['rc-lines.sh'] },
  { from: 'setup-python/scripts', to: 'setup-java/scripts', files: ['rc-lines.sh'] },
  { from: 'motion-graphic-setup/scripts', to: 'setup-tmux/scripts', files: ['new-shell.sh', 'new-shell.ps1', 'brew-bottle.sh'] },
  { from: 'motion-graphic-setup/scripts', to: '3d-intro-setup/scripts', files: ['brew-bottle.sh'] },
  { from: 'ralph-qa/references', to: 'git-init/scripts', files: ['payload-scan.mjs'] },
  { from: 'init-dir/scripts', to: 'tune-tmux/scripts', files: ['marker-block.mjs'] },
  { from: 'wbs-gen/scripts', to: 'progress-mon/scripts', files: ['wg-dates.mjs', 'wg-plan.mjs', 'wg-html.mjs'] },
  { from: 'humanizer/scripts', to: 'presentation-graphic-gen/scripts', files: ['consensus.mjs', 'apply-fix.mjs'] },
  { from: 'setup-bypass-permissions/scripts', to: 'never-public/scripts', files: ['codex-config.mjs'] },
  { from: 'setup-bypass-permissions/scripts', to: 'setup-mcp/scripts', files: ['codex-config.mjs'] },
  { from: 'never-public/scripts', to: 'in-korean/scripts', files: ['settings-json.mjs'] },
  { from: 'never-public/scripts', to: 'smart-compact/scripts', files: ['settings-json.mjs'] },
  { from: 'presentation-graphic-gen/scripts', to: 'persona-feedback-ui/scripts', files: ['cdp.mjs', 'png.mjs'] },
  { from: 'presentation-graphic-gen/scripts', to: 'visual-ralph/references', files: ['png.mjs', 'cdp.mjs'] },
  { from: 'presentation-graphic-gen/scripts', to: 'play-qa/scripts', files: ['cdp.mjs'] },
  { from: 'presentation-graphic-gen/scripts', to: 'theme-selection/scripts', files: ['cdp.mjs'] },
  { from: 'visual-ralph/references', to: 'theme-selection/scripts', files: ['shot.mjs'] },
  { from: 'presentation-graphic-gen/scripts', to: 'editable-motion-graphic/scripts', files: ['cdp.mjs'] },
  { from: 'humanizer/scripts', to: 'persona-feedback-ui/scripts', files: ['consensus.mjs', 'apply-fix.mjs'] },
  { from: 'video-gen/scripts', to: 'presentation-graphic-gen/scripts', files: ['mp4-color.mjs'] },
  { from: 'make-evidence/scripts', to: 'build-testbox/scripts', files: ['spawn-piped.mjs'] },
  { from: 'make-evidence/scripts', to: 'persona-feedback-ui/scripts/lib', files: ['spawn-piped.mjs'] },
  { from: 'deep-research/scripts', to: 'lfm/scripts', files: ['open-log.mjs', 'page-text.mjs'] },
  { from: 'deep-research/scripts', to: 'ultra-interview/references', files: ['page-text.mjs'] },
  { from: 'ultra-interview/references', to: 'lfm/scripts', files: ['web-log.mjs'] },
  { from: 'ultra-interview/references', to: 'deep-research/scripts', files: ['web-log.mjs'] },
  { from: 'skills/ralph-qa/references', to: 'bin/lib', files: ['remove-tree.mjs'], root: true },
  { from: 'skills/ralph-qa/references', to: 'codex/skills/ralph/scripts', files: ['remove-tree.mjs'], root: true },
  { from: 'ralph-qa/references', to: 'ultraqa/references', files: ['remove-tree.mjs'] },
  { from: 'ralph-qa/references', to: 'single-mockup/references', files: ['remove-tree.mjs'] },
  { from: 'ralph-qa/references', to: 'cli-guide/references', files: ['remove-tree.mjs'] },
  { from: 'ralph-qa/references', to: 'visual-ralph/references', files: ['remove-tree.mjs'] },
  { from: 'commands/front-qa', to: 'skills/ralph-qa/references', files: ['ralph-signoff.mjs', 'review-records.mjs', 'run-cost.mjs', 'test-summary.mjs'], root: true },
  { from: 'commands/front-qa', to: 'skills/visual-ralph/references', files: ['ralph-signoff.mjs', 'review-records.mjs', 'run-cost.mjs'], root: true },
  { from: 'commands/front-qa', to: 'skills/ultra-chain/references', files: ['ralph-signoff.mjs', 'review-records.mjs', 'run-cost.mjs'], root: true },
  ...REMOVERS.map((name) => ({ from: 'ralph-qa/references', to: `${name}/scripts`, files: ['remove-tree.mjs'] })),
];
const check = process.argv.includes('--check');

let failed = false;
for (const { from, to, file, atRoot } of MIRRORS.flatMap((m) => m.files.map((f) => ({ from: m.from, to: m.to, file: f, atRoot: m.root })))) {
  const base = atRoot ? root : path.join(root, 'skills');
  const skill = atRoot ? to : to.split('/')[0];
  const canonicalPath = path.join(base, ...from.split('/'), file);
  const mirrorPath = path.join(base, ...to.split('/'), file);

  if (!fs.existsSync(canonicalPath)) {
    console.error(`ADAPTER SOURCE MISSING: ${path.relative(root, canonicalPath)} (source of truth).`);
    failed = true;
    continue;
  }

  const canonical = fs.readFileSync(canonicalPath);
  const mirror = fs.existsSync(mirrorPath) ? fs.readFileSync(mirrorPath) : null;
  const inSync = mirror !== null && canonical.equals(mirror);

  if (check) {
    if (inSync) {
      console.log(`${file} in sync (${skill})`);
    } else {
      console.error(`ADAPTER MISMATCH: ${path.relative(root, mirrorPath)} != ${path.relative(root, canonicalPath)} (source of truth).`);
      console.error('Fix: node scripts/sync-adapter.js');
      failed = true;
    }
    continue;
  }

  if (inSync) {
    console.log(`${file} already in sync (${skill})`);
    continue;
  }
  fs.mkdirSync(path.dirname(mirrorPath), { recursive: true });
  fs.writeFileSync(mirrorPath, canonical);
  console.log(`synced ${file} -> ${path.relative(root, mirrorPath)}`);
}
process.exit(failed ? 1 : 0);
