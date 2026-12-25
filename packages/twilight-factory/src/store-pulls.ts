import type * as gh from 'twilight-gh';
import { after, type Family, type Fire, type Row, text } from './store-rows.js';

type Pulls = Map<number, Row>;

const toPullRequest = (row: Row): gh.PullRequest => ({
  number: Number(row.number),
  nodeId: text(row.node_id),
  title: text(row.title),
  url: text(row.url),
  draft: Boolean(row.draft),
  author: text(row.author),
  head: text(row.head),
  base: text(row.base),
});

const EDITS = ['title', 'body', 'draft', 'base', 'labels', 'head_sha'];

const closed = (fire: Fire, row: Row) => fire('pull_request.closed', `${row.number}:closed`, { ...toPullRequest(row), merged: Boolean(row.merged_at) });

const moved = (fire: Fire, was: Row, row: Row) => {
  if (was.state === 'open' && row.state !== 'open') {
    closed(fire, row);
  } else if (EDITS.some(key => was[key] !== row[key])) {
    fire('pull_request.edited', `${row.number}:${text(row.head_sha)}`, toPullRequest(row));
  }
};

// Pull requests. A new listener first hears each open one as opened. Which conflict comes from the merge states instead
// (merge-states.ts).
export const pullFamily: Family<Pulls> = {
  tables: ['pull_requests'],
  read: async query => {
    const rows = await query(
      'SELECT number, node_id, title, body, url, draft, author, head, base, head_sha, state, merged_at, closed_at, labels FROM pull_requests',
    );
    return new Map(rows.map(row => [Number(row.number), row] as const));
  },
  changes: (before, now, fire, started) => {
    for (const [number, row] of now) {
      const was = before.get(number);
      if (was) {
        moved(fire, was, row);
      } else if (row.state === 'open') {
        fire('pull_request.opened', `${number}`, toPullRequest(row));
      } else if (after(row.closed_at || row.merged_at, started)) {
        closed(fire, row);
      }
    }
  },
  replay: (all, type, fire) => {
    if (type !== 'pull_request' && type !== 'pull_request.opened') {
      return;
    }
    for (const row of all.values()) {
      if (row.state === 'open') {
        fire('pull_request.opened', `${row.number}`, toPullRequest(row));
      }
    }
  },
};
