import { openPull, feeder, trainRun, trainStore } from './train.ts';
import { git, pullAt, pushTrain, type trainCheckout } from './train-git.ts';
import { importCommits, originOf } from './origin-commits.ts';
import { storedIssue } from './store.ts';

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

export const BUSY_PULLS = [11, 12, 13, 15, 16, 17, 18, 19, 20];

// The files #16 adds.
const WIDE = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(
  name => `${name}.txt`,
);

const only = ({ heads }: Checkout, ...numbers: number[]) =>
  new Map(numbers.map(number => [number, heads.get(number) ?? '']));

// The store of a trains tab with something in every place: #40's train testing #11 and #12, #41's split failed on #13
// alone, #14 to #19 on no train, and an agent on issue #30, which has no pull request yet. #14 has waited ten minutes.
export const busyBoard = (checkout: Checkout): Record<string, unknown> => {
  const { cwd, heads, main, repo } = checkout;
  heads.set(14, pullAt(cwd, main, 14, 10));
  const [wide = ''] = importCommits(originOf(cwd), [
    {
      ref: 'refs/pull/16/head',
      message: 'pull request 16',
      files: Object.fromEntries(WIDE.map(file => [file, `${file}\n`])),
      from: main,
    },
  ]);
  heads.set(16, wide);
  git(cwd, 'worktree', 'add', '-q', '.worktrees/issue-30', '-b', 'issue-30');
  const train = pushTrain(cwd, main, only(checkout, 11, 12));
  const split = pushTrain(cwd, main, only(checkout, 13), 'split-39-a');
  // #19 conflicts with the failed split, so it is held until that is settled.
  const pull = (number: number, fields: Record<string, unknown>) => ({
    [`pull-requests/${number}.json`]: openPull(
      repo,
      number,
      `branch-${number}`,
      heads.get(number) ?? '',
      fields,
    ),
  });
  return {
    ...trainStore(checkout, [
      ...[11, 12, 13, 14, 19].map(number => feeder(checkout, number)),
      {
        number: 40,
        head: 'train',
        sha: train,
        body: `Left out, as they don't merge cleanly:\n- #18 at ${heads.get(18)}`,
      },
      { number: 41, head: 'split-39-a', sha: split },
    ]),
    ...pull(15, { mergeable: 'conflicting' }),
    ...pull(16, { draft: true }),
    ...pull(17, { base: 'release' }),
    ...pull(18, { fixes: [31] }),
    // Landed, so it is drawn nowhere.
    ...pull(20, { state: 'merged' }),
    'runs/900.json': trainRun(repo, 900, 'train', train, {
      status: 'in_progress',
      conclusion: null,
      pullRequests: [40],
    }),
    'runs/901.json': trainRun(repo, 901, 'split-39-a', split, {
      conclusion: 'failure',
      pullRequests: [41],
    }),
    'issues/30.json': storedIssue(repo, 30, { title: 'Draw the board' }),
    'issues/31.json': storedIssue(repo, 31),
  };
};
