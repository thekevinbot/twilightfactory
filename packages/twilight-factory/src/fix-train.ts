import * as gh from 'twilight-gh';
import { type Build, type Member, type Origin, recordTrain } from './train-lineage.js';
import { stillCurrent } from './train-tick-scope.js';
import { pastRefLocks } from './ref-locks.js';
import { serially } from './worktrees.js';
import { runFile } from './run-file.js';
import { storedBranchPulls, writeOpenedPull } from './pull-request-files.js';

// Every train's one run: train-tests.yml on its pull request, which reports the required check (#1978).
export const TRAIN_WORKFLOW = 'train-tests.yml';

// A fix train is its branch: main plus the heads of its pull requests. Its members are read back from the branch, so tf
// stores nothing (#1803). The branch names its kind (#2580).

export type FixTrainState = 'WAIT' | 'REBUILD' | 'SPLIT' | 'CULPRIT';

export interface FixTrainInput {
  pulls: number[];
  // How many pull requests its build merged, though some may have pushed or closed since (#3135).
  riders?: number;
  // main's head is in the branch's history.
  current: boolean;
  // GitHub says its pull request doesn't merge cleanly into main. Main moving alone rebuilds nothing (#2462).
  conflicting?: boolean;
  // The newest tests run on the branch's head. Cancelled is neither passed nor failed (#2232).
  run: 'none' | 'running' | 'passed' | 'failed' | 'cancelled';
  // tf commented on its lone member after the failed run, as its agent's comment.md is posted.
  answered: boolean;
  // A train run waits for a runner, or tf started one this tick (#2330).
  runnersFull?: boolean;
}

// WAIT covers a green one too, behind main or not: its pull request's auto-merge lands it (#2462). A failed one of one
// pull request stays the culprit behind main until its agent answered, so main moving right after the failure retries nothing (#2231).
// REBUILD and SPLIT start train runs, so they wait while the runners are full (#2330). CULPRIT starts none.
export const fixTrainState = (input: FixTrainInput): FixTrainState => {
  const { pulls, riders = pulls.length, current, conflicting = false, run, answered, runnersFull = false } = input;
  const lone = pulls.length === 1 && riders <= 1;
  if (run === 'failed' && lone && (current || !answered)) {
    return 'CULPRIT';
  }
  // A run in progress finishes, even on a conflict: rebuilding would cancel it (#2320).
  if (run === 'running') {
    return 'WAIT';
  }
  // A cancelled run never passes the required check, so it is rebuilt to run again (#2232). A lone culprit its agent
  // answered is retried on the newer main (#2231).
  const answeredCulprit = run === 'failed' && lone;
  if (conflicting || run === 'cancelled' || answeredCulprit) {
    return runnersFull ? 'WAIT' : 'REBUILD';
  }
  if (run !== 'failed') {
    return 'WAIT';
  }
  return runnersFull ? 'WAIT' : 'SPLIT';
};

const ascending = (pulls: number[]) => pulls.toSorted((a, b) => a - b);

export const splitTrain = (riders: Rider[]): [Rider[], Rider[]] => {
  const sorted = riders.toSorted((a, b) => a.number - b.number);
  const half = Math.ceil(sorted.length / 2);
  return [sorted.slice(0, half), sorted.slice(half)];
};

// Every train but `train`, named by kind (#2580). `train-fix-<N>` was the one name for all of them; open ones finish under it.
export const isFixTrainBranch = (branch: string) => branch !== 'train' && gh.isTrainBranch(branch);

// Globs over origin's branches that cover every fix train, for fetch and for-each-ref; filter with isFixTrainBranch.
export const FIX_TRAIN_GLOBS = ['train-*', 'split-*', 'fork-*', 'culprit-*'];

export const forkBranch = (pull: number) => `fork-${pull}`;

export const culpritBranch = (pull: number) => `culprit-${pull}`;

// Another regular train, started while one is testing (#2217): the lowest number from 2 that no branch has.
export const nextTrainBranch = (taken: Iterable<string>) => {
  const names = new Set(taken);
  let number = 2;
  while (names.has(`train-${number}`)) {
    number += 1;
  }
  return `train-${number}`;
};

