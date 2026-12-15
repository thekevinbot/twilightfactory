import type * as gh from 'twilight-gh';
import { fileFlakyBugs } from './flaky-bugs.js';
import type { GitHub } from './implementors/action.js';
import { backfillRun, backfillTrains } from './train-backfill.js';
import { yieldRuns } from './yield-runs.js';

// Not the issues', but they live as long as the issue machines do, beside #2659's issues (#2688). Returns their stops.
export const watchRuns = (runs: Pick<gh.GH, 'on'>, github: GitHub, repo: string, cwd: string, onError: (error: unknown) => void) => {
  void backfillTrains(cwd).catch(() => undefined);
  return [
    // Each new run gives lineage to a train build tf has no record of (#2739).
    runs.on('runs.run', ({ data }) => void backfillRun(cwd, data)),
    // Low-priority runs give way to normal ones (#2816).
    yieldRuns(runs, github, repo, cwd, onError),
    // A test a train passed only on a retry gets a bug (#3541).
    fileFlakyBugs(runs, github, repo, cwd, onError),
  ];
};
