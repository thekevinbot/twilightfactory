import * as gh from 'twilight-gh';
import { type AgentRequests, requestAgent } from './agent-requests.js';
import type { Config } from './config.js';
import { issueFiles } from './issue-files.js';
import { issueMachines } from './issue-machines.js';
import { message } from './messages.js';
import { unlessRateLimit } from './rate-limit.js';
import type { testWatch } from './test-run.js';
import { whileWatched } from './while-watched.js';

interface IssueRunOptions {
  cwd: string;
  config: () => Promise<Config>;
  agentRequests: AgentRequests | undefined;
  tests: ReturnType<typeof testWatch>;
  clientFor: (token: string) => ReturnType<typeof gh.client>;
  signedIn: () => Promise<{ token: string; repo: string }>;
  stopped: () => boolean;
  track: (run: Promise<unknown>) => Promise<unknown>;
  notify: (text: string) => void;
  // The pane and the state, rerun when an issue's blockers change.
  blockersChanged: () => void;
}

// One issue machine per issue, from GitHub's events (#781). The timer stands for worktrees and agents' processes.
export const issueRuns = ({ cwd, config, agentRequests, tests, clientFor, signedIn, stopped, track, notify, blockersChanged }: IssueRunOptions) => {
  let stopIssues: (() => void) | undefined;
  // The issue-to-PR map on the issue machines' GH, which the scheduled machine reads too (#1158, #1468).
  const pullRequestMap = whileWatched<gh.IssuePullRequestMap>();
  // From the same GH: each open issue's open blockers, which the pane nests it under (#2183), and what each running
  // train run is doing, which the system tab shows (#2595).
  const blockerMap = whileWatched<gh.IssueBlockers>();
  const trainRuns = whileWatched<gh.TrainActivity>();
  const run = async (every: number, refresh: number, poll: number): Promise<void> => {
    const found = await signedIn().catch(() => undefined);
    if (stopped()) {
      return;
    }
    if (!found) {
      const retry = setTimeout(() => void run(every, refresh, poll), refresh);
      stopIssues = () => clearTimeout(retry);
      return;
    }
    const { token, repo } = found;
    const failed = unlessRateLimit(error => notify(`tf: issues: ${message(error)}`));
    const client = clientFor(token);
    const trainRunMs = Number(process.env.TF_TRAIN_RUN_MS);
    const events = new gh.GH({ github: client, repo, interval: every, onError: failed, ...(trainRunMs ? { intervals: { train_run: trainRunMs } } : {}) });
    // With no agents, as under Pi, no issue machine runs, but the pane still reads epics' sub-issues from the copy (#3399).
    if (!agentRequests) {
      const stopFiles = issueFiles(events, cwd, failed, { github: client, repo });
      stopIssues = () => {
        stopFiles();
        void events.stop();
      };
      return;
    }
    const stopBlockers = blockerMap.keep(gh.issueBlockers(events, blockersChanged));
    const stopTrainRuns = trainRuns.keep(gh.trainActivity(events));
    const issues = issueMachines({
      events,
      github: client,
      runs: tests.events({ github: client, repo }, poll),
      repo,
      cwd,
      launch: issue => requestAgent(agentRequests, { kind: 'issue', number: issue }),
      stop: issue => agentRequests.stop(`issue #${issue}`),
      onError: failed,
      config,
    });
    const stopPullRequestMap = pullRequestMap.keep(gh.issuePullRequestMap(events, client, repo));
    const timer = setInterval(() => void track(issues.tick()), refresh);
    stopIssues = () => {
      clearInterval(timer);
      issues.stop();
      stopBlockers();
      stopTrainRuns();
      stopPullRequestMap();
      void events.stop();
    };
  };
  return {
    run,
    stop: () => stopIssues?.(),
    pullRequests: () => pullRequestMap.get(),
    blockers: (issue: number) => blockerMap.get()?.of(issue),
    trainRun: (runId: number) => trainRuns.get()?.of(runId),
  };
};
