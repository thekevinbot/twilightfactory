import { originHeads } from './commit-git.js';
import { type GitHub, git, type Rider, splitBranches, splitTrain, startFixTrain } from './fix-train.js';
import type { Origin } from './train-lineage.js';

// The main commit a train was built on: the first parent of its oldest merge that main lacks. A merged pull request
// may carry a newer main of its own, so merge-base with main would name that instead. Main itself when none is found.
const baseOf = async (cwd: string, head: string) => {
  const main = 'refs/remotes/origin/main';
  const merges = await git(cwd, 'rev-list', '--first-parent', '--reverse', '--parents', head, '--not', main).catch(() => '');
  return merges.split('\n')[0]?.split(' ')[1] ?? main;
};

// A failed train with more than one pull request becomes two fix trains, each with its own pull request into main,
// named after the failed train's. Returns whether either opened.
export const splitFailedTrain = async (
  cwd: string,
  github: GitHub,
  repo: string,
  failed: { branch: string; number: number; headSha: string },
  riders: Rider[],
  onError: (error: Error) => void = () => undefined,
  run?: number,
) => {
  const names = splitBranches(failed.branch, failed.number, (await originHeads(cwd)).keys());
  const origin: Origin = {
    kind: 'split',
    trigger: 'split',
    parentSha: failed.headSha,
    parentPullRequest: failed.number,
    ...(run === undefined ? {} : { parentRun: run }),
  };
  const onto = await baseOf(cwd, failed.headSha);
  // Side by side: each has a worktree of its own, and one that fails must not hold back the other.
  const halves = await Promise.allSettled(
    splitTrain(riders).map((half, index) => (half.length > 0 ? startFixTrain(cwd, github, repo, names[index] ?? '', half, onError, origin, onto) : false)),
  );
  const lost = halves.find(half => half.status === 'rejected');
  if (lost) {
    throw lost.reason;
  }
  return halves.some(half => half.status === 'fulfilled' && half.value);
};
