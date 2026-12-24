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

const toRun = (row: StoredRun): gh.Run => ({
  id: row.id,
  status: row.status ?? '',
  conclusion: row.conclusion ?? '',
  createdAt: row.created ?? '',
  headSha: row.sha,
  displayTitle: row.title ?? '',
  url: row.url ?? '',
  ...(row.started ? { startedAt: row.started } : {}),
  ...(row.updated ? { updatedAt: row.updated } : {}),
});

// The newest run of `workflow` on one commit from the copy, or null: the train tick's read of its heads (#3387).
export const storedHeadRun = async (cwd: string, sha: string, workflow: string): Promise<gh.Run | null> => {
  const db = database(cwd);
  await db.ready;
  const [row] = (await db.query(
    'SELECT id, status, conclusion, created, started, ended AS updated, sha, title, url FROM runs WHERE workflow = ? AND sha = ? ORDER BY id DESC LIMIT 1',
    [workflow, sha],
  )) as unknown as StoredRun[];
  return row ? toRun(row) : null;
};

// The branches under `prefix` with a finished run of `workflow` and none still going.
export const storedEndedBranches = async (cwd: string, workflow: string, prefix: string): Promise<string[]> => {
  const db = database(cwd);
  await db.ready;
  const rows = await db.query("SELECT branch FROM runs WHERE workflow = ? AND branch LIKE ? GROUP BY branch HAVING MIN(status = 'completed') = 1", [
    workflow,
    `${prefix}%`,
  ]);
  return rows.map(({ branch }) => String(branch));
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

// The tests runs on main that passed or failed, oldest first by when they finished: each one created since `day`, and
// the newest one before it, so main's state at the start is known (#3218).
export const storedMainVerdicts = async (cwd: string, day: string): Promise<gh.Run[]> => {
  const db = database(cwd);
  await db.ready;
  const verdicts =
    "SELECT id, status, conclusion, created, started, ended AS updated, sha, title, url FROM runs WHERE workflow = 'tests.yml' AND branch = 'main' AND status = 'completed' AND conclusion IN ('success', 'failure', 'timed_out')";
  const [since, before] = (await Promise.all([
    db.query(`${verdicts} AND created >= ?`, [day]),
    db.query(`${verdicts} AND created < ? ORDER BY created DESC LIMIT 1`, [day]),
  ])) as unknown as [StoredRun[], StoredRun[]];
  const finished = (run: gh.Run) => Date.parse(run.updatedAt ?? run.createdAt);
  return [...before, ...since].map(toRun).sort((a, b) => finished(a) - finished(b));
};
