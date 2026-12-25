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

// The open epics, each with how many sub-issues it has.
const epicsOf = (all: Issues) => {
  const epics = new Map<number, { total: number; open: number }>();
  for (const { parent, state } of all.values()) {
    if (parent !== null && all.get(parent)?.state === 'open') {
      const { total, open } = epics.get(parent) ?? { total: 0, open: 0 };
      epics.set(parent, { total: total + 1, open: open + (state === 'open' ? 1 : 0) });
    }
  }
  return epics;
};

const counted = (fire: Fire, parent: number, subIssues: { total: number; open: number }) =>
  fire('sub_issues.counted', `${parent}:${subIssues.open}/${subIssues.total}`, { parent, subIssues });

// An epic that reopens counts as new: tf may not have heard of its sub-issues while it was closed.
const epicsMoved = (fire: Fire, before: Issues, now: Issues) => {
  const [had, has] = [epicsOf(before), epicsOf(now)];
  const parents = new Set([...had.keys(), ...has.keys()]);
  for (const parent of parents) {
    const [was, is] = [had.get(parent), has.get(parent) ?? { total: 0, open: 0 }];
    if (now.get(parent)?.state === 'open' && (was?.total !== is.total || was.open !== is.open)) {
      counted(fire, parent, is);
    }
  }
};

const opened = (fire: Fire, issue: Issue, started: number) => {
  const recent = after(issue.created, started) || issue.agent;
  if (issue.state === 'open' || recent) {
    fire('issues.opened', `${issue.number}`, issue);
  }
  if (issue.state === 'closed' && recent) {
    fire('issues.closed', `${issue.number}:closed`, issue);
  }
};

const stateMoved = (fire: Fire, was: Issue, issue: Issue) => {
  if (was.state !== issue.state) {
    fire(issue.state === 'closed' ? 'issues.closed' : 'issues.reopened', `${issue.number}:${issue.state}`, issue);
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

const edited = (was: Issue, issue: Issue) => was.title !== issue.title || was.body !== issue.body || was.blockedBy !== issue.blockedBy;

// Issues and their sub-issues. A new listener first hears each open issue as opened, and each open epic's sub-issues.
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
    // First, so an epic is known as one by the time its own change is heard.
    epicsMoved(fire, before, now);
    for (const [number, issue] of now) {
      const was = before.get(number);
      if (!was) {
        opened(fire, issue, started);
        continue;
      }
      stateMoved(fire, was, issue);
      labelsMoved(fire, was, issue);
      if (edited(was, issue)) {
        fire('issues.edited', `${number}:edited`, issue);
      }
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
    }
    if (type.startsWith('sub_issues')) {
      for (const [parent, subIssues] of epicsOf(all)) {
        counted(fire, parent, subIssues);
      }
    }
  },
};

// Comments on issues and pull requests. Only those new since the watch began fire.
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
