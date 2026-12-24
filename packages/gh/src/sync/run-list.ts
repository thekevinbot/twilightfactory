import type { Api } from './api.js';
import type { families } from './families.js';
import type * as shape from './shapes.js';

const TESTS = 'tests.yml';
const TRAIN = 'train-tests.yml';

interface Reads extends Pick<ReturnType<typeof families>, 'statuses' | 'checkRuns'> {
  github: Api;
  at: string;
  main: () => { branch: string | undefined; sha: string | undefined };
  write: (run: shape.ListedRun) => Promise<void>;
}

// The newest hundred runs, and what tf shows of the commits they ran on.
export const runList = ({ github, at, main, write, statuses, checkRuns }: Reads) => {
  let total = 0;
  // Whether some of the runs listed last are not written yet; GitHub won't list them as changed again.
  let due = true;
  return {
    // How many runs GitHub has; 0 until it has said.
    total: () => total,
    read: async () => {
      const listed = await github.get<{ total_count?: number; workflow_runs: shape.ListedRun[] }>(`${at}/actions/runs?per_page=100`);
      total = listed.data.total_count ?? 0;
      due ||= listed.changed;
      const all = listed.data.workflow_runs;
      const live = all.filter(run => run.status !== 'completed');
      await Promise.all(live.map(run => checkRuns(run.head_sha)));
      const { branch, sha } = main();
      const failedMain = all.find(run => run.path.endsWith(TESTS) && run.head_branch === (branch ?? 'main') && run.status === 'completed');
      if (failedMain && failedMain.conclusion !== 'success' && failedMain.head_sha !== sha) {
        await statuses(failedMain.head_sha);
      }
      if (due) {
        await Promise.all(all.map(write));
        due = false;
      } else {
        // A running train's jobs move on while the list stays the same.
        await Promise.all(live.filter(run => run.path.endsWith(TRAIN)).map(write));
      }
    },
  };
};
