// Test-only, Windows: a folder's 8.3 short name (C:\Users\LONGNA~1\...), the folder itself on a volume that makes none.
// PowerShell writes to a pipe in the console's code page (949 on a Korean Windows) and a path with Korean letters does
// not come back as UTF-8, so the answer crosses as base64.
// Not shipped (scripts/ is outside package.json's files).
import { spawnSync } from "node:child_process";

export function shortPath(folder) {
  const name = `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${folder.replace(/'/g, "''")}').ShortPath`;
  const script = `[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(${name}))`;
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8" });
  return Buffer.from(r.stdout, "base64").toString("utf8");
}
