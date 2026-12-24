import { setTimeout as sleep } from 'node:timers/promises';
import type * as gh from 'twilight-gh';
import { database, onRowChange } from './dirsql.js';
import { commentFamily, issueFamily } from './store-issues.js';
import { pullFamily } from './store-pulls.js';
import { type Family, type Fire, type Query, text } from './store-rows.js';
import { runFamily } from './store-runs.js';

// GitHub's changes as events, read from the sync's copy (#3396): the sync is GitHub's one reader, so the loop
// learns of a change when dirsql sees its file. Each `on` fires the current state, then live changes.

type Handler = (event: { type: string; key: string; data: never; via: 'poll' }) => void;

const FAMILIES = [issueFamily, commentFamily, pullFamily, runFamily] as Family<unknown>[];
const COALESCE_MS = 10;

const familyOf = (type: string) => type.split('.')[0] ?? type;

export interface StoreEvents {
  on: gh.Events['on'];
  // Settles once the sync's first full read is in and every family's read of it has reached the handlers so far.
  replayed: () => Promise<void>;
  stop: () => Promise<void>;
}

export const storeEvents = (cwd: string): StoreEvents => {
  const db = database(cwd);
  const handlers = new Map<string, Set<Handler>>();
  const started = Date.now();
  const query: Query = async (sql, params = []) => {
    await db.ready;
    return (await db.query(sql, params)) as Record<string, unknown>[];
  };
  const toHandler =
    (handler: Handler): Fire =>
    (type, key, data) =>
      handler({ type, key, data: data as never, via: 'poll' });
  const fire: Fire = (type, key, data) => {
    for (const handler of [...(handlers.get(type) ?? []), ...(handlers.get(familyOf(type)) ?? [])]) {
      toHandler(handler)(type, key, data);
    }
  };

  const states = new Map<Family<unknown>, unknown>();
  const reread = async (family: Family<unknown>) => {
    const now = await family.read(query);
    const before = states.get(family);
    states.set(family, now);
    if (before !== undefined) {
      family.changes(before, now, fire, started);
    }
  };
  const waiting = new Map<Family<unknown>, NodeJS.Timeout>();
  let queue = Promise.resolve();
  const later = (step: () => Promise<void> | void) => {
    queue = queue.then(step).catch(() => undefined);
  };
  const schedule = (family: Family<unknown>) => {
    if (waiting.has(family)) {
      return;
    }
    const timer = setTimeout(() => {
      waiting.delete(family);
      later(() => reread(family));
    }, COALESCE_MS);
    waiting.set(family, timer);
  };
  const sync = firstSync(cwd);
  let stopRows: (() => void) | undefined;
  const begin = () => {
    if (stopRows) {
      return;
    }
    stopRows = onRowChange(db, ({ table }) => {
      for (const family of FAMILIES) {
        if (family.tables.includes(table ?? '')) {
          schedule(family);
        }
      }
    });
    for (const family of FAMILIES) {
      later(() => reread(family));
    }
  };

  return {
    on: ((type: string, handler: Handler) => {
      begin();
      const own = handlers.get(type) ?? new Set<Handler>();
      handlers.set(type, own);
      own.add(handler);
      later(() => {
        for (const [family, state] of states) {
          if (own.has(handler)) {
            family.replay(state, type, toHandler(handler));
          }
        }
      });
      return () => {
        own.delete(handler);
      };
    }) as gh.Events['on'],
    replayed: async () => {
      await sync.ended();
      for (const family of FAMILIES) {
        later(() => reread(family));
      }
      await queue;
    },
    stop: async () => {
      sync.stop();
      stopRows?.();
      stopRows = undefined;
      for (const timer of waiting.values()) {
        clearTimeout(timer);
      }
      waiting.clear();
      handlers.clear();
    },
  };
};

// Which pull requests close which issues, from the sync's copy of each pull request and its `Fixes #N` links.
export const storedLinkedPullRequests = async (cwd: string): Promise<Map<number, gh.LinkedPullRequest>> => {
  const db = database(cwd);
  await db.ready;
  const [rows, fixes] = await Promise.all([
    db.query('SELECT number, url, head, head_sha, state, merged_at, draft FROM pull_requests ORDER BY number DESC'),
    db.query('SELECT pull_request, issue FROM pull_request_fixes'),
  ]);
  return new Map(
    rows.map(row => [
      Number(row.number),
      {
        number: Number(row.number),
        branch: text(row.head),
        headSha: text(row.head_sha),
        merged: Boolean(row.merged_at),
        draft: Boolean(row.draft),
        url: text(row.url),
        closed: row.state !== 'open',
        closes: fixes.filter(fix => fix.pull_request === row.number).map(fix => Number(fix.issue)),
      },
    ]),
  );
};

// The pull requests from `branch`, open or closed, newest first, from the sync's copy.
export const storedBranchPullRequests = async (cwd: string, branch: string): Promise<gh.IssuePullRequest[]> => {
  const db = database(cwd);
  await db.ready;
  const rows = await db.query('SELECT number, url, head, head_sha, state, merged_at, draft FROM pull_requests WHERE head = ? ORDER BY number DESC', [branch]);
  return rows.map(row => ({
    number: Number(row.number),
    branch: text(row.head),
    headSha: text(row.head_sha),
    merged: Boolean(row.merged_at),
    draft: Boolean(row.draft),
    url: text(row.url),
    closed: row.state !== 'open',
  }));
};

// Whether the sync's first full read of GitHub has ended; until then the store may lack any pull request.
export const storeSynced = async (cwd: string) => {
  const db = database(cwd);
  await db.ready;
  const [row] = await db.query('SELECT synced_at FROM sync');
  return text(row?.synced_at) !== '';
};

// `ended` resolves once the sync's first full read of GitHub has ended, now or earlier.
export const firstSync = (cwd: string) => {
  let stop: (() => void) | undefined;
  return {
    ended: () =>
      new Promise<void>(resolve => {
        const check = async () => {
          if (await storeSynced(cwd)) {
            stop?.();
            resolve();
          }
        };
        stop = onRowChange(database(cwd), ({ table }) => {
          if (table === 'sync') {
            void check().catch(() => undefined);
          }
        });
        void check().catch(() => undefined);
      }),
    stop: () => stop?.(),
  };
};

const FIRST_SYNC_MS = 30_000;

// For a command: waits for the first full read, and fails when that takes too long.
export const afterFirstSync = async (cwd: string) => {
  const sync = firstSync(cwd);
  const ended = await Promise.race([sync.ended().then(() => true), sleep(FIRST_SYNC_MS, false, { ref: false })]);
  sync.stop();
  if (!ended) {
    throw new Error('tf has not finished its first read of GitHub');
  }
};

// The 100 most recently updated pull requests, open or closed, from the sync's copy.
export const storedRecentPullRequests = async (cwd: string) => {
  const db = database(cwd);
  await db.ready;
  const rows = await db.query('SELECT number, head, state, closed_at, merged_at FROM pull_requests ORDER BY updated_at DESC, number DESC LIMIT 100');
  return rows.map(row => ({
    number: Number(row.number),
    head: { ref: text(row.head) },
    closed_at: row.state === 'open' ? null : text(row.closed_at) || text(row.merged_at) || 'closed',
    merged_at: row.merged_at ? text(row.merged_at) : null,
  }));
};
