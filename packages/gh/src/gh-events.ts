import type { Handler } from './events.js';
import type { Issue, IssueComment, LabeledIssue } from './issue-changes.js';
import type { MainValues } from './main-watcher.js';
import type { ClosedPullRequest, ConflictedPullRequest, PullRequest } from './pull-requests.js';
import type { ActionsRun, RunsValues } from './runs-watcher.js';
import type { SubIssueChange } from './sub-issues.js';
import type { TestRun } from './test-run-watcher.js';
import type { TrainRun } from './train-activity.js';

// What each event type carries. A family (`pull_request`) gets every event of its types.
export interface GHEvents {
  pull_request: PullRequest | ClosedPullRequest | ConflictedPullRequest;
  'pull_request.opened': PullRequest;
  'pull_request.edited': PullRequest;
  'pull_request.closed': ClosedPullRequest;
  'pull_request.conflicted': ConflictedPullRequest;
  main: MainValues[keyof MainValues];
  'main.run': MainValues['main.run'];
  'main.green_run': MainValues['main.green_run'];
  'main.completed_run': MainValues['main.completed_run'];
  'main.head': MainValues['main.head'];
  'main.red_issues': MainValues['main.red_issues'];
  'main.fixer_filed': MainValues['main.fixer_filed'];
  'main.fix_passed': MainValues['main.fix_passed'];
  'main.dispatch_failed': MainValues['main.dispatch_failed'];
  runs: RunsValues[keyof RunsValues] | ActionsRun;
  'runs.newest': RunsValues['runs.newest'];
  'runs.ci': RunsValues['runs.ci'];
  'runs.yield': RunsValues['runs.yield'];
  'runs.run': ActionsRun;
  issues: Issue | LabeledIssue;
  'issues.opened': Issue;
  'issues.edited': Issue;
  'issues.closed': Issue;
  'issues.reopened': Issue;
  'issues.labeled': LabeledIssue;
  'issues.unlabeled': LabeledIssue;
  issue_comment: IssueComment;
  'issue_comment.created': IssueComment;
  sub_issues: SubIssueChange;
  'sub_issues.sub_issue_added': SubIssueChange;
  'sub_issues.sub_issue_removed': SubIssueChange;
  'sub_issues.sub_issue_closed': SubIssueChange;
  'sub_issues.sub_issue_reopened': SubIssueChange;
  test_run: TestRun;
  'test_run.completed': TestRun;
  train_run: TrainRun;
  'train_run.activity': TrainRun;
}

// Hears an event type until the function it returns is called.
export interface Events {
  on: <K extends keyof GHEvents>(type: K, handler: Handler<GHEvents[K]>) => () => void;
}
