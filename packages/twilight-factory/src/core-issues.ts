import * as gh from 'twilight-gh';
import { type AgentRequests, requestAgent } from './agent-requests.js';
import type { Config } from './config.js';
import { listen } from './entity.js';
import { issueMachines } from './issue-machines.js';
import { message } from './messages.js';
import { unlessRateLimit } from './rate-limit.js';
import { storedLinkedPullRequests, storeEvents } from './store-events.js';

interface IssueRunOptions {
  cwd: string;
  config: () => Promise<Config>;
  agentRequests: AgentRequests | undefined;
  clientFor: (token: string) => ReturnType<typeof gh.client>;
  signedIn: () => Promise<{ token: string; repo: string }>;
  firstSignIn: Promise<void>;
  notify: (text: string) => void;
  // Called once the first full read of GitHub is in and has reached the maps below.
  firstRead: () => void;
}

// One issue machine per issue, from GitHub's events (#781). The timer stands for worktrees and agents' processes.
export const issueRuns = ({ cwd, config, agentRequests, clientFor, signedIn, firstSignIn, notify, firstRead }: IssueRunOptions) => {
  let read = false;
  // The issue-to-PR map on the issue machines' events, which the scheduled machine reads too (#1158, #1468).
  let pullRequestMap: gh.IssuePullRequestMap | undefined;
  // From the same events: each open issue's open blockers, which the pane nests it under (#2183), and what each running
  // train run is doing, which the system tab shows (#2595).
  let blockers: gh.IssueBlockers | undefined;
  let trainRuns: gh.TrainActivity | undefined;
  const run = async (refresh: number): Promise<void> => {
    const found = await signedIn().catch(() => undefined);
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
      return;
    }
    const { token, repo } = found;
    const failed = unlessRateLimit(error => notify(`tf: issues: ${message(error)}`));
    const client = clientFor(token);
    // With no agents, no issue machine runs; the pane reads epics' sub-issues from the sync's copy (#3399).
    if (!agentRequests) {
      return;
    }
    const events = storeEvents(cwd);
    blockers = gh.issueBlockers(events);
    trainRuns = gh.trainActivity(events);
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
    pullRequestMap = gh.linkedPullRequestMap(events, () => storedLinkedPullRequests(cwd));
    // An issue claimed while tf was down starts its agent once the store is read, not a refresh later.
    void events.replayed().then(() => {
      read = true;
      firstRead();
      // A setting such as auto-pickup changes what the machines decide (#2377), once the store holds it.
      listen(cwd, { tables: ['settings'] }, () => void issues.tick());
      void issues.tick();
    });
    setInterval(() => void issues.tick(), refresh);
  };
  return {
    run,
    // Undefined until the first read, as an empty map would say no pull request is open.
    pullRequests: () => (read ? pullRequestMap : undefined),
    blockers: (issue: number) => blockers?.of(issue),
    trainRun: (runId: number) => trainRuns?.of(runId),
  };
};
