import { type Row, type Table, readJson, text } from './table.js';

export const ISSUES: Table[] = [
  // A copy of every issue in the repository, open and closed, .twilightfactory/issues/<number>.json (#2659). tf fills it
  // from GitHub's issue and comment lists, then from what is newer than its newest item and from gh's events (#2693).
  // No machine reads it; the pane reads each epic's sub-issues by `parent` (#3399). `labels` is a JSON array. A file with
  // no title holds only comments and gives no row. `parent` is the epic it sits under, `blocked_by` how many open issues
  // block it and `state_reason` why it closed (#3404).
  {
    name: 'issues',
    ddl: 'CREATE TABLE issues (number INTEGER PRIMARY KEY, title TEXT, body TEXT, state TEXT, labels TEXT, author TEXT, url TEXT, created_at TEXT, closed_at TEXT, parent INTEGER, blocked_by INTEGER, state_reason TEXT, id INTEGER, blockers TEXT)',
    glob: '.twilightfactory/issues/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const issue = readJson(file);
      if (issue === undefined) {
        return rows;
      }
      if (!Number.isInteger(issue?.number) || typeof issue.title !== 'string') {
        return rows;
      }
      rows.push({
        number: issue.number,
        title: issue.title,
        body: text(issue.body),
        state: text(issue.state),
        labels: JSON.stringify(Array.isArray(issue.labels) ? issue.labels : []),
        author: text(issue.author),
        url: text(issue.url),
        created_at: text(issue.createdAt),
        closed_at: text(issue.closedAt),
        parent: Number.isInteger(issue.parent) ? issue.parent : null,
        blocked_by: Number.isInteger(issue.blockedBy) ? issue.blockedBy : null,
        state_reason: text(issue.stateReason),
        id: Number.isInteger(issue.id) ? issue.id : null,
        blockers: JSON.stringify(Array.isArray(issue.blockers) ? issue.blockers : []),
      });
      return rows;
    },
  },
  // The comments in each of those files, one row each. `bot` is 1 for a GitHub App or other bot account.
  {
    name: 'issue_comments',
    ddl: 'CREATE TABLE issue_comments (id INTEGER PRIMARY KEY, issue INTEGER, author TEXT, body TEXT, url TEXT, created_at TEXT, bot INTEGER)',
    glob: '.twilightfactory/issues/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const issue = readJson(file);
      if (issue === undefined) {
        return rows;
      }
      if (!(Number.isInteger(issue?.number) && Array.isArray(issue.comments))) {
        return rows;
      }
      for (const comment of issue.comments) {
        if (!Number.isInteger(comment?.id)) {
          continue;
        }
        rows.push({
          id: comment.id,
          issue: issue.number,
          author: text(comment.author),
          body: text(comment.body),
          url: text(comment.url),
          created_at: text(comment.createdAt),
          bot: comment.bot === true ? 1 : 0,
        });
      }
      return rows;
    },
  },
];
