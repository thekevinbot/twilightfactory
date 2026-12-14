import type * as gh from 'twilight-gh';
import { syncRuns } from './actions-runs.js';
import { checkRunFiles } from './check-run-files.js';
import { ran } from './entity.js';
import { fileFlakyBugs } from './flaky-bugs.js';
import type { GitHub } from './implementors/action.js';
import { backfillRun, backfillTrains } from './train-backfill.js';
import { yieldRuns } from './yield-runs.js';

// Not the issues', but they live as long as the issue machines do, beside #2659's issues (#2688). Returns their stops.
export const watchRuns = (runs: Pick<gh.GH, 'on'>, github: GitHub, repo: string, cwd: string, onError: (error: unknown) => void) => {
  void backfillTrains(cwd).catch(() => undefined);
  return [
    // Each new run, as every synced run did at start, gives lineage to a train build tf has no record of (#2739).
    syncRuns(runs, github, repo, cwd, run => backfillRun(cwd, run), ran),
    // A running tests run's progress, which the state read takes from the copy (#3395).
    checkRunFiles(runs, cwd, onError),
    // Low-priority runs give way to normal ones on the same runs reads (#2816).
    yieldRuns(runs, github, repo, cwd, onError),
    // A test a train passed only on a retry gets a bug (#3541).
    fileFlakyBugs(runs, github, repo, onError),
  ];
};
