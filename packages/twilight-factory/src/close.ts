import * as gh from 'twilight-gh';
import type { signedIn } from './state.js';
import { afterFirstSync, storedBranchPullRequests } from './store-events.js';

// Closes the pull requests first: a failure leaves the issue open, where Kevin can press x again (#1057).
// The open one on the issue's branch closes too, so `tf close <issue>` needs no pull request named (#1624). It comes
// from the sync's copy, so only the loop may call this (#1474).
export const closeIssue = async (cwd: string, number: number, pullRequests: number[], connect: typeof signedIn) => {
  const { github, repo } = await connect(cwd);
  // Before that the copy may lack the branch's pull request, which would stay open (#3396).
  await afterFirstSync(cwd);
  const onBranch = (await storedBranchPullRequests(cwd, `issue-${number}`)).filter(({ closed }) => !closed).map(pr => pr.number);
  const toClose = new Set([...pullRequests, ...onBranch]);
  for (const pr of toClose) {
    await gh.closePullRequest(github, repo, pr);
  }
  await gh.closeUnplanned(github, repo, number);
};
