import path from 'node:path';
import type * as gh from 'twilight-gh';
import { database, SETTINGS_DIR } from './dirsql.js';

// Every Actions run in the repository, one file each for dirsql's runs tables, beside the issues and pull requests
// (#2688, #2707). Derived from GitHub, so ignored by git.
export const RUNS_DIR = path.join(SETTINGS_DIR, 'runs');

interface StoredRun {
  id: number;
  status: string | null;
  conclusion: string | null;
  created: string | null;
  started: string | null;
  updated: string | null;
  sha: string;
  title: string | null;
  url: string | null;
}

// The newest run of `workflow` on one commit from the copy, or null: the train tick's read of its heads (#3387).
export const storedHeadRun = async (cwd: string, sha: string, workflow: string): Promise<gh.Run | null> => {
  const db = database(cwd);
  await db.ready;
  const [row] = (await db.query(
    'SELECT id, status, conclusion, created, started, ended AS updated, sha, title, url FROM runs WHERE workflow = ? AND sha = ? ORDER BY id DESC LIMIT 1',
    [workflow, sha],
  )) as unknown as StoredRun[];
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    status: row.status ?? '',
    conclusion: row.conclusion ?? '',
    createdAt: row.created ?? '',
    headSha: row.sha,
    displayTitle: row.title ?? '',
    url: row.url ?? '',
    ...(row.started ? { startedAt: row.started } : {}),
    ...(row.updated ? { updatedAt: row.updated } : {}),
  };
};

// The commits of main's passed tests runs from the copy, newest first: a failed commit with a passed one after it no
// longer holds the trains (#3650).
export const storedMainPasses = async (cwd: string): Promise<string[]> => {
  const db = database(cwd);
  await db.ready;
  const rows = (await db.query(
    "SELECT DISTINCT sha FROM runs WHERE workflow = 'tests.yml' AND branch = 'main' AND status = 'completed' AND conclusion = 'success' ORDER BY id DESC LIMIT 20",
  )) as unknown as { sha: string }[];
  return rows.map(({ sha }) => sha);
};
