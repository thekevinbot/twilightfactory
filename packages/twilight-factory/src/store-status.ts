import * as gh from 'twilight-gh';
import { database } from './dirsql.js';

// `tf status`'s issues, pull requests and runs on main, from the sync's copy of GitHub (#3273, #1474).

const CLOSED_SHOWN = 5;
const RUNS_SHOWN = 10;

type Row = Record<string, unknown>;

const str = (value: unknown) => (typeof value === 'string' ? value : '');
const names = (labels: unknown): string[] => {
  try {
    const parsed: unknown = JSON.parse(str(labels) || '[]');
    return Array.isArray(parsed) ? parsed.filter((name): name is string => typeof name === 'string') : [];
  } catch {
    return [];
  }
};

const pullState = (state: string): gh.PullRequestSummary['state'] => (state === 'merged' || state === 'closed' ? state : 'open');

export const storeStatus = async (cwd: string) => {
  const db = database(cwd);
  await db.ready;
  const [issues, open, closed, branch, runs] = await Promise.all([
    db.query("SELECT number, title, url, labels FROM issues WHERE state = 'open' ORDER BY number DESC"),
    db.query("SELECT number, title, url, draft, author, head, state FROM pull_requests WHERE state = 'open' ORDER BY number DESC"),
    db.query(
      `SELECT number, title, url, draft, author, head, state FROM pull_requests WHERE state != 'open' ORDER BY updated_at DESC, number DESC LIMIT ${CLOSED_SHOWN}`,
    ),
    db.query('SELECT branch FROM main'),
    db.query('SELECT id, branch, status, conclusion, created, started, ended, sha, title, url FROM runs WHERE workflow = ? ORDER BY created DESC, id DESC', [
      gh.WORKFLOW,
    ]),
  ]);
  const on = str(branch[0]?.branch) || 'main';
  const timedOut = async (id: number) =>
    Number((await db.query("SELECT count(*) AS n FROM run_annotations WHERE run = ? AND message LIKE ? || '%'", [id, gh.TIMEOUT_ANNOTATION]))[0]?.n) > 0;
  const toRun = async (row: Row): Promise<gh.Run> => {
    const run: gh.Run = {
      id: Number(row.id),
      status: str(row.status),
      conclusion: str(row.conclusion),
      createdAt: str(row.created),
      headSha: str(row.sha),
      displayTitle: str(row.title),
      url: str(row.url),
      ...(row.started ? { startedAt: str(row.started) } : {}),
      ...(row.ended ? { updatedAt: str(row.ended) } : {}),
    };
    return run.status === 'completed' && run.conclusion === 'cancelled' && (await timedOut(run.id)) ? { ...run, conclusion: 'timed_out' } : run;
  };
  const toPull = (row: Row): gh.PullRequestSummary => ({
    number: Number(row.number),
    title: str(row.title),
    url: str(row.url),
    draft: Number(row.draft) === 1,
    author: str(row.author),
    head: str(row.head),
    state: pullState(str(row.state)),
  });
  return {
    issues: issues.map((row): gh.IssueSummary => ({ number: Number(row.number), title: str(row.title), url: str(row.url), labels: names(row.labels) })),
    pullRequests: [...open, ...closed].map(toPull),
    runs: await Promise.all(
      runs
        .filter(row => str(row.branch) === on)
        .slice(0, RUNS_SHOWN)
        .map(toRun),
    ),
  };
};
