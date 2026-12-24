import type { Run } from './runs.js';

// What tf's main machine reads, each the current value rather than a change.
export interface MainValues {
  // The newest tested run of tests.yml on main; a job timeout reads as `timed_out`.
  'main.run': Run | null;
  // The newest green run, whose duration a run in progress is measured against.
  'main.green_run': Run | null;
  // The newest complete tested run, which a release is cut from.
  'main.completed_run': Run | null;
  'main.head': string;
  'main.red_issues': number[];
  // Whether tf already filed a fixer's issue for the newest completed run's commit, when that run failed (#2464).
  'main.fixer_filed': boolean;
  // While `main.run` failed and main's head moved: whether the head is the latest fix's code and its own run passed.
  'main.fix_passed': boolean;
  // Whether GitHub refused tf's last dispatch of tests on main's head (#1343).
  'main.dispatch_failed': boolean;
}
