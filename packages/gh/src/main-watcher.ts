import type { Run } from './runs.js';
import type { CommitStatus } from './statuses.js';

// What tf's main machine reads, each the current value rather than a change.
export interface MainValues {
  // The newest tested run of tests.yml on main; a job timeout reads as `timed_out`.
  'main.run': Run | null;
  // A day holds at most 24 plain runs, so the last measured run is within the newest 100.
  'main.measured_run': Run | null;
  // The newest red run, whose kind the fix is confirmed with.
  'main.red_run': Run | null;
  // The newest green run, whose duration a run in progress is measured against.
  'main.green_run': Run | null;
  // The newest complete tested run, which a release is cut from.
  'main.completed_run': Run | null;
  'main.head': string;
  'main.red_issues': number[];
  // Whether tf already filed a fixer's issue for the newest completed run's commit, when that run failed (#2464).
  'main.fixer_filed': boolean;
  // Commits from `main.run`'s head to main's, while that run is complete; 0 otherwise.
  'main.commits_since_run': number;
  // While `main.run` failed and main's head moved: whether the head is the latest fix's code and its own run passed.
  'main.fix_passed': boolean;
  // Whether GitHub refused tf's last dispatch of tests on main's head (#1343).
  'main.dispatch_failed': boolean;
  // The statuses of main's head, and of the newest completed run's commit when that run failed, for tf's store (#3396).
  // `null` when GitHub's list failed, so a GO can tell an unread commit from one with no marks.
  'main.statuses': { sha: string; statuses: CommitStatus[] | null }[];
}
