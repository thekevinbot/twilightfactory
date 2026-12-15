import type { Octokit } from '@octokit/rest';
import { type Kind, RED_LABEL, type Run, WORKFLOW } from './runs.js';

const split = (repo: string) => {
  const [owner = '', name = ''] = repo.split('/');
  return { owner, repo: name };
};

export const commentOnIssue = async (github: Octokit, repo: string, number: number, body: string): Promise<void> => {
  await github.rest.issues.createComment({ ...split(repo), issue_number: number, body });
};

export const issueComments = async (github: Octokit, repo: string, number: number): Promise<string[]> =>
  (await github.rest.issues.listComments({ ...split(repo), issue_number: number, per_page: 100 })).data.map(({ body }) => body ?? '');

// The same read as `issueComments`, so a held client answers it from that one.
export const authoredIssueComments = async (github: Octokit, repo: string, number: number): Promise<{ author: string; createdAt: string; body: string }[]> =>
  (await github.rest.issues.listComments({ ...split(repo), issue_number: number, per_page: 100 })).data.map(comment => ({
    author: comment.user?.login ?? '',
    createdAt: comment.created_at,
    body: comment.body ?? '',
  }));

export const datedIssueComments = async (github: Octokit, repo: string, number: number): Promise<{ body: string; createdAt: string }[]> =>
  (await github.paginate(github.rest.issues.listComments, { ...split(repo), issue_number: number, per_page: 100 })).map(comment => ({
    body: comment.body ?? '',
    createdAt: comment.created_at,
  }));

const closingIssuesQuery = `query ClosingIssues($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) { closingIssuesReferences(first: 50) { nodes { number } } }
  }
}`;

// GitHub's closing references: the issues the pull request closes when it merges.
export const closingIssues = async (github: Octokit, repo: string, number: number): Promise<number[]> => {
  const result = await github.graphql<{
    repository: { pullRequest: { closingIssuesReferences: { nodes: { number: number }[] } } | null };
  }>(closingIssuesQuery, { ...split(repo), number });
  return result.repository.pullRequest?.closingIssuesReferences.nodes.map(issue => issue.number) ?? [];
};

export const STUCK_AFTER_MS = 10 * 60_000;

// Since when GitHub has blocked it with auto-merge on and its required checks passing; unset when it isn't (#1274).
export const isStuck = ({ blockedSince: since }: { blockedSince?: string }, now = Date.now()) =>
  since !== undefined && now - Date.parse(since) >= STUCK_AFTER_MS;

export const startRun = async (github: Octokit, repo: string, kind: Kind, ref = 'main'): Promise<void> => {
  await github.rest.actions.createWorkflowDispatch({ ...split(repo), workflow_id: WORKFLOW, ref, inputs: { kind } });
};

export const fileIssue = async (github: Octokit, repo: string, run: Run): Promise<void> => {
  await github.rest.issues.create({
    ...split(repo),
    labels: [RED_LABEL],
    title: `main is red at ${run.headSha.slice(0, 7)}`,
    body: `${run.displayTitle} failed: ${run.url}`,
  });
};

export {
  cancelRun,
  duration,
  headRun,
  isGreen,
  isRed,
  picker,
  type Kind,
  dispatchWorkflow,
  lastBranchRun,
  lastCompletedRun,
  openRedCommits,
  openRedIssueBodies,
  openRedIssues,
  PR_WORKFLOW,
  RED_LABEL,
  type Run,
  mainVerdicts,
  recentRuns,
  TRAIN_WORKFLOW,
  trainRuns,
  runKind,
  TIMEOUT_ANNOTATION,
  type TimedOut,
  tested,
  isTrainBranch,
  isLowPriority,
  LOW_PRIORITY,
  waitingForRunner,
  WORKFLOW,
} from './runs.js';
export * from './client.js';
export { startSync, type Sync, type SyncOptions } from './sync/sync.js';
export { askSync } from './sync/socket.js';
export * from './request-path.js';
export * from './events.js';
export * from './gh.js';
export * from './pull-requests.js';
export * from './pull-request-reads.js';
export * from './summaries.js';
export * from './app.js';
export * from './releases.js';
export * from './jobs.js';
export * from './test-run-watcher.js';
export * from './train-run-watcher.js';
export * from './fix-pull-requests.js';
export * from './open-pull-requests.js';
export * from './statuses.js';
export * from './progress.js';
export * from './agent.js';
export { type BlockFields, blockedSince, blockFields } from './blocked.js';
export * from './epics.js';
export * from './issues.js';
export * from './issue-lists.js';
export * from './issue-history.js';
export * from './run-history.js';
export * from './issue-blockers.js';
export * from './fix.js';
export * from './flake.js';
export * from './flaky-bugs.js';
export * from './mark-ready.js';
export * from './issue-pull-request.js';
export * from './issue-pull-request-map.js';
export * from './endpoint-cache.js';
export * from './subscriptions.js';
export * from './sign-in.js';
export * from './waits-on.js';
export * from './agent-prompts.js';
export type { Issue, IssueComment, LabeledIssue } from './issue-watchers.js';
export type { PullRequestHead } from './pull-request-head-watchers.js';
export type { SubIssueChange } from './sub-issues.js';
export * from './train-rules.js';
export type { Ruleset, RulesetRule } from './rulesets.js';
export type { PullRequestRecord, PullRequestRecordComment, PullRequestRecordFile } from './pull-request-records.js';
export type { MergeState, MergeStates } from './merge-state-watcher.js';
export type { Release } from './release-watcher.js';
export {
  type ActionsRun,
  CI_WORKFLOWS,
  type CheckRunRecord,
  type CiActivity,
  type CommitCheckRuns,
  type LowPriorityRun,
  type RunsValues,
  recent,
} from './runs-watcher.js';
export { onReadEnd, readingGitHub } from './quiet.js';
