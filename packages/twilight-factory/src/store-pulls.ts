import type * as gh from 'twilight-gh';
import { after, type Family, type Fire, type Row, text } from './store-rows.js';

interface Pull {
  row: Row;
  conflicted: boolean;
}
type Pulls = Map<number, Pull>;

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

const moved = (fire: Fire, was: Pull, { row, conflicted }: Pull) => {
  if (was.row.state === 'open' && row.state !== 'open') {
    closed(fire, row);
  } else if (EDITS.some(key => was.row[key] !== row[key])) {
    fire('pull_request.edited', `${row.number}:${text(row.head_sha)}`, toPullRequest(row));
  }
  if (conflicted && !was.conflicted) {
    fire('pull_request.conflicted', `${row.number}:${text(row.head_sha)}`, { ...toPullRequest(row), headSha: text(row.head_sha) });
  }
};

// Pull requests, and which conflict with their base. A new listener first hears each open one as opened.
export const pullFamily: Family<Pulls> = {
  tables: ['pull_requests', 'merge_states'],
  read: async query => {
    const [rows, states] = await Promise.all([
      query('SELECT number, node_id, title, body, url, draft, author, head, base, head_sha, state, merged_at, closed_at, labels FROM pull_requests'),
      query("SELECT number FROM merge_states WHERE mergeable = 'CONFLICTING'"),
    ]);
    const conflicting = new Set(states.map(state => Number(state.number)));
    return new Map(rows.map(row => [Number(row.number), { row, conflicted: conflicting.has(Number(row.number)) }] as const));
  },
  changes: (before, now, fire, started) => {
    for (const [number, pull] of now) {
      const was = before.get(number);
      if (was) {
        moved(fire, was, pull);
      } else if (pull.row.state === 'open') {
        fire('pull_request.opened', `${number}`, toPullRequest(pull.row));
      } else if (after(pull.row.closed_at || pull.row.merged_at, started)) {
        closed(fire, pull.row);
      }
    }
  },
  replay: (all, type, fire) => {
    if (type !== 'pull_request' && type !== 'pull_request.opened') {
      return;
    }
    for (const { row } of all.values()) {
      if (row.state === 'open') {
        fire('pull_request.opened', `${row.number}`, toPullRequest(row));
      }
    }
  },
};
