// node-version.mjs: the lowest Node of this skill, the one SKILL.md names and the tests run on. Each command calls
// needNode before any other work: a much older Node (16) lacks functions this code uses, and the error it gives by itself
// ("Object.hasOwn is not a function") does not say what to do.

/** Why this Node cannot run the skill, or null. */
export const nodeProblem = (version = process.versions.node) => (Number(version.split('.')[0]) >= 22 ? null
  : `Node 22 or later is needed (this is ${version}); install it with setup-node`);

/** Stops the command with one line and exit 2 when this Node is too old. */
export function needNode(name) {
  const problem = nodeProblem();
  if (!problem) return;
  process.stderr.write(`${name}: ${problem}\n`);
  process.exit(2);
}