// The halves of a failed train, after its pull request. A half that splits again adds a letter. A train pull request
// that fails again while an earlier split of it is open numbers its next split, so it never overwrites those halves (#2722).
export const splitBranches = (branch: string, pullRequest: number, taken: Iterable<string> = []): [string, string] => {
  if (branch.startsWith('split-')) {
    return [`${branch}a`, `${branch}b`];
  }
  const names = [...taken];
  const stem = (n: number) => (n === 1 ? `split-${pullRequest}-` : `split-${pullRequest}-${n}-`);
  const open = (n: number) => names.some(name => new RegExp(`^${stem(n)}[ab]+$`).test(name));
  let nth = 1;
  while (open(nth)) {
    nth += 1;
  }
  return [`${stem(nth)}a`, `${stem(nth)}b`];
};

export const trainTitle = (branch: string) => {
  const { next, pull, split, half, fork } =
    /^(?:train-(?<next>\d+)|split-(?<pull>\d+)-(?:(?<split>\d+)-)?(?<half>[ab]+)|fork-(?<fork>\d+))$/.exec(branch)?.groups ?? {};
  if (next) {
    return `Train ${next}`;
  }
  if (pull && half) {
    const which = split ? `Split ${split}` : 'Split';
    return `${which} of #${pull}, half ${half}`;
  }
  return fork ? `Fork of #${fork}` : `Fix train ${branch}`;
};

