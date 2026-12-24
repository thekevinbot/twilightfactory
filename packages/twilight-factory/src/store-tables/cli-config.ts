import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'smol-toml';
import { TABLES } from './tables.js';

const ROWS = fileURLToPath(new URL('table-rows.js', import.meta.url));

// The tables for dirsql's own CLI (#2688): `dirsql query "<sql>" -c .twilightfactory/dirsql.toml`. A file, not a link to
// one of tf's, as the CLI starts a config's globs at the folder of the file itself.
export const writeCliConfig = (dir: string) => {
  const file = path.join(dir, 'dirsql.toml');
  const text = stringify({
    // Only `.state/` in each worktree; the rest of a checkout is thousands of files no table reads.
    dirsql: { ignore: ['*/[!.]*/**', '*/.[!s]*/**'] },
    table: TABLES.map(({ name, ddl, glob }) => ({
      name,
      ddl,
      glob: path.relative(path.basename(dir), glob),
      'on-file': `"${process.execPath}" "${ROWS}" ${name}`,
    })),
  });
  if (existsSync(file) && readFileSync(file, 'utf8') === text) {
    return;
  }
  const temp = `${file}.${process.pid}`;
  writeFileSync(temp, text);
  renameSync(temp, file);
};
