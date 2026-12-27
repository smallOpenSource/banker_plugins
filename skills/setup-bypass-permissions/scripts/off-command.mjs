/*
 * 끄는 명령을 사용자가 그대로 칠 수 있는 말로 돌려준다. 이름은 설치 길마다 다르다. npm 은 banker- 를 붙인 폴더로
 * 복사하고, 플러그인은 런타임 설정 폴더의 plugins/cache 에 둔다. 어느 길인지 모르면(저장소에서 바로 실행) 모두 적는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { codexConfigFile } from './codex-config.mjs';

const SKILL_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const inside = (dir, home) => { const r = path.relative(real(home), real(dir)); return r !== '' && r.split(path.sep)[0] !== '..' && !path.isAbsolute(r); };

// target 은 claude 나 codex. Codex 에서는 대상을 적어야 되묻지 않는다.
export function offCommand(target, { dir = SKILL_DIR, codexHome = path.dirname(codexConfigFile()) } = {}) {
  const claude = `/banker:setup-bypass-permissions off${target === 'claude' ? '' : ` ${target}`}`;
  const npm = `$banker-setup-bypass-permissions off ${target}`;
  const plugin = `$banker:setup-bypass-permissions off ${target}`;
  if (path.basename(dir).startsWith('banker-')) return npm;
  if (inside(dir, codexHome)) return plugin;
  if (/[\\/]plugins[\\/]cache[\\/]/.test(dir)) return claude;
  return `${claude} (Codex 는 ${npm}, 플러그인 설치면 ${plugin})`;
}
