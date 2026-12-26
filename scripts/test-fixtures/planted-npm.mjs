// Test-only: a home folder with a planted npm beside a real one on PATH. The npm on PATH writes the value of
// NoDefaultCurrentDirectoryInExePath it got to <dir>/seen and prints <dir>/root as the global root; the planted one
// writes <dir>/planted. On Windows cmd.exe takes a program from its current folder (here the home folder) before PATH
// unless that variable is set; on POSIX only the variable shows the same. The Windows files name nothing but what is
// beside them (%~dp0) and node prints the root in UTF-8, as npm's own npm.cmd does: cmd.exe reads and echoes in the
// console's code page (949 on a Korean Windows), so a temp folder with Korean letters written in the file would break.
// Not shipped (scripts/ is outside package.json's files).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

// { root, env, result(), remove() }: root is a node_modules folder with a fake playwright package in it.
export function plantedNpm() {
  const dir = mkdtempSync(join(tmpdir(), "banker-planted-npm-"));
  const [home, bin, root] = ["home", "bin", "root"].map((n) => join(dir, n));
  const pkg = join(root, "node_modules", "playwright");
  for (const d of [home, bin, pkg]) mkdirSync(d, { recursive: true });
  writeFileSync(join(pkg, "package.json"), '{"name":"playwright","version":"0.0.0-global","main":"index.js"}');
  writeFileSync(join(pkg, "index.js"), 'module.exports = { chromium: "global" };\n');
  const said = join(root, "node_modules");
  writeFileSync(join(bin, "npm"), `#!/bin/sh\nprintf '%s' "$NoDefaultCurrentDirectoryInExePath" > '${join(dir, "seen")}'\necho '${said}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, "npm.cjs"), `require("node:fs").writeFileSync(${JSON.stringify(join(dir, "seen"))}, process.env.NoDefaultCurrentDirectoryInExePath || "");\nconsole.log(${JSON.stringify(said)});\n`);
  writeFileSync(join(bin, "npm.cmd"), `@"${process.execPath}" "%~dp0npm.cjs"\r\n`);
  writeFileSync(join(home, "npm"), `#!/bin/sh\necho x > '${join(dir, "planted")}'\n`, { mode: 0o755 });
  writeFileSync(join(home, "npm.cmd"), `@echo x> "%~dp0..\\planted"\r\n`);
  // one PATH key: Windows reads the names without case, a copy of process.env does not
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !["PATH", "HOME", "USERPROFILE", "NODEFAULTCURRENTDIRECTORYINEXEPATH"].includes(k.toUpperCase())));
  Object.assign(env, { PATH: `${bin}${delimiter}${process.env.PATH || ""}`, HOME: home, USERPROFILE: home });
  return {
    root: said,
    env,
    result: () => ({ seen: existsSync(join(dir, "seen")) ? readFileSync(join(dir, "seen"), "utf8") : null, planted: existsSync(join(dir, "planted")) }),
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}