const run = async (cwd: string, args: string[]) => (await runFile('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })).stdout.trim();

// A push also moves origin's ref in the checkout, so it queues with tf's fetches: one that sees the ref move under it fails.
export const git = (cwd: string, ...args: string[]) =>
  args[0] === 'push'
    ? serially(async () => {
        stillCurrent();
        return run(cwd, args);
      })
    : pastRefLocks(args, () => run(cwd, args));

// A pull request to merge into a train, at the head the tick fetched.
export interface Rider {
  number: number;
  branch: string;
  head: string;
}

export const riderOf = ({ number, head, headSha }: gh.OpenPull): Rider => ({ number, branch: head, head: headSha });

// What git needs to write a commit in this checkout. One without an identity still merges; tf's own carries the bot's.
const committer = async (cwd: string) => {
  const [email, sign] = await Promise.all([
    git(cwd, 'config', 'user.email').catch(() => ''),
    git(cwd, 'config', '--type=bool', 'commit.gpgsign').catch(() => ''),
  ]);
  return {
    as: email === '' ? ['-c', 'user.name=twilight factory', '-c', 'user.email=tf@localhost'] : [],
    signed: sign === 'true' ? ['-S'] : [],
  };
};

const inHistory = (cwd: string, commit: string, tip: string) =>
  git(cwd, 'merge-base', '--is-ancestor', commit, tip).then(
    () => true,
    () => false,
  );

// Merges each rider's head onto `onto`, each with a merge commit of its own; one that conflicts is left out. git writes the merges without a checkout: making a worktree of a whole repository took most of a build (#3396).
// Anything but a conflict, such as a signer that can't sign, fails the build: it would leave every rider out (#1905).
export const mergeRiders = async (cwd: string, riders: Rider[], onto: string, title: (rider: Rider) => string) => {
  const { as, signed } = await committer(cwd);
  const [base = '', baseTree = ''] = (await git(cwd, 'rev-parse', onto, `${onto}^{tree}`)).split('\n');
  const merged: Rider[] = [];
  const leftOut: Rider[] = [];
  let sha = base;
  let tree = baseTree;
  for (const rider of riders) {
    const result = await git(cwd, 'merge-tree', '--write-tree', '--no-messages', sha, rider.head).catch((error: { code?: unknown }) => {
      if (error.code === 1) {
        return null;
      }
      throw error;
    });
    if (result === null) {
      leftOut.push(rider);
      continue;
    }
    merged.push(rider);
    // Its commits came with an earlier rider's: git merge makes no commit then either.
    if (result === tree && (await inHistory(cwd, rider.head, sha))) {
      continue;
    }
    tree = result;
    sha = await git(cwd, ...as, 'commit-tree', ...signed, '-p', sha, '-p', rider.head, '-m', title(rider), tree);
  }
  return { sha, base, merged, leftOut };
};

const membersOf = (riders: Rider[]): Member[] => riders.map(({ number, head }) => ({ pull_request: number, head }));

export const buildOf = ({ sha, base, merged, leftOut }: Awaited<ReturnType<typeof mergeRiders>>): Build => ({
  sha,
  base,
  members: membersOf(merged),
  leftOut: membersOf(leftOut),
});

// Rebuilds the branch from main with each pull request's head; one that conflicts is left out. Returns what it built; its members
// are the ones merged (#2721). The caller has just fetched main and every head. A split passes `onto`, its failed train's
// base, so each half tests a subset of what failed (#3535).
// An open fix train passes its own branch, so it keeps its pull request when its lowest member leaves (#2230).
// Each merge names its pull request's branch, as a regular train's does, so tf throughput counts its issue (#2727).
export const buildFixTrain = async (cwd: string, riders: Rider[], branch: string, onto = 'refs/remotes/origin/main'): Promise<Build> => {
  const inOrder = riders.toSorted((a, b) => a.number - b.number);
  const built = await mergeRiders(cwd, inOrder, onto, ({ number, branch: from }) => `Fix train: pull request #${number} from ${from}`);
  await git(cwd, 'push', '-q', '--force', 'origin', `${built.sha}:refs/heads/${branch}`);
  return buildOf(built);
};

export type GitHub = ReturnType<typeof gh.client>;

// A branch that already has an open pull request keeps it; the force-push updates its head, and its body is rewritten
// to name the new members (#2233). Returns its number, if it has one.
// When GitHub said one exists, until the sync's copy shows it this throws rather than let the caller delete the branch
// under it. Any other refusal leaves the branch with none (#2389).
const relistFixTrain = async (cwd: string, github: GitHub, repo: string, branch: string, body: string, exists: boolean) => {
  const open = (await storedBranchPulls(cwd, branch)).filter(({ closed }) => !closed);
  if (open.length === 0) {
    if (!exists) {
      return;
    }
    throw new Error(`the pull request of ${branch} is not in the sync's copy yet`);
  }
  for (const { number } of open) {
    await gh.updatePullRequestBody(github, repo, number, body);
  }
  return open[0]?.number;
};

const whyOf = (branch: string) => {
  if (branch.startsWith('fork-')) {
    return 'forked off the train';
  }
  return /^train-\d+$/.test(branch) ? 'started while another train was testing' : 'split from a failed train';
};

const fixTrainBody = (branch: string, members: number[]) =>
  `A train: main with these pull requests, ${whyOf(branch)}.\n\n${ascending(members)
    .map(pull => `- #${pull}`)
    .join('\n')}`;

// A rebuild's pull request names the members it merged, not the ones it was asked for (#2721).
export const relistRebuilt = async (github: GitHub, repo: string, number: number, branch: string, members: number[]) =>
  gh.updatePullRequestBody(github, repo, number, fixTrainBody(branch, members));

// Opens the branch's pull request into main with auto-merge on, listing the members its build merged (#2721). Returns
// the number of its open pull request, if any.
export const openFixTrain = async (cwd: string, github: GitHub, repo: string, branch: string, built: Build) => {
  const body = fixTrainBody(
    branch,
    built.members.map(({ pull_request }) => pull_request),
  );
  const asked = { head: branch, base: 'main', title: trainTitle(branch), body };
  let exists = false;
  const opened = await gh.openPullRequest(github, repo, asked).catch((error: { status?: number; message?: string }) => {
    if (error.status === 422) {
      exists = /already exists/i.test(error.message ?? '');
      return null;
    }
    throw error;
  });
  if (!opened) {
    return relistFixTrain(cwd, github, repo, branch, body, exists);
  }
  // Unknown to the next tick, its branch would look held and be deleted once main has moved.
  writeOpenedPull(cwd, { ...opened, ...asked, headSha: built.sha });
  await gh.enableAutoMerge(github, { nodeId: opened.nodeId, draft: false });
  return opened.number;
};

export const NO_PULL_REQUEST = 'a fix train has no pull request';

// Builds and opens a fix train. Returns whether its pull request is open, which starts its run. A branch left with
// none is deleted: its members would stay suspects with no run to clear them (#2389).
export const startFixTrain = async (
  cwd: string,
  github: GitHub,
  repo: string,
  branch: string,
  riders: Rider[],
  onError: (error: Error) => void,
  origin: Origin,
  onto?: string,
) => {
  const built = await buildFixTrain(cwd, riders, branch, onto);
  const number = await openFixTrain(cwd, github, repo, branch, built);
  if (number !== undefined) {
    recordTrain(cwd, branch, number, origin, built);
    return true;
  }
  await git(cwd, 'push', '-q', 'origin', '--delete', branch);
  onError(new Error(NO_PULL_REQUEST));
  return false;
};
