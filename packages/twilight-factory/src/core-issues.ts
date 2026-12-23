import * as gh from 'twilight-gh';
import { type AgentRequests, requestAgent } from './agent-requests.js';
import type { Config } from './config.js';
import { issueMachines } from './issue-machines.js';
import { message } from './messages.js';
import { unlessRateLimit } from './rate-limit.js';
import { storedLinkedPullRequests, storeEvents } from './store-events.js';
import { whileWatched } from './while-watched.js';

interface IssueRunOptions {
  cwd: string;
  config: () => Promise<Config>;
  agentRequests: AgentRequests | undefined;
  clientFor: (token: string) => ReturnType<typeof gh.client>;
  signedIn: () => Promise<{ token: string; repo: string }>;
  firstSignIn: Promise<void>;
  stopped: () => boolean;
  track: (run: Promise<unknown>) => Promise<unknown>;
  notify: (text: string) => void;
  // Called once the first full read of GitHub is in and has reached the maps below.
  firstRead: () => void;
}

// One issue machine per issue, from GitHub's events (#781). The timer stands for worktrees and agents' processes.
export const issueRuns = ({ cwd, config, agentRequests, clientFor, signedIn, firstSignIn, stopped, track, notify, firstRead }: IssueRunOptions) => {
  let stopIssues: (() => void) | undefined;
  let tickIssues: (() => void) | undefined;
  let read = false;
  // The issue-to-PR map on the issue machines' GH, which the scheduled machine reads too (#1158, #1468).
  const pullRequestMap = whileWatched<gh.IssuePullRequestMap>();
  // From the same GH: each open issue's open blockers, which the pane nests it under (#2183), and what each running
  // train run is doing, which the system tab shows (#2595).
  const blockerMap = whileWatched<gh.IssueBlockers>();
  const trainRuns = whileWatched<gh.TrainActivity>();
  const run = async (refresh: number): Promise<void> => {
    const found = await signedIn().catch(() => undefined);
    if (stopped()) {
      return;
    }
    if (!found) {
      let retried = false;
      const again = () => {
        if (!retried) {
          retried = true;
          clearTimeout(retry);
          void run(refresh);
        }
      };
      const retry = setTimeout(again, refresh);
      void firstSignIn.then(again);
      stopIssues = () => {
        retried = true;
        clearTimeout(retry);
      };
      return;
    }
    const { token, repo } = found;
    const failed = unlessRateLimit(error => notify(`tf: issues: ${message(error)}`));
    const client = clientFor(token);
    const events = storeEvents(cwd);
    // With no agents, no issue machine runs; the pane reads epics' sub-issues from the sync's copy (#3399).
    if (!agentRequests) {
      stopIssues = () => void events.stop();
      return;
    }
    const stopBlockers = blockerMap.keep(gh.issueBlockers(events));
    const stopTrainRuns = trainRuns.keep(gh.trainActivity(events));
    const issues = issueMachines({
      events,
      github: client,
      runs: events,
      repo,
      cwd,
      launch: issue => requestAgent(agentRequests, { kind: 'issue', number: issue }),
      stop: issue => agentRequests.stop(`issue #${issue}`),
      onError: failed,
      config,
    });
    const stopPullRequestMap = pullRequestMap.keep(gh.linkedPullRequestMap(events, () => storedLinkedPullRequests(cwd)));
    let issuesStopped = false;
    // An issue claimed while tf was down starts its agent once the store is read, not a refresh later.
    void events.replayed().then(() => {
      if (!issuesStopped) {
        read = true;
        firstRead();
        void track(issues.tick());
      }
    });
    tickIssues = () => void track(issues.tick());
    const timer = setInterval(tickIssues, refresh);
    stopIssues = () => {
      issuesStopped = true;
      tickIssues = undefined;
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
    tick: () => tickIssues?.(),
    // Undefined until the first read, as an empty map would say no pull request is open.
    pullRequests: () => (read ? pullRequestMap.get() : undefined),
    blockers: (issue: number) => blockerMap.get()?.of(issue),
    trainRun: (runId: number) => trainRuns.get()?.of(runId),
  };
};
