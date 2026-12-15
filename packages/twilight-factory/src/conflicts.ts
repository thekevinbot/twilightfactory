import { database } from './dirsql.js';

export interface ConflictReactions {
  show: (conflicted: number[], inReview: number[]) => void;
}

// For the screen only: the pull request machine starts the agent on a conflict (#782). Each pass reads which open pull
// requests conflict now from the sync's copy, so a conflict that arose while tf was down counts too. One GitHub has not
// computed yet keeps the mark it last showed.
export const conflictPass = (cwd: string, { show }: ConflictReactions) => {
  let shown = new Set<number>();
  let last: string | undefined;
  return async () => {
    const db = database(cwd);
    await db.ready;
    const [open, states, fixes] = await Promise.all([
      db.query("SELECT number FROM pull_requests WHERE state = 'open'"),
      db.query('SELECT number, mergeable FROM merge_states'),
      db.query('SELECT pull_request, issue FROM pull_request_fixes'),
    ]);
    const numbers = new Set(open.map(row => Number(row.number)));
    const mergeable = new Map(states.map(row => [Number(row.number), String(row.mergeable ?? 'UNKNOWN')]));
    const conflicted = [...numbers].filter(number => mergeable.get(number) === 'CONFLICTING');
    const unknown = [...numbers].filter(number => (mergeable.get(number) ?? 'UNKNOWN') === 'UNKNOWN');
    shown = new Set([...conflicted, ...unknown.filter(number => shown.has(number))]);
    const closes = (pulls: Iterable<number>) => {
      const own = new Set(pulls);
      return fixes.filter(fix => own.has(Number(fix.pull_request))).map(fix => Number(fix.issue));
    };
    const key = JSON.stringify([[...shown].toSorted(), [...numbers].toSorted()]);
    if (key === last) {
      return;
    }
    last = key;
    show(closes(shown), closes(numbers));
  };
};
