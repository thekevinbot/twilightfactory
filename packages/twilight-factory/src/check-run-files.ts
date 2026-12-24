import * as gh from 'twilight-gh';
import { database } from './dirsql.js';

// A running tests run's progress on its head commit, from the copy; undefined while the copy holds no progress check.
// Only the loop calls it (#1474).
export const storedProgress = async (cwd: string, sha: string): Promise<gh.TestsProgress | undefined> => {
  const db = database(cwd);
  await db.ready;
  const rows = await db.query('SELECT name, title, summary FROM check_runs WHERE sha = ? ORDER BY id', [sha]);
  return gh.progressOf(
    rows.map(row => ({ name: String(row.name ?? ''), output: { title: row.title as string | null, summary: row.summary as string | null } })),
  );
};
