import { setTimeout as sleep } from 'node:timers/promises';
import * as gh from 'twilight-gh';
import type { signedIn } from './state.js';
import { firstSync, storedBranchPullRequests } from './store-events.js';

const FIRST_SYNC_MS = 30_000;

// Before the first sync ends the copy may lack the branch's pull request, which would stay open (#3396).
const synced = async (cwd: string) => {
  const sync = firstSync(cwd);
  const ended = await Promise.race([sync.ended().then(() => true), sleep(FIRST_SYNC_MS, false, { ref: false })]);
  sync.stop();
  if (!ended) {
    throw new Error('tf has not finished its first read of GitHub');
  }
};

// Closes the pull requests first: a failure leaves the issue open, where Kevin can press x again (#1057).
// The open one on the issue's branch closes too, so `tf close <issue>` needs no pull request named (#1624). It comes
// from the sync's copy, so only the loop may call this (#1474).
export const closeIssue = async (cwd: string, number: number, pullRequests: number[], connect: typeof signedIn) => {
  const { github, repo } = await connect(cwd);
  await synced(cwd);
  const onBranch = (await storedBranchPullRequests(cwd, `issue-${number}`)).filter(({ closed }) => !closed).map(pr => pr.number);
  const toClose = new Set([...pullRequests, ...onBranch]);
  for (const pr of toClose) {
    await gh.closePullRequest(github, repo, pr);
  }
  await gh.closeUnplanned(github, repo, number);
};
