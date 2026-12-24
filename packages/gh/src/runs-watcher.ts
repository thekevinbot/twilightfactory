import type { RunJob } from './jobs.js';
import type { Run } from './runs.js';

// When a CI run last started or ended, as epoch milliseconds, and whether one is going now (#2643).
export interface CiActivity {
  going: boolean;
  last: number | null;
}

// What the repository's 100 newest runs say, each the current value rather than a change (#2652).
export interface RunsValues {
  // Each workflow's newest run on main, by its file name, such as `flaky.yml`.
  'runs.newest': Record<string, Run>;
  // Runs of tests.yml, train-tests.yml and pr-tests.yml.
  'runs.ci': CiActivity;
  // Low-priority runs not yet done with a normal run waiting for a runner behind them, which tf cancels and dispatches
  // again (#2816).
  'runs.yield': LowPriorityRun[];
}

// Only what tf needs to cancel and dispatch it again, so the value changes only when the set of runs does.
export interface LowPriorityRun {
  id: number;
  workflow: string;
}

// One run of any workflow, as tf keeps it in the checkout for dirsql (#2688). `jobs` comes once the run has ended.
export interface ActionsRun {
  id: number;
  workflow: string;
  name: string;
  title: string;
  event: string;
  branch: string;
  sha: string;
  status: string;
  conclusion: string | null;
  attempt: number;
  pullRequests: number[];
  createdAt: string;
  startedAt: string | null;
  updatedAt: string | null;
  url: string;
  jobs?: RunJob[];
}

// One check run on a commit, as tf keeps it in the checkout for dirsql (#3395).
export interface CheckRunRecord {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  title: string | null;
  summary: string | null;
}

// The check runs on a running CI run's head commit, which carry its `tests progress` (#1024, #3395).
export interface CommitCheckRuns {
  sha: string;
  checkRuns: CheckRunRecord[];
}
