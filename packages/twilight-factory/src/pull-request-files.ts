import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as gh from 'twilight-gh';
import { database, SETTINGS_DIR } from './dirsql.js';

// The sync's copy of GitHub's pull requests (#2694, #3396).
export const PULL_REQUESTS_DIR = path.join(SETTINGS_DIR, 'pull-requests');

// A pull request's diff from tf's copy of the pull requests, each file's header and patch as `git diff` prints them
// (#3402). Empty until the copy holds it.
export const storedDiff = async (cwd: string, pullRequest: number) => {
  const db = database(cwd);
  await db.ready;
  const files = await db.query('SELECT path, additions, deletions, patch FROM pull_request_files WHERE pull_request = ? ORDER BY path', [pullRequest]);
  return {
    diff: files.flatMap(({ path: name, patch }) =>
      [`diff --git a/${String(name)} b/${String(name)}`].concat((typeof patch === 'string' ? patch : 'Binary or too large to show').split('\n')),
    ),
    additions: files.reduce((sum, { additions }) => sum + Number(additions ?? 0), 0),
    deletions: files.reduce((sum, { deletions }) => sum + Number(deletions ?? 0), 0),
  };
};

export interface StoredOpenPull {
  number: number;
  nodeId: string;
  draft: boolean;
  head: string;
  base: string;
  headSha: string;
  url: string;
  autoMerge: boolean;
  labels: string[];
  closes: number[];
}

// A pull request tf just opened, in the copy before the sync reads it, so the next tick knows of it. The sync writes the
// same file over it. Renamed into place, so dirsql never reads half a file.
export const writeOpenedPull = (
  cwd: string,
  pull: Pick<StoredOpenPull, 'number' | 'nodeId' | 'url' | 'head' | 'base' | 'headSha'> & { title: string; body: string },
) => {
  const file = path.join(cwd, PULL_REQUESTS_DIR, `${pull.number}.json`);
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}`;
  const now = new Date().toISOString();
  const opened = { ...pull, state: 'open', draft: false, autoMerge: false, labels: [], mergeable: 'unknown', createdAt: now, updatedAt: now };
  writeFileSync(temp, `${JSON.stringify({ ...opened, fixes: [], comments: [], files: [] }, null, 2)}\n`);
  renameSync(temp, file);
};

// The open pull requests from the sync's copy, newest first, with the issues each closes (#3386).
export const storedOpenPulls = async (cwd: string): Promise<StoredOpenPull[]> => {
  const db = database(cwd);
  await db.ready;
  const [rows, fixes] = await Promise.all([
    db.query("SELECT number, node_id, draft, head, base, head_sha, url, auto_merge, labels FROM pull_requests WHERE state = 'open' ORDER BY number DESC"),
    db.query(
      "SELECT fixes.pull_request, fixes.issue FROM pull_request_fixes AS fixes JOIN pull_requests ON pull_requests.number = fixes.pull_request WHERE pull_requests.state = 'open' ORDER BY fixes.issue",
    ),
  ]);
  const closes = new Map<number, number[]>();
  for (const { pull_request: number, issue } of fixes) {
    closes.set(Number(number), [...(closes.get(Number(number)) ?? []), Number(issue)]);
  }
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return rows.map(row => ({
    number: Number(row.number),
    nodeId: text(row.node_id),
    draft: Number(row.draft) === 1,
    head: text(row.head),
    base: text(row.base),
    headSha: text(row.head_sha),
    url: text(row.url),
    autoMerge: Number(row.auto_merge) === 1,
    labels: typeof row.labels === 'string' ? (JSON.parse(row.labels) as string[]) : [],
    closes: closes.get(Number(row.number)) ?? [],
  }));
};

// A pull request's body from the sync's copy; empty until the copy holds it.
export const storedPullBody = async (cwd: string, pullRequest: number): Promise<string> => {
  const db = database(cwd);
  await db.ready;
  const [row] = await db.query('SELECT body FROM pull_requests WHERE number = ?', [pullRequest]);
  return typeof row?.body === 'string' ? row.body : '';
};

// The pull requests on a branch of this repository, any state, newest first.
export const storedBranchPulls = async (cwd: string, branch: string): Promise<{ number: number; closed: boolean }[]> => {
  const db = database(cwd);
  await db.ready;
  const rows = await db.query('SELECT number, state FROM pull_requests WHERE head = ? ORDER BY number DESC', [branch]);
  return rows.map(row => ({ number: Number(row.number), closed: row.state !== 'open' }));
};

// A pull request's comments not from a bot, from the sync's copy of GitHub.
export const storedComments = async (cwd: string, number: number): Promise<{ id: number; body: string; createdAt: string }[]> => {
  const db = database(cwd);
  await db.ready;
  const rows = (await db.query('SELECT id, body, created_at FROM pull_request_comments WHERE pull_request = ? AND bot = 0', [number])) as {
    id: number;
    body: string;
    created_at: string;
  }[];
  return rows.map(({ id, body, created_at: createdAt }) => ({ id, body, createdAt }));
};

// A pull request's agent thread from the sync's copy: where it is, and its comments not from a bot, oldest first.
export const storedPullThread = async (cwd: string, number: number) => {
  const db = database(cwd);
  await db.ready;
  const [row] = await db.query('SELECT url, head, base FROM pull_requests WHERE number = ?', [number]);
  if (!row) {
    throw Object.assign(new Error(`no pull request #${number}`), { status: 404 });
  }
  const comments = (await storedComments(cwd, number)).toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return {
    number,
    url: String(row.url),
    head: String(row.head),
    base: String(row.base),
    comments: comments.map(({ body, createdAt }) => ({ body, createdAt })),
  };
};

export interface QueuePull {
  openedAt: string;
  closedAt: string | null;
  mergedAt: string | null;
}

interface StoredSpan extends QueuePull {
  head: string | null;
}

// The pull requests open at any time since `since`, for the analytics tab's queue chart (#3245), from the sync's copy.
// tf's own train, split and fork branches are no part of the queue.
export const storedQueue = async (cwd: string, since: string): Promise<QueuePull[]> => {
  const db = database(cwd);
  await db.ready;
  const rows = (await db.query(
    'SELECT head, created_at AS openedAt, closed_at AS closedAt, merged_at AS mergedAt FROM pull_requests WHERE created_at IS NOT NULL AND (closed_at IS NULL OR closed_at >= ?)',
    [since],
  )) as unknown as StoredSpan[];
  return rows.filter(({ head }) => !gh.isTrainBranch(head ?? '')).map(({ openedAt, closedAt, mergedAt }) => ({ openedAt, closedAt, mergedAt }));
};
