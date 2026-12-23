import { database } from './dirsql.js';
import type { BugIssue } from './throughput.js';

// The sync's copy of GitHub's issues (#2659, #3396).

// When each issue in the copy opened, by number, for tf throughput's issue-to-merge times (#3210).
export const issueOpenings = async (cwd: string): Promise<Record<string, string>> => {
  const db = database(cwd);
  await db.ready;
  return Object.fromEntries(
    (await db.query('SELECT number, created_at FROM issues WHERE created_at IS NOT NULL')).map(row => [String(row.number), String(row.created_at)]),
  );
};

// The copy's issues labeled `bug` or `red`, for `tf throughput` (#3211). One with both counts as red.
export const bugIssues = async (cwd: string): Promise<BugIssue[]> => {
  const db = database(cwd);
  await db.ready;
  const labeled = (label: string) => `EXISTS (SELECT 1 FROM json_each(labels) WHERE value = '${label}')`;
  const rows = await db.query(`SELECT number, created_at, ${labeled('red')} AS red FROM issues WHERE ${labeled('bug')} OR ${labeled('red')}`);
  return rows.map(row => ({
    number: Number(row.number),
    kind: row.red ? 'red' : 'bug',
    createdAt: typeof row.created_at === 'string' ? row.created_at : null,
  }));
};

// The open red issues, each with the commit its body says main failed at.
export const storedRedCommits = async (cwd: string): Promise<{ number: number; sha: string | undefined }[]> => {
  const db = database(cwd);
  await db.ready;
  const rows = await db.query(
    "SELECT number, body FROM issues WHERE state = 'open' AND EXISTS (SELECT 1 FROM json_each(labels) WHERE value = 'red') ORDER BY number",
  );
  return rows.map(row => ({ number: Number(row.number), sha: / on main failed at (?<sha>[0-9a-f]{40})/.exec(String(row.body ?? ''))?.groups?.sha }));
};

// The open issues' titles, so a scheduled agent's report never files a duplicate (#1120).
export const storedOpenTitles = async (cwd: string): Promise<Set<string>> => {
  const db = database(cwd);
  await db.ready;
  return new Set((await db.query("SELECT title FROM issues WHERE state = 'open'")).map(row => String(row.title).trim()));
};
