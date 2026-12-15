import { type Row, type Table, readJson, text } from './table.js';

export const PULL_REQUESTS: Table[] = [
  // A copy of every pull request in the repository, .twilightfactory/pull-requests/<number>.json (#2694). The review
  // site's pr card reads it, for its title, body and url (#3276), its system tab, for the open ones (#3390), the pull
  // request tick, for which ones closed (#3388), and the pull-request and train machines are to read the open ones (#3386), and the issue view
  // reads it for a diff (#3402).
  // `head` and `head_sha` join with runs by branch and commit; `state` is open, closed or merged. `mergeable` is
  // mergeable, conflicting or unknown, as GitHub last computed it when the copy was read. `node_id` is GraphQL's id;
  // `draft` and `auto_merge` are 1 or 0; `labels` is a JSON array of names (#3403).
  {
    name: 'pull_requests',
    ddl: 'CREATE TABLE pull_requests (number INTEGER PRIMARY KEY, title TEXT, body TEXT, url TEXT, author TEXT, head TEXT, base TEXT, head_sha TEXT, state TEXT, draft INTEGER, mergeable TEXT, created_at TEXT, updated_at TEXT, merged_at TEXT, merge_commit TEXT, node_id TEXT, auto_merge INTEGER, labels TEXT, owner TEXT, auto_merge_at TEXT, closed_at TEXT)',
    glob: '.twilightfactory/pull-requests/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const pr = readJson(file);
      if (pr === undefined) {
        return rows;
      }
      if (!Number.isInteger(pr?.number)) {
        return rows;
      }
      rows.push({
        number: pr.number,
        title: text(pr.title),
        body: text(pr.body),
        url: text(pr.url),
        author: text(pr.author),
        head: text(pr.head),
        base: text(pr.base),
        head_sha: text(pr.headSha),
        state: text(pr.state),
        draft: pr.draft === true ? 1 : 0,
        mergeable: text(pr.mergeable),
        created_at: text(pr.createdAt),
        updated_at: text(pr.updatedAt),
        merged_at: text(pr.mergedAt),
        merge_commit: text(pr.mergeCommit),
        node_id: text(pr.nodeId),
        auto_merge: pr.autoMerge === true ? 1 : 0,
        labels: JSON.stringify(Array.isArray(pr.labels) ? pr.labels : []),
        owner: text(pr.owner),
        auto_merge_at: text(pr.autoMergeAt),
        closed_at: text(pr.closedAt),
      });
      return rows;
    },
  },
  // The issues each of those pull requests closes when it merges, by GitHub's closing references: one row per pair.
  {
    name: 'pull_request_fixes',
    ddl: 'CREATE TABLE pull_request_fixes (pull_request INTEGER, issue INTEGER, PRIMARY KEY (pull_request, issue))',
    glob: '.twilightfactory/pull-requests/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const pr = readJson(file);
      if (pr === undefined) {
        return rows;
      }
      if (!(Number.isInteger(pr?.number) && Array.isArray(pr.fixes))) {
        return rows;
      }
      const fixes = new Set(pr.fixes.filter(Number.isInteger));
      for (const issue of fixes) {
        rows.push({ pull_request: pr.number, issue });
      }
      return rows;
    },
  },
  // Their comments, one row each. `kind` is comment for the conversation, review for a review comment, which has a `path`.
  {
    name: 'pull_request_comments',
    ddl: 'CREATE TABLE pull_request_comments (id INTEGER, kind TEXT, pull_request INTEGER, author TEXT, body TEXT, url TEXT, created_at TEXT, path TEXT, bot INTEGER, PRIMARY KEY (kind, id))',
    glob: '.twilightfactory/pull-requests/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const pr = readJson(file);
      if (pr === undefined) {
        return rows;
      }
      if (!(Number.isInteger(pr?.number) && Array.isArray(pr.comments))) {
        return rows;
      }
      for (const comment of pr.comments) {
        if (!Number.isInteger(comment?.id)) {
          continue;
        }
        rows.push({
          id: comment.id,
          kind: comment.kind === 'review' ? 'review' : 'comment',
          pull_request: pr.number,
          author: text(comment.author),
          body: text(comment.body),
          url: text(comment.url),
          created_at: text(comment.createdAt),
          path: text(comment.path),
          bot: comment.bot === true ? 1 : 0,
        });
      }
      return rows;
    },
  },
  // Each open pull request's changed files, one row each, for the issue view's Diff tab (#3402). `patch` is null for a
  // binary or very large file, which GitHub gives no patch for. A closed pull request keeps none.
  {
    name: 'pull_request_files',
    ddl: 'CREATE TABLE pull_request_files (pull_request INTEGER, path TEXT, additions INTEGER, deletions INTEGER, patch TEXT, PRIMARY KEY (pull_request, path))',
    glob: '.twilightfactory/pull-requests/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const pr = readJson(file);
      if (pr === undefined) {
        return rows;
      }
      if (!(Number.isInteger(pr?.number) && Array.isArray(pr.files))) {
        return rows;
      }
      for (const changed of pr.files) {
        if (typeof changed?.path !== 'string') {
          continue;
        }
        const count = (value: unknown) => (Number.isInteger(value) ? value : 0);
        rows.push({
          pull_request: pr.number,
          path: changed.path,
          additions: count(changed.additions),
          deletions: count(changed.deletions),
          patch: typeof changed.patch === 'string' ? changed.patch : null,
        });
      }
      return rows;
    },
  },
];
