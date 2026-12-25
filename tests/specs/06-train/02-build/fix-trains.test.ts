/**
 * Fix trains after their run: a fix train of one whose run failed holds its culprit until the culprit's agent answers,
 * and one whose members all left is deleted so they can ride again (#2051, #2231, #1992). Read from the sync's copy of
 * GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import {
  feeder,
  LOOKED,
  openPull,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import {
  git,
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';
import { commitsOn, rebuilt, ridersOn } from '../../../utils/train-outcome.ts';
import { polled, settledAfter, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const failed = { status: 'completed', conclusion: 'failure' };

const passed = { status: 'completed', conclusion: 'success' };

// A green fix train split-40-a of #12 and #15, open as pull request #41 and conflicting with a main that has since moved.
// `left` drops #12's pull request, as when it closed.
const conflictingFixTrain = async (left = false) => {
  const checkout = await trainCheckout(repo, [12, 15]);
  const { cwd, heads } = checkout;
  const sha = pushTrain(cwd, checkout.main, heads, 'split-40-a');
  const main = pushCommit(cwd, checkout.main, 'refs/heads/main', 'later.txt');
  const now = { ...checkout, main, sha };
  await startTrain(now, {
    ...trainStore(now, [
      ...(left ? [] : [feeder(now, 12)]),
      feeder(now, 15),
      { number: 41, head: 'split-40-a', sha, mergeable: 'CONFLICTING' },
    ]),
    'runs/9.json': trainRun(repo, 9, 'split-40-a', sha, passed),
  });
  return now;
};

// Fix train split-40-a of #12 and #15 passed, then main moved with a change #12 conflicts with, though GitHub still
// calls #12 clean. `pushed` is #12's head after its agent pushed, if it has.
const droppedSuspect = async (dropped: boolean) => {
  const checkout = await trainCheckout(repo, [12, 15]);
  const { cwd, heads } = checkout;
  const sha = pushTrain(cwd, checkout.main, heads, 'split-40-a');
  const main = pushCommit(cwd, checkout.main, 'refs/heads/main', 'pr-12.txt');
  const now = { ...checkout, main };
  const half = dropped
    ? pushTrain(cwd, main, new Map([[15, heads.get(15) ?? '']]), 'split-40-a')
    : sha;
  const twelve = dropped
    ? pushCommit(cwd, main, 'refs/heads/issue-12', 'pr-12-fixed.txt')
    : (heads.get(12) ?? '');
  const loop = await startTrain(now, {
    ...trainStore(now, [
      { ...feeder(now, 12), sha: twelve },
      feeder(now, 15),
      {
        number: 41,
        head: 'split-40-a',
        sha: half,
        ...(dropped ? {} : { mergeable: 'CONFLICTING' }),
      },
    ]),
    'runs/9.json': trainRun(repo, 9, 'split-40-a', sha, passed),
  });
  heads.set(12, twelve);
  return { checkout: now, loop, half };
};

// tf's answer on a pull request, as its agent posts one when it pushed nothing.
const answer = {
  id: 700,
  kind: 'comment',
  author: 'thekevinbot',
  body: 'Only flaky specs failed.\n\n<!-- tf:agent-comment -->',
  url: `https://github.com/${repo}/pull/12#issuecomment-700`,
  createdAt: '2026-12-14T00:20:00Z',
};

/** A fix train after its run (#2231). */
describe('A fix train after its run', () => {
  /**
   * split-40-b, a half of failed train #40 with #12 alone, failed, and main moved on. Once #12's agent answered the run
   * with a comment and no push, as when only flaky specs failed, it is freed: rebuilt on the newer main (#1992).
   */
  test('It rebuilds a failed fix train of one on the newer main once its agent answered the run', async () => {
    const checkout = await trainCheckout(repo, [12]);
    const sha = pushTrain(
      checkout.cwd,
      checkout.main,
      checkout.heads,
      'split-40-b',
    );
    const main = pushCommit(
      checkout.cwd,
      checkout.main,
      'refs/heads/main',
      'later.txt',
    );
    const now = { ...checkout, main };
    await startTrain(now, {
      ...trainStore(now, [{ number: 41, head: 'split-40-b', sha }]),
      'pull-requests/12.json': openPull(
        repo,
        12,
        'issue-12',
        feeder(now, 12).sha,
        {
          comments: [answer],
        },
      ),
      'runs/9.json': trainRun(repo, 9, 'split-40-b', sha, failed),
    });
    const branch = await polled(
      () =>
        ['split-40-b', 'train'].find(
          name => ![sha, ''].includes(checkout.branch(name)),
        ) ?? '',
      Boolean,
    );
    expect(commitsOn(checkout.origin, branch).has(main)).toBe(true);
    expect(ridersOn(checkout, branch)).toEqual([12]);
  });

  /**
   * A fix train whose members all left, as when its culprit's agent pushed a fix, is deleted (#2051). That is what lets
   * the pushed pull request ride again: while its old commits sit in an open fix train, it is kept off every train.
   */
  test("It deletes a fix train whose culprit pushed a fix, and puts the culprit's new head on the regular train", async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, main, heads } = checkout;
    const sha = pushTrain(
      cwd,
      main,
      new Map([[12, heads.get(12) ?? '']]),
      'split-40-a',
    );
    const fixed = pushCommit(
      cwd,
      heads.get(12) ?? '',
      'refs/heads/issue-12',
      'pull-12-fix.txt',
    );
    await startTrain(checkout, {
      ...trainStore(checkout, [
        { ...feeder(checkout, 12), sha: fixed },
        feeder(checkout, 15),
        { number: 41, head: 'split-40-a', sha },
      ]),
    });
    expect(await checkout.pushed('train')).not.toBe('');
    heads.set(12, fixed);
    expect(ridersOn(checkout, 'train')).toEqual([12, 15]);
    expect(checkout.branch('split-40-a')).toBe('');
  });

  /**
   * A fix train behind a main its member #12 conflicts with is rebuilt without #12, as merges only, so no bookkeeping
   * commit lands on main with it (#2234, #2270, #2727). #12 has no verdict yet, so it stays off the regular train until
   * its agent pushes. Seen 2026-12-09: two such suspects rode the next train and failed it twice.
   */
  test('It rebuilds a fix train without a suspect that conflicts with the new main, and keeps the suspect off the regular train', async () => {
    const { checkout, loop, half } = await droppedSuspect(false);
    const { origin, main } = checkout;
    await rebuilt(checkout, 'split-40-a', half);
    expect(commitsOn(origin, 'split-40-a').has(main)).toBe(true);
    expect(ridersOn(checkout, 'split-40-a')).toEqual([15]);
    expect(
      git(
        origin,
        'log',
        '--format=%s',
        '--first-parent',
        'refs/heads/split-40-a',
        '--not',
        'refs/heads/main',
      ).split('\n'),
    ).toEqual(['Fix train: pull request #15 from issue-15']);
    expect(await settledAfter(loop.output, LOOKED)).toBe(true);
    expect(ridersOn(checkout, 'train')).not.toContain(12);
  });

  /** Once the dropped suspect's agent pushed a head that merges, it rides the regular train (#2234). */
  test('It puts a dropped suspect on the regular train once its agent pushed', async () => {
    const { checkout } = await droppedSuspect(true);
    expect(await checkout.pushed('train')).not.toBe('');
    expect(ridersOn(checkout, 'train')).toContain(12);
  });

  /**
   * A fix train that conflicts with main can't land, so tf rebuilds it on the new main with the same pull requests, or
   * it sits blocked and its members stay off every regular train (#2050, #2462).
   */
  test('It rebuilds a fix train that conflicts with main on the new main with the same pull requests', async () => {
    const checkout = await conflictingFixTrain();
    const { origin, main, sha } = checkout;
    await rebuilt(checkout, 'split-40-a', sha);
    expect(commitsOn(origin, 'split-40-a').has(main)).toBe(true);
    expect(ridersOn(checkout, 'split-40-a')).toEqual([12, 15]);
  });

  /**
   * A fix train keeps its branch and pull request when its lowest member leaves (#2230). Renamed after the next member,
   * the rebuild pushed a branch with no pull request and no run, and that member sat on no train at all.
   */
  test('It keeps the branch of a fix train rebuilt after its lowest member left', async () => {
    const checkout = await conflictingFixTrain(true);
    const { origin, main, sha } = checkout;
    await rebuilt(checkout, 'split-40-a', sha);
    expect(commitsOn(origin, 'split-40-a').has(main)).toBe(true);
    expect(ridersOn(checkout, 'split-40-a')).toEqual([15]);
    expect(
      git(
        origin,
        'for-each-ref',
        '--format=%(refname:lstrip=2)',
        'refs/heads/split-*',
      ),
    ).toBe('split-40-a');
  });
});

