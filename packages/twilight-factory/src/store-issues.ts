import type * as gh from 'twilight-gh';
import { after, type Family, type Fire, labelsOf, numbers, type Row, text } from './store-rows.js';

// `agent`: an issue agent's worktree is still there, so even a long-closed issue needs its machine to clean it up (#1497).
type Issue = gh.Issue & { parent: number | null; created: string; agent: boolean };
type Issues = Map<number, Issue>;

const toIssue = (row: Row, agents: Set<string>): Issue => ({
  number: Number(row.number),
  title: text(row.title),
  body: text(row.body),
  state: row.state === 'closed' ? 'closed' : 'open',
  labels: labelsOf(row.labels),
  author: text(row.author),
  url: text(row.url),
  blockedBy: Number(row.blocked_by ?? 0),
  blockers: numbers(row.blockers),
  ...(row.state_reason ? { stateReason: text(row.state_reason) } : {}),
  parent: row.parent === null || row.parent === undefined ? null : Number(row.parent),
  created: text(row.created_at),
  agent: agents.has(`issue-${row.number}`),
});

const counts = (all: Issues, parent: number) => {
  let total = 0;
  let open = 0;
  for (const issue of all.values()) {
    if (issue.parent === parent) {
      total += 1;
      open += issue.state === 'open' ? 1 : 0;
    }
  }
  return { total, open };
};

const subIssue = (fire: Fire, all: Issues, type: string, parent: number, sub: number) =>
  fire(type, `${parent}:${sub}:${type}`, { parent, sub, subIssues: counts(all, parent) });

const opened = (fire: Fire, all: Issues, issue: Issue, started: number) => {
  const recent = after(issue.created, started) || issue.agent;
  if (issue.state === 'open' || recent) {
    fire('issues.opened', `${issue.number}`, issue);
  }
  if (issue.state === 'closed' && recent) {
    fire('issues.closed', `${issue.number}:closed`, issue);
  }
  if (issue.parent !== null) {
    subIssue(fire, all, 'sub_issues.sub_issue_added', issue.parent, issue.number);
  }
};

const stateMoved = (fire: Fire, all: Issues, was: Issue, issue: Issue) => {
  if (was.state === issue.state) {
    return;
  }
  const closed = issue.state === 'closed';
  fire(closed ? 'issues.closed' : 'issues.reopened', `${issue.number}:${issue.state}`, issue);
  if (issue.parent !== null) {
    subIssue(fire, all, closed ? 'sub_issues.sub_issue_closed' : 'sub_issues.sub_issue_reopened', issue.parent, issue.number);
  }
};

const labelsMoved = (fire: Fire, was: Issue, issue: Issue) => {
  for (const label of issue.labels) {
    if (!was.labels.includes(label)) {
      fire('issues.labeled', `${issue.number}:+${label}`, { ...issue, label });
    }
  }
  for (const label of was.labels) {
    if (!issue.labels.includes(label)) {
      fire('issues.unlabeled', `${issue.number}:-${label}`, { ...issue, label });
    }
  }
};

const parentMoved = (fire: Fire, all: Issues, was: Issue, issue: Issue) => {
  if (was.parent === issue.parent) {
    return;
  }
  if (was.parent !== null) {
    subIssue(fire, all, 'sub_issues.sub_issue_removed', was.parent, issue.number);
  }
  if (issue.parent !== null) {
    subIssue(fire, all, 'sub_issues.sub_issue_added', issue.parent, issue.number);
  }
};

const edited = (was: Issue, issue: Issue) => was.title !== issue.title || was.body !== issue.body || was.blockedBy !== issue.blockedBy;

// Issues and their sub-issues. GH's first poll fired each open issue as opened, and each open epic's sub-issues.
export const issueFamily: Family<Issues> = {
  tables: ['issues'],
  read: async query => {
    const agents = new Set((await query("SELECT worktree FROM agents WHERE kind = 'agent'")).map(row => text(row.worktree)));
    return new Map(
      (await query('SELECT number, title, body, state, labels, author, url, blocked_by, blockers, state_reason, parent, created_at FROM issues')).map(row => {
        const issue = toIssue(row, agents);
        return [issue.number, issue] as const;
      }),
    );
  },
  changes: (before, now, fire, started) => {
    for (const [number, issue] of now) {
      const was = before.get(number);
      if (!was) {
        opened(fire, now, issue, started);
        continue;
      }
      stateMoved(fire, now, was, issue);
      labelsMoved(fire, was, issue);
      if (edited(was, issue)) {
        fire('issues.edited', `${number}:edited`, issue);
      }
      parentMoved(fire, now, was, issue);
    }
  },
  replay: (all, type, fire) => {
    for (const issue of all.values()) {
      if (type.startsWith('issues') && (issue.state === 'open' || issue.agent)) {
        fire('issues.opened', `${issue.number}`, issue);
      }
      if (type.startsWith('issues') && issue.state === 'closed' && issue.agent) {
        fire('issues.closed', `${issue.number}:closed`, issue);
      }
      if (type.startsWith('sub_issues') && issue.parent !== null && all.get(issue.parent)?.state === 'open') {
        subIssue(fire, all, 'sub_issues.sub_issue_added', issue.parent, issue.number);
      }
    }
  },
};

// Comments on issues and pull requests. GH's first poll fired none, so only those new since the watch began fire.
export const commentFamily: Family<Map<string, Row>> = {
  tables: ['issue_comments', 'pull_request_comments'],
  read: async query => {
    const [onIssues, onPulls] = await Promise.all([
      query('SELECT id, issue, author, body, url, created_at, bot FROM issue_comments'),
      query("SELECT id, pull_request AS issue, author, body, url, created_at, bot FROM pull_request_comments WHERE kind = 'comment'"),
    ]);
    return new Map([...onIssues, ...onPulls].map(row => [`${row.issue}:${row.id}`, row] as const));
  },
  changes: (before, now, fire) => {
    for (const [key, row] of now) {
      if (before.has(key)) {
        continue;
      }
      fire('issue_comment.created', `${row.id}`, {
        issue: Number(row.issue),
        id: Number(row.id),
        body: text(row.body),
        author: text(row.author),
        url: text(row.url),
        createdAt: text(row.created_at),
        bot: Boolean(row.bot),
      } satisfies gh.IssueComment);
    }
  },
  replay: () => undefined,
};
