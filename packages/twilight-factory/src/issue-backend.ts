import * as gh from 'twilight-gh';
import { database } from './dirsql.js';
import { Missing } from './missing.js';
import { storedDiff } from './pull-request-files.js';
import type { SignedIn } from './state.js';
import { afterFirstSync, storeSynced } from './store-events.js';

export type IssueState = 'open' | 'closed';

export interface ListedIssue {
  number: number;
  title: string;
  state: IssueState;
  author: string;
  labels: string[];
  url: string;
}

export interface IssueQuery {
  state?: IssueState | 'all';
  search?: string;
}

export interface NewIssue {
  title: string;
  body: string;
  labels: string[];
}

// What `tf issue` asks of an issue tracker. Nothing here names GitHub, so another tracker can answer it (#2662).
export interface IssueBackend {
  show: (number: number) => Promise<object>;
  list: (query: IssueQuery) => Promise<ListedIssue[]>;
  create: (issue: NewIssue) => Promise<{ number: number; url: string }>;
}

const labelsOf = (json: unknown): string[] => {
  try {
    const labels = JSON.parse(String(json));
    return Array.isArray(labels) ? labels.map(String) : [];
  } catch {
    return [];
  }
};

// From tf's local copy of the issues, which gh keeps current; tf reads none from GitHub (#3273).
const storedIssues = async (cwd: string, { state = 'open', search }: IssueQuery): Promise<ListedIssue[]> => {
  await afterFirstSync(cwd);
  const db = database(cwd);
  const text = search?.toLowerCase();
  const rows = await db.query(
    `SELECT number, title, body, state, labels, author, url FROM issues${state === 'all' ? '' : ' WHERE state = ?'} ORDER BY number DESC`,
    state === 'all' ? [] : [state],
  );
  return rows
    .filter(row => !text || `${row.title ?? ''}\n${row.body ?? ''}`.toLowerCase().includes(text))
    .map(row => ({
      number: Number(row.number),
      title: String(row.title ?? ''),
      state: row.state === 'closed' ? 'closed' : 'open',
      author: String(row.author ?? ''),
      labels: labelsOf(row.labels),
      url: String(row.url ?? ''),
    }));
};

const text = (value: unknown) => String(value ?? '');

const commentsOf = (rows: Record<string, unknown>[]) => rows.map(row => ({ author: text(row.author), createdAt: text(row.created_at), body: text(row.body) }));

// The open pull request that closes the issue, or failing that one on its branch, as the issue view's PR tab draws it (#939, #1327).
const storedPullRequest = async (cwd: string, issue: number) => {
  const db = database(cwd);
  const [pr] = await db.query(
    `SELECT number, title, url, body FROM pull_requests WHERE state = 'open'
       AND (number IN (SELECT pull_request FROM pull_request_fixes WHERE issue = ?) OR head = ?)
     ORDER BY number IN (SELECT pull_request FROM pull_request_fixes WHERE issue = ?) DESC, number LIMIT 1`,
    [issue, `issue-${issue}`, issue],
  );
  if (!pr) {
    return;
  }
  const number = Number(pr.number);
  const comments = await db.query(
    `SELECT author, body, created_at FROM pull_request_comments WHERE pull_request = ? AND kind = 'comment' ORDER BY created_at`,
    [number],
  );
  return { number, title: text(pr.title), url: text(pr.url), body: text(pr.body), comments: commentsOf(comments), ...(await storedDiff(cwd, number)) };
};

// One issue with its body, its comments and the pull request its tabs draw, from tf's local copy (#1391, #3273).
const storedDetail = async (cwd: string, number: number): Promise<object> => {
  const db = database(cwd);
  // Asked before the query, or a read that ends between the two would hide the issue.
  const synced = await storeSynced(cwd);
  const [issue] = await db.query('SELECT number, title, url, state, state_reason, author, labels, body FROM issues WHERE number = ?', [number]);
  if (!(issue || synced)) {
    // The first read may still bring it; one already stored shows at once.
    await afterFirstSync(cwd);
    return storedDetail(cwd, number);
  }
  if (!issue) {
    throw new Missing(`no issue #${number}`);
  }
  const [comments, pullRequest] = await Promise.all([
    db.query('SELECT author, body, created_at FROM issue_comments WHERE issue = ? ORDER BY created_at', [number]),
    storedPullRequest(cwd, number),
  ]);
  return {
    number,
    title: text(issue.title),
    url: text(issue.url),
    state: issue.state === 'closed' ? 'closed' : 'open',
    ...(issue.state_reason ? { stateReason: text(issue.state_reason) } : {}),
    author: text(issue.author),
    labels: labelsOf(issue.labels),
    body: text(issue.body),
    comments: commentsOf(comments),
    pullRequest,
  };
};

const githubIssues = (connection: SignedIn, cwd: string): IssueBackend => ({
  show: number => storedDetail(cwd, number),
  list: query => storedIssues(cwd, query),
  create: async issue => {
    const { number, url } = await gh.createIssue(connection.github, connection.repo, issue);
    return { number, url };
  },
});

// GitHub is the only tracker today; a GitLab one would be picked here.
export const issueBackend = (connection: SignedIn, cwd: string): IssueBackend => githubIssues(connection, cwd);
