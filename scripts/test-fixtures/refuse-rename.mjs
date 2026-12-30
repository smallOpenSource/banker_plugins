// `node --import <this file>`: renaming onto a path that ends with REFUSE_RENAME_TO is refused with EPERM the first
// REFUSE_RENAME_TIMES times, as Windows does while another process has the file open.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const { REFUSE_RENAME_TO: end, REFUSE_RENAME_TIMES: times } = process.env;
const { renameSync } = fs;
let left = Number(times);
fs.renameSync = (from, to) => {
  if (!end || !String(to).endsWith(end) || left <= 0) return renameSync(from, to);
  left -= 1;
  throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: 'EPERM' });
};
syncBuiltinESMExports();
