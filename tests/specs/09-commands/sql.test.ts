/**
 * tf's files as SQL tables, for a query by hand. Kevin wants to "use dirsql to run a SQL query" over tf's copy of
 * GitHub (#2688, #2659), so a running tf leaves dirsql a config in the checkout that names every table it reads itself.
 *
 * Each spec runs dirsql's own command from the checkout, as he would.
 */
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import { given } from '../../utils/given.ts';
import { mainRun } from '../../utils/store.ts';
import { warmLoop } from '../../utils/warm-loop.ts';

const DIRSQL = fileURLToPath(
  new URL(
    '../../../packages/twilight-factory/node_modules/.bin/dirsql',
    import.meta.url,
  ),
);

const FLAG = `target = "pr"
commit = "abc1234"
level = 1
comment = "Changed: the widget is blue."
source = "issue #5"
created = 2026-12-14T00:00:00Z
`;

const tf = warmLoop('acme/widgets');

const query = async (sql: string) => {
  const { stdout } = await promisify(execFile)(
    DIRSQL,
    ['query', sql, '-c', '.twilightfactory/dirsql.toml', '--format', 'json'],
    { cwd: tf().cwd },
  );
  return JSON.parse(stdout);
};

/** A checkout tf runs in, queried from the shell. */
describe('dirsql with the config tf leaves', () => {
  // dirsql's command reads every table's files first, which is dirsql's time and not tf's.
  const answers = given(async () => {
    const { cwd, seed, sha } = tf();
    const failures = [{ test: 'a.test.ts > It draws', message: 'expected 1' }];
    const jobs = [{ id: 50, name: 'tests', conclusion: 'failure', failures }];
    const folder = path.join(cwd, '.tf/review/0a1b2c3d');
    await mkdir(folder, { recursive: true });
    await Promise.all([
      writeFile(path.join(folder, 'comment.toml'), FLAG),
      seed({
        'runs/5.json': mainRun(5, sha, { conclusion: 'failure', jobs }),
        'runs/6.json': mainRun(6, sha),
      }),
    ]);
    const [failing, flags] = await Promise.all([
      query(
        'SELECT runs.id, workflow, test FROM runs JOIN run_failures ON run = runs.id',
      ),
      query('SELECT level, source FROM review_files'),
    ]);
    return { failing, flags };
  });

  /**
   * The count of bugs that trains catch joins each failed run with the tests that failed in it (#2688). Review flags sit
   * outside `.twilightfactory/`, in the repository's own files.
   */
  test('reads the failing tests of each failed run, and the review flags', () => {
    expect(answers()).toEqual({
      failing: [{ id: 5, workflow: 'tests.yml', test: 'a.test.ts > It draws' }],
      flags: [{ level: 1, source: 'issue #5' }],
    });
  });
});
