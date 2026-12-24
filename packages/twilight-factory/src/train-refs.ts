import * as gh from 'twilight-gh';
import { commitGit } from './commit-git.js';
import { FIX_TRAIN_GLOBS, type FixTrainInput, git, isFixTrainBranch } from './fix-train.js';
import { clearStaleRefLocks } from './ref-locks.js';
import { serially } from './worktrees.js';

// Git refs and GitHub runs that the train tick and the system view read.

export const TRAIN_BRANCH = 'train';
// The check train-tests.yml reports on a train's pull request, which main's ruleset requires under trains.
export const TRAIN_CHECK = 'Train tests';
export const MAIN = 'refs/remotes/origin/main';
const TRAIN = `refs/remotes/origin/${TRAIN_BRANCH}`;

// Origin's branches, each with its head commit, as originHeads lists them. A tick reads them once after its fetch and
// asks git about the commits: git's answers about commits are kept, and those about names can't be.
export type Heads = ReadonlyMap<string, string>;

export const mainOf = (heads: Heads) => heads.get('main') ?? MAIN;

export { git } from './fix-train.js';

export const lines = (text: string) => (text ? text.split('\n') : []);

export const isAncestor = (cwd: string, ancestor: string, descendant: string) =>
  commitGit(cwd, 'merge-base', '--is-ancestor', ancestor, descendant).then(
    () => true,
    () => false,
  );

// Main, train and the fix trains of every kind in one fetch, so a deleted fix train drops out of the suspects; then the open heads.
// Queued with tf's other git writes, so it never races the pull of main on a ref lock (#2239).
// GitHub can list a pull request before its head ref exists (#2238): on a failed fetch, each head is fetched alone and
// the ones missing are left out, for a later tick.
// A call while another waits in the queue joins it: both need a fetch that starts after they asked, and each pull
// request's tick asks at once.
type Head = Pick<gh.OpenPull, 'number' | 'headSha'>;
const waiting = new Map<string, { pulls: Map<number, string>; fetched: Promise<Set<number>> }>();

export const fetchRefs = (cwd: string, pulls: Head[]): Promise<Set<number>> => {
  const among = (fetched: Set<number>) => new Set(pulls.map(({ number }) => number).filter(number => fetched.has(number)));
  const joined = waiting.get(cwd);
  if (joined) {
    for (const { number, headSha } of pulls) {
      joined.pulls.set(number, headSha);
    }
    return joined.fetched.then(among);
  }
  const queued = { pulls: new Map(pulls.map(({ number, headSha }) => [number, headSha])), fetched: Promise.resolve(new Set<number>()) };
  waiting.set(cwd, queued);
  queued.fetched = serially(() => {
    waiting.delete(cwd);
    return fetchNow(cwd, queued.pulls);
  });
  return queued.fetched.then(among);
};

// Whether every commit is in the checkout already, as after an earlier tick's fetch.
const hasCommits = (cwd: string, shas: string[]) =>
  commitGit(cwd, 'rev-list', '--no-walk', '--quiet', ...shas).then(
    () => true,
    () => false,
  );

const fetchNow = async (cwd: string, heads: Map<number, string>): Promise<Set<number>> => {
  const pulls = [...heads.keys()];
  await clearStaleRefLocks(cwd);
  await git(
    cwd,
    'fetch',
    '-q',
    '--prune',
    'origin',
    `+refs/heads/main:${MAIN}`,
    `+refs/heads/${TRAIN_BRANCH}*:${TRAIN}*`,
    ...FIX_TRAIN_GLOBS.filter(glob => !glob.startsWith(TRAIN_BRANCH)).map(glob => `+refs/heads/${glob}:refs/remotes/origin/${glob}`),
  );
  const fetch = (numbers: number[]) =>
    git(cwd, 'fetch', '-q', 'origin', ...numbers.map(number => `refs/pull/${number}/head`)).then(
      () => true,
      () => false,
    );
  if (pulls.length === 0 || (await hasCommits(cwd, [...heads.values()])) || (await fetch(pulls))) {
    return new Set(pulls);
  }
  const fetched = new Set<number>();
  for (const number of pulls) {
    if (await fetch([number])) {
      fetched.add(number);
    }
  }
  return fetched;
};

const isTrainHead = (head: string) => head === TRAIN_BRANCH || isFixTrainBranch(head);

export const isFeeder = (pull: Pick<gh.OpenPull, 'base' | 'draft' | 'head'>) => pull.base === 'main' && !pull.draft && !isTrainHead(pull.head);

export const isTrain = (pull: gh.OpenPull) => pull.base === 'main' && isTrainHead(pull.head);

export const runOf = (run: gh.Run | null): FixTrainInput['run'] => {
  if (run === null) {
    return 'none';
  }
  if (run.status !== 'completed') {
    return 'running';
  }
  if (!gh.tested(run)) {
    return 'cancelled';
  }
  return gh.isRed(run) ? 'failed' : 'passed';
};

// The open feeders whose heads are in the branch and not on main.
export const membersOf = async (cwd: string, ref: string, listed: gh.OpenPull[], main: string) => {
  // One git process for every pull request: a busy repo's tick asks this of each train.
  const inside = new Set(lines(await commitGit(cwd, 'rev-list', ref, '--not', main).catch(() => '')));
  return listed
    .filter(({ headSha }) => inside.has(headSha))
    .map(({ number }) => number)
    .toSorted((a, b) => a - b);
};

// How many pull requests the branch's build merged: its first-parent merges past main, whatever the riders did since (#3135).
export const ridersOf = async (cwd: string, ref: string, main: string) =>
  Number(await commitGit(cwd, 'rev-list', '--count', '--first-parent', '--merges', ref, '--not', main));
