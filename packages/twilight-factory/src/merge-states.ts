import * as gh from 'twilight-gh';
import { database, onRowChange } from './dirsql.js';

// The open pull requests' merge states from the sync's copy (#3400).
const TABLES = new Set(['merge_states', 'merge_state_reads']);

export interface StoredMergeStates {
  conflicting: Set<number>;
  blocked: Set<number>;
  stuck: Set<number>;
}

// Undefined until gh has read them once, so a machine doesn't take a pull request it knows nothing of as clean. A state
// read for another head than the one in `heads` counts as neither: it predates a push (#3572).
export const storedMergeStates = async (cwd: string, heads: Map<number, string>): Promise<StoredMergeStates | undefined> => {
  const db = database(cwd);
  if ((await db.query('SELECT 1 FROM merge_state_reads')).length === 0) {
    return;
  }
  const rows = (await db.query('SELECT number, head, mergeable, merge_state_status, blocked_since FROM merge_states')) as {
    number: number;
    head: string | null;
    mergeable: string | null;
    merge_state_status: string | null;
    blocked_since: string | null;
  }[];
  const stale = ({ number, head }: (typeof rows)[number]) => head !== null && heads.has(Number(number)) && heads.get(Number(number)) !== head;
  const current = rows.filter(row => !stale(row));
  const where = (keep: (row: (typeof rows)[number]) => boolean) => new Set(current.filter(keep).map(({ number }) => Number(number)));
  const blocked = ({ merge_state_status }: (typeof rows)[number]) => merge_state_status === 'BLOCKED';
  return {
    conflicting: where(({ mergeable }) => mergeable === 'CONFLICTING'),
    blocked: where(blocked),
    stuck: where(row => blocked(row) && gh.isStuck({ blockedSince: row.blocked_since || undefined })),
  };
};

// Each time the copy changes, once dirsql has indexed it, so a machine reads the new states.
export const onMergeStates = (cwd: string, changed: () => void) =>
  onRowChange(database(cwd), ({ table }) => {
    if (table !== null && TABLES.has(table)) {
      changed();
    }
  });
