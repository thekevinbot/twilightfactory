import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { DirSQL, RowEvent } from 'dirsql';
import { worktreesDir } from './agent-worktree.js';
import { database, onRowChange } from './dirsql.js';

export interface AgentRow {
  // The worktree's directory name under .worktrees/, which is its branch.
  worktree: string;
  kind: 'agent' | 'pr';
  state: string | null;
  pid: number | null;
  // JSON of { kind, text }: why Claude Code refused the last start, until the next one (#1293).
  refusal: string | null;
  // The pid of the mod's session while it asks for the subagent, before the state says working (#2283).
  starting: number | null;
}

type Ended = (row: AgentRow) => void;

const completed = ({ action, row }: RowEvent) => (action === 'insert' || action === 'update') && row?.state === 'complete';

interface Watch {
  ends: Set<Ended>;
  // Settles at the next change to any agent's state file.
  next: PromiseWithResolvers<void>;
}

// Listeners on the checkout's one watch, shared with the review files and the system tab's store. Closing a table drops
// its listeners, not the watch (#1236).
const watches = new Map<DirSQL, Watch>();

const watchOf = (db: DirSQL) => {
  const known = watches.get(db);
  if (known) {
    return known;
  }
  const created: Watch = { ends: new Set(), next: Promise.withResolvers() };
  watches.set(db, created);
  onRowChange(db, event => {
    if (event.table !== 'agents') {
      return;
    }
    created.next.resolve();
    created.next = Promise.withResolvers();
    if (completed(event)) {
      for (const ended of created.ends) {
        ended(event.row as unknown as AgentRow);
      }
    }
  });
  return created;
};

const open = async (cwd: string) => {
  const dir = await worktreesDir(cwd);
  await mkdir(dir, { recursive: true });
  // The checkout's one instance, shared with settings and reviews (#1214).
  const db = database(path.dirname(dir));
  await db.ready;
  const watch = watchOf(db);
  return {
    rows: async () => (await db.query('SELECT worktree, kind, state, pid, refusal, starting FROM agents')) as unknown as AgentRow[],
    // Each time an agent's state file turns complete, so tf delivers without waiting for its next tick (#1186).
    onEnd: (ended: Ended) => {
      const listener: Ended = row => ended(row);
      watch.ends.add(listener);
      return () => {
        watch.ends.delete(listener);
      };
    },
    changed: () => watch.next.promise,
  };
};

export type AgentTable = Awaited<ReturnType<typeof open>>;

// The loop's one watch over every agent's state file: a watch per file held one of libuv's four threads each, and a
// few of them starved every file read (#1209).
const tables = new Map<string, Promise<AgentTable>>();

export const agentTable = (cwd: string) => {
  let table = tables.get(cwd);
  if (!table) {
    table = open(cwd);
    tables.set(cwd, table);
    table.catch(() => tables.delete(cwd));
  }
  return table;
};
