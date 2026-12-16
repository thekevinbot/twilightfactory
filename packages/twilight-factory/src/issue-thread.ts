import * as gh from 'twilight-gh';
import { database } from './dirsql.js';
import { labelsOf, text } from './store-rows.js';

type Thread = { body: string; createdAt: string }[];

const oldestFirst = (rows: Record<string, unknown>[]): Thread =>
  rows.map(row => ({ body: text(row.body), createdAt: text(row.created_at) })).toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

// An issue's comments in the sync's copy, oldest first.
export const storedIssueComments = async (cwd: string, issue: number): Promise<Thread> =>
  oldestFirst(await database(cwd).query('SELECT body, created_at FROM issue_comments WHERE issue = ?', [issue]));

// An issue's agent thread from the sync's copy: the issue, its comments, and the pull requests for it closed unmerged.
export const storedIssueThread = async (cwd: string, issue: number): Promise<gh.IssueThread> => {
  const db = database(cwd);
  await db.ready;
  const [[row], comments, closed] = await Promise.all([
    db.query('SELECT title, body, labels FROM issues WHERE number = ?', [issue]),
    db.query('SELECT body, created_at FROM issue_comments WHERE issue = ?', [issue]),
    db.query(
      "SELECT number, url FROM pull_requests JOIN pull_request_fixes ON pull_request = number WHERE issue = ? AND state != 'open' AND (merged_at IS NULL OR merged_at = '') ORDER BY number DESC",
      [issue],
    ),
  ]);
  if (!row) {
    throw Object.assign(new Error(`no issue #${issue}`), { status: 404 });
  }
  const rejected = await Promise.all(
    closed.map(async pr => ({
      url: text(pr.url),
      comments: oldestFirst(await db.query("SELECT body, created_at FROM pull_request_comments WHERE pull_request = ? AND kind = 'comment'", [pr.number])),
    })),
  );
  return { title: text(row.title), body: text(row.body), comments: oldestFirst(comments), red: labelsOf(row.labels).includes(gh.RED_LABEL), rejected };
};
