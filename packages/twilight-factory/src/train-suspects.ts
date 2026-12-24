import { commitGit, originHeads } from './commit-git.js';
import { isFixTrainBranch } from './fix-train.js';
import type { Heads } from './train-refs.js';

export interface TrainPull {
  number: number;
  head: string;
}

const lines = (text: string) => (text ? text.split('\n') : []);

const isNextTrain = (branch: string) => /^train-\d+$/.test(branch);

const merges = (cwd: string, head: string, onto: string) =>
  commitGit(cwd, 'merge-tree', '--write-tree', onto, head).then(
    () => true,
    () => false,
  );

// A pull request is a suspect while any of its commits off main is in an open fix train, so a push on top keeps it out (#1804).
// One that doesn't merge onto an open fix train is one a rebuild left out, so it stays out too until a push makes it
// merge (#2234), whatever main says: a split's left-out is a suspect without a verdict (#2731). Only a second regular
// train's left-out rides once it merges onto main: it was never on a failed train (#2721). Read from git each time, so
// the fix train carries no record of it (#2270). Reads origin's refs as last fetched; the caller fetches.
export const regularTrainPulls = async (cwd: string, pulls: TrainPull[], known?: Heads): Promise<number[]> => {
  const heads = known ?? (await originHeads(cwd));
  const main = heads.get('main') ?? 'refs/remotes/origin/main';
  const fixTrains = [...heads].filter(([branch]) => isFixTrainBranch(branch)).map(([branch, head]) => ({ branch, head }));
  const suspect = new Set(fixTrains.length > 0 ? lines(await commitGit(cwd, 'rev-list', ...fixTrains.map(({ head }) => head), '--not', main)) : []);
  if (suspect.size === 0) {
    return pulls.map(pull => pull.number);
  }
  const rides = async (pull: TrainPull) => {
    const own = lines(await commitGit(cwd, 'rev-list', pull.head, '--not', main));
    if (own.some(commit => suspect.has(commit))) {
      return false;
    }
    const clean = await Promise.all(fixTrains.map(({ head }) => merges(cwd, pull.head, head)));
    const conflicts = fixTrains.filter((_, index) => !clean[index]);
    return conflicts.length === 0 || (conflicts.every(({ branch }) => isNextTrain(branch)) && (await merges(cwd, pull.head, main)));
  };
  const riding = await Promise.all(pulls.map(rides));
  return pulls.filter((_, index) => riding[index]).map(({ number }) => number);
};
