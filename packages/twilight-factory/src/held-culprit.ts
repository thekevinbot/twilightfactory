import * as gh from 'twilight-gh';
import { storedHeadRun } from './actions-runs.js';
import { culpritBranch, git, isFixTrainBranch, TRAIN_WORKFLOW } from './fix-train.js';
import { type Origin, recordTrain } from './train-lineage.js';
import { type Heads, isAncestor, mainOf, TRAIN_BRANCH } from './train-refs.js';

// A lone culprit is held on `culprit-<N>` (#2580) at the train head that failed, with no pull request, so nothing tests that head
// again and the rest ride without it. Its agent's push empties the branch and tf deletes it (#1961). So does main moving
// on: an agent that found only flaky specs pushes nothing, and the culprit rides again on the newer main (#1992).

type Members = (head: string) => Promise<number[]>;

// `train` is still at the head the culprit is held at. Released before it is rebuilt, the culprit would be held again on
// the same tick, and no train would ever be built.
const onFailedTrain = (heads: Heads, head: string) => heads.get(TRAIN_BRANCH) === head;

const holding = async (cwd: string, heads: Heads, head: string, members: Members) =>
  (await members(head)).length > 0 && (onFailedTrain(heads, head) || (await isAncestor(cwd, mainOf(heads), head)));

export const holdCulprit = async (
  cwd: string,
  pull: { number: number; head: string },
  failed: { number: number; headSha: string },
  run: number | undefined,
) => {
  const branch = culpritBranch(pull.number);
  await git(cwd, 'push', '-q', '--force', 'origin', `${failed.headSha}:refs/heads/${branch}`);
  const origin: Origin = {
    kind: 'culprit',
    trigger: 'hold',
    parentSha: failed.headSha,
    parentPullRequest: failed.number,
    ...(run === undefined ? {} : { parentRun: run }),
  };
  recordTrain(cwd, branch, null, origin, { sha: failed.headSha, base: null, members: [{ pull_request: pull.number, head: pull.head }], leftOut: [] });
};

// The fix-train branches with no open pull request, each with its head.
const heldBranches = (heads: Heads, opened: Set<string>) => [...heads].filter(([branch]) => isFixTrainBranch(branch) && !opened.has(branch));

export const releaseHeld = async (cwd: string, heads: Heads, opened: Set<string>, members: Members) => {
  for (const [branch, head] of heldBranches(heads, opened)) {
    if (!(await holding(cwd, heads, head, members))) {
      await git(cwd, 'push', '-q', 'origin', '--delete', branch);
    }
  }
};

// A held culprit stays the culprit, with the failed run, until its agent pushes or main moves on.
export const heldCulprits = async (cwd: string, heads: Heads, opened: Set<string>, members: Members, onOldMain = false) => {
  const culprits = new Map<number, gh.Run>();
  for (const [, head] of heldBranches(heads, opened)) {
    const pulls = await members(head);
    const [only] = pulls;
    if (pulls.length !== 1 || only === undefined || !(onOldMain || (await isAncestor(cwd, mainOf(heads), head)))) {
      continue;
    }
    const run = await storedHeadRun(cwd, head, TRAIN_WORKFLOW);
    if (run?.status === 'completed' && gh.isRed(run)) {
      culprits.set(only, run);
    }
  }
  return culprits;
};