/** Failed fix train split-40-a holds #12, #15 and #18, and #12 was pushed since. tf has split it, and GitHub refused the halves' pull requests. #20 waits for a train. */
describe('A split whose pull requests GitHub refuses', () => {
  const REFUSED = 'tf: train: a fix train has no pull request';
  const refused = given(async () => {
    const checkout = await trainCheckout(repo, [12, 15, 18, 20]);
    const { cwd, heads } = checkout;
    const sha = pushTrain(
      cwd,
      checkout.main,
      new Map([12, 15, 18].map(n => [n, heads.get(n) ?? ''])),
      'split-40-a',
    );
    const twelve = pushCommit(
      cwd,
      heads.get(12) ?? '',
      'refs/heads/issue-12',
      'pull-12-again.txt',
    );
    const { output } = await startTrain(
      checkout,
      {
        ...trainStore(checkout, [
          { ...feeder(checkout, 12), sha: twelve },
          feeder(checkout, 15),
          feeder(checkout, 18),
          feeder(checkout, 20),
          { number: 41, head: 'split-40-a', sha },
        ]),
        'runs/7.json': trainRun(repo, 7, 'split-40-a', sha, failed),
      },
      {
        answer: github =>
          github.refusePulls('No commits between main and split-40-aa'),
      },
    );
    await until(() => output().includes(REFUSED), 30_000);
    return { checkout, output };
  });

  /**
   * It must not stop every other train (#2389). Seen for hours: a fix train whose lowest member had pushed split every
   * tick, GitHub refused the halves' pull requests, and nothing else landed.
   */
  test('It still builds the regular train, and says so', async () => {
    const { checkout, output } = refused();
    expect(output()).toContain(REFUSED);
    expect(await checkout.pushed('train')).not.toBe('');
    expect(ridersOn(checkout, 'train')).toContain(20);
  });
});
